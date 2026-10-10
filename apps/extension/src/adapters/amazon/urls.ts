import type { SearchProductIntent, Sort } from '@saarathi/protocol';

export const AMAZON_ORIGIN = 'https://www.amazon.in';
export const AMAZON_MATCHES = ['https://www.amazon.in/*', 'https://amazon.in/*'];

const SORT: Record<Sort, string | undefined> = {
  relevance: undefined, // Amazon's default (relevanceblender)
  price_low_high: 'price-asc-rank',
  price_high_low: 'price-desc-rank',
  rating: 'review-rank',
  popularity: 'exact-aware-popularity-rank',
};

type SearchParams = Pick<SearchProductIntent, 'query' | 'minPrice' | 'maxPrice' | 'sort'>;

/**
 * https://www.amazon.in/s?k=<query>&rh=p_36:<min>-<max>&s=<sort>&page=<n>
 * p_36 is in paise (₹ × 100); either bound may be empty. Amazon's filter is loose, so we filter again in code.
 */
export function searchUrl({ query, minPrice, maxPrice, sort }: SearchParams, page = 1): string {
  const url = new URL('/s', AMAZON_ORIGIN);
  url.searchParams.set('k', query);
  if (minPrice !== undefined || maxPrice !== undefined) {
    const paise = (rupees?: number) => (rupees === undefined ? '' : String(Math.round(rupees * 100)));
    url.searchParams.set('rh', `p_36:${paise(minPrice)}-${paise(maxPrice)}`);
  }
  const s = sort && SORT[sort];
  if (s) url.searchParams.set('s', s);
  if (page > 1) url.searchParams.set('page', String(page));
  return url.href;
}

export const productUrl = (asin: string) => `${AMAZON_ORIGIN}/dp/${asin}`;
export const CART_URL = `${AMAZON_ORIGIN}/gp/cart/view.html`;
