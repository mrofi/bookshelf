import { defineConfig } from 'vitest/config';
import tailwindcss from '@tailwindcss/vite';
import adapter from '@sveltejs/adapter-static';
import { withPwa } from '@vite-pwa/sveltekit';

export default defineConfig({
	plugins: [
		tailwindcss(),
		...withPwa(
			{
				compilerOptions: {
					// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
					runes: ({ filename }) =>
						filename.split(/[/\\]/).includes('node_modules') ? undefined : true
				},
				// SPA: every route falls back to index.html (no server).
				adapter: adapter({ fallback: 'index.html' })
			},
			{
				// The user decides when to swap in a new version (see UpdatePrompt).
				registerType: 'prompt',
				// zxing_reader.*.wasm is ~946 KB; keep headroom above workbox's 2 MiB default.
				maximumFileSizeToCacheInBytes: 5_000_000,
				// Precache the SPA fallback shell so every route works offline.
				kit: { adapterFallback: 'index.html', spa: true },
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
					// The SPA shell (index.html) is added to the manifest via `kit.spa`.
					globStrict: false,
					globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,woff,woff2,wasm}'],
					navigateFallback: '/index.html',
					runtimeCaching: [
						{
							urlPattern:
								/^https:\/\/(covers\.openlibrary\.org|books\.google\.com|books\.googleusercontent\.com)\//,
							handler: 'CacheFirst',
							options: { cacheName: 'covers', expiration: { maxEntries: 1000 } }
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
