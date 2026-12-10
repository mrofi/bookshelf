<script lang="ts">
	import { toast } from 'svelte-sonner';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import ClipboardPaste from '@lucide/svelte/icons/clipboard-paste';
	import LoaderCircle from '@lucide/svelte/icons/loader-circle';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Skeleton } from '#lib/components/ui/skeleton/index.js';
	import type { Book } from '#lib/db/schema.js';
	import { setCover } from '#lib/db/photos.js';
	import { downloadImage } from '#lib/clipboard-image.js';
	import {
		findCoverCandidates,
		imageSearchUrl,
		type CoverCandidate
	} from '#lib/lookup/cover-search.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		book,
		open = $bindable(false),
		onpaste
	}: {
		book: Book;
		open?: boolean;
		/** Pastes the copied image as the cover; true once it's saved. */
		onpaste?: () => Promise<boolean>;
	} = $props();
	let pasting = $state(false);
	async function paste() {
		if (!onpaste || pasting) return;
		pasting = true;
		try {
			if (await onpaste()) open = false;
		} finally {
			pasting = false;
		}
	}

	let candidates = $state<CoverCandidate[] | null>(null);
	/** URLs that failed to load or are "no image" stand-ins. */
	let hidden = $state<Record<string, true>>({});
	let loaded = $state<Record<string, true>>({});
	let saving = $state<string | null>(null);

	// Search each time the dialog opens, so edits to the title are picked up.
	$effect(() => {
		if (!open) return;
		let cancelled = false;
		candidates = null;
		hidden = {};
		loaded = {};
		findCoverCandidates($state.snapshot(book)).then((c) => {
			if (!cancelled) candidates = c;
		});
		return () => {
			cancelled = true;
		};
	});

	const visible = $derived(candidates?.filter((c) => !hidden[c.url]) ?? []);
	const allSettled = $derived(
		candidates !== null && candidates.every((c) => hidden[c.url] || loaded[c.url])
	);

	function onLoad(url: string, img: HTMLImageElement) {
		// Amazon answers a miss with a 1x1 GIF; real covers are far bigger.
		if (img.naturalWidth < 40 || img.naturalHeight < 40) hidden[url] = true;
		else loaded[url] = true;
	}

	async function pick(url: string) {
		if (saving) return;
		saving = url;
		try {
			const blob = await downloadImage(url);
			if (!blob) return void toast.error(t('book.coverDownloadFailed'));
			await setCover(book.id, blob);
			toast.success(t('book.coverSaved'));
			open = false;
		} catch (e) {
			console.error(e);
			toast.error(t('book.coverSaveFailed'));
		} finally {
			saving = null;
		}
	}
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-xl">
		<Dialog.Header>
			<Dialog.Title>{t('book.coverSearch.title')}</Dialog.Title>
			<Dialog.Description>{t('book.coverSearch.body')}</Dialog.Description>
		</Dialog.Header>

		<div class="grid max-h-[55vh] grid-cols-3 gap-3 overflow-y-auto sm:grid-cols-4">
			{#if candidates === null}
				{#each [0, 1, 2, 3] as i (i)}<Skeleton class="aspect-[2/3] w-full" />{/each}
			{:else}
				{#each visible as c (c.url)}
					<button
						type="button"
						class="relative overflow-hidden rounded-md border bg-muted outline-none hover:ring-2 hover:ring-primary focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-60 {loaded[
							c.url
						]
							? ''
							: 'aspect-[2/3] animate-pulse'}"
						disabled={saving !== null}
						aria-label={t('book.coverSearch.use')}
						onclick={() => pick(c.url)}
					>
						<img
							src={c.url}
							crossorigin="anonymous"
							alt=""
							loading="lazy"
							referrerpolicy="no-referrer"
							class="block w-full {loaded[c.url] ? '' : 'invisible absolute'}"
							onload={(e) => onLoad(c.url, e.currentTarget as HTMLImageElement)}
							onerror={() => (hidden[c.url] = true)}
						/>
						{#if saving === c.url}
							<span class="absolute inset-0 grid place-items-center bg-background/60">
								<LoaderCircle class="size-6 animate-spin" />
							</span>
						{/if}
					</button>
				{/each}
			{/if}
		</div>
		{#if allSettled && visible.length === 0}
			<p class="text-sm text-muted-foreground">{t('book.coverSearch.none')}</p>
		{/if}

		<div class="flex flex-col gap-2 border-t pt-3">
			<p class="text-sm text-muted-foreground">{t('book.coverSearch.web')}</p>
			<Button
				variant="outline"
				href={imageSearchUrl(book)}
				target="_blank"
				rel="noopener noreferrer"
			>
				<ExternalLink />{t('book.coverSearch.webButton')}
			</Button>
			{#if onpaste}
				<Button class="mt-2" onclick={paste} disabled={pasting}>
					{#if pasting}<LoaderCircle class="animate-spin" />{:else}<ClipboardPaste />{/if}
					{t('book.pasteCover')}
				</Button>
			{/if}
		</div>
	</Dialog.Content>
</Dialog.Root>
