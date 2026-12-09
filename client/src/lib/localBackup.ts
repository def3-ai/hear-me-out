const DB_NAME = "hearmeout_backup";
const DB_VERSION = 1;
const RECORDINGS_STORE = "recordings";
const MAX_BACKUPS = 20;

export const LOCAL_BACKUP_UNDO_WINDOW_MS = 10_000;
const LOCAL_BACKUPS_CHANGED_EVENT = "hearmeout:local-backups-changed";
const LOCAL_BACKUPS_BROADCAST_CHANNEL = "hearmeout:local-backups";
const LOCAL_BACKUPS_STORAGE_SIGNAL_KEY = "hearmeout:local-backups:signal";

function createLocalBackupsChannel(): BroadcastChannel | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;

  try {
    return new BroadcastChannel(LOCAL_BACKUPS_BROADCAST_CHANNEL);
  } catch (error) {
    console.warn("BroadcastChannel is unavailable; using storage events for local backup changes:", error);
    return null;
  }
}

const localBackupsChannel = createLocalBackupsChannel();

export interface LocalRecording {
  id: string;
  ownerId?: string;
  serverId?: number;
  title: string;
  blob: Blob;
  type: "audio" | "video";
  createdAt: Date;
  synced: boolean;
  discardedAt?: number;
}

export interface DamagedLocalBackup {
  id: string;
  title: string;
  issues: string[];
  downloadKey?: IDBValidKey;
}

export interface DamagedBackupDownload {
  blob: Blob;
}

function isBackupRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function backupValidationIssues(record: Record<string, unknown>): string[] {
  const issues: string[] = [];
  if (typeof record.id !== "string" || !record.id.trim()) issues.push("The recording identifier is invalid.");
  if (typeof record.ownerId !== "string" || !record.ownerId.trim()) issues.push("The recording owner is missing.");
  if (typeof record.title !== "string") issues.push("The recording title is invalid.");
  if (record.type !== "audio" && record.type !== "video") issues.push("The recording type is invalid.");
  if (typeof record.synced !== "boolean") issues.push("The upload status is invalid.");
  if (!(record.blob instanceof Blob) || record.blob.size === 0) issues.push("The saved media is missing or empty.");
  const date = record.createdAt;
  if (
    !(date instanceof Date || typeof date === "string" || typeof date === "number") ||
    !Number.isFinite(new Date(date).getTime())
  ) {
    issues.push("The recording date is invalid.");
  }
  if (
    record.serverId !== undefined &&
    (typeof record.serverId !== "number" || !Number.isSafeInteger(record.serverId) || record.serverId <= 0)
  ) {
    issues.push("The uploaded recording reference is invalid.");
  }
  if (
    record.discardedAt !== undefined &&
    (typeof record.discardedAt !== "number" || !Number.isFinite(record.discardedAt))
  ) {
    issues.push("The discard status is invalid.");
  }
  return issues;
}

function validatedBackup(value: unknown): LocalRecording | null {
  if (!isBackupRecord(value) || backupValidationIssues(value).length > 0) return null;
  const recording = value as unknown as LocalRecording;
  return { ...recording, createdAt: new Date(recording.createdAt) };
}

function newestBackupsFirst(backups: LocalRecording[]): LocalRecording[] {
  return backups.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

let dbPromise: Promise<IDBDatabase> | null = null;

export const LOCAL_BACKUP_READ_ONLY_MESSAGE =
  "These saved recordings were created by a newer app version. Download them before updating and reloading the app. Local backup changes are disabled to protect your recordings.";

export class LocalBackupCompatibilityError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LocalBackupCompatibilityError";
  }
}

function requireWritableDatabase(db: IDBDatabase): void {
  if (db.version !== DB_VERSION) {
    throw new LocalBackupCompatibilityError(LOCAL_BACKUP_READ_ONLY_MESSAGE);
  }
}

function notifyLocalBackupsChanged(): void {
  window.dispatchEvent(new Event(LOCAL_BACKUPS_CHANGED_EVENT));
  if (localBackupsChannel) {
    try {
      localBackupsChannel.postMessage("changed");
    } catch (error) {
      console.warn("Failed to notify other tabs about a local backup change:", error);
    }
    return;
  }

  try {
    const signal = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    window.localStorage.setItem(LOCAL_BACKUPS_STORAGE_SIGNAL_KEY, signal);
  } catch (error) {
    console.warn("Failed to notify other tabs through local storage:", error);
  }
}

