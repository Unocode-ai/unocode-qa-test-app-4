const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('operator cancels a shipment and finds it under the Cancelled filter', async ({ page, step, login }) => {
  const ref = uid('CAN');
  await step('Sign in and book a shipment', async () => {
    await login();
    await page.getByLabel('Reference').fill(ref);
    await page.getByLabel('Recipient').fill('Cancel Tester');
    await page.getByLabel('Weight (kg)').fill('3');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Booked' })).toHaveText(`Booked ${ref} for $9.63`);
    await expect(page.getByRole('row', { name: new RegExp(ref) })).toContainText('Created');
  });
  await step('Cancel the shipment', async () => {
    await page.getByRole('button', { name: `Cancel ${ref}` }).click();
    await expect(page.getByRole('status').filter({ hasText: 'cancelled' })).toHaveText(`${ref} cancelled`);
    const row = page.getByRole('row', { name: new RegExp(ref) });
    await expect(row).toContainText('Cancelled');
    await expect(page.getByRole('button', { name: `Cancel ${ref}` })).toHaveCount(0);
  });
  await step('Filter by Cancelled shows the cancelled shipment', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Cancelled' });
    await expect(page.getByRole('row', { name: new RegExp(ref) })).toContainText('Cancelled');
    await expect(page.getByText('No shipments.')).toBeHidden();
  });
  await step('Filter by Created hides it', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Created' });
    await expect(page.getByRole('row', { name: new RegExp(ref) })).toHaveCount(0);
  });
});
