<script lang="ts">
	import { diag } from '#lib/diagnostics.js';
	import { openTransactions } from '#lib/db/tx-watch.js';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Camera from '@lucide/svelte/icons/camera';
	import ImageIcon from '@lucide/svelte/icons/image';
	import BookImage from '@lucide/svelte/icons/book-image';
	import Plus from '@lucide/svelte/icons/plus';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import ScanSearch from '@lucide/svelte/icons/scan-search';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import Library from '@lucide/svelte/icons/library';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import X from '@lucide/svelte/icons/x';
	import type { Book } from '#lib/db/schema.js';
	import { createBook, listBooks } from '#lib/db/books.js';
	import { setCover } from '#lib/db/photos.js';
	import { getGoogleBooksApiKey } from '#lib/db/settings.js';
	import { resizeImage } from '#lib/images.js';
	import { requestPersist } from '#lib/storage.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { lookupIsbn } from '#lib/lookup/merge.js';
	import { fetchOpenLibrary, type Meta } from '#lib/lookup/providers.js';
	import { parseIsbn } from '#lib/isbn.js';
	import { NoAiProviderError } from '#lib/ai/analyze.js';
	import { identifyBook, matchShelf, NotABookError, type Identified } from '#lib/ai/identify.js';
	import { PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import ReviewsButton from '#lib/components/ReviewsButton.svelte';
	import { formatPrice, t } from '#lib/i18n/index.svelte.js';

	/** Big enough to read small print on a copyright page, small enough to upload quickly. */
	const SEND_MAX = 1600;
	/** Cover, back, copyright page and one more; more only slows the reply. */
	const MAX_PHOTOS = 4;
	/** Kept for this tab, so opening a matching book and coming back shows the result again. */
	const SESSION_KEY = 'bookshelf:coverCheck';

	interface Checked {
		/** Who found the details: the AI reading the photos, or the catalogues for a barcode. */
		via: ProviderId | 'catalogue';
		book: Identified;
		/** The catalogue's cover, for a barcode. */
		coverUrl: string;
		description: string;
		/** The catalogues had nothing (or couldn't be reached) for this barcode. */
		missing: 'not_found' | 'offline' | null;
	}

	let takeInput = $state<HTMLInputElement>();
	let chooseInput = $state<HTMLInputElement>();
	/** data: URLs of the resized photos, in the order they were added. */
	let photos = $state.raw<string[]>([]);
	/** The photos the current result was read from; anything else is not checked yet. */
	let checkedPhotos = $state.raw<string[]>([]);
	let reading = $state(false);
	let lookingUp = $state(false);
	let checked = $state.raw<Checked | null>(null);
	let shelf = $state.raw<Book[]>([]);
	let adding = $state(false);
	let coverFailed = $state(false);
	/** Fill empty fields from the online catalogues. Off when the photos had the details. */
	let lookup = $state(true);

	const busy = $derived(reading || lookingUp);
	const unchecked = $derived(
		photos.length > 0 &&
			(photos.length !== checkedPhotos.length || photos.some((p, i) => p !== checkedPhotos[i]))
	);
	const match = $derived(checked ? matchShelf(checked.book, shelf) : null);
	const cover = $derived(
		checked?.via === 'catalogue' ? checked.coverUrl : (checkedPhotos[0] ?? photos[0] ?? '')
	);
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
			sessionStorage.setItem(SESSION_KEY, JSON.stringify({ photos, checkedPhotos, checked }));
		} catch {
			// too big for this tab's storage: the result just won't survive navigation
		}
	}

	function forget() {
		try {
			sessionStorage.removeItem(SESSION_KEY);
		} catch {
			// ignore
		}
	}

	onMount(() => {
		void listBooks().then((b) => (shelf = b));
		const isbn = parseIsbn(page.url.searchParams.get('isbn') ?? '')?.isbn13;
		if (isbn) {
			void lookUpBarcode(isbn);
			return;
		}
		try {
			const saved = sessionStorage.getItem(SESSION_KEY);
			if (saved) {
				const s = JSON.parse(saved) as Partial<{
					photos: string[];
					checkedPhotos: string[];
					checked: Checked | null;
				}>;
				photos = s.photos ?? [];
				checkedPhotos = s.checkedPhotos ?? [];
				checked = s.checked ?? null;
				if (checked) lookup = defaultLookup(checked.book);
			}
		} catch {
			// nothing saved, or storage unavailable
		}
	});

	/** A copyright page is better than any catalogue, which may hold another book's ISBN. */
	const defaultLookup = (b: Identified) => !(b.publisher || b.pageCount !== null);

	function fromCatalogue(isbn13: string, m: Meta): Identified {
		return {
			title: m.title ?? '',
			subtitle: m.subtitle ?? '',
			authors: m.authors ?? [],
			isbn13,
			publisher: m.publisher ?? '',
			publishedDate: m.publishedDate ?? '',
			pageCount: m.pageCount ?? null,
			price: null,
			currency: '',
			language: m.language ?? '',
			originalTitle: '',
			summary: '',
			topics: []
		};
	}

	let lookupToken = 0;

	/**
	 * A scanned barcode: show what the catalogues know, add nothing yet. Open Library usually
	 * answers first, so it shows at once; Google Books fills in after.
	 */
	async function lookUpBarcode(isbn13: string) {
		const token = ++lookupToken;
		lookingUp = true;
		photos = checkedPhotos = [];
		coverFailed = false;
		checked = null;
		const show = (meta: Meta, missing: Checked['missing']) => {
			if (token !== lookupToken) return;
			checked = {
				via: 'catalogue',
				book: fromCatalogue(isbn13, meta),
				coverUrl: meta.coverUrl ?? '',
				description: meta.description ?? '',
				missing
			};
			lookingUp = false;
		};
		// Both lookups below ask Open Library; they share one request.
		const asked = new Map<string, Promise<Response>>();
		const shared: typeof fetch = (input, init) => {
			const url = String(input instanceof Request ? input.url : input);
			if (!asked.has(url)) asked.set(url, fetch(input, init));
			return asked.get(url)!.then((r) => r.clone());
		};
		try {
			shelf = await listBooks();
			const full = lookupIsbn(isbn13, shared, await getGoogleBooksApiKey());
			const first = await fetchOpenLibrary(isbn13, shared).catch(() => null);
			if (first?.title) show(first, null);
			const r = await full;
			if (r.status === 'found') show(r.meta, null);
			else if (!first?.title) show({}, r.status === 'not_found' ? 'not_found' : 'offline');
		} catch {
			if (!checked) show({}, 'offline');
		} finally {
			if (token === lookupToken) lookingUp = false;
		}
	}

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

	/** Collects photos; they are read only when the person presses Check. */
	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = ''; // picking the same file again still fires change
		if (files.length === 0 || busy) return;
		const added: string[] = [];
		for (const file of files.slice(0, MAX_PHOTOS)) {
			try {
				added.push(await toDataUrl(await resizeImage(file, SEND_MAX, 0.85)));
			} catch {
				toast.error(t('identify.badImage'));
			}
		}
		if (added.length === 0) return;
		// The newest replace the oldest past the limit.
		photos = [...photos, ...added].slice(-MAX_PHOTOS);
		remember();
	}

	async function read() {
		if (busy || photos.length === 0) return;
		reading = true;
		const sent = photos;
		try {
			shelf = await listBooks();
			const r = await identifyBook(sent.map(asImage), shelf);
			checked = { via: r.provider, book: r.book, coverUrl: '', description: '', missing: null };
			checkedPhotos = sent;
			lookup = defaultLookup(r.book);
			remember();
		} catch (err) {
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
		if (busy) return;
		photos = photos.filter((_, j) => j !== i);
		remember();
	}

	function reset() {
		checked = null;
		photos = checkedPhotos = [];
		forget();
		if (page.url.searchParams.has('isbn')) void goto('/scan/cover', { replaceState: true });
	}

	async function add() {
		if (!checked || adding) return;
		adding = true;
		const started = performance.now();
		const slow = setTimeout(
			() => diag(`add: still saving after 3 s (open: ${openTransactions() || 'none'})`),
			3000
		);
		try {
			const book = checked.via === 'catalogue' ? await addScanned(checked) : await addRead(checked);
			diag(`add: saved and opened in ${Math.round(performance.now() - started)} ms`);
			requestPersist().catch(() => {});
			toast.success(t('identify.added', { title: book.title || book.isbn13 || '' }));
			forget();
		} catch {
			toast.error(t('identify.addFailed'));
		} finally {
			clearTimeout(slow);
			adding = false;
		}
	}

	/** Same as a barcode added before: the lookup fills everything, including the cover. */
	async function addScanned(c: Checked): Promise<Book> {
		const book = await createBook({
			isbn13: c.book.isbn13,
			title: c.book.title,
			authors: c.book.authors,
			lookupStatus: 'pending'
		});
		enqueueLookup(book.id);
		await goto(`/book/${book.id}?fromScan=1`);
		return book;
	}

	async function addRead(c: Checked): Promise<Book> {
		const f = c.book;
		const online = lookup && f.isbn13 !== null;
		const ai = f.summary || f.topics.length;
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
			aiProvider: ai ? (c.via as ProviderId) : '',
			aiCheckedAt: ai ? Date.now() : null,
			lookupStatus: online ? 'pending' : 'manual',
			// Without the lookup, don't fetch topics for an ISBN that may be another book's.
			...(f.isbn13 && !online ? { workCheckedAt: Date.now() } : {})
		});
		if (online) {
			// The catalogue fills only the fields still empty, including a proper cover.
			enqueueLookup(book.id);
		} else if (checkedPhotos[0]) {
			await setCover(book.id, await (await fetch(checkedPhotos[0])).blob()).catch(() => {});
		}
		await goto(online ? `/book/${book.id}` : `/book/${book.id}/edit`);
		photos = checkedPhotos = [];
		checked = null;
		return book;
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

