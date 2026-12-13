/* oxlint-disable no-empty-pattern -- Playwright fixtures must destructure their first argument. */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import type { Page } from '@playwright/test';
import { addFiles, expect, fixture, isAvif, isJpeg, isPng, isWebp, output, selectPreset, test as base } from './helpers.ts';

const ROOT = resolve(import.meta.dirname, '../..');
const TYPES: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webmanifest': 'application/manifest+json',
};
type Rule = { source: string; headers: { key: string; value: string }[] };
const RULES = (JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).headers as Rule[]).map((h) => ({ re: new RegExp(`^${h.source}$`), headers: h.headers }));

/** Each test gets its own origin serving its own copy of the build, so it can install a service worker and "release" an update. */
const test = base.extend<{ site: string; network: { up: boolean } }>({
  network: async ({}, provide) => provide({ up: true }),
  site: async ({}, provide) => {
    const dir = mkdtempSync(join(tmpdir(), 'af-pwa-'));
    cpSync(join(ROOT, 'dist'), dir, { recursive: true });
    await provide(dir);
    rmSync(dir, { recursive: true, force: true });
  },
  baseURL: async ({ site, network }, provide) => {
    const server = createServer((req, res) => {
      // context.setOffline() doesn't reach service worker fetches in every browser. A dropped connection does.
      if (!network.up) return void req.socket.destroy();
      const path = new URL(req.url!, 'http://x').pathname;
      for (const rule of RULES) if (rule.re.test(path)) for (const h of rule.headers) res.setHeader(h.key, h.value);
      const file = path === '/' ? 'index.html' : path === '/embed' ? 'embed.html' : path.slice(1);
      try {
        const body = readFileSync(join(site, file));
        res.setHeader('Content-Type', TYPES[extname(file)] ?? 'application/octet-stream');
        res.end(body);
      } catch {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((done) => server.listen(0, 'localhost', done));
    await provide(`http://localhost:${(server.address() as AddressInfo).port}`);
    server.closeAllConnections();
    await new Promise((done) => server.close(done));
  },
  serviceWorkers: 'allow',
});

const installed = (page: Page) => expect(page.getByRole('status').filter({ hasText: 'Works offline' })).toBeVisible();

/** The same files under a new version, as a deploy would produce. */
function release(site: string) {
  const edit = (name: string, change: (s: string) => string) => {
    const before = readFileSync(join(site, name), 'utf8');
    const after = change(before);
    expect(after).not.toBe(before);
    writeFileSync(join(site, name), after);
  };
  edit('index.html', (s) => s.replace('>MinAF</h1>', '>MinAF next</h1>'));
  edit('sw.js', (s) => s.replace(/const VERSION = "[^"]+"/, 'const VERSION = "next"'));
}

const cacheNames = (page: Page) => page.evaluate(() => caches.keys());

test('after one visit every format works offline, including a reload', async ({ page, network }) => {
  await page.goto('/');
  await installed(page);
  network.up = false;
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MinAF' })).toBeVisible();

  await addFiles(page, ['landscape.jpg', 'logo-transparent.png', 'landscape.heic']);
  expect(isWebp(await output(page, 'landscape.jpg'))).toBe(true);
  expect(isPng(await output(page, 'logo-transparent.png'))).toBe(true);
  expect(isWebp(await output(page, 'landscape.heic'))).toBe(true);

  await selectPreset(page, 'Form upload');
  await addFiles(page, ['portrait.jpg']);
  expect(isJpeg(await output(page, 'portrait.jpg'))).toBe(true);
});

test('AVIF output works offline', async ({ page, network }) => {
  await page.goto('/');
  await installed(page);
  network.up = false;
  await page.reload();
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg']);
  expect(isAvif(await output(page, 'landscape.jpg'))).toBe(true);
});

test('the first visit keeps working if the connection drops after caching, without a reload', async ({ page, network }) => {
  await page.goto('/');
  await installed(page);
  network.up = false;
  await addFiles(page, ['landscape.jpg']);
  expect(isWebp(await output(page, 'landscape.jpg'))).toBe(true);
});

test('embed and example pages stay online-only', async ({ page, network }) => {
  await page.goto('/');
  await installed(page);
  await page.goto('/embed');
  await expect(page.locator('link[rel=manifest]')).toHaveCount(0);
  network.up = false;
  await expect(page.goto('/embed')).rejects.toThrow();
  await expect(page.goto('/examples/iframe.html')).rejects.toThrow();
});

test('Install app shows steps, or the browser prompt when there is one', async ({ page }) => {
  await page.goto('/');
  // "Works offline" appearing moves the control, so a click at that moment can miss it.
  await installed(page);
  await page.locator('summary', { hasText: 'Install app' }).click();
  await expect(page.locator('details ol li, details p').first()).toBeVisible();

  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt');
    Object.assign(event, { prompt: async () => ((window as unknown as { prompted: boolean }).prompted = true) });
    dispatchEvent(event);
  });
  await page.getByRole('button', { name: 'Install app' }).click();
  expect(await page.evaluate(() => (window as unknown as { prompted: boolean }).prompted)).toBe(true);
  await expect(page.getByRole('button', { name: 'Install app' })).toHaveCount(0);
});

test('Install app hides once installed', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('summary', { hasText: 'Install app' })).toBeVisible();
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  await expect(page.locator('summary', { hasText: 'Install app' })).toHaveCount(0);
});

