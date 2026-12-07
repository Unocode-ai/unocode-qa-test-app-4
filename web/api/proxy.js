// Vercel function: /api/* is rewritten here (vercel.json) and passed on to the api service at API_URL.
import { upstreamHeaders } from '../lib/shared.js';

export const config = { api: { bodyParser: false } };

const readBody = (req) =>
  new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });

export default async function handler(req, res) {
  const apiUrl = process.env.API_URL;
  if (!apiUrl) return res.status(500).json({ error: 'api_url_not_set' });
  const url = new URL(req.url, 'http://local');
  const path = url.searchParams.get('__path') ?? '';
  url.searchParams.delete('__path');
  const target = new URL(`/${path}${url.search}`, apiUrl);
  try {
    const body = ['GET', 'HEAD'].includes(req.method) ? undefined : await readBody(req);
    const upstream = await fetch(target, { method: req.method, headers: upstreamHeaders(req.headers), body: body?.length ? body : undefined });
    res.status(upstream.status);
    res.setHeader('content-type', upstream.headers.get('content-type') ?? 'application/json');
    res.send(Buffer.from(await upstream.arrayBuffer()));
  } catch {
    res.status(502).json({ error: 'api_unreachable' });
  }
}
