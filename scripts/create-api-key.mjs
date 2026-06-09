#!/usr/bin/env node
// ─────────────────────────────────────────────────────────────────────────
// Create an API key for the external /api/v1 + MCP surface.
//
//   node scripts/create-api-key.mjs --user <clerk_user_id> [--name "Acme CRM"]
//
// Prints the plaintext key ONCE. Only its SHA-256 hash is stored in the
// `api_keys` table — there is no way to recover the key later, so copy it now.
//
// Requires NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the
// environment (loaded from .env.local automatically if present).
// ─────────────────────────────────────────────────────────────────────────
import { createHash, randomBytes } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";

// Minimal .env.local loader (no dependency on dotenv).
for (const file of [".env.local", ".env"]) {
  if (!existsSync(file)) continue;
  for (const line of readFileSync(file, "utf8").split("\n")) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

function arg(flag) {
  const i = process.argv.indexOf(flag);
  return i !== -1 ? process.argv[i + 1] : undefined;
}

const userId = arg("--user");
const name = arg("--name") ?? null;

if (!userId) {
  console.error(
    'Usage: node scripts/create-api-key.mjs --user <clerk_user_id> [--name "label"]',
  );
  process.exit(1);
}

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  console.error(
    "NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be set " +
      "(in .env.local or the environment).",
  );
  process.exit(1);
}

// Generate a key: sk_live_<40 hex chars>.
const secret = randomBytes(20).toString("hex");
const key = `sk_live_${secret}`;
const keyHash = createHash("sha256").update(key).digest("hex");
const keyPrefix = key.slice(0, 14); // sk_live_<first 6>

const supabase = createClient(url, serviceKey, {
  auth: { persistSession: false },
});

const { data, error } = await supabase
  .from("api_keys")
  .insert({ user_id: userId, name, key_hash: keyHash, key_prefix: keyPrefix })
  .select("id, key_prefix")
  .single();

if (error) {
  console.error("Failed to create API key:", error.message);
  process.exit(1);
}

console.log("\n✅ API key created.\n");
console.log("  id:      ", data.id);
console.log("  user:    ", userId);
if (name) console.log("  name:    ", name);
console.log("  prefix:  ", data.key_prefix);
console.log("\n  KEY (copy now — shown only once):\n");
console.log(`    ${key}\n`);
console.log("  Use it as:  Authorization: Bearer " + key + "\n");