test('the manifest and its icons load', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await request.get(href!)).json();
  expect(manifest).toMatchObject({ start_url: '/', scope: '/', display: 'standalone' });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).ok()).toBe(true);
});

test('a release shows at once online, then takes over offline once old pages close', async ({ page, context, site, network }) => {
  await page.goto('/');
  await installed(page);
  const before = await cacheNames(page);
  expect(before).toHaveLength(1);
  release(site);

  // Network first: the new page, while the old service worker stays in charge.
  await page.goto('/');
  const heading = page.getByRole('heading', { level: 1 });
  await expect(heading).toHaveText('MinAF next');
  await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    await reg.update();
  });
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), { timeout: 60_000 }).toBe(true);
  expect(await cacheNames(page)).toEqual(expect.arrayContaining(before));

  // Still the old version's matching files if the connection drops now.
  network.up = false;
  await page.reload();
  await expect(heading).toHaveText('MinAF');
  network.up = true;

  // Closing the last old page lets the new version activate and remove the old files.
  await page.close();
  const next = await context.newPage();
  await next.goto('/');
  await expect.poll(() => cacheNames(next), { timeout: 60_000 }).toEqual(['af-image-optimizer-next']);
  network.up = false;
  await next.reload();
  await expect(next.getByRole('heading', { level: 1 })).toHaveText('MinAF next');
});

test('a failed update keeps the working version', async ({ page, site, network }) => {
  await page.goto('/');
  await installed(page);
  const before = await cacheNames(page);
  release(site);
  const files = JSON.parse(readFileSync(join(site, 'sw.js'), 'utf8').match(/const FILES = (\[.*\]);/)![1]) as string[];
  rmSync(join(site, files.find((f) => f.startsWith('/icons/'))!.slice(1)));
  // Waits for the install to end, so a slow one can't pass as a failed one.
  const outcome = await page.evaluate(async () => {
    const reg = await navigator.serviceWorker.ready;
    const ended = new Promise<string>((done) => {
      reg.addEventListener('updatefound', () => {
        const worker = reg.installing!;
        const check = () => {
          if (worker.state === 'redundant' || worker.state === 'installed') done(worker.state);
        };
        worker.addEventListener('statechange', check);
        check();
      });
    });
    await reg.update().catch(() => {});
    return ended;
  });
  expect(outcome).toBe('redundant');

  network.up = false;
  await page.reload();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('MinAF');
  expect(await cacheNames(page)).toEqual(expect.arrayContaining(before));
});

