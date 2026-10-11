"""Shopping modes the user picks at the start of a session, by voice or typed: "one and three", "ఒకటి మూడు",
"एक और तीन", "all three", "hands free", "guide me"…

  voice   1. Voice-first support (blind and low vision): the default experience.
  motor   2. Easy control and hands-free shopping (hand tremors): no keys to hold, large tremor-safe buttons.
  guided  3. Guide and easy-to-read shopping (older adults): large text, slower speech, a step-by-step guide,
             plain-language summary cards.

Read in code, not by the LLM: the choice is a handful of words, it must be instant, and it doubles as the
language detection for the session. The LLM is only the fallback for free-form answers ("my hands shake").
"""

import re
from dataclasses import dataclass, field

from app.services.lang import script_of

MODES = ("voice", "motor", "guided")
NAMES_EN = {
    "voice": "voice-first support",
    "motor": "easy control and hands-free shopping",
    "guided": "a guide and easy-to-read shopping",
}

# A choice is a few words. A longer utterance ("show me 3 phones under 2000") is a request: the LLM decides.
MAX_WORDS = 9

# Word edges that know Indic letters ( misses vowel signs). The Devanagari dandas (U+0964/5) are punctuation:
# live, "तीन।" came back from ASR, and a plain block range took the danda for part of the word.
_LETTER = r"\wఀ-౿ऀ-ॣ०-ॿ"
_W = rf"(?<![{_LETTER}])"  # word start
_E = rf"(?![{_LETTER}])"  # word end


def _words(*alts: str) -> re.Pattern:
    return re.compile(_W + "(?:" + "|".join(alts) + ")" + _E, re.I)


def _stems(*alts: str) -> re.Pattern:
    """Telugu and Hindi words take endings (మూడో, మూడూ, తీసరా): match the stem at a word start."""
    return re.compile(_W + "(?:" + "|".join(alts) + ")", re.I)


# (pattern, what it picks, the language it shows). Native-script matches decide the language first, then
# romanised Telugu/Hindi heard by the English model, then English.
_PATTERNS: list[tuple[re.Pattern, str, str]] = [
    # Telugu
    # "ఒక" also catches ASR stutters: live, ఒకటి came back as ఒకకకటి.
    (_stems("ఒక", "ఒక్కటి", "మొదటి", "వాయిస్"), "voice", "te"),
    (_stems("రెండు", "రెండో", "రెండవ", "హ్యాండ్స్", "సులభ నియంత్రణ", "వణుకు", "వణికే", "వణుకుత"), "motor", "te"),
    (_stems("మూడు", "మూడో", "మూడవ", "గైడ్", "సులభంగా చదివ", "పెద్ద వయసు", "వృద్ధ"), "guided", "te"),
    (_stems("అన్నీ", "అన్ని", "మూడూ", "మూడింటి"), "all", "te"),
    (_stems("అయిపోయింది", "కొనసాగించ", "ప్రారంభించ", "చాలు", "వద్దు"), "done", "te"),
    # Hindi
    (_words("एक", "पहला", "पहली", "पहले", "वॉइस", "आवाज़", "आवाज"), "voice", "hi"),
    (_words("दो", "दूसरा", "दूसरी", "हैंड्स फ्री", "हैंड्स फ़्री", "आसान नियंत्रण"), "motor", "hi"),
    (_stems("कांप", "काँप"), "motor", "hi"),
    (_words("तीन", "तीसरा", "तीसरी", "गाइड", "मार्गदर्शन", "बुज़ुर्ग", "बुजुर्ग"), "guided", "hi"),
    (_stems("आसानी से पढ़"), "guided", "hi"),
    (_words("सभी", "सब", "तीनों"), "all", "hi"),
    (_words("हो गया", "आगे बढ़ो", "शुरू करो", "जारी रखो", "बस", "छोड़ो"), "done", "hi"),
    # Telugu and Hindi as the English model writes them
    (_words("okati", "okkati", "okkatI", "modati"), "voice", "te"),
    (_words("rendu", "rendo"), "motor", "te"),
    (_words("moodu", "mudu", "mūdu"), "guided", "te"),
    (_words("anni", "moodu kooda"), "all", "te"),
    (_words("ek", "pehla", "pahla"), "voice", "hi"),
    (_words("doosra", "dusra"), "motor", "hi"),
    (_words("teen", "tin", "teesra", "tisra"), "guided", "hi"),
    (_words("sabhi", "teeno", "teenon"), "all", "hi"),
    # English (and digits, which every model writes)
    (_words("one", "won", "first", "voice first", "voice", "blind", "screen reader"), "voice", "en"),
    (_words("two", "second", "easy control", "hands free", "hands-free", "handsfree", "tremors?", "shaky",
            "shaking"), "motor", "en"),
    (_words("three", "third", "tree", "guide", "guided", "easy to read", "easy read", "older", "elderly"),
     "guided", "en"),
    (_words("all", "all three", "everything", "every one"), "all", "en"),
    (_words("done", "continue", "start", "skip", "none", "nothing", "go ahead", "next", "same as before"),
     "done", "en"),
]


