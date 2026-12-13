import { statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { unzipSync } from 'fflate';
import type { Page } from '@playwright/test';
import { addFiles, expect, fixture, isAvif, isJpeg, isPng, isWebp, near, output, row, selectPreset, test } from './helpers.ts';

const sizeOf = (name: string) => statSync(fixture(name)).size;

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('compresses a photo to a smaller WebP at the preset width', async ({ page }) => {
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isWebp(o)).toBe(true);
  expect([o.width, o.height]).toEqual([1600, 1067]);
  expect(o.size).toBeLessThan(sizeOf('landscape.jpg') / 3);
  // Smart quality settles below the q90 ceiling and reaches the SSIM target.
  const [, q, ssim] = (await row(page, 'landscape.jpg').textContent())!.match(/q(\d+) · SSIM (\d\.\d+)/)!;
  expect(Number(q)).toBeLessThan(90);
  expect(Number(ssim)).toBeGreaterThanOrEqual(0.98);
});

test('a worker that fails to load is reported once, without respawning', async ({ page }) => {
  let starts = 0;
  await page.route(/encoder\.worker[^/]*\.js/, (route) => {
    starts++;
    return route.fulfill({ status: 404, body: '' });
  });
  await addFiles(page, ['landscape.jpg']);
  await expect(row(page, 'landscape.jpg')).toContainText("Couldn't load the image encoder");
  const seen = starts;
  await page.waitForTimeout(1000);
  expect(starts).toBe(seen);
  expect(seen).toBeLessThanOrEqual(1);
});

test('Reset to preset returns the compare slider to the preset quality', async ({ page }) => {
  await addFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const r = row(page, 'landscape.jpg');
  const preset = (await r.textContent())!.match(/ q(\d+)/)![1];
  await r.getByRole('button', { name: /^Compare / }).click();
  const slider = page.getByRole('slider', { name: 'Quality' });
  await slider.fill('40');
  await expect(r).toContainText('custom q40');
  await page.getByRole('button', { name: 'Reset to preset' }).click();
  await expect(r).not.toContainText('custom q');
  await expect(slider).toHaveValue(preset);
  // Showing the preset's quality isn't a new choice.
  await page.waitForTimeout(600);
  await expect(r).not.toContainText('custom q');
});

test('applies EXIF orientation so the photo comes out upright', async ({ page }) => {
  await addFiles(page, ['rotated-exif.jpg']);
  const o = await output(page, 'rotated-exif.jpg', [
    [0.05, 0.05],
    [0.95, 0.05],
  ]);
  expect(o.width).toBeGreaterThan(o.height);
  expect(near(o.pixels[0], [255, 0, 0])).toBe(true); // red marker top-left
  expect(near(o.pixels[1], [0, 0, 255])).toBe(true); // blue marker top-right
});

test('accepts .jfif and JPEGs with the wrong extension', async ({ page }) => {
  await addFiles(page, ['photo.jfif', 'jpeg-renamed.png']);
  for (const name of ['photo.jfif', 'jpeg-renamed.png']) {
    const o = await output(page, name);
    expect(isWebp(o)).toBe(true);
    expect(o.size).toBeLessThan(sizeOf(name));
  }
});

test('keeps transparency: flat logo becomes a lossless PNG', async ({ page }) => {
  await addFiles(page, ['logo-transparent.png']);
  const o = await output(page, 'logo-transparent.png', [
    [0.01, 0.01],
    [0.5, 0.5],
  ]);
  expect(isPng(o)).toBe(true);
  expect(o.pixels[0][3]).toBe(0); // corner stays transparent
  expect(o.pixels[1][3]).toBe(255);
  expect(o.size).toBeLessThan(sizeOf('logo-transparent.png') / 10);
});

test('treats an RGBA PNG with no transparent pixels as a photo', async ({ page }) => {
  await addFiles(page, ['opaque-rgba.png']);
  const o = await output(page, 'opaque-rgba.png');
  expect(isWebp(o)).toBe(true);
  expect(o.size).toBeLessThan(sizeOf('opaque-rgba.png'));
});

test('encodes AVIF with smart quality', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isAvif(o)).toBe(true);
  expect(o.type).toBe('image/avif');
  expect([o.width, o.height]).toEqual([1600, 1067]);
  expect(o.size).toBeLessThan(sizeOf('landscape.jpg') / 3);
  const [, ssim] = (await row(page, 'landscape.jpg').textContent())!.match(/SSIM (\d\.\d+)/)!;
  expect(Number(ssim)).toBeGreaterThanOrEqual(0.98);
});

test('AVIF keeps transparency', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['logo-transparent.png']);
  const o = await output(page, 'logo-transparent.png', [
    [0.01, 0.01],
    [0.5, 0.5],
  ]);
  expect(isAvif(o)).toBe(true);
  expect(o.pixels[0][3]).toBe(0);
  expect(o.pixels[1][3]).toBe(255);
});

