/** Small DOM helpers shared by the Amazon parsers. All tolerate missing elements. */

export type Root = Document | Element;

export function first(root: Root, selectors: readonly string[]): Element | null {
  for (const s of selectors) {
    const el = root.querySelector(s);
    if (el) return el;
  }
  return null;
}

export const has = (root: Root, selectors: readonly string[]) => first(root, selectors) !== null;

/** Collapse whitespace; NFKC turns decorative Unicode ("𝐆𝐀𝐋𝐀𝐗𝐘") into plain letters a voice can read. */
export function clean(s: string | null | undefined): string | undefined {
  const t = s?.normalize('NFKC').replace(/\s+/g, ' ').trim();
  return t || undefined;
}

const NOT_TEXT = 'script, style, noscript, template';

/** Text of an element without inline <script>/<style> contents (live pages embed JSON in e.g. #availability). */
export function text(el: Element | null): string | undefined {
  if (!el) return undefined;
  if (!el.querySelector(NOT_TEXT)) return clean(el.textContent);
  const copy = el.cloneNode(true) as Element;
  for (const junk of copy.querySelectorAll(NOT_TEXT)) junk.remove();
  return clean(copy.textContent);
}

/** First non-empty text across the selectors (and their matches), in order. */
export function firstText(root: Root, selectors: readonly string[]): string | undefined {
  for (const s of selectors)
    for (const el of root.querySelectorAll(s)) {
      const t = text(el);
      if (t) return t;
    }
  return undefined;
}

/** All matches of the first selector that matches anything. */
export function allOf(root: Root, selectors: readonly string[]): Element[] {
  for (const s of selectors) {
    const els = [...root.querySelectorAll(s)];
    if (els.length) return els;
  }
  return [];
}

/** First matching element's aria-label, else its text. */
export function labelOrText(root: Root, selectors: readonly string[]): string | undefined {
  const el = first(root, selectors);
  return clean(el?.getAttribute('aria-label')) ?? text(el);
}
