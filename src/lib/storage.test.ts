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
	it('asks the browser when storage is not yet persisted', async () => {
		const persist = vi.fn(async () => true);
		mockStorage({ persisted: async () => false, persist });
		expect(await requestPersist()).toBe('granted');
		expect(persist).toHaveBeenCalledTimes(1);
	});

	it('does not ask again once persisted', async () => {
		const persist = vi.fn(async () => true);
		mockStorage({ persisted: async () => true, persist });
		expect(await requestPersist()).toBe('granted');
		expect(persist).not.toHaveBeenCalled();
	});

	it('asks again on every call while the browser keeps declining', async () => {
		const persist = vi.fn(async () => false);
		mockStorage({ persisted: async () => false, persist });
		expect(await requestPersist()).toBe('denied');
		expect(await requestPersist()).toBe('denied');
		expect(persist).toHaveBeenCalledTimes(2);
	});

	it('records nothing in settings (device-local state lives in the browser)', async () => {
		mockStorage({ persisted: async () => false, persist: vi.fn(async () => false) });
		await requestPersist();
		expect(await db.settings.count()).toBe(0);
		expect(await getSetting('persistRequested', null)).toBeNull();
	});

	it('reports unsupported when persist() is unavailable', async () => {
		mockStorage({});
		expect(await requestPersist()).toBe('unsupported');
		mockStorage(undefined);
		expect(await requestPersist()).toBe('unsupported');
	});

	it('treats a rejecting persist() as denied', async () => {
		mockStorage({ persist: vi.fn(async () => Promise.reject(new Error('no'))) });
		expect(await requestPersist()).toBe('denied');
	});

	it('still asks when persisted() throws', async () => {
		const persist = vi.fn(async () => true);
		mockStorage({ persisted: async () => Promise.reject(new Error('x')), persist });
		expect(await requestPersist()).toBe('granted');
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
