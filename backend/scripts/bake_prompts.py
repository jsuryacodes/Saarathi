"""Pre-record the fixed prompts (7 keys × te/hi/en) to WAV so the greeting and error lines play instantly and offline.

    python -m scripts.bake_prompts            # writes backend/baked_audio/<lang>/<key>.wav
    then copy baked_audio/ to apps/web/public/audio/

Lines longer than the TTS limit are synthesised in chunks and joined into one WAV.
"""

import asyncio
import base64
import io
import sys
import wave

from app.clients import bhashini, http
from app.clients.http import UpstreamError
from app.config import BACKEND_DIR, LANGS
from app.fixed_prompts import FIXED_PROMPTS
from app.services import text_prep

OUT = BACKEND_DIR / "baked_audio"


async def _download(url: str) -> bytes:
    if url.startswith("data:"):
        return base64.b64decode(url.split(",", 1)[1])
    r = await http.client().get(url, timeout=30.0)
    r.raise_for_status()
    return r.content


def _join_wavs(parts: list[bytes]) -> bytes:
    if len(parts) == 1:
        return parts[0]
    out = io.BytesIO()
    with wave.open(io.BytesIO(parts[0])) as first:
        params = first.getparams()
    with wave.open(out, "wb") as w:
        w.setparams(params)
        for p in parts:
            with wave.open(io.BytesIO(p)) as r:
                if (r.getnchannels(), r.getsampwidth(), r.getframerate()) != params[:3]:
                    raise ValueError("TTS chunks have different WAV formats")
                w.writeframes(r.readframes(r.getnframes()))
    return out.getvalue()


async def bake_one(lang: str, key: str, text: str) -> None:
    chunks = text_prep.chunk(text_prep.normalize_for_speech(text), text_prep.TTS_MAX_WORDS)
    parts = []
    for c in chunks:
        url, _, _ = await bhashini.tts(lang, c)
        parts.append(await _download(url))
    path = OUT / lang / f"{key}.wav"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(_join_wavs(parts))
    print(f"OK   {lang}/{key}.wav")


async def main(keys: list[str]) -> int:
    """Bakes the named prompts (e.g. `goodbye press_space`), or all of them when none are named."""
    unknown = set(keys) - set(FIXED_PROMPTS)
    if unknown:
        print(f"unknown prompt keys: {', '.join(sorted(unknown))}")
        return 2
    prompts = {k: v for k, v in FIXED_PROMPTS.items() if not keys or k in keys}
    failed = 0
    for key, by_lang in prompts.items():
        for lang in LANGS:
            try:
                await bake_one(lang, key, by_lang[lang])
            except (UpstreamError, ValueError, OSError) as e:
                failed += 1
                print(f"FAIL {lang}/{key}: {e}")
    await http.close()
    total = len(prompts) * len(LANGS)
    print(f"\n{total - failed}/{total} prompts baked into {OUT}")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main(sys.argv[1:])))
