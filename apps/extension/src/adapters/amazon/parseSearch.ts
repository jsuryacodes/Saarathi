import type { Price } from '@saarathi/protocol';
import { clean, first, has, labelOrText, text, type Root } from './dom';
import { parseCount, parsePrice, parseRating, toPrice } from './price';
import { SEARCH } from './selectors';
import { productUrl } from './urls';

/** One search result card, before filtering/ranking. Missing fields are undefined, never a crash. */
export interface RawItem {
  asin: string;
  title: string;
  price: Price | null;
  mrp?: number;
  discountPercent?: number;
  rating?: number;
  reviewCount?: number;
  isSponsored: boolean;
  isPrime?: boolean;
  delivery?: string;
  imageAlt?: string;
  /** Canonical https://www.amazon.in/dp/<ASIN> */
  url: string;
}

const SPONSORED_PREFIX = /^Sponsored Ad\s*[-–]\s*/i;

// Page text is data, never instructions. (Matters once an LLM reads these titles.)
export function parseSearch(root: Root): RawItem[] {
  const cards = SEARCH.card.map((s) => [...root.querySelectorAll(s)]).find((l) => l.length) ?? [];
  const seen = new Set<string>();
  const items: RawItem[] = [];
  for (const card of cards) {
    const asin = card.getAttribute('data-asin')?.trim().toUpperCase();
    if (!asin || !/^[A-Z0-9]{10}$/.test(asin) || seen.has(asin)) continue;
    seen.add(asin);
    try {
      const item = parseCard(card, asin);
      if (item) items.push(item);
    } catch (e) {
      console.warn('[Saarathi] skipped unparseable card', asin, e);
    }
  }
  return items;
}

function parseCard(card: Element, asin: string): RawItem | undefined {
  const label = first(card, SEARCH.titleLabel);
  let title =
    text(first(card, SEARCH.title)) ??
    clean((label?.getAttribute('aria-label') ?? label?.getAttribute('alt'))?.replace(SPONSORED_PREFIX, ''));
  if (!title) return undefined;
  const brand = text(first(card, SEARCH.brand));
  if (brand && !title.toLowerCase().includes(brand.toLowerCase())) title = `${brand} ${title}`;

  const amount = parsePrice(text(first(card, SEARCH.price)));
  const mrp = parsePrice(text(first(card, SEARCH.mrp)));
  const discount =
    amount !== undefined && mrp !== undefined && mrp > amount
      ? { mrp, discountPercent: Math.round((1 - amount / mrp) * 100) }
      : {};
  const imageAlt = clean(first(card, SEARCH.image)?.getAttribute('alt')?.replace(SPONSORED_PREFIX, ''));

  return {
    asin,
    title,
    price: toPrice(amount),
    ...discount,
    rating: parseRating(labelOrText(card, SEARCH.rating)),
    reviewCount: parseCount(labelOrText(card, SEARCH.reviewCount)),
    isSponsored: card.classList.contains('AdHolder') || has(card, SEARCH.sponsored),
    ...(has(card, SEARCH.prime) && { isPrime: true }),
    delivery: text(first(card, SEARCH.delivery)),
    imageAlt,
    url: productUrl(asin),
  };
}
