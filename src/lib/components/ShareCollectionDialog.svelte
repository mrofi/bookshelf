<script lang="ts">
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import type { Book } from '#lib/db/schema.js';
	import type { Collection } from '#lib/collections.js';
	import {
		collectionBooks,
		nextLimitReset,
		publishCollection,
		ShareFailed,
		unpublishCollection
	} from '#lib/share.js';
	import { formatDate, i18n, t } from '#lib/i18n/index.svelte.js';
	import { toast } from 'svelte-sonner';
	import Copy from '@lucide/svelte/icons/copy';
	import Share2 from '@lucide/svelte/icons/share-2';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import LinkIcon from '@lucide/svelte/icons/link';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { listLabels } from '#lib/db/labels.js';
	import type { Label } from '#lib/db/schema.js';
	import { setShareOptions, type ShareOptions } from '#lib/collections.js';
	import { shareOptions, optionsKey } from '#lib/share.js';
	import type { ShareField } from '#lib/share-page.js';
	import { swatch, THEME_IDS, type ThemeChoice } from '#lib/theme.js';
	import { mode } from 'mode-watcher';
	import { cn } from '#lib/utils.js';
	import Check from '@lucide/svelte/icons/check';
	import Palette from '@lucide/svelte/icons/palette';

	let {
		open = $bindable(false),
		collection,
		books,
		/** The open collection's filters were changed and not saved. */
		unsaved = false
	}: { open?: boolean; collection: Collection | null; books: Book[]; unsaved?: boolean } = $props();

	let busy = $state<'publish' | 'stop' | null>(null);
	let confirmStop = $state(false);
	$effect(() => {
		if (!open) confirmStop = false;
	});

	const share = $derived(collection?.share ?? null);
	const count = $derived(collection ? collectionBooks(collection, books).length : 0);
	const labels = live<Label[]>(listLabels, []);
	/** Edited here and saved as you tick, so quick taps never undo each other. */
	let options = $state<ShareOptions | null>(null);
	let optionsFor = '';
	$effect(() => {
		const c = collection;
		if (!c) return;
		// Fresh from the collection when the dialog opens or switches collection.
		if (!open || optionsFor === c.id) return;
		optionsFor = c.id;
		options = shareOptions(c);
	});
	$effect(() => {
		if (!open) optionsFor = '';
	});
	/** The page was published with other choices: Update page applies these. */
	const optionsChanged = $derived(
		!!share && !!options && (share.options ?? '') !== optionsKey(options)
	);

	/** Catalogue details first, then what is about your own copy. */
	const CATALOGUE: ShareField[] = [
		'cover',
		'authors',
		'subtitle',
		'description',
		'publisher',
		'year',
		'pages',
		'isbn',
		'language'
	];
	const PERSONAL: ShareField[] = ['reading', 'tags', 'price', 'purchaseDate', 'note'];

	function saveOptions(next: ShareOptions) {
		if (!collection) return;
		// 'labels' is on exactly when some label is chosen.
		const fields: ShareField[] = next.fields.filter((f) => f !== 'labels');
		if (next.labelIds.length) fields.push('labels');
		options = { fields, labelIds: next.labelIds, ...(next.theme ? { theme: next.theme } : {}) };
		void setShareOptions(collection.id, $state.snapshot(options));
	}
	function toggleField(f: ShareField, on: boolean) {
		if (!options) return;
		const fields = options.fields.filter((x) => x !== f);
		saveOptions({ ...options, fields: on ? [...fields, f] : fields });
	}
	function toggleLabel(id: string, on: boolean) {
		if (!options) return;
		const ids = options.labelIds.filter((x) => x !== id);
		saveOptions({ ...options, labelIds: on ? [...ids, id] : ids });
	}

	const pageTheme = $derived<ThemeChoice>(options?.theme ?? { id: 'bookshelf' });
	let customColor = $state('#2563eb');
	let colorInput = $state<HTMLInputElement | null>(null);
	function choiceFor(id: (typeof THEME_IDS)[number]): ThemeChoice {
		if (id !== 'custom') return { id } as ThemeChoice;
		return { id, color: pageTheme.id === 'custom' ? pageTheme.color : customColor };
	}
	function setPageTheme(c: ThemeChoice) {
		if (!options) return;
		saveOptions({ ...options, theme: c });
	}

	const canShare = typeof navigator !== 'undefined' && 'share' in navigator;

	function failure(e: unknown): string {
		const code = e instanceof ShareFailed ? e.code : '';
		if (code === 'offline') return t('share.offline');
		if (code === 'daily-limit')
			return t('share.dailyLimit', {
				time: nextLimitReset().toLocaleTimeString(i18n.locale, {
					hour: '2-digit',
					minute: '2-digit'
				})
			});
		if (code === 'slow-down' || code === 'busy') return t('share.slowDown');
		if (code === 'challenge-failed' || code === 'challenge-required') return t('share.challenge');
		return t('share.failed');
	}

	/** Covers uploaded so far, while publishing. */
	let progress = $state<{ done: number; total: number } | null>(null);

	async function publish() {
		if (!collection || busy) return;
		busy = 'publish';
		try {
			const wasShared = !!collection.share;
			await publishCollection(
				options ? { ...collection, shareFields: $state.snapshot(options) } : collection,
				books,
				i18n.locale,
				(done, total) => {
					progress = total > 0 ? { done, total } : null;
				}
			);
			toast.success(wasShared ? t('share.updated') : t('share.created'));
		} catch (e) {
			toast.error(failure(e), { duration: 10_000 });
		} finally {
			busy = null;
			progress = null;
		}
	}

	async function stop() {
		if (!collection || busy) return;
		busy = 'stop';
		try {
			await unpublishCollection(collection);
			toast.success(t('share.stopped'));
			confirmStop = false;
		} catch (e) {
			toast.error(failure(e));
		} finally {
			busy = null;
		}
	}

	async function copy() {
		if (!share) return;
		try {
			await navigator.clipboard.writeText(share.url);
			toast.success(t('share.copied'));
		} catch {
			toast.error(t('share.copyFailed'));
		}
	}

	async function sendLink() {
		if (!share || !collection) return;
		try {
			await navigator.share({ title: collection.name, url: share.url });
		} catch {
			// dismissed
		}
	}
