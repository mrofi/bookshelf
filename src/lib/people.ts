/**
 * The people a library's books belong to: everyone in the family, with a name and a picture
 * (a photo, or an icon on a colour). Kept in the 'people' setting, so backups carry them; a
 * family library sends each person on their own (kind 'person'), like collections.
 *
 * Which person uses this phone is device-local (PROFILE_SETTING).
 */
import { db, ownersOf } from '#lib/db/schema.js';
import { getSetting, PROFILE_SETTING, setSetting, type SettingReader } from '#lib/db/settings.js';

export interface Avatar {
	/** One of AVATAR_ICONS, shown when there is no photo. */
	icon: string;
	/** One of AVATAR_COLORS. */
	color: string;
	/** A small square JPEG (data URL), or null. */
	photo?: string | null;
}

export interface Person {
	id: string;
	name: string;
	avatar: Avatar;
	createdAt: number;
	updatedAt: number;
	/** When a phone used by this person last synced with the family (absent: no phone seen). */
	seenAt?: number | null;
	/** Removed: kept as a marker so other phones in a family library remove them too. */
	deletedAt: number | null;
}

export const PEOPLE = 'people';
export const NAME_MAX = 40;

export const AVATAR_ICONS = [
	'cat',
	'dog',
	'rabbit',
	'bird',
	'fish',
	'turtle',
	'squirrel',
	'snail',
	'rat',
	'bug',
	'panda',
	'origami',
	'shrimp',
	'worm',
	'flower',
	'leaf',
	'sun',
	'moon',
	'star',
	'rocket',
	'ghost',
	'apple',
	'cherry',
	'cookie',
	'sprout',
	'tree-pine',
	'cloud',
	'snowflake',
	'anchor',
	'crown',
	'gem',
	'feather',
	'paw-print',
	'bot'
] as const;

export const AVATAR_COLORS = [
	'#e11d48',
	'#ea580c',
	'#ca8a04',
	'#16a34a',
	'#0d9488',
	'#0284c7',
	'#4f46e5',
	'#9333ea',
	'#db2777',
	'#57534e'
] as const;

const pick = <T>(list: readonly T[], not?: T): T => {
	const from = list.length > 1 && not !== undefined ? list.filter((x) => x !== not) : list;
	return from[Math.floor(Math.random() * from.length)]!;
};

/** A random icon and colour, different from `prev`'s. */
export function randomAvatar(prev?: Avatar): Avatar {
	return { icon: pick(AVATAR_ICONS, prev?.icon), color: pick(AVATAR_COLORS, prev?.color) };
}

function valid(x: unknown): x is Person {
	const p = x as Person;
	return !!p && typeof p.id === 'string' && typeof p.name === 'string';
}

function clean(p: Person): Person {
	const a = (p.avatar ?? {}) as Partial<Avatar>;
	return {
		...p,
		avatar: {
			icon: typeof a.icon === 'string' ? a.icon : 'user-round',
			color: typeof a.color === 'string' ? a.color : AVATAR_COLORS[9],
			photo: typeof a.photo === 'string' ? a.photo : null
		},
		deletedAt: p.deletedAt ?? null
	};
}

/** Everyone, removed people included (for sync). */
export async function allPeople(read: SettingReader = getSetting): Promise<Person[]> {
	const v = await read<unknown>(PEOPLE, []);
	return Array.isArray(v) ? v.filter(valid).map(clean) : [];
}

/** The people books can belong to, oldest first. */
export async function listPeople(read: SettingReader = getSetting): Promise<Person[]> {
	return (await allPeople(read))
		.filter((p) => !p.deletedAt)
		.sort((a, b) => a.createdAt - b.createdAt);
}

export async function myId(read: SettingReader = getSetting): Promise<string> {
	return read<string>(PROFILE_SETTING, '');
}

/** The people, and who uses this phone (undefined: not chosen yet, or removed). */
export async function peopleAndMe(
	read: SettingReader = getSetting
): Promise<{ people: Person[]; me: Person | undefined }> {
	const [people, id] = await Promise.all([listPeople(read), myId(read)]);
	return { people, me: people.find((p) => p.id === id) };
}

const trimName = (name: string) => name.trim().slice(0, NAME_MAX);

/** Changes one after another: each reads what the one before wrote. */
let queue: Promise<unknown> = Promise.resolve();
function inTurn<T>(fn: () => Promise<T>): Promise<T> {
	const run = queue.then(fn, fn);
	queue = run.catch(() => {});
	return run;
}

export function addPerson(name: string, avatar: Avatar, opts: { isMe?: boolean } = {}) {
	return inTurn(async () => {
		const now = Date.now();
		const p: Person = {
			id: crypto.randomUUID(),
			name: trimName(name),
			avatar: { ...avatar, photo: avatar.photo ?? null },
			createdAt: now,
			updatedAt: now,
			deletedAt: null,
			...(opts.isMe ? { seenAt: now } : {})
		};
		if (!p.name) throw new Error('A name is needed');
		await setSetting(PEOPLE, [...(await allPeople()), p]);
		if (opts.isMe) await setSetting(PROFILE_SETTING, p.id);
		return p;
	});
}

export function updatePerson(id: string, patch: { name?: string; avatar?: Avatar }) {
	return inTurn(async () => {
		const list = await allPeople();
		const at = list.findIndex((p) => p.id === id);
		if (at < 0) throw new Error('Person not found');
		const name = patch.name === undefined ? list[at]!.name : trimName(patch.name);
		if (!name) throw new Error('A name is needed');
		list[at] = {
			...list[at]!,
			name,
			avatar: patch.avatar
				? { ...patch.avatar, photo: patch.avatar.photo ?? null }
				: list[at]!.avatar,
			updatedAt: Date.now()
		};
		await setSetting(PEOPLE, list);
	});
}

/** Removes a person; their books then belong to no one. Returns how many books that was. */
export function deletePerson(id: string): Promise<number> {
	return inTurn(async () => {
		const now = Date.now();
		const list = (await allPeople()).map((p) =>
			p.id === id
				? { ...p, deletedAt: now, updatedAt: now, avatar: { ...p.avatar, photo: null } }
				: p
		);
		let books = 0;
		await db.transaction('rw', db.books, db.settings, async () => {
			await db.settings.put({ key: PEOPLE, value: list });
			books = await db.books
				.filter((b) => ownersOf(b).includes(id))
				.modify((b) => {
					b.ownerIds = ownersOf(b).filter((x) => x !== id);
					b.ownerId = null;
					b.updatedAt = now;
				});
		});
		if ((await myId()) === id) await setSetting(PROFILE_SETTING, '');
		return books;
	});
}

/** This phone is used by `id`. */
export async function setMe(id: string): Promise<void> {
	await setSetting(PROFILE_SETTING, id);
	await touchMe(0);
}

/** How often a phone says it is still in use: each says so costs one write in the family. */
export const SEEN_EVERY = 6 * 60 * 60 * 1000;

/**
 * Notes that this phone's person uses the app now, unless that was noted less than `every`
 * ago. Returns whether anything changed.
 */
export function touchMe(every = SEEN_EVERY): Promise<boolean> {
	return inTurn(async () => {
		const id = await myId();
		const list = await allPeople();
		const at = list.findIndex((p) => p.id === id && !p.deletedAt);
		if (at < 0) return false;
		const now = Date.now();
		if (now - (list[at]!.seenAt ?? 0) < every) return false;
		list[at] = { ...list[at]!, seenAt: now, updatedAt: now };
		await setSetting(PEOPLE, list);
		return true;
	});
}
