/*
 * Python Lab runtime worker (classic worker created from a blob: URL by host.js, so it runs under the
 * host page's CSP in the sandboxed iframe's opaque origin). Everything here is reachable by user
 * Python through Pyodide's JavaScript interop, so nothing here is trusted: this file only shapes
 * output for the parent, which validates and limits every message again.
 */
const MAX_CHUNK = 64 * 1024;
const MAX_TEXT_PER_CELL = 1024 * 1024;
const MAX_TRACEBACK = 32 * 1024;
let pyodide = null;
let base = "";
let current = null;
let textBudget = 0;
let truncatedNotice = false;
let queue = Promise.resolve();

const post = (message) => self.postMessage(message);

// Output is coalesced into chunks: Python runs synchronously, so per-line messages would flood the
// parent. Buffers flush at MAX_CHUNK, when the stream changes, and when the cell finishes.
let pendingType = null;
let pendingText = "";

function flush() {
  if (current !== null && pendingType && pendingText) post({ type: pendingType, cellId: current, text: pendingText });
  pendingType = null;
  pendingText = "";
}

function emit(type, text) {
  if (current === null || !text) return;
  if (textBudget >= MAX_TEXT_PER_CELL) {
    if (!truncatedNotice) {
      truncatedNotice = true;
      flush();
      post({ type: "stderr", cellId: current, text: "\n[output truncated: limit reached]\n" });
    }
    return;
  }
  let remaining = text.slice(0, MAX_TEXT_PER_CELL - textBudget);
  textBudget += remaining.length;
  if (pendingType !== type) flush();
  pendingType = type;
  while (remaining) {
    const room = MAX_CHUNK - pendingText.length;
    pendingText += remaining.slice(0, room);
    remaining = remaining.slice(room);
    if (pendingText.length >= MAX_CHUNK) { const keep = type; flush(); pendingType = keep; }
  }
}

/** SHA-256 in plain JS: Chromium does not expose crypto.subtle in an opaque-origin blob: worker. */
function sha256Fallback(buffer) {
  const K = new Uint32Array([
    0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,
    0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
    0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,
    0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
    0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,
    0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2]);
  const data = new Uint8Array(buffer);
  const bitLength = data.length * 8;
  const padded = new Uint8Array(((data.length + 9 + 63) >> 6) << 6);
  padded.set(data);
  padded[data.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLength / 0x100000000));
  view.setUint32(padded.length - 4, bitLength >>> 0);
  const H = new Uint32Array([0x6a09e667,0xbb67ae85,0x3c6ef372,0xa54ff53a,0x510e527f,0x9b05688c,0x1f83d9ab,0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x, n) => (x >>> n) | (x << (32 - n));
  for (let offset = 0; offset < padded.length; offset += 64) {
    for (let i = 0; i < 16; i += 1) W[i] = view.getUint32(offset + i * 4);
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3);
      const s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i += 1) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  return Array.from(H, (x) => x.toString(16).padStart(8, "0")).join("");
}

