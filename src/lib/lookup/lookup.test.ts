import { beforeEach, describe, expect, it, vi } from 'vitest';
import { jsonp } from './jsonp.js';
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
import { amazonCoverUrl, fetchOpenLibraryWork } from './providers.js';
import olHit from './fixtures/ol-hit.json';
import olEmpty from './fixtures/ol-empty.json';
import gbHit from './fixtures/gb-hit.json';
import gbEmpty from './fixtures/gb-empty.json';

const ISBN = '9780140328721';

vi.mock('./jsonp.js', () => ({ jsonp: vi.fn() }));
const jsonpMock = vi.mocked(jsonp);
beforeEach(() => {
	// By default Dynamic Links knows nothing, so the fallback finds nothing.
	jsonpMock.mockReset();
	jsonpMock.mockResolvedValue({});
});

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

describe('Google Books fallback via Dynamic Links', () => {
	const ID = 'gc62CwAAQBAJ';
	const RUMI = '9786023850914';
	const dynamicLinks = {
		[`ISBN:${RUMI}`]: {
			bib_key: `ISBN:${RUMI}`,
			info_url: `https://books.google.com/books?id=${ID}&source=gbs_ViewAPI`
		}
	};
	const volume = {
		id: ID,
		volumeInfo: {
			title: 'Mereguk Cinta Rumi',
			authors: ['Haidar Bagir'],
			publisher: 'Noura Books',
			industryIdentifiers: [
				{ type: 'ISBN_10', identifier: '602385091X' },
				{ type: 'ISBN_13', identifier: RUMI }
			]
		}
	};

	function routed(byVolume: unknown = volume) {
		const urls: string[] = [];
		const f = (async (input: RequestInfo | URL) => {
			const url = String(input);
			urls.push(url);
			if (url.includes('openlibrary.org')) return respond({});
			if (url.includes(`/volumes/${ID}`)) return respond(byVolume);
			return respond({ totalItems: 0 }); // the broken isbn: search
		}) as typeof fetch;
		return { urls, f };
	}

	it('resolves the volume id when the isbn: search is empty', async () => {
		jsonpMock.mockResolvedValue(dynamicLinks);
		const { urls, f } = routed();
		const m = await fetchGoogleBooks(RUMI, f, 'k');
		expect(m).toMatchObject({ title: 'Mereguk Cinta Rumi', authors: ['Haidar Bagir'] });
		expect(jsonpMock).toHaveBeenCalledWith(
			`https://books.google.com/books?bibkeys=ISBN:${RUMI}&jscmd=viewapi`
		);
		expect(urls.find((u) => u.includes(`/volumes/${ID}`))).toContain('key=k');
	});

	it('turns the volume’s HTML description into plain text', async () => {
		jsonpMock.mockResolvedValue(dynamicLinks);
		const html = {
			volumeInfo: { ...volume.volumeInfo, description: '<p>&quot;Cinta!&quot;</p><p>Dua.</p>' }
		};
		const m = await fetchGoogleBooks(RUMI, routed(html).f);
		expect(m?.description).toBe('"Cinta!"\n\nDua.');
	});

	it('is used by lookupIsbn so the book is found', async () => {
		jsonpMock.mockResolvedValue(dynamicLinks);
		const r = await lookupIsbn(RUMI, routed().f, 'k');
		expect(r.status).toBe('found');
		if (r.status === 'found') expect(r.meta.publisher).toBe('Noura Books');
	});

	it('returns null when Dynamic Links does not know the ISBN', async () => {
		const { urls, f } = routed();
		expect(await fetchGoogleBooks(RUMI, f)).toBeNull();
		expect(urls.some((u) => u.includes('/volumes/'))).toBe(false);
	});

	it('rejects a volume whose ISBNs do not match', async () => {
		jsonpMock.mockResolvedValue(dynamicLinks);
		const other = {
			volumeInfo: {
				title: 'Other',
				industryIdentifiers: [{ type: 'ISBN_13', identifier: '9780743273565' }]
			}
		};
		expect(await fetchGoogleBooks(RUMI, routed(other).f)).toBeNull();
	});

	it('treats a failed Dynamic Links call as a network error (retried later)', async () => {
		jsonpMock.mockRejectedValue(new Error('script error'));
		await expect(fetchGoogleBooks(RUMI, routed().f)).rejects.toBeInstanceOf(NetworkError);
	});

	it('does not call Dynamic Links when the search already found the book', async () => {
		await fetchGoogleBooks(ISBN, fakeFetch(olEmpty, gbHit));
		expect(jsonpMock).not.toHaveBeenCalled();
	});
});

describe('Amazon cover fallback', () => {
	it('builds the ISBN-10 image URL, and none for 979 ISBNs', () => {
		expect(amazonCoverUrl('9780140328721')).toBe(
			'https://images-na.ssl-images-amazon.com/images/P/0140328726.01.LZZZZZZZ.jpg'
		);
		expect(amazonCoverUrl('9791032305690')).toBeNull();
	});

	it('is used only when neither provider has a cover', async () => {
		const olNoCover = { [`ISBN:${ISBN}`]: { title: 'Fantastic Mr. Fox' } };
		const r = await lookupIsbn(ISBN, fakeFetch(olNoCover, gbEmpty));
		expect(r.status === 'found' && r.meta.coverUrl).toBe(amazonCoverUrl(ISBN));
		const withCover = await lookupIsbn(ISBN, fakeFetch(olHit, gbEmpty));
		expect(withCover.status === 'found' && withCover.meta.coverUrl).toContain('openlibrary');
	});
});

describe('fetchOpenLibraryWork', () => {
	it('reads the work id, translation title and subjects of edition and work', async () => {
		const fetchFn = vi.fn(async (input: RequestInfo | URL) =>
			String(input).includes('/isbn/')
				? respond({
						works: [{ key: '/works/OL17930368W' }],
						translation_of: 'Atomic habits',
						subjects: ['Habit']
					})
				: respond({ subjects: ['Habit', 'Personal Growth'] })
		) as unknown as typeof fetch;
		expect(await fetchOpenLibraryWork(ISBN, fetchFn)).toEqual({
			workKey: 'OL17930368W',
			originalTitle: 'Atomic habits',
			subjects: ['Habit', 'Personal Growth']
		});
	});

	it('returns null for an unknown ISBN and throws when offline', async () => {
		expect(await fetchOpenLibraryWork(ISBN, async () => respond({}, 404))).toBeNull();
		await expect(
			fetchOpenLibraryWork(ISBN, async () => {
				throw new TypeError('offline');
			})
		).rejects.toBeInstanceOf(NetworkError);
	});
});
