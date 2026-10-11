"""Request/response models. This file is the backend's API contract: change it, then update BACKEND.md §4."""

from typing import Any, Literal

from pydantic import BaseModel, Field

Lang = Literal["te", "hi", "en"]
DetectedLang = Literal["te", "hi", "en", "unknown"]

Intent = Literal[
    "search",
    "product_details",
    "reviews",
    "similar",
    "compare",
    "add_to_cart",
    "remove_from_cart",
    "confirm",
    "deny",
    "get_cart",
    "repeat",
    "help",
    "cancel",
    "set_speed",
    "explain_simpler",
    "change_language",
    "clarify",
    # The shopping modes picked at the start of a session (only when the client sends expect=modes).
    "choose_modes",
    "goodbye",
]

# "first": audio for chunk 1 only (default, fastest start); "all": every chunk; "none": text only.
TtsMode = Literal["first", "all", "none"]

FixedPromptKey = Literal[
    "choose_modes",
    "greeting", "didnt_catch", "lang_confirm", "confirm_cart", "connection_slow", "dormant", "signin_needed",
    "goodbye", "press_space",
]


class LogEntry(BaseModel):
    stage: str
    ms: int
    detail: str | None = None


class Slots(BaseModel):
    query: str | None = None
    budget_min_inr: float | None = None
    budget_max_inr: float | None = None
    min_rating: float | None = None
    brand: str | None = None
    sort: Literal["relevance", "price_low_high", "price_high_low", "rating", "popularity"] | None = None
    item_ref: int | None = None
    item_refs: list[int] | None = None
    asin: str | None = None
    quantity: int | None = None
    target_lang: Lang | None = None
    speed: float | Literal["faster", "slower", "normal"] | None = None
    # choose_modes: voice = voice-first, motor = easy control / hands-free, guided = guide + easy to read.
    modes: list[Literal["voice", "motor", "guided"]] | None = None


class Understanding(BaseModel):
    detected_lang: DetectedLang = "unknown"
    lang_confidence: float = 0.0
    chosen_transcript: str = ""
    normalized_query_en: str = ""
    intent: Intent = "clarify"
    slots: Slots = Field(default_factory=Slots)
    clarify_question_en: str | None = None


class Command(BaseModel):
    """One extension task. Start it as `startTask({ name, ...params })` (see packages/protocol)."""

    name: str
    params: dict[str, Any] = Field(default_factory=dict)


class Chunk(BaseModel):
    text_en: str
    text: str
    audio_url: str | None = None
    # Language of `text` (en when MT failed). Use it for POST /api/tts and for browser speech.
    tts_lang: Lang = "en"
    # True: no audio yet (tts mode "first"/"none"). Fetch it with POST /api/tts {lang: tts_lang, text}.
    # False with audio_url null: TTS failed, use browser speech.
    audio_pending: bool = False


class Table(BaseModel):
    caption: str
    columns: list[str]
    rows: list[list[str]]
    summary_en: str | None = None


class Display(BaseModel):
    heading: str | None = None
    bullets: list[str] = Field(default_factory=list)
    table: Table | None = None
    links: list[dict[str, str]] = Field(default_factory=list)


class RespondResponse(BaseModel):
    lang: Lang
    chunks: list[Chunk] = Field(default_factory=list)
    display: Display = Field(default_factory=Display)
    degraded: list[str] = Field(default_factory=list)
    log: list[LogEntry] = Field(default_factory=list)


class UnderstandResponse(BaseModel):
    session_id: str
    lang: Lang
    lang_locked: bool
    lang_changed: bool = False
    transcripts: dict[str, str] = Field(default_factory=dict)
    understanding: Understanding | None = None
    commands: list[Command] = Field(default_factory=list)
    reply: RespondResponse | None = None
    # set_speed: change playback speed. stop: stop audio and cancel the task. end: play the reply, then end the
    # session (stop listening; the next Start opens a new session).
    local_action: Literal["set_speed", "stop", "end"] | None = None
    speed: float | None = None
    play_first: FixedPromptKey | None = None
    log: list[LogEntry] = Field(default_factory=list)


class Mode(BaseModel):
    simpler: bool = False
    ageing: bool = False


class ExtensionError(BaseModel):
    code: str
    reason: str = ""


class RespondRequest(BaseModel):
    session_id: str
    intent: Intent
    # The extension's task.result payload ({status, intent, data, summary}); a list of them for compare.
    extension_result: Any = None
    # Set instead of extension_result when the extension task ended in task.error.
    extension_error: ExtensionError | None = None
    mode: Mode = Field(default_factory=Mode)
    gender: Literal["female", "male"] | None = None
    tts: TtsMode = "first"


class SessionResponse(BaseModel):
    session_id: str
    lang: Lang
    lang_locked: bool


class SpeakRequest(BaseModel):
    lang: Lang
    text_en: str = Field(min_length=1, max_length=4000)
    gender: Literal["female", "male"] | None = None
    tts: TtsMode = "first"


class TranslateRequest(BaseModel):
    target_lang: Literal["te", "hi"]
    text_en: str = Field(min_length=1, max_length=1000)


class TtsRequest(BaseModel):
    lang: Lang
    text: str = Field(min_length=1, max_length=1000)
    gender: Literal["female", "male"] | None = None


class AnalyzeRequest(BaseModel):
    data: Any
    context: str | None = None


class ImageRequest(BaseModel):
    image_url: str
    kind: Literal["photo", "size_chart"] = "photo"
