import Anthropic from '@anthropic-ai/sdk';

export const PROVIDERS = ['gemini', 'claude', 'openai', 'openrouter'] as const;
export type ProviderId = (typeof PROVIDERS)[number];

export const PROVIDER_LABELS: Record<ProviderId, string> = {
	gemini: 'Google Gemini',
	claude: 'Claude (Anthropic)',
	openai: 'OpenAI',
	openrouter: 'OpenRouter'
};

/** Used when the user leaves the model field empty. Each must support web search. */
export const DEFAULT_MODELS: Record<ProviderId, string> = {
	gemini: 'gemini-3.8-flash',
	claude: 'claude-opus-5-5',
	openai: 'gpt-6-luna',
	openrouter: 'openai/gpt-6-luna'
};

/** Where each provider's keys are created, for the Settings help links. */
export const KEY_PAGES: Record<ProviderId, string> = {
	gemini: 'https://aistudio.google.com/apikey',
	claude: 'https://platform.claude.com/settings/keys',
	openai: 'https://platform.openai.com/api-keys',
	openrouter: 'https://openrouter.ai/settings/keys'
};

export class AiError extends Error {
	constructor(
		message: string,
		readonly status?: number
	) {
		super(message);
		this.name = 'AiError';
	}
}

type FetchFn = typeof fetch;

export interface AskOptions {
	/** Let the model search the web (costs more; needed for "Check similar"). */
	search: boolean;
	fetchFn?: FetchFn;
}

/** Web searches take a while; give up after this long. */
export const AI_TIMEOUT_MS = 120_000;

async function postJson(
	url: string,
	headers: Record<string, string>,
	body: unknown,
	fetchFn: FetchFn
): Promise<Record<string, unknown>> {
	let res: Response;
	try {
		res = await fetchFn(url, {
			method: 'POST',
			headers: { 'Content-Type': 'application/json', ...headers },
			body: JSON.stringify(body),
			signal: AbortSignal.timeout(AI_TIMEOUT_MS)
		});
	} catch (e) {
		throw new AiError(e instanceof Error ? e.message : 'network error');
	}
	let json: Record<string, unknown> = {};
	try {
		json = (await res.json()) as Record<string, unknown>;
	} catch {
		/* not JSON */
	}
	if (!res.ok) {
		const err = json.error as { message?: unknown } | string | undefined;
		const msg = typeof err === 'string' ? err : typeof err?.message === 'string' ? err.message : '';
		throw new AiError(msg ? `HTTP ${res.status}: ${msg}` : `HTTP ${res.status}`, res.status);
	}
	return json;
}

const texts = (parts: unknown): string =>
	Array.isArray(parts)
		? parts
				.map((p) =>
					typeof (p as { text?: unknown }).text === 'string' ? (p as { text: string }).text : ''
				)
				.join('')
		: '';

async function askGemini(key: string, model: string, prompt: string, o: AskOptions) {
	const json = await postJson(
		`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
		{ 'x-goog-api-key': key },
		{
			contents: [{ role: 'user', parts: [{ text: prompt }] }],
			...(o.search ? { tools: [{ google_search: {} }] } : {})
		},
		o.fetchFn ?? fetch
	);
	const cand = (json.candidates as { content?: { parts?: unknown } }[] | undefined)?.[0];
	return texts(cand?.content?.parts);
}

async function askOpenAI(key: string, model: string, prompt: string, o: AskOptions) {
	const json = await postJson(
		'https://api.openai.com/v1/responses',
		{ Authorization: `Bearer ${key}` },
		{ model, input: prompt, ...(o.search ? { tools: [{ type: 'web_search' }] } : {}) },
		o.fetchFn ?? fetch
	);
	if (typeof json.output_text === 'string') return json.output_text;
	const items = (json.output as { type?: string; content?: unknown }[] | undefined) ?? [];
	return items
		.filter((i) => i.type === 'message')
		.map((i) => texts(i.content))
		.join('');
}

async function askOpenRouter(key: string, model: string, prompt: string, o: AskOptions) {
	const json = await postJson(
		'https://openrouter.ai/api/v1/chat/completions',
		{ Authorization: `Bearer ${key}`, 'X-Title': 'Bookshelf' },
		{
			model,
			messages: [{ role: 'user', content: prompt }],
			...(o.search ? { plugins: [{ id: 'web' }] } : {})
		},
		o.fetchFn ?? fetch
	);
	const msg = (json.choices as { message?: { content?: unknown } }[] | undefined)?.[0]?.message;
	return typeof msg?.content === 'string' ? msg.content : texts(msg?.content);
}

/** Current Claude models: adaptive thinking with effort, and server-side refusal fallbacks. */
const CURRENT_CLAUDE = /^claude-(opus-5|sonnet-5|haiku-5|fable-5)/;
const FALLBACK_MODELS = /^claude-(opus-5-5|sonnet-5-5|fable-5)/;

async function askClaude(key: string, model: string, prompt: string, o: AskOptions) {
	// The key is the user's own and stays on their device; it is only ever sent to Anthropic.
	const client = new Anthropic({
		apiKey: key,
		dangerouslyAllowBrowser: true,
		fetch: o.fetchFn,
		timeout: AI_TIMEOUT_MS,
		maxRetries: 1
	});
	const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: 'user', content: prompt }];
	try {
		// A long web search can pause the turn; resume it a few times at most.
		for (let i = 0; i < 4; i++) {
			const r = await client.beta.messages.create({
				model,
				max_tokens: 4000,
				messages,
				...(CURRENT_CLAUDE.test(model) ? { output_config: { effort: 'low' as const } } : {}),
				...(FALLBACK_MODELS.test(model)
					? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const }
					: {}),
				...(o.search
					? {
							tools: [
								{ type: 'web_search_20260318' as const, name: 'web_search' as const, max_uses: 5 }
							]
						}
					: {})
			});
			if (r.stop_reason === 'pause_turn') {
				messages.push({ role: 'assistant', content: r.content });
				continue;
			}
			if (r.stop_reason === 'refusal') throw new AiError('Claude declined this request');
			return r.content.map((b) => (b.type === 'text' ? b.text : '')).join('');
		}
		throw new AiError('Claude did not finish the search');
	} catch (e) {
		if (e instanceof Anthropic.APIError) throw new AiError(e.message, e.status ?? undefined);
		throw e;
	}
}

const ASK: Record<
	ProviderId,
	(key: string, model: string, prompt: string, o: AskOptions) => Promise<string>
> = { gemini: askGemini, claude: askClaude, openai: askOpenAI, openrouter: askOpenRouter };

/** Sends one prompt to a provider and returns the reply text. Throws AiError. */
export async function ask(
	provider: ProviderId,
	key: string,
	model: string,
	prompt: string,
	o: AskOptions
): Promise<string> {
	const text = await ASK[provider](key, model || DEFAULT_MODELS[provider], prompt, o);
	if (!text.trim()) throw new AiError('empty reply');
	return text;
}

/** Checks a key and model cheaply: no web search, a one-word reply. */
export async function testAiKey(
	provider: ProviderId,
	key: string,
	model: string,
	fetchFn?: FetchFn
): Promise<{ ok: true } | { ok: false; message: string }> {
	try {
		await ask(provider, key, model, 'Reply with the single word OK.', { search: false, fetchFn });
		return { ok: true };
	} catch (e) {
		return { ok: false, message: e instanceof Error ? e.message : String(e) };
	}
}
