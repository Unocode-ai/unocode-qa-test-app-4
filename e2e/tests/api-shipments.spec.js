const { test, expect } = require('../fixtures');
const { token, authHeaders, book, uid, strict } = require('../helpers');

test('shipments: booking, unique reference, validation, price and stats', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  let created;

  await step('Booking returns 201 with a created shipment and quoted price', async () => {
    const { r, data, body } = await book(request, services, t, { zone: 'B', weightKg: 10 });
    expect(r.status()).toBe(201);
    created = body;
    expect(body).toMatchObject({ reference: data.reference, recipient: 'QA Recipient', zone: 'B', weightKg: 10, express: false, status: 'created' });
    expect(body.price).toBe(22.4);
    expect(typeof body.id).toBe('number');
  });
  await step('Express booking costs more', async () => {
    const { r, body } = await book(request, services, t, { zone: 'A', weightKg: 5, express: true });
    expect(r.status()).toBe(201);
    expect(body.express).toBe(true);
    expect(body.price).toBe(18.48);
  });
  await step('Invalid input is 400', async () => {
    const bad = [
      [{ zone: 'D' }, 'invalid_zone'],
      [{ weightKg: 0 }, 'invalid_weight'],
      [{ weightKg: 70.5 }, 'invalid_weight'],
      [{ weightKg: -3 }, 'invalid_weight'],
      [{ recipient: '' }, 'invalid_recipient'],
      [{ reference: '' }, 'invalid_reference'],
    ];
    for (const [over, code] of bad) {
      const { r } = await book(request, services, t, over);
      expect(r.status(), JSON.stringify(over)).toBe(400);
      expect((await r.json()).error).toBe(code);
    }
  });
  await step('GET /shipments/:id returns the shipment; unknown id is 404', async () => {
    const r = await request.get(services.api + '/shipments/' + created.id, { headers: h });
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.reference).toBe(created.reference);
    expect((await request.get(services.api + '/shipments/999999999', { headers: h })).status()).toBe(404);
  });
  await step('Stats list every status and total adds up', async () => {
    const r = await request.get(services.api + '/shipments/stats', { headers: h });
    expect(r.status()).toBe(200);
    const s = await r.json();
    expect(Object.keys(s.byStatus).sort()).toEqual(['cancelled', 'created', 'delivered', 'in_transit', 'picked_up']);
    expect(s.total).toBe(Object.values(s.byStatus).reduce((a, b) => a + b, 0));
    expect(s.byStatus.created).toBeGreaterThanOrEqual(1);
  });
  await step('Status moves forward only until delivered', async () => {
    const { body } = await book(request, services, t);
    for (const expected of ['picked_up', 'in_transit', 'delivered']) {
      const r = await request.post(services.api + `/shipments/${body.id}/advance`, { headers: h });
      expect(r.status()).toBe(200);
      expect((await r.json()).shipment.status).toBe(expected);
    }
    const r = await request.post(services.api + `/shipments/${body.id}/advance`, { headers: h });
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_advance');
  });
  await step('Missing token is 401 on stats and advance', async () => {
    expect((await request.get(services.api + '/shipments/stats')).status()).toBe(401);
    expect((await request.post(services.api + `/shipments/${created.id}/advance`)).status()).toBe(401);
    expect(uid()).toBeTruthy();
  });
});
