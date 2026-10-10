from app.services import text_prep as tp
from app.services.numbers import budget
from app.services.lang import detect_switch, heuristic_pick, script_of


def test_prices_ratings_and_symbols_become_words():
    out = tp.normalize_for_speech("Now ₹1,299.00 (was Rs. 1,999), rated 4.3/5 & 11% off! 😀 https://amzn.in/x")
    assert out == "Now 1299 rupees was 1999 rupees, rated 4.3 stars and 11 percent off!"


def test_indian_digit_grouping_and_plain_thousands():
    assert tp.normalize_for_speech("₹1,29,999 from 12,300 reviews") == "129999 rupees from 12300 reviews"


def test_indic_vowel_signs_survive():
    te = "నాకు 3 ఫోన్లు దొరికాయి."
    hi = "मुझे 3 फ़ोन मिले।"
    assert tp.normalize_for_speech(te) == te
    assert tp.normalize_for_speech(hi) == hi


def test_chunks_respect_word_limits_and_keep_every_word():
    text = " ".join(f"Sentence {i} has exactly six words." for i in range(12))
    text += " " + " ".join(["word"] * 40) + "."
    for limit in (tp.TTS_MAX_WORDS, tp.MT_MAX_WORDS):
        chunks = tp.chunk(text, limit)
        assert all(tp.word_count(c) <= limit for c in chunks)
        assert " ".join(chunks).split() == text.split()


def test_language_helpers():
    assert script_of("పదిహేను వేల లోపు ఫోన్") == "te"
    assert script_of("पंद्रह हज़ार के अंदर फ़ोन") == "hi"
    assert detect_switch("Hindi") == "hi"
    assert detect_switch("తెలుగు లో మాట్లాడు") == "te"
    assert detect_switch("change language") == "ask"
    assert detect_switch("show me hindi movie dvds under 500 rupees") is None
    lang, conf = heuristic_pick({"te": "పదిహేను వేల లోపు ఫోన్", "hi": "प", "en": "pa"})
    assert lang == "te" and conf < 0.7  # never confident enough to lock


def test_spoken_budgets_in_three_languages():
    assert budget("పదిహేను వేల లోపు ఫోన్ చూపించు") == (None, 15000)
    assert budget("15 వేలలోపు మంచి ఫోన్") == (None, 15000)
    assert budget("ఇరవై ఐదు వేల కంటే ఎక్కువ ల్యాప్‌టాప్") == (25000, None)
    assert budget("తొమ్మిది వేల తొమ్మిది వందల లోపు") == (None, 9900)
    assert budget("पंद्रह हज़ार से कम का फ़ोन") == (None, 15000)
    assert budget("दस से पंद्रह हज़ार के बीच") == (10000, 15000)
    assert budget("phone under 15k with 4 stars") == (None, 15000)
    assert budget("laptop below 1.5 lakh") == (None, 150000)
    assert budget("8 GB phone under 20,000") == (None, 20000)
    assert budget("show me the second one") == (None, None)
