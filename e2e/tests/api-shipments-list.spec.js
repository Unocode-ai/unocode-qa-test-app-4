const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipments: list is newest first, paged from page 1, filterable by status', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const list = (qs) => request.get(services.api + '/shipments' + qs, { headers: h });
  const a = (await book(request, services, t)).body;
  const b = (await book(request, services, t)).body;

  await step('Page 1 shows the newest shipments first', async () => {
    const r = await list('?page=1&limit=2');
    expect(r.status()).toBe(200);
    const { shipments } = await r.json();
    expect(shipments.map((s) => s.id)).toEqual([b.id, a.id]);
  });
  await step('Default list includes the newest shipment', async () => {
    const { shipments } = await (await list('')).json();
    expect(shipments[0].id).toBe(b.id);
  });
  await step('Page 2 continues after page 1 without gaps', async () => {
    const p1 = (await (await list('?page=1&limit=1')).json()).shipments;
    const p2 = (await (await list('?page=2&limit=1')).json()).shipments;
    expect(p1.map((s) => s.id)).toEqual([b.id]);
    expect(p2.map((s) => s.id)).toEqual([a.id]);
  });
  await step('Invalid page or limit is 400', async () => {
    for (const qs of ['?page=0', '?page=-1', '?page=abc', '?limit=0', '?limit=51']) {
      expect((await list(qs)).status(), qs).toBe(400);
    }
    expect((await list('?limit=50')).status()).toBe(200);
  });
  await step('Status filter returns only that status', async () => {
    await request.post(services.api + `/shipments/${a.id}/cancel`, { headers: h });
    const { shipments } = await (await list('?status=cancelled&limit=50')).json();
    expect(shipments.length).toBeGreaterThan(0);
    expect(shipments.every((s) => s.status === 'cancelled')).toBe(true);
    expect(shipments[0].id).toBe(a.id);
    const created = await (await list('?status=created&limit=50')).json();
    expect(created.shipments.every((s) => s.status === 'created')).toBe(true);
    expect(created.shipments.map((s) => s.id)).toContain(b.id);
  });
  await step('Unknown status is 400', async () => {
    expect((await list('?status=canceled')).status()).toBe(400);
  });
});
