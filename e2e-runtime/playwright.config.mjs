import { defineConfig, devices } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  timeout: 240_000,
  expect: { timeout: 30_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [["list"], ["json", { outputFile: "test-results/results.json" }]],
  webServer: {
    command: "node server.mjs",
    url: "http://127.0.0.1:4310/harness.html",
    reuseExistingServer: false,
    stdout: "ignore",
  },
  projects: [
    // --disable-gpu --in-process-gpu: the local test environment cannot start Chromium's GPU process. It does not
    // affect origin isolation, iframe sandboxing, CSP or workers, which are what these tests check.
    { name: "chromium", use: { ...devices["Desktop Chrome"], launchOptions: { args: ["--disable-gpu", "--in-process-gpu"] } } },
    { name: "firefox", use: { ...devices["Desktop Firefox"] } },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
