import { beforeEach, describe, expect, it, vi } from 'vitest';

import { createInstaller } from './install.svelte.js';

// A new instance per test (re-importing the module per test was slow enough to time out).
async function fresh() {
	return createInstaller();
}

function promptEvent(outcome: 'accepted' | 'dismissed') {
	const e = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
		prompt: () => Promise<void>;
		userChoice: Promise<{ outcome: string }>;
	};
	e.prompt = vi.fn(async () => {});
	e.userChoice = Promise.resolve({ outcome });
	return e;
}

describe('installer', () => {
	beforeEach(() => {
		window.matchMedia = vi.fn(() => ({ matches: false }) as MediaQueryList);
	});

	it('is offered once the browser has a prompt, and hides after accepting', async () => {
		const inst = await fresh();
		inst.start();
		expect(inst.available).toBe(false);
		const e = promptEvent('accepted');
		window.dispatchEvent(e);
		expect(e.defaultPrevented).toBe(true);
		expect(inst.available).toBe(true);
		await inst.install();
		expect(e.prompt).toHaveBeenCalled();
		expect(inst.installed).toBe(true);
		expect(inst.available).toBe(false);
	});

	it('is not offered when already running as an installed app', async () => {
		window.matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
		const inst = await fresh();
		inst.start();
		window.dispatchEvent(promptEvent('accepted'));
		expect(inst.available).toBe(false);
	});

	it('on iOS shows the Add to Home Screen steps', async () => {
		const ua = vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 (iPhone)');
		const inst = await fresh();
		inst.start();
		expect(inst.available).toBe(true);
		await inst.install();
		expect(inst.help).toBe('ios');
		ua.mockRestore();
	});

	it('on other phones without a prompt shows the browser-menu steps', async () => {
		const ua = vi
			.spyOn(navigator, 'userAgent', 'get')
			.mockReturnValue('Mozilla/5.0 (Android 14; Mobile; rv:130.0) Firefox/130.0');
		const inst = await fresh();
		inst.start();
		expect(inst.available).toBe(true);
		await inst.install();
		expect(inst.help).toBe('menu');
		ua.mockRestore();
	});
});
