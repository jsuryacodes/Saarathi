# Saarathi — Chrome Extension Build Brief (for Claude Code)

You are building the **browser extension** for **Saarathi**, a voice-first assistant that lets blind and low-vision users shop and browse entirely by talking and listening. This is a hackathon project: favor working, demo-reliable code over cleverness, but keep it clean enough that teammates can build on it.

Read this whole brief before writing any code. Then follow the **Workflow** section exactly: one PR at a time.

---

## 1. The product, in one paragraph

Saarathi has three parts. A **website** (React, being built by a teammate, not by you) listens to the blind user, talks back in natural speech, and understands what they want. A future **mobile app** will do the same. The **extension** (your job) is the hands and eyes: it receives a structured task from the website, does the actual browsing on Amazon.in in the same Chrome, streams progress back so the website can narrate ("searching Amazon now…"), and returns clean structured results the website turns into speech. Example: user says *"I want a really good phone under 50,000 rupees on Amazon"* → website sends `search_product {query: "smartphone", maxPrice: 50000}` → extension searches, filters, ranks, and returns the top 5 with reasons and a short summary → website speaks them → user says *"add the second one to my cart"* → extension asks for confirmation through the website → user says yes → extension adds it to the cart and verifies.

The extension **never speaks or listens itself**. It is a silent, reliable executor with a strict JSON contract.

---

## 2. Decisions already made (do not re-litigate)

| Topic | Decision |
|---|---|
| Browser | Chrome only (Manifest V3). |
| Topology | Website and extension run in the **same Chrome on the same machine**. **No backend / relay server** for now. |
| Website ↔ extension transport | A **bridge content script** injected into the website's origins relays `window.postMessage` ↔ a long-lived `chrome.runtime` Port to the service worker. (Websites and extensions *can* talk directly this way; no server needed.) Design the transport behind an interface so a WebSocket relay can be added later for the mobile app. |
| Sites | **Amazon.in only**, but put all Amazon logic in an adapter module so Flipkart etc. can be added later. |
| Cart | The extension **may add to cart only after explicit user confirmation** relayed through the website. It must **never** buy, check out, place orders, or touch payment. |
| LLM | **None inside the extension for now.** The website does language understanding and sends structured intents; the extension is deterministic, so it's fast and reliable. Leave a clean seam (`adapters/` + `intents/`) where a generic LLM browsing agent could be added later. |
| Language | **TypeScript (strict)**. |
| Build tool | **WXT** (Vite-based MV3 framework) for the extension. Pin exact dependency versions. |
| Package manager | **pnpm workspaces** (use `corepack enable` if pnpm is missing). Node 20+. |
| Validation | **zod** schemas for every message crossing a boundary. |
| Tests | **Vitest** (+ happy-dom/jsdom for parser tests against HTML fixtures). |
| Repo | Monorepo. A teammate will push a **React website into `apps/web/`** soon. **Never create files inside `apps/web/`** apart from a placeholder README in the first commit. |

---

## 3. Repository layout

```
saarathi/
├─ CLAUDE.md                     # conventions for future Claude Code sessions (you write this)
├─ README.md                     # what Saarathi is, how to run everything, demo script
├─ package.json                  # root: workspace scripts (dev, build, test, typecheck, lint)
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
├─ .gitignore  .editorconfig  .prettierrc  eslint config
├─ docs/
│  ├─ BUILD_PLAN.md              # this brief, moved here in PR #0
│  ├─ PROTOCOL.md                # the website ↔ extension contract, human-readable
│  └─ INTEGRATION.md             # for the website teammate: how to use the client + what to SAY on each event
├─ packages/
│  ├─ protocol/                  # @saarathi/protocol — zod schemas + TS types + constants. Source of truth.
│  └─ extension-client/          # @saarathi/extension-client — tiny SDK + React hook for the website
├─ apps/
│  ├─ extension/                 # the WXT extension (your main work)
│  ├─ test-console/              # tiny Vite page on localhost:5174 to drive the extension without the real website
│  └─ web/                       # RESERVED for teammate's React app — README placeholder only
```

Inside `apps/extension/`:

