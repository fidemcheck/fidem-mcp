# Installing the Fidem MCP server (for AI coding agents such as Cline)

Fidem is a **remote** MCP server. There is nothing to clone, build or install, and it needs no API key or environment variable.

- Endpoint: `https://fidemcheck.com/mcp`
- Transport: Streamable HTTP
- Authentication: none (anonymous use is limited to 50 lookups a day per IP; a free key raises it, see the README)

## Cline

Add this entry to `cline_mcp_settings.json` (MCP Servers, then Configure MCP Servers):

```json
{
  "mcpServers": {
    "fidem": {
      "type": "streamableHttp",
      "url": "https://fidemcheck.com/mcp",
      "disabled": false,
      "autoApprove": ["check_shop"]
    }
  }
}
```

`check_shop` only reads public facts and never moves money, so it is safe to auto-approve. Remove it from `autoApprove` if you prefer to confirm each call.

## Other clients that read `mcpServers`

```json
{
  "mcpServers": {
    "fidem": { "url": "https://fidemcheck.com/mcp" }
  }
}
```

## Check that it works

Ask the agent: "Use Fidem to check tienda-demo.fidemcheck.com". It should call `check_shop` and answer that the domain is Fidem's fictitious demo shop, with sources and dates for each fact.

## Tools

- `check_shop(domain)`: English field names. Returns who is behind an online shop (official register, domain age, TLS certificate, return window, phishing lists, AI agent access in robots.txt), each fact with its source and date.
- `consultar_tienda(dominio)`: the same data with Spanish field names.

Add `?lang=en` to the URL (`https://fidemcheck.com/mcp?lang=en`) to expose only `check_shop`.
