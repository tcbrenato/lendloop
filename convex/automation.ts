import { v } from "convex/values";
import type { Id } from "./_generated/dataModel";
import { internalMutation, internalQuery, query } from "./_generated/server";
import { requireAdmin } from "./lib/auth";
import { daysBetween } from "./lib/dates";

const kind = v.union(v.literal("notification"), v.literal("reminder"), v.literal("workflow_error"));
const status = v.union(v.literal("sent"), v.literal("failed"));

/**
 * Idempotent write of one automation event, keyed by `key`.
 * - first call inserts;
 * - a retry with the same key updates the same row (never a second row);
 * - once an event is "sent" it stays "sent": a late "failed" retry cannot downgrade it.
 */
export const record = internalMutation({
  args: {
    key: v.string(),
    loanId: v.optional(v.id("loans")),
    kind,
    status,
    detail: v.string(),
    attempts: v.number(),
  },
  handler: async (ctx, args) => {
    const existing = await ctx.db
      .query("automationEvents")
      .withIndex("by_key", (q) => q.eq("key", args.key))
      .unique();

    if (!existing) {
      await ctx.db.insert("automationEvents", { ...args, updatedAt: Date.now() });
      return { created: true, status: args.status };
    }
    if (existing.status === "sent") {
      return { created: false, status: existing.status };
    }
    await ctx.db.patch(existing._id, {
      status: args.status,
      detail: args.detail,
      attempts: Math.max(existing.attempts, args.attempts),
      updatedAt: Date.now(),
    });
    return { created: false, status: args.status };
  },
});

export function reminderKey(loanId: Id<"loans">, runDate: string) {
  return `reminder:${loanId}:${runDate}`;
}

/**
 * Approved loans whose end date has passed. Loans already reminded successfully today
 * are left out, so re-running the workflow the same day does not remind twice.
 * Returns only what the reminder needs.
 */
export const overdueLoans = internalQuery({
  args: { runDate: v.string() }, // supplied by the HTTP action, which may read the clock
  handler: async (ctx, { runDate: day }) => {
    const loans = await ctx.db
      .query("loans")
      .withIndex("by_status_end", (q) => q.eq("status", "approved").lt("endDate", day))
      .collect();

    const result = [];
    for (const loan of loans) {
      const done = await ctx.db
        .query("automationEvents")
        .withIndex("by_key", (q) => q.eq("key", reminderKey(loan._id, day)))
        .unique();
      if (done?.status === "sent") continue;

      const [tool, borrower] = await Promise.all([
        ctx.db.get(loan.toolId),
        ctx.db.get(loan.borrowerId),
      ]);
      result.push({
        loanId: loan._id,
        toolName: tool?.name ?? "a tool",
        borrower: { userId: loan.borrowerId, name: borrower?.name ?? "Neighbor" },
        endDate: loan.endDate,
        daysOverdue: daysBetween(loan.endDate, day),
      });
    }
    return { runDate: day, loans: result };
  },
});

export const loanExists = internalQuery({
  args: { loanId: v.string() },
  handler: async (ctx, { loanId }) => {
    const id = ctx.db.normalizeId("loans", loanId);
    return id ? (await ctx.db.get(id)) !== null : false;
  },
});

/** Admin view: latest failures from any automation, so nothing fails silently. */
export const recentFailures = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const events = await ctx.db.query("automationEvents").order("desc").take(200);
    return events
      .filter((e) => e.status === "failed" || e.kind === "workflow_error")
      .slice(0, 20)
      .map((e) => ({ _id: e._id, kind: e.kind, detail: e.detail, at: e.updatedAt }));
  },
});
