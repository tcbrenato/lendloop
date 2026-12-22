import type { AuthConfig } from "convex/server";

// Convex verifies Clerk-issued JWTs. CLERK_JWT_ISSUER_DOMAIN is set in the Convex dashboard.
export default {
  providers: [
    {
      domain: process.env.CLERK_JWT_ISSUER_DOMAIN!,
      applicationID: "convex",
    },
  ],
} satisfies AuthConfig;
