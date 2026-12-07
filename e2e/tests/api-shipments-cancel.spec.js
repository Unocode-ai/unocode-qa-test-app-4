const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipment cancel: allowed only while created', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const post = (path) => request.post(services.api + path, { headers: h });

  await step('Cancelling a created shipment works', async () => {
    const { body } = await book(request, services, t);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.status).toBe('cancelled');
  });
  await step('Cancelling twice is 409 cannot_cancel', async () => {
    const { body } = await book(request, services, t);
    expect((await post(`/shipments/${body.id}/cancel`)).status()).toBe(200);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
  });
  await step('A picked-up shipment cannot be cancelled', async () => {
    const { body } = await book(request, services, t);
    expect((await post(`/shipments/${body.id}/advance`)).status()).toBe(200);
    const r = await post(`/shipments/${body.id}/cancel`);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
  });
  await step('An in-transit shipment cannot be cancelled', async () => {
    const { body } = await book(request, services, t);
    await post(`/shipments/${body.id}/advance`);
    await post(`/shipments/${body.id}/advance`);
    expect((await post(`/shipments/${body.id}/cancel`)).status()).toBe(409);
  });
  await step('Unknown shipment is 404, no token is 401', async () => {
    expect((await post('/shipments/999999999/cancel')).status()).toBe(404);
    expect((await request.post(services.api + '/shipments/1/cancel')).status()).toBe(401);
  });
});
