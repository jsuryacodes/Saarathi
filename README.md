# Saarathi

A voice-first assistant that lets blind and low-vision users shop and browse by talking and listening.

- **Website** (`apps/web/`, React, owned by a teammate) listens, understands, and speaks.
- **Chrome extension** (`apps/extension/`) is the hands and eyes: it receives a structured task from the website, browses Amazon.in in the same Chrome, streams progress, and returns structured results. It never speaks or listens itself.
- **Mobile app**: later.

The website and extension talk directly in the same browser (no server). The contract lives in [`packages/protocol`](packages/protocol) and is documented in [`docs/PROTOCOL.md`](docs/PROTOCOL.md).

## Repo map

| Path                        | What                                                           |
| --------------------------- | -------------------------------------------------------------- |
| `packages/protocol`         | `@saarathi/protocol`: zod schemas + types. Source of truth.    |
| `packages/extension-client` | `@saarathi/extension-client`: SDK + React hook for the website |
| `apps/extension`            | The WXT (Manifest V3) Chrome extension                         |
| `apps/test-console`         | Vite page on `localhost:5174` to drive the extension           |
| `apps/web`                  | Teammate's React website (reserved)                            |
| `docs/`                     | Build plan, protocol, integration guide                        |

## Setup

Requires Node 22.12+ and pnpm (`corepack enable` if missing).

```sh
pnpm install
pnpm test        # vitest
pnpm typecheck   # tsc in every package
pnpm lint        # eslint + prettier --check
pnpm build       # builds every package/app
```

## Status

Built milestone by milestone, see [`docs/BUILD_PLAN.md`](docs/BUILD_PLAN.md) §9.
