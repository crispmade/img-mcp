# CrispMade Img — Official MCP Server

Zero-dependency [Model Context Protocol (MCP)](https://modelcontextprotocol.io) server for **[CrispMade Img](https://img.crispmade.com)** — a pay-as-you-go dynamic Open Graph image, KPI digest, changelog, and certificate rendering API.

Give AI coding agents and assistants (`Claude Desktop`, `Claude Code`, `Cursor`, `VS Code`, `Windsurf`, `Codex`) direct access to inspect built-in templates, generate HMAC-SHA256 edge-cached Signed URLs locally, render crisp PNG/SVG cards in under 100ms, and monitor live gateway status.

- **Zero runtime dependencies** — pure Node.js 18+ ESM, starts instantly over `stdio`
- **Keyless discovery** — `list_templates` and `check_status` work with no API key
- **Zero-repeat-billing Signed URLs** — `build_signed_url` signs locally (0 credits); first crawl caches at the global edge so repeat views cost 0 credits
- **No monthly subscriptions** — 50 free test credits on signup, then one-time packs starting at `$9` for 5,000 non-expiring renders

---

## Quick Start

1. *(Optional for rendering & signed URLs)* Grab a free 50-credit API key and signing secret at **[img.crispmade.com/#signup](https://img.crispmade.com/#signup)**.
2. Add the server to your MCP client using `npx -y github:crispmade/img-mcp` (Node.js 18+ required):

### Claude Desktop / Cursor / Windsurf

```json
{
  "mcpServers": {
    "crispmade-img": {
      "command": "npx",
      "args": ["-y", "github:crispmade/img-mcp"],
      "env": {
        "CRISPMADE_API_KEY": "cm_live_your_key",
        "CRISPMADE_PUBLIC_ID": "pub_your_public_id",
        "CRISPMADE_SIGNING_SECRET": "cms_your_signing_secret"
      }
    }
  }
}
```

### Claude Code

```bash
claude mcp add crispmade-img \
  -e CRISPMADE_API_KEY=cm_live_your_key \
  -e CRISPMADE_PUBLIC_ID=pub_your_public_id \
  -e CRISPMADE_SIGNING_SECRET=cms_your_signing_secret \
  -- npx -y github:crispmade/img-mcp
```

### VS Code (`.vscode/mcp.json`)

```json
{
  "servers": {
    "crispmade-img": {
      "type": "stdio",
      "command": "npx",
      "args": ["-y", "github:crispmade/img-mcp"],
      "env": {
        "CRISPMADE_API_KEY": "${input:crispmade_api_key}",
        "CRISPMADE_PUBLIC_ID": "${input:crispmade_public_id}",
        "CRISPMADE_SIGNING_SECRET": "${input:crispmade_signing_secret}"
      }
    }
  }
}
```

> Want to test without creating an account first? Omit the `env` block — `list_templates`, `check_status`, and the `crispmade://templates` resource work immediately with zero credentials.

---

## Available Tools

| Tool | Auth Required | Description |
| --- | --- | --- |
| `list_templates` | No | Fetch all 13 built-in templates (`og-dark`, `og-light`, `saas-kpi`, `promo-dark`, `quote-editorial`, `changelog`, `certificate`, `product-launch`, `github-repo`, `event-cover`, `blog-author-og`, `product-card`, `testimonial-card`) with fields and sample values. Supports optional `category` or `template_id` filtering. |
| `check_status` | No | Probe live operational status and latency via `GET /v1/status`. |
| `build_signed_url` | `CRISPMADE_PUBLIC_ID` + `CRISPMADE_SIGNING_SECRET` | Locally sign an edge-cached `GET /v1/img/:template?...&sig=...` URL (0 credits locally). Optionally returns ready-to-paste Open Graph `<meta>` and `<img>` tags. |
| `render_image` | `CRISPMADE_API_KEY` | Synchronously render a PNG or SVG from a built-in template or safe inline HTML/CSS (`POST /v1/render`). Supports `return_mode`: `"url"` (default immutable CDN URL), `"inline"` (returns image content directly to the client), or `"file"` (writes to local disk). Failed renders deduct 0 credits. |
| `get_account` | `CRISPMADE_API_KEY` | Check remaining credit balance, total renders, and recent ledger entries (signing secrets are automatically redacted). |

## Resources

- `crispmade://templates` — Live JSON catalog of built-in templates, fields, and sample payloads.

---

## Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `CRISPMADE_API_KEY` | For `render_image`, `get_account` | Bearer API key (`cm_live_...`) |
| `CRISPMADE_PUBLIC_ID` | For `build_signed_url` | Public key ID (`pub_...`) |
| `CRISPMADE_SIGNING_SECRET` | For `build_signed_url` | HMAC-SHA256 signing secret (`cms_...`) |
| `CRISPMADE_API_ORIGIN` | No | Override API base URL (default: `https://img.crispmade.com`) |

---

## Local Development & Tests

```bash
git clone https://github.com/crispmade/img-mcp.git
cd img-mcp
npm test
```

## Links

- Live Playground: https://img.crispmade.com/#playground
- API Documentation: https://img.crispmade.com/docs
- Official Code Examples (Node / Next.js / Python / Go / cURL): https://github.com/crispmade/img-examples
- Live System Status: https://img.crispmade.com/status
- CrispMade Studio: https://crispmade.com
- Support: support@crispmade.com

## License

MIT © 2026 CrispMade Studio
