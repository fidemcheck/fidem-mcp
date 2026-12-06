---
name: add-merchant-check
description: "Add a pre-payment merchant identity check (Fidem) to code where an AI agent buys, checks out or pays: x402 and MPP clients, Vercel AI SDK, LangChain or LangGraph, OpenAI Agents SDK, CrewAI, MCP clients or plain HTTP. Use when building or reviewing a shopping, checkout or payment agent, or when the user asks how their agent can know who runs a shop or seller before paying."
---

# Add a merchant check before your agent pays

An agent that can pay needs to know who runs the website it is paying. Fidem looks up a domain and returns facts with sources: the company behind it in official registers (EU VIES, UK Companies House, and the tax ID the site publishes elsewhere), domain age, open phishing lists, names copied from older sites, the return window, and a signed verification if the merchant published one. Free, no key needed to start.

## Pick the integration for the stack

Read the project first (`package.json`, `pyproject.toml`, imports) and use the first one that matches.

| The code uses | Add | Hook point |
|---|---|---|
| x402 client, TypeScript (`@x402/fetch`, `@x402/core`) | `npm i @fidemcheck/x402-guard` | `client.onBeforePaymentCreation(fidemBeforePay())` |
| x402 client, Python (`x402`) | `pip install fidem-x402` | `client.on_before_payment_creation(fidem_before_pay())`, or `fidem_before_pay_sync()` with `x402ClientSync` |
| MPP client (`mppx`) | `npm i @fidemcheck/mppx-guard` | `Mppx.create({ fetch: fidemFetch(), polyfill: false })` and call `mppx.fetch` |
| Vercel AI SDK (`ai`) | `npm i @fidemcheck/ai-sdk ai zod` | `tools: { checkShop: checkShop() }`, or `fidemCheck(domain)` and `isVerified(answer)` in code |
| LangChain or LangGraph | `pip install langchain-fidem` | `FidemCheckShop()` as a tool, or `fidem_check(domain)` and `is_verified(answer)` |
| OpenAI Agents SDK | `pip install openai-agents-fidem` | `tools=[check_shop]` |
| CrewAI | `pip install crewai-fidem` | `FidemCheckShopTool()` |
| Any MCP client | remote server `https://fidemcheck.com/mcp` | tool `check_shop(domain)` |
| Anything else | `GET https://fidemcheck.com/api/v1/shop?domain=<host>` | before the step that pays |

With the MPP guard, keep `polyfill: false`. With the polyfill on, mppx builds its global fetch on the original one and skips the guard, unless you set `globalThis.fetch = fidemFetch()` before `Mppx.create()`.

## Rules for the code you write

1. **Send only the host.** Reduce a URL to its hostname before the lookup. Never send the user, the basket, the amount or any credential.
2. **Check the domain that will be paid.** For x402 that is the paid resource URL, for MPP the URL that answered 402 (never the server-written realm), for a browser checkout the host of the checkout page.
3. **Only `decision == "verified"` (with `identity_verified: true`) clears identity.** It says who runs the domain, not who receives the money. Keep payee, amount, spending limits and human approvals exactly as they were.
4. **Anything else is not fraud.** `not_verified` is what most shops return today. Do not block a user's purchase on it alone: show the facts and ask, or use `mode: 'warn'` and an `allow` list of sellers you already know for automated payments.
5. **Hard stops:** `phishing_lists.code == "listed"` and `decision == "fictitious_demo"`. Treat `lookalike_name.code == "contains_other_brand"` as "ask the user to confirm on `lookalike_name.other_domain`".
6. **New domains:** the first lookup can return `lookup_status: "in_progress"` with `retry_after_seconds`. Wait and ask once more (the packages above already do this). Never decide on a partial answer.
7. **Fail open or closed on purpose.** If Fidem is unreachable (timeout, 5xx, 429), decide explicitly: a human-confirmed purchase can continue with "could not check"; an unattended payment should stop or fall back to the allow list. Use a timeout of about 10 seconds.
8. **Pass the `notice` to the user** when a person confirms the purchase. It is written to be shown as is.

## Test it

- `tienda-demo.fidemcheck.com` is Fidem's fictitious shop: it always returns `fictitious_demo`, so a blocking guard must stop it.
- Any real shop without verification returns `not_verified`: a warn-mode guard must let it through and report it.
- Mock the HTTP call in unit tests; do not hit the live API in CI loops.

## Limits and keys

Without a key: 50 lookups a day per connection, API and MCP together. With `FIDEM_API_KEY` (the packages read it from the environment) every complete answer carries a signed receipt, and the first 500 signed lookups a month are free. Pricing: https://fidemcheck.com/agents-pricing.html

Reference: [OpenAPI 3.1](https://fidemcheck.com/openapi.json), examples in [fidemcheck/fidem-mcp](https://github.com/fidemcheck/fidem-mcp/tree/main/examples).
