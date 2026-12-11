import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/db/schema.js';
import { createBook, softDeleteBook, updateBook } from '#lib/db/books.js';
import { cacheCover } from './cover.js';
import { THUMB_MAX } from '#lib/db/photos.js';
import { createLookupQueue, startLookupQueue } from './queue.js';
import type { LookupResult } from './merge.js';
import type { WorkInfo } from './providers.js';

// Never reach the network: the queue fetches work details after every lookup.
vi.mock('./providers.js', async (orig) => ({
	...(await orig<typeof import('./providers.js')>()),
	fetchOpenLibraryWork: vi.fn(async () => null)
}));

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
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it('is idempotent about online listeners', () => {
		const spy = vi.spyOn(window, 'addEventListener');
		startLookupQueue();
		startLookupQueue();
		expect(spy.mock.calls.filter((c) => c[0] === 'online')).toHaveLength(1);
	});

	it('registers visibility and interval triggers only once', () => {
		const docSpy = vi.spyOn(document, 'addEventListener');
		const intSpy = vi.spyOn(globalThis, 'setInterval');
		const q = createLookupQueue({ lookup: async () => found(), cacheCover: async () => null });
		const stop = q.startLookupQueue();
		q.startLookupQueue();
		expect(docSpy.mock.calls.filter((c) => c[0] === 'visibilitychange')).toHaveLength(1);
		expect(intSpy.mock.calls.filter((c) => c[1] === 180_000)).toHaveLength(1);
		stop();
	});

	it('retries pending books when the page becomes visible again', async () => {
		const lookup = vi.fn(async (): Promise<LookupResult> => ({ status: 'network_error' }));
		const q = createLookupQueue({
			lookup,
			sleep: async () => {},
			backoffMs: [],
			cacheCover: async () => null
		});
		const b = await mk();
		const stop = q.startLookupQueue();
		await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
		await q.idle();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('pending');

		lookup.mockResolvedValue(found());
		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
		document.dispatchEvent(new Event('visibilitychange'));
		await new Promise((r) => setTimeout(r, 20));
		expect(lookup).toHaveBeenCalledTimes(1); // hidden: nothing

		vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
		document.dispatchEvent(new Event('visibilitychange'));
		await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
		await q.idle();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('found');
		stop();
	});

	it('retries pending books on an interval and stops when asked', async () => {
		vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
		const lookup = vi.fn(async (): Promise<LookupResult> => ({ status: 'network_error' }));
		const q = createLookupQueue({
			lookup,
			sleep: async () => {},
			backoffMs: [],
			cacheCover: async () => null
		});
		await mk();
		const stop = q.startLookupQueue();
		await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
		await q.idle();
		vi.advanceTimersByTime(180_000);
		await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(2));
		await q.idle();
		stop();
		vi.advanceTimersByTime(180_000 * 3);
		await new Promise((r) => setTimeout(r, 20));
		expect(lookup).toHaveBeenCalledTimes(2);
	});
});

