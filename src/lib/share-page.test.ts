import { describe, expect, it } from 'vitest';
import {
	deleteShare,
	escapeHtml,
	handleShareRequest,
	pageLanguage,
	parseCovers,
	parseShareInput,
	renderSharePage,
	sha256Hex,
	type ShareStore
} from './share-page';

function memoryStore(failPuts?: (key: string) => Error | null) {
	const m = new Map<string, string | ArrayBuffer>();
	const store: ShareStore = {
		getText: async (k) => {
			const v = m.get(k);
			return typeof v === 'string' ? v : null;
		},
		getBytes: async (k) => {
			const v = m.get(k);
			return v instanceof ArrayBuffer ? v : null;
		},
		put: async (k, v) => {
			const err = failPuts?.(k);
			if (err) throw err;
			m.set(k, v);
		},
		delete: async (k) => void m.delete(k),
		list: async (prefix) => [...m.keys()].filter((k) => k.startsWith(prefix))
	};
	return { m, store };
}

// A tiny "JPEG": only the first bytes are checked.
const jpegBytes = (n: number) => new Uint8Array([0xff, 0xd8, 0xff, 0xe0, n]);
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const hashOf = (b: Uint8Array) => sha256Hex(b, 32);
const ORIGIN = 'https://shelf.test';

const req = (path: string, init: RequestInit & { json?: unknown } = {}) =>
	new Request(ORIGIN + path, {
		...init,
		body: init.json !== undefined ? JSON.stringify(init.json) : init.body
	});
const coversIn = (m: Map<string, unknown>) => [...m.keys()].filter((k) => k.includes(':c:'));

describe('parseShareInput', () => {
	it('keeps only what the page shows, trimmed', () => {
		const p = parseShareInput({
			name: '  Kids  ',
			locale: 'id',
			books: [
				{
					title: 'Gruffalo',
					authors: ['Julia Donaldson', ''],
					isbn: '9781509804757',
					pages: 32,
					description: 'A <b>bold</b><br>tale',
					coverUrl: 'http://insecure.example/c.jpg',
					price: 99000,
					password: 'secret'
				},
				{ title: '   ' },
				{ title: 'B', coverHash: 'not-a-hash', coverUrl: 'https://ok.example/b.jpg' }
			]
		});
		expect(p.name).toBe('Kids');
		expect(p.locale).toBe('id');
		expect(p.books).toHaveLength(2);
		expect(p.books[0]).toEqual({
			title: 'Gruffalo',
			subtitle: '',
			authors: ['Julia Donaldson'],
			publisher: '',
			year: '',
			pages: 32,
			isbn: '9781509804757',
			description: 'A bold tale',
			cover: null
		});
		expect(p.books[1]!.cover).toBe('https://ok.example/b.jpg');
		const own = parseShareInput({
			name: 'x',
			books: [
				{
					title: 'a',
					tags: ['kids', ''],
					labels: [
						{ name: 'Shelf', values: ['Top'] },
						{ name: 'Empty', values: [] }
					],
					reading: 'finished',
					price: 'Rp 120.000',
					note: 'Signed copy'
				}
			]
		}).books[0]!;
		expect(own).toMatchObject({
			tags: ['kids'],
			labels: [{ name: 'Shelf', values: ['Top'] }],
			reading: 'finished',
			price: 'Rp 120.000',
			note: 'Signed copy'
		});
		expect(JSON.stringify(p)).not.toContain('secret');
		expect(() => parseShareInput({ name: '', books: [] })).toThrow(/name/);
	});
});

describe('parseCovers', () => {
	it('accepts images named by their hash only', async () => {
		const img = jpegBytes(1);
		const h = await hashOf(img);
		expect((await parseCovers({ covers: { [h]: b64(img) } })).get(h)).toEqual(img);
		await expect(parseCovers({ covers: { [h]: b64(jpegBytes(2)) } })).rejects.toThrow(/match/);
		const svg = new TextEncoder().encode('<svg>');
		await expect(parseCovers({ covers: { [await hashOf(svg)]: b64(svg) } })).rejects.toThrow(
			/not an image/
		);
	});
});

