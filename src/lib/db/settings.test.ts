import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '#lib/db/schema.js';
import { getSetting, setSetting } from '#lib/db/settings.js';

beforeEach(async () => {
	await db.settings.clear();
});

describe('settings', () => {
	it('returns fallback when unset', async () => {
		expect(await getSetting('defaultCurrency', 'IDR')).toBe('IDR');
	});
	it('round-trips values including null and false', async () => {
		await setSetting('defaultCurrency', 'USD');
		await setSetting('lastBackupAt', null);
		await setSetting('persistRequested', false);
		expect(await getSetting('defaultCurrency', 'IDR')).toBe('USD');
		expect(await getSetting<number | null>('lastBackupAt', 5)).toBeNull();
		expect(await getSetting('persistRequested', true)).toBe(false);
	});
});
