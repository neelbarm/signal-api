import { handleGet } from "@/lib/api/route-helpers";
import { listSignals } from "@/lib/api/handlers";

export const runtime = "nodejs";

/**
 * GET /api/v1/signals
 * Returns the catalog of available intent signals (slug, name, description,
 * category) that can be run via POST /api/v1/signals/run.
 */
export function GET(req: Request) {
  return handleGet(req, async () => ({ signals: await listSignals() }));
}
