import { handlePost } from "@/lib/api/route-helpers";
import { findEmail } from "@/lib/api/handlers";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * POST /api/v1/email/find
 * Body: { name: string, domain: string }
 * Returns ranked candidate email addresses (learned pattern first, then
 * common patterns) plus an MX-record validity check for the domain.
 */
export function POST(req: Request) {
  return handlePost(req, (body) =>
    findEmail({
      name: String(body.name ?? ""),
      domain: String(body.domain ?? ""),
    }),
  );
}
