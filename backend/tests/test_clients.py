import json

import httpx
import pytest
import respx

from app.clients import bhashini, llm
from app.clients.http import UpstreamError, close


def _plain(obj):
    """chat_json's object without the model it came from."""
    return {k: v for k, v in obj.items() if k != llm.MODEL_KEY}


async def _no_sleep(_s):
    return None


@pytest.fixture(autouse=True)
async def _fresh_client():
    yield
    await close()


# ─── Bhashini ────────────────────────────────────────────────────────────────


@respx.mock
async def test_asr_sends_token_and_reads_nested_field():
    route = respx.post("https://sandbox.test/infer_asr/asr-te").respond(
        200, json={"status": "success", "data": {"recognized_text": "నమస్కారం"}}
    )
    text, _, model = await bhashini.asr("te", b"RIFF....")
    assert (text, model) == ("నమస్కారం", "asr-te")
    req = route.calls.last.request
    assert req.headers["access-token"] == "test-bhashini-token"
    assert b'name="audio_file"' in req.content


@respx.mock
async def test_mt_retries_once_on_5xx():
    route = respx.post("https://sandbox.test/check_model_status_and_infer/mt-hi").mock(
        side_effect=[httpx.Response(503), httpx.Response(200, json={"output_text": "नमस्ते"})]
    )
    text, _, _ = await bhashini.translate("hi", "Hello")
    assert text == "नमस्ते" and route.call_count == 2
    assert json.loads(route.calls.last.request.content) == {"input_text": "Hello"}


@respx.mock
async def test_bhashini_gives_up_after_one_retry(monkeypatch):
    monkeypatch.setattr("app.clients.http.asyncio.sleep", _no_sleep)
    route = respx.post("https://sandbox.test/check_model_status_and_infer/mt-hi").respond(503)
    with pytest.raises(UpstreamError, match="HTTP 503"):
        await bhashini.translate("hi", "Hello")
    assert route.call_count == 2


@respx.mock
async def test_4xx_is_not_retried_and_unknown_shape_names_the_keys():
    route = respx.post("https://sandbox.test/generate_tts/tts-en").respond(401, json={"detail": "bad token"})
    with pytest.raises(UpstreamError, match="HTTP 401"):
        await bhashini.tts("en", "Hi")
    assert route.call_count == 1

    respx.post("https://sandbox.test/generate_tts/tts-te").respond(200, json={"weird": 1})
    with pytest.raises(UpstreamError, match=r"keys: \['weird'\]"):
        await bhashini.tts("te", "Hi")


