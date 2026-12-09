<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { formatPrice, t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';

	import CheckIcon from '@lucide/svelte/icons/check';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import { readingProgress } from '#lib/db/reading.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import type { Person } from '#lib/people.js';

	let {
		book,
		owners = [],
		view = 'grid',
		selected = null,
		ontoggle,
		onlongpress
	}: {
		book: Book;
		/** Shown as a small picture on the cover. */
		/** Shown as overlapping avatars at the cover's corner. */
		owners?: Person[];
		view?: 'grid' | 'list';
		/** null: not selecting, the card opens the book. */
		selected?: boolean | null;
		ontoggle?: () => void;
		/** Press and hold (touch, mouse or pen): starts selecting with this book. */
		onlongpress?: () => void;
	} = $props();

	// ---- press and hold ----
	const HOLD_MS = 500;
	/** A finger that moves this far is scrolling, not holding. */
	const MOVE_PX = 10;
	let holdTimer: ReturnType<typeof setTimeout> | null = null;
	let holdStart: { x: number; y: number } | null = null;
	/** When a hold fired; the click that follows the finger lifting is swallowed. */
	let heldAt = 0;

	function cancelHold() {
		if (holdTimer) clearTimeout(holdTimer);
		holdTimer = null;
		holdStart = null;
	}
	function onpointerdown(e: PointerEvent) {
		if (!onlongpress || e.button !== 0) return;
		cancelHold();
		holdStart = { x: e.clientX, y: e.clientY };
		holdTimer = setTimeout(() => {
			holdTimer = null;
			heldAt = Date.now();
			navigator.vibrate?.(30);
			onlongpress?.();
		}, HOLD_MS);
	}
	function onpointermove(e: PointerEvent) {
		if (holdStart && Math.hypot(e.clientX - holdStart.x, e.clientY - holdStart.y) > MOVE_PX)
			cancelHold();
	}
	function onclick(e: MouseEvent) {
		if (Date.now() - heldAt < 800) {
			e.preventDefault();
			heldAt = 0;
			return;
		}
		if (selecting) ontoggle?.();
	}
	/** The phone's own long-press menu (open link, save image) would cover the selection. */
	function oncontextmenu(e: Event) {
		if (onlongpress) e.preventDefault();
	}
	const selecting = $derived(selected !== null);

	const title = $derived(book.title || t('library.untitled'));
	const authors = $derived(book.authors.join(', '));

	/** Reading state at a glance: "Reading · 45%" or "Finished". */
	const badge = $derived.by(() => {
		if (book.readingStatus === 'finished') {
			const text = t('reading.badge.finished');
			return { text, label: text };
		}
		if (book.readingStatus !== 'reading') return null;
		const p = readingProgress(book);
		if (p === null) {
			const text = t('reading.badge.reading');
			return { text, label: text };
		}
		const pct = Math.round(p * 100);
		return {
			text: t('reading.badge.readingPct', { pct }),
			label: t('reading.badge.readingPctLong', { pct })
		};
	});
</script>

{#snippet ownerStack(place: string, size: string)}
	<span class={cn('flex -space-x-2', place)}>
		{#each owners.slice(0, 3) as o (o.id)}
			<PersonAvatar
				avatar={o.avatar}
				name={`${t('book.owner')}: ${o.name}`}
				class={cn(size, 'shadow-sm ring-2 ring-background')}
			/>
		{/each}
		{#if owners.length > 3}
			<span
				class={cn(
					size,
					'flex items-center justify-center rounded-full bg-muted text-[10px] font-semibold ring-2 ring-background'
				)}
			>
				+{owners.length - 3}
			</span>
		{/if}
	</span>
{/snippet}

{#snippet readingBadge(extra: string)}
	{#if badge}
		<span
			title={badge.label}
			aria-label={badge.label}
			class={cn(
				'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] leading-tight font-medium whitespace-nowrap shadow-sm',
				book.readingStatus === 'reading'
					? 'bg-primary text-primary-foreground'
					: 'bg-secondary text-secondary-foreground ring-1 ring-border',
				extra
			)}
		>
			{#if book.readingStatus === 'reading'}<BookOpen class="size-3" />{:else}<CheckIcon
					class="size-3"
				/>{/if}
			<span aria-hidden="true">{badge.text}</span>
		</span>
	{/if}
{/snippet}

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
		{onclick}
		{onpointerdown}
		{onpointermove}
		onpointerup={cancelHold}
		onpointercancel={cancelHold}
		onpointerleave={cancelHold}
		{oncontextmenu}
		draggable="false"
		class="group relative flex w-full min-w-0 touch-manipulation flex-col gap-2 text-left select-none [-webkit-touch-callout:none]"
	>
		<span class="relative block transition-transform group-hover:-translate-y-0.5">
			<BookCover
				{book}
				size="thumb"
				class={cn('shadow-sm ring-1 ring-border', selected && 'ring-2 ring-primary')}
			/>
			{#if owners.length}
				{@render ownerStack('absolute bottom-1.5 left-1.5', 'size-6')}
			{/if}
		</span>
		{#if selecting}<span class="absolute top-1.5 left-1.5">{@render mark()}</span>{/if}
		{@render readingBadge('absolute top-1.5 right-1.5 max-w-[calc(100%-0.75rem)]')}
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
		{onclick}
		{onpointerdown}
		{onpointermove}
		onpointerup={cancelHold}
		onpointercancel={cancelHold}
		onpointerleave={cancelHold}
		{oncontextmenu}
		draggable="false"
		class={cn(
			'flex w-full touch-manipulation items-center gap-4 rounded-lg border border-border bg-card p-3 text-left transition-colors select-none [-webkit-touch-callout:none] hover:bg-accent/50',
			selected && 'border-primary'
		)}
	>
		{#if selecting}{@render mark()}{/if}
		<span class="relative w-12 shrink-0">
			<BookCover {book} size="thumb" class="w-12" />
			{#if owners.length}
				{@render ownerStack('absolute -right-1.5 -bottom-1.5', 'size-5')}
			{/if}
		</span>
		<div class="min-w-0 flex-1">
			<p class="truncate font-medium">{title}</p>
			{#if authors}
				<p class="truncate text-sm text-muted-foreground">{authors}</p>
			{/if}
			{@render readingBadge('mt-1')}
		</div>
		{#if book.price != null}
			<span class="shrink-0 text-sm text-muted-foreground tabular-nums">
				{formatPrice(book.price, book.currency || 'IDR')}
			</span>
		{/if}
	</svelte:element>
{/if}
