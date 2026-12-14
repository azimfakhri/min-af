import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { addQuickFiles, expect, output, selectPreset, test } from './helpers.ts';

const KEY = 'af-image-optimizer:presets';
const summary = (page: Page) => page.locator('summary', { hasText: 'Settings:' });

async function savePreset(page: Page, name: string) {
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill(name);
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('radio', { name, exact: true })).toBeChecked();
}

const SETTINGS = { fit: 'inside', format: 'auto', opaqueFormat: 'webp', mode: 'smart', quality: 80, ssimTarget: 0.98, targetKB: 200, suffix: '' };
const presetFile = (presets: unknown[], version = 1) => JSON.stringify({ app: 'af-image-optimizer', version, presets });
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), KEY);
const store = (page: Page, value: string) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [KEY, value]);
const notice = (page: Page, text: string) => expect(page.getByRole('status').filter({ hasText: text })).toBeVisible();
const file = (text: string) => ({ name: 'presets.json', mimeType: 'application/json', buffer: Buffer.from(text) });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('a saved preset survives a reload and restores its settings', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await page.getByLabel('Output format').selectOption('jpeg');
  await savePreset(page, 'Blog');

  await page.reload();
  await page.getByRole('radio', { name: 'Thumbnail', exact: true }).click();
  await expect(summary(page)).toContainText('600 px wide');

  await page.getByRole('radio', { name: 'Blog', exact: true }).click();
  await expect(summary(page)).toContainText('800 px wide');
  await expect(page.getByLabel('Output format')).toHaveValue('jpeg');
});

test('editing a saved preset moves to Custom, and saving again can replace it', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  await page.getByLabel('Max width').fill('900');
  await expect(page.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();

  page.once('dialog', (d) => d.accept());
  await savePreset(page, 'blog');
  await expect(page.getByRole('radio', { name: 'Blog', exact: true })).toHaveCount(0);
  await expect(summary(page)).toContainText('900 px wide');
});

test('a built-in name is refused', async ({ page }) => {
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('thumbnail');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'built-in' })).toBeVisible();
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBeNull();
});

test('deleting the selected preset keeps the current settings', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete preset' }).click();
  await expect(page.getByRole('radio', { name: 'Blog', exact: true })).toHaveCount(0);
  await expect(page.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();
  await expect(summary(page)).toContainText('800 px wide');
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Blog', exact: true })).toHaveCount(0);
});

test('export and import move presets to another browser', async ({ page, browser, baseURL }) => {
  await expect(page.getByRole('button', { name: 'Export presets' })).toBeDisabled();
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Export presets' }).click()]);
  const text = await readFile(await download.path(), 'utf8');

  const other = await browser.newPage({ baseURL });
  await other.goto('/');
  await other.getByRole('radio', { name: 'Advanced', exact: true }).click();
  await other.getByLabel('Presets file').setInputFiles(file(text));
  await expect(other.getByRole('status').filter({ hasText: 'Imported 1 preset.' })).toBeVisible();
  await other.getByRole('radio', { name: 'Blog', exact: true }).click();
  await expect(summary(other)).toContainText('800 px wide');
  await other.close();
});

test('a bad file imports nothing and says why', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  const before = await page.evaluate((k) => localStorage.getItem(k), KEY);

  await page.getByLabel('Presets file').setInputFiles(file('not json'));
  await expect(page.getByRole('status').filter({ hasText: "Nothing imported. This file isn't valid JSON." })).toBeVisible();

  const stored = JSON.parse(before!);
  const bad = JSON.stringify({ ...stored, presets: [{ name: 'New', settings: stored.presets[0].settings }, { name: 'Bad', settings: { ...stored.presets[0].settings, format: 'gif' } }] });
  await page.getByLabel('Presets file').setInputFiles(file(bad));
  await expect(page.getByRole('status').filter({ hasText: '"Bad": format must be' })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'New', exact: true })).toHaveCount(0);
  expect(await page.evaluate((k) => localStorage.getItem(k), KEY)).toBe(before);
});

test('corrupt storage does not break the page', async ({ page }) => {
  await page.evaluate((k) => localStorage.setItem(k, '{broken'), KEY);
  await page.reload();
  await expect(page.getByRole('button', { name: 'Save as preset' })).toBeVisible();
});

test('responsive export survives switching to a saved preset', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  await page.getByRole('radio', { name: 'Thumbnail', exact: true }).click();
  await page.getByRole('checkbox', { name: /Also export smaller widths/ }).check();
  await page.getByRole('radio', { name: 'Blog', exact: true }).click();
  await expect(summary(page)).toContainText('srcset');
  expect(JSON.parse((await page.evaluate((k) => localStorage.getItem(k), KEY))!).presets[0].settings).not.toHaveProperty('srcset');
});

