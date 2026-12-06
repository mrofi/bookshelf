<script lang="ts">
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import ChevronLeft from '@lucide/svelte/icons/chevron-left';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import X from '@lucide/svelte/icons/x';
	import { db, type Photo } from '#lib/db/schema.js';
	import { live } from '#lib/db/live.svelte.js';
	import { useObjectUrl } from '#lib/images.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let { photoIds, onremove }: { photoIds: string[]; onremove?: (id: string) => void } = $props();

	const key = $derived(photoIds.join(','));
	const photos = live<Photo[]>(
		async () => {
			const rows = await db.photos.bulkGet(photoIds);
			return rows.filter((p): p is Photo => !!p && p.deletedAt === null);
		},
		[],
		() => key
	);

	let urls = $state<Record<string, { thumb: string; full: string }>>({});
	$effect(() => {
		const handles: { revoke: () => void }[] = [];
		const next: Record<string, { thumb: string; full: string }> = {};
		for (const p of photos.value) {
			const th = useObjectUrl(p.thumbBlob);
			const fu = useObjectUrl(p.blob);
			handles.push(th, fu);
			next[p.id] = { thumb: th.url, full: fu.url };
		}
		urls = next;
		return () => {
			handles.forEach((h) => h.revoke());
			urls = {};
		};
	});

	let index = $state<number | null>(null);
	const list = $derived(photos.value.filter((p) => urls[p.id]));
	const current = $derived(index === null ? null : (list[index] ?? null));

	function step(d: number) {
		if (index === null || !list.length) return;
		index = (index + d + list.length) % list.length;
	}
</script>

{#if list.length}
	<ul class="grid grid-cols-3 gap-2 sm:grid-cols-4">
		{#each list as p, i (p.id)}
			<li class="relative">
				<button
					type="button"
					class="block aspect-square w-full overflow-hidden rounded-md bg-muted"
					aria-label={t('book.photoOpen', { n: i + 1 })}
					onclick={() => (index = i)}
				>
					<img src={urls[p.id].thumb} alt="" class="size-full object-cover" />
				</button>
				{#if onremove}
					<Button
						type="button"
						size="icon-sm"
						variant="secondary"
						class="absolute top-1 right-1 size-6 rounded-full"
						aria-label={t('book.photoRemove')}
						onclick={() => onremove(p.id)}
					>
						<X class="size-3.5" />
					</Button>
				{/if}
			</li>
		{/each}
	</ul>
{/if}

<Dialog.Root open={current !== null} onOpenChange={(o) => !o && (index = null)}>
	<Dialog.Content class="max-w-[95vw] gap-2 p-2 sm:max-w-3xl">
		<Dialog.Header class="sr-only">
			<Dialog.Title>{t('book.photos')}</Dialog.Title>
			<Dialog.Description>
				{index === null ? '' : `${index + 1} / ${list.length}`}
			</Dialog.Description>
		</Dialog.Header>
		{#if current}
			<div class="relative flex items-center justify-center">
				<img
					src={urls[current.id].full}
					alt=""
					class="max-h-[80vh] w-full rounded-md object-contain"
				/>
				{#if list.length > 1}
					<Button
						type="button"
						variant="secondary"
						size="icon"
						class="absolute left-1 rounded-full"
						aria-label={t('book.photoPrev')}
						onclick={() => step(-1)}
					>
						<ChevronLeft />
					</Button>
					<Button
						type="button"
						variant="secondary"
						size="icon"
						class="absolute right-1 rounded-full"
						aria-label={t('book.photoNext')}
						onclick={() => step(1)}
					>
						<ChevronRight />
					</Button>
				{/if}
			</div>
		{/if}
	</Dialog.Content>
</Dialog.Root>
