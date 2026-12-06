import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { db, type Book, type Label, type LabelValue, type Photo } from '#lib/db/schema.js';
import { BackupError, exportBackup, importBackup, saveBackupToDevice } from '#lib/backup.js';
import { newBook } from '#lib/db/books.js';
import { getSetting } from '#lib/db/settings.js';

async function clearAll() {
	await Promise.all([
		db.books.clear(),
		db.photos.clear(),
		db.labels.clear(),
		db.labelValues.clear(),
		db.settings.clear()
	]);
}
beforeEach(clearAll);

async function bytes(b: Blob) {
	return new Uint8Array(await b.arrayBuffer());
}
async function exportToBlob(): Promise<Blob> {
	const chunks: Uint8Array[] = [];
	await exportBackup((c) => {
		chunks.push(c.slice());
	});
	return new Blob(chunks as BlobPart[], { type: 'application/zip' });
}
function book(id: string, over: Partial<Book> = {}): Book {
	return { ...newBook(), id, title: id, createdAt: 1, updatedAt: 10, ...over };
}
function photo(id: string, bookId: string, data: number[]): Photo {
	return {
		id,
		bookId,
		kind: 'photo',
		blob: new Blob([new Uint8Array(data)], { type: 'image/jpeg' }),
		thumbBlob: new Blob([new Uint8Array([...data, 9])], { type: 'image/jpeg' }),
		createdAt: 1,
		updatedAt: 10,
		deletedAt: null
	};
}
const meta = {
	app: 'bookshelf',
	version: 1,
	exportedAt: 1,
	books: [],
	labels: [],
	labelValues: [],
	settings: [],
	photos: []
};

