import type { Book, Label, ReadingStatus } from '#lib/db/schema.js';
import { ownersOf } from '#lib/db/schema.js';
import { parseIsbn } from '#lib/isbn.js';

export type SortKey = 'title' | 'author' | 'added' | 'price';

export interface LibraryQuery {
	text: string;
	sort: SortKey;
	dir: 'asc' | 'desc';
	labelValueIds: string[];
	tags: string[];
	incomplete: boolean;
	/** Any of these (a book matches one of its authors). */
	authors: string[];
	/** Any of these. */
	publishers: string[];
	/** Any of these language codes. */
	languages: string[];
	/** Inclusive; set bounds leave out books without a price. */
	priceMin: number | null;
	priceMax: number | null;
	/** Published year, inclusive; set bounds leave out books without a year. */
	yearMin: number | null;
	yearMax: number | null;
	/** Books lacking every one of these. */
	missing: MissingField[];
	/** Any of these reading states. */
	reading: ReadingStatus[];
	/** Number labels: label id → inclusive bounds; set bounds leave out books without one. */
	numbers: Record<string, NumberRange>;
	/** Any of these owners (person ids; NO_OWNER for books that belong to no one). */
	owners: string[];
}

export interface NumberRange {
	min: number | null;
	max: number | null;
}

/** In `owners`: books that belong to no one. */
export const NO_OWNER = 'none';
/** A book's owners for filtering: NO_OWNER stands for "no one". */
const ownerKeys = (b: Book) => {
	const o = ownersOf(b);
	return o.length ? o : [NO_OWNER];
};

export const READING_STATES = ['reading', 'finished', 'none'] as const satisfies ReadingStatus[];

export const MISSING_FIELDS = [
	'isbn',
	'author',
	'publisher',
	'year',
	'pages',
	'price',
	'purchaseDate',
	'cover',
	'labels',
	'tags'
] as const;
export type MissingField = (typeof MISSING_FIELDS)[number];

/** An empty query for the given sort, for callers and tests. */
export const NO_FILTERS = {
	text: '',
	labelValueIds: [],
	tags: [],
	incomplete: false,
	authors: [],
	publishers: [],
	languages: [],
	priceMin: null,
	priceMax: null,
	yearMin: null,
	yearMax: null,
	missing: [],
	reading: [],
	owners: [],
	numbers: {}
} satisfies Omit<LibraryQuery, 'sort' | 'dir'>;

/** How many filters are on (not counting the search text). */
export function filterCount(q: LibraryQuery): number {
	return (
		q.labelValueIds.length +
		q.tags.length +
		(q.incomplete ? 1 : 0) +
		q.authors.length +
		q.publishers.length +
		q.languages.length +
		(q.priceMin !== null || q.priceMax !== null ? 1 : 0) +
		(q.yearMin !== null || q.yearMax !== null ? 1 : 0) +
		q.missing.length +
		q.reading.length +
		q.owners.length +
		Object.values(q.numbers ?? {}).filter((r) => r.min !== null || r.max !== null).length
	);
}

export function publishedYear(b: Pick<Book, 'publishedDate'>): number | null {
	const m = /\b(\d{4})\b/.exec(b.publishedDate);
	return m ? Number(m[1]) : null;
}

const LACKS: Record<MissingField, (b: Book) => boolean> = {
	isbn: (b) => !b.isbn13 && !b.isbn10,
	author: (b) => b.authors.length === 0,
	publisher: (b) => !b.publisher.trim(),
	year: (b) => publishedYear(b) === null,
	pages: (b) => b.pageCount == null,
	price: (b) => b.price == null,
	purchaseDate: (b) => !b.purchaseDate,
	cover: (b) => !b.coverBlobId && !b.coverUrl,
	labels: (b) =>
		Object.values(b.labels).every((v) => v.length === 0) &&
		Object.keys(b.numbers ?? {}).length === 0,
	tags: (b) => b.tags.length === 0
};

export interface Facet {
	/** Folded key used for matching. */
	key: string;
	/** The most common spelling. */
	name: string;
	count: number;
}

function facet(values: string[][]): Facet[] {
	const by = new Map<string, { names: Map<string, number>; count: number }>();
	for (const list of values) {
		const seen = new Set<string>();
		for (const raw of list) {
			const name = raw.trim();
			const key = fold(name);
			if (!key || seen.has(key)) continue;
			seen.add(key);
			const e = by.get(key) ?? { names: new Map(), count: 0 };
			e.count++;
			e.names.set(name, (e.names.get(name) ?? 0) + 1);
			by.set(key, e);
		}
	}
	return [...by.entries()]
		.map(([key, e]) => ({
			key,
			name: [...e.names.entries()].sort((a, b) => b[1] - a[1])[0]![0],
			count: e.count
		}))
		.sort((a, b) => b.count - a.count || collator.compare(a.name, b.name));
}

/**
 * The values to offer in each filter list, counted over the books the other filters leave,
 * so picking an author narrows the publishers to that author's. Authors, publishers and
 * languages match any picked value, so their own picks don't narrow their own list; tags
 * and labels must all match, so they are counted over the books shown. Picked values
 * always stay listed, to be unpicked.
 */
