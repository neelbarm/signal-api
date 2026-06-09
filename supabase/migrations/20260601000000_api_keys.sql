-- ─────────────────────────────────────────────────────────────────────────
-- API keys for the external /api/v1 REST + MCP surface.
--
-- Each row maps a hashed API key to a Clerk user_id (text, matching the
-- clerk_auth_migration retype). Keys are presented as `Authorization: Bearer
-- <key>`; the server hashes the presented key with SHA-256 and looks it up
-- here. The plaintext key is shown to the operator exactly once at creation
-- time (see scripts/create-api-key.mjs) and never stored.
--
-- This table is only ever read/written through the Supabase *service-role*
-- (admin) client, so RLS is enabled with NO policies: anon/authenticated
-- clients can't touch it, while the service role bypasses RLS entirely.
-- ─────────────────────────────────────────────────────────────────────────

create table if not exists api_keys (
  id          uuid primary key default gen_random_uuid(),
  user_id     text not null,                 -- Clerk user id this key acts as
  name        text,                          -- human label, e.g. "Acme CRM prod"
  key_hash    text not null unique,          -- sha256(plaintext key), hex
  key_prefix  text not null,                 -- first chars for display, e.g. "sk_live_a1b2c3"
  scopes      text[] not null default '{}',  -- reserved for future per-endpoint scoping
  last_used_at timestamptz,
  revoked_at  timestamptz,                   -- non-null = disabled
  created_at  timestamptz not null default now()
);

create index if not exists api_keys_user_id_idx on api_keys (user_id);
create index if not exists api_keys_key_hash_idx on api_keys (key_hash);

alter table api_keys enable row level security;
-- No policies on purpose: only the service-role admin client may access this
-- table. Do not add anon/authenticated policies without a security review.

comment on table api_keys is
  'Hashed API keys for the external /api/v1 + MCP surface. Service-role access only.';
