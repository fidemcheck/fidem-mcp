import asyncio
import io
import json
import urllib.error
from types import SimpleNamespace as NS

import fidem_x402 as F


def ctx(url):
    return NS(payment_required=NS(resource=NS(url=url)), selected_requirements=NS())


def opener_for(bodies, calls):
    def opener(req, timeout=None):
        calls.append(req.full_url)
        d = req.full_url.split("domain=")[1]
        b = bodies[d]
        if "status" in b:
            raise urllib.error.HTTPError(req.full_url, b["status"], "x", {}, io.BytesIO(b"{}"))
        return io.BytesIO(json.dumps(b).encode())
    return opener


def run(hook, c):
    r = hook(c)
    return asyncio.run(r) if asyncio.iscoroutine(r) else r


def test_resource_domain():
    assert F.resource_domain(ctx("https://www.Shop.example/a?b=1")) == "shop.example"
    assert F.resource_domain(NS(payment_required=NS(resource=None), selected_requirements=NS(resource="https://v1.example/x"))) == "v1.example"
    assert F.resource_domain(NS(payment_required=NS(resource=None), selected_requirements=NS())) is None


def test_verified_passes_both_clients():
    calls = []
    o = opener_for({"shop.example": {"decision": "verified", "identity_verified": True}}, calls)
    assert run(F.fidem_before_pay(opener=o), ctx("https://shop.example/p")) is None
    assert run(F.fidem_before_pay_sync(opener=o), ctx("https://shop.example/p")) is None


def test_not_verified_and_domain_proven_abort():
    calls = []
    o = opener_for({"a.example": {"decision": "not_verified"}, "b.example": {"decision": "domain_proven", "identity_verified": False}}, calls)
    r = run(F.fidem_before_pay(opener=o), ctx("https://a.example/"))
    assert "not verified" in r.reason and "fidemcheck.com/v/a.example" in r.reason
    assert run(F.fidem_before_pay_sync(opener=o), ctx("https://b.example/")).reason.startswith("Fidem: b.example")


def test_warn_allow_list_and_cache():
    calls, seen = [], []
    o = opener_for({"a.example": {"decision": "not_verified"}}, calls)
    hook = F.fidem_before_pay(opener=o, mode="warn", allow=["www.partner.example"], on_result=seen.append)
    assert run(hook, ctx("https://a.example/1")) is None
    assert run(hook, ctx("https://a.example/2")) is None
    assert run(hook, ctx("https://partner.example/")) is None
    assert len(calls) == 1 and seen[0]["allowed"] is False


def test_errors_block_by_default():
    calls = []
    o = opener_for({"a.example": {"status": 429}}, calls)
    assert "rate_limited" in run(F.fidem_before_pay(opener=o), ctx("https://a.example/")).reason
    assert run(F.fidem_before_pay(opener=o, on_error="allow"), ctx("https://a.example/")) is None


# 0.1.1: the host that answered the 402 (on_payment_required on the HTTP client) is what gets checked
def pr_ctx(url):
    pr = NS(resource=NS(url=url))
    return pr, NS(payment_required=pr, selected_requirements=NS())


def test_checks_the_host_that_answered():
    for make in (F.fidem_before_pay, F.fidem_before_pay_sync):
        calls = []
        hook = make(opener=opener_for({"api.seller.example": {"decision": "not_verified"}}, calls))
        pr, c = pr_ctx("https://api.seller.example/data")
        hook.on_payment_required(NS(payment_required=pr, request_url="https://api.seller.example/data?q=1"))
        assert "api.seller.example" in run(hook, c).reason
        assert [u.split("domain=")[1] for u in calls] == ["api.seller.example"]


def test_unrelated_resource_url_is_refused_before_any_lookup():
    for make in (F.fidem_before_pay, F.fidem_before_pay_sync):
        calls, seen = [], []
        hook = make(opener=opener_for({}, calls), on_result=seen.append)
        pr, c = pr_ctx("https://verified.example/paid")
        hook.on_payment_required(NS(payment_required=pr, request_url="https://other.example/paid"))
        r = run(hook, c)
        assert "came from other.example but its resource.url names verified.example" in r.reason
        assert calls == []
        assert seen[0]["mismatch"] == {"responder": "other.example", "claimed": "verified.example"}


def test_subdomain_is_not_a_mismatch_and_warn_goes_on():
    calls = []
    o = opener_for({"pay.shop.example": {"decision": "verified", "identity_verified": True},
                    "other.example": {"decision": "verified", "identity_verified": True}}, calls)
    hook = F.fidem_before_pay(opener=o)
    pr, c = pr_ctx("https://www.shop.example/item")
    hook.on_payment_required(NS(payment_required=pr, request_url="https://pay.shop.example/item"))
    assert run(hook, c) is None
    seen = []
    warn = F.fidem_before_pay_sync(opener=o, mode="warn", on_result=seen.append)
    pr, c = pr_ctx("https://verified.example/paid")
    warn.on_payment_required(NS(payment_required=pr, request_url="https://other.example/paid"))
    assert run(warn, c) is None
    assert seen[0]["mismatch"]["responder"] == "other.example" and seen[1]["domain"] == "other.example"


def test_without_the_http_hook_falls_back_to_resource_url():
    calls = []
    hook = F.fidem_before_pay(opener=opener_for({"shop.example": {"decision": "verified", "identity_verified": True}}, calls))
    assert run(hook, ctx("https://shop.example/p")) is None
    assert hook.on_payment_required(NS(payment_required=NS(), request_url="")) is None
