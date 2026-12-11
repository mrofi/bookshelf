import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
	challengeError,
	hasServerKey,
	preflight,
	serverInfo,
	SERVER_API_VERSION,
	TURNSTILE_VERIFY,
	verifyChallenge,
	withCors
} from './api-server';
import { API_VERSION } from './api-base';

describe('server info and CORS', () => {
	it('says what the server offers', async () => {
		const r = serverInfo({ reviews: true, share: false, family: true }, 'Mine');
		expect(await r.json()).toEqual({
			name: 'Mine',
			apiVersion: SERVER_API_VERSION,
			features: { reviews: true, share: false, family: true }
		});
	});
	it('lets other origins call, with a bearer token', async () => {
		const p = preflight();
		expect(p.status).toBe(204);
		expect(p.headers.get('access-control-allow-origin')).toBe('*');
		expect(p.headers.get('access-control-allow-headers')).toContain('authorization');
		const r = withCors(
			new Response('{"ok":true}', { status: 201, headers: { 'content-type': 'application/json' } })
		);
		expect(r.status).toBe(201);
		expect(r.headers.get('content-type')).toBe('application/json');
		expect(r.headers.get('access-control-allow-origin')).toBe('*');
		expect(await r.json()).toEqual({ ok: true });
	});
});

describe('static/openapi.yaml', () => {
	const spec = readFileSync(resolve(process.cwd(), 'static/openapi.yaml'), 'utf8');
	const paths = [...spec.matchAll(/^ {2}(\/[^\s:]*):\s*$/gm)].map((m) => m[1]);

	it('has the version the app and server speak', () => {
		expect(spec).toMatch(
			new RegExp(`^  version: ${SERVER_API_VERSION.replace(/\./g, '\\.')}$`, 'm')
		);
		expect(API_VERSION).toBe(SERVER_API_VERSION);
	});
	it('describes every endpoint the server answers', () => {
		expect(paths.sort()).toEqual(
			[
				'/api/server',
				'/api/reviews',
				'/api/cover',
				'/api/share',
				'/api/share/{id}',
				'/api/share/{id}/covers',
				'/s/{id}',
				'/s/{id}/c/{hash}',
				'/api/family',
				'/api/family/join',
				'/api/family/changes',
				'/api/family/push',
				'/api/family/blobs/{photoId}',
				'/api/family/name',
				'/api/family/me',
				'/api/family/pin',
				'/api/family/claim',
				'/api/family/invite',
				'/api/family/rotate',
				'/api/family/members/{memberId}',
				'/api/admin/shares/{id}',
				'/api/admin/families/{familyId}'
			].sort()
		);
	});
	it('documents the limits the server enforces', async () => {
		const { FAMILY_LIMITS } = await import('./family-sync');
		const { SHARE_LIMITS } = await import('./share-page');
		expect(spec).toContain(`maxItems: ${FAMILY_LIMITS.push}`);
		expect(spec).toContain(`maxItems: ${FAMILY_LIMITS.page}`);
		expect(spec).toContain(`maxLength: ${FAMILY_LIMITS.record}`);
		expect(spec).toContain(`maxItems: ${SHARE_LIMITS.books}`);
		expect(spec).toContain(`maxProperties: ${SHARE_LIMITS.batch}`);
	});
});

describe('the bot check', () => {
	const req = (headers: Record<string, string> = {}) =>
		new Request('https://x.test/api/share', { method: 'POST', headers });
	const provider =
		(success: boolean, seen?: { url?: string; body?: FormData }) =>
		async (url: RequestInfo | URL, init?: RequestInit) => {
			if (seen) {
				seen.url = String(url);
				seen.body = init?.body as FormData;
			}
			return new Response(JSON.stringify({ success }));
		};

	it('passes when the server has no check set up', async () => {
		expect(await verifyChallenge(req(), {})).toBe('ok');
	});
	it('needs a token when it has one', async () => {
		expect(await verifyChallenge(req(), { secret: 's', fetchFn: provider(true) })).toBe(
			'challenge-required'
		);
	});
	it('asks the provider about the token', async () => {
		const seen: { url?: string; body?: FormData } = {};
		const r = await verifyChallenge(
			req({ 'x-challenge-token': 'tok', 'cf-connecting-ip': '1.2.3.4' }),
			{ secret: 'sec', fetchFn: provider(true, seen) }
		);
		expect(r).toBe('ok');
		expect(seen.url).toBe(TURNSTILE_VERIFY);
		expect(seen.body?.get('secret')).toBe('sec');
		expect(seen.body?.get('response')).toBe('tok');
		expect(seen.body?.get('remoteip')).toBe('1.2.3.4');
		expect(
			await verifyChallenge(req({ 'x-challenge-token': 'tok' }), {
				secret: 'sec',
				fetchFn: provider(false)
			})
		).toBe('challenge-failed');
	});
	it('fails closed when the provider can’t be reached', async () => {
		const r = await verifyChallenge(req({ 'x-challenge-token': 'tok' }), {
			secret: 'sec',
			fetchFn: async () => {
				throw new TypeError('network');
			}
		});
		expect(r).toBe('challenge-unavailable');
		expect(challengeError('challenge-unavailable').status).toBe(503);
		expect(challengeError('challenge-failed').status).toBe(403);
	});
	it('lets the server key skip it', async () => {
		const opts = { secret: 'sec', serverKey: 'k'.repeat(40), fetchFn: provider(false) };
		expect(await verifyChallenge(req({ 'x-server-key': 'k'.repeat(40) }), opts)).toBe('ok');
		expect(await verifyChallenge(req({ 'x-server-key': 'k'.repeat(39) + 'j' }), opts)).toBe(
			'challenge-required'
		);
		expect(hasServerKey(req({ authorization: `Bearer ${'k'.repeat(40)}` }), 'k'.repeat(40))).toBe(
			true
		);
		expect(hasServerKey(req({ 'x-server-key': '' }), undefined)).toBe(false);
	});
	it('names the check in the server’s description', async () => {
		const r = serverInfo({ reviews: true, share: true, family: true }, '', {
			provider: 'turnstile',
			siteKey: '0x4AAA'
		});
		expect((await r.json()).challenge).toEqual({ provider: 'turnstile', siteKey: '0x4AAA' });
	});
});
