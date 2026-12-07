import { describe, it, expect } from 'vitest';
import { loadConfig } from '../../src/config.js';

const validEnv = (over = {}) => ({
  DATABASE_URL: 'postgres://u:p@localhost:5432/db',
  REDIS_URL: 'redis://localhost:6379',
  JWT_SECRET: 'x'.repeat(40),
  PRICING_ADDR: 'localhost:50051',
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD: 'pw',
  APP_ENV: 'test',
  CORS_ORIGIN: 'http://localhost:5173',
  MAX_SHIPMENTS_PER_DAY: '5',
  NOTIFY_WEBHOOK_URL: 'https://hooks.example.com/abc',
  ...over,
});

describe('loadConfig', () => {
  it('[B2.1] returns a config from a complete valid env with defaults', () => {
    const cfg = loadConfig(validEnv());
    expect(cfg.appEnv).toBe('test');
    expect(cfg.maxShipmentsPerDay).toBe(5);
    expect(typeof cfg.maxShipmentsPerDay).toBe('number');
    expect(cfg.port).toBe(4000);
    expect(cfg.rateLimitPerMinute).toBe(120);
  });

  it('[B2.2] throws listing a missing JWT_SECRET', () => {
    const env = validEnv();
    delete env.JWT_SECRET;
    expect(() => loadConfig(env)).toThrow(/JWT_SECRET/);
  });

  it('[B2.2] treats a whitespace-only value as missing', () => {
    expect(() => loadConfig(validEnv({ JWT_SECRET: '   ' }))).toThrow(/JWT_SECRET/);
  });

  it('[B2.2] lists every missing variable in the message', () => {
    const env = validEnv();
    delete env.DATABASE_URL;
    env.REDIS_URL = '  ';
    expect(() => loadConfig(env)).toThrow(/DATABASE_URL.*REDIS_URL/);
  });

  it('[B2.3] rejects a JWT_SECRET of 31 characters', () => {
    expect(() => loadConfig(validEnv({ JWT_SECRET: 'a'.repeat(31) }))).toThrow(/JWT_SECRET/);
  });

  it('[B2.3] accepts a JWT_SECRET of 32 characters', () => {
    expect(loadConfig(validEnv({ JWT_SECRET: 'a'.repeat(32) })).jwtSecret).toBe('a'.repeat(32));
  });

  it('[B2.4] rejects APP_ENV staging', () => {
    expect(() => loadConfig(validEnv({ APP_ENV: 'staging' }))).toThrow(/APP_ENV/);
  });

  it.each(['development', 'test', 'production'])('[B2.4] accepts APP_ENV %s', (appEnv) => {
    expect(loadConfig(validEnv({ APP_ENV: appEnv })).appEnv).toBe(appEnv);
  });

  it.each(['0', '1.5', 'abc'])('[B2.5] rejects MAX_SHIPMENTS_PER_DAY %s', (v) => {
    expect(() => loadConfig(validEnv({ MAX_SHIPMENTS_PER_DAY: v }))).toThrow(/MAX_SHIPMENTS_PER_DAY/);
  });

  it('[B2.5] accepts MAX_SHIPMENTS_PER_DAY 1', () => {
    expect(loadConfig(validEnv({ MAX_SHIPMENTS_PER_DAY: '1' })).maxShipmentsPerDay).toBe(1);
  });

  it.each(['ftp://x', 'not a url'])('[B2.6] rejects NOTIFY_WEBHOOK_URL %s', (v) => {
    expect(() => loadConfig(validEnv({ NOTIFY_WEBHOOK_URL: v }))).toThrow(/NOTIFY_WEBHOOK_URL/);
  });

  it('[B2.6] trims an https URL padded with spaces', () => {
    const cfg = loadConfig(validEnv({ NOTIFY_WEBHOOK_URL: '  https://hooks.example.com/abc  ' }));
    expect(cfg.notifyWebhookUrl).toBe('https://hooks.example.com/abc');
  });

  it('[B2.7] [characterisation] normalises CORS origins', () => {
    const cfg = loadConfig(validEnv({ CORS_ORIGIN: 'https://a.com/, https://b.com' }));
    expect(cfg.corsOrigins).toEqual(['https://a.com', 'https://b.com']);
  });

  it('[B2.7] [characterisation] lowercases ADMIN_EMAIL', () => {
    expect(loadConfig(validEnv({ ADMIN_EMAIL: 'Admin@Example.COM' })).adminEmail).toBe('admin@example.com');
  });

  it('[B2.7] [characterisation] PORT and RATE_LIMIT_PER_MINUTE override defaults', () => {
    const cfg = loadConfig(validEnv({ PORT: '8080', RATE_LIMIT_PER_MINUTE: '30' }));
    expect(cfg.port).toBe(8080);
    expect(cfg.rateLimitPerMinute).toBe(30);
  });
});
