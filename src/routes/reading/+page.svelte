<script lang="ts">
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import Plus from '@lucide/svelte/icons/plus';
	import Search from '@lucide/svelte/icons/search';
	import BookmarkIcon from '@lucide/svelte/icons/bookmark';
	import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
	import type { Book } from '#lib/db/schema.js';
	import { listBooks } from '#lib/db/books.js';
	import { live } from '#lib/db/live.svelte.js';
	import { readingLists, readingProgress, startReading } from '#lib/db/reading.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { formatDate, t } from '#lib/i18n/index.svelte.js';

	const books = live<Book[] | null>(listBooks, null);
	const lists = $derived(readingLists(books.value ?? []));

	let pickerOpen = $state(false);
	let search = $state('');
	const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
	const candidates = $derived.by(() => {
		const q = fold(search.trim());
		return (books.value ?? [])
			.filter((b) => b.readingStatus !== 'reading')
			.filter((b) => !q || fold([b.title, ...b.authors].join(' ')).includes(q))
			.sort((a, b) => a.title.localeCompare(b.title))
			.slice(0, 50);
	});

	async function start(book: Book) {
		try {
			await startReading(book.id);
			pickerOpen = false;
			search = '';
			await goto(`/reading/${book.id}`);
		} catch {
			toast.error(t('reading.failed'));
		}
	}

	function pageText(b: Book) {
		if (b.currentPage == null) return t('reading.notStarted');
		return b.pageCount
			? t('reading.pageOf', { page: b.currentPage, total: b.pageCount })
			: t('reading.page', { page: b.currentPage });
	}
</script>

<svelte:head><title>{t('reading.title')} | Bookshelf</title></svelte:head>

<div class="mx-auto flex max-w-2xl flex-col gap-6 pb-24 md:pb-0">
	<header class="flex items-center justify-between gap-3">
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('reading.title')}
		</h1>
		<Button onclick={() => (pickerOpen = true)}>
			<Plus class="size-4" />{t('reading.start')}
		</Button>
	</header>

	{#if books.value !== null}
		<section class="flex flex-col gap-3">
			<h2 class="text-sm font-medium">{t('reading.now')}</h2>
			{#if lists.reading.length}
				<ul class="flex flex-col gap-3">
					{#each lists.reading as b (b.id)}
						{@const progress = readingProgress(b)}
						<li>
							<a
								href="/reading/{b.id}"
								class="flex gap-4 rounded-xl border border-border bg-card p-3 transition-colors hover:bg-accent/50"
							>
								<BookCover book={b} size="thumb" class="w-16 shrink-0" />
								<div class="flex min-w-0 flex-1 flex-col gap-1.5">
									<p class="line-clamp-2 leading-snug font-medium">
										{b.title || t('book.untitled')}
									</p>
									{#if b.authors.length}
										<p class="truncate text-xs text-muted-foreground">{b.authors.join(', ')}</p>
									{/if}
									<p class="text-sm tabular-nums">{pageText(b)}</p>
									{#if progress !== null}
										<div
											class="h-1.5 overflow-hidden rounded-full bg-muted"
											role="progressbar"
											aria-valuemin={0}
											aria-valuemax={100}
											aria-valuenow={Math.round(progress * 100)}
										>
											<div class="h-full bg-primary" style="width: {progress * 100}%"></div>
										</div>
									{/if}
									<p class="flex items-center gap-3 text-xs text-muted-foreground">
										{#if b.lastReadAt}
											<span>{t('reading.lastRead', { date: formatDate(b.lastReadAt) })}</span>
										{/if}
										{#if b.bookmarks.length}
											<span class="flex items-center gap-1">
												<BookmarkIcon class="size-3" />{b.bookmarks.length}
											</span>
										{/if}
									</p>
								</div>
							</a>
						</li>
					{/each}
				</ul>
			{:else}
				<div
					class="flex flex-col items-center gap-3 rounded-xl border border-dashed p-8 text-center"
				>
					<BookOpenCheck class="size-8 text-muted-foreground" />
					<p class="text-sm text-muted-foreground">{t('reading.empty')}</p>
					<Button variant="outline" onclick={() => (pickerOpen = true)}>
						<Plus class="size-4" />{t('reading.start')}
					</Button>
				</div>
			{/if}
		</section>

		{#if lists.finished.length}
			<section class="flex flex-col gap-3">
				<h2 class="text-sm font-medium">{t('reading.finished')}</h2>
				<ul class="flex flex-col gap-2">
					{#each lists.finished as b (b.id)}
						<li>
							<a
								href="/reading/{b.id}"
								class="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5 transition-colors hover:bg-accent/50"
							>
								<BookCover book={b} size="thumb" class="w-10 shrink-0" />
								<div class="min-w-0 flex-1">
									<p class="truncate text-sm font-medium">{b.title || t('book.untitled')}</p>
									{#if b.readingFinishedAt}
										<p class="text-xs text-muted-foreground">
											{t('reading.finishedOn', { date: formatDate(b.readingFinishedAt) })}
										</p>
									{/if}
								</div>
								{#if b.bookmarks.length}
									<span class="flex items-center gap-1 text-xs text-muted-foreground">
										<BookmarkIcon class="size-3" />{b.bookmarks.length}
									</span>
								{/if}
							</a>
						</li>
					{/each}
				</ul>
			</section>
		{/if}
	{/if}
</div>

<Sheet.Root bind:open={pickerOpen}>
	<Sheet.Content side="bottom" class="max-h-[85vh]">
		<Sheet.Header>
			<Sheet.Title>{t('reading.pickTitle')}</Sheet.Title>
			<Sheet.Description>{t('reading.pickHint')}</Sheet.Description>
		</Sheet.Header>
		<div class="flex min-h-0 flex-col gap-3 px-4 pb-4">
			<div class="relative">
				<Search
					class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					type="search"
					class="pl-9"
					placeholder={t('library.search')}
					aria-label={t('library.search')}
					bind:value={search}
				/>
			</div>
			<ul class="flex flex-col gap-1 overflow-y-auto">
				{#each candidates as b (b.id)}
					<li>
						<button
							type="button"
							class="flex w-full items-center gap-3 rounded-lg p-2 text-left hover:bg-accent"
							onclick={() => start(b)}
						>
							<BookCover book={b} size="thumb" class="w-9 shrink-0" />
							<span class="min-w-0 flex-1">
								<span class="block truncate text-sm font-medium">
									{b.title || t('book.untitled')}
								</span>
								{#if b.authors.length}
									<span class="block truncate text-xs text-muted-foreground">
										{b.authors.join(', ')}
									</span>
								{/if}
							</span>
							{#if b.readingStatus === 'finished'}
								<span class="text-xs text-muted-foreground">{t('reading.readAgain')}</span>
							{/if}
						</button>
					</li>
				{:else}
					<li class="p-4 text-center text-sm text-muted-foreground">{t('reading.noMatch')}</li>
				{/each}
			</ul>
		</div>
	</Sheet.Content>
</Sheet.Root>
