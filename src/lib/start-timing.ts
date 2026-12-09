/**
 * How long the last app start took until the library showed its books, so a slow start
 * on a phone can be measured instead of guessed. Shown in Settings > About.
 */
const KEY = 'bookshelf:startTiming';

export interface StartTiming {
	/** Milliseconds from opening the app to the book list being on screen. */
	ms: number;
	at: number;
}

let recorded = false;

let markStarted: () => void = () => {};
/** Resolves once the first page has its data (or was left): background work can begin. */
const started = new Promise<void>((resolve) => (markStarted = resolve));

/**
 * Waits until the app has shown its first page (at most `maxMs`), then for a quiet moment,
 * so background work (family sync, lookups) doesn't compete with the first screen.
 */
export async function afterStartup(maxMs = 2500): Promise<void> {
	await Promise.race([started, new Promise((r) => setTimeout(r, maxMs))]);
	await new Promise<void>((resolve) => {
		const w = globalThis as { requestIdleCallback?: (cb: () => void, o?: object) => number };
		if (w.requestIdleCallback) w.requestIdleCallback(() => resolve(), { timeout: 1500 });
		else setTimeout(resolve, 200);
	});
}

/** Call when the library first has its books. Only the page the app opened on counts. */
export function recordLibraryReady(now = performance.now()): void {
	markStarted();
	if (recorded) return;
	recorded = true;
	try {
		localStorage.setItem(KEY, JSON.stringify({ ms: Math.round(now), at: Date.now() }));
	} catch {
		// storage unavailable
	}
}

/** Library opened later in the visit (after another page): not a start-up measurement. */
export function skipStartTiming(): void {
	markStarted();
	recorded = true;
}

export function lastStartTiming(): StartTiming | null {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? 'null') as StartTiming | null;
		return v && typeof v.ms === 'number' ? v : null;
	} catch {
		return null;
	}
}
