import { defineConfig, devices } from "@playwright/test";

// Never point destructive account tests at a development or published database.
const baseURL = "http://127.0.0.1:5117";

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.spec.ts",
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  outputDir: "generated-artifacts/e2e/results",
  timeout: 30_000,
  expect: {
    timeout: 7_000,
  },
  reporter: [["list"], ["html", { open: "never", outputFolder: "generated-artifacts/e2e/report" }]],
  use: {
    baseURL,
    // Ensure request interception observes the actual network, not a PWA cache.
    serviceWorkers: "block",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
    ...devices["Desktop Chrome"],
    permissions: ["microphone"],
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
  },
  webServer: {
        command: "node tests/support/start-server.mjs",
        url: baseURL,
        reuseExistingServer: false,
        timeout: 120_000,
        stdout: "pipe",
        stderr: "pipe",
      },
});