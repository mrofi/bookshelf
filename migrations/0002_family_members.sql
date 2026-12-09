-- Each phone in a family, with its own key and role (see src/lib/family-sync.ts).
CREATE TABLE IF NOT EXISTS members (
	family_id TEXT NOT NULL,
	id TEXT NOT NULL,
	key_hash TEXT NOT NULL,
	-- 'owner', 'manager' or 'member'
	role TEXT NOT NULL,
	-- The person (a 'person' record's id) who uses this phone; null until chosen.
	person_id TEXT,
	created_at INTEGER NOT NULL,
	seen_at INTEGER,
	removed_at INTEGER,
	PRIMARY KEY (family_id, id)
);

-- The invite's secret, so owners and managers can show the link (they no longer hold it):
-- set at creation, on a new invite, or when a phone from before roles joins with it.
ALTER TABLE families ADD COLUMN invite TEXT;
