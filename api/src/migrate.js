import { loadConfig } from './config.js';
import { createPool, migrate } from './db.js';

const pool = createPool(loadConfig().databaseUrl);
await migrate(pool);
console.log('migrated');
await pool.end();
