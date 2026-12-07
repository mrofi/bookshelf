<script lang="ts">
	import type { Book } from '#lib/db/schema.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	/**
	 * 'dialog' (single mode): View existing / Add another copy.
	 * 'inline' (rapid mode): an overlay inside the camera frame, Skip / Add copy,
	 * so the camera keeps running underneath.
	 */
	let {
		variant,
		existing,
		retrying = false,
		onadd,
		onview,
		onskip
	}: {
		variant: 'dialog' | 'inline';
		existing: Book[];
		/** Its details were missing, so the lookup was restarted. */
		retrying?: boolean;
		onadd: () => void;
		onview?: () => void;
		onskip: () => void;
	} = $props();

	const first = $derived(existing[0]);
	const title = $derived(first?.title || t('library.untitled'));
	const message = $derived(
		existing.length > 1
			? t('scan.duplicate.many', { count: existing.length, title })
			: t('scan.duplicate.one', { title })
	);
</script>

{#if variant === 'dialog'}
	<Dialog.Root open onOpenChange={(o) => !o && onskip()}>
		<Dialog.Content class="sm:max-w-sm">
			<Dialog.Header>
				<Dialog.Title>{t('scan.duplicate.title')}</Dialog.Title>
				<Dialog.Description>{message}</Dialog.Description>
				{#if retrying}
					<p class="text-sm text-muted-foreground" role="status">{t('scan.duplicate.retrying')}</p>
				{/if}
			</Dialog.Header>
			{#if first}
				<BookCover book={first} size="thumb" class="mx-auto w-24" />
			{/if}
			<Dialog.Footer class="gap-2 sm:flex-col">
				<Button onclick={onview}>{t('scan.duplicate.view')}</Button>
				<Button variant="outline" onclick={onadd}>{t('scan.duplicate.addCopy')}</Button>
			</Dialog.Footer>
		</Dialog.Content>
	</Dialog.Root>
{:else}
	<div
		role="alertdialog"
		aria-label={t('scan.duplicate.title')}
		class="absolute inset-0 z-20 flex items-end justify-center bg-black/60 p-3 backdrop-blur-[2px]"
	>
		<div
			class="flex w-full max-w-md flex-col gap-3 rounded-xl bg-card p-4 text-card-foreground shadow-lg"
		>
			<div class="flex items-center gap-3">
				{#if first}
					<BookCover book={first} size="thumb" class="w-12 shrink-0" />
				{/if}
				<div class="min-w-0">
					<p class="text-sm font-semibold">{t('scan.duplicate.title')}</p>
					<p class="text-sm text-muted-foreground">{message}</p>
					{#if retrying}
						<p class="text-xs text-muted-foreground" role="status">
							{t('scan.duplicate.retrying')}
						</p>
					{/if}
				</div>
			</div>
			<div class="flex gap-2">
				<Button variant="outline" class="flex-1" onclick={onskip}>
					{t('scan.duplicate.skip')}
				</Button>
				<Button class="flex-1" onclick={onadd}>{t('scan.duplicate.addCopy')}</Button>
			</div>
		</div>
	</div>
{/if}
