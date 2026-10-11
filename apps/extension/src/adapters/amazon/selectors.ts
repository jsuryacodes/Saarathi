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

export const PRODUCT = {
  title: ['#productTitle', '#title'],
  /** "₹11,999.00 with 29 percent savings" — some layouts leave .a-offscreen empty. */
  price: [
    '#apex-pricetopay-accessibility-label',
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .priceToPay .a-price-whole',
    '#corePrice_feature_div .a-price:not(.a-text-price) .a-offscreen',
    '#apex_desktop .a-price:not(.a-text-price) .a-offscreen',
    '#tp_price_block_total_price_ww .a-offscreen',
    '#priceblock_dealprice',
    '#priceblock_ourprice',
    '#price_inside_buybox',
  ],
  mrp: [
    '#corePriceDisplay_desktop_feature_div .basisPrice .a-offscreen',
    '.basisPrice .a-offscreen',
    '#corePriceDisplay_desktop_feature_div .a-text-price .a-offscreen',
  ],
  rating: ['#acrPopover .a-icon-alt', '#averageCustomerReviews .a-icon-alt', '#acrPopover'],
  reviewCount: ['#acrCustomerReviewText', '#acrCustomerReviewLink'],
  availability: ['#availability', '#outOfStock', '#availabilityInsideBuyBox_feature_div'],
  addToCart: ['#add-to-cart-button', 'input[name="submit.add-to-cart"]'],
  seller: [
    '#sellerProfileTriggerId',
    '#merchantInfoFeature_feature_div .offer-display-feature-text-message',
    '#merchant-info',
  ],
  bullets: ['#feature-bullets li:not(.aok-hidden)', '#featurebullets_feature_div li'],
  /** Key/value rows; all lists are read (overview first) and merged. */
  specRows: [
    '#productOverview_feature_div tr',
    'table.prodDetTable tr',
    '#productDetails_techSpec_section_1 tr',
    '#productDetails_detailBullets_sections1 tr',
  ],
  /** "Key : Value" list used by some categories. */
  detailBullets: ['#detailBullets_feature_div li'],
} as const;

/** The review sections of a product page (no review pages: those need sign-in). */
export const REVIEWS = {
  /** One row per star level; the aria-label reads "61 percent of reviews have 5 stars". */
  histogramRows: [
    '#histogramTable [aria-label*="percent of reviews"]',
    '#cm_cr_dp_d_rating_histogram [aria-label*="percent of reviews"]',
    '#histogramTable li',
    '#histogramTable tr',
  ],
  /** Amazon's AI summary block: found by its "Customers say" heading, then the widget around it. */
  customersSayHeading: ['h2', 'h3', '[data-hook="cr-insights-widget-header"]'],
  customersSayWidget: ['.celwidget', '[data-hook="cr-insights-widget"]', '#product-summary'],
  customersSayText: ['p', 'span', '[data-hook="cr-summarization-content"]'],
  /** "1122 customers mention quality, 828 positive, 294 negative". */
  aspects: ['[id^="rh_controls_aspect_"]', '[data-hook="cr-insights-aspect"]'],
  review: ['[data-hook="review"]', '#cm-cr-dp-review-list [id^="customer_review"]'],
  /** Each review card holds a hidden copy of itself (image popover): never read from it. */
  reviewCopy: ['[data-hook="media-popover-container"]', '[data-hook="modal-content-container"]'],
  reviewTitle: [
    '[data-hook="reviewTitle"]',
    '[data-hook="review-title"] > span:not(.a-letter-space):not(.a-icon-alt)',
    '[data-hook="review-title"]',
  ],
  reviewText: [
    '[data-hook="reviewRichContentContainer"]',
    '[data-hook="review-body"] [data-hook="review-collapsed"]',
    '[data-hook="review-body"]',
    '[data-hook="reviewText"]',
  ],
  reviewRating: ['[data-hook="review-star-rating"]', '[data-hook="cmps-review-star-rating"]'],
  reviewDate: ['[data-hook="review-date"]'],
  verified: ['[data-hook="avp-badge"]', '[data-hook="avp-badge-linkless"]'],
  helpful: ['[data-hook="helpful-vote-statement"]'],
} as const;

/** Category trail ("Electronics › Mobiles & Accessories › Smartphones"), used to find similar products. */
export const BREADCRUMBS = [
  '#wayfinding-breadcrumbs_feature_div li:not(.a-breadcrumb-divider) a',
  '#wayfinding-breadcrumbs_container li a',
] as const;

export const CART = {
  /** Cart badge in the header: "3". */
  count: ['#nav-cart-count'],
  /**
   * Add to Cart in the main buy box. Amazon renders duplicates with the same id (some hidden), so the
   * first *visible* match is used. Never "Frequently bought together" (name="submit.addToCart").
   */
  button: [
    '#addToCart #add-to-cart-button',
    '#buybox #add-to-cart-button',
    '#desktop_buybox #add-to-cart-button',
    '#add-to-cart-button',
  ],
  /** Not every offer has one: then units are added one at a time. */
  quantity: [
    '#addToCart select#quantity',
    '#addToCart select[name="quantity"]',
    '#buybox select[name="quantity"]',
  ],
  /** Protection-plan / add-on offers that appear after Add to Cart. Always declined. */
  noThanks: [
    '#attachSiNoCoverage input',
    'input[aria-labelledby="attachSiNoCoverage-announce"]',
    '#siNoCoverage input',
    '[id$="NoCoverage"] input',
    '#attachSiNoCoverage',
  ],
  /** Visible once the item is in the cart: the "Added to cart" page (smart wagon) or the side sheet. */
  added: [
    '#NATC_SMART_WAGON_CONF_MSG_SUCCESS',
    '#sw-atc-details-single-container',
    '#sw-atc-confirmation',
    '#attachDisplayAddBaseAlert',
    '#attach-added-to-cart-message',
    '#huc-v2-order-row-confirm-text',
  ],
  subtotal: [
    '#sc-subtotal-amount-buybox',
    '#sc-subtotal-amount-activecart',
    '#sw-subtotal',
    '#attach-accessory-cart-subtotal',
  ],
  /** Cart page rows; data-asin / data-producttitle / data-quantity / data-price carry the facts. */
  row: ['div.sc-list-item[data-asin][data-itemtype="active"]', '#sc-active-cart div.sc-list-item[data-asin]'],
  rowTitle: ['.sc-product-title .a-truncate-full', '.sc-product-title', '.a-truncate-full'],
  /** A row's Delete control (removes every unit of that product). Inside the cart form, which posts to /cart. */
  rowDelete: [
    'input[name^="submit.delete"]',
    '[data-feature-id="item-delete-button"]',
    '.sc-action-delete input',
    '[data-action="delete"] input',
  ],
  rowPrice: ['.sc-product-price', '.apex-price-to-pay-value .a-offscreen', '.a-price .a-offscreen'],
  /**
   * Every row carries a hidden "… was removed from Shopping Cart" message. After Delete, Amazon shows it in place and
   * keeps the row and its data-asin (seen live), so a live page lists removed items until it is reloaded.
   */
  rowRemovedMsg: ['.sc-list-item-removed-msg', '[data-feature-id="delete-success-message"]'],
  rowContent: ['.sc-list-item-content'],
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
  product: ['#productTitle', '#dp-container'],
  cart: ['#sc-active-cart', '#sc-empty-cart', '.sc-your-amazon-cart-is-empty', '#activeCartViewForm'],
  /** Holds "No results for …" */
  noResults: ['.s-main-slot .s-no-outline', '.s-no-outline', '[cel_widget_id^="MAIN-MESSAGING"]'],
} as const;
