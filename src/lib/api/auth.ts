import { createHash } from "node:crypto";
import { getAdminClient } from "@/lib/supabase/admin";

/**
 * Shared authentication for the external surface (`/api/v1/*` and `/api/mcp`).
 *
 * These routes are NOT behind Clerk (they're listed as public in proxy.ts),
 * so they authenticate by API key instead. Two mechanisms, checked in order:
 *
 *   1. MASTER_API_KEY env var — a single break-glass key for the operator /
 *      boss to test against immediately, before any DB-backed keys exist.
 *      It acts as MASTER_API_KEY_USER_ID (or a sentinel if unset).
 *   2. The `api_keys` table — per-customer keys created via
 *      scripts/create-api-key.mjs. The presented key is SHA-256 hashed and
 *      matched against `key_hash`; revoked keys are rejected.
 *
 * On success we return the Clerk `userId` the key acts as. Downstream handlers
 * scope any per-user data access by this id.
 */

export interface AuthSuccess {
  ok: true;
  userId: string;
  /** "master" for the env key, "api_key" for a DB-backed key. */
  via: "master" | "api_key";
  keyId?: string;
}

export interface AuthFailure {
  ok: false;
  status: 401 | 403;
  error: string;
}

export type AuthResult = AuthSuccess | AuthFailure;

const MASTER_USER_FALLBACK = "master";

function sha256Hex(input: string): string {
  return createHash("sha256").update(input).digest("hex");
}

/** Pull the bearer token out of an Authorization header. */
export function extractBearerToken(req: Request): string | null {
  const header =
    req.headers.get("authorization") ?? req.headers.get("Authorization");
  if (!header) return null;
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  return match ? match[1].trim() : null;
}

/**
 * Authenticate a Request against the master key or the api_keys table.
 * Never throws — returns a typed failure instead so callers can shape the
 * HTTP response.
 */
export async function authenticateRequest(req: Request): Promise<AuthResult> {
  const token = extractBearerToken(req);
  if (!token) {
    return {
      ok: false,
      status: 401,
      error: "Missing bearer token. Send 'Authorization: Bearer <api_key>'.",
    };
  }

  // 1. Master env key (constant-time-ish compare via fixed-length hash).
  const masterKey = process.env.MASTER_API_KEY;
  if (masterKey && sha256Hex(token) === sha256Hex(masterKey)) {
    return {
      ok: true,
      userId: process.env.MASTER_API_KEY_USER_ID || MASTER_USER_FALLBACK,
      via: "master",
    };
  }

  // 2. DB-backed key. Hash and look up.
  const keyHash = sha256Hex(token);
  let admin;
  try {
    admin = getAdminClient();
  } catch {
    // Admin client unconfigured (no service-role key). The master key is the
    // only path that can work in that case, and it didn't match above.
    return { ok: false, status: 401, error: "Invalid API key." };
  }

  const { data, error } = await admin
    .from("api_keys")
    .select("id, user_id, revoked_at")
    .eq("key_hash", keyHash)
    .maybeSingle();

  if (error || !data) {
    return { ok: false, status: 401, error: "Invalid API key." };
  }
  if (data.revoked_at) {
    return { ok: false, status: 403, error: "API key has been revoked." };
  }

  // Fire-and-forget last-used bump. Never blocks the request.
  void admin
    .from("api_keys")
    .update({ last_used_at: new Date().toISOString() })
    .eq("id", data.id)
    .then(({ error: e }) => {
      if (e) console.error("[api-auth] last_used_at bump failed:", e.message);
    });

  return { ok: true, userId: data.user_id, via: "api_key", keyId: data.id };
}

/** Convenience: build a JSON 401/403 Response from an AuthFailure. */
export function authErrorResponse(failure: AuthFailure): Response {
  return Response.json(
    { error: failure.error },
    {
      status: failure.status,
      headers:
        failure.status === 401
          ? { "WWW-Authenticate": 'Bearer realm="signal-api"' }
          : undefined,
    },
  );
}
