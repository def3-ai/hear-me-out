import { readFile } from "node:fs/promises";
import type { Page } from "@playwright/test";
import { test, expect, registerAccount, newTestAccount } from "./fixtures";

async function seedBackups(page: Page, ownerId: string, mode: "mixed" | "retention") {
  await page.evaluate(async ({ ownerId, mode }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 1);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (database.objectStoreNames.contains("recordings")) return;
        const store = database.createObjectStore("recordings", { keyPath: "id" });
        store.createIndex("serverId", "serverId", { unique: false });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("type", "type", { unique: false });
        store.createIndex("synced", "synced", { unique: false });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const base = {
      ownerId,
      title: "Healthy saved recording",
      blob: new Blob(["healthy-original-audio"], { type: "audio/webm" }),
      type: "audio",
      createdAt: new Date(),
      synced: false,
    };
    const entries = mode === "mixed" ? [
      { ...base, id: "healthy" },
      { ...base, id: "bad-date", title: "Damaged date", createdAt: "not-a-date" },
      { ...base, id: "bad-title", title: { invalid: true } },
      { ...base, id: "bad-media", title: "Missing media", blob: "not-a-blob" },
      { ...base, id: "empty-media", title: "Empty media", blob: new Blob([]) },
      { ...base, id: "bad-status", title: "Invalid status", synced: "false" },
      { ...base, id: "bad-reference", title: "Invalid reference", serverId: "wrong" },
      { ...base, id: 123, title: "Invalid identifier", type: "unknown" },
      { ...base, id: "unknown-media", title: "Unknown media", blob: new Blob(["unknown-media-original"]), type: "unknown" },
      { ...base, id: "foreign-damage", ownerId: "another-account", title: "Private foreign recording", createdAt: "bad" },
      { ...base, id: "unowned-damage", ownerId: undefined, title: "Private unowned recording", blob: null },
    ] : [
      ...Array.from({ length: 22 }, (_, index) => ({
        ...base,
        id: `retention-${index}`,
        title: `Synced backup ${index}`,
        synced: true,
        serverId: index + 1,
        createdAt: new Date(2020, 0, index + 1),
      })),
      { ...base, id: "damaged-synced", title: "Damaged synced backup", synced: true, createdAt: { invalid: true } },
    ];
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("recordings", "readwrite");
      for (const entry of entries) transaction.objectStore("recordings").put(entry);
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
    window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
  }, { ownerId, mode });
}

async function storedBackupSummary(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const records = await new Promise<any[]>((resolve, reject) => {
      const request = db.transaction("recordings", "readonly").objectStore("recordings").getAll();
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    db.close();
    return Promise.all(records.map(async record => ({
      id: record.id,
      ownerId: record.ownerId,
      title: record.title,
      createdAt: record.createdAt,
      type: record.type,
      synced: record.synced,
      serverId: record.serverId,
      mediaIsBlob: record.blob instanceof Blob,
      mediaSize: record.blob instanceof Blob ? record.blob.size : null,
      mediaBytes: record.blob instanceof Blob
        ? Array.from(new Uint8Array(await record.blob.arrayBuffer()))
        : null,
    })));
  });
}

