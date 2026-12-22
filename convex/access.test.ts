import { beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { addDays, setup, TODAY } from "./test.setup";

// Scheduled notifications are queued but never run in these tests.
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
});

const newTool = {
  name: "Ladder",
  category: "other",
  condition: "fair",
  description: "",
} as const;

describe("anonymous visitors", () => {
  test("cannot call signed-in functions", async () => {
    const { t } = await setup();
    await expect(t.mutation(api.tools.create, newTool)).rejects.toThrow("Not authenticated");
    await expect(t.query(api.tools.list, { today: TODAY() })).rejects.toThrow("Not authenticated");
    await expect(t.query(api.loans.myRequests, {})).rejects.toThrow("Not authenticated");
  });

  test("public list returns only id, name and category", async () => {
    const { t } = await setup();
    const tools = await t.query(api.tools.listPublic, { today: TODAY() });
    expect(tools).toHaveLength(1);
    expect(Object.keys(tools[0]).sort()).toEqual(["_id", "category", "name"]);
  });
});

describe("listings belong to their owner", () => {
  test("owner is the caller, whatever the client sends", async () => {
    const { t, bob } = await setup();
    // Extra fields such as ownerId are rejected by the argument validator.
    await expect(
      bob.as.mutation(api.tools.create, { ...newTool, ownerId: "someone-else" } as never),
    ).rejects.toThrow();
    const id = await bob.as.mutation(api.tools.create, newTool);
    const tool = await t.run((ctx) => ctx.db.get(id));
    expect(tool?.ownerId).toBe(bob.id);
  });

  test("other users cannot edit or delete a listing", async () => {
    const { bob, aliceTool } = await setup();
    await expect(
      bob.as.mutation(api.tools.update, { toolId: aliceTool, ...newTool }),
    ).rejects.toThrow("Not your tool");
    await expect(bob.as.mutation(api.tools.remove, { toolId: aliceTool })).rejects.toThrow("Not your tool");
  });

  test("owner can edit and delete", async () => {
    const { t, alice, aliceTool } = await setup();
    await alice.as.mutation(api.tools.update, { toolId: aliceTool, ...newTool });
    expect((await t.run((ctx) => ctx.db.get(aliceTool)))?.name).toBe("Ladder");
    await alice.as.mutation(api.tools.remove, { toolId: aliceTool });
    expect(await t.run((ctx) => ctx.db.get(aliceTool))).toBeNull();
  });

  test("an admin, and only an admin, can remove any listing", async () => {
    const { t, bob, admin, aliceTool } = await setup();
    await expect(bob.as.mutation(api.tools.adminRemove, { toolId: aliceTool })).rejects.toThrow("Admin only");
    await admin.as.mutation(api.tools.adminRemove, { toolId: aliceTool });
    expect(await t.run((ctx) => ctx.db.get(aliceTool))).toBeNull();
  });
});

describe("loan actions are limited to the people involved", () => {
  async function withRequest() {
    const ctx = await setup();
    const loanId = await ctx.bob.as.mutation(api.loans.request, {
      toolId: ctx.aliceTool,
      startDate: addDays(TODAY(), 1),
      endDate: addDays(TODAY(), 3),
    });
    return { ...ctx, loanId };
  }

  test("only the lender can approve, decline or mark returned", async () => {
    const { bob, admin, alice, loanId } = await withRequest();
    for (const who of [bob, admin]) {
      await expect(who.as.mutation(api.loans.approve, { loanId })).rejects.toThrow("Only the lender");
      await expect(who.as.mutation(api.loans.decline, { loanId })).rejects.toThrow("Only the lender");
    }
    await alice.as.mutation(api.loans.approve, { loanId });
    await expect(bob.as.mutation(api.loans.markReturned, { loanId })).rejects.toThrow("Only the lender");
    await alice.as.mutation(api.loans.markReturned, { loanId });
  });

  test("only the borrower can cancel their request", async () => {
    const { alice, bob, loanId } = await withRequest();
    await expect(alice.as.mutation(api.loans.cancel, { loanId })).rejects.toThrow("Not your request");
    await bob.as.mutation(api.loans.cancel, { loanId });
  });

  test("each user only sees their own requests", async () => {
    const { alice, bob, admin } = await withRequest();
    expect(await bob.as.query(api.loans.myRequests, {})).toHaveLength(1);
    expect(await alice.as.query(api.loans.myRequests, {})).toHaveLength(0);
    expect(await alice.as.query(api.loans.incoming, {})).toHaveLength(1);
    expect(await admin.as.query(api.loans.incoming, {})).toHaveLength(0);
  });
});

describe("admin-only functions", () => {
  test("regular users are refused", async () => {
    const { bob, alice } = await setup();
    await expect(bob.as.query(api.loans.all, {})).rejects.toThrow("Admin only");
    await expect(bob.as.query(api.users.listForAdmin, {})).rejects.toThrow("Admin only");
    await expect(bob.as.query(api.automation.recentFailures, {})).rejects.toThrow("Admin only");
    await expect(
      bob.as.mutation(api.users.setTrustedLender, { userId: bob.id, trusted: true }),
    ).rejects.toThrow("Admin only");
    await expect(
      alice.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true }),
    ).rejects.toThrow("Admin only");
  });

  test("admin can mark a Trusted Lender and see all loans", async () => {
    const { t, admin, alice } = await setup();
    await admin.as.mutation(api.users.setTrustedLender, { userId: alice.id, trusted: true });
    expect((await t.run((ctx) => ctx.db.get(alice.id)))?.trustedLender).toBe(true);
    expect(await admin.as.query(api.loans.all, {})).toEqual([]);
  });

  test("role cannot be changed through the public API", async () => {
    const { bob } = await setup();
    expect("setRole" in api.users).toBe(false);
    // Signing in again keeps the stored role.
    await bob.as.mutation(api.users.store, {});
    expect((await bob.as.query(api.users.me, {}))?.role).toBe("user");
  });
});

describe("display names", () => {
  test("each user changes only their own name, and sign-in does not overwrite it", async () => {
    const { t, bob } = await setup();
    await bob.as.mutation(api.users.updateName, { name: "  Benny  " });
    await bob.as.mutation(api.users.store, {});
    expect((await t.run((ctx) => ctx.db.get(bob.id)))?.name).toBe("Benny");
    await expect(bob.as.mutation(api.users.updateName, { name: " " })).rejects.toThrow("required");
    await expect(bob.as.mutation(api.users.updateName, { name: "x".repeat(41) })).rejects.toThrow("at most");
    await expect(t.mutation(api.users.updateName, { name: "Eve" })).rejects.toThrow("Not authenticated");
  });

  test("an admin can be promoted by Clerk user id", async () => {
    const { t, bob } = await setup();
    await t.mutation(internal.users.setRole, { clerkUserId: "bob", role: "admin" });
    expect((await bob.as.query(api.users.me, {}))?.role).toBe("admin");
    await expect(t.mutation(internal.users.setRole, { role: "admin" })).rejects.toThrow("exactly one");
  });
});
