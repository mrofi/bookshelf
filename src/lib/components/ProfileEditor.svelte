<script lang="ts">
	import { toast } from 'svelte-sonner';
	import { Button } from '#lib/components/ui/button/index.js';
	import { Input } from '#lib/components/ui/input/index.js';
	import { Label as FieldLabel } from '#lib/components/ui/label/index.js';
	import PersonAvatar from '#lib/components/PersonAvatar.svelte';
	import { NAME_MAX, randomAvatar, type Avatar } from '#lib/people.js';
	import { squareImage } from '#lib/images.js';
	import { t } from '#lib/i18n/index.svelte.js';
	import Shuffle from '@lucide/svelte/icons/shuffle';
	import Camera from '@lucide/svelte/icons/camera';
	import X from '@lucide/svelte/icons/x';

	let {
		name = $bindable(''),
		avatar = $bindable(),
		id = 'profile'
	}: { name: string; avatar: Avatar; id?: string } = $props();

	let fileInput = $state<HTMLInputElement | null>(null);

	async function onFile(e: Event) {
		const input = e.currentTarget as HTMLInputElement;
		const file = input.files?.[0];
		input.value = '';
		if (!file) return;
		try {
			avatar = { ...avatar, photo: await squareImage(file) };
		} catch {
			toast.error(t('profile.photoFailed'));
		}
	}
</script>

<div class="flex flex-col gap-4">
	<div class="flex items-center gap-4">
		<PersonAvatar {avatar} class="size-20" />
		<div class="flex flex-col items-start gap-1.5">
			{#if avatar.photo}
				<Button variant="outline" size="sm" onclick={() => (avatar = { ...avatar, photo: null })}>
					<X />{t('profile.removePhoto')}
				</Button>
			{:else}
				<Button variant="outline" size="sm" onclick={() => (avatar = randomAvatar(avatar))}>
					<Shuffle />{t('profile.shuffle')}
				</Button>
			{/if}
			<Button variant="outline" size="sm" onclick={() => fileInput?.click()}>
				<Camera />{t('profile.choosePhoto')}
			</Button>
			<input bind:this={fileInput} type="file" accept="image/*" class="hidden" onchange={onFile} />
		</div>
	</div>
	<div class="flex flex-col gap-1.5">
		<FieldLabel for={`${id}-name`}>{t('profile.name')}</FieldLabel>
		<Input
			id={`${id}-name`}
			bind:value={name}
			maxlength={NAME_MAX}
			autocomplete="nickname"
			placeholder={t('profile.namePlaceholder')}
		/>
	</div>
</div>
