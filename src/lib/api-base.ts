/**
 * Which server the app talks to for /api/* (reviews, shared collections, family libraries).
 *
 * By default it is the server the app was loaded from (same origin, `''`). Anyone may run
 * their own server instead: one that answers the API described in static/openapi.yaml (the
 * docs are at /docs/api/). The address is kept on this phone only (localStorage, so it is
 * read synchronously and never written into backups).
 *
 * The phone's app icon (/api/icon) always goes to the app's own origin: the home-screen
 * manifest that lists it is served from there.
 */

export const SERVER_KEY = 'bookshelf:server';

/** The API version this app speaks; a server's /api/server answer must have the same major. */
export const API_VERSION = '1.0.0';

/**
 * A server address as typed ("books.example.com", "https://x.dev/", "http://localhost:8787")
 * in its canonical form: an origin plus an optional path without a trailing slash, or null
 * when it cannot be used. Plain http is allowed only for localhost and private addresses
 * (testing), since browsers block it from an https page anyway.
 */
export function normalizeServer(input: string): string | null {
	let s = input.trim();
	if (!s) return null;
	if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(s)) s = `https://${s}`;
	let u: URL;
	try {
		u = new URL(s);
	} catch {
		return null;
	}
	if (u.username || u.password || u.search || u.hash) return null;
	const local =
		/^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+)$/.test(
			u.hostname
		);
	if (u.protocol !== 'https:' && !(u.protocol === 'http:' && local)) return null;
	const path = u.pathname.replace(/\/+$/, '');
	// The API's own prefix is added by apiUrl: "https://x/api" means "https://x".
	return u.origin + path.replace(/\/api$/, '');
}

/** The chosen server ('' = the app's own). */
export function getServer(): string {
	try {
		return localStorage.getItem(SERVER_KEY) ?? '';
	} catch {
		return '';
	}
}

/** Saves the server ('' or null for the app's own). Returns what was kept. */
export function setServer(value: string | null): string {
	const v = value ? (normalizeServer(value) ?? '') : '';
	const own = typeof location !== 'undefined' ? location.origin : '';
	const keep = v === own ? '' : v;
	try {
		if (keep) localStorage.setItem(SERVER_KEY, keep);
		else localStorage.removeItem(SERVER_KEY);
	} catch {
		// storage unavailable: stays on the app's own server
	}
	return keep;
}

/** The address of an API path ("/api/…") on the chosen server. */
export function apiUrl(path: string, server = getServer()): string {
	return server + path;
}

/** What a server says about itself (GET /api/server). */
export interface ServerInfo {
	name: string;
	apiVersion: string;
	features: { reviews: boolean; share: boolean; family: boolean };
}

export type ServerCheck =
	| { ok: true; info: ServerInfo }
	| { ok: false; reason: 'invalid' | 'unreachable' | 'not-bookshelf' | 'version' };

/** Asks a server what it is, before the app starts using it. */
export async function checkServer(
	input: string,
	fetchFn: typeof fetch = fetch
): Promise<ServerCheck> {
	const server = input.trim() ? normalizeServer(input) : '';
	if (server === null) return { ok: false, reason: 'invalid' };
	let res: Response;
	try {
		res = await fetchFn(apiUrl('/api/server', server), { signal: AbortSignal.timeout(10_000) });
	} catch {
		return { ok: false, reason: 'unreachable' };
	}
	const data = (await res.json().catch(() => null)) as Partial<ServerInfo> | null;
	if (!res.ok || !data || typeof data.apiVersion !== 'string' || !data.features)
		return { ok: false, reason: 'not-bookshelf' };
	if (data.apiVersion.split('.')[0] !== API_VERSION.split('.')[0])
		return { ok: false, reason: 'version' };
	const f = data.features as Partial<ServerInfo['features']>;
	return {
		ok: true,
		info: {
			name: typeof data.name === 'string' ? data.name : '',
			apiVersion: data.apiVersion,
			features: { reviews: !!f.reviews, share: !!f.share, family: !!f.family }
		}
	};
}
