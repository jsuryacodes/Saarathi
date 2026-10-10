import type { SearchProductIntent } from '@saarathi/protocol';
import type { RawItem } from './parseSearch';

type Filters = Pick<
  SearchProductIntent,
  'minPrice' | 'maxPrice' | 'minRating' | 'brand' | 'includeSponsored'
>;

/**
 * Hard filters, applied in code because Amazon's own filters are loose.
 * Drops items without a price (they can't be bought), de-dupes by ASIN.
 */
export function filterItems(items: RawItem[], f: Filters): RawItem[] {
  const seen = new Set<string>();
  const brand = f.brand?.toLowerCase();
  return items.filter((i) => {
    if (seen.has(i.asin)) return false;
    seen.add(i.asin);
    const p = i.price?.amount;
    if (p === undefined) return false;
    if (f.minPrice !== undefined && p < f.minPrice) return false;
    if (f.maxPrice !== undefined && p > f.maxPrice) return false;
    if (f.minRating !== undefined && (i.rating ?? 0) < f.minRating) return false;
    if (brand && !i.title.toLowerCase().includes(brand)) return false;
    if (f.includeSponsored === false && i.isSponsored) return false;
    return true;
  });
}
