"""One voice turn: understand() → (web app runs extension commands) → respond().

Two rules live here in code, not in a prompt:
  * Language lock: the first confident turn (≥ 0.7) locks the session to te/hi/en so later turns run one ASR model.
  * Confirmation gate: add_to_cart is never returned as a command directly. It is held as a pending action and
    released only by a `confirm` intent within 90 seconds.

Extension commands match packages/protocol exactly (its intents are strict objects, so an unknown key or a null
is a BAD_REQUEST): search_product {query, minPrice?, maxPrice?, minRating?, brand?, sort?},
get_product_details {asin}, add_to_cart {asin, quantity?}, get_cart {}, get_reviews {asin}, get_similar {asin}.
get_reviews / get_similar are only sent when the extension lists them in its capabilities (older builds don't).
"""

import asyncio
import re
import time
from typing import Any

from pydantic import ValidationError

from app import prompts
from app.clients import bhashini, llm
from app.clients.http import UpstreamError, hedged
from app.config import LANGS, get_settings
from app.schemas import (
    Command,
    Display,
    LogEntry,
    RespondRequest,
    RespondResponse,
    Slots,
    Table,
    Understanding,
    UnderstandResponse,
)
from app.services import analyze, lang as langs, modes, numbers, speech
from app.session import CONFIRM_WINDOW_S, PendingAction, Session

# The understanding call is what the user waits for in silence. Live, one hung NVIDIA call held a turn for 120 s
# (60 s timeout, retried). So it gets 20 s, no retry on timeout, and after 4 s the other model gets the same
# question (first answer wins). The text model usually answers in about 1 s.
UNDERSTAND_TIMEOUT_S = 20.0
UNDERSTAND_HEDGE_S = 4.0

LOCK_CONFIDENCE = 0.7
UNLOCK_CONFIDENCE = 0.5
_ASIN = re.compile(r"^[A-Z0-9]{10}$")

HELP_EN = (
    "You can ask me to find a product with a budget, tell you more about one, read what buyers say, "
    "show similar options, compare two products, add one to your shopping cart, or read your shopping cart. "
    "You can also say faster, slower, repeat, explain simpler, or change language."
)

_ERROR_LINES = {
    "LOGIN_REQUIRED": "Amazon needs you to sign in first. Please sign in on the Amazon tab, then ask me again.",
    "CAPTCHA": "Amazon is showing a security check. Please complete it on the Amazon tab, then ask me again.",
    "NO_RESULTS": "I could not find anything for that. Try different words or a higher budget.",
    "CANCELLED": "Okay, stopped.",
    "USER_DECLINED": "Okay, I did not add it.",
    "USER_TIMEOUT": "I did not hear an answer, so I stopped. Ask me again whenever you are ready.",
    "PRODUCT_UNAVAILABLE": "That product is not available right now. Would you like to hear similar options?",
    "TIMEOUT": "Amazon is taking too long to respond. Please try again.",
    "NAVIGATION_FAILED": "I could not open Amazon. Please check the internet connection and try again.",
    "BLOCKED_ACTION": "I cannot do that. For your safety I never buy or check out. I can only add things to your shopping cart.",
    "UNSUPPORTED_INTENT": "I cannot do that yet.",
    "BAD_REQUEST": "I cannot do that yet.",
    "CART_FAILED": "I could not change your shopping cart. Please try again.",
    "EXTENSION_UNAVAILABLE": "I cannot reach the Saarathi extension. Please check that it is installed and turned on.",
}
_GENERIC_ERROR = "Something went wrong on Amazon. Please try again."
# Said when the extension connected to the page doesn't list a command the backend needs: an older build, or a page
# opened before the extension was reloaded (seen live: "remove it from the cart" refused after an update).
OUTDATED_EXTENSION = (
    "Your Saarathi extension needs an update to do that. "
    "Reload it on the Chrome extensions page, then reload this page and ask me again."
)


# ─── Helpers ──────────────────────────────────────────────────────────────────


def parse_understanding(obj: dict[str, Any]) -> Understanding:
    """Keep every field the model got right and drop the rest, instead of failing the whole turn."""
    raw_slots = obj.get("slots") if isinstance(obj.get("slots"), dict) else {}
    slots: dict[str, Any] = {}
    for name in Slots.model_fields:
        v = raw_slots.get(name)
        if v is None:
            continue
        try:
            slots[name] = getattr(Slots.model_validate({name: v}), name)
        except ValidationError:
            pass
    fields: dict[str, Any] = {}
    for name in Understanding.model_fields:
        if name == "slots" or obj.get(name) is None:
            continue
        try:
            fields[name] = getattr(Understanding.model_validate({name: obj[name]}), name)
        except ValidationError:
            pass
    u = Understanding(**fields, slots=Slots(**slots))
    u.lang_confidence = min(1.0, max(0.0, u.lang_confidence))
    return u


