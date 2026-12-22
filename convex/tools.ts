import { ConvexError, v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query, type MutationCtx, type QueryCtx } from "./_generated/server";
import { requireAdmin, requireOwnTool, requireUser } from "./lib/auth";
import { isValidDay, today } from "./lib/dates";
import { queueLoanNotification } from "./lib/notify";
import { categories, conditions } from "./schema";

const LIMITS = { name: 80, description: 500 };

function cleanText(value: string, field: keyof typeof LIMITS, required: boolean) {
  const trimmed = value.trim();
  if (required && !trimmed) throw new ConvexError(`${field} is required`);
  if (trimmed.length > LIMITS[field]) {
    throw new ConvexError(`${field} must be at most ${LIMITS[field]} characters`);
  }
  return trimmed;
}

// Queries receive the calendar day from the client instead of calling Date.now(), which keeps
// them cacheable. The day only affects how availability is displayed, never who can do what;
// every rule that depends on the date is enforced again in the mutations.
const dayArg = v.string();
function checkDay(day: string) {
  if (!isValidDay(day)) throw new ConvexError("Invalid day");
  return day;
}

/** Approved loans that are not finished yet: what blocks new bookings. */
async function upcomingApprovedLoans(ctx: QueryCtx, toolId: Id<"tools">, day: string) {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  return loans
    .filter((l) => l.status === "approved" && l.endDate >= day)
    .sort((a, b) => a.startDate.localeCompare(b.startDate));
}

function isOutOn(booked: Doc<"loans">[], day: string) {
  return booked.find((l) => l.startDate <= day && day <= l.endDate) ?? null;
}

/**
 * Public, unauthenticated list. Returns only `name` and `category`:
 * owner fields never leave the server on this path.
 */
export const listPublic = query({
  args: { today: dayArg },
  handler: async (ctx, args) => {
    const day = checkDay(args.today);
    const tools = await ctx.db.query("tools").order("desc").take(200);
    const result: { _id: Id<"tools">; name: string; category: Doc<"tools">["category"] }[] = [];
    for (const tool of tools) {
      if (isOutOn(await upcomingApprovedLoans(ctx, tool._id, day), day)) continue;
      result.push({ _id: tool._id, name: tool.name, category: tool.category });
    }
    return result;
  },
});

/** Signed-in board: every tool with availability, optionally filtered by category. */
export const list = query({
  args: { category: v.optional(categories), today: dayArg },
  handler: async (ctx, { category, ...args }) => {
    const me = await requireUser(ctx);
    const day = checkDay(args.today);
    const tools = category
      ? await ctx.db
          .query("tools")
          .withIndex("by_category", (q) => q.eq("category", category))
          .order("desc")
          .collect()
      : await ctx.db.query("tools").order("desc").collect();

    return Promise.all(
      tools.map(async (tool) => {
        const owner = await ctx.db.get(tool.ownerId);
        const booked = await upcomingApprovedLoans(ctx, tool._id, day);
        const current = isOutOn(booked, day);
        return {
          _id: tool._id,
          name: tool.name,
          category: tool.category,
          condition: tool.condition,
          description: tool.description,
          // Only a display name and the badge: no email or account ids of other users.
          ownerName: owner?.name ?? "Unknown",
          ownerTrusted: owner?.trustedLender ?? false,
          isMine: tool.ownerId === me._id,
          availableNow: !current,
          onLoanUntil: current?.endDate ?? null,
          bookedRanges: booked.map((l) => ({ startDate: l.startDate, endDate: l.endDate })),
        };
      }),
    );
  },
});

export const mine = query({
  args: { today: dayArg },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const day = checkDay(args.today);
    const tools = await ctx.db
      .query("tools")
      .withIndex("by_owner", (q) => q.eq("ownerId", me._id))
      .order("desc")
      .collect();
    return Promise.all(
      tools.map(async (tool) => {
        const current = isOutOn(await upcomingApprovedLoans(ctx, tool._id, day), day);
        return { ...tool, availableNow: !current, onLoanUntil: current?.endDate ?? null };
      }),
    );
  },
});

const toolFields = {
  name: v.string(),
  category: categories,
  condition: conditions,
  description: v.string(),
};

export const create = mutation({
  args: toolFields,
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    return await ctx.db.insert("tools", {
      ownerId: me._id, // owner is the caller, never an argument
      name: cleanText(args.name, "name", true),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "description", false),
    });
  },
});

export const update = mutation({
  args: { toolId: v.id("tools"), ...toolFields },
  handler: async (ctx, { toolId, ...args }) => {
    const me = await requireUser(ctx);
    await requireOwnTool(ctx, me, toolId);
    await ctx.db.patch(toolId, {
      name: cleanText(args.name, "name", true),
      category: args.category,
      condition: args.condition,
      description: cleanText(args.description, "description", false),
    });
  },
});

/** Cancels the open loans of a tool that is going away and notifies the people affected. */
async function deleteToolAndCancelLoans(ctx: MutationCtx, toolId: Id<"tools">) {
  const loans = await ctx.db
    .query("loans")
    .withIndex("by_tool", (q) => q.eq("toolId", toolId))
    .collect();
  const toolName = (await ctx.db.get(toolId))?.name ?? "a tool";
  for (const loan of loans) {
    if (loan.status === "pending" || loan.status === "approved") {
      await ctx.db.patch(loan._id, { status: "cancelled" });
      await queueLoanNotification(ctx, { ...loan, status: "cancelled" }, toolName);
    }
  }
  await ctx.db.delete(toolId);
}

/** Owners delete their own listing, unless it is currently lent out. */
export const remove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const me = await requireUser(ctx);
    await requireOwnTool(ctx, me, toolId);
    const day = today(); // mutations may read the clock
    if (isOutOn(await upcomingApprovedLoans(ctx, toolId, day), day)) {
      throw new ConvexError("This tool is lent out right now; mark it returned first");
    }
    await deleteToolAndCancelLoans(ctx, toolId);
  },
});

/** Admins can remove any listing (moderation), even one that is lent out. */
export const adminRemove = mutation({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    await requireAdmin(ctx);
    if (!(await ctx.db.get(toolId))) throw new ConvexError("Tool not found");
    await deleteToolAndCancelLoans(ctx, toolId);
  },
});
