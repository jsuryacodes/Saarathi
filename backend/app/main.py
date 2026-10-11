"""FastAPI routes. Run: uvicorn app.main:app --reload --port 8000 (from backend/). Docs at /docs."""

import logging
import time
from collections import deque
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from app import session as sessions
from app.clients import bhashini, http
from app.clients.http import UpstreamError
from app.config import LANGS, get_settings
from app.fixed_prompts import FIXED_PROMPTS
from app.schemas import (
    AnalyzeRequest,
    ImageRequest,
    LogEntry,
    RespondRequest,
    RespondResponse,
    SessionResponse,
    SpeakRequest,
    TranslateRequest,
    TtsMode,
    TtsRequest,
    UnderstandResponse,
)
from app.services import agent, analyze, speech, text_prep

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
log = logging.getLogger("saarathi")

MAX_UPLOAD_BYTES = 5 * 1024 * 1024
# Pre-recorded fixed prompts (scripts/bake_prompts.py), git-ignored. Served at /audio/<lang>/<key>.wav.
BAKED_AUDIO = Path(__file__).resolve().parent.parent / "baked_audio"


@asynccontextmanager
async def lifespan(_app: FastAPI):
    s = get_settings()
    if s.missing_models():
        log.warning("model IDs not set in backend/.env: %s", ", ".join(s.missing_models()))
    if not BAKED_AUDIO.is_dir():
        log.warning("no baked_audio/: run `python -m scripts.bake_prompts` so /audio can serve the fixed prompts")
    yield
    await http.close()


app = FastAPI(title="Saarathi backend", version="0.1.0", lifespan=lifespan)

# Public deployment guard (PUBLIC_MODE=1 on Vercel). The keys never leave this server; this keeps it from being a free
# Bhashini / NVIDIA proxy for anyone: only the endpoints the website uses, only from the website's origin (CORS_ORIGINS),
# and a per-IP rate limit. A script can fake an Origin header, so the rate limit is the real cap.
PUBLIC_PATHS = {"/health", "/api/session", "/api/prompts", "/api/understand", "/api/respond", "/api/tts", "/api/speak"}
# ponytail: per-instance memory; a Vercel Firewall rate-limit rule or a shared KV store if abuse shows up.
_hits: dict[str, deque[float]] = {}


@app.middleware("http")  # added before CORS, so CORS wraps it: preflights pass and refusals carry CORS headers
async def public_guard(request: Request, call_next):
    s = get_settings()
    path = request.url.path
    if not s.public_mode or path.startswith("/audio/"):
        return await call_next(request)
    if path not in PUBLIC_PATHS:
        return JSONResponse({"detail": "Not found"}, status_code=404)
    if path != "/health" and request.headers.get("origin") not in s.cors_list:
        return JSONResponse({"detail": "This API only serves the Saarathi website."}, status_code=403)
    fwd = request.headers.get("x-forwarded-for") or (request.client.host if request.client else "?")
    ip = fwd.split(",")[0].strip()
    now = time.monotonic()
    q = _hits.setdefault(ip, deque())
    while q and now - q[0] > 86400:
        q.popleft()
    if len(q) >= s.rate_per_day or sum(1 for t in q if now - t < 60) >= s.rate_per_minute:
        return JSONResponse({"detail": "Too many requests. Please wait a minute."}, status_code=429)
    q.append(now)
    return await call_next(request)


app.add_middleware(
    CORSMiddleware,
    allow_origins=get_settings().cors_list,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type"],
)
if BAKED_AUDIO.is_dir():
    app.mount("/audio", StaticFiles(directory=BAKED_AUDIO), name="audio")


@app.exception_handler(UpstreamError)
async def upstream_error(_req: Request, e: UpstreamError):
    log.warning("upstream failed: %s", e)
    return JSONResponse(status_code=502, content={"detail": str(e)})


@app.exception_handler(RequestValidationError)
async def validation_error(_req: Request, e: RequestValidationError):
    first = e.errors()[0] if e.errors() else {}
    where = ".".join(str(p) for p in first.get("loc", []) if p != "body")
    return JSONResponse(status_code=400, content={"detail": f"{where}: {first.get('msg', 'invalid request')}"})


@app.exception_handler(ValueError)
async def value_error(_req: Request, e: ValueError):
    return JSONResponse(status_code=400, content={"detail": str(e)})


def _session(session_id: str) -> sessions.Session:
    s = sessions.get(session_id)
    if not s:
        raise HTTPException(400, "unknown session_id: call POST /api/session first")
    return s


async def _read_upload(f: UploadFile, kind: str) -> bytes:
    data = await f.read(MAX_UPLOAD_BYTES + 1)
    if not data:
        raise HTTPException(400, f"{kind} is empty")
    if len(data) > MAX_UPLOAD_BYTES:
        raise HTTPException(400, f"{kind} must be under 5 MB")
    return data


# ─── Turn loop ────────────────────────────────────────────────────────────────


@app.get("/health")
async def health():
    s = get_settings()
    if s.public_mode:
        return {"ok": True}  # nothing about the configuration on a public server
    return {
        "ok": True,
        "bhashini_token_set": s.bhashini_token_set(),
        "nvidia_key_set": bool(s.nvidia_api_key.get_secret_value()),
        "missing_model_ids": s.missing_models(),
        "llm_model": s.nvidia_model,
        "llm_text_model": s.nvidia_text_model or s.nvidia_model,
        "languages": list(LANGS),
    }


