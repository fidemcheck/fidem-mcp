# langchain-fidem

Check which company operates an online shop before your agent pays. A [LangChain](https://python.langchain.com) tool for [Fidem](https://fidemcheck.com), free and without an API key.

For any shop domain, Fidem returns which company the website says it is and whether that company is in an official register (EU VIES, UK Companies House), the domain age, the first archived copy, the TLS certificate, the stated return window, whether the domain is on open phishing lists and whether its robots.txt lets AI agents in. Each fact comes with its source and date. When the shop has proved it controls the domain and represents its company, Fidem signs it and `decision` is `verified`.

## Install

```bash
pip install langchain-fidem
```

## Use

```python
from langchain_fidem import FidemCheckShop

tools = [FidemCheckShop()]          # give it to any LangChain or LangGraph agent
print(tools[0].invoke({"domain": "tienda-demo.fidemcheck.com"}))
```

Without an agent, as a plain function:

```python
from langchain_fidem import fidem_check, is_verified

answer = fidem_check("tienda-demo.fidemcheck.com")
print(answer["decision"], answer["identity_verified"])   # fictitious_demo False
print(is_verified(answer))                              # False
```

`tienda-demo.fidemcheck.com` is a fictitious shop that Fidem runs on its own subdomain. It always answers `fictitious_demo`, never `verified`.

## How to read the answer

Branch on `decision`. Only `verified`, with `identity_verified: True`, means the shop proved its identity and Fidem signed it. `is_verified(answer)` checks exactly that.

| `decision` | Meaning |
|---|---|
| `verified` | The shop proved it controls the domain, Fidem matched the company in an official register and signed it. `mvf_file.representation_proven` says whether the shop also proved it represents the company. |
| `domain_proven` | Domain control proven. No signed verification yet, and representation of the company not verified. |
| `in_review` | The shop proved the domain and Fidem is reviewing the company. |
| `not_verified` | No verification. This is not a sign of fraud: most shops have simply not done it. |
| `revoked`, `expired`, `invalid_file` | There was a verification and it no longer holds. |
| `fictitious_demo` | Fidem's fictitious example. Never pay it. |

For a company, `mvf_file.representation_proven: False` means Fidem signed it during the transition period, which is allowed until 1 January 2027.

The first lookup of a domain Fidem has never seen can come back with `lookup_status: "in_progress"`. The tool waits `retry_after_seconds` and asks again, for up to 45 seconds (`FidemCheckShop(max_wait_seconds=...)`), so the agent does not act on a partial answer.

If you prefer MCP, Fidem also runs a remote MCP server at `https://fidemcheck.com/mcp`, usable from LangChain with `langchain-mcp-adapters`: https://fidemcheck.com/langchain-check-online-shop.html

## More

- API and MCP server: https://fidemcheck.com/for-agents.html
- The signed file format (MVF, open standard): https://github.com/fidemcheck/mvf-spec
- Fidem gives no score and no buying advice, and says nothing about product quality or delivery.

MIT licence. Fidem, hola@fidemcheck.com.

## Verify the signed merchant identity (new in 0.2.0)

When Fidem holds a signed record for a domain, it issues a short-lived signed claim (UCP signal `com.fidemcheck.merchant_identity`, compact JWS, Ed25519 over RFC 8785 JSON). `verify_merchant_identity` fetches it, checks the signature against Fidem's published key, the canonical bytes, the validity window and that the claim is about the domain you asked for, and returns a route: `identity_ok`, `escalate` (ask the person) or `block`. No claim on record means `escalate`, never fraud. The claim says who operates the domain, not who may receive the money: check the payee, the amount and your limits yourself. Spec and reference verifier: https://github.com/fidemcheck/mvf-spec/tree/main/ucp

```python
from langchain_fidem import verify_merchant_identity

r = verify_merchant_identity('tienda-demo.fidemcheck.com')
print(r['route'])   # block: Fidem's fictitious shop, never pay it
```

## Signed receipts with an API key (new in 0.2.1)

Get a key at https://fidemcheck.com/agents-pricing.html (500 signed checks a month free, then 100 EUR per block of 5,000).
Set `FIDEM_API_KEY` or pass `api_key=`. Every complete answer then carries a `receipt`: proof of what Fidem answered, to which
account and when, signed with Fidem's receipt key (separate from the keys that sign shop verifications). Keep it for disputes
and audits. Without a key the lookup stays free, without a receipt.

```python
import os
from langchain_fidem import fidem_check, verify_receipt

os.environ["FIDEM_API_KEY"] = "fk_..."          # or fidem_check(domain, api_key="fk_...")
answer = fidem_check("tienda-demo.fidemcheck.com")
claims = verify_receipt(answer)                # raises MerchantIdentityError if it does not cover this answer
print(claims["decision"], claims["checked_at"])
```
