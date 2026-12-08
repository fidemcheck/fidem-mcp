"""Fidem pre-payment guard for the x402 Python client.

Registers on x402's ``on_before_payment_creation`` hook. Before the client signs a payment, it looks up the seller's
domain at Fidem, which says which company runs that domain: official register (EU VIES, UK Companies House),
a signed identity file the seller published, domain age, TLS and open phishing lists.

A "verified" answer means the seller proved it controls the domain and Fidem signed the company it matched in an
official register. It clears the identity check only. It does not say who receives the money (pay_to) or whether the
payment is authorized: keep your spend limits, amount checks and approvals as they are.

Which domain: ``resource.url`` in the 402 is written by the seller, so a server could name a domain it does not run.
Register ``hook.on_payment_required`` on the x402HTTPClient (or x402HTTPClientSync) as well and the guard checks the host
that actually answered the 402, and in block mode aborts if ``resource.url`` names an unrelated domain. Without it, it
falls back to ``resource.url``.

No dependencies beyond x402 itself. Free without a key (50 lookups a day per connection); with FIDEM_API_KEY each
answer carries a signed receipt. Docs: https://fidemcheck.com/for-agents.html
"""
from __future__ import annotations

import asyncio
import json
import os
import time
from collections import OrderedDict
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Iterable

__version__ = "0.1.1"
__all__ = ["fidem_before_pay", "fidem_before_pay_sync", "fidem_lookup", "resource_domain", "is_verified", "same_site"]

API = "https://fidemcheck.com/api/v1/shop"
UA = f"fidemcheck-x402-py/{__version__}"


def _norm(host: str) -> str:
    host = host.strip().lower()
    return host[4:] if host.startswith("www.") else host


def _url_domain(url: Any) -> str | None:
    if not isinstance(url, str) or not url:
        return None
    host = urllib.parse.urlsplit(url).hostname
    return _norm(host) if host else None


def same_site(a: str, b: str) -> bool:
    """Same domain, or one is a subdomain of the other (api.shop.example and shop.example)."""
    return a == b or a.endswith("." + b) or b.endswith("." + a)


def resource_domain(context: Any) -> str | None:
    """Domain of the paid resource (v2 ``payment_required.resource.url``, v1 ``selected_requirements.resource``)."""
    url = None
    resource = getattr(getattr(context, "payment_required", None), "resource", None)
    if resource is not None:
        url = getattr(resource, "url", None)
    if not url:
        url = getattr(getattr(context, "selected_requirements", None), "resource", None)
    if not isinstance(url, str) or not url:
        return None
    host = urllib.parse.urlsplit(url).hostname
    return _norm(host) if host else None


def is_verified(answer: dict | None) -> bool:
    """True only when Fidem signed the seller's identity. Anything else is "not verified", which is not a sign of fraud."""
    return bool(answer) and answer.get("decision") == "verified" and answer.get("identity_verified") is True


