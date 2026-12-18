BEGIN;

ALTER TABLE overlap_flags
  ADD COLUMN IF NOT EXISTS coordinating_officer_id INTEGER REFERENCES users(id);

COMMIT;
