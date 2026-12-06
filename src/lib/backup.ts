import { Unzip, UnzipInflate, Zip, ZipDeflate, ZipPassThrough, strFromU8, strToU8 } from 'fflate';
import { db, type Book, type Label, type LabelValue, type Photo, type Setting } from '#lib/db/schema.js';
import { setSetting } from '#lib/db/settings.js';

export const BACKUP_VERSION = 1;

export type BackupErrorCode = 'invalid_zip' | 'wrong_app' | 'unsupported_version' | 'missing_files';

export class BackupError extends Error {
	code: BackupErrorCode;
	constructor(code: BackupErrorCode, message?: string) {
		super(message ?? code);
		this.name = 'BackupError';
		this.code = code;
	}
}

type PhotoMeta = Omit<Photo, 'blob' | 'thumbBlob'>;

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
		() => Promise.all([db.books.toArray(), db.labels.toArray(), db.labelValues.toArray(), db.settings.toArray(), db.photos.toArray()])
	);

	const data: BackupData = {
		app: 'bookshelf',
		version: BACKUP_VERSION,
		exportedAt: Date.now(),
		books,
		labels,
		labelValues,
		settings,
		photos: photos.map(({ blob: _b, thumbBlob: _t, ...rest }) => rest)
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
	const blobs = new Map<string, Blob>();
	let jsonChunks: Uint8Array[] | null = null;
	let failure: BackupError | null = null;
	const fail = (e: unknown) => {
		failure ??= new BackupError('invalid_zip', e instanceof Error ? e.message : String(e));
	};

	const unzip = new Unzip((f) => {
		const isJson = f.name === 'data.json';
		if (!isJson && !f.name.startsWith('photos/')) return;
		const chunks: Uint8Array[] = [];
		f.ondata = (err, chunk, final) => {
			if (err) return fail(err);
			chunks.push(chunk);
			if (!final) return;
			if (isJson) jsonChunks = chunks;
			else blobs.set(f.name, new Blob(chunks as BlobPart[], { type: 'image/jpeg' }));
		};
		f.start();
	});
	unzip.register(UnzipInflate);

	try {
		const reader = file.stream().getReader();
		for (;;) {
			const { done, value } = await reader.read();
			if (done) break;
			unzip.push(value, false);
			if (failure) throw failure;
		}
		unzip.push(new Uint8Array(0), true);
	} catch (e) {
		if (e instanceof BackupError) throw e;
		throw new BackupError('invalid_zip', e instanceof Error ? e.message : String(e));
	}
	if (failure) throw failure;
	if (!jsonChunks) throw new BackupError('invalid_zip', 'data.json not found');
	const parts = jsonChunks as Uint8Array[];
	const json = new Uint8Array(parts.reduce((n, c) => n + c.length, 0));
	let o = 0;
	for (const c of parts) {
		json.set(c, o);
		o += c.length;
	}
	return { json, blobs };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function validate(raw: unknown, blobs: Map<string, Blob>): BackupData {
	if (!isObj(raw)) throw new BackupError('invalid_zip', 'data.json is not an object');
	if (raw.app !== 'bookshelf') throw new BackupError('wrong_app');
	if (typeof raw.version !== 'number' || raw.version > BACKUP_VERSION) throw new BackupError('unsupported_version');
	for (const k of ['books', 'labels', 'labelValues', 'settings', 'photos'] as const) {
		if (!Array.isArray(raw[k])) throw new BackupError('invalid_zip', `${k} is not an array`);
	}
	const idOk = (r: unknown, key: string) => isObj(r) && typeof r[key] === 'string';
	if (!(raw.books as unknown[]).every((r) => idOk(r, 'id') && typeof (r as Book).updatedAt === 'number')) throw new BackupError('invalid_zip', 'bad book');
	if (!(raw.labels as unknown[]).every((r) => idOk(r, 'id'))) throw new BackupError('invalid_zip', 'bad label');
	if (!(raw.labelValues as unknown[]).every((r) => idOk(r, 'id'))) throw new BackupError('invalid_zip', 'bad label value');
	if (!(raw.settings as unknown[]).every((r) => idOk(r, 'key'))) throw new BackupError('invalid_zip', 'bad setting');
	for (const p of raw.photos as unknown[]) {
		if (!idOk(p, 'id')) throw new BackupError('invalid_zip', 'bad photo');
		const id = (p as PhotoMeta).id;
		if (!blobs.has(photoPath(id)) || !blobs.has(thumbPath(id))) throw new BackupError('missing_files', id);
	}
	return raw as unknown as BackupData;
}

export async function importBackup(file: Blob, mode: 'replace' | 'merge'): Promise<{ books: number; photos: number }> {
	const { json, blobs } = await readZip(file);
	let parsed: unknown;
	try {
		parsed = JSON.parse(strFromU8(json));
	} catch {
		throw new BackupError('invalid_zip', 'data.json is not valid JSON');
	}
	const data = validate(parsed, blobs);

	const photos: Photo[] = data.photos.map((p) => ({
		...p,
		blob: blobs.get(photoPath(p.id))!,
		thumbBlob: blobs.get(thumbPath(p.id))!
	}));

	const tables = [db.books, db.photos, db.labels, db.labelValues, db.settings];
	let books = 0;
	let photoCount = 0;

	await db.transaction('rw', tables, async () => {
		if (mode === 'replace') {
			await Promise.all(tables.map((t) => t.clear()));
			await db.books.bulkAdd(data.books);
			await db.photos.bulkAdd(photos);
			await db.labels.bulkAdd(data.labels);
			await db.labelValues.bulkAdd(data.labelValues);
			await db.settings.bulkAdd(data.settings);
			books = data.books.filter((b) => b.deletedAt === null).length;
			photoCount = photos.filter((p) => p.deletedAt === null).length;
			return;
		}
		const newer = async <T extends { id: string; updatedAt: number }>(
			table: { bulkGet(ids: string[]): Promise<(T | undefined)[]>; bulkPut(r: T[]): Promise<unknown> },
			incoming: T[]
		): Promise<T[]> => {
			const existing = await table.bulkGet(incoming.map((r) => r.id));
			const keep = incoming.filter((r, i) => !existing[i] || existing[i]!.updatedAt < r.updatedAt);
			await table.bulkPut(keep);
			return keep;
		};
		const b = await newer<Book>(db.books, data.books);
		const p = await newer<Photo>(db.photos, photos);
		await newer<Label>(db.labels, data.labels);
		await newer<LabelValue>(db.labelValues, data.labelValues);
		const have = new Set(await db.settings.toCollection().primaryKeys());
		await db.settings.bulkAdd(data.settings.filter((s) => !have.has(s.key)));
		books = b.filter((r) => r.deletedAt === null).length;
		photoCount = p.filter((r) => r.deletedAt === null).length;
	});

	return { books, photos: photoCount };
}