describe('backup', () => {
	it('round-trips through export and replace import', async () => {
		await db.books.bulkAdd([book('a', { photoIds: ['p1'] }), book('b', { deletedAt: 5 })]);
		await db.labels.add({
			id: 'l1',
			name: 'Genre',
			multiple: false,
			order: 0,
			createdAt: 1,
			updatedAt: 1,
			deletedAt: null
		});
		await db.labelValues.add({
			id: 'v1',
			labelId: 'l1',
			name: 'Fic',
			order: 0,
			createdAt: 1,
			updatedAt: 1,
			deletedAt: null
		});
		await db.settings.put({ key: 'defaultCurrency', value: 'USD' });
		await db.photos.add(photo('p1', 'a', [1, 2, 3]));
		const books = await db.books.toArray();
		const labels = await db.labels.toArray();
		const values = await db.labelValues.toArray();
		const file = await exportToBlob();
		await clearAll();
		const res = await importBackup(file, 'replace');
		expect(res).toEqual({ books: 1, photos: 1 });
		expect(await db.books.toArray()).toEqual(books);
		expect(await db.labels.toArray()).toEqual(labels);
		expect(await db.labelValues.toArray()).toEqual(values);
		expect(await db.settings.get('defaultCurrency')).toEqual({
			key: 'defaultCurrency',
			value: 'USD'
		});
		const p = (await db.photos.get('p1'))!;
		expect(p.bookId).toBe('a');
		expect(await bytes(p.blob)).toEqual(new Uint8Array([1, 2, 3]));
		expect(await bytes(p.thumbBlob)).toEqual(new Uint8Array([1, 2, 3, 9]));
	});

	it('merge keeps the newer updatedAt and local-only settings', async () => {
		await db.books.bulkAdd([
			book('a', { title: 'old', updatedAt: 10 }),
			book('b', { title: 'new-local', updatedAt: 50 })
		]);
		await db.settings.put({ key: 'defaultCurrency', value: 'USD' });
		const file = await exportToBlob();
		await db.books.update('a', { title: 'newer-local', updatedAt: 20 });
		await db.books.update('b', { title: 'older-local', updatedAt: 5 });
		await db.settings.put({ key: 'defaultCurrency', value: 'EUR' });
		await db.books.add(book('c'));
		await importBackup(file, 'merge');
		expect((await db.books.get('a'))!.title).toBe('newer-local');
		expect((await db.books.get('b'))!.title).toBe('new-local');
		expect(await db.books.get('c')).toBeTruthy();
		expect((await db.settings.get('defaultCurrency'))!.value).toBe('EUR');
	});

	it('invalid zip leaves data intact', async () => {
		await db.books.add(book('keep'));
		const junk = new Blob([crypto.getRandomValues(new Uint8Array(500))]);
		await expect(importBackup(junk, 'replace')).rejects.toMatchObject({ code: 'invalid_zip' });
		const v99 = new Blob([
			zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, version: 99 })) }) as BlobPart
		]);
		await expect(importBackup(v99, 'replace')).rejects.toMatchObject({
			code: 'unsupported_version'
		});
		const other = new Blob([
			zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, app: 'x' })) }) as BlobPart
		]);
		await expect(importBackup(other, 'replace')).rejects.toMatchObject({ code: 'wrong_app' });
		expect(await db.books.get('keep')).toBeTruthy();
	});

	it('rejects a zip missing a photo file, leaving data intact', async () => {
		await db.books.add(book('keep'));
		const p = {
			id: 'p1',
			bookId: 'keep',
			kind: 'photo',
			createdAt: 1,
			updatedAt: 1,
			deletedAt: null
		};
		const zip = zipSync({
			'data.json': strToU8(JSON.stringify({ ...meta, photos: [p] })),
			'photos/p1.jpg': new Uint8Array([1])
		});
		await expect(importBackup(new Blob([zip as BlobPart]), 'replace')).rejects.toMatchObject({
			code: 'missing_files'
		});
		expect(await db.books.get('keep')).toBeTruthy();
		expect(await db.photos.count()).toBe(0);
	});

	it('truncated zip is rejected and data stays intact', async () => {
		await db.books.add(book('keep'));
		await db.photos.add(photo('p1', 'keep', [1, 2, 3]));
		const full = await exportToBlob();
		await expect(importBackup(full.slice(0, full.size - 40), 'replace')).rejects.toMatchObject({
			code: 'invalid_zip'
		});
		await expect(
			importBackup(full.slice(0, Math.floor(full.size / 2)), 'replace')
		).rejects.toMatchObject({ code: 'invalid_zip' });
		expect(await db.books.get('keep')).toBeTruthy();
		expect(await db.photos.count()).toBe(1);
	});

	it('photos containing zip signature bytes survive byte-identical', async () => {
		const data = new Uint8Array(4096).map((_, i) => i % 251);
		data.set([0x50, 0x4b, 0x07, 0x08], 1000);
		data.set([0x50, 0x4b, 0x01, 0x02], 2000);
		data.set([0x50, 0x4b, 0x03, 0x04], 3000);
		await db.books.add(book('a', { photoIds: ['p1'] }));
		await db.photos.add({
			...photo('p1', 'a', []),
			blob: new Blob([data]),
			thumbBlob: new Blob([data])
		});
		const file = await exportToBlob();
		await clearAll();
		await importBackup(file, 'replace');
		const p = (await db.photos.get('p1'))!;
		expect(await bytes(p.blob)).toEqual(data);
		expect(await bytes(p.thumbBlob)).toEqual(data);
	});

	it('rejects a photo whose size differs from the recorded size', async () => {
		await db.books.add(book('keep'));
		const p = {
			id: 'p1',
			bookId: 'keep',
			kind: 'photo',
			createdAt: 1,
			updatedAt: 1,
			deletedAt: null,
			size: 5,
			thumbSize: 1
		};
		const zip = zipSync({
			'data.json': strToU8(JSON.stringify({ ...meta, photos: [p] })),
			'photos/p1.jpg': new Uint8Array([1]),
			'photos/p1.thumb.jpg': new Uint8Array([1])
		});
		await expect(importBackup(new Blob([zip as BlobPart]), 'replace')).rejects.toMatchObject({
			code: 'corrupt'
		});
		expect(await db.books.get('keep')).toBeTruthy();
	});

	it('rejects malformed or duplicate records with invalid_data', async () => {
		await db.books.add(book('keep'));
		const mk = (m: object) =>
			new Blob([zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, ...m })) }) as BlobPart]);
		const good = { ...book('x') };
		const cases = [
			{ books: [{ ...good, tags: 'nope' }] },
			{ books: [{ ...good, updatedAt: 'x' }] },
			{ books: [good, good] },
			{ labels: [{ id: 'l', createdAt: 1, updatedAt: 1, deletedAt: null }] },
			{ labelValues: [{ id: 'v', name: 'n', createdAt: 1, updatedAt: 1, deletedAt: null }] },
			{
				settings: [
					{ key: 'a', value: 1 },
					{ key: 'a', value: 2 }
				]
			},
			{ settings: [{ value: 1 }] },
			{
				photos: [
					{ id: 'p', bookId: 'b', kind: 'weird', createdAt: 1, updatedAt: 1, deletedAt: null }
				]
			},
			{ books: 'nope' }
		];
		for (const c of cases)
			await expect(importBackup(mk(c), 'replace')).rejects.toMatchObject({ code: 'invalid_data' });
		expect(await db.books.get('keep')).toBeTruthy();
	});

	it('merge replaces an older photo row and keeps a newer one', async () => {
		await db.photos.bulkAdd([photo('old', 'a', [1]), photo('new', 'a', [1])]);
		const file = await exportToBlob();
		await db.photos.update('old', { updatedAt: 5, blob: new Blob([new Uint8Array([7])]) });
		await db.photos.update('new', { updatedAt: 99, blob: new Blob([new Uint8Array([8])]) });
		await importBackup(file, 'merge');
		expect(await bytes((await db.photos.get('old'))!.blob)).toEqual(new Uint8Array([1]));
		expect(await bytes((await db.photos.get('new'))!.blob)).toEqual(new Uint8Array([8]));
	});
});

