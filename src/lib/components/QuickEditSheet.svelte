<script lang="ts">
	import { toast } from 'svelte-sonner';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Textarea } from '#lib/components/ui/textarea/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import LabelPicker from '#lib/components/LabelPicker.svelte';
	import OwnerPicker from '#lib/components/OwnerPicker.svelte';
	import TagInput from '#lib/components/TagInput.svelte';
	import PriceInput from '#lib/components/PriceInput.svelte';
	import { ownersOf, type Book, type Label, type LabelValue } from '#lib/db/schema.js';
	import { normalizeTags, updateBook } from '#lib/db/books.js';
	import { isNumberLabel } from '#lib/db/labels.js';
	import { parseNumber } from '#lib/library.js';
	import type { Person } from '#lib/people.js';
	import { formatNumber, formatPrice, t } from '#lib/i18n/index.svelte.js';

	let {
		open = $bindable(false),
		book,
		labels,
		values,
		people,
		tagSuggestions
	}: {
		open?: boolean;
		book: Book;
		labels: Label[];
		values: LabelValue[];
		people: Person[];
		tagSuggestions: string[];
	} = $props();

	/** Plain text fields: what they're called and how they're typed. */
	const TEXT = {
		title: { name: () => t('book.form.titleField') },
		subtitle: { name: () => t('book.form.subtitle') },
		authors: { name: () => t('book.form.authors') },
		publisher: { name: () => t('book.form.publisher') },
		publishedDate: { name: () => t('book.form.publishedDate') },
		pageCount: { name: () => t('book.form.pageCount') },
		language: { name: () => t('book.form.language') },
		description: { name: () => t('book.form.description'), long: true },
		note: { name: () => t('book.note'), long: true }
	} as const;
	type TextKey = keyof typeof TEXT;

	/** The field being edited: null shows the list. */
	let field = $state<string | null>(null);
	// The one value being edited, in the shape its input uses.
	let text = $state('');
	let ids = $state<string[]>([]);
	let price = $state<number | null>(null);
	let currency = $state('IDR');
	let priceValid = $state(true);
	let saving = $state(false);

	// Back to the list whenever the sheet opens.
	$effect(() => {
		if (open) field = null;
	});

	const numberLabels = $derived(labels.filter(isNumberLabel));
	const choiceLabels = $derived(labels.filter((l) => !isNumberLabel(l)));
	const valueName = (id: string) => values.find((v) => v.id === id)?.name ?? '';

	function textOf(key: TextKey): string {
		if (key === 'authors') return book.authors.join(', ');
		if (key === 'pageCount') return book.pageCount === null ? '' : String(book.pageCount);
		return (book[key] as string | null) ?? '';
	}

	interface Row {
		key: string;
		name: string;
		value: string;
	}
	const rows = $derived.by((): Row[] => {
		const list: Row[] = (Object.keys(TEXT) as TextKey[])
			.filter((k) => k !== 'note' && k !== 'description')
			.map((k) => ({ key: k, name: TEXT[k].name(), value: textOf(k) }));
		list.push({
			key: 'description',
			name: TEXT.description.name(),
			value: book.description
		});
		list.push({
			key: 'price',
			name: t('book.price'),
			value: book.price !== null ? formatPrice(book.price, book.currency) : ''
		});
		list.push({
			key: 'purchaseDate',
			name: t('book.purchaseDate'),
			value: book.purchaseDate ?? ''
		});
		if (people.length)
			list.push({
				key: 'owners',
				name: t('book.owners'),
				value: ownersOf(book)
					.map((id) => people.find((p) => p.id === id)?.name ?? '')
					.filter(Boolean)
					.join(', ')
			});
		for (const l of numberLabels) {
			const n = book.numbers?.[l.id];
			list.push({ key: `number:${l.id}`, name: l.name, value: n != null ? formatNumber(n) : '' });
		}
		for (const l of choiceLabels)
			list.push({
				key: `label:${l.id}`,
				name: l.name,
				value: (book.labels[l.id] ?? []).map(valueName).filter(Boolean).join(', ')
			});
		list.push({
			key: 'tags',
			name: t('book.tags'),
			value: book.tags.map((x) => `#${x}`).join(' ')
		});
		list.push({ key: 'note', name: TEXT.note.name(), value: book.note });
		return list;
	});

	const editing = $derived(rows.find((r) => r.key === field) ?? null);

	function start(key: string) {
		const [kind, id] = key.split(':') as [string, string | undefined];
		if (kind === 'number') text = book.numbers?.[id!] != null ? String(book.numbers[id!]) : '';
		else if (kind === 'label') ids = [...(book.labels[id!] ?? [])];
		else if (key === 'owners') ids = ownersOf(book);
		else if (key === 'tags') ids = [...book.tags];
		else if (key === 'price') {
			price = book.price;
			currency = book.currency || 'IDR';
			priceValid = true;
		} else if (key === 'purchaseDate') text = book.purchaseDate ?? '';
		else text = textOf(key as TextKey);
		field = key;
	}

	const pagesBad = $derived(
		field === 'pageCount' && text.trim() !== '' && !/^\d+$/.test(text.trim())
	);
	const numberBad = $derived(
		field?.startsWith('number:') === true && text.trim() !== '' && parseNumber(text) === null
	);
	const invalid = $derived(pagesBad || numberBad || (field === 'price' && !priceValid));

	function patchFor(key: string): Partial<Book> {
		const [kind, id] = key.split(':') as [string, string | undefined];
		if (kind === 'number') {
			const nums = { ...(book.numbers ?? {}) };
			const n = text.trim() ? parseNumber(text) : null;
			if (n === null) delete nums[id!];
			else nums[id!] = n;
			return { numbers: nums };
		}
		if (kind === 'label') return { labels: { ...book.labels, [id!]: [...ids] } };
		switch (key) {
			case 'owners':
				return { ownerIds: [...ids], ownerId: null };
			case 'tags':
				return { tags: normalizeTags(ids) };
			case 'price':
				return { price, currency };
			case 'purchaseDate':
				return { purchaseDate: text || null };
			case 'authors':
				return {
					authors: text
						.split(',')
						.map((a) => a.trim())
						.filter(Boolean)
				};
			case 'pageCount':
				return { pageCount: text.trim() ? parseInt(text.trim(), 10) : null };
			case 'description':
			case 'note':
				return { [key]: text };
			default:
				return { [key]: text.trim() };
		}
	}

	async function save() {
		if (!field || saving || invalid) return;
		saving = true;
		try {
			await updateBook(book.id, patchFor(field));
			toast.success(t('book.quick.saved', { name: editing?.name ?? '' }));
			field = null;
		} catch {
			toast.error(t('book.form.saveFailed'));
		} finally {
			saving = false;
		}
	}