describe('handleShareRequest', () => {
	it('creates a page, takes its covers in batches, updates and removes it', async () => {
		const { m, store } = memoryStore();
		const a = jpegBytes(1);
		const b = jpegBytes(2);
		const [ha, hb] = [await hashOf(a), await hashOf(b)];

		const created = await handleShareRequest(
			req('/api/share', {
				method: 'POST',
				json: { name: 'Kids <b>', books: [{ title: 'A <script>', coverHash: ha }] }
			}),
			store
		);
		expect(created!.status).toBe(201);
		const { id, token, url, missing } = (await created!.json()) as {
			id: string;
			token: string;
			url: string;
			missing: string[];
		};
		expect(url).toBe(`${ORIGIN}/s/${id}`);
		expect(missing).toEqual([ha]);

		// The page is up before its covers: the cover answers 404 until uploaded.
		const page = await handleShareRequest(req(`/s/${id}`), store);
		expect(page!.status).toBe(200);
		expect(page!.headers.get('content-security-policy')).toContain("default-src 'none'");
		const html = await page!.text();
		expect(html).toContain('Kids &lt;b&gt;');
		expect(html).toContain('A &lt;script&gt;');
		expect(html).not.toContain('<script');
		expect((await handleShareRequest(req(`/s/${id}/c/${ha}`), store))!.status).toBe(404);

		const auth = { authorization: `Bearer ${token}` };
		const upload = (covers: Record<string, string>, headers: Record<string, string> = auth) =>
			handleShareRequest(
				req(`/api/share/${id}/covers`, { method: 'POST', headers, json: { covers } }),
				store
			);
		expect((await upload({ [ha]: b64(a) }, {}))!.status).toBe(403);
		// Only covers the page uses are taken.
		expect((await upload({ [hb]: b64(b) }))!.status).toBe(400);
		expect((await upload({ [ha]: b64(a) }))!.status).toBe(200);
		const cover = await handleShareRequest(req(`/s/${id}/c/${ha}`), store);
		expect(cover!.headers.get('content-type')).toBe('image/jpeg');

		// Updating asks only for new covers and drops unused ones.
		const updated = await handleShareRequest(
			req(`/api/share/${id}`, {
				method: 'PUT',
				headers: auth,
				json: { name: 'Kids', books: [{ title: 'B', coverHash: hb }] }
			}),
			store
		);
		expect(((await updated!.json()) as { missing: string[] }).missing).toEqual([hb]);
		expect(coversIn(m)).toHaveLength(0);

		const wrong = await handleShareRequest(
			req(`/api/share/${id}`, { method: 'DELETE', headers: { authorization: 'Bearer nope' } }),
			store
		);
		expect(wrong!.status).toBe(403);
		const gone = await handleShareRequest(
			req(`/api/share/${id}`, { method: 'DELETE', headers: auth }),
			store
		);
		expect(gone!.status).toBe(200);
		expect(m.size).toBe(0);
		expect((await handleShareRequest(req(`/s/${id}`), store))!.status).toBe(404);
	});

	it('says when the day’s writes are used up', async () => {
		const { store } = memoryStore(() => new Error('KV put() limit exceeded for the day.'));
		const res = await handleShareRequest(
			req('/api/share', { method: 'POST', json: { name: 'x', books: [{ title: 'a' }] } }),
			store
		);
		expect(res!.status).toBe(429);
		expect(((await res!.json()) as { error: string }).error).toBe('daily-limit');
	});

	it('leaves other paths alone', async () => {
		const { store } = memoryStore();
		expect(await handleShareRequest(req('/book/1'), store)).toBeNull();
		expect((await handleShareRequest(req('/api/share'), store))!.status).toBe(405);
		expect((await handleShareRequest(req('/s/not-an-id'), store))!.status).toBe(404);
	});
});

describe('pageLanguage', () => {
	const at = (q = '') => new URL(`https://x.test/s/abc${q}`);
	it('takes ?lang=, then the browser languages it speaks, then the sharer’s', () => {
		expect(pageLanguage(at('?lang=id'), 'en-US', 'en')).toBe('id');
		expect(pageLanguage(at(), 'id-ID,id;q=0.9,en;q=0.8', 'en')).toBe('id');
		expect(pageLanguage(at(), 'ja,en;q=0.5,id;q=0.7', 'en')).toBe('id');
		expect(pageLanguage(at(), 'en-GB', 'id')).toBe('en');
		expect(pageLanguage(at(), 'fr', 'id')).toBe('id');
		expect(pageLanguage(at('?lang=xx'), null, 'en')).toBe('en');
	});

	it('renders the page in the chosen language with a switch', async () => {
		const { store } = memoryStore();
		const created = await handleShareRequest(
			req('/api/share', {
				method: 'POST',
				json: { name: 'Rak', locale: 'id', books: [{ title: 'A', pages: 10 }] }
			}),
			store
		);
		const { id } = (await created!.json()) as { id: string };
		const en = await (await handleShareRequest(
			req(`/s/${id}`, { headers: { 'accept-language': 'en-US' } }),
			store
		))!.text();
		expect(en).toContain('<html lang="en">');
		expect(en).toContain('1 book');
		expect(en).toContain('href="?lang=id"');
		const id_ = await (await handleShareRequest(req(`/s/${id}?lang=id`), store))!.text();
		expect(id_).toContain('<html lang="id">');
		expect(id_).toContain('10 halaman');
		expect(id_).toContain('/terms?lang=id');
	});
});

it('escapes HTML', () => {
	expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
		'&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
	);
});

