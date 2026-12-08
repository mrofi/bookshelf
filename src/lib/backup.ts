import { Zip, ZipDeflate, ZipPassThrough, strFromU8, strToU8 } from 'fflate';
import {
	ZipFormatError,
	entryBlob,
	entryBytes,
	readZipEntries,
	type ZipEntry
} from '#lib/zip-reader.js';
import {
	db,
	withReadingDefaults,
	type Book,
	type Label,
	type LabelValue,
	type Photo,
	type Setting
} from '#lib/db/schema.js';
import { DEVICE_LOCAL_SETTINGS, setSetting } from '#lib/db/settings.js';

export const BACKUP_VERSION = 1;

export type BackupErrorCode =
	| 'invalid_zip'
	| 'wrong_app'
	| 'unsupported_version'
	| 'missing_files'
	| 'corrupt'
	| 'invalid_data';

export class BackupError extends Error {
	code: BackupErrorCode;
	constructor(code: BackupErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'BackupError';
		this.code = code;
	}
}

type PhotoMeta = Omit<Photo, 'blob' | 'thumbBlob'> & { size?: number; thumbSize?: number };

interface BackupData {
	app: 'bookshelf';
	version: number;
	exportedAt: number;
	books: Book[];
	labels: Label[];
	labelValues: LabelValue[];
	settings: Setting[];
	photos: PhotoMeta[];
}

export type BackupWriter = (chunk: Uint8Array, final: boolean) => void | Promise<void>;

const photoPath = (id: string) => `photos/${id}.jpg`;
const thumbPath = (id: string) => `photos/${id}.thumb.jpg`;

export async function exportBackup(write: BackupWriter): Promise<void> {
	// One read transaction gives a consistent snapshot. Blob handles are cheap
	// references; their bytes are only read one at a time below.
	const [books, labels, labelValues, settings, photos] = await db.transaction(
		'r',
		[db.books, db.labels, db.labelValues, db.settings, db.photos],
		() =>
			Promise.all([
				db.books.toArray(),
				db.labels.toArray(),
				db.labelValues.toArray(),
				db.settings.toArray(),
				db.photos.toArray()
			])
	);

	const data: BackupData = {
		app: 'bookshelf',
		version: BACKUP_VERSION,
		exportedAt: Date.now(),
		books,
		labels,
		labelValues,
		settings: settings.filter((s) => !DEVICE_LOCAL_SETTINGS.has(s.key)),
		photos: photos.map(({ blob, thumbBlob, ...rest }) => ({
			...rest,
			size: blob.size,
			thumbSize: thumbBlob.size
		}))
	};

	let chain: Promise<void> = Promise.resolve();
	let failure: unknown = null;
	const zip = new Zip((err, chunk, final) => {
		if (err) {
			failure ??= err;
			return;
		}
		chain = chain.then(() => write(chunk, final));
	});
	const flush = async () => {
		await chain;
		if (failure) throw failure;
	};

	const json = new ZipDeflate('data.json', { level: 6 });
	zip.add(json);
	json.push(strToU8(JSON.stringify(data)), true);
	await flush();

	const addBlob = async (name: string, blob: Blob) => {
		const f = new ZipPassThrough(name);
		zip.add(f);
		f.push(new Uint8Array(await blob.arrayBuffer()), true);
		await flush();
	};
	for (const p of photos) {
		await addBlob(photoPath(p.id), p.blob);
		await addBlob(thumbPath(p.id), p.thumbBlob);
	}
	zip.end();
	await flush();
}

interface FilePickerWindow {
	showSaveFilePicker?: (opts: unknown) => Promise<{
		createWritable(): Promise<{
			write(c: Uint8Array): Promise<void>;
			close(): Promise<void>;
			abort(): Promise<void>;
		}>;
	}>;
}

function isAbort(e: unknown): boolean {
	return typeof e === 'object' && e !== null && (e as { name?: string }).name === 'AbortError';
}

