<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ZapIcon from '@lucide/svelte/icons/zap';
	import ZapOffIcon from '@lucide/svelte/icons/zap-off';
	import CameraOffIcon from '@lucide/svelte/icons/camera-off';
	import BookImageIcon from '@lucide/svelte/icons/book-image';
	import PlusIcon from '@lucide/svelte/icons/plus';
	import type { Book } from '#lib/db/schema.js';
	import { createBook as createBookRaw, findByIsbn13 } from '#lib/db/books.js';
	import { requestPersist } from '#lib/storage.js';
	import { getSetting, setSetting } from '#lib/db/settings.js';
	import { enqueueLookup, retryLookup } from '#lib/lookup/queue.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import { parseIsbn } from '#lib/isbn.js';
	import { createScanFlow, type ScanResult } from '#lib/scanner/flow.js';
	import { clearScanSession, loadScanSession, saveScanSession } from '#lib/scanner/session.js';
	import { CameraUnavailableError, startScanner, type ScannerHandle } from '#lib/scanner/camera.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import DuplicatePrompt from '#lib/components/DuplicatePrompt.svelte';
	import ScanSessionSheet from '#lib/components/ScanSessionSheet.svelte';

	type Mode = 'single' | 'rapid';
	type CameraState = 'starting' | 'active' | 'unavailable';
	type Unavailable = 'denied' | 'insecure' | 'failed';

	async function createBook(partial?: Partial<Book>): Promise<Book> {
		const book = await createBookRaw(partial);
		requestPersist().catch(() => {});
		return book;
	}

	const flow = createScanFlow({
		now: () => Date.now(),
		findByIsbn13,
		createBook,
		enqueueLookup,
		retryLookup
	});

	let video = $state<HTMLVideoElement>();
	let mode = $state<Mode>('single');
	let camera = $state<CameraState>('starting');
	let unavailable = $state<Unavailable>('denied');
	let torchAvailable = $state(false);
	let torchOn = $state(false);
	let prompt = $state.raw<{ isbn13: string; existing: Book[]; retrying: boolean } | null>(null);
	// Restored from sessionStorage so the list survives opening a book and coming back.
	const restoredIds = loadScanSession();
	let createdIds = $state<string[]>(restoredIds);
	let manual = $state('');
	let manualError = $state(false);

	let handle: ScannerHandle | null = null;
	let alive = true; // false after destroy
	let startToken = 0; // invalidates a start() that is still awaiting the camera
	let processing = false; // one camera detection at a time
	let skipped: { raw: string; until: number } | null = null;
	const announcedTitles = new Set<string>();
	// Restored books that already had a title must not be announced again.
	const quietIds = new Set<string>(restoredIds);

	// ---- scan handling (shared by camera and manual input) ----

	async function process(
		raw: string,
		source: 'camera' | 'manual' | 'overlay',
		allowDuplicate = false
	) {
		if (mode === 'single') {
			// One book at a time is usually a check (in a shop, say): show it, add nothing yet.
			const parsed = parseIsbn(raw);
			if (!parsed) {
				if (source === 'manual') manualError = true;
				return;
			}
			stop();
			await goto(`/scan/cover?isbn=${parsed.isbn13}`);
			return;
		}
		let result: ScanResult;
		try {
			result = await flow.handle(raw, { allowDuplicate });
		} catch (e) {
			console.error('scan failed', e);
			toast.error(t('scan.addFailed'));
			return;
		}
		switch (result.kind) {
			case 'invalid':
				// Cameras misread constantly, so only typed input gets an error.
				if (source === 'manual') manualError = true;
				return;
			case 'ignored':
				return;
			case 'duplicate':
				prompt = { isbn13: result.isbn13, existing: result.existing, retrying: result.retrying };
				return;
			case 'created':
				onCreated(result.book, source);
		}
	}

	function onCreated(book: Book, source: 'camera' | 'manual' | 'overlay') {
		if (mode === 'single') {
			void goto(`/book/${book.id}?fromScan=1`);
			return;
		}
		createdIds = [...createdIds, book.id];
		saveScanSession(createdIds);
		navigator.vibrate?.(60);
		toast.success(t('scan.added', { isbn: book.isbn13 ?? '' }), { id: book.id });
		if (source === 'manual') manual = '';
	}

	function onCode(raw: string) {
		// While a duplicate prompt is open (or a previous detection is still
		// being handled) further detections are dropped.
		if (prompt || processing) return;
		if (skipped && skipped.raw === raw && Date.now() < skipped.until) {
			skipped.until = Date.now() + 3000; // sliding: still in frame, keep suppressing
			return;
		}
		processing = true;
		process(raw, 'camera').finally(() => (processing = false));
	}

	function submitManual(e: SubmitEvent) {
		e.preventDefault();
		manualError = false;
		if (!manual.trim()) return;
		void process(manual, 'manual');
	}

	function choose(action: 'view' | 'add' | 'skip') {
		const p = prompt;
		if (!p) return;
		prompt = null;
		if (action === 'view') {
			void goto(`/book/${p.existing[0]!.id}`);
		} else if (action === 'add') {
			void process(p.isbn13, 'overlay', true);
		} else {
			// The code is probably still in frame; don't re-prompt for it right away.
			skipped = { raw: p.isbn13, until: Date.now() + 3000 };
		}
	}

	// Announce the title (replacing the ISBN toast) once the lookup has filled it in.
	function announceTitles(books: Book[]) {
		if (mode !== 'rapid') return;
		for (const b of books) {
			if (!b.title) {
				quietIds.delete(b.id); // its title will arrive while we watch: announce it then
			} else if (!announcedTitles.has(b.id)) {
				announcedTitles.add(b.id);
				if (!quietIds.has(b.id)) {
					toast.success(t('scan.addedTitle', { title: b.title }), { id: b.id });
				}
			}
		}
	}

	function clearSession() {
		createdIds = [];
		quietIds.clear();
		clearScanSession();
	}

	// ---- camera lifecycle ----

	async function start() {
		if (!video || !alive || handle) return;
		const token = ++startToken;
		camera = 'starting';
		try {
			const h = await startScanner(video, onCode);
			if (token !== startToken || !alive) {
				h.stop(); // destroyed or hidden while the camera was opening
				return;
			}
			handle = h;
			torchAvailable = !!h.torch;
			torchOn = false;
			camera = 'active';
		} catch (e) {
			if (token !== startToken) return;
			if (e instanceof CameraUnavailableError) {
				unavailable = e.reason;
			} else {
				console.error('scanner failed to start', e);
				unavailable = 'failed';
			}
			camera = 'unavailable';
		}
	}

	function stop() {
		startToken++; // cancels a start() in flight
		handle?.stop();
		handle = null;
		torchAvailable = false;
		torchOn = false;
	}

	async function toggleTorch() {
		const next = !torchOn;
		try {
			await handle?.torch?.(next);
			torchOn = next;
		} catch {
			torchAvailable = false; // the track refused; hide the button
		}
	}

	async function setMode(m: Mode) {
		mode = m;
		await setSetting('scanMode', m);
	}

	function onVisibility() {
		if (document.visibilityState === 'hidden') stop();
		else if (camera !== 'unavailable') void start();
	}

	onMount(() => {
		void getSetting<Mode>('scanMode', 'single').then((m) => (mode = m));
		void start();
		document.addEventListener('visibilitychange', onVisibility);
		return () => {
			alive = false;
			document.removeEventListener('visibilitychange', onVisibility);
			stop();
		};
	});
