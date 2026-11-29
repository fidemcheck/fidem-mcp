// Signed merchant-identity claim: offline cases with a throwaway key, and one live check against Fidem's fictitious shop.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync, sign as edSign } from 'node:crypto';
import { verifyMerchantIdentity, jcs, ISSUER, PROFILE, TYP } from '../index.js';

const NOW = 1796000000;
const mk = () => generateKeyPairSync('ed25519');
const { publicKey, privateKey } = mk();
const JWKS = { keys: [{ kty: 'OKP', crv: 'Ed25519', use: 'sig', kid: 'test-not-production', x: publicKey.export({ format: 'jwk' }).x }] };
const b64 = (s) => Buffer.from(s).toString('base64url');

const claims = (over = {}) => ({
  iss: ISSUER, sub: 'domain:shop.example', domain: 'shop.example', iat: NOW - 600, nbf: NOW - 600, exp: NOW + 80000,
  jti: 'test-0001-claim', profile: PROFILE, decision: 'verified', identity_verified: true,
  assurance: 'representation_proven', representation_proven: true,
  entity: { kind: 'company', name: 'Shop Example, S.L.', country: 'ES', identifier: { scheme: 'ES-CIF', value: 'B00000000' }, register: 'VIES' },
  evidence: { domain_control: { method: 'dns-txt', checked_at: '2026-11-29T10:00:00Z' },
    register_match: { method: 'register-lookup', source: 'VIES', checked_at: '2026-11-29T10:00:00Z', result: 'match' },
    representation: { method: 'representative-certificate', checked_at: '2026-11-29T10:00:00Z' } },
  checked_at: '2026-11-29T10:00:00Z', ...over,
});

function sign(c, { payload, key = privateKey } = {}) {
  const h = b64(jcs({ alg: 'EdDSA', kid: 'test-not-production', typ: TYP }));
  const p = b64(payload ?? jcs(c));
  return `${h}.${p}.${edSign(null, Buffer.from(`${h}.${p}`), key).toString('base64url')}`;
}

const answer = (jws, domain = 'shop.example', opts = {}) => verifyMerchantIdentity(domain, {
  jwks: JWKS, now: NOW, ...opts,
  fetch: async () => (jws === null
    ? { status: 404, json: async () => ({ jws: null }) }
    : { status: 200, json: async () => ({ jws }) }),
});

test('verified with representation', async () => {
  const r = await answer(sign(claims()));
  assert.equal(r.route, 'identity_ok');
  assert.equal(r.entity.name, 'Shop Example, S.L.');
});

test('representation pending escalates only if required', async () => {
  const c = claims({ assurance: 'register_matched', representation_proven: false });
  assert.equal((await answer(sign(c))).route, 'identity_ok');
  assert.equal((await answer(sign(c), 'shop.example', { requireRepresentation: true })).route, 'escalate');
});

test('fictitious demo blocks', async () => {
  const c = claims({ decision: 'fictitious_demo', identity_verified: false, assurance: 'none', representation_proven: false, entity: null });
  assert.equal((await answer(sign(c))).route, 'block');
});

test('no claim is not fraud', async () => {
  const r = await answer(null);
  assert.equal(r.route, 'escalate');
  assert.match(r.reason, /not a sign of fraud/);
});

test('rejected claims', async () => {
  const cases = [
    [sign(claims(), { key: mk().privateKey }), 'invalid_signature'],
    [sign(claims({ iat: NOW - 7200, nbf: NOW - 7200, exp: NOW - 3600 })), 'expired'],
    [sign(claims(), { payload: JSON.stringify(claims(), null, 1) }), 'non_canonical_payload'],
    [sign((({ entity, ...rest }) => rest)(claims())), 'invalid_claims'],
  ];
  for (const [jws, code] of cases) assert.deepEqual(await answer(jws), { route: 'escalate', rejected: code });
});

test('genuine claim copied to another domain', async () => {
  assert.deepEqual(await answer(sign(claims()), 'shop-outlet.example'), { route: 'escalate', rejected: 'wrong_domain' });
});

test('live: Fidem fictitious shop', async (t) => {
  let r;
  try { r = await verifyMerchantIdentity('tienda-demo.fidemcheck.com'); } catch { return t.skip('no network'); }
  if (r.reason === 'could not fetch Fidem keys') return t.skip('Fidem unreachable');
  assert.equal(r.route, 'block');
  assert.equal(r.decision, 'fictitious_demo');
});
