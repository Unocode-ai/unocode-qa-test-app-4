import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const appSource = readFileSync(path.join(dir, '../public/app.js'), 'utf8');
const indexHtml = readFileSync(path.join(dir, '../public/index.html'), 'utf8');

// ---- minimal DOM stub -------------------------------------------------------
class El {
  constructor(id) {
    this.id = id;
    this.hidden = false;
    this.value = '';
    this.checked = false;
    this.textContent = '';
    this.children = [];
    this.attrs = {};
    this.listeners = {};
    this._html = '';
  }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = v; if (v === '') this.children = []; }
  append(...c) { this.children.push(...c); }
  setAttribute(k, v) { this.attrs[k] = v; }
  addEventListener(t, fn) { (this.listeners[t] ||= []).push(fn); }
  reset() { this.resetCalled = true; }
  async fire(type) {
    const e = { target: this, preventDefault() {} };
    for (const fn of this.listeners[type] || []) await fn(e);
  }
  find(pred, out = []) {
    for (const c of this.children) { if (pred(c)) out.push(c); c.find(pred, out); }
    return out;
  }
}

const IDS = ['env-banner', 'signout', 'signin-view', 'signin-form', 'email', 'password', 'signin-error', 'app-view',
  'status-filter', 'summary', 'rows', 'empty', 'list-message', 'book-form', 'reference', 'recipient', 'zone',
  'weight', 'express', 'book-message'];
const INITIALLY_HIDDEN = ['env-banner', 'signout', 'signin-error', 'app-view', 'empty'];

function createStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

// routes: { 'METHOD /path': { status, body } | (call) => ({status, body}) }; path is without the /api prefix
function setup({ routes = {}, token } = {}) {
  const els = Object.fromEntries(IDS.map((id) => [id, new El(id)]));
  for (const id of INITIALLY_HIDDEN) els[id].hidden = true;
  els['status-filter'].value = '';
  const document = {
    getElementById: (id) => els[id],
    createElement: (tag) => new El(tag),
  };
  const sessionStorage = createStorage(token ? { token } : {});
  const calls = [];
  const table = {
    'GET /meta': { status: 200, body: { environment: 'production' } },
    'GET /shipments/stats': { status: 200, body: { total: 0, byStatus: {} } },
    'GET /shipments': { status: 200, body: { shipments: [] } },
    ...routes,
  };
  const fetch = vi.fn(async (url, options = {}) => {
    const p = String(url).replace(/^\/api/, '');
    const pathOnly = p.split('?')[0];
    const method = options.method || 'GET';
    calls.push({ method, path: pathOnly, url: String(url), headers: options.headers || {}, body: options.body });
    let r = table[`${method} ${pathOnly}`];
    if (typeof r === 'function') r = r();
    if (!r) r = { status: 404, body: { error: 'not_found' } };
    return {
      status: r.status,
      ok: r.status >= 200 && r.status < 300,
      json: async () => {
        if (r.body === undefined) throw new Error('no body');
        return r.body;
      },
    };
  });
  new Function('document', 'sessionStorage', 'fetch', appSource)(document, sessionStorage, fetch);
  return { els, sessionStorage, calls, fetch, table };
}

const settle = async (fn) => vi.waitFor(fn);
// A macrotask turn drains every pending promise chain (fetch -> json -> then/catch), as the stub uses no timers.
const flushAsync = () => new Promise((resolve) => setTimeout(resolve, 0));

const shipment = (over = {}) => ({ id: 1, reference: 'REF-1', recipient: 'Ann', zone: 'A', weightKg: 2, price: 5, status: 'created', ...over });

async function signIn(ctx, routes) {
  Object.assign(ctx.table, { 'POST /auth/login': { status: 200, body: { token: 'tok-123' } }, ...routes });
  ctx.els.email.value = 'op@example.com';
  ctx.els.password.value = 'pw';
  await ctx.els['signin-form'].fire('submit');
  await settle(() => expect(ctx.calls.some((c) => c.path === '/shipments/stats')).toBe(true));
}

const cancelButtons = (ctx) => ctx.els.rows.find((c) => c.attrs && c.attrs['aria-label']);

