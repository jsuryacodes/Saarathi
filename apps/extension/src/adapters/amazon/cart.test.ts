// @vitest-environment happy-dom
import { CartContents } from '@saarathi/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskError } from '../../core/events';
import {
  addedConfirmationShown,
  cartCount,
  cartSubtotal,
  clickAddToCart,
  dismissAddOns,
  maxQuantity,
  parseCart,
} from './cart';
import { detectPage } from './detect';
import { loadFixture } from './fixtures';

const DP = 'https://www.amazon.in/dp/B0FN7QTRPY';
afterEach(() => {
  document.body.innerHTML = '';
});

describe('cart pages (real Amazon.in, guest session)', () => {
  it('reads the cart', () => {
    const doc = loadFixture('cart');
    expect(detectPage(doc, 'https://www.amazon.in/gp/cart/view.html')).toBe('cart');
    const cart = parseCart(doc);
    expect(CartContents.parse(cart)).toEqual(cart);
    expect(cart).toMatchObject({
      cartCount: 1,
      subtotal: '₹11,999',
      items: [{ asin: 'B0FN7QTRPY', quantity: 1, price: { amount: 11999, display: '₹11,999' } }],
    });
    expect(cart.items[0]?.title).toMatch(/^Samsung Galaxy M07 Mobile/);
  });

  it('reads an empty cart', () => {
    expect(parseCart(loadFixture('cart-empty'))).toEqual({ cartCount: 0, items: [] });
  });

  it('recognises the "Added to cart" page', () => {
    const doc = loadFixture('cart-added');
    expect(addedConfirmationShown(doc)).toBe(true);
    expect(cartCount(doc)).toBe(1);
    expect(cartSubtotal(doc)).toBe('₹11,999');
  });

  it('ignores the hidden, pre-loaded confirmation and protection-plan sheet on product pages', () => {
    for (const name of ['product-in-stock', 'product-live-buybox']) {
      const doc = loadFixture(name);
      expect(addedConfirmationShown(doc)).toBe(false);
      expect(dismissAddOns(doc)).toBe(false);
      expect(cartCount(doc)).toBe(0);
    }
  });
});

describe('clickAddToCart', () => {
  const page = (extra = '') => {
    document.body.innerHTML = `
      <form id="addToCart" action="/gp/product/handle-buy-box">
        <input type="hidden" id="ASIN" name="ASIN" value="B0FN7QTRPY">
        <span style="display:none"><input id="add-to-cart-button" class="hidden-dup" name="submit.add-to-cart" type="submit"></span>
        <input id="add-to-cart-button" class="real" name="submit.add-to-cart" type="submit" value="Add to Cart">
        <input id="buy-now-button" name="submit.buy-now" type="submit">
        ${extra}
      </form>
      <form action="/cart/add-to-cart/ref=pd_bxgy"><input name="submit.addToCart" class="bxgy" type="submit"></form>`;
    const clicks: string[] = [];
    for (const b of document.querySelectorAll('input'))
      vi.spyOn(b, 'click').mockImplementation(() => void clicks.push(b.className || b.id));
    return clicks;
  };

  it('clicks only the visible buy-box Add to Cart', () => {
    const clicks = page();
    clickAddToCart(document, DP, 'B0FN7QTRPY', 1);
    expect(clicks).toEqual(['real']);
  });

  it('refuses a different product page', () => {
    const clicks = page();
    expect(() => clickAddToCart(document, 'https://www.amazon.in/dp/B0OTHER0000', 'B000000001', 1)).toThrow(
      /product page changed/,
    );
    expect(clicks).toEqual([]);
  });

  it('sets the quantity through the dropdown, or refuses before clicking', () => {
    let clicks = page(
      '<select id="quantity" name="quantity"><option>1</option><option>2</option><option>3</option></select>',
    );
    expect(maxQuantity(document)).toBe(3);
    clickAddToCart(document, DP, 'B0FN7QTRPY', 2);
    expect(document.querySelector<HTMLSelectElement>('select#quantity')?.value).toBe('2');
    expect(clicks).toEqual(['real']);

    clicks = page(); // no dropdown for this offer
    expect(maxQuantity(document)).toBeUndefined();
    expect(() => clickAddToCart(document, DP, 'B0FN7QTRPY', 2)).toThrow(TaskError);
    expect(clicks).toEqual([]);
  });

  it('declines a visible protection plan, never clicking checkout', () => {
    document.body.innerHTML = `
      <div id="attach-desktop-sideSheet">
        <span id="attachSiNoCoverage"><input class="no-thanks" type="submit" aria-labelledby="attachSiNoCoverage-announce"><span id="attachSiNoCoverage-announce">No thanks</span></span>
        <form action="/checkout/entry/cart"><input class="checkout" type="submit" value="Proceed to checkout"></form>
      </div>`;
    const noThanks = vi.spyOn(document.querySelector<HTMLInputElement>('.no-thanks')!, 'click');
    const checkout = vi.spyOn(document.querySelector<HTMLInputElement>('.checkout')!, 'click');
    expect(dismissAddOns(document)).toBe(true);
    expect(noThanks).toHaveBeenCalledOnce();
    expect(checkout).not.toHaveBeenCalled();
  });
});
