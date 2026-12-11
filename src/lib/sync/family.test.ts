import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { ownersOf, db } from '#lib/db/schema.js';
import { createBook, updateBook } from '#lib/db/books.js';
import { setSetting } from '#lib/db/settings.js';
import {
	createCollection,
	deleteCollection,
	listCollections,
	renameCollection
} from '#lib/collections.js';
import { NO_FILTERS } from '#lib/library.js';
import { addPerson, peopleAndMe, randomAvatar, updatePerson } from '#lib/people.js';
import { handleFamilyRequest, memoryFamilyStore, type BlobStore } from '#lib/family-sync.js';
import { getServer, setServer } from '#lib/api-base.js';
import {
	applyRecords,
	createFamily,
	family,
	initFamilySync,
	inviteFromHash,
	serverFromHash,
	inviteLink,
	joinFamily,
	leaveFamily,
	syncNow
} from './family.svelte';

const server = memoryFamilyStore();
/** The server each request went to ('' for the app's own). */
const hosts: string[] = [];
const kv = new Map<string, ArrayBuffer>();
const blobs: BlobStore = {
	getBytes: async (k) => kv.get(k) ?? null,
	put: async (k, v) => void kv.set(k, v)
};

beforeAll(async () => {
	vi.stubGlobal('fetch', async (path: string, init: RequestInit = {}) => {
		const { signal: _s, ...rest } = init;
		hosts.push(path.startsWith('http') ? new URL(path).origin : '');
		const res = await handleFamilyRequest(
			new Request(path.startsWith('http') ? path : `https://x.test${path}`, rest),
			server,
			blobs
		);
		return res ?? new Response('no', { status: 404 });
	});
	await initFamilySync();
});

afterEach(async () => {
	await leaveFamily();
});

async function wipe() {
	await Promise.all(
		[db.books, db.photos, db.labels, db.labelValues, db.settings].map((t) => t.clear())
	);
}

