import { bareTitle, type SourceReview } from '#lib/review-sources.js';
import type { Book } from '#lib/db/schema.js';
import { apiUrl } from '#lib/api-base.js';
import { AiError, ask, PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
import { getAiConfig, NoAiProviderError, readyProviders, type AiConfig } from '#lib/ai/analyze.js';
import { FETCH_TIMEOUT_MS } from '#lib/lookup/providers.js';

export type ReviewBook = Pick<Book, 'title' | 'subtitle' | 'authors' | 'isbn13'> &
	Partial<Pick<Book, 'workKey' | 'publisher' | 'language'>>;

export { bareTitle };

export interface ReviewLink {
	id: string;
	name: string;
	url: string;
}

/**
 * Sites to read reviews on, each opened at a search for the book. None of them offers
 * reviews to apps, so these are links. Searches use the ISBN where the site finds books by
 * it, otherwise the title and first author.
 */
export function reviewLinks(b: ReviewBook): ReviewLink[] {
	const title = bareTitle(b.title);
	if (!title && !b.isbn13) return [];
	const enc = encodeURIComponent;
	const named = [title, b.authors[0] ?? ''].filter(Boolean).join(' ');
	const byIsbn = b.isbn13 ?? named;
	const links: ReviewLink[] = [
		{
			id: 'goodreads',
			name: 'Goodreads',
			url: `https://www.goodreads.com/search?q=${enc(byIsbn)}`
		},
		{
			id: 'amazon',
			name: 'Amazon',
			url: `https://www.amazon.com/s?k=${enc(byIsbn)}&i=stripbooks`
		},
		{
			id: 'google-books',
			name: 'Google Books',
			url: b.isbn13
				? `https://books.google.com/books?vid=ISBN${b.isbn13}`
				: `https://www.google.com/search?tbm=bks&q=${enc(named)}`
		}
	];
	if (title) {
		links.push(
			{
				id: 'booktrust',
				name: 'BookTrust',
				url: `https://www.booktrust.org.uk/search/?q=${enc(title)}&isBook=true`
			},
			{
				id: 'commonsense',
				name: 'Common Sense',
				url: `https://www.commonsensemedia.org/search/${enc(title)}`
			},
			{
				id: 'web',
				name: 'Google',
				url: `https://www.google.com/search?q=${enc(`${named} review`)}`
			}
		);
	}
	return links;
}

export interface Rating {
	average: number;
	count: number;
}

/** Open Library's reader rating for a work, or null when nobody has rated it. */
export async function fetchOpenLibraryRating(
	workKey: string,
	fetchFn: typeof fetch = fetch
): Promise<Rating | null> {
	const res = await fetchFn(
		`https://openlibrary.org/works/${encodeURIComponent(workKey)}/ratings.json`,
		{
			signal: AbortSignal.timeout(FETCH_TIMEOUT_MS)
		}
	);
	if (!res.ok) return null;
	const data = (await res.json()) as { summary?: { average?: unknown; count?: unknown } };
	const average = Number(data.summary?.average);
	const count = Number(data.summary?.count);
	return count > 0 && average > 0 ? { average, count } : null;
}

export interface ReviewSource {
	site: string;
	url: string;
	/** Out of 5; null when the site gives none. */
	rating: number | null;
	ratingCount: number | null;
	says: string;
}

export interface ReviewSummary {
	overall: string;
	praise: string[];
	criticism: string[];
	/** Suggested reader age, for children's books; empty otherwise. */
	ages: string;
	sources: ReviewSource[];
	provider: ProviderId;
	checkedAt: number;
}

const LANGUAGES: Record<string, string> = { en: 'English', id: 'Indonesian (Bahasa Indonesia)' };

export function buildReviewPrompt(b: ReviewBook, locale: string): string {
	const lines = [
		['Title', [b.title, b.subtitle].filter(Boolean).join(': ')],
		['Authors', b.authors.join(', ')],
		['ISBN', b.isbn13 ?? ''],
		['Publisher', b.publisher ?? ''],
		['Language', b.language ?? '']
	]
		.filter(([, v]) => v)
		.map(([k, v]) => `- ${k}: ${v}`)
		.join('\n');
	return `Someone wants to know what reviewers and readers think of this book, for example before buying it.
Search the web for reviews of it: Goodreads, Amazon, BookTrust, Common Sense Media, Kirkus, newspapers, blogs, bookstores, and sites in the book's own language.

Book:
${lines}

Reply with only a JSON object, nothing else:
{"overall": "2-4 sentences", "praise": ["..."], "criticism": ["..."], "ages": "", "sources": [{"site": "Goodreads", "url": "https://...", "rating": 4.2, "ratingCount": 1234, "says": "1-2 sentences"}]}

Rules:
- Write overall, praise, criticism, ages and says in ${LANGUAGES[locale] ?? 'English'}.
- Only report what you actually found for this book. Never invent a review, rating, quote or URL. Each source must be a page you found, with its real URL.
- rating: the site's average out of 5 (convert other scales), or null. ratingCount: the number of ratings, or null.
- praise and criticism: up to 4 short points each, from what reviewers say.
- ages: the reader age that reviewers or the publisher suggest, if it is a children's or young adult book (for example "3-6"); otherwise an empty string.
- Up to 6 sources, the most useful first.
- If you find no reviews, say so in overall and leave the lists empty.`;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const list = (v: unknown, max: number) =>
	(Array.isArray(v) ? v : []).map(str).filter(Boolean).slice(0, max);

function webUrl(v: unknown): string | null {
	try {
		const u = new URL(str(v));
		return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
	} catch {
		return null;
	}
}

export function parseReviews(text: string, provider: ProviderId, now = Date.now()): ReviewSummary {
	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start < 0 || end <= start) throw new AiError('the reply had no JSON');
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
	} catch {
		throw new AiError('the reply was not valid JSON');
	}
	const sources = (Array.isArray(data.sources) ? data.sources : [])
		.map((s: Record<string, unknown>): ReviewSource | null => {
			const url = webUrl(s?.url);
			if (!url) return null;
			const rating = num(s.rating);
			const count = num(s.ratingCount);
			return {
				site: str(s.site) || new URL(url).hostname.replace(/^www\./, ''),
				url,
				rating: rating !== null && rating > 0 && rating <= 5 ? Math.round(rating * 10) / 10 : null,
				ratingCount: count !== null && count > 0 ? Math.round(count) : null,
				says: str(s.says)
			};
		})
		.filter((s): s is ReviewSource => s !== null)
		.slice(0, 6);
	const overall = str(data.overall);
	if (!overall && sources.length === 0) throw new AiError('the reply was empty');
	return {
		overall,
		praise: list(data.praise, 4),
		criticism: list(data.criticism, 4),
		ages: str(data.ages),
		sources,
		provider,
		checkedAt: now
	};
}

