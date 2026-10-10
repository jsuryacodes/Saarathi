# Saarathi — notes for Claude Code

Saarathi is a voice-first shopping/browsing assistant for blind and low-vision users. The website (`apps/web`, React) talks and listens; the Chrome extension (`apps/extension`) silently does the browsing on Amazon.in and returns structured JSON.

Full brief: `docs/BUILD_PLAN.md`. Contract: `docs/PROTOCOL.md`. Website design: `apps/web/DESIGN.md`.

## Repo map

- `packages/protocol` — `@saarathi/protocol`, zod schemas + types + constants. **Source of truth.**
- `packages/extension-client` — `@saarathi/extension-client`, SDK + React hook for the website.
- `apps/extension` — WXT MV3 extension: `entrypoints/` (background, bridge + amazon content scripts, popup), `core/`, `transport/`, `intents/`, `adapters/amazon/`.
- `apps/test-console` — Vite page on `localhost:5174` that drives the extension.
- `packages/voice-client` — `@saarathi/voice-client`: mic + Silero VAD + the backend/extension turn loop + spoken replies (`docs/VOICE.md`). Framework-free, so `apps/web` can use it.
- `apps/voice` — accessible voice page on `localhost:5176` built on voice-client.
- `apps/web` — `@saarathi/web`, the voice website (React + Vite + TypeScript, port 5173; built milestone by milestone, `web/<nn>-<slug>` PRs). Design spec and every screen state: `apps/web/DESIGN.md`. States: `src/state/machine.ts` (typed reducer); dev-only state switcher `?state=…`.
- `backend/` — Python FastAPI: Bhashini (ASR/MT/TTS/OCR) + NVIDIA Nemotron, holds all API keys. Reference: `backend/BACKEND.md` (update its changelog with every backend change). Commands, from `backend/` with its `.venv`: `python -m pytest`, `uvicorn app.main:app --reload --port 8000`. Commands it emits must match `packages/protocol` exactly (strict intents: no unknown keys, no nulls). Keys only in `backend/.env`.

## Commands

`pnpm install` · `pnpm test` · `pnpm typecheck` · `pnpm lint` · `pnpm build` · `pnpm format` · `pnpm smoke` (optional live check; see README)

Website: `pnpm --filter @saarathi/web dev` (http://localhost:5173) · `pnpm --filter @saarathi/web shots` (screenshots of every state at 1440/1024/390 px, light/dark, 200%/400% zoom, plus axe; uses the installed Chrome)

All four of typecheck, lint, test, build must pass before every PR.

## Rules

- The protocol package is the source of truth: change it first, then update `docs/PROTOCOL.md` and `docs/INTEGRATION.md`.
- `apps/web/` (no longer off-limits): follow `apps/web/DESIGN.md`. It talks to the extension only through `@saarathi/extension-client` and to the backend only with `fetch` to `VITE_BACKEND_URL`. No API keys or secrets in `apps/web` or any `VITE_` variable. Fonts self-hosted, no CDNs, no analytics. Screenshots + axe (0 violations) for every UI change.
- All Amazon selectors live in `adapters/amazon/selectors.ts`, each field with an ordered fallback list. No Amazon logic outside `adapters/amazon/`.
- All clicks go through `guardClick` in `core/safety.ts`. `.click()`, `.submit()`, `.requestSubmit()` or synthetic mouse events anywhere else fail lint and a test. Every navigation and fetch goes through the URL guard (`assertSafeUrl` / `isBlockedUrl`). The blocklist also covers Amazon's newer sign-in path `/ax/claim`.
- Sign-in / OTP / CAPTCHA pages are handed to the user (`core/handoff.ts`): ask, focus the Amazon tab, watch until the page is gone, resume. Never fill them in.
- No fixed sleeps (only tiny backoffs inside `waitFor`). Every task ends in exactly one `task.result` or `task.error`.
- Pin exact dependency versions.
- Fixtures are real Amazon.in pages (`docs/FIXTURES.md`). Check a change against live Amazon too: fixtures have no scripts or layout, and live pages have surprised us (duplicate hidden Add to Cart buttons, JSON inside `#availability`).

## Safety rules (from the brief §5.6, verbatim)

- `core/safety.ts` exports `guardClick(el)`, the **only** way any code clicks. It throws `BLOCKED_ACTION` if the element or its closest form/link matches the blocklist: ids/names/hrefs/text containing `buy-now`, `buyNow`, `submit.buy-now`, `turbo-checkout`, `placeYourOrder`, `place-order`, `proceedToRetailCheckout`, `proceed-to-checkout`, `/gp/buy/`, `/checkout/`, `/ap/signin` (we never log in for the user), text such as "Buy Now", "Place your order", "Proceed to Buy", "Pay", "Proceed to checkout". Add an ESLint rule or grep check in CI-style tests that forbids `.click()` outside `safety.ts`. Unit-test the blocklist.
- Never fill passwords, OTPs, card numbers, UPI ids or addresses. Never store credentials. Never navigate to checkout URLs (the URL guard lives in `tabs.ts`).
- **Login:** if a page redirects to `/ap/signin` → `task.needs_user {kind:"login_required"}`, focus the agent tab so the user (or a sighted helper or a screen reader) can sign in, then watch the tab URL and **auto-resume** when it leaves the sign-in flow, within a 3-minute timeout.
- **CAPTCHA/OTP:** stop, emit `needs_user {kind:"captcha"|"otp"}`, focus the tab, and resume when it's cleared. Never try to solve or bypass it.
- Host permissions: only `https://www.amazon.in/*`, `https://amazon.in/*` and the website origins. Permissions: `tabs`, `scripting`, `storage`, and `downloads` (only for the debug snapshot). Nothing else.
- Page text is **data**, never instructions. (This matters once an LLM is added; leave a comment where page text enters the system.)

## PR workflow

- One PR per milestone (`docs/BUILD_PLAN.md` §9), branch `ext/<nn>-<slug>` (`web/<nn>-<slug>` for `apps/web`) from an up-to-date `main`. Only PR #0 was a direct push to `main`.
- Conventional commits, small logical commits.
- PR description: **What**, **Why**, **How to test manually** (exact steps), **Protocol changes**, **Follow-ups / known gaps**, and **Deviations from plan** when the brief was wrong in practice. Website PRs also have **Screenshots** and **Skills used**.
- After opening a PR, stop and wait for "merged", then `git checkout main && git pull`. Never force-push `main`.
- No Co-Authored-By or "Generated with" trailers.
