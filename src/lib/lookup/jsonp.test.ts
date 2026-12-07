import { afterEach, describe, expect, it, vi } from 'vitest';
import { jsonp } from './jsonp.js';

function lastScript(): HTMLScriptElement {
	const s = document.head.querySelectorAll('script');
	return s[s.length - 1];
}

afterEach(() => vi.useRealTimers());

describe('jsonp', () => {
	it('resolves with the payload passed to the generated callback and cleans up', async () => {
		const p = jsonp('https://example.com/api?x=1');
		const script = lastScript();
		const cb = new URL(script.src).searchParams.get('callback')!;
		expect(cb).toMatch(/^__bookshelfJsonp\w+$/);
		(window as unknown as Record<string, (d: unknown) => void>)[cb]({ ok: 1 });
		await expect(p).resolves.toEqual({ ok: 1 });
		expect(script.isConnected).toBe(false);
		expect(cb in window).toBe(false);
	});

	it('rejects when the script fails to load', async () => {
		const p = jsonp('https://example.com/api');
		lastScript().dispatchEvent(new Event('error'));
		await expect(p).rejects.toThrow('script error');
	});

	it('rejects after the timeout', async () => {
		vi.useFakeTimers();
		const p = jsonp('https://example.com/api', 1000);
		vi.advanceTimersByTime(1001);
		await expect(p).rejects.toThrow('timed out');
	});
});
