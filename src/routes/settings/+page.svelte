<script lang="ts">
	import Users from '@lucide/svelte/icons/users';
	import { family } from '#lib/sync/family.svelte.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import AppearancePicker from '#lib/components/AppearancePicker.svelte';
	import { peopleAndMe } from '#lib/people.js';
	import AiSettings from '#lib/components/AiSettings.svelte';
	import InstallButton from '#lib/components/InstallButton.svelte';
	import { installer } from '#lib/install.svelte.js';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { setMode, userPrefersMode } from 'mode-watcher';
	import TriangleAlert from '@lucide/svelte/icons/triangle-alert';
	import Download from '@lucide/svelte/icons/download';
	import Upload from '@lucide/svelte/icons/upload';
	import Tags from '@lucide/svelte/icons/tags';
	import ShieldCheck from '@lucide/svelte/icons/shield-check';
	import { version } from '../../../package.json';
	import { version as build } from '$app/env';
	import { checkForUpdate } from '#lib/app-update.js';
	import { lastStartTiming } from '#lib/start-timing.js';
	import { clearDiagnostics, formatDiagnostics, readDiagnostics } from '#lib/diagnostics.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Badge } from '#lib/components/ui/badge/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { BackupError, importBackup, saveBackupToDevice } from '#lib/backup.js';
	import { CURRENCIES } from '#lib/currencies.js';
	import { listBooks } from '#lib/db/books.js';
	import { live } from '#lib/db/live.svelte.js';
	import { getSetting, setSetting } from '#lib/db/settings.js';
	import { formatDate, i18n, setLocale, t, type Locale } from '#lib/i18n/index.svelte.js';
	import { requestPersist, storageInfo } from '#lib/storage.js';
	import { retryPending } from '#lib/lookup/queue.js';
	import { testGoogleBooksKey, type KeyTestResult } from '#lib/lookup/providers.js';
	import {
		checkServer,
		getServer,
		normalizeServer,
		setServer,
		type ServerCheck
	} from '#lib/api-base.js';

	const DAY = 24 * 60 * 60 * 1000;
	const STALE_AFTER = 30 * DAY;

	const lastBackup = live<{ at: number | null } | null>(
		async () => ({ at: await getSetting<number | null>('lastBackupAt', null) }),
		null
	);
	const bookCount = live<number | null>(async () => (await listBooks()).length, null);
	const currency = live<string | null>(() => getSetting('defaultCurrency', 'IDR'), null);

	// ---- the server for /api/* (device-local; see #lib/api-base.ts) ----
	let serverInput = $state('');
	let savedServer = $state('');
	let serverBusy = $state<'test' | 'save' | null>(null);
	let serverTest = $state<ServerCheck | null>(null);
	onMount(() => {
		savedServer = serverInput = getServer();
	});
	function serverMessage(c: ServerCheck): string {
		if (c.ok) {
			const f = c.info.features;
			const list = [
				f.reviews && t('settings.serverFeatureReviews'),
				f.share && t('settings.serverFeatureShare'),
				f.family && t('settings.serverFeatureFamily')
			].filter(Boolean);
			return t('settings.serverWorks', {
				name: c.info.name || serverInput.trim() || location.host,
				version: c.info.apiVersion,
				features: list.length ? list.join(', ') : t('settings.serverNone')
			});
		}
		if (c.reason === 'invalid') return t('settings.serverInvalid');
		if (c.reason === 'unreachable') return t('settings.serverUnreachable');
		if (c.reason === 'version') return t('settings.serverVersion');
		return t('settings.serverNotBookshelf');
	}
	async function testServer() {
		if (serverBusy) return;
		serverBusy = 'test';
		serverTest = null;
		try {
			serverTest = await checkServer(serverInput);
		} finally {
			serverBusy = null;
		}
	}
	async function saveServer() {
		if (serverBusy || family.joined) return;
		const value = serverInput.trim();
		if (value && normalizeServer(value) === null) {
			serverTest = { ok: false, reason: 'invalid' };
			return;
		}
		serverBusy = 'save';
		try {
			// A server that doesn't answer the API is not kept.
			const check = await checkServer(value);
			serverTest = check;
			if (!check.ok) return;
			savedServer = serverInput = setServer(value);
			toast.success(savedServer ? t('settings.serverSaved') : t('settings.serverResetDone'));
		} finally {
			serverBusy = null;
		}
	}
	function resetServer() {
		if (family.joined) return;
		savedServer = serverInput = setServer(null);
		serverTest = null;
		toast.success(t('settings.serverResetDone'));
	}

	// ---- Google Books API key (device-local, never exported) ----
	let apiKey = $state('');
	let savedApiKey = $state('');
	let savingKey = $state(false);
	onMount(async () => {
		savedApiKey = apiKey = await getSetting<string>('googleBooksApiKey', '');
	});
	let testingKey = $state(false);
	let keyTest = $state<KeyTestResult | null>(null);
	async function testApiKey() {
		if (testingKey || !apiKey.trim()) return;
		testingKey = true;
		keyTest = null;
		try {
			keyTest = await testGoogleBooksKey(apiKey.trim());
		} finally {
			testingKey = false;
		}
	}
	async function saveApiKey() {
		if (savingKey) return;
		savingKey = true;
		const value = apiKey.trim();
		try {
			await setSetting('googleBooksApiKey', value);
			savedApiKey = apiKey = value;
			toast.success(value ? t('settings.googleKeySaved') : t('settings.googleKeyCleared'));
			if (value) retryPending().catch(() => {});
		} catch (e) {
			console.error(e);
			toast.error(t('labels.saveFailed'));
		} finally {
			savingKey = false;
		}
	}

	const backupDue = $derived.by(() => {
		if (lastBackup.value === null || bookCount.value === null || bookCount.value < 1) return false;
		const at = lastBackup.value.at;
		return at === null || Date.now() - at > STALE_AFTER;
	});

	let info = $state<{ usage: number; quota: number; persisted: boolean } | null>(null);
	async function refreshInfo() {
		info = await storageInfo();
	}
	onMount(() => void refreshInfo());

	let persisting = $state(false);
	async function askPersist() {
		if (persisting) return;
		persisting = true;
		try {
			const r = await requestPersist();
			if (r === 'granted') toast.success(t('settings.persistGranted'));
			else if (r === 'denied') toast.info(t('settings.persistDenied'));
			else toast.error(t('settings.persistUnsupported'));
		} finally {
			persisting = false;
			void refreshInfo();
		}
	}

	function formatBytes(n: number): string {
		if (n < 1024) return `${n} B`;
		const units = ['KB', 'MB', 'GB', 'TB'];
		let v = n;
		let i = -1;
		do {
			v /= 1024;
			i++;
		} while (v >= 1024 && i < units.length - 1);
		return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
	}

	const themeChoices = [
		['light', 'settings.themeLight'],
		['dark', 'settings.themeDark'],
		['system', 'settings.themeSystem']
	] as const;

	async function changeCurrency(code: string) {
		try {
			await setSetting('defaultCurrency', code);
		} catch (e) {
			console.error(e);
			toast.error(t('labels.saveFailed'));
		}
	}

	// ---- export ----
	let exporting = $state(false);
	async function exportBackup() {
		if (exporting) return;
		exporting = true;
		try {
			await saveBackupToDevice();
			toast.success(t('settings.exported'));
		} catch (e) {
			console.error(e);
			toast.error(t('settings.exportFailed'));
		} finally {
			exporting = false;
		}
	}

	// ---- import ----
	let file = $state<File | null>(null);
	let mode = $state<'merge' | 'replace'>('merge');
	let importing = $state(false);
	let confirmOpen = $state(false);
	let fileInput = $state<HTMLInputElement>();

	function onFile(e: Event) {
		file = (e.currentTarget as HTMLInputElement).files?.[0] ?? null;
		// An empty library (e.g. a new device) has nothing to merge with: default to Replace
		// so its freshly seeded labels don't end up next to the backup's.
		if (file) mode = bookCount.value === 0 ? 'replace' : 'merge';
	}

	function startImport() {
		if (!file || importing) return;
		if (mode === 'replace') confirmOpen = true;
		else void runImport();
	}

	async function runImport() {
		const f = file;
		if (!f || importing) return;
		confirmOpen = false;
		importing = true;
		try {
			const r = await importBackup(f, mode);
			toast.success(t('settings.importDone', { books: r.books, photos: r.photos }));
			file = null;
			if (fileInput) fileInput.value = '';
			void refreshInfo();
			// Restored books may still be waiting for a metadata lookup or a cover.
			retryPending().catch(() => {});
		} catch (e) {
			console.error(e);
			toast.error(
				e instanceof BackupError ? t(`settings.backupError.${e.code}`) : t('settings.importFailed')
			);
		} finally {
			importing = false;
		}
	}

	let updating = $state(false);
	async function updateNow() {
		if (updating) return;
		updating = true;
		try {
			const r = await checkForUpdate(build, { auto: false });
			if (r === 'latest') toast.success(t('settings.updateLatest'));
			else if (r === 'offline') toast.error(t('settings.updateOffline'));
		} finally {
			updating = false;
		}
	}

	const startTiming = lastStartTiming();
	let diagText = $state(formatDiagnostics(readDiagnostics()));
	async function copyDiagnostics() {
		try {
			await navigator.clipboard.writeText(diagText);
			toast.success(t('settings.diagCopied'));
		} catch {
			toast.error(t('settings.diagCopyFailed'));
		}
	}
	function clearDiag() {
		clearDiagnostics();
		diagText = '';
	}

	const profile = live(peopleAndMe, null);
