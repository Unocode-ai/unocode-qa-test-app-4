import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import middleware, { config } from '../middleware.js';

const basic = (s) => 'Basic ' + Buffer.from(s).toString('base64');
const req = (authorization) =>
  new Request('http://localhost/', { headers: authorization ? { authorization } : {} });

describe('middleware', () => {
  let saved;
  beforeEach(() => {
    saved = { u: process.env.SITE_USERNAME, p: process.env.SITE_PASSWORD };
    process.env.SITE_USERNAME = 'alice';
    process.env.SITE_PASSWORD = 'secret';
  });
  afterEach(() => {
    if (saved.u === undefined) delete process.env.SITE_USERNAME;
    else process.env.SITE_USERNAME = saved.u;
    if (saved.p === undefined) delete process.env.SITE_PASSWORD;
    else process.env.SITE_PASSWORD = saved.p;
  });

  it('[B4.1] returns 401 "Sign in to view this site" with no authorization header', async () => {
    const res = middleware(req());
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe('Sign in to view this site');
  });

  it('[characterisation] [B4.2] 401 response carries the Basic www-authenticate challenge', () => {
    const res = middleware(req());
    expect(res.headers.get('www-authenticate')).toBe('Basic realm="Fleetline", charset="UTF-8"');
  });

  it('[B4.3] passes through (undefined) with a correct Basic header', () => {
    expect(middleware(req(basic('alice:secret')))).toBeUndefined();
  });

  it('[B4.4] returns 401 with a wrong password in the Basic header', () => {
    const res = middleware(req(basic('alice:wrong')));
    expect(res).toBeInstanceOf(Response);
    expect(res.status).toBe(401);
  });

  it('[B4.4] returns 401 with a wrong username in the Basic header', () => {
    const res = middleware(req(basic('bob:secret')));
    expect(res.status).toBe(401);
  });

  it('[B4.5] passes any request when SITE_PASSWORD is unset', () => {
    delete process.env.SITE_PASSWORD;
    expect(middleware(req())).toBeUndefined();
    expect(middleware(req(basic('x:y')))).toBeUndefined();
  });

  it('[B4.5] passes any request when SITE_USERNAME is unset', () => {
    delete process.env.SITE_USERNAME;
    expect(middleware(req())).toBeUndefined();
  });

  it('[characterisation] [B4.6] config matcher is "/:path*"', () => {
    expect(config.matcher).toBe('/:path*');
  });
});
