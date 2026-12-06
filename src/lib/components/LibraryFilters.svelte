<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import type { Label, LabelValue } from '#lib/db/schema.js';

	let {
		labels,
		values,
		tags,
		labelValueIds = $bindable(),
		selectedTags = $bindable(),
		incomplete = $bindable()
	}: {
		labels: Label[];
		values: LabelValue[];
		tags: string[];
		labelValueIds: string[];
		selectedTags: string[];
		incomplete: boolean;
	} = $props();

	function toggle(list: string[], item: string): string[] {
		return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
	}

	const active = $derived(labelValueIds.length > 0 || selectedTags.length > 0 || incomplete);
	const groups = $derived(
		labels
			.map((l) => ({ label: l, values: values.filter((v) => v.labelId === l.id) }))
			.filter((g) => g.values.length > 0)
	);

	function clear() {
		labelValueIds = [];
		selectedTags = [];
		incomplete = false;
	}
</script>

<div class="flex flex-col gap-6 overflow-y-auto px-4 pb-4">
	<label class="flex items-center gap-3 text-sm">
		<Checkbox checked={incomplete} onCheckedChange={(v) => (incomplete = v === true)} />
		{t('library.filters.incomplete')}
	</label>

	{#each groups as g (g.label.id)}
		<section class="flex flex-col gap-2">
			<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
				{g.label.name}
			</h3>
			<div class="flex flex-wrap gap-2">
				{#each g.values as v (v.id)}
					{@const on = labelValueIds.includes(v.id)}
					<button
						type="button"
						aria-pressed={on}
						onclick={() => (labelValueIds = toggle(labelValueIds, v.id))}
					>
						<Badge variant={on ? 'default' : 'outline'} class="h-7 px-3 text-sm">{v.name}</Badge>
					</button>
				{/each}
			</div>
		</section>
	{/each}

	{#if tags.length}
		<section class="flex flex-col gap-2">
			<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
				{t('library.filters.tags')}
			</h3>
			<div class="flex flex-wrap gap-2">
				{#each tags as tag (tag)}
					{@const on = selectedTags.includes(tag)}
					<button
						type="button"
						aria-pressed={on}
						onclick={() => (selectedTags = toggle(selectedTags, tag))}
					>
						<Badge variant={on ? 'default' : 'outline'} class="h-7 px-3 text-sm">{tag}</Badge>
					</button>
				{/each}
			</div>
		</section>
	{/if}

	<Button variant="outline" disabled={!active} onclick={clear}>{t('library.filters.clear')}</Button>
</div>