test('AVIF at a fixed quality', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await page.getByRole('radio', { name: 'Fixed', exact: true }).click();
  await page.getByLabel('Quality', { exact: true }).fill('40');
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isAvif(o)).toBe(true);
  await expect(row(page, 'landscape.jpg')).toContainText('q40');
});

test('AVIF in target mode stays under the size', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await page.getByRole('radio', { name: 'Target size', exact: true }).click();
  await page.getByLabel('Target size in KB').fill('40');
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isAvif(o)).toBe(true);
  expect(o.size).toBeLessThanOrEqual(40 * 1024);
});

test('AVIF smart mode falls back to fixed quality when the browser cannot decode AVIF', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'routes the worker script');
  // Make createImageBitmap reject AVIF inside the encoder worker only (the page can still show the result).
  await page.route(/encoder\.worker-[\w-]+\.js$/, async (route) => {
    const res = await route.fetch();
    const shim =
      'const __cib = self.createImageBitmap.bind(self);' +
      "self.createImageBitmap = (src, ...a) => src instanceof Blob && src.type === 'image/avif' ? Promise.reject(new DOMException('no AVIF', 'InvalidStateError')) : __cib(src, ...a);\n";
    await route.fulfill({ response: res, body: shim + (await res.text()) });
  });
  await page.goto('/');
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isAvif(o)).toBe(true);
  const r = row(page, 'landscape.jpg');
  await expect(r).toContainText("This browser can't display AVIF: saved at quality 55");
  await expect(r).not.toContainText('SSIM');
});

test('HEIC to AVIF', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.heic']);
  const o = await output(page, 'landscape.heic', [[0.05, 0.05]]);
  expect(isAvif(o)).toBe(true);
  expect([o.width, o.height]).toEqual([1600, 1066]);
  expect(near(o.pixels[0], [255, 0, 0])).toBe(true);
});

test('an AVIF original is never returned, even when re-encoding makes it bigger', async ({ page }) => {
  // Make a small AVIF with the app, then re-encode it at a high fixed quality.
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const src = await row(page, 'landscape.jpg').locator('img').getAttribute('src');
  const avif = Buffer.from(await page.evaluate(async (u) => [...new Uint8Array(await (await fetch(u!)).arrayBuffer())], src));
  await page.getByRole('button', { name: 'Clear' }).click();
  await page.getByRole('radio', { name: 'Fixed', exact: true }).click();
  await page.getByLabel('Quality', { exact: true }).fill('95');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'small.avif', mimeType: 'image/avif', buffer: avif });
  const o = await output(page, 'small.avif');
  expect(isAvif(o)).toBe(true);
  expect(o.size).toBeGreaterThan(avif.length);
  await expect(row(page, 'small.avif')).toContainText('Output is larger than the original.');
});

test('never returns a bigger file', async ({ page }) => {
  await addFiles(page, ['already-small.webp']);
  const o = await output(page, 'already-small.webp');
  expect(o.size).toBeLessThanOrEqual(sizeOf('already-small.webp'));
});

test('keeps an already-optimal WebP original, metadata stripped', async ({ page }) => {
  await page.getByRole('radio', { name: 'Fixed', exact: true }).click();
  await page.getByLabel('Quality', { exact: true }).fill('100');
  await addFiles(page, ['already-small.webp']);
  const o = await output(page, 'already-small.webp');
  expect(isWebp(o)).toBe(true);
  expect(o.size).toBeLessThanOrEqual(sizeOf('already-small.webp'));
  await expect(row(page, 'already-small.webp')).toContainText('Already optimal; original kept');
});

/** A PNG or JPEG drawn in the page: `colors` values per channel of noise, `alpha` < 255 for transparency. */
async function drawn(page: Page, w: number, h: number, type: string, colors: number, alpha = 255) {
  const b64 = await page.evaluate(
    async ({ w, h, type, colors, alpha }) => {
      const c = new OffscreenCanvas(w, h);
      const x = c.getContext('2d')!;
      const d = x.createImageData(w, h);
      for (let i = 0; i < d.data.length; i += 4) {
        const v = Math.floor(Math.random() * colors) * Math.floor(250 / colors);
        d.data.set([v, 255 - v, 100, alpha], i);
      }
      x.putImageData(d, 0, 0);
      const u = new Uint8Array(await (await c.convertToBlob({ type, quality: 0.5 })).arrayBuffer());
      return btoa(Array.from(u, (b) => String.fromCharCode(b)).join(''));
    },
    { w, h, type, colors, alpha },
  );
  return Buffer.from(b64, 'base64');
}
const pick = (page: Page, name: string, mimeType: string, buffer: Buffer) => page.locator('input[type=file][multiple]').setInputFiles({ name, mimeType, buffer });

