"""Verify Fidem's signed merchant-identity claim (UCP signal com.fidemcheck.merchant_identity) before an agent pays.

The claim is a compact JWS, EdDSA (Ed25519) over RFC 8785 canonical JSON, issued by https://fidemcheck.com and valid for at
most 24 hours. It says which company operates a shop domain and how that was established. It does NOT say who may receive
the money: check the payee, the amount and your limits yourself. Spec and reference verifier:
https://github.com/fidemcheck/mvf-spec/tree/main/ucp
"""
from __future__ import annotations

import base64
import json
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Any, Callable, Optional

ISSUER = 'https://fidemcheck.com'
SIGNAL = 'com.fidemcheck.merchant_identity'
PROFILE = SIGNAL + '/1'
TYP = 'application/fidem-merchant-identity+jwt'
JWKS_URL = ISSUER + '/.well-known/jwks.json'
SIGNAL_URL = ISSUER + '/api/v1/merchant-identity-signal'
MAX_LIFETIME = 86400
SKEW = 60
DECISIONS = ('verified', 'domain_proven', 'in_review', 'not_verified', 'expired', 'revoked', 'invalid_file', 'fictitious_demo')
ASSURANCE = ('representation_proven', 'register_matched', 'domain_controlled', 'none')
REQUIRED = ('iss', 'sub', 'iat', 'nbf', 'exp', 'jti', 'profile', 'domain', 'decision', 'identity_verified', 'assurance',
            'representation_proven', 'entity', 'evidence', 'checked_at')


class MerchantIdentityError(Exception):
    """A claim that must not be relied on. `code`: malformed, unknown_kid, invalid_signature, non_canonical_payload,
    invalid_claims, not_yet_valid, expired or wrong_domain."""

    def __init__(self, code: str, detail: str = ''):
        super().__init__(f'{code}: {detail}' if detail else code)
        self.code = code


def _b64(s: str) -> bytes:
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def _numero(x: float) -> str:
    """RFC 8785 number (the ECMAScript rule), as on Fidem's server. /api/v1/shop answers carry a few decimals, which a receipt
    covers. NaN and infinity do not exist in JSON."""
    if x != x or x in (float('inf'), float('-inf')):
        raise MerchantIdentityError('invalid_claims', 'NaN or infinity')
    if x == 0:
        return '0'
    from decimal import Decimal
    t = Decimal(repr(x)).as_tuple()
    cifras = ''.join(map(str, t.digits)).rstrip('0') or '0'
    k = len(cifras)
    n = t.exponent + len(t.digits) - len(cifras) + k
    if k <= n <= 21:
        r = cifras + '0' * (n - k)
    elif 0 < n <= 21:
        r = cifras[:n] + '.' + cifras[n:]
    elif -6 < n <= 0:
        r = '0.' + '0' * (-n) + cifras
    else:
        e = n - 1
        r = cifras[0] + ('.' + cifras[1:] if k > 1 else '') + 'e' + ('+' if e > 0 else '-') + str(abs(e))
    return ('-' if t.sign else '') + r


def _jcs(v: Any) -> str:
    """RFC 8785 for the values these claims use: strings, integers, booleans, null, arrays and objects."""
    if v is None:
        return 'null'
    if isinstance(v, bool):
        return 'true' if v else 'false'
    if isinstance(v, int):
        return str(v)
    if isinstance(v, float):
        return _numero(v)
    if isinstance(v, str):
        return json.dumps(v, ensure_ascii=False)
    if isinstance(v, (list, tuple)):
        return '[' + ','.join(_jcs(x) for x in v) + ']'
    if isinstance(v, dict):
        return '{' + ','.join(json.dumps(k, ensure_ascii=False) + ':' + _jcs(v[k])
                              for k in sorted(v, key=lambda k: k.encode('utf-16-be'))) + '}'
    raise MerchantIdentityError('invalid_claims', f'unsupported value {type(v).__name__}')


