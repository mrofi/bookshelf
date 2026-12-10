<script lang="ts">
	import {
		becomePerson,
		canManageFamily,
		family,
		pinErrorKey,
		pinNeeded,
		refreshFamily,
		setPersonPin
	} from '#lib/sync/family.svelte.js';
	import PinForm from '#lib/components/PinForm.svelte';
	import KeyRound from '@lucide/svelte/icons/key-round';
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { Button } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import * as AlertDialog from '#lib/components/ui/alert-dialog/index.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import ProfileEditor from '#lib/components/ProfileEditor.svelte';
	import { live } from '#lib/db/live.svelte.js';
	import { listBooks } from '#lib/db/books.js';
	import { ownersOf, type Book } from '#lib/db/schema.js';
	import {
		addPerson,
		deletePerson,
		peopleAndMe,
		randomAvatar,
		setMe,
		updatePerson,
		type Avatar,
		type Person
	} from '#lib/people.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import ArrowLeft from '@lucide/svelte/icons/arrow-left';
	import Plus from '@lucide/svelte/icons/plus';

	const profile = live<{ people: Person[]; me: Person | undefined }>(peopleAndMe, {
		people: [],
		me: undefined
	});
	const books = live<Book[]>(listBooks, []);
	const counts = $derived.by(() => {
		const m = new Map<string, number>();
		for (const b of books.value) for (const o of ownersOf(b)) m.set(o, (m.get(o) ?? 0) + 1);
		return m;
	});
	const countText = (id: string) => {
		const n = counts.get(id) ?? 0;
		return n === 1 ? t('profile.booksOne') : t('profile.books', { count: n });
	};

	// Editing: a person, or a new one (id '').
	let editing = $state<{ id: string; name: string; avatar: Avatar } | null>(null);
	let removing = $state<Person | null>(null);
	let busy = $state(false);

	function edit(p: Person) {
		editing = { id: p.id, name: p.name, avatar: structuredClone($state.snapshot(p.avatar)) };
	}

	async function save(e: SubmitEvent) {
		e.preventDefault();
		if (!editing || !editing.name.trim() || busy) return;
		const { id, name, avatar } = $state.snapshot(editing);
		busy = true;
		try {
			if (id) await updatePerson(id, { name, avatar });
			else await addPerson(name, avatar);
			editing = null;
			toast.success(t('profile.saved'));
		} catch {
			toast.error(t('profile.saveFailed'));
		} finally {
			busy = false;
		}
	}

	async function remove(p: Person) {
		try {
			await deletePerson(p.id);
			toast.success(t('profile.removed', { name: p.name }));
		} catch {
			toast.error(t('profile.saveFailed'));
		}
	}
	/** In a family, members can't add or remove people, or change anyone but themselves. */
	const canManage = $derived(canManageFamily());
	onMount(() => {
		if (family.joined) refreshFamily().catch(() => {});
	});

	// ---- PINs: another phone becomes someone with their PIN ----
	let pinOpen = $state(false);
	/** Someone to switch to whose PIN is asked first. */
	let pinFor = $state<Person | null>(null);
	const hasPin = (id: string) => family.pins.includes(id);

	async function savePin(pin: string): Promise<string | null> {
		const me = profile.value.me;
		if (!me) return null;
		try {
			await setPersonPin(me.id, pin);
			pinOpen = false;
			toast.success(t('profile.pinSaved'));
			return null;
		} catch (e) {
			return t(pinErrorKey(e));
		}
	}
	async function removePin() {
		const me = profile.value.me;
		if (!me) return;
		try {
			await setPersonPin(me.id, null);
			pinOpen = false;
			toast.success(t('profile.pinRemoved'));
		} catch (e) {
			toast.error(t(pinErrorKey(e)));
		}
	}
	async function switchTo(p: Person) {
		if (pinNeeded(p.id, !!profile.value.me)) {
			pinFor = p;
			return;
		}
		try {
			await setMe(p.id);
			toast.success(t('profile.switched', { name: p.name }));
		} catch {
			toast.error(t('profile.saveFailed'));
		}
	}
	async function switchWithPin(pin: string): Promise<string | null> {
		const p = pinFor;
		if (!p) return null;
		try {
			await becomePerson(p.id, pin);
			await setMe(p.id);
			pinFor = null;
			toast.success(t('profile.switched', { name: p.name }));
			return null;
		} catch (e) {
			return t(pinErrorKey(e));
		}
	}
	/** "Switch to" shows where it can work: freely, or with that person's PIN. */
	const canSwitchTo = (id: string) => canManage || !pinNeeded(id, !!profile.value.me) || hasPin(id);
