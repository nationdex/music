const routes = new Map([
  [
    '/up/adi/api/lyrics',
    { url: 'https://lyrics.adi.rest/api/lyrics', lyrics: true },
  ],
  ['/up/lrclib/api/get', { url: 'https://lrclib.net/api/get', lyrics: true }],
  [
    '/up/lrcmux/compat/kpoe/v2/lyrics/get',
    { url: 'https://api.lrcmux.dev/compat/kpoe/v2/lyrics/get', lyrics: true },
  ],
  ['/up/itunes/search', { url: 'https://itunes.apple.com/search' }],
  [
    '/up/audius/v1/tracks/search',
    {
      url: 'https://api.audius.co/v1/tracks/search',
      fallback: 'https://discoveryprovider.audius.co/v1/tracks/search',
      query: 'app_name=adimusic',
    },
  ],
  [
    '/up/innertube/search',
    {
      url: 'https://www.youtube.com/youtubei/v1/search?prettyPrint=false',
      post: true,
    },
  ],
]);

const postLimit = 2048;
const responseLimit = 8 * 1024 * 1024;
const cacheLimit = 64 * 1024 * 1024;
const cache = new Map();
const pending = new Map();
const minute = 60 * 1000;
let cacheBytes = 0;

async function readBody(stream, limit) {
  if (!stream) return new Uint8Array();
  const reader = stream.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        void reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const body = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return body;
}

function remember(key, result, ttl) {
  const size = result.body.byteLength + key.length * 2;
  cacheBytes -= cache.get(key)?.size || 0;
  cache.delete(key);
  cache.set(key, {
    result,
    size,
    expires: Date.now() + ttl,
    staleUntil: Date.now() + 7 * 24 * 60 * minute,
  });
  cacheBytes += size;
  while (cacheBytes > cacheLimit || cache.size > 1024) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).size;
    cache.delete(oldest);
  }
}

async function fetchUpstream(url, route, body) {
  const headers = new Headers({ 'User-Agent': 'AdiMusic/1.0' });
  if (route.post) {
    headers.set('Origin', 'https://www.youtube.com');
    headers.set('Content-Type', 'application/json');
    headers.set(
      'User-Agent',
      'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36',
    );
  }
  const signal = AbortSignal.timeout(route.fallback ? 4500 : 10000);
  try {
    const upstream = await fetch(url, {
      method: route.post ? 'POST' : 'GET',
      headers,
      body,
      redirect: 'manual',
      signal,
    });
    if (upstream.status >= 300 && upstream.status < 400) {
      void upstream.body?.cancel().catch(() => {});
      return { status: 502 };
    }

    const data = await readBody(upstream.body, responseLimit);
    if (!data) return { status: 502 };

    // Upstream documents arrive on the app's origin. Never serve them as active content.
    const mime = upstream.headers
      .get('content-type')
      ?.split(';', 1)[0]
      .trim()
      .toLowerCase();
    const type =
      mime === 'application/json' || mime?.endsWith('+json')
        ? 'application/json; charset=utf-8'
        : 'text/plain; charset=utf-8';
    return { status: upstream.status, body: data, type };
  } catch {
    return { status: signal.aborted ? 504 : 502 };
  }
}

function outgoing(result, head) {
  const headers = new Headers({
    'X-Content-Type-Options': 'nosniff',
    'Cache-Control': 'no-store',
  });
  if (result.status === 200)
    headers.set('Cache-Control', 'public, max-age=600');
  if (result.type) headers.set('Content-Type', result.type);
  if (result.body && ![204, 205, 304].includes(result.status)) {
    headers.set('Content-Length', String(result.body.byteLength));
    return new Response(head ? null : result.body, {
      status: result.status,
      headers,
    });
  }
  return new Response(null, { status: result.status, headers });
}

export async function proxyUpstream(request) {
  const incoming = new URL(request.url);
  const route = routes.get(incoming.pathname);
  if (!route) return null;

  const head = request.method === 'HEAD';
  if (
    route.post ? request.method !== 'POST' : request.method !== 'GET' && !head
  ) {
    return new Response('Forbidden', { status: 403 });
  }

  let body;
  if (route.post) {
    if (Number(request.headers.get('content-length')) > postLimit) {
      return new Response('Request body too large', { status: 413 });
    }
    try {
      body = await readBody(request.body, postLimit);
    } catch {
      return new Response('Invalid request body', { status: 400 });
    }
    if (!body) return new Response('Request body too large', { status: 413 });
  }

  const target = new URL(route.url);
  if (!route.post) {
    const query = incoming.search.slice(1);
    target.search = [route.query, query].filter(Boolean).join('&');
  }
  const key = target.href + '\n' + (body?.toBase64() || '');
  const cached = cache.get(key);
  if (cached?.expires > Date.now()) return outgoing(cached.result, head);

  let job = pending.get(key);
  if (!job) {
    if (pending.size >= 64)
      return new Response('Upstream service busy', { status: 503 });
    job = fetchUpstream(target, route, body)
      .then(async (result) => {
        if (!route.fallback || (result.status !== 429 && result.status < 500))
          return result;
        const alternate = new URL(route.fallback);
        alternate.search = target.search;
        const fallback = await fetchUpstream(alternate, route, body);
        return fallback.status === 200 ? fallback : result;
      })
      .then((result) => {
        if (result.status === 200 || result.status === 404) {
          const ttl =
            result.status === 200
              ? route.lyrics
                ? 360
                : 30
              : route.lyrics
                ? 5
                : 1;
          remember(key, result, ttl * minute);
        } else if (
          [500, 502, 503, 504].includes(result.status) &&
          cached?.staleUntil > Date.now()
        ) {
          return cached.result;
        }
        return result;
      })
      .finally(() => pending.delete(key));
    pending.set(key, job);
  }
  return outgoing(await job, head);
}
