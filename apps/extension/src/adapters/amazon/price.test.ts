import { describe, expect, it } from 'vitest';
import { formatInr, parseCount, parsePrice, parseRating } from './price';

describe('price', () => {
  it.each([
    ['₹49,999.00', 49999],
    ['₹47,999', 47999],
    ['Rs. 1,299', 1299],
    ['₹ 1,299.50', 1299.5],
    ['₹1,299 - ₹1,499', 1299],
    ['M.R.P: ₹79,999', 79999],
    ['₹1,09,999', 109999],
    ['', undefined],
    [undefined, undefined],
    ['Currently unavailable', undefined],
  ])('parsePrice(%j) = %j', (s, n) => expect(parsePrice(s)).toBe(n));

  it('formats rupees with Indian grouping', () => {
    expect(formatInr(47999)).toBe('₹47,999');
    expect(formatInr(150000)).toBe('₹1,50,000');
    expect(formatInr(1299.5)).toBe('₹1,299.50');
  });

  it.each([
    ['1,305 ratings', 1305],
    ['(1.3K)', 1300],
    ['12', 12],
    ['2.1L', 210000],
    ['', undefined],
  ])('parseCount(%j) = %j', (s, n) => expect(parseCount(s)).toBe(n));

  it('parses star ratings', () => {
    expect(parseRating('4.4 out of 5 stars')).toBe(4.4);
    expect(parseRating('4 out of 5 stars, rating details')).toBe(4);
    expect(parseRating('no rating')).toBeUndefined();
  });
});
