import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import grpc from '@grpc/grpc-js';
import serverGrpc from '../../pricing/node_modules/@grpc/grpc-js/build/src/index.js';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import protoLoader from '@grpc/proto-loader';
import { createPricingClient } from '../src/pricingClient.js';
import { createServer } from '../../pricing/src/server.js';

let server;
let client;

const PROTO = path.join(path.dirname(fileURLToPath(import.meta.url)), '../../proto/pricing.proto');

function startServer(fuelPct) {
  return new Promise((resolve, reject) => {
    server = createServer(fuelPct);
    server.bindAsync('127.0.0.1:0', serverGrpc.ServerCredentials.createInsecure(), (err, port) => {
      if (err) return reject(err);
      client = createPricingClient(`127.0.0.1:${port}`);
      resolve(port);
    });
  });
}

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

beforeEach(async () => {
  server = undefined;
  client = undefined;
  await startServer(0);
});

afterEach(() => {
  try {
    client?.close();
  } catch {
    /* already closed */
  }
  server?.forceShutdown();
});

describe('pricingClient against a real pricing server', () => {
  it('[B1.1] quote resolves with camelCase breakdown and total 6.2', async () => {
    const reply = await client.quote({ zone: 'A', weightKg: 1, express: false });
    expect(reply).toEqual({
      base: 5,
      weightCost: 1.2,
      heavyFee: 0,
      expressFee: 0,
      fuelSurcharge: 0,
      total: 6.2,
    });
  });

  it('[B1.1] fields the server leaves off the wire are filled with 0 (defaults populated)', async () => {
    const def = protoLoader.loadSync(PROTO, { keepCase: false, longs: Number, defaults: true });
    const pkg = serverGrpc.loadPackageDefinition(def).fleetline.pricing;
    const partial = new serverGrpc.Server();
    partial.addService(pkg.Pricing.service, {
      Quote: (_call, cb) => cb(null, { total: 7 }), // only one field serialized
    });
    const port = await new Promise((resolve, reject) => {
      partial.bindAsync('127.0.0.1:0', serverGrpc.ServerCredentials.createInsecure(), (e, p) => (e ? reject(e) : resolve(p)));
    });
    const c = createPricingClient(`127.0.0.1:${port}`);
    try {
      const reply = await c.quote({ zone: 'A', weightKg: 1, express: false });
      expect(reply).toEqual({ base: 0, weightCost: 0, heavyFee: 0, expressFee: 0, fuelSurcharge: 0, total: 7 });
      expect(Object.keys(reply).sort()).toEqual(['base', 'expressFee', 'fuelSurcharge', 'heavyFee', 'total', 'weightCost']);
    } finally {
      c.close();
      partial.forceShutdown();
    }
  });

  it('[B1.1] quote sets a deadline exactly 5000 ms from now', async () => {
    // Intercept the generated stub's Quote so no real call is made.
    const quoteSpy = vi.fn();
    const realLoad = grpc.loadPackageDefinition;
    const loadSpy = vi.spyOn(grpc, 'loadPackageDefinition').mockImplementation((def) => {
      const pkg = realLoad(def);
      pkg.fleetline.pricing.Pricing.prototype.Quote = quoteSpy;
      return pkg;
    });
    const spied = createPricingClient('127.0.0.1:1');
    loadSpy.mockRestore();
    const T = 1_700_000_000_000;
    const nowSpy = vi.spyOn(Date, 'now').mockReturnValue(T);
    try {
      spied.quote({ zone: 'A', weightKg: 1, express: false });
    } finally {
      nowSpy.mockRestore();
    }
    spied.close();
    expect(quoteSpy).toHaveBeenCalledTimes(1);
    expect(quoteSpy.mock.calls[0][0]).toEqual({ zone: 'A', weightKg: 1, express: false });
    expect(quoteSpy.mock.calls[0][1]).toEqual({ deadline: T + 5000 });
  });

  it('[B1.2] zone D rejects with INVALID_ARGUMENT and details mention the zone', async () => {
    const err = await client.quote({ zone: 'D', weightKg: 1, express: false }).then(
      () => null,
      (e) => e,
    );
    expect(err).not.toBeNull();
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
    expect(err.code).toBe(3);
    expect(err.details).toContain('D');
    expect(err.details).toContain('zone');
  });

  it('[B1.3] weightKg 70.01 rejects with INVALID_ARGUMENT', async () => {
    const err = await client.quote({ zone: 'A', weightKg: 70.01, express: false }).then(
      () => null,
      (e) => e,
    );
    expect(err).not.toBeNull();
    expect(err.code).toBe(grpc.status.INVALID_ARGUMENT);
  });

  it('[B1.3] weightKg 70 resolves', async () => {
    const reply = await client.quote({ zone: 'A', weightKg: 70, express: false });
    // 5 + 84 + 15 heavy = 104, no fuel surcharge
    expect(reply.heavyFee).toBe(15);
    expect(reply.total).toBe(104);
  });

  it('[B1.4] express true, zone B, 10 kg gives expressFee 10 (50% of base + weight)', async () => {
    const reply = await client.quote({ zone: 'B', weightKg: 10, express: true });
    expect(reply.base).toBe(8);
    expect(reply.weightCost).toBe(12);
    expect(reply.expressFee).toBe(10);
    expect(reply.total).toBe(30);
  });

  it('[B1.7] a 10% fuel surcharge from the server is reflected in the total', async () => {
    client.close();
    server.forceShutdown();
    await startServer(10);
    const reply = await client.quote({ zone: 'B', weightKg: 10, express: true });
    // (8 + 12 + 10) = 30, fuel 10% = 3
    expect(reply.fuelSurcharge).toBe(3);
    expect(reply.total).toBe(33);
  });
});

describe('pricingClient failure modes', () => {
  it('[B1.5] [characterisation] quote to an address with nothing listening rejects with UNAVAILABLE', async () => {
    const port = await freePort();
    const dead = createPricingClient(`127.0.0.1:${port}`);
    try {
      const err = await dead.quote({ zone: 'A', weightKg: 1, express: false }).then(
        () => null,
        (e) => e,
      );
      expect(err).not.toBeNull();
      expect(err.code).toBe(grpc.status.UNAVAILABLE);
    } finally {
      dead.close();
    }
  });

  it('[B1.6] [characterisation] close() after a quote does not throw, and a later quote rejects', async () => {
    await client.quote({ zone: 'A', weightKg: 1, express: false });
    expect(() => client.close()).not.toThrow();
    await expect(client.quote({ zone: 'A', weightKg: 1, express: false })).rejects.toBeDefined();
  });
});
