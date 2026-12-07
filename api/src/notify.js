/**
 * Posts a short message to the team's incoming webhook (Slack-compatible: `{ "text": "..." }`) when a
 * shipment is booked or cancelled. A notification never blocks or fails the request that caused it:
 * delivery problems are only logged.
 */
export function createNotifier(url, fetchImpl = globalThis.fetch) {
  return async function notify(text) {
    try {
      const res = await fetchImpl(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text }),
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) console.warn(`notify: webhook answered ${res.status}`);
    } catch (err) {
      console.warn(`notify: ${err.message}`);
    }
  };
}
