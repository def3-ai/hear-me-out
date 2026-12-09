import { defineConfig, devices } from "@playwright/test";
import chromiumConfig from "./playwright.config";

// Same disposable server and safety controls; never use a published URL.
export default defineConfig({
  ...chromiumConfig,
  grep: /@cross-browser/,
  outputDir: "generated-artifacts/e2e-cross-browser/results",
  reporter: [
    ["list"],
    ["html", { open: "never", outputFolder: "generated-artifacts/e2e-cross-browser/report" }],
  ],
  use: {
    ...chromiumConfig.use,
    // Chromium's fake-device flags/permission grants are not portable.
    permissions: [],
    launchOptions: {},
  },
  projects: [
    {
      name: "firefox",
      use: {
        ...devices["Desktop Firefox"],
        launchOptions: {
          firefoxUserPrefs: {
            "media.navigator.streams.fake": true,
            "media.navigator.permission.disabled": true,
          },
        },
      },
    },
    { name: "webkit", use: { ...devices["Desktop Safari"] } },
  ],
});
