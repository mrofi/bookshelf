/**
 * GET /api/cover?url=<https image>: a book cover, read by the server for the app.
 *
 * The app keeps every cover on the phone so it shows offline. It can only keep an image
 * whose site lets other sites read it (CORS); Google Books' covers, for one, don't. For
 * those the app asks here: the server reads the image and hands it back, readable.
 *
 * Only images (JPEG, PNG, WebP, GIF, by their first bytes), at most COVER_MAX_BYTES, over https.
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

export const COVER_MAX_BYTES = 3_000_000;

const json = (data: unknown, status: number) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});

/** The image type from its first bytes, or null. */
export function coverType(b: Uint8Array): string | null {
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
	if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
	if (
		b[0] === 0x52 &&
		b[1] === 0x49 &&
		b[2] === 0x46 &&
		b[3] === 0x46 &&
		b[8] === 0x57 &&
		b[9] === 0x45 &&
		b[10] === 0x42 &&
		b[11] === 0x50
	)
		return 'image/webp';
	return null;
}

/** The https address asked for, or null. */
export function coverTarget(url: URL): URL | null {
	const raw = url.searchParams.get('url') ?? '';
	if (!raw || raw.length > 2000) return null;
	try {
		const u = new URL(raw);
		if (u.protocol !== 'https:' || u.username || u.password) return null;
		// Not the server itself (a loop), nor addresses meant for one machine or network.
		if (u.host === url.host) return null;
		if (/^(localhost|\[|\d+\.\d+\.\d+\.\d+$)/i.test(u.hostname)) return null;
		return u;
	} catch {
		return null;
	}
}

/** Answers GET /api/cover. */
export async function handleCoverRequest(
	req: Request,
	fetchFn: (url: string, init: RequestInit) => Promise<Response> = fetch
): Promise<Response> {
	if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method' }, 405);
	const target = coverTarget(new URL(req.url));
	if (!target) return json({ error: 'bad-url' }, 400);
	let res: Response;
	try {
		res = await fetchFn(target.href, {
			headers: { accept: 'image/*', 'user-agent': 'Mozilla/5.0 (compatible; BookshelfCovers/1.0)' },
			redirect: 'follow',
			signal: AbortSignal.timeout(10_000)
		});
	} catch {
		return json({ error: 'unreachable' }, 502);
	}
	if (!res.ok) return json({ error: 'not-found' }, res.status === 404 ? 404 : 502);
	if (Number(res.headers.get('content-length') ?? 0) > COVER_MAX_BYTES)
		return json({ error: 'too large' }, 413);
	const bytes = new Uint8Array(await res.arrayBuffer());
	if (bytes.length > COVER_MAX_BYTES) return json({ error: 'too large' }, 413);
	const type = coverType(bytes);
	if (!type) return json({ error: 'not-an-image' }, 415);
	return new Response(req.method === 'HEAD' ? null : bytes, {
		headers: {
			'content-type': type,
			// A cover at an address rarely changes; the edge and the phone may keep it.
			'cache-control': 'public, max-age=2592000',
			'x-content-type-options': 'nosniff'
		}
	});
}
