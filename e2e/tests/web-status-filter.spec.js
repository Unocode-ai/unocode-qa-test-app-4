const { test, expect } = require('../fixtures');

test.fail('status filter accepts every status including Cancelled', async ({ page, step, login }) => {
  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  for (const label of ['Created', 'Picked up', 'In transit', 'Delivered', 'Cancelled']) {
    await step(`Filter by ${label}`, async () => {
      const response = page.waitForResponse((r) => r.url().includes('/api/shipments') && r.request().method() === 'GET' && r.url().includes('status='));
      await page.getByLabel('Status').selectOption({ label });
      expect((await response).status()).toBe(200);
    });
  }
  await step('Back to All', async () => {
    await page.getByLabel('Status').selectOption({ label: 'All' });
    await expect(page.getByRole('table')).toBeVisible();
  });
});
