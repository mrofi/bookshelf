<script lang="ts">
	import type { Component } from 'svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		title,
		blurb,
		icon: Icon
	}: { title: string; blurb: string; icon: Component<{ class?: string }> } = $props();
</script>

<header class="mb-10">
	<h1 class="font-display text-4xl font-semibold tracking-tight md:text-5xl">{title}</h1>
	<p class="mt-2 text-muted-foreground">{blurb}</p>
</header>

<div
	class="flex flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/60 px-6 py-20 text-center"
>
	<span
		class="flex size-14 items-center justify-center rounded-full bg-accent text-accent-foreground"
	>
		<Icon class="size-7" />
	</span>
	<p class="font-display text-xl">{t('common.comingSoon')}</p>
	<p class="max-w-xs text-sm text-muted-foreground">{t('common.emptyShelf')}</p>
</div>
