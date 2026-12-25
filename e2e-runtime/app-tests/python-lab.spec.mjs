/**
 * Acceptance tests through the real Python Lab notebook UI (production build, runtime flag on).
 * The notebook API is a local synthetic stub (app-stub.mjs); every request to any other host is
 * aborted and recorded, so nothing can reach a real NxZenAI service.
 */
import { test, expect } from "@playwright/test";

const APP = "http://127.0.0.1:3101";
const STUB = "http://127.0.0.1:4320";
const TOKEN = "synthetic-app-e2e-token";
const LOCAL = /^(http:\/\/127\.0\.0\.1:(3101|4320)\/|data:|blob:)/;

let escaped;

test.beforeEach(async ({ context, request }) => {
  escaped = [];
  await request.get(`${STUB}/__reset`);
  await context.addInitScript((token) => {
    // Signed in on every load, unless a test has signed out on purpose.
    if (location.origin === "http://127.0.0.1:3101" && !localStorage.getItem("e2e_signed_out")) localStorage.setItem("token", token);
  }, TOKEN);
  await context.route((url) => !LOCAL.test(url.href), (route) => { escaped.push(route.request().url()); return route.abort(); });
});

test.afterEach(() => {
  expect(escaped, "requests to non-local hosts").toEqual([]);
});

async function seed(request, sources) {
  await request.post(`${STUB}/__seed`, { data: sources });
}

async function serverCalls(request) {
  return (await request.get(`${STUB}/__calls`)).json();
}

async function openNotebook(page) {
  await page.goto(`${APP}/notebooks/nb1`);
  await expect(page.getByTestId("browser-runtime-notice")).toBeVisible();
  await expect(page.locator("textarea").first()).toBeVisible();
}

const runButtons = (page) => page.getByRole("button", { name: "Run Cell" });

function expectNoServerExecution(calls) {
  const execution = calls.filter((call) => /execute|kernel|runtime/.test(call.path));
  expect(execution, "server execution endpoints must never be called").toEqual([]);
}

test("core workflow: print, state, functions, NumPy, Pandas, scikit-learn and Matplotlib via Run All", async ({ page, request }) => {
  await seed(request, [
    'print("Hello from Python")',
    "x = 21\ndef double(value):\n    return value * 2\nsquares = [i * i for i in range(5)]",
    "print(double(x), squares)",
    'import numpy as np\nprint("numpy sum", int(np.arange(10).sum()))',
    'import pandas as pd\ndf = pd.DataFrame({"region": ["north", "south"], "amount": [10, 32]})\ndf["double"] = df["amount"] * 2\ndf',
    "from sklearn.linear_model import LinearRegression\nX = np.arange(10).reshape(-1, 1)\nmodel = LinearRegression().fit(X, 3 * X.ravel() + 1)\nprint('slope', round(float(model.coef_[0]), 2))",
    "import matplotlib.pyplot as plt\nplt.plot([1, 2, 3], [2, 4, 1])\nplt.title('synthetic')\nplt.show()",
  ]);
  await openNotebook(page);
  const started = Date.now();
  await page.getByRole("button", { name: "Run All", exact: true }).click();
  await expect(page.locator("pre").filter({ hasText: "Hello from Python" })).toBeVisible({ timeout: 120_000 });
  const firstOutputMs = Date.now() - started;
  await expect(page.getByText("42 [0, 1, 4, 9, 16]")).toBeVisible();
  await expect(page.getByText("numpy sum 45")).toBeVisible();
  await expect(page.getByText("south", { exact: false }).first()).toBeVisible();
  await expect(page.getByText("slope 3.0")).toBeVisible({ timeout: 120_000 });
  const plot = page.locator('img[alt="Notebook output"]');
  await expect(plot).toHaveCount(1, { timeout: 120_000 });
  expect(await plot.getAttribute("src")).toMatch(/^data:image\/png;base64,iVBORw0KGgo/);
  const allMs = Date.now() - started;
  await expect(page.getByText("Out [7]")).toBeVisible();

  const warmStart = Date.now();
  await runButtons(page).first().click();
  await expect(page.getByText("Out [8]")).toBeVisible();
  const warmMs = Date.now() - warmStart;
  test.info().annotations.push({ type: "timing", description: `cold start to first output ${firstOutputMs} ms; full Run All incl. library loads ${allMs} ms; warm cell ${warmMs} ms` });
  console.log(`[${test.info().project.name}] cold-first-output=${firstOutputMs}ms run-all=${allMs}ms warm-cell=${warmMs}ms`);

  // Clear All Outputs, then Restart & Run All regenerates every output in a fresh session.
  await page.getByRole("button", { name: "Clear All Outputs" }).click();
  await expect(plot).toHaveCount(0);
  await expect(page.locator("pre").filter({ hasText: "Hello from Python" })).toHaveCount(0);
  await page.getByRole("button", { name: "Restart & Run All" }).click();
  await expect(plot).toHaveCount(1, { timeout: 120_000 });
  await expect(page.getByText("Out [7]")).toBeVisible();
  await expect(page.locator("pre").filter({ hasText: "Hello from Python" })).toHaveCount(1);
  expectNoServerExecution(await serverCalls(request));
});

