/**
 * The Worker in front of the app's files. It only runs for /api/* (see run_worker_first in
 * wrangler.jsonc); everything else is served straight from the built files.
 *
 * /api/reviews?title=&author=&isbn= reads the book's Goodreads rating and its review pages on
 * BookTrust and Common Sense Media (browsers may not read other sites' pages) and answers with short excerpts.
 * Answers are cached for a week, so each book's pages are fetched rarely.
 */
import { FETCH_HEADERS, handleReviewsRequest } from '../src/lib/review-sources.js';

interface Env {
	ASSETS: { fetch: (req: Request) => Promise<Response> };
}
interface Ctx {
	waitUntil: (p: Promise<unknown>) => void;
}
declare const caches: CacheStorage & { default: Cache };

export default {
	async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
		const url = new URL(req.url);
		if (url.pathname !== '/api/reviews') {
			return url.pathname.startsWith('/api/')
				? new Response('Not found', { status: 404 })
				: env.ASSETS.fetch(req);
		}
		if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });

		const cache = caches.default;
		const key = new Request(url.toString(), { method: 'GET' });
		const hit = await cache.match(key);
		if (hit) return hit;

		const res = await handleReviewsRequest(url, (u) =>
			fetch(u, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10_000) })
		);
		if (res.ok) ctx.waitUntil(cache.put(key, res.clone()));
		return res;
	}
};
