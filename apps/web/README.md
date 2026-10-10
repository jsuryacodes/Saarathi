# apps/web

The Saarathi voice website (`@saarathi/web`, React + Vite + TypeScript): it listens, speaks and shows, and drives the extension (`@saarathi/extension-client`) and the backend (`VITE_BACKEND_URL`). Design and every screen state: [`DESIGN.md`](DESIGN.md).

```sh
pnpm --filter @saarathi/web dev     # http://localhost:5173
pnpm --filter @saarathi/web shots   # screenshots + axe of every state (installed Chrome; CHROME_PATH overrides)
```

**Status: W2, the shell.** Layout, tokens, fonts, the state machine (`src/state/machine.ts`), settings (`src/settings.ts`, dialog in `src/ui/SettingsDialog.tsx`) and the accessible structure are in place; Space / click on the talk key and Esc drive the states. Voice (W3), the extension (W4) and hands-free mode, shortcuts and the live panel (W5) come next.

**Dev state switcher:** in `dev`, add `?state=start|greeting|idle|listening|understanding|working|speaking|compare|confirming|handoff|error|missing|offline|panel|settings`, `&lang=te|hi|en` and `&theme=light|dark` (or use the links at the bottom of the page) to see any state with sample data. `&shot` hides the links. Not part of production builds.

`shots` writes every state at 1440, 1024 and 390 px in light and dark, plus 200% and 400% zoom and Hindi samples, to `shots/` (gitignored), runs axe-core on each, and fails on any violation, horizontal overflow or console error. The boards in `design/` are the PR screenshots.
