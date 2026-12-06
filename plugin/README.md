# Fidem plugin

Check who runs an online shop before your agent pays: the company behind the domain in official registers, domain age, open phishing lists, names copied from older sites and the return window. Free, no API key.

- MCP server: `https://fidemcheck.com/mcp?lang=en` (tool `check_shop`).
- Skill `check-shop-before-paying`: look a shop up when a user asks whether it is legit, or before paying, and tell the user what was found without calling a shop fraudulent for a missing fact.
- Skill `add-merchant-check`: for coding agents. Picks the right package for the stack (x402, MPP, AI SDK, LangChain, OpenAI Agents, CrewAI, MCP or HTTP) and wires the check in before the payment step.

Only the shop's domain is sent to Fidem. More: [fidemcheck.com/for-agents](https://fidemcheck.com/for-agents.html).
