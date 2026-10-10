import type { ProductDetails } from '@saarathi/protocol';
import type { RawItem } from './parseSearch';
import { collapseVariants, dropAccessories, filterItems, titleHead, variantKey } from './relevance';

/** Alternatives are searched within this share of the product's price, either way. */
export const PRICE_BAND = 0.25;

export interface SimilarSearch {
  query: string;
  minPrice?: number;
  maxPrice?: number;
}

/** The search for "the same kind of product at a similar price": the breadcrumb category, ±25% of the price. */
export function similarSearch(
  base: Pick<ProductDetails, 'title' | 'price'>,
  category?: string,
): SimilarSearch {
  const price = base.price?.amount;
  return {
    query: category ?? titleHead(base.title),
    ...(price !== undefined && {
      minPrice: Math.floor(price * (1 - PRICE_BAND)),
      maxPrice: Math.ceil(price * (1 + PRICE_BAND)),
    }),
  };
}

/**
 * Search results → real alternatives: in the price band, no accessories, one per model, and never the product
 * itself or the same model in another colour or storage size.
 */
export function selectSimilar(
  raw: RawItem[],
  base: Pick<ProductDetails, 'asin' | 'title'>,
  s: SimilarSearch,
): RawItem[] {
  const baseKey = variantKey(base.title);
  const baseModel = titleHead(base.title).toLowerCase();
  const inBand = filterItems(raw, { minPrice: s.minPrice, maxPrice: s.maxPrice, includeSponsored: true });
  return collapseVariants(dropAccessories(inBand, s.query)).filter(
    (i) =>
      i.asin !== base.asin &&
      variantKey(i.title) !== baseKey &&
      titleHead(i.title).toLowerCase() !== baseModel,
  );
}