describe('device-local settings', () => {
	const zipOf = (m: object) =>
		new Blob([zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, ...m })) }) as BlobPart]);
	const incoming = [
		{ key: 'defaultCurrency', value: 'EUR' },
		{ key: 'persistRequested', value: true },
		{ key: 'lastBackupAt', value: 123 },
		{ key: 'scanMode', value: 'rapid' }
	];

	it('are not exported', async () => {
		await db.settings.bulkPut([
			{ key: 'defaultCurrency', value: 'USD' },
			{ key: 'persistRequested', value: true },
			{ key: 'lastBackupAt', value: 5 },
			{ key: 'scanMode', value: 'rapid' },
			{ key: 'googleBooksApiKey', value: 'secret' }
		]);
		const file = await exportToBlob();
		await clearAll();
		await importBackup(file, 'replace');
		expect(await db.settings.toArray()).toEqual([{ key: 'defaultCurrency', value: 'USD' }]);
	});

	it('are ignored by a replace import, keeping this device’s values', async () => {
		await db.settings.bulkPut([
			{ key: 'defaultCurrency', value: 'USD' },
			{ key: 'lastBackupAt', value: 5 },
			{ key: 'scanMode', value: 'single' }
		]);
		await importBackup(zipOf({ settings: incoming }), 'replace');
		const rows = Object.fromEntries((await db.settings.toArray()).map((r) => [r.key, r.value]));
		expect(rows).toEqual({ defaultCurrency: 'EUR', lastBackupAt: 5, scanMode: 'single' });
	});

	it('are ignored by a merge import', async () => {
		await importBackup(zipOf({ settings: incoming }), 'merge');
		const rows = Object.fromEntries((await db.settings.toArray()).map((r) => [r.key, r.value]));
		expect(rows).toEqual({ defaultCurrency: 'EUR' });
	});
});

