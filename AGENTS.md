# AGENTS.md

Guidance for AI coding agents working in this repo.

## What this is
A client-side image optimizer, published as a static site. All decoding and encoding happens in the browser (WebAssembly in Web Workers). **Image data must never leave the device:** no uploads, no analytics on image data, no CDN-loaded codecs.

## Commands
```sh
npm install
npm run dev                  # Vite dev server
npm test                     # Vitest unit tests (tests/unit)
npm run test:coverage        # the same, with coverage of core, lib, the worker and enhance (report in coverage/)
npm run test:e2e             # Playwright: Chromium, Firefox, WebKit against a production build with the vercel.json headers
npm run test:a11y            # Pa11y (axe + HTML_CodeSniffer, WCAG 2 AA) on a production build, in Playwright's Chromium
npx tsc -b                   # type-check
npm run lint                 # oxlint
npm run build                # tsc -b && vite build → dist/ (site: app, /embed, /examples/*)
npm run build:lib            # npm package → dist-lib/ (vite.lib.config.ts + tsconfig.lib.json)
node scripts/licenses.mjs    # licence allowlist and bundled licence texts (--write regenerates them)
node scripts/make-icons.mjs  # regenerates the favicon, app icons and docs/logo.jpeg from docs/logo-source.jpeg
swift scripts/make-metadata-fixtures.swift tests/assets/metadata   # macOS only: the images with metadata the tests read
node scripts/make-media.mjs  # regenerates docs/demo.gif and public/social-preview.png (needs ffmpeg, the fixtures and a running preview)
./scripts/make-fixtures.sh   # macOS only: extra manual-testing fixtures in tests/fixtures/ (gitignored)
```
Before finishing a change, run `npm test`, `npx tsc -b` and `npm run lint`; for UI, worker or integration changes also `npm run test:e2e` (first time: `npx playwright install`), and for UI changes `npm run test:a11y`.

## Layout
```
src/
  core/index.ts              framework-free public API: optimize, createOptimizer (optimize, srcset, reference), probe, resolveSettings, OptimizeError
  core/exportImage.ts        one file or all srcset widths, as the settings ask (store and enhance; not public)
  lib-entry.ts               npm entry "min-af" (core + enhance)
  element-entry.ts           npm entry "min-af/element" (registers <image-optimizer>)
  integrations/
    enhance.ts               enhance(input): optimise files in an existing <input type=file> before the page sees them
    element.tsx              <image-optimizer> web component (React App in a shadow root, emits `optimized`)
    embed-main.tsx           iframe page (/embed): postMessage results to ?origin=
  fileLaunch.ts              files opened with the installed app ("Open with MinAF"; site only)
  pwa.ts                     service worker registration, install prompt (site only)
  useSettingsView.ts         Simple or Advanced view; remembered on the site only
  useNotice.ts               a message with an id, so a repeated one is read again
  useFocusFallback.ts        where the focus goes when a control disappears
  useSavedPresets.ts         saved presets in localStorage (site only: off when `embedded`)
  useBatchExport.ts          ZIP, save to folder and share for the whole batch
  App.tsx, main.tsx          UI shell (App props: initialPreset, embedded, onUse)
  store.ts                   useOptimizer(): items, settings, per-file overrides, retry/cancel; built on core
  components/                DropZone, PresetBar, SettingsPanel, FileRow, BatchBar (progress and actions for all files), CompareModal, ThemeToggle, ChipRadios (chips as a radio group), ImageActions (Copy and Share), ReportMenu, Announcer (screen reader messages)
  workers/encoder.worker.ts  decode → crop → Lanczos3, and the codecs for lib/encode.ts
  workers/protocol.ts        worker message types, MIME/extension maps
  workers/heic.ts            lazy libheif decoder for browsers without native HEIC (LGPL, separate chunk)
  workers/avif.ts            lazy single-threaded libavif encoder (separate chunk)
  workers/service-worker.js  template for /sw.js; vite.pwa.ts fills in the version and file list (site only)
  lib/
    detectFormat.ts          magic-byte sniffing (JPEG/PNG/WebP/AVIF/HEIC/GIF; rejects animated GIF, WebP, PNG, AVIF)
    gif.ts                   steps through a GIF's blocks: frames, comments, XMP
    encode.ts                alpha scan → format → encode (fixed | smart | target) → never-bigger fallback; codecs are passed in
    errors.ts                OptimizeError and its codes
    presets.ts               preset definitions; Settings type
    settingsSchema.ts        accepted values and limits (shared with core and params.ts), strict validation of a preset's settings; add new Settings fields here
    simpleView.ts            Simple view's presets and quality words; when settings count as custom
    savedPresets.ts          saved preset names, merging and the JSON file format
    geometry.ts              inside/cover crop, minAspect/maxAspect clamp, crop position, never upscales
    params.ts                kebab-case settings for web component attributes, iframe URL params and settings links, both ways
    settingsLink.ts          links to settings (site only): the query string, and reading one
    report.ts                batch report: CSV and JSON
    share.ts                 copy an image as PNG, share sheet
    icc.ts                   colour profile (ICC matrix, or Display P3 by nclx) to sRGB, for libheif's pixels
    pixels.ts                transparency scan, colour count, chooseFormat
    ssim.ts, search.ts       SSIM on luma; binary searches for smart quality and target size
    strip.ts                 lossless JPEG/PNG/WebP metadata strip (used by the fallback)
    pipeline.ts              worker pool: concurrency + megapixel budget, cancellation, CDN-safe worker start
    metadata.ts              which kinds of metadata a file has (EXIF, XMP, IPTC, C2PA), for the "Removed" line and probe()
    dimensions.ts            header dimensions (JPEG/PNG/WebP, HEIC/AVIF ispe) for the memory budget
    folderOutput.ts          Save to folder (showDirectoryPicker, Chromium)
    precache.ts              which build files the service worker keeps offline
    install.ts               per-browser install steps
    srcset.ts                responsive widths, parseWidths, <img srcset>/<picture> HTML
    naming.ts                output names; reserveName keeps same-stem files distinct so ZIP names match the srcset HTML
    folderInput.ts, zip.ts, format.ts
tests/iccProfile.ts          builds ICC profiles for both kinds of test
tests/unit/                  Vitest tests for lib/ and core
tests/e2e/                   Playwright tests; global-setup.ts generates synthetic fixtures into tests/e2e/.fixtures
examples/                    integration demos (built into the site)
scripts/                     fixture generation, check-libheif.mjs (build ships upstream libheif), licenses.mjs
.github/workflows/           ci.yml; release.yml (a version tag on main publishes to npm with provenance and creates the GitHub Release)
vercel.json                  static deploy + strict CSP (connect-src 'self'); /embed may be framed
```

