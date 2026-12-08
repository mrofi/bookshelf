/**
 * The Worker in front of the app's files. It only runs for /api/* and /s/* (see
 * run_worker_first in wrangler.jsonc); everything else is served straight from the built files.
 *
 * /api/reviews?title=&author=&isbn= reads the book's Goodreads rating and its review pages on
 * BookTrust and Common Sense Media (browsers may not read other sites' pages) and answers with short excerpts.
 * Answers are cached for a week, so each book's pages are fetched rarely.
 *
 * /api/share and /s/<id>: shared collections, kept in the SHARES KV namespace
 * (see src/lib/share-page.ts).
 */
import { FETCH_HEADERS, handleReviewsRequest } from '../src/lib/review-sources.js';
import { handleShareRequest, type ShareStore } from '../src/lib/share-page.js';

interface KV {
	get(key: string, type: 'text'): Promise<string | null>;
	get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
	put(key: string, value: string | ArrayBuffer): Promise<void>;
	delete(key: string): Promise<void>;
	list(opts: { prefix: string; limit?: number }): Promise<{ keys: { name: string }[] }>;
}
interface RateLimit {
	limit(opts: { key: string }): Promise<{ success: boolean }>;
}
interface Env {
	ASSETS: { fetch: (req: Request) => Promise<Response> };
	SHARES?: KV;
	/** Changes to shared pages per visitor address (see wrangler.jsonc). */
	SHARE_LIMITER?: RateLimit;
}
interface Ctx {
	waitUntil: (p: Promise<unknown>) => void;
}
declare const caches: CacheStorage & { default: Cache };

function kvStore(kv: KV): ShareStore {
	return {
		getText: (k) => kv.get(k, 'text'),
		getBytes: (k) => kv.get(k, 'arrayBuffer'),
		put: (k, v) => kv.put(k, v),
		delete: (k) => kv.delete(k),
		list: async (prefix) => (await kv.list({ prefix, limit: 1000 })).keys.map((k) => k.name)
	};
}

/** GET answers kept at the edge; `build` makes the answer when there is none. */
async function cached(
	req: Request,
	ctx: Ctx,
	build: () => Promise<Response | null>
): Promise<Response | null> {
	if (req.method !== 'GET') return build();
	const cache = caches.default;
	const key = new Request(req.url, { method: 'GET' });
	const hit = await cache.match(key);
	if (hit) return hit;
	const res = await build();
	if (res?.ok) ctx.waitUntil(cache.put(key, res.clone()));
	return res;
}

export default {
	async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
		const url = new URL(req.url);
		const path = url.pathname;

		if (path === '/api/reviews') {
			if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
			const res = await cached(req, ctx, () =>
				handleReviewsRequest(url, (u) =>
					fetch(u, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10_000) })
				)
			);
			return res!;
		}

		if (path === '/api/share' || path.startsWith('/api/share/') || path.startsWith('/s/')) {
			if (!env.SHARES) return new Response('Sharing is not set up', { status: 503 });
			// Anything but reading uses the day's KV writes: a burst from one address is refused.
			if (req.method !== 'GET' && req.method !== 'HEAD' && env.SHARE_LIMITER) {
				const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
				const { success } = await env.SHARE_LIMITER.limit({ key: ip });
				if (!success)
					return new Response(JSON.stringify({ error: 'slow-down' }), {
						status: 429,
						headers: { 'content-type': 'application/json', 'retry-after': '60' }
					});
			}
			const store = kvStore(env.SHARES);
			// Covers are named by their content, so the edge may keep them for good. Pages
			// change when the owner updates them, so they are not kept here.
			const res = /^\/s\/[A-Za-z0-9]+\/c\//.test(path)
				? await cached(req, ctx, () => handleShareRequest(req, store))
				: await handleShareRequest(req, store);
			return res ?? new Response('Not found', { status: 404 });
		}

		return path.startsWith('/api/')
			? new Response('Not found', { status: 404 })
			: env.ASSETS.fetch(req);
	}
};
