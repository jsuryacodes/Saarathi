import { productSummary } from '../adapters/amazon/summarize';
import { productUrl } from '../adapters/amazon/urls';
import { TIMEOUTS } from '../config';
import { pageError } from '../core/handoff';
import type { ProductPage } from '../core/messages';
import { getAgentTabId, openAndRead, sendToTab } from '../core/tabs';
import type { IntentHandler } from '../core/taskRunner';

export const getProductDetails: IntentHandler<'get_product_details'> = async ({ asin }, ctx) => {
  ctx.progress('opening_product', 'Opening the product page.');

  // Fast path: fetch the page from the agent tab without navigating it.
  const tabId = getAgentTabId();
  let page =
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

  // Fallback: open it in the agent tab (handing sign-in / CAPTCHA to the user if they appear).
  if (page?.kind !== 'product' && page?.kind !== 'not_found') {
    page = (
      await openAndRead(
        ctx,
        productUrl(asin),
        (id) => sendToTab<ProductPage>(id, { cmd: 'readProduct', asin, timeoutMs: TIMEOUTS.waitFor }),
        () => ctx.progress('opening_product', 'Thanks. Opening the product page again.'),
      )
    ).page;
  }
  if (!page.details) throw pageError(page.kind);

  ctx.progress('reading_details', 'Reading the details.');
  return {
    status: 'ok',
    intent: 'get_product_details',
    data: page.details,
    summary: productSummary(page.details),
  };
};
