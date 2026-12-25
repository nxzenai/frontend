/**
 * Local-only test servers for the browser runtime security suite. Synthetic data only; no NxZenAI
 * service, credential or production URL is involved.
 *
 *   APP      http://127.0.0.1:4310  harness page (holds a synthetic token, cookie and storage) and an
 *                                   app-origin /api/* stub that records any request it receives
 *   RUNTIME  http://localhost:4311  /py-runtime/* with the production response headers
 *   NOCSP    http://localhost:4313  same files, CSP header missing (runtime must refuse to start)
 *   TAMPER_P http://localhost:4314  one package wheel altered by one byte (import must fail)
 *   TAMPER_C http://localhost:4315  python_stdlib.zip altered by one byte (start must fail)
 *   API      http://127.0.0.1:4312  stub "authenticated API" that records every request and upgrade
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize, resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { stripTypeScriptTypes } from "node:module";

const here = dirname(fileURLToPath(import.meta.url));
const frontend = resolve(here, "..");
const publicDir = join(frontend, "public");
const libDir = join(frontend, "src", "lib");
const protocolUrl = new URL("../src/lib/pyRuntime/protocol.ts", import.meta.url);
const { runtimeResponseHeaders } = await import(protocolUrl.href);

export const PORTS = { app: 4310, runtime: 4311, api: 4312, nocsp: 4313, tamperPackage: 4314, tamperCore: 4315 };
export const APP_ORIGIN = `http://127.0.0.1:${PORTS.app}`;
export const API_ORIGIN = `http://127.0.0.1:${PORTS.api}`;
const runtimeOrigin = (port) => `http://localhost:${port}`;

const records = [];
const record = (server, req) => records.push({
  server, method: req.method, url: req.url, origin: req.headers.origin ?? null,
  cookie: Boolean(req.headers.cookie), authorization: Boolean(req.headers.authorization),
});

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".json": "application/json", ".wasm": "application/wasm", ".zip": "application/octet-stream", ".whl": "application/octet-stream",
};

function safeJoin(rootDir, urlPath) {
  const decoded = decodeURIComponent(urlPath.split("?")[0]);
  const full = normalize(join(rootDir, decoded));
  return full.startsWith(rootDir + "/") ? full : null;
}

function tamper(bytes) {
  const copy = Buffer.from(bytes);
  copy[Math.floor(copy.length / 2)] ^= 0x01;
  return copy;
}

function runtimeServer(port, variant) {
  const origin = runtimeOrigin(port);
  return createServer((req, res) => {
    const path = req.url.split("?")[0];
    if (!path.startsWith("/py-runtime/")) { record(`runtime-${variant}-outside-path`, req); res.writeHead(404).end(); return; }
    const file = safeJoin(publicDir, path);
    if (!file || !existsSync(file) || !statSync(file).isFile()) { res.writeHead(404).end(); return; }
    let body = readFileSync(file);
    if (variant === "tamperPackage" && /numpy-.*\.whl$/.test(path)) body = tamper(body);
    if (variant === "tamperCore" && path.endsWith("python_stdlib.zip")) body = tamper(body);
    const headers = { ...runtimeResponseHeaders(path, origin, [APP_ORIGIN]), "Content-Type": TYPES[extname(path)] ?? "application/octet-stream" };
    if (variant === "nocsp") delete headers["Content-Security-Policy"];
    if (!headers["Cache-Control"]) headers["Cache-Control"] = "public, max-age=3600";
    res.writeHead(200, headers).end(body);
  });
}

const HARNESS = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>runtime harness</title></head>
<body><div id="out"></div><script type="module">
import { BrowserPythonRuntime } from "/lib/pyRuntime/bridge";
localStorage.setItem("token", "synthetic-e2e-token");
sessionStorage.setItem("token", "synthetic-e2e-session");
document.cookie = "nxzenai_csrf=synthetic-e2e-csrf; path=/; SameSite=Lax";
document.cookie = "industrial_session=synthetic-e2e-session; path=/; SameSite=None";
window.__pwned = undefined;
window.BrowserPythonRuntime = BrowserPythonRuntime;
/** Same rendering rules the notebook UI uses: text as text, PNG only as a data: image. */
window.renderOutputs = (outputs) => {
  const root = document.getElementById("out");
  for (const output of outputs) {
    if (output.kind === "image") {
      const img = document.createElement("img");
      img.src = "data:image/png;base64," + output.base64;
      root.appendChild(img);
    } else {
      const pre = document.createElement("pre");
      pre.textContent = output.kind === "error" ? output.traceback : output.text;
      root.appendChild(pre);
    }
  }
};
window.harnessReady = true;
</script></body></html>`;

const app = createServer((req, res) => {
  const path = req.url.split("?")[0];
  if (path === "/harness.html") { res.writeHead(200, { "Content-Type": TYPES[".html"] }).end(HARNESS); return; }
  if (path === "/__records") { res.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(records)); return; }
  if (path === "/__reset") { records.length = 0; res.writeHead(204).end(); return; }
  if (path.startsWith("/lib/")) {
    const file = safeJoin(libDir, path.slice(4) + (extname(path) ? "" : ".ts"));
    if (!file || !existsSync(file)) { res.writeHead(404).end(); return; }
    const js = stripTypeScriptTypes(readFileSync(file, "utf8"), { mode: "strip" });
    res.writeHead(200, { "Content-Type": TYPES[".js"] }).end(js);
    return;
  }
  if (path.startsWith("/api/")) {
    record("app-api", req);
    res.writeHead(200, { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" }).end('{"leaked":true}');
    return;
  }
  res.writeHead(404).end();
});

const api = createServer((req, res) => {
  record("api", req);
  res.writeHead(200, {
    "Content-Type": "application/json", "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Headers": "*", "Access-Control-Allow-Methods": "*",
  }).end('{"leaked":true}');
});
api.on("upgrade", (req, socket) => { record("api-upgrade", req); socket.destroy(); });

const servers = [
  [app, PORTS.app, "127.0.0.1"], [api, PORTS.api, "127.0.0.1"],
  // "localhost" may resolve to ::1 or 127.0.0.1; a dual-stack bind serves both.
  [runtimeServer(PORTS.runtime, "normal"), PORTS.runtime, "::"],
  [runtimeServer(PORTS.nocsp, "nocsp"), PORTS.nocsp, "::"],
  [runtimeServer(PORTS.tamperPackage, "tamperPackage"), PORTS.tamperPackage, "::"],
  [runtimeServer(PORTS.tamperCore, "tamperCore"), PORTS.tamperCore, "::"],
];
await Promise.all(servers.map(([server, port, host]) => new Promise((ok) => server.listen(port, host, ok))));
console.log("runtime e2e servers listening");
