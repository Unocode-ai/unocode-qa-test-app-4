import { describe, it, expect, afterEach } from 'vitest';
import jwt from 'jsonwebtoken';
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

describe('app: route validation, paging, errors, rate-limit key', () => {
  it.fails('F-e9b14b79 [B2.3] page 1 (the first page) starts at offset 0', async () => {
    const { call, calls } = await setup();
    const r = await call('GET', '/shipments?page=1&limit=20');
    expect(r.status).toBe(200);
    const q = calls.queries.find((x) => /from shipments/.test(x.sql));
    expect(q.params[1]).toBe(20);
    expect(q.params[2]).toBe(0);
  });
});
