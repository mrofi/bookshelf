# Bookshelf

An offline-first PWA for cataloguing your books: scan barcodes, browse a cover-forward library,
organise with labels and spot duplicates. Built with SvelteKit (SPA; one small optional server endpoint for reviews), Svelte 5, Tailwind 4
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

Bookshelf is a PWA. After the first load it works fully offline: the app shell (served at `/`,
which every route falls back to), its scripts and styles, the icons and the self-hosted
barcode-scanner WASM are precached by a service worker (generated at build time by
`@vite-pwa/sveltekit`). The UI uses system fonts, so there are no font files to download. Book
covers are cached as they are fetched. It can be installed on Android, iOS, Windows, macOS and
Linux from the browser's "Install" / "Add to Home Screen" menu.

After `pnpm build`, run `pnpm preview` and, in another terminal, `node scripts/check-precache.mjs`
to confirm every URL the service worker precaches is served with a 2xx (a single failure stops
the service worker from installing).

### Book lookups

Scanned ISBNs are looked up in **Open Library** (the primary source) and **Google Books**, merged,
and the cover is saved on the device. Google Books is used without an API key, which means a
shared daily quota: on busy days it may answer `429 Too Many Requests`. That is treated like a
network error. If Open Library found the book, its data is used; otherwise the book stays
"pending" and is retried later (when you come back online, when you return to the app, and every
few minutes). Google's `isbn:` search misses many editions (and sometimes returns nothing at
all), so when it comes back empty the app asks Google's Dynamic Links endpoint for the book's
Google Books ID and fetches that volume directly. Books that neither source knows (common for local Indonesian titles) get a
**Search on Google** button on their detail page, so you can find the details and fill them in.

#### Google Books API key

To avoid the shared quota, give the app your own (free) Google Books API key:

