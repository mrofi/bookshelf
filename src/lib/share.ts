import type { Book } from '#lib/db/schema.js';
import { db } from '#lib/db/schema.js';
import { filterBooks, sortBooks } from '#lib/library.js';
import { resizeImage } from '#lib/images.js';
import { setCollectionShare, type Collection, type CollectionShare } from '#lib/collections.js';
import { SHARE_LIMITS, type ShareBookInput, type ShareInput } from '#lib/share-page.js';

/** The books a collection's saved view matches, in its order. */
export function collectionBooks(c: Collection, books: Book[]): Book[] {
	return sortBooks(
		filterBooks(books, { ...c.filters, text: c.text, sort: c.sort, dir: c.dir }),
		c.sort,
		c.dir
	);
}

/** Longest edge of an uploaded cover, in pixels. */
const COVER_MAX = 360;

async function toBase64(blob: Blob): Promise<string> {
	const bytes = new Uint8Array(await blob.arrayBuffer());
	let bin = '';
	for (let i = 0; i < bytes.length; i += 0x8000) {
		bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
	}
	return btoa(bin);
}

/** The picture the library shows for the book: its cover, else its first photo. */
async function localCover(b: Book): Promise<Blob | null> {
	for (const id of [b.coverBlobId, b.photoIds[0]]) {
		if (!id) continue;
		const p = await db.photos.get(id);
		if (p && p.deletedAt === null) return p.thumbBlob ?? p.blob;
	}
	return null;
}

async function shareBook(b: Book): Promise<ShareBookInput> {
	let cover: string | null = null;
	try {
		const blob = await localCover(b);
		if (blob) {
			const small = await resizeImage(blob, COVER_MAX, 0.75);
			if (small.size <= SHARE_LIMITS.cover) cover = await toBase64(small);
		}
	} catch {
		// no picture rather than no page
	}
	return {
		title: b.title,
		subtitle: b.subtitle,
		authors: b.authors,
		publisher: b.publisher,
		year: /^\d{4}/.exec(b.publishedDate)?.[0] ?? '',
		pages: b.pageCount,
		isbn: b.isbn13 ?? b.isbn10,
		description: b.description,
		cover,
		coverUrl: cover ? null : b.coverUrl
	};
}

/**
 * What the public page shows: titles, authors, publishing details, descriptions and covers.
 * Never prices, purchase dates, notes, tags, labels, reading progress or other photos.
 */
export async function buildShareInput(
	c: Collection,
	books: Book[],
	locale: string
): Promise<ShareInput> {
	const list = collectionBooks(c, books).filter((b) => b.title.trim());
	const out: ShareBookInput[] = [];
	// A few at a time: each cover is decoded and re-encoded.
	for (let i = 0; i < Math.min(list.length, SHARE_LIMITS.books); i += 8) {
		out.push(...(await Promise.all(list.slice(i, i + 8).map(shareBook))));
	}
	return { name: c.name, locale: locale === 'id' ? 'id' : 'en', books: out };
}

export class ShareFailed extends Error {}

async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
	let res: Response;
	try {
		res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
	} catch (e) {
		throw new ShareFailed(navigator.onLine === false ? 'offline' : String(e));
	}
	const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
	if (!res.ok) throw new ShareFailed(String(data.error ?? `HTTP ${res.status}`));
	return data;
}

/** Publishes the collection's page, or replaces it with what the collection holds now. */
export async function publishCollection(
	c: Collection,
	books: Book[],
	locale: string
): Promise<CollectionShare> {
	const input = await buildShareInput(c, books, locale);
	const body = JSON.stringify(input);
	const headers: Record<string, string> = { 'content-type': 'application/json' };
	let share: CollectionShare;
	if (c.share) {
		headers.authorization = `Bearer ${c.share.token}`;
		const r = await call(`/api/share/${c.share.id}`, { method: 'PUT', headers, body });
		share = { ...c.share, updatedAt: Number(r.updatedAt), count: input.books.length };
	} else {
		const r = await call('/api/share', { method: 'POST', headers, body });
		share = {
			id: String(r.id),
			token: String(r.token),
			url: String(r.url),
			updatedAt: Number(r.updatedAt),
			count: input.books.length
		};
	}
	await setCollectionShare(c.id, share);
	return share;
}

/** Takes the page down: the link stops working. */
export async function unpublishCollection(c: Collection): Promise<void> {
	if (!c.share) return;
	try {
		await call(`/api/share/${c.share.id}`, {
			method: 'DELETE',
			headers: { authorization: `Bearer ${c.share.token}` }
		});
	} catch (e) {
		// Already gone on the server: forget it here too.
		if (!(e instanceof ShareFailed && e.message === 'not found')) throw e;
	}
	await setCollectionShare(c.id, null);
}
