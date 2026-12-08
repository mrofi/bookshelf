<script lang="ts">
	import { page } from '$app/state';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import BookmarkPlus from '@lucide/svelte/icons/bookmark-plus';
	import Camera from '@lucide/svelte/icons/camera';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import X from '@lucide/svelte/icons/x';
	import { db, type Book, type Bookmark } from '#lib/db/schema.js';
	import { live } from '#lib/db/live.svelte.js';
	import {
		addBookmark,
		finishReading,
		readingProgress,
		removeBookmark,
		setCurrentPage,
		sortedBookmarks,
		startReading,
		stopReading,
		updateBookmark
	} from '#lib/db/reading.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import PhotoGallery from '#lib/components/PhotoGallery.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { formatDate, t } from '#lib/i18n/index.svelte.js';

	const id = $derived(page.params.id ?? '');
	// undefined = loading; null = not found.
	const result = live<{ book: Book | null } | undefined>(
		async () => {
			const b = await db.books.get(id);
			return { book: b && b.deletedAt === null ? b : null };
		},
		undefined,
		() => id
	);
	const book = $derived(result.value?.book ?? null);
	const progress = $derived(book ? readingProgress(book) : null);
	const marks = $derived(book ? sortedBookmarks(book.bookmarks) : []);

	// ---- current page ----
	let pageText = $state('');
	let pageFor = '';
	$effect(() => {
		// Fill the box when the book loads or its page changes elsewhere.
		if (!book) return;
		const key = `${book.id}:${book.currentPage}`;
		if (key !== pageFor) {
			pageFor = key;
			pageText = book.currentPage == null ? '' : String(book.currentPage);
		}
	});
	const parsePage = (s: string) => (/^\d{1,6}$/.test(s.trim()) ? Number(s.trim()) : null);
	const pageValid = $derived(pageText.trim() === '' || parsePage(pageText) !== null);

	async function run(fn: () => Promise<unknown>, done?: string) {
		try {
			await fn();
			if (done) toast.success(done);
		} catch {
			toast.error(t('reading.failed'));
		}
	}

	function savePage(e: SubmitEvent) {
		e.preventDefault();
		if (!book || !pageValid) return;
		const p = parsePage(pageText);
		void run(() => setCurrentPage(book.id, p), t('reading.pageSaved'));
	}

	// ---- bookmark dialog ----
	let editorOpen = $state(false);
	let editing = $state<Bookmark | null>(null);
	let markPage = $state('');
	let markNote = $state('');
	/** undefined: keep the saved photo; null: remove it; a Blob: the new one. */
	let markPhoto = $state<Blob | null | undefined>(undefined);
	let markPreview = $state<string | null>(null);
	let saving = $state(false);
	let takeInput = $state<HTMLInputElement>();
	let chooseInput = $state<HTMLInputElement>();

	function openEditor(m: Bookmark | null) {
		editing = m;
		markPage =
			m?.page != null
				? String(m.page)
				: m
					? ''
					: book?.currentPage != null
						? String(book.currentPage)
						: '';
		markNote = m?.note ?? '';
		setPhoto(undefined);
		editorOpen = true;
	}

	function setPhoto(p: Blob | null | undefined) {
		if (markPreview) URL.revokeObjectURL(markPreview);
		markPhoto = p;
		markPreview = p ? URL.createObjectURL(p) : null;
	}

	function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (file) setPhoto(file);
	}

	const keptPhotoId = $derived(markPhoto === undefined ? (editing?.photoId ?? null) : null);
	const markPageValid = $derived(markPage.trim() === '' || parsePage(markPage) !== null);

	async function saveMark(e: SubmitEvent) {
		e.preventDefault();
		if (!book || saving || !markPageValid) return;
		const input = { page: parsePage(markPage), note: markNote };
		if (!editing && input.page === null && !input.note.trim() && !markPhoto) return;
		saving = true;
		try {
			if (editing) await updateBookmark(book.id, editing.id, input, markPhoto);
			else {
				await addBookmark(book.id, input, markPhoto ?? undefined);
				// A bookmark further on than the saved page means the reader got that far.
				if (
					input.page !== null &&
					book.readingStatus === 'reading' &&
					input.page > (book.currentPage ?? 0)
				)
					await setCurrentPage(book.id, input.page);
			}
			editorOpen = false;
			setPhoto(undefined);
			toast.success(t('reading.markSaved'));
		} catch {
			toast.error(t('reading.failed'));
		} finally {
			saving = false;
		}
	}

	async function deleteMark() {
		if (!book || !editing) return;
		const target = editing;
		editorOpen = false;
		await run(() => removeBookmark(book.id, target.id), t('reading.markDeleted'));
	}
