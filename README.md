# Saarathi

A voice-first assistant that lets blind and low-vision users shop and browse by talking and listening.

- **Website** (`apps/web/`, React, owned by a teammate) listens, understands, and speaks.
- **Chrome extension** (`apps/extension/`) is the hands and eyes: it receives a structured task from the website, browses Amazon.in in the same Chrome, streams progress, and returns structured results. It never speaks or listens itself.
- **Mobile app**: later.

The website and extension talk directly in the same browser (no server). The contract lives in [`packages/protocol`](packages/protocol) and is documented in [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## What the extension can do

| Intent                | What happens                                                                                                                                      |
| --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| `search_product`      | Searches Amazon.in (pages 2–3 in parallel when needed), filters by budget/rating/brand, drops accessories, ranks, returns the top 5 with reasons. |
| `get_product_details` | Price, stock, rating, seller, key features and specs for one product.                                                                             |
| `add_to_cart`         | Asks the user to confirm, adds it, declines protection-plan offers, verifies the cart. Never checks out.                                          |
| `get_cart`            | Reads the cart back.                                                                                                                              |
| `get_reviews`         | What buyers say: star breakdown, Amazon's "Customers say" summary and topics (828 of 1,122 positive about quality), top 8 reviews.                |
| `get_similar`         | Alternatives: the same kind of product within ±25% of the price, ranked, never the same model in another colour or size.                          |
| `remove_from_cart`    | Asks the user to confirm, removes the product from the cart, verifies it's gone. Never touches checkout.                                          |

Safety is enforced in code: every click goes through `guardClick` (no Buy Now / checkout / pay / sign-in, ever), every navigation through a URL guard, and sign-in, OTP and CAPTCHA pages are handed to the user, never filled in.

## Repo map

| Path                        | What                                                              |
| --------------------------- | ----------------------------------------------------------------- |
| `packages/protocol`         | `@saarathi/protocol`: zod schemas + types. Source of truth.       |
| `packages/extension-client` | `@saarathi/extension-client`: SDK + React hook for the website    |
| `packages/voice-client`     | `@saarathi/voice-client`: mic + VAD + turn loop + spoken replies  |
| `apps/voice`                | Accessible voice page on `localhost:5176` (built on voice-client) |
| `apps/extension`            | The WXT (Manifest V3) Chrome extension                            |
| `apps/test-console`         | Vite page on `localhost:5174` to drive the extension              |
| `apps/web`                  | Teammate's React website (reserved)                               |
| `backend/`                  | FastAPI: Bhashini speech + NVIDIA LLM, holds the API keys         |
| `docs/`                     | Build plan, protocol, integration guide, fixtures                 |

## Setup

Requires Node 22.12+ and pnpm (`corepack enable` if missing).

```sh
pnpm install
pnpm test        # vitest
pnpm typecheck   # tsc in every package
pnpm lint        # eslint + prettier --check
pnpm build       # builds every package/app
pnpm smoke       # optional: built extension + test console + one live search in Chromium
```

`pnpm smoke` needs a Chromium that still accepts `--load-extension` (Google Chrome stable doesn't): run `pnpm exec playwright-core install chromium` once, or set `CHROME_PATH` to Chromium / Chrome for Testing. `HEADED=1` shows the window.

## Run it

1. `pnpm build`
2. `chrome://extensions` → Developer mode → **Load unpacked** → `apps/extension/.output/chrome-mv3`. Pin the Saarathi icon.
3. `pnpm --filter @saarathi/test-console dev` and open http://localhost:5174. The status line should say "connected".
4. Click a preset and watch the event log. Tick **Speak events** to hear it.

After changing extension code: rebuild, click reload on the extension card, then reload the test console tab. (`pnpm dev` also works: it builds `apps/extension/.output/chrome-mv3-dev` with hot reload and starts the test console.)

The toolbar **popup** shows the connection, the running task and the last error, and has **Stop Saarathi** (cancels everything), **Copy debug log** and **Save page snapshot** (current Amazon page as HTML, for test fixtures; see [`docs/FIXTURES.md`](docs/FIXTURES.md)). It works fully from the keyboard and with VoiceOver.

Website integration: [`docs/INTEGRATION.md`](docs/INTEGRATION.md).

### Talk to it (voice)

With the extension loaded and the backend running (`backend/README.md`), run `pnpm --filter @saarathi/voice dev`, open http://localhost:5176, press **Start Saarathi**, allow the microphone and talk in Telugu, Hindi or English. Details: [`docs/VOICE.md`](docs/VOICE.md).

## 2-minute demo script

Setup (before the audience arrives): extension loaded and pinned, test console open at http://localhost:5174 with **Speak events** ticked, an Amazon.in tab not needed (the extension opens its own), sound on. Signed in to Amazon.in in this Chrome if you want the item to land in your real cart.

| Time | Do                                                                                                                                                                                | You should hear / see                                                                                                                                                                                                                                                 |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 | Say: "A blind user asks for a really good phone under ₹50,000." Click **Phones under ₹50k**.                                                                                      | "Opening Amazon." · "Searching Amazon for smartphone under ₹50,000." An Amazon tab opens **in the background** with a green "Saarathi is working in this tab" bar; the toolbar badge shows **ON**.                                                                    |
| 0:05 |                                                                                                                                                                                   | "Reading 16 results." · "Picking the best options." · "I found 16 matches for smartphone under ₹50,000. The top pick is the OnePlus Nord CE6 Lite, 8 GB, 256 GB at ₹32,999, rated 4.3 from 707 reviews. Want me to read all five?" Five phones, no cases or chargers. |
| 0:25 | Point at the reasons under each phone: "under budget at …", "rated … from … reviews", "11% off". Say: "Ranked by a Bayesian rating, popularity and budget fit, not Amazon's ads." |                                                                                                                                                                                                                                                                       |
| 0:35 | Say: "Tell me more about the second one." Click **Details for #2**.                                                                                                               | "The Motorola G57 Power 5G, 8 GB, 128 GB costs ₹… and is in stock. It's rated 4.2 from 1,248 reviews. Want me to read the key features?" Bullets and specs appear. About 2 seconds; the Amazon tab didn't even move.                                                  |
| 0:55 | Say: "Add it to my cart." Click **Add to cart** (or **Add #2 to cart**).                                                                                                          | The extension opens the product and **asks**: "Add Motorola G57 Power 5G, 8 GB, 128 GB, ₹…, quantity 1, to your Amazon cart?" Say: "Nothing happens until the user says yes."                                                                                         |
| 1:05 | Click **Yes**.                                                                                                                                                                    | "Adding it to your cart." · "Done. I added the Motorola G57 Power 5G… to your cart. You now have 1 item in your cart." The Amazon tab shows "Added to cart". Say: "It never goes near checkout: Buy Now and Place Order are blocked in code."                         |
| 1:25 | Say: "Users change their minds." Click **Laptop under ₹60k with details**, then press **Stop Saarathi** in the toolbar popup (or **Cancel** in the console) a second later.       | "Okay, stopped." (`CANCELLED`) instantly; the badge and banner disappear.                                                                                                                                                                                             |
| 1:40 | If Amazon shows a sign-in page or a security check at any point:                                                                                                                  | "Amazon wants you to sign in. I've opened the Amazon tab for you…" The Amazon tab comes to the front; after signing in, the task carries on by itself and focus returns to the console.                                                                               |
| 1:50 | Wrap up: "The website does the talking and listening; the extension is a silent, safe pair of hands. Next: the real voice website on top of the same SDK."                        |                                                                                                                                                                                                                                                                       |

Prices, counts and products are live Amazon.in data and will differ from the quotes above.

## Status

Detailed status, remaining tasks and known limitations: **[`backend/docs/EXECUTION_PLAN.md` → Status report](backend/docs/EXECUTION_PLAN.md#status-report-11-oct-2026-0530-ist)**.

- Extension milestones from [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) §9: done (PRs #0–#8).
- Voice backend (`backend/`, PR #9): Bhashini ASR/MT/TTS in Telugu, Hindi and English, NVIDIA Nemotron; live-checked.
- Live voice loop (`packages/voice-client`, `apps/voice` on :5176, PR #10): works end to end with typed requests and a microphone clip.
- Website (`apps/web`, teammate, PRs #11–#12): design and shell; voice and extension wiring next.
- Reviews, alternatives, Nemotron 3 Super for text, push to talk: built and live-checked on branch `ext/09-reviews-similar`, not merged yet.
- Not done yet: a person speaking to it in all three languages, the NVDA pass, and the final report, video and slides.