## Rules and decisions
- **Name:** displayed as MinAF; the package and repo are `min-af`, renamed from `af-image-optimizer` in 0.6.0. These keep the old name on purpose, because changing them breaks integrations or loses users' data: the site URL (`af-image-optimizer.vercel.app`), the `af-image-optimizer:files` message, the `<image-optimizer>` tag, the `af-image-optimizer:` storage keys, the `af-image-optimizer-` cache prefix, and `app` in exported preset files.
- **Detect formats by magic bytes**, never by extension or MIME type. Keep `.jfif` and the other JPEG extensions in the `ACCEPT` list.
- **EXIF orientation:** `createImageBitmap(..., { imageOrientation: 'from-image' })`. Re-encoding from pixels strips all metadata.
- **Aspect limits** (`minAspect`/`maxAspect`, width/height) crop only out-of-range images, after EXIF rotation, in the same pass. Embedder-pinned settings (attributes/URL params) are reapplied on every preset switch (`useOptimizer(preset, fixed)`).
- **Never upscale.** For fixed-ratio presets with a small source, crop at the largest size the source allows and add a note.
- **Canvas limit:** keep every canvas at or under 16,777,216 px (the iOS Safari cap); larger crops are shrunk by the browser first, then Lanczos3.
- **Transparency** comes from scanning pixels, not from the file having an alpha channel. With alpha: ≤256 colours → oxipng PNG (lossless palette), otherwise WebP with alpha.
- **GIF:** still ones only. `probe()` reads on in parts until a second frame is found (`GifFrames`), never the whole file at once, because a batch is probed all together. It's lossless, so in target mode a transparent one stays a PNG if that fits the target, even when slightly larger than the GIF.
- **Never bigger:** return the original (metadata stripped, `lib/strip.ts`: JPEG, PNG, WebP) only when its dimensions and format already match the output. Never strip a JPEG, PNG or WebP whose EXIF orientation is not 1. Strippers are allowlists: keep only image data and colour information, cut everything after the end of the image, and return null for a file they can't follow. AVIF has no stripper, so an AVIF original is never returned (it would keep its EXIF/GPS). In target mode: a file already under the target, with matching dimensions and format, is returned stripped; otherwise the cap is `min(target, original size)`, widened to the target before any downscaling when the original can't be beaten. Never downscale a file that's already under the target just to beat its own size.
- **PNG in target mode:** lossless, so there's nothing to search. Under Auto it's kept if it fits, otherwise WebP. An explicit `format: 'png'` that doesn't fit the target is an error, never a silent overshoot.
- **WebP:** searches use method 4; the final encode uses method 6.
- **AVIF:** opt-in format only (not used by Auto). Searches use speed 8, the final encode speed 6; quality ranges per format in `QUALITY_RANGE` (`lib/search.ts`). Import the single-threaded codec directly (`src/workers/avif.ts`), not `@jsquash/avif/encode`, which would bundle the unused multithreaded WASM. Keep it behind a dynamic `import()`: the npm build inlines its ~3.5 MB WASM. When bumping `@jsquash/avif`, update the libavif/libaom versions in THIRD_PARTY_NOTICES.md.
- **Embedding:** never promise "not uploaded" once `onUse` hands the files to a host (`privacyNote` in `App.tsx`). A web component takes only pastes aimed at it, because the page isn't ours.
- **Copy and Share** are site only (`embedded`), like saved presets: an embed hands its files to the host. Both must be called straight from the click, with nothing awaited first, or Safari refuses. Images are copied as PNG because browsers accept nothing else.
- **Removed metadata:** `lib/metadata.ts` reports a kind only if it's really there and not empty (phones write a GPS block with location off), and never keeps or shows its value. Missing one is acceptable, claiming one isn't. Only `probe()` looks for it, so `optimize()` and `enhance()` don't wait for it. The app probes every file first, which costs a few small reads. Every output is clean by construction: re-encoded from pixels, or stripped by an allowlist. If an option ever keeps some metadata (#27), the "Removed" line must leave it out.
- **Compare view:** `CompareModal` is the dialog, which stays when moving to another file; `ComparedFile` is keyed by the file and starts afresh. Keep state that should survive moving in the first. A quality still waiting to be applied is applied on leaving (`applyWaitingRef`). Page Up and Page Down only move between files where they don't already move a slider or scroll the image. The original is decoded only once a file has stayed for a moment, because stopping a decode stops its worker. Each image is clipped to its own side, or it would show through the other's transparent parts.
- **Report:** text in the CSV that starts like a formula gets a `'` in front (`lib/report.ts`), because file names can come from anyone.
- **`enhance()`:** a new selection cancels the running batch and a batch never writes over a selection it didn't start from. Host callbacks can't break the input or block the form.
- **Worker pool:** a replacement worker starts only when a job needs one, never on failure (an unloadable worker would respawn forever). A WASM trap or out-of-memory error marks the failure `fatal`, so the pool drops that worker: its cached WASM modules can't be trusted.
- **Responsive export:** a `resize` job decodes once and returns the pixels of every width; each width and its JPEG fallback is then an `encode` job given those pixels (`source`), charged only its own megapixels. Resizing costs more than decoding for JPEGs, so don't merge the encodes into one job: that loses the parallelism and is slower. In target mode the full size is encoded first, because it may shrink or change format. Returned pixels count towards the megapixel budget until `Pool.release()`, and their encodes go ahead of jobs that would decode another image. Without both, a batch decodes every image first and piles up gigabytes of pixels.
- **Error codes:** `ErrorCode` is public API. Every failure from the worker or pool carries its `code` (`Failure` in `workers/protocol.ts`), and our own errors are thrown as `OptimizeError`. Only `workerFailure` reads message text, for browser and WASM errors.
- **Megapixel cap:** `probe()` only sees dimensions inside its header window, so the worker enforces `MAX_SOURCE_MP` again after decoding.
- **Single-threaded WASM only** (no COOP/COEP headers needed). Parallelism comes from the worker pool.
- **Settings views:** Simple and Advanced are views of the same `Settings`. Switching only hides or shows controls: it never changes settings or re-encodes. `mode` already means the quality mode, so the code says `view`. The site defaults to Simple and remembers the choice; embeds default to Advanced (`view` attribute or URL parameter) and don't touch storage. Settings Simple can't show are reported as "Custom settings", never reset (`hasCustomSettings`). The smart quality level is a choice on top of a built-in preset: it keeps the preset selected and carries across presets in both views. Advanced is hidden, not unmounted. `view` isn't an observed attribute, because a remount drops the user's images. e2e tests start in Advanced (`startInAdvanced` in `tests/e2e/helpers.ts`); `simple.spec.ts` turns that off.
- **Saved presets are site only.** `useSavedPresets(!embedded)` reads and writes nothing in embeds: a web component's `localStorage` is the host page's, and iframe storage may be partitioned. `resolveSettings` and `getPreset` know built-in presets only. Ids are `saved:<name>`, so they can't collide with built-ins. `srcset` and `srcsetFallback` aren't stored. Imports are all or nothing. Stored data is never lost on write: entries this version can't read are written back untouched, and data from a newer file version blocks changes (an old tab can outlive a deploy). When changing `Settings`:
  - **New required setting:** avoid if an optional one will do. Fill in a default when reading, before validation, so old presets stay valid. Without one, they become unreadable (kept, but hidden).
  - **Breaking change** (a field renamed, or its meaning changed): bump `VERSION` in `lib/savedPresets.ts` and add a `migrate(file)` step that converts the previous version. Run it in both `parseStoredPresets` and `parsePresetFile`, so stored presets and imported files both upgrade. Migrations chain (v1 → v2 → v3). Older copies of the app can't read the result: they block changes to stored presets and refuse imports.
