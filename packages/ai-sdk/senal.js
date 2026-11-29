// Verify Fidem's signed merchant-identity claim (UCP signal com.fidemcheck.merchant_identity) before an agent pays.
// Compact JWS, EdDSA (Ed25519) over RFC 8785 canonical JSON, valid for at most 24 hours. It says which company operates a
// shop domain and how that was established. It does NOT say who may receive the money: check the payee yourself.
// Spec and reference verifier: https://github.com/fidemcheck/mvf-spec/tree/main/ucp
import { createPublicKey, verify as edVerify } from 'node:crypto';

export const ISSUER = 'https://fidemcheck.com';
export const SIGNAL = 'com.fidemcheck.merchant_identity';
export const PROFILE = `${SIGNAL}/1`;
export const TYP = 'application/fidem-merchant-identity+jwt';
const JWKS_URL = `${ISSUER}/.well-known/jwks.json`;
const SIGNAL_URL = `${ISSUER}/api/v1/merchant-identity-signal`;
const MAX_LIFETIME = 86400;
const SKEW = 60;
const DECISIONS = ['verified', 'domain_proven', 'in_review', 'not_verified', 'expired', 'revoked', 'invalid_file', 'fictitious_demo'];
const ASSURANCE = ['representation_proven', 'register_matched', 'domain_controlled', 'none'];
const REQUIRED = ['iss', 'sub', 'iat', 'nbf', 'exp', 'jti', 'profile', 'domain', 'decision', 'identity_verified', 'assurance',
  'representation_proven', 'entity', 'evidence', 'checked_at'];

export class MerchantIdentityError extends Error {
  constructor(code, detail = '') {
    super(detail ? `${code}: ${detail}` : code);
    this.code = code;
  }
}
const fail = (code, detail) => { throw new MerchantIdentityError(code, detail); };

/** RFC 8785 for the values these claims use: strings, integers, booleans, null, arrays and objects. */
export function jcs(v, { floats = false } = {}) {
  const r = (x) => jcs(x, { floats });
  if (v === null) return 'null';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'number') {
    // claims use integers only; a receipt covers a whole /api/v1/shop answer, which has a few decimals (ECMAScript form)
    if (floats ? !Number.isFinite(v) : !Number.isSafeInteger(v)) fail('invalid_claims', floats ? 'NaN or infinity' : 'only integers are allowed');
    return String(v);
  }
  if (typeof v === 'string') return JSON.stringify(v);
  if (Array.isArray(v)) return `[${v.map(r).join(',')}]`;
  if (typeof v === 'object') {
    // UTF-16 code unit order, which is what JavaScript's default sort compares
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${r(v[k])}`).join(',')}}`;
  }
  return fail('invalid_claims', `unsupported value ${typeof v}`);
}

function checkClaims(c) {
  const bad = (what) => fail('invalid_claims', what);
  if (!c || typeof c !== 'object' || Array.isArray(c)) bad('payload is not an object');
  for (const k of REQUIRED) if (!(k in c)) bad(`missing ${k}`);
  if (c.iss !== ISSUER || c.profile !== PROFILE) bad('iss or profile');
  if (c.sub !== `domain:${c.domain}`) bad('sub must be domain:<domain>');
  if (![c.iat, c.nbf, c.exp].every(Number.isSafeInteger)) bad('iat/nbf/exp must be integers');
  if (c.nbf > c.iat || c.exp <= c.iat || c.exp - c.iat > MAX_LIFETIME) bad('validity window');
  if (!DECISIONS.includes(c.decision) || !ASSURANCE.includes(c.assurance)) bad('decision or assurance');
  if (c.identity_verified !== (c.decision === 'verified')) bad('identity_verified must be true exactly when decision is verified');
  if (c.representation_proven !== (c.assurance === 'representation_proven')) bad('representation_proven must match assurance');
  if (c.decision === 'verified' && !['representation_proven', 'register_matched'].includes(c.assurance)) bad('verified needs register_matched or better');
  if (c.entity === null && c.assurance !== 'none') bad('entity can only be null when assurance is none');
  if (c.entity !== null && c.assurance === 'none') bad('assurance none requires entity null');
  return c;
}

/**
 * Authenticity: pinned key, exact header, Ed25519 signature, canonical bytes, claims and validity window.
 * Returns the claims or throws MerchantIdentityError. Does not check the domain: see verifyMerchantIdentity.
 */
export function verifyClaim(jws, jwks, now = Math.floor(Date.now() / 1000)) {
  const parts = String(jws).split('.');
  if (parts.length !== 3) fail('malformed', 'not a compact JWS');
  const [h64, p64, s64] = parts;
  let header, hb;
  try { hb = Buffer.from(h64, 'base64url').toString('utf8'); header = JSON.parse(hb); } catch { fail('malformed', 'header'); }
  const keys = Object.keys(header || {}).sort().join(',');
  if (keys !== 'alg,kid,typ' || header.alg !== 'EdDSA' || header.typ !== TYP) fail('malformed', 'header must be exactly {alg: EdDSA, kid, typ}');
  if (jcs(header) !== hb) fail('malformed', 'protected header is not RFC 8785 bytes');
  const jwk = (jwks?.keys ?? []).find((k) => k.kid === header.kid);
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') fail('unknown_kid', String(header.kid));
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, format: 'jwk' });
  if (!edVerify(null, Buffer.from(`${h64}.${p64}`, 'ascii'), key, Buffer.from(s64, 'base64url'))) fail('invalid_signature');
  const payload = Buffer.from(p64, 'base64url');
  let claims;
  try { claims = JSON.parse(payload.toString('utf8')); } catch { fail('invalid_claims', 'payload is not JSON'); }
  if (!Buffer.from(jcs(claims), 'utf8').equals(payload)) fail('non_canonical_payload');
  checkClaims(claims);
  if (now + SKEW < claims.nbf) fail('not_yet_valid');
  if (now - SKEW >= claims.exp) fail('expired');
  return claims;
}

