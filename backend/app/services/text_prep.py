"""Make text safe for the sandbox: MT takes ≤50 words (we batch 45), TTS ≤30 words with no special characters
(we chunk 26). Normalise prices and ratings into words before translating so MT and TTS read them naturally."""

import re
import unicodedata

MT_MAX_WORDS = 45
TTS_MAX_WORDS = 26

_URL = re.compile(r"(https?://\S+|www\.\S+)", re.I)
# ₹1,299.00 · Rs. 1,299 · INR 1299
_RUPEES = re.compile(r"(?:₹|\bRs\.?|\bINR)\s*([0-9][0-9,]*)(?:\.(\d{1,2}))?", re.I)
_RATING = re.compile(r"\b([0-5](?:\.\d)?)\s*/\s*5\b(?:\s*stars?)?", re.I)
_THOUSANDS = re.compile(r"(?<=\d),(?=\d{2,3}\b)")
_SYMBOL_WORDS = {"%": " percent", "&": " and ", "+": " plus ", "/": " and ", "@": " at ", "=": " equals "}
_KEEP_PUNCT = set(".,?!'।")
_SENTENCE_END = re.compile(r"(?<=[.!?।])\s+|\n+")


def _rupees(m: re.Match) -> str:
    whole = m.group(1).replace(",", "")
    paise = m.group(2)
    if paise and int(paise):
        return f"{whole} rupees {int(paise)} paise"
    return f"{whole} rupees"


def normalize_for_speech(text: str) -> str:
    text = _URL.sub(" ", text)
    text = _RUPEES.sub(_rupees, text)
    text = _RATING.sub(lambda m: f"{m.group(1)} stars", text)
    text = _THOUSANDS.sub("", text)
    for sym, word in _SYMBOL_WORDS.items():
        text = text.replace(sym, word)
    out = []
    for ch in text:
        cat = unicodedata.category(ch)
        # Letters, combining marks (Indic vowel signs are Mn/Mc: Python's \w misses some of them), digits, spaces.
        if cat[0] in "LMN" or ch in _KEEP_PUNCT:
            out.append(ch)
        elif cat[0] in "Z" or ch in "\t\n-–—:;":
            out.append(" " if ch not in "\n" else "\n")
        # everything else (brackets, quotes, emoji, *, #, |, ™ …) is dropped
    text = "".join(out)
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\s+([.,?!।])", r"\1", text)
    return "\n".join(line.strip() for line in text.split("\n") if line.strip()).strip()


def word_count(text: str) -> int:
    return len(text.split())


def sentences(text: str) -> list[str]:
    return [s.strip() for s in _SENTENCE_END.split(text) if s.strip()]


def _split_long(sentence: str, max_words: int) -> list[str]:
    if word_count(sentence) <= max_words:
        return [sentence]
    parts, cur = [], []
    for piece in re.split(r"(?<=,)\s+", sentence):
        words = piece.split()
        if len(words) > max_words:  # no comma to break at: hard split
            if cur:
                parts.append(" ".join(cur))
                cur = []
            for i in range(0, len(words), max_words):
                parts.append(" ".join(words[i : i + max_words]))
            continue
        if len(cur) + len(words) > max_words:
            parts.append(" ".join(cur))
            cur = []
        cur.extend(words)
    if cur:
        parts.append(" ".join(cur))
    return parts


def chunk(text: str, max_words: int) -> list[str]:
    """Pack whole sentences into chunks of at most `max_words` words; split a too-long sentence at commas."""
    chunks: list[str] = []
    cur: list[str] = []
    for sent in sentences(text):
        for piece in _split_long(sent, max_words):
            if cur and word_count(" ".join(cur)) + word_count(piece) > max_words:
                chunks.append(" ".join(cur))
                cur = []
            cur.append(piece)
    if cur:
        chunks.append(" ".join(cur))
    return chunks
