/**
 * Shared collections: a view-only page anyone with the link can open.
 *
 * The app shares in two steps, so no single request does much work (the free Workers plan
 * gives each request about 10 ms of CPU) and a share cut short can be finished later:
 *
 * 1. POST /api/share (or PUT /api/share/<id> to replace it) with the page's text: names,
 *    authors, descriptions, and for covers either a web address or the SHA-256 of an image
 *    the app will upload. The answer lists the images the server does not have yet.
 * 2. POST /api/share/<id>/covers with up to 12 of those images at a time (about 6 ms of CPU).
 *
 * The page is at /s/<id>; covers not uploaded yet show the placeholder. A secret token,
 * kept on the device that shared, is needed for anything but reading.
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

/** Where snapshots and covers are kept: Workers KV in production, a Map in dev. */
export interface ShareStore {
	getText(key: string): Promise<string | null>;
	getBytes(key: string): Promise<ArrayBuffer | null>;
	/** `ttl`: seconds until the key is removed by itself (none: kept until deleted). */
	put(key: string, value: string | ArrayBuffer, ttl?: number): Promise<void>;
	delete(key: string): Promise<void>;
	/** Keys starting with `prefix` (up to 1000: one list operation). */
	list(prefix: string): Promise<string[]>;
}

/** One book as the app sends it. `coverHash` names an image sent in step 2. */
export interface ShareBookInput {
	title: string;
	subtitle?: string;
	authors?: string[];
	publisher?: string;
	year?: string;
	pages?: number | null;
	isbn?: string | null;
	description?: string;
	coverHash?: string | null;
	coverUrl?: string | null;
	/** Sent only when the owner chose to show them (see SHARE_FIELDS). */
	language?: string;
	tags?: string[];
	labels?: { name: string; values: string[] }[];
	reading?: 'reading' | 'finished' | '';
	/** Already formatted, e.g. "Rp 120.000". */
	price?: string;
	purchaseDate?: string;
	note?: string;
}

/** What the owner can choose to show; the title is always shown. */
export const SHARE_FIELDS = [
	'cover',
	'authors',
	'subtitle',
	'description',
	'publisher',
	'year',
	'pages',
	'isbn',
	'language',
	'tags',
	'labels',
	'reading',
	'price',
	'purchaseDate',
	'note'
] as const;
export type ShareField = (typeof SHARE_FIELDS)[number];
/** Shown unless the owner changes it: catalogue details only, nothing personal. */
export const DEFAULT_SHARE_FIELDS: ShareField[] = [
	'cover',
	'authors',
	'subtitle',
	'description',
	'publisher',
	'year',
	'pages',
	'isbn'
];

export interface ShareInput {
	name: string;
	/** 'en' or 'id': the language of the page's few words. */
	locale?: string;
	books: ShareBookInput[];
	/** Number labels' totals or averages over the shared books, for the line under the name. */
	totals?: ShareTotal[];
	/** The page's colours (the owner's choice of theme); left out for the default ones. */
	colors?: PageColors | null;
}

/** Colours of the shared page, as "#rrggbb", for light and dark screens. */
export interface PageColors {
	light: PagePalette;
	dark: PagePalette;
}
export const PALETTE_KEYS = ['bg', 'fg', 'muted', 'card', 'line', 'accent'] as const;
export type PagePalette = Record<(typeof PALETTE_KEYS)[number], string>;

export interface ShareTotal {
	name: string;
	kind: 'sum' | 'average';
	value: number;
}

export interface SharedBook {
	title: string;
	subtitle: string;
	authors: string[];
	publisher: string;
	year: string;
	pages: number | null;
	isbn: string;
	description: string;
	/** 'k:<hash>' for an uploaded image (served at /s/<id>/c/<hash>), or an https URL. */
	cover: string | null;
	language?: string;
	tags?: string[];
	labels?: { name: string; values: string[] }[];
	reading?: 'reading' | 'finished' | '';
	price?: string;
	purchaseDate?: string;
	note?: string;
}

export interface StoredShare {
	v: 1;
	name: string;
	locale: 'en' | 'id';
	books: SharedBook[];
	totals?: ShareTotal[];
	colors?: PageColors | null;
	createdAt: number;
	updatedAt: number;
	tokenHash: string;
}

/**
 * How long a page lives after its last change, unless the server says otherwise; 0 keeps pages
 * forever. Updating a page starts the time again. Covers live twice as long (a page updated
 * often re-uploads covers that expired: they come back as `missing`).
 */
export const SHARE_TTL_DAYS = 365;

export interface ShareOptions {
	/** Days a page lives after its last change; 0 = forever. */
	ttlDays?: number;
}

export const SHARE_LIMITS = {
	books: 1000,
	/** Bytes of one uploaded cover. */
	cover: 150_000,
	/** Covers in one upload request. */
	batch: 12,
	/** Bytes of one request. */
	body: 12_000_000,
	text: 300,
	description: 600,
	authors: 10
};

/** `code` is what the app shows a message for. */
export class ShareError extends Error {
	constructor(
		message: string,
		readonly status = 400,
		readonly code = 'invalid'
	) {
		super(message);
	}
}

