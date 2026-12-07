import path from 'node:path';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';
import { quote, QuoteError } from './quote.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const PROTO = path.join(here, '../../proto/pricing.proto');

export function loadPricing() {
  const def = protoLoader.loadSync(PROTO, { keepCase: false, longs: Number, defaults: true });
  return grpc.loadPackageDefinition(def).fleetline.pricing;
}

export function createServer(fuelSurchargePct) {
  const pkg = loadPricing();
  const server = new grpc.Server();
  server.addService(pkg.Pricing.service, {
    Quote(call, callback) {
      try {
        const r = quote({ zone: call.request.zone, weightKg: call.request.weightKg, express: call.request.express }, fuelSurchargePct);
        callback(null, r);
      } catch (err) {
        if (err instanceof QuoteError) return callback({ code: grpc.status.INVALID_ARGUMENT, details: err.message });
        callback({ code: grpc.status.INTERNAL, details: 'internal error' });
      }
    },
  });
  return server;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const pct = process.env.FUEL_SURCHARGE_PCT;
  if (pct === undefined || pct === '' || Number.isNaN(Number(pct))) {
    console.error('FUEL_SURCHARGE_PCT is required (a number, e.g. 12)');
    process.exit(1);
  }
  const port = process.env.PRICING_PORT ?? '50051';
  const server = createServer(Number(pct));
  server.bindAsync(`[::]:${port}`, grpc.ServerCredentials.createInsecure(), (err) => {
    if (err) {
      console.error(err);
      process.exit(1);
    }
    console.log(`pricing gRPC on :${port}`);
  });
}
