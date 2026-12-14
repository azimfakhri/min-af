import type { Page } from '@playwright/test';
import { addQuickFiles, expect, output, quick, row, test } from './helpers.ts';

const dialog = (page: Page) => page.getByRole('dialog');
const title = (page: Page) => dialog(page).getByRole('heading');
const button = (page: Page, name: string) => dialog(page).getByRole('button', { name, exact: true });
const backdrop = (page: Page) => dialog(page).getByRole('radiogroup', { name: 'Backdrop' });
const original = (page: Page) => dialog(page).locator('canvas:not(.invisible)');

async function compare(page: Page, names: string[], first = names[0]) {
  await page.goto('/');
  await addQuickFiles(page, names);
  for (const n of names) if (n !== 'corrupt.jpg') await output(page, n);
  await page.getByRole('button', { name: `Compare ${first}` }).click();
  await expect(original(page)).toBeVisible();
}

test('Next and Previous move through the finished files and stop at the ends', async ({ page }) => {
  await compare(page, ['landscape.jpg', 'corrupt.jpg', 'logo-transparent.png', 'portrait.jpg']);
  const position = dialog(page).getByRole('group', { name: 'Files' });
  await expect(position).toContainText('1 of 3');
  await expect(button(page, 'Previous file')).toHaveAttribute('aria-disabled', 'true');
  await dialog(page).getByRole('radio', { name: '200%' }).click();

  // The failed file is passed over.
  await button(page, 'Next file').click();
  await expect(title(page)).toHaveText('logo-transparent.png');
  await expect(dialog(page).getByRole('status').first()).toHaveText('logo-transparent.png, 2 of 3');
  // It's the same dialog, with the same zoom and focus.
  await expect(dialog(page).getByRole('radio', { name: '200%' })).toBeChecked();
  await button(page, 'Next file').focus();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('portrait.jpg');
  await expect(position).toContainText('3 of 3');
  await expect(button(page, 'Next file')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(title(page)).toHaveText('portrait.jpg');
  await expect(button(page, 'Next file')).toHaveAttribute('aria-disabled', 'true');

  // Closing returns to the file being looked at, not the one it started from.
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Compare portrait.jpg' })).toBeFocused();
});

test('one file has nothing to move to', async ({ page }) => {
  await compare(page, ['landscape.jpg']);
  await expect(button(page, 'Next file')).toHaveCount(0);
});

test('Page Down and Page Up move between files, except where they move a slider or scroll', async ({ page }) => {
  await compare(page, ['landscape.jpg', 'portrait.jpg']);
  await page.keyboard.press('PageDown');
  await expect(title(page)).toHaveText('portrait.jpg');
  await page.keyboard.press('PageUp');
  await expect(title(page)).toHaveText('landscape.jpg');

  for (const name of ['Comparison divider position', 'Quality']) {
    const slider = dialog(page).getByRole('slider', { name });
    await slider.focus();
    const before = await slider.inputValue();
    await page.keyboard.press('PageUp');
    await expect(slider).not.toHaveValue(before);
    await page.keyboard.press('PageDown');
  }
  await dialog(page).getByRole('radio', { name: '200%' }).click();
  await dialog(page).getByRole('region', { name: 'Comparison' }).focus();
  await page.keyboard.press('PageDown');
  await expect(title(page)).toHaveText('landscape.jpg');
});

test('a quality chosen just before moving on, or closing, is applied to that file only', async ({ page }) => {
  await page.clock.install();
  await compare(page, ['landscape.jpg', 'portrait.jpg']);
  // With the page's clock stopped, the slider's delay can't end by itself.
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  const quality = dialog(page).getByRole('slider', { name: 'Quality' });
  await quality.fill('35');
  await button(page, 'Next file').click();
  await expect(title(page)).toHaveText('portrait.jpg');
  await expect(quality).not.toHaveValue('35');
  await quality.fill('37');
  await page.keyboard.press('Escape');
  await expect(row(page, 'landscape.jpg')).toContainText('custom q35');
  await expect(row(page, 'portrait.jpg')).toContainText('custom q37');
});

test('a transparent image gets a backdrop to choose, which is kept for the next one', async ({ page }) => {
  await compare(page, ['landscape.jpg', 'logo-transparent.png']);
  await expect(backdrop(page)).toHaveCount(0);
  await button(page, 'Next file').click();
  await expect(backdrop(page).getByRole('radio', { name: 'Checks' })).toBeChecked();
  const behind = dialog(page).locator('canvas').locator('xpath=..');
  await expect(behind).toHaveCSS('background-image', /conic-gradient/);
  await backdrop(page).getByRole('radio', { name: 'Light' }).click();
  await expect(behind).toHaveCSS('background-color', 'rgb(255, 255, 255)');
  await backdrop(page).getByRole('radio', { name: 'Dark' }).click();
  await expect(behind).toHaveCSS('background-color', 'rgb(26, 26, 24)');

  // The chip with the focus goes away with the transparency.
  await page.keyboard.press('PageUp');
  await expect(backdrop(page)).toHaveCount(0);
  await expect(dialog(page).getByRole('region', { name: 'Comparison' })).toBeFocused();
  await page.keyboard.press('PageDown');
  await expect(backdrop(page).getByRole('radio', { name: 'Dark' })).toBeChecked();
});

test('neither image shows through the other', async ({ page }) => {
  await compare(page, ['logo-transparent.png']);
  await dialog(page).getByRole('slider', { name: 'Comparison divider position' }).fill('30');
  await expect(dialog(page).getByRole('img', { name: 'Original' })).toHaveCSS('clip-path', 'inset(0px 70% 0px 0px)');
  await expect(dialog(page).getByRole('img', { name: 'Optimised' })).toHaveCSS('clip-path', 'inset(0px 0px 0px 30%)');
});

test('the close button stays at the top on a phone, and nothing overflows', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await compare(page, ['landscape.jpg', 'logo-transparent.png'], 'logo-transparent.png');
  await expect(backdrop(page)).toBeVisible();
  const close = (await button(page, 'Close comparison').boundingBox())!;
  const name = (await title(page).boundingBox())!;
  expect(close.x).toBeGreaterThan(name.x + name.width - 1);
  expect(Math.abs(close.y + close.height / 2 - (name.y + name.height / 2))).toBeLessThan(5);
  expect(await dialog(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
});

test('moving between files works in the web component too', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await element.locator('input[type=file][multiple]').setInputFiles([quick('landscape.jpg'), quick('portrait.jpg')]);
  await expect(element.getByRole('button', { name: /^Download (landscape|portrait)/ })).toHaveCount(2);
  await element.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  await page.keyboard.press('PageDown');
  await expect(title(page)).toHaveText('portrait.jpg');
  await expect(original(page)).toBeVisible();
});
