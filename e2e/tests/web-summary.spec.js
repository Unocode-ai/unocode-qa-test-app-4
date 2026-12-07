const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('summary above the list updates straight away when a shipment is booked', async ({ page, step, login }) => {
  const summary = page.getByRole('list', { name: 'Shipments by status' });
  const count = async (label) => {
    const text = await summary.getByRole('listitem').filter({ hasText: new RegExp(`^${label}\\s`) }).innerText();
    return Number(text.replace(label, '').trim());
  };
  let total, created;

  await step('Sign in and read the summary counts', async () => {
    await login();
    await expect(summary.getByRole('listitem')).toHaveCount(6);
    total = await count('Total');
    created = await count('Created');
    expect(total).toBeGreaterThanOrEqual(created);
  });
  await step('Book a shipment', async () => {
    const reference = uid('SUM');
    await page.getByLabel('Reference').fill(reference);
    await page.getByLabel('Recipient').fill('Summary Recipient');
    await page.getByLabel('Weight (kg)').fill('4');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Booked ${reference}` })).toBeVisible();
  });
  await step('Total and Created each go up by one without reloading', async () => {
    await expect.poll(() => count('Total')).toBe(total + 1);
    await expect.poll(() => count('Created')).toBe(created + 1);
  });
});
