import { spawnSync } from "node:child_process";
import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, firefox, webkit } from "playwright";
import { ensureBrowsers } from "./playwright-browser-setup.mjs";

const playwrightCli = fileURLToPath(new URL("../node_modules/playwright/cli.js", import.meta.url));

const engines = { chromium, firefox, webkit };
const selectedNames = process.argv.slice(2);

async function launchBrowser(name) {
  const browser = await engines[name].launch({ headless: true });
  let renderTimeout;
  try {
    // Preserve the Chromium preflight. A WebKit browser process can launch
    // successfully even when its separate renderer cannot create an EGL display.
    if (name !== "chromium") {
      await Promise.race([
        (async () => {
          const page = await browser.newPage();
          await page.setContent("<p>Browser renderer ready</p>");
          await page.getByText("Browser renderer ready").waitFor({ timeout: 5_000 });
        })(),
        new Promise((_, reject) => {
          renderTimeout = setTimeout(() => reject(new Error(`${name} could not render a page within 15 seconds`)), 15_000);
        }),
      ]);
    }
  } finally {
    clearTimeout(renderTimeout);
    await browser.close();
  }
}

const setupStartedAt = process.hrtime.bigint();
let status = "success";
let failureMessage = null;

try {
  await ensureBrowsers({
    names: selectedNames,
    engines,
    launch: launchBrowser,
    // Inherit PLAYWRIGHT_BROWSERS_PATH unchanged; install and tests resolve the
    // same supported cache. A missing/unavailable cache never counts as ready.
    install: name => spawnSync(process.execPath, [playwrightCli, "install", name], { stdio: "inherit" }),
  });
} catch (error) {
  status = "failed";
  failureMessage = error instanceof Error ? error.message : String(error);
  console.error(failureMessage);
  process.exitCode = error?.exitCode ?? 1;
} finally {
  const measurementFile = process.env.PLAYWRIGHT_SETUP_MEASUREMENT_FILE;
  if (measurementFile) {
    const setupMs = Number((process.hrtime.bigint() - setupStartedAt) / 1_000_000n);
    const externalRestoreMs = Number(process.env.PLAYWRIGHT_SETUP_EXTERNAL_RESTORE_MS);
    const measurement = {
      phase: process.env.PLAYWRIGHT_SETUP_PHASE || "unspecified",
      sample: process.env.PLAYWRIGHT_SETUP_SAMPLE || null,
      browserNames: selectedNames.length ? selectedNames : ["chromium"],
      setupMs,
      externalRestoreMs: Number.isFinite(externalRestoreMs) ? externalRestoreMs : null,
      status,
      failureMessage,
      browserCachePath: process.env.PLAYWRIGHT_BROWSERS_PATH || "Playwright default",
      runnerOs: process.env.RUNNER_OS || process.platform,
      githubRunId: process.env.GITHUB_RUN_ID || null,
      measuredAt: new Date().toISOString(),
    };

    try {
      mkdirSync(dirname(measurementFile), { recursive: true });
      appendFileSync(measurementFile, `${JSON.stringify(measurement)}\n`);
      console.log(`Browser setup measurement: ${JSON.stringify(measurement)}`);
    } catch (error) {
      console.error(`Could not write browser setup measurement: ${error instanceof Error ? error.message : String(error)}`);
      process.exitCode = 1;
    }
  }
}
