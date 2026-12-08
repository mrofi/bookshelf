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
		return t('share.failed');
	}

	/** Covers uploaded so far, while publishing. */
	let progress = $state<{ done: number; total: number } | null>(null);

	async function publish() {
		if (!collection || busy) return;
		busy = 'publish';
		try {
			const wasShared = !!collection.share;
			await publishCollection(collection, books, i18n.locale, (done, total) => {
				progress = total > 0 ? { done, total } : null;
			});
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

<Dialog.Root bind:open>
	<Dialog.Content class="sm:max-w-md">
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
				<Dialog.Footer>
					<Button disabled={!!busy || count === 0} onclick={publish}>
						<LinkIcon />{busy === 'publish' ? t('share.creating') : t('share.create')}
					</Button>
				</Dialog.Footer>
			{/if}
		{/if}
	</Dialog.Content>
</Dialog.Root>
