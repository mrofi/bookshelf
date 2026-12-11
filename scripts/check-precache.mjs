#!/usr/bin/env node
// Verifies that every URL precached by build/sw.js is served with a 2xx by a running
// server (default: `pnpm preview` on http://localhost:4173). One failing precache request
// aborts the service worker install, so this must pass before shipping.
//
// It also fails an entry that isn't the app shell but comes back as HTML: a host with an SPA
// fallback answers a wrong URL with index.html and a 200, so the service worker installs fine
// while caching the page under every script's name (this is how `client/_app/...` URLs went
// unnoticed and broke offline use). And it fails when the `/` shell or the routes are missing.
//
// Usage: node scripts/check-precache.mjs [baseUrl] [path/to/sw.js]
import { readFile } from 'node:fs/promises';

const base = process.argv[2] ?? 'http://localhost:4173/';
const swPath = process.argv[3] ?? 'build/sw.js';

const sw = await readFile(swPath, 'utf8');
// Workbox emits entries as {url:`...`,revision:...} (or with quotes, depending on the minifier).
const urls = [...sw.matchAll(/\{\s*"?url"?\s*:\s*[`"']([^`"']+)[`"']/g)].map((m) => m[1]);
if (urls.length === 0) {
	console.error(`No precache entries found in ${swPath}`);
	process.exit(1);
}

let failed = 0;
for (const [what, ok] of [
	['the app shell `/`', urls.includes('/')],
	[
		'the route chunks (_app/immutable/nodes/)',
		urls.some((u) => u.includes('_app/immutable/nodes/'))
	],
	['no `client/` prefix', !urls.some((u) => u.startsWith('client/'))]
]) {
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} precache list has ${what}`);
}
for (const u of urls) {
	const target = new URL(u, base);
	let status;
	let type = '';
	try {
		const res = await fetch(target, { redirect: 'manual' });
		status = res.status;
		type = res.headers.get('content-type') ?? '';
		await res.arrayBuffer();
	} catch (e) {
		status = `ERR ${e instanceof Error ? e.message : e}`;
	}
	const shell = u === '/' || u.endsWith('.html');
	const ok =
		typeof status === 'number' &&
		status >= 200 &&
		status < 300 &&
		(shell || !type.includes('text/html'));
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${status} ${type.split(';')[0]} ${target.pathname}`);
}
console.log(
	failed ? `\n${failed} problem(s)` : `\nAll ${urls.length} precache URLs are served as themselves`
);
process.exit(failed ? 1 : 0);
