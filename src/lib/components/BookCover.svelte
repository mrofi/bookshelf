<script lang="ts">
	import { db, type Book } from '#lib/db/schema.js';
	import { useObjectUrl } from '#lib/images.js';
	import { cn } from '#lib/utils.js';

	let {
		book,
		size = 'thumb',
		class: className
	}: { book: Book; size?: 'thumb' | 'full'; class?: string } = $props();

	let blob = $state.raw<Blob | null>(null);
	let blobUrl = $state<string | null>(null);
	let remoteFailed = $state(false);
	let resolved = $state(false);

	// Defer the IndexedDB read until the card is near the viewport, so a long library
	// grid doesn't load every cover up front. Without IntersectionObserver, load at once.
	let root = $state<HTMLDivElement>();
	let near = $state(typeof IntersectionObserver === 'undefined');
	$effect(() => {
		if (near || !root) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries.some((e) => e.isIntersecting)) {
					near = true;
					io.disconnect();
				}
			},
			{ rootMargin: '300px' }
		);
		io.observe(root);
		return () => io.disconnect();
	});

	// Primitive keys: the effect re-runs only when these change, not when the
	// parent re-emits a fresh (but equal) book object.
	const coverId = $derived(book.coverBlobId);
	const photoId = $derived(book.photoIds[0] ?? null);

	// Resolve the best local image: cached cover, then the first personal photo.
	// The previous blob stays in place until its replacement is ready.
	$effect(() => {
		if (!near) return;
		const cId = coverId;
		const pId = photoId;
		const useFull = size === 'full';
		let cancelled = false;
		(async () => {
			try {
				if (cId) {
					const c = await db.photos.get(cId);
					if (c && c.deletedAt === null) return useFull ? c.blob : c.thumbBlob;
				}
				if (pId) {
					const p = await db.photos.get(pId);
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

	const coverUrl = $derived(book.coverUrl);
	$effect(() => {
		coverUrl;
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
	bind:this={root}
	class={cn('relative aspect-[2/3] w-full overflow-hidden rounded-md bg-muted', className)}
	data-size={size}
>
	{#if blobUrl}
		<img src={blobUrl} alt="" loading="lazy" decoding="async" class="size-full object-cover" />
	{:else if resolved && book.coverUrl && !remoteFailed}
		<img
			src={book.coverUrl}
			alt=""
			loading="lazy"
			decoding="async"
			referrerpolicy="no-referrer"
			class="size-full object-cover"
			onerror={() => (remoteFailed = true)}
		/>
	{:else}
		<div
			class="flex size-full items-center justify-center font-display text-3xl font-semibold text-white/90"
			style="background: linear-gradient(160deg, hsl({hue} 45% 38%), hsl({(hue + 40) %
				360} 50% 26%))"
			aria-hidden="true"
		>
			{initials}
		</div>
	{/if}
</div>
