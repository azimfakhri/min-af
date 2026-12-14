import { copyFileSync, mkdirSync } from 'node:fs';
import { expect, fixture, quick, test } from './helpers.ts';

test('enhance(): the form only ever sees the optimized file', async ({ page }) => {
  await page.goto('/examples/enhance.html');
  await page.locator('#photos').setInputFiles(fixture('landscape.jpg'));
  await expect(page.locator('#status')).toHaveText('Ready');
  const line = (await page.locator('#log').textContent())!.trim();
  const [, name, bytes, type] = line.match(/^(\S+)\s+(\d+) B\s+(\S+)$/)!;
  expect(name).toBe('landscape.jpg');
  expect(type).toBe('image/jpeg');
  expect(Number(bytes)).toBeLessThanOrEqual(100 * 1024);
  await page.getByRole('button', { name: 'Submit' }).click();
  await expect(page.locator('#log')).toContainText('Submitted 1 file(s).');
});

test('enhance(): HEIC files are converted too', async ({ page }) => {
  await page.goto('/examples/enhance.html');
  await page.locator('#photos').setInputFiles(fixture('landscape.heic'));
  await expect(page.locator('#status')).toHaveText('Ready');
  const [, name, bytes, type] = (await page.locator('#log').textContent())!.trim().match(/^(\S+)\s+(\d+) B\s+(\S+)$/)!;
  expect(name).toBe('landscape.jpg');
  expect(type).toBe('image/jpeg');
  expect(Number(bytes)).toBeLessThanOrEqual(100 * 1024);
});

test('<image-optimizer> leaves pastes aimed at the host page alone and takes its own', async ({ page, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium can build a ClipboardEvent with files');
  await page.goto('/examples/web-component.html');
  const paste = (target: string) =>
    page.evaluate((target) => {
      const el = target === 'host' ? document.body.appendChild(document.createElement('textarea')) : document.querySelector('image-optimizer')!.shadowRoot!.querySelector('div')!;
      const data = new DataTransfer();
      data.items.add(new File([new Uint8Array(4)], 'pasted.png', { type: 'image/png' }));
      const ev = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, composed: true, cancelable: true });
      el.dispatchEvent(ev);
      return ev.defaultPrevented;
    }, target);
  expect(await paste('host')).toBe(false);
  await expect(page.getByRole('listitem')).toHaveCount(0);
  expect(await paste('component')).toBe(true);
  await expect(page.getByRole('listitem').filter({ hasText: 'pasted.png' })).toBeVisible();
});

test('<image-optimizer> releases its output blob URLs when removed', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  await page.locator('image-optimizer input[type=file][multiple]').setInputFiles(quick('landscape.jpg'));
  const img = page.locator('image-optimizer li img');
  await expect(img).toHaveAttribute('src', /^blob:/);
  const src = (await img.getAttribute('src'))!;
  const readable = () => page.evaluate((u) => fetch(u).then(() => true, () => false), src);
  expect(await readable()).toBe(true);
  await page.evaluate(() => document.querySelector('image-optimizer')!.remove());
  await expect.poll(readable).toBe(false);
});

test('embeds say where the images go; the site itself says they stay', async ({ page }) => {
  await page.goto('/examples/iframe.html');
  const frame = page.frameLocator('#opt');
  await expect(frame.getByText('the images go to localhost:4173')).toBeVisible();
  await page.goto('/examples/web-component.html');
  await expect(page.getByText('the images go to this site')).toBeVisible();
  await page.goto('/');
  await expect(page.getByText('Your images are never uploaded.')).toBeVisible();
});

test('<image-optimizer> web component emits optimized files', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  // Playwright locators pierce the shadow root.
  await page.locator('image-optimizer input[type=file][multiple]').setInputFiles(fixture('landscape.jpg'));
  await page.getByRole('button', { name: 'Use 1 image' }).click();
  await expect(page.locator('#log')).toContainText(/landscape\.jpg \(\d+ B\) → landscape\.jpg \(\d+ B, 1200×630\)/);
});

test('iframe embed posts files to the parent page', async ({ page }) => {
  await page.goto('/examples/iframe.html');
  const frame = page.frameLocator('#opt');
  await frame.locator('input[type=file][multiple]').setInputFiles(quick('landscape.jpg'));
  await frame.getByRole('button', { name: 'Use 1 image' }).click();
  await expect(page.locator('#log')).toContainText(/landscape\.webp\s+\d+ B/);
});

