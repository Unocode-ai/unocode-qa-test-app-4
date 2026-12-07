import { describe, it, expect, vi, afterEach } from 'vitest';
import { createNotifier } from '../src/notify.js';

const URL_ = 'https://hooks.example.test/abc';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('createNotifier', () => {
  it('[B2.1] POSTs JSON body {"text":"hello"} to the configured url', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    await createNotifier(URL_, fetchImpl)('hello');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(URL_);
    expect(init.method).toBe('POST');
    expect(init.headers['content-type']).toBe('application/json');
    expect(init.body).toBe('{"text":"hello"}');
  });

  it('[B2.2] [characterisation] request carries an AbortSignal', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    await createNotifier(URL_, fetchImpl)('hello');
    expect(fetchImpl.mock.calls[0][1].signal).toBeInstanceOf(AbortSignal);
  });

  it('[B2.2b] request timeout is exactly 3000 ms and the created signal is the one passed to fetch', async () => {
    const sentinel = new AbortController().signal;
    const timeoutSpy = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(sentinel);
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    await createNotifier(URL_, fetchImpl)('hello');
    expect(timeoutSpy).toHaveBeenCalledTimes(1);
    expect(timeoutSpy).toHaveBeenCalledWith(3000);
    expect(fetchImpl.mock.calls[0][1].signal).toBe(sentinel);
  });

  it('[B2.3] non-ok response 500 resolves and warns "webhook answered 500"', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue({ ok: false, status: 500 });
    await expect(createNotifier(URL_, fetchImpl)('hello')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain('webhook answered 500');
  });

  it('[B2.4] rejected fetch resolves to undefined and warns "notify: boom"', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(createNotifier(URL_, fetchImpl)('hello')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('notify: boom');
  });

  it('[B2.5] synchronous throw from fetchImpl does not propagate', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn(() => {
      throw new Error('sync fail');
    });
    await expect(createNotifier(URL_, fetchImpl)('hello')).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledWith('notify: sync fail');
  });

  it('[B2.6] [characterisation] ok response logs no warning', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const fetchImpl = vi.fn().mockResolvedValue({ ok: true, status: 200 });
    await createNotifier(URL_, fetchImpl)('hello');
    expect(warn).not.toHaveBeenCalled();
  });
});
