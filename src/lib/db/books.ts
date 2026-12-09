import { ownersOf, db, type Book } from '#lib/db/schema.js';
import { authorKey, titleKey } from '#lib/duplicates.js';
import { getSetting, PROFILE_SETTING } from '#lib/db/settings.js';

function defined<T extends object>(o: T): Partial<T> {
	return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}

export function normalizeTags(tags: string[]): string[] {
	const seen = new Set<string>();
	const out: string[] = [];
	for (const raw of tags) {
		const t = raw.trim();
		if (!t) continue;
		const k = t.toLowerCase();
		if (seen.has(k)) continue;
		seen.add(k);
		out.push(t);
	}
	return out;
}

function emptyToNull(v: string | null): string | null {
	return v === '' || v === undefined ? null : v;
}

function withDerived(b: Book): Book {
	return {
		...b,
		isbn13: emptyToNull(b.isbn13),
		isbn10: emptyToNull(b.isbn10),
		tags: normalizeTags(b.tags),
		titleKey: titleKey(b.title),
		authorKeys: b.authors.map(authorKey).filter((k) => k !== '')
	};
}

export function newBook(partial: Partial<Book> = {}): Book {
	const now = Date.now();
	return withDerived({
		id: crypto.randomUUID(),
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		isbn13: null,
		isbn10: null,
		title: '',
		subtitle: '',
		authors: [],
		publisher: '',
		publishedDate: '',
		pageCount: null,
		language: '',
		description: '',
		categories: [],
		coverUrl: null,
		coverBlobId: null,
		price: null,
		currency: '',
		purchaseDate: null,
		labels: {},
		tags: [],
		note: '',
		photoIds: [],
		lookupStatus: 'none',
		duplicateDismissedWith: [],
		titleKey: '',
		authorKeys: [],
		workKey: null,
		originalTitle: '',
		subjects: [],
		workCheckedAt: null,
		aiSummary: '',
		aiTopics: [],
		aiCheckedAt: null,
		aiProvider: '',
		readingStatus: 'none',
		currentPage: null,
		readingStartedAt: null,
		readingFinishedAt: null,
		lastReadAt: null,
		bookmarks: [],
		...defined(partial)
	});
}

export async function createBook(partial: Partial<Book> = {}): Promise<Book> {
	const given = defined(partial);
	const currency =
		given.currency !== undefined ? given.currency : await getSetting('defaultCurrency', 'IDR');
	// New books belong to whoever uses this phone, unless the caller says otherwise.
	let ownerIds = given.ownerIds ?? (given.ownerId !== undefined ? ownersOf(given) : undefined);
	if (ownerIds === undefined) {
		const me = await getSetting<string>(PROFILE_SETTING, '');
		ownerIds = me ? [me] : [];
	}
	const book = newBook({ ...given, currency, ownerIds, ownerId: null });
	await db.books.add(book);
	return book;
}

export async function updateBook(id: string, patch: Partial<Book>): Promise<Book> {
	return db.transaction('rw', db.books, async () => {
		const existing = await db.books.get(id);
		if (!existing) throw new Error(`Book not found: ${id}`);
		// Another ISBN is another edition: its work details must be fetched again.
		const isbnChanged =
			patch.isbn13 !== undefined &&
			(patch.isbn13 || null) !== existing.isbn13 &&
			patch.workCheckedAt === undefined;
		const resetWork: Partial<Book> = isbnChanged
			? { workKey: null, originalTitle: '', subjects: [], workCheckedAt: null }
			: {};
		const next = withDerived({
			...existing,
			...resetWork,
			...defined(patch),
			id: existing.id,
			createdAt: existing.createdAt,
			updatedAt: Date.now()
		});
		await db.books.put(next);
		return next;
	});
}

/** Nothing filled in at all: what "Add manually" creates before anything is typed. */
export function isBlank(b: Book): boolean {
	return (
		!b.title.trim() &&
		!b.subtitle.trim() &&
		b.authors.length === 0 &&
		!b.isbn13 &&
		!b.isbn10 &&
		!b.publisher.trim() &&
		!b.publishedDate.trim() &&
		b.pageCount === null &&
		!b.description.trim() &&
		b.price === null &&
		!b.purchaseDate &&
		b.tags.length === 0 &&
		Object.values(b.labels).every((v) => v.length === 0) &&
		Object.keys(b.numbers ?? {}).length === 0 &&
		!b.note.trim() &&
		b.photoIds.length === 0 &&
		!b.coverBlobId &&
		!b.coverUrl &&
		b.bookmarks.length === 0
	);
}

