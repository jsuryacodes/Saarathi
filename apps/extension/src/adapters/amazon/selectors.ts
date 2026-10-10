/**
 * Every Amazon selector lives here. Each field is an ordered fallback list: the first match wins.
 * When Amazon changes its markup, fix it here (and refresh the fixture: docs/FIXTURES.md).
 */

export const SEARCH = {
  card: ['div[data-component-type="s-search-result"][data-asin]', 'div.s-result-item.s-asin[data-asin]'],
  title: ['[data-cy="title-recipe"] a h2', '[data-cy="title-recipe"] h2 a', 'a h2', 'h2 a', 'h2'],
  /** Some layouts (e.g. iPhones) show the brand on its own line and leave it out of the title. */
  brand: ['[data-cy="title-recipe"] .a-color-secondary h2', '[data-cy="title-recipe"] h2.a-size-mini'],
  /** Fallback when the title text is empty; may start with "Sponsored Ad - ". */
  titleLabel: ['h2[aria-label]', 'img.s-image[alt]'],
  price: [
    '[data-cy="price-recipe"] .a-price:not(.a-text-price) .a-offscreen',
    '.a-price:not(.a-text-price) .a-offscreen',
    '.a-price-whole',
  ],
  mrp: ['[data-cy="price-recipe"] .a-text-price .a-offscreen', '.a-price.a-text-price .a-offscreen'],
  /** "4.1 out of 5 stars" */
  rating: ['[data-cy="reviews-block"] .a-icon-alt', '.a-icon-alt', '[aria-label*="out of 5 stars"]'],
  /** aria-label "1,305 ratings" or text "(1.3K)" */
  reviewCount: [
    '[data-cy="reviews-block"] a[aria-label$="ratings"]',
    'a[aria-label$="ratings"]',
    'a[aria-label$="rating"]',
    '[data-cy="reviews-block"] .s-underline-text',
  ],
  sponsored: [
    '.puis-sponsored-label-text',
    '.s-sponsored-label-text',
    '[aria-label="View Sponsored information or leave ad feedback"]',
  ],
  prime: ['.a-icon-prime', 'i[aria-label="Amazon Prime"]'],
  delivery: [
    '[data-cy="delivery-recipe"] .udm-primary-delivery-message',
    '[data-cy="delivery-recipe"] [aria-label]',
    '[data-cy="delivery-recipe"]',
  ],
  image: ['img.s-image'],
} as const;

export const DETECT = {
  captcha: ['form[action*="validateCaptcha"]', '#captchacharacters', 'img[src*="/captcha/"]'],
  login: ['form[name="signIn"]', '#ap_email', '#ap_email_login', '#ap_password'],
  /** One-time-password / two-step verification inputs. */
  otp: [
    '#auth-mfa-otpcode',
    '#cvf-input-code',
    'input[name="otpCode"]',
    'input[name="code"][autocomplete="one-time-code"]',
  ],
  /** Holds "No results for …" */
  noResults: ['.s-main-slot .s-no-outline', '.s-no-outline', '[cel_widget_id^="MAIN-MESSAGING"]'],
} as const;
