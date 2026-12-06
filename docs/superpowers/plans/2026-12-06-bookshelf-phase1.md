# Bookshelf Phase 1 (Offline PWA) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** An installable, fully offline PWA to catalogue ~500 books by ISBN scanning, with price/currency, photos, notes, labels, tags, duplicate detection, EN/ID i18n, dark/light theme and zip backup.

**Architecture:** SvelteKit (Svelte 5 runes) built with `adapter-static` as an SPA. All data in IndexedDB via Dexie; pure logic lives in `src/lib/**` modules with Vitest tests; Svelte routes are thin UI over those modules. `@vite-pwa/sveltekit` generates the service worker that precaches the app (including the zxing WASM).

**Tech Stack:** pnpm, SvelteKit 2 + Svelte 5, TypeScript, Tailwind 4, shadcn-svelte, mode-watcher, Dexie 4, barcode-detector (zxing-wasm polyfill), fflate, @vite-pwa/sveltekit, Vitest + fake-indexeddb.

**Spec:** `docs/superpowers/specs/2026-12-06-bookshelf-design.md` (Phase 2 / Google Drive sync section is OUT of scope here).

## Global Constraints

- Package manager: pnpm. Svelte 5 runes syntax only (`$state`, `$derived`, `$props`), no legacy stores in new components except Dexie `liveQuery` bridged via a helper.
- No field on a book is required; never block save on missing fields.
- Every table record: client-generated UUID string `id` (`crypto.randomUUID()`), `createdAt`/`updatedAt` (epoch ms) set on every write, soft delete via `deletedAt` (number | null). Queries hide `deletedAt != null`.
- Default currency `IDR`; currency stored per book (ISO 4217).
- Photos resized to longest edge 1280px JPEG quality 0.8; thumbnails 300px.
- Lookup concurrency 2; same-code scan debounce 3000 ms; fuzzy duplicate threshold title similarity ≥ 0.85 AND ≥1 shared normalized author.
- Locales: `en` (default) and `id`. All UI strings go through `t()`; both dictionaries must have identical keys.
- Seeded labels on first run: `Seller` (single) and `Category` (single), empty values, names from the active locale.
- No server, no proxy. Camera requires HTTPS or localhost.

## Review Focus

- Rapid mode sees the same barcode for several frames → exactly one record is created (Task 9 test `debounces same code`).
- Non-book EAN-13 (e.g. `8992761111113`, not 978/979) or bad checksum → rejected with a "not an ISBN" message, nothing saved (Task 2 tests + Task 9 test `rejects non-isbn`).
- Background lookup finishes after the user already typed a title → user's value is kept, only empty fields are filled (Task 5 test `fills only empty fields`).
- "Replace all" import of a corrupt or wrong-version zip → error shown and existing data untouched (Task 11 test `invalid zip leaves data intact`).
- Camera permission denied / no camera → scanner shows the manual ISBN input instead of a blank screen (Task 9 step: `startScanner` rejects with `CameraUnavailableError`; page renders manual input).

---

### Task 1: Scaffold the app

**Files:**
- Create: project via `sv create`, `svelte.config.js`, `src/routes/+layout.svelte`, `src/routes/+layout.ts`, `src/lib/components/ui/*` (shadcn), `src/lib/components/AppNav.svelte`, `vitest` setup `src/test/setup.ts`

**Interfaces:**
- Produces: `+layout.ts` exports `ssr = false`, `prerender = false`; root layout renders `<ModeWatcher />`, `<AppNav />` (links: Library `/`, Scan `/scan`, Labels `/labels`, Duplicates `/duplicates`, Settings `/settings`) and a `<Toaster />` (shadcn sonner).

