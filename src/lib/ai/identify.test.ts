import { describe, expect, it, vi } from 'vitest';
import { newBook } from '#lib/db/books.js';
import type { AiConfig } from './analyze.js';
import { NoAiProviderError } from './analyze.js';
import {
	buildIdentifyPrompt,
	identifyBook,
	matchShelf,
	NotABookError,
	parseIdentified,
	type Identified
} from './identify.js';
import { AiError } from './providers.js';

const images = [{ mime: 'image/jpeg', data: 'QUJD' }];

const reply = JSON.stringify({
	title: 'Atomic Habits',
	subtitle: 'An Easy & Proven Way to Build Good Habits',
	authors: ['James Clear', 'James Clear'],
	isbn: '978-0-7352-1129-2',
	publisher: 'Avery',
	publishedDate: '2018',
	pageCount: '320',
	price: 89000,
	currency: 'idr',
	language: 'EN',
	originalTitle: '',
	summary: 'Small habits compound.',
	topics: ['Habits', 'habits', 'self improvement']
});

function cfg(keys: AiConfig['keys']): () => Promise<AiConfig> {
	return async () => ({ order: ['gemini', 'claude', 'openai', 'openrouter'], keys, models: {} });
}

const found = (over: Partial<Identified> = {}): Identified => ({
	title: 'Atomic Habits',
	subtitle: '',
	authors: ['James Clear'],
	isbn13: null,
	publisher: '',
	publishedDate: '',
	pageCount: null,
	price: null,
	currency: '',
	language: 'en',
	originalTitle: '',
	summary: '',
	topics: [],
	...over
});

describe('parseIdentified', () => {
	it('reads the JSON, checks the ISBN and tidies lists', () => {
		expect(parseIdentified('```json\n' + reply + '\n```')).toEqual({
			title: 'Atomic Habits',
			subtitle: 'An Easy & Proven Way to Build Good Habits',
			authors: ['James Clear'],
			isbn13: '9780735211292',
			publisher: 'Avery',
			publishedDate: '2018',
			pageCount: 320,
			price: 89000,
			currency: 'IDR',
			language: 'en',
			originalTitle: '',
			summary: 'Small habits compound.',
			topics: ['habits', 'self improvement']
		});
	});

	it('drops an invalid ISBN rather than trusting it', () => {
		expect(parseIdentified('{"title":"X","isbn":"9780000000001"}').isbn13).toBeNull();
	});

	it('ignores a price without a known currency and an unclear date or page count', () => {
		const r = parseIdentified(
			'{"title":"X","price":50000,"currency":"rupiah","publishedDate":"Maret 2020","pageCount":"xii+280"}'
		);
		expect([r.price, r.currency, r.publishedDate, r.pageCount]).toEqual([null, '', '', null]);
	});

	it('an empty title means no book was found', () => {
		expect(() => parseIdentified('{"title": ""}')).toThrow(NotABookError);
		expect(() => parseIdentified('no idea')).toThrow(AiError);
	});
});

describe('buildIdentifyPrompt', () => {
	it('lists the shelf topics to reuse', () => {
		expect(buildIdentifyPrompt(['habits'])).toContain(
			'exactly the same, whenever they fit: habits'
		);
		expect(buildIdentifyPrompt([])).not.toContain('already used');
	});
});

describe('identifyBook', () => {
	it('needs a key', async () => {
		await expect(identifyBook(images, [], { ask: vi.fn(), config: cfg({}) })).rejects.toThrow(
			NoAiProviderError
		);
	});

	it('sends the picture without web search and falls through failing providers', async () => {
		const ask = vi.fn().mockRejectedValueOnce(new AiError('HTTP 429')).mockResolvedValueOnce(reply);
		const r = await identifyBook(images, [], { ask, config: cfg({ gemini: 'g', openai: 'o' }) });
		expect(r.provider).toBe('openai');
		expect(r.book.title).toBe('Atomic Habits');
		expect(ask.mock.calls[0][4]).toEqual({ search: false, images });
	});

	it('stops at "no book" instead of asking every provider', async () => {
		const ask = vi.fn().mockResolvedValue('{"title": ""}');
		await expect(
			identifyBook(images, [], { ask, config: cfg({ gemini: 'g', openai: 'o' }) })
		).rejects.toThrow(NotABookError);
		expect(ask).toHaveBeenCalledTimes(1);
	});

	it('lists every failure', async () => {
		const ask = vi.fn().mockRejectedValue(new AiError('down'));
		await expect(
			identifyBook(images, [], { ask, config: cfg({ gemini: 'g', claude: 'c' }) })
		).rejects.toThrow('Google Gemini: down · Claude (Anthropic): down');
	});
});

describe('matchShelf', () => {
	const mine = newBook({
		title: 'Atomic habits',
		subtitle: 'tiny changes, remarkable results',
		authors: ['Clear, James']
	});
	const translated = newBook({
		title: 'Atomic Habits (Edisi Bahasa Indonesia)',
		authors: ['James Clear'],
		isbn13: '9786020633176'
	});
	const otherAuthor = newBook({ title: 'Atomic Habits', authors: ['Someone Else'] });
	const topical = newBook({ title: 'The Power of Habit', aiTopics: ['habits', 'behavior change'] });
	const deleted = newBook({ title: 'Atomic Habits', authors: ['James Clear'], deletedAt: 1 });
	const shelf = [mine, translated, otherAuthor, topical, deleted];

	it('finds copies by title and author, despite spelling and subtitle differences', () => {
		const r = matchShelf(found(), shelf);
		expect(r.owned.map((b) => b.id)).toEqual([mine.id, translated.id]);
	});

	it('an ISBN match counts even when the title was read differently', () => {
		const r = matchShelf(found({ title: 'Kebiasaan Atomik', isbn13: '9786020633176' }), shelf);
		expect(r.owned.map((b) => b.id)).toEqual([translated.id]);
	});

	it('lists books on the same topics, but not the copies', () => {
		const r = matchShelf(found({ topics: ['habits', 'behavior change'] }), shelf);
		expect(r.related.map((x) => [x.book.id, x.kind])).toEqual([[topical.id, 'topic']]);
	});

	it('finds the translation through the original title', () => {
		const original = newBook({ title: 'Sapiens', authors: ['Yuval Noah Harari'] });
		const r = matchShelf(
			found({
				title: 'Sapiens: Riwayat Singkat Umat Manusia',
				authors: [],
				originalTitle: 'Sapiens'
			}),
			[original]
		);
		expect(r.related.map((x) => x.kind)).toEqual(['translation']);
	});
});
