import { describe, expect, it } from 'vitest';
import type { Book } from '#lib/db/schema.js';
import { newBook } from '#lib/db/books.js';
import {
	FETCH_TIMEOUT_MS,
	fetchGoogleBooks,
	fetchOpenLibrary,
	NetworkError,
	testGoogleBooksKey
} from './providers.js';
import { applyMeta, lookupIsbn, mergeMeta } from './merge.js';
import olHit from './fixtures/ol-hit.json';
import olEmpty from './fixtures/ol-empty.json';
import gbHit from './fixtures/gb-hit.json';
import gbEmpty from './fixtures/gb-empty.json';

const ISBN = '9780140328721';

function respond(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status });
}

function fakeFetch(ol: unknown | Error, gb: unknown | Error): typeof fetch {
	return (async (input: RequestInfo | URL) => {
		const url = String(input);
		const v = url.includes('openlibrary.org') ? ol : gb;
		if (v instanceof Error) throw v;
		return respond(v);
	}) as typeof fetch;
}

describe('providers', () => {
	it('parses Open Library data with no-default cover URL', async () => {
		const m = await fetchOpenLibrary(ISBN, fakeFetch(olHit, gbEmpty));
		expect(m).toMatchObject({
			title: 'Fantastic Mr. Fox',
			authors: ['Roald Dahl'],
			publisher: 'Puffin',
			pageCount: 96,
			categories: ['Foxes', 'Fiction'],
			coverUrl: `https://covers.openlibrary.org/b/isbn/${ISBN}-L.jpg?default=false`
		});
	});

	it('returns null for empty responses', async () => {
		expect(await fetchOpenLibrary(ISBN, fakeFetch(olEmpty, gbEmpty))).toBeNull();
		expect(await fetchGoogleBooks(ISBN, fakeFetch(olEmpty, gbEmpty))).toBeNull();
	});

	it('throws NetworkError on fetch failure and non-OK', async () => {
		await expect(
			fetchGoogleBooks(ISBN, fakeFetch(olHit, new TypeError('offline')))
		).rejects.toBeInstanceOf(NetworkError);
		const f = (async () => respond({}, 503)) as typeof fetch;
		await expect(fetchOpenLibrary(ISBN, f)).rejects.toBeInstanceOf(NetworkError);
	});

	it('parses Google Books and upgrades thumbnail to https', async () => {
		const m = await fetchGoogleBooks(ISBN, fakeFetch(olEmpty, gbHit));
		expect(m?.title).toBe('Fantastic Mr Fox');
		expect(m?.coverUrl).toMatch(/^https:/);
		expect(m?.language).toBe('en');
	});
});

describe('Google Books API key', () => {
	function capture(): { urls: string[]; f: typeof fetch } {
		const urls: string[] = [];
		const f = (async (input: RequestInfo | URL) => {
			urls.push(String(input));
			return respond({});
		}) as typeof fetch;
		return { urls, f };
	}

	it('appends the key to the Google request when set', async () => {
		const { urls, f } = capture();
		await fetchGoogleBooks(ISBN, f, 'abc 123');
		expect(urls[0]).toBe(
			`https://www.googleapis.com/books/v1/volumes?q=isbn:${ISBN}&key=abc%20123`
		);
	});

	it('omits the key when empty or blank', async () => {
		const { urls, f } = capture();
		await fetchGoogleBooks(ISBN, f);
		await fetchGoogleBooks(ISBN, f, '   ');
		expect(urls.every((u) => !u.includes('key='))).toBe(true);
	});

	it('lookupIsbn forwards the key to Google only', async () => {
		const { urls, f } = capture();
		await lookupIsbn(ISBN, f, 'k1');
		expect(urls.find((u) => u.includes('googleapis'))).toContain('&key=k1');
		expect(urls.find((u) => u.includes('openlibrary'))).not.toContain('key=');
	});
});

describe('fetch timeouts', () => {
	it('passes an abort signal to every provider request', async () => {
		const signals: (AbortSignal | null | undefined)[] = [];
		const f = (async (_input: RequestInfo | URL, init?: RequestInit) => {
			signals.push(init?.signal);
			return respond({});
		}) as typeof fetch;
		await fetchOpenLibrary(ISBN, f);
		await fetchGoogleBooks(ISBN, f);
		expect(signals).toHaveLength(2);
		expect(signals.every((s) => s instanceof AbortSignal)).toBe(true);
		expect(FETCH_TIMEOUT_MS).toBe(15000);
	});

	it('treats a timed-out request as a network error (so it is retried)', async () => {
		const f = (async () => {
			throw new DOMException('signal timed out', 'TimeoutError');
		}) as typeof fetch;
		await expect(fetchOpenLibrary(ISBN, f)).rejects.toBeInstanceOf(NetworkError);
		expect(await lookupIsbn(ISBN, f)).toEqual({ status: 'network_error' });
	});
});

