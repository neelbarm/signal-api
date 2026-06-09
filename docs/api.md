# External API & MCP Server

Signal exposes its lead-scraping and enrichment engine two ways for external
integration (e.g. plugging into a larger CRM):

1. **REST API** under `/api/v1/*` — for CRMs and backend services.
2. **MCP server** at `/api/mcp` — for AI agents (Claude Desktop, Cursor, custom
   agents) over the Model Context Protocol.

Both are authenticated by API key and share the same underlying logic
(`src/lib/api/handlers.ts`), so they never drift. Neither requires a Clerk
session, a campaign, or pre-existing database rows — you pass a company
name/domain or a LinkedIn URL and get JSON back.

---

## Authentication

Every request needs a bearer token:

```
Authorization: Bearer <api_key>
```

There are two kinds of key:

| Kind                 | Where it lives           | Use for                                                      |
| -------------------- | ------------------------ | ------------------------------------------------------------ |
| **Master key**       | `MASTER_API_KEY` env var | Quick testing; single break-glass key                        |
| **Per-customer key** | `api_keys` table         | Production; one key per CRM/customer, individually revocable |

### Setup

1. Run the migration that creates the `api_keys` table:
   ```bash
   supabase db push        # or apply supabase/migrations/20260601000000_api_keys.sql
   ```
2. (Optional, for instant testing) set a master key in `.env.local`:
   ```
   MASTER_API_KEY=sk_test_pick_something_long_and_random
   MASTER_API_KEY_USER_ID=user_xxx   # Clerk user id the key acts as
   ```
3. Create per-customer keys (recommended for real use):
   ```bash
   node scripts/create-api-key.mjs --user user_xxx --name "Acme CRM prod"
   ```
   The plaintext key is printed **once** — only its SHA-256 hash is stored.
   Revoke a key by setting `revoked_at` on its row.

> The `user_id` on a key scopes any per-user data access the API performs.
> Issue one key per customer/tenant.

---

## REST API

Base URL: `https://<your-host>/api/v1`. All bodies are JSON. All responses are
JSON. Errors come back as `{ "error": "..." }` with a 4xx/5xx status.

### `POST /api/v1/leads/search`

Find contacts at a company (website team pages + LLM-verified LinkedIn search).

```json
{
  "companyName": "Acme Inc",
  "domain": "acme.com",
  "titles": ["CTO", "VP Engineering"],
  "maxTitles": 5
}
```

Response:

```json
{
  "companyName": "Acme Inc",
  "contacts": [
    {
      "name": "Jane Doe",
      "title": "CTO",
      "linkedinUrl": "https://linkedin.com/in/janedoe",
      "email": "jane@acme.com",
      "source": "website"
    }
  ]
}
```

### `POST /api/v1/leads/enrich`

Enrich one person (LinkedIn profile + posts, Twitter/X, web mentions).

```json
{
  "name": "Jane Doe",
  "linkedinUrl": "https://linkedin.com/in/janedoe",
  "twitterUrl": "https://x.com/janedoe",
  "companyName": "Acme Inc",
  "title": "CTO"
}
```

### `POST /api/v1/companies/enrich`

Enrich a company (website extraction + product/funding/executive web signals).

```json
{ "name": "Acme Inc", "domain": "acme.com" }
```

### `POST /api/v1/email/find`

Guess a work email. Prefers the org's learned pattern, else ranked common
patterns, plus an MX check.

```json
{ "name": "Jane Doe", "domain": "acme.com" }
```

Response:

```json
{
  "name": "Jane Doe",
  "domain": "acme.com",
  "mxValid": true,
  "bestGuess": "jane.doe@acme.com",
  "candidates": [
    {
      "email": "jane.doe@acme.com",
      "pattern": "{first}.{last}",
      "source": "learned"
    }
  ]
}
```

### `GET /api/v1/signals`

List available intent signals.

```json
{
  "signals": [
    {
      "slug": "hiring-activity",
      "name": "Hiring Activity",
      "description": "...",
      "category": "hiring",
      "executionType": "browser_script"
    }
  ]
}
```

### `POST /api/v1/signals/run`

Run one intent signal against a company.

```json
{ "slug": "hiring-activity", "companyName": "Acme Inc", "domain": "acme.com" }
```

Response is the structured `SignalOutput` (`found`, `summary`, `evidence[]`,
`data`, `diff?`, `confidence`).

### curl example

```bash
curl -s https://your-host/api/v1/leads/search \
  -H "Authorization: Bearer $SIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"companyName":"Acme Inc","domain":"acme.com","titles":["CTO"]}'
```

---

## MCP Server

Endpoint: `https://<your-host>/api/mcp` — JSON-RPC 2.0 over the Streamable HTTP
transport. Same bearer-token auth as the REST API.

### Tools

| Tool             | Maps to                         |
| ---------------- | ------------------------------- |
| `search_leads`   | `POST /api/v1/leads/search`     |
| `enrich_contact` | `POST /api/v1/leads/enrich`     |
| `enrich_company` | `POST /api/v1/companies/enrich` |
| `find_email`     | `POST /api/v1/email/find`       |
| `list_signals`   | `GET /api/v1/signals`           |
| `run_signal`     | `POST /api/v1/signals/run`      |

### Connecting from Claude Desktop / Cursor

Add an HTTP MCP server pointing at the endpoint with an Authorization header.
Example (`claude_desktop_config.json` style):

```json
{
  "mcpServers": {
    "signal": {
      "url": "https://your-host/api/mcp",
      "headers": { "Authorization": "Bearer sk_live_xxx" }
    }
  }
}
```

### Smoke test with curl

```bash
# initialize
curl -s https://your-host/api/mcp \
  -H "Authorization: Bearer $SIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}'

# list tools
curl -s https://your-host/api/mcp \
  -H "Authorization: Bearer $SIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":2,"method":"tools/list"}'

# call a tool
curl -s https://your-host/api/mcp \
  -H "Authorization: Bearer $SIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"find_email","arguments":{"name":"Jane Doe","domain":"acme.com"}}}'
```

---

## Notes & limits

- **Cost.** `search_leads`, the enrich endpoints, and `run_signal` spend on Exa
  / Apify / Browserbase / Claude. Each call is attributed in the `api_usage`
  table (action labels are prefixed `API:`). `maxTitles` caps LinkedIn search
  fan-out.
- **Statelessness.** These endpoints do not write contacts into campaigns —
  they return data for the caller to store in their own CRM. (The in-app routes
  under `src/app/api/{find-contacts,enrich,...}` are the campaign-writing
  versions.)
- **Implementation.** Auth: `src/lib/api/auth.ts`. Shared logic:
  `src/lib/api/handlers.ts`. REST routes: `src/app/api/v1/**`. MCP:
  `src/app/api/mcp/route.ts` + `src/lib/api/mcp-tools.ts`. Routes are exempted
  from Clerk in `src/proxy.ts`.
