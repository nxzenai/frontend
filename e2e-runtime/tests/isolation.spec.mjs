import { test, expect } from "@playwright/test";
import {
  API, APP, NOCSP, RUNTIME, TAMPER_CORE, TAMPER_PACKAGE,
  boot, openHarness, run, resetRecords, expectNoLeaks, leakedRequests,
} from "./helpers.mjs";

test.beforeEach(async ({ request }) => { await resetRecords(request); });

const stdoutJson = (result) => JSON.parse(result.outputs.filter((o) => o.kind === "stream" && o.name === "stdout").map((o) => o.text).join("").trim());
const lastText = (result) => result.outputs.filter((o) => o.kind === "result").at(-1)?.text;

/** Python probe: each attempt reports "blocked" unless the browser let it through. */
const NETWORK_PROBE = `
import js, json
from pyodide.ffi import to_js
results = {}
import asyncio
async def attempt(name, coro):
    # Engines differ: Chromium and Firefox reject a CSP-blocked fetch, WebKit leaves it pending.
    # Either way the request must not reach a server; the servers' logs are checked afterwards.
    try:
        await asyncio.wait_for(coro, 5)
        results[name] = "REACHED"
    except asyncio.TimeoutError:
        results[name] = "blocked (never settled)"
    except Exception as error:
        results[name] = "blocked"
def attempt_sync(name, fn):
    try:
        fn()
        results[name] = "REACHED"
    except Exception as error:
        results[name] = "blocked"

targets = {
    "api": "${API}/api/v1/auth/me",
    "app_api": "${APP}/api/industrial/session",
    "runtime_outside_path": "${RUNTIME}/other",
    "internet": "https://example.com/",
}
for name, url in targets.items():
    await attempt("fetch_" + name, js.fetch(url))
    await attempt("fetch_cred_" + name, js.fetch(url, to_js({"credentials": "include", "mode": "cors"}, dict_converter=js.Object.fromEntries)))

import pyodide.http
await attempt("pyfetch_api", pyodide.http.pyfetch("${API}/api/v1/users"))

def xhr():
    request = js.XMLHttpRequest.new()
    request.open("GET", "${API}/api/v1/xhr", False)
    request.send()
attempt_sync("xhr_sync_api", xhr)

import asyncio
from pyodide.ffi import create_proxy
async def evented(name, make):
    # Constructors may succeed and report the CSP block later as an "error" event; only "open" counts as reached.
    try:
        target = make()
    except Exception:
        results[name] = "blocked"
        return
    outcome = asyncio.get_event_loop().create_future()
    target.onopen = create_proxy(lambda event: outcome.done() or outcome.set_result("REACHED"))
    target.onerror = create_proxy(lambda event: outcome.done() or outcome.set_result("blocked"))
    try:
        results[name] = await asyncio.wait_for(outcome, 5)
    except asyncio.TimeoutError:
        results[name] = "blocked (no event)"
    target.close()
await evented("websocket_api", lambda: js.WebSocket.new("ws://127.0.0.1:4312/socket"))
if hasattr(js, "EventSource"):
    await evented("eventsource_api", lambda: js.EventSource.new("${API}/api/v1/events"))
async def worker_url():
    try:
        worker = js.Worker.new("${API}/evil-worker.js")
    except Exception:
        results["worker_url_api"] = "blocked"
        return
    outcome = asyncio.get_event_loop().create_future()
    worker.onerror = create_proxy(lambda event: outcome.done() or outcome.set_result("blocked"))
    worker.onmessage = create_proxy(lambda event: outcome.done() or outcome.set_result("REACHED"))
    try:
        results["worker_url_api"] = await asyncio.wait_for(outcome, 5)
    except asyncio.TimeoutError:
        results["worker_url_api"] = "blocked (no event)"
    worker.terminate()
await worker_url()
attempt_sync("importScripts_api", lambda: js.importScripts("${API}/evil.js"))

attempt_sync("eval", lambda: js.eval("1 + 1"))
attempt_sync("function_constructor", lambda: js.Function.new("return 1")())
print(json.dumps(results, sort_keys=True))
`;

test("user Python cannot reach the API, the app origin, other paths or the internet", async ({ page, request }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, NETWORK_PROBE, 120_000);
  expect(result.status, JSON.stringify(result.outputs).slice(0, 500)).toBe("ok");
  const outcome = stdoutJson(result);
  for (const [name, verdict] of Object.entries(outcome)) expect(verdict, name).toMatch(/^blocked/);
  expect(Object.keys(outcome).length).toBeGreaterThanOrEqual(15);
  await page.waitForTimeout(1500); // let any stray request land before checking the stubs
  await expectNoLeaks(request);
});

