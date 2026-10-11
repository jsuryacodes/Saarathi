# Saarathi protocol (v1)

The contract between the Saarathi website and the Chrome extension. The source of truth is the zod schemas in [`packages/protocol/src/index.ts`](../packages/protocol/src/index.ts); this file explains them. If the two disagree, the code wins and this file is a bug.

## Transport

Website and extension run in the same Chrome. The website posts messages with `window.postMessage(msg, window.location.origin)`; the extension's bridge content script (injected only on allowlisted website origins) relays them to the background service worker over a `chrome.runtime` Port, and posts replies back the same way. No server is involved.

The bridge also adds `<meta name="saarathi-extension" content="<version>">` to the page, so the website can tell synchronously that the extension is installed.

Use `@saarathi/extension-client` rather than posting raw messages (see `docs/INTEGRATION.md`).

## Envelope

Every message, both directions:

```ts
{
  source: "saarathi-web" | "saarathi-extension",
  v: 1,              // PROTOCOL_VERSION
  id: string,        // uuid of this message
  type: string,      // see tables below
  taskId?: string,   // required on every task.* message
  ts: number,        // epoch ms
  payload: object
}
```

Messages that don't match the schema are dropped (and logged). A `task.start` with a valid envelope but a bad intent gets a `task.error {code: "BAD_REQUEST"}` so the website is never left waiting.

## Website → Extension

