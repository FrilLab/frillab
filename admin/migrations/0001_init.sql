-- D1 holds everything about an article except its text. The text of each revision
-- is one immutable Markdown object in R2, found through post_revisions.content_key.
-- Times are UTC ISO 8601 strings, which sort correctly as text.

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  identity_provider TEXT NOT NULL CHECK (identity_provider IN ('access', 'access-service', 'local')),
  -- The provider's permanent ID. NULL until an invited person signs in for the first time.
  identity_subject TEXT,
  email TEXT COLLATE NOCASE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'editor', 'author', 'automation')),
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (identity_provider, identity_subject),
  UNIQUE (identity_provider, email),
  CHECK (email IS NOT NULL OR role = 'automation')
);

CREATE TABLE posts (
  id TEXT PRIMARY KEY,
  -- Grows with every change. Writers name the version they read, so nobody overwrites unseen work.
  version INTEGER NOT NULL DEFAULT 1,
  status TEXT NOT NULL CHECK (status IN ('draft', 'review', 'approved', 'publishing', 'published', 'archived')),
  author_id TEXT NOT NULL REFERENCES users (id),
  -- Copied from the current revision in the same transaction, for lists, search and conflict checks.
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  title_key TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  -- NULL while a draft has none. Review requires one.
  topic TEXT,
  language TEXT NOT NULL,
  translation_key TEXT NOT NULL,
  origin_key TEXT UNIQUE,
  current_revision_id TEXT NOT NULL REFERENCES post_revisions (id) DEFERRABLE INITIALLY DEFERRED,
  -- What readers see. It changes only when a publication is confirmed on the live site.
  published_revision_id TEXT REFERENCES post_revisions (id) DEFERRABLE INITIALLY DEFERRED,
  published_slug TEXT,
  -- First publication. Kept when an article is withdrawn.
  published_at TEXT,
  validation TEXT,
  review_note TEXT,
  last_error TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX posts_recent ON posts (updated_at DESC);
CREATE INDEX posts_by_status ON posts (status, updated_at DESC);
CREATE INDEX posts_by_category ON posts (category, updated_at DESC);
CREATE INDEX posts_by_topic ON posts (topic, updated_at DESC);
CREATE INDEX posts_by_author ON posts (author_id, updated_at DESC);
CREATE INDEX posts_by_slug ON posts (language, slug);
CREATE INDEX posts_by_title ON posts (language, title_key);
CREATE INDEX posts_by_translation ON posts (translation_key);
CREATE INDEX posts_by_current ON posts (current_revision_id);
CREATE INDEX posts_by_published ON posts (published_revision_id) WHERE published_revision_id IS NOT NULL;
-- Two articles can never hold one public address.
CREATE UNIQUE INDEX posts_public_address ON posts (language, published_slug) WHERE published_slug IS NOT NULL;

-- Addresses an article used before. The build redirects them.
CREATE TABLE post_aliases (
  language TEXT NOT NULL,
  slug TEXT NOT NULL,
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  PRIMARY KEY (language, slug)
) WITHOUT ROWID;
CREATE INDEX post_aliases_by_post ON post_aliases (post_id);

CREATE TABLE post_revisions (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  reason TEXT NOT NULL CHECK (reason IN ('autosave', 'save', 'import', 'restore', 'conflict')),
  -- All public metadata of this revision as JSON, so an approval covers it too.
  meta TEXT NOT NULL,
  content_key TEXT NOT NULL UNIQUE,
  -- SHA-256 over metadata and text. The live site reports the same value.
  content_hash TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL,
  UNIQUE (post_id, revision_number)
);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES post_revisions (id) ON DELETE CASCADE,
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'changes_requested')),
  note TEXT,
  decided_by TEXT NOT NULL REFERENCES users (id),
  created_at TEXT NOT NULL
);
CREATE INDEX approvals_by_revision ON approvals (revision_id, created_at DESC);
CREATE INDEX approvals_by_post ON approvals (post_id);

CREATE TABLE publications (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('preparing', 'checking', 'deploying', 'done', 'failed')),
  -- 1 while running, otherwise NULL. UNIQUE therefore allows one running publication at a time.
  active INTEGER UNIQUE CHECK (active = 1),
  title TEXT NOT NULL,
  deployment_reference TEXT,
  deployment_url TEXT,
  requested_by TEXT NOT NULL REFERENCES users (id),
  requested_at TEXT NOT NULL,
  released_at TEXT,
  completed_at TEXT,
  error_message TEXT
);
CREATE INDEX publications_recent ON publications (requested_at DESC);

-- One publication can carry several articles. No foreign keys: the record outlives a deleted draft.
CREATE TABLE publication_items (
  publication_id TEXT NOT NULL REFERENCES publications (id) ON DELETE CASCADE,
  post_id TEXT NOT NULL,
  revision_id TEXT NOT NULL,
  action TEXT NOT NULL CHECK (action IN ('publish', 'archive')),
  title TEXT NOT NULL,
  -- What the live site must report before the publication counts as done.
  content_hash TEXT NOT NULL,
  previous_status TEXT NOT NULL,
  PRIMARY KEY (publication_id, post_id)
) WITHOUT ROWID;

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  -- New for every upload. A key that cleanup may be deleting is therefore never used again.
  content_key TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  purpose TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  width INTEGER,
  height INTEGER,
  animated INTEGER NOT NULL DEFAULT 0,
  name TEXT NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  thumb TEXT REFERENCES media (id),
  source_hash TEXT,
  source_bytes INTEGER NOT NULL,
  -- 1 only while a released article uses the file.
  public INTEGER NOT NULL DEFAULT 0 CHECK (public IN (0, 1)),
  trashed_at TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX media_recent ON media (created_at DESC);
CREATE INDEX media_by_source ON media (source_hash) WHERE source_hash IS NOT NULL;
CREATE INDEX media_by_thumb ON media (thumb) WHERE thumb IS NOT NULL;
CREATE INDEX media_public ON media (public) WHERE public = 1;

-- Everyone who uploaded a file. Identical files are stored once.
CREATE TABLE media_owners (
  media_id TEXT NOT NULL REFERENCES media (id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users (id),
  PRIMARY KEY (media_id, user_id)
) WITHOUT ROWID;

-- No foreign key on media_id: a draft may name a file that is missing, and review reports it.
CREATE TABLE revision_media (
  media_id TEXT NOT NULL,
  revision_id TEXT NOT NULL REFERENCES post_revisions (id) ON DELETE CASCADE,
  PRIMARY KEY (media_id, revision_id)
) WITHOUT ROWID;
CREATE INDEX revision_media_by_revision ON revision_media (revision_id);

-- Objects in R2 that no row points to: a save in progress, one that failed, or a deleted text.
-- D1 and R2 share no transaction, so this list is what makes leftovers findable.
CREATE TABLE loose_objects (
  key TEXT PRIMARY KEY,
  created_at TEXT NOT NULL
) WITHOUT ROWID;

CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL REFERENCES users (id),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX audit_logs_by_target ON audit_logs (target_type, target_id, created_at DESC);

CREATE TABLE idempotency_keys (
  key TEXT PRIMARY KEY,
  request_hash TEXT NOT NULL,
  status INTEGER,
  response TEXT,
  created_at TEXT NOT NULL
) WITHOUT ROWID;
