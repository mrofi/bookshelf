<script lang="ts">
	import Download from '@lucide/svelte/icons/download';
	import Share from '@lucide/svelte/icons/share';
	import SquarePlus from '@lucide/svelte/icons/square-plus';
	import EllipsisVertical from '@lucide/svelte/icons/ellipsis-vertical';
	import { Button, type ButtonProps } from '#lib/components/ui/button/index.js';
	import * as Dialog from '#lib/components/ui/dialog/index.js';
	import { installer } from '#lib/install.svelte.js';
	import { t } from '#lib/i18n/index.svelte.js';

	let {
		class: className,
		size = 'sm',
		variant = 'outline'
	}: { class?: string; size?: ButtonProps['size']; variant?: ButtonProps['variant'] } = $props();
</script>

{#if installer.available}
	<Button class={className} {size} {variant} onclick={() => installer.install()}>
		<Download class="size-4" />{t('pwa.install')}
	</Button>
{/if}

<Dialog.Root
	bind:open={
		() => installer.help !== null,
		(v) => {
			if (!v) installer.help = null;
		}
	}
>
	<Dialog.Content class="sm:max-w-sm">
		<Dialog.Header>
			<Dialog.Title>{t('pwa.installTitle')}</Dialog.Title>
			<Dialog.Description>
				{installer.help === 'ios' ? t('pwa.iosIntro') : t('pwa.menuIntro')}
			</Dialog.Description>
		</Dialog.Header>
		<ol class="flex flex-col gap-3 text-sm">
			{#if installer.help === 'ios'}
				<li class="flex items-center gap-2">
					<Share class="size-5 shrink-0 text-primary" />{t('pwa.iosStep1')}
				</li>
				<li class="flex items-center gap-2">
					<SquarePlus class="size-5 shrink-0 text-primary" />{t('pwa.iosStep2')}
				</li>
			{:else}
				<li class="flex items-center gap-2">
					<EllipsisVertical class="size-5 shrink-0 text-primary" />{t('pwa.menuStep1')}
				</li>
				<li class="flex items-center gap-2">
					<SquarePlus class="size-5 shrink-0 text-primary" />{t('pwa.menuStep2')}
				</li>
			{/if}
		</ol>
	</Dialog.Content>
</Dialog.Root>
