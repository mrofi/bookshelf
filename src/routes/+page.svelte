<script lang="ts" module>
	import type { LibraryView as View } from '#lib/collections.js';

	/**
	 * The library as last left: search, filters, open collection and scroll, restored when
	 * coming back from a book (its Back button, Save after editing, or the back gesture).
	 * Kept for this session.
	 */
	let remembered: (View & { appliedId: string | null; scrollY: number }) | null = null;
</script>

<script lang="ts">
	import AskAiSheet from '#lib/components/AskAiSheet.svelte';
	import Sparkles from '@lucide/svelte/icons/sparkles';
	import { openTransactions } from '#lib/db/tx-watch.js';
	import InstallButton from '#lib/components/InstallButton.svelte';
	import { afterNavigate, beforeNavigate, goto } from '$app/navigation';
	import { onMount, tick } from 'svelte';
	import { toast } from 'svelte-sonner';
	import Search from '@lucide/svelte/icons/search';
	import X from '@lucide/svelte/icons/x';
	import LayoutGrid from '@lucide/svelte/icons/layout-grid';
	import List from '@lucide/svelte/icons/list';
	import SlidersHorizontal from '@lucide/svelte/icons/sliders-horizontal';
	import ArrowUpDown from '@lucide/svelte/icons/arrow-up-down';
	import ScanLine from '@lucide/svelte/icons/scan-line';
	import Plus from '@lucide/svelte/icons/plus';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { ownersOf, type Book } from '#lib/db/schema.js';
	import BookCard from '#lib/components/BookCard.svelte';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import { peopleAndMe, type Person } from '#lib/people.js';
	import LibraryFilters, { type Filters } from '#lib/components/LibraryFilters.svelte';
	import BulkEditSheet from '#lib/components/BulkEditSheet.svelte';
	import ListChecks from '@lucide/svelte/icons/list-checks';
	import { allTags, createBook, listBooks, restoreBooks, softDeleteBooks } from '#lib/db/books.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import { listLabels, listLabelValues } from '#lib/db/labels.js';
	import { live } from '#lib/db/live.svelte.js';
	import { getSettingRaw } from '#lib/db/settings.js';
	import { family } from '#lib/sync/family.svelte.js';
	import { currentTransactionInfo, rawGet, rawGetAll } from '#lib/db/raw-read.js';
	import { diag } from '#lib/diagnostics.js';
	import {
		filterBooks,
		filterCount as countFilters,
		libraryFacets,
		NO_FILTERS,
		sortBooks,
		totalsByCurrency,
		numberTotals,
		type NumberTotal,
		type SortKey
	} from '#lib/library.js';
	import { requestPersist } from '#lib/storage.js';
	import { recordLibraryReady } from '#lib/start-timing.js';
	import { formatNumber, formatPrice, t } from '#lib/i18n/index.svelte.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as DropdownMenu from '#lib/components/ui/dropdown-menu/index.js';
	import Ellipsis from '@lucide/svelte/icons/ellipsis';
	import Share2 from '@lucide/svelte/icons/share-2';
	import ShareCollectionDialog from '#lib/components/ShareCollectionDialog.svelte';
	import { collectionBooks, unpublishCollection } from '#lib/share.js';
	import CollectionTile from '#lib/components/CollectionTile.svelte';
	import FolderPlus from '@lucide/svelte/icons/folder-plus';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Save from '@lucide/svelte/icons/save';
	import Eraser from '@lucide/svelte/icons/eraser';
	import {
		createCollection,
		deleteCollection,
		listCollections,
		renameCollection,
		restoreCollection,
		sameView,
		updateCollection,
		type Collection,
		type LibraryView
	} from '#lib/collections.js';

	const VIEW_KEY = 'library.view';

	const liveBooks = live<Book[] | null>(listBooks, null, undefined, 'books');
	// Also read the books once directly, outside the live query, and log how long each took:
	// on a phone the library could stay blank after a reload (see Settings > About). The
	// first to answer is shown; the live query takes over once it has answered.
	let directBooks = $state.raw<Book[] | null>(null);
	onMount(() => {
		const opened = performance.now();
		const ms = () => Math.round(performance.now() - opened);
		const zone = currentTransactionInfo();
		let liveAt = -1;
		const stopWatch = $effect.root(() => {
			$effect(() => {
				if (liveBooks.value && liveAt < 0) {
					liveAt = ms();
					diag(`library: live read ${liveAt} ms`);
				}
			});
		});
		listBooks()
			.then((b) => {
				diag(`library: dexie read ${ms()} ms, ${b.length} books (${zone}, sync ${family.status})`);
				directBooks ??= b;
			})
			.catch((e) => diag(`library: dexie read failed: ${String(e)}`));
		rawGetAll<Book>('books')
			.then((rows) => {
				diag(`library: raw read ${ms()} ms`);
				directBooks ??= rows.filter((b) => b.deletedAt === null);
			})
			.catch((e) => diag(`library: raw read failed: ${String(e)}`));
		rawGet<{ value: unknown }>('settings', 'people')
			.then((row) => {
				const n = Array.isArray(row?.value) ? row.value.length : 0;
				const kb = Math.round(JSON.stringify(row?.value ?? null).length / 1024);
				diag(`library: raw people read ${ms()} ms (${n} people, ${kb} KB)`);
			})
			.catch((e) => diag(`library: raw people read failed: ${String(e)}`));
		const slow = setTimeout(() => {
			if (liveAt < 0)
				diag(
					`library: no live read after 3 s (sync ${family.status}; open: ${openTransactions() || 'none'})`
				);
		}, 3000);
		return () => {
			clearTimeout(slow);
			stopWatch();
		};
	});
	const books = {
		get value() {
			return liveBooks.value ?? directBooks;
		},
		get error() {
			return liveBooks.error;
		}
	};
	const bookList = $derived(books.value ?? []);
	const loaded = $derived(books.value !== null);
	$effect(() => {
		if (loaded) recordLibraryReady();
	});
	const labels = live(listLabels, [], undefined, 'labels');
	const labelValues = live(() => listLabelValues(), []);
	const tags = live(allTags, [] as string[]);
	const profile = live(
		peopleAndMe,
		{ people: [] as Person[], me: undefined as Person | undefined },
		undefined,
		'people',
		() => peopleAndMe(getSettingRaw)
	);
	const people = $derived(profile.value.people);
	const peopleById = $derived(new Map(people.map((p) => [p.id, p])));
	/** Owners are only worth showing on the cards when there is more than one person. */
	const showOwners = $derived(people.length > 1);

	let text = $state('');
	let sort = $state<SortKey>('added');
	let dir = $state<'asc' | 'desc'>('desc');
	let filters = $state<Filters>({ ...NO_FILTERS });
	/** null: not selecting. */
	let selection = $state<Set<string> | null>(null);
	let aiOpen = $state(false);
	let bulkOpen = $state(false);
	let deleteOpen = $state(false);

	async function deleteSelected() {
		if (!selection || selection.size === 0) return;
		const ids = [...selection];
		deleteOpen = false;
		try {
			await softDeleteBooks(ids);
			selection = null;
			toast.success(t('library.bulk.deleted', { count: ids.length }), {
				action: {
					label: t('library.bulk.undo'),
					onClick: () => {
						restoreBooks(ids).catch(() => toast.error(t('library.bulk.undoFailed')));
					}
				},
				duration: 10_000
			});
		} catch {
			toast.error(t('library.bulk.deleteFailed'));
		}
	}

	/** The filters that are on, each one removable on its own. */
	const activeFilters = $derived.by(() => {
		const out: { key: string; text: string; remove: () => void }[] = [];
		const set =
			<K extends keyof Filters>(k: K, v: Filters[K]) =>
			() => {
				filters = { ...filters, [k]: v };
			};
		const without = (list: string[], x: string) => list.filter((y) => y !== x);
		const num = (n: number | null) => (n === null ? '…' : n.toLocaleString());
		for (const r of filters.reading)
			out.push({
				key: `r:${r}`,
				text: t(`library.filters.readingState.${r}`),
				remove: set(
					'reading',
					filters.reading.filter((x) => x !== r)
				)
			});
		if (filters.incomplete)
			out.push({
				key: 'inc',
				text: t('library.filters.incompleteShort'),
				remove: set('incomplete', false)
			});
		for (const f of filters.missing)
			out.push({
				key: `m:${f}`,
				text: `${t('library.filters.missing')}: ${t(`library.filters.field.${f}`)}`,
				remove: set(
					'missing',
					filters.missing.filter((x) => x !== f)
				)
			});
		for (const id of filters.labelValueIds) {
			const v = labelValues.value.find((x) => x.id === id);
			const l = labels.value.find((x) => x.id === v?.labelId);
			out.push({
				key: `l:${id}`,
				text: `${l?.name ?? ''}: ${v?.name ?? '?'}`,
				remove: set('labelValueIds', without(filters.labelValueIds, id))
			});
		}
		for (const tag of filters.tags)
			out.push({
				key: `t:${tag}`,
				text: `#${tag}`,
				remove: set('tags', without(filters.tags, tag))
			});
		for (const name of filters.authors)
			out.push({
				key: `a:${name}`,
				text: `${t('library.filters.field.author')}: ${name}`,
				remove: set('authors', without(filters.authors, name))
			});
		for (const name of filters.publishers)
			out.push({
				key: `p:${name}`,
				text: `${t('library.filters.field.publisher')}: ${name}`,
				remove: set('publishers', without(filters.publishers, name))
			});
		for (const lang of filters.languages)
			out.push({
				key: `lang:${lang}`,
				text: `${t('library.filters.language')}: ${lang}`,
				remove: set('languages', without(filters.languages, lang))
			});
		if (filters.priceMin !== null || filters.priceMax !== null)
			out.push({
				key: 'price',
				text: `${t('library.filters.price')}: ${num(filters.priceMin)} – ${num(filters.priceMax)}`,
				remove: () => (filters = { ...filters, priceMin: null, priceMax: null })
			});
		if (filters.yearMin !== null || filters.yearMax !== null)
			out.push({
				key: 'year',
				text: `${t('library.filters.year')}: ${filters.yearMin ?? '…'} – ${filters.yearMax ?? '…'}`,
				remove: () => (filters = { ...filters, yearMin: null, yearMax: null })
			});
		return out;
	});
	let view = $state<'grid' | 'list'>('grid');
	let filtersOpen = $state(false);
	let adding = $state(false);

	onMount(() => {
		try {
			const v = localStorage.getItem(VIEW_KEY);
			if (v === 'grid' || v === 'list') view = v;
		} catch {
			// storage unavailable; keep default
		}
	});

	function setView(v: 'grid' | 'list') {
		view = v;
		try {
			localStorage.setItem(VIEW_KEY, v);
		} catch {
			// ignore
		}
	}

	const query = $derived({ ...filters, text, sort, dir });

	// ---- collections: named views (search, filters and sort) ----
	const collections = live<Collection[]>(listCollections, [], undefined, 'collections', () =>
		listCollections(getSettingRaw)
	);
	/** The collection last opened; its chip stays lit while you adjust its filters. */
	let appliedId = $state<string | null>(null);
	const currentView = $derived<LibraryView>({ text, filters, sort, dir });
	const applied = $derived(collections.value.find((c) => c.id === appliedId) ?? null);
	const appliedChanged = $derived(!!applied && !sameView(applied, currentView));
	const hasView = $derived(countFilters(query) > 0 || text.trim() !== '');
	// Everything cleared: no collection is open any more.
	$effect(() => {
		if (!hasView && appliedId) appliedId = null;
	});

	function openCollection(c: Collection) {
		text = c.text;
		filters = structuredClone($state.snapshot(c.filters));
		sort = c.sort;
		dir = c.dir;
		appliedId = c.id;
	}
	function closeCollection() {
		text = '';
		filters = { ...NO_FILTERS };
		appliedId = null;
	}

	/** Book count and the first four covers of each collection, for its folder tile. */
	const totalText = (n: NumberTotal) =>
		t(n.summary === 'sum' ? 'library.summaryTotal' : 'library.summaryAverage', {
			name: n.label.name,
			value: formatNumber(n.value)
		});
	const collectionPreview = $derived(
		new Map(
			collections.value.map((c) => {
				const hits = collectionBooks(c, bookList);
				return [c.id, { count: hits.length, covers: hits.slice(0, 4) }];
			})
		)
	);

	/** A collection is saved from filters: with some set, name it; otherwise pick them first. */
	function newCollection() {
		if (hasView && !applied) {
			nameDialog = { mode: 'create', name: '' };
		} else {
			if (applied) closeCollection();
			filtersOpen = true;
			toast.info(t('library.collections.pickFirst'));
		}
	}

	let shareOpen = $state(false);
	let confirmDelete = $state(false);
	/** Kept while the dialog closes, after the collection is gone. */
	let deleting = $state({ name: '', shared: false });

	let nameDialog = $state<{ mode: 'create' | 'rename'; name: string } | null>(null);
	async function submitName(e: SubmitEvent) {
		e.preventDefault();
		const d = nameDialog;
		const name = d?.name.trim();
		if (!d || !name) return;
		const taken = collections.value.some(
			(c) =>
				c.name.toLocaleLowerCase() === name.toLocaleLowerCase() &&
				!(d.mode === 'rename' && c.id === appliedId)
		);
		if (taken) {
			toast.error(t('library.collections.nameTaken', { name }));
			return;
		}
		try {
			if (d.mode === 'create') {
				const c = await createCollection(name, $state.snapshot(currentView) as LibraryView);
				appliedId = c.id;
				toast.success(t('library.collections.saved', { name }));
			} else if (applied) {
				await renameCollection(applied.id, name);
			}
			nameDialog = null;
		} catch {
			toast.error(t('library.collections.failed'));
		}
	}
	async function saveChanges() {
		if (!applied) return;
		try {
			await updateCollection(applied.id, $state.snapshot(currentView) as LibraryView);
			toast.success(t('library.collections.updated', { name: applied.name }));
		} catch {
			toast.error(t('library.collections.failed'));
		}
	}
	async function removeCollection() {
		if (!applied) return;
		try {
			// Its public page goes too: nothing would be left to update or remove it with.
			if (applied.share) await unpublishCollection(applied);
		} catch {
			toast.error(t('share.deleteOffline'));
			return;
		}
		try {
			const removed = await deleteCollection(applied.id);
			appliedId = null;
			if (removed)
				toast.success(t('library.collections.deleted', { name: removed.c.name }), {
					action: {
						label: t('library.bulk.undo'),
						onClick: () => {
							void restoreCollection(removed.c, removed.at).then(() => (appliedId = removed.c.id));
						}
					},
					duration: 10_000
				});
		} catch {
			toast.error(t('library.collections.failed'));
		}
	}

	beforeNavigate(({ to }) => {
		if (to?.url.pathname === '/') return;
		remembered = {
			...($state.snapshot(currentView) as LibraryView),
			appliedId,
			scrollY: window.scrollY
		};
	});

	/** Where to scroll once the books are on screen. */
	let pendingScroll = $state<number | null>(null);
	afterNavigate(({ from, type }) => {
		const r = remembered;
		if (!r) return;
		// Back from a book or its edit page (Back button, Save, or the back gesture).
		const fromBook = from?.url.pathname.startsWith('/book/');
		if (!fromBook && type !== 'popstate') return;
		text = r.text;
		filters = { ...NO_FILTERS, ...r.filters };
		sort = r.sort;
		dir = r.dir;
		appliedId = r.appliedId;
		pendingScroll = r.scrollY;
	});
	$effect(() => {
		if (!loaded || pendingScroll === null) return;
		const y = pendingScroll;
		pendingScroll = null;
		void tick().then(() => requestAnimationFrame(() => window.scrollTo({ top: y })));
	});

	const facets = $derived(libraryFacets(bookList, query));
	const shown = $derived(sortBooks(filterBooks(bookList, query), sort, dir));
	const totals = $derived(Object.entries(totalsByCurrency(shown)));
	const numberSums = $derived(numberTotals(shown, labels.value));
	const filterCount = $derived(countFilters(query));
	const selectedBooks = $derived(selection ? bookList.filter((b) => selection!.has(b.id)) : []);

	function toggleSelected(id: string) {
		if (!selection) return;
		const next = new Set(selection);
		if (next.has(id)) next.delete(id);
		else next.add(id);
		selection = next;
	}
	// Selecting everything means everything shown: what the search and filters left.
	const allShownSelected = $derived(
		!!selection && shown.length > 0 && shown.every((b) => selection!.has(b.id))
	);
	const narrowed = $derived(text.trim() !== '' || filterCount > 0);

	function resetAll() {
		text = '';
		filters = { ...NO_FILTERS };
	}

	// "5 of 59 books" only while filtering; an open folder, as saved, is just its books.
	const inFolder = $derived(!!applied && !appliedChanged);
	const countText = $derived.by(() => {
		if (narrowed && !inFolder) {
			// Searching inside a folder counts against the folder's books.
			const total = applied
				? (collectionPreview.get(applied.id)?.count ?? bookList.length)
				: bookList.length;
			return t('library.matching', { shown: shown.length, total });
		}
		const n = inFolder ? shown.length : bookList.length;
		return n === 1 ? t('library.countOne') : t('library.count', { count: n });
	});
	const summary = $derived(
		[
			countText,
			...totals.map(([cur, sum]) => formatPrice(sum, cur)),
			...numberSums.map(totalText)
		].join(' · ')
	);

	async function addManually() {
		if (adding) return;
		adding = true;
		try {
			const b = await createBook({ lookupStatus: 'manual' });
			requestPersist().catch(() => {});
			// ?new: leaving without filling anything in discards it (see the edit page).
			await goto(`/book/${b.id}/edit?new=1`);
		} catch {
			toast.error(t('library.addFailed'));
		} finally {
			adding = false;
		}
	}