/**
 * Removes a book added by hand and left blank, as if it had never been added (no trash, no
 * undo: there is nothing in it). Returns whether it was removed.
 */
export async function discardIfBlank(id: string): Promise<boolean> {
	return db.transaction('rw', db.books, db.photos, async () => {
		const b = await db.books.get(id);
		if (!b || !isBlank(b)) return false;
		if ((await db.photos.where('bookId').equals(id).count()) > 0) return false;
		await db.books.delete(id);
		return true;
	});
}

export async function softDeleteBook(id: string): Promise<void> {
	const now = Date.now();
	await db.books.update(id, { deletedAt: now, updatedAt: now });
}

/** Soft-deletes several books at once; `restoreBooks` undoes it. */
export async function softDeleteBooks(ids: string[]): Promise<void> {
	const now = Date.now();
	await db.transaction('rw', db.books, async () => {
		for (const id of ids) await db.books.update(id, { deletedAt: now, updatedAt: now });
	});
}

export async function restoreBooks(ids: string[]): Promise<void> {
	const now = Date.now();
	await db.transaction('rw', db.books, async () => {
		for (const id of ids) await db.books.update(id, { deletedAt: null, updatedAt: now });
	});
}

export async function findByIsbn13(isbn13: string): Promise<Book[]> {
	const rows = await db.books.where('isbn13').equals(isbn13).toArray();
	return rows.filter((b) => b.deletedAt === null);
}

export async function listBooks(): Promise<Book[]> {
	const rows = await db.books.toArray();
	return rows.filter((b) => b.deletedAt === null);
}

async function rewriteTags(map: (tags: string[]) => string[] | null): Promise<number> {
	return db.transaction('rw', db.books, async () => {
		const now = Date.now();
		let live = 0;
		// Rewrites every book, soft-deleted included, so a restore never brings back stale tags.
		for (const b of await db.books.toArray()) {
			const next = map(b.tags);
			if (!next) continue;
			await db.books.update(b.id, { tags: next, updatedAt: now });
			if (b.deletedAt === null) live++;
		}
		return live;
	});
}

/** Returns the number of live books affected. */
export async function renameTag(from: string, to: string): Promise<number> {
	const f = from.trim().toLowerCase();
	const t = to.trim();
	if (!t) return 0;
	return rewriteTags((tags) =>
		tags.some((x) => x.toLowerCase() === f)
			? normalizeTags(tags.map((x) => (x.toLowerCase() === f ? t : x)))
			: null
	);
}

/** Returns the number of live books affected. */
export async function deleteTag(tag: string): Promise<number> {
	const f = tag.trim().toLowerCase();
	return rewriteTags((tags) =>
		tags.some((x) => x.toLowerCase() === f) ? tags.filter((x) => x.toLowerCase() !== f) : null
	);
}

export async function allTags(): Promise<string[]> {
	const byKey = new Map<string, string>();
	for (const b of await listBooks()) {
		for (const t of b.tags) if (!byKey.has(t.toLowerCase())) byKey.set(t.toLowerCase(), t);
	}
	return [...byKey.values()].sort((a, b) => a.localeCompare(b));
}

/** Live books per tag (case-insensitive; first-seen casing), sorted by tag. */
export async function tagCounts(): Promise<{ tag: string; count: number }[]> {
	const byKey = new Map<string, { tag: string; count: number }>();
	for (const b of await listBooks()) {
		for (const t of new Set(b.tags.map((x) => x.toLowerCase()))) {
			const hit = byKey.get(t);
			if (hit) hit.count++;
			else byKey.set(t, { tag: b.tags.find((x) => x.toLowerCase() === t)!, count: 1 });
		}
	}
	return [...byKey.values()].sort((a, b) => a.tag.localeCompare(b.tag));
}
