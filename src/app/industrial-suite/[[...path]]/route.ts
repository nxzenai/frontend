import { NextRequest, NextResponse } from "next/server";

import { getIndustrialSuiteBackendBase } from "@/lib/industrialSuiteConfig";
import {
  mapRequestCookies,
  PREFIX,
  rewriteKind,
  rewriteLocation,
  rewriteSetCookie,
  rewriteSuiteText,
  toUpstreamPath,
} from "@/lib/industrialSuiteRewrite";

// Request headers never forwarded upstream. `cookie` is rebuilt from the
// namespaced suite cookies only; `content-length` is recomputed by fetch.
const REQUEST_HEADERS_TO_DROP = new Set([
  "connection",
  "content-length",
  "cookie",
  "expect",
  "host",
  "keep-alive",
  "proxy-authenticate",
  "proxy-authorization",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
  "accept-encoding",
]);

// Response headers rebuilt or invalid after proxying. fetch() already decoded
// any content-encoding, so the original encoding/length no longer apply.
const RESPONSE_HEADERS_TO_DROP = new Set([
  "connection",
  "content-encoding",
  "content-length",
  "keep-alive",
  "location",
  "proxy-authenticate",
  "proxy-authorization",
  "set-cookie",
  "te",
  "trailer",
  "transfer-encoding",
  "upgrade",
]);

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

function upstreamRequestHeaders(request: NextRequest, backendUrl: URL): Headers {
  const headers = new Headers();
  request.headers.forEach((value, key) => {
    if (!REQUEST_HEADERS_TO_DROP.has(key.toLowerCase())) headers.set(key, value);
  });
  headers.set("host", backendUrl.host);

  const cookies = mapRequestCookies(request.headers.get("cookie"));
  if (cookies) headers.set("cookie", cookies);

  // The suite gateway rejects state-changing tool requests whose Origin differs
  // from its own scheme://host. That host is now the backend, whose scheme can
  // differ behind a TLS-terminating load balancer, so the same-origin check is
  // made here: a same-origin Origin is verified and dropped, while a cross-site
  // Origin is forwarded unchanged and the gateway rejects it.
  const origin = request.headers.get("origin");
  if (origin && origin === request.nextUrl.origin) headers.delete("origin");
  // The suite never reads Referer; do not leak AI Studio URLs to it.
  headers.delete("referer");
  return headers;
}

function browserResponseHeaders(source: Headers, backendOrigin: string): Headers {
  const target = new Headers();
  source.forEach((value, key) => {
    if (!RESPONSE_HEADERS_TO_DROP.has(key.toLowerCase())) target.set(key, value);
  });

  const location = source.get("location");
  if (location) target.set("location", rewriteLocation(location, backendOrigin));

  for (const cookie of source.getSetCookie()) target.append("set-cookie", rewriteSetCookie(cookie));
  return target;
}

async function proxy(request: NextRequest) {
  // The Industrial Suite is served by the NxZenAI backend at /industrial-suite.
  const backend = getIndustrialSuiteBackendBase();
  const backendUrl = new URL(backend);
  // Raw pathname: trailing slash and percent-encoding are preserved.
  const target = `${backend}${PREFIX}${toUpstreamPath(request.nextUrl.pathname)}${request.nextUrl.search}`;

  const init: RequestInit = {
    method: request.method,
    headers: upstreamRequestHeaders(request, backendUrl),
    redirect: "manual",
    cache: "no-store",
  };
  if (request.method !== "GET" && request.method !== "HEAD") {
    // Raw bytes, unparsed: multipart boundaries, file bytes, JSON and form
    // bodies reach the upstream exactly as the browser sent them.
    init.body = await request.arrayBuffer();
  }

  let upstreamResponse: Response;
  try {
    upstreamResponse = await fetch(target, init);
  } catch {
    return NextResponse.json({ error: "Industrial Suite is unavailable." }, { status: 502 });
  }

  const headers = browserResponseHeaders(upstreamResponse.headers, backend);
  const status = upstreamResponse.status;
  if (NULL_BODY_STATUSES.has(status) || request.method === "HEAD") {
    return new NextResponse(null, { status, headers });
  }

  const kind = rewriteKind(
    upstreamResponse.headers.get("content-type") || "",
    upstreamResponse.headers.get("content-disposition"),
  );
  if (kind) {
    const body = rewriteSuiteText(await upstreamResponse.text(), kind);
    return new NextResponse(body, { status, headers });
  }

  // Binary and download responses (CSV, PDF, images, octet-stream) stream through.
  return new NextResponse(upstreamResponse.body, { status, headers });
}

export const dynamic = "force-dynamic";

export const GET = proxy;
export const HEAD = proxy;
export const POST = proxy;
export const PUT = proxy;
export const PATCH = proxy;
export const DELETE = proxy;
export const OPTIONS = proxy;
