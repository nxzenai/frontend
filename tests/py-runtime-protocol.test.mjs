import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  RUNTIME_IFRAME_SANDBOX,
  RUNTIME_LIMITS,
  CellOutputBudget,
  buildRunMessage,
  checkRuntimeFile,
  newSessionId,
  runtimeHostCsp,
  runtimeResponseHeaders,
  validateRuntimeMessage,
} from "../src/lib/pyRuntime/protocol.ts";

const S = "a".repeat(32);
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
const msg = (extra) => ({ v: 1, session: S, ...extra });

test("iframe sandbox never grants same-origin, navigation, popups or forms", () => {
  const flags = RUNTIME_IFRAME_SANDBOX.split(/\s+/);
  assert.deepEqual(flags, ["allow-scripts"]);
});

test("session ids are 128-bit random hex and distinct", () => {
  const a = newSessionId(); const b = newSessionId();
  assert.match(a, /^[0-9a-f]{32}$/);
  assert.notEqual(a, b);
});

test("well-formed messages are accepted and copied field by field", () => {
  assert.equal(validateRuntimeMessage(msg({ type: "ready" }), S, null).ok, true);
  const out = validateRuntimeMessage(msg({ type: "stdout", cellId: "c1", text: "hi" }), S, "c1");
  assert.deepEqual(out, { ok: true, message: { v: 1, session: S, type: "stdout", cellId: "c1", text: "hi" } });
  assert.equal(validateRuntimeMessage(msg({ type: "image", cellId: "c1", mime: "image/png", base64: PNG }), S, "c1").ok, true);
  assert.equal(validateRuntimeMessage(msg({ type: "error", cellId: "c1", ename: "ValueError", evalue: "x", traceback: "tb" }), S, "c1").ok, true);
  assert.equal(validateRuntimeMessage(msg({ type: "done", cellId: "c1", ms: 12.5 }), S, "c1").ok, true);
});

test("malformed, forged and hostile messages are rejected", () => {
  const cases = [
    [null, "not_object"],
    ["{\"type\":\"ready\"}", "not_object"],
    [[], "not_object"],
    [Object.create({ inherited: 1 }), "not_object"],
    [{ v: 2, session: S, type: "ready" }, "version"],
    [{ v: 1, session: "b".repeat(32), type: "ready" }, "session"],
    [msg({ type: "eval", code: "x" }), "type"],
    [msg({ type: "__proto__" }), "type"],
    [msg({ type: "toString" }), "type"],
    [msg({ type: "ready", token: "x" }), "extra_field"],
    [msg({ type: "stdout", cellId: "c1", text: "x", html: "<b>" }), "extra_field"],
    [msg({ type: "stdout", cellId: "../c1", text: "x" }), "cell_id"],
    [msg({ type: "stdout", cellId: "c2", text: "x" }), "unexpected_cell"],
    [msg({ type: "stdout", cellId: "c1", text: 5 }), "text"],
    [msg({ type: "stdout", cellId: "c1", text: "x".repeat(RUNTIME_LIMITS.maxTextChunkChars + 1) }), "text"],
    [msg({ type: "image", cellId: "c1", mime: "image/svg+xml", base64: PNG }), "mime"],
    [msg({ type: "image", cellId: "c1", mime: "text/html", base64: PNG }), "mime"],
    [msg({ type: "image", cellId: "c1", mime: "image/png", base64: "javascript:alert(1)" }), "image_encoding"],
    [msg({ type: "image", cellId: "c1", mime: "image/png", base64: "PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+" }), "image_signature"],
    [msg({ type: "image", cellId: "c1", mime: "image/png", base64: "A".repeat(RUNTIME_LIMITS.maxImageBase64Chars + 4) }), "image_size"],
    [msg({ type: "done", cellId: "c1", ms: Number.NaN }), "ms"],
    [msg({ type: "done", cellId: "c1", ms: -1 }), "ms"],
    [msg({ type: "error", cellId: "c1", ename: "E", evalue: "v", traceback: "t".repeat(RUNTIME_LIMITS.maxTracebackChars + 1) }), "error_fields"],
  ];
  for (const [data, reason] of cases) {
    const result = validateRuntimeMessage(data, S, "c1");
    assert.equal(result.ok, false, JSON.stringify(data)?.slice(0, 80));
    assert.equal(result.reason, reason, JSON.stringify(data)?.slice(0, 80));
  }
});

test("output for any cell is rejected while the runtime is idle", () => {
  assert.equal(validateRuntimeMessage(msg({ type: "stdout", cellId: "c1", text: "x" }), S, null).ok, false);
});

test("parent-side output budget truncates text and images and terminates floods", () => {
  const budget = new CellOutputBudget();
  const chunk = { v: 1, session: S, type: "stdout", cellId: "c1", text: "x".repeat(RUNTIME_LIMITS.maxTextChunkChars) };
  let verdict = "accept";
  let sent = 0;
  while (verdict === "accept") { verdict = budget.admit(chunk); sent += 1; }
  assert.equal(verdict, "truncate");
  assert.ok(sent * RUNTIME_LIMITS.maxTextChunkChars > RUNTIME_LIMITS.maxTextPerCellChars);

  const images = new CellOutputBudget();
  const image = { v: 1, session: S, type: "image", cellId: "c1", mime: "image/png", base64: PNG };
  for (let i = 0; i < RUNTIME_LIMITS.maxImagesPerCell; i += 1) assert.equal(images.admit(image), "accept");
  assert.equal(images.admit(image), "truncate");

  const flood = new CellOutputBudget();
  const tiny = { v: 1, session: S, type: "stdout", cellId: "c1", text: "" };
  for (let i = 0; i < RUNTIME_LIMITS.maxMessagesPerCell; i += 1) flood.admit(tiny);
  assert.equal(flood.admit(tiny), "terminate");
});

