<script lang="ts">
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import type { Person } from '#lib/people.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';
	import Check from '@lucide/svelte/icons/check';

	let {
		people,
		value,
		onchange,
		label = t('book.owner'),
		/** Offer "No one" (the book form); bulk edit has nothing to clear to. */
		allowNone = true,
		showLabel = true
	}: {
		people: Person[];
		/** A person's id, or null for no one. */
		value: string | null;
		onchange: (id: string | null) => void;
		label?: string;
		allowNone?: boolean;
		/** false: the caller shows its own heading (the label stays for screen readers). */
		showLabel?: boolean;
	} = $props();
</script>

{#snippet option(on: boolean, text: string, pick: () => void, person: Person | null)}
	<button
		type="button"
		role="radio"
		aria-checked={on}
		onclick={pick}
		class={cn(
			'inline-flex h-9 items-center gap-2 rounded-full border pr-3.5 pl-1 text-sm transition-colors',
			on
				? 'border-primary bg-primary text-primary-foreground'
				: 'border-border bg-background hover:bg-accent'
		)}
	>
		<PersonAvatar avatar={person?.avatar} class="size-7" />
		{text}
		{#if on}<Check class="-ml-0.5 size-[1.125rem]" strokeWidth={3.5} aria-hidden="true" />{/if}
	</button>
{/snippet}

<div class="flex flex-col gap-1.5">
	<span class={showLabel ? 'text-sm font-medium' : 'sr-only'} id="owner-label">{label}</span>
	<div role="radiogroup" aria-labelledby="owner-label" class="flex flex-wrap gap-2">
		{#each people as p (p.id)}
			{@render option(value === p.id, p.name, () => onchange(value === p.id ? null : p.id), p)}
		{/each}
		{#if allowNone}
			{@render option(value === null, t('book.noOwner'), () => onchange(null), null)}
		{/if}
	</div>
</div>