async function sha256Hex(buffer) {
  if (globalThis.crypto && crypto.subtle) {
    const digest = await crypto.subtle.digest("SHA-256", buffer);
    return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return sha256Fallback(buffer);
}

/** Consistency check: refuse to run a partial or mixed deployment of the pinned build. */
async function verifyCore() {
  const manifest = await (await fetch(base + "runtime-manifest.json", { credentials: "omit" })).json();
  for (const [name, expected] of Object.entries(manifest.files)) {
    const response = await fetch(base + name, { credentials: "omit" });
    if (!response.ok || (await sha256Hex(await response.arrayBuffer())) !== expected) throw new Error("INTEGRITY:" + name);
  }
}

const BOOTSTRAP = `
import base64, io, os, sys, warnings
warnings.filterwarnings("ignore", message=".*non-interactive.*")
os.makedirs("/data", exist_ok=True)
os.chdir("/data")
from pyodide.code import eval_code_async

def _nx_new_namespace():
    return {"__name__": "__main__", "__builtins__": __builtins__}

_nx_ns = _nx_new_namespace()

async def _nx_run(code):
    value = await eval_code_async(code, globals=_nx_ns)
    text = None if value is None else repr(value)
    images = []
    if "matplotlib.pyplot" in sys.modules:
        plt = sys.modules["matplotlib.pyplot"]
        for number in plt.get_fignums()[:10]:
            buffer = io.BytesIO()
            plt.figure(number).savefig(buffer, format="png", dpi=96, bbox_inches="tight")
            if buffer.tell() <= 2 * 1024 * 1024:
                images.append(base64.b64encode(buffer.getvalue()).decode("ascii"))
        plt.close("all")
    return text, images

def _nx_reset():
    global _nx_ns
    _nx_ns = _nx_new_namespace()
`;

async function init(indexBase) {
  base = indexBase;
  await verifyCore();
  const { loadPyodide } = await import(base + "pyodide.mjs");
  pyodide = await loadPyodide({
    indexURL: base,
    lockFileURL: base + "allowed-lock.json",
    packageBaseUrl: base,
    env: { MPLBACKEND: "Agg", HOME: "/data" },
    stdout: () => {},
    stderr: () => {},
  });
  pyodide.setStdout({ batched: (text) => emit("stdout", text + "\n") });
  pyodide.setStderr({ batched: (text) => emit("stderr", text + "\n") });
  await pyodide.runPythonAsync(BOOTSTRAP);
}

function errorFields(error) {
  const ename = (error && error.type) || (error && error.name) || "Error";
  const message = String((error && error.message) || error);
  const lines = message.trim().split("\n");
  return {
    ename: String(ename).slice(0, 256),
    evalue: lines[lines.length - 1].slice(0, MAX_CHUNK),
    traceback: message.slice(-MAX_TRACEBACK),
  };
}

async function run(cellId, code) {
  const started = performance.now();
  current = cellId;
  textBudget = 0;
  truncatedNotice = false;
  try {
    // Loads only packages present in allowed-lock.json; anything else fails as ModuleNotFoundError.
    await pyodide.loadPackagesFromImports(code, { messageCallback: () => {}, errorCallback: () => {} });
    const runner = pyodide.globals.get("_nx_run");
    const result = await runner(code);
    const [text, images] = result.toJs();
    result.destroy();
    runner.destroy();
    flush();
    if (text !== undefined && text !== null) { emit("result", String(text)); flush(); }
    for (const base64 of images) post({ type: "image", cellId, mime: "image/png", base64 });
  } catch (error) {
    flush();
    post({ type: "error", cellId, ...errorFields(error) });
  } finally {
    flush();
    post({ type: "done", cellId, ms: performance.now() - started });
    current = null;
  }
}

self.onmessage = (event) => {
  const data = event.data || {};
  if (data.type === "init" && pyodide === null && typeof data.base === "string") {
    init(data.base).then(
      () => post({ type: "ready" }),
      (error) => (console.error("python runtime failed to load:", String(error && error.message).slice(0, 300)), post({ type: "fatal", code: String(error && error.message).startsWith("INTEGRITY:") ? "INTEGRITY_FAILED" : "LOAD_FAILED" })),
    );
  } else if (data.type === "run" && pyodide) {
    queue = queue.then(() => run(String(data.cellId), String(data.code)));
  } else if (data.type === "putFile" && pyodide) {
    const name = String(data.name);
    if (/^[A-Za-z0-9][A-Za-z0-9._ -]*$/.test(name) && !name.includes("..")) {
      pyodide.FS.writeFile("/data/" + name, new Uint8Array(data.bytes));
    }
  } else if (data.type === "reset" && pyodide) {
    queue = queue.then(() => pyodide.runPython("_nx_reset()"));
  }
};
