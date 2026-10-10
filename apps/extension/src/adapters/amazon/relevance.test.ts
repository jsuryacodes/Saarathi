import { describe, expect, it } from 'vitest';
import type { RawItem } from './parseSearch';
import { toPrice } from './price';
import { filterItems } from './relevance';

const item = (asin: string, over: Partial<RawItem> = {}): RawItem => ({
  asin,
  title: `Samsung Phone ${asin}`,
  price: toPrice(10000),
  rating: 4.2,
  isSponsored: false,
  url: `https://www.amazon.in/dp/${asin}`,
  ...over,
});

const asins = (items: RawItem[]) => items.map((i) => i.asin);

describe('filterItems', () => {
  it('de-dupes by ASIN and drops items without a price', () => {
    expect(asins(filterItems([item('A'), item('A'), item('B', { price: null })], {}))).toEqual(['A']);
  });

  it('applies price range in code', () => {
    const items = [
      item('LOW', { price: toPrice(999) }),
      item('MID'),
      item('HIGH', { price: toPrice(60000) }),
    ];
    expect(asins(filterItems(items, { minPrice: 1000, maxPrice: 50000 }))).toEqual(['MID']);
  });

  it('applies minRating (unrated items fail), brand and sponsored', () => {
    const items = [
      item('RATED'),
      item('LOW', { rating: 3.9 }),
      item('NONE', { rating: undefined }),
      item('APPLE', { title: 'Apple iPhone 16' }),
      item('AD', { isSponsored: true }),
    ];
    expect(asins(filterItems(items, { minRating: 4 }))).toEqual(['RATED', 'APPLE', 'AD']);
    expect(asins(filterItems(items, { brand: 'apple' }))).toEqual(['APPLE']);
    expect(asins(filterItems(items, { includeSponsored: false }))).not.toContain('AD');
  });
});
