import { describe, expect, it } from 'vitest';
import {
	excerpt,
	findReviews,
	fromGoodreads,
	handleReviewsRequest,
	htmlText,
	parseBookTrust,
	parseCommonSense,
	sameBook,
	slugsFor,
	type Fetcher
} from './review-sources.js';

// Shaped like the sites' pages (trimmed), not copies of them.
const bookTrustPage = `<html><body>
<h1 class="flex"><span class="heading-xxl">The Tiny Owl</span></h1>
<p class="mt-2">
	by Ana Lestari, illustrated by Budi
</p>
<p class="flex">Interest age:&nbsp;3 to 6<br>Reading age:&nbsp;6+</p>
<h2 class="mb-4">About this book</h2>
<p>A small owl can&#039;t sleep at night. She asks her <a href="#">friends</a> , one by one, for help.</p>
<p>Gentle and funny, this is a lovely bedtime read.</p>
<h2>About the author</h2><p>Ana writes books.</p>
</body></html>`;

const commonSensePage = `<html><head><script type="application/ld+json">${JSON.stringify({
	'@context': 'https://schema.org',
	'@graph': [
		{
			'@type': 'Book',
			name: 'The Tiny Owl',
			isbn: '978-0000000002',
			author: [{ '@type': 'Person', name: 'Ana Lestari' }],
			audience: { suggestedMinAge: '3' },
			aggregateRating: { ratingValue: '4.6', reviewCount: '12' }
		},
		{
			'@type': 'CriticReview',
			reviewRating: { ratingValue: '4' },
			reviewBody: 'Sweet bedtime story about asking for help.'
		}
	]
})}</script></head><body>
<h2 id="summary-review">Is It Any Good?</h2><div class="ratings">stars</div>
<div class="review-view-is-any-good-content formatted-text"><div class="reveal"><div class="reveal__content">
<p>The rhymes are soft and the pictures warm.</p><p>Kids will ask for it again.</p>
</div></div></div>
</body></html>`;

const q = { title: 'The Tiny Owl', author: 'Ana Lestari', isbn: '' };

describe('parseBookTrust', () => {
	it('reads the title, ages and review', () => {
		const r = parseBookTrust(bookTrustPage, 'https://bt/x/')!;
		expect(r.title).toBe('The Tiny Owl');
		expect(r.authors).toBe('Ana Lestari, illustrated by Budi');
		expect(r.age).toBe('3 to 6 · reading 6+');
		expect(r.excerpt).toBe(
			"A small owl can't sleep at night. She asks her friends, one by one, for help.\n\nGentle and funny, this is a lovely bedtime read."
		);
		expect(sameBook(q, r)).toBe(true);
	});
	it('is null for a page that is not a book', () => {
		expect(parseBookTrust('<h1>Search</h1>', 'u')).toBeNull();
	});
});

describe('parseCommonSense', () => {
	it('reads ratings, age, verdict and review', () => {
		const r = parseCommonSense(commonSensePage, 'https://cs/x')!;
		expect(r).toMatchObject({
			title: 'The Tiny Owl',
			authors: 'Ana Lestari',
			isbns: ['9780000000002'],
			rating: 4,
			userRating: 4.6,
			userRatingCount: 12,
			age: '3+',
			verdict: 'Sweet bedtime story about asking for help.',
			excerpt: 'The rhymes are soft and the pictures warm.\n\nKids will ask for it again.'
		});
	});
});

describe('matching', () => {
	it('needs the title and the author surname to agree', () => {
		const page = { title: 'The Tiny Owl', authors: 'Ana Lestari' };
		expect(sameBook({ ...q, author: 'A. Lestari' }, page)).toBe(true);
		expect(sameBook({ ...q, author: 'Someone Else' }, page)).toBe(false);
		expect(sameBook({ ...q, title: 'The Tiny Owl: A Bedtime Story' }, page)).toBe(true);
		expect(sameBook({ ...q, title: 'Owl' }, page)).toBe(false);
		expect(sameBook({ ...q, author: 'X', isbn: '1' }, { ...page, isbns: ['1'] })).toBe(true);
	});
	it('tries the bare title slug first', () => {
		expect(slugsFor("The Gruffalo's Child: Board Book")).toEqual([
			'the-gruffalos-child',
			'the-gruffalos-child-board-book'
		]);
	});
});