</script>

<div class="flex max-w-2xl flex-col gap-10">
	<header class="flex flex-col gap-1">
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('settings.title')}
		</h1>
		<p class="text-sm text-muted-foreground">{t('settings.blurb')}</p>
	</header>

	<section class="flex items-center gap-3 rounded-xl border bg-card p-4">
		<PersonAvatar avatar={profile.value?.me?.avatar} class="size-10" />
		<div class="min-w-0 flex-1">
			<h2 class="truncate font-semibold">{profile.value?.me?.name ?? t('profile.card')}</h2>
			<p class="text-sm text-muted-foreground">{t('profile.cardBody')}</p>
		</div>
		<Button variant="outline" href="/profile">{t('profile.edit')}</Button>
	</section>

	<section class="flex items-center gap-3 rounded-xl border bg-card p-4">
		<Users class="size-6 shrink-0 text-primary" />
		<div class="min-w-0 flex-1">
			<h2 class="font-semibold">{t('family.title')}</h2>
			<p class="text-sm text-muted-foreground">{t('family.settingsBlurb')}</p>
		</div>
		<Button variant="outline" href="/family">
			{family.joined ? t('family.settingsManage') : t('family.settingsOpen')}
		</Button>
	</section>

	<section class="flex items-center gap-3 rounded-xl border bg-card p-4">
		<Tags class="size-6 shrink-0 text-primary" />
		<div class="min-w-0 flex-1">
			<h2 class="font-semibold">{t('nav.labels')}</h2>
			<p class="text-sm text-muted-foreground">{t('settings.labelsBlurb')}</p>
		</div>
		<Button variant="outline" href="/labels">{t('settings.labelsOpen')}</Button>
	</section>

	<section class="flex flex-col gap-4">
		<h2 class="font-display text-xl font-semibold">{t('settings.appearance')}</h2>

		<div class="flex flex-col gap-1.5">
			<label for="locale" class="text-sm font-medium">{t('settings.language')}</label>
			<select
				id="locale"
				value={i18n.locale}
				onchange={(e) => setLocale(e.currentTarget.value as Locale)}
				class="h-10 max-w-xs rounded-md border border-input bg-background px-2 text-sm"
			>
				<option value="en">English</option>
				<option value="id">Bahasa Indonesia</option>
			</select>
		</div>

		<div class="flex flex-col gap-1.5">
			<span id="theme-label" class="text-sm font-medium">{t('settings.theme')}</span>
			<div role="group" aria-labelledby="theme-label" class="flex gap-2">
				{#each themeChoices as [value, key] (value)}
					<Button
						variant={userPrefersMode.current === value ? 'secondary' : 'outline'}
						aria-pressed={userPrefersMode.current === value}
						onclick={() => setMode(value)}
					>
						{t(key)}
					</Button>
				{/each}
			</div>
		</div>

		<AppearancePicker />

		<div class="flex flex-col gap-1.5">
			<label for="currency" class="text-sm font-medium">{t('settings.defaultCurrency')}</label>
			<select
				id="currency"
				value={currency.value ?? 'IDR'}
				disabled={currency.value === null}
				onchange={(e) => changeCurrency(e.currentTarget.value)}
				class="h-10 max-w-xs rounded-md border border-input bg-background px-2 text-sm"
			>
				{#each CURRENCIES as c (c)}
					<option value={c}>{c}</option>
				{/each}
			</select>
			<p class="text-xs text-muted-foreground">{t('settings.defaultCurrencyHint')}</p>
		</div>
	</section>

	<section class="flex flex-col gap-3">
		<h2 class="font-display text-xl font-semibold">{t('settings.lookups')}</h2>
		<form
			class="flex flex-col gap-1.5"
			onsubmit={(e) => {
				e.preventDefault();
				void saveApiKey();
			}}
		>
			<label for="google-key" class="text-sm font-medium">{t('settings.googleKey')}</label>
			<div class="flex max-w-md gap-2">
				<input
					id="google-key"
					type="password"
					autocomplete="off"
					spellcheck="false"
					bind:value={apiKey}
					class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm"
				/>
				<Button
					type="submit"
					variant="outline"
					disabled={savingKey || apiKey.trim() === savedApiKey}
				>
					{t('settings.googleKeySave')}
				</Button>
				<Button
					type="button"
					variant="ghost"
					onclick={testApiKey}
					disabled={testingKey || !apiKey.trim()}
					aria-busy={testingKey}
				>
					{testingKey ? t('settings.googleKeyTesting') : t('settings.googleKeyTest')}
				</Button>
			</div>
			{#if keyTest}
				<p
					role="status"
					class={[
						'text-sm break-words',
						keyTest.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'
					]}
				>
					{keyTest.ok
						? t('settings.googleKeyWorks')
						: t('settings.googleKeyFailed', { message: keyTest.message })}
				</p>
			{/if}
			<p class="text-xs text-muted-foreground">
				{t('settings.googleKeyHint')}
				<a
					href="https://github.com/mrofi/bookshelf#google-books-api-key"
					target="_blank"
					rel="noopener noreferrer"
					class="underline underline-offset-2"
				>
					{t('settings.googleKeyHelp')}
				</a>
			</p>
		</form>
	</section>

	<section class="flex flex-col gap-3">
		<h2 class="font-display text-xl font-semibold">{t('settings.server')}</h2>
		<form
			class="flex flex-col gap-1.5"
			onsubmit={(e) => {
				e.preventDefault();
				void saveServer();
			}}
		>
			<label for="server" class="text-sm font-medium">{t('settings.serverLabel')}</label>
			<div class="flex max-w-md gap-2">
				<input
					id="server"
					type="url"
					inputmode="url"
					autocomplete="off"
					autocapitalize="off"
					spellcheck="false"
					placeholder={t('settings.serverPlaceholder')}
					disabled={family.joined}
					bind:value={serverInput}
					class="h-10 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm disabled:opacity-60"
				/>
				<Button
					type="submit"
					variant="outline"
					disabled={!!serverBusy || family.joined || serverInput.trim() === savedServer}
				>
					{t('settings.serverSave')}
				</Button>
				<Button
					type="button"
					variant="ghost"
					onclick={testServer}
					disabled={!!serverBusy}
					aria-busy={serverBusy === 'test'}
				>
					{serverBusy === 'test' ? t('settings.serverTesting') : t('settings.serverTest')}
				</Button>
			</div>
			{#if serverTest}
				<p
					role="status"
					class={[
						'text-sm break-words',
						serverTest.ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'
					]}
				>
					{serverMessage(serverTest)}
				</p>
			{/if}
			{#if family.joined}
				<p class="text-xs text-muted-foreground">{t('settings.serverInFamily')}</p>
			{:else if savedServer}
				<Button type="button" variant="link" class="self-start px-0" onclick={resetServer}>
					{t('settings.serverReset')}
				</Button>
			{/if}
			<p class="text-xs text-muted-foreground">
				{t('settings.serverHint')}
				{t('settings.serverSharedNote')}
				<a href="/docs/api/" target="_blank" rel="noopener" class="underline underline-offset-2">
					{t('settings.serverDocs')}
				</a>
			</p>
		</form>
	</section>

	{#if installer.available}
		<section class="flex flex-col gap-3">
			<h2 class="font-display text-xl font-semibold">{t('pwa.installTitle')}</h2>
			<p class="text-sm text-muted-foreground">{t('pwa.installHint')}</p>
			<div><InstallButton /></div>
		</section>
	{/if}

	<AiSettings />

	<section class="flex flex-col gap-3">
		<h2 class="font-display text-xl font-semibold">{t('settings.storage')}</h2>
		{#if info}
			<p class="text-sm">
				{info.quota > 0
					? t('settings.storageUsage', {
							used: formatBytes(info.usage),
							quota: formatBytes(info.quota)
						})
					: t('settings.storageUnknown')}
			</p>
			<p class="text-sm text-muted-foreground">
				{info.persisted ? t('settings.persisted') : t('settings.notPersisted')}
			</p>
			{#if !info.persisted}
				<div>
					<Button variant="outline" size="sm" onclick={askPersist} disabled={persisting}>
						<ShieldCheck class="size-4" />{t('settings.requestPersist')}
					</Button>
				</div>
			{/if}
		{/if}
	</section>

	<section class="flex flex-col gap-4">
		<div class="flex flex-wrap items-center gap-3">
			<h2 class="font-display text-xl font-semibold">{t('settings.backup')}</h2>
			{#if backupDue}
				<Badge variant="destructive" class="gap-1">
					<TriangleAlert class="size-3" />{t('settings.backupDue')}
				</Badge>
			{/if}
		</div>
		{#if lastBackup.value !== null}
			<p class="text-sm text-muted-foreground">
				{lastBackup.value.at === null
					? t('settings.neverBackedUp')
					: t('settings.lastBackup', { date: formatDate(lastBackup.value.at) })}
			</p>
		{/if}

		<div>
			<Button onclick={exportBackup} disabled={exporting}>
				<Download class="size-4" />{exporting ? t('settings.exporting') : t('settings.export')}
			</Button>
		</div>

		<div class="flex flex-col gap-3 rounded-lg border border-border bg-card p-4">
			<h3 class="font-medium">{t('settings.import')}</h3>
			<div class="flex flex-wrap items-center gap-3">
				<input
					bind:this={fileInput}
					type="file"
					accept=".zip,application/zip"
					aria-label={t('settings.importChoose')}
					disabled={importing}
					onchange={onFile}
					class="text-sm file:mr-3 file:rounded-md file:border file:border-input file:bg-background file:px-3 file:py-1.5 file:text-sm"
				/>
			</div>
			{#if file}
				<fieldset class="flex flex-col gap-2" disabled={importing}>
					<legend class="sr-only">{t('settings.import')}</legend>
					<label class="flex items-start gap-2 text-sm">
						<input type="radio" name="import-mode" value="merge" bind:group={mode} class="mt-1" />
						<span>
							<span class="font-medium">{t('settings.importMerge')}</span><br />
							<span class="text-muted-foreground">{t('settings.importMergeHint')}</span>
						</span>
					</label>
					<label class="flex items-start gap-2 text-sm">
						<input type="radio" name="import-mode" value="replace" bind:group={mode} class="mt-1" />
						<span>
							<span class="font-medium">{t('settings.importReplace')}</span><br />
							<span class="text-muted-foreground">{t('settings.importReplaceHint')}</span>
						</span>
					</label>
				</fieldset>
				<div>
					<Button
						variant="outline"
						onclick={startImport}
						disabled={importing}
						aria-busy={importing}
					>
						<Upload class="size-4" />{importing ? t('settings.importing') : t('settings.import')}
					</Button>
				</div>
			{/if}
		</div>
	</section>

	<section class="flex flex-col gap-1">
		<h2 class="font-display text-xl font-semibold">{t('settings.about')}</h2>
		<p class="text-sm text-muted-foreground">
			{t('settings.version', { version })} · {t('settings.build', {
				build: new Date(Number(build)).toLocaleString()
			})}
		</p>
		<details class="text-sm">
			<summary class="cursor-pointer text-muted-foreground">{t('settings.diagnostics')}</summary>
			<div class="mt-2 flex flex-col gap-2">
				<p class="text-xs text-muted-foreground">{t('settings.diagHint')}</p>
				<pre
					class="max-h-64 overflow-auto rounded-md border border-border bg-muted p-2 text-xs whitespace-pre-wrap">{diagText ||
						t('settings.diagEmpty')}</pre>
				<div class="flex gap-2">
					<Button variant="outline" size="sm" onclick={copyDiagnostics} disabled={!diagText}>
						{t('settings.diagCopy')}
					</Button>
					<Button variant="ghost" size="sm" onclick={clearDiag} disabled={!diagText}>
						{t('settings.diagClear')}
					</Button>
				</div>
			</div>
		</details>
		{#if startTiming}
			<p class="text-sm text-muted-foreground">
				{t('settings.startTiming', {
					seconds: (startTiming.ms / 1000).toFixed(1),
					when: new Date(startTiming.at).toLocaleString()
				})}
			</p>
		{/if}
		<p class="text-sm">
			<a
				href="https://github.com/mrofi/bookshelf"
				target="_blank"
				rel="noopener noreferrer"
				class="underline underline-offset-2"
			>
				{t('settings.source')}
			</a>
		</p>
		<div>
			<Button
				variant="outline"
				size="sm"
				onclick={updateNow}
				disabled={updating}
				aria-busy={updating}
			>
				{updating ? t('settings.updateChecking') : t('settings.updateCheck')}
			</Button>
		</div>
	</section>
</div>

<AlertDialog.Root bind:open={confirmOpen}>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>{t('settings.importReplaceTitle')}</AlertDialog.Title>
			<AlertDialog.Description>{t('settings.importReplaceBody')}</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('settings.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action onclick={runImport}>
				{t('settings.importReplaceConfirm')}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