export interface ReviewDeps {
	ask: typeof ask;
	config: () => Promise<AiConfig>;
}

const defaultDeps: ReviewDeps = { ask, config: getAiConfig };

/**
 * Asks the first working provider (in the user's order) to search the web for reviews and
 * sum them up. Throws NoAiProviderError without a key, or AiError with each failure.
 */
export async function summarizeReviews(
	b: ReviewBook,
	locale: string,
	deps: ReviewDeps = defaultDeps
): Promise<ReviewSummary> {
	const config = await deps.config();
	const providers = readyProviders(config);
	if (providers.length === 0) throw new NoAiProviderError();
	const prompt = buildReviewPrompt(b, locale);
	const failures: string[] = [];
	for (const p of providers) {
		try {
			const text = await deps.ask(
				p,
				config.keys[p]!.trim(),
				(config.models[p] ?? '').trim(),
				prompt,
				{ search: true }
			);
			return parseReviews(text, p);
		} catch (e) {
			failures.push(`${PROVIDER_LABELS[p]}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	throw new AiError(failures.join(' · '));
}

/** Summaries are kept on this device only, so opening the sheet again costs nothing. */
const CACHE_PREFIX = 'bookshelf:reviews:';

export function reviewCacheKey(b: ReviewBook): string {
	return b.isbn13 ?? `${bareTitle(b.title)}|${b.authors[0] ?? ''}`.toLowerCase();
}

export function loadReviews(key: string): ReviewSummary | null {
	try {
		const raw = localStorage.getItem(CACHE_PREFIX + key);
		return raw ? (JSON.parse(raw) as ReviewSummary) : null;
	} catch {
		return null;
	}
}

export function saveReviews(key: string, r: ReviewSummary): void {
	try {
		localStorage.setItem(CACHE_PREFIX + key, JSON.stringify(r));
	} catch {
		// storage full or unavailable: the summary still shows now
	}
}

export type { SourceReview };

const SITE_PREFIX = 'bookshelf:siteReviews2:';
/** Kept on the device this long before asking again. */
const SITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Reviews from the review sites' own pages, read by the app's server (worker/index.ts),
 * since the browser may not read those pages itself.
 */
export async function fetchSiteReviews(
	b: ReviewBook,
	fetchFn: typeof fetch = fetch
): Promise<SourceReview[]> {
	const params = new URLSearchParams({
		// Bumped when the answer changes shape or gains a source, so cached answers renew.
		v: '2',
		title: b.title,
		author: b.authors[0] ?? '',
		isbn: b.isbn13 ?? ''
	});
	const res = await fetchFn(apiUrl(`/api/reviews?${params}`), {
		signal: AbortSignal.timeout(FETCH_TIMEOUT_MS * 2)
	});
	if (!res.ok) throw new Error(`HTTP ${res.status}`);
	const data = (await res.json()) as { reviews?: SourceReview[] };
	return Array.isArray(data.reviews) ? data.reviews : [];
}

export function loadSiteReviews(key: string, now = Date.now()): SourceReview[] | null {
	try {
		const raw = localStorage.getItem(SITE_PREFIX + key);
		if (!raw) return null;
		const { at, reviews } = JSON.parse(raw) as { at: number; reviews: SourceReview[] };
		return now - at < SITE_TTL_MS ? reviews : null;
	} catch {
		return null;
	}
}

export function saveSiteReviews(key: string, reviews: SourceReview[], now = Date.now()): void {
	try {
		localStorage.setItem(SITE_PREFIX + key, JSON.stringify({ at: now, reviews }));
	} catch {
		// storage full or unavailable
	}
}

const inFlight = new Map<string, Promise<SourceReview[]>>();

/**
 * Site reviews for a book: from this device if fetched in the last week, otherwise asked
 * once (callers asking at the same time share the request) and kept.
 */
export function getSiteReviews(b: ReviewBook): Promise<SourceReview[]> {
	const key = reviewCacheKey(b);
	const cached = loadSiteReviews(key);
	if (cached) return Promise.resolve(cached);
	let p = inFlight.get(key);
	if (!p) {
		p = fetchSiteReviews(b)
			.then((r) => {
				saveSiteReviews(key, r);
				return r;
			})
			.finally(() => inFlight.delete(key));
		inFlight.set(key, p);
	}
	return p;
}

/** Goodreads' reader rating among site reviews, for showing next to the Reviews button. */
export function goodreadsRating(reviews: SourceReview[] | null): number | null {
	return reviews?.find((r) => r.source === 'goodreads')?.userRating ?? null;
}
