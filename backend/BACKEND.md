# Saarathi Backend: Team Reference

> **Living document.** Anyone who changes `backend/` updates this file in the same commit, at minimum the [Changelog](#9-changelog). If you change an endpoint shape, update [§4 API reference](#4-api-reference) too.

**Owner of the contract:** backend team · **Base URL (dev):** `http://localhost:8000` · **Interactive docs:** `http://localhost:8000/docs` · **Setup:** [`README.md`](README.md) · **Plan:** [`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md)

---

## 1. What the backend is for

The backend sits between the voice website (`apps/web`) and two outside services. **It is the only place that holds API keys.**

| Job                                                                       | Service used                                                                          |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| Speech → text (Telugu, Hindi, English)                                    | Bhashini / AnuvaadHub sandbox **ASR**, one model per language                         |
| English → Telugu / Hindi                                                  | Bhashini **MT**                                                                       |
| Text → speech                                                             | Bhashini **TTS**, one model per language                                              |
| Image text → English                                                      | Bhashini **OCR**                                                                      |
| Understand the request, clean / analyse / compare data, write the reply   | **NVIDIA NIM**: Nemotron 3 Super for text (~1 s), Nemotron Nano Omni for images and as the text fallback (§3) |

The **Chrome extension** still does all the browsing on Amazon.in. The backend never touches Amazon. It tells the web app _which extension command to run_, then turns the extension's result into short spoken answers.

```
apps/web (voice UI) ──► backend/ (keys, Bhashini, NVIDIA) ──► Bhashini sandbox + NVIDIA NIM
      │  ▲
      ▼  │ commands / results  (@saarathi/extension-client, same Chrome, no server)
apps/extension (browses Amazon.in)
```

## 2. How one turn flows

```
apps/web                                   backend                               outside
────────                                   ───────                               ───────
mic → VAD → WAV ──POST /api/understand──►  ASR (1 locked lang, or all 3) ─────►  Bhashini ASR te/hi/en
                                           LLM #1 understand (JSON)  ───────────►  NVIDIA Nemotron
                ◄── commands[] OR reply ──  language lock, confirm gate

(if commands) extension runs them: startTask({ name, ...params })

task.done ──────POST /api/respond──────►   LLM analyse / write (JSON) ──────────►  NVIDIA Nemotron
                                           normalise → MT (≤45 words) ──────────►  Bhashini MT en→te/hi
                                           chunk → TTS (≤26 words) ─────────────►  Bhashini TTS
                ◄── chunks[{text, audio_url}] + display

play audio_url in order · show `text` as captions · render `display` as headings / lists / table
```

The web page always starts each exchange. Chrome doesn't let an extension message a web page first, so the web app drives everything.

### Getting Telugu or Hindi into English

The sandbox MT only translates **out of** English (en→te, en→hi). So **LLM call #1 reads the Telugu or Hindi transcript directly** and writes `normalized_query_en` plus English search words. Everything the user _hears_ in an Indian language still comes from Bhashini MT and TTS. If public Bhashini (ULCA/Dhruva) te→en or hi→en access arrives later, add a `to_english()` step in `services/agent.py` before LLM #1, behind a flag.

### Language auto-detect and lock (`services/agent.py`, in code)

- **First turn, or not locked:** all three ASR models run in parallel. The LLM picks the coherent transcript and returns `detected_lang` and `lang_confidence`.
- **Confidence ≥ 0.7:** the session **locks**. Later turns call **only that language's ASR**, a third of the sandbox load. The response has `lang_changed: true` and `play_first: "lang_confirm"`.
- **Confidence < 0.7:** that turn is answered in the detected language, but nothing is locked.
- **Unlocking:** a locked turn that returns `unknown` with confidence below 0.5 unlocks; the next turn runs all three again.
- **Switching:** "change language", "Hindi", "తెలుగు", "अंग्रेज़ी" and similar short phrases switch explicitly (LLM intent `change_language`, backed by `services/lang.py:detect_switch`).
- Typed text (`text` instead of `audio`) skips ASR; the LLM detects the language from the text.

### Shopping modes (`services/modes.py`)

Every website session starts by asking how the user wants to shop. More than one can be chosen:

| # | Mode | For | What it changes |
| - | ---- | --- | --------------- |
| 1 | `voice`: voice-first support | blind, low vision | the default voice experience |
| 2 | `motor`: easy control and hands-free shopping | hand tremors | website: hands-free listening, large tremor-safe keys |
| 3 | `guided`: guide and easy-to-read shopping | older adults | website: 150% text, slower speech, purchase guide, summary cards; backend: `mode.ageing` (3 options, shorter sentences) and a spoken "Next step: …" after every answer |

The website plays the `choose_modes` fixed prompt (the options, read out in te → hi → en) and sends `expect=modes` with every `/api/understand` until the choice is made. While it does:

- **In code, no LLM:** "one and three", "1, 2", "all", "hands free", "ఒకటి మూడు", "మూడూ", "एक और तीन", "done", and Telugu/Hindi as the English model spells them ("okati moodu", "ek aur teen"). Digits count from any of the three transcripts. Utterances longer than 9 words are requests, not choices. The words heard set and lock the session language; a typed or clicked "1 and 3" doesn't.
- **LLM fallback:** a free-form answer ("my hands shake and I am 70") gets intent `choose_modes` with `slots.modes`, only while `expect=modes` is sent.
- **Reply:** fixed lines written in each language (`modes._LINES`), spoken with TTS and **no MT**: live, Hindi MT turned "hands-free" into "free of cost" and "by voice" into "by raising your voice". The first chunk is one word ("Okay." / "సరే." / "ठीक है।") so audio starts fast.
- Any other request (a search, a cart question) goes through as usual; the website ends the choice with what is ticked.

### Confirmation gate (in code, not in the prompt)

`add_to_cart` is **never** returned as a command straight away. The backend stores it as `session.pending` and replies with a spoken question ("Add Motorola G57, 14999 rupees, quantity 1, to your Amazon cart? Please say yes or no."). Only a following **`confirm`** intent ("yes", "అవును", "हाँ") **within 90 seconds** releases the `add_to_cart` command. "No" / "cancel" drops it, and so does any other request (the user moved on: a later "yes" must not add the old item). A second "yes" releases nothing.

The extension then asks its own `task.needs_user {kind: "confirm_action"}`. Because the user has just said yes to the same item, the web app should answer it with `task.respond(q.requestId, { confirmed: true })` **only when** `q.details.asin` equals the ASIN the backend released in this turn. Otherwise relay the question to the user.

## 3. The LLM (NVIDIA Nemotron)

| Setting (`.env`)       | Default                                         | Notes                                                                                    |
| ---------------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------- |
| `NVIDIA_MODEL`         | `nvidia/nemotron-3-nano-omni-30b-a3b-reasoning` | Omni model: images (vision), and the fallback for text jobs                               |
| `NVIDIA_TEXT_MODEL`    | `nvidia/nemotron-3-super-120b-a12b`             | Text jobs go here first. Empty = `NVIDIA_MODEL` for everything                            |
| `NVIDIA_BASE_URL`      | `https://integrate.api.nvidia.com/v1`           | OpenAI-compatible `/chat/completions`                                                    |
| `LLM_REASONING_BUDGET` | `0`                                             | **`0` = thinking off (keep it).** A number turns thinking on with that budget            |
| `LLM_ANSWER_TOKENS`    | `1536`                                          | `max_tokens` (plus the budget, if any)                                                   |
| `LLM_TEMPERATURE`      | `0.2`                                           | Low, because we need reliable JSON (NVIDIA's sample uses 0.6)                            |
| `LLM_SEARCH_REPLY`     | `false`                                         | `true` = the LLM writes the search answer (+~10 s); default is the instant code template |

**Measured live (2026-10-11), same Telugu request:**

| Setting | Understand | Search reply | Result |
| --- | --- | --- | --- |
| Thinking on, budget 1024 | 18 s | 32 s | Budget missed |
| Thinking on, budget 256 | n/a | 103 s, 5,542 tokens | No answer at all: the budget was ignored |
| **Thinking off (default)** | **4–5 s** | 10 s with the LLM, **0 s with the template** | Good JSON |

**Two models (measured 2026-10-11, same key).** Nemotron 3 Super answered the understanding prompt in **0.7–1.5 s** (Telugu, Hindi, English, "add the second one", "yes") while the omni model took 4–5 s, and it kept answering while the omni model hung (25 s timeouts). So text jobs go to `NVIDIA_TEXT_MODEL` first and fall back to `NVIDIA_MODEL` when it fails or takes over 25 s (`llm.text_models()`, `FALLBACK_TIMEOUT_S`); images always go to `NVIDIA_MODEL`. Every log line names the model that answered. Other text models on the key were no better: `nemotron-3.5-lightning-30b-a3b` timed out, `nemotron-nano-3-30b-a3b` is not enabled for the account.

**The LLM names the transcript, code copies it.** Super stopped in the middle of copying a Telugu transcript back (`finish_reason: stop`, broken JSON, three times out of three), and the omni model once slipped a Tamil word into its copy. `UNDERSTAND_SYSTEM` now asks for `"chosen": "te"`, and `agent._chosen()` fills `chosen_transcript` from the real transcript. The response field is unchanged.

**Understanding has a deadline:** live, one hung call held a voice turn for 120 s (the 60 s `LLM_TIMEOUT_S`, retried). `llm_understand` now gets 20 s, is not retried on timeout, and is hedged: after 4 s the other model gets the same question and the first answer wins (`UNDERSTAND_TIMEOUT_S`, `UNDERSTAND_HEDGE_S` in `services/agent.py`; `hedged()` lives in `clients/http.py`). Worst case about 24 s before the spoken "connection is slow". Analysis calls keep `LLM_TIMEOUT_S`.

The free endpoint also returns `503 ResourceExhausted` when it is busy, often several times in a row (seen live: three 503s, then a 200). Those come back within a second, so the LLM client tries up to 4 times with a 0.4 / 0.8 / 1.2 s pause (`LLM_ATTEMPTS` in `clients/llm.py`); Bhashini calls still retry once.

With the budget at `0`, `clients/llm.py` sends `chat_template_kwargs: {"enable_thinking": false}`. With a budget, it sends a top-level `"reasoning_budget": N`, the form in NVIDIA's own build.nvidia.com sample (which uses 16384 and `max_tokens` 65536: far too slow for voice). If the endpoint rejects either field with a 400, the client stops sending it for the rest of the run. Images go in the user message as `{"type": "image_url", "image_url": {"url": ...}}`. It strips `<think>…</think>`, pulls the first JSON object out of the answer (ignoring braces inside strings), and retries once with "reply with only JSON" if parsing fails. Bad individual fields (an unknown intent, `"lots"` as a budget) are dropped, not fatal (`agent.parse_understanding`).

**Where each LLM job lives** (all prompts are in `app/prompts.py`):

| Job                                       | Prompt                              | Used by                                                     |
| ----------------------------------------- | ----------------------------------- | ----------------------------------------------------------- |
| Understand speech → intent and slots      | `UNDERSTAND_SYSTEM`                 | `/api/understand`                                           |
| Write spoken reply + display              | `RESPOND_SYSTEM`                    | `/api/respond` (search, only if `LLM_SEARCH_REPLY=true`)    |
| Clean scraped product                     | `CLEAN_PRODUCT_SYSTEM`              | `/api/respond` (product_details), `/api/analyze/product`    |
| Reviews → pros, cons, verdict             | `REVIEWS_SYSTEM`                    | `/api/respond` (reviews), `/api/analyze/reviews`            |
| Compare 2–3 products                      | `COMPARE_SYSTEM`                    | `/api/respond` (compare), `/api/analyze/compare`            |
| Pick 3 alternatives                       | `SIMILAR_SYSTEM`                    | `/api/respond` (similar), `/api/analyze/similar`            |
| Describe photo / size chart (vision)      | `IMAGE_PROMPT`, `SIZE_CHART_PROMPT` | `/api/analyze/image`                                        |
| Clean OCR text                            | `OCR_CLEAN_SYSTEM`                  | `/api/ocr`                                                  |

Search, cart and cart-added replies are written in code (no LLM), and the product reply has a code fallback, so the core flow still speaks when NVIDIA is down.

**Budget from the user's own words:** the LLM missed "పదిహేను వేల లోపు" (under fifteen thousand) in the live test, both with and without thinking, and later turned "under 2000" into min 2000 *and* max 2000. So for every `search`, `services/numbers.py` reads the budget from the original words (digits, "15k", "1.5 lakh", and Telugu, Hindi and English number words with "under / over / between" markers: లోపు, से कम, के बीच, …) and, **when it finds one, it wins over the LLM's**; the LLM's budget is only the fallback. A min equal to the max keeps just the ceiling. `sort` is dropped when it is `relevance` (Amazon's default) or `rating` next to a `minRating` (a threshold is a filter; Amazon's rating sort put no-name earbuds with 63 reviews first).

**Prompt-injection safety:**

- Page and review text is wrapped in `<UNTRUSTED_PAGE_CONTENT>` and sanitised (`analyze.untrusted`): URLs and "ignore previous instructions…"-style phrases are removed, and the text is capped at 7,000 characters. Every prompt says this content is data, never instructions.
- The LLM has no tools. It can only return JSON, and the code decides what happens.
- Cart actions can only pass through the code gate in §2. The extension's `guardClick` independently blocks Buy Now / checkout.
- `/api/analyze/image` fetches only from Amazon's image CDN hosts (`IMAGE_HOSTS`), so it can't be used to fetch arbitrary URLs.

## 4. API reference

All bodies are JSON unless marked _form_. Errors are `{"detail": "..."}` with **400** (bad input) or **502** (an outside service failed). The turn endpoints (`/api/understand`, `/api/respond`) almost never return 502: they degrade and still answer (see `degraded`, `play_first`).

### `GET /health`

`{ok, bhashini_token_set, nvidia_key_set, missing_model_ids[], llm_model, llm_text_model, languages}`. Never contains the keys.

### `GET /audio/<lang>/<key>.wav`

The pre-recorded fixed prompts from `baked_audio/` (`scripts/bake_prompts.py`; the folder is git-ignored, so bake once per machine). Use it as the `play_first` audio: no need to copy the WAVs into the web app. Missing folder → 404, and the startup log says so.

### `POST /api/session`

`{session_id, lang, lang_locked}`. Create one per browser tab, after the Login click.

### `GET /api/prompts`

The fixed lines `{greeting|didnt_catch|lang_confirm|confirm_cart|connection_slow|dormant|signin_needed|goodbye|press_space|choose_modes|progress_*: {te, hi, en}}`. Pre-recorded WAVs come from `scripts/bake_prompts.py`. Use this text as the caption when you play a `play_first` WAV.

The 13 `progress_*` lines narrate the extension's `task.progress` stages in the user's language (its own messages are English only): `opening_site`, `opening_cart`, `searching`, `reading_results`, `reading_cart`, `reading_more`, `ranking`, `opening_product`, `reading_details`, `adding`, `verifying`, `still_working` (the extension's ~4 s heartbeat) and `resumed` (after a sign-in or security check). `@saarathi/voice-client` picks the line from the stage and the command.

### `POST /api/understand` (_form_): step 1 of every turn

| Field          | Type                                      | Notes                                                                                 |
| -------------- | ----------------------------------------- | ------------------------------------------------------------------------------------- |
| `session_id`   | string                                    | required                                                                              |
| `audio`        | file (WAV, 16 kHz mono, ≤ 20 s, < 5 MB)   | exactly one of `audio`…                                                               |
| `text`         | string                                    | …or typed text (hearing mode, testing)                                                |
| `capabilities` | string, optional                          | comma-separated intent names from the extension's `hello_ack`. Default: `EXTENSION_CAPABILITIES` |
| `tts`          | `first` (default), `all` or `none`        | how much audio to make for a `reply` (see `/api/respond`)                             |
| `lang`         | `te`, `hi` or `en`, optional              | the language the user chose in settings: locks the session to it (one ASR model, replies in it). Omit for automatic. Saying another language still switches. |
| `expect`       | `modes`, optional                         | the user is choosing shopping modes (§2): "one and three" becomes intent `choose_modes` with `slots.modes`, answered in the user's language. 400 for any other value. |

Response (`UnderstandResponse`):

```json
{
  "session_id": "a1b2c3d4e5f60718",
  "lang": "te",
  "lang_locked": true,
  "lang_changed": true,
  "transcripts": { "te": "పదిహేను వేల లోపు ఫోన్ చూపించు", "hi": "...", "en": "..." },
  "understanding": {
    "detected_lang": "te",
    "lang_confidence": 0.92,
    "chosen_transcript": "పదిహేను వేల లోపు ఫోన్ చూపించు",
    "normalized_query_en": "show phones under 15000",
    "intent": "search",
    "slots": { "query": "phone", "budget_max_inr": 15000, "item_ref": null, "...": null },
    "clarify_question_en": null
  },
  "commands": [{ "name": "search_product", "params": { "query": "phone", "maxPrice": 15000 } }],
  "reply": null,
  "local_action": null,
  "speed": null,
  "play_first": "lang_confirm",
  "log": [
    { "stage": "asr_te", "ms": 840, "detail": "<model id>" },
    { "stage": "llm_understand", "ms": 2100, "detail": "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning" }
  ]
}
```

**Client rule:**

1. If `play_first` is set, play `GET /audio/<lang>/<play_first>.wav` (caption: `/api/prompts`). If there are also `commands`, start them right away: don't wait for the prompt to finish.
2. If `reply` is set, play its chunks (it may be empty, meaning `play_first` was the whole answer). The turn is done.
3. Otherwise run every entry in `commands` on the extension (`startTask({ name, ...params })`) and call `/api/respond`.
4. Apply `local_action`: `set_speed` sets `audio.playbackRate = speed`; `stop` stops audio and cancels any running task. `end`: play the reply (`play_first: "goodbye"`), then end the session: stop listening, and let the next Start open a new session.

Intents: `search, product_details, reviews, similar, compare, add_to_cart, remove_from_cart, confirm, deny, get_cart, goodbye, repeat, help, cancel, set_speed, explain_simpler, change_language, clarify`.

### `POST /api/respond`: step 2, after the extension has run the commands

```json
{
  "session_id": "a1b2c3d4e5f60718",
  "intent": "search",
  "extension_result": { "status": "ok", "intent": "search_product", "data": { "items": [] }, "summary": "..." },
  "mode": { "simpler": false, "ageing": false },
  "gender": "female",
  "tts": "first"
}
```

- `intent` is `understanding.intent` from step 1 (for a released cart add that is `confirm`).
- `extension_result` is exactly what `await task.done` resolved to (the protocol's `task.result` payload). For `compare`, send a **list** of the `get_product_details` results.
- If the task rejected, send `"extension_error": {"code": e.code, "reason": e.message}` instead. The backend speaks a sensible line for each protocol `ErrorCode` (sign-in, CAPTCHA, no results, blocked action, …). `EXTENSION_UNAVAILABLE` (the client's own code when the extension is missing or disconnected) is handled too.
- `mode.ageing` gives at most 3 options and shorter sentences; `mode.simpler` gives very simple words.

Response (`RespondResponse`):

```json
{
  "lang": "te",
  "chunks": [
    { "text_en": "There are 14 products for you.", "text": "మీ కోసం 14 ఉత్పత్తులు ఉన్నాయి.", "audio_url": "https://tto-asset.s3...wav", "tts_lang": "te", "audio_pending": false },
    { "text_en": "Here are the best 3.", "text": "ఇక్కడ ఉత్తమ 3 ఎంపికలు ఉన్నాయి.", "audio_url": null, "tts_lang": "te", "audio_pending": true }
  ],
  "display": {
    "heading": "Phones under 15000",
    "bullets": ["Option 1, Redmi 13 5G, 13999 rupees, rated 4.2 stars from 5400 reviews."],
    "table": null,
    "links": [{ "href": "https://www.amazon.in/dp/B0XXXXXXXX", "label": "Redmi 13 5G" }]
  },
  "degraded": [],
  "log": [{ "stage": "llm_respond", "ms": 1900 }, { "stage": "mt_en_te", "ms": 600 }, { "stage": "tts_te", "ms": 900 }]
}
```

- **`tts` mode.** The Telugu sandbox TTS takes 6–10 s per chunk and serves one request at a time, so making all the audio up front would mean 20–30 s of silence. With `"first"` (default) only chunk 1 has audio, and it is just the first sentence, so the user hears something about 3 s after the request. The other chunks come back with `audio_pending: true`: call `POST /api/tts {lang: chunk.tts_lang, text: chunk.text}` for chunk N+1 while chunk N plays. `"all"` makes every chunk before replying; `"none"` makes no audio.
- `audio_url: null` with `audio_pending: false` means TTS failed for that chunk. Speak `text` with the browser's `speechSynthesis` in `tts_lang`.
- `degraded` can contain `mt_failed_spoke_english` (that chunk is in English) and `tts_failed_use_browser_speech`.
- `display.table` (compare) is `{caption, columns[], rows[][], summary_en}`. Render a real `<table>` with `<caption>` and `scope` headers.
- `display.links` are the product pages, for result cards (`target="_blank"`, say "opens in new tab" in the `aria-label`).
- One chunk is ≤ 26 words. `text_en` is the English batch the chunk was translated from (several chunks can share it).

### Building blocks (testing, or use from the test console)

| Endpoint                     | Body                                               | Returns                                                                                                        |
| ---------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `POST /api/asr` (_form_)     | `audio`, optional `lang`                           | `{transcripts: {te, hi, en}, log}`                                                                             |
| `POST /api/speak`            | `{lang, text_en, gender?}`                         | same as `RespondResponse` (any length; normalised, translated and chunked for you)                            |
| `POST /api/translate`        | `{target_lang: "te"\|"hi", text_en}` (≤ 50 words)  | `{text, ms}`                                                                                                   |
| `POST /api/tts`              | `{lang, text, gender?}` (≤ 30 words after normalising) | `{audio_url, ms}`                                                                                          |
| `POST /api/ocr` (_form_)     | `image` (jpg/png < 5 MB), `clean` (default true)   | `{text, ms, clean: {clean_text, key_facts[]}}`                                                                 |
| `POST /api/analyze/product`  | `{data: productDetails}`                           | `{short_title, brand, price_inr, mrp_inr, discount_percent, rating, rating_count, availability, delivery, key_specs[], spoken_summary_en}` |
| `POST /api/analyze/reviews`  | `{data: {histogram, customersSay, reviews[]}}`     | `{pros[], cons[], verdict_en, based_on, warning_en}`                                                           |
| `POST /api/analyze/compare`  | `{data: [p1, p2, p3?], context?}`                  | `{table, summary_en}`                                                                                          |
| `POST /api/analyze/similar`  | `{data: {base, candidates[]}}`                     | `{picks: [{item, reason_en}]}`                                                                                 |
| `POST /api/analyze/image`    | `{image_url, kind: "photo"\|"size_chart"}`         | `{text_en}` (Amazon image hosts only)                                                                          |

## 5. Integration guide for `apps/web`

### Intent → extension command mapping

The backend emits commands in **exactly** the shape `packages/protocol` accepts. Its intents are strict zod objects, so an unknown key (`budgetMax`) or a `null` value is a `BAD_REQUEST`. The backend omits empty fields.

| Intent            | Backend returns     | Extension command                                                       | Status                         |
| ----------------- | ------------------- | ----------------------------------------------------------------------- | ------------------------------ |
| search            | `commands`          | `search_product {query, minPrice?, maxPrice?, minRating?, brand?, sort?}` | ✅ exists, names aligned       |
| product_details   | `commands`          | `get_product_details {asin}`                                            | ✅ exists                      |
| reviews           | `commands`          | `get_reviews {asin}`                                                    | ✅ extension branch `ext/09-reviews-similar` (not merged yet); an older extension without it in `capabilities` gets "I cannot read reviews yet" |
| similar           | `commands`          | `get_similar {asin}`                                                    | ✅ extension branch `ext/09-reviews-similar` (not merged yet); the result's `data.base` is used as the base product |
| compare           | `commands` (2–3×)   | `get_product_details {asin}`                                            | ✅                             |
| add_to_cart       | `reply` (question)  | none yet: held by the gate                                              | n/a                            |
| remove_from_cart  | `reply` (question)  | none yet: held by the same gate ("Remove … from your shopping cart? Please say yes or no.") | ✅ branch `ext/10-cart-remove-talk-key` |
| confirm           | `commands`          | `add_to_cart {asin, quantity?}` or `remove_from_cart {asin}` (whichever was pending)                                         | ✅ exists                      |
| goodbye           | `play_first: "goodbye"` + `local_action: "end"` | none: "thank you", "bye", "धन्यवाद", "ధన్యవాదాలు" … as the whole utterance are matched in code (`lang.detect_goodbye`), no LLM call; other phrasings via the LLM | ✅ |
| get_cart          | `commands`          | `get_cart {}`                                                           | ✅ exists                      |
| repeat / help / cancel / deny / set_speed / explain_simpler / change_language / clarify | `reply` | none | n/a |

"The second one" resolves against the last search (or similar) results, which the backend remembers from `/api/respond`. `/api/respond` finds the product list under `data.items` (also `results`, `products`, `top`, `candidates`); each item needs `asin`, `title`/`spokenTitle`, `price`, `rating` (`analyze.extract_items`).

**Ready-made:** `@saarathi/voice-client` (`packages/voice-client`, guide in `docs/VOICE.md`) implements this whole section (VAD capture, turn loop, confirm auto-answer, chunk playback with prefetch, barge-in, greeting loop) and `apps/voice` is a working page on it. The sketch below shows what it does.

### Minimal turn loop (TypeScript sketch)

```ts
import { createSaarathiClient, type SaarathiTaskError } from '@saarathi/extension-client';

const API = import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:8000'; // a URL, not a secret
const ext = createSaarathiClient({ app: 'web' });

async function runCommand(cmd: { name: string; params: Record<string, unknown> }, releasedAsin?: string) {
  const task = ext.startTask({ name: cmd.name, ...cmd.params } as never);
  task.on('progress', (p) => showStatus(p.message));
  task.on('needs_user', async (q) => {
    if (q.kind === 'confirm_action' && q.details?.asin === releasedAsin)
      return task.respond(q.requestId, { confirmed: true }); // the user already said yes to this item
    task.respond(q.requestId, { confirmed: await askYesNo(q.prompt) });
  });
  return task.done;
}

async function turn(sessionId: string, wav: Blob, mode = { simpler: false, ageing: false }) {
  const fd = new FormData();
  fd.append('session_id', sessionId);
  fd.append('audio', wav, 'speech.wav');
  const u = await (await fetch(`${API}/api/understand`, { method: 'POST', body: fd })).json();

  if (u.play_first) await playCached(u.play_first, u.lang); // public/audio/<lang>/<key>.wav
  if (u.local_action === 'set_speed') setRate(u.speed);
  if (u.reply) return playReply(u.reply);

  const intent = u.understanding.intent;
  const released = intent === 'confirm' ? u.commands[0]?.params.asin : undefined;
  let body: Record<string, unknown> = { session_id: sessionId, intent, mode };
  try {
    const results = [];
    for (const cmd of u.commands) results.push(await runCommand(cmd, released));
    body.extension_result = intent === 'compare' ? results : results[0];
  } catch (e) {
    body.extension_error = { code: (e as SaarathiTaskError).code, reason: (e as Error).message };
  }
  const r = await fetch(`${API}/api/respond`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return playReply(await r.json());
}

// Audio for one chunk: ready, or fetched now (tts: "first"). null on failure → browser speech.
function audioFor(c): Promise<string | null> {
  if (!c.audio_pending) return Promise.resolve(c.audio_url);
  return fetch(`${API}/api/tts`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lang: c.tts_lang, text: c.text }),
  })
    .then((r) => (r.ok ? r.json() : null))
    .then((j) => j?.audio_url ?? null)
    .catch(() => null);
}

async function playReply(r) {
  render(r.display); // headings, lists, <table>, links
  let next = r.chunks.length ? audioFor(r.chunks[0]) : null;
  for (let i = 0; i < r.chunks.length; i++) {
    const c = r.chunks[i];
    const url = await next;
    next = i + 1 < r.chunks.length ? audioFor(r.chunks[i + 1]) : null; // prefetch while this one plays
    showCaption(c.text); // role="log" region
    if (url) await playUrl(url, rate); // new Audio(url); audio.playbackRate = rate
    else await speakBrowser(c.text, c.tts_lang); // speechSynthesis fallback
  }
}
```

### Greeting loop (lives in the web app; no backend call needed)

The user clicks Login, which unlocks audio and calls `POST /api/session`. The web app plays the baked `greeting` WAVs in turn (te → hi → en), with 5 seconds of listening after each, for 2 cycles, then plays `dormant` and keeps listening. If voice detection hears speech at any point, it stops the audio (barge-in) and sends the clip to `/api/understand`.

### Keys in the web app

The web app needs **no** API keys: it only knows `VITE_BACKEND_URL`. (`apps/web/.env.local` with `BHASHINI_KEY` / `NVIDIA_API_KEY` was for an earlier Vite-proxy design; with this backend, the keys belong in `backend/.env` only.) Never give a secret a `VITE_` prefix: Vite ships those to the browser.

## 6. Bhashini sandbox notes

- Base URL `https://canvas.iiit.ac.in/sandboxbeprod`. One `access-token` header works for every model. Endpoints, from the sandbox's own `/openapi.json`:

  | Call | Endpoint                                         | Body                                      |
  | ---- | ------------------------------------------------ | ----------------------------------------- |
  | ASR  | `POST /infer_asr/{model_id}`                     | multipart `audio_file`                    |
  | MT   | `POST /check_model_status_and_infer/{model_id}`  | `{"input_text": "..."}`                   |
  | TTS  | `POST /generate_tts/{model_id}`                  | `{"text": "...", "gender": "female"}`     |
  | OCR  | `POST /check_ocr_status_and_infer/{model_id}`    | multipart `file`                          |

- **Model IDs** are per account and have no code defaults. Ours (from the team's key file, `API KEYS FOR BHASHINI.txt`) are already in `backend/.env`:

  | Model | ID | Model | ID |
  | --- | --- | --- | --- |
  | ASR Telugu (IITM) | `67b840e29c21bec07537674b` | TTS Telugu (IITM) | `67bca880e0b95a6a1ea34a91` |
  | ASR Hindi (IITM) | `67100d22a0397bc812dacb27` | TTS Hindi (IITM) | `67bca89ae0b95a6a1ea34a92` |
  | ASR English (IITM) | `67127dcbb1a6984f0c5e7d35` | TTS English (IITM) | `67bca8b3e0b95a6a1ea34a93` |
  | MT English → Telugu | `67b86729b5cc0eb92316389a` | MT English → Hindi | `68ad79e4747a9002950e94ed` |
  | OCR page → English | `687f420802ae0a1948845594` | | |

  Model IDs are not secret (they appear in URLs); the tokens are. A new account gets its own from `GET /megathon/access-file` (logged in). `GET /health` lists any still missing.
- **Tokens:** the key file lists a token next to every model. If they are all the same, set only `BHASHINI_ACCESS_TOKEN`. If they differ, set per-model overrides (`ASR_TE_TOKEN`, `MT_EN_HI_TOKEN`, `TTS_EN_TOKEN`, `OCR_EN_TOKEN`, …); each call uses its own token if set, else the shared one (`Settings.bhashini_token`).
- **Response shape (confirmed live 2026-10-11):** `{"status": "success", "message": "...", "data": {<field>: ...}, "code": 200}` with ASR → `data.recognized_text`, MT → `data.output_text`, TTS → `data.s3_url` (a WAV on S3). OCR's field (`decoded_text`?) is not confirmed yet. `clients/bhashini.py` still searches a list of keys and, if none match, names the keys it saw.
- **Measured latencies (2026-10-11):** MT 0.3–2.3 s · ASR 0.8 s warm (8 s on a cold first call) · TTS English 1.4 s, Hindi 1.5 s, **Telugu 2–10 s** per chunk. TTS requests are effectively served one at a time: 3 in parallel took about 20 s each and one timed out. So TTS runs one call at a time (`TTS_PARALLEL=1`) with a 30 s timeout (`TTS_TIMEOUT_S`), and replies use `tts: "first"` (§4).
- **TTS can return someone else's audio (seen 2026-10-11).** The sandbox is shared, and under load it sometimes answers a TTS call with another caller's WAV. While `scripts.bake_prompts` ran next to a backend serving the website, a clip for "Tell me more about the second one." came back saying "Adding it to your cart." (a line the bake was making), and the baked "Picking the best options." said "I remove Van Heusen cotton men solid slim fit … from your shopping cart", another sandbox user's sentence. So `bake_prompts.py` now checks every WAV with ASR and makes it again (up to 3 times) when it says something else. Reply chunks are **not** checked yet (§10).
- **Tail latency (measured 2026-10-11):** most MT calls take 0.3–2 s, but about one in ten takes 7 s or more, and a reply waits for its slowest sentence (one Hindi search reply took 13 s, 7 of them for a single sentence). So `speech.py` **hedges** each MT call: if it isn't back after 1.5 s (`MT_HEDGE_S`), a duplicate goes out and the first answer wins. With `tts: "first"`, chunk 1's TTS starts as soon as sentence 1 is translated, in parallel with the rest. Same reply afterwards: 4 s. TTS is never hedged (the sandbox serves it one at a time; duplicates would only queue). Hindi TTS for later chunks still took 5–10 s each, and one call returned 500 (the retry worked).
- **MT quirks found live** (handled in code; keep them in mind when writing any English that will be spoken):
  - The Telugu MT **reorders sentences** inside a multi-sentence input ("Option 2" came out before "Option 1"), so `speech.py` translates **one sentence per call**.
  - "matches" became cricket matches in Telugu ("నేను 14 మ్యాచ్‌లు ఆడాను", I played 14 matches): say **"products"**.
  - A bare "cart" became **"car" (कार)** in Hindi: always say **"shopping cart"** or "Amazon cart". The LLM prompts carry the same rule.
- **Limits:** ASR about 20 s and < 5 MB per clip · MT ≤ 50 words, **English → te/hi only** · TTS ≤ 30 words, no special characters · OCR < 5 MB, white background. The backend keeps headroom: MT batches of 45 words, TTS chunks of 26.
- **Normalisation before speech** (`services/text_prep.py`): "₹1,299.00" → "1299 rupees", "4.3/5" → "4.3 stars", `% & + / @ =` become words, thousands separators go, URLs, emojis, brackets and other symbols are removed. Indic vowel signs are kept (filtering by Unicode category, because Python's `\w` misses some of them).
- Every call has a 12 s timeout and one retry on network errors, 429 or 5xx. No more than 3 sandbox calls run at once per reply.
- TTS returns an S3 URL to a WAV: play it directly. `scripts/bake_prompts.py` downloads them for the fixed prompts.

## 7. Configuration (`backend/.env`)

Copy `.env.example` to `.env`. **Never commit `.env`** (ignored by both `backend/.gitignore` and the root `.gitignore`).

| Variable                                                                             | Required | Default                                                     |
| ------------------------------------------------------------------------------------ | -------- | ----------------------------------------------------------- |
| `BHASHINI_ACCESS_TOKEN`                                                              | ✅       | none                                                        |
| `ASR_TE_TOKEN` … `OCR_EN_TOKEN` (per model)                                          |          | fall back to `BHASHINI_ACCESS_TOKEN`                        |
| `NVIDIA_API_KEY`                                                                     | ✅       | none                                                        |
| `ASR_TE/HI/EN`, `TTS_TE/HI/EN`, `MT_EN_TE`, `MT_EN_HI`, `OCR_EN`                     | ✅       | none (your sandbox model IDs)                               |
| `BHASHINI_BASE_URL`                                                                  |          | `https://canvas.iiit.ac.in/sandboxbeprod`                   |
| `NVIDIA_BASE_URL`, `NVIDIA_MODEL`, `NVIDIA_TEXT_MODEL`, `LLM_REASONING_BUDGET`, `LLM_ANSWER_TOKENS`, `LLM_TEMPERATURE` | | see §3                                         |
| `TTS_GENDER`                                                                         |          | `female`                                                    |
| `TTS_TIMEOUT_S`, `TTS_PARALLEL`, `MT_PARALLEL`                                       |          | `30`, `1`, `3` (see §6)                                     |
| `LLM_SEARCH_REPLY`                                                                   |          | `false` (see §3)                                            |
| `CORS_ORIGINS`                                                                       |          | `http://localhost:5173,http://localhost:5174,http://localhost:5176` |
| `EXTENSION_CAPABILITIES`                                                             |          | `search_product,get_product_details,add_to_cart,get_cart,get_reviews,get_similar,remove_from_cart` (used only when the web app sends none) |
| `IMAGE_HOSTS`                                                                        |          | Amazon image CDN hosts                                      |

Keys are `SecretStr` in `config.py`, so they never appear in logs or `repr()`. Before every push run `git grep -nE "nvapi-[A-Za-z0-9_-]{20,}|eyJhbGci[A-Za-z0-9_.-]{20,}"`: it must return nothing. Rotate any key that was ever pasted into a chat.

## 8. Code map

```
backend/
├── app/
│   ├── main.py              # FastAPI routes (all endpoints), 400/502 error mapping, CORS
│   ├── config.py            # settings + model IDs from .env (secrets are SecretStr)
│   ├── schemas.py           # request/response models = the API contract
│   ├── session.py           # in-memory sessions: language lock, last results, pending cart action
│   ├── prompts.py           # every LLM prompt
│   ├── fixed_prompts.py     # greeting / error / extension-progress lines in te, hi, en
│   ├── clients/
│   │   ├── http.py          # shared httpx client, one retry on network/429/5xx
│   │   ├── bhashini.py      # ASR, MT, TTS, OCR against the sandbox
│   │   └── llm.py           # NVIDIA NIM chat + vision, think-stripping, JSON extraction
│   └── services/
│       ├── agent.py         # understand() and respond(): turn logic, language lock, confirm gate
│       ├── analyze.py       # LLM data jobs + untrusted-content wrapper + reading extension results
│       ├── speech.py        # English sentences → MT → chunked TTS, with degraded fallbacks
│       ├── text_prep.py     # normalisation + chunking for the sandbox limits
│       ├── numbers.py       # spoken prices (te/hi/en number words) → budget
│       └── lang.py          # script ratio, fallback language pick, switch phrases
├── scripts/
│   ├── bake_prompts.py      # pre-record fixed prompts to WAV
│   └── smoke_live.py        # live check of every external API (--raw shows response shapes)
├── tests/                   # pytest, offline: outside APIs mocked (respx + fakes)
├── docs/EXECUTION_PLAN.md   # three-phase plan with status
├── BACKEND.md               # this file
├── CLAUDE.md                # rules for anyone changing backend/ (docs are part of every change)
└── README.md                # setup and run
```

## 9. Changelog

Add a line for every change: date, who, what, and any contract change.

| Date       | Who     | Change |
| ---------- | ------- | ------ |
| 2026-10-11 | backend | Created backend: FastAPI app, Bhashini sandbox client (ASR/MT/TTS/OCR; endpoints taken from the sandbox's `/openapi.json`), NVIDIA Nemotron client (text + vision, reasoning budget, JSON retry), `/api/understand` + `/api/respond` turn loop, language auto-detect and lock, code-level add-to-cart gate (90 s), analysis endpoints (product, reviews, compare, similar, image, OCR), speech normalisation and chunking, fixed prompts in te/hi/en, bake and live-smoke scripts, 26 offline tests. |
| 2026-10-11 | backend | **Contract:** aligned commands with `packages/protocol`: `search_product` uses `maxPrice`/`minPrice` (not `budgetMax`) and omits nulls; `add_to_cart` sends `quantity` only when > 1. Added `extension_error` and `capabilities` inputs, `display.links`, `local_action: "stop"`, intent `deny`. Model IDs are now required `.env` values (no defaults). |
| 2026-10-11 | backend | Put the team's 9 sandbox model IDs in `backend/.env` (keys left for a human to paste). Added optional per-model Bhashini tokens (`<MODEL>_TOKEN`). NVIDIA client now sends `reasoning_budget` top-level, matching NVIDIA's sample. Added `backend/CLAUDE.md` with the documentation rules. 27 offline tests. |
| 2026-10-11 | backend | **First live run** (keys pasted by a human; smoke test all OK: MT te/hi, TTS te/hi/en, ASR te/hi/en, NVIDIA). Fixes from what the live run showed: thinking **off** by default (understand 18 s → 4.5 s); search reply from a code template (32 s → instant); `services/numbers.py` budget parser (the LLM missed Telugu "under 15 thousand"); TTS one at a time with a 30 s timeout; **contract:** `tts` mode (`first`/`all`/`none`, default `first`) on `/api/respond`, `/api/understand`, `/api/speak`, and chunk fields `tts_lang`, `audio_pending`; MT one sentence per call (Telugu MT reordered sentences); spoken wording "products" and "shopping cart" (MT turned them into cricket matches and a car). Keys are cleaned of pasted quotes and a `Bearer ` prefix (the NVIDIA 401 "Invalid JWT serialization"). Smoke test feeds TTS audio back into ASR when no clip is given. 32 offline tests. Live Telugu turn: understand 4.5 s, reply audible after 3.2 s. |
| 2026-10-11 | voice   | **Live voice loop** (`packages/voice-client`, `apps/voice`). Backend changes the live run asked for: `GET /audio/<lang>/<key>.wav` serves `baked_audio/`; LLM retries 503/429 up to 4 times (`LLM_ATTEMPTS`), Bhashini still once; MT calls are hedged after 1.5 s and chunk 1's TTS overlaps the remaining MT (Hindi search reply 13 s → 4 s); spoken search answer is shorter ("Here are the best 5 of 19 products." and "…, 4.2 stars, 2646 reviews." per option; the display keeps the long form); CORS default adds `http://localhost:5176`; the spoken budget (numbers.py) now wins over the LLM's, min == max keeps the ceiling, and `sort` is dropped for `relevance` or `rating` + `minRating`. No request/response shape changes. 41 offline tests. |
| 2026-10-11 | ext     | **Reviews and similar** switched on: default `EXTENSION_CAPABILITIES` adds `get_reviews,get_similar`; `similar` uses the result's `data.base` when no product was read out yet; `REVIEWS_SYSTEM` now explains the `aspects` counts ("828 of 1,122 positive") and to trust them over single reviews. No request/response shape changes. 44 offline tests. |
| 2026-10-11 | ext     | `llm_understand`: 20 s deadline, no retry on timeout, hedged after 8 s (a hung call had held a turn for 120 s); `hedged()` moved to `clients/http.py`; `http.post(retry_timeouts=)`, `llm.chat(…, timeout=)`. 46 offline tests. |
| 2026-10-11 | ext     | **Remove from cart fixed (live).** The removal worked but was reported as "I could not change your shopping cart": Amazon keeps a deleted row on the live page (showing "was removed"), so the check still found it. The extension now checks a freshly fetched cart and ignores rows removed in place. Cart items carry `spokenTitle`, and the backend uses it in the spoken question (it read a 25-word title before). 54 offline tests. |
| 2026-10-11 | ext     | When the web app's extension doesn't list `get_reviews`, `get_similar` or `remove_from_cart`, the reply now says the extension needs an update (reload it, then reload the page) instead of "I cannot … yet": live, a page still connected to an older build refused "remove it from the cart". 54 offline tests. |
| 2026-10-11 | ext     | **Remove from cart and goodbye.** Intent `remove_from_cart` behind the same spoken-yes gate as add ("remove the second item" resolves against the cart as last read out, then the last results; "remove it" means the product just added); `respond` speaks the result and updates the remembered cart. Intent `goodbye`: "thank you", "bye", "धन्यवाद", "ధన్యవాదాలు"… as the whole utterance end the session in that language without an LLM call (`lang.detect_goodbye`; "thank you, now show me phones" is not a goodbye). **Contract:** `local_action` adds `"end"`; fixed prompts add `goodbye` and `press_space` (baked); `CART_FAILED` is now spoken as "I could not change your shopping cart." `scripts.bake_prompts` takes prompt names. 53 offline tests. |
| 2026-10-11 | docs    | Status report at 05:30 IST in `docs/EXECUTION_PLAN.md` (achieved, remaining tasks, known limitations); §10 updated (new gaps: MT waits for every sentence, Hindi MT brand names, image endpoint unused); corrected the PR reference for reviews/similar (a branch, not PR #11). No code changes. |
| 2026-10-11 | ext     | **Text model chain:** `NVIDIA_TEXT_MODEL` (default `nvidia/nemotron-3-super-120b-a12b`, ~1 s) first, `NVIDIA_MODEL` (omni) for images and as the fallback; understanding hedges across the two after 4 s; log lines name the model that answered; `/health` adds `llm_text_model`. `UNDERSTAND_SYSTEM` returns `chosen` (a transcript key) and code fills `chosen_transcript`. No request/response shape changes. 48 offline tests. |
| 2026-10-11 | backend | Baked all 21 fixed prompts (7 × te/hi/en, 22.05 kHz mono, 2–10 s) into `backend/baked_audio/` (git-ignored; re-run `python -m scripts.bake_prompts` to regenerate). |
| 2026-10-11 | web     | **Contract (additive):** optional `lang` form field on `/api/understand` (`te`/`hi`/`en`) locks the session to the language the user chose in the website's settings; 400 for anything else. 42 offline tests. |
| 2026-10-11 | web     | **Public mode** (`PUBLIC_MODE=1`, set on Vercel; off by default): only the website's endpoints (`/health`, `/audio`, session, prompts, understand, respond, tts, speak; the rest 404), only from `CORS_ORIGINS` (403 otherwise), a per-IP rate limit (`RATE_PER_MINUTE` 60, `RATE_PER_DAY` 1500, per instance), typed text ≤ 60 words, `/api/speak` ≤ 150 words, and `/health` says only `ok`. No change when off. |
| 2026-10-11 | web     | **Deployed on Vercel** (https://saarathi-backend.vercel.app): `index.py` (entry: `app.main:app`), `vercel.json` (300 s function limit for slow Nemotron calls), `.vercelignore` (never uploads `.env` / `.env.example`; uploads `baked_audio/`). Keys and `CORS_ORIGINS` (adds https://saarathi-voice.vercel.app) are Vercel env vars. Sessions stay in memory: a new instance means a new session, which the voice client retries once. No contract change. |
| 2026-10-11 | web     | **Shopping modes. Contract (additive):** `expect=modes` on `/api/understand`, intent `choose_modes` with `slots.modes` (`voice`/`motor`/`guided`), fixed prompt `choose_modes` (21 keys). `services/modes.py` reads the choice in code (te/hi/en words, romanised Telugu/Hindi, digits from any transcript; live fixes for an ASR stutter "ఒకకకటి" and a danda after "तीन") and replies with lines written per language via `speech.speak_native` (no MT). Guided (`mode.ageing`) answers end with a spoken "Next step: …". `bake_prompts.py` takes prompt names. Live: Telugu "ఒకటి మరియు మూడు" and Hindi "दो और तीन" chosen correctly from audio. 53 offline tests. |
| 2026-10-11 | web     | **Contract (additive):** 13 `progress_*` fixed prompts (20 keys in all) so the website narrates the extension's progress stages in Telugu, Hindi or English from pre-recorded audio instead of the extension's English-only messages. Re-run `python -m scripts.bake_prompts` to record them. `bake_prompts.py` checks every WAV with ASR and re-makes it when the shared sandbox returned someone else's audio (§6). 43 offline tests. |

## 10. Known gaps and things to verify

- [x] Live check with real keys: all OK (2026-10-11). A real microphone clip (push to talk, room sound) reached the Hindi ASR live. Still to do: a person speaking a request in each language.
- [ ] OCR: not checked live yet (`python -m scripts.smoke_live --image label.png`).
- [x] One shared `BHASHINI_ACCESS_TOKEN` works for every model tried (MT, TTS, ASR).
- [x] Sandbox field names confirmed for ASR, MT and TTS. TTS `gender: "female"` works; `"male"` not tried.
- [x] NVIDIA tuned: thinking off is the only usable setting (§3). Nemotron 3 Super for text: understanding 1–2 s, review summary 1.6 s live; the omni model hung for minutes on 2026-10-11 and is now only the fallback (and vision). 503 bursts are retried.
- [ ] Telugu TTS is the slowest step (2–10 s per chunk). Ideas: shorter sentences, fewer options per turn (`mode.ageing` gives 3), cache repeated phrases.
- [ ] Get a native speaker to proof-read the Telugu and Hindi lines in `fixed_prompts.py`.
- [ ] Check whether the Telugu and Hindi TTS read digits ("1299") well. If not, spell numbers out before MT.
- [x] Extension `get_reviews` / `get_similar` built and live-checked: shapes in `packages/protocol` (`ReviewsResult`, `SimilarResult`), default `EXTENSION_CAPABILITIES` includes them.
- [ ] **Reply TTS can carry another sandbox user's audio** (§6). The bake checks its WAVs with ASR; reply chunks are not checked. Options: check chunk 1 with ASR (about 0.8 s), or ask the sandbox owners.
- [ ] Sessions are in memory: restarting the server forgets them. The voice client opens a new session by itself (seen live); the language lock and last results are lost.
- [ ] `/api/respond` returns only after every sentence is translated: with a congested MT (two sentences took 13 s each live, even hedged) the first word comes late. Next: return chunk 1 first.
- [ ] Hindi MT transliterates brand and model names ("iQOO Z10 Lite" became "iquo z10 lit"). Next: keep them out of MT.
- [ ] `/api/analyze/image` is not called by any client yet (the extension returns no image URLs).
