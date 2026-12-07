// End-to-end tests written by UnoCode QA. Run: cd e2e && npm install && E2E_BASE_URL=<url> npx playwright test
const { defineConfig, devices } = require('@playwright/test');

module.exports = defineConfig({
  testDir: './tests',
  timeout: 60_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  outputDir: process.env.E2E_OUTPUT_DIR || 'test-results',
  reporter: process.env.E2E_JSON_REPORT ? [['json', { outputFile: process.env.E2E_JSON_REPORT }], ['line']] : [['list']],
  use: {
    baseURL: process.env.E2E_BASE_URL,
    // the site's own password (HTTP basic auth), when it has one
    httpCredentials: process.env.E2E_SITE_USERNAME ? { username: process.env.E2E_SITE_USERNAME, password: process.env.E2E_SITE_PASSWORD || '' } : undefined,
    viewport: { width: 1280, height: 800 },
    video: process.env.E2E_RECORD ? { mode: 'on', size: { width: 1280, height: 800 } } : 'off',
    trace: process.env.E2E_RECORD ? 'on' : 'off',
    screenshot: 'only-on-failure',
    actionTimeout: 10_000,
    launchOptions: { slowMo: process.env.E2E_RECORD ? 250 : 0 },
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } }],
});
