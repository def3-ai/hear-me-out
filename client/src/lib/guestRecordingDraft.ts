export const GUEST_RECORDING_DRAFT_DB_NAME = "hearmeout_guest_drafts";

const DB_VERSION = 1;
const DRAFTS_STORE = "drafts";

export interface GuestDraftIdentity {
  inviteId: number;
  spaceId: number;
}

export interface GuestRecordingDraft extends GuestDraftIdentity {
  blob: Blob;
  title: string;
  duration: number;
  mediaType: string;
  submissionId: string;
  updatedAt: number;
}

let databasePromise: Promise<IDBDatabase> | null = null;

function draftKey({ inviteId, spaceId }: GuestDraftIdentity): string {
  return `${spaceId}:${inviteId}`;
}

function openDatabase(): Promise<IDBDatabase> {
  if (databasePromise) return databasePromise;

  databasePromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("This browser does not support local recording storage."));
      return;
    }

    let settled = false;
    let request: IDBOpenDBRequest;
    try {
      request = indexedDB.open(GUEST_RECORDING_DRAFT_DB_NAME, DB_VERSION);
    } catch (error) {
      reject(error);
      return;
    }

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(DRAFTS_STORE)) {
        database.createObjectStore(DRAFTS_STORE, { keyPath: "key" });
      }
    };
    request.onsuccess = () => {
      const database = request.result;
      if (settled) {
        database.close();
        return;
      }
      settled = true;
      database.onversionchange = () => database.close();
      resolve(database);
    };
    request.onerror = () => {
      if (settled) return;
      settled = true;
      reject(request.error || new Error("Could not open local recording storage."));
    };
    request.onblocked = () => {
      if (settled) return;
      settled = true;
      reject(new Error("Local recording storage is busy in another browser tab."));
    };
  }).catch(error => {
    databasePromise = null;
    throw error;
  });

  return databasePromise;
}

function validateDraft(value: unknown, identity: GuestDraftIdentity): GuestRecordingDraft {
  if (!value || typeof value !== "object") {
    throw new Error("The saved recording details could not be read.");
  }

  const draft = value as Partial<GuestRecordingDraft> & { key?: unknown };
  if (
    draft.key !== draftKey(identity) ||
    draft.inviteId !== identity.inviteId ||
    draft.spaceId !== identity.spaceId ||
    !(draft.blob instanceof Blob) ||
    draft.blob.size === 0 ||
    typeof draft.title !== "string" ||
    typeof draft.duration !== "number" ||
    !Number.isFinite(draft.duration) ||
    draft.duration < 0 ||
    typeof draft.mediaType !== "string" ||
    typeof draft.submissionId !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(draft.submissionId) ||
    typeof draft.updatedAt !== "number" ||
    !Number.isFinite(draft.updatedAt)
  ) {
    throw new Error("The saved recording details are incomplete or damaged.");
  }

  return draft as GuestRecordingDraft;
}

export async function getGuestRecordingDraft(
  identity: GuestDraftIdentity,
): Promise<GuestRecordingDraft | null> {
  const database = await openDatabase();

  return new Promise<GuestRecordingDraft | null>((resolve, reject) => {
    let value: unknown;
    const transaction = database.transaction(DRAFTS_STORE, "readonly");
    const request = transaction.objectStore(DRAFTS_STORE).get(draftKey(identity));

    request.onsuccess = () => {
      value = request.result;
    };
    request.onerror = () => reject(request.error || new Error("Could not read the saved recording."));
    transaction.oncomplete = () => {
      try {
        resolve(value === undefined ? null : validateDraft(value, identity));
      } catch (error) {
        reject(error);
      }
    };
    transaction.onerror = () => reject(transaction.error || new Error("Could not read the saved recording."));
    transaction.onabort = () => reject(transaction.error || new Error("Reading the saved recording was interrupted."));
  });
}

export async function saveGuestRecordingDraft(
  identity: GuestDraftIdentity,
  draft: Omit<GuestRecordingDraft, keyof GuestDraftIdentity | "updatedAt">,
): Promise<void> {
  if (!(draft.blob instanceof Blob) || draft.blob.size === 0) {
    throw new Error("The recording is empty and cannot be saved.");
  }

  const record: GuestRecordingDraft & { key: string } = {
    ...identity,
    ...draft,
    updatedAt: Date.now(),
    key: draftKey(identity),
  };
  validateDraft(record, identity);

  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DRAFTS_STORE, "readwrite");
    transaction.objectStore(DRAFTS_STORE).put(record);
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Could not save the recording."));
    transaction.onabort = () => reject(transaction.error || new Error("Saving the recording was interrupted."));
  });
}

export async function deleteGuestRecordingDraft(identity: GuestDraftIdentity): Promise<void> {
  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(DRAFTS_STORE, "readwrite");
    transaction.objectStore(DRAFTS_STORE).delete(draftKey(identity));
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error || new Error("Could not remove the saved recording."));
    transaction.onabort = () => reject(transaction.error || new Error("Removing the saved recording was interrupted."));
  });
}
