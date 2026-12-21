-- FrilLab Daily Security News Pipeline Schema (Cloudflare D1 & Local SQLite compatible)
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS source_cursors (
  source_id TEXT PRIMARY KEY,
  cursor_value TEXT,
  last_modified_at TEXT,
  last_success_at TEXT,
  last_attempt_at TEXT,
  last_status TEXT NOT NULL DEFAULT 'idle',
  last_error TEXT,
  items_collected_total INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS raw_advisories (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source_id TEXT NOT NULL,
  external_id TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  trust_tier TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  url TEXT NOT NULL,
  severity TEXT,
  cvss_score REAL,
  status TEXT NOT NULL DEFAULT 'active',
  affected_packages_json TEXT NOT NULL DEFAULT '[]',
  affected_versions_json TEXT NOT NULL DEFAULT '[]',
  fixed_versions_json TEXT NOT NULL DEFAULT '[]',
  references_json TEXT NOT NULL DEFAULT '[]',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  published_at TEXT,
  modified_at TEXT,
  collected_at TEXT NOT NULL,
  content_hash TEXT NOT NULL,
  raw_payload_json TEXT NOT NULL,
  UNIQUE(source_id, external_id)
);

CREATE INDEX IF NOT EXISTS idx_raw_advisories_canonical ON raw_advisories(canonical_id);
CREATE INDEX IF NOT EXISTS idx_raw_advisories_modified ON raw_advisories(modified_at);

CREATE TABLE IF NOT EXISTS canonical_advisories (
  canonical_id TEXT PRIMARY KEY,
  primary_source_id TEXT NOT NULL,
  title TEXT NOT NULL,
  summary TEXT NOT NULL,
  primary_url TEXT NOT NULL,
  severity TEXT NOT NULL DEFAULT 'UNKNOWN',
  cvss_score REAL,
  is_kev INTEGER NOT NULL DEFAULT 0,
  kev_due_date TEXT,
  status TEXT NOT NULL DEFAULT 'active',
  categories_json TEXT NOT NULL DEFAULT '[]',
  affected_products_json TEXT NOT NULL DEFAULT '[]',
  affected_versions_json TEXT NOT NULL DEFAULT '[]',
  fixed_versions_json TEXT NOT NULL DEFAULT '[]',
  source_urls_json TEXT NOT NULL DEFAULT '[]',
  aliases_json TEXT NOT NULL DEFAULT '[]',
  conflict_flag INTEGER NOT NULL DEFAULT 0,
  conflict_notes_json TEXT NOT NULL DEFAULT '[]',
  source_count INTEGER NOT NULL DEFAULT 1,
  revision INTEGER NOT NULL DEFAULT 1,
  content_hash TEXT NOT NULL,
  published_at TEXT,
  modified_at TEXT,
  first_collected_at TEXT NOT NULL,
  last_collected_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_canonical_status_mod ON canonical_advisories(status, modified_at);

CREATE TABLE IF NOT EXISTS advisory_aliases (
  alias TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL,
  created_at TEXT NOT NULL,
  FOREIGN KEY (canonical_id) REFERENCES canonical_advisories(canonical_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_advisory_aliases_canonical ON advisory_aliases(canonical_id);

CREATE TABLE IF NOT EXISTS episodes (
  episode_id TEXT PRIMARY KEY,
  canonical_id TEXT NOT NULL UNIQUE,
  target_date_kst TEXT NOT NULL,
  state TEXT NOT NULL,
  relevance_score INTEGER NOT NULL DEFAULT 0,
  selection_reasons_json TEXT NOT NULL DEFAULT '[]',
  advisory_revision_at_draft INTEGER NOT NULL DEFAULT 1,
  advisory_hash_at_draft TEXT,
  owner_approved INTEGER NOT NULL DEFAULT 0,
  owner_approved_at TEXT,
  owner_approved_by TEXT,
  editorial_record_json TEXT,
  verification_report_json TEXT,
  project_json TEXT,
  youtube_metadata_json TEXT,
  rendered_video_path TEXT,
  thumbnail_path TEXT,
  captions_srt_path TEXT,
  youtube_video_id TEXT UNIQUE,
  published_at TEXT,
  revision_count INTEGER NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (canonical_id) REFERENCES canonical_advisories(canonical_id)
);

CREATE INDEX IF NOT EXISTS idx_episodes_state ON episodes(state);
CREATE INDEX IF NOT EXISTS idx_episodes_date ON episodes(target_date_kst);

CREATE TABLE IF NOT EXISTS episode_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  episode_id TEXT NOT NULL,
  from_state TEXT,
  to_state TEXT NOT NULL,
  actor TEXT NOT NULL,
  note TEXT,
  metadata_json TEXT,
  created_at TEXT NOT NULL,
  FOREIGN KEY (episode_id) REFERENCES episodes(episode_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_episode_events_episode ON episode_events(episode_id);

CREATE TABLE IF NOT EXISTS ai_cache (
  cache_key TEXT PRIMARY KEY,
  provider TEXT NOT NULL,
  model TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  response_json TEXT NOT NULL,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS ai_budget_usage (
  date_kst TEXT NOT NULL,
  provider TEXT NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 0,
  input_tokens INTEGER NOT NULL DEFAULT 0,
  output_tokens INTEGER NOT NULL DEFAULT 0,
  neurons_used INTEGER NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (date_kst, provider)
);

CREATE TABLE IF NOT EXISTS correction_notices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  episode_id TEXT NOT NULL,
  canonical_id TEXT NOT NULL,
  trigger_reason TEXT NOT NULL,
  previous_hash TEXT,
  new_hash TEXT,
  previous_status TEXT,
  new_status TEXT,
  draft_notice_ko TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  resolved_at TEXT,
  FOREIGN KEY (episode_id) REFERENCES episodes(episode_id) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_corrections_episode ON correction_notices(episode_id, resolved);
