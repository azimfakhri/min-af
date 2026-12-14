import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: 'tests/e2e',
  globalSetup: './tests/e2e/global-setup.ts',
  timeout: 90_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  // Each test runs a pool of WASM workers; too many parallel pages starve the CPU.
  workers: process.env.CI ? 2 : 3,
  retries: process.env.CI ? 1 : 0,
  forbidOnly: !!process.env.CI,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
    // pwa.spec.ts opts in. Elsewhere a cached app would hide the requests these tests route and guard.
    serviceWorkers: 'block',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    {
      name: 'firefox',
      // Playwright turns colour management off; 2 is Firefox's own default (use embedded profiles).
      use: { ...devices['Desktop Firefox'], launchOptions: { firefoxUserPrefs: { 'gfx.color_management.mode': 2 } } },
    },
    { name: 'webkit', use: { ...devices['Desktop Safari'] } },
  ],
  // Production build served with the vercel.json headers (see vercelHeaders() in vite.config.ts).
  webServer: {
    command: `npx vite build && npx vite preview --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
});
