import { describe, expect, it } from 'vitest';
import { escapeHtml, handleShareRequest, parseShareInput, type ShareStore } from './share-page';

function memoryStore() {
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
		put: async (k, v) => void m.set(k, v),
		delete: async (k) => void m.delete(k)
	};
	return { m, store };
}

// A tiny "JPEG": only the first bytes are checked.
const jpeg = (n: number) => btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, n));
const ORIGIN = 'https://shelf.test';

const req = (path: string, init: RequestInit & { json?: unknown } = {}) =>
	new Request(ORIGIN + path, {
		...init,
		body: init.json !== undefined ? JSON.stringify(init.json) : init.body
	});

describe('parseShareInput', () => {
	it('keeps only what the page shows, trimmed', async () => {
		const p = await parseShareInput({
			name: '  Kids  ',
			locale: 'id',
			books: [
				{
					title: 'Gruffalo',
					authors: ['Julia Donaldson', ''],
					isbn: '9781509804757',
					pages: 32,
					coverUrl: 'http://insecure.example/c.jpg',
					price: 99000,
					note: 'secret'
				},
				{ title: '   ' }
			]
		});
		expect(p.name).toBe('Kids');
		expect(p.locale).toBe('id');
		expect(p.books).toHaveLength(1);
		expect(p.books[0]).toEqual({
			title: 'Gruffalo',
			subtitle: '',
			authors: ['Julia Donaldson'],
			publisher: '',
			year: '',
			pages: 32,
			isbn: '9781509804757',
			description: '',
			cover: null
		});
		expect(JSON.stringify(p)).not.toContain('secret');
		const d = await parseShareInput({
			name: 'x',
			books: [{ title: 'a', description: 'A <b>bold</b><br>tale' }]
		});
		expect(d.books[0]!.description).toBe('A bold tale');
	});

	it('names uploaded covers by their content and refuses non-images', async () => {
		const p = await parseShareInput({ name: 'x', books: [{ title: 'a', cover: jpeg(1) }] });
		expect(p.books[0]!.cover).toMatch(/^k:[0-9a-f]{32}$/);
		expect(p.covers.size).toBe(1);
		await expect(
			parseShareInput({ name: 'x', books: [{ title: 'a', cover: btoa('<svg>') }] })
		).rejects.toThrow(/not an image/);
		await expect(parseShareInput({ name: '', books: [] })).rejects.toThrow(/name/);
	});
});

describe('handleShareRequest', () => {
	it('creates, shows, updates and removes a shared page', async () => {
		const { m, store } = memoryStore();
		const created = await handleShareRequest(
			req('/api/share', {
				method: 'POST',
				json: { name: 'Kids <b>', books: [{ title: 'A <script>', cover: jpeg(1) }] }
			}),
			store
		);
		expect(created!.status).toBe(201);
		const { id, token, url } = (await created!.json()) as Record<string, string>;
		expect(url).toBe(`${ORIGIN}/s/${id}`);
		expect([...m.keys()].filter((k) => k.includes(':c:'))).toHaveLength(1);

		const page = await handleShareRequest(req(`/s/${id}`), store);
		expect(page!.status).toBe(200);
		expect(page!.headers.get('content-security-policy')).toContain("default-src 'none'");
		const html = await page!.text();
		expect(html).toContain('Kids &lt;b&gt;');
		expect(html).toContain('A &lt;script&gt;');
		expect(html).not.toContain('<script');
		const coverPath = /\/s\/\w+\/c\/[0-9a-f]{32}/.exec(html)![0];
		const cover = await handleShareRequest(req(coverPath), store);
		expect(cover!.headers.get('content-type')).toBe('image/jpeg');

		// Without the token nothing changes.
		const denied = await handleShareRequest(
			req(`/api/share/${id}`, { method: 'PUT', json: { name: 'x', books: [] } }),
			store
		);
		expect(denied!.status).toBe(403);
		const wrong = await handleShareRequest(
			req(`/api/share/${id}`, {
				method: 'DELETE',
				headers: { authorization: 'Bearer nope' }
			}),
			store
		);
		expect(wrong!.status).toBe(403);

		// Updating swaps the covers: the old one is dropped.
		const auth = { authorization: `Bearer ${token}` };
		const updated = await handleShareRequest(
			req(`/api/share/${id}`, {
				method: 'PUT',
				headers: auth,
				json: { name: 'Kids', books: [{ title: 'B', cover: jpeg(2) }] }
			}),
			store
		);
		expect(updated!.status).toBe(200);
		expect([...m.keys()].filter((k) => k.includes(':c:'))).toHaveLength(1);
		expect(await (await handleShareRequest(req(coverPath), store))!.status).toBe(404);

		const gone = await handleShareRequest(
			req(`/api/share/${id}`, { method: 'DELETE', headers: auth }),
			store
		);
		expect(gone!.status).toBe(200);
		expect(m.size).toBe(0);
		expect((await handleShareRequest(req(`/s/${id}`), store))!.status).toBe(404);
	});

	it('leaves other paths alone', async () => {
		const { store } = memoryStore();
		expect(await handleShareRequest(req('/book/1'), store)).toBeNull();
		expect((await handleShareRequest(req('/api/share'), store))!.status).toBe(405);
		expect((await handleShareRequest(req('/s/not-an-id'), store))!.status).toBe(404);
	});
});

it('escapes HTML', () => {
	expect(escapeHtml(`<a href="x">'&'</a>`)).toBe(
		'&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;'
	);
});
