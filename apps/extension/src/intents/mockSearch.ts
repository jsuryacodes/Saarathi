import type { Item, Stage } from '@saarathi/protocol';
import type { IntentHandler } from '../core/taskRunner';

// PR #2 stand-in so the website can integrate before the real Amazon search lands (PR #3).
// Delete this file once intents/searchProduct.ts exists.

const delay = (ms: number, signal: AbortSignal) =>
  new Promise<void>((resolve, reject) => {
    const t = setTimeout(resolve, ms);
    signal.addEventListener('abort', () => (clearTimeout(t), reject(signal.reason)), { once: true });
  });

const PHONES: Omit<Item, 'rank' | 'score'>[] = [
  {
    asin: 'B0MOCK0001',
    title: '[Mock] Samsung Galaxy S23 FE 5G (Mint, 8GB, 128GB Storage)',
    spokenTitle: 'Samsung Galaxy S23 FE 5G, 8 GB, 128 GB',
    price: { amount: 47999, currency: 'INR', display: '₹47,999' },
    mrp: 79999,
    discountPercent: 40,
    rating: 4.4,
    reviewCount: 12300,
    isSponsored: false,
    isPrime: true,
    delivery: 'FREE delivery Tomorrow',
    url: 'https://www.amazon.in/dp/B0MOCK0001',
    reasons: ['rated 4.4 from 12,300 reviews', '40% off', 'Prime delivery tomorrow'],
  },
  {
    asin: 'B0MOCK0002',
    title: '[Mock] OnePlus Nord CE4 (Celadon Marble, 8GB RAM, 256GB Storage)',
    spokenTitle: 'OnePlus Nord CE4, 8 GB, 256 GB',
    price: { amount: 24999, currency: 'INR', display: '₹24,999' },
    rating: 4.3,
    reviewCount: 8800,
    isSponsored: false,
    isPrime: true,
    url: 'https://www.amazon.in/dp/B0MOCK0002',
    reasons: ['rated 4.3 from 8,800 reviews'],
  },
  {
    asin: 'B0MOCK0003',
    title: '[Mock] Redmi Note 13 5G (Arctic White, 6GB, 128GB)',
    spokenTitle: 'Redmi Note 13 5G, 6 GB, 128 GB',
    price: { amount: 16999, currency: 'INR', display: '₹16,999' },
    rating: 4.0,
    reviewCount: 25100,
    isSponsored: true,
    url: 'https://www.amazon.in/dp/B0MOCK0003',
    reasons: ['rated 4.0 from 25,100 reviews', 'sponsored'],
  },
];

const STEPS: [Stage, string][] = [
  ['opening_site', 'Opening Amazon.'],
  ['searching', 'Searching Amazon.'],
  ['reading_results', 'Reading the results.'],
  ['ranking', 'Picking the best options.'],
];

export const mockSearch: IntentHandler<'search_product'> = async (intent, ctx) => {
  for (const [i, [stage, message]] of STEPS.entries()) {
    ctx.progress(stage, message, Math.round((i / STEPS.length) * 100));
    await delay(700, ctx.signal);
  }
  const items = PHONES.filter((p) => intent.maxPrice === undefined || p.price!.amount <= intent.maxPrice).map(
    (p, i) => ({ ...p, rank: i + 1, score: 0.9 - i * 0.1 }),
  );
  const top = items[0];
  return {
    status: items.length ? 'ok' : 'empty',
    intent: 'search_product',
    data: {
      query: intent.query,
      filters: { maxPrice: intent.maxPrice },
      totalSeen: PHONES.length,
      totalAfterFilter: items.length,
      pagesRead: 1,
      items,
    },
    summary: top
      ? `This is test data. I found ${items.length} options. The top pick is the ${top.spokenTitle} at ${top.price!.display}.`
      : 'This is test data. Nothing matched that budget.',
  };
};
