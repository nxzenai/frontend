// NxZenAI Industrial Suite pages, served by the main NxZenAI frontend under /industrial-suite.
//
// Port of the verified standalone frontend server (NxZenAI_Industrial_Suite/frontend/server.mjs).
// Pages are composed server-side from the vendored Industrial UI in ../industrial-suite (markup,
// product scripts and access checks unchanged), using the Industrial session the browser holds for
// the NxZenAI backend. Differences, all for the integration:
//   * unauthenticated visitors go to /industrial-suite/connect, which exchanges the NxZenAI sign-in
//     for the Industrial session (or sends them to /login); the Industrial sign-in page
//     (/industrial-suite/login) is shown only after an Industrial-only sign-out;
//   * standalone registration/bootstrap pages are not served (NxZenAI is the identity authority);
//     invitation links go to /industrial-suite/invite/accept, which bypasses the sign-in hop;
//   * page scripts call the API on this site's own origin (forwarded to the main NxZenAI backend by
//     next.config.ts), so the session cookies belong to this site; ports 8100-8108 are never used.
import { readFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const dynamic = "force-dynamic";

const BASE = "/industrial-suite";
const UI_ROOT = path.join(process.cwd(), "industrial-suite");
const DISABLED = new Set(["knowledge-assistant", "knowledge", "training-hub", "training"]);
const REGISTER_LINK = '<p><a href="register">Have an invitation? Complete registration</a></p>';
const TYPES: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".txt": "text/plain; charset=utf-8", ".csv": "text/csv; charset=utf-8", ".webp": "image/webp", ".png": "image/png", ".svg": "image/svg+xml" };
const ASSETS: Record<string, string> = {
  "industrial-ui.css": "shared/industrial_ui.css",
  "industrial-ui.js": "shared/industrial_ui.js",
  "api-client.js": "lib/api/client.js",
  "team-admin.js": "app/partials/team-admin.js",
  "data-management.js": "app/partials/data-management.js",
  "nxzenai-logo.webp": "public/assets/nxzenai-logo.webp",
};

/* eslint-disable @typescript-eslint/no-explicit-any */
type Session = { email: string; organization_id: string; role: string; products: string[]; permissions: string[] };
type Ctx = { base: string; api: string; studioApi: string; names: Record<string, string> };
type Send = (status: number, body: BodyInit | null, type?: string, extra?: Record<string, string>) => Response;

class HttpError extends Error {
  status: number;
  constructor(status: number, detail: string) { super(detail); this.status = status; }
}

// The vendored modules read their own partials relative to their location, so they are loaded by
// Node from disk rather than bundled.
const ui = (rel: string): Promise<any> => import(/* webpackIgnore: true */ /* turbopackIgnore: true */ pathToFileURL(path.join(UI_ROOT, rel)).href);

const trim = (value: unknown) => String(value ?? "").trim().replace(/\/+$/, "");
const originOf = (value: unknown) => {
  const text = trim(value);
  return text ? new URL(text).origin : "";
};
// NxZenAI API base URL (includes /api/v1), used for the NxZenAI sign-out call.
const studioApi = () => trim(process.env.NEXT_PUBLIC_STUDIO_API_URL);
// Where this server reaches the Industrial API (the main NxZenAI backend, paths /api/industrial/*).
// Browsers never use it: they call this site's own origin and next.config.ts forwards the request.
const backendInternalUrl = () => originOf(process.env.INDUSTRIAL_BACKEND_INTERNAL_URL || studioApi()).replace("://localhost", "://127.0.0.1");

function securityHeaders(origins: string[]) {
  const extra = [...new Set(origins.filter(Boolean))].map((o) => ` ${o}`).join("");
  return {
    "X-Content-Type-Options": "nosniff", "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
    "Content-Security-Policy": `default-src 'self'; style-src 'self' 'unsafe-inline'; script-src 'self' 'unsafe-inline'; img-src 'self' data: blob:${extra}; font-src 'self'; connect-src 'self'${extra}; frame-ancestors 'none'`,
    "Cache-Control": "no-store",
  };
}

