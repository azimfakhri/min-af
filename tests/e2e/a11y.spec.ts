import type { Locator, Page } from '@playwright/test';
import { addFiles, expect, fixture, output, row, test } from './helpers.ts';

/** What `npm run test:a11y` (Pa11y) can't check: keyboard behaviour, focus and announcements. */

const radio = (scope: Page | Locator, name: string) => scope.getByRole('radio', { name, exact: true });
const choose = (scope: Page | Locator) => scope.getByRole('button', { name: 'Choose images' });

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('chips are one Tab stop, and arrow keys, Home and End move and select', async ({ page }) => {
  const presets = page.getByRole('radiogroup', { name: 'Preset' });
  await expect(presets.locator('[tabindex="0"]')).toHaveCount(1);
  await expect(radio(page, 'Content image')).toHaveAttribute('tabindex', '0');

  await radio(page, 'Content image').focus();
  await page.keyboard.press('ArrowRight');
  await expect(radio(page, 'Thumbnail')).toBeFocused();
  await expect(radio(page, 'Thumbnail')).toBeChecked();
  await expect(radio(page, 'Content image')).toHaveAttribute('tabindex', '-1');
  await page.keyboard.press('Home');
  await expect(radio(page, 'Web hero')).toBeChecked();
  await page.keyboard.press('ArrowLeft');
  await expect(radio(page, 'Custom')).toBeFocused();
  await expect(radio(page, 'Custom')).toBeChecked();
  await page.keyboard.press('ArrowDown');
  await expect(radio(page, 'Web hero')).toBeChecked();
  await page.keyboard.press('End');
  await expect(radio(page, 'Custom')).toBeChecked();
});

test('chips can be reached when none is selected', async ({ page }) => {
  // Simple has no chip for a preset that only Advanced shows.
  await radio(page, 'Web hero').click();
  await radio(page, 'Simple').click();
  const presets = page.getByRole('radiogroup', { name: 'Preset' });
  await expect(presets.getByRole('radio', { checked: true })).toHaveCount(0);
  await expect(presets.getByRole('radio').first()).toHaveAttribute('tabindex', '0');

  await page.getByRole('button', { name: 'Change in Advanced' }).focus();
  await page.keyboard.press('Enter');
  await expect(radio(page, 'Advanced')).toBeFocused();
  await expect(radio(page, 'Advanced')).toBeChecked();
});

test('removing and clearing files keeps the focus nearby', async ({ page }) => {
  await addFiles(page, ['landscape.jpg', 'portrait.jpg', 'corrupt.jpg']);
  await output(page, 'landscape.jpg');
  await output(page, 'portrait.jpg');
  const remove = (name: string) => page.getByRole('button', { name: `Remove ${name}` });

  await remove('landscape.jpg').focus();
  await page.keyboard.press('Enter');
  await expect(remove('landscape.jpg')).toHaveCount(0);
  await expect(remove('portrait.jpg')).toBeFocused();
  // The last row has no next one, so the focus goes to the one before.
  await remove('corrupt.jpg').focus();
  await page.keyboard.press('Enter');
  await expect(remove('portrait.jpg')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(choose(page)).toBeFocused();

  await addFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await page.getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(choose(page)).toBeFocused();
});

test('Retry names its file and leaves the focus on the row', async ({ page }) => {
  await addFiles(page, ['corrupt.jpg']);
  const retry = page.getByRole('button', { name: 'Retry corrupt.jpg' });
  await retry.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Remove corrupt.jpg' })).toBeFocused();
});

async function compareWithKeyboard(page: Page, scope: Page | Locator, file: string) {
  const open = scope.getByRole('button', { name: `Compare ${file}` });
  await open.focus();
  await page.keyboard.press('Enter');
  const dialog = scope.getByRole('dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('img', { name: 'Original' })).toBeVisible();

  const divider = dialog.getByRole('slider', { name: 'Comparison divider position' });
  await divider.focus();
  await page.keyboard.press('ArrowRight');
  await expect(divider).toHaveValue('51');
  await expect(divider).toHaveAttribute('aria-valuetext', '51% original');
  // The slider itself is invisible, so the line shows the focus.
  await expect(divider.locator('xpath=following-sibling::div[1]')).toHaveCSS('outline-style', 'solid');

  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(open).toBeFocused();
}

test('the compare dialog works from the keyboard and returns the focus', async ({ page }) => {
  await addFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await compareWithKeyboard(page, page, 'landscape.jpg');
});

test('the same in the web component', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await element.locator('input[type=file][multiple]').setInputFiles(fixture('landscape.jpg'));
  await expect(element.getByRole('button', { name: 'Download landscape' })).toBeVisible();
  await compareWithKeyboard(page, element, 'landscape.jpg');
});

test('the result is announced once, with failures', async ({ page }) => {
  // Present before there is anything to say, or screen readers may miss the first message.
  const status = page.getByRole('status').first();
  await expect(status).toHaveText('');
  await status.evaluate((el) => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    new MutationObserver(() => el.textContent && said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await addFiles(page, ['landscape.jpg', 'portrait.jpg', 'corrupt.jpg']);
  await expect(status).toHaveText(/^2 of 3 done, 1 failed\. .+ reduced to .+$/);
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
  expect(said.filter((s) => s.startsWith('2 of 3 done, 1 failed')).length).toBe(1);
});

test('a cancelled file is not counted as failed', async ({ page }) => {
  await page.getByLabel('Output format').selectOption('avif');
  await addFiles(page, ['landscape.jpg', 'portrait.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(row(page, 'portrait.jpg')).toContainText('Cancelled.');
  await expect(page.getByText(/\d failed/)).toHaveCount(0);
});

test('the srcset width error belongs to its field', async ({ page }) => {
  await page.getByLabel('Also export smaller widths').check();
  const widths = page.getByLabel('Srcset widths');
  await widths.fill('abc');
  await expect(widths).toHaveAccessibleDescription(/^Enter up to/);
});

test('saving a preset returns the focus', async ({ page }) => {
  await page.getByRole('button', { name: 'Save as preset' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Preset name')).toBeFocused();
  await page.keyboard.type('Blog');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Save as preset' })).toBeFocused();
});
