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

/** Phones and tablets, where installing is worth offering even without a browser prompt. */
function isMobile(): boolean {
	if (typeof navigator === 'undefined') return false;
	return /Android|Mobi|iPad|iPhone|iPod/i.test(navigator.userAgent) || isIos();
}

class Installer {
	#deferred = $state.raw<BeforeInstallPromptEvent | null>(null);
	installed = $state(false);
	ios = $state(false);
	mobile = $state(false);
	/** Which manual steps to show, when the browser has no install prompt to offer. */
	help = $state<'ios' | 'menu' | null>(null);
	#started = false;

	/** Can be offered now: the browser has a prompt ready, or it's iOS Safari. */
	get available(): boolean {
		return !this.installed && (this.#deferred !== null || this.ios || this.mobile);
	}

	/** Call once, as early as possible: the browser fires its event soon after load. */
	start() {
		if (this.#started || typeof window === 'undefined') return;
		this.#started = true;
		this.installed = isStandalone();
		this.ios = isIos();
		this.mobile = isMobile();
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
		// No prompt (Firefox, Samsung Internet, or Chrome not ready yet): explain the menu route.
		this.help = this.ios ? 'ios' : 'menu';
	}
}

/** A separate instance, for tests. */
export const createInstaller = () => new Installer();

export const installer = new Installer();
