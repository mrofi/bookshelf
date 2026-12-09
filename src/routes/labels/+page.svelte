<script lang="ts">
	import { toast } from 'svelte-sonner';
	import ChevronDown from '@lucide/svelte/icons/chevron-down';
	import ChevronRight from '@lucide/svelte/icons/chevron-right';
	import ArrowUp from '@lucide/svelte/icons/arrow-up';
	import ArrowDown from '@lucide/svelte/icons/arrow-down';
	import Pencil from '@lucide/svelte/icons/pencil';
	import Trash2 from '@lucide/svelte/icons/trash-2';
	import Plus from '@lucide/svelte/icons/plus';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Switch } from '#lib/components/ui/switch/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { db, type Label, type LabelValue, type NumberSummary } from '#lib/db/schema.js';
	import Hash from '@lucide/svelte/icons/hash';
	import {
		countBooksWithValue,
		createLabel,
		createLabelValue,
		deleteLabel,
		deleteLabelValue,
		isNumberLabel,
		listLabels,
		listLabelValues,
		renameLabelValue,
		updateLabel
	} from '#lib/db/labels.js';
	import { deleteTag, renameTag, tagCounts } from '#lib/db/books.js';
	import { live } from '#lib/db/live.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';

	const labels = live<Label[] | null>(listLabels, null);
	const values = live<LabelValue[]>(() => listLabelValues(), []);
	const tags = live<{ tag: string; count: number }[] | null>(tagCounts, null);

	const labelList = $derived(labels.value ?? []);
	const tagList = $derived(tags.value ?? []);

	let expanded = $state<string[]>([]);
	// ---- new label dialog ----
	let createOpen = $state(false);
	let newLabel = $state('');
	let newKind = $state<'choice' | 'number'>('choice');
	let newMultiple = $state(false);
	let newSummary = $state<NumberSummary>('none');

	function openCreate() {
		newLabel = '';
		newKind = 'choice';
		newMultiple = false;
		newSummary = 'none';
		createOpen = true;
	}
	const SUMMARIES: NumberSummary[] = ['none', 'sum', 'average'];
	const summaryKey = (s: NumberSummary) =>
		s === 'sum'
			? 'labels.summarySum'
			: s === 'average'
				? 'labels.summaryAverage'
				: 'labels.summaryNone';
	let newValues = $state<Record<string, string>>({});

	const valuesOf = (labelId: string) => values.value.filter((v) => v.labelId === labelId);

	function toggle(id: string) {
		expanded = expanded.includes(id) ? expanded.filter((x) => x !== id) : [...expanded, id];
	}

	async function run(fn: () => Promise<unknown>, failKey: string) {
		try {
			await fn();
			return true;
		} catch (e) {
			console.error(e);
			toast.error(t(failKey));
			return false;
		}
	}

	async function addLabel(e: SubmitEvent) {
		e.preventDefault();
		const name = newLabel.trim();
		if (!name) return;
		let made: Label | null = null;
		const ok = await run(async () => {
			made = await createLabel(name, newKind === 'choice' && newMultiple, newKind);
			if (newKind === 'number' && newSummary !== 'none')
				await updateLabel(made.id, { summary: newSummary });
		}, 'labels.saveFailed');
		if (!ok) return;
		createOpen = false;
		// A list label is empty until it has values: open it to add some.
		const id = (made as Label | null)?.id;
		if (id && newKind === 'choice' && !expanded.includes(id)) expanded = [...expanded, id];
	}

	async function addValue(e: SubmitEvent, labelId: string) {
		e.preventDefault();
		const name = (newValues[labelId] ?? '').trim();
		if (!name) return;
		if (await run(() => createLabelValue(labelId, name), 'labels.saveFailed'))
			newValues[labelId] = '';
	}

	async function move(index: number, delta: -1 | 1) {
		const a = labelList[index];
		const b = labelList[index + delta];
		if (!a || !b) return;
		// Orders can tie (e.g. after merges); fall back to positions so the swap always moves.
		let oa = a.order;
		let ob = b.order;
		if (oa === ob) {
			oa = index;
			ob = index + delta;
		}
		// One transaction: a failure can't leave the two labels sharing an order.
		await run(
			() =>
				db.transaction('rw', db.labels, async () => {
					await updateLabel(a.id, { order: ob });
					await updateLabel(b.id, { order: oa });
				}),
			'labels.moveFailed'
		);
	}

	// ---- rename dialog (label / value / tag) ----
	type RenameTarget =
		| { kind: 'label'; id: string; current: string }
		| { kind: 'value'; id: string; current: string }
		| { kind: 'tag'; id: string; current: string };
	let renaming = $state<RenameTarget | null>(null);
	let renameText = $state('');
	let renameOpen = $state(false);

	function openRename(target: RenameTarget) {
		renaming = target;
		renameText = target.current;
		renameOpen = true;
	}

	const renameTitle = $derived(
		renaming?.kind === 'label'
			? t('labels.renameLabelTitle')
			: renaming?.kind === 'value'
				? t('labels.renameValueTitle')
				: t('labels.renameTagTitle')
	);
	const mergeTarget = $derived.by(() => {
		if (renaming?.kind !== 'tag') return null;
		const to = renameText.trim().toLowerCase();
		if (!to || to === renaming.current.toLowerCase()) return null;
		return tagList.find((x) => x.tag.toLowerCase() === to) ?? null;
	});

	async function submitRename(e: SubmitEvent) {
		e.preventDefault();
		const target = renaming;
		const name = renameText.trim();
		if (!target || !name) return;
		const ok = await run(async () => {
			if (target.kind === 'label') await updateLabel(target.id, { name });
			else if (target.kind === 'value') await renameLabelValue(target.id, name);
			else {
				const n = await renameTag(target.current, name);
				toast.success(t('labels.tagRenamed', { count: n }));
			}
		}, 'labels.saveFailed');
		if (ok) renameOpen = false;
	}

	// ---- delete confirm (label / value / tag) ----
	type DeleteTarget = { kind: 'label' | 'value' | 'tag'; id: string; name: string; body: string };
	let deleting = $state<DeleteTarget | null>(null);
	let deleteOpen = $state(false);

	function ask(target: DeleteTarget) {
		deleting = target;
		deleteOpen = true;
	}

	async function askLabel(l: Label) {
		const n = valuesOf(l.id).length;
		const body = isNumberLabel(l)
			? t('labels.deleteNumberBody')
			: t('labels.deleteLabelBody', { count: n });
		ask({ kind: 'label', id: l.id, name: l.name, body });
	}

	async function askValue(v: LabelValue) {
		let n = 0;
		try {
			n = await countBooksWithValue(v.id);
		} catch (e) {
			console.error(e);
		}
		ask({ kind: 'value', id: v.id, name: v.name, body: t('labels.deleteValueBody', { count: n }) });
	}

	function askTag(x: { tag: string; count: number }) {
		ask({
			kind: 'tag',
			id: x.tag,
			name: x.tag,
			body: t('labels.deleteTagBody', { count: x.count })
		});
	}

	const deleteTitle = $derived(
		deleting
			? t(
					deleting.kind === 'label'
						? 'labels.deleteLabelTitle'
						: deleting.kind === 'value'
							? 'labels.deleteValueTitle'
							: 'labels.deleteTagTitle',
					{ name: deleting.name }
				)
			: ''
	);

	async function confirmDelete() {
		const target = deleting;
		if (!target) return;
		deleteOpen = false;
		await run(async () => {
			if (target.kind === 'label') await deleteLabel(target.id);
			else if (target.kind === 'value') await deleteLabelValue(target.id);
			else toast.success(t('labels.tagDeleted', { count: await deleteTag(target.id) }));
		}, 'labels.deleteFailed');
	}

	const countLabel = (n: number, one: string, many: string) =>
		n === 1 ? t(one) : t(many, { count: n });
