"""Live check of every outside API with your real keys. Prints OK/FAIL and the time for each call.

    python -m scripts.smoke_live                         # MT, TTS, LLM (and OCR if you pass --image)
    python -m scripts.smoke_live sample_te.wav           # also ASR on that clip with all three models
    python -m scripts.smoke_live --raw                   # print each sandbox response so you can check field names
    python -m scripts.smoke_live --image label.png

Keys are never printed.
"""

import argparse
import asyncio
import json
import sys
import time

from app.clients import bhashini, http, llm
from app.clients.http import UpstreamError
from app.config import LANGS, get_settings

_raw = False


async def _show_raw(stage: str, path: str, **kwargs) -> None:
    """One extra call that prints the raw JSON, to confirm the field names in clients/bhashini.py."""
    s = get_settings()
    try:
        r, _ = await http.post("raw", f"{s.bhashini_base_url}{path}", timeout=s.http_timeout_s,
                               headers={"access-token": s.bhashini_token(stage)}, **kwargs)
        print("     raw:", json.dumps(r.json(), ensure_ascii=False)[:600])
    except Exception as e:  # noqa: BLE001 - diagnostics only
        print("     raw: failed:", e)


async def check(name: str, coro, results: dict) -> bool:
    t = time.perf_counter()
    try:
        out = await coro
    except UpstreamError as e:
        print(f"FAIL {name:<16} {e.message}")
        results[name] = None
        return False
    ms = int((time.perf_counter() - t) * 1000)
    value = out[0] if isinstance(out, tuple) else out
    results[name] = value
    print(f"OK   {name:<16} {ms:>6} ms  {str(value)[:90]}")
    return True


def _nvidia_key_hint(key: str) -> None:
    """Explain a 401 without ever printing the key."""
    if not key.startswith("nvapi-"):
        print("     hint: NVIDIA_API_KEY should start with 'nvapi-'. Check you pasted the NVIDIA key, not another one.")
    elif any(c.isspace() for c in key) or len(key) < 60:
        print("     hint: NVIDIA_API_KEY looks cut short or has spaces in it. Copy it again from build.nvidia.com.")
    else:
        print("     hint: the key is well-formed but NVIDIA refused it: it may be revoked or expired. Make a new one.")


async def main() -> int:
    global _raw
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Telugu/Hindi in any Windows console
    ap = argparse.ArgumentParser()
    ap.add_argument("wav", nargs="?", help="16 kHz mono WAV, under 20 s (default: reuse the TTS audio)")
    ap.add_argument("--image", help="jpg/png for OCR")
    ap.add_argument("--raw", action="store_true", help="print raw sandbox responses")
    args = ap.parse_args()
    _raw = args.raw
    s = get_settings()
    res: dict = {}

    print(f"Bhashini token(s) set:     {s.bhashini_token_set()}")
    print(f"NVIDIA_API_KEY set:        {bool(s.nvidia_api_key.get_secret_value())}")
    if s.missing_models():
        print(f"Missing model IDs:         {', '.join(s.missing_models())}")
    print()

    ok = True
    sample = "This phone costs 32999 rupees and is rated 4.3 stars."
    for lang in ("te", "hi"):
        ok &= await check(f"mt_en_{lang}", bhashini.translate(lang, sample), res)
        if _raw and s.mt_model(lang):
            await _show_raw(f"mt_en_{lang}", f"/check_model_status_and_infer/{s.mt_model(lang)}", json={"input_text": sample})
    spoken = {"en": "Hello, I am Saarathi.", "hi": "नमस्ते, मैं सारथी हूँ।", "te": "నమస్కారం, నేను సారథి."}
    for lang, text in spoken.items():
        ok &= await check(f"tts_{lang}", bhashini.tts(lang, text), res)
        if _raw and s.tts_model(lang):
            await _show_raw(f"tts_{lang}", f"/generate_tts/{s.tts_model(lang)}", json={"text": text, "gender": s.tts_gender})

    # ASR: your clip with all three models, or else each language's TTS audio fed back to its own model.
    clips: dict[str, bytes] = {}
    if args.wav:
        wav = open(args.wav, "rb").read()
        clips = {lang: wav for lang in LANGS}
    else:
        for lang in LANGS:
            url = res.get(f"tts_{lang}")
            if url and url.startswith("http"):
                try:
                    r = await http.client().get(url, timeout=30.0)
                    r.raise_for_status()
                    clips[lang] = r.content
                except Exception as e:  # noqa: BLE001 - diagnostics only
                    print(f"FAIL asr_{lang:<12} could not download the TTS audio to test with: {e}")
                    ok = False
        if clips:
            print("     (ASR input: the TTS audio above; the transcript should match the spoken text)")
    for lang, wav in clips.items():
        ok &= await check(f"asr_{lang}", bhashini.asr(lang, wav), res)
        if _raw and s.asr_model(lang):
            await _show_raw(f"asr_{lang}", f"/infer_asr/{s.asr_model(lang)}", files={"audio_file": ("a.wav", wav, "audio/wav")})

    if args.image:
        img = open(args.image, "rb").read()
        ctype = "image/png" if args.image.lower().endswith(".png") else "image/jpeg"
        ok &= await check("ocr_en", bhashini.ocr(img, args.image, ctype), res)
    llm_ok = await check(
        "llm_json",
        llm.chat_json("llm_smoke", 'Return only {"ok": true, "lang": "<language of the user text>"}.', "నమస్కారం"),
        res,
    )
    if not llm_ok:
        _nvidia_key_hint(s.nvidia_api_key.get_secret_value())
    ok &= llm_ok
    await http.close()

    failed = [k for k, v in res.items() if v is None]
    if ok:
        print("\nAll OK")
    else:
        print(f"\nFailed: {', '.join(failed) or 'see above'}.")
        if any(k.startswith(("asr", "mt", "tts", "ocr")) for k in failed):
            print("For Bhashini failures that say 'no ... in response (keys: ...)', fix the key lists in app/clients/bhashini.py.")
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