<div class="mx-auto flex max-w-md flex-col gap-5 pb-24 md:pb-0">
	<div class="flex items-center gap-2">
		<Button variant="ghost" size="icon" href="/scan" aria-label={t('scan.title')}>
			<ArrowLeft class="size-5" />
		</Button>
		<h1 class="font-display text-2xl font-semibold">{t('identify.title')}</h1>
	</div>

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

	{#if lookingUp}
		<p class="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
			<LoaderCircle class="size-4 animate-spin" />{t('identify.lookingUp')}
		</p>
	{:else if checked && !reading}
		{@const b = checked.book}
		<div class="flex gap-4">
			<div
				class="relative aspect-[2/3] w-32 shrink-0 self-start overflow-hidden rounded-md bg-muted shadow-sm ring-1 ring-border sm:w-40"
			>
				{#if cover && !coverFailed}
					<img
						src={cover}
						alt=""
						class="size-full object-cover"
						onerror={() => (coverFailed = true)}
					/>
				{:else}
					<div class="flex size-full items-center justify-center text-muted-foreground">
						<BookImage class="size-8" />
					</div>
				{/if}
			</div>
			<div class="flex min-w-0 flex-col gap-1.5" aria-live="polite">
				<h2 class="font-display text-2xl leading-tight font-semibold">
					{b.title || t('identify.isbn', { isbn: b.isbn13 ?? '' })}
				</h2>
				{#if b.subtitle}<p class="text-muted-foreground">{b.subtitle}</p>{/if}
				{#if b.authors.length}
					<p class="text-sm">{t('book.by', { authors: b.authors.join(', ') })}</p>
				{/if}
				{#if details.length}
					<p class="text-sm text-muted-foreground">{details.join(' · ')}</p>
				{/if}
				{#if b.isbn13 && b.title}
					<p class="text-xs text-muted-foreground">{t('identify.isbn', { isbn: b.isbn13 })}</p>
				{/if}
				{#if checked.missing}
					<p class="flex items-start gap-1 text-xs text-destructive">
						<TriangleAlert class="mt-px size-3 shrink-0" />
						{t(`identify.missing.${checked.missing}`)}
					</p>
				{:else}
					<p class="flex items-center gap-1 text-xs text-muted-foreground">
						{#if checked.via === 'catalogue'}
							<Library class="size-3" />{t('identify.fromCatalogue')}
						{:else}
							<Sparkles class="size-3" />{t('identify.by', {
								provider: PROVIDER_LABELS[checked.via]
							})}
						{/if}
					</p>
				{/if}
				{#if match?.owned.length}
					<p class="flex items-center gap-1 text-sm font-medium text-primary">
						<CircleCheck class="size-4" />{t('identify.owned')}
					</p>
				{/if}
			</div>
		</div>

		<div class="grid grid-cols-2 gap-2">
			<Button
				class="h-auto min-h-10"
				variant={match?.owned.length ? 'outline' : 'default'}
				onclick={add}
				disabled={adding}
			>
				<Plus />{adding
					? t('identify.adding')
					: match?.owned.length
						? t('identify.addAgain')
						: t('identify.add')}
			</Button>
			{#if b.title.trim() || b.isbn13}
				<ReviewsButton book={b} />
			{/if}
		</div>

		{#if checked.via !== 'catalogue' && b.isbn13}
			<label class="-mt-2 flex items-start gap-3 text-sm">
				<Checkbox class="mt-0.5" checked={lookup} onCheckedChange={(v) => (lookup = v === true)} />
				<span class="flex flex-col gap-0.5">
					{t('identify.lookup')}
					<span class="text-xs text-muted-foreground">{t('identify.lookupHint')}</span>
				</span>
			</label>
		{/if}

		{#if b.summary || checked.description}
			<p class="line-clamp-5 text-sm whitespace-pre-line text-muted-foreground">
				{b.summary || checked.description}
			</p>
		{/if}

		{#if match}
			{#if match.owned.length}
				<section class="flex flex-col gap-2">
					<h2 class="text-sm font-medium">{t('identify.yourCopies')}</h2>
					<ul class="flex flex-col gap-2">
						{#each match.owned as o (o.id)}{@render bookRow(o)}{/each}
					</ul>
				</section>
			{/if}
			<section class="flex flex-col gap-2">
				<h2 class="text-sm font-medium">{t('identify.related')}</h2>
				{#if match.related.length}
					<ul class="flex flex-col gap-2">
						{#each match.related as r (r.book.id)}
							{@render bookRow(
								r.book,
								t(`related.kind.${r.kind}`),
								r.topics.slice(0, 3).join(' · ')
							)}
						{/each}
					</ul>
				{:else}
					<p class="text-sm text-muted-foreground">{t('identify.relatedNone')}</p>
				{/if}
			</section>
		{/if}
	{:else if !photos.length && !reading}
		<p class="text-sm text-muted-foreground">{t('identify.intro')}</p>
	{/if}

	<section
		class="flex flex-col gap-3 {checked && !reading ? 'border-t border-border pt-5' : ''}"
		aria-label={t('identify.photos')}
	>
		{#if checked?.via === 'catalogue' && !photos.length}
			<p class="text-sm text-muted-foreground">{t('identify.photosInstead')}</p>
		{/if}
		{#if photos.length}
			<ul class="flex gap-2 overflow-x-auto">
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
							disabled={busy}
							onclick={() => removePhoto(i)}
						>
							<X class="size-3.5" />
						</button>
					</li>
				{/each}
			</ul>
			{#if reading}
				<p class="flex items-center gap-2 text-sm text-muted-foreground" aria-live="polite">
					<LoaderCircle class="size-4 animate-spin" />{t('identify.reading')}
				</p>
			{:else if unchecked}
				<Button onclick={read}>
					<ScanSearch />{t('identify.check', { count: photos.length })}
				</Button>
				{#if photos.length < MAX_PHOTOS}
					<p class="-mt-1 text-xs text-muted-foreground">{t('identify.morePhotos')}</p>
				{/if}
			{/if}
		{/if}

		<div class="flex flex-wrap gap-2">
			<Button
				class="flex-1"
				variant={photos.length || checked ? 'outline' : 'default'}
				disabled={busy || photos.length >= MAX_PHOTOS}
				onclick={() => takeInput?.click()}
			>
				<Camera class="size-4" />{photos.length ? t('identify.takeMore') : t('identify.take')}
			</Button>
			<Button
				class="flex-1"
				variant="outline"
				disabled={busy || photos.length >= MAX_PHOTOS}
				onclick={() => chooseInput?.click()}
			>
				<ImageIcon class="size-4" />{t('identify.choose')}
			</Button>
		</div>
		{#if photos.length || checked}
			<Button variant="ghost" disabled={busy} onclick={reset}>{t('identify.again')}</Button>
		{/if}
	</section>
</div>
