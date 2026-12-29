-- =============================================================================
-- TelePort V1.4-Final — Additive Cloudflare D1 Migration
-- Target: schema_version = 5 (DoS-safe per-account login lockout on
--                             br_password_accounts)
--
-- Notes:
-- - Executed via `wrangler d1 migrations apply` / `wrangler d1 execute --remote`
--   (NO explicit BEGIN TRANSACTION / COMMIT).
-- - Adds `failed_attempts` and `locked_until_ms` to `br_password_accounts`.
--   Cooldown ONLY gates `/api/tma/auth/login` and password changes in
--   `/api/tma/auth/set-account`; active `tp1s.` sessions and `user_devices`
--   are never revoked or burned (anti-DoS).
-- =============================================================================

PRAGMA foreign_keys = ON;

ALTER TABLE br_password_accounts ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0;
ALTER TABLE br_password_accounts ADD COLUMN locked_until_ms INTEGER NOT NULL DEFAULT 0;