export async function saveBackupToDevice(): Promise<void> {
	const name = `bookshelf-backup-${new Date().toISOString().slice(0, 10)}.zip`;
	const picker = (window as unknown as FilePickerWindow).showSaveFilePicker;

	if (picker) {
		let writable;
		try {
			const handle = await picker.call(window, {
				suggestedName: name,
				types: [{ description: 'Bookshelf backup', accept: { 'application/zip': ['.zip'] } }]
			});
			writable = await handle.createWritable();
		} catch (e) {
			if (isAbort(e)) return;
			throw e;
		}
		try {
			await exportBackup((chunk) => writable.write(chunk));
			await writable.close();
		} catch (e) {
			await writable.abort().catch(() => {});
			throw e;
		}
	} else {
		const chunks: Uint8Array[] = [];
		await exportBackup((c) => {
			chunks.push(c);
		});
		const url = URL.createObjectURL(new Blob(chunks as BlobPart[], { type: 'application/zip' }));
		try {
			const a = document.createElement('a');
			a.href = url;
			a.download = name;
			document.body.appendChild(a);
			a.click();
			a.remove();
		} finally {
			setTimeout(() => URL.revokeObjectURL(url), 10_000);
		}
	}
	await setSetting('lastBackupAt', Date.now());
}

// ---------------------------------------------------------------- import

async function readZip(file: Blob): Promise<{ json: Uint8Array; blobs: Map<string, Blob> }> {
	let entries: Map<string, ZipEntry>;
	const blobs = new Map<string, Blob>();
	let json: Uint8Array;
	try {
		entries = await readZipEntries(file);
		const j = entries.get('data.json');
		if (!j) throw new ZipFormatError('data.json not found');
		json = await entryBytes(j);
		for (const [name, e] of entries) {
			if (name.startsWith('photos/')) blobs.set(name, await entryBlob(e, 'image/jpeg'));
		}
	} catch (e) {
		if (e instanceof ZipFormatError) throw new BackupError('invalid_zip', e.message);
		throw e;
	}
	return { json, blobs };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
	typeof v === 'object' && v !== null && !Array.isArray(v);

const isStr = (v: unknown) => typeof v === 'string';
const isNum = (v: unknown) => typeof v === 'number' && Number.isFinite(v);
const isArr = Array.isArray;

function validate(raw: unknown, blobs: Map<string, Blob>): BackupData {
	if (!isObj(raw)) throw new BackupError('invalid_zip', 'data.json is not an object');
	if (raw.app !== 'bookshelf') throw new BackupError('wrong_app');
	if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION)
		throw new BackupError('unsupported_version');
	for (const k of ['books', 'labels', 'labelValues', 'settings', 'photos'] as const) {
		if (!isArr(raw[k])) throw new BackupError('invalid_data', `${k} is not an array`);
	}
	const bad = (what: string): never => {
		throw new BackupError('invalid_data', what);
	};
	const unique = (rows: Record<string, unknown>[], key: string, what: string) => {
		const seen = new Set<unknown>();
		for (const r of rows) {
			if (seen.has(r[key])) bad(`duplicate ${what}`);
			seen.add(r[key]);
		}
	};
	const stamps = (r: Record<string, unknown>) =>
		isNum(r.createdAt) && isNum(r.updatedAt) && (r.deletedAt === null || isNum(r.deletedAt));
	const rows = (
		k: string,
		what: string,
		ok: (r: Record<string, unknown>) => boolean,
		key = 'id'
	) => {
		const list = raw[k] as unknown[];
		for (const r of list) if (!isObj(r) || !isStr(r[key]) || !ok(r)) bad(`bad ${what}`);
		unique(list as Record<string, unknown>[], key, what);
	};
	rows(
		'books',
		'book',
		(r) => stamps(r) && isArr(r.photoIds) && isArr(r.tags) && isArr(r.authors) && isObj(r.labels)
	);
	rows('labels', 'label', (r) => isStr(r.name) && stamps(r));
	rows('labelValues', 'label value', (r) => isStr(r.name) && isStr(r.labelId) && stamps(r));
	rows('settings', 'setting', () => true, 'key');
	rows(
		'photos',
		'photo',
		(r) =>
			isStr(r.bookId) &&
			(r.kind === 'photo' || r.kind === 'cover' || r.kind === 'bookmark') &&
			stamps(r)
	);

	for (const p of raw.photos as PhotoMeta[]) {
		const blob = blobs.get(photoPath(p.id));
		const thumb = blobs.get(thumbPath(p.id));
		if (!blob || !thumb) throw new BackupError('missing_files', p.id);
		if (
			(p.size !== undefined && blob.size !== p.size) ||
			(p.thumbSize !== undefined && thumb.size !== p.thumbSize)
		) {
			throw new BackupError('corrupt', p.id);
		}
	}
	return raw as unknown as BackupData;
}

