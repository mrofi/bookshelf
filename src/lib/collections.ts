import type { ThemeChoice } from '#lib/theme.js';
import { getSetting, setSetting, type SettingReader } from '#lib/db/settings.js';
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
	/** When it last changed: a family library keeps the later of two changes. */
	updatedAt?: number;
	/** Deleted: kept as a marker so other phones in a family library delete it too. */
	deletedAt?: number | null;
	/** What its shared page shows (default: DEFAULT_SHARE_FIELDS, no labels). */
	shareFields?: ShareOptions;
}

export interface ShareOptions {
	fields: ShareField[];
	/** Labels (by id) shown when 'labels' is among the fields. */
	labelIds: string[];
	/** The page's colours; the default (Bookshelf) when left out. */
	theme?: ThemeChoice;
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
		filters: withoutEmptyRanges({ ...NO_FILTERS, ...(v.filters ?? {}) }),
		sort: v.sort ?? 'added',
		dir: v.dir === 'asc' ? 'asc' : 'desc'
	};
}

/** Number ranges with no bound are the same as none. */
function withoutEmptyRanges(f: FilterSet): FilterSet {
	const numbers = Object.fromEntries(
		Object.entries(f.numbers ?? {}).filter(([, r]) => r && (r.min !== null || r.max !== null))
	);
	return { ...f, numbers };
}

/** JSON with every object's keys in order, so equal filters compare equal. */
const stable = (v: unknown): string =>
	JSON.stringify(v, (_k, x: unknown) =>
		x && typeof x === 'object' && !Array.isArray(x)
			? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
			: x
	);

export function sameView(a: LibraryView, b: LibraryView): boolean {
	const x = normalizeView(a);
	const y = normalizeView(b);
	return (
		x.text.trim() === y.text.trim() &&
		x.sort === y.sort &&
		x.dir === y.dir &&
		stable(x.filters) === stable(y.filters)
	);
}

/** Every collection, deleted ones included (see `deletedAt`). */
export async function allCollections(read: SettingReader = getSetting): Promise<Collection[]> {
	const list = await read<Collection[]>(KEY, []);
	return (Array.isArray(list) ? list : [])
		.filter((c) => c && typeof c.id === 'string' && typeof c.name === 'string')
		.map((c) => ({ ...c, ...normalizeView(c) }));
}

export async function listCollections(read: SettingReader = getSetting): Promise<Collection[]> {
	return (await allCollections(read)).filter((c) => !c.deletedAt);
}

async function write(list: Collection[]): Promise<void> {
	await setSetting(KEY, JSON.parse(JSON.stringify(list)) as Collection[]);
}

/** Changes one collection, stamping when. */
async function change(id: string, fn: (c: Collection) => Collection): Promise<void> {
	const now = Date.now();
	await write(
		(await allCollections()).map((c) => (c.id === id ? { ...fn(c), updatedAt: now } : c))
	);
}

export async function createCollection(name: string, view: LibraryView): Promise<Collection> {
	const now = Date.now();
	const c: Collection = {
		id: crypto.randomUUID(),
		name: name.trim(),
		createdAt: now,
		updatedAt: now,
		deletedAt: null,
		...normalizeView(view)
	};
	await write([...(await allCollections()), c]);
	return c;
}

export async function renameCollection(id: string, name: string): Promise<void> {
	await change(id, (c) => ({ ...c, name: name.trim() }));
}

/** Saves the current filters into an existing collection. */
export async function updateCollection(id: string, view: LibraryView): Promise<void> {
	await change(id, (c) => ({ ...c, ...normalizeView(view) }));
}

/** Returns the removed collection and its place among the shown ones, for undo. */
export async function deleteCollection(id: string): Promise<{ c: Collection; at: number } | null> {
	const shown = await listCollections();
	const at = shown.findIndex((c) => c.id === id);
	if (at < 0) return null;
	await change(id, (c) => ({ ...c, deletedAt: Date.now() }));
	return { c: shown[at]!, at };
}

export async function restoreCollection(c: Collection, at: number): Promise<void> {
	const all = (await allCollections()).filter((x) => x.id !== c.id);
	const shown = all.filter((x) => !x.deletedAt);
	// Back in its place among the shown ones.
	const before = shown[at];
	const index = before ? all.indexOf(before) : all.length;
	all.splice(index, 0, { ...c, deletedAt: null, updatedAt: Date.now() });
	await write(all);
}

export function setCollectionShare(id: string, share: CollectionShare | null): Promise<void> {
	return inTurn(async () => {
		await change(id, (c) => ({ ...c, share }));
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
		await change(id, (c) => ({ ...c, shareFields }));
	});
}
