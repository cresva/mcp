# Cresva MCP server

[![Cresva MCP connector](https://glama.ai/mcp/connectors/ai.cresva/cresva/badges/score.svg)](https://glama.ai/mcp/connectors/ai.cresva/cresva)

Cresva connects AI assistants to your ecommerce brands: ad campaigns on Meta Ads, Google Ads, TikTok Ads and Microsoft Ads, profit against net sales, stored forecasts, anomalies, budget pacing, approvals, and each brand's public product catalogue.

It is a hosted, remote MCP server. There is nothing to install or run.

| | |
|---|---|
| Endpoint | `https://cresva.ai/mcp` |
| Transport | Streamable HTTP |
| Authentication | OAuth 2.1 (sign in with your Cresva account) |
| Registry name | `ai.cresva/cresva` |
| Website | https://cresva.ai |
| Documentation | https://docs.cresva.ai/docs/mcp |

You need a Cresva account with at least one brand connected. The assistant can only see the brands you tick on the consent screen.

## Tools

The connector offers 17 tools. Every tool except `propose_budget_change` is read only.

### Ad performance (permission: "Read your ad performance")

| Tool | What it does |
|---|---|
| `list_brands` | Lists the brands on the connected account with time zone, currency, connected ad platforms, status and last sync. Every other ad tool takes a brand id from here. |
| `list_campaigns` | Lists campaigns that delivered in a date window, with id, name, platform, spend and last delivery date, ordered by spend. |
| `get_campaign_metrics` | The one read of ad performance: spend, revenue, ROAS, CPA, CPC, CPM, CTR, CVR and more, by period, level, breakdown or time grain, with period comparisons and per-campaign contribution to a change. |
| `compare_campaigns` | Puts two to ten campaigns, ad sets or ads side by side on the named metrics over one date range. |
| `detect_anomalies` | Finds unexpected changes (CPA spikes, ROAS drops, spend surges, conversion dips) of at least 2.5 standard deviations against the brand's own recent baseline. |
| `get_pacing_status` | Reports whether a brand is on track to spend its monthly budget, with a projected end-of-month figure and any account or campaign pacing over or under target. |
| `forecast_performance` | Returns the forecast Cresva has already stored for net sales, ad spend or store orders, with its range and coverage level. |
| `get_profit` | Reports contribution margin, gross profit, ad spend against net sales, break-even ROAS and CPA, and which products lose money at their current price. |
| `get_memory` | Returns what Cresva has learned about a brand over time: recurring patterns, past decisions and how they turned out, and recent questions. |
| `list_approvals` | Lists actions Cresva's agents have proposed and are waiting on a person to approve, plus recently decided actions and their outcome. Nothing can be approved through the connector. |

### Proposals (permission: "Propose changes for you to approve", off unless you grant it)

| Tool | What it does |
|---|---|
| `propose_budget_change` | Creates a proposal to set one Google campaign's daily budget, for a person to approve in Cresva. It does not change the ad account and cannot approve or run anything. Supports `dry_run`. |

### Public storefront (permission: "Read your public storefront")

| Tool | What it does |
|---|---|
| `discover_storefront` | Reads what a brand publishes for AI shopping agents: what its storefront supports, its currencies, languages and rate limits. |
| `search_products` | Searches a brand's public catalogue with a shopper's words, with an optional category and price cap. |
| `list_products` | Pages through a brand's public catalogue with price, currency and availability. |
| `get_product` | Returns one product in full: price, availability, description, attributes, images and any review summary. |
| `compare_products` | Puts two to five products from the same brand side by side. |
| `get_trust_score` | Reads the trust signals a storefront publishes about itself: a score out of 100, a tier and its components. |

## Authentication

The server uses OAuth 2.1 with PKCE (S256). An unauthenticated request to `https://cresva.ai/mcp` answers `401` with a `WWW-Authenticate` header pointing at the protected resource metadata, so MCP clients discover sign-in on their own:

- Protected resource metadata: https://cresva.ai/.well-known/oauth-protected-resource/mcp
- Authorization server metadata: https://cresva.ai/.well-known/oauth-authorization-server

How a client gets a client id:

- **Client ID Metadata Documents.** Claude and ChatGPT identify themselves with an https client id that serves their metadata, so they need no registration. Cresva reads these documents only from Anthropic's and OpenAI's hosts (claude.ai, claude.com, anthropic.com, chatgpt.com, openai.com).
- **Dynamic client registration** at `https://cresva.ai/api/oauth/register` for every other client (Cursor, VS Code, Windsurf, Claude Code, Codex and others).

Scopes the connector asks for:

| Scope | Shown as | Default |
|---|---|---|
| `read:marketing` | Read your ad performance | on |
| `read:commerce` | Read your public storefront | on |
| `write:proposals` | Propose changes for you to approve | off |

You choose the brands and permissions on Cresva's consent screen. If a tool needs a permission you did not grant, the server answers with a step-up challenge (`403 insufficient_scope`) so your client can ask you again.

## Setup

Every client below connects to the same URL, `https://cresva.ai/mcp`, and signs you in with OAuth the first time a tool is used. Each section says whether it was tested here and how. "Tested" means the client accepted the configuration and reached the server's OAuth challenge; no section was tested through a completed sign-in.

What every client can rely on (tested 2026-11-27): an unauthenticated MCP `initialize` request to `https://cresva.ai/mcp` answers `401` with `WWW-Authenticate: Bearer resource_metadata="https://cresva.ai/.well-known/oauth-protected-resource/mcp"`, and both metadata documents answer `200`.

### Claude (claude.ai and Claude Desktop)

1. Open **Customize > Connectors** and choose **+ Add**, then **Add custom connector**.
2. Name: `Cresva`. URL: `https://cresva.ai/mcp`.
3. Continue, sign in to Cresva, tick the brands and permissions, and add the connector.

On Team and Enterprise plans an Owner adds it first under **Organization settings > Connectors**, then members connect it from **Customize > Connectors**. Free plans allow one custom connector.

Not tested here: adding a connector needs a signed-in Claude account, and no account was signed in for this.

### ChatGPT

1. In ChatGPT on the web, open **Plugins**, choose **+**, then **Add custom MCP server**.
2. Name: `Cresva`. Under Connection, enter `https://cresva.ai/mcp`.
3. Choose OAuth, acknowledge the risk notice, create it, and complete the Cresva sign-in.

OpenAI's help article says custom MCP servers are available to Business and Enterprise/Edu workspaces, that Pro users can connect them with read and fetch permissions, and that this is web only.

Not tested here: needs a signed-in ChatGPT account on an eligible plan.

### Claude Code

```bash
claude mcp add --transport http cresva https://cresva.ai/mcp
```

Then run `/mcp` inside Claude Code (or `claude mcp login cresva`) to sign in. To share it with a project, add `--scope project`, which writes the `.mcp.json` in this repository's format:

```json
{
  "mcpServers": {
    "cresva": {
      "type": "http",
      "url": "https://cresva.ai/mcp"
    }
  }
}
```

Tested 2026-11-27: `claude mcp add` in a throwaway config directory, then `claude mcp list` reported `cresva: https://cresva.ai/mcp (HTTP) - ! Needs authentication`, and `claude mcp get cresva` read this repository's `.mcp.json` as a project server. Sign-in was not completed.

### Cursor

Add to `~/.cursor/mcp.json` (all projects) or `.cursor/mcp.json` (one project):

```json
{
  "mcpServers": {
    "cresva": {
      "url": "https://cresva.ai/mcp"
    }
  }
}
```

Or install with Cursor's install link:

```
cursor://anysphere.cursor-deeplink/mcp/install?name=cresva&config=eyJ1cmwiOiJodHRwczovL2NyZXN2YS5haS9tY3AifQ==
```

Cursor opens the Cresva sign-in when the server first needs it.

Not tested here: Cursor is not installed on the machine this was written on.

### VS Code (GitHub Copilot)

Add to `.vscode/mcp.json` in a workspace, or run **MCP: Add Server** from the Command Palette, choose HTTP and enter the URL:

```json
{
  "servers": {
    "cresva": {
      "type": "http",
      "url": "https://cresva.ai/mcp"
    }
  }
}
```

VS Code opens the Cresva sign-in in your browser on first connection. Your organisation's Copilot policy can turn MCP servers off.

Not tested here: VS Code is not installed on the machine this was written on.

### Windsurf

Open Cascade's MCP settings and choose to edit the MCP config file (`mcp_config.json`), then add:

```json
{
  "mcpServers": {
    "cresva": {
      "serverUrl": "https://cresva.ai/mcp"
    }
  }
}
```

Windsurf supports OAuth for remote Streamable HTTP servers. On Team and Enterprise plans an admin may need to allow the server first.

Not tested here: Windsurf is not installed on the machine this was written on.

### Codex (OpenAI Codex CLI)

Add to `~/.codex/config.toml`:

```toml
[mcp_servers.cresva]
url = "https://cresva.ai/mcp"
```

Then sign in:

```bash
codex mcp login cresva
```

Not tested here: the Codex CLI is not installed on the machine this was written on.

### Perplexity

1. Open **Plugins** in the sidebar, then **Add custom**, then **Add MCP connector** (on the Mac app: **Add custom > Connector > Add MCP connector**).
2. Name: `Cresva`. MCP server URL: `https://cresva.ai/mcp`.
3. Under Advanced, set Transport to **Streamable HTTP** and Authentication to **OAuth**, acknowledge the risk notice, and add it.

In an organisation, members can add custom connectors only when an admin has turned on "Allow members to add custom connectors".

Not tested here: needs a signed-in Perplexity account.

### Grok

1. Go to `grok.com/connectors`.
2. Choose **New Connector**, then **Custom**.
3. Enter `https://cresva.ai/mcp` and complete the Cresva sign-in.

xAI's documentation says custom connectors take an MCP URL and "any required authentication" but does not say OAuth is supported for custom connectors, so whether the sign-in completes is unconfirmed.

Not tested here: needs a signed-in Grok account.

## Running it locally instead

Cresva also publishes a local stdio server on npm, `cresva-mcp-server`, which uses an API key (`CRESVA_API_KEY`) instead of OAuth. See its page on npm for setup. This repository describes the hosted server.

## Support

Help: https://cresva.ai/help. Security reports: https://cresva.ai/security/disclosure.
