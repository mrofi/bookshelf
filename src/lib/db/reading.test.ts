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

import { db, withReadingDefaults } from '#lib/db/schema.js';
import { createBook, newBook } from '#lib/db/books.js';
import {
	addBookmark,
	finishReading,
	readingLists,
	readingProgress,
	removeBookmark,
	setCurrentPage,
	sortedBookmarks,
	startReading,
	stopReading,
	updateBookmark
} from './reading.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.photos.clear()]);
});

const get = async (id: string) => (await db.books.get(id))!;

describe('reading progress', () => {
	it('is the share of pages read, when both are known', () => {
		expect(readingProgress({ currentPage: 50, pageCount: 200 })).toBe(0.25);
		expect(readingProgress({ currentPage: 250, pageCount: 200 })).toBe(1);
		expect(readingProgress({ currentPage: 50, pageCount: null })).toBeNull();
		expect(readingProgress({ currentPage: null, pageCount: 200 })).toBeNull();
	});

	it('a new page puts the book on the list; finishing moves it to finished', async () => {
		const b = await createBook({ title: 'A', pageCount: 300 });
		await setCurrentPage(b.id, 42);
		let x = await get(b.id);
		expect([x.readingStatus, x.currentPage]).toEqual(['reading', 42]);
		expect(x.readingStartedAt).not.toBeNull();

		await finishReading(b.id);
		x = await get(b.id);
		expect([x.readingStatus, x.currentPage]).toEqual(['finished', 300]);

		// Reading it again starts over.
		await startReading(b.id);
		x = await get(b.id);
		expect([x.readingStatus, x.currentPage, x.readingFinishedAt]).toEqual(['reading', null, null]);

		await stopReading(b.id);
		expect((await get(b.id)).readingStatus).toBe('none');
	});

	it('lists reading books by last read and finished ones by finish date', () => {
		const a = newBook({ title: 'A', readingStatus: 'reading', lastReadAt: 1 });
		const b = newBook({ title: 'B', readingStatus: 'reading', lastReadAt: 5 });
		const c = newBook({ title: 'C', readingStatus: 'finished', readingFinishedAt: 3 });
		const d = newBook({ title: 'D', readingStatus: 'reading', lastReadAt: 9, deletedAt: 1 });
		const l = readingLists([a, b, c, d, newBook({ title: 'E' })]);
		expect(l.reading.map((x) => x.title)).toEqual(['B', 'A']);
		expect(l.finished.map((x) => x.title)).toEqual(['C']);
	});

	it('old rows get empty reading fields', () => {
		const old = withReadingDefaults({ id: 'x' } as Record<string, unknown>);
		expect(old).toMatchObject({ readingStatus: 'none', currentPage: null, bookmarks: [] });
	});
});

describe('bookmarks', () => {
	it('adds with a photo kept out of the gallery, edits, and removes', async () => {
		const b = await createBook({ title: 'A' });
		const m = await addBookmark(b.id, { page: 12, note: ' quote ' }, new Blob(['x']));
		let x = await get(b.id);
		expect(x.bookmarks).toHaveLength(1);
		expect(x.bookmarks[0]).toMatchObject({ page: 12, note: 'quote' });
		expect(x.photoIds).toEqual([]);
		const photo = await db.photos.get(m.photoId!);
		expect(photo).toMatchObject({ kind: 'bookmark', bookId: b.id, deletedAt: null });

		await updateBookmark(b.id, m.id, { page: 13, note: 'n' });
		x = await get(b.id);
		expect(x.bookmarks[0]).toMatchObject({ page: 13, note: 'n', photoId: m.photoId });

		await updateBookmark(b.id, m.id, { page: 13, note: 'n' }, null);
		expect((await get(b.id)).bookmarks[0]!.photoId).toBeNull();
		expect((await db.photos.get(m.photoId!))!.deletedAt).not.toBeNull();

		await removeBookmark(b.id, m.id);
		expect((await get(b.id)).bookmarks).toEqual([]);
	});

	it('sorts by page, unpaged last', () => {
		const mk = (page: number | null, createdAt: number) => ({
			id: String(createdAt),
			page,
			note: '',
			photoId: null,
			createdAt,
			updatedAt: createdAt
		});
		expect(sortedBookmarks([mk(null, 1), mk(30, 2), mk(5, 3), mk(5, 4)]).map((m) => m.id)).toEqual([
			'4',
			'3',
			'2',
			'1'
		]);
	});
});