describe('excerpt and text', () => {
	it('cuts at a sentence', () => {
		expect(excerpt('One two. Three four five six. Seven.', 30)).toBe(
			'One two. Three four five six.'
		);
		expect(excerpt('Onetwothree fourfive sixseven', 20)).toBe('Onetwothree fourfive…');
		expect(excerpt('Short.', 20)).toBe('Short.');
	});
	it('drops scripts and decodes entities', () => {
		expect(htmlText('<p>A &amp; B</p><script>x()</script><p>C&nbsp;D</p>')).toBe('A & B\n\nC D');
	});
});

describe('findReviews', () => {
	const pages: Record<string, string> = {
		'https://www.commonsensemedia.org/book-reviews/the-tiny-owl': commonSensePage,
		'https://www.booktrust.org.uk/book-recommendations/bookfinder/the-tiny-owl/': bookTrustPage
	};
	const get: Fetcher = async (url) => ({
		status: pages[url] ? 200 : 404,
		text: async () => pages[url] ?? ''
	});

	it('asks both sites and leaves out the matching details', async () => {
		const found = await findReviews(q, get);
		expect(found.map((r) => r.site)).toEqual(['Common Sense Media', 'BookTrust']);
		expect(found[0]).not.toHaveProperty('authors');
		expect(found[0]).not.toHaveProperty('isbns');
	});
	it('skips a page about another book', async () => {
		expect(await findReviews({ ...q, author: 'Someone Else' }, get)).toEqual([]);
	});
	it('answers the API with a week-long cache and checks the query', async () => {
		const res = await handleReviewsRequest(
			new URL('https://app/api/reviews?title=The%20Tiny%20Owl&author=Ana%20Lestari'),
			get
		);
		expect(res.headers.get('cache-control')).toContain('max-age=604800');
		expect(((await res.json()) as { reviews: unknown[] }).reviews).toHaveLength(2);
		expect((await handleReviewsRequest(new URL('https://app/api/reviews'), get)).status).toBe(400);
	});
	it('a failing site does not hide the other', async () => {
		const flaky: Fetcher = async (url) => {
			if (url.includes('commonsense')) throw new Error('down');
			return get(url);
		};
		expect((await findReviews(q, flaky)).map((r) => r.site)).toEqual(['BookTrust']);
	});
});

describe('fromGoodreads', () => {
	const hit = (title: string, author: string, extra: object = {}) => ({
		title,
		bookTitleBare: title,
		bookUrl: '/book/show/1-x',
		avgRating: '4.24',
		ratingsCount: 30482,
		author: { name: author },
		...extra
	});
	const answering =
		(byQuery: Record<string, unknown[]>): Fetcher =>
		async (url) => {
			const q = new URL(url).searchParams.get('q') ?? '';
			return { status: 200, text: async () => JSON.stringify(byQuery[q] ?? []) };
		};

	it('takes the ISBN match as is', async () => {
		const r = await fromGoodreads(
			{ title: 'Laskar Pelangi', author: '', isbn: '9789793062792' },
			answering({ '9789793062792': [hit('Laskar Pelangi', 'Andrea Hirata')] })
		);
		expect(r).toMatchObject({
			site: 'Goodreads',
			url: 'https://www.goodreads.com/book/show/1-x',
			userRating: 4.24,
			userRatingCount: 30482,
			rating: null
		});
	});
	it('falls back to title and author, skipping other books', async () => {
		const r = await fromGoodreads(
			{ title: 'Laskar Pelangi', author: 'Andrea Hirata', isbn: '9780000000002' },
			answering({
				'Laskar Pelangi Andrea Hirata': [
					hit('Laskar Pelangi Song Book', 'Andrea Hirata', { bookUrl: '/book/show/2-song' }),
					hit('Laskar Pelangi', 'Andrea Hirata')
				]
			})
		);
		expect(r?.url).toBe('https://www.goodreads.com/book/show/1-x');
	});
	it('is null when nothing matches or the reply is odd', async () => {
		const q = { title: 'Unknown Book', author: 'Nobody', isbn: '' };
		expect(await fromGoodreads(q, answering({}))).toBeNull();
		const broken: Fetcher = async () => ({ status: 200, text: async () => '<html>' });
		expect(await fromGoodreads(q, broken)).toBeNull();
		const offsite = answering({
			'Unknown Book Nobody': [hit('Unknown Book', 'Nobody', { bookUrl: 'https://evil.example' })]
		});
		expect(await fromGoodreads(q, offsite)).toBeNull();
	});
});
