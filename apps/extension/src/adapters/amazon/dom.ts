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

export function clean(s: string | null | undefined): string | undefined {
  const t = s?.replace(/\s+/g, ' ').trim();
  return t || undefined;
}

export const text = (el: Element | null) => clean(el?.textContent);

/** First matching element's aria-label, else its text. */
export function labelOrText(root: Root, selectors: readonly string[]): string | undefined {
  const el = first(root, selectors);
  return clean(el?.getAttribute('aria-label')) ?? text(el);
}
