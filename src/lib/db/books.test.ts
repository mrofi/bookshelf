import { beforeEach, describe, expect, it } from 'vitest';
import { setSetting } from '#lib/db/settings.js';
import { db, type Book } from '#lib/db/schema.js';
import type { DupBook } from '#lib/duplicates.js';
import {
	allTags,
	createBook,
	deleteTag,
	discardIfBlank,
	findByIsbn13,
	listBooks,
	newBook,
	normalizeTags,
	renameTag,
	restoreBooks,
	softDeleteBook,
	softDeleteBooks,
	tagCounts,
	updateBook
} from '#lib/db/books.js';

const _check: DupBook = {} as Book;
void _check;

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.settings.clear()]);
});

describe('books', () => {
	it('createBook with no args succeeds with defaults', async () => {
		const b = await createBook();
		expect(b.id).toBeTruthy();
		expect(b.title).toBe('');
		expect(b.currency).toBe('IDR');
		expect(b.lookupStatus).toBe('none');
		expect(b.deletedAt).toBeNull();
		expect(await db.books.get(b.id)).toBeTruthy();
	});

	it('computes keys on create and update; stores empty isbn as null', async () => {
		const b = await createBook({ title: 'The Hobbit', authors: ['Tolkien, J', ''], isbn13: '' });
		expect(b.titleKey).toBe('hobbit');
		expect(b.authorKeys).toEqual(['j tolkien']);
		expect(b.isbn13).toBeNull();
		const u = await updateBook(b.id, { title: 'An Other', isbn10: '' });
		expect(u.titleKey).toBe('other');
		expect(u.isbn10).toBeNull();
	});

	it('updateBook bumps updatedAt, keeps createdAt, ignores id/createdAt patch', async () => {
		const b = await createBook({ title: 'A' });
		await new Promise((r) => setTimeout(r, 5));
		const u = await updateBook(b.id, { title: 'B', id: 'evil', createdAt: 1 });
		expect(u.id).toBe(b.id);
		expect(u.createdAt).toBe(b.createdAt);
		expect(u.updatedAt).toBeGreaterThan(b.updatedAt);
		expect(u.title).toBe('B');
	});

	it('updateBook rejects missing book', async () => {
		await expect(updateBook('nope', { title: 'x' })).rejects.toThrow();
	});

	it('findByIsbn13 and listBooks exclude soft-deleted', async () => {
		const a = await createBook({ isbn13: '9780306406157' });
		const b = await createBook({ isbn13: '9780306406157' });
		await softDeleteBook(a.id);
		const found = await findByIsbn13('9780306406157');
		expect(found.map((x) => x.id)).toEqual([b.id]);
		expect((await listBooks()).map((x) => x.id)).toEqual([b.id]);
		const raw = await db.books.get(a.id);
		expect(raw?.deletedAt).not.toBeNull();
		expect(raw?.updatedAt).toBe(raw?.deletedAt);
	});

	it('newBook does not persist', async () => {
		newBook();
		expect(await db.books.count()).toBe(0);
	});

	it('normalizeTags trims, drops empties, dedupes case-insensitively', () => {
		expect(normalizeTags([' Signed', 'signed', '', ' to read '])).toEqual(['Signed', 'to read']);
	});

	it('renameTag updates all books case-insensitively', async () => {
		const a = await createBook({ tags: ['Signed', 'x'] });
		const b = await createBook({ tags: ['signed'] });
		const c = await createBook({ tags: ['other'] });
		await renameTag('signed', 'autographed');
		expect((await db.books.get(a.id))?.tags).toEqual(['autographed', 'x']);
		expect((await db.books.get(b.id))?.tags).toEqual(['autographed']);
		expect((await db.books.get(c.id))?.tags).toEqual(['other']);
	});

	it('renameTag merges into an existing tag without duplicates', async () => {
		const a = await createBook({ tags: ['a', 'b'] });
		await renameTag('a', 'B');
		expect((await db.books.get(a.id))?.tags).toEqual(['B']);
	});

	it('deleteTag removes from all books; allTags lists unique sorted, excluding deleted', async () => {
		const a = await createBook({ tags: ['x', 'y'] });
		const b = await createBook({ tags: ['x', 'z'] });
		await softDeleteBook(b.id);
		expect(await allTags()).toEqual(['x', 'y']);
		await deleteTag('x');
		expect((await db.books.get(a.id))?.tags).toEqual(['y']);
		expect(await allTags()).toEqual(['y']);
	});

	it('tagCounts counts live books per tag, merging case, sorted', async () => {
		await createBook({ tags: ['Signed', 'b'] });
		await createBook({ tags: ['signed'] });
		const gone = await createBook({ tags: ['b', 'z'] });
		await softDeleteBook(gone.id);
		// casing of a merged tag depends on which book is read first
		expect((await tagCounts()).map((x) => ({ ...x, tag: x.tag.toLowerCase() }))).toEqual([
			{ tag: 'b', count: 1 },
			{ tag: 'signed', count: 2 }
		]);
	});

	it('createBook uses defaultCurrency setting unless currency given', async () => {
		await setSetting('defaultCurrency', 'USD');
		expect((await createBook()).currency).toBe('USD');
		expect((await createBook({ currency: 'EUR' })).currency).toBe('EUR');
	});

	it('ignores undefined keys in create and update patches', async () => {
		const b = await createBook({ title: undefined, tags: undefined });
		expect(b.title).toBe('');
		const u = await updateBook(b.id, { title: 'Keep' });
		const u2 = await updateBook(b.id, { title: undefined, note: 'n' });
		expect(u.title).toBe('Keep');
		expect(u2.title).toBe('Keep');
	});

	it('normalizes tags on create and update', async () => {
		const b = await createBook({ tags: [' A', 'a', ''] });
		expect(b.tags).toEqual(['A']);
		expect((await updateBook(b.id, { tags: ['x ', 'X'] })).tags).toEqual(['x']);
	});

	it('renameTag/deleteTag rewrite soft-deleted books too but count only live ones', async () => {
		const live = await createBook({ tags: ['t'] });
		const dead = await createBook({ tags: ['t'] });
		await softDeleteBook(dead.id);
		expect(await renameTag('t', 'u')).toBe(1);
		expect((await db.books.get(dead.id))?.tags).toEqual(['u']);
		expect(await deleteTag('u')).toBe(1);
		expect((await db.books.get(dead.id))?.tags).toEqual([]);
		expect((await db.books.get(live.id))?.tags).toEqual([]);
	});
});

