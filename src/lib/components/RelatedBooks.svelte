<script lang="ts">
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { findRelated } from '#lib/related.js';
	import { checkSimilar, NoAiProviderError } from '#lib/ai/analyze.js';
	import { PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
	import { formatDate, t } from '#lib/i18n/index.svelte.js';

	let { book, shelf }: { book: Book; shelf: Book[] } = $props();

	const related = $derived(findRelated(book, shelf));
	let checking = $state(false);

	async function check() {
		if (checking) return;
		checking = true;
		try {
			const { provider } = await checkSimilar(book.id);
			toast.success(t('related.checked', { provider: PROVIDER_LABELS[provider] }));
		} catch (e) {
			if (e instanceof NoAiProviderError) {
				toast.info(t('related.noKey'), {
					action: { label: t('related.openSettings'), onClick: () => goto('/settings#ai') }
				});
			} else {
				toast.error(t('related.failed', { message: e instanceof Error ? e.message : String(e) }));
			}
		} finally {
			checking = false;
		}
	}
</script>

<section class="flex flex-col gap-2">
	<div class="flex flex-wrap items-center justify-between gap-2">
		<h2 class="text-sm font-medium">{t('related.title')}</h2>
		<Button size="xs" variant="outline" onclick={check} disabled={checking} aria-busy={checking}>
			<Sparkles />{checking ? t('related.checking') : t('related.check')}
		</Button>
	</div>

	{#if book.aiSummary}
		<p class="text-sm text-muted-foreground">
			{book.aiSummary}
			<span class="text-xs">
				({t('related.by', {
					provider: PROVIDER_LABELS[book.aiProvider as ProviderId] ?? book.aiProvider,
					date: book.aiCheckedAt ? formatDate(book.aiCheckedAt) : ''
				})})
			</span>
		</p>
	{/if}

	{#if related.length}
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
	{:else}
		<p class="text-sm text-muted-foreground">
			{book.aiCheckedAt ? t('related.none') : t('related.hint')}
		</p>
	{/if}
</section>
