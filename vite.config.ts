import { defineConfig } from 'vitest/config';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { withPwa } from '@vite-pwa/sveltekit';

export default defineConfig({
	plugins: [
		tailwindcss(),
		{
			// In development, answer /api/reviews the way the Worker does (worker/index.ts).
			name: 'bookshelf-api',
			configureServer(server) {
				server.middlewares.use('/api/server', async (req, res) => {
					const { serverInfo } = (await server.ssrLoadModule(
						'/src/lib/api-server.ts'
					)) as typeof import('./src/lib/api-server.js');
					const r = serverInfo(
						{ reviews: true, share: true, family: true, cover: true },
						'Dev server'
					);
					res.statusCode = r.status;
					res.setHeader('content-type', 'application/json');
					res.end(await r.text());
				});
				server.middlewares.use('/api/cover', async (req, res) => {
					const { handleCoverRequest } = (await server.ssrLoadModule(
						'/src/lib/cover-proxy.ts'
					)) as typeof import('./src/lib/cover-proxy.js');
					const r = await handleCoverRequest(
						new Request(new URL(req.originalUrl ?? '/', `http://${req.headers.host}`))
					);
					res.statusCode = r.status;
					r.headers.forEach((v, k) => res.setHeader(k, v));
					res.end(Buffer.from(await r.arrayBuffer()));
				});
				server.middlewares.use('/api/reviews', async (req, res) => {
					const { handleReviewsRequest, FETCH_HEADERS } = (await server.ssrLoadModule(
						'/src/lib/review-sources.ts'
					)) as typeof import('./src/lib/review-sources.js');
					const r = await handleReviewsRequest(
						new URL(req.originalUrl ?? '/', 'http://localhost'),
						(u) => fetch(u, { headers: FETCH_HEADERS, signal: AbortSignal.timeout(10_000) })
					);
					res.statusCode = r.status;
					res.setHeader('content-type', 'application/json');
					res.end(await r.text());
				});
				// Shared collections, kept in memory while the dev server runs.
				const shares = new Map<string, string | ArrayBuffer>();
				const store = {
					getText: async (k: string) => {
						const v = shares.get(k);
						return typeof v === 'string' ? v : null;
					},
					getBytes: async (k: string) => {
						const v = shares.get(k);
						return v instanceof ArrayBuffer ? v : null;
					},
					put: async (k: string, v: string | ArrayBuffer) => void shares.set(k, v),
					delete: async (k: string) => void shares.delete(k),
					list: async (prefix: string) => [...shares.keys()].filter((k) => k.startsWith(prefix))
				};
				let family: Promise<{
					store: import('./src/lib/family-sync.js').FamilyStore;
					handle: typeof import('./src/lib/family-sync.js').handleFamilyRequest;
				}> | null = null;
				server.middlewares.use(async (req, res, next) => {
					const path = (req.url ?? '').split('?')[0]!;
					if (path === '/api/family' || path.startsWith('/api/family/')) {
						// Family libraries, in memory while the dev server runs.
						family ??= (
							server.ssrLoadModule('/src/lib/family-sync.ts') as Promise<
								typeof import('./src/lib/family-sync.js')
							>
						).then((m) => ({ store: m.memoryFamilyStore(), handle: m.handleFamilyRequest }));
						const { store: fam, handle } = await family;
						const chunks: Buffer[] = [];
						for await (const c of req) chunks.push(c as Buffer);
						const r = await handle(
							new Request(new URL(req.url ?? '/', `http://${req.headers.host}`), {
								method: req.method,
								headers: req.headers as Record<string, string>,
								body: ['GET', 'HEAD'].includes(req.method ?? 'GET')
									? undefined
									: Buffer.concat(chunks)
							}),
							fam,
							{
								getBytes: store.getBytes,
								put: (k: string, v: ArrayBuffer) => store.put(k, v)
							}
						);
						if (!r) return next();
						res.statusCode = r.status;
						r.headers.forEach((v, k) => res.setHeader(k, v));
						res.end(Buffer.from(await r.arrayBuffer()));
						return;
					}
					if (path === '/api/icon' || path.startsWith('/api/icon/')) {
						const { handleIconRequest } = (await server.ssrLoadModule(
							'/src/lib/app-icon-server.ts'
						)) as typeof import('./src/lib/app-icon-server.js');
						const chunks: Buffer[] = [];
						for await (const c of req) chunks.push(c as Buffer);
						const r = await handleIconRequest(
							new Request(new URL(req.url ?? '/', `http://${req.headers.host}`), {
								method: req.method,
								headers: req.headers as Record<string, string>,
								body: req.method === 'POST' ? Buffer.concat(chunks) : undefined
							}),
							{ getBytes: store.getBytes, put: (k: string, v: ArrayBuffer) => store.put(k, v) }
						);
						if (!r) return next();
						res.statusCode = r.status;
						r.headers.forEach((v, k) => res.setHeader(k, v));
						res.end(Buffer.from(await r.arrayBuffer()));
						return;
					}
					if (!(path.startsWith('/api/share') || path.startsWith('/s/'))) return next();
					const { handleShareRequest } = (await server.ssrLoadModule(
						'/src/lib/share-page.ts'
					)) as typeof import('./src/lib/share-page.js');
					const chunks: Buffer[] = [];
					for await (const c of req) chunks.push(c as Buffer);
					const body = ['GET', 'HEAD'].includes(req.method ?? 'GET')
						? undefined
						: Buffer.concat(chunks);
					const r = await handleShareRequest(
						new Request(new URL(req.url ?? '/', `http://${req.headers.host}`), {
							method: req.method,
							headers: req.headers as Record<string, string>,
							body
						}),
						store
					);
					if (!r) return next();
					res.statusCode = r.status;
					r.headers.forEach((v, k) => res.setHeader(k, v));
					res.end(Buffer.from(await r.arrayBuffer()));
				});
			}
		},
		...withPwa(
			{
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				// SPA: every route falls back to index.html (no server).
				adapter: adapter({ fallback: 'index.html' }),
				// Root-absolute asset URLs: the same fallback HTML is served for deep links like
				// /book/<id>, where relative ./_app/... would resolve to /book/_app/... and 404.
				paths: { relative: false }
			},
			{
				// New versions take over on their own: with 'prompt', a phone keeping a background tab
				// open never left the old version. All data lives in IndexedDB, so a reload is safe.
				registerType: 'autoUpdate',
				// zxing_reader.*.wasm is ~946 KB; keep headroom above workbox's 2 MiB default.
				maximumFileSizeToCacheInBytes: 5_000_000,
				// Precache the SPA shell under `/` (not `index.html`): `vite preview` and several
				// static hosts don't serve /index.html with a 200, and one failed precache request
				// aborts the whole service worker install. The plugin adds a `/` manifest entry
				// whose revision is the hash of _app/version.json (changes on every build).
				kit: { adapterFallback: 'index.html', spa: { fallbackMapping: '/' } },
				manifest: {
					name: 'Bookshelf',
					short_name: 'Bookshelf',
					description: 'Catalogue your books offline: scan, organise, spot duplicates.',
					display: 'standalone',
					start_url: '/',
					scope: '/',
					// light --primary / light --background from layout.css
					theme_color: '#7a342b',
					background_color: '#faf6ee',
					icons: [
						{ src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
						{ src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
						{
							src: '/icons/icon-maskable-512.png',
							sizes: '512x512',
							type: 'image/png',
							purpose: 'maskable'
						}
					]
				},
				generateSW: {
					// Globs are relative to .svelte-kit/output. The plugin also appends a
					// prerendered/ glob; an SPA has no prerendered pages, so don't fail on it.
					// The SPA shell is added to the manifest as `/` via `kit.spa`.
					globStrict: false,
					globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,woff,woff2,wasm}'],
					// The manifest comes from the server each time: it lists the phone's chosen icon.
					// Left out with an ignore, not a manifestTransforms: setting manifestTransforms
					// replaces the plugin's own, which turns `client/_app/...` into `/_app/...` and
					// adds the `/` shell. Without it the service worker precached wrong URLs (the
					// host answered them with index.html) and nothing worked offline.
					globIgnores: ['**/node_modules/**/*', 'server/**', 'client/*.webmanifest'],
					navigateFallback: '/',
					navigateFallbackDenylist: [
						/^\/sw\.js$/,
						/\.webmanifest$/,
						/^\/_app\//,
						/^\/workbox-/,
						/^\/api\//,
						/^\/s\//,
						// The API docs: plain pages, not the app.
						/^\/docs\//,
						/^\/openapi\.yaml$/
					],
					runtimeCaching: [
						{
							urlPattern:
								/^https:\/\/(covers\.openlibrary\.org|books\.google\.com|books\.googleusercontent\.com)\//,
							handler: 'CacheFirst',
							options: {
								cacheName: 'covers',
								// Google Books covers are cross-origin no-cors (opaque, status 0).
								cacheableResponse: { statuses: [0, 200] },
								expiration: { maxEntries: 300, purgeOnQuotaError: true }
							}
						}
					]
				}
			}
		)
	],
	test: {
		expect: { requireAssertions: true },
		environment: 'jsdom',
		setupFiles: ['src/test/setup.ts'],
		include: ['src/**/*.{test,spec}.{js,ts}']
	}
});
