import { describe, expect, it } from 'vitest';
import type { RawItem } from './parseSearch';
import { toPrice } from './price';
import { popularity, priceFit, rankItems, ratingScore, reasons, score } from './rank';

const item = (asin: string, over: Partial<RawItem> = {}): RawItem => ({
  asin,
  title: asin,
  price: toPrice(40000),
  isSponsored: false,
  url: `https://www.amazon.in/dp/${asin}`,
  ...over,
});

describe('ranking formulas', () => {
  it('Bayesian rating: few reviews pull towards C = 3.8', () => {
    expect(ratingScore(undefined)).toBeCloseTo(0.4); // (3.8 - 3) / 2
    expect(ratingScore(5, 0)).toBeCloseTo(0.4);
    expect(ratingScore(5, 50)).toBeCloseTo(0.7); // B = 4.4
    expect(ratingScore(4.4, 12300)).toBeCloseTo(0.699, 3);
    expect(ratingScore(2, 1000)).toBe(0);
  });

  it('popularity saturates at 10,000 reviews', () => {
    expect(popularity(0)).toBe(0);
    expect(popularity(99)).toBeCloseTo(0.5);
    expect(popularity(9999)).toBeCloseTo(1);
    expect(popularity(500000)).toBe(1);
  });

  it.each([
    [50000, 50000, 1],
    [30000, 50000, 1],
    [22500, 50000, 0.75],
    [15000, 50000, 0.5],
    [1000, 50000, 0.5],
    [60000, 50000, 0],
    [40000, undefined, 0.5],
  ])('priceFit(%d, %s) = %d', (p, max, fit) => expect(priceFit(p, max)).toBeCloseTo(fit));

  it('weights 0.5 / 0.3 / 0.2 and penalises sponsored by 0.05', () => {
    const organic = item('A', { rating: 4.4, reviewCount: 12300, price: toPrice(47999) });
    // 0.5 * 0.699 + 0.3 * 1 + 0.2 * 1
    expect(score(organic, 50000)).toBeCloseTo(0.849, 3);
    expect(score({ ...organic, isSponsored: true }, 50000)).toBeCloseTo(0.799, 3);
    expect(score(item('B', { isSponsored: true }), 50000)).toBeGreaterThanOrEqual(0);
  });
});

describe('rankItems', () => {
  it('prefers well-reviewed, in-budget, organic items; ties keep Amazon order', () => {
    const ranked = rankItems(
      [
        item('NEW', { rating: 5, reviewCount: 3 }),
        item('ADS', { rating: 4.5, reviewCount: 9000, isSponsored: true }),
        item('BEST', { rating: 4.5, reviewCount: 9000 }),
        item('TIE1'),
        item('TIE2'),
      ],
      50000,
    );
    expect(ranked.map((r) => r.item.asin)).toEqual(['BEST', 'ADS', 'NEW', 'TIE1', 'TIE2']);
  });

  it('explains itself in speakable reasons', () => {
    const r = reasons(
      item('A', {
        price: toPrice(47999),
        rating: 4.4,
        reviewCount: 12300,
        discountPercent: 18,
        delivery: 'FREE delivery Tomorrow, 12 Oct',
        isPrime: true,
        isSponsored: true,
      }),
      50000,
    );
    expect(r).toEqual([
      'under budget at ₹47,999',
      'rated 4.4 from 12,300 reviews',
      '18% off',
      'Prime, free delivery Tomorrow, 12 Oct',
      'sponsored',
    ]);
    expect(reasons(item('B'))).toEqual(['priced at ₹40,000', 'no ratings yet']);
  });
});
