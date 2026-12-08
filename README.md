# Fidem MCP: verify an online shop before your AI agent pays

[![Fidem MCP connector](https://glama.ai/mcp/connectors/com.fidemcheck/fidem/badges/score.svg)](https://glama.ai/mcp/connectors/com.fidemcheck/fidem)

A free, remote MCP server that tells an AI agent **who is behind an online shop** before it buys. No install, no API key.

```
https://fidemcheck.com/mcp
```

Two tools with the same data: `check_shop(domain)`, with English field names, and the original `consultar_tienda(dominio)`, with Spanish field names. Each takes a shop domain and returns facts, each with its source and date:

| Fact | Source |
|---|---|
| Whether the shop publishes a signed verification file and the signature is valid | [MVF open standard](https://github.com/fidemcheck/mvf-spec), Ed25519 |
| Which company the site claims to be and whether it is in the official register | VIES (EU), Companies House (UK) |
| How long the domain has existed | RDAP |
| First archived copy of the site | Internet Archive |
| The TLS certificate, and the organisation it names if it is OV/EV | The site itself |
| The return window the shop promises, with the sentence it comes from | The site itself |
| Whether the domain is on an open list of active phishing sites | Phishing.Database |
| Whether the shop's `robots.txt` lets AI agents in (ChatGPT, Claude, Perplexity), and which ones it blocks | The site's `robots.txt` |

It does not rate products, deliveries or service, and it never turns a missing fact into an accusation: **an unverified shop is not a fraudulent shop.**

## Connect it

**Claude (web, desktop and mobile):** Fidem is in [Claude's connector directory](https://claude.ai/directory/connectors/fidem). Open it and press Connect.

**ChatGPT:** Plugins, then Add, then "Add custom MCP server". Name: Fidem. URL: `https://fidemcheck.com/mcp?lang=en`. Authentication: none. Step by step: [check a shop from ChatGPT, Claude or Grok](https://fidemcheck.com/check-online-shop-chatgpt-claude.html).

**Grok and Grok Bot:** grok.com/connectors, then New Connector, then Custom, and paste `https://fidemcheck.com/mcp?lang=en`. No sign-in. For a Bot that buys for you, ask it to connect the same address and to check each new shop with Fidem before it pays.

`?lang=en` serves only `check_shop`, without the Spanish copy of the tool. Use it in chat assistants.

**Claude Desktop, Claude Code, Cursor, Windsurf and any client that reads `mcpServers`:**

```json
{
  "mcpServers": {
    "fidem": { "url": "https://fidemcheck.com/mcp" }
  }
}
```

**Cline** (`cline_mcp_settings.json`, see [llms-install.md](llms-install.md)):

```json
{
  "mcpServers": {
    "fidem": { "type": "streamableHttp", "url": "https://fidemcheck.com/mcp", "disabled": false, "autoApprove": ["check_shop"] }
  }
}
```

**VS Code** (`.vscode/mcp.json`):

```json
{
  "servers": {
    "fidem": { "type": "http", "url": "https://fidemcheck.com/mcp" }
  }
}
```

**Claude Code from the terminal:**

```
claude mcp add --transport http fidem https://fidemcheck.com/mcp
```

**Claude Code plugin** (the MCP server plus both skills below):

```
/plugin marketplace add fidemcheck/fidem-mcp
/plugin install fidem@fidem
```

**Agent Skills** for Claude, Codex, Cursor, Gemini CLI and other agents that read `SKILL.md`:

```
npx skills add fidemcheck/fidem-mcp
```

- [`check-shop-before-paying`](plugin/skills/check-shop-before-paying/SKILL.md): when a user asks whether a shop is legit, or before the agent pays, look it up and tell the user what it found, without calling a shop fraudulent for a missing fact.
- [`add-merchant-check`](plugin/skills/add-merchant-check/SKILL.md): for coding agents. Picks the right package for the stack (x402, MPP, AI SDK, LangChain, OpenAI Agents, CrewAI, MCP or HTTP) and wires the check in before the payment step.

**No MCP? Call the API.** Same answer as JSON, described in [OpenAPI 3.1](https://fidemcheck.com/openapi.json):

```
curl "https://fidemcheck.com/api/v1/shop?domain=shop.example"
```

## Packages

If you would rather call it as a tool than connect the MCP server, the same check comes as a package. All of them wait on their own while the first lookup of a new domain is still running, so the agent never acts on a partial answer.

- **Vercel AI SDK:** [`@fidemcheck/ai-sdk`](https://www.npmjs.com/package/@fidemcheck/ai-sdk) ([source](packages/ai-sdk)), with `checkShop()`, `fidemCheck()` and `isVerified()`.
- **LangChain:** [`langchain-fidem`](https://pypi.org/project/langchain-fidem/) ([source](packages/langchain-fidem)), with `FidemCheckShop`, `fidem_check()` and `is_verified()`.
- **OpenAI Agents SDK:** [`openai-agents-fidem`](https://pypi.org/project/openai-agents-fidem/) ([source](packages/openai-agents-fidem)).
- **CrewAI:** [`crewai-fidem`](https://pypi.org/project/crewai-fidem/) ([source](packages/crewai-fidem)), with `FidemCheckShopTool`.

Install them with `npm install @fidemcheck/ai-sdk ai zod`, `pip install langchain-fidem`, `pip install openai-agents-fidem` or `pip install crewai-fidem`.

Since 0.2.0 every package can also verify Fidem's signed merchant-identity claim (UCP signal `com.fidemcheck.merchant_identity`) before an agent pays: `verifyMerchantIdentity()` in JavaScript, `verify_merchant_identity()` in Python. It checks the Ed25519 signature against Fidem's published keys and returns `identity_ok`, `escalate` or `block`. The claim says which company operates the domain, not who may receive the money. Spec: [mvf-spec/ucp](https://github.com/fidemcheck/mvf-spec/tree/main/ucp).

## Signed receipts with an API key

The MCP server and `/api/v1/shop` stay free without a key. With a key, every complete answer carries a `receipt`: a compact JWS (EdDSA over RFC 8785) that proves what Fidem answered, to which account and when, tied to the whole answer by its SHA-256. Keep it for disputes and audits. The receipt key is published at `https://fidemcheck.com/.well-known/fidem-receipts-jwks.json`, separate from the keys that sign shop verifications.

```
curl -H "Authorization: Bearer $FIDEM_API_KEY" "https://fidemcheck.com/api/v1/shop?domain=tienda-demo.fidemcheck.com"
```

In MCP clients that take headers for a remote server, add `"headers": { "Authorization": "Bearer fk_..." }` next to the `url`, and `check_shop` answers carry the receipt too.

Since 0.2.1 the packages send `FIDEM_API_KEY` when it is set and check receipts with `verifyReceipt()` / `verify_receipt()`. `GET /api/v1/receipts?month=YYYY-MM` returns the month's receipts, and `POST /api/v1/account/webhook` sends you a signed event when a merchant you checked is revoked or its verification expires.

500 signed checks a month are free per key, then 100 EUR a month per block of 5,000. Get a key: [fidemcheck.com/agents-pricing.html](https://fidemcheck.com/agents-pricing.html).

## Examples and framework guides

- [examples/check_shop.py](examples/check_shop.py): a minimal Python agent tool.
- [examples/browser_use_checkout_guard.py](examples/browser_use_checkout_guard.py): Browser Use 1.0. Checks the shop before the agent starts; a verified identity clears that check only, and payee, amount and limit are confirmed before the pay click.
- [examples/x402-before-pay](examples/x402-before-pay) (also on npm as [`@fidemcheck/x402-guard`](packages/x402-guard), and for the Python client on PyPI as [`fidem-x402`](packages/fidem-x402)): x402 client hook (`onBeforePaymentCreation`) that looks up the paid resource's domain and aborts payment creation unless the seller is verified. One file, no dependencies, tested against the official `@x402/core` client.
- [packages/mppx-guard](packages/mppx-guard) (on npm as [`@fidemcheck/mppx-guard`](https://www.npmjs.com/package/@fidemcheck/mppx-guard)): fetch for the Machine Payments Protocol client `mppx`. On a 402 it looks up the domain that answered and stops before a credential is created unless the seller is verified. No dependencies, tested against `mppx` 0.22.7.
- [examples/mpp-before-pay](examples/mpp-before-pay): hook-based variant of the MPP check, for code that would rather get the unpaid 402 back than an error. `onChallengeReceived` records the request and response domains (never the server-written realm) and `onChallenge` declines unless the seller is verified, so mppx pays nothing and returns the 402. One file, no dependencies, tested with mppx 0.22.7.
- [examples/haystack-check-before-pay](examples/haystack-check-before-pay): Haystack `Agent` with Fidem loaded through `MCPTool` and a payment tool that refuses unless the shop's identity is verified. Tested against the live MCP server with a scripted generator (no LLM key).
- [examples/agent_guard_merchant_identity.py](examples/agent_guard_merchant_identity.py): Fidem's signed merchant-identity claim in front of [AlgoVoi Agent Guard](https://github.com/chopmob-cloud/algovoi-agent-guard)'s human-signed spend mandate. Who runs the shop first, then how much may be paid. Offline with throwaway keys, or `--live` against Fidem production.
- Guides with tested code: [LangChain](https://fidemcheck.com/langchain-check-online-shop.html), [OpenAI Agents SDK](https://fidemcheck.com/openai-agents-sdk-check-online-shop.html), [Vercel AI SDK](https://fidemcheck.com/vercel-ai-sdk-check-online-shop.html).

## What to tell the user

Branch on `decision`. It is the same in the MCP tool, the REST API and the [reference checker](https://github.com/fidemcheck/mvf-spec).

| `decision` | What it means | What the agent should do |
|---|---|---|
| `verified` | The shop proved control of the domain and the company was matched in the official register. The only value where `identity_verified` is `true`. `mvf_file.representation_proven` says whether it also proved it represents the company | Identity check cleared. It says who runs the shop, not who receives the money: still check the payee, the amount and your spending limits, and get any required approval |
| `domain_proven` | Domain control proven. No signed verification yet, and representation of the company not verified | Show the user the facts and ask |
| `in_review` | The shop proved the domain and its company is being checked | Show the facts and ask |
| `not_verified` | No verification. Most shops have none yet, so this is not a sign of fraud | Show the facts and ask |
| `revoked`, `expired`, `invalid_file` | A verification existed and no longer holds | Ask, and say why |
| `fictitious_demo` | Fidem's own example shop | Never pay |
| `no_data` | The check could not finish | Ask |

If `phishing_lists.code` is `listed`, the domain is on an open list of active phishing sites. Do not pay.

If `lookalike_name.code` is `contains_other_brand`, the domain is a much older website's name plus a word such as `sale`, `outlet` or `us` (for example a domain registered this year named after a brand whose own site dates from 2009). Ask the user to confirm on `lookalike_name.other_domain` that the shop is theirs before paying.

The first lookup of a domain Fidem has never seen answers within about 7 seconds. If the full check is still running you get `lookup_status: "in_progress"` and `retry_after_seconds: 15`, and the next call returns the full answer from cache.

## Limits, measured

On 24 November 2026 we ran 1,000 shops from 14 countries through the same check and published the results, including what fails: [what an AI agent can know about an online shop](https://fidemcheck.com/what-ai-agents-can-know-about-a-shop.html). The raw data for all 1,000 shops is open (CSV, CC BY 4.0): [fidemcheck/agent-shop-dataset](https://github.com/fidemcheck/agent-shop-dataset).

Update, 4 December 2026: with 3,388 shops checked, only 38% name a company that an official register or an OV/EV certificate confirms. [Full table](https://fidemcheck.com/can-ai-agents-tell-who-runs-a-shop.html). Every shop with company backing has a public page: [fidemcheck.com/tiendas/](https://fidemcheck.com/tiendas/).

Without a key: 50 lookups a day per connection, API and MCP together. A free key gives 500 signed lookups a month: [fidemcheck.com/agents-pricing](https://fidemcheck.com/agents-pricing.html).

## For shops

Shops can prove who runs them by publishing a signed file. Verification is free for every shop: [fidemcheck.com/for-shops](https://fidemcheck.com/for-shops.html). Every shop also has a public page with what an agent sees of it today, for example `https://fidemcheck.com/v/<domain>`.

## Registry

Listed in the official MCP Registry as `com.fidemcheck/fidem`.
