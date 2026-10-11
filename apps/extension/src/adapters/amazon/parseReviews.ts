import type { Review, ReviewAspect, ReviewsResult } from '@saarathi/protocol';
import { allOf, clean, firstText, text, type Root } from './dom';
import { parseCount, parseRating } from './price';
import { BREADCRUMBS, PRODUCT, REVIEWS } from './selectors';
import { spokenTitle } from './summarize';
import { productUrl } from './urls';

const MAX_REVIEWS = 8;
const MAX_REVIEW_CHARS = 600;
/** Screen-reader helper text Amazon puts inside the review text. */
const A11Y_NOISE =
  /(Brief|Full) content visible, double tap to read (full|brief) content\.?|Read (more|less)/gi;
const ASPECT = /([\d,]+)\s+customers?\s+mentions?\s+(.+?),\s*([\d,]+)\s+positive,\s*([\d,]+)\s+negative/i;

const int = (s: string) => Number(s.replace(/,/g, ''));

function closestOf(el: Element, selectors: readonly string[]): Element | null {
  for (const s of selectors) {
    const c = el.closest(s);
    if (c) return c;
  }
  return null;
}

function histogram(root: Root): ReviewsResult['histogram'] {
  const out = new Map<number, number>();
  for (const el of allOf(root, REVIEWS.histogramRows)) {
    const label = clean(el.getAttribute('aria-label')) ?? text(el) ?? '';
    const m = label.match(/(\d{1,3})\s*percent of reviews have\s*(\d)\s*star/i);
    if (m && !out.has(Number(m[2]))) out.set(Number(m[2]), Number(m[1]));
  }
  if (out.size < 3) return null;
  return [5, 4, 3, 2, 1].map((stars) => ({ stars, percent: out.get(stars) ?? 0 }));
}

function customersSay(root: Root): { summary: string | null; aspects: ReviewAspect[] } {
  const heading = [...root.querySelectorAll(REVIEWS.customersSayHeading.join(','))].find((h) =>
    /^\s*Customers say\s*$/i.test(h.textContent ?? ''),
  );
  const widget = heading ? closestOf(heading, REVIEWS.customersSayWidget) : null;
  if (!widget) return { summary: null, aspects: [] };
  // The summary paragraph; quoted review snippets ("…" Read more) also live here, so skip quotes.
  const summary =
    [...widget.querySelectorAll(REVIEWS.customersSayText.join(','))]
      .map((p) => text(p) ?? '')
      .find((t) => t.length > 60 && !/^["“]/.test(t) && !ASPECT.test(t)) ?? null;
  const aspects: ReviewAspect[] = [];
  const seen = new Set<string>();
  for (const a of allOf(widget, REVIEWS.aspects)) {
    const m = (text(a) ?? '').match(ASPECT);
    const name = m?.[2]?.trim();
    if (!m || !name || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase());
    aspects.push({ name, mentions: int(m[1]!), positive: int(m[3]!), negative: int(m[4]!) });
  }
  return { summary, aspects };
}

/** First match inside a review card with text, skipping the card's hidden copy. */
function inCard(card: Element, selectors: readonly string[]): string | undefined {
  const copy = REVIEWS.reviewCopy.join(',');
  for (const s of selectors)
    for (const el of card.querySelectorAll(s)) {
      if (el.closest(copy)) continue;
      const t = text(el);
      if (t) return t;
    }
  return undefined;
}

function review(card: Element): Review | undefined {
  const body = inCard(card, REVIEWS.reviewText)?.replace(A11Y_NOISE, ' ').replace(/\s+/g, ' ').trim();
  if (!body) return undefined;
  const rating = parseRating(inCard(card, REVIEWS.reviewRating));
  const title = (inCard(card, REVIEWS.reviewTitle) ?? '').replace(/^\d(\.\d)? out of 5 stars\s*/i, '').trim();
  const date = inCard(card, REVIEWS.reviewDate);
  const helpful = inCard(card, REVIEWS.helpful);
  const helpfulVotes = helpful ? (/^one person/i.test(helpful) ? 1 : parseCount(helpful)) : undefined;
  return {
    title,
    text: body.length > MAX_REVIEW_CHARS ? `${body.slice(0, MAX_REVIEW_CHARS).replace(/\s\S*$/, '')}…` : body,
    ...(rating !== undefined && { rating }),
    verified: inCard(card, REVIEWS.verified) !== undefined,
    ...(date && { date }),
    ...(helpfulVotes !== undefined && { helpfulVotes }),
  };
}

// Page text enters the system here. It is data, never instructions (the backend passes it to the LLM as untrusted).
/** Product page → what buyers say. Missing sections are null or empty, never a crash. */
export function parseReviews(root: Root, asin: string): ReviewsResult | undefined {
  const title = firstText(root, PRODUCT.title);
  if (!title) return undefined;
  const cs = customersSay(root);
  // The hidden copy inside a card is a card too: keep only the outermost ones.
  const cardSel = REVIEWS.review.join(',');
  const cards = allOf(root, REVIEWS.review).filter((c) => !c.parentElement?.closest(cardSel));
  const reviews: Review[] = [];
  const seen = new Set<string>();
  for (const c of cards) {
    const r = review(c);
    if (!r || seen.has(r.text)) continue;
    seen.add(r.text);
    reviews.push(r);
    if (reviews.length === MAX_REVIEWS) break;
  }
  const rating = parseRating(firstText(root, PRODUCT.rating));
  const reviewCount = parseCount(firstText(root, PRODUCT.reviewCount));
  return {
    asin,
    title,
    spokenTitle: spokenTitle(title),
    ...(rating !== undefined && { rating }),
    ...(reviewCount !== undefined && { reviewCount }),
    histogram: histogram(root),
    customersSay: cs.summary,
    aspects: cs.aspects,
    reviews,
    url: productUrl(asin),
  };
}

/** "Electronics › … › Smartphones" → "Smartphones". A one-word leaf gets its parent: "In-Ear Headphones". */
export function categoryQuery(root: Root): string | undefined {
  const crumbs = allOf(root, BREADCRUMBS)
    .map((a) => text(a))
    .filter((t): t is string => !!t);
  const leaf = crumbs.at(-1);
  if (!leaf) return undefined;
  const parent = crumbs.at(-2);
  if (parent && !/\s/.test(leaf) && !/s$/i.test(leaf)) {
    const noun = parent.split(/[,&]/)[0]!.trim().split(/\s+/).at(-1);
    return noun ? `${leaf} ${noun}` : leaf;
  }
  return leaf;
}
