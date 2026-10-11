# Saarathi: Three-Phase Execution Plan

_Updated 11 Oct 2026, 05:30 IST · LLM: NVIDIA NIM, Nemotron 3 Super (`nvidia/nemotron-3-super-120b-a12b`) for text, Nemotron Nano Omni (`nvidia/nemotron-3-nano-omni-30b-a3b-reasoning`) for images and as the text fallback · Speech: Bhashini / AnuvaadHub sandbox_

**Goal:** a blind user speaks Telugu, Hindi or English. Saarathi detects the language, finds products on Amazon.in, explains them, summarises reviews into pros and cons, recommends similar products, and adds to cart only after a spoken "yes". Every reply is spoken back in the user's language through Bhashini.

**Deadlines:** M2 report and code push at **4:00 AM** · final code, report and video at **11:00 AM** · slides at **11:30 AM**.

Status keys: ✅ done · 🟡 built, needs live check · ❌ not started.

---

## Status report (11 Oct 2026, 05:30 IST)

**Where the code is.** `main` has PRs #0–#12: the extension (#1–#8), the backend (#9), the live voice loop (#10, merged 03:50 IST, before the M2 cut-off), and the teammate's `apps/web` W1 design and W2 shell (#11, #12). Eleven more commits are on the local branch **`ext/09-reviews-similar`**, rebased on that `main`, and the newer work (remove from cart, goodbye, talk key) is on **`ext/10-cart-remove-talk-key`** on top of it; **neither is pushed yet** (pushed only when the owner says "send the PR"). Everything marked _(branch)_ below lives only there.

**Checks on the branch:** `pnpm lint`, `pnpm typecheck` (7 packages), `pnpm test` (242 tests in 23 files), `pnpm build` and backend `pytest` (48 tests) all pass. No keys in the repo (`git grep` check clean).

### Achieved, and how it was checked

