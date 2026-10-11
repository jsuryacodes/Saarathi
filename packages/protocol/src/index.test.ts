import { describe, expect, it } from 'vitest';
import {
  ExtensionMessage,
  INTENT_NAMES,
  Intent,
  WebMessage,
  extensionMessage,
  webMessage,
  type SearchResult,
} from './index';

const search = { name: 'search_product', query: 'smartphone', maxPrice: 50000 } as const;

describe('intents', () => {
  it('accepts every documented intent', () => {
    expect(Intent.safeParse(search).success).toBe(true);
    expect(Intent.safeParse({ name: 'get_product_details', asin: 'B0CHX1W1XY' }).success).toBe(true);
    expect(Intent.safeParse({ name: 'add_to_cart', asin: 'B0CHX1W1XY', quantity: 2 }).success).toBe(true);
    expect(Intent.safeParse({ name: 'get_cart' }).success).toBe(true);
    expect(Intent.safeParse({ name: 'get_reviews', asin: 'B0CHX1W1XY' }).success).toBe(true);
    expect(Intent.safeParse({ name: 'get_similar', asin: 'B0CHX1W1XY', limit: 3 }).success).toBe(true);
    expect(INTENT_NAMES).toEqual([
      'search_product',
      'get_product_details',
      'add_to_cart',
      'get_cart',
      'get_reviews',
      'get_similar',
      'remove_from_cart',
    ]);
    expect(Intent.safeParse({ name: 'remove_from_cart', asin: 'B0CHX1W1XY' }).success).toBe(true);
    expect(Intent.safeParse({ name: 'remove_from_cart', asin: 'B0CHX1W1XY', quantity: 1 }).success).toBe(
      false,
    );
  });

  it.each(['buy_now', 'checkout', 'place_order', 'pay', ''])('rejects unknown intent %j', (name) => {
    expect(Intent.safeParse({ name, asin: 'B0CHX1W1XY' }).success).toBe(false);
  });

  it('rejects unknown keys (typos must not silently drop a budget)', () => {
    expect(Intent.safeParse({ ...search, max_price: 100 }).success).toBe(false);
  });

  it('rejects empty query, inverted price range, bad rating', () => {
    expect(Intent.safeParse({ ...search, query: '  ' }).success).toBe(false);
    expect(Intent.safeParse({ ...search, minPrice: 60000 }).success).toBe(false);
    expect(Intent.safeParse({ ...search, minRating: 6 }).success).toBe(false);
  });

  it('clamps limit and maxPages instead of rejecting', () => {
    const r = Intent.parse({ ...search, limit: 20, maxPages: 9 });
    expect(r).toMatchObject({ limit: 10, maxPages: 3 });
    expect(Intent.parse({ name: 'get_similar', asin: 'B0CHX1W1XY', limit: 50 })).toMatchObject({ limit: 10 });
  });

  it('get_reviews and get_similar need an ASIN and nothing else', () => {
    expect(Intent.safeParse({ name: 'get_reviews' }).success).toBe(false);
    expect(Intent.safeParse({ name: 'get_reviews', asin: 'B0CHX1W1XY', page: 2 }).success).toBe(false);
    expect(Intent.safeParse({ name: 'get_similar', asin: 'B0CHX1W1XY', maxPrice: 100 }).success).toBe(false);
  });

  it('normalizes ASINs and rejects malformed ones', () => {
    expect(Intent.parse({ name: 'get_product_details', asin: ' b0chx1w1xy ' })).toEqual({
      name: 'get_product_details',
      asin: 'B0CHX1W1XY',
    });
    expect(Intent.safeParse({ name: 'get_product_details', asin: 'B0CH' }).success).toBe(false);
  });

  it('never clamps cart quantity', () => {
    expect(Intent.safeParse({ name: 'add_to_cart', asin: 'B0CHX1W1XY', quantity: 6 }).success).toBe(false);
    expect(Intent.safeParse({ name: 'add_to_cart', asin: 'B0CHX1W1XY', quantity: 0 }).success).toBe(false);
  });
});

