import { afterEach, describe, expect, it, vi } from 'vitest';
import { ChallengeFailed, challengeHeaders, forgetChallenges } from './challenge';

afterEach(() => {
	vi.unstubAllGlobals();
	forgetChallenges();
	delete window.turnstile;
});

const server = (info: unknown) =>
	vi.fn(async () => new Response(JSON.stringify(info), { status: 200 }));

describe('challengeHeaders', () => {
	it('sends nothing when the server asks for no check (asking once a while)', async () => {
		const f = server({ apiVersion: '1.0.0', features: {} });
		vi.stubGlobal('fetch', f);
		expect(await challengeHeaders('https://a.example')).toEqual({});
		expect(await challengeHeaders('https://a.example')).toEqual({});
		expect(f).toHaveBeenCalledTimes(1);
		expect(String((f.mock.calls[0] as unknown[])[0])).toBe('https://a.example/api/server');
	});

	it('runs Turnstile with the server’s site key and sends its token', async () => {
		vi.stubGlobal('fetch', server({ challenge: { provider: 'turnstile', siteKey: '0xSITE' } }));
		const seen: Record<string, unknown>[] = [];
		const removed: string[] = [];
		window.turnstile = {
			render: (_el, opts) => {
				seen.push(opts);
				setTimeout(() => (opts.callback as (t: string) => void)('tok-1'));
				return 'w1';
			},
			remove: (id) => void removed.push(id)
		};
		expect(await challengeHeaders('')).toEqual({ 'x-challenge-token': 'tok-1' });
		expect(seen[0]!.sitekey).toBe('0xSITE');
		expect(removed).toEqual(['w1']);
		expect(document.body.children.length).toBe(0);
	});

	it('fails when Turnstile does', async () => {
		vi.stubGlobal('fetch', server({ challenge: { provider: 'turnstile', siteKey: '0xSITE' } }));
		window.turnstile = {
			render: (_el, opts) => {
				setTimeout(() => (opts['error-callback'] as () => void)());
				return 'w1';
			},
			remove: () => {}
		};
		await expect(challengeHeaders('')).rejects.toBeInstanceOf(ChallengeFailed);
	});

	it('says offline when the server can’t be reached', async () => {
		vi.stubGlobal('fetch', async () => {
			throw new TypeError('Failed to fetch');
		});
		await expect(challengeHeaders('')).rejects.toMatchObject({ code: 'offline' });
	});
});
