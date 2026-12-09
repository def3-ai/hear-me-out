export type SearchableMemory = {
  id: number;
  aiTitle?: string | null;
  title?: string | null;
  aiSummary?: string | null;
  summary?: string | null;
  transcription?: string | null;
};

/**
 * Shared keyword retrieval for Ask My Memories and Legacy Voice. Legacy Voice
 * applies an additional exact-transcript excerpt check before answering.
 */
export function searchMemoryTranscripts<T extends SearchableMemory>(
  question: string,
  memories: T[],
  limit = 5,
): Array<{ recording: T; score: number }> {
  const questionWords = new Set(
    question.toLowerCase()
      .replace(/[^a-z0-9\s]/g, "")
      .split(/\s+/)
      .filter(word => word.length > 2),
  );
  if (questionWords.size === 0) return [];

  return memories.map(recording => {
    const text = [
      recording.aiTitle || recording.title || "",
      recording.aiSummary || recording.summary || "",
      recording.transcription || "",
    ].join(" ").toLowerCase();
    let score = 0;
    for (const word of questionWords) {
      const matches = text.match(new RegExp(`\\b${word}\\b`, "g")) || [];
      score += matches.length;
    }
    return { recording, score };
  })
    .filter(result => result.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(1, limit));
}
