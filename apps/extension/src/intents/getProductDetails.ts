import { productSummary } from '../adapters/amazon/summarize';
import { pageError } from '../core/handoff';
import type { IntentHandler } from '../core/taskRunner';
import { loadProduct } from './loadProduct';

export const getProductDetails: IntentHandler<'get_product_details'> = async ({ asin }, ctx) => {
  const page = await loadProduct(asin, ctx);
  if (!page.details) throw pageError(page.kind);

  ctx.progress('reading_details', 'Reading the details.');
  return {
    status: 'ok',
    intent: 'get_product_details',
    data: page.details,
    summary: productSummary(page.details),
  };
};
