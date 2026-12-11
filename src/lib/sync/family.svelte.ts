/**
 * Family library, on this phone: notices local changes, sends them, and takes the family's.
 * The server side and the protocol are described in #lib/family-sync.ts.
 *
 * Local changes are noticed with Dexie hooks, so every way of changing the library is
 * covered. Changes written by sync itself are marked on their transaction and not sent back.
 * What still has to be sent is kept in localStorage (it must survive a closed app), as
 * "kind:id" → a counter, so a record changed again while being sent is sent again.
 */
import { db, withReadingDefaults, type Book, type Photo } from '#lib/db/schema.js';
import { diag } from '#lib/diagnostics.js';
import { appCopies, openTransactions } from '#lib/db/tx-watch.js';
import { getSetting, PROFILE_SETTING, setSetting } from '#lib/db/settings.js';
import { isBlank } from '#lib/db/books.js';
import { touchMe } from '#lib/people.js';
import { apiUrl, getServer, normalizeServer, setServer } from '#lib/api-base.js';
import { ChallengeFailed, challengeHeaders } from '#lib/challenge.js';
import {
	FAMILY_LIMITS,
	packPhoto,
	unpackPhoto,
	type MemberInfo,
	type RecordKind,
	type Role,
	type StoredRecord,
	type SyncRecord
} from '#lib/family-sync.js';

/** Settings that are about the library, so the family shares them. */
export const SYNCED_SETTINGS: ReadonlySet<string> = new Set(['defaultCurrency']);
/**
 * Settings that hold a list (collections, people): each item travels on its own, so two
 * phones changing different items both keep their change.
 */
const LISTS = { collections: 'collection', people: 'person' } as const satisfies Record<
	string,
	RecordKind
>;
type ListKey = keyof typeof LISTS;
const LIST_OF: Partial<Record<RecordKind, ListKey>> = {
	collection: 'collections',
	person: 'people'
};
const isList = (key: string): key is ListKey => key in LISTS;
/** Set once collections have been sent one by one (phones that synced the whole list before). */
const COLLECTIONS_V2 = 'bookshelf:family:collections-v2';

type ListItem = { id: string; createdAt?: number; updatedAt?: number };
const itemsOf = (v: unknown): ListItem[] =>
	Array.isArray(v) ? v.filter((c) => c && typeof (c as ListItem).id === 'string') : [];
const changedAt = (c: ListItem) => c.updatedAt ?? c.createdAt ?? 0;

/** Marks the items that differ between two versions of a list. */
function markItems(key: ListKey, before: unknown, after: unknown) {
	const old = new Map(itemsOf(before).map((c) => [c.id, JSON.stringify(c)]));
	for (const c of itemsOf(after)) if (old.get(c.id) !== JSON.stringify(c)) mark(LISTS[key], c.id);
}
/**
 * This phone's member token, `<familyId>.<memberId>~<key>` (or, on a phone from before
 * roles, the invite `<familyId>.<secret>` until it is swapped); device-local.
 */
export const TOKEN_SETTING = 'familyToken';

const LS = {
	dirty: 'bookshelf:family:dirty',
	cursor: 'bookshelf:family:cursor',
	uploaded: 'bookshelf:family:uploaded',
	waiting: 'bookshelf:family:waiting',
	/** The person this phone last told the server it is. */
	me: 'bookshelf:family:me'
};
const isMemberToken = (t: string) => t.includes('~');

export type FamilyStatus =
	| 'off'
	| 'idle'
	| 'syncing'
	| 'offline'
	| 'error'
	| 'limit'
	/** The invite link was changed: this phone must join again. */
	| 'removed';

/** For the UI. */
export const family = $state({
	joined: false,
	status: 'off' as FamilyStatus,
	lastSyncedAt: null as number | null,
	/** Changes on this phone not sent yet. */
	pending: 0,
	/** This phone's role; null until the server has said. */
	role: null as Role | null,
	memberId: null as string | null,
	/** The phones in the family. */
	members: [] as MemberInfo[],
	/** False for a family from before roles, until a phone claims it. */
	hasOwner: true,
	/** The family's name ('' until someone names it). */
	name: '',
	/** People with a PIN: another phone can become them with it. */
	pins: [] as string[]
});

/** Owners and managers: people, the invite, phones and roles. */
export const canManageFamily = () => !family.joined || family.role !== 'member';

