import { beforeEach, describe, expect, it } from 'vitest';
import { db, type Book } from '#lib/db/schema.js';
import type { DupBook } from '#lib/duplicates.js';
import {
	allTags,
	createBook,
	deleteTag,
	findByIsbn13,
	listBooks,
	newBook,
	normalizeTags,
	renameTag,
	softDeleteBook,
	updateBook
} from '#lib/db/books.js';

const _check: DupBook = {} as Book;
void _check;

beforeEach(async () => {
	await db.books.clear();
});

describe('books', () => {
	it('createBook with no args succeeds with defaults', async () => {
		const b = await createBook();
		expect(b.id).toBeTruthy();
		expect(b.title).toBe('');
		expect(b.currency).toBe('');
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
});
