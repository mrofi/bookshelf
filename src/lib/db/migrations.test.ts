import Dexie from 'dexie';
import { describe, expect, it } from 'vitest';
import { BookshelfDB } from './schema.js';

describe('schema v2 upgrade', () => {
	it('converts HTML descriptions saved by v1 into plain text', async () => {
		await Dexie.delete('bookshelf');
		const v1 = new Dexie('bookshelf');
		v1.version(1).stores({
			books: 'id, isbn13, updatedAt, deletedAt, *tags, titleKey',
			photos: 'id, bookId',
			labels: 'id, order',
			labelValues: 'id, labelId',
			settings: 'key'
		});
		await v1.table('books').bulkPut([
			{ id: 'a', description: '<p>&quot;Cinta!&quot;</p><p>Dua.</p>', updatedAt: 1, tags: [] },
			{ id: 'b', description: 'Plain 3 < 4', updatedAt: 1, tags: [] }
		]);
		v1.close();

		const db = new BookshelfDB();
		const a = await db.books.get('a');
		const b = await db.books.get('b');
		expect(a?.description).toBe('"Cinta!"\n\nDua.');
		expect(a?.updatedAt).toBeGreaterThan(1);
		expect(b).toMatchObject({ description: 'Plain 3 < 4', updatedAt: 1 });
		db.close();
	});
});

describe('schema v3 upgrade', () => {
	it('gives existing books empty work details, to be fetched later', async () => {
		await Dexie.delete('bookshelf');
		const v1 = new Dexie('bookshelf');
		v1.version(1).stores({
			books: 'id, isbn13, updatedAt, deletedAt, *tags, titleKey',
			photos: 'id, bookId',
			labels: 'id, order',
			labelValues: 'id, labelId',
			settings: 'key'
		});
		await v1.table('books').put({ id: 'a', description: '', updatedAt: 1, tags: [] });
		v1.close();

		const db = new BookshelfDB();
		expect(await db.books.get('a')).toMatchObject({
			workKey: null,
			originalTitle: '',
			subjects: [],
			workCheckedAt: null,
			updatedAt: 1
		});
		db.close();
	});
});
