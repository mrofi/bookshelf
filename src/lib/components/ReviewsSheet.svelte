<script lang="ts">
	import { goto } from '$app/navigation';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Star from '@lucide/svelte/icons/star';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import ThumbsUp from '@lucide/svelte/icons/thumbs-up';
	import ThumbsDown from '@lucide/svelte/icons/thumbs-down';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { NoAiProviderError } from '#lib/ai/analyze.js';
	import { PROVIDER_LABELS } from '#lib/ai/providers.js';
	import {
		fetchOpenLibraryRating,
		loadReviews,
		reviewCacheKey,
		reviewLinks,
		saveReviews,
		summarizeReviews,
		type Rating,
		type ReviewBook,
		type ReviewSummary
	} from '#lib/reviews.js';
	import { formatDate, i18n, t } from '#lib/i18n/index.svelte.js';

	let { book, open = $bindable(false) }: { book: ReviewBook; open: boolean } = $props();

	const links = $derived(reviewLinks(book));
	const key = $derived(reviewCacheKey(book));

	let summary = $state<ReviewSummary | null>(null);
	let busy = $state(false);
	let error = $state<string | null>(null);
	let noKey = $state(false);
	let rating = $state<Rating | null>(null);

	// Load what this device already knows each time the sheet opens for a book.
	$effect(() => {
		if (!open) return;
		summary = loadReviews(key);
		error = null;
		noKey = false;
		rating = null;
		const work = book.workKey;
		if (work && navigator.onLine) {
			fetchOpenLibraryRating(work)
				.then((r) => (rating = r))
				.catch(() => {});
		}
	});

	async function summarize() {
		if (busy) return;
		busy = true;
		error = null;
		noKey = false;
		try {
			const r = await summarizeReviews($state.snapshot(book), i18n.locale);
			summary = r;
			saveReviews(key, r);
		} catch (e) {
			if (e instanceof NoAiProviderError) noKey = true;
			else error = e instanceof Error ? e.message : String(e);
		} finally {
			busy = false;
		}
	}

	const fmtRating = (n: number) =>
		n.toLocaleString(i18n.locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
</script>

{#snippet stars(value: number, count: number | null)}
	<span class="inline-flex items-center gap-1 text-sm tabular-nums">
		<Star class="size-3.5 fill-amber-400 text-amber-500" />
		<span class="font-medium">{fmtRating(value)}</span>
		<span class="text-xs text-muted-foreground">
			/ 5{#if count}&nbsp;· {t('reviews.ratings', {
					count: count.toLocaleString(i18n.locale)
				})}{/if}
		</span>
	</span>
{/snippet}

<Sheet.Root bind:open>
	<Sheet.Content side="bottom" class="max-h-[90vh]">
		<Sheet.Header>
			<Sheet.Title>{t('reviews.title')}</Sheet.Title>
			<Sheet.Description class="line-clamp-2">
				{book.title}{book.authors.length ? ` · ${book.authors.join(', ')}` : ''}
			</Sheet.Description>
		</Sheet.Header>

		<div class="flex min-h-0 flex-col gap-6 overflow-y-auto px-4 pb-6">
			<section class="flex flex-col gap-3" aria-live="polite">
				<div class="flex items-center justify-between gap-2">
					<h3 class="text-sm font-medium">{t('reviews.summaryTitle')}</h3>
					<Button
						size="xs"
						variant={summary ? 'outline' : 'default'}
						onclick={summarize}
						disabled={busy}
						aria-busy={busy}
					>
						<Sparkles />
						{busy
							? t('reviews.searching')
							: summary
								? t('reviews.refresh')
								: t('reviews.summarize')}
					</Button>
				</div>

				{#if busy}
					<p class="text-sm text-muted-foreground">{t('reviews.searchingHint')}</p>
				{:else if noKey}
					<div class="flex flex-col items-start gap-2 rounded-lg border border-dashed p-3">
						<p class="text-sm text-muted-foreground">{t('reviews.noKey')}</p>
						<Button size="xs" variant="outline" onclick={() => goto('/settings#ai')}>
							{t('related.openSettings')}
						</Button>
					</div>
				{:else if error}
					<p class="text-sm text-destructive">{t('reviews.failed', { message: error })}</p>
				{/if}

				{#if summary && !busy}
					<div class="flex flex-col gap-3">
						<p class="text-sm">{summary.overall}</p>
						{#if summary.ages}
							<p class="text-sm">
								<span class="font-medium">{t('reviews.ages')}</span>
								{summary.ages}
							</p>
						{/if}
						{#if summary.praise.length}
							<ul class="flex flex-col gap-1">
								{#each summary.praise as p, i (i)}
									<li class="flex gap-2 text-sm">
										<ThumbsUp class="mt-0.5 size-3.5 shrink-0 text-primary" />{p}
									</li>
								{/each}
							</ul>
						{/if}
						{#if summary.criticism.length}
							<ul class="flex flex-col gap-1">
								{#each summary.criticism as c, i (i)}
									<li class="flex gap-2 text-sm">
										<ThumbsDown class="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />{c}
									</li>
								{/each}
							</ul>
						{/if}
						{#if summary.sources.length}
							<ul class="flex flex-col gap-2">
								{#each summary.sources as s (s.url)}
									<li>
										<a
											href={s.url}
											target="_blank"
											rel="noopener noreferrer"
											class="flex flex-col gap-1 rounded-lg border border-border bg-card p-3 transition-colors hover:bg-accent/50"
										>
											<span class="flex items-center justify-between gap-2">
												<span class="flex min-w-0 items-center gap-1.5 text-sm font-medium">
													<span class="truncate">{s.site}</span>
													<ExternalLink class="size-3 shrink-0 text-muted-foreground" />
												</span>
												{#if s.rating !== null}{@render stars(s.rating, s.ratingCount)}{/if}
											</span>
											{#if s.says}<span class="text-sm text-muted-foreground">{s.says}</span>{/if}
										</a>
									</li>
								{/each}
							</ul>
						{/if}
						<p class="text-xs text-muted-foreground">
							{t('reviews.by', {
								provider: PROVIDER_LABELS[summary.provider] ?? summary.provider,
								date: formatDate(summary.checkedAt)
							})}
						</p>
					</div>
				{:else if !busy && !noKey && !error}
					<p class="text-sm text-muted-foreground">{t('reviews.summaryHint')}</p>
				{/if}
			</section>

			{#if rating}
				<section class="flex flex-col gap-2">
					<h3 class="text-sm font-medium">{t('reviews.readerRating')}</h3>
					<a
						href="https://openlibrary.org/works/{book.workKey}"
						target="_blank"
						rel="noopener noreferrer"
						class="flex items-center justify-between gap-2 rounded-lg border border-border bg-card p-3 hover:bg-accent/50"
					>
						<span class="text-sm font-medium">Open Library</span>
						{@render stars(rating.average, rating.count)}
					</a>
				</section>
			{/if}

			{#if links.length}
				<section class="flex flex-col gap-2">
					<h3 class="text-sm font-medium">{t('reviews.readOn')}</h3>
					<div class="grid grid-cols-2 gap-2">
						{#each links as l (l.id)}
							<Button
								variant="outline"
								class="justify-between"
								href={l.url}
								target="_blank"
								rel="noopener noreferrer"
							>
								<span class="truncate">{l.name}</span>
								<ExternalLink class="size-3.5 text-muted-foreground" />
							</Button>
						{/each}
					</div>
					<p class="text-xs text-muted-foreground">{t('reviews.readOnHint')}</p>
				</section>
			{/if}
		</div>
	</Sheet.Content>
</Sheet.Root>