const labelKey = (name: string) => name.trim().toLowerCase();

/**
 * Merge helper (call inside the import transaction): removes local labels that would
 * duplicate an incoming one, typically the "Seller"/"Category" labels seeded on a fresh
 * device. A local label is dropped only if it is live, has no live values, is used by no
 * live book, and an incoming live label has the same name (case-insensitive) but a
 * different id.
 */
async function dropShadowedLabels(incoming: Label[]): Promise<void> {
	const names = new Set(incoming.filter((l) => l.deletedAt === null).map((l) => labelKey(l.name)));
	const ids = new Set(incoming.map((l) => l.id));
	const candidates = (await db.labels.toArray()).filter(
		(l) => l.deletedAt === null && !ids.has(l.id) && names.has(labelKey(l.name))
	);
	if (candidates.length === 0) return;
	const [values, liveBooks] = await Promise.all([
		db.labelValues.toArray(),
		db.books.filter((b) => b.deletedAt === null).toArray()
	]);
	const drop = candidates
		.filter(
			(l) =>
				!values.some((v) => v.labelId === l.id && v.deletedAt === null) &&
				!liveBooks.some((b) => (b.labels[l.id]?.length ?? 0) > 0 || b.numbers?.[l.id] != null)
		)
		.map((l) => l.id);
	if (drop.length === 0) return;
	await db.labels.bulkDelete(drop);
	await db.labelValues.where('labelId').anyOf(drop).delete();
}

export async function importBackup(
	file: Blob,
	mode: 'replace' | 'merge'
): Promise<{ books: number; photos: number }> {
	const { json, blobs } = await readZip(file);
	let parsed: unknown;
	try {
		parsed = JSON.parse(strFromU8(json));
	} catch {
		throw new BackupError('invalid_zip', 'data.json is not valid JSON');
	}
	const data = validate(parsed, blobs);
	// Backups from before reading progress existed.
	data.books = data.books.map((b) => withReadingDefaults(b));

	const photos: Photo[] = data.photos.map(({ size: _s, thumbSize: _t, ...p }) => ({
		...p,
		blob: blobs.get(photoPath(p.id))!,
		thumbBlob: blobs.get(thumbPath(p.id))!
	}));

	// Device-local settings (e.g. lastBackupAt) describe the source device, not the library.
	const settings = data.settings.filter((s) => !DEVICE_LOCAL_SETTINGS.has(s.key));
	const tables = [db.books, db.photos, db.labels, db.labelValues, db.settings];
	let books = 0;
	let photoCount = 0;

	await db.transaction('rw', tables, async () => {
		if (mode === 'replace') {
			await Promise.all([db.books, db.photos, db.labels, db.labelValues].map((t) => t.clear()));
			await db.settings.filter((s) => !DEVICE_LOCAL_SETTINGS.has(s.key)).delete();
			await db.books.bulkAdd(data.books);
			await db.photos.bulkAdd(photos);
			await db.labels.bulkAdd(data.labels);
			await db.labelValues.bulkAdd(data.labelValues);
			await db.settings.bulkAdd(settings);
			books = data.books.filter((b) => b.deletedAt === null).length;
			photoCount = photos.filter((p) => p.deletedAt === null).length;
			return;
		}
		const newer = async <T extends { id: string; updatedAt: number }>(
			table: {
				bulkGet(ids: string[]): Promise<(T | undefined)[]>;
				bulkPut(r: T[]): Promise<unknown>;
			},
			incoming: T[]
		): Promise<T[]> => {
			const existing = await table.bulkGet(incoming.map((r) => r.id));
			const keep = incoming.filter((r, i) => !existing[i] || existing[i]!.updatedAt < r.updatedAt);
			await table.bulkPut(keep);
			return keep;
		};
		await dropShadowedLabels(data.labels);
		const b = await newer<Book>(db.books, data.books);
		const p = await newer<Photo>(db.photos, photos);
		await newer<Label>(db.labels, data.labels);
		await newer<LabelValue>(db.labelValues, data.labelValues);
		const have = new Set(await db.settings.toCollection().primaryKeys());
		await db.settings.bulkAdd(settings.filter((s) => !have.has(s.key)));
		books = b.filter((r) => r.deletedAt === null).length;
		photoCount = p.filter((r) => r.deletedAt === null).length;
	});

	return { books, photos: photoCount };
}