/** identity_ok, escalate or block, the same rule as the reference verifier. not_verified is not fraud: ask, do not block. */
export function route(claims, { requireRepresentation = false } = {}) {
  if (claims.decision === 'fictitious_demo') return 'block';
  if (claims.decision !== 'verified') return 'escalate';
  if (requireRepresentation && !claims.representation_proven) return 'escalate';
  return 'identity_ok';
}

/**
 * Fetch and verify Fidem's signed claim for `domain`, then route the payment decision.
 * Resolves to { route: 'identity_ok' | 'escalate' | 'block', decision, assurance, representationProven, entity, expiresAt, claims }.
 * With no claim on record, or a claim that fails any check, route is 'escalate' and `reason` or `rejected` says why.
 * Pass `jwks` to pin Fidem's key set instead of fetching it on every call. The claim says who operates the domain,
 * not who may receive the money.
 */
export async function verifyMerchantIdentity(domain, { requireRepresentation = false, jwks, fetch: f = globalThis.fetch, now, signal } = {}) {
  const headers = { Accept: 'application/json', 'User-Agent': 'fidemcheck-ai-sdk/0.2.1' };
  let d = String(domain).trim().toLowerCase().replace(/\.$/, '');
  if (d.includes('://')) d = new URL(d).hostname;
  if (!jwks) {
    const r = await f(JWKS_URL, { headers, signal });
    if (r.status !== 200) return { route: 'escalate', reason: 'could not fetch Fidem keys' };
    jwks = await r.json();
  }
  const r = await f(`${SIGNAL_URL}?domain=${encodeURIComponent(d)}`, { headers, signal });
  const body = await r.json().catch(() => ({}));
  if (r.status === 404 || !body.jws) return { route: 'escalate', reason: 'no claim on record (not a sign of fraud): ask the person' };
  let claims;
  try {
    claims = verifyClaim(body.jws, jwks, now);
    if (claims.domain !== d) fail('wrong_domain', `${claims.domain} != ${d}`);
  } catch (e) {
    if (e instanceof MerchantIdentityError) return { route: 'escalate', rejected: e.code };
    throw e;
  }
  return { route: route(claims, { requireRepresentation }), decision: claims.decision, assurance: claims.assurance,
    representationProven: claims.representation_proven, entity: claims.entity,
    expiresAt: new Date(claims.exp * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'), claims };
}

export const RECEIPTS_JWKS_URL = `${ISSUER}/.well-known/fidem-receipts-jwks.json`;
export const TYP_RECEIPT = 'application/fidem-check-receipt+jwt';
export const PROFILE_RECEIPT = 'com.fidemcheck.check_receipt/1';

/**
 * Check the signed receipt Fidem adds to a /api/v1/shop answer made with an API key: proof of what Fidem answered, to which
 * account and when. Its response_sha256 is the SHA-256 of the RFC 8785 form of the whole answer without the receipt.
 * Resolves to the receipt claims or throws MerchantIdentityError (no_receipt, malformed, unknown_kid, invalid_signature,
 * non_canonical_payload, response_mismatch). The receipt key is not the key that signs shop verifications.
 */
export async function verifyReceipt(answer, { jwks, fetch: f = globalThis.fetch } = {}) {
  const { createHash } = await import('node:crypto');
  const token = answer?.receipt?.jws;
  if (!token) fail('no_receipt', 'the answer carries no receipt (was an API key sent?)');
  if (!jwks) {
    const r = await f(RECEIPTS_JWKS_URL, { headers: { Accept: 'application/json', 'User-Agent': 'fidemcheck-ai-sdk/0.2.1' } });
    if (r.status !== 200) fail('unknown_kid', 'could not fetch the receipt keys');
    jwks = await r.json();
  }
  const parts = String(token).split('.');
  if (parts.length !== 3) fail('malformed', 'not a compact JWS');
  const [h64, p64, s64] = parts;
  let header, hb;
  try { hb = Buffer.from(h64, 'base64url').toString('utf8'); header = JSON.parse(hb); } catch { fail('malformed', 'header'); }
  if (Object.keys(header || {}).sort().join(',') !== 'alg,kid,typ' || header.alg !== 'EdDSA' || header.typ !== TYP_RECEIPT
      || jcs(header) !== hb) fail('malformed', 'header');
  const jwk = (jwks?.keys ?? []).find((k) => k.kid === header.kid);
  if (!jwk || jwk.kty !== 'OKP' || jwk.crv !== 'Ed25519') fail('unknown_kid', String(header.kid));
  const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: jwk.x }, format: 'jwk' });
  if (!edVerify(null, Buffer.from(`${h64}.${p64}`, 'ascii'), key, Buffer.from(s64, 'base64url'))) fail('invalid_signature');
  const payload = Buffer.from(p64, 'base64url');
  const claims = JSON.parse(payload.toString('utf8'));
  if (!Buffer.from(jcs(claims), 'utf8').equals(payload)) fail('non_canonical_payload');
  const { receipt, ...rest } = answer;
  const hash = createHash('sha256').update(jcs(rest, { floats: true }), 'utf8').digest('hex');
  if (claims.profile !== PROFILE_RECEIPT || claims.response_sha256 !== hash) fail('response_mismatch', 'the receipt does not cover this answer');
  return claims;
}