</script>

<svelte:head><title>{t('profile.title')} | Bookshelf</title></svelte:head>

<div class="flex max-w-2xl flex-col gap-8 pb-24">
	<header class="flex flex-col gap-2">
		<Button href="/settings" variant="ghost" size="sm" class="-ml-2 self-start">
			<ArrowLeft />{t('profile.back')}
		</Button>
		<h1 class="font-display text-3xl font-semibold tracking-tight md:text-4xl">
			{t('profile.title')}
		</h1>
	</header>

	{#if profile.value.me}
		{@const me = profile.value.me}
		<section class="flex items-center gap-4 rounded-xl border bg-card p-4">
			<PersonAvatar avatar={me.avatar} class="size-16" />
			<div class="min-w-0 flex-1">
				<p class="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
					{t('profile.you')}
				</p>
				<p class="truncate text-lg font-semibold">{me.name}</p>
				<p class="text-sm text-muted-foreground">{countText(me.id)}</p>
			</div>
			<div class="flex flex-col gap-2">
				<Button variant="outline" onclick={() => edit(me)}>{t('profile.edit')}</Button>
				{#if family.joined}
					<Button variant="ghost" size="sm" onclick={() => (pinOpen = true)}>
						<KeyRound />{hasPin(me.id) ? t('profile.changePin') : t('profile.setPin')}
					</Button>
				{/if}
			</div>
		</section>
	{/if}

	<section class="flex flex-col gap-3">
		<h2 class="font-display text-xl font-semibold">{t('profile.people')}</h2>
		<p class="text-sm text-muted-foreground">
			{canManage ? t('profile.peopleBlurb') : t('profile.memberBlurb')}
		</p>
		<ul class="flex flex-col divide-y rounded-xl border">
			{#each profile.value.people as p (p.id)}
				{@const isMe = p.id === profile.value.me?.id}
				<li class="flex flex-wrap items-center gap-3 p-3">
					<PersonAvatar avatar={p.avatar} class="size-10" />
					<div class="min-w-0 flex-1">
						<p class="truncate font-medium">
							{p.name}{#if isMe}<span class="ml-1 text-muted-foreground">
									({t('profile.isYou')})
								</span>{/if}
						</p>
						<p class="text-sm text-muted-foreground">{countText(p.id)}</p>
					</div>
					<div class="flex gap-1">
						{#if !isMe && canSwitchTo(p.id)}
							<Button
								variant="ghost"
								size="sm"
								aria-label={t('profile.switchTo', { name: p.name })}
								onclick={() => switchTo(p)}
							>
								{#if pinNeeded(p.id, !!profile.value.me)}<KeyRound />{/if}
								{t('profile.thisIsMe')}
							</Button>
						{/if}
						{#if canManage || isMe}
							<Button variant="ghost" size="sm" onclick={() => edit(p)}>{t('profile.edit')}</Button>
						{/if}
						{#if !isMe && canManage}
							<Button
								variant="ghost"
								size="sm"
								class="text-destructive"
								onclick={() => (removing = p)}
							>
								{t('profile.remove')}
							</Button>
						{/if}
					</div>
				</li>
			{/each}
		</ul>
		{#if canManage}
			<Button
				variant="outline"
				class="self-start"
				onclick={() => (editing = { id: '', name: '', avatar: randomAvatar() })}
			>
				<Plus />{t('profile.addPerson')}
			</Button>
		{/if}
	</section>
</div>

<Dialog.Root
	open={editing !== null}
	onOpenChange={(o) => {
		if (!o) editing = null;
	}}
>
	<Dialog.Content class="max-h-[90dvh] overflow-y-auto">
		{#if editing}
			<Dialog.Header>
				<Dialog.Title>
					{editing.id
						? t('profile.editTitle', {
								name: profile.value.people.find((p) => p.id === editing?.id)?.name ?? ''
							})
						: t('profile.addTitle')}
				</Dialog.Title>
			</Dialog.Header>
			<form class="flex flex-col gap-5" onsubmit={save}>
				<ProfileEditor bind:name={editing.name} bind:avatar={editing.avatar} id="person" />
				<Dialog.Footer>
					<Button type="button" variant="outline" onclick={() => (editing = null)}>
						{t('profile.cancel')}
					</Button>
					<Button type="submit" disabled={!editing.name.trim() || busy}>
						{editing.id ? t('profile.save') : t('profile.add')}
					</Button>
				</Dialog.Footer>
			</form>
		{/if}
	</Dialog.Content>
</Dialog.Root>

<AlertDialog.Root
	open={removing !== null}
	onOpenChange={(o) => {
		if (!o) removing = null;
	}}
>
	<AlertDialog.Content>
		<AlertDialog.Header>
			<AlertDialog.Title>
				{t('profile.deleteTitle', { name: removing?.name ?? '' })}
			</AlertDialog.Title>
			<AlertDialog.Description>
				{t('profile.deleteBody', { count: removing ? (counts.get(removing.id) ?? 0) : 0 })}
			</AlertDialog.Description>
		</AlertDialog.Header>
		<AlertDialog.Footer>
			<AlertDialog.Cancel>{t('profile.cancel')}</AlertDialog.Cancel>
			<AlertDialog.Action
				variant="destructive"
				onclick={() => {
					const p = removing;
					removing = null;
					if (p) void remove(p);
				}}
			>
				{t('profile.remove')}
			</AlertDialog.Action>
		</AlertDialog.Footer>
	</AlertDialog.Content>
</AlertDialog.Root>

<Dialog.Root bind:open={pinOpen}>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{t('profile.pinTitle')}</Dialog.Title>
			<Dialog.Description>
				{t('profile.pinBody', { name: profile.value.me?.name ?? '' })}
			</Dialog.Description>
		</Dialog.Header>
		<PinForm id="own-pin" submitLabel={t('profile.setPin')} onsubmit={savePin}>
			{#snippet extra()}
				{#if profile.value.me && hasPin(profile.value.me.id)}
					<Button type="button" variant="ghost" class="text-destructive" onclick={removePin}>
						{t('profile.removePin')}
					</Button>
				{/if}
			{/snippet}
		</PinForm>
	</Dialog.Content>
</Dialog.Root>

<Dialog.Root
	open={pinFor !== null}
	onOpenChange={(o) => {
		if (!o) pinFor = null;
	}}
>
	<Dialog.Content>
		<Dialog.Header>
			<Dialog.Title>{t('profile.pinEnterTitle', { name: pinFor?.name ?? '' })}</Dialog.Title>
			<Dialog.Description>
				{t('profile.pinEnterBody', { name: pinFor?.name ?? '' })}
			</Dialog.Description>
		</Dialog.Header>
		{#if pinFor}
			<PinForm
				id="switch-pin"
				submitLabel={t('profile.pinContinue')}
				onsubmit={switchWithPin}
				oncancel={() => (pinFor = null)}
			/>
		{/if}
	</Dialog.Content>
</Dialog.Root>