describe('merge onto seeded labels', () => {
	const zipOf = (m: object) =>
		new Blob([zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, ...m })) }) as BlobPart]);
	const label = (id: string, name: string, over: Partial<Label> = {}): Label => ({
		id,
		name,
		multiple: false,
		order: 0,
		createdAt: 1,
		updatedAt: 1,
		deletedAt: null,
		...over
	});
	const value = (id: string, labelId: string, over: Partial<LabelValue> = {}): LabelValue => ({
		id,
		labelId,
		name: id,
		order: 0,
		createdAt: 1,
		updatedAt: 1,
		deletedAt: null,
		...over
	});

	it('drops an unused, empty local label that an incoming label replaces (case-insensitive)', async () => {
		await db.labels.bulkAdd([
			label('seed-seller', 'Seller'),
			label('seed-cat', 'Category', { order: 1 })
		]);
		await importBackup(
			zipOf({ labels: [label('in-seller', 'seller'), label('in-cat', 'CATEGORY', { order: 1 })] }),
			'merge'
		);
		expect((await db.labels.toArray()).map((l) => l.id).sort()).toEqual(['in-cat', 'in-seller']);
	});

	it('keeps local labels that have live values, are used by a book, or have no incoming twin', async () => {
		await db.labels.bulkAdd([
			label('has-value', 'Seller'),
			label('used', 'Category'),
			label('unique', 'Shelf'),
			label('dead-value', 'Format')
		]);
		await db.labelValues.bulkAdd([
			value('v1', 'has-value'),
			value('v2', 'dead-value', { deletedAt: 3 })
		]);
		await db.books.add(book('b', { labels: { used: ['orphan'], unique: [] } }));
		await importBackup(
			zipOf({
				labels: [
					label('i1', 'seller'),
					label('i2', 'category'),
					label('i3', 'Other'),
					label('i4', 'format')
				]
			}),
			'merge'
		);
		const ids = (await db.labels.toArray()).map((l) => l.id).sort();
		expect(ids).toEqual(['has-value', 'i1', 'i2', 'i3', 'i4', 'used', 'unique'].sort());
		expect(await db.labelValues.get('v2')).toBeUndefined();
	});

	it('ignores deleted books and empty label entries when judging use', async () => {
		await db.labels.add(label('seed', 'Seller'));
		await db.books.bulkAdd([
			book('gone', { labels: { seed: ['x'] }, deletedAt: 9 }),
			book('empty', { labels: { seed: [] } })
		]);
		await importBackup(zipOf({ labels: [label('in', 'Seller')] }), 'merge');
		expect(await db.labels.get('seed')).toBeUndefined();
	});

	it('never drops a label whose id the backup also carries', async () => {
		await db.labels.add(label('same', 'Seller', { updatedAt: 50 }));
		await importBackup(zipOf({ labels: [label('same', 'seller', { updatedAt: 10 })] }), 'merge');
		expect((await db.labels.get('same'))?.name).toBe('Seller');
	});

	it('ignores incoming labels that are deleted', async () => {
		await db.labels.add(label('seed', 'Seller'));
		await importBackup(zipOf({ labels: [label('in', 'Seller', { deletedAt: 4 })] }), 'merge');
		expect(await db.labels.get('seed')).toBeTruthy();
	});
});

describe('saveBackupToDevice', () => {
	afterEach(() => {
		delete (window as unknown as Record<string, unknown>).showSaveFilePicker;
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it('streams to the picked file and records lastBackupAt', async () => {
		await db.books.add(book('a'));
		const written: Uint8Array[] = [];
		const writable = {
			write: vi.fn(async (c: Uint8Array) => void written.push(c.slice())),
			close: vi.fn(async () => {}),
			abort: vi.fn(async () => {})
		};
		(window as unknown as Record<string, unknown>).showSaveFilePicker = vi.fn(async () => ({
			createWritable: async () => writable
		}));
		await saveBackupToDevice();
		expect(writable.close).toHaveBeenCalled();
		expect(written.length).toBeGreaterThan(0);
		expect(await getSetting<number | null>('lastBackupAt', null)).toBeTypeOf('number');
	});

	it('treats a cancelled picker as a quiet no-op', async () => {
		(window as unknown as Record<string, unknown>).showSaveFilePicker = vi.fn(async () => {
			throw new DOMException('cancelled', 'AbortError');
		});
		await expect(saveBackupToDevice()).resolves.toBeUndefined();
		expect(await getSetting<number | null>('lastBackupAt', null)).toBeNull();
	});

	it('falls back to an anchor download and records lastBackupAt', async () => {
		const create = vi.fn(() => 'blob:fake');
		const revoke = vi.fn();
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
		const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
		await saveBackupToDevice();
		expect(create).toHaveBeenCalled();
		expect(click).toHaveBeenCalledTimes(1);
		expect(await getSetting<number | null>('lastBackupAt', null)).toBeTypeOf('number');
	});
});