// ---- what to send ----

let enabled = false;
let dirty: Record<string, number> = {};
let version = 0;

function readJson<T>(key: string, fallback: T): T {
	try {
		const raw = localStorage.getItem(key);
		return raw ? (JSON.parse(raw) as T) : fallback;
	} catch {
		return fallback;
	}
}
function writeJson(key: string, value: unknown): void {
	try {
		localStorage.setItem(key, JSON.stringify(value));
	} catch {
		// full: kept in memory until the next write
	}
}

let saveQueued = false;
function saveDirty() {
	family.pending = Object.keys(dirty).length;
	if (saveQueued) return;
	saveQueued = true;
	queueMicrotask(() => {
		saveQueued = false;
		writeJson(LS.dirty, dirty);
	});
}

function mark(kind: RecordKind, id: string) {
	if (!enabled) return;
	dirty[`${kind}:${id}`] = ++version;
	saveDirty();
	schedule(4000);
}

type HookTx = { __familySync?: boolean } | undefined;
const fromSync = (tx: unknown) => !!(tx as HookTx)?.__familySync;

let hooked = false;
/** Watches the library's tables. Runs once, before anything writes. */
export function installFamilyHooks(): void {
	if (hooked) return;
	hooked = true;
	const tables = [
		['book', db.books],
		['photo', db.photos],
		['label', db.labels],
		['labelValue', db.labelValues]
	] as const;
	for (const [kind, table] of tables) {
		// Dexie's hook types differ per table; the arguments used here are the same.
		const t = table as unknown as {
			hook(event: 'creating', fn: (key: unknown, obj: { id: string }, tx: unknown) => void): void;
			hook(
				event: 'updating',
				fn: (mods: unknown, key: unknown, obj: unknown, tx: unknown) => void
			): void;
		};
		t.hook('creating', (_key, obj, tx) => {
			if (!fromSync(tx)) mark(kind, obj.id);
		});
		t.hook('updating', (_mods, key, _obj, tx) => {
			if (!fromSync(tx)) mark(kind, String(key));
		});
	}
	db.settings.hook('creating', (_key, obj, tx) => {
		if (fromSync(tx)) return;
		if (isList(obj.key)) return markItems(obj.key, [], obj.value);
		if (!SYNCED_SETTINGS.has(obj.key)) return;
		obj.updatedAt = Date.now();
		mark('setting', obj.key);
	});
	db.settings.hook('updating', (mods, key, obj, tx) => {
		if (fromSync(tx)) return;
		if (isList(String(key))) {
			// A changed list arrives whole: Dexie only splits plain objects into parts.
			const next = (mods as Record<string, unknown>).value;
			if (next !== undefined) markItems(String(key) as ListKey, obj.value, next);
			return;
		}
		if (!SYNCED_SETTINGS.has(String(key))) return;
		mark('setting', String(key));
		return { updatedAt: Date.now() };
	});
}

// ---- talking to the server ----

export class FamilyFailed extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}

let token = '';

async function api(
	path: string,
	init: RequestInit = {},
	auth = token,
	server = getServer()
): Promise<Response> {
	let res: Response;
	try {
		res = await fetch(apiUrl(path, server), {
			...init,
			headers: { ...(init.headers ?? {}), ...(auth ? { authorization: `Bearer ${auth}` } : {}) },
			signal: AbortSignal.timeout(60_000)
		});
	} catch {
		throw new FamilyFailed(navigator.onLine === false ? 'offline' : 'network');
	}
	if (!res.ok) {
		const data = (await res.json().catch(() => ({}))) as { error?: string };
		throw new FamilyFailed(data.error ?? `http-${res.status}`);
	}
	return res;
}

const apiJson = async <T>(path: string, init?: RequestInit, auth?: string, server?: string) =>
	(await (await api(path, init, auth, server)).json()) as T;

async function load(kind: RecordKind, id: string): Promise<{ updatedAt?: number } | undefined> {
	switch (kind) {
		case 'book':
			return db.books.get(id);
		case 'photo':
			return db.photos.get(id);
		case 'label':
			return db.labels.get(id);
		case 'labelValue':
			return db.labelValues.get(id);
		case 'setting':
			return db.settings.get(id);
		case 'collection':
		case 'person': {
			const c = itemsOf((await db.settings.get(LIST_OF[kind]!))?.value).find((x) => x.id === id);
			return c ? { ...c, updatedAt: changedAt(c) } : undefined;
		}
	}
}

