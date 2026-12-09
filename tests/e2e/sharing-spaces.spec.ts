import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BrowserContext, Dialog, Page } from "@playwright/test";
import {
  test,
  expect,
  createSpaceAndInvite,
  newTestAccount,
  registerAccount,
  seedAudioRecording,
  waitForProcessing,
} from "./fixtures";
import { prepareRecordingInput } from "./audio-input";

async function seedGuestDraft(
  page: Page,
  { spaceId, inviteId, title }: { spaceId: number; inviteId: number; title: string },
) {
  await page.evaluate(async ({ spaceId: currentSpaceId, inviteId: currentInviteId, title: draftTitle }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_guest_drafts", 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains("drafts")) {
          database.createObjectStore("drafts", { keyPath: "key" });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction("drafts", "readwrite");
        tx.objectStore("drafts").put({
          key: `${currentSpaceId}:${currentInviteId}`,
          inviteId: currentInviteId,
          spaceId: currentSpaceId,
          blob: new Blob([new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x01, 0x02, 0x03, 0x04])], { type: "audio/webm" }),
          title: draftTitle,
          duration: 2,
          mediaType: "audio/webm",
          submissionId: crypto.randomUUID(),
          updatedAt: Date.now(),
        });
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, { spaceId, inviteId, title });
}

async function joinAsGuest(page: Page, spaceId: number, token: string, guestName = "A Browser Guest") {
  await page.goto(`/spaces/join?token=${token}`);
  await expect(page.getByText("E2E Family Space")).toBeVisible();
  await page.getByTestId("input-guest-name").fill(guestName);
  await page.getByTestId("button-join-as-guest").click();
  await expect(page).toHaveURL(new RegExp(`/spaces/${spaceId}/guest-record$`));
}

async function reloadAndAcceptBeforeUnload(page: Page, expectPrompt = true) {
  let dialogType: string | undefined;
  const handleDialog = async (dialog: Dialog) => {
    dialogType = dialog.type();
    await dialog.accept();
  };
  page.on("dialog", handleDialog);
  await page.reload();
  page.off("dialog", handleDialog);
  if (expectPrompt) expect(dialogType).toBe("beforeunload");
  else if (dialogType !== undefined) expect(dialogType).toBe("beforeunload");
}

async function readGuestDraft(page: Page, key: string) {
  return page.evaluate(async ({ databaseName, draftKey }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const draft = await new Promise<{
      title: string;
      duration: number;
      submissionId: string;
      blobSize: number;
      blobSha256: string;
      spaceId: number;
      inviteId: number;
    } | null>((resolve, reject) => {
      const request = db.transaction("drafts", "readonly").objectStore("drafts").get(draftKey);
      request.onsuccess = async () => {
        const record = request.result;
        if (!record) {
          resolve(null);
          return;
        }
        const buffer = await record.blob.arrayBuffer();
        const digest = await crypto.subtle.digest("SHA-256", buffer);
        const blobSha256 = Array.from(new Uint8Array(digest))
          .map(byte => byte.toString(16).padStart(2, "0"))
          .join("");
        resolve({
          title: record.title,
          duration: record.duration,
          submissionId: record.submissionId,
          blobSize: record.blob?.size ?? 0,
          blobSha256,
          spaceId: record.spaceId,
          inviteId: record.inviteId,
        });
      };
      request.onerror = () => reject(request.error);
    });
    db.close();
    return draft;
  }, { databaseName: "hearmeout_guest_drafts", draftKey: key });
}