export function libraryFacets(
	books: Book[],
	q: LibraryQuery = { ...NO_FILTERS, sort: 'added', dir: 'desc' }
) {
	const shown = filterBooks(books, q);
	const keep = (list: Facet[], picked: string[]) => {
		const have = new Set(list.map((f) => f.key));
		const missing = picked
			.filter((p) => !have.has(fold(p.trim())))
			.map((p) => ({ key: fold(p.trim()), name: p, count: 0 }));
		return [...list, ...missing];
	};
	const labelValues = new Map<string, number>();
	for (const b of shown)
		for (const v of new Set(Object.values(b.labels).flat()))
			labelValues.set(v, (labelValues.get(v) ?? 0) + 1);
	return {
		authors: keep(
			facet(filterBooks(books, { ...q, authors: [] }).map((b) => b.authors)),
			q.authors
		),
		publishers: keep(
			facet(filterBooks(books, { ...q, publishers: [] }).map((b) => [b.publisher])),
			q.publishers
		),
		languages: keep(
			facet(filterBooks(books, { ...q, languages: [] }).map((b) => [b.language])),
			q.languages
		),
		tags: keep(facet(shown.map((b) => b.tags)), q.tags),
		/** label value id → books shown that have it. */
		labelValues,
		/** Number label id → books shown that have a number for it. */
		numberLabels: (() => {
			const m = new Map<string, number>();
			for (const b of shown)
				for (const k of Object.keys(b.numbers ?? {})) m.set(k, (m.get(k) ?? 0) + 1);
			return m;
		})(),
		/** Owner (person id or NO_OWNER) → books the other filters leave with them. */
		owners: (() => {
			const m = new Map<string, number>();
			for (const b of filterBooks(books, { ...q, owners: [] }))
				for (const o of ownerKeys(b)) m.set(o, (m.get(o) ?? 0) + 1);
			return m;
		})(),
		/** Reading state → books the other filters leave in it. */
		reading: new Map(
			READING_STATES.map((r) => [r, filterBooks(books, { ...q, reading: [r] }).length])
		)
	};
}

export type LibraryFacets = ReturnType<typeof libraryFacets>;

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
	const keys = (list: string[]) => new Set(list.map((x) => fold(x.trim())));
	const authors = keys(q.authors);
	const publishers = keys(q.publishers);
	const languages = keys(q.languages);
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
		if (authors.size && !b.authors.some((a) => authors.has(fold(a.trim())))) return false;
		if (publishers.size && !publishers.has(fold(b.publisher.trim()))) return false;
		if (languages.size && !languages.has(fold(b.language.trim()))) return false;
		if (q.priceMin !== null || q.priceMax !== null) {
			if (b.price == null) return false;
			if (q.priceMin !== null && b.price < q.priceMin) return false;
			if (q.priceMax !== null && b.price > q.priceMax) return false;
		}
		if (q.yearMin !== null || q.yearMax !== null) {
			const y = publishedYear(b);
			if (y === null) return false;
			if (q.yearMin !== null && y < q.yearMin) return false;
			if (q.yearMax !== null && y > q.yearMax) return false;
		}
		if (q.missing.some((f) => !LACKS[f](b))) return false;
		if (q.reading.length && !q.reading.includes(b.readingStatus ?? 'none')) return false;
		if (q.owners.length && !ownerKeys(b).some((o) => q.owners.includes(o))) return false;
		for (const [id, r] of Object.entries(q.numbers ?? {})) {
			if (r.min === null && r.max === null) continue;
			const n = b.numbers?.[id];
			if (n == null) return false;
			if (r.min !== null && n < r.min) return false;
			if (r.max !== null && n > r.max) return false;
		}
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

export interface NumberTotal {
	label: Label;
	summary: 'sum' | 'average';
	value: number;
	/** Books that have a number for the label. */
	count: number;
}

/** The summary line's figures for number labels that ask for one, over the books given. */
export function numberTotals(books: Book[], labels: Label[]): NumberTotal[] {
	const out: NumberTotal[] = [];
	for (const label of labels) {
		if (label.kind !== 'number' || !label.summary || label.summary === 'none') continue;
		let sum = 0;
		let count = 0;
		for (const b of books) {
			const n = b.numbers?.[label.id];
			if (n == null) continue;
			sum += n;
			count++;
		}
		if (!count) continue;
		out.push({
			label,
			summary: label.summary,
			value: label.summary === 'sum' ? sum : sum / count,
			count
		});
	}
	return out;
}

/**
 * A number typed for a number label: digits with an optional sign and one decimal point or
 * comma ("4.5", "4,5", "-2"). No thousands separators, so "1.000" is one, not a thousand.
 * null when it is not a number.
 */
export function parseNumber(input: string): number | null {
	const s = input.trim().replace(/\s+/g, '');
	if (!/^-?(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) return null;
	const n = Number(s.replace(',', '.'));
	return Number.isFinite(n) ? n : null;
}
