import { auth } from "@clerk/nextjs/server";
import { Suspense, type ReactNode } from "react";

/**
 * Anonymous visitors are sent to sign in before the board renders.
 * This is a convenience: the data is protected by the checks in each Convex function.
 * The session read sits inside <Suspense> so the rest of the route can still be prerendered.
 */
export default function BoardLayout({ children }: LayoutProps<"/board">) {
  return (
    <Suspense fallback={<p className="p-6 text-stone-500">Loading…</p>}>
      <RequireSignIn>{children}</RequireSignIn>
    </Suspense>
  );
}

async function RequireSignIn({ children }: { children: ReactNode }) {
  await auth.protect();
  return children;
}
