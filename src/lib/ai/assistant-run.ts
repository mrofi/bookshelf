import { getAiConfig, NoAiProviderError, readyProviders } from './analyze.js';
import { AiError, ask, PROVIDER_LABELS, type ProviderId } from './providers.js';
import { buildAssistantPrompt, parsePlan, type Plan, type Shelf, type Turn } from './assistant.js';
import { createLabelValue, listLabelValues } from '#lib/db/labels.js';

/** Asks the user's AI providers in their order, until one gives a usable reply. */
export async function askLibrary(
	shelf: Shelf,
	request: string,
	history: Turn[],
	opts: { selected: boolean; locale: string; search?: boolean }
): Promise<Plan & { provider: ProviderId }> {
	const config = await getAiConfig();
	const providers = readyProviders(config);
	if (!providers.length) throw new NoAiProviderError();
	const { prompt, refs } = buildAssistantPrompt(shelf, request, history, {
		...opts,
		today: new Date().toISOString().slice(0, 10)
	});
	const failures: string[] = [];
	for (const p of providers) {
		try {
			const text = await ask(p, config.keys[p]!, (config.models[p] ?? '').trim(), prompt, {
				search: !!opts.search
			});
			return { ...parsePlan(text, refs, shelf), provider: p };
		} catch (e) {
			failures.push(`${PROVIDER_LABELS[p]}: ${e instanceof Error ? e.message : String(e)}`);
		}
	}
	throw new AiError(failures.join(' · '));
}

/** A choice label's value by name (any case), made when the label doesn't have it yet. */
export async function labelValueId(labelId: string, name: string): Promise<string> {
	const existing = (await listLabelValues(labelId)).find(
		(v) => v.name.toLowerCase() === name.toLowerCase()
	);
	return existing ? existing.id : (await createLabelValue(labelId, name)).id;
}