test("healthy backups remain recoverable beside damaged owned entries", async ({ page }) => {
  const pageErrors: string[] = [];
  page.on("pageerror", error => pageErrors.push(error.message));
  await registerAccount(page, newTestAccount("damaged-mixed"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await page.goto("/record");
  await seedBackups(page, ownerId, "mixed");

  const healthy = page.getByTestId("pending-backup-healthy");
  const warnings = page.locator('[data-testid^="damaged-backup-"]');
  await expect(warnings).toHaveCount(8);
  await expect(warnings.getByRole("button", { name: "Download saved media" })).toHaveCount(6);
  await expect(warnings.getByRole("button", { name: "Retry" })).toHaveCount(0);
  await expect(warnings.filter({ hasText: "Missing media" }).getByRole("button")).toHaveCount(0);
  await expect(warnings.filter({ hasText: "Empty media" }).getByRole("button")).toHaveCount(0);
  await expect(page.getByText(/Private foreign recording|Private unowned recording/)).toHaveCount(0);
  const before = await storedBackupSummary(page);

  for (const issue of [
    "recording identifier is invalid",
    "recording title is invalid",
    "Unknown media",
  ]) {
    const damagedRecord = warnings.filter({ hasText: issue });
    const rescueDownloadPromise = page.waitForEvent("download");
    await damagedRecord.getByRole("button", { name: "Download saved media" }).click();
    const rescueDownload = await rescueDownloadPromise;
    expect(rescueDownload.suggestedFilename()).toBe("saved-recording.bin");
    const expectedBytes = issue === "Unknown media"
      ? Buffer.from("unknown-media-original")
      : Buffer.from("healthy-original-audio");
    expect(await readFile((await rescueDownload.path())!)).toEqual(expectedBytes);
  }

  await expect(warnings.getByRole("button", { name: "Retry" })).toHaveCount(0);

  const downloadPromise = page.waitForEvent("download");
  await healthy.getByRole("button", { name: "Download Healthy saved recording", exact: true }).click();
  const download = await downloadPromise;
  expect(await readFile((await download.path())!)).toEqual(Buffer.from("healthy-original-audio"));
  await healthy.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(healthy).toHaveCount(0);
  await expect(warnings).toHaveCount(8);
  const after = await storedBackupSummary(page);
  expect(after.filter(record => record.id !== "healthy")).toEqual(before.filter(record => record.id !== "healthy"));
  expect(after.find(record => record.id === "healthy")?.synced).toBe(true);

  await page.goto("/timeline");
  const entryPoint = page.getByTestId("button-pending-uploads");
  await expect(entryPoint).toHaveText("Saved recordings need attention");
  await entryPoint.click();
  const dialog = page.getByRole("dialog", { name: "Saved recordings need attention", exact: true });
  await expect(dialog.locator('[data-testid^="damaged-backup-"]')).toHaveCount(8);
  await expect(dialog.getByText(/Private foreign recording|Private unowned recording/)).toHaveCount(0);
  await page.reload();
  await expect(entryPoint).toHaveText("Saved recordings need attention");
  await registerAccount(page, newTestAccount("damaged-other-owner"));
  await page.goto("/record");
  await expect(page.locator('[data-testid^="damaged-backup-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
  expect((await storedBackupSummary(page)).map(record => record.id)).toEqual(after.map(record => record.id));
  expect(pageErrors).toEqual([]);
});

for (const transport of [
  { name: "BroadcastChannel", disableBroadcastChannel: false },
  { name: "storage-event fallback", disableBroadcastChannel: true },
]) {
  test(`keeps recording details out of ${transport.name} notifications`, { tag: "@cross-browser" }, async ({ page }) => {
    await page.context().addInitScript(({ disableBroadcastChannel }) => {
      type SignalProbe = {
        broadcastPosts: Array<{ channel: string; data: unknown }>;
        storageWrites: Array<{ key: string; value: string }>;
        storageEvents: Array<{ key: string | null; newValue: string | null }>;
      };
      const probe: SignalProbe = {
        broadcastPosts: [],
        storageWrites: [],
        storageEvents: [],
      };
      (window as Window & { __e2eBackupSignalProbe?: SignalProbe }).__e2eBackupSignalProbe = probe;
      const signalKey = "hearmeout:local-backups:signal";

      if (disableBroadcastChannel) {
        Object.defineProperty(window, "BroadcastChannel", {
          configurable: true,
          value: undefined,
        });
      } else if (typeof window.BroadcastChannel !== "undefined") {
        const originalPostMessage = window.BroadcastChannel.prototype.postMessage;
        Object.defineProperty(window.BroadcastChannel.prototype, "postMessage", {
          configurable: true,
          value: function(this: BroadcastChannel, data: unknown) {
            probe.broadcastPosts.push({ channel: this.name, data });
            originalPostMessage.call(this, data);
          },
        });
      }

      const originalSetItem = Storage.prototype.setItem;
      Object.defineProperty(Storage.prototype, "setItem", {
        configurable: true,
        value: function(this: Storage, key: string, value: string) {
          if (this === window.localStorage && key === signalKey) {
            probe.storageWrites.push({ key, value });
          }
          return originalSetItem.call(this, key, value);
        },
      });
      window.addEventListener("storage", event => {
        if (event.key === signalKey) {
          probe.storageEvents.push({ key: event.key, newValue: event.newValue });
        }
      });
    }, { disableBroadcastChannel: transport.disableBroadcastChannel });

    const title = "Private cross-tab recording title";
    const mediaText = "private-cross-tab-recording-bytes";
    const mediaBytes = Buffer.from(mediaText);
    await registerAccount(page, newTestAccount(`backup-signal-${transport.disableBroadcastChannel ? "storage" : "broadcast"}`));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/timeline");
    const entryPoint = page.getByTestId("button-pending-uploads");
    await expect(entryPoint).toHaveCount(0);

    const recordingTab = await page.context().newPage();
    await recordingTab.goto("/record");
    const backupId = await recordingTab.evaluate(async ({ ownerId, title, mediaText }) => {
      const modulePath = "/src/lib/localBackup.ts";
      const localBackup = await import(modulePath);
      return localBackup.saveLocalBackup(
        new Blob([mediaText], { type: "audio/webm" }),
        title,
        "audio",
        ownerId,
      );
    }, { ownerId, title, mediaText });

    await expect(entryPoint).toHaveText("Pending uploads (1)");
    if (transport.disableBroadcastChannel) {
      await expect.poll(() => page.evaluate(() => {
        const probe = (window as Window & { __e2eBackupSignalProbe?: { storageEvents: unknown[] } }).__e2eBackupSignalProbe;
        return probe?.storageEvents.length ?? 0;
      })).toBe(1);
      const [write] = await recordingTab.evaluate(() =>
        (window as Window & { __e2eBackupSignalProbe?: { storageWrites: Array<{ key: string; value: string }> } })
          .__e2eBackupSignalProbe?.storageWrites ?? []
      );
      const [event] = await page.evaluate(() =>
        (window as Window & { __e2eBackupSignalProbe?: { storageEvents: Array<{ key: string | null; newValue: string | null }> } })
          .__e2eBackupSignalProbe?.storageEvents ?? []
      );
      expect(write.key).toBe("hearmeout:local-backups:signal");
      expect(write.value).toMatch(/^\d+-[a-z0-9]+$/);
      expect(event).toEqual({ key: write.key, newValue: write.value });
      expect(write.value).not.toContain(title);
      expect(write.value).not.toContain(ownerId);
      expect(write.value).not.toContain(mediaText);
    } else {
      await expect.poll(() => recordingTab.evaluate(() => {
        const probe = (window as Window & { __e2eBackupSignalProbe?: { broadcastPosts: unknown[] } }).__e2eBackupSignalProbe;
        return probe?.broadcastPosts.length ?? 0;
      })).toBe(1);
      const messages = await recordingTab.evaluate(() =>
        (window as Window & { __e2eBackupSignalProbe?: { broadcastPosts: Array<{ channel: string; data: unknown }> } })
          .__e2eBackupSignalProbe?.broadcastPosts ?? []
      );
      expect(messages).toEqual([{ channel: "hearmeout:local-backups", data: "changed" }]);
      const serialized = JSON.stringify(messages);
      expect(serialized).not.toContain(title);
      expect(serialized).not.toContain(ownerId);
      expect(serialized).not.toContain(mediaText);
    }

    await entryPoint.click();
    const dialog = page.getByRole("dialog", { name: "Pending uploads", exact: true });
    const pending = dialog.getByTestId(`pending-backup-${backupId}`);
    await expect(pending).toContainText(title);
    const records = await storedBackupSummary(page);
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      id: backupId,
      ownerId,
      title,
      mediaIsBlob: true,
      mediaSize: mediaBytes.length,
      mediaBytes: Array.from(mediaBytes),
    });
    await recordingTab.close();
  });
}

for (const transport of [
  { name: "BroadcastChannel", disableBroadcastChannel: false },
  { name: "storage fallback", disableBroadcastChannel: true },
]) {
  test(`refreshes damaged-record warnings across tabs with ${transport.name}`, { tag: "@cross-browser" }, async ({ page }) => {
    if (transport.disableBroadcastChannel) {
      await page.context().addInitScript(() => {
        Object.defineProperty(window, "BroadcastChannel", {
          configurable: true,
          value: undefined,
        });
      });
    }

    await registerAccount(page, newTestAccount(`damaged-cross-tab-${transport.disableBroadcastChannel ? "storage" : "broadcast"}`));
    await page.goto("/timeline");
    const timelineEntryPoint = page.getByTestId("button-pending-uploads");
    await expect(timelineEntryPoint).toHaveCount(0);

    const recordingTab = await page.context().newPage();
    await recordingTab.goto("/record");
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    const originalCreatedAt = "2024-03-12T15:30:00.000Z";
    const originalMedia = Buffer.from("timeline-transition-original-media");
    await recordingTab.evaluate(async (ownerId) => {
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
            id: "damaged_cross_tab_one",
            ownerId,
            title: "Timeline transition memory",
            blob: new Blob(["timeline-transition-original-media"], { type: "audio/webm" }),
            type: "audio",
            createdAt: new Date("2024-03-12T15:30:00.000Z"),
            synced: false,
        });
        store.put({
            id: "damaged_cross_tab_foreign",
            ownerId: "another-account",
            title: "Private foreign recording",
            blob: new Blob(["foreign-private-media"], { type: "audio/webm" }),
            type: "audio",
            createdAt: "not-a-date",
            synced: false,
          });
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () => reject(transaction.error);
      });
      db.close();
      window.dispatchEvent(new Event("hearmeout:local-backups-changed"));
    }, ownerId);

    const signalTimelineTab = async () => {
      await recordingTab.evaluate(useStorageFallback => {
        if (useStorageFallback) {
          localStorage.setItem("hearmeout:local-backups:signal", `${Date.now()}-${crypto.randomUUID()}`);
          return;
        }
        const channel = new BroadcastChannel("hearmeout:local-backups");
        const testWindow = window as Window & { __e2eBackupSignalChannels?: BroadcastChannel[] };
        (testWindow.__e2eBackupSignalChannels ??= []).push(channel);
        channel.postMessage("changed");
      }, transport.disableBroadcastChannel);
    };
    const mutateBackup = async (
      mutation: "damage-date" | "empty-media" | "non-blob-media" | "restore-media" | "repair-date",
    ) => {
      await recordingTab.evaluate(async ({ mutation, originalCreatedAt }) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open("hearmeout_backup", 1);
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const existing = await new Promise<any>((resolve, reject) => {
          const request = db.transaction("recordings", "readonly").objectStore("recordings").get("damaged_cross_tab_one");
          request.onsuccess = () => resolve(request.result);
          request.onerror = () => reject(request.error);
        });
        const preservedBlob =
          existing?.blob instanceof Blob && (mutation === "damage-date" || mutation === "repair-date")
            ? new Blob([await existing.blob.arrayBuffer()], { type: existing.blob.type })
            : undefined;
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction("recordings", "readwrite");
          const store = transaction.objectStore("recordings");
          const request = store.get("damaged_cross_tab_one");
          request.onsuccess = () => {
            const record = request.result;
            if (preservedBlob) record.blob = preservedBlob;
            if (mutation === "damage-date") record.createdAt = "not-a-date";
            if (mutation === "empty-media") record.blob = new Blob([]);
            if (mutation === "non-blob-media") record.blob = "not-a-blob";
            if (mutation === "restore-media") {
              record.blob = new Blob(["timeline-transition-original-media"], { type: "audio/webm" });
            }
            if (mutation === "repair-date") record.createdAt = new Date(originalCreatedAt);
            store.put(record);
          };
          transaction.oncomplete = () => resolve();
          transaction.onerror = () => reject(transaction.error);
          transaction.onabort = () => reject(transaction.error);
        });
        db.close();
      }, { mutation, originalCreatedAt });
      await signalTimelineTab();
    };

    // A healthy pending recording first appears in Timeline after the cross-tab signal.
    await signalTimelineTab();
    await expect(timelineEntryPoint).toHaveText("Pending uploads (1)");
    await timelineEntryPoint.click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toHaveAccessibleName("Pending uploads");
    const pending = dialog.getByTestId("pending-backup-damaged_cross_tab_one");
    await expect(pending).toBeVisible();
    await expect(dialog.getByText("Private foreign recording")).toHaveCount(0);
    const before = await storedBackupSummary(page);

    await mutateBackup("damage-date");
    await expect(timelineEntryPoint).toHaveText("Saved recordings need attention");
    await expect(dialog).toHaveAccessibleName("Saved recordings need attention");
    const warnings = dialog.locator('[data-testid^="damaged-backup-"]');
    const damagedRecord = warnings.filter({ hasText: "Timeline transition memory" });
    await expect(damagedRecord).toBeVisible();
    await expect(dialog.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
    await expect(dialog.getByText("Private foreign recording")).toHaveCount(0);
    await expect(damagedRecord.getByRole("button", { name: "Download saved media" })).toBeVisible();
    const damaged = await storedBackupSummary(page);
    expect(damaged.find(record => record.id === "damaged_cross_tab_one")?.mediaBytes)
      .toEqual(before.find(record => record.id === "damaged_cross_tab_one")?.mediaBytes);

    for (const invalidMedia of ["empty-media", "non-blob-media"] as const) {
      await mutateBackup(invalidMedia);
      await expect(damagedRecord).toContainText("saved media is missing or empty");
      await expect(damagedRecord.getByRole("button", { name: "Download saved media" })).toHaveCount(0);
      await expect(dialog.getByText("Private foreign recording")).toHaveCount(0);
    }

    await mutateBackup("restore-media");
    const rescueDownloadButton = damagedRecord.getByRole("button", { name: "Download saved media" });
    await expect(rescueDownloadButton).toBeEnabled();
    const rescueDownloadPromise = page.waitForEvent("download");
    await rescueDownloadButton.click();
    const rescueDownload = await rescueDownloadPromise;
    expect(rescueDownload.suggestedFilename()).toMatch(/^saved-recording\.(bin|webm)$/);
    expect(await readFile((await rescueDownload.path())!)).toEqual(originalMedia);
    await expect(dialog.getByText("Private foreign recording")).toHaveCount(0);

    await mutateBackup("repair-date");
    await expect(timelineEntryPoint).toHaveText("Pending uploads (1)");
    await expect(dialog).toHaveAccessibleName("Pending uploads");
    await expect(warnings).toHaveCount(0);
    const repaired = dialog.getByTestId("pending-backup-damaged_cross_tab_one");
    await expect(repaired).toBeVisible();
    await expect(dialog.getByTestId("button-download-damaged_cross_tab_one")).toBeEnabled();
    await expect(dialog.getByTestId("button-retry-damaged_cross_tab_one")).toBeEnabled();
    await expect(dialog.getByTestId("button-discard-damaged_cross_tab_one")).toBeEnabled();
    await expect(dialog.getByText("Private foreign recording")).toHaveCount(0);

    const downloadPromise = page.waitForEvent("download");
    await dialog.getByTestId("button-download-damaged_cross_tab_one").click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe("Timeline transition memory.webm");
    expect(await readFile((await download.path())!)).toEqual(originalMedia);

    const after = await storedBackupSummary(page);
    expect(after.some(record => record.id === "damaged_cross_tab_one")).toBe(true);
    expect(after).toEqual(before);
  });
}