- **Settings links are site only**, and only where a tab starts: not pinned like an embed's, and never written to storage. They're built on a built-in preset, so a saved one is written out: only the settings in use, so a link doesn't mention a target size with a fixed quality. A new `Settings` field needs a parameter in `lib/params.ts`, or links lose it (a unit test checks). Never show a link's values on the page, only parameter names: anyone can write a link.
- **Service worker:** site only, registered from `main.tsx`, never by embeds or the npm package. It handles same-origin GETs of `/` and app files only; `/embed` and `/examples` go to the network, because cached HTML would keep the wrong CSP. `/` is network first with a 3 s fallback, hashed files are cache first. No `skipWaiting`: a new version waits for old pages to close, since they may still need their files. Installs are all-or-nothing, so a failed download keeps the working version. AVIF and libheif are skipped with Save-Data, then cached on first use and carried across updates. The version hashes the output, `vercel.json` and the template, so a headers-only change still replaces the cached `/`. A failed codec download is `fatal`, because jSquash keeps the failed load in that worker. The file list is generated from the build output on disk, so new chunks are included automatically.
- **Open with:** `file_handlers` in the manifest lists exactly what `ACCEPT` does (a unit test checks; update both for a new input format). `launch_handler` is `focus-existing`, because navigating would drop the images already in the window. That also means one window: launching the app again focuses it.
- **Never add a `share_target`.** It sends shared images as a POST to our own URL, and only the service worker keeps that from reaching the server. With site data cleared, or an old version still active after an update, the images would be uploaded. A page can't check first: none of its code runs before the POST.
- **Worker starts are sequential** (`Pool.pump`): in WebKit, workers started together skipped the service worker and failed offline. Tested in Playwright's WebKit; the cause is inferred.
- **`persist()`** is called only in installed apps, because Firefox shows a permission prompt for it.
- **Colour in e2e:** Playwright turns Firefox's colour management off; `playwright.config.ts` sets it back to Firefox's default.
- **Offline e2e:** drop the connection on the server (`network.up` in `tests/e2e/pwa.spec.ts`). `context.setOffline()` doesn't reach service worker fetches in Firefox. Other specs block service workers (`playwright.config.ts`).
- **Licensing:** the project is MIT. Do not ship GPL code; libimagequant was rejected for this reason. The one LGPL exception in what we ship is libheif (HEIC): it must stay an unmodified, separate file: emitted by `vite.libheif.ts` and loaded with a dynamic `import()` by URL (`src/workers/heic.ts`), never imported directly, because bundling re-minifies it and `?url` inlines it in library mode (`scripts/check-libheif.mjs` compares the build to upstream, in CI and before publishing), listed in THIRD_PARTY_NOTICES.md with its licence in `licenses/`. Update both when bumping libheif-js.
- **Test-only licences:** Pa11y (LGPL-3.0), its axe-core (MPL-2.0) and node.extend (MIT or GPL-2.0, used under MIT) are dev tools and never ship. They're named exceptions in `scripts/licenses.mjs`; a new one needs the same.
- **Accessibility:** use `ChipRadios` for a group of chips, with `manual` if choosing one replaces settings or re-encodes. When a control removes itself (or its row), move the focus first, to a container with `tabIndex={-1}` and not to a button, which a second Enter would press; if it can also go away by itself, use `useFocusFallback`. Two buttons swapped in one place need different keys, or React turns one into the other with the focus still on it. A button that's busy is `aria-disabled`, because `disabled` drops the focus. Progress and notices are read by `Announcer`, so don't add live regions for them. A live region must be rendered before it has text. Text needs 4.5:1 on `bg`, `surface` and `sunken`; text fields use `border-control` (3:1). Add new UI states to `STATES` in `scripts/a11y.mjs`, and keyboard behaviour to `tests/e2e/a11y.spec.ts`.
- **Actions** are pinned to commit SHAs (Dependabot updates them). Keep the npm package's bundled licence texts current with `node scripts/licenses.mjs --write`.
- **HEIC:** try `createImageBitmap` first (Safari decodes natively), then fall back to libheif. libheif reads the colour profile but doesn't apply it, so `heic.ts` converts its pixels to sRGB (`lib/icc.ts`); other formats are converted by the browser. Profiles `icc.ts` can't read, lookup-table profiles and HDR (PQ/HLG) are left as they are. A failure to read the profile never fails the image, except a WASM crash, which must reach the pool. Target mode doesn't cap HEIC output at the original size, because JPEG/WebP can't match HEVC.
- jSquash packages must stay in `optimizeDeps.exclude` in `vite.config.ts`, because they load `.wasm` via `import.meta.url`.
- `store.ts` keeps one AbortController per item; results from superseded runs are dropped.
- The worker URL comes from `?worker&url`; `startWorker()` wraps cross-origin URLs (CDN) in a same-origin blob shim. The library build uses `base: './'` so the URL is `import.meta.url`-relative and the WASM is inlined.
- Keep the CSP in `vercel.json` working: no inline scripts in HTML (use `type="module"`, which Vite bundles), no third-party origins.
- All runtime code is bundled into the package, so dependencies live in devDependencies.
- `sideEffects` in package.json must list `src/element-entry.ts`; otherwise the site build tree-shakes `import '/src/element-entry.ts'` away and the web component example breaks (the e2e suite catches this).
- e2e tests fail on any page error, CSP violation, cross-origin request or non-GET request (`guard` fixture in tests/e2e/helpers.ts).

