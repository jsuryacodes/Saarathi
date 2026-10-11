# apps/web

The Saarathi voice website (`@saarathi/web`, React + Vite + TypeScript): it listens, speaks and shows, and drives the extension (`@saarathi/extension-client`) and the backend (`VITE_BACKEND_URL`). Design and every screen state: [`DESIGN.md`](DESIGN.md).

```sh
pnpm --filter @saarathi/web dev     # http://localhost:5173
pnpm --filter @saarathi/web shots   # screenshots + axe of every state (installed Chrome; CHROME_PATH overrides)
```

**Status: W6, complete.** Push to talk (hold Space, or tap Space or click once to start and again to send), spoken replies with captions, typed input, fixed prompts, earcons and settings, against the real backend at `VITE_BACKEND_URL` (default `http://localhost:8000`: a URL, never a key). While Amazon works, its progress is spoken in the session language from pre-recorded lines (`python -m scripts.bake_prompts` in `backend/`) and shown with a stage track; search results are the extension's structured items; the add-to-cart question shows the item with Yes / No (and Y / N keys); sign-in, security checks and codes are handed to the user; each extension error is said and, when the user has something to do, shown. The turn loop is `@saarathi/voice-client`; `src/voice/controller.ts` connects it to the state machine (`src/state/machine.ts`). W5: hands-free mode (Settings → Talk mode; voice detection in the page, barge-in, the BACKEND.md greeting loop and "I am still here"), every shortcut (Space, Esc, R, + / −, Y / N, D, ?; Alt+key from anywhere) with a "Keyboard shortcuts" section, the behind-the-scenes panel with the extension's stages, and "Let my screen reader read replies" (Saarathi silent, no TTS, its lines in a polite live region). W5.5: the shopping-mode choice at Start (backend `expect=modes`), in the W5 design. W6: run steps and the 2-minute voice demo in the root README, VoiceOver notes below.

## VoiceOver walkthrough notes (macOS, Chrome)

These describe what the markup is built to do. They are expected behaviour, not a recorded session: please run through them once with VoiceOver before a demo.

1. **Start (VO+Space on "Start Saarathi").** Focus moves to the talk key, which reads "Hold Space to talk, or click once to start, again to send, toggle button". The shopping-mode choice is spoken by Saarathi; its checkboxes are under the heading "How do you want to shop?" (VO+Command+H).
2. **Talking.** With VO on, Space on the focused talk key reaches the page (it is a button). VoiceOver itself speaks only the small status region ("Listening", "Thinking", "Working on Amazon"); Saarathi's voice reads the replies, so nothing is said twice.
3. **"Let my screen reader read replies"** (Settings). Saarathi goes silent, and each line it would have said is announced through a polite live region, with `lang` set, so VoiceOver switches to a Telugu or Hindi voice if one is installed (System Settings → Accessibility → Spoken Content).
4. **Headings.** Use VO+Command+H to move between them: Saarathi (h1) → You can say, Results, Conversation, Type instead of speaking, Keyboard shortcuts, Behind the scenes (h2) → each product, turn and pipeline turn (h3). The comparison is a real table (VO+Command+T) with a caption and row and column headers.
5. **Shortcuts.** With VoiceOver's Quick Nav off, plain R, D and ? work. With Quick Nav on, use Option+R, Option+D and so on (Option is Alt). Esc always works.
6. **Cart question.** The Yes / No block is a group headed "Add to your Amazon cart?". Option+Y / Option+N answer from anywhere.
7. **Hand-off.** "Amazon wants you to sign in" appears as a group; the Amazon tab is brought to the front. VoiceOver follows Chrome's tab switch; come back with Command+Option+Left Arrow.

Known gaps: the big state words ("Listening…", "Thinking…") are English only (localization postponed, decision 2 after W1), and the Telugu and Hindi lines need a native speaker's check.

**Dev state switcher:** in `dev`, add `?state=start|greeting|idle|listening|understanding|working|speaking|compare|details|confirming|handoff|error|missing|offline|panel|settings`, `&lang=te|hi|en` and `&theme=light|dark` (or use the links at the bottom of the page) to see any state with sample data. `&shot` hides the links. Not part of production builds.

`shots` writes every state at 1440, 1024 and 390 px in light and dark, plus 200% and 400% zoom and Hindi samples, to `shots/` (gitignored), runs axe-core on each, and fails on any violation, horizontal overflow or console error. The boards in `design/` are the PR screenshots.
