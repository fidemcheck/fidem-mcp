# @fidemcheck/ai-sdk

Check which company operates an online shop before your agent pays. A [Vercel AI SDK](https://ai-sdk.dev) tool for [Fidem](https://fidemcheck.com), free and without an API key.

For any shop domain, Fidem returns which company the website says it is and whether that company is in an official register (EU VIES, UK Companies House), the domain age, the first archived copy, the TLS certificate, the stated return window, whether the domain is on open phishing lists and whether its robots.txt lets AI agents in. Each fact comes with its source and date. When the shop has proved it controls the domain and represents its company, Fidem signs it and `decision` is `verified`.

## Install

```bash
npm install @fidemcheck/ai-sdk ai zod
```

## Use

```js
import { generateText } from 'ai';
import { checkShop } from '@fidemcheck/ai-sdk';

const { text } = await generateText({
  model,                                   // any model the AI SDK supports
  tools: { checkShop: checkShop() },
  prompt: 'Before buying, check who runs tienda-demo.fidemcheck.com.',
});
```

Without a model, as a plain function:

```js
import { fidemCheck, isVerified } from '@fidemcheck/ai-sdk';

const answer = await fidemCheck('tienda-demo.fidemcheck.com');
console.log(answer.decision, answer.identity_verified);   // fictitious_demo false
console.log(isVerified(answer));                          // false
```

`tienda-demo.fidemcheck.com` is a fictitious shop that Fidem runs on its own subdomain. It always answers `fictitious_demo`, never `verified`.

## How to read the answer

Branch on `decision`. Only `verified`, with `identity_verified: true`, means the shop proved its identity and Fidem signed it. `isVerified(answer)` checks exactly that.

| `decision` | Meaning |
|---|---|
| `verified` | The shop proved it controls the domain, Fidem matched the company in an official register and signed it. `mvf_file.representation_proven` says whether the shop also proved it represents the company. |
| `domain_proven` | Domain control proven. No signed verification yet, and representation of the company not verified. |
| `in_review` | The shop proved the domain and Fidem is reviewing the company. |
| `not_verified` | No verification. This is not a sign of fraud: most shops have simply not done it. |
| `revoked`, `expired`, `invalid_file` | There was a verification and it no longer holds. |
| `fictitious_demo` | Fidem's fictitious example. Never pay it. |

For a company, `mvf_file.representation_proven: false` means Fidem signed it during the transition period, which is allowed until 1 January 2027.

The first lookup of a domain Fidem has never seen can come back with `lookup_status: "in_progress"`. The tool waits `retry_after_seconds` and asks again, for up to 45 seconds (`checkShop({ maxWaitSeconds })`), so the agent does not act on a partial answer.

## More

- API and MCP server: https://fidemcheck.com/for-agents.html
- The signed file format (MVF, open standard): https://github.com/fidemcheck/mvf-spec
- Fidem gives no score and no buying advice, and says nothing about product quality or delivery.

MIT licence. Fidem, hola@fidemcheck.com.

## Verify the signed merchant identity (new in 0.2.0)

When Fidem holds a signed record for a domain, it issues a short-lived signed claim (UCP signal `com.fidemcheck.merchant_identity`, compact JWS, Ed25519 over RFC 8785 JSON). `verifyMerchantIdentity` fetches it, checks the signature against Fidem's published key, the canonical bytes, the validity window and that the claim is about the domain you asked for, and returns a route: `identity_ok`, `escalate` (ask the person) or `block`. No claim on record means `escalate`, never fraud. The claim says who operates the domain, not who may receive the money: check the payee, the amount and your limits yourself. Spec and reference verifier: https://github.com/fidemcheck/mvf-spec/tree/main/ucp

```js
import { verifyMerchantIdentity } from '@fidemcheck/ai-sdk';

const r = await verifyMerchantIdentity('tienda-demo.fidemcheck.com');
console.log(r.route); // block: Fidem's fictitious shop, never pay it
```

## Signed receipts with an API key (new in 0.2.1)

Get a key at https://fidemcheck.com/agents-pricing.html (500 signed checks a month free, then 100 EUR per block of 5,000).
Set `FIDEM_API_KEY` or pass `apiKey`. Every complete answer then carries a `receipt`: proof of what Fidem answered, to which
account and when, signed with Fidem's receipt key (separate from the keys that sign shop verifications). Keep it for disputes
and audits. Without a key the lookup stays free, without a receipt.

```js
import { fidemCheck, verifyReceipt } from '@fidemcheck/ai-sdk';

const answer = await fidemCheck('tienda-demo.fidemcheck.com', { apiKey: process.env.FIDEM_API_KEY });
const claims = await verifyReceipt(answer);    // throws MerchantIdentityError if it does not cover this answer
console.log(claims.decision, claims.checked_at);
```
