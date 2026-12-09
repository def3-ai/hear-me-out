import { audioFormatFromBase64 } from "../shared/audio-format";
import {
  sha256Hex,
  type RecordingMediaKind,
  type RecordingMediaReference,
  videoContentTypeFromBytes,
} from "./recording-media";

export interface LegacyRecordingMediaFile {
  recordingId: number;
  kind: RecordingMediaKind;
  base64?: string;
}

export interface LegacyRecordingMediaRepository {
  listLegacyRecordingMedia(afterRecordingId: number, recordingLimit: number, includeMediaBytes: boolean): Promise<{
    files: LegacyRecordingMediaFile[];
    recordingCount: number;
    nextRecordingId: number | null;
  }>;
  linkAndClearLegacyRecordingMedia(
    recordingId: number,
    kind: RecordingMediaKind,
    expectedBase64: string,
    reference: RecordingMediaReference,
  ): Promise<"linked" | "already-moved" | "changed">;
}

export interface RecordingMediaObjectStore {
  upload(objectKey: string, bytes: Buffer): Promise<void>;
  download(objectKey: string): Promise<Buffer>;
}

export interface BackfillFailure {
  recordingId: number;
  kind: RecordingMediaKind;
  reason: string;
}

export interface BackfillResult {
  mode: "dry-run" | "apply";
  examined: number;
  wouldMove: number;
  moved: number;
  alreadyMoved: number;
  failed: number;
  failures: BackfillFailure[];
}

const DEFAULT_PAGE_SIZE = 1;

function decodeLegacyBase64(base64: string): Buffer {
  const normalized = base64.replace(/\s/g, "");
  const bytes = Buffer.from(normalized, "base64");
  if (!normalized || bytes.toString("base64").replace(/=+$/, "") !== normalized.replace(/=+$/, "")) {
    throw new Error("Legacy media contains invalid base64");
  }
  return bytes;
}

export async function backfillLegacyRecordingMedia(options: {
  repository: LegacyRecordingMediaRepository;
  objectStore: RecordingMediaObjectStore;
  apply: boolean;
  maxRecordings?: number;
  pageSize?: number;
}): Promise<BackfillResult> {
  const result: BackfillResult = {
    mode: options.apply ? "apply" : "dry-run",
    examined: 0,
    wouldMove: 0,
    moved: 0,
    alreadyMoved: 0,
    failed: 0,
    failures: [],
  };
  const pageSize = Math.max(1, Math.floor(options.pageSize ?? DEFAULT_PAGE_SIZE));
  const maxRecordings = options.maxRecordings === undefined
    ? Number.POSITIVE_INFINITY
    : Math.max(0, Math.floor(options.maxRecordings));
  let afterRecordingId = 0;
  let recordingsSeen = 0;

  while (recordingsSeen < maxRecordings) {
    const page = await options.repository.listLegacyRecordingMedia(
      afterRecordingId,
      Math.min(pageSize, maxRecordings - recordingsSeen),
      options.apply,
    );
    if (page.nextRecordingId === null) break;
    afterRecordingId = page.nextRecordingId;
    recordingsSeen += page.recordingCount;

    for (const file of page.files) {
      result.examined += 1;
      if (!options.apply) {
        result.wouldMove += 1;
        continue;
      }

      try {
        if (typeof file.base64 !== "string") throw new Error("Legacy media bytes were not loaded");
        const base64 = file.base64;
        const bytes = decodeLegacyBase64(base64);
        if (bytes.length === 0) throw new Error("Legacy media decoded to an empty file");
        const contentType = file.kind === "video"
          ? videoContentTypeFromBytes(bytes)
          : audioFormatFromBase64(base64).mimeType;
        const sha256 = sha256Hex(bytes);
        const objectKey = `recordings/${file.recordingId}/${file.kind}/${sha256}`;
        await options.objectStore.upload(objectKey, bytes);
        const copiedBytes = await options.objectStore.download(objectKey);
        if (copiedBytes.length !== bytes.length || sha256Hex(copiedBytes) !== sha256) {
          throw new Error("Uploaded copy did not match the source bytes");
        }

        const reference: RecordingMediaReference = {
          kind: file.kind,
          objectKey,
          byteSize: bytes.length,
          contentType,
          sha256,
        };
        const linked = await options.repository.linkAndClearLegacyRecordingMedia(
          file.recordingId,
          file.kind,
          base64,
          reference,
        );
        if (linked === "linked") result.moved += 1;
        else if (linked === "already-moved") result.alreadyMoved += 1;
        else throw new Error("Legacy source changed before its verified copy could be linked");
      } catch (error) {
        result.failed += 1;
        result.failures.push({
          recordingId: file.recordingId,
          kind: file.kind,
          reason: error instanceof Error ? error.message : String(error),
        });
      }
    }
  }

  return result;
}
