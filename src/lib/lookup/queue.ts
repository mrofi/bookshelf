import { db, type Book } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { cacheCover } from './cover.js';
import { getGoogleBooksApiKey } from '#lib/db/settings.js';
import { applyMeta, lookupIsbn, type LookupResult } from './merge.js';
import { fetchOpenLibraryWork, type WorkInfo } from './providers.js';
import { diag } from '#lib/diagnostics.js';
import { currentTransactionInfo } from '#lib/db/raw-read.js';

export interface QueueDeps {
	lookup: (isbn13: string) => Promise<LookupResult>;
	cacheCover: (bookId: string, url: string) => Promise<string | null>;
	/** Null when the ISBN is unknown; throws when the source can't be reached. */
	fetchWork: (isbn13: string) => Promise<WorkInfo | null>;
	sleep: (ms: number) => Promise<void>;
	concurrency: number;
	backoffMs: number[];
	/** How often startLookupQueue re-runs retryPending (ms). */
	retryIntervalMs: number;
	/** Max cover re-downloads queued per retryPending run. */
	coverRetryLimit: number;
	/** Max work-detail fetches queued per retryPending run (fills older books gradually). */
	workRetryLimit: number;
}

type Job = { kind: 'lookup' | 'cover' | 'work'; id: string };
const jobKey = (j: Job) => `${j.kind}:${j.id}`;

const defaultDeps: QueueDeps = {
	lookup: async (isbn) => lookupIsbn(isbn, fetch, await getGoogleBooksApiKey()),
	cacheCover: (id, url) => cacheCover(id, url),
	fetchWork: (isbn) => fetchOpenLibraryWork(isbn),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	concurrency: 2,
	backoffMs: [2000, 8000, 30000],
	retryIntervalMs: 3 * 60 * 1000,
	coverRetryLimit: 20,
	workRetryLimit: 20
};

