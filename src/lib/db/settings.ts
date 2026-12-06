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
	'scanMode'
]);
