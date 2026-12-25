/**
 * Connects the Python Lab notebook editor to the sandboxed browser runtime (bridge.ts).
 * Kept free of React so it can be unit-tested with a fake runtime. The bridge itself is
 * loaded lazily by the caller, so no runtime code or assets load until the first run.
 */
import type { CellOutputValue, NotebookFile } from "@/types/cell";
import type { RunResult } from "./bridge";

export const BROWSER_RUNTIME_NOTICE =
  "Python runs in your browser. Outputs are not saved: re-run cells after reopening the notebook. Results are practice only and are not graded.";
export const RUNTIME_STARTING_NOTICE =
  "Starting Python in your browser. The first start downloads about 50 MB and can take a while on slow connections.";

/** Build-time flag; off unless NEXT_PUBLIC_PYTHON_BROWSER_RUNTIME is exactly "true". */
export function isBrowserRuntimeEnabled(flag: string | undefined = process.env.NEXT_PUBLIC_PYTHON_BROWSER_RUNTIME): boolean {
  return flag === "true";
}

export function runtimeHostUrl(origin: string | undefined = process.env.NEXT_PUBLIC_PYTHON_RUNTIME_ORIGIN): string {
  return new URL("/py-runtime/host.html", origin || window.location.origin).href;
}

/** Maps runtime outputs to the notebook's existing output format, so CellOutput renders them unchanged. */
export function toNotebookOutputs(result: Pick<RunResult, "outputs">): CellOutputValue[] {
  return result.outputs.map((output): CellOutputValue => {
    switch (output.kind) {
      case "stream":
        return { output_type: "stream", content: { name: output.name, text: output.text } };
      case "result":
        return { output_type: "execute_result", content: { data: { "text/plain": output.text } } };
      case "image":
        return { output_type: "display_data", content: { data: { "image/png": output.base64 } } };
      case "error":
        return { output_type: "error", content: { ename: output.ename, evalue: output.evalue, traceback: output.traceback.split("\n") } };
      case "notice":
        return { output_type: "stream", content: { name: "stderr", text: output.text }, metadata: { truncated: true } };
    }
  });
}

const START_ERRORS: Record<string, string> = {
  RUNTIME_LIMIT_TAB: "Python is already running in this tab.",
  RUNTIME_LIMIT_BROWSER: "Python is already running in other tabs. Close one and try again.",
  START_TIMEOUT: "Python took too long to start. Check your connection and try again.",
};

export function runtimeStartMessage(code: string | undefined): string {
  if (code && START_ERRORS[code]) return START_ERRORS[code];
  return `Python could not start safely in this browser${code ? ` (${code})` : ""}. Reload the page or try another browser.`;
}

export interface RuntimeLike {
  start(): Promise<void>;
  run(code: string, timeoutMs?: number): Promise<RunResult>;
  putFile(name: string, bytes: ArrayBuffer): void;
  terminate(reason?: string): void;
}

export type RuntimeStatus = "stopped" | "starting" | "idle" | "busy" | "failed";

export interface CellRun {
  status: RunResult["status"];
  outputs: CellOutputValue[];
  executionCount: number;
  ms: number | null;
}

interface Options {
  create: () => Promise<RuntimeLike>;
  fetchFile: (file: NotebookFile) => Promise<ArrayBuffer>;
  onStatus: (status: RuntimeStatus) => void;
}

export class NotebookBrowserRuntime {
  private readonly options: Options;
  private runtime: RuntimeLike | null = null;
  private starting: Promise<RuntimeLike> | null = null;
  private synced = new Set<string>();
  private counter = 0;
  private running = false;

  constructor(options: Options) {
    this.options = options;
  }

  get isRunning(): boolean {
    return this.running;
  }

  /** Starts the runtime once and reuses it for every later cell. */
  async ensure(): Promise<RuntimeLike> {
    if (this.runtime) return this.runtime;
    if (!this.starting) {
      this.options.onStatus("starting");
      this.starting = (async () => {
        const runtime = await this.options.create();
        await runtime.start();
        this.runtime = runtime;
        this.options.onStatus("idle");
        return runtime;
      })();
      this.starting.catch(() => {
        this.starting = null;
        this.options.onStatus("failed");
      });
    }
    return this.starting;
  }

  /** Copies notebook files (already owner-checked by the API) into the runtime once per session. */
  private async syncFiles(runtime: RuntimeLike, files: readonly NotebookFile[]): Promise<string[]> {
    const skipped: string[] = [];
    for (const file of files) {
      if (this.synced.has(file.id)) continue;
      try {
        runtime.putFile(file.original_filename, await this.options.fetchFile(file));
        this.synced.add(file.id);
      } catch {
        skipped.push(file.original_filename);
      }
    }
    return skipped;
  }

  /** Runs one cell. Returns null if another cell is already running (no duplicate execution). */
  async run(code: string, files: readonly NotebookFile[] = []): Promise<CellRun | null> {
    if (this.running) return null;
    this.running = true;
    try {
      const runtime = await this.ensure();
      const skipped = await this.syncFiles(runtime, files);
      this.options.onStatus("busy");
      const result = await runtime.run(code);
      this.counter += 1;
      const outputs = toNotebookOutputs(result);
      if (result.status === "terminated" && !outputs.length) {
        outputs.push({ output_type: "stream", content: { name: "stderr", text: "Execution stopped. Variables were cleared; run the cells again.\n" }, metadata: { truncated: true } });
      }
      if (skipped.length) {
        outputs.unshift({ output_type: "stream", content: { name: "stderr", text: `Not available in the browser runtime: ${skipped.join(", ")}\n` }, metadata: { truncated: true } });
      }
      if (result.status === "timeout" || result.status === "terminated" || result.status === "crashed") {
        this.reset();
        this.options.onStatus("stopped");
      } else {
        this.options.onStatus("idle");
      }
      return { status: result.status, outputs, executionCount: this.counter, ms: result.ms };
    } finally {
      this.running = false;
    }
  }

  private reset() {
    this.runtime = null;
    this.starting = null;
    this.synced.clear();
    this.counter = 0;
  }

  /** Stops execution immediately; all variables are lost. */
  stop() {
    const runtime = this.runtime;
    this.reset();
    runtime?.terminate("STOPPED");
    this.options.onStatus("stopped");
  }

  async restart(): Promise<void> {
    this.stop();
    await this.ensure();
  }

  dispose() {
    this.stop();
  }
}
