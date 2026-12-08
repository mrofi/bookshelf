import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Label } from '#lib/db/schema.js';
import { createBook, newBook } from '#lib/db/books.js';
import { createLabel } from '#lib/db/labels.js';
import { applyBulk, bulkPatch, hasChanges, NO_CHANGES, type BulkChanges } from './bulk.js';

const label = (id: string, multiple: boolean): Label => ({
	id,
	name: id,
	multiple,
	order: 0,
	createdAt: 0,
	updatedAt: 0,
	deletedAt: null
});
const labels = [label('seller', false), label('genre', true)];
const c = (p: Partial<BulkChanges>): BulkChanges => ({ ...NO_CHANGES, ...p });

describe('bulkPatch', () => {
	it('sets fields, and with onlyEmpty leaves filled ones alone', () => {
		const filled = newBook({ publisher: 'Old', price: 10, currency: 'USD' });
		const blank = newBook({});
		const ch = c({ fields: { publisher: 'New', price: 5000, currency: 'IDR' } });
		expect(bulkPatch(filled, ch, labels)).toEqual({
			publisher: 'New',
			price: 5000,
			currency: 'IDR'
		});
		expect(bulkPatch(filled, { ...ch, onlyEmpty: true }, labels)).toEqual({});
		expect(bulkPatch(blank, { ...ch, onlyEmpty: true }, labels)).toMatchObject({
			publisher: 'New',
			price: 5000
		});
	});

	it('adds and removes tags without duplicates', () => {
		const b = newBook({ tags: ['Gift', 'old'] });
		expect(bulkPatch(b, c({ addTags: ['gift', 'new'], removeTags: ['OLD'] }), labels)).toEqual({
			tags: ['Gift', 'new']
		});
		expect(bulkPatch(b, c({ addTags: ['gift'] }), labels)).toEqual({});
	});

	it('labels: multi-value adds, single-value replaces, and values can be removed', () => {
		const b = newBook({ labels: { seller: ['s1'], genre: ['g1'] } });
		expect(bulkPatch(b, c({ addLabels: { seller: ['s2'], genre: ['g2'] } }), labels)).toEqual({
			labels: { seller: ['s2'], genre: ['g1', 'g2'] }
		});
		expect(bulkPatch(b, c({ addLabels: { seller: ['s2'] }, onlyEmpty: true }), labels)).toEqual({});
		expect(bulkPatch(b, c({ removeLabelValues: ['g1'] }), labels)).toEqual({
			labels: { seller: ['s1'] }
		});
	});

	it('knows when nothing was asked', () => {
		expect(hasChanges(NO_CHANGES)).toBe(false);
		expect(hasChanges(c({ addLabels: { genre: [] } }))).toBe(false);
		expect(hasChanges(c({ fields: { language: 'id' } }))).toBe(true);
	});
});

describe('applyBulk', () => {
	beforeEach(async () => {
		await Promise.all([db.books.clear(), db.labels.clear()]);
	});

	it('updates the picked books and counts the ones that changed', async () => {
		const genre = await createLabel('Genre', true);
		const a = await createBook({ title: 'A', publisher: '' });
		const b = await createBook({ title: 'B', publisher: 'Kept' });
		const other = await createBook({ title: 'C' });
		const n = await applyBulk(
			[a.id, b.id],
			c({ fields: { publisher: 'P' }, onlyEmpty: true, addLabels: { [genre.id]: ['v'] } })
		);
		expect(n).toBe(2);
		const [ra, rb, rc] = await Promise.all([a, b, other].map((x) => db.books.get(x.id)));
		expect([ra!.publisher, rb!.publisher, rc!.publisher]).toEqual(['P', 'Kept', '']);
		expect(ra!.labels).toEqual({ [genre.id]: ['v'] });
		expect(rc!.labels).toEqual({});
	});
});
