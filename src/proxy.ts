import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

const isPublicRoute = createRouteMatcher([
  "/login(.*)",
  "/signup(.*)",
  "/api/agentmail/webhook(.*)",
  "/api/outreach/process(.*)",
  "/api/email/track(.*)",
  "/api/email/cleanup(.*)",
  "/api/tracking/(.*)",
  // External API + MCP surface — authenticated by API key (see
  // src/lib/api/auth.ts), not Clerk sessions.
  "/api/v1/(.*)",
  "/api/mcp(.*)",
]);

const hasClerkConfig = Boolean(process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY);

export const proxy = hasClerkConfig
  ? clerkMiddleware(async (auth, request) => {
      if (!isPublicRoute(request)) {
        await auth.protect({
          unauthenticatedUrl: new URL("/login", request.url).toString(),
        });
      }
    })
  : () => NextResponse.next();

export const config = {
  matcher: [
    "/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    "/(api|trpc)(.*)",
  ],
};
