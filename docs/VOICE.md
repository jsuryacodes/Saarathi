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
agent.on('caption', (c) => …);    // {who, text, textEn?, lang?, index?, total?}: captions and the conversation log
agent.on('display', (d) => …);    // the backend's display: heading, bullets, table, links
agent.on('status', (t) => …);     // progress ("Searching Amazon for …") and problems
agent.on('log', (l) => …);        // timings of every ASR / LLM / MT / TTS / extension step
agent.on('understood', (u) => …); // the whole /api/understand answer (transcripts, intent, slots, language)
agent.on('greeting', (on) => …);  // the greeting started / ended or was skipped
agent.on('error', (e) => …);      // {kind: 'offline' | 'backend', message}: a turn failed (it is also spoken)
agent.on('progress', (p) => …);   // the extension's {stage, message} + {command, text, lang}: the line spoken for it
agent.on('question', (q) => …);   // Amazon waits on the user: sign-in, security check, code, cart question; null when over
agent.on('extension', (x) => …);  // {results: [task.result payloads]} or {error: {code, reason}}, once per turn
startButton.onclick = () => agent.start();   // must be a click: it unlocks audio and asks for the mic
```

`agent.stop()` (Esc), `agent.hush()` (push to talk pressed: like stop, but a question from Amazon stays open for the answer), `agent.say(textEn)` (a line in the session language when idle), `agent.repeat()`, `agent.sendText(text)`, `agent.sendAudio(wav)`, `agent.setListening(on)`, `agent.rate` (0.75–1.5), `agent.mode = {simpler, ageing}`, `agent.voice = 'female' | 'male'`, `agent.quiet = true` (Saarathi says nothing and asks the backend for no audio, for a page whose screen reader reads the captions; earcons still play), `agent.language = 'te' | 'hi' | 'en' | undefined` (sent as `lang`; undefined = automatic). `agent.greetingKey = 'greeting' | 'choose_modes'` (what the greeting loop plays), `agent.expect = 'modes' | undefined` (sent as `expect` while the user chooses shopping modes, BACKEND.md §2).

**Push to talk** (what `apps/web` uses) instead of a VAD listener: leave `listener` out, open the microphone with `createPushToTalk({ onLevel, onLimit })` on the Start click, then `ptt.begin()` on Space down and `agent.sendAudio(ptt.end())` on Space up (`end()` returns null for a tap). Without `handsFree`, the greeting plays once, straight on, each line followed by `press_space` ("Hold the space bar while you speak…"); `greetingCycles`, `greetingGapMs` and `dormant` override that. `apps/web` also runs `createVadListener` itself for hands-free (so the talk mode can change mid-session): `agent.hush()` on speech start, `agent.sendAudio(wav)` on speech end; its `onLevel` drives a level meter. Capture is an AudioWorklet at the microphone's rate, resampled to 16 kHz (`resample()` in `wav.ts`).

**Push to talk inside the agent** (what `apps/voice` uses): pass `recorder: createRecorder`, then `agent.startTalking()` / `agent.stopTalking()` (hold) or `agent.pushToTalk()` (tap). `handsFree: true` (or `agent.setHandsFree(on)`) runs the `listener` instead.

The VAD files (Silero model, worklet, onnxruntime-web wasm, about 16 MB) must be served at `/vad/`. With Vite, add the plugin:

```ts
// vite.config.ts
import { voiceAssets } from '@saarathi/voice-client/vite';
export default defineConfig({ plugins: [voiceAssets()] });
```

Not `public/`: onnxruntime-web loads its `.mjs` with a dynamic `import()`, and Vite's dev server refuses to import from `public/`.

## Behaviour

| What               | How                                                                                                                                                                                                                                                                                                                                           |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hands-free         | Silero VAD v5 in the browser. A pause of 1 s ends the utterance; clips are capped at 18 s (Bhashini's limit is about 20 s).                                                                                                                                                                                                                   |
| Greeting           | After Start: the greeting in Telugu, Hindi and English with 5 s of listening after each, twice, then "I am still here" (BACKEND.md §5). Skipped once the language is locked.                                                                                                                                                                  |
| Barge-in           | Talking while Saarathi speaks stops it at once. While it speaks, the VAD needs clearer, longer speech (echo cancellation removes most of its own voice; this catches the rest).                                                                                                                                                               |
| A new request wins | A new utterance aborts the turn in flight: backend calls, the extension task and the audio.                                                                                                                                                                                                                                                   |
| Cart safety        | The extension's "Add …?" question is answered yes **only** for the exact ASIN the backend released after the user's spoken yes (`intent: confirm`). Any other one is asked of the user (`question` event, spoken): their next utterance answers it, and only a clear yes (`intent: confirm`) adds the item.                                   |
| Progress           | The extension's progress is spoken from pre-recorded lines in the session language (`progress_*` in `/api/prompts`, BACKEND.md §4), newest first: a new one cuts off the last. It waits while a first prompt plays. Lines spoken while Amazon works keep the state `working`.                                                                 |
| Sign-in, checks    | `login_required`, `captcha`, `otp`: the prompt is spoken (`signin_needed` pre-recorded), the task waits and carries on by itself; push to talk (`hush()`) doesn't cancel it, a new request does.                                                                                                                                              |
| Speed              | Starts as soon as possible: the extension starts while "now speaking Hindi" plays, and TTS for the next two chunks is fetched while one plays.                                                                                                                                                                                                |
| Never silent       | No audio for a chunk → browser speech. Audio not ready after 6 s → browser speech, when the browser has a voice for that language (`audioWaitMs`). Backend unreachable → a spoken line in the session language. Extension errors go to `/api/respond`, which speaks them. Backend forgot the session (restart) → a new session and one retry. |
| Earcons            | `apps/web/DESIGN.md` "Sound": mic open (rising), mic closed (falling), a soft tick from 1.5 s of waiting (never over speech), done, error, confirm (cart question, sign-in). One volume.                                                                                                                                                      |
| Repeat             | Replays the last answer from cached audio: instant, no backend call.                                                                                                                                                                                                                                                                          |

## The talk key (default) and hands-free listening

The microphone records **only while the user talks to Saarathi**:

- **Hold Space** while you speak and let go to send, or **tap Space**, speak, and **tap it again**. The **Talk (Space)** button does the same as a tap. In the text box, Space types a space, so there **Ctrl + Space** is the talk key.
- Pressing Space while Saarathi speaks interrupts it.
- After Start, each greeting is followed by "Hold the space bar while you speak, then let go" in the same language (`press_space` prompt).
- **Hands-free listening** (Settings, off by default) uses voice detection and reacts to any speech nearby: fine in a quiet room, not in a demo hall. `createVoiceAgent({ handsFree })`, `agent.setHandsFree(on)`.
- API: `agent.startTalking()` / `agent.stopTalking()` (hold), `agent.pushToTalk()` (tap), `agent.recording`. Clips under 0.4 s are ignored.

## Ending the session

Saying **"thank you"**, **"bye"**, **"that's all"**, **"धन्यवाद"**, **"शुक्रिया"**, **"ధన్యవాదాలు"**, **"బై"** … as the whole sentence ends the session in that language: Saarathi says goodbye (`play_first: "goodbye"`), the backend returns `local_action: "end"`, and the agent stops listening and recording, forgets the session and emits `ended`. "Thank you, now show me phones" is a request, not a goodbye. Start or Space begins a new session.

## Troubleshooting the microphone

Every failure is spoken, not just shown:

| Saarathi says                             | Cause                          | Fix                                                                        |
| ----------------------------------------- | ------------------------------ | -------------------------------------------------------------------------- |
| "The microphone is blocked …"             | Chrome permission denied       | Address bar → site settings → Microphone: Allow, then **Resume listening** |
| "I cannot find a microphone …"            | No input device                | Plug one in, then **Resume listening**                                     |
| "The microphone is busy in another app …" | Another app holds it           | Close it, then **Resume listening**                                        |
| "Hands-free listening could not start …"  | The voice detector didn't load | Use the talk key (Space) now; see the console for the cause                |

If the console shows `VadAssetsError` or a 404 for `/vad/ort-wasm-simd-threaded.mjs?import`, the dev server isn't serving the detector files: restart `pnpm --filter @saarathi/voice dev`. (Seen once on 2026-10-11 after the dev server had been running for over an hour through several config reloads: it ended up serving the detector from the repo root's Vite cache. `apps/voice/vite.config.ts` now pins `root` and `cacheDir`.)

## Accessibility (apps/voice)

- One large Start button; `role="status"` state line; keyboard: hold <kbd>Space</kbd> to talk (<kbd>Ctrl</kbd>+<kbd>Space</kbd> in the text box), <kbd>Esc</kbd> stops.
- The conversation log has `role="log"` but `aria-live="off"` by default, so screen-reader users don't hear every answer twice (once from Saarathi, once from the screen reader). A setting turns it on.
- Saarathi's lines carry `lang="te"` / `lang="hi"`, so a screen reader switches voice; the English source is shown under each line for sighted helpers.
- Results are real lists, a `<table>` with `<caption>` and `scope` headers for comparisons, and links that say they open a new tab.
- Settings: speed, very simple words (`mode.simpler`), fewer options and shorter sentences (`mode.ageing`, also slows to 0.9×), sounds on or off.
- High contrast in light and dark, rem-based sizes (zoom to 200% works), visible focus.
- "How each answer was made": every Bhashini, NVIDIA and extension step with its time.
