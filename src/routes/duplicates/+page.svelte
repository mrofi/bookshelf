<script lang="ts">
	import { toast } from 'svelte-sonner';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import ExternalLink from '@lucide/svelte/icons/external-link';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import BookCard from '#lib/components/BookCard.svelte';
	import { db, type Book } from '#lib/db/schema.js';
	import { listBooks, softDeleteBook } from '#lib/db/books.js';
	import { live } from '#lib/db/live.svelte.js';
	import { findPossibleDuplicateGroups } from '#lib/duplicates.js';
	import { t } from '#lib/i18n/index.svelte.js';

	const books = live<Book[] | null>(listBooks, null);
	const groups = $derived(books.value === null ? [] : findPossibleDuplicateGroups(books.value));

	// A group is a connected component, so dismissing it must dismiss every pair in it.
	async function dismiss(group: Book[]) {
		try {
			await db.transaction('rw', db.books, async () => {
				const now = Date.now();
				for (const b of group) {
					const fresh = await db.books.get(b.id);
					if (!fresh) continue;
					const others = group.filter((o) => o.id !== b.id).map((o) => o.id);
					await db.books.update(b.id, {
						duplicateDismissedWith: [...new Set([...fresh.duplicateDismissedWith, ...others])],
						updatedAt: now
					});
				}
			});
			toast.success(t('duplicates.dismissed'));
		} catch (e) {
			console.error(e);
			toast.error(t('duplicates.dismissFailed'));
		}
	}

	let toDelete = $state<Book | null>(null);
	let deleteOpen = $state(false);

	function askDelete(b: Book) {
		toDelete = b;
		deleteOpen = true;
	}

	async function remove() {
		const b = toDelete;
		if (!b) return;
		try {
			await softDeleteBook(b.id);
			toast.success(t('duplicates.deleted'));
		} catch (e) {
			console.error(e);
			toast.error(t('duplicates.deleteFailed'));
		}
	}
</script>

<div class="flex flex-col gap-8">
	<header class="flex flex-col gap-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('duplicates.title')}
		</h1>
		<p class="text-sm text-muted-foreground">{t('duplicates.blurb')}</p>
	</header>

	{#if books.value === null}
		<!-- loading -->
	{:else if groups.length === 0}
		<p class="py-10 text-center text-sm text-muted-foreground">{t('duplicates.empty')}</p>
	{:else}
		<ul class="flex flex-col gap-6">
			{#each groups as group (group.map((b) => b.id).join('|'))}
				<li class="flex flex-col gap-4 rounded-lg border border-border bg-card p-4">
					<div class="flex items-center justify-between gap-2">
						<h2 class="font-display text-lg font-semibold">{t('duplicates.group')}</h2>
						<Button variant="outline" size="sm" onclick={() => dismiss(group)}>
							{t('duplicates.notDuplicates')}
						</Button>
					</div>
					<ul class="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4">
						{#each group as book (book.id)}
							<li class="flex min-w-0 flex-col gap-2">
								<BookCard {book} />
								<div class="flex gap-1">
									<Button variant="ghost" size="sm" href="/book/{book.id}">
										<ExternalLink class="size-4" />{t('duplicates.open')}
									</Button>
									<Button variant="ghost" size="sm" onclick={() => askDelete(book)}>
										<Trash2 class="size-4" />{t('duplicates.delete')}
									</Button>
								</div>
							</li>
						{/each}
					</ul>
				</li>
			{/each}
		</ul>
	{/if}
</div>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{t('duplicates.deleteTitle')}</AlertDialog.Title>
			<AlertDialog.Description>{t('duplicates.deleteBody')}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('duplicates.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={remove}>{t('duplicates.deleteConfirm')}</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
