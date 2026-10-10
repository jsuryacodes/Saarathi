import { readFileSync } from 'node:fs';
import { join } from 'node:path';

/** Test helper: parse a saved Amazon page from __fixtures__ (needs a DOM test environment). */
export function loadFixture(name: string): Document {
  const html = readFileSync(join(import.meta.dirname, '__fixtures__', `${name}.html`), 'utf8');
  return new DOMParser().parseFromString(html, 'text/html');
}
