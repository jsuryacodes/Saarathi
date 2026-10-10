// @vitest-environment happy-dom
import { ProductDetails } from '@saarathi/protocol';
import { describe, expect, it } from 'vitest';
import { detectPage } from './detect';
import { loadFixture } from './fixtures';
import { parseProduct } from './parseProduct';

const DP = 'https://www.amazon.in/dp/B0FN7QTRPY';

describe('parseProduct (real Amazon.in product pages)', () => {
  it('reads an in-stock product', () => {
    const doc = loadFixture('product-in-stock');
    expect(detectPage(doc, DP)).toBe('product');
    const d = parseProduct(doc, 'B0FN7QTRPY')!;
    expect(ProductDetails.parse(d)).toEqual(d);
    expect(d).toMatchObject({
      asin: 'B0FN7QTRPY',
      spokenTitle: 'Samsung Galaxy M07 Mobile, 4 GB, 64 GB',
      price: { amount: 11999, currency: 'INR', display: '₹11,999' },
      mrp: 16999,
      rating: 4.2,
      reviewCount: 2645,
      availability: 'In stock',
      inStock: true,
      seller: 'Dawntech Etel!',
      url: DP,
    });
    expect(d.title).toMatch(/^Samsung Galaxy M07 Mobile \(Black, 4GB RAM, 64GB Storage\)/);
    expect(d.bullets).toHaveLength(5);
    expect(d.bullets[0]).toMatch(/^Powerful Performance/);
    expect(Object.keys(d.specs).length).toBe(15);
    expect(d.specs).toMatchObject({
      Brand: 'Samsung',
      'Operating System': 'Android 15.0',
      'RAM Memory Installed Size': '4 GB',
    });
    expect(d.specs).not.toHaveProperty('Replacement Reason');
  });

  it('reads a product with no offer as not in stock, in plain letters', () => {
    const d = parseProduct(loadFixture('product-unavailable'), 'B0DSKL9MQ8')!;
    expect(d).toMatchObject({
      price: null,
      inStock: false,
      availability: 'Currently unavailable',
      rating: 4.5,
    });
    expect(d.seller).toBeUndefined();
    expect(d.bullets[0]).toMatch(/^GALAXY AI AND NOW BRIEF/); // was "𝐆𝐀𝐋𝐀𝐗𝐘 𝐀𝐈 …"
  });

  it('detects a missing product', () => {
    const doc = loadFixture('product-not-found');
    expect(detectPage(doc, 'https://www.amazon.in/dp/B000000000')).toBe('not_found');
    expect(parseProduct(doc, 'B000000000')).toBeUndefined();
  });

  it('handles a minimal page without crashing', () => {
    document.body.innerHTML = `
      <span id="productTitle"> Tiny Thing </span>
      <div id="availability"><span>Only 2 left in stock.</span><script type="a-state">{"isRobot":false}</script></div>
      <span class="a-price"><span class="a-offscreen"></span></span>
      <div id="detailBullets_feature_div"><ul><li>Item Weight : 50 g</li><li>ASIN : B000000001</li></ul></div>`;
    expect(parseProduct(document, 'B000000001')).toEqual({
      asin: 'B000000001',
      title: 'Tiny Thing',
      spokenTitle: 'Tiny Thing',
      price: null,
      rating: undefined,
      reviewCount: undefined,
      availability: 'Only 2 left in stock.',
      inStock: false,
      seller: undefined,
      bullets: [],
      specs: { 'Item Weight': '50 g' },
      url: 'https://www.amazon.in/dp/B000000001',
    });
  });
});
