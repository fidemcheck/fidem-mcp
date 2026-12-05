# fidem-x402

Check who runs the seller's domain before the x402 Python client signs a payment.

```
pip install fidem-x402
```

`fidem_before_pay()` plugs into x402's `on_before_payment_creation` hook. It reads the domain of the paid resource (`payment_required.resource.url`), looks it up at [Fidem](https://fidemcheck.com/for-agents.html) and aborts the payment unless Fidem has verified the seller's identity. It works with the async `x402Client` and, through `fidem_before_pay_sync()`, with `x402ClientSync`. The only dependency is `x402` itself.

Fidem checks the company behind a domain in official registers (EU VIES, UK Companies House), reads the signed identity file a seller can publish, and looks at domain age, the TLS certificate and open phishing lists.

## What "verified" means, and what it does not

`verified` means the seller proved it controls the domain and Fidem signed the company it matched in an official register. **It clears the identity check only.** It does not tell you who receives the money (`pay_to`) or whether the payment is authorized. Keep your x402 spend controls, amount checks and approvals as they are.

Any other decision (`not_verified`, `domain_proven`, `fictitious_demo`) means the identity is not verified. That is not a sign of fraud: most API sellers have simply not verified yet. Use `mode="warn"` or the `allow` list for sellers you already know.

## Use

```python
from x402 import x402Client
from fidem_x402 import fidem_before_pay

client = (
    x402Client()
    .register("eip155:*", evm_scheme)
    .on_before_payment_creation(fidem_before_pay(
        allow=["api.partner-you-trust.com"],     # skip the lookup for these
        on_result=lambda r: print(r["domain"], r["answer"].get("decision"), r["allowed"]),
    ))
)
```

With `x402ClientSync`, use `fidem_before_pay_sync(...)` instead.

If the seller is not verified, payment creation fails with:

```
Payment aborted: Fidem: api.example identity not verified (decision: not_verified). Details: https://fidemcheck.com/v/api.example
```

## Options

| Option | Default | Meaning |
| --- | --- | --- |
| `mode` | `"block"` | `"block"` aborts unless verified; `"warn"` never aborts and only reports through `on_result` |
| `allow` | `()` | Domains you already trust; no lookup |
| `on_result` | `None` | Called with `{"domain", "answer", "allowed"}`, for logs or to ask a person |
| `on_error` | `"block"` | `"allow"` lets the payment go on when Fidem cannot be reached or rate-limits you |
| `cache_seconds` | `600` | One lookup per domain for this long |
| `api_key` | `FIDEM_API_KEY` | Optional. With a key, each answer carries a signed receipt |

Without a key, lookups are free and limited to 50 a day per connection. Keys and pricing: https://fidemcheck.com/agents-pricing.html

## Tested

- `pytest`: 5 tests with a mocked Fidem API, both clients.
- Against `x402` 2.30.0 from PyPI and the live Fidem API: a verified seller is paid; the fictitious demo shop (`tienda-demo.fidemcheck.com`) and an unverified domain are blocked before the payload is created, with the async and the sync client.

The same guard for the TypeScript client: [`@fidemcheck/x402-guard`](https://www.npmjs.com/package/@fidemcheck/x402-guard).

MIT licensed.
