// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { loadFixture } from './fixtures';
import { parseSearch } from './parseSearch';

describe('parseSearch (real Amazon.in snapshots)', () => {
  const phones = parseSearch(loadFixture('search-smartphone-under-50k'));

  it('reads every result card', () => {
    expect(phones).toHaveLength(22);
    for (const i of phones) {
      expect(i.asin).toMatch(/^[A-Z0-9]{10}$/);
      expect(i.url).toBe(`https://www.amazon.in/dp/${i.asin}`);
      expect(i.title.length).toBeGreaterThan(10);
      expect(i.title).not.toMatch(/^Sponsored/);
    }
  });

  it('extracts every field of a sponsored card', () => {
    expect(phones[0]).toEqual({
      asin: 'B0H1X5XP25',
      title:
        'Samsung Galaxy A56 5G Mobile (Awesome Midnight Blue, 8GB, 128GB) | Segment Most Complete Triple Camera | 50MP | AI Editing | 4nm Processor | sAMOLED | 5000mAh | Gorilla Glass Victus+| Knox Security',
      price: { amount: 32999, currency: 'INR', display: '₹32,999' },
      mrp: 49999,
      discountPercent: 34,
      rating: 4.4,
      reviewCount: 784,
      isSponsored: true,
      delivery: 'FREE delivery Mon, 12 Oct',
      imageAlt: expect.stringMatching(/^Samsung Galaxy A56/),
      url: 'https://www.amazon.in/dp/B0H1X5XP25',
    });
  });

  it('tells sponsored from organic and respects the ₹50k URL filter', () => {
    expect(phones.filter((i) => i.isSponsored)).toHaveLength(6);
    expect(phones.every((i) => i.price && i.price.amount <= 50000)).toBe(true);
  });

  it('puts a separately shown brand back into the title', () => {
    const iphones = parseSearch(loadFixture('search-iphone-15'));
    expect(iphones[0]?.title).toMatch(/^Apple iPhone 16 128 GB/);
    expect(iphones.find((i) => i.price === null)?.title).toBe('iPhone 18 Pro (512 GB) - Burgundy');
  });

  it('returns nothing for pages without results', () => {
    expect(parseSearch(loadFixture('search-no-results'))).toEqual([]);
    expect(parseSearch(loadFixture('captcha'))).toEqual([]);
  });

  it('turns missing fields into undefined, never a crash', () => {
    document.body.innerHTML = `
      <div data-component-type="s-search-result" data-asin="B000000001"><h2><span>Bare item</span></h2></div>
      <div data-component-type="s-search-result" data-asin=""><h2>No ASIN: skipped</h2></div>
      <div data-component-type="s-search-result" data-asin="B000000002"></div>`;
    expect(parseSearch(document)).toEqual([
      {
        asin: 'B000000001',
        title: 'Bare item',
        price: null,
        rating: undefined,
        reviewCount: undefined,
        isSponsored: false,
        delivery: undefined,
        imageAlt: undefined,
        url: 'https://www.amazon.in/dp/B000000001',
      },
    ]);
  });
});
