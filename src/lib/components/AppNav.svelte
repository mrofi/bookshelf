<script lang="ts">
	import { page } from '$app/state';
	import BookOpen from '@lucide/svelte/icons/book-open';
	import BookOpenCheck from '@lucide/svelte/icons/book-open-check';
	import Tags from '@lucide/svelte/icons/tags';
	import CopyCheck from '@lucide/svelte/icons/copy-check';
	import Settings from '@lucide/svelte/icons/settings';
	import { cn } from '#lib/utils.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import { live } from '#lib/db/live.svelte.js';
	import { peopleAndMe } from '#lib/people.js';
	import { appIcon } from '#lib/app-icon.svelte.js';

	const profile = live(peopleAndMe, null);
	const me = $derived(profile.value?.me);

	const items = [
		{ href: '/', labelKey: 'nav.library', icon: BookOpen },
		{ href: '/reading', labelKey: 'nav.reading', icon: BookOpenCheck },
		{ href: '/labels', labelKey: 'nav.labels', icon: Tags },
		{ href: '/duplicates', labelKey: 'nav.duplicates', icon: CopyCheck },
		{ href: '/settings', labelKey: 'nav.settings', icon: Settings }
	] as const;

	function isActive(href: string) {
		const path = page.url.pathname;
		return href === '/' ? path === '/' : path === href || path.startsWith(href + '/');
	}
</script>

<!-- Sidebar (md and up) -->
<aside
	class="fixed inset-y-0 left-0 z-30 hidden w-56 flex-col border-r border-sidebar-border bg-sidebar md:flex"
>
	<div class="flex items-center gap-2.5 px-5 pt-7 pb-6">
		{#if appIcon.small}
			<img src={appIcon.small} alt="" class="size-9 rounded-md shadow-sm" />
		{:else}
			<span
				class="flex size-9 items-center justify-center rounded-md bg-primary text-primary-foreground shadow-sm"
			>
				<BookOpen class="size-5" />
			</span>
		{/if}
		<span class="font-display text-xl font-semibold tracking-tight">Bookshelf</span>
	</div>
	<nav aria-label={t('nav.main')} class="flex flex-col gap-1 px-3">
		{#each items as item (item.href)}
			{@const active = isActive(item.href)}
			<a
				href={item.href}
				aria-current={active ? 'page' : undefined}
				class={cn(
					'flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
					active
						? 'bg-sidebar-accent text-sidebar-accent-foreground'
						: 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
				)}
			>
				<item.icon class="size-5" />
				{t(item.labelKey)}
			</a>
		{/each}
	</nav>
	{#if me}
		<a
			href="/profile"
			aria-current={isActive('/profile') ? 'page' : undefined}
			class={cn(
				'mx-3 mt-auto mb-5 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium transition-colors',
				isActive('/profile')
					? 'bg-sidebar-accent text-sidebar-accent-foreground'
					: 'text-muted-foreground hover:bg-sidebar-accent/60 hover:text-sidebar-foreground'
			)}
		>
			<PersonAvatar avatar={me.avatar} class="size-7" />
			<span class="truncate">{me.name}</span>
		</a>
	{/if}
</aside>

<!-- Bottom tab bar (below md) -->
<nav
	aria-label={t('nav.main')}
	class="fixed inset-x-0 bottom-0 z-30 border-t border-sidebar-border bg-sidebar/95 pb-[env(safe-area-inset-bottom)] backdrop-blur md:hidden"
>
	<ul class="grid grid-cols-5">
		{#each items as item (item.href)}
			{@const active = isActive(item.href)}
			<li>
				<a
					href={item.href}
					aria-current={active ? 'page' : undefined}
					class={cn(
						'flex flex-col items-center gap-1 py-2.5 text-[11px] font-medium transition-colors',
						active ? 'text-primary' : 'text-muted-foreground'
					)}
				>
					<item.icon class="size-5" />
					{t(item.labelKey)}
				</a>
			</li>
		{/each}
	</ul>
</nav>
