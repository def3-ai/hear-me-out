export type AudioFormat = { mimeType: string; extension: string };

/**
 * Infer the container from a short prefix of the original recorded bytes.
 * This avoids a database migration for legacy recordings without MIME metadata.
 * Unknown legacy payloads retain the previously assumed WebM label; this is not
 * media validation (ffmpeg remains responsible for validating/decoding media).
 */
export function audioFormatFromBase64(base64: string): AudioFormat {
  const prefix = atob(base64.slice(0, 48).replace(/-/g, "+").replace(/_/g, "/"));
  if (prefix.slice(4, 8) === "ftyp") return { mimeType: "audio/mp4", extension: "m4a" };
  if (prefix.startsWith("OggS")) return { mimeType: "audio/ogg", extension: "ogg" };
  if (prefix.startsWith("RIFF") && prefix.slice(8, 12) === "WAVE") {
    return { mimeType: "audio/wav", extension: "wav" };
  }
  if (prefix.startsWith("ID3") || (prefix.charCodeAt(0) === 0xff && (prefix.charCodeAt(1) & 0xe0) === 0xe0)) {
    return { mimeType: "audio/mpeg", extension: "mp3" };
  }
  return { mimeType: "audio/webm", extension: "webm" };
}
