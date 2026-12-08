import type { Book } from '#lib/db/schema.js';
import { authorKey, similarity, titleKey } from '#lib/duplicates.js';
import { CURRENCIES } from '#lib/currencies.js';
import { parseIsbn } from '#lib/isbn.js';
import { findRelated, type Related } from '#lib/related.js';
import {
	getAiConfig,
	NoAiProviderError,
	readyProviders,
	topicVocabulary,
	type AiConfig
} from './analyze.js';
import { AiError, ask, PROVIDER_LABELS, type AskImage, type ProviderId } from './providers.js';

/** What the AI read from photos of a book. */
export interface Identified {
	title: string;
	subtitle: string;
	authors: string[];
	/** Only when the ISBN is printed in a photo; models guess ISBNs wrongly from memory. */
	isbn13: string | null;
	/** Publisher, date, pages and price: only as printed (a copyright page has them). */
	publisher: string;
	publishedDate: string;
	pageCount: number | null;
	price: number | null;
	/** ISO 4217, set only with a price. */
	currency: string;
	language: string;
	originalTitle: string;
	summary: string;
	topics: string[];
}

export function buildIdentifyPrompt(vocabulary: string[]): string {
	return `These are photos of one book: the front or back cover, the spine, the copyright or catalogue page (for example "Katalog Dalam Terbitan"), or a screenshot from an online shop. Someone is cataloguing the book, or checking whether they already own it before buying it. It may be privately published or for internal use, so it may not exist online: read what is printed.

Reply with only a JSON object, nothing else:
{"title": "", "subtitle": "", "authors": [], "isbn": "", "publisher": "", "publishedDate": "", "pageCount": null, "price": null, "currency": "", "language": "", "originalTitle": "", "summary": "", "topics": []}

Rules:
- title, subtitle, authors: exactly as printed, in the book's own language and spelling. Authors are people's names only (writers, or editors when there is no writer), not "foreword by", translators or the publisher.
- isbn: only if an ISBN or an EAN barcode number starting with 978 or 979 is readable in a photo; otherwise "". Never guess one. If photos disagree, prefer the copyright page.
- publisher, publishedDate, pageCount: only as printed in the photos, otherwise "" or null. publishedDate as YYYY, YYYY-MM or YYYY-MM-DD (the latest printing's year is fine). pageCount: the number of numbered pages as a whole number (for "xii + 280 hlm." give 280).
- price and currency: only if a price is printed in a photo (for example "Harga Rp 89.000" or "$24.99"): the amount as a plain number (89000, 24.99) and the ISO 4217 code ("IDR", "USD"); otherwise null and "".
- language: the book's language as an ISO 639-1 code, for example "en" or "id".
- originalTitle: if this edition is a translation and you know the original work, its title in the original language; otherwise "".
- summary: 1-2 sentences in English on what the book is about, from what you know of it; "" if you don't know the book.
- topics: 3 to 8 short English phrases in lowercase, 1-3 words each, about the subject matter (for example "habits", "parenting", "islamic history"). No genre or marketing labels such as "fiction" or "bestseller". [] if you can't tell.
- If the photos show no book or the title can't be read, reply {"title": ""}.${
		vocabulary.length
			? `\n- These topics are already used on the shelf. Reuse them, spelled exactly the same, whenever they fit: ${vocabulary.join(', ')}`
			: ''
	}`;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Thrown when the reply was readable but named no book. */
export class NotABookError extends Error {
	constructor() {
		super('No book found in the photo');
		this.name = 'NotABookError';
	}
}

export function parseIdentified(text: string): Identified {
	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start < 0 || end <= start) throw new AiError('the reply had no JSON');
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
	} catch {
		throw new AiError('the reply was not valid JSON');
	}
	const title = str(data.title);
	if (!title) throw new NotABookError();
	const list = (v: unknown) => (Array.isArray(v) ? v.map(str).filter(Boolean) : []);
	const num = (v: unknown) => {
		const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v.trim()) : NaN;
		return Number.isFinite(n) && n > 0 ? n : null;
	};
	const pages = num(data.pageCount);
	const price = num(data.price);
	const currency = str(data.currency).toUpperCase();
	const date = str(data.publishedDate);
	return {
		title,
		subtitle: str(data.subtitle),
		authors: list(data.authors).filter((a, i, all) => all.indexOf(a) === i),
		isbn13: parseIsbn(str(data.isbn))?.isbn13 ?? null,
		publisher: str(data.publisher),
		publishedDate: /^\d{4}(-\d{2}(-\d{2})?)?$/.test(date) ? date : '',
		pageCount: pages !== null && Number.isInteger(pages) && pages < 100_000 ? pages : null,
		...(price !== null && CURRENCIES.includes(currency)
			? { price, currency }
			: { price: null, currency: '' }),
		language: str(data.language).toLowerCase().slice(0, 8),
		originalTitle: str(data.originalTitle),
		summary: str(data.summary),
		topics: list(data.topics)
			.map((t) => t.toLowerCase())
			.filter((t) => t.length <= 40)
			.filter((t, i, all) => all.indexOf(t) === i)
			.slice(0, 8)
	};
}

