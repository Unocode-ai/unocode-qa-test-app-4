import { describe, it, expect } from 'vitest';
import { siteAuthOk, upstreamHeaders } from '../../lib/shared.js';

const basic = (s) => 'Basic ' + Buffer.from(s).toString('base64');
const env = { SITE_USERNAME: 'alice', SITE_PASSWORD: 'secret' };

describe('siteAuthOk', () => {
  it('[B4.1] returns true when SITE_USERNAME or SITE_PASSWORD is unset or empty, whatever the header', () => {
    const cases = [
      {},
      { SITE_USERNAME: 'alice' },
      { SITE_PASSWORD: 'secret' },
      { SITE_USERNAME: '', SITE_PASSWORD: '' },
      { SITE_USERNAME: 'alice', SITE_PASSWORD: '' },
      { SITE_USERNAME: '', SITE_PASSWORD: 'secret' },
    ];
    for (const e of cases) {
      expect(siteAuthOk(undefined, e)).toBe(true);
      expect(siteAuthOk('Bearer x', e)).toBe(true);
      expect(siteAuthOk(basic('foo:bar'), e)).toBe(true);
    }
  });

  it('[B4.2] returns true for matching Basic credentials', () => {
    expect(siteAuthOk(basic('alice:secret'), env)).toBe(true);
  });

  it('[B4.2] returns false for a wrong password', () => {
    expect(siteAuthOk(basic('alice:wrong'), env)).toBe(false);
  });

  it('[B4.2] returns false for a wrong user', () => {
    expect(siteAuthOk(basic('bob:secret'), env)).toBe(false);
  });

  it('[B4.2] returns false for a missing header', () => {
    expect(siteAuthOk(undefined, env)).toBe(false);
    expect(siteAuthOk(null, env)).toBe(false);
    expect(siteAuthOk('', env)).toBe(false);
  });

  it('[B4.3] returns false for a non-Basic scheme', () => {
    expect(siteAuthOk('Bearer x', env)).toBe(false);
    expect(siteAuthOk('Bearer ' + Buffer.from('alice:secret').toString('base64'), env)).toBe(false);
  });

  it('[B4.3] returns false for invalid base64 without throwing', () => {
    expect(() => siteAuthOk('Basic !!!not-base64***', env)).not.toThrow();
    expect(siteAuthOk('Basic !!!not-base64***', env)).toBe(false);
  });

  it('[B4.3] returns false for a Basic header with no credentials', () => {
    expect(siteAuthOk('Basic', env)).toBe(false);
    expect(siteAuthOk('Basic ', env)).toBe(false);
  });

  it('[characterisation] [B4.4] accepts a password containing ":"', () => {
    const e = { SITE_USERNAME: 'user', SITE_PASSWORD: 'pa:ss' };
    expect(siteAuthOk(basic('user:pa:ss'), e)).toBe(true);
    expect(siteAuthOk(basic('user:pa'), e)).toBe(false);
  });

  it('[characterisation] [B4.4] rejects a decoded value with no colon', () => {
    expect(siteAuthOk(basic('alicesecret'), env)).toBe(false);
  });
});

describe('upstreamHeaders', () => {
  it('[B4.5] turns x-session-token into a Bearer authorization from a plain object', () => {
    expect(upstreamHeaders({ 'x-session-token': 'abc' }).authorization).toBe('Bearer abc');
  });

  it('[B4.5] turns x-session-token into a Bearer authorization from a Headers instance', () => {
    const h = new Headers({ 'x-session-token': 'abc' });
    expect(upstreamHeaders(h).authorization).toBe('Bearer abc');
  });

  it('[characterisation] [B4.6] without a token gives empty authorization and default json content-type', () => {
    expect(upstreamHeaders({})).toEqual({ 'content-type': 'application/json', authorization: '' });
    expect(upstreamHeaders(new Headers())).toEqual({ 'content-type': 'application/json', authorization: '' });
  });

  it('[characterisation] [B4.6] keeps an existing content-type', () => {
    expect(upstreamHeaders({ 'content-type': 'text/plain' })['content-type']).toBe('text/plain');
    expect(upstreamHeaders(new Headers({ 'content-type': 'text/plain' }))['content-type']).toBe('text/plain');
  });
});