let uploaded = new Set<string>();

async function uploadPhoto(p: Photo): Promise<void> {
	const packed = packPhoto({
		thumb: new Uint8Array(await p.thumbBlob.arrayBuffer()),
		thumbType: p.thumbBlob.type || 'image/jpeg',
		full: new Uint8Array(await p.blob.arrayBuffer()),
		fullType: p.blob.type || 'image/jpeg'
	});
	await api(`/api/family/blobs/${encodeURIComponent(p.id)}`, {
		method: 'PUT',
		headers: { 'content-type': 'application/octet-stream' },
		body: packed as BodyInit
	});
	uploaded.add(p.id);
	writeJson(LS.uploaded, [...uploaded]);
}

/** Sends what changed here, a chunk at a time. */
async function push(): Promise<void> {
	const entries = Object.entries(dirty);
	let chunk: SyncRecord[] = [];
	let sent: [string, number][] = [];
	let bytes = 0;
	const flush = async () => {
		if (chunk.length) {
			const res = await apiJson<{
				rejected?: { kind: RecordKind; id: string }[];
				restore?: StoredRecord[];
			}>('/api/family/push', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ records: chunk })
			});
			if (res.rejected?.length) await undoRejected(res.rejected, res.restore ?? []);
		}
		for (const [key, ver] of sent) if (dirty[key] === ver) delete dirty[key];
		saveDirty();
		chunk = [];
		sent = [];
		bytes = 0;
	};
	for (const [key, ver] of entries) {
		const at = key.indexOf(':');
		const kind = key.slice(0, at) as RecordKind;
		const id = key.slice(at + 1);
		const rec = await load(kind, id);
		if (!rec) {
			// Removed for good here (a blank book left unsaved): nothing to send.
			sent.push([key, ver]);
			continue;
		}
		let data: unknown = rec;
		if (kind === 'book') {
			const b = rec as Book;
			// "Add manually" makes an empty book first; it is sent once it has something.
			if (b.deletedAt === null && isBlank(b)) continue;
		} else if (kind === 'photo') {
			const { blob: _b, thumbBlob: _t, ...meta } = rec as Photo;
			if (meta.deletedAt === null && !uploaded.has(meta.id)) await uploadPhoto(rec as Photo);
			data = meta;
		} else if (kind === 'setting') {
			data = { value: (rec as { value: unknown }).value };
		}
		const text = JSON.stringify(data);
		if (text.length > FAMILY_LIMITS.record) {
			sent.push([key, ver]); // too big to share (should not happen); kept on this phone
			continue;
		}
		chunk.push({ kind, id, data: text, updatedAt: rec.updatedAt ?? Date.now() });
		sent.push([key, ver]);
		bytes += text.length;
		if (chunk.length >= FAMILY_LIMITS.push || bytes > FAMILY_LIMITS.pushBytes * 0.7) await flush();
	}
	await flush();
}

async function downloadPhoto(id: string) {
	const res = await api(`/api/family/blobs/${encodeURIComponent(id)}`);
	const p = unpackPhoto(await res.arrayBuffer());
	if (!p) throw new FamilyFailed('bad-photo');
	return p;
}

/**
 * Writes the family's records here when they are newer. Photos whose images cannot be
 * fetched yet (not uploaded yet, or offline) wait and are tried again next time.
 */
export async function applyRecords(records: StoredRecord[]): Promise<StoredRecord[]> {
	const waiting: StoredRecord[] = [];
	// A few at a time, with a pause between: one long write would keep the screen's reads
	// (the library, people, collections) waiting until all of it was done.
	// Pictures are big writes: only a few go in one batch, so a phone writing slowly
	// doesn't keep "Add" or the library waiting for long.
	const batches: StoredRecord[][] = [];
	let batch: StoredRecord[] = [];
	let weight = 0;
	for (const r of records) {
		const w = r.kind === 'photo' ? APPLY_BATCH / APPLY_PHOTOS : 1;
		if (batch.length && weight + w > APPLY_BATCH) {
			batches.push(batch);
			batch = [];
			weight = 0;
		}
		batch.push(r);
		weight += w;
	}
	if (batch.length) batches.push(batch);
	for (const [i, b] of batches.entries()) {
		// The pause lets the screen's reads and this phone's own saves go first.
		if (i > 0) await new Promise((r) => setTimeout(r, 50));
		const started = performance.now();
		waiting.push(...(await applyBatch(b)));
		const ms = Math.round(performance.now() - started);
		if (ms > 400) {
			const photos = b.filter((r) => r.kind === 'photo').length;
			diag(
				`family: saving ${b.length} records (${photos} pictures) took ${ms} ms, ${lastBatchWait} ms of it waiting to start (${appCopies()} app copies open)`
			);
		}
	}
	saveDirty();
	writeJson(LS.uploaded, [...uploaded]);
	return waiting;
}