async function backend(apiPath: string, request: Request): Promise<any> {
  let response: Response;
  try {
    response = await fetch(backendInternalUrl() + apiPath, { headers: { cookie: request.headers.get("cookie") || "", accept: "application/json" }, cache: "no-store" });
  } catch {
    throw new HttpError(502, "Industrial Suite backend is unavailable");
  }
  if (response.status === 401) return null;
  if (!response.ok) throw new HttpError(502, "Industrial Suite backend is unavailable");
  return response.json();
}

async function session(request: Request, PRODUCT_ORDER: string[]): Promise<Session | null> {
  const me = await backend("/api/industrial/auth/me", request);
  return me && { email: me.email, organization_id: me.organization, role: me.role, products: me.products.filter((p: string) => PRODUCT_ORDER.includes(p)), permissions: me.permissions };
}

async function handle(request: Request, ctx: Ctx, send: Send, redirect: (location: string) => Response): Promise<Response> {
  const { PRODUCT_ORDER, isAdmin } = await ui("components/suite-shell.mjs");
  const pages = await ui("app/pages.mjs");
  const { composeProductPage, withApiOrigin } = await ui("app/product-page.mjs");
  const url = new URL(request.url);
  if (url.pathname === BASE) return redirect(BASE + "/" + url.search);
  const sub = url.pathname.slice(BASE.length) || "/";
  const parts = sub.split("/").filter(Boolean);
  // No Industrial session: exchange the NxZenAI sign-in, unless the user explicitly signed out of
  // the Industrial Suite (marker set by its Sign out button); then the Industrial sign-in page.
  const signedOut = /(?:^|;\s*)nxz_industrial_signed_out=1(?:;|$)/.test(request.headers.get("cookie") || "");
  const connect = (next: string) => redirect(signedOut ? `${BASE}/login` : `${BASE}/connect?next=${encodeURIComponent(next)}`);

  if (parts[0] === "assets" && parts.length === 2 && ASSETS[parts[1]]) {
    return send(200, new Uint8Array(await readFile(path.join(UI_ROOT, ASSETS[parts[1]]))), TYPES[path.extname(parts[1])]);
  }
  // Invitation links never enter the NxZenAI sign-in hop below: the acceptance page
  // (src/app/industrial-suite/invite/accept) decides which account is onboarded. Legacy standalone
  // links (/register?invite=TOKEN) move there with the token intact.
  const invite = sub === "/register" ? url.searchParams.get("invite") : null;
  if (invite) return redirect(`${BASE}/invite/accept?token=${encodeURIComponent(invite)}`);
  if (sub === "/invite" || sub === "/invite/" || sub === "/invite/accept/") return redirect(`${BASE}/invite/accept${url.search}`);
  // No registration or bootstrap pages: NxZenAI is the identity authority.
  if (sub === "/register" || sub === "/bootstrap") return connect(BASE + "/");

  const s = await session(request, PRODUCT_ORDER);
  // Industrial sign-in page, shown after an Industrial-only sign-out (existing Industrial
  // credentials). Its registration link is dropped because registration stays disabled.
  if (sub === "/login") {
    if (s) return redirect(BASE + "/");
    return send(200, pages.loginPage(ctx).replace(REGISTER_LINK, ""));
  }
  if (sub === "/") {
    if (!s) return connect(BASE + "/");
    const { products } = await backend("/api/industrial/products", request);
    return send(200, pages.dashboardPage(s, products, ctx));
  }
  if (sub === "/team") return redirect(BASE + "/team/");
  if (sub === "/team/") {
    if (!s) return connect(BASE + "/team/");
    return isAdmin(s) ? redirect(BASE + "/admin/team") : send(200, pages.myAccessPage(s, ctx));
  }
  if (sub === "/admin" || sub === "/admin/") {
    if (!s) return connect(BASE + "/admin/team");
    return isAdmin(s) ? redirect(BASE + "/admin/team") : send(403, pages.adminDeniedPage(s, ctx));
  }
  // Super Admin test-data reset (the API enforces super_admin as well).
  if (sub === "/admin/data-management" || sub === "/admin/data-management/") {
    if (!s) return connect(BASE + "/admin/data-management");
    if (s.role !== "super_admin") throw new HttpError(403, "Data Management is restricted to Super Admin");
    const { dataManagementPage } = await ui("app/data-management.mjs");
    return send(200, dataManagementPage(s, ctx));
  }
  if (sub === "/admin/team") {
    if (!s) return connect(BASE + "/admin/team");
    return isAdmin(s) ? send(200, pages.teamAdminPage(s, ctx)) : send(403, pages.teamDeniedPage(s, ctx));
  }

  const key = parts[0];
  if (DISABLED.has(key)) throw new HttpError(404, "Module is not available in this client release");
  if (!PRODUCT_ORDER.includes(key)) throw new HttpError(404, "Unknown module");
  if (parts.length === 1 && !sub.endsWith("/")) return redirect(`${BASE}/${key}/${url.search}`);
  if (!s) return connect(url.pathname);
  if (!s.products.includes(key)) throw new HttpError(403, "This product is not assigned to your account");
  if (!s.permissions.some((p: string) => p.startsWith(key + ".") && p.endsWith(".read"))) throw new HttpError(403, "The assigned role does not permit this product action");
  const productFile = (name: string) => path.join(UI_ROOT, "products", key, name);
  if (parts.length === 1) {
    return send(200, composeProductPage(await readFile(productFile("index.html"), "utf8"), key, s, ctx));
  }
  if (parts.length === 2 && parts[1] === "team") {
    if (!isAdmin(s)) throw new HttpError(403, "Administrator only");
    return send(200, composeProductPage(await readFile(productFile("team.html"), "utf8"), key, s, ctx));
  }
  if (parts.length === 3 && parts[1] === "static" && /^[A-Za-z0-9_.-]+$/.test(parts[2]) && !parts[2].startsWith(".")) {
    const type = TYPES[path.extname(parts[2])];
    if (!type) throw new HttpError(404, "Not Found");
    const raw = await readFile(productFile(parts[2])).catch(() => { throw new HttpError(404, "Not Found"); });
    const textual = type.startsWith("text/html") || type.startsWith("text/javascript") || type.startsWith("text/css");
    return send(200, textual ? withApiOrigin(raw.toString("utf8"), ctx) : new Uint8Array(raw), type);
  }
  throw new HttpError(404, "Not Found");
}

