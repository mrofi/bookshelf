<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { useRegisterSW } from 'virtual:pwa-register/svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	onMount(() => {
		// Registers the service worker (client only; the app is a pure SPA).
		const { updateServiceWorker } = useRegisterSW({
			onNeedRefresh() {
				toast(t('pwa.updateAvailable'), {
					duration: Infinity,
					action: { label: t('pwa.reload'), onClick: () => updateServiceWorker(true) }
				});
			}
		});
	});
</script>
