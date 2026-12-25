import { expect } from "@playwright/test";

export const APP = "http://127.0.0.1:4310";
export const RUNTIME = "http://localhost:4311";
export const NOCSP = "http://localhost:4313";
export const TAMPER_PACKAGE = "http://localhost:4314";
export const TAMPER_CORE = "http://localhost:4315";
export const API = "http://127.0.0.1:4312";

export async function openHarness(page) {
  await page.goto(`${APP}/harness.html`);
  await page.waitForFunction(() => window.harnessReady === true);
}

/** Starts a runtime in the page; resolves to null on success or the start error code. */
export async function boot(page, origin = RUNTIME, options = {}) {
  await openHarness(page);
  return page.evaluate(async ([hostUrl, opts]) => {
    window.rt = new window.BrowserPythonRuntime({ hostUrl, cellTimeoutMs: 20_000, ...opts });
    try { await window.rt.start(); return null; } catch (error) { return error.code || String(error); }
  }, [`${origin}/py-runtime/host.html`, options]);
}

export const run = (page, code, timeoutMs) => page.evaluate(([c, t]) => window.rt.run(c, t), [code, timeoutMs]);

export const text = (result) => result.outputs.map((o) => o.text ?? o.traceback ?? "").join("");

export async function resetRecords(request) {
  await request.get(`${APP}/__reset`);
}

/** Every request that reached the stub API or the app-origin API stub. Must stay empty. */
export async function leakedRequests(request) {
  return (await request.get(`${APP}/__records`)).json();
}

export async function expectNoLeaks(request) {
  expect(await leakedRequests(request)).toEqual([]);
}
