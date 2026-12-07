import type { Book } from '#lib/db/schema.js';
import { isbn10to13, isbn13to10, isValidIsbn10 } from '#lib/isbn.js';
import { htmlToText } from '#lib/html-text.js';
import { jsonp } from './jsonp.js';

export type Meta = Partial<
	Pick<
		Book,
		| 'title'
		| 'subtitle'
		| 'authors'
		| 'publisher'
		| 'publishedDate'
		| 'pageCount'
		| 'language'
		| 'description'
		| 'categories'
		| 'coverUrl'
	>
>;

export type FetchFn = typeof fetch;

/** Per-request timeout; a timed-out request counts as a network error (retried with backoff). */
export const FETCH_TIMEOUT_MS = 15_000;

export function timeoutSignal(): AbortSignal {
	return AbortSignal.timeout(FETCH_TIMEOUT_MS);
}

export class NetworkError extends Error {
	constructor(message: string) {
		super(message);
		this.name = 'NetworkError';
	}
}

/**
 * Amazon's image server, keyed by ISBN-10 (so only 978- ISBNs). Unofficial and undocumented:
 * a last resort when neither provider has a cover. A miss returns a 1x1 GIF, which
 * cacheCover recognises and discards.
 */
export function amazonCoverUrl(isbn13: string): string | null {
	const isbn10 = isbn13to10(isbn13);
	return isbn10
		? `https://images-na.ssl-images-amazon.com/images/P/${isbn10}.01.LZZZZZZZ.jpg`
		: null;
}

export function openLibraryCoverUrl(isbn13: string): string {
	return `https://covers.openlibrary.org/b/isbn/${isbn13}-L.jpg?default=false`;
}

async function getJson(url: string, fetchFn: FetchFn): Promise<unknown> {
	let res: Response;
	try {
		res = await fetchFn(url, { signal: timeoutSignal() });
	} catch (e) {
		throw new NetworkError(e instanceof Error ? e.message : 'fetch failed');
	}
	if (!res.ok) {
		// Google explains rejections (bad key, blocked referrer, API disabled) in error.message.
		let detail = '';
		try {
			const body = (await res.json()) as { error?: { message?: unknown } } | null;
			detail = str(body?.error?.message);
		} catch {
			/* not JSON */
		}
		throw new NetworkError(detail ? `HTTP ${res.status}: ${detail}` : `HTTP ${res.status}`);
	}
	try {
		return await res.json();
	} catch {
		throw new NetworkError('invalid JSON');
	}
}

function str(v: unknown): string {
	return typeof v === 'string' ? v.trim() : '';
}

function names(v: unknown): string[] {
	if (!Array.isArray(v)) return [];
	return v
		.map((x) => (typeof x === 'string' ? x : str((x as { name?: unknown } | null)?.name)))
		.map((s) => s.trim())
		.filter(Boolean);
}

function compact(meta: Meta): Meta {
	const out: Meta = {};
	for (const [k, v] of Object.entries(meta)) {
		if (v === undefined || v === null || v === '') continue;
		if (Array.isArray(v) && v.length === 0) continue;
		(out as Record<string, unknown>)[k] = v;
	}
	return out;
}

export async function fetchOpenLibrary(
	isbn13: string,
	fetchFn: FetchFn = fetch
): Promise<Meta | null> {
	const key = `ISBN:${isbn13}`;
	const json = (await getJson(
		`https://openlibrary.org/api/books?bibkeys=${key}&jscmd=data&format=json`,
		fetchFn
	)) as Record<string, Record<string, unknown> | undefined> | null;
	const d = json?.[key];
	if (!d) return null;
	const pages = d.number_of_pages;
	return compact({
		title: str(d.title),
		subtitle: str(d.subtitle),
		authors: names(d.authors),
		publisher: names(d.publishers)[0],
		publishedDate: str(d.publish_date),
		pageCount: typeof pages === 'number' && pages > 0 ? pages : undefined,
		categories: names(d.subjects),
		coverUrl: d.cover ? openLibraryCoverUrl(isbn13) : undefined
	});
}

export interface WorkInfo {
	workKey: string | null;
	originalTitle: string;
	subjects: string[];
}

/** "/works/OL17930368W" → "OL17930368W" */
function olId(v: unknown): string | null {
	const m = /\/(?:works|books)\/(OL\d+[WM])$/.exec(str(v));
	return m ? m[1] : null;
}

/**
 * The Open Library work behind an ISBN: the id its editions and translations share, the
 * "translation of" title, and the work's subjects. Null when Open Library doesn't know
 * the ISBN; NetworkError when it can't be asked.
 */