export function subscribeToLocalBackupChanges(listener: () => void): () => void {
  const handleBroadcast = () => listener();
  const handleStorage = (event: StorageEvent) => {
    if (event.key === LOCAL_BACKUPS_STORAGE_SIGNAL_KEY && event.newValue !== null) {
      listener();
    }
  };
  const handleVisibilityChange = () => {
    if (document.visibilityState === "visible") listener();
  };

  window.addEventListener(LOCAL_BACKUPS_CHANGED_EVENT, listener);
  document.addEventListener("visibilitychange", handleVisibilityChange);
  if (localBackupsChannel) {
    localBackupsChannel.addEventListener("message", handleBroadcast);
  } else {
    window.addEventListener("storage", handleStorage);
  }

  return () => {
    window.removeEventListener(LOCAL_BACKUPS_CHANGED_EVENT, listener);
    document.removeEventListener("visibilitychange", handleVisibilityChange);
    if (localBackupsChannel) {
      localBackupsChannel.removeEventListener("message", handleBroadcast);
    } else {
      window.removeEventListener("storage", handleStorage);
    }
  };
}

function openDB(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  let attempt: Promise<IDBDatabase>;
  const openRequest = (version?: number) => new Promise<IDBDatabase>((resolve, reject) => {
    let settled = false;
    const request = version === undefined ? indexedDB.open(DB_NAME) : indexedDB.open(DB_NAME, version);
    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    request.onerror = () => fail(request.error);
    request.onblocked = () => fail(new LocalBackupCompatibilityError(
      "Close other tabs using this app, then try again or reload the updated app. Your saved recordings have not been deleted. Do not clear browser data.",
    ));
    request.onsuccess = () => {
      const db = request.result;
      if (settled) {
        db.close();
        return;
      }
      try {
        if (
          !db.objectStoreNames.contains(RECORDINGS_STORE) ||
          db.transaction(RECORDINGS_STORE, "readonly").objectStore(RECORDINGS_STORE).keyPath !== "id"
        ) {
          throw new LocalBackupCompatibilityError(
            "This app cannot read the saved recording database format. Update the app and reload to recover your recordings. The database has not been changed. Do not clear browser data.",
          );
        }
        db.onversionchange = () => {
          db.close();
          if (dbPromise === attempt) dbPromise = null;
          window.dispatchEvent(new Event(LOCAL_BACKUPS_CHANGED_EVENT));
        };
        settled = true;
        resolve(db);
      } catch (error) {
        db.close();
        fail(error);
      }
    };
    request.onupgradeneeded = event => {
      if (settled || version === undefined || event.oldVersion !== 0) {
        request.transaction?.abort();
        fail(new LocalBackupCompatibilityError(
          "The saved recording database changed while opening. Update and reload the app, then try again. Do not clear browser data.",
        ));
        return;
      }
      const db = request.result;
      if (!db.objectStoreNames.contains(RECORDINGS_STORE)) {
        const store = db.createObjectStore(RECORDINGS_STORE, { keyPath: "id" });
        store.createIndex("serverId", "serverId", { unique: false });
        store.createIndex("createdAt", "createdAt", { unique: false });
        store.createIndex("type", "type", { unique: false });
        store.createIndex("synced", "synced", { unique: false });
      }
    };
  });

  attempt = openRequest(DB_VERSION).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "VersionError") return openRequest();
    throw error;
  });
  dbPromise = attempt;
  void attempt.catch(() => {
    if (dbPromise === attempt) dbPromise = null;
  });
  return attempt;
}

async function pruneOldBackups(): Promise<void> {
  const db = await openDB();
  requireWritableDatabase(db);
  const backups = await getAllLocalBackups(db);
  const syncedBackups = newestBackupsFirst(
    backups.map(validatedBackup).filter((backup): backup is LocalRecording => backup !== null && backup.synced),
  );
  
  if (syncedBackups.length > MAX_BACKUPS) {
    const toDelete = syncedBackups.slice(MAX_BACKUPS);
    for (const backup of toDelete) {
      await removeLocalBackup(backup.id);
    }
  }
}

