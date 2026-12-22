import { auth } from "@clerk/nextjs/server";

/**
 * Anonymous visitors are sent to sign in before the board renders.
 * This is a convenience: the data is protected by the checks in each Convex function.
 */
export default async function BoardLayout({ children }: LayoutProps<"/board">) {
  await auth.protect();
  return children;
}
