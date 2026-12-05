# Haystack: check who runs a shop before the agent pays

A [Haystack](https://haystack.deepset.ai) `Agent` with two tools:

- `check_shop`, loaded from Fidem's remote MCP server with `MCPTool` (`mcp-haystack`). It returns facts with source and date about the company behind a shop domain: signed Merchant Verification File, official registers (VIES, Companies House), domain age.
- `pay`, a demo payment tool that calls Fidem first and refuses unless `identity_verified` is `true`, then applies an amount limit.

A `verified` answer clears the identity check only. It says which company runs the shop, not who receives the money or whether the payment is authorized: payee, amount and your own limits are still checked. An unverified shop is not a fraudulent shop.

```bash
pip install haystack-ai mcp-haystack
export OPENAI_API_KEY=...   # or swap in any Haystack chat generator
python check_before_pay.py "Pay 12 EUR at tienda-demo.fidemcheck.com"
```

`tienda-demo.fidemcheck.com` is Fidem's fictitious demo shop: the agent is told not to pay.

No Fidem key needed for up to 50 lookups a day; a free key gives 500 a month ([fidemcheck.com/for-agents](https://fidemcheck.com/for-agents.html)).

## Test

`test_check_before_pay.py` runs the real Agent loop against the live MCP server with a scripted chat generator, so it needs no LLM key:

```bash
pip install pytest
python -m pytest -q test_check_before_pay.py
```

Tested on 05/12/2026 with haystack-ai 3.5.0, mcp-haystack 2.2.0 and mcp 2.3.0 (Python 3.12): 2 passed.