const metaKey = (id: string) => `share:${id}`;
const coverPrefix = (id: string) => `share:${id}:c:`;
const coverKey = (id: string, hash: string) => coverPrefix(id) + hash;
const HASH = /^[0-9a-f]{32}$/;

function clip(v: unknown, max: number): string {
	if (typeof v !== 'string') return '';
	const s = v.replace(/\s+/g, ' ').trim();
	return s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s;
}

function httpsUrl(v: unknown): string | null {
	if (typeof v !== 'string' || v.length > 2000) return null;
	try {
		const u = new URL(v);
		return u.protocol === 'https:' ? u.href : null;
	} catch {
		return null;
	}
}

function fromBase64(s: string): Uint8Array {
	const clean = s.replace(/^data:[^,]*,/, '');
	// Native decoding where the runtime has it: far less CPU than a loop.
	const native = (Uint8Array as unknown as { fromBase64?: (s: string) => Uint8Array }).fromBase64;
	if (native) return native(clean);
	const bin = atob(clean);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
}

/** Runs `fn` over `items`, `n` at a time (KV calls are slow one by one, fine side by side). */
async function inChunks<T>(items: T[], n: number, fn: (x: T) => Promise<unknown>): Promise<void> {
	for (let i = 0; i < items.length; i += n) await Promise.all(items.slice(i, i + n).map(fn));
}

/** The image type from its first bytes; only JPEG, PNG and WebP are kept. */
export function imageType(b: Uint8Array): string | null {
	if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
	if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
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

/** Hex SHA-256, shortened: covers are named by `sha256Hex(bytes, 32)` on both sides. */
export async function sha256Hex(data: Uint8Array | string, chars = 64): Promise<string> {
	const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
	const d = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource));
	return Array.from(d, (x) => x.toString(16).padStart(2, '0'))
		.join('')
		.slice(0, chars);
}

function randomString(len: number): string {
	const abc = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789';
	const r = crypto.getRandomValues(new Uint8Array(len));
	return Array.from(r, (x) => abc[x % abc.length]).join('');
}

export interface ParsedShare {
	name: string;
	locale: 'en' | 'id';
	books: SharedBook[];
	/** Always set (maybe empty), so an update without totals clears the old ones. */
	totals: ShareTotal[];
	/** Always set (maybe null), for the same reason. */
	colors: PageColors | null;
}

