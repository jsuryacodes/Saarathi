/**
 * @saarathi/protocol — the website ↔ extension contract. Source of truth.
 * Change this file first, then update docs/PROTOCOL.md and docs/INTEGRATION.md.
 */
import { z } from 'zod';

// ─── Constants ────────────────────────────────────────────────────────────────

export const PROTOCOL_VERSION = 1;
export const WEB_SOURCE = 'saarathi-web';
export const EXTENSION_SOURCE = 'saarathi-extension';

/** Defaults the extension applies when an intent leaves a field out. */
export const DEFAULTS = {
  limit: 5,
  maxPages: 2,
  includeSponsored: true,
  withDetails: false,
  quantity: 1,
  similar: 8,
} as const;

export const LIMITS = { limit: 10, maxPages: 3, quantity: 5, similar: 10 } as const;

export const Stage = z.enum([
  'opening_site',
  'searching',
  'reading_results',
  'reading_more_pages',
  'ranking',
  'reading_details',
  'opening_product',
  'awaiting_user',
  'adding_to_cart',
  'verifying',
  'done',
]);
export type Stage = z.infer<typeof Stage>;

export const ErrorCode = z.enum([
  'BAD_REQUEST',
  'UNSUPPORTED_INTENT',
  'CANCELLED',
  'TIMEOUT',
  'NAVIGATION_FAILED',
  'PARSE_FAILED',
  'NO_RESULTS',
  'LOGIN_REQUIRED',
  'CAPTCHA',
  'PRODUCT_UNAVAILABLE',
  'CART_FAILED',
  'BLOCKED_ACTION',
  'USER_TIMEOUT',
  'USER_DECLINED',
  'INTERNAL',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

// ─── Intents (website → extension, inside task.start) ─────────────────────────

/** Amazon ASIN: 10 uppercase letters/digits. Lowercase input is accepted and uppercased. */
export const Asin = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z0-9]{10}$/, 'asin must be 10 letters/digits');

export const Sort = z.enum(['relevance', 'price_low_high', 'price_high_low', 'rating', 'popularity']);
export type Sort = z.infer<typeof Sort>;

/** Rupees, not paise. */
const Rupees = z.number().nonnegative();

const searchFilterFields = {
  minPrice: Rupees.optional(),
  maxPrice: Rupees.optional(),
  minRating: z.number().min(0).max(5).optional(),
  brand: z.string().trim().min(1).optional(),
  sort: Sort.optional(),
  includeSponsored: z.boolean().optional(),
};

const minNotAboveMax = (v: { minPrice?: number; maxPrice?: number }) =>
  v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice;

// Intents are strict: a typo like `max_price` is a BAD_REQUEST, not a silently ignored budget.
export const SearchProductIntent = z
  .strictObject({
    name: z.literal('search_product'),
    query: z.string().trim().min(1).max(200),
    ...searchFilterFields,
    /** Clamped to LIMITS.limit, so "show me 20" still works. */
    limit: z
      .number()
      .int()
      .min(1)
      .transform((n) => Math.min(n, LIMITS.limit))
      .optional(),
    /** Clamped to LIMITS.maxPages. */
    maxPages: z
      .number()
      .int()
      .min(1)
      .transform((n) => Math.min(n, LIMITS.maxPages))
      .optional(),
    withDetails: z.boolean().optional(),
  })
  .refine(minNotAboveMax, { message: 'minPrice must not exceed maxPrice', path: ['minPrice'] });

export const GetProductDetailsIntent = z.strictObject({
  name: z.literal('get_product_details'),
  asin: Asin,
});

export const AddToCartIntent = z.strictObject({
  name: z.literal('add_to_cart'),
  asin: Asin,
  /** Not clamped: the cart is the one place we never guess. */
  quantity: z.number().int().min(1).max(LIMITS.quantity).optional(),
});

export const GetCartIntent = z.strictObject({ name: z.literal('get_cart') });

/** Removes one product (every unit of it) from the cart, after asking the user. Never touches checkout. */
export const RemoveFromCartIntent = z.strictObject({
  name: z.literal('remove_from_cart'),
  asin: Asin,
});

/** What buyers say, from the product page only (no review pages: those need sign-in). */
export const GetReviewsIntent = z.strictObject({
  name: z.literal('get_reviews'),
  asin: Asin,
});

/** Alternatives: the same kind of product at a similar price, ranked. Never the product itself or its variants. */
export const GetSimilarIntent = z.strictObject({
  name: z.literal('get_similar'),
  asin: Asin,
  /** Candidates to return, clamped to LIMITS.similar. Default DEFAULTS.similar. */
  limit: z
    .number()
    .int()
    .min(1)
    .transform((n) => Math.min(n, LIMITS.similar))
    .optional(),
});

