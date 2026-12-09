import { createHash } from "node:crypto";

export const LEGACY_VOICE_MONTHLY_PRICE_CENTS = 2499;
export const LEGACY_VOICE_AUDIO_TARGET_SECONDS = 30 * 60;
export const LEGACY_VOICE_CAPTCHA_WINDOW_MS = 2 * 60 * 1000;
export const LEGACY_VOICE_MAX_ANSWER_CHARS = 2_000;
export const LEGACY_VOICE_NO_MATCH_TEXT = "I couldn't find a recording about that.";

export type LegacyVoiceRecordingCandidate = {
  id: number;
  ownerId: string;
  spaceId: number | null;
  contributorId: string | null;
  guestSubmissionKey: string | null;
  duration: number | null;
  mediaType: "audio" | "video";
  transcription: string | null;
  transcriptOriginal: string | null;
  transcriptEdited: string | null;
};

export type LegacyVoiceMemory = {
  recordingId: number;
  title: string;
  transcript: string;
};

export type LegacyVoiceExcerpt = LegacyVoiceMemory & {
  excerpt: string;
  score: number;
};

export function canLegacyVoiceOwnerConfigure(
  profileOwnerId: string,
  requestUserId: string,
  profileStatus: string,
): boolean {
  return profileOwnerId === requestUserId && !["memorial", "deleted", "deleting"].includes(profileStatus);
}

export function canRequestLegacyVoiceActivation(
  profileStatus: string,
  providerStatus: string,
  contactStatus: string,
): boolean {
  return ["ready", "memorial"].includes(profileStatus) && providerStatus === "ready" && contactStatus === "claimed";
}

export function isDisallowedLegacyVoiceSpeechCommand(text: string): boolean {
  return /^(?:say|repeat|read|recite|speak|sing|perform|voice)\b/i.test(text.trim()) ||
    /\b(?:say|repeat|read aloud|recite)\s+(?:this|the following|exactly)\b/i.test(text);
}

const STOP_WORDS = new Set([
  "about", "after", "again", "also", "and", "are", "because", "been", "before",
  "being", "between", "can", "could", "did", "does", "doing", "down", "during",
  "each", "for", "from", "had", "has", "have", "here", "how", "into", "its",
  "just", "more", "most", "much", "must", "near", "not", "our", "out", "over",
  "really", "some", "such", "than", "that", "the", "their", "them", "then",
  "there", "these", "they", "this", "those", "through", "under", "until", "very",
  "was", "were", "what", "when", "where", "which", "while", "who", "why", "will",
  "with", "would", "you", "your",
]);

export function normalizeLegacyVoiceEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function sha256Text(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

export function getTranscriptForSpeakerReview(
  recording: Pick<LegacyVoiceRecordingCandidate, "transcriptEdited" | "transcriptOriginal" | "transcription">,
): string {
  return (recording.transcriptEdited ?? recording.transcriptOriginal ?? recording.transcription ?? "").trim();
}

export function isLegacyVoiceRecordingEligible(
  recording: Pick<LegacyVoiceRecordingCandidate, "ownerId" | "spaceId" | "contributorId" | "guestSubmissionKey">,
  speakerId: string,
): boolean {
  if (recording.ownerId !== speakerId || recording.guestSubmissionKey !== null) return false;
  if (recording.spaceId !== null && recording.contributorId !== null && recording.contributorId !== speakerId) return false;
  return recording.contributorId === null || recording.contributorId === speakerId;
}

export function makeLegacyVoiceConsentStatement(name: string): string {
  const safeName = name.trim().replace(/\s+/g, " ").slice(0, 120) || "I";
  return `I, ${safeName}, agree that HearMeOut! may create an AI version of my voice so the people I choose can hear my recorded memories after I pass away. I understand that my selected recordings and voice data will be processed by a voice provider, that only the people I name may request access, and that I can pause or delete my Legacy Voice and training data while I am alive.`;
}

function questionTokens(text: string): string[] {
  return [...new Set(
    text.toLowerCase()
      .replace(/[^a-z0-9\s']/g, " ")
      .split(/\s+/)
      .map(token => token.replace(/^'+|'+$/g, ""))
      .filter(token => token.length > 2 && !STOP_WORDS.has(token)),
  )];
}

function splitSentences(transcript: string): string[] {
  return transcript
    .split(/(?<=[.!?])\s+|\n+/)
    .map(sentence => sentence.trim())
    .filter(Boolean);
}

/**
 * Extracts exact, contiguous transcript sentences. It never composes a new
 * answer or changes a character in a returned excerpt.
 */
export function findVerbatimLegacyVoiceExcerpts(
  question: string,
  memories: LegacyVoiceMemory[],
  maxExcerpts = 3,
): LegacyVoiceExcerpt[] {
  const tokens = questionTokens(question);
  if (tokens.length === 0) return [];

  const candidates: LegacyVoiceExcerpt[] = [];
  for (const memory of memories) {
    const sentences = splitSentences(memory.transcript);
    for (let start = 0; start < sentences.length; start++) {
      for (const sentenceCount of [1, 2]) {
        const excerpt = sentences.slice(start, start + sentenceCount).join(" ").trim();
        if (!excerpt || excerpt.length > LEGACY_VOICE_MAX_ANSWER_CHARS) continue;
        const lower = ` ${excerpt.toLowerCase().replace(/[^a-z0-9\s']/g, " ")} `;
        const score = tokens.reduce((sum, token) => sum + (lower.includes(` ${token} `) ? 1 : 0), 0);
        if (score > 0 && memory.transcript.includes(excerpt)) {
          candidates.push({ ...memory, excerpt, score });
        }
      }
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.excerpt.length - b.excerpt.length);
  const chosen: LegacyVoiceExcerpt[] = [];
  const seen = new Set<string>();
  for (const candidate of candidates) {
    const key = `${candidate.recordingId}:${candidate.excerpt}`;
    if (seen.has(key)) continue;
    if (chosen.some(item => item.recordingId === candidate.recordingId &&
        (item.excerpt.includes(candidate.excerpt) || candidate.excerpt.includes(item.excerpt)))) continue;
    if (chosen.reduce((size, item) => size + item.excerpt.length + 1, 0) + candidate.excerpt.length > LEGACY_VOICE_MAX_ANSWER_CHARS) continue;
    seen.add(key);
    chosen.push(candidate);
    if (chosen.length >= Math.min(3, Math.max(1, maxExcerpts))) break;
  }
  return chosen;
}

export function estimateLegacyVoiceChargeCents(totalSeconds: number, rateCentsPerMinute: number): number {
  if (!Number.isSafeInteger(totalSeconds) || totalSeconds < 0) {
    throw new RangeError("Generated audio duration must be a non-negative integer");
  }
  if (!Number.isSafeInteger(rateCentsPerMinute) || rateCentsPerMinute <= 0) {
    throw new RangeError("Usage rate must be a positive integer number of cents per minute");
  }
  return Math.ceil((totalSeconds * rateCentsPerMinute) / 60);
}

export function parseLegacyVoiceRateCents(value: string | undefined): number | null {
  if (!value || !/^[1-9]\d{0,5}$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed <= 100_000 ? parsed : null;
}

export function isLegacyVoiceCaptchaFresh(issuedAt: Date | null | undefined, now = new Date()): boolean {
  if (!issuedAt || !Number.isFinite(issuedAt.getTime())) return false;
  const age = now.getTime() - issuedAt.getTime();
  return age >= 0 && age <= LEGACY_VOICE_CAPTCHA_WINDOW_MS;
}
