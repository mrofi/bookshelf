<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { formatPrice, t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';

	import CheckIcon from '@lucide/svelte/icons/check';

	let {
		book,
		view = 'grid',
		selected = null,
		ontoggle
	}: {
		book: Book;
		view?: 'grid' | 'list';
		/** null: not selecting, the card opens the book. */
		selected?: boolean | null;
		ontoggle?: () => void;
	} = $props();
	const selecting = $derived(selected !== null);

	const title = $derived(book.title || t('library.untitled'));
	const authors = $derived(book.authors.join(', '));
</script>

{#snippet mark()}
	<span
		class={cn(
			'flex size-6 shrink-0 items-center justify-center rounded-full border-2 shadow-sm',
			selected
				? 'border-primary bg-primary text-primary-foreground'
				: 'border-white bg-black/30 text-transparent'
		)}
		aria-hidden="true"
	>
		<CheckIcon class="size-4" />
	</span>
{/snippet}

{#if view === 'grid'}
	<svelte:element
		this={selecting ? 'button' : 'a'}
		href={selecting ? undefined : `/book/${book.id}`}
		type={selecting ? 'button' : undefined}
		role={selecting ? 'checkbox' : undefined}
		aria-checked={selecting ? !!selected : undefined}
		onclick={selecting ? ontoggle : undefined}
		class="group relative flex w-full min-w-0 flex-col gap-2 text-left"
	>
		<BookCover
			{book}
			size="thumb"
			class={cn(
				'shadow-sm ring-1 ring-border transition-transform group-hover:-translate-y-0.5',
				selected && 'ring-2 ring-primary'
			)}
		/>
		{#if selecting}<span class="absolute top-1.5 left-1.5">{@render mark()}</span>{/if}
		<div class="min-w-0">
			<p class="line-clamp-2 text-sm leading-snug font-medium">{title}</p>
			{#if authors}
				<p class="truncate text-xs text-muted-foreground">{authors}</p>
			{/if}
		</div>
	</svelte:element>
{:else}
	<svelte:element
		this={selecting ? 'button' : 'a'}
		href={selecting ? undefined : `/book/${book.id}`}
		type={selecting ? 'button' : undefined}
		role={selecting ? 'checkbox' : undefined}
		aria-checked={selecting ? !!selected : undefined}
		onclick={selecting ? ontoggle : undefined}
		class={cn(
			'flex w-full items-center gap-4 rounded-lg border border-border bg-card p-3 text-left transition-colors hover:bg-accent/50',
			selected && 'border-primary'
		)}
	>
		{#if selecting}{@render mark()}{/if}
		<BookCover {book} size="thumb" class="w-12 shrink-0" />
		<div class="min-w-0 flex-1">
			<p class="truncate font-medium">{title}</p>
			{#if authors}
				<p class="truncate text-sm text-muted-foreground">{authors}</p>
			{/if}
		</div>
		{#if book.price != null}
			<span class="shrink-0 text-sm text-muted-foreground tabular-nums">
				{formatPrice(book.price, book.currency || 'IDR')}
			</span>
		{/if}
	</svelte:element>
{/if}
