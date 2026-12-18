CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  email VARCHAR(255) UNIQUE NOT NULL,
  password VARCHAR(255) NOT NULL,
  role VARCHAR(50) NOT NULL CHECK (
    role IN ('admin', 'rb_officer', 'pgrc_officer', 'bureau_officer', 'regional_officer', 'senior_management')
  ),
  bureau_cell VARCHAR(100),
  region VARCHAR(100),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS institutions (
  id SERIAL PRIMARY KEY,
  aicte_id VARCHAR(100) UNIQUE NOT NULL,
  name VARCHAR(255) NOT NULL,
  address TEXT,
  region VARCHAR(100),
  state VARCHAR(100),
  type VARCHAR(100),
  created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS complaints (
  id SERIAL PRIMARY KEY,
  case_id VARCHAR(100) UNIQUE NOT NULL,
  institution_id INTEGER REFERENCES institutions(id),
  date_of_receipt DATE NOT NULL,
  category VARCHAR(100) NOT NULL,
  description TEXT,
  complainant_name VARCHAR(255),
  complainant_contact VARCHAR(255),
  assigned_bureau VARCHAR(100) NOT NULL,
  assigned_officer INTEGER REFERENCES users(id),
  status VARCHAR(50) NOT NULL DEFAULT 'pending' CHECK (
    status IN ('pending', 'under_process', 'transferred', 'escalated', 'disposed')
  ),
  priority VARCHAR(20) NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high', 'urgent')),
  expected_disposal_date DATE,
  last_action TEXT,
  next_action TEXT,
  last_action_date TIMESTAMP,
  submitted_at TIMESTAMP NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS action_history (
  id SERIAL PRIMARY KEY,
  complaint_id INTEGER REFERENCES complaints(id) ON DELETE CASCADE,
  action_type VARCHAR(50) NOT NULL,
  action_description TEXT NOT NULL,
  performed_by INTEGER REFERENCES users(id),
  bureau VARCHAR(100),
  remarks TEXT,
  document_url VARCHAR(500),
  document_name VARCHAR(255),
  new_status VARCHAR(50),
  performed_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS overlap_flags (
  id SERIAL PRIMARY KEY,
  complaint_id_1 INTEGER REFERENCES complaints(id),
  complaint_id_2 INTEGER REFERENCES complaints(id),
  institution_id INTEGER REFERENCES institutions(id),
  match_type VARCHAR(20) NOT NULL DEFAULT 'exact' CHECK (match_type IN ('exact', 'possible_duplicate', 'ai_detected')),
  detected_at TIMESTAMP NOT NULL DEFAULT NOW(),
  is_resolved BOOLEAN NOT NULL DEFAULT FALSE,
  resolved_at TIMESTAMP,
  resolved_by INTEGER REFERENCES users(id),
  resolution_note TEXT,
  review_status VARCHAR(32) NOT NULL DEFAULT 'pending_review'
    CHECK (review_status IN ('pending_review', 'under_review', 'resolved_related', 'resolved_duplicate', 'resolved_false_positive', 'legacy_resolved')),
  review_started_by INTEGER REFERENCES users(id),
  review_started_at TIMESTAMP,
  coordinating_officer_id INTEGER REFERENCES users(id),
  CONSTRAINT overlap_flags_review_resolution_consistent CHECK (
    (review_status IN ('resolved_related', 'resolved_duplicate', 'resolved_false_positive', 'legacy_resolved') AND is_resolved = TRUE)
    OR (review_status IN ('pending_review', 'under_review') AND is_resolved = FALSE)
  ),
  CONSTRAINT overlap_flags_review_start_required CHECK (
    review_status <> 'under_review' OR (review_started_by IS NOT NULL AND review_started_at IS NOT NULL)
  ),
  CONSTRAINT overlap_flags_terminal_decision_required CHECK (
    review_status NOT IN ('resolved_related', 'resolved_duplicate', 'resolved_false_positive')
    OR (resolved_by IS NOT NULL AND resolved_at IS NOT NULL AND resolution_note IS NOT NULL AND LENGTH(BTRIM(resolution_note)) > 0)
  ),
  CONSTRAINT overlap_flags_distinct_complaints CHECK (complaint_id_1 IS NULL OR complaint_id_2 IS NULL OR complaint_id_1 <> complaint_id_2)
);

CREATE TABLE IF NOT EXISTS notifications (
  id SERIAL PRIMARY KEY,
  user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  type VARCHAR(50),
  complaint_id INTEGER REFERENCES complaints(id),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMP NOT NULL DEFAULT NOW(),
  dedupe_key VARCHAR(255)
);

CREATE INDEX IF NOT EXISTS idx_complaints_institution ON complaints(institution_id);
CREATE INDEX IF NOT EXISTS idx_complaints_status ON complaints(status);
CREATE INDEX IF NOT EXISTS idx_complaints_bureau ON complaints(assigned_bureau);
CREATE INDEX IF NOT EXISTS idx_action_history_complaint ON action_history(complaint_id);
CREATE INDEX IF NOT EXISTS idx_overlap_institution ON overlap_flags(institution_id);
CREATE INDEX IF NOT EXISTS idx_institutions_name_trgm ON institutions USING GIN (name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_dedupe_key ON notifications(dedupe_key);
CREATE UNIQUE INDEX IF NOT EXISTS idx_overlap_flags_pair_unique
  ON overlap_flags (LEAST(complaint_id_1, complaint_id_2), GREATEST(complaint_id_1, complaint_id_2))
  WHERE complaint_id_1 IS NOT NULL AND complaint_id_2 IS NOT NULL;
