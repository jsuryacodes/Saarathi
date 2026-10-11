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

### Live

- Website: **https://saarathi-voice.vercel.app**. Use desktop Chrome with the Saarathi extension loaded from this repo (`pnpm build`, then Load unpacked), which accepts this origin.
- Backend: **https://saarathi-backend.vercel.app**. FastAPI on Vercel; keys live in the project's env vars only.
- **Redeploy the backend:** run `cd backend && vercel deploy --prod` (`index.py` + `vercel.json`, 300 s limit).
- **Redeploy the website:** `VITE_BACKEND_URL=https://saarathi-backend.vercel.app pnpm --filter @saarathi/web build`, then `vercel deploy --prod` from a copy of `apps/web/dist` linked to the `saarathi-web` project.
- Sessions are in memory. If Vercel starts a fresh instance, the website opens a new session and retries once by itself.

### Talk to it: the voice website

1. **Backend**, from `backend/` with its `.venv` (keys only in `backend/.env`; see `backend/README.md`):
   - Bake the fixed prompts once, **while no backend is running** (the shared Bhashini sandbox can mix up concurrent TTS calls): `python -m scripts.bake_prompts` (about 10 minutes; every WAV is checked with ASR).
   - Then start it: `python -m uvicorn app.main:app --port 8000`.
2. **Extension:** `pnpm build`, then load or reload `apps/extension/.output/chrome-mv3` in `chrome://extensions`.
3. **Website:** `pnpm --filter @saarathi/web dev`, then open http://localhost:5173 in the same Chrome. `VITE_BACKEND_URL` changes the backend URL (a URL, never a key).
4. Press **Start Saarathi** and allow the microphone. Saarathi reads out the shopping modes. Say "one", or tick them and press **Start shopping**.
5. **Talk:**
   - **Push to talk:** hold **Space**, talk, let go.
   - **Hands-free:** mode 2, or Settings → Talk mode. Just talk; talking over Saarathi interrupts it.
   - **Typing:** the "Type instead of speaking" box.
6. **Keys:** **Esc** stops, **R** repeats, **+ / −** change speed, **Y / N** answer, **D** shows Behind the scenes, **?** lists the keys. With a screen reader, add **Alt** (Alt+R…).

`apps/voice` (http://localhost:5176) is a smaller page on the same voice client ([`docs/VOICE.md`](docs/VOICE.md)), and `apps/test-console` drives the extension without voice.

## 2-minute demo script (voice website)

**Setup (before the audience arrives):**

- Backend running with baked prompts, and the extension loaded.
- http://localhost:5173 open in Chrome, sound on.
- Settings → Language → English, so the demo is easy to follow; say "Telugu" later to switch.
- Behind the scenes closed.
- To put the item in a real cart, sign in to Amazon.in in this Chrome.

| Time | Do                                                                                                                            | You should hear / see                                                                                                                                                                                            |
| ---- | ----------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0:00 | "Saarathi lets a blind shopper use Amazon.in by voice, in Telugu, Hindi or English." Press **Start Saarathi**.                | The shopping-mode question; "How do you want to shop?" with three choices.                                                                                                                                       |
| 0:10 | Say **"one"**.                                                                                                                | "Okay…" in the chosen language; the key reads **Hold Space to talk**.                                                                                                                                            |
| 0:15 | Hold Space: **"Show me phones under fifty thousand rupees."** Let go.                                                         | Falling earcon, a soft tick, then "Searching Amazon." · "Reading the results." · "Picking the best options." with the stage track moving. Five phones are listed with price, stars and reasons, and read out.    |
| 0:45 | While it reads, hold Space: **"Tell me more about the second one."**                                                          | It stops at once (talking wins), then "Opening the product page." · "Reading the details." and the details.                                                                                                      |
| 1:05 | Hold Space: **"Add it to my cart."**                                                                                          | "Add …, quantity 1, to your Amazon cart? Please say yes or no." The Yes / No block shows the same item, price and quantity.                                                                                      |
| 1:15 | Press **Y** (or say "yes").                                                                                                   | "Adding it to your cart." · "It is in your cart." · "You now have … in your cart." Say: "Nothing is added without a yes, and checkout is blocked in code."                                                       |
| 1:30 | Press **D**.                                                                                                                  | Behind the scenes: each turn's steps (Bhashini speech to text, Nemotron understanding, Amazon stages, translation, text to speech) with timings, and the English Saarathi thought in beside what the user heard. |
| 1:45 | Hold Space: **"Telugu."** Then: **"పదిహేను వేల లోపు ఫోన్లు చూపించు."**                                                        | Saarathi switches to Telugu; progress and the answer are spoken in Telugu.                                                                                                                                       |
| 1:55 | Wrap up: "One page that listens and speaks, a silent and safe pair of hands on Amazon, and Bhashini doing the language work." |                                                                                                                                                                                                                  |

**Notes:**

- Prices and products are live Amazon.in data and will differ.
- The Bhashini sandbox is shared and sometimes slow. If a step stalls, press **Esc** and ask again.

## Status

Detailed status, remaining tasks and known limitations: **[`backend/docs/EXECUTION_PLAN.md` → Status report](backend/docs/EXECUTION_PLAN.md#status-report-11-oct-2026-0530-ist)**.

- Extension milestones from [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) §9: done (PRs #0–#8).
- Voice backend (`backend/`, PR #9): Bhashini ASR/MT/TTS in Telugu, Hindi and English, NVIDIA Nemotron; live-checked.
- Live voice loop (`packages/voice-client`, `apps/voice` on :5176, PR #10): works end to end with typed requests and a microphone clip.
- Voice website (`apps/web`, W1–W6, see `apps/web/README.md`): built on `@saarathi/voice-client` and the backend.
- Reviews, alternatives, remove from cart, goodbye, Nemotron 3 Super for text, push to talk: merged from `ext/10-cart-remove-talk-key`.
- Not done yet: a person speaking to it in all three languages, the NVDA pass, and the final report, video and slides.
