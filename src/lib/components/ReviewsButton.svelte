<script lang="ts">
	import { untrack } from 'svelte';
	import MessageSquareQuote from '@lucide/svelte/icons/message-square-quote';
	import Star from '@lucide/svelte/icons/star';
	import { Button } from '#lib/components/ui/button/index.js';
	import ReviewsSheet from '#lib/components/ReviewsSheet.svelte';
	import {
		getSiteReviews,
		goodreadsRating,
		loadSiteReviews,
		reviewCacheKey,
		type ReviewBook
	} from '#lib/reviews.js';
	import { i18n, t } from '#lib/i18n/index.svelte.js';

	/** Opens the reviews panel; shows Goodreads' rating on the button once it is known. */
	let { book, class: className = '' }: { book: ReviewBook; class?: string } = $props();

	let open = $state(false);
	let rating = $state<number | null>(null);
	const key = $derived(reviewCacheKey(book));

	// From this device, or asked once a week (the panel then opens with it already there).
	$effect(() => {
		const k = key;
		const b = untrack(() => $state.snapshot(book));
		rating = goodreadsRating(loadSiteReviews(k));
		if (rating !== null || !navigator.onLine || !(b.title.trim() || b.isbn13)) return;
		getSiteReviews(b)
			.then((r) => {
				if (k === key) rating = goodreadsRating(r);
			})
			.catch(() => {});
	});
</script>

<Button variant="outline" class="h-auto min-h-10 {className}" onclick={() => (open = true)}>
	{#if rating !== null}
		<Star class="fill-amber-400 text-amber-500" />
		<span class="tabular-nums">{rating.toLocaleString(i18n.locale)}</span>
		<span class="text-muted-foreground">·</span>
	{:else}
		<MessageSquareQuote />
	{/if}
	{t('reviews.short')}
</Button>
<ReviewsSheet {book} bind:open />
