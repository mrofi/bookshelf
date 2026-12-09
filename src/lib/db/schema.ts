import { htmlToText, looksLikeHtml } from '#lib/html-text.js';
import { watchTransactions } from './tx-watch.js';
import Dexie, { type EntityTable } from 'dexie';

export type LookupStatus = 'none' | 'pending' | 'found' | 'not_found' | 'manual';

export type ReadingStatus = 'none' | 'reading' | 'finished';

/** A page the reader marked, with an optional note and photo (a Photo of kind 'bookmark'). */
export interface Bookmark {
	id: string;
	page: number | null;
	note: string;
	photoId: string | null;
	createdAt: number;
	updatedAt: number;
}

export interface Book {
	id: string;
	createdAt: number;
	updatedAt: number;
	deletedAt: number | null;
	isbn13: string | null;
	isbn10: string | null;
	title: string;
	subtitle: string;
	authors: string[];
	publisher: string;
	publishedDate: string;
	pageCount: number | null;
	language: string;
	description: string;
	categories: string[];
	coverUrl: string | null;
	coverBlobId: string | null;
	price: number | null;
	currency: string;
	purchaseDate: string | null;
	labels: Record<string, string[]>;
	tags: string[];
	note: string;
	photoIds: string[];
	lookupStatus: LookupStatus;
	duplicateDismissedWith: string[];
	titleKey: string;
	authorKeys: string[];
	/** Open Library work id (e.g. "OL17930368W"): shared by a book's editions and translations. */
	workKey: string | null;
	/** "Translation of" title from Open Library, when this edition is a translation. */
	originalTitle: string;
	/** Topics from Open Library's work record (raw; see related.ts for matching). */
	subjects: string[];
	/** When the work details were fetched (null = not yet; refetched after an ISBN change). */
	workCheckedAt: number | null;
	/** "Check similar": what an AI found about the book on the web. */
	aiSummary: string;
	/** Short English topics from the AI, matched like `subjects`. */
	aiTopics: string[];
	/** When the AI last checked this book (null = never). */
	aiCheckedAt: number | null;
	/** Which provider answered ('gemini', 'claude', 'openai', 'openrouter'). */
	aiProvider: string;
	readingStatus: ReadingStatus;
	/** The last page read. */
	currentPage: number | null;
	readingStartedAt: number | null;
	readingFinishedAt: number | null;
	/** When the page or a bookmark last changed; orders the Reading list. */
	lastReadAt: number | null;
	bookmarks: Bookmark[];
	/** Who the book belongs to: Person ids (see people.ts); empty or absent = no one. */
	ownerIds?: string[];
	/**
	 * Before a book could have several owners: one Person's id. Still read (books saved or
	 * synced then); written as null with ownerIds. Use ownersOf().
	 */
	ownerId?: string | null;
	/** Number labels' values: label id → number (absent = none). */
	numbers?: Record<string, number>;
}

export interface Photo {
	id: string;
	bookId: string;
	/** 'bookmark' photos belong to a bookmark, not the book's gallery. */
	kind: 'photo' | 'cover' | 'bookmark';
	blob: Blob;
	thumbBlob: Blob;
	createdAt: number;
	updatedAt: number;
	deletedAt: number | null;
}

/** What a number label adds up to in the library's summary line. */
export type NumberSummary = 'none' | 'sum' | 'average';

export interface Label {
	id: string;
	name: string;
	multiple: boolean;
	/** 'choice' (absent on older labels): values to pick. 'number': each book has a number. */
	kind?: 'choice' | 'number';
	/** Number labels: shown in the library's (and a collection's) summary line. */
	summary?: NumberSummary;
	order: number;
	createdAt: number;
	updatedAt: number;
	deletedAt: number | null;
}

export interface LabelValue {
	id: string;
	labelId: string;
	name: string;
	order: number;
	createdAt: number;
	updatedAt: number;
	deletedAt: number | null;
}

export interface Setting {
	key: string;
	value: unknown;
	/** Set on settings a family library shares (see sync/family.svelte.ts). */
	updatedAt?: number;
}

export class BookshelfDB extends Dexie {
	books!: EntityTable<Book, 'id'>;
	photos!: EntityTable<Photo, 'id'>;
	labels!: EntityTable<Label, 'id'>;
	labelValues!: EntityTable<LabelValue, 'id'>;
	settings!: EntityTable<Setting, 'key'>;

	constructor() {
		super('bookshelf');
		this.version(1).stores({
			books: 'id, isbn13, updatedAt, deletedAt, *tags, titleKey',
			photos: 'id, bookId',
			labels: 'id, order',
			labelValues: 'id, labelId',
			settings: 'key'
		});
		// v2: descriptions fetched by Google volume id were saved as raw HTML.
		this.version(2).upgrade(async (tx) => {
			const now = Date.now();
			await tx
				.table<Book, string>('books')
				.toCollection()
				.modify((b) => {
					if (b.description && looksLikeHtml(b.description)) {
						b.description = htmlToText(b.description);
						b.updatedAt = now;
					}
				});
		});
		// v3: work details for "Related on your shelf", filled in later by the lookup queue.
		this.version(3).upgrade(async (tx) => {
			await tx
				.table<Book, string>('books')
				.toCollection()
				.modify((b) => {
					b.workKey ??= null;
					b.originalTitle ??= '';
					b.subjects ??= [];
					b.workCheckedAt ??= null;
				});
		});
		// v4: "Check similar" (AI) results; filled only when the user asks.
		this.version(4).upgrade(async (tx) => {
			await tx
				.table<Book, string>('books')
				.toCollection()
				.modify((b) => {
					b.aiSummary ??= '';
					b.aiTopics ??= [];
					b.aiCheckedAt ??= null;
					b.aiProvider ??= '';
				});
		});
		// v5: reading progress and bookmarks.
		this.version(5).upgrade(async (tx) => {
			await tx
				.table<Book, string>('books')
				.toCollection()
				.modify((b) => {
					withReadingDefaults(b);
				});
		});
	}
}

export const db = new BookshelfDB();
watchTransactions(db);

/** A book's owners (person ids), whichever way it was saved. */
export function ownersOf(b: Pick<Book, 'ownerIds' | 'ownerId'>): string[] {
	return b.ownerIds ?? (b.ownerId ? [b.ownerId] : []);
}

/** Fills the reading fields on books from before v5 (or from older backups). */
export function withReadingDefaults<T extends Partial<Book>>(b: T): T {
	b.readingStatus ??= 'none';
	b.currentPage ??= null;
	b.readingStartedAt ??= null;
	b.readingFinishedAt ??= null;
	b.lastReadAt ??= null;
	b.bookmarks ??= [];
	return b;
}
