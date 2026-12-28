-- =============================================================================
-- TelePort V1.4-Final — Additive Cloudflare D1 Migration
-- Target: schema_version = 3 (Custom-Webhook Bot Ownership Isolation)
--
-- Notes:
-- - Executed via `wrangler d1 migrations apply` (NO explicit BEGIN/COMMIT).
-- - Adds `owner_chat_id` ownership column + covering index on `delivery_bots`
--   so removed or rotated custom-webhook bots are immediately deactivated
--   (`is_active = 0`, `encrypted_token_b64u = ''`) per owner and never enter
--   the global delivery bot pool.
-- =============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE delivery_bots ADD COLUMN owner_chat_id TEXT NOT NULL DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_delivery_bots_owner
  ON delivery_bots (owner_chat_id, zone, is_active);

-- Fail-closed hygiene: legacy unowned custom_webhook rows without owner_chat_id
-- are deactivated until re-verified/saved by their authenticated VIP/Admin owner.
UPDATE delivery_bots
SET
  is_active = 0,
  encrypted_token_b64u = '',
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE zone = 'custom_webhook' AND COALESCE(owner_chat_id, '') = '';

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
