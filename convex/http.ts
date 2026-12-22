import { httpRouter } from "convex/server";
import type { Id } from "./_generated/dataModel";
import { internal } from "./_generated/api";
import { httpAction, type ActionCtx } from "./_generated/server";
import { reminderKey } from "./automation";
import { isValidDay, today } from "./lib/dates";
import { SIGNATURE_HEADER, TIMESTAMP_HEADER, verifySignature } from "./lib/hmac";

// Endpoints called by n8n. Every request must carry a valid HMAC signature made with
// N8N_TO_CONVEX_SECRET; anything else gets 401 before any data is read or written.

const MAX_BODY_BYTES = 10_000;

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json" },
  });
}

/** Verifies the signature and returns the raw body, or an error response. */
async function authenticate(request: Request): Promise<{ body: string } | { error: Response }> {
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return { error: json({ error: "payload too large" }, 413) };

  const result = await verifySignature({
    secret: process.env.N8N_TO_CONVEX_SECRET,
    method: request.method,
    path: new URL(request.url).pathname,
    body,
    timestamp: request.headers.get(TIMESTAMP_HEADER),
    signature: request.headers.get(SIGNATURE_HEADER),
  });
  if (!result.ok) {
    console.warn(`Rejected n8n request: ${result.reason}`);
    // Do not tell the caller which check failed.
    return { error: json({ error: "unauthorized" }, 401) };
  }
  return { body };
}

function parseJson(body: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(body);
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** Accepts today or yesterday only (a run that started just before midnight UTC). */
function isRecentDay(day: string) {
  const now = Date.now();
  return isValidDay(day) && (day === today(now) || day === today(now - 86_400_000));
}

async function overdueLoans(ctx: ActionCtx, request: Request) {
  const auth = await authenticate(request);
  if ("error" in auth) return auth.error;
  return json(await ctx.runQuery(internal.automation.overdueLoans, { runDate: today() }));
}

async function reminderStatus(ctx: ActionCtx, request: Request) {
  const auth = await authenticate(request);
  if ("error" in auth) return auth.error;

  const data = parseJson(auth.body);
  const { loanId, runDate, status, detail, attempts } = data ?? {};
  if (
    typeof loanId !== "string" ||
    typeof runDate !== "string" ||
    !isRecentDay(runDate) ||
    (status !== "sent" && status !== "failed")
  ) {
    return json({ error: "invalid payload" }, 400);
  }
  if (!(await ctx.runQuery(internal.automation.loanExists, { loanId }))) {
    return json({ error: "unknown loan" }, 404);
  }

  const result = await ctx.runMutation(internal.automation.record, {
    key: reminderKey(loanId as Id<"loans">, runDate),
    loanId: loanId as Id<"loans">,
    kind: "reminder",
    status,
    detail: typeof detail === "string" ? detail.slice(0, 200) : `Reminder ${status}`,
    attempts: typeof attempts === "number" ? attempts : 1,
  });
  return json(result);
}

async function workflowError(ctx: ActionCtx, request: Request) {
  const auth = await authenticate(request);
  if ("error" in auth) return auth.error;

  const data = parseJson(auth.body);
  const { executionId, workflowName, nodeName, message } = data ?? {};
  if (typeof executionId !== "string" || typeof workflowName !== "string") {
    return json({ error: "invalid payload" }, 400);
  }
  const where = typeof nodeName === "string" ? ` at "${nodeName}"` : "";
  const why = typeof message === "string" ? `: ${message}` : "";
  const result = await ctx.runMutation(internal.automation.record, {
    key: `workflow_error:${executionId}`,
    kind: "workflow_error",
    status: "failed",
    detail: `n8n "${workflowName}" failed${where}${why}`.slice(0, 300),
    attempts: 1,
  });
  return json(result);
}

const http = httpRouter();
http.route({ path: "/n8n/overdue-loans", method: "GET", handler: httpAction(overdueLoans) });
http.route({ path: "/n8n/reminder-status", method: "POST", handler: httpAction(reminderStatus) });
http.route({ path: "/n8n/workflow-error", method: "POST", handler: httpAction(workflowError) });
export default http;
