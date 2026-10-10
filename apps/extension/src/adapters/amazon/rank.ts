import type { RawItem } from './parseSearch';

/** All ranking knobs in one place. */
export const RANKING = {
  /** Bayesian rating: a product needs ~m reviews before its own average outweighs the prior C. */
  bayes: { m: 50, C: 3.8 },
  weights: { rating: 0.5, popularity: 0.3, priceFit: 0.2 },
  sponsoredPenalty: 0.05,
} as const;

const clamp = (x: number, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, x));
const round3 = (x: number) => Math.round(x * 1000) / 1000;

/** B = v/(v+m)·R + m/(v+m)·C, mapped from 3..5 stars to 0..1. Missing rating: R = C, v = 0. */
export function ratingScore(rating?: number, reviews?: number): number {
  const { m, C } = RANKING.bayes;
  const v = rating === undefined ? 0 : (reviews ?? 0);
  const b = (v / (v + m)) * (rating ?? C) + (m / (v + m)) * C;
  return clamp((b - 3) / 2);
}

/** 10,000+ reviews = 1. */
export const popularity = (reviews = 0) => Math.min(1, Math.log10(reviews + 1) / 4);

/** 60–100% of the budget = 1, falling linearly to 0.5 at 30% and staying there. No budget = 0.5. */
export function priceFit(price: number | undefined, maxPrice: number | undefined): number {
  if (price === undefined || maxPrice === undefined || maxPrice <= 0) return 0.5;
  const r = price / maxPrice;
  if (r > 1) return 0;
  if (r >= 0.6) return 1;
  if (r <= 0.3) return 0.5;
  return 0.5 + ((r - 0.3) / 0.3) * 0.5;
}

export function score(item: RawItem, maxPrice?: number): number {
  const w = RANKING.weights;
  return round3(
    clamp(
      w.rating * ratingScore(item.rating, item.reviewCount) +
        w.popularity * popularity(item.reviewCount) +
        w.priceFit * priceFit(item.price?.amount, maxPrice) -
        (item.isSponsored ? RANKING.sponsoredPenalty : 0),
    ),
  );
}

/** "1 review", "12,300 reviews" */
export const reviewsText = (n: number) => `${n.toLocaleString('en-IN')} review${n === 1 ? '' : 's'}`;

/** Speakable facts behind the score: ["under budget at ₹47,999", "rated 4.4 from 12,300 reviews", "18% off"]. */
export function reasons(item: RawItem, maxPrice?: number): string[] {
  const out: string[] = [];
  if (item.price)
    out.push(
      maxPrice === undefined ? `priced at ${item.price.display}` : `under budget at ${item.price.display}`,
    );
  if (item.rating !== undefined)
    out.push(
      item.reviewCount
        ? `rated ${item.rating} from ${reviewsText(item.reviewCount)}`
        : `rated ${item.rating}`,
    );
  else out.push('no ratings yet');
  if (item.discountPercent && item.discountPercent >= 5) out.push(`${item.discountPercent}% off`);
  if (item.delivery) out.push(`${item.isPrime ? 'Prime, ' : ''}${item.delivery.replace(/^FREE/, 'free')}`);
  if (item.isSponsored) out.push('sponsored');
  return out;
}

export interface Ranked {
  item: RawItem;
  score: number;
  reasons: string[];
}

/** Best first. Ties keep Amazon's order (Array.sort is stable). */
export function rankItems(items: RawItem[], maxPrice?: number): Ranked[] {
  return items
    .map((item) => ({ item, score: score(item, maxPrice), reasons: reasons(item, maxPrice) }))
    .sort((a, b) => b.score - a.score);
}
