/**
 * Reads reviews from review sites' own book pages, and Goodreads' reader rating from the
 * JSON its own search box uses. Runs on the server (the Worker in
 * worker/index.ts, and the dev server), because browsers may not read other sites' pages.
 * No imports: the Worker bundles this file on its own.
 *
 * Only sites that serve their pages to ordinary requests and whose robots.txt allows
 * book pages. Goodreads' book pages answer automated requests with a bot challenge, so
 * only its search-box JSON is used; Amazon is not here.
 */

export type SourceId = 'goodreads' | 'booktrust' | 'commonsense';

export interface SourceReview {
	source: SourceId;
	site: string;
	url: string;
	/** The book's title as the site names it, to show which book was matched. */
	title: string;
	/** The site's own rating out of 5, or null. */
	rating: number | null;
	/** Readers' (or parents') average out of 5, and how many rated. */
	userRating: number | null;
	userRatingCount: number | null;
	/** Suggested reader age as the site gives it ("3+", "1 to 5"). */
	age: string;
	/** A one-line verdict, when the site has one. */
	verdict: string;
	/** The start of the review, cut at a sentence. */
	excerpt: string;
}

export interface ReviewQuery {
	title: string;
	author: string;
	isbn: string;
}

/** How much of a review to show; the rest is on the site. */
export const EXCERPT_CHARS = 420;

const ENTITIES: Record<string, string> = {
	amp: '&',
	lt: '<',
	gt: '>',
	quot: '"',
	apos: "'",
	nbsp: ' ',
	hellip: '…',
	mdash: '—',
	ndash: '–',
	rsquo: '’',
	lsquo: '‘',
	rdquo: '”',
	ldquo: '“'
};

export function decodeEntities(s: string): string {
	return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
		if (e[0] === '#') {
			const code =
				e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
			return Number.isFinite(code) ? String.fromCodePoint(code) : m;
		}
		return ENTITIES[e.toLowerCase()] ?? m;
	});
}

/** HTML → plain text, paragraphs kept apart by a blank line. */
export function htmlText(html: string): string {
	return decodeEntities(
		html
			.replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
			.replace(/<\/p>|<br\s*\/?>/gi, '\n\n')
			.replace(/<[^>]+>/g, ' ')
	)
		.split(/\n{2,}/)
		.map((p) =>
			p
				.replace(/\s+/g, ' ')
				.replace(/ ([,.;:!?)])/g, '$1')
				.trim()
		)
		.filter(Boolean)
		.join('\n\n');
}

/** The first sentences that fit in `max` characters. */
export function excerpt(text: string, max = EXCERPT_CHARS): string {
	const t = text.trim();
	if (t.length <= max) return t;
	const cut = t.slice(0, max + 1);
	let end = -1;
	for (const m of cut.matchAll(/[.!?…](?=\s)/g)) end = m.index;
	if (end > max * 0.4) return cut.slice(0, end + 1).trimEnd();
	return cut.slice(0, cut.lastIndexOf(' ')).trimEnd() + '…';
}

