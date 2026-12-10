import { describe, it, expect, afterEach } from 'vitest';
import { spawn, spawnSync } from 'node:child_process';
import http from 'node:http';
import net from 'node:net';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const webDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const serverJs = path.join(webDir, 'server.js');

const freePort = () =>
  new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });

const cleanups = [];
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()();
});

/** Fake upstream API; records every request it receives. */
const startUpstream = async (handler) => {
  const calls = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const call = { method: req.method, url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      calls.push(call);
      handler(call, res);
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  cleanups.push(() => new Promise((r) => (server.closeAllConnections?.(), server.close(r))));
  return { calls, url: `http://127.0.0.1:${server.address().port}` };
};

/** Starts web/server.js as a child process and waits until it is listening. */
const startWeb = async (env = {}) => {
  const port = await freePort();
  const childEnv = { ...process.env, WEB_PORT: String(port), ...env };
  delete childEnv.SITE_USERNAME;
  delete childEnv.SITE_PASSWORD;
  Object.assign(childEnv, env);
  const child = spawn(process.execPath, [serverJs], { cwd: webDir, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  let err = '';
  child.stderr.on('data', (d) => (err += d));
  cleanups.push(
    () =>
      new Promise((r) => {
        if (child.exitCode !== null) return r();
        child.once('exit', r);
        child.kill();
      }),
  );
  await new Promise((resolve, reject) => {
    child.stdout.on('data', (d) => {
      out += d;
      if (out.includes('web on :')) resolve();
    });
    child.once('exit', (code) => reject(new Error(`server exited early (${code}): ${err}`)));
  });
  return { base: `http://127.0.0.1:${port}`, port, out: () => out };
};

const basic = (u, p) => 'Basic ' + Buffer.from(`${u}:${p}`).toString('base64');

describe('web/server.js', () => {
  it('[B2.1] exits with code 1 and "API_URL is required" when API_URL is unset', () => {
    const env = { ...process.env, WEB_PORT: '0' };
    delete env.API_URL;
    const r = spawnSync(process.execPath, [serverJs], { cwd: webDir, env, encoding: 'utf8', timeout: 15000 });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('API_URL is required');
  });

  it('[B2.1] treats an empty API_URL as missing', () => {
    const r = spawnSync(process.execPath, [serverJs], {
      cwd: webDir,
      env: { ...process.env, API_URL: '', WEB_PORT: '0' },
      encoding: 'utf8',
      timeout: 15000,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toContain('API_URL is required');
  });

  it('[B2.2] GET / without credentials returns 401 with a Basic realm challenge', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/`);
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Basic realm="Fleetline"/);
    expect(await res.text()).toBe('Sign in to view this site');
  });

  it('[B2.2] GET / with wrong credentials returns 401', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/`, { headers: { authorization: basic('fleet', 'nope') } });
    expect(res.status).toBe(401);
  });

  it('[B2.2] GET / with correct Basic credentials returns 200 and the index.html content', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/`, { headers: { authorization: basic('fleet', 's3cret') } });
    expect(res.status).toBe(200);
    const expected = fs.readFileSync(path.join(webDir, 'public', 'index.html'), 'utf8');
    expect(await res.text()).toBe(expected);
  });

  it('[B2.2] without SITE_USERNAME/SITE_PASSWORD the site is open', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const web = await startWeb({ API_URL: up.url });
    const res = await fetch(`${web.base}/`);
    expect(res.status).toBe(200);
  });

  it('[B2.3] GET /api/shipments maps x-session-token to a Bearer header and relays status, body and content-type', async () => {
    const up = await startUpstream((_c, res) => {
      res.writeHead(206, { 'content-type': 'application/vnd.fleet+json' });
      res.end('{"items":[1,2]}');
    });
    const web = await startWeb({ API_URL: up.url });
    const res = await fetch(`${web.base}/api/shipments`, { headers: { 'x-session-token': 'T' } });
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].method).toBe('GET');
    expect(up.calls[0].url).toBe('/shipments');
    expect(up.calls[0].headers.authorization).toBe('Bearer T');
    expect(res.status).toBe(206);
    expect(res.headers.get('content-type')).toContain('application/vnd.fleet+json');
    expect(await res.text()).toBe('{"items":[1,2]}');
  });

  it('[B2.3] without x-session-token no Bearer authorization reaches the upstream', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    await fetch(`${web.base}/api/shipments`);
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].headers.authorization ?? '').not.toMatch(/^Bearer/);
  });

  it('[B2.3] keeps the query string when proxying', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    await fetch(`${web.base}/api/shipments?page=2&q=a`);
    expect(up.calls[0].url).toBe('/shipments?page=2&q=a');
  });

  it('[characterisation] [B2.4] POST /api/auth/login forwards method and exact body, and relays an upstream 401', async () => {
    const up = await startUpstream((_c, res) => {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end('{"error":"bad_credentials"}');
    });
    const web = await startWeb({ API_URL: up.url });
    const body = '{"email":"a@b.c",  "password":"pw"}';
    const res = await fetch(`${web.base}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body,
    });
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].method).toBe('POST');
    expect(up.calls[0].url).toBe('/auth/login');
    expect(up.calls[0].body.toString()).toBe(body);
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: 'bad_credentials' });
  });

  it('[B2.4] forwards a one-byte POST body unchanged', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    const res = await fetch(`${web.base}/api/x`, { method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'a' });
    expect(res.status).toBe(200);
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].body.toString()).toBe('a');
  });

  it('[B2.4] POST without a body reaches the upstream with an empty body', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    const res = await fetch(`${web.base}/api/x`, { method: 'POST' });
    expect(res.status).toBe(200);
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].method).toBe('POST');
    expect(up.calls[0].body.length).toBe(0);
  });

  it('[B2.4] POST with an empty body (content-length 0) reaches the upstream with an empty body', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    const res = await fetch(`${web.base}/api/x`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '' });
    expect(res.status).toBe(200);
    expect(up.calls[0].body.length).toBe(0);
  });

  it('[B2.4] a GET carrying a body is proxied without that body', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url });
    const status = await new Promise((resolve, reject) => {
      const req = http.request(
        `${web.base}/api/x`,
        { method: 'GET', headers: { 'content-type': 'text/plain', 'content-length': '5' } },
        (res) => {
          res.resume();
          res.on('end', () => resolve(res.statusCode));
        },
      );
      req.on('error', reject);
      req.end('hello');
    });
    expect(status).toBe(200);
    expect(up.calls).toHaveLength(1);
    expect(up.calls[0].method).toBe('GET');
    expect(up.calls[0].body.length).toBe(0);
  });

  it('[B2.7] listens on port 5173 when WEB_PORT is unset', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const env = { ...process.env, API_URL: up.url };
    delete env.WEB_PORT;
    const child = spawn(process.execPath, [serverJs], { cwd: webDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    cleanups.push(
      () =>
        new Promise((r) => {
          if (child.exitCode !== null) return r();
          child.once('exit', r);
          child.kill();
        }),
    );
    let out = '';
    let err = '';
    child.stderr.on('data', (d) => (err += d));
    await new Promise((resolve, reject) => {
      child.stdout.on('data', (d) => {
        out += d;
        if (out.includes('web on :')) resolve();
      });
      child.once('exit', (code) => reject(new Error(`server exited early (${code}): ${err}`)));
    });
    expect(out).toContain('web on :5173');
  });

  it('[characterisation] [B2.5] returns 502 api_unreachable when API_URL points to a closed port', async () => {
    const closed = await freePort();
    const web = await startWeb({ API_URL: `http://127.0.0.1:${closed}` });
    const res = await fetch(`${web.base}/api/anything`);
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'api_unreachable' });
  });

  it('[B2.6] the site password guards /api/*: no credentials gives 401 and the upstream is not called', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/api/shipments`, { headers: { 'x-session-token': 'T' } });
    expect(res.status).toBe(401);
    expect(res.headers.get('www-authenticate')).toMatch(/^Basic realm="Fleetline"/);
    expect(up.calls).toHaveLength(0);
  });

  it('[B2.6] wrong credentials on POST /api/* are rejected and the upstream is not called', async () => {
    const up = await startUpstream((_c, res) => res.end('{}'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/api/auth/login`, {
      method: 'POST',
      headers: { authorization: basic('fleet', 'wrong'), 'content-type': 'application/json' },
      body: '{}',
    });
    expect(res.status).toBe(401);
    expect(up.calls).toHaveLength(0);
  });

  it('[B2.6] with correct site credentials /api/* reaches the upstream', async () => {
    const up = await startUpstream((_c, res) => res.end('{"ok":true}'));
    const web = await startWeb({ API_URL: up.url, SITE_USERNAME: 'fleet', SITE_PASSWORD: 's3cret' });
    const res = await fetch(`${web.base}/api/shipments`, {
      headers: { authorization: basic('fleet', 's3cret'), 'x-session-token': 'T' },
    });
    expect(res.status).toBe(200);
    expect(up.calls).toHaveLength(1);
    // the site Basic credentials must not leak to the API in place of the session token
    expect(up.calls[0].headers.authorization).toBe('Bearer T');
  });

  it('[characterisation] [B2.7] WEB_PORT selects the port and /app.js and /styles.css are served statically', async () => {
    const up = await startUpstream((_c, res) => res.end('x'));
    const web = await startWeb({ API_URL: up.url });
    expect(web.out()).toContain(`web on :${web.port}`);
    const js = await fetch(`http://127.0.0.1:${web.port}/app.js`);
    expect(js.status).toBe(200);
    expect(await js.text()).toBe(fs.readFileSync(path.join(webDir, 'public', 'app.js'), 'utf8'));
    const css = await fetch(`${web.base}/styles.css`);
    expect(css.status).toBe(200);
    expect(css.headers.get('content-type')).toContain('text/css');
    expect(await css.text()).toBe(fs.readFileSync(path.join(webDir, 'public', 'styles.css'), 'utf8'));
    expect(up.calls).toHaveLength(0);
  });
});
