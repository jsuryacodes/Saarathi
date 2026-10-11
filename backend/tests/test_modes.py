from app import session as sessions
from app.schemas import RespondRequest
from app.services import agent
from app.services.modes import parse, reply

from .conftest import search_result, understanding


def test_choices_in_three_languages_and_scripts():
    assert parse({"typed": "one and three"}).modes == ["voice", "guided"]
    assert parse({"typed": "2"}).modes == ["motor"]
    assert parse({"typed": "all three"}).modes == ["voice", "motor", "guided"]
    assert parse({"typed": "hands free please"}).modes == ["motor"]
    assert parse({"typed": "తీనొ"}) is None  # nonsense stays nonsense
    # The three ASR models hear Telugu: the Telugu model's words decide, and the language is Telugu.
    te = parse({"te": "ఒకటి మరియు మూడు", "hi": "ओकटी मरियु मूडु", "en": "okati mariyu moodu"})
    assert (te.modes, te.lang) == (["voice", "guided"], "te")
    hi = parse({"te": "ఎకౌర్ తీన్", "hi": "एक और तीन", "en": "ek aur teen"})
    assert (hi.modes, hi.lang) == (["voice", "guided"], "hi")
    en = parse({"te": "వన్ అండ్ త్రీ", "hi": "वन एंड थ्री", "en": "One and three."})
    assert (en.modes, en.lang) == (["voice", "guided"], "en")
    assert parse({"typed": "మూడూ"}).modes == ["voice", "motor", "guided"]
    assert parse({"typed": "तीनों"}).modes == ["voice", "motor", "guided"]


def test_done_keeps_the_current_choice_and_requests_are_not_choices():
    done = parse({"typed": "continue"})
    assert done.modes == [] and done.done
    assert parse({"typed": "phones under 15000"}) is None
    assert parse({"typed": "show me 3 phones under 2000 rupees with a good rating"}) is None
    assert parse({"typed": "someone"}) is None


def test_reply_is_written_in_each_language_and_starts_short():
    choice = parse({"typed": "two and three"})
    en = reply(choice, "en")
    assert en[0] == ("Okay.", "Okay.")  # one word first: its audio is ready fast
    assert "do not need to press any key" in en[1][1] and "every step" in en[2][1]
    te = reply(choice, "te")
    assert te[0][1] == "సరే." and te[-1][1].startswith("మీరు ఏమి కొనాలనుకుంటున్నారో")
    hi = reply(choice, "hi")
    assert "बटन" in hi[1][1] and [e for e, _ in hi] == [e for e, _ in en]


def test_live_transcripts_that_failed_once():
    # ASR stutter (ఒకకకటి) and digits from the English model; a danda right after the Hindi word.
    te = parse({"te": "ఒకకకటి మరియు మూడు.", "hi": "वोकटि मरियु मूडु।", "en": "1. Marry, 3."})
    assert (te.modes, te.lang) == (["voice", "guided"], "te")
    hi = parse({"te": "దో ఆర్ తీన్.", "hi": "दो और तीन।", "en": "Two or tin."})
    assert (hi.modes, hi.lang) == (["motor", "guided"], "hi")


async def test_choice_is_read_in_code_and_sets_the_language(fake):
    s = sessions.create()
    fake.asr_text = {"te": "ఒకటి మరియు మూడు", "hi": "ओकटी", "en": "okati mariyu moodu"}
    r = await agent.understand(s, audio=b"wav", expect="modes")
    assert "llm_understand" not in fake.llm_users  # no LLM call: instant
    assert r.understanding.intent == "choose_modes" and r.understanding.slots.modes == ["voice", "guided"]
    assert (r.lang, r.lang_locked, s.lang) == ("te", True, "te")
    assert r.commands == [] and r.reply.chunks[0].text == "సరే." and r.reply.chunks[0].tts_lang == "te"
    assert all(not c.text.startswith("[") for c in r.reply.chunks)  # written in Telugu, not machine-translated


async def test_a_clicked_choice_keeps_the_language_open(fake):
    s = sessions.create()
    r = await agent.understand(s, text="1 and 3", expect="modes")
    assert r.understanding.slots.modes == ["voice", "guided"]
    assert (r.lang_locked, s.lang_locked) == (False, False)  # the clicks say nothing about the spoken language


async def test_free_form_choice_goes_to_the_llm_with_the_context(fake):
    s = sessions.create()
    fake.understanding = understanding("choose_modes", lang="en", modes=["motor", "guided"])
    r = await agent.understand(s, text="my hands are not steady and my eyes are weak", expect="modes")
    assert fake.llm_users["llm_understand"].startswith("EXPECTING: the user is choosing shopping modes")
    assert r.understanding.slots.modes == ["motor", "guided"] and r.commands == []


async def test_a_product_request_while_choosing_still_works(fake):
    s = sessions.create()
    fake.understanding = understanding("search", lang="en", query="phone", budget_max_inr=15000)
    r = await agent.understand(s, text="phones under 15000", expect="modes")
    assert r.commands[0].name == "search_product"


async def test_choose_modes_is_ignored_outside_the_choice(fake):
    s = sessions.create()
    fake.understanding = understanding("choose_modes", lang="en", modes=["voice"])
    r = await agent.understand(s, text="one")
    assert r.understanding.intent == "clarify" and r.commands == []


async def test_guided_answers_end_with_the_next_step(fake):
    s = sessions.create()
    s.lang = "en"
    plain = await agent.respond(s, RespondRequest(session_id=s.id, intent="search", extension_result=search_result()))
    guided = await agent.respond(
        s,
        RespondRequest(session_id=s.id, intent="search", extension_result=search_result(), mode={"ageing": True}),
    )
    said = lambda r: " ".join(c.text_en for c in r.chunks)  # noqa: E731
    assert "Next step" not in said(plain)
    assert said(guided).endswith("For example, tell me about number one.")
