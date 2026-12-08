// Fidem pre-payment guard for x402 clients.
//
// Registers on x402's onBeforePaymentCreation hook. Before the client signs a payment, it looks up the seller's domain
// at Fidem, which says which company runs that domain: official register
// (EU VIES, UK Companies House), a signed identity file the seller published, domain age, TLS and open phishing lists.
//
// What a "verified" answer means: the seller proved it controls the domain and Fidem signed the company it matched in
// an official register. It clears the identity check only. It does not say who receives the money (payTo) or whether
// the payment is authorized: keep your spend controls, amount checks and approvals as they are.
//
// Which domain: resource.url in the 402 is written by the seller, so a server could name a domain it does not run.
// Register guard.onPaymentRequired on the x402HTTPClient as well and the guard checks the host that actually answered
// the 402, and in block mode aborts if resource.url names an unrelated domain. Without it, it falls back to resource.url.
//
// No dependencies. Node 18+ (global fetch). Free without a key (50 lookups a day per connection); with FIDEM_API_KEY
// each answer carries a signed receipt. Docs: https://fidemcheck.com/for-agents.html

const API = 'https://fidemcheck.com/api/v1/shop';
const UA = 'fidemcheck-x402-guard/0.1.1';

/** Host of a URL, lower case, without "www.". Null if the URL cannot be parsed. */
export function urlDomain(url) {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return null;
  }
}

/** Domain of the paid resource as the seller wrote it (paymentRequired.resource.url). */
export const resourceDomain = (paymentRequired) => urlDomain(paymentRequired?.resource?.url);

/** Same domain, or one is a subdomain of the other (api.shop.example and shop.example). */
export const sameSite = (a, b) => a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);

/** True only when Fidem signed the seller's identity. Any other decision is "not verified", which is not a sign of fraud. */
export const isVerified = (answer) => Boolean(answer && answer.decision === 'verified' && answer.identity_verified === true);

/** One lookup at Fidem. Waits while a first lookup of an unseen domain is still in progress, up to maxWaitSeconds. */
export async function fidemLookup(domain, { fetch: f = globalThis.fetch, apiKey, maxWaitSeconds = 30 } = {}) {
  const key = apiKey || (typeof process !== 'undefined' ? process.env?.FIDEM_API_KEY : undefined);
  const headers = { Accept: 'application/json', 'User-Agent': UA, ...(key ? { Authorization: `Bearer ${key}` } : {}) };
  const limit = Date.now() + maxWaitSeconds * 1000;
  for (;;) {
    const r = await f(`${API}?domain=${encodeURIComponent(domain)}`, { headers });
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

/**
 * Build the hook. Usage:
 *   const guard = fidemBeforePay({ allow: ['api.example-partner.com'] });
 *   const client = new x402Client().register('eip155:*', new ExactEvmScheme(signer)).onBeforePaymentCreation(guard);
 *   const http = new x402HTTPClient(client).onPaymentRequired(guard.onPaymentRequired);   // checks the host that answered
 *   const fetchWithPayment = wrapFetchWithPayment(fetch, http);
 *
 * Options:
 *   mode       'block' (default) aborts unless the seller is verified; 'warn' never aborts and only calls onResult.
 *   allow      domains you already trust; they skip the lookup.
 *   onResult   ({ domain, answer, allowed }) => void, for logs or to ask a person.
 *   onError    'block' (default) or 'allow' when Fidem cannot be reached or rate-limits you.
 *   cacheSeconds  how long one answer is reused for the same domain (default 600).
 *   apiKey, fetch, maxWaitSeconds  passed to the lookup.
 */
export function fidemBeforePay({ mode = 'block', allow = [], onResult, onError = 'block', cacheSeconds = 600, ...lookup } = {}) {
  const trusted = new Set(allow.map((d) => d.toLowerCase().replace(/^www\./, '')));
  const cache = new Map();
  const answered = new WeakMap(); // paymentRequired -> host that answered the 402, from x402HTTPClient.onPaymentRequired
  const hook = async (context) => {
    const pr = context?.paymentRequired;
    const claimed = resourceDomain(pr);
    const responder = pr && typeof pr === 'object' ? answered.get(pr) : undefined;
    if (responder && claimed && !sameSite(responder, claimed)) {
      if (onResult) await onResult({ domain: responder, answer: null, allowed: false, mismatch: { responder, claimed } });
      if (mode === 'block') {
        return { abort: true, reason: `Fidem: the 402 came from ${responder} but its resource.url names ${claimed}. Not paying.` };
      }
    }
    const domain = responder || claimed;
    if (!domain) return mode === 'block' ? { abort: true, reason: 'Fidem: the paid resource has no URL to check' } : undefined;
    if (trusted.has(domain)) return undefined;

    let answer;
    const hit = cache.get(domain);
    if (hit && hit.until > Date.now()) answer = hit.answer;
    else {
      try {
        answer = await fidemLookup(domain, lookup);
      } catch (e) {
        answer = { error: 'unreachable', detail: String(e?.message || e) };
      }
      if (!answer.error) cache.set(domain, { answer, until: Date.now() + cacheSeconds * 1000 });
    }

    const allowed = answer.error ? onError === 'allow' : isVerified(answer);
    if (onResult) await onResult({ domain, answer, allowed });
    if (allowed || mode === 'warn') return undefined;
    const why = answer.error ? `lookup failed (${answer.error})` : `identity not verified (decision: ${answer.decision})`;
    return { abort: true, reason: `Fidem: ${domain} ${why}. Details: https://fidemcheck.com/v/${domain}` };
  };
  /** For x402HTTPClient.onPaymentRequired: remembers which host answered the 402. Never adds headers. */
  hook.onPaymentRequired = async ({ paymentRequired, requestUrl } = {}) => {
    const host = urlDomain(requestUrl);
    if (host && paymentRequired && typeof paymentRequired === 'object') answered.set(paymentRequired, host);
  };
  return hook;
}

export default fidemBeforePay;
