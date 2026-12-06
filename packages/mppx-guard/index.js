// Fidem pre-payment guard for mppx, the Machine Payments Protocol client.
//
// fidemFetch() returns a fetch that mppx sends its requests through. When a server answers 402 Payment Required, the
// guard looks up the domain that answered (the response URL, after redirects) at Fidem before mppx reads the challenge.
// Fidem says which company runs that domain: official register (EU VIES, UK Companies House), a signed identity file
// the seller published, domain age, TLS and open phishing lists. Unless the seller's identity is verified, the guard
// throws and mppx never creates a credential.
//
// Why the response URL and not the challenge realm: for a charge, the realm is whatever the server writes in the
// challenge, and mppx does not check it against the origin. The response URL is the server you are actually talking to.
//
// What a "verified" answer means: the seller proved it controls the domain and Fidem signed the company it matched in
// an official register. It clears the identity check only. It does not say who receives the money (the recipient) or
// whether the payment is authorized: keep maxPayment, authorize, budgets and approvals as they are.
//
// No dependencies. Node 18+ (global fetch). Free without a key (50 lookups a day per connection); with FIDEM_API_KEY
// each answer carries a signed receipt. Docs: https://fidemcheck.com/for-agents.html

const API = 'https://fidemcheck.com/api/v1/shop';
const UA = 'fidemcheck-mppx-guard/0.1.0';
// mppx marks the fetch it wraps with this registered symbol. The guard must sit under mppx, never above it.
const MPPX_WRAPPER = Symbol.for('mppx.fetch.wrapper');

/** The plain fetch under any mppx wrappers. */
export function unwrapMppx(f) {
  let current = f;
  while (current && current[MPPX_WRAPPER]) current = current[MPPX_WRAPPER];
  return current;
}

/** Domain of a URL, lower case, without "www.". Null if the URL cannot be parsed. */
export function domainOf(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return null;
  }
}

/** True only when Fidem signed the seller's identity. Any other decision is "not verified", which is not a sign of fraud. */
export const isVerified = (answer) => Boolean(answer && answer.decision === 'verified' && answer.identity_verified === true);

/** One lookup at Fidem. Waits while a first lookup of an unseen domain is still in progress, up to maxWaitSeconds. */
export async function fidemLookup(domain, { fetch: f = globalThis.fetch, apiKey, maxWaitSeconds = 30 } = {}) {
  const get = unwrapMppx(f);
  const key = apiKey || (typeof process !== 'undefined' ? process.env?.FIDEM_API_KEY : undefined);
  const headers = { Accept: 'application/json', 'User-Agent': UA, ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  const limit = Date.now() + maxWaitSeconds * 1000;
  for (;;) {
    const r = await get(`${API}?domain=${encodeURIComponent(domain)}`, { headers });
    if (r.status === 401) return { error: 'invalid_api_key' };
    if (r.status === 429) return { error: 'rate_limited' };
    const body = await r.json();
    if (body.error) return body;
    const partial = body.lookup_status === 'in_progress' || body.lookup_status === 'busy';
    const wait = Math.min(Number(body.retry_after_seconds) || 10, 30) * 1000;
    if (!partial || Date.now() + wait > limit) return body;
    await new Promise((res) => setTimeout(res, wait));
  }
}

/** Thrown instead of handing a 402 to mppx when the seller is not verified. */
export class FidemBlockedError extends Error {
  constructor(message, { domain, answer, url } = {}) {
    super(message);
    this.name = 'FidemBlockedError';
    this.domain = domain;
    this.answer = answer;
    this.url = url;
  }
}

const requestUrl = (input) => (typeof input === 'string' ? input : input?.url ?? String(input?.href ?? input));

/**
 * Build the guarded fetch. Usage:
 *   const mppx = Mppx.create({ methods: [tempo({ account })], fetch: fidemFetch(), polyfill: false });
 *   const res = await mppx.fetch('https://api.seller.example/paid');
 *
 * Options:
 *   fetch      the fetch to guard (default: globalThis.fetch, unwrapped if mppx already polyfilled it).
 *   mode       'block' (default) throws unless the seller is verified; 'warn' never throws and only calls onResult.
 *   allow      domains you already trust; they skip the lookup.
 *   onResult   ({ domain, url, answer, allowed }) => void, for logs or to ask a person.
 *   onError    'block' (default) or 'allow' when Fidem cannot be reached or rate-limits you.
 *   cacheSeconds  how long one answer is reused for the same domain (default 600).
 *   apiKey, maxWaitSeconds  passed to the lookup.
 */
export function fidemFetch({ fetch: f = globalThis.fetch, mode = 'block', allow = [], onResult, onError = 'block', cacheSeconds = 600, apiKey, maxWaitSeconds } = {}) {
  const base = unwrapMppx(f);
  if (typeof base !== 'function') throw new TypeError('fidemFetch: no fetch available (Node 18+ or pass { fetch })');
  const trusted = new Set(allow.map((d) => d.toLowerCase().replace(/^www\./, '')));
  const cache = new Map();

  const check = async (domain) => {
    const hit = cache.get(domain);
    if (hit && hit.until > Date.now()) return hit.answer;
    let answer;
    try {
      answer = await fidemLookup(domain, { fetch: base, apiKey, maxWaitSeconds });
    } catch (e) {
      answer = { error: 'unreachable', detail: String(e?.message || e) };
    }
    if (!answer.error) cache.set(domain, { answer, until: Date.now() + cacheSeconds * 1000 });
    return answer;
  };

  return async function fidemGuardedFetch(input, init) {
    const response = await base(input, init);
    if (response.status !== 402) return response;

    const url = response.url || requestUrl(input);
    const domain = domainOf(url);
    if (!domain) {
      if (mode === 'warn') return response;
      throw new FidemBlockedError('Fidem: the server asking for payment has no URL to check', { url });
    }
    if (trusted.has(domain)) return response;

    const answer = await check(domain);
    const allowed = answer.error ? onError === 'allow' : isVerified(answer);
    if (onResult) await onResult({ domain, url, answer, allowed });
    if (allowed || mode === 'warn') return response;
    const why = answer.error ? `lookup failed (${answer.error})` : `identity not verified (decision: ${answer.decision})`;
    throw new FidemBlockedError(`Fidem: ${domain} ${why}. Payment not attempted. Details: https://fidemcheck.com/v/${domain}`, { domain, answer, url });
  };
}

export default fidemFetch;
