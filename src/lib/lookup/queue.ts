import { db, type Book } from '#lib/db/schema.js';
import { updateBook } from '#lib/db/books.js';
import { cacheCover } from './cover.js';
import { applyMeta, lookupIsbn, type LookupResult } from './merge.js';

export interface QueueDeps {
	lookup: (isbn13: string) => Promise<LookupResult>;
	cacheCover: (bookId: string, url: string) => Promise<string | null>;
	sleep: (ms: number) => Promise<void>;
	concurrency: number;
	backoffMs: number[];
}

const defaultDeps: QueueDeps = {
	lookup: (isbn) => lookupIsbn(isbn),
	cacheCover: (id, url) => cacheCover(id, url),
	sleep: (ms) => new Promise((r) => setTimeout(r, ms)),
	concurrency: 2,
	backoffMs: [2000, 8000, 30000]
};

export function createLookupQueue(overrides: Partial<QueueDeps> = {}) {
	const deps: QueueDeps = { ...defaultDeps, ...overrides };
	const waiting: string[] = [];
	const known = new Set<string>(); // queued or in flight
	let active = 0;
	let idleWaiters: (() => void)[] = [];
	let started = false;

	async function readPending(id: string): Promise<Book | null> {
		const b = await db.books.get(id);
		return b && b.deletedAt === null && b.lookupStatus === 'pending' ? b : null;
	}

	async function process(id: string): Promise<void> {
		const book = await readPending(id);
		if (!book) return;
		if (!book.isbn13) {
			await updateBook(id, { lookupStatus: 'not_found' });
			return;
		}
		let result: LookupResult = { status: 'network_error' };
		for (let attempt = 0; ; attempt++) {
			result = await deps.lookup(book.isbn13);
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
	}

	function pump(): void {
		while (active < deps.concurrency && waiting.length > 0) {
			const id = waiting.shift()!;
			active++;
			process(id)
				.catch(() => {
					// leave the book pending; next retryPending picks it up
				})
				.finally(() => {
					active--;
					known.delete(id);
					pump();
				});
		}
		if (active === 0 && waiting.length === 0) {
			const w = idleWaiters;
			idleWaiters = [];
			w.forEach((f) => f());
		}
	}

	function enqueueLookup(bookId: string): void {
		if (known.has(bookId)) return;
		known.add(bookId);
		waiting.push(bookId);
		pump();
	}

	async function retryPending(): Promise<void> {
		const pending = await db.books.filter((b) => b.deletedAt === null && b.lookupStatus === 'pending').toArray();
		for (const b of pending) enqueueLookup(b.id);
	}

	function startLookupQueue(): void {
		if (started) return;
		started = true;
		const safeRetry = () => {
			retryPending().catch(() => {});
		};
		safeRetry();
		window.addEventListener('online', safeRetry);
	}

	function idle(): Promise<void> {
		if (active === 0 && waiting.length === 0) return Promise.resolve();
		return new Promise((r) => idleWaiters.push(r));
	}

	return { enqueueLookup, retryPending, startLookupQueue, idle };
}

const defaultQueue = createLookupQueue();
export const enqueueLookup = defaultQueue.enqueueLookup;
export const retryPending = defaultQueue.retryPending;
export const startLookupQueue = defaultQueue.startLookupQueue;
