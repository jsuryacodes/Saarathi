---
version: alpha
name: Saarathi voice website
description: A calm instrument, not a chatbot. One quiet surface; its centre is the talk control and the words being spoken.
status: W1 proposal. Two directions (A "Page", B "Instrument") pending a pick; the other is then deleted.
---

# Saarathi web: design

Prototype: `pnpm --filter @saarathi/web proto` → http://localhost:5173 (state, direction, theme and language switcher and an earcon player at the bottom of the page). Screenshots and axe: `pnpm --filter @saarathi/web proto:shots` (installed Chrome; writes `prototype/shots/`, gitignored, and the boards in `design/`).

## Overview

**Concept.** A calm instrument, not a chatbot. A blind Telugu-speaking shopper hears it; a low-vision user reads it; a helper or judge watches it. The page is one quiet surface. Its centre is the talk control and the sentence being spoken right now. Everything else (what to say next, results, the conversation, the pipeline) sits below, quieter, in that order.

**Surface.** A _Command_ surface (driven by voice and keyboard, one thing in focus: the current utterance), with results as a secondary _Compare_ surface. There is no hero, no tagline, no card grid.

**Order of importance, top to bottom:** state (what Saarathi is doing) → the words being spoken → what you can say → results → conversation → typed input → behind the scenes.

**Sound comes first.** Every state has one earcon and one short spoken line (or a deliberate silence). The screen mirrors the sound; it never has information the ear doesn't.

**The Indian touch.** The name is set in all three scripts (Saarathi · సారథి · सारथी). The talk control is drawn as the key you press (Space). There are no chariots, wheels or illustrations.

### The two directions

| | **A · Page** (a typeset page) | **B · Instrument** (a well-made radio) |
| --- | --- | --- |
| Composition | One text column with a left margin for labels, like a book page. Caption on top, then the key. | A faceplate: a square key and level meter on the left, the caption readout on the right. Results and conversation side by side below. |
| Type | Tiro Telugu / Tiro Devanagari Hindi (serif, captions), Noto Sans (UI) | Anek Latin / Telugu / Devanagari: one family for all three scripts; captions semi-condensed |
| Talk control | Wide and short, the shape of the Space bar, keycap bottom edge; it sinks when held | Square keycap engraved "SPACE"; a 24-segment level meter always visible |
| Accent (listening only) | Vermilion, like an "on air" lamp | Amber, like a lit radio dial |
| Results | Hanging figures in the margin, serif titles, rules between entries | A readout: big condensed figures, bold prices, rules |
| Conversation | A transcript: speaker in small capitals, words in serif | A log beside the results |
| Strengths | Most distinctive. Carries "typography, not boxes" literally. The transcript layout is the least chat-like. Tiro is a beautiful Telugu face at caption size. | Clearest state at a glance (a big lit key and a meter). One family keeps Telugu, Hindi and Latin the same size and weight. More fits on a line, which suits long Telugu sentences. |
| Risks | Serif captions have one weight only (hierarchy comes from size alone). The margin folds away below 52rem. Red can read as "recording" (fine) or "error" (errors use no colour, see below). | One rounded faceplate is a box. It is the instrument's face, but anything more boxed would tip it into a dashboard. |

**Recommendation: A.** It is the more honest reading of the brief: a quiet page where type carries the hierarchy. Low-vision legibility is equal in both, because the captions are huge, every text pair passes 7:1 and the lit key is the largest object on screen. If you want B's always-visible meter in A, it ports over cleanly.

Boards (top of each state, A on the left, B on the right): `design/w1-board-light.jpg`, `design/w1-board-dark.jpg`, `design/w1-board-phone.jpg`.

## Colors

The palette is neutral, with warm paper and ink. **One accent, used only while the microphone is live** (the listening key and its level meter). Errors use no hue: they get a heavier rule, the word "Problem:" and a spoken line. Success and confirmation use no hue either. Links are ink with an underline.

Implemented with `light-dark()` and `color-scheme`: the system theme by default, overridden by `data-theme="light|dark"` on `<html>`. Under `prefers-contrast: more`, the background goes pure white or black, ink goes pure black or white, `ink-2` takes the value of `ink`, and rules take the value of `ink-2`.

Targets: body text ≥ 7:1; everything else ≥ 4.5:1; graphics such as the meter ≥ 3:1. `rule` is decorative (dividers only), never a control's boundary; control borders use `ink` or `ink-2`. Ratios below are measured (WCAG 2.x relative luminance).

### A · Page

