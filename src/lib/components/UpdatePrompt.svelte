<script lang="ts">
	import { onMount } from 'svelte';
	import { toast } from 'svelte-sonner';
	import { useRegisterSW } from 'virtual:pwa-register/svelte';
	import { t } from '#lib/i18n/index.svelte.js';

	onMount(() => {
		// Registers the service worker (client only; the app is a pure SPA).
		const { updateServiceWorker } = useRegisterSW({
			// The browser only looks for a new version on page load; a tab or installed app left
			// open on a phone would never see one. Check again on return and every half hour.
			onRegisteredSW(_url, reg) {
				if (!reg) return;
				const check = () => {
					if (navigator.onLine) reg.update().catch(() => {});
				};
				document.addEventListener('visibilitychange', () => {
					if (document.visibilityState === 'visible') check();
				});
				setInterval(check, 30 * 60_000);
			},
			onNeedRefresh() {
				toast(t('pwa.updateAvailable'), {
					duration: Infinity,
					action: { label: t('pwa.reload'), onClick: () => updateServiceWorker(true) }
				});
			}
		});
	});
</script>
