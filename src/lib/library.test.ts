import { describe, expect, it } from 'vitest';
import { newBook } from '#lib/db/books.js';
import type { Book } from '#lib/db/schema.js';
import {
	filterBooks,
	sortBooks,
	totalsByCurrency,
	type LibraryQuery
} from '#lib/library.js';

const base: LibraryQuery = {
	text: '',
	sort: 'title',
	dir: 'asc',
	labelValueIds: [],
	tags: [],
	incomplete: false
};
const q = (p: Partial<LibraryQuery>): LibraryQuery => ({ ...base, ...p });
const mk = (p: Partial<Book>): Book => newBook({ lookupStatus: 'found', price: 1, ...p });

describe('filterBooks', () => {
	it('returns everything for an empty query', () => {
		expect(filterBooks([mk({ title: 'A' }), mk({ title: 'B' })], base)).toHaveLength(2);
	});
	it('finds a book by ISBN-10 input, even when only isbn13 is stored', () => {
		const a = mk({ title: 'A', isbn10: '0306406152', isbn13: '9780306406157' });
		const b = mk({ title: 'B', isbn13: '9780306406157', isbn10: null });
		const c = mk({ title: 'C', isbn13: '9781111111111' });
		expect(filterBooks([a, b, c], q({ text: '0-306-40615-2' })).map((x) => x.title)).toEqual([
			'A',
			'B'
		]);
	});
	it('matches case- and diacritic-insensitively', () => {
		const a = mk({ title: 'Bumi Manusia', authors: ['Pramoedyâ Ananta Toer'] });
		expect(filterBooks([a], q({ text: 'pramoedya' }))).toHaveLength(1);
		expect(filterBooks([a], q({ text: 'PRAMOEDYÂ' }))).toHaveLength(1);
		expect(filterBooks([a], q({ text: 'zzz' }))).toHaveLength(0);
	});
	it('matches subtitle and publisher', () => {
		const a = mk({ title: 'X', subtitle: 'Sebuah Novel', publisher: 'Lentera' });
		expect(filterBooks([a], q({ text: 'novel' }))).toHaveLength(1);
		expect(filterBooks([a], q({ text: 'lentera' }))).toHaveLength(1);
	});
	it('requires ALL selected label values', () => {
		const a = mk({ title: 'A', labels: { l1: ['v1', 'v2'] } });
		const b = mk({ title: 'B', labels: { l1: ['v1'] } });
		expect(filterBooks([a, b], q({ labelValueIds: ['v1', 'v2'] })).map((x) => x.title)).toEqual([
			'A'
		]);
		expect(filterBooks([a, b], q({ labelValueIds: ['v1'] }))).toHaveLength(2);
	});
	it('requires ALL selected tags', () => {
		const a = mk({ title: 'A', tags: ['x', 'y'] });
		const b = mk({ title: 'B', tags: ['x'] });
		expect(filterBooks([a, b], q({ tags: ['x', 'y'] })).map((x) => x.title)).toEqual(['A']);
	});
	it('incomplete = no price, or lookup pending/not_found', () => {
		const ok = mk({ title: 'ok' });
		const noPrice = mk({ title: 'noPrice', price: null });
		const pending = mk({ title: 'pending', lookupStatus: 'pending' });
		const nf = mk({ title: 'nf', lookupStatus: 'not_found' });
		const manual = mk({ title: 'manual', lookupStatus: 'manual' });
		const r = filterBooks([ok, noPrice, pending, nf, manual], q({ incomplete: true }));
		expect(r.map((x) => x.title)).toEqual(['noPrice', 'pending', 'nf']);
	});
});

describe('sortBooks', () => {
	it('sorts by title, locale/diacritic aware, without mutating', () => {
		const list = [mk({ title: 'b' }), mk({ title: 'Á' }), mk({ title: 'c' })];
		expect(sortBooks(list, 'title', 'asc').map((x) => x.title)).toEqual(['Á', 'b', 'c']);
		expect(sortBooks(list, 'title', 'desc').map((x) => x.title)).toEqual(['c', 'b', 'Á']);
		expect(list.map((x) => x.title)).toEqual(['b', 'Á', 'c']);
	});
	it('sorts by price with nulls last in both directions', () => {
		const list = [
			mk({ title: 'n', price: null }),
			mk({ title: 'hi', price: 90 }),
			mk({ title: 'lo', price: 10 })
		];
		expect(sortBooks(list, 'price', 'asc').map((x) => x.title)).toEqual(['lo', 'hi', 'n']);
		expect(sortBooks(list, 'price', 'desc').map((x) => x.title)).toEqual(['hi', 'lo', 'n']);
	});
	it('sorts by added date and author', () => {
		const a = mk({ title: 'a', createdAt: 1, authors: ['Zed'] });
		const b = mk({ title: 'b', createdAt: 2, authors: ['Amy'] });
		expect(sortBooks([a, b], 'added', 'desc').map((x) => x.title)).toEqual(['b', 'a']);
		expect(sortBooks([a, b], 'author', 'asc').map((x) => x.title)).toEqual(['b', 'a']);
	});
});

describe('totalsByCurrency', () => {
	it('sums priced books per currency', () => {
		const books = [
			mk({ price: 100000, currency: 'IDR' }),
			mk({ price: 150000, currency: 'IDR' }),
			mk({ price: 12.5, currency: 'USD' }),
			mk({ price: null, currency: 'IDR' }),
			mk({ price: 5, currency: '' })
		];
		// empty currency counts as IDR, matching how cards display it
		expect(totalsByCurrency(books)).toEqual({ IDR: 250005, USD: 12.5 });
	});
});
