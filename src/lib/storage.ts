import { getSetting, setSetting } from '#lib/db/settings.js';

function manager(): Partial<StorageManager> | undefined {
	return typeof navigator === 'undefined' ? undefined : navigator.storage;
}

/**
 * Asks the browser to keep storage persistent, once per install.
 * Resolves true only if the browser granted it just now.
 */
export async function requestPersist(): Promise<boolean> {
	if (await getSetting('persistRequested', false)) return false;
	const persist = manager()?.persist;
	if (!persist) return false;
	let granted: boolean;
	try {
		granted = await persist.call(manager());
	} catch {
		return false; // not recorded, so a later call may retry
	}
	await setSetting('persistRequested', true);
	return granted;
}

export async function storageInfo(): Promise<{ usage: number; quota: number; persisted: boolean }> {
	const s = manager();
	let usage = 0;
	let quota = 0;
	let persisted = false;
	try {
		const est = await s?.estimate?.();
		usage = est?.usage ?? 0;
		quota = est?.quota ?? 0;
	} catch {
		// estimate unavailable
	}
	try {
		persisted = (await s?.persisted?.()) ?? false;
	} catch {
		// persisted unavailable
	}
	return { usage, quota, persisted };
}
