import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import { pythonRuntimeHeaders } from "../src/lib/pyRuntime/protocol.ts";
import { NotebookBrowserRuntime, isBrowserRuntimeEnabled, runtimeStartMessage, toNotebookOutputs } from "../src/lib/pyRuntime/notebookRuntime.ts";

function fakeRuntime(script) {
  const calls = { starts: 0, runs: [], files: [], terminated: 0 };
  const runtime = {
    async start() { calls.starts += 1; },
    async run(code) { calls.runs.push(code); return script(code); },
    putFile(name, bytes) { calls.files.push([name, bytes.byteLength]); },
    terminate() { calls.terminated += 1; },
  };
  return { runtime, calls };
}

const ok = (outputs = []) => ({ status: "ok", outputs, ms: 1, verified: false });

test("flag is off unless exactly 'true'", () => {
  for (const value of [undefined, "", "false", "TRUE", "1", "yes"]) assert.equal(isBrowserRuntimeEnabled(value), false, String(value));
  assert.equal(isBrowserRuntimeEnabled("true"), true);
});

test("runtime outputs map to the existing notebook output format", () => {
  const mapped = toNotebookOutputs({ outputs: [
    { kind: "stream", name: "stdout", text: "hi\n" },
    { kind: "result", text: "42" },
    { kind: "image", base64: "iVBORw0KGgo=" },
    { kind: "error", ename: "ValueError", evalue: "bad", traceback: "line 1\nline 2" },
    { kind: "notice", text: "Output truncated" },
  ] });
  assert.deepEqual(mapped, [
    { output_type: "stream", content: { name: "stdout", text: "hi\n" } },
    { output_type: "execute_result", content: { data: { "text/plain": "42" } } },
    { output_type: "display_data", content: { data: { "image/png": "iVBORw0KGgo=" } } },
    { output_type: "error", content: { ename: "ValueError", evalue: "bad", traceback: ["line 1", "line 2"] } },
    { output_type: "stream", content: { name: "stderr", text: "Output truncated" }, metadata: { truncated: true } },
  ]);
  assert.ok(mapped.every((o) => !JSON.stringify(o).includes("text/html")));
});

test("the runtime starts once, is reused, counts executions and syncs files once", async () => {
  const { runtime, calls } = fakeRuntime(() => ok([{ kind: "result", text: "1" }]));
  const statuses = [];
  const nb = new NotebookBrowserRuntime({ create: async () => runtime, fetchFile: async () => new ArrayBuffer(3), onStatus: (s) => statuses.push(s) });
  const files = [{ id: "f1", original_filename: "data.csv" }];
  const first = await nb.run("1", files);
  const second = await nb.run("1", files);
  assert.equal(calls.starts, 1);
  assert.deepEqual(calls.files, [["data.csv", 3]]);
  assert.equal(first.executionCount, 1);
  assert.equal(second.executionCount, 2);
  assert.deepEqual(statuses, ["starting", "idle", "busy", "idle", "busy", "idle"]);
});

test("duplicate execution is refused while a cell is running", async () => {
  let release;
  const { runtime } = fakeRuntime(() => new Promise((resolve) => { release = () => resolve(ok()); }));
  const nb = new NotebookBrowserRuntime({ create: async () => runtime, fetchFile: async () => new ArrayBuffer(0), onStatus: () => {} });
  const running = nb.run("while True: pass");
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(await nb.run("print(1)"), null);
  release();
  assert.equal((await running).status, "ok");
});

test("timeouts and stop discard the session; restart starts a fresh runtime", async () => {
  const { runtime, calls } = fakeRuntime((code) => (code === "loop" ? { status: "timeout", outputs: [], ms: null, verified: false } : ok()));
  const nb = new NotebookBrowserRuntime({ create: async () => runtime, fetchFile: async () => new ArrayBuffer(0), onStatus: () => {} });
  await nb.run("x = 1");
  const timedOut = await nb.run("loop");
  assert.equal(timedOut.status, "timeout");
  assert.equal((await nb.run("x")).executionCount, 1); // counter reset with the new session
  assert.equal(calls.starts, 2);
  nb.stop();
  assert.equal(calls.terminated, 1);
  await nb.restart();
  assert.equal(calls.starts, 3);
});

test("start failures surface a readable message and can be retried", async () => {
  let attempts = 0;
  const nb = new NotebookBrowserRuntime({
    create: async () => { attempts += 1; if (attempts === 1) throw Object.assign(new Error("x"), { code: "CSP_NOT_ENFORCED" }); return fakeRuntime(() => ok()).runtime; },
    fetchFile: async () => new ArrayBuffer(0), onStatus: () => {},
  });
  await assert.rejects(nb.run("1"), (error) => error.code === "CSP_NOT_ENFORCED");
  assert.equal((await nb.run("1")).status, "ok");
  assert.match(runtimeStartMessage("CSP_NOT_ENFORCED"), /could not start safely/);
  assert.match(runtimeStartMessage("RUNTIME_LIMIT_BROWSER"), /other tabs/);
});

test("the editor routes every run control to the browser runtime when enabled, with no server fallback", () => {
  const source = readFileSync(new URL("../src/contexts/NotebookEditorContext.tsx", import.meta.url), "utf8");
  for (const fn of ["executeCell", "runAllCells", "restartKernel", "restartAndRunAll", "interruptKernel", "shutdownKernel"]) {
    const body = source.slice(source.indexOf(`async function ${fn}(`)).split("\n  async function ")[0];
    assert.match(body, /if \(browserMode\)/, fn);
    const start = body.indexOf("if (browserMode)");
    // The browser branch is the block up to its "return" (single line or a short block).
    const browserBranch = body.slice(start, body.indexOf("return;", start) + 7);
    assert.doesNotMatch(browserBranch, /cellService\.(execute|executeAll|restartKernel|interruptKernel|shutdownKernel)/, fn);
  }
  assert.match(source, /await import\("@\/lib\/pyRuntime\/bridge"\)/); // lazy: not in other bundles
  assert.doesNotMatch(source, /^import .*pyRuntime\/bridge/m);
});

test("next.config sends no runtime headers (so the runtime fails closed) unless the app origin is configured", () => {
  for (const value of [undefined, "", " , "]) assert.deepEqual(pythonRuntimeHeaders(value), [], String(value));
  const entries = pythonRuntimeHeaders("https://app.example.test");
  const host = entries.find((entry) => entry.source === "/py-runtime/host.html").headers;
  const csp = host.find((header) => header.key === "Content-Security-Policy").value;
  assert.match(csp, /connect-src https:\/\/app\.example\.test\/py-runtime\//);
  assert.match(csp, /frame-ancestors https:\/\/app\.example\.test/);
  const assets = entries.find((entry) => entry.source === "/py-runtime/pyodide/:version/:file*").headers;
  assert.deepEqual(assets, [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }]);
  assert.equal(entries[0].headers.some((header) => header.key === "Content-Security-Policy"), false);
});
