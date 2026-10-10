import { reviewsSummary } from '../adapters/amazon/summarize';
import { pageError } from '../core/handoff';
import type { IntentHandler } from '../core/taskRunner';
import { loadProduct } from './loadProduct';

/** What buyers say, from the product page only: review pages need sign-in, and we never sign in for the user. */
export const getReviews: IntentHandler<'get_reviews'> = async ({ asin }, ctx) => {
  const page = await loadProduct(asin, ctx);
  if (!page.reviews) throw pageError(page.kind);

  ctx.progress('reading_details', 'Reading what buyers say.');
  const r = page.reviews;
  const empty = !r.reviews.length && !r.histogram && !r.customersSay && !r.aspects.length;
  return { status: empty ? 'empty' : 'ok', intent: 'get_reviews', data: r, summary: reviewsSummary(r) };
};