def _chosen(obj: dict[str, Any], u: Understanding, transcripts: dict[str, str]) -> str:
    """The transcript the LLM picked, copied by code. The LLM names it ("chosen": "te") instead of copying it: live,
    one model stopped in the middle of copying Telugu text (broken JSON) and another slipped a Tamil word into it."""
    key = obj.get("chosen")
    if isinstance(key, str) and key in transcripts:
        return transcripts[key]
    if u.detected_lang in transcripts:
        return transcripts[u.detected_lang]
    if len(transcripts) == 1:
        return next(iter(transcripts.values()))
    return u.chosen_transcript


def _context(session: Session) -> str:
    pending = session.pending_action()
    lines = [
        f"LANGUAGE: {'locked to ' + session.lang if session.lang_locked else 'not set yet'}",
        f"PENDING_QUESTION: {'Add ' + pending.title + ' to the cart?' if pending else 'none'}",
    ]
    if session.last_results:
        brief = [{k: i.get(k) for k in ("rank", "asin", "title", "price_inr")} for i in session.last_results]
        lines.append(f"LAST_RESULTS:\n{analyze.untrusted(brief)}")
    else:
        lines.append("LAST_RESULTS: none")
    if session.last_cart:
        lines.append(f"LAST_CART:\n{analyze.untrusted(session.last_cart)}")
    if session.last_product:
        p = {k: session.last_product.get(k) for k in ("asin", "spokenTitle", "title")}
        lines.append(f"LAST_PRODUCT:\n{analyze.untrusted(p)}")
    else:
        lines.append("LAST_PRODUCT: none")
    return "\n".join(lines)


def _resolve_product(u: Understanding, session: Session) -> dict[str, Any] | None:
    """→ {asin, title, price_inr?} from an explicit ASIN, a rank in the last results, or the last product."""
    asin = (u.slots.asin or "").strip().upper()
    if _ASIN.match(asin):
        for i in session.last_results:
            if i.get("asin") == asin:
                return i
        return {"asin": asin, "title": "this product"}
    if u.slots.item_ref is not None:
        for i in session.last_results:
            if i.get("rank") == u.slots.item_ref:
                return i
        return None
    if session.last_product and session.last_product.get("asin"):
        p = session.last_product
        return {"asin": p["asin"], "title": p.get("spokenTitle") or p.get("title"), "price_inr": p.get("price_inr")}
    if len(session.last_results) == 1:
        return session.last_results[0]
    return None


def _resolve_cart_item(u: Understanding, session: Session) -> dict[str, Any] | None:
    """→ {asin, title} to remove: an ASIN, "the second item" in the cart as last read out (else in the last
    results), else the product just added, else the last product talked about, else the cart's only item."""
    asin = (u.slots.asin or "").strip().upper()
    if _ASIN.match(asin):
        return next((i for i in session.last_cart if i.get("asin") == asin), {"asin": asin, "title": "this product"})
    if u.slots.item_ref is not None:
        for pool in (session.last_cart, session.last_results):
            for i in pool:
                if i.get("rank") == u.slots.item_ref and i.get("asin"):
                    return {"asin": i["asin"], "title": i.get("title") or "this product"}
        return None
    if session.last_added:
        return session.last_added
    if session.last_product and session.last_product.get("asin"):
        p = session.last_product
        return {"asin": p["asin"], "title": p.get("spokenTitle") or p.get("title") or "this product"}
    if len(session.last_cart) == 1:
        return session.last_cart[0]
    return None


def search_params(u: Understanding) -> dict[str, Any] | None:
    """Protocol SearchProductIntent fields only, and no nulls (the extension rejects both)."""
    s = u.slots
    query = (s.query or u.normalized_query_en or "").strip()[:200]
    if not query:
        return None
    p: dict[str, Any] = {"query": query}
    lo = s.budget_min_inr if s.budget_min_inr and s.budget_min_inr > 0 else None
    hi = s.budget_max_inr if s.budget_max_inr and s.budget_max_inr > 0 else None
    if lo is not None and hi is not None and lo >= hi:
        lo = None  # "under 2000" came back as min 2000 + max 2000 (live): keep the ceiling
    if lo is not None:
        p["minPrice"] = int(lo) if float(lo).is_integer() else lo
    if hi is not None:
        p["maxPrice"] = int(hi) if float(hi).is_integer() else hi
    if s.min_rating is not None and 0 <= s.min_rating <= 5:
        p["minRating"] = s.min_rating
    if s.brand and s.brand.strip():
        p["brand"] = s.brand.strip()
    # "relevance" is Amazon's default anyway. A minimum rating is a filter, not a request to sort by rating: Amazon's
    # rating sort puts no-name products with a handful of reviews first (seen live), and the extension ranks anyway.
    if s.sort and s.sort != "relevance" and not (s.sort == "rating" and "minRating" in p):
        p["sort"] = s.sort
    return p


