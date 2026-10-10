import { describe, expect, it } from 'vitest';
import { productUrl, searchUrl } from './urls';

const params = (u: string) => Object.fromEntries(new URL(u).searchParams);

describe('searchUrl', () => {
  it('builds a plain search', () => {
    expect(searchUrl({ query: 'wireless earphones' })).toBe('https://www.amazon.in/s?k=wireless+earphones');
  });

  it('converts rupees to paise for p_36, with open-ended bounds', () => {
    expect(params(searchUrl({ query: 'phone', maxPrice: 50000 })).rh).toBe('p_36:-5000000');
    expect(params(searchUrl({ query: 'phone', minPrice: 1000 })).rh).toBe('p_36:100000-');
    expect(params(searchUrl({ query: 'phone', minPrice: 10, maxPrice: 20.5 })).rh).toBe('p_36:1000-2050');
  });

  it('maps sort and page', () => {
    const p = params(searchUrl({ query: 'tv', sort: 'price_low_high' }, 2));
    expect(p).toMatchObject({ s: 'price-asc-rank', page: '2' });
    expect(params(searchUrl({ query: 'tv', sort: 'rating' })).s).toBe('review-rank');
    expect(params(searchUrl({ query: 'tv', sort: 'popularity' })).s).toBe('exact-aware-popularity-rank');
    expect(params(searchUrl({ query: 'tv', sort: 'relevance' })).s).toBeUndefined();
  });

  it('builds canonical product URLs', () => {
    expect(productUrl('B0CHX1W1XY')).toBe('https://www.amazon.in/dp/B0CHX1W1XY');
  });
});
