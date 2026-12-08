<script lang="ts">
	import { toast } from 'svelte-sonner';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { Button } from '#lib/components/ui/button/index.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import ProfileEditor from '#lib/components/ProfileEditor.svelte';
	import { live } from '#lib/db/live.svelte.js';
	import { addPerson, peopleAndMe, randomAvatar, setMe, type Person } from '#lib/people.js';
	import { t } from '#lib/i18n/index.svelte.js';

	/** Asks who uses this phone, once, before the app is used. It cannot be dismissed. */
	const profile = live<{ people: Person[]; me: Person | undefined } | null>(peopleAndMe, null);
	const open = $derived(profile.value !== null && !profile.value.me);

	let name = $state('');
	let avatar = $state(randomAvatar());
	let busy = $state(false);

	async function start(e: SubmitEvent) {
		e.preventDefault();
		if (!name.trim() || busy) return;
		busy = true;
		try {
			await addPerson(name, $state.snapshot(avatar), { isMe: true });
		} catch {
			toast.error(t('profile.saveFailed'));
		} finally {
			busy = false;
		}
	}
</script>

<Dialog.Root {open}>
	<Dialog.Content
		showCloseButton={false}
		interactOutsideBehavior="ignore"
		escapeKeydownBehavior="ignore"
		class="max-h-[90dvh] overflow-y-auto"
	>
		<Dialog.Header>
			<Dialog.Title>{t('profile.welcomeTitle')}</Dialog.Title>
			<Dialog.Description>{t('profile.welcomeBody')}</Dialog.Description>
		</Dialog.Header>
		{#if profile.value?.people.length}
			<section class="flex flex-col gap-2">
				<p class="text-sm font-medium">{t('profile.pickExisting')}</p>
				<div class="flex flex-wrap gap-2">
					{#each profile.value.people as p (p.id)}
						<Button variant="outline" class="h-auto py-1.5 pl-1.5" onclick={() => setMe(p.id)}>
							<PersonAvatar avatar={p.avatar} class="size-7" />{p.name}
						</Button>
					{/each}
				</div>
				<p class="pt-2 text-sm font-medium">{t('profile.orNew')}</p>
			</section>
		{/if}
		<form class="flex flex-col gap-5" onsubmit={start}>
			<ProfileEditor bind:name bind:avatar id="welcome" />
			<Button type="submit" disabled={!name.trim() || busy}>{t('profile.start')}</Button>
		</form>
	</Dialog.Content>
</Dialog.Root>
