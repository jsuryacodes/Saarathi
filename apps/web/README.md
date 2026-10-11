# apps/web

The Saarathi voice website (`@saarathi/web`, React + Vite + TypeScript): it listens, speaks and shows, and drives the extension (`@saarathi/extension-client`) and the backend (`VITE_BACKEND_URL`). Design and every screen state: [`DESIGN.md`](DESIGN.md).

```sh
pnpm --filter @saarathi/web dev     # http://localhost:5173
pnpm --filter @saarathi/web shots   # screenshots + axe of every state (installed Chrome; CHROME_PATH overrides)
```

**Status: W3, voice.** Push to talk (hold Space, or tap Space or click once to start and again to send), spoken replies with captions, typed input, fixed prompts, earcons and settings, against the real backend at `VITE_BACKEND_URL` (default `http://localhost:8000`: a URL, never a key). The turn loop is `@saarathi/voice-client`; `src/voice/controller.ts` connects it to the state machine (`src/state/machine.ts`). Next: the extension's progress, results, confirm and hand-off on screen (W4), then hands-free, shortcuts and the live panel (W5).

**Dev state switcher:** in `dev`, add `?state=start|greeting|idle|listening|understanding|working|speaking|compare|confirming|handoff|error|missing|offline|panel|settings`, `&lang=te|hi|en` and `&theme=light|dark` (or use the links at the bottom of the page) to see any state with sample data. `&shot` hides the links. Not part of production builds.

`shots` writes every state at 1440, 1024 and 390 px in light and dark, plus 200% and 400% zoom and Hindi samples, to `shots/` (gitignored), runs axe-core on each, and fails on any violation, horizontal overflow or console error. The boards in `design/` are the PR screenshots.
