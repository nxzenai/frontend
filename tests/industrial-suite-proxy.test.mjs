import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { JSDOM } from "jsdom";

import {
  backendBaseFromApiUrl,
  CLIENT_SHIM,
  mapRequestCookies,
  rewriteKind,
  rewriteLocation,
  rewriteSetCookie,
  rewriteSuiteText,
  toUpstreamPath,
} from "../src/lib/industrialSuiteRewrite.ts";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const BACKEND = "http://127.0.0.1:8001";

// Fixtures below are copied from the Industrial Suite gateway output
// (portal.py shell/TEAM_SCRIPT and product pages after portal._rewrite).

test("paths keep trailing slash, query-free encoding, and never double-prefix", () => {
  assert.equal(toUpstreamPath("/industrial-suite"), "/");
  assert.equal(toUpstreamPath("/industrial-suite/"), "/");
  assert.equal(toUpstreamPath("/industrial-suite/login"), "/login");
  assert.equal(toUpstreamPath("/industrial-suite/copilot/"), "/copilot/");
  assert.equal(toUpstreamPath("/industrial-suite/docflow/api/documents/a%20b/original"), "/docflow/api/documents/a%20b/original");
});

test("redirects are rewritten once", () => {
  assert.equal(rewriteLocation("/", BACKEND), "/industrial-suite/");
  assert.equal(rewriteLocation("/login", BACKEND), "/industrial-suite/login");
  assert.equal(rewriteLocation("/login?next=/docflow/", BACKEND), "/industrial-suite/login?next=/docflow/");
  assert.equal(rewriteLocation("/copilot/", BACKEND), "/industrial-suite/copilot/");
  // Trailing-slash redirect from the gateway (sees root-relative paths) ...
  assert.equal(rewriteLocation("http://127.0.0.1:8001/copilot/", BACKEND), "/industrial-suite/copilot/");
  // ... and from the backend's own mount.
  assert.equal(rewriteLocation("http://127.0.0.1:8001/industrial-suite/", BACKEND), "/industrial-suite/");
  assert.equal(rewriteLocation("/industrial-suite/copilot/", BACKEND), "/industrial-suite/copilot/");
  assert.equal(rewriteLocation("https://example.com/x", BACKEND), "https://example.com/x");
  assert.equal(
    rewriteLocation("https://api.example.com/copilot/", "https://api.example.com"),
    "/industrial-suite/copilot/",
  );
});

test("the suite backend is the NxZenAI backend from NEXT_PUBLIC_STUDIO_API_URL", () => {
  assert.equal(backendBaseFromApiUrl("http://127.0.0.1:8001/api/v1"), "http://127.0.0.1:8001");
  assert.equal(backendBaseFromApiUrl("http://127.0.0.1:8001/api/v1/"), "http://127.0.0.1:8001");
  assert.equal(backendBaseFromApiUrl("https://coral-app-8t2db.ondigitalocean.app/api/v1"), "https://coral-app-8t2db.ondigitalocean.app");
  assert.equal(backendBaseFromApiUrl("https://example.com/backend/api/v1"), "https://example.com/backend");
});

test("no separate Industrial Suite service is referenced anywhere in the frontend", () => {
  const oldPort = ["81", "00"].join("");
  const files = [
    "src/app/industrial-suite/[[...path]]/route.ts",
    "src/lib/industrialSuiteConfig.ts",
    "src/lib/industrialSuiteRewrite.ts",
    "src/app/agentic-ai/page.tsx",
    "src/app/agentic-ai/industrial-suite/page.tsx",
    ".env.example",
  ];
  for (const file of files) {
    const text = read(file);
    assert.ok(!text.includes(oldPort), `${file} references the old suite port`);
    assert.doesNotMatch(text, /INDUSTRIAL_SUITE_UPSTREAM|NEXT_PUBLIC_INDUSTRIAL_SUITE_URL/, file);
  }
  assert.match(read("src/lib/industrialSuiteConfig.ts"), /NEXT_PUBLIC_STUDIO_API_URL/);
});

test("only namespaced suite cookies reach the upstream", () => {
  assert.equal(
    mapRequestCookies("access_token=studio; nxzenai_csrf=stray; industrial_suite_nxzenai_platform_session=S; industrial_suite_nxzenai_csrf=C; industrial_suite_nxzenai_csrf=older"),
    "nxzenai_platform_session=S; nxzenai_csrf=C",
  );
  assert.equal(mapRequestCookies("access_token=studio"), null);
});

test("suite Set-Cookie is renamed and scoped to /industrial-suite", () => {
  assert.equal(
    rewriteSetCookie("nxzenai_platform_session=T; HttpOnly; Max-Age=28800; Path=/; SameSite=lax"),
    "industrial_suite_nxzenai_platform_session=T; HttpOnly; Max-Age=28800; Path=/industrial-suite; SameSite=lax",
  );
  assert.equal(
    rewriteSetCookie('nxzenai_csrf=""; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/; SameSite=strict'),
    'industrial_suite_nxzenai_csrf=""; expires=Thu, 01 Jan 1970 00:00:00 GMT; Max-Age=0; Path=/industrial-suite; SameSite=strict',
  );
});

