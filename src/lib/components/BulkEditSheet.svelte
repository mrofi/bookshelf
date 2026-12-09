<script lang="ts">
	import { toast } from 'svelte-sonner';
	import * as Sheet from '#lib/components/ui/sheet/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Checkbox } from '#lib/components/ui/checkbox/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import LabelPicker from '#lib/components/LabelPicker.svelte';
	import OwnerPicker from '#lib/components/OwnerPicker.svelte';
	import type { Person } from '#lib/people.js';
	import TagInput from '#lib/components/TagInput.svelte';
	import PriceInput from '#lib/components/PriceInput.svelte';
	import type { Book, Label, LabelValue } from '#lib/db/schema.js';
	import { ownersOf } from '#lib/db/schema.js';
	import { applyBulk, hasChanges, type BulkChanges, type BulkFields } from '#lib/bulk.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import { isNumberLabel } from '#lib/db/labels.js';
	import { parseNumber } from '#lib/library.js';

	let {
		open = $bindable(false),
		books,
		labels,
		values,
		tags,
		people = [],
		ondone
	}: {
		people?: Person[];
		open?: boolean;
		/** The selected books. */
		books: Book[];
		labels: Label[];
		values: LabelValue[];
		tags: string[];
		ondone: (changed: number) => void;
	} = $props();

	// Empty inputs leave the field as it is on every book.
	let authors = $state('');
	let publisher = $state('');
	let publishedDate = $state('');
	let language = $state('');
	let price = $state<number | null>(null);
	let currency = $state('');
	let priceValid = $state(true);
	let purchaseDate = $state('');
	let ownerIds = $state<string[]>([]);
	let onlyEmpty = $state(true);
	let addLabels = $state<Record<string, string[]>>({});
	/** Number labels, as typed; empty leaves the books as they are. */
	let numbers = $state<Record<string, string>>({});
	const numberLabels = $derived(labels.filter(isNumberLabel));
	const choiceLabels = $derived(labels.filter((l) => !isNumberLabel(l)));
	let addTags = $state<string[]>([]);
	let removeTags = $state<string[]>([]);
	let removeLabelValues = $state<string[]>([]);
	/** Fields to empty on every selected book (see BulkChanges.clear). */
	let clear = $state<string[]>([]);
	const isClear = (key: string) => clear.includes(key);
	/** Whether some selected book has something in the field, so Clear means something. */
	function hasValue(key: string): boolean {
		const [kind, id] = key.split(':') as [string, string | undefined];
		return books.some((b) => {
			if (kind === 'label') return (b.labels[id!]?.length ?? 0) > 0;
			if (kind === 'number') return b.numbers?.[id!] != null;
			if (key === 'ownerIds') return ownersOf(b).length > 0;
			const v = (b as unknown as Record<string, unknown>)[key];
			return !(v == null || v === '' || (Array.isArray(v) && v.length === 0));
		});
	}
	function markClear(key: string) {
		clear = toggle(clear, key);
		// What was typed for the field no longer applies.
		const [kind, id] = key.split(':') as [string, string | undefined];
		if (kind === 'label') {
			const { [id!]: _, ...rest } = addLabels;
			addLabels = rest;
		} else if (kind === 'number') {
			const { [id!]: _, ...rest } = numbers;
			numbers = rest;
		} else if (key === 'authors') authors = '';
		else if (key === 'publisher') publisher = '';
		else if (key === 'publishedDate') publishedDate = '';
		else if (key === 'language') language = '';
		else if (key === 'purchaseDate') purchaseDate = '';
		else if (key === 'ownerIds') ownerIds = [];
		else if (key === 'price') {
			price = null;
			priceValid = true;
		}
	}
	let saving = $state(false);
	/** Remounts the inputs after a reset, so their own text clears too. */
	let formKey = $state(0);

	// What the selected books have now, so it can be taken off.
	const presentTags = $derived(
		[...new Set(books.flatMap((b) => b.tags))].sort((a, b) => a.localeCompare(b))
	);
	const presentValues = $derived.by(() => {
		const ids = new Set(books.flatMap((b) => Object.values(b.labels).flat()));
		return values.filter((v) => ids.has(v.id));
	});
	const labelName = (v: LabelValue) => labels.find((l) => l.id === v.labelId)?.name ?? '';

	const changes = $derived.by((): BulkChanges => {
		const fields: BulkFields = {};
		const list = authors
			.split(',')
			.map((a) => a.trim())
			.filter(Boolean);
		if (list.length) fields.authors = list;
		if (publisher.trim()) fields.publisher = publisher.trim();
		if (publishedDate.trim()) fields.publishedDate = publishedDate.trim();
		if (language.trim()) fields.language = language.trim();
		if (price !== null && priceValid) {
			fields.price = price;
			fields.currency = currency || 'IDR';
		}
		if (purchaseDate) fields.purchaseDate = purchaseDate;
		if (ownerIds.length) fields.ownerIds = [...ownerIds];
		const nums: Record<string, number> = {};
		for (const [k, raw] of Object.entries(numbers)) {
			const n = parseNumber(raw);
			if (n !== null) nums[k] = n;
		}
		return {
			fields,
			numbers: nums,
			onlyEmpty,
			addTags,
			removeTags,
			addLabels: $state.snapshot(addLabels),
			removeLabelValues,
			clear: [...clear]
		};
	});

	function toggle(list: string[], item: string): string[] {
		return list.includes(item) ? list.filter((x) => x !== item) : [...list, item];
	}

	function reset() {
		authors = publisher = publishedDate = language = purchaseDate = currency = '';
		price = null;
		ownerIds = [];
		priceValid = true;
		onlyEmpty = true;
		addLabels = {};
		numbers = {};
		addTags = [];
		removeTags = [];
		removeLabelValues = [];
		clear = [];
		formKey++;
	}

	async function apply() {
		if (saving || !hasChanges(changes)) return;
		saving = true;
		try {
			const n = await applyBulk(
				books.map((b) => b.id),
				$state.snapshot(changes) as BulkChanges
			);
			toast.success(t('library.bulk.done', { count: n }));
			reset();
			open = false;
			ondone(n);
		} catch (e) {
			toast.error(t('library.bulk.failed', { message: e instanceof Error ? e.message : '' }));
		} finally {
			saving = false;
		}
	}
