export class BrowserSetupError extends Error {
  constructor(message, exitCode = 1) {
    super(message);
    this.name = "BrowserSetupError";
    this.exitCode = exitCode;
  }
}

const errorMessage = error => error instanceof Error ? error.message : String(error);

// Installation and launch use Playwright's own revision-aware cache resolution.
// Dependencies are injected so failure paths can be tested without downloads.
export async function ensureBrowsers({ names = [], engines, launch, install, log = console.log }) {
  const selected = names.length ? [...new Set(names)] : ["chromium"];
  for (const name of selected) {
    if (!Object.hasOwn(engines, name)) {
      throw new BrowserSetupError(`Unknown browser "${name}". Choose chromium, firefox, or webkit.`);
    }
  }

  for (const name of selected) {
    log(`Playwright ${name} configured executable: ${engines[name].executablePath()}`);
    try {
      await launch(name);
      log(`Playwright ${name} is ready; reusing installed browser (no download).`);
      continue;
    } catch (error) {
      const message = errorMessage(error);
      if (!/Executable doesn't exist|Please run the following command to download new browsers/i.test(message)) {
        throw new BrowserSetupError(
          `Playwright ${name} could not start or render. Check cache access and the Linux browser libraries in .replit and docs/e2e-tests.md:\n${message}`,
        );
      }
    }

    log(`Playwright ${name} is missing; installing the version required by the locked Playwright package.`);
    let result;
    try {
      result = install(name);
    } catch (error) {
      throw new BrowserSetupError(`Could not install Playwright ${name}: ${errorMessage(error)}`);
    }
    if (result.error || result.status !== 0) {
      throw new BrowserSetupError(
        `Could not install Playwright ${name}. Check cache permissions, network access and the Playwright install output above.\n${result.error?.message ?? (result.signal ? `Installer terminated by ${result.signal}` : `Installer exit status: ${result.status}`)}`,
        result.status > 0 ? result.status : 1,
      );
    }

    try {
      await launch(name);
      log(`Playwright ${name} installed and ready.`);
    } catch (error) {
      throw new BrowserSetupError(
        `Playwright ${name} was installed but still could not start or render. Check cache access and the Linux browser libraries in .replit and docs/e2e-tests.md:\n${errorMessage(error)}`,
      );
    }
  }
}
