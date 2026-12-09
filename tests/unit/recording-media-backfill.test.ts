import assert from "node:assert/strict";
import { test } from "node:test";
import {
  backfillLegacyRecordingMedia,
  type LegacyRecordingMediaFile,
  type LegacyRecordingMediaRepository,
  type RecordingMediaObjectStore,
} from "../../server/recording-media-backfill";
import {
  videoContentTypeFromBytes,
  type RecordingMediaReference,
} from "../../server/recording-media";

function makeRepository(files: LegacyRecordingMediaFile[], linkResult: "linked" | "already-moved" | "changed" = "linked") {
  const linked: Array<{ id: number; kind: string; base64: string; reference: RecordingMediaReference }> = [];
  const repository: LegacyRecordingMediaRepository = {
    async listLegacyRecordingMedia(afterRecordingId, recordingLimit, includeMediaBytes) {
      const ids = [...new Set(files.filter(file => file.recordingId > afterRecordingId)
        .map(file => file.recordingId))].sort((a, b) => a - b).slice(0, recordingLimit);
      const pageFiles = files.filter(file => ids.includes(file.recordingId));
      return {
        files: includeMediaBytes
          ? pageFiles
          : pageFiles.map(({ recordingId, kind }) => ({ recordingId, kind })),
        recordingCount: ids.length,
        nextRecordingId: ids.at(-1) ?? null,
      };
    },
    async linkAndClearLegacyRecordingMedia(recordingId, kind, expectedBase64, reference) {
      linked.push({ id: recordingId, kind, base64: expectedBase64, reference });
      return linkResult;
    },
  };
  return { repository, linked };
}

function makeObjectStore(options: {
  corruptOnRead?: boolean;
  failUpload?: boolean;
} = {}) {
  const objects = new Map<string, Buffer>();
  const store: RecordingMediaObjectStore = {
    async upload(key, bytes) {
      if (options.failUpload) throw new Error("synthetic upload failure");
      objects.set(key, Buffer.from(bytes));
    },
    async download(key) {
      const bytes = objects.get(key);
      if (!bytes) throw new Error("synthetic missing object");
      if (options.corruptOnRead) return Buffer.from("corrupt");
      return Buffer.from(bytes);
    },
  };
  return { store, objects };
}

test("dry-run counts every legacy file without writing or clearing", async () => {
  const files = [
    { recordingId: 2, kind: "audio" as const, base64: Buffer.from("OggS audio").toString("base64") },
    { recordingId: 2, kind: "video" as const, base64: Buffer.from("video").toString("base64") },
    { recordingId: 4, kind: "audio" as const, base64: Buffer.from("audio").toString("base64") },
  ];
  const { repository, linked } = makeRepository(files);
  const { store, objects } = makeObjectStore();

  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: false });

  assert.deepEqual(
    { mode: result.mode, examined: result.examined, wouldMove: result.wouldMove, moved: result.moved, failed: result.failed },
    { mode: "dry-run", examined: 3, wouldMove: 3, moved: 0, failed: 0 },
  );
  assert.equal(objects.size, 0);
  assert.equal(linked.length, 0);
});

test("apply verifies each uploaded copy before linking and clearing legacy bytes", async () => {
  const audio = Buffer.from("OggS audio").toString("base64");
  const video = Buffer.from("video bytes").toString("base64");
  const { repository, linked } = makeRepository([
    { recordingId: 9, kind: "audio", base64: audio },
    { recordingId: 9, kind: "video", base64: video },
  ]);
  const { store, objects } = makeObjectStore();

  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: true });

  assert.equal(result.moved, 2);
  assert.equal(result.failed, 0);
  assert.equal(linked.length, 2);
  for (const item of linked) {
    assert.equal(item.base64, item.kind === "audio" ? audio : video);
    assert.equal(objects.get(item.reference.objectKey)?.length, item.reference.byteSize);
    assert.equal(item.reference.kind, item.kind);
  }
});

test("a corrupt copy is not linked, so the legacy source remains untouched", async () => {
  const source = Buffer.from("audio to preserve").toString("base64");
  const { repository, linked } = makeRepository([
    { recordingId: 11, kind: "audio", base64: source },
  ]);
  const { store } = makeObjectStore({ corruptOnRead: true });

  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: true });

  assert.equal(result.moved, 0);
  assert.equal(result.failed, 1);
  assert.equal(linked.length, 0);
  assert.equal(result.failures[0]?.recordingId, 11);
});

test("malformed legacy base64 is reported without changing the source", async () => {
  const files = [{ recordingId: 14, kind: "audio" as const, base64: "not base64?" }];
  const { repository, linked } = makeRepository(files);
  const { store } = makeObjectStore();
  const result = await backfillLegacyRecordingMedia({
    repository,
    objectStore: store,
    apply: true,
  });
  assert.equal(result.failed, 1);
  assert.match(result.failures[0].reason, /invalid base64/i);
  assert.equal(files[0].base64, "not base64?");
  assert.equal(linked.length, 0);
});

test("storage failure leaves the source unlinked and is reported", async () => {
  const { repository, linked } = makeRepository([
    { recordingId: 12, kind: "video", base64: Buffer.from("video").toString("base64") },
  ]);
  const { store } = makeObjectStore({ failUpload: true });

  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: true });

  assert.equal(result.failed, 1);
  assert.equal(result.moved, 0);
  assert.equal(linked.length, 0);
  assert.equal(result.failures[0]?.kind, "video");
});

test("a concurrently changed source is counted as failed rather than cleared", async () => {
  const { repository, linked } = makeRepository([
    { recordingId: 14, kind: "audio", base64: Buffer.from("audio").toString("base64") },
  ], "changed");
  const { store } = makeObjectStore();

  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: true });

  assert.equal(result.failed, 1);
  assert.equal(result.moved, 0);
  assert.equal(linked.length, 1);
});

test("legacy video migration preserves the detected MP4 media type", async () => {
  const mp4 = Buffer.concat([
    Buffer.alloc(4),
    Buffer.from("ftyp"),
    Buffer.from("isom"),
    Buffer.from("synthetic mp4 bytes"),
  ]);
  assert.equal(videoContentTypeFromBytes(mp4), "video/mp4");

  const { repository, linked } = makeRepository([
    { recordingId: 15, kind: "video", base64: mp4.toString("base64") },
  ]);
  const { store } = makeObjectStore();
  const result = await backfillLegacyRecordingMedia({ repository, objectStore: store, apply: true });

  assert.equal(result.moved, 1);
  assert.equal(linked[0]?.reference.contentType, "video/mp4");
});
