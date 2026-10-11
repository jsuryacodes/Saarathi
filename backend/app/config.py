"""Settings, read from backend/.env. Secrets are SecretStr so they never show up in repr() or logs."""

from functools import lru_cache
from pathlib import Path

from pydantic import SecretStr, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

BACKEND_DIR = Path(__file__).resolve().parent.parent

LANGS = ("te", "hi", "en")


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=BACKEND_DIR / ".env", env_file_encoding="utf-8", extra="ignore")

    # Secrets. One Bhashini token for every model, or per-model overrides (ASR_TE_TOKEN, MT_EN_HI_TOKEN, ...)
    # for sandbox accounts that issue a separate token per model.
    bhashini_access_token: SecretStr = SecretStr("")
    nvidia_api_key: SecretStr = SecretStr("")
    asr_te_token: SecretStr = SecretStr("")
    asr_hi_token: SecretStr = SecretStr("")
    asr_en_token: SecretStr = SecretStr("")
    mt_en_te_token: SecretStr = SecretStr("")
    mt_en_hi_token: SecretStr = SecretStr("")
    tts_te_token: SecretStr = SecretStr("")
    tts_hi_token: SecretStr = SecretStr("")
    tts_en_token: SecretStr = SecretStr("")
    ocr_en_token: SecretStr = SecretStr("")

    # Bhashini / AnuvaadHub sandbox
    bhashini_base_url: str = "https://canvas.iiit.ac.in/sandboxbeprod"
    asr_te: str = ""
    asr_hi: str = ""
    asr_en: str = ""
    mt_en_te: str = ""
    mt_en_hi: str = ""
    tts_te: str = ""
    tts_hi: str = ""
    tts_en: str = ""
    ocr_en: str = ""
    http_timeout_s: float = 12.0
    tts_gender: str = "female"
    # Live test 2026-10-11: Telugu TTS takes 6-10 s per chunk and the sandbox serves one at a time
    # (3 in parallel → ~20 s each and timeouts). So TTS runs one call at a time with a longer timeout.
    tts_timeout_s: float = 30.0
    tts_parallel: int = 1
    mt_parallel: int = 3

    # NVIDIA NIM
    nvidia_base_url: str = "https://integrate.api.nvidia.com/v1"
    # Vision (photos, size charts) and the fallback for text jobs.
    nvidia_model: str = "nvidia/nemotron-3-nano-omni-30b-a3b-reasoning"
    # Text jobs (understanding, reviews, compare, ...) go here first. Measured 2026-10-11: about 1 s per call while
    # the omni model took 4-5 s, and it answered while the omni model hung. Empty = nvidia_model for everything.
    nvidia_text_model: str = "nvidia/nemotron-3-super-120b-a12b"
    # 0 = thinking off (default). Live test 2026-10-11: thinking on took 18-103 s per call and ignored small
    # budgets; thinking off took 4 s (understand) and 10 s (reply) with good JSON.
    llm_reasoning_budget: int = 0
    llm_answer_tokens: int = 1536
    llm_temperature: float = 0.2
    llm_timeout_s: float = 60.0
    # Search results are spoken from a code template (instant). True = let the LLM write them (+~10 s).
    llm_search_reply: bool = False

    # Web
    # Public deployment (Vercel): only the website's endpoints, only from CORS_ORIGINS, rate-limited per IP (main.py).
    public_mode: bool = False
    rate_per_minute: int = 60
    rate_per_day: int = 1500
    cors_origins: str = "http://localhost:5173,http://localhost:5174,http://localhost:5176"
    # Intent names the extension implements (its hello_ack `capabilities`). The web app can send its own list.
    extension_capabilities: str = (
        "search_product,get_product_details,add_to_cart,get_cart,get_reviews,get_similar,remove_from_cart"
    )
    # Only these hosts may be fetched for /api/analyze/image (stops the backend being used to fetch anything).
    image_hosts: str = "m.media-amazon.com,images-eu.ssl-images-amazon.com,images-na.ssl-images-amazon.com"

    @field_validator("*", mode="after")
    @classmethod
    def _clean_secret(cls, v):
        """Forgive common paste mistakes in keys: surrounding spaces/quotes and a copied 'Bearer ' prefix."""
        if isinstance(v, SecretStr):
            raw = v.get_secret_value().strip().strip("\"'").strip()
            if raw.lower().startswith("bearer "):
                raw = raw[7:].strip()
            return SecretStr(raw)
        return v

    def bhashini_token(self, stage: str) -> str:
        """Token for a call stage (asr_te, mt_en_hi, tts_en, ocr_en): the per-model one if set, else the shared one."""
        own = getattr(self, f"{stage}_token", None)
        if own is not None and own.get_secret_value():
            return own.get_secret_value()
        return self.bhashini_access_token.get_secret_value()

    def bhashini_token_set(self) -> bool:
        stages = [f"asr_{l}" for l in LANGS] + [f"tts_{l}" for l in LANGS] + ["mt_en_te", "mt_en_hi", "ocr_en"]
        return all(self.bhashini_token(s) for s in stages)

    def asr_model(self, lang: str) -> str:
        return getattr(self, f"asr_{lang}")

    def tts_model(self, lang: str) -> str:
        return getattr(self, f"tts_{lang}")

    def mt_model(self, target_lang: str) -> str:
        return getattr(self, f"mt_en_{target_lang}")

    def missing_models(self) -> list[str]:
        names = [f"asr_{l}" for l in LANGS] + [f"tts_{l}" for l in LANGS] + ["mt_en_te", "mt_en_hi", "ocr_en"]
        return [n.upper() for n in names if not getattr(self, n)]

    @property
    def cors_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def capabilities(self) -> set[str]:
        return {c.strip() for c in self.extension_capabilities.split(",") if c.strip()}

    @property
    def image_host_set(self) -> set[str]:
        return {h.strip().lower() for h in self.image_hosts.split(",") if h.strip()}


@lru_cache
def get_settings() -> Settings:
    return Settings()