describe('lookupIsbn', () => {
	it('OL-only hit is found with OL title', async () => {
		const r = await lookupIsbn(ISBN, fakeFetch(olHit, gbEmpty));
		expect(r.status).toBe('found');
		if (r.status === 'found') expect(r.meta.title).toBe('Fantastic Mr. Fox');
	});
	it('both empty is not_found', async () => {
		expect(await lookupIsbn(ISBN, fakeFetch(olEmpty, gbEmpty))).toEqual({ status: 'not_found' });
	});
	it('both throwing is network_error', async () => {
		const e = new TypeError('offline');
		expect(await lookupIsbn(ISBN, fakeFetch(e, e))).toEqual({ status: 'network_error' });
	});
	it('one throwing and other empty is network_error, not a definitive miss', async () => {
		expect(await lookupIsbn(ISBN, fakeFetch(new TypeError('x'), gbEmpty))).toEqual({
			status: 'network_error'
		});
		expect(await lookupIsbn(ISBN, fakeFetch(olEmpty, new TypeError('x')))).toEqual({
			status: 'network_error'
		});
	});
	it('one throwing and other found is found', async () => {
		const r = await lookupIsbn(ISBN, fakeFetch(new TypeError('x'), gbHit));
		expect(r.status).toBe('found');
	});
	it('OL hit without cover plus Google thumbnail ends with the Google URL', async () => {
		const olNoCover = {
			[`ISBN:${ISBN}`]: { title: 'Fantastic Mr. Fox', authors: [{ name: 'Roald Dahl' }] }
		};
		const r = await lookupIsbn(ISBN, fakeFetch(olNoCover, gbHit));
		expect(r.status).toBe('found');
		if (r.status === 'found')
			expect(r.meta.coverUrl).toBe('https://books.google.com/content?id=x&zoom=1');
	});
	it('merges both sources', async () => {
		const r = await lookupIsbn(ISBN, fakeFetch(olHit, gbHit));
		expect(r.status).toBe('found');
		if (r.status === 'found') {
			expect(r.meta.description).toContain('Boggis');
			expect(r.meta.language).toBe('en');
			expect(r.meta.coverUrl).toContain('covers.openlibrary.org');
		}
	});
});

describe('mergeMeta', () => {
	it('picks the longer description and non-empty values', () => {
		const m = mergeMeta(
			{ description: 'short', title: '', authors: ['A'] },
			{ description: 'a much longer description', title: 'T', authors: [] }
		);
		expect(m).toEqual({ description: 'a much longer description', title: 'T', authors: ['A'] });
	});
	it('prefers Open Library cover', () => {
		expect(mergeMeta({ coverUrl: 'ol' }, { coverUrl: 'gb' }).coverUrl).toBe('ol');
		expect(mergeMeta({}, { coverUrl: 'gb' }).coverUrl).toBe('gb');
	});
	it('handles nulls', () => {
		expect(mergeMeta(null, null)).toEqual({});
	});
});

describe('applyMeta', () => {
	it('fills only empty fields', () => {
		const book: Book = newBook({ title: 'My Title' });
		const patch = applyMeta(book, { title: 'API Title', authors: ['Someone'] });
		expect(patch.authors).toEqual(['Someone']);
		expect('title' in patch).toBe(false);
	});
});

describe('testGoogleBooksKey', () => {
	it('reports success with the matched title', async () => {
		const r = await testGoogleBooksKey('k', fakeFetch(olEmpty, gbHit));
		expect(r).toEqual({ ok: true, title: 'Fantastic Mr Fox' });
	});

	it('surfaces Google’s own error message', async () => {
		const f = (async () =>
			respond(
				{ error: { code: 403, message: 'Requests from referer http://x/ are blocked.' } },
				403
			)) as typeof fetch;
		expect(await testGoogleBooksKey('k', f)).toEqual({
			ok: false,
			message: 'HTTP 403: Requests from referer http://x/ are blocked.'
		});
	});

	it('reports an offline failure', async () => {
		const r = await testGoogleBooksKey('k', fakeFetch(olEmpty, new TypeError('Failed to fetch')));
		expect(r).toEqual({ ok: false, message: 'Failed to fetch' });
	});
});
