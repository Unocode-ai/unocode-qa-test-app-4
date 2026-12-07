import { describe, it, expect, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createApp } from '../src/app.js';

const SECRET = 'test-secret';
const baseConfig = {
  appEnv: 'test',
  jwtSecret: SECRET,
  corsOrigins: [],
  maxShipmentsPerDay: 5,
  rateLimitPerMinute: 120,
};

const shipmentRow = (over = {}) => ({
  id: 1, reference: 'REF-1', recipient: 'Ann', zone: 'A', weight_kg: '2.5', express: false,
  price: '12.50', status: 'created', created_at: new Date('2024-01-01T00:00:00Z'), ...over,
});

const servers = [];
afterEach(async () => {
  while (servers.length) await new Promise((r) => servers.pop().close(r));
});

/** Build an app with fakes and start it on an ephemeral port. */
async function setup(opts = {}) {
  const calls = { queries: [], notify: [], quote: [] };
  const state = {
    todayCount: 0,
    insertError: null,
    shipment: shipmentRow(),
    users: [],
    redisCount: 1,
  };
  Object.assign(state, opts.state ?? {});

  const pool = {
    async query(sql, params = []) {
      calls.queries.push({ sql, params });
      if (/from users/.test(sql)) return { rows: state.users };
      if (/count\(\*\)/.test(sql)) return { rows: [{ n: state.todayCount }] };
      if (/^\s*insert into shipments/.test(sql)) {
        if (state.insertError) throw state.insertError;
        return { rows: [shipmentRow({ price: params[5], reference: params[0], recipient: params[1], zone: params[2], weight_kg: params[3], express: params[4] })] };
      }
      if (/^\s*update shipments/.test(sql)) return { rows: [{ ...state.shipment, status: 'cancelled' }] };
      if (/from shipments where id/.test(sql)) return { rows: state.shipment ? [state.shipment] : [] };
      if (/from shipments/.test(sql)) return { rows: [] };
      return { rows: [] };
    },
  };
  const redis = {
    async incr() { return state.redisCount; },
    async expire() {},
  };
  const pricing = opts.pricing ?? {
    async quote(req) { calls.quote.push(req); return { total: 42.35 }; },
  };
  const notify = opts.notify ?? (async (text) => { calls.notify.push(text); });
  const config = { ...baseConfig, ...(opts.config ?? {}) };
  const app = createApp({ pool, redis, pricing, config, notify });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ sub: 7 }, SECRET);

  async function call(method, path, { auth = true, body, headers = {} } = {}) {
    const h = { ...headers };
    if (auth === true) h.authorization = `Bearer ${token}`;
    else if (typeof auth === 'string') h.authorization = auth;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json };
  }
  return { call, state, calls, token };
}

const validBody = { reference: 'REF-1', recipient: 'Ann', zone: 'A', weightKg: 2.5 };
const flush = () => new Promise((r) => setImmediate(r));

describe('app: auth', () => {
  it('[B3.1] rejects a missing token with 401 unauthorized', async () => {
    const { call } = await setup();
    const r = await call('GET', '/shipments', { auth: false });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'unauthorized' });
  });

  it('[B3.1] rejects a garbage token with 401 unauthorized', async () => {
    const { call } = await setup();
    const r = await call('GET', '/shipments', { auth: 'Bearer not.a.jwt' });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'unauthorized' });
  });

  it('[B3.1] rejects a token signed with another secret with 401 unauthorized', async () => {
    const { call } = await setup();
    const forged = jwt.sign({ sub: 7 }, 'other-secret');
    const r = await call('GET', '/shipments', { auth: `Bearer ${forged}` });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'unauthorized' });
  });

  it('[B3.1] a valid token is accepted', async () => {
    const { call } = await setup();
    const r = await call('GET', '/shipments');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ shipments: [] });
  });
});

describe('app: daily limit', () => {
  it('[B3.3] returns 429 daily_limit_reached when count equals the limit', async () => {
    const { call, calls } = await setup({ state: { todayCount: 5 } });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: 'daily_limit_reached' });
    expect(calls.quote).toHaveLength(0);
  });

  it('[B3.3] returns 201 with the pricing total when count is one below the limit', async () => {
    const { call, calls } = await setup({ state: { todayCount: 4 } });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(201);
    expect(r.body.shipment.price).toBe(42.35);
    expect(r.body.shipment.reference).toBe('REF-1');
    expect(calls.quote).toEqual([{ zone: 'A', weightKg: 2.5, express: false }]);
  });
});

