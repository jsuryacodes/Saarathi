import type {
  CartContents,
  Item,
  ProductDetails,
  ReviewsResult,
  SearchProductIntent,
} from '@saarathi/protocol';
import { formatInr } from './price';
import { reviewsText } from './rank';
import { specs, titleHead } from './relevance';

/** "smartphone under ₹50,000, rated 4 stars or more" — speakable description of a search. */
export function describeSearch(
  i: Pick<SearchProductIntent, 'query' | 'minPrice' | 'maxPrice' | 'minRating' | 'brand'>,
): string {
  let s = i.brand ? `${i.brand} ${i.query}` : i.query;
  if (i.minPrice !== undefined && i.maxPrice !== undefined)
    s += ` between ${formatInr(i.minPrice)} and ${formatInr(i.maxPrice)}`;
  else if (i.maxPrice !== undefined) s += ` under ${formatInr(i.maxPrice)}`;
  else if (i.minPrice !== undefined) s += ` over ${formatInr(i.minPrice)}`;
  if (i.minRating !== undefined) s += `, rated ${i.minRating} stars or more`;
  return s;
}

const MAX_WORDS = 12;

/**
 * Short, voice-friendly title: model name + RAM/storage, at most 12 words.
 * "Samsung Galaxy S23 FE 5G (Mint, 8GB, 128GB Storage) | ..." -> "Samsung Galaxy S23 FE 5G, 8 GB, 128 GB"
 */
export function spokenTitle(title: string): string {
  const head = titleHead(title).split(/\s+/).slice(0, MAX_WORDS);
  const squashed = head.join('').toLowerCase();
  const extra = specs(title)
    .filter((s) => !squashed.includes(s.replace(' ', '').toLowerCase()))
    .slice(0, 2)
    .slice(0, Math.max(0, Math.floor((MAX_WORDS - head.length) / 2)));
  return [head.join(' '), ...extra].join(', ');
}

const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const word = (n: number) => WORDS[n] ?? String(n);

interface SummaryInput {
  what: string;
  items: Item[];
  /** Matches after filtering, before cutting to `limit`. */
  total: number;
  maxPrice?: number;
  /** Cheapest relevant item when everything was over budget. */
  cheapestOverBudget?: number;
}

/** At most three plain sentences; the website may re-voice them. */
export function searchSummary({ what, items, total, maxPrice, cheapestOverBudget }: SummaryInput): string {
  const top = items[0];
  if (!top) {
    if (maxPrice !== undefined && cheapestOverBudget !== undefined)
      return `Nothing under ${formatInr(maxPrice)} matched. The cheapest was ${formatInr(cheapestOverBudget)}. Should I raise the budget?`;
    return `Nothing matched ${what}. Want to try different words or filters?`;
  }
  const found = total === 1 ? `I found one match for ${what}.` : `I found ${total} matches for ${what}.`;
  const rating =
    top.rating === undefined
      ? ''
      : `, rated ${top.rating}${top.reviewCount ? ` from ${reviewsText(top.reviewCount)}` : ''}`;
  const pick = `The top pick is the ${top.spokenTitle} at ${top.price?.display ?? 'an unknown price'}${rating}.`;
  if (items.length === 1) return `${found} ${pick}`;
  return `${found} ${pick} Want me to read ${items.length === 2 ? 'both' : `all ${word(items.length)}`}?`;
}

/** "The Samsung Galaxy M07 Mobile, 4 GB, 64 GB costs ₹11,999 and is in stock. It's rated 4.2 from 2,645 reviews. …" */
export function productSummary(d: ProductDetails): string {
  const price = d.price ? `costs ${d.price.display}` : 'has no price listed';
  const first = d.inStock
    ? `The ${d.spokenTitle} ${price} and is in stock.`
    : `The ${d.spokenTitle} isn't available to buy right now.`;
  const rating =
    d.rating === undefined
      ? ''
      : ` It's rated ${d.rating}${d.reviewCount ? ` from ${reviewsText(d.reviewCount)}` : ''}.`;
  return `${first}${rating}${d.bullets.length ? ' Want me to read the key features?' : ''}`;
}

/** "Your cart has 2 items, coming to ₹23,998. It has the Samsung Galaxy M07 Mobile, 4 GB, 64 GB, quantity 2." */
export function cartSummary(cart: CartContents): string {
  const [first, ...rest] = cart.items;
  if (!first) return 'Your Amazon cart is empty.';
  const count = cart.cartCount ?? cart.items.reduce((n, i) => n + (i.quantity ?? 1), 0);
  const total = cart.subtotal ? `, coming to ${cart.subtotal}` : '';
  const qty = first.quantity && first.quantity > 1 ? `, quantity ${first.quantity}` : '';
  const more = rest.length ? `, and ${rest.length} more` : '';
  return `Your cart has ${count} ${count === 1 ? 'item' : 'items'}${total}. It has the ${spokenTitle(first.title)}${qty}${more}.`;
}

const pct = (n: number) => `${Math.round(n)} percent`;

/**
 * "The boAt Airdopes Plus 224 is rated 3.7 from 8,085 reviews, and 68 percent give it 4 or 5 stars. Buyers like the
 * quality and sound quality. Many complain about reliability and connectivity." The website may re-voice it.
 */
export function reviewsSummary(r: ReviewsResult): string {
  const parts: string[] = [];
  const high = r.histogram
    ? r.histogram.filter((h) => h.stars >= 4).reduce((n, h) => n + h.percent, 0)
    : undefined;
  if (r.rating !== undefined) {
    const count = r.reviewCount ? ` from ${reviewsText(r.reviewCount)}` : '';
    parts.push(
      `The ${r.spokenTitle} is rated ${r.rating}${count}${high === undefined ? '' : `, and ${pct(high)} give it 4 or 5 stars`}.`,
    );
  }
  const liked = r.aspects.filter((a) => a.mentions && a.positive / a.mentions >= 0.7).slice(0, 2);
  const disliked = r.aspects.filter((a) => a.mentions && a.negative / a.mentions >= 0.5).slice(0, 2);
  const and = (xs: { name: string }[]) => xs.map((x) => x.name).join(' and ');
  if (liked.length) parts.push(`Buyers like the ${and(liked)}.`);
  if (disliked.length) parts.push(`Many complain about ${and(disliked)}.`);
  if (!parts.length)
    return r.reviews.length ? `I found ${r.reviews.length} reviews.` : 'This product has no reviews yet.';
  return parts.join(' ');
}

/** "Here are 8 alternatives to the Motorola G57 Power 5G. The top one is the Redmi 15C 5G at ₹12,999, rated 4.1." */
export function similarSummary(baseTitle: string, items: Item[]): string {
  const top = items[0];
  if (!top) return `I couldn't find good alternatives to the ${baseTitle} at a similar price.`;
  const rating = top.rating === undefined ? '' : `, rated ${top.rating}`;
  const n = items.length === 1 ? 'one alternative' : `${items.length} alternatives`;
  return `Here are ${n} to the ${baseTitle}. The top one is the ${top.spokenTitle} at ${top.price?.display ?? 'an unknown price'}${rating}.`;
}
