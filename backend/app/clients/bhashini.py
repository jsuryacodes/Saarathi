"""Bhashini / AnuvaadHub sandbox: ASR, MT, TTS, OCR.

Endpoints (from the sandbox's /openapi.json):
  ASR  POST /infer_asr/{model_id}                    multipart  audio_file
  MT   POST /check_model_status_and_infer/{model_id} json       {"input_text": "..."}
  TTS  POST /generate_tts/{model_id}                 json       {"text": "...", "gender": "female"}
  OCR  POST /check_ocr_status_and_infer/{model_id}   multipart  file
All take an `access-token` header. Responses look like {"status": "success", "data": {<field>: ...}, "code": 200}.
Confirmed live (2026-10-11): ASR → data.recognized_text, MT → data.output_text, TTS → data.s3_url (a WAV on S3).
OCR's field (decoded_text?) is still unconfirmed. Each call searches for its key list (first match wins) and names
the keys it saw if none match.
"""

from typing import Any

from app.clients import http
from app.clients.http import UpstreamError
from app.config import get_settings

ASR_KEYS = ("recognized_text", "transcript", "transcription", "output_text", "text", "result")
MT_KEYS = ("output_text", "translated_text", "translation", "target_text", "output", "text")
TTS_KEYS = ("s3_url", "audio_url", "url", "audio", "output")
OCR_KEYS = ("decoded_text", "ocr_text", "output_text", "text", "output", "result")


def find_value(obj: Any, keys: tuple[str, ...]) -> Any:
    """Breadth-first search of nested dicts/lists for the first key in `keys` (by priority) with a value."""
    for key in keys:
        queue = [obj]
        while queue:
            cur = queue.pop(0)
            if isinstance(cur, dict):
                v = cur.get(key)
                if isinstance(v, str) and v.strip():
                    return v
                if isinstance(v, list) and v and all(isinstance(i, str) for i in v):
                    return " ".join(v)
                queue.extend(x for x in cur.values() if isinstance(x, (dict, list)))
            elif isinstance(cur, list):
                queue.extend(x for x in cur if isinstance(x, (dict, list)))
    return None


def _keys_seen(obj: Any) -> list[str]:
    return sorted(obj.keys()) if isinstance(obj, dict) else [type(obj).__name__]


def _headers(stage: str) -> dict[str, str]:
    token = get_settings().bhashini_token(stage)
    if not token:
        raise UpstreamError(stage, f"BHASHINI_ACCESS_TOKEN (or {stage.upper()}_TOKEN) is not set in backend/.env")
    return {"access-token": token, "accept": "application/json"}


def _model(stage: str, env_name: str, model_id: str) -> str:
    if not model_id:
        raise UpstreamError(stage, f"model ID {env_name} is not set in backend/.env")
    return model_id


async def _call(stage: str, path: str, keys: tuple[str, ...], timeout: float | None = None, **kwargs) -> tuple[str, int]:
    s = get_settings()
    r, ms = await http.post(
        stage, f"{s.bhashini_base_url}{path}", timeout=timeout or s.http_timeout_s, headers=_headers(stage), **kwargs
    )
    try:
        data = r.json()
    except ValueError:
        raise UpstreamError(stage, f"response was not JSON: {r.text[:120]}") from None
    value = find_value(data, keys)
    if value is None:
        raise UpstreamError(stage, f"no {keys[0]} in response (keys: {_keys_seen(data)})")
    return value.strip(), ms


async def asr(lang: str, wav: bytes, filename: str = "speech.wav") -> tuple[str, int, str]:
    stage = f"asr_{lang}"
    model = _model(stage, f"ASR_{lang.upper()}", get_settings().asr_model(lang))
    text, ms = await _call(stage, f"/infer_asr/{model}", ASR_KEYS, files={"audio_file": (filename, wav, "audio/wav")})
    return text, ms, model


async def translate(target_lang: str, text_en: str) -> tuple[str, int, str]:
    stage = f"mt_en_{target_lang}"
    model = _model(stage, f"MT_EN_{target_lang.upper()}", get_settings().mt_model(target_lang))
    text, ms = await _call(stage, f"/check_model_status_and_infer/{model}", MT_KEYS, json={"input_text": text_en})
    return text, ms, model


async def tts(lang: str, text: str, gender: str | None = None) -> tuple[str, int, str]:
    """Returns a playable URL: the S3 WAV link, or a data: URL if the service sends base64 audio."""
    stage = f"tts_{lang}"
    s = get_settings()
    model = _model(stage, f"TTS_{lang.upper()}", s.tts_model(lang))
    value, ms = await _call(
        stage, f"/generate_tts/{model}", TTS_KEYS, timeout=s.tts_timeout_s,
        json={"text": text, "gender": gender or s.tts_gender},
    )
    if value.startswith(("http://", "https://", "data:")):
        return value, ms, model
    if len(value) > 200:  # bare base64 audio
        return f"data:audio/wav;base64,{value}", ms, model
    raise UpstreamError(stage, "TTS returned no audio URL")


async def ocr(image: bytes, filename: str, content_type: str) -> tuple[str, int, str]:
    stage = "ocr_en"
    model = _model(stage, "OCR_EN", get_settings().ocr_en)
    text, ms = await _call(
        stage, f"/check_ocr_status_and_infer/{model}", OCR_KEYS, files={"file": (filename, image, content_type)}
    )
    return text, ms, model
