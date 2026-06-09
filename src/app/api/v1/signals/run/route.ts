import { handlePost } from "@/lib/api/route-helpers";
import { runSignal } from "@/lib/api/handlers";

export const runtime = "nodejs";
export const maxDuration = 120;

/**
 * POST /api/v1/signals/run
 * Body: { slug: string, companyName: string, domain?: string, organizationId?: string }
 * Runs a single intent signal against a company and returns the structured
 * SignalOutput (found, summary, evidence, data, diff, confidence).
 */
export function POST(req: Request) {
  return handlePost(req, (body) =>
    runSignal({
      slug: String(body.slug ?? ""),
      companyName: String(body.companyName ?? ""),
      domain: (body.domain as string | undefined) ?? null,
      organizationId: (body.organizationId as string | undefined) ?? null,
    }),
  );
}