test("revalidates ownership and media before downloading damaged backups", async ({ page }) => {
  await registerAccount(page, newTestAccount("damaged-download-recheck"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await page.goto("/record");
  await seedBackups(page, ownerId, "mixed");
  const warnings = page.locator('[data-testid^="damaged-backup-"]');
  const damagedDate = warnings.filter({ hasText: "Damaged date" });
  const damagedTitle = warnings.filter({ hasText: "recording title is invalid" });
  const damagedReference = warnings.filter({ hasText: "Invalid reference" });
  await expect(damagedDate.getByRole("button", { name: /Download/ })).toBeVisible();
  await expect(damagedTitle.getByRole("button", { name: /Download/ })).toBeVisible();
  await expect(damagedReference.getByRole("button", { name: /Download/ })).toBeVisible();

  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("hearmeout_backup", 1);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const transaction = db.transaction("recordings", "readwrite");
      const store = transaction.objectStore("recordings");
      const dateRecord = store.get("bad-date");
      dateRecord.onsuccess = () => {
        dateRecord.result.ownerId = "different-account";
        store.put(dateRecord.result);
      };
      const titleRecord = store.get("bad-title");
      titleRecord.onsuccess = () => {
        titleRecord.result.blob = new Blob([]);
        store.put(titleRecord.result);
      };
      store.delete("bad-reference");
      transaction.oncomplete = () => resolve();
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
    db.close();
  });

  let downloadCount = 0;
  page.on("download", () => downloadCount++);
  await damagedDate.getByRole("button", { name: /Download/ }).click();
  await expect(page.getByText("Download failed", { exact: true })).toBeVisible();
  await damagedTitle.getByRole("button", { name: /Download/ }).click();
  await expect(page.getByText("Download failed", { exact: true })).toBeVisible();
  await damagedReference.getByRole("button", { name: /Download/ }).click();
  await expect(page.getByText("Download failed", { exact: true })).toBeVisible();
  expect(downloadCount).toBe(0);
});

