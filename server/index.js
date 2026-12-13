import { isIP } from 'node:net';
import { streamAudius } from './audius.js';
import { serveStatic } from './static.js';
import { proxyUpstream } from './upstreams.js';

const clients = new Map();

function rateLimited(address) {
  const now = Date.now();
  const previous = clients.get(address);
  const tokens = previous
    ? Math.min(40, previous.tokens + (now - previous.time) / 100)
    : 40;
  if (tokens < 1) return true;
  clients.delete(address);
  clients.set(address, { tokens: tokens - 1, time: now });
  if (clients.size > 4096) clients.delete(clients.keys().next().value);
  return false;
}

// Behind a reverse proxy every socket address is the proxy's. With ADI_TRUST_PROXY=1 the first
// X-Forwarded-For entry (if a valid IP) is the client; otherwise the socket address is used.
// Off by default: a directly exposed server must not let clients pick their own bucket.
function clientAddress(request, server) {
  const socket = server?.requestIP(request)?.address;
  if (process.env.ADI_TRUST_PROXY === '1') {
    const first = (request.headers.get('x-forwarded-for') || '')
      .split(',')[0]
      .trim();
    if (isIP(first)) return first;
  }
  return socket;
}

export async function handleRequest(request, server) {
  const path = new URL(request.url).pathname;
  if (path.startsWith('/up/')) {
    const address = clientAddress(request, server);
    if (address && rateLimited(address))
      return new Response('Too many requests', { status: 429 });
    const match = /^\/up\/audius\/v1\/tracks\/([A-Za-z0-9]+)\/stream$/.exec(
      path,
    );
    const response = match
      ? await streamAudius(request, match[1])
      : await proxyUpstream(request);
    if (!response) return new Response('Not found', { status: 404 });
    const headers = new Headers(response.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Content-Security-Policy', "default-src 'none'; sandbox");
    return new Response(response.body, { status: response.status, headers });
  }
  return serveStatic(request);
}

if (import.meta.main) {
  const server = Bun.serve({
    hostname: process.env.ADI_HTTP_HOST || '127.0.0.1',
    port: Number(process.env.ADI_HTTP_PORT || 3000),
    idleTimeout: 30,
    maxRequestBodySize: 2048,
    fetch: handleRequest,
  });
  console.log(`Adi Music listening on ${server.url}`);
}
