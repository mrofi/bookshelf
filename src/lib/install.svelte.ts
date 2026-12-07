/** Chromium's install prompt event (not in lib.dom). */
interface BeforeInstallPromptEvent extends Event {
	prompt(): Promise<void>;
	userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function isStandalone(): boolean {
	if (typeof window === 'undefined') return false;
	return (
		window.matchMedia?.('(display-mode: standalone)').matches ||
		(navigator as Navigator & { standalone?: boolean }).standalone === true
	);
}

/** iPhone/iPad Safari: no install prompt, only Share → Add to Home Screen. */
function isIos(): boolean {
	if (typeof navigator === 'undefined') return false;
	const ua = navigator.userAgent;
	// iPadOS reports itself as a Mac, but with touch.
	return /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}

class Installer {
	#deferred = $state.raw<BeforeInstallPromptEvent | null>(null);
	installed = $state(false);
	ios = $state(false);
	/** True when the iOS "Add to Home Screen" steps should be shown. */
	showIosHelp = $state(false);
	#started = false;

	/** Can be offered now: the browser has a prompt ready, or it's iOS Safari. */
	get available(): boolean {
		return !this.installed && (this.#deferred !== null || this.ios);
	}

	/** Call once, as early as possible: the browser fires its event soon after load. */
	start() {
		if (this.#started || typeof window === 'undefined') return;
		this.#started = true;
		this.installed = isStandalone();
		this.ios = isIos();
		window.addEventListener('beforeinstallprompt', (e) => {
			e.preventDefault(); // keep it for our button instead of the mini-infobar
			this.#deferred = e as BeforeInstallPromptEvent;
		});
		window.addEventListener('appinstalled', () => {
			this.installed = true;
			this.#deferred = null;
		});
	}

	async install(): Promise<void> {
		const ev = this.#deferred;
		if (ev) {
			this.#deferred = null; // a prompt can be shown only once
			await ev.prompt();
			const { outcome } = await ev.userChoice;
			if (outcome === 'accepted') this.installed = true;
			return;
		}
		if (this.ios) this.showIosHelp = true;
	}
}

export const installer = new Installer();
