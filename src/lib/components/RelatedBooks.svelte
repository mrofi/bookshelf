<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { findRelated } from '#lib/related.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let { book, shelf }: { book: Book; shelf: Book[] } = $props();

	const related = $derived(findRelated(book, shelf));
</script>

{#if related.length}
	<section class="flex flex-col gap-2">
		<h2 class="text-sm font-medium">{t('related.title')}</h2>
		<ul class="flex flex-col gap-2">
			{#each related as r (r.book.id)}
				<li>
					<a
						href="/book/{r.book.id}"
						class="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5 transition-colors hover:bg-accent/50"
					>
						<BookCover book={r.book} size="thumb" class="w-10 shrink-0" />
						<div class="flex min-w-0 flex-1 flex-col gap-1">
							<p class="truncate text-sm font-medium">
								{r.book.title || t('book.untitled')}
							</p>
							{#if r.book.authors.length}
								<p class="truncate text-xs text-muted-foreground">{r.book.authors.join(', ')}</p>
							{/if}
							<div class="flex flex-wrap items-center gap-1.5">
								<Badge variant={r.kind === 'topic' ? 'outline' : 'secondary'}>
									{t(`related.kind.${r.kind}`)}
								</Badge>
								{#if r.topics.length}
									<span class="truncate text-xs text-muted-foreground">
										{r.topics.slice(0, 3).join(' · ')}
									</span>
								{/if}
							</div>
						</div>
					</a>
				</li>
			{/each}
		</ul>
	</section>
{/if}
