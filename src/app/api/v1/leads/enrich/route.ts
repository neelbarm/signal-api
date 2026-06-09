import { handlePost } from "@/lib/api/route-helpers";
import { enrichContact } from "@/lib/api/handlers";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/v1/leads/enrich
 * Body: { name: string, linkedinUrl?, twitterUrl?, companyName?, title? }
 * Returns LinkedIn + Twitter + web enrichment for a single person.
 */
export function POST(req: Request) {
  return handlePost(req, (body) =>
    enrichContact({
      name: String(body.name ?? ""),
      linkedinUrl: (body.linkedinUrl as string | undefined) ?? null,
      twitterUrl: (body.twitterUrl as string | undefined) ?? null,
      companyName: (body.companyName as string | undefined) ?? null,
      title: (body.title as string | undefined) ?? null,
    }),
  );
}
