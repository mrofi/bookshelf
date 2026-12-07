import { db, type Photo } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { resizeImage } from '#lib/images.js';

export const PHOTO_MAX = 1280;
export const THUMB_MAX = 300;

export async function addPhoto(bookId: string, file: Blob): Promise<Photo> {
	// Resize BEFORE the transaction: awaiting non-Dexie promises inside commits it early.
	const [blob, thumbBlob] = await Promise.all([
		resizeImage(file, PHOTO_MAX),
		resizeImage(file, THUMB_MAX)
	]);
	const now = Date.now();
	const photo: Photo = {
		id: crypto.randomUUID(),
		bookId,
		kind: 'photo',
		blob,
		thumbBlob,
		createdAt: now,
		updatedAt: now,
		deletedAt: null
	};
	await db.transaction('rw', db.books, db.photos, async () => {
		const book = await db.books.get(bookId);
		if (!book) throw new Error(`Book not found: ${bookId}`);
		await db.photos.add(photo);
		await updateBook(bookId, { photoIds: [...book.photoIds, photo.id] });
	});
	return photo;
}

export async function removePhoto(bookId: string, photoId: string): Promise<void> {
	await db.transaction('rw', db.books, db.photos, async () => {
		const book = await db.books.get(bookId);
		if (!book) throw new Error(`Book not found: ${bookId}`);
		const now = Date.now();
		await db.photos.update(photoId, { deletedAt: now, updatedAt: now });
		await updateBook(bookId, { photoIds: book.photoIds.filter((id) => id !== photoId) });
	});
}

/**
 * Saves `file` as the book's cover, replacing (soft-deleting) any previous cover image.
 * Used for covers the user supplies, e.g. pasted from another site.
 */
export async function setCover(bookId: string, file: Blob): Promise<Photo> {
	const [blob, thumbBlob] = await Promise.all([
		resizeImage(file, PHOTO_MAX),
		resizeImage(file, THUMB_MAX)
	]);
	const now = Date.now();
	const photo: Photo = {
		id: crypto.randomUUID(),
		bookId,
		kind: 'cover',
		blob,
		thumbBlob,
		createdAt: now,
		updatedAt: now,
		deletedAt: null
	};
	await db.transaction('rw', db.books, db.photos, async () => {
		const book = await db.books.get(bookId);
		if (!book) throw new Error(`Book not found: ${bookId}`);
		if (book.coverBlobId) {
			await db.photos.update(book.coverBlobId, { deletedAt: now, updatedAt: now });
		}
		await db.photos.add(photo);
		await updateBook(bookId, { coverBlobId: photo.id });
	});
	return photo;
}
