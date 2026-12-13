import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { addFiles, expect, fixture, output, row, test } from './helpers.ts';

/** Stands in for the share sheet. The user shares or closes it, or the browser refuses: 'share', 'close' or 'fail'. */
const fakeShare = (mode: string) => {
  const shared: { name: string; type: string; size: number }[][] = [];
  Object.assign(window, { shared });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: { files?: File[] }) => !!d.files?.length });
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async (d: { files: File[] }) => {
      if (mode === 'close') throw new DOMException('Share canceled', 'AbortError');
      if (mode === 'fail') throw new DOMException('Permission denied', 'NotAllowedError');
      shared.push(d.files.map((f) => ({ name: f.name, type: f.type, size: f.size })));
    },
  });
};
const noShare = () => {
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: undefined });
  Object.defineProperty(navigator, 'share', { configurable: true, value: undefined });
};
const shared = (page: Page) => page.evaluate(() => (window as unknown as { shared: { name: string; type: string; size: number }[][] }).shared);

/** Records what is copied, as the real clipboard can't be read back in every browser. */
const fakeClipboard = (fail: boolean) => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: {
      write: async ([item]: ClipboardItem[]) => {
        if (fail) throw new DOMException('Not allowed', 'NotAllowedError');
        const bmp = await createImageBitmap(await item.getType('image/png'));
        Object.assign(window, { copied: { types: [...item.types], width: bmp.width, height: bmp.height } });
      },
    },
  });
};
const outcome = (page: Page) => page.locator('.sr-only > [role=status]').nth(1);
const open = async (page: Page, names = ['landscape.jpg']) => {
  await page.goto('/');
  await addFiles(page, names);
  for (const n of names) if (n !== 'corrupt.jpg') await output(page, n);
};

test('Copy puts a PNG on the clipboard and says so', async ({ page }) => {
  await page.addInitScript(fakeClipboard, false);
  await open(page);
  const copy = page.getByRole('button', { name: 'Copy landscape.webp as PNG' });
  await copy.click();
  await expect(copy).toHaveText('Copied as PNG');
  await expect(outcome(page)).toHaveText('Copied as PNG.');
  expect(await page.evaluate(() => (window as unknown as { copied: unknown }).copied)).toEqual({ types: ['image/png'], width: 1600, height: 1067 });
  await expect(copy).toHaveText('Copy');
});

test('Copy works with the real clipboard', async ({ page, context, browserName }) => {
  test.skip(browserName !== 'chromium', 'Only Chromium lets a test read the clipboard');
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await open(page);
  await page.getByRole('button', { name: 'Copy landscape.webp as PNG' }).click();
  await expect(outcome(page)).toHaveText('Copied as PNG.');
  const size = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read();
    const bmp = await createImageBitmap(await item.getType('image/png'));
    return [bmp.width, bmp.height];
  });
  expect(size).toEqual([1600, 1067]);
});

test('a failed copy says so', async ({ page }) => {
  await page.addInitScript(fakeClipboard, true);
  await open(page);
  await page.getByRole('button', { name: 'Copy landscape.webp as PNG' }).click();
  await expect(page.locator('p', { hasText: "Couldn't copy the image: Not allowed" }).first()).toBeVisible();
});