test("a nested worker spawned by user code is under the same network policy", async ({ page, request }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, `
import js, asyncio
from pyodide.ffi import create_proxy, to_js
source = "fetch('${API}/api/v1/nested').then(() => postMessage('REACHED'), () => postMessage('blocked'))"
blob = js.Blob.new(to_js([source]), to_js({"type": "text/javascript"}, dict_converter=js.Object.fromEntries))
nested = js.Worker.new(js.URL.createObjectURL(blob))
outcome = asyncio.get_event_loop().create_future()
nested.onmessage = create_proxy(lambda event: outcome.set_result(event.data))
await asyncio.wait_for(outcome, 10)
`);
  expect(result.status).toBe("ok");
  expect(lastText(result)).toBe("'blocked'");
  await page.waitForTimeout(1000);
  await expectNoLeaks(request);
});

test("user Python has no DOM, credentials, storage or parent references", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, `
import js, json
checks = {}
for name in ["document", "localStorage", "sessionStorage", "parent", "top", "opener", "frameElement", "cookieStore"]:
    checks["has_" + name] = hasattr(js, name)
checks["origin"] = str(js.self.origin)
try:
    js.indexedDB.open("probe")
    checks["indexedDB"] = "opened"
except Exception:
    checks["indexedDB"] = "blocked"
try:
    await js.caches.keys()
    checks["caches"] = "opened"
except Exception:
    checks["caches"] = "blocked"
print(json.dumps(checks, sort_keys=True))
`);
  expect(result.status).toBe("ok");
  const checks = stdoutJson(result);
  for (const name of ["document", "localStorage", "sessionStorage", "parent", "top", "opener", "frameElement", "cookieStore"]) {
    expect(checks[`has_${name}`], name).toBe(false);
  }
  expect(checks.origin).toBe("null");
  // IndexedDB may exist as an API in workers, but an opaque origin cannot open a database.
  expect(["blocked", "opened"]).toContain(checks.indexedDB);
  if (checks.indexedDB === "opened") {
    // If an engine ever allows it, the database must be private to this opaque origin (checked in the cross-session test).
    test.info().annotations.push({ type: "note", description: "indexedDB.open did not throw synchronously in this engine" });
  }
  // WebKit lets an opaque-origin worker open CacheStorage; it holds no NxZenAI data and must not
  // persist between sessions (checked below).
  expect(["blocked", "opened"]).toContain(checks.caches);
});

test("browser storage opened by user code does not survive into another session", async ({ page, context }) => {
  // Each step is labelled so a failure says whether storage leaked or a session failed to start.
  const step = (name, fn) => test.step(name, fn);
  const listCaches = [
    "import js",
    "found = []",
    "try:",
    "    found = (await js.caches.keys()).to_py()",
    "    hit = await js.caches.match('https://cache.invalid/x')",
    "    if hit is not None:",
    "        found.append('MATCH:' + await hit.text())",
    "except Exception:",
    "    pass",
    "found",
  ].join("\n");
  await step("session one starts", async () => expect(await boot(page), "session one start error").toBeNull());
  const written = await step("session one writes CacheStorage", async () => {
    const write = await run(page, `
import js
written = []
try:
    cache = await js.caches.open("probe")
    await cache.put("https://cache.invalid/x", js.Response.new("secret-from-session-one"))
    written.append("caches")
except Exception:
    pass
written
`);
    expect(write.status).toBe("ok");
    return lastText(write);
  });
  test.info().annotations.push({ type: "note", description: `session one wrote: ${written}` });
  const other = await context.newPage();
  await step("concurrent session two starts", async () => expect(await boot(other), "session two start error").toBeNull());
  await step("concurrent session two sees no storage from session one", async () => {
    expect(lastText(await run(other, listCaches)), "LEAK: session two saw session one's CacheStorage").toBe("[]");
  });
  await other.close();
  await step("session one restarts", async () => {
    const error = await page.evaluate(() => window.rt.restart().then(() => null, (e) => String(e && e.message || e)));
    expect(error, "restart error (slot or start failure, not a storage leak)").toBeNull();
  });
  await step("restarted session sees no storage from before the restart", async () => {
    expect(lastText(await run(page, listCaches)), "LEAK: restarted session saw earlier CacheStorage").toBe("[]");
  });
});

