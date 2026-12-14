#!/usr/bin/env node
// Accessibility checks (WCAG 2 AA) with Pa11y, using axe and HTML_CodeSniffer, on the production build in dist/.
// `npm run test:a11y` builds first. Runs in Playwright's Chromium. Keyboard behaviour is in tests/e2e/a11y.spec.ts.
import { inspect } from 'node:util';
import { chromium } from '@playwright/test';
import pa11y from 'pa11y';
import puppeteer from 'puppeteer';
import { preview } from 'vite';
import globalSetup from '../tests/e2e/global-setup.ts';
import { fixture } from '../tests/e2e/helpers.ts';

const TIMEOUT = 60_000;

const addFiles = async (page, names) => {
  // `>>>` also looks inside the web component's shadow root.
  const input = await page.waitForSelector('>>> input[type=file][multiple]');
  await input.uploadFile(...names.map(fixture));
};
const click = (page, selector) => page.locator(selector).click();
const finished = (page) => page.waitForSelector('>>> ul[aria-label=Files] button[aria-label^=Download]');

/** Each state starts from a fresh page. `run` gets the page to the state to check. */
const STATES = [
  { name: 'Simple view', path: '/' },
  { name: 'Simple view, files done and failed', path: '/', run: async (page) => {
    // The last one has metadata, which its row says was removed.
    await addFiles(page, ['landscape.jpg', 'corrupt.jpg', '../../assets/metadata/full.jpg']);
    await finished(page);
    await page.waitForSelector('>>> li .text-danger');
    await page.waitForSelector('li ::-p-text(Removed: location)');
  } },
  { name: 'Advanced view', path: '/', run: (page) => click(page, '::-p-aria([name="Advanced"][role="radio"])') },
  { name: 'Advanced view, responsive sizes with an error', path: '/', run: async (page) => {
    await click(page, '::-p-aria([name="Advanced"][role="radio"])');
    await click(page, '::-p-text(Also export smaller widths)');
    await page.locator('input[aria-label="Srcset widths"]').fill('abc');
    await click(page, '::-p-aria([name="Target size"][role="radio"])');
    await addFiles(page, ['landscape.jpg']);
    await finished(page);
    await click(page, 'li details summary');
  } },
  { name: 'Saving a preset', path: '/', run: async (page) => {
    await click(page, '::-p-aria([name="Advanced"][role="radio"])');
    await click(page, '::-p-text(Save as preset)');
    await click(page, 'form button[type=submit]');
    await page.waitForSelector('[role=status] button');
  } },
  { name: 'Simple view, from a link with a mistake', path: '/?max-width=800&quality=high' },
  { name: 'Report menu, with Copy and Share', path: '/', run: async (page) => {
    // Headless Chromium has no share sheet, which hides the buttons.
    await page.evaluate(() => Object.defineProperty(navigator, 'canShare', { value: () => true }));
    await click(page, '::-p-aria([name="Advanced"][role="radio"])');
    await addFiles(page, ['landscape.jpg', 'already-small.webp']);
    await page.waitForFunction(() => document.querySelectorAll('button[aria-label^=Share]').length === 2);
    await click(page, 'button[aria-expanded=false]');
    await page.waitForSelector('[aria-label="Report format"]');
  } },
  { name: 'Compare dialog', path: '/', run: async (page) => {
    await addFiles(page, ['landscape.jpg']);
    await finished(page);
    await click(page, 'button[aria-label^=Compare]');
    await page.waitForSelector('dialog canvas:not(.invisible)');
  } },
  { name: 'Compare dialog, transparent image among others', path: '/', run: async (page) => {
    await addFiles(page, ['landscape.jpg', 'logo-transparent.png']);
    await page.waitForFunction(() => document.querySelectorAll('button[aria-label^=Compare]').length === 2);
    await click(page, 'button[aria-label="Compare logo-transparent.png"]');
    await page.waitForSelector('dialog [aria-label=Backdrop]');
  } },
  { name: 'Install steps', path: '/', run: (page) => click(page, 'summary::-p-text(Install app)') },
  { name: 'Iframe embed', path: '/embed.html', run: async (page) => {
    await addFiles(page, ['landscape.jpg', 'corrupt.jpg']);
    await finished(page);
  } },
  { name: 'Web component', path: '/examples/web-component.html', run: async (page) => {
    await addFiles(page, ['landscape.jpg', 'corrupt.jpg']);
    await finished(page);
  } },
];

await globalSetup();
const server = await preview({ preview: { port: 0, host: 'localhost' }, logLevel: 'error' });
const origin = `http://localhost:${server.httpServer.address().port}`;
// CI containers don't allow Chromium's sandbox, and Playwright runs without it too.
const browser = await puppeteer.launch({ executablePath: chromium.executablePath(), args: process.env.CI ? ['--no-sandbox'] : [] });

let problems = 0;
try {
  for (const theme of ['light', 'dark']) {
    for (const { name, path, run } of STATES) {
      const context = await browser.createBrowserContext();
      try {
        const page = await context.newPage();
        page.setDefaultTimeout(TIMEOUT);
        await page.setViewport({ width: 1280, height: 900 });
        await page.emulateMediaFeatures([{ name: 'prefers-color-scheme', value: theme }]);
        await page.goto(origin + path);
        await page.waitForSelector('>>> input[type=file][multiple]');
        await run?.(page);
        // Colours fade for 150 ms after a click, which would be measured as poor contrast.
        await new Promise((done) => setTimeout(done, 300));
        const { issues } = await pa11y(page.url(), {
          browser,
          page,
          ignoreUrl: true,
          standard: 'WCAG2AA',
          runners: ['axe', 'htmlcs'],
          // axe's "needs review" results aren't failures.
          levelCapWhenNeedsReview: 'warning',
          timeout: TIMEOUT,
        });
        console.log(`${issues.length ? '✗' : '✓'} ${name} (${theme})`);
        for (const i of issues) console.log(`    ${i.runner} ${i.code}\n      ${i.message}\n      ${i.selector}\n      ${i.context}`);
        problems += issues.length;
      } catch (e) {
        // A state that can't be reached is a failure too, but the others still get checked.
        console.log(`✗ ${name} (${theme})\n    Couldn't be checked: ${inspect(e)}`);
        problems++;
      } finally {
        await context.close();
      }
    }
  }
} finally {
  await browser.close();
  await server.close();
}
if (problems) {
  console.error(`\n${problems} accessibility problem${problems === 1 ? '' : 's'}.`);
  process.exit(1);
}