def fidem_lookup(domain: str, *, api_key: str | None = None, max_wait_seconds: float = 30, timeout: float = 20,
                 opener: Callable[..., Any] | None = None) -> dict:
    """One lookup at Fidem (blocking). Waits while a first lookup of an unseen domain is in progress."""
    key = api_key or os.environ.get("FIDEM_API_KEY")
    headers = {"Accept": "application/json", "User-Agent": UA}
    if key:
        headers["Authorization"] = f"Bearer {key}"
    url = f"{API}?domain={urllib.parse.quote(domain)}"
    limit = time.monotonic() + max_wait_seconds
    open_ = opener or urllib.request.urlopen
    while True:
        try:
            with open_(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
                body = json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 401:
                return {"error": "invalid_api_key"}
            if e.code == 429:
                return {"error": "rate_limited"}
            try:
                body = json.loads(e.read().decode("utf-8"))
            except Exception:
                return {"error": f"http_{e.code}"}
        if body.get("error"):
            return body
        partial = body.get("lookup_status") in ("in_progress", "busy")
        wait = min(float(body.get("retry_after_seconds") or 10), 30)
        if not partial or time.monotonic() + wait > limit:
            return body
        time.sleep(wait)


class _Guard:
    def __init__(self, mode: str, allow: Iterable[str], on_result: Callable[[dict], Any] | None, on_error: str,
                 cache_seconds: float, lookup: dict):
        if mode not in ("block", "warn") or on_error not in ("block", "allow"):
            raise ValueError("mode must be 'block' or 'warn'; on_error must be 'block' or 'allow'")
        self.mode, self.on_result, self.on_error = mode, on_result, on_error
        self.trusted = {_norm(d) for d in allow}
        self.cache_seconds, self.lookup = cache_seconds, lookup
        self.cache: dict[str, tuple[float, dict]] = {}
        # id(payment_required) -> (payment_required, host that answered the 402), from on_payment_required. Pydantic
        # models are neither hashable nor weak-referenceable, so the object is kept to rule out a reused id; last 256 only.
        self.answered: OrderedDict[int, tuple[Any, str]] = OrderedDict()

    def remember(self, context: Any) -> None:
        pr = getattr(context, "payment_required", None)
        host = _url_domain(getattr(context, "request_url", None))
        if pr is None or not host:
            return
        self.answered[id(pr)] = (pr, host)
        self.answered.move_to_end(id(pr))
        while len(self.answered) > 256:
            self.answered.popitem(last=False)

    def target(self, context: Any):
        """(domain to check, mismatch info or None). Prefers the host that answered over the one resource.url claims."""
        pr = getattr(context, "payment_required", None)
        hit = self.answered.get(id(pr)) if pr is not None else None
        responder = hit[1] if hit and hit[0] is pr else None
        claimed = resource_domain(context)
        if responder and claimed and not same_site(responder, claimed):
            return responder, {"domain": responder, "answer": None, "allowed": False,
                               "mismatch": {"responder": responder, "claimed": claimed}}
        return responder or claimed, None

    def mismatch_abort(self, info: dict):
        from x402.schemas import AbortResult

        m = info["mismatch"]
        return AbortResult(reason=f"Fidem: the 402 came from {m['responder']} but its resource.url names {m['claimed']}. "
                                  "Not paying.")

    def cached(self, domain: str) -> dict | None:
        hit = self.cache.get(domain)
        return hit[1] if hit and hit[0] > time.monotonic() else None

    def store(self, domain: str, answer: dict) -> None:
        if not answer.get("error"):
            self.cache[domain] = (time.monotonic() + self.cache_seconds, answer)

    def no_url(self):
        from x402.schemas import AbortResult

        return AbortResult(reason="Fidem: the paid resource has no URL to check") if self.mode == "block" else None

    def allowed(self, answer: dict) -> bool:
        return (self.on_error == "allow") if answer.get("error") else is_verified(answer)

    def result(self, domain: str, answer: dict, allowed: bool):
        from x402.schemas import AbortResult

        if allowed or self.mode == "warn":
            return None
        why = f"lookup failed ({answer['error']})" if answer.get("error") else \
            f"identity not verified (decision: {answer.get('decision')})"
        return AbortResult(reason=f"Fidem: {domain} {why}. Details: https://fidemcheck.com/v/{domain}")


def _safe_lookup(domain: str, lookup: dict) -> dict:
    try:
        return fidem_lookup(domain, **lookup)
    except Exception as e:  # network down, DNS, timeout
        return {"error": "unreachable", "detail": str(e)}


def fidem_before_pay(*, mode: str = "block", allow: Iterable[str] = (), on_result: Callable[[dict], Any] | None = None,
                     on_error: str = "block", cache_seconds: float = 600, **lookup):
    """Hook for ``x402Client().on_before_payment_creation(...)`` (async client).

    mode: 'block' (default) aborts unless verified; 'warn' never aborts and only calls on_result.
    allow: domains you already trust (no lookup). on_result: called with {'domain', 'answer', 'allowed'}.
    on_error: 'block' (default) or 'allow' when Fidem cannot be reached or rate-limits you.
    lookup: api_key, max_wait_seconds, timeout.
    """
    g = _Guard(mode, allow, on_result, on_error, cache_seconds, lookup)

    async def hook(context):
        domain, mismatch = g.target(context)
        if mismatch:
            if on_result:
                r = on_result(mismatch)
                if asyncio.iscoroutine(r):
                    await r
            if mode == "block":
                return g.mismatch_abort(mismatch)
        if domain is None:
            return g.no_url()
        if domain in g.trusted:
            return None
        answer = g.cached(domain)
        if answer is None:
            answer = await asyncio.to_thread(_safe_lookup, domain, lookup)
            g.store(domain, answer)
        allowed = g.allowed(answer)
        if on_result:
            r = on_result({"domain": domain, "answer": answer, "allowed": allowed})
            if asyncio.iscoroutine(r):
                await r
        return g.result(domain, answer, allowed)

    hook.on_payment_required = g.remember
    return hook


def fidem_before_pay_sync(*, mode: str = "block", allow: Iterable[str] = (), on_result: Callable[[dict], Any] | None = None,
                          on_error: str = "block", cache_seconds: float = 600, **lookup):
    """Same as fidem_before_pay, for ``x402ClientSync().on_before_payment_creation(...)``."""
    g = _Guard(mode, allow, on_result, on_error, cache_seconds, lookup)

    def hook(context):
        domain, mismatch = g.target(context)
        if mismatch:
            if on_result:
                on_result(mismatch)
            if mode == "block":
                return g.mismatch_abort(mismatch)
        if domain is None:
            return g.no_url()
        if domain in g.trusted:
            return None
        answer = g.cached(domain)
        if answer is None:
            answer = _safe_lookup(domain, lookup)
            g.store(domain, answer)
        allowed = g.allowed(answer)
        if on_result:
            on_result({"domain": domain, "answer": answer, "allowed": allowed})
        return g.result(domain, answer, allowed)

    hook.on_payment_required = g.remember
    return hook
