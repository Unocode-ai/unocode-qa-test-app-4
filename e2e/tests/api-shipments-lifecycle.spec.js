const { test, expect } = require('../fixtures');
const { token, authHeaders, book } = require('../helpers');

test.fail('shipment lifecycle: forward-only status, cancel only while created', async ({ request, services, step }) => {
  const t = await token(request, services);
  const h = authHeaders(t);
  const post = (path) => request.post(`${services.api}${path}`, { headers: h });
  const get = async (id) => (await (await request.get(`${services.api}/shipments/${id}`, { headers: h })).json()).shipment;

  await step('Cancelling a created shipment works', async () => {
    const { body } = await book(request, services, t);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.status).toBe('cancelled');
    expect((await get(body.id)).status).toBe('cancelled');
  });
  await step('Cancelling twice is 409 cannot_cancel', async () => {
    const { body } = await book(request, services, t);
    await post(`/shipments/${body.id}/cancel`);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect.soft(r.status()).toBe(409);
    expect.soft((await r.json()).error).toBe('cannot_cancel');
  });
  await step('Advance moves created > picked_up > in_transit > delivered', async () => {
    const { body } = await book(request, services, t);
    for (const next of ['picked_up', 'in_transit', 'delivered']) {
      const r = await post(`/shipments/${body.id}/advance`);
      expect(r.status()).toBe(200);
      expect((await r.json()).shipment.status).toBe(next);
    }
    const r = await post(`/shipments/${body.id}/advance`);
    expect.soft(r.status()).toBe(409);
    expect.soft((await r.json()).error).toBe('cannot_advance');
  });
  await step('A shipment that was picked up can no longer be cancelled (409 cannot_cancel)', async () => {
    const { body } = await book(request, services, t);
    await post(`/shipments/${body.id}/advance`);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect.soft(r.status()).toBe(409);
    expect.soft((await r.json()).error).toBe('cannot_cancel');
    expect.soft((await get(body.id)).status).toBe('picked_up');
  });
  await step('A cancelled shipment cannot be advanced', async () => {
    const { body } = await book(request, services, t);
    await post(`/shipments/${body.id}/cancel`);
    const r = await post(`/shipments/${body.id}/advance`);
    expect.soft(r.status()).toBe(409);
  });
  await step('Advance and cancel on an unknown id are 404', async () => {
    expect.soft((await post('/shipments/999999999/advance')).status()).toBe(404);
    expect.soft((await post('/shipments/999999999/cancel')).status()).toBe(404);
  });
});
