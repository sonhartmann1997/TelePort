-- =============================================================================
-- TelePort V1.4-Final — Additive Cloudflare D1 Migration
-- Target: schema_version = 3 (Custom-Webhook Bot Ownership Isolation)
--
-- Notes:
-- - Executed via `wrangler d1 migrations apply` / `wrangler d1 execute --remote`
--   (NO explicit BEGIN TRANSACTION / COMMIT).
-- - Adds `owner_chat_id` ownership column + covering index on `delivery_bots`
--   so removed or rotated custom-webhook bots are immediately deactivated
--   (`is_active = 0`, `encrypted_token_b64u = ''`) per owner and never enter
--   the global delivery bot pool.
-- - Runtime-Bootstrap & Idempotency Note (SQLite `duplicate column name`):
--   SQLite does not support `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
--   If runtime bootstrap (`ensureTeleportV1Schema` in `worker-modules/04-d1-database.js`)
--   already ran on this database, `delivery_bots.owner_chat_id`,
--   `idx_delivery_bots_owner`, and the fail-closed hygiene UPDATE are already
--   present. Statement-level migration runners MUST ignore ONLY
--   `duplicate column name: owner_chat_id` on the ALTER TABLE statement below
--   and continue executing all subsequent statements (which are 100% idempotent
--   and preserve owned `custom_webhook` rows with non-empty `owner_chat_id`).
-- =============================================================================

PRAGMA foreign_keys = ON;

-- Step 1 (additive column; benign no-op if `ensureTeleportV1Schema` already added it):
ALTER TABLE delivery_bots ADD COLUMN owner_chat_id TEXT NOT NULL DEFAULT '';

-- Step 2 (idempotent covering index):
CREATE INDEX IF NOT EXISTS idx_delivery_bots_owner
  ON delivery_bots (owner_chat_id, zone, is_active);

-- Step 3 (idempotent fail-closed hygiene; mirrors `04-d1-database.js`):
-- Legacy unowned custom_webhook rows without owner_chat_id are deactivated and
-- their encrypted token is wiped until re-verified/saved by their VIP/Admin owner.
-- Rows with a valid non-empty owner_chat_id and global pool bots are untouched.
UPDATE delivery_bots
SET
  is_active = 0,
  encrypted_token_b64u = '',
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE zone = 'custom_webhook' AND COALESCE(owner_chat_id, '') = '';

-- Step 4 (idempotent schema_version = 3 progression, analogous to 0002):
INSERT OR IGNORE INTO system_meta (
  id,
  schema_version,
  db_epoch_id,
  current_key_version,
  min_write_key_version,
  catalog_revision_id,
  updated_at
)
VALUES (
  1,
  3,
  'ep_init_v3',
  1,
  1,
  0,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
);

UPDATE system_meta
SET
  schema_version = MAX(schema_version, 3),
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 1;

-- Step 5 (idempotent migration ledger entry):
INSERT INTO schema_migrations (version, name, applied_at, checksum_sha256)
VALUES (
  3,
  '0003_delivery_bots_ownership',
  CAST(strftime('%s', 'now') AS INTEGER) * 1000,
  'teleport_v1_4_final_delivery_bots_ownership_v3'
)
ON CONFLICT(version) DO UPDATE SET
  name = excluded.name,
  applied_at = excluded.applied_at,
  checksum_sha256 = excluded.checksum_sha256;
