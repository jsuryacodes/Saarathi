# Saarathi: Three-Phase Execution Plan

_Updated 11 Oct 2026 · LLM: NVIDIA NIM `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` · Speech: Bhashini / AnuvaadHub sandbox_

**Goal:** a blind user speaks Telugu, Hindi or English. Saarathi detects the language, finds products on Amazon.in, explains them, summarises reviews into pros and cons, recommends similar products, and adds to cart only after a spoken "yes". Every reply is spoken back in the user's language through Bhashini.

**Deadlines:** M2 report and code push at **4:00 AM** · final code, report and video at **11:00 AM** · slides at **11:30 AM**.

Status keys: ✅ done · 🟡 built, needs live check · ❌ not started.

---

## 0. Where we are

| Part                                                                                                                         | Status                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Chrome extension (`apps/extension`): `search_product`, `get_product_details`, `add_to_cart`, `get_cart`, safety guard, CAPTCHA/sign-in hand-off | ✅ Done                                                                                     |
| `packages/protocol`, `packages/extension-client`, test console, fixtures                                                     | ✅ Done                                                                                                   |
| **Backend (`backend/`)**: Bhashini ASR/MT/TTS/OCR, NVIDIA LLM, turn loop, language detect and lock, confirm gate, analysis endpoints | ✅ Built and **live-checked** (2026-10-11): all outside APIs OK, tuned for speed, 32 offline tests  |
| Voice website (`apps/web`)                                                                                                   | 🟡 Voice loop built as `packages/voice-client` + working page `apps/voice` (:5176); `apps/web` can adopt it |
| Extension `get_reviews`, `get_similar`                                                                                       | ❌ Phase 2                                                                                                |

### Final architecture

```
apps/web (voice UI) ──► backend/ (keys, Bhashini, NVIDIA LLM) ──► Bhashini sandbox + NVIDIA NIM
      │  ▲
      ▼  │ commands / results
apps/extension (browses Amazon.in in the same Chrome)
```

### Flow of one turn

1. Speech: the web app's voice detection captures a WAV clip.
2. The web app sends it to `POST /api/understand`.
3. Bhashini ASR runs. On the first turn all three language models run; once the language is locked, only that one runs.
4. Nemotron reads the transcripts, picks the language, writes the English query and returns the intent as JSON.
5. The backend returns extension commands, or a ready reply.
6. The extension runs the commands on Amazon.in.
7. The web app sends the results to `POST /api/respond`.
8. Nemotron cleans and analyses the data and writes short English sentences.
9. Bhashini MT translates them (English → Telugu or Hindi).
10. Bhashini TTS speaks them, in chunks.
11. The web app plays the audio and shows captions.

**Reverse translation:** the sandbox has no Telugu→English or Hindi→English model, so step 4 uses Nemotron to read the Telugu or Hindi text directly. If you register for public Bhashini ULCA/Dhruva and it lists those pairs, add the translation before step 4 behind a flag.

---

## Phase 1: Voice core end to end (target: M2, 4:00 AM)

**Goal:** speak in any of the three languages → hear search results → details → add to cart after "yes" → hear the cart. All of it goes speech to speech through Bhashini, and the LLM comes from NVIDIA.

