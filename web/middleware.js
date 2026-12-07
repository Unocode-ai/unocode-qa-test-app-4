// Vercel Routing Middleware: the whole site sits behind the site password (SITE_USERNAME / SITE_PASSWORD).
import { siteAuthOk } from './lib/shared.js';

export const config = { matcher: '/:path*' };

export default function middleware(request) {
  if (siteAuthOk(request.headers.get('authorization'), process.env)) return;
  return new Response('Sign in to view this site', {
    status: 401,
    headers: { 'www-authenticate': 'Basic realm="Fleetline", charset="UTF-8"' },
  });
}