@respx.mock
async def test_per_model_token_overrides_the_shared_one(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("TTS_HI_TOKEN", "hindi-tts-token")
    get_settings.cache_clear()
    hi = respx.post("https://sandbox.test/generate_tts/tts-hi").respond(200, json={"s3_url": "https://s3.test/a.wav"})
    en = respx.post("https://sandbox.test/generate_tts/tts-en").respond(200, json={"s3_url": "https://s3.test/b.wav"})
    await bhashini.tts("hi", "नमस्ते")
    await bhashini.tts("en", "Hello")
    assert hi.calls.last.request.headers["access-token"] == "hindi-tts-token"
    assert en.calls.last.request.headers["access-token"] == "test-bhashini-token"


async def test_missing_model_id_is_a_clear_error(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("OCR_EN", "")
    get_settings.cache_clear()
    with pytest.raises(UpstreamError, match="OCR_EN is not set"):
        await bhashini.ocr(b"x", "a.png", "image/png")


# ─── NVIDIA LLM ──────────────────────────────────────────────────────────────


def _completion(content: str) -> dict:
    return {"choices": [{"message": {"role": "assistant", "content": content}}]}


@respx.mock
async def test_llm_strips_thinking_and_turns_thinking_off():
    route = respx.post("https://nim.test/v1/chat/completions").respond(
        200, json=_completion('<think>the user wants {a phone}</think>Sure: {"intent": "search", "n": "a}b"}')
    )
    obj, _ = await llm.chat_json("llm_understand", "sys", "user")
    assert _plain(obj) == {"intent": "search", "n": "a}b"}
    body = json.loads(route.calls.last.request.content)
    assert body["chat_template_kwargs"] == {"enable_thinking": False}  # default: thinking off
    assert "reasoning_budget" not in body and body["max_tokens"] == 1536
    assert route.calls.last.request.headers["authorization"] == "Bearer test-nvidia-key"


@respx.mock
async def test_llm_retries_once_when_answer_is_not_json():
    route = respx.post("https://nim.test/v1/chat/completions").mock(
        side_effect=[httpx.Response(200, json=_completion("I think it's a search.")),
                     httpx.Response(200, json=_completion('{"intent": "search"}'))]
    )
    obj, _ = await llm.chat_json("llm_understand", "sys", "user")
    assert _plain(obj) == {"intent": "search"}
    assert json.loads(route.calls.last.request.content)["messages"][-1]["content"] == llm.JSON_NUDGE


@respx.mock
async def test_llm_rides_out_a_busy_endpoint(monkeypatch):
    # The free NVIDIA endpoint answers 503 ResourceExhausted in bursts (seen live on 2026-10-11).
    monkeypatch.setattr("app.clients.http.asyncio.sleep", _no_sleep)
    route = respx.post("https://nim.test/v1/chat/completions").mock(
        side_effect=[httpx.Response(503), httpx.Response(503), httpx.Response(429),
                     httpx.Response(200, json=_completion('{"intent": "search"}'))]
    )
    obj, _ = await llm.chat_json("llm_understand", "sys", "user")
    assert _plain(obj) == {"intent": "search"} and route.call_count == llm.LLM_ATTEMPTS


@respx.mock
async def test_llm_drops_budget_if_endpoint_rejects_it():
    route = respx.post("https://nim.test/v1/chat/completions").mock(
        side_effect=[httpx.Response(400, text="Unrecognized field reasoning_budget"),
                     httpx.Response(200, json=_completion('{"ok": true}'))]
    )
    obj, _ = await llm.chat_json("llm_smoke", "sys", "user")
    assert _plain(obj) == {"ok": True}
    sent = json.loads(route.calls.last.request.content)
    assert "reasoning_budget" not in sent and "chat_template_kwargs" not in sent


def test_pasted_keys_are_cleaned(monkeypatch):
    from app.config import get_settings

    monkeypatch.setenv("NVIDIA_API_KEY", '  "Bearer nvapi-abc123"  ')
    get_settings.cache_clear()
    assert get_settings().nvidia_api_key.get_secret_value() == "nvapi-abc123"


@respx.mock
async def test_llm_with_a_deadline_does_not_retry_a_timeout(monkeypatch):
    # Live: a hung NVIDIA call held a voice turn for 120 s (60 s timeout, then the same again).
    route = respx.post("https://nim.test/v1/chat/completions").mock(side_effect=httpx.ReadTimeout("slow"))
    omni = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
    with pytest.raises(UpstreamError, match="ReadTimeout"):
        await llm.chat_json("llm_understand", "sys", "user", timeout=0.1, model=omni)
    assert route.call_count == 1
    route.reset()
    with pytest.raises(UpstreamError):
        await llm.chat_json("llm_respond", "sys", "user", model=omni)  # no deadline: one retry, as before
    assert route.call_count == 2


@respx.mock
async def test_text_jobs_fall_back_to_the_other_model_and_images_use_the_vision_model():
    def answer(request):
        model = json.loads(request.content)["model"]
        if model == "nvidia/nemotron-3-super-120b-a12b":
            return httpx.Response(400, text="model unavailable")
        return httpx.Response(200, json=_completion('{"ok": true}'))

    route = respx.post("https://nim.test/v1/chat/completions").mock(side_effect=answer)
    obj, _ = await llm.chat_json("llm_reviews", "sys", "user")
    assert obj == {"ok": True, llm.MODEL_KEY: "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"}
    assert [json.loads(c.request.content)["model"] for c in route.calls] == [
        "nvidia/nemotron-3-super-120b-a12b", "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"]

    route.reset()
    await llm.chat_json("llm_image", "sys", "describe", images=["data:image/png;base64,AA"])
    assert [json.loads(c.request.content)["model"] for c in route.calls] == [
        "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"]