test('embeds have no saved presets and leave storage alone', async ({ page }) => {
  await page.evaluate((k) => localStorage.setItem(k, JSON.stringify({ app: 'af-image-optimizer', version: 1, presets: [{ name: 'Mine', settings: { fit: 'inside', format: 'auto', opaqueFormat: 'webp', mode: 'smart', quality: 80, ssimTarget: 0.98, targetKB: 200, suffix: '' } }] })), KEY);
  await page.goto('/embed.html');
  await expect(page.getByRole('radio', { name: 'Thumbnail', exact: true })).toBeVisible();
  await expect(page.getByRole('radio', { name: 'Mine', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Save as preset' })).toHaveCount(0);

  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await expect(element.getByRole('radio', { name: 'Thumbnail', exact: true })).toBeVisible();
  await expect(element.getByRole('radio', { name: 'Mine', exact: true })).toHaveCount(0);
  await expect(element.getByRole('button', { name: 'Save as preset' })).toHaveCount(0);
});

test('an import that replaces the selected preset applies it', async ({ page }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  await page.getByLabel('Presets file').setInputFiles(file(presetFile([{ name: 'Blog', settings: { ...SETTINGS, maxWidth: 1200 } }])));
  await expect(summary(page)).toContainText('1200 px wide');
  await expect(page.getByRole('radio', { name: 'Blog', exact: true })).toBeChecked();
});

test('deleting the selected preset in another tab moves this one to Custom', async ({ page, context }) => {
  await page.getByLabel('Max width').fill('800');
  await savePreset(page, 'Blog');
  const other = await context.newPage();
  await other.goto('/');
  await other.getByRole('radio', { name: 'Blog', exact: true }).click();
  other.once('dialog', (d) => d.accept());
  await other.getByRole('button', { name: 'Delete preset' }).click();
  await expect(page.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();
  await expect(summary(page)).toContainText('800 px wide');
});

test('a cover preset with a size cleared can be saved', async ({ page }) => {
  await selectPreset(page, 'WhatsApp / Facebook');
  await page.getByLabel('Max height').fill('');
  await savePreset(page, 'Link');
  expect(JSON.parse((await stored(page))!).presets[0].settings.fit).toBe('inside');
});

test('the panel keeps values inside what a preset can hold', async ({ page }) => {
  await page.getByRole('radio', { name: 'Target size' }).click();
  await page.getByLabel('Target size in KB').fill('200000');
  await expect(page.getByLabel('Target size in KB')).toHaveValue('100000');
  await page.getByLabel('Max width').fill('99999');
  await expect(page.getByLabel('Max width')).toHaveValue('20000');
  await savePreset(page, 'Big');
});

test('presets from a newer version are not overwritten', async ({ page }) => {
  const newer = presetFile([{ name: 'Old', settings: SETTINGS }], 2);
  await store(page, newer);
  await page.reload();
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('New');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await notice(page, 'newer version');
  await expect(page.getByRole('radio', { name: 'New', exact: true })).toHaveCount(0);
  expect(await stored(page)).toBe(newer);
});

test('entries this version cannot read survive a save and a delete', async ({ page }) => {
  const future = { name: 'Future', settings: { ...SETTINGS, lqip: 'blur' } };
  await store(page, presetFile([future]));
  await page.reload();
  await expect(page.getByRole('radio', { name: 'Future', exact: true })).toHaveCount(0);
  await savePreset(page, 'New');
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete preset' }).click();
  await expect(page.getByRole('radio', { name: 'New', exact: true })).toHaveCount(0);
  expect(JSON.parse((await stored(page))!).presets).toEqual([future]);
});

test('a failed delete says what failed', async ({ page }) => {
  await savePreset(page, 'Blog');
  await page.evaluate(() => {
    const fail = () => {
      throw new DOMException('blocked', 'QuotaExceededError');
    };
    Storage.prototype.setItem = fail;
    Storage.prototype.removeItem = fail;
  });
  page.once('dialog', (d) => d.accept());
  await page.getByRole('button', { name: 'Delete preset' }).click();
  await notice(page, "Couldn't update your saved presets");
  await expect(page.getByRole('radio', { name: 'Blog', exact: true })).toBeChecked();
});

test('preset messages show next to the controls on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 640 });
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('Blog');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Saved "Blog"' })).toBeInViewport();

  await page.getByLabel('Presets file').setInputFiles(file('not json'));
  const error = page.getByRole('status').filter({ hasText: 'Nothing imported.' });
  await expect(error).toBeInViewport();
  await error.getByRole('button', { name: 'Dismiss message' }).click();
  await expect(error).toHaveCount(0);
});

/** Records what is copied, as the real clipboard can't be read back in every browser. */
const fakeClipboard = (page: Page, works = true) =>
  page.evaluate((works) => {
    navigator.clipboard.writeText = async (text) => {
      if (!works) throw new DOMException('denied', 'NotAllowedError');
      Object.assign(window, { copied: text });
    };
  }, works);

test('a copied link opens the same settings, which can be changed, and stores nothing', async ({ page, context, baseURL }) => {
  await fakeClipboard(page);
  await page.getByLabel('Max width').fill('800');
  await page.getByLabel('Output format').selectOption('avif');
  await page.getByRole('radio', { name: 'Fixed', exact: true }).click();
  await page.getByLabel('Quality', { exact: true }).fill('45');
  await page.getByLabel('File name suffix').fill('-web');
  await page.getByRole('button', { name: 'Copy link to settings' }).click();
  await notice(page, 'Link copied.');
  const link = await page.evaluate(() => (window as unknown as { copied: string }).copied);
  expect(link.startsWith(`${baseURL}/?preset=custom&`)).toBe(true);

  const other = await context.newPage();
  await other.goto(link);
  await expect(other.getByRole('radio', { name: 'Custom', exact: true })).toBeChecked();
  await expect(summary(other)).toContainText('800 px wide · AVIF · quality 45');
  await expect(other.getByLabel('File name suffix')).toHaveValue('-web');
  expect(await stored(other)).toBeNull();

  // Only the quality mode in use, and what's added to the end counts.
  expect(link).not.toMatch(/target-kb|ssim-target/);
  await other.goto(`${link}&quality=60`);
  await expect(summary(other)).toContainText('800 px wide · AVIF · quality 60');
  await other.goto(`${link}&quality=5`);
  await expect(other.getByText("Some settings in this link can't be used: quality.")).toBeInViewport();

  // Not pinned, unlike the settings of an embed.
  await selectPreset(other, 'Thumbnail');
  await expect(summary(other)).toContainText('600 px wide · Auto (WebP) · smart quality');
});

test('a link shows up in Simple too, and encodes with its settings', async ({ page }) => {
  await page.goto('/?preset=content&max-width=200&utm_source=news');
  await addQuickFiles(page, ['landscape.jpg']);
  expect((await output(page, 'landscape.jpg')).width).toBe(200);
  await page.getByRole('radio', { name: 'Simple', exact: true }).click();
  await expect(page.getByText('Custom settings: 200 px wide')).toBeVisible();
});

test('a link with mistakes says which settings it ignored, not what they said', async ({ page }) => {
  await page.goto('/?preset=Visit+evil.example&max-width=800&quality=high');
  const message = page.getByText("Some settings in this link can't be used: preset, quality.");
  await expect(message).toBeInViewport();
  await expect(page.getByText('evil.example')).toHaveCount(0);
  await expect(summary(page)).toContainText('800 px wide');

  await message.getByRole('button', { name: 'Dismiss message' }).focus();
  await page.keyboard.press('Enter');
  await expect(message).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'App', exact: true })).toBeFocused();
});

