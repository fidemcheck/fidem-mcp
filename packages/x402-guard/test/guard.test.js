// node --test examples/x402-before-pay/guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fidemBeforePay, resourceDomain } from '../index.js';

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

// 0.1.1: the host that answered the 402 (x402HTTPClient.onPaymentRequired) is what gets checked
const pr = (url) => ({ x402Version: 2, resource: { url }, accepts: [] });

test('checks the host that answered, not resource.url', async () => {
  const f = fakeFetch({ 'api.seller.example': { decision: 'not_verified' } });
  const guard = fidemBeforePay({ fetch: f });
  const p = pr('https://api.seller.example/data');
  await guard.onPaymentRequired({ paymentRequired: p, requestUrl: 'https://api.seller.example/data?q=1' });
  assert.equal((await guard({ paymentRequired: p, selectedRequirements: {} })).abort, true);
  assert.deepEqual(f.calls.map((u) => new URL(u).searchParams.get('domain')), ['api.seller.example']);
});

test('resource.url naming an unrelated verified domain is refused before any lookup', async () => {
  const f = fakeFetch({ 'verified.example': { decision: 'verified', identity_verified: true } });
  const seen = [];
  const guard = fidemBeforePay({ fetch: f, onResult: (x) => seen.push(x) });
  const p = pr('https://verified.example/paid');
  await guard.onPaymentRequired({ paymentRequired: p, requestUrl: 'https://other.example/paid' });
  const r = await guard({ paymentRequired: p, selectedRequirements: {} });
  assert.equal(r.abort, true);
  assert.match(r.reason, /came from other\.example but its resource\.url names verified\.example/);
  assert.equal(f.calls.length, 0);
  assert.deepEqual(seen[0].mismatch, { responder: 'other.example', claimed: 'verified.example' });
});

test('subdomain of the same site is not a mismatch', async () => {
  const f = fakeFetch({ 'pay.shop.example': { decision: 'verified', identity_verified: true } });
  const guard = fidemBeforePay({ fetch: f });
  const p = pr('https://www.shop.example/item');
  await guard.onPaymentRequired({ paymentRequired: p, requestUrl: 'https://pay.shop.example/item' });
  assert.equal(await guard({ paymentRequired: p, selectedRequirements: {} }), undefined);
});

test('warn mode reports a mismatch and goes on with the host that answered', async () => {
  const f = fakeFetch({ 'other.example': { decision: 'verified', identity_verified: true } });
  const seen = [];
  const guard = fidemBeforePay({ fetch: f, mode: 'warn', onResult: (x) => seen.push(x) });
  const p = pr('https://verified.example/paid');
  await guard.onPaymentRequired({ paymentRequired: p, requestUrl: 'https://other.example/paid' });
  assert.equal(await guard({ paymentRequired: p, selectedRequirements: {} }), undefined);
  assert.equal(seen[0].mismatch.responder, 'other.example');
  assert.equal(seen[1].domain, 'other.example');
});

test('onPaymentRequired never adds headers', async () => {
  const guard = fidemBeforePay({ fetch: fakeFetch({}) });
  assert.equal(await guard.onPaymentRequired({ paymentRequired: pr('https://a.example/'), requestUrl: 'https://a.example/' }), undefined);
});