def _speed(u: Understanding, current: float) -> float:
    v = u.slots.speed
    if isinstance(v, (int, float)):
        new = float(v)
    elif v == "faster":
        new = current + 0.15
    elif v == "slower":
        new = current - 0.15
    else:
        new = 1.0
    return round(min(1.3, max(0.75, new)), 2)


def _fmt_price(v: Any) -> str:
    v = analyze.price_value(v)
    return f"{int(v) if float(v).is_integer() else v} rupees" if v is not None else ""


async def _say(session: Session, sentences: list[str] | str, display: Display | None = None,
               gender: str | None = None) -> RespondResponse:
    r = await speech.speak(session.lang, sentences, gender, tts=session.tts)
    if display:
        r.display = display
    session.last_reply = r
    return r


def _fixed(resp: UnderstandResponse, session: Session, key: str) -> UnderstandResponse:
    """The whole reply is a pre-recorded prompt: play_first plays it, and the empty reply ends the turn."""
    resp.play_first = key
    resp.reply = RespondResponse(lang=session.lang)
    return resp


# ─── Step 1: understand ───────────────────────────────────────────────────────


async def understand(session: Session, *, audio: bytes | None = None, text: str | None = None,
                     capabilities: set[str] | None = None, expect: str | None = None) -> UnderstandResponse:
    caps = capabilities or get_settings().capabilities
    resp = UnderstandResponse(session_id=session.id, lang=session.lang, lang_locked=session.lang_locked)
    log = resp.log

    # 1. Transcripts: typed text, or ASR (1 model when locked, all 3 otherwise).
    if text and text.strip():
        transcripts = {"typed": text.strip()[:500]}
    else:
        run = [session.lang] if session.lang_locked else list(LANGS)
        results = await asyncio.gather(*(bhashini.asr(l, audio or b"") for l in run), return_exceptions=True)
        transcripts = {}
        for l, r in zip(run, results):
            if isinstance(r, UpstreamError):
                log.append(LogEntry(stage=f"asr_{l}", ms=0, detail=f"failed: {r.message}"))
            elif isinstance(r, BaseException):
                raise r
            else:
                t, ms, model = r
                transcripts[l] = t
                log.append(LogEntry(stage=f"asr_{l}", ms=ms, detail=model))
        if not transcripts:
            return _fixed(resp, session, "connection_slow")
    resp.transcripts = transcripts
    if not any(t.strip() for t in transcripts.values()):
        return _fixed(resp, session, "didnt_catch")

    # 1b. Choosing shopping modes at the start: "one and three", "ఒకటి మూడు", "एक और तीन" are read in code
    # (instant, and it sets the session language). Anything else goes to the LLM as usual.
    if expect == "modes":
        choice = modes.parse(transcripts)
        if choice:
            return await _choose_modes(session, resp, choice)

    # Goodbye, in any language, ends the session without an LLM call. With three ASR transcripts, only a transcript
    # in its own model's language counts (a wrong model writes nonsense in its script).
    for key, text in transcripts.items():
        bye = langs.detect_goodbye(text)
        if bye and key in (bye, "typed"):
            return _goodbye(resp, session, bye)

    # 2. LLM #1 reads the transcripts (Telugu/Hindi directly: the sandbox has no te→en / hi→en MT).
    user = _context(session) + "\nTRANSCRIPTS:\n" + "\n".join(f'{k}: "{v}"' for k, v in transcripts.items())
    if expect == "modes":
        user = "EXPECTING: the user is choosing shopping modes (see choose_modes).\n" + user
    models = llm.text_models()

    def ask(model: str):
        return llm.chat_json("llm_understand", prompts.UNDERSTAND_SYSTEM, user, timeout=UNDERSTAND_TIMEOUT_S,
                             model=model)

    try:
        # The fast text model first; if it hasn't answered after UNDERSTAND_HEDGE_S, the other model gets the same
        # question and the first good answer wins.
        obj, ms = await hedged(lambda: ask(models[0]), UNDERSTAND_HEDGE_S, second=lambda: ask(models[-1]))
        log.append(LogEntry(stage="llm_understand", ms=ms, detail=str(obj.pop(llm.MODEL_KEY, models[0]))))
        u = parse_understanding(obj)
        u.chosen_transcript = _chosen(obj, u, transcripts)
    except UpstreamError as e:
        log.append(LogEntry(stage="llm_understand", ms=0, detail=f"failed: {e.message}"))
        only = next(iter(transcripts.values()))
        switch = langs.detect_switch(only) if len(transcripts) == 1 else None
        if switch not in LANGS:
            return _fixed(resp, session, "connection_slow")
        u = Understanding(detected_lang=switch, lang_confidence=1.0, chosen_transcript=only,
                          intent="change_language", slots=Slots(target_lang=switch))
    if u.intent == "goodbye":
        return _goodbye(resp, session, u.detected_lang if u.detected_lang in LANGS else session.lang)
    if u.intent == "search":
        # The budget is read from the user's own words in code whenever they say one clearly ("under 2000",
        # "पंद्रह हज़ार से कम", "పదిహేను వేల లోపు"), and that wins over the LLM: live, the LLM missed Telugu number
        # words, and turned "under 2000" into min 2000 AND max 2000. The LLM's budget is the fallback.
        source = transcripts.get(u.detected_lang) or transcripts.get("typed") or " ".join(transcripts.values())
        lo, hi = numbers.budget(source)
        if lo is not None or hi is not None:
            u.slots.budget_min_inr, u.slots.budget_max_inr = lo, hi
    resp.understanding = u

    # 3. Language detect and lock.
    prev_lang, prev_locked = session.lang, session.lang_locked
    if not session.lang_locked:
        if u.detected_lang in LANGS:
            session.lang = u.detected_lang
            if u.lang_confidence >= LOCK_CONFIDENCE:
                session.lang_locked = True
                resp.lang_changed = True
                resp.play_first = "lang_confirm"
    elif u.detected_lang == "unknown" and u.lang_confidence < UNLOCK_CONFIDENCE:
        session.lang_locked = False

    # 4. Explicit switch ("Hindi", "తెలుగు", "change language").
    if u.intent in ("change_language", "clarify"):
        switch = langs.detect_switch(u.chosen_transcript or next(iter(transcripts.values())))
        if u.intent == "change_language" or switch:
            target = u.slots.target_lang or (switch if switch in LANGS else None)
            if target:
                session.lang, session.lang_locked = target, True
                resp.lang_changed = target != prev_lang or not prev_locked
                _sync(resp, session)
                return _fixed(resp, session, "lang_confirm")
            session.lang_locked = False
            _sync(resp, session)
            resp.reply = await _say(session, "Which language would you like? Telugu, Hindi or English?")
            return resp
    _sync(resp, session)

    if u.intent == "choose_modes":
        if expect != "modes":  # only meaningful while the client shows the choice
            u.intent = "clarify"
        else:
            choice = modes.ModeChoice(modes=[m for m in modes.MODES if m in (u.slots.modes or [])], done=True,
                                      lang=session.lang, heard=u.chosen_transcript)
            return await _choose_modes(session, resp, choice, understanding=u)

    if u.intent == "clarify" and u.detected_lang == "unknown" and u.lang_confidence < 0.3:
        return _fixed(resp, session, "didnt_catch")

    # 5. Confirmation gate.
    pending = session.pending_action()
    if u.intent == "confirm":
        if pending:
            session.pending = None
            resp.commands = [Command(**pending.command)]
        else:
            resp.reply = await _say(session, "There is nothing waiting for a yes right now. What would you like to do?")
        return resp
    if u.intent in ("deny", "cancel"):
        session.pending = None
        if pending:
            resp.reply = await _say(session, "Okay, I will leave your shopping cart as it is.")
        elif u.intent == "cancel":
            resp.local_action = "stop"
            resp.reply = await _say(session, "Okay, stopped.")
        else:
            resp.reply = await _say(session, "Okay. What would you like to do next?")
        return resp
    if pending and u.intent not in ("repeat", "set_speed", "help"):
        session.pending = None  # the user moved on: a later "yes" must not add the old item

    # 6. Route.
    return await _route(u, session, resp, caps)