function parseColors(raw: unknown): PageColors | null {
	const c = raw as Partial<Record<'light' | 'dark', Record<string, unknown>>> | null;
	if (!c || typeof c !== 'object') return null;
	const palette = (p: Record<string, unknown> | undefined): PagePalette | null => {
		if (!p || typeof p !== 'object') return null;
		const out = {} as PagePalette;
		for (const k of PALETTE_KEYS) {
			const v = p[k];
			// Only plain colours: this goes into the page's CSS.
			if (typeof v !== 'string' || !/^#[0-9a-f]{6}$/i.test(v)) return null;
			out[k] = v.toLowerCase();
		}
		return out;
	};
	const light = palette(c.light);
	const dark = palette(c.dark);
	return light && dark ? { light, dark } : null;
}

/** Checks and trims the page's text. Throws ShareError when it cannot be used. */
export function parseShareInput(raw: unknown): ParsedShare {
	const input = raw as Partial<ShareInput> | null;
	if (!input || typeof input !== 'object') throw new ShareError('expected a JSON object');
	const name = clip(input.name, 80);
	if (!name) throw new ShareError('the collection needs a name');
	if (!Array.isArray(input.books)) throw new ShareError('books must be a list');
	if (input.books.length > SHARE_LIMITS.books)
		throw new ShareError(`at most ${SHARE_LIMITS.books} books`);
	const books: SharedBook[] = [];
	for (const b of input.books as ShareBookInput[]) {
		const title = clip(b?.title, SHARE_LIMITS.text);
		if (!title) continue;
		const cover =
			typeof b.coverHash === 'string' && HASH.test(b.coverHash)
				? `k:${b.coverHash}`
				: httpsUrl(b.coverUrl);
		const pages = typeof b.pages === 'number' && b.pages > 0 ? Math.round(b.pages) : null;
		books.push({
			title,
			subtitle: clip(b.subtitle, SHARE_LIMITS.text),
			authors: (Array.isArray(b.authors) ? b.authors : [])
				.map((a) => clip(a, 120))
				.filter(Boolean)
				.slice(0, SHARE_LIMITS.authors),
			publisher: clip(b.publisher, 120),
			year: clip(b.year, 10),
			pages: pages && pages < 100_000 ? pages : null,
			isbn: typeof b.isbn === 'string' && /^\d{9}[\dX]$|^\d{13}$/.test(b.isbn) ? b.isbn : '',
			// Catalogue descriptions sometimes carry HTML (<br>, <b>): shown as plain text.
			description: clip(
				typeof b.description === 'string' ? b.description.replace(/<[^>]*>/g, ' ') : '',
				SHARE_LIMITS.description
			),
			cover,
			language: clip(b.language, 40),
			tags: (Array.isArray(b.tags) ? b.tags : [])
				.map((x) => clip(x, 60))
				.filter(Boolean)
				.slice(0, 30),
			labels: (Array.isArray(b.labels) ? b.labels : [])
				.map((l) => ({
					name: clip(l?.name, 60),
					values: (Array.isArray(l?.values) ? l.values : [])
						.map((v) => clip(v, 80))
						.filter(Boolean)
						.slice(0, 20)
				}))
				.filter((l) => l.name && l.values.length)
				.slice(0, 20),
			reading: b.reading === 'reading' || b.reading === 'finished' ? b.reading : '',
			price: clip(b.price, 40),
			purchaseDate: clip(b.purchaseDate, 20),
			note: clip(b.note, SHARE_LIMITS.description)
		});
		// Optional fields left out when empty: smaller pages to store.
		const last = books[books.length - 1]! as unknown as Record<string, unknown>;
		for (const k of ['language', 'tags', 'labels', 'reading', 'price', 'purchaseDate', 'note']) {
			const v = last[k];
			if (v === '' || (Array.isArray(v) && v.length === 0)) delete last[k];
		}
	}
	const totals = (Array.isArray(input.totals) ? input.totals : [])
		.map((x) => ({
			name: clip(x?.name, 60),
			kind: x?.kind === 'average' ? ('average' as const) : ('sum' as const),
			value: typeof x?.value === 'number' && Number.isFinite(x.value) ? x.value : NaN
		}))
		.filter((x) => x.name && !Number.isNaN(x.value))
		.slice(0, 10);
	return {
		name,
		locale: input.locale === 'id' ? 'id' : 'en',
		books,
		totals,
		colors: parseColors(input.colors)
	};
}

/** Checks one batch of covers: each must be an image whose hash is its name. */
export async function parseCovers(raw: unknown): Promise<Map<string, Uint8Array>> {
	const covers = (raw as { covers?: unknown } | null)?.covers;
	if (!covers || typeof covers !== 'object') throw new ShareError('expected covers');
	const entries = Object.entries(covers as Record<string, unknown>);
	if (entries.length > SHARE_LIMITS.batch)
		throw new ShareError(`at most ${SHARE_LIMITS.batch} covers at a time`);
	const out = new Map<string, Uint8Array>();
	for (const [hash, data] of entries) {
		if (!HASH.test(hash) || typeof data !== 'string') throw new ShareError('bad cover');
		let bytes: Uint8Array;
		try {
			bytes = fromBase64(data);
		} catch {
			throw new ShareError('a cover is not base64');
		}
		if (bytes.length > SHARE_LIMITS.cover) throw new ShareError('a cover is too large');
		if (!imageType(bytes)) throw new ShareError('a cover is not an image');
		if ((await sha256Hex(bytes, 32)) !== hash)
			throw new ShareError('a cover does not match its name');
		out.set(hash, bytes);
	}
	return out;
}

function json(data: unknown, status = 200): Response {
	return new Response(JSON.stringify(data), {
		status,
		headers: { 'content-type': 'application/json', 'cache-control': 'no-store' }
	});
}

async function readBody(req: Request): Promise<unknown> {
	const len = Number(req.headers.get('content-length') ?? 0);
	if (len > SHARE_LIMITS.body) throw new ShareError('too large', 413);
	const text = await req.text();
	if (text.length > SHARE_LIMITS.body) throw new ShareError('too large', 413);
	try {
		return JSON.parse(text);
	} catch {
		throw new ShareError('not JSON');
	}
}

async function loadShare(store: ShareStore, id: string): Promise<StoredShare | null> {
	if (!/^[A-Za-z0-9]{6,32}$/.test(id)) return null;
	const raw = await store.getText(metaKey(id));
	if (!raw) return null;
	try {
		return JSON.parse(raw) as StoredShare;
	} catch {
		return null;
	}
}

const coverHashes = (books: SharedBook[]) =>
	new Set(books.flatMap((b) => (b.cover?.startsWith('k:') ? [b.cover.slice(2)] : [])));

async function storedCovers(store: ShareStore, id: string): Promise<Set<string>> {
	const prefix = coverPrefix(id);
	return new Set((await store.list(prefix)).map((k) => k.slice(prefix.length)));
}

async function authorized(req: Request, s: StoredShare): Promise<boolean> {
	const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') ?? '');
	return !!m && (await sha256Hex(m[1]!)) === s.tokenHash;
}

/**
 * Turns storage errors into answers the app can explain. Free Workers KV allows 1,000
 * writes and 1,000 deletes a day (reset at 00:00 UTC) and one write a second to a key.
 */
function storageError(e: unknown): ShareError {
	const msg = e instanceof Error ? e.message : String(e);
	if (/429|too many/i.test(msg) && !/day|daily/i.test(msg)) return new ShareError(msg, 429, 'busy');
	if (/limit|quota|exceeded|429/i.test(msg)) return new ShareError(msg, 429, 'daily-limit');
	return new ShareError(msg, 503, 'storage');
}

/** Removes a page and its covers (stopping a share, or a takedown). False if there was none. */
export async function deleteShare(store: ShareStore, id: string): Promise<boolean> {
	if (!(await loadShare(store, id))) return false;
	const have = await storedCovers(store, id);
	await store.delete(metaKey(id));
	await inChunks([...have], 25, (h) => store.delete(coverKey(id, h)));
	return true;
}

/**
 * Answers /api/share and /s/<id> requests; null for any other path.
 */
export async function handleShareRequest(
	req: Request,
	store: ShareStore,
	now = Date.now(),
	opts: ShareOptions = {}
): Promise<Response | null> {
	const url = new URL(req.url);
	const path = url.pathname;
	try {
		try {
			return await route(req, url, path, store, now, opts.ttlDays ?? SHARE_TTL_DAYS);
		} catch (e) {
			throw e instanceof ShareError ? e : storageError(e);
		}
	} catch (e) {
		const err = e as ShareError;
		return json({ error: err.code, detail: err.message }, err.status);
	}
}

async function route(
	req: Request,
	url: URL,
	path: string,
	store: ShareStore,
	now: number,
	ttlDays: number
): Promise<Response | null> {
	const ttl = ttlDays > 0 ? Math.round(ttlDays * 86_400) : undefined;
	const expiresAt = ttl ? now + ttl * 1000 : null;
	if (path === '/api/share') {
		if (req.method !== 'POST') return json({ error: 'method' }, 405);
		const p = parseShareInput(await readBody(req));
		const id = randomString(10);
		const token = randomString(32);
		const s: StoredShare = {
			v: 1,
			...p,
			createdAt: now,
			updatedAt: now,
			tokenHash: await sha256Hex(token)
		};
		await store.put(metaKey(id), JSON.stringify(s), ttl);
		return json(
			{
				id,
				token,
				url: `${url.origin}/s/${id}`,
				updatedAt: now,
				expiresAt,
				missing: [...coverHashes(p.books)]
			},
			201
		);
	}
	const api = /^\/api\/share\/([A-Za-z0-9]+)(\/covers)?$/.exec(path);
	if (api) {
		const id = api[1]!;
		const prev = await loadShare(store, id);
		if (!prev) return json({ error: 'not-found' }, 404);
		if (!(await authorized(req, prev))) return json({ error: 'forbidden' }, 403);
		if (api[2]) {
			if (req.method !== 'POST') return json({ error: 'method' }, 405);
			const covers = await parseCovers(await readBody(req));
			const wanted = coverHashes(prev.books);
			for (const hash of covers.keys())
				if (!wanted.has(hash)) throw new ShareError('a cover is not on the page');
			await inChunks([...covers], 20, ([hash, bytes]) =>
				store.put(coverKey(id, hash), bytes.slice().buffer, ttl && ttl * 2)
			);
			return json({ stored: covers.size });
		}
		if (req.method === 'PUT') {
			const p = parseShareInput(await readBody(req));
			const have = await storedCovers(store, id);
			const wanted = coverHashes(p.books);
			const s: StoredShare = { ...prev, ...p, updatedAt: now };
			await store.put(metaKey(id), JSON.stringify(s), ttl);
			await inChunks(
				[...have].filter((h) => !wanted.has(h)),
				25,
				(h) => store.delete(coverKey(id, h))
			);
			return json({
				id,
				url: `${url.origin}/s/${id}`,
				updatedAt: now,
				expiresAt,
				missing: [...wanted].filter((h) => !have.has(h))
			});
		}
		if (req.method === 'DELETE') {
			await deleteShare(store, id);
			return json({ ok: true });
		}
		return json({ error: 'method' }, 405);
	}
	const cover = /^\/s\/([A-Za-z0-9]+)\/c\/([0-9a-f]{32})$/.exec(path);
	if (cover) {
		if (req.method !== 'GET' && req.method !== 'HEAD')
			return new Response('Method not allowed', { status: 405 });
		// Only while its page exists: an expired or taken-down page's covers are gone too.
		const bytes = (await loadShare(store, cover[1]!))
			? await store.getBytes(coverKey(cover[1]!, cover[2]!))
			: null;
		if (!bytes) return new Response('Not found', { status: 404 });
		return new Response(bytes, {
			headers: {
				'content-type': imageType(new Uint8Array(bytes)) ?? 'application/octet-stream',
				// Named by their content, so they never change.
				'cache-control': 'public, max-age=31536000, immutable',
				'x-content-type-options': 'nosniff'
			}
		});
	}
	const page = /^\/s\/([A-Za-z0-9]+)\/?$/.exec(path);
	if (page) {
		if (req.method !== 'GET' && req.method !== 'HEAD')
			return new Response('Method not allowed', { status: 405 });
		const s = await loadShare(store, page[1]!);
		const lang = s ? pageLanguage(url, req.headers.get('accept-language'), s.locale) : 'en';
		const view = url.searchParams.get('view') === 'table' ? 'table' : 'grid';
		return new Response(
			s ? renderSharePage(s, page[1]!, url.origin, lang, view) : renderMissingPage(),
			{
				status: s ? 200 : 404,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					vary: 'Accept-Language',
					'cache-control': s ? 'public, max-age=60' : 'no-store',
					'content-security-policy':
						"default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
					'referrer-policy': 'no-referrer',
					'x-robots-tag': 'noindex',
					'x-content-type-options': 'nosniff'
				}
			}
		);
	}
	if (path.startsWith('/s/')) return new Response('Not found', { status: 404 });
	return null;
}

