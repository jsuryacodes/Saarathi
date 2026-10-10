"""English sentences → (MT) → chunked TTS. Never raises for MT/TTS failures: it degrades and says so.

  en:     normalise → chunks of ≤26 words → TTS
  te/hi:  normalise → batches of ≤45 words → MT en→xx → normalise again → chunks of ≤26 words → TTS
If MT fails for a batch, that batch is spoken in English (degraded: mt_failed_spoke_english).
If TTS fails for a chunk, its audio_url is null (degraded: tts_failed_use_browser_speech).

TTS modes (the sandbox is slow: Telugu takes 6-10 s per chunk and serves one request at a time):
  "first" (default): synthesise only chunk 1, which is just the first sentence so audio starts sooner. The rest come
           back with audio_pending=true; the web app calls POST /api/tts {lang: tts_lang, text} for chunk N+1
           while chunk N plays.
  "all":   synthesise every chunk, one at a time, before replying.
  "none":  no TTS at all (captions only, or the web app does all of it).
"""

import asyncio

from app.clients import bhashini
from app.clients.http import UpstreamError
from app.config import get_settings
from app.schemas import Chunk, LogEntry, RespondResponse
from app.services import text_prep

MT_FAILED = "mt_failed_spoke_english"
TTS_FAILED = "tts_failed_use_browser_speech"


async def _gather_limited(coros, limit: int):
    sem = asyncio.Semaphore(max(1, limit))

    async def run(c):
        async with sem:
            return await c

    return await asyncio.gather(*(run(c) for c in coros), return_exceptions=True)


def _pieces(text: str, first: bool) -> list[str]:
    """TTS chunks of ≤26 words. For the very first chunk of a reply, keep only one sentence (starts faster)."""
    chunks = text_prep.chunk(text, text_prep.TTS_MAX_WORDS)
    if first and chunks:
        sents = text_prep.sentences(chunks[0])
        if len(sents) > 1:
            rest = " ".join(sents[1:])
            chunks = [sents[0], *text_prep.chunk(rest + " " + " ".join(chunks[1:]), text_prep.TTS_MAX_WORDS)]
    return [c for c in chunks if c.strip()]


async def speak(lang: str, sentences_en: list[str] | str, gender: str | None = None,
                tts: str = "first") -> RespondResponse:
    """Returns a RespondResponse with chunks in order. `display` is left empty for the caller to fill."""
    s = get_settings()
    if isinstance(sentences_en, str):
        sentences_en = [sentences_en]
    english = text_prep.normalize_for_speech(" \n".join(x for x in sentences_en if x and x.strip()))
    out = RespondResponse(lang=lang)
    if not english:
        return out

    # 1. Translate (te/hi) one sentence per call (≤45 words). Live test: the Telugu MT model reorders sentences
    # inside a multi-sentence batch ("Option 2" came out before "Option 1"). Each item: (english, spoken, tts lang)
    batches = [b for sent in text_prep.sentences(english) for b in text_prep.chunk(sent, text_prep.MT_MAX_WORDS)]
    spoken: list[tuple[str, str, str]]
    if lang == "en":
        spoken = [(b, b, "en") for b in batches]
    else:
        results = await _gather_limited((bhashini.translate(lang, b) for b in batches), s.mt_parallel)
        spoken = []
        for b, res in zip(batches, results):
            if isinstance(res, UpstreamError):
                out.log.append(LogEntry(stage=f"mt_en_{lang}", ms=0, detail=f"failed: {res.message}"))
                if MT_FAILED not in out.degraded:
                    out.degraded.append(MT_FAILED)
                spoken.append((b, b, "en"))
            elif isinstance(res, BaseException):
                raise res
            else:
                text, ms, model = res
                out.log.append(LogEntry(stage=f"mt_en_{lang}", ms=ms, detail=model))
                spoken.append((b, text_prep.normalize_for_speech(text) or b, lang))

    # 2. Chunk for TTS and synthesise (all, only the first, or none).
    pieces: list[tuple[str, str, str]] = []
    for n, (text_en, text, tts_lang) in enumerate(spoken):
        for c in _pieces(text, first=(n == 0 and tts == "first")):
            pieces.append((text_en, c, tts_lang))
    todo = len(pieces) if tts == "all" else (1 if tts == "first" else 0)
    results = await _gather_limited((bhashini.tts(tl, t, gender) for _, t, tl in pieces[:todo]), s.tts_parallel)
    for i, (text_en, text, tts_lang) in enumerate(pieces):
        chunk = Chunk(text_en=text_en, text=text, tts_lang=tts_lang, audio_pending=i >= todo)
        if i < todo:
            res = results[i]
            if isinstance(res, UpstreamError):
                out.log.append(LogEntry(stage=f"tts_{tts_lang}", ms=0, detail=f"failed: {res.message}"))
                if TTS_FAILED not in out.degraded:
                    out.degraded.append(TTS_FAILED)
            elif isinstance(res, BaseException):
                raise res
            else:
                chunk.audio_url, ms, model = res
                out.log.append(LogEntry(stage=f"tts_{tts_lang}", ms=ms, detail=model))
        out.chunks.append(chunk)
    return out
