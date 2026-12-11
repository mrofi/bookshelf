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
 *
 * /api/family/*: family libraries, synced through the FAMILY_DB D1 database, with photos'
 * images in SHARES (see src/lib/family-sync.ts).
 *
 * /api/server: what this server offers. Every /api/* answer may be read from other origins
 * (CORS), so an app loaded elsewhere can use this server (see src/lib/api-server.ts). The
 * whole API is described in static/openapi.yaml, with docs at /docs/api/.
 *
 * Abuse: creating a share page, a family or an icon needs a Turnstile token when
 * TURNSTILE_SITE_KEY and TURNSTILE_SECRET are set (SERVER_KEY skips it, for the owner's
 * scripts). Share pages expire SHARE_TTL_DAYS after their last change; a daily run removes
 * families idle for FAMILY_IDLE_DAYS. /api/admin/* (SERVER_KEY) takes pages and families down.
 */
import { handleIconRequest, iconFromCookie, manifestWithIcon } from '../src/lib/app-icon-server.js';
import { FETCH_HEADERS, handleReviewsRequest } from '../src/lib/review-sources.js';
import { handleCoverRequest } from '../src/lib/cover-proxy.js';
import { deleteShare, handleShareRequest, type ShareStore } from '../src/lib/share-page.js';
import {
	d1FamilyStore,
	deleteFamily,
	handleFamilyRequest,
	sweepIdleFamilies,
	type BlobCleaner,
	type D1Like
} from '../src/lib/family-sync.js';
import {
	challengeError,
	hasServerKey,
	preflight,
	serverInfo,
	verifyChallenge,
	withCors
} from '../src/lib/api-server.js';

interface KV {
	get(key: string, type: 'text'): Promise<string | null>;
	get(key: string, type: 'arrayBuffer'): Promise<ArrayBuffer | null>;
	put(key: string, value: string | ArrayBuffer, opts?: { expirationTtl?: number }): Promise<void>;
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
	/** Family libraries' shared records (see src/lib/family-sync.ts). */
	FAMILY_DB?: D1Like;
	/** Shown by GET /api/server (a [vars] entry in wrangler.jsonc); optional. */
	SERVER_NAME?: string;
	/** Turnstile's public site key (vars) and secret (`wrangler secret put`): both, or no check. */
	TURNSTILE_SITE_KEY?: string;
	TURNSTILE_SECRET?: string;
	/** The owner's key (secret): skips the bot check and opens /api/admin/*. */
	SERVER_KEY?: string;
	/** Days a share page lives after its last change (default 365; 0 = forever). */
	SHARE_TTL_DAYS?: string;
	/** Days without use before a family is removed (default 365; 0 = never). */
	FAMILY_IDLE_DAYS?: string;
}
interface Ctx {
	waitUntil: (p: Promise<unknown>) => void;
}
declare const caches: CacheStorage & { default: Cache };

function kvStore(kv: KV): ShareStore {
	return {
		getText: (k) => kv.get(k, 'text'),
		getBytes: (k) => kv.get(k, 'arrayBuffer'),
		// KV refuses expiries under a minute.
		put: (k, v, ttl) => (ttl ? kv.put(k, v, { expirationTtl: Math.max(60, ttl) }) : kv.put(k, v)),
		delete: (k) => kv.delete(k),
		list: async (prefix) => (await kv.list({ prefix, limit: 1000 })).keys.map((k) => k.name)
	};
}

function blobCleaner(kv: KV): BlobCleaner {
	return {
		list: async (prefix) => (await kv.list({ prefix, limit: 1000 })).keys.map((k) => k.name),
		delete: (k) => kv.delete(k)
	};
}

/** A whole number of days from a var, or the default. */
const days = (v: string | undefined, fallback: number) => {
	const n = Number(v);
	return v !== undefined && v !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
};

const challengeOn = (env: Env) => !!(env.TURNSTILE_SITE_KEY && env.TURNSTILE_SECRET);

/** The bot check for a request that creates something; null when it passes. */
async function checkCreator(req: Request, env: Env): Promise<Response | null> {
	if (!challengeOn(env)) return null;
	const result = await verifyChallenge(req, {
		secret: env.TURNSTILE_SECRET,
		serverKey: env.SERVER_KEY
	});
	return result === 'ok' ? null : challengeError(result);
}

const json = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});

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

/** A part of the API this deployment doesn't offer (see GET /api/server). */
const notSetUp = () =>
	new Response(JSON.stringify({ error: 'not-set-up' }), {
		status: 503,
		headers: { 'content-type': 'application/json' }
	});

export default {
	async fetch(req: Request, env: Env, ctx: Ctx): Promise<Response> {
		if (!new URL(req.url).pathname.startsWith('/api/')) return route(req, env, ctx);
		if (req.method === 'OPTIONS') return preflight();
		return withCors(await route(req, env, ctx));
	},

	/** Daily (triggers.crons in wrangler.jsonc): removes families nobody has used for a long time. */
	async scheduled(_event: unknown, env: Env): Promise<void> {
		if (!env.FAMILY_DB || !env.SHARES) return;
		const removed = await sweepIdleFamilies(
			d1FamilyStore(env.FAMILY_DB),
			blobCleaner(env.SHARES),
			Date.now(),
			days(env.FAMILY_IDLE_DAYS, 365)
		);
		if (removed.length) console.log(`removed ${removed.length} idle families`);
	}
};

