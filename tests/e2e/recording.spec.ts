import { readFile } from "node:fs/promises";
import JSZip from "jszip";
import {
  test,
  expect,
  newTestAccount,
  registerAccount,
  seedAudioRecording,
  waitForProcessing,
} from "./fixtures";
import {
  prepareRecordingInput,
  prepareVideoRecordingInput,
  prepareRecordingStartupFailure,
  readRecordingStartupProbe,
  prepareSilentRecording,
  readSilentRecordingProbe,
} from "./audio-input";
import { audioFormatFromBase64 } from "../../shared/audio-format";

test.describe("recording and transcription", () => {
  const startupFailureCases = [
    {
      failure: "permission-denied",
      message: "Microphone access was denied.",
      failedTracks: false,
    },
    {
      failure: "no-device",
      message: "No available microphone was found.",
      failedTracks: false,
    },
    {
      failure: "recorder-init",
      message: "This browser couldn't start audio recording.",
      failedTracks: true,
    },
  ] as const;

  for (const scenario of startupFailureCases) {
    test(`explains ${scenario.failure} and allows a clean retry`, { tag: "@cross-browser" }, async ({ page, browserName }) => {
      test.skip(
        browserName === "webkit" && process.platform === "linux",
        "Playwright Linux WebKit omits window.MediaRecorder; live capture is covered in Chromium, Firefox, and real Safari",
      );
      await prepareRecordingStartupFailure(page, browserName, scenario.failure);

      let recordingPosts = 0;
      await page.route("**/api/recordings", async (route) => {
        if (route.request().method() === "POST") recordingPosts += 1;
        await route.continue();
      });

      await registerAccount(page);
      await page.goto("/record");

      const recordButton = page.getByTestId("button-record");
      await recordButton.click();
      await expect(page.getByText(scenario.message, { exact: false }).first()).toBeVisible();
      await expect(recordButton).toBeEnabled();
      await expect(recordButton).toHaveAttribute("aria-pressed", "false");
      await expect(page.getByTestId("text-timer")).toHaveText("00:00");
      expect(recordingPosts, "A failed start must not create a server recording").toBe(0);

      const failedProbe = await readRecordingStartupProbe(page);
      expect(failedProbe.backupWrites, "A failed start must not create a local backup").toBe(0);
      if (scenario.failedTracks) {
        expect(failedProbe.failedStreamTrackStates.length).toBeGreaterThan(0);
        expect(failedProbe.failedStreamTrackStates.every((state) => state === "ended")).toBe(true);
      }

      const saved = page.waitForResponse((response) =>
        response.url().endsWith("/api/recordings") && response.request().method() === "POST",
      );
      await recordButton.click();
      await expect(page.getByTestId("text-timer")).not.toHaveText("00:00");
      await recordButton.click();

      const response = await saved;
      expect(response.status()).toBe(201);
      const payload = response.request().postDataJSON();
      expect(Buffer.from(payload.audioData, "base64").length, "The retry must use the browser's real recorder").toBeGreaterThan(0);
      expect(recordingPosts).toBe(1);
      expect((await readRecordingStartupProbe(page)).backupWrites).toBeGreaterThan(0);
    });
  }

  test("rejects an empty microphone capture and allows a retry", async ({ page }) => {
    await prepareSilentRecording(page);
    let recordingPosts = 0;
    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") recordingPosts += 1;
      await route.continue();
    });

    await registerAccount(page, newTestAccount("empty-audio-capture"));
    await page.goto("/record");

    const recordButton = page.getByTestId("button-record");
    await recordButton.click();
    await expect(recordButton).toHaveAttribute("aria-pressed", "true");
    await recordButton.click();

    await expect(page.getByText("No audio captured", { exact: true }).first()).toBeVisible();
    await expect(recordButton).toBeEnabled();
    await expect(recordButton).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("text-timer")).toHaveText("00:00");
    await expect(page).toHaveURL(/\/record$/);
    expect(recordingPosts, "An empty capture must not be uploaded").toBe(0);
    expect((await readSilentRecordingProbe(page)).localBackupWrites, "An empty capture must not be backed up").toBe(0);

    await recordButton.click();
    await expect(recordButton).toHaveAttribute("aria-pressed", "true");
  });

  test("rejects an empty camera capture before backup or upload and allows a retry", async ({ page }) => {
    await prepareVideoRecordingInput(page);
    await prepareSilentRecording(page);
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    let videoPosts = 0;
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() === "POST") videoPosts += 1;
      await route.continue();
    });

    await registerAccount(page, newTestAccount("empty-camera-capture"));
    await page.goto("/record");
    await page.getByTestId("tab-video").click();

    const recordVideoButton = page.getByTestId("button-record-video");
    await recordVideoButton.click();
    await expect(page.getByTestId("text-video-timer")).not.toHaveText("00:00");
    await recordVideoButton.click();

    await expect(page.getByText("No video captured", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Tap the camera to start", { exact: true })).toBeVisible();
    await expect(recordVideoButton).toBeEnabled();
    await expect(page).toHaveURL(/\/record$/);
    await expect(page.getByTestId("text-video-timer")).toHaveText("00:00");

    const firstCapture = await readSilentRecordingProbe(page);
    expect(firstCapture.localBackupWrites).toBe(0);
    expect(firstCapture.trackStates.length).toBeGreaterThan(0);
    expect(firstCapture.trackStates.every(state => state === "ended")).toBe(true);
    expect(videoPosts).toBe(0);
    expect((await page.request.get("/api/recordings").then(response => response.json())).my).toHaveLength(0);

    await recordVideoButton.click();
    await expect(page.getByTestId("text-video-timer")).not.toHaveText("00:00");
    await recordVideoButton.click();
    await expect(page.getByText("No video captured", { exact: true }).first()).toBeVisible();
    expect((await readSilentRecordingProbe(page)).localBackupWrites).toBe(0);
    expect(videoPosts).toBe(0);
    expect((await page.request.get("/api/recordings").then(response => response.json())).my).toHaveLength(0);
  });

  test("rejects empty imported audio and video before backup or upload", async ({ page }) => {
    await page.addInitScript(() => {
      let backupWrites = 0;
      Object.defineProperty(window, "__emptyImportBackupProbe", {
        configurable: true,
        get: () => ({ backupWrites }),
      });
      const originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (...args) {
        if (this.transaction?.db?.name === "hearmeout_backup" && this.name === "recordings") {
          backupWrites += 1;
        }
        return originalPut.apply(this, args);
      };
    });
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    let audioPosts = 0;
    let videoPosts = 0;
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") audioPosts += 1;
      await route.continue();
    });
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() === "POST") videoPosts += 1;
      await route.continue();
    });

    await registerAccount(page, newTestAccount("empty-imports"));
    await page.goto("/record");
    const audioInput = page.getByTestId("input-file-upload");
    await audioInput.setInputFiles({
      name: "empty-audio.webm",
      mimeType: "audio/webm",
      buffer: Buffer.alloc(0),
    });
    await expect(page.getByText("Empty audio file", { exact: true }).first()).toBeVisible();
    await expect(audioInput).toHaveValue("");
    await expect(page).toHaveURL(/\/record$/);
    expect(audioPosts).toBe(0);
    expect(videoPosts).toBe(0);
    expect(await page.evaluate(() => (window as any).__emptyImportBackupProbe.backupWrites)).toBe(0);
    expect((await page.request.get("/api/recordings").then(response => response.json())).my).toHaveLength(0);

    await page.getByTestId("tab-video").click();
    const videoInput = page.getByTestId("input-video-upload");
    await videoInput.setInputFiles({
      name: "empty-video.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.alloc(0),
    });
    await expect(page.getByText("Empty video file", { exact: true }).first()).toBeVisible();
    await expect(videoInput).toHaveValue("");
    await expect(page).toHaveURL(/\/record$/);
    expect(audioPosts).toBe(0);
    expect(videoPosts).toBe(0);
    expect(await page.evaluate(() => (window as any).__emptyImportBackupProbe.backupWrites)).toBe(0);
    expect((await page.request.get("/api/recordings").then(response => response.json())).my).toHaveLength(0);
  });

  test("serves new audio from protected media storage and reports its exact byte size", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("object-media"));
    const payload = "raw-audio-bytes";
    const recording = await seedAudioRecording(page, "Object-backed memory", payload);

    const detailResponse = await page.request.get(`/api/recordings/${recording.id}`);
    expect(detailResponse.status()).toBe(200);
    const detail = await detailResponse.json();
    expect(detail.audioData).toBeNull();
    expect(detail.videoData).toBeNull();
    expect(detail.audioUrl).toBe(`/api/recordings/${recording.id}/media?kind=audio`);

    const mediaResponse = await page.request.get(detail.audioUrl);
    expect(mediaResponse.status()).toBe(200);
    expect(mediaResponse.headers()["content-type"]).toContain("audio/webm");
    expect(await mediaResponse.body()).toEqual(Buffer.from(payload));

    const storage = await page.request.get("/api/account/storage").then(response => response.json());
    expect(storage.totalBytes).toBe(Buffer.byteLength(payload));

    const stranger = await browser.newPage();
    await registerAccount(stranger, newTestAccount("object-media-outsider"));
    expect((await stranger.request.get(detail.audioUrl)).status()).toBe(403);
    await stranger.close();
  });

  test("deduplicates concurrent local-backup retries within each account", async ({ page, browser }) => {
    await registerAccount(page, newTestAccount("upload-idempotency-owner"));
    const clientUploadKey = "audio_local_backup_shared_key";
    const payload = Buffer.from("stable-audio-for-idempotency").toString("base64");
    const requestData = {
      audioData: payload,
      title: "Stable local recording",
      clientUploadKey,
    };

    const [first, second] = await Promise.all([
      page.request.post("/api/recordings", { data: requestData }),
      page.request.post("/api/recordings", { data: requestData }),
    ]);
    expect([first.status(), second.status()].sort()).toEqual([200, 201]);
    const [firstRecording, secondRecording] = await Promise.all([first.json(), second.json()]);
    expect(firstRecording.id).toBe(secondRecording.id);
    expect(firstRecording.clientUploadKey).toBeNull();
    const ownerRecordings = await page.request.get("/api/recordings").then(response => response.json());
    expect(ownerRecordings.my.filter((recording: { id: number }) => recording.id === firstRecording.id)).toHaveLength(1);

    const media = await page.request.get(`/api/recordings/${firstRecording.id}/media?kind=audio`);
    expect(media.status()).toBe(200);
    expect(await media.body()).toEqual(Buffer.from("stable-audio-for-idempotency"));

    const otherAccount = await browser.newPage();
    await registerAccount(otherAccount, newTestAccount("upload-idempotency-other"));
    const otherResponse = await otherAccount.request.post("/api/recordings", {
      data: {
        ...requestData,
        audioData: Buffer.from("other-account-audio").toString("base64"),
      },
    });
    expect(otherResponse.status()).toBe(201);
    const otherRecording = await otherResponse.json();
    expect(otherRecording.id).not.toBe(firstRecording.id);
    const otherRecordings = await otherAccount.request.get("/api/recordings").then(response => response.json());
    expect(otherRecordings.my).toHaveLength(1);
    await otherAccount.close();
  });

  test("preserves uploaded MP4 bytes and media type in object storage", async ({ page }) => {
    await registerAccount(page, newTestAccount("object-video"));
    const checkout = await page.request.post("/api/stripe/checkout", {
      data: { product: "video_upgrade" },
    });
    expect(checkout.status(), await checkout.text()).toBe(200);
    const { sessionId } = await checkout.json();
    expect((await page.request.patch(`/__checkout/${sessionId}`, {
      data: { payment_status: "paid" },
    })).status()).toBe(200);
    expect((await page.request.get(`/api/stripe/checkout-session/${sessionId}`)).status()).toBe(200);

    const spaceResponse = await page.request.post("/api/spaces", {
      data: { name: "Object Video Space" },
    });
    expect(spaceResponse.status()).toBe(201);
    const space = await spaceResponse.json();

    const payload = Buffer.concat([
      Buffer.alloc(4),
      Buffer.from("ftyp"),
      Buffer.from("isom"),
      Buffer.from("synthetic mp4 media"),
    ]);
    const videoRequest = {
      videoData: payload.toString("base64"),
      videoContentType: "video/mp4",
      title: "Imported MP4",
      spaceId: space.id,
      clientUploadKey: "video_local_backup_imported_mp4",
    };
    const created = await page.request.post("/api/recordings/video", { data: videoRequest });
    expect(created.status(), await created.text()).toBe(201);
    const recording = await created.json();
    const duplicate = await page.request.post("/api/recordings/video", { data: videoRequest });
    expect(duplicate.status()).toBe(200);
    expect((await duplicate.json()).id).toBe(recording.id);
    expect(recording.audioData).toBeNull();
    expect(recording.videoData).toBeNull();
    expect(recording.videoUrl).toBe(`/api/recordings/${recording.id}/media?kind=video`);

    const media = await page.request.get(recording.videoUrl);
    expect(media.status()).toBe(200);
    expect(media.headers()["content-type"]).toContain("video/mp4");
    expect(await media.body()).toEqual(payload);

    const linkResponse = await page.request.post(`/api/recordings/${recording.id}/share-link`);
    expect(linkResponse.status()).toBe(200);
    const { token } = await linkResponse.json();
    const publicMedia = await page.request.get(`/api/shared/recording/${token}/media`);
    expect(publicMedia.status()).toBe(200);
    expect(await publicMedia.body()).toEqual(payload);
    await page.goto(`/shared/recording/${token}`);
    await expect(page.getByTestId("video-shared-recording")).toBeVisible();

    await page.goto(`/spaces/${space.id}`);
    await expect(page.getByTestId(`video-space-recording-${recording.id}`)).toBeVisible();

    const exportJob = await page.request.post("/api/account/export/request");
    expect(exportJob.status()).toBe(202);
    const { token: exportToken } = await exportJob.json();
    await expect.poll(async () => {
      const status = await page.request.get(`/api/account/export/status/${exportToken}`);
      return (await status.json()).status;
    }).toBe("ready");
    const zipResponse = await page.request.get(`/api/account/export/download/${exportToken}`);
    expect(zipResponse.status()).toBe(200);
    const zip = await JSZip.loadAsync(await zipResponse.body());
    const exportedVideo = zip.file(`media/recording-${recording.id}.mp4`);
    expect(exportedVideo).not.toBeNull();
    expect(await exportedVideo!.async("nodebuffer")).toEqual(payload);
  });

  test("opens pending local recordings from the timeline library", async ({ page }) => {
    await registerAccount(page, newTestAccount("pending-library"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/timeline");
    await page.evaluate(async (ownerId) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        transaction.objectStore("recordings").put({
          id: "e2e_pending_library_backup",
          ownerId,
          title: "Library recovery test",
          blob: new Blob(["pending-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });

      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const entryPoint = page.getByTestId("button-pending-uploads");
    await expect(entryPoint).toBeVisible();
    await expect(entryPoint).toContainText("1");
    await entryPoint.click();

        const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByText("Library recovery test", { exact: true })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Retry" })).toBeVisible();
    await expect(dialog.getByRole("button", { name: "Discard Library recovery test" })).toBeVisible();
  });

  for (const transport of [
    { name: "BroadcastChannel", disableBroadcastChannel: false },
    { name: "storage fallback", disableBroadcastChannel: true },
  ]) {
    for (const action of ["retry", "discard"] as const) {
      test(`updates Timeline pending uploads across tabs after ${action} with ${transport.name}`, { tag: "@cross-browser" }, async ({ page }) => {
        if (transport.disableBroadcastChannel) {
          await page.context().addInitScript(() => {
            Object.defineProperty(window, "BroadcastChannel", {
              configurable: true,
              value: undefined,
            });
          });
        }
        await registerAccount(page, newTestAccount(`timeline-${action}-${transport.disableBroadcastChannel ? "storage" : "broadcast"}`));
        await page.goto("/timeline");
        const badge = page.getByTestId("button-pending-uploads");
        await expect(badge).toHaveCount(0);

        const recordingTab = await page.context().newPage();
        let allowRetry = false;
        let uploadAttempts = 0;
        await recordingTab.route("**/api/recordings", async (route) => {
          if (route.request().method() !== "POST") {
            await route.continue();
            return;
          }
          uploadAttempts += 1;
          if (!allowRetry) {
            await route.fulfill({
              status: 503,
              contentType: "application/json",
              body: JSON.stringify({ message: "Temporary upload failure" }),
            });
            return;
          }
          await route.continue();
        });
        await recordingTab.goto("/record");
        const recordingRows = recordingTab.locator('[data-testid^="pending-backup-"]');
        for (let index = 1; index <= 2; index += 1) {
          await recordingTab.getByTestId("input-file-upload").setInputFiles({
            name: `timeline-pending-${index}.webm`,
            mimeType: "audio/webm",
            buffer: Buffer.from(`timeline-pending-audio-${index}`),
          });
          await expect(recordingRows).toHaveCount(index);
          await expect(badge).toHaveText(`Pending uploads (${index})`);
        }

        const rowIds = await recordingRows.evaluateAll(rows =>
          rows.map(row => row.getAttribute("data-testid")!),
        );
        await badge.click();
        const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
        await expect(dialog).toBeVisible();
        await expect(dialog.locator('[data-testid^="pending-backup-"]')).toHaveCount(2);
        for (const rowId of rowIds) {
          await expect(dialog.getByTestId(rowId)).toBeVisible();
        }

        allowRetry = action === "retry";
        for (let index = 0; index < rowIds.length; index += 1) {
          const row = recordingTab.getByTestId(rowIds[index]);
          if (action === "retry") {
            await row.getByRole("button", { name: "Retry", exact: true }).click();
          } else {
            await row.getByRole("button", { name: /Discard/ }).click();
            await recordingTab.getByRole("button", { name: "Discard permanently", exact: true }).click();
          }
          await expect(row).toHaveCount(0);
          if (index === 0) {
            await expect(badge).toHaveText("Pending uploads (1)");
            await expect(dialog).toBeVisible();
            await expect(dialog.getByTestId(rowIds[0])).toHaveCount(0);
            await expect(dialog.getByTestId(rowIds[1])).toBeVisible();
            await expect(dialog.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
          } else {
            await expect(badge).toHaveCount(0);
            await expect(dialog).toHaveCount(0);
          }
        }
        expect(uploadAttempts).toBe(action === "retry" ? 4 : 2);
        const saved = await (await recordingTab.request.get("/api/recordings")).json();
        expect(saved.my).toHaveLength(action === "retry" ? 2 : 0);
      });
    }
  }

  test("warns about low browser storage without blocking audio or video uploads", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("low-backup-storage"));
    await page.addInitScript(() => {
      const estimate = async () => ({ usage: 950, quota: 1000 });
      if (navigator.storage) {
        Object.defineProperty(navigator.storage, "estimate", {
          configurable: true,
          value: estimate,
        });
      } else {
        Object.defineProperty(navigator, "storage", {
          configurable: true,
          value: { estimate },
        });
      }
    });
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    let uploadAttempts = 0;
    await page.route("**/api/recordings**", async route => {
      const request = route.request();
      const pathname = new URL(request.url()).pathname;
      if (request.method() === "POST" && ["/api/recordings", "/api/recordings/video"].includes(pathname)) {
        uploadAttempts += 1;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await expect(page.getByTestId("local-backup-storage-warning")).toBeVisible();
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "low-space-audio.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("low-space-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const audioFailureToast = page.getByLabel("Notifications (F8)");
    await expect(audioFailureToast.getByText(/The upload didn't complete, but your original is saved in this browser/)).toBeVisible();
    await audioFailureToast.getByRole("button", { name: "Open Timeline" }).click();
    await expect(page).toHaveURL(/\/timeline$/);
    await page.getByTestId("button-pending-uploads").click();
    const recoveryDialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    await expect(recoveryDialog.getByText("low-space-audio.webm", { exact: true })).toBeVisible();
    await page.goto("/record");
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);

    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: "low-space-video.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("low-space-video"),
    });
    await expect(page.getByText("Error uploading video", { exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Notifications (F8)").getByText(/The upload didn't complete, but your original is saved in this browser/),
    ).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(2);
    expect(uploadAttempts).toBe(2);
  });

  test("warns and avoids claiming local recovery when a backup write fails", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("backup-write-failure"));
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      const failBackupWrites = function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
        if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
          throw new DOMException("Storage quota exceeded", "QuotaExceededError");
        }
        return key === undefined
          ? originalPut.call(this, value)
          : originalPut.call(this, value, key);
      };
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: failBackupWrites,
      });
    });
    let releaseUpload: () => void = () => {};
    const uploadGate = new Promise<void>(resolve => {
      releaseUpload = resolve;
    });
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        await uploadGate;
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    const uploadRequest = page.waitForRequest(request =>
      request.url().endsWith("/api/recordings") && request.method() === "POST"
    );
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "unsaved-local-copy.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("no-local-backup"),
    });
    await uploadRequest;
    await expect(page.getByLabel("Notifications (F8)").getByText("Local backup unavailable", { exact: true }).first()).toBeVisible();
    releaseUpload();
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(
      page.getByLabel("Notifications (F8)").getByText(/The upload didn't complete and no browser copy was saved/),
    ).toBeVisible();
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
  });

  test("keeps a captured camera video available in Timeline when its upload fails", { tag: "@cross-browser" }, async ({ page, browserName }) => {
    test.skip(
      browserName === "webkit" && process.platform === "linux",
      "Playwright Linux WebKit omits window.MediaRecorder; live capture is covered in Chromium, Firefox, and real Safari",
    );
    await page.setViewportSize({ width: 375, height: 812 });
    await prepareVideoRecordingInput(page);
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    const uploadPayloads: { backupId: string; bytes: Buffer }[] = [];
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() === "POST") {
        const payload = route.request().postDataJSON();
        uploadPayloads.push({
          backupId: payload.clientUploadKey,
          bytes: Buffer.from(payload.videoData, "base64"),
        });
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await registerAccount(page, newTestAccount("camera-local-upload-failure"));
    const recordingTitle = "Captured camera video";
    await page.goto(`/record?prompt=${encodeURIComponent(recordingTitle)}`);
    await page.getByTestId("tab-video").click();
    await page.getByTestId("button-record-video").click();
    await expect(page.getByTestId("text-video-timer")).not.toHaveText("00:00");
    await page.getByTestId("button-record-video").click();
    await expect(page.getByText("Error saving video", { exact: true })).toBeVisible();

    const uploadNotice = page.getByLabel("Notifications (F8)");
    const recoveryExplanation = uploadNotice.getByText(
      /The upload didn't complete, but your original is saved in this browser/,
    );
    await expect(recoveryExplanation).toBeVisible();
    const explanationLayout = await recoveryExplanation.evaluate((element) => {
      const rect = element.getBoundingClientRect();
      const style = window.getComputedStyle(element);
      return {
        left: rect.left,
        right: rect.right,
        height: rect.height,
        scrollHeight: element.scrollHeight,
        lineHeight: Number.parseFloat(style.lineHeight),
      };
    });
    expect(explanationLayout.left).toBeGreaterThanOrEqual(0);
    expect(explanationLayout.right).toBeLessThanOrEqual(375);
    expect(explanationLayout.height).toBeGreaterThan(explanationLayout.lineHeight);
    expect(explanationLayout.scrollHeight).toBeLessThanOrEqual(explanationLayout.height + 1);
    const openTimelineButton = uploadNotice.getByRole("button", { name: "Open Timeline" });
    await expect(openTimelineButton).toBeVisible();
    const actionBounds = await openTimelineButton.boundingBox();
    expect(actionBounds).not.toBeNull();
    expect(actionBounds!.x).toBeGreaterThanOrEqual(0);
    expect(actionBounds!.x + actionBounds!.width).toBeLessThanOrEqual(375);
    expect(uploadPayloads).toHaveLength(1);
    expect(uploadPayloads[0].backupId).toBeTruthy();
    expect(uploadPayloads[0].bytes.length, "The browser's real MediaRecorder must capture video").toBeGreaterThan(0);

    const savedBackup = await page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const backup = await new Promise<{
        id: string;
        title: string;
        type: string;
        synced: boolean;
        bytes: number[];
      }>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = async () => {
          if (!request.result) {
            db.close();
            reject(new Error("The captured video was not saved to IndexedDB"));
            return;
          }
          resolve({
            id: request.result.id,
            title: request.result.title,
            type: request.result.type,
            synced: request.result.synced,
            bytes: Array.from(new Uint8Array(await request.result.blob.arrayBuffer())),
          });
          db.close();
        };
        request.onerror = () => {
          db.close();
          reject(request.error);
        };
      });
      return backup;
    }, uploadPayloads[0].backupId);
    expect(savedBackup).toMatchObject({
      id: uploadPayloads[0].backupId,
      title: recordingTitle,
      type: "video",
      synced: false,
    });
    expect(Buffer.from(savedBackup.bytes)).toEqual(uploadPayloads[0].bytes);

    await openTimelineButton.click();
    await expect(page).toHaveURL(/\/timeline$/);
    const pendingUploadsButton = page.getByTestId("button-pending-uploads");
    await expect(pendingUploadsButton).toBeVisible();
    const pendingUploadsBounds = await pendingUploadsButton.boundingBox();
    expect(pendingUploadsBounds).not.toBeNull();
    expect(pendingUploadsBounds!.x).toBeGreaterThanOrEqual(0);
    expect(pendingUploadsBounds!.x + pendingUploadsBounds!.width).toBeLessThanOrEqual(375);
    await pendingUploadsButton.click();
    const recoveryDialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    const backupRow = recoveryDialog.getByTestId(`pending-backup-${uploadPayloads[0].backupId}`);
    await expect(backupRow).toBeVisible();
    await expect(backupRow.getByText(recordingTitle, { exact: true })).toBeVisible();
    const retryButton = backupRow.getByTestId(`button-retry-${uploadPayloads[0].backupId}`);
    await expect(retryButton).toBeEnabled();

    await retryButton.click();
    await expect.poll(() => uploadPayloads.length).toBe(2);
    expect(uploadPayloads[1].bytes).toEqual(uploadPayloads[0].bytes);
    await expect(backupRow).toBeVisible();
    await expect(retryButton).toBeEnabled();
  });

  test("downloads original microphone and camera media when backup and upload fail", { tag: "@cross-browser" }, async ({ page, browserName }) => {
    test.skip(
      browserName === "webkit" && process.platform === "linux",
      "Playwright Linux WebKit omits window.MediaRecorder; live capture is covered in Chromium, Firefox, and real Safari",
    );
    await prepareRecordingInput(page, browserName);
    await prepareVideoRecordingInput(page);
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            throw new DOMException("Storage quota exceeded", "QuotaExceededError");
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    let uploadAttempts = 0;
    const uploadPayloads: Buffer[] = [];
    await page.route("**/api/recordings**", async route => {
      const request = route.request();
      if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/recordings")) {
        uploadAttempts += 1;
        const payload = request.postDataJSON();
        uploadPayloads.push(Buffer.from(payload.audioData ?? payload.videoData, "base64"));
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await registerAccount(page, newTestAccount("memory-download-failure"));
    const recordingTitle = "My garden story";
    await page.goto(`/record?prompt=${encodeURIComponent(recordingTitle)}`);
    const assertDownloadMatchesOriginal = async (
      cardIndex: number,
      expectedBytes: Buffer,
      expectedLabel = recordingTitle,
    ) => {
      const card = page.getByTestId(`memory-only-original-${cardIndex}`);
      await expect(card.getByTestId("text-memory-only-original-name")).toHaveText(expectedLabel);
      const downloadButton = card.getByRole("button", { name: `Download ${expectedLabel}` });
      await expect(downloadButton).toBeVisible();
      const downloadPromise = page.waitForEvent("download");
      await downloadButton.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(`${recordingTitle}.webm`);
      const downloadedBytes = await readFile((await download.path())!);
      expect(downloadedBytes).toEqual(expectedBytes);
      expect(downloadedBytes.length).toBeGreaterThan(0);
    };

    await page.getByTestId("button-record").click();
    await expect(page.getByTestId("text-timer")).not.toHaveText("00:00");
    await page.getByTestId("button-record").click();
    await expect(page.getByText("Error saving recording", { exact: true })).toBeVisible();
    await assertDownloadMatchesOriginal(0, uploadPayloads[0]);

    await page.getByTestId("tab-video").click();
    await page.getByTestId("button-record-video").click();
    await expect(page.getByTestId("text-video-timer")).not.toHaveText("00:00");
    await page.getByTestId("button-record-video").click();
    await expect(page.getByText("Error saving video", { exact: true })).toBeVisible();
    await assertDownloadMatchesOriginal(1, uploadPayloads[1], `${recordingTitle} (copy 2)`);

    expect(uploadAttempts).toBe(2);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
  });

  test("downloads imported audio and video from memory when backup and upload fail", { tag: "@cross-browser" }, async ({ page }) => {
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      Object.defineProperty(window, "__failedLocalBackupWrites", { value: 0, writable: true });
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            (window as any).__failedLocalBackupWrites += 1;
            throw new DOMException("Storage quota exceeded", "QuotaExceededError");
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });

    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });

    let uploadAttempts = 0;
    const uploadPayloads: Buffer[] = [];
    await page.route("**/api/recordings**", async route => {
      const request = route.request();
      if (request.method() === "POST" && new URL(request.url()).pathname.startsWith("/api/recordings")) {
        uploadAttempts += 1;
        const payload = request.postDataJSON();
        uploadPayloads.push(Buffer.from(payload.audioData ?? payload.videoData, "base64"));
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await registerAccount(page, newTestAccount("memory-import-download"));
    await page.goto("/record");

    const expectNoIndexedDbBackups = async () => {
      const count = await page.evaluate(() => new Promise<number>((resolve, reject) => {
        const openRequest = indexedDB.open("hearmeout_backup", 1);
        openRequest.onerror = () => reject(openRequest.error);
        openRequest.onsuccess = () => {
          const db = openRequest.result;
          const countRequest = db.transaction("recordings", "readonly").objectStore("recordings").count();
          countRequest.onsuccess = () => {
            db.close();
            resolve(countRequest.result);
          };
          countRequest.onerror = () => {
            db.close();
            reject(countRequest.error);
          };
        };
      }));
      expect(count).toBe(0);
    };

    const assertMemoryDownload = async (
      recoveryIndex: number,
      expectedName: string,
      expectedBytes: Buffer,
      uploadIndex: number,
    ) => {
      expect(uploadPayloads[uploadIndex]).toEqual(expectedBytes);

      const downloadButton = page.getByTestId("button-download-original").nth(recoveryIndex);
      await expect(downloadButton).toBeVisible();
      const downloadPromise = page.waitForEvent("download");
      await downloadButton.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(expectedName);
      expect(await readFile((await download.path())!)).toEqual(expectedBytes);
    };

    const audioBytes = Buffer.from("original-imported-audio");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "imported:voice?.webm",
      mimeType: "audio/webm",
      buffer: audioBytes,
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

    const videoBytes = Buffer.from("original-imported-video");
    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: "imported:clip?.mp4",
      mimeType: "video/mp4",
      buffer: videoBytes,
    });
    await expect(page.getByText("Error uploading video", { exact: true })).toBeVisible();
    expect(await page.evaluate(() => (window as any).__failedLocalBackupWrites)).toBe(2);
    await expect(page.getByText("This original is only available on this page.", { exact: true })).toHaveCount(2);
    await expect(page.getByTestId("button-download-original")).toHaveCount(2);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    await expectNoIndexedDbBackups();

    await assertMemoryDownload(0, "imported_voice_.webm", audioBytes, 0);
    await assertMemoryDownload(0, "imported_voice_.webm", audioBytes, 0);
    await assertMemoryDownload(1, "imported_clip_.mp4", videoBytes, 1);
    await assertMemoryDownload(1, "imported_clip_.mp4", videoBytes, 1);
    expect(uploadAttempts).toBe(2);
  });

  test("downloads an imported audio original when IndexedDB cannot open", { tag: "@cross-browser" }, async ({ page }) => {
    await page.addInitScript(() => {
      const originalOpen = IDBFactory.prototype.open;
      const probe = window as Window & { __failedLocalBackupOpenAttempts?: number };
      probe.__failedLocalBackupOpenAttempts = 0;
      Object.defineProperty(IDBFactory.prototype, "open", {
        configurable: true,
        value: function(this: IDBFactory, name: string, version?: number) {
          if (name === "hearmeout_backup") {
            probe.__failedLocalBackupOpenAttempts = (probe.__failedLocalBackupOpenAttempts ?? 0) + 1;
            throw new DOMException("Simulated IndexedDB open failure", "InvalidStateError");
          }
          return version === undefined
            ? originalOpen.call(this, name)
            : originalOpen.call(this, name, version);
        },
      });
    });

    const originalBytes = Buffer.from("original-audio-when-indexeddb-open-fails");
    let uploadAttempts = 0;
    let uploadedBytes: Buffer | undefined;
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        uploadAttempts++;
        const payload = route.request().postDataJSON();
        uploadedBytes = Buffer.from(payload.audioData, "base64");
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await registerAccount(page, newTestAccount("memory-import-open-failure"));
    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "imported-audio-original.webm",
      mimeType: "audio/webm",
      buffer: originalBytes,
    });

    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    expect(await page.evaluate(() =>
      (window as Window & { __failedLocalBackupOpenAttempts?: number }).__failedLocalBackupOpenAttempts ?? 0
    )).toBeGreaterThan(0);
    expect(uploadAttempts).toBe(1);
    expect(uploadedBytes).toEqual(originalBytes);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-original").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("imported-audio-original.webm");
    expect(await readFile((await download.path())!)).toEqual(originalBytes);
  });

  test("downloads an imported video original when IndexedDB cannot open", { tag: "@cross-browser" }, async ({ page }) => {
    await page.addInitScript(() => {
      const originalOpen = IDBFactory.prototype.open;
      const probe = window as Window & { __failedLocalBackupOpenAttempts?: number };
      probe.__failedLocalBackupOpenAttempts = 0;
      Object.defineProperty(IDBFactory.prototype, "open", {
        configurable: true,
        value: function(this: IDBFactory, name: string, version?: number) {
          if (name === "hearmeout_backup") {
            probe.__failedLocalBackupOpenAttempts = (probe.__failedLocalBackupOpenAttempts ?? 0) + 1;
            throw new DOMException("Simulated IndexedDB open failure", "InvalidStateError");
          }
          return version === undefined
            ? originalOpen.call(this, name)
            : originalOpen.call(this, name, version);
        },
      });
    });

    const originalBytes = Buffer.from("original-video-when-indexeddb-open-fails");
    let uploadAttempts = 0;
    let uploadedBytes: Buffer | undefined;
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() === "POST") {
        uploadAttempts++;
        const payload = route.request().postDataJSON();
        uploadedBytes = Buffer.from(payload.videoData, "base64");
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await registerAccount(page, newTestAccount("memory-video-import-open-failure"));
    await page.goto("/record");
    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: "imported-video-original.mp4",
      mimeType: "video/mp4",
      buffer: originalBytes,
    });

    await expect(page.getByText("Error uploading video", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    expect(await page.evaluate(() =>
      (window as Window & { __failedLocalBackupOpenAttempts?: number }).__failedLocalBackupOpenAttempts ?? 0
    )).toBeGreaterThan(0);
    expect(uploadAttempts).toBe(1);
    expect(uploadedBytes).toEqual(originalBytes);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-original").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("imported-video-original.mp4");
    expect(await readFile((await download.path())!)).toEqual(originalBytes);
  });

  test("keeps an earlier memory-only original after a later upload succeeds", async ({ page }) => {
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      const probe = window as Window & {
        __failedLocalBackupWrites?: number;
        __localBackupPutAttempts?: number;
      };
      probe.__failedLocalBackupWrites = 0;
      probe.__localBackupPutAttempts = 0;
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            probe.__localBackupPutAttempts = (probe.__localBackupPutAttempts ?? 0) + 1;
            if (probe.__failedLocalBackupWrites === 0) {
              probe.__failedLocalBackupWrites = 1;
              throw new DOMException("Storage quota exceeded", "QuotaExceededError");
            }
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });

    const failedOriginalBytes = Buffer.from("keep-this-earlier-memory-only-original");
    const laterUploadBytes = Buffer.from("later-upload-that-succeeds");
    const uploadPayloads: Buffer[] = [];
    let uploadAttempts = 0;
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts++;
      const payload = route.request().postDataJSON();
      uploadPayloads.push(Buffer.from(payload.audioData, "base64"));
      if (uploadAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 501 }),
      });
    });

    await registerAccount(page, newTestAccount("memory-original-later-upload"));
    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "imported:voice?.webm",
      mimeType: "audio/webm",
      buffer: failedOriginalBytes,
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await expect(page.getByTestId("button-download-original")).toHaveCount(1);

    await page.getByTestId("input-file-upload").setInputFiles({
      name: "later-success.webm",
      mimeType: "audio/webm",
      buffer: laterUploadBytes,
    });
    await expect(page.getByText("File uploaded!", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await page.waitForTimeout(1800);

    await expect(page).toHaveURL(/\/record(?:\?.*)?$/);
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__failedLocalBackupWrites)).toBe(1);
    expect(await page.evaluate(() => (window as any).__localBackupPutAttempts)).toBeGreaterThan(1);
    expect(uploadAttempts).toBe(2);
    expect(uploadPayloads).toEqual([failedOriginalBytes, laterUploadBytes]);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-original").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("imported_voice_.webm");
    expect(await readFile((await download.path())!)).toEqual(failedOriginalBytes);
  });

  test("keeps a failed audio original after a later video upload succeeds", async ({ page }) => {
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      const probe = window as Window & {
        __failedLocalBackupWrites?: number;
        __localBackupPutAttempts?: number;
      };
      probe.__failedLocalBackupWrites = 0;
      probe.__localBackupPutAttempts = 0;
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            probe.__localBackupPutAttempts = (probe.__localBackupPutAttempts ?? 0) + 1;
            if (probe.__failedLocalBackupWrites === 0) {
              probe.__failedLocalBackupWrites = 1;
              throw new DOMException("Storage quota exceeded", "QuotaExceededError");
            }
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });

    const failedOriginalBytes = Buffer.from("keep-this-earlier-memory-only-audio");
    const laterVideoBytes = Buffer.from("later-video-upload-that-succeeds");
    let audioUploadAttempts = 0;
    let videoUploadAttempts = 0;
    let uploadedAudioBytes: Buffer | undefined;
    let uploadedVideoBytes: Buffer | undefined;
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      const user = await response.json();
      await route.fulfill({
        response,
        json: {
          ...user,
          canRecord: true,
          hasVideoAccess: true,
          subscription: { ...user.subscription, hasVideoAccess: true },
        },
      });
    });
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      audioUploadAttempts++;
      const payload = route.request().postDataJSON();
      uploadedAudioBytes = Buffer.from(payload.audioData, "base64");
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary audio upload failure" }),
      });
    });
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      videoUploadAttempts++;
      const payload = route.request().postDataJSON();
      uploadedVideoBytes = Buffer.from(payload.videoData, "base64");
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 502 }),
      });
    });

    await registerAccount(page, newTestAccount("memory-audio-later-video"));
    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "imported:voice?.webm",
      mimeType: "audio/webm",
      buffer: failedOriginalBytes,
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await expect(page.getByTestId("button-download-original")).toHaveCount(1);

    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: "later-video.mp4",
      mimeType: "video/mp4",
      buffer: laterVideoBytes,
    });
    await expect(page.getByText("Video uploaded!", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await page.waitForTimeout(1800);

    await expect(page).toHaveURL(/\/record(?:\?.*)?$/);
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__failedLocalBackupWrites)).toBe(1);
    expect(await page.evaluate(() => (window as any).__localBackupPutAttempts)).toBeGreaterThan(1);
    expect(audioUploadAttempts).toBe(1);
    expect(videoUploadAttempts).toBe(1);
    expect(uploadedAudioBytes).toEqual(failedOriginalBytes);
    expect(uploadedVideoBytes).toEqual(laterVideoBytes);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-original").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("imported_voice_.webm");
    expect(await readFile((await download.path())!)).toEqual(failedOriginalBytes);
  });

  test("keeps a failed original after a microphone recording succeeds", async ({ page, browserName }) => {
    await prepareRecordingInput(page, browserName);
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      const probe = window as Window & {
        __failedLocalBackupWrites?: number;
        __localBackupPutAttempts?: number;
      };
      probe.__failedLocalBackupWrites = 0;
      probe.__localBackupPutAttempts = 0;
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            probe.__localBackupPutAttempts = (probe.__localBackupPutAttempts ?? 0) + 1;
            if (probe.__failedLocalBackupWrites === 0) {
              probe.__failedLocalBackupWrites = 1;
              throw new DOMException("Storage quota exceeded", "QuotaExceededError");
            }
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });

    const failedOriginalBytes = Buffer.from("keep-this-original-after-microphone-success");
    const uploadPayloads: Buffer[] = [];
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      const payload = route.request().postDataJSON();
      uploadPayloads.push(Buffer.from(payload.audioData, "base64"));
      if (uploadPayloads.length === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary import upload failure" }),
        });
        return;
      }
      await route.fulfill({
        status: 201,
        contentType: "application/json",
        body: JSON.stringify({ id: 503 }),
      });
    });

    await registerAccount(page, newTestAccount("memory-original-microphone"));
    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "imported:voice?.webm",
      mimeType: "audio/webm",
      buffer: failedOriginalBytes,
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await expect(page.getByTestId("button-download-original")).toHaveCount(1);

    await page.getByTestId("button-record").click();
    await expect(page.getByTestId("text-timer")).not.toHaveText("00:00");
    const microphoneUpload = page.waitForResponse(response =>
      response.url().endsWith("/api/recordings") && response.request().method() === "POST",
    );
    await page.getByTestId("button-record").click();
    expect((await microphoneUpload).status()).toBe(201);
    await expect(page.getByText("Recording saved!", { exact: true })).toBeVisible();
    await expect(page.getByText("This original is only available on this page.", { exact: true }))
      .toBeVisible();
    await page.waitForTimeout(1800);

    await expect(page).toHaveURL(/\/record(?:\?.*)?$/);
    await expect(page.getByTestId("button-download-original")).toBeVisible();
    expect(await page.evaluate(() => (window as any).__failedLocalBackupWrites)).toBe(1);
    expect(await page.evaluate(() => (window as any).__localBackupPutAttempts)).toBeGreaterThan(1);
    expect(uploadPayloads).toHaveLength(2);
    expect(uploadPayloads[0]).toEqual(failedOriginalBytes);
    expect(uploadPayloads[1].length).toBeGreaterThan(0);

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-original").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("imported_voice_.webm");
    expect(await readFile((await download.path())!)).toEqual(failedOriginalBytes);
  });

  test("labels multiple memory-only originals and downloads each matching file", async ({ page }) => {
    await page.addInitScript(() => {
      const originalPut = IDBObjectStore.prototype.put;
      Object.defineProperty(window, "__failedLocalBackupWrites", { value: 0, writable: true });
      Object.defineProperty(IDBObjectStore.prototype, "put", {
        configurable: true,
        value: function(this: IDBObjectStore, value: any, key?: IDBValidKey) {
          if (this.transaction.db.name === "hearmeout_backup" && this.name === "recordings") {
            (window as any).__failedLocalBackupWrites += 1;
            throw new DOMException("Storage quota exceeded", "QuotaExceededError");
          }
          return key === undefined
            ? originalPut.call(this, value)
            : originalPut.call(this, value, key);
        },
      });
    });

    const originals = [
      {
        name: "same:morning?.webm",
        displayName: "same:morning?.webm (copy 1)",
        downloadName: "same_morning_.webm",
        bytes: Buffer.from("first-memory-only-original"),
      },
      {
        name: "<b>family-trip</b>.webm",
        displayName: "<b>family-trip</b>.webm",
        downloadName: "_b_family-trip__b_.webm",
        bytes: Buffer.from("second-memory-only-original"),
      },
      {
        name: "same:morning?.webm",
        displayName: "same:morning?.webm (copy 2)",
        downloadName: "same_morning_.webm",
        bytes: Buffer.from("third-memory-only-original"),
      },
    ];
    const uploadedBytes: Buffer[] = [];
    let uploadAttempts = 0;
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts++;
      uploadedBytes.push(Buffer.from(route.request().postDataJSON().audioData, "base64"));
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary upload failure" }),
      });
    });

    await registerAccount(page, newTestAccount("memory-original-labels"));
    await page.goto("/record");
    for (const [index, original] of originals.entries()) {
      await page.getByTestId("input-file-upload").setInputFiles({
        name: original.name,
        mimeType: "audio/webm",
        buffer: original.bytes,
      });
      await expect(page.getByText("Error uploading file", { exact: true }).last()).toBeVisible();
      const card = page.getByTestId(`memory-only-original-${index}`);
      await expect(card.getByText("This original is only available on this page.", { exact: true }))
        .toBeVisible();
    }

    for (const [index, original] of originals.entries()) {
      await expect(
        page.getByTestId(`memory-only-original-${index}`).getByTestId("text-memory-only-original-name"),
      ).toHaveText(original.displayName);
    }

    const htmlLikeCard = page.getByTestId("memory-only-original-1");
    await expect(htmlLikeCard.locator("b")).toHaveCount(0);
    await expect(page.getByTestId("button-download-original")).toHaveCount(3);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    expect(uploadAttempts).toBe(3);
    expect(uploadedBytes).toEqual(originals.map(original => original.bytes));
    expect(await page.evaluate(() => (window as any).__failedLocalBackupWrites)).toBe(3);

    for (const index of [2, 1, 0]) {
      const original = originals[index];
      const card = page.getByTestId(`memory-only-original-${index}`);
      const downloadButton = card.getByTestId("button-download-original");
      await expect(downloadButton).toHaveAttribute("aria-label", `Download ${original.displayName}`);
      const downloadPromise = page.waitForEvent("download");
      await downloadButton.click();
      const download = await downloadPromise;
      expect(download.suggestedFilename()).toBe(original.downloadName);
      expect(await readFile((await download.path())!)).toEqual(original.bytes);
    }
  });

  test("continues with local backup when the browser cannot estimate storage", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("unknown-backup-storage"));
    await page.addInitScript(() => {
      const estimate = async () => {
        throw new Error("Storage estimate is unavailable");
      };
      if (navigator.storage) {
        Object.defineProperty(navigator.storage, "estimate", {
          configurable: true,
          value: estimate,
        });
      } else {
        Object.defineProperty(navigator, "storage", {
          configurable: true,
          value: { estimate },
        });
      }
    });
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await expect(page.getByTestId("local-backup-storage-warning")).toHaveCount(0);
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "unknown-storage-audio.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("estimate-unknown"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
    await expect(
      page.getByLabel("Notifications (F8)").getByText(/The upload didn't complete, but your original is saved in this browser/),
    ).toBeVisible();
  });

  test("continues with local backup when storage estimate is unavailable", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("missing-storage-estimate"));
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "storage", {
        configurable: true,
        value: {},
      });
    });
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await expect(page.getByTestId("local-backup-storage-warning")).toHaveCount(0);
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "missing-estimate-audio.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("missing-estimate-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
    await expect(
      page.getByLabel("Notifications (F8)").getByText(/The upload didn't complete, but your original is saved in this browser/),
    ).toBeVisible();
  });

  const malformedStorageEstimateCases = [
    { label: "missing estimate fields", key: "missing-fields" },
    { label: "missing usage", key: "missing-usage" },
    { label: "missing quota", key: "missing-quota" },
    { label: "undefined estimate", key: "undefined-estimate" },
    { label: "non-finite usage", key: "non-finite-usage" },
    { label: "non-finite quota", key: "non-finite-quota" },
    { label: "negative usage", key: "negative-usage" },
    { label: "zero quota", key: "zero-quota" },
  ] as const;

  for (const estimateCase of malformedStorageEstimateCases) {
    test(`clears stale storage warnings for ${estimateCase.label}`, { tag: "@cross-browser" }, async ({ page }) => {
      await registerAccount(page, newTestAccount(`invalid-storage-${estimateCase.key}`));
      await page.addInitScript(() => {
        (window as any).__storageEstimateCase = "low";
        const estimate = async () => {
          const estimateCase = (window as any).__storageEstimateCase;
          if (estimateCase === "low") return { usage: 950, quota: 1000 };
          switch (estimateCase) {
            case "missing-fields":
              return {};
            case "missing-usage":
              return { quota: 1000 };
            case "missing-quota":
              return { usage: 0 };
            case "undefined-estimate":
              return undefined;
            case "non-finite-usage":
              return { usage: Number.NaN, quota: 1000 };
            case "non-finite-quota":
              return { usage: 0, quota: Number.POSITIVE_INFINITY };
            case "negative-usage":
              return { usage: -1, quota: 1000 };
            case "zero-quota":
              return { usage: 0, quota: 0 };
            default:
              throw new Error(`Unexpected storage estimate case: ${estimateCase}`);
          }
        };
        if (navigator.storage) {
          Object.defineProperty(navigator.storage, "estimate", {
            configurable: true,
            value: estimate,
          });
        } else {
          Object.defineProperty(navigator, "storage", {
            configurable: true,
            value: { estimate },
          });
        }
      });

      let uploadAttempts = 0;
      await page.route("**/api/recordings", async route => {
        if (route.request().method() === "POST") {
          uploadAttempts += 1;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "Temporary upload failure" }),
          });
          return;
        }
        await route.continue();
      });

      await page.goto("/record");
      await expect(page.getByTestId("local-backup-storage-warning")).toBeVisible();
      await page.evaluate(estimateCase => {
        (window as any).__storageEstimateCase = estimateCase;
      }, estimateCase.key);
      await page.getByTestId("input-file-upload").setInputFiles({
        name: `invalid-estimate-${estimateCase.key}.webm`,
        mimeType: "audio/webm",
        buffer: Buffer.from(`invalid-estimate-${estimateCase.key}`),
      });

      await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
      await expect(page.getByTestId("local-backup-storage-warning")).toHaveCount(0);
      await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
      await expect(
        page.getByLabel("Notifications (F8)").getByText(/The upload didn't complete, but your original is saved in this browser/),
      ).toBeVisible();
      expect(uploadAttempts).toBe(1);
    });
  }

  test("downloads pending audio and video when media types are present or omitted", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("pending-download"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/record");
    await page.evaluate(async ({ ownerId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onupgradeneeded = () => {
          const upgraded = request.result;
          if (!upgraded.objectStoreNames.contains("recordings")) {
            const store = upgraded.createObjectStore("recordings", { keyPath: "id" });
            store.createIndex("serverId", "serverId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
            store.createIndex("type", "type", { unique: false });
            store.createIndex("synced", "synced", { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const store = transaction.objectStore("recordings");
        store.put({
          id: "e2e_pending_audio_download",
          ownerId,
          title: "Family: memory?.webm",
          blob: new Blob(["pending-audio-bytes"], { type: "audio/webm;codecs=opus" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_video_download",
          ownerId,
          title: "Walking clip.mp4",
          blob: new Blob(["pending-video-bytes"], { type: "video/mp4" }),
          type: "video",
          createdAt: new Date(),
          synced: false,
        });
        const untypedAudio = new Blob(["RIFF0000WAVEaudio-no-type"]);
        const untypedVideo = new Blob(["0000ftypisomvideo-no-type"]);
        const unknownAudio = new Blob(["unknown-audio-container"], { type: "application/x-legacy-media" });
        const unknownVideo = new Blob(["unknown-video-container"]);
        const conflictingTitleAudio = new Blob(["RIFF0000WAVEconflicting-title"]);
        const matchingTitleAudio = new Blob(["RIFF0000WAVEmatching-title"]);
        const unknownAudioWithTitle = new Blob(["unknown-audio-with-title"]);
        if (
          untypedAudio.type ||
          untypedVideo.type ||
          unknownAudio.type !== "application/x-legacy-media" ||
          unknownVideo.type ||
          conflictingTitleAudio.type ||
          matchingTitleAudio.type ||
          unknownAudioWithTitle.type
        ) {
          throw new Error("Expected empty media types for signature downloads");
        }
        store.put({
          id: "e2e_pending_audio_no_type",
          ownerId,
          title: "Legacy audio capture",
          blob: untypedAudio,
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_video_no_type",
          ownerId,
          title: "Legacy video capture",
          blob: untypedVideo,
          type: "video",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_audio_unknown_signature",
          ownerId,
          title: "Unknown audio capture",
          blob: unknownAudio,
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_video_unknown_signature",
          ownerId,
          title: "Unknown video capture",
          blob: unknownVideo,
          type: "video",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_audio_conflicting_title",
          ownerId,
          title: "Legacy audio with wrong extension.mp3",
          blob: conflictingTitleAudio,
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_audio_matching_title",
          ownerId,
          title: "Legacy audio with matching extension.wav",
          blob: matchingTitleAudio,
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_pending_audio_unknown_with_title",
          ownerId,
          title: "Unknown audio capture.mp3",
          blob: unknownAudioWithTitle,
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, { ownerId });

    const audioRow = page.getByTestId("pending-backup-e2e_pending_audio_download");
    const audioDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_download").click();
    const audioDownload = await audioDownloadPromise;
    expect(audioDownload.suggestedFilename()).toBe("Family_ memory_.webm");
    expect(await readFile((await audioDownload.path())!)).toEqual(Buffer.from("pending-audio-bytes"));

    const videoRow = page.getByTestId("pending-backup-e2e_pending_video_download");
    const videoDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_video_download").click();
    const videoDownload = await videoDownloadPromise;
    expect(videoDownload.suggestedFilename()).toBe("Walking clip.mp4");
    expect(await readFile((await videoDownload.path())!)).toEqual(Buffer.from("pending-video-bytes"));

    const untypedAudioRow = page.getByTestId("pending-backup-e2e_pending_audio_no_type");
    const untypedAudioDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_no_type").click();
    const untypedAudioDownload = await untypedAudioDownloadPromise;
    expect(untypedAudioDownload.suggestedFilename()).toBe("Legacy audio capture.wav");
    expect(await readFile((await untypedAudioDownload.path())!)).toEqual(Buffer.from("RIFF0000WAVEaudio-no-type"));

    const untypedVideoRow = page.getByTestId("pending-backup-e2e_pending_video_no_type");
    const untypedVideoDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_video_no_type").click();
    const untypedVideoDownload = await untypedVideoDownloadPromise;
    expect(untypedVideoDownload.suggestedFilename()).toBe("Legacy video capture.mp4");
    expect(await readFile((await untypedVideoDownload.path())!)).toEqual(Buffer.from("0000ftypisomvideo-no-type"));

    const unknownAudioRow = page.getByTestId("pending-backup-e2e_pending_audio_unknown_signature");
    const unknownAudioDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_unknown_signature").click();
    const unknownAudioDownload = await unknownAudioDownloadPromise;
    expect(unknownAudioDownload.suggestedFilename()).toBe("Unknown audio capture.audio");
    expect(await readFile((await unknownAudioDownload.path())!)).toEqual(Buffer.from("unknown-audio-container"));

    const unknownVideoRow = page.getByTestId("pending-backup-e2e_pending_video_unknown_signature");
    const unknownVideoDownloadPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_video_unknown_signature").click();
    const unknownVideoDownload = await unknownVideoDownloadPromise;
    expect(unknownVideoDownload.suggestedFilename()).toBe("Unknown video capture.video");
    expect(await readFile((await unknownVideoDownload.path())!)).toEqual(Buffer.from("unknown-video-container"));

    const conflictingTitleAudioRow = page.getByTestId("pending-backup-e2e_pending_audio_conflicting_title");
    const conflictingTitleAudioPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_conflicting_title").click();
    const conflictingTitleAudio = await conflictingTitleAudioPromise;
    expect(conflictingTitleAudio.suggestedFilename()).toBe("Legacy audio with wrong extension.wav");
    expect(await readFile((await conflictingTitleAudio.path())!)).toEqual(Buffer.from("RIFF0000WAVEconflicting-title"));

    const matchingTitleAudioRow = page.getByTestId("pending-backup-e2e_pending_audio_matching_title");
    const matchingTitleAudioPromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_matching_title").click();
    const matchingTitleAudio = await matchingTitleAudioPromise;
    expect(matchingTitleAudio.suggestedFilename()).toBe("Legacy audio with matching extension.wav");
    expect(await readFile((await matchingTitleAudio.path())!)).toEqual(Buffer.from("RIFF0000WAVEmatching-title"));

    const unknownAudioWithTitleRow = page.getByTestId("pending-backup-e2e_pending_audio_unknown_with_title");
    const unknownAudioWithTitlePromise = page.waitForEvent("download");
    await page.getByTestId("button-download-e2e_pending_audio_unknown_with_title").click();
    const unknownAudioWithTitle = await unknownAudioWithTitlePromise;
    expect(unknownAudioWithTitle.suggestedFilename()).toBe("Unknown audio capture.mp3");
    expect(await readFile((await unknownAudioWithTitle.path())!)).toEqual(Buffer.from("unknown-audio-with-title"));

    for (const [row, id] of [
      [audioRow, "e2e_pending_audio_download"],
      [videoRow, "e2e_pending_video_download"],
      [untypedAudioRow, "e2e_pending_audio_no_type"],
      [untypedVideoRow, "e2e_pending_video_no_type"],
      [unknownAudioRow, "e2e_pending_audio_unknown_signature"],
      [unknownVideoRow, "e2e_pending_video_unknown_signature"],
      [conflictingTitleAudioRow, "e2e_pending_audio_conflicting_title"],
      [matchingTitleAudioRow, "e2e_pending_audio_matching_title"],
      [unknownAudioWithTitleRow, "e2e_pending_audio_unknown_with_title"],
    ] as const) {
      await expect(row).toBeVisible();
      await expect(row.getByTestId(`button-download-${id}`)).toBeEnabled();
      await expect(row.getByTestId(`button-retry-${id}`)).toBeEnabled();
      await expect(row.getByTestId(`button-discard-${id}`)).toBeEnabled();
    }
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(9);
  });

  test("downloads less common pending recordings with useful extensions", { tag: "@cross-browser" }, async ({ page, browserName }) => {
    test.setTimeout(60_000);
    await registerAccount(page, newTestAccount("pending-download-formats"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    const ebmlHeader = (documentType: "webm" | "matroska") => {
      const documentTypeBytes = Array.from(Buffer.from(documentType, "ascii"));
      const payload = [
        0x42, 0x86, 0x81, 0x01, // EBML version
        0x42, 0xf7, 0x81, 0x01, // EBML read version
        0x42, 0xf2, 0x81, 0x04, // maximum ID length
        0x42, 0xf3, 0x81, 0x08, // maximum size length
        0x42, 0x82, 0x80 | documentTypeBytes.length, ...documentTypeBytes,
        0x42, 0x87, 0x81, 0x02, // DocType read version
        0x42, 0x85, 0x81, 0x02, // DocType version
      ];
      return [0x1a, 0x45, 0xdf, 0xa3, 0x80 | payload.length, ...payload];
    };
    const oggHeader = [
      0x4f, 0x67, 0x67, 0x53, 0x00, 0x02, // capture pattern, version, beginning-of-stream
      ...Array(8 + 4 + 4 + 4).fill(0), // granule position, serial, sequence, checksum
      0x01, 0x01, 0x00, // one one-byte segment
    ];
    const lessCommonSamples = [
      { id: "e2e_pending_ogg_audio", title: "Legacy Ogg audio", type: "audio" as const, filename: "Legacy Ogg audio.ogg", bytes: [...oggHeader] },
      { id: "e2e_pending_ogg_video", title: "Legacy Ogg video", type: "video" as const, filename: "Legacy Ogg video.ogv", bytes: [...oggHeader] },
      { id: "e2e_pending_webm_audio", title: "Legacy WebM audio", type: "audio" as const, filename: "Legacy WebM audio.webm", bytes: [...ebmlHeader("webm"), 0x00] },
      { id: "e2e_pending_webm_video", title: "Legacy WebM video", type: "video" as const, filename: "Legacy WebM video.webm", bytes: [...ebmlHeader("webm"), 0x00] },
      { id: "e2e_pending_matroska_audio", title: "Legacy Matroska audio", type: "audio" as const, filename: "Legacy Matroska audio.mka", bytes: [...ebmlHeader("matroska"), 0x00] },
      { id: "e2e_pending_matroska_video", title: "Legacy Matroska video", type: "video" as const, filename: "Legacy Matroska video.mkv", bytes: [...ebmlHeader("matroska"), 0x00] },
      { id: "e2e_pending_flac_audio", title: "Legacy FLAC audio", type: "audio" as const, filename: "Legacy FLAC audio.flac", bytes: [0x66, 0x4c, 0x61, 0x43, 0x00, 0x00, 0x00, 0x22, ...Array(34).fill(0), 0xff, 0xf8] },
      { id: "e2e_pending_aac_audio", title: "Legacy AAC audio", type: "audio" as const, filename: "Legacy AAC audio.aac", bytes: [0xff, 0xf1, 0x50, 0x80, 0x01, 0x5f, 0xfc, 0x11, 0x22, 0x33] },
      { id: "e2e_pending_aiff_audio", title: "Legacy AIFF audio", type: "audio" as const, filename: "Legacy AIFF audio.aiff", bytes: [0x46, 0x4f, 0x52, 0x4d, 0x00, 0x00, 0x00, 0x12, 0x41, 0x49, 0x46, 0x46, 0x43, 0x4f, 0x4d, 0x4d] },
    ];
    await page.goto("/record");
    await page.evaluate(async ({ ownerId, lessCommonSamples }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onupgradeneeded = () => {
          const upgraded = request.result;
          if (!upgraded.objectStoreNames.contains("recordings")) {
            const store = upgraded.createObjectStore("recordings", { keyPath: "id" });
            store.createIndex("serverId", "serverId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
            store.createIndex("type", "type", { unique: false });
            store.createIndex("synced", "synced", { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const store = transaction.objectStore("recordings");
        for (const sample of lessCommonSamples) {
          const blob = new Blob([new Uint8Array(sample.bytes)]);
          if (blob.type !== "") throw new Error(`Expected an empty media type for ${sample.id}`);
          store.put({ id: sample.id, ownerId, title: sample.title, blob, type: sample.type, createdAt: new Date(), synced: false });
        }
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, { ownerId, lessCommonSamples: lessCommonSamples.map(({ id, title, type, bytes }) => ({ id, title, type, bytes })) });
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(lessCommonSamples.length);

    // Chromium silently drops repeated script-started downloads in one tab.
    // Firefox and WebKit can download all formats from the already-loaded page.
    for (const sample of lessCommonSamples) {
      const separateDownloadTab = browserName === "chromium";
      const samplePage = separateDownloadTab ? await page.context().newPage() : page;
      try {
        if (separateDownloadTab) {
          await samplePage.goto("/record", { waitUntil: "domcontentloaded" });
        }
        const row = samplePage.getByTestId(`pending-backup-${sample.id}`);
        const downloadButton = row.getByTestId(`button-download-${sample.id}`);
        await downloadButton.evaluate(element => element.scrollIntoView({ block: "center", inline: "nearest" }));
        const downloadPromise = samplePage.waitForEvent("download");
        await downloadButton.click();
        const download = await downloadPromise;
        expect(download.suggestedFilename()).toBe(sample.filename);
        expect(await readFile((await download.path())!)).toEqual(Buffer.from(sample.bytes));
        await expect(row).toBeVisible();
        await expect(row.getByTestId(`button-retry-${sample.id}`)).toBeEnabled();
        await expect(row.getByTestId(`button-discard-${sample.id}`)).toBeEnabled();
      } finally {
        if (separateDownloadTab) await samplePage.close();
      }
    }
    await page.reload();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(lessCommonSamples.length);
  });

  test("shows an error when a pending backup cannot be downloaded", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("pending-download-error"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/record");
    await page.evaluate(async (ownerId) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onupgradeneeded = () => {
          const upgraded = request.result;
          if (!upgraded.objectStoreNames.contains("recordings")) {
            const store = upgraded.createObjectStore("recordings", { keyPath: "id" });
            store.createIndex("serverId", "serverId", { unique: false });
            store.createIndex("createdAt", "createdAt", { unique: false });
            store.createIndex("type", "type", { unique: false });
            store.createIndex("synced", "synced", { unique: false });
          }
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const putRequest = transaction.objectStore("recordings").put({
          id: "e2e_pending_download_error",
          ownerId,
          title: "Unable to download",
          blob: new Blob(["pending-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        putRequest.onerror = () => reject(putRequest.error ?? new Error("IDB put failed"));
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error ?? putRequest.error ?? new Error("IDB transaction error"));
        transaction.onabort = () => reject(transaction.error ?? putRequest.error ?? new Error("IDB transaction aborted"));
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
      Object.defineProperty(URL, "createObjectURL", {
        configurable: true,
        value: () => {
          throw new Error("Browser download setup failed");
        },
      });
    }, ownerId);

    const row = page.getByTestId("pending-backup-e2e_pending_download_error");
    await page.getByTestId("button-download-e2e_pending_download_error").click();
    await expect(page.getByText("Download failed", { exact: true })).toBeVisible();
    await expect(row).toBeVisible();
    await expect(page.getByTestId("button-retry-e2e_pending_download_error")).toBeEnabled();
    await expect(page.getByTestId("button-discard-e2e_pending_download_error")).toBeEnabled();
    const original = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const backup = await new Promise<any>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly")
            .objectStore("recordings").get("e2e_pending_download_error");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return backup ? {
          id: backup.id, ownerId: backup.ownerId, synced: backup.synced,
          mediaType: backup.blob.type, bytes: Array.from(new Uint8Array(await backup.blob.arrayBuffer())),
        } : null;
      } finally {
        db.close();
      }
    });
    expect(original).toEqual({
      id: "e2e_pending_download_error", ownerId, synced: false,
      mediaType: "audio/webm", bytes: Array.from(Buffer.from("pending-audio")),
    });
    await page.reload();
    await expect(row).toBeVisible();
    await expect(row.getByTestId("button-retry-e2e_pending_download_error")).toBeEnabled();
    await expect(row.getByTestId("button-discard-e2e_pending_download_error")).toBeEnabled();
  });

  for (const transport of [
    { name: "BroadcastChannel", mode: "native", usesStorageFallback: false },
    { name: "storage-event fallback", mode: "missing", usesStorageFallback: true },
    { name: "constructor-throw fallback", mode: "throws", usesStorageFallback: true },
    { name: "postMessage-throw fallback", mode: "post-message-throws", usesStorageFallback: true },
  ]) {
    const testOptions = transport.usesStorageFallback ? { tag: "@cross-browser" } : {};
    test(`keeps a pending recording hidden after switching accounts with ${transport.name}`, testOptions, async ({ page, browser }) => {
      test.setTimeout(90_000);
      await page.context().addInitScript((mode: string) => {
        Object.defineProperty(window, "__authSessionStorageEvents", {
          configurable: true,
          writable: true,
          value: 0,
        });
        window.addEventListener("storage", event => {
          if (event.key === "hearmeout:auth-session-changed") {
            Reflect.set(window, "__authSessionStorageEvents", Number(Reflect.get(window, "__authSessionStorageEvents")) + 1);
          }
        });
        if (mode === "missing" || mode === "throws") {
          Object.defineProperty(window, "BroadcastChannel", {
            configurable: true,
            value: mode === "missing"
              ? undefined
              : class {
                  constructor() {
                    throw new Error("BroadcastChannel is unavailable in this browser context");
                  }
                },
          });
        }
      }, transport.mode);
      const suffix = transport.mode === "native" ? "broadcast" : transport.mode;
      const firstAccount = newTestAccount(`pending-owner-${suffix}`);
      const secondAccount = newTestAccount(`pending-stranger-${suffix}`);
      const accountSetupPage = await browser.newPage();
      await registerAccount(accountSetupPage, secondAccount);
      await accountSetupPage.close();

      await registerAccount(page, firstAccount);
      let firstTabAuthUserRequests = 0;
      await page.route("**/api/auth/user", async route => {
        firstTabAuthUserRequests += 1;
        await route.continue();
      });
      let uploadAttempts = 0;
      await page.route("**/api/recordings", async (route) => {
        if (route.request().method() === "POST") {
          uploadAttempts += 1;
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "Temporary upload failure" }),
          });
          return;
        }
        await route.continue();
      });

      await page.goto("/record");
      await page.getByTestId("input-file-upload").setInputFiles({
        name: "private-memory.webm",
        mimeType: "audio/webm",
        buffer: Buffer.from("account-a-private-audio"),
      });
      await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
      const pendingBackup = page.locator('[data-testid^="pending-backup-"]');
      await expect(pendingBackup).toHaveCount(1);
      expect(uploadAttempts).toBe(1);
      expect(firstTabAuthUserRequests).toBeGreaterThan(0);
      await page.evaluate(canObserveBroadcastChannel => {
        Object.defineProperty(window, "__authSessionObservedMessages", {
          configurable: true,
          writable: true,
          value: 0,
        });
        if (!canObserveBroadcastChannel) return;
        const observer = new BroadcastChannel("hearmeout:auth-session");
        observer.addEventListener("message", () => {
          Reflect.set(
            window,
            "__authSessionObservedMessages",
            Number(Reflect.get(window, "__authSessionObservedMessages")) + 1,
          );
        });
        Reflect.set(window, "__authSessionObserver", observer);
      }, transport.mode === "native" || transport.mode === "post-message-throws");

      const firstOwnerId = (await page.request.get("/api/auth/user").then(response => response.json())).id;
      const existingBackup = await page.evaluate(async () => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("hearmeout_backup", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const backups = await new Promise<Array<{ id: string; ownerId?: string }>>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly").objectStore("recordings").getAll();
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        return backups.find(backup => backup.ownerId);
      });
      expect(existingBackup?.ownerId).toBe(firstOwnerId);

      const secondTab = await page.context().newPage();
      if (transport.mode === "post-message-throws") {
        await secondTab.addInitScript(() => {
          const failureCountKey = "e2e:auth-session-post-message-failures";
          if (sessionStorage.getItem(failureCountKey) === null) sessionStorage.setItem(failureCountKey, "0");
          const originalPostMessage = BroadcastChannel.prototype.postMessage;
          BroadcastChannel.prototype.postMessage = function (message) {
            if (this.name === "hearmeout:auth-session" && message === "changed") {
              sessionStorage.setItem(failureCountKey, String(Number(sessionStorage.getItem(failureCountKey)) + 1));
              throw new Error("Simulated account-change BroadcastChannel postMessage failure");
            }
            return originalPostMessage.call(this, message);
          };
        });
      }
      await secondTab.goto("/profile");
      if (transport.mode === "post-message-throws") {
        expect(await secondTab.evaluate(() => typeof BroadcastChannel)).toBe("function");
      }
      const storageEventsBeforeLogout = await page.evaluate(() => Number(Reflect.get(window, "__authSessionStorageEvents")));
      const channelMessagesBeforeLogout = await page.evaluate(() => Number(Reflect.get(window, "__authSessionObservedMessages")));
      const requestsBeforeLogout = firstTabAuthUserRequests;
      await secondTab.getByRole("button", { name: "Sign Out", exact: true }).click();
      await secondTab.waitForURL("**/", { waitUntil: "load" });
      await expect(pendingBackup).toHaveCount(0);
      await expect.poll(() => firstTabAuthUserRequests).toBe(requestsBeforeLogout + 1);
      await expect.poll(() =>
        page.evaluate(() => Number(Reflect.get(window, "__authSessionStorageEvents"))),
      ).toBe(storageEventsBeforeLogout + (transport.mode === "native" ? 0 : 1));
      await expect.poll(() =>
        page.evaluate(() => Number(Reflect.get(window, "__authSessionObservedMessages"))),
      ).toBe(channelMessagesBeforeLogout + (transport.mode === "native" ? 1 : 0));
      await secondTab.goto("/auth");
      const emailInput = secondTab.getByTestId("input-email");
      const passwordInput = secondTab.getByTestId("input-password");
      await emailInput.fill(secondAccount.email);
      await passwordInput.fill(secondAccount.password);
      await expect(emailInput).toHaveValue(secondAccount.email);
      await expect(passwordInput).toHaveValue(secondAccount.password);
      const storageEventsBeforeLogin = await page.evaluate(() => Number(Reflect.get(window, "__authSessionStorageEvents")));
      const channelMessagesBeforeLogin = await page.evaluate(() => Number(Reflect.get(window, "__authSessionObservedMessages")));
      const requestsBeforeLogin = firstTabAuthUserRequests;
      const loginResponse = secondTab.waitForResponse(response => response.url().endsWith("/api/auth/login"));
      await secondTab.getByTestId("button-submit-auth").click();
      expect((await loginResponse).status()).toBe(200);
      await expect.poll(() => firstTabAuthUserRequests).toBeGreaterThan(requestsBeforeLogin);
      await expect(pendingBackup).toHaveCount(0);
      await expect(page.getByTestId(`button-retry-${existingBackup!.id}`)).toHaveCount(0);
      await page.getByTestId("header-nav-profile").click();
      await expect(page.getByTestId("text-user-email")).toHaveText(secondAccount.email);
      expect(await page.evaluate(() => Number(Reflect.get(window, "__authSessionStorageEvents")))).toBe(
        storageEventsBeforeLogin + (transport.mode === "native" ? 0 : 1),
      );
      expect(await page.evaluate(() => Number(Reflect.get(window, "__authSessionObservedMessages")))).toBe(
        channelMessagesBeforeLogin + (transport.mode === "native" ? 1 : 0),
      );
      if (transport.mode === "post-message-throws") {
        expect(await secondTab.evaluate(() => Number(sessionStorage.getItem("e2e:auth-session-post-message-failures")))).toBe(2);
      }
      await page.getByTestId("header-nav-timeline").click();
      await expect(page.getByTestId("button-pending-uploads")).toHaveCount(0);

      expect(uploadAttempts).toBe(1);
      const stillSaved = await page.evaluate(async (backupId) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("hearmeout_backup", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const backup = await new Promise<{ id: string } | undefined>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly").objectStore("recordings").get(backupId);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        db.close();
        return backup;
      }, existingBackup!.id);
      expect(stillSaved?.id).toBe(existingBackup!.id);
    });
  }

  test("keeps a pending retry owned by its original account when the response arrives after an account switch", async ({ page, browser }) => {
    const firstAccount = newTestAccount("pending-retry-owner");
    const secondAccount = newTestAccount("pending-retry-stranger");
    const accountSetupPage = await browser.newPage();
    await registerAccount(accountSetupPage, secondAccount);
    await accountSetupPage.close();

    await registerAccount(page, firstAccount);
    const observedAppUserIds: string[] = [];
    await page.route("**/api/auth/user", async route => {
      const response = await route.fetch();
      if (!response.ok()) {
        await route.fulfill({ response });
        return;
      }
      const user = await response.json();
      observedAppUserIds.push(user.id);
      await route.fulfill({ response, json: user });
    });
    let uploadAttempts = 0;
    let markRetryStarted!: () => void;
    const retryStarted = new Promise<void>(resolve => { markRetryStarted = resolve; });
    let releaseRetryResponse!: () => void;
    const delayedResponse = new Promise<void>(resolve => { releaseRetryResponse = resolve; });
    let serverRecordingId: number | undefined;
    const sentUploadKeys: Array<string | undefined> = [];
    await page.context().route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
      sentUploadKeys.push(route.request().postDataJSON().clientUploadKey);
      if (uploadAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }

      if (uploadAttempts === 2) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(201);
        const acceptedBody = await accepted.body();
        serverRecordingId = JSON.parse(acceptedBody.toString()).id;
        markRetryStarted();
        await delayedResponse;
        await route.fulfill({
          status: accepted.status(),
          headers: accepted.headers(),
          body: acceptedBody,
        });
        return;
      }

      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "private-retry.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("account-a-private-retry"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const backupRow = page.locator('[data-testid^="pending-backup-"]');
    await expect(backupRow).toHaveCount(1);
    const backupTestId = await backupRow.getAttribute("data-testid");
    const backupId = backupTestId?.replace("pending-backup-", "");
    expect(backupId).toBeTruthy();
    const savedBackupId = backupId!;
    expect(sentUploadKeys[0]).toBe(savedBackupId);
    const firstOwnerId = (await page.request.get("/api/auth/user").then(response => response.json())).id;

    const retryResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/recordings") &&
      response.request().method() === "POST" &&
      response.status() === 201,
    );
    await page.getByTestId(`button-retry-${savedBackupId}`).click();
    await retryStarted;
    expect(sentUploadKeys).toEqual([savedBackupId, savedBackupId]);
    expect(serverRecordingId).toBeGreaterThan(0);

    const secondTab = await page.context().newPage();
    await secondTab.goto("/profile");
    await secondTab.getByRole("button", { name: "Sign Out", exact: true }).click();
    await secondTab.waitForURL("**/", { waitUntil: "load" });
    await secondTab.goto("/auth");
    await secondTab.getByTestId("input-email").fill(secondAccount.email);
    await secondTab.getByTestId("input-password").fill(secondAccount.password);
    const loginResponse = secondTab.waitForResponse(response => response.url().endsWith("/api/auth/login"));
    await secondTab.getByTestId("button-submit-auth").click();
    expect((await loginResponse).status()).toBe(200);

    const secondOwnerId = (await page.request.get("/api/auth/user").then(response => response.json())).id;
    await expect.poll(() => observedAppUserIds.at(-1)).toBe(secondOwnerId);
    await expect(backupRow).toHaveCount(0);
    const secondAccountRecordings = await page.request.get("/api/recordings").then(response => response.json());
    expect(secondAccountRecordings.my).toHaveLength(0);

    const authRequestsBeforeResponse = observedAppUserIds.length;
    releaseRetryResponse();
    expect((await retryResponse).status()).toBe(201);
    await expect.poll(() => observedAppUserIds.length).toBeGreaterThan(authRequestsBeforeResponse + 1);
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toHaveCount(0);
    await expect(page.getByTestId(`button-retry-${savedBackupId}`)).toHaveCount(0);
    expect(uploadAttempts).toBe(2);

    const savedBackup = await page.evaluate(async id => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const backup = await new Promise<{ id: string; ownerId: string; synced: boolean; serverId?: number } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return backup && {
        id: backup.id,
        ownerId: backup.ownerId,
        synced: backup.synced,
        serverId: backup.serverId ?? null,
      };
    }, savedBackupId);
    expect(savedBackup).toEqual({
      id: savedBackupId,
      ownerId: firstOwnerId,
      synced: false,
      serverId: null,
    });
    expect(serverRecordingId).toBeGreaterThan(0);
  });

  test("does not expose existing local backups without account metadata", async ({ page }) => {
    await registerAccount(page, newTestAccount("legacy-backup"));
    await page.goto("/record");

    await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        transaction.objectStore("recordings").put({
          id: "e2e_legacy_unowned_backup",
          title: "Legacy private recording",
          blob: new Blob(["legacy-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    });

    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    await page.goto("/timeline");
    await expect(page.getByTestId("button-pending-uploads")).toHaveCount(0);
    const legacyBackupIsPreserved = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const backup = await new Promise<{ id: string } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly")
          .objectStore("recordings")
          .get("e2e_legacy_unowned_backup");
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return backup;
    });
    expect(legacyBackupIsPreserved?.id).toBe("e2e_legacy_unowned_backup");
  });

  for (const nonWebm of [false, true]) {
  test(nonWebm
    ? "records with a supported non-WebM format and preserves it through backup and export"
    : "records with the microphone, uploads on stop, and displays the processed memory", { tag: "@cross-browser" }, async ({ page, browserName }) => {
    test.skip(
      browserName === "webkit" && process.platform === "linux",
      "Playwright Linux WebKit omits window.MediaRecorder; live capture is covered in Chromium, Firefox, and real Safari",
    );
    await prepareRecordingInput(page, browserName);
    if (nonWebm) {
      // Change only advertised capabilities; the actual recorder and its
      // non-WebM encoder remain native. This also exercises Safari's fallback.
      await page.addInitScript(() => {
        const supports = MediaRecorder.isTypeSupported.bind(MediaRecorder);
        MediaRecorder.isTypeSupported = type => !type.includes("webm") && supports(type);
      });
    }
    await registerAccount(page);
    await page.goto("/record");
    await page.getByTestId("button-record").click();
    await expect(page.getByTestId("text-timer")).not.toHaveText("00:00");
    const saved = page.waitForResponse(r => r.url().endsWith("/api/recordings") && r.request().method() === "POST");
    await page.getByTestId("button-record").click();
    const response = await saved;
    expect(response.status()).toBe(201);
    const payload = response.request().postDataJSON();
    expect(Buffer.from(payload.audioData, "base64").length, "MediaRecorder must produce real audio bytes").toBeGreaterThan(0);
    const format = audioFormatFromBase64(payload.audioData);
    if (nonWebm) expect(format.mimeType).not.toBe("audio/webm");
    const backup = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const backups = await new Promise<Array<{ blob: Blob }>>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return { type: backups[0]?.blob.type, size: backups[0]?.blob.size };
    });
    expect(backup.type).toContain(format.mimeType);
    expect(backup.size).toBe(Buffer.from(payload.audioData, "base64").length);
    const recording = await response.json();
    const media = await page.request.get(`/api/recordings/${recording.id}/export/media`);
    expect(media.status()).toBe(200);
    expect(media.headers()["content-type"]).toContain(format.mimeType);
    expect(media.headers()["content-disposition"]).toContain(`.${format.extension}"`);
    expect(await media.body()).toEqual(Buffer.from(payload.audioData, "base64"));
    const processed = await waitForProcessing(page, recording.id);
    expect(processed.transcription).toContain("summer holiday");
    expect(processed.transcriptSegments).toHaveLength(1);
    await expect(page).toHaveURL(/\/timeline$/);
    await expect(page.getByTestId(`card-recording-${recording.id}`)).toBeVisible();
  });
  }

  test("uploads an audio file and retries a failed local backup", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("upload"));

    let uploadAttempts = 0;
    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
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

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "family-memory.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("browser-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const pendingBackup = page.locator('[data-testid^="pending-backup-"]');
    await expect(pendingBackup).toBeVisible();
    await expect(pendingBackup).toHaveCount(1);
    const pendingTestId = await pendingBackup.getAttribute("data-testid");
    expect(pendingTestId).toBeTruthy();

    await page.reload();
    const persistedBackup = page.getByTestId(pendingTestId!);
    await expect(persistedBackup).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
    await persistedBackup.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(2);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    const saved = await (await page.request.get("/api/recordings")).json();
    expect(saved.my).toHaveLength(1);
    const processed = await waitForProcessing(page, saved.my[0].id);
    expect(processed.transcription).toContain("summer holiday");
  });

  test("reuses the same local-backup key when the server saved but its reply was lost", async ({ page }) => {
    await registerAccount(page, newTestAccount("lost-upload-reply"));

    let uploadAttempts = 0;
    let firstServerRecordingId: number | undefined;
    const sentKeys: Array<string | undefined> = [];
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
      const requestBody = route.request().postDataJSON();
      sentKeys.push(requestBody.clientUploadKey);
      if (uploadAttempts === 1) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(201);
        firstServerRecordingId = (await accepted.json()).id;
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ message: "The upload response was lost" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "lost-reply.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("accepted-before-reply-lost"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    const backupId = (await pending.getAttribute("data-testid"))!.replace("pending-backup-", "");
    expect(sentKeys).toEqual([backupId]);
    expect(firstServerRecordingId).toBeGreaterThan(0);

    await page.getByTestId(`button-retry-${backupId}`).click();
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(2);
    expect(sentKeys).toEqual([backupId, backupId]);
    const recordings = await page.request.get("/api/recordings").then(response => response.json());
    expect(recordings.my).toHaveLength(1);
    expect(recordings.my[0].id).toBe(firstServerRecordingId);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
  });

  test("reuses the original video when a successful local-backup upload reply is lost", async ({ page }) => {
    await registerAccount(page, newTestAccount("lost-video-upload-reply"));
    const checkout = await page.request.post("/api/stripe/checkout", {
      data: { product: "video_upgrade" },
    });
    expect(checkout.status(), await checkout.text()).toBe(200);
    const { sessionId } = await checkout.json();
    expect((await page.request.patch(`/__checkout/${sessionId}`, {
      data: { payment_status: "paid" },
    })).status()).toBe(200);
    expect((await page.request.get(`/api/stripe/checkout-session/${sessionId}`)).status()).toBe(200);

    const payload = Buffer.concat([
      Buffer.alloc(4),
      Buffer.from("ftyp"),
      Buffer.from("isom"),
      Buffer.from("local video backup bytes"),
    ]);
    let uploadAttempts = 0;
    let firstServerRecordingId: number | undefined;
    const sentKeys: Array<string | undefined> = [];
    const sentVideoBytes: Buffer[] = [];
    await page.route("**/api/recordings/video", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }

      uploadAttempts += 1;
      const requestBody = route.request().postDataJSON();
      sentKeys.push(requestBody.clientUploadKey);
      sentVideoBytes.push(Buffer.from(requestBody.videoData, "base64"));

      if (uploadAttempts === 1) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(201);
        firstServerRecordingId = (await accepted.json()).id;
        await route.fulfill({
          status: 502,
          contentType: "application/json",
          body: JSON.stringify({ message: "The video upload response was lost" }),
        });
        return;
      }

      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: "lost-video-reply.mp4",
      mimeType: "video/mp4",
      buffer: payload,
    });
    await expect(page.getByText("Error uploading video", { exact: true })).toBeVisible();

    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    const backupId = (await pending.getAttribute("data-testid"))!.replace("pending-backup-", "");
    expect(sentKeys).toEqual([backupId]);
    expect(sentVideoBytes).toEqual([payload]);
    expect(firstServerRecordingId).toBeGreaterThan(0);

    const retryResponsePromise = page.waitForResponse(response =>
      response.url().endsWith("/api/recordings/video") && response.request().method() === "POST",
    );
    await page.getByTestId(`button-retry-${backupId}`).click();
    const retryResponse = await retryResponsePromise;
    expect(retryResponse.status()).toBe(200);
    const reusedRecording = await retryResponse.json();

    expect(reusedRecording.id).toBe(firstServerRecordingId);
    expect(uploadAttempts).toBe(2);
    expect(sentKeys).toEqual([backupId, backupId]);
    expect(sentVideoBytes).toEqual([payload, payload]);

    const recordings = await page.request.get("/api/recordings").then(response => response.json());
    expect(recordings.my).toHaveLength(1);
    expect(recordings.my[0].id).toBe(firstServerRecordingId);
    expect(recordings.my[0].mediaType).toBe("video");
    const media = await page.request.get(recordings.my[0].videoUrl);
    expect(media.status()).toBe(200);
    expect(media.headers()["content-type"]).toContain("video/mp4");
    expect(await media.body()).toEqual(payload);
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
  });

  test("keeps a pending backup when post-upload account verification fails temporarily", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("temporary-account-check"));

    let uploadAttempts = 0;
    let acceptedRecordingId: number | undefined;
    let failAccountVerification = false;
    let accountVerificationRecovered = false;
    let failedAccountChecks = 0;
    const sentKeys: Array<string | undefined> = [];

    await page.route("**/api/auth/user", async route => {
      if (!failAccountVerification || accountVerificationRecovered) {
        await route.continue();
        return;
      }
      failedAccountChecks += 1;
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ message: "Temporary account verification outage" }),
      });
    });
    await page.route("**/api/recordings", async route => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
      sentKeys.push(route.request().postDataJSON().clientUploadKey);
      if (uploadAttempts === 1) {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      if (uploadAttempts === 2) {
        const accepted = await route.fetch();
        expect(accepted.status()).toBe(201);
        const acceptedBody = await accepted.body();
        acceptedRecordingId = JSON.parse(acceptedBody.toString()).id;
        failAccountVerification = true;
        await route.fulfill({
          status: accepted.status(),
          headers: accepted.headers(),
          body: acceptedBody,
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    const originalMedia = Buffer.from("saved-despite-account-check");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "temporary-account-check.webm",
      mimeType: "audio/webm",
      buffer: originalMedia,
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    const backupId = (await pending.getAttribute("data-testid"))!.replace("pending-backup-", "");
    const ownerId = (await page.request.get("/api/auth/user").then(response => response.json())).id;

    const acceptedResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/recordings") &&
      response.request().method() === "POST" &&
      response.status() === 201,
    );
    await page.getByTestId(`button-retry-${backupId}`).click();
    expect((await acceptedResponse).status()).toBe(201);
    await expect.poll(() => failedAccountChecks).toBeGreaterThan(0);
    await expect(page.getByTestId(`button-retry-${backupId}`)).toBeEnabled();
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toHaveCount(0);
    await expect(pending).toBeVisible();
    expect(acceptedRecordingId).toBeGreaterThan(0);
    expect(sentKeys).toEqual([backupId, backupId]);

    const recoveredAuthResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/auth/user") && response.status() === 200,
    );
    accountVerificationRecovered = true;
    await page.reload();
    const recoveredUser = await (await recoveredAuthResponse).json();
    expect(recoveredUser.id).toBe(ownerId);
    await expect(page.locator(`[data-testid="pending-backup-${backupId}"]`)).toBeVisible();
    await expect(page.getByTestId(`button-retry-${backupId}`)).toBeEnabled();

    const reloadedBackup = await page.evaluate(async id => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const backup = await new Promise<{
        id: string;
        ownerId: string;
        synced: boolean;
        serverId?: number;
        blob: Blob;
      } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const result = backup && {
        id: backup.id,
        ownerId: backup.ownerId,
        synced: backup.synced,
        serverId: backup.serverId ?? null,
        media: await backup.blob.text(),
      };
      db.close();
      return result;
    }, backupId);
    expect(reloadedBackup).toEqual({
      id: backupId,
      ownerId,
      synced: false,
      serverId: null,
      media: originalMedia.toString(),
    });

    const recoveredResponse = page.waitForResponse(response =>
      response.url().endsWith("/api/recordings") &&
      response.request().method() === "POST",
    );
    await page.getByTestId(`button-retry-${backupId}`).click();
    expect((await recoveredResponse).status()).toBe(200);
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toBeVisible();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    expect(uploadAttempts).toBe(3);
    expect(sentKeys).toEqual([backupId, backupId, backupId]);
    const recordings = await page.request.get("/api/recordings").then(response => response.json());
    expect(recordings.my).toHaveLength(1);
    expect(recordings.my[0].id).toBe(acceptedRecordingId);
    const recordingDetail = await page.request
      .get(`/api/recordings/${acceptedRecordingId}`)
      .then(response => response.json());
    const originalRecordingMedia = await page.request.get(recordingDetail.audioUrl);
    expect(originalRecordingMedia.status()).toBe(200);
    expect(originalRecordingMedia.headers()["content-type"]).toContain("audio/webm");
    expect(await originalRecordingMedia.body()).toEqual(originalMedia);
  });

  test("synchronizes a pending backup across tabs and clears it after retry", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("cross-tab"));

    let uploadAttempts = 0;
    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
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

    await page.goto("/record");
    const secondTab = await page.context().newPage();
    await secondTab.goto("/record");
    const secondTabPending = secondTab.locator('[data-testid^="pending-backup-"]');
    await expect(secondTabPending).toHaveCount(0);

    await page.getByTestId("input-file-upload").setInputFiles({
      name: "shared-memory.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("shared-browser-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    await expect(secondTabPending).toHaveCount(1);
    await page.locator('[data-testid^="pending-backup-"]')
      .getByRole("button", { name: "Retry" })
      .click();
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(2);
    await expect(secondTabPending).toHaveCount(0);

    const saved = await (await page.request.get("/api/recordings")).json();
    expect(saved.my).toHaveLength(1);
  });

  test("uses storage events to sync pending backups when BroadcastChannel is unavailable", async ({ page }) => {
    await page.context().addInitScript(() => {
      Object.defineProperty(window, "BroadcastChannel", {
        configurable: true,
        value: undefined,
      });
    });
    await registerAccount(page, newTestAccount("storage-fallback"));

    let uploadAttempts = 0;
    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      uploadAttempts += 1;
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

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "storage-fallback-memory.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("storage-fallback-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const firstTabPending = page.locator('[data-testid^="pending-backup-"]');
    await expect(firstTabPending).toHaveCount(1);

    const secondTab = await page.context().newPage();
    await secondTab.goto("/record");
    const secondTabPending = secondTab.locator('[data-testid^="pending-backup-"]');
    await expect(secondTabPending).toHaveCount(1);
    await firstTabPending.getByRole("button", { name: "Retry" }).click();
    await expect(page.getByText("Recording uploaded successfully!", { exact: true })).toBeVisible();
    expect(uploadAttempts).toBe(2);
    await expect(secondTabPending).toHaveCount(0);

    const saved = await (await page.request.get("/api/recordings")).json();
    expect(saved.my).toHaveLength(1);
  });

  for (const transport of [
    { name: "BroadcastChannel", disableBroadcastChannel: false, account: "discard-broadcast" },
    { name: "storage fallback", disableBroadcastChannel: true, account: "discard-storage" },
  ]) {
    test(`discards a pending backup across tabs with ${transport.name}`, async ({ page }) => {
      if (transport.disableBroadcastChannel) {
        await page.context().addInitScript(() => {
          Object.defineProperty(window, "BroadcastChannel", {
            configurable: true,
            value: undefined,
          });
        });
      }
      await registerAccount(page, newTestAccount(transport.account));

      await page.route("**/api/recordings", async (route) => {
        if (route.request().method() === "POST") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "Temporary upload failure" }),
          });
          return;
        }
        await route.continue();
      });

      await page.goto("/record");
      await page.getByTestId("input-file-upload").setInputFiles({
        name: "discarded-memory.webm",
        mimeType: "audio/webm",
        buffer: Buffer.from("discarded-browser-audio"),
      });
      await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
      const firstTabPending = page.locator('[data-testid^="pending-backup-"]');
      await expect(firstTabPending).toHaveCount(1);

    const secondTab = await page.context().newPage();
      await secondTab.goto("/record");
      const secondTabPending = secondTab.locator('[data-testid^="pending-backup-"]');
      await expect(secondTabPending).toHaveCount(1);

      await firstTabPending.getByRole("button", { name: /Discard/ }).click();
      await expect(page.getByRole("alertdialog")).toBeVisible();
      await page.getByRole("button", { name: "Discard permanently" }).click();
      await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
      await expect(secondTabPending).toHaveCount(0);

      const saved = await (await page.request.get("/api/recordings")).json();
      expect(saved.my).toHaveLength(0);
    });
  }

  test("keeps a pending backup when the user cancels discard", async ({ page }) => {
    await registerAccount(page, newTestAccount("discard-cancel"));

    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "keep-pending.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("keep-pending-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    await pending.getByRole("button", { name: /Discard/ }).click();
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expect(page.getByRole("alertdialog")).toContainText("undo this for 10 seconds");
    await page.getByRole("button", { name: "Keep recording" }).click();

    await expect(page.getByRole("alertdialog")).toHaveCount(0);
    await expect(pending).toHaveCount(1);

    const downloadPromise = page.waitForEvent("download");
    await pending.getByRole("button", { name: /Download/ }).click();
    await expect(downloadPromise).resolves.toBeTruthy();
    await expect(pending).toHaveCount(1);
  });

  test("keeps a pending backup available when its discard write fails", async ({ page }) => {
    await registerAccount(page, newTestAccount("discard-write-error"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/record");
    await page.evaluate(async (ownerId) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        transaction.objectStore("recordings").put({
          id: "e2e_discard_write_error",
          ownerId,
          title: "Keep this recording.webm",
          blob: new Blob(["backup-survives-discard-error"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const row = page.getByTestId("pending-backup-e2e_discard_write_error");
    await expect(row).toBeVisible();
    await page.evaluate(() => {
      const originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        const request = originalPut.call(this, value, ...args);
        if (
          this.name === "recordings" &&
          typeof value === "object" &&
          value !== null &&
          "id" in value &&
          value.id === "e2e_discard_write_error" &&
          "discardedAt" in value
        ) {
          this.transaction.abort();
        }
        return request;
      };
    });

    await row.getByTestId("button-discard-e2e_discard_write_error").click();
    await page.getByTestId("button-confirm-discard-e2e_discard_write_error").click();
    await expect(page.getByText("Could not discard recording", { exact: true })).toBeVisible();
    await expect(page.getByText("Recording discarded", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expect(row).toBeVisible();

    await page.getByTestId("button-cancel-discard-e2e_discard_write_error").click();
    const downloadPromise = page.waitForEvent("download");
    await row.getByTestId("button-download-e2e_discard_write_error").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("Keep this recording.webm");
    expect(await readFile((await download.path())!)).toEqual(Buffer.from("backup-survives-discard-error"));
    await expect(row).toBeVisible();
  });

  test("keeps a discard successful when its storage-change signal fails", async ({ page }) => {
    await page.addInitScript(() => {
      Object.defineProperty(window, "BroadcastChannel", {
        configurable: true,
        value: undefined,
      });
      let failBackupSignal = false;
      let failedSignals = 0;
      Object.defineProperty(window, "__failBackupSignal", {
        configurable: true,
        value: (fail: boolean) => { failBackupSignal = fail; },
      });
      Object.defineProperty(window, "__failedBackupSignals", {
        configurable: true,
        get: () => failedSignals,
      });
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (failBackupSignal && key === "hearmeout:local-backups:signal") {
          failedSignals += 1;
          throw new DOMException("Storage notifications are blocked", "QuotaExceededError");
        }
        return originalSetItem.call(this, key, value);
      };
    });
    await registerAccount(page, newTestAccount("discard-signal-error"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/record");
    await page.evaluate(async ownerId => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        transaction.objectStore("recordings").put({
          id: "e2e_discard_signal_error",
          ownerId,
          title: "Recover this recording.webm",
          blob: new Blob(["backup-survives-signal-error"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const row = page.getByTestId("pending-backup-e2e_discard_signal_error");
    await expect(row).toBeVisible();
    await page.evaluate(() => (window as any).__failBackupSignal(true));
    await row.getByTestId("button-discard-e2e_discard_signal_error").click();
    await page.getByTestId("button-confirm-discard-e2e_discard_signal_error").click();
    await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
    await expect(page.getByText("Could not discard recording", { exact: true })).toHaveCount(0);
    await expect(row).toHaveCount(0);
    expect(await page.evaluate(() => (window as any).__failedBackupSignals)).toBe(1);

    const discardedBackup = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const record = await new Promise<any>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly")
            .objectStore("recordings").get("e2e_discard_signal_error");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return record ? {
          discardedAt: record.discardedAt,
          media: await record.blob.text(),
        } : null;
      } finally {
        db.close();
      }
    });
    expect(discardedBackup).toEqual({
      discardedAt: expect.any(Number),
      media: "backup-survives-signal-error",
    });

    await page.evaluate(() => (window as any).__failBackupSignal(false));
    await page.getByTestId("button-undo-discard-e2e_discard_signal_error").click();
    await expect(page.getByText("Recording restored", { exact: true })).toBeVisible();
    await expect(row).toBeVisible();
    const downloadPromise = page.waitForEvent("download");
    await row.getByTestId("button-download-e2e_discard_signal_error").click();
    const download = await downloadPromise;
    expect(await readFile((await download.path())!)).toEqual(Buffer.from("backup-survives-signal-error"));
    await expect(row).toBeVisible();
  });

  for (const transport of [
    { name: "BroadcastChannel", disableBroadcastChannel: false },
    { name: "storage events", disableBroadcastChannel: true },
  ]) {
  test(`keeps a pending backup visible across tabs when its discard transaction aborts with ${transport.name}`, async ({ page }) => {
    if (transport.disableBroadcastChannel) {
      await page.context().addInitScript(() => {
        Object.defineProperty(window, "BroadcastChannel", {
          configurable: true,
          value: undefined,
        });
      });
    }
    await registerAccount(page, newTestAccount("discard-cross-tab-abort"));
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    if (transport.disableBroadcastChannel) {
      expect(await page.evaluate(() => typeof BroadcastChannel)).toBe("undefined");
    }
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "cross-tab-discard-abort.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("cross-tab-discard-abort-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const row = page.locator('[data-testid^="pending-backup-"]');
    await expect(row).toHaveCount(1);
    const backupTestId = await row.getAttribute("data-testid");
    expect(backupTestId).toBeTruthy();
    const backupId = backupTestId!.replace("pending-backup-", "");

    const secondTab = await page.context().newPage();
    await secondTab.goto("/record");
    if (transport.disableBroadcastChannel) {
      expect(await secondTab.evaluate(() => typeof BroadcastChannel)).toBe("undefined");
    }
    const secondTabRow = secondTab.getByTestId(backupTestId!);
    await expect(secondTabRow).toHaveCount(1);

    await page.evaluate(backupId => {
      Reflect.set(window, "__discardChangeNotifications", 0);
      const recordNotification = () => {
        Reflect.set(
          window,
          "__discardChangeNotifications",
          Number(Reflect.get(window, "__discardChangeNotifications")) + 1,
        );
      };
      window.addEventListener("hearmeout:local-backups-changed", recordNotification);

      if (typeof BroadcastChannel !== "undefined") {
        const originalPostMessage = BroadcastChannel.prototype.postMessage;
        BroadcastChannel.prototype.postMessage = function (message, ...args) {
          if (this.name === "hearmeout:local-backups" && message === "changed") {
            recordNotification();
          }
          return originalPostMessage.call(this, message, ...args);
        };
      }
      const originalSetItem = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (key === "hearmeout:local-backups:signal") recordNotification();
        return originalSetItem.call(this, key, value);
      };

      const originalPut = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (value, ...args) {
        const transaction = this.transaction;
        const request = originalPut.call(this, value, ...args);
        if (
          this.name === "recordings" &&
          typeof value === "object" &&
          value !== null &&
          "id" in value &&
          value.id === backupId &&
          "discardedAt" in value
        ) {
          request.addEventListener("success", () => {
            queueMicrotask(() => {
              try {
                transaction.abort();
              } catch {
                // The transaction may already have completed.
              }
            });
          }, { once: true });
        }
        return request;
      };
    }, backupId);

    await row.getByTestId(`button-discard-${backupId}`).click();
    await page.getByTestId(`button-confirm-discard-${backupId}`).click();
    await expect(page.getByText("Could not discard recording", { exact: true })).toBeVisible();
    await expect(page.getByText("Recording discarded", { exact: true })).toHaveCount(0);
    await expect(page.getByRole("alertdialog")).toBeVisible();
    await expect(row).toBeVisible();
    await expect(secondTabRow).toBeVisible();
    expect(await page.evaluate(() => Number(Reflect.get(window, "__discardChangeNotifications")))).toBe(0);

    await page.getByTestId(`button-cancel-discard-${backupId}`).click();
    const firstTabDownload = page.waitForEvent("download");
    await page.getByTestId(`button-download-${backupId}`).click();
    expect(await readFile((await (await firstTabDownload).path())!)).toEqual(
      Buffer.from("cross-tab-discard-abort-audio"),
    );
    const secondTabDownload = secondTab.waitForEvent("download");
    await secondTab.getByTestId(`button-download-${backupId}`).click();
    expect(await readFile((await (await secondTabDownload).path())!)).toEqual(
      Buffer.from("cross-tab-discard-abort-audio"),
    );
  });
  }

  test("keeps a discarded backup recoverable when its Undo write fails", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("restore-write-error"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.route("**/api/recordings", async route => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "restore-write-error.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("backup-survives-restore-error"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const row = page.locator('[data-testid^="pending-backup-"]');
    await expect(row).toHaveCount(1);
    const backupId = (await row.getAttribute("data-testid"))!.replace("pending-backup-", "");

    await row.getByRole("button", { name: /Discard/ }).click();
    await page.getByRole("button", { name: "Discard permanently" }).click();
    await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
    await expect(row).toHaveCount(0);

    await page.evaluate(backupId => {
      const originalPut = IDBObjectStore.prototype.put;
      Object.defineProperty(window, "__undoRestoreWriteAttempts", {
        configurable: true,
        writable: true,
        value: 0,
      });
      IDBObjectStore.prototype.put = function (value, ...args) {
        const transaction = this.transaction;
        const request = originalPut.call(this, value, ...args);
        if (
          this.name === "recordings" &&
          typeof value === "object" &&
          value !== null &&
          "id" in value &&
          value.id === backupId &&
          !("discardedAt" in value)
        ) {
          const attempts = Number(Reflect.get(window, "__undoRestoreWriteAttempts")) + 1;
          Reflect.set(window, "__undoRestoreWriteAttempts", attempts);
          if (attempts === 1) {
            request.addEventListener("success", () => {
              queueMicrotask(() => {
                try {
                  transaction.abort();
                } catch {
                  // The transaction may already have completed.
                }
              });
            }, { once: true });
          }
        }
        return request;
      };
    }, backupId);

    await page.getByTestId(`button-undo-discard-${backupId}`).click();
    await expect(page.getByText("Could not restore recording", { exact: true })).toBeVisible();
    await expect(page.getByText("Recording restored", { exact: true })).toHaveCount(0);
    const retryUndo = page.getByTestId(`button-retry-undo-discard-${backupId}`);
    await expect(retryUndo).toBeVisible();
    await expect(row).toHaveCount(0);
    expect(await page.evaluate(() => Number(Reflect.get(window, "__undoRestoreWriteAttempts")))).toBe(1);

    const stillRecoverable = await page.evaluate(async id => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<{ discardedAt?: number; blob?: Blob } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const result = {
        hasDiscardMarker: typeof record?.discardedAt === "number",
        media: record?.blob ? await record.blob.text() : null,
      };
      db.close();
      return result;
    }, backupId);
    expect(stillRecoverable).toEqual({
      hasDiscardMarker: true,
      media: "backup-survives-restore-error",
    });

    await retryUndo.click();
    await expect(page.getByText("Recording restored", { exact: true })).toBeVisible();
    await expect(row).toBeVisible();
    expect(await page.evaluate(() => Number(Reflect.get(window, "__undoRestoreWriteAttempts")))).toBe(2);

    const restoredBackup = await page.evaluate(async id => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<{ discardedAt?: number; blob?: Blob } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return {
        hasDiscardMarker: typeof record?.discardedAt === "number",
        media: record?.blob ? await record.blob.text() : null,
      };
    }, backupId);
    expect(restoredBackup).toEqual({
      hasDiscardMarker: false,
      media: "backup-survives-restore-error",
    });

    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId(`button-download-${backupId}`).click();
    expect(await readFile((await (await downloadPromise).path())!)).toEqual(Buffer.from("backup-survives-restore-error"));
  });

  for (const transport of [
    { name: "BroadcastChannel", disableBroadcastChannel: false, account: "discard-undo" },
    { name: "storage-event fallback", disableBroadcastChannel: true, account: "discard-undo-storage" },
  ]) {
    test(
      `restores a discarded pending recording with Undo across tabs using ${transport.name}`,
      transport.disableBroadcastChannel ? { tag: "@cross-browser" } : {},
      async ({ page }) => {
      if (transport.disableBroadcastChannel) {
        await page.context().addInitScript(() => {
          Object.defineProperty(window, "BroadcastChannel", {
            configurable: true,
            value: undefined,
          });
        });
      }
      await registerAccount(page, newTestAccount(transport.account));

      await page.route("**/api/recordings", async (route) => {
        if (route.request().method() === "POST") {
          await route.fulfill({
            status: 503,
            contentType: "application/json",
            body: JSON.stringify({ message: "Temporary upload failure" }),
          });
          return;
        }
        await route.continue();
      });

      await page.goto("/record");
      await page.getByTestId("input-file-upload").setInputFiles({
        name: "undo-pending.webm",
        mimeType: "audio/webm",
        buffer: Buffer.from("undo-pending-audio"),
      });
      await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

      const firstTabPending = page.locator('[data-testid^="pending-backup-"]');
      await expect(firstTabPending).toHaveCount(1);
      const backupTestId = await firstTabPending.getAttribute("data-testid");
      expect(backupTestId).toBeTruthy();
      const backupId = backupTestId!.replace("pending-backup-", "");

      const secondTab = await page.context().newPage();
      await secondTab.goto("/record");
      const secondTabPending = secondTab.getByTestId(backupTestId!);
      await expect(secondTabPending).toHaveCount(1);

      await firstTabPending.getByRole("button", { name: /Discard/ }).click();
      await page.getByRole("button", { name: "Discard permanently" }).click();
      await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
      await expect(secondTabPending).toHaveCount(0);

      await page.getByTestId(`button-undo-discard-${backupId}`).click();
      await expect(page.getByText("Recording restored", { exact: true })).toBeVisible();
      await expect(firstTabPending).toHaveCount(1);
      await expect(secondTabPending).toHaveCount(1);
      await expect(page.getByTestId(`button-retry-${backupId}`)).toBeEnabled();

      const restoredMedia = await page.evaluate(async (id) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("hearmeout_backup", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const record = await new Promise<{ blob?: Blob } | undefined>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        return record?.blob ? await record.blob.text() : null;
      }, backupId);
      expect(restoredMedia).toBe("undo-pending-audio");
      },
    );
  }

  test("protects a re-discarded backup from its first cleanup timer", async ({ page }) => {
    await registerAccount(page, newTestAccount("rediscard-cleanup-timer"));
    await page.clock.install();

    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "rediscard-cleanup.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("rediscard-cleanup-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    const backupId = (await pending.getAttribute("data-testid"))!.replace("pending-backup-", "");
    const readBackupState = async () => page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<{ discardedAt?: number; blob?: Blob } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const state = record ? {
        discardedAt: record.discardedAt ?? null,
        blobSize: record.blob?.size ?? 0,
      } : null;
      db.close();
      return state;
    }, backupId);
    const discardPending = async () => {
      await pending.getByRole("button", { name: /Discard/ }).click();
      await page.getByRole("button", { name: "Discard permanently", exact: true }).click();
      await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
      await expect(pending).toHaveCount(0);
    };

    await discardPending();
    const firstDiscard = await readBackupState();
    expect(firstDiscard?.discardedAt).toEqual(expect.any(Number));

    await page.clock.fastForward(5_000);
    await page.getByTestId(`button-undo-discard-${backupId}`).click();
    await expect(page.getByText("Recording restored", { exact: true })).toBeVisible();
    await expect(pending).toHaveCount(1);

    await discardPending();
    const secondDiscard = await readBackupState();
    expect(secondDiscard?.discardedAt).toEqual(expect.any(Number));
    expect(secondDiscard!.discardedAt!).toBeGreaterThan(firstDiscard!.discardedAt!);

    // The first timer expires while the second discard still has five seconds left.
    await page.clock.fastForward(5_000);
    await expect.poll(readBackupState).toEqual(secondDiscard);

    await page.clock.fastForward(5_000);
    await expect.poll(readBackupState).toBeNull();
  });

  test("cleans only the active owner's expired discarded backup", async ({ page }) => {
    await registerAccount(page, newTestAccount("owner-scoped-discard-cleanup"));
    const { id: activeOwnerId } = await page.request.get("/api/auth/user").then(response => response.json());
    const otherOwnerId = "e2e-different-account-owner";
    await page.clock.install();
    await page.goto("/record");

    const expiredAt = await page.evaluate(async ({ activeOwnerId, otherOwnerId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const marker = Date.now() - 10_001;
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const store = transaction.objectStore("recordings");
        store.put({
          id: "e2e_expired_discard_active_owner",
          ownerId: activeOwnerId,
          title: "Expired backup for the active account",
          blob: new Blob(["active-owner-expired-media"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(marker),
          synced: false,
          discardedAt: marker,
        });
        store.put({
          id: "e2e_expired_discard_other_owner",
          ownerId: otherOwnerId,
          title: "Expired backup for another account",
          blob: new Blob(["other-owner-expired-media"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(marker),
          synced: false,
          discardedAt: marker,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      return marker;
    }, { activeOwnerId, otherOwnerId });
    await page.reload();

    const readOwnerBackups = () => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const store = db.transaction("recordings", "readonly").objectStore("recordings");
      const [activeOwnerRecord, otherOwnerRecord] = await Promise.all([
        new Promise<{ ownerId?: string; discardedAt?: number; blob?: Blob } | undefined>((resolve, reject) => {
          const request = store.get("e2e_expired_discard_active_owner");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        }),
        new Promise<{ ownerId?: string; discardedAt?: number; blob?: Blob } | undefined>((resolve, reject) => {
          const request = store.get("e2e_expired_discard_other_owner");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        }),
      ]);
      const otherOwnerState = otherOwnerRecord ? {
        ownerId: otherOwnerRecord.ownerId,
        discardedAt: otherOwnerRecord.discardedAt,
        media: await otherOwnerRecord.blob?.text(),
      } : null;
      db.close();
      return {
        activeOwnerExists: activeOwnerRecord !== undefined,
        otherOwner: otherOwnerState,
      };
    });

    await expect.poll(readOwnerBackups).toEqual({
      activeOwnerExists: false,
      otherOwner: {
        ownerId: otherOwnerId,
        discardedAt: expiredAt,
        media: "other-owner-expired-media",
      },
    });
  });

  test("does not restore a discarded recording after the 10-second Undo window", async ({ page }) => {
    await registerAccount(page, newTestAccount("discard-undo-expired"));
    await page.clock.install();

    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "expired-undo.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("expired-undo-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

    const pending = page.locator('[data-testid^="pending-backup-"]');
    await expect(pending).toHaveCount(1);
    const backupTestId = await pending.getAttribute("data-testid");
    expect(backupTestId).toBeTruthy();
    const backupId = backupTestId!.replace("pending-backup-", "");

    await pending.getByRole("button", { name: /Discard/ }).click();
    await page.getByRole("button", { name: "Discard permanently", exact: true }).click();
    await expect(page.getByText("Recording discarded", { exact: true })).toBeVisible();
    await expect(pending).toHaveCount(0);

    const discardedAt = await page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<{ discardedAt?: number } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return record?.discardedAt;
    }, backupId);
    expect(typeof discardedAt).toBe("number");

    // Move wall-clock time beyond the expiry without advancing the Undo or purge timers.
    await page.clock.setSystemTime(discardedAt! + 10_001);
    await page.getByTestId(`button-undo-discard-${backupId}`).click();
    await expect(page.getByText("Undo period ended", { exact: true })).toBeVisible();
    await expect(page.getByText("Recording restored", { exact: true })).toHaveCount(0);
    await expect(pending).toHaveCount(0);

    const stillDiscarded = await page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<{ discardedAt?: number; synced?: boolean } | undefined>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return record ? { discardedAt: record.discardedAt, synced: record.synced } : null;
    }, backupId);
    expect(stillDiscarded).toEqual({ discardedAt, synced: false });

    // A later inventory read performs cleanup for expired discards even if the
    // original timeout callback has not run.
    await page.reload();
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    const removedAfterInventoryRead = await page.evaluate(async (id) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      const record = await new Promise<unknown>((resolve, reject) => {
        const request = db.transaction("recordings", "readonly").objectStore("recordings").get(id);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      db.close();
      return record === undefined;
    }, backupId);
    expect(removedAfterInventoryRead).toBe(true);
  });

  test("refreshes Timeline pending uploads after a hidden tab misses a backup change", async ({ page }) => {
    await registerAccount(page, newTestAccount("resume-pending"));

    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    await page.goto("/record");
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "background-memory.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("background-browser-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();

    const timelineTab = await page.context().newPage();
    await timelineTab.goto("/timeline");
    const badge = timelineTab.getByTestId("button-pending-uploads");
    await expect(badge).toHaveText("Pending uploads (1)");
    await badge.click();
    const dialog = timelineTab.getByRole("dialog", { name: "Pending uploads", exact: true });
    const dialogRows = dialog.locator('[data-testid^="pending-backup-"]');
    await expect(dialogRows).toHaveCount(1);

    const documentToken = await timelineTab.evaluate(() => {
      const token = crypto.randomUUID();
      Object.defineProperty(window, "__timelineRecoveryToken", { value: token });
      return token;
    });
    await timelineTab.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "hidden",
      });
    });

    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.evaluate(async ({ ownerId }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        transaction.objectStore("recordings").put({
          id: "e2e_background_timeline_backup",
          ownerId,
          title: "Saved while Timeline was hidden",
          blob: new Blob(["background-timeline-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      // Deliberately omit the local-backup change signal to model a hidden tab missing it.
    }, { ownerId });

    await expect(badge).toHaveText("Pending uploads (1)");
    await expect(dialogRows).toHaveCount(1);

    await timelineTab.evaluate(() => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        value: "visible",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect(badge).toHaveText("Pending uploads (2)");
    await expect(dialogRows).toHaveCount(2);
    await expect(dialog.getByText("Saved while Timeline was hidden", { exact: true })).toBeVisible();
    expect(await timelineTab.evaluate(() => (window as Window & { __timelineRecoveryToken?: string }).__timelineRecoveryToken))
      .toBe(documentToken);
  });

  test("keeps the newest Timeline pending count when inventory reads overlap", { tag: "@cross-browser" }, async ({ page }) => {
    await registerAccount(page, newTestAccount("timeline-overlapping-refresh"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());

    await page.addInitScript(() => {
      const originalGetAll = IDBObjectStore.prototype.getAll;
      let firstRecordingsReadDelayed = false;
      IDBObjectStore.prototype.getAll = function (...args) {
        const request = originalGetAll.apply(this, args);
        if (this.name !== "recordings" || firstRecordingsReadDelayed) return request;
        firstRecordingsReadDelayed = true;

        const descriptor = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "onsuccess");
        if (!descriptor?.set) throw new Error("IDBRequest onsuccess setter is unavailable");

        type SuccessHandler = ((this: IDBRequest, event: Event) => unknown) | null;
        let successHandler: SuccessHandler = null;
        const raceWindow = window as Window & {
          __pendingInventoryFirstReadCaptured?: boolean;
          __releasePendingInventoryFirstRead?: () => void;
          __pendingInventoryFirstReadReleased?: boolean;
        };

        Object.defineProperty(request, "onsuccess", {
          configurable: true,
          get: () => successHandler,
          set: (handler: SuccessHandler) => {
            successHandler = handler;
            descriptor.set!.call(request, (event: Event) => {
              raceWindow.__pendingInventoryFirstReadCaptured = true;
              raceWindow.__releasePendingInventoryFirstRead = () => {
                successHandler?.call(request, event);
                raceWindow.__pendingInventoryFirstReadReleased = true;
              };
            });
          },
        });

        return request;
      };
    });

    await page.goto("/timeline");
    await page.waitForFunction(() =>
      (window as Window & { __pendingInventoryFirstReadCaptured?: boolean }).__pendingInventoryFirstReadCaptured === true
    );

    await page.evaluate(async (ownerId) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const store = transaction.objectStore("recordings");
        store.put({
          id: "e2e_initial_timeline_backup",
          ownerId,
          title: "Existing pending upload",
          blob: new Blob(["initial-timeline-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_overlapping_timeline_backup",
          ownerId,
          title: "Added during overlapping refresh",
          blob: new Blob(["overlapping-timeline-audio"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const badge = page.getByTestId("button-pending-uploads");
    await expect(badge).toHaveText("Pending uploads (2)");
    await badge.click();
    const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    const dialogRows = dialog.locator('[data-testid^="pending-backup-"]');
    await expect(dialogRows).toHaveCount(2);
    await expect(dialog.getByText("Existing pending upload", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Added during overlapping refresh", { exact: true })).toBeVisible();

    await page.evaluate(() => {
      const raceWindow = window as Window & {
        __releasePendingInventoryFirstRead?: () => void;
      };
      raceWindow.__releasePendingInventoryFirstRead?.();
    });
    await page.waitForFunction(() =>
      (window as Window & { __pendingInventoryFirstReadReleased?: boolean }).__pendingInventoryFirstReadReleased === true
    );
    await expect(badge).toHaveText("Pending uploads (2)");
    await expect(dialogRows).toHaveCount(2);
    await expect(dialog.getByText("Existing pending upload", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Added during overlapping refresh", { exact: true })).toBeVisible();
  });

  test("keeps a newer Timeline inventory after an older read fails late", async ({ page }) => {
    await registerAccount(page, newTestAccount("timeline-late-read-failure"));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());

    await page.addInitScript(() => {
      const originalGetAll = IDBObjectStore.prototype.getAll;
      let firstRecordingsReadHeld = false;
      const successDescriptor = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "onsuccess");
      const errorDescriptor = Object.getOwnPropertyDescriptor(IDBRequest.prototype, "onerror");
      if (!successDescriptor?.set || !errorDescriptor?.set) {
        throw new Error("IDBRequest success/error setters are unavailable");
      }

      type RequestHandler = ((this: IDBRequest, event: Event) => unknown) | null;
      const raceWindow = window as Window & {
        __pendingInventoryFirstReadCaptured?: boolean;
        __failPendingInventoryFirstRead?: () => void;
        __pendingInventoryFirstReadFailed?: boolean;
      };

      IDBObjectStore.prototype.getAll = function (...args) {
        const request = originalGetAll.apply(this, args);
        if (this.name !== "recordings" || firstRecordingsReadHeld) return request;
        firstRecordingsReadHeld = true;

        let successHandler: RequestHandler = null;
        let errorHandler: RequestHandler = null;
        Object.defineProperty(request, "onsuccess", {
          configurable: true,
          get: () => successHandler,
          set: (handler: RequestHandler) => {
            successHandler = handler;
            successDescriptor.set!.call(request, () => {
              raceWindow.__pendingInventoryFirstReadCaptured = true;
              raceWindow.__failPendingInventoryFirstRead = () => {
                if (!errorHandler) throw new Error("The delayed inventory read has no error handler");
                errorHandler.call(request, new Event("error"));
                raceWindow.__pendingInventoryFirstReadFailed = true;
              };
            });
          },
        });
        Object.defineProperty(request, "onerror", {
          configurable: true,
          get: () => errorHandler,
          set: (handler: RequestHandler) => {
            errorHandler = handler;
            errorDescriptor.set!.call(request, (event: Event) => errorHandler?.call(request, event));
          },
        });
        return request;
      };
    });

    await page.goto("/timeline");
    await page.waitForFunction(() =>
      (window as Window & { __pendingInventoryFirstReadCaptured?: boolean }).__pendingInventoryFirstReadCaptured === true
    );

    await page.evaluate(async ownerId => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open("hearmeout_backup", 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction("recordings", "readwrite");
        const store = transaction.objectStore("recordings");
        store.put({
          id: "e2e_timeline_late_failure_existing",
          ownerId,
          title: "Existing Timeline upload",
          blob: new Blob(["existing-timeline-media"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        store.put({
          id: "e2e_timeline_late_failure_newer",
          ownerId,
          title: "Newer Timeline upload",
          blob: new Blob(["newer-timeline-media"], { type: "audio/webm" }),
          type: "audio",
          createdAt: new Date(),
          synced: false,
        });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const badge = page.getByTestId("button-pending-uploads");
    await expect(badge).toHaveText("Pending uploads (2)");
    await badge.click();
    const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    const dialogRows = dialog.locator('[data-testid^="pending-backup-"]');
    await expect(dialogRows).toHaveCount(2);
    await expect(dialog.getByText("Existing Timeline upload", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Newer Timeline upload", { exact: true })).toBeVisible();

    await page.evaluate(() => {
      const raceWindow = window as Window & {
        __failPendingInventoryFirstRead?: () => void;
      };
      raceWindow.__failPendingInventoryFirstRead?.();
    });
    await page.waitForFunction(() =>
      (window as Window & { __pendingInventoryFirstReadFailed?: boolean }).__pendingInventoryFirstReadFailed === true
    );

    await expect(page.getByTestId("pending-backups-load-error")).toHaveCount(0);
    await expect(page.getByTestId("backup-database-read-only")).toHaveCount(0);
    await expect(badge).toHaveText("Pending uploads (2)");
    await expect(dialogRows).toHaveCount(2);
    await expect(dialog.getByText("Existing Timeline upload", { exact: true })).toBeVisible();
    await expect(dialog.getByText("Newer Timeline upload", { exact: true })).toBeVisible();
    await expect(dialog.getByTestId("button-retry-e2e_timeline_late_failure_newer")).toBeEnabled();
  });

  test("shows a recovery warning when saved recordings cannot be loaded", async ({ page }) => {
    await registerAccount(page, newTestAccount("backup-read-error"));

    await page.route("**/api/recordings", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 503,
          contentType: "application/json",
          body: JSON.stringify({ message: "Temporary upload failure" }),
        });
        return;
      }
      await route.continue();
    });

    const loadError = page.getByTestId("pending-backups-load-error");
    await page.goto("/record");
    await expect(loadError).toHaveCount(0);
    await page.getByTestId("input-file-upload").setInputFiles({
      name: "read-recovery-memory.webm",
      mimeType: "audio/webm",
      buffer: Buffer.from("read-recovery-audio"),
    });
    await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
    const pendingBackup = page.locator('[data-testid^="pending-backup-"]');
    await expect(pendingBackup).toHaveCount(1);

    const simulateReadFailure = async () => {
      await page.evaluate(() => {
        const failReadFlag = "__e2eFailLocalBackupReads";
        Reflect.set(window, failReadFlag, true);
        const originalGetAll = IDBObjectStore.prototype.getAll;
        Object.defineProperty(IDBObjectStore.prototype, "getAll", {
          configurable: true,
          value: function (this: IDBObjectStore) {
            if (this.name === "recordings" && Reflect.get(window, failReadFlag)) {
              throw new Error("Simulated IndexedDB read failure");
            }
            return originalGetAll.call(this);
          },
        });
        window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
      });
    };
    const allowReads = async () => {
      await page.evaluate(() => {
        Reflect.set(window, "__e2eFailLocalBackupReads", false);
      });
    };
    const retryRead = async () => {
      await allowReads();
      await loadError.getByRole("button", { name: "Try again" }).click();
      await expect(loadError).toHaveCount(0);
    };

    await simulateReadFailure();
    await expect(loadError).toBeVisible();
    await expect(loadError).toContainText("They may still be stored in this browser");
    await expect(pendingBackup).toHaveCount(1);
    await retryRead();
    await expect(pendingBackup).toHaveCount(1);

    await page.goto("/timeline");
    const pendingUploadsButton = page.getByTestId("button-pending-uploads");
    await expect(pendingUploadsButton).toBeVisible();
    await simulateReadFailure();
    await expect(loadError).toBeVisible();
    await expect(pendingUploadsButton).toContainText("1");
    await retryRead();
    await expect(pendingUploadsButton).toBeVisible();
    await pendingUploadsButton.click();
    await expect(page.getByRole("dialog", { name: "Pending uploads" })).toBeVisible();
  });

  test("creates recordings and protects transcription re-analysis", async ({ page, request }) => {
    const anonymousEnrich = await request.post("/api/recordings/1/enrich");
    expect(anonymousEnrich.status()).toBe(401);

    await registerAccount(page, newTestAccount("transcription"));
    const recording = await seedAudioRecording(page, "Retry transcript");

    const enrichBeforeTranscript = await page.request.post(
      `/api/recordings/${recording.id}/enrich`,
    );
    expect(enrichBeforeTranscript.status()).toBe(400);
    const enrichError = (await enrichBeforeTranscript.json()) as { message?: string };
    expect(enrichError.message).toMatch(/no transcription/i);
    await waitForProcessing(page, recording.id);

    const update = await page.request.patch(`/api/recordings/${recording.id}`, {
      data: { transcription: `RETRY_ONCE ${recording.id}: A transcript that can be retried.` },
    });
    expect(update.status()).toBe(200);
    const saved = (await update.json()) as { transcription: string };
    expect(saved.transcription).toContain("can be retried");
    await page.goto("/timeline");
    await page.getByTestId(`card-recording-${recording.id}`).click();
    const firstResponse = page.waitForResponse(r => r.url().endsWith(`/api/recordings/${recording.id}/enrich`));
    await page.getByTestId("button-reanalyze").click();
    const first = await firstResponse;
    expect(first.status()).toBe(502);
    await expect(page.getByTestId("button-reanalyze")).toBeEnabled();
    expect((await (await page.request.get(`/api/recordings/${recording.id}`)).json()).transcription)
      .toBe(saved.transcription);
    const retryResponse = page.waitForResponse(r => r.url().endsWith(`/api/recordings/${recording.id}/enrich`));
    await page.getByTestId("button-reanalyze").click();
    const retry = await retryResponse;
    expect(retry.status()).toBe(200);
    const enriched = await retry.json();
    expect(enriched.transcription).toBe(saved.transcription);
    expect(enriched.aiSummary).toBe("A family remembers their holiday.");
    expect(enriched.processingStatus).toBe("complete");
    await expect(page.getByText("AI analysis refreshed", { exact: true })).toBeVisible();
  });

  test("marks a speech-to-text outage as failed without losing the saved media", async ({ page }) => {
    await registerAccount(page);
    const recording = await seedAudioRecording(page, "Failed transcription", "FAIL_TRANSCRIPTION");
    const failed = await waitForProcessing(page, recording.id, "failed");
    expect(failed.audioData).toBeNull();
    expect(await page.request.get(failed.audioUrl).then(response => response.body()))
      .toEqual(Buffer.from("FAIL_TRANSCRIPTION"));
    expect(failed.transcription).toBeNull();
    expect((await page.request.post(`/api/recordings/${recording.id}/enrich`)).status()).toBe(400);
  });

  test("rejects missing/oversized uploads and non-owner reads, edits, deletion and re-analysis", async ({ page, browser }) => {
    await registerAccount(page);
    expect((await page.request.post("/api/recordings", { data: {} })).status()).toBe(400);
    expect((await page.request.post("/api/recordings", {
      data: { audioData: Buffer.alloc(10 * 1024 * 1024 + 1).toString("base64") },
    })).status()).toBe(413);
    const recording = await seedAudioRecording(page);
    await waitForProcessing(page, recording.id);
    const stranger = await browser.newPage();
    await registerAccount(stranger);
    for (const method of ["get", "patch", "delete"] as const) {
      expect((await stranger.request[method](`/api/recordings/${recording.id}`, {
        data: { title: "Unauthorized change" },
      })).status()).toBe(403);
    }
    expect((await stranger.request.post(`/api/recordings/${recording.id}/enrich`)).status()).toBe(403);
    expect((await stranger.request.post(`/api/recordings/${recording.id}/share-link`)).status()).toBe(403);
    expect((await stranger.request.get(`/api/recordings/${recording.id}/media?kind=audio`)).status()).toBe(403);
    expect((await (await page.request.get(`/api/recordings/${recording.id}`)).json()).title).toBe(recording.title);
    await stranger.close();
  });
});