def _check_claims(c: Any) -> dict:
    def bad(what: str) -> None:
        raise MerchantIdentityError('invalid_claims', what)
    if not isinstance(c, dict):
        bad('payload is not an object')
    for k in REQUIRED:
        if k not in c:
            bad(f'missing {k}')
    if c['iss'] != ISSUER or c['profile'] != PROFILE:
        bad('iss or profile')
    if c['sub'] != f'domain:{c["domain"]}':
        bad('sub must be domain:<domain>')
    if not all(isinstance(c[k], int) and not isinstance(c[k], bool) for k in ('iat', 'nbf', 'exp')):
        bad('iat/nbf/exp must be integers')
    if c['nbf'] > c['iat'] or c['exp'] <= c['iat'] or c['exp'] - c['iat'] > MAX_LIFETIME:
        bad('validity window')
    if c['decision'] not in DECISIONS or c['assurance'] not in ASSURANCE:
        bad('decision or assurance')
    if c['identity_verified'] is not (c['decision'] == 'verified'):
        bad('identity_verified must be true exactly when decision is verified')
    if c['representation_proven'] is not (c['assurance'] == 'representation_proven'):
        bad('representation_proven must match assurance')
    if c['decision'] == 'verified' and c['assurance'] not in ('representation_proven', 'register_matched'):
        bad('verified needs register_matched or better')
    if c['entity'] is None and c['assurance'] != 'none':
        bad('entity can only be null when assurance is none')
    if c['entity'] is not None and c['assurance'] == 'none':
        bad('assurance none requires entity null')
    return c


def verify_claim(jws: str, jwks: dict, now: Optional[float] = None) -> dict:
    """Authenticity: pinned key, exact header, Ed25519 signature, canonical bytes, claims and validity window.
    Returns the claims or raises MerchantIdentityError. Does not check the domain: see verify_merchant_identity."""
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    parts = str(jws).split('.')
    if len(parts) != 3:
        raise MerchantIdentityError('malformed', 'not a compact JWS')
    h64, p64, s64 = parts
    try:
        header = json.loads(_b64(h64))
    except Exception:
        raise MerchantIdentityError('malformed', 'header')
    if not isinstance(header, dict) or set(header) != {'alg', 'kid', 'typ'} or header['alg'] != 'EdDSA' or header['typ'] != TYP:
        raise MerchantIdentityError('malformed', 'header must be exactly {alg: EdDSA, kid, typ}')
    if _jcs(header).encode('utf-8') != _b64(h64):
        raise MerchantIdentityError('malformed', 'protected header is not RFC 8785 bytes')
    key = next((k for k in (jwks or {}).get('keys', []) if k.get('kid') == header['kid']), None)
    if not key or key.get('kty') != 'OKP' or key.get('crv') != 'Ed25519':
        raise MerchantIdentityError('unknown_kid', str(header['kid']))
    try:
        Ed25519PublicKey.from_public_bytes(_b64(key['x'])).verify(_b64(s64), f'{h64}.{p64}'.encode('ascii'))
    except (InvalidSignature, ValueError):
        raise MerchantIdentityError('invalid_signature')
    payload = _b64(p64)
    try:
        claims = json.loads(payload)
    except Exception:
        raise MerchantIdentityError('invalid_claims', 'payload is not JSON')
    if _jcs(claims).encode('utf-8') != payload:
        raise MerchantIdentityError('non_canonical_payload')
    _check_claims(claims)
    t = time.time() if now is None else now
    if t + SKEW < claims['nbf']:
        raise MerchantIdentityError('not_yet_valid')
    if t - SKEW >= claims['exp']:
        raise MerchantIdentityError('expired')
    return claims


def route(claims: dict, require_representation: bool = False) -> str:
    """identity_ok, escalate or block, the same rule as the reference verifier. not_verified is not fraud: ask, do not block."""
    if claims['decision'] == 'fictitious_demo':
        return 'block'
    if claims['decision'] != 'verified':
        return 'escalate'
    if require_representation and not claims['representation_proven']:
        return 'escalate'
    return 'identity_ok'


def _get(url: str, timeout: float, agent: str) -> tuple:
    req = urllib.request.Request(url, headers={'Accept': 'application/json', 'User-Agent': agent})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.status, json.loads(r.read().decode('utf-8'))
    except urllib.error.HTTPError as e:
        try:
            return e.code, json.loads(e.read().decode('utf-8'))
        except Exception:
            return e.code, {}