async def _choose_modes(session: Session, resp: UnderstandResponse, choice: "modes.ModeChoice",
                        understanding: Understanding | None = None) -> UnderstandResponse:
    """Confirms the shopping modes the user picked, in their language. The client applies them (settings, layout,
    hands-free); the backend only learns the language from it. Ageing replies come from `mode.ageing`."""
    # The words heard set the language; a typed or clicked "1 and 3" says nothing about it, unless it is in
    # Telugu or Hindi script.
    if not session.lang_locked and choice.lang in LANGS and not (choice.typed and choice.lang == "en"):
        resp.lang_changed = choice.lang != session.lang
        session.lang, session.lang_locked = choice.lang, True
    _sync(resp, session)
    resp.understanding = understanding or Understanding(
        detected_lang=choice.lang if choice.lang in LANGS else "unknown",
        lang_confidence=0.9,
        chosen_transcript=choice.heard,
        normalized_query_en=choice.summary_en(),
        intent="choose_modes",
        slots=Slots(modes=choice.modes),
    )
    resp.understanding.slots.modes = choice.modes
    resp.reply = await speech.speak_native(session.lang, modes.reply(choice, session.lang), tts=session.tts)
    session.last_reply = resp.reply
    return resp


def _goodbye(resp: UnderstandResponse, session: Session, lang: str) -> UnderstandResponse:
    """Thank the user in the language they said goodbye in, and tell the client to end the session."""
    session.pending = None
    _sync(resp, session)
    resp.lang = lang if lang in LANGS else session.lang
    resp.local_action = "end"
    resp.play_first = "goodbye"
    resp.reply = RespondResponse(lang=resp.lang)
    return resp


