import { productUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import type { ProductPage } from '../core/messages';
import { getAgentTabId, openAndRead, sendToTab } from '../core/tabs';
import type { TaskContext } from '../core/taskRunner';

/**
 * One product page, read the fastest safe way: fetched from the agent tab without navigating it, else opened in
 * the agent tab (which hands a sign-in or CAPTCHA page to the user). Shared by details, reviews and similar.
 */
export async function loadProduct(asin: string, ctx: TaskContext): Promise<ProductPage> {
  ctx.progress('opening_product', 'Opening the product page.');
  const tabId = getAgentTabId();
  const fetched =
    tabId === undefined
      ? undefined
      : (
          await sendToTab<ProductPage[]>(tabId, {
            cmd: 'fetchProducts',
            asins: [asin],
            timeoutMs: TIMEOUTS.pageFetch,
          }).catch(() => undefined)
        )?.[0];
  ctx.signal.throwIfAborted();
  if (fetched?.kind === 'product' || fetched?.kind === 'not_found') return fetched;

  return (
    await openAndRead(
      ctx,
      productUrl(asin),
      (id) => sendToTab<ProductPage>(id, { cmd: 'readProduct', asin, timeoutMs: TIMEOUTS.waitFor }),
      () => ctx.progress('opening_product', 'Thanks. Opening the product page again.'),
    )
  ).page;
}
