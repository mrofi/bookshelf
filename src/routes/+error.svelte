<script lang="ts">
	import { page } from '$app/state';
	import { Button } from '#lib/components/ui/button/index.js';
	import { t } from '#lib/i18n/index.svelte.js';

	const notFound = $derived(page.status === 404);
</script>

<div class="flex flex-col items-start gap-3 py-10">
	<h1 class="font-display text-2xl font-semibold">
		{notFound ? t('error.notFound') : t('error.title')}
	</h1>
	{#if !notFound}
		<p class="text-sm text-muted-foreground">{t('error.body')}</p>
		<pre
			class="w-full overflow-x-auto rounded-md bg-muted p-3 text-xs whitespace-pre-wrap">{page.status} · {page
				.error?.message}</pre>
	{/if}
	<div class="flex gap-2">
		<Button onclick={() => location.reload()}>{t('error.reload')}</Button>
		<Button variant="outline" href="/">{t('error.home')}</Button>
	</div>
</div>
