import type { SearchProductIntent } from '@saarathi/protocol';
import type { RawItem } from './parseSearch';

type Filters = Pick<
  SearchProductIntent,
  'minPrice' | 'maxPrice' | 'minRating' | 'brand' | 'includeSponsored'
>;

/**
 * Hard filters, applied in code because Amazon's own filters are loose.
 * Drops items without a price (they can't be bought), de-dupes by ASIN.
 */
export function filterItems(items: RawItem[], f: Filters): RawItem[] {
  const seen = new Set<string>();
  const brand = f.brand?.toLowerCase();
  return items.filter((i) => {
    if (seen.has(i.asin)) return false;
    seen.add(i.asin);
    const p = i.price?.amount;
    if (p === undefined) return false;
    if (f.minPrice !== undefined && p < f.minPrice) return false;
    if (f.maxPrice !== undefined && p > f.maxPrice) return false;
    if (f.minRating !== undefined && (i.rating ?? 0) < f.minRating) return false;
    if (brand && !i.title.toLowerCase().includes(brand)) return false;
    if (f.includeSponsored === false && i.isSponsored) return false;
    return true;
  });
}

// ─── Accessories ──────────────────────────────────────────────────────────────
// ponytail: keyword heuristic tuned on real Amazon.in titles; a per-category list or a classifier if it misfires.

/** Queries for a device, where cases/chargers/etc. are noise. */
const DEVICE =
  /\b(?:phones?|smartphones?|mobiles?|iphone|galaxy|pixel|oneplus|redmi|realme|vivo|oppo|iqoo|poco|motorola|moto|nokia|laptops?|notebooks?|macbook|chromebook|tablets?|ipad|tabs?|tvs?|televisions?|watch(?:es)?|smartwatch(?:es)?|cameras?|dslr|monitors?|kindle|consoles?|playstation|xbox)\b/i;

/** Accessory words that rarely appear early in a device's own title. Checked in the first 12 words. */
const STRONG =
  /\b(?:cases?|covers?|tempered glass|screen (?:protector|guard)s?|protectors?|chargers?|cables?|adapt[eo]rs?|holders?|stands?|mounts?|skins?|pouch(?:es)?|sleeves?|power ?banks?|powerbanks?|earbuds|buds|airpods|earphones|headphones|headsets?|neckbands?|stylus|selfie sticks?|tripods?|cooling pads?|coolers?|otg|connectors?|converters?|dongles?|splitters?|extenders?|cleaning kits?|cleaners?|toys?|backpacks?|bags?|decals?|stickers?|replacements?)\b/i;

/** Words a device title may list as features ("Backlit Keyboard", "6000mAh Battery"). Checked in the head only. */
const WEAK =
  /\b(?:keyboards?|mouse|mice|docks?|docking|hubs?|batter(?:y|ies)|lens(?:es)?|straps?|bands?|remotes?|ring lights?)\b/i;

/** "with 18W charger", "without cable": a device listing what's in the box. */
const IN_THE_BOX =
  /\b(?:with|without|w\/o|no|incl\.?|including)\s+(?:\S+\s+){0,2}?(?:chargers?|cables?|adapt[eo]rs?|cases?|covers?|earphones|bags?)\b/gi;

/** "Drive for Laptops", "Case for iPhone 15": made for a device rather than being one. */
const FOR_DEVICE =
  /\bfor (?:\S+ ){0,3}?(?:laptops?|notebooks?|macbooks?|phones?|smartphones?|mobiles?|iphones?|ipads?|tablets?|tvs?|computers?|pcs?)\b/i;

const firstSegment = (title: string) => title.split('|')[0]!;

/** Model name before the first "(", ",", ":" (needs 2+ words) or " - " (needs 3+ words). */
export function titleHead(title: string): string {
  const segment = firstSegment(title).trim();
  for (const m of segment.matchAll(/\s*[(,:]|\s[-–—]\s/g)) {
    const head = segment.slice(0, m.index).trim();
    if (head.split(/\s+/).length >= (/[-–—]/.test(m[0]) ? 3 : 2)) return head;
  }
  return segment;
}

export function isAccessory(title: string): boolean {
  const lead = firstSegment(title).replace(IN_THE_BOX, ' ').split(/\s+/).slice(0, 12).join(' ');
  return STRONG.test(lead) || FOR_DEVICE.test(lead) || WEAK.test(titleHead(title));
}

/** True when the user asked for a device and not for an accessory ("phone" yes, "phone case" no). */
export const wantsDeviceOnly = (query: string) =>
  DEVICE.test(query) && !STRONG.test(query) && !WEAK.test(query);

export function dropAccessories(items: RawItem[], query: string): RawItem[] {
  return wantsDeviceOnly(query) ? items.filter((i) => !isAccessory(i.title)) : items;
}

// ─── Variants ─────────────────────────────────────────────────────────────────

const SPEC = /(\d+(?:\.\d+)?)\s?(gb|tb)\b/gi;

/** RAM/storage sizes in title order: "(Black, 6GB RAM, 128GB Storage)" -> ["6 GB", "128 GB"]. */
export function specs(title: string): string[] {
  return [...new Set([...title.matchAll(SPEC)].map((m) => `${Number(m[1])} ${m[2]!.toUpperCase()}`))];
}

/** Same model + same RAM/storage = same product in another colour. */
export function variantKey(title: string): string {
  const head = titleHead(title)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  return `${head}|${specs(title).slice(0, 2).sort().join(',')}`;
}

/** Keeps the first (best placed) of each set of colour variants. */
export function collapseVariants(items: RawItem[]): RawItem[] {
  const seen = new Set<string>();
  return items.filter((i) => {
    const key = variantKey(i.title);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