const APPLY_BATCH = 25;
/** Pictures in one batch at most. */
const APPLY_PHOTOS = 3;

/** For the log: how long the last batch waited before storage let it start. */
let lastBatchWait = 0;

async function applyBatch(records: StoredRecord[]): Promise<StoredRecord[]> {
	const waiting: StoredRecord[] = [];
	const images = new Map<string, Awaited<ReturnType<typeof downloadPhoto>>>();
	for (const r of records) {
		if (r.kind !== 'photo') continue;
		const meta = JSON.parse(r.data) as Photo;
		if (meta.deletedAt !== null || (await db.photos.get(r.id))) continue;
		try {
			images.set(r.id, await downloadPhoto(r.id));
		} catch {
			waiting.push(r);
		}
	}
	await db.transaction(
		'rw',
		[db.books, db.photos, db.labels, db.labelValues, db.settings],
		async (tx) => {
			(tx as unknown as { __familySync: boolean }).__familySync = true;
			const began = performance.now();
			let first = true;
			for (const r of records) {
				const data = JSON.parse(r.data) as Record<string, unknown>;
				const local = await load(r.kind, r.id);
				if (first) {
					lastBatchWait = Math.round(performance.now() - began);
					first = false;
				}
				// Last change wins; a newer change here is sent on the next push.
				if (local && (local.updatedAt ?? 0) >= r.updatedAt) continue;
				const key = `${r.kind}:${r.id}`;
				if (dirty[key] !== undefined) delete dirty[key];
				switch (r.kind) {
					case 'book':
						await db.books.put(withReadingDefaults(data as unknown as Book));
						break;
					case 'label':
						await db.labels.put(data as never);
						break;
					case 'labelValue':
						await db.labelValues.put(data as never);
						break;
					case 'setting':
						if (SYNCED_SETTINGS.has(r.id))
							await db.settings.put({ key: r.id, value: data.value, updatedAt: r.updatedAt });
						break;
					case 'collection':
					case 'person': {
						const key = LIST_OF[r.kind]!;
						const list = itemsOf((await db.settings.get(key))?.value);
						const at = list.findIndex((c) => c.id === r.id);
						const item = { ...data, updatedAt: r.updatedAt } as ListItem;
						if (at >= 0) list[at] = item;
						else list.push(item);
						await db.settings.put({ key, value: list });
						break;
					}
					case 'photo': {
						uploaded.add(r.id);
						if (local) {
							await db.photos.put({ ...(local as Photo), ...(data as object) } as Photo);
							break;
						}
						const img = images.get(r.id);
						if (!img) break; // waiting, or deleted before this phone saw it
						await db.photos.put({
							...(data as unknown as Photo),
							blob: new Blob([img.full as BlobPart], { type: img.fullType }),
							thumbBlob: new Blob([img.thumb as BlobPart], { type: img.thumbType })
						});
						break;
					}
				}
			}
		}
	);
	return waiting;
}

async function pull(): Promise<void> {
	const before = readJson<StoredRecord[]>(LS.waiting, []);
	let waiting = before.length ? await applyRecords(before) : [];
	let since = readJson<number>(LS.cursor, 0);
	for (;;) {
		const page = await apiJson<{ records: StoredRecord[]; last: number; more: boolean }>(
			`/api/family/changes?since=${since}`
		);
		waiting = [...waiting, ...(await applyRecords(page.records))];
		since = page.last;
		writeJson(LS.cursor, since);
		writeJson(LS.waiting, waiting);
		if (!page.more) break;
	}
}

// ---- when to sync ----

let timer: ReturnType<typeof setTimeout> | null = null;
/** The sync under way, and the one asked for while it runs (one, however often asked). */
let current: Promise<void> | null = null;
let next: Promise<void> | null = null;
let ticker: ReturnType<typeof setInterval> | null = null;

