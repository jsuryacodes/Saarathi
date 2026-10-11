// @vitest-environment happy-dom
import { CartContents } from '@saarathi/protocol';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskError } from '../../core/events';
import {
  addedConfirmationShown,
  cartCount,
  cartSubtotal,
  clickAddToCart,
  clickRemoveFromCart,
  dismissAddOns,
  maxQuantity,
  parseCart,
  removedInPlace,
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

describe('clickRemoveFromCart', () => {
  // The real cart page: one Samsung Galaxy M07 row with Delete, Save for later and "Proceed to Buy" in the same form.
  const realCart = () => {
    document.body.innerHTML = loadFixture('cart').body.innerHTML;
    const clicks: string[] = [];
    for (const b of document.querySelectorAll('input'))
      vi.spyOn(b, 'click').mockImplementation(() => void clicks.push(b.getAttribute('name') ?? b.id));
    return clicks;
  };

  it("clicks only that product's Delete on the real cart page", () => {
    const clicks = realCart();
    clickRemoveFromCart(document, 'B0FN7QTRPY');
    expect(clicks).toHaveLength(1);
    expect(clicks[0]).toMatch(/^submit\.delete/);
  });

  it('refuses a product that is not in the cart, clicking nothing', () => {
    const clicks = realCart();
    expect(() => clickRemoveFromCart(document, 'B0OTHER000')).toThrow(TaskError);
    expect(clicks).toEqual([]);
  });

  it('never clicks a checkout control, even one dressed up as Delete', () => {
    document.body.innerHTML = `
      <form action="/gp/buy/spc/handlers/display.html">
        <div class="sc-list-item" data-asin="B0FN7QTRPY" data-itemtype="active">
          <input name="submit.delete.x" value="Delete" type="submit">
        </div>
      </form>`;
    const click = vi.spyOn(document.querySelector('input')!, 'click');
    expect(() => clickRemoveFromCart(document, 'B0FN7QTRPY')).toThrow(/checkout/);
    expect(click).not.toHaveBeenCalled();
  });
});

describe('removedInPlace (live: Amazon keeps a deleted row and shows "was removed" in it)', () => {
  const row = (msgShown: boolean) => {
    document.body.innerHTML = `
      <div class="a-row sc-list-item" data-asin="B0FN7QTRPY" data-itemtype="active" data-producttitle="Caruso Italy Handkerchief, Pack of 6">
        <div class="sc-list-item-removed-msg">Caruso Italy Handkerchief was removed from Shopping Cart.</div>
        <div class="sc-list-item-content">…</div>
      </div>`;
    const el = document.querySelector('.sc-list-item')!;
    vi.spyOn(el.querySelector('.sc-list-item-removed-msg')!, 'checkVisibility').mockReturnValue(msgShown);
    vi.spyOn(el.querySelector('.sc-list-item-content')!, 'checkVisibility').mockReturnValue(!msgShown);
    return el;
  };

  it('a row showing its "was removed" message is not in the cart any more', () => {
    expect(removedInPlace(row(true))).toBe(true);
    expect(parseCart(document).items).toEqual([]);
  });

  it('a normal row is', () => {
    expect(removedInPlace(row(false))).toBe(false);
    expect(parseCart(document).items).toMatchObject([
      {
        asin: 'B0FN7QTRPY',
        title: 'Caruso Italy Handkerchief, Pack of 6',
        spokenTitle: 'Caruso Italy Handkerchief',
      },
    ]);
  });
});
