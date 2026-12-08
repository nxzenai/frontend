import { NextRequest, NextResponse } from "next/server";

// next.config.ts sets skipTrailingSlashRedirect so /industrial-suite/... keeps
// its trailing slash. Everywhere else, restore Next's default behaviour of
// permanently redirecting "/path/" to "/path".
export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname === "/industrial-suite" || pathname.startsWith("/industrial-suite/")) return;
  if (pathname.length > 1 && pathname.endsWith("/")) {
    // A plain URL: NextURL.clone() re-serializes with the original trailing slash.
    const url = new URL(request.url);
    url.pathname = pathname.replace(/\/+$/, "") || "/";
    return NextResponse.redirect(url, 308);
  }
}

export const config = {
  matcher: ["/((?!_next/|industrial-suite).*)"],
};
