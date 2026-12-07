<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import { Button } from '#lib/components/ui/button/index.js';
	import { db } from '#lib/db/schema.js';
	import {
		checkSimilar,
		getAiConfig,
		readyProviders,
		setAiConfig,
		type AiConfig
	} from '#lib/ai/analyze.js';
	import { KEY_PAGES, PROVIDER_LABELS, testAiKey, type ProviderId } from '#lib/ai/providers.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import ModelSelect from './ModelSelect.svelte';

	let config = $state<AiConfig | null>(null);
	let saved = $state('');
	const dirty = $derived(config !== null && JSON.stringify(config) !== saved);
	let tests = $state<Partial<Record<ProviderId, { ok: boolean; message?: string } | 'running'>>>(
		{}
	);

	onMount(async () => {
		config = await getAiConfig();
		saved = JSON.stringify(config);
		await countUnchecked();
	});

	function move(i: number, by: -1 | 1) {
		if (!config) return;
		const o = [...config.order];
		[o[i], o[i + by]] = [o[i + by]!, o[i]!];
		config.order = o;
	}

	async function save() {
		if (!config) return;
		// A plain copy: IndexedDB can't store Svelte's reactive proxies.
		const c = $state.snapshot(config) as AiConfig;
		const clean: AiConfig = {
			order: [...c.order],
			keys: Object.fromEntries(Object.entries(c.keys).map(([k, v]) => [k, (v ?? '').trim()])),
			models: Object.fromEntries(Object.entries(c.models).map(([k, v]) => [k, (v ?? '').trim()]))
		};
		try {
			await setAiConfig(clean);
		} catch (e) {
			console.error('saving AI settings failed', e);
			toast.error(t('labels.saveFailed'));
			return;
		}
		config = clean;
		saved = JSON.stringify(clean);
		toast.success(t('ai.saved'));
	}

	async function test(p: ProviderId) {
		if (!config) return;
		tests[p] = 'running';
		tests[p] = await testAiKey(p, (config.keys[p] ?? '').trim(), (config.models[p] ?? '').trim());
	}

	// ---- check every book not checked yet ----
	let unchecked = $state(0);
	let running = $state(false);
	let stopRequested = false;
	let done = $state(0);
	let total = $state(0);
	let failed = $state(0);

	async function uncheckedBooks() {
		const books = await db.books
			.filter((b) => b.deletedAt === null && !b.aiCheckedAt && !!(b.title || b.isbn13))
			.toArray();
		// Books Open Library knows nothing about first: they gain the most.
		return books.sort(
			(a, b) =>
				Number(!!a.workKey || (a.subjects ?? []).length > 0) -
				Number(!!b.workKey || (b.subjects ?? []).length > 0)
		);
	}
	async function countUnchecked() {
		unchecked = (await uncheckedBooks()).length;
	}

	async function runAll() {
		if (running || !config) return;
		if (readyProviders(config).length === 0) return void toast.info(t('related.noKey'));
		if (dirty) await save();
		const books = await uncheckedBooks();
		running = true;
		stopRequested = false;
		done = failed = 0;
		total = books.length;
		for (const b of books) {
			if (stopRequested) break;
			try {
				await checkSimilar(b.id);
			} catch {
				failed++;
			}
			done++;
		}
		running = false;
		await countUnchecked();
		toast.success(t('ai.bulkDone', { done: done - failed, failed }));
	}
</script>

{#if config}
	<section id="ai" class="flex flex-col gap-3">
		<h2 class="font-display text-xl font-semibold">{t('ai.title')}</h2>
		<p class="text-sm text-muted-foreground">{t('ai.intro')}</p>

		<ol class="flex flex-col gap-3">
			{#each config.order as p, i (p)}
				{@const result = tests[p]}
				<li class="flex flex-col gap-2 rounded-lg border border-border p-3">
					<div class="flex items-center gap-2">
						<span class="w-5 text-sm text-muted-foreground tabular-nums">{i + 1}.</span>
						<span class="flex-1 text-sm font-medium">{PROVIDER_LABELS[p]}</span>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={t('ai.moveUp')}
							disabled={i === 0}
							onclick={() => move(i, -1)}
						>
							<ArrowUp />
						</Button>
						<Button
							size="icon-sm"
							variant="ghost"
							aria-label={t('ai.moveDown')}
							disabled={i === config.order.length - 1}
							onclick={() => move(i, 1)}
						>
							<ArrowDown />
						</Button>
					</div>
					<div class="grid gap-2 sm:grid-cols-2">
						<input
							type="password"
							autocomplete="off"
							spellcheck="false"
							placeholder={t('ai.keyPlaceholder')}
							aria-label={t('ai.keyFor', { provider: PROVIDER_LABELS[p] })}
							bind:value={config.keys[p]}
							class="h-9 min-w-0 rounded-md border border-input bg-background px-3 text-sm"
						/>
						<ModelSelect
							provider={p}
							key={config.keys[p] ?? ''}
							label={t('ai.modelFor', { provider: PROVIDER_LABELS[p] })}
							bind:value={() => config!.models[p] ?? '', (v) => (config!.models[p] = v)}
						/>
					</div>
					<div class="flex flex-wrap items-center gap-3">
						<Button
							size="xs"
							variant="outline"
							disabled={!(config.keys[p] ?? '').trim() || result === 'running'}
							onclick={() => test(p)}
						>
							{result === 'running' ? t('ai.testing') : t('ai.test')}
						</Button>
						<a
							href={KEY_PAGES[p]}
							target="_blank"
							rel="noopener noreferrer"
							class="text-xs underline underline-offset-2"
						>
							{t('ai.getKey')}
						</a>
						{#if result && result !== 'running'}
							<span
								role="status"
								class={[
									'text-xs break-words',
									result.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'
								]}
							>
								{result.ok ? t('ai.works') : t('ai.failed', { message: result.message ?? '' })}
							</span>
						{/if}
					</div>
				</li>
			{/each}
		</ol>
		<p class="text-xs text-muted-foreground">{t('ai.hint')}</p>
		<div><Button variant="outline" onclick={save} disabled={!dirty}>{t('ai.save')}</Button></div>

		<div class="flex flex-col gap-2 border-t pt-3">
			<p class="text-sm">{t('ai.bulkHint', { count: unchecked })}</p>
			<div class="flex flex-wrap items-center gap-2">
				{#if running}
					<Button variant="outline" onclick={() => (stopRequested = true)}>{t('ai.stop')}</Button>
					<span class="text-sm text-muted-foreground tabular-nums" role="status">
						{t('ai.progress', { done, total })}
					</span>
				{:else}
					<Button variant="outline" onclick={runAll} disabled={unchecked === 0}>
						{t('ai.bulk')}
					</Button>
				{/if}
			</div>
		</div>
	</section>
{/if}
