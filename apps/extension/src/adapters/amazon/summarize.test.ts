import type { Item } from '@saarathi/protocol';
import { describe, expect, it } from 'vitest';
import { toPrice } from './price';
import { cartSummary, describeSearch, productSummary, searchSummary, spokenTitle } from './summarize';

describe('spokenTitle', () => {
  it.each([
    ['Samsung Galaxy S23 FE 5G (Mint, 8GB, 128GB Storage)', 'Samsung Galaxy S23 FE 5G, 8 GB, 128 GB'],
    [
      'Samsung Galaxy M07 Mobile (Black, 4GB RAM, 64GB Storage) | MediaTek Helio G99 | AnTuTu 624K | IP54',
      'Samsung Galaxy M07 Mobile, 4 GB, 64 GB',
    ],
    [
      'OnePlus Nord CE6 Lite | 8GB+256GB | Hyper Black | Dimensity 7400 Apex',
      'OnePlus Nord CE6 Lite, 8 GB, 256 GB',
    ],
    ['Apple iPhone 16 128 GB: 5G Mobile Phone with Camera Control, A18 Chip', 'Apple iPhone 16 128 GB'],
    ['iPhone 18 Pro (512 GB) - Burgundy', 'iPhone 18 Pro, 512 GB'],
    ['boAt Rockerz 113, 40H Battery, Dual Pair, Fast Charge, ENx Tech', 'boAt Rockerz 113'],
    ['Motorola G06 (Tapestry, 4GB RAM, 64GB Storage)', 'Motorola G06, 4 GB, 64 GB'],
    [
      'Motorola Moto G67 Power 5G – Pantone Curacao Blue 12GB RAM + 256GB Storage | 7000mAh',
      'Motorola Moto G67 Power 5G, 12 GB, 256 GB',
    ],
    ['Amazon Brand - Solimo Microfibre Bedsheet, Double', 'Amazon Brand - Solimo Microfibre Bedsheet'],
  ])('%s', (title, spoken) => expect(spokenTitle(title)).toBe(spoken));

  it('never exceeds 12 words', () => {
    const long = 'One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen 8GB 128GB';
    expect(spokenTitle(long).split(/\s+/).length).toBeLessThanOrEqual(12);
  });
});

const phone = (over: Partial<Item> = {}): Item => ({
  asin: 'B0CHX1W1XY',
  rank: 1,
  title: 'Samsung Galaxy S23 FE',
  spokenTitle: 'Samsung Galaxy S23 FE',
  price: toPrice(47999),
  rating: 4.4,
  reviewCount: 12300,
  isSponsored: false,
  url: 'https://www.amazon.in/dp/B0CHX1W1XY',
  score: 0.8,
  reasons: [],
  ...over,
});

describe('summaries', () => {
  const what = describeSearch({ query: 'smartphone', maxPrice: 50000 });

  it('describes searches', () => {
    expect(what).toBe('smartphone under ₹50,000');
    expect(
      describeSearch({ query: 'earphones', minPrice: 1000, maxPrice: 2000, minRating: 4, brand: 'boAt' }),
    ).toBe('boAt earphones between ₹1,000 and ₹2,000, rated 4 stars or more');
  });

  it('leads with the count and the top pick', () => {
    expect(
      searchSummary({
        what,
        items: [phone(), phone(), phone(), phone(), phone()],
        total: 23,
        maxPrice: 50000,
      }),
    ).toBe(
      'I found 23 matches for smartphone under ₹50,000. The top pick is the Samsung Galaxy S23 FE at ₹47,999, rated 4.4 from 12,300 reviews. Want me to read all five?',
    );
    expect(searchSummary({ what, items: [phone({ reviewCount: 1 }), phone()], total: 2 })).toBe(
      'I found 2 matches for smartphone under ₹50,000. The top pick is the Samsung Galaxy S23 FE at ₹47,999, rated 4.4 from 1 review. Want me to read both?',
    );
    expect(searchSummary({ what, items: [phone({ rating: undefined })], total: 1 })).toBe(
      'I found one match for smartphone under ₹50,000. The top pick is the Samsung Galaxy S23 FE at ₹47,999.',
    );
  });

  it('suggests raising the budget when everything was too expensive', () => {
    expect(searchSummary({ what, items: [], total: 0, maxPrice: 5000, cheapestOverBudget: 6499 })).toBe(
      'Nothing under ₹5,000 matched. The cheapest was ₹6,499. Should I raise the budget?',
    );
    expect(searchSummary({ what, items: [], total: 0 })).toBe(
      'Nothing matched smartphone under ₹50,000. Want to try different words or filters?',
    );
  });
});

describe('productSummary', () => {
  const details = {
    asin: 'B0FN7QTRPY',
    title: 'Samsung Galaxy M07',
    spokenTitle: 'Samsung Galaxy M07 Mobile, 4 GB, 64 GB',
    price: toPrice(11999),
    rating: 4.2,
    reviewCount: 2645,
    inStock: true,
    bullets: ['Fast'],
    specs: {},
    url: 'https://www.amazon.in/dp/B0FN7QTRPY',
  };

  it('says price, stock, rating and offers the features', () => {
    expect(productSummary(details)).toBe(
      "The Samsung Galaxy M07 Mobile, 4 GB, 64 GB costs ₹11,999 and is in stock. It's rated 4.2 from 2,645 reviews. Want me to read the key features?",
    );
  });

  it('says when it cannot be bought', () => {
    expect(productSummary({ ...details, price: null, inStock: false, rating: undefined, bullets: [] })).toBe(
      "The Samsung Galaxy M07 Mobile, 4 GB, 64 GB isn't available to buy right now.",
    );
  });
});

describe('cartSummary', () => {
  it('reads the cart in a sentence or two', () => {
    expect(cartSummary({ items: [] })).toBe('Your Amazon cart is empty.');
    expect(
      cartSummary({
        cartCount: 3,
        subtotal: '₹35,997',
        items: [
          {
            title: 'Samsung Galaxy M07 Mobile (Black, 4GB RAM, 64GB Storage) | MediaTek',
            quantity: 2,
            price: toPrice(11999),
          },
          { title: 'boAt Rockerz 113', price: toPrice(699) },
        ],
      }),
    ).toBe(
      'Your cart has 3 items, coming to ₹35,997. It has the Samsung Galaxy M07 Mobile, 4 GB, 64 GB, quantity 2, and 1 more.',
    );
  });
});
