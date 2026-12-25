/**
 * Parent-side controller for the sandboxed Python Lab browser runtime.
 *
 * It owns the iframe, so it can always stop runaway code by removing it. Every message
 * from the runtime is validated (protocol.ts) and counted against per-cell budgets here,
 * because the runtime itself runs untrusted Python and can post anything.
 * Results are practice output only: nothing produced here is a verified grade.
 */
import {
  CellOutputBudget,
  PROTOCOL_VERSION,
  RUNTIME_IFRAME_SANDBOX,
  RUNTIME_LIMITS,
  buildRunMessage,
  checkRuntimeFile,
  newSessionId,
  validateRuntimeMessage,
  type RuntimeFatalCode,
  type RuntimeMessage,
} from "./protocol";

export type CellOutput =
  | { kind: "stream"; name: "stdout" | "stderr"; text: string }
  | { kind: "result"; text: string }
  | { kind: "image"; base64: string }
  | { kind: "error"; ename: string; evalue: string; traceback: string }
  | { kind: "notice"; text: string };

export type RunStatus = "ok" | "error" | "timeout" | "terminated" | "crashed";

export interface RunResult {
  status: RunStatus;
  outputs: CellOutput[];
  ms: number | null;
  /** Always false: browser execution is user-controlled and never verified. */
  verified: false;
}

export type RuntimeState = "idle" | "starting" | "ready" | "busy" | "stopped" | "failed";

export interface RuntimeOptions {
  hostUrl: string;
  container?: HTMLElement;
  startTimeoutMs?: number;
  cellTimeoutMs?: number;
  maxRuntimesPerBrowser?: number;
  onState?: (state: RuntimeState, detail?: string) => void;
}

interface PendingRun {
  cellId: string;
  outputs: CellOutput[];
  budget: CellOutputBudget;
  truncated: boolean;
  timer: ReturnType<typeof setTimeout>;
  resolve: (result: RunResult) => void;
}

let runtimesInThisTab = 0;
let cellCounter = 0;

export class RuntimeStartError extends Error {
  code: string;
  constructor(code: string) {
    super(code);
    this.code = code;
  }
}

export class BrowserPythonRuntime {
  private readonly options: Required<Omit<RuntimeOptions, "container" | "onState">> & Pick<RuntimeOptions, "container" | "onState">;
  private iframe: HTMLIFrameElement | null = null;
  private session = "";
  private state: RuntimeState = "idle";
  private pending: PendingRun | null = null;
  private violations = 0;
  private sessionFileBytes = 0;
  private releaseSlot: (() => void) | null = null;
  private readyWaiter: { resolve: () => void; reject: (error: Error) => void } | null = null;
  private readonly listener = (event: MessageEvent) => this.onMessage(event);

  constructor(options: RuntimeOptions) {
    this.options = {
      startTimeoutMs: 180_000,
      cellTimeoutMs: RUNTIME_LIMITS.cellTimeoutMs,
      maxRuntimesPerBrowser: 2,
      ...options,
    };
  }

  get currentState(): RuntimeState {
    return this.state;
  }

  private setState(state: RuntimeState, detail?: string) {
    this.state = state;
    this.options.onState?.(state, detail);
  }

