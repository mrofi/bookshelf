import { describe, expect, it } from 'vitest';
import {
	handleFamilyRequest,
	memoryFamilyStore,
	packPhoto,
	unpackPhoto,
	type BlobStore
} from './family-sync';

const ORIGIN = 'https://shelf.test';

function setup() {
	const store = memoryFamilyStore();
	const kv = new Map<string, ArrayBuffer>();
	const blobs: BlobStore = {
		getBytes: async (k) => kv.get(k) ?? null,
		put: async (k, v) => void kv.set(k, v)
	};
	const call = async (
		path: string,
		init: RequestInit & { json?: unknown; token?: string } = {}
	) => {
		const headers = new Headers(init.headers);
		if (init.token) headers.set('authorization', `Bearer ${init.token}`);
		const res = await handleFamilyRequest(
			new Request(ORIGIN + path, {
				...init,
				headers,
				body: init.json !== undefined ? JSON.stringify(init.json) : init.body
			}),
			store,
			blobs
		);
		return res!;
	};
	return { call, kv };
}

const book = (id: string, title: string, updatedAt: number) => ({
	kind: 'book',
	id,
	data: JSON.stringify({ id, title, updatedAt }),
	updatedAt
});

describe('family sync', () => {
	it('creates a family and refuses wrong tokens', async () => {
		const { call } = setup();
		const res = await call('/api/family', { method: 'POST' });
		expect(res.status).toBe(201);
		const { token } = (await res.json()) as { token: string };
		expect(token).toMatch(/^\w{12}\.\w{32}$/);
		expect((await call('/api/family', { token })).status).toBe(200);
		expect((await call('/api/family', { token: token.slice(0, -1) + 'x' })).status).toBe(403);
		expect((await call('/api/family')).status).toBe(403);
	});

	it('keeps the latest change of each record and pages through changes in order', async () => {
		const { call } = setup();
		const { token } = (await (await call('/api/family', { method: 'POST' })).json()) as {
			token: string;
		};
		const push = (records: unknown[]) =>
			call('/api/family/push', { method: 'POST', token, json: { records } });

		expect(await (await push([book('a', 'A', 10), book('b', 'B', 10)])).json()).toEqual({
			applied: 2
		});
		// An older or equal change loses; a newer one wins and moves to the end of the feed.
		expect(await (await push([book('a', 'A old', 5), book('b', 'B same', 10)])).json()).toEqual({
			applied: 0
		});
		expect(await (await push([book('a', 'A new', 20)])).json()).toEqual({ applied: 1 });

		const page = (await (await call('/api/family/changes?since=0', { token })).json()) as {
			records: { id: string; data: string; seq: number }[];
			last: number;
			more: boolean;
		};
		expect(page.records.map((r) => r.id)).toEqual(['b', 'a']);
		expect(JSON.parse(page.records[1]!.data).title).toBe('A new');
		expect(page.more).toBe(false);
		const next = (await (
			await call(`/api/family/changes?since=${page.last}`, { token })
		).json()) as { records: unknown[] };
		expect(next.records).toEqual([]);
	});

	it('refuses records it cannot use', async () => {
		const { call } = setup();
		const { token } = (await (await call('/api/family', { method: 'POST' })).json()) as {
			token: string;
		};
		const bad = async (r: unknown) =>
			(await call('/api/family/push', { method: 'POST', token, json: { records: [r] } })).status;
		expect(await bad({ ...book('a', 'A', 1), kind: 'secret' })).toBe(400);
		expect(await bad({ ...book('a', 'A', 1), id: '../x' })).toBe(400);
		expect(await bad({ ...book('a', 'A', 1), data: '{not json' })).toBe(400);
	});

	it('stores photos once and rotates the secret', async () => {
		const { call } = setup();
		const { token } = (await (await call('/api/family', { method: 'POST' })).json()) as {
			token: string;
		};
		const packed = packPhoto({
			thumb: new Uint8Array([1, 2]),
			thumbType: 'image/jpeg',
			full: new Uint8Array([3, 4, 5]),
			fullType: 'image/png'
		});
		expect(
			(await call('/api/family/blobs/p1', { method: 'PUT', token, body: packed as BodyInit }))
				.status
		).toBe(200);
		expect(
			(
				await call('/api/family/blobs/p2', {
					method: 'PUT',
					token,
					body: new Uint8Array(9) as BodyInit
				})
			).status
		).toBe(400);
		const got = unpackPhoto(await (await call('/api/family/blobs/p1', { token })).arrayBuffer());
		expect(got).toMatchObject({ thumbType: 'image/jpeg', fullType: 'image/png' });
		expect([...got!.full]).toEqual([3, 4, 5]);

		const rotated = (await (
			await call('/api/family/rotate', { method: 'POST', token })
		).json()) as {
			token: string;
		};
		expect((await call('/api/family', { token })).status).toBe(403);
		expect((await call('/api/family', { token: rotated.token })).status).toBe(200);
	});
});