for (const identityFailure of [
  { name: "an error response", status: 500 },
  { name: "an unauthenticated response", status: 401 },
]) {
  test(`keeps damaged media private when the account check returns ${identityFailure.name}, then allows retry`, async ({ page }) => {
    await registerAccount(page, newTestAccount(`damaged-download-identity-${identityFailure.status}`));
    const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
    await page.goto("/record");
    await seedBackups(page, ownerId, "mixed");

    const damagedRecord = page.locator('[data-testid^="damaged-backup-"]').filter({ hasText: "Damaged date" });
    await expect(damagedRecord.getByRole("button", { name: "Download saved media" })).toBeVisible();
    const before = await storedBackupSummary(page);

    await page.evaluate(() => {
      const originalGet = IDBObjectStore.prototype.get;
      let shouldPauseRead = true;
      const deferredRequest: {
        result?: unknown;
        onsuccess?: ((event: Event) => void) | null;
        onerror?: ((event: Event) => void) | null;
      } = {};
      Object.defineProperty(window, "__damagedRescueReadReady", { configurable: true, writable: true, value: false });
      Object.defineProperty(window, "__releaseDamagedRescueRead", {
        configurable: true,
        value: () => deferredRequest.onsuccess?.(new Event("success")),
      });
      IDBObjectStore.prototype.get = function(key: IDBValidKey) {
        const request = originalGet.call(this, key);
        if (
          !shouldPauseRead ||
          this.transaction?.db?.name !== "hearmeout_backup" ||
          this.name !== "recordings" ||
          key !== "bad-date"
        ) {
          return request;
        }
        shouldPauseRead = false;
        request.addEventListener("success", event => {
          event.stopImmediatePropagation();
          deferredRequest.result = request.result;
          Reflect.set(window, "__damagedRescueReadReady", true);
        }, { once: true });
        return deferredRequest as unknown as IDBRequest;
      };
    });

    let failNextIdentityCheck = false;
    await page.route("**/api/auth/user", async route => {
      if (!failNextIdentityCheck) {
        await route.continue();
        return;
      }
      failNextIdentityCheck = false;
      await route.fulfill({
        status: identityFailure.status,
        contentType: "application/json",
        body: JSON.stringify({ message: "Identity check unavailable" }),
      });
    });

    let downloadCount = 0;
    page.on("download", () => { downloadCount += 1; });
    await damagedRecord.getByRole("button", { name: "Download saved media" }).click();
    await expect.poll(() => page.evaluate(() => Reflect.get(window, "__damagedRescueReadReady"))).toBe(true);

    failNextIdentityCheck = true;
    const failedIdentityCheck = page.waitForResponse(response =>
      response.url().endsWith("/api/auth/user") &&
      response.request().method() === "GET" &&
      response.status() === identityFailure.status,
    );
    await page.evaluate(() => (Reflect.get(window, "__releaseDamagedRescueRead") as () => void)());
    await failedIdentityCheck;
    const noDownloadAfterFailedCheck = page.waitForEvent("download", { timeout: 1_000 })
      .then(() => false, () => true);
    expect(await noDownloadAfterFailedCheck).toBe(true);
    expect(downloadCount).toBe(0);
    expect(await storedBackupSummary(page)).toEqual(before);

    const successfulIdentityCheck = page.waitForResponse(async response => {
      if (
        !response.url().endsWith("/api/auth/user") ||
        response.request().method() !== "GET" ||
        !response.ok()
      ) {
        return false;
      }
      return (await response.json()).id === ownerId;
    });
    const rescueDownloadPromise = page.waitForEvent("download");
    await damagedRecord.getByRole("button", { name: "Download saved media" }).click();
    await successfulIdentityCheck;
    const rescueDownload = await rescueDownloadPromise;
    expect(rescueDownload.suggestedFilename()).toBe("saved-recording.bin");
    expect(await readFile((await rescueDownload.path())!)).toEqual(Buffer.from("healthy-original-audio"));
    expect(downloadCount).toBe(1);
    expect(await storedBackupSummary(page)).toEqual(before);
  });
}