describe('app: rate limit', () => {
  it('[B3.4] lets the request through when the counter is exactly 120', async () => {
    const { call } = await setup({ state: { redisCount: 120 } });
    const r = await call('GET', '/shipments');
    expect(r.status).toBe(200);
  });

  it('[B3.4] returns 429 rate_limited when the counter is 121', async () => {
    const { call } = await setup({ state: { redisCount: 121 } });
    const r = await call('GET', '/shipments');
    expect(r.status).toBe(429);
    expect(r.body).toEqual({ error: 'rate_limited' });
  });
});

describe('app: cancel', () => {
  it('[B3.5] cancels a created shipment, returns 200 and notifies', async () => {
    const { call, calls } = await setup({ state: { shipment: shipmentRow({ status: 'created' }) } });
    const r = await call('POST', '/shipments/1/cancel');
    expect(r.status).toBe(200);
    expect(r.body.shipment.status).toBe('cancelled');
    await flush();
    expect(calls.notify).toHaveLength(1);
    expect(calls.notify[0]).toContain('REF-1');
  });

  for (const status of ['in_transit', 'delivered']) {
    it(`[B3.5] refuses to cancel a ${status} shipment with 409 cannot_cancel and does not update or notify`, async () => {
      const { call, calls } = await setup({ state: { shipment: shipmentRow({ status }) } });
      const r = await call('POST', '/shipments/1/cancel');
      expect(r.status).toBe(409);
      expect(r.body).toEqual({ error: 'cannot_cancel' });
      await flush();
      expect(calls.queries.some((q) => /^\s*update shipments/.test(q.sql))).toBe(false);
      expect(calls.notify).toHaveLength(0);
    });
  }

  it('[B3.5] returns 404 not_found for an unknown shipment', async () => {
    const { call } = await setup({ state: { shipment: null } });
    const r = await call('POST', '/shipments/99/cancel');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'not_found' });
  });
});

describe('app: webhook failure isolation', () => {
  it('[B3.6] booking still returns 201 when notify rejects', async () => {
    const { call } = await setup({ notify: () => Promise.reject(new Error('webhook down')) });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(201);
    await flush();
  });

  it('[B3.6] booking still returns 201 when notify throws synchronously', async () => {
    const { call } = await setup({ notify: () => { throw new Error('webhook down'); } });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(201);
    await flush();
  });

  it('[B3.6] cancelling still returns 200 when notify rejects', async () => {
    const { call } = await setup({ notify: () => Promise.reject(new Error('webhook down')) });
    const r = await call('POST', '/shipments/1/cancel');
    expect(r.status).toBe(200);
    expect(r.body.shipment.status).toBe('cancelled');
    await flush();
  });

  it('[B3.6] cancelling still returns 200 when notify throws synchronously', async () => {
    const { call } = await setup({ notify: () => { throw new Error('webhook down'); } });
    const r = await call('POST', '/shipments/1/cancel');
    expect(r.status).toBe(200);
    await flush();
  });
});

describe('app: listing', () => {
  const listQuery = (calls) => calls.queries.find((q) => /from shipments where \(/.test(q.sql));

  it('[B3.7] status=bogus returns 400 invalid_status', async () => {
    const { call } = await setup();
    const r = await call('GET', '/shipments?status=bogus');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_status' });
  });

  it('[B3.7] status=cancelled passes cancelled as the filter', async () => {
    const { call, calls } = await setup();
    const r = await call('GET', '/shipments?status=cancelled');
    expect(r.status).toBe(200);
    expect(listQuery(calls).params[0]).toBe('cancelled');
  });
});

describe('app: characterisation', () => {
  it('[B3.8] [characterisation] returns 502 pricing_unavailable when pricing.quote rejects', async () => {
    const { call } = await setup({ pricing: { quote: async () => { throw new Error('grpc down'); } } });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(502);
    expect(r.body.error).toBe('pricing_unavailable');
  });

  it('[B3.8] [characterisation] GET /meta without a token returns environment and maxShipmentsPerDay', async () => {
    const { call } = await setup();
    const r = await call('GET', '/meta', { auth: false });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ environment: 'test', maxShipmentsPerDay: 5 });
  });

  it('[B3.8] [characterisation] POST /auth/login with a wrong password returns 401 invalid_credentials', async () => {
    const hash = bcrypt.hashSync('right-password', 4);
    const { call } = await setup({ state: { users: [{ id: 7, password_hash: hash }] } });
    const r = await call('POST', '/auth/login', { auth: false, body: { email: 'a@b.c', password: 'wrong' } });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'invalid_credentials' });
  });
});

