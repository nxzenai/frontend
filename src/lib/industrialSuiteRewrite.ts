// Pure helpers for the /industrial-suite reverse proxy. Kept free of imports so
// they can be unit-tested directly with `node --test`.
//
// Every rewrite here is derived from the Industrial Suite source (portal.py and
// the six product static frontends). The suite emits root-relative URLs such as
// "/login", "/docflow/api/..." and "/assets/industrial-ui.css"; the browser must
// see them under /industrial-suite so it never leaves the AI Studio origin.

export const PREFIX = "/industrial-suite";

// Upstream cookie name -> browser cookie name. Namespacing keeps the suite's
// session isolated from AI Studio cookies on the same localhost origin.
export const COOKIE_NAME_MAP: Record<string, string> = {
  nxzenai_platform_session: "industrial_suite_nxzenai_platform_session",
  nxzenai_csrf: "industrial_suite_nxzenai_csrf",
};

const BROWSER_TO_UPSTREAM_COOKIE = new Map(
  Object.entries(COOKIE_NAME_MAP).map(([upstream, browser]) => [browser, upstream]),
);

/**
 * Build the Cookie header for the upstream. Only the two namespaced suite
 * cookies are forwarded (renamed to what portal.py reads); every other browser
 * cookie, including AI Studio cookies and any un-namespaced `nxzenai_*`
 * cookie, stays on the AI Studio side.
 */
export function mapRequestCookies(header: string | null): string | null {
  if (!header) return null;
  const cookies = new Map<string, string>();
  for (const part of header.split(";")) {
    const separator = part.indexOf("=");
    if (separator < 1) continue;
    const upstreamName = BROWSER_TO_UPSTREAM_COOKIE.get(part.slice(0, separator).trim());
    // The browser sends the most specific path first; keep the first value.
    if (upstreamName && !cookies.has(upstreamName)) {
      cookies.set(upstreamName, part.slice(separator + 1).trim());
    }
  }
  return cookies.size ? [...cookies].map(([name, value]) => `${name}=${value}`).join("; ") : null;
}

/** Rename a suite Set-Cookie and scope it to /industrial-suite. */
export function rewriteSetCookie(cookie: string): string {
  const name = cookie.match(/^\s*([^=;\s]+)=/)?.[1];
  let rewritten = cookie;
  if (name && name in COOKIE_NAME_MAP) {
    rewritten = rewritten.replace(/^\s*[^=;\s]+=/, `${COOKIE_NAME_MAP[name]}=`);
  }
  rewritten = rewritten.replace(/;\s*domain=[^;]*/gi, "");
  let hasPath = false;
  rewritten = rewritten.replace(/;\s*path=([^;]*)/gi, (_match, value: string) => {
    hasPath = true;
    const path = value.trim() || "/";
    return `; Path=${path === "/" ? PREFIX : toPublicPath(path)}`;
  });
  return hasPath ? rewritten : `${rewritten}; Path=${PREFIX}`;
}

/**
 * The NxZenAI backend origin (plus any deployment base path) from the Studio
 * API URL: http://127.0.0.1:8001/api/v1 -> http://127.0.0.1:8001.
 */
export function backendBaseFromApiUrl(apiUrl: string): string {
  const url = new URL(apiUrl);
  url.pathname = url.pathname.replace(/\/api\/v\d+\/?$/, "").replace(/\/$/, "");
  url.search = "";
  url.hash = "";
  return url.toString().replace(/\/$/, "");
}

/** Map an upstream root-relative path to the browser-facing path, exactly once. */
export function toPublicPath(path: string): string {
  if (path === PREFIX || path.startsWith(`${PREFIX}/`) || path.startsWith(`${PREFIX}?`)) return path;
  if (path === "" || path === "/") return `${PREFIX}/`;
  return `${PREFIX}${path.startsWith("/") ? path : `/${path}`}`;
}

/**
 * /industrial-suite/<path> -> /<path>, preserving the trailing slash and the
 * raw (still percent-encoded) path characters.
 */
export function toUpstreamPath(publicPathname: string): string {
  if (!publicPathname.startsWith(PREFIX)) return publicPathname || "/";
  return publicPathname.slice(PREFIX.length) || "/";
}

function isUpstreamHost(url: URL, upstreamOrigin: string): boolean {
  const upstream = new URL(upstreamOrigin);
  if (url.host === upstream.host) return true;
  return url.port === upstream.port && ["127.0.0.1", "localhost"].includes(url.hostname);
}

/** Rewrite an upstream Location header once (portal emits /, /login?next=..., /docflow/...). */
export function rewriteLocation(value: string, upstreamOrigin: string): string {
  if (value.startsWith("/") && !value.startsWith("//")) return toPublicPath(value);
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith("//")) {
    try {
      const parsed = new URL(value);
      if (isUpstreamHost(parsed, upstreamOrigin)) {
        return `${toPublicPath(parsed.pathname)}${parsed.search}${parsed.hash}`;
      }
    } catch {
      // Leave unusual values untouched.
    }
  }
  return value;
}