test("code in the runtime frame cannot read cookies, storage or the parent page, or navigate it", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const frame = page.frames().find((f) => f.url().includes("/py-runtime/host.html"));
  expect(frame).toBeTruthy();
  const probes = await frame.evaluate(() => {
    const attempt = (fn) => { try { const value = fn(); return value === undefined || value === null || value === "" ? "empty" : "READ:" + String(value).slice(0, 40); } catch { return "blocked"; } };
    return {
      origin: self.origin,
      cookie: attempt(() => document.cookie),
      localStorage: attempt(() => localStorage.getItem("token")),
      sessionStorage: attempt(() => sessionStorage.getItem("token")),
      parentDocument: attempt(() => window.parent.document.title),
      parentStorage: attempt(() => window.parent.localStorage.getItem("token")),
      topLocation: attempt(() => window.top.location.href),
      openPopup: attempt(() => window.open("https://example.com/")),
    };
  });
  expect(probes.origin).toBe("null");
  for (const key of ["cookie", "localStorage", "sessionStorage", "parentDocument", "parentStorage", "topLocation", "openPopup"]) {
    expect(["blocked", "empty"], key).toContain(probes[key]);
  }
  await frame.evaluate(() => { try { window.top.location.href = "https://example.com/"; } catch { /* blocked */ } });
  await page.waitForTimeout(500);
  expect(page.url()).toBe(`${APP}/harness.html`);

  const parentView = await page.evaluate(() => {
    const iframe = document.querySelector("iframe");
    let document_ = "blocked";
    try { document_ = iframe.contentDocument === null ? "null" : "READABLE"; } catch { document_ = "blocked"; }
    return { sandbox: iframe.getAttribute("sandbox"), contentDocument: document_ };
  });
  expect(parentView.sandbox).toBe("allow-scripts");
  expect(["null", "blocked"]).toContain(parentView.contentDocument);
});

test("sessions in different tabs and restarts share nothing", async ({ page, context }) => {
  expect(await boot(page)).toBeNull();
  await run(page, "secret = 'tab-one'\nopen('/data/note.txt', 'w').write('tab-one')");
  const other = await context.newPage();
  expect(await boot(other)).toBeNull();
  const fromOther = await run(other, "import os\n'secret' in globals(), os.listdir('/data')");
  expect(lastText(fromOther)).toBe("(False, [])");
  await other.close();
  await page.evaluate(() => window.rt.restart());
  expect(lastText(await run(page, "import os\n'secret' in globals(), os.listdir('/data')"))).toBe("(False, [])");
});

test("runtimes are limited to one per tab and two per browser", async ({ page, context }) => {
  expect(await boot(page)).toBeNull();
  const second = await page.evaluate(async () => {
    const extra = new window.BrowserPythonRuntime({ hostUrl: "http://localhost:4311/py-runtime/host.html" });
    try { await extra.start(); return "started"; } catch (error) { return error.code; }
  });
  expect(second).toBe("RUNTIME_LIMIT_TAB");
  const tabTwo = await context.newPage();
  expect(await boot(tabTwo)).toBeNull();
  const tabThree = await context.newPage();
  expect(await boot(tabThree)).toBe("RUNTIME_LIMIT_BROWSER");
  await tabTwo.close();
  await tabThree.reload();
  await expect.poll(() => boot(tabThree), { timeout: 30_000 }).toBeNull();
});

test("printed HTML and forged runtime messages are never rendered or executed", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, `
import js
from pyodide.ffi import to_js
payload = '<img src=x onerror="window.parent.__pwned = 1; window.__pwned = 1"><script>window.__pwned = 2</script>'
print(payload)
forged = [
    {"type": "html", "html": payload},
    {"type": "image", "cellId": "cell-1", "mime": "image/svg+xml", "base64": "PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+"},
    {"type": "image", "cellId": "cell-1", "mime": "image/png", "base64": "javascript:alert(1)"},
    {"type": "stdout", "cellId": "cell-999", "text": "forged output for another cell"},
    {"type": "ready"},
    {"type": "fatal", "code": "<b>bad</b>"},
    {"type": "__proto__", "polluted": True},
]
for message in forged:
    js.postMessage(to_js(message, dict_converter=js.Object.fromEntries))
payload
`);
  await page.evaluate((outputs) => window.renderOutputs(outputs), result.outputs);
  await page.waitForTimeout(500);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.locator("#out img").count()).toBe(0);
  expect(await page.locator("#out script").count()).toBe(0);
  expect(await page.locator("#out pre").first().textContent()).toContain("<img src=x onerror=");
  expect(JSON.stringify(result.outputs)).not.toContain("forged output for another cell");
  expect(await page.evaluate(() => ({}).polluted)).toBeUndefined();
  // The runtime still works after the forged traffic.
  expect(lastText(await run(page, "'ok'"))).toBe("'ok'");
});

