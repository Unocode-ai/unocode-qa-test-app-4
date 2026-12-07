const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipments listing: newest first, pages start at 1, limits and status filter', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const list = (qs) => request.get(services.api + '/shipments' + qs, { headers: h });
  let first, second;

  await step('Book two shipments', async () => {
    first = (await book(request, services, t)).body;
    second = (await book(request, services, t)).body;
    expect(first && second).toBeTruthy();
  });
  await step('Default list is newest first', async () => {
    const r = await list('');
    expect(r.status()).toBe(200);
    const { shipments } = await r.json();
    expect(shipments[0].id).toBe(second.id);
    expect(shipments[1].id).toBe(first.id);
  });
  await step('Page 1 is the first page', async () => {
    const { shipments } = await (await list('?page=1&limit=1')).json();
    expect(shipments).toHaveLength(1);
    expect(shipments[0].id).toBe(second.id);
  });
  await step('Page 2 is the next page', async () => {
    const { shipments } = await (await list('?page=2&limit=1')).json();
    expect(shipments).toHaveLength(1);
    expect(shipments[0].id).toBe(first.id);
  });
  await step('Page 0, bad limits are 400', async () => {
    expect((await list('?page=0')).status()).toBe(400);
    expect((await list('?limit=0')).status()).toBe(400);
    expect((await list('?limit=51')).status()).toBe(400);
  });
  await step('Limit 50 is accepted and respected', async () => {
    const r = await list('?page=1&limit=50');
    expect(r.status()).toBe(200);
    expect((await r.json()).shipments.length).toBeLessThanOrEqual(50);
  });
  await step('Status filter returns only that status', async () => {
    const adv = await request.post(services.api + `/shipments/${first.id}/advance`, { headers: h });
    expect(adv.status()).toBe(200);
    const { shipments } = await (await list('?status=picked_up&limit=50')).json();
    expect(shipments.length).toBeGreaterThan(0);
    expect(shipments.every((s) => s.status === 'picked_up')).toBe(true);
  });
  await step('Cancelled filter returns only cancelled shipments', async () => {
    const c = await request.post(services.api + `/shipments/${second.id}/cancel`, { headers: h });
    expect(c.status()).toBe(200);
    const { shipments } = await (await list('?status=cancelled&limit=50')).json();
    expect(shipments.map((s) => s.id)).toContain(second.id);
    expect(shipments.every((s) => s.status === 'cancelled')).toBe(true);
  });
  await step('Unknown status is 400', async () => {
    expect((await list('?status=bogus')).status()).toBe(400);
  });
});