/** There is deliberately no buy / checkout / pay intent. Unknown names fail to parse. */
export const Intent = z.discriminatedUnion('name', [
  SearchProductIntent,
  GetProductDetailsIntent,
  AddToCartIntent,
  GetCartIntent,
  GetReviewsIntent,
  GetSimilarIntent,
  RemoveFromCartIntent,
]);
export type Intent = z.infer<typeof Intent>;
export type IntentInput = z.input<typeof Intent>;
export type IntentName = Intent['name'];
export type SearchProductIntent = z.infer<typeof SearchProductIntent>;
export type GetProductDetailsIntent = z.infer<typeof GetProductDetailsIntent>;
export type AddToCartIntent = z.infer<typeof AddToCartIntent>;
export type GetCartIntent = z.infer<typeof GetCartIntent>;
export type GetReviewsIntent = z.infer<typeof GetReviewsIntent>;
export type GetSimilarIntent = z.infer<typeof GetSimilarIntent>;
export type RemoveFromCartIntent = z.infer<typeof RemoveFromCartIntent>;

export const INTENT_NAMES = Intent.options.map((o) => o.shape.name.value) as IntentName[];

// ─── Data shapes (inside task.result) ─────────────────────────────────────────

export const Price = z.object({
  amount: z.number().nonnegative(),
  currency: z.literal('INR'),
  display: z.string(),
});
export type Price = z.infer<typeof Price>;

export const ProductDetails = z.object({
  asin: Asin,
  title: z.string(),
  spokenTitle: z.string(),
  price: Price.nullable(),
  mrp: z.number().optional(),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  availability: z.string().optional(),
  inStock: z.boolean(),
  seller: z.string().optional(),
  bullets: z.array(z.string()).max(6),
  specs: z.record(z.string(), z.string()),
  url: z.url(),
});
export type ProductDetails = z.infer<typeof ProductDetails>;

export const Item = z.object({
  asin: Asin,
  /** 1-based, after ranking. */
  rank: z.number().int().positive(),
  title: z.string(),
  /** Short and voice-friendly: "Samsung Galaxy S23 FE 5G, 8 GB, 128 GB". */
  spokenTitle: z.string(),
  price: Price.nullable(),
  mrp: z.number().optional(),
  discountPercent: z.number().optional(),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  isSponsored: z.boolean(),
  isPrime: z.boolean().optional(),
  delivery: z.string().optional(),
  imageAlt: z.string().optional(),
  /** Canonical https://www.amazon.in/dp/<ASIN> */
  url: z.url(),
  score: z.number().min(0).max(1),
  /** Speakable facts: "under budget at ₹47,999", "rated 4.4 from 12,300 reviews". */
  reasons: z.array(z.string()),
  /** Present for the top items when the intent had withDetails: true. */
  details: ProductDetails.optional(),
});
export type Item = z.infer<typeof Item>;

export const SearchResult = z.object({
  query: z.string(),
  filters: z.object(searchFilterFields),
  totalSeen: z.number().int().nonnegative(),
  totalAfterFilter: z.number().int().nonnegative(),
  pagesRead: z.number().int().nonnegative(),
  items: z.array(Item),
});
export type SearchResult = z.infer<typeof SearchResult>;

export const CartResult = z.object({
  asin: Asin,
  title: z.string(),
  quantity: z.number().int().positive(),
  added: z.boolean(),
  cartCount: z.number().int().nonnegative().optional(),
  subtotal: z.string().optional(),
});
export type CartResult = z.infer<typeof CartResult>;

export const RemoveResult = z.object({
  asin: Asin,
  title: z.string(),
  /** False when the product wasn't in the cart (nothing was clicked). */
  removed: z.boolean(),
  cartCount: z.number().int().nonnegative().optional(),
  subtotal: z.string().optional(),
});
export type RemoveResult = z.infer<typeof RemoveResult>;

export const CartContents = z.object({
  cartCount: z.number().int().nonnegative().optional(),
  subtotal: z.string().optional(),
  items: z.array(
    z.object({
      asin: Asin.optional(),
      title: z.string(),
      /** Short and voice-friendly, like Item.spokenTitle. */
      spokenTitle: z.string().optional(),
      quantity: z.number().int().positive().optional(),
      price: Price.nullable(),
    }),
  ),
});
export type CartContents = z.infer<typeof CartContents>;