| #   | Step | Where | Done when | Status |
| --- | ---- | ----- | --------- | ------ |
| 1   | **Backend live check.** Fill the two keys in `backend/.env` (the 9 model IDs are already there), run `pytest`, then `python -m scripts.smoke_live sample.wav --raw` with one clip each in te, hi and en | `backend/` | All MT/TTS/ASR/LLM lines print `OK`. If a field name is wrong, the error lists the keys it saw: fix the key lists in `clients/bhashini.py` | ✅ all OK live (still to try: a real mic clip per language) |
| 2   | **Tune Nemotron speed.** Time `llm_understand` in the `log`; set `LLM_REASONING_BUDGET` to 512 or lower if a turn takes over 4 s | `backend/.env` | Median `llm_understand` < 3 s with valid JSON | ✅ thinking off: 4–5 s (the hosted endpoint's floor); thinking on was 18–103 s. See BACKEND.md §3 |
| 3   | **Bake prompts.** Run `python -m scripts.bake_prompts`; copy `baked_audio/` to `apps/web/public/audio/` | `backend/scripts` | 21 WAVs (7 prompts × 3 languages) play offline | 🟡 21/21 baked in `backend/baked_audio/` (2–10 s each); copy to `apps/web/public/audio/` is for the web teammate |
| 4   | **Align the protocol.** Command and param names match `packages/protocol` | `backend/app/services/agent.py` | `search_product {query, maxPrice, …}` with no nulls; covered by `test_search_command_matches_the_protocol` | ✅ |
| 5   | **Allow the web app to reach the extension.** | `apps/extension/src/config.ts` | Already works: the bridge content script accepts `http://localhost/*` and `http://127.0.0.1/*` on **any port** (`WEB_APP_MATCHES`). No `externally_connectable` change needed. Add the production origin there before deploying | ✅ |
| 6   | **Audio capture.** Use `@ricky0123/vad-web` `MicVAD` → `onSpeechEnd(Float32Array 16 kHz)` → `utils.encodeWAV` → Blob. Hard cap at 18 s | `apps/web/src/audio/capture.ts` | A spoken sentence gives a WAV under 1 MB that plays back | 🟡 `voice-client/listener.ts` (Silero v5, 16-bit WAV, 18 s cap); needs a real-mic check per language |
| 7   | **Login, then greeting loop.** The Login click unlocks audio and calls `POST /api/session`. Play greetings te → hi → en with 5 s of listening after each, for 2 cycles, then `dormant`. Speech stops playback (barge-in) | `apps/web/src/audio/greeter.ts` | Silence: about 45 s of greetings, then the dormant prompt. Talking mid-greeting stops the audio | 🟡 `voice-client/agent.ts` `start()` + `greet()`, barge-in; prompts served by the backend at `/audio` |
| 8   | **Turn loop.** Wire `/api/understand` → extension → `/api/respond` exactly as in `BACKEND.md` §5 (including `extension_error` and the `confirm_action` auto-answer) | `apps/web/src/turn.ts` | Saying "phone under 15000" in Telugu reads back results in Telugu | 🟡 `voice-client/agent.ts`; typed Hindi search ran live end to end (2026-10-11) |
| 9   | **Player.** Play chunk audio in order with `playbackRate`, caption every chunk, and use `speechSynthesis` when `audio_url` is null | `apps/web/src/audio/player.ts` | Captions match the audio; a forced TTS failure still speaks | ✅ `voice-client/player.ts` + chunk prefetch (2 ahead) + browser-speech fallback |
| 10  | **Minimal accessible shell.** `<h1>`, a large Talk button, a language switcher, a `role="log"` transcript, a `role="status"` line, and a pipeline log panel showing each `log` stage with its ms | `apps/web/src/App.tsx` | NVDA reaches every control with Tab; judges can see the Bhashini and NVIDIA calls | 🟡 `apps/voice` (Start button, status, log, results, settings, timings panel); NVDA pass still to do |
| 11  | **3-language test.** Run search → details → add (yes) → cart in te, hi and en | team | 3 complete runs recorded | ❌ |
| 12  | **M2 report and push.** Write `deliverables/M2.pdf` (2 pages: approach changes, experiments with measured latencies, testing progress, remaining plan), push to `main`, and record a 60 s backup video | repo | Pushed before **3:50 AM** | ❌ |

**Phase 1 exit checklist**

- [ ] `git grep -nE "nvapi-[A-Za-z0-9_-]{20,}|eyJhbGci[A-Za-z0-9_.-]{20,}"` is empty (no keys in the repo)
- [ ] Greeting loop + barge-in work; Telugu, Hindi and English are auto-detected, with a spoken confirmation
- [ ] Search, details, add to cart (spoken yes) and cart all work by voice in all 3 languages
- [ ] Pipeline log panel is visible
- [ ] M2 PDF and code pushed

---

## Phase 2: Advisor features and accessibility (target: final, 11:00 AM)

**Goal:** add reviews, similar products and compare. Make the outputs strong on accessibility, which is 25% of the score. Every failure speaks.

| #   | Step | Where | Done when | Status |
| --- | ---- | ----- | --------- | ------ |
| 1   | **`get_reviews` command.** Read from the product page only: average rating, star histogram, the "Customers say" summary and up to 8 top reviews. Don't open review pages, which need sign-in. Any missing block returns `null`. Add the intent to `packages/protocol` first | `packages/protocol`, `apps/extension/src/adapters/amazon/reviews.ts` + fixtures | Fixture tests pass; works logged out on 3 live products | 🟡 `parseReviews.ts` + 2 real fixtures (histogram, Customers say + topics, 8 reviews); live check pending |
| 2   | **Review summary.** Intent `reviews` → `REVIEWS_SYSTEM` → pros, cons, verdict and "based on …". Enable by adding `get_reviews` to `EXTENSION_CAPABILITIES` | `backend` | Spoken answer says what it is based on; an injected review ("ignore instructions…") changes nothing | 🟡 enabled by default; aspect counts added to the prompt |
| 3   | **`get_similar` command.** Re-search the same category within ±25% of the price, drop the same ASIN and brand-and-model, rank with `rank.ts`, and return 8 candidates with a `sponsored` flag | `apps/extension/src/adapters/amazon/similar.ts` | 8 relevant candidates, with no accessories | 🟡 `similar.ts` (breadcrumb category, ±25%, no variants or accessories); live check pending |
| 4   | **Similar picks.** Intent `similar` → Nemotron picks 3 with reasons; they become the new "first / second / third" | `backend` | "Option 1, …, 2000 rupees cheaper with a similar rating" | 🟡 base product comes from the result |
| 5   | **Compare.** Intent `compare` → 2–3× `get_product_details` → a `display.table` rendered as `<table><caption>` with `scope` headers, plus one spoken summary | backend ✅ · `apps/web/src/components/CompareTable.tsx` | NVDA reads the table; the spoken summary names the best fit for the budget | 🟡 backend done |
| 6   | **Product photos and size charts.** Send the image URL from the details result to `POST /api/analyze/image` (Nemotron vision; Amazon image hosts only) | `apps/web` + extension returns `imageUrls` | "What does it look like?" is answered in 2 sentences | 🟡 backend done |
| 7   | **Hyperlink overlay (web + extension).** Each result card uses `display.links`: `<a href="https://www.amazon.in/dp/ASIN" target="_blank" aria-label="Open … on Amazon.in, opens in new tab">`; optionally the extension adds a "Back to Saarathi" banner on the Amazon tab | `apps/web/src/components/ResultCard.tsx` | Screen reader announces the link and that it opens a new tab | 🟡 links in API |
| 8   | **Accessibility pass.** Speed control (0.75–1.3×), text size (100–200%), "explain simpler" (button + voice), captions setting, keyboard shortcuts (Ctrl+Space talk, Esc stop, R repeat), skip link, real headings and lists | `apps/web` | Keyboard-only + NVDA walkthrough passes; Lighthouse accessibility audit has no critical issues | ❌ (voice side of speed / simpler / repeat is in the backend) |
| 9   | **Two extra conditions.** **Ageing:** 0.9× speed, simpler words, 3 options per turn (`mode.ageing`), offer to repeat. **Hearing:** captions-first, visual flash or vibration, typed input (`/api/understand` with `text`). **Inference:** after 2 "repeat" requests, offer the ageing mode; typing instead of speaking offers the hearing mode. Always ask first | `apps/web/src/profile/modes.ts` | Both modes are offered aloud and switch when accepted | 🟡 backend modes ready |
| 10  | **Graceful-failure drill.** Force each case once: wrong token (MT), offline, nonsense speech, extension disabled, CAPTCHA | all | Each case gets a spoken, sensible response | 🟡 backend paths tested offline |
| 11  | **Final deliverables.** README (setup only), MIT LICENSE, `deliverables/final_report.pdf` (≤ 3 pages), a ≤ 4-minute captioned demo video on Drive ("anyone with link"), code zip, and slides | repo | Pushed by **10:45 AM**; slides submitted by 11:30 AM | ❌ |

**Feature freeze at 9:30 AM.** After that, only fix bugs and record.

**Demo script (about 4 minutes):**

1. Raw Amazon page vs. Saarathi's spoken and structured view.
2. A judge speaks a request in Hindi or Telugu.
3. Reviews: pros and cons.
4. Three alternatives.
5. Compare two products.
6. Add to cart with a spoken "yes".
7. "Explain simpler" and a speed change.
8. A forced failure: Wi-Fi off.
9. CAPTCHA hand-off.
10. NVDA running throughout.

---

## Phase 3: PWA / mobile and validation (after the hackathon)

**Goal:** the same voice experience on Android, where Chrome has no extensions.

| #   | Step | Done when |
| --- | ---- | --------- |
| 1   | Move the Amazon parsers into `packages/amazon-core` so the extension and a server can share them | Fixture tests pass from the new package |
| 2   | **Browse service:** a Python Playwright worker inside `backend/` exposing `search`, `details`, `reviews` and `similar` with the same protocol shapes (check Amazon's terms first; consider official product APIs) | Results match the extension for 5 queries |
| 3   | **PWA:** manifest + service worker that pre-caches baked audio, the app shell and the VAD model | Installs on Android; greeting works offline |
| 4   | **Redirect instead of overlay:** on mobile, "open" or "add to cart" says "Opening Amazon, tap Add to Cart" and goes to `amazon.in/dp/ASIN`. Saarathi never handles the user's Amazon sign-in | A TalkBack user completes add to cart on a real phone |
| 5   | **Low-bandwidth mode:** text-first replies, only the first 2 chunks spoken unless asked, ASR for the locked language only | Usable on the "Slow 3G" network profile |
| 6   | **Optional on-device language ID** (VoxLingua107 ECAPA, ONNX) to pick the ASR model before calling it | Matches the 3-ASR result at one-third of the calls |
| 7   | **Real-user study:** 5 visually impaired participants, 3 tasks, SUS questionnaire, in all 3 languages | Findings written up; top 5 issues fixed |

---

## Risks and mitigations

| Risk | Mitigation |
| ---- | ---------- |
| Nemotron reasoning is slow | Measured: thinking on 18–103 s. Thinking is off by default (4–5 s); search and cart replies are code templates; code budget parser |
| Nemotron misreads Telugu or Hindi | Test 10 real utterances per language in Phase 1 step 2; the typed-text fallback still works; the visible `normalized_query_en` makes errors obvious |
| Shared sandbox slow or down | Language lock (1 ASR call per turn), TTS one at a time + `tts: "first"` (audio starts ~3 s after a reply), baked prompts, browser-speech fallback, backup video |
| Sandbox response shapes differ from our guess | Confirmed live for ASR/MT/TTS; tolerant lookup stays for OCR |
| MT mistranslates shop words | Found live: "cart" → car (Hindi), "matches" → cricket (Telugu), sentences reordered. Fixed wording + one sentence per MT call (BACKEND.md §6) |
| AI hears its own voice | Echo cancellation, higher voice-detection threshold while audio plays, headphones in the demo |
| Autoplay blocked | Start all audio from the Login click |
| Amazon review markup or sign-in wall changes | Product-page-only extraction, optional blocks, existing sign-in hand-off |
| Unwanted cart action | Code-level confirmation gate in the backend + extension's own confirm + `guardClick()` |
| Key leak | `backend/.env` only, `.gitignore`, `SecretStr`, `git grep` before every push; rotate any key that was ever pasted into chat |
