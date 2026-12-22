import { beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import { addDays, setup, TODAY } from "./test.setup";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

describe("borrow requests", () => {
  test.each([
    ["end before start", 5, 2, "End date is before start date"],
    ["start in the past", -1, 2, "Start date is in the past"],
    ["longer than 30 days", 1, 31, "limited to 30 days"],
  ])("rejects %s", async (_label, start, end, message) => {
    const { bob, aliceTool } = await setup();
    await expect(
      bob.as.mutation(api.loans.request, {
        toolId: aliceTool,
        startDate: addDays(TODAY(), start),
        endDate: addDays(TODAY(), end),
      }),
    ).rejects.toThrow(message);
  });

  test("rejects malformed dates", async () => {
    const { bob, aliceTool } = await setup();
    await expect(
      bob.as.mutation(api.loans.request, { toolId: aliceTool, startDate: "2030-02-30", endDate: "2030-03-01" }),
    ).rejects.toThrow("YYYY-MM-DD");
  });

  test("rejects borrowing your own tool", async () => {
    const { alice, aliceTool } = await setup();
    await expect(
      alice.as.mutation(api.loans.request, {
        toolId: aliceTool,
        startDate: addDays(TODAY(), 1),
        endDate: addDays(TODAY(), 2),
      }),
    ).rejects.toThrow("own tool");
  });

  test("rejects ranges that overlap an approved loan, allows the rest", async () => {
    const { alice, bob, admin, aliceTool } = await setup();
    const range = (a: number, b: number) => ({
      toolId: aliceTool,
      startDate: addDays(TODAY(), a),
      endDate: addDays(TODAY(), b),
    });
    const loanId = await bob.as.mutation(api.loans.request, range(2, 5));
    await alice.as.mutation(api.loans.approve, { loanId });

    await expect(admin.as.mutation(api.loans.request, range(5, 7))).rejects.toThrow("already booked");
    await expect(admin.as.mutation(api.loans.request, range(0, 2))).rejects.toThrow("already booked");
    await expect(admin.as.mutation(api.loans.request, range(3, 4))).rejects.toThrow("already booked");
    await admin.as.mutation(api.loans.request, range(6, 8)); // touching but not overlapping
  });

  test("two overlapping pending requests: approving the second is refused", async () => {
    const { alice, bob, admin, aliceTool } = await setup();
    const range = { toolId: aliceTool, startDate: addDays(TODAY(), 1), endDate: addDays(TODAY(), 3) };
    const first = await bob.as.mutation(api.loans.request, range);
    const second = await admin.as.mutation(api.loans.request, range);
    await alice.as.mutation(api.loans.approve, { loanId: first });
    await expect(alice.as.mutation(api.loans.approve, { loanId: second })).rejects.toThrow("overlaps");
  });

  test("status transitions follow pending -> approved -> returned", async () => {
    const { alice, bob, aliceTool } = await setup();
    const loanId = await bob.as.mutation(api.loans.request, {
      toolId: aliceTool,
      startDate: addDays(TODAY(), 1),
      endDate: addDays(TODAY(), 2),
    });
    await expect(alice.as.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("Only approved");
    await alice.as.mutation(api.loans.approve, { loanId });
    await expect(alice.as.mutation(api.loans.decline, { loanId })).rejects.toThrow("Only pending");
    await alice.as.mutation(api.loans.markReturned, { loanId });
    const [loan] = await bob.as.query(api.loans.myRequests, {});
    expect(loan.status).toBe("returned");
  });

  test("a new request queues one notification for the lender only", async () => {
    const { t, bob, alice, aliceTool } = await setup();
    await bob.as.mutation(api.loans.request, {
      toolId: aliceTool,
      startDate: addDays(TODAY(), 1),
      endDate: addDays(TODAY(), 2),
    });
    const jobs = await t.run((ctx) => ctx.db.system.query("_scheduled_functions").collect());
    expect(jobs).toHaveLength(1);
    const { payload } = jobs[0].args[0] as { payload: Record<string, unknown> };
    expect(payload.recipient).toEqual({ userId: alice.id, name: "alice" });
    // Data minimization: no emails or borrower identity in the webhook payload.
    expect(JSON.stringify(payload)).not.toContain("@example.com");
    expect(JSON.stringify(payload)).not.toContain(bob.id);
  });
});
