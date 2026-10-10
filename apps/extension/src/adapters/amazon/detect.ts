import { first, has, text, type Root } from './dom';
import { DETECT, SEARCH } from './selectors';

export type PageKind = 'results' | 'no_results' | 'captcha' | 'login' | 'otp' | 'error' | 'unknown';

const CAPTCHA_PATH = /\/errors(?:_page)?\/validateCaptcha/;
/** Amazon's sign-in lives under /ap/signin and, since 2025, /ax/claim. */
export const SIGNIN_PATH = /^\/(?:ap\/signin|ax\/claim)/;
/** Two-step verification and "verify it's you" pages. */
const OTP_PATH = /^\/ap\/(?:mfa|cvf)/;

/** What kind of Amazon page is this? 'unknown' usually means "still loading". */
export function detectPage(root: Root, href: string): PageKind {
  const path = new URL(href).pathname;
  if (CAPTCHA_PATH.test(path) || has(root, DETECT.captcha)) return 'captcha';
  if (OTP_PATH.test(path) || has(root, DETECT.otp)) return 'otp';
  if (SIGNIN_PATH.test(path) || has(root, DETECT.login)) return 'login';
  if (has(root, SEARCH.card)) return 'results';
  if (/no results for/i.test(text(first(root, DETECT.noResults)) ?? '')) return 'no_results';
  const title = (root.ownerDocument ?? (root as Document)).title ?? '';
  if (/sorry! something went wrong|page not found/i.test(title)) return 'error';
  return 'unknown';
}
