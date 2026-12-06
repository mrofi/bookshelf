<script lang="ts">
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import X from '@lucide/svelte/icons/x';
	import { normalizeTags } from '#lib/db/books.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		tags,
		suggestions,
		onchange
	}: { tags: string[]; suggestions: string[]; onchange: (tags: string[]) => void } = $props();

	let text = $state('');
	const listId = `tags-${Math.random().toString(36).slice(2)}`;
	const available = $derived(
		suggestions.filter((s) => !tags.some((x) => x.toLowerCase() === s.toLowerCase()))
	);

	function commit() {
		const parts = text.split(',');
		text = '';
		if (parts.every((p) => !p.trim())) return;
		onchange(normalizeTags([...tags, ...parts]));
	}

	function onkeydown(e: KeyboardEvent) {
		if (e.key === 'Enter' || e.key === ',') {
			e.preventDefault();
			commit();
		} else if (e.key === 'Backspace' && text === '' && tags.length) {
			onchange(tags.slice(0, -1));
		}
	}
</script>

<div class="flex flex-col gap-2">
	{#if tags.length}
		<ul class="flex flex-wrap gap-1.5">
			{#each tags as tag (tag)}
				<li>
					<Badge variant="secondary" class="h-6 gap-1 pr-1">
						{tag}
						<button
							type="button"
							class="rounded-full p-0.5 hover:bg-foreground/10"
							aria-label={t('book.form.tagRemove', { tag })}
							onclick={() => onchange(tags.filter((x) => x !== tag))}
						>
							<X class="size-3" />
						</button>
					</Badge>
				</li>
			{/each}
		</ul>
	{/if}
	<Input
		bind:value={text}
		{onkeydown}
		onblur={commit}
		list={listId}
		placeholder={t('book.form.tagsPlaceholder')}
		aria-label={t('book.tags')}
		enterkeyhint="done"
	/>
	<datalist id={listId}>
		{#each available as s (s)}
			<option value={s}></option>
		{/each}
	</datalist>
</div>
