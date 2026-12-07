<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Camera from '@lucide/svelte/icons/camera';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Plus from '@lucide/svelte/icons/plus';
	import CircleCheck from '@lucide/svelte/icons/circle-check';
	import type { Book } from '#lib/db/schema.js';
	import { createBook, listBooks } from '#lib/db/books.js';
	import { setCover } from '#lib/db/photos.js';
	import { resizeImage } from '#lib/images.js';
	import { requestPersist } from '#lib/storage.js';
	import { enqueueLookup } from '#lib/lookup/queue.js';
	import { NoAiProviderError } from '#lib/ai/analyze.js';
	import { identifyBook, matchShelf, NotABookError, type Identified } from '#lib/ai/identify.js';
	import { PROVIDER_LABELS, type ProviderId } from '#lib/ai/providers.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import BookCover from '#lib/components/BookCover.svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	/** Big enough to read small print on a cover, small enough to upload quickly. */
	const SEND_MAX = 1280;
	/** Kept for this tab, so opening a matching book and coming back shows the result again. */
	const SESSION_KEY = 'bookshelf:coverCheck';

	interface Checked {
		image: string; // data: URL of the resized photo
		provider: ProviderId;
		book: Identified;
	}

	let takeInput = $state<HTMLInputElement>();
	let chooseInput = $state<HTMLInputElement>();
	let preview = $state<string | null>(null);
	let reading = $state(false);
	let checked = $state.raw<Checked | null>(null);
	let shelf = $state.raw<Book[]>([]);
	let adding = $state(false);

	const match = $derived(checked ? matchShelf(checked.book, shelf) : null);

	onMount(() => {
		void listBooks().then((b) => (shelf = b));
		try {
			const saved = sessionStorage.getItem(SESSION_KEY);
			if (saved) {
				checked = JSON.parse(saved) as Checked;
				preview = checked.image;
			}
		} catch {
			// nothing saved, or storage unavailable
		}
	});

	const toDataUrl = (blob: Blob) =>
		new Promise<string>((resolve, reject) => {
			const r = new FileReader();
			r.onload = () => resolve(r.result as string);
			r.onerror = () => reject(r.error);
			r.readAsDataURL(blob);
		});

	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = ''; // picking the same file again still fires change
		if (!file || reading) return;

		let image: string;
		try {
			image = await toDataUrl(await resizeImage(file, SEND_MAX, 0.85));
		} catch {
			toast.error(t('identify.badImage'));
			return;
		}
		checked = null;
		preview = image;
		reading = true;
		try {
			shelf = await listBooks();
			const [, mime, data] = /^data:([^;]+);base64,(.*)$/.exec(image) ?? [];
			const r = await identifyBook({ mime: mime!, data: data! }, shelf);
			checked = { image, provider: r.provider, book: r.book };
			try {
				sessionStorage.setItem(SESSION_KEY, JSON.stringify(checked));
			} catch {
				// too big for this tab's storage: the result just won't survive navigation
			}
		} catch (err) {
			if (err instanceof NoAiProviderError) {
				toast.info(t('related.noKey'), {
					action: { label: t('related.openSettings'), onClick: () => goto('/settings#ai') }
				});
			} else if (err instanceof NotABookError) {
				toast.error(t('identify.notABook'));
			} else {
				toast.error(
					t('identify.failed', { message: err instanceof Error ? err.message : String(err) })
				);
			}
		} finally {
			reading = false;
		}
	}

	function reset() {
		checked = null;
		preview = null;
		try {
			sessionStorage.removeItem(SESSION_KEY);
		} catch {
			// ignore
		}
	}

	async function add() {
		if (!checked || adding) return;
		adding = true;
		const { book: f, provider, image } = checked;
		try {
			const book = await createBook({
				title: f.title,
				subtitle: f.subtitle,
				authors: f.authors,
				isbn13: f.isbn13,
				language: f.language,
				originalTitle: f.originalTitle,
				aiSummary: f.summary,
				aiTopics: f.topics,
				aiProvider: f.summary || f.topics.length ? provider : '',
				aiCheckedAt: f.summary || f.topics.length ? Date.now() : null,
				lookupStatus: f.isbn13 ? 'pending' : 'manual'
			});
			requestPersist().catch(() => {});
			if (f.isbn13) {
				// The catalogue fills in the rest, including a proper cover.
				enqueueLookup(book.id);
			} else {
				await setCover(book.id, await (await fetch(image)).blob()).catch(() => {});
			}
			toast.success(t('identify.added', { title: f.title }));
			await goto(f.isbn13 ? `/book/${book.id}` : `/book/${book.id}/edit`);
			reset(); // after leaving, so the page doesn't flash empty first
		} catch {
			toast.error(t('identify.addFailed'));
		} finally {
			adding = false;
		}
	}
</script>

<svelte:head><title>{t('identify.title')} | Bookshelf</title></svelte:head>