| Token | Light | Dark | Use | Contrast (light / dark) |
| --- | --- | --- | --- | --- |
| `bg` | `#f7f4ec` | `#15140f` | page | – |
| `ink` | `#1b1916` | `#eeeae1` | text, key borders, focus ring | 15.96 / 15.36 on `bg` |
| `ink-2` | `#4a463f` | `#bdb7ab` | secondary text (English line, labels), input border | 8.53 / 9.24 on `bg` |
| `rule` | `#d5cfc3` | `#3b3830` | dividers only | decorative |
| `accent` | `#952c16` | `#ff8f6b` | listening key fill, meter | 7.21 / 8.25 on `bg` |
| `on-accent` | `#ffffff` | `#15140f` | text on the listening key | 7.93 / 8.25 on `accent` |

### B · Instrument

| Token | Light | Dark | Use | Contrast (light / dark) |
| --- | --- | --- | --- | --- |
| `bg` | `#eae7e0` | `#141412` | page, recessed key face | – |
| `face` | `#f6f4ef` | `#1e1d1a` | faceplate, raised buttons | – |
| `ink` | `#1a1917` | `#f0ede5` | text, focus ring | 14.23 / 15.77 on `bg`; 15.98 / 14.41 on `face` |
| `ink-2` | `#4a4740` | `#b8b3a8` | secondary text, control borders | 7.50 / 8.83 on `bg`; 8.43 / 8.07 on `face` |
| `rule` | `#c9c4b8` | `#3a3832` | dividers, unlit meter segments | decorative |
| `accent` | `#f2a23a` | `#ffb547` | listening key fill | – |
| `accent-ink` | `#7a4a00` | `#ffb547` | lit meter segments | 6.81 / 9.59 on `face`; 4.30 / 6.67 on unlit `rule` |
| `on-accent` | `#1a1917` | `#141412` | text on the listening key | 8.37 / 10.50 on `accent` |

## Typography

Fonts are self-hosted with `@fontsource` (no CDN), with exact versions in `package.json`. Indic scripts stack vowel signs above and below the line, so they get more line-height than Latin: `:lang(te), :lang(hi)` set `--lh-indic`, and captions use 1.42–1.5 against 1.15–1.2 for Latin. Prices and figures use `tabular-nums`. Every Telugu or Hindi string carries `lang`, so screen readers switch voice and the right face is picked.

| | A · Page | B · Instrument |
| --- | --- | --- |
| Caption / display | Tiro Telugu, Tiro Devanagari Hindi (400, Latin from Tiro Telugu, italic for the English line) | Anek (variable weight 100–800, width 75–125%): Latin, Telugu, Devanagari |
| UI | Noto Sans, Noto Sans Telugu, Noto Sans Devanagari (variable) | Anek at 100% width; labels at 125% width, upper case |
| Packages | `@fontsource/tiro-telugu`, `@fontsource/tiro-devanagari-hindi`, `@fontsource-variable/noto-sans{,-telugu,-devanagari}` | `@fontsource-variable/anek-{latin,telugu,devanagari}` (`wdth.css`) |

### Scale (rem; 1rem = 16px × text size setting)

| Token | A | B | Line-height | Used for |
| --- | --- | --- | --- | --- |
| `step-caption` | clamp(2.25, 1.45 + 2.6vw, 3.75) | clamp(2.25, 1.35 + 2.8vw, 4) | 1.2 Latin · 1.5 Indic (A); 1.15 · 1.42 (B) | the sentence being spoken; start line |
| `step-display` | clamp(1.75, 1.45 + 1vw, 2.25) | clamp(1.625, 1.35 + 1vw, 2.25) | 1.2 | state word on the key, confirm heading, caption while confirming |
| `step-title` | 1.625 | 1.5 | 1.3 | product titles, table caption |
| `step-lead` | clamp(1.25, 1.1 + 0.5vw, 1.5) | same | 1.45 | English line, phrases, conversation |
| `step-body` | 1.125 | 1.1875 | 1.6 / 1.55 (Indic 1.75 / 1.7) | body |
| `step-small` | 1 | 1.0625 | – | status line, secondary facts |
| `step-label` | 0.9375, upper case, 0.08em tracking | 0.9375, upper case, 125% width | 1.4 | section labels (h2), speaker labels |

Nothing in the interface is below 0.875rem (14px). Hierarchy comes from size and weight; boxes and colour are not used for it.

**Text size setting:** `--text-scale` on `:root` multiplies the root font size (100% / 125% / 150%). Older-adult mode starts at 125%. Everything is in rem, so it reflows like browser zoom.

