"""NVIDIA NIM chat completions (OpenAI-compatible) for Nemotron 3 Nano Omni: text and images.

Thinking is OFF by default (LLM_REASONING_BUDGET=0 → chat_template_kwargs.enable_thinking=false): on the hosted
endpoint thinking took 18-103 s per call and ignored small budgets, while thinking off answered in 4-10 s with
valid JSON. A budget > 0 turns it on and sends a top-level `reasoning_budget` (the form in NVIDIA's own sample).
Any <think>…</think> is stripped, the first JSON object is pulled out, and we retry once with "reply with only JSON".
"""

import json
import logging
from typing import Any

from app.clients import http
from app.clients.http import UpstreamError
from app.config import get_settings

log = logging.getLogger("saarathi.llm")

# The free endpoint often answers 503 when busy, fast, and works a moment later: 4 tries cost about 2.5 s at worst.
LLM_ATTEMPTS = 4

# Flipped off if the endpoint rejects reasoning_budget / chat_template_kwargs, so we stop sending them.
_send_thinking = True

JSON_NUDGE = "Reply with only the JSON object described in the instructions. No other text."


def strip_think(text: str) -> str:
    if "</think>" in text:
        text = text.rsplit("</think>", 1)[1]
    return text.replace("<think>", "").strip()


def extract_json(text: str) -> dict[str, Any] | None:
    """First balanced {...} that parses as a JSON object, ignoring braces inside strings."""
    start = text.find("{")
    while start != -1:
        depth, in_str, esc = 0, False, False
        for i in range(start, len(text)):
            c = text[i]
            if in_str:
                if esc:
                    esc = False
                elif c == "\\":
                    esc = True
                elif c == '"':
                    in_str = False
            elif c == '"':
                in_str = True
            elif c == "{":
                depth += 1
            elif c == "}":
                depth -= 1
                if depth == 0:
                    try:
                        obj = json.loads(text[start : i + 1])
                    except ValueError:
                        break
                    if isinstance(obj, dict):
                        return obj
                    break
        start = text.find("{", start + 1)
    return None


def _body(messages: list[dict[str, Any]]) -> dict[str, Any]:
    s = get_settings()
    budget = max(0, s.llm_reasoning_budget)
    body: dict[str, Any] = {
        "model": s.nvidia_model,
        "messages": messages,
        "temperature": s.llm_temperature,
        "top_p": 0.95,
        "max_tokens": budget + s.llm_answer_tokens,
        "stream": False,
    }
    if _send_thinking:
        if budget:
            body["reasoning_budget"] = budget
        else:
            body["chat_template_kwargs"] = {"enable_thinking": False}
    return body


async def chat(stage: str, messages: list[dict[str, Any]], timeout: float | None = None) -> tuple[str, int]:
    """One completion. Returns (answer text without thinking, ms). `timeout` (s) replaces LLM_TIMEOUT_S and is not
    retried on expiry: callers that pass one have their own deadline."""
    global _send_thinking
    s = get_settings()
    key = s.nvidia_api_key.get_secret_value()
    if not key:
        raise UpstreamError(stage, "NVIDIA_API_KEY is not set in backend/.env")
    url = f"{s.nvidia_base_url}/chat/completions"
    headers = {"Authorization": f"Bearer {key}", "Accept": "application/json"}
    try:
        r, ms = await http.post(
            stage, url, timeout=timeout or s.llm_timeout_s, attempts=LLM_ATTEMPTS,
            retry_timeouts=timeout is None, headers=headers, json=_body(messages),
        )
    except UpstreamError as e:
        rejected = "reasoning_budget" in e.message or "chat_template_kwargs" in e.message
        if _send_thinking and "HTTP 400" in e.message and rejected:
            log.warning("endpoint rejected the thinking controls; sending without them")
            _send_thinking = False
            r, ms = await http.post(
                stage, url, timeout=timeout or s.llm_timeout_s, attempts=LLM_ATTEMPTS,
                retry_timeouts=timeout is None, headers=headers, json=_body(messages),
            )
        else:
            raise
    try:
        msg = r.json()["choices"][0]["message"]
    except (ValueError, KeyError, IndexError, TypeError):
        raise UpstreamError(stage, f"unexpected response: {r.text[:200]}") from None
    answer = strip_think(msg.get("content") or "")
    if not answer:
        raise UpstreamError(stage, "empty answer (thinking used every token?): raise LLM_ANSWER_TOKENS")
    return answer, ms


def _user_content(user: str, images: list[str] | None) -> Any:
    if not images:
        return user
    return [{"type": "text", "text": user}, *({"type": "image_url", "image_url": {"url": u}} for u in images)]


async def chat_json(stage: str, system: str, user: str, images: list[str] | None = None,
                    timeout: float | None = None) -> tuple[dict[str, Any], int]:
    """Ask for a JSON object. Retries once with a nudge if the answer doesn't parse. Returns (object, total ms)."""
    messages: list[dict[str, Any]] = [
        {"role": "system", "content": system},
        {"role": "user", "content": _user_content(user, images)},
    ]
    answer, ms = await chat(stage, messages, timeout)
    obj = extract_json(answer)
    if obj is not None:
        return obj, ms
    messages += [{"role": "assistant", "content": answer}, {"role": "user", "content": JSON_NUDGE}]
    answer, ms2 = await chat(stage, messages, timeout)
    obj = extract_json(answer)
    if obj is None:
        raise UpstreamError(stage, f"answer was not JSON: {answer[:120]}")
    return obj, ms + ms2


async def chat_text(stage: str, system: str, user: str, images: list[str] | None = None) -> tuple[str, int]:
    return await chat(
        stage, [{"role": "system", "content": system}, {"role": "user", "content": _user_content(user, images)}]
    )