</script>

<Sheet.Root bind:open>
	<Sheet.Content side="bottom" class="flex max-h-[85dvh] flex-col gap-0 rounded-t-2xl p-0">
		{#if !editing}
			<Sheet.Header class="border-b border-border">
				<Sheet.Title>{t('book.quick.title')}</Sheet.Title>
				<Sheet.Description class="truncate">{book.title}</Sheet.Description>
			</Sheet.Header>
			<ul class="min-h-0 flex-1 overflow-y-auto pb-[env(safe-area-inset-bottom)]">
				{#each rows as row (row.key)}
					<li>
						<button
							type="button"
							class="flex w-full items-center gap-3 border-b border-border px-4 py-3 text-left hover:bg-accent/50"
							onclick={() => start(row.key)}
						>
							<span class="flex min-w-0 flex-1 flex-col">
								<span class="text-sm font-medium">{row.name}</span>
								<span
									class="truncate text-sm {row.value
										? 'text-muted-foreground'
										: 'text-muted-foreground/60 italic'}"
								>
									{row.value || t('book.quick.empty')}
								</span>
							</span>
							<ChevronRight class="size-4 shrink-0 text-muted-foreground" />
						</button>
					</li>
				{/each}
			</ul>
		{:else}
			<Sheet.Header class="border-b border-border">
				<div class="flex items-center gap-2">
					<Button
						variant="ghost"
						size="icon"
						class="-ml-2"
						aria-label={t('book.quick.back')}
						onclick={() => (field = null)}
					>
						<ArrowLeft />
					</Button>
					<Sheet.Title>{editing.name}</Sheet.Title>
				</div>
				<Sheet.Description class="sr-only">{book.title}</Sheet.Description>
			</Sheet.Header>
			<form
				class="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-4"
				onsubmit={(e) => {
					e.preventDefault();
					void save();
				}}
			>
				{#if field === 'price'}
					<PriceInput
						{price}
						{currency}
						onchange={(p, c, valid) => {
							price = p;
							currency = c;
							priceValid = valid;
						}}
					/>
				{:else if field === 'owners'}
					<OwnerPicker {people} value={ids} onchange={(next) => (ids = next)} />
				{:else if field === 'tags'}
					<TagInput tags={ids} suggestions={tagSuggestions} onchange={(next) => (ids = next)} />
				{:else if field?.startsWith('label:')}
					{@const label = choiceLabels.find((l) => `label:${l.id}` === field)}
					{#if label}
						<LabelPicker
							{label}
							values={values.filter((v) => v.labelId === label.id)}
							selected={ids}
							onchange={(next) => (ids = next)}
						/>
					{/if}
				{:else if field === 'purchaseDate'}
					<Input type="date" bind:value={text} aria-label={editing.name} />
				{:else if field === 'description' || field === 'note'}
					<Textarea rows={6} bind:value={text} aria-label={editing.name} />
				{:else}
					<div class="flex flex-col gap-1.5">
						<FieldLabel for="quick-input" class="sr-only">{editing.name}</FieldLabel>
						<Input
							id="quick-input"
							bind:value={text}
							inputmode={field === 'pageCount'
								? 'numeric'
								: field?.startsWith('number:')
									? 'decimal'
									: undefined}
							aria-invalid={pagesBad || numberBad}
						/>
						{#if field === 'authors'}
							<p class="text-sm text-muted-foreground">{t('book.form.authorsHint')}</p>
						{/if}
						{#if pagesBad || numberBad}
							<p class="text-sm text-destructive">{t('book.numberInvalid')}</p>
						{/if}
					</div>
				{/if}
				<div class="mt-auto flex gap-2 pb-[env(safe-area-inset-bottom)]">
					<Button type="button" variant="outline" class="flex-1" onclick={() => (field = null)}>
						{t('book.cancel')}
					</Button>
					<Button type="submit" class="flex-1" disabled={saving || invalid}>
						{saving ? t('book.quick.saving') : t('book.quick.save')}
					</Button>
				</div>
			</form>
		{/if}
	</Sheet.Content>
</Sheet.Root>
