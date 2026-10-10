// @vitest-environment happy-dom
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TaskError } from './events';
import { assertSafeUrl, blockedReason, guardClick, isBlockedUrl, setQuantity } from './safety';

const el = (html: string, selector = '#target') => {
  document.body.innerHTML = html;
  return document.querySelector(selector)!;
};

afterEach(() => {
  document.body.innerHTML = '';
});

describe('click blocklist', () => {
  it.each([
    ['Buy Now by name', '<input id="target" type="submit" name="submit.buy-now" aria-labelledby="x">'],
    ['inside a Buy Now form', '<form id="buyNowForm"><input id="target" type="submit"></form>'],
    ['Buy Now text', '<button id="target">Buy Now</button>'],
    ['turbo checkout', '<button id="target" name="turbo-checkout-pyo-button">Continue</button>'],
    ['place your order', '<input id="target" type="submit" name="placeYourOrder1" value="Place your order">'],
    ['proceed to buy', '<button id="target">Proceed to Buy (2 items)</button>'],
    ['proceed to checkout', '<a id="target" href="/gp/cart/view.html">Proceed to checkout</a>'],
    ['retail checkout', '<input id="target" name="proceedToRetailCheckout" type="submit">'],
    ['pay', '<button id="target">Pay ₹47,999</button>'],
    [
      'link into /gp/buy/',
      '<a href="/gp/buy/spc/handlers/display.html"><span id="target">Continue</span></a>',
    ],
    [
      'form posting to /checkout/',
      '<form action="/checkout/entry"><button id="target">Continue</button></form>',
    ],
    ['sign-in link', '<a id="target" href="/ap/signin?openid.return_to=x">Hello, sign in</a>'],
    ['new sign-in flow', '<a id="target" href="https://www.amazon.in/ax/claim?arb=1">Sign in</a>'],
  ])('blocks %s', (_name, html) => {
    const target = el(html);
    const click = vi.spyOn(target as HTMLElement, 'click');
    expect(blockedReason(target)).toBeDefined();
    expect(() => guardClick(target)).toThrow(TaskError);
    try {
      guardClick(target);
    } catch (e) {
      expect((e as TaskError).code).toBe('BLOCKED_ACTION');
    }
    expect(click).not.toHaveBeenCalled();
  });

  it.each([
    [
      'Add to Cart inside the buy box form',
      '<form id="addToCart" action="/cart/add-to-cart/ref=dp_start-bbf_1_glance"><input id="target" type="submit" name="submit.add-to-cart" value="Add to Cart"><input id="buy-now-button" name="submit.buy-now"></form>',
    ],
    [
      'protection plan "No thanks"',
      '<span id="attachSiNoCoverage"><input id="target" type="submit" aria-labelledby="x"> No thanks</span>',
    ],
    ['quantity dropdown', '<select id="target" name="quantity"><option>1</option></select>'],
    [
      'Amazon Pay offer text elsewhere on the page',
      '<p>Up to 5% back with Amazon Pay</p><button id="target">Add to Cart</button>',
    ],
  ])('allows %s', (_name, html) => {
    const target = el(html);
    const click = vi.spyOn(target as HTMLElement, 'click');
    guardClick(target);
    expect(click).toHaveBeenCalledOnce();
  });
});

describe('setQuantity', () => {
  it.each([
    ['a password field', '<input id="target" type="password" name="quantity">'],
    [
      'the hidden quantity input of the Buy Now form',
      '<form id="buyNow"><input id="target" type="hidden" name="quantity" value="1"></form>',
    ],
    ['a non-quantity dropdown', '<select id="target" name="address"><option>2</option></select>'],
  ])('refuses %s', (_name, html) => {
    expect(() => setQuantity(el(html), 2)).toThrow(/only ever change the quantity/);
  });

  it('sets a quantity dropdown and fires change', () => {
    const select = el(
      '<select id="target" name="quantity"><option>1</option><option>2</option></select>',
    ) as HTMLSelectElement;
    const changed = vi.fn();
    select.addEventListener('change', changed);
    setQuantity(select, 2);
    expect(select.value).toBe('2');
    expect(changed).toHaveBeenCalledOnce();
    expect(() => setQuantity(select, 5)).toThrow(/couldn't set the quantity to 5/);
  });
});

describe('URL guard', () => {
  it.each([
    'https://www.amazon.in/gp/buy/spc/handlers/display.html',
    'https://www.amazon.in/checkout/entry/cart',
    'https://www.amazon.in/ap/signin?openid.return_to=x',
    'https://www.amazon.in/ax/claim?arb=1',
    'https://www.amazon.in/gp/turbo-checkout/x',
  ])('blocks %s', (url) => {
    expect(isBlockedUrl(url)).toBe(true);
    expect(() => assertSafeUrl(url)).toThrow(/never place orders/);
  });

  it.each([
    'https://www.amazon.in/s?k=buy+now+pay+later',
    'https://www.amazon.in/s?k=checkout+counter',
    'https://www.amazon.in/dp/B0CHX1W1XY',
    'https://www.amazon.in/gp/cart/view.html',
  ])('allows %s', (url) => expect(isBlockedUrl(url)).toBe(false));
});

describe('no raw clicks', () => {
  it('only core/safety.ts may call .click(), .submit() or .requestSubmit()', () => {
    const src = join(import.meta.dirname, '..');
    const offenders = readdirSync(src, { recursive: true, encoding: 'utf8' })
      .filter((f) => /\.tsx?$/.test(f) && !f.endsWith('.test.ts') && f !== join('core', 'safety.ts'))
      .filter((f) => /\.(?:click|submit|requestSubmit)\s*\(/.test(readFileSync(join(src, f), 'utf8')));
    expect(offenders).toEqual([]);
  });
});
