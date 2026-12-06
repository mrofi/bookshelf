#!/usr/bin/env node
// Verifies that every URL precached by build/sw.js is served with a 2xx by a running
// server (default: `pnpm preview` on http://localhost:4173). One failing precache request
// aborts the service worker install, so this must pass before shipping.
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
for (const u of urls) {
	const target = new URL(u, base);
	let status;
	try {
		const res = await fetch(target, { redirect: 'manual' });
		status = res.status;
		await res.arrayBuffer();
	} catch (e) {
		status = `ERR ${e instanceof Error ? e.message : e}`;
	}
	const ok = typeof status === 'number' && status >= 200 && status < 300;
	if (!ok) failed++;
	console.log(`${ok ? 'ok  ' : 'FAIL'} ${status} ${target.pathname}`);
}
console.log(`\n${urls.length - failed}/${urls.length} precache URLs returned 2xx`);
process.exit(failed ? 1 : 0);
