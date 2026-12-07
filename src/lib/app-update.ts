/**
 * Makes sure an old saved copy of the app gets replaced: a phone could keep serving one
 * indefinitely. Asks the server for the newest build and, if this copy is older, lets the
 * service worker update (only changed files are downloaded); if that doesn't happen within
 * GENTLE_UPDATE_MS, drops the saved app files (never IndexedDB, so books are untouched).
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

/** How long the service worker gets to update itself before the saved app is dropped. */
export const GENTLE_UPDATE_MS = 15_000;

/** Saved cover images aren't part of the app and stay usable across versions. */
const KEEP_CACHES = new Set(['covers']);

/**
 * The normal way: ask the service worker to fetch the new version. It downloads only the
 * files that changed, then takes over (skipWaiting), and we reload. Resolves false when
 * there is no service worker or it hasn't taken over within `timeoutMs`.
 */
export async function updateViaServiceWorker(timeoutMs = GENTLE_UPDATE_MS): Promise<boolean> {
	const sw = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined;
	const reg = await sw?.getRegistration().catch(() => undefined);
	if (!sw || !reg) return false;
	const tookOver = new Promise<boolean>((resolve) => {
		const timer = setTimeout(() => resolve(false), timeoutMs);
		sw.addEventListener(
			'controllerchange',
			() => {
				clearTimeout(timer);
				resolve(true);
			},
			{ once: true }
		);
	});
	await reg.update().catch(() => {});
	return tookOver;
}

/** Removes the saved app (not the library) and loads the newest version from the server. */
export async function reloadFresh(): Promise<void> {
	try {
		const regs = (await navigator.serviceWorker?.getRegistrations()) ?? [];
		await Promise.all(regs.map((r) => r.unregister()));
		if (typeof caches !== 'undefined') {
			const keys = (await caches.keys()).filter((k) => !KEEP_CACHES.has(k));
			await Promise.all(keys.map((k) => caches.delete(k)));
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
	if (await updateViaServiceWorker()) location.reload();
	else await reloadFresh();
	return 'updating';
}
