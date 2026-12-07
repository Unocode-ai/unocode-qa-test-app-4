const { test, expect } = require('../fixtures');
const { token, book, strict } = require('../helpers');

test.fail('shipment price: 20 kg or more adds the flat heavy fee', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  const t = await token(request, services);

  await step('19 kg in zone A has no heavy fee: (5 + 22.80) * 1.12', async () => {
    const { r, body } = await book(request, services, t, { zone: 'A', weightKg: 19 });
    expect(r.status()).toBe(201);
    expect(body.price).toBe(31.14);
  });
  await step('Exactly 20 kg in zone A is heavy: (5 + 24 + 15) * 1.12', async () => {
    const { r, body } = await book(request, services, t, { zone: 'A', weightKg: 20 });
    expect(r.status()).toBe(201);
    expect(body.price).toBe(49.28);
  });
  await step('Express on a heavy parcel: (5 + 30 + 15) * 1.5 * 1.12', async () => {
    const { r, body } = await book(request, services, t, { zone: 'A', weightKg: 25, express: true });
    expect(r.status()).toBe(201);
    expect(body.price).toBe(84);
  });
});