def _sync(resp: UnderstandResponse, session: Session) -> None:
    resp.lang, resp.lang_locked = session.lang, session.lang_locked


async def _route(u: Understanding, session: Session, resp: UnderstandResponse, caps: set[str]) -> UnderstandResponse:
    intent = u.intent

    async def reply(sentences: list[str] | str) -> UnderstandResponse:
        resp.reply = await _say(session, sentences)
        return resp

    if intent == "search":
        params = search_params(u)
        if not params:
            return await reply("What would you like me to search for?")
        resp.commands = [Command(name="search_product", params=params)]
        return resp

    if intent == "remove_from_cart":
        if "remove_from_cart" not in caps:
            return await reply(OUTDATED_EXTENSION)
        item = _resolve_cart_item(u, session)
        if not item:
            return await reply("Which item? Say: read my shopping cart. Then say, for example: remove the second item.")
        session.pending = PendingAction(
            command={"name": "remove_from_cart", "params": {"asin": item["asin"]}}, title=item["title"],
            expires_at=time.time() + CONFIRM_WINDOW_S,
        )
        return await reply(f"Remove {item['title']} from your shopping cart? Please say yes or no.")

    if intent in ("product_details", "reviews", "similar", "add_to_cart"):
        product = _resolve_product(u, session)
        if not product:
            if not session.last_results and not session.last_product:
                return await reply("Please search for a product first. For example, say: phones under 15000.")
            return await reply("Which product? You can say, for example, the first one or the second one.")
        asin = product["asin"]
        if intent == "product_details":
            resp.commands = [Command(name="get_product_details", params={"asin": asin})]
            return resp
        if intent == "reviews":
            if "get_reviews" not in caps:
                return await reply(OUTDATED_EXTENSION)
            resp.commands = [Command(name="get_reviews", params={"asin": asin})]
            return resp
        if intent == "similar":
            if "get_similar" not in caps:
                return await reply(OUTDATED_EXTENSION)
            resp.commands = [Command(name="get_similar", params={"asin": asin})]
            return resp
        # add_to_cart: hold it behind the gate and ask.
        qty = min(5, max(1, u.slots.quantity or 1))
        params: dict[str, Any] = {"asin": asin}
        if qty > 1:
            params["quantity"] = qty
        title = product.get("title") or "this product"
        session.pending = PendingAction(
            command={"name": "add_to_cart", "params": params}, title=title,
            expires_at=time.time() + CONFIRM_WINDOW_S,
        )
        price = _fmt_price(product.get("price_inr"))
        return await reply(
            f"Add {title}{', ' + price if price else ''}, quantity {qty}, to your Amazon cart? Please say yes or no."
        )

    if intent == "compare":
        refs = [r for r in (u.slots.item_refs or []) if isinstance(r, int)]
        by_rank = {i.get("rank"): i for i in session.last_results}
        asins = list(dict.fromkeys(by_rank[r]["asin"] for r in refs if r in by_rank))[:3]
        if len(asins) < 2:
            return await reply("Tell me which two or three to compare. For example: compare the first and the second.")
        resp.commands = [Command(name="get_product_details", params={"asin": a}) for a in asins]
        return resp

    if intent == "get_cart":
        resp.commands = [Command(name="get_cart")]
        return resp

    if intent == "repeat":
        if session.last_reply is not None:
            resp.reply = session.last_reply
            return resp
        return await reply("I have not said anything yet. What would you like to buy?")

    if intent == "help":
        return await reply(HELP_EN)

    if intent == "set_speed":
        old = session.speed
        session.speed = _speed(u, old)
        resp.local_action, resp.speed = "set_speed", session.speed
        word = "faster" if session.speed > old else "slower" if session.speed < old else "at this speed"
        return await reply(f"Okay, I will speak {word}.")

    if intent == "explain_simpler":
        if not session.last_respond:
            return await reply("Ask me something first, and I will explain it simply.")
        req = RespondRequest.model_validate({**session.last_respond, "mode": {"simpler": True, "ageing": False}})
        resp.reply = await respond(session, req)
        return resp

    # clarify (or anything unexpected)
    return await reply(u.clarify_question_en or "Sorry, could you say that another way?")