@app.post("/api/session", response_model=SessionResponse)
async def new_session():
    s = sessions.create()
    return SessionResponse(session_id=s.id, lang=s.lang, lang_locked=s.lang_locked)


@app.get("/api/prompts")
async def fixed_prompts():
    return FIXED_PROMPTS


@app.post("/api/understand", response_model=UnderstandResponse)
async def understand(
    session_id: str = Form(...),
    audio: UploadFile | None = File(None),
    text: str | None = Form(None),
    capabilities: str | None = Form(None, description="Comma-separated intent names from the extension's hello_ack"),
    tts: TtsMode = Form("first", description="first | all | none (see BACKEND.md §4)"),
    lang: str | None = Form(None, description="te | hi | en: the language the user chose; omit for automatic"),
    expect: str | None = Form(None, description="modes: the user is choosing shopping modes (BACKEND.md §4)"),
):
    s = _session(session_id)
    s.tts = tts
    if lang is not None:
        if lang not in LANGS:
            raise HTTPException(400, "lang must be te, hi or en")
        # The user picked a language in settings: lock to it (only that ASR model runs, replies in it).
        s.lang, s.lang_locked = lang, True
    if (audio is None) == (not (text and text.strip())):
        raise HTTPException(400, "send exactly one of audio or text")
    if text and get_settings().public_mode and text_prep.word_count(text) > 60:
        raise HTTPException(400, "text is too long")
    wav = await _read_upload(audio, "audio") if audio is not None else None
    caps = {c.strip() for c in capabilities.split(",") if c.strip()} if capabilities else None
    if expect not in (None, "", "modes"):
        raise HTTPException(400, "expect must be modes, or left out")
    return await agent.understand(s, audio=wav, text=text, capabilities=caps, expect=expect or None)


@app.post("/api/respond", response_model=RespondResponse)
async def respond(req: RespondRequest):
    return await agent.respond(_session(req.session_id), req)


# ─── Building blocks ──────────────────────────────────────────────────────────


@app.post("/api/asr")
async def asr(audio: UploadFile = File(...), lang: str | None = Form(None)):
    if lang is not None and lang not in LANGS:
        raise HTTPException(400, "lang must be te, hi or en")
    wav = await _read_upload(audio, "audio")
    transcripts, entries = {}, []
    for l in [lang] if lang else LANGS:
        try:
            text, ms, model = await bhashini.asr(l, wav)
            transcripts[l] = text
            entries.append(LogEntry(stage=f"asr_{l}", ms=ms, detail=model))
        except UpstreamError as e:
            entries.append(LogEntry(stage=f"asr_{l}", ms=0, detail=f"failed: {e.message}"))
    if not transcripts:
        raise UpstreamError("asr", "; ".join(e.detail or "" for e in entries))
    return {"transcripts": transcripts, "log": entries}


@app.post("/api/speak", response_model=RespondResponse)
async def speak(req: SpeakRequest):
    if get_settings().public_mode and text_prep.word_count(req.text_en) > 150:
        raise HTTPException(400, "text_en is too long")
    return await speech.speak(req.lang, req.text_en, req.gender, tts=req.tts)


@app.post("/api/translate")
async def translate(req: TranslateRequest):
    if text_prep.word_count(req.text_en) > 50:
        raise HTTPException(400, "text_en must be 50 words or fewer (use /api/speak for longer text)")
    text, ms, _ = await bhashini.translate(req.target_lang, req.text_en)
    return {"text": text, "ms": ms}


@app.post("/api/tts")
async def tts(req: TtsRequest):
    text = text_prep.normalize_for_speech(req.text)
    if text_prep.word_count(text) > 30:
        raise HTTPException(400, "text must be 30 words or fewer (use /api/speak for longer text)")
    url, ms, _ = await bhashini.tts(req.lang, text, req.gender)
    return {"audio_url": url, "ms": ms}


@app.post("/api/ocr")
async def ocr(image: UploadFile = File(...), clean: bool = Form(True)):
    if image.content_type not in ("image/jpeg", "image/png"):
        raise HTTPException(400, "image must be jpg or png")
    data = await _read_upload(image, "image")
    text, ms, _ = await bhashini.ocr(data, image.filename or "image", image.content_type)
    out = {"text": text, "ms": ms, "clean": None}
    if clean and text.strip():
        out["clean"], _ = await analyze.clean_ocr(text)
    return out


@app.post("/api/analyze/product")
async def analyze_product(req: AnalyzeRequest):
    obj, _ = await analyze.clean_product(req.data)
    return obj


@app.post("/api/analyze/reviews")
async def analyze_reviews(req: AnalyzeRequest):
    obj, _ = await analyze.summarize_reviews(req.data)
    return obj


@app.post("/api/analyze/compare")
async def analyze_compare(req: AnalyzeRequest):
    if not isinstance(req.data, list):
        raise HTTPException(400, "data must be a list of 2 or 3 products")
    obj, _ = await analyze.compare(req.data, req.context)
    return obj


@app.post("/api/analyze/similar")
async def analyze_similar(req: AnalyzeRequest):
    if not isinstance(req.data, dict) or not isinstance(req.data.get("candidates"), list):
        raise HTTPException(400, "data must be {base, candidates[]}")
    picks, _ = await analyze.similar(req.data.get("base") or {}, req.data["candidates"])
    return {"picks": picks}


@app.post("/api/analyze/image")
async def analyze_image(req: ImageRequest):
    text, _ = await analyze.describe_image(req.image_url, req.kind)
    return {"text_en": text}
