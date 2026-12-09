-- Adds a GIN index over a weighted tsvector expression so that
-- relevance-ranked full-text search on recordings (title + ai_title
-- + summary + ai_summary + transcription) is fast.
CREATE INDEX IF NOT EXISTS recordings_search_idx
ON recordings
USING GIN (
  (
    setweight(to_tsvector('english', COALESCE(title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(ai_title, '')), 'A') ||
    setweight(to_tsvector('english', COALESCE(summary, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(ai_summary, '')), 'B') ||
    setweight(to_tsvector('english', COALESCE(transcription, '')), 'C')
  )
);