test("files are size-bounded and reduced to safe base names", () => {
  assert.deepEqual(checkRuntimeFile("data.csv", 10, 0), { ok: true, name: "data.csv" });
  assert.deepEqual(checkRuntimeFile("C:\\Users\\x\\sales 2024.csv", 10, 0), { ok: true, name: "sales 2024.csv" });
  assert.equal(checkRuntimeFile("../../etc/passwd", 10, 0).ok, true); // reduced to base name "passwd" inside /data
  assert.equal(checkRuntimeFile("../../etc/passwd", 10, 0).name, "passwd");
  for (const bad of ["", ".hidden", "..", "a\u0000b.csv", "x".repeat(200)]) assert.equal(checkRuntimeFile(bad, 10, 0).ok, false, bad);
  assert.equal(checkRuntimeFile("big.csv", RUNTIME_LIMITS.maxFileBytes + 1, 0).reason, "file_size");
  assert.equal(checkRuntimeFile("a.csv", 10, RUNTIME_LIMITS.maxSessionFileBytes).reason, "session_size");
  assert.equal(checkRuntimeFile("a.csv", Number.NaN, 0).ok, false);
});

test("run requests validate cell id and size", () => {
  assert.deepEqual(buildRunMessage(S, "c1", "print(1)"), { v: 1, session: S, type: "run", cellId: "c1", code: "print(1)" });
  assert.throws(() => buildRunMessage(S, "c 1", "x"));
  assert.throws(() => buildRunMessage(S, "c1", "x".repeat(RUNTIME_LIMITS.maxCodeChars + 1)));
});

test("runtime CSP allows only the runtime path and blob workers, and restricts embedding", () => {
  const csp = runtimeHostCsp("https://runtime.example.test", ["https://app.example.test"]);
  assert.match(csp, /default-src 'none'/);
  assert.match(csp, /connect-src https:\/\/runtime\.example\.test\/py-runtime\/(;|$)/);
  assert.match(csp, /script-src https:\/\/runtime\.example\.test\/py-runtime\/ 'wasm-unsafe-eval'/);
  assert.match(csp, /worker-src blob:/);
  assert.match(csp, /frame-ancestors https:\/\/app\.example\.test(;|$)/);
  assert.doesNotMatch(csp, /\*|'unsafe-eval'|'unsafe-inline'|'self'/);
  assert.throws(() => runtimeHostCsp("http://runtime.example.test", ["https://app.example.test"]));
  assert.throws(() => runtimeHostCsp("https://runtime.example.test", []));
  assert.ok(runtimeHostCsp("http://localhost:5173", ["http://localhost:3000"]));
});

test("only host.html carries the CSP; assets carry public CORS and nosniff", () => {
  const host = runtimeResponseHeaders("/py-runtime/host.html", "https://r.example.test", ["https://a.example.test"]);
  assert.ok(host["Content-Security-Policy"]);
  const asset = runtimeResponseHeaders("/py-runtime/pyodide/314.0.8/pyodide.asm.wasm", "https://r.example.test", ["https://a.example.test"]);
  assert.equal(asset["Content-Security-Policy"], undefined);
  assert.equal(asset["Access-Control-Allow-Origin"], "*");
  assert.equal(asset["X-Content-Type-Options"], "nosniff");
  assert.equal(asset["Access-Control-Allow-Credentials"], undefined);
});

test("fatal messages carry only known codes", () => {
  assert.equal(validateRuntimeMessage(msg({ type: "fatal", code: "CSP_NOT_ENFORCED" }), S, null).ok, true);
  assert.equal(validateRuntimeMessage(msg({ type: "fatal", code: "<script>" }), S, null).ok, false);
});

test("the pinned Pyodide manifest is complete and allow-lists only the approved stack", () => {
  const manifest = JSON.parse(readFileSync(new URL("../src/lib/pyRuntime/pyodide-manifest.json", import.meta.url), "utf8"));
  assert.equal(manifest.version, "314.0.8");
  assert.match(manifest.source, /^https:\/\/github\.com\/pyodide\/pyodide\/releases\/download\/314\.0\.8\//);
  assert.match(manifest.source_sha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(manifest.allowed_packages, ["numpy", "pandas", "matplotlib", "scipy", "scikit-learn"]);
  for (const [name, entry] of Object.entries(manifest.packages)) {
    assert.match(manifest.files[entry.file].sha256, /^[0-9a-f]{64}$/, name);
    assert.doesNotMatch(entry.license, /GPL/, name);
  }
  assert.equal(Object.keys(manifest.packages).includes("micropip"), false);
  for (const core of ["pyodide.mjs", "pyodide.asm.mjs", "pyodide.asm.wasm", "python_stdlib.zip", "allowed-lock.json"]) {
    assert.ok(manifest.files[core], core);
  }
});
