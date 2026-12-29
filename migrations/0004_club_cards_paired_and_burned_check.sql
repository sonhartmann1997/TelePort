-- =============================================================================
-- TelePort V1.4-Final — Additive Cloudflare D1 Migration
-- Target: schema_version = 4 (Burned Status CHECK, Club-Card Pair Lifecycle,
--                             Zero-Knowledge br_ Password Accounts)
--
-- Notes:
-- - Executed via `wrangler d1 migrations apply` / `wrangler d1 execute --remote`
--   (NO explicit BEGIN TRANSACTION / COMMIT).
-- - Rebuilds `welcome_envelopes` and `club_cards` so CHECK constraints include
--   `'burned'` on legacy databases and adds `club_cards.paired_card_id` with
--   automatic pair backfill for existing `cc_<id>` / `cc_<id>_fb` pairs.
-- - Adds `br_password_accounts` for Zero-Knowledge password login on
--   telegram-free `br_` accounts (server stores only salted PBKDF2 verifier of
--   client-derived auth proof + client-encrypted 0x02 key vault envelope).
-- =============================================================================

PRAGMA foreign_keys = ON;
PRAGMA defer_foreign_keys = ON;

-- Step 1: Rebuild welcome_envelopes with 'burned' in status CHECK constraint
DROP TABLE IF EXISTS welcome_envelopes_v4;
CREATE TABLE welcome_envelopes_v4 (
  invite_id TEXT PRIMARY KEY,
  claim_token_hash_b64u TEXT NOT NULL,
  envelope_b64u TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'vip' CHECK (role IN ('vip')),
  device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK (device_tier IN ('leaf','trusted')),
  label_hint_enc TEXT NOT NULL DEFAULT '',
  target_user_hash TEXT NOT NULL DEFAULT '',
  strict_target INTEGER NOT NULL DEFAULT 0 CHECK (strict_target IN (0,1)),
  claimed_by_device_id TEXT NOT NULL DEFAULT '',
  claim_lock_until_ms INTEGER NOT NULL DEFAULT 0,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  expires_at_ms INTEGER NOT NULL,
  created_at_ms INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed_lock','completed','revoked','burned'))
);

INSERT INTO welcome_envelopes_v4 (
  invite_id,
  claim_token_hash_b64u,
  envelope_b64u,
  role,
  device_tier,
  label_hint_enc,
  target_user_hash,
  strict_target,
  claimed_by_device_id,
  claim_lock_until_ms,
  failed_attempts,
  expires_at_ms,
  created_at_ms,
  status
)
SELECT
  invite_id,
  claim_token_hash_b64u,
  envelope_b64u,
  role,
  device_tier,
  label_hint_enc,
  target_user_hash,
  COALESCE(strict_target, 0),
  claimed_by_device_id,
  claim_lock_until_ms,
  failed_attempts,
  expires_at_ms,
  created_at_ms,
  status
FROM welcome_envelopes;

DROP TABLE welcome_envelopes;
ALTER TABLE welcome_envelopes_v4 RENAME TO welcome_envelopes;

CREATE INDEX IF NOT EXISTS idx_welcome_envelopes_status_exp
  ON welcome_envelopes (status, expires_at_ms);

-- Step 2: Rebuild club_cards with 'burned' in status CHECK constraint + paired_card_id
DROP TABLE IF EXISTS club_cards_v4;
CREATE TABLE club_cards_v4 (
  card_id TEXT PRIMARY KEY,
  user_hash TEXT NOT NULL,
  claim_token_hash_b64u TEXT NOT NULL,
  envelope_b64u TEXT NOT NULL,
  device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK (device_tier IN ('leaf','trusted')),
  paired_card_id TEXT NOT NULL DEFAULT '',
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','burned')),
  created_at_ms INTEGER NOT NULL,
  last_used_at_ms INTEGER NOT NULL DEFAULT 0,
  expires_at_ms INTEGER NOT NULL DEFAULT 0,
  max_claims INTEGER NOT NULL DEFAULT 0,
  claims_count INTEGER NOT NULL DEFAULT 0,
  require_telegram INTEGER NOT NULL DEFAULT 0 CHECK (require_telegram IN (0,1)),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

INSERT INTO club_cards_v4 (
  card_id,
  user_hash,
  claim_token_hash_b64u,
  envelope_b64u,
  device_tier,
  paired_card_id,
  failed_attempts,
  status,
  created_at_ms,
  last_used_at_ms,
  expires_at_ms,
  max_claims,
  claims_count,
  require_telegram
)
SELECT
  c.card_id,
  c.user_hash,
  c.claim_token_hash_b64u,
  c.envelope_b64u,
  COALESCE(c.device_tier, 'leaf'),
  COALESCE(
    (
      SELECT s.card_id
      FROM club_cards s
      WHERE s.user_hash = c.user_hash
        AND (
          (c.card_id LIKE '%\_fb' ESCAPE '\' AND s.card_id = substr(c.card_id, 1, length(c.card_id) - 3))
          OR (c.card_id NOT LIKE '%\_fb' ESCAPE '\' AND s.card_id = c.card_id || '_fb')
        )
      LIMIT 1
    ),
    ''
  ),
  c.failed_attempts,
  c.status,
  c.created_at_ms,
  c.last_used_at_ms,
  COALESCE(c.expires_at_ms, 0),
  COALESCE(c.max_claims, 0),
  COALESCE(c.claims_count, 0),
  COALESCE(c.require_telegram, 0)
FROM club_cards c
WHERE EXISTS (SELECT 1 FROM allowed_users au WHERE au.user_hash = c.user_hash);

DROP TABLE club_cards;
ALTER TABLE club_cards_v4 RENAME TO club_cards;

CREATE INDEX IF NOT EXISTS idx_club_cards_user_status
  ON club_cards (user_hash, status);

CREATE INDEX IF NOT EXISTS idx_club_cards_paired
  ON club_cards (paired_card_id, user_hash);

-- Step 3: Zero-Knowledge password accounts table for telegram-free br_ accounts
CREATE TABLE IF NOT EXISTS br_password_accounts (
  user_hash TEXT PRIMARY KEY,
  username_norm TEXT NOT NULL UNIQUE,
  username_display TEXT NOT NULL,
  auth_verifier_hash TEXT NOT NULL,
  auth_salt_hex TEXT NOT NULL,
  kdf_salt_b64u TEXT NOT NULL DEFAULT '',
  encrypted_vault_envelope_b64u TEXT NOT NULL DEFAULT '',
  envelope_version INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS idx_br_password_accounts_username
  ON br_password_accounts (username_norm);

-- Step 4: Idempotent schema_version = 4 progression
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
  4,
  'ep_init_v4',
  1,
  1,
  0,
  CAST(strftime('%s', 'now') AS INTEGER) * 1000
);

UPDATE system_meta
SET
  schema_version = MAX(schema_version, 4),
  updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000
WHERE id = 1;

-- Step 5: Idempotent migration ledger entry
INSERT INTO schema_migrations (version, name, applied_at, checksum_sha256)
VALUES (
  4,
  '0004_club_cards_paired_and_burned_check',
  CAST(strftime('%s', 'now') AS INTEGER) * 1000,
  'teleport_v1_4_final_burned_paired_br_pw_v4'
)
ON CONFLICT(version) DO UPDATE SET
  name = excluded.name,
  applied_at = excluded.applied_at,
  checksum_sha256 = excluded.checksum_sha256;
