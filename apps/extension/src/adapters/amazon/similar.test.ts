// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { loadFixture } from './fixtures';
import { parseSearch } from './parseSearch';
import { titleHead } from './relevance';
import { reviewsSummary, similarSummary } from './summarize';
import { sameKind, selectSimilar, similarSearch } from './similar';
import type { RawItem } from './parseSearch';
import type { Item, ReviewsResult } from '@saarathi/protocol';

const price = (amount: number) => ({ amount, currency: 'INR' as const, display: `₹${amount}` });

describe('similarSearch', () => {
  it('searches the breadcrumb category within ±25% of the price', () => {
    expect(
      similarSearch({ title: 'Motorola G57 Power 5G (8GB, 128GB)', price: price(20000) }, 'Smartphones'),
    ).toEqual({ query: 'Smartphones', minPrice: 15000, maxPrice: 25000 });
  });

  it('falls back to the model name and no price band', () => {
    expect(similarSearch({ title: 'Prestige Svachh 5 L Pressure Cooker, Silver', price: null })).toEqual({
      query: 'Prestige Svachh 5 L Pressure Cooker',
    });
  });
});

describe('selectSimilar (real search results)', () => {
  const phones = parseSearch(loadFixture('search-smartphone-under-50k'));
  const base = phones.find((p) => /Galaxy A56/.test(p.title) && /128GB/.test(p.title))!;

  it('never returns the product itself or the same model in another colour or storage size', () => {
    const s = similarSearch({ title: base.title, price: base.price }, 'Smartphones');
    const picks = selectSimilar(phones, base, s);
    expect(picks.length).toBeGreaterThan(0);
    expect(picks.map((p) => p.asin)).not.toContain(base.asin);
    for (const p of picks) {
      expect(titleHead(p.title)).not.toBe(titleHead(base.title));
      expect(p.price!.amount).toBeGreaterThanOrEqual(s.minPrice!);
      expect(p.price!.amount).toBeLessThanOrEqual(s.maxPrice!);
    }
  });

  it('drops accessories when the category is a device', () => {
    const cover: RawItem = {
      ...base,
      asin: 'B0COVER001',
      title: 'Back Cover for Samsung Galaxy A56 5G, Black',
    };
    const other: RawItem = { ...base, asin: 'B0OTHER001', title: 'Redmi Note 15 5G (8GB, 256GB)' };
    expect(selectSimilar([cover, other], base, { query: 'Smartphones' }).map((p) => p.asin)).toEqual([
      'B0OTHER001',
    ]);
  });
});

describe('reviewsSummary', () => {
  const r: ReviewsResult = {
    asin: 'B0GXBCTQV4',
    title: 'boAt Airdopes Plus 224',
    spokenTitle: 'boAt Airdopes Plus 224',
    rating: 3.7,
    reviewCount: 8085,
    histogram: [
      { stars: 5, percent: 48 },
      { stars: 4, percent: 20 },
      { stars: 3, percent: 10 },
      { stars: 2, percent: 4 },
      { stars: 1, percent: 18 },
    ],
    customersSay: 'Customers find …',
    aspects: [
      { name: 'quality', mentions: 1122, positive: 828, negative: 294 },
      { name: 'sound quality', mentions: 692, positive: 517, negative: 175 },
      { name: 'reliability', mentions: 283, positive: 77, negative: 206 },
      { name: 'connectivity', mentions: 201, positive: 86, negative: 115 },
    ],
    reviews: [],
    url: 'https://www.amazon.in/dp/B0GXBCTQV4',
  };

  it('gives the rating, the share of 4-5 stars, and what buyers like and dislike', () => {
    expect(reviewsSummary(r)).toBe(
      'The boAt Airdopes Plus 224 is rated 3.7 from 8,085 reviews, and 68 percent give it 4 or 5 stars. ' +
        'Buyers like the quality and sound quality. Many complain about reliability and connectivity.',
    );
  });

  it('says when there is nothing to go on', () => {
    expect(
      reviewsSummary({
        ...r,
        rating: undefined,
        histogram: null,
        aspects: [],
        customersSay: null,
        reviews: [],
      }),
    ).toBe('This product has no reviews yet.');
  });
});

describe('similarSummary', () => {
  it('names the count and the top alternative', () => {
    const top = { spokenTitle: 'Redmi 15C 5G', price: price(12999), rating: 4.1 } as Item;
    expect(similarSummary('Motorola G57 Power 5G', [top, top])).toBe(
      'Here are 2 alternatives to the Motorola G57 Power 5G. The top one is the Redmi 15C 5G at ₹12999, rated 4.1.',
    );
    expect(similarSummary('Motorola G57', [])).toMatch(/couldn't find good alternatives/);
  });
});

describe('sameKind (live: "In-Ear Headphones" mixed earbuds, wired earphones and neckbands)', () => {
  const base = 'realme Buds T310 True Wireless in-Ear Earbuds with 46dB Hybrid ANC';
  it.each([
    ['OnePlus Nord Buds 3r TWS Earbuds up to 54 Hours Playback', true],
    ['GOBOULT Mustang Torq Wireless in Ear Earbuds with 60H Playtime', true],
    ['Apple EarPods (USB-C)', true], // says nothing either way: kept, the backend's LLM decides
    ['Sony IER-EX15C Wired in Ear Type C Headphones', false],
    ['OnePlus Bullets Wireless Z3 in Ear Neckband with 12.4Mm Drivers', false],
  ])('%s → %s', (candidate, same) => expect(sameKind(base, candidate)).toBe(same));

  it('asks Amazon for wireless ones when the product is wireless', () => {
    expect(similarSearch({ title: base, price: price(1899) }, 'In-Ear Headphones').query).toBe(
      'wireless In-Ear Headphones',
    );
    expect(similarSearch({ title: 'Motorola G57 Power 5G', price: price(1899) }, 'Smartphones').query).toBe(
      'Smartphones',
    );
  });
});
