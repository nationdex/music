// Keeps the light-dark() fallback in site/assets/css/app.css in step with the color tokens.
//
//   bun tools/css-compat/fallback.mjs           rewrite the block between the compat markers
//   bun tools/css-compat/fallback.mjs --check   exit 1 if it is out of date (used by tests/smoke.sh)
import { readFileSync, writeFileSync } from 'node:fs';

const PATH = 'site/assets/css/app.css';
const css = readFileSync(PATH, 'utf8');
const tokens = css.slice(css.indexOf('/* Tokens. The Material 3 colors'));
const root = /:root \{([\s\S]*?)\n\}/.exec(tokens)?.[1] ?? '';
const pairs = [
  ...root.matchAll(/(--color-[A-Za-z0-9]+):\s*light-dark\(\s*(#[0-9a-fA-F]{3,8})\s*,\s*(#[0-9a-fA-F]{3,8})\s*\)/g)
].map(([, name, light, dark]) => ({ name, light, dark }));
if (pairs.length < 20) {
  console.error(`found only ${pairs.length} light-dark tokens; is the token block intact?`);
  process.exit(1);
}
const lines = (key) => pairs.map((pair) => `    ${pair.name}: ${pair[key]};`).join('\n');
const block =
  `/* compat:start */\n@supports not (color: light-dark(white, black)) {\n  :root {\n${lines('light')}\n  }\n  :root.dark {\n${lines('dark')}\n  }\n}\n/* compat:end */`;
const next = css.replace(/\/\* compat:start \*\/[\s\S]*?\/\* compat:end \*\//, () => block);
if (process.argv.includes('--check')) process.exit(next === css ? 0 : 1);
writeFileSync(PATH, next);
console.log(`fallback block for ${pairs.length} tokens`);