# ─── Step 2: respond ──────────────────────────────────────────────────────────


async def respond(session: Session, req: RespondRequest) -> RespondResponse:
    log: list[LogEntry] = []
    display = Display()
    mode = req.mode.model_dump()
    ext = req.extension_result
    data = analyze.payload_data(ext)
    summary = ext.get("summary") if isinstance(ext, dict) and isinstance(ext.get("summary"), str) else ""

    if req.extension_error:
        sentences = [_ERROR_LINES.get(req.extension_error.code, _GENERIC_ERROR)]
    elif req.intent == "search":
        sentences, display = await _respond_search(session, data, mode, log)
    elif req.intent == "product_details":
        sentences, display = await _respond_product(session, data, log)
    elif req.intent == "reviews":
        sentences, display = await _respond_reviews(data, log)
    elif req.intent == "compare":
        sentences, display = await _respond_compare(session, ext, log)
    elif req.intent == "similar":
        sentences, display = await _respond_similar(session, data, log)
    elif req.intent == "remove_from_cart" or (isinstance(ext, dict) and ext.get("intent") == "remove_from_cart"):
        sentences, display = _respond_removed(session, data)
    elif req.intent in ("confirm", "add_to_cart"):
        sentences, display = _respond_added(session, data)
    elif req.intent == "get_cart":
        sentences, display = _respond_cart(session, data)
    else:
        sentences = [summary or "Done."]

    if req.mode.ageing and not req.extension_error and req.intent in _NEXT_STEP:
        # Guided shopping (older adults): every answer ends with the one thing to say next.
        sentences = [*sentences, _NEXT_STEP[req.intent]]

    session.tts = req.tts
    r = await speech.speak(session.lang, sentences, req.gender, tts=req.tts)
    r.display = display
    r.log = log + r.log
    session.last_reply = r
    if not req.extension_error:
        session.last_respond = req.model_dump(exclude={"mode"})
    return r


# Guided shopping: the next step after each kind of answer. Plain words, said after the answer, in the user's language.
_PICK_ONE = "Next step: say the number of the product you like. For example, tell me about number one."
_NEXT_STEP = {
    "search": _PICK_ONE,
    "similar": _PICK_ONE,
    "product_details": "Next step: say, add it to my shopping cart. Or say, show me similar ones.",
    "reviews": "Next step: say, add it to my shopping cart. Or say, show me similar ones.",
    "compare": "Next step: say, add the first one to my shopping cart. Or, add the second one.",
    "confirm": "Next step: it is in your shopping cart. Saarathi never pays. When you are ready, pay on Amazon "
               "yourself, or ask someone you trust to help.",
    "get_cart": "Next step: when you are ready, pay on Amazon yourself, or ask someone you trust to help.",
}


def _links(items: list[dict[str, Any]]) -> list[dict[str, str]]:
    return [
        {"href": f"https://www.amazon.in/dp/{i['asin']}", "label": str(i.get("title") or i["asin"])}
        for i in items if i.get("asin")
    ]


def _option_line(i: dict[str, Any], spoken: bool = False) -> str:
    """Display: "…, rated 4.2 stars from 2646 reviews." Spoken: "…, 4.2 stars, 2646 reviews." The spoken form is
    shorter (sandbox TTS takes 5-10 s per chunk) and translates cleanly: the live Hindi MT turned "rated 4.2 stars
    from 2646 reviews" into "4.2 stars were fixed from 2646 reviews"."""
    parts = [f"Option {i['rank']}, {i.get('title', '')}"]
    if i.get("price_inr") is not None:
        parts.append(_fmt_price(i["price_inr"]))
    if i.get("rating") is not None and spoken:
        parts.append(f"{i['rating']} stars")
        if i.get("review_count"):
            parts.append(f"{i['review_count']} reviews")
    elif i.get("rating") is not None:
        rc = f" from {i['review_count']} reviews" if i.get("review_count") else ""
        parts.append(f"rated {i['rating']} stars{rc}")
    if i.get("sponsored"):
        parts.append("sponsored")
    return ", ".join(parts) + "."


