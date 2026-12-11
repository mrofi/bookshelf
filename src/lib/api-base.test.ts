import { afterEach, describe, expect, it } from 'vitest';
import { apiUrl, checkServer, getServer, normalizeServer, setServer, SERVER_KEY } from './api-base';

afterEach(() => localStorage.removeItem(SERVER_KEY));

describe('normalizeServer', () => {
	it('accepts addresses as people type them', () => {
		expect(normalizeServer('books.example.com')).toBe('https://books.example.com');
		expect(normalizeServer(' https://books.example.com/ ')).toBe('https://books.example.com');
		expect(normalizeServer('https://example.com/bookshelf/')).toBe('https://example.com/bookshelf');
		expect(normalizeServer('https://example.com/api')).toBe('https://example.com');
		expect(normalizeServer('http://localhost:8787')).toBe('http://localhost:8787');
		expect(normalizeServer('http://192.168.1.5:5173')).toBe('http://192.168.1.5:5173');
	});
	it('refuses what cannot be used', () => {
		expect(normalizeServer('')).toBeNull();
		expect(normalizeServer('http://books.example.com')).toBeNull();
		expect(normalizeServer('ftp://books.example.com')).toBeNull();
		expect(normalizeServer('https://u:p@books.example.com')).toBeNull();
		expect(normalizeServer('https://books.example.com/?x=1')).toBeNull();
		expect(normalizeServer('https://')).toBeNull();
	});
});

describe('the chosen server', () => {
	it('defaults to the app’s own and prefixes API paths when set', () => {
		expect(getServer()).toBe('');
		expect(apiUrl('/api/share')).toBe('/api/share');
		expect(setServer('books.example.com/')).toBe('https://books.example.com');
		expect(apiUrl('/api/share')).toBe('https://books.example.com/api/share');
		expect(setServer(null)).toBe('');
		expect(apiUrl('/api/share')).toBe('/api/share');
	});
	it('keeps nothing for the app’s own origin or an unusable address', () => {
		expect(setServer(location.origin)).toBe('');
		expect(setServer('http://books.example.com')).toBe('');
		expect(localStorage.getItem(SERVER_KEY)).toBeNull();
	});
});

describe('checkServer', () => {
	const answer =
		(body: unknown, status = 200) =>
		async () =>
			new Response(JSON.stringify(body), { status });

	it('accepts a server of the same major version', async () => {
		const asked: string[] = [];
		const r = await checkServer('books.example.com', async (u) => {
			asked.push(String(u));
			return new Response(
				JSON.stringify({
					name: 'Mine',
					apiVersion: '1.4.0',
					features: { reviews: true, share: false, family: true }
				})
			);
		});
		expect(asked).toEqual(['https://books.example.com/api/server']);
		expect(r).toEqual({
			ok: true,
			info: {
				name: 'Mine',
				apiVersion: '1.4.0',
				features: { reviews: true, share: false, family: true }
			}
		});
	});
	it('checks the app’s own server for an empty address', async () => {
		let asked = '';
		await checkServer('', async (u) => {
			asked = String(u);
			return new Response('{}');
		});
		expect(asked).toBe('/api/server');
	});
	it('explains failures', async () => {
		expect(await checkServer('http://x.example', answer({}))).toEqual({
			ok: false,
			reason: 'invalid'
		});
		expect(
			await checkServer('x.example', async () => {
				throw new TypeError('Failed to fetch');
			})
		).toEqual({ ok: false, reason: 'unreachable' });
		expect(await checkServer('x.example', answer({ hello: 1 }))).toEqual({
			ok: false,
			reason: 'not-bookshelf'
		});
		expect(await checkServer('x.example', answer({ error: 'x' }, 404))).toEqual({
			ok: false,
			reason: 'not-bookshelf'
		});
		expect(await checkServer('x.example', answer({ apiVersion: '2.0.0', features: {} }))).toEqual({
			ok: false,
			reason: 'version'
		});
	});
});

describe('shared pages’ server', () => {
	it('sends a page’s changes to the server that made it', async () => {
		const { shareApi } = await import('./share');
		setServer('other.example');
		expect(shareApi({ id: 'abc123', url: 'https://books.example.com/s/abc123' }, '/covers')).toBe(
			'https://books.example.com/api/share/abc123/covers'
		);
		expect(shareApi({ id: 'abc123', url: 'https://example.com/shelf/s/abc123' })).toBe(
			'https://example.com/shelf/api/share/abc123'
		);
		// An address it can't read: the chosen server.
		expect(shareApi({ id: 'abc123', url: '' })).toBe('https://other.example/api/share/abc123');
	});
});