{#snippet bookRow(b: Book, badge?: string, extra?: string)}
	<li>
		<a
			href="/book/{b.id}"
			class="flex items-center gap-3 rounded-lg border border-border bg-card p-2.5 transition-colors hover:bg-accent/50"
		>
			<BookCover book={b} size="thumb" class="w-10 shrink-0" />
			<div class="flex min-w-0 flex-1 flex-col gap-1">
				<p class="truncate text-sm font-medium">{b.title || t('book.untitled')}</p>
				{#if b.authors.length}
					<p class="truncate text-xs text-muted-foreground">{b.authors.join(', ')}</p>
				{/if}
				{#if badge}
					<div class="flex flex-wrap items-center gap-1.5">
						<Badge variant="outline">{badge}</Badge>
						{#if extra}<span class="truncate text-xs text-muted-foreground">{extra}</span>{/if}
					</div>
				{/if}
			</div>
		</a>
	</li>
{/snippet}

<div class="mx-auto flex max-w-md flex-col gap-4 pb-24 md:pb-0">
	<div class="flex items-center gap-2">
		<Button variant="ghost" size="icon" href="/scan" aria-label={t('scan.title')}>
			<ArrowLeft class="size-5" />
		</Button>
		<h1 class="font-display text-2xl font-semibold">{t('identify.title')}</h1>
	</div>

	{#if !checked && !reading}
		<p class="text-sm text-muted-foreground">{t('identify.intro')}</p>
	{/if}

	<!-- capture opens the camera directly on phones; the other input offers the gallery and files. -->
	<input
		bind:this={takeInput}
		type="file"
		accept="image/*"
		capture="environment"
		class="hidden"
		onchange={onFile}
	/>
	<input bind:this={chooseInput} type="file" accept="image/*" class="hidden" onchange={onFile} />

	{#if preview}
		<div class="flex gap-3">
			<img
				src={preview}
				alt=""
				class="h-40 w-auto max-w-[45%] shrink-0 rounded-md border border-border object-contain"
				class:animate-pulse={reading}
			/>
			<div class="flex min-w-0 flex-col gap-1" aria-live="polite">
				{#if reading}
					<p class="text-sm text-muted-foreground">{t('identify.reading')}</p>
				{:else if checked}
					<p class="font-display text-lg leading-tight font-semibold">{checked.book.title}</p>
					{#if checked.book.subtitle}
						<p class="text-sm text-muted-foreground">{checked.book.subtitle}</p>
					{/if}
					{#if checked.book.authors.length}
						<p class="text-sm">{checked.book.authors.join(', ')}</p>
					{/if}
					{#if checked.book.isbn13}
						<p class="text-xs text-muted-foreground">
							{t('identify.isbn', { isbn: checked.book.isbn13 })}
						</p>
					{/if}
					<p class="text-xs text-muted-foreground">
						{t('identify.by', { provider: PROVIDER_LABELS[checked.provider] })}
					</p>
				{/if}
			</div>
		</div>
		{#if checked?.book.summary}
			<p class="text-sm text-muted-foreground">{checked.book.summary}</p>
		{/if}
	{/if}

	{#if checked && match}
		<section class="flex flex-col gap-2">
			<h2 class="flex items-center gap-1.5 text-sm font-medium">
				{#if match.owned.length}<CircleCheck class="size-4 text-primary" />{/if}
				{match.owned.length ? t('identify.owned') : t('identify.ownedNone')}
			</h2>
			{#if match.owned.length}
				<ul class="flex flex-col gap-2">
					{#each match.owned as b (b.id)}{@render bookRow(b)}{/each}
				</ul>
			{/if}
		</section>

		<section class="flex flex-col gap-2">
			<h2 class="text-sm font-medium">{t('identify.related')}</h2>
			{#if match.related.length}
				<ul class="flex flex-col gap-2">
					{#each match.related as r (r.book.id)}
						{@render bookRow(r.book, t(`related.kind.${r.kind}`), r.topics.slice(0, 3).join(' · '))}
					{/each}
				</ul>
			{:else}
				<p class="text-sm text-muted-foreground">{t('identify.relatedNone')}</p>
			{/if}
		</section>

		<Button variant={match.owned.length ? 'outline' : 'default'} onclick={add} disabled={adding}>
			<Plus class="size-4" />{adding ? t('identify.adding') : t('identify.add')}
		</Button>
	{/if}

	<div class="flex flex-wrap gap-2">
		<Button
			class="flex-1"
			variant={checked ? 'outline' : 'default'}
			disabled={reading}
			onclick={() => takeInput?.click()}
		>
			<Camera class="size-4" />{checked ? t('identify.again') : t('identify.take')}
		</Button>
		<Button
			class="flex-1"
			variant="outline"
			disabled={reading}
			onclick={() => chooseInput?.click()}
		>
			<ImageIcon class="size-4" />{t('identify.choose')}
		</Button>
	</div>
</div>
