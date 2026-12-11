/**
 * Family library: several phones keep the same library, synced through the app's server.
 *
 * Each phone keeps its whole library offline, as before. When online it sends the records it
 * changed (books, photos' details, labels, label values, collections and a few shared settings) and asks
 * for everything changed since it last asked. Records are whole: a record with a later
 * `updatedAt` replaces the earlier one ("last change wins"), and deletions are records too
 * (`deletedAt`). Photos' images travel separately, once each: they never change once taken.
 *
 * A family has an invite (`<id>.<secret>`, carried by the invite link), and each phone in it
 * has its own key (`<id>.<memberId>~<key>`, a "member token") and a role:
 *   owner    everything; never demoted or removed by others (one person; that person's
 *            other phones, joined with their PIN, are owners too)
 *   manager  everything but touching the owner: people, the invite, phones and their roles
 *   member   the library, and only their own person: can't add or remove people
 * The invite only joins; families from before roles have no owner until a phone claims it.
 *
 * Endpoints (all but creation need `Authorization: Bearer <token>`; a member token unless
 * said otherwise):
 *   POST   /api/family                  { name? }: create a family: { token, invite } (caller owns it)
 *   PUT    /api/family/name             owner/manager: { name }
 *   GET    /api/family                  invite or member token: { createdAt, records? , me?, ... }
 *   POST   /api/family/join             invite token: a new phone, as a member: { token }
 *   GET    /api/family/changes?since=N  records after N, in order: { records, last, more }
 *   POST   /api/family/push             { records: [{ kind, id, data, updatedAt }] }
 *                                       → { applied, rejected, restore } (see filterRecords)
 *   PUT    /api/family/me               { personId, pin? }: who uses this phone; with the
 *                                       person's PIN, any phone may become them (and gets
 *                                       the role of their other phone)
 *   PUT    /api/family/pin              { personId, pin | null }: set or remove a person's PIN
 *                                       (that person's own phones, owner/manager)
 *   POST   /api/family/claim            become the owner of a family that has none
 *   GET    /api/family/invite           owner/manager: { invite }
 *   POST   /api/family/rotate           owner/manager: a new invite (old links stop joining)
 *   PATCH  /api/family/members/<id>     owner/manager: { role: 'manager' | 'member' }
 *   DELETE /api/family/members/<id>     owner/manager, or the phone itself (leaving)
 *   PUT    /api/family/blobs/<photoId>  a photo's images (see packPhoto); GET reads them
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
	/** Hash of the invite's secret. */
	secretHash: string;
	createdAt: number;
	/** Shown to everyone, also on the join question ('' for families from before names). */
	name?: string;
}

export const FAMILY_NAME_MAX = 60;
const cleanName = (v: unknown) =>
	typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, FAMILY_NAME_MAX) : '';

export const ROLES = ['owner', 'manager', 'member'] as const;
export type Role = (typeof ROLES)[number];

/** A phone in a family. */
export interface Member {
	id: string;
	keyHash: string;
	role: Role;
	/** The person ('person' record id) using this phone; null until chosen. */
	personId: string | null;
	createdAt: number;
	seenAt: number | null;
	removedAt: number | null;
}

/** What the app is told about a phone (no key). */
export type MemberInfo = Omit<Member, 'keyHash' | 'removedAt'>;

