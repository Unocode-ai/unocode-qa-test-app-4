const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

test.fail('operator books a shipment and sees its quoted price at the top of the list', async ({ page, step, login }) => {
  const ref = uid('WEB');
  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
  });
  await step('Fill in the booking form', async () => {
    await page.getByLabel('Reference').fill(ref);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Zone').selectOption('A');
    await page.getByLabel('Weight (kg)').fill('5');
  });
  await step('Book the shipment and see the quoted price', async () => {
    await page.getByRole('button', { name: 'Book shipment' }).click();
    // zone A $5.00 + 5 kg x $1.20 = $11.00, plus 12% fuel = $12.32
    await expect(page.getByText(`Booked ${ref} for $12.32`)).toBeVisible();
  });
  await step('The new shipment is the first row of the list', async () => {
    const first = page.getByRole('row').nth(1);
    await expect(first).toContainText(ref);
    await expect(first).toContainText('Web Tester');
    await expect(first).toContainText('5 kg');
    await expect(first).toContainText('$12.32');
    await expect(first).toContainText('Created');
  });
});
