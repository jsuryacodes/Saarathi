import pytest
from fastapi.testclient import TestClient

from app.main import BAKED_AUDIO, app

from .conftest import search_result, understanding

client = TestClient(app)


def test_health_reports_keys_without_leaking_them():
    r = client.get("/health")
    assert r.status_code == 200
    body = r.json()
    assert body["bhashini_token_set"] and body["nvidia_key_set"] and body["missing_model_ids"] == []
    assert "test-nvidia-key" not in r.text and "test-bhashini-token" not in r.text


def test_full_turn_over_http(fake):
    sid = client.post("/api/session").json()["session_id"]
    fake.understanding = understanding("search", lang="en", query="phone", budget_max_inr=15000)
    u = client.post("/api/understand", data={"session_id": sid}, files={"audio": ("a.wav", b"RIFF", "audio/wav")})
    assert u.status_code == 200, u.text
    assert u.json()["commands"][0]["params"] == {"query": "phone", "maxPrice": 15000}

    r = client.post("/api/respond", json={"session_id": sid, "intent": "search", "extension_result": search_result()})
    assert r.status_code == 200, r.text
    assert r.json()["chunks"] and r.json()["lang"] == "en"


def test_chosen_language_locks_the_session(fake):
    sid = client.post("/api/session").json()["session_id"]
    fake.understanding = understanding("search", lang="te", query="phone")
    u = client.post(
        "/api/understand", data={"session_id": sid, "lang": "te"}, files={"audio": ("a.wav", b"RIFF", "audio/wav")}
    )
    assert u.status_code == 200, u.text
    assert fake.asr_calls == ["te"]  # only the chosen language's ASR, not all three
    assert u.json()["lang"] == "te" and u.json()["lang_locked"] is True
    assert client.post("/api/understand", data={"session_id": sid, "text": "hi", "lang": "ta"}).status_code == 400


def test_bad_input_is_400():
    assert client.post("/api/understand", data={"session_id": "nope", "text": "hi"}).status_code == 400
    sid = client.post("/api/session").json()["session_id"]
    assert client.post("/api/understand", data={"session_id": sid}).status_code == 400
    assert client.post("/api/translate", json={"target_lang": "ta", "text_en": "hi"}).status_code == 400
    assert client.post("/api/analyze/image", json={"image_url": "https://evil.test/x.png"}).status_code == 400


def test_prompts_have_every_key_in_three_languages():
    from typing import get_args

    from app.schemas import FixedPromptKey

    p = client.get("/api/prompts").json()
    assert set(get_args(FixedPromptKey)) <= set(p)
    assert all(set(v) == {"te", "hi", "en"} and all(v.values()) for v in p.values())
    # The extension's stages each have a line (progress narration in the user's language).
    assert {k for k in p if k.startswith("progress_")} >= {"progress_searching", "progress_still_working"}


def test_bake_keeps_only_audio_that_says_our_line():
    from scripts.bake_prompts import says

    assert says("Reading the results.", "reading the results")
    assert says("ఫలితాలు చదువుతున్నాను.", "ఫలితాలలు చదువుతున్ననాను.")  # ASR's own small errors pass
    assert says("धन्यवाद। काम आगे बढ़ रहा है।", "धन््यवाद, उक काम आगे बढ रहा है.")
    # Seen live: the shared sandbox returned another caller's sentence for "Picking the best options."
    assert not says("Picking the best options.", "I remove Van Hewson Cotton Main Solid Slim Fit from your shopping cart.")
    assert not says("Searching Amazon.", "Adding it to your cart.")


@pytest.mark.skipif(not BAKED_AUDIO.is_dir(), reason="baked_audio/ is git-ignored: run scripts.bake_prompts")
def test_fixed_prompts_are_served_as_audio():
    r = client.get("/audio/te/greeting.wav")
    assert r.status_code == 200 and r.content[:4] == b"RIFF"
    assert client.get("/audio/../app/main.py").status_code == 404


def test_voice_app_origin_is_allowed():
    r = client.options("/api/session", headers={"Origin": "http://localhost:5176", "Access-Control-Request-Method": "POST"})
    assert r.headers.get("access-control-allow-origin") == "http://localhost:5176"
