import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/db/schema.js';
import { createBook } from '#lib/db/books.js';
import { applyBulk, NO_CHANGES } from '#lib/bulk.js';
import { filterBooks, libraryFacets, NO_FILTERS, NO_OWNER } from '#lib/library.js';
import {
	addPerson,
	allPeople,
	deletePerson,
	listPeople,
	peopleAndMe,
	randomAvatar,
	setMe,
	touchMe,
	updatePerson
} from './people.js';

beforeEach(async () => {
	await Promise.all([db.books.clear(), db.settings.clear()]);
});

const q = (owners: string[]) => ({
	...NO_FILTERS,
	owners,
	sort: 'added' as const,
	dir: 'asc' as const
});

describe('people', () => {
	it('adds the phone’s own person, and new books belong to them', async () => {
		expect((await peopleAndMe()).me).toBeUndefined();
		const dad = await addPerson('  Dad  ', randomAvatar(), { isMe: true });
		expect(dad.name).toBe('Dad');
		expect((await peopleAndMe()).me?.id).toBe(dad.id);
		expect((await createBook({ title: 'Mine' })).ownerId).toBe(dad.id);
		expect((await createBook({ title: 'Nobody', ownerId: null })).ownerId).toBeNull();
	});

	it('rejects a blank name', async () => {
		await expect(addPerson('   ', randomAvatar())).rejects.toThrow();
	});

	it('renames and changes the picture', async () => {
		const p = await addPerson('Kid', randomAvatar());
		await updatePerson(p.id, { name: 'Pidi', avatar: { icon: 'cat', color: '#e11d48' } });
		const [got] = await listPeople();
		expect(got).toMatchObject({ name: 'Pidi', avatar: { icon: 'cat', photo: null } });
		expect(got!.updatedAt).toBeGreaterThanOrEqual(p.updatedAt);
	});

	it('removing a person leaves their books with no owner, and a marker for sync', async () => {
		const mum = await addPerson('Mum', randomAvatar(), { isMe: true });
		const kid = await addPerson('Kid', randomAvatar());
		await createBook({ title: 'A', ownerId: kid.id });
		await createBook({ title: 'B', ownerId: mum.id });
		expect(await deletePerson(kid.id)).toBe(1);
		expect((await listPeople()).map((p) => p.name)).toEqual(['Mum']);
		expect((await allPeople()).find((p) => p.id === kid.id)?.deletedAt).toBeTruthy();
		const books = await db.books.toArray();
		expect(books.find((b) => b.title === 'A')?.ownerId).toBeNull();
		expect(books.find((b) => b.title === 'B')?.ownerId).toBe(mum.id);
	});

	it('switches who uses this phone', async () => {
		await addPerson('Mum', randomAvatar(), { isMe: true });
		const dad = await addPerson('Dad', randomAvatar());
		await setMe(dad.id);
		expect((await peopleAndMe()).me?.name).toBe('Dad');
	});

	it('notes when this phone’s person was last active, at most every few hours', async () => {
		const dad = await addPerson('Dad', randomAvatar(), { isMe: true });
		const kid = await addPerson('Kid', randomAvatar());
		expect(dad.seenAt).toBeTruthy();
		expect(kid.seenAt).toBeUndefined();
		expect(await touchMe()).toBe(false); // just noted
		expect(await touchMe(0)).toBe(true);
		await setMe(kid.id); // a phone switching to Kid makes Kid active
		expect((await listPeople()).find((p) => p.id === kid.id)?.seenAt).toBeTruthy();
	});

	it('gives a different icon and colour each shuffle', () => {
		const a = randomAvatar();
		const b = randomAvatar(a);
		expect(b.icon).not.toBe(a.icon);
		expect(b.color).not.toBe(a.color);
	});
});

describe('owners in the library', () => {
	it('filters and counts by owner, with books that belong to no one', async () => {
		const mum = await addPerson('Mum', randomAvatar());
		const kid = await addPerson('Kid', randomAvatar());
		await createBook({ title: 'A', ownerId: mum.id });
		await createBook({ title: 'B', ownerId: kid.id });
		await createBook({ title: 'C', ownerId: null });
		const books = await db.books.toArray();
		const titles = (owners: string[]) =>
			filterBooks(books, q(owners))
				.map((b) => b.title)
				.sort();
		expect(titles([kid.id])).toEqual(['B']);
		expect(titles([mum.id, NO_OWNER])).toEqual(['A', 'C']);
		const counts = libraryFacets(books, q([kid.id])).owners;
		expect(counts.get(mum.id)).toBe(1);
		expect(counts.get(NO_OWNER)).toBe(1);
	});

	it('sets the owner of many books, keeping existing owners when asked', async () => {
		const mum = await addPerson('Mum', randomAvatar());
		const kid = await addPerson('Kid', randomAvatar());
		const a = await createBook({ title: 'A', ownerId: mum.id });
		const b = await createBook({ title: 'B', ownerId: null });
		await applyBulk([a.id, b.id], { ...NO_CHANGES, fields: { ownerId: kid.id }, onlyEmpty: true });
		expect((await db.books.get(a.id))?.ownerId).toBe(mum.id);
		expect((await db.books.get(b.id))?.ownerId).toBe(kid.id);
		await applyBulk([a.id], { ...NO_CHANGES, fields: { ownerId: kid.id }, onlyEmpty: false });
		expect((await db.books.get(a.id))?.ownerId).toBe(kid.id);
	});
});