test('target mode: a transparent image too large as PNG becomes WebP under the target', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await pick(page, 'noisy.png', 'image/png', await drawn(page, 1000, 1000, 'image/png', 200, 128));
  const o = await output(page, 'noisy.png');
  expect(isWebp(o)).toBe(true);
  expect(o.size).toBeLessThanOrEqual(100 * 1024);
  await expect(row(page, 'noisy.png')).toContainText('As PNG it would be too large');
});

test('target mode: a transparent image that fits stays PNG', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await pick(page, 'flat.png', 'image/png', await drawn(page, 1600, 1600, 'image/png', 1, 128));
  const o = await output(page, 'flat.png');
  expect(isPng(o)).toBe(true);
  expect(o.size).toBeLessThanOrEqual(100 * 1024);
  expect(o.width).toBe(1200);
});

test('target mode: an explicit PNG that cannot fit is an error, not an overshoot', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await page.getByLabel('Output format').selectOption('png');
  await pick(page, 'noisy.png', 'image/png', await drawn(page, 1000, 1000, 'image/png', 200, 128));
  await expect(row(page, 'noisy.png')).toContainText("can't be made to fit 100 KB");
});

test('target mode: a tiny PNG that must become JPEG is converted at full size', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await pick(page, 'tiny.png', 'image/png', await drawn(page, 16, 16, 'image/png', 1));
  const o = await output(page, 'tiny.png');
  expect(isJpeg(o)).toBe(true);
  expect([o.width, o.height]).toEqual([16, 16]);
  await expect(row(page, 'tiny.png')).toContainText('Output is larger than the original.');
});

test('target mode: a JPEG already under the target is kept, without its metadata', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  const clean = await drawn(page, 200, 200, 'image/jpeg', 20);
  const text = Buffer.from('SECRET-GPS-52.5');
  const com = Buffer.concat([Buffer.from([0xff, 0xfe, 0, text.length + 2]), text]);
  await pick(page, 'small.jpg', 'image/jpeg', Buffer.concat([clean.subarray(0, 2), com, clean.subarray(2)]));
  const o = await output(page, 'small.jpg');
  expect(isJpeg(o)).toBe(true);
  // At most the clean size: some browsers' canvas encoders add metadata of their own, which goes too.
  expect(o.size).toBeLessThanOrEqual(clean.length);
  await expect(row(page, 'small.jpg')).toContainText('Already under the target');
});

test('rejects an animated PNG with a message', async ({ page }) => {
  const chunk = (type: string, data: number[]) => Buffer.concat([Buffer.from([0, 0, 0, data.length]), Buffer.from(type), Buffer.from(data), Buffer.alloc(4)]);
  const apng = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', new Array(13).fill(0)), chunk('acTL', [0, 0, 0, 2, 0, 0, 0, 0]), chunk('IDAT', [1])]);
  await pick(page, 'moving.png', 'image/png', apng);
  await expect(row(page, 'moving.png')).toContainText('Animated PNG is not supported.');
});

test('Form upload preset stays under 100 KB', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await addFiles(page, ['landscape.jpg', 'rotated-exif.jpg']);
  for (const name of ['landscape.jpg', 'rotated-exif.jpg']) {
    const o = await output(page, name);
    expect(isJpeg(o)).toBe(true);
    expect(o.size).toBeLessThanOrEqual(100 * 1024);
    expect(Math.max(o.width, o.height)).toBeLessThanOrEqual(1200);
  }
});

test('WhatsApp / Facebook preset crops to exactly 1200×630 JPEG', async ({ page }) => {
  await selectPreset(page, 'WhatsApp / Facebook');
  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(isJpeg(o)).toBe(true);
  expect([o.width, o.height]).toEqual([1200, 630]);
});

test('converts HEIC (native where supported, libheif elsewhere)', async ({ page }) => {
  // Safari on macOS/iOS decodes HEIC via the OS; Chrome, Firefox and Linux WebKit builds can't.
  const heic = await readFile(fixture('landscape.heic'));
  const native = await page.evaluate(async (bytes) => {
    try {
      (await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/heic' }))).close();
      return true;
    } catch {
      return false;
    }
  }, [...heic]);
  const libheif: string[] = [];
  page.on('request', (r) => r.url().includes('libheif') && libheif.push(r.url()));
  await addFiles(page, ['landscape.heic']);
  const o = await output(page, 'landscape.heic', [
    [0.05, 0.05],
    [0.95, 0.05],
  ]);
  expect(isWebp(o)).toBe(true);
  expect([o.width, o.height]).toEqual([1600, 1066]);
  // The decoder is only downloaded when the browser can't decode HEIC itself.
  if (native) expect(libheif).toEqual([]);
  else expect(libheif.length).toBeGreaterThan(0);
  expect(near(o.pixels[0], [255, 0, 0])).toBe(true);
  expect(near(o.pixels[1], [0, 0, 255])).toBe(true);
});

test('HEIC colour profiles are applied', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('png');
  await addFiles(page, ['swapped-profile.heic', 'p3-nclx.heic']);
  // Its profile swaps red and green, so the red block comes out green.
  const swapped = await output(page, 'swapped-profile.heic', [[0.05, 0.05]]);
  expect(near(swapped.pixels[0], [0, 255, 0])).toBe(true);

  // Display P3 named by number, without a profile. The values are from macOS's own decoder (WebKit). With the colours
  // ignored, the first would have 160 blue and the second 114 red.
  const { pixels } = await output(page, 'p3-nclx.heic', [[0.2, 0.5], [0.8, 0.9]]);
  expect(near(pixels[0], [216, 198, 155], 2), `${pixels[0]}`).toBe(true);
  expect(near(pixels[1], [109, 135, 97], 2), `${pixels[1]}`).toBe(true);
});

