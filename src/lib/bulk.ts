import { db, type Book, type Label } from '#lib/db/schema.js';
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
	ownerId?: string;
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
		c.removeLabelValues.length > 0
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
	fill('ownerId', f.ownerId);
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
	return patch;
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
