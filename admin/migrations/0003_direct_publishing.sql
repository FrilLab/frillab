-- Publishing no longer goes through GitHub: these tables are what readers see.
-- The public site reads only them, the revision they name, and media marked public.
-- `publications` and `publication_items` keep their old records and get no new ones.

-- One row per public article. It changes in one transaction with posts.published_revision_id.
CREATE TABLE published_posts (
  post_id TEXT PRIMARY KEY NOT NULL REFERENCES posts (id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES post_revisions (id),
  language TEXT NOT NULL,
  slug TEXT NOT NULL,
  title TEXT NOT NULL,
  description TEXT NOT NULL,
  category TEXT NOT NULL,
  topic TEXT,
  -- JSON array.
  tags TEXT NOT NULL,
  translation_key TEXT NOT NULL,
  -- Media ID of the picture in lists.
  thumb TEXT,
  -- The text as safe HTML, one immutable object in R2.
  html_key TEXT NOT NULL UNIQUE,
  -- JSON array for the table of contents.
  headings TEXT NOT NULL,
  -- Version of the code that made the HTML. The schedule renders older ones again.
  renderer INTEGER NOT NULL,
  -- Lower case, for search.
  search_title TEXT NOT NULL,
  search_text TEXT NOT NULL,
  published_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX published_posts_address ON published_posts (language, slug);
CREATE INDEX published_posts_recent ON published_posts (language, published_at DESC, post_id);
CREATE INDEX published_posts_by_topic ON published_posts (language, topic);
CREATE INDEX published_posts_by_category ON published_posts (language, category);
CREATE INDEX published_posts_by_translation ON published_posts (translation_key, language);

-- Every list as a sorted range, so a page reads its ten rows wherever it is.
-- Facets: '' for everything, 'topic/…', 'category/…' and 'tag/…'. A language lists a translated
-- article once, in its own language or else in the original one.
CREATE TABLE published_lists (
  locale TEXT NOT NULL,
  facet TEXT NOT NULL,
  published_at TEXT NOT NULL,
  post_id TEXT NOT NULL REFERENCES published_posts (post_id) ON DELETE CASCADE,
  PRIMARY KEY (locale, facet, published_at DESC, post_id)
) WITHOUT ROWID;
CREATE INDEX published_lists_by_post ON published_lists (post_id);

-- A publication that was waiting for GitHub can no longer finish. Its articles go back to where they were.
UPDATE posts SET version = version + 1, status = (
    SELECT i.previous_status FROM publication_items i JOIN publications p ON p.id = i.publication_id AND p.active = 1 WHERE i.post_id = posts.id
  ) WHERE status = 'publishing' AND id IN (SELECT i.post_id FROM publication_items i JOIN publications p ON p.id = i.publication_id AND p.active = 1);
UPDATE posts SET version = version + 1, status = 'approved' WHERE status = 'publishing';
UPDATE posts SET last_error = NULL WHERE last_error IS NOT NULL;
UPDATE publications SET status = 'failed', active = NULL, error_message = 'publish.interrupted', completed_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE active = 1;
