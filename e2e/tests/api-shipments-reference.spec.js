const { test, expect } = require('../fixtures');
const { token, authHeaders, book, strict } = require('../helpers');

test.fail('shipment reference must be unique: duplicate is 409 reference_taken', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);
  let first;

  await step('First booking with a new reference is 201', async () => {
    const { r, body } = await book(request, services, t);
    expect(r.status()).toBe(201);
    first = body;
  });
  await step('Same reference again is 409 reference_taken', async () => {
    const r = await request.post(services.api + '/shipments', {
      data: { reference: first.reference, recipient: 'Other', zone: 'A', weightKg: 1 }, headers: authHeaders(t),
    });
    expect(r.status()).toBe(409);
    expect((await r.json()).error).toBe('reference_taken');
  });
});
