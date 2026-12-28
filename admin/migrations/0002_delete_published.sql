-- Set on a withdrawal that deletes the article once the live site no longer has it.
ALTER TABLE publication_items ADD COLUMN remove INTEGER NOT NULL DEFAULT 0 CHECK (remove IN (0, 1));
