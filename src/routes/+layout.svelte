<script lang="ts">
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

	let { children }: LayoutProps = $props();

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
		{@render children()}
	</main>
</div>

<Toaster />
<UpdatePrompt />
<!-- Not on the terms page: visitors from a shared page read it without using the app. -->
{#if !page.url.pathname.startsWith('/terms')}<ProfilePrompt />{/if}
