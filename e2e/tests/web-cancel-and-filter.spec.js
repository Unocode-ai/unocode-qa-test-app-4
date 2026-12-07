const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('operator cancels a shipment and finds it with the Cancelled status filter', async ({ page, step, login }) => {
  const kept = uid('KEEP');
  const cancelled = uid('CAN');
  async function book(ref) {
    await page.getByLabel('Reference').fill(ref);
    await page.getByLabel('Recipient').fill('Cancel Tester');
    await page.getByLabel('Weight (kg)').fill('3');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByText(`Booked ${ref} for`)).toBeVisible();
  }
  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  await step('Book two shipments', async () => {
    await book(kept);
    await book(cancelled);
    await expect(page.getByRole('row', { name: new RegExp(cancelled) })).toContainText('Created');
  });
  await step('Cancel one of them', async () => {
    await page.getByRole('button', { name: `Cancel ${cancelled}` }).click();
    await expect(page.getByText(`${cancelled} cancelled`)).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(cancelled) });
    await expect(row).toContainText('Cancelled');
    await expect(page.getByRole('button', { name: `Cancel ${cancelled}` })).toHaveCount(0);
  });
  await step('Filter by Cancelled shows only the cancelled shipment', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Cancelled' });
    await expect(page.getByRole('row', { name: new RegExp(cancelled) })).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(kept) })).toHaveCount(0);
    await expect(page.getByText('No shipments.')).toBeHidden();
  });
  await step('Filter by Created shows the other shipment but not the cancelled one', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Created' });
    await expect(page.getByRole('row', { name: new RegExp(kept) })).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(cancelled) })).toHaveCount(0);
  });
});