```
src/  (or WXT's entrypoints/ convention)
├─ entrypoints/
│  ├─ background.ts              # service worker: task router, port manager, agent-tab manager
│  ├─ bridge.content.ts          # runs on website origins; postMessage <-> runtime Port
│  ├─ amazon.content.ts          # runs on amazon.in; executes DOM commands sent by background
│  └─ popup/                     # accessible status UI + kill switch
├─ core/
│  ├─ taskRunner.ts              # one active task, AbortController, timeouts, stage tracking
│  ├─ events.ts                  # helpers to emit progress / needs_user / result / error
│  ├─ tabs.ts                    # agent tab create/reuse, waitForTabReady, focus
│  ├─ wait.ts                    # waitFor(selector|predicate, timeout), no fixed sleeps
│  ├─ safety.ts                  # BLOCKED action list + guardClick()
│  ├─ indicator.ts               # badge + in-page "Saarathi is controlling this tab" banner
│  └─ logger.ts                  # structured logs, ring buffer in chrome.storage.session
├─ transport/
│  ├─ Transport.ts               # interface
│  └─ bridgeTransport.ts         # Port-based implementation (relay transport comes later)
├─ intents/
│  ├─ searchProduct.ts
│  ├─ getProductDetails.ts
│  └─ addToCart.ts
└─ adapters/amazon/
   ├─ urls.ts                    # search URL builder (query, price range, sort, page)
   ├─ selectors.ts               # ALL selectors, each field has an ordered fallback list
   ├─ parseSearch.ts             # (Document|Element) -> RawItem[]
   ├─ parseProduct.ts            # Document -> ProductDetails
   ├─ detect.ts                  # login page, CAPTCHA, no-results, product unavailable
   ├─ relevance.ts               # accessory filtering, variant de-dup
   ├─ rank.ts                    # scoring + reasons
   ├─ summarize.ts               # summary + spokenTitle
   ├─ price.ts                   # "₹49,999.00" -> 49999
   └─ __fixtures__/              # saved HTML for tests
```

Adjust paths to WXT conventions where needed, but keep the module boundaries.

---

## 4. The protocol (PR #1 — the most important file)

Put this in `packages/protocol` as zod schemas with inferred types, plus `docs/PROTOCOL.md`. Version it: `PROTOCOL_VERSION = 1`.

### 4.1 Envelope (every message, both directions)

```ts
{
  source: "saarathi-web" | "saarathi-extension",
  v: 1,                    // protocol version
  id: string,              // uuid of this message
  type: MessageType,
  taskId?: string,         // set for all task.* messages
  ts: number,              // epoch ms
  payload: object
}
```

### 4.2 Website → Extension

| type | payload | notes |
|---|---|---|
| `saarathi.hello` | `{ app: "web" \| "test-console", appVersion }` | Discovery. Extension replies `saarathi.hello_ack`. |
| `saarathi.ping` | `{}` | Reply `saarathi.pong`. |
| `task.start` | `{ intent: Intent }` | Website generates `taskId`. If a task is already running, **cancel it** (emit `task.error {code:"CANCELLED", reason:"superseded"}` for the old one) and start the new one, because voice users change their minds ("actually make it 40k"). |
| `task.cancel` | `{}` | Abort immediately; emit `task.error {code:"CANCELLED"}`. |
| `task.user_response` | `{ requestId, confirmed?: boolean, value?: string }` | Answer to a `task.needs_user`. |

**Intents** (discriminated union on `name`):

```ts
{ name: "search_product",
  query: string,                 // "smartphone", "wireless earphones"
  minPrice?: number, maxPrice?: number,   // INR rupees
  minRating?: number,            // e.g. 4
  brand?: string,
  sort?: "relevance" | "price_low_high" | "price_high_low" | "rating" | "popularity",
  limit?: number,                // default 5, max 10
  maxPages?: number,             // default 2, max 3
  includeSponsored?: boolean,    // default true (penalized in ranking)
  withDetails?: boolean          // default false; if true, fetch details for top 3 in parallel
}
{ name: "get_product_details", asin: string }
{ name: "add_to_cart", asin: string, quantity?: number }   // default 1, max 5
{ name: "get_cart" }                                        // nice-to-have (PR #7 if time)
```

There is **no** buy / checkout / pay intent, and the schema must reject unknown intent names.

### 4.3 Extension → Website