test("does not download damaged media if the account changes while the rescue read is pending", { tag: "@cross-browser" }, async ({ page, browser }) => {
  test.setTimeout(90_000);
  const secondAccount = newTestAccount("damaged-download-stranger");
  const accountSetupPage = await browser.newPage();
  await registerAccount(accountSetupPage, secondAccount);
  const secondOwnerId = (await accountSetupPage.request.get("/api/auth/user").then(response => response.json())).id;
  await accountSetupPage.close();

  const firstAccount = newTestAccount("damaged-download-owner");
  await registerAccount(page, firstAccount);
  const firstOwnerId = (await page.request.get("/api/auth/user").then(response => response.json())).id;
  await page.goto("/record");
  await seedBackups(page, firstOwnerId, "mixed");
  const warnings = page.locator('[data-testid^="damaged-backup-"]');
  const ownedDamagedRecording = warnings.filter({ hasText: "Damaged date" });
  const before = await storedBackupSummary(page);

  await page.evaluate(() => {
    const originalGet = IDBObjectStore.prototype.get;
    const deferredRequest: {
      result?: unknown;
      onsuccess?: ((event: Event) => void) | null;
      onerror?: ((event: Event) => void) | null;
    } = {};
    Object.defineProperty(window, "__damagedRescueReadReady", { configurable: true, writable: true, value: false });
    Object.defineProperty(window, "__releaseDamagedRescueRead", {
      configurable: true,
      value: () => deferredRequest.onsuccess?.(new Event("success")),
    });
    IDBObjectStore.prototype.get = function(key: IDBValidKey) {
      const request = originalGet.call(this, key);
      if (this.transaction?.db?.name !== "hearmeout_backup" || this.name !== "recordings" || key !== "bad-date") {
        return request;
      }
      request.addEventListener("success", event => {
        event.stopImmediatePropagation();
        deferredRequest.result = request.result;
        Reflect.set(window, "__damagedRescueReadReady", true);
      }, { once: true });
      return deferredRequest as unknown as IDBRequest;
    };
  });

  let downloadCount = 0;
  page.on("download", () => { downloadCount += 1; });
  await ownedDamagedRecording.getByRole("button", { name: "Download saved media" }).click();
  await expect.poll(() => page.evaluate(() => Reflect.get(window, "__damagedRescueReadReady"))).toBe(true);

  // Unmount the original recovery component before another tab changes the session.
  await page.getByTestId("header-nav-profile").click();
  await expect(page.getByTestId("text-user-email")).toHaveText(firstAccount.email);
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
  expect((await page.request.get("/api/auth/user").then(response => response.json())).id).toBe(secondOwnerId);

  const accountRecheck = page.waitForResponse(async response => {
    if (!response.url().endsWith("/api/auth/user") || response.request().method() !== "GET" || !response.ok()) return false;
    return (await response.json()).id === secondOwnerId;
  });
  const noDownloadForPreviousAccount = page.waitForEvent("download", { timeout: 1_000 })
    .then(() => false, () => true);
  await page.evaluate(() => (Reflect.get(window, "__releaseDamagedRescueRead") as () => void)());
  await accountRecheck;
  expect(await noDownloadForPreviousAccount).toBe(true);
  expect(downloadCount).toBe(0);
  expect(await storedBackupSummary(page)).toEqual(before);

  await page.goto("/record");
  await expect(page.locator('[data-testid^="damaged-backup-"]')).toHaveCount(0);
  await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(0);
});

