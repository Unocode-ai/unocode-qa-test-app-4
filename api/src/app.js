import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { canCancel, nextStatus, pageWindow, RuleError, STATUSES, validateShipment } from './rules.js';

const row = (r) => ({
  id: r.id, reference: r.reference, recipient: r.recipient, zone: r.zone, weightKg: Number(r.weight_kg),
  express: r.express, price: Number(r.price), status: r.status, createdAt: r.created_at,
});

/**
 * The REST API. Dependencies are passed in so tests can use real or fake ones:
 * { pool (pg), redis (ioredis-like: incr/expire), pricing ({ quote }), config, notify (optional: async (text)) }
 */
export function createApp({ pool, redis, pricing, config, notify = async () => {} }) {
  const app = express();
  app.use(express.json());
  app.use((req, res, next) => {
    // only the configured web front ends may call the API from a browser
    const origin = req.headers.origin;
    if (origin && (config.corsOrigins.includes('*') || config.corsOrigins.includes(origin))) {
      res.setHeader('access-control-allow-origin', origin);
      res.setHeader('vary', 'Origin');
      res.setHeader('access-control-allow-headers', 'authorization, content-type');
    }
    if (req.method === 'OPTIONS') return res.status(204).end();
    next();
  });

  app.get('/health', async (_req, res) => {
    try {
      await pool.query('select 1');
      res.json({ ok: true });
    } catch {
      res.status(503).json({ ok: false });
    }
  });

  // which deployment this is, for the web UI's environment banner
  app.get('/meta', (_req, res) => res.json({ environment: config.appEnv, maxShipmentsPerDay: config.maxShipmentsPerDay }));

  app.post('/auth/login', async (req, res) => {
    const email = String(req.body?.email ?? '').toLowerCase().trim();
    const { rows } = await pool.query('select id, password_hash from users where email = $1', [email]);
    if (!rows[0] || !(await bcrypt.compare(String(req.body?.password ?? ''), rows[0].password_hash)))
      return res.status(401).json({ error: 'invalid_credentials' });
    res.json({ token: jwt.sign({ sub: rows[0].id }, config.jwtSecret, { expiresIn: '1h' }) });
  });

  const auth = async (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer /, '');
    try {
      req.userId = jwt.verify(token ?? '', config.jwtSecret).sub;
    } catch {
      return res.status(401).json({ error: 'unauthorized' });
    }
    const key = `rl:${req.userId}:${Math.floor(Date.now() / 60000)}`;
    const count = await redis.incr(key);
    if (count === 1) await redis.expire(key, 60);
    if (count > config.rateLimitPerMinute) return res.status(429).json({ error: 'rate_limited' });
    next();
  };

  const handle = (fn) => async (req, res) => {
    try {
      await fn(req, res);
    } catch (err) {
      if (err instanceof RuleError) return res.status(err.status).json({ error: err.code });
      console.error(err);
      res.status(500).json({ error: 'internal_error' });
    }
  };

  app.get('/shipments', auth, handle(async (req, res) => {
    const { limit, offset } = pageWindow(req.query.page, req.query.limit);
    const status = req.query.status ? String(req.query.status) : null;
    if (status && !STATUSES.includes(status)) throw new RuleError(400, 'invalid_status');
    const { rows } = await pool.query(
      `select * from shipments where ($1::text is null or status = $1) order by created_at desc, id desc limit $2 offset $3`,
      [status, limit, offset],
    );
    res.json({ shipments: rows.map(row) });
  }));

  app.post('/shipments', auth, handle(async (req, res) => {
    const s = validateShipment(req.body);
    const today = await pool.query(
      `select count(*)::int as n from shipments where created_by = $1 and created_at >= date_trunc('day', now())`,
      [req.userId],
    );
    if (today.rows[0].n >= config.maxShipmentsPerDay) throw new RuleError(429, 'daily_limit_reached');
    let price;
    try {
      price = (await pricing.quote({ zone: s.zone, weightKg: s.weightKg, express: s.express })).total;
    } catch (err) {
      return res.status(502).json({ error: 'pricing_unavailable', detail: err.details ?? err.message });
    }
    const { rows } = await pool.query(
      `insert into shipments (reference, recipient, zone, weight_kg, express, price, created_by) values ($1,$2,$3,$4,$5,$6,$7) returning *`,
      [s.reference, s.recipient, s.zone, s.weightKg, s.express, price, req.userId],
    );
    res.status(201).json({ shipment: row(rows[0]) });
    notify(`Shipment ${rows[0].reference} booked for ${rows[0].recipient}: zone ${rows[0].zone}, ${Number(rows[0].weight_kg)} kg, $${Number(rows[0].price).toFixed(2)}`);
  }));

  // counts per status, for the dashboard summary (before /shipments/:id so "stats" is not read as an id)
  app.get('/shipments/stats', auth, handle(async (_req, res) => {
    const { rows } = await pool.query('select status, count(*)::int as n from shipments group by status');
    const byStatus = Object.fromEntries(STATUSES.map((s) => [s, 0]));
    for (const r of rows) byStatus[r.status] = r.n;
    res.json({ total: rows.reduce((t, r) => t + r.n, 0), byStatus });
  }));

  app.get('/shipments/:id', auth, handle(async (req, res) => {
    const { rows } = await pool.query('select * from shipments where id = $1', [Number(req.params.id)]);
    if (!rows[0]) throw new RuleError(404, 'not_found');
    res.json({ shipment: row(rows[0]) });
  }));

  app.post('/shipments/:id/advance', auth, handle(async (req, res) => {
    const { rows } = await pool.query('select * from shipments where id = $1', [Number(req.params.id)]);
    if (!rows[0]) throw new RuleError(404, 'not_found');
    const next = nextStatus(rows[0].status);
    const upd = await pool.query('update shipments set status = $1, updated_at = now() where id = $2 returning *', [next, rows[0].id]);
    res.json({ shipment: row(upd.rows[0]) });
  }));

  app.post('/shipments/:id/cancel', auth, handle(async (req, res) => {
    const { rows } = await pool.query('select * from shipments where id = $1', [Number(req.params.id)]);
    if (!rows[0]) throw new RuleError(404, 'not_found');
    if (!canCancel(rows[0].status)) throw new RuleError(409, 'cannot_cancel');
    const upd = await pool.query(`update shipments set status = 'cancelled', updated_at = now() where id = $1 returning *`, [rows[0].id]);
    res.json({ shipment: row(upd.rows[0]) });
    notify(`Shipment ${upd.rows[0].reference} cancelled`);
  }));

  return app;
}
