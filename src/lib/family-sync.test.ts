import { describe, expect, it } from 'vitest';
import {
	deleteFamily,
	handleFamilyRequest,
	sweepIdleFamilies,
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
		const { token, invite } = (await res.json()) as { token: string; invite: string };
		expect(token).toMatch(/^\w{12}\.\w{10}~\w{32}$/);
		expect(invite).toMatch(/^\w{12}\.\w{32}$/);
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

		expect(await (await push([book('a', 'A', 10), book('b', 'B', 10)])).json()).toMatchObject({
			applied: 2
		});
		// An older or equal change loses; a newer one wins and moves to the end of the feed.
		expect(
			await (await push([book('a', 'A old', 5), book('b', 'B same', 10)])).json()
		).toMatchObject({ applied: 0 });
		expect(await (await push([book('a', 'A new', 20)])).json()).toMatchObject({ applied: 1 });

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

		const { invite: old } = (await (await call('/api/family/invite', { token })).json()) as {
			invite: string;
		};
		const { invite } = (await (
			await call('/api/family/rotate', { method: 'POST', token })
		).json()) as { invite: string };
		// The old link no longer joins; phones already in keep their keys.
		expect((await call('/api/family/join', { method: 'POST', token: old })).status).toBe(403);
		expect((await call('/api/family/join', { method: 'POST', token: invite })).status).toBe(201);
		expect((await call('/api/family', { token })).status).toBe(200);
	});
});

const person = (id: string, name: string, updatedAt: number, deletedAt: number | null = null) => ({
	kind: 'person',
	id,
	data: JSON.stringify({ id, name, updatedAt, deletedAt }),
	updatedAt
});

