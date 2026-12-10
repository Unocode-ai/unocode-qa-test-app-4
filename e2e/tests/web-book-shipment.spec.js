const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

const count = async (page, key) => Number(await page.locator(`#summary [data-status="${key}"]`).innerText());

test.fail('operator books a shipment and sees its price, the list and the summary update', async ({ page, step, login }) => {
  const reference = uid('WEB');
  let total, created;

  await step('Sign in', async () => {
    await login();
    await expect(page.getByRole('heading', { name: 'Shipments' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Shipments by status' }).getByRole('listitem')).toHaveCount(6);
    total = await count(page, 'total');
    created = await count(page, 'created');
  });
  await step('Fill in the booking form', async () => {
    await page.getByLabel('Reference').fill(reference);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Zone').selectOption('B');
    await page.getByLabel('Weight (kg)').fill('10');
  });
  await step('Book it: the quoted price is shown', async () => {
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByText(`Booked ${reference} for $22.40`)).toBeVisible();
  });
  await step('The summary counts it straight away', async () => {
    await expect.soft(page.locator('#summary [data-status="total"]')).toHaveText(String(total + 1));
    await expect.soft(page.locator('#summary [data-status="created"]')).toHaveText(String(created + 1));
  });
  await step('The shipment is at the top of the list as Created', async () => {
    const first = page.getByRole('row').nth(1);
    await expect.soft(first).toContainText(reference);
    await expect.soft(first).toContainText('Web Tester');
    await expect.soft(first).toContainText('$22.40');
    await expect.soft(first).toContainText('Created');
  });
  await step('Booking an express shipment shows the express price', async () => {
    const ref2 = uid('WEB');
    await page.getByLabel('Reference').fill(ref2);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Weight (kg)').fill('5');
    await page.getByLabel('Express').check();
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByText(`Booked ${ref2} for $18.48`)).toBeVisible();
  });
  await step('A duplicate reference is refused', async () => {
    await page.getByLabel('Reference').fill(reference);
    await page.getByLabel('Recipient').fill('Web Tester');
    await page.getByLabel('Weight (kg)').fill('2');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByText(/Could not book: reference_taken/)).toBeVisible();
  });
});
