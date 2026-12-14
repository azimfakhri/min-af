import type { Page } from '@playwright/test';
import { addFiles, addQuickFiles, expect, output, quick, row, test } from './helpers.ts';

test.use({ startInAdvanced: false });

const chip = (page: Page, name: string) => page.getByRole('radio', { name, exact: true });
const custom = (page: Page) => page.getByText('Custom settings:');
const summary = (page: Page) => page.locator('summary', { hasText: 'Settings:' });

test('the site starts in Simple and an image goes straight through', async ({ page }) => {
  await page.goto('/');
  await expect(chip(page, 'Simple')).toBeChecked();
  await expect(chip(page, 'Website')).toBeChecked();
  await expect(chip(page, 'Balanced')).toBeChecked();
  await expect(page.getByLabel('Output format')).toBeHidden();
  await expect(chip(page, 'Web hero')).toHaveCount(0);
  await expect(custom(page)).toHaveCount(0);

  await addFiles(page, ['landscape.jpg']);
  const o = await output(page, 'landscape.jpg');
  expect(o.width).toBe(1600);
  await expect(row(page, 'landscape.jpg')).toContainText('1600×1067 · WEBP');
  await expect(row(page, 'landscape.jpg')).not.toContainText('SSIM');
});

test('the view is remembered', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await expect(page.getByLabel('Output format')).toBeVisible();
  await page.reload();
  await expect(chip(page, 'Advanced')).toBeChecked();
  await chip(page, 'Simple').click();
  await page.reload();
  await expect(chip(page, 'Simple')).toBeChecked();
});

test('switching view keeps settings and does not re-encode', async ({ page }) => {
  await page.clock.install();
  await page.goto('/');
  await chip(page, 'Instagram').click();
  // Past the settings debounce, or the preset itself would encode the file a second time.
  await page.clock.runFor(700);
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const before = await row(page, 'landscape.jpg').locator('img').getAttribute('src');

  await chip(page, 'Advanced').click();
  await expect(summary(page)).toContainText('1080×1350 crop');
  await expect(chip(page, 'Instagram post')).toBeChecked();
  await chip(page, 'Simple').click();
  await chip(page, 'Advanced').click();
  await page.clock.runFor(700);
  await expect(row(page, 'landscape.jpg')).toHaveAttribute('aria-busy', 'false');
  expect(await row(page, 'landscape.jpg').locator('img').getAttribute('src')).toBe(before);
});

test('the quality choice carries across presets', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Best quality').check();
  await expect(chip(page, 'Website')).toBeChecked();
  await chip(page, 'Instagram').click();
  await expect(chip(page, 'Best quality')).toBeChecked();
  await expect(custom(page)).toHaveCount(0);
  await chip(page, 'Advanced').click();
  await expect(chip(page, 'Max fidelity')).toBeChecked();
});

test('a form upload needs no quality choice', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Form upload').click();
  await expect(chip(page, 'Balanced')).toHaveCount(0);
});

test('settings Simple cannot show are reported, not reset', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByLabel('Max width').fill('800');
  await chip(page, 'Simple').click();
  await expect(custom(page)).toContainText('800 px wide');
  await expect(chip(page, 'Website')).not.toBeChecked();
  await expect(chip(page, 'Balanced')).toHaveCount(0);

  await page.getByRole('button', { name: 'Change in Advanced' }).click();
  await expect(page.getByLabel('Max width')).toHaveValue('800');
});

test('a preset Simple does not offer, and responsive export, are reported', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await chip(page, 'Web hero').click();
  await chip(page, 'Simple').click();
  await expect(custom(page)).toContainText('2400 px wide');
  await chip(page, 'Website').click();
  await expect(custom(page)).toHaveCount(0);

  await chip(page, 'Advanced').click();
  await page.getByRole('checkbox', { name: /Also export smaller widths/ }).check();
  await chip(page, 'Simple').click();
  await expect(custom(page)).toContainText('srcset');
});

test('saved presets work in both views', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByLabel('Max width').fill('800');
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('Blog');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await chip(page, 'Simple').click();
  await expect(chip(page, 'Blog')).toBeChecked();
  await expect(custom(page)).toHaveCount(0);
  await chip(page, 'Website').click();
  await chip(page, 'Blog').click();
  await chip(page, 'Advanced').click();
  await expect(page.getByLabel('Max width')).toHaveValue('800');
});

test('embeds start in Advanced, can ask for Simple, and leave storage alone', async ({ page }) => {
  await page.goto('/embed.html');
  await expect(chip(page, 'Advanced')).toBeChecked();
  await expect(page.getByLabel('Output format')).toBeVisible();
  await chip(page, 'Simple').click();
  await page.goto('/embed.html');
  await expect(chip(page, 'Advanced')).toBeChecked();

  await page.goto('/embed.html?view=simple');
  await expect(chip(page, 'Simple')).toBeChecked();
  expect(await page.evaluate(() => localStorage.getItem('af-image-optimizer:view'))).toBeNull();

  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await expect(element.getByRole('radio', { name: 'Advanced', exact: true })).toBeChecked();
  await element.evaluate((el) => {
    const simple = document.createElement('image-optimizer');
    simple.setAttribute('view', 'simple');
    el.replaceWith(simple);
  });
  await expect(element.getByRole('radio', { name: 'Simple', exact: true })).toBeChecked();
});

