<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Camera from '@lucide/svelte/icons/camera';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Plus from '@lucide/svelte/icons/plus';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import type { Book } from '#lib/db/schema.js';
	import { createBook, listBooks } from '#lib/db/books.js';
	import { setCover } from '#lib/db/photos.js';
	import { resizeImage } from '#lib/images.js';
	import { requestPersist } from '#lib/storage.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { NoAiProviderError } from '#lib/ai/analyze.js';
	import { identifyBook, matchShelf, NotABookError, type Identified } from '#lib/ai/identify.js';
	import { PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import X from '@lucide/svelte/icons/x';
	import MessageSquareQuote from '@lucide/svelte/icons/message-square-quote';
	import ReviewsSheet from '#lib/components/ReviewsSheet.svelte';
	import { formatPrice, t } from '#lib/i18n/index.svelte.js';

	/** Big enough to read small print on a copyright page, small enough to upload quickly. */
	const SEND_MAX = 1600;
	/** Cover, back, copyright page and one more; more only slows the reply. */
	const MAX_PHOTOS = 4;
	/** Kept for this tab, so opening a matching book and coming back shows the result again. */
	const SESSION_KEY = 'bookshelf:coverCheck';

	interface Checked {
		provider: ProviderId;
		book: Identified;
	}

	let takeInput = $state<HTMLInputElement>();
	let chooseInput = $state<HTMLInputElement>();
	/** data: URLs of the resized photos, in the order they were added. */
	let photos = $state.raw<string[]>([]);
	let reading = $state(false);
	let checked = $state.raw<Checked | null>(null);
	let reviewsOpen = $state(false);
	let shelf = $state.raw<Book[]>([]);
	let adding = $state(false);
	/** Fill empty fields from the online catalogues. Off when the photos had the details. */
	let lookup = $state(true);

	const match = $derived(checked ? matchShelf(checked.book, shelf) : null);
	const details = $derived.by(() => {
		const b = checked?.book;
		if (!b) return [];
		return [
			b.publisher,
			b.publishedDate,
			b.pageCount !== null ? t('identify.pages', { count: b.pageCount }) : '',
			b.price !== null ? formatPrice(b.price, b.currency) : ''
		].filter(Boolean);
	});

	function remember() {
		try {
			sessionStorage.setItem(SESSION_KEY, JSON.stringify({ photos, checked }));
		} catch {
			// too big for this tab's storage: the result just won't survive navigation
		}
	}

	onMount(() => {
		void listBooks().then((b) => (shelf = b));
		try {
			const saved = sessionStorage.getItem(SESSION_KEY);
			if (saved) {
				const s = JSON.parse(saved) as { photos?: string[]; checked?: Checked | null };
				photos = s.photos ?? [];
				checked = s.checked ?? null;
				if (checked) lookup = defaultLookup(checked.book);
			}
		} catch {
			// nothing saved, or storage unavailable
		}
	});

	/** A copyright page is better than any catalogue, which may hold another book's ISBN. */
	const defaultLookup = (b: Identified) => !(b.publisher || b.pageCount !== null);

	const toDataUrl = (blob: Blob) =>
		new Promise<string>((resolve, reject) => {
			const r = new FileReader();
			r.onload = () => resolve(r.result as string);
			r.onerror = () => reject(r.error);
			r.readAsDataURL(blob);
		});

	function asImage(url: string) {
		const [, mime, data] = /^data:([^;]+);base64,(.*)$/.exec(url) ?? [];
		return { mime: mime!, data: data! };
	}

	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = ''; // picking the same file again still fires change
		if (files.length === 0 || reading) return;

		const added: string[] = [];
		for (const file of files.slice(0, MAX_PHOTOS)) {
			try {
				added.push(await toDataUrl(await resizeImage(file, SEND_MAX, 0.85)));
			} catch {
				toast.error(t('identify.badImage'));
			}
		}
		if (added.length === 0) return;
		// Photos of one book are read together; the newest replace the oldest past the limit.
		const before = photos;
		photos = [...photos, ...added].slice(-MAX_PHOTOS);
		await read(before);
	}

	async function read(fallback: string[]) {
		reading = true;
		try {
			shelf = await listBooks();
			const r = await identifyBook(photos.map(asImage), shelf);
			checked = { provider: r.provider, book: r.book };
			lookup = defaultLookup(r.book);
			remember();
		} catch (err) {
			photos = fallback; // keep the last good result rather than a photo that failed
			if (err instanceof NoAiProviderError) {
				toast.info(t('related.noKey'), {
					action: { label: t('related.openSettings'), onClick: () => goto('/settings#ai') }
				});
			} else if (err instanceof NotABookError) {
				toast.error(t('identify.notABook'));
			} else {
				toast.error(
					t('identify.failed', { message: err instanceof Error ? err.message : String(err) })
				);
			}
		} finally {
			reading = false;
		}
	}

	function removePhoto(i: number) {
		if (reading) return;
		const before = photos;
		photos = photos.filter((_, j) => j !== i);
		if (photos.length) void read(before);
		else reset();
	}

	function reset() {
		checked = null;
		photos = [];
		try {
			sessionStorage.removeItem(SESSION_KEY);
		} catch {
			// ignore
		}
	}

	async function add() {
		if (!checked || adding) return;
		adding = true;
		const { book: f, provider } = checked;
		const online = lookup && f.isbn13 !== null;
		const ai = f.summary || f.topics.length;
		try {
			const book = await createBook({
				title: f.title,
				subtitle: f.subtitle,
				authors: f.authors,
				isbn13: f.isbn13,
				publisher: f.publisher,
				publishedDate: f.publishedDate,
				pageCount: f.pageCount,
				...(f.price !== null ? { price: f.price, currency: f.currency } : {}),
				language: f.language,
				originalTitle: f.originalTitle,
				aiSummary: f.summary,
				aiTopics: f.topics,
				aiProvider: ai ? provider : '',
				aiCheckedAt: ai ? Date.now() : null,
				lookupStatus: online ? 'pending' : 'manual',
				// Without the lookup, don't fetch topics for an ISBN that may be another book's.
				...(f.isbn13 && !online ? { workCheckedAt: Date.now() } : {})
			});
			requestPersist().catch(() => {});
			if (online) {
				// The catalogue fills only the fields still empty, including a proper cover.
				enqueueLookup(book.id);
			} else {
				await setCover(book.id, await (await fetch(photos[0]!)).blob()).catch(() => {});
			}
			toast.success(t('identify.added', { title: f.title }));
			await goto(online ? `/book/${book.id}` : `/book/${book.id}/edit`);
			reset(); // after leaving, so the page doesn't flash empty first
		} catch {
			toast.error(t('identify.addFailed'));
		} finally {
			adding = false;
		}
	}
