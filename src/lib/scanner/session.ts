/** Rapid-scan session list, kept per tab so it survives visiting a book and coming back. */
export const SCAN_SESSION_KEY = 'scan.session';

function store(): Storage | null {
	try {
		return typeof sessionStorage === 'undefined' ? null : sessionStorage;
	} catch {
		return null; // storage blocked
	}
}

export function loadScanSession(): string[] {
	try {
		const raw = store()?.getItem(SCAN_SESSION_KEY);
		const v: unknown = raw ? JSON.parse(raw) : [];
		return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
	} catch {
		return [];
	}
}

export function saveScanSession(ids: string[]): void {
	try {
		store()?.setItem(SCAN_SESSION_KEY, JSON.stringify(ids));
	} catch {
		// quota or blocked storage: the list just won't survive navigation
	}
}

export function clearScanSession(): void {
	try {
		store()?.removeItem(SCAN_SESSION_KEY);
	} catch {
		// ignore
	}
}