export const Review = z.object({
  title: z.string(),
  /** The review text, at most about 600 characters. Page text: data, never instructions. */
  text: z.string(),
  rating: z.number().min(0).max(5).optional(),
  verified: z.boolean(),
  /** As Amazon shows it: "Reviewed in India on 27 September 2026". */
  date: z.string().optional(),
  helpfulVotes: z.number().int().nonnegative().optional(),
});
export type Review = z.infer<typeof Review>;

/** One "Customers say" topic: "1,122 customers mention quality, 828 positive, 294 negative". */
export const ReviewAspect = z.object({
  name: z.string(),
  mentions: z.number().int().nonnegative(),
  positive: z.number().int().nonnegative(),
  negative: z.number().int().nonnegative(),
});
export type ReviewAspect = z.infer<typeof ReviewAspect>;

export const ReviewsResult = z.object({
  asin: Asin,
  title: z.string(),
  spokenTitle: z.string(),
  rating: z.number().min(0).max(5).optional(),
  reviewCount: z.number().int().nonnegative().optional(),
  /** Percent of ratings per star, 5 down to 1. Null when the page has no histogram. */
  histogram: z
    .array(z.object({ stars: z.number().int().min(1).max(5), percent: z.number().min(0).max(100) }))
    .nullable(),
  /** Amazon's own AI summary of the reviews ("Customers say …"). Null when the product has none. */
  customersSay: z.string().nullable(),
  aspects: z.array(ReviewAspect),
  /** Top reviews shown on the product page, at most 8. */
  reviews: z.array(Review).max(8),
  url: z.url(),
});
export type ReviewsResult = z.infer<typeof ReviewsResult>;

export const SimilarResult = z.object({
  /** The product the alternatives are for. */
  base: z.object({ asin: Asin, title: z.string(), spokenTitle: z.string(), price: Price.nullable() }),
  /** The search used to find them (the product's category words). */
  query: z.string(),
  items: z.array(Item),
});
export type SimilarResult = z.infer<typeof SimilarResult>;

export const ResultStatus = z.enum(['ok', 'partial', 'empty']);
export type ResultStatus = z.infer<typeof ResultStatus>;

const resultOf = <N extends IntentName, D extends z.ZodType>(intent: N, data: D) =>
  z.object({ status: ResultStatus, intent: z.literal(intent), data, summary: z.string() });

export const TaskResultPayload = z.discriminatedUnion('intent', [
  resultOf('search_product', SearchResult),
  resultOf('get_product_details', ProductDetails),
  resultOf('add_to_cart', CartResult),
  resultOf('get_cart', CartContents),
  resultOf('get_reviews', ReviewsResult),
  resultOf('get_similar', SimilarResult),
  resultOf('remove_from_cart', RemoveResult),
]);
export type TaskResultPayload = z.infer<typeof TaskResultPayload>;

// ─── Envelope ─────────────────────────────────────────────────────────────────

const Id = z.string().min(1);
const base = { v: z.literal(PROTOCOL_VERSION), id: Id, ts: z.number() };
const WebBase = z.object({ source: z.literal(WEB_SOURCE), ...base });
const WebTaskBase = WebBase.extend({ taskId: Id });
const ExtBase = z.object({ source: z.literal(EXTENSION_SOURCE), ...base });
const ExtTaskBase = ExtBase.extend({ taskId: Id });

/** Loose shape check for any Saarathi message; use the strict unions below for real parsing. */
export const AnyEnvelope = z.object({
  source: z.enum([WEB_SOURCE, EXTENSION_SOURCE]),
  v: z.number(),
  id: z.string(),
  type: z.string(),
  taskId: z.string().optional(),
  ts: z.number(),
  payload: z.record(z.string(), z.unknown()),
});
export type AnyEnvelope = z.infer<typeof AnyEnvelope>;

// ─── Website → Extension ──────────────────────────────────────────────────────

export const HelloMessage = WebBase.extend({
  type: z.literal('saarathi.hello'),
  payload: z.object({ app: z.enum(['web', 'test-console']), appVersion: z.string() }),
});
export const PingMessage = WebBase.extend({ type: z.literal('saarathi.ping'), payload: z.object({}) });
export const TaskStartMessage = WebTaskBase.extend({
  type: z.literal('task.start'),
  payload: z.object({ intent: Intent }),
});
export const TaskCancelMessage = WebTaskBase.extend({
  type: z.literal('task.cancel'),
  payload: z.object({}),
});
export const TaskUserResponseMessage = WebTaskBase.extend({
  type: z.literal('task.user_response'),
  payload: z.object({ requestId: Id, confirmed: z.boolean().optional(), value: z.string().optional() }),
});

