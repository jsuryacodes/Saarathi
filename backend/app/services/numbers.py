"""Spoken prices in Telugu, Hindi and English → rupees, and whether they are an upper or lower limit.

The LLM is unreliable at Telugu number words (live test: it read "పదిహేను వేల లోపు" as just "phone"), so the
agent uses this to fill a budget the LLM left out. Handles digits ("15000", "15k", "1.5 lakh"), number words
("పదిహేను వేల", "पंद्रह हज़ार", "fifteen thousand"), and mixes ("15 వేల").
"""

import re
import unicodedata

_UNITS = {
    # English
    "one": 1, "two": 2, "three": 3, "four": 4, "five": 5, "six": 6, "seven": 7, "eight": 8, "nine": 9, "ten": 10,
    "eleven": 11, "twelve": 12, "thirteen": 13, "fourteen": 14, "fifteen": 15, "sixteen": 16, "seventeen": 17,
    "eighteen": 18, "nineteen": 19, "twenty": 20, "thirty": 30, "forty": 40, "fifty": 50, "sixty": 60,
    "seventy": 70, "eighty": 80, "ninety": 90,
    # Telugu
    "ఒకటి": 1, "ఒక": 1, "రెండు": 2, "మూడు": 3, "నాలుగు": 4, "ఐదు": 5, "అయిదు": 5, "ఆరు": 6, "ఏడు": 7,
    "ఎనిమిది": 8, "తొమ్మిది": 9, "పది": 10, "పదకొండు": 11, "పన్నెండు": 12, "పదమూడు": 13, "పద్నాలుగు": 14,
    "పదిహేను": 15, "పదహారు": 16, "పదిహేడు": 17, "పద్దెనిమిది": 18, "పందొమ్మిది": 19, "ఇరవై": 20,
    "ముప్పై": 30, "ముప్ఫై": 30, "నలభై": 40, "యాభై": 50, "అరవై": 60, "డెబ్బై": 70, "ఎనభై": 80, "తొంభై": 90,
    # Hindi
    "एक": 1, "दो": 2, "तीन": 3, "चार": 4, "पांच": 5, "पाँच": 5, "छह": 6, "छः": 6, "सात": 7, "आठ": 8, "नौ": 9,
    "दस": 10, "ग्यारह": 11, "बारह": 12, "तेरह": 13, "चौदह": 14, "पंद्रह": 15, "पन्द्रह": 15, "सोलह": 16,
    "सत्रह": 17, "अठारह": 18, "उन्नीस": 19, "बीस": 20, "पच्चीस": 25, "तीस": 30, "पैंतीस": 35, "चालीस": 40,
    "पैंतालीस": 45, "पचास": 50, "पचपन": 55, "साठ": 60, "पैंसठ": 65, "सत्तर": 70, "पचहत्तर": 75, "अस्सी": 80,
    "नब्बे": 90,
}
# Multipliers match by prefix so inflected forms count: వేల / వేలు / వేలలోపు, हज़ार / हजार, లక్షల.
_MULTIPLIERS = [
    ("hundred", 100), ("వంద", 100), ("సౌ", 100), ("सौ", 100),
    ("thousand", 1000), ("వేల", 1000), ("వేలు", 1000), ("వెయ్య", 1000), ("హజార్", 1000), ("हज़ार", 1000),
    ("हजार", 1000), ("k", 1000),
    ("lakh", 100000), ("lac", 100000), ("లక్ష", 100000), ("लाख", 100000),
]


def _nfc(t: str) -> str:
    return unicodedata.normalize("NFC", t)


# "ज़" can arrive precomposed or as ज + nukta; compare everything in NFC.
_UNITS = {_nfc(k): v for k, v in _UNITS.items()}
_MULTIPLIERS = [(_nfc(k), v) for k, v in _MULTIPLIERS]

_UNDER = re.compile(r"under|below|less\s+than|within|up\s*to|upto|max|budget|లోపు|లోపల|లోపే|కంటే\s+తక్కువ|"
                    r"బడ్జెట్|से\s+कम|के\s+अंदर|के\s+अन्दर|के\s+नीचे|तक|बजट", re.I)
_OVER = re.compile(r"above|over|more\s+than|at\s+least|minimum|పైన|కంటే\s+ఎక్కువ|से\s+ज़्यादा|से\s+ज्यादा|से\s+ऊपर", re.I)
_BETWEEN = re.compile(r"between|మధ్య|के\s+बीच", re.I)
_TOKEN = re.compile(r"\d+(?:\.\d+)?k?|[^\s\d.,!?।]+", re.I)


def _multiplier(tok: str) -> int | None:
    t = tok.lower()
    for prefix, m in _MULTIPLIERS:
        if t == prefix or (len(prefix) > 2 and t.startswith(prefix)):
            return m
    return None


def amounts(text: str) -> list[float]:
    """Every amount spoken in `text`, in order. '15 వేల' → 15000, 'ఇరవై ఐదు వేల' → 25000, '1.5 lakh' → 150000."""
    out: list[float] = []
    total = current = 0.0
    in_number = False

    def flush():
        nonlocal total, current, in_number
        if in_number and total + current > 0:
            out.append(total + current)
        total = current = 0.0
        in_number = False

    for raw in _TOKEN.findall(_nfc(text).replace(",", "")):
        tok = raw.lower()
        if re.fullmatch(r"\d+(\.\d+)?k", tok):
            current += float(tok[:-1]) * 1000
            in_number = True
        elif re.fullmatch(r"\d+(\.\d+)?", tok):
            if in_number and current:
                flush()
            current += float(tok)
            in_number = True
        elif tok in _UNITS:
            current += _UNITS[tok]
            in_number = True
        elif in_number and (m := _multiplier(tok)):
            if m == 100:
                current = (current or 1) * 100
            else:
                total += (current or 1) * m
                current = 0.0
        else:
            flush()
    flush()
    return out


def budget(text: str) -> tuple[float | None, float | None]:
    """(min, max) rupees spoken in `text`. Amounts under 100 are ignored (ratings, RAM, 'the 2nd one')."""
    text = _nfc(text)
    found = amounts(text)
    if len(found) >= 2 and _BETWEEN.search(text):
        lo, hi = sorted(found[-2:])
        if lo < 100 <= 1000 <= hi:  # "10 to 15 thousand": the unit is said once, for both
            lo *= 1000
        if lo >= 100:
            return lo, hi
    prices = [a for a in found if a >= 100]
    if not prices:
        return None, None
    if _OVER.search(text) and not _UNDER.search(text):
        return prices[0], None
    if _UNDER.search(text):
        return None, prices[0]
    return None, None