- [ ] **Step 1:** In `/home/mrofi/labs/bookshelf` run `pnpm dlx sv create . --template minimal --types ts --add tailwindcss vitest --install pnpm` (keep existing `docs/`).
- [ ] **Step 2:** `pnpm add -D @sveltejs/adapter-static fake-indexeddb`; set adapter to `adapter({ fallback: 'index.html' })`; add `+layout.ts` with `export const ssr = false; export const prerender = false;`. Vitest environment `jsdom` with `src/test/setup.ts` importing `fake-indexeddb/auto`.
- [ ] **Step 3:** `pnpm dlx shadcn-svelte@latest init` then add components: `button input textarea label card dialog sheet select badge sonner dropdown-menu tabs switch command popover separator skeleton alert-dialog`. `pnpm add mode-watcher`.
- [ ] **Step 4:** Implement layout + `AppNav` (bottom tab bar on mobile, sidebar ≥ md) with placeholder pages for each route. Use the frontend-design skill for a cover-forward, book-friendly look.
- [ ] **Step 5:** Verify: `pnpm check` 0 errors, `pnpm test --run` passes (add a trivial sanity test), `pnpm build` produces `build/index.html`.
- [ ] **Step 6:** Commit `chore: scaffold sveltekit + shadcn-svelte app`. Add `.gitignore` for `node_modules`, `build`, `.svelte-kit`.

### Task 2: ISBN utilities

**Files:** Create `src/lib/isbn.ts`, Test `src/lib/isbn.test.ts`

**Interfaces:**
- Produces:
  - `cleanIsbn(raw: string): string` — strips everything except digits and `X`/`x` (uppercased).
  - `isValidIsbn10(s: string): boolean`, `isValidIsbn13(s: string): boolean` (13 must start with 978 or 979).
  - `isbn10to13(isbn10: string): string`; `isbn13to10(isbn13: string): string | null` (null for 979).
  - `parseIsbn(raw: string): { isbn13: string; isbn10: string | null } | null` — null when invalid.

- [ ] **Step 1: Write failing tests**

```ts
expect(parseIsbn('978-0-306-40615-7')).toEqual({ isbn13: '9780306406157', isbn10: '0306406152' });
expect(parseIsbn('0-8044-2957-X')).toEqual({ isbn13: '9780804429573', isbn10: '080442957X' });
expect(parseIsbn('9791034304540')?.isbn10).toBeNull();
expect(parseIsbn('9780306406158')).toBeNull();        // bad checksum
expect(parseIsbn('8992761111113')).toBeNull();        // valid EAN, not a book
expect(parseIsbn('')).toBeNull();
```
- [ ] **Step 2:** `pnpm test --run src/lib/isbn.test.ts` → FAIL (module missing).
- [ ] **Step 3:** Implement per signatures.
- [ ] **Step 4:** Tests PASS.
- [ ] **Step 5:** Commit `feat: isbn parsing and validation`.

### Task 3: i18n and formatting

**Files:** Create `src/lib/i18n/index.svelte.ts`, `src/lib/i18n/en.ts`, `src/lib/i18n/id.ts`, Test `src/lib/i18n/i18n.test.ts`

**Interfaces:**
- Produces:
  - `type Locale = 'en' | 'id'`; `en` is `const` object of nested string keys; `id` typed `typeof en` (compile-time key parity).
  - `i18n` — `$state` object `{ locale: Locale }`; `setLocale(l: Locale): void` (also writes `localStorage['locale']` and `document.documentElement.lang`); `initLocale(): void` reads localStorage, default `'en'`.
  - `t(key: string, params?: Record<string, string | number>): string` — dot path lookup, `{name}` interpolation, falls back to English then to the key.
  - `formatPrice(amount: number, currency: string): string` and `formatDate(ms: number): string` using `Intl` with active locale (`id` → `id-ID`, `en` → `en-US`).

