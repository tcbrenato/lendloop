import { v } from "convex/values";
import { internal } from "./_generated/api";
import { internalAction } from "./_generated/server";
import { signRequest } from "./lib/hmac";
import { loanStatus } from "./schema";

export const notificationPayload = v.object({
  eventId: v.string(),
  event: v.union(v.literal("request_created"), v.literal("status_changed")),
  loanId: v.id("loans"),
  status: loanStatus,
  toolName: v.string(),
  startDate: v.string(),
  endDate: v.string(),
  recipient: v.object({ userId: v.id("users"), name: v.string() }),
});

// Delay before attempt 2, 3, 4, 5.
const BACKOFF_MS = [10_000, 60_000, 5 * 60_000, 30 * 60_000];

/** Signs the payload and POSTs it to the n8n webhook, retrying with backoff. */
export const send = internalAction({
  args: { payload: notificationPayload, attempt: v.number() },
  handler: async (ctx, { payload, attempt }) => {
    const url = process.env.N8N_NOTIFY_WEBHOOK_URL;
    const secret = process.env.CONVEX_TO_N8N_SECRET;
    if (!url || !secret) {
      console.warn("n8n webhook not configured; skipping notification", payload.eventId);
      return;
    }

    const body = JSON.stringify(payload);
    let error: string;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const headers = await signRequest(secret, "POST", new URL(url).pathname, body);
      const response = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body,
        signal: controller.signal,
      });
      if (response.ok) {
        await ctx.runMutation(internal.automation.record, {
          key: `notification:${payload.eventId}`,
          loanId: payload.loanId,
          kind: "notification",
          status: "sent",
          detail: `Notified ${payload.recipient.name} (${payload.status})`,
          attempts: attempt,
        });
        return;
      }
      error = `HTTP ${response.status}`;
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      clearTimeout(timer);
    }

    const delay = BACKOFF_MS[attempt - 1];
    if (delay !== undefined) {
      console.warn(`Notification ${payload.eventId} failed (${error}); retry ${attempt + 1}`);
      await ctx.scheduler.runAfter(delay, internal.notifications.send, {
        payload,
        attempt: attempt + 1,
      });
      return;
    }
    // Out of retries: make the failure visible on the loan and in the admin view.
    console.error(`Notification ${payload.eventId} failed permanently: ${error}`);
    await ctx.runMutation(internal.automation.record, {
      key: `notification:${payload.eventId}`,
      loanId: payload.loanId,
      kind: "notification",
      status: "failed",
      detail: `Notification failed after ${attempt} attempts: ${error}`,
      attempts: attempt,
    });
  },
});