function schedule(ms: number) {
	if (!enabled) return;
	if (timer) clearTimeout(timer);
	timer = setTimeout(() => {
		timer = null;
		void syncNow();
	}, ms);
}

/**
 * Sends this phone's changes, then takes the family's. Safe to call any time: asked while a
 * sync runs, it runs once more after it (changes made meanwhile may have been missed), and
 * resolves when that is done.
 */
export function syncNow(): Promise<void> {
	if (!enabled) return Promise.resolve();
	if (current) {
		next ??= current.then(() => {
			next = null;
			return syncNow();
		});
		return next;
	}
	current = run().finally(() => {
		current = null;
	});
	return current;
}

/**
 * Runs a sync, unless another copy of the app on this device is syncing right now (the
 * installed app and a browser tab share the storage): writing the same records twice at
 * once only keeps both waiting.
 */
async function run(): Promise<void> {
	const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
	if (!locks) return runSync();
	await locks.request('bookshelf-family-sync', { ifAvailable: true }, async (lock) => {
		if (!lock) {
			diag('family: another copy of the app is syncing; skipped');
			return;
		}
		await runSync();
	});
}

async function runSync(): Promise<void> {
	family.status = 'syncing';
	const started = performance.now();
	let last = started;
	// Steps that take long go to the diagnostics log, with what storage was busy meanwhile.
	const step = (what: string) => {
		const now = performance.now();
		if (now - last > 3000)
			diag(
				`family: ${what} took ${Math.round(now - last)} ms (pending ${family.pending}; open: ${openTransactions() || 'none'})`
			);
		last = now;
	};
	const slow = setInterval(
		() =>
			diag(
				`family: still syncing after ${Math.round((performance.now() - started) / 1000)} s (open: ${openTransactions() || 'none'})`
			),
		15_000
	);
	try {
		await ensureMemberToken();
		await sendMe();
		step('checking in');
		await push();
		step('sending');
		await pull();
		step('receiving');
		if (Date.now() - infoAt > 5 * 60_000) await refreshFamily();
		// After taking the family's changes, so the note is made on the latest of this person.
		if (await touchMe()) await push();
		family.status = 'idle';
		family.lastSyncedAt = Date.now();
	} catch (e) {
		const code = e instanceof FamilyFailed ? e.code : 'error';
		if (code === 'forbidden') {
			family.status = 'removed';
			stop();
			return;
		}
		family.status =
			code === 'offline' || code === 'network'
				? 'offline'
				: code === 'daily-limit'
					? 'limit'
					: code === 'slow-down'
						? 'idle'
						: 'error';
		if (code === 'slow-down') schedule(60_000);
		diag(`family: sync stopped: ${code}`);
	} finally {
		clearInterval(slow);
	}
}

const onVisible = () => {
	if (document.visibilityState === 'visible') schedule(500);
};
const onOnline = () => schedule(500);

/** `firstSyncAfter`: hold the first sync until then (app start-up); otherwise sync now. */
function start(firstSyncAfter?: Promise<unknown>) {
	enabled = true;
	family.joined = true;
	dirty = readJson(LS.dirty, {});
	version = Math.max(0, ...Object.values(dirty));
	uploaded = new Set(readJson<string[]>(LS.uploaded, []));
	family.pending = Object.keys(dirty).length;
	const role = readJson<{
		role: Role;
		memberId: string;
		hasOwner: boolean;
		name?: string;
	} | null>(LS_ROLE, null);
	if (role) Object.assign(family, role);
	// Phones that sent collections as one list before: send each one now.
	if (!readJson(COLLECTIONS_V2, false))
		void markAllCollections().then(() => {
			saveDirty();
			schedule(0);
		});
	document.addEventListener('visibilitychange', onVisible);
	window.addEventListener('online', onOnline);
	ticker = setInterval(() => {
		if (document.visibilityState === 'visible') void syncNow();
	}, 60_000);
	if (firstSyncAfter) void firstSyncAfter.then(() => schedule(0));
	else schedule(0);
}

function stop() {
	enabled = false;
	if (timer) clearTimeout(timer);
	if (ticker) clearInterval(ticker);
	timer = ticker = null;
	document.removeEventListener('visibilitychange', onVisible);
	window.removeEventListener('online', onOnline);
}

