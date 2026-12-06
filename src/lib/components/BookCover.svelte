<script lang="ts">
	import { db, type Book } from '#lib/db/schema.js';
	import { useObjectUrl } from '#lib/images.js';
	import { cn } from '#lib/utils.js';

	let { book, size = 'thumb', class: className }: { book: Book; size?: 'thumb' | 'full'; class?: string } =
		$props();

	let blob = $state.raw<Blob | null>(null);
	let blobUrl = $state<string | null>(null);
	let remoteFailed = $state(false);
	let resolved = $state(false);

	// Resolve the best local image: cached cover, then the first personal photo.
	$effect(() => {
		const coverId = book.coverBlobId;
		const photoId = book.photoIds[0];
		const useFull = size === 'full';
		let cancelled = false;
		blob = null;
		resolved = false;
		(async () => {
			try {
				if (coverId) {
					const c = await db.photos.get(coverId);
					if (c && c.deletedAt === null) return c.blob;
				}
				if (photoId) {
					const p = await db.photos.get(photoId);
					if (p && p.deletedAt === null) return useFull ? p.blob : p.thumbBlob;
				}
			} catch {
				// fall through to remote/placeholder
			}
			return null;
		})().then((b) => {
			if (cancelled) return;
			blob = b;
			resolved = true;
		});
		return () => {
			cancelled = true;
		};
	});

	// Object URL lifecycle: revoked when the blob changes or the component is destroyed.
	$effect(() => {
		if (!blob) {
			blobUrl = null;
			return;
		}
		const h = useObjectUrl(blob);
		blobUrl = h.url;
		return () => {
			h.revoke();
			blobUrl = null;
		};
	});

	$effect(() => {
		book.coverUrl;
		remoteFailed = false;
	});

	const initials = $derived.by(() => {
		const words = book.title.trim().split(/\s+/).filter(Boolean);
		if (!words.length) return '?';
		return words
			.slice(0, 2)
			.map((w) => Array.from(w)[0]!.toUpperCase())
			.join('');
	});
	const hue = $derived.by(() => {
		let h = 0;
		for (const ch of book.title) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
		return h % 360;
	});
</script>

<div
	class={cn('relative aspect-[2/3] w-full overflow-hidden rounded-md bg-muted', className)}
	data-size={size}
>
	{#if blobUrl}
		<img src={blobUrl} alt="" class="size-full object-cover" />
	{:else if resolved && book.coverUrl && !remoteFailed}
		<img
			src={book.coverUrl}
			alt=""
			loading="lazy"
			referrerpolicy="no-referrer"
			class="size-full object-cover"
			onerror={() => (remoteFailed = true)}
		/>
	{:else}
		<div
			class="flex size-full items-center justify-center font-display text-3xl font-semibold text-white/90"
			style="background: linear-gradient(160deg, hsl({hue} 45% 38%), hsl({(hue + 40) % 360} 50% 26%))"
			aria-hidden="true"
		>
			{initials}
		</div>
	{/if}
</div>
