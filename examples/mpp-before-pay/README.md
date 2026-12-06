# Fidem pre-payment guard for MPP (mppx)

Check who runs the domain that asks for a payment before [mppx](https://github.com/wevm/mppx), the TypeScript client of the [Machine Payments Protocol](https://mpp.dev), pays a 402 Challenge.

`fidem-mpp-guard.mjs` looks up the domain at [Fidem](https://fidemcheck.com/for-agents.html) and declines the payment unless Fidem has verified the seller's identity. When it declines, mppx pays nothing and returns the 402 response to your code. One file, no dependencies, Node 18 or later.

For most projects, use the npm package [`@fidemcheck/mppx-guard`](../../packages/mppx-guard) instead: one `fetch` option, and it throws a `FidemBlockedError` you can show to the user. This example is the hook-based variant, for code that would rather get the unpaid 402 back.

Fidem checks the company behind a domain in official registers (EU VIES, UK Companies House), reads the signed identity file a seller can publish, and looks at domain age, the TLS certificate and open phishing lists.

## Use

```js
import { Mppx, tempo } from 'mppx/client';
import { fidemMppGuard } from './fidem-mpp-guard.mjs';

const guard = fidemMppGuard({
  allow: ['api.partner-you-trust.com'],          // skip the lookup for these
  onResult: ({ domain, answer, allowed }) => console.log(domain, answer.decision, allowed),
});

const mppx = Mppx.create({
  methods: [tempo({ account })],
  polyfill: false,
  onChallenge: guard.onChallenge,                 // declines (returns false) unless verified
});
mppx.onChallengeReceived(guard.onChallengeReceived); // records the request and response URLs

const res = await mppx.fetch('https://api.example/paid');
if (res.status === 402) console.log(guard.lastDecision.reason);
// Fidem: api.example identity not verified (decision: not_verified). Details: https://fidemcheck.com/v/api.example
```

### Why two hooks

`onChallenge` is the mppx hook that can decline a payment, but it only receives the Challenge, and the Challenge's `realm` is whatever the server writes there. The guard never trusts the realm. `onChallengeReceived` sees the URL you requested and the URL that answered 402, so the guard records those domains there and `onChallenge` decides on them. If a redirect moved the request to another domain, both must pass. If you forget to register `onChallengeReceived`, the guard declines every payment in `block` mode and says why in `lastDecision.reason`.

## What "verified" means, and what it does not

`verified` means the seller proved it controls the domain and Fidem signed the company it matched in an official register. **It clears the identity check only.** It does not tell you who receives the money (the Challenge's `recipient`) or whether the payment is authorized. Keep `maxPayment`, `Budget.create` and your approvals as they are: the guard runs alongside them.

Any other decision (`not_verified`, `domain_proven`, `fictitious_demo`) means the identity is not verified. That is not a sign of fraud: most API sellers have simply not verified yet. Use `mode: 'warn'` or the `allow` list for sellers you already know.

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `'block'` | `'block'` declines unless verified; `'warn'` never declines and only reports through `onResult` |
| `allow` | `[]` | Domains you already trust; no lookup |
| `onResult` | none | `({ domain, answer, allowed })`, once per domain checked |
| `onError` | `'block'` | `'allow'` lets the payment go on when Fidem cannot be reached or rate-limits you |
| `cacheSeconds` | `600` | One lookup per domain for this long |
| `apiKey` | `FIDEM_API_KEY` | Optional. With a key, each answer carries a signed receipt |

Without a key, lookups are free and limited to 50 a day per connection. Keys and pricing: https://fidemcheck.com/agents-pricing.html

## Tested

- `node --test examples/mpp-before-pay/guard.test.mjs`: 12 tests with a mocked Fidem API, including a realm that names a verified domain (ignored) and a redirect to another domain (checked).
- With `mppx` 0.22.7 (client and server, Tempo charge) against the live Fidem API: the fictitious demo shop (`tienda-demo.fidemcheck.com`) and an unverified domain get their 402 back with no Credential created; for a verified seller the guard steps aside and mppx goes on to pay.

MIT licensed, like the rest of this repository.
