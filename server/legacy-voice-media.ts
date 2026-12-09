import { randomUUID } from "node:crypto";
import {
  deleteRecordingMediaObject,
  downloadRecordingMediaObject,
  sha256Hex,
  uploadRecordingMediaObject,
} from "./recording-media";

export type LegacyVoiceObjectReference = {
  objectKey: string;
  byteSize: number;
  contentType: string;
  sha256: string;
};

export async function storeLegacyVoiceObject(
  category: "consent" | "activation-proof",
  profileId: number,
  bytes: Buffer,
  contentType: string,
): Promise<LegacyVoiceObjectReference> {
  if (bytes.length === 0) throw new Error("Uploaded file is empty");
  const objectKey = `legacy-voice/${category}/${profileId}/${randomUUID()}`;
  const reference: LegacyVoiceObjectReference = {
    objectKey,
    byteSize: bytes.length,
    contentType,
    sha256: sha256Hex(bytes),
  };
  try {
    await uploadRecordingMediaObject(objectKey, bytes);
    const copied = await downloadRecordingMediaObject(objectKey);
    if (copied.length !== bytes.length || sha256Hex(copied) !== reference.sha256) {
      throw new Error("App Storage copy failed its integrity check");
    }
  } catch (error) {
    await deleteRecordingMediaObject(objectKey).catch(cleanupError =>
      console.error("Failed to clean up unverified Legacy Voice object:", cleanupError));
    throw error;
  }
  return reference;
}

export async function readLegacyVoiceObject(reference: LegacyVoiceObjectReference): Promise<Buffer> {
  const bytes = await downloadRecordingMediaObject(reference.objectKey);
  if (bytes.length !== reference.byteSize || sha256Hex(bytes) !== reference.sha256) {
    throw new Error("Stored Legacy Voice object failed integrity verification");
  }
  return bytes;
}

export async function deleteLegacyVoiceObject(objectKey: string): Promise<void> {
  await deleteRecordingMediaObject(objectKey);
}

export function isAllowedLegacyAudioType(contentType: string): boolean {
  return new Set([
    "audio/webm",
    "audio/wav",
    "audio/x-wav",
    "audio/mpeg",
    "audio/mp4",
    "audio/ogg",
    "video/webm",
  ]).has(contentType.split(";")[0].trim().toLowerCase());
}

export function validateLegacyProofFile(bytes: Buffer, contentType: string): boolean {
  const normalized = contentType.split(";")[0].trim().toLowerCase();
  if (normalized === "application/pdf") {
    return bytes.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (normalized === "image/png") {
    return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  }
  if (normalized === "image/jpeg") {
    return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  }
  return false;
}
