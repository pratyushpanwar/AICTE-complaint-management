BEGIN;

ALTER TABLE overlap_flags ADD COLUMN IF NOT EXISTS review_status VARCHAR(32);
ALTER TABLE overlap_flags ADD COLUMN IF NOT EXISTS review_started_by INTEGER REFERENCES users(id);
ALTER TABLE overlap_flags ADD COLUMN IF NOT EXISTS review_started_at TIMESTAMP;

-- Preserve prior resolved flags and their existing resolution fields. Their outcome
-- is unknown, so mark them explicitly as legacy instead of guessing a disposition.
UPDATE overlap_flags
SET review_status = CASE WHEN is_resolved THEN 'legacy_resolved' ELSE 'pending_review' END
WHERE review_status IS NULL;

ALTER TABLE overlap_flags ALTER COLUMN review_status SET DEFAULT 'pending_review';
ALTER TABLE overlap_flags ALTER COLUMN review_status SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'overlap_flags_review_status_check') THEN
    ALTER TABLE overlap_flags ADD CONSTRAINT overlap_flags_review_status_check
      CHECK (review_status IN ('pending_review', 'under_review', 'resolved_related', 'resolved_duplicate', 'resolved_false_positive', 'legacy_resolved'));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'overlap_flags_review_resolution_consistent') THEN
    ALTER TABLE overlap_flags ADD CONSTRAINT overlap_flags_review_resolution_consistent CHECK (
      (review_status IN ('resolved_related', 'resolved_duplicate', 'resolved_false_positive', 'legacy_resolved') AND is_resolved = TRUE)
      OR (review_status IN ('pending_review', 'under_review') AND is_resolved = FALSE)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'overlap_flags_review_start_required') THEN
    ALTER TABLE overlap_flags ADD CONSTRAINT overlap_flags_review_start_required CHECK (
      review_status <> 'under_review' OR (review_started_by IS NOT NULL AND review_started_at IS NOT NULL)
    );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'overlap_flags_terminal_decision_required') THEN
    ALTER TABLE overlap_flags ADD CONSTRAINT overlap_flags_terminal_decision_required CHECK (
      review_status NOT IN ('resolved_related', 'resolved_duplicate', 'resolved_false_positive')
      OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_note IS NOT NULL AND LENGTH(BTRIM(resolution_note)) > 0)
    );
  END IF;
END $$;

COMMIT;
