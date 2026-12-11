<script lang="ts">
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { toast } from 'svelte-sonner';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import { live } from '#lib/db/live.svelte.js';
	import { listBooks } from '#lib/db/books.js';
	import type { Book } from '#lib/db/schema.js';
	import { formatDate, i18n, t } from '#lib/i18n/index.svelte.js';
	import {
		changeInvite,
		createFamily,
		family,
		FamilyFailed,
		inviteFromHash,
		serverFromHash,
		inviteLink,
		joinFamily,
		leaveFamily,
		syncNow,
		canManageFamily,
		claimOwner,
		inviteInfo,
		refreshFamily,
		renameFamily,
		removeMember,
		setMemberRole
	} from '#lib/sync/family.svelte.js';
	import type { MemberInfo, Role } from '#lib/family-sync.js';
	import Crown from '@lucide/svelte/icons/crown';
	import Users from '@lucide/svelte/icons/users';
	import Smartphone from '@lucide/svelte/icons/smartphone';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import { peopleAndMe, type Person } from '#lib/people.js';
	import Copy from '@lucide/svelte/icons/copy';
	import Share2 from '@lucide/svelte/icons/share-2';
	import RefreshCw from '@lucide/svelte/icons/refresh-cw';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';

	const books = live<Book[]>(listBooks, []);
	const profile = live(peopleAndMe, {
		people: [] as Person[],
		me: undefined as Person | undefined
	});
	const personOf = (m: MemberInfo) => profile.value.people.find((p) => p.id === m.personId);
	/** Phones: this one first, then the owner, managers, members. */
	const phones = $derived(
		[...family.members].sort(
			(a, b) =>
				Number(b.id === family.memberId) - Number(a.id === family.memberId) ||
				ROLE_ORDER[a.role] - ROLE_ORDER[b.role] ||
				a.createdAt - b.createdAt
		)
	);
	const ROLE_ORDER: Record<Role, number> = { owner: 0, manager: 1, member: 2 };
	/** People no phone is using (young children, say). */
	const withoutPhone = $derived(
		profile.value.people.filter((p) => !family.members.some((m) => m.personId === p.id))
	);
	const manager = $derived(family.joined && family.role !== null && family.role !== 'member');

	async function act(f: () => Promise<void>, done?: string) {
		try {
			await f();
			if (done) toast.success(done);
		} catch (e) {
			toast.error(failure(e));
		}
	}

	/** You first, then people with a phone (most recently active first), then the rest. */
	const members = $derived(
		[...profile.value.people].sort(
			(a, b) =>
				Number(b.id === profile.value.me?.id) - Number(a.id === profile.value.me?.id) ||
				(b.seenAt ?? 0) - (a.seenAt ?? 0) ||
				a.createdAt - b.createdAt
		)
	);

	/** An invite opened on this phone: `/family#join=<token>`. */
	let invite = $state<string | null>(null);
	/** The server the invite link names ('' for the app's own). */
	let inviteServer = $state('');
	let link = $state('');
	let busy = $state<'create' | 'join' | 'rotate' | 'leave' | null>(null);
	let confirm = $state<'rotate' | 'leave' | { remove: string; name: string } | null>(null);
	const canShare = typeof navigator !== 'undefined' && 'share' in navigator;

	/**
	 * Kept for this visit until joined or cancelled: the app may reload itself right after
	 * opening (a new version), and the secret is taken out of the address once read.
	 */
	const INVITE_KEY = 'bookshelf:pendingInvite';
	function setInvite(v: string | null, server = '') {
		invite = v;
		inviteServer = v ? server : '';
		try {
			if (v) sessionStorage.setItem(INVITE_KEY, v);
			else sessionStorage.removeItem(INVITE_KEY);
			if (v && server) sessionStorage.setItem(`${INVITE_KEY}:server`, server);
			else sessionStorage.removeItem(`${INVITE_KEY}:server`);
		} catch {
			// private mode: this page only
		}
	}
	function readInvite() {
		const fromLink = inviteFromHash(location.hash);
		const linkServer = serverFromHash(location.hash);
		// The secret stays out of history once read.
		if (location.hash) history.replaceState(history.state, '', location.pathname);
		let kept: string | null = null;
		let keptServer = '';
		try {
			kept = sessionStorage.getItem(INVITE_KEY);
			keptServer = sessionStorage.getItem(`${INVITE_KEY}:server`) ?? '';
		} catch {
			// ignore
		}
		if (fromLink) setInvite(fromLink, linkServer);
		else if (kept) setInvite(kept, keptServer);
	}

	onMount(() => {
		readInvite();
		// A link opened while this page is already showing changes only the #part.
		window.addEventListener('hashchange', readInvite);
		return () => window.removeEventListener('hashchange', readInvite);
	});

	$effect(() => {
		// Again when the role is known: members don't get the link.
		void family.role;
		if (family.joined) void inviteLink().then((l) => (link = l));
		else link = '';
	});
	onMount(() => {
		if (family.joined) refreshFamily().catch(() => {});
	});

	function failure(e: unknown): string {
		const code = e instanceof FamilyFailed ? e.code : '';
		if (code === 'offline' || code === 'network') return t('family.offline');
		if (code === 'forbidden') return t('family.badInvite');
		if (code === 'not-allowed') return t('family.notAllowed');
		if (code === 'has-owner') return t('family.hasOwner');
		if (code === 'daily-limit') return t('family.limit');
		if (code === 'challenge-failed' || code === 'challenge-required') return t('family.challenge');
		return t('family.failed');
	}

	/** The name a new family gets (editable before creating). */
	let newName = $state('');
	let newNameTouched = false;
	$effect(() => {
		const me = profile.value.me?.name;
		if (!newNameTouched) newName = me ? t('family.defaultName', { name: me }) : '';
	});
	/** The family an invite leads to, shown before joining. */
	let invited = $state<{ name: string; records: number } | null>(null);
	$effect(() => {
		const i = invite;
		const server = inviteServer;
		invited = null;
		if (i)
			inviteInfo(i, server)
				.then((r) => (invite === i ? (invited = r) : null))
				.catch(() => {});
	});
	let renaming = $state<string | null>(null);
	async function saveName() {
		if (renaming === null) return;
		const name = renaming.trim();
		await act(() => renameFamily(name), t('family.renamed'));
		renaming = null;
	}

	async function create() {
		busy = 'create';
		try {
			await createFamily(newName.trim());
			toast.success(t('family.created'));
		} catch (e) {
			toast.error(failure(e));
		} finally {
			busy = null;
		}
	}

	async function join() {
		if (!invite) return;
		busy = 'join';
		try {
			await joinFamily(invite, inviteServer);
			setInvite(null);
			toast.success(t('family.joined'));
		} catch (e) {
			toast.error(failure(e));
		} finally {
			busy = null;
		}
	}

	async function rotate() {
		busy = 'rotate';
		try {
			link = await changeInvite();
			toast.success(t('family.rotated'));
		} catch (e) {
			toast.error(failure(e));
		} finally {
			busy = null;
		}
	}

	async function leave() {
		busy = 'leave';
		try {
			await leaveFamily();
			toast.success(t('family.left'));
		} finally {
			busy = null;
		}
	}

	async function copy() {
		try {
			await navigator.clipboard.writeText(link);
			toast.success(t('share.copied'));
		} catch {
			toast.error(t('share.copyFailed'));
		}
	}

	async function send() {
		try {
			await navigator.share({ title: t('family.title'), text: t('family.inviteText'), url: link });
		} catch {
			// dismissed
		}
	}

	/** Today: the time; earlier: the date. */
	function when(ms: number): string {
		const d = new Date(ms);
		return d.toDateString() === new Date().toDateString()
			? d.toLocaleTimeString(i18n.locale, { hour: '2-digit', minute: '2-digit' })
			: formatDate(ms);
	}

	const statusText = $derived.by(() => {
		switch (family.status) {
			case 'syncing':
				return t('family.status.syncing');
			case 'offline':
				return t('family.status.offline');
			case 'limit':
				return t('family.status.limit');
			case 'error':
				return t('family.status.error');
			case 'removed':
				return t('family.status.removed');
			default:
				return family.lastSyncedAt
					? t('family.status.synced', { date: when(family.lastSyncedAt) })
					: t('family.status.waiting');
		}
	});
