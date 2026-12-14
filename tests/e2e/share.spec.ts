import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import { addFiles, addQuickFiles, expect, fixture, output, quick, row, test } from './helpers.ts';

/** Stands in for the share sheet. The user shares or closes it, or the browser refuses: 'share', 'close' or 'fail'. 'stuck' is a
 * device that never says the sheet is done. */
const fakeShare = (mode: string) => {
  const shared: { name: string; type: string; size: number }[][] = [];
  Object.assign(window, { shared });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d: { files?: File[] }) => !!d.files?.length });
  Object.defineProperty(navigator, 'share', {
    configurable: true,
    value: async (d: { files: File[] }) => {
      if (mode === 'close') throw new DOMException('Share canceled', 'AbortError');
      if (mode === 'stuck') {
        if (shared.length) throw new DOMException('An earlier share has not yet completed.', 'InvalidStateError');
        shared.push([]);
        return new Promise<void>(() => {});
      }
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
const open = async (page: Page, names = ['landscape.jpg'], add = addQuickFiles) => {
  await page.goto('/');
  await add(page, names);
  for (const n of names) if (n !== 'corrupt.jpg') await output(page, n);
};

test('Copy puts a PNG on the clipboard and says so', async ({ page }) => {
  await page.addInitScript(fakeClipboard, false);
  await open(page);
  const copy = page.getByRole('button', { name: 'Copy landscape.webp as PNG' });
  await copy.click();
  // Its name follows its text, or voice control couldn't find it.
  await expect(page.getByRole('button', { name: 'Copied as PNG: landscape.webp' })).toHaveText('Copied as PNG');
  await expect(outcome(page)).toHaveText('Copied as PNG.');
  expect(await page.evaluate(() => (window as unknown as { copied: unknown }).copied)).toEqual({ types: ['image/png'], width: 480, height: 320 });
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
  expect(size).toEqual([480, 320]);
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
  await page.waitForTimeout(200);
  await expect(page.getByText("Couldn't share")).toHaveCount(0);

  await page.evaluate(fakeShare, 'fail');
  await page.getByRole('button', { name: 'Share all' }).click();
  await expect(page.getByText("Couldn't share 2 files at once. Download the ZIP instead, or share them one by one. (Permission denied)").first()).toBeVisible();
});

test('a share sheet that never reports back blocks nothing, and a second tap is no error', async ({ page }) => {
  await page.addInitScript(fakeShare, 'stuck');
  await open(page, ['landscape.jpg', 'portrait.jpg']);
  const share = page.getByRole('button', { name: 'Share landscape.webp' });
  await share.click();
  await share.click();
  await page.getByRole('button', { name: 'Share all' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all (ZIP)' }).click();
  await download;
  await expect(page.getByText("Couldn't share")).toHaveCount(0);
});

test('trying again clears the last error', async ({ page }) => {
  await page.addInitScript(fakeShare, 'fail');
  await open(page);
  const share = page.getByRole('button', { name: 'Share landscape.webp' });
  await share.click();
  await expect(page.getByText("Couldn't share: Permission denied").first()).toBeVisible();
  await page.evaluate(fakeShare, 'share');
  await share.click();
  await expect(page.getByText("Couldn't share")).toHaveCount(0);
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
  await page.setViewportSize({ width: 320, height: 700 });
  await open(page, ['landscape.jpg', 'portrait.jpg']);
  const card = (await row(page, 'landscape.jpg').boundingBox())!;
  for (const button of await row(page, 'landscape.jpg').getByRole('button').all()) {
    const box = (await button.boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(card.x);
    expect(box.x + box.width).toBeLessThanOrEqual(card.x + card.width);
  }
  await page.setViewportSize({ width: 390, height: 800 });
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
  // The header has its own, for moving between files.
  await expect(dialog.locator('footer').getByRole('status')).toHaveText('Copied as PNG.');
  await page.evaluate(fakeClipboard, true);
  await dialog.getByRole('button', { name: 'Copy landscape.webp as PNG' }).click();
  await expect(dialog.getByRole('alert')).toHaveText("Couldn't copy the image: Not allowed");
});

test('the compare view never shares a result that no longer matches the slider', async ({ page }) => {
  await page.addInitScript(fakeShare, 'share');
  await page.clock.install();
  await open(page);
  await page.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  const share = page.getByRole('dialog').getByRole('button', { name: 'Share landscape.webp' });
  await expect(share).toHaveAttribute('aria-disabled', 'false');
  // With the page's clock stopped, the new quality waits to be applied for as long as the test likes.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await page.getByRole('dialog').getByRole('slider', { name: 'Quality' }).fill('80');
  await expect(share).toHaveAttribute('aria-disabled', 'true');
  await share.dispatchEvent('click');
  expect(await shared(page)).toEqual([]);
  await page.clock.runFor(400);
  await expect(share).toHaveAttribute('aria-disabled', 'false');
  await share.click();
  expect(await shared(page)).toHaveLength(1);
});

async function report(page: Page, format: string) {
  await page.getByRole('button', { name: 'Report' }).click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: format }).click();
  const d = await download;
  return { name: d.suggestedFilename(), text: await readFile(await d.path(), 'utf8') };
}

test('the report lists every file, as CSV or JSON', async ({ page }) => {
  await open(page, ['landscape.jpg', 'corrupt.jpg'], addFiles);
  await expect(row(page, 'corrupt.jpg').locator('.text-danger')).toBeVisible();
  const csv = await report(page, 'CSV');
  expect(csv.name).toBe('minaf-report.csv');
  expect(csv.text).toMatch(/\r\n"landscape\.jpg","done",\d+,2400,1600,"landscape\.webp","webp",\d+,[\d.]+,1600,1067,/);
  expect(csv.text).toMatch(/\r\n"corrupt\.jpg","failed",20004,/);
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
  // Not with Tab: Safari on a Mac skips buttons unless told otherwise.
  await menu.getByRole('button', { name: 'CSV' }).focus();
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

test('Cancel right after a settings change keeps the reason of files that had failed', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await addFiles(page, ['corrupt.jpg', 'landscape.jpg']);
  await output(page, 'landscape.jpg');
  const error = row(page, 'corrupt.jpg').locator('.text-danger');
  const reason = (await error.innerText()).trim();
  // With the page's clock stopped, the change stays waiting however slow the machine is.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['portrait.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.clock.runFor(700);
  await expect(row(page, 'landscape.jpg')).toContainText('Cancelled.');
  await expect(error).toHaveText(reason);
});

test('Download all keeps the focus while a settings change re-encodes everything', async ({ page }) => {
  await open(page, ['landscape.jpg'], addFiles);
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
  await input.setInputFiles(quick('landscape.jpg'));
  const use = page.getByRole('button', { name: /^Use \d images?$/ });
  await expect(use).toHaveAttribute('aria-disabled', 'false');
  await use.focus();
  await input.setInputFiles(quick('portrait.jpg'));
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