| type | payload |
|---|---|
| `saarathi.hello_ack` | `{ extensionVersion, protocolVersion, capabilities: string[] /* intent names */ }` |
| `saarathi.status` | `{ connected: boolean, busy: boolean, activeTaskId?: string, agentTabOpen: boolean }`. Sent on connect, on change, and when the extension context is invalidated (bridge sends `connected:false` so the website can say "please reload"). |
| `task.ack` | `{ intent }`, sent within 100 ms of `task.start`. |
| `task.progress` | `{ stage: Stage, message: string, pct?: number }`. `message` is a short plain-English sentence the website may speak as-is or rephrase. Emit at every stage change and at least every ~4 s during long stages, so the user never sits in silence. |
| `task.needs_user` | `{ requestId, kind: "confirm_action" \| "login_required" \| "captcha" \| "otp" \| "choose", prompt: string, details?: object, options?: string[], timeoutMs }`. The task pauses until `task.user_response` with the same `requestId`, or the timeout (→ `task.error {code:"USER_TIMEOUT"}`). |
| `task.result` | `{ status: "ok" \| "partial" \| "empty", intent: string, data: SearchResult \| ProductDetails \| CartResult, summary: string }` |
| `task.error` | `{ code: ErrorCode, reason: string /* human-readable, speakable */, stage?: Stage, retryable: boolean }` |

**Stages:** `opening_site`, `searching`, `reading_results`, `reading_more_pages`, `ranking`, `reading_details`, `opening_product`, `awaiting_user`, `adding_to_cart`, `verifying`, `done`.

**ErrorCodes:** `BAD_REQUEST`, `UNSUPPORTED_INTENT`, `CANCELLED`, `TIMEOUT`, `NAVIGATION_FAILED`, `PARSE_FAILED`, `NO_RESULTS`, `LOGIN_REQUIRED`, `CAPTCHA`, `PRODUCT_UNAVAILABLE`, `CART_FAILED`, `BLOCKED_ACTION`, `USER_TIMEOUT`, `USER_DECLINED`, `INTERNAL`.

### 4.4 Data shapes

```ts
Item = {
  asin: string,
  rank: number,                  // 1-based after ranking
  title: string,                 // full Amazon title
  spokenTitle: string,           // short, voice-friendly: "Samsung Galaxy S23 FE 5G, 8 GB, 128 GB"
  price: { amount: number, currency: "INR", display: string } | null,
  mrp?: number, discountPercent?: number,
  rating?: number, reviewCount?: number,
  isSponsored: boolean, isPrime?: boolean,
  delivery?: string,             // "FREE delivery Tomorrow"
  imageAlt?: string,
  url: string,                   // canonical https://www.amazon.in/dp/<ASIN>
  score: number,                 // 0..1
  reasons: string[]              // ["under budget at ₹47,999", "rated 4.4 from 12,300 reviews", "Prime delivery tomorrow"]
}
SearchResult = { query, filters, totalSeen: number, totalAfterFilter: number, pagesRead: number, items: Item[] }
ProductDetails = { asin, title, spokenTitle, price, mrp?, rating?, reviewCount?, availability?: string,
                   inStock: boolean, seller?: string, bullets: string[] /* max 6 */, specs: Record<string,string> /* max 15 */,
                   url }
CartResult = { asin, title, quantity, added: boolean, cartCount?: number, subtotal?: string }
```

`summary` is plain English, at most ~3 sentences, e.g. *"I found 23 phones under ₹50,000. The top pick is the Samsung Galaxy S23 FE at ₹47,999, rated 4.4 from 12,300 reviews. Want me to read all five?"* The website will re-voice it in the user's language, so keep it factual and simple.

---

## 5. What the extension must do (behavior spec)

### 5.1 Connection (bridge)
- `bridge.content.ts` is injected on the website origins defined in **one config constant** (`WEB_APP_MATCHES`): `http://localhost/*`, `http://127.0.0.1/*`, plus a placeholder production origin (with a TODO comment). Re-check `event.origin` at runtime against the same allowlist, require `event.source === window` and `data.source === "saarathi-web"`, and validate with zod. Drop anything else silently (log it).
- The bridge opens a long-lived `chrome.runtime.connect` Port. This also keeps the MV3 service worker alive while the website is open. Handle `Extension context invalidated` / port disconnect: post `saarathi.status {connected:false}` to the page.
- Also set a `<meta name="saarathi-extension" content="<version>">` (or a `data-` attribute on `<html>`) so the website can detect installation synchronously.

