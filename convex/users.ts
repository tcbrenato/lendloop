import { ConvexError, v } from "convex/values";
import { internalMutation, mutation, query } from "./_generated/server";
import { getCurrentUser, requireAdmin, requireUser } from "./lib/auth";

const DEFAULT_NAME = "Neighbor";
const MAX_NAME = 40;

/**
 * Creates or refreshes the caller's user row from their verified identity.
 * The display name comes from the token only on first sign-in; after that the
 * person controls it with `updateName`.
 */
export const store = mutation({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new ConvexError("Not authenticated");

    const tokenName = (identity.givenName ?? identity.name ?? identity.nickname)?.slice(0, MAX_NAME);
    const existing = await getCurrentUser(ctx);
    if (existing) {
      if (existing.email !== identity.email) {
        await ctx.db.patch(existing._id, { email: identity.email });
      }
      return existing._id;
    }
    const name = tokenName || DEFAULT_NAME;
    // New accounts are always plain users. Admins are promoted server-side only.
    return await ctx.db.insert("users", {
      tokenIdentifier: identity.tokenIdentifier,
      name,
      email: identity.email,
      role: "user",
      trustedLender: false,
    });
  },
});

/** Lets each person choose the name other members see. Never their email. */
export const updateName = mutation({
  args: { name: v.string() },
  handler: async (ctx, args) => {
    const me = await requireUser(ctx);
    const name = args.name.trim();
    if (!name) throw new ConvexError("Name is required");
    if (name.length > MAX_NAME) throw new ConvexError(`Name must be at most ${MAX_NAME} characters`);
    await ctx.db.patch(me._id, { name });
  },
});

/** The caller's own profile (role is read-only for the UI). */
export const me = query({
  args: {},
  handler: async (ctx) => {
    const user = await getCurrentUser(ctx);
    if (!user) return null;
    return { _id: user._id, name: user.name, role: user.role, trustedLender: user.trustedLender };
  },
});

export const listForAdmin = query({
  args: {},
  handler: async (ctx) => {
    await requireAdmin(ctx);
    const users = await ctx.db.query("users").collect();
    return users.map((u) => ({
      _id: u._id,
      name: u.name,
      email: u.email,
      role: u.role,
      trustedLender: u.trustedLender,
    }));
  },
});

export const setTrustedLender = mutation({
  args: { userId: v.id("users"), trusted: v.boolean() },
  handler: async (ctx, { userId, trusted }) => {
    await requireAdmin(ctx);
    const target = await ctx.db.get(userId);
    if (!target) throw new ConvexError("User not found");
    await ctx.db.patch(userId, { trustedLender: trusted });
  },
});

/**
 * Promote or demote an account. Internal: callable only from the Convex CLI or dashboard:
 *   npx convex run users:setRole '{"email":"admin@example.com","role":"admin"}'
 *   npx convex run users:setRole '{"clerkUserId":"user_123","role":"admin"}'
 * (the Clerk user id is shown in the Clerk dashboard; use it if tokens carry no email).
 */
export const setRole = internalMutation({
  args: {
    email: v.optional(v.string()),
    clerkUserId: v.optional(v.string()),
    role: v.union(v.literal("admin"), v.literal("user")),
  },
  handler: async (ctx, { email, clerkUserId, role }) => {
    if (!email === !clerkUserId) throw new ConvexError("Pass exactly one of email or clerkUserId");
    const user = email
      ? await ctx.db
          .query("users")
          .withIndex("by_email", (q) => q.eq("email", email))
          .unique()
      : // tokenIdentifier is "<issuer>|<subject>", and the subject is the Clerk user id.
        (await ctx.db.query("users").collect()).find((u) =>
          u.tokenIdentifier.endsWith(`|${clerkUserId}`),
        );
    if (!user) throw new ConvexError("No such user has signed in yet");
    await ctx.db.patch(user._id, { role });
    return { userId: user._id, role };
  },
});
