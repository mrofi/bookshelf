import { beforeEach, describe, expect, it } from 'vitest';
import { zipSync, strToU8 } from 'fflate';
import { db, type Book, type Photo } from '#lib/db/schema.js';
import { BackupError, exportBackup, importBackup } from '#lib/backup.js';
import { newBook } from '#lib/db/books.js';

async function clearAll() {
	await Promise.all([db.books.clear(), db.photos.clear(), db.labels.clear(), db.labelValues.clear(), db.settings.clear()]);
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
const meta = { app: 'bookshelf', version: 1, exportedAt: 1, books: [], labels: [], labelValues: [], settings: [], photos: [] };

describe('backup', () => {
	it('round-trips through export and replace import', async () => {
		await db.books.bulkAdd([book('a', { photoIds: ['p1'] }), book('b', { deletedAt: 5 })]);
		await db.labels.add({ id: 'l1', name: 'Genre', multiple: false, order: 0, createdAt: 1, updatedAt: 1, deletedAt: null });
		await db.labelValues.add({ id: 'v1', labelId: 'l1', name: 'Fic', order: 0, createdAt: 1, updatedAt: 1, deletedAt: null });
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
		expect(await db.settings.get('defaultCurrency')).toEqual({ key: 'defaultCurrency', value: 'USD' });
		const p = (await db.photos.get('p1'))!;
		expect(p.bookId).toBe('a');
		expect(await bytes(p.blob)).toEqual(new Uint8Array([1, 2, 3]));
		expect(await bytes(p.thumbBlob)).toEqual(new Uint8Array([1, 2, 3, 9]));
	});

	it('merge keeps the newer updatedAt and local-only settings', async () => {
		await db.books.bulkAdd([book('a', { title: 'old', updatedAt: 10 }), book('b', { title: 'new-local', updatedAt: 50 })]);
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
		const v99 = new Blob([zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, version: 99 })) }) as BlobPart]);
		await expect(importBackup(v99, 'replace')).rejects.toMatchObject({ code: 'unsupported_version' });
		const other = new Blob([zipSync({ 'data.json': strToU8(JSON.stringify({ ...meta, app: 'x' })) }) as BlobPart]);
		await expect(importBackup(other, 'replace')).rejects.toBeInstanceOf(BackupError);
		expect(await db.books.get('keep')).toBeTruthy();
	});

	it('rejects a zip missing a photo file, leaving data intact', async () => {
		await db.books.add(book('keep'));
		const p = { id: 'p1', bookId: 'keep', kind: 'photo', createdAt: 1, updatedAt: 1, deletedAt: null };
		const zip = zipSync({
			'data.json': strToU8(JSON.stringify({ ...meta, photos: [p] })),
			'photos/p1.jpg': new Uint8Array([1])
		});
		await expect(importBackup(new Blob([zip as BlobPart]), 'replace')).rejects.toMatchObject({ code: 'missing_files' });
		expect(await db.books.get('keep')).toBeTruthy();
		expect(await db.photos.count()).toBe(0);
	});
});
