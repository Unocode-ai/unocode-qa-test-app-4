const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipments: cancel is allowed only while created', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const cancel = (id, headers = h) => request.post(services.api + `/shipments/${id}/cancel`, { headers });
  let created;

  await step('Book a shipment', async () => {
    const first = await book(request, services, t);
    expect(first.r.status()).toBe(201);
    created = first.body;
  });
  await step('Cancel without a token is 401', async () => {
    expect((await cancel(created.id, {})).status()).toBe(401);
  });
  await step('A created shipment can be cancelled', async () => {
    const r = await cancel(created.id);
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.status).toBe('cancelled');
  });
  await step('A cancelled shipment cannot be cancelled again (409 cannot_cancel)', async () => {
    const r = await cancel(created.id);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
  });
  await step('A cancelled shipment cannot be advanced', async () => {
    const r = await request.post(services.api + `/shipments/${created.id}/advance`, { headers: h });
    expect(r.status()).toBe(409);
  });
  await step('After pickup, cancelling is 409 cannot_cancel and status is unchanged', async () => {
    const { body } = await book(request, services, t);
    const adv = await request.post(services.api + `/shipments/${body.id}/advance`, { headers: h });
    expect((await adv.json()).shipment.status).toBe('picked_up');
    const r = await cancel(body.id);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
    const g = await request.get(services.api + '/shipments/' + body.id, { headers: h });
    expect((await g.json()).shipment.status).toBe('picked_up');
  });
  await step('Cancelling an unknown shipment is 404', async () => {
    expect((await cancel(999999999)).status()).toBe(404);
  });
});
