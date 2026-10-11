import type { CartContents } from '@saarathi/protocol';
import { TaskError } from '../../core/events';
import { guardClick, setQuantity } from '../../core/safety';
import { allOf, clean, first, firstText, text, type Root } from './dom';
import { formatInr, parseCount, parsePrice, toPrice } from './price';
import { CART } from './selectors';
import { spokenTitle } from './summarize';

/** Shown to the user: not hidden by Amazon's classes and, on a live page, actually rendered. */
export function isShown(el: Element): boolean {
  if (el.closest('.aok-hidden, .a-hidden, [hidden]')) return false;
  return typeof el.checkVisibility === 'function' ? el.checkVisibility() : true;
}

const shown = <E extends Element = Element>(root: Root, selectors: readonly string[]) =>
  selectors.flatMap((s) => [...root.querySelectorAll<E>(s)]).find(isShown);

/** Number in the header cart badge. */
export const cartCount = (root: Root) => parseCount(text(first(root, CART.count)));

/** A visible "Added to cart" confirmation. Hidden pre-loaded copies don't count. */
export function addedConfirmationShown(root: Root): boolean {
  const el = shown(root, CART.added);
  return !!el && /added to (?:your )?cart/i.test(text(el) ?? '');
}

/** "₹11,999" from the cart page, the "Added to cart" page or the side sheet. */
export function cartSubtotal(root: Root): string | undefined {
  const amount = parsePrice(firstText(root, CART.subtotal));
  return amount === undefined ? undefined : formatInr(amount);
}

/** Largest quantity the visible buy-box dropdown offers (undefined: no dropdown for this offer). */
export function maxQuantity(root: Root): number | undefined {
  const select = shown<HTMLSelectElement>(root, CART.quantity);
  const values = [...(select?.options ?? [])].map((o) => Number(o.value)).filter(Number.isFinite);
  return values.length ? Math.max(...values) : undefined;
}

/**
 * Click Add to Cart on the live product page, after the user said yes. Refuses if the page isn't the
 * product they confirmed. Sets the quantity first when > 1. Clicks only through guardClick.
 */
export function clickAddToCart(doc: Document, href: string, asin: string, quantity: number): void {
  const pageAsin = doc.querySelector<HTMLInputElement>('input#ASIN, input[name="ASIN"]')?.value;
  if (!new URL(href).pathname.includes(`/dp/${asin}`) && pageAsin !== asin)
    throw new TaskError('CART_FAILED', "The product page changed, so I didn't add anything.");
  const button = shown(doc, CART.button);
  if (!button)
    throw new TaskError('PRODUCT_UNAVAILABLE', "This product can't be added to the cart right now.");
  if (quantity > 1) {
    const select = shown(doc, CART.quantity);
    if (!select) throw new TaskError('CART_FAILED', `I couldn't set the quantity to ${quantity}.`);
    setQuantity(select, quantity);
  }
  guardClick(button);
}

/**
 * Click Delete on the cart row of `asin`, after the user said yes. Refuses if that product isn't in the cart, so a
 * changed page can never make it delete something else. Clicks only through guardClick.
 */
export function clickRemoveFromCart(doc: Document, asin: string): void {
  const row = allOf(doc, CART.row).find((r) => r.getAttribute('data-asin')?.trim().toUpperCase() === asin);
  if (!row)
    throw new TaskError(
      'CART_FAILED',
      "That product isn't in your cart any more, so I didn't remove anything.",
    );
  const button = shown(row, CART.rowDelete);
  if (!button) throw new TaskError('CART_FAILED', "I couldn't find the Delete button for that product.");
  guardClick(button);
}

/** Decline a protection plan / add-on offer if one is showing. */
export function dismissAddOns(root: Root): boolean {
  const button = shown(root, CART.noThanks);
  if (button) guardClick(button);
  return !!button;
}

/**
 * A row Amazon has just removed in place: its "was removed" message showing and its content hidden. Needs a rendered
 * page (computed visibility); a fetched page simply doesn't contain removed rows.
 */
export function removedInPlace(row: Element): boolean {
  const msg = first(row, CART.rowRemovedMsg);
  const content = first(row, CART.rowContent);
  const visible = (el: Element | null) =>
    !!el && typeof el.checkVisibility === 'function' && el.checkVisibility();
  return visible(msg) && !!content && !visible(content);
}

// Page text enters the system here. It is data, never instructions.
/** Cart page → CartContents. */
export function parseCart(root: Root): CartContents {
  const items = allOf(root, CART.row)
    .filter((row) => !removedInPlace(row))
    .map((row) => {
      const asin = row.getAttribute('data-asin')?.trim().toUpperCase();
      const quantity = parseCount(row.getAttribute('data-quantity'));
      const price = parsePrice(row.getAttribute('data-price')) ?? parsePrice(firstText(row, CART.rowPrice));
      const title =
        clean(row.getAttribute('data-producttitle')) ?? firstText(row, CART.rowTitle) ?? 'Unnamed item';
      return {
        ...(asin && /^[A-Z0-9]{10}$/.test(asin) && { asin }),
        title,
        spokenTitle: spokenTitle(title),
        ...(quantity && { quantity }),
        price: toPrice(price),
      };
    });
  const count = cartCount(root);
  const subtotal = cartSubtotal(root);
  return { ...(count !== undefined && { cartCount: count }), ...(subtotal && { subtotal }), items };
}
