/**
 * Parts of the API every Bookshelf server shares (see static/openapi.yaml):
 *
 * - GET /api/server: what this server is and which parts of the API it offers, so the app
 *   (Settings → Server) can check an address before using it.
 * - CORS: the app may be loaded from another origin than the server it talks to (anyone can
 *   point their app at their own server), so /api/* answers cross-origin requests. Every
 *   request is authorized by a bearer token, never by cookies, so any origin may call.
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

/** The version of the API described in static/openapi.yaml (info.version). */
export const SERVER_API_VERSION = '1.0.0';

export interface ServerFeatures {
	reviews: boolean;
	share: boolean;
	family: boolean;
}

export function serverInfo(features: ServerFeatures, name = ''): Response {
	return new Response(JSON.stringify({ name, apiVersion: SERVER_API_VERSION, features }), {
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}

export const CORS_HEADERS: Record<string, string> = {
	'access-control-allow-origin': '*',
	'access-control-allow-methods': 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS',
	'access-control-allow-headers': 'authorization, content-type',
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
