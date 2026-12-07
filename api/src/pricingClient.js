import path from 'node:path';
import { fileURLToPath } from 'node:url';
import grpc from '@grpc/grpc-js';
import protoLoader from '@grpc/proto-loader';

const here = path.dirname(fileURLToPath(import.meta.url));

/** A client for the pricing gRPC service at PRICING_ADDR. */
export function createPricingClient(addr) {
  const def = protoLoader.loadSync(path.join(here, '../../proto/pricing.proto'), { keepCase: false, longs: Number, defaults: true });
  const pkg = grpc.loadPackageDefinition(def).fleetline.pricing;
  const client = new pkg.Pricing(addr, grpc.credentials.createInsecure());
  return {
    quote: (req) =>
      new Promise((resolve, reject) => {
        client.Quote(req, { deadline: Date.now() + 5000 }, (err, reply) => (err ? reject(err) : resolve(reply)));
      }),
    close: () => client.close(),
  };
}
