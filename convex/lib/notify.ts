import type { Doc } from "../_generated/dataModel";
import { internal } from "../_generated/api";
import type { MutationCtx } from "../_generated/server";

/**
 * Queues a webhook call to n8n for a loan event. Runs after the mutation commits,
 * so a failing webhook never blocks or rolls back the user's action.
 *
 * Data minimization: only what the notification needs. The recipient is identified
 * by internal id and first name; no email, no data about the other party.
 */
export async function queueLoanNotification(
  ctx: MutationCtx,
  loan: Doc<"loans">,
  toolName: string,
) {
  // A new request goes to the lender; every later status change goes to the borrower.
  const recipientId = loan.status === "pending" ? loan.ownerId : loan.borrowerId;
  const recipient = await ctx.db.get(recipientId);
  if (!recipient) return;

  await ctx.scheduler.runAfter(0, internal.notifications.send, {
    payload: {
      // One loan reaches each status at most once, so this is a stable idempotency key.
      eventId: `${loan._id}:${loan.status}`,
      event: loan.status === "pending" ? "request_created" : "status_changed",
      loanId: loan._id,
      status: loan.status,
      toolName,
      startDate: loan.startDate,
      endDate: loan.endDate,
      recipient: { userId: recipient._id, name: recipient.name },
    },
    attempt: 1,
  });
}