export async function saveLocalBackup(
  blob: Blob,
  title: string,
  type: "audio" | "video",
  ownerId: string,
  serverId?: number
): Promise<string> {
  try {
    const db = await openDB();
    requireWritableDatabase(db);
    const id = `${type}_${Date.now()}_${Math.random().toString(36).slice(2)}`;
    
    const recording: LocalRecording = {
      id,
      ownerId,
      serverId,
      title,
      blob,
      type,
      createdAt: new Date(),
      synced: !!serverId,
    };

    return new Promise((resolve, reject) => {
      const tx = db.transaction(RECORDINGS_STORE, "readwrite");
      const store = tx.objectStore(RECORDINGS_STORE);
      const request = store.put(recording);
      
      request.onsuccess = async () => {
        try {
          await pruneOldBackups();
        } catch (error) {
          console.warn("Local backup was saved, but optional cleanup could not finish:", error);
        }
        notifyLocalBackupsChanged();
        resolve(id);
      };
      request.onerror = () => reject(request.error);
    });
  } catch (error) {
    console.warn("Failed to save local backup (quota exceeded?):", error);
    throw error;
  }
}

async function readBlobCopyForUpdate(
  db: IDBDatabase,
  id: string,
  ownerId: string,
): Promise<Blob | null> {
  const existing = await new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readonly");
    const request = tx.objectStore(RECORDINGS_STORE).get(id);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  if (
    !isBackupRecord(existing) ||
    existing.ownerId !== ownerId ||
    !(existing.blob instanceof Blob)
  ) {
    return null;
  }
  // WebKit's SQLite IndexedDB can unlink a blob's backing file when an existing
  // record is re-put with the same IndexedDB-backed Blob reference.
  return new Blob([await existing.blob.arrayBuffer()], { type: existing.blob.type });
}

export async function updateLocalBackupServerId(
  localId: string,
  ownerId: string,
  serverId: number
): Promise<void> {
  const db = await openDB();
  requireWritableDatabase(db);
  const blobCopy = await readBlobCopyForUpdate(db, localId, ownerId);
  
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    const store = tx.objectStore(RECORDINGS_STORE);
    const getRequest = store.get(localId);
    
    getRequest.onsuccess = () => {
      const recording = getRequest.result as LocalRecording;
      if (recording?.ownerId === ownerId) {
        recording.serverId = serverId;
        recording.synced = true;
        if (blobCopy) recording.blob = blobCopy;
        const putRequest = store.put(recording);
        putRequest.onsuccess = () => {
          notifyLocalBackupsChanged();
          resolve();
        };
        putRequest.onerror = () => reject(putRequest.error);
      } else {
        resolve();
      }
    };
    getRequest.onerror = () => reject(getRequest.error);
  });
}

async function getAllLocalBackups(database?: IDBDatabase): Promise<unknown[]> {
  const db = database ?? await openDB();
  
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readonly");
    const store = tx.objectStore(RECORDINGS_STORE);
    const request = store.getAll();
    
    request.onsuccess = () => {
      resolve(request.result as unknown[]);
    };
    request.onerror = () => reject(request.error);
  });
}

async function getAllLocalBackupEntries(
  database?: IDBDatabase,
): Promise<Array<{ key: IDBValidKey; record: unknown }>> {
  const db = database ?? await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readonly");
    const store = tx.objectStore(RECORDINGS_STORE);
    const keysRequest = store.getAllKeys();
    const recordsRequest = store.getAll();
    let keys: IDBValidKey[] | null = null;
    let records: unknown[] | null = null;
    let settled = false;

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const finishIfReady = () => {
      if (settled || keys === null || records === null) return;
      if (keys.length !== records.length) {
        fail(new Error("Local recording keys did not match the stored records."));
        return;
      }
      settled = true;
      resolve(records.map((record, index) => ({ key: keys![index], record })));
    };

    keysRequest.onsuccess = () => {
      keys = keysRequest.result;
      finishIfReady();
    };
    keysRequest.onerror = () => fail(keysRequest.error);
    recordsRequest.onsuccess = () => {
      records = recordsRequest.result as unknown[];
      finishIfReady();
    };
    recordsRequest.onerror = () => fail(recordsRequest.error);
    tx.onabort = () => fail(tx.error);
    tx.onerror = () => fail(tx.error);
  });
}

export async function getLocalBackups(ownerId: string, type?: "audio" | "video"): Promise<LocalRecording[]> {
  const { backups } = await getLocalBackupInventory(ownerId);
  return backups.filter(backup => !type || backup.type === type);
}

