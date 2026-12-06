import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { db } from '#lib/db/schema.js';
import { getSetting } from '#lib/db/settings.js';
import { requestPersist, storageInfo } from '#lib/storage.js';

function mockStorage(storage: Partial<StorageManager> | undefined) {
	vi.stubGlobal('navigator', { storage });
}

beforeEach(async () => {
	await db.settings.clear();
});
afterEach(() => {
	vi.unstubAllGlobals();
});

describe('requestPersist', () => {
	it('calls persist once and records it', async () => {
		const persist = vi.fn(async () => true);
		mockStorage({ persist });
		expect(await requestPersist()).toBe(true);
		expect(await getSetting('persistRequested', false)).toBe(true);
		expect(await requestPersist()).toBe(false);
		expect(persist).toHaveBeenCalledTimes(1);
	});

	it('does not record a request when persist() is unavailable', async () => {
		mockStorage({});
		expect(await requestPersist()).toBe(false);
		expect(await getSetting('persistRequested', false)).toBe(false);
	});

	it('survives a missing navigator.storage', async () => {
		mockStorage(undefined);
		expect(await requestPersist()).toBe(false);
	});

	it('returns false when persist rejects, and may retry later', async () => {
		mockStorage({ persist: vi.fn(async () => Promise.reject(new Error('no'))) });
		expect(await requestPersist().catch(() => 'threw')).toBe(false);
		expect(await getSetting('persistRequested', false)).toBe(false);
	});

	it('records the request even when the browser declines', async () => {
		mockStorage({ persist: vi.fn(async () => false) });
		expect(await requestPersist()).toBe(false);
		expect(await getSetting('persistRequested', false)).toBe(true);
	});
});

describe('storageInfo', () => {
	it('reports estimate and persisted', async () => {
		mockStorage({
			estimate: async () => ({ usage: 10, quota: 100 }),
			persisted: async () => true
		});
		expect(await storageInfo()).toEqual({ usage: 10, quota: 100, persisted: true });
	});

	it('falls back to zeros and false when APIs are missing', async () => {
		mockStorage(undefined);
		expect(await storageInfo()).toEqual({ usage: 0, quota: 0, persisted: false });
		mockStorage({});
		expect(await storageInfo()).toEqual({ usage: 0, quota: 0, persisted: false });
	});

	it('tolerates missing usage/quota fields', async () => {
		mockStorage({ estimate: async () => ({}) });
		expect(await storageInfo()).toEqual({ usage: 0, quota: 0, persisted: false });
	});
});
