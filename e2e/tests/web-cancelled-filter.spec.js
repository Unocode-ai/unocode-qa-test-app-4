const { test, expect } = require('../fixtures');
const { token, book, authHeaders, strict } = require('../helpers');

test.fail('status filter Cancelled shows only cancelled shipments', async ({ page, request, services, step: baseStep, login }) => {
  const step = strict(baseStep);
  await step('A cancelled shipment exists', async () => {
    const t = await token(request, services);
    const { body } = await book(request, services, t);
    const r = await request.post(services.api + `/shipments/${body.id}/cancel`, { headers: authHeaders(t) });
    expect(r.status()).toBe(200);
  });
  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  await step('Choose Cancelled in the status filter', async () => {
    const filtered = page.waitForResponse((r) => r.url().includes('/api/shipments?') && r.url().includes('status='));
    await page.getByRole('combobox', { name: 'Status' }).selectOption({ label: 'Cancelled' });
    expect((await filtered).status()).toBe(200);
  });
  await step('Cancelled shipments are listed and nothing else', async () => {
    const rows = page.getByRole('row').filter({ has: page.getByRole('cell', { name: 'Cancelled', exact: true }) });
    await expect(rows.first()).toBeVisible();
    await expect(page.getByText('No shipments.')).toBeHidden();
    const body = page.locator('tbody');
    await expect(body.getByRole('row').filter({ hasText: /Created|Picked up|In transit|Delivered/ })).toHaveCount(0);
  });
});
