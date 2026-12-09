import { createHash, randomUUID } from "node:crypto";

export type RecordingMediaKind = "audio" | "video";

export interface RecordingMediaReference {
  kind: RecordingMediaKind;
  objectKey: string;
  byteSize: number;
  contentType: string;
  sha256: string;
}

const objects = new Map<string, Buffer>();
let uploadCount = 0;
let deleteCount = 0;

function hash(bytes: Buffer) {
  return createHash("sha256").update(bytes).digest("hex");
}
export const sha256Hex = hash;

export function getRecordingMediaTestStats() {
  return { objectCount: objects.size, uploadCount, deleteCount };
}

const allowedVideoTypes = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/ogg",
  "video/x-matroska",
  "video/mpeg",
  "video/3gpp",
]);

export function videoContentTypeFromBytes(bytes: Buffer, hint?: string) {
  const normalizedHint = hint?.split(";")[0].trim().toLowerCase();
  const brand = bytes.length >= 12 ? bytes.toString("ascii", 8, 12) : "";
  if (bytes.length >= 12 && bytes.toString("ascii", 4, 8) === "ftyp") {
    return brand === "qt  " ? "video/quicktime" : "video/mp4";
  }
  if (bytes.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) {
    const header = bytes.subarray(0, Math.min(bytes.length, 128));
    if (header.includes(Buffer.from("matroska"))) return "video/x-matroska";
    if (header.includes(Buffer.from("webm"))) return "video/webm";
  }
  if (bytes.toString("ascii", 0, 4) === "OggS") return "video/ogg";
  return normalizedHint && allowedVideoTypes.has(normalizedHint)
    ? normalizedHint
    : "video/webm";
}

export async function uploadRecordingMediaObject(objectKey: string, bytes: Buffer) {
  objects.set(objectKey, Buffer.from(bytes));
  uploadCount += 1;
}

export async function downloadRecordingMediaObject(objectKey: string) {
  const bytes = objects.get(objectKey);
  if (!bytes) throw new Error("Test media object not found");
  return Buffer.from(bytes);
}

export async function deleteRecordingMediaObject(objectKey: string) {
  if (objects.delete(objectKey)) deleteCount += 1;
}

export async function storeRecordingMedia(
  kind: RecordingMediaKind,
  bytes: Buffer,
  contentType: string,
  objectKey = `recordings/${randomUUID()}`,
): Promise<RecordingMediaReference> {
  if (!bytes.length) throw new Error("Recording media cannot be empty");
  const reference = { kind, objectKey, byteSize: bytes.length, contentType, sha256: hash(bytes) };
  try {
    await uploadRecordingMediaObject(objectKey, bytes);
    const copiedBytes = await downloadRecordingMediaObject(objectKey);
    if (copiedBytes.length !== bytes.length || hash(copiedBytes) !== reference.sha256) {
      throw new Error("Uploaded recording media did not match the source bytes");
    }
  } catch (error) {
    await deleteRecordingMediaObject(objectKey).catch(() => {});
    throw error;
  }
  return reference;
}

export async function readRecordingMedia(reference: RecordingMediaReference) {
  const bytes = await downloadRecordingMediaObject(reference.objectKey);
  if (bytes.length !== reference.byteSize || hash(bytes) !== reference.sha256) {
    throw new Error("Stored recording media failed integrity verification");
  }
  return bytes;
}
