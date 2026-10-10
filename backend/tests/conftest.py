"""Offline test setup: fake keys and model IDs (env vars beat backend/.env), fresh sessions, and fakes for the
Bhashini and NVIDIA clients so no test touches the network."""

import json
from typing import Any

import pytest

from app import session as sessions
from app.clients import bhashini, llm
from app.config import get_settings

FAKE_ENV = {
    "BHASHINI_ACCESS_TOKEN": "test-bhashini-token",
    "NVIDIA_API_KEY": "test-nvidia-key",
    "BHASHINI_BASE_URL": "https://sandbox.test",
    "NVIDIA_BASE_URL": "https://nim.test/v1",
    **{f"ASR_{l}": f"asr-{l.lower()}" for l in ("TE", "HI", "EN")},
    **{f"TTS_{l}": f"tts-{l.lower()}" for l in ("TE", "HI", "EN")},
    "MT_EN_TE": "mt-te",
    "MT_EN_HI": "mt-hi",
    "OCR_EN": "ocr-en",
    "EXTENSION_CAPABILITIES": "search_product,get_product_details,add_to_cart,get_cart",
}


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    for k, v in FAKE_ENV.items():
        monkeypatch.setenv(k, v)
    get_settings.cache_clear()
    sessions.clear_all()
    llm._send_thinking = True
    yield
    get_settings.cache_clear()


class FakeServices:
    """Records calls; `understanding` is what the fake LLM returns for llm_understand."""

    def __init__(self):
        self.asr_calls: list[str] = []
        self.asr_text: dict[str, str] = {"te": "పదిహేను వేల లోపు ఫోన్", "hi": "पंद्रह", "en": "pandra"}
        self.understanding: dict[str, Any] = {}
        self.llm_answers: dict[str, dict] = {}
        self.llm_users: dict[str, str] = {}
        self.fail_mt = False
        self.fail_tts = False

    async def asr(self, lang, wav, filename="speech.wav"):
        self.asr_calls.append(lang)
        return self.asr_text.get(lang, ""), 100, f"asr-{lang}"

    async def translate(self, lang, text):
        if self.fail_mt:
            raise bhashini.UpstreamError(f"mt_en_{lang}", "HTTP 500")
        return f"[{lang}] {text}", 50, f"mt-{lang}"

    async def tts(self, lang, text, gender=None):
        if self.fail_tts:
            raise bhashini.UpstreamError(f"tts_{lang}", "HTTP 500")
        return f"https://s3.test/{lang}/{abs(hash(text))}.wav", 60, f"tts-{lang}"

    async def chat_json(self, stage, system, user, images=None, timeout=None, model=None):
        self.llm_users[stage] = user
        if stage == "llm_understand":
            return dict(self.understanding), 200
        return dict(self.llm_answers.get(stage, {})), 200


@pytest.fixture
def fake(monkeypatch) -> FakeServices:
    f = FakeServices()
    monkeypatch.setattr(bhashini, "asr", f.asr)
    monkeypatch.setattr(bhashini, "translate", f.translate)
    monkeypatch.setattr(bhashini, "tts", f.tts)
    monkeypatch.setattr(llm, "chat_json", f.chat_json)
    return f


def understanding(intent: str, lang: str = "te", conf: float = 0.92, **slots) -> dict:
    return {
        "detected_lang": lang,
        "lang_confidence": conf,
        "chosen_transcript": "…",
        "normalized_query_en": slots.pop("normalized", "phone under 15000"),
        "intent": intent,
        "slots": slots,
        "clarify_question_en": None,
    }


def search_result(n: int = 3) -> dict:
    """A task.result payload shaped like packages/protocol SearchResult."""
    items = [
        {
            "asin": f"B0TEST000{i}",
            "rank": i,
            "title": f"Phone {i} long title",
            "spokenTitle": f"Phone {i}",
            "price": {"amount": 10000 + i * 1000, "currency": "INR", "display": f"₹{10 + i},000"},
            "rating": 4.1,
            "reviewCount": 500,
            "isSponsored": False,
            "url": f"https://www.amazon.in/dp/B0TEST000{i}",
            "score": 0.8,
            "reasons": ["under budget"],
        }
        for i in range(1, n + 1)
    ]
    data = {"query": "phone", "filters": {"maxPrice": 15000}, "totalSeen": 20, "totalAfterFilter": 12,
            "pagesRead": 1, "items": items}
    return {"status": "ok", "intent": "search_product", "data": data, "summary": "Found 12."}


def dumps(o) -> str:
    return json.dumps(o, ensure_ascii=False)
