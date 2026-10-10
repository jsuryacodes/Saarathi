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


def detect_switch(text: str) -> str | None:
    """'te' / 'hi' / 'en' for "speak Hindi", "తెలుగు" …; 'ask' for a bare "change language"; else None.
    Only short utterances count, so "Hindi movie DVDs" stays a search."""
    if not text or len(text.split()) > 5:
        return None
    for pattern, lang in _SWITCH:
        if pattern.search(text):
            return lang
    return "ask" if _CHANGE.search(text) else None
