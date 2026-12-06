<script lang="ts">
	import { untrack } from 'svelte';
	import * as Popover from '#lib/components/ui/popover/index.js';
	import * as Command from '#lib/components/ui/command/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import ChevronsUpDown from '@lucide/svelte/icons/chevrons-up-down';
	import { CURRENCIES, parsePrice } from '#lib/currencies.js';
	import { i18n, t } from '#lib/i18n/index.svelte.js';

	let {
		price,
		currency,
		onchange
	}: {
		price: number | null;
		currency: string;
		onchange: (price: number | null, currency: string, valid: boolean) => void;
	} = $props();

	function show(p: number | null): string {
		if (p === null) return '';
		return i18n.locale === 'id' ? String(p).replace('.', ',') : String(p);
	}

	// Text is local so half-typed input like "12." is not clobbered by the parent.
	let text = $state(untrack(() => show(price)));
	let open = $state(false);
	const invalid = $derived(text.trim() !== '' && parsePrice(text, i18n.locale) === null);
	const code = $derived(currency || 'IDR');
	const options = $derived(CURRENCIES.includes(code) ? CURRENCIES : [code, ...CURRENCIES]);

	function emit(c: string) {
		const parsed = parsePrice(text, i18n.locale);
		// Empty text clears the price (valid, null); garbage is reported invalid.
		onchange(parsed, c, text.trim() === '' || parsed !== null);
	}
	function oninput() {
		emit(code);
	}
</script>

<div class="flex flex-col gap-1">
	<div class="flex gap-2">
		<Input
			type="text"
			inputmode="decimal"
			bind:value={text}
			{oninput}
			placeholder={t('book.form.pricePlaceholder')}
			aria-label={t('book.price')}
			aria-invalid={invalid}
			class="flex-1"
		/>
		<Popover.Root bind:open>
			<Popover.Trigger>
				{#snippet child({ props })}
					<Button
						{...props}
						variant="outline"
						role="combobox"
						aria-expanded={open}
						aria-label={t('book.currency')}
						class="w-28 justify-between"
					>
						{code}
						<ChevronsUpDown class="size-4 opacity-50" />
					</Button>
				{/snippet}
			</Popover.Trigger>
			<Popover.Content class="w-56 p-0" align="end">
				<Command.Root>
					<Command.Input placeholder={t('book.form.currencySearch')} />
					<Command.List>
						<Command.Empty>{t('book.form.currencyEmpty')}</Command.Empty>
						{#each options as c (c)}
							<Command.Item
								value={c}
								data-checked={c === code}
								onSelect={() => {
									open = false;
									emit(c);
								}}
							>
								{c}
							</Command.Item>
						{/each}
					</Command.List>
				</Command.Root>
			</Popover.Content>
		</Popover.Root>
	</div>
	{#if invalid}
		<p class="text-sm text-destructive">{t('book.form.priceInvalid')}</p>
	{/if}
</div>