</script>

<div class="flex flex-col gap-5 pb-40 md:pb-0">
	<header class="flex flex-col gap-1">
		<div class="flex items-center justify-between gap-3">
			<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
				{t('library.title')}
			</h1>
			<div class="flex items-center gap-2 md:hidden">
				<!-- Mobile only; on desktop the option lives in Settings. -->
				<InstallButton />
				{#if profile.value.me}
					<a href="/profile" class="rounded-full" aria-label={t('profile.title')}>
						<PersonAvatar avatar={profile.value.me.avatar} class="size-9" />
					</a>
				{/if}
			</div>
		</div>
	</header>

	{#if !loaded && books.error}
		<div
			class="flex flex-col items-start gap-2 rounded-lg border border-destructive/40 p-4"
			role="alert"
		>
			<p class="text-sm">{t('error.storage')}</p>
			<p class="text-xs break-words text-muted-foreground">{String(books.error)}</p>
			<Button variant="outline" size="sm" onclick={() => location.reload()}>
				{t('error.reload')}
			</Button>
		</div>
	{:else if !loaded}
		<!-- first Dexie result pending: render nothing rather than the empty state -->
	{:else if bookList.length > 0}
		<section class="flex flex-col gap-2" aria-labelledby="collections-heading">
			<h2 id="collections-heading" class="text-sm font-semibold text-muted-foreground">
				{t('library.collections.title')}
			</h2>
			<div class="-mx-4 flex gap-3 overflow-x-auto px-4 pb-1 md:mx-0 md:flex-wrap md:px-0">
				{#each collections.value as c (c.id)}
					{@const preview = collectionPreview.get(c.id)}
					<CollectionTile
						name={c.name}
						count={preview?.count ?? 0}
						covers={preview?.covers}
						active={c.id === appliedId}
						changed={c.id === appliedId && appliedChanged}
						shared={!!c.share}
						onclick={() => (c.id === appliedId ? closeCollection() : openCollection(c))}
					/>
				{/each}
				<CollectionTile name={t('library.collections.new')} onclick={newCollection}>
					{#snippet icon()}<FolderPlus class="size-7" />{/snippet}
				</CollectionTile>
			</div>
		</section>

		<div class="flex flex-col gap-3">
			<div class="flex min-h-9 items-center gap-2">
				<h2 class="min-w-0 flex-1 truncate font-display text-xl font-semibold">
					{applied ? applied.name : t('library.allBooks')}
				</h2>
				{#if applied}
					<DropdownMenu.Root>
						<DropdownMenu.Trigger>
							{#snippet child({ props })}
								<Button
									{...props}
									variant="ghost"
									size="icon-sm"
									aria-label={t('library.collections.menu', { name: applied.name })}
								>
									<Ellipsis />
								</Button>
							{/snippet}
						</DropdownMenu.Trigger>
						<DropdownMenu.Content align="end" class="min-w-52">
							{#if appliedChanged}
								<DropdownMenu.Item onSelect={saveChanges}>
									<Save />{t('library.collections.saveChanges')}
								</DropdownMenu.Item>
								<DropdownMenu.Item onSelect={() => openCollection(applied)}>
									<Eraser />{t('library.collections.revert')}
								</DropdownMenu.Item>
							{/if}
							<DropdownMenu.Item
								onSelect={() => (nameDialog = { mode: 'rename', name: applied.name })}
							>
								<Pencil />{t('library.collections.rename')}
							</DropdownMenu.Item>
							<DropdownMenu.Item onSelect={() => (shareOpen = true)}>
								<Share2 />{applied.share ? t('share.menuShared') : t('share.menu')}
							</DropdownMenu.Item>
							<DropdownMenu.Separator />
							<DropdownMenu.Item
								variant="destructive"
								onSelect={() => {
									deleting = { name: applied.name, shared: !!applied.share };
									confirmDelete = true;
								}}
							>
								<Trash2 />{t('library.collections.delete')}
							</DropdownMenu.Item>
						</DropdownMenu.Content>
					</DropdownMenu.Root>
					<Button variant="outline" size="sm" onclick={closeCollection}>
						<X />{t('library.collections.close')}
					</Button>
				{/if}
			</div>
			<!-- What is shown: how many books, their prices and number labels' totals. -->
			<p class="-mt-2 text-sm text-muted-foreground">{summary}</p>
			<div class="relative">
				<Search
					class="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
				/>
				<Input
					type="search"
					bind:value={text}
					placeholder={t('library.search')}
					aria-label={t('library.search')}
					class="h-10 pr-10 pl-9"
				/>
				{#if text}
					<button
						type="button"
						class="absolute top-1/2 right-2 flex size-7 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
						aria-label={t('library.clearSearch')}
						onclick={() => (text = '')}
					>
						<X class="size-4" />
					</button>
				{/if}
			</div>

			<div class="flex items-center gap-2">
				<div class="flex items-center gap-1">
					<select
						aria-label={t('library.sort.label')}
						bind:value={sort}
						class="h-9 rounded-md border border-input bg-background px-2 text-sm"
					>
						<option value="title">{t('library.sort.title')}</option>
						<option value="author">{t('library.sort.author')}</option>
						<option value="added">{t('library.sort.added')}</option>
						<option value="price">{t('library.sort.price')}</option>
					</select>
					<Button
						variant="outline"
						size="icon"
						aria-label={dir === 'asc' ? t('library.sort.asc') : t('library.sort.desc')}
						title={dir === 'asc' ? t('library.sort.asc') : t('library.sort.desc')}
						onclick={() => (dir = dir === 'asc' ? 'desc' : 'asc')}
					>
						<ArrowUpDown class="size-4" />
					</Button>
				</div>

				<div class="ml-auto flex items-center rounded-md border border-input p-0.5">
					<Button
						variant={view === 'grid' ? 'secondary' : 'ghost'}
						size="icon-sm"
						aria-label={t('library.view.grid')}
						aria-pressed={view === 'grid'}
						onclick={() => setView('grid')}
					>
						<LayoutGrid class="size-4" />
					</Button>
					<Button
						variant={view === 'list' ? 'secondary' : 'ghost'}
						size="icon-sm"
						aria-label={t('library.view.list')}
						aria-pressed={view === 'list'}
						onclick={() => setView('list')}
					>
						<List class="size-4" />
					</Button>
				</div>
			</div>

			<div class="flex flex-wrap items-center gap-2">
				<Button variant="outline" onclick={() => (filtersOpen = true)}>
					<SlidersHorizontal class="size-4" />
					{t('library.filters.button')}
					{#if filterCount > 0}
						<span
							class="flex size-5 items-center justify-center rounded-full bg-primary text-xs text-primary-foreground"
						>
							{filterCount}
						</span>
					{/if}
				</Button>

				<Button
					variant={selection ? 'secondary' : 'outline'}
					aria-pressed={!!selection}
					onclick={() => (selection = selection ? null : new Set())}
				>
					<ListChecks class="size-4" />
					{selection ? t('library.selectDone') : t('library.select')}
				</Button>

				<Button variant="outline" onclick={() => (aiOpen = true)}>
					<Sparkles class="size-4" />{t('assistant.button')}
				</Button>
			</div>

			{#if activeFilters.length}
				<ul class="flex flex-wrap gap-1.5" aria-label={t('library.filters.active')}>
					{#each activeFilters as f (f.key)}
						<li class="max-w-full">
							<button
								type="button"
								class="flex h-7 max-w-full items-center gap-1 rounded-full border border-border bg-secondary pr-1.5 pl-3 text-xs text-secondary-foreground hover:bg-accent"
								aria-label={t('library.filters.remove', { filter: f.text })}
								onclick={f.remove}
							>
								<span class="truncate">{f.text}</span>
								<X class="size-3.5 shrink-0 opacity-70" />
							</button>
						</li>
					{/each}
					{#if !applied}
						<li>
							<button
								type="button"
								class="flex h-7 items-center gap-1 rounded-full border border-dashed border-primary/60 px-3 text-xs font-medium text-primary hover:bg-accent"
								onclick={() => (nameDialog = { mode: 'create', name: '' })}
							>
								<FolderPlus class="size-3.5" />{t('library.collections.save')}
							</button>
						</li>
					{:else if appliedChanged}
						<li>
							<button
								type="button"
								class="flex h-7 items-center gap-1 rounded-full border border-dashed border-primary/60 px-3 text-xs font-medium text-primary hover:bg-accent"
								onclick={saveChanges}
							>
								<Save class="size-3.5" />{t('library.collections.saveTo', { name: applied.name })}
							</button>
						</li>
					{/if}
					{#if activeFilters.length > 1}
						<li>
							<button
								type="button"
								class="h-7 px-2 text-xs text-muted-foreground underline underline-offset-2"
								onclick={() => (filters = { ...NO_FILTERS })}
							>
								{t('library.filters.clear')}
							</button>
						</li>
					{/if}
				</ul>
			{/if}
		</div>

		{#if shown.length > 0}
			<ul
				class={view === 'grid'
					? 'grid grid-cols-3 gap-x-3 gap-y-5 sm:grid-cols-4 md:grid-cols-5'
					: 'flex flex-col gap-2'}
			>
				{#each shown as book (book.id)}
					<li class="min-w-0">
						<BookCard
							{book}
							{view}
							owners={showOwners
								? ownersOf(book)
										.map((id) => peopleById.get(id))
										.filter((p) => p !== undefined)
								: []}
							selected={selection ? selection.has(book.id) : null}
							ontoggle={() => toggleSelected(book.id)}
							onlongpress={() => {
								if (!selection) selection = new Set([book.id]);
							}}
						/>
					</li>
				{/each}
			</ul>
		{:else}
			<div class="flex flex-col items-center gap-3 py-16 text-center">
				<p class="font-display text-xl font-semibold">{t('library.noResults.title')}</p>
				<p class="text-sm text-muted-foreground">{t('library.noResults.body')}</p>
				<Button variant="outline" onclick={resetAll}>{t('library.noResults.clear')}</Button>
			</div>
		{/if}
	{:else}
		<div class="flex flex-col items-center gap-4 py-20 text-center">
			<span class="flex size-14 items-center justify-center rounded-full bg-muted">
				<BookOpen class="size-7 text-muted-foreground" />
			</span>
			<p class="font-display text-2xl font-semibold">{t('library.empty.title')}</p>
			<p class="max-w-xs text-sm text-muted-foreground">{t('library.empty.body')}</p>
			<div class="flex flex-wrap justify-center gap-2">
				<Button href="/scan"><ScanLine class="size-4" />{t('library.scan')}</Button>
				<Button variant="outline" onclick={addManually} disabled={adding}>
					<Plus class="size-4" />{t('library.addManually')}
				</Button>
			</div>
		</div>
	{/if}
</div>

{#if selection}
	<!-- Sits above the mobile bottom tab bar (~4rem + safe-area inset). -->
	<div
		class="fixed inset-x-3 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 pl-4 shadow-lg md:right-10 md:bottom-8 md:left-auto"
		role="toolbar"
		aria-label={t('library.selected', { count: selection.size })}
	>
		<span class="text-sm font-medium tabular-nums">
			{t('library.selected', { count: selection.size })}
		</span>
		<Button
			variant="ghost"
			size="sm"
			onclick={() => (selection = allShownSelected ? new Set() : new Set(shown.map((b) => b.id)))}
		>
			{allShownSelected ? t('library.selectNone') : t('library.selectAll', { count: shown.length })}
		</Button>
		<Button
			variant="ghost"
			size="sm"
			class="ml-auto text-destructive hover:text-destructive"
			disabled={selection.size === 0}
			aria-label={t('library.bulk.delete', { count: selection.size })}
			onclick={() => (deleteOpen = true)}
		>
			<Trash2 class="size-4" />
		</Button>
		<Button
			variant="outline"
			size="sm"
			disabled={selection.size === 0}
			aria-label={t('assistant.button')}
			onclick={() => (aiOpen = true)}
		>
			<Sparkles class="size-4" />
		</Button>
		<Button size="sm" disabled={selection.size === 0} onclick={() => (bulkOpen = true)}>
			{t('library.bulk.button', { count: selection.size })}
		</Button>
	</div>
{:else if loaded && bookList.length > 0}
	<!-- Sits above the mobile bottom tab bar (~4rem + safe-area inset). -->
	<div
		class="fixed right-5 bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-20 flex flex-col items-end gap-2 md:right-10 md:bottom-8"
	>
		<Button variant="secondary" class="shadow-md" onclick={addManually} disabled={adding}>
			<Plus class="size-4" />{t('library.addManually')}
		</Button>
		<Button size="lg" class="h-12 rounded-full px-5 shadow-lg" href="/scan">
			<ScanLine class="size-5" />{t('library.scan')}
		</Button>
	</div>
{/if}

<Sheet.Root bind:open={filtersOpen}>
	<Sheet.Content side="right">
		<Sheet.Header>
			<Sheet.Title>{t('library.filters.title')}</Sheet.Title>
			<Sheet.Description>{t('library.filters.description')}</Sheet.Description>
		</Sheet.Header>
		<LibraryFilters
			labels={labels.value}
			values={labelValues.value}
			{people}
			me={profile.value.me}
			{facets}
			bind:filters
		/>
	</Sheet.Content>
</Sheet.Root>

<AskAiSheet
	bind:open={aiOpen}
	books={selection?.size ? selectedBooks : bookList}
	selected={!!selection?.size}
	labels={labels.value}
	values={labelValues.value}
	{people}
/>

<BulkEditSheet
	bind:open={bulkOpen}
	books={selectedBooks}
	labels={labels.value}
	values={labelValues.value}
	tags={tags.value}
	{people}
	ondone={() => (selection = null)}
/>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t('library.bulk.deleteTitle', { count: selection?.size ?? 0 })}
			</AlertDialog.Title>
			<AlertDialog.Description>{t('library.bulk.deleteBody')}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('library.bulk.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={deleteSelected}>
				{t('library.bulk.delete', { count: selection?.size ?? 0 })}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<AlertDialog.Root bind:open={confirmDelete}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t('library.collections.deleteTitle', { name: deleting.name })}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t('library.collections.deleteBody')}
				{#if deleting.shared}
					{t('library.collections.deleteShared')}
				{/if}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('library.bulk.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				onclick={() => {
					confirmDelete = false;
					void removeCollection();
				}}
			>
				{t('library.collections.delete')}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<ShareCollectionDialog
	bind:open={shareOpen}
	collection={applied}
	books={bookList}
	unsaved={appliedChanged}
/>

<Dialog.Root
	open={nameDialog !== null}
	onOpenChange={(o) => {
		if (!o) nameDialog = null;
	}}
>
	<Dialog.Content class="sm:max-w-sm">
		{#if nameDialog}
			<form onsubmit={submitName} class="grid gap-4">
				<Dialog.Header>
					<Dialog.Title>
						{nameDialog.mode === 'create'
							? t('library.collections.saveTitle')
							: t('library.collections.renameTitle')}
					</Dialog.Title>
					{#if nameDialog.mode === 'create'}
						<Dialog.Description>{t('library.collections.saveHelp')}</Dialog.Description>
					{/if}
				</Dialog.Header>
				<Input
					bind:value={nameDialog.name}
					placeholder={t('library.collections.namePlaceholder')}
					aria-label={t('library.collections.name')}
					maxlength={60}
					autofocus
				/>
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (nameDialog = null)}>
						{t('book.cancel')}
					</Button>
					<Button type="submit" disabled={!nameDialog.name.trim()}>
						{t('library.collections.saveButton')}
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>
