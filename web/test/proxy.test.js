import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { Readable } from 'node:stream';
import handler from '../api/proxy.js';

const makeReq = ({ method = 'GET', url = '/api/proxy?__path=x', headers = {}, body } = {}) => {
  const req = Readable.from(body === undefined ? [] : [Buffer.from(body)]);
  req.method = method;
  req.url = url;
  req.headers = headers;
  return req;
};

const makeRes = () => {
  const res = {
    statusCode: undefined,
    headers: {},
    body: undefined,
    status(c) {
      res.statusCode = c;
      return res;
    },
    json(o) {
      res.body = o;
      return res;
    },
    setHeader(k, v) {
      res.headers[k.toLowerCase()] = v;
    },
    send(b) {
      res.body = b;
      return res;
    },
  };
  return res;
};

const upstreamResponse = ({ status = 200, body = '{}', contentType } = {}) => {
  const headers = new Headers();
  if (contentType) headers.set('content-type', contentType);
  return new Response(body, { status, headers });
};

let fetchMock;
const originalApiUrl = process.env.API_URL;

beforeEach(() => {
  process.env.API_URL = 'http://api.test';
  fetchMock = vi.fn(async () => upstreamResponse({ contentType: 'application/json' }));
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  if (originalApiUrl === undefined) delete process.env.API_URL;
  else process.env.API_URL = originalApiUrl;
});

describe('proxy handler', () => {
  it('[characterisation] [B1.1] responds 500 api_url_not_set and does not call fetch when API_URL is unset', async () => {
    delete process.env.API_URL;
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'api_url_not_set' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('[characterisation] [B1.1] treats an empty API_URL as unset', async () => {
    process.env.API_URL = '';
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res.statusCode).toBe(500);
    expect(res.body).toEqual({ error: 'api_url_not_set' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('[characterisation] [B1.2] rewrites __path into the target path and drops it from the query', async () => {
    await handler(makeReq({ url: '/api/proxy?__path=shipments/stats&page=2' }), makeRes());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [target] = fetchMock.mock.calls[0];
    expect(String(target)).toBe('http://api.test/shipments/stats?page=2');
    expect(String(target)).not.toContain('__path');
  });

  it('[characterisation] [B1.2] with no other query params the target has no query string', async () => {
    await handler(makeReq({ url: '/api/proxy?__path=shipments' }), makeRes());
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://api.test/shipments');
  });

  it('[characterisation] [B1.2] a missing __path targets the API root', async () => {
    await handler(makeReq({ url: '/api/proxy?page=2' }), makeRes());
    expect(String(fetchMock.mock.calls[0][0])).toBe('http://api.test/?page=2');
  });

  it('[characterisation] [B1.3] GET sends no body even when the stream has data', async () => {
    await handler(makeReq({ method: 'GET', body: 'ignored' }), makeRes());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('GET');
    expect(init.body).toBeUndefined();
  });

  it('[characterisation] [B1.3] HEAD sends no body even when the stream has data', async () => {
    await handler(makeReq({ method: 'HEAD', body: 'ignored' }), makeRes());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('HEAD');
    expect(init.body).toBeUndefined();
  });

  it('[characterisation] [B1.4] POST forwards method and the exact JSON body', async () => {
    await handler(
      makeReq({ method: 'POST', url: '/api/proxy?__path=shipments', headers: { 'content-type': 'application/json' }, body: '{"a":1}' }),
      makeRes(),
    );
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(Buffer.isBuffer(init.body)).toBe(true);
    expect(init.body.toString()).toBe('{"a":1}');
  });

  it('[B1.5] forwards x-session-token as authorization: Bearer <token>', async () => {
    await handler(makeReq({ headers: { 'x-session-token': 'tok123' } }), makeRes());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.authorization).toBe('Bearer tok123');
  });

  it('[B1.5] does not forward a Bearer token when no x-session-token is sent', async () => {
    await handler(makeReq({ headers: {} }), makeRes());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.headers.authorization).not.toMatch(/^Bearer\s+\S/);
  });

  it('[B1.5] does not pass the site Basic authorization header on as the API token', async () => {
    await handler(makeReq({ headers: { authorization: 'Basic abc', 'x-session-token': 'tok' } }), makeRes());
    expect(fetchMock.mock.calls[0][1].headers.authorization).toBe('Bearer tok');
  });

  it('[characterisation] [B1.6] relays upstream status, body and content-type', async () => {
    fetchMock.mockResolvedValueOnce(upstreamResponse({ status: 409, body: '{"error":"conflict"}', contentType: 'application/problem+json' }));
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res.statusCode).toBe(409);
    expect(res.headers['content-type']).toBe('application/problem+json');
    expect(Buffer.isBuffer(res.body)).toBe(true);
    expect(res.body.toString()).toBe('{"error":"conflict"}');
  });

  it('[characterisation] [B1.6] defaults content-type to application/json when upstream has none', async () => {
    const upstream = {
      status: 200,
      headers: new Headers(),
      arrayBuffer: async () => new TextEncoder().encode('{"ok":true}').buffer,
    };
    fetchMock.mockResolvedValueOnce(upstream);
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/json');
    expect(res.body.toString()).toBe('{"ok":true}');
  });

  it('[characterisation] [B1.7] responds 502 api_unreachable when fetch rejects', async () => {
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const res = makeRes();
    await handler(makeReq(), res);
    expect(res.statusCode).toBe(502);
    expect(res.body).toEqual({ error: 'api_unreachable' });
  });

  it('[characterisation] [B1.8] POST with an empty body sends body undefined', async () => {
    await handler(makeReq({ method: 'POST', url: '/api/proxy?__path=shipments' }), makeRes());
    const [, init] = fetchMock.mock.calls[0];
    expect(init.method).toBe('POST');
    expect(init.body).toBeUndefined();
  });
});
