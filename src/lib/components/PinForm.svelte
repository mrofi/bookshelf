<script lang="ts">
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import type { Snippet } from 'svelte';

	/** Asks for a PIN (4 to 8 digits); `onsubmit` returns an error to show, or null when done. */
	let {
		submitLabel,
		onsubmit,
		oncancel,
		extra,
		id = 'pin'
	}: {
		submitLabel: string;
		onsubmit: (pin: string) => Promise<string | null>;
		oncancel?: () => void;
		/** More buttons, e.g. Remove PIN. */
		extra?: Snippet;
		id?: string;
	} = $props();

	let pin = $state('');
	let error = $state('');
	let busy = $state(false);
	const valid = $derived(/^\d{4,8}$/.test(pin));

	async function submit(e: SubmitEvent) {
		e.preventDefault();
		if (busy) return;
		if (!valid) {
			error = t('profile.pinInvalid');
			return;
		}
		busy = true;
		error = '';
		try {
			error = (await onsubmit(pin)) ?? '';
			if (error) pin = '';
		} finally {
			busy = false;
		}
	}
</script>

<form class="flex flex-col gap-3" onsubmit={submit}>
	<div class="flex flex-col gap-1.5">
		<FieldLabel for={id}>{t('profile.pinLabel')}</FieldLabel>
		<Input
			{id}
			type="password"
			inputmode="numeric"
			autocomplete="off"
			maxlength={8}
			class="text-center text-2xl tracking-[0.5em]"
			bind:value={() => pin, (v) => (pin = v.replace(/\D/g, '').slice(0, 8))}
			aria-invalid={!!error}
			aria-describedby={error ? `${id}-error` : undefined}
		/>
		{#if error}<p id="{id}-error" class="text-sm text-destructive">{error}</p>{/if}
	</div>
	<div class="flex flex-wrap gap-2">
		{#if oncancel}
			<Button type="button" variant="outline" class="flex-1" onclick={oncancel}>
				{t('profile.cancel')}
			</Button>
		{/if}
		<Button type="submit" class="flex-1" disabled={busy || !pin}>{submitLabel}</Button>
	</div>
	{@render extra?.()}
</form>
