// Structured checks that tests/smoke.sh pipes data into. Exit code 0 means the check passed.
//
//   <html> | bun tests/smoke-checks.mjs jsonld
//   <xml>  | bun tests/smoke-checks.mjs sitemap
//   bun tests/smoke-checks.mjs preload <repo-root> <base-url>
import { readFileSync } from 'node:fs';

const [command, ...args] = process.argv.slice(2);
const stdin = () => readFileSync(0, 'utf8');
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

if (command === 'jsonld') {
  const html = stdin();
  const blocks = [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => m[1]);
  if (!blocks.length) fail('no JSON-LD');
  for (const block of blocks) {
    const data = JSON.parse(block);
    if (!('@context' in data)) fail('missing @context');
    if (!data['@graph']) continue;
    const kinds = new Set(data['@graph'].map((node) => node['@type']));
    for (const kind of ['WebSite', 'SoftwareApplication', 'FAQPage']) if (!kinds.has(kind)) fail('missing ' + kind);
    const faq = data['@graph'].find((node) => node['@type'] === 'FAQPage');
    if (faq.mainEntity.length < 3) fail('FAQ too short');
    if ((html.match(/<summary/g) || []).length !== faq.mainEntity.length) fail('FAQ markup and JSON-LD disagree');
  }
} else if (command === 'sitemap') {
  const xml = stdin().replace(/<!--[\s\S]*?-->/g, '');
  if (!/^\s*(<\?xml[^>]*\?>\s*)?<urlset[\s>]/.test(xml) || !/<\/urlset>\s*$/.test(xml)) fail('not a urlset document');
  if ((xml.match(/<loc>\s*https?:\/\/[^<]+<\/loc>/g) || []).length < 2) fail('fewer than two <loc> URLs');
} else if (command === 'preload') {
  const [root, base] = args;
  const seen = new Set();
  const queue = ['app.js'];
  while (queue.length) {
    const file = queue.shift();
    for (const [, name] of readFileSync(`${root}/site/assets/js/${file}`, 'utf8').matchAll(
      /from '\.\/([a-z-]+\.js)'/g,
    )) {
      if (name !== 'app.js' && !seen.has(name)) {
        seen.add(name);
        queue.push(name);
      }
    }
  }
  const html = await (await fetch(base + '/library/tracks', { signal: AbortSignal.timeout(20000) })).text();
  const preloaded = new Set(
    [...html.matchAll(/rel="modulepreload" href="\/assets\/js\/([a-z-]+\.js)(?:\?v=[^"]*)?"/g)].map((m) => m[1]),
  );
  const missing = [...seen].filter((name) => !preloaded.has(name));
  if (missing.length) fail('not preloaded: ' + missing.join(', '));
} else {
  fail('unknown check: ' + command);
}
