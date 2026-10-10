import type { Price } from '@saarathi/protocol';

/**
 * "₹49,999.00" -> 49999, "Rs. 1,299" -> 1299. A range ("₹1,299 - ₹1,499") gives its low end.
 * Returns undefined when there is no number.
 */
export function parsePrice(text: string | null | undefined): number | undefined {
  const m = text?.match(/\d[\d,]*(?:\.\d+)?/);
  if (!m) return undefined;
  const n = Number(m[0].replace(/,/g, ''));
  return Number.isFinite(n) ? n : undefined;
}

/** 150000 -> "₹1,50,000" (Indian digit grouping), 1299.5 -> "₹1,299.50". */
export function formatInr(amount: number): string {
  const whole = Number.isInteger(amount);
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: 2 })}`;
}

export function toPrice(amount: number | undefined): Price | null {
  return amount === undefined ? null : { amount, currency: 'INR', display: formatInr(amount) };
}

/** "1,305 ratings" -> 1305, "(1.3K)" -> 1300, "2.1L" -> 210000. */
export function parseCount(text: string | null | undefined): number | undefined {
  const m = text?.match(/(\d[\d,]*(?:\.\d+)?)\s*([KkMmLl])?/);
  if (!m) return undefined;
  const scale = { k: 1e3, m: 1e6, l: 1e5 }[m[2]?.toLowerCase() as 'k' | 'm' | 'l'] ?? 1;
  return Math.round(Number(m[1]!.replace(/,/g, '')) * scale);
}

/** "4.4 out of 5 stars" -> 4.4 */
export function parseRating(text: string | null | undefined): number | undefined {
  const m = text?.match(/(\d(?:\.\d)?)\s*out of\s*5/i);
  return m ? Number(m[1]) : undefined;
}
