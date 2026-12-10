const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipments list: newest first, pages start at 1, limit and status filter', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const list = (qs) => request.get(services.api + '/shipments' + qs, { headers: h });
  const refs = [];
  let cancelledRef;

  await step('Book three shipments, cancel the middle one', async () => {
    for (let i = 0; i < 3; i++) {
      const { body } = await book(request, services, t);
      refs.push(body);
    }
    cancelledRef = refs[1];
    expect((await request.post(services.api + `/shipments/${cancelledRef.id}/cancel`, { headers: h })).status()).toBe(200);
  });
  await step('List without a token is 401', async () => {
    expect((await request.get(services.api + '/shipments')).status()).toBe(401);
  });
  await step('Page 1 starts with the newest shipment', async () => {
    const r = await list('?page=1&limit=3');
    expect(r.status()).toBe(200);
    const { shipments } = await r.json();
    expect(shipments.map((s) => s.reference)).toEqual([refs[2].reference, refs[1].reference, refs[0].reference]);
  });
  await step('Default page is page 1 and limit is honoured', async () => {
    const { shipments } = await (await list('?limit=2')).json();
    expect(shipments).toHaveLength(2);
    expect(shipments[0].reference).toBe(refs[2].reference);
  });
  await step('Page 2 continues after page 1 without gaps', async () => {
    const p1 = (await (await list('?page=1&limit=2')).json()).shipments;
    const p2 = (await (await list('?page=2&limit=2')).json()).shipments;
    expect(p2.length).toBeGreaterThan(0);
    expect(p2[0].reference).toBe(refs[0].reference);
    expect(p1.map((s) => s.id)).not.toContain(p2[0].id);
  });
  await step('Invalid page and limit are 400', async () => {
    for (const qs of ['?page=0', '?page=-1', '?limit=0', '?limit=51']) {
      expect((await list(qs)).status(), qs).toBe(400);
    }
    expect((await list('?page=1&limit=50')).status()).toBe(200);
  });
  await step('Status filter returns only that status', async () => {
    const { shipments } = await (await list('?status=cancelled&limit=50')).json();
    expect(shipments.length).toBeGreaterThan(0);
    expect(shipments.every((s) => s.status === 'cancelled')).toBe(true);
    expect(shipments.map((s) => s.reference)).toContain(cancelledRef.reference);
    const created = (await (await list('?status=created&limit=50')).json()).shipments;
    expect(created.every((s) => s.status === 'created')).toBe(true);
    expect(created.map((s) => s.reference)).not.toContain(cancelledRef.reference);
  });
});
