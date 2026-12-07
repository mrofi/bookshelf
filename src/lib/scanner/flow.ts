import type { Book } from '#lib/db/schema.js';
import { parseIsbn } from '#lib/isbn.js';

/**
 * Sliding window: the same code seen again within this long of its previous
 * read (handled or ignored) is a camera re-read, not a new scan. A code held in
 * frame keeps refreshing the window, so it is only handled again after it has
 * been out of view for this long.
 */
export const DEBOUNCE_MS = 3000;

export type ScanResult =
	| { kind: 'invalid' }
	| { kind: 'ignored' }
	/** `retrying`: details were missing on an existing copy, so its lookup was restarted. */
	| { kind: 'duplicate'; isbn13: string; existing: Book[]; retrying: boolean }
	| { kind: 'created'; book: Book };

export interface ScanFlowDeps {
	now(): number;
	findByIsbn13(isbn13: string): Promise<Book[]>;
	createBook(partial?: Partial<Book>): Promise<Book>;
	enqueueLookup(bookId: string): void | Promise<void>;
	/** Restarts the lookup of an existing book whose details are missing. */
	retryLookup(bookId: string): Promise<void>;
}

const needsDetails = (b: Book) => b.lookupStatus === 'not_found' || b.lookupStatus === 'pending';

/**
 * Pure scan pipeline shared by the camera and the manual input.
 * createBook fills the default currency itself, so it is not passed here.
 */
export function createScanFlow(deps: ScanFlowDeps) {
	let lastIsbn: string | null = null;
	let lastAt = -Infinity;

	async function handle(raw: string, opts: { allowDuplicate?: boolean } = {}): Promise<ScanResult> {
		const parsed = parseIsbn(raw);
		if (!parsed) return { kind: 'invalid' };

		const now = deps.now();
		// An explicit "add another copy" is a deliberate choice and skips the debounce.
		const sameAsLast = parsed.isbn13 === lastIsbn && now - lastAt < DEBOUNCE_MS;
		// Set synchronously, before any await, so concurrent calls for one code collapse to one record.
		lastIsbn = parsed.isbn13;
		lastAt = now;
		if (!opts.allowDuplicate && sameAsLast) return { kind: 'ignored' };

		if (!opts.allowDuplicate) {
			const existing = await deps.findByIsbn13(parsed.isbn13);
			if (existing.length > 0) {
				// Re-scanning a book whose details never arrived is a request to try again.
				let retrying = false;
				for (const b of existing.filter(needsDetails)) {
					try {
						await deps.retryLookup(b.id);
						retrying = true;
					} catch {
						// the duplicate prompt still matters more than the retry
					}
				}
				return { kind: 'duplicate', isbn13: parsed.isbn13, existing, retrying };
			}
		}

		const book = await deps.createBook({
			isbn13: parsed.isbn13,
			isbn10: parsed.isbn10,
			lookupStatus: 'pending'
		});
		try {
			await deps.enqueueLookup(book.id);
		} catch {
			// The book exists; the retry-on-online path picks up pending lookups.
		}
		return { kind: 'created', book };
	}

	return { handle };
}
