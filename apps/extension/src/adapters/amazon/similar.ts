import type { ProductDetails } from '@saarathi/protocol';
import type { RawItem } from './parseSearch';
import { collapseVariants, dropAccessories, filterItems, titleHead, variantKey } from './relevance';

/** Alternatives are searched within this share of the product's price, either way. */
export const PRICE_BAND = 0.25;

/**
 * Mutually exclusive kinds inside one Amazon category: "In-Ear Headphones" mixes true-wireless earbuds, wired
 * earphones and neckbands (seen live). An alternative must not switch kind when the product's own title says it.
 */
const KINDS: RegExp[][] = [
  [/\b(wireless|bluetooth|tws)\b/i, /\bwired\b/i],
  [/\b(earbuds|tws|true wireless|truly wireless)\b/i, /\bneck ?band\b/i, /\b(over|on)[- ]ear\b/i],
];

function kindOf(title: string, group: RegExp[]): number | undefined {
  const hits = group.flatMap((re, i) => (re.test(title) ? [i] : []));
  return hits.length === 1 ? hits[0] : undefined;
}

/** False when the candidate's title clearly says it is another kind (wired vs wireless, neckband vs earbuds). */
export function sameKind(base: string, candidate: string): boolean {
  return KINDS.every((group) => {
    const b = kindOf(base, group);
    const c = kindOf(candidate, group);
    return b === undefined || c === undefined || b === c;
  });
}

export interface SimilarSearch {
  query: string;
  minPrice?: number;
  maxPrice?: number;
}

/** The search for "the same kind of product at a similar price": the breadcrumb category, ±25% of the price. */
export function similarSearch(
  base: Pick<ProductDetails, 'title' | 'price'>,
  category?: string,
): SimilarSearch {
  const price = base.price?.amount;
  let query = category ?? titleHead(base.title);
  // Ask Amazon for the right kind up front: "In-Ear Headphones" alone returns mostly wired ones.
  if (category && /\b(wireless|bluetooth|tws)\b/i.test(base.title) && !/wireless/i.test(category))
    query = `wireless ${category}`;
  return {
    query,
    ...(price !== undefined && {
      minPrice: Math.floor(price * (1 - PRICE_BAND)),
      maxPrice: Math.ceil(price * (1 + PRICE_BAND)),
    }),
  };
}

/**
 * Search results → real alternatives: in the price band, no accessories, one per model, the same kind (no wired
 * earphones for wireless earbuds), and never the product itself or the same model in another colour or size.
 */
export function selectSimilar(
  raw: RawItem[],
  base: Pick<ProductDetails, 'asin' | 'title'>,
  s: SimilarSearch,
): RawItem[] {
  const baseKey = variantKey(base.title);
  const baseModel = titleHead(base.title).toLowerCase();
  const inBand = filterItems(raw, { minPrice: s.minPrice, maxPrice: s.maxPrice, includeSponsored: true });
  return collapseVariants(dropAccessories(inBand, s.query)).filter(
    (i) =>
      i.asin !== base.asin &&
      variantKey(i.title) !== baseKey &&
      titleHead(i.title).toLowerCase() !== baseModel &&
      sameKind(base.title, i.title),
  );
}
