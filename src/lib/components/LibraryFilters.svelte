<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { parsePrice } from '#lib/currencies.js';
	import { i18n, t } from '#lib/i18n/index.svelte.js';
	import type { Label, LabelValue } from '#lib/db/schema.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import type { Person } from '#lib/people.js';
	import {
		filterCount,
		MISSING_FIELDS,
		NO_FILTERS,
		NO_OWNER,
		parseNumber,
		READING_STATES,
		type Facet,
		type LibraryFacets,
		type LibraryQuery
	} from '#lib/library.js';

	export type Filters = Omit<LibraryQuery, 'text' | 'sort' | 'dir'>;

	let {
		labels,
		values,
		people = [],
		me,
		facets,
		filters = $bindable()
	}: {
		labels: Label[];
		values: LabelValue[];
		people?: Person[];
		/** Listed first, as "My books". */
		me?: Person;
		facets: LibraryFacets;
		filters: Filters;
	} = $props();

	/** Longer lists start folded and get a search box. */
	const SHOWN = 12;

	function toggle(list: string[], item: string): string[] {
		return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
	}
	function set<K extends keyof Filters>(key: K, value: Filters[K]) {
		filters = { ...filters, [key]: value };
	}

	const active = $derived(filterCount({ ...filters, text: '', sort: 'added', dir: 'asc' }) > 0);
	const groups = $derived(
		labels
			.map((l) => ({
				label: l,
				// Only values some shown book has, plus picked ones (to unpick).
				values: values.filter(
					(v) =>
						v.labelId === l.id &&
						((facets.labelValues.get(v.id) ?? 0) > 0 || filters.labelValueIds.includes(v.id))
				)
			}))
			.filter((g) => g.values.length > 0)
	);

	/** You first, then everyone else, then books that belong to no one. */
	const owners = $derived(
		[
			...(me ? [{ id: me.id, name: `${me.name} (${t('profile.isYou')})`, person: me }] : []),
			...people.filter((p) => p.id !== me?.id).map((p) => ({ id: p.id, name: p.name, person: p })),
			{ id: NO_OWNER, name: t('library.filters.noOwner'), person: null }
		].filter((o) => (facets.owners.get(o.id) ?? 0) > 0 || filters.owners.includes(o.id))
	);

	// Range inputs keep their own text so half-typed numbers aren't rewritten.
	const show = (n: number | null) => (n === null ? '' : String(n));
	let priceMin = $state(show(filters.priceMin));
	let priceMax = $state(show(filters.priceMax));
	let yearMin = $state(show(filters.yearMin));
	let yearMax = $state(show(filters.yearMax));
	const price = (s: string) => (s.trim() ? parsePrice(s, i18n.locale) : null);
	const year = (s: string) => (/^\d{4}$/.test(s.trim()) ? Number(s.trim()) : null);

	// Number labels: a min–max pair each, shown when some book has a number for it.
	const numberLabels = $derived(
		labels.filter(
			(l) =>
				l.kind === 'number' &&
				((facets.numberLabels.get(l.id) ?? 0) > 0 || filters.numbers?.[l.id] !== undefined)
		)
	);
	const numText = $state<Record<string, { min: string; max: string }>>(
		Object.fromEntries(
			Object.entries(filters.numbers ?? {}).map(([k, r]) => [
				k,
				{ min: show(r.min), max: show(r.max) }
			])
		)
	);
	function setNumber(id: string, side: 'min' | 'max', raw: string) {
		numText[id] = { ...(numText[id] ?? { min: '', max: '' }), [side]: raw };
		const cur = filters.numbers?.[id] ?? { min: null, max: null };
		const next = { ...cur, [side]: parseNumber(raw) };
		const all = { ...(filters.numbers ?? {}) };
		if (next.min === null && next.max === null) delete all[id];
		else all[id] = next;
		set('numbers', all);
	}

	let search = $state<Record<string, string>>({ authors: '', publishers: '' });
	let expanded = $state<Record<string, boolean>>({});

	function clear() {
		filters = { ...NO_FILTERS };
		priceMin = priceMax = yearMin = yearMax = '';
		for (const k of Object.keys(numText)) delete numText[k];
	}
</script>

