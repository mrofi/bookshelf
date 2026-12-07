/**
 * A last-resort update path that doesn't depend on the service worker updating itself:
 * a phone could keep serving an old saved copy of the app indefinitely. Asks the server
 * for the newest build and, if this copy is older, drops the saved app files (service
 * worker and Cache Storage, never IndexedDB, so books are untouched) and reloads.
 */
const FORCED_KEY = 'bookshelf:forcedUpdateTo';

export type UpdateCheck = 'latest' | 'updating' | 'offline';

export async function latestBuild(fetchFn: typeof fetch = fetch): Promise<string | null> {
	try {
		const res = await fetchFn(`/_app/version.json?t=${Date.now()}`, { cache: 'no-store' });
		if (!res.ok) return null;
		const v = ((await res.json()) as { version?: unknown }).version;
		return typeof v === 'string' ? v : null;
	} catch {
		return null;
	}
}

/** Removes the saved app (not the library) and loads the newest version from the server. */
export async function reloadFresh(): Promise<void> {
	try {
		const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
		await Promise.all(regs.map((r) => r.unregister()));
		if (typeof caches !== 'undefined') {
			await Promise.all((await caches.keys()).map((k) => caches.delete(k)));
		}
	} finally {
		location.reload();
	}
}

/**
 * `auto`: run at start-up; never reloads twice for the same build in one session, so a
 * server that keeps answering with a build this copy can't become doesn't loop.
 */
export async function checkForUpdate(
	current: string,
	opts: { auto: boolean },
	fetchFn: typeof fetch = fetch
): Promise<UpdateCheck> {
	const latest = await latestBuild(fetchFn);
	if (latest === null) return 'offline';
	if (latest === current) {
		sessionStorage.removeItem(FORCED_KEY);
		return 'latest';
	}
	if (opts.auto && sessionStorage.getItem(FORCED_KEY) === latest) return 'latest';
	sessionStorage.setItem(FORCED_KEY, latest);
	await reloadFresh();
	return 'updating';
}
