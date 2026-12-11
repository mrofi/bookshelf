/**
 * Parts of the API every Bookshelf server shares (see static/openapi.yaml):
 *
 * - GET /api/server: what this server is and which parts of the API it offers, so the app
 *   (Settings → Server) can check an address before using it.
 * - CORS: the app may be loaded from another origin than the server it talks to (anyone can
 *   point their app at their own server), so /api/* answers cross-origin requests. Every
 *   request is authorized by a bearer token, never by cookies, so any origin may call.
 *
 * - A bot check on creating things anonymously (a share page, a family, an icon): when the
 *   server names a challenge in /api/server, those requests need a token from it in the
 *   X-Challenge-Token header. A server key (X-Server-Key) skips it, for the owner's scripts.
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

/** The version of the API described in static/openapi.yaml (info.version). */
export const SERVER_API_VERSION = '1.2.0';

export interface ServerFeatures {
	reviews: boolean;
	share: boolean;
	family: boolean;
	/** GET /api/cover: reads covers the app can't read itself (added in 1.2). */
	cover?: boolean;
}

/** A bot check the app must pass before creating things. Only Turnstile for now. */
export interface ServerChallenge {
	provider: 'turnstile';
	siteKey: string;
}

export function serverInfo(
	features: ServerFeatures,
	name = '',
	challenge: ServerChallenge | null = null
): Response {
	return new Response(
		JSON.stringify({
			name,
			apiVersion: SERVER_API_VERSION,
			features,
			...(challenge ? { challenge } : {})
		}),
		{ headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } }
	);
}

export const CHALLENGE_HEADER = 'x-challenge-token';
export const SERVER_KEY_HEADER = 'x-server-key';
export const TURNSTILE_VERIFY = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';

/** Compares two secrets without leaking where they differ. */
export function sameSecret(a: string, b: string): boolean {
	if (!a || !b || a.length !== b.length) return false;
	let diff = 0;
	for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
	return diff === 0;
}

/** The server key in `X-Server-Key` or `Authorization: Bearer`, if it is this server's. */
export function hasServerKey(req: Request, serverKey: string | undefined): boolean {
	if (!serverKey) return false;
	const given =
		req.headers.get(SERVER_KEY_HEADER) ??
		/^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') ?? '')?.[1] ??
		'';
	return sameSecret(given, serverKey);
}

export type ChallengeResult =
	'ok' | 'challenge-required' | 'challenge-failed' | 'challenge-unavailable';

/**
 * Checks a creating request's bot-check token with the provider. Passes when the server has no
 * challenge set up (no secret) or the request carries the server key.
 */
export async function verifyChallenge(
	req: Request,
	opts: { secret?: string; serverKey?: string; fetchFn?: typeof fetch }
): Promise<ChallengeResult> {
	if (!opts.secret || hasServerKey(req, opts.serverKey)) return 'ok';
	const token = req.headers.get(CHALLENGE_HEADER) ?? '';
	if (!token || token.length > 2048) return 'challenge-required';
	const body = new FormData();
	body.set('secret', opts.secret);
	body.set('response', token);
	const ip = req.headers.get('cf-connecting-ip');
	if (ip) body.set('remoteip', ip);
	try {
		const res = await (opts.fetchFn ?? fetch)(TURNSTILE_VERIFY, {
			method: 'POST',
			body,
			signal: AbortSignal.timeout(10_000)
		});
		const data = (await res.json()) as { success?: boolean };
		return data.success === true ? 'ok' : 'challenge-failed';
	} catch {
		return 'challenge-unavailable';
	}
}

/** The answer to a request that didn't pass the bot check. */
export function challengeError(result: Exclude<ChallengeResult, 'ok'>): Response {
	return new Response(JSON.stringify({ error: result }), {
		status: result === 'challenge-unavailable' ? 503 : 403,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}

export const CORS_HEADERS: Record<string, string> = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
	'access-control-allow-headers': 'authorization, content-type, x-challenge-token, x-server-key',
	'access-control-expose-headers': 'retry-after',
	'access-control-max-age': '86400'
};

/** The answer to a CORS preflight (OPTIONS) for /api/*. */
export function preflight(): Response {
	return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** The same response, readable by pages on other origins. */
export function withCors(res: Response): Response {
	const out = new Response(res.body, res);
	for (const [k, v] of Object.entries(CORS_HEADERS)) out.headers.set(k, v);
	return out;
}
