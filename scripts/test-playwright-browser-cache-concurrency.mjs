import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const browserSetupScript = fileURLToPath(
  new URL("./ensure-playwright-browser.mjs", import.meta.url),
);
const sharedCachePath = mkdtempSync(join(tmpdir(), "playwright-concurrent-cache-"));
const timeoutMs = 10 * 60 * 1000;

function startPreflight(number) {
  console.log(`Starting concurrent cold Chromium preflight ${number}.`);

  const child = spawn(
    process.execPath,
    [browserSetupScript, "chromium"],
    {
      env: {
        ...process.env,
        PLAYWRIGHT_BROWSERS_PATH: sharedCachePath,
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );

  return new Promise(resolve => {
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    let settled = false;
    let forceKillTimer;

    const timeout = setTimeout(() => {
      timedOut = true;
      child.kill("SIGTERM");
      forceKillTimer = setTimeout(() => child.kill("SIGKILL"), 5_000);
    }, timeoutMs);

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { stdout += chunk; });
    child.stderr.on("data", chunk => { stderr += chunk; });

    child.once("error", error => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(forceKillTimer);
      resolve({ number, error, stdout, stderr, timedOut });
    });

    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      clearTimeout(forceKillTimer);
      resolve({ number, code, signal, stdout, stderr, timedOut });
    });
  });
}

try {
  console.log(`Shared cold browser cache: ${sharedCachePath}`);

  // Spawn both before awaiting either so their installs contend for the same
  // Playwright cache lock and the same browser revision.
  const results = await Promise.all([
    startPreflight(1),
    startPreflight(2),
  ]);

  const failures = results.filter(result =>
    result.error ||
    result.timedOut ||
    result.code !== 0 ||
    !/Playwright chromium (?:is ready; reusing installed browser \(no download\)\.|installed and ready\.)/.test(
      `${result.stdout}\n${result.stderr}`,
    ),
  );

  if (failures.length) {
    for (const result of failures) {
      console.error(`Concurrent preflight ${result.number} failed.`);
      if (result.error) console.error(result.error);
      if (result.signal) console.error(`Exited from signal: ${result.signal}`);
      if (result.timedOut) console.error(`Exceeded ${timeoutMs}ms timeout.`);
      if (result.stdout) console.error(`stdout:\n${result.stdout}`);
      if (result.stderr) console.error(`stderr:\n${result.stderr}`);
    }
    process.exitCode = 1;
  } else {
    for (const result of results) {
      console.log(`Concurrent preflight ${result.number} completed and validated Chromium launch.`);
      process.stdout.write(result.stdout);
      process.stderr.write(result.stderr);
    }
  }
} finally {
  rmSync(sharedCachePath, { recursive: true, force: true });
}
