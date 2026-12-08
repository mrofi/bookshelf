import { describe, expect, it, vi } from 'vitest';
import {
	bareTitle,
	buildReviewPrompt,
	fetchOpenLibraryRating,
	parseReviews,
	reviewLinks,
	summarizeReviews,
	type ReviewBook
} from './reviews.js';
import { NoAiProviderError } from '#lib/ai/analyze.js';

const gruffalo: ReviewBook = {
	title: 'The Gruffalo',
	subtitle: '',
	authors: ['Julia Donaldson'],
	isbn13: '9780142403877'
};

describe('reviewLinks', () => {
	it('searches by ISBN where the site supports it, else by title', () => {
		const links = Object.fromEntries(reviewLinks(gruffalo).map((l) => [l.id, l.url]));
		expect(links.goodreads).toBe('https://www.goodreads.com/search?q=9780142403877');
		expect(links.amazon).toContain('k=9780142403877');
		expect(links['google-books']).toBe('https://books.google.com/books?vid=ISBN9780142403877');
		expect(links.booktrust).toBe(
			'https://www.booktrust.org.uk/search/?q=The%20Gruffalo&isBook=true'
		);
		expect(links.commonsense).toContain('/search/The%20Gruffalo');
	});
	it('uses title and author without an ISBN', () => {
		const links = Object.fromEntries(
			reviewLinks({ ...gruffalo, isbn13: null }).map((l) => [l.id, l.url])
		);
		expect(links.goodreads).toContain('q=The%20Gruffalo%20Julia%20Donaldson');
	});
	it('gives nothing without a title or ISBN', () => {
		expect(reviewLinks({ ...gruffalo, title: ' ', isbn13: null })).toEqual([]);
	});
	it('drops a subtitle or series note from the title', () => {
		expect(bareTitle('Room on the Broom: A Picture Book')).toBe('Room on the Broom');
		expect(bareTitle('Matilda (Puffin Classics)')).toBe('Matilda');
	});
});

describe('fetchOpenLibraryRating', () => {
	it('reads the average and count', async () => {
		const f = vi.fn(async () =>
			Response.json({ summary: { average: 4.157, count: 248 }, counts: {} })
		);
		expect(await fetchOpenLibraryRating('OL1892617W', f as typeof fetch)).toEqual({
			average: 4.157,
			count: 248
		});
	});
	it('is null when nobody rated it', async () => {
		const f = vi.fn(async () => Response.json({ summary: { count: 0 } }));
		expect(await fetchOpenLibraryRating('OL1W', f as typeof fetch)).toBeNull();
	});
});

describe('parseReviews', () => {
	it('keeps sources with a web URL and a sane rating', () => {
		const r = parseReviews(
			'Here: ```json\n' +
				JSON.stringify({
					overall: 'Loved by children.',
					praise: ['rhymes', 'pictures'],
					criticism: [],
					ages: '3-6',
					sources: [
						{
							site: 'Goodreads',
							url: 'https://www.goodreads.com/book/show/1',
							rating: 4.26,
							ratingCount: 1000
						},
						{ site: 'Fake', url: 'javascript:alert(1)', rating: 5 },
						{ site: '', url: 'https://www.booktrust.org.uk/x', rating: 9, says: 'A classic.' }
					]
				}) +
				'\n```',
			'gemini',
			5
		);
		expect(r.overall).toBe('Loved by children.');
		expect(r.ages).toBe('3-6');
		expect(r.sources).toEqual([
			{
				site: 'Goodreads',
				url: 'https://www.goodreads.com/book/show/1',
				rating: 4.3,
				ratingCount: 1000,
				says: ''
			},
			{
				site: 'booktrust.org.uk',
				url: 'https://www.booktrust.org.uk/x',
				rating: null,
				ratingCount: null,
				says: 'A classic.'
			}
		]);
		expect(r.checkedAt).toBe(5);
	});
	it('rejects an empty reply', () => {
		expect(() => parseReviews('{}', 'gemini')).toThrow();
		expect(() => parseReviews('no json', 'gemini')).toThrow();
	});
});

describe('summarizeReviews', () => {
	it('asks with web search in the app language', async () => {
		const ask = vi.fn(async () => '{"overall":"Bagus.","sources":[]}');
		const r = await summarizeReviews(gruffalo, 'id', {
			ask,
			config: async () => ({ order: ['gemini'], keys: { gemini: 'k' }, models: {} })
		});
		expect(r.overall).toBe('Bagus.');
		expect(ask).toHaveBeenCalledWith('gemini', 'k', '', expect.stringContaining('Indonesian'), {
			search: true
		});
		expect(buildReviewPrompt(gruffalo, 'en')).toContain('9780142403877');
	});
	it('needs a key', async () => {
		await expect(
			summarizeReviews(gruffalo, 'en', {
				ask: vi.fn(),
				config: async () => ({ order: ['gemini'], keys: {}, models: {} })
			})
		).rejects.toBeInstanceOf(NoAiProviderError);
	});
});
