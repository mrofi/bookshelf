import { beforeEach, describe, expect, it } from 'vitest';
import { SCAN_SESSION_KEY, clearScanSession, loadScanSession, saveScanSession } from './session.js';

beforeEach(() => sessionStorage.clear());

describe('scan session storage', () => {
	it('round-trips ids under scan.session', () => {
		saveScanSession(['a', 'b']);
		expect(sessionStorage.getItem(SCAN_SESSION_KEY)).toBe('["a","b"]');
		expect(loadScanSession()).toEqual(['a', 'b']);
	});

	it('returns an empty list when nothing or garbage is stored', () => {
		expect(loadScanSession()).toEqual([]);
		sessionStorage.setItem(SCAN_SESSION_KEY, '{not json');
		expect(loadScanSession()).toEqual([]);
		sessionStorage.setItem(SCAN_SESSION_KEY, '{"a":1}');
		expect(loadScanSession()).toEqual([]);
		sessionStorage.setItem(SCAN_SESSION_KEY, '["a",2,null,"b"]');
		expect(loadScanSession()).toEqual(['a', 'b']);
	});

	it('clears', () => {
		saveScanSession(['a']);
		clearScanSession();
		expect(loadScanSession()).toEqual([]);
	});
});