## Layout

- **Spacing:** a 4px base, in rem: `0.25 · 0.5 · 0.75 · 1 · 1.5 · 2 · 2.5 · 3 · 4 · 5`. Related items sit 0.25–0.75 apart, blocks 1.5–2.5, sections 3–5 (`row-gap: clamp(3rem, 6vw, 5rem)` in A).
- **Frame:** max width 82rem (A) or 92rem (B), side gutter `clamp(1rem, 4vw, 3.5rem)`. Captions are capped at about 20–22em; prose at 34–42em.
- **A:** a two-column grid (`11rem` margin + text), with sections as subgrids so labels sit in the margin. Below 52rem the margin folds away and labels sit above their content.
- **B:** the faceplate is `minmax(15rem, 22rem) + 1fr`, and stacks below 48rem (caption first, key last). Below it are results (7fr) and conversation + typed input (5fr), which become one column below 64rem.
- **Status line:** the brand on the left, then the status items, then Settings, wrapping freely. Text always carries the state (for example "Extension: not responding"); B adds a ■/□ lamp as decoration, hidden from screen readers.
- **Targets:** at least 44 × 44px everywhere; the talk key is 7.5rem tall (A) or 5:4 square (B); the Yes/No keys are 11 × 4.5rem.
- **Zoom:** 200% (a 720px CSS viewport) and 400% (about 360px) reflow with no horizontal scroll. The compare table is the one exception WCAG allows: it scrolls inside a focusable, labelled region (`role="region"`, `tabindex="0"`).
- **Focus:** the talk key has focus on load. The focus ring is a 3px `ink` outline with a 3px offset, and it is never removed.

## Elevation & Depth

No shadows. A separates things with rules and type. B uses one step of surface (`bg` → `face`). In both, keys have a thicker bottom edge (a keycap) and move 2–3px when pressed or held, which is the only "depth".

## Shapes

- **A:** radius 0.375rem on keys, buttons and inputs; nothing else is rounded.
- **B:** 0.5rem (inputs, phrases, fact boxes), 0.625rem (buttons), 0.875rem (talk key), 1rem (faceplate). The nested radius follows outer radius minus padding.

## Components

