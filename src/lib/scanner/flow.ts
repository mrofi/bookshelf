import type { Book } from '#lib/db/schema.js';
import { parseIsbn } from '#lib/isbn.js';

/** The same code seen again within this window is a camera re-read, not a new scan. */
export const DEBOUNCE_MS = 3000;

export type ScanResult =
	| { kind: 'invalid' }
	| { kind: 'ignored' }
	| { kind: 'duplicate'; isbn13: string; existing: Book[] }
	| { kind: 'created'; book: Book };

export interface ScanFlowDeps {
	now(): number;
	findByIsbn13(isbn13: string): Promise<Book[]>;
	createBook(partial?: Partial<Book>): Promise<Book>;
	enqueueLookup(bookId: string): void | Promise<void>;
}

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
		if (!opts.allowDuplicate && parsed.isbn13 === lastIsbn && now - lastAt < DEBOUNCE_MS) {
			return { kind: 'ignored' };
		}
		lastIsbn = parsed.isbn13;
		lastAt = now;

		if (!opts.allowDuplicate) {
			const existing = await deps.findByIsbn13(parsed.isbn13);
			if (existing.length > 0) return { kind: 'duplicate', isbn13: parsed.isbn13, existing };
		}

		const book = await deps.createBook({
			isbn13: parsed.isbn13,
			isbn10: parsed.isbn10,
			lookupStatus: 'pending'
		});
		await deps.enqueueLookup(book.id);
		return { kind: 'created', book };
	}

	return { handle };
}
