import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/db/schema.js';
import { createBook } from '#lib/db/books.js';
import {
	countBooksWithValue,
	createLabel,
	createLabelValue,
	deleteLabel,
	deleteLabelValue,
	renameLabelValue,
	seedLabelsIfEmpty,
	updateLabel
} from '#lib/db/labels.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.labels.clear(), db.labelValues.clear()]);
});

describe('labels', () => {
	it('seedLabelsIfEmpty twice creates exactly 2 labels', async () => {
		await seedLabelsIfEmpty({ seller: 'Seller', category: 'Category' });
		await seedLabelsIfEmpty({ seller: 'Seller', category: 'Category' });
		const all = await db.labels.toArray();
		expect(all.map((l) => l.name).sort()).toEqual(['Category', 'Seller']);
	});

	it('createLabel assigns increasing order; updateLabel bumps updatedAt', async () => {
		const a = await createLabel('A');
		const b = await createLabel('B', true);
		expect(b.order).toBeGreaterThan(a.order);
		expect(b.multiple).toBe(true);
		await new Promise((r) => setTimeout(r, 5));
		await updateLabel(a.id, { name: 'A2', id: 'evil' } as never);
		const got = await db.labels.get(a.id);
		expect(got?.name).toBe('A2');
		expect(got!.updatedAt).toBeGreaterThan(a.updatedAt);
	});

	it('deleteLabelValue returns affected count and strips from books', async () => {
		const l = await createLabel('Seller', true);
		const v = await createLabelValue(l.id, 'Gramedia');
		const w = await createLabelValue(l.id, 'Periplus');
		const b1 = await createBook({ labels: { [l.id]: [v.id, w.id] } });
		const b2 = await createBook({ labels: { [l.id]: [v.id] } });
		const b3 = await createBook({ labels: { [l.id]: [w.id] } });
		expect(await countBooksWithValue(v.id)).toBe(2);
		expect(await deleteLabelValue(v.id)).toBe(2);
		expect((await db.books.get(b1.id))?.labels[l.id]).toEqual([w.id]);
		expect((await db.books.get(b2.id))?.labels[l.id]).not.toContain(v.id);
		expect((await db.books.get(b3.id))?.labels[l.id]).toEqual([w.id]);
		expect((await db.labelValues.get(v.id))?.deletedAt).not.toBeNull();
		expect(await countBooksWithValue(v.id)).toBe(0);
	});

	it('renameLabelValue renames', async () => {
		const l = await createLabel('S');
		const v = await createLabelValue(l.id, 'x');
		await renameLabelValue(v.id, 'y');
		expect((await db.labelValues.get(v.id))?.name).toBe('y');
	});

	it('deleteLabel soft-deletes label and values and strips from books', async () => {
		const l = await createLabel('S');
		const v = await createLabelValue(l.id, 'x');
		const b = await createBook({ labels: { [l.id]: [v.id] } });
		await deleteLabel(l.id);
		expect((await db.labels.get(l.id))?.deletedAt).not.toBeNull();
		expect((await db.labelValues.get(v.id))?.deletedAt).not.toBeNull();
		expect((await db.books.get(b.id))?.labels[l.id]).toBeUndefined();
	});
});
