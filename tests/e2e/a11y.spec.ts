import type { Locator, Page } from '@playwright/test';
import { addFiles, addQuickFiles, expect, output, quick, row, test } from './helpers.ts';

/** What `npm run test:a11y` (Pa11y) can't check: keyboard behaviour, focus and announcements. */

const radio = (scope: Page | Locator, name: string) => scope.getByRole('radio', { name, exact: true });
/** Announcer's live regions: file progress, then zipping and saving, then notices. */
const announcer = (page: Page, index: number) => page.locator('.sr-only > [role=status]').nth(index);
const group = (page: Page, name: string) => page.getByRole('group', { name, exact: true });

/** AVIF, so a batch is still running when Cancel is pressed. */
async function slowFormat(page: Page) {
  await page.getByLabel('Output format').selectOption('avif');
  // Past the settings debounce, which re-encodes every file and so would start cancelled ones again.
  await page.waitForTimeout(500);
}

test.beforeEach(async ({ page }) => {
  await page.goto('/');
});

test('preset chips are one Tab stop, arrows move, and Enter or Space selects', async ({ page }) => {
  const presets = page.getByRole('radiogroup', { name: 'Preset' });
  await expect(presets.locator('[tabindex="0"]')).toHaveCount(1);
  await expect(radio(page, 'Content image')).toHaveAttribute('tabindex', '0');

  await radio(page, 'Content image').focus();
  await page.keyboard.press('ArrowRight');
  await expect(radio(page, 'Thumbnail')).toBeFocused();
  await expect(radio(page, 'Thumbnail')).not.toBeChecked();
  await expect(presets.locator('[tabindex="0"]')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(radio(page, 'Thumbnail')).toBeChecked();
  await page.keyboard.press('Home');
  await expect(radio(page, 'Web hero')).toBeFocused();
  await page.keyboard.press('ArrowLeft');
  await expect(radio(page, 'Custom')).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(radio(page, 'Web hero')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(radio(page, 'Web hero')).toBeChecked();
  await page.keyboard.press('End');
  await expect(radio(page, 'Custom')).toBeFocused();

  // Leaving without choosing: the selected chip is the way back in.
  await radio(page, 'Custom').blur();
  await expect(radio(page, 'Web hero')).toHaveAttribute('tabindex', '0');
});

test('arrow keys on the presets never discard edited settings', async ({ page }) => {
  await page.getByLabel('Max width').fill('1234');
  await expect(radio(page, 'Custom')).toBeChecked();
  await radio(page, 'Custom').focus();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(radio(page, 'Custom')).toBeFocused();
  await expect(page.getByLabel('Max width')).toHaveValue('1234');
});

test('arrow keys switch the view at once, as that changes no settings', async ({ page }) => {
  await radio(page, 'Advanced').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(radio(page, 'Simple')).toBeFocused();
  await expect(radio(page, 'Simple')).toBeChecked();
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
  await addQuickFiles(page, ['landscape.jpg', 'portrait.jpg', 'corrupt.jpg']);
  await output(page, 'landscape.jpg');
  await output(page, 'portrait.jpg');
  const remove = (name: string) => page.getByRole('button', { name: `Remove ${name}` });

  await remove('landscape.jpg').focus();
  await page.keyboard.press('Enter');
  await expect(row(page, 'landscape.jpg')).toHaveCount(0);
  await expect(row(page, 'portrait.jpg')).toBeFocused();
  // A second or held Enter does nothing.
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem')).toHaveCount(2);
  // The last row has no next one, so the focus goes to the one before.
  await remove('corrupt.jpg').focus();
  await page.keyboard.press('Enter');
  await expect(row(page, 'portrait.jpg')).toBeFocused();
  await remove('portrait.jpg').focus();
  await page.keyboard.press('Enter');
  await expect(group(page, 'Add images')).toBeFocused();

  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await page.getByRole('button', { name: 'Clear' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('listitem')).toHaveCount(0);
  await expect(group(page, 'Add images')).toBeFocused();
});

test('Retry names its file, and pressing Enter twice does not remove it', async ({ page }) => {
  await addQuickFiles(page, ['corrupt.jpg']);
  await page.getByRole('button', { name: 'Retry corrupt.jpg' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(row(page, 'corrupt.jpg')).toBeFocused();
  await expect(page.getByRole('button', { name: 'Retry corrupt.jpg' })).toBeVisible();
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
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await compareWithKeyboard(page, page, 'landscape.jpg');
});

test('the same in the web component', async ({ page }) => {
  await page.goto('/examples/web-component.html');
  const element = page.locator('image-optimizer');
  await element.locator('input[type=file][multiple]').setInputFiles(quick('landscape.jpg'));
  await expect(element.getByRole('button', { name: 'Download landscape' })).toBeVisible();
  await compareWithKeyboard(page, element, 'landscape.jpg');
});

test('changing the quality in the compare dialog keeps the focus, there and after closing', async ({ page }) => {
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await page.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  const dialog = page.getByRole('dialog');
  const quality = dialog.getByRole('slider', { name: 'Quality' });
  const reset = dialog.getByRole('button', { name: 'Reset to preset' });
  await quality.focus();
  await page.keyboard.press('ArrowRight');
  await reset.focus();
  await page.keyboard.press('Enter');
  await expect(reset).toHaveCount(0);
  await expect(quality).toBeFocused();

  await page.keyboard.press('ArrowRight');
  await expect(reset).toBeVisible();
  await expect(dialog).not.toContainText('re-encoding');
  await page.keyboard.press('Escape');
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Compare landscape.jpg' })).toBeFocused();
});

test('the result is announced once, with failures', async ({ page }) => {
  // Present before there is anything to say, or screen readers may miss the first message.
  const status = announcer(page, 0);
  await expect(status).toHaveText('');
  await status.evaluate((el) => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    new MutationObserver(() => el.textContent && said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
  await addQuickFiles(page, ['landscape.jpg', 'portrait.jpg', 'corrupt.jpg']);
  await expect(status).toHaveText(/^2 of 3 done, 1 failed\. .+ reduced to .+$/);
  const said = await page.evaluate(() => (window as unknown as { said: string[] }).said);
  expect(said.filter((s) => s.startsWith('2 of 3 done, 1 failed')).length).toBe(1);
});

test('a cancelled file is not counted as failed', async ({ page }) => {
  await slowFormat(page);
  await addFiles(page, ['landscape.jpg', 'portrait.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(row(page, 'portrait.jpg')).toContainText('Cancelled.');
  await expect(page.getByText(/\d failed/)).toHaveCount(0);
});

test('the srcset width error belongs to its field, and is read out only on leaving it', async ({ page }) => {
  await page.getByLabel('Also export smaller widths').check();
  const widths = page.getByLabel('Srcset widths');
  const alert = page.getByRole('alert');
  await widths.fill('abc');
  await expect(widths).toHaveAccessibleDescription(/^Enter up to/);
  await expect(alert).toHaveText('');
  await widths.blur();
  await expect(alert).toHaveText(/^Enter up to/);
  await widths.fill('600, 1200');
  await expect(alert).toHaveText('');
});

test('zipping is announced, and so is the result', async ({ page }) => {
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const status = announcer(page, 1);
  await status.evaluate((el) => {
    const said: string[] = ((window as unknown as { said: string[] }).said = []);
    new MutationObserver(() => el.textContent && said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
  });
  // A ZIP that's ready at once only needs its result read, so make this one take a moment.
  await page.evaluate(() => {
    const read = Blob.prototype.arrayBuffer;
    Blob.prototype.arrayBuffer = async function () {
      await new Promise((done) => setTimeout(done, 300));
      return read.call(this);
    };
  });
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download all (ZIP)' }).click();
  await download;
  await expect(status).toHaveText('ZIP ready.');
  expect(await page.evaluate(() => (window as unknown as { said: string[] }).said)).toEqual(['Zipping…', 'ZIP ready.']);
});

test('saving a preset keeps the focus nearby, and more Enters do nothing', async ({ page }) => {
  await page.getByRole('button', { name: 'Save as preset' }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Preset name')).toBeFocused();
  await page.keyboard.type('Blog');
  await page.keyboard.press('Enter');
  await expect(group(page, 'Saved presets')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByLabel('Preset name')).toHaveCount(0);
  await expect(group(page, 'Saved presets')).toContainText('Saved "Blog"');
});

test('preset messages have a live region ready, and dismissing one keeps the focus nearby', async ({ page }) => {
  await page.getByRole('button', { name: 'Save as preset' }).click();
  const name = page.getByLabel('Preset name');
  await name.fill('Thumbnail');
  const region = page.locator('form + * ~ [role=status]');
  await expect(region).toHaveText('');
  await page.keyboard.press('Enter');
  await expect(region).toContainText('built-in');
  await region.getByRole('button', { name: 'Dismiss message' }).focus();
  await page.keyboard.press('Enter');
  await expect(region).toHaveText('');
  await expect(group(page, 'Saved presets')).toBeFocused();
});

/** A folder to save to, where writing a file takes until `finishSave()` is called. */
const slowFolder = () => {
  const folder = {
    kind: 'directory',
    getDirectoryHandle: async () => folder,
    getFileHandle: async (name: string, options?: { create?: boolean }) => {
      if (!options?.create) throw new DOMException('Not there', 'NotFoundError');
      const done = async () => {};
      return { kind: 'file', name, createWritable: async () => ({ write: () => new Promise<void>((done) => Object.assign(window, { finishSave: done })), close: done, abort: done }) };
    },
  };
  (window as unknown as { showDirectoryPicker: unknown }).showDirectoryPicker = async () => folder;
};

/** Everything a live region says from now on. */
async function listen(region: Locator) {
  const log = await region.evaluateHandle((el) => {
    const said: string[] = [];
    new MutationObserver(() => el.textContent && said.push(el.textContent)).observe(el, { childList: true, characterData: true, subtree: true });
    return said;
  });
  return () => log.jsonValue();
}

test('pressing Enter twice on Cancel does not clear the files', async ({ page }) => {
  await slowFormat(page);
  await addFiles(page, ['landscape.jpg', 'portrait.jpg', 'rotated-exif.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).focus();
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible();
  await expect(group(page, 'All files')).toBeFocused();
  await page.keyboard.press('Enter');
  await page.waitForTimeout(200);
  await expect(page.getByRole('listitem')).toHaveCount(3);
});

test('double-clicking Cancel does not clear the files', async ({ page }) => {
  await slowFormat(page);
  await addFiles(page, ['landscape.jpg', 'portrait.jpg', 'rotated-exif.jpg']);
  await page.getByRole('button', { name: 'Cancel', exact: true }).dblclick();
  const clear = page.getByRole('button', { name: 'Clear' });
  await expect(clear).toBeVisible();
  await expect(page.getByRole('listitem')).toHaveCount(3);
  // A deliberate click still works.
  await page.waitForTimeout(600);
  await clear.click();
  await expect(page.getByRole('listitem')).toHaveCount(0);
});

test('a batch that ends while Cancel has the focus does not leave it on Clear, even from another tab', async ({ page }) => {
  // Slow enough to reach Cancel before it's done.
  await slowFormat(page);
  await addFiles(page, ['landscape.jpg']);
  const cancel = page.getByRole('button', { name: 'Cancel', exact: true });
  await cancel.focus();
  // What switching to another tab does: a blur, with the button still the active element.
  await cancel.evaluate((el) => el.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
  await output(page, 'landscape.jpg');
  await expect(page.getByRole('button', { name: 'Clear' })).toBeVisible();
  await expect(group(page, 'All files')).toBeFocused();
});

test('a held Enter counts once', async ({ page }) => {
  await page.getByRole('button', { name: 'Save as preset' }).focus();
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.getByLabel('Preset name')).toBeFocused();
  await expect(page.getByText('Give the preset a name.')).toHaveCount(0);
});

test('saving keeps the focus, runs once at a time, and announces the same result again', async ({ page }) => {
  await page.addInitScript(slowFolder);
  await page.goto('/');
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  const said = await listen(announcer(page, 2));
  const save = page.getByRole('button', { name: 'Save to folder' });
  await save.focus();
  for (let n = 1; n <= 2; n++) {
    await page.keyboard.press('Enter');
    await expect(save).toHaveAttribute('aria-disabled', 'true');
    await expect(save).toBeFocused();
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => {
      const w = window as unknown as { finishSave?: () => void };
      const finish = w.finishSave;
      delete w.finishSave;
      finish?.();
      return !!finish;
    });
    await expect(save).toHaveAttribute('aria-disabled', 'false');
    await expect(save).toBeFocused();
    expect(await said()).toEqual(Array(n).fill('Saved 1 file to the chosen folder.'));
  }
});

test('downloading the ZIP keeps the focus', async ({ page }) => {
  await addQuickFiles(page, ['landscape.jpg', 'portrait.jpg']);
  await output(page, 'landscape.jpg');
  await output(page, 'portrait.jpg');
  const zip = page.getByRole('button', { name: 'Download all (ZIP)' });
  await zip.focus();
  const download = page.waitForEvent('download');
  await page.keyboard.press('Enter');
  await download;
  await expect(announcer(page, 1)).toHaveText('ZIP ready.');
  await expect(zip).toBeFocused();
});

test('the compare dialog keeps the focus when a new quality turns the output into a PNG', async ({ page }) => {
  // Few colours, noise and transparency: over the target as PNG, so it's saved as WebP until the quality is set by hand.
  const png = await page.evaluate(async () => {
    const c = new OffscreenCanvas(600, 400);
    const x = c.getContext('2d')!;
    const img = x.createImageData(600, 400);
    let seed = 7;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    const q = (v: number) => Math.round((v + (rnd() - 0.5) * 70) / 64) * 64;
    for (let i = 0; i < img.data.length; i += 4) {
      const y = Math.floor(i / 2400);
      if (y >= 40) img.data.set([q(((i / 4) % 600) / 2.5), q(y / 1.8), q(130), 255], i);
    }
    x.putImageData(img, 0, 0);
    return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())];
  });
  await radio(page, 'Target size').click();
  await page.getByLabel('Target size in KB').fill('40');
  await page.locator('input[type=file][multiple]').setInputFiles({ name: 'dither.png', mimeType: 'image/png', buffer: Buffer.from(png) });
  await expect(row(page, 'dither.png')).toContainText('saved as WebP');
  await page.getByRole('button', { name: 'Compare dither.png' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('slider', { name: 'Quality' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog).toContainText('PNG is lossless');
  const view = dialog.getByRole('region', { name: 'Comparison' });
  await expect(view).toBeFocused();
  await dialog.getByRole('button', { name: 'Reset to preset' }).focus();
  await page.keyboard.press('Enter');
  await expect(view).toBeFocused();
});

/** Opens the compare dialog with a custom quality of 70, then stops the page's clock: the slider's delay only ends when told. */
async function customQuality(page: Page) {
  await page.clock.install();
  await page.goto('/');
  await addQuickFiles(page, ['landscape.jpg']);
  await output(page, 'landscape.jpg');
  await page.getByRole('button', { name: 'Compare landscape.jpg' }).click();
  const dialog = page.getByRole('dialog');
  const quality = dialog.getByRole('slider', { name: 'Quality' });
  const reset = dialog.getByRole('button', { name: 'Reset to preset' });
  const preset = await quality.inputValue();
  expect(preset).not.toBe('80');
  await quality.fill('70');
  await expect(reset).toBeVisible();
  await expect(dialog).not.toContainText('re-encoding');
  await page.clock.pauseAt(await page.evaluate(() => Date.now() + 5000));
  return { dialog, quality, reset, preset };
}

test('a quality chosen while a reset is still encoding is kept', async ({ page }) => {
  const { dialog, quality, reset } = await customQuality(page);
  // Both in one go, so the encode can't end in between.
  await dialog.evaluate((el) => {
    [...el.querySelectorAll('button')].find((b) => b.textContent === 'Reset to preset')!.click();
    const slider = [...el.querySelectorAll<HTMLInputElement>('input[type=range]')].at(-1)!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(slider, '80');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await expect(reset).toHaveCount(0);
  await expect(dialog).not.toContainText('re-encoding');
  await expect(quality).toHaveValue('80');
  await page.clock.runFor(400);
  await expect(reset).toBeVisible();
  await expect(quality).toHaveValue('80');
});

test('a reset is not undone by a slider move just before it', async ({ page }) => {
  const { dialog, quality, reset, preset } = await customQuality(page);
  await quality.fill('80');
  await reset.click();
  await page.clock.runFor(400);
  await expect(dialog).not.toContainText('re-encoding');
  await expect(quality).toHaveValue(preset);
  await expect(reset).toHaveCount(0);
});
