/** All configuration comes from the environment. A missing required value stops the process at start-up. */
const REQUIRED = ['DATABASE_URL', 'REDIS_URL', 'JWT_SECRET', 'PRICING_ADDR', 'ADMIN_EMAIL', 'ADMIN_PASSWORD', 'APP_ENV', 'CORS_ORIGIN', 'MAX_SHIPMENTS_PER_DAY', 'NOTIFY_WEBHOOK_URL'];
const APP_ENVS = ['development', 'test', 'production'];

export function loadConfig(env = process.env) {
  const missing = REQUIRED.filter((k) => !env[k] || !String(env[k]).trim());
  if (missing.length) throw new Error(`Missing required environment variables: ${missing.join(', ')}`);
  if (env.JWT_SECRET.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');
  if (!APP_ENVS.includes(env.APP_ENV)) throw new Error(`APP_ENV must be one of ${APP_ENVS.join(', ')}`);
  const maxPerDay = Number(env.MAX_SHIPMENTS_PER_DAY);
  if (!Number.isInteger(maxPerDay) || maxPerDay < 1) throw new Error('MAX_SHIPMENTS_PER_DAY must be a whole number of at least 1');
  if (!/^https?:\/\/\S+$/.test(env.NOTIFY_WEBHOOK_URL.trim())) throw new Error('NOTIFY_WEBHOOK_URL must be an http(s) URL');
  return {
    appEnv: env.APP_ENV,
    corsOrigins: env.CORS_ORIGIN.split(',').map((o) => o.trim().replace(/\/$/, '')).filter(Boolean),
    maxShipmentsPerDay: maxPerDay,
    databaseUrl: env.DATABASE_URL,
    redisUrl: env.REDIS_URL,
    jwtSecret: env.JWT_SECRET,
    pricingAddr: env.PRICING_ADDR,
    notifyWebhookUrl: env.NOTIFY_WEBHOOK_URL.trim(),
    adminEmail: env.ADMIN_EMAIL.toLowerCase(),
    adminPassword: env.ADMIN_PASSWORD,
    port: Number(env.PORT ?? 4000),
    rateLimitPerMinute: Number(env.RATE_LIMIT_PER_MINUTE ?? 120),
  };
}
