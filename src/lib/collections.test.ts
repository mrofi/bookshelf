import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/db/schema.js';
import { NO_FILTERS } from '#lib/library.js';
import {
	createCollection,
	deleteCollection,
	listCollections,
	normalizeView,
	renameCollection,
	restoreCollection,
	sameView,
	updateCollection,
	type LibraryView
} from './collections.js';

const view = (p: Partial<LibraryView['filters']> = {}, extra: Partial<LibraryView> = {}) =>
	({
		text: '',
		sort: 'added',
		dir: 'desc',
		filters: { ...NO_FILTERS, ...p },
		...extra
	}) as LibraryView;

beforeEach(async () => {
	await db.settings.clear();
});

describe('collections', () => {
	it('creates, renames, updates and lists in order', async () => {
		const a = await createCollection(' Anak ', view({ tags: ['anak'] }));
		const b = await createCollection('Belum dibaca', view({ reading: ['none'] }));
		await renameCollection(a.id, 'Buku anak');
		await updateCollection(
			b.id,
			view({ reading: ['none', 'reading'] }, { sort: 'title', dir: 'asc' })
		);
		const list = await listCollections();
		expect(list.map((c) => c.name)).toEqual(['Buku anak', 'Belum dibaca']);
		expect(list[1]).toMatchObject({ sort: 'title', dir: 'asc' });
		expect(list[1]!.filters.reading).toEqual(['none', 'reading']);
	});
	it('deletes and restores in place', async () => {
		const a = await createCollection('A', view());
		await createCollection('B', view());
		const removed = await deleteCollection(a.id);
		expect((await listCollections()).map((c) => c.name)).toEqual(['B']);
		await restoreCollection(removed!.c, removed!.at);
		expect((await listCollections()).map((c) => c.name)).toEqual(['A', 'B']);
	});
	it('fills filters added after a collection was saved', async () => {
		await db.settings.put({
			key: 'collections',
			value: [
				{
					id: 'x',
					name: 'Old',
					createdAt: 1,
					text: '',
					sort: 'added',
					dir: 'desc',
					filters: { tags: ['a'] }
				}
			]
		});
		const [c] = await listCollections();
		expect(c!.filters).toEqual({ ...NO_FILTERS, tags: ['a'] });
	});
});

describe('sameView', () => {
	it('ignores key order and surrounding spaces in the search', () => {
		const a = view({ tags: ['x'] }, { text: 'emha ' });
		const b = normalizeView({ ...a, text: 'emha', filters: { ...a.filters } });
		expect(sameView(a, b)).toBe(true);
		expect(sameView(a, view({ tags: ['y'] }, { text: 'emha' }))).toBe(false);
		expect(sameView(a, { ...a, sort: 'title' })).toBe(false);
	});
});