describe('website → extension messages', () => {
  it('round-trips messages built with webMessage()', () => {
    const msgs = [
      webMessage('saarathi.hello', { app: 'test-console', appVersion: '0.1.0' }),
      webMessage('saarathi.ping', {}),
      webMessage('task.start', { intent: search }, 't1'),
      webMessage('task.cancel', {}, 't1'),
      webMessage('task.user_response', { requestId: 'r1', confirmed: true }, 't1'),
    ];
    for (const m of msgs) expect(WebMessage.safeParse(m).success, m.type).toBe(true);
  });

  it('requires taskId on task.* messages', () => {
    expect(WebMessage.safeParse(webMessage('task.start', { intent: search })).success).toBe(false);
  });

  it('rejects wrong source, version and unknown types', () => {
    const ok = webMessage('saarathi.ping', {});
    expect(WebMessage.safeParse({ ...ok, source: 'saarathi-extension' }).success).toBe(false);
    expect(WebMessage.safeParse({ ...ok, v: 2 }).success).toBe(false);
    expect(WebMessage.safeParse({ ...ok, type: 'task.buy' }).success).toBe(false);
  });

  it('rejects task.start carrying an unknown intent', () => {
    const m = webMessage('task.start', { intent: { name: 'checkout' } as never }, 't1');
    expect(WebMessage.safeParse(m).success).toBe(false);
  });
});

describe('extension → website messages', () => {
  const searchResult: SearchResult = {
    query: 'smartphone',
    filters: { maxPrice: 50000 },
    totalSeen: 40,
    totalAfterFilter: 23,
    pagesRead: 2,
    items: [
      {
        asin: 'B0CHX1W1XY',
        rank: 1,
        title: 'Samsung Galaxy S23 FE 5G (Mint, 8GB, 128GB Storage)',
        spokenTitle: 'Samsung Galaxy S23 FE 5G, 8 GB, 128 GB',
        price: { amount: 47999, currency: 'INR', display: '₹47,999' },
        rating: 4.4,
        reviewCount: 12300,
        isSponsored: false,
        url: 'https://www.amazon.in/dp/B0CHX1W1XY',
        score: 0.82,
        reasons: ['under budget at ₹47,999'],
      },
    ],
  };

  it('accepts every documented message', () => {
    const msgs = [
      extensionMessage('saarathi.hello_ack', {
        extensionVersion: '0.1.0',
        protocolVersion: 1,
        capabilities: ['search_product'],
      }),
      extensionMessage('saarathi.pong', {}),
      extensionMessage('saarathi.status', { connected: true, busy: false, agentTabOpen: false }),
      extensionMessage('task.ack', { intent: Intent.parse(search) }, 't1'),
      extensionMessage('task.progress', { stage: 'searching', message: 'Searching Amazon now.' }, 't1'),
      extensionMessage(
        'task.needs_user',
        { requestId: 'r1', kind: 'confirm_action', prompt: 'Add it?', timeoutMs: 60000 },
        't1',
      ),
      extensionMessage(
        'task.result',
        { status: 'ok', intent: 'search_product', data: searchResult, summary: 'I found 23 phones.' },
        't1',
      ),
      extensionMessage(
        'task.error',
        { code: 'CANCELLED', reason: 'Stopped.', retryable: false, stage: 'searching' },
        't1',
      ),
    ];
    for (const m of msgs) expect(ExtensionMessage.safeParse(m).success, m.type).toBe(true);
  });

  it('checks result data against the intent it claims', () => {
    const m = extensionMessage(
      'task.result',
      { status: 'ok', intent: 'add_to_cart', data: searchResult as never, summary: '' },
      't1',
    );
    expect(ExtensionMessage.safeParse(m).success).toBe(false);
  });

  it('rejects unknown error codes and stages', () => {
    const e = extensionMessage('task.error', { code: 'CANCELLED', reason: '', retryable: false }, 't1');
    expect(ExtensionMessage.safeParse({ ...e, payload: { ...e.payload, code: 'OOPS' } }).success).toBe(false);
    const p = extensionMessage('task.progress', { stage: 'done', message: '' }, 't1');
    expect(ExtensionMessage.safeParse({ ...p, payload: { ...p.payload, stage: 'paying' } }).success).toBe(
      false,
    );
  });
});