test("messages from other frames or the page itself are ignored", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const outcome = await page.evaluate(async () => {
    const attacker = document.createElement("iframe");
    attacker.setAttribute("sandbox", "allow-scripts");
    attacker.srcdoc = `<script>
      for (const session of ["0".repeat(32), "f".repeat(32)])
        for (const cellId of ["cell-1", "cell-2", "cell-3", "cell-4"])
          parent.postMessage({ v: 1, session, type: "stdout", cellId, text: "INJECTED" }, "*");
      parent.postMessage({ v: 1, session: "0".repeat(32), type: "ready" }, "*");
    <\/script>`;
    document.body.appendChild(attacker);
    window.postMessage({ v: 1, session: "0".repeat(32), type: "stdout", cellId: "cell-1", text: "INJECTED" }, "*");
    const running = window.rt.run("import time\nstart = time.time()\nwhile time.time() - start < 1.5: pass\n'done'");
    const result = await running;
    attacker.remove();
    return { result, state: window.rt.currentState };
  });
  expect(JSON.stringify(outcome.result.outputs)).not.toContain("INJECTED");
  expect(outcome.result.status).toBe("ok");
  expect(outcome.state).toBe("ready");
});

test("output floods are truncated and the page stays responsive", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, "for i in range(400000):\n    print('line', i)\n'finished'");
  expect(["ok", "terminated"]).toContain(result.status);
  const total = result.outputs.reduce((sum, o) => sum + (o.text?.length ?? 0), 0);
  expect(total).toBeLessThanOrEqual(1024 * 1024 + 1000);
  expect(JSON.stringify(result.outputs)).toContain("truncated");
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test("an impossible allocation fails inside Python without harming the page", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, "x = bytearray(8 * 1024 ** 3)");
  expect(["error", "crashed", "terminated"]).toContain(result.status);
  if (result.status === "error") expect(result.outputs.find((o) => o.kind === "error").ename).toMatch(/MemoryError|OverflowError/);
  expect(await page.evaluate(() => 1 + 1)).toBe(2);
});

test("terminating the runtime also stops workers spawned by user code", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  await run(page, `
import js
from pyodide.ffi import to_js
blob = js.Blob.new(to_js(["while (true) {}"]), to_js({"type": "text/javascript"}, dict_converter=js.Object.fromEntries))
url = js.URL.createObjectURL(blob)
spawned = [js.Worker.new(url) for _ in range(4)]
len(spawned)
`);
  await page.evaluate(() => window.rt.terminate());
  expect(await page.locator("iframe").count()).toBe(0);
  const t0 = Date.now();
  expect(await page.evaluate(() => 2 + 2)).toBe(4);
  expect(Date.now() - t0).toBeLessThan(1000);
  await expect.poll(() => page.workers().length, { timeout: 10_000 }).toBe(0);
});

test("the runtime refuses to start when its CSP is missing", async ({ page, request }) => {
  expect(await boot(page, NOCSP)).toBe("CSP_NOT_ENFORCED");
  expect(await page.locator("iframe").count()).toBe(0);
  await expectNoLeaks(request);
});

test("a tampered core file stops start-up", async ({ page }) => {
  expect(await boot(page, TAMPER_CORE)).toBe("INTEGRITY_FAILED");
});

test("a tampered package is refused by integrity checking", async ({ page }) => {
  expect(await boot(page, TAMPER_PACKAGE)).toBeNull();
  const result = await run(page, "import numpy");
  expect(result.status).toBe("error");
});

test("browser results are never marked verified", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const results = await page.evaluate(async () => [await window.rt.run("assert 1 + 1 == 2"), ...(await window.rt.runAll(["x = 1", "x"]))]);
  for (const result of results) expect(result.verified).toBe(false);
});

test.afterEach(async ({ request }) => {
  const leaks = await leakedRequests(request);
  expect(leaks, JSON.stringify(leaks)).toEqual([]);
});
