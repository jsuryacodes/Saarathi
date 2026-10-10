// Shrinks a saved Amazon page into a test fixture: drops scripts/styles/frames, redacts session tokens and ids,
// strips bulky attributes the parsers never read. Usage: node scripts/trim-fixture.mjs <in.html> <out.html>
import { readFileSync, writeFileSync } from 'node:fs';

const [src, dst] = process.argv.slice(2);
if (!src || !dst) throw new Error('usage: node scripts/trim-fixture.mjs <in.html> <out.html>');

let s = readFileSync(src, 'utf8');
for (const tag of ['script', 'style', 'noscript', 'iframe'])
  s = s.replace(new RegExp(`<${tag}\\b[\\s\\S]*?</${tag}>`, 'gi'), '');
s = s
  .replace(/<link\b[^>]*>/gi, '')
  .replace(/(anti-csrftoken-a2z"\s+(?:content|value)=")[^"]*/g, '$1REDACTED')
  .replace(
    /(name="(?:appActionToken|workflowState|amzn|metadata1|openid\.[\w.]+)"\s+value=")[^"]*/g,
    '$1REDACTED',
  )
  .replace(
    /\s(?:data-csa-[\w-]+|data-puis-[\w-]+|data-atcb-[\w-]+|srcset|data-srcdoc|data-a-popover|data-s-safe-ajax-modal-trigger|data-component-props|style|data-version-id|data-render-id|data-uuid|data-a-modal|data-action|data-a-carousel-options|data-a-truncate-[\w-]+)="[^"]*"/g,
    '',
  )
  .replace(/(\shref="[^"?]*)\?[^"]*"/g, '$1"')
  .replace(/\b\d{3}-\d{7}-\d{7}\b/g, '000-0000000-0000000') // session / order ids
  .replace(/\n\s*\n+/g, '\n');
writeFileSync(dst, s);
console.log(`${dst}: ${s.length} bytes`);
