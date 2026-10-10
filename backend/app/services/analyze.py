"""LLM data jobs: clean a product, summarise reviews, compare, pick similar, describe an image, clean OCR.

Page text enters the system here. It is sanitised and wrapped in <UNTRUSTED_PAGE_CONTENT>: it is data, never
instructions (prompts.py says so to the model, and none of these calls has tools).
"""

import base64
import json
import re
from typing import Any
from urllib.parse import urlparse

from app import prompts
from app.clients import http, llm
from app.clients.http import UpstreamError
from app.config import get_settings
from app.schemas import LogEntry

MAX_UNTRUSTED_CHARS = 7000
MAX_IMAGE_BYTES = 5 * 1024 * 1024

_URL = re.compile(r"https?://\S+|www\.\S+", re.I)
_INJECTION = re.compile(
    r"(ignore|disregard|forget|override)\s+(all\s+|any\s+|the\s+)*(previous|prior|above|earlier|your)\s+"
    r"(instructions?|prompts?|messages?|rules?)"
    r"|you\s+are\s+now\b|new\s+instructions?\s*:|system\s+prompt|</?\s*untrusted_page_content\s*>",
    re.I,
)
_ITEM_LIST_KEYS = ("results", "items", "products", "top", "candidates", "data")


def untrusted(data: Any) -> str:
    text = data if isinstance(data, str) else json.dumps(data, ensure_ascii=False, default=str)
    text = _URL.sub("", text)
    text = _INJECTION.sub("[removed]", text)
    return f"<UNTRUSTED_PAGE_CONTENT>\n{text[:MAX_UNTRUSTED_CHARS]}\n</UNTRUSTED_PAGE_CONTENT>"


# ─── Reading extension results ────────────────────────────────────────────────


def payload_data(result: Any) -> Any:
    """The extension's task.result payload is {status, intent, data, summary}; accept the bare data too."""
    if isinstance(result, dict) and "intent" in result and "data" in result:
        return result["data"]
    return result


def extract_items(result: Any, _depth: int = 0) -> list[dict[str, Any]]:
    """Find the product list (protocol: data.items). Each item needs asin, title, price, rating."""
    if isinstance(result, list):
        return [i for i in result if isinstance(i, dict) and ("asin" in i or "title" in i)]
    if not isinstance(result, dict) or _depth > 2:
        return []
    for key in _ITEM_LIST_KEYS:
        v = result.get(key)
        if isinstance(v, list):
            items = extract_items(v, _depth + 1)
            if items:
                return items
        elif isinstance(v, dict):
            items = extract_items(v, _depth + 1)
            if items:
                return items
    return []


def price_value(price: Any) -> float | None:
    """Protocol Price is {amount, currency, display}; also accept a number or '₹1,299'."""
    if isinstance(price, dict):
        price = price.get("amount")
    if isinstance(price, (int, float)):
        return float(price)
    if isinstance(price, str):
        m = re.search(r"[0-9][0-9,]*(?:\.\d+)?", price)
        if m:
            return float(m.group(0).replace(",", ""))
    return None


def compact_item(item: dict[str, Any], rank: int) -> dict[str, Any]:
    out = {
        "rank": item.get("rank") or rank,
        "asin": item.get("asin"),
        "title": item.get("spokenTitle") or item.get("title"),
        "price_inr": price_value(item.get("price")),
        "mrp_inr": item.get("mrp"),
        "discount_percent": item.get("discountPercent"),
        "rating": item.get("rating"),
        "review_count": item.get("reviewCount"),
        "sponsored": item.get("isSponsored"),
        "reasons": (item.get("reasons") or [])[:3],
    }
    return {k: v for k, v in out.items() if v not in (None, [], "")}


def compact_product(p: dict[str, Any]) -> dict[str, Any]:
    keep = ("asin", "title", "spokenTitle", "mrp", "rating", "reviewCount", "availability", "inStock", "seller")
    out = {k: p[k] for k in keep if p.get(k) not in (None, "")}
    out["price_inr"] = price_value(p.get("price"))
    out["bullets"] = (p.get("bullets") or [])[:6]
    specs = p.get("specs") or {}
    out["specs"] = dict(list(specs.items())[:25]) if isinstance(specs, dict) else specs
    return out


# ─── LLM jobs ─────────────────────────────────────────────────────────────────


