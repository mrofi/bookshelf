import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Book } from '#lib/db/schema.js';
import { createBook } from '#lib/db/books.js';
import { createLabel, deleteLabel, updateLabel } from '#lib/db/labels.js';
import { applyBulk, NO_CHANGES } from '#lib/bulk.js';
import { normalizeView, sameView } from '#lib/collections.js';
import {
	filterBooks,
	filterCount,
	NO_FILTERS,
	numberTotals,
	parseNumber,
	type LibraryQuery
} from '#lib/library.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.labels.clear()]);
});

const q = (numbers: LibraryQuery['numbers']): LibraryQuery => ({
	...NO_FILTERS,
	numbers,
	sort: 'added',
	dir: 'asc'
});

describe('number labels', () => {
	it('reads numbers typed either way', () => {
		expect(parseNumber('4.5')).toBe(4.5);
		expect(parseNumber(' 4,5 ')).toBe(4.5);
		expect(parseNumber('-2')).toBe(-2);
		expect(parseNumber('12')).toBe(12);
		expect(parseNumber('')).toBeNull();
		expect(parseNumber('abc')).toBeNull();
		expect(parseNumber('1.000.000')).toBeNull();
	});

	it('filters by a min–max range, leaving out books without a number', async () => {
		const rating = await createLabel('Rating', false, 'number');
		expect(rating.kind).toBe('number');
		await createBook({ title: 'A', numbers: { [rating.id]: 3 } });
		await createBook({ title: 'B', numbers: { [rating.id]: 5 } });
		await createBook({ title: 'C' });
		const books = await db.books.toArray();
		const titles = (r: LibraryQuery['numbers']) =>
			filterBooks(books, q(r))
				.map((b) => b.title)
				.sort();
		expect(titles({ [rating.id]: { min: 4, max: null } })).toEqual(['B']);
		expect(titles({ [rating.id]: { min: null, max: 3 } })).toEqual(['A']);
		expect(titles({ [rating.id]: { min: null, max: null } })).toEqual(['A', 'B', 'C']);
		expect(filterCount(q({ [rating.id]: { min: 1, max: null } }))).toBe(1);
	});

	it('adds up or averages for the summary line, only when the label asks', async () => {
		const pages = await createLabel('Pages read', false, 'number');
		const rating = await createLabel('Rating', false, 'number');
		const b = (n: Record<string, number>) => ({ numbers: n }) as unknown as Book;
		const books = [b({ [pages.id]: 100, [rating.id]: 4 }), b({ [pages.id]: 50 }), b({})];
		expect(numberTotals(books, [pages, rating])).toEqual([]);
		await updateLabel(pages.id, { summary: 'sum' });
		await updateLabel(rating.id, { summary: 'average' });
		const labels = await db.labels.toArray();
		const got = numberTotals(books, labels).map((x) => [x.label.name, x.value, x.count]);
		expect(got).toContainEqual(['Pages read', 150, 2]);
		expect(got).toContainEqual(['Rating', 4, 1]);
	});

	it('sets a number on many books, keeping existing ones when asked', async () => {
		const vol = await createLabel('Volume', false, 'number');
		const a = await createBook({ title: 'A', numbers: { [vol.id]: 1 } });
		const c = await createBook({ title: 'C' });
		await applyBulk([a.id, c.id], { ...NO_CHANGES, numbers: { [vol.id]: 7 }, onlyEmpty: true });
		expect((await db.books.get(a.id))?.numbers?.[vol.id]).toBe(1);
		expect((await db.books.get(c.id))?.numbers?.[vol.id]).toBe(7);
	});

	it('deleting the label removes its numbers from books', async () => {
		const vol = await createLabel('Volume', false, 'number');
		const a = await createBook({ title: 'A', numbers: { [vol.id]: 2 } });
		await deleteLabel(vol.id);
		expect((await db.books.get(a.id))?.numbers).toEqual({});
	});

	it('a collection with a range is told apart from one without', () => {
		const base = { text: '', sort: 'added' as const, dir: 'desc' as const };
		const plain = normalizeView({ ...base, filters: { ...NO_FILTERS } });
		const ranged = normalizeView({
			...base,
			filters: { ...NO_FILTERS, numbers: { x: { min: 2, max: null } } }
		});
		const empty = normalizeView({
			...base,
			filters: { ...NO_FILTERS, numbers: { x: { min: null, max: null } } }
		});
		expect(sameView(plain, ranged)).toBe(false);
		expect(sameView(plain, empty)).toBe(true);
	});
});

describe('clearing in bulk', () => {
	it('empties fields, a label’s values and a number, whatever onlyEmpty says', async () => {
		const vol = await createLabel('Volume', false, 'number');
		const seller = await createLabel('Seller');
		const a = await createBook({
			title: 'A',
			publisher: 'Mizan',
			price: 10000,
			ownerId: 'p1',
			labels: { [seller.id]: ['v1'] },
			numbers: { [vol.id]: 3 }
		});
		const b = await createBook({ title: 'B', ownerId: null });
		const n = await applyBulk([a.id, b.id], {
			...NO_CHANGES,
			onlyEmpty: true,
			clear: ['publisher', 'price', 'ownerIds', `label:${seller.id}`, `number:${vol.id}`]
		});
		expect(n).toBe(1); // B had nothing to clear
		const got = (await db.books.get(a.id))!;
		expect(got).toMatchObject({
			publisher: '',
			price: null,
			ownerIds: [],
			labels: {},
			numbers: {}
		});
		expect(got.title).toBe('A');
	});
});