</script>

{#snippet fieldsChoice()}
	{#if options}
		<details class="group rounded-md border px-3 py-2" open={!share}>
			<summary class="cursor-pointer text-sm font-medium select-none">
				{t('share.fields.title')}
			</summary>
			<div class="mt-2 flex flex-col gap-3 text-sm">
				<p class="text-xs text-muted-foreground">{t('share.fields.always')}</p>
				{@render group(t('share.fields.catalogue'), CATALOGUE)}
				{@render group(t('share.fields.personal'), PERSONAL)}
				{#if labels.value.length}
					<fieldset class="flex flex-col gap-1.5">
						<legend class="mb-1 text-xs font-semibold text-muted-foreground">
							{t('share.fields.labels')}
						</legend>
						<div class="grid grid-cols-2 gap-x-3 gap-y-1.5">
							{#each labels.value as l (l.id)}
								<label class="flex items-center gap-2">
									<Checkbox
										checked={options.labelIds.includes(l.id)}
										onCheckedChange={(v) => toggleLabel(l.id, v === true)}
									/>
									<span class="min-w-0 truncate">{l.name}</span>
								</label>
							{/each}
						</div>
					</fieldset>
				{/if}
			</div>
		</details>
	{/if}
{/snippet}

{#snippet themeChoice()}
	{#if options}
		<fieldset class="flex flex-col gap-1.5">
			<legend class="mb-1 text-sm font-medium">{t('share.pageColors')}</legend>
			<div class="flex flex-wrap gap-2">
				{#each THEME_IDS as id (id)}
					{@const c = choiceFor(id)}
					{@const sw = swatch(c, mode.current === 'dark' ? 'dark' : 'light')}
					{@const on = pageTheme.id === id}
					<button
						type="button"
						aria-pressed={on}
						title={t(`settings.themeNames.${id}`)}
						aria-label={t(`settings.themeNames.${id}`)}
						class={cn(
							'flex size-9 items-center justify-center rounded-full ring-1 ring-border',
							on && 'ring-2 ring-primary ring-offset-2 ring-offset-background'
						)}
						style:background={`linear-gradient(135deg, ${sw.background} 50%, ${sw.primary} 50%)`}
						onclick={() => {
							if (id === 'custom') colorInput?.click();
							setPageTheme(c);
						}}
					>
						{#if on}
							<span
								class="flex size-5 items-center justify-center rounded-full bg-background/80 text-foreground"
							>
								<Check class="size-3.5" strokeWidth={3} />
							</span>
						{:else if id === 'custom'}
							<Palette class="size-4 text-foreground/70" />
						{/if}
					</button>
				{/each}
			</div>
			<input
				bind:this={colorInput}
				type="color"
				class="sr-only"
				tabindex="-1"
				aria-label={t('settings.customColor')}
				value={pageTheme.id === 'custom' ? pageTheme.color : customColor}
				onchange={(e) => {
					customColor = e.currentTarget.value;
					setPageTheme({ id: 'custom', color: customColor });
				}}
			/>
			<p class="text-xs text-muted-foreground">
				{t('share.pageColorsHint', { name: t(`settings.themeNames.${pageTheme.id}`) })}
			</p>
		</fieldset>
	{/if}
{/snippet}

{#snippet group(title: string, fields: ShareField[])}
	<fieldset class="flex flex-col gap-1.5">
		<legend class="mb-1 text-xs font-semibold text-muted-foreground">{title}</legend>
		<div class="grid grid-cols-2 gap-x-3 gap-y-1.5">
			{#each fields as f (f)}
				<label class="flex items-center gap-2">
					<Checkbox
						checked={options!.fields.includes(f)}
						onCheckedChange={(v) => toggleField(f, v === true)}
					/>
					<span>{t(`share.fields.${f}`)}</span>
				</label>
			{/each}
		</div>
	</fieldset>
{/snippet}

<Dialog.Root bind:open>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto sm:max-w-md">
		{#if collection}
			<Dialog.Header>
				<Dialog.Title>{t('share.title', { name: collection.name })}</Dialog.Title>
				<Dialog.Description>
					{share ? t('share.sharedBody') : t('share.body', { count })}
				</Dialog.Description>
			</Dialog.Header>

			{#if share}
				<div class="flex flex-col gap-3">
					<div class="flex gap-2">
						<Input
							readonly
							value={share.url}
							aria-label={t('share.link')}
							class="font-mono text-xs"
							onfocus={(e) => e.currentTarget.select()}
						/>
						<Button variant="outline" size="icon" aria-label={t('share.copy')} onclick={copy}>
							<Copy />
						</Button>
					</div>
					<div class="flex flex-wrap gap-2">
						{#if canShare}
							<Button onclick={sendLink}><Share2 />{t('share.send')}</Button>
						{/if}
						<Button variant="outline" href={share.url} target="_blank" rel="noopener">
							<ExternalLink />{t('share.open')}
						</Button>
					</div>
					<p class="text-xs text-muted-foreground">
						{t('share.status', { count: share.count, date: formatDate(share.updatedAt) })}
						{#if share.count !== count}
							<span class="font-medium text-foreground">
								{t('share.stale', { count })}
							</span>
						{/if}
					</p>
					{#if progress}
						<p class="text-xs text-muted-foreground" role="status">
							{t('share.uploading', { done: progress.done, total: progress.total })}
						</p>
					{:else if share.pending}
						<p class="text-xs font-medium">{t('share.pending', { count: share.pending })}</p>
					{/if}
					{#if unsaved}
						<p class="text-xs text-muted-foreground">{t('share.unsaved')}</p>
					{/if}
					{@render fieldsChoice()}
					{@render themeChoice()}
					{#if optionsChanged}
						<p class="text-xs font-medium">{t('share.fields.changed')}</p>
					{/if}
				</div>
				<Dialog.Footer class="gap-2 sm:justify-between">
					{#if confirmStop}
						<p class="text-sm">{t('share.stopConfirm')}</p>
						<div class="flex gap-2">
							<Button variant="outline" onclick={() => (confirmStop = false)}>
								{t('book.cancel')}
							</Button>
							<Button variant="destructive" disabled={!!busy} onclick={stop}>
								{busy === 'stop' ? t('share.stopping') : t('share.stop')}
							</Button>
						</div>
					{:else}
						<Button
							variant="ghost"
							class="text-destructive"
							disabled={!!busy}
							onclick={() => (confirmStop = true)}
						>
							{t('share.stop')}
						</Button>
						<Button variant="outline" disabled={!!busy} onclick={publish}>
							<RefreshCw class={busy === 'publish' ? 'animate-spin' : ''} />
							{busy === 'publish'
								? t('share.updating')
								: share.pending
									? t('share.finish')
									: t('share.update')}
						</Button>
					{/if}
				</Dialog.Footer>
			{:else}
				{#if unsaved}
					<p class="text-xs text-muted-foreground">{t('share.unsaved')}</p>
				{/if}
				{@render fieldsChoice()}
				{@render themeChoice()}
				<p class="text-xs text-muted-foreground">
					{t('share.agree')}
					<a
						href="/terms"
						target="_blank"
						rel="noopener"
						class="font-medium text-primary underline underline-offset-2"
					>
						{t('share.terms')}
					</a>.
				</p>
				<Dialog.Footer>
					<Button disabled={!!busy || count === 0} onclick={publish}>
						<LinkIcon />{busy === 'publish' ? t('share.creating') : t('share.create')}
					</Button>
				</Dialog.Footer>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
