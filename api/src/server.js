import Redis from 'ioredis';
import { loadConfig } from './config.js';
import { createPool, migrate, seedAdmin } from './db.js';
import { createPricingClient } from './pricingClient.js';
import { createApp } from './app.js';
import { createNotifier } from './notify.js';

let config;
try {
  config = loadConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const pool = createPool(config.databaseUrl);
await migrate(pool);
await seedAdmin(pool, config.adminEmail, config.adminPassword);
const redis = new Redis(config.redisUrl, { maxRetriesPerRequest: 2 });
const pricing = createPricingClient(config.pricingAddr);

createApp({ pool, redis, pricing, config, notify: createNotifier(config.notifyWebhookUrl) }).listen(config.port, () => console.log(`api on :${config.port}`));