test('Save-Data skips AVIF and libheif, first use caches them, and updates keep them', async ({ page, context, site, network, browserName }) => {
  test.skip(browserName !== 'chromium', 'Same code path everywhere; the AVIF encode is slow.');
  const sw = join(site, 'sw.js');
  const source = readFileSync(sw, 'utf8');
  const patched = source.replace('self.navigator.connection?.saveData === true', 'true');
  expect(patched).not.toBe(source);
  writeFileSync(sw, patched);

  await page.goto('/');
  await installed(page);
  const has = (pattern: string) =>
    page.evaluate(async (p) => {
      const cache = await caches.open((await caches.keys())[0]);
      return (await cache.keys()).some((r) => new RegExp(p).test(r.url));
    }, pattern);
  expect(await has('avif_enc-')).toBe(false);
  expect(await has('libheif-bundle-')).toBe(false);
  expect(await has('mozjpeg_enc-')).toBe(true);

  await expect(page.getByRole('status').filter({ hasText: 'Works offline' })).toHaveText('Works offline, except AVIF and HEIC until first used');

  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg']);
  expect(isAvif(await output(page, 'landscape.jpg'))).toBe(true);
  await expect.poll(() => has('avif_enc-')).toBe(true);

  network.up = false;
  await page.reload();
  await expect(page.getByRole('status').filter({ hasText: 'Works offline' })).toHaveText('Works offline, except HEIC until first used');
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['portrait.jpg']);
  expect(isAvif(await output(page, 'portrait.jpg'))).toBe(true);
  network.up = true;

  // An update keeps the AVIF encoder it already has, but still doesn't download HEIC.
  release(site);
  await page.goto('/');
  await expect.poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting), { timeout: 60_000 }).toBe(true);
  await page.close();
  const next = await context.newPage();
  await next.goto('/');
  await expect.poll(() => cacheNames(next), { timeout: 60_000 }).toEqual(['af-image-optimizer-next']);
  network.up = false;
  await next.reload();
  await next.getByLabel('Output format').selectOption('avif');
  await addFiles(next, ['landscape.jpg']);
  expect(isAvif(await output(next, 'landscape.jpg'))).toBe(true);
  await expect(next.getByRole('status').filter({ hasText: 'Works offline' })).toHaveText('Works offline, except HEIC until first used');
});

test('retrying works after the connection returns', async ({ page, site, network }) => {
  // No service worker, as when the connection drops before caching finishes.
  rmSync(join(site, 'sw.js'));
  await page.goto('/');
  // A PNG first, so one worker is running and the WebP encoder hasn't been fetched.
  await addFiles(page, ['logo-transparent.png']);
  await output(page, 'logo-transparent.png');

  network.up = false;
  await addFiles(page, ['portrait.jpg']);
  const failed = page.getByRole('listitem').filter({ hasText: 'portrait.jpg' });
  await expect(failed).toContainText("Couldn't download the encoder");

  network.up = true;
  await failed.getByRole('button', { name: 'Retry' }).click();
  expect(isWebp(await output(page, 'portrait.jpg'))).toBe(true);
});

