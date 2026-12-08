<script lang="ts">
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { db, type Book } from '#lib/db/schema.js';
	import { useObjectUrl } from '#lib/images.js';
	import { t } from '#lib/i18n/index.svelte.js';

	/** The book's cover at full size, in a pop-up. Same image the cover shows: saved, then online. */
	let { book, open = $bindable(false) }: { book: Book; open: boolean } = $props();

	let src = $state<string | null>(null);

	$effect(() => {
		if (!open) return;
		const ids = [book.coverBlobId, book.photoIds[0]].filter((x): x is string => !!x);
		const remote = book.coverUrl;
		let revoke: (() => void) | null = null;
		let cancelled = false;
		src = null;
		(async () => {
			for (const id of ids) {
				const p = await db.photos.get(id).catch(() => undefined);
				if (p && p.deletedAt === null) return p.blob;
			}
			return null;
		})().then((blob) => {
			if (cancelled) return;
			if (blob) {
				const h = useObjectUrl(blob);
				revoke = h.revoke;
				src = h.url;
			} else src = remote || null;
		});
		return () => {
			cancelled = true;
			revoke?.();
		};
	});
</script>

<Dialog.Root bind:open>
	<Dialog.Content class="max-w-[95vw] gap-2 p-2 sm:max-w-2xl">
		<Dialog.Header class="sr-only">
			<Dialog.Title>{t('book.coverView')}</Dialog.Title>
			<Dialog.Description>{book.title}</Dialog.Description>
		</Dialog.Header>
		{#if src}
			<img {src} alt={book.title} class="max-h-[85vh] w-full rounded-md object-contain" />
		{/if}
	</Dialog.Content>
</Dialog.Root>