async function respond(request: Request): Promise<Response> {
  const { PRODUCT_NAME } = await ui("components/suite-shell.mjs");
  const ctx: Ctx = { base: BASE, api: "", studioApi: studioApi(), names: PRODUCT_NAME };
  const headers = securityHeaders([originOf(ctx.studioApi)]);
  const head = request.method === "HEAD";
  const send: Send = (status, body, type = "text/html; charset=utf-8", extra = {}) =>
    new Response(head ? null : body, { status, headers: { ...headers, "Content-Type": type, ...extra } });
  const redirect = (location: string) => send(303, "", "text/plain; charset=utf-8", { Location: location });
  try {
    return await handle(request, ctx, send, redirect);
  } catch (error: any) {
    const status = error instanceof HttpError ? error.status : 500;
    if (!(error instanceof HttpError)) console.error("[industrial-suite]", error);
    let s: Session | null = null;
    try {
      if (status !== 502) s = await session(request, (await ui("components/suite-shell.mjs")).PRODUCT_ORDER);
    } catch {
      // render without identity
    }
    const { errorPage } = await ui("app/pages.mjs");
    return send(status, errorPage(status, status === 500 ? "Unexpected error" : error.message, s, ctx));
  }
}

export async function GET(request: Request) {
  return respond(request);
}

export async function HEAD(request: Request) {
  return respond(request);
}
