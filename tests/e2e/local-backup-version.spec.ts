import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { test, expect, registerAccount, newTestAccount } from "./fixtures";
import { prepareRecordingInput } from "./audio-input";

type StoreKind = "readable" | "missing" | "wrong-key";

async function seedDatabase(page: Page, ownerId: string, version: number, kind: StoreKind) {
  await page.evaluate(async ({ ownerId, version, kind }) => {
    const storeName = kind === "missing" ? "future_recordings" : "recordings";
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", version);
      request.onupgradeneeded = () => request.result.createObjectStore(storeName, {
        keyPath: kind === "wrong-key" ? "futureKey" : "id",
      });
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction(storeName, "readwrite");
      transaction.objectStore(storeName).put({
        id: "future",
        futureKey: "future",
        ownerId,
        title: "Future saved recording",
        type: "audio",
        blob: new Blob(["future-original-media"], { type: "audio/webm" }),
        createdAt: new Date(),
        synced: false,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
    });
    db.close();
  }, { ownerId, version, kind });
}

async function snapshotDatabase(
  page: Page,
  storeName = "recordings",
): Promise<{ version: number; stores: string[]; records: Record<string, unknown>[] }> {
  return page.evaluate(async storeName => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<Record<string, unknown>[]>((resolve, reject) => {
      const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const result = {
      version: db.version,
      stores: Array.from(db.objectStoreNames),
      records: await Promise.all(records.map(async record => ({
        ...record,
        blob: record.blob instanceof Blob
          ? { type: record.blob.type, size: record.blob.size, text: await record.blob.text() }
          : record.blob,
      }))),
    };
    db.close();
    return result;
  }, storeName);
}

test("newer readable databases allow downloads but reject every local write", { tag: "@cross-browser" }, async ({ page }) => {
  await page.addInitScript(() => {
    Reflect.set(window, "__newerBackupWriteTransactions", 0);
    const originalTransaction = IDBDatabase.prototype.transaction;
    Object.defineProperty(IDBDatabase.prototype, "transaction", {
      configurable: true,
      value: function(this: IDBDatabase, storeNames: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
        if (this.name === "hearmeout_backup" && this.version > 1 && mode === "readwrite") {
          const count = Number(Reflect.get(window, "__newerBackupWriteTransactions") ?? 0);
          Reflect.set(window, "__newerBackupWriteTransactions", count + 1);
        }
        return originalTransaction.call(this, storeNames, mode, options);
      },
    });
  });
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("newer-backup"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await seedDatabase(page, ownerId, 2, "readable");
  const before = await snapshotDatabase(page);
  await page.evaluate(() => Reflect.set(window, "__newerBackupWriteTransactions", 0));

  await page.goto("/record");
  const warning = page.getByTestId("backup-database-read-only");
  const row = page.getByTestId("pending-backup-future");
  await expect(warning).toContainText("newer app version");
  await expect(warning).toContainText("Do not clear browser data");
  await expect(row.getByRole("button", { name: "Retry", exact: true })).toBeDisabled();
  await expect(page.getByTestId("button-discard-future")).toBeDisabled();
  await expect(page.getByTestId("button-download-future")).toBeEnabled();
  const downloadPromise = page.waitForEvent("download");
  await page.getByTestId("button-download-future").click();
  expect(await readFile((await (await downloadPromise).path())!)).toEqual(Buffer.from("future-original-media"));

  const mutationErrors = await page.evaluate(async ownerId => {
    const modulePath = "/src/lib/localBackup.ts";
    const backups = await import(modulePath);
    const errors: string[] = [];
    for (const mutate of [
      () => backups.saveLocalBackup(new Blob(["new-media"]), "New media", "audio", ownerId),
      () => backups.updateLocalBackupServerId("future", ownerId, 123),
      () => backups.discardLocalBackup("future", ownerId),
    ]) {
      try {
        await mutate();
        errors.push("unexpected success");
      } catch (error) {
        errors.push(error instanceof Error ? error.name : String(error));
      }
    }
    return errors;
  }, ownerId);
  expect(mutationErrors).toEqual(Array(3).fill("LocalBackupCompatibilityError"));
  await warning.getByRole("button", { name: "Reload app", exact: true }).click();
  await expect(warning).toBeVisible();
  expect(await snapshotDatabase(page)).toEqual(before);

  await page.goto("/timeline");
  await page.getByTestId("button-pending-uploads").click();
  const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
  await expect(dialog.getByTestId("backup-database-read-only")).toBeVisible();
  await expect(dialog.getByTestId("button-discard-future")).toBeDisabled();
  await expect(dialog.getByTestId("button-retry-future")).toBeDisabled();
  await expect(dialog.getByTestId("button-download-future")).toBeEnabled();
  const timelineDownloadPromise = page.waitForEvent("download");
  await dialog.getByTestId("button-download-future").click();
  expect(await readFile((await (await timelineDownloadPromise).path())!)).toEqual(Buffer.from("future-original-media"));
  expect(await page.evaluate(() => Reflect.get(window, "__newerBackupWriteTransactions"))).toBe(0);
  expect(await snapshotDatabase(page)).toEqual(before);
});

test("downloads intact media from damaged owned backups without changing a read-only database", async ({ page }) => {
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("newer-damaged-backup"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await seedDatabase(page, ownerId, 2, "readable");

  const damagedText = "intact-media-in-damaged-record";
  const damagedBytes = Buffer.from(damagedText);
  await page.evaluate(async ({ ownerId, damagedText }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("recordings", "readwrite");
      const store = transaction.objectStore("recordings");
      store.put({
        id: "damaged-with-media",
        ownerId,
        title: "Damaged owned recording",
        type: "invalid",
        blob: new Blob([damagedText], { type: "audio/webm" }),
        createdAt: "not-a-date",
        synced: false,
      });
      store.put({
        id: "damaged-without-media",
        ownerId,
        title: "Damaged recording without media",
        type: "invalid",
        blob: new Blob([]),
        createdAt: "not-a-date",
        synced: false,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }, { ownerId, damagedText });
  const before = await snapshotDatabase(page);

  await page.goto("/record");
  await expect(page.getByTestId("backup-database-read-only")).toBeVisible();
  const warnings = page.locator('[data-testid^="damaged-backup-"]');
  const damagedWithMedia = warnings.filter({ hasText: "Damaged owned recording" });
  const damagedWithoutMedia = warnings.filter({ hasText: "Damaged recording without media" });
  await expect(damagedWithMedia.getByRole("button", { name: "Download saved media" })).toBeEnabled();
  await expect(damagedWithoutMedia.getByRole("button")).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await damagedWithMedia.getByRole("button", { name: "Download saved media" }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("saved-recording.bin");
  expect(await readFile((await download.path())!)).toEqual(damagedBytes);
  expect(await snapshotDatabase(page)).toEqual(before);
});

test("downloads intact damaged media from the Timeline dialog without changing a read-only database", async ({ page }) => {
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("newer-damaged-timeline"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  const damagedText = "intact-timeline-damaged-media";
  const damagedBytes = Buffer.from(damagedText);
  await page.evaluate(async ({ ownerId, damagedText }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 2);
      request.onupgradeneeded = () => {
        request.result.createObjectStore("recordings", { keyPath: "id" });
        request.result.createObjectStore("future_metadata");
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("recordings", "readwrite");
      const store = transaction.objectStore("recordings");
      store.put({
        id: "timeline-damaged-with-media",
        ownerId,
        title: "Damaged Timeline recording",
        type: "invalid",
        blob: new Blob([damagedText], { type: "audio/webm" }),
        createdAt: "not-a-date",
        synced: false,
      });
      store.put({
        id: "timeline-damaged-without-media",
        ownerId,
        title: "Damaged Timeline recording without media",
        type: "invalid",
        blob: new Blob([]),
        createdAt: "not-a-date",
        synced: false,
      });
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }, { ownerId, damagedText });
  const before = await snapshotDatabase(page);

  await page.goto("/timeline");
  const entryPoint = page.getByTestId("button-pending-uploads");
  await expect(entryPoint).toHaveText("Saved recordings need attention");
  await entryPoint.click();
  const dialog = page.getByRole("dialog", { name: "Saved recordings need attention", exact: true });
  await expect(dialog.getByTestId("backup-database-read-only")).toBeVisible();

  const warnings = dialog.locator('[data-testid^="damaged-backup-"]');
  await expect(warnings).toHaveCount(2);
  const intactMedia = warnings.filter({ hasText: "Damaged Timeline recording:" });
  const noMedia = warnings.filter({ hasText: "Damaged Timeline recording without media:" });
  const downloadButton = intactMedia.getByRole("button", { name: "Download saved media" });
  await expect(downloadButton).toBeEnabled();
  await expect(warnings.getByRole("button", { name: "Download saved media" })).toHaveCount(1);
  await expect(noMedia.getByRole("button")).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await downloadButton.click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toBe("saved-recording.bin");
  expect(await readFile((await download.path())!)).toEqual(damagedBytes);
  expect(await snapshotDatabase(page)).toEqual(before);
});

test("downloads an upload's original media when newer backups are read-only", async ({ page }) => {
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("newer-backup-memory-only"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await seedDatabase(page, ownerId, 2, "readable");
  const before = await snapshotDatabase(page);

  await page.goto("/record");
  await expect(page.getByTestId("backup-database-read-only")).toBeVisible();
  let uploadAttempts = 0;
  await page.route("**/api/recordings", async route => {
    if (route.request().method() !== "POST") return route.continue();
    uploadAttempts += 1;
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ message: "Temporary upload failure" }),
    });
  });
  await page.getByTestId("input-file-upload").setInputFiles({
    name: "new-original.webm",
    mimeType: "audio/webm",
    buffer: Buffer.from("new-original-media"),
  });
  await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
  const originalDownload = page.waitForEvent("download");
  await page.getByTestId("button-download-original").click();
  expect(await readFile((await (await originalDownload).path())!)).toEqual(Buffer.from("new-original-media"));
  expect(uploadAttempts).toBe(1);
  expect(await snapshotDatabase(page)).toEqual(before);
});

test("upload finishes and saved media stays downloadable when post-save cleanup fails", { tag: "@cross-browser" }, async ({ page }) => {
  await page.addInitScript(() => {
    let failNextCleanupRead = false;
    let cleanupFailureArmed = false;
    const originalPut = IDBObjectStore.prototype.put;
    const originalTransaction = IDBDatabase.prototype.transaction;

    Object.defineProperty(IDBObjectStore.prototype, "put", {
      configurable: true,
      value: function(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
        const request = key === undefined
          ? originalPut.call(this, value)
          : originalPut.call(this, value, key);
        if (
          this.transaction.db.name === "hearmeout_backup" &&
          this.name === "recordings" &&
          this.transaction.mode === "readwrite" &&
          !cleanupFailureArmed &&
          typeof value === "object" &&
          value !== null &&
          Reflect.get(value, "serverId") === undefined
        ) {
          request.addEventListener("success", () => {
            cleanupFailureArmed = true;
            failNextCleanupRead = true;
          }, { once: true });
        }
        return request;
      },
    });
    Object.defineProperty(IDBDatabase.prototype, "transaction", {
      configurable: true,
      value: function(this: IDBDatabase, storeNames: string | string[], mode?: IDBTransactionMode, options?: IDBTransactionOptions) {
        const usesRecordingsStore = Array.isArray(storeNames)
          ? storeNames.includes("recordings")
          : storeNames === "recordings";
        if (this.name === "hearmeout_backup" && usesRecordingsStore && mode === "readonly" && failNextCleanupRead) {
          failNextCleanupRead = false;
          const count = Number(Reflect.get(window, "__backupCleanupFailures") ?? 0);
          Reflect.set(window, "__backupCleanupFailures", count + 1);
          throw new DOMException("Injected cleanup failure after the backup write", "InvalidStateError");
        }
        return originalTransaction.call(this, storeNames, mode, options);
      },
    });
  });
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("backup-cleanup-failure"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  let uploadAttempts = 0;
  await page.route("**/api/recordings", async route => {
    if (route.request().method() !== "POST") return route.continue();
    uploadAttempts += 1;
    await route.fulfill({
      status: 201,
      contentType: "application/json",
      body: JSON.stringify({ id: 987654, title: "Cleanup failure recording" }),
    });
  });

  await page.goto("/record");
  await page.getByTestId("input-file-upload").setInputFiles({
    name: "cleanup-failure-original.webm",
    mimeType: "audio/webm",
    buffer: Buffer.from("recoverable-after-cleanup-failure"),
  });
  await expect(page.getByText("File uploaded!", { exact: true })).toBeVisible();
  expect(uploadAttempts).toBe(1);
  expect(await page.evaluate(() => Reflect.get(window, "__backupCleanupFailures"))).toBe(1);

  const backup = (await snapshotDatabase(page)).records.find(record => record.title === "cleanup-failure-original.webm");
  expect(backup).toMatchObject({
    ownerId,
    serverId: 987654,
    synced: true,
    blob: { type: "audio/webm", text: "recoverable-after-cleanup-failure" },
  });
  const downloadPromise = page.waitForEvent("download");
  await page.evaluate(async ({ id, ownerId }) => {
    const modulePath = "/src/lib/localBackup.ts";
    const backups = await import(modulePath);
    await backups.downloadLocalBackup(id, ownerId);
  }, { id: backup!.id as string, ownerId });
  expect(await readFile((await (await downloadPromise).path())!)).toEqual(Buffer.from("recoverable-after-cleanup-failure"));
});

for (const scenario of [
  {
    name: "rejected upload",
    accepted: false,
    media: "audio-file",
    type: "audio",
    title: "upgrade-race-original.webm",
    bytes: "original-media-during-database-upgrade",
    successText: "Error uploading file",
  },
  {
    name: "accepted upload",
    accepted: true,
    media: "audio-file",
    type: "audio",
    title: "upgrade-race-original.webm",
    bytes: "original-media-during-database-upgrade",
    successText: "File uploaded!",
  },
  {
    name: "accepted microphone recording",
    accepted: true,
    media: "microphone",
    type: "audio",
    title: "Recording",
    bytes: "",
    successText: "Recording saved!",
  },
  {
    name: "accepted video upload",
    accepted: true,
    media: "video-file",
    type: "video",
    title: "upgrade-race-video.mp4",
    bytes: "original-video-during-database-upgrade",
    successText: "Video uploaded!",
  },
]) {
 const testOptions = scenario.media === "microphone" ? {} : { tag: "@cross-browser" };
 test(`${scenario.name} remains accurate when another tab upgrades during optional pruning`, testOptions, async ({ page, browserName }) => {
  await page.addInitScript(({ backupTitle, backupType }) => {
    let savedUploadWriteObserved = false;
    let pruneReadIntercepted = false;
    const originalPut = IDBObjectStore.prototype.put;
    const originalGetAll = IDBObjectStore.prototype.getAll;
    const originalTransaction = IDBDatabase.prototype.transaction;

    Object.defineProperty(window, "__pruneRace", {
      configurable: true,
      value: {
        backupId: null,
        pruneReadPending: false,
        upgradeComplete: false,
        oldVersionWriteAttempts: 0,
        upgradedVersionWriteAttempts: 0,
      },
    });

    IDBObjectStore.prototype.put = function(this: IDBObjectStore, value: unknown, key?: IDBValidKey) {
      const request = key === undefined
        ? originalPut.call(this, value)
        : originalPut.call(this, value, key);
      if (
        this.transaction.db.name === "hearmeout_backup" &&
        this.name === "recordings" &&
        typeof value === "object" &&
        value !== null &&
        Reflect.get(value, "title") === backupTitle &&
        Reflect.get(value, "type") === backupType &&
        Reflect.get(value, "synced") === false
      ) {
        request.addEventListener("success", () => {
          savedUploadWriteObserved = true;
          const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
          race.backupId = Reflect.get(value, "id");
        }, { once: true });
      }
      return request;
    };

    IDBObjectStore.prototype.getAll = function(this: IDBObjectStore, ...args: any[]) {
      const request = originalGetAll.call(this, args[0], args[1]);
      if (
        this.transaction?.db?.name !== "hearmeout_backup" ||
        this.name !== "recordings" ||
        !savedUploadWriteObserved ||
        pruneReadIntercepted
      ) {
        return request;
      }

      pruneReadIntercepted = true;
      const deferredRequest: {
        result?: unknown[];
        onsuccess?: ((event: Event) => void) | null;
        onerror?: ((event: Event) => void) | null;
      } = {};
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        deferredRequest.result = request.result;
        const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
        race.pruneReadPending = true;
      }, { once: true });
      Object.defineProperty(window, "__releasePruneRead", {
        configurable: true,
        value: () => deferredRequest.onsuccess?.(new Event("success")),
      });
      return deferredRequest as unknown as IDBRequest;
    };

    IDBDatabase.prototype.transaction = function(
      this: IDBDatabase,
      storeNames: string | string[],
      mode?: IDBTransactionMode,
      options?: IDBTransactionOptions,
    ) {
      const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
      if (this.name === "hearmeout_backup" && mode === "readwrite" && race.upgradeComplete) {
        const key = this.version > 1 ? "upgradedVersionWriteAttempts" : "oldVersionWriteAttempts";
        race[key] = Number(race[key]) + 1;
      }
      return originalTransaction.call(this, storeNames, mode, options);
    };
  }, { backupTitle: scenario.title, backupType: scenario.type });

  if (scenario.media === "video-file") {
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
  }
  await page.goto("/auth");
  await registerAccount(page, newTestAccount(`backup-prune-upgrade-race-${scenario.media}`));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await seedDatabase(page, ownerId, 1, "readable");
  await page.evaluate(async ownerId => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("recordings", "readwrite");
      const store = transaction.objectStore("recordings");
      const first = store.get("future");
      first.onsuccess = () => {
        first.result.synced = true;
        first.result.createdAt = new Date("2020-01-01T00:00:00.000Z");
        store.put(first.result);
      };
      for (let index = 0; index < 21; index += 1) {
        store.put({
          id: `prune-race-${index}`,
          ownerId,
          title: `Old synced backup ${index}`,
          type: "audio",
          blob: new Blob([`old-media-${index}`], { type: "audio/webm" }),
          createdAt: new Date(`2020-01-${String(index + 2).padStart(2, "0")}T00:00:00.000Z`),
          synced: true,
          serverId: index + 1,
        });
      }
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  }, ownerId);
  const before = await snapshotDatabase(page);

  let uploadAttempts = 0;
  let uploadedBytes: Buffer | undefined;
  await page.route("**/api/recordings**", async route => {
    if (route.request().method() !== "POST") return route.continue();
    uploadAttempts += 1;
    const payload = route.request().postDataJSON();
    const encodedMedia = scenario.type === "video" ? payload.videoData : payload.audioData;
    uploadedBytes = Buffer.from(encodedMedia, "base64");
    await route.fulfill({
      status: scenario.accepted ? 201 : 503,
      contentType: "application/json",
      body: JSON.stringify(scenario.accepted
        ? { id: 987654, title: "Upgrade race recording" }
        : { message: "Temporary upload failure" }),
    });
  });
  if (scenario.media === "microphone") {
    await prepareRecordingInput(page, browserName);
  }
  await page.goto("/record");
  if (scenario.media === "audio-file") {
    await page.getByTestId("input-file-upload").setInputFiles({
      name: scenario.title,
      mimeType: "audio/webm",
      buffer: Buffer.from(scenario.bytes),
    });
  } else if (scenario.media === "microphone") {
    await page.getByTestId("button-record").click();
    await expect(page.getByTestId("text-timer")).not.toHaveText("00:00");
    await page.getByTestId("button-record").click();
  } else {
    await page.getByTestId("tab-video").click();
    await page.getByTestId("input-video-upload").setInputFiles({
      name: scenario.title,
      mimeType: "video/mp4",
      buffer: Buffer.from(scenario.bytes),
    });
  }

  await expect.poll(() => page.evaluate(() => {
    const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
    return race.pruneReadPending;
  })).toBe(true);
  const backupId = await page.evaluate(() => {
    const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
    return race.backupId as string;
  });
  expect(backupId).toBeTruthy();

  const newerTab = await page.context().newPage();
  await newerTab.goto("/auth");
  await newerTab.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 2);
      request.onupgradeneeded = () => request.result.createObjectStore("future_metadata");
      request.onblocked = () => reject(new Error("Upgrade was blocked by the uploading tab"));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
  });
  await page.evaluate(() => {
    const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
    race.upgradeComplete = true;
  });
  await page.evaluate(() => (Reflect.get(window, "__releasePruneRead") as () => void)());

  await expect(page.getByText(scenario.successText, { exact: true })).toBeVisible();
  if (scenario.accepted) {
    await expect(page.getByText("Error uploading file", { exact: true })).toHaveCount(0);
  }
  expect(uploadAttempts).toBe(1);
  await expect(page.getByTestId("backup-database-read-only")).toBeVisible();
  let downloadedOriginal: Buffer;
  if (scenario.accepted) {
    await page.getByTestId("header-nav-timeline").click();
    const timelineEntryPoint = page.getByTestId("button-pending-uploads");
    await expect(timelineEntryPoint).toHaveText("Pending uploads (1)");
    await timelineEntryPoint.click();
    const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    const pendingBackup = dialog.getByTestId(`pending-backup-${backupId}`);
    await expect(pendingBackup).toBeVisible();
    await expect(dialog.getByTestId(`button-retry-${backupId}`)).toBeDisabled();
    await expect(dialog.getByTestId(`button-download-${backupId}`)).toBeEnabled();
    const downloadPromise = page.waitForEvent("download");
    await dialog.getByTestId(`button-download-${backupId}`).click();
    const download = await downloadPromise;
    downloadedOriginal = await readFile((await download.path())!);
  } else {
    const pendingBackup = page.getByTestId(`pending-backup-${backupId}`);
    await expect(pendingBackup).toBeVisible();
    await expect(page.getByTestId(`button-download-${backupId}`)).toBeEnabled();
    const downloadPromise = page.waitForEvent("download");
    await page.getByTestId(`button-download-${backupId}`).click();
    const download = await downloadPromise;
    downloadedOriginal = await readFile((await download.path())!);
  }
  const expectedBytes = scenario.media === "microphone" ? uploadedBytes : Buffer.from(scenario.bytes);
  expect(uploadedBytes?.length).toBeGreaterThan(0);
  expect(uploadedBytes).toEqual(expectedBytes);
  expect(downloadedOriginal).toEqual(expectedBytes);
  expect(uploadAttempts).toBe(1);

  const after = await snapshotDatabase(page);
  expect(after.version).toBe(2);
  expect(after.stores).toContain("future_metadata");
  for (const oldRecord of before.records) {
    expect(after.records.find(record => record.id === oldRecord.id)).toEqual(oldRecord);
  }
  expect(after.records).toHaveLength(before.records.length + 1);
  const savedRecord = after.records.find(record => record.id === backupId);
  expect(savedRecord).toMatchObject({
    ownerId,
    title: scenario.title,
    type: scenario.type,
    synced: false,
    blob: { size: expectedBytes?.length },
  });
  expect((savedRecord?.blob as { type?: string }).type).toMatch(scenario.type === "video" ? /^video\// : /^audio\//);
  const transactionAttempts = await page.evaluate(() => {
    const race = Reflect.get(window, "__pruneRace") as Record<string, unknown>;
    return {
      oldVersionWriteAttempts: race.oldVersionWriteAttempts,
      upgradedVersionWriteAttempts: race.upgradedVersionWriteAttempts,
    };
  });
  expect(transactionAttempts).toEqual({ oldVersionWriteAttempts: 0, upgradedVersionWriteAttempts: 0 });
});
}

