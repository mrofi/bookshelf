import { db, type Book } from '#lib/db/schema.js';
import { listBooks, updateBook } from '#lib/db/books.js';
import { getSetting, setSetting } from '#lib/db/settings.js';
import { AiError, ask, PROVIDERS, PROVIDER_LABELS, type ProviderId } from './providers.js';

export interface AiConfig {
	/** Tried first to last; providers without a key are skipped. */
	order: ProviderId[];
	keys: Partial<Record<ProviderId, string>>;
	/** Empty = the provider's default model. */
	models: Partial<Record<ProviderId, string>>;
}

export async function getAiConfig(): Promise<AiConfig> {
	const stored = await getSetting<ProviderId[]>('aiOrder', []);
	// Keep the user's order, then add any provider it doesn't list yet (Gemini first by default).
	const order = [...stored.filter((p) => PROVIDERS.includes(p)), ...PROVIDERS].filter(
		(p, i, a) => a.indexOf(p) === i
	);
	return {
		order,
		keys: await getSetting('aiKeys', {}),
		models: await getSetting('aiModels', {})
	};
}

export async function setAiConfig(c: AiConfig): Promise<void> {
	await setSetting('aiOrder', c.order);
	await setSetting('aiKeys', c.keys);
	await setSetting('aiModels', c.models);
}

/** Providers that can be used, in order. */
export function readyProviders(c: AiConfig): ProviderId[] {
	return c.order.filter((p) => (c.keys[p] ?? '').trim());
}

export interface Analysis {
	summary: string;
	topics: string[];
	originalTitle: string;
}

const MAX_VOCABULARY = 150;

/** Topics already on the shelf, most used first, so new answers reuse the same words. */
export function topicVocabulary(shelf: Pick<Book, 'aiTopics' | 'deletedAt'>[]): string[] {
	const count = new Map<string, number>();
	for (const b of shelf) {
		if (b.deletedAt !== null) continue;
		for (const t of b.aiTopics ?? []) count.set(t, (count.get(t) ?? 0) + 1);
	}
	return [...count.entries()]
		.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
		.slice(0, MAX_VOCABULARY)
		.map(([t]) => t);
}

export function buildPrompt(book: Book, vocabulary: string[]): string {
	const lines = [
		['Title', [book.title, book.subtitle].filter(Boolean).join(': ')],
		['Authors', book.authors.join(', ')],
		['ISBN', book.isbn13 ?? ''],
		['Publisher', book.publisher],
		['Language', book.language],
		['Catalogue description', book.description.slice(0, 800)]
	]
		.filter(([, v]) => v)
		.map(([k, v]) => `- ${k}: ${v}`)
		.join('\n');
	return `You are helping someone catalogue their own book collection.
Search the web for this book: publisher pages, store listings, and what readers and reviewers say about it. Then describe what it is about.

Book:
${lines || '- (no details)'}

Reply with only a JSON object, nothing else:
{"summary": "2-3 sentences in English on what the book is about", "topics": ["3 to 8 topics"], "originalTitle": ""}

Rules:
- topics: short English phrases in lowercase, 1-3 words each, about the subject matter (for example "habits", "parenting", "islamic history"). No genre or marketing labels such as "fiction", "bestseller" or "self-help book".
- originalTitle: if this edition is a translation, the title of the original work in its original language; otherwise an empty string.
- If you cannot find the book online, base the answer on the details above.${
		vocabulary.length
			? `\n- These topics are already used on the shelf. Reuse them, spelled exactly the same, whenever they fit: ${vocabulary.join(', ')}`
			: ''
	}`;
}

const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

/** Reads the JSON object out of a reply (models sometimes wrap it in prose or a code fence). */
export function parseAnalysis(text: string): Analysis {
	const start = text.indexOf('{');
	const end = text.lastIndexOf('}');
	if (start < 0 || end <= start) throw new AiError('the reply had no JSON');
	let data: Record<string, unknown>;
	try {
		data = JSON.parse(text.slice(start, end + 1)) as Record<string, unknown>;
	} catch {
		throw new AiError('the reply was not valid JSON');
	}
	const topics = (Array.isArray(data.topics) ? data.topics : [])
		.map((t) => str(t).toLowerCase())
		.filter((t) => t && t.length <= 40)
		.filter((t, i, a) => a.indexOf(t) === i)
		.slice(0, 8);
	const summary = str(data.summary);
	if (!summary && topics.length === 0) throw new AiError('the reply was empty');
	return { summary, topics, originalTitle: str(data.originalTitle) };
}

export class NoAiProviderError extends Error {
	constructor() {
		super('No AI provider has a key');
		this.name = 'NoAiProviderError';
	}
}

export interface CheckDeps {
	ask: typeof ask;
	config: () => Promise<AiConfig>;
}

const defaultDeps: CheckDeps = { ask, config: getAiConfig };

/**
 * "Check similar": asks the first working provider (in the user's order) what the book is
 * about, using a web search, and saves the summary and topics. Throws NoAiProviderError
 * without a key, or AiError listing every provider's failure.
 */
export async function checkSimilar(
	bookId: string,
	deps: CheckDeps = defaultDeps
): Promise<{ provider: ProviderId }> {
	const config = await deps.config();
	const providers = readyProviders(config);
	if (providers.length === 0) throw new NoAiProviderError();
	const book = await db.books.get(bookId);
	if (!book || book.deletedAt !== null) throw new AiError('book not found');
	const prompt = buildPrompt(book, topicVocabulary(await listBooks()));

	const failures: string[] = [];
	for (const p of providers) {
		let result: Analysis;
		try {
			const text = await deps.ask(
				p,
				config.keys[p]!.trim(),
				(config.models[p] ?? '').trim(),
				prompt,
				{
					search: true
				}
			);
			result = parseAnalysis(text);
		} catch (e) {
			failures.push(`${PROVIDER_LABELS[p]}: ${e instanceof Error ? e.message : String(e)}`);
			continue;
		}
		await db.transaction('rw', db.books, async () => {
			const fresh = await db.books.get(bookId);
			if (!fresh) return;
			await updateBook(bookId, {
				aiSummary: result.summary,
				aiTopics: result.topics,
				aiCheckedAt: Date.now(),
				aiProvider: p,
				// Open Library's "translation of" wins; the AI only fills a gap.
				...(fresh.originalTitle ? {} : { originalTitle: result.originalTitle })
			});
		});
		return { provider: p };
	}
	throw new AiError(failures.join(' · '));
}