test("automatic backup pruning preserves damaged synced entries", async ({ page }) => {
  await registerAccount(page, newTestAccount("damaged-retention"));
  const { id: ownerId } = await page.request.get("/api/auth/user").then(response => response.json());
  await page.goto("/record");
  await seedBackups(page, ownerId, "retention");
  const warnings = page.locator('[data-testid^="damaged-backup-"]');
  await expect(warnings).toHaveCount(1);
  const before = await storedBackupSummary(page);

  await page.route("**/api/recordings", async route => {
    if (route.request().method() !== "POST") return route.continue();
    await route.fulfill({
      status: 503,
      contentType: "application/json",
      body: JSON.stringify({ message: "Temporary upload failure" }),
    });
  });
  await page.getByTestId("input-file-upload").setInputFiles({
    name: "fresh-pending.webm",
    mimeType: "audio/webm",
    buffer: Buffer.from("fresh-pending-audio"),
  });
  await expect(page.getByText("Error uploading file", { exact: true })).toBeVisible();
  await expect(page.locator('[data-testid^="pending-backup-"]')).toHaveCount(1);
  await expect(warnings).toHaveCount(1);
  const after = await storedBackupSummary(page);
  expect(after.filter(record => String(record.id).startsWith("retention-"))).toHaveLength(20);
  expect(after.find(record => record.id === "damaged-synced")).toEqual(
    before.find(record => record.id === "damaged-synced"),
  );
});