### 5.2 Agent tab
- Reuse one "agent tab" on amazon.in per browser session (tab id stored in `chrome.storage.session`). Create it if missing, **in the background (`active:false`)** so the website tab keeps focus and keeps talking. Bring it to the front only when the user must act on it (login/CAPTCHA/OTP).
- `waitForTabReady(tabId)`: `tabs.onUpdated` status `complete` **and** a ping/pong handshake with `amazon.content.ts`, with a timeout.
- Visible indicator while a task runs: action badge ("ON"), plus an injected banner at the top of the Amazon tab: *"Saarathi is working in this tab"*, with `role="status"`. Remove both when idle.

### 5.3 `search_product`
1. Build the URL: `https://www.amazon.in/s?k=<query>&rh=p_36:<min>-<max>&s=<sort>&page=<n>`. Amazon.in's `p_36` price filter is in **paise** (₹ × 100); verify this and **always also filter by price in code**, because Amazon's filter is unreliable. Map our sort values to Amazon's (`relevanceblender`, `price-asc-rank`, `price-desc-rank`, `review-rank`, `exact-aware-popularity-rank`).
2. Navigate the agent tab to page 1 and wait for results with `waitFor`, not sleeps. Then **detect** login, CAPTCHA (`/errors/validateCaptcha`, captcha form), and no results before parsing.
3. Parse result cards: `div[data-component-type="s-search-result"][data-asin]` (skip empty ASINs), with title, price (`.a-price .a-offscreen`, then fallbacks), MRP (`.a-text-price`), rating (`.a-icon-alt` → "4.4 out of 5 stars"), review count (aria-label or `.s-underline-text`), sponsored flag, Prime, delivery text, image alt, and URL normalized to `/dp/<ASIN>`. **Every field has an ordered list of fallback selectors in `selectors.ts`.** A missing field becomes `undefined`, never a crash.
4. **Speed trick:** pages 2–3 are fetched **in parallel** with same-origin `fetch()` from `amazon.content.ts` (cookies included) and parsed with `DOMParser`. Parsers take a `Document | Element`, so the same code handles the live DOM and fetched HTML. Only read further pages if there are fewer than `limit × 2` candidates after filtering.
5. Filter: price within range (drop items without a price), `minRating`, `brand` (case-insensitive in the title), and sponsored if excluded. De-dupe by ASIN and collapse near-identical colour variants (normalized title). In `relevance.ts`, drop **accessories** when the query is a device (phone/smartphone/laptop/tablet/tv/watch…): case, cover, tempered glass, screen protector, charger, cable, adapter, holder, stand, skin, and so on.
6. Rank (`rank.ts`, weights in one exported config object):
   - Bayesian rating: `B = (v/(v+m))·R + (m/(v+m))·C`, with `m = 50`, `C = 3.8`; missing rating means `R = C, v = 0`. `ratingScore = clamp((B − 3)/2, 0, 1)`.
   - `popularity = min(1, log10(v+1)/4)`.
   - `priceFit`: with `maxPrice`, if `p/maxPrice ∈ [0.6, 1]` → 1, falling linearly to 0.5 at 0.3 and staying at 0.5 below that. With no budget → 0.5.
   - `score = 0.5·ratingScore + 0.3·popularity + 0.2·priceFit − (sponsored ? 0.05 : 0)`.
   - Generate `reasons[]` from the facts, e.g. "under budget at ₹47,999", "rated 4.4 from 12,300 reviews", "18% off", "Prime delivery tomorrow".
7. If `withDetails`, fetch and parse the top 3 product pages **in parallel** (same fetch + DOMParser approach) and attach the details.
8. Return `limit` items plus `summary`. Use `status:"partial"` if a stage degraded (e.g. page 2 failed) but there are results, and `"empty"` with a helpful summary if nothing matched ("Nothing under ₹5,000 matched. The cheapest was ₹6,499. Should I raise the budget?").

### 5.4 `get_product_details`
Fetch `/dp/<ASIN>` (parallel-fetch path first, navigating the agent tab as fallback) and parse `#productTitle`, the core price block, `#acrPopover`/`#acrCustomerReviewText`, `#availability`, `#feature-bullets li` (max 6, trimmed), the tech-spec tables (max 15 rows), and seller (`#merchant-info`, `#sellerProfileTriggerId`). Every field uses fallbacks.

