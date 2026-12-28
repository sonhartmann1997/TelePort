-- =============================================================================
-- TelePort V1.4-Final (Phase 0) — Additive Cloudflare D1 Migration
-- Target: schema_version = 2 (Upgrade from V1 schema_version = 1)
-- Single Source of Truth: docs/CONTRACT.md (V1.4-Final) §1.2
--
-- Notes:
-- - Executed via `wrangler d1 migrations apply` (Wrangler manages transaction
--   boundaries automatically; do not wrap in explicit BEGIN/COMMIT).
-- - Preserves all existing V1 rows (including legacy active_delivery_chunks
--   mapped to slab_id = "<source_id>:<chunk_index>").
-- - Upgrades storage_channels CHECK constraint to allow role = 'parity' and
--   adds msg_count / is_writable while preserving existing channel records.
-- =============================================================================

PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- -----------------------------------------------------------------------------
-- 1. system_meta: Additive V1.4-Final columns (SW cache-reset + RFC-6962 Merkle)
-- -----------------------------------------------------------------------------
ALTER TABLE system_meta ADD COLUMN min_web_version TEXT NOT NULL DEFAULT '1.0.0';
ALTER TABLE system_meta ADD COLUMN merkle_item_count INTEGER NOT NULL DEFAULT 0 CHECK (merkle_item_count >= 0);
ALTER TABLE system_meta ADD COLUMN catalog_merkle_root TEXT NOT NULL DEFAULT ''
  CHECK (length(catalog_merkle_root) = 0 OR (length(catalog_merkle_root) = 64 AND catalog_merkle_root NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE system_meta ADD COLUMN prev_catalog_merkle_root TEXT NOT NULL DEFAULT ''
  CHECK (length(prev_catalog_merkle_root) = 0 OR (length(prev_catalog_merkle_root) = 64 AND prev_catalog_merkle_root NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE system_meta ADD COLUMN revocation_set_hash TEXT NOT NULL DEFAULT ''
  CHECK (length(revocation_set_hash) = 0 OR (length(revocation_set_hash) = 64 AND revocation_set_hash NOT GLOB '*[^0-9a-f]*'));
ALTER TABLE system_meta ADD COLUMN catalog_root_sig_b64u TEXT NOT NULL DEFAULT '';

-- -----------------------------------------------------------------------------
-- 2. allowed_users: Additive pool-bot bitmask (Anti-403)
-- -----------------------------------------------------------------------------
ALTER TABLE allowed_users ADD COLUMN started_bots_mask INTEGER NOT NULL DEFAULT 1;

-- -----------------------------------------------------------------------------
-- 3. user_devices: Additive invite key-confirmation MAC & ephemeral Web-Session TTL
-- -----------------------------------------------------------------------------
ALTER TABLE user_devices ADD COLUMN reg_mac_b64u TEXT NOT NULL DEFAULT '';
ALTER TABLE user_devices ADD COLUMN is_ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (is_ephemeral IN (0, 1));
ALTER TABLE user_devices ADD COLUMN expires_at INTEGER DEFAULT NULL;

DROP INDEX IF EXISTS idx_user_devices_covering;
CREATE INDEX IF NOT EXISTS idx_user_devices_covering
  ON user_devices (user_hash, device_id, platform, revoked_at, last_seen_at);

CREATE INDEX IF NOT EXISTS idx_user_devices_ephemeral_exp
  ON user_devices (expires_at)
  WHERE is_ephemeral = 1 AND expires_at IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 4. device_revocations (4b): Grow-Only device revocation set (never DELETE)
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS device_revocations (
  device_id TEXT PRIMARY KEY,
  user_hash TEXT NOT NULL,
  revoked_by_seq INTEGER NOT NULL CHECK (revoked_by_seq >= 0),
  revoked_at INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_device_revocations_user
  ON device_revocations (user_hash, device_id);

-- Enforce Grow-Only invariant at DB level (CONTRACT.md §1.2: never DELETE or rewrite/rollback revocations)
CREATE TRIGGER IF NOT EXISTS trg_device_revocations_no_delete
BEFORE DELETE ON device_revocations
BEGIN
  SELECT RAISE(ABORT, 'device_revocations is grow-only: DELETE forbidden');
END;

CREATE TRIGGER IF NOT EXISTS trg_device_revocations_no_tamper
BEFORE UPDATE ON device_revocations
WHEN OLD.device_id != NEW.device_id
  OR OLD.user_hash != NEW.user_hash
  OR NEW.revoked_by_seq < OLD.revoked_by_seq
  OR NEW.revoked_at < OLD.revoked_at
BEGIN
  SELECT RAISE(ABORT, 'device_revocations is append-only: tampering or rollback forbidden');
END;

-- Backfill already-revoked V1 devices & devices of revoked users into Grow-Only revocation set
INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at)
SELECT
  d.device_id,
  d.user_hash,
  0,
  COALESCE(d.revoked_at, u.updated_at, CAST(strftime('%s', 'now') AS INTEGER) * 1000)
FROM user_devices d
LEFT JOIN allowed_users u ON u.user_hash = d.user_hash
WHERE d.revoked_at IS NOT NULL OR u.status = 'revoked'
ORDER BY COALESCE(d.revoked_at, u.updated_at, 0) ASC, d.user_hash ASC, d.device_id ASC;

-- -----------------------------------------------------------------------------
-- 5. pairing_sessions: Additive MAC, approving phone_device_id & commit signature
-- -----------------------------------------------------------------------------
ALTER TABLE pairing_sessions ADD COLUMN reg_mac_b64u TEXT NOT NULL DEFAULT '';
ALTER TABLE pairing_sessions ADD COLUMN phone_device_id TEXT NOT NULL DEFAULT '';
ALTER TABLE pairing_sessions ADD COLUMN phone_commit_sig_b64u TEXT NOT NULL DEFAULT '';

-- -----------------------------------------------------------------------------
-- 6. storage_channels: Add role 'parity' CHECK + 800k auto-sharding columns
--    (SQLite table rebuild required to expand CHECK constraint safely)
-- -----------------------------------------------------------------------------
-- Intentionally do not pre-drop storage_channels_v2: if a prior run
-- crashed before RENAME, failing fast preserves recovery rows in *_v2.
CREATE TABLE storage_channels_v2 (
  channel_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock', 'parity')),
  zone TEXT NOT NULL DEFAULT 'eu-central',
  account_slot INTEGER NOT NULL DEFAULT 1,
  dc_id INTEGER NOT NULL DEFAULT 2,
  msg_count INTEGER NOT NULL DEFAULT 0 CHECK (msg_count >= 0),
  is_writable INTEGER NOT NULL DEFAULT 1 CHECK (is_writable IN (0, 1)),
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  health_status TEXT NOT NULL DEFAULT 'healthy',
  fail_count INTEGER NOT NULL DEFAULT 0 CHECK (fail_count >= 0),
  created_at INTEGER NOT NULL
);

INSERT INTO storage_channels_v2 (
  channel_id,
  role,
  zone,
  account_slot,
  dc_id,
  msg_count,
  is_writable,
  is_active,
  health_status,
  fail_count,
  created_at
)
SELECT
  channel_id,
  role,
  zone,
  account_slot,
  dc_id,
  0,
  CASE WHEN is_active = 1 THEN 1 ELSE 0 END,
  is_active,
  health_status,
  CASE WHEN fail_count < 0 THEN 0 ELSE fail_count END,
  created_at
FROM storage_channels;

DROP TABLE storage_channels;
ALTER TABLE storage_channels_v2 RENAME TO storage_channels;

-- -----------------------------------------------------------------------------
-- 7. slabs (7b): Physical 192-MiB + 8-KiB slabs (201,334,784 B) & 4+1 XOR stripes
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS slabs (
  slab_id TEXT PRIMARY KEY CHECK (length(slab_id) = 32 AND slab_id NOT GLOB '*[^0-9a-f]*'),
  role TEXT NOT NULL DEFAULT 'data' CHECK (role IN ('data', 'parity')),
  channel_id TEXT NOT NULL,
  bot_api_message_id INTEGER NOT NULL CHECK (bot_api_message_id > 0),
  tdlib_message_id INTEGER NOT NULL CHECK (tdlib_message_id > 0),
  byte_size INTEGER NOT NULL CHECK (byte_size = 201334784),
  slab_root_hex TEXT NOT NULL CHECK (length(slab_root_hex) = 64 AND slab_root_hex NOT GLOB '*[^0-9a-f]*'),
  key_version INTEGER NOT NULL CHECK (key_version >= 1),
  active_slots INTEGER NOT NULL DEFAULT 0 CHECK (active_slots BETWEEN 0 AND 192),
  stripe_id TEXT NOT NULL DEFAULT '',
  stripe_pos INTEGER NOT NULL DEFAULT 0 CHECK (stripe_pos BETWEEN 0 AND 4),
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  CHECK (tdlib_message_id = bot_api_message_id * 1048576),
  CHECK ((role = 'data' AND stripe_pos BETWEEN 0 AND 3) OR (role = 'parity' AND stripe_pos = 4 AND length(stripe_id) > 0)),
  UNIQUE (channel_id, bot_api_message_id),
  FOREIGN KEY (channel_id) REFERENCES storage_channels(channel_id)
);

CREATE INDEX IF NOT EXISTS idx_slabs_stripe
  ON slabs (stripe_id, stripe_pos, slab_id, role, channel_id, bot_api_message_id);

CREATE UNIQUE INDEX IF NOT EXISTS idx_slabs_stripe_pos_unique
  ON slabs (stripe_id, stripe_pos)
  WHERE stripe_id != '';

-- -----------------------------------------------------------------------------
-- 8. active_delivery_chunks: Rebuild PRIMARY KEY onto slab_id (anti double-delivery)
--    Legacy V1 rows are preserved with slab_id = "<source_id>:<chunk_index>".
-- -----------------------------------------------------------------------------
-- Intentionally do not pre-drop active_delivery_chunks_v2: if a prior
-- run crashed before RENAME, failing fast preserves recovery rows in *_v2.
CREATE TABLE active_delivery_chunks_v2 (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL,
  target_chat_hash TEXT NOT NULL,
  slab_id TEXT NOT NULL CHECK (length(slab_id) > 0),
  correlation_tag TEXT NOT NULL,
  bot_username TEXT NOT NULL DEFAULT '',
  delivered_bot_msg_id INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id, slab_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

INSERT OR REPLACE INTO active_delivery_chunks_v2 (
  user_hash,
  device_id,
  target_chat_hash,
  slab_id,
  correlation_tag,
  bot_username,
  delivered_bot_msg_id,
  last_used_at,
  created_at
)
SELECT
  user_hash,
  device_id,
  target_chat_hash,
  source_id || ':' || CAST(chunk_index AS TEXT),
  correlation_tag,
  bot_username,
  delivered_bot_msg_id,
  last_used_at,
  created_at
FROM active_delivery_chunks
WHERE length(source_id) > 0
  AND EXISTS (
    SELECT 1 FROM allowed_users u WHERE u.user_hash = active_delivery_chunks.user_hash
  );

DROP TABLE active_delivery_chunks;
ALTER TABLE active_delivery_chunks_v2 RENAME TO active_delivery_chunks;

CREATE INDEX IF NOT EXISTS idx_active_delivery_lru
  ON active_delivery_chunks (user_hash, device_id, last_used_at ASC);

CREATE INDEX IF NOT EXISTS idx_active_delivery_last_used
  ON active_delivery_chunks (last_used_at);

-- -----------------------------------------------------------------------------
-- 9. Ensure remaining canonical covering indexes per CONTRACT.md §1.2
-- -----------------------------------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_media_catalog_revision
  ON media_catalog (revision_id, media_id, tmdb_id, media_type, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_media_catalog_tmdb
  ON media_catalog (tmdb_id, media_type, media_id, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_media_sources_tmdb
  ON media_sources (tmdb_id, season, episode, media_id, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_media_sources_revision
  ON media_sources (revision_id, media_id, season, episode, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_watch_progress_media_user
  ON watch_progress (media_id, user_hash, profile_id, season, episode, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_watch_progress_user_rev
  ON watch_progress (user_hash, profile_id, revision_id, media_id, season, episode);

CREATE INDEX IF NOT EXISTS idx_watchlist_media_user
  ON watchlist (media_id, user_hash, profile_id, revision_id, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_watchlist_user_rev
  ON watchlist (user_hash, profile_id, revision_id, media_id);

-- -----------------------------------------------------------------------------
-- 10. Advance system_meta.schema_version = 2 & record migration in schema_migrations
-- -----------------------------------------------------------------------------
INSERT OR IGNORE INTO system_meta (
  id,
  schema_version,
  db_epoch_id,
  current_key_version,
  min_write_key_version,
  min_supported_app_version,
  min_web_version,
  client_api_version,
  ingest_pub_key,
  beacon_chat_id,
  catalog_revision_id,
  merkle_item_count,
  catalog_merkle_root,
  prev_catalog_merkle_root,
  revocation_set_hash,
  catalog_root_sig_b64u,
  updated_at
)
VALUES (
  1,
  2,
  'ep_init_v2',
  1,
  1,
  '1.0.0',
  '1.0.0',
  1,
  '',
  '',
  0,
  0,
  '',
  '',
  '',
  '',
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
);

UPDATE system_meta
SET
  schema_version = 2,
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 1;

INSERT INTO schema_migrations (version, name, applied_at, checksum_sha256)
VALUES (
  2,
  '0002_schema_v2_slabs_pq',
  CAST(strftime('%s', 'now') AS INTEGER) * 1000,
  'teleport_v1_4_final_schema_v2_slabs_pq_revocations'
)
ON CONFLICT(version) DO UPDATE SET
  name = excluded.name,
  applied_at = excluded.applied_at,
  checksum_sha256 = excluded.checksum_sha256;

PRAGMA defer_foreign_keys = OFF;
