import type { Book } from '#lib/db/schema.js';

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

export async function fetchGoogleBooks(
	isbn13: string,
	fetchFn: FetchFn = fetch,
	apiKey?: string
): Promise<Meta | null> {
	const key = apiKey?.trim();
	const keyParam = key ? `&key=${encodeURIComponent(key)}` : '';
	const json = (await getJson(
		`https://www.googleapis.com/books/v1/volumes?q=isbn:${isbn13}${keyParam}`,
		fetchFn
	)) as { items?: { volumeInfo?: Record<string, unknown> }[] } | null;
	const v = json?.items?.[0]?.volumeInfo;
	if (!v) return null;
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
		description: str(v.description),
		categories: names(v.categories),
		coverUrl: thumb ? thumb.replace(/^http:/, 'https:') : undefined
	});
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
