<script lang="ts">
	import { page } from '$app/state';
	import { beforeNavigate, goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Camera from '@lucide/svelte/icons/camera';
	import ImagePlus from '@lucide/svelte/icons/image-plus';
	import ScanBarcode from '@lucide/svelte/icons/scan-barcode';
	import IsbnScanDialog from '#lib/components/IsbnScanDialog.svelte';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import LabelPicker from '#lib/components/LabelPicker.svelte';
	import OwnerPicker from '#lib/components/OwnerPicker.svelte';
	import { listPeople, type Person } from '#lib/people.js';
	import TagInput from '#lib/components/TagInput.svelte';
	import PriceInput from '#lib/components/PriceInput.svelte';
	import PhotoGallery from '#lib/components/PhotoGallery.svelte';
	import { db, ownersOf, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
	import { allTags, discardIfBlank, listBooks, normalizeTags, updateBook } from '#lib/db/books.js';
	import { isNumberLabel, listLabels, listLabelValues } from '#lib/db/labels.js';
	import { parseNumber } from '#lib/library.js';
	import { addPhoto, removePhoto } from '#lib/db/photos.js';
	import { live } from '#lib/db/live.svelte.js';
	import { findExactDuplicates } from '#lib/duplicates.js';
	import { parseIsbn } from '#lib/isbn.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { t } from '#lib/i18n/index.svelte.js';

	const id = $derived(page.params.id ?? '');

	/** Just made by "Add manually": leaving without saving takes it away again. */
	const isNew = $derived(page.url.searchParams.has('new'));
	let saved = false;
	beforeNavigate(({ to }) => {
		if (!isNew || saved || to?.url.pathname === `/book/${id}/edit`) return;
		void discardIfBlank(id);
	});
	/** Back to wherever "Add manually" was pressed (the book page would be empty). */
	function leave() {
		if (history.length > 1) history.back();
		else void goto('/');
	}

	// null = still loading; { book: null } = not found or soft-deleted.
	const result = live<{ book: Book | null } | null>(
		async () => {
			const b = await db.books.get(id);
			return { book: b && b.deletedAt === null ? b : null };
		},
		null,
		() => id
	);
	const book = $derived(result.value?.book ?? null);
	const labels = live<Label[]>(() => listLabels(), []);
	const labelValues = live<LabelValue[]>(() => listLabelValues(), []);
	const tagSuggestions = live<string[]>(() => allTags(), []);
	const people = live<Person[]>(listPeople, []);

	interface Draft {
		isbn: string;
		title: string;
		subtitle: string;
		authors: string;
		publisher: string;
		publishedDate: string;
		pageCount: string;
		language: string;
		description: string;
		price: number | null;
		currency: string;
		purchaseDate: string;
		labels: Record<string, string[]>;
		tags: string[];
		note: string;
		ownerIds: string[];
		/** Number labels, as typed. */
		numbers: Record<string, string>;
	}

	function toDraft(b: Book): Draft {
		return {
			isbn: b.isbn13 ?? '',
			title: b.title,
			subtitle: b.subtitle,
			authors: b.authors.join(', '),
			publisher: b.publisher,
			publishedDate: b.publishedDate,
			pageCount: b.pageCount === null ? '' : String(b.pageCount),
			language: b.language,
			description: b.description,
			price: b.price,
			currency: b.currency || 'IDR',
			purchaseDate: b.purchaseDate ?? '',
			labels: structuredClone($state.snapshot(b.labels)),
			tags: [...b.tags],
			note: b.note,
			ownerIds: ownersOf(b),
			numbers: Object.fromEntries(Object.entries(b.numbers ?? {}).map(([k, n]) => [k, String(n)]))
		};
	}

	// Copied once on first load; later live emissions never overwrite what the user is typing.
	let draft = $state<Draft | null>(null);
	let draftId = '';
	let original: Draft | null = null;
	let priceValid = $state(true);
	$effect(() => {
		// Keyed on the route id: a different book gets a fresh draft.
		if (book && book.id === id && (!draft || draftId !== id)) {
			draftId = id;
			original = toDraft(book);
			draft = toDraft(book);
			priceValid = true;
			isbnError = false;
			isbnDupes = [];
		}
	});
	const pageCountError = $derived(
		draft !== null && draft.pageCount.trim() !== '' && !/^\d+$/.test(draft.pageCount.trim())
	);

	let isbnError = $state(false);
	let scanning = $state(false);
	/** null: not chosen yet, so the default below applies. */
	let lookupChoice = $state<boolean | null>(null);
	/** A new, valid ISBN: ask whether to fetch its details online. */
	const newIsbn = $derived.by(() => {
		if (!draft || !original) return false;
		const parsed = parseIsbn(draft.isbn.trim());
		return !!parsed && parsed.isbn13 !== original.isbn;
	});
	// An empty book wants the details; a filled-in one may be private or have a wrong ISBN.
	const lookupIsbn = $derived(lookupChoice ?? !(book?.title || book?.publisher));

	function onScanned(isbn13: string) {
		if (!draft) return;
		draft.isbn = isbn13;
		void checkIsbn();
	}
	let isbnDupes = $state<Book[]>([]);
	let saving = $state(false);

	async function checkIsbn() {
		if (!draft) return;
		const raw = draft.isbn.trim();
		isbnError = false;
		isbnDupes = [];
		if (!raw) return;
		const parsed = parseIsbn(raw);
		if (!parsed) {
			isbnError = true;
			return;
		}
		if (parsed.isbn13 !== original?.isbn) {
			const others = (await listBooks()).filter((b) => b.id !== id);
			isbnDupes = findExactDuplicates(parsed.isbn13, others);
		}
	}

	function sameJson(a: unknown, b: unknown) {
		return JSON.stringify(a) === JSON.stringify(b);
	}

	async function save() {
		if (!draft || !original || !book || saving) return;
		saving = true;
		const d = draft;
		const o = original;
		const patch: Partial<Book> = {};
		let enqueue = false;
		const next: Draft = { ...d };
		let skipped = false;

		const rawIsbn = d.isbn.trim();
		if (rawIsbn !== o.isbn.trim()) {
			if (!rawIsbn) {
				patch.isbn13 = null;
				patch.isbn10 = null;
			} else {
				const parsed = parseIsbn(rawIsbn);
				if (!parsed) {
					isbnError = true;
					skipped = true;
					next.isbn = o.isbn;
				} else if (parsed.isbn13 !== o.isbn) {
					patch.isbn13 = parsed.isbn13;
					patch.isbn10 = parsed.isbn10;
					if (lookupIsbn) {
						patch.lookupStatus = 'pending';
						enqueue = true;
					} else {
						// Only the number: no catalogue details or topics for it.
						patch.lookupStatus = 'manual';
						patch.workCheckedAt = Date.now();
					}
					lookupChoice = null;
				}
			}
		}
		if (d.title !== o.title) patch.title = d.title.trim();
		if (d.subtitle !== o.subtitle) patch.subtitle = d.subtitle.trim();
		if (d.authors !== o.authors)
			patch.authors = d.authors
				.split(',')
				.map((a) => a.trim())
				.filter(Boolean);
		if (d.publisher !== o.publisher) patch.publisher = d.publisher.trim();
		if (d.publishedDate !== o.publishedDate) patch.publishedDate = d.publishedDate.trim();
		if (d.pageCount !== o.pageCount) {
			const pc = d.pageCount.trim();
			if (pc === '') patch.pageCount = null;
			else if (/^\d+$/.test(pc)) patch.pageCount = parseInt(pc, 10);
			else {
				skipped = true;
				next.pageCount = o.pageCount;
			}
		}
		if (d.language !== o.language) patch.language = d.language.trim();
		if (d.description !== o.description) patch.description = d.description;
		if (d.price !== o.price) {
			if (priceValid) patch.price = d.price;
			else {
				skipped = true;
				next.price = o.price;
			}
		}
		if (d.currency !== o.currency) patch.currency = d.currency;
		if (d.purchaseDate !== o.purchaseDate) patch.purchaseDate = d.purchaseDate || null;
		if (!sameJson(d.labels, o.labels)) patch.labels = d.labels;
		if (JSON.stringify(d.ownerIds) !== JSON.stringify(o.ownerIds)) {
			patch.ownerIds = [...d.ownerIds];
			patch.ownerId = null;
		}
		if (!sameJson(d.numbers, o.numbers)) {
			const nums: Record<string, number> = { ...(book.numbers ?? {}) };
			for (const [k, raw] of Object.entries(d.numbers)) {
				if ((o.numbers[k] ?? '') === raw) continue;
				if (!raw.trim()) delete nums[k];
				else {
					const n = parseNumber(raw);
					if (n === null) {
						skipped = true;
						next.numbers = { ...next.numbers, [k]: o.numbers[k] ?? '' };
					} else nums[k] = n;
				}
			}
			if (!sameJson(nums, book.numbers ?? {})) patch.numbers = nums;
		}
		if (!sameJson(d.tags, o.tags)) patch.tags = normalizeTags(d.tags);
		if (d.note !== o.note) patch.note = d.note;

		try {
			if (Object.keys(patch).length) await updateBook(id, patch);
			if (enqueue) enqueueLookup(id);
			original = next;
			if (skipped) {
				toast.warning(t('book.form.savedWithErrors'));
				saving = false;
				return;
			}
			toast.success(t('book.form.saved'));
			saved = true;
			await goto(`/book/${id}`);
		} catch {
			toast.error(t('book.form.saveFailed'));
			saving = false;
		}
	}

	async function addFiles(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const files = [...(input.files ?? [])];
		input.value = '';
		for (const f of files) {
			try {
				await addPhoto(id, f);
			} catch {
				toast.error(t('book.photoUnsupported'));
			}
		}
	}

	async function dropPhoto(photoId: string) {
		try {
			await removePhoto(id, photoId);
		} catch {
			toast.error(t('book.form.saveFailed'));
		}
	}
</script>

<div class="mx-auto flex w-full max-w-2xl flex-col gap-5 p-4">
	{#if result.value === null}
		<p class="py-16 text-center text-muted-foreground" role="status">{t('book.loading')}</p>
	{:else if !book}
		<div class="flex flex-col items-center gap-3 py-16 text-center">
			<h1 class="font-display text-2xl font-semibold">{t('book.notFound')}</h1>
			<p class="text-muted-foreground">{t('book.notFoundBody')}</p>
			<Button href="/">{t('book.backToLibrary')}</Button>
		</div>
	{:else if draft}
		<div class="flex items-center gap-2">
			{#if isNew}
				<Button variant="ghost" size="sm" onclick={leave}><ArrowLeft />{t('book.back')}</Button>
			{:else}
				<Button href={`/book/${id}`} variant="ghost" size="sm">
					<ArrowLeft />{t('book.back')}
				</Button>
			{/if}
			<h1 class="font-display text-xl font-semibold">{t('book.form.title')}</h1>
		</div>

		<form
			class="flex flex-col gap-4"
			onsubmit={(e) => {
				e.preventDefault();
				void save();
			}}
		>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="isbn">{t('book.isbn')}</FieldLabel>
				<div class="flex gap-2">
					<Input
						id="isbn"
						bind:value={draft.isbn}
						onblur={checkIsbn}
						inputmode="numeric"
						aria-invalid={isbnError}
						aria-describedby="isbn-msg"
					/>
					<Button type="button" variant="outline" onclick={() => (scanning = true)}>
						<ScanBarcode class="size-4" />{t('book.form.scan')}
					</Button>
				</div>
				{#if newIsbn}
					<label class="flex items-start gap-3 text-sm">
						<Checkbox
							class="mt-0.5"
							checked={lookupIsbn}
							onCheckedChange={(v) => (lookupChoice = v === true)}
						/>
						<span class="flex flex-col gap-0.5">
							{t('book.form.isbnLookup')}
							<span class="text-xs text-muted-foreground">{t('identify.lookupHint')}</span>
						</span>
					</label>
				{/if}
				<div id="isbn-msg" aria-live="polite">
					{#if isbnError}
						<p class="text-sm text-destructive">{t('book.form.isbnInvalid')}</p>
					{/if}
					{#if isbnDupes.length}
						<p class="text-sm text-amber-600 dark:text-amber-400">
							{t('book.form.isbnDuplicate')}
							<a class="underline" href={`/book/${isbnDupes[0].id}`}>
								{t('book.form.isbnDuplicateLink')}
							</a>
						</p>
					{/if}
				</div>
			</div>

			<div class="flex flex-col gap-1.5">
				<FieldLabel for="title">{t('book.form.titleField')}</FieldLabel>
				<Input id="title" bind:value={draft.title} />
			</div>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="subtitle">{t('book.form.subtitle')}</FieldLabel>
				<Input id="subtitle" bind:value={draft.subtitle} />
			</div>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="authors">{t('book.form.authors')}</FieldLabel>
				<Input id="authors" bind:value={draft.authors} aria-describedby="authors-hint" />
				<p id="authors-hint" class="text-xs text-muted-foreground">{t('book.form.authorsHint')}</p>
			</div>
			<div class="grid grid-cols-2 gap-3">
				<div class="flex flex-col gap-1.5">
					<FieldLabel for="publisher">{t('book.form.publisher')}</FieldLabel>
					<Input id="publisher" bind:value={draft.publisher} />
				</div>
				<div class="flex flex-col gap-1.5">
					<FieldLabel for="published">{t('book.form.publishedDate')}</FieldLabel>
					<Input id="published" bind:value={draft.publishedDate} />
				</div>
				<div class="flex flex-col gap-1.5">
					<FieldLabel for="pages">{t('book.form.pageCount')}</FieldLabel>
					<Input
						id="pages"
						inputmode="numeric"
						bind:value={draft.pageCount}
						aria-invalid={pageCountError}
					/>
					{#if pageCountError}
						<p class="text-sm text-destructive">{t('book.form.pageCountInvalid')}</p>
					{/if}
				</div>
				<div class="flex flex-col gap-1.5">
					<FieldLabel for="language">{t('book.form.language')}</FieldLabel>
					<Input id="language" bind:value={draft.language} />
				</div>
			</div>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="description">{t('book.form.description')}</FieldLabel>
				<Textarea id="description" rows={4} bind:value={draft.description} />
			</div>

			<div class="flex flex-col gap-1.5">
				<FieldLabel>{t('book.price')}</FieldLabel>
				<PriceInput
					price={draft.price}
					currency={draft.currency}
					onchange={(p, c, valid) => {
						if (draft) {
							draft.price = p;
							draft.currency = c;
							priceValid = valid;
						}
					}}
				/>
			</div>
			<div class="flex flex-col gap-1.5">
				<FieldLabel for="purchased">{t('book.purchaseDate')}</FieldLabel>
				<Input id="purchased" type="date" bind:value={draft.purchaseDate} />
			</div>

			{#if people.value.length}
				<OwnerPicker
					people={people.value}
					value={draft.ownerIds}
					onchange={(ids) => {
						if (draft) draft.ownerIds = ids;
					}}
				/>
			{/if}

			{#each labels.value.filter(isNumberLabel) as label (label.id)}
				{@const raw = draft.numbers[label.id] ?? ''}
				{@const bad = raw.trim() !== '' && parseNumber(raw) === null}
				<div class="flex flex-col gap-1.5">
					<FieldLabel for={`num-${label.id}`}>{label.name}</FieldLabel>
					<Input
						id={`num-${label.id}`}
						inputmode="decimal"
						value={raw}
						aria-invalid={bad}
						oninput={(e) => {
							if (draft) draft.numbers = { ...draft.numbers, [label.id]: e.currentTarget.value };
						}}
					/>
					{#if bad}<p class="text-sm text-destructive">{t('book.numberInvalid')}</p>{/if}
				</div>
			{/each}

			{#each labels.value.filter((l) => !isNumberLabel(l)) as label (label.id)}
				<LabelPicker
					{label}
					values={labelValues.value.filter((v) => v.labelId === label.id)}
					selected={draft.labels[label.id] ?? []}
					onchange={(ids) => {
						if (draft) draft.labels = { ...draft.labels, [label.id]: ids };
					}}
				/>
			{/each}

			<div class="flex flex-col gap-1.5">
				<FieldLabel>{t('book.tags')}</FieldLabel>
				<TagInput
					tags={draft.tags}
					suggestions={tagSuggestions.value}
					onchange={(tags) => {
						if (draft) draft.tags = tags;
					}}
				/>
			</div>

			<div class="flex flex-col gap-1.5">
				<FieldLabel for="note">{t('book.note')}</FieldLabel>
				<Textarea
					id="note"
					rows={3}
					bind:value={draft.note}
					placeholder={t('book.form.notePlaceholder')}
				/>
			</div>

			<section class="flex flex-col gap-2">
				<h2 class="text-sm font-medium">{t('book.photos')}</h2>
				<PhotoGallery photoIds={book.photoIds} onremove={dropPhoto} />
				<div class="flex flex-wrap gap-2">
					<Button type="button" variant="outline" size="sm" class="relative">
						<Camera />{t('book.photoAddCamera')}
						<input
							type="file"
							accept="image/*"
							capture="environment"
							class="absolute inset-0 cursor-pointer opacity-0"
							aria-label={t('book.photoAddCamera')}
							onchange={addFiles}
						/>
					</Button>
					<Button type="button" variant="outline" size="sm" class="relative">
						<ImagePlus />{t('book.photoAddGallery')}
						<input
							type="file"
							accept="image/*"
							multiple
							class="absolute inset-0 cursor-pointer opacity-0"
							aria-label={t('book.photoAddGallery')}
							onchange={addFiles}
						/>
					</Button>
				</div>
			</section>

			<div class="sticky bottom-0 -mx-4 flex gap-2 border-t bg-background/95 p-3 backdrop-blur">
				<Button type="submit" class="flex-1" disabled={saving}>
					{saving ? t('book.form.saving') : t('book.form.save')}
				</Button>
				{#if isNew}
					<Button variant="outline" onclick={leave}>{t('book.form.cancel')}</Button>
				{:else}
					<Button href={`/book/${id}`} variant="outline">{t('book.form.cancel')}</Button>
				{/if}
			</div>
		</form>

		<IsbnScanDialog bind:open={scanning} onscan={onScanned} />
	{/if}
</div>
