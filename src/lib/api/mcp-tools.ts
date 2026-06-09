import {
  searchLeads,
  enrichContact,
  enrichCompany,
  findEmail,
  listSignals,
  runSignal,
} from "./handlers";

/**
 * MCP tool catalog. Each tool is a thin wrapper over the shared handlers in
 * handlers.ts — the same code the REST `/api/v1` routes call — so the REST API
 * and the MCP server never drift. `inputSchema` is JSON Schema, as required by
 * the Model Context Protocol `tools/list` response.
 */

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  handler: (args: Record<string, unknown>) => Promise<unknown>;
}

const str = (v: unknown) => (v == null ? "" : String(v));
const optStr = (v: unknown) => (v == null ? null : String(v));

export const MCP_TOOLS: McpToolDef[] = [
  {
    name: "search_leads",
    description:
      "Find contacts at a company. Scrapes the company website's team pages and runs LLM-verified LinkedIn searches for the given job titles. Returns name, title, LinkedIn URL, and (when found on the site) email.",
    inputSchema: {
      type: "object",
      properties: {
        companyName: { type: "string", description: "Company name" },
        domain: {
          type: "string",
          description:
            "Company domain, e.g. acme.com (optional but recommended)",
        },
        titles: {
          type: "array",
          items: { type: "string" },
          description: 'Target job titles, e.g. ["CTO", "VP Engineering"]',
        },
        maxTitles: {
          type: "number",
          description: "Max LinkedIn searches to run (cost guard, default 5)",
        },
      },
      required: ["companyName"],
    },
    handler: (a) =>
      searchLeads({
        companyName: str(a.companyName),
        domain: optStr(a.domain),
        titles: Array.isArray(a.titles) ? a.titles.map(String) : undefined,
        maxTitles: typeof a.maxTitles === "number" ? a.maxTitles : undefined,
      }),
  },
  {
    name: "enrich_contact",
    description:
      "Enrich a single person with LinkedIn profile + posts, Twitter/X profile + tweets, and recent web mentions (news, articles, background).",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        linkedinUrl: { type: "string" },
        twitterUrl: { type: "string" },
        companyName: { type: "string" },
        title: { type: "string" },
      },
      required: ["name"],
    },
    handler: (a) =>
      enrichContact({
        name: str(a.name),
        linkedinUrl: optStr(a.linkedinUrl),
        twitterUrl: optStr(a.twitterUrl),
        companyName: optStr(a.companyName),
        title: optStr(a.title),
      }),
  },
  {
    name: "enrich_company",
    description:
      "Enrich a company with website extraction plus product, funding, and executive-change web signals.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        domain: { type: "string" },
      },
      required: ["name"],
    },
    handler: (a) =>
      enrichCompany({ name: str(a.name), domain: optStr(a.domain) }),
  },
  {
    name: "find_email",
    description:
      "Guess a person's work email at a domain. Prefers the org's learned email pattern when known, otherwise returns ranked common patterns plus an MX-record validity check.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string" },
        domain: { type: "string", description: "e.g. acme.com" },
      },
      required: ["name", "domain"],
    },
    handler: (a) => findEmail({ name: str(a.name), domain: str(a.domain) }),
  },
  {
    name: "list_signals",
    description:
      "List the available intent signals (slug, name, description, category) that can be run with run_signal.",
    inputSchema: { type: "object", properties: {} },
    handler: () => listSignals(),
  },
  {
    name: "run_signal",
    description:
      "Run a single intent signal against a company and return structured output (found, summary, evidence, data, diff, confidence).",
    inputSchema: {
      type: "object",
      properties: {
        slug: { type: "string", description: "Signal slug from list_signals" },
        companyName: { type: "string" },
        domain: { type: "string" },
        organizationId: {
          type: "string",
          description: "Optional Signal organization id for diffing history",
        },
      },
      required: ["slug", "companyName"],
    },
    handler: (a) =>
      runSignal({
        slug: str(a.slug),
        companyName: str(a.companyName),
        domain: optStr(a.domain),
        organizationId: optStr(a.organizationId),
      }),
  },
];

export const MCP_TOOLS_BY_NAME = new Map(MCP_TOOLS.map((t) => [t.name, t]));