describe('family roles', () => {
	async function family() {
		const s = setup();
		const { token: owner, invite } = (await (
			await s.call('/api/family', { method: 'POST' })
		).json()) as { token: string; invite: string };
		const join = async () =>
			(
				(await (await s.call('/api/family/join', { method: 'POST', token: invite })).json()) as {
					token: string;
				}
			).token;
		const info = async (token: string) =>
			(await (await s.call('/api/family', { token })).json()) as {
				me: { id: string; role: string; personId: string | null };
				members: { id: string; role: string }[];
				hasOwner: boolean;
			};
		const push = async (token: string, records: unknown[]) =>
			(await (
				await s.call('/api/family/push', { method: 'POST', token, json: { records } })
			).json()) as { applied: number; rejected: { id: string }[]; restore: { id: string }[] };
		const me = (token: string, personId: string) =>
			s.call('/api/family/me', { method: 'PUT', token, json: { personId } });
		return { ...s, owner, invite, join, info, push, me };
	}

	it("with a person's PIN, another phone becomes them, with their role", async () => {
		const f = await family();
		await f.push(f.owner, [person('rof', 'Rof', 1), person('kid', 'Kid', 1)]);
		await f.me(f.owner, 'rof');
		const pin = (token: string, personId: string, pin: string | null) =>
			f.call('/api/family/pin', { method: 'PUT', token, json: { personId, pin } });
		const become = (token: string, personId: string, pin: string) =>
			f.call('/api/family/me', { method: 'PUT', token, json: { personId, pin } });
		const second = await f.join();
		await f.me(second, 'kid');
		// Only that person's phones (or owner/manager) set a PIN; PINs are 4-8 digits.
		expect((await pin(second, 'rof', '1234')).status).toBe(403);
		expect((await pin(f.owner, 'rof', '12')).status).toBe(400);
		expect((await pin(f.owner, 'rof', '2468')).status).toBe(200);
		expect(((await f.info(second)) as unknown as { pins: string[] }).pins).toEqual(['rof']);
		// Wrong PIN refused; the right one makes this phone Rof, an owner like Rof's phone.
		expect((await become(second, 'rof', '1111')).status).toBe(403);
		expect((await become(second, 'rof', '2468')).status).toBe(200);
		const me = (await f.info(second)).me;
		expect(me.personId).toBe('rof');
		expect(me.role).toBe('owner');
		// No PIN, no way in.
		const third = await f.join();
		expect((await become(third, 'kid', '2468')).status).toBe(404);
		// Five wrong tries lock it, even for the right PIN.
		for (let i = 0; i < 4; i++) expect((await become(third, 'rof', '0000')).status).toBe(403);
		const locked = await become(third, 'rof', '0000');
		expect(locked.status).toBe(403);
		expect(((await locked.json()) as { error: string }).error).toBe('pin-locked');
		expect((await become(third, 'rof', '2468')).status).toBe(429);
		// Removing the PIN.
		expect((await pin(f.owner, 'rof', null)).status).toBe(200);
		expect(((await f.info(f.owner)) as unknown as { pins: string[] }).pins).toEqual([]);
	});

	it('the creator owns it; phones joining are members; the invite only joins', async () => {
		const f = await family();
		expect((await f.info(f.owner)).me.role).toBe('owner');
		const kid = await f.join();
		expect((await f.info(kid)).me.role).toBe('member');
		expect((await f.info(kid)).members).toHaveLength(2);
		expect((await f.call('/api/family/changes?since=0', { token: f.invite })).status).toBe(403);
		expect((await f.call('/api/family/invite', { token: kid })).status).toBe(403);
		expect((await f.call('/api/family/rotate', { method: 'POST', token: kid })).status).toBe(403);
	});

	it('has a name, shown with the invite, renamed by owners and managers', async () => {
		const s = setup();
		const { token, invite } = (await (
			await s.call('/api/family', { method: 'POST', json: { name: '  The  Rofis ' } })
		).json()) as { token: string; invite: string };
		const nameOf = async (t: string) =>
			((await (await s.call('/api/family', { token: t })).json()) as { name: string }).name;
		expect(await nameOf(invite)).toBe('The Rofis');
		const kid = (
			(await (await s.call('/api/family/join', { method: 'POST', token: invite })).json()) as {
				token: string;
			}
		).token;
		const rename = (t: string, name: string) =>
			s.call('/api/family/name', { method: 'PUT', token: t, json: { name } });
		expect((await rename(kid, 'Mine')).status).toBe(403);
		expect((await rename(token, 'Rofi family')).status).toBe(200);
		expect(await nameOf(kid)).toBe('Rofi family');
	});

	it('a phone can say who it is when it joins', async () => {
		const f = await family();
		const res = await f.call('/api/family/join', {
			method: 'POST',
			token: f.invite,
			json: { personId: 'mum' }
		});
		const { token } = (await res.json()) as { token: string };
		expect((await f.info(token)).me.personId).toBe('mum');
	});

	it("a member can't add or remove people, only change their own", async () => {
		const f = await family();
		await f.push(f.owner, [person('dad', 'Dad', 1), person('mum', 'Mum', 1)]);
		const kid = await f.join();
		// Chooses who they are once (a new person: themselves).
		expect((await f.me(kid, 'kid')).status).toBe(200);
		const r = await f.push(kid, [
			person('kid', 'Kid', 2),
			person('aunt', 'Aunt', 2),
			person('dad', 'Daddy', 2),
			person('mum', 'Mum', 3, 3),
			book('b1', 'A book', 2)
		]);
		expect(r.applied).toBe(2); // themselves and the book
		expect(r.rejected.map((x) => x.id).sort()).toEqual(['aunt', 'dad', 'mum']);
		// The family's versions come back to put on the phone.
		expect(r.restore.map((x) => x.id).sort()).toEqual(['dad', 'mum']);
		// Once they are someone, a member can't switch: not to a new person, not to anyone.
		expect((await f.me(kid, 'stranger')).status).toBe(403);
		expect((await f.me(kid, 'mum')).status).toBe(403);
		// If their person is removed, they choose again.
		await f.push(f.owner, [person('kid', 'Kid', 5, 5)]);
		expect((await f.me(kid, 'aunt')).status).toBe(200);
		// A phone just joined may still be someone already there (a child's first phone)...
		const kid2 = await f.join();
		expect((await f.me(kid2, 'mum')).status).toBe(200);
		// ...but not someone another phone uses.
		await f.me(f.owner, 'dad');
		const kid3 = await f.join();
		expect((await f.me(kid3, 'dad')).status).toBe(409);
	});

	it('owners and managers change roles and remove phones; nobody touches the owner', async () => {
		const f = await family();
		const a = await f.join();
		const b = await f.join();
		const idOf = async (t: string) => (await f.info(t)).me.id;
		const role = (token: string, id: string, r: string) =>
			f.call(`/api/family/members/${id}`, { method: 'PATCH', token, json: { role: r } });
		const ownerId = await idOf(f.owner);
		expect((await role(a, await idOf(b), 'manager')).status).toBe(403);
		expect((await role(f.owner, await idOf(a), 'manager')).status).toBe(200);
		expect((await role(a, await idOf(b), 'manager')).status).toBe(200);
		expect((await role(a, ownerId, 'member')).status).toBe(403);
		expect(
			(await f.call(`/api/family/members/${ownerId}`, { method: 'DELETE', token: a })).status
		).toBe(403);
		const bId = await idOf(b);
		expect(
			(await f.call(`/api/family/members/${bId}`, { method: 'DELETE', token: a })).status
		).toBe(200);
		expect((await f.call('/api/family', { token: b })).status).toBe(403);
		expect((await f.info(f.owner)).members).toHaveLength(2);
	});

	it('a family from before roles: phones swap the invite for a key, one claims it', async () => {
		const f = await family();
		// Simulate an old family: no owner, the invite unknown to the server.
		const ownerId = (await f.info(f.owner)).me.id;
		await f.call(`/api/family/members/${ownerId}`, { method: 'DELETE', token: f.owner });
		const a = await f.join();
		const b = await f.join();
		expect((await f.info(a)).hasOwner).toBe(false);
		expect((await f.call('/api/family/claim', { method: 'POST', token: a })).status).toBe(200);
		expect((await f.call('/api/family/claim', { method: 'POST', token: b })).status).toBe(409);
		expect((await f.info(b)).hasOwner).toBe(true);
		expect((await f.info(a)).me.role).toBe('owner');
	});
});

