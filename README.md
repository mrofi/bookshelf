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
