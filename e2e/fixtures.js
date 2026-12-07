// Shared fixtures for UnoCode QA end-to-end tests.
// - page: draws a visible cursor and a click ripple so recordings are easy to follow
// - step(caption, fn): a captioned test step, screenshotted when it ends
// - login(): signs in with the environment's test account (E2E_USERNAME / E2E_PASSWORD)
// - services: other services' addresses by name (E2E_SERVICES), for REST checks with the request fixture
// - grpc(serviceFullName, protoFile, address): a promise-based client for a gRPC service, from the repo's .proto
const path = require('node:path');
const base = require('@playwright/test');

const CURSOR_SCRIPT = () => {
  const install = () => {
    if (document.getElementById('__uqa_cursor')) return;
    const c = document.createElement('div');
    c.id = '__uqa_cursor';
    // no CSS transition: the cursor is moved by real mouse events and by the harness's glide before each action
    c.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;width:24px;height:24px;margin:-2px 0 0 -2px;left:-40px;top:-40px;' +
      'background:url("data:image/svg+xml;utf8,<svg xmlns=%22http://www.w3.org/2000/svg%22 width=%2224%22 height=%2224%22 viewBox=%220 0 18 18%22><path d=%22M1 1 L1 15 L5 11 L8 17 L10 16 L7 10 L13 10 Z%22 fill=%22black%22 stroke=%22white%22 stroke-width=%221.2%22/></svg>") no-repeat;';
    document.documentElement.appendChild(c);
    const move = (e) => { c.style.left = e.clientX + 'px'; c.style.top = e.clientY + 'px'; };
    document.addEventListener('mousemove', move, true);
    // Our animations step at 25 fps on purpose: Playwright writes every screen frame for at least 1/25 s of video,
    // so anything faster stretches the video and it drifts from real time (and from the click sounds).
    const FRAME = 40;
    // travel from where the cursor was to the target (eased), then hold briefly so the landing is visible
    window.__uqaGlide = (from, to) => new Promise((done) => {
      const n = Math.max(7, Math.min(16, Math.round(Math.hypot(to.x - from.x, to.y - from.y) / 40)));
      let i = 0;
      const tick = () => {
        const t = ++i / n, e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        move({ clientX: from.x + (to.x - from.x) * e, clientY: from.y + (to.y - from.y) * e });
        setTimeout(i < n ? tick : done, i < n ? FRAME : 160);
      };
      tick();
    });
    // the click ripple: a solid red dot under the pointer and two expanding rings, outlined in white so they show on any background
    const ring = (x, y, from, to, width, frames, delay, fill) => {
      const r = document.createElement('div');
      r.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;border-radius:50%;box-sizing:border-box;' +
        'border:' + width + 'px solid #ff2d2d;box-shadow:0 0 0 2px rgba(255,255,255,.9), 0 0 16px rgba(255,45,45,.75);' + (fill === 'solid' ? 'background:#ff2d2d;' : fill ? 'background:rgba(255,45,45,.55);' : '');
      const draw = (k) => {
        const t = Math.max(0, Math.min(1, (k - delay) / frames)), e = 1 - Math.pow(1 - t, 3);
        const d = from + (to - from) * e;
        r.style.width = r.style.height = d + 'px';
        r.style.left = (x - d / 2) + 'px';
        r.style.top = (y - d / 2) + 'px';
        r.style.opacity = String(k < delay ? 0 : 1 - t * t);
      };
      draw(0);
      document.documentElement.appendChild(r);
      let k = 0;
      const tick = () => { draw(++k); if (k < frames + delay) setTimeout(tick, FRAME); else r.remove(); };
      setTimeout(tick, FRAME);
    };
    // a click (or the harness's stand-in for one, see tap below): the ripple, and a log line for the click sound
    const tap = (x, y) => {
      ring(x, y, 24, 30, 0, 16, 0, true); // dot, ~0.65 s
      ring(x, y, 16, 16, 0, 8, 0, 'solid'); // its opaque centre for ~0.3 s: the player finds the click in the video by this
      ring(x, y, 16, 76, 4, 15, 0, false); // main ring
      ring(x, y, 16, 110, 3, 18, 3, false); // wider ring, a beat later
      console.debug('__uqa_click ' + Date.now() + ' ' + Math.round(x) + ' ' + Math.round(y)); // for the click sound on playback
    };
    window.__uqaTap = tap;
    document.addEventListener('mousedown', (e) => { move(e); tap(e.clientX, e.clientY); }, true);

    // Typing: a solid blue keyboard badge inside the field while text goes in (the player finds typing in the video
    // by it, like clicks by the red dot) and a log line with where, how many characters and for how long.
    const badge = document.createElement('div');
    badge.style.cssText = 'position:fixed;z-index:2147483646;pointer-events:none;display:none;width:28px;height:20px;margin:-10px 0 0 -14px;border-radius:4px;' +
      'background:#1f6feb;box-shadow:0 0 0 2px rgba(255,255,255,.95), 0 0 10px rgba(31,111,235,.7);';
    // keys and a space bar in white, kept off the badge's centre line where the player samples it
    badge.innerHTML = '<i style="position:absolute;left:6px;right:6px;top:4px;height:2px;background:repeating-linear-gradient(90deg,#fff 0 3px,transparent 3px 5px)"></i>' +
      '<i style="position:absolute;left:9px;right:9px;bottom:3px;height:2px;background:#fff"></i>';
    document.documentElement.appendChild(badge);
    const spot = () => {
      const el = document.activeElement;
      const r = el && el !== document.body && el.getBoundingClientRect ? el.getBoundingClientRect() : null;
      if (r && r.width > 0) return { x: Math.round(Math.min(r.right - 18, window.innerWidth - 18)), y: Math.round(r.top + r.height / 2) };
      return { x: Math.round(parseFloat(c.style.left) + 30), y: Math.round(parseFloat(c.style.top) - 14) };
    };
    let hideAt = 0;
    const show = (p, ms) => {
      badge.style.left = p.x + 'px';
      badge.style.top = p.y + 'px';
      badge.style.display = 'block';
      hideAt = Date.now() + ms;
      setTimeout(() => { if (Date.now() >= hideAt - 5) badge.style.display = 'none'; }, ms);
    };
    // real keystrokes (pressSequentially, keyboard.type): one burst per run of keys, logged when it ends
    let burst = null, lastKey = 0;
    document.addEventListener('keydown', (e) => {
      if (!e.isTrusted || (e.key.length !== 1 && e.key !== 'Backspace' && e.key !== 'Enter')) return;
      const now = Date.now();
      lastKey = now;
      if (!burst) burst = { at: now, p: spot(), n: 0 };
      burst.n++;
      show(burst.p, 160);
      clearTimeout(burst.t);
      burst.t = setTimeout(() => {
        const b = burst;
        burst = null;
        console.debug('__uqa_type ' + b.at + ' ' + b.p.x + ' ' + b.p.y + ' ' + b.n + ' ' + Math.max(160, Date.now() - b.at - 120));
      }, 300);
    }, true);
    // fill(): the whole text goes in at once, so a short burst sized to it (never more than 0.6 s)
    document.addEventListener('input', (e) => {
      if (!e.isTrusted || !e.inputType || !e.inputType.startsWith('insert') || Date.now() - lastKey < 50) return;
      const n = (e.data || (e.target && e.target.value) || '').length;
      if (!n) return;
      const p = spot(), ms = FRAME * Math.max(4, Math.min(15, Math.round(n * 1.5)));
      show(p, ms);
      console.debug('__uqa_type ' + Date.now() + ' ' + p.x + ' ' + p.y + ' ' + n + ' ' + ms);
    }, true);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', install); else install();
};

// Recordings: Playwright moves the mouse and presses it in the same instant. Glide the drawn cursor to the target first
// (one call inside the page, so slowMo is paid once), then let Playwright click where the cursor already is:
// the ripple and the click sound happen as it arrives.
const mousePos = new WeakMap();
async function glide(page, locator, options, tap) {
  if (!process.env.E2E_RECORD) return;
  try {
    const vp = page.viewportSize() || { width: 1280, height: 800 };
    const from = mousePos.get(page) || { x: vp.width / 2, y: vp.height / 2 };
    const to = await locator.evaluate(async (el, a) => {
      if (el.scrollIntoViewIfNeeded) el.scrollIntoViewIfNeeded(true); else el.scrollIntoView({ block: 'center' });
      const r = el.getBoundingClientRect();
      const to = { x: r.left + (a.p ? a.p.x : r.width / 2), y: r.top + (a.p ? a.p.y : r.height / 2) };
      if (window.__uqaGlide) await window.__uqaGlide(a.from, to);
      if (a.tap && window.__uqaTap) {
        window.__uqaTap(to.x, to.y);
        await new Promise((r) => setTimeout(r, 200)); // click, then type: a beat between them, as a person would
      }
      return to;
    }, { from, p: options && options.position, tap }, { timeout: 3000 });
    mousePos.set(page, to);
  } catch {
    // not there yet: the action itself waits for it and reports any failure
  }
}
let patched = false;
function patchLocators(page) {
  if (patched) return;
  patched = true;
  const proto = Object.getPrototypeOf(page.locator('body'));
  for (const name of ['click', 'dblclick', 'tap', 'check', 'uncheck', 'setChecked', 'hover', 'selectOption', 'fill', 'setInputFiles']) {
    const orig = proto[name];
    if (typeof orig !== 'function') continue;
    proto[name] = async function (...args) {
      // setChecked calls check/uncheck itself: glide once, for the outer call
      if (!this.__uqaActing) {
        const opts = name === 'setChecked' || name === 'selectOption' || name === 'fill' || name === 'setInputFiles' ? args[1] : args[0];
        // fill, selectOption and setInputFiles never press the mouse: draw the click a person would make
        await glide(this.page(), this, opts, name === 'fill' || name === 'selectOption' || name === 'setInputFiles');
      }
      // Call the original as this.<name>(...), not orig.apply(...): Playwright names the action in errors and traces
      // after the call it was entered through ("locator.apply: Timeout" instead of "locator.click: Timeout").
      const outer = !this.__uqaActing;
      Object.defineProperty(this, name, { value: orig, configurable: true, writable: true });
      if (outer) this.__uqaActing = true;
      try {
        return await this[name](...args);
      } finally {
        delete this[name];
        if (outer) delete this.__uqaActing;
      }
    };
  }
}

let stepIndex = 0;

const test = base.test.extend({
  page: async ({ page }, use, testInfo) => {
    // API and gRPC flows still get a page (the step fixture needs one) but never open anything:
    // mark them, so the platform drops their blank about:blank recording
    let opened = false;
    page.on('framenavigated', (f) => { if (f === page.mainFrame() && f.url() !== 'about:blank') opened = true; });
    patchLocators(page);
    // the recording starts with the page and stops when it closes: click times on this clock map onto the video
    const t0 = Date.now();
    const clicks = [];
    page.on('close', () => {
      if (!opened || !clicks.length) return;
      const vp = page.viewportSize() || { width: 1280, height: 800 };
      try { require('node:fs').writeFileSync(testInfo.outputPath('clicks.json'), JSON.stringify({ clicks: clicks.sort((a, b) => a.ms - b.ms), closeMs: Date.now() - t0, width: vp.width, height: vp.height })); } catch {}
    });
    await page.addInitScript(CURSOR_SCRIPT);
    page.on('console', (msg) => {
      const text = msg.text();
      if (text.startsWith('__uqa_click ')) {
        const [at, x, y] = text.slice(12).split(' ').map(Number);
        return void clicks.push({ ms: Math.max(0, at - t0), x, y });
      }
      if (text.startsWith('__uqa_type ')) {
        const [at, x, y, n, d] = text.slice(11).split(' ').map(Number);
        return void clicks.push({ ms: Math.max(0, at - t0), x, y, k: 'type', n, d });
      }
      if (msg.type() === 'error') console.log('[console.error] ' + text);
    });
    page.on('requestfailed', (req) => console.log('[request.failed] ' + req.method() + ' ' + req.url()));
    page.on('response', (res) => { if (res.status() >= 500) console.log('[response.5xx] ' + res.status() + ' ' + res.url()); });
    await use(page);
    if (!opened) await testInfo.attach('uqa-no-page', { body: 'this flow never opened a page', contentType: 'text/plain' });
  },
  step: async ({ page }, use, testInfo) => {
    stepIndex = 0;
    await use(async (caption, fn) => {
      const n = ++stepIndex;
      return base.test.step(caption, async () => {
        try {
          return await fn();
        } finally {
          try {
            if (page.url() === 'about:blank') return; // API and gRPC steps have no page to capture
            const file = testInfo.outputPath('step-' + String(n).padStart(2, '0') + '.png');
            await page.screenshot({ path: file });
            await testInfo.attach('step-' + n + ': ' + caption, { path: file, contentType: 'image/png' });
          } catch {}
        }
      });
    });
  },
  services: async ({}, use) => {
    await use(JSON.parse(process.env.E2E_SERVICES || '{}'));
  },
  grpc: async ({}, use) => {
    const clients = [];
    await use((serviceFullName, protoFile, address) => {
      const grpcJs = require('@grpc/grpc-js');
      const loader = require('@grpc/proto-loader');
      const def = loader.loadSync(path.resolve(__dirname, '..', protoFile), { keepCase: false, longs: Number, enums: String, defaults: true });
      const Ctor = serviceFullName.split('.').reduce((o, k) => o[k], grpcJs.loadPackageDefinition(def));
      const client = new Ctor(address, grpcJs.credentials.createInsecure());
      clients.push(client);
      // client.call('Method', request) resolves with the reply, or rejects with { code, details }
      return {
        status: grpcJs.status,
        call: (method, request, metadata) =>
          new Promise((resolve, reject) => {
            const md = new grpcJs.Metadata();
            for (const [k, v] of Object.entries(metadata || {})) md.set(k, String(v));
            client[method](request, md, { deadline: Date.now() + 10000 }, (err, reply) => (err ? reject(err) : resolve(reply)));
          }),
      };
    });
    for (const c of clients) c.close();
  },
  login: async ({ page }, use) => {
    await use(async () => {
      const user = process.env.E2E_USERNAME, pass = process.env.E2E_PASSWORD;
      if (!user || !pass) throw new Error('No test account configured for this environment');
      await page.goto(process.env.E2E_LOGIN_PATH || '/');
      await page.getByLabel(/email|username/i).first().fill(user);
      await page.getByLabel(/password/i).first().fill(pass);
      await page.getByRole('button', { name: /sign in|log in|login/i }).first().click();
      await page.waitForLoadState('networkidle');
    });
  },
});

module.exports = { test, expect: base.expect };
