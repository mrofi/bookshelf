import { describe, expect, it } from 'vitest';
import { downloadImage, fromClipboardItems, fromDataTransfer } from './clipboard-image.js';

const item = (parts: Record<string, Blob>) => ({
	types: Object.keys(parts),
	getType: async (t: string) => parts[t]
});

describe('fromClipboardItems', () => {
	it('prefers an image over text', async () => {
		const img = new Blob(['png'], { type: 'image/png' });
		const r = await fromClipboardItems([
			item({ 'text/plain': new Blob(['https://x/y.jpg']) }),
			item({ 'image/png': img, 'text/html': new Blob(['<img>']) })
		]);
		expect(r).toEqual({ kind: 'image', blob: img });
	});

	it('accepts a copied image address', async () => {
		const r = await fromClipboardItems([item({ 'text/plain': new Blob([' https://x/c.jpg \n']) })]);
		expect(r).toEqual({ kind: 'url', url: 'https://x/c.jpg' });
	});

	it('ignores other text', async () => {
		expect(await fromClipboardItems([item({ 'text/plain': new Blob(['hello']) })])).toEqual({
			kind: 'none'
		});
	});
});

describe('fromDataTransfer', () => {
	function dt(files: File[], text = ''): DataTransfer {
		return { files, getData: () => text } as unknown as DataTransfer;
	}
	it('uses a pasted image file', () => {
		const f = new File(['x'], 'c.png', { type: 'image/png' });
		expect(fromDataTransfer(dt([f]))).toEqual({ kind: 'image', blob: f });
	});
	it('uses a pasted URL, and nothing otherwise', () => {
		expect(fromDataTransfer(dt([], 'http://a/b.png'))).toEqual({
			kind: 'url',
			url: 'http://a/b.png'
		});
		expect(fromDataTransfer(dt([], 'just text'))).toEqual({ kind: 'none' });
		expect(fromDataTransfer(null)).toEqual({ kind: 'none' });
	});
});

describe('downloadImage', () => {
	const respondWith = (blob: Blob, ok = true) =>
		(async () => ({ ok, blob: async () => blob })) as unknown as typeof fetch;

	it('returns the image', async () => {
		const img = new Blob(['jpg'], { type: 'image/jpeg' });
		expect(await downloadImage('u', respondWith(img))).toBe(img);
	});
	it('rejects non-images, placeholders, HTTP errors and CORS failures', async () => {
		expect(
			await downloadImage('u', respondWith(new Blob(['<html>'], { type: 'text/html' })))
		).toBeNull();
		expect(
			await downloadImage('u', respondWith(new Blob([new Uint8Array(43)], { type: 'image/gif' })))
		).toBeNull();
		expect(
			await downloadImage('u', respondWith(new Blob(['x'], { type: 'image/png' }), false))
		).toBeNull();
		const cors = (async () => {
			throw new TypeError('Failed to fetch');
		}) as typeof fetch;
		expect(await downloadImage('u', cors)).toBeNull();
	});
	it('retries a blocked read once, past the cached copy (service worker opaque cache)', async () => {
		const img = new Blob(['jpg'], { type: 'image/jpeg' });
		const urls: string[] = [];
		const fetchFn = (async (url: string) => {
			urls.push(url);
			if (urls.length === 1) throw new TypeError('Failed to fetch');
			return { ok: true, blob: async () => img };
		}) as unknown as typeof fetch;
		expect(await downloadImage('https://covers.openlibrary.org/b/id/1-L.jpg', fetchFn)).toBe(img);
		expect(urls[1]).toMatch(/^https:\/\/covers\.openlibrary\.org\/b\/id\/1-L\.jpg\?_fresh=\d+$/);
	});
});
