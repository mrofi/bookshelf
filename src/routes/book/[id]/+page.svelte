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
	import Camera from '@lucide/svelte/icons/camera';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import PencilLine from '@lucide/svelte/icons/pencil-line';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import { readingProgress } from '#lib/db/reading.js';
	import {
		getSiteReviews,
		goodreadsRating,
		loadSiteReviews,
		reviewCacheKey
	} from '#lib/reviews.js';
	import ReviewsButton from '#lib/components/ReviewsButton.svelte';
	import CoverSearchDialog from '#lib/components/CoverSearchDialog.svelte';
	import CoverViewer from '#lib/components/CoverViewer.svelte';
	import Maximize2 from '@lucide/svelte/icons/maximize-2';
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
	import { db, ownersOf, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
	import { allTags, listBooks, softDeleteBook, updateBook } from '#lib/db/books.js';
	import QuickEditSheet from '#lib/components/QuickEditSheet.svelte';
	import SquarePen from '@lucide/svelte/icons/square-pen';
	import { listLabels, listLabelValues } from '#lib/db/labels.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import { listPeople, type Person } from '#lib/people.js';
	import { live } from '#lib/db/live.svelte.js';
	import { recordLibraryReady } from '#lib/start-timing.js';
	import { diag } from '#lib/diagnostics.js';
	import { currentTransactionInfo, rawGet } from '#lib/db/raw-read.js';
	import { isPossibleDuplicate } from '#lib/duplicates.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { formatDate, formatNumber, formatPrice, t } from '#lib/i18n/index.svelte.js';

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
	let coverPhotoInput = $state<HTMLInputElement | null>(null);
	let coverViewOpen = $state(false);
	const hasCoverImage = $derived(
		!!book && !!(book.coverBlobId || book.photoIds.length || book.coverUrl)
	);

	async function onCoverPhoto(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (file) await applyPastedCover({ kind: 'image', blob: file });
	}

	/** True once the cover is saved. */
	async function applyPastedCover(p: PastedCover): Promise<boolean> {
		if (!book || pasting) return false;
		if (p.kind === 'none') {
			toast.info(t('book.coverNoImage'));
			return false;
		}
		if (p.kind === 'unsupported') {
			toast.info(t('book.coverPasteUnsupported'));
			return false;
		}
		pasting = true;
		try {
			const blob = p.kind === 'image' ? p.blob : await downloadImage(p.url);
			if (!blob) {
				toast.error(t('book.coverDownloadFailed'));
				return false;
			}
			await setCover(book.id, blob);
			toast.success(t('book.coverSaved'));
			return true;
		} catch (e) {
			console.error(e);
			toast.error(t('book.coverSaveFailed'));
			return false;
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
	const people = live<Person[]>(listPeople, []);
	const labels = live<Label[]>(() => listLabels(), []);
	const labelValues = live<LabelValue[]>(() => listLabelValues(), []);
	const tagSuggestions = live<string[]>(() => allTags(), []);
	let quickOpen = $state(false);

	const duplicateOf = $derived(
		book ? (allBooks.value.find((o) => isPossibleDuplicate(book, o)) ?? null) : null
	);
	const owners = $derived(
		book
			? ownersOf(book)
					.map((id) => people.value.find((p) => p.id === id))
					.filter((p) => p !== undefined)
			: []
	);
	const labelRows = $derived(
		labels.value
			.map((l) => ({
				label: l,
				names:
					l.kind === 'number'
						? book?.numbers?.[l.id] != null
							? [formatNumber(book.numbers[l.id]!)]
							: []
						: (book?.labels[l.id] ?? [])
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
		deleteOpen = false;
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

<div class="mx-auto flex w-full max-w-3xl flex-col gap-5 p-4 pb-24 md:pb-4">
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
			<!-- The cover with its own footer bar: the cover's Edit menu, joined to the image. -->
			<div
				class="flex w-32 shrink-0 flex-col self-start overflow-hidden rounded-md shadow-sm ring-1 ring-border sm:w-44"
			>
				{#if hasCoverImage}
					<button
						type="button"
						class="block w-full"
						aria-label={t('book.coverView')}
						onclick={() => (coverViewOpen = true)}
					>
						<BookCover {book} size="full" class="rounded-none" />
					</button>
				{:else}
					<BookCover {book} size="full" class="rounded-none" />
				{/if}
				<DropdownMenu.Root>
					<DropdownMenu.Trigger>
						{#snippet child({ props })}
							<Button
								{...props}
								size="sm"
								variant="secondary"
								class="h-9 w-full rounded-none border-t border-border"
								aria-label={t('book.coverMenu')}
								disabled={pasting}
								aria-busy={pasting}
							>
								<Camera class="size-4" />{t('book.coverEdit')}
							</Button>
						{/snippet}
					</DropdownMenu.Trigger>
					<DropdownMenu.Content align="center" class="min-w-48">
						{#if hasCoverImage}
							<DropdownMenu.Item onSelect={() => (coverViewOpen = true)}>
								<Maximize2 />{t('book.coverView')}
							</DropdownMenu.Item>
							<DropdownMenu.Separator />
						{/if}
						<DropdownMenu.Item onSelect={() => coverPhotoInput?.click()}>
							<Camera />{t('book.takeCover')}
						</DropdownMenu.Item>
						<DropdownMenu.Item
							title={t('book.pasteCoverHint')}
							onSelect={async () => applyPastedCover(await readClipboardCover())}
						>
							<ClipboardPaste />{t('book.pasteCover')}
						</DropdownMenu.Item>
						<DropdownMenu.Item onSelect={() => (coverSearchOpen = true)}>
							<ImageIcon />{t('book.findCover')}
						</DropdownMenu.Item>
					</DropdownMenu.Content>
				</DropdownMenu.Root>
				<input
					bind:this={coverPhotoInput}
					type="file"
					accept="image/*"
					capture="environment"
					class="hidden"
					onchange={onCoverPhoto}
				/>
				<CoverSearchDialog
					{book}
					bind:open={coverSearchOpen}
					onpaste={async () => applyPastedCover(await readClipboardCover())}
				/>
				<CoverViewer {book} bind:open={coverViewOpen} />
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

				{#if book.lookupStatus === 'manual'}
					<p class="flex items-center gap-1 text-xs text-muted-foreground">
						<PencilLine class="size-3" />{t('book.status.manual')}
					</p>
				{:else if book.lookupStatus === 'pending'}
					<p class="flex items-center gap-1 text-xs text-muted-foreground">
						<LoaderCircle class="size-3 animate-spin" />{t('book.status.pending')}
					</p>
				{:else if book.lookupStatus === 'not_found'}
					<p class="flex items-center gap-1 text-xs text-destructive">
						<TriangleAlert class="size-3" />{t('book.status.not_found')}
					</p>
				{/if}
				{#if book.isbn13 && (book.lookupStatus === 'pending' || book.lookupStatus === 'not_found')}
					<div class="flex flex-wrap gap-x-3 text-xs">
						<button
							type="button"
							class="text-primary underline-offset-4 hover:underline"
							onclick={retry}
						>
							{t('book.retryLookup')}
						</button>
						<a
							class="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
							href={`https://www.google.com/search?q=${encodeURIComponent(`ISBN ${book.isbn13}`)}`}
							target="_blank"
							rel="noopener noreferrer"
						>
							<Search class="size-3" />{t('book.searchGoogle')}
						</a>
					</div>
				{/if}
			</div>
		</div>

		<div class="grid grid-cols-2 gap-2">
			{#if book.readingStatus === 'reading'}
				{@const progress = readingProgress(book)}
				<a
					href="/reading/{book.id}"
					class="flex flex-col justify-center gap-1.5 rounded-md bg-primary px-3 py-2 text-primary-foreground shadow-xs transition-colors hover:bg-primary/90"
				>
					<span class="flex items-center gap-1.5 text-sm font-medium">
						<BookOpenCheck class="size-4 shrink-0" />
						<span class="min-w-0 leading-tight">
							{book.currentPage == null
								? t('reading.bookStatus.readingNoPage')
								: book.pageCount
									? t('book.readingProgress', {
											page: book.currentPage,
											total: book.pageCount
										})
									: t('reading.bookStatus.reading', { page: book.currentPage })}
						</span>
					</span>
					{#if progress !== null}
						<span class="flex items-center gap-2">
							<span
								class="h-1 flex-1 overflow-hidden rounded-full bg-primary-foreground/25"
								aria-hidden="true"
							>
								<span class="block h-full bg-primary-foreground" style="width: {progress * 100}%"
								></span>
							</span>
							<span class="text-xs tabular-nums opacity-80">{Math.round(progress * 100)}%</span>
						</span>
					{/if}
				</a>
			{:else}
				<Button
					href="/reading/{book.id}"
					variant={book.readingStatus === 'finished' ? 'outline' : 'default'}
					class="h-auto min-h-10"
				>
					{#if book.readingStatus === 'finished'}
						<CircleCheck />{t('reading.bookStatus.finished')}
					{:else}
						<BookOpenCheck />{t('reading.startThis')}
					{/if}
				</Button>
			{/if}
			{#if book.title.trim() || book.isbn13}
				<ReviewsButton {book} />
			{/if}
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
			{#if owners.length}
				<dt class="self-center text-muted-foreground">
					{owners.length > 1 ? t('book.owners') : t('book.owner')}
				</dt>
				<dd class="flex flex-wrap items-center gap-x-3 gap-y-1">
					{#each owners as o (o.id)}
						<span class="flex items-center gap-2">
							<PersonAvatar avatar={o.avatar} class="size-6" />{o.name}
						</span>
					{/each}
				</dd>
			{/if}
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

{#if book}
	<!-- Phones only: sits above the bottom tab bar, like Scan in the library. -->
	<div class="fixed right-5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 md:hidden">
		<Button size="lg" class="h-12 rounded-full px-5 shadow-lg" onclick={() => (quickOpen = true)}>
			<SquarePen class="size-5" />{t('book.quick.button')}
		</Button>
	</div>
	<QuickEditSheet
		bind:open={quickOpen}
		{book}
		labels={labels.value}
		values={labelValues.value}
		people={people.value}
		tagSuggestions={tagSuggestions.value}
	/>
{/if}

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