it('shows number totals under the name, in the page’s language', () => {
	const p = parseShareInput({
		name: 'Pidi',
		books: [{ title: 'A' }, { title: 'B' }],
		totals: [
			{ name: 'IDR', kind: 'sum', value: 50000 },
			{ name: 'Rating', kind: 'average', value: 4.25 },
			{ name: 'Bad', kind: 'sum', value: 'x' }
		]
	});
	expect(p.totals.map((x) => x.name)).toEqual(['IDR', 'Rating']);
	const s = { v: 1 as const, ...p, createdAt: 1, updatedAt: 1, tokenHash: '' };
	const en = renderSharePage(s, 'abc', 'https://x.test', 'en');
	expect(en).toContain('2 books · IDR 50,000 · Rating avg 4.25');
	const id = renderSharePage(s, 'abc', 'https://x.test', 'id');
	expect(id).toContain('2 buku · IDR 50.000 · Rating rata-rata 4,25');
	// An update without totals clears them.
	expect(parseShareInput({ name: 'Pidi', books: [] }).totals).toEqual([]);
});

it('has a table view with a column for each shared field and label that has a value', () => {
	const p = parseShareInput({
		name: 'Pidi',
		books: [
			{
				title: 'Drunken <Molen>',
				authors: ['Pidi Baiq'],
				year: '2008',
				labels: [{ name: 'Shelf', values: ['Top'] }]
			},
			{ title: 'Al-Asbun', labels: [{ name: 'Rating', values: ['5'] }] }
		]
	});
	const s = { v: 1 as const, ...p, createdAt: 1, updatedAt: 1, tokenHash: '' };
	const html = renderSharePage(s, 'abc', 'https://x.test', 'en', 'table');
	const heads = [...html.matchAll(/<th scope="col"[^>]*>([^<]*)<\/th>/g)].map((m) => m[1]);
	expect(heads).toEqual(['Title', 'Authors', 'Year', 'Shelf', 'Rating']);
	expect(html).toContain('Drunken &lt;Molen&gt;');
	expect(html).not.toContain('<ul>');
	// Switching language keeps the table; the grid is a link away.
	expect(html).toContain('href="?lang=id&view=table"');
	expect(html).toContain('<a href="?lang=en">Grid</a>');
	// The grid stays the default.
	expect(renderSharePage(s, 'abc', 'https://x.test', 'en')).toContain('<ul>');
});

describe('share expiry and takedown', () => {
	it('keeps pages for a while after their last change, covers twice as long', async () => {
		const { m, store } = memoryStore();
		const ttls = new Map<string, number | undefined>();
		const put = store.put;
		store.put = async (k, v, ttl) => {
			ttls.set(k, ttl);
			return put(k, v);
		};
		const cover = jpegBytes(7);
		const hash = await hashOf(cover);
		const now = 1_000_000;
		const created = await handleShareRequest(
			req('/api/share', {
				method: 'POST',
				json: { name: 'K', books: [{ title: 'A', coverHash: hash }] }
			}),
			store,
			now,
			{ ttlDays: 30 }
		);
		const { id, token, expiresAt } = (await created!.json()) as {
			id: string;
			token: string;
			expiresAt: number;
		};
		expect(expiresAt).toBe(now + 30 * 86_400_000);
		expect(ttls.get(`share:${id}`)).toBe(30 * 86_400);
		await handleShareRequest(
			req(`/api/share/${id}/covers`, {
				method: 'POST',
				headers: { authorization: `Bearer ${token}` },
				json: { covers: { [hash]: b64(cover) } }
			}),
			store,
			now,
			{ ttlDays: 30 }
		);
		expect(ttls.get(`share:${id}:c:${hash}`)).toBe(60 * 86_400);

		// A page that expired takes its covers with it.
		expect((await handleShareRequest(req(`/s/${id}/c/${hash}`), store))!.status).toBe(200);
		m.delete(`share:${id}`);
		expect((await handleShareRequest(req(`/s/${id}/c/${hash}`), store))!.status).toBe(404);
	});

	it('keeps pages forever with no expiry', async () => {
		const { store } = memoryStore();
		const created = await handleShareRequest(
			req('/api/share', { method: 'POST', json: { name: 'K', books: [{ title: 'A' }] } }),
			store,
			1,
			{ ttlDays: 0 }
		);
		expect(((await created!.json()) as { expiresAt: unknown }).expiresAt).toBeNull();
	});

	it('takes a page down with its covers', async () => {
		const { m, store } = memoryStore();
		const created = await handleShareRequest(
			req('/api/share', { method: 'POST', json: { name: 'K', books: [{ title: 'A' }] } }),
			store
		);
		const { id } = (await created!.json()) as { id: string };
		m.set(`share:${id}:c:${'a'.repeat(32)}`, new ArrayBuffer(1));
		expect(await deleteShare(store, id)).toBe(true);
		expect([...m.keys()]).toEqual([]);
		expect(await deleteShare(store, id)).toBe(false);
	});
});
