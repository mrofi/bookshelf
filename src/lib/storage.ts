function manager(): Partial<StorageManager> | undefined {
	return typeof navigator === 'undefined' ? undefined : navigator.storage;
}

export type PersistResult = 'granted' | 'denied' | 'unsupported';

async function isPersisted(s: Partial<StorageManager> | undefined): Promise<boolean> {
	try {
		return (await s?.persisted?.call(s)) ?? false;
	} catch {
		return false;
	}
}

/**
 * Asks the browser to keep this origin's storage persistent, unless it already is.
 * Nothing is recorded: the browser's own `persisted()` is the source of truth, so a
 * declined request is simply asked again next time (silent on Chromium, where the
 * answer depends on engagement; Firefox remembers the user's choice).
 */
export async function requestPersist(): Promise<PersistResult> {
	const s = manager();
	if (await isPersisted(s)) return 'granted';
	if (!s?.persist) return 'unsupported';
	try {
		return (await s.persist.call(s)) ? 'granted' : 'denied';
	} catch {
		return 'denied';
	}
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