export async function getLocalBackupInventory(ownerId: string): Promise<{
  backups: LocalRecording[];
  damagedBackups: DamagedLocalBackup[];
  readOnly: boolean;
}> {
  const backups: LocalRecording[] = [];
  const damagedBackups: DamagedLocalBackup[] = [];
  const db = await openDB();
  const entries = await getAllLocalBackupEntries(db);
  const expiredDiscards: LocalRecording[] = [];
  entries.forEach(({ key, record }, index) => {
    if (!isBackupRecord(record) || record.ownerId !== ownerId) return;
    const validated = validatedBackup(record);
    if (validated) {
      if (validated.discardedAt !== undefined) {
        if (Date.now() >= validated.discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS) {
          expiredDiscards.push(validated);
        }
        return;
      }
      backups.push(validated);
    } else {
      damagedBackups.push({
        id: `damaged-${index}`,
        title: typeof record.title === "string" && record.title.trim() ? record.title : "Saved recording",
        issues: backupValidationIssues(record),
        ...(record.blob instanceof Blob && record.blob.size > 0 ? { downloadKey: key } : {}),
      });
    }
  });
  const readOnly = db.version !== DB_VERSION;
  if (!readOnly) {
    for (const backup of expiredDiscards) {
      await purgeExpiredDiscardedBackup(backup.id, ownerId, backup.discardedAt!);
    }
  }
  return { backups: newestBackupsFirst(backups), damagedBackups, readOnly };
}

export async function getLocalBackup(id: string, ownerId: string): Promise<LocalRecording | null> {
  const db = await openDB();
  
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readonly");
    const store = tx.objectStore(RECORDINGS_STORE);
    const request = store.get(id);
    
    request.onsuccess = () => {
      const recording = validatedBackup(request.result);
      resolve(recording?.ownerId === ownerId && recording.discardedAt === undefined ? recording : null);
    };
    request.onerror = () => reject(request.error);
  });
}

export interface LocalBackupStorageStatus {
  known: boolean;
  isLow: boolean;
  availableBytes?: number;
  quotaBytes?: number;
}

export async function getLocalBackupStorageStatus(
  requiredBytes = 0
): Promise<LocalBackupStorageStatus> {
  try {
    if (typeof navigator === "undefined" || typeof navigator.storage?.estimate !== "function") {
      return { known: false, isLow: false };
    }

    const estimate = await navigator.storage.estimate();
    const { usage, quota } = estimate;
    if (
      typeof usage !== "number" ||
      typeof quota !== "number" ||
      !Number.isFinite(usage) ||
      !Number.isFinite(quota) ||
      usage < 0 ||
      quota <= 0
    ) {
      return { known: false, isLow: false };
    }

    const availableBytes = Math.max(0, quota - usage);
    return {
      known: true,
      isLow: availableBytes / quota < 0.1 || availableBytes < Math.max(0, requiredBytes),
      availableBytes,
      quotaBytes: quota,
    };
  } catch (error) {
    console.warn("Could not estimate browser storage for local recording backups:", error);
    return { known: false, isLow: false };
  }
}

export async function discardLocalBackup(id: string, ownerId: string): Promise<number | null> {
  const db = await openDB();
  requireWritableDatabase(db);
  const blobCopy = await readBlobCopyForUpdate(db, id, ownerId);
  
  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    const store = tx.objectStore(RECORDINGS_STORE);
    const getRequest = store.get(id);
    let discardedAt: number | undefined;
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      resolve(discardedAt ?? null);
    };
    const fail = (error: DOMException | null) => {
      if (settled) return;
      settled = true;
      reject(error ?? new DOMException("Could not save the discard state.", "AbortError"));
    };

    getRequest.onsuccess = () => {
      const recording = validatedBackup(getRequest.result);
      if (recording?.ownerId !== ownerId || recording.synced) {
        finish();
        return;
      }

      discardedAt = Date.now();
      recording.discardedAt = discardedAt;
      if (blobCopy) recording.blob = blobCopy;
      const putRequest = store.put(recording);
      putRequest.onerror = () => fail(putRequest.error);
    };
    getRequest.onerror = () => fail(getRequest.error);
    tx.oncomplete = () => {
      if (discardedAt !== undefined) {
        notifyLocalBackupsChanged();
        window.setTimeout(() => {
          void purgeExpiredDiscardedBackup(id, ownerId, discardedAt!);
        }, LOCAL_BACKUP_UNDO_WINDOW_MS);
      }
      finish();
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);
  });
}
const DOWNLOAD_EXTENSIONS: Record<string, string> = {
  "audio/aac": "aac",
  "audio/aiff": "aiff",
  "audio/flac": "flac",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/ogg": "ogg",
  "audio/wav": "wav",
  "audio/webm": "webm",
  "audio/x-aiff": "aiff",
  "audio/x-m4a": "m4a",
  "audio/x-wav": "wav",
  "video/mp4": "mp4",
  "video/ogg": "ogv",
  "video/quicktime": "mov",
  "video/webm": "webm",
  "video/x-m4v": "m4v",
  "video/x-matroska": "mkv",
};

