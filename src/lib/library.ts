import type { Book } from '#lib/db/schema.js';
import { parseIsbn } from '#lib/isbn.js';

export type SortKey = 'title' | 'author' | 'added' | 'price';

export interface LibraryQuery {
	text: string;
	sort: SortKey;
	dir: 'asc' | 'desc';
	labelValueIds: string[];
	tags: string[];
	incomplete: boolean;
}

function fold(s: string): string {
	return s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
}

function matchesText(b: Book, needle: string, isbnAlts: string[]): boolean {
	const hay = fold(
		[b.title, b.subtitle, ...b.authors, b.publisher, b.isbn13 ?? '', b.isbn10 ?? ''].join('\n')
	);
	if (hay.includes(needle)) return true;
	return isbnAlts.some((i) => i === b.isbn13 || i === b.isbn10);
}

function isIncomplete(b: Book): boolean {
	return b.price == null || b.lookupStatus === 'pending' || b.lookupStatus === 'not_found';
}

export function filterBooks(books: Book[], q: LibraryQuery): Book[] {
	const needle = fold(q.text.trim());
	// An ISBN typed in either form (dashes allowed) also matches the other form.
	const parsed = needle ? parseIsbn(q.text) : null;
	const isbnAlts = parsed ? [parsed.isbn13, parsed.isbn10].filter((x): x is string => !!x) : [];
	return books.filter((b) => {
		if (needle && !matchesText(b, needle, isbnAlts)) return false;
		if (q.labelValueIds.length) {
			const have = new Set(Object.values(b.labels).flat());
			if (!q.labelValueIds.every((id) => have.has(id))) return false;
		}
		if (q.tags.length) {
			const have = new Set(b.tags.map((t) => t.toLowerCase()));
			if (!q.tags.every((t) => have.has(t.toLowerCase()))) return false;
		}
		if (q.incomplete && !isIncomplete(b)) return false;
		return true;
	});
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true });

export function sortBooks(books: Book[], sort: SortKey, dir: 'asc' | 'desc'): Book[] {
	const sign = dir === 'asc' ? 1 : -1;
	const out = [...books];
	if (sort === 'price') {
		// Unpriced books always sink to the bottom, whichever direction.
		return out.sort((a, b) => {
			if (a.price == null && b.price == null) return 0;
			if (a.price == null) return 1;
			if (b.price == null) return -1;
			return (a.price - b.price) * sign;
		});
	}
	return out.sort((a, b) => {
		let r: number;
		if (sort === 'added') r = a.createdAt - b.createdAt;
		else if (sort === 'author') r = collator.compare(a.authors[0] ?? '', b.authors[0] ?? '');
		else r = collator.compare(a.title, b.title);
		return r * sign;
	});
}

export function totalsByCurrency(books: Book[]): Record<string, number> {
	const out: Record<string, number> = {};
	for (const b of books) {
		if (b.price == null) continue;
		const cur = b.currency || 'IDR';
		out[cur] = (out[cur] ?? 0) + b.price;
	}
	return out;
}
