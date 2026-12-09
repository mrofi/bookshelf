<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { mode } from 'mode-watcher';
	import { Button } from '#lib/components/ui/button/index.js';
	import AppIconArt, { APP_ICONS } from '#lib/components/AppIconArt.svelte';
	import { AVATAR_COLORS } from '#lib/people.js';
	import { applyTheme, readTheme, swatch, THEME_IDS, type ThemeChoice } from '#lib/theme.js';
	import {
		appIcon,
		IconFailed,
		renderImageIcon,
		renderSymbolIcon,
		resetAppIcon,
		setAppIcon
	} from '#lib/app-icon.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import { cn } from '#lib/utils.js';
	import Check from '@lucide/svelte/icons/check';
	import Shuffle from '@lucide/svelte/icons/shuffle';
	import ImageIcon from '@lucide/svelte/icons/image';
	import Palette from '@lucide/svelte/icons/palette';

	// ---- colour theme ----
	const initial = readTheme();
	let theme = $state<ThemeChoice>(initial);
	let customColor = $state(initial.id === 'custom' ? initial.color : '#2563eb');
	let colorInput = $state<HTMLInputElement | null>(null);
	const dark = $derived(mode.current === 'dark');

	function pick(c: ThemeChoice) {
		theme = c;
		applyTheme(c);
	}
	function choiceFor(id: (typeof THEME_IDS)[number]): ThemeChoice {
		return id === 'custom' ? { id, color: customColor } : ({ id } as ThemeChoice);
	}

	// ---- app icon ----
	const pickOne = <T,>(list: readonly T[], not?: T) => {
		const from = list.filter((x) => x !== not);
		return from[Math.floor(Math.random() * from.length)]!;
	};
	/** A suggestion shown next to the current icon until it is used. */
	let candidate = $state<{ icon: string; color: string } | null>(null);
	let candidateEl = $state<HTMLElement | null>(null);
	let busy = $state(false);
	let fileInput = $state<HTMLInputElement | null>(null);

	function shuffle() {
		const prev = candidate ?? (appIcon.choice.kind === 'icon' ? appIcon.choice : null);
		candidate = {
			icon: pickOne(APP_ICONS, prev?.icon),
			color: pickOne(AVATAR_COLORS, prev?.color)
		};
	}

	async function done(p: Promise<{ homeScreen: boolean }>) {
		busy = true;
		try {
			const { homeScreen } = await p;
			toast.success(homeScreen ? t('settings.appIconSaved') : t('settings.appIconLocal'));
			candidate = null;
		} catch (e) {
			console.error(e);
			toast.error(t('settings.appIconFailed'));
		} finally {
			busy = false;
		}
	}

	function useCandidate() {
		const c = candidate;
		const svg = candidateEl?.querySelector('svg');
		if (!c || !svg) return;
		void done(
			renderSymbolIcon(svg, c.color).then((png) => setAppIcon(png, { kind: 'icon', ...c }))
		);
	}

	function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		void done(
			renderImageIcon(file)
				.then((png) => setAppIcon(png, { kind: 'image' }))
				.catch((err) => {
					throw err instanceof IconFailed ? err : new IconFailed('image');
				})
		);
	}
</script>

<div class="flex flex-col gap-2">
	<span id="color-theme-label" class="text-sm font-medium">{t('settings.colorTheme')}</span>
	<div
		role="radiogroup"
		aria-labelledby="color-theme-label"
		class="grid grid-cols-4 gap-2 sm:grid-cols-8"
	>
		{#each THEME_IDS as id (id)}
			{@const c = choiceFor(id)}
			{@const sw = swatch(c, dark ? 'dark' : 'light')}
			{@const on = theme.id === id}
			<button
				type="button"
				role="radio"
				aria-checked={on}
				class={cn(
					'flex flex-col items-center gap-1.5 rounded-lg border p-2 text-xs transition-colors',
					on ? 'border-primary ring-2 ring-primary/30' : 'border-border hover:bg-accent'
				)}
				onclick={() => {
					if (id === 'custom') colorInput?.click();
					pick(c);
				}}
			>
				<span
					class="relative flex size-9 items-center justify-center overflow-hidden rounded-full ring-1 ring-border"
					style:background={`linear-gradient(135deg, ${sw.background} 50%, ${sw.primary} 50%)`}
				>
					{#if id === 'custom' && !on}<Palette class="size-4 text-foreground/70" />{/if}
					{#if on}
						<span
							class="flex size-5 items-center justify-center rounded-full bg-background/80 text-foreground"
						>
							<Check class="size-3.5" strokeWidth={3} />
						</span>
					{/if}
				</span>
				<span class="truncate">{t(`settings.themeNames.${id}`)}</span>
			</button>
		{/each}
	</div>
	<input
		bind:this={colorInput}
		type="color"
		class="sr-only"
		aria-label={t('settings.customColor')}
		bind:value={customColor}
		oninput={() => pick({ id: 'custom', color: customColor })}
	/>
	{#if theme.id === 'custom'}
		<Button variant="outline" size="sm" class="self-start" onclick={() => colorInput?.click()}>
			<span class="size-4 rounded-full ring-1 ring-border" style:background={customColor}></span>
			{t('settings.customColor')}
		</Button>
	{/if}
</div>

<div class="flex flex-col gap-2">
	<span class="text-sm font-medium">{t('settings.appIcon')}</span>
	<div class="flex flex-wrap items-center gap-4">
		<span class="flex flex-col items-center gap-1 text-xs text-muted-foreground">
			{#if appIcon.small}
				<img src={appIcon.small} alt="" class="size-16 rounded-2xl shadow-sm" />
			{:else}
				<img src="/icons/icon-192.png" alt="" class="size-16 rounded-2xl shadow-sm" />
			{/if}
			{t('settings.appIconCurrent')}
		</span>
		{#if candidate}
			<span class="flex flex-col items-center gap-1 text-xs text-muted-foreground">
				<AppIconArt
					bind:ref={candidateEl}
					icon={candidate.icon}
					color={candidate.color}
					class="size-16 rounded-2xl shadow-sm"
				/>
				{t('settings.appIconCandidate')}
			</span>
		{/if}
	</div>
	<div class="flex flex-wrap gap-2">
		<Button variant="outline" size="sm" disabled={busy} onclick={shuffle}>
			<Shuffle />{t('settings.appIconShuffle')}
		</Button>
		{#if candidate}
			<Button size="sm" disabled={busy} onclick={useCandidate}>{t('settings.appIconUse')}</Button>
		{/if}
		<Button variant="outline" size="sm" disabled={busy} onclick={() => fileInput?.click()}>
			<ImageIcon />{t('settings.appIconPicture')}
		</Button>
		{#if appIcon.choice.kind !== 'default'}
			<Button
				variant="ghost"
				size="sm"
				disabled={busy}
				onclick={() => {
					resetAppIcon();
					candidate = null;
				}}
			>
				{t('settings.appIconDefault')}
			</Button>
		{/if}
		<input bind:this={fileInput} type="file" accept="image/*" class="hidden" onchange={onFile} />
	</div>
	<p class="text-xs text-muted-foreground">{t('settings.appIconHint')}</p>
</div>
