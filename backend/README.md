# Saarathi backend

FastAPI service between the voice website (`apps/web`) and the outside services: **Bhashini** (speech recognition, translation, text-to-speech, OCR in Telugu, Hindi and English) and **NVIDIA Nemotron** (understanding requests and writing answers). It is the only place that holds API keys. The Chrome extension still does all the browsing on Amazon.in.

- **Team reference** (architecture, API, integration, safety): [`BACKEND.md`](BACKEND.md)
- **Plan and status:** [`docs/EXECUTION_PLAN.md`](docs/EXECUTION_PLAN.md)

## Setup

Python 3.11+ (tested on 3.14).

```sh
cd backend
python -m venv .venv
.venv\Scripts\activate            # Windows   (macOS/Linux: source .venv/bin/activate)
python -m pip install -r requirements-dev.txt
copy .env.example .env            # macOS/Linux: cp .env.example .env
```

Fill in `backend/.env`:

- `BHASHINI_ACCESS_TOKEN` and `NVIDIA_API_KEY`.
- The 9 sandbox model IDs (`ASR_TE` … `OCR_EN`). Logged in to the sandbox, open `https://canvas.iiit.ac.in/sandboxbeprod/megathon/access-file`.

`.env` is git-ignored. Never commit it, never paste keys into source, docs or chat.

## Run

```sh
uvicorn app.main:app --reload --port 8000
```

- http://localhost:8000/health shows whether the keys are set and lists missing model IDs (never the keys themselves).
- http://localhost:8000/docs is the interactive API.

Quick check without a microphone (typed text instead of audio):

```sh
curl -X POST localhost:8000/api/session
curl -X POST localhost:8000/api/understand -F session_id=<id> -F "text=phone under 15000"
```

## Test

```sh
python -m pytest                                  # offline: every outside API is mocked
python -m scripts.smoke_live sample.wav --raw     # live: real keys, prints OK/FAIL per call
python -m scripts.bake_prompts                    # pre-record the fixed prompts → baked_audio/
```

Copy `baked_audio/` to `apps/web/public/audio/` so the web app can play the greeting and error lines instantly.

Before every push: `git grep -nE "nvapi-[A-Za-z0-9_-]{20,}|eyJhbGci[A-Za-z0-9_.-]{20,}"` must print nothing.
