/**
 * The bot check before creating something on a server (a shared page, a family, an app icon).
 *
 * A server that wants one names it in GET /api/server (`challenge`, see #lib/api-server.ts).
 * The app then runs it here and sends its token in the X-Challenge-Token header. Turnstile
 * usually passes without showing anything; when it needs the person, a small box appears at
 * the bottom of the screen. Its script is loaded only when needed.
 */
import { apiUrl } from '#lib/api-base.js';

export class ChallengeFailed extends Error {
	constructor(readonly code: 'challenge-failed' | 'offline') {
		super(code);
	}
}

interface Challenge {
	provider: string;
	siteKey: string;
}

/** What each server asked for, kept for a while (servers rarely change it). */
const known = new Map<string, { at: number; challenge: Challenge | null }>();
const KEEP_MS = 10 * 60_000;

async function challengeOf(server: string): Promise<Challenge | null> {
	const hit = known.get(server);
	if (hit && Date.now() - hit.at < KEEP_MS) return hit.challenge;
	let res: Response;
	try {
		res = await fetch(apiUrl('/api/server', server), { signal: AbortSignal.timeout(10_000) });
	} catch {
		throw new ChallengeFailed('offline');
	}
	const data = (await res.json().catch(() => null)) as { challenge?: Partial<Challenge> } | null;
	const c = data?.challenge;
	const challenge =
		res.ok && c && typeof c.provider === 'string' && typeof c.siteKey === 'string'
			? { provider: c.provider, siteKey: c.siteKey }
			: null;
	known.set(server, { at: Date.now(), challenge });
	return challenge;
}

interface Turnstile {
	render(el: HTMLElement, opts: Record<string, unknown>): string;
	remove(id: string): void;
}
declare global {
	interface Window {
		turnstile?: Turnstile;
	}
}

let script: Promise<Turnstile> | null = null;
function loadTurnstile(): Promise<Turnstile> {
	if (window.turnstile) return Promise.resolve(window.turnstile);
	script ??= new Promise<Turnstile>((resolve, reject) => {
		if (window.turnstile) return resolve(window.turnstile);
		const el = document.createElement('script');
		el.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
		el.async = true;
		el.onload = () =>
			window.turnstile ? resolve(window.turnstile) : reject(new Error('no turnstile'));
		el.onerror = () => reject(new Error('turnstile failed to load'));
		document.head.appendChild(el);
	}).catch((e) => {
		script = null;
		throw e;
	});
	return script;
}

/** Runs Turnstile once and returns its token. */
async function turnstileToken(siteKey: string): Promise<string> {
	let ts: Turnstile;
	try {
		ts = await loadTurnstile();
	} catch {
		throw new ChallengeFailed(navigator.onLine === false ? 'offline' : 'challenge-failed');
	}
	const box = document.createElement('div');
	// Above everything, also an open dialog (which turns off pointer events outside it).
	box.style.cssText =
		'position:fixed;left:50%;bottom:5.5rem;transform:translateX(-50%);z-index:2147483647;pointer-events:auto';
	document.body.appendChild(box);
	let id = '';
	try {
		return await new Promise<string>((resolve, reject) => {
			const fail = () => reject(new ChallengeFailed('challenge-failed'));
			const timer = setTimeout(fail, 120_000);
			id = ts.render(box, {
				sitekey: siteKey,
				appearance: 'interaction-only',
				callback: (token: string) => {
					clearTimeout(timer);
					resolve(token);
				},
				'error-callback': () => {
					clearTimeout(timer);
					fail();
				},
				'timeout-callback': fail,
				'expired-callback': fail
			});
		});
	} finally {
		try {
			if (id) ts.remove(id);
		} catch {
			// already gone
		}
		box.remove();
	}
}

/**
 * The headers a creating request to `server` ('' for the app's own) needs: the bot check's
 * token if the server asks for one, otherwise none. Throws ChallengeFailed.
 */
export async function challengeHeaders(server: string): Promise<Record<string, string>> {
	const c = await challengeOf(server);
	if (!c) return {};
	// Only Turnstile is known; a server asking for something else gets no token and will say so.
	if (c.provider !== 'turnstile') return {};
	return { 'x-challenge-token': await turnstileToken(c.siteKey) };
}

/** For tests. */
export function forgetChallenges(): void {
	known.clear();
}
