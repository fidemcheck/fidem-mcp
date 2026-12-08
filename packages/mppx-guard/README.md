# @fidemcheck/mppx-guard

Check who runs the seller's domain before [mppx](https://www.npmjs.com/package/mppx), the Machine Payments Protocol client, pays a 402.

Step-by-step guide: https://fidemcheck.com/mpp-check-seller-before-paying.html

```
npm install @fidemcheck/mppx-guard
```

`fidemFetch()` returns a fetch that mppx sends its requests through. When a server answers `402 Payment Required`, the guard looks up the domain that answered at [Fidem](https://fidemcheck.com/for-agents.html) before mppx reads the challenge. Unless Fidem has verified the seller's identity, it throws and mppx never creates a credential. It has no dependencies and needs Node 18 or later.

Fidem checks the company behind a domain in official registers (EU VIES, UK Companies House), reads the signed identity file a seller can publish, and looks at domain age, the TLS certificate and open phishing lists.

## What "verified" means, and what it does not

`verified` means the seller proved it controls the domain and Fidem signed the company it matched in an official register. **It clears the identity check only.** It does not tell you who receives the money (the challenge's `recipient`) or whether the payment is authorized. Keep `maxPayment`, `authorize`, budgets and approvals as they are.

Any other decision (`not_verified`, `domain_proven`, `fictitious_demo`) means the identity is not verified. That is not a sign of fraud: most API sellers have simply not verified yet. Use `mode: 'warn'` or the `allow` list for sellers you already know.

## Use

```js
import { Mppx, tempo } from 'mppx/client';
import { fidemFetch } from '@fidemcheck/mppx-guard';

const mppx = Mppx.create({
  methods: [tempo({ account })],
  fetch: fidemFetch({
    allow: ['api.partner-you-trust.com'],          // skip the lookup for these
    onResult: ({ domain, answer, allowed }) => console.log(domain, answer.decision, allowed),
  }),
  polyfill: false,
});

const res = await mppx.fetch('https://api.seller.example/paid');
```

If the seller is not verified, `mppx.fetch` rejects with a `FidemBlockedError`:

```
Fidem: api.seller.example identity not verified (decision: not_verified). Payment not attempted. Details: https://fidemcheck.com/v/api.seller.example
```

The error carries `domain`, `url` and Fidem's full `answer`.

### If you use the global fetch

By default `Mppx.create()` replaces `globalThis.fetch`, and that global fetch is built on the original global fetch, not on the `fetch` option. So with the polyfill on, **put the guard in the global fetch before calling `Mppx.create()`**:

```js
globalThis.fetch = fidemFetch();
Mppx.create({ methods: [tempo({ account })] });

await fetch('https://api.seller.example/paid');   // checked at Fidem on a 402
```

Passing `fetch: fidemFetch()` with the polyfill on protects `mppx.fetch` only; the global `fetch` would still pay unchecked.

### Why the response URL and not the challenge realm

For a `charge`, the realm is whatever the server writes in the challenge, and mppx does not check it against the origin. A seller could name someone else's domain there. The guard checks the domain that actually answered the request (the response URL, after redirects).

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `fetch` | `globalThis.fetch` | The fetch to guard. If mppx already wrapped it, the guard unwraps it, so it always sits under mppx |
| `mode` | `'block'` | `'block'` throws unless verified; `'warn'` never throws and only reports through `onResult` |
| `allow` | `[]` | Domains you already trust; no lookup |
| `onResult` | none | `({ domain, url, answer, allowed })`, for logs or to ask a person |
| `onError` | `'block'` | `'allow'` lets the 402 through to mppx when Fidem cannot be reached or rate-limits you |
| `cacheSeconds` | `600` | One lookup per domain for this long |
| `apiKey` | `FIDEM_API_KEY` | Optional. With a key, each answer carries a signed receipt |

Without a key, lookups are free and limited to 50 a day per connection. Keys and pricing: https://fidemcheck.com/agents-pricing.html

The guard covers HTTP. MCP tool calls paid through `McpClient.wrap` do not go through this fetch.

## Tested

- `npm test`: 12 tests with a mocked Fidem API.
- Against `mppx` 0.22.7 and the live Fidem API, with sellers answering real MPP `charge` challenges: a verified seller is paid; the fictitious demo shop (`tienda-demo.fidemcheck.com`) and an unverified domain are stopped before a credential is created, both through `mppx.fetch` and through the polyfilled global fetch set up as above.

The same check for x402 clients: [`@fidemcheck/x402-guard`](https://www.npmjs.com/package/@fidemcheck/x402-guard) (TypeScript) and [`fidem-x402`](https://pypi.org/project/fidem-x402/) (Python).

MIT licensed.