/** Build an app on a custom pool (stateful fakes for stats/advance) and start it. */
async function setupCustom({ pool, config = {} }) {
  const redis = { async incr() { return 1; }, async expire() {} };
  const pricing = { async quote() { return { total: 1 }; } };
  const cfg = { ...baseConfig, ...config };
  const app = createApp({ pool, redis, pricing, config: cfg, notify: async () => {} });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ sub: 7 }, SECRET);
  async function call(method, path, { auth = true, body, headers = {} } = {}) {
    const h = { ...headers };
    if (auth) h.authorization = `Bearer ${token}`;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json, headers: res.headers };
  }
  return { call, token };
}

/** In-memory shipments table understanding the queries app.js issues. */
function shipmentsPool(initial) {
  const table = initial.map((r) => ({ ...r }));
  const queries = [];
  return {
    table,
    queries,
    async query(sql, params = []) {
      queries.push({ sql, params });
      if (/group by status/.test(sql)) {
        const counts = {};
        for (const r of table) counts[r.status] = (counts[r.status] ?? 0) + 1;
        return { rows: Object.entries(counts).map(([status, n]) => ({ status, n })) };
      }
      if (/^\s*update shipments set status = \$1/.test(sql)) {
        const r = table.find((x) => x.id === params[1]);
        r.status = params[0];
        return { rows: [{ ...r }] };
      }
      if (/from shipments where id/.test(sql)) {
        const r = table.find((x) => x.id === params[0]);
        return { rows: r ? [{ ...r }] : [] };
      }
      return { rows: [] };
    },
  };
}

describe('app: stats', () => {
  it('[B3.1] returns total and byStatus listing every status with 0 for empty ones', async () => {
    const pool = shipmentsPool([
      shipmentRow({ id: 1, status: 'created' }),
      shipmentRow({ id: 2, status: 'created' }),
      shipmentRow({ id: 3, status: 'delivered' }),
    ]);
    const { call } = await setupCustom({ pool });
    const r = await call('GET', '/shipments/stats');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      total: 3,
      byStatus: { created: 2, picked_up: 0, in_transit: 0, delivered: 1, cancelled: 0 },
    });
  });

  it('[B3.1] is not read as a shipment id', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1 })]);
    const { call } = await setupCustom({ pool });
    const r = await call('GET', '/shipments/stats');
    expect(r.status).toBe(200);
    expect(r.body.shipment).toBeUndefined();
    expect(pool.queries.some((q) => /from shipments where id/.test(q.sql))).toBe(false);
  });

  it('[B3.1] with no shipments returns total 0 and every status at 0', async () => {
    const { call } = await setupCustom({ pool: shipmentsPool([]) });
    const r = await call('GET', '/shipments/stats');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({
      total: 0,
      byStatus: { created: 0, picked_up: 0, in_transit: 0, delivered: 0, cancelled: 0 },
    });
  });

  it('[B3.2] without a token returns 401 unauthorized', async () => {
    const { call } = await setupCustom({ pool: shipmentsPool([]) });
    const r = await call('GET', '/shipments/stats', { auth: false });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'unauthorized' });
  });
});

describe('app: advance', () => {
  it('[B3.3] advances a created shipment to picked_up and returns 200', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1, status: 'created' })]);
    const { call } = await setupCustom({ pool });
    const r = await call('POST', '/shipments/1/advance');
    expect(r.status).toBe(200);
    expect(r.body.shipment.status).toBe('picked_up');
    expect(pool.table[0].status).toBe('picked_up');
  });

  it('[B3.3] advances step by step through the forward-only flow', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1, status: 'picked_up' })]);
    const { call } = await setupCustom({ pool });
    expect((await call('POST', '/shipments/1/advance')).body.shipment.status).toBe('in_transit');
    expect((await call('POST', '/shipments/1/advance')).body.shipment.status).toBe('delivered');
  });

  it('[B3.3] returns 404 not_found for an unknown id', async () => {
    const { call } = await setupCustom({ pool: shipmentsPool([]) });
    const r = await call('POST', '/shipments/99/advance');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'not_found' });
  });

  it('[B3.3] returns 409 cannot_advance for a delivered shipment and leaves it unchanged', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1, status: 'delivered' })]);
    const { call } = await setupCustom({ pool });
    const r = await call('POST', '/shipments/1/advance');
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: 'cannot_advance' });
    expect(pool.table[0].status).toBe('delivered');
  });

  it('[B3.3] returns 409 cannot_advance for a cancelled shipment', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1, status: 'cancelled' })]);
    const { call } = await setupCustom({ pool });
    const r = await call('POST', '/shipments/1/advance');
    expect(r.status).toBe(409);
    expect(r.body).toEqual({ error: 'cannot_advance' });
  });
});

