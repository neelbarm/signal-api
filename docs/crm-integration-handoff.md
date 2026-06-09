# Signal → CRM Integration: Hand-off Note

**For:** the CRM developer integrating Signal's lead-scraping engine.
**TL;DR:** Signal exposes an HTTP API. Call it with a bearer token; get JSON
back. Full endpoint reference is in [`docs/api.md`](./api.md) — this page is the
orientation.

---

## What Signal is

A lead-scraping and enrichment engine: give it a company (name/domain) or a
person (name + LinkedIn/Twitter), and it returns contacts, enriched profiles,
guessed work emails, and buying-intent "signals" (hiring, funding, exec
changes, etc.). It calls Exa / Apify / Browserbase / Claude under the hood; you
just call Signal.

## Two ways to integrate — you almost certainly want REST

|                             | Use this if…                                                                                                                                                 |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **REST API** (`/api/v1/*`)  | Your CRM calls an HTTP endpoint and stores the JSON. **This is the normal choice for a CRM.**                                                                |
| **MCP server** (`/api/mcp`) | Your CRM has an AI agent/assistant that should call these as native tools (Model Context Protocol). Only relevant if you're doing agentic AI inside the CRM. |

Both are backed by identical logic, so pick based on how your CRM works. The
rest of this note assumes REST.

## What you need to start

1. **Base URL** — where Signal is hosted, e.g. `https://signal.example.com`
   _(to be provided once Signal is deployed)._
2. **API key** — a bearer token, provided to you separately. Send it on every
   request:
   ```
   Authorization: Bearer <api_key>
   ```
   Keep it server-side. Never ship it in browser/front-end code.

## The endpoints (REST)

All are `POST` with a JSON body except the signals list. Full request/response
shapes: [`docs/api.md`](./api.md).

| Endpoint                        | What it does                  | Minimal input                          |
| ------------------------------- | ----------------------------- | -------------------------------------- |
| `POST /api/v1/leads/search`     | Find contacts at a company    | `companyName` (+ `domain`, `titles[]`) |
| `POST /api/v1/leads/enrich`     | Enrich one person             | `name` (+ `linkedinUrl`, etc.)         |
| `POST /api/v1/companies/enrich` | Enrich a company              | `name` (+ `domain`)                    |
| `POST /api/v1/email/find`       | Guess a work email            | `name`, `domain`                       |
| `GET  /api/v1/signals`          | List available intent signals | —                                      |
| `POST /api/v1/signals/run`      | Run one signal on a company   | `slug`, `companyName`                  |

### One call, end to end

```bash
curl -s https://signal.example.com/api/v1/leads/search \
  -H "Authorization: Bearer $SIGNAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"companyName":"Acme Inc","domain":"acme.com","titles":["CTO","VP Sales"]}'
```

```jsonc
// response
{
  "companyName": "Acme Inc",
  "contacts": [
    {
      "name": "Jane Doe",
      "title": "CTO",
      "linkedinUrl": "https://linkedin.com/in/janedoe",
      "email": "jane@acme.com",
      "source": "website",
    },
  ],
}
```

Your CRM stores those contacts wherever it normally stores leads. Signal does
**not** write into your CRM — it returns data, you own where it lands.

## Things worth knowing

- **Errors** come back as `{ "error": "..." }` with a 4xx/5xx status. `401` =
  bad/missing key, `400` = bad input.
- **These calls cost money** (they hit paid scraping/AI services). Calls like
  `leads/search`, the enrich endpoints, and `signals/run` are the pricey ones;
  `email/find` is cheap. `leads/search` takes a `maxTitles` cap to bound cost.
- **Latency**: scraping endpoints can take 10–60s. Call them async / from a job,
  not inline on a page render.
- **Statelessness**: no need to pre-create anything in Signal. Pass a company or
  person and go.

## Questions / who to ask

- API behavior & endpoints → see [`docs/api.md`](./api.md).
- Base URL, API key, rate/cost limits → ask the Signal owner (the person who
  sent you this).