</script>

<svelte:head><title>{t('identify.title')} | Bookshelf</title></svelte:head>

{#snippet bookRow(b: Book, badge?: string, extra?: string)}
	<li>
		<a
			href="/book/{b.id}"
			class="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5 transition-colors hover:bg-accent/50"
		>
			<BookCover book={b} size="thumb" class="w-10 shrink-0" />
			<div class="flex min-w-0 flex-1 flex-col gap-1">
				<p class="truncate text-sm font-medium">{b.title || t('book.untitled')}</p>
				{#if b.authors.length}
					<p class="truncate text-xs text-muted-foreground">{b.authors.join(', ')}</p>
				{/if}
				{#if badge}
					<div class="flex flex-wrap items-center gap-1.5">
						<Badge variant="outline">{badge}</Badge>
						{#if extra}<span class="truncate text-xs text-muted-foreground">{extra}</span>{/if}
					</div>
				{/if}
			</div>
		</a>
	</li>
{/snippet}

<div class="mx-auto flex max-w-md flex-col gap-4 pb-24 md:pb-0">
	<div class="flex items-center gap-2">
		<Button variant="ghost" size="icon" href="/scan" aria-label={t('scan.title')}>
			<ArrowLeft class="size-5" />
		</Button>
		<h1 class="font-display text-2xl font-semibold">{t('identify.title')}</h1>
	</div>

	{#if !photos.length}
		<p class="text-sm text-muted-foreground">{t('identify.intro')}</p>
	{/if}

	<!-- capture opens the camera directly on phones; the other input offers the gallery and files. -->
	<input
		bind:this={takeInput}
		type="file"
		accept="image/*"
		capture="environment"
		class="hidden"
		onchange={onFile}
	/>
	<input
		bind:this={chooseInput}
		type="file"
		accept="image/*"
		multiple
		class="hidden"
		onchange={onFile}
	/>

	{#if photos.length}
		<ul class="flex gap-2 overflow-x-auto" aria-label={t('identify.photos')}>
			{#each photos as src, i (src)}
				<li class="relative shrink-0">
					<img
						{src}
						alt=""
						class="h-28 w-auto rounded-md border border-border object-contain"
						class:animate-pulse={reading}
					/>
					<button
						type="button"
						class="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-background/90 text-foreground shadow disabled:opacity-50"
						aria-label={t('identify.removePhoto')}
						disabled={reading}
						onclick={() => removePhoto(i)}
					>
						<X class="size-3.5" />
					</button>
				</li>
			{/each}
		</ul>
	{/if}

	<div class="flex flex-col gap-1" aria-live="polite">
		{#if reading}
			<p class="text-sm text-muted-foreground">{t('identify.reading')}</p>
		{:else if checked}
			<p class="font-display text-lg leading-tight font-semibold">{checked.book.title}</p>
			{#if checked.book.subtitle}
				<p class="text-sm text-muted-foreground">{checked.book.subtitle}</p>
			{/if}
			{#if checked.book.authors.length}
				<p class="text-sm">{checked.book.authors.join(', ')}</p>
			{/if}
			{#if details.length}
				<p class="text-sm text-muted-foreground">{details.join(' · ')}</p>
			{/if}
			{#if checked.book.isbn13}
				<p class="text-xs text-muted-foreground">
					{t('identify.isbn', { isbn: checked.book.isbn13 })}
				</p>
			{/if}
			<p class="text-xs text-muted-foreground">
				{t('identify.by', { provider: PROVIDER_LABELS[checked.provider] })}
			</p>
			{#if checked.book.summary}
				<p class="mt-1 text-sm text-muted-foreground">{checked.book.summary}</p>
			{/if}
			{#if checked.book.title.trim() || checked.book.isbn13}
				<Button
					size="xs"
					variant="outline"
					class="mt-1 self-start"
					onclick={() => (reviewsOpen = true)}
				>
					<MessageSquareQuote />{t('reviews.button')}
				</Button>
				<ReviewsSheet book={checked.book} bind:open={reviewsOpen} />
			{/if}
		{/if}
	</div>

	{#if checked && match && !reading}
		<section class="flex flex-col gap-2">
			<h2 class="flex items-center gap-1.5 text-sm font-medium">
				{#if match.owned.length}<CircleCheck class="size-4 text-primary" />{/if}
				{match.owned.length ? t('identify.owned') : t('identify.ownedNone')}
			</h2>
			{#if match.owned.length}
				<ul class="flex flex-col gap-2">
					{#each match.owned as b (b.id)}{@render bookRow(b)}{/each}
				</ul>
			{/if}
		</section>

		<section class="flex flex-col gap-2">
			<h2 class="text-sm font-medium">{t('identify.related')}</h2>
			{#if match.related.length}
				<ul class="flex flex-col gap-2">
					{#each match.related as r (r.book.id)}
						{@render bookRow(r.book, t(`related.kind.${r.kind}`), r.topics.slice(0, 3).join(' · '))}
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">{t('identify.relatedNone')}</p>
			{/if}
		</section>

		<section class="flex flex-col gap-2 rounded-lg border border-border p-3">
			{#if checked.book.isbn13}
				<label class="flex items-start gap-3 text-sm">
					<Checkbox
						class="mt-0.5"
						checked={lookup}
						onCheckedChange={(v) => (lookup = v === true)}
					/>
					<span class="flex flex-col gap-0.5">
						{t('identify.lookup')}
						<span class="text-xs text-muted-foreground">{t('identify.lookupHint')}</span>
					</span>
				</label>
			{/if}
			<Button variant={match.owned.length ? 'outline' : 'default'} onclick={add} disabled={adding}>
				<Plus class="size-4" />{adding ? t('identify.adding') : t('identify.add')}
			</Button>
		</section>
	{/if}

	{#if photos.length && photos.length < MAX_PHOTOS}
		<p class="text-sm text-muted-foreground">{t('identify.morePhotos')}</p>
	{/if}
	<div class="flex flex-wrap gap-2">
		<Button
			class="flex-1"
			variant={photos.length ? 'outline' : 'default'}
			disabled={reading}
			onclick={() => takeInput?.click()}
		>
			<Camera class="size-4" />{photos.length ? t('identify.takeMore') : t('identify.take')}
		</Button>
		<Button
			class="flex-1"
			variant="outline"
			disabled={reading}
			onclick={() => chooseInput?.click()}
		>
			<ImageIcon class="size-4" />{t('identify.choose')}
		</Button>
	</div>
	{#if photos.length}
		<Button variant="ghost" disabled={reading} onclick={reset}>{t('identify.again')}</Button>
	{/if}
</div>