describe('app: login success', () => {
  it('[B3.4] returns 200 with a token verifying with the secret and sub = user id, tolerant of case and spaces', async () => {
    const hash = bcrypt.hashSync('right-password', 4);
    const queries = [];
    const pool = {
      async query(sql, params) {
        queries.push({ sql, params });
        return { rows: params[0] === 'ann@example.com' ? [{ id: 42, password_hash: hash }] : [] };
      },
    };
    const { call } = await setupCustom({ pool });
    const r = await call('POST', '/auth/login', { auth: false, body: { email: '  Ann@Example.COM ', password: 'right-password' } });
    expect(r.status).toBe(200);
    expect(typeof r.body.token).toBe('string');
    const payload = jwt.verify(r.body.token, SECRET);
    expect(payload.sub).toBe(42);
    expect(queries[0].params).toEqual(['ann@example.com']);
  });

  it('[B3.4] an unknown email returns 401 invalid_credentials', async () => {
    const { call } = await setupCustom({ pool: { async query() { return { rows: [] }; } } });
    const r = await call('POST', '/auth/login', { auth: false, body: { email: 'x@y.z', password: 'whatever' } });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'invalid_credentials' });
  });
});

describe('app: CORS', () => {
  const pool = () => shipmentsPool([]);

  it('[B3.5] echoes a listed origin in access-control-allow-origin', async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['http://a.test', 'http://b.test'] } });
    const r = await call('GET', '/meta', { auth: false, headers: { origin: 'http://b.test' } });
    expect(r.status).toBe(200);
    expect(r.headers.get('access-control-allow-origin')).toBe('http://b.test');
  });

  it('[B3.5] sends no allow-origin header for an unlisted origin', async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['http://a.test'] } });
    const r = await call('GET', '/meta', { auth: false, headers: { origin: 'http://evil.test' } });
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });

  it('[B3.5] sends no allow-origin header when the request has no Origin', async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['http://a.test'] } });
    const r = await call('GET', '/meta', { auth: false });
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });

  it("[B3.5] '*' allows any origin", async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['*'] } });
    const r = await call('GET', '/meta', { auth: false, headers: { origin: 'http://anything.test' } });
    expect(r.headers.get('access-control-allow-origin')).toBe('http://anything.test');
  });

  it('[B3.5] OPTIONS returns 204 with the allow-origin header for a listed origin', async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['http://a.test'] } });
    const r = await call('OPTIONS', '/shipments', { auth: false, headers: { origin: 'http://a.test' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBe('http://a.test');
  });

  it('[B3.5] OPTIONS from an unlisted origin returns 204 without the allow-origin header', async () => {
    const { call } = await setupCustom({ pool: pool(), config: { corsOrigins: ['http://a.test'] } });
    const r = await call('OPTIONS', '/shipments', { auth: false, headers: { origin: 'http://evil.test' } });
    expect(r.status).toBe(204);
    expect(r.headers.get('access-control-allow-origin')).toBeNull();
  });
});

describe('app: health', () => {
  it('[B3.6] returns 200 {ok:true} when pool.query works', async () => {
    const { call } = await setupCustom({ pool: shipmentsPool([]) });
    const r = await call('GET', '/health', { auth: false });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true });
  });

  it('[B3.6] returns 503 {ok:false} when pool.query throws', async () => {
    const { call } = await setupCustom({ pool: { async query() { throw new Error('db down'); } } });
    const r = await call('GET', '/health', { auth: false });
    expect(r.status).toBe(503);
    expect(r.body).toEqual({ ok: false });
  });
});

