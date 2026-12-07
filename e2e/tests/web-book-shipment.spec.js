const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('operator books a shipment and sees its price at the top of the list', async ({ page, step, login }) => {
  const ref = uid('WEB');
  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  await step('Fill in the booking form', async () => {
    await page.getByLabel('Reference').fill(ref);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Zone').selectOption('B');
    await page.getByLabel('Weight (kg)').fill('10');
  });
  await step('Book the shipment and see the quoted price', async () => {
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Booked' })).toHaveText(`Booked ${ref} for $22.40`);
  });
  await step('The new shipment is the first row, with status Created', async () => {
    const first = page.getByRole('row').nth(1);
    await expect(first).toContainText(ref);
    await expect(first).toContainText('Web Tester');
    await expect(first).toContainText('10 kg');
    await expect(first).toContainText('$22.40');
    await expect(first).toContainText('Created');
  });
  await step('Booking the same reference again is refused', async () => {
    await page.getByLabel('Reference').fill(ref);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Weight (kg)').fill('10');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'Could not book' })).toHaveText('Could not book: reference_taken');
  });
});