## Style
- TypeScript strict-ish (`erasableSyntaxOnly`: no parameter properties or enums). React function components and hooks.
- Tailwind v4 with colour tokens on `:root` in `src/index.css` (light/dark via `prefers-color-scheme`). Use the token classes (`bg-surface`, `text-muted`, `border-line`, …) and the `.btn`, `.chip`, `.input` component classes.
- `lib/` has no React. Keep it pure and unit-tested, except the modules that wrap a browser API: `pipeline.ts`, `folderInput.ts`, `folderOutput.ts`, `share.ts` and `zip.ts` (`download`). Other browser-only code belongs in the worker, hooks or components.

## Roadmap
Done: milestones 1–5, plus the integrations (npm library, web component, input enhancer, iframe embed) and the Vercel config.
Skipped for now: SEO landing pages. Published to npm (as `af-image-optimizer` up to 0.5.1, `min-af` from 0.6.0). HEIC input done. AVIF output done. Srcset/`<picture>` export done (`srcset`/`srcsetFallback` settings, so it flows to attributes/URL params; kept across preset switches). PWA, saved presets (site only), Simple/Advanced views and single-decode srcset done. Next: crop/focal point. LQIP export was dropped (#24).

### Ideas (not scheduled)
- Optional copyright metadata: keep EXIF Artist/Copyright only, never GPS (allowlist in `lib/strip.ts` and after re-encode).
- Encoder options: progressive JPEG, chroma subsampling (4:4:4 for text/graphics), lossless WebP; Auto detects screenshot-like images and picks lossless WebP.
- Rename patterns (`{name}-{w}x{h}`, `{date}-{n}`) in `lib/naming.ts`.
- CLI / Node entry (`npx min-af ./imgs`) on the same jSquash codecs.
- Framework wrappers: React component/hook, Vue wrapper around the web component.
- Basic edits in the worker: rotate, flip, watermark.