test('a link that cannot be copied is shown instead, and fits on a phone', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await fakeClipboard(page, false);
  await page.getByLabel('File name suffix').fill('x'.repeat(40));
  await page.getByRole('button', { name: 'Copy link to settings' }).click();
  await notice(page, "Couldn't copy the link. Here it is: http");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

// The `guard` fixture also fails these on any script error, CSP violation or request to another site.
test('a hostile link adds no markup to the page, or to the HTML people copy to their site', async ({ page }) => {
  const markup = `"><img src=x onerror="pwned=1"><script>pwned=1</script>`;
  const elements = () => page.evaluate(() => [document.scripts.length, document.querySelectorAll('img[src=x], [onerror]').length]);
  const before = await elements();

  const names = ['preset', 'max-width', 'format', 'mode', 'quality', 'min-aspect', 'suffix', 'srcset-fallback'];
  await page.goto(`/?${new URLSearchParams([...names.map((n) => [n, markup]), ['srcset-widths', '200'], ['srcset-sizes', markup]])}#${encodeURIComponent(markup)}`);
  await expect(page.getByText(/^Some settings in this link can't be used: preset, /)).toBeVisible();
  expect(await elements()).toEqual(before);

  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await page.getByText('HTML', { exact: true }).click();
  const html = await page.getByLabel('HTML for landscape.jpg').inputValue();
  // As another site's page would read it.
  const pasted = await page.evaluate((h) => {
    const all = [...new DOMParser().parseFromString(h, 'text/html').body.querySelectorAll('*')];
    return all.map((el) => ({ tag: el.tagName, attributes: el.getAttributeNames(), sizes: el.getAttribute('sizes') }));
  }, html);
  expect(pasted).toEqual([{ tag: 'IMG', attributes: ['src', 'srcset', 'sizes', 'width', 'height', 'alt', 'loading', 'decoding'], sizes: markup }]);
  expect(await elements()).toEqual(before);
  expect(await page.evaluate(() => 'pwned' in window)).toBe(false);
});

test('a link cannot make the site hand images to another page, or be framed by one', async ({ page, request }) => {
  // What these do in the embed.
  const url = '/?preset=og&origin=https://evil.example&embed=1&theme=dark';
  await page.goto(url);
  await expect(page.getByText('Your images are never uploaded.')).toBeVisible();
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await expect(page.getByRole('button', { name: /^Use \d/ })).toHaveCount(0);
  expect((await request.get(url)).headers()['content-security-policy']).toContain("frame-ancestors 'self'");
});