</script>

{#snippet head(key: string, text: string, forId?: string)}
	<div class="flex min-h-6 items-center justify-between gap-2">
		{#if forId && !isClear(key)}
			<FieldLabel for={forId}>{text}</FieldLabel>
		{:else}
			<span class="text-sm font-medium">{text}</span>
		{/if}
		{#if isClear(key) || hasValue(key)}
			<button
				type="button"
				aria-pressed={isClear(key)}
				aria-label={isClear(key) ? undefined : t('library.bulk.clearField', { name: text })}
				class="rounded px-1.5 py-0.5 text-xs font-medium text-destructive hover:bg-destructive/10"
				onclick={() => markClear(key)}
			>
				{isClear(key) ? t('library.bulk.clearUndo') : t('library.bulk.clear')}
			</button>
		{/if}
	</div>
{/snippet}

{#snippet cleared()}
	<p
		class="flex min-h-9 items-center rounded-md border border-dashed border-destructive/50 px-3 text-sm text-destructive"
	>
		{t('library.bulk.willClear')}
	</p>
{/snippet}

<Sheet.Root bind:open>
	<Sheet.Content side="right" class="flex flex-col">
		<Sheet.Header>
			<Sheet.Title>{t('library.bulk.title', { count: books.length })}</Sheet.Title>
			<Sheet.Description>{t('library.bulk.description')}</Sheet.Description>
		</Sheet.Header>

		{#key formKey}
			<div class="flex flex-1 flex-col gap-5 overflow-y-auto px-4 pb-4">
				<label class="flex items-start gap-3 rounded-lg border border-border p-3 text-sm">
					<Checkbox
						class="mt-0.5"
						checked={onlyEmpty}
						onCheckedChange={(v) => (onlyEmpty = v === true)}
					/>
					<span class="flex flex-col gap-0.5">
						{t('library.bulk.onlyEmpty')}
						<span class="text-xs text-muted-foreground">{t('library.bulk.onlyEmptyHint')}</span>
					</span>
				</label>

				<section class="flex flex-col gap-3">
					<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
						{t('library.bulk.fields')}
					</h3>
					<div class="flex flex-col gap-1.5">
						{@render head('authors', t('book.form.authors'), 'bulk-authors')}
						{#if isClear('authors')}{@render cleared()}{:else}<Input
								id="bulk-authors"
								bind:value={authors}
							/>{/if}
					</div>
					<div class="flex flex-col gap-1.5">
						{@render head('publisher', t('book.form.publisher'), 'bulk-publisher')}
						{#if isClear('publisher')}{@render cleared()}{:else}<Input
								id="bulk-publisher"
								bind:value={publisher}
							/>{/if}
					</div>
					<div class="grid grid-cols-2 gap-3">
						<div class="flex flex-col gap-1.5">
							{@render head('publishedDate', t('book.form.publishedDate'), 'bulk-published')}
							{#if isClear('publishedDate')}{@render cleared()}{:else}<Input
									id="bulk-published"
									bind:value={publishedDate}
								/>{/if}
						</div>
						<div class="flex flex-col gap-1.5">
							{@render head('language', t('book.form.language'), 'bulk-language')}
							{#if isClear('language')}{@render cleared()}{:else}<Input
									id="bulk-language"
									bind:value={language}
								/>{/if}
						</div>
					</div>
					<div class="flex flex-col gap-1.5">
						{@render head('price', t('book.price'))}
						{#if isClear('price')}{@render cleared()}{:else}
							<PriceInput
								{price}
								{currency}
								onchange={(p, c, valid) => {
									price = p;
									currency = c;
									priceValid = valid;
								}}
							/>
						{/if}
					</div>
					<div class="flex flex-col gap-1.5">
						{@render head('purchaseDate', t('book.purchaseDate'), 'bulk-purchased')}
						{#if isClear('purchaseDate')}{@render cleared()}{:else}<Input
								id="bulk-purchased"
								type="date"
								bind:value={purchaseDate}
							/>{/if}
					</div>
					{#if people.length}
						<div class="flex flex-col gap-1.5">
							{@render head('ownerIds', t('library.bulk.owner'))}
							{#if isClear('ownerIds')}{@render cleared()}{:else}
								<OwnerPicker
									{people}
									value={ownerIds}
									allowNone={false}
									showLabel={false}
									label={t('library.bulk.owner')}
									onchange={(ids) => (ownerIds = ids)}
								/>
							{/if}
						</div>
					{/if}
				</section>

				{#if labels.length}
					<section class="flex flex-col gap-3">
						<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
							{t('library.bulk.addLabels')}
						</h3>
						{#each numberLabels as label (label.id)}
							{@const raw = numbers[label.id] ?? ''}
							<div class="flex flex-col gap-1.5">
								{@render head(`number:${label.id}`, label.name, `bulk-num-${label.id}`)}
								{#if isClear(`number:${label.id}`)}{@render cleared()}{:else}
									<Input
										id={`bulk-num-${label.id}`}
										inputmode="decimal"
										value={raw}
										aria-invalid={raw.trim() !== '' && parseNumber(raw) === null}
										oninput={(e) => (numbers = { ...numbers, [label.id]: e.currentTarget.value })}
									/>
								{/if}
							</div>
						{/each}
						{#each choiceLabels as label (label.id)}
							<div class="flex flex-col gap-1.5">
								{@render head(`label:${label.id}`, label.name)}
								{#if isClear(`label:${label.id}`)}{@render cleared()}{:else}
									<LabelPicker
										{label}
										showLabel={false}
										values={values.filter((v) => v.labelId === label.id)}
										selected={addLabels[label.id] ?? []}
										onchange={(ids) => (addLabels = { ...addLabels, [label.id]: ids })}
									/>
								{/if}
							</div>
						{/each}
					</section>
				{/if}

				<section class="flex flex-col gap-2">
					<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
						{t('library.bulk.addTags')}
					</h3>
					<TagInput tags={addTags} suggestions={tags} onchange={(x) => (addTags = x)} />
				</section>

				{#if presentTags.length || presentValues.length}
					<section class="flex flex-col gap-2">
						<h3 class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
							{t('library.bulk.remove')}
						</h3>
						<div class="flex flex-wrap gap-2">
							{#each presentValues as v (v.id)}
								{@const on = removeLabelValues.includes(v.id)}
								<button
									type="button"
									aria-pressed={on}
									onclick={() => (removeLabelValues = toggle(removeLabelValues, v.id))}
								>
									<Badge variant={on ? 'destructive' : 'outline'} class="h-7 px-3 text-sm">
										<span class="opacity-60">{labelName(v)}:</span>
										<span class:line-through={on}>{v.name}</span>
									</Badge>
								</button>
							{/each}
							{#each presentTags as tag (tag)}
								{@const on = removeTags.includes(tag)}
								<button
									type="button"
									aria-pressed={on}
									onclick={() => (removeTags = toggle(removeTags, tag))}
								>
									<Badge variant={on ? 'destructive' : 'outline'} class="h-7 px-3 text-sm">
										<span class:line-through={on}>#{tag}</span>
									</Badge>
								</button>
							{/each}
						</div>
					</section>
				{/if}
			</div>
		{/key}

		<div class="flex gap-2 border-t border-border p-4">
			<Button variant="outline" class="flex-1" onclick={() => (open = false)}>
				{t('library.bulk.cancel')}
			</Button>
			<Button
				class="flex-1"
				onclick={apply}
				disabled={saving || !hasChanges(changes) || !priceValid}
			>
				{saving ? t('library.bulk.applying') : t('library.bulk.apply', { count: books.length })}
			</Button>
		</div>
	</Sheet.Content>
</Sheet.Root>