### 5.5 `add_to_cart` (strict safety flow)
1. Navigate the agent tab to `/dp/<ASIN>`. Parse title, price and stock. If it's unavailable → `PRODUCT_UNAVAILABLE`.
2. Emit `task.needs_user {kind:"confirm_action", prompt:"Add Samsung Galaxy S23 FE, ₹47,999, quantity 1, to your Amazon cart?", details:{asin,title,price,quantity}, timeoutMs:60000}`.
3. Only when `task.user_response {confirmed:true}` arrives with the **matching `requestId`** for **this task**, set the quantity (if > 1) and click `#add-to-cart-button` via `guardClick`. `confirmed:false` → `USER_DECLINED`. Confirmations are single-use, and a stale or mismatched `requestId` is ignored.
4. Handle interstitials: protection-plan / warranty side sheets → click the "No thanks" / skip button (e.g. `#attachSiNoCoverage`, plus fallbacks). **Never** click anything leading to checkout.
5. Verify: a success message (`#NATC_SMART_WAGON_CONF_MSG_SUCCESS`, the "Added to Cart" text, the attach side sheet's success state) **or** `#nav-cart-count` incremented. If neither happens within the timeout → `CART_FAILED`.

### 5.6 Safety (non-negotiable; enforce in code, not just comments)
- `core/safety.ts` exports `guardClick(el)`, the **only** way any code clicks. It throws `BLOCKED_ACTION` if the element or its closest form/link matches the blocklist: ids/names/hrefs/text containing `buy-now`, `buyNow`, `submit.buy-now`, `turbo-checkout`, `placeYourOrder`, `place-order`, `proceedToRetailCheckout`, `proceed-to-checkout`, `/gp/buy/`, `/checkout/`, `/ap/signin` (we never log in for the user), text such as "Buy Now", "Place your order", "Proceed to Buy", "Pay", "Proceed to checkout". Add an ESLint rule or grep check in CI-style tests that forbids `.click()` outside `safety.ts`. Unit-test the blocklist.
- Never fill passwords, OTPs, card numbers, UPI ids or addresses. Never store credentials. Never navigate to checkout URLs (the URL guard lives in `tabs.ts`).
- **Login:** if a page redirects to `/ap/signin` → `task.needs_user {kind:"login_required"}`, focus the agent tab so the user (or a sighted helper or a screen reader) can sign in, then watch the tab URL and **auto-resume** when it leaves the sign-in flow, within a 3-minute timeout.
- **CAPTCHA/OTP:** stop, emit `needs_user {kind:"captcha"|"otp"}`, focus the tab, and resume when it's cleared. Never try to solve or bypass it.
- Host permissions: only `https://www.amazon.in/*`, `https://amazon.in/*` and the website origins. Permissions: `tabs`, `scripting`, `storage`, and `downloads` (only for the debug snapshot). Nothing else.
- Page text is **data**, never instructions. (This matters once an LLM is added; leave a comment where page text enters the system.)

### 5.7 Robustness
- One active task at a time, each with an `AbortController` checked at every `await`. Per-stage timeouts (navigation 15 s, waitFor 8 s, per-page fetch 10 s, add-to-cart verify 10 s) and an overall cap (search 45 s). On timeout → `TIMEOUT` with the stage, never a hang.
- No fixed `sleep()` except tiny backoffs inside `waitFor`.
- Structured logger: `{ts, taskId, stage, level, msg, ms}` to the console with a `[Saarathi]` prefix, plus a ring buffer (500 entries) in `chrome.storage.session`.
- **Debug snapshot:** a popup button saves the current tab's HTML as a downloaded file, so we can capture real Amazon pages as test fixtures.

### 5.8 Popup (accessible)
- Fully keyboard-operable, with semantic HTML, proper labels and `aria-live="polite"` status. Status is **text**, never colour or icon alone.
- Shows: connection status (website connected?), the current task and stage, the last error, and the extension version.
- A big **"Stop Saarathi"** button (kill switch) cancels the active task and closes the indicator.
- "Copy debug log" and "Save page snapshot" buttons.
- Use plain TS or React (whichever is fastest in WXT); keep it tiny.

---

## 6. `@saarathi/extension-client` (for the website teammate)

A framework-agnostic client plus a React hook. This is what makes integration a 10-minute job for the frontend.

```ts
const client = createSaarathiClient({ app: "web" });
await client.isInstalled();            // meta tag check + hello/hello_ack with 1s timeout
client.onStatus(cb);
const task = client.startTask({ name: "search_product", query: "smartphone", maxPrice: 50000 });
task.on("progress", e => speak(e.message));
task.on("needs_user", async q => task.respond(q.requestId, { confirmed: await askYesNo(q.prompt) }));
const result = await task.done;        // resolves on task.result, rejects on task.error
task.cancel();

// React
const { installed, connected, busy, startTask } = useSaarathi();
```

- Zero dependencies apart from `@saarathi/protocol` (React is a peer dep, only for the hook entry point).
- Write `docs/INTEGRATION.md`: install/load steps, a code example, and a table of **what the website should say** for each event type and error code (e.g. `LOGIN_REQUIRED` → "Amazon wants you to sign in. I've opened the Amazon tab for you."). Write this for a teammate who has never seen the extension.

---

## 7. `apps/test-console` (so we never wait on the website)

A Vite + vanilla TS page on `http://localhost:5174` that uses `@saarathi/extension-client`:
- Shows installed/connected status.
- Preset buttons: "Phones under ₹50k", "Earphones under ₹2k rated 4+", "Laptop under ₹60k with details", plus a free-form intent JSON textarea.
- A live, timestamped event log.
- When `needs_user` arrives, it shows the prompt with **Yes / No** buttons (and a text field for `value`).
- Result rendered as a readable list, with buttons per item for "Details" and "Add to cart" (these send follow-up intents with the ASIN).
- A **"Speak events"** checkbox that uses `speechSynthesis`, so we can feel the voice UX before the real website exists.
- A "Cancel" button.

---

## 8. Testing

- `packages/protocol`: schema tests (valid and invalid messages, and rejection of unknown intents).
- `adapters/amazon`: parser tests against HTML fixtures in `__fixtures__/` (search page, search page with sponsored + accessories, no-results page, CAPTCHA page, sign-in page, product page, out-of-stock product page, add-to-cart success page). First **try** to get real HTML (e.g. `curl` with a desktop browser User-Agent). Amazon often blocks this, so if it does, hand-write realistic fixtures that mirror Amazon's real structure, and add a `docs/FIXTURES.md` note on replacing them with real snapshots via the popup's "Save page snapshot".
- Pure logic: `price.ts` (₹, commas, decimals, ranges like "₹1,299 - ₹1,499", missing), `rank.ts`, `relevance.ts`, `summarize.ts` (spokenTitle shortening: cut at " | ", drop parenthetical clutter after the key variant, ≤ 12 words), `safety.ts` blocklist, URL builder (paise conversion).
- Root scripts: `pnpm typecheck`, `pnpm test`, `pnpm lint`, `pnpm build` must all pass before every PR.
- Optional, if quick: a Playwright smoke script (`pnpm smoke`) that launches Chromium with the built extension loaded (`--load-extension`, headed), opens the test console and runs one search. Don't block PRs on it; Amazon may challenge automated browsers.

---

## 9. Workflow (follow exactly)

### Before PR #0
1. Run `ls -la`, `git status`, `git remote -v`, `gh auth status`, `node -v`, `pnpm -v`.
2. If there is no git repo, run `git init -b main`. If there is **no remote, STOP and ask me for the GitHub repo URL** (don't create one unless I tell you to). My teammate will push the React app to the same repo.
3. If `gh` isn't authenticated, tell me to run `gh auth login`, then wait.

### PR rules
- **One PR per milestone below**, on a branch named `ext/<nn>-<slug>` (e.g. `ext/01-protocol`), branched from an up-to-date `main`.
- Conventional commits, with small logical commits inside each PR.
- Before opening a PR, `pnpm typecheck && pnpm lint && pnpm test && pnpm build` must pass.
- PR description template: **What**, **Why**, **How to test manually** (exact steps: `pnpm build`, `chrome://extensions` → Developer mode → Load unpacked → `apps/extension/.output/chrome-mv3`, open the test console, click X, expect Y), **Protocol changes** (if any), and **Follow-ups / known gaps**.
- After opening a PR: print the PR URL and the manual test steps, then **STOP and wait** for me to say "merged" (or give feedback). Then `git checkout main && git pull` and start the next one. If I say "keep going without waiting", stack the next branch on the previous one and set the PR base accordingly.
- Never force-push to `main`. Never touch `apps/web/` after PR #0.
- If something in this brief turns out to be wrong in practice (e.g. an Amazon selector or URL param), fix it, and note it in the PR under "Deviations from plan".

### Milestones

| PR | Branch | Scope | Done when |
|---|---|---|---|
| #0 | direct commit to `main` (the only direct push) | Monorepo scaffold: pnpm workspace, tsconfig base, eslint/prettier, vitest, `.gitignore`, `README.md`, `CLAUDE.md`, `apps/web/README.md` placeholder ("teammate's React app goes here"), move this brief to `docs/BUILD_PLAN.md` | `pnpm install && pnpm test` works on an empty test suite |
| #1 | `ext/01-protocol` | `packages/protocol` (zod schemas, types, constants, error codes, stages) + `docs/PROTOCOL.md` + tests | Types importable from other packages; tests green |
| #2 | `ext/02-skeleton-bridge` | WXT extension skeleton, `bridge.content.ts`, background port manager + task router with a **mock intent handler** (emits fake progress then a fake result for `search_product`), `packages/extension-client` + React hook, `apps/test-console`, `docs/INTEGRATION.md` | Load unpacked → test console shows "connected" → clicking a preset shows streamed mock progress + result. **Teammate can integrate from here.** |
| #3 | `ext/03-amazon-search` | Agent tab manager, `waitFor`, indicator, URL builder, search parser with fallbacks, `price.ts`, detection (login/captcha/no-results), fixtures + parser tests; real `search_product` returning unranked filtered items | A real Amazon.in search returns structured items in the test console |
| #4 | `ext/04-ranking-results` | Parallel multi-page fetch, relevance/accessory filter, de-dup, ranking, reasons, `spokenTitle`, summary, `status: partial/empty` handling | "Phones under ₹50k" returns 5 sensible phones (no cases or chargers) with reasons + summary in < ~8 s typical |
| #5 | `ext/05-safety-handoffs` | `needs_user` / `user_response` machinery, login/CAPTCHA/OTP handoff with focus + auto-resume, cancel/supersede, per-stage timeouts, `safety.ts` guardClick + checkout URL guard + lint/grep check, logger ring buffer | Cancel works mid-search; sign-in page triggers `login_required` and resumes after sign-in; blocklist tests green |
| #6 | `ext/06-product-details` | `get_product_details` + `withDetails` parallel fetch, product parser + fixtures | Details for an ASIN render in the test console |
| #7 | `ext/07-add-to-cart` | `add_to_cart` with confirmation flow, interstitial handling, verification; `get_cart` if time permits | Yes → item is in the Amazon cart and verified; No → `USER_DECLINED`; nothing ever reaches checkout |
| #8 | `ext/08-popup-polish` | Accessible popup (status, Stop button, debug log, page snapshot), README demo script, final docs pass | Popup fully usable with keyboard + VoiceOver; README has a 2-minute demo script |

---

## 10. Demo script (the end-to-end flow everything must support)

1. Test console (later, the real website) sends `search_product {query:"smartphone", maxPrice:50000}`.
2. Progress streams: opening Amazon → searching → reading results → reading more pages → ranking.
3. Result: 5 phones under ₹50,000, each with `spokenTitle`, price, rating, reasons, plus a summary.
4. `get_product_details` on #2 → bullets + key specs.
5. `add_to_cart` on #2 → `needs_user confirm_action` → "Yes" → added + verified → result with the cart count.
6. Mid-way through another search, "Stop" → `CANCELLED` instantly.
7. If Amazon asks for sign-in or a CAPTCHA, the handoff is spoken and the task resumes after it's resolved.

---

## 11. CLAUDE.md (write this in PR #0)

Keep it short. Include: what Saarathi is (2 lines); repo map; the commands; "protocol package is the source of truth; change it first and bump docs"; the safety rules from §5.6 verbatim; "never edit `apps/web/` (owned by teammate)"; "all Amazon selectors live in `adapters/amazon/selectors.ts` with fallbacks"; "all clicks go through `guardClick`"; the PR workflow from §9.

---

## 12. Things NOT to do
- Don't add a backend, relay server, database or auth. That comes later behind the `Transport` interface.
- Don't add an LLM to the extension yet.
- Don't build Flipkart or other sites, but don't hard-code Amazon outside `adapters/amazon/`.
- Don't use fixed sleeps, don't swallow errors silently, don't leave a task hanging without a terminal `task.result` or `task.error`.
- Don't request broad permissions (`<all_urls>`, `debugger`, `webRequest`, `cookies`).
- Don't create or modify anything in `apps/web/` after the placeholder.

Start now with the **Before PR #0** checks.
