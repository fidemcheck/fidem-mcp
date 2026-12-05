// node --test examples/x402-before-pay/guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fidemBeforePay, resourceDomain } from './fidem-x402-guard.mjs';

const ctx = (url) => ({ paymentRequired: { x402Version: 2, resource: { url }, accepts: [] }, selectedRequirements: {} });
const fakeFetch = (bodies) => {
  const calls = [];
  const f = async (url) => {
    calls.push(url);
    const d = new URL(url).searchParams.get('domain');
    const b = bodies[d];
    return { status: b.status || 200, json: async () => b };
  };
  f.calls = calls;
  return f;
};

test('domain of the resource, without www', () => {
  assert.equal(resourceDomain({ resource: { url: 'https://www.Shop.example/api/x?y=1' } }), 'shop.example');
  assert.equal(resourceDomain({ resource: {} }), null);
});

test('verified seller: payment goes on', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  assert.equal(await fidemBeforePay({ fetch: f })(ctx('https://shop.example/paid')), undefined);
});

test('not verified: aborts with a reason and a link', async () => {
  const f = fakeFetch({ 'api.example': { decision: 'not_verified', identity_verified: false } });
  const r = await fidemBeforePay({ fetch: f })(ctx('https://api.example/data'));
  assert.equal(r.abort, true);
  assert.match(r.reason, /not verified/);
  assert.match(r.reason, /fidemcheck\.com\/v\/api\.example/);
});

test('domain_proven is not verified', async () => {
  const f = fakeFetch({ 'a.example': { decision: 'domain_proven', identity_verified: false } });
  assert.equal((await fidemBeforePay({ fetch: f })(ctx('https://a.example/'))).abort, true);
});

test('warn mode never aborts and reports the answer', async () => {
  const f = fakeFetch({ 'a.example': { decision: 'not_verified' } });
  const seen = [];
  const r = await fidemBeforePay({ fetch: f, mode: 'warn', onResult: (x) => seen.push(x) })(ctx('https://a.example/'));
  assert.equal(r, undefined);
  assert.equal(seen[0].allowed, false);
});

test('allow list skips the lookup', async () => {
  const f = fakeFetch({});
  assert.equal(await fidemBeforePay({ fetch: f, allow: ['www.partner.example'] })(ctx('https://partner.example/x')), undefined);
  assert.equal(f.calls.length, 0);
});

test('lookup errors block by default and pass with onError allow', async () => {
  const f = fakeFetch({ 'a.example': { status: 429 } });
  assert.equal((await fidemBeforePay({ fetch: f })(ctx('https://a.example/'))).abort, true);
  assert.equal(await fidemBeforePay({ fetch: f, onError: 'allow' })(ctx('https://a.example/')), undefined);
});

test('one lookup per domain while cached', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  const hook = fidemBeforePay({ fetch: f });
  await hook(ctx('https://shop.example/1'));
  await hook(ctx('https://shop.example/2'));
  assert.equal(f.calls.length, 1);
});
