"""In-memory sessions: language lock, last results, pending cart action. A restart forgets them (fine for the demo)."""

import secrets
import time
from dataclasses import dataclass, field
from typing import Any

SESSION_TTL_S = 6 * 60 * 60
CONFIRM_WINDOW_S = 90


@dataclass
class PendingAction:
    command: dict[str, Any]  # {"name": "add_to_cart", "params": {...}}
    title: str
    expires_at: float

    def expired(self, now: float | None = None) -> bool:
        return (now or time.time()) > self.expires_at


@dataclass
class Session:
    id: str
    lang: str = "en"
    lang_locked: bool = False
    speed: float = 1.0
    tts: str = "first"  # TTS mode of the current request (see services/speech.py)
    # Compact search items (rank, asin, spokenTitle, price, rating, ...) so "the second one" resolves.
    last_results: list[dict[str, Any]] = field(default_factory=list)
    last_product: dict[str, Any] | None = None
    # The cart as last read out ({rank, asin, title}), so "remove the second item" resolves against it.
    last_cart: list[dict[str, Any]] = field(default_factory=list)
    # The product last added to the cart, so "remove it" right after works.
    last_added: dict[str, Any] | None = None
    pending: PendingAction | None = None
    # For "repeat" and "explain simpler".
    last_reply: Any = None
    last_respond: dict[str, Any] | None = None
    touched_at: float = field(default_factory=time.time)

    def pending_action(self) -> PendingAction | None:
        if self.pending and self.pending.expired():
            self.pending = None
        return self.pending


_sessions: dict[str, Session] = {}


def create() -> Session:
    _evict()
    s = Session(id=secrets.token_hex(8))
    _sessions[s.id] = s
    return s


def get(session_id: str) -> Session | None:
    s = _sessions.get(session_id)
    if s:
        s.touched_at = time.time()
    return s


def _evict() -> None:
    cutoff = time.time() - SESSION_TTL_S
    for sid in [k for k, v in _sessions.items() if v.touched_at < cutoff]:
        del _sessions[sid]


def clear_all() -> None:
    _sessions.clear()