</script>

<svelte:head><title>{book?.title || t('reading.title')} | Bookshelf</title></svelte:head>

<div class="mx-auto flex max-w-2xl flex-col gap-6 pb-24 md:pb-0">
	<Button variant="ghost" size="sm" href="/reading" class="self-start">
		<ArrowLeft class="size-4" />{t('reading.title')}
	</Button>

	{#if result.value === undefined}
		<p class="text-sm text-muted-foreground">{t('book.loading')}</p>
	{:else if !book}
		<p class="text-sm text-muted-foreground">{t('book.notFound')}</p>
	{:else}
		<header class="flex gap-4">
			<BookCover {book} size="thumb" class="w-20 shrink-0" />
			<div class="flex min-w-0 flex-col gap-1">
				<h1 class="font-display text-2xl leading-tight font-semibold">
					{book.title || t('book.untitled')}
				</h1>
				{#if book.authors.length}
					<p class="text-sm text-muted-foreground">{book.authors.join(', ')}</p>
				{/if}
				<p class="text-xs text-muted-foreground">
					{#if book.readingStatus === 'finished' && book.readingFinishedAt}
						{t('reading.finishedOn', { date: formatDate(book.readingFinishedAt) })}
					{:else if book.readingStatus === 'reading' && book.readingStartedAt}
						{t('reading.startedOn', { date: formatDate(book.readingStartedAt) })}
					{/if}
				</p>
				<a href="/book/{book.id}" class="text-sm text-primary underline-offset-4 hover:underline">
					{t('reading.details')}
				</a>
			</div>
		</header>

		<section class="flex flex-col gap-3 rounded-xl border border-border bg-card p-4">
			<form class="flex items-end gap-2" onsubmit={savePage}>
				<div class="flex flex-1 flex-col gap-1.5">
					<FieldLabel for="current-page">{t('reading.lastPage')}</FieldLabel>
					<div class="flex items-center gap-2">
						<Input
							id="current-page"
							inputmode="numeric"
							class="w-28 text-lg tabular-nums"
							bind:value={pageText}
							aria-invalid={!pageValid}
						/>
						{#if book.pageCount}
							<span class="text-sm text-muted-foreground">
								{t('reading.ofPages', { total: book.pageCount })}
							</span>
						{/if}
					</div>
				</div>
				<Button type="submit" disabled={!pageValid}>{t('reading.savePage')}</Button>
			</form>
			{#if progress !== null}
				<div class="flex items-center gap-3">
					<div
						class="h-2 flex-1 overflow-hidden rounded-full bg-muted"
						role="progressbar"
						aria-valuemin={0}
						aria-valuemax={100}
						aria-valuenow={Math.round(progress * 100)}
					>
						<div class="h-full bg-primary" style="width: {progress * 100}%"></div>
					</div>
					<span class="text-sm text-muted-foreground tabular-nums">
						{Math.round(progress * 100)}%
					</span>
				</div>
			{:else if !book.pageCount}
				<p class="text-xs text-muted-foreground">{t('reading.noPageCount')}</p>
			{/if}
			{#if book.lastReadAt}
				<p class="text-xs text-muted-foreground">
					{t('reading.lastRead', { date: formatDate(book.lastReadAt) })}
				</p>
			{/if}
			<div class="flex flex-wrap gap-2">
				{#if book.readingStatus === 'reading'}
					<Button
						variant="outline"
						size="sm"
						onclick={() => run(() => finishReading(book.id), t('reading.finishedToast'))}
					>
						{t('reading.markFinished')}
					</Button>
					<Button variant="ghost" size="sm" onclick={() => run(() => stopReading(book.id))}>
						{t('reading.stop')}
					</Button>
				{:else}
					<Button size="sm" onclick={() => run(() => startReading(book.id))}>
						{book.readingStatus === 'finished' ? t('reading.readAgain') : t('reading.startThis')}
					</Button>
				{/if}
			</div>
		</section>

		<section class="flex flex-col gap-3">
			<div class="flex items-center justify-between gap-2">
				<h2 class="text-sm font-medium">{t('reading.bookmarks')}</h2>
				<Button size="sm" onclick={() => openEditor(null)}>
					<BookmarkPlus class="size-4" />{t('reading.addMark')}
				</Button>
			</div>
			{#if marks.length}
				<ul class="flex flex-col gap-3">
					{#each marks as m (m.id)}
						<li class="flex flex-col gap-2 rounded-lg border border-border bg-card p-3">
							<div class="flex items-start justify-between gap-2">
								<p class="text-sm font-semibold tabular-nums">
									{m.page != null ? t('reading.page', { page: m.page }) : t('reading.noPage')}
									<span class="ml-2 text-xs font-normal text-muted-foreground">
										{formatDate(m.createdAt)}
									</span>
								</p>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={t('reading.editMark')}
									onclick={() => openEditor(m)}
								>
									<Pencil class="size-4" />
								</Button>
							</div>
							{#if m.note}<p class="text-sm whitespace-pre-wrap">{m.note}</p>{/if}
							{#if m.photoId}<PhotoGallery photoIds={[m.photoId]} />{/if}
						</li>
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">{t('reading.noMarks')}</p>
			{/if}
		</section>
	{/if}
</div>

<input
	bind:this={takeInput}
	type="file"
	accept="image/*"
	capture="environment"
	class="hidden"
	onchange={onFile}
/>
<input bind:this={chooseInput} type="file" accept="image/*" class="hidden" onchange={onFile} />

<Dialog.Root bind:open={editorOpen}>
	<Dialog.Content class="max-w-md">
		<Dialog.Header>
			<Dialog.Title>{editing ? t('reading.editMark') : t('reading.addMark')}</Dialog.Title>
		</Dialog.Header>
		<form class="flex flex-col gap-4" onsubmit={saveMark}>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="mark-page">{t('reading.markPage')}</FieldLabel>
				<Input
					id="mark-page"
					inputmode="numeric"
					class="w-28 tabular-nums"
					bind:value={markPage}
					aria-invalid={!markPageValid}
				/>
			</div>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="mark-note">{t('reading.markNote')}</FieldLabel>
				<Textarea id="mark-note" rows={4} bind:value={markNote} />
			</div>
			<div class="flex flex-col gap-2">
				<span class="text-sm font-medium">{t('reading.markPhoto')}</span>
				{#if markPreview}
					<div class="relative self-start">
						<img src={markPreview} alt="" class="max-h-48 rounded-md border border-border" />
						<button
							type="button"
							class="absolute top-1 right-1 flex size-6 items-center justify-center rounded-full bg-background/90 shadow"
							aria-label={t('reading.removePhoto')}
							onclick={() => setPhoto(undefined)}
						>
							<X class="size-3.5" />
						</button>
					</div>
				{:else if keptPhotoId}
					<div class="flex items-start gap-2">
						<div class="w-32"><PhotoGallery photoIds={[keptPhotoId]} /></div>
						<Button variant="ghost" size="sm" onclick={() => setPhoto(null)}>
							<X class="size-4" />{t('reading.removePhoto')}
						</Button>
					</div>
				{/if}
				<div class="flex gap-2">
					<Button type="button" variant="outline" size="sm" onclick={() => takeInput?.click()}>
						<Camera class="size-4" />{t('identify.take')}
					</Button>
					<Button type="button" variant="outline" size="sm" onclick={() => chooseInput?.click()}>
						<ImageIcon class="size-4" />{t('identify.choose')}
					</Button>
				</div>
			</div>
			<div class="flex items-center gap-2">
				{#if editing}
					<Button
						type="button"
						variant="ghost"
						size="sm"
						class="text-destructive hover:text-destructive"
						onclick={deleteMark}
					>
						<Trash2 class="size-4" />{t('reading.deleteMark')}
					</Button>
				{/if}
				<Button type="submit" class="ml-auto" disabled={saving || !markPageValid}>
					{saving ? t('reading.saving') : t('reading.saveMark')}
				</Button>
			</div>
		</form>
	</Dialog.Content>
</Dialog.Root>
