import type { Item } from '@saarathi/extension-client';
import { describe, expect, it } from 'vitest';
import {
  GUIDED_SPEED,
  NO_MODES,
  applyModes,
  compareSummary,
  guideStep,
  largeControls,
  modesFrom,
  productSummary,
  ratingWords,
} from './modes';
import { DEFAULTS, parseSettings } from './settings';
import { STEADY_MS, steady } from './ui/Access';

const phone: Item = {
  asin: 'B0SAMPLE01',
  rank: 1,
  title: 'Redmi 13 5G',
  spokenTitle: 'Redmi 13 5G, 6 GB, 128 GB',
  price: { amount: 13999, currency: 'INR', display: '₹13,999' },
  mrp: 15999,
  rating: 4.2,
  reviewCount: 5400,
  isSponsored: false,
  url: 'https://www.amazon.in/dp/B0SAMPLE01',
  score: 0.9,
  reasons: ['under budget at ₹13,999', 'rated 4.2 from 5,400 reviews'],
};

describe('shopping modes', () => {
  it('easy control turns on hands-free and large controls; un-choosing it turns them off', () => {
    const on = applyModes(DEFAULTS, { ...NO_MODES, motor: true });
    expect(on.talkMode).toBe('handsfree');
    expect(largeControls(on)).toBe(true);
    const off = applyModes(on, { ...NO_MODES, voice: true });
    expect(off.talkMode).toBe('push');
    expect(largeControls(off)).toBe(false);
  });

  it('guided shopping makes text largest, speech slower, and answers simpler; un-choosing puts them back', () => {
    const g = applyModes({ ...DEFAULTS, speed: 1.2 }, { ...NO_MODES, guided: true });
    expect([g.ageing, g.textSize, g.speed]).toEqual([true, 1.5, GUIDED_SPEED]);
    expect(largeControls(g)).toBe(true);
    const back = applyModes(g, { ...NO_MODES, voice: true });
    expect([back.ageing, back.textSize, back.speed]).toEqual([false, 1, 1]);
  });

  it('remembers the choice, and a damaged one falls back to voice-first', () => {
    expect(parseSettings({ modes: { motor: true } }).modes).toEqual({
      voice: true,
      motor: true,
      guided: false,
    });
    expect(parseSettings({ modes: 'all' }).modes).toEqual(DEFAULTS.modes);
    expect(modesFrom(['guided', 'voice'])).toEqual({ voice: true, motor: false, guided: true });
  });
});

describe('plain-language summaries', () => {
  it('a product card says the price, the saving, what buyers think and why it is here', () => {
    expect(productSummary(phone)).toEqual([
      { label: 'Price', text: '₹13,999 (you save ₹2,000)' },
      { label: 'Buyers say', text: 'Good. Most buyers are happy. 4.2 out of 5.' },
      { label: 'Reviews', text: '5,400 people' },
      { label: 'Why it is here', text: 'Under budget at ₹13,999' },
    ]);
    expect(ratingWords(4.5)).toMatch(/^Very good/);
    expect(ratingWords(3.2)).toMatch(/^Mixed/);
  });

  it('a comparison becomes one card per product and a short verdict', () => {
    const s = compareSummary({
      caption: 'Redmi and Motorola',
      columns: ['', 'Redmi 13 5G', 'Motorola G57'],
      rows: [
        ['Price', '₹13,999', '₹14,999'],
        ['Rating', '4.2 from 5,400 reviews', '4.4 from 1,248 reviews'],
      ],
      summary_en: 'The Motorola has the bigger battery.',
    });
    expect(s.products.map((p) => p.name)).toEqual(['Redmi 13 5G', 'Motorola G57']);
    expect(s.products[1]!.lines[0]).toEqual({ label: 'Price', text: '₹14,999' });
    expect(s.verdict).toEqual([
      'Lower price: Redmi 13 5G, ₹1,000 less than the other.',
      'Better rated: Motorola G57, 4.4 out of 5.',
      'The Motorola has the bigger battery.',
    ]);
  });

  it('the guide moves on with what the user asked', () => {
    expect([undefined, 'search', 'product_details', 'confirm', 'get_cart'].map(guideStep)).toEqual([
      0, 1, 2, 3, 4,
    ]);
  });
});

describe('steady presses', () => {
  it('ignores a second press within a moment, as a shaky hand makes', () => {
    let n = 0;
    steady(() => n++, 10_000);
    steady(() => n++, 10_000 + STEADY_MS - 1);
    steady(() => n++, 10_000 + STEADY_MS + 1);
    expect(n).toBe(2);
  });
});