test('pinned settings are not custom in Simple, and stay applied', async ({ page }) => {
  await page.goto('/embed.html?view=simple&max-width=800');
  await expect(custom(page)).toHaveCount(0);
  await chip(page, 'Email').click();
  await expect(custom(page)).toHaveCount(0);
  await addFiles(page, ['landscape.jpg']);
  expect((await output(page, 'landscape.jpg')).width).toBe(800);
});

test('a pinned smart quality is not custom, and leaves no quality to choose', async ({ page }) => {
  await page.goto('/embed.html?view=simple&ssim-target=0.95');
  await expect(chip(page, 'Website')).toBeChecked();
  await expect(custom(page)).toHaveCount(0);
  await expect(chip(page, 'Balanced')).toHaveCount(0);
});

const SETTINGS = { fit: 'inside', format: 'auto', opaqueFormat: 'webp', mode: 'smart', quality: 80, ssimTarget: 0.98, targetKB: 200, suffix: '' };
const presetFile = (presets: unknown[]) => ({ name: 'p.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ app: 'af-image-optimizer', version: 1, presets })) });

test('changing the view attribute keeps a web component\'s images', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await element.locator('input[type=file][multiple]').setInputFiles(quick('landscape.jpg'));
  await expect(element.getByRole('listitem').filter({ hasText: 'landscape.jpg' })).toBeVisible();
  await element.evaluate((el) => el.setAttribute('view', 'simple'));
  await page.waitForTimeout(300);
  await expect(element.getByRole('listitem').filter({ hasText: 'landscape.jpg' })).toBeVisible();
});

test('an unusual quality from a preset does not carry to a built-in preset', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByLabel('Presets file').setInputFiles(presetFile([{ name: 'Low', settings: { ...SETTINGS, ssimTarget: 0.85 } }]));
  await chip(page, 'Low').click();
  await chip(page, 'Simple').click();
  await chip(page, 'Website').click();
  await expect(chip(page, 'Balanced')).toBeChecked();
});

test('a saved preset cannot take a name Simple already shows', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('Website');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await chip(page, 'Simple').click();
  await expect(chip(page, 'Website')).toHaveCount(1);
});

test('the same quality reads the same whichever view chose it', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await chip(page, 'Max fidelity').check();
  await chip(page, 'Simple').click();
  await expect(custom(page)).toHaveCount(0);
  await expect(chip(page, 'Best quality')).toBeChecked();
  await expect(chip(page, 'Website')).toBeChecked();
});

test('switching view keeps what was typed in Advanced', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByRole('button', { name: 'Save as preset' }).click();
  await page.getByLabel('Preset name').fill('Half typed');
  await chip(page, 'Simple').click();
  await chip(page, 'Advanced').click();
  await expect(page.getByLabel('Preset name')).toHaveValue('Half typed');
});

test('Advanced preset chips keep the quality choice too', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Best quality').check();
  await chip(page, 'Advanced').click();
  await chip(page, 'Web hero').click();
  await expect(chip(page, 'Max fidelity')).toBeChecked();
});

test('the per-file quality badge is in plain words in Simple', async ({ page }) => {
  await page.goto('/');
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const r = row(page, 'landscape.jpg');
  await r.getByRole('button', { name: /^Compare / }).click();
  await page.getByRole('slider', { name: 'Quality' }).fill('40');
  await expect(r).toContainText('custom quality');
  await expect(r).not.toContainText('custom q40');
});

test('an invalid view value warns', async ({ page }) => {
  const warnings: string[] = [];
  page.on('console', (m) => {
    if (m.type() === 'warning') warnings.push(m.text());
  });
  await page.goto('/embed.html?view=basic');
  await expect(chip(page, 'Advanced')).toBeChecked();
  expect(warnings.join(' ')).toContain('view');

  await page.goto('/examples/web-component.html');
  warnings.length = 0;
  await page.evaluate(() => {
    const el = document.createElement('image-optimizer');
    el.setAttribute('view', 'Simple');
    document.body.append(el);
  });
  await expect.poll(() => warnings.join(' ')).toContain('view');
});

test('a preset already saved under a Simple name still loads, labelled as saved', async ({ page }) => {
  await page.goto('/');
  await page.evaluate((v) => localStorage.setItem('af-image-optimizer:presets', v), presetFile([{ name: 'Website', settings: { ...SETTINGS, maxWidth: 800 } }]).buffer.toString());
  await page.reload();
  await expect(chip(page, 'Website')).toHaveCount(1);
  await chip(page, 'Website (saved)').click();
  await chip(page, 'Advanced').click();
  await expect(page.getByLabel('Max width')).toHaveValue('800');
});

test('changing the quality of a saved preset is an edit', async ({ page }) => {
  await page.goto('/');
  await chip(page, 'Advanced').click();
  await page.getByLabel('Presets file').setInputFiles(presetFile([{ name: 'Blog', settings: SETTINGS }]));
  await chip(page, 'Blog').click();
  await chip(page, 'Max fidelity').check();
  await expect(chip(page, 'Custom')).toBeChecked();
});
