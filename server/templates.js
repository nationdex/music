import { readFile } from 'node:fs/promises';
import { resolve, sep } from 'node:path';

// Render the subset of SSI used by the checked-in site templates.
export async function renderTemplate(root, filename, variables = {}) {
  const base = resolve(root);
  const scope = { ...variables };
  async function render(name, depth = 0) {
    if (depth > 8) throw new Error('Template include depth exceeded');
    const path = resolve(
      base,
      '.' + (name.startsWith('/') ? name : '/' + name),
    );
    if (!path.startsWith(base + sep)) throw new Error('Invalid template path');
    const source = await readFile(path, 'utf8');
    const pattern = /<!--#\s*(set|echo|include)\s+([^]*?)\s*-->/g;
    let output = '',
      offset = 0,
      match;
    while ((match = pattern.exec(source))) {
      output += source.slice(offset, match.index);
      const attrs = Object.fromEntries(
        [...match[2].matchAll(/([a-z]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]),
      );
      if (match[1] === 'set') scope[attrs.var] = attrs.value ?? '';
      if (match[1] === 'echo')
        output += String(scope[attrs.var] ?? attrs.default ?? '(none)');
      if (match[1] === 'include') {
        if (!/^\/partials\/[a-z0-9-]+\.html$/.test(attrs.virtual ?? ''))
          throw new Error('Invalid template include');
        output += await render(attrs.virtual, depth + 1);
      }
      offset = pattern.lastIndex;
    }
    return output + source.slice(offset);
  }
  return render(filename);
}
