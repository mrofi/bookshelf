import type { Book } from '#lib/db/schema.js';
import { normalize, similarity, titleKey } from '#lib/duplicates.js';

export type RelatedBook = Pick<
	Book,
	| 'id'
	| 'deletedAt'
	| 'isbn13'
	| 'title'
	| 'titleKey'
	| 'categories'
	| 'workKey'
	| 'originalTitle'
	| 'subjects'
	| 'aiTopics'
>;

export type RelatedKind = 'same' | 'translation' | 'topic';

export interface Related<T extends RelatedBook = RelatedBook> {
	book: T;
	kind: RelatedKind;
	/** Shared topics (display form), for kind 'topic'. */
	topics: string[];
}

/** Topics two books of any kind could share: they say nothing about the content. */
const GENERIC = new Set([
	'fiction',
	'nonfiction',
	'non fiction',
	'general',
	'juvenile literature',
	'juvenile fiction',
	'juvenile nonfiction',
	'young adult fiction',
	'literature',
	'accessible book',
	'protected daisy',
	'in library',
	'lending library',
	'large type books',
	'new york times bestseller',
	'new york times reviewed',
	'bestsellers',
	'english language',
	'english language materials',
	'textbooks',
	'popular works',
	'reading level grade',
	'books',
	'others',
	'other'
]);

/** Subject strings → topic keys (with a display form), generic ones left out. */
export function topicsOf(
	book: Pick<Book, 'subjects' | 'categories'> & Partial<Pick<Book, 'aiTopics'>>
): Map<string, string> {
	const out = new Map<string, string>();
	for (const raw of [
		...(book.aiTopics ?? []),
		...(book.subjects ?? []),
		...(book.categories ?? [])
	]) {
		// Machine tags such as "nyt:combined-print=2018-11-04" or "collectionID:…".
		if (/^[\w-]+:/.test(raw)) continue;
		// "SELF-HELP / Personal Growth / General." and "Habit -- Psychology" hold several topics.
		for (const part of raw.split(/\s*(?:\/|--|;)\s*/)) {
			const display = part.replace(/[.\s]+$/, '').trim();
			const key = normalize(display);
			if (key.length < 3 || GENERIC.has(key) || /^\d+$/.test(key)) continue;
			if (!out.has(key)) out.set(key, display);
		}
	}
	return out;
}

/** Topics two books must share before they count as being about the same thing. */
export const MIN_SHARED_TOPICS = 2;
const TITLE_MATCH = 0.9;
const MAX_RELATED = 8;
const RANK: Record<RelatedKind, number> = { same: 0, translation: 1, topic: 2 };

function titleMatches(a: string, b: string): boolean {
	return !!a && !!b && similarity(a, b) >= TITLE_MATCH;
}

/** One is a translation of the other, or both translate the same original. */
function isTranslation(a: RelatedBook, b: RelatedBook): boolean {
	const ao = titleKey(a.originalTitle ?? '');
	const bo = titleKey(b.originalTitle ?? '');
	return titleMatches(ao, b.titleKey) || titleMatches(bo, a.titleKey) || titleMatches(ao, bo);
}

/**
 * Books on the shelf related to `book`: the same work (another edition or translation),
 * a translation by title, or at least MIN_SHARED_TOPICS shared topics. Copies with the
 * same ISBN are left to duplicate detection.
 */
export function findRelated<T extends RelatedBook>(book: RelatedBook, shelf: T[]): Related<T>[] {
	const mine = topicsOf(book);
	const out: Related<T>[] = [];
	for (const other of shelf) {
		if (other.id === book.id || other.deletedAt !== null) continue;
		if (book.isbn13 && other.isbn13 === book.isbn13) continue;
		if (book.workKey && other.workKey === book.workKey) {
			out.push({ book: other, kind: 'same', topics: [] });
			continue;
		}
		if (isTranslation(book, other)) {
			out.push({ book: other, kind: 'translation', topics: [] });
			continue;
		}
		if (mine.size === 0) continue;
		const shared = [...topicsOf(other).keys()].filter((k) => mine.has(k));
		if (shared.length >= MIN_SHARED_TOPICS)
			out.push({ book: other, kind: 'topic', topics: shared.map((k) => mine.get(k)!) });
	}
	return out
		.sort((a, b) => RANK[a.kind] - RANK[b.kind] || b.topics.length - a.topics.length)
		.slice(0, MAX_RELATED);
}