describe('app: get by id', () => {
  it('[B3.7] [characterisation] returns 200 with a mapped shipment (weightKg and price as numbers)', async () => {
    const pool = shipmentsPool([shipmentRow({ id: 1, weight_kg: '2.50', price: '12.50' })]);
    const { call } = await setupCustom({ pool });
    const r = await call('GET', '/shipments/1');
    expect(r.status).toBe(200);
    expect(r.body.shipment).toMatchObject({
      id: 1, reference: 'REF-1', recipient: 'Ann', zone: 'A', weightKg: 2.5, express: false, price: 12.5, status: 'created',
    });
    expect(typeof r.body.shipment.weightKg).toBe('number');
    expect(typeof r.body.shipment.price).toBe('number');
  });

  it('[B3.7] [characterisation] returns 404 not_found for an unknown id', async () => {
    const { call } = await setupCustom({ pool: shipmentsPool([]) });
    const r = await call('GET', '/shipments/99');
    expect(r.status).toBe(404);
    expect(r.body).toEqual({ error: 'not_found' });
  });
});

/** Fully injectable app for the route-level / redis / error-path tests. */
async function setupFull({ pool, redis, pricing, config = {} }) {
  const p = pool ?? { async query() { return { rows: [] }; } };
  const r = redis ?? { async incr() { return 1; }, async expire() {} };
  const q = pricing ?? { async quote() { return { total: 1 }; } };
  const app = createApp({ pool: p, redis: r, pricing: q, config: { ...baseConfig, ...config }, notify: async () => {} });
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  servers.push(server);
  const base = `http://127.0.0.1:${server.address().port}`;
  const token = jwt.sign({ sub: 7 }, SECRET);
  async function call(method, path, { authHeader, body } = {}) {
    const h = {};
    if (authHeader !== undefined) h.authorization = authHeader;
    else h.authorization = `Bearer ${token}`;
    if (body !== undefined) h['content-type'] = 'application/json';
    const res = await fetch(base + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { json = undefined; }
    return { status: res.status, body: json };
  }
  return { call, token };
}

describe('app: route validation, paging, errors, rate-limit key', () => {
  it('[B2.1] [characterisation] POST /shipments with an empty reference returns 400 invalid_reference without pricing or insert', async () => {
    const { call, calls } = await setup();
    const r = await call('POST', '/shipments', { body: { ...validBody, reference: '' } });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_reference' });
    expect(calls.quote).toHaveLength(0);
    expect(calls.queries.some((q) => /insert into shipments/.test(q.sql))).toBe(false);
  });

  it('[B2.1] [characterisation] a whitespace-only reference is also rejected as invalid_reference', async () => {
    const { call, calls } = await setup();
    const r = await call('POST', '/shipments', { body: { ...validBody, reference: '   ' } });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_reference' });
    expect(calls.quote).toHaveLength(0);
  });

  it("[B2.2] POST /shipments with zone 'D' returns 400 invalid_zone", async () => {
    const { call, calls } = await setup();
    const r = await call('POST', '/shipments', { body: { ...validBody, zone: 'D' } });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_zone' });
    expect(calls.quote).toHaveLength(0);
  });

  it('[B2.2] POST /shipments with weightKg 70.01 returns 400 invalid_weight', async () => {
    const { call, calls } = await setup();
    const r = await call('POST', '/shipments', { body: { ...validBody, weightKg: 70.01 } });
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_weight' });
    expect(calls.quote).toHaveLength(0);
  });

  it('[B2.2] weightKg 70 (the maximum) is accepted and 0 is rejected', async () => {
    const { call, calls } = await setup();
    const ok = await call('POST', '/shipments', { body: { ...validBody, weightKg: 70 } });
    expect(ok.status).toBe(201);
    expect(calls.quote[0].weightKg).toBe(70);
    const zero = await call('POST', '/shipments', { body: { ...validBody, weightKg: 0 } });
    expect(zero.status).toBe(400);
    expect(zero.body).toEqual({ error: 'invalid_weight' });
  });

  it('[B2.3] GET /shipments?page=0 returns 400 invalid_page without querying the db', async () => {
    const { call, calls } = await setup();
    const r = await call('GET', '/shipments?page=0');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_page' });
    expect(calls.queries).toHaveLength(0);
  });

  it('[B2.3] GET /shipments?limit=51 returns 400 invalid_limit without querying the db', async () => {
    const { call, calls } = await setup();
    const r = await call('GET', '/shipments?limit=51');
    expect(r.status).toBe(400);
    expect(r.body).toEqual({ error: 'invalid_limit' });
    expect(calls.queries).toHaveLength(0);
  });

  it('[B2.3] GET /shipments?limit=0 returns 400 invalid_limit and limit=50 is accepted', async () => {
    const { call } = await setup();
    const bad = await call('GET', '/shipments?limit=0');
    expect(bad.status).toBe(400);
    expect(bad.body).toEqual({ error: 'invalid_limit' });
    const ok = await call('GET', '/shipments?limit=50');
    expect(ok.status).toBe(200);
  });

  it('[B2.4] [characterisation] a non-RuleError from pool.query on GET /shipments/:id returns 500 internal_error', async () => {
    const orig = console.error;
    console.error = () => {};
    try {
      const { call } = await setupFull({ pool: { async query() { throw new Error('db exploded'); } } });
      const r = await call('GET', '/shipments/1');
      expect(r.status).toBe(500);
      expect(r.body).toEqual({ error: 'internal_error' });
    } finally {
      console.error = orig;
    }
  });

  it('[B2.5] [characterisation] first request in a window calls redis.expire once with rl:<userId>:<minute> and 60', async () => {
    const incrKeys = [];
    const expires = [];
    const redis = {
      async incr(k) { incrKeys.push(k); return 1; },
      async expire(k, s) { expires.push([k, s]); },
    };
    const { call } = await setupFull({ pool: shipmentsPool([]), redis });
    const before = Math.floor(Date.now() / 60000);
    const r = await call('GET', '/shipments');
    const after = Math.floor(Date.now() / 60000);
    expect(r.status).toBe(200);
    expect(expires).toHaveLength(1);
    expect(expires[0][1]).toBe(60);
    expect(expires[0][0]).toBe(incrKeys[0]);
    const m = /^rl:7:(\d+)$/.exec(expires[0][0]);
    expect(m).not.toBeNull();
    expect(Number(m[1])).toBeGreaterThanOrEqual(before);
    expect(Number(m[1])).toBeLessThanOrEqual(after);
  });

  it('[B2.5] [characterisation] when incr returns 2 redis.expire is not called', async () => {
    const expires = [];
    const redis = { async incr() { return 2; }, async expire(k, s) { expires.push([k, s]); } };
    const { call } = await setupFull({ pool: shipmentsPool([]), redis });
    const r = await call('GET', '/shipments');
    expect(r.status).toBe(200);
    expect(expires).toHaveLength(0);
  });

  it('[B2.6] [characterisation] a 502 pricing_unavailable carries err.details when present', async () => {
    const pricing = { async quote() { throw Object.assign(new Error('grpc failed'), { details: 'INVALID_ARGUMENT: bad zone' }); } };
    const { call } = await setupFull({ pool: { async query(sql) { return { rows: /count\(\*\)/.test(sql) ? [{ n: 0 }] : [] }; } }, pricing });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: 'pricing_unavailable', detail: 'INVALID_ARGUMENT: bad zone' });
  });

  it('[B2.6] [characterisation] a 502 pricing_unavailable falls back to err.message without details', async () => {
    const pricing = { async quote() { throw new Error('connection refused'); } };
    const { call } = await setupFull({ pool: { async query(sql) { return { rows: /count\(\*\)/.test(sql) ? [{ n: 0 }] : [] }; } }, pricing });
    const r = await call('POST', '/shipments', { body: validBody });
    expect(r.status).toBe(502);
    expect(r.body).toEqual({ error: 'pricing_unavailable', detail: 'connection refused' });
  });

  it('[B2.7] [characterisation] POST /auth/login with an empty body returns 401 invalid_credentials', async () => {
    const queries = [];
    const pool = { async query(sql, params) { queries.push(params); return { rows: [] }; } };
    const { call } = await setupFull({ pool });
    const r = await call('POST', '/auth/login', { authHeader: undefined, body: {} });
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'invalid_credentials' });
    expect(queries[0]).toEqual(['']);
  });

  it('[B2.7] [characterisation] POST /auth/login with no body at all returns 401 invalid_credentials', async () => {
    const { call } = await setupFull({});
    const r = await call('POST', '/auth/login');
    expect(r.status).toBe(401);
    expect(r.body).toEqual({ error: 'invalid_credentials' });
  });

  it("[B2.8] [characterisation] a token sent without the 'Bearer ' prefix is still accepted", async () => {
    const { call, token } = await setupFull({ pool: shipmentsPool([]) });
    const r = await call('GET', '/shipments', { authHeader: token });
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ shipments: [] });
  });
});