test("CSV upload through the notebook sidebar is readable with pandas", async ({ page, request }) => {
  await seed(request, ['import pandas as pd\ndf = pd.read_csv("sales.csv")\nprint("total", int(df["amount"].sum()), "rows", len(df))']);
  await openNotebook(page);
  await page.locator('input[type="file"]').setInputFiles({ name: "sales.csv", mimeType: "text/csv", buffer: Buffer.from("region,amount\nnorth,10\nsouth,32\n") });
  await expect(page.getByText("sales.csv").first()).toBeVisible();
  await runButtons(page).first().click();
  await expect(page.getByText("total 42 rows 2")).toBeVisible({ timeout: 120_000 });
});

test("Stop ends an infinite loop; restart clears variables", async ({ page, request }) => {
  await seed(request, ['secret = "kept"', "while True:\n    pass", "print(secret)"]);
  await openNotebook(page);
  await runButtons(page).nth(0).click();
  await expect(page.getByText("succeeded", { exact: false }).first()).toBeVisible({ timeout: 120_000 });
  await runButtons(page).nth(1).click();
  await page.waitForTimeout(1500);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Interrupt" }).click();
  await expect(page.getByText("Execution stopped. Variables were cleared")).toBeVisible({ timeout: 10_000 });
  expect(Date.now() - t0).toBeLessThan(5_000);
  await runButtons(page).nth(2).click();
  await expect(page.getByText("NameError").first()).toBeVisible({ timeout: 120_000 });

  await runButtons(page).nth(0).click();
  await expect(page.getByText("succeeded", { exact: false }).first()).toBeVisible({ timeout: 120_000 });
  await page.getByRole("button", { name: "Restart Kernel" }).click();
  await expect(page.getByRole("button", { name: "Run All", exact: true })).toBeEnabled({ timeout: 120_000 });
  await runButtons(page).nth(2).click();
  await expect(page.getByText("NameError").first()).toBeVisible({ timeout: 120_000 });
});

test("editing saves code; reopening restores it; outputs must be regenerated; Shift+Enter runs", async ({ page, request }) => {
  await seed(request, ["print('old')"]);
  await openNotebook(page);
  const editor = page.locator("textarea").first();
  await editor.fill("total = sum(range(5))\nprint('saved total', total)");
  await editor.press("Shift+Enter");
  await expect(page.getByText("saved total 10")).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();
  await page.reload();
  await expect(page.locator("textarea").first()).toHaveValue("total = sum(range(5))\nprint('saved total', total)");
  await expect(page.getByText("saved total 10")).toHaveCount(0); // outputs are session-only (disclosed in the notice)
  await expect(page.getByTestId("browser-runtime-notice")).toContainText("Outputs are not saved");
});

