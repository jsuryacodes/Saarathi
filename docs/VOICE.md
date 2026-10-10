# Voice client

`@saarathi/voice-client` is the browser side of one Saarathi voice turn. `apps/voice` is a working, accessible page built on it (http://localhost:5176). The teammate's React site (`apps/web`) can use the same package: everything below works from any framework.

```
mic ─► Silero VAD (in the browser) ─► 16 kHz WAV ─► POST /api/understand ─► play_first / reply ─► done
                                                                       └► commands ─► extension (Amazon.in)
                                                                                    ─► POST /api/respond ─► spoken reply
```

## Run it

```sh
# 1. Backend (keys in backend/.env)
cd backend && .venv\Scripts\python -m uvicorn app.main:app --port 8000
# 2. Extension: pnpm build, then Load unpacked apps/extension/.output/chrome-mv3 (see README)
# 3. Voice page
pnpm --filter @saarathi/voice dev        # http://localhost:5176
```

Press **Start Saarathi**, allow the microphone, and talk ("मुझे 20000 के अंदर फोन दिखाओ", "పదిహేను వేల లోపు ఫోన్ చూపించు", "earphones under 2000"). No microphone? Type in the box instead. `VITE_BACKEND_URL` changes the backend URL (a URL, never a key).

## Use it in another app

```ts
import { createSaarathiClient } from '@saarathi/extension-client';
import {
  createBackendApi, createEarcons, createPlayer, createVadListener, createVoiceAgent,
} from '@saarathi/voice-client';

const agent = createVoiceAgent({
  api: createBackendApi(import.meta.env.VITE_BACKEND_URL ?? 'http://localhost:8000'),
  extension: createSaarathiClient({ app: 'web' }),
  player: createPlayer(),
  earcons: createEarcons(),
  listener: (events) => createVadListener({ ...events, assetPath: '/vad/' }),
});
agent.on('state', (s) => …);      // off | listening | thinking | working | speaking
agent.on('caption', (c) => …);    // {who: 'user' | 'saarathi', text, textEn?}: the conversation log
agent.on('display', (d) => …);    // the backend's display: heading, bullets, table, links
agent.on('status', (t) => …);     // progress ("Searching Amazon for …") and problems
agent.on('log', (l) => …);        // timings of every ASR / LLM / MT / TTS / extension step
startButton.onclick = () => agent.start();   // must be a click: it unlocks audio and asks for the mic
```

`agent.stop()` (Esc), `agent.repeat()`, `agent.sendText(text)`, `agent.setListening(on)`, `agent.rate`, `agent.mode = {simpler, ageing}`.

The VAD files (Silero model, worklet, onnxruntime-web wasm, about 16 MB) must be served at `/vad/`. With Vite, add the plugin:

```ts
// vite.config.ts
import { voiceAssets } from '@saarathi/voice-client/vite';
export default defineConfig({ plugins: [voiceAssets()] });
```

Not `public/`: onnxruntime-web loads its `.mjs` with a dynamic `import()`, and Vite's dev server refuses to import from `public/`.

## Behaviour

| What               | How                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hands-free         | Silero VAD v5 in the browser. A pause of 1 s ends the utterance; clips are capped at 18 s (Bhashini's limit is about 20 s).                                                                                                                                                                                                                                                                           |
| Greeting           | After Start: the greeting in Telugu, Hindi and English with 5 s of listening after each, twice, then "I am still here" (BACKEND.md §5). Skipped once the language is locked.                                                                                                                                                                                                                          |
| Barge-in           | Talking while Saarathi speaks stops it at once. While it speaks, the VAD needs clearer, longer speech (echo cancellation removes most of its own voice; this catches the rest).                                                                                                                                                                                                                       |
| A new request wins | A new utterance aborts the turn in flight: backend calls, the extension task and the audio.                                                                                                                                                                                                                                                                                                           |
| Cart safety        | The extension's "Add …?" question is answered yes **only** for the exact ASIN the backend released after the user's spoken yes (`intent: confirm`). Everything else is declined.                                                                                                                                                                                                                      |
| Speed              | Starts as soon as possible: the extension starts while "now speaking Hindi" plays, and TTS for the next two chunks is fetched while one plays.                                                                                                                                                                                                                                                        |
| Never silent       | No audio for a chunk → browser speech. Audio not ready after 6 s (the sandbox once took 24.7 s for one English sentence) → browser speech, when the browser has a voice for that language (`audioWaitMs`). Backend unreachable → a spoken line in the session language. Extension errors go to `/api/respond`, which speaks them. Backend forgot the session (restart) → a new session and one retry. |
| Earcons            | Rising tone: ready. Blip: heard you. Soft tick every 2 s: working on Amazon. Low tone: error. Can be turned off.                                                                                                                                                                                                                                                                                      |
| Repeat             | Replays the last answer from cached audio: instant, no backend call.                                                                                                                                                                                                                                                                                                                                  |

## Accessibility (apps/voice)

- One large Start button; `role="status"` state line; keyboard: <kbd>Esc</kbd> stops, <kbd>Ctrl</kbd>+<kbd>Space</kbd> pauses or resumes listening.
- The conversation log has `role="log"` but `aria-live="off"` by default, so screen-reader users don't hear every answer twice (once from Saarathi, once from the screen reader). A setting turns it on.
- Saarathi's lines carry `lang="te"` / `lang="hi"`, so a screen reader switches voice; the English source is shown under each line for sighted helpers.
- Results are real lists, a `<table>` with `<caption>` and `scope` headers for comparisons, and links that say they open a new tab.
- Settings: speed, very simple words (`mode.simpler`), fewer options and shorter sentences (`mode.ageing`, also slows to 0.9×), sounds on or off.
- High contrast in light and dark, rem-based sizes (zoom to 200% works), visible focus.
- "How each answer was made": every Bhashini, NVIDIA and extension step with its time.
