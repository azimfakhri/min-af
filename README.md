<p align="center">
  <img src="docs/logo.jpeg" alt="MinAF logo" width="320">
</p>

# MinAF

**Compress images 90%+ in the browser. Nothing is uploaded. Drop it into any app.**

[![Live demo](https://img.shields.io/badge/demo-af--image--optimizer.vercel.app-2f6fed)](https://af-image-optimizer.vercel.app)
[![npm](https://img.shields.io/npm/v/min-af?color=cb3837)](https://www.npmjs.com/package/min-af)
[![CI](https://github.com/azimfakhri/min-af/actions/workflows/ci.yml/badge.svg)](https://github.com/azimfakhri/min-af/actions/workflows/ci.yml)
[![Zero dependencies](https://img.shields.io/badge/dependencies-0-brightgreen)](package.json)
[![License: MIT](https://img.shields.io/badge/license-MIT-green)](LICENSE)

<p align="center">
  <a href="https://af-image-optimizer.vercel.app"><img src="docs/demo.gif" alt="Dropping photos into MinAF: a 4.2 MB camera JPEG becomes a 118 KB WebP, then a before/after slider shows no visible difference" width="800"></a>
</p>

**[Try it →](https://af-image-optimizer.vercel.app)** · Examples: [web component](https://af-image-optimizer.vercel.app/examples/web-component) · [input enhancer](https://af-image-optimizer.vercel.app/examples/enhance) · [iframe embed](https://af-image-optimizer.vercel.app/examples/iframe)

Drop in photos (JPG/JPEG/JFIF, PNG, WebP, AVIF, HEIC), whole folders, or paste from the clipboard. You get files that are typically **85–98% smaller with no visible quality loss**: a 4.2 MB 24-megapixel camera JPEG becomes a 118 KB WebP at SSIM 0.98.

## Why another image compressor?

| | **MinAF** | Upload-based tools (TinyPNG, iLoveIMG…) | Squoosh |
|---|---|---|---|
| Your images stay on your device | ✅ | ❌ uploaded to a server | ✅ |
| Batch + whole folders | ✅ | Batch, with free-tier limits | ❌ one at a time |
| Picks quality per image (SSIM) | ✅ | ❌ | ❌ manual slider |
| "Make it under 100 KB" | ✅ | ❌ | ❌ |
| Presets for WhatsApp, Instagram, Shopify, WordPress… | ✅ | ❌ | ❌ |
| iPhone HEIC photos | ✅ in every browser | Some | ❌ |
| Embed in your own app | ✅ npm, web component, input enhancer, iframe | Paid API | ❌ |
| Price | Free, MIT | Freemium | Free |

## Use it in your app

| Integration | Best for | Effort |
|---|---|---|
| [npm library (headless)](#1-npm-library-headless) | Your own UI or upload flow | `optimize(file)` |
| [Web component](#2-web-component) | A ready-made UI in any framework or plain HTML | `<image-optimizer>` |
| [Upload-input enhancer](#3-upload-input-enhancer) | Shrinking images in an existing form before it submits | One line |
| [Iframe embed](#4-iframe-embed) | No-code sites (WordPress, Webflow, Wix) | Paste a snippet |

---

## How it works

All the work happens on the **user's device**, inside their browser:

1. **Decode** with the browser's built-in decoder (libheif for HEIC where the browser can't). EXIF orientation is applied. Wide-gamut photos (Display P3, Adobe RGB) are converted to sRGB using their colour profile. The exception is HEIC decoded by libheif: HDR (PQ/HLG) and lookup-table profiles aren't converted there, so those colours can be off.
2. **Resize** to the preset size with Lanczos3 (WebAssembly). Images are never upscaled; fixed-ratio presets are cropped, keeping the centre unless you choose another side.
3. **Encode** with MozJPEG, libwebp (method 6), libavif (AVIF, opt-in) or oxipng, all compiled to WebAssembly and running in a pool of Web Workers so the page stays responsive.
4. **Smart quality:** binary-search the lowest quality whose SSIM against the resized original is ≥ 0.98, typically in 4–6 trial encodes. Or use **target size** ("under 100 KB"), or a fixed quality.
5. **Never bigger:** if re-encoding doesn't help, the original is kept with its metadata removed (when its size and format already match; JPEG, PNG and WebP, not AVIF). Only image data and colour information stay: EXIF, XMP, C2PA, embedded previews and anything after the end of the image are dropped.

The server's only job is to serve static files: about 2.4 MB compressed (7 MB unpacked), most of it AVIF and the HEIC decoder. A service worker downloads them in the background on the first visit, and the page shows "Works offline" when it's done. With the browser's Save-Data setting on, AVIF and HEIC are skipped and fetched on first use. Hosting costs stay the same no matter how many images people process.

| Resource | Used for |
|---|---|
| User's CPU / memory | All decoding, resizing, encoding (up to 4 workers; fewer and a smaller memory budget on phones) |
| Hosting (e.g. Vercel) | Static HTML/JS/WASM files only. No functions, no storage, no image bandwidth |

## Install it as an app
Works without internet after one visit, and opens from your Home Screen or desktop like any other app. Click **Install app** on [the site](https://af-image-optimizer.vercel.app), or:

| Device | Steps |
|---|---|
| iPhone or iPad | Tap Share (the square with an arrow), then **Add to Home Screen**, then **Add** |
| Android | Tap the menu (three dots), then **Install app** or **Add to Home screen** |
| Chrome or Edge on a computer | Open the menu (three dots), then **Install MinAF**. It may be under **Save and share** or **Apps** |
| Safari on a Mac | **File**, then **Add to Dock** |
| Firefox on a computer | Can't install apps, but the page still works offline. Bookmark it |

Installed with Chrome or Edge on a computer, it can also open images from your files: right-click one or more, then **Open with** and **MinAF**. If the app is already open, they join its list, and opening the app again shows the same window. The browser may ask whether MinAF can open these files. They go straight to the app: nothing is uploaded.

Updates arrive by themselves the next time you open it online. Browsers can clear stored files when the device runs short of space, and Safari may also clear them if the site goes unused, which installing makes less likely. If that happens, it downloads again next time you're online.

The embed, web component and npm package don't use any of this.

## Features
- **Simple and Advanced views:** Simple asks what the images are for and offers smaller file, balanced or best quality. Advanced has every control. The site starts in Simple and remembers your choice. Switching view never changes your settings.
- **Copy and share:** copy an image to paste it elsewhere (as PNG, the only type browsers can copy), or send the optimised files to other apps with your device's share sheet. Share appears where the browser supports it: most phones, Safari, and Chrome on many computers. On the site only, not in embeds.
- **See what was removed:** each finished file lists the private details that were in the original and aren't in the new one, such as the location, camera details, dates or an embedded thumbnail.
- **Report:** in Advanced, download a list of every file with its sizes, savings, format and quality, as CSV or JSON. It's made on your device and contains no image data.
- Destination presets: web hero, content, thumbnail, WhatsApp/Facebook preview (1200×630), Instagram, WordPress, Shopify, email, form upload (≤100 KB), custom.
- Before/after compare slider (fit / 100% / 200%) with live quality adjustment per file. Move to the next or previous file without closing it, and put a checkerboard, white or dark backdrop behind transparent images.
- Batch processing, folder in/out (the ZIP keeps the folder structure; Chromium can save straight to a folder), paste from clipboard.
- Format detection from file bytes, so `.jfif` and renamed files are handled. Still GIFs are accepted too. Animated images (GIF, WebP, PNG, AVIF) are rejected with a message.
- **HEIC/HEIF (iPhone photos)** in every browser: Safari decodes them natively; Chrome and Firefox use a libheif WebAssembly decoder (about 700 KB gzipped). The site downloads it in the background for offline use; integrations load it only when someone adds a HEIC file.
- Transparency detection by scanning pixels: few colours → lossless palette PNG, otherwise WebP with alpha.
- **Saved presets:** save your settings as a named preset, and move them to another browser with JSON export and import. They stay in your browser's storage on [the site](https://af-image-optimizer.vercel.app). Site only: not in the web component, iframe embed or npm package ([why](#saved-presets-are-site-only)).
- **Links to settings:** in Advanced, **Copy link to settings** gives you a link that opens the site with the same settings, for a team or a client. It holds settings only, never images, and opening one doesn't change saved presets. See [Links to settings](#links-to-settings).
- **Responsive sizes:** also export 600/1200/1800/2400 px variants (below the preset size, same crop) plus a ready `<img srcset>`, or a `<picture>` with a JPEG fallback, to copy.

---

### Saved presets are site only
Saved presets exist on the public site and your own deployment of it, and not in any integration:

- **Web component:** its `localStorage` belongs to the host page, so it would be writing to someone else's site.
- **Iframe embed:** browsers may partition or block its storage, so presets could vanish.
- **npm library:** there's no UI, and `preset` accepts the built-in ids only.

In an integration, set the same options yourself: pass them to `optimize()`, or use attributes or URL parameters. These stay fixed when the user switches preset.

### Links to settings
A link to the site can carry a `preset` and any of the [iframe embed's](#4-iframe-embed) settings parameters, so you can also write one yourself:

```
https://af-image-optimizer.vercel.app/?preset=form&target-kb=150
```

They're only where that tab starts: people can change everything, and parameters that can't be used are named in a message. Saved presets can't be linked to by name, because they're only in your browser. Their settings are written into the link instead. If a parameter is there twice, the last one counts, so you can add to the end of a copied link. As with any web address, the host sees the settings in the link, but never an image.

## 1. npm library (headless)

```sh
npm install min-af
```

Formerly `af-image-optimizer` (up to 0.5.1). To switch, install `min-af` and change the import paths; nothing was renamed in the API, the `<image-optimizer>` tag or the iframe messages.

**Zero dependencies.** The codecs (MozJPEG, libwebp, libavif, oxipng, Lanczos3 resize, libheif) and their WebAssembly are bundled into the package, so nothing else gets installed. No peer dependency on React either: the web component bundles its own copy. The HEIC decoder is a separate file that's only fetched when needed (see [License](#license)).

```ts
import { optimize } from 'min-af';

const result = await optimize(file, { preset: 'og' });
result.file;     // File, e.g. "photo.jpg" (1200×630 JPEG)
result.width;    // 1200
result.quality;  // 76 (chosen by smart quality)
result.ssim;     // 0.981
```

**Options:** start from a `preset` and override any field:

```ts
await optimize(file, { preset: 'content' });                     // ≤1600 px WebP, smart quality
await optimize(file, { preset: 'form', targetKB: 200 });         // JPEG under 200 KB
await optimize(file, { maxWidth: 800, format: 'webp', mode: 'fixed', quality: 75 });
await optimize(file, { maxWidth: 1080, maxHeight: 1080, fit: 'cover' });   // square crop
await optimize(file, { maxWidth: 1600, minAspect: '4:3' });     // crop only portraits/squares to 4:3; wide photos untouched
await optimize(file, { maxAspect: '16:9', cropPosition: 'left' }); // trim panoramas, keep the left side
```

| Field | Values |
|---|---|
| `preset` | `hero` `content` `thumb` `og` `instagram` `wordpress` `shopify` `email` `form` `custom` |
| `maxWidth`, `maxHeight` | pixels (never upscales) |
| `fit` | `inside` (default) or `cover` (crop to the exact `maxWidth`×`maxHeight` ratio) |
| `minAspect` | crop images **taller** than this width/height ratio, e.g. `4/3` or `'4:3'`. Unset = never |
| `maxAspect` | crop images **wider** than this ratio, e.g. `'16:9'`. Unset = never |
| `cropPosition` | part kept when cropping: `center` (default) `top` `bottom` `left` `right` |
| `format` | `auto` `jpeg` `webp` `png` `avif` (smallest files, but encoding takes several times longer) |
| `mode` | `smart` (SSIM search), `fixed`, `target` |
| `quality` | 30–100 (fixed mode); AVIF 10–100, its scale runs lower: 50–60 is typical |
| `ssimTarget` | e.g. `0.97`, `0.98`, `0.99` (smart mode) |
| `targetKB` | size cap (target mode). A file already under it, with the right size and format, is kept with its metadata removed. Under Auto, a transparent image too large as PNG becomes WebP; `format: 'png'` that can't fit is an error |
| `suffix` | appended to the output name, e.g. `-1600w` |
| `srcset` | widths for `optimizer.srcset()`, default `[600, 1200, 1800, 2400]`, at most 12; in `enhance()`, turns on responsive export |
| `srcsetFallback` | `true`: also export every width as JPEG for a `<picture>` fallback (skipped when the output is already JPEG or needs transparency) |

An unknown preset or value, or a number out of range, is a `TypeError`.

Aspect limits are applied after EXIF rotation, so a phone photo stored sideways is judged by how it displays. The result's `notes` say when a crop happened (`Cropped to 4:3.`).

**Before optimizing:** `probe(file)` reads the start of the file, plus the metadata of a WebP, HEIC or AVIF, without decoding the image. It returns `format`, `width`/`height` as stored, and `displayWidth`/`displayHeight` after EXIF rotation (plus `orientation` for JPEG), so you can tell portrait from landscape up front. `metadata` lists the kinds of metadata found (`location`, `camera`, `date`, `author`, `thumbnail`, `text`, `iptc`, `xmp`, `credentials`), never their values; none of them are in the optimised file. It's left out when there are none, but isn't a guarantee: in a JPEG, PNG or GIF, only the first 512 KB is searched, and in a JPEG or PNG only up to the image data.

**Batches, cancellation and errors:**

```ts
import { createOptimizer, OptimizeError } from 'min-af';

const optimizer = createOptimizer({ concurrency: 4, budgetMP: 150 });
const ctl = new AbortController();

const results = await optimizer.optimizeAll(files, { preset: 'hero' }, (i, r) => {
  console.log(i, r instanceof OptimizeError ? r.code : r.file.size);
}, { signal: ctl.signal });

// ctl.abort() cancels. Error codes: unsupported | too-large | decode | memory | cancelled | failed
optimizer.dispose();
```

**Responsive images (srcset):**

```ts
const r = await optimizer.srcset(file, { preset: 'content', format: 'avif', srcset: [600, 1200], srcsetFallback: true });
r.variants; // OptimizeResult[]: photo-600w.avif, photo-1200w.avif, photo-1600w.avif (the last is the full-size output)
r.fallback; // the same widths as JPEG
r.html({ sizes: '(min-width: 800px) 50vw, 100vw', alt: 'A cat', base: '/img/' }); // <picture>…</picture>
```

Widths at or above the full-size output (or within 10% of it) are skipped; images are never upscaled. Every width keeps the same crop and format as the full-size output. The image is decoded once and resized once per width, then the widths are encoded in parallel.

**Bundler notes**
- The encoder worker is loaded with `new URL(..., import.meta.url)`, which Vite and webpack 5 handle out of the box (other bundlers need equivalent asset support). In SSR frameworks, call it only on the client.
- **Vite:** exclude the package from dependency pre-bundling, or the worker URL breaks in dev:
  ```ts
  // vite.config.ts
  export default { optimizeDeps: { exclude: ['min-af'] } };
  ```
- The worker can be self-hosted with `createOptimizer({ workerUrl: '/static/encoder.worker.js' })`. Copy it again whenever you update the package: the two must be the same version.
- Browser only (needs Web Workers, `OffscreenCanvas`, WebAssembly): Chrome/Edge/Firefox current, Safari 16.4+.

## 2. Web component

The full UI as `<image-optimizer>`. It works in React, Vue, Svelte, Angular or plain HTML, and its styles are isolated in a shadow DOM.

**With a bundler:**
```ts
import 'min-af/element';
```

**Without a build step (CDN):**
```html
<script type="module" src="https://cdn.jsdelivr.net/npm/min-af@0.8.0/dist-lib/element.js" integrity="sha384-XM2PdEXh8fTdkljTQH5Nnh0x4IKEUdkCX2vFxcdif5Fmld2iXFufSr9chyqanwKZ" crossorigin="anonymous"></script>
```

Always pin a version: an unpinned URL runs whatever is published next, on your site, with your users' images. `integrity` only covers this entry file, not the chunks and worker it loads. For full control, self-host the package.

```html
<image-optimizer preset="og" theme="light"></image-optimizer>

<script type="module">
  document.querySelector('image-optimizer').addEventListener('optimized', (e) => {
    // Fired when the user clicks "Use N images"
    for (const file of e.detail.files) upload(file);
    // e.detail.results: [{ original, file, path, width, height, format, quality, variants?, html? }]
  });
</script>
```

| Attribute | Values |
|---|---|
| `preset` | any preset id (initial selection) |
| `theme` | `light`, `dark`, or omit to follow the OS |
| `view` | `simple` or `advanced` (default): the starting settings view. Users can switch. Changing it later has no effect. |
| `max-width`, `max-height`, `fit`, `format`, `mode`, `quality`, `ssim-target`, `target-kb`, `min-aspect`, `max-aspect`, `crop-position`, `suffix` | same as the library options (kebab-case). `none` as a width or height means no limit. Stay fixed when the user switches preset. Invalid values are ignored with a console warning |
| `opaque-format` | `webp` or `jpeg`: what `format="auto"` uses for images without transparency. Stays fixed too |
| `srcset-widths`, `srcset-fallback` | responsive export, e.g. `srcset-widths="600,1200" srcset-fallback="true"`. `detail.files` then holds every variant; each result gets `variants` (File[]) and `html` |
| `srcset-sizes` | initial `sizes` for `html` (default `100vw`); the user can change it in the panel. `html` uses bare file names, matching `files` |

```html
<!-- Up to 1600 px wide; portraits and squares cropped to 4:3 keeping the top -->
<image-optimizer preset="content" max-width="1600" min-aspect="4:3" crop-position="top"></image-optimizer>
```

React example:
```tsx
import 'min-af/element';
import { useEffect, useRef } from 'react';

export function Optimizer({ onFiles }: { onFiles: (f: File[]) => void }) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current!;
    const h = (e: Event) => onFiles((e as CustomEvent).detail.files);
    el.addEventListener('optimized', h);
    return () => el.removeEventListener('optimized', h);
  }, [onFiles]);
  return <image-optimizer ref={ref} preset="content" />;
}
```

## 3. Upload-input enhancer

Keep your existing form. Images picked in the file input are optimized **before** your code or the form submit sees them:

```html
<form action="/apply" method="post" enctype="multipart/form-data">
  <input id="photos" name="photos" type="file" accept="image/*,.jfif" multiple />
  <button>Submit</button>
</form>

<script type="module">
  import { enhance } from 'https://cdn.jsdelivr.net/npm/min-af@0.8.0/dist-lib/index.js';

  enhance(document.getElementById('photos'), {
    preset: 'form',
    targetKB: 100,
    onProgress: (done, total) => console.log(`${done}/${total}`),
    onError: (file, err) => console.warn(file.name, err.message), // original file is kept
  });
</script>
```

- The input's `change`/`input` events are held back and re-fired with the optimized files, so React, Vue and plain listeners only ever see the small files.
- A submit during processing waits, then goes ahead automatically.
- The input has a `data-optimizing` attribute while working (e.g. `input[data-optimizing] { opacity: .5 }`).
- Non-image files pass through untouched. `enhance()` returns `{ ready(), dispose() }`.
- With `srcset: [600, 1200]` each image is replaced by all its widths (`photo-600w.jpg`, `photo-1200w.jpg`, …), so the form submits several files per image.

## 4. Iframe embed

For sites where you can only paste HTML. Use the hosted version, or your own deployment (see [Deploy](#deploy)):

```html
<iframe
  src="https://af-image-optimizer.vercel.app/embed?preset=content&origin=https://your-site.com"
  title="Image optimizer"
  style="width:100%;height:760px;border:0"></iframe>

<script>
  // Optional: receive the files when the user clicks "Use N images"
  addEventListener('message', (e) => {
    if (e.origin !== 'https://af-image-optimizer.vercel.app') return;
    if (e.data?.type === 'af-image-optimizer:files') {
      console.log(e.data.files, e.data.results); // File[] + metadata
    }
  });
</script>
```

| Query param | Meaning |
|---|---|
| `preset` | initial preset |
| `theme` | `light` or `dark` |
| `view` | `simple` or `advanced` (default): the starting settings view. Users can switch |
| `max-width`, `max-height`, `fit`, `format`, `opaque-format`, `mode`, `quality`, `ssim-target`, `target-kb`, `min-aspect`, `max-aspect`, `crop-position`, `suffix` | same as the web component attributes, e.g. `&max-width=1600&min-aspect=4:3` |
| `srcset-widths`, `srcset-fallback`, `srcset-sizes` | responsive export, as for the web component: `files` holds every variant; each result gets `variants` (file names) and `html` (bare file names, `sizes` as last set by the user) |
| `origin` | your page's origin. Required to receive files; they're only ever posted to this exact origin. Without it, users download from inside the frame. |

Live examples: [web component](https://af-image-optimizer.vercel.app/examples/web-component) · [input enhancer](https://af-image-optimizer.vercel.app/examples/enhance) · [iframe embed](https://af-image-optimizer.vercel.app/examples/iframe).

---

## Deploy

It's a static site, so any static host works. The public instance runs at https://af-image-optimizer.vercel.app.

**Vercel (self-host):** import the GitHub repo at vercel.com/new. Settings are picked up from `vercel.json` (framework Vite, `npm run build`, output `dist`). No environment variables are needed. `vercel.json` also sets:
- A strict Content-Security-Policy with `connect-src 'self'`, so the browser itself blocks the app's own pages from sending data to other origins. In an embed or web component, clicking Use hands the files to the embedding site, which decides what happens next (the Use button and privacy note say so).
- `frame-ancestors 'self'` everywhere except `/embed`, which may be framed by any site.
- Long-term caching for hashed `/assets/*`.
- `no-cache` for `/sw.js` and the manifest, so updates reach installed apps.

Netlify, Cloudflare Pages and GitHub Pages also work: build with `npm run build` and serve `dist/`.

## Verify the privacy claim
1. Open DevTools → Network and process some images. The only requests are the app's own JS/WASM files; image data stays in `blob:` URLs.
2. Or wait for "Works offline", switch off your network, and keep using it.

## Roadmap
Everything below keeps the same rule: image data never leaves your device. Suggestions and votes are welcome in [issues](https://github.com/azimfakhri/min-af/issues).

**Next**
- Crop and focal point: drag a crop box or pick the part of the image to keep ([#23](https://github.com/azimfakhri/min-af/issues/23))

**Ideas**
- Option to keep copyright and artist metadata (never location) ([#27](https://github.com/azimfakhri/min-af/issues/27))
- More encoder options: progressive JPEG, full-colour chroma for text and graphics, lossless WebP for screenshots ([#28](https://github.com/azimfakhri/min-af/issues/28))
- Rename patterns, e.g. `{name}-{w}x{h}` ([#29](https://github.com/azimfakhri/min-af/issues/29))
- Command-line tool for build pipelines ([#31](https://github.com/azimfakhri/min-af/issues/31))
- React and Vue wrappers ([#32](https://github.com/azimfakhri/min-af/issues/32))
- Basic edits: rotate, flip, watermark ([#33](https://github.com/azimfakhri/min-af/issues/33))
- Chroma-aware smart quality for coloured UI and graphics ([#46](https://github.com/azimfakhri/min-af/issues/46))
- Background fill colour (flatten transparency to JPEG) and pad-to-fit mode ([#47](https://github.com/azimfakhri/min-af/issues/47))
- Compare view: transparency backdrop, flip/diff view, next/previous and per-file format ([#48](https://github.com/azimfakhri/min-af/issues/48))
- JPEG XL (`.jxl`) input ([#49](https://github.com/azimfakhri/min-af/issues/49))
- Shareable links to settings ([#50](https://github.com/azimfakhri/min-af/issues/50))
- Show what metadata was removed (GPS, camera EXIF, previews) ([#51](https://github.com/azimfakhri/min-af/issues/51))

## Develop
```sh
npm install
npm run dev                  # app at /, examples at /examples/*.html
npm test                     # unit tests (Vitest)
npm run test:e2e             # end-to-end tests in Chromium, Firefox and WebKit (Playwright)
npm run test:a11y            # accessibility checks (Pa11y, WCAG 2 AA)
npm run build                # site → dist/
npm run build:lib            # npm package → dist-lib/
./scripts/make-fixtures.sh   # macOS: extra images for manual testing in tests/fixtures/
```

Codecs: [jSquash](https://github.com/jamsinclair/jSquash) (MozJPEG, libwebp, libavif, oxipng, Lanczos3 resize; Apache-2.0) and [libheif-js](https://github.com/catdad-experiments/libheif-js) (HEIC; LGPL-3.0). ZIP: [fflate](https://github.com/101arrowz/fflate) (MIT).

## License
MIT for this project's code. Third-party licence texts are in [`licenses/`](licenses/), summarised in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

The HEIC decoder, libheif, is LGPL-3.0. It ships unmodified as its own file (`assets/libheif-bundle-*.mjs`), loaded only to decode HEIC where the browser can't. You can use the package in closed-source and commercial projects; just keep [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md) with it. Details and all bundled licences are in that file.