async function detectMediaExtension(
  blob: Blob,
  fallbackType: "audio" | "video" | "bin",
): Promise<string | undefined> {
  if (fallbackType === "bin") return undefined;

  const bytes = new Uint8Array(await blob.slice(0, 1024).arrayBuffer());
  const ascii = (start: number, end: number) => String.fromCharCode(...bytes.subarray(start, end));
  const header = ascii(0, bytes.length);

  if (ascii(4, 8) === "ftyp") {
    const brand = ascii(8, 12);
    if (brand === "qt  ") return "mov";
    if (brand.startsWith("M4")) return "m4a";
    if (brand.startsWith("3g")) return "3gp";
    return fallbackType === "video" ? "mp4" : "m4a";
  }

  if (ascii(0, 4) === "RIFF") {
    const riffType = ascii(8, 12);
    if (riffType === "WAVE") return "wav";
    if (riffType === "AVI ") return "avi";
  }

  if (ascii(0, 4) === "OggS") return fallbackType === "video" ? "ogv" : "ogg";
  if (ascii(0, 4) === "fLaC") return "flac";
  if (
    ascii(0, 4) === "FORM" &&
    (ascii(8, 12) === "AIFF" || ascii(8, 12) === "AIFC")
  ) {
    return "aiff";
  }
  if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return "aac";
  if (
    ascii(0, 3) === "ID3" ||
    (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)
  ) {
    return "mp3";
  }

  // WebM and Matroska share the EBML signature; their DocType identifies the
  // container, so use the bounded header bytes to choose a matching extension.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
    const normalizedHeader = header.toLowerCase();
    if (normalizedHeader.includes("webm")) return "webm";
    if (normalizedHeader.includes("matroska")) return fallbackType === "video" ? "mkv" : "mka";
  }

  return undefined;
}

async function getSafeDownloadFilename(
  blob: Blob,
  title: string,
  fallbackType: "audio" | "video" | "bin",
): Promise<string> {
  const safeTitle = (title || "recording")
    .replace(/[\u0000-\u001f\u007f/\\?%*:|"<>]/g, "_")
    .trim()
    .replace(/[. ]+$/, "");
  const titleExtension = safeTitle.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toLowerCase();
  const mimeType = blob.type.split(";")[0].trim().toLowerCase();
  const detectedExtension = await detectMediaExtension(blob, fallbackType);
  const extension =
    DOWNLOAD_EXTENSIONS[mimeType] ??
    detectedExtension ??
    titleExtension ??
    fallbackType;
  const baseName = safeTitle.replace(/\.[^.]+$/, "") || "recording";
  return `${baseName}.${extension}`;
}

const DETECTED_DOWNLOAD_MIME_TYPES: Record<string, string> = {
  // Ubuntu Firefox remaps video/ogg and OggS-sniffed blobs to .ogx; application/octet-stream preserves .ogv.
  ogv: "application/octet-stream",
};

export async function downloadBlob(
  blob: Blob,
  title: string,
  fallbackType: "audio" | "video" | "bin",
): Promise<void> {
  const filename = await getSafeDownloadFilename(blob, title, fallbackType);
  let downloadableBlob = blob;
  if (!blob.type) {
    const detectedExtension = await detectMediaExtension(blob, fallbackType);
    const detectedMimeType = detectedExtension ? DETECTED_DOWNLOAD_MIME_TYPES[detectedExtension] : undefined;
    if (detectedMimeType) {
      downloadableBlob = new Blob([blob], { type: detectedMimeType });
    }
  }
  downloadBlobWithFilename(downloadableBlob, filename);
}

function downloadBlobWithFilename(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  try {
    link.click();
  } finally {
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
}

async function removeLocalBackup(id: string): Promise<void> {
  const db = await openDB();
  requireWritableDatabase(db);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    const request = tx.objectStore(RECORDINGS_STORE).delete(id);
    request.onsuccess = () => {
      notifyLocalBackupsChanged();
      resolve();
    };
    request.onerror = () => reject(request.error);
  });
}

async function purgeExpiredDiscardedBackup(
  id: string,
  ownerId: string,
  discardedAt: number,
): Promise<void> {
  if (Date.now() < discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS) return;
  const db = await openDB();
  if (db.version !== DB_VERSION) return;

  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    const store = tx.objectStore(RECORDINGS_STORE);
    const getRequest = store.get(id);

    getRequest.onsuccess = () => {
      const recording = validatedBackup(getRequest.result);
      if (
        recording?.ownerId !== ownerId ||
        recording.discardedAt !== discardedAt ||
        Date.now() < discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS
      ) {
        resolve();
        return;
      }

      const deleteRequest = store.delete(id);
      deleteRequest.onsuccess = () => {
        notifyLocalBackupsChanged();
        resolve();
      };
      deleteRequest.onerror = () => reject(deleteRequest.error);
    };
    getRequest.onerror = () => reject(getRequest.error);
  });
}
export async function downloadLocalBackup(id: string, ownerId: string): Promise<void> {
  const recording = await getLocalBackup(id, ownerId);
  if (!recording) {
    throw new Error("The local recording is no longer available for this account.");
  }

  await downloadBlob(recording.blob, recording.title, recording.type);
}

