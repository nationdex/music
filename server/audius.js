import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';

// Fail closed for non-public and special-purpose IPv4 ranges. IPv6 is not
// used until its special-purpose ranges can be classified equivalently.
const blocked = new BlockList();
for (const [address, prefix] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
])
  blocked.addSubnet(address, prefix, 'ipv4');

const MIRROR_FALLBACK_MS = 3000;

function discard(response) {
  response.body?.cancel().catch(() => {});
}

async function upstream(
  request,
  url,
  forwardRange = true,
  signal = request.signal,
) {
  for (let redirects = 0; redirects <= 5; redirects++) {
    signal.throwIfAborted();
    if (
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.port ||
      isIP(url.hostname)
    )
      throw new Error('Invalid destination');
    const addresses = await lookup(url.hostname, { all: true });
    signal.throwIfAborted();
    const target = addresses.find(
      ({ address, family }) => family === 4 && !blocked.check(address, 'ipv4'),
    );
    if (!target) throw new Error('No permitted address');
    const pinned = new URL(url);
    pinned.hostname = target.address;
    const headers = new Headers({
      Host: url.host,
      'User-Agent': 'AdiMusic/1.0',
    });
    if (forwardRange)
      for (const name of ['range', 'if-range'])
        if (request.headers.has(name))
          headers.set(name, request.headers.get(name));
    const headerTimeout = new AbortController();
    const timer = setTimeout(() => headerTimeout.abort(), 30000);
    let response;
    try {
      response = await fetch(pinned, {
        headers,
        redirect: 'manual',
        proxy: false,
        tls: { serverName: url.hostname },
        signal: AbortSignal.any([signal, headerTimeout.signal]),
      });
    } finally {
      clearTimeout(timer);
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      discard(response);
      if (!location || redirects === 5) throw new Error('Invalid redirect');
      url = new URL(location, url);
      continue;
    }
    return response;
  }
  throw new Error('Too many redirects');
}

async function findStreamMirror(request, base) {
  const discovery = new AbortController();
  const discoverySignal = AbortSignal.any([request.signal, discovery.signal]);
  const attempts = [];
  const discoverAndRace = async () => {
    const metadata = await upstream(
      request,
      new URL(`${base}?app_name=adimusic`),
      false,
      discoverySignal,
    );
    if (!metadata.ok) {
      discard(metadata);
      return null;
    }
    const stream = (await metadata.json())?.data?.stream;
    discoverySignal.throwIfAborted();
    if (typeof stream?.url !== 'string') return null;
    const source = new URL(stream.url);
    const mirrors = Array.isArray(stream.mirrors)
      ? stream.mirrors.slice(0, 5)
      : [];
    const candidates = new Map([[source.href, source]]);
    for (const mirror of mirrors) {
      try {
        const candidate = new URL(mirror);
        if (candidate.pathname !== '/' || candidate.search || candidate.hash)
          continue;
        candidate.pathname = source.pathname;
        candidate.search = source.search;
        candidates.set(candidate.href, candidate);
      } catch {
        /* Ignore malformed mirror URLs. */
      }
    }
    return Promise.any(
      [...candidates.values()].map(async (candidate) => {
        const controller = new AbortController();
        attempts.push(controller);
        const signal = AbortSignal.any([request.signal, controller.signal]);
        const response = await upstream(request, candidate, true, signal);
        const usable = request.headers.has('range')
          ? response.status === 206 && response.headers.has('content-range')
          : response.status === 200;
        if (!usable) {
          discard(response);
          throw new Error('Mirror did not return a usable stream');
        }
        return { response, controller };
      }),
    );
  };

  let timer;
  let winner;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, MIRROR_FALLBACK_MS);
    });
    winner = await Promise.race([discoverAndRace(), timeout]);
    return winner?.response;
  } catch {
    return undefined;
  } finally {
    clearTimeout(timer);
    discovery.abort();
    for (const controller of attempts) {
      if (controller !== winner?.controller) controller.abort();
    }
  }
}

export async function streamAudius(request, trackId) {
  if (request.method !== 'GET')
    return new Response('Method not allowed', {
      status: 405,
      headers: { Allow: 'GET' },
    });
  if (!/^[A-Za-z0-9]+$/.test(trackId))
    return new Response('Invalid track ID', { status: 400 });
  const base = `https://api.audius.co/v1/tracks/${trackId}`;
  try {
    let response = await upstream(
      request,
      new URL(`${base}/stream?app_name=adimusic&skip_play_count=true`),
    );
    if (
      response.status >= 500 ||
      (request.headers.has('range') && response.status === 200)
    ) {
      const alternate = await findStreamMirror(request, base);
      if (alternate) {
        discard(response);
        response = alternate;
      }
    }
    const outgoing = new Headers({ 'Cache-Control': 'no-store' });
    for (const name of [
      'content-type',
      'content-length',
      'content-range',
      'accept-ranges',
      'etag',
      'last-modified',
    ]) {
      const value = response.headers.get(name);
      if (value) outgoing.set(name, value);
    }
    return new Response(response.body, {
      status: response.status,
      headers: outgoing,
    });
  } catch {
    return new Response('Audius stream unavailable', { status: 502 });
  }
}
