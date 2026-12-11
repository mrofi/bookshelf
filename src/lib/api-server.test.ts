import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { preflight, serverInfo, SERVER_API_VERSION, withCors } from './api-server';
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
				'/api/family/members/{memberId}'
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