export async function getDamagedBackupDownload(
  key: IDBValidKey,
  ownerId: string,
): Promise<DamagedBackupDownload> {
  const db = await openDB();
  const record = await new Promise<unknown>((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readonly");
    const request = tx.objectStore(RECORDINGS_STORE).get(key);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

  if (
    !isBackupRecord(record) ||
    record.ownerId !== ownerId ||
    !(record.blob instanceof Blob) ||
    record.blob.size <= 0
  ) {
    throw new Error("The saved media is no longer available for this account.");
  }

  return { blob: record.blob };
}

export function downloadDamagedBackupMedia(blob: Blob): void {
  downloadBlobWithFilename(blob, "saved-recording.bin");
}

export async function getBackupStorageUsage(): Promise<{
  count: number;
  audioCount: number;
  videoCount: number;
  totalSize: number;
}> {
  const records = await getAllLocalBackups();
  const backups = records.map(validatedBackup).filter((backup): backup is LocalRecording => backup !== null);
  const audioCount = backups.filter(b => b.type === "audio").length;
  const videoCount = backups.filter(b => b.type === "video").length;
  const totalSize = backups.reduce((sum, b) => sum + (b.blob?.size || 0), 0);
  
  return {
    count: backups.length,
    audioCount,
    videoCount,
    totalSize,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes === 0) return "0 Bytes";
  const k = 1024;
  const sizes = ["Bytes", "KB", "MB", "GB"];
  const i = Math.floor(Math.log(bytes) / Math.log(k));
  return parseFloat((bytes / Math.pow(k, i)).toFixed(2)) + " " + sizes[i];
}

export async function restoreDiscardedLocalBackup(id: string, ownerId: string): Promise<boolean> {
  const db = await openDB();
  requireWritableDatabase(db);
  const blobCopy = await readBlobCopyForUpdate(db, id, ownerId);

  return new Promise((resolve, reject) => {
    const tx = db.transaction(RECORDINGS_STORE, "readwrite");
    const store = tx.objectStore(RECORDINGS_STORE);
    const getRequest = store.get(id);
    let restoreRequested = false;
    let settled = false;
    const finish = (restored: boolean) => {
      if (settled) return;
      settled = true;
      resolve(restored);
    };
    const fail = (error: DOMException | null) => {
      if (settled) return;
      settled = true;
      reject(error ?? new DOMException("Could not restore the local recording.", "AbortError"));
    };

    getRequest.onsuccess = () => {
      const recording = validatedBackup(getRequest.result);
      if (
        recording?.ownerId !== ownerId ||
        recording.discardedAt === undefined ||
        Date.now() >= recording.discardedAt + LOCAL_BACKUP_UNDO_WINDOW_MS
      ) {
        finish(false);
        return;
      }

      delete recording.discardedAt;
      if (blobCopy) recording.blob = blobCopy;
      restoreRequested = true;
      const putRequest = store.put(recording);
      putRequest.onerror = () => fail(putRequest.error);
    };
    getRequest.onerror = () => fail(getRequest.error);
    tx.oncomplete = () => {
      if (restoreRequested) notifyLocalBackupsChanged();
      finish(restoreRequested);
    };
    tx.onerror = () => fail(tx.error);
    tx.onabort = () => fail(tx.error);
  });
}