/** The family's records: D1 in production, memory in dev and tests. */
export interface FamilyStore {
	getFamily(id: string): Promise<Family | null>;
	createFamily(f: Family): Promise<void>;
	setSecretHash(id: string, hash: string): Promise<void>;
	setName(id: string, name: string): Promise<void>;
	/** The invite's secret (null for families from before roles, until a phone joins with it). */
	getInvite(id: string): Promise<string | null>;
	setInvite(id: string, secret: string): Promise<void>;
	/** Keeps each record unless the stored one is as new or newer. Returns how many changed. */
	upsert(familyId: string, records: SyncRecord[]): Promise<number>;
	changes(familyId: string, since: number, limit: number): Promise<StoredRecord[]>;
	count(familyId: string): Promise<number>;
	/** The stored records of one kind with these ids. */
	getRecords(familyId: string, kind: RecordKind, ids: string[]): Promise<StoredRecord[]>;
	addMember(familyId: string, m: Member): Promise<void>;
	getMember(familyId: string, id: string): Promise<Member | null>;
	/** Phones not removed. */
	listMembers(familyId: string): Promise<Member[]>;
	updateMember(
		familyId: string,
		id: string,
		patch: Partial<Pick<Member, 'role' | 'personId' | 'seenAt' | 'removedAt'>>
	): Promise<void>;
	getPin(familyId: string, personId: string): Promise<PinRow | null>;
	/** null removes it. */
	setPin(familyId: string, personId: string, pin: PinRow | null): Promise<void>;
	/** The people with a PIN. */
	listPins(familyId: string): Promise<string[]>;
	/** Families no phone has used since `before` (by `seenAt`, else creation), oldest first. */
	idleFamilies(before: number, limit: number): Promise<string[]>;
	/** Removes a family and everything in it (records, phones, PINs). */
	deleteFamily(id: string): Promise<void>;
}

/** A person's PIN, as a slow hash, with its wrong tries. */
export interface PinRow {
	hash: string;
	salt: string;
	fails: number;
	lockedUntil: number | null;
	updatedAt: number;
}

/** PINs: 4 to 8 digits. 5 wrong tries lock it for 15 minutes. */
export const PIN = /^\d{4,8}$/;
const PIN_TRIES = 5;
const PIN_LOCK_MS = 15 * 60_000;

async function pinHash(pin: string, salt: string): Promise<string> {
	const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pin), 'PBKDF2', false, [
		'deriveBits'
	]);
	const bits = await crypto.subtle.deriveBits(
		{ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: 100_000 },
		key,
		256
	);
	return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Photos' images, by key: Workers KV in production. */
export interface BlobStore {
	getBytes(key: string): Promise<ArrayBuffer | null>;
	put(key: string, value: ArrayBuffer): Promise<void>;
}

/** A family no phone has used for this long is removed (see sweepIdleFamilies). */
export const FAMILY_IDLE_DAYS = 365;

/** Photos' images to remove with a family: Workers KV in production. */
export interface BlobCleaner {
	/** Keys starting with `prefix` (up to 1000). */
	list(prefix: string): Promise<string[]>;
	delete(key: string): Promise<void>;
}

/** Removes a family, its records and its photos' images. False if there was none. */
export async function deleteFamily(
	store: FamilyStore,
	blobs: BlobCleaner,
	id: string
): Promise<boolean> {
	if (!(await store.getFamily(id))) return false;
	await store.deleteFamily(id);
	// Images after the rows: a family half-removed still can't be opened.
	for (;;) {
		const keys = await blobs.list(`fam:${id}:b:`);
		if (!keys.length) break;
		for (let i = 0; i < keys.length; i += 25)
			await Promise.all(keys.slice(i, i + 25).map((k) => blobs.delete(k)));
		if (keys.length < 1000) break;
	}
	return true;
}

/**
 * Removes families no phone has used for `idleDays` (a daily scheduled run). At most `limit`
 * per run, so storage's daily allowance of deletes isn't used up. Returns the ids removed.
 */
