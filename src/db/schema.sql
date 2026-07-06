-- Single-user profile: master resume data, default Q&A, file paths.
CREATE TABLE IF NOT EXISTS profile (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  full_name TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  resume_data_json TEXT NOT NULL DEFAULT '{}', -- work history / skills / education, structured
  resume_pdf_path TEXT,
  preferred_window_id INTEGER,
  preferred_extension_window_id INTEGER,
  cover_letter_template TEXT NOT NULL DEFAULT '',
  default_answers_json TEXT NOT NULL DEFAULT '{}', -- common screening Q&A defaults
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS jobs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL CHECK (source IN ('manual_url', 'ats_api', 'linkedin_search')),
  url TEXT NOT NULL,
  ats_type TEXT, -- 'greenhouse' | 'lever' | 'workday' | 'linkedin' | null (unknown)
  title TEXT,
  company TEXT,
  location TEXT,
  description TEXT,
  match_score INTEGER,
  match_bucket TEXT,
  match_reasons TEXT,
  posted_label TEXT, -- raw "posted X ago" text as shown on the LinkedIn results card
  posted_date TEXT, -- posted_label resolved to an approximate calendar date at scrape time
  reposted INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'queued_for_approval' CHECK (status IN (
    'queued_for_approval', 'queued', 'materials_drafted', 'materials_approved',
    'form_filling', 'ready_for_review', 'submitted', 'skipped', 'error'
  )),
  submitted_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS materials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  resume_summary TEXT,
  resume_bullets_json TEXT, -- array of tailored bullet strings
  cover_letter TEXT,
  screening_answers_json TEXT, -- [{question, answer}]
  approved_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Coarse state-machine timeline (one row per status transition).
CREATE TABLE IF NOT EXISTS status_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  from_status TEXT,
  to_status TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Fine-grained agent action log (one row per click/type/etc).
CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  job_id INTEGER NOT NULL REFERENCES jobs(id) ON DELETE CASCADE,
  actor TEXT NOT NULL DEFAULT 'agent' CHECK (actor IN ('agent', 'human', 'system')),
  action_type TEXT NOT NULL, -- click | type_text | select_option | upload_file | check_radio | check_checkbox | scroll | screenshot | report_blocker | done | halt_submit_blocked
  target TEXT, -- selector / label description
  value_summary TEXT, -- truncated/redacted value, never full sensitive payloads
  result TEXT NOT NULL DEFAULT 'ok' CHECK (result IN ('ok', 'error', 'blocked')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Rate-limited search runs, tracked separately from per-job processing.
CREATE TABLE IF NOT EXISTS search_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  query TEXT NOT NULL,
  result_count INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS extension_windows (
  window_id INTEGER PRIMARY KEY,
  focused INTEGER NOT NULL DEFAULT 0,
  window_type TEXT,
  raw_json TEXT NOT NULL,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS extension_tabs (
  tab_id INTEGER PRIMARY KEY,
  window_id INTEGER NOT NULL REFERENCES extension_windows(window_id) ON DELETE CASCADE,
  url TEXT,
  title TEXT,
  active INTEGER NOT NULL DEFAULT 0,
  raw_json TEXT NOT NULL,
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_jobs_status ON jobs(status);
CREATE INDEX IF NOT EXISTS idx_status_history_job ON status_history(job_id);
CREATE INDEX IF NOT EXISTS idx_audit_log_job ON audit_log(job_id);
CREATE INDEX IF NOT EXISTS idx_status_history_to_status_created ON status_history(to_status, created_at);
CREATE INDEX IF NOT EXISTS idx_search_runs_created ON search_runs(created_at);
CREATE INDEX IF NOT EXISTS idx_extension_windows_last_seen ON extension_windows(last_seen_at);
CREATE INDEX IF NOT EXISTS idx_extension_tabs_window_id ON extension_tabs(window_id);
