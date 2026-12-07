const { test, expect } = require('../fixtures');
const { strict } = require('../helpers');

test('auth: login returns a token, bad credentials and missing tokens are 401, /meta is public', async ({ request, services, step: baseStep }) => {
  const step = strict(baseStep);
  await step('Login with the test account returns a token', async () => {
    const r = await request.post(services.api + '/auth/login', { data: { email: process.env.E2E_USERNAME, password: process.env.E2E_PASSWORD } });
    expect(r.status()).toBe(200);
    expect(typeof (await r.json()).token).toBe('string');
  });
  await step('Wrong password is 401 invalid_credentials', async () => {
    const r = await request.post(services.api + '/auth/login', { data: { email: process.env.E2E_USERNAME, password: 'wrong-password' } });
    expect(r.status()).toBe(401);
    expect((await r.json()).error).toBe('invalid_credentials');
  });
  await step('Unknown user is 401', async () => {
    const r = await request.post(services.api + '/auth/login', { data: { email: 'nobody@example.com', password: 'x' } });
    expect(r.status()).toBe(401);
  });
  await step('Shipments without a token is 401', async () => {
    expect((await request.get(services.api + '/shipments')).status()).toBe(401);
    expect((await request.post(services.api + '/shipments', { data: {} })).status()).toBe(401);
    expect((await request.get(services.api + '/shipments', { headers: { authorization: 'Bearer not-a-token' } })).status()).toBe(401);
  });
  await step('/meta needs no sign-in', async () => {
    const r = await request.get(services.api + '/meta');
    expect(r.status()).toBe(200);
    const b = await r.json();
    expect(typeof b.environment).toBe('string');
    expect(Number.isInteger(b.maxShipmentsPerDay)).toBe(true);
  });
  await step('/health is ok', async () => {
    const r = await request.get(services.api + '/health');
    expect(r.status()).toBe(200);
    expect(await r.json()).toEqual({ ok: true });
  });
});
