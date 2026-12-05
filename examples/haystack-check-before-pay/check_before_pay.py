"""Check who runs an online shop before a Haystack agent pays.

Fidem's remote MCP server (https://fidemcheck.com/mcp) is loaded with MCPTool, so the
agent can look a shop up, and the payment tool refuses to run unless Fidem returns
`identity_verified: true` for the shop's domain.

A `verified` answer clears the identity check only: it says which company runs the
shop. It does not say who receives the money or that the payment is authorized, so
the payment tool still checks payee, amount and your own limits.

    pip install haystack-ai mcp-haystack
    export OPENAI_API_KEY=...          # or any other Haystack chat generator
    python check_before_pay.py "Buy the 250 g coffee at tienda-demo.fidemcheck.com"

No Fidem key is needed for up to 50 lookups a day; a free key gives 500 a month
(https://fidemcheck.com/for-agents.html).
"""
import json
import sys

from haystack.components.agents import Agent
from haystack.dataclasses import ChatMessage
from haystack.tools import tool
from haystack_integrations.tools.mcp import MCPTool, StreamableHttpServerInfo

FIDEM = StreamableHttpServerInfo(url="https://fidemcheck.com/mcp", timeout=60)
MAX_AMOUNT_EUR = 50.0

check_shop = MCPTool(name="check_shop", server_info=FIDEM)


def fidem_lookup(domain: str) -> dict:
    """Call Fidem through the same MCPTool the agent uses and return the JSON answer."""
    raw = json.loads(check_shop.invoke(domain=domain))
    for part in raw.get("content", []):
        if part.get("type") == "text":
            return json.loads(part["text"])
    raise ValueError("Fidem returned no text content")


@tool
def pay(shop_domain: str, amount_eur: float, payee: str) -> str:
    """Pay an online shop. Refuses unless Fidem has verified who runs the shop.

    :param shop_domain: The shop's domain, for example shop.example.com.
    :param amount_eur: Amount in euros.
    :param payee: Who receives the money, as shown at checkout.
    """
    answer = fidem_lookup(shop_domain)
    if not answer.get("identity_verified"):
        return (f"Not paid: Fidem has not verified who runs {shop_domain} "
                f"(decision: {answer.get('decision')}). {answer.get('notice', '')} Ask the user.")
    if amount_eur > MAX_AMOUNT_EUR:
        return f"Not paid: {amount_eur} EUR is over the {MAX_AMOUNT_EUR} EUR limit. Ask the user."
    # Identity is cleared. Payee and amount are still yours to check against the checkout.
    return f"Payment of {amount_eur} EUR to {payee} at {shop_domain} sent to your payment provider (demo)."


def build_agent(chat_generator) -> Agent:
    return Agent(
        chat_generator=chat_generator,
        tools=[check_shop, pay],
        system_prompt=(
            "Before paying any online shop, call check_shop with its domain. Only pay when "
            "identity_verified is true, and still confirm the payee and the amount with the user. "
            "An unverified shop is not a fraudulent shop: say what Fidem found and ask."
        ),
    )


if __name__ == "__main__":
    from haystack.components.generators.chat import OpenAIChatGenerator

    agent = build_agent(OpenAIChatGenerator(model="gpt-4o-mini"))
    task = sys.argv[1] if len(sys.argv) > 1 else "Pay 12 EUR at tienda-demo.fidemcheck.com"
    result = agent.run(messages=[ChatMessage.from_user(task)])
    print(result["last_message"].text)
