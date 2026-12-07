// Shared helpers for the API specs.
const uid = (p = 'QA') => `${p}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`.toUpperCase();

async function token(request, services) {
  const r = await request.post(services.api + '/auth/login', {
    data: { email: process.env.E2E_USERNAME, password: process.env.E2E_PASSWORD },
  });
  if (r.status() !== 200) throw new Error('login failed with status ' + r.status());
  return (await r.json()).token;
}

const authHeaders = (t) => ({ authorization: 'Bearer ' + t });

async function book(request, services, t, over = {}) {
  const data = { reference: uid(), recipient: 'QA Recipient', zone: 'A', weightKg: 5, express: false, ...over };
  const r = await request.post(services.api + '/shipments', { data, headers: authHeaders(t) });
  return { r, data, body: r.status() === 201 ? (await r.json()).shipment : null };
}

// The harness `step` swallows errors thrown inside it when no page is open (API-only specs).
// strict(step) rethrows them after the step, so a failed check fails the test.
const strict = (step) => async (caption, fn) => {
  let failure;
  await step(caption, async () => {
    try { return await fn(); } catch (e) { failure = e; throw e; }
  });
  if (failure) throw failure;
};

module.exports = { uid, token, authHeaders, book, strict };