async def _respond_search(session, data, mode, log):
    raw = analyze.extract_items(data)
    if not raw:
        session.last_results = []
        return [_ERROR_LINES["NO_RESULTS"]], Display(heading="No matches")
    limit = 3 if mode.get("ageing") else 5
    items = [analyze.compact_item(i, n + 1) for n, i in enumerate(raw[:limit])]
    session.last_results = items
    session.last_product = None
    total = data.get("totalAfterFilter", len(raw)) if isinstance(data, dict) else len(raw)
    query = data.get("query", "") if isinstance(data, dict) else ""
    display = Display(heading=f"Results for {query}" if query else "Results", bullets=[_option_line(i) for i in items],
                      links=_links(items))
    if not get_settings().llm_search_reply:
        return _search_template(total, items), display
    try:
        obj, entry = await analyze.respond_text("search_results", {"total_matches": total, "items": items}, mode, query)
        log.append(entry)
        sentences = [str(s) for s in obj.get("sentences_en") or [] if str(s).strip()]
        d = obj.get("display") or {}
        if d.get("heading"):
            display.heading = str(d["heading"])
        if sentences:
            return sentences, display
    except UpstreamError as e:
        log.append(LogEntry(stage="llm_respond", ms=0, detail=f"failed: {e.message}"))
    return _search_template(total, items), display


def _search_template(total: int, items: list[dict[str, Any]]) -> list[str]:
    """The default search answer: instant, and the live LLM's answer was almost word for word the same."""
    n = len(items)
    # Wording checked through the live MT: "matches" became cricket matches in Telugu, and a bare "cart" became
    # "car" (कार) in Hindi. Say "products" and "shopping cart".
    # One opening sentence, not two: every sentence costs a TTS call.
    head = f"Here are the best {n} of {total} products." if total > n else f"Here are {n} products."
    return [head, *(_option_line(i, spoken=True) for i in items),
            "Which one would you like to hear more about, or add to your shopping cart?"]


async def _respond_product(session, data, log):
    if not isinstance(data, dict) or not data.get("asin"):
        return [_GENERIC_ERROR], Display()
    session.last_product = {**analyze.compact_product(data), "spokenTitle": data.get("spokenTitle")}
    title = data.get("spokenTitle") or data.get("title") or "This product"
    display = Display(heading=title, links=_links([{"asin": data["asin"], "title": title}]))
    try:
        obj, entry = await analyze.clean_product(data)
        log.append(entry)
        display.heading = str(obj.get("short_title") or title)
        display.bullets = [str(s) for s in obj.get("key_specs") or []]
        if obj.get("spoken_summary_en"):
            return [str(obj["spoken_summary_en"])], display
    except UpstreamError as e:
        log.append(LogEntry(stage="llm_clean_product", ms=0, detail=f"failed: {e.message}"))
    s = [f"{title} costs {_fmt_price(data.get('price')) or 'an unknown price'}."]
    if data.get("rating") is not None:
        s.append(f"It is rated {data['rating']} stars from {data.get('reviewCount', 'some')} reviews.")
    s.append("It is in stock." if data.get("inStock") else "It is out of stock right now.")
    bullets = (data.get("bullets") or [])[:3]
    display.bullets = display.bullets or bullets
    s += [b.split(".")[0] + "." for b in bullets[:2]]
    s.append("Would you like to add it to your shopping cart?")
    return s, display


async def _respond_reviews(data, log):
    try:
        obj, entry = await analyze.summarize_reviews(data)
        log.append(entry)
    except UpstreamError as e:
        log.append(LogEntry(stage="llm_reviews", ms=0, detail=f"failed: {e.message}"))
        return ["I could not summarise the reviews right now. Please try again."], Display()
    pros = [str(p) for p in obj.get("pros") or []]
    cons = [str(c) for c in obj.get("cons") or []]
    s = [str(obj.get("verdict_en") or "")]
    if pros:
        s.append("Buyers like: " + "; ".join(pros) + ".")
    if cons:
        s.append("Some complain about: " + "; ".join(cons) + ".")
    if obj.get("warning_en"):
        s.append(str(obj["warning_en"]))
    if obj.get("based_on"):
        s.append(f"This is based on {obj['based_on']}.")
    bullets = [f"Pro: {p}" for p in pros] + [f"Con: {c}" for c in cons]
    return [x for x in s if x.strip()], Display(heading="What buyers say", bullets=bullets)