describe('family cleanup', () => {
	const DAY = 86_400_000;
	async function familyAt(
		store: ReturnType<typeof memoryFamilyStore>,
		kv: Map<string, ArrayBuffer>,
		now: number
	) {
		const blobs: BlobStore = {
			getBytes: async (k) => kv.get(k) ?? null,
			put: async (k, v) => void kv.set(k, v)
		};
		const res = await handleFamilyRequest(
			new Request(`${ORIGIN}/api/family`, { method: 'POST', body: '{}' }),
			store,
			blobs,
			now
		);
		const { token } = (await res!.json()) as { token: string };
		const id = token.split('.')[0]!;
		kv.set(`fam:${id}:b:p1`, new ArrayBuffer(1));
		return { id, token, blobs };
	}
	const cleaner = (kv: Map<string, ArrayBuffer>) => ({
		list: async (prefix: string) => [...kv.keys()].filter((k) => k.startsWith(prefix)),
		delete: async (k: string) => void kv.delete(k)
	});

	it('removes families nobody has used for a long time, with their photos', async () => {
		const store = memoryFamilyStore();
		const kv = new Map<string, ArrayBuffer>();
		const old = await familyAt(store, kv, 0);
		const used = await familyAt(store, kv, 0);
		// One phone of `used` comes back after 300 days.
		await handleFamilyRequest(
			new Request(`${ORIGIN}/api/family`, { headers: { authorization: `Bearer ${used.token}` } }),
			store,
			used.blobs,
			300 * DAY
		);
		const removed = await sweepIdleFamilies(store, cleaner(kv), 400 * DAY, 365);
		expect(removed).toEqual([old.id]);
		expect(await store.getFamily(old.id)).toBeNull();
		expect(await store.getMember(old.id, old.token.split('.')[1]!.split('~')[0]!)).toBeNull();
		expect([...kv.keys()]).toEqual([`fam:${used.id}:b:p1`]);
		expect(await store.getFamily(used.id)).not.toBeNull();
		// 0 days: never.
		expect(await sweepIdleFamilies(store, cleaner(kv), 10_000 * DAY, 0)).toEqual([]);
	});

	it('takes a family down', async () => {
		const store = memoryFamilyStore();
		const kv = new Map<string, ArrayBuffer>();
		const f = await familyAt(store, kv, 0);
		expect(await deleteFamily(store, cleaner(kv), f.id)).toBe(true);
		expect(kv.size).toBe(0);
		expect(await deleteFamily(store, cleaner(kv), f.id)).toBe(false);
		const res = await handleFamilyRequest(
			new Request(`${ORIGIN}/api/family`, { headers: { authorization: `Bearer ${f.token}` } }),
			store,
			f.blobs
		);
		expect(res!.status).toBe(403);
	});
});
