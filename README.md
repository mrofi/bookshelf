# Bookshelf

An offline-first PWA for cataloguing your books: scan barcodes, browse a cover-forward library,
organise with labels and spot duplicates. Built with SvelteKit (SPA, no server), Svelte 5, Tailwind 4
and shadcn-svelte. Data stays on your device.

## Commands

```sh
pnpm install
pnpm dev          # dev server
pnpm check        # svelte-check / type check
pnpm test --run   # unit tests (vitest, jsdom + fake-indexeddb)
pnpm build        # static SPA output in build/ (fallback index.html)
pnpm preview      # preview the production build
```

Add UI components with `pnpm dlx shadcn-svelte@latest add <name>`.

## Installing and offline use

Bookshelf is a PWA. After the first load it works fully offline: every route, the self-hosted
barcode-scanner WASM and the fonts are precached by a service worker (generated at build time by
`@vite-pwa/sveltekit`). It can be installed on Android, iOS, Windows, macOS and Linux from the
browser's "Install" / "Add to Home Screen" menu.

When a new version is deployed, a toast offers a **Reload** action; the update is applied only when
you choose it, so work in progress is never interrupted.

Build output is `build/`: static files plus `index.html`, which every route falls back to
(single-page app, no server code).

### Hosting

Serve `build/` from any static host (Netlify, Cloudflare Pages, GitHub Pages, S3 + CDN, nginx...)
with two requirements:

- **HTTPS.** Browsers only expose the camera (barcode scanning) and service workers on secure
  origins (`localhost` is exempt for development).
- **SPA fallback.** Unknown paths must serve `index.html` with a 200 (e.g. Netlify
  `/* /index.html 200`, Cloudflare Pages does this automatically when there is no `404.html`;
  GitHub Pages: copy `index.html` to `404.html`). Serve `sw.js` and `index.html` without
  long-lived caching so updates are picked up.

### Icons

`static/favicon.svg` and `static/icons/*.png` are generated from one book glyph by
`scripts/generate-icons.mjs` (uses `sharp`, intentionally not a project dependency; see the header
of the script for the one-line invocation). The outputs are committed; re-run only to change the
glyph.
