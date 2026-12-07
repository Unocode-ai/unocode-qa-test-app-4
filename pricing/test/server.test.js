import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import grpc from '@grpc/grpc-js';
import { spawn } from 'node:child_process';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer, loadPricing } from '../src/server.js';

const SERVER_JS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/server.js');

function runNode(args, env = {}) {
  return new Promise((resolve) => {
    const base = { ...process.env };
    delete base.FUEL_SURCHARGE_PCT;
    delete base.PRICING_PORT;
    const child = spawn(process.execPath, args, { env: { ...base, ...env } });
    let stdout = '';
    let stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    child.stdout.on('data', (d) => {
      stdout += d;
    });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      resolve({ code, signal, stdout, stderr });
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '::', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
    s.on('error', reject);
  });
}

let server;
let client;

function start(pct = 12) {
  return new Promise((resolve, reject) => {
    server = createServer(pct);
    server.bindAsync('127.0.0.1:0', grpc.ServerCredentials.createInsecure(), (err, port) => {
      if (err) return reject(err);
      const pkg = loadPricing();
      client = new pkg.Pricing(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
      resolve();
    });
  });
}

function call(request) {
  return new Promise((resolve) => {
    client.Quote(request, (err, reply) => resolve({ err, reply }));
  });
}

beforeEach(async () => {
  await start(12);
});

afterEach(() => {
  client.close();
  server.forceShutdown();
});

describe('pricing gRPC server', () => {
  it('[B3.1] zone A, 1 kg, express false returns the full breakdown', async () => {
    const { err, reply } = await call({ zone: 'A', weightKg: 1, express: false });
    expect(err).toBeNull();
    expect(reply).toEqual({
      base: 5,
      weightCost: 1.2,
      heavyFee: 0,
      expressFee: 0,
      fuelSurcharge: 0.74,
      total: 6.94,
    });
  });

  it('[B3.2] zone D fails with INVALID_ARGUMENT', async () => {
    const { err, reply } = await call({ zone: 'D', weightKg: 1, express: false });
    expect(reply).toBeUndefined();
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(err.code).toBe(3);
  });

  it('[B3.3] weightKg 0 fails with INVALID_ARGUMENT', async () => {
    const { err } = await call({ zone: 'A', weightKg: 0, express: false });
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('[B3.3] weightKg 70.01 fails with INVALID_ARGUMENT', async () => {
    const { err } = await call({ zone: 'A', weightKg: 70.01, express: false });
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('[B3.3] negative weightKg fails with INVALID_ARGUMENT', async () => {
    const { err } = await call({ zone: 'A', weightKg: -5, express: false });
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('[B3.4] express true adds 50% of base + weight + heavy fee (zone B, 10 kg)', async () => {
    const { err, reply } = await call({ zone: 'B', weightKg: 10, express: true });
    expect(err).toBeNull();
    expect(reply.expressFee).toBe(10);
    expect(reply.base).toBe(8);
    expect(reply.weightCost).toBe(12);
    // (8 + 12 + 10) = 30, fuel 12% = 3.6, total 33.6
    expect(reply.fuelSurcharge).toBe(3.6);
    expect(reply.total).toBe(33.6);
  });

  it('[B3.5] [characterisation] a request omitting express yields expressFee 0', async () => {
    const { err, reply } = await call({ zone: 'B', weightKg: 10 });
    expect(err).toBeNull();
    expect(reply.expressFee).toBe(0);
  });

  it('[B3.6] weightKg 70 (upper bound) succeeds and returns a total', async () => {
    const { err, reply } = await call({ zone: 'C', weightKg: 70, express: false });
    expect(err).toBeNull();
    // 12 + 84 + 15 = 111, fuel 12% = 13.32, total 124.32
    expect(reply.heavyFee).toBe(15);
    expect(reply.total).toBe(124.32);
  });

  it('[B3.7] [characterisation] reply uses camelCase fields, not snake_case', async () => {
    const { err, reply } = await call({ zone: 'A', weightKg: 1, express: true });
    expect(err).toBeNull();
    for (const key of ['base', 'weightCost', 'heavyFee', 'expressFee', 'fuelSurcharge', 'total']) {
      expect(reply).toHaveProperty(key);
      expect(typeof reply[key]).toBe('number');
    }
    for (const key of ['weight_cost', 'heavy_fee', 'express_fee', 'fuel_surcharge']) {
      expect(reply).not.toHaveProperty(key);
    }
  });

  it('[B3.8] a request omitting weightKg fails with INVALID_ARGUMENT', async () => {
    const { err, reply } = await call({ zone: 'A', express: false });
    expect(reply).toBeUndefined();
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('[B3.9] an unknown zone error carries the zone in its details', async () => {
    const { err } = await call({ zone: 'D', weightKg: 1, express: false });
    expect(err.details).toBe('unknown zone D');
  });

  it('[B3.10] a request omitting zone is treated as an empty zone (proto defaults applied)', async () => {
    const { err } = await call({ weightKg: 1, express: false });
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(err.details).toBe('unknown zone ');
  });
});

describe('pricing server entrypoint', () => {
  it('[B4.1] importing the module does not start the server or read the env', async () => {
    const r = await runNode(['--input-type=module', '-e', `await import(${JSON.stringify(SERVER_JS)}); console.log('imported');`]);
    expect(r.code).toBe(0);
    expect(r.stderr).toBe('');
    expect(r.stdout.trim()).toBe('imported');
  });

  it.each([
    ['unset', {}],
    ['empty', { FUEL_SURCHARGE_PCT: '' }],
    ['non-numeric', { FUEL_SURCHARGE_PCT: 'abc' }],
  ])('[B4.2] running as main with FUEL_SURCHARGE_PCT %s exits with code 1 and an error', async (_n, env) => {
    const r = await runNode([SERVER_JS], env);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('FUEL_SURCHARGE_PCT is required');
    expect(r.stdout).not.toContain('pricing gRPC');
  });

  it('[B4.3] running as main with a valid pct serves quotes on PRICING_PORT', async () => {
    const port = await freePort();
    const child = spawn(process.execPath, [SERVER_JS], {
      env: { ...process.env, FUEL_SURCHARGE_PCT: '12', PRICING_PORT: String(port) },
    });
    const pkg = loadPricing();
    const c = new pkg.Pricing(`127.0.0.1:${port}`, grpc.credentials.createInsecure());
    try {
      const result = await new Promise((resolve) => {
        c.waitForReady(Date.now() + 10000, (e) => {
          if (e) return resolve({ err: e });
          c.Quote({ zone: 'A', weightKg: 1, express: false }, (err, reply) => resolve({ err, reply }));
        });
      });
      expect(result.err).toBeNull();
      expect(result.reply.total).toBe(6.94);
    } finally {
      c.close();
      child.kill('SIGKILL');
    }
  });

  it('[B4.4] failing to bind the port exits with code 1', async () => {
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, '::', resolve));
    const { port } = blocker.address();
    try {
      const r = await runNode([SERVER_JS], { FUEL_SURCHARGE_PCT: '12', PRICING_PORT: String(port) });
      expect(r.code).toBe(1);
      expect(r.stdout).not.toContain('pricing gRPC');
    } finally {
      blocker.close();
    }
  });
});
