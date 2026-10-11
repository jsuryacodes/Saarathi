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

Latency (measured live 2026-10-11): most MT calls take 0.3-2 s, but one in ten takes 7 s or more, and a reply waits
for its slowest sentence. So each MT call is hedged (a duplicate goes out if the first isn't back after
MT_HEDGE_S, first answer wins), and in "first" mode chunk 1's TTS starts as soon as sentence 1 is translated,
while the other sentences are still being translated.
"""

import asyncio

from app.clients import bhashini
from app.clients.http import UpstreamError
from app.config import get_settings
from app.schemas import Chunk, LogEntry, RespondResponse
from app.services import text_prep

MT_HEDGE_S = 1.5
MT_FAILED = "mt_failed_spoke_english"
TTS_FAILED = "tts_failed_use_browser_speech"


async def _gather_limited(coros, limit: int):
    sem = asyncio.Semaphore(max(1, limit))

    async def run(c):
        async with sem:
            return await c

    return await asyncio.gather(*(run(c) for c in coros), return_exceptions=True)


async def hedged(make, after: float):
    """Tail-latency guard ("The Tail at Scale"): if make()'s call isn't done after `after` s, start a second one and
    return whichever succeeds first. Only for cheap, idempotent calls that the service can serve in parallel (MT),
    never for TTS, which the sandbox serves one at a time."""
    first = asyncio.ensure_future(make())
    done, _ = await asyncio.wait({first}, timeout=after)
    if done:
        return first.result()
    pending = {first, asyncio.ensure_future(make())}
    error: BaseException | None = None
    while pending:
        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if t.exception() is None:
                for p in pending:
                    p.cancel()
                return t.result()
            error = t.exception()
    assert error is not None
    raise error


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
    mt_sem = asyncio.Semaphore(max(1, s.mt_parallel))

    async def translate(b: str):
        async with mt_sem:
            return await hedged(lambda: bhashini.translate(lang, b), MT_HEDGE_S)

    def spoken_item(b: str, res) -> tuple[str, str, str]:
        if isinstance(res, UpstreamError):
            out.log.append(LogEntry(stage=f"mt_en_{lang}", ms=0, detail=f"failed: {res.message}"))
            if MT_FAILED not in out.degraded:
                out.degraded.append(MT_FAILED)
            return (b, b, "en")
        if isinstance(res, BaseException):
            raise res
        text, ms, model = res
        out.log.append(LogEntry(stage=f"mt_en_{lang}", ms=ms, detail=model))
        return (b, text_prep.normalize_for_speech(text) or b, lang)

    mt_tasks = [] if lang == "en" else [asyncio.ensure_future(translate(b)) for b in batches]

    # In "first" mode, start chunk 1's TTS as soon as sentence 1 is ready, while the rest is still translating.
    early_tts: asyncio.Future | None = None
    early_text = ""
    if tts == "first" and batches:
        if lang == "en":
            first_item = (batches[0], batches[0], "en")
        else:
            first_res = (await asyncio.gather(mt_tasks[0], return_exceptions=True))[0]
            first_item = spoken_item(batches[0], first_res)
        firsts = _pieces(first_item[1], first=True)
        if firsts:
            early_text = firsts[0]
            early_tts = asyncio.ensure_future(bhashini.tts(first_item[2], early_text, gender))

    if lang == "en":
        spoken = [(b, b, "en") for b in batches]
    else:
        results = await asyncio.gather(*mt_tasks, return_exceptions=True)
        start = 1 if tts == "first" and batches else 0  # sentence 1 was translated above
        spoken = ([first_item] if start else []) + [spoken_item(b, r) for b, r in zip(batches[start:], results[start:])]

    # 2. Chunk for TTS and synthesise (all, only the first, or none).
    pieces: list[tuple[str, str, str]] = []
    for n, (text_en, text, tts_lang) in enumerate(spoken):
        for c in _pieces(text, first=(n == 0 and tts == "first")):
            pieces.append((text_en, c, tts_lang))
    todo = len(pieces) if tts == "all" else (1 if tts == "first" else 0)
    if early_tts is not None and pieces and pieces[0][1] == early_text:
        results = list(await asyncio.gather(early_tts, return_exceptions=True))
    else:
        if early_tts is not None:
            early_tts.cancel()
        results = await _gather_limited((bhashini.tts(tl, t, gender) for _, t, tl in pieces[:todo]), s.tts_parallel)
    _attach(out, pieces, todo, results)
    return out


def _attach(out: RespondResponse, pieces: list[tuple[str, str, str]], todo: int, results: list) -> None:
    """Chunks in order: the first `todo` with their TTS result (or the failure), the rest pending."""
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


async def speak_native(lang: str, lines: list[tuple[str, str]], gender: str | None = None,
                       tts: str = "first") -> RespondResponse:
    """Lines already written in `lang` (fixed text, checked by people): [(english, text in lang), …]. No MT: for
    short, important lines that MT gets wrong (it made "hands-free" "free of cost" in Hindi)."""
    out = RespondResponse(lang=lang)
    pieces: list[tuple[str, str, str]] = []
    for n, (en, text) in enumerate(lines):
        for c in _pieces(text_prep.normalize_for_speech(text), first=(n == 0 and tts == "first")):
            pieces.append((en, c, lang))
    todo = len(pieces) if tts == "all" else (1 if tts == "first" and pieces else 0)
    results = await _gather_limited((bhashini.tts(lang, t, gender) for _, t, _ in pieces[:todo]),
                                    get_settings().tts_parallel)
    _attach(out, pieces, todo, results)
    return out
