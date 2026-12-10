const { test, expect } = require('../fixtures');
const { uid } = require('../helpers');

const count = async (page, key) => Number(await page.locator(`#summary [data-status="${key}"]`).innerText());

test.fail('operator cancels a created shipment, filters by Cancelled and the summary updates', async ({ page, step, login }) => {
  const reference = uid('CAN');
  let total, created, cancelled;

  await step('Sign in and book a shipment', async () => {
    await login();
    await page.getByLabel('Reference').fill(reference);
    await page.getByLabel('Recipient').fill('Cancel Tester');
    await page.getByLabel('Weight (kg)').fill('3');
    await page.getByRole('button', { name: 'Book shipment' }).click();
    await expect(page.getByText(`Booked ${reference} for $`)).toBeVisible();
    await expect(page.getByRole('row', { name: new RegExp(reference) })).toContainText('Created');
  });
  await step('Read the summary counts', async () => {
    // reload so the summary is the server's truth before cancelling
    await page.reload();
    await expect(page.getByRole('row', { name: new RegExp(reference) })).toBeVisible();
    total = await count(page, 'total');
    created = await count(page, 'created');
    cancelled = await count(page, 'cancelled');
  });
  await step('Cancel the shipment', async () => {
    await page.getByRole('button', { name: `Cancel ${reference}` }).click();
    await expect(page.getByText(`${reference} cancelled`)).toBeVisible();
    const row = page.getByRole('row', { name: new RegExp(reference) });
    await expect(row).toContainText('Cancelled');
    await expect(page.getByRole('button', { name: `Cancel ${reference}` })).toHaveCount(0);
  });
  await step('The summary updates straight away', async () => {
    await expect(page.locator('#summary [data-status="cancelled"]')).toHaveText(String(cancelled + 1));
    await expect(page.locator('#summary [data-status="created"]')).toHaveText(String(created - 1));
    await expect(page.locator('#summary [data-status="total"]')).toHaveText(String(total));
  });
  await step('The Cancelled filter shows the cancelled shipment and only cancelled ones', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Cancelled' });
    await expect(page.getByRole('row', { name: new RegExp(reference) })).toBeVisible();
    const badges = page.locator('#rows .badge');
    await expect(badges.first()).toHaveText('Cancelled');
    for (const t of await badges.allInnerTexts()) expect(t).toBe('Cancelled');
  });
  await step('The Created filter does not show it', async () => {
    await page.getByLabel('Status').selectOption({ label: 'Created' });
    await expect(page.locator('#rows .badge').first()).toHaveText('Created');
    await expect(page.getByRole('row', { name: new RegExp(reference) })).toHaveCount(0);
  });
});
