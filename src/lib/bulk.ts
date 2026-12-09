import { ownersOf, db, type Book, type Label } from '#lib/db/schema.js';
import { normalizeTags, updateBook } from '#lib/db/books.js';
import { listLabels } from '#lib/db/labels.js';

/** Fields that can be set on many books at once. Absent = leave as is. */
export interface BulkFields {
	authors?: string[];
	publisher?: string;
	publishedDate?: string;
	language?: string;
	/** Set together with currency. */
	price?: number;
	currency?: string;
	purchaseDate?: string;
	/** A person's id (see people.ts). */
	/** Replaces the books' owners. */
	ownerIds?: string[];
}

export interface BulkChanges {
	fields: BulkFields;
	/** Fill fields only where the book has no value yet. */
	onlyEmpty: boolean;
	addTags: string[];
	removeTags: string[];
	/** Number labels: label id → the number to give the books. */
	numbers?: Record<string, number>;
	/** label id → values to give the books (a single-value label gets the first). */
	addLabels: Record<string, string[]>;
	removeLabelValues: string[];
	/**
	 * Emptied on every book (whatever onlyEmpty says): a BulkFields key ('authors', 'price'
	 * and so on), 'label:<id>' for all of a label's values, or 'number:<id>'.
	 */
	clear?: string[];
}

export const NO_CHANGES: BulkChanges = {
	fields: {},
	onlyEmpty: false,
	addTags: [],
	removeTags: [],
	addLabels: {},
	removeLabelValues: []
};

export function hasChanges(c: BulkChanges): boolean {
	return (
		Object.keys(c.fields).length > 0 ||
		c.addTags.length > 0 ||
		c.removeTags.length > 0 ||
		Object.values(c.addLabels).some((v) => v.length > 0) ||
		Object.keys(c.numbers ?? {}).length > 0 ||
		c.removeLabelValues.length > 0 ||
		(c.clear?.length ?? 0) > 0
	);
}

const empty = (v: unknown) =>
	v === null || v === undefined || v === '' || (Array.isArray(v) && v.length === 0);

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** What `changes` does to one book; an empty object when nothing changes. */
export function bulkPatch(book: Book, changes: BulkChanges, labels: Label[]): Partial<Book> {
	const patch: Partial<Book> = {};
	const f = changes.fields;
	const fill = <K extends keyof Book>(key: K, value: Book[K] | undefined) => {
		if (value === undefined) return;
		if (changes.onlyEmpty && !empty(book[key])) return;
		if (!same(book[key], value)) patch[key] = value;
	};
	fill('authors', f.authors);
	fill('publisher', f.publisher);
	fill('publishedDate', f.publishedDate);
	fill('language', f.language);
	fill('purchaseDate', f.purchaseDate);
	if (f.ownerIds !== undefined && !(changes.onlyEmpty && ownersOf(book).length)) {
		if (!same(ownersOf(book), f.ownerIds)) {
			patch.ownerIds = f.ownerIds;
			patch.ownerId = null;
		}
	}
	// A price only means something with its currency, so both move together.
	if (f.price !== undefined && !(changes.onlyEmpty && book.price != null)) {
		if (book.price !== f.price) patch.price = f.price;
		if (f.currency && book.currency !== f.currency) patch.currency = f.currency;
	}

	const nums = Object.entries(changes.numbers ?? {});
	if (nums.length) {
		const next = { ...(book.numbers ?? {}) };
		for (const [id, n] of nums) if (!(changes.onlyEmpty && next[id] != null)) next[id] = n;
		if (!same(next, book.numbers ?? {})) patch.numbers = next;
	}

	if (changes.addTags.length || changes.removeTags.length) {
		const drop = new Set(changes.removeTags.map((t) => t.toLowerCase()));
		const tags = normalizeTags([...book.tags, ...changes.addTags]).filter(
			(t) => !drop.has(t.toLowerCase())
		);
		if (!same(tags, book.tags)) patch.tags = tags;
	}

	const addEntries = Object.entries(changes.addLabels).filter(([, v]) => v.length);
	if (addEntries.length || changes.removeLabelValues.length) {
		const drop = new Set(changes.removeLabelValues);
		const next: Record<string, string[]> = {};
		for (const [id, values] of Object.entries(book.labels)) {
			const kept = values.filter((v) => !drop.has(v));
			if (kept.length) next[id] = kept;
		}
		for (const [labelId, values] of addEntries) {
			const label = labels.find((l) => l.id === labelId);
			if (!label) continue;
			const have = next[labelId] ?? [];
			if (label.multiple) next[labelId] = [...new Set([...have, ...values])];
			else if (!(changes.onlyEmpty && have.length)) next[labelId] = [values[0]!];
		}
		if (!same(next, book.labels)) patch.labels = next;
	}
	for (const key of changes.clear ?? []) clearOne(book, patch, key);
	return patch;
}

const EMPTY: Partial<Book> = {
	authors: [],
	publisher: '',
	publishedDate: '',
	language: '',
	price: null,
	purchaseDate: null,
	ownerIds: []
};

/** Empties one field (see BulkChanges.clear) in `patch`, on top of what it already holds. */
function clearOne(book: Book, patch: Partial<Book>, key: string) {
	const [kind, id] = key.split(':') as [string, string | undefined];
	if (kind === 'label' && id) {
		const labels = { ...(patch.labels ?? book.labels) };
		if (!(id in labels)) return;
		delete labels[id];
		patch.labels = labels;
	} else if (kind === 'number' && id) {
		const numbers = { ...(patch.numbers ?? book.numbers ?? {}) };
		if (!(id in numbers)) return;
		delete numbers[id];
		patch.numbers = numbers;
	} else if (key === 'ownerIds') {
		if (!ownersOf(book).length) delete patch.ownerIds;
		else {
			patch.ownerIds = [];
			patch.ownerId = null;
		}
	} else if (key in EMPTY) {
		const k = key as keyof Book;
		const empty = EMPTY[k];
		if (same(book[k] ?? null, empty)) delete patch[k];
		else (patch as Record<string, unknown>)[k] = empty;
	}
}

/** Applies `changes` to the books in one transaction. Returns how many books changed. */
export async function applyBulk(ids: string[], changes: BulkChanges): Promise<number> {
	const labels = await listLabels();
	return db.transaction('rw', db.books, async () => {
		let changed = 0;
		for (const id of ids) {
			const book = await db.books.get(id);
			if (!book || book.deletedAt !== null) continue;
			const patch = bulkPatch(book, changes, labels);
			if (Object.keys(patch).length === 0) continue;
			await updateBook(id, patch);
			changed++;
		}
		return changed;
	});
}
