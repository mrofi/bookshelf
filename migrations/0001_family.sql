-- Family libraries (see src/lib/family-sync.ts).
CREATE TABLE IF NOT EXISTS families (
	id TEXT PRIMARY KEY,
	secret_hash TEXT NOT NULL,
	created_at INTEGER NOT NULL,
	-- The last sequence number given to a record: the change feed's position.
	seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS records (
	family_id TEXT NOT NULL,
	kind TEXT NOT NULL,
	id TEXT NOT NULL,
	data TEXT NOT NULL,
	updated_at INTEGER NOT NULL,
	seq INTEGER NOT NULL,
	PRIMARY KEY (family_id, kind, id)
);

CREATE INDEX IF NOT EXISTS records_by_seq ON records (family_id, seq);
