const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('operator books a shipment: quoted price and top of the list', async ({ page, step, login }) => {
  const reference = uid('WEB');

  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  await step('Fill in the booking form', async () => {
    await page.getByLabel('Reference').fill(reference);
    await page.getByLabel('Recipient').fill('Web Recipient');
    await page.getByLabel('Zone').selectOption('B');
    await page.getByLabel('Weight (kg)').fill('10');
  });
  await step('Book it and see the quoted price', async () => {
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: `Booked ${reference} for` })).toHaveText(/for \$\d+\.\d{2}$/);
  });
  await step('The new shipment is at the top of the list as Created', async () => {
    const first = page.getByRole('row').nth(1);
    await expect(first).toContainText(reference);
    await expect(first).toContainText('Web Recipient');
    await expect(first).toContainText('10 kg');
    await expect(first).toContainText('Created');
  });
});