describe('web/public/app.js', () => {
  describe('sign-in', () => {
    it('[characterisation] [B3.1] failed login shows the error, unhides it, stores no token and keeps sign-in view', async () => {
      const ctx = setup({ routes: { 'POST /auth/login': { status: 401, body: { error: 'invalid_credentials' } } } });
      ctx.els.email.value = 'a@b.c';
      ctx.els.password.value = 'bad';
      await ctx.els['signin-form'].fire('submit');
      expect(ctx.els['signin-error'].textContent).toBe('Email or password is incorrect');
      expect(ctx.els['signin-error'].hidden).toBe(false);
      expect(ctx.sessionStorage.getItem('token')).toBeNull();
      expect(ctx.els['signin-view'].hidden).toBe(false);
      expect(ctx.els['app-view'].hidden).toBe(true);
    });

    it('[characterisation] [B3.1] login sends the typed email and password as JSON', async () => {
      const ctx = setup({ routes: { 'POST /auth/login': { status: 401, body: {} } } });
      ctx.els.email.value = 'a@b.c';
      ctx.els.password.value = 'bad';
      await ctx.els['signin-form'].fire('submit');
      const call = ctx.calls.find((c) => c.path === '/auth/login');
      expect(call.method).toBe('POST');
      expect(JSON.parse(call.body)).toEqual({ email: 'a@b.c', password: 'bad' });
    });

    it('[B3.2] successful login stores token, hides sign-in, shows app view and Sign out', async () => {
      const ctx = setup();
      await signIn(ctx);
      expect(ctx.sessionStorage.getItem('token')).toBe('tok-123');
      expect(ctx.els['signin-view'].hidden).toBe(true);
      expect(ctx.els['app-view'].hidden).toBe(false);
      expect(ctx.els.signout.hidden).toBe(false);
      expect(ctx.els['signin-error'].hidden).toBe(true);
    });

    it('[B3.2] later API calls send x-session-token with the token', async () => {
      const ctx = setup();
      await signIn(ctx);
      await settle(() => expect(ctx.calls.some((c) => c.path === '/shipments')).toBe(true));
      const list = ctx.calls.find((c) => c.path === '/shipments');
      const stats = ctx.calls.find((c) => c.path === '/shipments/stats');
      expect(list.headers['x-session-token']).toBe('tok-123');
      expect(stats.headers['x-session-token']).toBe('tok-123');
    });

    it('[B3.2] the login request itself carries no session token', async () => {
      const ctx = setup();
      await signIn(ctx);
      const login = ctx.calls.find((c) => c.path === '/auth/login');
      expect(login.headers['x-session-token']).toBeUndefined();
    });

    it('[B3.2] a token already in sessionStorage opens the app view on load', async () => {
      const ctx = setup({ token: 'saved' });
      expect(ctx.els['app-view'].hidden).toBe(false);
      expect(ctx.els['signin-view'].hidden).toBe(true);
      await settle(() => expect(ctx.calls.some((c) => c.path === '/shipments')).toBe(true));
      expect(ctx.calls.find((c) => c.path === '/shipments').headers['x-session-token']).toBe('saved');
    });
  });

  describe('session expiry and sign out', () => {
    it('[characterisation] [B3.3] a 401 on another path clears the token and returns to sign-in', async () => {
      const ctx = setup({ token: 'saved' });
      await settle(() => expect(ctx.calls.some((c) => c.path === '/shipments')).toBe(true));
      ctx.table['GET /shipments'] = { status: 401, body: { error: 'unauthorized' } };
      await ctx.els['status-filter'].fire('change');
      await settle(() => expect(ctx.els['signin-view'].hidden).toBe(false));
      expect(ctx.sessionStorage.getItem('token')).toBeNull();
      expect(ctx.els['app-view'].hidden).toBe(true);
      expect(ctx.els.signout.hidden).toBe(true);
    });

    it('[characterisation] [B3.3] after expiry no further request carries the old token', async () => {
      const ctx = setup({ token: 'saved' });
      await settle(() => expect(ctx.calls.some((c) => c.path === '/shipments')).toBe(true));
      ctx.table['GET /shipments'] = { status: 401, body: {} };
      await ctx.els['status-filter'].fire('change');
      await settle(() => expect(ctx.els['signin-view'].hidden).toBe(false));
      ctx.table['GET /shipments'] = { status: 200, body: { shipments: [] } };
      const before = ctx.calls.length;
      await ctx.els['status-filter'].fire('change');
      await settle(() => expect(ctx.calls.length).toBeGreaterThan(before));
      expect(ctx.calls[ctx.calls.length - 1].headers['x-session-token']).toBeUndefined();
    });

    it('[characterisation] [B3.3] a 401 from /auth/login does not clear an existing token', async () => {
      const ctx = setup({ token: 'saved', routes: { 'POST /auth/login': { status: 401, body: {} } } });
      await ctx.els['signin-form'].fire('submit');
      expect(ctx.sessionStorage.getItem('token')).toBe('saved');
      expect(ctx.els['signin-error'].hidden).toBe(false);
    });

    it('[characterisation] [B3.3] Sign out clears the token and shows the sign-in view', async () => {
      const ctx = setup();
      await signIn(ctx);
      await ctx.els.signout.fire('click');
      expect(ctx.sessionStorage.getItem('token')).toBeNull();
      expect(ctx.els['signin-view'].hidden).toBe(false);
      expect(ctx.els['app-view'].hidden).toBe(true);
      expect(ctx.els.signout.hidden).toBe(true);
    });
  });

  describe('shipments list', () => {
    it('[B3.4] renders Cancel only for created shipments', async () => {
      const shipments = [
        shipment({ id: 1, reference: 'R-created', status: 'created' }),
        shipment({ id: 2, reference: 'R-picked', status: 'picked_up' }),
        shipment({ id: 3, reference: 'R-transit', status: 'in_transit' }),
        shipment({ id: 4, reference: 'R-delivered', status: 'delivered' }),
        shipment({ id: 5, reference: 'R-cancelled', status: 'cancelled' }),
      ];
      const ctx = setup({ token: 'saved', routes: { 'GET /shipments': { status: 200, body: { shipments } } } });
      await settle(() => expect(ctx.els.rows.children.length).toBe(5));
      const buttons = cancelButtons(ctx);
      expect(buttons.map((b) => b.attrs['aria-label'])).toEqual(['Cancel R-created']);
      expect(buttons[0].textContent).toBe('Cancel');
    });

    it('[B3.4] with no shipments shows the empty message and no rows', async () => {
      const ctx = setup({ token: 'saved' });
      await settle(() => expect(ctx.els.empty.hidden).toBe(false));
      expect(ctx.els.rows.children.length).toBe(0);
      expect(indexHtml).toMatch(/<p id="empty"[^>]*>No shipments\.<\/p>/);
    });

    it('[B3.4] hides the empty message when shipments exist', async () => {
      const ctx = setup({ token: 'saved', routes: { 'GET /shipments': { status: 200, body: { shipments: [shipment()] } } } });
      await settle(() => expect(ctx.els.rows.children.length).toBe(1));
      expect(ctx.els.empty.hidden).toBe(true);
    });

    it('[B3.4] row shows reference, recipient, price and status label', async () => {
      const ctx = setup({ token: 'saved', routes: { 'GET /shipments': { status: 200, body: { shipments: [shipment({ price: 12.5, status: 'in_transit' })] } } } });
      await settle(() => expect(ctx.els.rows.children.length).toBe(1));
      const html = ctx.els.rows.children[0].innerHTML;
      expect(html).toContain('REF-1');
      expect(html).toContain('Ann');
      expect(html).toContain('$12.50');
      expect(html).toContain('In transit');
    });
  });

  describe('cancel', () => {
    it('[characterisation] [B3.5] clicking Cancel POSTs the cancel endpoint and shows "<ref> cancelled"', async () => {
      const ctx = setup({
        token: 'saved',
        routes: {
          'GET /shipments': { status: 200, body: { shipments: [shipment({ id: 42, reference: 'REF-42' })] } },
          'POST /shipments/42/cancel': { status: 200, body: { shipment: { id: 42, status: 'cancelled' } } },
        },
      });
      await settle(() => expect(cancelButtons(ctx).length).toBe(1));
      await cancelButtons(ctx)[0].fire('click');
      const call = ctx.calls.find((c) => c.path === '/shipments/42/cancel');
      expect(call.method).toBe('POST');
      expect(call.url).toBe('/api/shipments/42/cancel');
      expect(ctx.els['list-message'].textContent).toBe('REF-42 cancelled');
    });

    it('[characterisation] [B3.5] reloads the list after a successful cancel', async () => {
      const ctx = setup({
        token: 'saved',
        routes: {
          'GET /shipments': { status: 200, body: { shipments: [shipment({ id: 42 })] } },
          'POST /shipments/42/cancel': { status: 200, body: {} },
        },
      });
      await settle(() => expect(cancelButtons(ctx).length).toBe(1));
      const listCalls = () => ctx.calls.filter((c) => c.method === 'GET' && c.path === '/shipments').length;
      const before = listCalls();
      await cancelButtons(ctx)[0].fire('click');
      await settle(() => expect(listCalls()).toBe(before + 1));
    });

    it('[characterisation] [B3.5] a 409 cannot_cancel shows "Could not cancel <ref>: cannot_cancel"', async () => {
      const ctx = setup({
        token: 'saved',
        routes: {
          'GET /shipments': { status: 200, body: { shipments: [shipment({ id: 7, reference: 'REF-7' })] } },
          'POST /shipments/7/cancel': { status: 409, body: { error: 'cannot_cancel' } },
        },
      });
      await settle(() => expect(cancelButtons(ctx).length).toBe(1));
      await cancelButtons(ctx)[0].fire('click');
      expect(ctx.els['list-message'].textContent).toBe('Could not cancel REF-7: cannot_cancel');
    });
  });

  describe('environment banner', () => {
    it('[B3.6] staging shows "Staging environment" unhidden', async () => {
      const ctx = setup({ routes: { 'GET /meta': { status: 200, body: { environment: 'staging' } } } });
      await settle(() => expect(ctx.els['env-banner'].hidden).toBe(false));
      expect(ctx.els['env-banner'].textContent).toBe('Staging environment');
    });

    it('[B3.6] production keeps the banner hidden', async () => {
      const ctx = setup({ routes: { 'GET /meta': { status: 200, body: { environment: 'production' } } } });
      await settle(() => expect(ctx.calls.some((c) => c.path === '/meta')).toBe(true));
      await flushAsync();
      expect(ctx.els['env-banner'].hidden).toBe(true);
      expect(ctx.els['env-banner'].textContent).toBe('');
    });

    it('[B3.6] a failed /meta keeps the banner hidden', async () => {
      const ctx = setup({ routes: { 'GET /meta': { status: 500, body: { error: 'boom' } } } });
      await settle(() => expect(ctx.calls.some((c) => c.path === '/meta')).toBe(true));
      await flushAsync();
      expect(ctx.els['env-banner'].hidden).toBe(true);
      expect(ctx.els['env-banner'].textContent).toBe('');
    });
  });

  describe('booking form', () => {
    const fillBooking = (ctx) => {
      ctx.els.reference.value = 'REF-9';
      ctx.els.recipient.value = 'Bob';
      ctx.els.zone.value = 'B';
      ctx.els.weight.value = '2.5';
      ctx.els.express.checked = true;
    };

    it('[B3.7] a 201 shows "Booked <ref> for $12.50"', async () => {
      const ctx = setup({ routes: { 'POST /shipments': { status: 201, body: { shipment: { reference: 'REF-9', price: 12.5 } } } } });
      fillBooking(ctx);
      await ctx.els['book-form'].fire('submit');
      expect(ctx.els['book-message'].textContent).toBe('Booked REF-9 for $12.50');
      expect(ctx.els['book-form'].resetCalled).toBe(true);
    });

    it('[B3.7] sends the form values as the booking payload', async () => {
      const ctx = setup({ routes: { 'POST /shipments': { status: 201, body: { shipment: { reference: 'REF-9', price: 12.5 } } } } });
      fillBooking(ctx);
      await ctx.els['book-form'].fire('submit');
      const call = ctx.calls.find((c) => c.method === 'POST' && c.path === '/shipments');
      expect(JSON.parse(call.body)).toEqual({ reference: 'REF-9', recipient: 'Bob', zone: 'B', weightKg: 2.5, express: true });
    });

    it('[B3.7] a 400 invalid_weight shows "Could not book: invalid_weight"', async () => {
      const ctx = setup({ routes: { 'POST /shipments': { status: 400, body: { error: 'invalid_weight' } } } });
      fillBooking(ctx);
      await ctx.els['book-form'].fire('submit');
      expect(ctx.els['book-message'].textContent).toBe('Could not book: invalid_weight');
      expect(ctx.els['book-form'].resetCalled).toBeUndefined();
    });

    it('[B3.7] a failure without an error body shows "Could not book: request_failed"', async () => {
      const ctx = setup({ routes: { 'POST /shipments': { status: 500 } } });
      fillBooking(ctx);
      await ctx.els['book-form'].fire('submit');
      expect(ctx.els['book-message'].textContent).toBe('Could not book: request_failed');
    });
  });
});
