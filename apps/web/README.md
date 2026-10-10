# apps/web

The Saarathi voice website (`@saarathi/web`): it listens, speaks and shows, and drives the extension (`@saarathi/extension-client`) and the backend (`VITE_BACKEND_URL`).

**Status: W1, design direction.** Only a static prototype exists so far. The design spec, with every screen state, is in [`DESIGN.md`](DESIGN.md).

```sh
pnpm --filter @saarathi/web proto         # prototype on http://localhost:5173
pnpm --filter @saarathi/web proto:shots   # every state × 1440/1024/390 px × light/dark (+ 200% zoom), axe on each
```

Prototype URL parameters: `?dir=a|b`, `&state=start|greeting|idle|listening|understanding|working|speaking|compare|confirming|handoff|error|offline|panel`, `&theme=light|dark`, `&lang=te|hi|en`. The controls at the bottom of the page set the same parameters and play the earcons. `proto:shots` uses the installed Google Chrome (set `CHROME_PATH` to use another) and writes to `prototype/shots/` (gitignored); the side-by-side boards go to `design/`.
