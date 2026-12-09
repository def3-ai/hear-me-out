import assert from "node:assert/strict";
import { test } from "node:test";
import { ensureBrowsers } from "../../scripts/playwright-browser-setup.mjs";

const missing = new Error("Executable doesn't exist at /shared/cache/chromium");

function fixture({ launchErrors = [], installResult = { status: 0 } } = {}) {
  const launches = [];
  const installs = [];
  const logs = [];
  return {
    launches, installs, logs,
    options: {
      engines: Object.fromEntries(["chromium", "firefox", "webkit"].map(name => [
        name, { executablePath: () => `/shared/cache/${name}/executable` },
      ])),
      launch: async name => {
        launches.push(name);
        const error = launchErrors.shift();
        if (error) throw error;
      },
      install: name => { installs.push(name); return installResult; },
      log: message => logs.push(message),
    },
  };
}

test("default warm cache launches Chromium without installing", async () => {
  const f = fixture();
  await ensureBrowsers(f.options);
  assert.deepEqual(f.launches, ["chromium"]);
  assert.deepEqual(f.installs, []);
  assert.match(f.logs[0], /\/shared\/cache\/chromium\/executable/);
  assert.match(f.logs[1], /no download/);
});

test("cold cache installs once then validates launch", async () => {
  const f = fixture({ launchErrors: [missing] });
  await ensureBrowsers(f.options);
  assert.deepEqual(f.launches, ["chromium", "chromium"]);
  assert.deepEqual(f.installs, ["chromium"]);
  assert.match(f.logs.at(-1), /installed and ready/);
});

test("selected engines are deduplicated and kept in order", async () => {
  const f = fixture();
  await ensureBrowsers({ ...f.options, names: ["firefox", "webkit", "firefox"] });
  assert.deepEqual(f.launches, ["firefox", "webkit"]);
  assert.deepEqual(f.installs, []);
});

test("all engine names are validated before any launch or install", async () => {
  const f = fixture();
  await assert.rejects(
    ensureBrowsers({ ...f.options, names: ["chromium", "invalid"] }),
    /Unknown browser "invalid"/,
  );
  assert.deepEqual(f.launches, []);
  assert.deepEqual(f.installs, []);
});

for (const message of ["Host system is missing dependencies", "EACCES cache permission denied", "webkit could not render a page within 15 seconds"]) {
  test(`launch failure is not hidden by reinstall: ${message}`, async () => {
    const f = fixture({ launchErrors: [new Error(message)] });
    await assert.rejects(ensureBrowsers(f.options), error =>
      error.exitCode === 1 && error.message.includes(message) &&
      error.message.includes("could not start or render"));
    assert.deepEqual(f.installs, []);
  });
}

for (const result of [
  { status: 7 },
  { status: null, error: new Error("ENOENT installer") },
  { status: null, signal: "SIGTERM" },
]) {
  test(`installer failure stays nonzero: ${JSON.stringify(result)}`, async () => {
    const f = fixture({ launchErrors: [missing], installResult: result });
    await assert.rejects(ensureBrowsers(f.options), error =>
      error.exitCode === (result.status ?? 1) && /Could not install/.test(error.message));
    assert.deepEqual(f.launches, ["chromium"]);
    assert.ok(!f.logs.some(line => /ready/.test(line)));
  });
}

test("installer exceptions remain explicit failures", async () => {
  const f = fixture({ launchErrors: [missing] });
  f.options.install = () => { throw new Error("cache is read-only"); };
  await assert.rejects(ensureBrowsers(f.options), /Could not install Playwright chromium: cache is read-only/);
});

test("an interrupted install is never ready and a retry can recover", async () => {
  let installed = false;
  let installAttempts = 0;
  const launches = [];
  const installs = [];
  const logs = [];
  const options = {
    engines: Object.fromEntries(["chromium", "firefox", "webkit"].map(name => [
      name, { executablePath: () => `/shared/cache/${name}/executable` },
    ])),
    launch: async name => {
      launches.push(name);
      if (!installed) throw missing;
    },
    install: name => {
      installs.push(name);
      installAttempts += 1;
      if (installAttempts === 1) return { status: null, signal: "SIGTERM" };
      installed = true;
      return { status: 0 };
    },
    log: message => logs.push(message),
  };

  await assert.rejects(ensureBrowsers(options), error =>
    error.exitCode === 1 && /Installer terminated by SIGTERM/.test(error.message));
  assert.equal(installed, false);
  assert.ok(!logs.some(line => /ready/.test(line)));

  await ensureBrowsers(options);

  assert.equal(installed, true);
  assert.deepEqual(installs, ["chromium", "chromium"]);
  assert.deepEqual(launches, ["chromium", "chromium", "chromium"]);
  assert.ok(logs.some(line => /Playwright chromium installed and ready/.test(line)));
});

test("successful install is not success until the browser launches", async () => {
  const f = fixture({ launchErrors: [missing, new Error("renderer failed")] });
  await assert.rejects(ensureBrowsers(f.options), /installed but still could not start or render.*\nrenderer failed/);
  assert.deepEqual(f.installs, ["chromium"]);
  assert.ok(!f.logs.some(line => /ready/.test(line)));
});
