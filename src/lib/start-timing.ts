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

/** Call when the library first has its books. Only the page the app opened on counts. */
export function recordLibraryReady(now = performance.now()): void {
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
