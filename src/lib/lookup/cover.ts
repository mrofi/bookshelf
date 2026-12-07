import { db, type Photo } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { THUMB_MAX } from '#lib/db/photos.js';
import { resizeImage } from '#lib/images.js';
import { timeoutSignal, type FetchFn } from './providers.js';

/** Tiny GIFs are "no image" stand-ins, never real covers. */
export function isPlaceholder(blob: Blob): boolean {
	return blob.type === 'image/gif' && blob.size < 200;
}

export type ResizeFn = (blob: Blob, max: number) => Promise<Blob>;

export async function cacheCover(
	bookId: string,
	url: string,
	fetchFn: FetchFn = fetch,
	resize: ResizeFn = resizeImage
): Promise<string | null> {
	try {
		const res = await fetchFn(url, { signal: timeoutSignal() });
		if (!res.ok) return null;
		const blob = await res.blob();
		if (blob.size === 0) return null;
		if (isPlaceholder(blob)) {
			// "No cover" stand-in (Amazon's 1x1 GIF): forget the URL so it isn't retried.
			await updateBook(bookId, { coverUrl: null });
			return null;
		}
		// A real thumbnail keeps the library grid light; if the image can't be decoded
		// here, the original still works as one.
		let thumbBlob: Blob;
		try {
			thumbBlob = await resize(blob, THUMB_MAX);
		} catch {
			thumbBlob = blob;
		}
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
		await db.photos.add(photo);
		await updateBook(bookId, { coverBlobId: photo.id });
		return photo.id;
	} catch {
		return null;
	}
}
