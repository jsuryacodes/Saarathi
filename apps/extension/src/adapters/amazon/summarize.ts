import type { SearchProductIntent } from '@saarathi/protocol';
import { formatInr } from './price';

/** "smartphone under ₹50,000, rated 4 stars or more" — speakable description of a search. */
export function describeSearch(
  i: Pick<SearchProductIntent, 'query' | 'minPrice' | 'maxPrice' | 'minRating' | 'brand'>,
) {
  let s = i.brand ? `${i.brand} ${i.query}` : i.query;
  if (i.minPrice !== undefined && i.maxPrice !== undefined)
    s += ` between ${formatInr(i.minPrice)} and ${formatInr(i.maxPrice)}`;
  else if (i.maxPrice !== undefined) s += ` under ${formatInr(i.maxPrice)}`;
  else if (i.minPrice !== undefined) s += ` over ${formatInr(i.minPrice)}`;
  if (i.minRating !== undefined) s += `, rated ${i.minRating} stars or more`;
  return s;
}

/** ponytail: first " | " segment only. PR #4 replaces this with real shortening (≤ 12 words). */
export const spokenTitle = (title: string) => title.split(' | ')[0]!.trim();
