import { spokenTitle } from '../adapters/amazon/summarize';
import { CART_URL } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { TaskError } from '../core/events';
import { pageError } from '../core/handoff';
import { log } from '../core/logger';
import type { CartPage } from '../core/messages';
import { openAndRead, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';
import { waitFor } from '../core/wait';

/**
 * Strict flow, like add to cart: open the cart, find the product, ask the user, and only on an explicit
 * `confirmed: true` to this question click its Delete button. Then wait until the cart no longer lists it.
 */
export const removeFromCart: IntentHandler<'remove_from_cart'> = async ({ asin }, ctx) => {
  ctx.progress('opening_site', 'Opening your Amazon cart.');
  const read = (id: number) => sendToTab<CartPage>(id, { cmd: 'readCart', timeoutMs: TIMEOUTS.waitFor });
  const { tabId, page } = await openAndRead(ctx, CART_URL, read, () =>
    ctx.progress('opening_site', 'Thanks. Opening your cart again.'),
  );
  if (!page.cart) throw pageError(page.kind);

  const item = page.cart.items.find((i) => i.asin === asin);
  if (!item)
    return {
      status: 'empty',
      intent: 'remove_from_cart',
      data: {
        asin,
        title: 'that product',
        removed: false,
        ...(page.cart.cartCount !== undefined && { cartCount: page.cart.cartCount }),
      },
      summary: "That product isn't in your cart, so I didn't remove anything.",
    };
  const name = item.spokenTitle ?? spokenTitle(item.title);

  const answer = await ctx.askUser({
    kind: 'confirm_action',
    prompt: `Remove ${name} from your Amazon cart?`,
    details: { asin, title: item.title, action: 'remove' },
    timeoutMs: TIMEOUTS.confirm,
  });
  if (answer.confirmed !== true) throw new TaskError('USER_DECLINED', "Okay, I'll leave it in your cart.");

  ctx.progress('adding_to_cart', 'Removing it from your cart.');
  await sendToTab(tabId, { cmd: 'clickRemoveFromCart', asin }).catch((e: unknown) => {
    if (e instanceof TaskError) throw e;
    // The click reloaded the cart page before the reply got back. Verify below.
    log('info', 'remove reply lost to navigation', { taskId: ctx.taskId, error: String(e) });
  });

  // Done when Amazon's cart no longer has it. Checked on a freshly fetched cart page: the live page keeps the removed
  // row (showing "was removed") until it reloads, which once made a successful removal look like a failure.
  const gone = (p?: CartPage) => (p?.cart && !p.cart.items.some((i) => i.asin === asin) ? p.cart : undefined);
  const after = await waitFor(
    async () =>
      gone(
        await sendToTab<CartPage>(tabId, { cmd: 'fetchCart', timeoutMs: TIMEOUTS.pageFetch }).catch(
          () => undefined,
        ),
      ) ?? gone(await read(tabId).catch(() => undefined)),
    { timeoutMs: TIMEOUTS.cartVerify, signal: ctx.signal, timeoutMessage: '' },
  ).catch((e: unknown) => {
    if (e instanceof TaskError && e.code === 'TIMEOUT')
      throw new TaskError('CART_FAILED', "I couldn't confirm it was removed. Please check the cart.", true);
    throw e;
  });
  ctx.progress('verifying', 'Checked: it is out of your cart.');

  const count = after.cartCount;
  return {
    status: 'ok',
    intent: 'remove_from_cart',
    data: {
      asin,
      title: item.title,
      removed: true,
      ...(count !== undefined && { cartCount: count }),
      ...(after.subtotal && { subtotal: after.subtotal }),
    },
    summary:
      `Done. I removed the ${name} from your cart.` +
      (count === undefined ? '' : ` You now have ${count} ${count === 1 ? 'item' : 'items'} in your cart.`),
  };
};
