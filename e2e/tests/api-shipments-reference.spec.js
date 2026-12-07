const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipments: a reference that already exists is rejected with 409', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  const h = authHeaders(t);
  let first;

  await step('First booking with a new reference is 201', async () => {
    first = await book(request, services, t);
    expect(first.r.status()).toBe(201);
  });
  await step('Booking the same reference again is 409 reference_taken', async () => {
    const again = await request.post(services.api + '/shipments', { data: { ...first.data, recipient: 'Someone Else' }, headers: h });
    expect(again.status()).toBe(409);
    expect((await again.json()).error).toBe('reference_taken');
  });
  await step('The original shipment is unchanged', async () => {
    const g = await request.get(services.api + '/shipments/' + first.body.id, { headers: h });
    expect((await g.json()).shipment.recipient).toBe('QA Recipient');
  });
});