test.describe("sharing and Spaces", () => {
  test("shows a public shared recording and rejects an invalid token", async ({ page }) => {
    await registerAccount(page, newTestAccount("sharing"));
    const recording = await seedAudioRecording(page, "Shared family memory");
    await waitForProcessing(page, recording.id);
    const update = await page.request.patch(`/api/recordings/${recording.id}`, {
      data: {
        transcription: "A safe transcript for the recipient.",
        aiSummary: "A shared summary.",
      },
    });
    expect(update.status()).toBe(200);

    const shareResponse = await page.request.post(
      `/api/recordings/${recording.id}/share-link`,
    );
    expect(shareResponse.status()).toBe(200);
    const share = (await shareResponse.json()) as { token: string };
    const publicMetadata = await page.request.get(`/api/shared/recording/${share.token}`);
    expect(publicMetadata.status()).toBe(200);
    const metadata = await publicMetadata.json();
    expect(metadata).not.toHaveProperty("ownerId");
    expect(metadata).not.toHaveProperty("audioData");
    expect(metadata).not.toHaveProperty("password");
    const media = await page.request.get(`/api/shared/recording/${share.token}/media`);
    expect(media.status()).toBe(200);
    expect(media.headers()["cache-control"]).toContain("no-store");
    expect(await media.body()).toEqual(Buffer.from("e2e-audio-payload"));

    await page.context().clearCookies();
    await page.goto(`/shared/recording/${share.token}`);
    await expect(page.getByTestId("card-shared-recording")).toBeVisible();
    await expect(page.getByTestId("text-shared-title")).toHaveText("Summer family memories");
    await expect(page.getByTestId("text-shared-transcript")).toContainText("safe transcript");
    await expect(page.getByTestId("audio-shared-recording")).toBeVisible();

    await page.goto("/shared/recording/not-a-real-token");
    await expect(page.getByTestId("card-shared-error")).toBeVisible();
    await expect(page.getByTestId("text-shared-error")).toContainText("not found");
    await page.route("**/api/shared/recording/expired-fixture", route => route.fulfill({
      status: 410, contentType: "application/json",
      body: JSON.stringify({ message: "This share link has expired" }),
    }));
    await page.goto("/shared/recording/expired-fixture");
    await expect(page.getByTestId("text-shared-error")).toContainText("expired");
    expect((await page.request.get("/api/auth/user")).status()).toBe(401);
  });

  test("creates a Space, starts a guest session, and records without an account", async ({
    page,
    browser,
  }) => {
    await registerAccount(page, newTestAccount("space-owner"));
    const { space, invite } = await createSpaceAndInvite(page);

    await page.goto("/spaces");
    await expect(page.getByTestId(`card-space-${space.id}`)).toBeVisible();

    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    const pageErrors: Error[] = [];
    guestPage.on("pageerror", error => pageErrors.push(error));
    await guestPage.goto(`/spaces/join?token=${invite.token}`);
    await expect(guestPage.getByText("E2E Family Space")).toBeVisible();
    await guestPage.getByTestId("input-guest-name").fill("A Browser Guest");
    await guestPage.getByTestId("button-join-as-guest").click();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));
    await expect(guestPage.getByTestId("button-start-guest-recording")).toBeVisible();

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("Guest contribution");
    let uploadAttempts = 0;
    const submittedPayloads: Array<{ audioData: string; title?: string; submissionId?: string }> = [];
    const persistedResponseStatuses: number[] = [];
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      uploadAttempts++;
      submittedPayloads.push(route.request().postDataJSON());
      if (uploadAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Server is busy. Please try again shortly." }),
        });
        return;
      }
      if (uploadAttempts === 2) {
        const persistedResponse = await route.fetch();
        persistedResponseStatuses.push(persistedResponse.status());
        await route.abort("failed");
        return;
      }
      await route.continue();
    });
    const failedSubmit = guestPage.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
      response.request().method() === "POST");
    await guestPage.getByTestId("button-submit-guest-recording").click();
    expect((await failedSubmit).status()).toBe(503);
    await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
      .toContainText("Server is busy. Please try again shortly.");
    await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
      .toContainText("Your recording is still here. Please try again.");
    await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("Guest contribution");
    await expect(guestPage.getByTestId("button-submit-guest-recording")).toBeVisible();
    expect(pageErrors).toEqual([]);

    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
      .toContainText("Your recording is still here. Please try again.");
    expect(persistedResponseStatuses).toEqual([201]);
    await expect.poll(async () => {
      const response = await page.request.get(`/api/spaces/${space.id}/recordings`);
      return (await response.json()).length;
    }).toBe(1);

    const retriedSubmit = guestPage.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
      response.request().method() === "POST");
    await guestPage.getByTestId("button-submit-guest-recording").click();
    expect((await retriedSubmit).status()).toBe(200);
    await expect(guestPage.getByText("Recording submitted!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(3);
    expect(submittedPayloads).toHaveLength(3);
    expect(submittedPayloads[0].audioData).toBeTruthy();
    expect(submittedPayloads[1].audioData).toBe(submittedPayloads[0].audioData);
    expect(submittedPayloads[1].title).toBe("Guest contribution");
    expect(submittedPayloads.map(payload => payload.submissionId)).toEqual([
      submittedPayloads[0].submissionId,
      submittedPayloads[0].submissionId,
      submittedPayloads[0].submissionId,
    ]);
    const ownerRecordings = await page.request.get(`/api/spaces/${space.id}/recordings`);
    const recordings = await ownerRecordings.json();
    expect(recordings).toHaveLength(1);
    expect(recordings[0].contributorName).toBe("A Browser Guest");
    expect(recordings[0].title).toBe("Guest contribution");
    expect(pageErrors).toEqual([]);
    expect((await guestPage.request.get("/api/auth/user")).status()).toBe(401);
    const postSubmitDialogs: string[] = [];
    const dismissPostSubmitDialog = async (dialog: Dialog) => {
      postSubmitDialogs.push(dialog.type());
      await dialog.dismiss();
    };
    guestPage.on("dialog", dismissPostSubmitDialog);
    await guestPage.reload().catch(() => undefined);
    guestPage.off("dialog", dismissPostSubmitDialog);
    expect(postSubmitDialogs).toEqual([]);
    await expect(guestPage.getByTestId("button-start-guest-recording")).toBeVisible();
    await guestPage.close();
  });

  test("shows guest processing status changing to ready without another upload", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-status"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);

    let uploadCount = 0;
    let statusRequestCount = 0;
    let submittedId: string | undefined;
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadCount++;
      submittedId = route.request().postDataJSON().submissionId;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 123 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        headers: { "Cache-Control": "no-store" },
        body: JSON.stringify({ status: statusRequestCount === 1 ? "processing" : "ready" }),
      });
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("Ready soon");
    await guestPage.getByTestId("button-submit-guest-recording").click();

    const status = guestPage.getByTestId("text-guest-processing-status");
    await expect(status).toContainText("still processing");
    await expect(status).toContainText("ready in the shared Space", { timeout: 10000 });
    expect(statusRequestCount).toBeGreaterThanOrEqual(2);
    expect(uploadCount).toBe(1);
    expect(submittedId).toMatch(/^[0-9a-f-]{36}$/i);
    await guestPage.close();
  });

  test("retries guest status after a temporary failure without uploading again", { tag: "@cross-browser" }, async ({
    page,
    browser,
    browserName,
    playwright,
    baseURL,
    viewport,
    userAgent,
    serviceWorkers,
  }) => {
    await registerAccount(page, newTestAccount("guest-processing-status-retry"));
    const { space, invite } = await createSpaceAndInvite(page);

    let guestContext: BrowserContext | null = null;
    let webkitGuestUserDataDir: string | null = null;
    try {
      let guestPage: Page;
      if (browserName === "webkit") {
        // Ephemeral WebKit contexts reject storing Blobs in IndexedDB; use a fresh disposable persistent profile.
        webkitGuestUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-guest-webkit-"));
        guestContext = await playwright.webkit.launchPersistentContext(webkitGuestUserDataDir, {
          baseURL,
          viewport,
          userAgent,
          serviceWorkers,
        });
        guestPage = guestContext.pages()[0] ?? await guestContext.newPage();
      } else {
        guestContext = await browser.newContext();
        guestPage = await guestContext.newPage();
      }

      await guestContext.route("**/*", async route => {
        const host = new URL(route.request().url()).hostname;
        if (host === "127.0.0.1" || host === "localhost") await route.continue();
        else await route.abort("blockedbyclient");
      });

      await prepareRecordingInput(guestPage, browserName);
      await joinAsGuest(guestPage, space.id, invite.token);

      let uploadCount = 0;
      let statusRequestCount = 0;
      let submittedId: string | undefined;
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        uploadCount++;
        submittedId = route.request().postDataJSON().submissionId;
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ id: 127 }),
        });
      });
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
        statusRequestCount++;
        expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
        if (statusRequestCount === 1) {
          await route.fulfill({
            status: 500,
            contentType: "application/json",
            body: JSON.stringify({ message: "Temporary status failure" }),
          });
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Cache-Control": "no-store" },
          body: JSON.stringify({ status: "ready" }),
        });
      });

      const hasMediaRecorder = await guestPage.evaluate(() => typeof window.MediaRecorder !== "undefined");
      if (hasMediaRecorder) {
        await guestPage.getByTestId("button-start-guest-recording").click();
        await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
        await guestPage.getByTestId("button-stop-guest-recording").click();
        await guestPage.getByTestId("input-guest-recording-title").fill("Ready after a check retry");
      } else {
        // Playwright's Linux WebKit build omits window.MediaRecorder. Seed a valid local draft so WebKit
        // still exercises the real guest upload, temporary 500 status failure, retry timer, and ready state.
        const guestSession = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`).then(r => r.json());
        await seedGuestDraft(guestPage, {
          spaceId: space.id,
          inviteId: guestSession.inviteId,
          title: "Ready after a check retry",
        });
        await guestPage.reload();
        await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("Ready after a check retry");
      }

      await guestPage.getByTestId("button-submit-guest-recording").click();

      const status = guestPage.getByTestId("text-guest-processing-status");
      await expect.poll(() => statusRequestCount).toBe(1);
      await expect(status).toContainText("We could not check the status just now. We will try again.");
      await expect(status).toContainText("ready in the shared Space", { timeout: 10000 });
      expect(statusRequestCount).toBe(2);
      expect(uploadCount).toBe(1);
      expect(submittedId).toMatch(/^[0-9a-f-]{36}$/i);
    } finally {
      if (guestContext) await guestContext.close();
      if (webkitGuestUserDataDir) rmSync(webkitGuestUserDataDir, { recursive: true, force: true });
    }
  });

  test("retries guest status after a dropped request without uploading again", { tag: "@cross-browser" }, async ({
    page,
    browser,
    browserName,
    playwright,
    baseURL,
    viewport,
    userAgent,
    serviceWorkers,
  }) => {
    await registerAccount(page, newTestAccount("guest-processing-status-dropped"));
    const { space, invite } = await createSpaceAndInvite(page);

    let guestContext: BrowserContext | null = null;
    let webkitGuestUserDataDir: string | null = null;
    try {
      let guestPage: Page;
      if (browserName === "webkit") {
        // Ephemeral WebKit contexts reject storing Blobs in IndexedDB; use a fresh disposable persistent profile.
        webkitGuestUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-guest-webkit-"));
        guestContext = await playwright.webkit.launchPersistentContext(webkitGuestUserDataDir, {
          baseURL,
          viewport,
          userAgent,
          serviceWorkers,
        });
        guestPage = guestContext.pages()[0] ?? await guestContext.newPage();
      } else {
        guestContext = await browser.newContext();
        guestPage = await guestContext.newPage();
      }

      await guestContext.route("**/*", async route => {
        const host = new URL(route.request().url()).hostname;
        if (host === "127.0.0.1" || host === "localhost") await route.continue();
        else await route.abort("blockedbyclient");
      });

      await prepareRecordingInput(guestPage, browserName);
      await joinAsGuest(guestPage, space.id, invite.token);

      let uploadCount = 0;
      let statusRequestCount = 0;
      let submittedId: string | undefined;
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
        if (route.request().method() !== "POST") {
          await route.continue();
          return;
        }
        uploadCount++;
        submittedId = route.request().postDataJSON().submissionId;
        await route.fulfill({
          status: 201,
          contentType: "application/json",
          body: JSON.stringify({ id: 128 }),
        });
      });
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
        statusRequestCount++;
        expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
        if (statusRequestCount === 1) {
          await route.abort("failed");
          return;
        }
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          headers: { "Cache-Control": "no-store" },
          body: JSON.stringify({ status: "ready" }),
        });
      });

      const hasMediaRecorder = await guestPage.evaluate(() => typeof window.MediaRecorder !== "undefined");
      if (hasMediaRecorder) {
        await guestPage.getByTestId("button-start-guest-recording").click();
        await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
        await guestPage.getByTestId("button-stop-guest-recording").click();
        await guestPage.getByTestId("input-guest-recording-title").fill("Ready after a dropped check");
      } else {
        // Playwright's Linux WebKit build omits window.MediaRecorder. Seed a valid local draft so WebKit
        // still exercises the real guest upload, aborted status fetch exception, retry timer, and ready state.
        const guestSession = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`).then(r => r.json());
        await seedGuestDraft(guestPage, {
          spaceId: space.id,
          inviteId: guestSession.inviteId,
          title: "Ready after a dropped check",
        });
        await guestPage.reload();
        await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("Ready after a dropped check");
      }

      const droppedStatusRequest = guestPage.waitForEvent("requestfailed", request =>
        request.url().endsWith("/status") && request.method() === "GET");
      await guestPage.getByTestId("button-submit-guest-recording").click();
      await droppedStatusRequest;

      const status = guestPage.getByTestId("text-guest-processing-status");
      await expect(status).toContainText("We could not check the status just now. We will try again.");
      await expect(status).toContainText("ready in the shared Space", { timeout: 12000 });
      expect(statusRequestCount).toBe(2);
      expect(uploadCount).toBe(1);
      expect(submittedId).toMatch(/^[0-9a-f-]{36}$/i);
    } finally {
      if (guestContext) {
        await guestContext.close();
      }
      if (webkitGuestUserDataDir) {
        rmSync(webkitGuestUserDataDir, { recursive: true, force: true });
      }
    }
  });

  test("stops guest status polling when recording another contribution", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-record-again"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);
    await guestPage.clock.install();

    let submittedId: string | undefined;
    let statusRequestCount = 0;
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      submittedId = route.request().postDataJSON().submissionId;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 125 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "processing" }),
      });
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByTestId("text-guest-processing-status"))
      .toContainText("still processing");
    await expect.poll(() => statusRequestCount).toBe(1);

    await guestPage.getByTestId("button-record-again").click();
    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.clock.fastForward(3100);

    expect(statusRequestCount).toBe(1);
    await expect(guestPage.getByTestId("text-guest-processing-status")).toHaveCount(0);
    await guestPage.close();
  });

  test("ignores a late status response while a newer contribution is processing", { tag: "@cross-browser" }, async ({ page, browser, browserName }) => {
    test.skip(
      browserName === "webkit" && process.platform === "linux",
      "Playwright Linux WebKit omits window.MediaRecorder; two-take live capture is covered in Chromium, Firefox, and real Safari",
    );
    await registerAccount(page, newTestAccount("guest-stale-status-response"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage();
    await prepareRecordingInput(guestPage, browserName);
    await joinAsGuest(guestPage, space.id, invite.token);

    let uploadCount = 0;
    let statusRequestCount = 0;
    const submittedIds: string[] = [];
    let releaseOldStatusResponse!: () => void;
    const oldStatusResponseGate = new Promise<void>(resolve => {
      releaseOldStatusResponse = resolve;
    });
    let markStatusRequestStarted!: () => void;
    const statusRequestStarted = new Promise<void>(resolve => {
      markStatusRequestStarted = resolve;
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadCount++;
      submittedIds.push(route.request().postDataJSON().submissionId);
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 127 + uploadCount }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      const requestSubmissionId = submittedIds[statusRequestCount - 1];
      expect(route.request().url()).toContain(`/guest-recording/${requestSubmissionId}/status`);
      if (statusRequestCount === 1) {
        markStatusRequestStarted();
        await oldStatusResponseGate;
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ status: "ready" }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "processing" }),
      });
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("First contribution");
    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByText("Recording submitted!", { exact: true })).toBeVisible();
    await statusRequestStarted;
    await expect(guestPage.getByTestId("text-guest-processing-status"))
      .toContainText("Checking whether your recording is ready");

    await guestPage.getByTestId("button-record-again").click();
    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("Second contribution");
    await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");

    const secondUpload = guestPage.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
      response.request().method() === "POST",
    );
    await guestPage.getByTestId("button-submit-guest-recording").click();
    expect((await secondUpload).status()).toBe(201);
    await expect(guestPage.getByText("Recording submitted!", { exact: true })).toBeVisible();
    await expect(guestPage.getByTestId("text-guest-processing-status")).toContainText("still processing");
    expect(submittedIds).toHaveLength(2);
    expect(submittedIds[1]).not.toBe(submittedIds[0]);
    expect(statusRequestCount).toBe(2);

    const lateStatusResponse = guestPage.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording/${submittedIds[0]}/status`) &&
      response.status() === 200,
    );
    releaseOldStatusResponse();
    expect((await lateStatusResponse).status()).toBe(200);
    await expect(guestPage.getByTestId("text-guest-processing-status")).toContainText("still processing");
    await expect(guestPage.getByTestId("text-guest-processing-status")).not.toContainText("ready in the shared Space");
    expect(statusRequestCount).toBe(2);
    expect(uploadCount).toBe(2);
    await guestPage.close();
  });

  test("stops guest status polling after leaving the confirmation page", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-leave"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);
    await guestPage.clock.install();

    let submittedId: string | undefined;
    let statusRequestCount = 0;
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      submittedId = route.request().postDataJSON().submissionId;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 126 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ status: "processing" }),
      });
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByTestId("text-guest-processing-status"))
      .toContainText("still processing");
    await expect.poll(() => statusRequestCount).toBe(1);

    await guestPage.goto(`/spaces/join?token=${invite.token}`);
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/join\\?token=${invite.token}$`));
    await guestPage.clock.fastForward(3100);

    expect(statusRequestCount).toBe(1);
    await guestPage.close();
  });

  test("cancels a retryable status check after leaving the confirmation page", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-retry-leave"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);

    let uploadCount = 0;
    let submittedId: string | undefined;
    let statusRequestCount = 0;
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadCount++;
      submittedId = route.request().postDataJSON().submissionId;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 129 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary status failure" }),
      });
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.clock.install();
    await guestPage.getByTestId("button-submit-guest-recording").click();
    const status = guestPage.getByTestId("text-guest-processing-status");
    await expect(status).toContainText("We could not check the status just now. We will try again.");
    await expect.poll(() => statusRequestCount).toBe(1);

    await guestPage.goBack();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/join\\?token=${invite.token}$`));
    await guestPage.clock.fastForward(5000);

    expect(statusRequestCount).toBe(1);
    expect(uploadCount).toBe(1);
    await guestPage.close();
  });

  test("does not retry a status request that fails after leaving the confirmation page", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-inflight-leave"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);

    let uploadCount = 0;
    let statusRequestCount = 0;
    let submittedId: string | undefined;
    let releaseStatusResponse!: () => void;
    const statusResponseGate = new Promise<void>(resolve => {
      releaseStatusResponse = resolve;
    });
    let markStatusRequestStarted!: () => void;
    const statusRequestStarted = new Promise<void>(resolve => {
      markStatusRequestStarted = resolve;
    });
    let markStatusResponseFulfilled!: () => void;
    const statusResponseFulfilled = new Promise<void>(resolve => {
      markStatusResponseFulfilled = resolve;
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadCount++;
      submittedId = route.request().postDataJSON().submissionId;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 130 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, async route => {
      statusRequestCount++;
      expect(route.request().url()).toContain(`/guest-recording/${submittedId}/status`);
      if (statusRequestCount === 1) {
        markStatusRequestStarted();
        await statusResponseGate;
      }
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary status failure" }),
      });
      if (statusRequestCount === 1) markStatusResponseFulfilled();
    });

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("Status check still running");
    await guestPage.clock.install();
    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByText("Recording submitted!", { exact: true })).toBeVisible();
    await statusRequestStarted;
    await expect(guestPage.getByTestId("text-guest-processing-status"))
      .toContainText("Checking whether your recording is ready");

    await guestPage.getByTestId("button-view-space").click();
    await expect(guestPage).toHaveURL(/\/auth$/);

    const lateStatusResponse = guestPage.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording/${submittedId}/status`) &&
      response.status() === 500,
    );
    releaseStatusResponse();
    expect((await lateStatusResponse).status()).toBe(500);
    await statusResponseFulfilled;
    await guestPage.clock.fastForward(5500);

    expect(statusRequestCount).toBe(1);
    expect(uploadCount).toBe(1);
    await guestPage.close();
  });

  test("shows a saved guest contribution when processing fails", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-processing-failed"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);

    let uploadCount = 0;
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadCount++;
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 124 }),
      });
    });
    await guestPage.route(`**/api/spaces/${space.id}/guest-recording/*/status`, route => route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ status: "failed" }),
    }));

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("button-submit-guest-recording").click();
    await expect(guestPage.getByTestId("text-guest-processing-status"))
      .toContainText("recording was saved, but processing could not finish");
    expect(uploadCount).toBe(1);
    await guestPage.close();
  });

  test("limits guest processing status to the active invite", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-status-scope"));
    const { space, invite } = await createSpaceAndInvite(page);
    const otherInviteResponse = await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "contributor", daysValid: 1, guestName: "Second Guest" },
    });
    expect(otherInviteResponse.status()).toBe(201);
    const otherInvite = await otherInviteResponse.json();

    const firstGuest = await browser.newPage();
    await joinAsGuest(firstGuest, space.id, invite.token);
    const firstSession = await firstGuest.request.get(`/api/spaces/${space.id}/guest-session`).then(response => response.json());
    const submissionId = "2ef56f6c-36a0-4f20-9f48-d7379d6884f4";
    const upload = await firstGuest.request.post(`/api/spaces/${space.id}/guest-recording`, {
      data: {
        audioData: Buffer.from("guest status test audio").toString("base64"),
        submissionId,
        expectedInviteId: firstSession.inviteId,
      },
    });
    expect(upload.status(), await upload.text()).toBe(201);

    const firstStatusResponse = await firstGuest.request.get(
      `/api/spaces/${space.id}/guest-recording/${submissionId}/status`,
    );
    expect(firstStatusResponse.status()).toBe(200);
    expect(firstStatusResponse.headers()["cache-control"]).toContain("no-store");
    const firstStatus = await firstStatusResponse.json();
    expect(Object.keys(firstStatus)).toEqual(["status"]);
    expect(["processing", "ready", "failed"]).toContain(firstStatus.status);

    const repeatedStatusResponse = await firstGuest.request.get(
      `/api/spaces/${space.id}/guest-recording/${submissionId}/status`,
    );
    expect(repeatedStatusResponse.status()).toBe(200);
    const spaceRecordings = await page.request.get(`/api/spaces/${space.id}/recordings`).then(response => response.json());
    expect(spaceRecordings).toHaveLength(1);
    expect(spaceRecordings[0].audioData).toBeNull();
    expect(spaceRecordings[0].audioUrl)
      .toBe(`/api/spaces/${space.id}/recordings/${spaceRecordings[0].id}/media?kind=audio`);
    const spaceMedia = await page.request.get(spaceRecordings[0].audioUrl);
    expect(spaceMedia.status()).toBe(200);
    expect(await spaceMedia.body()).toEqual(Buffer.from("guest status test audio"));

    const outsider = await browser.newPage();
    await registerAccount(outsider, newTestAccount("guest-media-outsider"));
    expect((await outsider.request.get(spaceRecordings[0].audioUrl)).status()).toBe(403);
    await outsider.close();

    const secondGuest = await browser.newPage();
    await joinAsGuest(secondGuest, space.id, otherInvite.token, "Second Guest");
    const otherInviteStatus = await secondGuest.request.get(
      `/api/spaces/${space.id}/guest-recording/${submissionId}/status`,
    );
    expect(otherInviteStatus.status()).toBe(404);
    expect((await otherInviteStatus.json()).message).not.toContain(submissionId);

    const ownerSessionStatus = await page.request.get(
      `/api/spaces/${space.id}/guest-recording/${submissionId}/status`,
    );
    expect(ownerSessionStatus.status()).toBe(403);
    await firstGuest.close();
    await secondGuest.close();
  });

  test("restores a guest recording after reload and keeps retries idempotent", { tag: "@cross-browser" }, async ({
    page,
    browser,
    browserName,
    playwright,
    baseURL,
    viewport,
    userAgent,
    serviceWorkers,
  }) => {
    test.setTimeout(60_000);
    await registerAccount(page, newTestAccount("guest-draft-recovery"));
    const { space, invite } = await createSpaceAndInvite(page);
    let guestContext: BrowserContext | null = null;
    let webkitGuestUserDataDir: string | null = null;
    try {
      let guestPage: Page;
      if (browserName === "webkit") {
        webkitGuestUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-guest-webkit-"));
        guestContext = await playwright.webkit.launchPersistentContext(webkitGuestUserDataDir, {
          baseURL,
          viewport,
          userAgent,
          serviceWorkers,
        });
        guestPage = guestContext.pages()[0] ?? await guestContext.newPage();
      } else {
        guestContext = await browser.newContext(
          browserName === "chromium" ? { permissions: ["microphone"] } : {},
        );
        guestPage = await guestContext.newPage();
      }
      await prepareRecordingInput(guestPage, browserName);
      const unauthenticatedSession = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`);
      expect(unauthenticatedSession.status()).toBe(403);
      await joinAsGuest(guestPage, space.id, invite.token);

      const sessionResponse = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`);
      expect(sessionResponse.status()).toBe(200);
      const session = await sessionResponse.json();
      expect(session).toMatchObject({ spaceId: space.id });
      expect(session.inviteId).toEqual(expect.any(Number));
      expect(session).not.toHaveProperty("token");
      const draftKey = `${space.id}:${session.inviteId}`;

      const useLiveCapture = browserName !== "webkit" || process.platform !== "linux";
      if (useLiveCapture) {
        await guestPage.getByTestId("button-start-guest-recording").click();
        await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
        await guestPage.getByTestId("button-stop-guest-recording").click();
        await guestPage.getByTestId("input-guest-recording-title").fill("Saved guest memory");
        await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");
      } else {
        // Linux WebKit's synthetic audio path can leave the recording timer at 0:00.
        // Seed a valid draft so this test covers reload/retry behavior, not capture.
        await seedGuestDraft(guestPage, {
          spaceId: space.id,
          inviteId: session.inviteId,
          title: "Saved guest memory",
        });
      }
      await expect.poll(async () => (await readGuestDraft(guestPage, draftKey))?.title)
        .toBe("Saved guest memory");
      const savedDraft = await readGuestDraft(guestPage, draftKey);
      expect(savedDraft).toMatchObject({
        title: "Saved guest memory",
        spaceId: space.id,
        inviteId: session.inviteId,
      });
      expect(savedDraft?.blobSize).toBeGreaterThan(0);
      expect(savedDraft?.submissionId).toMatch(/^[0-9a-f-]{36}$/i);

      await reloadAndAcceptBeforeUnload(guestPage, browserName === "chromium");
      await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("Saved guest memory");
      await expect(guestPage.getByTestId("button-submit-guest-recording")).toBeVisible();
      await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved");
      const restoredSession = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`).then(response => response.json());
      expect(restoredSession.inviteId).toBe(session.inviteId);
      const initialDraft = await readGuestDraft(guestPage, `${space.id}:${restoredSession.inviteId}`);
      expect(initialDraft).toMatchObject({
        title: savedDraft?.title,
        duration: savedDraft?.duration,
        submissionId: savedDraft?.submissionId,
        blobSize: savedDraft?.blobSize,
        blobSha256: savedDraft?.blobSha256,
        spaceId: space.id,
        inviteId: session.inviteId,
      });

      const submittedPayloads: Array<{ submissionId: string; title?: string; audioData: string }> = [];
      const persistedResponseStatuses: number[] = [];
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
        submittedPayloads.push(route.request().postDataJSON());
        if (submittedPayloads.length === 1) {
          const persistedResponse = await route.fetch();
          persistedResponseStatuses.push(persistedResponse.status());
          await route.abort("failed");
          return;
        }
        await route.continue();
      });

      const firstAttempt = guestPage.waitForEvent("requestfailed", request =>
        request.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
        request.method() === "POST");
      await guestPage.getByTestId("button-submit-guest-recording").click();
      await firstAttempt;
      expect(persistedResponseStatuses).toEqual([201]);
      await expect(guestPage.getByTestId("text-guest-recording-submit-error")).toContainText("still here");
      expect((await readGuestDraft(guestPage, draftKey))?.submissionId).toBe(initialDraft?.submissionId);

      await reloadAndAcceptBeforeUnload(guestPage, browserName === "chromium");
      await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("Saved guest memory");
      await expect(guestPage.getByTestId("button-submit-guest-recording")).toBeVisible();
      expect((await readGuestDraft(guestPage, draftKey))?.submissionId).toBe(initialDraft?.submissionId);

      const successfulAttempt = guestPage.waitForResponse(response =>
        response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
        response.request().method() === "POST");
      await guestPage.getByTestId("button-submit-guest-recording").click();
      expect((await successfulAttempt).status()).toBe(200);
      await expect(guestPage.getByText("Recording submitted!", { exact: true })).toBeVisible();
      expect(submittedPayloads).toHaveLength(2);
      expect(submittedPayloads[0].submissionId).toBe(initialDraft?.submissionId);
      expect(submittedPayloads[1].submissionId).toBe(initialDraft?.submissionId);
      expect(submittedPayloads[1].title).toBe("Saved guest memory");
      expect(submittedPayloads[1].audioData).toBe(submittedPayloads[0].audioData);
      expect(await page.request.get(`/api/spaces/${space.id}/recordings`).then(response => response.json()))
        .toHaveLength(1);
      await expect.poll(async () => readGuestDraft(guestPage, draftKey)).toBeNull();
    } finally {
      if (guestContext) await guestContext.close();
      if (webkitGuestUserDataDir) rmSync(webkitGuestUserDataDir, { recursive: true, force: true });
    }
  });

  test("recovers a guest draft after closing and reopening its tab", { tag: "@cross-browser" }, async ({
    page,
    browser,
    browserName,
    playwright,
    baseURL,
    viewport,
    userAgent,
    serviceWorkers,
  }) => {
    await registerAccount(page, newTestAccount("guest-draft-reopen-tab"));
    const { space, invite } = await createSpaceAndInvite(page);
    let guestContext: BrowserContext | null = null;
    let webkitGuestUserDataDir: string | null = null;
    try {
      let firstTab: Page;
      if (browserName === "webkit") {
        webkitGuestUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-guest-webkit-"));
        guestContext = await playwright.webkit.launchPersistentContext(webkitGuestUserDataDir, {
          baseURL,
          viewport,
          userAgent,
          serviceWorkers,
        });
        firstTab = guestContext.pages()[0] ?? await guestContext.newPage();
      } else {
        guestContext = await browser.newContext(
          browserName === "chromium" ? { permissions: ["microphone"] } : {},
        );
        firstTab = await guestContext.newPage();
      }
      await prepareRecordingInput(firstTab, browserName);
      await joinAsGuest(firstTab, space.id, invite.token);

      const session = await firstTab.request.get(`/api/spaces/${space.id}/guest-session`).then(response => response.json());
      expect(session.inviteId).toEqual(expect.any(Number));
      const draftKey = `${space.id}:${session.inviteId}`;
      const recordingUrl = firstTab.url();

      const hasMediaRecorder = await firstTab.evaluate(() => typeof window.MediaRecorder !== "undefined");
      if (hasMediaRecorder) {
        await firstTab.getByTestId("button-start-guest-recording").click();
        await expect(firstTab.getByTestId("text-recording-timer")).not.toHaveText("0:00");
        await firstTab.getByTestId("button-stop-guest-recording").click();
        await firstTab.getByTestId("input-guest-recording-title").fill("Recovered after closing tab");
        await expect(firstTab.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");
      } else {
        await seedGuestDraft(firstTab, {
          spaceId: space.id,
          inviteId: session.inviteId,
          title: "Recovered after closing tab",
        });
      }
      const originalDraft = await readGuestDraft(firstTab, draftKey);
      expect(originalDraft).toMatchObject({
        title: "Recovered after closing tab",
        spaceId: space.id,
        inviteId: session.inviteId,
      });
      expect(originalDraft?.blobSize).toBeGreaterThan(0);
      expect(originalDraft?.submissionId).toMatch(/^[0-9a-f-]{36}$/i);

      // Open the replacement tab before closing firstTab so persistent WebKit contexts stay open.
      const reopenedTab = await guestContext.newPage();
      await firstTab.close();
      await prepareRecordingInput(reopenedTab, browserName);
      await reopenedTab.goto(recordingUrl);
    await expect(reopenedTab.getByTestId("input-guest-recording-title"))
      .toHaveValue("Recovered after closing tab");
    await expect(reopenedTab.getByTestId("button-submit-guest-recording")).toBeVisible();
    const restoredSessionResponse = await reopenedTab.request.get(`/api/spaces/${space.id}/guest-session`);
    expect(restoredSessionResponse.status()).toBe(200);
    const restoredSession = await restoredSessionResponse.json();
    expect(restoredSession.inviteId).toBe(session.inviteId);
    const restoredDraft = await readGuestDraft(reopenedTab, `${space.id}:${restoredSession.inviteId}`);
    expect(restoredDraft).toMatchObject({
      title: originalDraft?.title,
      duration: originalDraft?.duration,
      submissionId: originalDraft?.submissionId,
      blobSize: originalDraft?.blobSize,
      blobSha256: originalDraft?.blobSha256,
      spaceId: space.id,
      inviteId: session.inviteId,
    });

    let uploadAttempts = 0;
    const submittedPayloads: Array<{ submissionId: string; title?: string; audioData: string }> = [];
    await reopenedTab.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
      submittedPayloads.push(route.request().postDataJSON());
      if (uploadAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    const firstAttempt = reopenedTab.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
      response.request().method() === "POST",
    );
    await reopenedTab.getByTestId("button-submit-guest-recording").click();
    expect((await firstAttempt).status()).toBe(503);
    await expect(reopenedTab.getByTestId("text-guest-recording-submit-error"))
      .toContainText("Temporary upload failure");
    expect((await readGuestDraft(reopenedTab, draftKey))?.submissionId).toBe(originalDraft?.submissionId);

    const retry = reopenedTab.waitForResponse(response =>
      response.url().endsWith(`/api/spaces/${space.id}/guest-recording`) &&
      response.request().method() === "POST",
    );
    await reopenedTab.getByTestId("button-submit-guest-recording").click();
    expect((await retry).status()).toBe(201);
    await expect(reopenedTab.getByText("Recording submitted!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(2);
    expect(submittedPayloads.map(payload => payload.submissionId)).toEqual([
      originalDraft?.submissionId,
      originalDraft?.submissionId,
    ]);
    expect(submittedPayloads[0].title).toBe("Recovered after closing tab");
    expect(submittedPayloads[1].title).toBe("Recovered after closing tab");
    expect(submittedPayloads[1].audioData).toBe(submittedPayloads[0].audioData);
      expect(await page.request.get(`/api/spaces/${space.id}/recordings`).then(response => response.json()))
        .toHaveLength(1);
      await expect.poll(async () => readGuestDraft(reopenedTab, draftKey)).toBeNull();
    } finally {
      if (guestContext) await guestContext.close();
      if (webkitGuestUserDataDir) rmSync(webkitGuestUserDataDir, { recursive: true, force: true });
    }
  });

  test("clears a saved guest recording only after explicit discard", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-draft-discard"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await joinAsGuest(guestPage, space.id, invite.token);
    const session = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`).then(response => response.json());
    const draftKey = `${space.id}:${session.inviteId}`;

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await guestPage.getByTestId("input-guest-recording-title").fill("Discard this memory");
    await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");
    await expect.poll(async () => readGuestDraft(guestPage, draftKey)).not.toBeNull();

    await guestPage.getByTestId("button-discard-guest-recording").click();
    await expect(guestPage.getByTestId("button-start-guest-recording")).toBeVisible();
    await expect.poll(async () => readGuestDraft(guestPage, draftKey)).toBeNull();
    await guestPage.reload();
    await expect(guestPage.getByTestId("button-start-guest-recording")).toBeVisible();
    await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveCount(0);
    await guestPage.close();
  });

  test("shows when local storage cannot save a guest recording", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("guest-draft-storage-error"));
    const { space, invite } = await createSpaceAndInvite(page);
    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await guestPage.addInitScript(() => {
      const originalTransaction = IDBDatabase.prototype.transaction;
      IDBDatabase.prototype.transaction = function (storeNames, mode, options) {
        if (this.name === "hearmeout_guest_drafts" && mode === "readwrite") {
          throw new DOMException("Storage is unavailable for writing.", "QuotaExceededError");
        }
        return originalTransaction.call(this, storeNames, mode, options);
      };
    });
    await joinAsGuest(guestPage, space.id, invite.token);

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await expect(guestPage.getByTestId("text-guest-draft-status"))
      .toContainText("Could not save this recording on this device");
    await expect(guestPage.getByTestId("button-submit-guest-recording")).toBeEnabled();
    await guestPage.close();
  });

  test("does not restore a draft for a different invite to the same space", { tag: "@cross-browser" }, async ({
    page,
    browser,
    browserName,
    playwright,
    baseURL,
    viewport,
    userAgent,
    serviceWorkers,
  }) => {
    await registerAccount(page, newTestAccount("guest-draft-invite-scope"));
    const { space, invite } = await createSpaceAndInvite(page);
    const secondInviteResponse = await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "contributor", daysValid: 1, guestName: "Second guest" },
    });
    expect(secondInviteResponse.status()).toBe(201);
    const secondInvite = await secondInviteResponse.json() as { token: string };

    let guestContext: BrowserContext | null = null;
    let webkitGuestUserDataDir: string | null = null;
    try {
      let guestPage: Page;
      if (browserName === "webkit") {
        webkitGuestUserDataDir = mkdtempSync(path.join(os.tmpdir(), "hearmeout-guest-webkit-"));
        guestContext = await playwright.webkit.launchPersistentContext(webkitGuestUserDataDir, {
          baseURL,
          viewport,
          userAgent,
          serviceWorkers,
        });
        guestPage = guestContext.pages()[0] ?? await guestContext.newPage();
      } else {
        guestContext = await browser.newContext(
          browserName === "chromium" ? { permissions: ["microphone"] } : {},
        );
        guestPage = await guestContext.newPage();
      }
      await prepareRecordingInput(guestPage, browserName);
      await joinAsGuest(guestPage, space.id, invite.token);
      const firstSession = await guestPage.request.get(`/api/spaces/${space.id}/guest-session`).then(response => response.json());
      const firstDraftKey = `${space.id}:${firstSession.inviteId}`;

      const hasMediaRecorder = await guestPage.evaluate(() => typeof window.MediaRecorder !== "undefined");
      if (hasMediaRecorder) {
        await guestPage.getByTestId("button-start-guest-recording").click();
        await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
        await guestPage.getByTestId("button-stop-guest-recording").click();
        await guestPage.getByTestId("input-guest-recording-title").fill("First guest private draft");
        await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");
      } else {
        await seedGuestDraft(guestPage, {
          spaceId: space.id,
          inviteId: firstSession.inviteId,
          title: "First guest private draft",
        });
        await guestPage.reload();
        await expect(guestPage.getByTestId("input-guest-recording-title")).toHaveValue("First guest private draft");
      }
      await expect.poll(async () => readGuestDraft(guestPage, firstDraftKey)).not.toBeNull();

      const secondTab = await guestContext.newPage();
      await joinAsGuest(secondTab, space.id, secondInvite.token, "Second guest");
      const secondSessionResponse = await secondTab.request.get(`/api/spaces/${space.id}/guest-session`);
      expect(secondSessionResponse.status()).toBe(200);
      const secondSession = await secondSessionResponse.json();
      expect(secondSession.inviteId).not.toBe(firstSession.inviteId);
      expect(secondSession).not.toHaveProperty("token");
      await expect(secondTab.getByTestId("button-start-guest-recording")).toBeVisible();
      await expect(secondTab.getByTestId("input-guest-recording-title")).toHaveCount(0);

      const mismatchedUpload = await secondTab.request.post(`/api/spaces/${space.id}/guest-recording`, {
        data: {
          audioData: "YQ==",
          title: "Must not be accepted",
          submissionId: "b7f3cba2-18ee-4d0a-994a-4af76a31a39f",
          expectedInviteId: firstSession.inviteId,
        },
      });
      expect(mismatchedUpload.status()).toBe(409);

      let staleTabUploadAttempts = 0;
      await guestPage.route(`**/api/spaces/${space.id}/guest-recording`, async route => {
        staleTabUploadAttempts++;
        await route.continue();
      });
      await guestPage.getByTestId("button-submit-guest-recording").click();
      await expect(guestPage.getByTestId("text-guest-recording-submit-error"))
        .toContainText("different guest invite");
      expect(staleTabUploadAttempts).toBe(0);
      expect((await readGuestDraft(guestPage, firstDraftKey))?.title).toBe("First guest private draft");
    } finally {
      if (guestContext) await guestContext.close();
      if (webkitGuestUserDataDir) rmSync(webkitGuestUserDataDir, { recursive: true, force: true });
    }
  });

  test("warns before guests leave an unsent recording and clears after discard", async ({
    page,
    browser,
  }) => {
    await registerAccount(page, newTestAccount("space-owner"));
    const { space, invite } = await createSpaceAndInvite(page);

    const guestPage = await browser.newPage({ permissions: ["microphone"] });
    await guestPage.goto(`/spaces/join?token=${invite.token}`);
    await expect(guestPage.getByText("E2E Family Space")).toBeVisible();
    await guestPage.getByTestId("input-guest-name").fill("A Browser Guest");
    await guestPage.getByTestId("button-join-as-guest").click();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));

    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");

    const shortcutDialogPromise = guestPage.waitForEvent("dialog");
    const shortcutNavigation = guestPage.keyboard.press("n");
    const shortcutDialog = await shortcutDialogPromise;
    expect(shortcutDialog.type()).toBe("confirm");
    await shortcutDialog.dismiss();
    await shortcutNavigation;
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));

    await guestPage.getByTestId("button-stop-guest-recording").click();
    await expect(guestPage.getByTestId("input-guest-recording-title")).toBeVisible();

    const backNavigation = guestPage.goBack();
    const leaveAlert = guestPage.getByTestId("alert-guest-recording-leave");
    await expect(leaveAlert).toBeVisible();
    await guestPage.getByTestId("button-stay-on-guest-recording").click();
    await expect(leaveAlert).not.toBeVisible();
    await backNavigation;
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));

    const confirmedLeaveNavigation = guestPage.goBack();
    await expect(leaveAlert).toBeVisible();
    await guestPage.getByTestId("button-leave-guest-recording").click();
    await confirmedLeaveNavigation;
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/join\\?token=${invite.token}`));

    await guestPage.getByTestId("input-guest-name").fill("A Browser Guest");
    await guestPage.getByTestId("button-join-as-guest").click();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));
    await expect(guestPage.getByTestId("input-guest-recording-title")).toBeVisible();
    await expect(guestPage.getByTestId("text-guest-draft-status")).toContainText("Saved on this device");

    await guestPage.getByTestId("button-discard-guest-recording").click();
    await expect(guestPage.getByTestId("button-start-guest-recording")).toBeVisible();
    await guestPage.goBack();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/join\\?token=${invite.token}`));

    await guestPage.goForward();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));
    await guestPage.getByTestId("button-start-guest-recording").click();
    await expect(guestPage.getByTestId("text-recording-timer")).not.toHaveText("0:00");
    await guestPage.getByTestId("button-stop-guest-recording").click();
    await expect(guestPage.getByTestId("input-guest-recording-title")).toBeVisible();

    const beforeUnloadDialogPromise = guestPage.waitForEvent("dialog");
    void guestPage.reload().catch(() => undefined);
    const beforeUnloadDialog = await beforeUnloadDialogPromise;
    expect(beforeUnloadDialog.type()).toBe("beforeunload");
    await beforeUnloadDialog.dismiss();
    await expect(guestPage.getByTestId("input-guest-recording-title")).toBeVisible();
    await expect(guestPage).toHaveURL(new RegExp(`/spaces/${space.id}/guest-record$`));

    await guestPage.close();
  });

  test("creates and deletes a Space through the browser", async ({ page }) => {
    await registerAccount(page);
    await page.goto("/spaces");
    await page.getByTestId("button-create-space").click();
    await page.getByTestId("input-space-name").fill("Browser-created Space");
    await page.getByTestId("input-space-description").fill("Family history");
    const created = page.waitForResponse(r => r.url().endsWith("/api/spaces") && r.request().method() === "POST");
    await page.getByTestId("button-confirm-create-space").click();
    const response = await created;
    expect(response.status()).toBe(201);
    const { id } = await response.json();
    await expect(page.getByTestId(`card-space-${id}`)).toBeVisible();
    await expect(page.getByTestId(`badge-role-${id}`)).toHaveText("Owner");
    page.on("dialog", dialog => dialog.accept());
    await page.getByTestId(`button-delete-space-${id}`).click();
    await expect(page.getByTestId(`card-space-${id}`)).toHaveCount(0);
    expect((await page.request.get("/api/spaces")).status()).toBe(200);
    expect(await (await page.request.get("/api/spaces")).json()).toEqual([]);
  });

  test("enforces outsider/viewer permissions and preserves the last owner", async ({ page, browser }) => {
    await registerAccount(page);
    const owner = await (await page.request.get("/api/auth/user")).json();
    const { space } = await createSpaceAndInvite(page);
    const outsider = await browser.newPage();
    await registerAccount(outsider);
    for (const suffix of ["", "/recordings", "/members", "/invites"]) {
      expect((await outsider.request.get(`/api/spaces/${space.id}${suffix}`)).status()).toBe(403);
    }
    expect((await outsider.request.patch(`/api/spaces/${space.id}`, { data: { name: "Hacked" } })).status()).toBe(403);
    expect((await outsider.request.delete(`/api/spaces/${space.id}`)).status()).toBe(403);
    const viewerInvite = await (await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "viewer" },
    })).json();
    expect((await outsider.request.post(`/api/invite/${viewerInvite.token}/join`)).status()).toBe(200);
    expect((await outsider.request.get(`/api/spaces/${space.id}`)).status()).toBe(200);
    expect((await outsider.request.post("/api/recordings", {
      data: { spaceId: space.id, audioData: Buffer.from("viewer").toString("base64") },
    })).status()).toBe(403);
    expect((await outsider.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "owner" },
    })).status()).toBe(403);
    expect((await page.request.patch(`/api/spaces/${space.id}/members/${owner.id}`, {
      data: { role: "viewer" },
    })).status()).toBe(400);
    expect((await page.request.delete(`/api/spaces/${space.id}/members/${owner.id}`)).status()).toBe(400);
    const escalated = await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "owner" },
    });
    expect(escalated.status()).toBe(400);
    await outsider.close();
  });

  test("blocks guests without a valid invite, for another Space, or after revocation", async ({ page, browser }) => {
    await registerAccount(page);
    const { space, invite } = await createSpaceAndInvite(page);
    const another = await createSpaceAndInvite(page);
    const guest = await browser.newPage();
    const payload = { audioData: Buffer.from("guest").toString("base64") };
    expect((await guest.request.post(`/api/spaces/${space.id}/guest-recording`, { data: payload })).status()).toBe(403);
    expect((await guest.request.get("/api/invite/not-real")).status()).toBe(404);
    const viewer = await (await page.request.post(`/api/spaces/${space.id}/invites`, {
      data: { role: "viewer" },
    })).json();
    expect((await guest.request.post(`/api/invite/${viewer.token}/guest-session`, {
      data: { guestName: "Viewer" },
    })).status()).toBe(403);
    expect((await guest.request.post(`/api/invite/${invite.token}/guest-session`, {
      data: { guestName: "Guest" },
    })).status()).toBe(200);
    expect((await guest.request.post(`/api/spaces/${another.space.id}/guest-recording`, { data: payload })).status()).toBe(403);
    const inviteList = await (await page.request.get(`/api/spaces/${space.id}/invites`)).json();
    const inviteId = inviteList.find((i: { token: string }) => i.token === invite.token).id;
    expect((await page.request.delete(`/api/spaces/${another.space.id}/invites/${inviteId}`)).status()).toBe(404);
    expect((await page.request.delete(`/api/spaces/${space.id}/invites/${inviteId}`)).status()).toBe(200);
    expect((await guest.request.get(`/api/invite/${invite.token}`)).status()).toBe(410);
    expect((await guest.request.post(`/api/invite/${invite.token}/guest-session`)).status()).toBe(410);
    expect((await guest.request.post(`/api/spaces/${space.id}/guest-recording`, { data: payload })).status()).toBe(403);
    await guest.close();
  });
});