import { describe, expect, it, vi } from 'vitest';
import { ask, testAiKey, AiError, listModels } from './providers.js';

const ok = (body: unknown) =>
	new Response(JSON.stringify(body), {
		status: 200,
		headers: { 'content-type': 'application/json' }
	});

describe('ask', () => {
	it('Gemini: key in a header, Google Search tool, text from the parts', async () => {
		const fetchFn = vi.fn(async () =>
			ok({ candidates: [{ content: { parts: [{ text: 'a' }, { text: 'b' }] } }] })
		);
		expect(await ask('gemini', 'K', '', 'hi', { search: true, fetchFn })).toBe('ab');
		const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
		expect(url).toContain('/models/gemini-3.8-flash:generateContent');
		expect((init.headers as Record<string, string>)['x-goog-api-key']).toBe('K');
		expect(JSON.parse(init.body as string).tools).toEqual([{ google_search: {} }]);
	});

	it('OpenAI: Responses API with web_search, reads output_text or message items', async () => {
		const fetchFn = vi.fn(async () =>
			ok({
				output: [{ type: 'web_search_call' }, { type: 'message', content: [{ text: 'hello' }] }]
			})
		);
		expect(await ask('openai', 'K', 'm', 'hi', { search: true, fetchFn })).toBe('hello');
		const body = JSON.parse(
			(fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
		);
		expect(body).toMatchObject({ model: 'm', tools: [{ type: 'web_search' }] });
	});

	it('OpenRouter: web plugin only when searching', async () => {
		const fetchFn = vi.fn(async () => ok({ choices: [{ message: { content: 'x' } }] }));
		await ask('openrouter', 'K', '', 'hi', { search: false, fetchFn });
		const body = JSON.parse(
			(fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
		);
		expect(body.plugins).toBeUndefined();
		expect(body.model).toBe('openai/gpt-6-luna');
		// Capped, so a small credit balance isn't refused for the model's whole output limit.
		expect(body.max_tokens).toBe(8000);
	});

	it('OpenRouter: the key test asks for little, so a small balance still passes', async () => {
		const fetchFn = vi.fn(async () => ok({ choices: [{ message: { content: 'OK' } }] }));
		expect(await testAiKey('openrouter', 'K', 'google/gemma-3-12b-it', fetchFn)).toEqual({
			ok: true
		});
		const body = JSON.parse(
			(fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
		);
		expect(body.max_tokens).toBe(256);
		expect(body.plugins).toBeUndefined();
	});

	it('sends a picture in each provider format', async () => {
		const images = [
			{ mime: 'image/jpeg', data: 'QUJD' },
			{ mime: 'image/png', data: 'REVG' }
		];
		const body = (f: ReturnType<typeof vi.fn>) =>
			JSON.parse((f.mock.calls[0] as unknown as [string, RequestInit])[1].body as string);

		const g = vi.fn(async () => ok({ candidates: [{ content: { parts: [{ text: 'a' }] } }] }));
		await ask('gemini', 'K', '', 'hi', { search: false, images, fetchFn: g });
		expect(body(g).contents[0].parts).toEqual([
			{ inline_data: { mime_type: 'image/jpeg', data: 'QUJD' } },
			{ inline_data: { mime_type: 'image/png', data: 'REVG' } },
			{ text: 'hi' }
		]);

		const o = vi.fn(async () => ok({ output_text: 'a' }));
		await ask('openai', 'K', 'm', 'hi', { search: false, images, fetchFn: o });
		expect(body(o).input[0].content).toEqual([
			{ type: 'input_image', image_url: 'data:image/jpeg;base64,QUJD' },
			{ type: 'input_image', image_url: 'data:image/png;base64,REVG' },
			{ type: 'input_text', text: 'hi' }
		]);

		const r = vi.fn(async () => ok({ choices: [{ message: { content: 'a' } }] }));
		await ask('openrouter', 'K', '', 'hi', { search: false, images, fetchFn: r });
		expect(body(r).messages[0].content[0]).toEqual({
			type: 'image_url',
			image_url: { url: 'data:image/jpeg;base64,QUJD' }
		});
	});

	it('turns API errors into a readable AiError', async () => {
		const fetchFn = vi.fn(
			async () =>
				new Response(JSON.stringify({ error: { message: 'API key not valid' } }), { status: 400 })
		);
		const err = await ask('gemini', 'bad', '', 'hi', { search: false, fetchFn }).catch((e) => e);
		expect(err).toBeInstanceOf(AiError);
		expect(err).toMatchObject({ message: 'HTTP 400: API key not valid', status: 400 });
		expect(await testAiKey('gemini', 'bad', '', fetchFn)).toEqual({
			ok: false,
			message: 'HTTP 400: API key not valid'
		});
	});

	it('Claude: through the SDK with web search, reading text blocks', async () => {
		const fetchFn = vi.fn(async () =>
			ok({
				id: 'msg_1',
				type: 'message',
				role: 'assistant',
				model: 'claude-opus-5-5',
				stop_reason: 'end_turn',
				content: [{ type: 'text', text: 'done' }],
				usage: { input_tokens: 1, output_tokens: 1 }
			})
		);
		expect(await ask('claude', 'K', '', 'hi', { search: true, fetchFn })).toBe('done');
		const body = JSON.parse(
			(fetchFn.mock.calls[0] as unknown as [string, RequestInit])[1].body as string
		);
		expect(body).toMatchObject({
			model: 'claude-opus-5-5',
			fallbacks: 'default',
			output_config: { effort: 'low' },
			tools: [{ type: 'web_search_20260318', name: 'web_search' }]
		});
	});
});

describe('listModels', () => {
	it('Gemini: only text models that can generate content, without the "models/" prefix', async () => {
		const fetchFn = vi.fn(async () =>
			ok({
				models: [
					{ name: 'models/gemini-3.8-pro', supportedGenerationMethods: ['generateContent'] },
					{ name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
					{ name: 'models/gemini-embedding-2', supportedGenerationMethods: ['embedContent'] },
					{ name: 'models/gemini-3-flash-tts', supportedGenerationMethods: ['generateContent'] }
				]
			})
		);
		expect(await listModels('gemini', 'K', fetchFn)).toEqual([
			'gemini-3.8-flash',
			'gemini-3.8-pro'
		]);
	});

	it('OpenAI: chat models only', async () => {
		const fetchFn = vi.fn(async () =>
			ok({
				data: [
					{ id: 'gpt-6-luna' },
					{ id: 'text-embedding-3' },
					{ id: 'gpt-realtime' },
					{ id: 'o5' }
				]
			})
		);
		expect(await listModels('openai', 'K', fetchFn)).toEqual(['gpt-6-luna', 'o5']);
	});

	it('reports a bad key as an AiError', async () => {
		const fetchFn = vi.fn(async () => new Response('{}', { status: 401 }));
		await expect(listModels('openai', 'bad', fetchFn)).rejects.toMatchObject({ status: 401 });
	});
});