</script>

<svelte:head><title>{t('family.title')} | Bookshelf</title></svelte:head>

<div class="flex max-w-2xl flex-col gap-8 pb-24">
	<header class="flex flex-col gap-2">
		<Button href="/settings" variant="ghost" size="sm" class="-ml-2 self-start">
			<ArrowLeft />{t('family.back')}
		</Button>
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('family.title')}
		</h1>
		<p class="text-muted-foreground">{t('family.blurb')}</p>
	</header>

	{#if invite && (!family.joined || family.status === 'removed')}
		<section class="flex flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4">
			<h2 class="flex items-center gap-2 text-lg font-semibold">
				<Users class="size-5 shrink-0" />{invited?.name
					? t('family.joinNamed', { name: invited.name })
					: t('family.joinTitle')}
			</h2>
			<p class="text-sm">
				{books.value.length === 1
					? t('family.joinBodyOne')
					: t('family.joinBody', { count: books.value.length })}
			</p>
			{#if inviteServer}
				<p class="text-sm break-all text-muted-foreground">
					{t('family.joinServer', { server: inviteServer.replace(/^https?:\/\//, '') })}
				</p>
			{/if}
			<div class="flex flex-wrap gap-2">
				<Button onclick={join} disabled={!!busy}>
					{busy === 'join' ? t('family.joining') : t('family.join')}
				</Button>
				<Button variant="outline" onclick={() => setInvite(null)}>{t('book.cancel')}</Button>
			</div>
		</section>
	{:else if invite}
		<p class="rounded-md border p-3 text-sm">{t('family.alreadyIn')}</p>
	{/if}

	{#if family.joined && !family.hasOwner && family.status !== 'removed'}
		<section class="flex flex-col gap-3 rounded-xl border border-primary/40 bg-card p-4">
			<h2 class="flex items-center gap-2 text-lg font-semibold">
				<Crown class="size-5" />{t('family.claimTitle')}
			</h2>
			<p class="text-sm">{t('family.claimBody')}</p>
			<Button class="self-start" onclick={() => act(claimOwner, t('family.claimed'))}>
				{t('family.claim')}
			</Button>
		</section>
	{/if}

	{#if family.joined && family.status !== 'removed'}
		<section class="flex flex-col gap-2">
			{#if renaming !== null}
				<form
					class="flex gap-2"
					onsubmit={(e) => {
						e.preventDefault();
						void saveName();
					}}
				>
					<Input
						bind:value={renaming}
						maxlength={60}
						aria-label={t('family.nameLabel')}
						placeholder={t('family.namePlaceholder')}
					/>
					<Button type="submit">{t('family.save')}</Button>
					<Button type="button" variant="ghost" onclick={() => (renaming = null)}>
						{t('book.cancel')}
					</Button>
				</form>
			{:else}
				<div class="flex flex-wrap items-center gap-2">
					<Users class="size-5 text-muted-foreground" />
					<span class="text-lg font-semibold">
						{family.name || t('family.unnamed')}
					</span>
					{#if canManageFamily()}
						<Button variant="ghost" size="sm" onclick={() => (renaming = family.name)}>
							{family.name ? t('family.rename') : t('family.giveName')}
						</Button>
					{/if}
				</div>
			{/if}
		</section>
	{/if}

	{#if family.joined}
		<section class="flex flex-col gap-3">
			<h2 class="font-display text-xl font-semibold">{t('family.syncTitle')}</h2>
			<p class="text-sm" role="status">
				{statusText}
				{#if family.pending > 0 && family.status !== 'syncing'}
					<span class="text-muted-foreground">
						· {t('family.pending', { count: family.pending })}
					</span>
				{/if}
			</p>
			{#if family.status === 'removed'}
				<p class="text-sm text-muted-foreground">{t('family.removedHelp')}</p>
			{:else}
				<Button
					variant="outline"
					class="self-start"
					disabled={family.status === 'syncing'}
					onclick={() => void syncNow()}
				>
					<RefreshCw class={family.status === 'syncing' ? 'animate-spin' : ''} />
					{t('family.syncNow')}
				</Button>
			{/if}
		</section>

		<section class="flex flex-col gap-3">
			<h2 class="font-display text-xl font-semibold">{t('family.membersTitle')}</h2>
			<p class="text-sm text-muted-foreground">{t('family.membersBody')}</p>
			{#if phones.length}
				<ul class="flex flex-col divide-y rounded-xl border">
					{#each phones as m (m.id)}
						{@const p = personOf(m)}
						{@const self = m.id === family.memberId}
						<li class="flex flex-wrap items-center gap-3 p-3">
							<PersonAvatar avatar={p?.avatar} class="size-10" />
							<div class="min-w-0 flex-1">
								<p class="flex flex-wrap items-center gap-x-2 gap-y-1 font-medium">
									<span class="min-w-0 truncate">
										{p?.name ?? (m.personId ? t('family.personGone') : t('family.unnamedPhone'))}
									</span>
									<span
										class={[
											'rounded-full px-2 py-0.5 text-xs font-medium',
											m.role === 'owner'
												? 'bg-primary text-primary-foreground'
												: m.role === 'manager'
													? 'bg-secondary text-secondary-foreground'
													: 'border text-muted-foreground'
										]}
									>
										{t(`family.roles.${m.role}`)}
									</span>
								</p>
								<p class="flex items-center gap-1.5 text-sm text-muted-foreground">
									<Smartphone class="size-3.5 shrink-0" />
									{self
										? t('family.thisPhone')
										: !m.personId
											? t('family.notSetUp', { date: when(m.createdAt) })
											: m.seenAt
												? t('family.lastActive', { date: when(m.seenAt) })
												: ''}
								</p>
							</div>
							{#if manager && !self && m.role !== 'owner'}
								<div class="flex items-center gap-2">
									<select
										aria-label={t('family.roleLabel')}
										value={m.role}
										onchange={(e) =>
											act(() => setMemberRole(m.id, e.currentTarget.value as 'manager' | 'member'))}
										class="h-9 rounded-md border border-input bg-background px-2 text-sm"
									>
										<option value="manager">{t('family.roles.manager')}</option>
										<option value="member">{t('family.roles.member')}</option>
									</select>
									<Button
										variant="ghost"
										size="sm"
										class="text-destructive"
										onclick={() => (confirm = { remove: m.id, name: p?.name ?? '' })}
									>
										{t('family.removePhone')}
									</Button>
								</div>
							{/if}
						</li>
					{/each}
					{#each withoutPhone as p (p.id)}
						<li class="flex items-center gap-3 p-3">
							<PersonAvatar avatar={p.avatar} class="size-10" />
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{p.name}</p>
								<p class="text-sm text-muted-foreground">{t('family.noPhone')}</p>
							</div>
						</li>
					{/each}
				</ul>
				<p class="text-xs text-muted-foreground">{t('family.rolesHelp')}</p>
			{:else}
				<ul class="flex flex-col divide-y rounded-xl border">
					{#each members as p (p.id)}
						{@const isMe = p.id === profile.value.me?.id}
						<li class="flex items-center gap-3 p-3">
							<PersonAvatar avatar={p.avatar} class="size-10" />
							<div class="min-w-0 flex-1">
								<p class="truncate font-medium">{p.name}</p>
								<p class="flex items-center gap-1.5 text-sm text-muted-foreground">
									{#if isMe || p.seenAt}<Smartphone class="size-3.5 shrink-0" />{/if}
									{isMe
										? t('family.thisPhone')
										: p.seenAt
											? t('family.lastActive', { date: when(p.seenAt) })
											: t('family.noPhone')}
								</p>
							</div>
						</li>
					{/each}
				</ul>
			{/if}
			<Button variant="outline" href="/profile" class="self-start">
				{t('family.managePeople')}
			</Button>
		</section>

		{#if family.status !== 'removed' && !canManageFamily()}
			<section class="flex flex-col gap-2">
				<h2 class="font-display text-xl font-semibold">{t('family.inviteTitle')}</h2>
				<p class="text-sm text-muted-foreground">{t('family.inviteAskManager')}</p>
			</section>
		{:else if family.status !== 'removed'}
			<section class="flex flex-col gap-3">
				<h2 class="font-display text-xl font-semibold">{t('family.inviteTitle')}</h2>
				<p class="text-sm text-muted-foreground">{t('family.inviteBody')}</p>
				<div class="flex gap-2">
					<Input
						readonly
						value={link}
						aria-label={t('family.inviteTitle')}
						class="font-mono text-xs"
						onfocus={(e) => e.currentTarget.select()}
					/>
					<Button variant="outline" size="icon" aria-label={t('share.copy')} onclick={copy}>
						<Copy />
					</Button>
				</div>
				{#if canShare}
					<Button class="self-start" onclick={send}><Share2 />{t('family.send')}</Button>
				{/if}
				<p class="text-xs font-medium text-amber-700 dark:text-amber-400">
					{t('family.inviteWarning')}
				</p>
			</section>
		{/if}

		<section class="flex flex-col gap-3">
			<h2 class="font-display text-xl font-semibold">{t('family.manageTitle')}</h2>
			<div class="flex flex-wrap gap-2">
				{#if family.status !== 'removed' && canManageFamily()}
					<Button variant="outline" disabled={!!busy} onclick={() => (confirm = 'rotate')}>
						{t('family.rotate')}
					</Button>
				{/if}
				<Button
					variant="outline"
					class="text-destructive"
					disabled={!!busy}
					onclick={() => (confirm = 'leave')}
				>
					{t('family.leave')}
				</Button>
			</div>
		</section>
	{:else if !invite}
		<section class="flex flex-col gap-3">
			<h2 class="font-display text-xl font-semibold">{t('family.howTitle')}</h2>
			<ul class="flex list-disc flex-col gap-1.5 pl-5 text-sm">
				<li>{t('family.how1')}</li>
				<li>{t('family.how2')}</li>
				<li>{t('family.how3')}</li>
				<li>{t('family.how4')}</li>
			</ul>
			<div class="flex max-w-md flex-col gap-1.5">
				<label for="family-name" class="text-sm font-medium">{t('family.nameLabel')}</label>
				<Input
					id="family-name"
					bind:value={newName}
					maxlength={60}
					placeholder={t('family.namePlaceholder')}
					oninput={() => (newNameTouched = true)}
				/>
			</div>
			<Button class="self-start" onclick={create} disabled={!!busy}>
				<Users />{busy === 'create' ? t('family.creating') : t('family.create')}
			</Button>
			<p class="text-xs text-muted-foreground">{t('family.haveInvite')}</p>
		</section>
	{/if}
</div>

<AlertDialog.Root
	open={confirm !== null}
	onOpenChange={(o) => {
		if (!o) confirm = null;
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{typeof confirm === 'object' && confirm
					? t('family.removePhoneTitle', { name: confirm.name || t('family.unnamedPhone') })
					: confirm === 'rotate'
						? t('family.rotateTitle')
						: t('family.leaveTitle')}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{typeof confirm === 'object' && confirm
					? t('family.removePhoneBody')
					: confirm === 'rotate'
						? t('family.rotateBody')
						: t('family.leaveBody')}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('book.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action
				variant={confirm === 'rotate' ? 'default' : 'destructive'}
				onclick={() => {
					const what = confirm;
					confirm = null;
					if (what === 'rotate') void rotate();
					else if (what === 'leave') void leave().then(() => goto('/family'));
					else if (what) void act(() => removeMember(what.remove), t('family.phoneRemoved'));
				}}
			>
				{typeof confirm === 'object' && confirm
					? t('family.removePhone')
					: confirm === 'rotate'
						? t('family.rotate')
						: t('family.leave')}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>
