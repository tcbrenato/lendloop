/// <reference types="vite/client" />
import { convexTest } from "convex-test";
import { api, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { today } from "./lib/dates";
import schema from "./schema";

// Every Convex module (including _generated) except the test files.
export const modules = import.meta.glob(["./**/*.ts", "./**/*.js", "!./**/*.test.ts", "!./**/*.d.ts", "!./test.setup.ts"]);

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export const TODAY = () => today();

/** A fresh database with two users and one admin, each signed in through a fake identity. */
export async function setup() {
  const t = convexTest(schema, modules);

  const signIn = async (name: string) => {
    const as = t.withIdentity({
      subject: name,
      tokenIdentifier: `test|${name}`,
      givenName: name,
      email: `${name}@example.com`,
    });
    const id = (await as.mutation(api.users.store, {})) as Id<"users">;
    return { as, id };
  };

  const alice = await signIn("alice");
  const bob = await signIn("bob");
  const admin = await signIn("admin");
  await t.mutation(internal.users.setRole, { email: "admin@example.com", role: "admin" });

  const aliceTool = await alice.as.mutation(api.tools.create, {
    name: "Cordless drill",
    category: "power_tools",
    condition: "good",
    description: "18V with two batteries",
  });

  return { t, alice, bob, admin, aliceTool };
}