def verify_merchant_identity(domain: str, require_representation: bool = False, jwks: Optional[dict] = None, timeout: float = 20,
                             pide: Optional[Callable[[str, float], tuple]] = None, now: Optional[float] = None,
                             agent: str = 'openai-agents-fidem') -> dict:
    """Fetch and verify Fidem's signed claim for `domain`, then route the payment decision.

    Returns {"route": "identity_ok" | "escalate" | "block", "decision", "assurance", "representation_proven", "entity",
    "expires_at", "claims"}. With no claim on record, or a claim that fails any check, the route is "escalate" and
    "reason" or "rejected" says why. Pass `jwks` to pin Fidem's key set instead of fetching it on every call.
    The claim says who operates the domain, not who may receive the money."""
    pide = pide or (lambda url, t: _get(url, t, agent))
    d = str(domain).strip().lower().rstrip('.')
    if '://' in d:
        d = urllib.parse.urlsplit(d).hostname or ''
    if jwks is None:
        codigo, jwks = pide(JWKS_URL, timeout)
        if codigo != 200:
            return {'route': 'escalate', 'reason': 'could not fetch Fidem keys'}
    codigo, body = pide(f'{SIGNAL_URL}?domain={urllib.parse.quote(d)}', timeout)
    if codigo == 404 or not body.get('jws'):
        return {'route': 'escalate', 'reason': 'no claim on record (not a sign of fraud): ask the person'}
    try:
        claims = verify_claim(body['jws'], jwks, now)
        if claims['domain'] != d:
            raise MerchantIdentityError('wrong_domain', f'{claims["domain"]} != {d}')
    except MerchantIdentityError as e:
        return {'route': 'escalate', 'rejected': e.code}
    return {'route': route(claims, require_representation), 'decision': claims['decision'], 'assurance': claims['assurance'],
            'representation_proven': claims['representation_proven'], 'entity': claims['entity'],
            'expires_at': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime(claims['exp'])), 'claims': claims}


RECEIPTS_JWKS_URL = ISSUER + '/.well-known/fidem-receipts-jwks.json'
TYP_RECEIPT = 'application/fidem-check-receipt+jwt'
PROFILE_RECEIPT = 'com.fidemcheck.check_receipt/1'


def verify_receipt(answer: dict, jwks: Optional[dict] = None, timeout: float = 20,
                   pide: Optional[Callable[[str, float], tuple]] = None) -> dict:
    """Check the signed receipt Fidem adds to a /api/v1/shop answer made with an API key.

    The receipt proves what Fidem answered, to which account and when: its response_sha256 is the SHA-256 of the RFC 8785
    form of the whole answer without the receipt. Returns the receipt claims or raises MerchantIdentityError (no_receipt,
    malformed, unknown_kid, invalid_signature, non_canonical_payload, response_mismatch). The receipt key is not the key
    that signs shop verifications: it is published at RECEIPTS_JWKS_URL."""
    import hashlib
    from cryptography.exceptions import InvalidSignature
    from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
    token = ((answer or {}).get('receipt') or {}).get('jws')
    if not token:
        raise MerchantIdentityError('no_receipt', 'the answer carries no receipt (was an API key sent?)')
    if jwks is None:
        codigo, jwks = (pide or (lambda url, t: _get(url, t, 'fidem-receipt-check')))(RECEIPTS_JWKS_URL, timeout)
        if codigo != 200:
            raise MerchantIdentityError('unknown_kid', 'could not fetch the receipt keys')
    parts = str(token).split('.')
    if len(parts) != 3:
        raise MerchantIdentityError('malformed', 'not a compact JWS')
    h64, p64, s64 = parts
    try:
        hb = _b64(h64)
        header = json.loads(hb)
    except Exception:
        raise MerchantIdentityError('malformed', 'header')
    if not isinstance(header, dict) or set(header) != {'alg', 'kid', 'typ'} or header['alg'] != 'EdDSA' \
            or header['typ'] != TYP_RECEIPT or _jcs(header).encode('utf-8') != hb:
        raise MerchantIdentityError('malformed', 'header')
    key = next((k for k in (jwks or {}).get('keys', []) if k.get('kid') == header['kid']), None)
    if not key or key.get('kty') != 'OKP' or key.get('crv') != 'Ed25519':
        raise MerchantIdentityError('unknown_kid', str(header['kid']))
    try:
        Ed25519PublicKey.from_public_bytes(_b64(key['x'])).verify(_b64(s64), f'{h64}.{p64}'.encode('ascii'))
    except (InvalidSignature, ValueError):
        raise MerchantIdentityError('invalid_signature')
    payload = _b64(p64)
    claims = json.loads(payload)
    if _jcs(claims).encode('utf-8') != payload:
        raise MerchantIdentityError('non_canonical_payload')
    sin = {k: v for k, v in answer.items() if k != 'receipt'}
    if claims.get('profile') != PROFILE_RECEIPT or claims.get('response_sha256') != hashlib.sha256(_jcs(sin).encode('utf-8')).hexdigest():
        raise MerchantIdentityError('response_mismatch', 'the receipt does not cover this answer')
    return claims
