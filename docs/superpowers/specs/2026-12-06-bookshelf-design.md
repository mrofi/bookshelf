# Bookshelf — Personal Book Collection PWA — Design

Date: 2026-12-06
Location: `/home/mrofi/labs/bookshelf`

## Intent

The owner has a large personal book collection and wants to document it: what each book is,
what was paid for it, photos of their copy, and personal notes. The main pain points are
(1) typing book details by hand is tedious, so adding a book should be "scan the barcode and
done", and (2) they want to avoid buying a book they already own, so the app must flag
duplicates.

It is a single-user, personal tool. The collection is ~500 books, and the first use will be
**bulk-cataloguing the existing shelf** in long scan sessions. One device for now; a sync
feature (with a backend) may be added later, so the data model must not block it. It must install and run on any OS (phone, tablet,
desktop) and work fully offline, with all data stored in the browser.

## Goals

- Add a book by scanning its ISBN barcode with the device camera; metadata (title, subtitle,
  authors, publisher, published date, page count, language, description, cover image URL,
  categories) is fetched automatically.
- If lookup fails (offline, or not found), the user can enter details manually. **No field is
  required** — a book can be saved nearly empty (e.g. only an ISBN, or only a cover photo)
  and completed later.
- Books without an ISBN at all can be added manually (an "Add manually" entry point).
- **Rapid (bulk) scan mode**: camera stays open; each scanned ISBN is saved immediately as a
  book record, with a toast and a running list of this session's scans. The user fills in
  price/photos/labels later.
- Per book, the owner records: purchase price + currency, purchase date, personal photos
  (multiple), personal note, **labels**, and **tags**.
- **Labels**: user-defined fields with a managed list of values (e.g. Category → Fiction,
  History; Seller → Gramedia, Periplus). Managed in a Labels menu (also reachable from
  Settings). Library can filter by any label value.
- **Tags**: free-form keywords, many per book, with autocomplete from existing tags.
- Duplicate detection (see below), surfaced both at scan/add time and as a "possible
  duplicates" view in the library.
- Browse/search the collection: list/grid view, search by title/author/ISBN/publisher,
  sort by title / author / date added / price.
- PWA: installable on Android, iOS, Windows, macOS, Linux; full offline use after first load.
- Dark / light / system theme.
- i18n: English (default), Bahasa Indonesia (secondary), switchable in Settings; choice persisted.
- Backup: export the whole collection (including photos) to a single file and import it back.

## Non-goals

- No accounts and no server. **Phase 1 (this build) has no cloud sync**; export/import is
  backup/restore and moving to a new device. **Phase 2** adds Google Drive sync (see the
  section at the end) — the data model is made sync-ready in Phase 1 so Phase 2 needs no
  migration of existing records.
- Import does not need to reconcile two diverging collections (single device).
- No lending tracking, reading progress, ratings, or social features (can come later).
- No price-currency conversion or totals across currencies beyond per-currency sums.

## Anti-goals

- Losing data silently. Browser storage can be wiped; the app must request persistent storage
  and make backup export prominent (e.g. a reminder in Settings showing last-backup date).
- Blocking the user when the network or lookup fails. Scanning offline must still save the book.
- Forcing form completion. Never block save on missing fields.

## Constraints