  /** Holds one of a fixed number of browser-wide slots (Web Locks) for the runtime's lifetime. */
  private async acquireSlot(): Promise<void> {
    if (runtimesInThisTab >= 1) throw new RuntimeStartError("RUNTIME_LIMIT_TAB");
    const locks = (globalThis.navigator as Navigator | undefined)?.locks;
    if (!locks) {
      runtimesInThisTab += 1;
      this.releaseSlot = () => { runtimesInThisTab -= 1; };
      return;
    }
    // Lock release is asynchronous (notably in WebKit): a slot freed by a restart or a just-closed tab
    // can still look held for a moment, so retry briefly before refusing. The limit itself is unchanged.
    for (let attempt = 0; attempt < 20; attempt += 1) {
      for (let slot = 0; slot < this.options.maxRuntimesPerBrowser; slot += 1) {
        const acquired = await new Promise<(() => void) | null>((resolveSlot) => {
          void locks.request(`nxzenai-python-runtime-${slot}`, { ifAvailable: true }, (lock) => {
            if (!lock) { resolveSlot(null); return undefined; }
            return new Promise<void>((release) => resolveSlot(release));
          });
        });
        if (acquired) {
          runtimesInThisTab += 1;
          this.releaseSlot = () => { runtimesInThisTab -= 1; acquired(); };
          return;
        }
      }
      await new Promise((wait) => setTimeout(wait, 100));
    }
    throw new RuntimeStartError("RUNTIME_LIMIT_BROWSER");
  }

  async start(): Promise<void> {
    if (this.iframe) return;
    await this.acquireSlot();
    this.setState("starting");
    this.session = newSessionId();
    this.violations = 0;
    this.sessionFileBytes = 0;
    const iframe = document.createElement("iframe");
    iframe.setAttribute("sandbox", RUNTIME_IFRAME_SANDBOX);
    iframe.setAttribute("referrerpolicy", "no-referrer");
    iframe.setAttribute("allow", "");
    iframe.setAttribute("aria-hidden", "true");
    iframe.setAttribute("tabindex", "-1");
    iframe.title = "Python runtime";
    iframe.style.cssText = "position:absolute;width:0;height:0;border:0;visibility:hidden";
    iframe.src = this.options.hostUrl;
    this.iframe = iframe;
    window.addEventListener("message", this.listener);
    const ready = new Promise<void>((resolveReady, rejectReady) => {
      this.readyWaiter = { resolve: resolveReady, reject: rejectReady };
    });
    iframe.addEventListener("load", () => {
      iframe.contentWindow?.postMessage({ v: PROTOCOL_VERSION, session: this.session, type: "init" }, "*");
    }, { once: true });
    (this.options.container ?? document.body).appendChild(iframe);
    const timer = setTimeout(() => this.failStart("START_TIMEOUT"), this.options.startTimeoutMs);
    try {
      await ready;
      this.setState("ready");
    } finally {
      clearTimeout(timer);
    }
  }

  private failStart(code: string) {
    const waiter = this.readyWaiter;
    this.readyWaiter = null;
    this.teardown("failed", code);
    waiter?.reject(new RuntimeStartError(code));
  }

  private onMessage(event: MessageEvent) {
    if (!this.iframe || event.source !== this.iframe.contentWindow) return;
    const result = validateRuntimeMessage(event.data, this.session, this.pending?.cellId ?? null);
    if (!result.ok) {
      this.violations += 1;
      if (this.violations >= RUNTIME_LIMITS.maxViolationsBeforeTerminate) this.terminate("PROTOCOL_VIOLATIONS");
      return;
    }
    this.handle(result.message);
  }

  private handle(message: RuntimeMessage) {
    if (message.type === "ready") {
      const waiter = this.readyWaiter;
      this.readyWaiter = null;
      waiter?.resolve();
      return;
    }
    if (message.type === "fatal") {
      if (this.readyWaiter) this.failStart(message.code);
      else this.terminate(message.code as RuntimeFatalCode, "crashed");
      return;
    }
    const run = this.pending;
    if (!run) return;
    const verdict = run.budget.admit(message);
    if (verdict === "terminate") {
      run.outputs.push({ kind: "notice", text: "Output limit exceeded: the runtime was stopped." });
      this.terminate("OUTPUT_FLOOD");
      return;
    }
    if (verdict === "truncate") {
      if (!run.truncated) run.outputs.push({ kind: "notice", text: "Output truncated: limit reached." });
      run.truncated = true;
      return;
    }
    switch (message.type) {
      case "stdout":
      case "stderr":
        run.outputs.push({ kind: "stream", name: message.type, text: message.text });
        break;
      case "result":
        run.outputs.push({ kind: "result", text: message.text });
        break;
      case "image":
        run.outputs.push({ kind: "image", base64: message.base64 });
        break;
      case "error":
        run.outputs.push({ kind: "error", ename: message.ename, evalue: message.evalue, traceback: message.traceback });
        break;
      case "done":
        this.finish(run.outputs.some((output) => output.kind === "error") ? "error" : "ok", message.ms);
        break;
    }
  }

