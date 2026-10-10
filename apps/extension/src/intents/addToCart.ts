import { DEFAULTS } from '@saarathi/protocol';
import { productUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { TaskError } from '../core/events';
import { pageError } from '../core/handoff';
import { log } from '../core/logger';
import type { CartState, ProductPage } from '../core/messages';
import { openAndRead, openInAgentTab, sendToTab } from '../core/tabs';
import type { IntentHandler, TaskContext } from '../core/taskRunner';
import { waitFor } from '../core/wait';

const cartState = (tabId: number) => sendToTab<CartState>(tabId, { cmd: 'cartState' }).catch(() => undefined);

/** Click Add to Cart for `units`, decline add-on offers, and wait until the cart shows it. */
async function addAndVerify(ctx: TaskContext, tabId: number, asin: string, units: number, before?: number) {
  await sendToTab(tabId, { cmd: 'clickAddToCart', asin, quantity: units }).catch((e: unknown) => {
    if (e instanceof TaskError) throw e;
    // The click navigated the tab (to Amazon's "Added to cart" page) before the reply got back. Verify below.
    log('info', 'add-to-cart reply lost to navigation', { taskId: ctx.taskId, error: String(e) });
  });
  return waitFor(
    async () => {
      await sendToTab(tabId, { cmd: 'dismissAddOns' }).catch(() => {});
      const s = await cartState(tabId);
      const counted = s?.count !== undefined && before !== undefined && s.count > before;
      return s && (s.added || counted) ? s : undefined;
    },
    { timeoutMs: TIMEOUTS.cartVerify, signal: ctx.signal, timeoutMessage: '' },
  ).catch((e: unknown) => {
    if (e instanceof TaskError && e.code === 'TIMEOUT')
      throw new TaskError(
        'CART_FAILED',
        "I couldn't confirm it was added to your cart. Please check the cart.",
        true,
      );
    throw e;
  });
}

/**
 * Strict flow: open the product, check it can be bought, ask the user, and only on an explicit
 * `confirmed: true` to this question click Add to Cart. Then decline add-on offers and verify.
 * Never goes near checkout (guardClick + URL guard).
 */
export const addToCart: IntentHandler<'add_to_cart'> = async (
  { asin, quantity = DEFAULTS.quantity },
  ctx,
) => {
  ctx.progress('opening_product', 'Opening the product page.');
  const url = productUrl(asin);
  const { tabId, page } = await openAndRead(
    ctx,
    url,
    (id) => sendToTab<ProductPage>(id, { cmd: 'readProduct', asin, timeoutMs: TIMEOUTS.waitFor }),
    () => ctx.progress('opening_product', 'Thanks. Opening the product page again.'),
  );
  const product = page.details;
  if (!product) throw pageError(page.kind);
  if (!product.inStock || !product.price)
    throw new TaskError(
      'PRODUCT_UNAVAILABLE',
      `The ${product.spokenTitle} isn't available to buy right now.`,
    );

  const answer = await ctx.askUser({
    kind: 'confirm_action',
    prompt: `Add ${product.spokenTitle}, ${product.price.display}, quantity ${quantity}, to your Amazon cart?`,
    details: { asin, title: product.title, price: product.price, quantity },
    timeoutMs: TIMEOUTS.confirm,
  });
  if (answer.confirmed !== true) throw new TaskError('USER_DECLINED', "Okay, I won't add it.");

  // ponytail: offers without a quantity dropdown get one unit per click (≤ 5 rounds, LIMITS.quantity).
  let state: CartState | undefined;
  for (let added = 0; added < quantity;) {
    if (added > 0) await openInAgentTab(url, ctx.signal); // back to the product for the next unit
    const before = await cartState(tabId);
    const remaining = quantity - added;
    const units = (before?.maxQuantity ?? 1) >= remaining ? remaining : 1;
    ctx.progress(
      'adding_to_cart',
      quantity === 1 ? 'Adding it to your cart.' : `Adding ${added + units} of ${quantity} to your cart.`,
    );
    state = await addAndVerify(ctx, tabId, asin, units, before?.count);
    added += units;
    ctx.progress('verifying', 'Checked: it is in your cart.');
  }

  const count = state?.count;
  return {
    status: 'ok',
    intent: 'add_to_cart',
    data: {
      asin,
      title: product.title,
      quantity,
      added: true,
      ...(count !== undefined && { cartCount: count }),
      ...(state?.subtotal && { subtotal: state.subtotal }),
    },
    summary:
      `Done. I added ${quantity === 1 ? 'the' : `${quantity} of the`} ${product.spokenTitle} to your cart.` +
      (count === undefined ? '' : ` You now have ${count} ${count === 1 ? 'item' : 'items'} in your cart.`),
  };
};
