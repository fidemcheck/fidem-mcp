# 0.2.1: API key, signed receipt and the two stricter claim rules (review of UCP verifier envelope PR #23).
import base64
import hashlib
import json

import pytest
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

import openai_agents_fidem as F
from openai_agents_fidem import _senal as S

KEY = Ed25519PrivateKey.generate()
X = base64.urlsafe_b64encode(KEY.public_key().public_bytes_raw()).rstrip(b'=').decode()
JWKS = {'keys': [{'kty': 'OKP', 'crv': 'Ed25519', 'kid': 'fidem-receipts-test', 'x': X}]}
b64 = lambda b: base64.urlsafe_b64encode(b).rstrip(b'=').decode()
ANSWER = {'domain': 'shop.example', 'decision': 'not_verified', 'identity_verified': False, 'lookup_status': 'complete',
          'domain_registered': {'years': 0.0}, 'first_archived_copy': {'years': 28.5}}


def receipt_for(answer, header=None):
    h = b64(S._jcs(header or {'alg': 'EdDSA', 'kid': 'fidem-receipts-test', 'typ': S.TYP_RECEIPT}).encode())
    claims = {'iss': S.ISSUER, 'sub': 'account:acc_1', 'profile': S.PROFILE_RECEIPT, 'iat': 1796000000, 'jti': 'rcpt-1',
              'domain': answer['domain'], 'decision': answer['decision'], 'identity_verified': answer['identity_verified'],
              'checked_at': '2026-11-29T10:00:00Z', 'response_sha256': hashlib.sha256(S._jcs(answer).encode()).hexdigest()}
    p = b64(S._jcs(claims).encode())
    return {**answer, 'receipt': {'jws': f'{h}.{p}.{b64(KEY.sign(f"{h}.{p}".encode()))}'}}


def test_numbers_follow_rfc_8785():
    assert S._jcs({'a': 0.0, 'b': 28.5, 'c': 1e-7, 'd': 1e21, 'e': -2.0}) == '{"a":0,"b":28.5,"c":1e-7,"d":1e+21,"e":-2}'


def test_receipt_verifies_and_covers_the_whole_answer():
    signed = receipt_for(ANSWER)
    assert F.verify_receipt(signed, jwks=JWKS)['sub'] == 'account:acc_1'
    changed = {**signed, 'decision': 'verified'}
    with pytest.raises(F.MerchantIdentityError) as e:
        F.verify_receipt(changed, jwks=JWKS)
    assert e.value.code == 'response_mismatch'


def test_receipt_missing_or_with_a_non_canonical_header():
    with pytest.raises(F.MerchantIdentityError) as e:
        F.verify_receipt(dict(ANSWER), jwks=JWKS)
    assert e.value.code == 'no_receipt'
    signed = receipt_for(ANSWER)
    h, p, s = signed['receipt']['jws'].split('.')
    raw = json.dumps({'typ': S.TYP_RECEIPT, 'kid': 'fidem-receipts-test', 'alg': 'EdDSA'}).encode()
    h2 = b64(raw)
    bad = {**signed, 'receipt': {'jws': f'{h2}.{p}.{b64(KEY.sign(f"{h2}.{p}".encode()))}'}}
    with pytest.raises(F.MerchantIdentityError) as e:
        F.verify_receipt(bad, jwks=JWKS)
    assert e.value.code == 'malformed'


def test_api_key_goes_in_the_header(monkeypatch):
    seen = []

    class R:
        status = 200

        def read(self):
            return json.dumps(ANSWER).encode()

        def __enter__(self):
            return self

        def __exit__(self, *a):
            return False

    def urlopen(req, timeout):
        seen.append(dict(req.header_items()))
        return R()
    monkeypatch.setattr(F.urllib.request, 'urlopen', urlopen)
    monkeypatch.delenv('FIDEM_API_KEY', raising=False)
    F.fidem_check('shop.example')
    assert 'Authorization' not in seen[-1]
    F.fidem_check('shop.example', api_key='fk_test')
    assert seen[-1]['Authorization'] == 'Bearer fk_test'
    monkeypatch.setenv('FIDEM_API_KEY', 'fk_env')
    F.fidem_check('shop.example')
    assert seen[-1]['Authorization'] == 'Bearer fk_env'


def test_bad_key_and_monthly_quota_are_reported():
    assert F.fidem_check('x.example', pide=lambda u, t: (401, {'error': 'invalid_api_key'}))['error'] == 'invalid_api_key'
    quota = F.fidem_check('x.example', pide=lambda u, t: (429, {'error': 'monthly_quota_exceeded', 'used': 500, 'allowance': 500}))
    assert quota['error'] == 'monthly_quota_exceeded' and quota['allowance'] == 500


def test_claim_rules_from_the_envelope_review():
    base = {'iss': S.ISSUER, 'sub': 'domain:shop.example', 'domain': 'shop.example', 'iat': 1, 'nbf': 1, 'exp': 100, 'jti': 'j',
            'profile': S.PROFILE, 'decision': 'not_verified', 'identity_verified': False, 'assurance': 'none',
            'representation_proven': False, 'entity': None, 'evidence': {}, 'checked_at': '2026-11-29T10:00:00Z'}
    S._check_claims(dict(base))
    with pytest.raises(F.MerchantIdentityError):
        S._check_claims({**base, 'entity': {'kind': 'company', 'name': 'Shop, S.L.'}})