export function fold(s: string): string {
	return s
		.normalize('NFKD')
		.replace(/\p{M}/gu, '')
		.toLowerCase()
		.replace(/[’']/g, '')
		.replace(/[^\p{L}\p{N}]+/gu, ' ')
		.trim();
}

export function slugify(s: string): string {
	return fold(s.replace(/&/g, ' and ')).replace(/ /g, '-');
}

/** "The Gruffalo: A Picture Book" → "The Gruffalo" */
export function bareTitle(title: string): string {
	return title.split(/\s[:(\[]|[:(\[]/)[0]!.trim();
}

/** Page slugs to try, most likely first. */
export function slugsFor(title: string): string[] {
	return [...new Set([slugify(bareTitle(title)), slugify(title)])].filter(Boolean);
}

/** The page is about the asked book: the title agrees and so does the author, if known. */
export function sameBook(
	q: ReviewQuery,
	page: { title: string; authors: string; isbns?: string[] }
): boolean {
	if (q.isbn && page.isbns?.includes(q.isbn)) return true;
	const a = fold(bareTitle(q.title));
	const b = fold(bareTitle(page.title));
	if (!a || !b || !(a === b || a.startsWith(b + ' ') || b.startsWith(a + ' '))) return false;
	if (!q.author.trim()) return true;
	// Surnames are the most reliable part across spellings ("J. Donaldson", "Julia Donaldson").
	const words = fold(q.author).split(' ');
	const surname = words.reduce((x, y) => (y.length > x.length ? y : x), '');
	return fold(page.authors).split(' ').includes(surname);
}

function rating(v: unknown): number | null {
	const n = typeof v === 'string' ? parseFloat(v) : typeof v === 'number' ? v : NaN;
	return Number.isFinite(n) && n > 0 && n <= 5 ? Math.round(n * 10) / 10 : null;
}

function count(v: unknown): number | null {
	const n = typeof v === 'string' ? parseInt(v, 10) : typeof v === 'number' ? v : NaN;
	return Number.isFinite(n) && n > 0 ? n : null;
}

const str = (v: unknown) => (typeof v === 'string' ? decodeEntities(v).trim() : '');

/** Every JSON-LD node on a page, graphs flattened. */
export function jsonLd(html: string): Record<string, unknown>[] {
	const out: Record<string, unknown>[] = [];
	for (const m of html.matchAll(
		/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi
	)) {
		try {
			const data = JSON.parse(m[1]!) as unknown;
			const list = Array.isArray(data) ? data : [data];
			for (const d of list as Record<string, unknown>[]) {
				if (Array.isArray(d?.['@graph'])) out.push(...(d['@graph'] as Record<string, unknown>[]));
				else if (d && typeof d === 'object') out.push(d);
			}
		} catch {
			// a broken block: skip it
		}
	}
	return out;
}

const type = (n: Record<string, unknown>, t: string) =>
	n['@type'] === t || (Array.isArray(n['@type']) && n['@type'].includes(t));

export const BOOKTRUST_BASE = 'https://www.booktrust.org.uk/book-recommendations/bookfinder/';

export function parseBookTrust(
	html: string,
	url: string
): (SourceReview & { authors: string }) | null {
	const title = htmlText(/<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] ?? '');
	if (!title) return null;
	const byline = /<\/h1>\s*<p[^>]*>\s*by ([\s\S]*?)<\/p>/i.exec(html);
	const authors = byline ? htmlText(byline[1]!) : '';
	const ageOf = (kind: string) =>
		decodeEntities(
			new RegExp(`${kind} age:(?:&nbsp;|\\s)*([^<]+)`, 'i').exec(html)?.[1] ?? ''
		).trim();
	const interest = ageOf('Interest');
	const reading = ageOf('Reading');
	const about = /About this book<\/h2>([\s\S]*?)<h2/i.exec(html);
	const text = about ? htmlText(about[1]!) : '';
	if (!text) return null;
	return {
		source: 'booktrust',
		site: 'BookTrust',
		url,
		title,
		authors,
		rating: null,
		userRating: null,
		userRatingCount: null,
		age: [interest, reading && `reading ${reading}`].filter(Boolean).join(' · '),
		verdict: '',
		excerpt: excerpt(text)
	};
}

export const COMMONSENSE_BASE = 'https://www.commonsensemedia.org/book-reviews/';

export function parseCommonSense(
	html: string,
	url: string
): (SourceReview & { authors: string; isbns: string[] }) | null {
	const nodes = jsonLd(html);
	const book = nodes.find((n) => type(n, 'Book'));
	if (!book) return null;
	const review = nodes.find((n) => type(n, 'CriticReview') || type(n, 'Review'));
	const authors = (Array.isArray(book.author) ? book.author : [book.author])
		.map((a) => str((a as { name?: unknown } | undefined)?.name))
		.filter(Boolean)
		.join(', ');
	const ids = [book.isbn, ...(Array.isArray(book.identifier) ? book.identifier : [])].map((i) =>
		str(typeof i === 'object' && i ? (i as { value?: unknown }).value : i).replace(/-/g, '')
	);
	const minAge =
		(review?.audience as { suggestedMinAge?: unknown } | undefined)?.suggestedMinAge ??
		(book.audience as { suggestedMinAge?: unknown } | undefined)?.suggestedMinAge;
	const agg = book.aggregateRating as { ratingValue?: unknown; reviewCount?: unknown } | undefined;
	const good =
		/id="summary-review"[\s\S]*?review-view-is-any-good-content[^>]*>([\s\S]*?)<\/div>\s*<\/div>/i.exec(
			html
		);
	const text = good ? htmlText(good[1]!).replace(/\s*Show (more|less)\s*$/i, '') : '';
	return {
		source: 'commonsense',
		site: 'Common Sense Media',
		url,
		title: str(book.name),
		authors,
		isbns: ids.filter((i) => /^\d{13}$/.test(i)),
		rating: rating((review?.reviewRating as { ratingValue?: unknown } | undefined)?.ratingValue),
		userRating: rating(agg?.ratingValue),
		userRatingCount: count(agg?.reviewCount),
		age: minAge != null && String(minAge).trim() ? `${String(minAge).trim()}+` : '',
		verdict: str(review?.reviewBody) || str(book.description),
		excerpt: excerpt(text)
	};
}

export type Fetcher = (url: string) => Promise<{ status: number; text: () => Promise<string> }>;

/** Tries each likely page for the book on one site; null when none is this book. */
async function fromSite<T extends SourceReview & { authors: string; isbns?: string[] }>(
	q: ReviewQuery,
	base: string,
	suffix: string,
	parse: (html: string, url: string) => T | null,
	get: Fetcher
): Promise<SourceReview | null> {
	for (const slug of slugsFor(q.title)) {
		const url = `${base}${slug}${suffix}`;
		let res;
		try {
			res = await get(url);
		} catch {
			return null;
		}
		if (res.status !== 200) continue;
		const found = parse(await res.text(), url);
		if (found && sameBook(q, found)) {
			// eslint-disable-next-line @typescript-eslint/no-unused-vars
			const { authors, isbns, ...review } = found as T & { isbns?: string[] };
			return review;
		}
	}
	return null;
}

export const GOODREADS = 'https://www.goodreads.com';

interface GoodreadsHit {
	title?: unknown;
	bookTitleBare?: unknown;
	bookUrl?: unknown;
	avgRating?: unknown;
	ratingsCount?: unknown;
	author?: { name?: unknown };
}

/**
 * Goodreads' reader rating (all editions of the work). Asks by ISBN first, which Goodreads
 * matches exactly, then by title and author, keeping only a hit that is this book.
 */
export async function fromGoodreads(q: ReviewQuery, get: Fetcher): Promise<SourceReview | null> {
	const ask = async (text: string): Promise<GoodreadsHit[]> => {
		try {
			const res = await get(
				`${GOODREADS}/book/auto_complete?format=json&q=${encodeURIComponent(text)}`
			);
			if (res.status !== 200) return [];
			const data = JSON.parse(await res.text()) as unknown;
			return Array.isArray(data) ? (data as GoodreadsHit[]) : [];
		} catch {
			return [];
		}
	};
	const title = (h: GoodreadsHit) => str(h.bookTitleBare) || bareTitle(str(h.title));
	let hit: GoodreadsHit | undefined;
	if (q.isbn.length === 13 || q.isbn.length === 10) hit = (await ask(q.isbn))[0];
	if (!hit) {
		const hits = await ask([bareTitle(q.title), q.author].filter(Boolean).join(' '));
		const ok = hits.filter((h) => sameBook(q, { title: title(h), authors: str(h.author?.name) }));
		// "Laskar Pelangi" over "Laskar Pelangi Song Book", whatever order Goodreads gives.
		const want = fold(bareTitle(q.title));
		hit = ok.find((h) => fold(title(h)) === want) ?? ok[0];
	}
	const path = str(hit?.bookUrl);
	// Goodreads shows two decimals (4.46); keep them so the numbers agree.
	const raw = parseFloat(str(hit?.avgRating));
	const avg = raw > 0 && raw <= 5 ? Math.round(raw * 100) / 100 : null;
	if (!hit || !path.startsWith('/book/show/') || avg === null) return null;
	return {
		source: 'goodreads',
		site: 'Goodreads',
		url: GOODREADS + path,
		title: title(hit),
		rating: null,
		userRating: avg,
		userRatingCount: count(hit.ratingsCount),
		age: '',
		verdict: '',
		excerpt: ''
	};
}

/** Reviews from every source that has this book, asked at the same time. */
export async function findReviews(q: ReviewQuery, get: Fetcher): Promise<SourceReview[]> {
	if (!bareTitle(q.title)) return [];
	const found = await Promise.all([
		fromGoodreads(q, get),
		fromSite(q, COMMONSENSE_BASE, '', parseCommonSense, get),
		fromSite(q, BOOKTRUST_BASE, '/', parseBookTrust, get)
	]);
	return found.filter((r): r is SourceReview => r !== null);
}

/** Reads and checks the query string of a /api/reviews request. */
export function readQuery(params: URLSearchParams): ReviewQuery | null {
	const get = (k: string) => (params.get(k) ?? '').trim().slice(0, 200);
	const q = {
		title: get('title'),
		author: get('author'),
		isbn: get('isbn').replace(/[^0-9X]/gi, '')
	};
	return q.title ? q : null;
}

/** Shared by the Worker and the dev server, so both answer the same way. */
export async function handleReviewsRequest(url: URL, get: Fetcher): Promise<Response> {
	const q = readQuery(url.searchParams);
	if (!q) return Response.json({ error: 'title is required' }, { status: 400 });
	const reviews = await findReviews(q, get);
	return Response.json(
		{ reviews },
		// A week: reviews rarely change, and it keeps requests to the sites few.
		{ headers: { 'cache-control': 'public, max-age=604800' } }
	);
}

/** Sent with every request to the review sites, so they can tell what is asking. */
export const FETCH_HEADERS = {
	'user-agent': 'Mozilla/5.0 (compatible; BookshelfReviews/1.0; personal reading app)',
	accept: 'text/html',
	'accept-language': 'en'
};
