import { describe, it, expect } from 'vitest';

describe('test environment', () => {
	it('runs under jsdom', () => {
		expect(typeof document).toBe('object');
	});

	it('provides IndexedDB via fake-indexeddb', () => {
		expect(typeof indexedDB.open).toBe('function');
	});
});
