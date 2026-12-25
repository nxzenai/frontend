/*
 * Python Lab runtime host. Runs inside <iframe sandbox="allow-scripts"> (opaque origin: no cookies,
 * storage or parent DOM). It starts one classic worker from a blob: URL, so the worker inherits this
 * document's CSP, and relays a fixed set of message types between the parent page and the worker.
 * User Python runs only in the worker and can reach nothing but this relay.
 */
"use strict";
(() => {
  const PROTOCOL_VERSION = 1;
  const PARENT_TYPES = new Set(["init", "run", "putFile", "reset"]);
  const WORKER_TYPES = {
    ready: [],
    stdout: ["cellId", "text"],
    stderr: ["cellId", "text"],
    result: ["cellId", "text"],
    image: ["cellId", "mime", "base64"],
    error: ["cellId", "ename", "evalue", "traceback"],
    done: ["cellId", "ms"],
    fatal: ["code"],
  };
  const BASE = new URL("pyodide/314.0.8/", document.baseURI).href;
  let session = null;
  let worker = null;
  let ready = false;

  function toParent(message) {
    // Opaque-origin parent targeting is not possible; the parent authenticates by event.source and nonce.
    window.parent.postMessage({ v: PROTOCOL_VERSION, session, ...message }, "*");
  }

  function fatal(code) {
    toParent({ type: "fatal", code });
    if (worker) worker.terminate();
    worker = null;
  }

  /** Fail closed unless the CSP is enforced: a blocked request must raise a violation, not hit the network. */
  function cspEnforced() {
    return new Promise((resolve) => {
      let seen = false;
      const onViolation = (event) => {
        if (event.violatedDirective && event.violatedDirective.startsWith("connect-src")) seen = true;
      };
      document.addEventListener("securitypolicyviolation", onViolation);
      fetch("https://csp-probe.invalid/", { mode: "no-cors", credentials: "omit" }).catch(() => {});
      setTimeout(() => {
        document.removeEventListener("securitypolicyviolation", onViolation);
        resolve(seen);
      }, 750);
    });
  }

  function relayFromWorker(event) {
    const data = event.data;
    if (!data || typeof data !== "object" || typeof data.type !== "string") return;
    const fields = Object.prototype.hasOwnProperty.call(WORKER_TYPES, data.type) ? WORKER_TYPES[data.type] : null;
    if (!fields) return; // unknown types never leave the iframe
    const copy = { type: data.type };
    for (const field of fields) copy[field] = data[field];
    if (data.type === "fatal") {
      // Only start-up failures are fatal; after "ready" user code could forge this to stop its own session.
      if (!ready) fatal(String(data.code).slice(0, 64));
      return;
    }
    if (data.type === "ready") {
      if (ready) return;
      ready = true;
    }
    toParent(copy);
  }

  async function start() {
    if (!(await cspEnforced())) return fatal("CSP_NOT_ENFORCED");
    let source;
    try {
      const response = await fetch(new URL("worker.js", document.baseURI), { credentials: "omit" });
      if (!response.ok) return fatal("WORKER_UNAVAILABLE");
      source = await response.text();
    } catch {
      return fatal("WORKER_UNAVAILABLE");
    }
    const url = URL.createObjectURL(new Blob([source], { type: "text/javascript" }));
    try {
      // Classic worker: Chromium refuses module workers from an opaque-origin blob: URL. The worker
      // loads Pyodide with dynamic import(), which is still governed by the inherited script-src.
      worker = new Worker(url, { name: "python-lab" });
    } catch {
      return fatal("WORKER_BLOCKED");
    } finally {
      URL.revokeObjectURL(url);
    }
    worker.onmessage = relayFromWorker;
    worker.onerror = () => fatal("WORKER_CRASHED");
    worker.onmessageerror = () => fatal("WORKER_CRASHED");
    worker.postMessage({ type: "init", base: BASE });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data;
    if (!data || typeof data !== "object" || data.v !== PROTOCOL_VERSION || !PARENT_TYPES.has(data.type)) return;
    if (data.type === "init") {
      if (session !== null || typeof data.session !== "string" || !/^[0-9a-f]{32}$/.test(data.session)) return;
      session = data.session;
      start();
      return;
    }
    if (data.session !== session || !worker) return;
    if (data.type === "run" && typeof data.cellId === "string" && typeof data.code === "string") {
      worker.postMessage({ type: "run", cellId: data.cellId, code: data.code });
    } else if (data.type === "putFile" && typeof data.name === "string" && data.bytes instanceof ArrayBuffer) {
      worker.postMessage({ type: "putFile", name: data.name, bytes: data.bytes }, [data.bytes]);
    } else if (data.type === "reset") {
      worker.postMessage({ type: "reset" });
    }
  });
})();