{#snippet chip(on: boolean, text: string, onclick: () => void, count?: number)}
	<button type="button" aria-pressed={on} {onclick}>
		<Badge variant={on ? 'default' : 'outline'} class="h-7 px-3 text-sm">
			{text}{#if count !== undefined}<span class="ml-1 opacity-60">{count}</span>{/if}
		</Badge>
	</button>
{/snippet}

{#snippet heading(text: string)}
	<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{text}</h3>
{/snippet}

{#snippet facetList(
	key: 'authors' | 'publishers' | 'languages' | 'tags',
	list: Facet[],
	title: string
)}
	{#if list.length}
		{@const q = (search[key] ?? '').trim().toLowerCase()}
		{@const matching = q ? list.filter((f) => f.name.toLowerCase().includes(q)) : list}
		{@const picked = filters[key]}
		{@const visible = expanded[key] || q ? matching : matching.slice(0, SHOWN)}
		<section class="flex flex-col gap-2">
			{@render heading(title)}
			{#if list.length > SHOWN && key !== 'languages'}
				<Input
					type="search"
					class="h-8"
					placeholder={t('library.filters.searchList')}
					aria-label={`${title}: ${t('library.filters.searchList')}`}
					bind:value={search[key]}
				/>
			{/if}
			<div class="flex flex-wrap gap-2">
				{#each visible as f (f.key)}
					{@render chip(
						picked.some((p) => p.toLowerCase() === f.name.toLowerCase()),
						f.name,
						() =>
							set(
								key,
								picked.some((p) => p.toLowerCase() === f.name.toLowerCase())
									? picked.filter((p) => p.toLowerCase() !== f.name.toLowerCase())
									: [...picked, f.name]
							),
						f.count
					)}
				{/each}
			</div>
			{#if !q && matching.length > SHOWN}
				<Button
					variant="link"
					size="sm"
					class="self-start px-0"
					onclick={() => (expanded[key] = !expanded[key])}
				>
					{expanded[key]
						? t('library.filters.showLess')
						: t('library.filters.showAll', { count: matching.length })}
				</Button>
			{/if}
		</section>
	{/if}
{/snippet}

<div class="flex flex-col gap-6 overflow-y-auto px-4 pb-4">
	<label class="flex items-center gap-3 text-sm">
		<Checkbox checked={filters.incomplete} onCheckedChange={(v) => set('incomplete', v === true)} />
		{t('library.filters.incomplete')}
	</label>

	{#if people.length && owners.length}
		<section class="flex flex-col gap-2">
			{@render heading(t('library.filters.owner'))}
			<div class="flex flex-wrap gap-2">
				{#each owners as o (o.id)}
					{@const on = filters.owners.includes(o.id)}
					<button
						type="button"
						aria-pressed={on}
						onclick={() => set('owners', toggle(filters.owners, o.id))}
					>
						<Badge variant={on ? 'default' : 'outline'} class="h-7 gap-1.5 pr-3 pl-0.5 text-sm">
							<PersonAvatar avatar={o.person?.avatar} class="size-6" />
							{o.name}<span class="opacity-60">{facets.owners.get(o.id) ?? 0}</span>
						</Badge>
					</button>
				{/each}
			</div>
		</section>
	{/if}

	<section class="flex flex-col gap-2">
		{@render heading(t('library.filters.reading'))}
		<div class="flex flex-wrap gap-2">
			{#each READING_STATES as r (r)}
				{@render chip(
					filters.reading.includes(r),
					t(`library.filters.readingState.${r}`),
					() => set('reading', toggle(filters.reading, r) as Filters['reading']),
					facets.reading.get(r) ?? 0
				)}
			{/each}
		</div>
	</section>

	<section class="flex flex-col gap-2">
		{@render heading(t('library.filters.missing'))}
		<div class="flex flex-wrap gap-2">
			{#each MISSING_FIELDS as f (f)}
				{@render chip(filters.missing.includes(f), t(`library.filters.field.${f}`), () =>
					set('missing', toggle(filters.missing, f) as Filters['missing'])
				)}
			{/each}
		</div>
	</section>

	{#each groups as g (g.label.id)}
		<section class="flex flex-col gap-2">
			{@render heading(g.label.name)}
			<div class="flex flex-wrap gap-2">
				{#each g.values as v (v.id)}
					{@render chip(
						filters.labelValueIds.includes(v.id),
						v.name,
						() => set('labelValueIds', toggle(filters.labelValueIds, v.id)),
						facets.labelValues.get(v.id) ?? 0
					)}
				{/each}
			</div>
		</section>
	{/each}

	{@render facetList('tags', facets.tags, t('library.filters.tags'))}

	{@render facetList('authors', facets.authors, t('library.filters.authors'))}
	{@render facetList('publishers', facets.publishers, t('library.filters.publishers'))}
	{@render facetList('languages', facets.languages, t('library.filters.languages'))}

	<section class="flex flex-col gap-2">
		{@render heading(t('library.filters.price'))}
		<div class="flex items-center gap-2">
			<Input
				inputmode="decimal"
				placeholder={t('library.filters.min')}
				aria-label={`${t('library.filters.price')} ${t('library.filters.min')}`}
				bind:value={priceMin}
				oninput={() => set('priceMin', price(priceMin))}
			/>
			<span class="text-muted-foreground">–</span>
			<Input
				inputmode="decimal"
				placeholder={t('library.filters.max')}
				aria-label={`${t('library.filters.price')} ${t('library.filters.max')}`}
				bind:value={priceMax}
				oninput={() => set('priceMax', price(priceMax))}
			/>
		</div>
	</section>

	{#each numberLabels as l (l.id)}
		<section class="flex flex-col gap-2">
			{@render heading(l.name)}
			<div class="flex items-center gap-2">
				<Input
					inputmode="decimal"
					placeholder={t('library.filters.min')}
					aria-label={`${l.name} ${t('library.filters.min')}`}
					value={numText[l.id]?.min ?? ''}
					oninput={(e) => setNumber(l.id, 'min', e.currentTarget.value)}
				/>
				<span class="text-muted-foreground">–</span>
				<Input
					inputmode="decimal"
					placeholder={t('library.filters.max')}
					aria-label={`${l.name} ${t('library.filters.max')}`}
					value={numText[l.id]?.max ?? ''}
					oninput={(e) => setNumber(l.id, 'max', e.currentTarget.value)}
				/>
			</div>
		</section>
	{/each}

	<section class="flex flex-col gap-2">
		{@render heading(t('library.filters.year'))}
		<div class="flex items-center gap-2">
			<Input
				inputmode="numeric"
				placeholder={t('library.filters.from')}
				aria-label={`${t('library.filters.year')} ${t('library.filters.from')}`}
				bind:value={yearMin}
				oninput={() => set('yearMin', year(yearMin))}
			/>
			<span class="text-muted-foreground">–</span>
			<Input
				inputmode="numeric"
				placeholder={t('library.filters.to')}
				aria-label={`${t('library.filters.year')} ${t('library.filters.to')}`}
				bind:value={yearMax}
				oninput={() => set('yearMax', year(yearMax))}
			/>
		</div>
	</section>

	<Button variant="outline" disabled={!active} onclick={clear}>{t('library.filters.clear')}</Button>
</div>
