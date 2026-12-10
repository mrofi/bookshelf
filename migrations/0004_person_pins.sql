-- A person's PIN, so another phone can become that person (see src/lib/family-sync.ts).
-- Only a slow hash is kept; wrong tries lock the PIN for a while.
CREATE TABLE IF NOT EXISTS pins (
	family_id TEXT NOT NULL,
	person_id TEXT NOT NULL,
	hash TEXT NOT NULL,
	salt TEXT NOT NULL,
	fails INTEGER NOT NULL DEFAULT 0,
	locked_until INTEGER,
	updated_at INTEGER NOT NULL,
	PRIMARY KEY (family_id, person_id)
);
