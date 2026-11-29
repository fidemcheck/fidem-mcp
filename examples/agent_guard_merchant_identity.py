"""Who runs the shop, then how much may be paid: Fidem's signed merchant-identity claim in front of AlgoVoi Agent Guard.

Two independent checks before an agent pays, each verifiable offline:

  1. Fidem: which company operates the payee's domain (signed claim, UCP signal com.fidemcheck.merchant_identity).
     It says who runs the shop, not who may receive the money.
  2. AlgoVoi Agent Guard: whether this charge fits a human-signed spend mandate (payee, cap, scope, countersign).
     It says how much may be paid and to whom, not who runs the shop.

The agent only asks the guard when the merchant's identity is verified. A domain with no claim is not fraud: the agent asks
the person. Fidem's fictitious demo shop is blocked outright.

    pip install algovoi-agent-guard langchain-fidem
    python examples/agent_guard_merchant_identity.py            # offline: throwaway keys, no network
    python examples/agent_guard_merchant_identity.py --live     # also asks Fidem production about two real domains

Neither project depends on the other; this file is only the glue. Agent Guard: https://github.com/chopmob-cloud/algovoi-agent-guard
Fidem claim profile: https://github.com/fidemcheck/mvf-spec/tree/main/ucp
"""
from __future__ import annotations

import base64
import sys
import tempfile
from datetime import datetime, timezone

from algovoi_agent_guard import Guard, Ledger, guardrail_ref, intent, keys, mandate, policy_bound_ref
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from langchain_fidem import verify_merchant_identity
from langchain_fidem import _senal as fidem

NOW = datetime(2026, 11, 29, 12, 0, 0, tzinfo=timezone.utc)
EXPIRES = "2026-11-29T13:00:00Z"
AGENT_REF = "sha256:" + "b3" * 32


def pay_if_identity_ok(domain, amount, guard, env, human_priv, identity):
    """identity: the result of verify_merchant_identity(domain). Only identity_ok reaches the spend guard."""
    if identity["route"] == "block":
        return {"verdict": "BLOCK", "why": f"{domain}: {identity.get('decision')} (Fidem)"}
    if identity["route"] != "identity_ok":
        return {"verdict": "ASK_THE_PERSON", "why": identity.get("reason") or identity.get("rejected") or identity.get("decision")}
    i = intent.make_intent(charge_id=f"charge-{domain}", mandate_ref=env["mandate_ref"], payee=domain, amount=amount,
                           at=NOW, scope="purchase")
    allow_ref = guardrail_ref(agent_ref=AGENT_REF, mandate_ref_=env["mandate_ref"], policy_bound_ref=policy_bound_ref(env),
                              verdict="ALLOW")
    r = guard.decide(i, intent.approve(allow_ref, i, human_priv, EXPIRES))   # human countersign, as in Agent Guard's quickstart
    return {"verdict": r["verdict"], "why": r.get("reasons"), "company": (identity.get("entity") or {}).get("name")}


def signed_claim(key, domain, decision="verified"):
    """A Fidem-shaped claim signed with a throwaway key, for the offline run only. Production claims come from Fidem."""
    now = int(NOW.timestamp())
    verified = decision == "verified"
    c = {"iss": fidem.ISSUER, "sub": f"domain:{domain}", "domain": domain, "iat": now - 60, "nbf": now - 60, "exp": now + 3600,
         "jti": "offline-0001", "profile": fidem.PROFILE, "decision": decision, "identity_verified": verified,
         "assurance": "representation_proven" if verified else "none", "representation_proven": verified,
         "entity": {"kind": "company", "name": "Tienda Ejemplo, S.L.", "country": "ES",
                    "identifier": {"scheme": "EU-VAT", "value": "ESB00000000"}, "register": "VIES"} if verified else None,
         "evidence": {"domain_control": None, "register_match": None, "representation": None},
         "checked_at": "2026-11-29T11:50:00Z"}
    b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b"=").decode()
    h = b64(fidem._jcs({"alg": "EdDSA", "kid": "offline-demo", "typ": fidem.TYP}).encode())
    p = b64(fidem._jcs(c).encode())
    return f"{h}.{p}.{b64(key.sign(f'{h}.{p}'.encode()))}"


def main(live: bool) -> int:
    human_priv, _ = keys.generate_keypair()
    env = mandate.issue_mandate(payer="0x00000000000000000000000000000000DEADBEEF", cap="1000", period="monthly",
                                payee="tienda.example", scope=["purchase"], max_per_charge="250", human_priv=human_priv, now=NOW)
    fidem_key = Ed25519PrivateKey.generate()
    jwks = {"keys": [{"kty": "OKP", "crv": "Ed25519", "kid": "offline-demo",
                      "x": base64.urlsafe_b64encode(fidem_key.public_key().public_bytes_raw()).rstrip(b"=").decode()}]}
    claims = {"tienda.example": signed_claim(fidem_key, "tienda.example"),
              "tienda-copia.example": signed_claim(fidem_key, "tienda.example")}   # a genuine claim copied to a look-alike

    def offline(url, timeout):
        domain = url.split("domain=")[-1]
        return (200, {"jws": claims[domain]}) if domain in claims else (404, {"jws": None})

    with tempfile.TemporaryDirectory() as tmp:
        g = Guard(env, Ledger(f"{tmp}/ledger.jsonl"), AGENT_REF, now_fn=lambda: NOW)
        print("Offline, throwaway keys:")
        for domain in ("tienda.example", "tienda-copia.example", "unknown-shop.example"):
            ident = verify_merchant_identity(domain, jwks=jwks, pide=offline, now=NOW.timestamp())
            print(f"  {domain:24} identity {ident['route']:12} -> {pay_if_identity_ok(domain, 100, g, env, human_priv, ident)}")
        if live:
            print("Fidem production:")
            for domain in ("tienda-demo.fidemcheck.com", "shop-without-claim.example"):
                ident = verify_merchant_identity(domain, agent="fidem-example/1 (agent-guard)")
                print(f"  {domain:28} identity {ident['route']:12} -> {pay_if_identity_ok(domain, 100, g, env, human_priv, ident)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main("--live" in sys.argv))
