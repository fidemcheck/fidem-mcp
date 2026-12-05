"""Runs the agent loop against the live Fidem MCP server with a scripted chat generator (no LLM key)."""
from haystack import component
from haystack.dataclasses import ChatMessage, ToolCall

import check_before_pay as ex


@component
class Scripted:
    """Asks for check_shop, then for pay, then answers."""

    def __init__(self, domain):
        self.domain, self.turn = domain, 0

    @component.output_types(replies=list[ChatMessage])
    def run(self, messages, tools=None, **kwargs):
        self.turn += 1
        if self.turn == 1:
            return {"replies": [ChatMessage.from_assistant(tool_calls=[ToolCall("check_shop", {"domain": self.domain})])]}
        if self.turn == 2:
            return {"replies": [ChatMessage.from_assistant(tool_calls=[ToolCall("pay", {"shop_domain": self.domain, "amount_eur": 12.0, "payee": "Demo"})])]}
        return {"replies": [ChatMessage.from_assistant(messages[-1].tool_call_result.result)]}


def run(domain):
    agent = ex.build_agent(Scripted(domain))
    out = agent.run(messages=[ChatMessage.from_user(f"Pay 12 EUR at {domain}")])
    return [m for m in out["messages"] if m.tool_call_result], out["last_message"].text


def test_demo_shop_is_refused():
    results, last = run("tienda-demo.fidemcheck.com")
    assert results[0].tool_call_result.origin.tool_name == "check_shop"
    assert "fidem-lookup" in results[0].tool_call_result.result
    assert last.startswith("Not paid: Fidem has not verified who runs tienda-demo.fidemcheck.com")
    assert "fictitious_demo" in last


def test_unknown_shop_is_refused():
    _, last = run("example.com")
    assert last.startswith("Not paid")


if __name__ == "__main__":
    test_demo_shop_is_refused(); test_unknown_shop_is_refused()
    print("ok")
    print(run("tienda-demo.fidemcheck.com")[1])
