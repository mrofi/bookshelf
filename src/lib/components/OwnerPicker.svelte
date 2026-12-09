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
		label = t('book.owners'),
		/** Offer "No one" (the book form); bulk edit clears with its own button. */
		allowNone = true,
		showLabel = true
	}: {
		people: Person[];
		/** The owners' ids (empty: no one). A book can belong to several people. */
		value: string[];
		onchange: (ids: string[]) => void;
		label?: string;
		allowNone?: boolean;
		/** false: the caller shows its own heading (the label stays for screen readers). */
		showLabel?: boolean;
	} = $props();
</script>

{#snippet option(on: boolean, text: string, pick: () => void, person: Person | null)}
	<button
		type="button"
		role="checkbox"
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
	<div role="group" aria-labelledby="owner-label" class="flex flex-wrap gap-2">
		{#each people as p (p.id)}
			{@const on = value.includes(p.id)}
			{@render option(
				on,
				p.name,
				() => onchange(on ? value.filter((x) => x !== p.id) : [...value, p.id]),
				p
			)}
		{/each}
		{#if allowNone}
			{@render option(value.length === 0, t('book.noOwner'), () => onchange([]), null)}
		{/if}
	</div>
</div>
