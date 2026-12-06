import { db, type Photo } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import type { FetchFn } from './providers.js';

export async function cacheCover(
	bookId: string,
	url: string,
	fetchFn: FetchFn = fetch
): Promise<string | null> {
	try {
		const res = await fetchFn(url);
		if (!res.ok) return null;
		const blob = await res.blob();
		if (blob.size === 0) return null;
		const now = Date.now();
		const photo: Photo = {
			id: crypto.randomUUID(),
			bookId,
			kind: 'cover',
			blob,
			thumbBlob: blob,
			createdAt: now,
			updatedAt: now,
			deletedAt: null
		};
		await db.photos.add(photo);
		await updateBook(bookId, { coverBlobId: photo.id });
		return photo.id;
	} catch {
		return null;
	}
}
