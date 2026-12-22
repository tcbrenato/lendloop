import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { signRequest } from "./lib/hmac";
import { addDays, setup, TODAY } from "./test.setup";

const SECRET = "test-n8n-to-convex-secret";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  process.env.N8N_TO_CONVEX_SECRET = SECRET;
});
afterEach(() => {
  vi.unstubAllGlobals();
  delete process.env.N8N_TO_CONVEX_SECRET;
  delete process.env.N8N_NOTIFY_WEBHOOK_URL;
  delete process.env.CONVEX_TO_N8N_SECRET;
});

/** Sets up an approved loan that ended two days ago. */
async function withOverdueLoan() {
  const ctx = await setup();
  const loanId = await ctx.t.run((db) =>
    db.db.insert("loans", {
      toolId: ctx.aliceTool,
      ownerId: ctx.alice.id,
      borrowerId: ctx.bob.id,
      startDate: addDays(TODAY(), -5),
      endDate: addDays(TODAY(), -2),
      status: "approved",
    }),
  );
  return { ...ctx, loanId };
}

async function signedFetch(
  t: Awaited<ReturnType<typeof setup>>["t"],
  method: "GET" | "POST",
  path: string,
  payload?: unknown,
  secret = SECRET,
) {
  const body = payload === undefined ? "" : JSON.stringify(payload);
  const headers = await signRequest(secret, method, path, body);
  return t.fetch(path, { method, headers, body: method === "POST" ? body : undefined });
}

const countEvents = (t: Awaited<ReturnType<typeof setup>>["t"]) =>
  t.run(async (ctx) => (await ctx.db.query("automationEvents").collect()).length);

describe("HMAC on Convex HTTP endpoints", () => {
  test("accepts a valid signature", async () => {
    const { t, loanId } = await withOverdueLoan();
    const res = await signedFetch(t, "GET", "/n8n/overdue-loans");
    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data.loans).toHaveLength(1);
    expect(data.loans[0]).toEqual({
      loanId,
      toolName: "Cordless drill",
      borrower: { userId: expect.any(String), name: "bob" },
      endDate: addDays(TODAY(), -2),
      daysOverdue: 2,
    });
  });

  test("rejects missing, wrong and expired signatures", async () => {
    const { t } = await setup();
    expect((await t.fetch("/n8n/overdue-loans", { method: "GET" })).status).toBe(401);
    expect((await signedFetch(t, "GET", "/n8n/overdue-loans", undefined, "wrong-secret")).status).toBe(401);

    const old = await signRequest(SECRET, "GET", "/n8n/overdue-loans", "", Date.now() - 10 * 60_000);
    expect((await t.fetch("/n8n/overdue-loans", { method: "GET", headers: old })).status).toBe(401);
  });

  test("a signature for one endpoint cannot be replayed on another", async () => {
    const { t, loanId } = await withOverdueLoan();
    const body = JSON.stringify({ loanId, runDate: TODAY(), status: "sent" });
    const headers = await signRequest(SECRET, "POST", "/n8n/workflow-error", body);
    const res = await t.fetch("/n8n/reminder-status", { method: "POST", headers, body });
    expect(res.status).toBe(401);
  });

  test("a tampered body is rejected", async () => {
    const { t, loanId } = await withOverdueLoan();
    const body = JSON.stringify({ loanId, runDate: TODAY(), status: "failed" });
    const headers = await signRequest(SECRET, "POST", "/n8n/reminder-status", body);
    const tampered = body.replace("failed", "sent");
    const res = await t.fetch("/n8n/reminder-status", { method: "POST", headers, body: tampered });
    expect(res.status).toBe(401);
  });
});

