# Saarathi backend: notes for Claude Code (and humans)

Python FastAPI service between the voice website (`apps/web`) and Bhashini (ASR/MT/TTS/OCR) + NVIDIA Nemotron. It is the only place that holds API keys. The extension (`apps/extension`) does all Amazon browsing; the backend never touches Amazon.

## Documentation is part of every change (non-negotiable)

Other people integrate against this backend (the website teammate, the extension, the test console), so the docs must always match the code.

- **Every change** to `backend/` adds a line to the **Changelog** in `BACKEND.md` §9 in the same commit: date, who, what, and any contract change.
- **Endpoint or response shape changed** → update `BACKEND.md` §4 (API reference) and the TypeScript sketch in §5 if the client flow changes. `app/schemas.py` is the contract; the doc must agree with it.
- **New setting** → add it to `BACKEND.md` §7 and to `.env.example` (placeholder only).
- **New file or module** → add it to the code map in `BACKEND.md` §8.
- **Plan step finished or started** → update its Status column in `docs/EXECUTION_PLAN.md`.
- **Found something out about an outside API** (a real field name, a limit, a quirk) → write it in `BACKEND.md` §6 and tick or edit §10 (known gaps).
- Setup or run commands changed → update `README.md`.

## Commands (from `backend/`, with `.venv`)

- `.venv\Scripts\python -m pytest` (offline; all outside APIs mocked) — must pass before every commit.
- `.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000`
- `.venv\Scripts\python -m scripts.smoke_live [clip.wav] --raw` (live, uses real keys)
- `.venv\Scripts\python -m scripts.bake_prompts`

## Rules

- **Secrets only in `backend/.env`** (git-ignored). Never in source, tests, docs, `.env.example`, logs or commit messages. Settings hold them as `SecretStr`; never print them. Before pushing: `git grep -nE "nvapi-[A-Za-z0-9_-]{20,}|eyJhbGci[A-Za-z0-9_.-]{20,}"` must print nothing.
- Commands sent to the extension must match `packages/protocol` exactly: its intents are strict zod objects, so no unknown keys and no `null` values (`search_product` uses `maxPrice`, not `budgetMax`). If the protocol changes, update `services/agent.py` and its tests.
- `add_to_cart` only ever leaves the backend through the confirmation gate in `services/agent.py` (pending action + spoken "yes" within 90 s). Never return it directly.
- Page and review text is untrusted: pass it to the LLM only through `analyze.untrusted()`. The LLM has no tools.
- Turn endpoints degrade instead of failing: an outside-service error becomes a spoken fallback (`degraded`, `play_first`), not a 502.
- Pin exact dependency versions in `requirements*.txt`.
- Never edit `apps/web/` (teammate's).
