// Fidem pre-payment guard for mppx, the TypeScript client of MPP (the Machine Payments Protocol).
//
// Before mppx pays a 402 Challenge, it looks up at Fidem the domain that asked for the payment and declines unless
// Fidem has verified who runs it. Fidem checks the company behind a domain in official registers (EU VIES, UK Companies
// House), reads the signed identity file a seller can publish, and looks at domain age, TLS and open phishing lists.
//
// Why two hooks: mppx's `onChallenge` can decline a payment (return false: nothing is paid and the 402 comes back),
// but it only sees the Challenge, and the Challenge's `realm` is server data that a server can set to any name. The
// `onChallengeReceived` event sees the request URL and the response, so the guard records the real domains there and
// `onChallenge` decides on them. Every domain involved (the URL you asked for and the URL that answered 402, if a
// redirect changed it) must pass.
//
// What a "verified" answer means: the seller proved it controls the domain and Fidem signed the company it matched in
// an official register. It clears the identity check only. It does not say who receives the money (the Challenge's
// recipient) or whether the payment is authorized: keep maxPayment, Budget and your approvals as they are.
//
// No dependencies. Node 18+ (global fetch). Free without a key (50 lookups a day per connection); with FIDEM_API_KEY
// each answer carries a signed receipt. Docs: https://fidemcheck.com/for-agents.html

const API = 'https://fidemcheck.com/api/v1/shop';
const UA = 'fidem-mpp-guard/0.1.0';

/** Host of a URL, Request or string, lower case, without "www.". Null if it cannot be parsed as an absolute URL. */
export function domainOf(input) {
  try {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input?.url;
    const host = new URL(href).hostname.toLowerCase();
    if (!host) return null;
    return host.startsWith('www.') ? host.slice(4) : host;
  } catch {
    return null;
  }
}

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
    if (r.status < 200 || r.status >= 300) return { error: `http_${r.status}` };
    const body = await r.json();
    if (body.error) return body;
    const partial = body.lookup_status === 'in_progress' || body.lookup_status === 'busy';
    const wait = Math.min(Number(body.retry_after_seconds) || 10, 30) * 1000;
    if (!partial || Date.now() + wait > limit) return body;
    await new Promise((res) => setTimeout(res, wait));
  }
}

/**
 * Build the guard. Usage:
 *   const guard = fidemMppGuard({ allow: ['api.partner-you-trust.com'] })
 *   const mppx = Mppx.create({ methods: [tempo({ account })], polyfill: false, onChallenge: guard.onChallenge })
 *   mppx.onChallengeReceived(guard.onChallengeReceived)
 *
 * Options:
 *   mode       'block' (default) declines unless the seller is verified; 'warn' never declines and only calls onResult.
 *   allow      domains you already trust; they skip the lookup.
 *   onResult   ({ domain, answer, allowed }) => void, once per domain checked, for logs or to ask a person.
 *   onError    'block' (default) or 'allow' when Fidem cannot be reached or rate-limits you.
 *   cacheSeconds  how long one answer is reused for the same domain (default 600).
 *   apiKey, fetch, maxWaitSeconds  passed to the lookup (fetch here is the one used to call Fidem, never mppx's).
 *
 * guard.lastDecision holds { domains, allowed, reason } for the most recent Challenge, so you can tell the user why a
 * 402 came back unpaid.
 */
export function fidemMppGuard({ mode = 'block', allow = [], onResult, onError = 'block', cacheSeconds = 600, ...lookup } = {}) {
  const trusted = new Set(allow.map((d) => d.toLowerCase().replace(/^www\./, '')));
  const cache = new Map();
  // Challenge id -> every domain seen with that id. mppx hands each hook its own frozen copy of the Challenge, so the
  // id is the link between them. Ids are server data: two servers sending the same id only add domains, which makes
  // the check stricter, never looser.
  const seen = new Map();

  async function check(domain) {
    if (trusted.has(domain)) return { domain, allowed: true, answer: { decision: 'allow_list' } };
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
    return { domain, allowed, answer };
  }

  const guard = {
    lastDecision: undefined,

    /** Register with mppx.onChallengeReceived. Records the domains; never supplies a Credential. */
    onChallengeReceived({ challenge, input, response }) {
      const domains = [...new Set([domainOf(input), domainOf(response?.url)].filter(Boolean))];
      const id = challenge?.id;
      if (typeof id === 'string' && id) {
        seen.set(id, [...new Set([...(seen.get(id) || []), ...domains])]);
        if (seen.size > 1000) seen.delete(seen.keys().next().value);
      }
      return undefined;
    },

    /** Pass as Mppx.create({ onChallenge }). Returns false to decline, undefined to let mppx pay as usual. */
    async onChallenge(challenge) {
      const domains = seen.get(challenge?.id);
      seen.delete(challenge?.id);
      if (!domains || domains.length === 0) {
        const reason = 'Fidem: no request URL to check (register guard.onChallengeReceived with mppx.onChallengeReceived)';
        guard.lastDecision = { domains: [], allowed: mode !== 'block', reason };
        return mode === 'block' ? false : undefined;
      }
      const results = [];
      for (const d of domains) results.push(await check(d));
      const refused = results.find((r) => !r.allowed);
      if (!refused) {
        guard.lastDecision = { domains, allowed: true, reason: 'Fidem: identity verified' };
        return undefined;
      }
      const a = refused.answer;
      const why = a.error ? `lookup failed (${a.error})` : `identity not verified (decision: ${a.decision})`;
      const reason = `Fidem: ${refused.domain} ${why}. Details: https://fidemcheck.com/v/${refused.domain}`;
      guard.lastDecision = { domains, allowed: mode !== 'block', reason };
      return mode === 'block' ? false : undefined;
    },
  };
  return guard;
}

export default fidemMppGuard;