1. In the [Google Cloud console](https://console.cloud.google.com/), create a project (or pick one).
2. **APIs & Services → Library**: enable **Books API**.
3. **APIs & Services → Credentials → Create credentials → API key**.
4. Restrict the key: under **Application restrictions** choose **Websites** and add the origins you
   use (e.g. `https://your-domain/*`, `http://localhost:5173/*`); under **API restrictions** allow
   only **Books API**. A browser key is visible to anyone using the page, so these restrictions are
   what keep it from being used elsewhere.
5. Paste it in **Settings → Book lookups**. It is stored on this device only and is never written
   into backups, so enter it again on each device.

Alternatively, bake in a default at build time with `VITE_GOOGLE_BOOKS_API_KEY=... pnpm build`
(a key saved in Settings takes precedence). Remember that anything baked into the build is public.

When a new version is deployed, a toast offers a **Reload** action; the update is applied only when
you choose it, so work in progress is never interrupted.

Build output is `build/`: static files plus `index.html`, which every route falls back to
(single-page app). The only server code is `worker/index.ts`, the `/api/reviews` endpoint
behind **See reviews**: browsers may not read Goodreads', BookTrust's and Common Sense Media's data, so
the Worker reads it and returns ratings and short excerpts (cached for a week). On another host the app still
works; that panel then shows no site reviews, only the AI summary, ratings and links.

The Worker also serves **shared collections** (`src/lib/share-page.ts`): a collection's menu →
**Share link** uploads a snapshot (titles, authors, publishing details, descriptions and small
covers; never prices, notes, tags, labels, reading progress or other photos) to `/api/share`, kept
in the `SHARES` KV namespace. Anyone with the link sees a view-only page at `/s/<id>`, rendered by
the Worker with no scripts. The sharing device keeps a secret token (in the collection, so backups
carry it) to update the page or stop sharing.

**Family library** (`src/lib/family-sync.ts`, `src/lib/sync/family.svelte.ts`): Settings →
Family library starts one, and its invite link (`/family#join=…`, the secret stays in the part
after `#`, which browsers never send) adds other phones. Each phone keeps the whole library
offline; changed records (books, photos' details, labels, label values, collections, people and the
default currency) are sent to `/api/family` and kept in a D1 database, newest change winning;
photos' images go to KV once each. Phones ask for changes when the app opens or comes back to
the screen, a few seconds after an edit, and every minute while open. AI keys, the app
language and other phone settings are not shared.

**People and owners** (`src/lib/people.ts`): on first start the app asks who uses the phone (a
name, and a photo or a random icon); which person that is stays on the phone. Each book has an
owner (`ownerId`), set to the phone's person when the book is added, changed on the book's edit
page or for many books at once, and usable as a library filter (so also in collections). People
without a phone, such as young children, are added under Settings → Profile and people.

### Bring your own server

Everything under `/api/*` is a documented contract: **`static/openapi.yaml`** (OpenAPI 3.0),
browsable at **`/docs/api/`** on any deployment. Anyone can implement it on their own stack
and point the app at it in **Settings → Server** (kept on that device only; **Test** calls
`GET /api/server` to check it). The server must answer CORS for `/api/*`, since the app is then
loaded from a different origin. Family invite links carry the family's server
(`#join=…&server=…`), and shared collections keep talking to the server that made them. The
phone's home-screen icon (`/api/icon`) always stays on the app's own origin.

The reference implementation is `worker/index.ts`; `src/lib/api-server.test.ts` fails if an
endpoint or a limit drifts from the spec. Lint the spec with
`npx @redocly/cli lint static/openapi.yaml`. Set `SERVER_NAME` in `vars` to name your server in
the `GET /api/server` answer.

### Abuse protection

Creating a share page, a family or an app icon needs no account, so the server protects them:

- **Bot check (Cloudflare Turnstile).** Set `vars.TURNSTILE_SITE_KEY` in `wrangler.jsonc` and
  the widget's secret with `pnpm exec wrangler secret put TURNSTILE_SECRET`. `/api/server` then
  names the check, and the app runs it (usually invisibly) before those requests. Leave either
  out to turn the check off. Create the widget in the dashboard (Turnstile → Add widget) or with
  `cf turnstile widgets create --widget-mode managed --domains <your hostnames>`.
- **Server key.** `pnpm exec wrangler secret put SERVER_KEY` (any long random string). Send it as
  `X-Server-Key` to skip the bot check from your own scripts, and to use the takedown endpoints:
  `curl -X DELETE -H "X-Server-Key: $KEY" https://<host>/api/admin/shares/<id>` (or
  `/api/admin/families/<familyId>`).
- **Expiry.** Shared pages are removed `SHARE_TTL_DAYS` (default 365) after their last change;
  the app republishes an expired page at a new address the next time you share it. A daily run
  (`triggers.crons`) removes families nobody has used for `FAMILY_IDLE_DAYS` (default 365).
  Set either to `0` to keep everything.
- **Rate limits.** At most 60 changes a minute from one address (`SHARE_LIMITER`).

### Hosting

Serve `build/` from any static host (Netlify, Cloudflare Pages, GitHub Pages, S3 + CDN, nginx...)
with two requirements:

- **HTTPS.** Browsers only expose the camera (barcode scanning) and service workers on secure
  origins (`localhost` is exempt for development).
- **SPA fallback.** `/` and unknown paths must serve `index.html` with a 200 (e.g. Netlify
  `/* /index.html 200`, Cloudflare Pages does this automatically when there is no `404.html`;
  GitHub Pages: copy `index.html` to `404.html`). Serve `sw.js` and `index.html` without
  long-lived caching so updates are picked up.

### Icons

`static/favicon.svg` and `static/icons/*.png` are generated from one book glyph by
`scripts/generate-icons.mjs` (uses `sharp`, intentionally not a project dependency; see the header
of the script for the one-line invocation). The outputs are committed; re-run only to change the
glyph.

## Related books and "Check similar"

Each book page lists **Related on your shelf**: other editions or translations of the same
work, translations matched by their original title, and books sharing at least two topics.

- **Free, automatic:** Open Library's work id, "translation of" title and subjects are fetched
  in the background for every book with an ISBN.
- **AI, on demand:** **Check similar** on a book page (or **Check all of them** in Settings)
  asks an AI to search the web, including reviews and publisher pages, and saves a short
  summary, topics and the original title. Add keys for any of Google Gemini, Claude, OpenAI or
  OpenRouter in Settings → AI; they are tried in the order shown, a failing one passes to the
  next, and the model field can be left empty for the default. Keys stay on the device and are
  not exported in backups. Each check is billed to your own key by the provider.

## Deploy

The app deploys to Cloudflare Workers as static assets, plus a small Worker script that runs
only for `/api/*` and `/s/*` (see `worker/index.ts`); every other request is served straight from the files.
Your deployment's settings live in `wrangler.jsonc`, which is git-ignored so each person keeps
their own.

1. Log in to Cloudflare: `pnpm exec wrangler login`.
2. Create your config: `cp wrangler.example.jsonc wrangler.jsonc`, then set `name` (it becomes
   `<name>.<your-subdomain>.workers.dev`).
3. Optional, your own domain: add it to the same Cloudflare account (dashboard → Add a domain,
   or `cf zones create --name example.com --type full`), switch the domain's nameservers at
   your registrar to the two Cloudflare gives you, and set `routes[0].pattern` to the hostname
   you want (e.g. `books.example.com`). Remove `routes` to skip this. Cloudflare issues the
   HTTPS certificate once the domain is active.
4. For shared collections, create a KV namespace: `pnpm exec wrangler kv namespace create
bookshelf-shares`, and put its id in `kv_namespaces[0].id`. Without it, sharing answers
   "not set up" and the rest of the app works.
5. For family libraries, create a D1 database: `pnpm exec wrangler d1 create
bookshelf-family`, put its id in `d1_databases[0].database_id`, and create its tables:
   `pnpm exec wrangler d1 migrations apply bookshelf-family --remote`.
6. Deploy: `pnpm run deploy` (not `pnpm deploy`, which is a different pnpm command). It builds
   and runs `wrangler deploy`.

The deploy build leaves out `VITE_GOOGLE_BOOKS_API_KEY` from `.env.local`, so your key isn't
published inside the site. Enter it in Settings on the live site instead, and if the key is
restricted to websites, add your live address (e.g. `https://books.example.com/*`) to it.
