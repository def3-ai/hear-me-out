import { createHash, randomUUID } from "node:crypto";
import { Client } from "@replit/object-storage";

export type RecordingMediaKind = "audio" | "video";

export interface RecordingMediaReference {
  kind: RecordingMediaKind;
  objectKey: string;
  byteSize: number;
  contentType: string;
  sha256: string;
}

let storageClient: Client | undefined;

function getStorageClient(): Client {
  // Use the private default bucket selected in the project's App Storage tool.
  // Construct lazily so unrelated routes remain available if the bucket has
  // not yet been configured; media operations fail explicitly until it is.
  storageClient ??= new Client();
  return storageClient;
}

export function sha256Hex(bytes: Buffer): string {
  return createHash("sha256").update(bytes).digest("hex");
}

const ALLOWED_VIDEO_TYPES = new Set([
  "video/mp4",
  "video/webm",
  "video/quicktime",
  "video/ogg",
  "video/x-matroska",
  "video/mpeg",
  "video/3gpp",
]);

export function videoContentTypeFromBytes(bytes: Buffer, hint?: string): string {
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
  return normalizedHint && ALLOWED_VIDEO_TYPES.has(normalizedHint)
    ? normalizedHint
    : "video/webm";
}

export async function uploadRecordingMediaObject(objectKey: string, bytes: Buffer): Promise<void> {
  const result = await getStorageClient().uploadFromBytes(objectKey, bytes, { compress: false });
  if (!result.ok) {
    throw new Error(`App Storage upload failed: ${String(result.error)}`);
  }
}

export async function downloadRecordingMediaObject(objectKey: string): Promise<Buffer> {
  const result = await getStorageClient().downloadAsBytes(objectKey);
  if (!result.ok) {
    throw new Error(`App Storage download failed: ${String(result.error)}`);
  }
  return result.value[0];
}

export async function deleteRecordingMediaObject(objectKey: string): Promise<void> {
  const result = await getStorageClient().delete(objectKey, { ignoreNotFound: true });
  if (!result.ok) {
    throw new Error(`App Storage delete failed: ${String(result.error)}`);
  }
}

export async function storeRecordingMedia(
  kind: RecordingMediaKind,
  bytes: Buffer,
  contentType: string,
  objectKey = `recordings/${randomUUID()}`,
): Promise<RecordingMediaReference> {
  if (bytes.length === 0) throw new Error("Recording media cannot be empty");
  const reference = {
    kind,
    objectKey,
    byteSize: bytes.length,
    contentType,
    sha256: sha256Hex(bytes),
  } satisfies RecordingMediaReference;
  try {
    await uploadRecordingMediaObject(objectKey, bytes);
    const copiedBytes = await downloadRecordingMediaObject(objectKey);
    if (copiedBytes.length !== bytes.length || sha256Hex(copiedBytes) !== reference.sha256) {
      throw new Error("Uploaded recording media did not match the source bytes");
    }
  } catch (error) {
    await deleteRecordingMediaObject(objectKey).catch(cleanupError =>
      console.error("Failed to clean up unverified recording media:", cleanupError));
    throw error;
  }
  return reference;
}

export async function readRecordingMedia(reference: RecordingMediaReference): Promise<Buffer> {
  const bytes = await downloadRecordingMediaObject(reference.objectKey);
  if (bytes.length !== reference.byteSize || sha256Hex(bytes) !== reference.sha256) {
    throw new Error("Stored recording media failed integrity verification");
  }
  return bytes;
}
