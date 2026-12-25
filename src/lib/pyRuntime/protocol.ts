/**
 * Message protocol between the Python Lab page (parent) and the sandboxed
 * browser runtime (iframe + worker). Everything coming from the runtime is
 * untrusted: user Python has full access to the runtime's JavaScript scope,
 * so it can post any message it likes. The parent accepts only the exact
 * shapes below and drops everything else.
 */

export const PROTOCOL_VERSION = 1;

/** iframe sandbox flags. Never add allow-same-origin: the opaque origin is the isolation boundary. */
export const RUNTIME_IFRAME_SANDBOX = "allow-scripts";

export const RUNTIME_LIMITS = {
  cellTimeoutMs: 30_000,
  runAllTimeoutMs: 300_000,
  maxCodeChars: 200_000,
  maxFileBytes: 20 * 1024 * 1024,
  maxSessionFileBytes: 50 * 1024 * 1024,
  maxFileNameChars: 128,
  maxTextChunkChars: 64 * 1024,
  maxTextPerCellChars: 1024 * 1024,
  maxImagesPerCell: 10,
  maxImageBase64Chars: Math.ceil((2 * 1024 * 1024 * 4) / 3) + 4,
  maxMessagesPerCell: 2_000,
  maxTracebackChars: 32 * 1024,
  maxViolationsBeforeTerminate: 5,
} as const;

export type RuntimeMessage =
  | { v: 1; session: string; type: "ready" }
  | { v: 1; session: string; type: "stdout" | "stderr" | "result"; cellId: string; text: string }
  | { v: 1; session: string; type: "image"; cellId: string; mime: "image/png"; base64: string }
  | { v: 1; session: string; type: "error"; cellId: string; ename: string; evalue: string; traceback: string }
  | { v: 1; session: string; type: "done"; cellId: string; ms: number }
  | { v: 1; session: string; type: "fatal"; code: RuntimeFatalCode };

export const RUNTIME_FATAL_CODES = [
  "CSP_NOT_ENFORCED", "WORKER_UNAVAILABLE", "WORKER_BLOCKED", "WORKER_CRASHED", "INTEGRITY_FAILED", "LOAD_FAILED",
] as const;
export type RuntimeFatalCode = (typeof RUNTIME_FATAL_CODES)[number];

export type ParentMessage =
  | { v: 1; session: string; type: "init" }
  | { v: 1; session: string; type: "run"; cellId: string; code: string }
  | { v: 1; session: string; type: "putFile"; name: string; bytes: ArrayBuffer }
  | { v: 1; session: string; type: "reset" };

const ID_PATTERN = /^[A-Za-z0-9_-]{1,64}$/;
const FILE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._ -]*$/;
const BASE64_PATTERN = /^[A-Za-z0-9+/]+={0,2}$/;
const PNG_SIGNATURE_BASE64 = "iVBORw0KGgo";

const FIELDS: Record<RuntimeMessage["type"], readonly string[]> = {
  ready: [],
  stdout: ["cellId", "text"],
  stderr: ["cellId", "text"],
  result: ["cellId", "text"],
  image: ["cellId", "mime", "base64"],
  error: ["cellId", "ename", "evalue", "traceback"],
  done: ["cellId", "ms"],
  fatal: ["code"],
};

export type ValidationResult = { ok: true; message: RuntimeMessage } | { ok: false; reason: string };

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function boundedString(value: unknown, max: number): value is string {
  return typeof value === "string" && value.length <= max;
}

