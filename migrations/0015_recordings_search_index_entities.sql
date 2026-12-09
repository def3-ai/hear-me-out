-- Extends the recordings full-text search GIN index to include the
-- AI-extracted entities jsonb (people, places, dates) so searching for
-- a person's name or place from the entity chips finds the recording
-- even when the term doesn't appear in title/summary/transcript.
DROP INDEX IF EXISTS recordings_search_idx;
CREATE INDEX IF NOT EXISTS recordings_search_idx
ON recordings
USING GIN (
  (
    setweight(to_tsvector('english', COALESCE(title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(ai_title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(summary, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(ai_summary, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(entities::text, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(transcription, '')), 'C')
  )
);
