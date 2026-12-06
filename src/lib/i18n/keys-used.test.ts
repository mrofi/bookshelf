import { describe, expect, it } from 'vitest';
import { en } from './en.js';
import { id } from './id.js';

const sources = import.meta.glob<string>(
	['/src/**/*.svelte', '/src/**/*.ts', '!/src/**/*.test.ts', '!/src/lib/components/ui/**'],
	{ query: '?raw', import: 'default', eager: true }
);

function resolves(dict: object, key: string): boolean {
	let cur: unknown = dict;
	for (const part of key.split('.')) {
		if (typeof cur !== 'object' || cur === null || !(part in cur)) return false;
		cur = (cur as Record<string, unknown>)[part];
	}
	return typeof cur === 'string';
}

describe('static t() keys', () => {
	const used = new Map<string, string>();
	for (const [f, src] of Object.entries(sources)) {
		for (const m of src.matchAll(/\bt\(\s*(['"])([A-Za-z0-9_.]+)\1/g)) used.set(m[2], f);
	}
	it('finds keys to check', () => {
		expect(used.size).toBeGreaterThan(20);
	});
	it('all resolve in en and id', () => {
		const missing = [...used].flatMap(([k, f]) =>
			[
				['en', en],
				['id', id]
			].flatMap(([n, d]) => (resolves(d as object, k) ? [] : [`${n}: ${k} (${f})`]))
		);
		expect(missing).toEqual([]);
	});
});
