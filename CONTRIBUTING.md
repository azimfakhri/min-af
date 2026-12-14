# Contributing

Thanks for helping. Bug reports, presets, docs and code are all welcome.

## Setup
```sh
git clone https://github.com/azimfakhri/min-af
cd min-af
npm install
npm run dev        # app at http://localhost:5173, examples at /examples/*.html
```

Before opening a PR:
```sh
npm run lint && npx tsc -b && npm test && npm run build && npm run build:lib
npx playwright install   # once
npm run test:e2e         # Chromium, Firefox and WebKit
npm run test:a11y        # accessibility checks with Pa11y
```

The e2e tests generate their own synthetic images. For manual testing on macOS, `./scripts/make-fixtures.sh` builds extra images (big camera JPEG, EXIF-rotated photo, transparent logo, `.jfif`, corrupt file…) in `tests/fixtures/`.

## Where things live
See [AGENTS.md](AGENTS.md) for the layout and the design rules. The short version:
- `src/lib/`: logic without React, mostly pure (format detection, geometry, SSIM, search), plus a few wrappers around browser APIs. Unit-tested; please add tests.
- `src/workers/encoder.worker.ts`: decode → resize → encode pipeline.
- `src/core/index.ts`: the public API. Changes here are API changes, so mention them in the PR.
- `src/integrations/`: web component, input enhancer, iframe page.

## Ground rules
- **Images must never leave the device.** No uploads, no analytics on image data, no third-party scripts. The CSP in `vercel.json` enforces this; keep it passing.
- **MIT-compatible dependencies only** in what we ship (no GPL, so no libimagequant). Test and build tools with another licence need a named exception in `scripts/licenses.mjs`. `node scripts/licenses.mjs` checks this in CI. A new bundled dependency also needs an entry in that script and in `THIRD_PARTY_NOTICES.md`.
- Keep the main bundle small; lazy-load anything heavy (e.g. a HEIC decoder).

## Releasing
1. Open a PR that bumps `version` in `package.json` and `package-lock.json`, and updates the pinned CDN snippets in the README: the version, plus the `integrity` hash from `openssl dgst -sha384 -binary dist-lib/element.js | openssl base64 -A` after `npm run build:lib`. Name the branch `release/<version>`: CI then checks the snippet against its own build, and the Release workflow checks it again before publishing.
2. After it merges, tag that commit on `main` and push the tag: `git tag -a v1.2.3 -m v1.2.3 && git push origin v1.2.3`.
3. The Release workflow checks the tag, publishes to npm with provenance and creates the GitHub Release. Edit the generated notes to call out behaviour changes.

## Security
See [SECURITY.md](SECURITY.md) for how to report a vulnerability privately.

## Good first issues
Look for the [`good first issue`](https://github.com/azimfakhri/min-af/labels/good%20first%20issue) label.