/** At app start: syncs if this phone is in a family. */
export async function initFamilySync(firstSyncAfter?: Promise<unknown>): Promise<void> {
	installFamilyHooks();
	token = await getSetting<string>(TOKEN_SETTING, '');
	if (token) start(firstSyncAfter);
}

async function markAllCollections() {
	await markList('collections');
	writeJson(COLLECTIONS_V2, true);
}

async function markList(key: ListKey) {
	for (const c of itemsOf((await db.settings.get(key))?.value))
		dirty[`${LISTS[key]}:${c.id}`] = ++version;
}

/** Everything here is to be sent: on creating or joining. */
async function markEverything() {
	const all = await Promise.all([
		db.books.toCollection().primaryKeys(),
		db.photos.toCollection().primaryKeys(),
		db.labels.toCollection().primaryKeys(),
		db.labelValues.toCollection().primaryKeys()
	]);
	const kinds: RecordKind[] = ['book', 'photo', 'label', 'labelValue'];
	all.forEach((ids, i) => {
		for (const id of ids) dirty[`${kinds[i]}:${String(id)}`] = ++version;
	});
	for (const key of SYNCED_SETTINGS)
		if (await db.settings.get(key)) dirty[`setting:${key}`] = ++version;
	for (const key of Object.keys(LISTS) as ListKey[]) await markList(key);
	writeJson(COLLECTIONS_V2, true);
	saveDirty();
}

async function begin(newToken: string, step: (what: string) => void = () => {}) {
	stop();
	for (const k of Object.values(LS)) localStorage.removeItem(k);
	dirty = {};
	version = 0;
	await setSetting(TOKEN_SETTING, newToken);
	token = newToken;
	localStorage.removeItem(LS_ROLE);
	infoAt = 0;
	Object.assign(family, {
		role: null,
		memberId: null,
		members: [],
		hasOwner: true,
		name: '',
		pins: []
	});
	step('token saved');
	await markEverything();
	step(`everything marked to send (${Object.keys(dirty).length})`);
	writeJson(LS.dirty, dirty);
	start();
}

/** The bot check for creating a family, if the server asks for one. */
async function familyChallenge(): Promise<Record<string, string>> {
	try {
		return await challengeHeaders(getServer());
	} catch (e) {
		throw new FamilyFailed(e instanceof ChallengeFailed ? e.code : 'challenge-failed');
	}
}

/** Starts a family library with this phone's library in it; this phone owns it. */
export async function createFamily(name = ''): Promise<void> {
	const { token: t } = await apiJson<{ token: string }>(
		'/api/family',
		{
			method: 'POST',
			headers: { 'content-type': 'application/json', ...(await familyChallenge()) },
			body: JSON.stringify({ name })
		},
		''
	);
	await begin(t);
	family.name = name;
}

/**
 * What an invite leads to, before joining: the family's name and size. `server` is the one
 * the invite link names ('' for the app's own; see serverFromHash).
 */
export async function inviteInfo(
	invite: string,
	server?: string
): Promise<{ name: string; records: number }> {
	return apiJson<{ name: string; records: number }>('/api/family', {}, invite, server);
}

/** Owners and managers: renames the family. */
export async function renameFamily(name: string): Promise<void> {
	const r = await apiJson<{ name: string }>('/api/family/name', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ name })
	});
	family.name = r.name;
	writeJson(LS_ROLE, { ...readJson(LS_ROLE, {}), name: r.name });
}

// ---- roles ----

let infoAt = 0;

/** The phones in the family and this phone's role. */
export async function refreshFamily(): Promise<void> {
	if (!token || !isMemberToken(token)) return;
	const r = await apiJson<{
		name: string;
		me: MemberInfo;
		members: MemberInfo[];
		hasOwner: boolean;
		pins?: string[];
	}>('/api/family');
	family.name = r.name;
	family.pins = r.pins ?? [];
	infoAt = Date.now();
	family.role = r.me.role;
	family.memberId = r.me.id;
	family.members = r.members;
	family.hasOwner = r.hasOwner;
	writeJson(LS_ROLE, {
		role: r.me.role,
		memberId: r.me.id,
		hasOwner: r.hasOwner,
		name: r.name
	});
}
const LS_ROLE = 'bookshelf:family:role';
/** The key from a join not finished yet (see joinFamily). */
const LS_JOINING = 'bookshelf:family:joining';

