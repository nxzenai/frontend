import { test, expect } from "@playwright/test";
import { boot, run, text, resetRecords, expectNoLeaks } from "./helpers.mjs";

test.beforeEach(async ({ request }) => { await resetRecords(request); });
test.afterEach(async ({ request }) => { await expectNoLeaks(request); });

test("state persists across cells; stdout and last-expression results are returned", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const first = await run(page, "x = 21\nprint('hello')");
  expect(first.status).toBe("ok");
  expect(first.verified).toBe(false);
  expect(text(first)).toBe("hello\n");
  const second = await run(page, "x * 2");
  expect(second.outputs).toEqual([{ kind: "result", text: "42" }]);
});

test("errors return a traceback and the runtime keeps working", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const failed = await run(page, "1 / 0");
  expect(failed.status).toBe("error");
  const error = failed.outputs.find((o) => o.kind === "error");
  expect(error.ename).toContain("ZeroDivisionError");
  expect(error.traceback).toContain("division by zero");
  expect((await run(page, "'still alive'")).outputs[0].text).toBe("'still alive'");
});

test("CSV upload is readable with pandas", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  await page.evaluate(() => window.rt.putFile("sales.csv", new TextEncoder().encode("region,amount\nnorth,10\nsouth,32\n").buffer));
  const result = await run(page, "import pandas as pd\ndf = pd.read_csv('sales.csv')\nint(df['amount'].sum())");
  expect(result.status).toBe("ok");
  expect(result.outputs.at(-1).text).toBe("42");
});

test("file names are reduced to a base name inside /data and size-limited", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  await page.evaluate(() => window.rt.putFile("../../etc/evil.csv", new TextEncoder().encode("a\n1\n").buffer));
  const result = await run(page, "import os\nsorted(os.listdir('/data')), os.path.exists('/etc/evil.csv')");
  expect(result.outputs.at(-1).text).toBe("(['evil.csv'], False)");
  const tooBig = await page.evaluate(() => { try { window.rt.putFile("big.csv", new ArrayBuffer(21 * 1024 * 1024)); return "accepted"; } catch (e) { return e.message; } });
  expect(tooBig).toContain("too large");
});

test("matplotlib figures come back as PNG images and render as <img>", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, "import matplotlib.pyplot as plt\nplt.plot([1, 2, 3], [3, 1, 2])\nplt.title('demo')\nplt.show()");
  expect(result.status).toBe("ok");
  const images = result.outputs.filter((o) => o.kind === "image");
  expect(images).toHaveLength(1);
  expect(images[0].base64.startsWith("iVBORw0KGgo")).toBe(true);
  await page.evaluate((outputs) => window.renderOutputs(outputs), result.outputs);
  await expect(page.locator("#out img")).toHaveCount(1);
  expect(await page.locator("#out img").evaluate((img) => img.complete && img.naturalWidth > 0)).toBe(true);
});

test("NumPy, SciPy and scikit-learn work", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const result = await run(page, [
    "import numpy as np",
    "from scipy import stats",
    "from sklearn.linear_model import LinearRegression",
    "X = np.arange(20).reshape(-1, 1); y = 3 * X.ravel() + 1",
    "model = LinearRegression().fit(X, y)",
    "round(float(model.coef_[0]), 3), round(float(stats.norm.cdf(0)), 3)",
  ].join("\n"));
  expect(result.status).toBe("ok");
  expect(result.outputs.at(-1).text).toBe("(3.0, 0.5)");
});

test("only allow-listed packages can be loaded; micropip and PyPI are unavailable", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  for (const name of ["requests", "micropip", "sympy"]) {
    const result = await run(page, `import ${name}`);
    expect(result.status, name).toBe("error");
    expect(result.outputs.find((o) => o.kind === "error").ename, name).toContain("ModuleNotFoundError");
  }
  const direct = await run(page, "import pyodide_js\nawait pyodide_js.loadPackage('sympy')\nimport sympy");
  expect(direct.status).toBe("error");
});

test("Run All runs in order and stops at the first error", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  const results = await page.evaluate(() => window.rt.runAll(["a = 1", "b = a + 1", "raise ValueError('stop here')", "c = 3"]));
  expect(results.map((r) => r.status)).toEqual(["ok", "ok", "error"]);
  expect((await run(page, "'c' in globals(), b")).outputs.at(-1).text).toBe("(False, 2)");
});

test("an infinite loop is stopped by the time limit; restart gives a clean runtime", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  await run(page, "secret = 'before'");
  const started = Date.now();
  const looping = page.evaluate(() => window.rt.run("while True:\n    pass", 3000));
  await page.waitForTimeout(800);
  const t0 = Date.now();
  expect(await page.evaluate(() => 1 + 1)).toBe(2); // the page stays responsive during the loop
  expect(Date.now() - t0).toBeLessThan(1000);
  const result = await looping;
  expect(result.status).toBe("timeout");
  expect(Date.now() - started).toBeLessThan(10_000);
  expect(await page.evaluate(() => window.rt.currentState)).toBe("stopped");
  expect(await page.locator("iframe").count()).toBe(0);
  await page.evaluate(() => window.rt.start());
  const after = await run(page, "secret");
  expect(after.status).toBe("error");
  expect(after.outputs.find((o) => o.kind === "error").ename).toContain("NameError");
});

test("restart clears all variables and files", async ({ page }) => {
  expect(await boot(page)).toBeNull();
  await page.evaluate(() => window.rt.putFile("a.csv", new TextEncoder().encode("x\n1\n").buffer));
  await run(page, "value = 5");
  await page.evaluate(() => window.rt.restart());
  const result = await run(page, "import os\n'value' in globals(), os.listdir('/data')");
  expect(result.outputs.at(-1).text).toBe("(False, [])");
});
