import type { Book } from '#lib/db/schema.js';
import {
	amazonCoverUrl,
	fetchGoogleBooks,
	fetchOpenLibrary,
	type FetchFn,
	type Meta
} from './providers.js';

export type LookupResult =
	{ status: 'found'; meta: Meta } | { status: 'not_found' } | { status: 'network_error' };

function isEmpty(v: unknown): boolean {
	return v === undefined || v === null || v === '' || (Array.isArray(v) && v.length === 0);
}

function size(v: unknown): number {
	if (typeof v === 'string' || Array.isArray(v)) return v.length;
	return 1;
}

export function mergeMeta(a: Meta | null, b: Meta | null): Meta {
	const out: Record<string, unknown> = {};
	const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]) as Set<keyof Meta>;
	for (const k of keys) {
		const av = a?.[k];
		const bv = b?.[k];
		if (k === 'coverUrl') {
			// Open Library (a) preferred
			out[k] = !isEmpty(av) ? av : bv;
		} else if (isEmpty(av)) out[k] = bv;
		else if (isEmpty(bv)) out[k] = av;
		else out[k] = size(bv) > size(av) ? bv : av;
		if (isEmpty(out[k])) delete out[k];
	}
	return out as Meta;
}

export async function lookupIsbn(
	isbn13: string,
	fetchFn: FetchFn = fetch,
	googleApiKey?: string
): Promise<LookupResult> {
	const [ol, gb] = await Promise.allSettled([
		fetchOpenLibrary(isbn13, fetchFn),
		fetchGoogleBooks(isbn13, fetchFn, googleApiKey)
	]);
	if (ol.status === 'rejected' && gb.status === 'rejected') return { status: 'network_error' };
	const a = ol.status === 'fulfilled' ? ol.value : null;
	const b = gb.status === 'fulfilled' ? gb.value : null;
	if (!a && !b) {
		// one source failing means we cannot be sure the book is missing
		return ol.status === 'rejected' || gb.status === 'rejected'
			? { status: 'network_error' }
			: { status: 'not_found' };
	}
	const meta = mergeMeta(a, b);
	if (!meta.coverUrl) {
		const fallback = amazonCoverUrl(isbn13);
		if (fallback) meta.coverUrl = fallback;
	}
	return { status: 'found', meta };
}

export function applyMeta(book: Book, meta: Meta): Partial<Book> {
	const patch: Record<string, unknown> = {};
	for (const [k, v] of Object.entries(meta)) {
		if (isEmpty(v)) continue;
		if (isEmpty(book[k as keyof Book])) patch[k] = v;
	}
	return patch as Partial<Book>;
}
