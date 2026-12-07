import express from 'express';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { siteAuthOk, upstreamHeaders } from './lib/shared.js';

const apiUrl = process.env.API_URL;
if (!apiUrl) {
  console.error('API_URL is required (base URL of the api service)');
  process.exit(1);
}
const port = Number(process.env.WEB_PORT ?? 5173);
const app = express();

// the optional site password (SITE_USERNAME / SITE_PASSWORD), as on Vercel
app.use((req, res, next) => {
  if (siteAuthOk(req.headers.authorization, process.env)) return next();
  res.setHeader('www-authenticate', 'Basic realm="Fleetline", charset="UTF-8"');
  res.status(401).send('Sign in to view this site');
});

// same-origin proxy so the browser only talks to the web service
app.use('/api', express.raw({ type: '*/*', limit: '1mb' }), async (req, res) => {
  try {
    const upstream = await fetch(new URL(req.url, apiUrl), {
      method: req.method,
      headers: upstreamHeaders(req.headers),
      body: ['GET', 'HEAD'].includes(req.method) || !Buffer.isBuffer(req.body) || req.body.length === 0 ? undefined : req.body,
    });
    res.status(upstream.status).type(upstream.headers.get('content-type') ?? 'application/json').send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.status(502).json({ error: 'api_unreachable' });
  }
});

app.use(express.static(path.join(path.dirname(fileURLToPath(import.meta.url)), 'public')));
app.listen(port, () => console.log(`web on :${port}`));