test('web component settings attributes (min-aspect, max-width, crop-position)', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  await page.locator('image-optimizer').evaluate((el) => {
    el.setAttribute('preset', 'content');
    el.setAttribute('max-width', '1200');
    el.setAttribute('min-aspect', '4:3');
    el.setAttribute('crop-position', 'top');
  });
  await page.locator('image-optimizer input[type=file][multiple]').setInputFiles(fixture('portrait.jpg'));
  await page.getByRole('button', { name: 'Use 1 image' }).click();
  await expect(page.locator('#log')).toContainText(/portrait\.webp \(\d+ B, 1200×900\)/);
});

test('iframe embed URL parameters (min-aspect)', async ({ page }) => {
  await page.goto('/embed.html?preset=content&min-aspect=4:3');
  await page.locator('input[type=file][multiple]').setInputFiles(fixture('portrait.jpg'));
  await expect(page.getByRole('listitem').filter({ hasText: 'portrait.jpg' })).toContainText('1600×2400 → 1600×1200');
});

test('enhance(): srcset option puts every width in the input', async ({ page }) => {
  await page.goto('/examples/enhance.html?srcset=600');
  await page.locator('#photos').setInputFiles(fixture('landscape.jpg'));
  await expect(page.locator('#status')).toHaveText('Ready');
  const names = (await page.locator('#log').textContent())!.trim().split('\n').map((l) => l.split(/\s+/)[0]);
  expect(names).toEqual(['landscape-600w.jpg', 'landscape-1200w.jpg']);
});

test('web component srcset attributes add variants and HTML to the event', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  await page.locator('image-optimizer').evaluate((el) => {
    el.setAttribute('srcset-widths', '600');
    el.setAttribute('srcset-sizes', '50vw');
  });
  await page.locator('image-optimizer input[type=file][multiple]').setInputFiles(fixture('landscape.jpg'));
  await page.getByRole('button', { name: 'Use 1 image' }).click();
  await expect(page.locator('#log')).toContainText(/→ landscape-1200w\.jpg \(\d+ B, 1200×630\)/);
  await expect(page.locator('#log')).toContainText('srcset="landscape-600w.jpg 600w, landscape-1200w.jpg 1200w" sizes="50vw"');
});

test('iframe embed srcset parameters post every variant and the HTML', async ({ page }) => {
  await page.goto('/examples/iframe.html?srcset-widths=600&srcset-fallback=true');
  const frame = page.frameLocator('#opt');
  await frame.locator('input[type=file][multiple]').setInputFiles(fixture('landscape.jpg'));
  await frame.getByRole('button', { name: 'Use 1 image' }).click();
  const log = page.locator('#log');
  for (const n of ['landscape-600w.webp', 'landscape-1600w.webp', 'landscape-600w.jpg', 'landscape-1600w.jpg']) await expect(log).toContainText(n);
  await expect(log).toContainText('<picture>');
});

test('enhance(): an empty srcset parameter leaves srcset off', async ({ page }) => {
  await page.goto('/examples/enhance.html?srcset=');
  await page.locator('#photos').setInputFiles(quick('landscape.jpg'));
  await expect(page.locator('#status')).toHaveText('Ready');
  await expect(page.locator('#log')).toContainText(/^landscape\.jpg\s/);
});

test('web component HTML uses the sizes typed in the UI and the bare file names', async ({ page, browserName }, info) => {
  test.skip(browserName !== 'chromium', 'directory upload via setInputFiles');
  const dir = info.outputPath('trip');
  mkdirSync(dir, { recursive: true });
  copyFileSync(fixture('landscape.jpg'), `${dir}/landscape.jpg`);
  await page.goto('/examples/web-component.html');
  await page.locator('image-optimizer').evaluate((el) => el.setAttribute('srcset-widths', '600'));
  await page.getByLabel('Sizes attribute').fill('50vw');
  await page.locator('image-optimizer input[webkitdirectory]').setInputFiles(dir);
  await page.getByRole('button', { name: 'Use 1 image' }).click();
  await expect(page.locator('#log')).toContainText('srcset="landscape-600w.jpg 600w, landscape-1200w.jpg 1200w" sizes="50vw"');
});
