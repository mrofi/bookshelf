/**
 * Family library: several phones keep the same library, synced through the app's server.
 *
 * Each phone keeps its whole library offline, as before. When online it sends the records it
 * changed (books, photos' details, labels, label values, collections and a few shared settings) and asks
 * for everything changed since it last asked. Records are whole: a record with a later
 * `updatedAt` replaces the earlier one ("last change wins"), and deletions are records too
 * (`deletedAt`). Photos' images travel separately, once each: they never change once taken.
 *
 * A family is an id and a secret; phones hold `<id>.<secret>` (the invite link carries it).
 *
 * Endpoints (all but creation need `Authorization: Bearer <id>.<secret>`):
 *   POST /api/family                  create a family: { token }
 *   GET  /api/family                  check the token: { createdAt, records }
 *   GET  /api/family/changes?since=N  records after N, in order: { records, last, more }
 *   POST /api/family/push             { records: [{ kind, id, data, updatedAt }] }
 *   PUT  /api/family/blobs/<photoId>  a photo's images (see packPhoto); GET reads them
 *   POST /api/family/rotate           new secret, so the old invite link stops working
 *
 * No imports: the Worker and the dev server both use it.
 */

export const RECORD_KINDS = [
	'book',
	'photo',
	'label',
	'labelValue',
	'setting',
	'collection',
	'person'
] as const;
export type RecordKind = (typeof RECORD_KINDS)[number];

export interface SyncRecord {
	kind: RecordKind;
	id: string;
	/** The record as JSON text. */
	data: string;
	updatedAt: number;
}

export interface StoredRecord extends SyncRecord {
	seq: number;
}

export interface Family {
	id: string;
	secretHash: string;
	createdAt: number;
}

/** The family's records: D1 in production, memory in dev and tests. */
export interface FamilyStore {
	getFamily(id: string): Promise<Family | null>;
	createFamily(f: Family): Promise<void>;
	setSecretHash(id: string, hash: string): Promise<void>;
	/** Keeps each record unless the stored one is as new or newer. Returns how many changed. */
	upsert(familyId: string, records: SyncRecord[]): Promise<number>;
	changes(familyId: string, since: number, limit: number): Promise<StoredRecord[]>;
	count(familyId: string): Promise<number>;
}

/** Photos' images, by key: Workers KV in production. */
export interface BlobStore {
	getBytes(key: string): Promise<ArrayBuffer | null>;
	put(key: string, value: ArrayBuffer): Promise<void>;
}

export const FAMILY_LIMITS = {
	/** Records in one push. */
	push: 200,
	/** Bytes of one push. */
	pushBytes: 1_500_000,
	/** Bytes of one record's data. */
	record: 200_000,
	/** Records in one changes page. */
	page: 300,
	/** Bytes of one photo's images. */
	blob: 4_000_000
};

export class FamilyError extends Error {
	constructor(
		readonly code: string,
		readonly status = 400
	) {
		super(code);
	}
}

const blobKey = (familyId: string, photoId: string) => `fam:${familyId}:b:${photoId}`;
const ID = /^[A-Za-z0-9_-]{1,100}$/;

async function sha256Hex(text: string): Promise<string> {
	const d = new Uint8Array(
		await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text) as BufferSource)
	);
	return Array.from(d, (x) => x.toString(16).padStart(2, '0')).join('');
}

function randomString(len: number): string {
	const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	const r = crypto.getRandomValues(new Uint8Array(len));
	return Array.from(r, (x) => abc[x % abc.length]).join('');
}

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}

/** Checks a push's records. Throws FamilyError when one cannot be used. */
export function parseRecords(raw: unknown): SyncRecord[] {
	const list = (raw as { records?: unknown } | null)?.records;
	if (!Array.isArray(list)) throw new FamilyError('records must be a list');
	if (list.length > FAMILY_LIMITS.push) throw new FamilyError('too many records');
	return list.map((r: Partial<SyncRecord>) => {
		if (!r || !RECORD_KINDS.includes(r.kind as RecordKind)) throw new FamilyError('bad kind');
		if (typeof r.id !== 'string' || !ID.test(r.id)) throw new FamilyError('bad id');
		if (typeof r.data !== 'string' || r.data.length > FAMILY_LIMITS.record)
			throw new FamilyError('bad data');
		try {
			JSON.parse(r.data);
		} catch {
			throw new FamilyError('bad data');
		}
		if (typeof r.updatedAt !== 'number' || !Number.isFinite(r.updatedAt) || r.updatedAt < 0)
			throw new FamilyError('bad updatedAt');
		return { kind: r.kind as RecordKind, id: r.id, data: r.data, updatedAt: r.updatedAt };
	});
}

async function authorize(req: Request, store: FamilyStore): Promise<Family> {
	const m = /^Bearer\s+([A-Za-z0-9]{6,40})\.(\S+)$/.exec(req.headers.get('authorization') ?? '');
	if (!m) throw new FamilyError('forbidden', 403);
	const f = await store.getFamily(m[1]!);
	if (!f || (await sha256Hex(m[2]!)) !== f.secretHash) throw new FamilyError('forbidden', 403);
	return f;
}

