import { describe, expect, it } from 'vitest';
import { isAllowedWebOrigin } from './config';

describe('isAllowedWebOrigin', () => {
  it.each([
    'http://localhost:5174',
    'http://localhost',
    'http://127.0.0.1:5173',
    'http://localhost:5174/app?x=1',
  ])('allows %s', (o) => expect(isAllowedWebOrigin(o)).toBe(true));
  it.each([
    'https://localhost:5174',
    'http://localhost.evil.com',
    'http://evil.com',
    'https://www.amazon.in',
    'null',
    '',
    undefined,
  ])('rejects %s', (o) => expect(isAllowedWebOrigin(o)).toBe(false));
});
