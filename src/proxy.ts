import { clerkMiddleware } from "@clerk/nextjs/server";

// Makes the Clerk session available to server code. Access checks live where the data is:
// `src/app/board/layout.tsx` for the page, and every Convex function for the data itself.
export default clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals and static files.
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