async function readJson(req: Request, max: number): Promise<unknown> {
	if (Number(req.headers.get('content-length') ?? 0) > max) throw new FamilyError('too large', 413);
	const text = await req.text();
	if (text.length > max) throw new FamilyError('too large', 413);
	try {
		return JSON.parse(text);
	} catch {
		throw new FamilyError('not JSON');
	}
}

/** Free plan limits (D1 and KV writes a day) and other storage failures, for the app. */
function storageError(e: unknown): FamilyError {
	const msg = e instanceof Error ? e.message : String(e);
	if (/limit|quota|exceeded|429|too many/i.test(msg)) return new FamilyError('daily-limit', 429);
	return new FamilyError('storage', 503);
}

/** Answers /api/family requests; null for any other path. */
export async function handleFamilyRequest(
	req: Request,
	store: FamilyStore,
	blobs: BlobStore,
	now = Date.now()
): Promise<Response | null> {
	const url = new URL(req.url);
	const path = url.pathname;
	if (path !== '/api/family' && !path.startsWith('/api/family/')) return null;
	try {
		try {
			return await route(req, url, path, store, blobs, now);
		} catch (e) {
			throw e instanceof FamilyError ? e : storageError(e);
		}
	} catch (e) {
		const err = e as FamilyError;
		return json({ error: err.code }, err.status);
	}
}

async function route(
	req: Request,
	url: URL,
	path: string,
	store: FamilyStore,
	blobs: BlobStore,
	now: number
): Promise<Response> {
	if (path === '/api/family' && req.method === 'POST') {
		const id = randomString(12);
		const secret = randomString(32);
		await store.createFamily({ id, secretHash: await sha256Hex(secret), createdAt: now });
		return json({ token: `${id}.${secret}` }, 201);
	}
	const family = await authorize(req, store);
	if (path === '/api/family' && req.method === 'GET') {
		return json({ createdAt: family.createdAt, records: await store.count(family.id) });
	}
	if (path === '/api/family/changes' && req.method === 'GET') {
		const since = Math.max(0, Number(url.searchParams.get('since')) || 0);
		const limit = FAMILY_LIMITS.page;
		const rows = await store.changes(family.id, since, limit + 1);
		const page = rows.slice(0, limit);
		return json({
			records: page,
			last: page.length ? page[page.length - 1]!.seq : since,
			more: rows.length > limit
		});
	}
	if (path === '/api/family/push' && req.method === 'POST') {
		const records = parseRecords(await readJson(req, FAMILY_LIMITS.pushBytes));
		const applied = records.length ? await store.upsert(family.id, records) : 0;
		return json({ applied });
	}
	if (path === '/api/family/rotate' && req.method === 'POST') {
		const secret = randomString(32);
		await store.setSecretHash(family.id, await sha256Hex(secret));
		return json({ token: `${family.id}.${secret}` });
	}
	const blob = /^\/api\/family\/blobs\/([A-Za-z0-9_-]{1,100})$/.exec(path);
	if (blob) {
		const key = blobKey(family.id, blob[1]!);
		if (req.method === 'GET') {
			const bytes = await blobs.getBytes(key);
			if (!bytes) throw new FamilyError('not-found', 404);
			return new Response(bytes, {
				headers: {
					'content-type': 'application/octet-stream',
					// A photo id's images never change.
					'cache-control': 'private, max-age=31536000, immutable'
				}
			});
		}
		if (req.method === 'PUT') {
			if (Number(req.headers.get('content-length') ?? 0) > FAMILY_LIMITS.blob)
				throw new FamilyError('too large', 413);
			const bytes = await req.arrayBuffer();
			if (bytes.byteLength > FAMILY_LIMITS.blob) throw new FamilyError('too large', 413);
			if (!unpackPhoto(bytes)) throw new FamilyError('bad photo');
			await blobs.put(key, bytes);
			return json({ ok: true });
		}
	}
	throw new FamilyError('not-found', 404);
}

// ---- photos' images: both sizes in one stored value, so each photo costs one write ----

export interface PackedPhoto {
	thumb: Uint8Array;
	thumbType: string;
	full: Uint8Array;
	fullType: string;
}

/** [4-byte header length][header JSON][thumb bytes][full bytes] */
export function packPhoto(p: PackedPhoto): Uint8Array {
	const header = new TextEncoder().encode(
		JSON.stringify({ t: p.thumbType, f: p.fullType, n: p.thumb.length })
	);
	const out = new Uint8Array(4 + header.length + p.thumb.length + p.full.length);
	new DataView(out.buffer).setUint32(0, header.length);
	out.set(header, 4);
	out.set(p.thumb, 4 + header.length);
	out.set(p.full, 4 + header.length + p.thumb.length);
	return out;
}

