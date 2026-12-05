# Fidem pre-payment guard for x402

Check who runs the seller's domain before an x402 client signs a payment.

`fidem-x402-guard.mjs` plugs into x402's `onBeforePaymentCreation` hook. It reads the domain of the paid resource (`paymentRequired.resource.url`), looks it up at [Fidem](https://fidemcheck.com/for-agents.html) and aborts the payment unless Fidem has verified the seller's identity. It is one file, has no dependencies and needs Node 18 or later.

Fidem checks the company behind a domain in official registers (EU VIES, UK Companies House), reads the signed identity file a seller can publish, and looks at domain age, the TLS certificate and open phishing lists.

## What "verified" means, and what it does not

`verified` means the seller proved it controls the domain and Fidem signed the company it matched in an official register. **It clears the identity check only.** It does not tell you who receives the money (`payTo`) or whether the payment is authorized. Keep your x402 `spendControls`, amount checks and approvals as they are.

Any other decision (`not_verified`, `domain_proven`, `fictitious_demo`) means the identity is not verified. That is not a sign of fraud: most API sellers have simply not verified yet. Use `mode: 'warn'` or the `allow` list for sellers you already know.

## Use

```js
import { x402Client, wrapFetchWithPayment } from '@x402/fetch';
import { ExactEvmScheme } from '@x402/evm/exact/client';
import { fidemBeforePay } from './fidem-x402-guard.mjs';

const client = new x402Client()
  .register('eip155:*', new ExactEvmScheme(signer))
  .onBeforePaymentCreation(fidemBeforePay({
    allow: ['api.partner-you-trust.com'],          // skip the lookup for these
    onResult: ({ domain, answer, allowed }) => console.log(domain, answer.decision, allowed),
  }));

const fetchWithPayment = wrapFetchWithPayment(fetch, client);
```

If the seller is not verified, payment creation fails with an error like:

```
Payment creation aborted: Fidem: api.example identity not verified (decision: not_verified). Details: https://fidemcheck.com/v/api.example
```

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `'block'` | `'block'` aborts unless verified; `'warn'` never aborts and only reports through `onResult` |
| `allow` | `[]` | Domains you already trust; no lookup |
| `onResult` | none | `({ domain, answer, allowed })`, for logs or to ask a person |
| `onError` | `'block'` | `'allow'` lets the payment go on when Fidem cannot be reached or rate-limits you |
| `cacheSeconds` | `600` | One lookup per domain for this long |
| `apiKey` | `FIDEM_API_KEY` | Optional. With a key, each answer carries a signed receipt |

Without a key, lookups are free and limited to 50 a day per connection. Keys and pricing: https://fidemcheck.com/agents-pricing.html

## Tested

- `node --test examples/x402-before-pay/guard.test.mjs`: 8 tests with a mocked Fidem API.
- Against the official `@x402/core` client and the live Fidem API: a verified seller is paid; the fictitious demo shop (`tienda-demo.fidemcheck.com`) and an unverified domain are blocked before the payload is created.

MIT licensed, like the rest of this repository.
