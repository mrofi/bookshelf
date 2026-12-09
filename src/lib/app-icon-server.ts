/**
 * The app icon a phone chose, for its home screen.
 *
 * The phone makes a 512×512 PNG (a picked icon on a colour, or its own picture) and sends it
 * to POST /api/icon; it is kept under its SHA-256 and served at /api/icon/<hash>.png. The phone
 * keeps the hash in a cookie (`bs_icon`), and /manifest.webmanifest, asked for with that
 * cookie, lists the icon, so installing the app (or Chrome's next check of an installed one)
 * uses it.
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

export interface IconStore {
	getBytes(key: string): Promise<ArrayBuffer | null>;
	put(key: string, value: ArrayBuffer): Promise<void>;
}

export const ICON_COOKIE = 'bs_icon';
export const ICON_SIZE = 512;
/** Bytes of one icon: a photo as a 512 PNG is well under this. */
export const ICON_MAX_BYTES = 1_000_000;

const HASH = /^[a-f0-9]{64}$/;
const key = (hash: string) => `icon/${hash}`;

const json = (data: unknown, status = 200) =>
	new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json' }
	});

async function sha256Hex(bytes: ArrayBuffer): Promise<string> {
	const d = await crypto.subtle.digest('SHA-256', bytes);
	return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** A PNG of exactly ICON_SIZE × ICON_SIZE (read from its header). */
export function isIconPng(bytes: Uint8Array): boolean {
	const sig = [137, 80, 78, 71, 13, 10, 26, 10];
	if (bytes.length < 24 || sig.some((b, i) => bytes[i] !== b)) return false;
	// IHDR comes first: width and height are big-endian at 16 and 20.
	const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
	return v.getUint32(16) === ICON_SIZE && v.getUint32(20) === ICON_SIZE;
}

/** The icon hash in a Cookie header, if any. */
export function iconFromCookie(cookie: string | null): string | null {
	const m = new RegExp(`(?:^|;\\s*)${ICON_COOKIE}=([a-f0-9]{64})(?:;|$)`).exec(cookie ?? '');
	return m ? m[1]! : null;
}

/** The app's manifest with the chosen icon in place of the default ones. */
export interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose: string;
}

export function manifestWithIcon<M extends Record<string, unknown>>(
	manifest: M,
	hash: string
): Omit<M, 'icons'> & { icons: ManifestIcon[] } {
	const src = `/api/icon/${hash}.png`;
	const size = `${ICON_SIZE}x${ICON_SIZE}`;
	const icons: ManifestIcon[] = [
		{ src, sizes: size, type: 'image/png', purpose: 'any' },
		{ src, sizes: size, type: 'image/png', purpose: 'maskable' }
	];
	return { ...manifest, icons };
}

/** /api/icon and /api/icon/<hash>.png; null for other paths. */
export async function handleIconRequest(req: Request, store: IconStore): Promise<Response | null> {
	const path = new URL(req.url).pathname;
	if (path === '/api/icon') {
		if (req.method !== 'POST') return json({ error: 'method' }, 405);
		const body = await req.arrayBuffer();
		if (body.byteLength > ICON_MAX_BYTES) return json({ error: 'too-big' }, 413);
		if (!isIconPng(new Uint8Array(body))) return json({ error: 'not-an-icon' }, 400);
		const hash = await sha256Hex(body);
		if (!(await store.getBytes(key(hash)))) await store.put(key(hash), body);
		return json({ hash, url: `/api/icon/${hash}.png` });
	}
	const m = /^\/api\/icon\/([a-f0-9]{64})\.png$/.exec(path);
	if (!m) return null;
	if (req.method !== 'GET' && req.method !== 'HEAD') return json({ error: 'method' }, 405);
	const bytes = HASH.test(m[1]!) ? await store.getBytes(key(m[1]!)) : null;
	if (!bytes) return new Response('Not found', { status: 404 });
	return new Response(req.method === 'HEAD' ? null : bytes, {
		headers: {
			'content-type': 'image/png',
			// Named by its content: it never changes.
			'cache-control': 'public, max-age=31536000, immutable'
		}
	});
}