export function unpackPhoto(buf: ArrayBuffer | Uint8Array): PackedPhoto | null {
	const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
	if (bytes.length < 4) return null;
	const hl = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
	if (hl > 1000 || 4 + hl > bytes.length) return null;
	try {
		const h = JSON.parse(new TextDecoder().decode(bytes.subarray(4, 4 + hl))) as {
			t?: unknown;
			f?: unknown;
			n?: unknown;
		};
		const n = Number(h.n);
		const start = 4 + hl;
		if (!Number.isInteger(n) || n < 0 || start + n > bytes.length) return null;
		const type = (v: unknown) =>
			typeof v === 'string' && /^image\/[a-z+.-]+$/.test(v) ? v : 'image/jpeg';
		return {
			thumbType: type(h.t),
			fullType: type(h.f),
			thumb: bytes.slice(start, start + n),
			full: bytes.slice(start + n)
		};
	} catch {
		return null;
	}
}

// ---- stores ----

/** Keeps everything in memory: the dev server and tests. */
export function memoryFamilyStore(): FamilyStore {
	const families = new Map<string, Family & { seq: number }>();
	const records = new Map<string, StoredRecord & { familyId: string }>();
	return {
		async getFamily(id) {
			const f = families.get(id);
			return f ? { id: f.id, secretHash: f.secretHash, createdAt: f.createdAt } : null;
		},
		async createFamily(f) {
			families.set(f.id, { ...f, seq: 0 });
		},
		async setSecretHash(id, hash) {
			const f = families.get(id);
			if (f) f.secretHash = hash;
		},
		async upsert(familyId, list) {
			const f = families.get(familyId)!;
			let applied = 0;
			for (const r of list) {
				const key = `${familyId}|${r.kind}|${r.id}`;
				const old = records.get(key);
				if (old && old.updatedAt >= r.updatedAt) continue;
				records.set(key, { ...r, familyId, seq: ++f.seq });
				applied++;
			}
			return applied;
		},
		async changes(familyId, since, limit) {
			return [...records.values()]
				.filter((r) => r.familyId === familyId && r.seq > since)
				.sort((a, b) => a.seq - b.seq)
				.slice(0, limit)
				.map(({ kind, id, data, updatedAt, seq }) => ({ kind, id, data, updatedAt, seq }));
		},
		async count(familyId) {
			return [...records.values()].filter((r) => r.familyId === familyId).length;
		}
	};
}

/** The part of the D1 binding used here. */
export interface D1Like {
	prepare(sql: string): D1Statement;
	batch(statements: D1Statement[]): Promise<{ meta?: { changes?: number } }[]>;
}
interface D1Statement {
	bind(...values: unknown[]): D1Statement;
	first<T>(): Promise<T | null>;
	all<T>(): Promise<{ results: T[] }>;
	run(): Promise<{ meta?: { changes?: number } }>;
}

/** Tables: see migrations/0001_family.sql. */
export function d1FamilyStore(db: D1Like): FamilyStore {
	return {
		async getFamily(id) {
			const r = await db
				.prepare('SELECT id, secret_hash, created_at FROM families WHERE id = ?1')
				.bind(id)
				.first<{ id: string; secret_hash: string; created_at: number }>();
			return r ? { id: r.id, secretHash: r.secret_hash, createdAt: r.created_at } : null;
		},
		async createFamily(f) {
			await db
				.prepare('INSERT INTO families (id, secret_hash, created_at, seq) VALUES (?1, ?2, ?3, 0)')
				.bind(f.id, f.secretHash, f.createdAt)
				.run();
		},
		async setSecretHash(id, hash) {
			await db.prepare('UPDATE families SET secret_hash = ?2 WHERE id = ?1').bind(id, hash).run();
		},
		async upsert(familyId, list) {
			// One transaction: reserve sequence numbers, then write every newer record with one
			// statement (the records travel as a single JSON parameter).
			const [, res] = await db.batch([
				db.prepare('UPDATE families SET seq = seq + ?2 WHERE id = ?1').bind(familyId, list.length),
				db
					.prepare(
						`INSERT INTO records (family_id, kind, id, data, updated_at, seq)
						 SELECT ?1, json_extract(j.value, '$.kind'), json_extract(j.value, '$.id'),
						        json_extract(j.value, '$.data'), json_extract(j.value, '$.updatedAt'),
						        (SELECT seq FROM families WHERE id = ?1) - ?2 + j.key + 1
						 FROM json_each(?3) AS j WHERE true
						 ON CONFLICT (family_id, kind, id) DO UPDATE SET
						   data = excluded.data, updated_at = excluded.updated_at, seq = excluded.seq
						 WHERE excluded.updated_at > records.updated_at`
					)
					.bind(familyId, list.length, JSON.stringify(list))
			]);
			return res?.meta?.changes ?? 0;
		},
		async changes(familyId, since, limit) {
			const { results } = await db
				.prepare(
					`SELECT kind, id, data, updated_at AS updatedAt, seq FROM records
					 WHERE family_id = ?1 AND seq > ?2 ORDER BY seq LIMIT ?3`
				)
				.bind(familyId, since, limit)
				.all<StoredRecord>();
			return results;
		},
		async count(familyId) {
			const r = await db
				.prepare('SELECT COUNT(*) AS n FROM records WHERE family_id = ?1')
				.bind(familyId)
				.first<{ n: number }>();
			return r?.n ?? 0;
		}
	};
}
