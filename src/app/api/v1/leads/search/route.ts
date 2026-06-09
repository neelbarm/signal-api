import { handlePost } from "@/lib/api/route-helpers";
import { searchLeads } from "@/lib/api/handlers";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/v1/leads/search
 * Body: { companyName: string, domain?: string, titles?: string[], maxTitles?: number }
 * Returns scraped + LinkedIn-verified contacts for a company. Stateless —
 * no campaign or pre-existing DB rows required.
 */
export function POST(req: Request) {
  return handlePost(req, (body) =>
    searchLeads({
      companyName: String(body.companyName ?? ""),
      domain: (body.domain as string | undefined) ?? null,
      titles: Array.isArray(body.titles)
        ? (body.titles as unknown[]).map(String)
        : undefined,
      maxTitles:
        typeof body.maxTitles === "number" ? body.maxTitles : undefined,
    }),
  );
}