describe('retryPending', () => {
	it('is a no-op when nothing is pending or missing a cover', async () => {
		await createBook({ isbn13: '9781111111111', lookupStatus: 'found' });
		const lookup = vi.fn(async () => found());
		const cc = vi.fn(async () => null);
		const q = createLookupQueue({ lookup, cacheCover: cc });
		await q.retryPending();
		await q.idle();
		expect(lookup).not.toHaveBeenCalled();
		expect(cc).not.toHaveBeenCalled();
	});

	it('does not start a second lookup for a book still in flight', async () => {
		const b = await mk();
		let release!: () => void;
		const lookup = vi.fn(() => new Promise<LookupResult>((r) => (release = () => r(found()))));
		const q = createLookupQueue({ lookup, cacheCover: async () => null });
		await q.retryPending();
		await q.retryPending();
		await vi.waitFor(() => expect(lookup).toHaveBeenCalledTimes(1));
		release();
		await q.idle();
		expect(lookup).toHaveBeenCalledTimes(1);
		expect((await db.books.get(b.id))?.lookupStatus).toBe('found');
	});

	it('retries cover caching for books with a coverUrl but no cached cover', async () => {
		const need = await createBook({
			isbn13: '9781111111111',
			lookupStatus: 'found',
			coverUrl: 'https://x/a.jpg'
		});
		await createBook({
			isbn13: '9782222222222',
			lookupStatus: 'found',
			coverUrl: 'https://x/b.jpg',
			coverBlobId: 'p'
		});
		// A cover chosen by hand for a book no catalogue knows: kept for offline use too.
		const manual = await createBook({
			isbn13: '9783333333333',
			lookupStatus: 'manual',
			coverUrl: 'https://x/c.jpg'
		});
		const gone = await createBook({
			isbn13: '9784444444444',
			lookupStatus: 'found',
			coverUrl: 'https://x/d.jpg'
		});
		await softDeleteBook(gone.id);
		await createBook({ isbn13: '9785555555555', lookupStatus: 'found' });
		const cc = vi.fn(async () => null);
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup, cacheCover: cc });
		await q.retryPending();
		await q.idle();
		expect(lookup).not.toHaveBeenCalled();
		expect(cc.mock.calls).toEqual(
			expect.arrayContaining([
				[need.id, 'https://x/a.jpg'],
				[manual.id, 'https://x/c.jpg']
			])
		);
		expect(cc.mock.calls).toHaveLength(2);
	});

	it('caches at most 20 covers per run, preferring the least-tried', async () => {
		const ids: string[] = [];
		for (let i = 0; i < 25; i++) {
			const b = await createBook({
				isbn13: `97800000${String(i).padStart(5, '0')}`,
				lookupStatus: 'found',
				coverUrl: `https://x/${i}.jpg`
			});
			ids.push(b.id);
		}
		const cc = vi.fn(async (_id: string, _url: string) => null);
		const q = createLookupQueue({ lookup: async () => found(), cacheCover: cc });
		await q.retryPending();
		await q.idle();
		expect(cc).toHaveBeenCalledTimes(20);
		const first = new Set(cc.mock.calls.map((c) => c[0]));
		cc.mockClear();
		await q.retryPending();
		await q.idle();
		expect(cc).toHaveBeenCalledTimes(20);
		const second = cc.mock.calls.map((c) => c[0]);
		// The 5 skipped last time come first this time.
		const skipped = ids.filter((id) => !first.has(id));
		expect(skipped.every((id) => second.includes(id))).toBe(true);
	});

	it('does not queue a second cover download while the lookup is still caching one', async () => {
		const b = await mk();
		let release!: () => void;
		let entered!: () => void;
		const inCache = new Promise<void>((r) => (entered = r));
		const cc = vi.fn(async () => {
			entered();
			await new Promise<void>((r) => (release = r));
			return null;
		});
		const q = createLookupQueue({ lookup: async () => found(), cacheCover: cc });
		q.enqueueLookup(b.id);
		await inCache;
		await q.retryPending();
		release();
		await q.idle();
		expect(cc).toHaveBeenCalledTimes(1);
	});

	it('skips cover retries while offline', async () => {
		await createBook({
			isbn13: '9781111111111',
			lookupStatus: 'found',
			coverUrl: 'https://x/a.jpg'
		});
		vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false);
		const cc = vi.fn(async () => null);
		const q = createLookupQueue({ lookup: async () => found(), cacheCover: cc });
		await q.retryPending();
		await q.idle();
		expect(cc).not.toHaveBeenCalled();
	});
});

describe('cacheCover', () => {
	const okFetch = (async () => ({
		ok: true,
		blob: async () => new Blob(['img'], { type: 'image/jpeg' })
	})) as unknown as typeof fetch;

	it('stores a cover photo with a resized thumbnail and links it', async () => {
		const b = await mk();
		const thumb = new Blob(['small'], { type: 'image/jpeg' });
		const resize = vi.fn(async (_b: Blob, _max: number) => thumb);
		const id = await cacheCover(b.id, 'https://x/c.jpg', okFetch, resize);
		expect(id).toBeTruthy();
		const photo = await db.photos.get(id!);
		expect(photo?.kind).toBe('cover');
		expect(resize).toHaveBeenCalledWith(expect.any(Blob), THUMB_MAX);
		expect(await photo!.thumbBlob.text()).toBe('small');
		expect(await photo!.blob.text()).toBe('img');
		expect((await db.books.get(b.id))?.coverBlobId).toBe(id);
	});

	it('falls back to the original image when it cannot be decoded', async () => {
		const b = await mk();
		const resize = vi.fn(async () => {
			throw new Error('decode failed');
		});
		const id = await cacheCover(b.id, 'https://x/c.jpg', okFetch, resize);
		const photo = await db.photos.get(id!);
		expect(await photo!.thumbBlob.text()).toBe('img');
	});

	it('passes a timeout signal to fetch', async () => {
		const b = await mk();
		const f = vi.fn(
			async (_u: RequestInfo | URL, _init?: RequestInit) => new Response('', { status: 404 })
		);
		await cacheCover(b.id, 'https://x/c.jpg', f as unknown as typeof fetch);
		expect(f.mock.calls[0]![1]?.signal).toBeInstanceOf(AbortSignal);
	});
	it('discards a 1x1 GIF placeholder and forgets its URL', async () => {
		const b = await mk();
		await db.books.update(b.id, { coverUrl: 'https://amazon/x.jpg' });
		const gif = (async () => ({
			ok: true,
			blob: async () => new Blob([new Uint8Array(43)], { type: 'image/gif' })
		})) as unknown as typeof fetch;
		expect(await cacheCover(b.id, 'https://amazon/x.jpg', gif)).toBeNull();
		expect(await db.photos.count()).toBe(0);
		expect((await db.books.get(b.id))?.coverUrl).toBeNull();
	});

	it('returns null on 404 and on throw without side effects', async () => {
		const b = await mk();
		expect(
			await cacheCover(b.id, 'u', (async () => new Response('', { status: 404 })) as typeof fetch)
		).toBeNull();
		expect(
			await cacheCover(b.id, 'u', (async () => {
				throw new TypeError('x');
			}) as typeof fetch)
		).toBeNull();
		expect(await db.photos.count()).toBe(0);
	});
});

