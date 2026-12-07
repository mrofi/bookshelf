/**
 * A short on-device log of slow-path events (book lookups, how long a book page waited
 * for its data), so problems that only happen on a phone can be measured there.
 * Shown in Settings > About; never sent anywhere.
 */
const KEY = 'bookshelf:diagnostics';
const MAX = 80;

export interface DiagEntry {
	at: number;
	message: string;
}

export function readDiagnostics(): DiagEntry[] {
	try {
		const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
		return Array.isArray(v) ? (v as DiagEntry[]) : [];
	} catch {
		return [];
	}
}

export function diag(message: string): void {
	try {
		const log = readDiagnostics();
		log.push({ at: Date.now(), message });
		localStorage.setItem(KEY, JSON.stringify(log.slice(-MAX)));
	} catch {
		// storage unavailable
	}
}

export function clearDiagnostics(): void {
	try {
		localStorage.removeItem(KEY);
	} catch {
		// ignore
	}
}

/** One line per entry, with the time of day in milliseconds, for copying. */
export function formatDiagnostics(log: DiagEntry[]): string {
	return log
		.map((e) => {
			const d = new Date(e.at);
			const time = `${d.toLocaleTimeString([], { hour12: false })}.${String(d.getMilliseconds()).padStart(3, '0')}`;
			return `${time} ${e.message}`;
		})
		.join('\n');
}
