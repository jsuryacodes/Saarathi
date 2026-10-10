import { cartSummary } from '../adapters/amazon/summarize';
import { CART_URL } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { pageError } from '../core/handoff';
import type { CartPage } from '../core/messages';
import { getAgentTabId, openAndRead, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';

/** Read-only: what's in the Amazon cart. Never changes it. */
export const getCart: IntentHandler<'get_cart'> = async (_intent, ctx) => {
  ctx.progress('opening_site', 'Opening your Amazon cart.');
  const tabId = getAgentTabId();
  let page =
    tabId === undefined
      ? undefined
      : await sendToTab<CartPage>(tabId, { cmd: 'fetchCart', timeoutMs: TIMEOUTS.pageFetch }).catch(
          () => undefined,
        );
  ctx.signal.throwIfAborted();
  if (!page?.cart)
    page = (
      await openAndRead(ctx, CART_URL, (id) =>
        sendToTab<CartPage>(id, { cmd: 'readCart', timeoutMs: TIMEOUTS.waitFor }),
      )
    ).page;
  if (!page.cart) throw pageError(page.kind);

  ctx.progress('reading_results', 'Reading your cart.');
  return {
    status: page.cart.items.length ? 'ok' : 'empty',
    intent: 'get_cart',
    data: page.cart,
    summary: cartSummary(page.cart),
  };
};
