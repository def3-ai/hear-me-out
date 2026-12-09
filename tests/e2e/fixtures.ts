import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test as base, type BrowserContext, type Page } from "@playwright/test";

export { expect };
export const test = base.extend({
  context: async ({ context, browserName, playwright, baseURL, viewport, userAgent, serviceWorkers }, use) => {
    const pageErrors: string[] = [];
    let activeContext: BrowserContext = context;
    let webkitUserDataDir: string | null = null;

    if (browserName === "webkit") {
      // Playwright's default ephemeral WebKit context uses an in-memory IndexedDB that
      // rejects storing Blobs ("Error preparing Blob/File data to be stored in object store").
      // A fresh disposable persistent profile per test uses WebKit's real SQLite IndexedDB
      // while keeping every test isolated.
      webkitUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-webkit-"));
      activeContext = await playwright.webkit.launchPersistentContext(webkitUserDataDir, {
        baseURL,
        viewport,
        userAgent,
        serviceWorkers,
      });
    }

    const trackPage = (page: Page) => page.on("pageerror", error => {
      // WebKit emits an unhandled access-control error when a same-origin fetch is aborted by navigation.
      if (browserName === "webkit" && error.message.includes("due to access control checks.")) return;
      pageErrors.push(error.message);
    });
    for (const existingPage of activeContext.pages()) trackPage(existingPage);
    activeContext.on("page", trackPage);
    await activeContext.setExtraHTTPHeaders({
      "x-forwarded-for": `10.200.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250) + 1}`,
    });
    // No third-party browser requests. Individual tests can install deterministic
    // SDK responses later (Playwright evaluates the newest handler first).
    await activeContext.route("**/*", async route => {
      const host = new URL(route.request().url()).hostname;
      if (host === "127.0.0.1" || host === "localhost") await route.continue();
      else await route.abort("blockedbyclient");
    });

    try {
      await use(activeContext);
      expect(pageErrors, "The app must not crash during the tested journey").toEqual([]);
    } finally {
      if (webkitUserDataDir) {
        await activeContext.close();
        rmSync(webkitUserDataDir, { recursive: true, force: true });
      }
    }
  },
  page: async ({ context, browserName }, use) => {
    const page = browserName === "webkit"
      ? (context.pages()[0] ?? await context.newPage())
      : await context.newPage();
    await use(page);
  },
});

export type TestAccount = {
  email: string;
  password: string;
};

export function newTestAccount(label: string): TestAccount {
  const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
  return {
    email: `e2e-${label}-${suffix}@example.test`,
    password: "E2e-test-password-123!",
  };
}

function testClientIp(account: TestAccount): string {
  let hash = 0;
  for (const character of account.email) {
    hash = (hash * 31 + character.charCodeAt(0)) >>> 0;
  }
  return `10.${(hash >>> 16) % 250}.${(hash >>> 8) % 250}.${hash % 250 || 1}`;
}

export async function registerAccount(page: Page, account = newTestAccount("user")) {
  const response = await page.request.post("/api/auth/register", {
    headers: { "x-forwarded-for": testClientIp(account) },
    data: {
      email: account.email,
      password: account.password,
      firstName: "E2E",
      lastName: "Test",
    },
  });

  if (response.status() === 409) {
    await loginAccount(page, account);
  } else {
    expect(response.status(), await response.text()).toBe(201);
  }
  expect((await page.request.post("/api/onboarding/complete")).status()).toBe(200);

  return account;
}

export async function loginAccount(page: Page, account: TestAccount) {
  const response = await page.request.post("/api/auth/login", {
    headers: { "x-forwarded-for": testClientIp(account) },
    data: { email: account.email, password: account.password },
  });
  expect(response.status(), await response.text()).toBe(200);
  return account;
}

export async function readJson<T>(response: { json(): Promise<unknown> }): Promise<T> {
  return (await response.json()) as T;
}

export async function seedAudioRecording(
  page: Page,
  title = "E2E recording",
  payload = "e2e-audio-payload",
) {
  const response = await page.request.post("/api/recordings", {
    data: {
      audioData: Buffer.from(payload).toString("base64"),
      title,
    },
  });
  expect(response.status(), await response.text()).toBe(201);
  return readJson<{ id: number; title: string }>(response);
}

export async function waitForProcessing(page: Page, id: number, status = "complete") {
  await expect.poll(async () => {
    const response = await page.request.get(`/api/recordings/${id}`);
    expect(response.status()).toBe(200);
    return (await response.json()).processingStatus;
  }).toBe(status);
  return (await page.request.get(`/api/recordings/${id}`)).json();
}

export async function createSpaceAndInvite(page: Page) {
  const spaceResponse = await page.request.post("/api/spaces", {
    data: { name: "E2E Family Space", description: "Browser test space" },
  });
  expect(spaceResponse.status(), await spaceResponse.text()).toBe(201);
  const space = await readJson<{ id: number; name: string }>(spaceResponse);

  const inviteResponse = await page.request.post(`/api/spaces/${space.id}/invites`, {
    data: { role: "contributor", daysValid: 1, guestName: "Guest Tester" },
  });
  expect(inviteResponse.status(), await inviteResponse.text()).toBe(201);
  const invite = await readJson<{ token: string }>(inviteResponse);

  return { space, invite };
}