describe('retryLookup', () => {
	it('puts a not-found book back to pending and looks it up', async () => {
		const b = await mk();
		await db.books.update(b.id, { lookupStatus: 'not_found' });
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup, cacheCover: async () => null });
		await q.retryLookup(b.id);
		await q.idle();
		expect(lookup).toHaveBeenCalledTimes(1);
		expect((await db.books.get(b.id))?.lookupStatus).toBe('found');
	});

	it('leaves found and manual books alone', async () => {
		const b = await mk();
		await db.books.update(b.id, { lookupStatus: 'manual' });
		const lookup = vi.fn(async () => found());
		const q = createLookupQueue({ lookup, cacheCover: async () => null });
		await q.retryLookup(b.id);
		await q.idle();
		expect(lookup).not.toHaveBeenCalled();
		expect((await db.books.get(b.id))?.lookupStatus).toBe('manual');
	});
});

describe('work details', () => {
	const work: WorkInfo = { workKey: 'OL1W', originalTitle: 'Orig', subjects: ['Habit'] };

	it('are fetched after a lookup finishes', async () => {
		const b = await mk();
		const fetchWork = vi.fn(async () => work);
		const q = createLookupQueue({
			lookup: async () => found(),
			cacheCover: async () => null,
			fetchWork
		});
		q.enqueueLookup(b.id);
		await q.idle();
		const after = await db.books.get(b.id);
		expect(fetchWork).toHaveBeenCalledWith('9780140328721');
		expect(after).toMatchObject({ workKey: 'OL1W', originalTitle: 'Orig', subjects: ['Habit'] });
		expect(after?.workCheckedAt).toBeGreaterThan(0);
	});

	it('are filled in for older books by retryPending, once', async () => {
		const b = await createBook({ isbn13: '9780140328721', lookupStatus: 'manual' });
		await createBook({ title: 'no isbn', lookupStatus: 'manual' });
		const fetchWork = vi.fn(async () => null);
		const q = createLookupQueue({ cacheCover: async () => null, fetchWork });
		await q.retryPending();
		await q.idle();
		expect(fetchWork).toHaveBeenCalledTimes(1);
		expect((await db.books.get(b.id))?.workCheckedAt).toBeGreaterThan(0);
		await q.retryPending();
		await q.idle();
		expect(fetchWork).toHaveBeenCalledTimes(1);
	});

	it('stay unchecked when offline, and are refetched after an ISBN change', async () => {
		const b = await createBook({ isbn13: '9780140328721', lookupStatus: 'manual' });
		const fetchWork = vi.fn(async () => {
			throw new Error('offline');
		});
		const q = createLookupQueue({ cacheCover: async () => null, fetchWork });
		await q.retryPending();
		await q.idle();
		expect((await db.books.get(b.id))?.workCheckedAt).toBeNull();

		await updateBook(b.id, { workKey: 'OL1W', subjects: ['x'], workCheckedAt: 5 });
		await updateBook(b.id, { isbn13: '9780306406157' });
		expect(await db.books.get(b.id)).toMatchObject({
			workKey: null,
			subjects: [],
			workCheckedAt: null
		});
	});
});

describe('fetchCoverImage', () => {
	it('reads a cover through the server when its site blocks other sites', async () => {
		const { fetchCoverImage } = await import('./cover.js');
		const calls: string[] = [];
		const f = vi.fn(async (input: RequestInfo | URL) => {
			const u = String(input);
			calls.push(u);
			if (u.startsWith('https://books.google.com')) throw new TypeError('Failed to fetch');
			return new Response(new Uint8Array([0xff, 0xd8, 0xff]));
		});
		const res = await fetchCoverImage('https://books.google.com/books/content?id=a&img=1', f);
		expect(res?.ok).toBe(true);
		expect(calls[1]).toBe(
			`/api/cover?url=${encodeURIComponent('https://books.google.com/books/content?id=a&img=1')}`
		);
	});

	it('doesn’t ask the server when the site says there is no image', async () => {
		const { fetchCoverImage } = await import('./cover.js');
		const f = vi.fn(async () => new Response('', { status: 404 }));
		expect(await fetchCoverImage('https://x.example/a.jpg', f)).toBeNull();
		expect(f).toHaveBeenCalledTimes(1);
	});

	it('knows Google’s “image not available”', async () => {
		const { isGooglePlaceholder } = await import('./cover.js');
		// PNG signature, IHDR for 128×170, colour type 0 (grayscale).
		const head = [
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0,
			128, 0, 0, 0, 170, 8
		];
		const gray = new Blob([new Uint8Array([...head, 0, 0, 0, 0])], { type: 'image/png' });
		const colour = new Blob([new Uint8Array([...head, 2, 0, 0, 0])], { type: 'image/png' });
		expect(await isGooglePlaceholder(gray)).toBe(true);
		expect(await isGooglePlaceholder(colour)).toBe(false);
		expect(await isGooglePlaceholder(new Blob([new Uint8Array(5000)]))).toBe(false);
	});
});
