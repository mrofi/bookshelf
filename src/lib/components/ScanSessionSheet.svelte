<script lang="ts">
	import { db, type Book } from '#lib/db/schema.js';
	import { live } from '#lib/db/live.svelte.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import BookCard from '#lib/components/BookCard.svelte';
	import { listBooks } from '#lib/db/books.js';
	import { findRelated } from '#lib/related.js';
	import ListIcon from '@lucide/svelte/icons/list';
	import { t } from '#lib/i18n/index.svelte.js';

	/** `ids` is the session's list of created book ids, newest last. */
	let { ids, onbooks }: { ids: string[]; onbooks?: (books: Book[]) => void } = $props();

	// Re-subscribes when the id list changes; Dexie changes (title/cover arriving) re-emit on their own.
	const books = live(
		async () => {
			const rows = await db.books.bulkGet([...ids].reverse());
			return rows.filter((b): b is Book => !!b && b.deletedAt === null);
		},
		[] as Book[],
		() => ids.length
	);

	const shelf = live(() => listBooks(), [] as Book[]);
	const relatedTitles = (b: Book) =>
		findRelated(b, shelf.value)
			.map((r) => r.book.title || t('book.untitled'))
			.slice(0, 3)
			.join(', ');

	$effect(() => {
		onbooks?.(books.value);
	});
</script>

<Sheet.Root>
	<Sheet.Trigger>
		{#snippet child({ props })}
			<Button {...props} variant="secondary" size="sm" disabled={ids.length === 0}>
				<ListIcon />
				{t('scan.session.button')}
				<span class="tabular-nums">({ids.length})</span>
			</Button>
		{/snippet}
	</Sheet.Trigger>
	<Sheet.Content side="bottom" class="max-h-[80dvh] overflow-y-auto">
		<Sheet.Header>
			<Sheet.Title>{t('scan.session.title')}</Sheet.Title>
			<Sheet.Description>
				{t('scan.session.count', { count: ids.length })}
			</Sheet.Description>
		</Sheet.Header>
		<div class="flex flex-col gap-2 px-4 pb-6">
			{#each books.value as book (book.id)}
				{@const rel = relatedTitles(book)}
				<div class="flex flex-col gap-1">
					<BookCard {book} view="list" />
					{#if rel}
						<p class="px-1 text-xs text-muted-foreground">
							{t('related.scanNote', { titles: rel })}
						</p>
					{/if}
				</div>
			{:else}
				<p class="py-6 text-center text-sm text-muted-foreground">{t('scan.session.empty')}</p>
			{/each}
		</div>
	</Sheet.Content>
</Sheet.Root>