export async function sweepIdleFamilies(
	store: FamilyStore,
	blobs: BlobCleaner,
	now = Date.now(),
	idleDays = FAMILY_IDLE_DAYS,
	limit = 10
): Promise<string[]> {
	if (!(idleDays > 0)) return [];
	const ids = await store.idleFamilies(now - idleDays * 86_400_000, limit);
	for (const id of ids) await deleteFamily(store, blobs, id);
	return ids;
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

interface Caller {
	family: Family;
	/** Null when the caller holds the invite (only joining and checking it are allowed). */
	member: Member | null;
}

async function authorize(req: Request, store: FamilyStore): Promise<Caller> {
	const m = /^Bearer\s+([A-Za-z0-9]{6,40})\.(\S+)$/.exec(req.headers.get('authorization') ?? '');
	if (!m) throw new FamilyError('forbidden', 403);
	const f = await store.getFamily(m[1]!);
	if (!f) throw new FamilyError('forbidden', 403);
	const mt = /^([A-Za-z0-9]{6,20})~([A-Za-z0-9]{16,64})$/.exec(m[2]!);
	if (mt) {
		const member = await store.getMember(f.id, mt[1]!);
		if (!member || member.removedAt !== null || (await sha256Hex(mt[2]!)) !== member.keyHash)
			throw new FamilyError('forbidden', 403);
		return { family: f, member };
	}
	if ((await sha256Hex(m[2]!)) !== f.secretHash) throw new FamilyError('forbidden', 403);
	return { family: f, member: null };
}

const canManage = (m: Member) => m.role === 'owner' || m.role === 'manager';

async function newMember(
	store: FamilyStore,
	familyId: string,
	role: Role,
	now: number
): Promise<string> {
	const id = randomString(10);
	const key = randomString(32);
	await store.addMember(familyId, {
		id,
		keyHash: await sha256Hex(key),
		role,
		personId: null,
		createdAt: now,
		seenAt: now,
		removedAt: null
	});
	return `${familyId}.${id}~${key}`;
}

const info = ({ keyHash: _k, removedAt: _r, ...m }: Member): MemberInfo => m;

/**
 * What a member may not send: people other than their own person, and removing anyone.
 * Owners and managers may send everything.
 */
export function filterRecords(
	member: Member,
	records: SyncRecord[]
): { allowed: SyncRecord[]; rejected: SyncRecord[] } {
	if (canManage(member)) return { allowed: records, rejected: [] };
	const allowed: SyncRecord[] = [];
	const rejected: SyncRecord[] = [];
	for (const r of records) {
		let ok = true;
		if (r.kind === 'person') {
			const data = JSON.parse(r.data) as { deletedAt?: unknown };
			ok = r.id === member.personId && (data.deletedAt ?? null) === null;
		}
		(ok ? allowed : rejected).push(r);
	}
	return { allowed, rejected };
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
		const raw = await req.text().catch(() => '');
		let name = '';
		try {
			name = cleanName((JSON.parse(raw || '{}') as { name?: unknown }).name);
		} catch {
			// no name
		}
		await store.createFamily({ id, secretHash: await sha256Hex(secret), createdAt: now, name });
		await store.setInvite(id, secret);
		const token = await newMember(store, id, 'owner', now);
		return json({ token, invite: `${id}.${secret}` }, 201);
	}
	const { family, member } = await authorize(req, store);
	if (!member) {
		// The invite: check it, or join with it.
		if (path === '/api/family' && req.method === 'GET')
			return json({
				name: family.name ?? '',
				createdAt: family.createdAt,
				records: await store.count(family.id)
			});
		if (path === '/api/family/join' && req.method === 'POST') {
			// Families from before roles: learn the invite from the first phone that shows it.
			const secret = (req.headers.get('authorization') ?? '').split('.').slice(1).join('.');
			if (!(await store.getInvite(family.id))) await store.setInvite(family.id, secret);
			const body = (await req.text().catch(() => '')).slice(0, 1000);
			let personId: string | null = null;
			try {
				const p = (JSON.parse(body || '{}') as { personId?: unknown }).personId;
				if (typeof p === 'string' && ID.test(p)) personId = p;
			} catch {
				// no body: who it is comes later
			}
			const token = await newMember(store, family.id, 'member', now);
			if (personId) {
				const id = token.split('.')[1]!.split('~')[0]!;
				await store.updateMember(family.id, id, { personId });
			}
			return json({ token }, 201);
		}
		throw new FamilyError('forbidden', 403);
	}
	// At most one write a day per phone for "last seen".
	if (!member.seenAt || now - member.seenAt > 86_400_000)
		await store.updateMember(family.id, member.id, { seenAt: now });
	if (path === '/api/family' && req.method === 'GET') {
		const members = await store.listMembers(family.id);
		return json({
			name: family.name ?? '',
			createdAt: family.createdAt,
			me: info(member),
			members: members.map(info),
			hasOwner: members.some((m) => m.role === 'owner'),
			pins: await store.listPins(family.id)
		});
	}
	if (path === '/api/family/me' && req.method === 'PUT') {
		const body = (await readJson(req, 1000)) as { personId?: unknown; pin?: unknown } | null;
		const personId = body?.personId;
		if (typeof personId !== 'string' || !ID.test(personId)) throw new FamilyError('bad person');
		if (typeof body?.pin === 'string' && personId !== member.personId) {
			// With the person's PIN, this phone becomes them, with the role of their other phone.
			const row = await store.getPin(family.id, personId);
			const [rec] = await store.getRecords(family.id, 'person', [personId]);
			const gone = !rec || (JSON.parse(rec.data) as { deletedAt?: unknown }).deletedAt != null;
			if (!row || gone) throw new FamilyError('no-pin', 404);
			if (row.lockedUntil && row.lockedUntil > now) throw new FamilyError('pin-locked', 429);
			if ((await pinHash(body.pin, row.salt)) !== row.hash) {
				const fails = row.fails + 1;
				await store.setPin(family.id, personId, {
					...row,
					fails: fails >= PIN_TRIES ? 0 : fails,
					lockedUntil: fails >= PIN_TRIES ? now + PIN_LOCK_MS : row.lockedUntil
				});
				throw new FamilyError(fails >= PIN_TRIES ? 'pin-locked' : 'wrong-pin', 403);
			}
			if (row.fails) await store.setPin(family.id, personId, { ...row, fails: 0 });
			const others = (await store.listMembers(family.id)).filter(
				(m) => m.id !== member.id && m.personId === personId
			);
			const rank = (r: Role) => ROLES.indexOf(r);
			const role = others.reduce<Role>(
				(best, m) => (rank(m.role) < rank(best) ? m.role : best),
				member.role
			);
			await store.updateMember(family.id, member.id, { personId, role });
			return json({ ok: true, role });
		}
		if (personId !== member.personId && !canManage(member)) {
			// A member chooses once, when the phone joins: an existing person (a child's first
			// phone, say) or a new one. Once that person is in the family, the member stays them.
			const own = member.personId
				? await store.getRecords(family.id, 'person', [member.personId])
				: [];
			// ...unless that person was removed: then they choose again.
			const kept = own.some(
				(r) => (JSON.parse(r.data) as { deletedAt?: unknown }).deletedAt == null
			);
			if (kept) throw new FamilyError('not-allowed', 403);
			// Nor someone another phone is using: they could then change that person.
			const others = await store.listMembers(family.id);
			if (others.some((m) => m.id !== member.id && m.personId === personId))
				throw new FamilyError('taken', 409);
		}
		await store.updateMember(family.id, member.id, { personId });
		return json({ ok: true });
	}
	if (path === '/api/family/pin' && req.method === 'PUT') {
		const body = (await readJson(req, 1000)) as { personId?: unknown; pin?: unknown } | null;
		const personId = body?.personId;
		if (typeof personId !== 'string' || !ID.test(personId)) throw new FamilyError('bad person');
		if (personId !== member.personId && !canManage(member))
			throw new FamilyError('not-allowed', 403);
		if (body?.pin === null) {
			await store.setPin(family.id, personId, null);
			return json({ ok: true });
		}
		if (typeof body?.pin !== 'string' || !PIN.test(body.pin)) throw new FamilyError('bad pin');
		const salt = randomString(16);
		await store.setPin(family.id, personId, {
			hash: await pinHash(body.pin, salt),
			salt,
			fails: 0,
			lockedUntil: null,
			updatedAt: now
		});
		return json({ ok: true });
	}
	if (path === '/api/family/name' && req.method === 'PUT') {
		if (!canManage(member)) throw new FamilyError('not-allowed', 403);
		const name = cleanName(((await readJson(req, 1000)) as { name?: unknown } | null)?.name);
		await store.setName(family.id, name);
		return json({ name });
	}
	if (path === '/api/family/claim' && req.method === 'POST') {
		const members = await store.listMembers(family.id);
		if (members.some((m) => m.role === 'owner')) throw new FamilyError('has-owner', 409);
		await store.updateMember(family.id, member.id, { role: 'owner' });
		return json({ ok: true });
	}
	if (path === '/api/family/invite' && req.method === 'GET') {
		if (!canManage(member)) throw new FamilyError('not-allowed', 403);
		const invite = await store.getInvite(family.id);
		if (!invite) throw new FamilyError('no-invite', 404);
		return json({ invite: `${family.id}.${invite}` });
	}
	const memberPath = /^\/api\/family\/members\/([A-Za-z0-9]{6,20})$/.exec(path);
	if (memberPath) {
		const target = await store.getMember(family.id, memberPath[1]!);
		if (!target || target.removedAt !== null) throw new FamilyError('not-found', 404);
		const self = target.id === member.id;
		if (req.method === 'DELETE') {
			if (!self && (!canManage(member) || target.role === 'owner'))
				throw new FamilyError('not-allowed', 403);
			await store.updateMember(family.id, target.id, { removedAt: now });
			return json({ ok: true });
		}
		if (req.method === 'PATCH') {
			const role = ((await readJson(req, 1000)) as { role?: unknown } | null)?.role;
			if (role !== 'manager' && role !== 'member') throw new FamilyError('bad role');
			if (!canManage(member) || target.role === 'owner') throw new FamilyError('not-allowed', 403);
			await store.updateMember(family.id, target.id, { role });
			return json({ ok: true });
		}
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
		const { allowed, rejected } = filterRecords(member, records);
		const applied = allowed.length ? await store.upsert(family.id, allowed) : 0;
		// The family's own version of what was refused, so the phone can put it back.
		const restore = rejected.length
			? await store.getRecords(
					family.id,
					'person',
					rejected.map((r) => r.id)
				)
			: [];
		return json({
			applied,
			rejected: rejected.map(({ kind, id }) => ({ kind, id })),
			restore
		});
	}
	if (path === '/api/family/rotate' && req.method === 'POST') {
		if (!canManage(member)) throw new FamilyError('not-allowed', 403);
		const secret = randomString(32);
		await store.setSecretHash(family.id, await sha256Hex(secret));
		await store.setInvite(family.id, secret);
		return json({ invite: `${family.id}.${secret}` });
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
	const families = new Map<string, Family & { seq: number; invite?: string }>();
	const records = new Map<string, StoredRecord & { familyId: string }>();
	const members = new Map<string, Member & { familyId: string }>();
	const pins = new Map<string, PinRow>();
	return {
		async getPin(familyId, personId) {
			const r = pins.get(`${familyId}|${personId}`);
			return r ? { ...r } : null;
		},
		async setPin(familyId, personId, pin) {
			if (pin) pins.set(`${familyId}|${personId}`, { ...pin });
			else pins.delete(`${familyId}|${personId}`);
		},
		async listPins(familyId) {
			return [...pins.keys()]
				.filter((k) => k.startsWith(`${familyId}|`))
				.map((k) => k.slice(familyId.length + 1));
		},
		async getInvite(id) {
			return families.get(id)?.invite ?? null;
		},
		async setInvite(id, secret) {
			const f = families.get(id);
			if (f) f.invite = secret;
		},
		async getRecords(familyId, kind, ids) {
			return ids
				.map((id) => records.get(`${familyId}|${kind}|${id}`))
				.filter((r) => r !== undefined)
				.map(({ kind, id, data, updatedAt, seq }) => ({ kind, id, data, updatedAt, seq }));
		},
		async addMember(familyId, m) {
			members.set(`${familyId}|${m.id}`, { ...m, familyId });
		},
		async getMember(familyId, id) {
			const m = members.get(`${familyId}|${id}`);
			if (!m) return null;
			const { familyId: _f, ...rest } = m;
			return rest;
		},
		async listMembers(familyId) {
			return [...members.values()]
				.filter((m) => m.familyId === familyId && m.removedAt === null)
				.map(({ familyId: _f, ...rest }) => rest)
				.sort((a, b) => a.createdAt - b.createdAt);
		},
		async updateMember(familyId, id, patch) {
			const m = members.get(`${familyId}|${id}`);
			if (m) Object.assign(m, patch);
		},
		async getFamily(id) {
			const f = families.get(id);
			return f
				? { id: f.id, secretHash: f.secretHash, createdAt: f.createdAt, name: f.name ?? '' }
				: null;
		},
		async setName(id, name) {
			const f = families.get(id);
			if (f) f.name = name;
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
		},
		async idleFamilies(before, limit) {
			const lastUse = (f: Family) =>
				Math.max(
					f.createdAt,
					...[...members.values()].filter((m) => m.familyId === f.id).map((m) => m.seenAt ?? 0)
				);
			return [...families.values()]
				.map((f) => ({ id: f.id, at: lastUse(f) }))
				.filter((f) => f.at < before)
				.sort((a, b) => a.at - b.at)
				.slice(0, limit)
				.map((f) => f.id);
		},
		async deleteFamily(id) {
			families.delete(id);
			for (const map of [records, members, pins] as Map<string, unknown>[])
				for (const k of [...map.keys()]) if (k.startsWith(`${id}|`)) map.delete(k);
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
	type Row = {
		id: string;
		key_hash: string;
		role: Role;
		person_id: string | null;
		created_at: number;
		seen_at: number | null;
		removed_at: number | null;
	};
	const member = (r: Row): Member => ({
		id: r.id,
		keyHash: r.key_hash,
		role: r.role,
		personId: r.person_id,
		createdAt: r.created_at,
		seenAt: r.seen_at,
		removedAt: r.removed_at
	});
	const COLS = 'id, key_hash, role, person_id, created_at, seen_at, removed_at';
	return {
		async getPin(familyId, personId) {
			const r = await db
				.prepare(
					'SELECT hash, salt, fails, locked_until, updated_at FROM pins WHERE family_id = ?1 AND person_id = ?2'
				)
				.bind(familyId, personId)
				.first<{
					hash: string;
					salt: string;
					fails: number;
					locked_until: number | null;
					updated_at: number;
				}>();
			return r
				? {
						hash: r.hash,
						salt: r.salt,
						fails: r.fails,
						lockedUntil: r.locked_until,
						updatedAt: r.updated_at
					}
				: null;
		},
		async setPin(familyId, personId, pin) {
			if (!pin) {
				await db
					.prepare('DELETE FROM pins WHERE family_id = ?1 AND person_id = ?2')
					.bind(familyId, personId)
					.run();
				return;
			}
			await db
				.prepare(
					`INSERT INTO pins (family_id, person_id, hash, salt, fails, locked_until, updated_at)
					 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
					 ON CONFLICT (family_id, person_id) DO UPDATE SET hash = ?3, salt = ?4, fails = ?5,
					 locked_until = ?6, updated_at = ?7`
				)
				.bind(familyId, personId, pin.hash, pin.salt, pin.fails, pin.lockedUntil, pin.updatedAt)
				.run();
		},
		async listPins(familyId) {
			const { results } = await db
				.prepare('SELECT person_id FROM pins WHERE family_id = ?1')
				.bind(familyId)
				.all<{ person_id: string }>();
			return results.map((r) => r.person_id);
		},
		async getInvite(id) {
			const r = await db
				.prepare('SELECT invite FROM families WHERE id = ?1')
				.bind(id)
				.first<{ invite: string | null }>();
			return r?.invite ?? null;
		},
		async setInvite(id, secret) {
			await db.prepare('UPDATE families SET invite = ?2 WHERE id = ?1').bind(id, secret).run();
		},
		async getRecords(familyId, kind, ids) {
			if (!ids.length) return [];
			const { results } = await db
				.prepare(
					`SELECT kind, id, data, updated_at AS updatedAt, seq FROM records
					 WHERE family_id = ?1 AND kind = ?2 AND id IN (SELECT value FROM json_each(?3))`
				)
				.bind(familyId, kind, JSON.stringify(ids))
				.all<StoredRecord>();
			return results;
		},
		async addMember(familyId, m) {
			await db
				.prepare(`INSERT INTO members (family_id, ${COLS}) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`)
				.bind(familyId, m.id, m.keyHash, m.role, m.personId, m.createdAt, m.seenAt, m.removedAt)
				.run();
		},
		async getMember(familyId, id) {
			const r = await db
				.prepare(`SELECT ${COLS} FROM members WHERE family_id = ?1 AND id = ?2`)
				.bind(familyId, id)
				.first<Row>();
			return r ? member(r) : null;
		},
		async listMembers(familyId) {
			const { results } = await db
				.prepare(
					`SELECT ${COLS} FROM members WHERE family_id = ?1 AND removed_at IS NULL
					 ORDER BY created_at`
				)
				.bind(familyId)
				.all<Row>();
			return results.map(member);
		},
		async updateMember(familyId, id, patch) {
			const cols: Record<string, string> = {
				role: 'role',
				personId: 'person_id',
				seenAt: 'seen_at',
				removedAt: 'removed_at'
			};
			const keys = Object.keys(patch).filter((k) => k in cols) as (keyof typeof patch)[];
			if (!keys.length) return;
			const set = keys.map((k, i) => `${cols[k]} = ?${i + 3}`).join(', ');
			await db
				.prepare(`UPDATE members SET ${set} WHERE family_id = ?1 AND id = ?2`)
				.bind(familyId, id, ...keys.map((k) => patch[k] ?? null))
				.run();
		},
		async getFamily(id) {
			const r = await db
				.prepare('SELECT id, secret_hash, created_at, name FROM families WHERE id = ?1')
				.bind(id)
				.first<{ id: string; secret_hash: string; created_at: number; name: string | null }>();
			return r
				? { id: r.id, secretHash: r.secret_hash, createdAt: r.created_at, name: r.name ?? '' }
				: null;
		},
		async setName(id, name) {
			await db.prepare('UPDATE families SET name = ?2 WHERE id = ?1').bind(id, name).run();
		},
		async createFamily(f) {
			await db
				.prepare(
					'INSERT INTO families (id, secret_hash, created_at, seq, name) VALUES (?1, ?2, ?3, 0, ?4)'
				)
				.bind(f.id, f.secretHash, f.createdAt, f.name ?? '')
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
		},
		async idleFamilies(before, limit) {
			const { results } = await db
				.prepare(
					`SELECT f.id AS id, MAX(f.created_at, COALESCE(MAX(m.seen_at), 0)) AS at
					 FROM families f LEFT JOIN members m ON m.family_id = f.id
					 GROUP BY f.id HAVING at < ?1 ORDER BY at LIMIT ?2`
				)
				.bind(before, limit)
				.all<{ id: string }>();
			return results.map((r) => r.id);
		},
		async deleteFamily(id) {
			await db.batch(
				['records', 'members', 'pins']
					.map((t) => db.prepare(`DELETE FROM ${t} WHERE family_id = ?1`).bind(id))
					.concat(db.prepare('DELETE FROM families WHERE id = ?1').bind(id))
			);
		}
	};
}