test('the install steps stay on screen on a phone once offline is ready', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await page.goto('/');
  await installed(page);
  await page.locator('summary', { hasText: 'Install app' }).click();
  const panel = page.locator('details > div.absolute');
  await expect(panel).toBeVisible();
  const box = (await panel.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('Install app stays hidden after a reload, until the browser offers it again', async ({ page }) => {
  await page.goto('/');
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  await page.reload();
  await expect(page.getByRole('heading', { name: 'MinAF' })).toBeVisible();
  await expect(page.locator('summary', { hasText: 'Install app' })).toHaveCount(0);

  await page.evaluate(() => {
    const event = new Event('beforeinstallprompt');
    Object.assign(event, { prompt: async () => {} });
    dispatchEvent(event);
  });
  await expect(page.getByRole('button', { name: 'Install app' })).toBeVisible();
});

test('the production headers never let sw.js or the manifest go stale', async ({ request }) => {
  for (const path of ['sw.js', 'manifest.webmanifest']) {
    const res = await request.get(`http://localhost:4173/${path}`);
    expect(res.ok()).toBe(true);
    expect(res.headers()['cache-control']).toBe('no-cache');
  }
});

/** Stands in for the browser's launchQueue: `openWith(names)` is what "Open with MinAF" does. Files given here open the app. */
async function fakeLaunchQueue(page: Page, atLaunch: string[] = []) {
  // A name that isn't a fixture stands for a file that was moved or deleted before the app could read it.
  const load = (names: string[]) => names.map((name) => ({ name, b64: existsSync(fixture(name)) ? readFileSync(fixture(name)).toString('base64') : null }));
  await page.addInitScript((atLaunch) => {
    type Sent = { name: string; b64: string | null }[];
    type Consumer = (params: { files: unknown[] }) => void;
    let consumer: Consumer | undefined;
    const waiting: Sent[] = [atLaunch];
    const handles = (sent: Sent) =>
      sent.map(({ name, b64 }) => ({
        kind: 'file',
        name,
        getFile: async () => {
          if (b64 === null) throw new DOMException('Gone', 'NotFoundError');
          return new File([Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))], name);
        },
      }));
    const launchQueue = {
      setConsumer(next: Consumer) {
        consumer = next;
        waiting.splice(0).forEach((sent) => next({ files: handles(sent) }));
      },
    };
    Object.defineProperty(window, 'launchQueue', { value: launchQueue, configurable: true });
    // Like the browser, keep what's opened before the app has a consumer.
    const openWith = (sent: Sent) => void (consumer ? consumer({ files: handles(sent) }) : waiting.push(sent));
    Object.assign(window, { openWith, hasConsumer: () => !!consumer });
  }, load(atLaunch));
  return (names: string[]) => page.evaluate((sent) => (window as unknown as { openWith: (s: unknown) => void }).openWith(sent), load(names));
}

test('images opened with the app are optimised, also offline, and later ones join the list', async ({ page, network }) => {
  await page.goto('/');
  await installed(page);
  network.up = false;
  const openWith = await fakeLaunchQueue(page, ['landscape.jpg']);
  await page.reload();
  expect(isWebp(await output(page, 'landscape.jpg'))).toBe(true);

  await openWith(['landscape.heic', 'logo-transparent.png']);
  expect(isWebp(await output(page, 'landscape.heic'))).toBe(true);
  expect(isPng(await output(page, 'logo-transparent.png'))).toBe(true);
  await expect(page.getByRole('listitem')).toHaveCount(3);
});

test('a file that can no longer be read is reported, and the others still open', async ({ page }) => {
  const openWith = await fakeLaunchQueue(page);
  await page.goto('/');
  await openWith(['moved.jpg', 'landscape.jpg']);
  expect(isWebp(await output(page, 'landscape.jpg'))).toBe(true);
  await expect(page.getByRole('status').filter({ hasText: "Couldn't open 1 file." })).toHaveCount(1);
  await expect(page.getByRole('listitem')).toHaveCount(1);
});

test('opening many files at once keeps to the limit, and every message is shown', async ({ page }) => {
  await fakeLaunchQueue(page);
  await page.goto('/');
  // Two openings in the same moment. The files aren't images, so nothing is encoded, but each takes a place in the list.
  await page.evaluate(() => {
    const files = (prefix: string) => Array.from({ length: 300 }, (_, i) => ({ name: `${prefix}${i}.jpg`, b64: btoa('x') as string | null }));
    const { openWith } = window as unknown as { openWith: (sent: unknown) => void };
    openWith(files('a'));
    openWith([...files('b'), { name: 'moved.jpg', b64: null }]);
  });
  await expect(page.getByRole('status').filter({ hasText: "Only 500 files per batch; 100 ignored. Couldn't open 1 file." })).toHaveCount(1);
  await expect(page.getByRole('listitem')).toHaveCount(500);
});

test('the embed never takes files opened with the app', async ({ page }) => {
  await fakeLaunchQueue(page, ['landscape.jpg']);
  await page.goto('/embed');
  await expect(page.getByRole('button', { name: 'Choose images' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { hasConsumer: () => boolean }).hasConsumer())).toBe(false);
});
