// Minimal typing for the virtual module provided by @vite-pwa/sveltekit. Its own
// declaration lives in a transitive dependency that pnpm does not expose to tsc.
declare module 'virtual:pwa-register/svelte' {
	export function useRegisterSW(options?: {
		immediate?: boolean;
		onNeedRefresh?: () => void;
		onOfflineReady?: () => void;
		onRegisteredSW?: (url: string, registration: ServiceWorkerRegistration | undefined) => void;
		onRegisterError?: (error: unknown) => void;
	}): {
		/** Resolves after the waiting worker is activated; pass `true` to reload the page. */
		updateServiceWorker: (reloadPage?: boolean) => Promise<void>;
	};
}
