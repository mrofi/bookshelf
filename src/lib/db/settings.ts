import { rawGet } from '#lib/db/raw-read.js';
import { db } from '#lib/db/schema.js';

export interface SettingsMap {
	defaultCurrency: string;
	lastBackupAt: number | null;
	scanMode: 'single' | 'rapid';
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
	const row = await db.settings.get(key);
	return row === undefined ? fallback : (row.value as T);
}

/** Like getSetting, with IndexedDB's own API (see raw-read.ts): not queued behind Dexie. */
export async function getSettingRaw<T>(key: string, fallback: T): Promise<T> {
	const row = await rawGet<{ value: unknown }>('settings', key);
	return row === undefined ? fallback : (row.value as T);
}

export type SettingReader = <T>(key: string, fallback: T) => Promise<T>;

export async function setSetting<T>(key: string, value: T): Promise<void> {
	await db.settings.put({ key, value });
}

/**
 * Settings that describe this device/browser rather than the library. They are never
 * exported and are ignored when a backup is imported. `persistRequested` is no longer
 * written but may still appear in older backups.
 */
export const DEVICE_LOCAL_SETTINGS: ReadonlySet<string> = new Set([
	'persistRequested',
	'lastBackupAt',
	'scanMode',
	// Personal credentials: never leave this device in a backup file.
	'googleBooksApiKey',
	'aiKeys',
	'aiModels',
	'aiOrder',
	// The family library's secret: this phone's membership, not part of the library.
	'familyToken',
	// Which person (see people.ts) uses this phone.
	'profileId'
]);

/** Which person in the library uses this device; device-local. */
export const PROFILE_SETTING = 'profileId';

/** The user's Google Books API key, else the optional build-time default, else ''. */
export async function getGoogleBooksApiKey(): Promise<string> {
	const stored = await getSetting<string>('googleBooksApiKey', '');
	return stored.trim() || (import.meta.env.VITE_GOOGLE_BOOKS_API_KEY ?? '').trim();
}
