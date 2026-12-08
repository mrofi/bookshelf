import { db, type Book, type Bookmark, type Photo } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { resizeImage } from '#lib/images.js';
import { PHOTO_MAX, THUMB_MAX } from '#lib/db/photos.js';

/** 0..1, or null when the page count or the current page is unknown. */
export function readingProgress(b: Pick<Book, 'currentPage' | 'pageCount'>): number | null {
	if (b.currentPage == null || !b.pageCount) return null;
	return Math.min(1, Math.max(0, b.currentPage / b.pageCount));
}

/** Books being read (last read first), then finished ones (last finished first). */
export function readingLists(books: Book[]): { reading: Book[]; finished: Book[] } {
	const live = books.filter((b) => b.deletedAt === null);
	return {
		reading: live
			.filter((b) => b.readingStatus === 'reading')
			.sort((a, b) => (b.lastReadAt ?? 0) - (a.lastReadAt ?? 0)),
		finished: live
			.filter((b) => b.readingStatus === 'finished')
			.sort((a, b) => (b.readingFinishedAt ?? 0) - (a.readingFinishedAt ?? 0))
	};
}

/** Bookmarks in page order; ones without a page last, newest first among equals. */
export function sortedBookmarks(list: Bookmark[]): Bookmark[] {
	return [...list].sort(
		(a, b) => (a.page ?? Infinity) - (b.page ?? Infinity) || b.createdAt - a.createdAt
	);
}

async function change(bookId: string, fn: (b: Book) => Partial<Book>): Promise<Book> {
	return db.transaction('rw', db.books, async () => {
		const book = await db.books.get(bookId);
		if (!book || book.deletedAt !== null) throw new Error(`Book not found: ${bookId}`);
		return updateBook(bookId, fn(book));
	});
}

export function startReading(bookId: string): Promise<Book> {
	const now = Date.now();
	return change(bookId, (b) => ({
		readingStatus: 'reading',
		// Reading a finished book again starts a new read.
		readingStartedAt: b.readingStatus === 'reading' ? (b.readingStartedAt ?? now) : now,
		readingFinishedAt: null,
		currentPage: b.readingStatus === 'finished' ? null : b.currentPage,
		lastReadAt: now
	}));
}

/** Records the last page read; a book not on the list yet joins it. */
export function setCurrentPage(bookId: string, page: number | null): Promise<Book> {
	const now = Date.now();
	return change(bookId, (b) => ({
		currentPage: page,
		lastReadAt: now,
		...(b.readingStatus === 'reading'
			? {}
			: { readingStatus: 'reading' as const, readingStartedAt: now, readingFinishedAt: null })
	}));
}

export function finishReading(bookId: string): Promise<Book> {
	const now = Date.now();
	return change(bookId, (b) => ({
		readingStatus: 'finished',
		readingFinishedAt: now,
		readingStartedAt: b.readingStartedAt ?? now,
		currentPage: b.pageCount ?? b.currentPage,
		lastReadAt: now
	}));
}

/** Takes the book off the Reading list; the page and bookmarks are kept. */
export function stopReading(bookId: string): Promise<Book> {
	return change(bookId, () => ({ readingStatus: 'none' }));
}

export interface BookmarkInput {
	page: number | null;
	note: string;
}

async function savePhoto(bookId: string, file: Blob): Promise<Photo> {
	// Resize before the transaction: awaiting non-Dexie promises inside commits it early.
	const [blob, thumbBlob] = await Promise.all([
		resizeImage(file, PHOTO_MAX),
		resizeImage(file, THUMB_MAX)
	]);
	const now = Date.now();
	return {
		id: crypto.randomUUID(),
		bookId,
		kind: 'bookmark',
		blob,
		thumbBlob,
		createdAt: now,
		updatedAt: now,
		deletedAt: null
	};
}

export async function addBookmark(
	bookId: string,
	input: BookmarkInput,
	photo?: Blob
): Promise<Bookmark> {
	const p = photo ? await savePhoto(bookId, photo) : null;
	const now = Date.now();
	const mark: Bookmark = {
		id: crypto.randomUUID(),
		page: input.page,
		note: input.note.trim(),
		photoId: p?.id ?? null,
		createdAt: now,
		updatedAt: now
	};
	await db.transaction('rw', db.books, db.photos, async () => {
		if (p) await db.photos.add(p);
		await change(bookId, (b) => ({ bookmarks: [...b.bookmarks, mark], lastReadAt: now }));
	});
	return mark;
}

/** `photo`: a new picture replaces the old one; null removes it; undefined keeps it. */
export async function updateBookmark(
	bookId: string,
	id: string,
	input: BookmarkInput,
	photo?: Blob | null
): Promise<void> {
	const p = photo ? await savePhoto(bookId, photo) : null;
	const now = Date.now();
	await db.transaction('rw', db.books, db.photos, async () => {
		const book = await db.books.get(bookId);
		const old = book?.bookmarks.find((m) => m.id === id);
		if (!book || !old) throw new Error(`Bookmark not found: ${id}`);
		const replacing = photo !== undefined;
		if (replacing && old.photoId)
			await db.photos.update(old.photoId, { deletedAt: now, updatedAt: now });
		if (p) await db.photos.add(p);
		const next: Bookmark = {
			...old,
			page: input.page,
			note: input.note.trim(),
			photoId: replacing ? (p?.id ?? null) : old.photoId,
			updatedAt: now
		};
		await updateBook(bookId, {
			bookmarks: book.bookmarks.map((m) => (m.id === id ? next : m))
		});
	});
}

export async function removeBookmark(bookId: string, id: string): Promise<void> {
	const now = Date.now();
	await db.transaction('rw', db.books, db.photos, async () => {
		const book = await db.books.get(bookId);
		const old = book?.bookmarks.find((m) => m.id === id);
		if (!book || !old) return;
		if (old.photoId) await db.photos.update(old.photoId, { deletedAt: now, updatedAt: now });
		await updateBook(bookId, { bookmarks: book.bookmarks.filter((m) => m.id !== id) });
	});
}
