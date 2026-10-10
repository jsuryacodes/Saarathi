// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { detectPage } from './detect';
import { loadFixture } from './fixtures';

const SEARCH = 'https://www.amazon.in/s?k=x';

describe('detectPage', () => {
  it.each([
    ['search-smartphone-under-50k', 'results'],
    ['search-no-results', 'no_results'],
    ['captcha', 'captcha'],
    ['signin', 'login'],
  ])('%s -> %s', (fixture, kind) => expect(detectPage(loadFixture(fixture), SEARCH)).toBe(kind));

  it('uses the URL for sign-in and CAPTCHA redirects', () => {
    const empty = new DOMParser().parseFromString('<html><body></body></html>', 'text/html');
    expect(detectPage(empty, 'https://www.amazon.in/ap/signin?openid.return_to=x')).toBe('login');
    expect(detectPage(empty, 'https://www.amazon.in/ax/claim?arb=1')).toBe('login');
    expect(detectPage(empty, 'https://www.amazon.in/errors/validateCaptcha')).toBe('captcha');
    expect(detectPage(empty, 'https://www.amazon.in/ap/mfa?arb=1')).toBe('otp');
    expect(detectPage(empty, 'https://www.amazon.in/ap/cvf/request')).toBe('otp');
    expect(detectPage(empty, SEARCH)).toBe('unknown');
  });

  it('spots an OTP form on any URL', () => {
    const otp = new DOMParser().parseFromString('<form><input id="auth-mfa-otpcode"></form>', 'text/html');
    expect(detectPage(otp, 'https://www.amazon.in/ax/claim?x=1')).toBe('otp');
  });

  it('spots Amazon error pages', () => {
    const dog = new DOMParser().parseFromString('<title>Sorry! Something went wrong!</title>', 'text/html');
    expect(detectPage(dog, SEARCH)).toBe('error');
  });
});
