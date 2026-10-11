"""One shared httpx client and a retry helper (one retry on network errors; 429 and 5xx retried with backoff)."""

import asyncio
import time

import httpx

_client: httpx.AsyncClient | None = None


def client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(follow_redirects=False)
    return _client


async def close() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None


class UpstreamError(Exception):
    """An outside service failed. `stage` names the call (asr_te, mt_en_hi, llm_understand, ...)."""

    def __init__(self, stage: str, message: str):
        super().__init__(f"{stage}: {message}")
        self.stage = stage
        self.message = message


def _retryable(status: int) -> bool:
    return status == 429 or status >= 500


async def post(stage: str, url: str, *, timeout: float, attempts: int = 2, retry_timeouts: bool = True,
               **kwargs) -> tuple[httpx.Response, int]:
    """POST with retries. Returns (response, elapsed ms). Raises UpstreamError; never includes headers (keys).

    A network error is retried once, and so is a timeout unless retry_timeouts is False (a caller with its own
    deadline, like the voice turn, would rather fail fast than wait twice). 429 and 5xx are retried up to
    `attempts` times in all, with a short growing pause: NVIDIA's free endpoint answers "503 ResourceExhausted" within a second when busy,
    and usually works a moment later.
    """
    started = time.perf_counter()
    last = ""
    network_retried = False
    for attempt in range(max(1, attempts)):
        if attempt:
            await asyncio.sleep(0.4 * attempt if last.startswith("HTTP") else 0)
        try:
            r = await client().post(url, timeout=timeout, **kwargs)
        except httpx.TransportError as e:
            last = f"network error ({type(e).__name__})"
            if network_retried or (not retry_timeouts and isinstance(e, httpx.TimeoutException)):
                break
            network_retried = True
            continue
        if _retryable(r.status_code) and attempt < attempts - 1:
            last = f"HTTP {r.status_code}"
            continue
        if r.status_code >= 400:
            raise UpstreamError(stage, f"HTTP {r.status_code}: {r.text[:200]}")
        return r, int((time.perf_counter() - started) * 1000)
    raise UpstreamError(stage, last)


async def hedged(make, after: float, second=None):
    """Tail-latency guard ("The Tail at Scale"): if make()'s call isn't done after `after` s, start a second one and
    return whichever succeeds first. Only for cheap, idempotent calls that the service can serve in parallel (MT),
    never for TTS, which the sandbox serves one at a time. `second`, if given, makes the duplicate instead
    (e.g. the same question to another model)."""
    first = asyncio.ensure_future(make())
    done, _ = await asyncio.wait({first}, timeout=after)
    if done:
        return first.result()
    pending = {first, asyncio.ensure_future((second or make)())}
    error: BaseException | None = None
    while pending:
        done, pending = await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
        for t in done:
            if t.exception() is None:
                for p in pending:
                    p.cancel()
                return t.result()
            error = t.exception()
    assert error is not None
    raise error
