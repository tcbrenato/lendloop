import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// The board is for signed-in users only. Real authorization still happens in every
// Convex function; this only avoids rendering the page for anonymous visitors.
const isProtected = createRouteMatcher(["/board(.*)"]);

export default clerkMiddleware(async (auth, request) => {
  if (isProtected(request)) await auth.protect();
});

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
