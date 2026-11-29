"""Signed merchant-identity claim: offline cases with a throwaway key, and one live check against Fidem's fictitious shop."""
import base64
import json
import time
import urllib.error

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from langchain_fidem import _senal as S
from langchain_fidem import verify_merchant_identity

NOW = 1796000000
KEY = Ed25519PrivateKey.generate()
B64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
JWKS = {'keys': [{'kty': 'OKP', 'crv': 'Ed25519', 'use': 'sig', 'kid': 'test-not-production', 'x': B64(KEY.public_key().public_bytes_raw())}]}


def claims(**over):
    c = {'iss': S.ISSUER, 'sub': 'domain:shop.example', 'domain': 'shop.example', 'iat': NOW - 600, 'nbf': NOW - 600, 'exp': NOW + 80000,
         'jti': 'test-0001-claim', 'profile': S.PROFILE, 'decision': 'verified', 'identity_verified': True,
         'assurance': 'representation_proven', 'representation_proven': True,
         'entity': {'kind': 'company', 'name': 'Shop Example, S.L.', 'country': 'ES', 'identifier': {'scheme': 'ES-CIF', 'value': 'B00000000'},
                    'register': 'VIES'},
         'evidence': {'domain_control': {'method': 'dns-txt', 'checked_at': '2026-11-29T10:00:00Z'},
                      'register_match': {'method': 'register-lookup', 'source': 'VIES', 'checked_at': '2026-11-29T10:00:00Z', 'result': 'match'},
                      'representation': {'method': 'representative-certificate', 'checked_at': '2026-11-29T10:00:00Z'}},
         'checked_at': '2026-11-29T10:00:00Z'}
    c.update(over)
    return c


def sign(c, payload=None, key=KEY):
    h = B64(S._jcs({'alg': 'EdDSA', 'kid': 'test-not-production', 'typ': S.TYP}).encode())
    p = B64(payload if payload is not None else S._jcs(c).encode())
    return f'{h}.{p}.{B64(key.sign(f"{h}.{p}".encode()))}'


def answer(jws, domain='shop.example', **kw):
    def pide(url, timeout):
        assert url.startswith(S.SIGNAL_URL)
        return (404, {'jws': None}) if jws is None else (200, {'jws': jws})
    return verify_merchant_identity(domain, jwks=JWKS, pide=pide, now=NOW, **kw)


def test_verified_with_representation():
    r = answer(sign(claims()))
    assert r['route'] == 'identity_ok' and r['decision'] == 'verified' and r['entity']['name'] == 'Shop Example, S.L.'


def test_representation_pending_escalates_only_if_required():
    c = claims(assurance='register_matched', representation_proven=False)
    assert answer(sign(c))['route'] == 'identity_ok'
    assert answer(sign(c), require_representation=True)['route'] == 'escalate'


def test_fictitious_demo_blocks():
    c = claims(decision='fictitious_demo', identity_verified=False, assurance='none', representation_proven=False, entity=None)
    assert answer(sign(c))['route'] == 'block'


def test_no_claim_is_not_fraud():
    r = answer(None)
    assert r['route'] == 'escalate' and 'not a sign of fraud' in r['reason']


@pytest.mark.parametrize('jws, code', [
    (lambda: sign(claims(), key=Ed25519PrivateKey.generate()), 'invalid_signature'),
    (lambda: sign(claims(exp=NOW - 3600, iat=NOW - 7200, nbf=NOW - 7200)), 'expired'),
    (lambda: sign(claims(), payload=json.dumps(claims(), indent=1).encode()), 'non_canonical_payload'),
    (lambda: sign({k: v for k, v in claims().items() if k != 'entity'}), 'invalid_claims'),
])
def test_rejected_claims(jws, code):
    assert answer(jws()) == {'route': 'escalate', 'rejected': code}


def test_genuine_claim_copied_to_another_domain():
    assert answer(sign(claims()), domain='shop-outlet.example') == {'route': 'escalate', 'rejected': 'wrong_domain'}


def test_live_fictitious_shop():
    try:
        r = verify_merchant_identity('tienda-demo.fidemcheck.com', timeout=15)
    except (urllib.error.URLError, OSError):
        pytest.skip('no network')
    if r.get('reason') == 'could not fetch Fidem keys':
        pytest.skip('Fidem unreachable')
    assert r['route'] == 'block' and r['decision'] == 'fictitious_demo'
