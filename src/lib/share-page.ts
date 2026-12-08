/**
 * Shared collections: a view-only page anyone with the link can open.
 *
 * The app sends a snapshot of a collection (titles, authors and small cover images; never
 * prices, notes, labels or other photos) to POST /api/share. The server keeps it and
 * answers with an id and a secret token; the page is then at /s/<id>. The token, kept on
 * the device that shared, is needed to replace the snapshot (PUT /api/share/<id>) or take
 * it down (DELETE /api/share/<id>).
 *
 * No imports: the Worker (worker/index.ts) and the dev server (vite.config.ts) both use it.
 */

/** Where snapshots and covers are kept: Workers KV in production, a Map in dev. */
export interface ShareStore {
	getText(key: string): Promise<string | null>;
	getBytes(key: string): Promise<ArrayBuffer | null>;
	put(key: string, value: string | ArrayBuffer): Promise<void>;
	delete(key: string): Promise<void>;
}

/** One book as the app sends it. `cover` is a base64 JPEG/PNG/WebP; `coverUrl` a web image. */
export interface ShareBookInput {
	title: string;
	subtitle?: string;
	authors?: string[];
	publisher?: string;
	year?: string;
	pages?: number | null;
	isbn?: string | null;
	description?: string;
	cover?: string | null;
	coverUrl?: string | null;
}

export interface ShareInput {
	name: string;
	/** 'en' or 'id': the language of the page's few words. */
	locale?: string;
	books: ShareBookInput[];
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
}

export interface StoredShare {
	v: 1;
	name: string;
	locale: 'en' | 'id';
	books: SharedBook[];
	createdAt: number;
	updatedAt: number;
	tokenHash: string;
}

export const SHARE_LIMITS = {
	books: 1000,
	/** Bytes of one uploaded cover. */
	cover: 150_000,
	/** Bytes of the whole request. */
	body: 20_000_000,
	text: 300,
	description: 600,
	authors: 10
};

export class ShareError extends Error {
	constructor(
		message: string,
		readonly status = 400
	) {
		super(message);
	}
}

const metaKey = (id: string) => `share:${id}`;
const coverKey = (id: string, hash: string) => `share:${id}:c:${hash}`;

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
	const bin = atob(s.replace(/^data:[^,]*,/, ''));
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
	return out;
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

async function sha256Hex(data: Uint8Array | string, chars = 64): Promise<string> {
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
	/** Uploaded covers by hash. */
	covers: Map<string, Uint8Array>;
}

/** Checks and trims what the app sent. Throws ShareError when it cannot be used. */
export async function parseShareInput(raw: unknown): Promise<ParsedShare> {
	const input = raw as Partial<ShareInput> | null;
	if (!input || typeof input !== 'object') throw new ShareError('expected a JSON object');
	const name = clip(input.name, 80);
	if (!name) throw new ShareError('the collection needs a name');
	if (!Array.isArray(input.books)) throw new ShareError('books must be a list');
	if (input.books.length > SHARE_LIMITS.books)
		throw new ShareError(`at most ${SHARE_LIMITS.books} books`);
	const covers = new Map<string, Uint8Array>();
	const books: SharedBook[] = [];
	for (const b of input.books as ShareBookInput[]) {
		const title = clip(b?.title, SHARE_LIMITS.text);
		if (!title) continue;
		let cover: string | null = null;
		if (typeof b.cover === 'string' && b.cover) {
			let bytes: Uint8Array;
			try {
				bytes = fromBase64(b.cover);
			} catch {
				throw new ShareError(`the cover of “${title}” is not base64`);
			}
			if (bytes.length > SHARE_LIMITS.cover)
				throw new ShareError(`the cover of “${title}” is too large`);
			if (!imageType(bytes)) throw new ShareError(`the cover of “${title}” is not an image`);
			const hash = await sha256Hex(bytes, 32);
			covers.set(hash, bytes);
			cover = `k:${hash}`;
		} else {
			cover = httpsUrl(b.coverUrl);
		}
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
			cover
		});
	}
	return { name, locale: input.locale === 'id' ? 'id' : 'en', books, covers };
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

const coverHashes = (s: StoredShare | null) =>
	new Set((s?.books ?? []).flatMap((b) => (b.cover?.startsWith('k:') ? [b.cover.slice(2)] : [])));

async function authorized(req: Request, s: StoredShare): Promise<boolean> {
	const m = /^Bearer\s+(\S+)$/.exec(req.headers.get('authorization') ?? '');
	return !!m && (await sha256Hex(m[1]!)) === s.tokenHash;
}

/** Writes the snapshot: new covers first, then the page, then drops covers no longer used. */
async function save(
	store: ShareStore,
	id: string,
	p: ParsedShare,
	prev: StoredShare | null,
	tokenHash: string,
	now: number
): Promise<StoredShare> {
	const had = coverHashes(prev);
	for (const [hash, bytes] of p.covers) {
		if (!had.has(hash)) await store.put(coverKey(id, hash), bytes.slice().buffer);
	}
	const s: StoredShare = {
		v: 1,
		name: p.name,
		locale: p.locale,
		books: p.books,
		createdAt: prev?.createdAt ?? now,
		updatedAt: now,
		tokenHash
	};
	await store.put(metaKey(id), JSON.stringify(s));
	for (const hash of had) if (!p.covers.has(hash)) await store.delete(coverKey(id, hash));
	return s;
}

/**
 * Answers /api/share and /s/<id> requests; null for any other path.
 */
