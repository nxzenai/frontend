/**
 * The production build WITHOUT the browser runtime flag (today's production and the rollback state).
 * The stub answers like production with host execution disabled (runtime info as in backend #51).
 */
import { test, expect } from "@playwright/test";

const APP = "http://127.0.0.1:3101";
const STUB = "http://127.0.0.1:4320";
const LOCAL = /^(http:\/\/127\.0\.0\.1:(3101|4320)\/|data:|blob:)/;

test("runtime disabled: no browser runtime, no execution, editing still works", async ({ page, context, request }) => {
  const escaped = [];
  await request.get(`${STUB}/__reset`);
  await request.post(`${STUB}/__seed`, { data: ["print('never runs')"] });
  await context.addInitScript(() => { if (location.origin === "http://127.0.0.1:3101") localStorage.setItem("token", "synthetic-app-e2e-token"); });
  await context.route((url) => !LOCAL.test(url.href), (route) => { escaped.push(route.request().url()); return route.abort(); });
  const runtimeRequests = [];
  page.on("request", (r) => { if (r.url().includes("/py-runtime/")) runtimeRequests.push(r.url()); });

  await page.goto(`${APP}/notebooks/nb1`);
  await expect(page.getByText("Python execution is temporarily unavailable while it moves to a secure sandbox.").first()).toBeVisible();
  await expect(page.getByTestId("browser-runtime-notice")).toHaveCount(0);
  for (const name of ["Run Cell", "Run above", "Run below"]) {
    for (const button of await page.getByRole("button", { name }).all()) await expect(button, name).toBeDisabled();
  }
  await expect(page.getByRole("button", { name: "Run All", exact: true })).toBeDisabled();
  await page.locator("textarea").first().press("Shift+Enter"); // keyboard run path is guarded too
  await page.locator("textarea").first().fill("print('edited while disabled')");
  await expect(page.getByText("Saved", { exact: true }).first()).toBeVisible();

  const calls = (await (await request.get(`${STUB}/__calls`)).json());
  expect(calls.filter((c) => /\/(execute|execute-all|kernel\/)/.test(c.path)), "no server execution calls").toEqual([]);
  expect(calls.some((c) => c.method === "PATCH" && c.path.startsWith("/api/v1/notebooks/nb1/cells/")), "edit saved").toBe(true);
  expect(runtimeRequests, "runtime assets never requested").toEqual([]);
  expect(await page.locator("iframe[title='Python runtime']").count()).toBe(0);
  expect((await request.get(`${APP}/py-runtime/host.html`)).headers()["content-security-policy"]).toBeUndefined();
  expect(escaped).toEqual([]);
});
