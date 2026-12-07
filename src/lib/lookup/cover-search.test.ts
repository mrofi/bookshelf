import { describe, expect, it, vi } from 'vitest';
import { findCoverCandidates, imageSearchUrl } from './cover-search.js';

const json = (body: unknown, ok = true) => ({ ok, json: async () => body }) as unknown as Response;

describe('findCoverCandidates', () => {
	it('lists ISBN covers first, then de-duplicated title-search covers', async () => {
		const fetchFn = vi.fn(async () =>
			json({ docs: [{ cover_i: 11 }, {}, { cover_i: 11 }, { cover_i: 22 }, { cover_i: -1 }] })
		);
		const c = await findCoverCandidates(
			{ isbn13: '9780241513767', title: 'My Very Important World', authors: ['DK'] },
			fetchFn
		);
		expect(c.map((x) => x.url)).toEqual([
			'https://covers.openlibrary.org/b/isbn/9780241513767-L.jpg?default=false',
			'https://images-na.ssl-images-amazon.com/images/P/0241513766.01.LZZZZZZZ.jpg',
			'https://covers.openlibrary.org/b/id/11-L.jpg',
			'https://covers.openlibrary.org/b/id/22-L.jpg'
		]);
		const url = new URL((fetchFn.mock.calls[0] as unknown[])[0] as string);
		expect(url.searchParams.get('title')).toBe('My Very Important World');
		expect(url.searchParams.has('author')).toBe(false);
	});

	it('skips the title search without a title, and Amazon for 979 ISBNs', async () => {
		const fetchFn = vi.fn();
		const c = await findCoverCandidates(
			{ isbn13: '9791090636071', title: '', authors: [] },
			fetchFn
		);
		expect(c.map((x) => x.source)).toEqual(['openlibrary']);
		expect(fetchFn).not.toHaveBeenCalled();
	});

	it('keeps the ISBN covers when the search fails', async () => {
		const fetchFn = vi.fn(async () => {
			throw new TypeError('offline');
		});
		const c = await findCoverCandidates(
			{ isbn13: '9780140328721', title: 'Matilda', authors: [] },
			fetchFn
		);
		expect(c).toHaveLength(2);
	});
});

describe('imageSearchUrl', () => {
	it('searches by title and author, or by ISBN without a title', () => {
		expect(imageSearchUrl({ isbn13: '1', title: 'Matilda', authors: ['Roald Dahl'] })).toBe(
			'https://www.google.com/search?tbm=isch&q=Matilda%20Roald%20Dahl%20book%20cover'
		);
		expect(imageSearchUrl({ isbn13: '9786231055996', title: '', authors: [] })).toBe(
			'https://www.google.com/search?tbm=isch&q=9786231055996%20book%20cover'
		);
	});
});