/** A phone from before roles holds the invite: swaps it for its own key (as a member). */
async function ensureMemberToken() {
	if (!token || isMemberToken(token)) return;
	const { token: t } = await apiJson<{ token: string }>('/api/family/join', { method: 'POST' });
	token = t;
	await setSetting(TOKEN_SETTING, t);
	localStorage.removeItem(LS.me);
	await refreshFamily();
}

/** Tells the server which person uses this phone, when that changed. */
/**
 * Whether this phone needs `personId`'s PIN to become them: in a family, unless it's the
 * owner's or a manager's, once it is someone already, or when another phone uses them.
 */
export function pinNeeded(personId: string, hasMe: boolean): boolean {
	if (!family.joined || canManageFamily()) return false;
	return hasMe || family.members.some((m) => m.id !== family.memberId && m.personId === personId);
}

/** What went wrong with a PIN, in words. */
export function pinErrorKey(e: unknown): string {
	const code = e instanceof FamilyFailed ? e.code : '';
	if (code === 'wrong-pin') return 'profile.pinWrong';
	if (code === 'pin-locked') return 'profile.pinLocked';
	if (code === 'no-pin') return 'profile.pinNone';
	if (code === 'bad pin') return 'profile.pinInvalid';
	return 'profile.pinOffline';
}

/** Sets (or with null, removes) a person's PIN: for that person's phones, owner and managers. */
export async function setPersonPin(personId: string, pin: string | null): Promise<void> {
	await apiJson('/api/family/pin', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ personId, pin })
	});
	family.pins = pin
		? [...new Set([...family.pins, personId])]
		: family.pins.filter((id) => id !== personId);
}

/**
 * Makes this phone someone who already uses another phone, with their PIN: the server checks
 * it and gives this phone that phone's role. The caller then switches the person here (setMe).
 * Fails with 'wrong-pin', 'pin-locked' or 'no-pin'.
 */
export async function becomePerson(personId: string, pin: string): Promise<void> {
	await apiJson('/api/family/me', {
		method: 'PUT',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ personId, pin })
	});
	writeJson(LS.me, personId);
	await refreshFamily().catch(() => {});
}

async function sendMe() {
	const id = await getSetting<string>(PROFILE_SETTING, '');
	if (!id || readJson<string>(LS.me, '') === id) return;
	try {
		await api('/api/family/me', {
			method: 'PUT',
			headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ personId: id })
		});
	} catch (e) {
		// A member choosing a new person when they already have one: the app doesn't offer it.
		if (!(e instanceof FamilyFailed && (e.code === 'not-allowed' || e.code === 'taken'))) throw e;
	}
	writeJson(LS.me, id);
}

/**
 * Puts back what the server refused (a member changing other people): the family's version
 * where it has one, otherwise the item is taken off this phone.
 */
async function undoRejected(rejected: { kind: RecordKind; id: string }[], restore: StoredRecord[]) {
	const kept = new Map(restore.map((r) => [`${r.kind}:${r.id}`, r]));
	await db.transaction('rw', db.settings, async (tx) => {
		(tx as unknown as { __familySync: boolean }).__familySync = true;
		for (const { kind, id } of rejected) {
			const key = LIST_OF[kind];
			if (!key) continue;
			const list = itemsOf((await db.settings.get(key))?.value);
			const r = kept.get(`${kind}:${id}`);
			const next = r
				? list.map((c) => (c.id === id ? { ...JSON.parse(r.data), updatedAt: r.updatedAt } : c))
				: list.filter((c) => c.id !== id);
			await db.settings.put({ key, value: next });
		}
	});
}

/** Become the owner of a family that has none (families from before roles). */
export async function claimOwner(): Promise<void> {
	await api('/api/family/claim', { method: 'POST' });
	await refreshFamily();
}

export async function setMemberRole(id: string, role: 'manager' | 'member'): Promise<void> {
	await api(`/api/family/members/${encodeURIComponent(id)}`, {
		method: 'PATCH',
		headers: { 'content-type': 'application/json' },
		body: JSON.stringify({ role })
	});
	await refreshFamily();
}

/** Takes a phone out of the family: it stops syncing (its library stays on it). */
export async function removeMember(id: string): Promise<void> {
	await api(`/api/family/members/${encodeURIComponent(id)}`, { method: 'DELETE' });
	await refreshFamily();
}