# Digits are the same in every script, and every ASR model writes them: they count from any transcript.
# Live: Telugu "ఒకటి మరియు మూడు" came back from the English model as "1. Marry, 3.".
_DIGITS = [(_words("1"), "voice"), (_words("2"), "motor"), (_words("3"), "guided")]


@dataclass
class ModeChoice:
    modes: list[str] = field(default_factory=list)
    done: bool = False
    lang: str = "en"
    heard: str = ""
    # Typed (or clicked) rather than spoken: then its script says nothing reliable about the language spoken.
    typed: bool = False

    def summary_en(self) -> str:
        if not self.modes:
            return "start with the current choice"
        return "choose " + ", ".join(NAMES_EN[m] for m in self.modes)


def _picks(text: str) -> list[tuple[str, str]]:
    return [(what, lang) for pattern, what, lang in _PATTERNS if pattern.search(text)]


def _short(text: str | None) -> bool:
    return bool(text and text.strip()) and len(text.split()) <= MAX_WORDS


def parse(transcripts: dict[str, str]) -> ModeChoice | None:
    """The mode choice in one utterance, or None if it isn't one (then the LLM reads it as usual).
    `transcripts` is {"typed": …} or {"te": …, "hi": …, "en": …} from the three ASR models."""
    best: tuple[int, str, list[tuple[str, str]]] | None = None
    for source, text in transcripts.items():
        text = (text or "").strip()
        if not text or len(text.split()) > MAX_WORDS:
            continue
        picks = _picks(text)
        if not picks:
            continue
        # The ASR model that heard its own language wins: Telugu words in the Telugu transcript, and so on.
        # A typed choice shows its language by its script.
        own = source if source in ("te", "hi", "en") else (script_of(text) if script_of(text) != "unknown" else "en")
        native = [p for p in picks if p[1] == own]
        rank = 2 if native and own in ("te", "hi") else 1 if native else 0
        if best is None or rank > best[0]:
            best = (rank, source, native or picks)
    digits = {m for t in transcripts.values() if _short(t) for p, m in _DIGITS if p.search(t)}
    if best is None and not digits:
        return None
    source, picks = (best[1], best[2]) if best else (next(k for k, t in transcripts.items() if _short(t)), [])
    what = {w for w, _ in picks} | digits
    langs = [l for _, l in picks if l in ("te", "hi")]
    lang = langs[0] if langs else "en"
    modes = list(MODES) if "all" in what else [m for m in MODES if m in what]
    if not modes and "done" not in what:
        return None
    return ModeChoice(modes=modes, done=True, lang=lang, heard=transcripts[source].strip(),
                      typed="typed" in transcripts)


# What Saarathi says back, written in each language (not machine-translated: live, Hindi MT made "hands-free"
# "free of cost" and "by voice" "by raising your voice"). (english, telugu, hindi). The Hindi avoids gendered
# first-person verbs, like fixed_prompts.py. TODO: a native speaker's check, like fixed_prompts.py.
_LINES: dict[str, tuple[str, str, str]] = {
    "ok": ("Okay.", "సరే.", "ठीक है।"),
    "voice": ("You chose voice-first support.", "మీరు వాయిస్ సహాయం ఎంచుకున్నారు.", "आपने आवाज़ से खरीदारी चुनी है।"),
    "motor": (
        "You chose easy control. You do not need to press any key. Just talk.",
        "మీరు సులభ నియంత్రణ ఎంచుకున్నారు. ఏ కీ నొక్కాల్సిన అవసరం లేదు. మాట్లాడితే చాలు.",
        "आपने आसान नियंत्रण चुना है। कोई बटन दबाने की ज़रूरत नहीं है। बस बोलिए।",
    ),
    "guided": (
        "You chose a guide and large, easy text. I will help you at every step, and speak a little slower.",
        "మీరు గైడ్, పెద్ద అక్షరాలు ఎంచుకున్నారు. ప్రతి అడుగులో నేను సహాయం చేస్తాను, కొంచెం నెమ్మదిగా మాట్లాడతాను.",
        "आपने मार्गदर्शन और बड़े अक्षर चुने हैं। हर कदम पर मदद मिलेगी, और बात थोड़ी धीरे होगी।",
    ),
    "ask": (
        "Tell me what you would like to buy.",
        "మీరు ఏమి కొనాలనుకుంటున్నారో చెప్పండి.",
        "बताइए, आप क्या खरीदना चाहते हैं?",
    ),
}
_COL = {"en": 0, "te": 1, "hi": 2}


def reply(choice: ModeChoice, lang: str) -> list[tuple[str, str]]:
    """[(english, line in `lang`)]: a one-word "Okay." first, so the first audio is ready fast (Telugu TTS is slow),
    then each chosen mode, then the question."""
    col = _COL.get(lang, 0)
    return [(_LINES[k][0], _LINES[k][col]) for k in ["ok", *choice.modes, "ask"]]