describe('family library', () => {
	it('carries books, photos, labels and collections to another phone', async () => {
		await wipe();
		// Phone A
		await createFamily();
		const a = await createBook({ title: 'Laskar Pelangi', authors: ['Andrea Hirata'] });
		const blank = await createBook({}); // an unsaved "Add manually": never sent
		await db.photos.add({
			id: 'p1',
			bookId: a.id,
			kind: 'cover',
			blob: new Blob([new Uint8Array([1, 2, 3])], { type: 'image/jpeg' }),
			thumbBlob: new Blob([new Uint8Array([4])], { type: 'image/jpeg' }),
			createdAt: 1,
			updatedAt: 1,
			deletedAt: null
		});
		await updateBook(a.id, { coverBlobId: 'p1' });
		await createCollection('Kids', {
			text: '',
			filters: { ...NO_FILTERS },
			sort: 'title',
			dir: 'asc'
		});
		await setSetting('defaultCurrency', 'USD');
		await syncNow();
		expect(family.status).toBe('idle');
		expect(family.pending).toBe(1); // the blank book waits
		expect(await server.count((await inviteLink()).split('#join=')[1]!.split('.')[0]!)).toBe(4);
		const invite = inviteFromHash(new URL(await inviteLink()).hash)!;
		expect(invite).toBeTruthy();
		await db.books.delete(blank.id);

		// Phone B: its own library, then joins.
		await leaveFamily();
		await wipe();
		const own = await createBook({ title: 'Bumi Manusia', authors: ['Pramoedya'] });
		await joinFamily(invite);
		await syncNow();
		const titles = (await db.books.toArray()).map((b) => b.title).sort();
		expect(titles).toEqual(['Bumi Manusia', 'Laskar Pelangi']);
		const photo = await db.photos.get('p1');
		expect(new Uint8Array(await photo!.blob.arrayBuffer())).toEqual(new Uint8Array([1, 2, 3]));
		expect((await listCollections()).map((c) => c.name)).toEqual(['Kids']);
		expect((await db.settings.get('defaultCurrency'))?.value).toBe('USD');
		// B's own book went to the family too.
		const famId = invite.split('.')[0]!;
		const feed = await server.changes(famId, 0, 100);
		expect(feed.some((r) => r.id === own.id)).toBe(true);
		// Records B took from the family are not sent back.
		expect(family.pending).toBe(0);
	});

	it('shares people and folders a phone had before it joined', async () => {
		await wipe();
		// Phone A, before the family exists: a profile, a folder and a book.
		const dad = await addPerson('Dad', randomAvatar(), { isMe: true });
		await createCollection('Kids', {
			text: '',
			filters: { ...NO_FILTERS },
			sort: 'title',
			dir: 'asc'
		});
		const book = await createBook({ title: 'Si Kancil' });
		expect(ownersOf(book)).toEqual([dad.id]);
		await createFamily();
		await syncNow();
		const invite = inviteFromHash(new URL(await inviteLink()).hash)!;

		// Phone B has its own profile; joining keeps it and adds the family's people.
		await leaveFamily();
		await wipe();
		const mum = await addPerson('Mum', randomAvatar(), { isMe: true });
		await joinFamily(invite);
		await syncNow();
		const { people, me } = await peopleAndMe();
		expect(people.map((p) => p.name).sort()).toEqual(['Dad', 'Mum']);
		expect(me?.id).toBe(mum.id);
		// Both have a phone: each shows when it was last active.
		expect(people.every((p) => p.seenAt)).toBe(true);
		expect((await listCollections()).map((c) => c.name)).toEqual(['Kids']);
		expect(ownersOf((await db.books.get(book.id))!)).toEqual([dad.id]);

		// B joined as a member: renaming someone else is refused and put back.
		await updatePerson(dad.id, { name: 'Ayah' });
		await syncNow();
		const feed = await server.changes(invite.split('.')[0]!, 0, 100);
		const rec = feed.find((r) => r.kind === 'person' && r.id === dad.id)!;
		expect(JSON.parse(rec.data).name).toBe('Dad');
		expect((await peopleAndMe()).people.find((p) => p.id === dad.id)?.name).toBe('Dad');
		// Their own name they may change.
		await updatePerson(mum.id, { name: 'Ibu' });
		await syncNow();
		const after = await server.changes(invite.split('.')[0]!, 0, 100);
		expect(JSON.parse(after.find((r) => r.id === mum.id)!.data).name).toBe('Ibu');
	});

	it('keeps collections changed on two phones at once', async () => {
		await wipe();
		const view = {
			text: '',
			filters: { ...NO_FILTERS },
			sort: 'title' as const,
			dir: 'asc' as const
		};
		await createFamily();
		const kids = await createCollection('Kids', view);
		const old = await createCollection('Old shelf', view);
		await syncNow();
		const invite = inviteFromHash(new URL(await inviteLink()).hash)!;
		const famId = invite.split('.')[0]!;
		const phoneA = structuredClone((await db.settings.get('collections'))!.value);

		// Phone B joins, renames one and adds one; meanwhile phone A adds another.
		await leaveFamily();
		await wipe();
		await joinFamily(invite);
		await syncNow();
		await renameCollection(kids.id, 'Kids to read');
		await createCollection('Pidi', view);
		await syncNow();

		// Phone A, offline meanwhile: adds Novels and deletes Old shelf, then syncs.
		await leaveFamily();
		await wipe();
		await setSetting('collections', phoneA);
		await joinFamily(invite);
		await createCollection('Novels', view);
		await deleteCollection(old.id);
		await syncNow();
		expect((await listCollections()).map((c) => c.name).sort()).toEqual([
			'Kids to read',
			'Novels',
			'Pidi'
		]);
		// The deletion reached the family as a record too.
		const feed = await server.changes(famId, 0, 100);
		const oldRec = feed.find((r) => r.kind === 'collection' && r.id === old.id)!;
		expect(JSON.parse(oldRec.data).deletedAt).toBeTruthy();
	});

	it('keeps the newer of two changes', async () => {
		await wipe();
		const b = await createBook({ title: 'Mine, newer' });
		const local = (await db.books.get(b.id))!;
		await applyRecords([
			{
				kind: 'book',
				id: b.id,
				data: JSON.stringify({ ...local, title: 'Theirs, older', updatedAt: local.updatedAt - 10 }),
				updatedAt: local.updatedAt - 10,
				seq: 1
			}
		]);
		expect((await db.books.get(b.id))!.title).toBe('Mine, newer');
		await applyRecords([
			{
				kind: 'book',
				id: b.id,
				data: JSON.stringify({ ...local, title: 'Theirs, newer', updatedAt: local.updatedAt + 10 }),
				updatedAt: local.updatedAt + 10,
				seq: 2
			}
		]);
		expect((await db.books.get(b.id))!.title).toBe('Theirs, newer');
	});

	it('reads invite links', () => {
		expect(inviteFromHash('#join=abcdefABCDEF.abcdefghijkmnopqrstuvwxyz2345678')).toBe(
			'abcdefABCDEF.abcdefghijkmnopqrstuvwxyz2345678'
		);
		expect(inviteFromHash('#join=../x')).toBeNull();
	});

	it('reads the server an invite link names', () => {
		expect(serverFromHash('#join=abc.def&server=https%3A%2F%2Fbooks.example.com')).toBe(
			'https://books.example.com'
		);
		expect(serverFromHash('#join=abc.def')).toBe('');
		expect(serverFromHash('#join=abc.def&server=http%3A%2F%2Fevil.example')).toBe('');
	});

	it('keeps a family on its own server, named in its invite link', async () => {
		await wipe();
		setServer('https://fam.example');
		hosts.length = 0;
		await createFamily();
		const link = await inviteLink();
		expect(hosts.length).toBeGreaterThan(0);
		expect(hosts.every((h) => h === 'https://fam.example')).toBe(true);
		const hash = new URL(link).hash;
		expect(serverFromHash(hash)).toBe('https://fam.example');
		const invite = inviteFromHash(hash)!;
		await leaveFamily();

		// Another phone, on the app's own server, opens the link and joins.
		setServer(null);
		hosts.length = 0;
		await joinFamily(invite, serverFromHash(hash));
		expect(getServer()).toBe('https://fam.example');
		expect(hosts.every((h) => h === 'https://fam.example')).toBe(true);
		await leaveFamily();
		setServer(null);
	});
});