- Svelte (Svelte 5) + shadcn-svelte UI components (owner's choice).
- Data only in browser storage (IndexedDB). Must work offline.
- Camera access requires HTTPS (or localhost) — deployment target must be HTTPS.

## Approaches considered

**App shell**
- **A. SvelteKit with `adapter-static` (SPA fallback) + `@vite-pwa/sveltekit` — chosen.**
  Routing out of the box, Workbox-generated service worker for offline precache, static
  output deployable to any static HTTPS host.
- B. Plain Svelte + Vite with hand-rolled routing. Marginally lighter; not worth the extra wiring.

**Barcode scanning**
- **A. Native `BarcodeDetector` API with `barcode-detector` polyfill (zxing-wasm based) — chosen.**
  Fast native scanning on Chromium/Android; polyfill covers iOS Safari and Firefox. The WASM
  file must be self-hosted/precached so scanning works offline.
- B. JS-only library (e.g. html5-qrcode) everywhere. Uniform but slower and less reliable.

**Storage**: IndexedDB via Dexie (with `liveQuery` for reactive Svelte stores). Photos stored
as Blobs, resized client-side before saving (longest edge ~1280px, JPEG ~0.8) plus a
small thumbnail (~300px) for list views.

The owner approved option A for both.

## Decided details

### Data model (Dexie)

`books`
- `id` (string UUID), `createdAt`, `updatedAt`
- `isbn13` (normalized, nullable), `isbn10` (nullable) — indexed
- `title`, `subtitle`, `authors: string[]`, `publisher`, `publishedDate` (string as returned),
  `pageCount`, `language`, `description`, `categories: string[]`
- `coverUrl` (remote, from lookup), `coverBlobId` (cached copy of the remote cover for
  offline display, nullable)
- `price` (number, nullable), `currency` (ISO 4217 code, default from settings = `IDR`;
  changed per book next to the price — owner buys imported books), `purchaseDate`
- `labels: Record<labelId, labelValueId[]>` — chosen values per label
- `tags: string[]` (normalized: trimmed, case-insensitive unique) — multi-entry index
- `note` (plain text / simple multiline)
- `photoIds: string[]`
- `lookupStatus`: `'none' | 'pending' | 'found' | 'not_found' | 'manual'`
- `duplicateDismissedWith: string[]` (ids of books the user said are *not* duplicates)
- `deletedAt` (nullable) — soft delete / tombstone (sync-ready; UI hides these, a periodic
  purge or "empty trash" removes them along with their photos)

`labels`: `id`, `name` (e.g. "Seller"), `multiple: boolean` (default false = one value per
book), `order`, `createdAt`, `updatedAt`, `deletedAt`
`labelValues`: `id`, `labelId`, `name`, `order`, `createdAt`, `updatedAt`, `deletedAt`
- Seeded on first run: label **Seller** (single) and label **Category** (single), both empty.
  Seed names are localized at creation time but become ordinary user data afterwards.
- Deleting a label value removes it from books (with confirm showing affected count);
  renaming propagates automatically since books reference ids.
- Lookup "categories" from the APIs stay in `categories` as read-only info and are NOT
  auto-mapped to the Category label.

**Sync-readiness rules** (all tables): UUID string ids generated client-side, `createdAt`/
`updatedAt` on every write, soft deletes via `deletedAt`. No other sync work.

`photos`: `id`, `bookId`, `blob`, `thumbBlob`, `createdAt`

`settings` (key/value): `locale`, `theme`, `defaultCurrency` (IDR), `lastBackupAt`.

### ISBN handling
- Accept EAN-13 barcodes starting 978/979 and ISBN-10. Normalize: strip hyphens/spaces,
  validate checksum, convert ISBN-10 → ISBN-13 and store both where possible.
- Also allow typing an ISBN manually (camera unavailable / damaged barcode).

### Metadata lookup
- Query Open Library (`/api/books?bibkeys=ISBN:...&jscmd=data&format=json`) and Google Books
  (`/books/v1/volumes?q=isbn:...`, no API key) in parallel; merge, preferring the more complete
  value per field.
- When offline or both fail with network errors: save the book with `lookupStatus='pending'`.
  On app start and on the `online` event, retry pending lookups and fill only fields the user
  has not edited (empty fields).
- When both return "not found": `lookupStatus='not_found'`, open the edit form prefilled with
  the ISBN.
- Covers: prefer the Open Library cover (`covers.openlibrary.org/b/isbn/<isbn>-L.jpg`),
  which can be fetched as a Blob and cached for offline + backup. If only a Google Books
  cover exists and it can't be read cross-origin, show it from the remote URL (and
  service-worker runtime cache) only; fall back to the user's first personal photo, then a
  generated placeholder. No proxy server.

### Duplicate detection
- **Exact**: same normalized ISBN-13 → hard warning at scan time: "You already own this book"
  with a link to the existing record and options *View existing* / *Add another copy anyway*.
- **Possible** (for books without ISBN or with differing ISBNs, e.g. different editions):
  normalized title (lowercase, strip punctuation/diacritics/leading articles) similarity
  ≥ ~0.85 AND at least one overlapping normalized author → soft warning, dismissible.
  Dismissal is remembered per pair.
- Library has a "Possible duplicates" filter/page listing grouped candidates.
- At ~500 books an all-pairs comparison on the main thread is fine (~125k cheap comparisons);
  precompute normalized title/author keys on save.

### Scanning flows
One scanner screen with a Single / Rapid mode toggle (last choice remembered).
- **Single mode**: scan → exact duplicate check → create record →
  lookup → go to book detail.
- **Rapid mode** (toggle in the scanner, remembered): scan → exact duplicate check → if
  duplicate, inline prompt in the camera view ("Already owned: <title> — Skip / Add copy")
  without leaving the camera; otherwise create record immediately (`lookupStatus='pending'`),
  vibrate + toast, and run lookup in the background. A bottom sheet lists this session's
  scans with live title/cover as lookups resolve; tapping one opens it. Debounce the same
  code for ~3s so one book isn't saved twice.
