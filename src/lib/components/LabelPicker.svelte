<script lang="ts">
	import * as Popover from '#lib/components/ui/popover/index.js';
	import * as Command from '#lib/components/ui/command/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
	import Plus from '@lucide/svelte/icons/plus';
	import Check from '@lucide/svelte/icons/check';
	import { toast } from 'svelte-sonner';
	import type { Label, LabelValue } from '#lib/db/schema.js';
	import { createLabelValue } from '#lib/db/labels.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		label,
		values,
		selected,
		onchange,
		showLabel = true
	}: {
		label: Label;
		values: LabelValue[];
		selected: string[];
		onchange: (ids: string[]) => void;
		/** false: the caller shows its own heading. */
		showLabel?: boolean;
	} = $props();

	let open = $state(false);
	let query = $state('');

	const names = $derived(
		selected.map((id) => values.find((v) => v.id === id)?.name).filter((n): n is string => !!n)
	);
	const q = $derived(query.trim());
	const canCreate = $derived(
		q !== '' && !values.some((v) => v.name.toLowerCase() === q.toLowerCase())
	);

	function toggle(id: string) {
		if (label.multiple) {
			onchange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
		} else {
			onchange(selected.includes(id) ? [] : [id]);
			open = false;
		}
	}

	async function create() {
		const name = q;
		try {
			const v = await createLabelValue(label.id, name);
			onchange(label.multiple ? [...selected, v.id] : [v.id]);
			query = '';
			if (!label.multiple) open = false;
		} catch {
			toast.error(t('book.form.labelCreateFailed'));
		}
	}
</script>

<div class="flex flex-col gap-1.5">
	{#if showLabel}<span class="text-sm font-medium">{label.name}</span>{/if}
	<Popover.Root bind:open onOpenChange={(o) => !o && (query = '')}>
		<Popover.Trigger>
			{#snippet child({ props })}
				<Button
					{...props}
					variant="outline"
					role="combobox"
					aria-expanded={open}
					aria-label={label.name}
					class="h-auto min-h-9 w-full justify-between"
				>
					{#if names.length}
						<span class="flex flex-wrap gap-1">
							{#each names as n (n)}<Badge variant="secondary">{n}</Badge>{/each}
						</span>
					{:else}
						<span class="font-normal text-muted-foreground">{t('book.form.labelChoose')}</span>
					{/if}
					<ChevronsUpDown class="size-4 shrink-0 opacity-50" />
				</Button>
			{/snippet}
		</Popover.Trigger>
		<Popover.Content class="w-72 p-0" align="start">
			<Command.Root shouldFilter>
				<Command.Input bind:value={query} placeholder={t('book.form.labelSearch')} />
				<Command.List>
					<Command.Empty class="py-3 text-center text-sm text-muted-foreground">
						{t('book.form.labelSearch')}
					</Command.Empty>
					{#each values as v (v.id)}
						<Command.Item value={v.name} onSelect={() => toggle(v.id)}>
							{v.name}
							{#if selected.includes(v.id)}<Check class="ml-auto size-4" />{/if}
						</Command.Item>
					{/each}
					{#if canCreate}
						<Command.Item value={`__create__${q}`} forceMount onSelect={create}>
							<Plus />
							{t('book.form.labelCreate', { text: q })}
						</Command.Item>
					{/if}
				</Command.List>
			</Command.Root>
		</Popover.Content>
	</Popover.Root>
</div>