test("errors are readable and unavailable packages fail clearly", async ({ page, request }) => {
  await seed(request, ["1 / 0", "import requests"]);
  await openNotebook(page);
  await runButtons(page).nth(0).click();
  await expect(page.getByText("ZeroDivisionError").first()).toBeVisible({ timeout: 120_000 });
  await expect(page.getByText("division by zero").first()).toBeVisible();
  await runButtons(page).nth(1).click();
  await expect(page.getByText("ModuleNotFoundError").first()).toBeVisible({ timeout: 120_000 });
});

test("runtime code cannot reach the API or app credentials, and printed HTML stays inert", async ({ page, request }) => {
  await seed(request, [[
    "import js, asyncio, json",
    "results = {}",
    `for name, url in {"api_me": "${STUB}/api/v1/auth/me", "app": "${APP}/notebooks/nb1", "stub_notebook": "${STUB}/api/v1/notebooks/nb1"}.items():`,
    "    try:",
    "        await asyncio.wait_for(js.fetch(url), 5)",
    "        results[name] = 'REACHED'",
    "    except Exception:",
    "        results[name] = 'blocked'",
    "for name in ['document', 'localStorage', 'sessionStorage', 'parent', 'top']:",
    "    results['has_' + name] = hasattr(js, name)",
    "print(json.dumps(results, sort_keys=True))",
    `print('<img src=x onerror="window.top.__pwned=1">')`,
  ].join("\n")]);
  await openNotebook(page);
  const before = (await serverCalls(request)).length;
  await runButtons(page).first().click();
  const output = page.locator("pre").filter({ hasText: '"api_me": ' });
  await expect(output).toBeVisible({ timeout: 120_000 });
  const results = JSON.parse((await output.textContent()).split("\n").find((l) => l.startsWith("{")));
  expect(results).toEqual({ api_me: "blocked", app: "blocked", stub_notebook: "blocked", has_document: false, has_localStorage: false, has_parent: false, has_sessionStorage: false, has_top: false });
  await expect(page.locator("pre").filter({ hasText: '<img src=x onerror="window.top.__pwned=1">' })).toBeVisible();
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  const after = (await serverCalls(request)).slice(before);
  // The app itself saves the cell before running it (authenticated, from the app origin). Anything
  // from the runtime would come from the opaque origin ("null") and without the app's token.
  const fromRuntime = after.filter((call) => call.origin === "null" || !call.authenticated);
  expect(fromRuntime, "runtime-originated API requests").toEqual([]);
  expect(after.every((call) => call.origin === APP && call.authenticated), JSON.stringify(after)).toBe(true);
  expect(await page.evaluate(() => localStorage.getItem("token"))).toBe(TOKEN);
  expect(await page.locator("iframe[title='Python runtime']").getAttribute("sandbox")).toBe("allow-scripts");
});

test("production headers: CSP on the runtime host, immutable versioned assets, no credentials", async ({ request }) => {
  const host = await request.get(`${APP}/py-runtime/host.html`);
  const csp = host.headers()["content-security-policy"];
  expect(csp).toContain("default-src 'none'");
  expect(csp).toContain(`connect-src ${APP}/py-runtime/`);
  expect(csp).toContain(`frame-ancestors ${APP}`);
  expect(csp).toContain("worker-src blob:");
  expect(host.headers()["cache-control"]).toContain("no-store");
  const wasm = await request.get(`${APP}/py-runtime/pyodide/314.0.8/pyodide.asm.wasm`);
  expect(wasm.status()).toBe(200);
  expect(wasm.headers()["cache-control"]).toBe("public, max-age=31536000, immutable");
  expect(wasm.headers()["access-control-allow-origin"]).toBe("*");
  expect(wasm.headers()["access-control-allow-credentials"]).toBeUndefined();
  expect(wasm.headers()["content-security-policy"]).toBeUndefined();
  const worker = await request.get(`${APP}/py-runtime/worker.js`);
  expect(worker.headers()["cache-control"]).toBe("no-cache");
  expect(worker.headers()["x-content-type-options"]).toBe("nosniff");
});

