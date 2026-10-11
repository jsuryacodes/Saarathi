"""Language helpers: which script a transcript is in, a fallback language pick, and switch phrases."""

import re

_RANGES = {"te": (0x0C00, 0x0C7F), "hi": (0x0900, 0x097F)}


def script_ratio(text: str) -> dict[str, float]:
    """Share of letters that are Telugu, Devanagari (hi) or Latin (en)."""
    counts = {"te": 0, "hi": 0, "en": 0}
    total = 0
    for ch in text:
        cp = ord(ch)
        if ch.isascii():
            if ch.isalpha():
                counts["en"] += 1
                total += 1
            continue
        for lang, (lo, hi) in _RANGES.items():
            if lo <= cp <= hi:
                counts[lang] += 1
                total += 1
                break
    return {k: (v / total if total else 0.0) for k, v in counts.items()}


def script_of(text: str) -> str:
    ratios = script_ratio(text)
    best = max(ratios, key=ratios.get)
    return best if ratios[best] >= 0.6 else "unknown"


def heuristic_pick(transcripts: dict[str, str]) -> tuple[str, float]:
    """Used only when the LLM is unavailable. Each ASR model writes in its own script even for the wrong
    language, so script alone can't decide; prefer the longest transcript in its model's own script.
    Confidence is capped below the 0.7 lock threshold on purpose."""
    best, best_len = "unknown", 0
    for lang, text in transcripts.items():
        if lang in ("te", "hi", "en") and text and script_of(text) == lang and len(text) > best_len:
            best, best_len = lang, len(text)
    return best, (0.5 if best != "unknown" else 0.0)


_SWITCH = [
    (re.compile(r"\b(in\s+)?telugu\b|తెలుగు|तेलुगु", re.I), "te"),
    (re.compile(r"\b(in\s+)?hindi\b|हिंदी|हिन्दी|హిందీ", re.I), "hi"),
    (re.compile(r"\b(in\s+)?english\b|इंग्लिश|अंग्रेज़ी|अंग्रेजी|ఇంగ్లీష్|ఇంగ్లిష్", re.I), "en"),
]
_CHANGE = re.compile(r"change\s+(the\s+)?language|switch\s+language|भाषा\s+बदल|భాష\s+మార్చ", re.I)


# Whole-utterance goodbyes. Matched in code, so ending works in every language even when the LLM is down.
_GOODBYE = [
    ("en", re.compile(r"\b(thank\s*you|thanks|thankyou|bye(\s*bye)?|good\s*bye|that'?s\s+all|that\s+is\s+all|"
                      r"i'?m\s+done|i\s+am\s+done|see\s+you|exit|quit)\b", re.I)),
    ("hi", re.compile(r"धन्यवाद|शुक्रिया|थैंक\s*यू|(?<!\S)बाय(?!\S)|अलविदा|बस\s+इतना(\s+ही)?|फिर\s+मिलेंगे")),
    ("te", re.compile(r"ధన్యవాదాలు|ధన్యవాదం|థాంక్యూ|థ్యాంక్యూ|థాంక్స్|(?<!\S)బై(?!\S)|సెలవు|ఇక\s+చాలు|వెళ్ళొస్తా(ను)?|మళ్ళీ\s+కలుద్దాం")),
]
# Words that may surround a goodbye without making it a request ("okay thank you so much Saarathi").
_FILLER = re.compile(
    r"\b(ok(ay)?|so|very|much|a\s+lot|now|saarathi|sarathi|ji)\b|बहुत|अब|जी|ठीक\s+है|सारथी|చాలా|సారథి|సరే|గారు|అండి",
    re.I,
)


def detect_goodbye(text: str) -> str | None:
    """The language of a goodbye ("thank you", "धन्यवाद", "ధన్యవాదాలు", "bye", …) when that is the whole utterance,
    else None. "Thank you, now show me phones" is not a goodbye: after the goodbye and filler words are removed, at
    most one word may remain."""
    if not text or len(text.split()) > 8:
        return None
    for lang, pattern in _GOODBYE:
        if pattern.search(text):
            rest = _FILLER.sub(" ", pattern.sub(" ", text))
            rest = re.sub(r"[^\w\s]", " ", rest)
            if len(rest.split()) <= 1:
                return lang
    return None


def detect_switch(text: str) -> str | None:
    """'te' / 'hi' / 'en' for "speak Hindi", "తెలుగు" …; 'ask' for a bare "change language"; else None.
    Only short utterances count, so "Hindi movie DVDs" stays a search."""
    if not text or len(text.split()) > 5:
        return None
    for pattern, lang in _SWITCH:
        if pattern.search(text):
            return lang
    return "ask" if _CHANGE.search(text) else None
