import { getSetting, setSetting } from '#lib/db/settings.js';
import { NO_FILTERS, type LibraryQuery, type SortKey } from '#lib/library.js';
import type { ShareField } from '#lib/share-page.js';

/** The library's filters, without the search text and sort. */
export type FilterSet = Omit<LibraryQuery, 'text' | 'sort' | 'dir'>;

/** What a collection restores: the search, every filter and the sort. */
export interface LibraryView {
	text: string;
	filters: FilterSet;
	sort: SortKey;
	dir: 'asc' | 'desc';
}

/** A named library view ("Children's books", "To read"). Books are matched live, not stored. */
export interface Collection extends LibraryView {
	id: string;
	name: string;
	createdAt: number;
	/** Set while the collection has a public, view-only page (see share.ts). */
	share?: CollectionShare | null;
	/** What its shared page shows (default: DEFAULT_SHARE_FIELDS, no labels). */
	shareFields?: ShareOptions;
}

export interface ShareOptions {
	fields: ShareField[];
	/** Labels (by id) shown when 'labels' is among the fields. */
	labelIds: string[];
}

export interface CollectionShare {
	id: string;
	/** Proves this device may update or remove the page. */
	token: string;
	url: string;
	updatedAt: number;
	/** How many books the page shows. */
	count: number;
	/** The choices (ShareOptions, as optionsKey) the page was last published with. */
	options?: string;
	/** Covers not uploaded yet (the day's limit was reached, or the connection dropped). */
	pending?: number;
}

/** Kept with the library's settings, so backups carry them. */
const KEY = 'collections';

/** Filters added in later versions start empty for collections saved before them. */
export function normalizeView(v: Partial<LibraryView>): LibraryView {
	return {
		text: typeof v.text === 'string' ? v.text : '',
		filters: { ...NO_FILTERS, ...(v.filters ?? {}) },
		sort: v.sort ?? 'added',
		dir: v.dir === 'asc' ? 'asc' : 'desc'
	};
}

export function sameView(a: LibraryView, b: LibraryView): boolean {
	const x = normalizeView(a);
	const y = normalizeView(b);
	return (
		x.text.trim() === y.text.trim() &&
		x.sort === y.sort &&
		x.dir === y.dir &&
		JSON.stringify(x.filters, Object.keys(NO_FILTERS).sort()) ===
			JSON.stringify(y.filters, Object.keys(NO_FILTERS).sort())
	);
}

export async function listCollections(): Promise<Collection[]> {
	const list = await getSetting<Collection[]>(KEY, []);
	return (Array.isArray(list) ? list : [])
		.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
		.map((c) => ({ ...c, ...normalizeView(c) }));
}

async function write(list: Collection[]): Promise<void> {
	await setSetting(KEY, JSON.parse(JSON.stringify(list)) as Collection[]);
}

export async function createCollection(name: string, view: LibraryView): Promise<Collection> {
	const c: Collection = {
		id: crypto.randomUUID(),
		name: name.trim(),
		createdAt: Date.now(),
		...normalizeView(view)
	};
	await write([...(await listCollections()), c]);
	return c;
}

export async function renameCollection(id: string, name: string): Promise<void> {
	await write(
		(await listCollections()).map((c) => (c.id === id ? { ...c, name: name.trim() } : c))
	);
}

/** Saves the current filters into an existing collection. */
export async function updateCollection(id: string, view: LibraryView): Promise<void> {
	await write(
		(await listCollections()).map((c) => (c.id === id ? { ...c, ...normalizeView(view) } : c))
	);
}

/** Returns the removed collection and its place, for undo. */
export async function deleteCollection(id: string): Promise<{ c: Collection; at: number } | null> {
	const list = await listCollections();
	const at = list.findIndex((c) => c.id === id);
	if (at < 0) return null;
	await write(list.filter((c) => c.id !== id));
	return { c: list[at]!, at };
}

export async function restoreCollection(c: Collection, at: number): Promise<void> {
	const list = (await listCollections()).filter((x) => x.id !== c.id);
	list.splice(Math.min(at, list.length), 0, c);
	await write(list);
}

export function setCollectionShare(id: string, share: CollectionShare | null): Promise<void> {
	return inTurn(async () => {
		await write((await listCollections()).map((c) => (c.id === id ? { ...c, share } : c)));
	});
}

/** Changes one after another: each reads what the one before wrote. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
	const run = queue.then(fn, fn);
	queue = run.catch(() => {});
	return run;
}

export function setShareOptions(id: string, shareFields: ShareOptions): Promise<void> {
	return inTurn(async () => {
		await write((await listCollections()).map((c) => (c.id === id ? { ...c, shareFields } : c)));
	});
}
