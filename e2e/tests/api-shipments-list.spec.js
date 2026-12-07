const { test, expect } = require('../fixtures');
const { token, authHeaders, book } = require('../helpers');

test.fail('shipments list: pages start at 1, newest first, limit bounds, status filter, stats', async ({ request, services, step }) => {
  const t = await token(request, services);
  const h = authHeaders(t);
  const list = (qs) => request.get(`${services.api}/shipments${qs}`, { headers: h });
  const refs = [];
  await step('Book three shipments', async () => {
    for (let i = 0; i < 3; i++) {
      const { body } = await book(request, services, t);
      refs.push(body.reference);
    }
  });
  await step('Page 1 starts with the newest shipments, newest first', async () => {
    const r = await list('?page=1&limit=3');
    expect.soft(r.status()).toBe(200);
    const got = (await r.json()).shipments.map((s) => s.reference);
    expect.soft(got).toEqual([...refs].reverse());
  });
  await step('Default page is page 1', async () => {
    const got = (await (await list('')).json()).shipments.map((s) => s.reference);
    expect.soft(got.slice(0, 3)).toEqual([...refs].reverse());
  });
  await step('Page 2 continues where page 1 ended, without overlap', async () => {
    const p1 = (await (await list('?page=1&limit=2')).json()).shipments.map((s) => s.id);
    const p2 = (await (await list('?page=2&limit=2')).json()).shipments.map((s) => s.id);
    expect.soft(p1).toHaveLength(2);
    expect.soft(p2).toHaveLength(2);
    expect.soft(p1.filter((id) => p2.includes(id))).toEqual([]);
    expect.soft(Math.min(...p1)).toBeGreaterThan(Math.max(...p2));
  });
  await step('Invalid page and limit are 400', async () => {
    for (const qs of ['?page=0', '?page=-1', '?page=abc', '?limit=0', '?limit=51', '?limit=abc']) {
      expect.soft((await list(qs)).status(), qs).toBe(400);
    }
  });
  await step('Limit 50 is accepted and caps the page size', async () => {
    const r = await list('?limit=50');
    expect.soft(r.status()).toBe(200);
    expect.soft((await r.json()).shipments.length).toBeLessThanOrEqual(50);
  });
  await step('Status filter returns only that status; unknown status is 400', async () => {
    const r = await list('?status=cancelled&limit=50');
    expect(r.status()).toBe(200);
    for (const s of (await r.json()).shipments) expect.soft(s.status).toBe('cancelled');
    expect.soft((await list('?status=bogus')).status()).toBe(400);
  });
  await step('Stats list every status and add up to the total', async () => {
    const r = await request.get(`${services.api}/shipments/stats`, { headers: h });
    expect(r.status()).toBe(200);
    const b = await r.json();
    expect.soft(Object.keys(b.byStatus).sort()).toEqual(['cancelled', 'created', 'delivered', 'in_transit', 'picked_up']);
    expect.soft(Object.values(b.byStatus).reduce((a, c) => a + c, 0)).toBe(b.total);
    expect.soft(b.byStatus.created).toBeGreaterThanOrEqual(3);
  });
});