for (const kind of ["missing", "wrong-key"] as const) {
  test(`incompatible newer databases preserve media and retry failed opens: ${kind}`, { tag: "@cross-browser" }, async ({ page }) => {
    await page.addInitScript(() => {
      let attempts = 0;
      const open = IDBFactory.prototype.open;
      Object.defineProperty(window, "__backupOpenAttempts", { get: () => attempts });
      IDBFactory.prototype.open = function(name, version) {
        if (name === "hearmeout_backup" && version === 1) attempts += 1;
        return version === undefined ? open.call(this, name) : open.call(this, name, version);
      };
    });
    await page.goto("/auth");
    await registerAccount(page, newTestAccount(`incompatible-${kind}`));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await seedDatabase(page, ownerId, 2, kind);
    const storeName = kind === "missing" ? "future_recordings" : "recordings";
    const before = await snapshotDatabase(page, storeName);
    await page.goto("/record");
    const warning = page.getByTestId("pending-backups-load-error");
    await expect(warning).toContainText("cannot read the saved recording database format");
    await expect(warning.getByRole("button", { name: "Reload app", exact: true })).toBeVisible();
    const attempts = await page.evaluate(() => Reflect.get(window, "__backupOpenAttempts"));
    await warning.getByRole("button", { name: "Try again", exact: true }).click();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "__backupOpenAttempts"))).toBeGreaterThan(attempts);
    await expect(warning).toContainText("Do not clear browser data");
    await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    expect(await snapshotDatabase(page, storeName)).toEqual(before);
  });
}

