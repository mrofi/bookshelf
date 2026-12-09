<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';
	import type { Snippet } from 'svelte';
	import Globe from '@lucide/svelte/icons/globe';

	let {
		name,
		count,
		totals = [],
		covers,
		active = false,
		changed = false,
		shared = false,
		onclick,
		icon
	}: {
		name: string;
		count?: number;
		/** Number labels' figures, e.g. "IDR 55,000", one line each. */
		totals?: string[];
		/** Up to four books whose covers fill the folder. */
		covers?: Book[];
		active?: boolean;
		/** The open collection's filters differ from what was saved. */
		changed?: boolean;
		/** Has a public link. */
		shared?: boolean;
		onclick: () => void;
		/** Shown instead of covers, for the "new collection" tile. */
		icon?: Snippet;
	} = $props();
</script>

<button
	type="button"
	class="group flex w-24 shrink-0 flex-col gap-1.5 text-left select-none focus-visible:outline-none"
	aria-pressed={icon ? undefined : active}
	{onclick}
>
	<!-- A folder: a tab on top, the body holding up to four covers. -->
	<span class="relative block w-full pt-2">
		<span
			class={cn(
				'absolute top-0 left-0 h-3 w-10 rounded-t-md',
				icon ? 'border border-b-0 border-dashed border-muted-foreground/50' : 'bg-muted',
				active && 'bg-primary'
			)}
		></span>
		<span
			class={cn(
				'relative block aspect-square w-full rounded-lg rounded-tl-none p-1 transition group-focus-visible:ring-2 group-focus-visible:ring-ring',
				icon ? 'border border-dashed border-muted-foreground/50' : 'bg-muted',
				active && 'bg-primary'
			)}
		>
			{#if icon}
				<span class="flex size-full items-center justify-center text-muted-foreground">
					{@render icon()}
				</span>
			{:else}
				<span class="grid size-full grid-cols-2 grid-rows-2 gap-0.5 overflow-hidden rounded-md">
					{#each [0, 1, 2, 3] as i (i)}
						{#if covers?.[i]}
							<BookCover
								book={covers[i]}
								class="aspect-auto size-full rounded-none [&_[aria-hidden]]:text-sm"
							/>
						{:else}
							<span class="bg-background/40"></span>
						{/if}
					{/each}
				</span>
			{/if}
			{#if shared}
				<span
					class="absolute right-1.5 bottom-1.5 flex size-5 items-center justify-center rounded-full bg-background/90 text-foreground shadow"
					title={t('share.sharedBadge')}
				>
					<Globe class="size-3" />
				</span>
			{/if}
			{#if changed}
				<span
					class="absolute -top-1 -right-1 size-3 rounded-full border-2 border-background bg-primary"
					title={t('library.collections.changed')}
				></span>
			{/if}
		</span>
	</span>
	<span class="min-w-0">
		<span class={cn('line-clamp-2 text-sm leading-tight font-medium', active && 'text-primary')}>
			{name}
		</span>
		{#if count !== undefined}
			<span class="block text-xs text-muted-foreground tabular-nums">
				{count === 1 ? t('library.countOne') : t('library.count', { count })}
			</span>
			{#each totals as line (line)}
				<span class="block truncate text-xs text-muted-foreground tabular-nums">{line}</span>
			{/each}
		{/if}
	</span>
</button>
