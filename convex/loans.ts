import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireUser } from "./lib/auth";
import { rangesOverlap, validateRange } from "./lib/dates";
import { queueLoanNotification } from "./lib/notify";

async function hasApprovedOverlap(
  ctx: QueryCtx,
  toolId: Id<"tools">,
  range: { startDate: string; endDate: string },
  ignoreLoanId?: Id<"loans">,
) {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans.some(
    (l) => l._id !== ignoreLoanId && l.status === "approved" && rangesOverlap(l, range),
  );
}

export const request = mutation({
  args: { toolId: v.id("tools"), startDate: v.string(), endDate: v.string() },
  handler: async (ctx, { toolId, startDate, endDate }) => {
    const me = await requireUser(ctx);
    const tool = await ctx.db.get(toolId);
    if (!tool) throw new ConvexError("Tool not found");
    if (tool.ownerId === me._id) throw new ConvexError("You cannot borrow your own tool");

    const rangeError = validateRange(startDate, endDate);
    if (rangeError) throw new ConvexError(rangeError);
    if (await hasApprovedOverlap(ctx, toolId, { startDate, endDate })) {
      throw new ConvexError("The tool is already booked for some of those days");
    }

    const loanId = await ctx.db.insert("loans", {
      toolId,
      ownerId: tool.ownerId,
      borrowerId: me._id,
      startDate,
      endDate,
      status: "pending",
    });
    await queueLoanNotification(ctx, (await ctx.db.get(loanId))!, tool.name);
    return loanId;
  },
});

/** Loads a loan and checks the caller is the lender (owner of the tool). */
async function requireLenderOf(ctx: MutationCtx, loanId: Id<"loans">) {
  const me = await requireUser(ctx);
  const loan = await ctx.db.get(loanId);
  if (!loan) throw new ConvexError("Loan not found");
  if (loan.ownerId !== me._id) throw new ConvexError("Only the lender can do this");
  return loan;
}

async function setStatus(ctx: MutationCtx, loan: Doc<"loans">, status: Doc<"loans">["status"]) {
  await ctx.db.patch(loan._id, { status });
  const tool = await ctx.db.get(loan.toolId);
  await queueLoanNotification(ctx, { ...loan, status }, tool?.name ?? "a tool");
}

export const approve = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireLenderOf(ctx, loanId);
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be approved");
    // Re-check at approval time: two pending requests may overlap each other.
    if (await hasApprovedOverlap(ctx, loan.toolId, loan, loan._id)) {
      throw new ConvexError("Another approved loan overlaps these dates");
    }
    await setStatus(ctx, loan, "approved");
  },
});

export const decline = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireLenderOf(ctx, loanId);
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be declined");
    await setStatus(ctx, loan, "declined");
  },
});

export const markReturned = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const loan = await requireLenderOf(ctx, loanId);
    if (loan.status !== "approved") throw new ConvexError("Only approved loans can be returned");
    await setStatus(ctx, loan, "returned");
  },
});

/** Borrowers can withdraw their own request while it is still pending. */
export const cancel = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const me = await requireUser(ctx);
    const loan = await ctx.db.get(loanId);
    if (!loan) throw new ConvexError("Loan not found");
    if (loan.borrowerId !== me._id) throw new ConvexError("Not your request");
    if (loan.status !== "pending") throw new ConvexError("Only pending requests can be cancelled");
    await ctx.db.patch(loan._id, { status: "cancelled" });
  },
});

/** Adds tool name, the other party's display name and recent automation activity. */
async function describe(ctx: QueryCtx, loans: Doc<"loans">[]) {
  return Promise.all(
    loans.map(async (loan) => {
      const [tool, owner, borrower] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.ownerId),
        ctx.db.get(loan.borrowerId),
      ]);
      const events = await ctx.db
        .query("automationEvents")
        .withIndex("by_loan", (q) => q.eq("loanId", loan._id))
        .collect();
      return {
        _id: loan._id,
        toolName: tool?.name ?? "Removed tool",
        ownerName: owner?.name ?? "Unknown",
        borrowerName: borrower?.name ?? "Unknown",
        startDate: loan.startDate,
        endDate: loan.endDate,
        status: loan.status,
        createdAt: loan._creationTime,
        activity: events
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 3)
          .map((e) => ({ kind: e.kind, status: e.status, detail: e.detail, at: e.updatedAt })),
      };
    }),
  );
}

export const myRequests = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_borrower", (q) => q.eq("borrowerId", me._id))
      .order("desc")
      .collect();
    return describe(ctx, loans);
  },
});

export const incoming = query({
  args: {},
  handler: async (ctx) => {
    const me = await requireUser(ctx);
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return describe(ctx, loans);
  },
});

export const all = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const loans = await ctx.db.query("loans").order("desc").take(500);
    return describe(ctx, loans);
  },
});
