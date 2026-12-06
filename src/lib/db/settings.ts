import { db } from '#lib/db/schema.js';

export interface SettingsMap {
	defaultCurrency: string;
	lastBackupAt: number | null;
	scanMode: 'single' | 'rapid';
	persistRequested: boolean;
}

export async function getSetting<T>(key: string, fallback: T): Promise<T> {
	const row = await db.settings.get(key);
	return row === undefined ? fallback : (row.value as T);
}

export async function setSetting<T>(key: string, value: T): Promise<void> {
	await db.settings.put({ key, value });
}
