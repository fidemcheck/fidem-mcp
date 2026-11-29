// 0.2.1: API key, signed receipt and the stricter claim rules from the envelope review.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as edSign, createHash } from 'node:crypto';
import { fidemCheck, verifyReceipt, verifyClaim, jcs, TYP_RECEIPT, PROFILE_RECEIPT, ISSUER, PROFILE, TYP } from '../index.js';

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const JWKS = { keys: [{ kty: 'OKP', crv: 'Ed25519', kid: 'r1', x: publicKey.export({ format: 'jwk' }).x }] };
const b64 = (s) => Buffer.from(s).toString('base64url');
const ANSWER = { domain: 'shop.example', decision: 'not_verified', identity_verified: false, lookup_status: 'complete',
  domain_registered: { years: 0.5 }, first_archived_copy: { years: 28.5 } };

function withReceipt(answer, headerBytes) {
  const h = b64(headerBytes ?? jcs({ alg: 'EdDSA', kid: 'r1', typ: TYP_RECEIPT }));
  const claims = { iss: ISSUER, sub: 'account:acc_1', profile: PROFILE_RECEIPT, iat: 1796000000, jti: 'rcpt-1', domain: answer.domain,
    decision: answer.decision, identity_verified: answer.identity_verified, checked_at: '2026-11-29T10:00:00Z',
    response_sha256: createHash('sha256').update(jcs(answer, { floats: true })).digest('hex') };
  const p = b64(jcs(claims));
  return { ...answer, receipt: { jws: `${h}.${p}.${edSign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}` } };
}

test('receipt verifies and covers the whole answer', async () => {
  const signed = withReceipt(ANSWER);
  assert.equal((await verifyReceipt(signed, { jwks: JWKS })).sub, 'account:acc_1');
  await assert.rejects(verifyReceipt({ ...signed, decision: 'verified' }, { jwks: JWKS }), { code: 'response_mismatch' });
  await assert.rejects(verifyReceipt(ANSWER, { jwks: JWKS }), { code: 'no_receipt' });
  const unsorted = `{"typ":"${TYP_RECEIPT}","kid":"r1","alg":"EdDSA"}`;
  await assert.rejects(verifyReceipt(withReceipt(ANSWER, unsorted), { jwks: JWKS }), { code: 'malformed' });
});

test('api key goes in the Authorization header, bad key and quota are reported', async () => {
  const seen = [];
  const f = async (url, init) => { seen.push(init.headers); return { status: 200, json: async () => ANSWER }; };
  delete process.env.FIDEM_API_KEY;
  await fidemCheck('shop.example', { fetch: f });
  assert.equal(seen.at(-1).Authorization, undefined);
  await fidemCheck('shop.example', { fetch: f, apiKey: 'fk_test' });
  assert.equal(seen.at(-1).Authorization, 'Bearer fk_test');
  assert.equal((await fidemCheck('x.example', { fetch: async () => ({ status: 401, json: async () => ({}) }) })).error, 'invalid_api_key');
  const q = await fidemCheck('x.example', { fetch: async () => ({ status: 429, json: async () => ({ error: 'monthly_quota_exceeded', allowance: 500 }) }) });
  assert.equal(q.error, 'monthly_quota_exceeded');
});

test('claims: header must be RFC 8785 bytes, entity null exactly when assurance is none', () => {
  const now = 1796000000;
  const c = { iss: ISSUER, sub: 'domain:shop.example', domain: 'shop.example', iat: now - 60, nbf: now - 60, exp: now + 3600, jti: 'j-0001',
    profile: PROFILE, decision: 'not_verified', identity_verified: false, assurance: 'none', representation_proven: false,
    entity: { kind: 'company', name: 'Shop, S.L.' }, evidence: {}, checked_at: '2026-11-29T10:00:00Z' };
  const sign = (claims, hb) => { const h = b64(hb ?? jcs({ alg: 'EdDSA', kid: 'r1', typ: TYP })); const p = b64(jcs(claims));
    return `${h}.${p}.${edSign(null, Buffer.from(`${h}.${p}`), privateKey).toString('base64url')}`; };
  assert.throws(() => verifyClaim(sign(c), JWKS, now), { code: 'invalid_claims' });
  assert.equal(verifyClaim(sign({ ...c, entity: null }), JWKS, now).decision, 'not_verified');
  assert.throws(() => verifyClaim(sign({ ...c, entity: null }, `{"typ":"${TYP}","kid":"r1","alg":"EdDSA"}`), JWKS, now), { code: 'malformed' });
});