  private finish(status: RunStatus, ms: number | null) {
    const run = this.pending;
    if (!run) return;
    clearTimeout(run.timer);
    this.pending = null;
    if (this.iframe) this.setState("ready");
    run.resolve({ status, outputs: run.outputs, ms, verified: false });
  }

  /** Runs one cell. Rejects if the runtime is not ready; resolves with a status otherwise. */
  run(code: string, timeoutMs = this.options.cellTimeoutMs): Promise<RunResult> {
    if (!this.iframe || this.state !== "ready" || this.pending) {
      return Promise.reject(new Error("The Python runtime is not ready."));
    }
    cellCounter += 1;
    const cellId = `cell-${cellCounter}`;
    const message = buildRunMessage(this.session, cellId, code);
    return new Promise<RunResult>((resolveRun) => {
      this.pending = {
        cellId,
        outputs: [],
        budget: new CellOutputBudget(),
        truncated: false,
        resolve: resolveRun,
        timer: setTimeout(() => {
          this.pending?.outputs.push({ kind: "notice", text: `Stopped after ${Math.round(timeoutMs / 1000)} s. Variables were cleared.` });
          this.terminate("TIMEOUT", "timeout");
        }, timeoutMs),
      };
      this.setState("busy");
      this.iframe!.contentWindow!.postMessage(message, "*");
    });
  }

  /** Runs cells in order and stops at the first error, timeout or termination. */
  async runAll(cells: readonly string[], totalTimeoutMs: number = RUNTIME_LIMITS.runAllTimeoutMs): Promise<RunResult[]> {
    const deadline = Date.now() + totalTimeoutMs;
    const results: RunResult[] = [];
    for (const code of cells) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      const result = await this.run(code, Math.min(this.options.cellTimeoutMs, remaining));
      results.push(result);
      if (result.status !== "ok") break;
    }
    return results;
  }

  /** Copies file bytes into the runtime's /data folder. The runtime never receives credentials or URLs. */
  putFile(name: string, bytes: ArrayBuffer): void {
    if (!this.iframe || this.state !== "ready") throw new Error("The Python runtime is not ready.");
    const check = checkRuntimeFile(name, bytes.byteLength, this.sessionFileBytes);
    if (!check.ok) throw new Error(check.reason === "name" ? "Unsupported file name." : "File is too large for the browser runtime.");
    this.sessionFileBytes += bytes.byteLength;
    const copy = bytes.slice(0);
    this.iframe.contentWindow!.postMessage({ v: PROTOCOL_VERSION, session: this.session, type: "putFile", name: check.name, bytes: copy }, "*", [copy]);
  }

  /** Stops everything immediately. Variables are lost. */
  terminate(reason = "TERMINATED", status: RunStatus = "terminated") {
    if (this.pending) {
      const run = this.pending;
      clearTimeout(run.timer);
      this.pending = null;
      run.resolve({ status, outputs: run.outputs, ms: null, verified: false });
    }
    this.teardown("stopped", reason);
  }

  private teardown(state: RuntimeState, detail: string) {
    window.removeEventListener("message", this.listener);
    this.iframe?.remove();
    this.iframe = null;
    this.releaseSlot?.();
    this.releaseSlot = null;
    this.setState(state, detail);
  }

  async restart(): Promise<void> {
    this.terminate("RESTART");
    await this.start();
  }
}