// A deployment built without PYTHON_RUNTIME_APP_ORIGIN sends no runtime CSP: unit-tested in
// tests/py-runtime-notebook.test.mjs, and the runtime's refusal to start without CSP is proven in all
// three engines by e2e-runtime/tests/isolation.spec.mjs ("refuses to start when its CSP is missing").

test("unavailable runtime assets fail closed in the app", async ({ page, request }) => {
  await seed(request, ["print('should not run')"]);
  await page.route(/\/py-runtime\/worker\.js$/, (route) => route.fulfill({ status: 404, body: "" }));
  await openNotebook(page);
  await runButtons(page).first().click();
  await expect(page.getByText(/could not start safely in this browser \(WORKER_UNAVAILABLE\)/)).toBeVisible({ timeout: 60_000 });
});

test("other AI Studio pages and an idle notebook never download the runtime", async ({ page, request }) => {
  await seed(request, ["print(1)"]);
  const runtimeRequests = [];
  page.on("request", (r) => { if (r.url().includes("/py-runtime/")) runtimeRequests.push(r.url()); });
  for (const path of ["/python-lab", "/learn", "/login", "/platform"]) {
    // Protected pages may redirect client-side (WebKit reports the first load as interrupted).
    const response = await page.goto(`${APP}${path}`).catch(() => null);
    if (response) expect(response.status(), path).toBeLessThan(500);
    await page.waitForLoadState("networkidle").catch(() => {});
  }
  await openNotebook(page);
  await page.waitForTimeout(1500);
  expect(runtimeRequests).toEqual([]);
  // Pre-existing, unrelated to this change: /learn pages call the backend URL hard-coded in
  // src/lib/api.ts. The guard above aborted them; they are reported, not tolerated silently.
  const preexisting = escaped.filter((url) => url.startsWith("https://coral-app-8t2db.ondigitalocean.app/api/v1/learning/"));
  if (preexisting.length) test.info().annotations.push({ type: "pre-existing", description: `${preexisting.length} /learn requests to the hard-coded production API were aborted` });
  escaped = escaped.filter((url) => !preexisting.includes(url));
});

const runtimeFrames = (page) => page.frames().filter((frame) => frame.url().includes("/py-runtime/host.html"));
const outputText = (page, text) => page.locator("pre").filter({ hasText: text });

test("Run above and Run below run exactly the cells before or after the selected one", async ({ page, request }) => {
  await seed(request, ['a = 1\nprint("first ran")', 'b = a + 1\nprint("second ran", b)', 'print("third ran", b * 10)']);
  await openNotebook(page);
  await page.getByRole("button", { name: "Run above" }).nth(2).click();
  await expect(outputText(page, "second ran 2")).toBeVisible({ timeout: 120_000 });
  await expect(outputText(page, "first ran")).toBeVisible();
  await expect(outputText(page, "third ran")).toHaveCount(0);
  await page.getByRole("button", { name: "Clear All Outputs" }).click();
  await page.getByRole("button", { name: "Run below" }).nth(0).click();
  await expect(outputText(page, "third ran 20")).toBeVisible({ timeout: 120_000 });
  await expect(outputText(page, "second ran 2")).toBeVisible();
  await expect(outputText(page, "first ran")).toHaveCount(0);
  expectNoServerExecution(await serverCalls(request));
});

