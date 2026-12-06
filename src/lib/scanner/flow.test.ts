import { describe, expect, it, vi } from 'vitest';
import { newBook } from '#lib/db/books.js';
import type { Book } from '#lib/db/schema.js';
import { createScanFlow } from './flow.js';

const ISBN = '9780140328721';

function setup(existing: Book[] = []) {
	let t = 0;
	const createBook = vi.fn(async (p: Partial<Book> = {}) => newBook(p));
	const enqueueLookup = vi.fn();
	const findByIsbn13 = vi.fn(async () => existing);
	const flow = createScanFlow({ now: () => t, findByIsbn13, createBook, enqueueLookup });
	return {
		flow,
		createBook,
		enqueueLookup,
		findByIsbn13,
		at: (ms: number) => {
			t = ms;
		}
	};
}

describe('scan flow', () => {
	it('creates a pending book and enqueues its lookup', async () => {
		const s = setup();
		const r = await s.flow.handle(ISBN);
		expect(r.kind).toBe('created');
		if (r.kind !== 'created') return;
		expect(r.book.isbn13).toBe(ISBN);
		expect(r.book.isbn10).toBe('0140328726');
		expect(r.book.lookupStatus).toBe('pending');
		expect(s.createBook).toHaveBeenCalledWith({
			isbn13: ISBN,
			isbn10: '0140328726',
			lookupStatus: 'pending'
		});
		expect(s.enqueueLookup).toHaveBeenCalledWith(r.book.id);
	});

	it('debounces same code', async () => {
		const s = setup();
		s.at(0);
		expect((await s.flow.handle(ISBN)).kind).toBe('created');
		s.at(1000);
		expect((await s.flow.handle(ISBN)).kind).toBe('ignored');
		expect(s.createBook).toHaveBeenCalledTimes(1);
		s.at(4000);
		expect((await s.flow.handle(ISBN)).kind).toBe('created');
		expect(s.createBook).toHaveBeenCalledTimes(2);
	});

	it('rejects non-isbn', async () => {
		const s = setup();
		expect((await s.flow.handle('8992761111113')).kind).toBe('invalid');
		expect((await s.flow.handle('garbage')).kind).toBe('invalid');
		expect(s.createBook).not.toHaveBeenCalled();
	});

	it('returns existing books as duplicate without creating', async () => {
		const existing = newBook({ isbn13: ISBN });
		const s = setup([existing]);
		const r = await s.flow.handle(ISBN);
		expect(r).toEqual({ kind: 'duplicate', isbn13: ISBN, existing: [existing] });
		expect(s.createBook).not.toHaveBeenCalled();
		expect(s.enqueueLookup).not.toHaveBeenCalled();
	});

	it('allowDuplicate creates despite existing copies, even inside the debounce window', async () => {
		const s = setup([newBook({ isbn13: ISBN })]);
		s.at(0);
		await s.flow.handle(ISBN); // duplicate prompt shown
		s.at(500);
		const r = await s.flow.handle(ISBN, { allowDuplicate: true });
		expect(r.kind).toBe('created');
		expect(s.enqueueLookup).toHaveBeenCalledTimes(1);
	});

	it('does not debounce invalid codes against a later valid one', async () => {
		const s = setup();
		await s.flow.handle('8992761111113');
		expect((await s.flow.handle(ISBN)).kind).toBe('created');
	});

	it('accepts an ISBN-10 typed with hyphens and stores the 13', async () => {
		const s = setup();
		const r = await s.flow.handle('0-14-032872-6');
		expect(r.kind).toBe('created');
		if (r.kind === 'created') expect(r.book.isbn13).toBe(ISBN);
	});

	it('sliding window: a code held in frame is created once and never re-handled', async () => {
		const s = setup();
		const kinds: string[] = [];
		for (const t of [0, 2000, 4000, 6000]) {
			s.at(t);
			kinds.push((await s.flow.handle(ISBN)).kind);
		}
		expect(kinds).toEqual(['created', 'ignored', 'ignored', 'ignored']);
		expect(s.createBook).toHaveBeenCalledTimes(1);
	});

	it('is handled again after a gap longer than the window', async () => {
		const s = setup();
		s.at(0);
		await s.flow.handle(ISBN);
		s.at(3500);
		expect((await s.flow.handle(ISBN)).kind).toBe('created');
	});

	it('still returns created when enqueueLookup throws', async () => {
		const s = setup();
		s.enqueueLookup.mockImplementation(() => {
			throw new Error('boom');
		});
		expect((await s.flow.handle(ISBN)).kind).toBe('created');
	});

	it('concurrent handles of one code create one record', async () => {
		const s = setup();
		const [a, b] = await Promise.all([s.flow.handle(ISBN), s.flow.handle(ISBN)]);
		expect([a.kind, b.kind].sort()).toEqual(['created', 'ignored']);
		expect(s.createBook).toHaveBeenCalledTimes(1);
	});

	it('hyphenated ISBN-13, plain ISBN-13 and ISBN-10 share one debounce key', async () => {
		const s = setup();
		const kinds: string[] = [];
		for (const raw of ['978-0-306-40615-7', '9780306406157', '0306406152']) {
			kinds.push((await s.flow.handle(raw)).kind);
		}
		expect(kinds).toEqual(['created', 'ignored', 'ignored']);
	});
});