export async function handleShareRequest(
	req: Request,
	store: ShareStore,
	now = Date.now()
): Promise<Response | null> {
	const url = new URL(req.url);
	const path = url.pathname;
	try {
		if (path === '/api/share') {
			if (req.method !== 'POST') return json({ error: 'method not allowed' }, 405);
			const p = await parseShareInput(await readBody(req));
			const id = randomString(10);
			const token = randomString(32);
			await save(store, id, p, null, await sha256Hex(token), now);
			return json({ id, token, url: `${url.origin}/s/${id}`, updatedAt: now }, 201);
		}
		const api = /^\/api\/share\/([A-Za-z0-9]+)$/.exec(path);
		if (api) {
			const id = api[1]!;
			const prev = await loadShare(store, id);
			if (!prev) return json({ error: 'not found' }, 404);
			if (!(await authorized(req, prev))) return json({ error: 'forbidden' }, 403);
			if (req.method === 'PUT') {
				const p = await parseShareInput(await readBody(req));
				await save(store, id, p, prev, prev.tokenHash, now);
				return json({ id, url: `${url.origin}/s/${id}`, updatedAt: now });
			}
			if (req.method === 'DELETE') {
				await store.delete(metaKey(id));
				for (const hash of coverHashes(prev)) await store.delete(coverKey(id, hash));
				return json({ ok: true });
			}
			return json({ error: 'method not allowed' }, 405);
		}
		const cover = /^\/s\/([A-Za-z0-9]+)\/c\/([0-9a-f]{32})$/.exec(path);
		if (cover) {
			if (req.method !== 'GET' && req.method !== 'HEAD')
				return new Response('Method not allowed', { status: 405 });
			const bytes = await store.getBytes(coverKey(cover[1]!, cover[2]!));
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
			return new Response(s ? renderSharePage(s, page[1]!, url.origin) : renderMissingPage(), {
				status: s ? 200 : 404,
				headers: {
					'content-type': 'text/html; charset=utf-8',
					'cache-control': s ? 'public, max-age=60' : 'no-store',
					'content-security-policy':
						"default-src 'none'; img-src 'self' https:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
					'referrer-policy': 'no-referrer',
					'x-robots-tag': 'noindex',
					'x-content-type-options': 'nosniff'
				}
			});
		}
		if (path.startsWith('/s/')) return new Response('Not found', { status: 404 });
		return null;
	} catch (e) {
		if (e instanceof ShareError) return json({ error: e.message }, e.status);
		throw e;
	}
}

// ---- the page ----

const WORDS = {
	en: {
		books: (n: number) => (n === 1 ? '1 book' : `${n} books`),
		shared: 'A collection shared from Bookshelf',
		updated: 'Updated',
		viewOnly: 'View only.',
		pages: (n: number) => `${n} pages`,
		close: 'Close',
		empty: 'This collection has no books yet.',
		missingTitle: 'This link no longer works',
		missingBody: 'The collection was unshared, or the link is mistyped.'
	},
	id: {
		books: (n: number) => `${n} buku`,
		shared: 'Folder yang dibagikan dari Bookshelf',
		updated: 'Diperbarui',
		viewOnly: 'Hanya untuk dilihat.',
		pages: (n: number) => `${n} halaman`,
		close: 'Tutup',
		empty: 'Folder ini belum berisi buku.',
		missingTitle: 'Tautan ini tidak berlaku lagi',
		missingBody: 'Folder sudah tidak dibagikan, atau tautannya salah ketik.'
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
.empty{color:var(--muted)}
`;

function pageShell(lang: string, head: string, body: string): string {
	return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex">${head}<style>${STYLE}</style></head><body><main>${body}</main></body></html>`;
}

export function renderSharePage(s: StoredShare, id: string, origin: string): string {
	const w = WORDS[s.locale] ?? WORDS.en;
	const count = w.books(s.books.length);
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
				`<li><a class="book" href="#b${i}"><span class="cv">${coverHtml(b, id, origin)}</span><span class="t">${escapeHtml(b.title)}</span><span class="a">${escapeHtml(b.authors.join(', '))}</span></a></li>`
		)
		.join('');
	const details = s.books
		.map((b, i) => {
			const meta = [
				b.publisher,
				b.year,
				b.pages ? w.pages(b.pages) : '',
				b.isbn ? `ISBN ${b.isbn}` : ''
			]
				.filter(Boolean)
				.join(' · ');
			return `<section class="d" id="b${i}" aria-label="${escapeHtml(b.title)}"><a class="shade" href="#_" aria-label="${w.close}"></a><div><a class="x" href="#_">${w.close} ✕</a><span class="cv">${coverHtml(b, id, origin)}</span><span><h2>${escapeHtml(b.title)}</h2>${b.subtitle ? `<p class="sub">${escapeHtml(b.subtitle)}</p>` : ''}${b.authors.length ? `<p class="by">${escapeHtml(b.authors.join(', '))}</p>` : ''}${meta ? `<p class="meta">${escapeHtml(meta)}</p>` : ''}${b.description ? `<p class="desc">${escapeHtml(b.description)}</p>` : ''}</span></div></section>`;
		})
		.join('');
	const updated = new Date(s.updatedAt).toISOString().slice(0, 10);
	const body = `<p class="kicker">${w.shared}</p><h1>${escapeHtml(s.name)}</h1><p class="count">${escapeHtml(count)}</p>${s.books.length ? `<ul>${cards}</ul>${details}` : `<p class="empty">${w.empty}</p>`}<footer>${w.updated} ${updated}. ${w.viewOnly}</footer>`;
	return pageShell(s.locale, head, body);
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
