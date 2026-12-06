import test from 'node:test';
import assert from 'node:assert/strict';
import { fidemFetch, domainOf, unwrapMppx, FidemBlockedError } from '../index.js';

// One fake network: Fidem's API answers from `fidem`, every other URL answers with `status`.
const net = (fidem, status = 402) => {
  const calls = [];
  const f = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    calls.push(url);
    if (url.startsWith('https://fidemcheck.com/api/')) {
      const b = fidem[new URL(url).searchParams.get('domain')];
      return { status: b.status || 200, json: async () => b };
    }
    return { status, url, headers: new Headers() };
  };
  f.calls = calls;
  f.lookups = () => calls.filter((u) => u.includes('/api/v1/shop')).length;
  return f;
};
const ok = { decision: 'verified', identity_verified: true };
const no = { decision: 'not_verified', identity_verified: false };

test('domain of a URL, without www', () => {
  assert.equal(domainOf('https://www.Shop.example/api/x?y=1'), 'shop.example');
  assert.equal(domainOf('not a url'), null);
});

test('no 402: no lookup, response untouched', async () => {
  const f = net({}, 200);
  const r = await fidemFetch({ fetch: f })('https://shop.example/free');
  assert.equal(r.status, 200);
  assert.equal(f.lookups(), 0);
});

test('402 from a verified seller: handed to mppx', async () => {
  const f = net({ 'shop.example': ok });
  assert.equal((await fidemFetch({ fetch: f })('https://shop.example/paid')).status, 402);
});

test('402 from an unverified seller: throws with the domain and a link', async () => {
  const f = net({ 'api.example': no });
  await assert.rejects(fidemFetch({ fetch: f })('https://api.example/data'), (e) => {
    assert.ok(e instanceof FidemBlockedError);
    assert.equal(e.domain, 'api.example');
    assert.match(e.message, /not verified/);
    assert.match(e.message, /fidemcheck\.com\/v\/api\.example/);
    return true;
  });
});

test('domain_proven is not verified', async () => {
  const f = net({ 'a.example': { decision: 'domain_proven', identity_verified: false } });
  await assert.rejects(fidemFetch({ fetch: f })('https://a.example/'), FidemBlockedError);
});

test('warn mode never throws and reports', async () => {
  const f = net({ 'api.example': no });
  const seen = [];
  const r = await fidemFetch({ fetch: f, mode: 'warn', onResult: (x) => seen.push(x) })('https://api.example/');
  assert.equal(r.status, 402);
  assert.deepEqual(seen.map((s) => [s.domain, s.allowed]), [['api.example', false]]);
});

test('allow list skips the lookup', async () => {
  const f = net({});
  assert.equal((await fidemFetch({ fetch: f, allow: ['www.Partner.example'] })('https://partner.example/x')).status, 402);
  assert.equal(f.lookups(), 0);
});

test('one lookup per domain while cached', async () => {
  const f = net({ 'shop.example': ok });
  const g = fidemFetch({ fetch: f });
  await g('https://shop.example/a');
  await g('https://shop.example/b');
  assert.equal(f.lookups(), 1);
});

test('Fidem unreachable: blocks by default, onError allow lets it through', async () => {
  const down = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('fidemcheck.com')) throw new Error('ECONNREFUSED');
    return { status: 402, url };
  };
  await assert.rejects(fidemFetch({ fetch: down })('https://x.example/'), /lookup failed \(unreachable\)/);
  assert.equal((await fidemFetch({ fetch: down, onError: 'allow' })('https://x.example/')).status, 402);
});

test('rate limited counts as an error', async () => {
  const f = net({ 'x.example': { status: 429 } });
  await assert.rejects(fidemFetch({ fetch: f })('https://x.example/'), /rate_limited/);
});

test('the URL that answered wins over the one requested (redirects)', async () => {
  const f = async (input) => {
    const url = typeof input === 'string' ? input : input.url;
    if (url.includes('/api/v1/shop')) {
      const d = new URL(url).searchParams.get('domain');
      return { status: 200, json: async () => (d === 'trusted.example' ? ok : no) };
    }
    return { status: 402, url: 'https://other.example/landing' };
  };
  await assert.rejects(fidemFetch({ fetch: f })('https://trusted.example/start'), /other\.example/);
});

test('an mppx-wrapped fetch is unwrapped, so the guard never sits above mppx', () => {
  const plain = async () => {};
  const wrapped = async () => {};
  wrapped[Symbol.for('mppx.fetch.wrapper')] = plain;
  assert.equal(unwrapMppx(wrapped), plain);
});
