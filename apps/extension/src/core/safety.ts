import { TaskError } from './events';

/**
 * Safety rules, enforced in code. Saarathi may add to cart after explicit confirmation, and never
 * buys, checks out, pays, or signs in for the user. It never fills passwords, OTPs, card numbers,
 * UPI ids or addresses, and never stores credentials.
 */

/** Matched (case-insensitively) against ids, names, hrefs, form actions and URLs. */
export const BLOCKED_TOKENS = [
  'buy-now',
  'buynow',
  'submit.buy-now',
  'turbo-checkout',
  'placeyourorder',
  'place-order',
  'proceedtoretailcheckout',
  'proceed-to-checkout',
  '/gp/buy/',
  '/checkout/',
  '/ap/signin', // we never sign in for the user
  '/ax/claim', // Amazon's newer sign-in flow
];

/** Labels of buttons and links that lead to buying or paying. */
export const BLOCKED_TEXT =
  /\b(?:buy now|place (?:your )?order|proceed to (?:buy|checkout|pay)|check ?out|pay(?: now)?)\b/i;

const ATTRS = ['id', 'name', 'href', 'action', 'formaction', 'value'];

/** Why clicking `el` is forbidden, or undefined if it's allowed. Looks at the element and its closest link/form. */
export function blockedReason(el: Element): string | undefined {
  const scopes = [el, el.closest('a'), el.closest('form')].filter((e): e is Element => e !== null);
  const attrs = scopes
    .flatMap((e) => ATTRS.map((a) => e.getAttribute(a) ?? ''))
    .join(' ')
    .toLowerCase();
  const token = BLOCKED_TOKENS.find((t) => attrs.includes(t));
  if (token) return token;
  const label = [
    el.textContent,
    el.getAttribute('aria-label'),
    el.getAttribute('value'),
    el.getAttribute('title'),
  ]
    .join(' ')
    .replace(/\s+/g, ' ');
  return BLOCKED_TEXT.exec(label)?.[0];
}

const BLOCKED_MESSAGE = 'I stopped because that would have gone to checkout. I never place orders.';

/** The only way any code clicks. Throws BLOCKED_ACTION instead of clicking anything on the blocklist. */
export function guardClick(el: Element): void {
  const why = blockedReason(el);
  if (why) throw new TaskError('BLOCKED_ACTION', BLOCKED_MESSAGE);
  (el as HTMLElement).click();
}

export function isBlockedUrl(url: string): boolean {
  const u = url.toLowerCase();
  return BLOCKED_TOKENS.some((t) => u.includes(t));
}

/** URL guard for every navigation and fetch the extension makes. */
export function assertSafeUrl(url: string): void {
  if (isBlockedUrl(url)) throw new TaskError('BLOCKED_ACTION', BLOCKED_MESSAGE);
}

/**
 * The only form field Saarathi ever sets: a quantity dropdown. Anything else (passwords, OTPs,
 * card numbers, UPI ids, addresses…) is refused.
 */
export function setQuantity(select: Element, quantity: number): void {
  if (!(select instanceof HTMLSelectElement) || !/quantity/i.test(`${select.name} ${select.id}`))
    throw new TaskError('BLOCKED_ACTION', 'I only ever change the quantity, nothing else.');
  const option = [...select.options].find((o) => o.value === String(quantity));
  if (!option) throw new TaskError('CART_FAILED', `I couldn't set the quantity to ${quantity}.`);
  select.value = option.value;
  select.dispatchEvent(new Event('change', { bubbles: true }));
}
