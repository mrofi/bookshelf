import { pageColors } from '#lib/theme.js';
import { apiUrl, getServer } from '#lib/api-base.js';
import { ChallengeFailed, challengeHeaders } from '#lib/challenge.js';
import type { Book } from '#lib/db/schema.js';
import { db } from '#lib/db/schema.js';
import { filterBooks, numberTotals, sortBooks } from '#lib/library.js';
import { resizeImage } from '#lib/images.js';
import {
	setCollectionShare,
	type Collection,
	type CollectionShare,
	type ShareOptions
} from '#lib/collections.js';
import { listLabels, listLabelValues } from '#lib/db/labels.js';
import { formatPrice } from '#lib/i18n/index.svelte.js';
import {
	DEFAULT_SHARE_FIELDS,
	SHARE_LIMITS,
	sha256Hex,
	type ShareBookInput,
	type ShareField,
	type ShareInput
} from '#lib/share-page.js';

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

/** Label and value names, for books' label ids. */
interface Names {
	labels: Map<string, string>;
	values: Map<string, string>;
}

/** Compares choices regardless of the order they were ticked in. */
export function optionsKey(o: ShareOptions): string {
	const key: unknown[] = [[...o.fields].sort(), [...o.labelIds].sort()];
	// Only when chosen, so pages shared before themes don't read as changed.
	if (o.theme && o.theme.id !== 'bookshelf') key.push(o.theme);
	return JSON.stringify(key);
}

export function shareOptions(c: Collection): ShareOptions {
	return c.shareFields ?? { fields: [...DEFAULT_SHARE_FIELDS], labelIds: [] };
}

async function shareBook(
	b: Book,
	covers: Map<string, string>,
	opts: ShareOptions,
	names: Names
): Promise<ShareBookInput> {
	const on = new Set<ShareField>(opts.fields);
	let coverHash: string | null = null;
	try {
		const blob = on.has('cover') ? await localCover(b) : null;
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
	// Only what the owner ticked leaves the device.
	const out: ShareBookInput = { title: b.title };
	if (on.has('subtitle')) out.subtitle = b.subtitle;
	if (on.has('authors')) out.authors = b.authors;
	if (on.has('publisher')) out.publisher = b.publisher;
	if (on.has('year')) out.year = /^\d{4}/.exec(b.publishedDate)?.[0] ?? '';
	if (on.has('pages')) out.pages = b.pageCount;
	if (on.has('isbn')) out.isbn = b.isbn13 ?? b.isbn10;
	if (on.has('description')) out.description = b.description;
	if (on.has('language')) out.language = b.language;
	if (on.has('tags')) out.tags = b.tags;
	if (on.has('labels'))
		out.labels = opts.labelIds
			.filter((id) => names.labels.has(id) && (b.labels[id]?.length || b.numbers?.[id] != null))
			.map((id) => ({
				name: names.labels.get(id)!,
				values:
					b.numbers?.[id] != null
						? [String(b.numbers[id])]
						: b.labels[id]!.map((v) => names.values.get(v)).filter((v): v is string => !!v)
			}));
	if (on.has('reading'))
		out.reading =
			b.readingStatus === 'reading' || b.readingStatus === 'finished' ? b.readingStatus : '';
	if (on.has('price') && b.price !== null) out.price = formatPrice(b.price, b.currency);
	if (on.has('purchaseDate') && b.purchaseDate) out.purchaseDate = b.purchaseDate;
	if (on.has('note')) out.note = b.note;
	if (on.has('cover')) {
		out.coverHash = coverHash;
		out.coverUrl = coverHash ? null : b.coverUrl;
	}
	return out;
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
	const opts = shareOptions(c);
	const names: Names = { labels: new Map(), values: new Map() };
	if (opts.fields.includes('labels') && opts.labelIds.length) {
		for (const l of await listLabels()) names.labels.set(l.id, l.name);
		for (const v of await listLabelValues()) names.values.set(v.id, v.name);
	}
	// A few at a time: each cover is decoded and re-encoded.
	for (let i = 0; i < list.length; i += 8) {
		out.push(
			...(await Promise.all(list.slice(i, i + 8).map((b) => shareBook(b, covers, opts, names))))
		);
	}
	// Totals only for number labels the owner chose to show.
	const shownLabels =
		opts.fields.includes('labels') && opts.labelIds.length
			? (await listLabels()).filter((l) => opts.labelIds.includes(l.id))
			: [];
	const totals = numberTotals(list, shownLabels).map((x) => ({
		name: x.label.name,
		kind: x.summary,
		value: x.value
	}));
	return {
		input: {
			name: c.name,
			locale: locale === 'id' ? 'id' : 'en',
			books: out,
			totals,
			colors: pageColors(opts.theme)
		},
		covers
	};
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

/** The bot check for a new page, if the server asks for one. */
async function shareChallenge(): Promise<Record<string, string>> {
	try {
		return await challengeHeaders(getServer());
	} catch (e) {
		throw new ShareFailed(e instanceof ChallengeFailed ? e.code : 'challenge-failed');
	}
}

/**
 * Where a shared page's API lives: the server that made it (its page is `<server>/s/<id>`),
 * even if this phone has chosen another server since.
 */
export function shareApi(share: Pick<CollectionShare, 'id' | 'url'>, rest = ''): string {
	const m = /^(https?:\/\/.+)\/s\/[A-Za-z0-9]+\/?$/.exec(share.url);
	const path = `/api/share/${share.id}${rest}`;
	return m ? m[1]! + path : apiUrl(path);
}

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
		await call(shareApi(share, '/covers'), {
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
	let share: CollectionShare | null = null;
	let missing: string[] = [];
	if (c.share) {
		try {
			const r = await call(shareApi(c.share), {
				method: 'PUT',
				headers: { 'content-type': 'application/json', authorization: `Bearer ${c.share.token}` },
				body
			});
			share = { ...c.share, updatedAt: Number(r.updatedAt), count: input.books.length };
			missing = (r.missing as string[]) ?? [];
		} catch (e) {
			// The page expired or was taken down: publish it again, at a new address.
			if (!(e instanceof ShareFailed && e.code === 'not-found')) throw e;
		}
	}
	if (!share) {
		const r = await call(apiUrl('/api/share'), {
			method: 'POST',
			headers: { 'content-type': 'application/json', ...(await shareChallenge()) },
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
	share.options = optionsKey(shareOptions(c));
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
		await call(shareApi(c.share), {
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