| Component | Anatomy and behaviour |
| --- | --- |
| **Talk key** | One `<button id="talk">` with `aria-keyshortcuts="Space"`. Its label is the state word (`step-display`) plus one line of help. Hold Space (or click to toggle). While listening it fills with `accent` and looks held down. It is the only element that ever uses the accent. |
| **Level meter** | `aria-hidden`; driven by `--level` (0–1) from an `AnalyserNode` while listening. A: a 4px line under the key, visible only while listening. B: 24 segments, always visible, lit while listening. Under reduced motion it holds a static fill; the word "Listening…" carries the state. |
| **Caption** | A speaker label ("Saarathi", "You said", "Saarathi asks"), the line in the session language (`step-caption`, with `lang`), and the English line under it (`text_en`, or "Understood as: …" for the user's words; hideable in settings). The previous line shows dimmed (`ink-2`) until a new one arrives. "Part 2 of 6" plus a progress line follow the reply's chunks. |
| **Stage track** | Shown while working on Amazon: Opening Amazon → Searching → Reading results → Picking the best, with ✓ for done and ● or ▸ for now (`aria-current="step"`). It maps the protocol's `stage` values. |
| **Confirm block** | `role="group"`, heading "Add to your Amazon cart?". The item, price and quantity in large type. **Yes, add it [Y]** and **No [N]** are equal-weight keys, so neither looks like the default. "Nothing is added until you say yes." |
| **Notice block** (hand-off, problem) | A heavy top rule and a heading ("Amazon wants you to sign in" / "Problem: …"), what is happening, what to do next, and one button. |
| **Phrases** ("You can say") | Up to 3 real `<button>`s; clicking sends the phrase as a typed turn. A: underlined serif italic. B: preset buttons. |
| **Result entry** | `<li>` → `<h3>` (number + spoken title), price (bold, tabular), rating and reviews, the reasons line, and "Open on Amazon.in" (`target="_blank"` with "(opens in a new tab)" in the name). |
| **Compare table** | A real `<table>` with `<caption>`, `scope="col"` on product headers and `scope="row"` on attribute headers, inside the scroll region above. |
| **Conversation** | `role="log"`, `aria-live="off"`. One `<article>` per turn, each with an `<h3>` ("You said" / "Saarathi said"), the words with `lang`, and the English under Saarathi's. Newest last. |
| **Typed input** | A visible `<label>` "Type instead of speaking", a text input and **Send**. |
| **Behind the scenes** | Collapsed. The `<h2>` contains a disclosure `<button aria-expanded>` (shortcut D). Per turn: a `<table>` of steps (ASR, understand, Amazon, write, MT, TTS) with a time and a bar scaled to the slowest step, then pairs of the English the model wrote and the Telugu or Hindi the user heard. |
| **Status region** | One visually hidden `role="status"` paragraph that announces state changes in a few words ("Listening", "Stopped", "Problem: the server is not answering"). It never announces replies, unless the "Let my screen reader read replies" setting is on. |

## States

Every state has **one earcon, one spoken line (or none), one visual, and its keys**. **Space** (hold, or tap to toggle), **Esc** (stop all), **R** (repeat), **+ / −** (speed), **D** (behind the scenes) and **?** (help) work in every state after Start. They work on the talk key and, as **Alt+key**, anywhere, because screen readers capture single letters in browse mode.

| State | Earcon | Spoken | Visual | Extra keys |
| --- | --- | --- | --- | --- |
| **start** | none | none (the button's name is read) | Status line, one line of purpose, one large Start key labelled in English, Telugu and Hindi. Nothing else. | Enter / Space on Start |
| **greeting** | none | `greeting` te → hi → en (baked WAVs), once | Caption follows the greeting language; key "Saying hello / Press any key to skip"; phrases for a first request; typed input. | any key skips |
| **idle** | `done` when a reply ends | none | Previous line dimmed; key "Hold Space to talk"; phrases, results, conversation. | – |
| **listening** | `mic open` (on Space down) | none | Key lit with the accent and held down; meter live; previous line dimmed. | release Space (or tap again) sends; Esc discards |
| **understanding** | `mic closed`, then `thinking` every 1.2s after 1.5s | none, or `connection_slow` if the backend is still busy after ~8s | Key "Thinking…". | Esc cancels |
| **working** | `thinking` continues | the extension's `progress.message`, newest only, skipping `superseded` | Caption becomes the user's words + "Understood as: …"; key "Searching Amazon…" plus the latest progress line; stage track. | Esc cancels the task |
| **speaking** | none (the voice is the signal) | reply chunks in order | Caption follows the chunk being played; "Part n of m"; results update from `display`. | Space or Esc stops (barge-in) |
| **confirming** | `confirm` | the backend's question ("Add …, quantity 1, to your Amazon cart? Please say yes or no.") | Confirm block is the hero; caption steps down to `step-display`; key "Hold Space to answer". | **Y / N** |
| **handoff** | `confirm` | `signin_needed` (login), or the extension's prompt for CAPTCHA / OTP | Notice: the Amazon tab is open, what is needed, "Saarathi carries on by itself"; **Stop waiting [Esc]**. | Esc stops waiting |
| **error** | `error` | the `/api/respond` line for that `ErrorCode`, or the INTEGRATION.md §5/§6 line for `EXTENSION_UNAVAILABLE` / `installed === false` | Notice "Problem: …" with the next step and one button; status line changes ("Extension: not responding"). Session kept. | Space to try again |
| **offline** | `error` | the voice-client's offline line in the session language (browser speech, because the backend is unreachable) | Notice "Problem: Saarathi's server isn't answering"; status line gains "Server: not answering". | Space to try again |

Hands-free mode (W5) adds **dormant** after the greeting loop: the `dormant` prompt, and the key reads "Listening for your voice". Barge-in replaces Space as the interrupt.

**Never silent for more than about 1.5s:** from the moment Space is released, the user hears `mic closed`, then the thinking tick, then progress lines, then the reply. Each step happens before the previous one could leave a gap.

## Motion

Motion appears only where it means something, and none of it survives `prefers-reduced-motion: reduce`. It uses `transform` and `opacity` only.

| What | How | Why |
| --- | --- | --- |
| Key press / hold | translateY 2–3px, 80ms ease-out | the key is held |
| Level meter | scaleX from the input level, every animation frame | you are being heard |
| Current stage | ●/▸ opacity pulse, 1.4s | still working |
| Chunk progress | scaleX, 300ms ease-out | how much of the reply is left |
| New caption | opacity 0 → 1, 200ms | a new line arrived |
| Disclosure arrow | rotate 90°, 150ms | open or closed |

## Sound (earcons)

Earcons are made with the Web Audio API (oscillators, no files). Each is under 200ms, with a 5ms attack and an exponential decay. One volume setting (0–100%, default 60%) scales the peak gain (0.25 × volume). Earcons never play over Saarathi's voice, except `mic open` (the user's own action). Try them in the prototype: **Earcons** row.

| Earcon | When | Notes (Hz @ start ms, length ms) | Character |
| --- | --- | --- | --- |
| `mic open` | Space down / listening starts | sine 587 @0 (70) → 880 @80 (100) | rising fifth, 180ms |
| `mic closed` | Space up / utterance sent | sine 880 @0 (70) → 587 @80 (100) | falling fifth, 180ms |
| `thinking` | every 1.2s once waiting passes 1.5s, until speech starts | triangle 440 @0 (45), half gain | soft tick |
| `done` | a reply finished | sine 1047 + 1568 together (160), 0.6 / 0.35 gain | a small open chord, settled |
| `error` | any problem state | triangle 311 @0 (80) → 233 @90 (100) | low, falling, 190ms |
| `confirm` | a yes/no question or a hand-off | sine 659 @0 (45), 659 @65 (45), 988 @130 (60) | "da-da-dee?", 190ms |

This replaces the voice-client's current four earcons (`ready`, `heard`, `working`, `error`), in W3.

## Accessibility contract

- Landmarks: `header` (brand + status), `main`, and a skip link to the talk key.
- Headings: `h1` Saarathi → `h2` per section (Now [visually hidden], You can say, Results…, Conversation, Behind the scenes) → `h3` per product, per turn and in the panel.
- Don't double-speak: Saarathi's voice is the reader. The log is `aria-live="off"`, and only the tiny status region speaks. The "Let my screen reader read replies" setting silences Saarathi and announces captions politely instead.
- Colour is never the only signal: states are words, problems are words plus a rule, and the lamps are decorative.
- `lang` on every Telugu and Hindi string, including the trilingual Start label and brand.
- **W1 prototype result:** 13 states × 2 directions × 2 themes × 3 widths = 156 axe-core 4.14 runs, **0 violations**, no horizontal overflow at 390px or at 200% zoom.

## Where each region's data comes from

| Region | Source |
| --- | --- |
| Status line | `useSaarathi()` (`installed`, `connected`), session `lang` / `lang_locked`, settings, `navigator.onLine` + backend reachability |
| Caption | the chunk being played (`text`, `text_en`, `tts_lang`); for the user, `understanding.chosen_transcript` + `normalized_query_en` |
| Results list | **the extension's `SearchResult.items`** (structured: `spokenTitle`, `price.display`, `rating`, `reviewCount`, `reasons`, `url`); `display.heading` for the heading. `display.bullets` are flat strings ("Option 1, …, 13999 rupees, rated …") and are only the fallback. |
| Compare table | `display.table` (`caption`, `columns`, `rows`, `summary_en`) |
| Confirm block | the backend asks in a plain `reply` (no structured item), so the page uses `understanding.intent === 'add_to_cart'` + `slots.item_ref` / `quantity` against the items it already holds |
| Hand-off | the extension's `needs_user` (`kind`, `prompt`) |
| Stage track | `task.progress.stage` |
| Behind the scenes | `log` arrays from `/api/understand` and `/api/respond` + extension timings + chunk `text_en` / `text` |

## Do's and Don'ts

- **Do** let type carry hierarchy: size first, then weight, then a rule. Use colour last, and only the one accent.
- **Do** keep every state's three parts (earcon, line, visual) in step: if the screen says it, the voice says it.
- **Do** keep English chrome short and literal ("Hold Space to talk", "Problem: …").
- **Don't** use chat bubbles, cards with icons on top, pills as decoration, gradients, glass, glowing orbs, sparkles, emoji, shadows, or centred layouts.
- **Don't** use the accent for anything but listening, including links, focus, success and errors.
- **Don't** make Yes look more "primary" than No.
- **Don't** set Indic text at Latin line-heights.

## Open questions

1. **Pick A or B** (recommendation: A).
2. **State words in the session language?** The large state word ("Listening…", "Thinking…") is English in both prototypes. For a Telugu reader it could be "వింటున్నాను…" with the English small below. That needs a native speaker's check, like `fixed_prompts.py` does.
3. **Spoken progress in Telugu and Hindi.** The extension's progress messages are English. Options: (a) one localized fixed line per stage, baked like the other prompts (a small `backend/` change, W4); (b) speak the English with browser speech; (c) earcon only. Recommendation: (a).
4. **Confirm on phones:** Yes/No still sits below the fold at 390px when the question is long. W2 will scroll the confirm block into view on entering the state, rather than shrink the caption further.
