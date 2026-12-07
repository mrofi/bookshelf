import { beforeEach, describe, expect, it, vi } from 'vitest';
import { checkForUpdate } from './app-update.js';

const serve = (version: string) =>
	vi.fn(async () => new Response(JSON.stringify({ version }), { status: 200 }));

beforeEach(() => {
	sessionStorage.clear();
	vi.stubGlobal('location', { reload: vi.fn() });
	vi.stubGlobal('caches', {
		keys: vi.fn(async () => ['workbox-precache']),
		delete: vi.fn(async () => true)
	});
});

describe('checkForUpdate', () => {
	it('does nothing when this copy is the newest', async () => {
		expect(await checkForUpdate('5', { auto: true }, serve('5'))).toBe('latest');
		expect(location.reload).not.toHaveBeenCalled();
	});

	it('drops the saved app files and reloads when the server has a newer build', async () => {
		expect(await checkForUpdate('4', { auto: true }, serve('5'))).toBe('updating');
		expect(caches.delete).toHaveBeenCalledWith('workbox-precache');
		expect(location.reload).toHaveBeenCalledTimes(1);
	});

	it('at start-up, tries a given build only once per session (no reload loop)', async () => {
		await checkForUpdate('4', { auto: true }, serve('5'));
		expect(await checkForUpdate('4', { auto: true }, serve('5'))).toBe('latest');
		expect(location.reload).toHaveBeenCalledTimes(1);
		// The button always tries.
		expect(await checkForUpdate('4', { auto: false }, serve('5'))).toBe('updating');
	});

	it('reports offline when the server can’t be reached', async () => {
		const down = vi.fn(async () => {
			throw new TypeError('offline');
		});
		expect(await checkForUpdate('4', { auto: false }, down)).toBe('offline');
	});
});