// ---- the page ----

const LANGUAGE_NAMES = { en: 'English', id: 'Indonesia' };

const WORDS = {
	en: {
		books: (n: number) => (n === 1 ? '1 book' : `${n} books`),
		average: (name: string, v: string) => `${name} avg ${v}`,
		shared: 'A collection shared from Bookshelf',
		updated: 'Updated',
		viewOnly: 'View only.',
		pages: (n: number) => `${n} pages`,
		close: 'Close',
		empty: 'This collection has no books yet.',
		missingTitle: 'This link no longer works',
		missingBody: 'The collection was unshared, or the link is mistyped.',
		home: 'Open Bookshelf',
		terms: 'Sharing terms',
		reading: 'Reading',
		finished: 'Finished',
		price: 'Price',
		bought: 'Bought',
		note: 'Note',
		language: 'Language',
		grid: 'Grid',
		table: 'Table',
		layout: 'Layout',
		cols: {
			title: 'Title',
			subtitle: 'Subtitle',
			authors: 'Authors',
			publisher: 'Publisher',
			year: 'Year',
			pages: 'Pages',
			isbn: 'ISBN',
			status: 'Status',
			tags: 'Tags',
			description: 'Description'
		}
	},
	id: {
		books: (n: number) => `${n} buku`,
		average: (name: string, v: string) => `${name} rata-rata ${v}`,
		shared: 'Folder yang dibagikan dari Bookshelf',
		updated: 'Diperbarui',
		viewOnly: 'Hanya untuk dilihat.',
		pages: (n: number) => `${n} halaman`,
		close: 'Tutup',
		empty: 'Folder ini belum berisi buku.',
		missingTitle: 'Tautan ini tidak berlaku lagi',
		missingBody: 'Folder sudah tidak dibagikan, atau tautannya salah ketik.',
		home: 'Buka Bookshelf',
		terms: 'Ketentuan berbagi',
		reading: 'Sedang dibaca',
		finished: 'Selesai',
		price: 'Harga',
		bought: 'Dibeli',
		note: 'Catatan',
		language: 'Bahasa',
		grid: 'Kisi',
		table: 'Tabel',
		layout: 'Tampilan',
		cols: {
			title: 'Judul',
			subtitle: 'Subjudul',
			authors: 'Penulis',
			publisher: 'Penerbit',
			year: 'Tahun',
			pages: 'Halaman',
			isbn: 'ISBN',
			status: 'Status',
			tags: 'Tag',
			description: 'Deskripsi'
		}
	}
};

