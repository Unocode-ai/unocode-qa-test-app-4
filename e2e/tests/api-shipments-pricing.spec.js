const { test, expect } = require('../fixtures');
const { token, book } = require('../helpers');

test.fail('shipment price: heavy fee from 20 kg, express, fuel surcharge', async ({ request, services, step }) => {
  const t = await token(request, services);
  const price = async (over) => (await book(request, services, t, over)).body.price;
  await step('Light parcel (19.9 kg) has no heavy fee', async () => {
    // (5 + 23.88) x 1.12 = 32.35
    expect.soft(await price({ zone: 'A', weightKg: 19.9 })).toBeCloseTo(32.35, 2);
  });
  await step('Exactly 20 kg adds the flat 15.00 heavy fee', async () => {
    // (5 + 24 + 15) x 1.12 = 49.28
    expect.soft(await price({ zone: 'A', weightKg: 20 })).toBeCloseTo(49.28, 2);
  });
  await step('Express adds 50% before the fuel surcharge', async () => {
    // (12 + 12) x 1.5 x 1.12 = 40.32
    expect.soft(await price({ zone: 'C', weightKg: 10, express: true })).toBeCloseTo(40.32, 2);
    // (5 + 24 + 15) x 1.5 x 1.12 = 73.92
    expect.soft(await price({ zone: 'A', weightKg: 20, express: true })).toBeCloseTo(73.92, 2);
  });
  await step('Maximum weight 70 kg', async () => {
    // (5 + 84 + 15) x 1.12 = 116.48
    expect.soft(await price({ zone: 'A', weightKg: 70 })).toBeCloseTo(116.48, 2);
  });
});