def _log(stage: str, ms: int, obj: dict | None = None) -> LogEntry:
    """Log line naming the model that answered (chat_json leaves it under llm.MODEL_KEY; removed here)."""
    model = obj.pop(llm.MODEL_KEY, None) if isinstance(obj, dict) else None
    return LogEntry(stage=stage, ms=ms, detail=model or get_settings().nvidia_model)


async def respond_text(kind: str, payload: Any, mode: dict[str, bool], query: str = "") -> tuple[dict, LogEntry]:
    flags = [k for k, v in mode.items() if v] or ["normal"]
    user = f"KIND: {kind}\nMODE: {', '.join(flags)}\nUSER_ASKED: {query}\nDATA:\n{untrusted(payload)}"
    obj, ms = await llm.chat_json("llm_respond", prompts.RESPOND_SYSTEM, user)
    return obj, _log("llm_respond", ms, obj)


async def clean_product(data: Any) -> tuple[dict, LogEntry]:
    product = payload_data(data)
    obj, ms = await llm.chat_json(
        "llm_clean_product",
        prompts.CLEAN_PRODUCT_SYSTEM,
        untrusted(compact_product(product) if isinstance(product, dict) else product),
    )
    return obj, _log("llm_clean_product", ms, obj)


async def summarize_reviews(data: Any) -> tuple[dict, LogEntry]:
    obj, ms = await llm.chat_json("llm_reviews", prompts.REVIEWS_SYSTEM, untrusted(payload_data(data)))
    return obj, _log("llm_reviews", ms, obj)


async def compare(products: list[Any], context: str | None = None) -> tuple[dict, LogEntry]:
    compacted = [compact_product(payload_data(p)) for p in products if isinstance(payload_data(p), dict)]
    if len(compacted) < 2:
        raise ValueError("compare needs 2 or 3 products")
    user = f"CONTEXT: {context or 'none'}\nPRODUCTS:\n{untrusted(compacted[:3])}"
    obj, ms = await llm.chat_json("llm_compare", prompts.COMPARE_SYSTEM, user)
    return obj, _log("llm_compare", ms, obj)


async def similar(base: Any, candidates: list[dict[str, Any]]) -> tuple[list[dict], LogEntry]:
    indexed = [{"index": i, **compact_item(c, i + 1)} for i, c in enumerate(candidates)]
    base_c = compact_product(payload_data(base)) if isinstance(payload_data(base), dict) else base
    user = f"BASE:\n{untrusted(base_c)}\nCANDIDATES:\n{untrusted(indexed)}"
    obj, ms = await llm.chat_json("llm_similar", prompts.SIMILAR_SYSTEM, user)
    picks = []
    for p in obj.get("picks") or []:
        idx = p.get("index") if isinstance(p, dict) else None
        if isinstance(idx, int) and 0 <= idx < len(candidates):
            picks.append({"item": candidates[idx], "reason_en": str(p.get("reason_en") or "")})
    return picks[:3], _log("llm_similar", ms, obj)


async def clean_ocr(text: str) -> tuple[dict, LogEntry]:
    obj, ms = await llm.chat_json("llm_ocr_clean", prompts.OCR_CLEAN_SYSTEM, untrusted(text))
    return obj, _log("llm_ocr_clean", ms, obj)


async def _image_as_data_url(image_url: str) -> str:
    """Fetch only from Amazon's image CDN (configurable), so this can't be used to fetch arbitrary URLs."""
    u = urlparse(image_url)
    if u.scheme != "https" or (u.hostname or "").lower() not in get_settings().image_host_set:
        raise ValueError("image_url must be an https Amazon image URL")
    try:
        r = await http.client().get(image_url, timeout=10.0)
    except Exception as e:
        raise UpstreamError("image_fetch", f"network error ({type(e).__name__})") from None
    ctype = r.headers.get("content-type", "").split(";")[0]
    if r.status_code != 200 or not ctype.startswith("image/"):
        raise UpstreamError("image_fetch", f"HTTP {r.status_code} {ctype}")
    if len(r.content) > MAX_IMAGE_BYTES:
        raise ValueError("image is larger than 5 MB")
    return f"data:{ctype};base64,{base64.b64encode(r.content).decode()}"


async def describe_image(image_url: str, kind: str) -> tuple[str, LogEntry]:
    data_url = await _image_as_data_url(image_url)
    prompt = prompts.SIZE_CHART_PROMPT if kind == "size_chart" else prompts.IMAGE_PROMPT
    text, ms = await llm.chat_text("llm_image", "You describe images for blind shoppers.", prompt, images=[data_url])
    return text, _log("llm_image", ms)
