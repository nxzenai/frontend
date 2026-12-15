import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";

// next.config.ts sets skipTrailingSlashRedirect so the Industrial Suite keeps its trailing-slash
// URLs (/industrial-suite/, /industrial-suite/docflow/), which its pages' relative links rely on.
// Every other path keeps Next.js's default behaviour: a permanent redirect without the slash.
const INDUSTRIAL_PREFIX = "/industrial-suite";

export function proxy(request: NextRequest) {
  // The raw request URL: nextUrl may already be normalized without the trailing slash.
  const url = new URL(request.url);
  const { pathname } = url;
  if (pathname === INDUSTRIAL_PREFIX || pathname.startsWith(`${INDUSTRIAL_PREFIX}/`)) {
    return NextResponse.next();
  }
  if (pathname.length > 1 && pathname.endsWith("/")) {
    url.pathname = pathname.replace(/\/+$/, "") || "/";
    return NextResponse.redirect(url, 308);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image).*)"],
};