- [ ] **Step 1: Failing tests:** `t('library.title')` is `'Library'` for en and `'Koleksi'` for id after `setLocale('id')`; `t('scan.duplicateFound', { title: 'Dune' })` contains `Dune`; missing key returns the key; `formatPrice(150000, 'IDR')` in id contains `Rp` and `150.000`; a recursive key-set comparison of `en` vs `id` is equal.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Add dictionary keys incrementally in later tasks (each task adds its strings to BOTH files).
- [ ] **Step 4:** PASS. **Step 5:** Commit `feat: en/id i18n`.

### Task 4: Database layer

**Files:** Create `src/lib/db/schema.ts`, `src/lib/db/books.ts`, `src/lib/db/labels.ts`, `src/lib/db/settings.ts`, `src/lib/db/live.svelte.ts`, Tests `src/lib/db/*.test.ts`

**Interfaces:**
- Consumes: `parseIsbn` (Task 2).
- Produces (types in `schema.ts`, exact fields from spec "Data model"):
  - `interface Book { id; createdAt; updatedAt; deletedAt: number|null; isbn13: string|null; isbn10: string|null; title; subtitle; authors: string[]; publisher; publishedDate; pageCount: number|null; language; description; categories: string[]; coverUrl: string|null; coverBlobId: string|null; price: number|null; currency: string; purchaseDate: string|null; labels: Record<string,string[]>; tags: string[]; note; photoIds: string[]; lookupStatus: 'none'|'pending'|'found'|'not_found'|'manual'; duplicateDismissedWith: string[]; titleKey: string; authorKeys: string[] }` (string fields default `''`).
  - `interface Photo { id; bookId; kind: 'photo'|'cover'; blob: Blob; thumbBlob: Blob; createdAt; updatedAt; deletedAt }` — cached covers use `kind: 'cover'`.
  - `interface Label { id; name; multiple: boolean; order: number; createdAt; updatedAt; deletedAt }`, `interface LabelValue { id; labelId; name; order; createdAt; updatedAt; deletedAt }`.
  - `db` Dexie instance `'bookshelf'` v1 stores: `books: 'id, isbn13, updatedAt, deletedAt, *tags, titleKey'`, `photos: 'id, bookId'`, `labels: 'id, order'`, `labelValues: 'id, labelId'`, `settings: 'key'`, `scanSessions` not needed.
  - books.ts: `newBook(partial?: Partial<Book>): Book`; `createBook(partial?): Promise<Book>`; `updateBook(id, patch: Partial<Book>): Promise<Book>` (recomputes `titleKey`/`authorKeys` via Task 6's `titleKey()`/`authorKey()`; Task 6 runs before Task 4); `softDeleteBook(id)`; `findByIsbn13(isbn13): Promise<Book[]>` (non-deleted); `listBooks(): Promise<Book[]>`; `renameTag(from, to)`, `deleteTag(tag)`, `allTags(): Promise<string[]>`; `normalizeTags(tags: string[]): string[]` (trim, drop empty, case-insensitive unique keeping first casing).
  - labels.ts: `seedLabelsIfEmpty(names: {seller: string; category: string}): Promise<void>`; `createLabel(name, multiple=false)`; `updateLabel(id, patch)`; `deleteLabel(id)` (soft-deletes values, strips from books); `createLabelValue(labelId, name)`; `renameLabelValue(id, name)`; `deleteLabelValue(id): Promise<number>` (returns affected book count, strips id from books); `countBooksWithValue(valueId): Promise<number>`.
  - settings.ts: `getSetting<T>(key, fallback: T)`, `setSetting(key, value)`. Keys: `defaultCurrency` ('IDR'), `lastBackupAt` (number|null), `scanMode` ('single'|'rapid'), `persistRequested` (boolean). Theme is handled by mode-watcher; locale by i18n.
  - live.svelte.ts: `live<T>(query: () => Promise<T>, initial: T): { readonly value: T }` wrapping Dexie `liveQuery` with `$effect` cleanup.

- [ ] **Step 1: Failing tests** (fake-indexeddb): create → updateBook bumps `updatedAt` and keeps `createdAt`; `findByIsbn13` excludes soft-deleted; `normalizeTags([' Signed','signed','',' to read '])` → `['Signed','to read']`; `renameTag('signed','autographed')` updates all books; `seedLabelsIfEmpty` twice creates exactly 2 labels; `deleteLabelValue` returns 2 when two books use it and both books' `labels[labelId]` no longer contain it; `createBook()` with no args succeeds (no required fields).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat: dexie data layer with labels, tags, settings`.

### Task 5: Metadata lookup + queue

**Files:** Create `src/lib/lookup/providers.ts`, `src/lib/lookup/merge.ts`, `src/lib/lookup/queue.ts`, `src/lib/lookup/cover.ts`, Tests `src/lib/lookup/*.test.ts`, fixtures `src/lib/lookup/fixtures/*.json`

**Interfaces:**
- Consumes: `Book`, `updateBook`, `db` (Task 4).
- Produces:
  - `type Meta = Partial<Pick<Book,'title'|'subtitle'|'authors'|'publisher'|'publishedDate'|'pageCount'|'language'|'description'|'categories'|'coverUrl'>>`
  - `fetchOpenLibrary(isbn13, fetchFn = fetch): Promise<Meta | null>` (URL `https://openlibrary.org/api/books?bibkeys=ISBN:{isbn}&jscmd=data&format=json`; cover prefers `https://covers.openlibrary.org/b/isbn/{isbn}-L.jpg?default=false`), `fetchGoogleBooks(isbn13, fetchFn = fetch): Promise<Meta | null>` (`https://www.googleapis.com/books/v1/volumes?q=isbn:{isbn}`). Return `null` = not found; throw `NetworkError` on fetch failure / non-OK.
  - `mergeMeta(a: Meta|null, b: Meta|null): Meta` — per field take the longer/non-empty value; `coverUrl` prefers Open Library.
  - `lookupIsbn(isbn13, fetchFn?): Promise<{ status: 'found'; meta: Meta } | { status: 'not_found' } | { status: 'network_error' }>` — both in parallel (`Promise.allSettled`); network_error only if both threw.
  - `applyMeta(book: Book, meta: Meta): Partial<Book>` — patch only for fields currently empty (`''`, `[]`, `null`).
  - `cacheCover(bookId, url): Promise<string|null>` — fetch as blob (CORS), store as Photo kind `'cover'`, return id; null on failure (no throw).
  - queue.ts: `enqueueLookup(bookId: string): void`, `retryPending(): Promise<void>` (enqueues all `lookupStatus==='pending'`), `startLookupQueue(): void` (calls `retryPending` and listens to `online`). Concurrency 2, retries with backoff 2s/8s/30s on network_error then leaves `pending`.

- [ ] **Step 1: Failing tests** with fixture responses and a fake `fetchFn`: OL-only hit → found with OL title; both 404/empty → `not_found`; both throw → `network_error`; `mergeMeta` picks longer description; **`fills only empty fields`**: book with `title:'My Title'`, meta title `'API Title'` and author → patch has authors but no title; queue processes 5 ids never exceeding 2 concurrent (instrumented fake).
- [ ] **Step 2:** FAIL. **Step 3:** Implement. **Step 4:** PASS.
- [ ] **Step 5:** Commit `feat: isbn metadata lookup with offline-retry queue`.

### Task 6: Text keys and duplicate detection  *(do before Task 4)*

**Files:** Create `src/lib/duplicates.ts`, Test `src/lib/duplicates.test.ts`

**Interfaces:**
- Produces:
  - `titleKey(title: string): string` — lowercase, strip diacritics (NFD), punctuation, leading articles (`the a an` and Indonesian none), collapse spaces.
  - `authorKey(name: string): string` — same normalization, tokens sorted (so "Tolkien, J.R.R." ≈ "J.R.R. Tolkien").
  - `similarity(a: string, b: string): number` — Sørensen–Dice on character bigrams, 0..1.
  - `findExactDuplicates(isbn13: string, books: Book[]): Book[]`.
  - `isPossibleDuplicate(a: Book, b: Book): boolean` — not same id, not dismissed either way, both titleKeys non-empty, `similarity ≥ 0.85` and shared authorKey (if either has no authors, require similarity === 1).
  - `findPossibleDuplicateGroups(books: Book[]): Book[][]` — connected groups (union-find), includes exact-ISBN pairs too.

- [ ] **Step 1: Failing tests:** `titleKey('The Hobbit!')==='hobbit'`; `authorKey('Tolkien, J.R.R.')===authorKey('J.R.R. Tolkien')`; "Laskar Pelangi" vs "Laskar pelangi." both by "Andrea Hirata" → true; "Bumi" vs "Bulan" same author → false; dismissed pair → false; groups: 3 books A~B, B~C → one group of 3.
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: duplicate detection`.

### Task 7: Images

**Files:** Create `src/lib/images.ts`, `src/lib/db/photos.ts`, Test `src/lib/images.test.ts`

**Interfaces:**
- Produces: `fitWithin(w, h, max): { width; height }` (never upscales); `resizeImage(file: Blob, max: number, quality = 0.8): Promise<Blob>` (createImageBitmap + OffscreenCanvas, fallback `<canvas>`; honors EXIF orientation via `imageOrientation: 'from-image'`); `addPhoto(bookId, file): Promise<Photo>` (1280 + 300 thumb, appends to `book.photoIds`); `removePhoto(bookId, photoId)`; `photoUrl(blob): string` with a revoke helper `useObjectUrl` for components.
- [ ] **Step 1:** Failing tests for `fitWithin(4000,3000,1280)` → `{1280,960}`, `fitWithin(800,600,1280)` → unchanged, and `addPhoto`/`removePhoto` updating `photoIds` (mock `resizeImage` via `vi.mock`).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: photo resize and storage`.

### Task 8: Library page

**Files:** Create `src/lib/library.ts`, Test `src/lib/library.test.ts`, Modify `src/routes/+page.svelte`, Create `src/lib/components/BookCard.svelte`, `src/lib/components/BookCover.svelte`, `src/lib/components/LibraryFilters.svelte`

**Interfaces:**
- Consumes: Tasks 3, 4, 7.
- Produces:
  - `interface LibraryQuery { text: string; sort: 'title'|'author'|'added'|'price'; dir: 'asc'|'desc'; labelValueIds: string[]; tags: string[]; incomplete: boolean }`
  - `filterBooks(books: Book[], q: LibraryQuery): Book[]` — text matches title/subtitle/authors/isbn13/isbn10/publisher (case/diacritic-insensitive); label filter = book has ALL selected value ids; tags = has ALL; `incomplete` = `price == null || lookupStatus in ('pending','not_found')`.
  - `sortBooks(books, sort, dir)`; `totalsByCurrency(books): Record<string, number>`.
  - `BookCover` props `{ book: Book; size: 'thumb'|'full' }`: cached cover blob → first photo thumb → `coverUrl` `<img>` → generated placeholder (title initials on a color from hash).
- [ ] **Step 1:** Failing tests for search by ISBN-10 input finding the book, diacritics (`"Pramoedya"` matches `"Pramoedyâ"`), incomplete filter, `totalsByCurrency` → `{ IDR: 250000, USD: 12.5 }`, sort by price with nulls last.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Build page: search, sort, grid/list toggle (persist in localStorage), filter sheet (labels, tags, incomplete), count + totals via `formatPrice`, FAB "Scan" → `/scan`, secondary "Add manually" → creates empty book with `lookupStatus:'manual'` and navigates to `/book/{id}/edit`. Empty state with call to action.
- [ ] **Step 6:** `pnpm check` clean; manually verify in `pnpm dev` with a few seeded books. Commit `feat: library view with search, filters, totals`.

### Task 9: Scanner

**Files:** Create `src/lib/scanner/camera.ts`, `src/lib/scanner/flow.ts`, Test `src/lib/scanner/flow.test.ts`, Create `src/routes/scan/+page.svelte`, `src/lib/components/ScanSessionSheet.svelte`, `src/lib/components/DuplicatePrompt.svelte`

**Interfaces:**
- Consumes: `parseIsbn`, `findByIsbn13`, `createBook`, `enqueueLookup`, `getSetting/setSetting('scanMode')`.
- Produces:
  - camera.ts: `class CameraUnavailableError extends Error`; `startScanner(video: HTMLVideoElement, onCode: (raw: string) => void): Promise<{ stop(): void; torch?(on: boolean): Promise<void> }>` — `getUserMedia({ video: { facingMode: 'environment' } })`, uses `globalThis.BarcodeDetector` if it supports `ean_13`, else dynamic `import('barcode-detector/ponyfill')`; formats `['ean_13','isbn_10'?]` → use `['ean_13','ean_8','upc_a']` filtered to ISBN by `parseIsbn`; detect loop via `requestAnimationFrame` throttled to ~8 fps. Rejects with `CameraUnavailableError` on permission denied / no device. Self-host the zxing WASM: configure `setZXingModuleOverrides({ locateFile: () => wasmUrl })` with `wasmUrl` imported via `?url` from `zxing-wasm/reader/zxing_reader.wasm`.
  - flow.ts: `createScanFlow(deps: { now(): number; findByIsbn13; createBook; enqueueLookup })` → `{ handle(raw: string, opts?: { allowDuplicate?: boolean }): Promise<ScanResult> }` where `type ScanResult = { kind: 'invalid' } | { kind: 'ignored' } | { kind: 'duplicate'; isbn13: string; existing: Book[] } | { kind: 'created'; book: Book }`. Same isbn13 within 3000 ms of last handled → `ignored`. Created books: `isbn13`, `isbn10`, `lookupStatus: 'pending'`, `currency` = default currency.
- [ ] **Step 1: Failing tests** (pure, injected deps): **`debounces same code`** (two handles at t=0 and t=1000 → second `ignored`, createBook called once; at t=4000 → handled again); **`rejects non-isbn`** (`'8992761111113'` → `invalid`, no create); duplicate returns existing; `allowDuplicate` creates; created → `enqueueLookup` called with id.
- [ ] **Step 2–4:** FAIL → implement → PASS.
- [ ] **Step 5:** Build `/scan`: video viewfinder with frame overlay, Single/Rapid toggle (persisted `scanMode`), torch button when supported, manual ISBN input always available below (and full-screen when `CameraUnavailableError`). Single: on created → `goto('/book/{id}')`; on duplicate → `DuplicatePrompt` dialog (View existing / Add another copy). Rapid: stay; `navigator.vibrate?.(60)` + toast; duplicate prompt as inline overlay (Skip / Add copy) without stopping camera; `ScanSessionSheet` lists books created this session with live title/cover (liveQuery on ids). Stop camera on page leave and when tab hidden.
- [ ] **Step 6:** Manual verify on `pnpm dev --host` with phone over HTTPS (`vite --https` via `@vitejs/plugin-basic-ssl` dev-only) or localhost desktop webcam; verify permission-denied path shows manual input. Commit `feat: isbn scanner with single and rapid modes`.

### Task 10: Book detail and edit

**Files:** Create `src/routes/book/[id]/+page.svelte`, `src/routes/book/[id]/edit/+page.svelte`, `src/lib/components/LabelPicker.svelte`, `src/lib/components/TagInput.svelte`, `src/lib/components/PriceInput.svelte`, `src/lib/components/PhotoGallery.svelte`, `src/lib/currencies.ts`

**Interfaces:**
- Consumes: Tasks 4, 5, 6, 7, 3.
- Produces: `CURRENCIES: string[]` (IDR first, then USD, EUR, GBP, SGD, MYR, JPY, AUD, CNY, then the rest of `Intl.supportedValuesOf('currency')`); `LabelPicker` props `{ label: Label; values: LabelValue[]; selected: string[]; onchange(ids: string[]): void }` — combobox (shadcn command+popover), single or multi per `label.multiple`, "Create "{text}"" option calls `createLabelValue`; `TagInput` `{ tags: string[]; suggestions: string[]; onchange }`; `PriceInput` `{ price: number|null; currency: string; onchange(p, c) }`.
- [ ] **Step 1:** Detail page: cover, title/subtitle/authors/publisher/date/pages/language, description (collapsible), lookup categories as muted chips, labels, tags, price (formatted), purchase date, note, photo gallery (tap to fullscreen), lookup status badge with "Retry lookup" when `not_found`/`pending`, possible-duplicate banner (using `isPossibleDuplicate` against all books) with "Not a duplicate" (adds to `duplicateDismissedWith` on both) and "View". Delete via alert-dialog → `softDeleteBook` → back to library.
- [ ] **Step 2:** Edit page: all fields optional; ISBN field (validated with `parseIsbn` on blur; an invalid ISBN shows an inline error and is not saved, while all other fields still save); authors as comma-separated input → array; save writes `updateBook` and returns to detail; new ISBN entered on a manual book triggers exact-duplicate check + `enqueueLookup`. Photos: add from camera (`<input type=file accept="image/*" capture="environment">`) or gallery (multiple), remove.
- [ ] **Step 3:** `pnpm check` clean; manual verify create-manual → edit → save → detail, label value creation inline, currency switch to USD shows `$`. Commit `feat: book detail and edit with labels, tags, photos`.

### Task 11: Backup export/import

**Files:** Create `src/lib/backup.ts`, Test `src/lib/backup.test.ts`

**Interfaces:**
- Consumes: `db` (Task 4).
- Produces:
  - `BACKUP_VERSION = 1`; zip layout: `data.json` = `{ app: 'bookshelf', version: 1, exportedAt, books, labels, labelValues, settings, photos: Omit<Photo,'blob'|'thumbBlob'>[] }`, blobs at `photos/{id}.jpg` and `photos/{id}.thumb.jpg`.
  - `exportBackup(write: (chunk: Uint8Array, final: boolean) => void | Promise<void>): Promise<void>` using fflate `Zip` + `ZipPassThrough` (no compression) for blobs, `ZipDeflate` for `data.json`.
  - `saveBackupToDevice(): Promise<void>` — `showSaveFilePicker` stream when available else collect chunks → `Blob` → download `bookshelf-backup-YYYY-MM-DD.zip`; sets `lastBackupAt`.
  - `importBackup(file: Blob, mode: 'replace'|'merge'): Promise<{ books: number; photos: number }>` — parse & validate fully (app === 'bookshelf', version ≤ BACKUP_VERSION, required arrays) BEFORE any write; then in one Dexie transaction: replace = clear all tables then bulkAdd; merge = per record keep newer `updatedAt`.
- [ ] **Step 1: Failing tests:** round-trip (2 books, 1 label, 1 value, 1 photo with blob bytes) export → import replace into emptied db → equal records and blob bytes; merge keeps newer `updatedAt` record; **`invalid zip leaves data intact`** (random bytes and a zip with `version: 99` both reject, existing book still present).
- [ ] **Step 2–4:** FAIL → implement → PASS. **Step 5:** Commit `feat: zip backup export and import`.

### Task 12: Labels, Duplicates and Settings pages

**Files:** Create `src/routes/labels/+page.svelte`, `src/routes/duplicates/+page.svelte`, `src/routes/settings/+page.svelte`, `src/lib/storage.ts`

**Interfaces:**
- Consumes: Tasks 3, 4, 6, 11.
- Produces: `storage.ts`: `requestPersist(): Promise<boolean>` (calls `navigator.storage.persist()` once, stores `persistRequested`); `storageInfo(): Promise<{ usage: number; quota: number; persisted: boolean }>`. Call `requestPersist()` from `createBook` call sites' first success (in the scan flow and add-manually handler).
- [ ] **Step 1:** `/labels`: list labels (reorder up/down, rename, toggle "allow multiple", delete with confirm), expand to manage values (add, rename, delete with confirm showing `countBooksWithValue`), "New label". Tags section: list `allTags` with counts, rename (merges if target exists), delete.
- [ ] **Step 2:** `/duplicates`: `findPossibleDuplicateGroups(listBooks())` rendered as groups of BookCards with "Not duplicates" (dismiss all pairs in group) and per-book open/delete.
- [ ] **Step 3:** `/settings`: language (en/id), theme (light/dark/system via mode-watcher `setMode`), default currency (`CURRENCIES` select), storage usage + persistence state, Export backup, Import backup (file input + mode choice, replace requires confirm), last backup date with a warning badge when never or > 30 days and books > 0, link to Labels, app version.
- [ ] **Step 4:** On first load (`+layout.svelte` onMount): `initLocale()`, `seedLabelsIfEmpty({ seller: t('labels.seedSeller'), category: t('labels.seedCategory') })`, `startLookupQueue()`.
- [ ] **Step 5:** `pnpm check` clean; manual verify export → clear site data → import restores books and photos; switch to Indonesian translates every screen (no raw keys visible). Commit `feat: labels, duplicates and settings pages`.

### Task 13: PWA

**Files:** Modify `vite.config.ts`, Create `static/icons/icon-192.png`, `icon-512.png`, `icon-maskable-512.png`, `static/favicon.svg`, `src/lib/components/UpdatePrompt.svelte`, Modify `src/app.html` (theme-color metas for light/dark)

**Interfaces:**
- Consumes: layout from Task 1.
- Produces: `SvelteKitPWA({ registerType: 'prompt', manifest: { name: 'Bookshelf', short_name: 'Bookshelf', display: 'standalone', start_url: '/', theme_color, background_color, icons }, workbox: { globPatterns: ['client/**/*.{js,css,ico,png,svg,webp,woff,woff2,wasm}'], navigateFallback: '/', maximumFileSizeToCacheInBytes: 5_000_000, runtimeCaching: [{ urlPattern: /^https:\/\/(covers\.openlibrary\.org|books\.google\.com|books\.googleusercontent\.com)\//, handler: 'CacheFirst', options: { cacheName: 'covers', expiration: { maxEntries: 1000 } } }] } })`; `UpdatePrompt` uses `virtual:pwa-register/svelte` `useRegisterSW` to show "Update available — Reload" toast.
- [ ] **Step 1:** `pnpm add -D @vite-pwa/sveltekit`, configure as above; generate icons (simple book glyph SVG → PNGs via `pnpm dlx @vite-pwa/assets-generator`).
- [ ] **Step 2:** `pnpm build && pnpm preview`; verify `build/sw.js` exists and its precache manifest lists the `.wasm` file (`grep -c wasm build/sw.js` ≥ 1).
- [ ] **Step 3:** In Chrome via preview: Application tab shows installable manifest; set Network offline, reload `/` and `/book/<id>` and `/scan` → all render; scan via manual ISBN offline → book saved as pending; go online → lookup fills it.
- [ ] **Step 4:** Commit `feat: pwa manifest, offline precache, update prompt`. Add `README.md` with dev/build commands and HTTPS hosting note.

---

**Task order:** 1 → 2 → 3 → 6 → 4 → 5 → 7 → 8 → 9 → 10 → 11 → 12 → 13.