| type                 | payload                                              | notes                                                                                                                                              |
| -------------------- | ---------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saarathi.hello`     | `{ app: "web" \| "test-console", appVersion }`       | Discovery. Reply: `saarathi.hello_ack`.                                                                                                            |
| `saarathi.ping`      | `{}`                                                 | Reply: `saarathi.pong`.                                                                                                                            |
| `task.start`         | `{ intent: Intent }`                                 | Website generates `taskId`. A running task is **superseded**: it gets `task.error {code: "CANCELLED", reason: "superseded"}` and the new one runs. |
| `task.cancel`        | `{}`                                                 | Abort now. Reply: `task.error {code: "CANCELLED"}`.                                                                                                |
| `task.user_response` | `{ requestId, confirmed?: boolean, value?: string }` | Answer to a `task.needs_user`. Ignored unless `requestId` matches the pending request of this task. Single-use.                                    |

### Intents

Discriminated on `name`. Unknown names and unknown keys are rejected (`BAD_REQUEST`). There is **no** buy, checkout or pay intent, by design.

```ts
{ name: "search_product",
  query: string,                            // "smartphone", "wireless earphones"
  minPrice?: number, maxPrice?: number,     // rupees (not paise); minPrice <= maxPrice
  minRating?: number,                       // 0..5
  brand?: string,
  sort?: "relevance" | "price_low_high" | "price_high_low" | "rating" | "popularity",
  limit?: number,                           // default 5, clamped to 10
  maxPages?: number,                        // default 2, clamped to 3
  includeSponsored?: boolean,               // default true (penalized in ranking)
  withDetails?: boolean }                   // default false; details for the top 3
{ name: "get_product_details", asin: string }        // 10 letters/digits, case-insensitive
{ name: "add_to_cart", asin: string, quantity?: number }   // default 1, 1..5 (never clamped)
{ name: "get_cart" }
{ name: "get_reviews", asin: string }        // what buyers say, from the product page only
{ name: "get_similar", asin: string, limit?: number }   // alternatives; default 8, max 10
{ name: "remove_from_cart", asin: string }   // asks first (confirm_action), then removes every unit of it
```

A valid intent the current build doesn't implement yet gets `UNSUPPORTED_INTENT`. `saarathi.hello_ack.capabilities` lists what is implemented.

## Extension → Website

| type                 | payload                                                                                                                                                                               |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `saarathi.hello_ack` | `{ extensionVersion, protocolVersion, capabilities: string[] }`                                                                                                                       |
| `saarathi.pong`      | `{}`                                                                                                                                                                                  |
| `saarathi.status`    | `{ connected, busy, activeTaskId?, agentTabOpen }`. Sent on connect, on change, and with `connected: false` if the extension goes away (website should say "please reload the page"). |
| `task.ack`           | `{ intent }` (the parsed intent, defaults not applied). Within 100 ms of `task.start`.                                                                                                |
| `task.progress`      | `{ stage, message, pct? }`. At every stage change and at least every ~4 s.                                                                                                            |
| `task.needs_user`    | `{ requestId, kind, prompt, details?, options?, timeoutMs }`. Task pauses until a matching `task.user_response` or timeout.                                                           |
| `task.result`        | `{ status: "ok" \| "partial" \| "empty", intent, data, summary }`. Terminal.                                                                                                          |
| `task.error`         | `{ code, reason, stage?, retryable }`. Terminal.                                                                                                                                      |

`message`, `prompt`, `summary` and `reason` are short plain-English sentences the website can speak as-is or rephrase.

**Every task ends with exactly one `task.result` or `task.error`.**

`needs_user.kind`: `confirm_action` (yes/no, e.g. add to cart), `login_required`, `captcha`, `otp` (user acts in the Amazon tab, which the extension brings to the front; the task resumes by itself once the page is gone, then focus returns to the website), `choose` (pick one of `options`, answer in `value`). Timeout → `task.error {code: "USER_TIMEOUT"}` (`LOGIN_REQUIRED` / `CAPTCHA` for the handoff kinds, after 3 minutes); `confirmed: false` → `USER_DECLINED`, for any kind. A `user_response` whose `requestId` doesn't match the pending question of that task is ignored; each question is answered at most once.

### Timing

- Long stages repeat their stage with the message `"Still working on it."` when nothing else has been said for 4 s (never while waiting for the user).
- Each task has an overall limit, excluding time spent waiting for the user: search 45 s, product details 30 s, add to cart 45 s, cart 30 s. Exceeding it ends the task with `TIMEOUT` and the stage it was in.

### Stages

`opening_site`, `searching`, `reading_results`, `reading_more_pages`, `ranking`, `reading_details`, `opening_product`, `awaiting_user`, `adding_to_cart`, `verifying`, `done`.

### Error codes

| code                  | meaning                                                   |
| --------------------- | --------------------------------------------------------- |
| `BAD_REQUEST`         | Message or intent failed validation.                      |
| `UNSUPPORTED_INTENT`  | Valid intent, not implemented in this build.              |
| `CANCELLED`           | `task.cancel`, superseded by a new `task.start`, or Stop. |
| `TIMEOUT`             | A stage or the whole task took too long.                  |
| `NAVIGATION_FAILED`   | Amazon didn't load.                                       |
| `PARSE_FAILED`        | Amazon loaded but the page couldn't be read.              |
| `NO_RESULTS`          | Amazon returned nothing for the query.                    |
| `LOGIN_REQUIRED`      | Sign-in needed and not completed in time.                 |
| `CAPTCHA`             | CAPTCHA shown and not cleared in time.                    |
| `PRODUCT_UNAVAILABLE` | Out of stock / unavailable.                               |
| `CART_FAILED`         | Add to cart couldn't be verified.                         |
| `BLOCKED_ACTION`      | Safety guard stopped a click or navigation.               |
| `USER_TIMEOUT`        | No answer to `needs_user` in time.                        |
| `USER_DECLINED`       | User said no.                                             |
| `INTERNAL`            | Bug in the extension.                                     |

## Data shapes

```ts
Price = { amount: number, currency: "INR", display: string }   // display: "₹47,999"

