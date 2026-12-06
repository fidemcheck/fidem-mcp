// node --test examples/mpp-before-pay/guard.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { fidemMppGuard, domainOf } from './fidem-mpp-guard.mjs';

const fakeFetch = (bodies) => {
  const calls = [];
  const f = async (url) => {
    const d = new URL(url).searchParams.get('domain');
    calls.push(d);
    const b = bodies[d] || { decision: 'not_verified', identity_verified: false };
    return { status: b.status || 200, json: async () => b };
  };
  f.calls = calls;
  return f;
};

// What mppx hands the two hooks for one 402: a separate frozen copy of the same Challenge in each.
async function run(guard, input, responseUrl = '', id = 'c1') {
  const challenge = { id, realm: 'anything.example', method: 'tempo', intent: 'charge' };
  guard.onChallengeReceived({ challenge: Object.freeze({ ...challenge }), input, response: { url: responseUrl } });
  return guard.onChallenge(Object.freeze({ ...challenge }));
}

test('domain of a string, URL or Request, without www', () => {
  assert.equal(domainOf('https://www.Shop.example/api/x?y=1'), 'shop.example');
  assert.equal(domainOf(new URL('https://api.example/p')), 'api.example');
  assert.equal(domainOf({ url: 'https://req.example/' }), 'req.example');
  assert.equal(domainOf('/relative'), null);
  assert.equal(domainOf(''), null);
});

test('verified seller: mppx pays as usual', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  const g = fidemMppGuard({ fetch: f });
  assert.equal(await run(g, 'https://shop.example/paid'), undefined);
  assert.equal(g.lastDecision.allowed, true);
});

test('not verified: declines, with a reason and a link', async () => {
  const g = fidemMppGuard({ fetch: fakeFetch({}) });
  assert.equal(await run(g, 'https://api.example/data'), false);
  assert.match(g.lastDecision.reason, /not verified/);
  assert.match(g.lastDecision.reason, /fidemcheck\.com\/v\/api\.example/);
});

test('the realm is never trusted: only the request and response URLs are checked', async () => {
  const f = fakeFetch({ 'anything.example': { decision: 'verified', identity_verified: true } });
  const g = fidemMppGuard({ fetch: f });
  assert.equal(await run(g, 'https://other.example/x'), false);
  assert.deepEqual(f.calls, ['other.example']);
});

test('a redirect to another domain must pass too', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  const g = fidemMppGuard({ fetch: f });
  assert.equal(await run(g, 'https://shop.example/a', 'https://elsewhere.example/b'), false);
  assert.match(g.lastDecision.reason, /elsewhere\.example/);
});

test('domain_proven is not verified', async () => {
  const f = fakeFetch({ 'a.example': { decision: 'domain_proven', identity_verified: false } });
  assert.equal(await run(fidemMppGuard({ fetch: f }), 'https://a.example/'), false);
});

test('warn mode never declines and reports the answer', async () => {
  const seen = [];
  const g = fidemMppGuard({ fetch: fakeFetch({}), mode: 'warn', onResult: (x) => seen.push(x) });
  assert.equal(await run(g, 'https://a.example/'), undefined);
  assert.equal(seen[0].allowed, false);
});

test('allow list skips the lookup', async () => {
  const f = fakeFetch({});
  assert.equal(await run(fidemMppGuard({ fetch: f, allow: ['www.partner.example'] }), 'https://partner.example/x'), undefined);
  assert.equal(f.calls.length, 0);
});

test('lookup errors decline by default and pass with onError allow', async () => {
  const f = fakeFetch({ 'a.example': { status: 429 } });
  assert.equal(await run(fidemMppGuard({ fetch: f }), 'https://a.example/'), false);
  assert.equal(await run(fidemMppGuard({ fetch: f, onError: 'allow' }), 'https://a.example/'), undefined);
});

test('onChallenge without onChallengeReceived declines in block mode', async () => {
  const g = fidemMppGuard({ fetch: fakeFetch({}) });
  assert.equal(await g.onChallenge({ id: 'x' }), false);
  assert.match(g.lastDecision.reason, /onChallengeReceived/);
});

test('two servers sending the same Challenge id: every domain must pass', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  const g = fidemMppGuard({ fetch: f });
  g.onChallengeReceived({ challenge: { id: 'same' }, input: 'https://evil.example/x', response: { url: '' } });
  g.onChallengeReceived({ challenge: { id: 'same' }, input: 'https://shop.example/x', response: { url: '' } });
  assert.equal(await g.onChallenge({ id: 'same' }), false);
  assert.match(g.lastDecision.reason, /evil\.example/);
});

test('one lookup per domain while cached', async () => {
  const f = fakeFetch({ 'shop.example': { decision: 'verified', identity_verified: true } });
  const g = fidemMppGuard({ fetch: f });
  await run(g, 'https://shop.example/1');
  await run(g, 'https://shop.example/2');
  assert.equal(f.calls.length, 1);
});
