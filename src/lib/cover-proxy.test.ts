import { describe, expect, it, vi } from 'vitest';
import { COVER_MAX_BYTES, coverTarget, handleCoverRequest } from './cover-proxy';

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
const ask = (url: string, method = 'GET') =>
	new Request(`https://shelf.test/api/cover?url=${encodeURIComponent(url)}`, { method });
const site = (body: BodyInit | null, init: ResponseInit = {}) =>
	vi.fn(async () => new Response(body, init));

describe('cover relay', () => {
	it('reads an image the app may not read itself', async () => {
		const f = site(JPEG);
		const r = await handleCoverRequest(ask('https://books.google.com/books/content?id=x&img=1'), f);
		expect(r.status).toBe(200);
		expect(r.headers.get('content-type')).toBe('image/jpeg');
		expect(r.headers.get('cache-control')).toContain('max-age');
		expect(new Uint8Array(await r.arrayBuffer())).toEqual(JPEG);
		expect((f.mock.calls[0] as unknown[])[0]).toBe(
			'https://books.google.com/books/content?id=x&img=1'
		);
	});

	it('only goes to https addresses on the open web', () => {
		const t = (u: string) =>
			coverTarget(new URL(`https://shelf.test/api/cover?url=${encodeURIComponent(u)}`));
		expect(t('https://covers.example/a.jpg')?.href).toBe('https://covers.example/a.jpg');
		expect(t('http://covers.example/a.jpg')).toBeNull();
		expect(t('https://localhost/a.jpg')).toBeNull();
		expect(t('https://127.0.0.1/a.jpg')).toBeNull();
		expect(t('https://[::1]/a.jpg')).toBeNull();
		expect(t('https://u:p@covers.example/a.jpg')).toBeNull();
		expect(t('https://shelf.test/api/cover?url=x')).toBeNull();
		expect(t('')).toBeNull();
	});

	it('refuses what isn’t a cover', async () => {
		expect((await handleCoverRequest(ask('https://x.example/'), site('<html>'))).status).toBe(415);
		expect(
			(await handleCoverRequest(ask('https://x.example/a.jpg'), site(null, { status: 404 }))).status
		).toBe(404);
		expect(
			(
				await handleCoverRequest(
					ask('https://x.example/a.jpg'),
					site(JPEG, { headers: { 'content-length': String(COVER_MAX_BYTES + 1) } })
				)
			).status
		).toBe(413);
		const down = vi.fn(async () => {
			throw new TypeError('down');
		});
		expect((await handleCoverRequest(ask('https://x.example/a.jpg'), down)).status).toBe(502);
		expect(
			(await handleCoverRequest(ask('https://x.example/a.jpg', 'POST'), site(JPEG))).status
		).toBe(405);
	});
});