test('Share hands over the optimised file', async ({ page }) => {
  await page.addInitScript(fakeShare, 'share');
  await open(page);
  // One image has its own button, so there's no Share all.
  await expect(page.getByRole('button', { name: 'Share all' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Share landscape.webp' }).click();
  const { size } = await output(page, 'landscape.jpg');
  expect(await shared(page)).toEqual([[{ name: 'landscape.webp', type: 'image/webp', size }]]);
});

test('Share all hands over every finished file', async ({ page }) => {
  await page.addInitScript(fakeShare, 'share');
  await open(page, ['landscape.jpg', 'portrait.jpg', 'corrupt.jpg']);
  await page.getByRole('button', { name: 'Share all' }).click();
  expect((await shared(page)).map((files) => files.map((f) => f.name))).toEqual([['landscape.webp', 'portrait.webp']]);
});

test('closing the share sheet is not an error, but a refusal is', async ({ page }) => {
  await page.addInitScript(fakeShare, 'close');
  await open(page, ['landscape.jpg', 'portrait.jpg']);
  await page.getByRole('button', { name: 'Share landscape.webp' }).click();
  await page.getByRole('button', { name: 'Share all' }).click();
  await expect(page.getByRole('button', { name: 'Share all' })).toHaveAttribute('aria-disabled', 'false');
  await expect(page.getByText("Couldn't share")).toHaveCount(0);

  await page.evaluate(fakeShare, 'fail');
  await page.getByRole('button', { name: 'Share all' }).click();
  await expect(page.getByText("Couldn't share 2 files at once: Permission denied Download the ZIP instead").first()).toBeVisible();
});

test('no Share buttons where the browser can’t share files', async ({ page }) => {
  await page.addInitScript(noShare);
  await open(page, ['landscape.jpg', 'portrait.jpg']);
  await expect(page.getByRole('button', { name: /^Share/ })).toHaveCount(0);
});

test('embeds get neither Copy, Share nor Report', async ({ page }) => {
  await page.addInitScript(fakeShare, 'share');
  for (const path of ['/embed', '/examples/web-component.html']) {
    await page.goto(path);
    await page.locator('input[type=file][multiple]').setInputFiles(['landscape.jpg', 'portrait.jpg'].map(fixture));
    await expect(page.getByRole('button', { name: /^Download / })).toHaveCount(path === '/embed' ? 3 : 2);
    await expect(page.getByRole('button', { name: /^(Copy|Share|Report)/ })).toHaveCount(0);
  }
});

test('phones show Share but not Copy in the row, and nothing overflows', async ({ page }) => {
  await page.addInitScript(fakeShare, 'share');
  await page.setViewportSize({ width: 390, height: 800 });
  await open(page, ['landscape.jpg', 'portrait.jpg']);
  await expect(page.getByRole('button', { name: 'Share landscape.webp' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Copy landscape.webp as PNG' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  await expect(page.getByRole('dialog').getByRole('button', { name: 'Copy landscape.webp as PNG' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('Copy in the compare view answers inside the dialog', async ({ page }) => {
  await page.addInitScript(fakeClipboard, false);
  await open(page);
  await page.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Copy landscape.webp as PNG' }).click();
  await expect(dialog.getByRole('status')).toHaveText('Copied as PNG.');
  await page.evaluate(fakeClipboard, true);
  await dialog.getByRole('button', { name: 'Copy landscape.webp as PNG' }).click();
  await expect(dialog.getByRole('alert')).toHaveText("Couldn't copy the image: Not allowed");
});

async function report(page: Page, format: string) {
  await page.getByRole('button', { name: 'Report' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: format }).click();
  const d = await download;
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') };
}

test('the report lists every file, as CSV or JSON', async ({ page }) => {
  await open(page, ['landscape.jpg', 'corrupt.jpg']);
  await expect(row(page, 'corrupt.jpg').locator('.text-danger')).toBeVisible();
  const csv = await report(page, 'CSV');
  expect(csv.name).toBe('minaf-report.csv');
  expect(csv.text).toMatch(/\r\nlandscape\.jpg,done,\d+,2400,1600,landscape\.webp,webp,\d+,[\d.]+,1600,1067,/);
  expect(csv.text).toMatch(/\r\ncorrupt\.jpg,failed,20004,/);
  await expect(page.getByRole('button', { name: 'Report' })).toBeFocused();
  await expect(page.getByRole('group', { name: 'Report format' })).toHaveCount(0);

  const json = await report(page, 'JSON');
  expect(json.name).toBe('minaf-report.json');
  expect(JSON.parse(json.text).totals).toMatchObject({ done: 1, failed: 1 });
});

test('the report menu closes with Escape or a click outside, and is only in Advanced', async ({ page }) => {
  await open(page);
  const button = page.getByRole('button', { name: 'Report' });
  const menu = page.getByRole('group', { name: 'Report format' });
  await button.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await expect(menu.getByRole('button', { name: 'CSV' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();
  await button.click();
  await expect(menu).toBeVisible();
  await page.getByText('Drop images or folders here').click();
  await expect(menu).toHaveCount(0);
  await page.getByRole('radio', { name: 'Simple', exact: true }).click();
  await expect(button).toHaveCount(0);
});

// Left over from the accessibility audit (#57).
test('Cancel right after a settings change stops the batch', async ({ page }) => {
  await page.goto('/');
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg', 'portrait.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.waitForTimeout(700); // Past the settings debounce.
  for (const name of ['landscape.jpg', 'portrait.jpg']) await expect(row(page, name)).toContainText('Cancelled.');
  await page.getByRole('button', { name: 'Retry landscape.jpg' }).click();
  expect((await output(page, 'landscape.jpg')).type).toBe('image/avif');
});

test('Download all keeps the focus while a settings change re-encodes everything', async ({ page }) => {
  await open(page);
  const zip = page.getByRole('button', { name: 'Download all (ZIP)' });
  // Slow enough to see the button while nothing is done.
  await page.getByLabel('Output format').selectOption('avif');
  await zip.focus();
  await expect(zip).toHaveAttribute('aria-disabled', 'true');
  await page.keyboard.press('Enter');
  await expect(zip).toHaveAttribute('aria-disabled', 'false');
  await expect(zip).toBeFocused();
});

test('"Use images" in the web component keeps the focus when files are added', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  const input = page.locator('image-optimizer input[type=file][multiple]');
  await input.setInputFiles(fixture('landscape.jpg'));
  const use = page.getByRole('button', { name: /^Use \d images?$/ });
  await expect(use).toHaveAttribute('aria-disabled', 'false');
  await use.focus();
  await input.setInputFiles(fixture('portrait.jpg'));
  await expect(use).toHaveText('Use 2 images');
  await expect(use).toHaveAttribute('aria-disabled', 'false');
  await expect(use).toBeFocused();
});

test('the install steps hand over the focus when the app gets installed', async ({ page }) => {
  await page.goto('/');
  const steps = page.locator('summary', { hasText: 'Install app' });
  await steps.focus();
  await page.evaluate(() => dispatchEvent(new Event('appinstalled')));
  // Only the production build listens for this, which is what these tests run against.
  await expect(steps).toHaveCount(0);
  await expect(page.getByRole('group', { name: 'App', exact: true })).toBeFocused();
});