export async function fetchOpenLibraryWork(
	isbn13: string,
	fetchFn: FetchFn = fetch
): Promise<WorkInfo | null> {
	let edition: Record<string, unknown>;
	try {
		edition = (await getJson(`https://openlibrary.org/isbn/${isbn13}.json`, fetchFn)) as Record<
			string,
			unknown
		>;
	} catch (e) {
		if (e instanceof NetworkError && e.message.startsWith('HTTP 404')) return null;
		throw e;
	}
	if (!edition || typeof edition !== 'object') return null;
	const works = Array.isArray(edition.works) ? (edition.works as { key?: unknown }[]) : [];
	const workKey = olId(works[0]?.key);
	let subjects = names(edition.subjects);
	let originalTitle = str(edition.translation_of);
	if (workKey) {
		const work = (await getJson(
			`https://openlibrary.org/works/${workKey}.json`,
			fetchFn
		)) as Record<string, unknown> | null;
		subjects = [...subjects, ...names(work?.subjects)];
		originalTitle ||= str(work?.translation_of);
	}
	return { workKey, originalTitle, subjects: [...new Set(subjects)] };
}

type VolumeInfo = Record<string, unknown>;

function parseGoogleVolume(v: VolumeInfo): Meta {
	const pages = v.pageCount;
	const thumb = str((v.imageLinks as { thumbnail?: unknown } | undefined)?.thumbnail);
	return compact({
		title: str(v.title),
		subtitle: str(v.subtitle),
		authors: names(v.authors),
		publisher: str(v.publisher),
		publishedDate: str(v.publishedDate),
		pageCount: typeof pages === 'number' && pages > 0 ? pages : undefined,
		language: str(v.language),
		// Volume-by-id responses carry HTML descriptions; search results carry plain text.
		description: htmlToText(str(v.description)),
		categories: names(v.categories),
		coverUrl: thumb ? thumb.replace(/^http:/, 'https:') : undefined
	});
}

/** True unless the volume lists ISBNs and none of them is `isbn13`. */
function volumeMatches(v: VolumeInfo, isbn13: string): boolean {
	const ids = Array.isArray(v.industryIdentifiers)
		? (v.industryIdentifiers as { type?: unknown; identifier?: unknown }[])
		: [];
	const isbns = ids
		.map((i) => str(i.identifier).replace(/-/g, '').toUpperCase())
		.filter(Boolean)
		.map((s) => (s.length === 10 && isValidIsbn10(s) ? isbn10to13(s) : s));
	return isbns.length === 0 || isbns.includes(isbn13);
}

/**
 * Google's Dynamic Links endpoint maps an ISBN to a Google Books volume id even when the
 * Books API's `isbn:` search misses it (common for Indonesian editions, and the search has
 * returned nothing at all for long stretches). It is JSONP-only.
 */
async function resolveGoogleVolumeId(isbn13: string): Promise<string | null> {
	let data: unknown;
	try {
		data = await jsonp(`https://books.google.com/books?bibkeys=ISBN:${isbn13}&jscmd=viewapi`);
	} catch (e) {
		throw new NetworkError(e instanceof Error ? e.message : 'Dynamic Links failed');
	}
	const entry = (data as Record<string, { info_url?: unknown }> | null)?.[`ISBN:${isbn13}`];
	const m = /[?&]id=([\w-]+)/.exec(str(entry?.info_url));
	return m ? m[1] : null;
}

export async function fetchGoogleBooks(
	isbn13: string,
	fetchFn: FetchFn = fetch,
	apiKey?: string
): Promise<Meta | null> {
	const key = apiKey?.trim();
	const keyParam = key ? `key=${encodeURIComponent(key)}` : '';
	const json = (await getJson(
		`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn13}${keyParam && `&${keyParam}`}`,
		fetchFn
	)) as { items?: { volumeInfo?: VolumeInfo }[] } | null;
	const hit = json?.items?.[0]?.volumeInfo;
	if (hit) return parseGoogleVolume(hit);

	const id = await resolveGoogleVolumeId(isbn13);
	if (!id) return null;
	const vol = (await getJson(
		`https://www.googleapis.com/books/v1/volumes/${encodeURIComponent(id)}${keyParam && `?${keyParam}`}`,
		fetchFn
	)) as { volumeInfo?: VolumeInfo } | null;
	const v = vol?.volumeInfo;
	return v && volumeMatches(v, isbn13) ? parseGoogleVolume(v) : null;
}

/** A well-known ISBN used only to check that a Google Books key works. */
const KEY_TEST_ISBN = '9780140328721';

export type KeyTestResult = { ok: true; title: string } | { ok: false; message: string };

/** Calls Google Books once with `apiKey` and reports Google's own error text on failure. */
export async function testGoogleBooksKey(
	apiKey: string,
	fetchFn: FetchFn = fetch
): Promise<KeyTestResult> {
	try {
		const m = await fetchGoogleBooks(KEY_TEST_ISBN, fetchFn, apiKey);
		return { ok: true, title: m?.title ?? '' };
	} catch (e) {
		return { ok: false, message: e instanceof Error ? e.message : String(e) };
	}
}
