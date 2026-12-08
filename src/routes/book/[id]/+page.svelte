<script lang="ts">
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Search from '@lucide/svelte/icons/search';
	import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
	import ImageIcon from '@lucide/svelte/icons/image';
	import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
	import MessageSquareQuote from '@lucide/svelte/icons/message-square-quote';
	import ReviewsSheet from '#lib/components/ReviewsSheet.svelte';
	import CoverSearchDialog from '#lib/components/CoverSearchDialog.svelte';
	import {
		downloadImage,
		fromDataTransfer,
		readClipboardCover,
		type PastedCover
	} from '#lib/clipboard-image.js';
	import { setCover } from '#lib/db/photos.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import PhotoGallery from '#lib/components/PhotoGallery.svelte';
	import RelatedBooks from '#lib/components/RelatedBooks.svelte';
	import { db, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
	import { listBooks, softDeleteBook, updateBook } from '#lib/db/books.js';
	import { listLabels, listLabelValues } from '#lib/db/labels.js';
	import { live } from '#lib/db/live.svelte.js';
	import { recordLibraryReady } from '#lib/start-timing.js';
	import { diag } from '#lib/diagnostics.js';
	import { currentTransactionInfo, rawGet } from '#lib/db/raw-read.js';
	import { isPossibleDuplicate } from '#lib/duplicates.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { formatDate, formatPrice, t } from '#lib/i18n/index.svelte.js';

	const id = $derived(page.params.id ?? '');

	// null = still loading; { book: null } = not found or soft-deleted.
	const asResult = (b: Book | undefined) => ({ book: b && b.deletedAt === null ? b : null });
	let openedAt = 0;
	let liveLogged = '';
	const result = live<{ book: Book | null } | null>(
		async () => asResult(await db.books.get(id)),
		null,
		() => id
	);
	// Also read the book once directly (outside the live query), and log how long each
	// took: on some phones the page waited for a running lookup (see Settings > About).
	let direct = $state.raw<{ id: string; result: { book: Book | null } } | null>(null);
	$effect(() => {
		const bookId = id;
		const opened = (openedAt = performance.now());
		const zone = currentTransactionInfo();
		const ms = () => Math.round(performance.now() - opened);
		db.books
			.get(bookId)
			.then((b) => {
				diag(`book page: dexie read ${ms()} ms (${zone})`);
				if (direct?.id !== bookId) direct = { id: bookId, result: asResult(b) };
			})
			.catch((e) => diag(`book page: dexie read failed: ${String(e)}`));
		rawGet<Book>('books', bookId)
			.then((b) => {
				diag(`book page: raw read ${ms()} ms`);
				if (direct?.id !== bookId) direct = { id: bookId, result: asResult(b) };
			})
			.catch((e) => diag(`book page: raw read failed: ${String(e)}`));
	});
	$effect(() => {
		if (result.value && liveLogged !== id) {
			liveLogged = id;
			diag(`book page: live read ${Math.round(performance.now() - openedAt)} ms`);
		}
	});
	const current = $derived(result.value ?? (direct?.id === id ? direct.result : null));
	const book = $derived(current?.book ?? null);
	$effect(() => {
		if (current) recordLibraryReady();
	});

	// ---- paste a cover found on another site ----
	let pasting = $state(false);
	let coverSearchOpen = $state(false);
	let reviewsOpen = $state(false);
	async function applyPastedCover(p: PastedCover) {
		if (!book || pasting) return;
		if (p.kind === 'none') return void toast.info(t('book.coverNoImage'));
		if (p.kind === 'unsupported') return void toast.info(t('book.coverPasteUnsupported'));
		pasting = true;
		try {
			const blob = p.kind === 'image' ? p.blob : await downloadImage(p.url);
			if (!blob) return void toast.error(t('book.coverDownloadFailed'));
			await setCover(book.id, blob);
			toast.success(t('book.coverSaved'));
		} catch (e) {
			console.error(e);
			toast.error(t('book.coverSaveFailed'));
		} finally {
			pasting = false;
		}
	}
	function onWindowPaste(e: ClipboardEvent) {
		const el = e.target as HTMLElement | null;
		if (el?.closest('input, textarea, [contenteditable="true"]')) return;
		const p = fromDataTransfer(e.clipboardData);
		if (p.kind === 'none') return; // not for us
		e.preventDefault();
		void applyPastedCover(p);
	}

	const allBooks = live<Book[]>(() => listBooks(), []);
	const labels = live<Label[]>(() => listLabels(), []);
	const labelValues = live<LabelValue[]>(() => listLabelValues(), []);

	const duplicateOf = $derived(
		book ? (allBooks.value.find((o) => isPossibleDuplicate(book, o)) ?? null) : null
	);
	const labelRows = $derived(
		labels.value
			.map((l) => ({
				label: l,
				names: (book?.labels[l.id] ?? [])
					.map((vid) => labelValues.value.find((v) => v.id === vid)?.name)
					.filter((n): n is string => !!n)
			}))
			.filter((r) => r.names.length)
	);

	// 'YYYY-MM-DD' as local midnight, so the date never shifts with the timezone.
	function localDateMs(s: string): number {
		const [y, m, d] = s.split('-').map(Number);
		return new Date(y, m - 1, d).getTime();
	}

	// Single scan mode lands here with ?fromScan=1. If the lookup comes back empty, go
	// straight to the edit form (it already holds the scanned ISBN), replacing this entry.
	const fromScan = $derived(page.url.searchParams.has('fromScan'));
	let redirectedFor: string | null = null;
	$effect(() => {
		if (!fromScan || !book || book.lookupStatus !== 'not_found' || redirectedFor === book.id)
			return;
		redirectedFor = book.id;
		void goto(`/book/${book.id}/edit`, { replaceState: true });
	});

	let descOpen = $state(false);
	let deleteOpen = $state(false);

	async function dismiss(other: Book) {
		if (!book) return;
		const mine = book;
		try {
			await db.transaction('rw', db.books, async () => {
				await updateBook(mine.id, {
					duplicateDismissedWith: [...new Set([...mine.duplicateDismissedWith, other.id])]
				});
				await updateBook(other.id, {
					duplicateDismissedWith: [...new Set([...other.duplicateDismissedWith, mine.id])]
				});
			});
			toast.success(t('book.dup.dismissed'));
		} catch {
			toast.error(t('book.dup.failed'));
		}
	}

	async function retry() {
		if (!book) return;
		try {
			await updateBook(book.id, { lookupStatus: 'pending' });
			enqueueLookup(book.id);
			toast(t('book.retryStarted'));
		} catch {
			toast.error(t('book.form.saveFailed'));
		}
	}

	async function remove() {
		if (!book) return;
		try {
			await softDeleteBook(book.id);
			await goto('/');
			toast.success(t('book.deleted'));
		} catch {
			toast.error(t('book.deleteFailed'));
		}
	}

	const meta = $derived(
		book
			? [
					book.publisher,
					book.publishedDate,
					book.pageCount ? t('book.pages', { count: book.pageCount }) : '',
					book.language
				].filter(Boolean)
			: []
	);
</script>

<svelte:window onpaste={onWindowPaste} />

<div class="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4">
	{#if current === null && result.error}
		<div
			class="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 p-4"
			role="alert"
		>
			<p class="text-sm">{t('error.storage')}</p>
			<p class="text-xs break-words text-muted-foreground">{String(result.error)}</p>
			<Button variant="outline" size="sm" onclick={() => location.reload()}>
				{t('error.reload')}
			</Button>
		</div>
	{:else if current === null}
		<p class="py-16 text-center text-muted-foreground" role="status">{t('book.loading')}</p>
	{:else if !book}
		<div class="flex flex-col items-center gap-3 py-16 text-center">
			<h1 class="font-display text-2xl font-semibold">{t('book.notFound')}</h1>
			<p class="text-muted-foreground">{t('book.notFoundBody')}</p>
			<Button href="/">{t('book.backToLibrary')}</Button>
		</div>
	{:else}
		<div class="flex items-center justify-between gap-2">
			<Button href="/" variant="ghost" size="sm"><ArrowLeft />{t('book.back')}</Button>
			<div class="flex gap-2">
				<Button href={`/book/${book.id}/edit`} variant="outline" size="sm">
					<Pencil />{t('book.edit')}
				</Button>
				<Button variant="outline" size="sm" onclick={() => (deleteOpen = true)}>
					<Trash2 />{t('book.delete')}
				</Button>
			</div>
		</div>

		{#if duplicateOf}
			<div
				role="alert"
				class="flex flex-col gap-2 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm"
			>
				<p class="flex items-center gap-2 font-medium">
					<TriangleAlert class="size-4" />{t('book.dup.title')}
				</p>
				<p>{t('book.dup.body', { title: duplicateOf.title || t('book.untitled') })}</p>
				<div class="flex gap-2">
					<Button href={`/book/${duplicateOf.id}`} size="sm" variant="outline">
						{t('book.dup.view')}
					</Button>
					<Button size="sm" variant="ghost" onclick={() => dismiss(duplicateOf)}>
						{t('book.dup.notDuplicate')}
					</Button>
				</div>
			</div>
		{/if}

		<div class="flex gap-4">
			<div class="flex w-32 shrink-0 flex-col gap-2 sm:w-44">
				<BookCover {book} size="full" />
				<Button
					size="xs"
					variant="outline"
					title={t('book.pasteCoverHint')}
					disabled={pasting}
					aria-busy={pasting}
					onclick={async () => applyPastedCover(await readClipboardCover())}
				>
					<ClipboardPaste />{t('book.pasteCover')}
				</Button>
				<Button size="xs" variant="outline" onclick={() => (coverSearchOpen = true)}>
					<ImageIcon />{t('book.findCover')}
				</Button>
				<CoverSearchDialog {book} bind:open={coverSearchOpen} />
			</div>
			<div class="flex min-w-0 flex-col gap-1.5">
				<h1 class="font-display text-2xl leading-tight font-semibold">
					{book.title || t('book.untitled')}
				</h1>
				{#if book.subtitle}<p class="text-muted-foreground">{book.subtitle}</p>{/if}
				{#if book.authors.length}
					<p class="text-sm">{t('book.by', { authors: book.authors.join(', ') })}</p>
				{/if}
				{#if meta.length}<p class="text-sm text-muted-foreground">{meta.join(' · ')}</p>{/if}
				{#if book.isbn13}<p class="text-xs text-muted-foreground">
						{t('book.isbn')}
						{book.isbn13}
					</p>{/if}

				<div class="mt-1 flex flex-wrap gap-2">
					<Button
						size="xs"
						variant={book.readingStatus === 'reading' ? 'secondary' : 'outline'}
						href="/reading/{book.id}"
					>
						<BookOpenCheck />
						{book.readingStatus === 'reading'
							? book.currentPage != null
								? t('reading.bookStatus.reading', { page: book.currentPage })
								: t('reading.bookStatus.readingNoPage')
							: book.readingStatus === 'finished'
								? t('reading.bookStatus.finished')
								: t('reading.startThis')}
					</Button>
					{#if book.title.trim() || book.isbn13}
						<Button size="xs" variant="outline" onclick={() => (reviewsOpen = true)}>
							<MessageSquareQuote />{t('reviews.button')}
						</Button>
						<ReviewsSheet {book} bind:open={reviewsOpen} />
					{/if}
				</div>

				{#if book.lookupStatus === 'pending' || book.lookupStatus === 'not_found' || book.lookupStatus === 'manual'}
					<div class="mt-1 flex flex-wrap items-center gap-2">
						<Badge variant={book.lookupStatus === 'not_found' ? 'destructive' : 'secondary'}>
							{t(`book.status.${book.lookupStatus}`)}
						</Badge>
						{#if book.isbn13 && book.lookupStatus !== 'manual'}
							<Button size="xs" variant="outline" onclick={retry}>{t('book.retryLookup')}</Button>
							<Button
								size="xs"
								variant="ghost"
								href={`https://www.google.com/search?q=${encodeURIComponent(`ISBN ${book.isbn13}`)}`}
								target="_blank"
								rel="noopener noreferrer"
							>
								<Search />{t('book.searchGoogle')}
							</Button>
						{/if}
					</div>
				{/if}
			</div>
		</div>

		{#if book.description}
			<section class="flex flex-col gap-1">
				<p class="text-sm whitespace-pre-line {descOpen ? '' : 'line-clamp-4'}">
					{book.description}
				</p>
				<button
					type="button"
					class="self-start text-sm text-primary underline-offset-4 hover:underline"
					aria-expanded={descOpen}
					onclick={() => (descOpen = !descOpen)}
				>
					{descOpen ? t('book.showLess') : t('book.showMore')}
				</button>
			</section>
		{/if}

		{#if book.categories.length}
			<ul class="flex flex-wrap gap-1.5">
				{#each book.categories as c (c)}
					<li><Badge variant="outline" class="text-muted-foreground">{c}</Badge></li>
				{/each}
			</ul>
		{/if}

		<dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
			{#each labelRows as r (r.label.id)}
				<dt class="text-muted-foreground">{r.label.name}</dt>
				<dd class="flex flex-wrap gap-1">
					{#each r.names as n (n)}<Badge variant="secondary">{n}</Badge>{/each}
				</dd>
			{/each}
			{#if book.tags.length}
				<dt class="text-muted-foreground">{t('book.tags')}</dt>
				<dd class="flex flex-wrap gap-1">
					{#each book.tags as tag (tag)}<Badge variant="outline">{tag}</Badge>{/each}
				</dd>
			{/if}
			{#if book.price !== null}
				<dt class="text-muted-foreground">{t('book.price')}</dt>
				<dd>{formatPrice(book.price, book.currency || 'IDR')}</dd>
			{/if}
			{#if book.purchaseDate}
				<dt class="text-muted-foreground">{t('book.purchaseDate')}</dt>
				<dd>{formatDate(localDateMs(book.purchaseDate))}</dd>
			{/if}
		</dl>

		{#if book.note}
			<section class="flex flex-col gap-1">
				<h2 class="text-sm font-medium">{t('book.note')}</h2>
				<p class="text-sm whitespace-pre-line">{book.note}</p>
			</section>
		{/if}

		<section class="flex flex-col gap-2">
			<h2 class="text-sm font-medium">{t('book.photos')}</h2>
			{#if book.photoIds.length}
				<PhotoGallery photoIds={book.photoIds} />
			{:else}
				<p class="text-sm text-muted-foreground">{t('book.noPhotos')}</p>
			{/if}
		</section>

		<RelatedBooks {book} shelf={allBooks.value} />
	{/if}
</div>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{t('book.deleteTitle')}</AlertDialog.Title>
			<AlertDialog.Description>{t('book.deleteBody')}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('book.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={remove}>{t('book.deleteConfirm')}</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
