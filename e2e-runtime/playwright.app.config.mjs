import { defineConfig, devices } from "@playwright/test";

/** Acceptance tests against the real production build of the frontend (next start) with the runtime flag on. */
export default defineConfig({
  testDir: process.env.APP_TESTS_DIR || "./app-tests",
  timeout: 300_000,
  expect: { timeout: 60_000 },
  workers: 1,
  retries: 0,
  reporter: [["list"]],
  webServer: [
    { command: "node app-stub.mjs", url: "http://127.0.0.1:4320/__calls", reuseExistingServer: false, stdout: "ignore" },
    { command: "./node_modules/.bin/next start -p 3101 -H 127.0.0.1", cwd: "..", url: "http://127.0.0.1:3101/py-runtime/host.html", reuseExistingServer: false, stdout: "ignore", timeout: 120_000 },
  ],
  projects: [
    { name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { args: ["--disable-gpu", "--in-process-gpu"] } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