async function route(req: Request, env: Env, ctx: Ctx): Promise<Response> {
	const url = new URL(req.url);
	const path = url.pathname;

	if (path === '/api/server') {
		if (req.method !== 'GET' && req.method !== 'HEAD')
			return new Response('Method not allowed', { status: 405 });
		return serverInfo(
			{
				reviews: true,
				share: !!env.SHARES,
				family: !!(env.FAMILY_DB && env.SHARES),
				cover: true
			},
			env.SERVER_NAME ?? '',
			challengeOn(env) ? { provider: 'turnstile', siteKey: env.TURNSTILE_SITE_KEY! } : null
		);
	}

	// The owner's takedowns. Without a server key set, they don't exist.
	const admin = /^\/api\/admin\/(shares|families)\/([A-Za-z0-9]{6,40})$/.exec(path);
	if (path.startsWith('/api/admin/')) {
		if (!env.SERVER_KEY || !admin) return json({ error: 'not-found' }, 404);
		if (!hasServerKey(req, env.SERVER_KEY)) return json({ error: 'forbidden' }, 403);
		if (req.method !== 'DELETE') return json({ error: 'method' }, 405);
		if (!env.SHARES) return notSetUp();
		const found =
			admin[1] === 'shares'
				? await deleteShare(kvStore(env.SHARES), admin[2]!)
				: env.FAMILY_DB
					? await deleteFamily(d1FamilyStore(env.FAMILY_DB), blobCleaner(env.SHARES), admin[2]!)
					: false;
		return found ? json({ ok: true }) : json({ error: 'not-found' }, 404);
	}

	if (path === '/api/cover') {
		// Answers are kept at the edge; only reading a new cover counts against the limit.
		const res = await cached(req, ctx, async () => {
			if (env.SHARE_LIMITER) {
				const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
				const { success } = await env.SHARE_LIMITER.limit({ key: `cover:${ip}` });
				if (!success)
					return new Response(JSON.stringify({ error: 'slow-down' }), {
						status: 429,
						headers: { 'content-type': 'application/json', 'retry-after': '60' }
					});
			}
			return handleCoverRequest(req);
		});
		return res!;
	}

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
		if (!env.SHARES) return notSetUp();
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
		if (path === '/api/share' && req.method === 'POST') {
			const refused = await checkCreator(req, env);
			if (refused) return refused;
		}
		const store = kvStore(env.SHARES);
		const opts = { ttlDays: days(env.SHARE_TTL_DAYS, 365) };
		// Covers are named by their content, so the edge may keep them for good. Pages
		// change when the owner updates them, so they are not kept here.
		const res = /^\/s\/[A-Za-z0-9]+\/c\//.test(path)
			? await cached(req, ctx, () => handleShareRequest(req, store, Date.now(), opts))
			: await handleShareRequest(req, store, Date.now(), opts);
		return res ?? new Response('Not found', { status: 404 });
	}

	if (path === '/manifest.webmanifest') {
		// This phone's chosen icon, if any (cookie set by the app).
		const hash = iconFromCookie(req.headers.get('cookie'));
		const res = await env.ASSETS.fetch(req);
		if (!hash || !res.ok) return res;
		const manifest = (await res.json()) as Record<string, unknown>;
		return new Response(JSON.stringify(manifestWithIcon(manifest, hash)), {
			headers: {
				'content-type': 'application/manifest+json',
				'cache-control': 'no-cache',
				vary: 'Cookie'
			}
		});
	}

	if (path === '/api/icon' || path.startsWith('/api/icon/')) {
		if (!env.SHARES) return notSetUp();
		if (req.method === 'POST' && env.SHARE_LIMITER) {
			const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
			const { success } = await env.SHARE_LIMITER.limit({ key: `icon:${ip}` });
			if (!success)
				return new Response(JSON.stringify({ error: 'slow-down' }), {
					status: 429,
					headers: { 'content-type': 'application/json', 'retry-after': '60' }
				});
		}
		if (path === '/api/icon' && req.method === 'POST') {
			const refused = await checkCreator(req, env);
			if (refused) return refused;
		}
		const kv = env.SHARES;
		const res = await handleIconRequest(req, {
			getBytes: (k) => kv.get(k, 'arrayBuffer'),
			put: (k, v) => kv.put(k, v)
		});
		return res ?? new Response('Not found', { status: 404 });
	}

	if (path === '/api/family' || path.startsWith('/api/family/')) {
		if (!env.FAMILY_DB || !env.SHARES) return notSetUp();
		if (req.method !== 'GET' && req.method !== 'HEAD' && env.SHARE_LIMITER) {
			const ip = req.headers.get('cf-connecting-ip') ?? 'unknown';
			const { success } = await env.SHARE_LIMITER.limit({ key: `family:${ip}` });
			if (!success)
				return new Response(JSON.stringify({ error: 'slow-down' }), {
					status: 429,
					headers: { 'content-type': 'application/json', 'retry-after': '60' }
				});
		}
		if (path === '/api/family' && req.method === 'POST') {
			const refused = await checkCreator(req, env);
			if (refused) return refused;
		}
		const kv = env.SHARES;
		const res = await handleFamilyRequest(req, d1FamilyStore(env.FAMILY_DB), {
			getBytes: (k) => kv.get(k, 'arrayBuffer'),
			put: (k, v) => kv.put(k, v)
		});
		return res ?? new Response('Not found', { status: 404 });
	}

	return path.startsWith('/api/')
		? new Response('Not found', { status: 404 })
		: env.ASSETS.fetch(req);
}
