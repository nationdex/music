import { createHash } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, gzip } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { renderTemplate } from './templates.js';

const root = fileURLToPath(new URL('../site/', import.meta.url));
const compress = { br: promisify(brotliCompress), gzip: promisify(gzip) };
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
  '.xml': 'text/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
};
// CSP notes: Audius audio and the YouTube/Audius search go through the same-origin /up/* proxies,
// so media-src and connect-src need only 'self'. img-src stays https: on purpose: Audius artwork
// URLs come from api.audius.co responses and are served from rotating content-node hosts that
// cannot be enumerated, so a host list would break covers. Known hosts: i.ytimg.com (YouTube).
const securityHeaders = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy':
    'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy':
    "default-src 'self'; script-src 'self' https://www.youtube.com; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; media-src 'self' blob: https://audio-ssl.itunes.apple.com; font-src 'self'; connect-src 'self' http://127.0.0.1:6480 http://localhost:6480; frame-src https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
};

// URLs use a version derived from the actual source tree, so an immutable URL
// changes whenever an asset (or its dependent markup) changes on deployment.
async function treeVersion() {
  const files = [];
  async function walk(directory, prefix = '') {
    for (const entry of await readdir(directory, { withFileTypes: true })) {
      const name = prefix + entry.name;
      if (entry.isDirectory())
        await walk(join(directory, entry.name), name + '/');
      else if (
        entry.isFile() &&
        !/\.(?:br|gz)$/.test(name) &&
        entry.name !== '.source-hash'
      )
        files.push(name);
    }
  }
  await walk(root);
  const hash = createHash('sha256');
  for (const file of files.sort()) {
    hash
      .update(file)
      .update('\0')
      .update(await readFile(join(root, file)))
      .update('\0');
  }
  return hash.digest('hex').slice(0, 12);
}
const version =
  process.env.ADI_DEV === '1' ? Promise.resolve('dev') : treeVersion();

function publicUrl(url) {
  const configured = (process.env.ADI_PUBLIC_URL || '').replace(/\/$/, '');
  if (configured) {
    if (
      !/^https?:\/\/[A-Za-z0-9.:[\]-]+(?::[0-9]+)?(?:\/[A-Za-z0-9._~/-]*)?$/.test(
        configured,
      )
    )
      throw new Error('Invalid ADI_PUBLIC_URL');
    return configured;
  }
  return url.origin;
}

function acceptedEncoding(header) {
  const qualities = new Map();
  for (const part of (header || '').split(',')) {
    const [token, ...params] = part.trim().toLowerCase().split(';');
    const quality = params.find((item) => /^\s*q\s*=/.test(item));
    const parsed = quality ? Number(quality.split('=')[1]) : 1;
    if (token)
      qualities.set(
        token,
        Number.isFinite(parsed) && parsed >= 0 && parsed <= 1 ? parsed : 0,
      );
  }
  const score = (name) => qualities.get(name) ?? qualities.get('*') ?? 0;
  if (score('br') > 0 && score('br') >= score('gzip')) return 'br';
  if (score('gzip') > 0) return 'gzip';
  return null;
}

export async function serveStatic(request) {
  const url = new URL(request.url);
  const path = url.pathname;
  const headers = new Headers(securityHeaders);
  const respond = (body, status = 200) =>
    new Response(request.method === 'HEAD' ? null : body, { status, headers });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    headers.set('Allow', 'GET, HEAD');
    return respond('Method not allowed', 405);
  }
  if (
    path === '/index.html' ||
    path === '/privacy.html' ||
    path === '/privacy/'
  ) {
    headers.set('Location', path === '/index.html' ? '/' : '/privacy');
    return respond(null, 301);
  }

  let file,
    template = false,
    status = 200;
  if (path === '/') {
    file = '/index.html';
    template = true;
  } else if (path === '/privacy') {
    file = '/privacy.html';
    template = true;
  } else if (
    /^\/(?:library(?:\/.*)?|discovery|settings|player)\/?$/.test(path)
  ) {
    file = '/app.html';
    template = true;
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  } else if (/^\/components\/[a-z0-9-]+$/.test(path)) {
    file = path + '.html';
    template = true;
    headers.set('X-Robots-Tag', 'noindex, nofollow');
  } else if (
    ['/sw.js', '/robots.txt', '/sitemap.xml', '/llms.txt'].includes(path)
  ) {
    file = path;
    template = true;
  } else if (
    path === '/manifest.webmanifest' ||
    path === '/favicon.ico' ||
    path === '/app.html'
  ) {
    file = path;
    template = path === '/app.html';
    if (path === '/app.html') headers.set('X-Robots-Tag', 'noindex, nofollow');
  } else if (
    /^\/(?:assets|images|fonts)\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(
      path,
    ) &&
    !/\.(?:br|gz)$/.test(path)
  ) {
    file = path;
  }

  const load = async () => {
    if (!file) throw Object.assign(new Error('Not found'), { code: 'ENOENT' });
    return template
      ? Buffer.from(
          await renderTemplate(root, file, {
            asset_v: await version,
            public_url: publicUrl(url),
          }),
        )
      : await readFile(resolve(root, '.' + file));
  };
  let body;
  try {
    body = await load();
  } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'EISDIR') throw error;
    status = 404;
    file = '/404.html';
    body = Buffer.from(
      await renderTemplate(root, file, {
        asset_v: await version,
        public_url: publicUrl(url),
      }),
    );
  }
  const type = mime[extname(file)] || 'application/octet-stream';
  headers.set('Content-Type', type);
  if (status !== 200) headers.set('Cache-Control', 'no-cache');
  else if (path.startsWith('/assets/'))
    headers.set(
      'Cache-Control',
      url.searchParams.get('v') && url.searchParams.get('v') !== 'dev'
        ? 'public, max-age=31536000, immutable'
        : 'no-cache',
    );
  else if (path.startsWith('/fonts/'))
    headers.set('Cache-Control', 'public, max-age=31536000, immutable');
  else if (path.startsWith('/images/'))
    headers.set(
      'Cache-Control',
      'public, max-age=86400, stale-while-revalidate=604800',
    );
  else if (['/sitemap.xml', '/robots.txt', '/llms.txt'].includes(path))
    headers.set('Cache-Control', 'public, max-age=3600');
  else headers.set('Cache-Control', 'no-cache');
  if (path === '/sw.js') headers.set('Service-Worker-Allowed', '/');
  if (
    /^(?:text\/|application\/(?:javascript|json|manifest\+json)|image\/svg\+xml)/.test(
      type,
    )
  ) {
    headers.set('Vary', 'Accept-Encoding');
    const encoding =
      body.length >= 512 &&
      acceptedEncoding(request.headers.get('accept-encoding'));
    if (encoding) {
      body = await compress[encoding](body);
      headers.set('Content-Encoding', encoding);
    }
  }
  headers.set('Content-Length', String(body.length));
  return respond(body, status);
}