describe('softDeleteBooks / restoreBooks', () => {
	beforeEach(async () => {
		await db.books.clear();
	});

	it('removes several books from the library and can bring them back', async () => {
		const [a, b, c] = await Promise.all(['A', 'B', 'C'].map((title) => createBook({ title })));
		await softDeleteBooks([a.id, b.id]);
		expect((await listBooks()).map((x) => x.title)).toEqual(['C']);
		await restoreBooks([a.id, b.id]);
		expect((await listBooks()).map((x) => x.title).sort()).toEqual(['A', 'B', 'C']);
		void c;
	});
});

describe('discardIfBlank', () => {
	it('removes a book with nothing filled in', async () => {
		const b = await createBook({ lookupStatus: 'manual' });
		expect(await discardIfBlank(b.id)).toBe(true);
		expect(await db.books.get(b.id)).toBeUndefined();
	});
	it('keeps a book with anything in it', async () => {
		for (const partial of [
			{ title: 'A' },
			{ isbn13: '9780000000002' },
			{ tags: ['x'] },
			{ note: 'n' }
		]) {
			const b = await createBook({ lookupStatus: 'manual', ...partial });
			expect(await discardIfBlank(b.id)).toBe(false);
			expect(await db.books.get(b.id)).toBeDefined();
		}
	});
	it('keeps a blank book that has photos', async () => {
		const b = await createBook({ lookupStatus: 'manual' });
		await db.photos.add({
			id: 'p1',
			bookId: b.id,
			kind: 'photo',
			blob: new Blob(['x']),
			thumbBlob: new Blob(['x']),
			createdAt: 1
		} as never);
		expect(await discardIfBlank(b.id)).toBe(false);
		await db.photos.clear();
	});
});