- Records are always created at scan time (not after form confirm), so offline scans are
  never lost.
- Lookup queue: concurrency-limited (e.g. 2 in flight) with backoff, to be polite to the
  public APIs during bulk sessions.

### Screens / routes
- `/` Library: search box, sort, grid/list toggle, filter by label values / tags / "incomplete"
  (missing price or lookup not found), book count + per-currency price totals,
  floating "Scan" button, secondary "Add manually". Grid uses thumbnails (lazy images);
  no virtualization needed at ~500 books.
- `/scan` Camera scanner (back camera, torch toggle if supported, manual ISBN input fallback).
  After a successful scan → duplicate check → lookup → book detail/edit.
- `/book/[id]` Detail view: cover, metadata, purchase info, photo gallery, note; Edit and Delete.
- `/book/[id]/edit` (or inline edit mode) — all fields optional; photo add (camera or file
  picker), remove, reorder not required.
- `/duplicates` Possible duplicates.
- `/labels` Manage labels and their values (create, rename, reorder, delete, toggle multiple),
  plus a tag list (rename/merge/delete a tag across all books). Linked from nav and Settings.
- `/settings` Language, theme, default currency, storage usage, persistent-storage status,
  Export backup, Import backup, last backup date.

With `adapter-static` SPA mode, the dynamic `/book/[id]` route uses the SPA fallback
(`fallback: 'index.html'`) and the service worker must serve it for navigations offline.

### Backup format
- Single `.zip` containing `data.json` (books, labels, labelValues, settings, schema version)
  and `photos/<id>.jpg` (+ thumbs, cached covers). Use `fflate` in **streaming** mode with
  photos stored uncompressed (already JPEG/WebP) so memory stays bounded: ~500 books × ~2
  photos at ~150–250 KB ≈ 150–250 MB. Write via File System Access API
  (`showSaveFilePicker`) when available; otherwise assemble a Blob from chunks and download.
  Import reads the zip streaming as well.
- Import offers *Replace all* (primary use: restore / new device) or *Merge by id* (keep the
  record with the newer `updatedAt`).

### i18n
- Lightweight dictionary approach (e.g. `svelte-i18n` or a simple typed store with `en.json`
  / `id.json`). English default; initial locale = saved setting, else `en`.
  Dates/numbers/currency formatted with `Intl` using the active locale.

### Theme
- shadcn-svelte theming with `mode-watcher` (light / dark / system), persisted.

### PWA
- Manifest: name "Bookshelf", icons (192, 512, maskable), `display: standalone`,
  theme colors for both modes.
- Precache all app assets including the zxing WASM file. Runtime-cache cover images from
  lookup hosts (CacheFirst) as a secondary measure to the Blob cache.
- Call `navigator.storage.persist()` on first book save; show status in Settings.
- Update prompt when a new service worker is available.

## Phase 2 — Google Drive sync (planned next, not in Phase 1)

Decided with the owner: sync via the owner's own Google account and Drive, no backend.

- Google Identity Services token model (client-side OAuth), scope `drive.appdata` only —
  data lives in the app's hidden appDataFolder; the app cannot see other Drive files.
- Owner sets up a Google Cloud project (Drive API enabled, Web OAuth client ID with the
  hosting origin, own account as test user — no verification needed for personal use).
  The builder provides step-by-step setup instructions. Client ID is a build-time env var.
- Requires a stable HTTPS hosting origin (e.g. Netlify / Cloudflare Pages).
- Layout in appDataFolder: one `data.json` (all non-photo records incl. tombstones, schema
  version) + one file per photo/thumb/cover blob named by id (immutable, uploaded once).
- Sync triggers: app open, debounced after local changes, `online` event; manual "Sync now".
  Works offline; queued changes push when back online.
- Conflict rule: per record, newer `updatedAt` wins; tombstones win over older edits.
  Same book scanned on two devices → two records → flagged by duplicate detection, with a
  merge action.
- Access tokens last ~1h; renewed silently while the user is signed into Google in that
  browser, otherwise prompt to sign in again. Sign-out keeps local data.

## Left to the builder

- Exact visual styling within shadcn-svelte (use frontend-design judgement; book-friendly,
  cover-forward grid).
- Choice between `svelte-i18n` and a hand-rolled dictionary store.
- Exact similarity algorithm for fuzzy title match (e.g. normalized Levenshtein / Dice).
- Test setup: Vitest for pure logic (ISBN normalize/validate, duplicate matching, lookup
  merge, backup round-trip); Playwright smoke test optional.
- App icon design (simple placeholder acceptable).
- Hosting/deploy configuration (not in scope beyond producing a static build).
