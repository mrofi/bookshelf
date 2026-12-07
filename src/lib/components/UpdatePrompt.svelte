<script lang="ts">
	import { onMount } from 'svelte';
	import { useRegisterSW } from 'virtual:pwa-register/svelte';

	onMount(() => {
		// Registers the service worker (client only; the app is a pure SPA). In autoUpdate mode a
		// new version activates by itself and the page reloads into it.
		useRegisterSW({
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
			}
		});
	});
</script>