</script>

<svelte:head><title>{t('scan.title')} | Bookshelf</title></svelte:head>

<div class="mx-auto flex max-w-md flex-col gap-4">
	<div class="flex items-center justify-between gap-2">
		<h1 class="font-display text-2xl font-semibold">{t('scan.title')}</h1>
		<div class="flex gap-1" role="group" aria-label={t('scan.mode.label')}>
			{#each ['single', 'rapid'] as const as m (m)}
				<Button
					size="sm"
					variant={mode === m ? 'default' : 'outline'}
					aria-pressed={mode === m}
					onclick={() => setMode(m)}
				>
					{t(`scan.mode.${m}`)}
				</Button>
			{/each}
		</div>
	</div>

	<p class="-mt-2 text-sm text-muted-foreground" aria-live="polite">
		{mode === 'rapid' ? t('scan.mode.rapidHelp') : t('scan.mode.singleHelp')}
	</p>

	<!-- The video element always exists so a retry can reuse it. -->
	<div
		class="relative aspect-[3/4] w-full overflow-hidden rounded-xl bg-black"
		class:hidden={camera === 'unavailable'}
	>
		<video bind:this={video} class="size-full object-cover" playsinline muted></video>

		{#if camera === 'starting'}
			<p class="absolute inset-0 flex items-center justify-center text-sm text-white/80">
				{t('scan.startingCamera')}
			</p>
		{/if}

		<!-- Viewfinder frame -->
		<div class="pointer-events-none absolute inset-0 flex items-center justify-center">
			<div
				class="h-1/3 w-5/6 rounded-lg border-2 border-white/80 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]"
			></div>
		</div>

		{#if mode === 'rapid'}
			<span
				class="absolute top-3 left-3 z-10 inline-flex items-center gap-1.5 rounded-full bg-primary px-3 py-1 text-xs font-semibold text-primary-foreground shadow-md"
			>
				<PlusIcon class="size-3.5" />{t('scan.mode.rapidBadge')}
			</span>
		{/if}

		{#if torchAvailable}
			<Button
				size="icon"
				variant="secondary"
				class="absolute top-3 right-3 z-10"
				aria-pressed={torchOn}
				aria-label={torchOn ? t('scan.torchOff') : t('scan.torchOn')}
				onclick={toggleTorch}
			>
				{#if torchOn}<ZapOffIcon />{:else}<ZapIcon />{/if}
			</Button>
		{/if}

		{#if prompt && mode === 'rapid'}
			<DuplicatePrompt
				variant="inline"
				existing={prompt.existing}
				retrying={prompt.retrying}
				onadd={() => choose('add')}
				onskip={() => choose('skip')}
			/>
		{/if}
	</div>

	{#if camera === 'unavailable'}
		<div
			class="flex flex-col items-center gap-2 rounded-xl border border-border bg-card p-5 text-center"
		>
			<CameraOffIcon class="size-8 text-muted-foreground" />
			<p class="font-semibold">{t('scan.cameraUnavailable.title')}</p>
			<p class="text-sm text-muted-foreground">{t(`scan.cameraUnavailable.${unavailable}`)}</p>
			{#if unavailable !== 'insecure'}
				<Button variant="outline" size="sm" onclick={start}>
					{t('scan.cameraUnavailable.retry')}
				</Button>
			{/if}
		</div>
	{:else}
		<p class="text-center text-sm text-muted-foreground">
			{mode === 'rapid' ? t('scan.hintRapid') : t('scan.hint')}
		</p>
	{/if}

	<Button variant="outline" href="/scan/cover">
		<BookImageIcon class="size-4" />{t('identify.button')}
	</Button>

	<form class="flex flex-col gap-2" onsubmit={submitManual}>
		<label for="manual-isbn" class="text-sm font-medium">{t('scan.manual.label')}</label>
		<div class="flex gap-2">
			<Input
				id="manual-isbn"
				inputmode="numeric"
				autocomplete="off"
				placeholder={t('scan.manual.placeholder')}
				bind:value={manual}
				aria-invalid={manualError}
				aria-describedby={manualError ? 'manual-isbn-error' : undefined}
				oninput={() => (manualError = false)}
			/>
			<Button type="submit">
				{mode === 'single' ? t('scan.manual.check') : t('scan.manual.add')}
			</Button>
		</div>
		{#if manualError}
			<p id="manual-isbn-error" class="text-sm text-destructive" role="alert">
				{t('scan.manual.invalid')}
			</p>
		{/if}
	</form>

	{#if mode === 'rapid'}
		<div class="flex justify-end gap-2">
			{#if createdIds.length > 0}
				<Button variant="ghost" size="sm" onclick={clearSession}>{t('scan.session.clear')}</Button>
			{/if}
			<ScanSessionSheet ids={createdIds} onbooks={announceTitles} />
		</div>
	{/if}
</div>

{#if prompt && mode === 'single'}
	<DuplicatePrompt
		variant="dialog"
		existing={prompt.existing}
		retrying={prompt.retrying}
		onadd={() => choose('add')}
		onview={() => choose('view')}
		onskip={() => choose('skip')}
	/>
{/if}