</script>

<div class="flex flex-col gap-10">
	<header class="flex flex-col gap-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('labels.title')}
		</h1>
		<p class="text-sm text-muted-foreground">{t('labels.blurb')}</p>
	</header>

	<section class="flex flex-col gap-4">
		<Button class="self-start" onclick={openCreate}>
			<Plus class="size-4" />{t('labels.newLabel')}
		</Button>

		{#if labels.value === null}
			<!-- loading -->
		{:else if labelList.length === 0}
			<p class="py-6 text-sm text-muted-foreground">{t('labels.empty')}</p>
		{:else}
			<ul class="flex flex-col gap-3">
				{#each labelList as label, i (label.id)}
					{@const open = expanded.includes(label.id)}
					{@const vals = valuesOf(label.id)}
					<li class="rounded-lg border border-border bg-card">
						<div class="flex flex-wrap items-center gap-2 p-3">
							{#if isNumberLabel(label)}
								<span class="flex size-8 items-center justify-center text-muted-foreground">
									<Hash class="size-4" />
								</span>
							{:else}
								<Button
									variant="ghost"
									size="icon-sm"
									aria-expanded={open}
									aria-label={open
										? t('labels.collapse', { name: label.name })
										: t('labels.expand', { name: label.name })}
									onclick={() => toggle(label.id)}
								>
									{#if open}<ChevronDown class="size-4" />{:else}<ChevronRight
											class="size-4"
										/>{/if}
								</Button>
							{/if}
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{label.name}</p>
								<p class="text-xs text-muted-foreground">
									{isNumberLabel(label)
										? t('labels.numberKindNote')
										: countLabel(vals.length, 'labels.valuesCountOne', 'labels.valuesCount')}
								</p>
							</div>
							{#if isNumberLabel(label)}
								<select
									class="h-8 rounded-md border border-input bg-background px-2 text-sm"
									aria-label={`${label.name}: ${t('labels.summaryLabel')}`}
									value={label.summary ?? 'none'}
									onchange={(e) =>
										run(
											() =>
												updateLabel(label.id, {
													summary: e.currentTarget.value as NumberSummary
												}),
											'labels.saveFailed'
										)}
								>
									{#each SUMMARIES as sm (sm)}
										<option value={sm}>{t(summaryKey(sm))}</option>
									{/each}
								</select>
							{:else}
								<label class="flex items-center gap-2 text-sm">
									<Switch
										checked={label.multiple}
										onCheckedChange={(v) =>
											run(() => updateLabel(label.id, { multiple: v }), 'labels.saveFailed')}
									/>
									<span class="hidden sm:inline">{t('labels.multiple')}</span>
									<span class="sr-only sm:hidden">{t('labels.multiple')}</span>
								</label>
							{/if}
							<div class="flex items-center">
								<Button
									variant="ghost"
									size="icon-sm"
									disabled={i === 0}
									aria-label={t('labels.moveUp', { name: label.name })}
									onclick={() => move(i, -1)}
								>
									<ArrowUp class="size-4" />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									disabled={i === labelList.length - 1}
									aria-label={t('labels.moveDown', { name: label.name })}
									onclick={() => move(i, 1)}
								>
									<ArrowDown class="size-4" />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={t('labels.rename')}
									title={t('labels.rename')}
									onclick={() => openRename({ kind: 'label', id: label.id, current: label.name })}
								>
									<Pencil class="size-4" />
								</Button>
								<Button
									variant="ghost"
									size="icon-sm"
									aria-label={t('labels.delete')}
									title={t('labels.delete')}
									onclick={() => askLabel(label)}
								>
									<Trash2 class="size-4" />
								</Button>
							</div>
						</div>

						{#if open && !isNumberLabel(label)}
							<div class="flex flex-col gap-3 border-t border-border p-3">
								{#if vals.length === 0}
									<p class="text-sm text-muted-foreground">{t('labels.noValues')}</p>
								{:else}
									<ul class="flex flex-col">
										{#each vals as v (v.id)}
											<li class="flex items-center gap-2 py-1">
												<span class="min-w-0 flex-1 truncate text-sm">{v.name}</span>
												<Button
													variant="ghost"
													size="icon-sm"
													aria-label={t('labels.rename')}
													title={t('labels.rename')}
													onclick={() => openRename({ kind: 'value', id: v.id, current: v.name })}
												>
													<Pencil class="size-4" />
												</Button>
												<Button
													variant="ghost"
													size="icon-sm"
													aria-label={t('labels.delete')}
													title={t('labels.delete')}
													onclick={() => askValue(v)}
												>
													<Trash2 class="size-4" />
												</Button>
											</li>
										{/each}
									</ul>
								{/if}
								<form class="flex gap-2" onsubmit={(e) => addValue(e, label.id)}>
									<Input
										bind:value={newValues[label.id]}
										placeholder={t('labels.valuePlaceholder')}
										aria-label={t('labels.addValue')}
									/>
									<Button
										type="submit"
										variant="outline"
										disabled={!(newValues[label.id] ?? '').trim()}
									>
										{t('labels.addValue')}
									</Button>
								</form>
							</div>
						{/if}
					</li>
				{/each}
			</ul>
		{/if}
	</section>

	<section class="flex flex-col gap-4">
		<div class="flex flex-col gap-1">
			<h2 class="font-display text-2xl font-semibold tracking-tight">{t('labels.tags.title')}</h2>
			<p class="text-sm text-muted-foreground">{t('labels.tags.blurb')}</p>
		</div>
		{#if tags.value === null}
			<!-- loading -->
		{:else if tagList.length === 0}
			<p class="text-sm text-muted-foreground">{t('labels.tags.empty')}</p>
		{:else}
			<ul class="flex flex-col divide-y divide-border rounded-lg border border-border bg-card">
				{#each tagList as x (x.tag.toLowerCase())}
					<li class="flex items-center gap-2 px-3 py-2">
						<span class="min-w-0 flex-1 truncate text-sm font-medium">{x.tag}</span>
						<span class="text-xs text-muted-foreground tabular-nums">
							{countLabel(x.count, 'labels.tags.booksOne', 'labels.tags.books')}
						</span>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t('labels.rename')}
							title={t('labels.rename')}
							onclick={() => openRename({ kind: 'tag', id: x.tag, current: x.tag })}
						>
							<Pencil class="size-4" />
						</Button>
						<Button
							variant="ghost"
							size="icon-sm"
							aria-label={t('labels.delete')}
							title={t('labels.delete')}
							onclick={() => askTag(x)}
						>
							<Trash2 class="size-4" />
						</Button>
					</li>
				{/each}
			</ul>
		{/if}
	</section>
</div>

<Dialog.Root bind:open={createOpen}>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto">
		<form class="flex flex-col gap-5" onsubmit={addLabel}>
			<Dialog.Header>
				<Dialog.Title>{t('labels.newTitle')}</Dialog.Title>
			</Dialog.Header>
			<div class="flex flex-col gap-1.5">
				<label for="new-label-name" class="text-sm font-medium">{t('labels.nameField')}</label>
				<Input
					id="new-label-name"
					bind:value={newLabel}
					placeholder={t('labels.newLabelPlaceholder')}
				/>
			</div>
			<div class="flex flex-col gap-2" role="radiogroup" aria-label={t('labels.kind')}>
				<span class="text-sm font-medium">{t('labels.kind')}</span>
				{#each ['choice', 'number'] as const as k (k)}
					{@const on = newKind === k}
					<button
						type="button"
						role="radio"
						aria-checked={on}
						onclick={() => (newKind = k)}
						class={[
							'flex items-start gap-3 rounded-lg border p-3 text-left transition-colors',
							on ? 'border-primary bg-primary/10' : 'border-border hover:bg-accent'
						]}
					>
						<span
							class={[
								'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border',
								on ? 'border-primary' : 'border-muted-foreground'
							]}
						>
							{#if on}<span class="size-2 rounded-full bg-primary"></span>{/if}
						</span>
						<span class="flex flex-col gap-0.5">
							<span class="flex items-center gap-1.5 font-medium">
								{#if k === 'number'}<Hash class="size-4" />{/if}
								{k === 'number' ? t('labels.kindNumber') : t('labels.kindChoice')}
							</span>
							<span class="text-sm text-muted-foreground">
								{k === 'number' ? t('labels.numberHint') : t('labels.kindChoiceHint')}
							</span>
						</span>
					</button>
				{/each}
			</div>
			{#if newKind === 'choice'}
				<label class="flex items-center gap-3 text-sm">
					<Switch checked={newMultiple} onCheckedChange={(v) => (newMultiple = v)} />
					{t('labels.multiple')}
				</label>
			{:else}
				<div class="flex flex-col gap-1.5">
					<label for="new-label-summary" class="text-sm font-medium">
						{t('labels.summaryLabel')}
					</label>
					<select
						id="new-label-summary"
						class="h-9 rounded-md border border-input bg-background px-2 text-sm"
						bind:value={newSummary}
					>
						{#each SUMMARIES as sm (sm)}
							<option value={sm}>{t(summaryKey(sm))}</option>
						{/each}
					</select>
				</div>
			{/if}
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={() => (createOpen = false)}>
					{t('labels.cancel')}
				</Button>
				<Button type="submit" disabled={!newLabel.trim()}>{t('labels.create')}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root bind:open={renameOpen}>
	<Dialog.Content>
		<form class="flex flex-col gap-4" onsubmit={submitRename}>
			<Dialog.Header>
				<Dialog.Title>{renameTitle}</Dialog.Title>
			</Dialog.Header>
			<Input bind:value={renameText} aria-label={t('labels.nameField')} />
			{#if mergeTarget}
				<p class="text-sm text-muted-foreground">
					{t('labels.tagMergeNote', { name: mergeTarget.tag })}
				</p>
			{/if}
			<Dialog.Footer>
				<Button type="button" variant="outline" onclick={() => (renameOpen = false)}>
					{t('labels.cancel')}
				</Button>
				<Button type="submit" disabled={!renameText.trim()}>{t('labels.save')}</Button>
			</Dialog.Footer>
		</form>
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root bind:open={deleteOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{deleteTitle}</AlertDialog.Title>
			<AlertDialog.Description>{deleting?.body ?? ''}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('labels.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={confirmDelete}>{t('labels.delete')}</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