export function escapeHtml(s: string): string {
	return s.replace(
		/[&<>"']/g,
		(c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!
	);
}

function hueOf(title: string): number {
	let h = 0;
	for (const ch of title) h = (h * 31 + ch.codePointAt(0)!) >>> 0;
	return h % 360;
}

function initialsOf(title: string): string {
	const words = title.trim().split(/\s+/).filter(Boolean);
	return words
		.slice(0, 2)
		.map((w) => Array.from(w)[0]!.toUpperCase())
		.join('');
}

function coverSrc(b: SharedBook, id: string, origin: string): string | null {
	if (!b.cover) return null;
	return b.cover.startsWith('k:') ? `${origin}/s/${id}/c/${b.cover.slice(2)}` : b.cover;
}

function coverHtml(b: SharedBook, id: string, origin: string): string {
	const src = coverSrc(b, id, origin);
	const h = hueOf(b.title);
	const fallback = `<span class="ph" style="background:linear-gradient(160deg,hsl(${h} 45% 38%),hsl(${(h + 40) % 360} 50% 26%))">${escapeHtml(initialsOf(b.title))}</span>`;
	return src
		? `${fallback}<img src="${escapeHtml(src)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
		: fallback;
}

const STYLE = `
:root{color-scheme:light dark;--bg:#f8f3eb;--fg:#2a211b;--muted:#7a6d62;--card:#fffaf3;--line:#e6dccf;--accent:#7f2f25}
@media (prefers-color-scheme:dark){:root{--bg:#1b1512;--fg:#f3ebe2;--muted:#a99a8c;--card:#251d19;--line:#3a2f29;--accent:#eab25f}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--fg);font:16px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:960px;margin:0 auto;padding:32px 16px 48px}
.kicker{margin:0;color:var(--muted);font-size:13px;letter-spacing:.02em}
h1{margin:4px 0 2px;font:600 32px/1.15 Georgia,"Times New Roman",serif;overflow-wrap:anywhere}
.count{margin:0 0 24px;color:var(--muted);font-size:14px}
ul{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:20px 12px}
@media (min-width:640px){ul{grid-template-columns:repeat(4,minmax(0,1fr))}}
@media (min-width:860px){ul{grid-template-columns:repeat(5,minmax(0,1fr))}}
a.book{color:inherit;text-decoration:none;display:block}
.cv{position:relative;display:block;aspect-ratio:2/3;border-radius:8px;overflow:hidden;background:var(--line);box-shadow:0 1px 2px rgba(0,0,0,.15)}
.cv img,.cv .ph{position:absolute;inset:0;width:100%;height:100%}
.cv img{object-fit:cover}
.ph{display:flex;align-items:center;justify-content:center;color:rgba(255,255,255,.9);font:600 28px Georgia,serif}
.t{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:6px;font-weight:600;font-size:14px;line-height:1.25}
.a{display:block;color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.d{display:none;position:fixed;inset:0;z-index:2;background:rgba(0,0,0,.55);align-items:flex-end;justify-content:center}
.d:target{display:flex}
.d>div{position:relative;background:var(--card);width:100%;max-width:560px;max-height:85vh;overflow:auto;border-radius:16px 16px 0 0;padding:20px;display:flex;gap:16px}
@media (min-width:640px){.d{align-items:center}.d>div{border-radius:16px}}
.d .cv{flex:0 0 112px;align-self:flex-start}
.d h2{margin:0;font:600 20px/1.25 Georgia,serif;overflow-wrap:anywhere}
.d .sub{margin:2px 0 0;color:var(--muted)}
.d .by{margin:6px 0 0;font-size:14px}
.d .meta{margin:6px 0 0;color:var(--muted);font-size:13px}
.d .desc{margin:12px 0 0;font-size:14px;white-space:pre-line}
.x{position:absolute;top:8px;right:12px;color:var(--muted);text-decoration:none;font-size:14px;padding:6px}
.shade{position:absolute;inset:0;z-index:-1}
footer{margin-top:40px;color:var(--muted);font-size:12px}
footer a,.top a{color:var(--accent);text-decoration:none}
.top{margin:-8px 0 20px;font-size:14px;font-weight:600;display:flex;justify-content:space-between;align-items:center;gap:12px;flex-wrap:wrap}
.langs{display:flex;gap:6px;font-weight:500;color:var(--muted)}
.langs [aria-current]{color:var(--fg);font-weight:600}
.rb{position:absolute;top:6px;left:6px;z-index:1;padding:2px 7px;border-radius:999px;background:var(--accent);color:var(--bg);font-size:11px;font-weight:600}
.tags{margin:8px 0 0;display:flex;flex-wrap:wrap;gap:4px}
.tags span{padding:2px 8px;border:1px solid var(--line);border-radius:999px;font-size:12px;color:var(--muted)}
.empty{color:var(--muted)}
.views{display:flex;gap:4px;margin:0 0 16px;font-size:14px}
.views a,.views span{padding:4px 12px;border:1px solid var(--line);border-radius:999px;color:var(--muted);text-decoration:none}
.views [aria-current]{background:var(--fg);color:var(--bg);border-color:var(--fg);font-weight:600}
.tw{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--card)}
table{border-collapse:collapse;width:100%;font-size:13px}
th,td{padding:8px 10px;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}
tr:last-child td{border-bottom:0}
th{position:sticky;top:0;background:var(--card);color:var(--muted);font-weight:600;white-space:nowrap}
td.n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}
td a{color:inherit;font-weight:600;text-decoration:none}
.t1{position:sticky;left:0;z-index:1;background:var(--card);box-shadow:1px 0 0 var(--line)}
th.t1{z-index:2}
td.t1 a{display:flex;gap:8px;align-items:flex-start}
td.t1 .cv{flex:0 0 32px;border-radius:4px}
td.t1 .ph{font-size:11px}
td.w{min-width:160px}
td.long{min-width:240px;max-width:360px}
td.long span{display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
`;

/** The owner's colours over the default ones (already checked to be plain "#rrggbb"). */
function colorsCss(c: PageColors | null | undefined): string {
	if (!c) return '';
	const vars = (p: PagePalette) => PALETTE_KEYS.map((k) => `--${k}:${p[k]}`).join(';');
	return `:root{${vars(c.light)}}@media (prefers-color-scheme:dark){:root{${vars(c.dark)}}}`;
}

function pageShell(lang: string, head: string, body: string, colors?: PageColors | null): string {
	const bars = colors
		? `<meta name="theme-color" media="(prefers-color-scheme: light)" content="${colors.light.bg}"><meta name="theme-color" media="(prefers-color-scheme: dark)" content="${colors.dark.bg}">`
		: '';
	return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${bars}${head}<style>${STYLE}${colorsCss(colors)}</style></head><body><main>${body}</main></body></html>`;
}

export type PageLanguage = 'en' | 'id';

/**
 * The page's language: ?lang= when the visitor picked one, else the first of their browser's
 * languages the page speaks, else the language it was shared in.
 */
export function pageLanguage(
	url: URL,
	acceptLanguage: string | null,
	fallback: PageLanguage
): PageLanguage {
	const pick = url.searchParams.get('lang');
	if (pick === 'en' || pick === 'id') return pick;
	const wanted = (acceptLanguage ?? '')
		.split(',')
		.map((part) => {
			const [tag = '', ...params] = part.trim().split(';');
			const q = Number(
				params
					.find((p) => p.trim().startsWith('q='))
					?.trim()
					.slice(2) ?? 1
			);
			return { lang: tag.toLowerCase().split('-')[0]!, q: Number.isFinite(q) ? q : 0 };
		})
		.filter((x) => x.q > 0)
		.sort((a, b) => b.q - a.q);
	for (const { lang } of wanted) {
		if (lang === 'en') return 'en';
		// Malay readers understand Indonesian better than English, mostly.
		if (lang === 'id' || lang === 'in' || lang === 'ms') return 'id';
	}
	return fallback;
}

export type PageView = 'grid' | 'table';

/** One column of the table view: only those with a value in some book are shown. */
interface Column {
	head: string;
	cell: (b: SharedBook, i: number) => string;
	cls?: string;
}

function tableHtml(s: StoredShare, id: string, origin: string, w: (typeof WORDS)['en']): string {
	const c = w.cols;
	const text = (v: string | undefined | null) => escapeHtml(v ?? '');
	// Labels in the order they first appear.
	const labelNames: string[] = [];
	for (const b of s.books)
		for (const l of b.labels ?? []) if (!labelNames.includes(l.name)) labelNames.push(l.name);
	const all: (Column & { has: (b: SharedBook) => boolean })[] = [
		{
			head: c.title,
			cls: 'w t1',
			has: () => true,
			cell: (b, i) =>
				`<a href="#b${i}">${b.cover ? `<span class="cv">${coverHtml(b, id, origin)}</span>` : ''}<span>${text(b.title)}</span></a>`
		},
		{ head: c.subtitle, cls: 'w', has: (b) => !!b.subtitle, cell: (b) => text(b.subtitle) },
		{
			head: c.authors,
			cls: 'w',
			has: (b) => b.authors.length > 0,
			cell: (b) => text(b.authors.join(', '))
		},
		{ head: c.publisher, has: (b) => !!b.publisher, cell: (b) => text(b.publisher) },
		{ head: c.year, cls: 'n', has: (b) => !!b.year, cell: (b) => text(b.year) },
		{
			head: c.pages,
			cls: 'n',
			has: (b) => !!b.pages,
			cell: (b) => (b.pages ? String(b.pages) : '')
		},
		{ head: c.isbn, has: (b) => !!b.isbn, cell: (b) => text(b.isbn) },
		{ head: w.language, has: (b) => !!b.language, cell: (b) => text(b.language) },
		{
			head: c.status,
			has: (b) => !!b.reading,
			cell: (b) => (b.reading ? (b.reading === 'reading' ? w.reading : w.finished) : '')
		},
		{ head: w.price, cls: 'n', has: (b) => !!b.price, cell: (b) => text(b.price) },
		{ head: w.bought, has: (b) => !!b.purchaseDate, cell: (b) => text(b.purchaseDate) },
		...labelNames.map((name) => ({
			head: escapeHtml(name),
			has: (b: SharedBook) => !!b.labels?.some((l) => l.name === name && l.values.length),
			cell: (b: SharedBook) => text(b.labels?.find((l) => l.name === name)?.values.join(', '))
		})),
		{
			head: c.tags,
			has: (b) => !!b.tags?.length,
			cell: (b) => text((b.tags ?? []).map((t) => `#${t}`).join(' '))
		},
		{
			head: w.note,
			cls: 'long',
			has: (b) => !!b.note,
			cell: (b) => `<span>${text(b.note)}</span>`
		},
		{
			head: c.description,
			cls: 'long',
			has: (b) => !!b.description,
			cell: (b) => `<span>${text(b.description)}</span>`
		}
	];
	const cols = all.filter((col) => s.books.some(col.has));
	const head = cols
		.map((col) => `<th scope="col"${col.cls?.includes('t1') ? ' class="t1"' : ''}>${col.head}</th>`)
		.join('');
	const rows = s.books
		.map(
			(b, i) =>
				`<tr>${cols.map((col) => `<td${col.cls ? ` class="${col.cls}"` : ''}>${col.cell(b, i)}</td>`).join('')}</tr>`
		)
		.join('');
	return `<div class="tw"><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

export function renderSharePage(
	s: StoredShare,
	id: string,
	origin: string,
	lang: PageLanguage = s.locale,
	view: PageView = 'grid'
): string {
	const w = WORDS[lang] ?? WORDS.en;
	const fmt = new Intl.NumberFormat(lang === 'id' ? 'id-ID' : 'en-US', {
		maximumFractionDigits: 2
	});
	const count = [
		w.books(s.books.length),
		...(s.totals ?? []).map((x) =>
			x.kind === 'average'
				? w.average(x.name, fmt.format(x.value))
				: `${x.name} ${fmt.format(x.value)}`
		)
	].join(' · ');
	const first = s.books.map((b) => coverSrc(b, id, origin)).find(Boolean);
	const head = [
		`<title>${escapeHtml(s.name)} · ${escapeHtml(count)}</title>`,
		`<meta property="og:title" content="${escapeHtml(s.name)}">`,
		`<meta property="og:description" content="${escapeHtml(`${count} · ${w.shared}`)}">`,
		`<meta property="og:type" content="website">`,
		`<meta property="og:url" content="${escapeHtml(`${origin}/s/${id}`)}">`,
		first ? `<meta property="og:image" content="${escapeHtml(first)}">` : '',
		`<meta name="twitter:card" content="summary">`
	].join('');
	const cards = s.books
		.map(
			(b, i) =>
				`<li><a class="book" href="#b${i}"><span class="cv">${coverHtml(b, id, origin)}${b.reading ? `<span class="rb">${b.reading === 'reading' ? w.reading : w.finished}</span>` : ''}</span><span class="t">${escapeHtml(b.title)}</span><span class="a">${escapeHtml(b.authors.join(', '))}</span></a></li>`
		)
		.join('');
	const details = s.books
		.map((b, i) => {
			const meta = [
				b.publisher,
				b.year,
				b.pages ? w.pages(b.pages) : '',
				b.isbn ? `ISBN ${b.isbn}` : '',
				b.language ? `${w.language}: ${b.language}` : ''
			]
				.filter(Boolean)
				.join(' · ');
			const own = [
				b.reading ? (b.reading === 'reading' ? w.reading : w.finished) : '',
				b.price ? `${w.price}: ${b.price}` : '',
				b.purchaseDate ? `${w.bought}: ${b.purchaseDate}` : ''
			]
				.filter(Boolean)
				.join(' · ');
			const labels = (b.labels ?? [])
				.map(
					(l) =>
						`<p class="meta"><b>${escapeHtml(l.name)}:</b> ${escapeHtml(l.values.join(', '))}</p>`
				)
				.join('');
			const tags = b.tags?.length
				? `<p class="tags">${b.tags.map((x) => `<span>#${escapeHtml(x)}</span>`).join('')}</p>`
				: '';
			const parts = [
				`<h2>${escapeHtml(b.title)}</h2>`,
				b.subtitle ? `<p class="sub">${escapeHtml(b.subtitle)}</p>` : '',
				b.authors.length ? `<p class="by">${escapeHtml(b.authors.join(', '))}</p>` : '',
				meta ? `<p class="meta">${escapeHtml(meta)}</p>` : '',
				own ? `<p class="meta">${escapeHtml(own)}</p>` : '',
				labels,
				tags,
				b.description ? `<p class="desc">${escapeHtml(b.description)}</p>` : '',
				b.note ? `<p class="desc"><b>${w.note}:</b> ${escapeHtml(b.note)}</p>` : ''
			].join('');
			return `<section class="d" id="b${i}" aria-label="${escapeHtml(b.title)}"><a class="shade" href="#_" aria-label="${w.close}"></a><div><a class="x" href="#_">${w.close} ✕</a><span class="cv">${coverHtml(b, id, origin)}</span><span>${parts}</span></div></section>`;
		})
		.join('');
	const updated = new Date(s.updatedAt).toISOString().slice(0, 10);
	const viewQ = view === 'table' ? '&view=table' : '';
	const langs = (['en', 'id'] as const)
		.map((l) =>
			l === lang
				? `<span aria-current="true">${LANGUAGE_NAMES[l]}</span>`
				: `<a href="?lang=${l}${viewQ}" hreflang="${l}" lang="${l}">${LANGUAGE_NAMES[l]}</a>`
		)
		.join('<span aria-hidden="true">·</span>');
	const views = (['grid', 'table'] as const)
		.map((v) =>
			v === view
				? `<span aria-current="true">${w[v]}</span>`
				: `<a href="?lang=${lang}${v === 'table' ? '&view=table' : ''}">${w[v]}</a>`
		)
		.join('');
	const list = view === 'table' ? tableHtml(s, id, origin, w) : `<ul>${cards}</ul>`;
	const body = `<nav class="top"><a href="/">← ${w.home}</a><span class="langs">${langs}</span></nav><p class="kicker">${w.shared}</p><h1>${escapeHtml(s.name)}</h1><p class="count">${escapeHtml(count)}</p>${s.books.length ? `<nav class="views" aria-label="${w.layout}">${views}</nav>${list}${details}` : `<p class="empty">${w.empty}</p>`}<footer>${w.updated} ${updated}. ${w.viewOnly} · <a href="/terms?lang=${lang}">${w.terms}</a> · <a href="/">${w.home}</a></footer>`;
	return pageShell(lang, head, body, s.colors);
}

/** Bilingual: the snapshot that would say which language is gone. */
export function renderMissingPage(): string {
	const id = WORDS.id;
	const w = WORDS.en;
	return pageShell(
		'en',
		`<title>${w.missingTitle}</title>`,
		`<h1>${w.missingTitle}</h1><p class="count">${w.missingBody}</p><p class="count" lang="id">${id.missingTitle}. ${id.missingBody}</p>`
	);
}
