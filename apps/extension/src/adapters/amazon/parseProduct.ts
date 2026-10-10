import type { ProductDetails } from '@saarathi/protocol';
import { allOf, clean, firstText, has, text, type Root } from './dom';
import { parseCount, parsePrice, parseRating, toPrice } from './price';
import { PRODUCT } from './selectors';
import { spokenTitle } from './summarize';
import { productUrl } from './urls';

const MAX_BULLETS = 6;
const MAX_SPECS = 15;
/** Long or noisy rows nobody wants read aloud. */
const SKIP_SPEC =
  /customer reviews|best sellers rank|asin|date first available|^manufacturer$|packer|importer/i;
const UNAVAILABLE = /currently unavailable|out of stock|unavailable/i;

function specs(root: Root): Record<string, string> {
  const out: Record<string, string> = {};
  const add = (k?: string, v?: string) => {
    const key = k?.replace(/[‎‏:]+/g, '').trim();
    if (!key || !v || key in out || SKIP_SPEC.test(key) || v.length > 200) return;
    if (Object.keys(out).length < MAX_SPECS) out[key] = v;
  };
  for (const sel of PRODUCT.specRows)
    for (const row of root.querySelectorAll(sel)) {
      const cells = [...row.querySelectorAll('th, td')];
      if (cells.length >= 2) add(text(cells[0]!), text(cells.at(-1)!));
    }
  for (const li of allOf(root, PRODUCT.detailBullets)) {
    const [k, ...v] = (text(li) ?? '').split(/\s*:\s*/);
    add(k, clean(v.join(': ')));
  }
  return out;
}

// Page text enters the system here. It is data, never instructions.
/** Product page (live or fetched) → ProductDetails. Missing fields are undefined, never a crash. */
export function parseProduct(root: Root, asin: string): ProductDetails | undefined {
  const title = firstText(root, PRODUCT.title);
  if (!title) return undefined;
  const amount = parsePrice(firstText(root, PRODUCT.price));
  const mrp = parsePrice(firstText(root, PRODUCT.mrp));
  const availability = firstText(root, PRODUCT.availability);
  const canBuy = has(root, PRODUCT.addToCart) && amount !== undefined;
  const bullets = allOf(root, PRODUCT.bullets)
    .map(text)
    .filter((b): b is string => !!b && !/make sure this fits/i.test(b))
    .slice(0, MAX_BULLETS);

  return {
    asin,
    title,
    spokenTitle: spokenTitle(title),
    price: toPrice(amount),
    ...(mrp !== undefined && amount !== undefined && mrp > amount && { mrp }),
    rating: parseRating(firstText(root, PRODUCT.rating)),
    reviewCount: parseCount(firstText(root, PRODUCT.reviewCount)),
    availability: availability ?? (canBuy ? undefined : 'Currently unavailable'),
    inStock: canBuy && !UNAVAILABLE.test(availability ?? ''),
    seller: firstText(root, PRODUCT.seller),
    bullets,
    specs: specs(root),
    url: productUrl(asin),
  };
}
