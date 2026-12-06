import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/db/schema.js';
import { createBook, softDeleteBook, updateBook } from '#lib/db/books.js';
import { cacheCover } from './cover.js';
import { createLookupQueue, startLookupQueue } from './queue.js';
import type { LookupResult } from './merge.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.photos.clear()]);
});
afterEach(() => vi.restoreAllMocks());

const found = (title = 'API Title'): LookupResult => ({
	status: 'found',
	meta: { title, authors: ['Au'], coverUrl: 'https://x/c.jpg' }
});

function mk(isbn = '9780140328721') {
	return createBook({ isbn13: isbn, lookupStatus: 'pending' });
}

describe('lookup queue', () => {
	it('never exceeds 2 concurrent lookups across 5 books', async () => {
		const books = await Promise.all([1, 2, 3, 4, 5].map((i) => mk(`978000000000${i}`)));
		let cur = 0;
		let max = 0;
		const q = createLookupQueue({
			lookup: async () => {
				cur++;
				max = Math.max(max, cur);
				await new Promise((r) => setTimeout(r, 5));
				cur--;
				return found();
			},
			cacheCover: async () => null
		});
		books.forEach((b) => q.enqueueLookup(b.id));
		await q.idle();
		expect(max).toBe(2);
		const all = await db.books.toArray();
		expect(all.every((b) => b.lookupStatus === 'found' && b.title === 'API Title')).toBe(true);
	});

	it('ignores duplicate enqueues', async () => {
		const b = await mk();
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup, cacheCover: async () => null });
		q.enqueueLookup(b.id);
		q.enqueueLookup(b.id);
		await q.idle();
		expect(lookup).toHaveBeenCalledTimes(1);
	});

	it('user edits made during the fetch win', async () => {
		const b = await mk();
		const q = createLookupQueue({
			lookup: async () => {
				await updateBook(b.id, { title: 'Mine' });
				return found();
			},
			cacheCover: async () => null
		});
		q.enqueueLookup(b.id);
		await q.idle();
		const after = await db.books.get(b.id);
		expect(after?.title).toBe('Mine');
		expect(after?.authors).toEqual(['Au']);
		expect(after?.lookupStatus).toBe('found');
	});

	it('skips books deleted during the fetch', async () => {
		const b = await mk();
		const q = createLookupQueue({
			lookup: async () => {
				await softDeleteBook(b.id);
				return found();
			},
			cacheCover: async () => null
		});
		q.enqueueLookup(b.id);
		await q.idle();
		const after = await db.books.get(b.id);
		expect(after?.title).toBe('');
		expect(after?.lookupStatus).toBe('pending');
	});

	it('does not touch found/manual books', async () => {
		const b = await createBook({ isbn13: '9780140328721', lookupStatus: 'manual' });
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup });
		q.enqueueLookup(b.id);
		await q.idle();
		expect(lookup).not.toHaveBeenCalled();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('manual');
	});

	it('sets not_found', async () => {
		const b = await mk();
		const q = createLookupQueue({ lookup: async () => ({ status: 'not_found' }) });
		q.enqueueLookup(b.id);
		await q.idle();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('not_found');
	});

	it('retries with 2s/8s/30s backoff then leaves pending', async () => {
		const b = await mk();
		const sleep = vi.fn(async (_ms: number) => {});
		const lookup = vi.fn(async (): Promise<LookupResult> => ({ status: 'network_error' }));
		const q = createLookupQueue({ lookup, sleep });
		q.enqueueLookup(b.id);
		await q.idle();
		expect(lookup).toHaveBeenCalledTimes(4);
		expect(sleep.mock.calls.map((c) => c[0])).toEqual([2000, 8000, 30000]);
		expect((await db.books.get(b.id))?.lookupStatus).toBe('pending');
	});

	it('recovers when a retry succeeds', async () => {
		const b = await mk();
		const lookup = vi
			.fn<() => Promise<LookupResult>>()
			.mockResolvedValueOnce({ status: 'network_error' })
			.mockResolvedValueOnce(found());
		const q = createLookupQueue({ lookup, sleep: async () => {}, cacheCover: async () => null });
		q.enqueueLookup(b.id);
		await q.idle();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('found');
	});

	it('caches the cover after a found result', async () => {
		const b = await mk();
		const cc = vi.fn(async () => 'pid');
		const q = createLookupQueue({ lookup: async () => found(), cacheCover: cc });
		q.enqueueLookup(b.id);
		await q.idle();
		expect(cc).toHaveBeenCalledWith(b.id, 'https://x/c.jpg');
	});

	it('retryPending enqueues only pending books', async () => {
		const p = await mk();
		await createBook({ isbn13: '9781111111111', lookupStatus: 'found' });
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup, cacheCover: async () => null });
		await q.retryPending();
		await q.idle();
		expect(lookup).toHaveBeenCalledTimes(1);
		expect((await db.books.get(p.id))?.lookupStatus).toBe('found');
	});
});

describe('startLookupQueue', () => {
	it('is idempotent about online listeners', () => {
		const spy = vi.spyOn(window, 'addEventListener');
		startLookupQueue();
		startLookupQueue();
		expect(spy.mock.calls.filter((c) => c[0] === 'online')).toHaveLength(1);
	});
});

describe('cacheCover', () => {
	it('stores a cover photo and links it', async () => {
		const b = await mk();
		const f = (async () => ({
			ok: true,
			blob: async () => new Blob(['img'], { type: 'image/jpeg' })
		})) as unknown as typeof fetch;
		const id = await cacheCover(b.id, 'https://x/c.jpg', f);
		expect(id).toBeTruthy();
		const photo = await db.photos.get(id!);
		expect(photo?.kind).toBe('cover');
		expect((await db.books.get(b.id))?.coverBlobId).toBe(id);
	});
	it('returns null on 404 and on throw without side effects', async () => {
		const b = await mk();
		expect(await cacheCover(b.id, 'u', (async () => new Response('', { status: 404 })) as typeof fetch)).toBeNull();
		expect(
			await cacheCover(b.id, 'u', (async () => {
				throw new TypeError('x');
			}) as typeof fetch)
		).toBeNull();
		expect(await db.photos.count()).toBe(0);
	});
});
