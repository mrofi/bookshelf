<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { formatPrice, t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';

	let { book, view = 'grid' }: { book: Book; view?: 'grid' | 'list' } = $props();

	const title = $derived(book.title || t('library.untitled'));
	const authors = $derived(book.authors.join(', '));
</script>

{#if view === 'grid'}
	<a href="/book/{book.id}" class="group flex min-w-0 flex-col gap-2">
		<BookCover
			{book}
			size="thumb"
			class="shadow-sm ring-1 ring-border transition-transform group-hover:-translate-y-0.5"
		/>
		<div class="min-w-0">
			<p class="line-clamp-2 text-sm leading-snug font-medium">{title}</p>
			{#if authors}
				<p class="truncate text-xs text-muted-foreground">{authors}</p>
			{/if}
		</div>
	</a>
{:else}
	<a
		href="/book/{book.id}"
		class={cn(
			'flex items-center gap-4 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/50'
		)}
	>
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
	</a>
{/if}