/** Random per-session nonce; the opaque iframe's origin is "null", so this plus source identity authenticates messages. */
export function newSessionId(): string {
  const bytes = new Uint8Array(16);
  globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/**
 * Validate one message from the runtime. `expectedCellId` is the cell currently
 * running (null when idle): output for any other cell is rejected.
 */
export function validateRuntimeMessage(data: unknown, session: string, expectedCellId: string | null): ValidationResult {
  if (!isPlainObject(data)) return { ok: false, reason: "not_object" };
  if (data.v !== PROTOCOL_VERSION) return { ok: false, reason: "version" };
  if (typeof data.session !== "string" || data.session !== session) return { ok: false, reason: "session" };
  const type = data.type;
  if (typeof type !== "string" || !Object.prototype.hasOwnProperty.call(FIELDS, type)) return { ok: false, reason: "type" };
  const allowed = new Set(["v", "session", "type", ...FIELDS[type as RuntimeMessage["type"]]]);
  for (const key of Object.keys(data)) if (!allowed.has(key)) return { ok: false, reason: "extra_field" };

  if (type === "ready") return { ok: true, message: { v: 1, session, type } };
  if (type === "fatal") {
    if (!(RUNTIME_FATAL_CODES as readonly unknown[]).includes(data.code)) return { ok: false, reason: "fatal_code" };
    return { ok: true, message: { v: 1, session, type, code: data.code as RuntimeFatalCode } };
  }

  if (typeof data.cellId !== "string" || !ID_PATTERN.test(data.cellId)) return { ok: false, reason: "cell_id" };
  if (expectedCellId === null || data.cellId !== expectedCellId) return { ok: false, reason: "unexpected_cell" };
  const cellId = data.cellId;

  switch (type) {
    case "stdout":
    case "stderr":
    case "result":
      if (!boundedString(data.text, RUNTIME_LIMITS.maxTextChunkChars)) return { ok: false, reason: "text" };
      return { ok: true, message: { v: 1, session, type, cellId, text: data.text } };
    case "image":
      if (data.mime !== "image/png") return { ok: false, reason: "mime" };
      if (!boundedString(data.base64, RUNTIME_LIMITS.maxImageBase64Chars)) return { ok: false, reason: "image_size" };
      if (data.base64.length % 4 !== 0 || !BASE64_PATTERN.test(data.base64)) return { ok: false, reason: "image_encoding" };
      if (!data.base64.startsWith(PNG_SIGNATURE_BASE64)) return { ok: false, reason: "image_signature" };
      return { ok: true, message: { v: 1, session, type, cellId, mime: "image/png", base64: data.base64 } };
    case "error":
      if (!boundedString(data.ename, 256) || !boundedString(data.evalue, RUNTIME_LIMITS.maxTextChunkChars)
        || !boundedString(data.traceback, RUNTIME_LIMITS.maxTracebackChars)) return { ok: false, reason: "error_fields" };
      return { ok: true, message: { v: 1, session, type, cellId, ename: data.ename, evalue: data.evalue, traceback: data.traceback } };
    case "done":
      if (typeof data.ms !== "number" || !Number.isFinite(data.ms) || data.ms < 0) return { ok: false, reason: "ms" };
      return { ok: true, message: { v: 1, session, type, cellId, ms: data.ms } };
    default:
      return { ok: false, reason: "type" };
  }
}

/** Per-cell accounting enforced by the parent, independent of anything the runtime claims. */
export class CellOutputBudget {
  private messages = 0;
  private textChars = 0;
  private images = 0;

  /** Returns "accept", "truncate" (text over budget: drop and show a notice once) or "terminate". */
  admit(message: RuntimeMessage): "accept" | "truncate" | "terminate" {
    this.messages += 1;
    if (this.messages > RUNTIME_LIMITS.maxMessagesPerCell) return "terminate";
    if (message.type === "stdout" || message.type === "stderr" || message.type === "result") {
      if (this.textChars >= RUNTIME_LIMITS.maxTextPerCellChars) return "truncate";
      this.textChars += message.text.length;
      return this.textChars > RUNTIME_LIMITS.maxTextPerCellChars ? "truncate" : "accept";
    }
    if (message.type === "image") {
      this.images += 1;
      return this.images > RUNTIME_LIMITS.maxImagesPerCell ? "truncate" : "accept";
    }
    return "accept";
  }
}

export type FileCheck = { ok: true; name: string } | { ok: false; reason: string };

/** Checks a file before the parent transfers its bytes into the runtime. */
export function checkRuntimeFile(name: string, size: number, sessionBytesSoFar: number): FileCheck {
  const base = name.split(/[\\/]/).pop() ?? "";
  if (!base || base.length > RUNTIME_LIMITS.maxFileNameChars || !FILE_NAME_PATTERN.test(base) || base.includes("..")) {
    return { ok: false, reason: "name" };
  }
  if (!Number.isFinite(size) || size < 0 || size > RUNTIME_LIMITS.maxFileBytes) return { ok: false, reason: "file_size" };
  if (sessionBytesSoFar + size > RUNTIME_LIMITS.maxSessionFileBytes) return { ok: false, reason: "session_size" };
  return { ok: true, name: base };
}

/** Builds a run request after checking the parent's own inputs. */
export function buildRunMessage(session: string, cellId: string, code: string): ParentMessage {
  if (!ID_PATTERN.test(cellId)) throw new Error("Invalid cell id");
  if (code.length > RUNTIME_LIMITS.maxCodeChars) throw new Error("Cell is too large to run in the browser runtime");
  return { v: 1, session, type: "run", cellId, code };
}

/** Path under the runtime origin that holds host.html, host.js, worker.js and the pinned Pyodide build. */
export const RUNTIME_PATH = "/py-runtime/";

/**
 * CSP for the runtime host page (sent as a response header). `runtimeOrigin` serves RUNTIME_PATH;
 * nothing else is reachable. The worker is created from a blob: URL so it inherits this policy.
 * `appOrigins` are the only pages allowed to embed the runtime.
 */
export function runtimeHostCsp(runtimeOrigin: string, appOrigins: readonly string[]): string {
  const url = new URL(runtimeOrigin);
  const local = url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
  if (url.protocol !== "https:" && !local) throw new Error("Runtime assets must be served over HTTPS");
  const ancestors = appOrigins.map((origin) => new URL(origin).origin);
  if (ancestors.length === 0) throw new Error("At least one embedding origin is required");
  const source = `${url.origin}${RUNTIME_PATH}`;
  return [
    "default-src 'none'",
    `script-src ${source} 'wasm-unsafe-eval'`,
    `connect-src ${source}`,
    "worker-src blob:",
    "img-src 'none'",
    "style-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    `frame-ancestors ${ancestors.join(" ")}`,
  ].join("; ");
}

/** Headers for the runtime path: CSP on host.html, CORS for the opaque-origin iframe's asset fetches. */
export function runtimeResponseHeaders(pathname: string, runtimeOrigin: string, appOrigins: readonly string[]): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Cross-Origin-Resource-Policy": "cross-origin",
    // The sandboxed iframe has an opaque origin ("null"); assets are public and carry no credentials.
    "Access-Control-Allow-Origin": "*",
  };
  if (pathname.endsWith("/host.html")) {
    headers["Content-Security-Policy"] = runtimeHostCsp(runtimeOrigin, appOrigins);
    headers["Cache-Control"] = "no-store";
  }
  return headers;
}

/**
 * next.config headers() entries for the Python Lab runtime (/py-runtime/*).
 * appOriginsValue: this site's public origin(s), comma-separated (PYTHON_RUNTIME_APP_ORIGIN).
 * Without it no entries are returned, no CSP is sent, and the runtime refuses to start (fail closed).
 */
export function pythonRuntimeHeaders(appOriginsValue: string | undefined, runtimeOriginValue?: string) {
  const appOrigins = (appOriginsValue || "").split(",").map((value) => value.trim()).filter(Boolean);
  if (appOrigins.length === 0) return [];
  const runtimeOrigin = runtimeOriginValue || appOrigins[0];
  const toList = (headers: Record<string, string>) => Object.entries(headers).map(([key, value]) => ({ key, value }));
  // Later entries override earlier ones for the same header key.
  return [
    { source: "/py-runtime/:path*", headers: toList({ ...runtimeResponseHeaders("/py-runtime/asset", runtimeOrigin, appOrigins), "Cache-Control": "no-cache" }) },
    { source: "/py-runtime/pyodide/:version/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    { source: "/py-runtime/host.html", headers: toList(runtimeResponseHeaders("/py-runtime/host.html", runtimeOrigin, appOrigins)) },
  ];
}