async def _respond_compare(session, ext, log):
    products = ext if isinstance(ext, list) else []
    try:
        obj, entry = await analyze.compare(products)
        log.append(entry)
        t = obj.get("table") or {}
        table = Table(caption=str(t.get("caption") or "Comparison"), columns=[str(c) for c in t.get("columns") or []],
                      rows=[[str(c) for c in row] for row in t.get("rows") or []], summary_en=obj.get("summary_en"))
        return [str(obj.get("summary_en") or "Here is the comparison.")], Display(heading=table.caption, table=table)
    except ValueError:
        return ["I need two or three products to compare."], Display()
    except (UpstreamError, ValidationError) as e:
        log.append(LogEntry(stage="llm_compare", ms=0, detail=f"failed: {getattr(e, 'message', 'bad table')}"))
        return ["I could not compare them right now. Please try again."], Display()


async def _respond_similar(session, data, log):
    candidates = analyze.extract_items(data)
    if not candidates:
        return ["I could not find similar products."], Display()
    try:
        # The extension's get_similar result carries its base product, so "similar to the second one" works
        # straight after a search, when no product has been read out yet.
        base = data.get("base") if isinstance(data, dict) and isinstance(data.get("base"), dict) else None
        picks, entry = await analyze.similar(base or session.last_product or {}, candidates)
        log.append(entry)
    except UpstreamError as e:
        log.append(LogEntry(stage="llm_similar", ms=0, detail=f"failed: {e.message}"))
        picks = [{"item": c, "reason_en": ""} for c in candidates[:3]]
    items = [analyze.compact_item(p["item"], n + 1) | {"rank": n + 1} for n, p in enumerate(picks)]
    session.last_results = items
    s = [f"Here are {len(items)} alternatives."]
    for i, p in zip(items, picks):
        s.append(_option_line(i) + (f" {p['reason_en']}" if p["reason_en"] else ""))
    s.append("Which one would you like to hear more about?")
    return s, Display(heading="Similar products", bullets=s[1:-1], links=_links(items))


def _respond_added(session, data):
    if not isinstance(data, dict):
        return [_ERROR_LINES["CART_FAILED"]], Display()
    title = data.get("title") or "the item"
    if not data.get("added"):
        return [_ERROR_LINES["CART_FAILED"]], Display(heading="Not added")
    if data.get("asin"):
        session.last_added = {"asin": data["asin"], "title": title}
    s = [f"Done. I added {title} to your shopping cart."]
    if data.get("cartCount") is not None:
        n = data["cartCount"]
        s.append(f"You now have {n} item{'s' if n != 1 else ''} in your shopping cart.")
    return s, Display(heading="Added to cart", bullets=[title])


def _respond_removed(session, data):
    if not isinstance(data, dict):
        return [_ERROR_LINES["CART_FAILED"]], Display()
    if not data.get("removed"):
        return ["That product is not in your shopping cart, so I did not remove anything."], Display(heading="Not in cart")
    title = data.get("title") or "the item"
    asin = data.get("asin")
    kept = [i for i in session.last_cart if i.get("asin") != asin]
    session.last_cart = [{**i, "rank": n} for n, i in enumerate(kept, 1)]
    if session.last_added and session.last_added.get("asin") == asin:
        session.last_added = None
    s = [f"Done. I removed {title} from your shopping cart."]
    if data.get("cartCount") is not None:
        n = data["cartCount"]
        s.append(f"You now have {n} item{'s' if n != 1 else ''} in your shopping cart.")
    return s, Display(heading="Removed from cart", bullets=[title])


def _respond_cart(session, data):
    items = data.get("items") or [] if isinstance(data, dict) else []
    session.last_cart = [
        {"rank": n, "asin": i["asin"], "title": i.get("spokenTitle") or i.get("title") or "item"}
        for n, i in enumerate(items, 1) if isinstance(i, dict) and i.get("asin")
    ]
    if not items:
        return ["Your shopping cart is empty."], Display(heading="Your cart", bullets=[])
    count = data.get("cartCount") or len(items)
    s = [f"You have {count} item{'s' if count != 1 else ''} in your shopping cart."]
    lines = []
    for n, i in enumerate(items[:5], 1):
        price = _fmt_price(i.get("price"))
        qty = f", quantity {i['quantity']}" if i.get("quantity", 1) != 1 else ""
        lines.append(f"{n}. {i.get('title', 'item')}{', ' + price if price else ''}{qty}.")
    s += lines
    if data.get("subtotal"):
        s.append(f"The subtotal is {data['subtotal']}.")
    return s, Display(heading="Your cart", bullets=lines)