describe("idempotent reminder write-back", () => {
  test("the same reminder reported three times creates one record", async () => {
    const { t, loanId } = await withOverdueLoan();
    const payload = { loanId, runDate: TODAY(), status: "sent", detail: "Reminder sent to bob" };

    const first = await (await signedFetch(t, "POST", "/n8n/reminder-status", payload)).json();
    const second = await (await signedFetch(t, "POST", "/n8n/reminder-status", payload)).json();
    await signedFetch(t, "POST", "/n8n/reminder-status", payload);

    expect(first.created).toBe(true);
    expect(second.created).toBe(false);
    expect(await countEvents(t)).toBe(1);
  });

  test("a reminded loan is not returned again the same day", async () => {
    const { t, loanId } = await withOverdueLoan();
    await signedFetch(t, "POST", "/n8n/reminder-status", { loanId, runDate: TODAY(), status: "sent" });
    const data = await (await signedFetch(t, "GET", "/n8n/overdue-loans")).json();
    expect(data.loans).toEqual([]);
  });

  test("failed then sent updates the same record; sent is never downgraded", async () => {
    const { t, loanId } = await withOverdueLoan();
    const report = (status: string) =>
      signedFetch(t, "POST", "/n8n/reminder-status", { loanId, runDate: TODAY(), status });

    await report("failed");
    await report("sent");
    await report("failed"); // a late retry of the failed attempt
    const events = await t.run((ctx) => ctx.db.query("automationEvents").collect());
    expect(events).toHaveLength(1);
    expect(events[0].status).toBe("sent");
  });

  test("invalid payloads are refused", async () => {
    const { t, loanId } = await withOverdueLoan();
    const post = (payload: unknown) => signedFetch(t, "POST", "/n8n/reminder-status", payload);
    expect((await post({ loanId, runDate: "2001-01-01", status: "sent" })).status).toBe(400);
    expect((await post({ loanId, runDate: TODAY(), status: "maybe" })).status).toBe(400);
    expect((await post({ loanId: "nope", runDate: TODAY(), status: "sent" })).status).toBe(404);
    expect(await countEvents(t)).toBe(0);
  });

  test("workflow errors are recorded once per execution", async () => {
    const { t } = await setup();
    const payload = { executionId: "42", workflowName: "Overdue reminders", message: "timeout" };
    await signedFetch(t, "POST", "/n8n/workflow-error", payload);
    await signedFetch(t, "POST", "/n8n/workflow-error", payload);
    expect(await countEvents(t)).toBe(1);
  });
});

describe("outgoing notification webhook", () => {
  async function sendOnce(t: Awaited<ReturnType<typeof setup>>["t"], loanId: Id<"loans">, userId: Id<"users">) {
    await t.action(internal.notifications.send, {
      attempt: 1,
      payload: {
        eventId: `${loanId}:approved`,
        event: "status_changed",
        loanId,
        status: "approved",
        toolName: "Cordless drill",
        startDate: "2030-01-01",
        endDate: "2030-01-02",
        recipient: { userId, name: "bob" },
      },
    });
  }

  test("signs the request, and a retried event is logged once", async () => {
    const { t, loanId, bob } = await withOverdueLoan();
    process.env.N8N_NOTIFY_WEBHOOK_URL = "http://n8n.test/webhook/lendloop-loan-event";
    process.env.CONVEX_TO_N8N_SECRET = "convex-to-n8n";
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);

    await sendOnce(t, loanId, bob.id);
    await sendOnce(t, loanId, bob.id);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const headers = init.headers as Record<string, string>;
    expect(headers["x-lendloop-signature"]).toMatch(/^[0-9a-f]{64}$/);
    expect(headers["x-lendloop-timestamp"]).toMatch(/^\d+$/);
    expect(await countEvents(t)).toBe(1);
  });

  test("a failing webhook schedules a retry instead of failing silently", async () => {
    const { t, loanId, bob } = await withOverdueLoan();
    process.env.N8N_NOTIFY_WEBHOOK_URL = "http://n8n.test/webhook/lendloop-loan-event";
    process.env.CONVEX_TO_N8N_SECRET = "convex-to-n8n";
    vi.stubGlobal("fetch", vi.fn(async () => new Response("down", { status: 503 })));

    await sendOnce(t, loanId, bob.id);
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs).toHaveLength(1);
    expect((jobs[0].args[0] as { attempt: number }).attempt).toBe(2);
  });
});
