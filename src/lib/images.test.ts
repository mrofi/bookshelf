import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('#lib/images.js', async (orig) => {
	const actual = await orig<typeof import('#lib/images.js')>();
	return {
		...actual,
		resizeImage: vi.fn(
			async (_f: Blob, max: number) => new Blob([`r${max}`], { type: 'image/jpeg' })
		)
	};
});

import { fitWithin, resizeImage, useObjectUrl } from '#lib/images.js';
import { addPhoto, removePhoto, setCover } from '#lib/db/photos.js';
import { createBook } from '#lib/db/books.js';
import { db } from '#lib/db/schema.js';

describe('fitWithin', () => {
	it('scales the longest edge down', () => {
		expect(fitWithin(4000, 3000, 1280)).toEqual({ width: 1280, height: 960 });
		expect(fitWithin(3000, 4000, 1280)).toEqual({ width: 960, height: 1280 });
	});
	it('never upscales', () => {
		expect(fitWithin(800, 600, 1280)).toEqual({ width: 800, height: 600 });
	});
});

describe('useObjectUrl', () => {
	it('creates and revokes the url', () => {
		const create = vi.fn(() => 'blob:x');
		const revoke = vi.fn();
		vi.stubGlobal('URL', Object.assign(URL, { createObjectURL: create, revokeObjectURL: revoke }));
		const h = useObjectUrl(new Blob(['a']));
		expect(h.url).toBe('blob:x');
		h.revoke();
		h.revoke();
		expect(revoke).toHaveBeenCalledTimes(1);
		expect(revoke).toHaveBeenCalledWith('blob:x');
	});
});

describe('addPhoto / removePhoto', () => {
	beforeEach(async () => {
		await Promise.all([db.books.clear(), db.photos.clear()]);
		vi.mocked(resizeImage).mockClear();
	});

	it('addPhoto stores resized blobs and appends to photoIds', async () => {
		const book = await createBook({ title: 'T' });
		const p = await addPhoto(book.id, new Blob(['raw']));
		expect(resizeImage).toHaveBeenCalledWith(expect.anything(), 1280);
		expect(resizeImage).toHaveBeenCalledWith(expect.anything(), 300);
		expect(p.kind).toBe('photo');
		expect(p.bookId).toBe(book.id);
		expect(p.deletedAt).toBeNull();
		expect(await db.photos.get(p.id)).toBeTruthy();
		expect((await db.books.get(book.id))!.photoIds).toEqual([p.id]);
		const p2 = await addPhoto(book.id, new Blob(['raw2']));
		expect((await db.books.get(book.id))!.photoIds).toEqual([p.id, p2.id]);
	});

	it('removePhoto soft-deletes the row and drops the id', async () => {
		const book = await createBook({ title: 'T' });
		const p = await addPhoto(book.id, new Blob(['raw']));
		await removePhoto(book.id, p.id);
		const row = await db.photos.get(p.id);
		expect(row!.deletedAt).toBeTypeOf('number');
		expect(row!.updatedAt).toBeGreaterThanOrEqual(p.updatedAt);
		expect((await db.books.get(book.id))!.photoIds).toEqual([]);
	});

	it('addPhoto on a missing book writes nothing', async () => {
		await expect(addPhoto('nope', new Blob(['x']))).rejects.toThrow();
		expect(await db.photos.count()).toBe(0);
	});
});

describe('setCover', () => {
	beforeEach(async () => {
		await Promise.all([db.books.clear(), db.photos.clear()]);
	});

	it('stores a resized cover and links it without touching photoIds', async () => {
		const book = await createBook({ title: 'T' });
		const c = await setCover(book.id, new Blob(['raw']));
		expect(c.kind).toBe('cover');
		const after = (await db.books.get(book.id))!;
		expect(after.coverBlobId).toBe(c.id);
		expect(after.photoIds).toEqual([]);
	});

	it('soft-deletes the previous cover', async () => {
		const book = await createBook({ title: 'T' });
		const first = await setCover(book.id, new Blob(['a']));
		const second = await setCover(book.id, new Blob(['b']));
		expect((await db.photos.get(first.id))!.deletedAt).not.toBeNull();
		expect((await db.books.get(book.id))!.coverBlobId).toBe(second.id);
	});
});
