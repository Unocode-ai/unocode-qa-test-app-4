import { describe, it, expect, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createApp } from '../../src/app.js';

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
