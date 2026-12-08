# @fidemcheck/x402-guard

```
npm i @fidemcheck/x402-guard
```

Check who runs the seller's domain before an x402 client signs a payment.

Step-by-step guide: https://fidemcheck.com/x402-check-seller-before-paying.html

`@fidemcheck/x402-guard` plugs into x402's `onBeforePaymentCreation` hook. It takes the domain that answered the 402, looks it up at [Fidem](https://fidemcheck.com/for-agents.html) and aborts the payment unless Fidem has verified the seller's identity. It is one file, has no dependencies and needs Node 18 or later.

Fidem checks the company behind a domain in official registers (EU VIES, UK Companies House), reads the signed identity file a seller can publish, and looks at domain age, the TLS certificate and open phishing lists.

## What "verified" means, and what it does not

`verified` means the seller proved it controls the domain and Fidem signed the company it matched in an official register. **It clears the identity check only.** It does not tell you who receives the money (`payTo`) or whether the payment is authorized. Keep your x402 `spendControls`, amount checks and approvals as they are.

Any other decision (`not_verified`, `domain_proven`, `fictitious_demo`) means the identity is not verified. That is not a sign of fraud: most API sellers have simply not verified yet. Use `mode: 'warn'` or the `allow` list for sellers you already know.

## Use

```js
import { x402Client, x402HTTPClient, wrapFetchWithPayment } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { fidemBeforePay } from '@fidemcheck/x402-guard';

const guard = fidemBeforePay({
  allow: ['api.partner-you-trust.com'],            // skip the lookup for these
  onResult: ({ domain, answer, allowed, mismatch }) => console.log(domain, answer?.decision, allowed, mismatch),
});

const client = new x402Client()
  .register('eip155:*', new ExactEvmScheme(signer))
  .onBeforePaymentCreation(guard);

// Since 0.1.1: tell the guard which host answered the 402.
const http = new x402HTTPClient(client).onPaymentRequired(guard.onPaymentRequired);

const fetchWithPayment = wrapFetchWithPayment(fetch, http);
```

### Why the second hook

`resource.url` in the 402 is written by the seller. A server could put there the domain of a company that is verified and collect the payment itself. `onBeforePaymentCreation` only sees the 402, not the URL your agent asked for, so the guard also registers on `x402HTTPClient.onPaymentRequired`, which does see it. With both hooks:

- the guard looks up the host that answered, not the one the 402 claims;
- in `block` mode, if `resource.url` names a domain unrelated to that host (a subdomain of the same site is fine), the payment is refused before any lookup and `onResult` gets `mismatch: { responder, claimed }`.

With only `onBeforePaymentCreation` (the 0.1.0 setup) the guard still works and falls back to `resource.url`.

If the seller is not verified, payment creation fails with an error like:

```
Payment creation aborted: Fidem: api.example identity not verified (decision: not_verified). Details: https://fidemcheck.com/v/api.example
```

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `'block'` | `'block'` aborts unless verified; `'warn'` never aborts and only reports through `onResult` |
| `allow` | `[]` | Domains you already trust; no lookup |
| `onResult` | none | `({ domain, answer, allowed, mismatch })`, for logs or to ask a person. `answer` is `null` on a mismatch |
| `onError` | `'block'` | `'allow'` lets the payment go on when Fidem cannot be reached or rate-limits you |
| `cacheSeconds` | `600` | One lookup per domain for this long |
| `apiKey` | `FIDEM_API_KEY` | Optional. With a key, each answer carries a signed receipt |

Without a key, lookups are free and limited to 50 a day per connection. Keys and pricing: https://fidemcheck.com/agents-pricing.html

## Tested

- `npm test`: 13 tests with a mocked Fidem API.
- Against the official `@x402/core` client and the live Fidem API: a verified seller is paid; the fictitious demo shop (`tienda-demo.fidemcheck.com`) and an unverified domain are blocked before the payload is created.
- 0.1.1, against `@x402/core` and `@x402/fetch` 2.33.0 with `wrapFetchWithPayment`: a server whose 402 names a verified domain in `resource.url` is refused before the payload is signed; with only the 0.1.0 hook it would have been paid.

MIT licensed, like the rest of this repository.