test("suite HTML links, navigation, CSRF lookup and invitation URL are mapped", () => {
  const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/industrial-ui.css"></head><body><header><a href="/"><img src="/assets/nxzenai-logo.webp"></a><a href="/docflow/">DocFlow</a><a href="/team/">Team</a><a href="https://example.com/">x</a><a href="#top">t</a><a href="mailto:a@b.c">m</a><a href="//cdn.example.com/x.js">c</a><a href="/industrial-suite/quality/">q</a></header><script>const c=document.cookie.match(/(?:^|; )nxzenai_csrf=([^;]+)/);fetch('/auth/logout').then(()=>{location='/login'});exportLink.href='/copilot/api/report/export.csv?'+p;inviteLink.value=location.origin+d.registration_url;api('/api/admin/users/'+id+'/access');x.split('/');if(location.href==='/x'){}</script></body></html>`;
  const out = rewriteSuiteText(html, "html");
  for (const expected of [
    'href="/industrial-suite/assets/industrial-ui.css"',
    'href="/industrial-suite/"',
    'src="/industrial-suite/assets/nxzenai-logo.webp"',
    'href="/industrial-suite/docflow/"',
    'href="/industrial-suite/team/"',
    'href="https://example.com/"',
    'href="#top"',
    'href="mailto:a@b.c"',
    'href="//cdn.example.com/x.js"',
    'href="/industrial-suite/quality/"',
    "/(?:^|; )industrial_suite_nxzenai_csrf=([^;]+)/",
    "location='/industrial-suite/login'",
    "exportLink.href='/industrial-suite/copilot/api/report/export.csv?'",
    'location.origin+"/industrial-suite"+d.registration_url',
    // Dynamic API paths are left for the runtime shim, never string-rewritten.
    "api('/api/admin/users/'+id+'/access')",
    "x.split('/')",
    "location.href==='/x'",
    "fetch('/auth/logout')",
  ]) assert.ok(out.includes(expected), `missing: ${expected}`);
  assert.ok(out.indexOf("data-industrial-suite-proxy") < out.indexOf("<link"), "shim must run before page scripts");
  assert.doesNotMatch(out, /industrial-suite\/industrial-suite/);
  assert.equal(rewriteSuiteText(out, "html"), out, "rewriting is idempotent");
});

test("the head shim is not confused by <header>", () => {
  const out = rewriteSuiteText("<html><body><header>x</header></body></html>", "html");
  assert.ok(out.startsWith("<script data-industrial-suite-proxy>"));
});

test("downloads and binaries are never text-rewritten", () => {
  assert.equal(rewriteKind("text/csv; charset=utf-8", 'attachment; filename="x.csv"'), null);
  assert.equal(rewriteKind("text/html", 'attachment; filename="x.html"'), null);
  assert.equal(rewriteKind("application/pdf", null), null);
  assert.equal(rewriteKind("image/png", null), null);
  assert.equal(rewriteKind("application/octet-stream", null), null);
  assert.equal(rewriteKind("text/html; charset=utf-8", null), "html");
  assert.equal(rewriteKind("text/javascript", null), "js");
});

test("client shim prefixes fetch and XHR calls exactly once", async () => {
  const dom = new JSDOM(`<!doctype html><html><head></head><body></body></html>`, {
    url: "http://localhost:3001/industrial-suite/docflow/",
    runScripts: "outside-only",
  });
  const seen = [];
  dom.window.fetch = (input) => { seen.push(typeof input === "string" ? input : input.url ?? String(input)); return Promise.resolve(); };
  dom.window.eval(CLIENT_SHIM.replace(/^<script[^>]*>|<\/script>$/g, ""));
  for (const url of ["/docflow/api/documents/7/match", "/api/auth/login", "/industrial-suite/auth/logout", "https://example.com/x", "//cdn.example.com/x"]) {
    await dom.window.fetch(url);
  }
  await dom.window.fetch(new dom.window.URL("/auth/logout", "http://localhost:3001"));
  assert.deepEqual(seen, [
    "/industrial-suite/docflow/api/documents/7/match",
    "/industrial-suite/api/auth/login",
    "/industrial-suite/auth/logout",
    "https://example.com/x",
    "//cdn.example.com/x",
    "http://localhost:3001/industrial-suite/auth/logout",
  ]);
});

test("Agentic AI opens the suite login in the same tab under /industrial-suite", () => {
  const page = read("src/app/agentic-ai/page.tsx");
  assert.match(page, /<a\s+href="\/industrial-suite\/login"/);
  assert.doesNotMatch(page, /target="_blank"|https?:\/\/(?:127\.0\.0\.1|localhost):\d/);
  const suite = read("src/app/agentic-ai/industrial-suite/page.tsx");
  for (const route of ["docflow/", "copilot/", "inventory/", "quality/", "energy/", "maintenance/"]) {
    assert.match(suite, new RegExp(`"${route}"`));
  }
});

test("trailing slashes survive for /industrial-suite only", () => {
  assert.match(read("next.config.ts"), /skipTrailingSlashRedirect: true/);
  const proxy = read("src/proxy.ts");
  assert.match(proxy, /industrial-suite/);
  assert.match(proxy, /308/);
});