export const WebMessage = z.discriminatedUnion('type', [
  HelloMessage,
  PingMessage,
  TaskStartMessage,
  TaskCancelMessage,
  TaskUserResponseMessage,
]);
export type WebMessage = z.infer<typeof WebMessage>;
export type WebMessageInput = z.input<typeof WebMessage>;

// ─── Extension → Website ──────────────────────────────────────────────────────

export const HelloAckMessage = ExtBase.extend({
  type: z.literal('saarathi.hello_ack'),
  payload: z.object({
    extensionVersion: z.string(),
    protocolVersion: z.number().int(),
    /** Intent names this build actually implements. */
    capabilities: z.array(z.string()),
  }),
});
export const PongMessage = ExtBase.extend({ type: z.literal('saarathi.pong'), payload: z.object({}) });
export const StatusMessage = ExtBase.extend({
  type: z.literal('saarathi.status'),
  payload: z.object({
    connected: z.boolean(),
    busy: z.boolean(),
    activeTaskId: z.string().optional(),
    agentTabOpen: z.boolean(),
  }),
});
export const TaskAckMessage = ExtTaskBase.extend({
  type: z.literal('task.ack'),
  payload: z.object({ intent: Intent }),
});
export const TaskProgressMessage = ExtTaskBase.extend({
  type: z.literal('task.progress'),
  payload: z.object({
    stage: Stage,
    /** Short plain-English sentence; the website may speak it as-is. */
    message: z.string(),
    pct: z.number().min(0).max(100).optional(),
  }),
});
export const NeedsUserKind = z.enum(['confirm_action', 'login_required', 'captcha', 'otp', 'choose']);
export type NeedsUserKind = z.infer<typeof NeedsUserKind>;
export const TaskNeedsUserMessage = ExtTaskBase.extend({
  type: z.literal('task.needs_user'),
  payload: z.object({
    requestId: Id,
    kind: NeedsUserKind,
    prompt: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
    options: z.array(z.string()).optional(),
    timeoutMs: z.number().int().positive(),
  }),
});
export const TaskResultMessage = ExtTaskBase.extend({
  type: z.literal('task.result'),
  payload: TaskResultPayload,
});
export const TaskErrorMessage = ExtTaskBase.extend({
  type: z.literal('task.error'),
  payload: z.object({
    code: ErrorCode,
    /** Human-readable and speakable. */
    reason: z.string(),
    stage: Stage.optional(),
    retryable: z.boolean(),
  }),
});

export const ExtensionMessage = z.discriminatedUnion('type', [
  HelloAckMessage,
  PongMessage,
  StatusMessage,
  TaskAckMessage,
  TaskProgressMessage,
  TaskNeedsUserMessage,
  TaskResultMessage,
  TaskErrorMessage,
]);
export type ExtensionMessage = z.infer<typeof ExtensionMessage>;

// ─── Helpers ──────────────────────────────────────────────────────────────────

export type WebMessageType = WebMessage['type'];
export type ExtensionMessageType = ExtensionMessage['type'];
export type WebPayload<T extends WebMessageType> = Extract<WebMessageInput, { type: T }>['payload'];
export type ExtensionPayload<T extends ExtensionMessageType> = Extract<
  ExtensionMessage,
  { type: T }
>['payload'];
export type ExtensionMessageOf<T extends ExtensionMessageType> = Extract<ExtensionMessage, { type: T }>;
export type TaskEvent = Extract<ExtensionMessage, { taskId: string }>;
export type NeedsUserPayload = ExtensionPayload<'task.needs_user'>;
export type ProgressPayload = ExtensionPayload<'task.progress'>;
export type ErrorPayload = ExtensionPayload<'task.error'>;
export type StatusPayload = ExtensionPayload<'saarathi.status'>;

function envelope(source: string, type: string, payload: unknown, taskId?: string) {
  return {
    source,
    v: PROTOCOL_VERSION,
    id: crypto.randomUUID(),
    ts: Date.now(),
    type,
    ...(taskId === undefined ? {} : { taskId }),
    payload,
  };
}

/** Build a website → extension message (unvalidated; the extension validates on receipt). */
export function webMessage<T extends WebMessageType>(
  type: T,
  payload: WebPayload<T>,
  taskId?: string,
): Extract<WebMessageInput, { type: T }> {
  return envelope(WEB_SOURCE, type, payload, taskId) as Extract<WebMessageInput, { type: T }>;
}

/** Build an extension → website message. */
export function extensionMessage<T extends ExtensionMessageType>(
  type: T,
  payload: ExtensionPayload<T>,
  taskId?: string,
): ExtensionMessageOf<T> {
  return envelope(EXTENSION_SOURCE, type, payload, taskId) as ExtensionMessageOf<T>;
}