/** The labels a new phone starts with, still empty: dropped so the family's are used. */
async function dropUnusedLabels() {
	const books = await db.books.toArray();
	const used = new Set(
		books.flatMap((b) => [...Object.keys(b.labels), ...Object.keys(b.numbers ?? {})])
	);
	const values = await db.labelValues.toArray();
	const withValues = new Set(values.map((v) => v.labelId));
	const unused = (await db.labels.toArray()).filter(
		(l) => !used.has(l.id) && !withValues.has(l.id)
	);
	await db.labels.bulkDelete(unused.map((l) => l.id));
}

/** Joins with an invite's token; this phone's books are added to the family library. */
export async function joinFamily(invite: string, server?: string): Promise<void> {
	const started = performance.now();
	const step = (what: string) =>
		diag(`join: ${what} at ${Math.round(performance.now() - started)} ms`);
	// Checks the invite before anything changes here.
	await apiJson('/api/family', {}, invite, server);
	step('invite checked');
	// The family lives on the invite's server: this phone uses it from now on.
	if (server !== undefined) setServer(server);
	// A join cut short (app closed, phone stuck) left a key: use it, not another phone entry.
	const familyId = invite.split('.')[0]!;
	const kept = readJson<string>(LS_JOINING, '');
	let t = kept.startsWith(`${familyId}.`) ? kept : '';
	if (t) {
		try {
			await apiJson('/api/family', {}, t);
		} catch {
			t = '';
		}
	}
	if (!t) {
		const personId = await getSetting<string>(PROFILE_SETTING, '');
		({ token: t } = await apiJson<{ token: string }>(
			'/api/family/join',
			{
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify(personId ? { personId } : {})
			},
			invite
		));
		writeJson(LS_JOINING, t);
	}
	step('joined on the server');
	await dropUnusedLabels();
	step('unused labels dropped');
	await begin(t, step);
	localStorage.removeItem(LS_JOINING);
	step('done');
}

/** This phone stops syncing; its library stays as it is. */
export async function leaveFamily(): Promise<void> {
	// Off the family's list of phones too (best effort: leaving works offline).
	if (family.memberId && isMemberToken(token))
		await api(`/api/family/members/${encodeURIComponent(family.memberId)}`, {
			method: 'DELETE'
		}).catch(() => {});
	stop();
	for (const k of Object.values(LS)) localStorage.removeItem(k);
	dirty = {};
	token = '';
	await setSetting(TOKEN_SETTING, '');
	family.joined = false;
	family.status = 'off';
	family.pending = 0;
	family.lastSyncedAt = null;
	family.role = null;
	family.memberId = null;
	family.members = [];
	family.hasOwner = true;
	family.name = '';
	localStorage.removeItem(LS_ROLE);
}

/** A new invite: old invite links stop working (phones already in keep their own keys). */
export async function changeInvite(): Promise<string> {
	const { invite } = await apiJson<{ invite: string }>('/api/family/rotate', { method: 'POST' });
	return linkFor(invite);
}

/** The invite link, for owners and managers ('' for members or when it can't be read). */
export async function inviteLink(): Promise<string> {
	if (!token || family.role === 'member') return '';
	try {
		await ensureMemberToken();
		const { invite } = await apiJson<{ invite: string }>('/api/family/invite');
		return linkFor(invite);
	} catch {
		return '';
	}
}

/** The invite link: names this phone's server when it is not the app's own. */
function linkFor(invite: string): string {
	const server = getServer();
	return `${location.origin}/family#join=${invite}${server ? `&server=${encodeURIComponent(server)}` : ''}`;
}

/** The server an invite link names (`&server=<url>`), or '' for the app's own. */
export function serverFromHash(hash: string): string {
	const m = /(?:^#|&)server=([^&]+)/.exec(hash);
	if (!m) return '';
	try {
		return normalizeServer(decodeURIComponent(m[1]!)) ?? '';
	} catch {
		return '';
	}
}

/** The token in an invite link (`/family#join=<token>`), if it looks like one. */
export function inviteFromHash(hash: string): string | null {
	const m = /(?:^#|&)join=([A-Za-z0-9]{6,40}\.[A-Za-z0-9]{16,64})/.exec(hash);
	return m ? m[1]! : null;
}
