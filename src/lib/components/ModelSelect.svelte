<script lang="ts">
	import {
		DEFAULT_MODELS,
		SUGGESTED_MODELS,
		listModels,
		type ProviderId
	} from '#lib/ai/providers.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		provider,
		key,
		label,
		value = $bindable('')
	}: { provider: ProviderId; key: string; label: string; value?: string } = $props();

	const OTHER = '__other';
	let models = $state<string[]>([]);
	let status = $state<'idle' | 'loading' | 'failed'>('idle');
	let typing = $state(false);
	let loadedFor = '';

	// Fetch the list whenever a (different) key is entered.
	$effect(() => {
		const k = key.trim();
		if (!k || k === loadedFor) return;
		const timer = setTimeout(async () => {
			loadedFor = k;
			status = 'loading';
			try {
				models = await listModels(provider, k);
				status = 'idle';
			} catch {
				models = [];
				status = 'failed';
			}
		}, 500);
		return () => clearTimeout(timer);
	});

	const suggested = $derived(SUGGESTED_MODELS[provider]);
	const more = $derived(models.filter((m) => !suggested.includes(m)));
	const known = $derived([DEFAULT_MODELS[provider], ...suggested, ...more]);
	const custom = $derived(typing || (!!value && !known.includes(value)));
	const selected = $derived(custom ? OTHER : value);

	function choose(e: Event) {
		const v = (e.currentTarget as HTMLSelectElement).value;
		if (v === OTHER) {
			typing = true;
		} else {
			typing = false;
			value = v;
		}
	}
</script>

<div class="flex min-w-0 flex-col gap-1">
	<select
		aria-label={label}
		value={selected}
		onchange={choose}
		class="h-9 min-w-0 rounded-md border border-input bg-background px-2 text-sm"
	>
		<option value="">{t('ai.modelDefault', { model: DEFAULT_MODELS[provider] })}</option>
		<optgroup label={t('ai.modelsSuggested')}>
			{#each suggested as m (m)}
				<option value={m}>{m}</option>
			{/each}
		</optgroup>
		{#if more.length}
			<optgroup label={t('ai.modelsForKey')}>
				{#each more as m (m)}
					<option value={m}>{m}</option>
				{/each}
			</optgroup>
		{/if}
		<option value={OTHER}>{t('ai.modelOther')}</option>
	</select>
	{#if custom}
		<input
			type="text"
			autocomplete="off"
			spellcheck="false"
			placeholder={DEFAULT_MODELS[provider]}
			aria-label={label}
			bind:value
			class="h-9 min-w-0 rounded-md border border-input bg-background px-3 text-sm"
		/>
	{/if}
	{#if status === 'loading'}
		<span class="text-xs text-muted-foreground">{t('ai.modelsLoading')}</span>
	{:else if status === 'failed'}
		<span class="text-xs text-muted-foreground">{t('ai.modelsFailed')}</span>
	{/if}
</div>
