<script lang="ts">
	import { countAppCopies } from '#lib/db/tx-watch.js';
	import './layout.css';
	import { ModeWatcher } from 'mode-watcher';
	import { Toaster } from '#lib/components/ui/sonner/index.js';
	import AppNav from '#lib/components/AppNav.svelte';
	import UpdatePrompt from '#lib/components/UpdatePrompt.svelte';
	import ProfilePrompt from '#lib/components/ProfilePrompt.svelte';
	import { page } from '$app/state';
	import { onMount } from 'svelte';
	import { afterNavigate } from '$app/navigation';
	import { afterStartup, skipStartTiming } from '#lib/start-timing.js';
	import { initLocale, t } from '#lib/i18n/index.svelte.js';
	import { seedLabelsIfEmpty } from '#lib/db/labels.js';
	import { startLookupQueue } from '#lib/lookup/queue.js';
	import { requestPersist } from '#lib/storage.js';
	import { installer } from '#lib/install.svelte.js';
	import { initFamilySync, installFamilyHooks } from '#lib/sync/family.svelte.js';
	import { applyTheme, readTheme } from '#lib/theme.js';
	import { showAppIcon } from '#lib/app-icon.svelte.js';
	import type { LayoutProps } from './$types';
	import { diag } from '#lib/diagnostics.js';
	import { Button } from '#lib/components/ui/button/index.js';

	let { children }: LayoutProps = $props();

	const errorText = (e: unknown) =>
		e instanceof Error
			? `${e.name}: ${e.message}\n${(e.stack ?? '').split('\n').slice(1, 4).join('\n')}`
			: String(e);

	// Errors outside a page's rendering (event handlers, timers) go to the log too.
	if (typeof window !== 'undefined') {
		window.addEventListener('error', (e) => diag(`error: ${e.message}`));
		window.addEventListener('unhandledrejection', (e) => diag(`unhandled: ${errorText(e.reason)}`));
	}

	// Before anything writes, so every change to the library is noticed.
	installFamilyHooks();

	initLocale();
	// Before anything awaits: the browser's install event comes soon after load.
	installer.start();

	// Only the page the app opened on measures the start-up time.
	afterNavigate((nav) => {
		if (nav.from) skipStartTiming();
	});

	onMount(() => {
		countAppCopies();
		// app.html already painted these; this refreshes what it keeps for next time.
		applyTheme(readTheme());
		showAppIcon();
		// Re-asked on every start until granted (no-op once persisted; silent on Chromium).
		requestPersist().catch(() => {});
		// Knows at once whether this phone is in a family; the first sync waits for startup.
		initFamilySync(afterStartup()).catch(() => {});
		// Heavier work after the first screen has its data, so it doesn't hold that up.
		void afterStartup().then(() =>
			// Seed names use the locale active at first run.
			seedLabelsIfEmpty({ seller: t('labels.seedSeller'), category: t('labels.seedCategory') })
				.catch(() => {})
				.then(() => startLookupQueue())
				.catch(() => {})
		);
	});
</script>

<svelte:head>
	<title>Bookshelf</title>
</svelte:head>

<ModeWatcher />
<AppNav />

<div class="min-h-dvh pb-20 md:pb-0 md:pl-56">
	<main class="mx-auto w-full max-w-5xl px-5 py-8 md:px-10 md:py-12">
		<!-- A page that fails shows why (and is logged) instead of staying blank. -->
		<svelte:boundary onerror={(e) => diag(`page error at ${location.pathname}: ${errorText(e)}`)}>
			{@render children()}
			{#snippet failed(error, reset)}
				<div class="flex flex-col gap-3 rounded-xl border border-destructive/40 p-4">
					<h1 class="text-lg font-semibold">{t('app.pageFailed')}</h1>
					<pre class="overflow-x-auto text-xs whitespace-pre-wrap text-muted-foreground">{errorText(
							error
						)}</pre>
					<div class="flex gap-2">
						<Button onclick={() => location.reload()}>{t('app.reload')}</Button>
						<Button variant="outline" onclick={reset}>{t('app.tryAgain')}</Button>
					</div>
				</div>
			{/snippet}
		</svelte:boundary>
	</main>
</div>

<Toaster />
<UpdatePrompt />
<!-- Not on the terms page: visitors from a shared page read it without using the app. -->
{#if !page.url.pathname.startsWith('/terms')}<ProfilePrompt />{/if}
