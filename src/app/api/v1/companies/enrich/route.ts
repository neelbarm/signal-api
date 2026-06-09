import { handlePost } from "@/lib/api/route-helpers";
import { enrichCompany } from "@/lib/api/handlers";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/v1/companies/enrich
 * Body: { name: string, domain?: string }
 * Returns website extraction + product/funding/executive web signals.
 */
export function POST(req: Request) {
  return handlePost(req, (body) =>
    enrichCompany({
      name: String(body.name ?? ""),
      domain: (body.domain as string | undefined) ?? null,
    }),
  );
}
