import asyncio

import pytest

from app.clients import bhashini
from app.clients.http import UpstreamError
from app.services import speech


async def test_hedged_returns_the_fast_answer_without_a_second_call():
    calls = []

    async def make():
        calls.append(1)
        return "ok"

    assert await speech.hedged(make, after=0.05) == "ok" and len(calls) == 1


async def test_hedged_sends_a_second_call_when_the_first_straggles():
    calls = []

    async def make():
        calls.append(1)
        await asyncio.sleep(5 if len(calls) == 1 else 0.01)  # the first call is the 7-second straggler
        return f"call {len(calls)}"

    started = asyncio.get_running_loop().time()
    assert await speech.hedged(make, after=0.05) == "call 2"
    assert asyncio.get_running_loop().time() - started < 1


async def test_hedged_survives_one_failure_and_raises_when_both_fail():
    calls = []

    async def one_fails():
        calls.append(1)
        if len(calls) == 1:
            await asyncio.sleep(0.1)
            raise UpstreamError("mt_en_te", "HTTP 500")
        await asyncio.sleep(0.2)
        return "second"

    assert await speech.hedged(one_fails, after=0.05) == "second"

    async def both_fail():
        await asyncio.sleep(0.06)
        raise UpstreamError("mt_en_te", "HTTP 500")

    with pytest.raises(UpstreamError):
        await speech.hedged(both_fail, after=0.01)


async def test_first_chunk_tts_starts_before_the_other_sentences_are_translated(monkeypatch):
    events = []

    async def translate(lang, text):
        if text.startswith("Two"):
            await asyncio.sleep(0.1)  # a slow sentence
        events.append(f"mt:{text}")
        return f"{lang} {text}", 10, "mt"

    async def tts(lang, text, gender=None):
        events.append(f"tts:{text}")
        return f"https://s3.test/{len(events)}.wav", 10, "tts"

    monkeypatch.setattr(speech, "MT_HEDGE_S", 5)
    monkeypatch.setattr(bhashini, "translate", translate)
    monkeypatch.setattr(bhashini, "tts", tts)
    r = await speech.speak("hi", ["One is quick.", "Two is slow."], tts="first")
    assert events.index("tts:hi One is quick.") < events.index("mt:Two is slow.")
    assert [c.text for c in r.chunks] == ["hi One is quick.", "hi Two is slow."]
    assert r.chunks[0].audio_url and not r.chunks[0].audio_pending and r.chunks[1].audio_pending