test('a HEIC still converts when its colour profile can’t be read', async ({ page }) => {
  // As if a libheif update dropped the function. Where the browser decodes HEIC itself, this file isn't requested.
  let patched = false;
  await page.route(/libheif-bundle/, async (route) => {
    const response = await route.fetch();
    const body = await response.text();
    patched = body.includes('_heif_image_handle_get_raw_color_profile_size');
    await route.fulfill({ response, body: body.replaceAll('_heif_image_handle_get_raw_color_profile_size', '_gone') });
  });
  await addFiles(page, ['landscape.heic']);
  const o = await output(page, 'landscape.heic', [[0.05, 0.05]]);
  expect(near(o.pixels[0], [255, 0, 0])).toBe(true);
  if (test.info().project.name === 'chromium') expect(patched).toBe(true);
});

test('Display P3 and Adobe RGB photos are converted to sRGB', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('png');
  await addFiles(page, ['p3.jpg', 'adobe-rgb.jpg']);
  const spots: [number, number][] = [[1 / 6, 0.5], [0.5, 0.5], [5 / 6, 0.5]];
  // Stored: 180,110,90 · 110,150,120 · 90,110,170.
  const want: Record<string, [number, number, number][]> = {
    'p3.jpg': [[191, 106, 85], [98, 151, 117], [85, 111, 175]],
    'adobe-rgb.jpg': [[201, 110, 89], [87, 151, 119], [79, 110, 174]],
  };
  for (const [name, colors] of Object.entries(want)) {
    const { pixels } = await output(page, name, spots);
    colors.forEach((c, i) => expect(near(pixels[i], c, 4), `${name}: ${pixels[i]} should be ${c}`).toBe(true));
  }
});

test('HEIC in the Form upload preset becomes a JPEG under 100 KB', async ({ page }) => {
  await selectPreset(page, 'Form upload');
  await addFiles(page, ['landscape.heic']);
  const o = await output(page, 'landscape.heic');
  expect(isJpeg(o)).toBe(true);
  expect(o.size).toBeLessThanOrEqual(100 * 1024);
});

test('"Crop if taller than 4:3" crops portraits only, after EXIF rotation', async ({ page }) => {
  await page.getByLabel('Crop if taller than').selectOption('4:3');
  await addFiles(page, ['portrait.jpg', 'landscape.jpg', 'rotated-exif.jpg']);
  const portrait = await output(page, 'portrait.jpg');
  expect([portrait.width, portrait.height]).toEqual([1600, 1200]);
  await expect(row(page, 'portrait.jpg')).toContainText('Cropped to 4:3');
  // 3:2 landscape, and a portrait-stored photo that EXIF rotates to landscape, stay uncropped.
  for (const name of ['landscape.jpg', 'rotated-exif.jpg']) {
    const o = await output(page, name);
    expect([o.width, o.height]).toEqual([1600, 1067]);
  }
});

test('shows an error for corrupt files without stopping the batch', async ({ page }) => {
  await addFiles(page, ['corrupt.jpg', 'broken.heic', 'landscape.jpg']);
  await expect(row(page, 'corrupt.jpg').locator('.text-danger')).toBeVisible();
  await expect(row(page, 'broken.heic').locator('.text-danger')).toBeVisible();
  await output(page, 'landscape.jpg');
});

test('downloads every output in a ZIP', async ({ page }) => {
  await addFiles(page, ['landscape.jpg', 'logo-transparent.png']);
  await output(page, 'landscape.jpg');
  await output(page, 'logo-transparent.png');
  const [dl] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Download all (ZIP)' }).click()]);
  expect(dl.suggestedFilename()).toBe('optimized-images.zip');
  const files = unzipSync(new Uint8Array(await readFile(await dl.path())));
  expect(Object.keys(files).sort()).toEqual(['landscape.webp', 'logo-transparent.png']);
});
