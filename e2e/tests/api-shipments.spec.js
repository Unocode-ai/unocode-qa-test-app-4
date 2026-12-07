const { test, expect } = require('../fixtures');
const { uid, token, authHeaders, book } = require('../helpers');

test.fail('shipments: booking, price from pricing, validation, unique reference, fetch by id', async ({ request, services, step }) => {
  const t = await token(request, services);
  const h = authHeaders(t);
  let created;
  await step('Booking returns 201 with the quoted price', async () => {
    const { r, data, body } = await book(request, services, t, { zone: 'B', weightKg: 10, express: true });
    expect.soft(r.status()).toBe(201);
    expect.soft(body.reference).toBe(data.reference);
    expect.soft(body.status).toBe('created');
    expect.soft(body.zone).toBe('B');
    expect.soft(body.weightKg).toBe(10);
    expect.soft(body.express).toBe(true);
    // (8 + 12) x 1.5 = 30, plus 12% fuel = 33.60
    expect.soft(body.price).toBeCloseTo(33.6, 2);
    created = body;
  });
  await step('Fetching it by id returns the same shipment', async () => {
    const r = await request.get(`${services.api}/shipments/${created.id}`, { headers: h });
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.reference).toBe(created.reference);
  });
  await step('Unknown id is 404', async () => {
    const r = await request.get(`${services.api}/shipments/999999999`, { headers: h });
    expect(r.status()).toBe(404);
  });
  await step('A reference that already exists is 409 reference_taken', async () => {
    const r = await request.post(`${services.api}/shipments`, {
      data: { reference: created.reference, recipient: 'Dup', zone: 'A', weightKg: 1 }, headers: h,
    });
    expect.soft(r.status()).toBe(409);
    expect.soft((await r.json()).error).toBe('reference_taken');
  });
  await step('Invalid input is 400', async () => {
    const bad = [
      [{ reference: '' }, 'invalid_reference'],
      [{ reference: 'X'.repeat(41) }, 'invalid_reference'],
      [{ recipient: '  ' }, 'invalid_recipient'],
      [{ zone: 'D' }, 'invalid_zone'],
      [{ weightKg: 0 }, 'invalid_weight'],
      [{ weightKg: -3 }, 'invalid_weight'],
      [{ weightKg: 70.5 }, 'invalid_weight'],
    ];
    for (const [over, code] of bad) {
      const data = { reference: uid(), recipient: 'QA', zone: 'A', weightKg: 5, ...over };
      const r = await request.post(`${services.api}/shipments`, { data, headers: h });
      expect.soft(r.status(), JSON.stringify(over)).toBe(400);
      expect.soft((await r.json()).error, JSON.stringify(over)).toBe(code);
    }
  });
  await step('Boundary weights 70 kg is accepted', async () => {
    const { r } = await book(request, services, t, { weightKg: 70 });
    expect.soft(r.status()).toBe(201);
  });
});