export function createLookupQueue(overrides: Partial<QueueDeps> = {}) {
	const deps: QueueDeps = { ...defaultDeps, ...overrides };
	const waiting: Job[] = [];
	const known = new Set<string>(); // job keys queued or in flight
	const coverAttempts = new Map<string, number>(); // per session, for fair rotation
	let active = 0;
	let idleWaiters: (() => void)[] = [];
	let stopQueue: (() => void) | null = null;

	async function readPending(id: string): Promise<Book | null> {
		const b = await db.books.get(id);
		return b && b.deletedAt === null && b.lookupStatus === 'pending' ? b : null;
	}

	function needsCover(b: Book | undefined): b is Book & { coverUrl: string } {
		// Any book with a cover address but no saved image, also one whose cover was chosen by
		// hand (not found in a catalogue). Pending books get theirs from the lookup.
		return (
			!!b && b.deletedAt === null && b.lookupStatus !== 'pending' && !!b.coverUrl && !b.coverBlobId
		);
	}

	async function processCover(id: string): Promise<void> {
		const book = await db.books.get(id);
		if (!needsCover(book)) return;
		coverAttempts.set(id, (coverAttempts.get(id) ?? 0) + 1);
		await deps.cacheCover(id, book.coverUrl);
	}

	function needsWork(b: Book | undefined): b is Book & { isbn13: string } {
		return (
			!!b &&
			b.deletedAt === null &&
			!!b.isbn13 &&
			b.lookupStatus !== 'pending' &&
			// `!` also covers books restored from backups made before this field existed
			!b.workCheckedAt
		);
	}

	async function processWork(id: string): Promise<void> {
		const book = await db.books.get(id);
		if (!needsWork(book)) return;
		const isbn = book.isbn13;
		diag(`work network (${currentTransactionInfo()})`);
		const info = await deps.fetchWork(isbn); // throws when offline: try again later
		await db.transaction('rw', db.books, async () => {
			const fresh = await db.books.get(id);
			if (!fresh || fresh.isbn13 !== isbn) return; // ISBN edited meanwhile
			await updateBook(id, {
				workKey: info?.workKey ?? null,
				originalTitle: info?.originalTitle ?? '',
				subjects: info?.subjects ?? [],
				workCheckedAt: Date.now()
			});
		});
	}

	async function processLookup(id: string): Promise<void> {
		const book = await readPending(id);
		if (!book) return;
		if (!book.isbn13) {
			await updateBook(id, { lookupStatus: 'not_found' });
			return;
		}
		let result: LookupResult = { status: 'network_error' };
		for (let attempt = 0; ; attempt++) {
			diag(`lookup network try ${attempt + 1} (${currentTransactionInfo()})`);
			result = await deps.lookup(book.isbn13);
			diag(`lookup network try ${attempt + 1}: ${result.status}`);
			if (result.status !== 'network_error' || attempt >= deps.backoffMs.length) break;
			await deps.sleep(deps.backoffMs[attempt]);
		}
		if (result.status === 'network_error') return; // stays pending
		// Re-read and write atomically after the fetch so edits made meanwhile win.
		const outcome = await db.transaction('rw', db.books, async () => {
			const fresh = await readPending(id);
			if (!fresh) return null;
			if (result.status !== 'found') {
				await updateBook(id, { lookupStatus: 'not_found' });
				return null;
			}
			const patch = applyMeta(fresh, result.meta);
			await updateBook(id, { ...patch, lookupStatus: 'found' });
			const coverUrl = patch.coverUrl ?? fresh.coverUrl;
			return coverUrl && !fresh.coverBlobId ? coverUrl : null;
		});
		if (outcome) await deps.cacheCover(id, outcome);
		enqueue({ kind: 'work', id });
	}

	function pump(): void {
		while (active < deps.concurrency && waiting.length > 0) {
			const job = waiting.shift()!;
			active++;
			const started = Date.now();
			diag(`${job.kind} start (${currentTransactionInfo()})`);
			(job.kind === 'lookup'
				? processLookup(job.id)
				: job.kind === 'cover'
					? processCover(job.id)
					: processWork(job.id)
			)
				.catch(() => {
					// leave the book as is; the next retryPending picks it up
				})
				.finally(() => {
					diag(`${job.kind} end ${Date.now() - started} ms`);
					active--;
					known.delete(jobKey(job));
					pump();
				});
		}
		if (active === 0 && waiting.length === 0) {
			const w = idleWaiters;
			idleWaiters = [];
			w.forEach((f) => f());
		}
	}

	function enqueue(job: Job): void {
		const key = jobKey(job);
		if (known.has(key)) return;
		known.add(key);
		waiting.push(job);
		pump();
	}

	function enqueueLookup(bookId: string): void {
		enqueue({ kind: 'lookup', id: bookId });
	}

	/**
	 * Queues every live pending book for lookup, plus up to `coverRetryLimit` found books
	 * whose cover was never cached (least-tried first, skipped while offline). Books already
	 * queued or in flight are not queued twice; with nothing to do this is a no-op.
	 */
	async function retryPending(): Promise<void> {
		const [pending, coverless, workless] = await Promise.all([
			db.books.filter((b) => b.deletedAt === null && b.lookupStatus === 'pending').toArray(),
			db.books.filter((b) => needsCover(b)).toArray(),
			db.books
				.filter((b) => needsWork(b))
				.limit(deps.workRetryLimit)
				.toArray()
		]);
		for (const b of pending) enqueueLookup(b.id);
		if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
		coverless
			// A book whose lookup is still in flight may be caching its cover right now.
			.filter(
				(b) =>
					!known.has(jobKey({ kind: 'cover', id: b.id })) &&
					!known.has(jobKey({ kind: 'lookup', id: b.id }))
			)
			.sort((a, b) => (coverAttempts.get(a.id) ?? 0) - (coverAttempts.get(b.id) ?? 0))
			.slice(0, deps.coverRetryLimit)
			.forEach((b) => enqueue({ kind: 'cover', id: b.id }));
		for (const b of workless) enqueue({ kind: 'work', id: b.id });
	}

	/**
	 * Runs retryPending now, when the browser comes back online, when the page becomes
	 * visible, and every `retryIntervalMs`. Idempotent; returns a function that stops it.
	 */
	function startLookupQueue(): () => void {
		if (stopQueue) return stopQueue;
		const safeRetry = () => {
			retryPending().catch(() => {});
		};
		const onVisible = () => {
			if (document.visibilityState === 'visible') safeRetry();
		};
		safeRetry();
		window.addEventListener('online', safeRetry);
		document.addEventListener('visibilitychange', onVisible);
		const timer = setInterval(safeRetry, deps.retryIntervalMs);
		stopQueue = () => {
			window.removeEventListener('online', safeRetry);
			document.removeEventListener('visibilitychange', onVisible);
			clearInterval(timer);
			stopQueue = null;
		};
		return stopQueue;
	}

	function idle(): Promise<void> {
		if (active === 0 && waiting.length === 0) return Promise.resolve();
		return new Promise((r) => idleWaiters.push(r));
	}

	/**
	 * Looks a book up again if its details are still missing (not found or pending):
	 * a not-found book goes back to pending first. Found and manual books are left alone.
	 */
	async function retryLookup(bookId: string): Promise<void> {
		const ready = await db.transaction('rw', db.books, async () => {
			const b = await db.books.get(bookId);
			if (!b || b.deletedAt !== null || !b.isbn13) return false;
			if (b.lookupStatus === 'not_found') await updateBook(bookId, { lookupStatus: 'pending' });
			return b.lookupStatus === 'not_found' || b.lookupStatus === 'pending';
		});
		if (ready) enqueueLookup(bookId);
	}

	return { enqueueLookup, retryLookup, retryPending, startLookupQueue, idle };
}

const defaultQueue = createLookupQueue();
export const enqueueLookup = defaultQueue.enqueueLookup;
export const retryLookup = defaultQueue.retryLookup;
export const retryPending = defaultQueue.retryPending;
export const startLookupQueue = defaultQueue.startLookupQueue;