export interface IdentifyDeps {
	ask: typeof ask;
	config: () => Promise<AiConfig>;
}

const defaultDeps: IdentifyDeps = { ask, config: getAiConfig };

/**
 * Asks the first working provider (in the user's order) which book the photos show. No web
 * search: it answers in seconds and reads what is printed. Throws NoAiProviderError
 * without a key, NotABookError when no provider found a book, or AiError with each failure.
 */
export async function identifyBook(
	images: AskImage[],
	shelf: Pick<Book, 'aiTopics' | 'deletedAt'>[],
	deps: IdentifyDeps = defaultDeps
): Promise<{ provider: ProviderId; book: Identified }> {
	const config = await deps.config();
	const providers = readyProviders(config);
	if (providers.length === 0) throw new NoAiProviderError();
	const prompt = buildIdentifyPrompt(topicVocabulary(shelf));
	const failures: string[] = [];
	let notABook = false;
	for (const p of providers) {
		try {
			const text = await deps.ask(
				p,
				config.keys[p]!.trim(),
				(config.models[p] ?? '').trim(),
				prompt,
				{ search: false, images }
			);
			return { provider: p, book: parseIdentified(text) };
		} catch (e) {
			// "No book here" is an answer, not a failure: another provider won't see more.
			if (e instanceof NotABookError) {
				notABook = true;
				break;
			}
			failures.push(`${PROVIDER_LABELS[p]}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	if (notABook) throw new NotABookError();
	throw new AiError(failures.join(' · '));
}

/** Title and author spellings on a cover differ a little from the catalogue's. */
const SAME_TITLE = 0.85;
const SAME_AUTHOR = 0.8;

/** "atomic habits" in "atomic habits edisi bahasa indonesia"; too loose for one-word titles. */
function startsWithTitle(a: string, b: string): boolean {
	const [short, long] = a.length <= b.length ? [a, b] : [b, a];
	return short.includes(' ') && short.length >= 8 && long.startsWith(short + ' ');
}

function sameTitle(found: Identified, b: Book, authorsKnown: boolean): boolean {
	const keys = [titleKey(found.title), titleKey(`${found.title} ${found.subtitle}`)];
	const theirs = [b.titleKey, titleKey(`${b.title} ${b.subtitle}`)];
	return keys.some((k) =>
		theirs.some((o) => similarity(k, o) >= SAME_TITLE || (authorsKnown && startsWithTitle(k, o)))
	);
}

/** null: one side has no authors, so they can't tell the books apart. */
function sameAuthor(found: Identified, b: Book): boolean | null {
	const mine = found.authors.map(authorKey).filter(Boolean);
	if (mine.length === 0 || b.authorKeys.length === 0) return null;
	return mine.some((a) => b.authorKeys.some((o) => similarity(a, o) >= SAME_AUTHOR));
}

function isCopy(found: Identified, b: Book): boolean {
	if (found.isbn13 !== null && b.isbn13 === found.isbn13) return true;
	if (!b.title) return false;
	const author = sameAuthor(found, b);
	return author !== false && sameTitle(found, b, author === true);
}

export interface ShelfMatch<T extends Book> {
	/** Copies of this book already on the shelf. */
	owned: T[];
	/** Other editions, translations and books on the same topics. */
	related: Related<T>[];
}

export function matchShelf<T extends Book>(found: Identified, shelf: T[]): ShelfMatch<T> {
	const live = shelf.filter((b) => b.deletedAt === null);
	const owned = live.filter((b) => isCopy(found, b));
	const ownedIds = new Set(owned.map((b) => b.id));
	const related = findRelated(
		{
			id: '',
			deletedAt: null,
			isbn13: found.isbn13,
			title: found.title,
			titleKey: titleKey(found.title),
			categories: [],
			workKey: null,
			originalTitle: found.originalTitle,
			subjects: [],
			aiTopics: found.topics
		},
		live
	).filter((r) => !ownedIds.has(r.book.id));
	return { owned, related };
}
