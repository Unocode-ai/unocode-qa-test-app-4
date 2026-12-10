const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipment cancel: only while created, otherwise 409', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  const cancel = (id, headers = h) => request.post(services.api + `/shipments/${id}/cancel`, { headers });
  const advance = (id) => request.post(services.api + `/shipments/${id}/advance`, { headers: h });

  await step('Cancelling without a token is 401', async () => {
    const { body } = await book(request, services, t);
    expect((await cancel(body.id, {})).status()).toBe(401);
  });
  await step('A created shipment can be cancelled', async () => {
    const { body } = await book(request, services, t);
    const r = await cancel(body.id);
    expect(r.status()).toBe(200);
    expect((await r.json()).shipment.status).toBe('cancelled');
    const g = await request.get(services.api + '/shipments/' + body.id, { headers: h });
    expect((await g.json()).shipment.status).toBe('cancelled');
  });
  await step('Cancelling twice is 409 cannot_cancel', async () => {
    const { body } = await book(request, services, t);
    expect((await cancel(body.id)).status()).toBe(200);
    const r = await cancel(body.id);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
  });
  await step('After pickup a shipment cannot be cancelled', async () => {
    const { body } = await book(request, services, t);
    expect((await advance(body.id)).status()).toBe(200);
    const r = await cancel(body.id);
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('cannot_cancel');
  });
  await step('In transit and delivered shipments cannot be cancelled', async () => {
    const { body } = await book(request, services, t);
    await advance(body.id);
    await advance(body.id);
    expect((await cancel(body.id)).status()).toBe(409);
    await advance(body.id);
    expect((await cancel(body.id)).status()).toBe(409);
  });
  await step('Unknown shipment is 404', async () => {
    expect((await cancel(999999999)).status()).toBe(404);
  });
});