// A root-relative URL that is not protocol-relative and not already prefixed.
const NOT_PREFIXED = String.raw`(?!\/)(?!industrial-suite(?:[\/?#"'\x60)]|$))`;
const QUOTE = String.raw`["'\x60]`;

// href="/..", src="/..", action="/..", formaction="/..", poster="/.." — in HTML
// and in JS template strings that build markup (e.g. `<a href="/docflow/api/...">`).
const ATTRIBUTE_URL = new RegExp(String.raw`(\b(?:href|src|action|formaction|poster)\s*=\s*${QUOTE})\/${NOT_PREFIXED}`, "gi");
// CSS url(/...)
const CSS_URL = new RegExp(String.raw`(url\(\s*["']?)\/${NOT_PREFIXED}`, "gi");
// Navigation and element URLs assigned from JS: location='/login',
// location.href='/', exportLink.href='/docflow/api/report/export.csv?'+params.
const JS_ASSIGNMENT = new RegExp(String.raw`((?:\blocation|\.href|\.src|\.action)\s*=(?!=)\s*${QUOTE})\/${NOT_PREFIXED}`, "g");
const JS_NAVIGATION_CALL = new RegExp(String.raw`((?:\blocation\.(?:assign|replace)|\bwindow\.open)\(\s*${QUOTE})\/${NOT_PREFIXED}`, "g");
// portal.py reads the CSRF token with /(?:^|; )nxzenai_csrf=([^;]+)/; the browser
// cookie is namespaced, so point that lookup at the browser name.
const CSRF_COOKIE_LOOKUP = /\(\?:\^\|; \)nxzenai_csrf=/g;
// Team Access invitation link: location.origin+d.registration_url, where the
// JSON registration_url is "/register?invite=...".
const REGISTRATION_URL = /(\blocation\.origin\s*\+\s*)(?=[A-Za-z_$][\w$]*\.registration_url\b)/g;

/**
 * Runs first on every suite HTML page. All suite API calls go through fetch()
 * with root-relative URLs, many built dynamically (e.g. '/docflow/api'+path or
 * api('/api/admin/users/'+id+'/access')), so they are prefixed at call time
 * instead of by rewriting string literals.
 */
export const CLIENT_SHIM = `<script data-industrial-suite-proxy>(()=>{const P=${JSON.stringify(PREFIX)};const fix=u=>typeof u==="string"&&u.startsWith("/")&&!u.startsWith("//")&&u!==P&&!u.startsWith(P+"/")&&!u.startsWith(P+"?")?P+u:u;const abs=u=>{try{const x=new URL(u,location.href);if(x.origin!==location.origin)return u;const p=fix(x.pathname);return p===x.pathname?u:x.origin+p+x.search+x.hash}catch{return u}};const f=window.fetch;window.fetch=function(i,o){if(typeof i==="string")i=fix(i);else if(i instanceof URL)i=abs(i.href);else if(i instanceof Request){const u=abs(i.url);if(u!==i.url)i=new Request(u,i)}return f.call(this,i,o)};const x=XMLHttpRequest.prototype.open;XMLHttpRequest.prototype.open=function(m,u,...r){return x.call(this,m,typeof u==="string"?fix(u):u instanceof URL?abs(u.href):u,...r)}})();</script>`;

const HEAD_OPEN = /<head(?:\s[^>]*)?>/i;

export function rewriteSuiteText(text: string, kind: "html" | "css" | "js"): string {
  if (kind === "css") return text.replace(CSS_URL, `$1${PREFIX}/`);

  let out = text;

  out = out
    .replace(ATTRIBUTE_URL, `$1${PREFIX}/`)
    .replace(CSS_URL, `$1${PREFIX}/`)
    .replace(JS_ASSIGNMENT, `$1${PREFIX}/`)
    .replace(JS_NAVIGATION_CALL, `$1${PREFIX}/`)
    .replace(CSRF_COOKIE_LOOKUP, `(?:^|; )${COOKIE_NAME_MAP.nxzenai_csrf}=`)
    .replace(REGISTRATION_URL, `$1${JSON.stringify(PREFIX)}+`);

  if (kind === "html" && !out.includes("data-industrial-suite-proxy")) {
    const head = out.match(HEAD_OPEN);
    if (head && head.index !== undefined) {
      const at = head.index + head[0].length;
      out = out.slice(0, at) + CLIENT_SHIM + out.slice(at);
    } else {
      out = CLIENT_SHIM + out;
    }
  }
  return out;
}

/** Which responses get text rewriting; downloads and binaries pass through untouched. */
export function rewriteKind(contentType: string, contentDisposition: string | null): "html" | "css" | "js" | null {
  if (contentDisposition && /attachment/i.test(contentDisposition)) return null;
  const type = contentType.toLowerCase();
  if (type.includes("text/html") || type.includes("application/xhtml+xml")) return "html";
  if (type.includes("text/css")) return "css";
  if (type.includes("javascript") || type.includes("ecmascript")) return "js";
  return null;
}
