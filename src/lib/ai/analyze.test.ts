import { beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/db/schema.js';
import { createBook } from '#lib/db/books.js';
import {
	buildPrompt,
	checkSimilar,
	getAiConfig,
	NoAiProviderError,
	parseAnalysis,
	setAiConfig,
	topicVocabulary,
	type AiConfig
} from './analyze.js';
import { AiError } from './providers.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.settings.clear()]);
});

const reply = JSON.stringify({
	summary: 'About small habits.',
	topics: ['Habits', 'habits', 'Psychology'],
	originalTitle: 'Atomic Habits'
});

function cfg(keys: AiConfig['keys']): () => Promise<AiConfig> {
	return async () => ({ order: ['gemini', 'claude', 'openai', 'openrouter'], keys, models: {} });
}

describe('parseAnalysis', () => {
	it('reads JSON wrapped in prose or a code fence, normalising topics', () => {
		expect(parseAnalysis('Here you go:\n```json\n' + reply + '\n```')).toEqual({
			summary: 'About small habits.',
			topics: ['habits', 'psychology'],
			originalTitle: 'Atomic Habits'
		});
	});

	it('rejects replies without usable JSON', () => {
		expect(() => parseAnalysis('Sorry, I could not find it.')).toThrow(AiError);
		expect(() => parseAnalysis('{"summary": ""}')).toThrow(AiError);
	});
});

describe('prompt', () => {
	it('lists the book and the shelf topics to reuse', async () => {
		const b = await createBook({
			title: 'Kebiasaan Atomik',
			authors: ['James Clear'],
			isbn13: '9786020633176'
		});
		const p = buildPrompt(b, ['habits', 'parenting']);
		expect(p).toContain('- Title: Kebiasaan Atomik');
		expect(p).toContain('- ISBN: 9786020633176');
		expect(p).toContain('spelled exactly the same, whenever they fit: habits, parenting');
	});

	it('orders the shelf vocabulary by use and skips deleted books', () => {
		expect(
			topicVocabulary([
				{ aiTopics: ['a', 'b'], deletedAt: null },
				{ aiTopics: ['b'], deletedAt: null },
				{ aiTopics: ['z'], deletedAt: 1 }
			])
		).toEqual(['b', 'a']);
	});
});

describe('checkSimilar', () => {
	it('uses the first provider with a key and saves the result', async () => {
		const b = await createBook({ title: 'Kebiasaan Atomik' });
		const ask = vi.fn(async () => reply);
		const r = await checkSimilar(b.id, { ask, config: cfg({ claude: ' k1 ', openai: 'k2' }) });
		expect(r.provider).toBe('claude');
		expect(ask).toHaveBeenCalledTimes(1);
		expect((ask.mock.calls[0] as unknown[]).slice(0, 2)).toEqual(['claude', 'k1']);
		expect(await db.books.get(b.id)).toMatchObject({
			aiSummary: 'About small habits.',
			aiTopics: ['habits', 'psychology'],
			aiProvider: 'claude',
			originalTitle: 'Atomic Habits'
		});
	});

	it('falls back to the next provider, and keeps an Open Library original title', async () => {
		const b = await createBook({ title: 'X', originalTitle: 'From Open Library' });
		const ask = vi
			.fn()
			.mockRejectedValueOnce(new AiError('HTTP 429: quota'))
			.mockResolvedValueOnce(reply);
		const r = await checkSimilar(b.id, { ask, config: cfg({ gemini: 'g', openai: 'o' }) });
		expect(r.provider).toBe('openai');
		expect((await db.books.get(b.id))?.originalTitle).toBe('From Open Library');
	});

	it('reports every failure when no provider works, and asks for a key when none is set', async () => {
		const b = await createBook({ title: 'X' });
		const ask = vi.fn(async () => {
			throw new AiError('HTTP 401: bad key');
		});
		await expect(
			checkSimilar(b.id, { ask, config: cfg({ gemini: 'g', claude: 'c' }) })
		).rejects.toThrow('Google Gemini: HTTP 401: bad key · Claude (Anthropic): HTTP 401: bad key');
		await expect(checkSimilar(b.id, { ask, config: cfg({ gemini: '  ' }) })).rejects.toBeInstanceOf(
			NoAiProviderError
		);
		expect((await db.books.get(b.id))?.aiCheckedAt).toBeNull();
	});
});

describe('config', () => {
	it('defaults to Gemini first and keeps a saved order', async () => {
		expect((await getAiConfig()).order).toEqual(['gemini', 'claude', 'openai', 'openrouter']);
		await setAiConfig({ order: ['openai', 'gemini'], keys: { openai: 'k' }, models: {} });
		const c = await getAiConfig();
		expect(c.order).toEqual(['openai', 'gemini', 'claude', 'openrouter']);
		expect(c.keys).toEqual({ openai: 'k' });
	});
});