| Area | What works | Checked how |
| --- | --- | --- |
| Extension | Search, details, add to cart (with confirmation), cart, sign-in/CAPTCHA hand-off, `guardClick` safety | PRs #3–#8; live searches and product details on Amazon.in this morning. Hand-off and add to cart not re-checked live today |
| Extension: reviews _(branch)_ | `get_reviews`: star histogram, Amazon's "Customers say" summary and topic counts (e.g. 1,083 of 1,383 positive about quality), top 8 reviews, logged out | 2 real fixtures; live on realme Buds T310 (2.6 s) |
| Extension: alternatives _(branch)_ | `get_similar`: breadcrumb category, ±25% of the price, no accessories, no other colour/size of the same model, same kind (no wired earphones or neckbands for wireless earbuds) | Fixture tests; live (3.7 s); the "same kind" rule was added after the live run returned wired EarPods and a neckband |
| Backend turn loop | ASR → Nemotron understanding → commands → extension → reply → MT → TTS; language detect and lock with a spoken confirmation; code-level add-to-cart gate (spoken yes within 90 s) | Offline tests; live typed turns in Hindi and English through the voice page |
| AI: review summary _(branch)_ | Pros, cons and a verdict from the histogram, topic counts and reviews; page text passed as untrusted | Live, asked in Hindi: answer spoken in Hindi **10.6 s** after the question (understand 1.7 s, extension 2.5 s, summary 1.6 s, MT + TTS ~4 s); injection test offline |
| AI: model choice _(branch)_ | Nemotron 3 Super for text (0.7–1.5 s measured), omni for images and as the fallback; the LLM names the transcript it used instead of copying it | Measured live on 5 utterances in te/hi/en; the omni model was hanging (25 s timeouts) at the same time |
| Reliability | NVIDIA 503 bursts retried (4 tries); understanding has a 20 s deadline and is hedged to the other model after 4 s (was 120 s of silence once); MT calls hedged after 1.5 s; first-chunk TTS overlaps MT; spoken budget ("under 2000", "पंद्रह हज़ार से कम", "పదిహేను వేల లోపు") read in code and preferred over the LLM's; bad `sort` dropped | Each found in a live run, fixed, and covered by a test. A Hindi search reply went from 13 s to 4 s |
| Voice client (`packages/voice-client`) | Silero VAD hands-free listening, 16 kHz WAV, greeting loop, barge-in, earcons (also while thinking), chunk prefetch, browser voice when Bhashini audio is over 6 s late, repeat from cached audio, push to talk _(branch)_, spoken microphone errors _(branch)_ | 24 unit tests; live: greeting played, hands-free listening started and detected speech, a push-to-talk clip went mic → Bhashini Hindi ASR (0.8 s) → Nemotron (1.2 s) → spoken Hindi reply |
| Voice page (`apps/voice`, :5176) | Start button, status line, conversation log (Saarathi's lines tagged `lang="te"`/`"hi"`), results as lists/tables/links, typed input, speed, simpler words, fewer options (ageing), sounds, timings panel, Ctrl+Space push to talk _(branch)_ | Used live for every check above |
| Cart: remove _(branch ext/10)_ | `remove_from_cart` behind the same spoken-yes gate as add; "remove the second item" after reading the cart, or "remove it" after adding | Fixture tests on the real cart page (only that row's Delete is clicked; a checkout form is refused); **not yet run live** |
| Goodbye _(branch ext/10)_ | "thank you", "bye", "धन्यवाद", "ధన్యవాదాలు" … end the session in that language, without an LLM call | Offline tests; goodbye audio baked for te/hi/en; **not yet run live** |
| Talk key _(branch ext/10)_ | Mic records only while Space is held (or between two taps); hands-free is opt-in; greeting says how to talk | Unit tests; **not yet run live** |
| Website (`apps/web`, :5173) | Teammate's W2 shell: layout, tokens, state machine, settings dialog, axe-clean screenshots of every state | PRs #11, #12. **Not wired to voice, the extension or the backend yet** (its W3–W5) |

### Still to do before the deadline (11:00 AM final, 11:30 AM slides; feature freeze 9:30 AM)

| # | Task | Owner | Why it matters |
| --- | --- | --- | --- |
| 1 | Send the PR for `ext/09-reviews-similar` and merge it | extension/backend | Reviews, alternatives, the model switch and the microphone fixes are not on `main` until then |
| 2 | **Speak to it with a real microphone in Telugu, Hindi and English**: search → details → reviews → add to cart ("yes") → cart. Record the 3 runs | team | Phase 1 step 11. So far only typed turns and room noise went through the mic path |
| 3 | Voice in `apps/web` (W3–W5): import `@saarathi/voice-client` (`docs/VOICE.md`) or decide that the demo uses `apps/voice` | web | The website judges see has no voice yet |
| 4 | Final deliverables: `deliverables/final_report.pdf` (≤ 3 pages), MIT `LICENSE`, ≤ 4-minute captioned demo video, code zip, slides | team | None of these exist in the repo yet. The M2 PDF (Phase 1 step 12) was not written either |
| 5 | Add to cart by voice, live, once (it changes a real cart: use a test account or empty it after) | team | Never run by voice end to end; the gate and auto-confirm are covered only by tests |
| 6 | NVDA walkthrough of the voice page (and of `apps/web` once it has voice) | team | Accessibility is 25% of the score; no screen-reader pass has been done |
| 7 | Graceful-failure drill (Phase 2 step 10): Wi-Fi off, backend down, extension disabled, nonsense speech, CAPTCHA | team | Only the NVIDIA-hung and session-lost paths ran live; the rest only in tests |
| 8 | Compare by voice, live ("compare the first and second") | team | Backend and table rendering exist; never run live |
| 9 | Restart the dev servers and reload the extension before the demo (`chrome://extensions` → reload) | demo | A long-running dev server lost the voice detector files once; a stale extension build hid new features once |

### Known limitations to cover (or say out loud in the demo)

| Limitation | Effect | Mitigation now / next step |
| --- | --- | --- |
| `/api/respond` waits for every sentence's translation | When the Bhashini MT is congested the first word can take 20 s (seen once: two sentences took 13 s each even with hedging) | Next: return chunk 1 first and translate the rest while it plays (contract change) |
| Bhashini TTS is slow and serves one request at a time | 5–10 s per Telugu/Hindi chunk; long answers have pauses; once 24.7 s for one English sentence | Short spoken answers, prefetch 2 ahead, browser voice after 6 s when it has the language (usually English only) |
| Hindi MT transliterates brand names | "iQOO Z10 Lite" became "iquo z10 lit" | Next: keep brand/model words out of MT |
| NVIDIA free endpoint is unreliable | The omni model hung for minutes; 503 bursts | Super first, omni fallback, deadline + hedge; "connection is slow" is spoken at worst ~24 s |
| Hands-free listening reacts to any nearby speech | In a noisy room it started a search by itself | Built, not yet live-tested _(branch `ext/10-cart-remove-talk-key`)_: the microphone now records only while Space is held (or between two taps); hands-free listening is an opt-in setting |
| Language lock can be set by noise | A noisy first turn can lock the wrong language | Say "English" / "తెలుగు" / "हिंदी" / "change language" |
| Not built: product photo / size chart description | Backend endpoint exists; the extension doesn't return image URLs and no client calls it | Phase 2 step 6, if time |
| Not built in the UI: text size control, visual flash for the hearing mode, offering modes automatically | Settings exist for speed, simpler words and fewer options only | Phase 2 steps 8–9 |
| Telugu and Hindi fixed prompts not proof-read by a native speaker | Possible awkward phrasing | Ask a native speaker before recording |
| Sessions live in memory | A backend restart forgets the language and last results | The client opens a new session by itself; restart before the demo, not during |
| Amazon markup changes | Parsers can break | Selector fallbacks, fixtures, debug snapshot in the popup |
| From the extension review (not fixed) | Uneven spoken titles ("Dell 15, 16 GB" drops processor and storage), storage variants can take top-5 slots, the `superseded` error reason isn't a sentence | Small fixes after the PR |

---

## 0. Where we are

| Part                                                                                                                         | Status                                                                                                    |
| ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Chrome extension (`apps/extension`): `search_product`, `get_product_details`, `add_to_cart`, `get_cart`, safety guard, CAPTCHA/sign-in hand-off | ✅ Done                                                                                     |
| `packages/protocol`, `packages/extension-client`, test console, fixtures                                                     | ✅ Done                                                                                                   |
| **Backend (`backend/`)**: Bhashini ASR/MT/TTS/OCR, NVIDIA LLM, turn loop, language detect and lock, confirm gate, analysis endpoints | ✅ Built and **live-checked**; latency and reliability fixes from live runs; 48 offline tests _(branch)_. OCR not live-checked |
| Voice loop (`packages/voice-client`, `apps/voice` :5176)                                                                     | ✅ Built and used live (typed turns, mic clip, hands-free start); 🟡 not yet spoken to by a person in all 3 languages |
| Website (`apps/web` :5173, teammate)                                                                                         | 🟡 W2 shell merged (#11, #12); voice, extension and backend wiring are its W3–W5 |
| Extension `get_reviews`, `get_similar`                                                                                       | ✅ Built and live-checked _(branch, not pushed)_                                                          |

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
| 2   | **Tune Nemotron speed.** Time `llm_understand` in the `log`; set `LLM_REASONING_BUDGET` to 512 or lower if a turn takes over 4 s | `backend/.env` | Median `llm_understand` < 3 s with valid JSON | ✅ thinking off; omni 4–5 s, **Nemotron 3 Super 0.7–1.5 s** (now the text model, _(branch)_). See BACKEND.md §3 |
| 3   | **Bake prompts.** Run `python -m scripts.bake_prompts`; copy `baked_audio/` to `apps/web/public/audio/` | `backend/scripts` | 21 WAVs (7 prompts × 3 languages) play offline | ✅ 21/21 baked in `backend/baked_audio/`; the backend serves them at `GET /audio/<lang>/<key>.wav` (no copy needed) |
| 4   | **Align the protocol.** Command and param names match `packages/protocol` | `backend/app/services/agent.py` | `search_product {query, maxPrice, …}` with no nulls; covered by `test_search_command_matches_the_protocol` | ✅ |
| 5   | **Allow the web app to reach the extension.** | `apps/extension/src/config.ts` | Already works: the bridge content script accepts `http://localhost/*` and `http://127.0.0.1/*` on **any port** (`WEB_APP_MATCHES`). No `externally_connectable` change needed. Add the production origin there before deploying | ✅ |
| 6   | **Audio capture.** Use `@ricky0123/vad-web` `MicVAD` → `onSpeechEnd(Float32Array 16 kHz)` → `utils.encodeWAV` → Blob. Hard cap at 18 s | `apps/web/src/audio/capture.ts` | A spoken sentence gives a WAV under 1 MB that plays back | 🟡 `voice-client/listener.ts` (Silero v5, 16-bit WAV, 18 s cap) + push to talk _(branch)_; live: listening starts, a mic clip reached ASR. A person speaking each language: still to do |
| 7   | **Login, then greeting loop.** The Login click unlocks audio and calls `POST /api/session`. Play greetings te → hi → en with 5 s of listening after each, for 2 cycles, then `dormant`. Speech stops playback (barge-in) | `apps/web/src/audio/greeter.ts` | Silence: about 45 s of greetings, then the dormant prompt. Talking mid-greeting stops the audio | 🟡 `voice-client/agent.ts` `start()` + `greet()`; greeting played live; barge-in covered by tests only; prompts served by the backend at `/audio` |
| 8   | **Turn loop.** Wire `/api/understand` → extension → `/api/respond` exactly as in `BACKEND.md` §5 (including `extension_error` and the `confirm_action` auto-answer) | `apps/web/src/turn.ts` | Saying "phone under 15000" in Telugu reads back results in Telugu | 🟡 `voice-client/agent.ts`; live end to end with typed Hindi and English (search, reviews); by voice in Telugu: still to do |
| 9   | **Player.** Play chunk audio in order with `playbackRate`, caption every chunk, and use `speechSynthesis` when `audio_url` is null | `apps/web/src/audio/player.ts` | Captions match the audio; a forced TTS failure still speaks | ✅ `voice-client/player.ts` + chunk prefetch (2 ahead) + browser-speech fallback |
| 10  | **Minimal accessible shell.** `<h1>`, a large Talk button, a language switcher, a `role="log"` transcript, a `role="status"` line, and a pipeline log panel showing each `log` stage with its ms | `apps/web/src/App.tsx` | NVDA reaches every control with Tab; judges can see the Bhashini and NVIDIA calls | 🟡 `apps/voice` (Start button, status, log, results, settings, timings panel); NVDA pass still to do |
| 11  | **3-language test.** Run search → details → add (yes) → cart in te, hi and en | team | 3 complete runs recorded | ❌ not done yet (status report task 2) |
| 12  | **M2 report and push.** Write `deliverables/M2.pdf` (2 pages: approach changes, experiments with measured latencies, testing progress, remaining plan), push to `main`, and record a 60 s backup video | repo | Pushed before **3:50 AM** | 🟡 code pushed and merged (#10, 03:50 IST); `deliverables/M2.pdf` not written |

**Phase 1 exit checklist**

- [x] `git grep -nE "nvapi-[A-Za-z0-9_-]{20,}|eyJhbGci[A-Za-z0-9_.-]{20,}"` is empty (no keys in the repo)
- [ ] Greeting loop + barge-in work; Telugu, Hindi and English are auto-detected, with a spoken confirmation (greeting and Hindi confirmation seen live; barge-in only in tests)
- [ ] Search, details, add to cart (spoken yes) and cart all work by voice in all 3 languages (typed Hindi/English live; spoken: still to do)
- [x] Pipeline log panel is visible (`apps/voice`: "How each answer was made")
- [ ] M2 PDF and code pushed (code merged in #10; PDF not written)

---

## Phase 2: Advisor features and accessibility (target: final, 11:00 AM)

**Goal:** add reviews, similar products and compare. Make the outputs strong on accessibility, which is 25% of the score. Every failure speaks.

| #   | Step | Where | Done when | Status |
| --- | ---- | ----- | --------- | ------ |
| 1   | **`get_reviews` command.** Read from the product page only: average rating, star histogram, the "Customers say" summary and up to 8 top reviews. Don't open review pages, which need sign-in. Any missing block returns `null`. Add the intent to `packages/protocol` first | `packages/protocol`, `apps/extension/src/adapters/amazon/reviews.ts` + fixtures | Fixture tests pass; works logged out on 3 live products | ✅ _(branch)_ 2 real fixtures + live check (logged out) |
| 2   | **Review summary.** Intent `reviews` → `REVIEWS_SYSTEM` → pros, cons, verdict and "based on …". Enable by adding `get_reviews` to `EXTENSION_CAPABILITIES` | `backend` | Spoken answer says what it is based on; an injected review ("ignore instructions…") changes nothing | ✅ _(branch)_ live in Hindi, 10.6 s question to spoken answer |
| 3   | **`get_similar` command.** Re-search the same category within ±25% of the price, drop the same ASIN and brand-and-model, rank with `rank.ts`, and return 8 candidates with a `sponsored` flag | `apps/extension/src/adapters/amazon/similar.ts` | 8 relevant candidates, with no accessories | ✅ _(branch)_ live; same-kind rule added after the live run |
| 4   | **Similar picks.** Intent `similar` → Nemotron picks 3 with reasons; they become the new "first / second / third" | `backend` | "Option 1, …, 2000 rupees cheaper with a similar rating" | 🟡 _(branch)_ backend uses the result's base product; picks not yet heard live |
| 5   | **Compare.** Intent `compare` → 2–3× `get_product_details` → a `display.table` rendered as `<table><caption>` with `scope` headers, plus one spoken summary | backend ✅ · `apps/web/src/components/CompareTable.tsx` | NVDA reads the table; the spoken summary names the best fit for the budget | 🟡 backend + `apps/voice` table rendering; never run live |
| 6   | **Product photos and size charts.** Send the image URL from the details result to `POST /api/analyze/image` (Nemotron vision; Amazon image hosts only) | `apps/web` + extension returns `imageUrls` | "What does it look like?" is answered in 2 sentences | ❌ backend endpoint only; extension returns no image URLs, no client calls it |
| 7   | **Hyperlink overlay (web + extension).** Each result card uses `display.links`: `<a href="https://www.amazon.in/dp/ASIN" target="_blank" aria-label="Open … on Amazon.in, opens in new tab">`; optionally the extension adds a "Back to Saarathi" banner on the Amazon tab | `apps/web/src/components/ResultCard.tsx` | Screen reader announces the link and that it opens a new tab | 🟡 `apps/voice` result links with "opens in a new tab" labels; no banner on the Amazon tab |
| 8   | **Accessibility pass.** Speed control (0.75–1.3×), text size (100–200%), "explain simpler" (button + voice), captions setting, keyboard shortcuts (Ctrl+Space talk, Esc stop, R repeat), skip link, real headings and lists | `apps/web` | Keyboard-only + NVDA walkthrough passes; Lighthouse accessibility audit has no critical issues | 🟡 `apps/voice`: speed, simpler words, skip link, headings and lists, Esc, Ctrl+Space push to talk, Repeat button; no text-size control; no NVDA or Lighthouse pass yet |
| 9   | **Two extra conditions.** **Ageing:** 0.9× speed, simpler words, 3 options per turn (`mode.ageing`), offer to repeat. **Hearing:** captions-first, visual flash or vibration, typed input (`/api/understand` with `text`). **Inference:** after 2 "repeat" requests, offer the ageing mode; typing instead of speaking offers the hearing mode. Always ask first | `apps/web/src/profile/modes.ts` | Both modes are offered aloud and switch when accepted | 🟡 ageing (0.9×, 3 options) and typed input in `apps/voice`; no visual flash, no automatic offer of modes |
| 10  | **Graceful-failure drill.** Force each case once: wrong token (MT), offline, nonsense speech, extension disabled, CAPTCHA | all | Each case gets a spoken, sensible response | 🟡 live: NVIDIA hung (spoken "connection is slow"), backend restarted mid-session (new session opened by itself); backend down, Wi-Fi off, extension disabled, nonsense speech, CAPTCHA: tests only |
| 11  | **Final deliverables.** README (setup only), MIT LICENSE, `deliverables/final_report.pdf` (≤ 3 pages), a ≤ 4-minute captioned demo video on Drive ("anyone with link"), code zip, and slides | repo | Pushed by **10:45 AM**; slides submitted by 11:30 AM | ❌ README done; no LICENSE, report, video, zip or slides in the repo yet |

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
| Nemotron reasoning is slow | Measured: thinking on 18–103 s. Thinking is off by default; Nemotron 3 Super for text (0.7–1.5 s); search and cart replies are code templates; code budget parser |
| NVIDIA free endpoint hangs or returns 503 | Seen live: the omni model hung for minutes, 503 bursts. Two-model chain, 4 tries on 503, 20 s deadline, hedge to the other model after 4 s |
| Nemotron misreads Telugu or Hindi | Test 10 real utterances per language in Phase 1 step 2; the typed-text fallback still works; the visible `normalized_query_en` makes errors obvious |
| Shared sandbox slow or down | Language lock (1 ASR call per turn), TTS one at a time + `tts: "first"` (audio starts ~3 s after a reply), baked prompts, browser-speech fallback, backup video |
| Sandbox response shapes differ from our guess | Confirmed live for ASR/MT/TTS; tolerant lookup stays for OCR |
| MT mistranslates shop words | Found live: "cart" → car (Hindi), "matches" → cricket (Telugu), sentences reordered. Fixed wording + one sentence per MT call (BACKEND.md §6) |
| AI hears its own voice | Echo cancellation, higher voice-detection threshold while audio plays, headphones in the demo |
| Autoplay blocked | Start all audio from the Login click |
| Amazon review markup or sign-in wall changes | Product-page-only extraction, optional blocks, existing sign-in hand-off |
| Unwanted cart action | Code-level confirmation gate in the backend + extension's own confirm + `guardClick()` |
| Key leak | `backend/.env` only, `.gitignore`, `SecretStr`, `git grep` before every push; rotate any key that was ever pasted into chat |