test("switching notebooks ends the runtime and carries no variables, outputs or files across", async ({ page, request }) => {
  await seed(request, {
    nb1: ['secret_nb1 = "from-nb1"\nprint("nb1 ran")', 'import os\nprint("nb1 files", sorted(os.listdir("/data")))'],
    nb2: ['import os\nprint("nb2 sees", "secret_nb1" in globals(), sorted(os.listdir("/data")))'],
  });
  await openNotebook(page);
  await page.locator('input[type="file"]').setInputFiles({ name: "private-nb1.csv", mimeType: "text/csv", buffer: Buffer.from("k,v\na,1\n") });
  await expect(page.getByText("private-nb1.csv").first()).toBeVisible();
  await page.getByRole("button", { name: "Run All", exact: true }).click();
  await expect(outputText(page, "nb1 files ['private-nb1.csv']")).toBeVisible({ timeout: 120_000 });
  expect(runtimeFrames(page)).toHaveLength(1);

  // In-app (client-side) navigation, so the same React tree switches notebooks without a page load.
  expect(await page.evaluate(() => typeof window.next?.router?.push), "Next router available").toBe("function");
  await page.evaluate(() => window.next.router.push("/notebooks/nb2"));
  await expect(page.locator("textarea").first()).toHaveValue(/nb2 sees/);
  await expect.poll(() => runtimeFrames(page).length, { message: "nb1 runtime ended" }).toBe(0);
  await expect(outputText(page, "nb1 ran")).toHaveCount(0);
  await runButtons(page).first().click();
  await expect(outputText(page, "nb2 sees False []")).toBeVisible({ timeout: 120_000 });

  await page.evaluate(() => window.next.router.push("/notebooks/nb1"));
  await expect(page.locator("textarea").first()).toHaveValue(/secret_nb1/);
  await expect.poll(() => runtimeFrames(page).length).toBe(0);
  await expect(outputText(page, "nb2 sees")).toHaveCount(0);
  const downloads = (await serverCalls(request)).filter((call) => call.path.includes("/files/"));
  expect(downloads.every((call) => call.path.startsWith("/api/v1/notebooks/nb1/") && call.authenticated && call.origin === APP), JSON.stringify(downloads)).toBe(true);
  expectNoServerExecution(await serverCalls(request));
});

test("signing out in another tab ends the notebook's runtime", async ({ page, context, request }) => {
  await seed(request, ['print("before sign-out")']);
  await openNotebook(page);
  await runButtons(page).first().click();
  await expect(outputText(page, "before sign-out")).toBeVisible({ timeout: 120_000 });
  expect(runtimeFrames(page)).toHaveLength(1);
  const other = await context.newPage();
  await other.goto(`${APP}/python-lab`);
  await other.evaluate(() => localStorage.setItem("e2e_signed_out", "1"));
  await other.getByTitle("Logout").first().click();
  // Only the URL is checked: Firefox may abort the signing-out tab's load when two redirects race.
  await expect.poll(() => other.url(), { message: "signing-out tab reaches /login" }).toMatch(/\/login/);
  await expect.poll(() => page.url(), { message: "notebook tab leaves for /login" }).toMatch(/\/login/);
  await page.waitForLoadState("domcontentloaded").catch(() => {});
  expect(runtimeFrames(page)).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem("token"))).toBeNull();
  await expect(page.getByText("before sign-out")).toHaveCount(0);
  await other.close();
});

test("another user's notebook is refused and never starts a runtime", async ({ page, request }) => {
  const runtimeRequests = [];
  page.on("request", (r) => { if (r.url().includes("/py-runtime/")) runtimeRequests.push(r.url()); });
  await page.goto(`${APP}/notebooks/nb-other`);
  await expect(page.getByText(/not found|access/i).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Run Cell" })).toHaveCount(0);
  expect(runtimeRequests).toEqual([]);
  const calls = (await serverCalls(request)).filter((call) => call.path.startsWith("/api/v1/notebooks/nb-other"));
  expect(calls.length).toBeGreaterThan(0);
  expect(calls.every((call) => call.method === "GET" && !/files\/.+\/download/.test(call.path)), JSON.stringify(calls)).toBe(true);
});
