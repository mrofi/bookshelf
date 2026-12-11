import { db, type Photo } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { THUMB_MAX } from '#lib/db/photos.js';
import { resizeImage } from '#lib/images.js';
import { timeoutSignal, type FetchFn } from './providers.js';
import { apiUrl } from '#lib/api-base.js';

/** Tiny GIFs are "no image" stand-ins, never real covers. */
export function isPlaceholder(blob: Blob): boolean {
	return blob.type === 'image/gif' && blob.size < 200;
}

/**
 * Google Books' "image not available": a small grayscale PNG (128×170, about 1.3 KB). Real
 * covers are colour, or far bigger.
 */
export async function isGooglePlaceholder(blob: Blob): Promise<boolean> {
	if (blob.size > 4000) return false;
	const b = new Uint8Array(await blob.slice(0, 26).arrayBuffer());
	const png = b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47;
	// IHDR's colour type (byte 25): 0 is grayscale, 4 grayscale with alpha.
	return png && (b[25] === 0 || b[25] === 4);
}

export type ResizeFn = (blob: Blob, max: number) => Promise<Blob>;

/**
 * The image at `url`, read directly when its site allows it. Sites that don't let other sites
 * read their images (CORS; Google Books' covers, for one) make the direct read throw: then the
 * app's server reads it instead (GET /api/cover). Null when there is no image there.
 */
export async function fetchCoverImage(
	url: string,
	fetchFn: FetchFn = fetch
): Promise<Response | null> {
	try {
		const res = await fetchFn(url, { signal: timeoutSignal() });
		return res.ok ? res : null;
	} catch {
		// Blocked (or offline): through the server, which says so too when offline.
	}
	const res = await fetchFn(apiUrl(`/api/cover?url=${encodeURIComponent(url)}`), {
		signal: timeoutSignal()
	});
	return res.ok ? res : null;
}

export async function cacheCover(
	bookId: string,
	url: string,
	fetchFn: FetchFn = fetch,
	resize: ResizeFn = resizeImage
): Promise<string | null> {
	try {
		const res = await fetchCoverImage(url, fetchFn);
		if (!res) return null;
		const blob = await res.blob();
		if (blob.size === 0) return null;
		if (isPlaceholder(blob) || (await isGooglePlaceholder(blob))) {
			// "No cover" stand-in (Amazon's 1x1 GIF, Google's "image not available"): forget the
			// URL so it isn't retried.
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