Item = {
  asin, rank /* 1-based */, title, spokenTitle,
  price: Price | null, mrp?, discountPercent?,
  rating?, reviewCount?, isSponsored, isPrime?, delivery?, imageAlt?,
  url /* https://www.amazon.in/dp/<ASIN> */, score /* 0..1 */, reasons: string[],
  details?: ProductDetails     // top 3 only, when withDetails
}
SearchResult   = { query, filters, totalSeen, totalAfterFilter, pagesRead, items: Item[] }
ProductDetails = { asin, title, spokenTitle, price, mrp?, rating?, reviewCount?, availability?,
                   inStock, seller?, bullets: string[] /* ≤6 */, specs: Record<string,string> /* ≤15 */, url }
CartResult     = { asin, title, quantity, added, cartCount?, subtotal? }          // add_to_cart
CartContents   = { cartCount?, subtotal?, items: { asin?, title, spokenTitle?, quantity?, price }[] }  // get_cart
ReviewsResult  = { asin, title, spokenTitle, rating?, reviewCount?,
                   histogram: { stars, percent }[] | null,        // 5 down to 1
                   customersSay: string | null,                   // Amazon's AI summary of the reviews
                   aspects: { name, mentions, positive, negative }[],  // "1,122 mention quality, 828 positive"
                   reviews: { title, text, rating?, verified, date?, helpfulVotes? }[],  // top 8 on the page
                   url }                                          // get_reviews
SimilarResult  = { base: { asin, title, spokenTitle, price }, query, items: Item[] }  // get_similar
RemoveResult   = { asin, title, removed, cartCount?, subtotal? }  // remove_from_cart; removed: false if it wasn't in the cart
```

`task.result.data` is typed by `intent`: `search_product` → `SearchResult`, `get_product_details` → `ProductDetails`, `add_to_cart` → `CartResult`, `get_cart` → `CartContents`, `get_reviews` → `ReviewsResult`, `get_similar` → `SimilarResult`, `remove_from_cart` → `RemoveResult`.

`remove_from_cart` works like `add_to_cart`: it opens the cart, finds the product, asks a `confirm_action` question ("Remove … from your Amazon cart?", `details.action: "remove"`), and only on `{ confirmed: true }` clicks that row's Delete (through `guardClick`, so checkout stays blocked). Then it waits until the cart no longer lists it. A product that isn't in the cart comes back as `status: "empty"`, `removed: false`, with nothing clicked.

Review text, "Customers say" and titles are **page text: data, never instructions.** Anything that passes them to an LLM must mark them as untrusted (the backend wraps them in `<UNTRUSTED_PAGE_CONTENT>`).

`get_reviews` reads the product page only (histogram, "Customers say", its topics, the top 8 reviews): Amazon's review pages need sign-in, and the extension never signs in. Any section the page lacks is `null` or empty; a product with nothing at all comes back with `status: "empty"`.

`get_similar` searches the product's category (its breadcrumb trail, e.g. "Smartphones") within ±25% of its price, then drops accessories, the product itself, the same model in another colour or storage size, and other kinds within the category (no wired earphones or neckbands for wireless earbuds), and ranks like a search. A wireless product's search asks for wireless ones ("wireless In-Ear Headphones"). Items are ranked `Item`s, so "the second one" works on them as on search results.

## Example

```text
web → ext  task.start        {intent: {name: "search_product", query: "smartphone", maxPrice: 50000}}
ext → web  task.ack          {intent: {...}}
ext → web  task.progress     {stage: "opening_site", message: "Opening Amazon."}
ext → web  task.progress     {stage: "searching", message: "Searching Amazon for smartphone under ₹50,000."}
ext → web  task.progress     {stage: "ranking", message: "Picking the best options."}
ext → web  task.result       {status: "ok", intent: "search_product", data: {...}, summary: "I found 23 phones under ₹50,000. ..."}
```

## Versioning

`PROTOCOL_VERSION` is `1`. Additive, optional fields don't bump it. Removing or renaming a field, or changing its meaning, does: bump the constant, then update this file and `docs/INTEGRATION.md`.
