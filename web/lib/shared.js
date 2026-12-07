/** Shared by the local server (server.js) and the Vercel deployment (middleware.js, api/proxy.js). */

/** True when no site password is set, or the request's Basic credentials match it. */
export function siteAuthOk(authorization, env) {
  const user = env.SITE_USERNAME;
  const pass = env.SITE_PASSWORD;
  if (!user || !pass) return true;
  const m = /^Basic\s+(.+)$/i.exec(authorization ?? '');
  if (!m) return false;
  let decoded = '';
  try {
    decoded = atob(m[1]);
  } catch {
    return false;
  }
  const i = decoded.indexOf(':');
  return i >= 0 && decoded.slice(0, i) === user && decoded.slice(i + 1) === pass;
}

/** Headers for the api service: the browser's session token becomes the API's bearer token. */
export function upstreamHeaders(headers) {
  const get = (k) => (typeof headers.get === 'function' ? headers.get(k) : headers[k]);
  const token = get('x-session-token');
  return { 'content-type': get('content-type') ?? 'application/json', authorization: token ? `Bearer ${token}` : '' };
}
