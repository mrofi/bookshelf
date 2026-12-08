import type { Book } from '#lib/db/schema.js';
import { db } from '#lib/db/schema.js';
import { filterBooks, sortBooks } from '#lib/library.js';
import { resizeImage } from '#lib/images.js';
import { setCollectionShare, type Collection, type CollectionShare } from '#lib/collections.js';
import { SHARE_LIMITS, sha256Hex, type ShareBookInput, type ShareInput } from '#lib/share-page.js';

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

interface Prepared {
	input: ShareInput;
	/** Images to upload, by hash. */
	covers: Map<string, string>;
}

async function shareBook(b: Book, covers: Map<string, string>): Promise<ShareBookInput> {
	let coverHash: string | null = null;
	try {
		const blob = await localCover(b);
		if (blob) {
			const small = await resizeImage(blob, COVER_MAX, 0.75);
			if (small.size <= SHARE_LIMITS.cover) {
				const bytes = new Uint8Array(await small.arrayBuffer());
				coverHash = await sha256Hex(bytes, 32);
				covers.set(coverHash, await toBase64(small));
			}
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
		coverHash,
		coverUrl: coverHash ? null : b.coverUrl
	};
}

/**
 * What the public page shows: titles, authors, publishing details, descriptions and covers.
 * Never prices, purchase dates, notes, tags, labels, reading progress or other photos.
 */
export async function prepareShare(
	c: Collection,
	books: Book[],
	locale: string
): Promise<Prepared> {
	const list = collectionBooks(c, books)
		.filter((b) => b.title.trim())
		.slice(0, SHARE_LIMITS.books);
	const covers = new Map<string, string>();
	const out: ShareBookInput[] = [];
	// A few at a time: each cover is decoded and re-encoded.
	for (let i = 0; i < list.length; i += 8) {
		out.push(...(await Promise.all(list.slice(i, i + 8).map((b) => shareBook(b, covers)))));
	}
	return { input: { name: c.name, locale: locale === 'id' ? 'id' : 'en', books: out }, covers };
}

/**
 * Why sharing failed, for the message: offline, daily-limit (the free plan's writes for the
 * day are used up), slow-down, not-found, or another server answer.
 */
export class ShareFailed extends Error {
	constructor(readonly code: string) {
		super(code);
	}
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function call(url: string, init: RequestInit): Promise<Record<string, unknown>> {
	// "Too many at once" answers are waited out a few times; anything else is final.
	for (let attempt = 0; ; attempt++) {
		let res: Response;
		try {
			res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
		} catch {
			throw new ShareFailed(navigator.onLine === false ? 'offline' : 'network');
		}
		const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
		if (res.ok) return data;
		const code = String(data.error ?? `http-${res.status}`);
		if ((code === 'slow-down' || code === 'busy') && attempt < 4) {
			await sleep(code === 'busy' ? 1500 : 20_000);
			continue;
		}
		throw new ShareFailed(code);
	}
}

/** Sends the covers the server lacks, a batch at a time, counting down `share.pending`. */
async function uploadCovers(
	share: CollectionShare,
	missing: string[],
	covers: Map<string, string>,
	onProgress?: (done: number, total: number) => void
): Promise<void> {
	const todo = missing.filter((h) => covers.has(h));
	for (let i = 0; i < todo.length; i += SHARE_LIMITS.batch) {
		onProgress?.(i, todo.length);
		const batch = Object.fromEntries(
			todo.slice(i, i + SHARE_LIMITS.batch).map((h) => [h, covers.get(h)!])
		);
		await call(`/api/share/${share.id}/covers`, {
			method: 'POST',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${share.token}` },
			body: JSON.stringify({ covers: batch })
		});
		share.pending = Math.max(0, todo.length - i - SHARE_LIMITS.batch);
	}
	onProgress?.(todo.length, todo.length);
}

/**
 * Publishes the collection's page, or replaces it with what the collection holds now. Only
 * covers the server lacks are sent, so this also finishes a share cut short. When covers
 * fail to upload, the page is still saved (with placeholders) and `pending` says how many.
 */
export async function publishCollection(
	c: Collection,
	books: Book[],
	locale: string,
	onProgress?: (done: number, total: number) => void
): Promise<CollectionShare> {
	const { input, covers } = await prepareShare(c, books, locale);
	const body = JSON.stringify(input);
	let share: CollectionShare;
	let missing: string[];
	if (c.share) {
		const r = await call(`/api/share/${c.share.id}`, {
			method: 'PUT',
			headers: { 'content-type': 'application/json', authorization: `Bearer ${c.share.token}` },
			body
		});
		share = { ...c.share, updatedAt: Number(r.updatedAt), count: input.books.length };
		missing = (r.missing as string[]) ?? [];
	} else {
		const r = await call('/api/share', {
			method: 'POST',
			headers: { 'content-type': 'application/json' },
			body
		});
		share = {
			id: String(r.id),
			token: String(r.token),
			url: String(r.url),
			updatedAt: Number(r.updatedAt),
			count: input.books.length
		};
		missing = (r.missing as string[]) ?? [];
	}
	share.pending = missing.length;
	// Kept before the covers go up: the token must survive a failed upload.
	await setCollectionShare(c.id, share);
	try {
		await uploadCovers(share, missing, covers, onProgress);
	} finally {
		await setCollectionShare(c.id, { ...share });
	}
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
		if (!(e instanceof ShareFailed && e.code === 'not-found')) throw e;
	}
	await setCollectionShare(c.id, null);
}

/** When the free plan's daily allowance comes back: 00:00 UTC, in local time. */
export function nextLimitReset(now = new Date()): Date {
	return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
}