test("a live database upgrade closes old connections and preserves recoverable media", { tag: "@cross-browser" }, async ({ page }) => {
  await page.goto("/auth");
  await registerAccount(page, newTestAccount("live-backup-upgrade"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await seedDatabase(page, ownerId, 1, "readable");
  const before = await snapshotDatabase(page);
  await page.goto("/record");
  await expect(page.getByTestId("button-retry-future")).toBeEnabled();
  const newerTab = await page.context().newPage();
  await newerTab.goto("/auth");
  await newerTab.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 2);
      request.onupgradeneeded = () => request.result.createObjectStore("future_metadata");
      request.onblocked = () => reject(new Error("Older app connection blocked the upgrade"));
      request.onerror = () => reject(request.error);
      request.onsuccess = () => { request.result.close(); resolve(); };
    });
  });
  await expect(page.getByTestId("backup-database-read-only")).toBeVisible();
  await expect(page.getByTestId("button-retry-future")).toBeDisabled();
  await expect(page.getByTestId("button-discard-future")).toBeDisabled();
  await expect(page.getByTestId("button-download-future")).toBeEnabled();
  const after = await snapshotDatabase(page);
  expect(after.version).toBe(2);
  expect(after.records).toEqual(before.records);
  expect(after.stores).toContain("future_metadata");
});
