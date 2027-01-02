  // @DEPARTMENT: 09-1-teleport-v14-guards | 9.1 TelePort V1.4-Final Guards (Catalog-CAS, Composite Keyset, Delivery-Guard & 0x02-Pairing)
// @ANCHOR: TP_V14_GUARDS
// Single Source of Truth: docs/CONTRACT.md (V1.4-Final)

const TP_V14_SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const TP_V14_SLAB_ID_RE = /^[0-9a-f]{32}$/;
const TP_V14_HEX64_RE = /^[0-9a-f]{64}$/;
const TP_V14_RAW32_B64U_RE = /^[A-Za-z0-9_-]{43}$/;
const TP_V14_SLAB_BYTE_SIZE = 201334784; // 192 MiB + 8 KiB
const TP_V14_REVOCATION_CACHE_TTL_MS = 5000;
const TP_V14_REVOCATION_CACHE_MAX = 2048;
const TP_V14_PAIRING_POW_TTL_MS = 60 * 1000;
const TP_V14_PAIRING_POW_DEFAULT_DIFFICULTY = 12;
const TP_V14_PAIRING_POLL_SKEW_MS = 60 * 1000;
const TP_V14_INITDATA_MAX_AGE_SEC = 300;
const TP_V14_MAX_CAS_WRITE_STMTS = 49; // <=49 guarded writes + 1 final UPDATE system_meta = <=50 (D1 MAX_BATCH)
const TP_V14_LAST_USED_THROTTLE_MS = 5 * 60 * 1000;

// RFC 8032 Ed25519 group order L = 2^252 + 27742317777372353535851937790883648493
const TP_V14_ED25519_L =
  0x1000000000000000000000000000000014def9dea2f79cd65812631a5cf5d3edn;
// Field prime p = 2^255 - 19
const TP_V14_CURVE25519_P =
  0x7fffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffedn;

// Canonical low-order / torsion points for Ed25519 (compressed Edwards Y, 32-byte hex)
const TP_V14_ED25519_LOW_ORDER_HEX = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0000000000000000000000000000000000000000000000000000000000000080",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000080",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc05",
  "26e8958fc2b227b045c3f489f2ef98f0d5dfac05d3c63339b13802886d53fc85",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac037a",
  "c7176a703d4dd84fba3c0b760d10670f2a2053fa2c39ccc64ec7fd7792ac03fa",
]);

// RFC 7748 X25519 low-order u-coordinates (with bit 255 cleared)
const TP_V14_X25519_LOW_ORDER_HEX = new Set([
  "0000000000000000000000000000000000000000000000000000000000000000",
  "0100000000000000000000000000000000000000000000000000000000000000",
  "e0eb7a7c3b41b8ae1656e3faf19fc46ada098deb9c32b1fd866205165f49b800",
  "5f9c95bca3508c24b1d0b1559c83ef5b04445cc4581c8e86d8224eddd09f1157",
  "ecffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "edffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
  "eeffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff7f",
]);

const tpV14RevocationCache = new Map(); // deviceId -> { revoked: boolean, expiresAt: number }
const tpV14RevocationInflight = new Map(); // deviceId -> Promise<boolean>
const tpV14SlabDeliveryInflightMap = new Map();
const tpV14AdditiveSchemaPromiseByDb = new WeakMap(); // rawDb -> Promise<{ hasSlabDeliveryPk: boolean, ready: true }>
const TP_V14_ADDITIVE_SCHEMA_VERSION = 14;
const TP_V14_ADDITIVE_SCHEMA_CHECKSUM = "v14_2026_additive_v5";

function tpV14SeedAdditiveSchemaCache(rawDb, hasSlabDeliveryPk) {
  if (!rawDb || tpV14AdditiveSchemaPromiseByDb.has(rawDb)) return;
  tpV14AdditiveSchemaPromiseByDb.set(
    rawDb,
    Promise.resolve({ hasSlabDeliveryPk: Boolean(hasSlabDeliveryPk), ready: true })
  );
}

function tpV14IsValidSafeId(raw) {
  return TP_V14_SAFE_ID_RE.test(String(raw ?? "").trim());
}

function tpV14IsValidSlabId(raw) {
  return TP_V14_SLAB_ID_RE.test(String(raw ?? "").trim());
}

function tpV14IsValidHex64(raw) {
  return TP_V14_HEX64_RE.test(String(raw ?? "").trim());
}

function tpV14BytesToLeBigInt(bytes) {
  let acc = 0n;
  for (let i = bytes.length - 1; i >= 0; i--) {
    acc = (acc << 8n) | BigInt(bytes[i]);
  }
  return acc;
}

function tpV14IsValidCanonicalEd25519PointBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 32) return false;
  const hex = tpV1BytesToHex(bytes);
  if (TP_V14_ED25519_LOW_ORDER_HEX.has(hex)) return false;
  // Reject non-canonical y >= p (bit 255 is sign bit)
  const yBytes = new Uint8Array(bytes);
  yBytes[31] &= 0x7f;
  if (tpV14BytesToLeBigInt(yBytes) >= TP_V14_CURVE25519_P) return false;
  return true;
}

function tpV14IsValidRawEd25519PubKeyB64u(rawKey) {
  const s = String(rawKey ?? "").trim();
  if (!TP_V14_RAW32_B64U_RE.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    if (bytes.byteLength !== 32 || tpV1BytesToB64u(bytes) !== s) return false;
    return tpV14IsValidCanonicalEd25519PointBytes(bytes);
  } catch {
    return false;
  }
}

function tpV14IsValidRawX25519PubKeyBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength !== 32) return false;
  // Canonical X25519 u-coordinate MUST have bit 255 == 0 and u < p = 2^255 - 19
  if ((bytes[31] & 0x80) !== 0) return false;
  if (tpV14BytesToLeBigInt(bytes) >= TP_V14_CURVE25519_P) return false;
  const hex = tpV1BytesToHex(bytes);
  if (TP_V14_X25519_LOW_ORDER_HEX.has(hex)) return false;
  return true;
}

function tpV14IsValidRawX25519PubKeyB64u(rawKey) {
  const s = String(rawKey ?? "").trim();
  if (!TP_V14_RAW32_B64U_RE.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    if (bytes.byteLength !== 32 || tpV1BytesToB64u(bytes) !== s) return false;
    return tpV14IsValidRawX25519PubKeyBytes(bytes);
  } catch {
    return false;
  }
}

function tpV14IsValidRegMacB64u(rawMac) {
  const s = String(rawMac ?? "").trim();
  if (!TP_V14_RAW32_B64U_RE.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    return bytes.byteLength === 32 && tpV1BytesToB64u(bytes) === s;
  } catch {
    return false;
  }
}

const tpV14Ed25519PubKeyCache = new Map(); // pubKeyB64u -> { algo: string, key: CryptoKey }
const TP_V14_ED25519_KEY_CACHE_MAX = 128;

async function tpV14GetCachedEd25519VerifyKey(pubKeyB64u, pubBytes) {
  const cached = tpV14Ed25519PubKeyCache.get(pubKeyB64u);
  if (cached) return cached;
  let entry = null;
  try {
    const key = await crypto.subtle.importKey(
      "raw",
      pubBytes,
      { name: "Ed25519" },
      false,
      ["verify"]
    );
    entry = { algo: "Ed25519", key };
  } catch {
    const legacyKey = await crypto.subtle.importKey(
      "raw",
      pubBytes,
      { name: "NODE-ED25519", namedCurve: "NODE-ED25519" },
      false,
      ["verify"]
    );
    entry = { algo: "NODE-ED25519", key: legacyKey };
  }
  if (tpV14Ed25519PubKeyCache.size >= TP_V14_ED25519_KEY_CACHE_MAX) {
    const oldest = tpV14Ed25519PubKeyCache.keys().next().value;
    if (oldest !== undefined) tpV14Ed25519PubKeyCache.delete(oldest);
  }
  tpV14Ed25519PubKeyCache.set(pubKeyB64u, entry);
  return entry;
}

async function tpV14VerifyEd25519StrictB64u(pubKeyB64u, messageBytesOrStr, sigB64u) {
  if (!tpV14IsValidRawEd25519PubKeyB64u(pubKeyB64u)) return false;
  const sigStr = String(sigB64u ?? "").trim();
  if (!/^[A-Za-z0-9_-]{86}$/.test(sigStr)) return false;
  try {
    const pubBytes = tpV1B64uToBytes(pubKeyB64u);
    const sigBytes = tpV1B64uToBytes(sigStr);
    if (pubBytes.byteLength !== 32 || sigBytes.byteLength !== 64) return false;
    if (tpV1BytesToB64u(sigBytes) !== sigStr) return false;
    // Taming-the-Many-EdDSAs consensus guards (JS <-> Kotlin Tink bit-identical):
    // Reject low-order R points and non-canonical R_y >= p
    const rBytes = sigBytes.subarray(0, 32);
    if (!tpV14IsValidCanonicalEd25519PointBytes(rBytes)) return false;
    // RFC 8032 canonical scalar check: 0 <= S < L
    const sScalar = tpV14BytesToLeBigInt(sigBytes.subarray(32, 64));
    if (sScalar >= TP_V14_ED25519_L) return false;
    const msgBytes =
      messageBytesOrStr instanceof Uint8Array
        ? messageBytesOrStr
        : tpV1Utf8Bytes(String(messageBytesOrStr ?? ""));
    const { algo, key } = await tpV14GetCachedEd25519VerifyKey(pubKeyB64u, pubBytes);
    return await crypto.subtle.verify({ name: algo }, key, sigBytes, msgBytes);
  } catch {
    return false;
  }
}

function tpV14IsValidGcmEnvelopeB64u(rawStr, bucketSize = 1024, allowV1 = false) {
  const s = String(rawStr ?? "").trim();
  if (!s || !/^[A-Za-z0-9_-]+$/.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    if (bytes.byteLength < 61) return false;
    const ver = bytes[0];
    if (ver === 0x02) {
      // [0x02][16B salt][12B nonce][16B kcommit][ciphertext(k*bucketSize) + 16B tag]
      const cipherBodyLen = bytes.byteLength - (1 + 16 + 12 + 16 + 16);
      return cipherBodyLen >= bucketSize && cipherBodyLen % bucketSize === 0;
    }
    if (allowV1 && ver === 0x01) {
      const cipherBodyLen = bytes.byteLength - (1 + 16 + 12 + 16);
      return cipherBodyLen >= 256 && cipherBodyLen % 256 === 0;
    }
    return false;
  } catch {
    return false;
  }
}

function tpV14IsValidWrapEnvelope02B64u(rawStr, allowedPlaintextSizes = null) {
  const s = String(rawStr ?? "").trim();
  if (!s || !/^[A-Za-z0-9_-]+$/.test(s)) return false;
  try {
    const bytes = tpV1B64uToBytes(s);
    // [0x02][32B eph_pub][16B salt][12B nonce][16B kcommit][cipher + 16B tag]
    const overhead = 1 + 32 + 16 + 12 + 16 + 16; // 93 bytes
    if (bytes.byteLength < overhead + 1 || bytes[0] !== 0x02) return false;
    const ephPub = bytes.subarray(1, 33);
    if (!tpV14IsValidRawX25519PubKeyBytes(ephPub)) return false;
    const plainLen = bytes.byteLength - overhead;
    if (Array.isArray(allowedPlaintextSizes) && allowedPlaintextSizes.length > 0) {
      return allowedPlaintextSizes.includes(plainLen);
    }
    return plainLen >= 32;
  } catch {
    return false;
  }
}

function tpV14HexToBytes(hex) {
  const clean = String(hex ?? "").trim().toLowerCase();
  if (clean.length % 2 !== 0 || !/^[0-9a-f]*$/.test(clean)) return null;
  const out = new Uint8Array(clean.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function tpV14BuildMerkleSignMessage(
  catalogRevisionId,
  merkleItemCount,
  merkleRootHex,
  revocationSetHashHex,
  prevRootHex
) {
  const prefix = tpV1Utf8Bytes("teleport:v1:sig:merkle:");
  const rootBytes = tpV14HexToBytes(merkleRootHex);
  const revBytes = tpV14HexToBytes(revocationSetHashHex);
  const prevBytes = prevRootHex ? tpV14HexToBytes(prevRootHex) : new Uint8Array(32);
  if (
    !rootBytes ||
    rootBytes.byteLength !== 32 ||
    !revBytes ||
    revBytes.byteLength !== 32 ||
    !prevBytes ||
    prevBytes.byteLength !== 32
  ) {
    return null;
  }
  const out = new Uint8Array(prefix.byteLength + 8 + 4 + 32 + 32 + 32);
  out.set(prefix, 0);
  const dv = new DataView(out.buffer, out.byteOffset, out.byteLength);
  dv.setBigUint64(prefix.byteLength, BigInt(catalogRevisionId), false);
  dv.setUint32(prefix.byteLength + 8, Number(merkleItemCount) >>> 0, false);
  let off = prefix.byteLength + 12;
  out.set(rootBytes, off);
  off += 32;
  out.set(revBytes, off);
  off += 32;
  out.set(prevBytes, off);
  return out;
}

async function tpV14EnsureAdditiveSchema(rawDb) {
  if (!rawDb) return { hasSlabDeliveryPk: false, ready: false };
  const existingPromise = tpV14AdditiveSchemaPromiseByDb.get(rawDb);
  if (existingPromise) {
    return await existingPromise;
  }

  let runPromise;
  runPromise = (async () => {
    // Ultra-fast 1-row schema_migrations version=14 check (eliminates 100+ row sqlite_master scan on every cold isolate)
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const v14Marker = await rawDb
        .prepare("SELECT name, checksum_sha256 FROM schema_migrations WHERE version = ?1 LIMIT 1")
        .bind(TP_V14_ADDITIVE_SCHEMA_VERSION)
        .first();
      if (
        v14Marker &&
        String(v14Marker.checksum_sha256 || "") === TP_V14_ADDITIVE_SCHEMA_CHECKSUM
      ) {
        return {
          hasSlabDeliveryPk: String(v14Marker.name || "") === "tp_v14_additive_slab1",
          ready: true,
        };
      }
    } catch {}

    // Single-query cold-start schema inspection: SQLite/D1 always updates sqlite_master.sql
    // on ALTER TABLE ADD COLUMN, eliminating 9 redundant pragma_table_info statements per cold start.
    const existingObjects = new Set();
    const tableSqlMap = new Map();
    const tableSqlNoLitMap = new Map();
    const tableColsMap = new Map();

    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const masterRes = await rawDb
      .prepare("SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'index')")
      .all();
    for (const row of masterRes?.results || []) {
      if (row?.name) {
        const objName = String(row.name);
        existingObjects.add(objName);
        if (row.type === "table" && row.sql) {
          const ddl = String(row.sql);
          tableSqlMap.set(objName, ddl);
          tableSqlNoLitMap.set(objName, ddl.replace(/'(?:''|[^'])*'/g, "''"));
        }
      }
    }
    const tpV14TableHasCol = (tbl, col) => {
      const colSet = tableColsMap.get(tbl);
      if (colSet) return colSet.has(col.toLowerCase());
      const ddlNoLit = tableSqlNoLitMap.get(tbl) || "";
      if (!ddlNoLit) return false;
      return new RegExp(`\\b${col}\\b`, "i").test(ddlNoLit);
    };

    const hasSlabDeliveryPk = tpV14TableHasCol("active_delivery_chunks", "slab_id");

    const createTableDefs = [
      [
        "device_revocations",
        null,
        `CREATE TABLE IF NOT EXISTS device_revocations (
      device_id TEXT PRIMARY KEY,
      user_hash TEXT NOT NULL,
      revoked_by_seq INTEGER NOT NULL CHECK (revoked_by_seq >= 0),
      revoked_at INTEGER NOT NULL
    )`,
      ],
      [
        "idx_device_revocations_user",
        null,
        `CREATE INDEX IF NOT EXISTS idx_device_revocations_user ON device_revocations (user_hash, device_id)`,
      ],
      [
        "idx_user_devices_device_id",
        "user_devices",
        `CREATE INDEX IF NOT EXISTS idx_user_devices_device_id ON user_devices (device_id, user_hash, revoked_at)`,
      ],
      [
        "slabs",
        null,
        `CREATE TABLE IF NOT EXISTS slabs (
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
      UNIQUE (channel_id, bot_api_message_id)
    )`,
      ],
      [
        "idx_media_sources_revision",
        "media_sources",
        `CREATE INDEX IF NOT EXISTS idx_media_sources_revision ON media_sources (revision_id, media_id, season, episode, key_version, is_deleted)`,
      ],
      [
        "br_password_accounts",
        "allowed_users",
        `CREATE TABLE IF NOT EXISTS br_password_accounts (
      user_hash TEXT PRIMARY KEY,
      username_norm TEXT NOT NULL UNIQUE,
      username_display TEXT NOT NULL,
      auth_verifier_hash TEXT NOT NULL,
      auth_salt_hex TEXT NOT NULL,
      kdf_salt_b64u TEXT NOT NULL DEFAULT '',
      encrypted_vault_envelope_b64u TEXT NOT NULL DEFAULT '',
      envelope_version INTEGER NOT NULL DEFAULT 1,
      failed_attempts INTEGER NOT NULL DEFAULT 0,
      locked_until_ms INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL,
      FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
    )`,
      ],
      [
        "idx_br_password_accounts_username",
        "br_password_accounts",
        `CREATE INDEX IF NOT EXISTS idx_br_password_accounts_username ON br_password_accounts (username_norm)`,
      ],
      [
        "idx_guest_passes_created",
        "guest_passes",
        `CREATE INDEX IF NOT EXISTS idx_guest_passes_created ON guest_passes (created_at DESC)`,
      ],
      [
        "idx_guest_passes_owner_created",
        "guest_passes",
        `CREATE INDEX IF NOT EXISTS idx_guest_passes_owner_created ON guest_passes (owner_user_hash, created_at DESC)`,
      ],
      [
        "idx_media_wishes_status_created",
        "media_wishes",
        `CREATE INDEX IF NOT EXISTS idx_media_wishes_status_created ON media_wishes (status, created_at DESC)`,
      ],
      [
        "idx_media_wishes_created",
        "media_wishes",
        `CREATE INDEX IF NOT EXISTS idx_media_wishes_created ON media_wishes (created_at DESC)`,
      ],
      [
        "idx_media_wishes_user_status",
        "media_wishes",
        `CREATE INDEX IF NOT EXISTS idx_media_wishes_user_status ON media_wishes (user_hash, status)`,
      ],
      [
        "vip_watch_alerts",
        null,
        `CREATE TABLE IF NOT EXISTS vip_watch_alerts (
      user_hash TEXT NOT NULL,
      media_id TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'watching' CHECK (status IN ('watching', 'available', 'notified', 'dismissed')),
      notify_bot INTEGER NOT NULL DEFAULT 0,
      notify_app INTEGER NOT NULL DEFAULT 1,
      bot_chat_id_enc TEXT NOT NULL DEFAULT '',
      attempt_count INTEGER NOT NULL DEFAULT 0,
      next_attempt_at INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL,
      available_at INTEGER NOT NULL DEFAULT 0,
      bot_notified_at INTEGER NOT NULL DEFAULT 0,
      app_acked_at INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (user_hash, media_id)
    )`,
      ],
      [
        "idx_vip_watch_alerts_media",
        "vip_watch_alerts",
        `CREATE INDEX IF NOT EXISTS idx_vip_watch_alerts_media ON vip_watch_alerts (media_id, status)`,
      ],
      [
        "idx_vip_watch_alerts_due",
        "vip_watch_alerts",
        `CREATE INDEX IF NOT EXISTS idx_vip_watch_alerts_due ON vip_watch_alerts (status, notify_bot, bot_notified_at, next_attempt_at, available_at)`,
      ],
      [
        "idx_vip_watch_alerts_user_status",
        "vip_watch_alerts",
        `CREATE INDEX IF NOT EXISTS idx_vip_watch_alerts_user_status ON vip_watch_alerts (user_hash, status, available_at DESC, created_at DESC)`,
      ],
      [
        "idx_storage_channels_role_active",
        "storage_channels",
        `CREATE INDEX IF NOT EXISTS idx_storage_channels_role_active ON storage_channels (role, is_active, health_status, fail_count ASC, created_at ASC)`,
      ],
      [
        "idx_delivery_bots_active_zone",
        "delivery_bots",
        `CREATE INDEX IF NOT EXISTS idx_delivery_bots_active_zone ON delivery_bots (is_active, zone, flood_until)`,
      ],
      [
        "idx_users_custom_username_lower",
        "users",
        `CREATE INDEX IF NOT EXISTS idx_users_custom_username_lower ON users (LOWER(custom_username))`,
      ],
      [
        "idx_episode_files_series_fid",
        "episode_files",
        `CREATE INDEX IF NOT EXISTS idx_episode_files_series_fid ON episode_files (series_id, telegram_file_id)`,
      ],
      [
        "idx_ingest_inbox_status_created",
        "channel_ingest_inbox",
        `CREATE INDEX IF NOT EXISTS idx_ingest_inbox_status_created ON channel_ingest_inbox (status, chat_id, created_at)`,
      ],
      [
        "idx_ingest_inbox_status_locked",
        "channel_ingest_inbox",
        `CREATE INDEX IF NOT EXISTS idx_ingest_inbox_status_locked ON channel_ingest_inbox (status, locked_until)`,
      ],
      [
        "idx_archive_mirror_status_updated",
        "archive_mirror_queue",
        `CREATE INDEX IF NOT EXISTS idx_archive_mirror_status_updated ON archive_mirror_queue (status, updated_at)`,
      ],
    ];

    const missingCreateStmts = [];
    const plannedObjects = new Set(existingObjects);
    for (const [objName, requiredTable, sql] of createTableDefs) {
      if (plannedObjects.has(objName)) continue;
      if (requiredTable && !plannedObjects.has(requiredTable)) continue;
      missingCreateStmts.push(rawDb.prepare(sql));
      plannedObjects.add(objName);
    }
    if (missingCreateStmts.length > 0) {
      if (typeof rawDb.batch === "function") {
        await tpV1RunD1BatchWithRetry(rawDb, missingCreateStmts);
      } else {
        for (const stmt of missingCreateStmts) {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          await stmt.run();
        }
      }
    }

    const additiveAlters = [
      [
        "welcome_envelopes",
        "strict_target",
        "ALTER TABLE welcome_envelopes ADD COLUMN strict_target INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "club_cards",
        "paired_card_id",
        "ALTER TABLE club_cards ADD COLUMN paired_card_id TEXT NOT NULL DEFAULT ''",
      ],
      [
        "allowed_users",
        "started_bots_mask",
        "ALTER TABLE allowed_users ADD COLUMN started_bots_mask INTEGER NOT NULL DEFAULT 1",
      ],
      [
        "allowed_users",
        "invited_by_user_hash",
        "ALTER TABLE allowed_users ADD COLUMN invited_by_user_hash TEXT NOT NULL DEFAULT ''",
      ],
      [
        "allowed_users",
        "trust_depth",
        "ALTER TABLE allowed_users ADD COLUMN trust_depth INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "allowed_users",
        "vouch_quota",
        "ALTER TABLE allowed_users ADD COLUMN vouch_quota INTEGER NOT NULL DEFAULT 2",
      ],
      [
        "allowed_users",
        "vouch_frozen",
        "ALTER TABLE allowed_users ADD COLUMN vouch_frozen INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "pairing_sessions",
        "phone_device_id",
        "ALTER TABLE pairing_sessions ADD COLUMN phone_device_id TEXT NOT NULL DEFAULT ''",
      ],
      [
        "pairing_sessions",
        "phone_commit_sig_b64u",
        "ALTER TABLE pairing_sessions ADD COLUMN phone_commit_sig_b64u TEXT NOT NULL DEFAULT ''",
      ],
      [
        "user_devices",
        "reg_mac_b64u",
        "ALTER TABLE user_devices ADD COLUMN reg_mac_b64u TEXT NOT NULL DEFAULT ''",
      ],
      [
        "user_devices",
        "onboarded_key_version",
        "ALTER TABLE user_devices ADD COLUMN onboarded_key_version INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "pairing_sessions",
        "reg_mac_b64u",
        "ALTER TABLE pairing_sessions ADD COLUMN reg_mac_b64u TEXT NOT NULL DEFAULT ''",
      ],
      [
        "pairing_sessions",
        "wrapped_byo_tg_api_b64u",
        "ALTER TABLE pairing_sessions ADD COLUMN wrapped_byo_tg_api_b64u TEXT NOT NULL DEFAULT ''",
      ],
      [
        "system_meta",
        "min_web_version",
        "ALTER TABLE system_meta ADD COLUMN min_web_version TEXT NOT NULL DEFAULT '1.0.0'",
      ],
      [
        "system_meta",
        "merkle_item_count",
        "ALTER TABLE system_meta ADD COLUMN merkle_item_count INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "system_meta",
        "catalog_merkle_root",
        "ALTER TABLE system_meta ADD COLUMN catalog_merkle_root TEXT NOT NULL DEFAULT ''",
      ],
      [
        "system_meta",
        "prev_catalog_merkle_root",
        "ALTER TABLE system_meta ADD COLUMN prev_catalog_merkle_root TEXT NOT NULL DEFAULT ''",
      ],
      [
        "system_meta",
        "revocation_set_hash",
        "ALTER TABLE system_meta ADD COLUMN revocation_set_hash TEXT NOT NULL DEFAULT ''",
      ],
      [
        "system_meta",
        "catalog_root_sig_b64u",
        "ALTER TABLE system_meta ADD COLUMN catalog_root_sig_b64u TEXT NOT NULL DEFAULT ''",
      ],
      [
        "guest_passes",
        "delivery_tg_hash",
        "ALTER TABLE guest_passes ADD COLUMN delivery_tg_hash TEXT NOT NULL DEFAULT ''",
      ],
      [
        "storage_channels",
        "msg_count",
        "ALTER TABLE storage_channels ADD COLUMN msg_count INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "storage_channels",
        "is_writable",
        "ALTER TABLE storage_channels ADD COLUMN is_writable INTEGER NOT NULL DEFAULT 1",
      ],
      [
        "br_password_accounts",
        "failed_attempts",
        "ALTER TABLE br_password_accounts ADD COLUMN failed_attempts INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "br_password_accounts",
        "locked_until_ms",
        "ALTER TABLE br_password_accounts ADD COLUMN locked_until_ms INTEGER NOT NULL DEFAULT 0",
      ],
      [
        "br_password_accounts",
        "vault_key_version",
        "ALTER TABLE br_password_accounts ADD COLUMN vault_key_version INTEGER NOT NULL DEFAULT 1",
      ],
      [
        "welcome_envelopes",
        "key_version",
        "ALTER TABLE welcome_envelopes ADD COLUMN key_version INTEGER NOT NULL DEFAULT 1",
      ],
      [
        "live_pairing_tickets",
        "key_version",
        "ALTER TABLE live_pairing_tickets ADD COLUMN key_version INTEGER NOT NULL DEFAULT 1",
      ],
      [
        "club_cards",
        "key_version",
        "ALTER TABLE club_cards ADD COLUMN key_version INTEGER NOT NULL DEFAULT 1",
      ],
    ];

    const needsOnboardedKvBackfill =
      tableSqlMap.has("user_devices") && !tpV14TableHasCol("user_devices", "onboarded_key_version");

    const missingAlters = [];
    for (const [tbl, col, sql] of additiveAlters) {
      if (!tableSqlMap.has(tbl) || tpV14TableHasCol(tbl, col)) continue;
      missingAlters.push([tbl, col, sql]);
    }
    const markAlterAdded = (tbl, col) => {
      let addedSet = tableColsMap.get(tbl);
      if (!addedSet) {
        addedSet = new Set();
        tableColsMap.set(tbl, addedSet);
      }
      addedSet.add(col.toLowerCase());
    };
    if (missingAlters.length > 0) {
      let batchApplied = false;
      if (typeof rawDb.batch === "function") {
        try {
          await tpV1RunD1BatchWithRetry(
            rawDb,
            missingAlters.map(([, , sql]) => rawDb.prepare(sql))
          );
          for (const [tbl, col] of missingAlters) markAlterAdded(tbl, col);
          batchApplied = true;
        } catch (_batchAlterErr) {
          batchApplied = false;
        }
      }
      if (!batchApplied) {
        for (const [tbl, col, sql] of missingAlters) {
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await rawDb.prepare(sql).run();
          } catch (alterErr) {
            const errMsg = String(alterErr?.message || alterErr?.cause?.message || alterErr || "");
            if (!/duplicate column name/i.test(errMsg)) throw alterErr;
          }
          markAlterAdded(tbl, col);
        }
      }
    }

    if (needsOnboardedKvBackfill && tpV14TableHasCol("user_devices", "onboarded_key_version")) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb
          .prepare(
            "UPDATE user_devices SET onboarded_key_version = MAX(COALESCE(onboarded_key_version, 0), COALESCE((SELECT MAX(w.key_version) FROM welcome_envelopes w WHERE w.claimed_by_device_id = user_devices.device_id AND w.status = 'completed'), 0), COALESCE((SELECT MAX(lt.key_version) FROM live_pairing_tickets lt WHERE lt.device_id = user_devices.device_id AND lt.status = 'completed'), 0), COALESCE((SELECT MAX(c.key_version) FROM club_cards c WHERE c.user_hash = user_devices.user_hash AND c.claims_count > 0), 0), COALESCE((SELECT MAX(bpa.vault_key_version) FROM br_password_accounts bpa WHERE bpa.user_hash = user_devices.user_hash), 0)) WHERE onboarded_key_version = 0 AND revoked_at IS NULL"
          )
          .run();
      } catch {}
    }

    const weSql = tableSqlMap.get("welcome_envelopes") || "";
    const ccSql = tableSqlMap.get("club_cards") || "";
    const needsWeBurnedRebuild = Boolean(weSql && !/'burned'/i.test(weSql));
    const needsCcBurnedRebuild = Boolean(ccSql && !/'burned'/i.test(ccSql));
    if (needsWeBurnedRebuild || needsCcBurnedRebuild) {
      const rbStmts = [rawDb.prepare("PRAGMA defer_foreign_keys = ON")];
      if (needsWeBurnedRebuild) {
        const hasStrict = tpV14TableHasCol("welcome_envelopes", "strict_target");
        const hasWeKv = tpV14TableHasCol("welcome_envelopes", "key_version");
        rbStmts.push(
          rawDb.prepare("DROP TABLE IF EXISTS welcome_envelopes_v4"),
          rawDb.prepare(
            "CREATE TABLE welcome_envelopes_v4 (invite_id TEXT PRIMARY KEY,claim_token_hash_b64u TEXT NOT NULL,envelope_b64u TEXT NOT NULL,role TEXT NOT NULL DEFAULT 'vip' CHECK (role IN ('vip')),device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK (device_tier IN ('leaf','trusted')),key_version INTEGER NOT NULL DEFAULT 1,label_hint_enc TEXT NOT NULL DEFAULT '',target_user_hash TEXT NOT NULL DEFAULT '',strict_target INTEGER NOT NULL DEFAULT 0 CHECK (strict_target IN (0,1)),claimed_by_device_id TEXT NOT NULL DEFAULT '',claim_lock_until_ms INTEGER NOT NULL DEFAULT 0,failed_attempts INTEGER NOT NULL DEFAULT 0,expires_at_ms INTEGER NOT NULL,created_at_ms INTEGER NOT NULL,status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','claimed_lock','completed','revoked','burned')))"
          ),
          rawDb.prepare(
            `INSERT INTO welcome_envelopes_v4 (invite_id,claim_token_hash_b64u,envelope_b64u,role,device_tier,key_version,label_hint_enc,target_user_hash,strict_target,claimed_by_device_id,claim_lock_until_ms,failed_attempts,expires_at_ms,created_at_ms,status) SELECT invite_id,claim_token_hash_b64u,envelope_b64u,role,device_tier,${hasWeKv ? "COALESCE(key_version,1)" : "1"},label_hint_enc,target_user_hash,${hasStrict ? "COALESCE(strict_target,0)" : "0"},claimed_by_device_id,claim_lock_until_ms,failed_attempts,expires_at_ms,created_at_ms,status FROM welcome_envelopes`
          ),
          rawDb.prepare("DROP TABLE welcome_envelopes"),
          rawDb.prepare("ALTER TABLE welcome_envelopes_v4 RENAME TO welcome_envelopes"),
          rawDb.prepare(
            "CREATE INDEX IF NOT EXISTS idx_welcome_envelopes_status_exp ON welcome_envelopes (status,expires_at_ms)"
          )
        );
      }
      if (needsCcBurnedRebuild) {
        const hasTier = tpV14TableHasCol("club_cards", "device_tier");
        const hasCcKv = tpV14TableHasCol("club_cards", "key_version");
        const hasPaired = tpV14TableHasCol("club_cards", "paired_card_id");
        const hasExp = tpV14TableHasCol("club_cards", "expires_at_ms");
        const hasMaxC = tpV14TableHasCol("club_cards", "max_claims");
        const hasClaimsC = tpV14TableHasCol("club_cards", "claims_count");
        const hasReqTg = tpV14TableHasCol("club_cards", "require_telegram");
        rbStmts.push(
          rawDb.prepare("DROP TABLE IF EXISTS club_cards_v4"),
          rawDb.prepare(
            "CREATE TABLE club_cards_v4 (card_id TEXT PRIMARY KEY,user_hash TEXT NOT NULL,claim_token_hash_b64u TEXT NOT NULL,envelope_b64u TEXT NOT NULL,device_tier TEXT NOT NULL DEFAULT 'leaf' CHECK (device_tier IN ('leaf','trusted')),key_version INTEGER NOT NULL DEFAULT 1,paired_card_id TEXT NOT NULL DEFAULT '',failed_attempts INTEGER NOT NULL DEFAULT 0,status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','revoked','burned')),created_at_ms INTEGER NOT NULL,last_used_at_ms INTEGER NOT NULL DEFAULT 0,expires_at_ms INTEGER NOT NULL DEFAULT 0,max_claims INTEGER NOT NULL DEFAULT 0,claims_count INTEGER NOT NULL DEFAULT 0,require_telegram INTEGER NOT NULL DEFAULT 0 CHECK (require_telegram IN (0,1)),FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE)"
          ),
          rawDb.prepare(
            `INSERT INTO club_cards_v4 (card_id,user_hash,claim_token_hash_b64u,envelope_b64u,device_tier,key_version,paired_card_id,failed_attempts,status,created_at_ms,last_used_at_ms,expires_at_ms,max_claims,claims_count,require_telegram) SELECT card_id,user_hash,claim_token_hash_b64u,envelope_b64u,${hasTier ? "COALESCE(device_tier,'leaf')" : "'leaf'"},${hasCcKv ? "COALESCE(key_version,1)" : "1"},${hasPaired ? "COALESCE(paired_card_id,'')" : "''"},failed_attempts,status,created_at_ms,last_used_at_ms,${hasExp ? "COALESCE(expires_at_ms,0)" : "0"},${hasMaxC ? "COALESCE(max_claims,0)" : "0"},${hasClaimsC ? "COALESCE(claims_count,0)" : "0"},${hasReqTg ? "COALESCE(require_telegram,0)" : "0"} FROM club_cards WHERE EXISTS (SELECT 1 FROM allowed_users au WHERE au.user_hash = club_cards.user_hash)`
          ),
          rawDb.prepare("DROP TABLE club_cards"),
          rawDb.prepare("ALTER TABLE club_cards_v4 RENAME TO club_cards"),
          rawDb.prepare("CREATE INDEX IF NOT EXISTS idx_club_cards_user_status ON club_cards (user_hash,status)"),
          rawDb.prepare("CREATE INDEX IF NOT EXISTS idx_club_cards_paired ON club_cards (paired_card_id,user_hash)")
        );
      }
      if (typeof rawDb.batch === "function") {
        await tpV1RunD1BatchWithRetry(rawDb, rbStmts);
      } else {
        const bodyStmts = rbStmts.slice(1);
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        await rawDb.prepare("PRAGMA foreign_keys = OFF").run();
        try {
          for (const stmt of bodyStmts) {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await stmt.run();
          }
        } finally {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          await rawDb.prepare("PRAGMA foreign_keys = ON").run();
        }
      }
    }
    const tailSchemaStmts = [];
    if (existingObjects.has("club_cards") && (needsCcBurnedRebuild || !existingObjects.has("idx_club_cards_paired"))) {
      tailSchemaStmts.push(
        rawDb.prepare(
          "UPDATE club_cards SET paired_card_id = card_id || '_fb' WHERE (paired_card_id IS NULL OR paired_card_id = '') AND card_id NOT LIKE '%\\_fb' ESCAPE '\\' AND EXISTS (SELECT 1 FROM club_cards fb WHERE fb.card_id = club_cards.card_id || '_fb' AND fb.user_hash = club_cards.user_hash)"
        ),
        rawDb.prepare(
          "UPDATE club_cards SET paired_card_id = substr(card_id, 1, length(card_id) - 3) WHERE (paired_card_id IS NULL OR paired_card_id = '') AND card_id LIKE '%\\_fb' ESCAPE '\\' AND EXISTS (SELECT 1 FROM club_cards pr WHERE pr.card_id = substr(club_cards.card_id, 1, length(club_cards.card_id) - 3) AND pr.user_hash = club_cards.user_hash)"
        )
      );
    }
    if (existingObjects.has("club_cards") && !existingObjects.has("idx_club_cards_paired")) {
      tailSchemaStmts.push(
        rawDb.prepare("CREATE INDEX IF NOT EXISTS idx_club_cards_paired ON club_cards (paired_card_id, user_hash)")
      );
    }
    if (!existingObjects.has("referral_invites")) {
      tailSchemaStmts.push(
        rawDb.prepare(
          "CREATE TABLE IF NOT EXISTS referral_invites (invite_id TEXT PRIMARY KEY,sponsor_user_hash TEXT NOT NULL,claim_token_hash_b64u TEXT NOT NULL,envelope_b64u TEXT NOT NULL,key_version INTEGER NOT NULL DEFAULT 1,label_hint TEXT NOT NULL DEFAULT '',claimed_by_user_hash TEXT NOT NULL DEFAULT '',status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','completed','revoked','burned')),failed_attempts INTEGER NOT NULL DEFAULT 0,expires_at_ms INTEGER NOT NULL,created_at_ms INTEGER NOT NULL,FOREIGN KEY (sponsor_user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE)"
        )
      );
    }
    if (!existingObjects.has("idx_referral_invites_sponsor")) {
      tailSchemaStmts.push(
        rawDb.prepare(
          "CREATE INDEX IF NOT EXISTS idx_referral_invites_sponsor ON referral_invites (sponsor_user_hash, status, created_at_ms DESC)"
        )
      );
    }
    if (existingObjects.has("allowed_users") && !existingObjects.has("idx_allowed_users_invited_by")) {
      tailSchemaStmts.push(
        rawDb.prepare(
          "CREATE INDEX IF NOT EXISTS idx_allowed_users_invited_by ON allowed_users (invited_by_user_hash)"
        )
      );
    }
    if (existingObjects.has("schema_migrations")) {
      tailSchemaStmts.push(
        rawDb
          .prepare(
            "INSERT INTO schema_migrations (version, name, applied_at, checksum_sha256) VALUES (?1, ?2, ?3, ?4) ON CONFLICT(version) DO UPDATE SET name = excluded.name, applied_at = excluded.applied_at, checksum_sha256 = excluded.checksum_sha256"
          )
          .bind(
            TP_V14_ADDITIVE_SCHEMA_VERSION,
            hasSlabDeliveryPk ? "tp_v14_additive_slab1" : "tp_v14_additive_slab0",
            Date.now(),
            TP_V14_ADDITIVE_SCHEMA_CHECKSUM
          )
      );
    }
    if (tailSchemaStmts.length > 0) {
      let tailBatchOk = false;
      if (typeof rawDb.batch === "function") {
        try {
          await tpV1RunD1BatchWithRetry(rawDb, tailSchemaStmts);
          tailBatchOk = true;
        } catch {
          tailBatchOk = false;
        }
      }
      if (!tailBatchOk) {
        for (const stmt of tailSchemaStmts) {
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await stmt.run();
          } catch {}
        }
      }
    }

    return { hasSlabDeliveryPk, ready: true };
  })().catch((err) => {
    if (tpV14AdditiveSchemaPromiseByDb.get(rawDb) === runPromise) {
      tpV14AdditiveSchemaPromiseByDb.delete(rawDb);
    }
    throw err;
  });

  tpV14AdditiveSchemaPromiseByDb.set(rawDb, runPromise);
  return await runPromise;
}

// ============================================================================
// Grow-Only device_revocations Cache (max 5s TTL + instant invalidation)
// ============================================================================

function tpV14InvalidateDeviceRevocationCache(deviceIds = null) {
  if (!deviceIds) {
    tpV14RevocationCache.clear();
    return;
  }
  const list = Array.isArray(deviceIds) ? deviceIds : [deviceIds];
  for (const id of list) {
    const key = String(id || "").trim();
    if (key) tpV14RevocationCache.delete(key);
  }
}

async function tpV14IsDeviceRevoked(rawDb, deviceId) {
  const devId = String(deviceId || "").trim();
  if (!rawDb || !devId) return false;
  const now = Date.now();
  const cached = tpV14RevocationCache.get(devId);
  if (cached && cached.expiresAt > now) {
    return cached.revoked;
  }
  if (tpV14RevocationInflight.has(devId)) {
    return await tpV14RevocationInflight.get(devId);
  }
  const lookupPromise = (async () => {
    try {
      await tpV14EnsureAdditiveSchema(rawDb);
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const row = await rawDb
        .prepare("SELECT 1 AS revoked FROM device_revocations WHERE device_id = ?1 LIMIT 1")
        .bind(devId)
        .first();
      const revoked = Boolean(row && Number(row.revoked) === 1);
      if (tpV14RevocationCache.size >= TP_V14_REVOCATION_CACHE_MAX) {
        for (const [k, v] of tpV14RevocationCache.entries()) {
          if (!v || v.expiresAt <= now) tpV14RevocationCache.delete(k);
        }
        while (tpV14RevocationCache.size >= TP_V14_REVOCATION_CACHE_MAX) {
          const oldest = tpV14RevocationCache.keys().next().value;
          if (oldest === undefined) break;
          tpV14RevocationCache.delete(oldest);
        }
      }
      tpV14RevocationCache.set(devId, {
        revoked,
        expiresAt: Date.now() + TP_V14_REVOCATION_CACHE_TTL_MS,
      });
      return revoked;
    } catch (err) {
      if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(err)) {
        throw err;
      }
      const msg = String(err?.message || err?.cause?.message || err || "");
      if (/no such table/i.test(msg)) {
        // Invalidate cached additive-schema promise so the next request can recreate missing tables,
        // while failing closed with 503 D1_UNAVAILABLE instead of failing open or fabricating revocation.
        tpV14AdditiveSchemaPromiseByDb.delete(rawDb);
        throw err;
      }
      // Fail closed with 503 D1_UNAVAILABLE without caching transient faults, fabricating 403/409/401,
      // or destructively expiring approved pairing_sessions.
      if (typeof tpV1IsD1TransientOrStorageError === "function" && tpV1IsD1TransientOrStorageError(err)) {
        throw err;
      }
      const wrapped = new Error(`D1 unavailable during device_revocations check: ${msg}`);
      wrapped.code = "D1_UNAVAILABLE";
      wrapped.tpD1Unavailable = true;
      wrapped.cause = err;
      throw wrapped;
    } finally {
      tpV14RevocationInflight.delete(devId);
    }
  })();
  tpV14RevocationInflight.set(devId, lookupPromise);
  return await lookupPromise;
}

async function tpV14RecordDeviceRevocation(rawDb, userHash, deviceId, now = Date.now()) {
  if (!rawDb || !userHash || !deviceId) return;
  try {
    await tpV14EnsureAdditiveSchema(rawDb);
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) VALUES (?1, ?2, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?3)"
        )
        .bind(String(deviceId), String(userHash), Number(now)),
    ]);
  } finally {
    tpV14InvalidateDeviceRevocationCache(deviceId);
  }
}

async function tpV14RecordUserRevocations(rawDb, userHash, now = Date.now()) {
  if (!rawDb || !userHash) return;
  try {
    await tpV14EnsureAdditiveSchema(rawDb);
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT OR IGNORE INTO device_revocations (device_id, user_hash, revoked_by_seq, revoked_at) SELECT d.device_id, d.user_hash, COALESCE((SELECT MAX(revoked_by_seq) FROM device_revocations), 0) + 1, ?2 FROM user_devices d WHERE d.user_hash = ?1"
        )
        .bind(String(userHash), Number(now)),
    ]);
  } finally {
    tpV14InvalidateDeviceRevocationCache();
  }
}

async function tpV14AfterApkVerifySuccess(rawDb, userHash, deviceId) {
  if (!rawDb || !userHash || !deviceId) return;
  try {
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "UPDATE pairing_sessions SET wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '', status = 'expired' WHERE user_hash = ?1 AND device_id = ?2 AND status = 'approved'"
        )
        .bind(String(userHash), String(deviceId)),
    ]);
  } catch (err) {
    if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(err)) {
      throw err;
    }
    console.warn(
      "[tpV14AfterApkVerifySuccess] Failed to scrub pairing_sessions after APK verify:",
      err?.message || err
    );
  }
}

// ============================================================================
// 60-Second Stateless HMAC-Challenge PoW for POST /api/v1/pairing/start
// ============================================================================

function tpV14GetPairingPowDifficulty(env) {
  const raw = Number(env?.PAIRING_POW_DIFFICULTY ?? TP_V14_PAIRING_POW_DEFAULT_DIFFICULTY);
  if (!Number.isInteger(raw)) return TP_V14_PAIRING_POW_DEFAULT_DIFFICULTY;
  return Math.min(20, Math.max(8, raw));
}

function tpV14HasLeadingZeroBits(bytes, bitCount) {
  let remaining = bitCount;
  for (let i = 0; i < bytes.byteLength && remaining > 0; i++) {
    if (remaining >= 8) {
      if (bytes[i] !== 0) return false;
      remaining -= 8;
    } else {
      const mask = (0xff << (8 - remaining)) & 0xff;
      return (bytes[i] & mask) === 0;
    }
  }
  return remaining <= 0;
}

async function tpV14IssuePairingPowChallenge(request, env) {
  const ipPrefix = tpV1NormalizeClientIpForRateLimit(request);
  const now = Date.now();
  const expiresAt = now + TP_V14_PAIRING_POW_TTL_MS;
  const difficulty = tpV14GetPairingPowDifficulty(env);
  const rand = tpV1GenerateRandomB64u(16);
  const payload = `${expiresAt}.${difficulty}.${rand}`;
  const macBytes = await tpV1HmacSha256Bytes(
    tpV1GetSessionSecret(env),
    `tp_v14_pow:${ipPrefix}:${payload}`
  );
  const macB64u = tpV1BytesToB64u(macBytes);
  return {
    pow_challenge: `${payload}.${macB64u}`,
    difficulty,
    expires_at: expiresAt,
    ttl_seconds: 60,
  };
}

async function tpV14VerifyPairingPow(request, env, powChallenge, powNonce) {
  const ch = String(powChallenge ?? "").trim();
  const nonce = String(powNonce ?? "").trim();
  if (!ch || !nonce) {
    return { ok: false, status: 403, error: "POW_REQUIRED" };
  }
  if (nonce.length > 64 || !/^[A-Za-z0-9_.:-]+$/.test(nonce)) {
    return { ok: false, status: 400, error: "INVALID_POW_NONCE" };
  }
  const parts = ch.split(".");
  if (parts.length !== 4) {
    return { ok: false, status: 403, error: "INVALID_POW_CHALLENGE" };
  }
  const [expStr, diffStr, rand, macB64u] = parts;
  if (!/^\d{10,16}$/.test(expStr) || !/^\d{1,2}$/.test(diffStr) || !/^[A-Za-z0-9_-]{16,44}$/.test(rand)) {
    return { ok: false, status: 403, error: "INVALID_POW_CHALLENGE" };
  }
  const expiresAt = Number(expStr);
  const difficulty = Number(diffStr);
  const minDiff = tpV14GetPairingPowDifficulty(env);
  const now = Date.now();
  if (!Number.isSafeInteger(expiresAt) || expiresAt < now || expiresAt > now + TP_V14_PAIRING_POW_TTL_MS + 5000) {
    return { ok: false, status: 403, error: "POW_EXPIRED" };
  }
  if (!Number.isInteger(difficulty) || difficulty < minDiff || difficulty > 24) {
    return { ok: false, status: 403, error: "POW_DIFFICULTY_INSUFFICIENT" };
  }
  const ipPrefix = tpV1NormalizeClientIpForRateLimit(request);
  const payload = `${expStr}.${diffStr}.${rand}`;
  const expectedMac = tpV1BytesToB64u(
    await tpV1HmacSha256Bytes(tpV1GetSessionSecret(env), `tp_v14_pow:${ipPrefix}:${payload}`)
  );
  if (!tpV1TimingSafeEqualStr(macB64u, expectedMac)) {
    return { ok: false, status: 403, error: "INVALID_POW_SIGNATURE" };
  }
  const digest = new Uint8Array(
    await crypto.subtle.digest("SHA-256", tpV1Utf8Bytes(`tp-v2-pow:${ch}:${nonce}`))
  );
  if (!tpV14HasLeadingZeroBits(digest, difficulty)) {
    return { ok: false, status: 403, error: "POW_WORK_INSUFFICIENT" };
  }
  return { ok: true, challengeId: rand, expiresAt };
}

// ============================================================================
// Hardened Telegram initData Verification (Auth-Bot only, no dup keys, <=300s)
// ============================================================================

function tpV14GetAuthBotToken(env) {
  return String(
    env?.AUTH_BOT_TOKEN || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || ""
  ).trim();
}

async function tpV14VerifyTelegramInitDataStrict(initDataRaw, authBotToken) {
  const raw = String(initDataRaw ?? "").trim();
  const token = String(authBotToken ?? "").trim();
  if (!raw || !token) return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };

  // Raw query-string duplicate-key guard BEFORE URLSearchParams decoding/coalescing
  const rawSegments = raw.split("&");
  const seenKeys = new Set();
  const kvPairs = [];
  let hashHex = "";
  let authDateRaw = "";
  let userRaw = "";
  let startParamRaw = "";

  for (const seg of rawSegments) {
    if (!seg) return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
    const eqIdx = seg.indexOf("=");
    if (eqIdx <= 0) return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
    let decodedKey = "";
    let decodedVal = "";
    try {
      decodedKey = decodeURIComponent(seg.slice(0, eqIdx).replace(/\+/g, " "));
      decodedVal = decodeURIComponent(seg.slice(eqIdx + 1).replace(/\+/g, " "));
    } catch {
      return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
    }
    if (!decodedKey || seenKeys.has(decodedKey)) {
      return { ok: false, error: "DUPLICATE_INIT_DATA_KEY" };
    }
    seenKeys.add(decodedKey);
    if (decodedKey === "hash") {
      hashHex = decodedVal.trim().toLowerCase();
      continue;
    }
    if (decodedKey === "auth_date") authDateRaw = decodedVal.trim();
    if (decodedKey === "user") userRaw = decodedVal;
    if (decodedKey === "start_param") startParamRaw = decodedVal.trim();
    kvPairs.push(`${decodedKey}=${decodedVal}`);
  }

  if (!TP_V14_HEX64_RE.test(hashHex) || !/^\d{9,12}$/.test(authDateRaw)) {
    return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
  }
  const authDateSec = Number(authDateRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (
    !Number.isSafeInteger(authDateSec) ||
    nowSec - authDateSec > TP_V14_INITDATA_MAX_AGE_SEC ||
    authDateSec > nowSec + TP_V14_INITDATA_MAX_AGE_SEC
  ) {
    return { ok: false, error: "INIT_DATA_EXPIRED" };
  }

  kvPairs.sort();
  const dataCheckString = kvPairs.join("\n");
  const secretKey = await tpV1HmacSha256Bytes("WebAppData", token);
  const computedBytes = await tpV1HmacSha256Bytes(secretKey, dataCheckString);
  const expectedBytes = tpV14HexToBytes(hashHex);
  if (!expectedBytes || expectedBytes.byteLength !== 32) {
    return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
  }
  let hmacMatch = false;
  if (typeof crypto?.subtle?.timingSafeEqual === "function") {
    hmacMatch = crypto.subtle.timingSafeEqual(computedBytes, expectedBytes);
  } else {
    hmacMatch = tpV1TimingSafeEqualStr(tpV1BytesToHex(computedBytes), hashHex);
  }
  if (!hmacMatch) {
    return { ok: false, error: "INIT_DATA_SIGNATURE_MISMATCH" };
  }

  try {
    const userObj = JSON.parse(userRaw);
    const tgIdStr = String(userObj?.id ?? "").trim();
    if (!userObj || !/^\d{1,20}$/.test(tgIdStr)) {
      return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
    }
    return {
      ok: true,
      telegramId: tgIdStr,
      username: String(userObj.username || ""),
      firstName: String(userObj.first_name || ""),
      startParam: startParamRaw,
      authDateSec,
    };
  } catch {
    return { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" };
  }
}

// ============================================================================
// Delivery Bot Pool Helper (BigInt started_bots_mask, Anti-403)
// ============================================================================

function tpV14ResolveDeliveryBotPool(env) {
  const pool = [];
  const defaultToken = String(
    env?.DELIVERY_BOT_TOKEN_0 || env?.BOT_TOKEN || env?.TELEGRAM_BOT_TOKEN || ""
  ).trim();
  const defaultUsername = String(
    env?.DELIVERY_BOT_USERNAME_0 ||
      env?.BOT_USERNAME ||
      env?.TELEGRAM_BOT_USERNAME ||
      env?.ACTIVE_BOT_USERNAME ||
      ""
  )
    .trim()
    .replace(/^@/, "");
  if (defaultToken) {
    pool.push({ slot: 0, token: defaultToken, username: defaultUsername });
  }

  const rawPoolTokens = String(env?.DELIVERY_BOT_TOKENS || "").trim();
  const rawPoolNames = String(env?.DELIVERY_BOT_USERNAMES || "").trim();
  let extraTokens = [];
  let extraNames = [];
  if (rawPoolTokens) {
    try {
      const parsed = JSON.parse(rawPoolTokens);
      if (Array.isArray(parsed)) extraTokens = parsed.map((v) => String(v || "").trim());
    } catch {
      extraTokens = rawPoolTokens
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  if (rawPoolNames) {
    try {
      const parsed = JSON.parse(rawPoolNames);
      if (Array.isArray(parsed)) extraNames = parsed.map((v) => String(v || "").trim().replace(/^@/, ""));
    } catch {
      extraNames = rawPoolNames
        .split(/[\s,;]+/)
        .map((s) => s.trim().replace(/^@/, ""))
        .filter(Boolean);
    }
  }

  for (let i = 0; i < extraTokens.length && i < 62; i++) {
    const tok = extraTokens[i];
    if (!tok) continue;
    const slot = pool.length === 0 ? i : i + 1;
    if (!pool.some((b) => b.slot === slot)) {
      pool.push({ slot, token: tok, username: extraNames[i] || "" });
    }
  }

  for (let slot = 1; slot <= 15; slot++) {
    const tok = String(env?.[`DELIVERY_BOT_TOKEN_${slot}`] || "").trim();
    if (!tok) continue;
    const uname = String(env?.[`DELIVERY_BOT_USERNAME_${slot}`] || "")
      .trim()
      .replace(/^@/, "");
    const existing = pool.find((b) => b.slot === slot);
    if (!existing) {
      pool.push({ slot, token: tok, username: uname });
    }
  }

  pool.sort((a, b) => a.slot - b.slot);
  return pool;
}

async function tpV14ResolveBotUsernameForPoolEntry(env, botEntry) {
  if (botEntry.username) return botEntry.username;
  if (botEntry.slot === 0) {
    return await tpV1ResolveActiveBotUsername(env);
  }
  try {
    const res = await fetch(`https://api.telegram.org/bot${botEntry.token}/getMe`, {
      method: "GET",
      signal: tpV1TimeoutSignal(5000),
    });
    if (res.ok) {
      const data = await res.json();
      const uname = String(data?.result?.username || "")
        .trim()
        .replace(/^@/, "");
      if (uname) return uname;
    } else {
      console.warn(
        "[tpV14Delivery] Telegram getMe returned non-OK for delivery bot slot:",
        botEntry.slot,
        res.status
      );
    }
  } catch (err) {
    console.warn(
      "[tpV14Delivery] Failed to resolve delivery bot username via getMe:",
      tpV1RedactBotToken(err?.message || String(err), botEntry.token)
    );
  }
  return `delivery_bot_${botEntry.slot}`;
}

function tpV14ParseBigIntMask(rawVal, fallback = 1n) {
  try {
    if (typeof rawVal === "bigint") return rawVal;
    if (typeof rawVal === "number" && Number.isSafeInteger(rawVal)) return BigInt(rawVal);
    const s = String(rawVal ?? "").trim();
    if (/^-?\d+$/.test(s)) return BigInt(s);
  } catch {}
  return fallback;
}

// ============================================================================
// 1. Atomic D1 DB.batch Catalog-CAS (POST /api/v1/admin/batch)
// ============================================================================

async function tpV14HandleAdminBatchCas(request, url, env) {
  const contentLenRaw = request.headers.get("Content-Length");
  if (contentLenRaw !== null && String(contentLenRaw).trim() !== "") {
    const contentLen = Number(contentLenRaw);
    if (Number.isFinite(contentLen) && contentLen > TP_V1_ADMIN_BATCH_MAX_BYTES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_ADMIN_BATCH_MAX_BYTES },
        413
      );
    }
  }

  // Fast pre-D1 Auth-Gate check (Anti-D1-Kill: reject missing admin headers with 0 D1 queries)
  const hasAdminSigHdr = Boolean(
    String(
      request.headers.get("X-Admin-Sig") ||
        request.headers.get("X-Admin-Signature") ||
        request.headers.get("X-TP-Signature") ||
        ""
    ).trim()
  );
  if (!hasAdminSigHdr) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "ADMIN_HEADERS_MISSING" }, 401);
  }

  const bodyBuf = await request.arrayBuffer();
  if (bodyBuf.byteLength > TP_V1_ADMIN_BATCH_MAX_BYTES) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAYLOAD_TOO_LARGE", max_bytes: TP_V1_ADMIN_BATCH_MAX_BYTES },
      413
    );
  }
  const rawBodyBytes = new Uint8Array(bodyBuf);
  let body = {};
  if (rawBodyBytes.byteLength > 0) {
    try {
      const parsed = JSON.parse(new TextDecoder().decode(rawBodyBytes));
      body = parsed && typeof parsed === "object" ? parsed : {};
    } catch {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_JSON" }, 400);
    }
  }

  const catalogItems = Array.isArray(body?.media_catalog)
    ? body.media_catalog
    : Array.isArray(body?.catalog_items)
      ? body.catalog_items
      : [];
  const sourceItems = Array.isArray(body?.media_sources)
    ? body.media_sources
    : Array.isArray(body?.source_items)
      ? body.source_items
      : [];
  const channelItems = Array.isArray(body?.storage_channels) ? body.storage_channels : [];
  const slabItems = Array.isArray(body?.slabs) ? body.slabs : [];
  const activeChunkItems = Array.isArray(body?.active_stream_chunks)
    ? body.active_stream_chunks
    : [];
  const merkleObj = body?.merkle && typeof body.merkle === "object" ? body.merkle : null;

  // No legacy V1 fallthrough: every POST /api/v1/admin/batch MUST use atomic V1.4 CAS
  const hasExpectedRev =
    body?.expected_catalog_revision_id !== undefined ||
    body?.expected_revision_id !== undefined;

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }

  // Verify X-Admin-Sig (incl. Origin: null block, ±60s window, adm:<nonce> replay)
  const adminGate = await tpV1VerifyAdminEd25519Gate(request, url, env, rawDb, rawBodyBytes);
  if (!adminGate.ok) {
    if (adminGate.status === 503 && adminGate.error === "D1_DAILY_WRITE_LIMIT_EXCEEDED") {
      return tpV1D1DailyWriteLimitResponse(request, url, env);
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: adminGate.error },
      adminGate.status
    );
  }
  await tpV14EnsureAdditiveSchema(rawDb);

  if (!hasExpectedRev) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "EXPECTED_CATALOG_REVISION_REQUIRED" },
      400
    );
  }

  const expectedRev = tpV1ParseNonNegInt(
    body.expected_catalog_revision_id ?? body.expected_revision_id,
    -1
  );
  if (expectedRev === null || expectedRev < 0) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_EXPECTED_CATALOG_REVISION_ID" },
      400
    );
  }
  const nextRev = expectedRev + 1;

  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const meta = await rawDb
    .prepare(
      "SELECT db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version, catalog_merkle_root FROM system_meta WHERE id = 1"
    )
    .first();
  const dbEpochId = String(meta?.db_epoch_id || "ep_default");
  const serverRev = Number(meta?.catalog_revision_id || 0);
  const currentKeyVer = Number(meta?.current_key_version || 1);
  const minWriteKeyVer = Number(meta?.min_write_key_version || 1);

  const clientEpochId = String(body?.db_epoch_id || "").trim();
  if (clientEpochId && clientEpochId !== dbEpochId) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "VERSION_CONFLICT",
        reason: "DB_EPOCH_MISMATCH",
        db_epoch_id: dbEpochId,
        server_revision_id: serverRev,
      },
      409
    );
  }

  const reqKeyVersion = Number(body?.key_version ?? currentKeyVer);
  if (!Number.isInteger(reqKeyVersion) || reqKeyVersion < minWriteKeyVer) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "KEY_VERSION_STALE",
        current_key_version: currentKeyVer,
        min_write_key_version: minWriteKeyVer,
      },
      409
    );
  }

  const now = Date.now();
  const configuredAllowlist = tpV1GetConfiguredStorageChannelAllowlist(env);
  const casWriteStmts = [];
  let channelsUpserted = 0;
  let slabsUpserted = 0;
  let catalogUpserted = 0;
  let sourcesUpserted = 0;
  let activeChunksUpserted = 0;

  for (const ch of channelItems) {
    if (!ch || typeof ch !== "object") continue;
    const channelId = tpV1NormalizeStorageChannelId(ch.channel_id);
    if (!channelId || !channelId.startsWith("-100")) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_CHANNEL_ID" },
        400
      );
    }
    const roleRaw = String(ch.role || "storage").trim();
    if (!["storage", "admin", "airlock", "parity"].includes(roleRaw)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_CHANNEL_ROLE", channel_id: channelId },
        400
      );
    }
    if (
      roleRaw === "storage" &&
      configuredAllowlist.size > 0 &&
      !configuredAllowlist.has(channelId)
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "FORBIDDEN_SOURCE_CHANNEL", channel_id: channelId },
        403
      );
    }
    const zone = String(ch.zone || "eu-central").trim().slice(0, 32);
    const accountSlot = Number(ch.account_slot || 1);
    const dcId = Number(ch.dc_id || 2);
    const isActive = ch.is_active === 0 || ch.is_active === false ? 0 : 1;
    const msgCount = tpV1ParseNonNegInt(ch.msg_count, 0) ?? 0;
    const isWritable =
      ch.is_writable === 0 || ch.is_writable === false || msgCount >= 800000 ? 0 : 1;

    casWriteStmts.push(
      rawDb
        .prepare(
          "INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, msg_count, is_writable, is_active, health_status, fail_count, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 'healthy', 0, ?9 WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10) ON CONFLICT(channel_id) DO UPDATE SET role = excluded.role, zone = excluded.zone, account_slot = excluded.account_slot, dc_id = excluded.dc_id, msg_count = excluded.msg_count, is_writable = excluded.is_writable, is_active = excluded.is_active WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10)"
        )
        .bind(
          channelId,
          roleRaw,
          zone,
          accountSlot,
          dcId,
          msgCount,
          isWritable,
          isActive,
          now,
          expectedRev
        )
    );
    channelsUpserted += 1;
  }

  for (const sl of slabItems) {
    if (!sl || typeof sl !== "object") continue;
    const slabId = String(sl.slab_id || "").trim().toLowerCase();
    const role = String(sl.role || "data").trim();
    const channelId = tpV1NormalizeStorageChannelId(sl.channel_id);
    const botApiMsgId = Number(sl.bot_api_message_id ?? 0);
    const expectedTdlibMsgId = Number(BigInt(botApiMsgId > 0 ? botApiMsgId : 0) << 20n);
    const tdlibMsgId =
      sl.tdlib_message_id !== undefined ? Number(sl.tdlib_message_id) : expectedTdlibMsgId;
    const byteSize = Number(sl.byte_size ?? TP_V14_SLAB_BYTE_SIZE);
    const slabRootHex = String(sl.slab_root_hex || "").trim().toLowerCase();
    const keyVer = Number(sl.key_version ?? reqKeyVersion);
    const activeSlots = tpV1ParseNonNegInt(sl.active_slots, 0);
    const stripeId = String(sl.stripe_id || "").trim();
    const stripePos = tpV1ParseNonNegInt(sl.stripe_pos, role === "parity" ? 4 : 0);

    if (
      !tpV14IsValidSlabId(slabId) ||
      !["data", "parity"].includes(role) ||
      !channelId.startsWith("-100") ||
      !Number.isSafeInteger(botApiMsgId) ||
      botApiMsgId <= 0 ||
      tdlibMsgId !== expectedTdlibMsgId ||
      byteSize !== TP_V14_SLAB_BYTE_SIZE ||
      !tpV14IsValidHex64(slabRootHex) ||
      activeSlots === null ||
      activeSlots > 192 ||
      stripePos === null ||
      (role === "data" && stripePos > 3) ||
      (role === "parity" && (stripePos !== 4 || !stripeId || !tpV14IsValidSafeId(stripeId)))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SLAB_RECORD", slab_id: slabId.slice(0, 64) },
        400
      );
    }
    if (keyVer < minWriteKeyVer) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "KEY_VERSION_STALE",
          current_key_version: currentKeyVer,
          min_write_key_version: minWriteKeyVer,
        },
        409
      );
    }
    if (configuredAllowlist.size > 0 && !configuredAllowlist.has(channelId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "FORBIDDEN_SOURCE_CHANNEL", channel_id: channelId },
        403
      );
    }

    casWriteStmts.push(
      rawDb
        .prepare(
          "INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12 WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?13) ON CONFLICT(slab_id) DO UPDATE SET role = excluded.role, channel_id = excluded.channel_id, bot_api_message_id = excluded.bot_api_message_id, tdlib_message_id = excluded.tdlib_message_id, slab_root_hex = excluded.slab_root_hex, key_version = excluded.key_version, active_slots = excluded.active_slots, stripe_id = excluded.stripe_id, stripe_pos = excluded.stripe_pos, updated_at = excluded.updated_at WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?13)"
        )
        .bind(
          slabId,
          role,
          channelId,
          botApiMsgId,
          tdlibMsgId,
          byteSize,
          slabRootHex,
          keyVer,
          activeSlots,
          stripeId,
          stripePos,
          now,
          expectedRev
        )
    );
    slabsUpserted += 1;
  }

  for (const item of catalogItems) {
    if (!item || typeof item !== "object") continue;
    const tmdbId = Number(item.tmdb_id || 0);
    const rawMediaType = item.media_type === undefined || item.media_type === null || item.media_type === ""
      ? (String(item.media_id || "").startsWith("tv_") ? "tv" : (String(item.media_id || "").startsWith("m_") ? "movie" : ""))
      : String(item.media_type).trim().toLowerCase();
    if (rawMediaType !== "movie" && rawMediaType !== "tv") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_TYPE", media_type: rawMediaType.slice(0, 32) },
        400
      );
    }
    const mediaType = rawMediaType;
    const mediaId = String(
      item.media_id || (mediaType === "tv" ? `tv_${tmdbId}` : `m_${tmdbId}`)
    ).trim();
    if (!mediaId || !Number.isInteger(tmdbId) || tmdbId <= 0 || !tpV14IsValidSafeId(mediaId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID", media_id: mediaId.slice(0, 64) },
        400
      );
    }
    if (mediaId.startsWith("s_")) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "LEGACY_SERIES_ID_WRITE_FORBIDDEN", media_id: mediaId },
        400
      );
    }
    const itemKeyVer = Number(item.key_version ?? reqKeyVersion);
    if (!Number.isInteger(itemKeyVer) || itemKeyVer < minWriteKeyVer) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "KEY_VERSION_STALE",
          current_key_version: currentKeyVer,
          min_write_key_version: minWriteKeyVer,
        },
        409
      );
    }
    const isDeleted =
      item.is_deleted === 1 || item.is_deleted === true || Number(item.deleted_at || 0) > 0
        ? 1
        : 0;
    const deletedAt = isDeleted ? Math.max(1, Number(item.deleted_at || now)) : 0;
    const encryptedMeta = isDeleted ? "" : String(item.encrypted_meta_b64u || "").trim();
    if (!isDeleted && !tpV14IsValidGcmEnvelopeB64u(encryptedMeta, 1024, false)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVALID_ENCRYPTED_ENVELOPE",
          field: "encrypted_meta_b64u",
          media_id: mediaId,
        },
        400
      );
    }

    casWriteStmts.push(
      rawDb
        .prepare(
          "INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10) ON CONFLICT(media_id) DO UPDATE SET tmdb_id = excluded.tmdb_id, media_type = excluded.media_type, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10) ON CONFLICT(tmdb_id, media_type) DO UPDATE SET media_id = excluded.media_id, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_meta_b64u = excluded.encrypted_meta_b64u, updated_at = excluded.updated_at WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10)"
        )
        .bind(
          mediaId,
          tmdbId,
          mediaType,
          nextRev,
          itemKeyVer,
          isDeleted,
          deletedAt,
          encryptedMeta,
          now,
          expectedRev
        )
    );
    catalogUpserted += 1;
  }

  for (const src of sourceItems) {
    if (!src || typeof src !== "object") continue;
    const tmdbId = Number(src.tmdb_id || 0);
    const season = tpV1ParseNonNegInt(src.season, 0);
    const episode = tpV1ParseNonNegInt(src.episode, 0);
    if (season === null || episode === null) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_SEASON_OR_EPISODE", media_id: String(src.media_id || "") },
        400
      );
    }
    const mediaId = String(
      src.media_id || (season > 0 || episode > 0 ? `tv_${tmdbId}` : `m_${tmdbId}`)
    ).trim();
    if (!mediaId || !Number.isInteger(tmdbId) || tmdbId <= 0 || !tpV14IsValidSafeId(mediaId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MEDIA_ID", media_id: mediaId.slice(0, 64) },
        400
      );
    }
    if (mediaId.startsWith("s_")) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "LEGACY_SERIES_ID_WRITE_FORBIDDEN", media_id: mediaId },
        400
      );
    }
    const srcKeyVer = Number(src.key_version ?? reqKeyVersion);
    if (!Number.isInteger(srcKeyVer) || srcKeyVer < minWriteKeyVer) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "KEY_VERSION_STALE",
          current_key_version: currentKeyVer,
          min_write_key_version: minWriteKeyVer,
        },
        409
      );
    }
    const isDeleted =
      src.is_deleted === 1 || src.is_deleted === true || Number(src.deleted_at || 0) > 0
        ? 1
        : 0;
    const deletedAt = isDeleted ? Math.max(1, Number(src.deleted_at || now)) : 0;
    const encryptedSources = isDeleted ? "" : String(src.encrypted_sources_b64u || "").trim();
    if (!isDeleted && !tpV14IsValidGcmEnvelopeB64u(encryptedSources, 1024, false)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "INVALID_ENCRYPTED_ENVELOPE",
          field: "encrypted_sources_b64u",
          media_id: mediaId,
        },
        400
      );
    }

    casWriteStmts.push(
      rawDb
        .prepare(
          "INSERT INTO media_sources (media_id, tmdb_id, season, episode, revision_id, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10 WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?11) ON CONFLICT(media_id, season, episode) DO UPDATE SET tmdb_id = excluded.tmdb_id, revision_id = excluded.revision_id, key_version = excluded.key_version, is_deleted = excluded.is_deleted, deleted_at = excluded.deleted_at, encrypted_sources_b64u = excluded.encrypted_sources_b64u, updated_at = excluded.updated_at WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?11)"
        )
        .bind(
          mediaId,
          tmdbId,
          season,
          episode,
          nextRev,
          srcKeyVer,
          isDeleted,
          deletedAt,
          encryptedSources,
          now,
          expectedRev
        )
    );
    sourcesUpserted += 1;
  }

  for (const ch of activeChunkItems) {
    if (!ch || typeof ch !== "object") continue;
    const sourceId = String(ch.source_id || "").trim();
    const chunkIndex = tpV1ParseNonNegInt(ch.chunk_index, -1);
    const channelId = tpV1NormalizeStorageChannelId(ch.channel_id);
    const botApiMsgId = Number(ch.bot_api_message_id ?? 0);
    const expectedTdlibMsgId =
      Number.isSafeInteger(botApiMsgId) && botApiMsgId > 0
        ? Number(BigInt(botApiMsgId) << 20n)
        : 0;
    const tdlibMsgId =
      ch.tdlib_message_id !== undefined ? Number(ch.tdlib_message_id) : expectedTdlibMsgId;
    const byteOffset = tpV1ParseNonNegInt(ch.byte_offset, 0);
    const byteSize = tpV1ParseNonNegInt(ch.byte_size, 0);
    const sha256 = String(ch.sha256 || "").trim().toLowerCase();

    if (
      !sourceId ||
      !tpV14IsValidSafeId(sourceId) ||
      chunkIndex === null ||
      chunkIndex < 0 ||
      !channelId.startsWith("-100") ||
      !Number.isSafeInteger(botApiMsgId) ||
      botApiMsgId <= 0 ||
      tdlibMsgId !== expectedTdlibMsgId ||
      byteOffset === null ||
      byteSize === null ||
      (sha256 !== "" && !tpV14IsValidHex64(sha256))
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_ACTIVE_STREAM_CHUNK", source_id: sourceId.slice(0, 64) },
        400
      );
    }
    if (configuredAllowlist.size > 0 && !configuredAllowlist.has(channelId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "FORBIDDEN_SOURCE_CHANNEL", channel_id: channelId },
        403
      );
    }

    casWriteStmts.push(
      rawDb
        .prepare(
          "INSERT INTO active_stream_chunks (source_id, chunk_index, channel_id, bot_api_message_id, tdlib_message_id, byte_offset, byte_size, sha256, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10) ON CONFLICT(source_id, chunk_index) DO UPDATE SET channel_id = excluded.channel_id, bot_api_message_id = excluded.bot_api_message_id, tdlib_message_id = excluded.tdlib_message_id, byte_offset = excluded.byte_offset, byte_size = excluded.byte_size, sha256 = excluded.sha256, created_at = excluded.created_at WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?10)"
        )
        .bind(
          sourceId,
          chunkIndex,
          channelId,
          botApiMsgId,
          tdlibMsgId,
          byteOffset,
          byteSize,
          sha256,
          now,
          expectedRev
        )
    );
    activeChunksUpserted += 1;
  }

  if (casWriteStmts.length > TP_V14_MAX_CAS_WRITE_STMTS) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "BATCH_TOO_LARGE",
        max_items: TP_V14_MAX_CAS_WRITE_STMTS,
        received_items: casWriteStmts.length,
      },
      400
    );
  }

  // Optional RFC-6962 Merkle Checkpoint verification & atomic commit
  let finalMetaStmt;
  if (merkleObj) {
    const merkleItemCount = tpV1ParseNonNegInt(merkleObj.merkle_item_count, -1);
    const catalogMerkleRoot = String(merkleObj.catalog_merkle_root || "").trim().toLowerCase();
    const currentServerMerkleRoot = String(meta?.catalog_merkle_root || "").trim().toLowerCase();
    const prevMerkleRoot = String(
      merkleObj.prev_catalog_merkle_root ?? currentServerMerkleRoot
    )
      .trim()
      .toLowerCase();
    const revSetHash = String(merkleObj.revocation_set_hash || "").trim().toLowerCase();
    const rootSigB64u = String(merkleObj.catalog_root_sig_b64u || "").trim();

    if (
      merkleItemCount === null ||
      merkleItemCount < 0 ||
      !tpV14IsValidHex64(catalogMerkleRoot) ||
      (prevMerkleRoot !== "" && !tpV14IsValidHex64(prevMerkleRoot)) ||
      !tpV14IsValidHex64(revSetHash) ||
      !rootSigB64u
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MERKLE_CHECKPOINT" },
        400
      );
    }
    if (prevMerkleRoot !== currentServerMerkleRoot) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "VERSION_CONFLICT",
          reason: "MERKLE_PREV_ROOT_MISMATCH",
          db_epoch_id: dbEpochId,
          server_revision_id: serverRev,
          server_merkle_root: currentServerMerkleRoot,
        },
        409
      );
    }
    const adminPubKey = tpV1NormalizeAdminPubKeyB64u(
      env?.ADMIN_ED25519_PUBLIC_KEY || env?.TELEPORT_ADMIN_PUBKEY || ""
    );
    const merkleMsg = tpV14BuildMerkleSignMessage(
      nextRev,
      merkleItemCount,
      catalogMerkleRoot,
      revSetHash,
      prevMerkleRoot
    );
    const validMerkleSig =
      Boolean(merkleMsg) &&
      (await tpV14VerifyEd25519StrictB64u(adminPubKey, merkleMsg, rootSigB64u));
    if (!validMerkleSig) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_MERKLE_SIGNATURE" },
        403
      );
    }

    finalMetaStmt = rawDb
      .prepare(
        "UPDATE system_meta SET catalog_revision_id = ?1, merkle_item_count = ?2, catalog_merkle_root = ?3, prev_catalog_merkle_root = ?4, revocation_set_hash = ?5, catalog_root_sig_b64u = ?6, updated_at = ?7 WHERE id = 1 AND catalog_revision_id = ?8 AND catalog_merkle_root = ?4"
      )
      .bind(
        nextRev,
        merkleItemCount,
        catalogMerkleRoot,
        prevMerkleRoot,
        revSetHash,
        rootSigB64u,
        now,
        expectedRev
      );
  } else {
    finalMetaStmt = rawDb
      .prepare(
        "UPDATE system_meta SET catalog_revision_id = ?1, updated_at = ?2 WHERE id = 1 AND catalog_revision_id = ?3"
      )
      .bind(nextRev, now, expectedRev);
  }

  // Last statement in DB.batch MUST be the guarded system_meta CAS bump (CONTRACT.md §4.3)
  const txRes = await tpV1RunD1BatchWithRetry(rawDb, [...casWriteStmts, finalMetaStmt]);
  const lastRes = Array.isArray(txRes) ? txRes[txRes.length - 1] : null;
  if (Number(lastRes?.meta?.changes ?? 0) !== 1) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const latestMeta = await rawDb
      .prepare("SELECT db_epoch_id, catalog_revision_id FROM system_meta WHERE id = 1")
      .first();
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "VERSION_CONFLICT",
        db_epoch_id: String(latestMeta?.db_epoch_id || dbEpochId),
        server_revision_id: Number(latestMeta?.catalog_revision_id ?? serverRev),
      },
      409
    );
  }

  tpV1InvalidateCatalogHeadCache();
  if (typeof tpV1PublishCatalogHeadToKv === "function") {
    void tpV1PublishCatalogHeadToKv(
      env,
      {
        db_epoch_id: dbEpochId,
        catalog_head_rev: nextRev,
        current_key_version: Number(meta?.current_key_version || 1),
        min_write_key_version: Number(meta?.min_write_key_version || 1),
      },
      url
    ).catch(() => {});
  }
  if (slabItems.length > 0 && env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.put === "function") {
    // Mirror opaque slab routing (slab_id -> channel_id + bot_api_message_id, ZERO titles/filenames)
    // so Bot Delivery continues working even if D1 is completely down or quota-exhausted.
    const mirrorCap = Math.min(slabItems.length, 32);
    for (let si = 0; si < mirrorCap; si++) {
      const sl = slabItems[si];
      if (!sl || String(sl.role || "data") !== "data") continue;
      const sid = String(sl.slab_id || "").trim().toLowerCase();
      const cid = tpV1NormalizeStorageChannelId(sl.channel_id);
      const mid = Number(sl.bot_api_message_id || 0);
      if (tpV14IsValidSlabId(sid) && cid && Number.isSafeInteger(mid) && mid > 0) {
        const routeObj = {
          c: cid,
          m: mid,
          r: String(sl.slab_root_hex || ""),
          kv: Number(sl.key_version || 1),
        };
        if (typeof tpV14CacheSlabRouteInRam === "function") {
          tpV14CacheSlabRouteInRam(sid, routeObj);
        }
        void env.MOVIE_SAVED.put(`tp_slab_route_v1:${sid}`, JSON.stringify(routeObj)).catch(() => {});
      }
    }
  }
  if (channelItems.length > 0 && typeof tpV1InvalidateStorageChannelsEmptyCache === "function") {
    tpV1InvalidateStorageChannelsEmptyCache(rawDb);
  }
  if (typeof tpV20MarkVipWatchAlertsAvailable === "function") {
    const newlyAddedMediaIds = [];
    for (const item of catalogItems) {
      if (!item || typeof item !== "object" || item.is_deleted === 1 || item.is_deleted === true) continue;
      const tmdbId = Number(item.tmdb_id || 0);
      const rawType = String(item.media_type || "").trim().toLowerCase();
      const mid = String(item.media_id || (rawType === "tv" ? `tv_${tmdbId}` : `m_${tmdbId}`)).trim();
      if (mid) newlyAddedMediaIds.push(mid);
    }
    for (const src of sourceItems) {
      if (!src || typeof src !== "object" || src.is_deleted === 1 || src.is_deleted === true) continue;
      const mid = String(src.media_id || "").trim();
      if (mid) newlyAddedMediaIds.push(mid);
    }
    if (newlyAddedMediaIds.length > 0) {
      try {
        await tpV20MarkVipWatchAlertsAvailable(env, rawDb, newlyAddedMediaIds);
      } catch (alertErr) {
        console.warn("[tpV14AdminBatchCas] vip watch alert trigger skipped:", String(alertErr?.message || alertErr));
      }
    }
  }
  return tpV1JsonResponse(request, url, env, {
    ok: true,
    db_epoch_id: dbEpochId,
    revision_id: nextRev,
    catalog_revision_id: nextRev,
    catalog_upserted: catalogUpserted,
    sources_upserted: sourcesUpserted,
    slabs_upserted: slabsUpserted,
    channels_upserted: channelsUpserted,
    active_stream_chunks_upserted: activeChunksUpserted,
  });
}

// ============================================================================
// 1b. Composite Keyset-Pagination for Sources & Catalog Sync
// ============================================================================

function tpV1BuildEdgeCacheKey(url, cachePath) {
  const origin =
    url && typeof url.origin === "string" && /^https?:\/\/[^/\s]+$/i.test(url.origin)
      ? url.origin
      : "https://internal.cache";
  const cleanPath = String(cachePath || "").startsWith("/")
    ? String(cachePath)
    : `/${String(cachePath || "")}`;
  return `${origin}/__tp_cache${cleanPath}`;
}

async function tpV14HandleSourcesSync(request, url, env, ctx) {
  if (!tpV1HasAnyAuthHeader(request)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
  }
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }

  // Parse query parameters purely in-memory first (400 errors are still emitted only after auth succeeds)
  const sinceRevision = tpV1ParseNonNegInt(url.searchParams.get("since_revision"), 0);
  const cursorRevParam =
    url.searchParams.get("cursor_rev") ??
    url.searchParams.get("cursor_revision_id") ??
    url.searchParams.get("after_revision_id");
  const cursorMediaIdParam =
    url.searchParams.get("cursor_media_id") ??
    url.searchParams.get("cursor_id") ??
    url.searchParams.get("after_media_id");
  const cursorSeasonParam = url.searchParams.get("cursor_season");
  const cursorEpisodeParam = url.searchParams.get("cursor_episode");

  const hasCompositeCursor =
    (cursorRevParam !== null && String(cursorRevParam).trim() !== "") ||
    (cursorMediaIdParam !== null && String(cursorMediaIdParam).trim() !== "");

  let cursorValid = true;
  let boundRev = 0;
  let boundMediaId = "";
  let boundSeason = -1;
  let boundEpisode = -1;

  if (sinceRevision !== null) {
    if (hasCompositeCursor) {
      const parsedCursorRev = tpV1ParseNonNegInt(cursorRevParam, 0);
      const parsedMediaId = String(cursorMediaIdParam || "").trim();
      const parsedSeason =
        cursorSeasonParam !== null && String(cursorSeasonParam).trim() !== ""
          ? tpV1ParseNonNegInt(cursorSeasonParam, 0)
          : 0;
      const parsedEpisode =
        cursorEpisodeParam !== null && String(cursorEpisodeParam).trim() !== ""
          ? tpV1ParseNonNegInt(cursorEpisodeParam, 0)
          : 0;
      if (
        parsedCursorRev === null ||
        parsedSeason === null ||
        parsedEpisode === null ||
        (parsedMediaId && !tpV14IsValidSafeId(parsedMediaId))
      ) {
        cursorValid = false;
      } else {
        boundRev = Math.max(sinceRevision, parsedCursorRev);
        boundMediaId = parsedMediaId;
        boundSeason = parsedMediaId ? parsedSeason : -1;
        boundEpisode = parsedMediaId ? parsedEpisode : -1;
      }
    } else if (sinceRevision > 0) {
      // Strictly > sinceRevision starting at (sinceRevision + 1, '', -1, -1)
      boundRev = sinceRevision + 1;
      boundMediaId = "";
      boundSeason = -1;
      boundEpisode = -1;
    }
  }

  const rawLimitParam = url.searchParams.get("limit");
  const parsedLimit =
    rawLimitParam !== null && String(rawLimitParam).trim() !== "" ? Number(rawLimitParam) : 250;
  const effectiveLimit = Number.isFinite(parsedLimit)
    ? Math.min(250, Math.max(1, Math.floor(parsedLimit)))
    : 250;
  const queryLimit = effectiveLimit + 1;
  const clientEpochParam = String(url.searchParams.get("db_epoch_id") || "").trim();
  const ifNoneMatch = String(request.headers.get("If-None-Match") || "").trim();

  // Speculatively batch [auth, sourcesKeysetSeek] into 1 D1 round-trip ONLY on true cold misses
  const warmHead =
    typeof tpV1CatalogHeadCache === "object" &&
    tpV1CatalogHeadCache &&
    tpV1CatalogHeadCache.db_epoch_id
      ? tpV1CatalogHeadCache
      : null;
  const warmRev = warmHead ? Number(warmHead.catalog_head_rev || 0) : 0;
  const warmEpoch = warmHead ? String(warmHead.db_epoch_id || "") : "";
  const warmCacheKey =
    warmEpoch && warmRev > 0
      ? tpV1BuildEdgeCacheKey(
          url,
          `/srcsnap/${encodeURIComponent(warmEpoch)}/${warmRev}/${boundRev}/${encodeURIComponent(boundMediaId || "_")}/${boundSeason}/${boundEpisode}/${effectiveLimit}`
        )
      : "";
  const hasWarmRamHit = Boolean(
    warmCacheKey &&
      typeof tpV1GetCatalogSnapRam === "function" &&
      tpV1GetCatalogSnapRam(warmCacheKey)
  );
  const warmClientOnHead = Boolean(
    warmRev > 0 &&
      (!clientEpochParam || clientEpochParam === warmEpoch) &&
      !hasCompositeCursor &&
      sinceRevision !== null &&
      sinceRevision >= warmRev
  );

  const edgeCachePre =
    typeof caches !== "undefined" && caches?.default ? caches.default : null;
  const isSourcesSyncEdgeCapable = Boolean(
    edgeCachePre && url && url.hostname && !/\.workers\.dev$/i.test(url.hostname)
  );
  let preMatchedSourcesSyncEdgeHit = null;
  if (
    isSourcesSyncEdgeCapable &&
    warmCacheKey &&
    !ifNoneMatch &&
    !hasWarmRamHit &&
    !warmClientOnHead
  ) {
    try {
      preMatchedSourcesSyncEdgeHit = await edgeCachePre.match(warmCacheKey);
    } catch {}
  }

  let caller = null;
  let batchedSourcesRes = null;
  const canSpeculateBatch =
    sinceRevision !== null &&
    cursorValid &&
    !ifNoneMatch &&
    !hasWarmRamHit &&
    !warmClientOnHead &&
    !preMatchedSourcesSyncEdgeHit &&
    (!isSourcesSyncEdgeCapable || Boolean(warmCacheKey)) &&
    typeof tpV1ResolveAuthenticatedCallerWithBatch === "function";

  if (canSpeculateBatch) {
    const resolved = await tpV1ResolveAuthenticatedCallerWithBatch(
      request,
      env,
      rawDb,
      () => [
        rawDb
          .prepare(
            "SELECT revision_id, media_id, tmdb_id, season, episode, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at FROM media_sources WHERE (revision_id, media_id, season, episode) > (?1, ?2, ?3, ?4) AND revision_id <= COALESCE((SELECT CASE WHEN catalog_revision_id > 0 THEN catalog_revision_id ELSE 9223372036854775807 END FROM system_meta WHERE id = 1), 9223372036854775807) ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?5"
          )
          .bind(boundRev, boundMediaId, boundSeason, boundEpisode, queryLimit),
      ]
    );
    caller = resolved.caller;
    if (Array.isArray(resolved.batchResults) && resolved.batchResults.length >= 1) {
      batchedSourcesRes = resolved.batchResults[0] || null;
    }
  } else {
    caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb);
  }

  if (!caller) {
    return tpV1AuthRejectedResponse(request, url, env);
  }
  if (
    caller.device_id &&
    !caller.device_revocation_checked &&
    (await tpV14IsDeviceRevoked(rawDb, caller.device_id))
  ) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_REVOKED" }, 403);
  }
  if (caller.shadow_quarantine) {
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      scope: "sources",
      db_epoch_id: caller.db_epoch_id,
      catalog_head_rev: caller.catalog_revision_id,
      has_more: false,
      items: [],
    });
  }
  if (sinceRevision === null) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_SINCE_REVISION" }, 400);
  }
  if (!cursorValid) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_CURSOR" }, 400);
  }

  const headMeta = await tpV1GetCatalogHeadMeta(rawDb, caller);
  const dbEpochId = headMeta.db_epoch_id || caller.db_epoch_id || "ep_default";
  const catalogHeadRev = Number(headMeta.catalog_head_rev || 0);
  const currentKeyVersion = Number(headMeta.current_key_version || caller.current_key_version || 1);
  const minWriteKeyVersion = Number(
    headMeta.min_write_key_version || caller.min_write_key_version || 1
  );

  const headEtag = `W/"tp1-src-${dbEpochId}-${catalogHeadRev}-head"`;
  const canonicalEtag = `W/"tp1-src-${dbEpochId}-${catalogHeadRev}-${boundRev}-${boundMediaId || "_"}-${boundSeason}-${boundEpisode}-${effectiveLimit}"`;
  const sourcesCacheKey = tpV1BuildEdgeCacheKey(
    url,
    `/srcsnap/${encodeURIComponent(dbEpochId)}/${catalogHeadRev}/${boundRev}/${encodeURIComponent(boundMediaId || "_")}/${boundSeason}/${boundEpisode}/${effectiveLimit}`
  );
  const normIfNoneMatch = ifNoneMatch.replace(/^W\//, "");
  const epochMatchesClient =
    (!clientEpochParam || clientEpochParam === dbEpochId) &&
    (!ifNoneMatch || ifNoneMatch.includes(`tp1-src-${dbEpochId}-`));

  const matchesHeadOrPageEtag =
    epochMatchesClient &&
    Boolean(ifNoneMatch) &&
    (ifNoneMatch === headEtag ||
      normIfNoneMatch === headEtag.replace(/^W\//, "") ||
      ifNoneMatch === canonicalEtag ||
      normIfNoneMatch === canonicalEtag.replace(/^W\//, ""));

  if (
    matchesHeadOrPageEtag ||
    (epochMatchesClient &&
      catalogHeadRev > 0 &&
      !hasCompositeCursor &&
      sinceRevision >= catalogHeadRev)
  ) {
    return new Response(null, {
      status: 304,
      headers: tpV1BuildHeaders(request, url, env, {
        "Cache-Control": "private, no-store",
        "ETag": matchesHeadOrPageEtag && (ifNoneMatch === canonicalEtag || normIfNoneMatch === canonicalEtag.replace(/^W\//, "")) ? canonicalEtag : headEtag,
        "X-DB-Epoch-Id": dbEpochId,
      }),
    });
  }

  // 1. Check Isolate-RAM Cache (0 D1 reads, 0 Cache API subrequests)
  if (catalogHeadRev > 0 && typeof tpV1GetCatalogSnapRam === "function") {
    const ramHit = tpV1GetCatalogSnapRam(sourcesCacheKey);
    if (ramHit) {
      return new Response(ramHit.jsonString, {
        status: 200,
        headers: tpV1BuildHeaders(request, url, env, {
          "Content-Type": "application/json; charset=utf-8",
          "Cache-Control": "private, no-store",
          "ETag": ramHit.etag || canonicalEtag,
          "X-DB-Epoch-Id": dbEpochId,
        }),
      });
    }
  }

  // 2. Check Cloudflare Edge Cache (caches.default — 0 D1 reads across users/devices!)
  const edgeCache =
    catalogHeadRev > 0 && typeof caches !== "undefined" && caches?.default ? caches.default : null;
  if (edgeCache && !batchedSourcesRes) {
    try {
      const edgeHit =
        preMatchedSourcesSyncEdgeHit && sourcesCacheKey === warmCacheKey
          ? preMatchedSourcesSyncEdgeHit
          : await edgeCache.match(sourcesCacheKey);
      if (edgeHit) {
        const cachedText = await edgeHit.text();
        const edgeEtag = edgeHit.headers.get("ETag") || canonicalEtag;
        if (typeof tpV1PutCatalogSnapRam === "function") {
          tpV1PutCatalogSnapRam(sourcesCacheKey, cachedText, edgeEtag);
        }
        return new Response(cachedText, {
          status: 200,
          headers: tpV1BuildHeaders(request, url, env, {
            "Content-Type": "application/json; charset=utf-8",
            "Cache-Control": "private, no-store",
            "ETag": edgeEtag,
            "X-DB-Epoch-Id": dbEpochId,
          }),
        });
      }
    } catch {}
  }

  // 3. Exact LIMIT + 1 SQLite Row-Value Keyset Seek on idx_media_sources_revision (0 Temp B-Tree, ~200x fewer D1 reads!)
  // media_sources & idx_media_sources_revision are already created by ensureD1Schema; only fall back to
  // tpV14EnsureAdditiveSchema on legacy pre-v1.4 databases if a column/table is missing.
  const runSourcesSyncQuery = () =>
    catalogHeadRev > 0
      ? rawDb
          .prepare(
            "SELECT revision_id, media_id, tmdb_id, season, episode, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at FROM media_sources WHERE (revision_id, media_id, season, episode) > (?1, ?2, ?3, ?4) AND revision_id <= ?5 ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?6"
          )
          .bind(boundRev, boundMediaId, boundSeason, boundEpisode, catalogHeadRev, queryLimit)
          .all()
      : rawDb
          .prepare(
            "SELECT revision_id, media_id, tmdb_id, season, episode, key_version, is_deleted, deleted_at, encrypted_sources_b64u, updated_at FROM media_sources WHERE (revision_id, media_id, season, episode) > (?1, ?2, ?3, ?4) ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC LIMIT ?5"
          )
          .bind(boundRev, boundMediaId, boundSeason, boundEpisode, queryLimit)
          .all();

  let res = batchedSourcesRes;
  if (!res) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      res = await runSourcesSyncQuery();
    } catch (srcQueryErr) {
      const msg = String(srcQueryErr?.message || srcQueryErr?.cause?.message || srcQueryErr || "");
      if (/no such column|no such table/i.test(msg)) {
        await tpV14EnsureAdditiveSchema(rawDb);
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        res = await runSourcesSyncQuery();
      } else {
        throw srcQueryErr;
      }
    }
  }

  const allRows = (res?.results || []).map((r) => ({
    media_id: String(r.media_id),
    tmdb_id: Number(r.tmdb_id),
    season: Number(r.season || 0),
    episode: Number(r.episode || 0),
    revision_id: Number(r.revision_id),
    key_version: Number(r.key_version),
    is_deleted: Number(r.is_deleted || 0),
    deleted_at: Number(r.deleted_at || 0),
    encrypted_sources_b64u: String(r.encrypted_sources_b64u || ""),
    updated_at: Number(r.updated_at || 0),
  }));

  const hasMore = allRows.length > effectiveLimit;
  const pageRows = hasMore ? allRows.slice(0, effectiveLimit) : allRows;
  const lastRow = pageRows.length > 0 ? pageRows[pageRows.length - 1] : null;
  const nextCursor = lastRow
    ? {
        cursor_rev: lastRow.revision_id,
        cursor_revision_id: lastRow.revision_id,
        cursor_media_id: lastRow.media_id,
        cursor_id: lastRow.media_id,
        cursor_season: lastRow.season,
        cursor_episode: lastRow.episode,
      }
    : {
        cursor_rev: catalogHeadRev,
        cursor_revision_id: catalogHeadRev,
        cursor_media_id: boundMediaId,
        cursor_id: boundMediaId,
        cursor_season: Math.max(0, boundSeason),
        cursor_episode: Math.max(0, boundEpisode),
      };

  const pageEtag = hasMore ? canonicalEtag : headEtag;
  const payloadObj = {
    ok: true,
    scope: "sources",
    db_epoch_id: dbEpochId,
    catalog_head_rev: catalogHeadRev,
    head_etag: headEtag,
    current_key_version: currentKeyVersion,
    min_write_key_version: minWriteKeyVersion,
    limit: effectiveLimit,
    has_more: hasMore,
    next_cursor: nextCursor,
    items: pageRows,
  };
  const jsonString = JSON.stringify(payloadObj);

  // Never cache empty stale deltas in RAM or Cloudflare caches.default (anti-cache-poisoning invariant)
  const safeToCacheSourcesPage =
    catalogHeadRev > 0 &&
    pageRows.length > 0 &&
    (!lastRow || lastRow.revision_id <= catalogHeadRev);

  if (safeToCacheSourcesPage) {
    if (typeof tpV1PutCatalogSnapRam === "function") {
      tpV1PutCatalogSnapRam(sourcesCacheKey, jsonString, pageEtag);
    }
    if (edgeCache) {
      const putPromise = edgeCache
        .put(
          sourcesCacheKey,
          new Response(jsonString, {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Cache-Control": "public, max-age=86400",
              "ETag": pageEtag,
            },
          })
        )
        .catch(() => {});
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(putPromise);
      }
    }
  }

  return new Response(jsonString, {
    status: 200,
    headers: tpV1BuildHeaders(request, url, env, {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "private, no-store",
      "ETag": pageEtag,
      "X-DB-Epoch-Id": dbEpochId,
    }),
  });
}

// ============================================================================
// 2. Delivery-Routing-Guard (POST /api/v1/stream/request-slab & slab_id mode)
// ============================================================================

const tpV14BotStartProbeCooldown = new Map();
const TP_V14_BOT_START_PROBE_COOLDOWN_MS = 15_000;

/**
 * Restores a bot slot bit in `allowed_users.started_bots_mask` when a user interacts with
 * the delivery bot (e.g. `/start` or `/start play` in a private chat).
 * Zero-Knowledge: computes HMAC-SHA256 in RAM and NEVER stores plaintext chat_id in D1.
 */
async function tpV14MarkDeliveryBotStartedForTelegramUser(env, telegramUserId, botSlotIndex = 0) {
  try {
    const cleanTgId = String(telegramUserId ?? "").trim();
    if (!tpV1IsValidTelegramUserId(cleanTgId)) return false;
    const rawDb = typeof tpV1GetReadyDb === "function" ? await tpV1GetReadyDb(env) : null;
    if (!rawDb) return false;
    const slot = Number.isInteger(Number(botSlotIndex)) && Number(botSlotIndex) >= 0 && Number(botSlotIndex) <= 50
      ? Number(botSlotIndex)
      : 0;
    const bitVal = Number(1n << BigInt(slot));
    const tgHash = await tpV1ComputeUserHash(env, cleanTgId);
    const now = Date.now();
    const stmts = [
      rawDb
        .prepare(
          "UPDATE allowed_users SET started_bots_mask = (COALESCE(started_bots_mask, 0) | ?1), updated_at = ?2 WHERE user_hash = ?3 AND (COALESCE(started_bots_mask, 0) & ?1) = 0"
        )
        .bind(bitVal, now, tgHash),
      rawDb
        .prepare(
          "UPDATE allowed_users SET started_bots_mask = (COALESCE(started_bots_mask, 0) | ?1), updated_at = ?2 WHERE user_hash IN (SELECT DISTINCT user_hash FROM user_devices WHERE delivery_tg_hash = ?3 AND revoked_at IS NULL) AND (COALESCE(started_bots_mask, 0) & ?1) = 0"
        )
        .bind(bitVal, now, tgHash),
    ];
    try {
      if (typeof tpV14EnsureAdditiveSchema === "function") {
        await tpV14EnsureAdditiveSchema(rawDb);
      }
      stmts.push(
        rawDb
          .prepare(
            "UPDATE allowed_users SET started_bots_mask = (COALESCE(started_bots_mask, 0) | ?1), updated_at = ?2 WHERE user_hash IN (SELECT DISTINCT owner_user_hash FROM guest_passes WHERE delivery_tg_hash = ?3 AND is_revoked = 0 AND expires_at > ?4) AND (COALESCE(started_bots_mask, 0) & ?1) = 0"
          )
          .bind(bitVal, now, tgHash, now)
      );
    } catch (_gpErr) {}
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await tpV1RunD1BatchWithRetry(rawDb, stmts);
    return true;
  } catch (err) {
    console.warn("[tpV14Delivery] Failed to restore started_bots_mask from webhook:", err?.message || err);
    return false;
  }
}

const tpV14SlabRouteRamCache = new Map();
const tpV14RamDeliveryDedupCache = new Map();

function tpV14CacheSlabRouteInRam(slabId, routeObj) {
  if (!slabId || !routeObj) return;
  if (tpV14SlabRouteRamCache.size >= 512 && !tpV14SlabRouteRamCache.has(slabId)) {
    const oldest = tpV14SlabRouteRamCache.keys().next().value;
    if (oldest !== undefined) tpV14SlabRouteRamCache.delete(oldest);
  }
  tpV14SlabRouteRamCache.set(slabId, {
    ...routeObj,
    expiresAt: Date.now() + 10 * 60 * 1000,
  });
}

function tpV14GetSlabRouteFromRam(slabId) {
  const hit = tpV14SlabRouteRamCache.get(slabId);
  if (!hit) return null;
  if (hit.expiresAt <= Date.now()) {
    tpV14SlabRouteRamCache.delete(slabId);
    return null;
  }
  return hit;
}

function tpV14PutRamDeliveryDedup(key, entry) {
  if (!key || !entry) return;
  if (tpV14RamDeliveryDedupCache.size >= 512 && !tpV14RamDeliveryDedupCache.has(key)) {
    const oldest = tpV14RamDeliveryDedupCache.keys().next().value;
    if (oldest !== undefined) tpV14RamDeliveryDedupCache.delete(oldest);
  }
  tpV14RamDeliveryDedupCache.set(key, entry);
}

async function tpV14HandleRequestSlab(request, url, env, ctx, preParsedBody = null) {
  if (!tpV1HasAnyAuthHeader(request)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
  }

  let body = preParsedBody;
  if (!body) {
    const parsedBody = await tpV1ReadJsonBodyLimited(request);
    if (!parsedBody.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
        parsedBody.status
      );
    }
    body = parsedBody.body;
  }

  let rawDb = null;
  let d1DegradedMode = false;
  try {
    rawDb = await tpV1GetReadyDb(env);
  } catch (dbInitErr) {
    if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(dbInitErr)) {
      d1DegradedMode = true;
      rawDb = null;
    } else {
      throw dbInitErr;
    }
  }
  if (!rawDb) {
    d1DegradedMode = true;
  }

  // Auth gate strictly BEFORE any delivery D1/KV query (with stateless tp1s fallback ONLY when D1 is unavailable)
  let caller = null;
  if (rawDb) {
    try {
      caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
    } catch (authErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(authErr)) {
        d1DegradedMode = true;
        rawDb = null;
      } else {
        throw authErr;
      }
    }
  }
  if (!caller && d1DegradedMode && typeof tpV1ResolveStatelessTp1sCaller === "function") {
    caller = await tpV1ResolveStatelessTp1sCaller(request, env, body);
  }
  if (!caller) {
    if (d1DegradedMode && !TP_V1_REVOKED_REQUEST_MAP.get(request)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    return tpV1AuthRejectedResponse(request, url, env);
  }

  const deviceId = String(
    caller.device_id ||
      body?.device_id ||
      request.headers.get("X-Device-Id") ||
      request.headers.get("X-TP-Device-Id") ||
      "default"
  ).trim();
  if (!tpV14IsValidSafeId(deviceId)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_ID" }, 400);
  }

  // 5s cached Grow-Only device_revocations check (plus RAM set in degraded mode)
  if (typeof tpV1IsDeviceRevokedInRam === "function" && tpV1IsDeviceRevokedInRam(deviceId)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_REVOKED" }, 403);
  }
  if (rawDb) {
    try {
      if (await tpV14IsDeviceRevoked(rawDb, deviceId)) {
        return tpV1JsonResponse(request, url, env, { ok: false, error: "DEVICE_REVOKED" }, 403);
      }
    } catch (revErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(revErr)) {
        d1DegradedMode = true;
      } else {
        throw revErr;
      }
    }
  }
  if (caller.shadow_quarantine || caller.status === "shadow_quarantine") {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "SHADOW_QUARANTINE" }, 403);
  }

  // Hard reject any client-supplied raw channel/message routing parameters
  const forbiddenRoutingFields = [
    "channel_id",
    "source_chat_id",
    "message_id",
    "source_message_id",
    "bot_api_message_id",
    "tdlib_message_id",
  ];
  for (const f of forbiddenRoutingFields) {
    if (body?.[f] !== undefined && body?.[f] !== null && String(body[f]).trim() !== "") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RAW_ROUTING_FORBIDDEN", field: f },
        400
      );
    }
  }

  const forceRefresh = body?.force_refresh === true || body?.force_redeliver === true;
  const slabRl = tpV1CheckScopedRateLimit(`req_slab:${caller.user_hash}`, 90, 60000);
  if (!slabRl.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMITED", retry_after_ms: slabRl.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(slabRl.retryAfterSec) }
    );
  }
  if (forceRefresh) {
    const forceRl = tpV1CheckScopedRateLimit(`req_slab_force:${caller.user_hash}`, 6, 60000);
    if (!forceRl.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "RATE_LIMITED", retry_after_ms: forceRl.retryAfterSec * 1000 },
        429,
        { "Retry-After": String(forceRl.retryAfterSec) }
      );
    }
  }

  const slabId = String(body?.slab_id || "").trim().toLowerCase();
  const targetChatId = String(body?.target_chat_id || "").trim();
  if (!tpV14IsValidSlabId(slabId)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_SLAB_ID" }, 400);
  }
  if (!tpV1IsValidTelegramUserId(targetChatId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_TARGET_CHAT_ID" },
      400
    );
  }

  let schemaCaps = { hasSlabDeliveryPk: true };
  if (rawDb && !d1DegradedMode) {
    try {
      schemaCaps = await tpV14EnsureAdditiveSchema(rawDb);
    } catch (scErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(scErr)) {
        d1DegradedMode = true;
      } else {
        throw scErr;
      }
    }
  }

  // Zero-Knowledge target_chat_id binding check
  const targetChatHash = await tpV1ComputeUserHash(env, targetChatId);
  if (caller.is_guest) {
    let guestDeliveryHash = String(caller.delivery_tg_hash || "");
    if (!guestDeliveryHash && caller.guest_pass_id && rawDb && !d1DegradedMode) {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const gpRow = await rawDb
        .prepare(
          "SELECT delivery_tg_hash FROM guest_passes WHERE pass_id = ?1 AND owner_user_hash = ?2 AND is_revoked = 0 AND expires_at > ?3 AND (device_id = '' OR device_id = ?4)"
        )
        .bind(caller.guest_pass_id, caller.user_hash, Date.now(), deviceId)
        .first();
      guestDeliveryHash = String(gpRow?.delivery_tg_hash || "");
    }
    if (!guestDeliveryHash || !tpV1TimingSafeEqualStr(targetChatHash, guestDeliveryHash)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TARGET_CHAT_MISMATCH" }, 403);
    }
  } else {
    const hasPreloadedDeliveryHash =
      caller.delivery_tg_hash !== undefined &&
      (!caller.device_id || caller.device_id === deviceId);
    let deviceDeliveryHash = hasPreloadedDeliveryHash
      ? String(caller.delivery_tg_hash ?? "")
      : "";
    if (!hasPreloadedDeliveryHash && deviceId !== "default" && rawDb && !d1DegradedMode) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const devRow = await rawDb
          .prepare(
            "SELECT delivery_tg_hash FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL"
          )
          .bind(caller.user_hash, deviceId)
          .first();
        deviceDeliveryHash = String(devRow?.delivery_tg_hash || "");
      } catch (devErr) {
        if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(devErr)) {
          d1DegradedMode = true;
        } else {
          throw devErr;
        }
      }
    }
    const matchesPrimaryUser = tpV1TimingSafeEqualStr(targetChatHash, caller.user_hash);
    const matchesDeliveryAccount =
      Boolean(deviceDeliveryHash) && tpV1TimingSafeEqualStr(targetChatHash, deviceDeliveryHash);
    if (!matchesPrimaryUser && !matchesDeliveryAccount) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "TARGET_CHAT_MISMATCH" }, 403);
    }
  }

  // Authoritative Routing-Guard JOIN: ONLY data slabs on active storage channels
  // With opaque RAM/KV routing fallback ONLY when D1 is unavailable/quota-exhausted
  let slabRow = null;
  let routeSource = "d1";
  if (rawDb && !d1DegradedMode) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      slabRow = await rawDb
        .prepare(
          "SELECT s.slab_id, s.channel_id, s.bot_api_message_id, s.slab_root_hex, s.key_version FROM slabs s JOIN storage_channels c ON c.channel_id = s.channel_id WHERE s.slab_id = ?1 AND s.role = 'data' AND c.role = 'storage' AND c.is_active = 1 LIMIT 1"
        )
        .bind(slabId)
        .first();
      if (slabRow) {
        tpV14CacheSlabRouteInRam(slabId, {
          c: tpV1NormalizeStorageChannelId(slabRow.channel_id),
          m: Number(slabRow.bot_api_message_id || 0),
          r: String(slabRow.slab_root_hex || ""),
          kv: Number(slabRow.key_version || 1),
        });
      }
    } catch (slabErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(slabErr)) {
        d1DegradedMode = true;
      } else {
        throw slabErr;
      }
    }
  }
  if (!slabRow && d1DegradedMode) {
    const ramRoute = tpV14GetSlabRouteFromRam(slabId);
    if (ramRoute && ramRoute.c && ramRoute.m > 0) {
      slabRow = {
        slab_id: slabId,
        channel_id: ramRoute.c,
        bot_api_message_id: ramRoute.m,
        slab_root_hex: ramRoute.r || "",
        key_version: ramRoute.kv || 1,
      };
      routeSource = "ram_fallback";
    } else if (env?.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function") {
      try {
        const kvRouteRaw = await env.MOVIE_SAVED.get(`tp_slab_route_v1:${slabId}`);
        if (kvRouteRaw) {
          const kvRoute = JSON.parse(kvRouteRaw);
          if (kvRoute && kvRoute.c && Number(kvRoute.m || 0) > 0) {
            tpV14CacheSlabRouteInRam(slabId, kvRoute);
            slabRow = {
              slab_id: slabId,
              channel_id: kvRoute.c,
              bot_api_message_id: Number(kvRoute.m),
              slab_root_hex: String(kvRoute.r || ""),
              key_version: Number(kvRoute.kv || 1),
            };
            routeSource = "kv_fallback";
          }
        }
      } catch {}
    }
  }

  if (!slabRow) {
    if (d1DegradedMode) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
    }
    let hasActiveStorage = true;
    try {
      const cachedEmpty =
        typeof tpV1GetCachedStorageChannelsEmpty === "function"
          ? tpV1GetCachedStorageChannelsEmpty(rawDb)
          : null;
      if (cachedEmpty !== null) {
        hasActiveStorage = !cachedEmpty;
      } else {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const chRow = await rawDb
          .prepare(
            "SELECT EXISTS(SELECT 1 FROM storage_channels WHERE role = 'storage' AND is_active = 1) AS has_storage"
          )
          .first();
        hasActiveStorage = Number(chRow?.has_storage ?? 0) !== 0;
        if (typeof tpV1SetCachedStorageChannelsEmpty === "function") {
          tpV1SetCachedStorageChannelsEmpty(rawDb, !hasActiveStorage);
        }
      }
    } catch (_chErr) {
      hasActiveStorage = true;
    }
    if (!hasActiveStorage) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "STORAGE_CHANNELS_EMPTY",
          detail:
            "Keine aktiven Speicherkanäle in storage_channels konfiguriert — bitte im Setup Studio mindestens einen Speicherkanal aktivieren.",
        },
        403
      );
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "FORBIDDEN_SLAB_ROUTING" },
      403
    );
  }

  const sourceChannelId = tpV1NormalizeStorageChannelId(slabRow.channel_id);
  const sourceMessageId = Number(slabRow.bot_api_message_id || 0);
  const slabRootHex = String(slabRow.slab_root_hex || "");
  const configuredAllowlist = tpV1GetConfiguredStorageChannelAllowlist(env);
  if (configuredAllowlist.size > 0 && !configuredAllowlist.has(sourceChannelId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "FORBIDDEN_SOURCE_CHANNEL" },
      403
    );
  }

  // started_bots_mask selection (BigInt-safe, Anti-403; D1-down safe)
  let rawStartedBotsMask = caller.started_bots_mask;
  if ((rawStartedBotsMask === undefined || rawStartedBotsMask === null) && rawDb && !d1DegradedMode) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const maskRow = await rawDb
        .prepare("SELECT started_bots_mask FROM allowed_users WHERE user_hash = ?1 LIMIT 1")
        .bind(caller.user_hash)
        .first();
      rawStartedBotsMask = maskRow?.started_bots_mask;
    } catch (maskErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(maskErr)) {
        d1DegradedMode = true;
      }
    }
  }
  let startedBotsMask = tpV14ParseBigIntMask(rawStartedBotsMask, 1n);

  const excludeBotNorm = tpV1NormalizeBotUsername(body?.exclude_bot_username || "");
  const probeStartedRequested = body?.probe_started === true;
  const botPool = tpV14ResolveDeliveryBotPool(env);
  let startedCandidatesRaw = botPool.filter(
    (b) => (startedBotsMask & (1n << BigInt(b.slot))) !== 0n
  );
  const nowPre = Date.now();
  let isBotStartRecoveryProbe = false;
  if (startedCandidatesRaw.length === 0 && botPool.length > 0 && probeStartedRequested) {
    const probeKey = `${caller.user_hash}:${targetChatHash}`;
    const lastProbeAt = Number(tpV14BotStartProbeCooldown.get(probeKey) || 0);
    if (nowPre - lastProbeAt >= 3_000) {
      isBotStartRecoveryProbe = true;
      if (tpV14BotStartProbeCooldown.size >= 1024) {
        const firstKey = tpV14BotStartProbeCooldown.keys().next().value;
        if (firstKey !== undefined) tpV14BotStartProbeCooldown.delete(firstKey);
      }
      tpV14BotStartProbeCooldown.set(probeKey, nowPre);
      startedCandidatesRaw = [...botPool];
    }
  }

  // Multi-bot health & FloodWait awareness: deprioritize flooded or missing_channel_admin bots
  let healthRankedCandidates = startedCandidatesRaw;
  if (startedCandidatesRaw.length > 1 && rawDb && !d1DegradedMode) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      const healthRowsRes = await rawDb
        .prepare(
          "SELECT LOWER(bot_username) AS u, health_status, flood_until, fail_count FROM delivery_bots WHERE is_active = 1 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = ''"
        )
        .all();
      const healthByUser = new Map();
      for (const r of healthRowsRes?.results || []) {
        const key = tpV1NormalizeBotUsername(r?.u || "");
        if (key) healthByUser.set(key, r);
      }
      if (healthByUser.size > 0) {
        const healthy = [];
        const degraded = [];
        for (const cand of startedCandidatesRaw) {
          const normU = tpV1NormalizeBotUsername(cand.username || "");
          const h = normU ? healthByUser.get(normU) : null;
          const isFlooded = h && Number(h.flood_until || 0) > nowPre;
          const isMissingAdmin = h && String(h.health_status || "") === "missing_channel_admin";
          if (isFlooded || isMissingAdmin) {
            degraded.push(cand);
          } else {
            healthy.push(cand);
          }
        }
        healthRankedCandidates = healthy.length > 0 ? [...healthy, ...degraded] : degraded;
      }
    } catch (_healthErr) {
      healthRankedCandidates = startedCandidatesRaw;
    }
  }

  // Failover ordering: move excluded bot to the back so healthy pool bots try first
  const startedCandidates =
    excludeBotNorm && healthRankedCandidates.length > 1
      ? [
          ...healthRankedCandidates.filter(
            (b) => tpV1NormalizeBotUsername(b.username || "") !== excludeBotNorm
          ),
          ...healthRankedCandidates.filter(
            (b) => tpV1NormalizeBotUsername(b.username || "") === excludeBotNorm
          ),
        ]
      : healthRankedCandidates;

  const resolveBotStartHint = async () => {
    let rawCandidate = String(
      botPool[0]?.username ||
        env?.BOT_USERNAME ||
        env?.TELEGRAM_BOT_USERNAME ||
        (typeof tpV1BotUsernameCache === "object" && tpV1BotUsernameCache?.username) ||
        ""
    )
      .trim()
      .replace(/^@+/, "");
    if (!rawCandidate && typeof tpV1ResolveBotUsername === "function") {
      try {
        rawCandidate = String((await tpV1ResolveBotUsername(env)) || "")
          .trim()
          .replace(/^@+/, "");
      } catch (_uErr) {}
    }
    const cleanBot = /^[A-Za-z0-9_]{3,64}$/.test(rawCandidate) ? rawCandidate : "";
    return cleanBot
      ? {
          bot_username: cleanBot,
          bot_start_url: `https://t.me/${cleanBot}?start=play`,
        }
      : {};
  };

  if (startedCandidates.length === 0) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "BOT_CHAT_NOT_STARTED",
        started_bots_mask: startedBotsMask.toString(),
        ...(await resolveBotStartHint()),
      },
      403
    );
  }

  const primaryBot = startedCandidates[0];
  const primaryBotUsername = await tpV14ResolveBotUsernameForPoolEntry(env, primaryBot);
  const primaryBotNorm = tpV1NormalizeBotUsername(primaryBotUsername);
  const now = Date.now();

  // Check existing active_delivery_chunks entry (dedup unless force_refresh: true; RAM fallback if D1 unavailable)
  const ramDedupKey = `${caller.user_hash}|${deviceId}|${slabId}`;
  let existingRow = null;
  if (rawDb && !d1DegradedMode) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      existingRow = schemaCaps.hasSlabDeliveryPk
        ? await rawDb
            .prepare(
              "SELECT correlation_tag, bot_username, target_chat_hash, delivered_bot_msg_id, last_used_at, created_at FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND slab_id = ?3"
            )
            .bind(caller.user_hash, deviceId, slabId)
            .first()
        : await rawDb
            .prepare(
              "SELECT correlation_tag, bot_username, target_chat_hash, delivered_bot_msg_id, last_used_at, created_at FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND source_id = ?3 AND chunk_index = 0"
            )
            .bind(caller.user_hash, deviceId, slabId)
            .first();
    } catch (dedupReadErr) {
      if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(dedupReadErr)) {
        d1DegradedMode = true;
      } else {
        throw dedupReadErr;
      }
    }
  }
  if (!existingRow && d1DegradedMode) {
    existingRow = tpV14RamDeliveryDedupCache.get(ramDedupKey) || null;
  }

  const prevDeliveredMsgId = Number(existingRow?.delivered_bot_msg_id || 0);
  const prevTargetChatHash = String(existingRow?.target_chat_hash || "");
  const prevBotNorm = tpV1NormalizeBotUsername(existingRow?.bot_username || "");
  const startedBotNames = new Set(
    startedCandidates.map((b) => tpV1NormalizeBotUsername(b.username || (b.slot === 0 ? primaryBotUsername : "")))
  );

  if (
    !forceRefresh &&
    !(excludeBotNorm && prevBotNorm === excludeBotNorm) &&
    existingRow &&
    prevDeliveredMsgId > 0 &&
    prevTargetChatHash === targetChatHash &&
    prevBotNorm &&
    (prevBotNorm === primaryBotNorm || startedBotNames.has(prevBotNorm)) &&
    now - Number(existingRow.created_at || existingRow.last_used_at || 0) < TP_V1_DELIVERY_TTL_MS
  ) {
    const prevLastUsedAt = Number(existingRow.last_used_at || 0);
    if (rawDb && !d1DegradedMode && now - prevLastUsedAt > TP_V14_LAST_USED_THROTTLE_MS) {
      const touchLastUsedPromise = (async () => {
        try {
          if (typeof countD1Subrequest === "function") countD1Subrequest();
          if (schemaCaps.hasSlabDeliveryPk) {
            await rawDb
              .prepare(
                "UPDATE active_delivery_chunks SET last_used_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND slab_id = ?4 AND COALESCE(last_used_at, 0) < ?5"
              )
              .bind(now, caller.user_hash, deviceId, slabId, now - TP_V14_LAST_USED_THROTTLE_MS)
              .run();
          } else {
            await rawDb
              .prepare(
                "UPDATE active_delivery_chunks SET last_used_at = ?1 WHERE user_hash = ?2 AND device_id = ?3 AND source_id = ?4 AND chunk_index = 0 AND COALESCE(last_used_at, 0) < ?5"
              )
              .bind(now, caller.user_hash, deviceId, slabId, now - TP_V14_LAST_USED_THROTTLE_MS)
              .run();
          }
        } catch (err) {
          console.warn(
            "[tpV14Delivery] Failed to touch active_delivery_chunks.last_used_at:",
            err?.message || err
          );
        }
      })();
      if (ctx && typeof ctx.waitUntil === "function") {
        ctx.waitUntil(touchLastUsedPromise);
      } else {
        await touchLastUsedPromise;
      }
    }
    const matchedBot = startedCandidates.find(
      (b) =>
        tpV1NormalizeBotUsername(b.username || (b.slot === 0 ? primaryBotUsername : "")) ===
        prevBotNorm
    );
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      slab_id: slabId,
      slab_root_hex: slabRootHex,
      correlation_tag: String(existingRow.correlation_tag),
      bot_username: String(existingRow.bot_username || primaryBotUsername),
      bot_slot: matchedBot ? matchedBot.slot : primaryBot.slot,
      reused: true,
      refreshed: false,
    });
  }

  // Single-flight coalescing only when NOT force_refresh
  const inflightKey = !forceRefresh
    ? `${caller.user_hash}|${deviceId}|${targetChatHash}|${slabId}|${primaryBotNorm}`
    : "";
  if (inflightKey && tpV14SlabDeliveryInflightMap.has(inflightKey)) {
    const coalesced = await tpV14SlabDeliveryInflightMap.get(inflightKey);
    if (coalesced) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        coalesced.payload,
        coalesced.status,
        coalesced.headers || {}
      );
    }
  }

  const executeSlabDelivery = async () => {
    if (tpV1BotBridgeFloodUntil > now) {
      const retryAfterMs = Math.max(1000, tpV1BotBridgeFloodUntil - now);
      const retryAfterSec = Math.max(1, Math.ceil(retryAfterMs / 1000));
      return {
        status: 429,
        payload: {
          ok: false,
          error: "RATE_LIMITED",
          retry_after_ms: retryAfterMs,
          retry_after_sec: retryAfterSec,
        },
        headers: { "Retry-After": String(retryAfterSec) },
      };
    }

    const correlationTag = `tp:${tpV1RandomHex(8)}`;
    let deliveredBotMsgId = 0;
    let chosenBot = null;
    let chosenBotUsername = "";
    let lastFloodRetrySec = 0;
    let missingAdminBotCount = 0;
    let upstreamErrorCount = 0;

    for (const candidate of startedCandidates) {
      const candidateUsername = await tpV14ResolveBotUsernameForPoolEntry(env, candidate);
      let tgRes;
      let tgJson = null;
      try {
        tgRes = await fetch(`https://api.telegram.org/bot${candidate.token}/copyMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: tpV1TimeoutSignal(12000),
          body: JSON.stringify({
            chat_id: targetChatId,
            from_chat_id: sourceChannelId,
            message_id: sourceMessageId,
            caption: correlationTag,
            disable_notification: true,
          }),
        });
        tgJson = await tgRes.json().catch(() => null);
      } catch (fetchErr) {
        upstreamErrorCount += 1;
        console.warn(
          "[tpV14Delivery] Telegram copyMessage upstream error (failing over):",
          tpV1RedactBotToken(fetchErr?.message || String(fetchErr), candidate.token)
        );
        continue;
      }

      if (tgRes.ok && tgJson?.ok && Number(tgJson?.result?.message_id || 0) > 0) {
        deliveredBotMsgId = Number(tgJson.result.message_id);
        chosenBot = candidate;
        chosenBotUsername = candidateUsername;
        // Self-healing: restore started_bots_mask bit if this candidate succeeded after a prior 403
        const candBit = 1n << BigInt(candidate.slot);
        if ((startedBotsMask & candBit) === 0n || isBotStartRecoveryProbe) {
          startedBotsMask = startedBotsMask | candBit;
          if (rawDb && !d1DegradedMode) {
            const restorePromise = (async () => {
              try {
                if (typeof countD1Subrequest === "function") countD1Subrequest();
                await rawDb
                  .prepare(
                    "UPDATE allowed_users SET started_bots_mask = (COALESCE(started_bots_mask, 0) | ?1), updated_at = ?2 WHERE user_hash = ?3"
                  )
                  .bind(Number(candBit), Date.now(), caller.user_hash)
                  .run();
              } catch (_restoreErr) {}
            })();
            if (ctx && typeof ctx.waitUntil === "function") {
              ctx.waitUntil(restorePromise);
            } else {
              await restorePromise;
            }
          }
        }
        // Reset degraded delivery_bots health only if row was previously degraded (0 writes when healthy)
        if (rawDb && !d1DegradedMode && candidateUsername && botPool.length > 1) {
          const clearHealthPromise = (async () => {
            try {
              if (typeof countD1Subrequest === "function") countD1Subrequest();
              await rawDb
                .prepare(
                  "UPDATE delivery_bots SET health_status = 'healthy', flood_until = 0, fail_count = 0, last_used_at = ?1, updated_at = ?1 WHERE LOWER(bot_username) = ?2 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = '' AND (health_status != 'healthy' OR flood_until > 0 OR fail_count > 0)"
                )
                .bind(Date.now(), candidateUsername.toLowerCase())
                .run();
            } catch (_hErr) {}
          })();
          if (ctx && typeof ctx.waitUntil === "function") {
            ctx.waitUntil(clearHealthPromise);
          } else {
            await clearHealthPromise;
          }
        }
        break;
      }

      const tgErrCode = Number(tgJson?.error_code || tgRes.status || 0);
      const tgDesc = String(tgJson?.description || "").toLowerCase();

      if (tgErrCode === 429) {
        const retrySec = Math.max(
          2,
          Number(tgJson?.parameters?.retry_after || 5) || 5
        );
        lastFloodRetrySec = Math.max(lastFloodRetrySec, retrySec);
        const floodUntilMs = Date.now() + Math.ceil(retrySec * 1.2 + 2) * 1000;
        if (candidateUsername) {
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await rawDb
              .prepare(
                "UPDATE delivery_bots SET flood_until = ?1, fail_count = fail_count + 1, updated_at = ?2 WHERE LOWER(bot_username) = ?3 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = ''"
              )
              .bind(floodUntilMs, Date.now(), candidateUsername.toLowerCase())
              .run();
          } catch (d1Err) {
            if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(d1Err)) {
              throw d1Err;
            }
            console.warn("[tpV14Delivery] Failed to persist delivery_bots.flood_until:", d1Err?.message || d1Err);
          }
        }
        continue;
      }

      if (
        tgErrCode === 400 &&
        (tgDesc.includes("can't be copied") ||
          tgDesc.includes("cannot be copied") ||
          tgDesc.includes("protected content") ||
          tgDesc.includes("protect_content"))
      ) {
        return {
          status: 409,
          payload: {
            ok: false,
            error: "PROTECT_CONTENT_ENABLED",
            slab_id: slabId,
            detail: "Speicher-Kanal hat protect_content aktiv — bitte im Kanal deaktivieren.",
          },
        };
      }

      if (
        tgErrCode === 400 &&
        (tgDesc.includes("not enough rights") ||
          tgDesc.includes("chat_admin_required") ||
          tgDesc.includes("administrator rights") ||
          tgDesc.includes("channel_private"))
      ) {
        missingAdminBotCount += 1;
        if (candidateUsername) {
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await rawDb
              .prepare(
                "UPDATE delivery_bots SET health_status = 'missing_channel_admin', fail_count = fail_count + 1, updated_at = ?1 WHERE LOWER(bot_username) = ?2 AND zone != 'custom_webhook' AND COALESCE(owner_chat_id, '') = ''"
              )
              .bind(Date.now(), candidateUsername.toLowerCase())
              .run();
          } catch (d1Err) {
            if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(d1Err)) {
              throw d1Err;
            }
            console.warn("[tpV14Delivery] Failed to persist delivery_bots.health_status:", d1Err?.message || d1Err);
          }
        }
        continue;
      }

      if (
        tgErrCode === 403 ||
        tgDesc.includes("blocked by the user") ||
        tgDesc.includes("chat not found") ||
        tgDesc.includes("initiate conversation")
      ) {
        // Only clear the owner's started_bots_mask bit for non-guest deliveries (never let a guest pass disable owner's bots)
        if (!caller.is_guest) {
          const bit = 1n << BigInt(candidate.slot);
          startedBotsMask = startedBotsMask & ~bit;
          try {
            if (typeof countD1Subrequest === "function") countD1Subrequest();
            await rawDb
              .prepare(
                "UPDATE allowed_users SET started_bots_mask = CAST(?1 AS INTEGER), updated_at = ?2 WHERE user_hash = ?3"
              )
              .bind(startedBotsMask.toString(), Date.now(), caller.user_hash)
              .run();
          } catch (d1Err) {
            if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(d1Err)) {
              throw d1Err;
            }
            console.warn("[tpV14Delivery] Failed to persist allowed_users.started_bots_mask:", d1Err?.message || d1Err);
          }
        }
        continue;
      }

      if (
        tgErrCode === 400 &&
        (tgDesc.includes("message to copy not found") ||
          tgDesc.includes("message_id_invalid") ||
          tgDesc.includes("not found"))
      ) {
        return {
          status: 410,
          payload: {
            ok: false,
            error: "CHUNK_SOURCE_MISSING",
            slab_id: slabId,
            detail: "Die angeforderte Stream-Datei wurde im Speicherkanal nicht gefunden (MESSAGE_NOT_FOUND).",
          },
        };
      }

      return {
        status: 502,
        payload: {
          ok: false,
          error: "TELEGRAM_COPY_FAILED",
          telegram_status: tgErrCode,
          detail: tpV1RedactBotToken(tgJson?.description || "", candidate.token),
        },
      };
    }

    if (!chosenBot || !(deliveredBotMsgId > 0)) {
      if (lastFloodRetrySec > 0) {
        tpV1BotBridgeFloodUntil = Date.now() + lastFloodRetrySec * 1000;
        return {
          status: 429,
          payload: {
            ok: false,
            error: "RATE_LIMITED",
            retry_after_ms: lastFloodRetrySec * 1000,
            retry_after_sec: lastFloodRetrySec,
          },
          headers: { "Retry-After": String(lastFloodRetrySec) },
        };
      }
      if (missingAdminBotCount > 0 && startedBotsMask !== 0n) {
        return {
          status: 502,
          payload: {
            ok: false,
            error: "BOT_MISSING_CHANNEL_ADMIN",
            slab_id: slabId,
            detail: "Kein Liefer-Bot hat Admin-Rechte im Speicher-Kanal.",
          },
        };
      }
      if (upstreamErrorCount > 0) {
        return {
          status: 502,
          payload: { ok: false, error: "TELEGRAM_UPSTREAM_UNREACHABLE" },
        };
      }
      return {
        status: 403,
        payload: {
          ok: false,
          error: "BOT_CHAT_NOT_STARTED",
          started_bots_mask: startedBotsMask.toString(),
          ...(await resolveBotStartHint()),
        },
      };
    }

    // Persist via ON CONFLICT(user_hash, device_id, slab_id) DO UPDATE (breaks FILE_REFERENCE_EXPIRED loop)
    // ZERO-D1-WRITE RESILIENCE: If D1 write quota is exhausted, NEVER fail a successful Telegram delivery!
    let d1WriteSkipped = false;
    tpV14PutRamDeliveryDedup(ramDedupKey, {
      correlation_tag: correlationTag,
      bot_username: chosenBotUsername,
      target_chat_hash: targetChatHash,
      delivered_bot_msg_id: deliveredBotMsgId,
      last_used_at: now,
      created_at: now,
    });
    if (rawDb && !d1DegradedMode) {
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        if (schemaCaps.hasSlabDeliveryPk) {
          await rawDb
            .prepare(
              "INSERT INTO active_delivery_chunks (user_hash, device_id, target_chat_hash, slab_id, correlation_tag, bot_username, delivered_bot_msg_id, last_used_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8) ON CONFLICT(user_hash, device_id, slab_id) DO UPDATE SET target_chat_hash = excluded.target_chat_hash, correlation_tag = excluded.correlation_tag, bot_username = excluded.bot_username, delivered_bot_msg_id = excluded.delivered_bot_msg_id, last_used_at = excluded.last_used_at, created_at = excluded.created_at"
            )
            .bind(
              caller.user_hash,
              deviceId,
              targetChatHash,
              slabId,
              correlationTag,
              chosenBotUsername,
              deliveredBotMsgId,
              now
            )
            .run();
        } else {
          await rawDb
            .prepare(
              "INSERT INTO active_delivery_chunks (user_hash, device_id, target_chat_hash, source_id, chunk_index, correlation_tag, bot_username, source_channel_id, source_msg_id, delivered_bot_msg_id, last_used_at, created_at) VALUES (?1, ?2, ?3, ?4, 0, ?5, ?6, ?7, ?8, ?9, ?10, ?10) ON CONFLICT(user_hash, device_id, source_id, chunk_index) DO UPDATE SET target_chat_hash = excluded.target_chat_hash, correlation_tag = excluded.correlation_tag, bot_username = excluded.bot_username, source_channel_id = excluded.source_channel_id, source_msg_id = excluded.source_msg_id, delivered_bot_msg_id = excluded.delivered_bot_msg_id, last_used_at = excluded.last_used_at, created_at = excluded.created_at"
            )
            .bind(
              caller.user_hash,
              deviceId,
              targetChatHash,
              slabId,
              correlationTag,
              chosenBotUsername,
              sourceChannelId,
              sourceMessageId,
              deliveredBotMsgId,
              now
            )
            .run();
        }
      } catch (persistErr) {
        if (typeof tpV1IsD1WriteQuotaOrTransientError === "function" && tpV1IsD1WriteQuotaOrTransientError(persistErr)) {
          d1WriteSkipped = true;
          d1DegradedMode = true;
          console.warn("[tpV14Delivery] D1 write quota/error bypassed after successful Telegram copyMessage:", String(persistErr?.message || persistErr));
        } else {
          throw persistErr;
        }
      }
    } else {
      d1WriteSkipped = true;
    }

    // Async LRU-3 eviction + delete superseded message on force_refresh (skipped cleanly if D1 writes exhausted)
    const chosenBotNorm = tpV1NormalizeBotUsername(chosenBotUsername);
    const cleanupPromise = (async () => {
      if (!rawDb || d1DegradedMode || d1WriteSkipped) return;
      try {
        if (typeof countD1Subrequest === "function") countD1Subrequest();
        const allRes = schemaCaps.hasSlabDeliveryPk
          ? await rawDb
              .prepare(
                "SELECT slab_id, bot_username, target_chat_hash, delivered_bot_msg_id, last_used_at, created_at FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 ORDER BY last_used_at DESC"
              )
              .bind(caller.user_hash, deviceId)
              .all()
          : await rawDb
              .prepare(
                "SELECT source_id AS slab_id, chunk_index, bot_username, target_chat_hash, delivered_bot_msg_id, last_used_at, created_at FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 ORDER BY last_used_at DESC"
              )
              .bind(caller.user_hash, deviceId)
              .all();

        const rows = allRes?.results || [];
        const cutoffMs = now - TP_V1_DELIVERY_TTL_MS;
        const toEvict = [];
        let kept = 1;
        for (const r of rows) {
          if (String(r.slab_id) === slabId) continue;
          const rowTs = Number(r.last_used_at || r.created_at || 0);
          if (kept >= TP_V1_DELIVERY_LRU_MAX || rowTs < cutoffMs) {
            toEvict.push(r);
          } else {
            kept += 1;
          }
        }

        const msgIdsToDelete = new Set();
        if (toEvict.length > 0) {
          const delStmts = toEvict.map((r) =>
            schemaCaps.hasSlabDeliveryPk
              ? rawDb
                  .prepare(
                    "DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND slab_id = ?3 AND last_used_at = ?4 AND delivered_bot_msg_id = ?5"
                  )
                  .bind(
                    caller.user_hash,
                    deviceId,
                    String(r.slab_id),
                    Number(r.last_used_at || 0),
                    Number(r.delivered_bot_msg_id || 0)
                  )
              : rawDb
                  .prepare(
                    "DELETE FROM active_delivery_chunks WHERE user_hash = ?1 AND device_id = ?2 AND source_id = ?3 AND chunk_index = ?4 AND last_used_at = ?5 AND delivered_bot_msg_id = ?6"
                  )
                  .bind(
                    caller.user_hash,
                    deviceId,
                    String(r.slab_id),
                    Number(r.chunk_index || 0),
                    Number(r.last_used_at || 0),
                    Number(r.delivered_bot_msg_id || 0)
                  )
          );
          const delResults = await tpV1RunD1BatchWithRetry(rawDb, delStmts);
          for (let i = 0; i < toEvict.length; i++) {
            const r = toEvict[i];
            if (
              Number(delResults?.[i]?.meta?.changes ?? 0) === 1 &&
              String(r.target_chat_hash) === targetChatHash &&
              tpV1NormalizeBotUsername(r.bot_username || "") === chosenBotNorm &&
              Number(r.delivered_bot_msg_id) > 0
            ) {
              msgIdsToDelete.add(Number(r.delivered_bot_msg_id));
            }
          }
        }

        if (
          prevDeliveredMsgId > 0 &&
          prevDeliveredMsgId !== deliveredBotMsgId &&
          prevTargetChatHash === targetChatHash &&
          prevBotNorm === chosenBotNorm
        ) {
          msgIdsToDelete.add(prevDeliveredMsgId);
        }
        msgIdsToDelete.delete(deliveredBotMsgId);

        if (msgIdsToDelete.size > 0) {
          try {
            const delRes = await fetch(`https://api.telegram.org/bot${chosenBot.token}/deleteMessages`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              signal: tpV1TimeoutSignal(6000),
              body: JSON.stringify({
                chat_id: targetChatId,
                message_ids: Array.from(msgIdsToDelete),
              }),
            });
            if (!delRes.ok) {
              console.warn("[tpV14Delivery] Best-effort deleteMessages non-OK:", delRes.status);
            }
          } catch (delErr) {
            console.warn(
              "[tpV14Delivery] Best-effort deleteMessages failed:",
              tpV1RedactBotToken(delErr?.message || String(delErr), chosenBot.token)
            );
          }
        }
      } catch (err) {
        console.warn(
          "[tpV14Delivery] Best-effort LRU cleanup failed:",
          tpV1RedactBotToken(err?.message || String(err), chosenBot.token)
        );
      }
    })();

    if (ctx && typeof ctx.waitUntil === "function") {
      ctx.waitUntil(cleanupPromise);
    } else {
      await cleanupPromise;
    }

    return {
      status: 200,
      payload: {
        ok: true,
        slab_id: slabId,
        slab_root_hex: slabRootHex,
        correlation_tag: correlationTag,
        bot_username: chosenBotUsername,
        bot_slot: chosenBot.slot,
        reused: false,
        refreshed: forceRefresh,
        ...(d1WriteSkipped
          ? {
              d1_write_skipped: true,
              delivery_mode: routeSource === "d1" ? "no_d1_write" : "kv_stateless_fallback",
            }
          : {}),
      },
    };
  };

  let result;
  if (inflightKey) {
    const p = executeSlabDelivery();
    tpV14SlabDeliveryInflightMap.set(inflightKey, p);
    try {
      result = await p;
    } finally {
      tpV14SlabDeliveryInflightMap.delete(inflightKey);
    }
  } else {
    result = await executeSlabDelivery();
  }

  return tpV1JsonResponse(
    request,
    url,
    env,
    result.payload,
    result.status,
    result.headers || {}
  );
}

// ============================================================================
// 3a. Hardened TMA initData Auth (POST /api/auth/tma-session & /api/v1/auth/tma)
// ============================================================================

async function tpV14HandleTmaAuth(request, url, env) {
  const tmaRl = tpV1CheckIpRateLimit(request, "tma_session", 20, 60000);
  if (!tmaRl.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMITED", retry_after_ms: tmaRl.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(tmaRl.retryAfterSec) }
    );
  }
  const parsedBody = await tpV1ReadJsonBodyLimited(request);
  if (!parsedBody.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
      parsedBody.status
    );
  }
  const body = parsedBody.body;
  const initDataRaw = String(
    request.headers.get("X-Telegram-Init-Data") ||
      body?.initData ||
      body?.init_data ||
      ""
  ).trim();

  // Strictly Auth-Bot token only (never pool delivery bots)
  const authBotToken = tpV14GetAuthBotToken(env);
  let verifiedTelegramId = "";
  let verifiedStartParam = "";

  if (initDataRaw) {
    // Verify initData strictly BEFORE any D1 read/write
    const check = await tpV14VerifyTelegramInitDataStrict(initDataRaw, authBotToken);
    if (!check.ok) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: check.error || "INVALID_TELEGRAM_INIT_DATA" },
        401
      );
    }
    verifiedTelegramId = check.telegramId;
    verifiedStartParam = String(check.startParam || "").trim();
  } else if (typeof verifyTmaSessionToken === "function") {
    const authHdr = String(request.headers.get("Authorization") || "").trim();
    const bearerTok = authHdr.toLowerCase().startsWith("bearer ") ? authHdr.slice(7).trim() : "";
    const webTok = String(
      request.headers.get("X-TMA-Session") ||
        body?.tma_session_token ||
        body?.web_session_token ||
        bearerTok ||
        ""
    ).trim();
    if (webTok && !webTok.startsWith("tp1s.")) {
      const verifiedWeb = await verifyTmaSessionToken(webTok, env);
      if (verifiedWeb && /^\d{1,20}$/.test(String(verifiedWeb.telegramId || ""))) {
        verifiedTelegramId = String(verifiedWeb.telegramId);
      }
    }
  }

  if (!verifiedTelegramId) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_TELEGRAM_INIT_DATA" },
      401
    );
  }

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }

  const now = Date.now();
  const reqDeviceId = String(
    body?.device_id ||
      request.headers.get("X-Device-Id") ||
      request.headers.get("X-TP-Device-Id") ||
      ""
  ).trim();
  if (reqDeviceId) {
    if (!tpV14IsValidSafeId(reqDeviceId)) {
      return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_ID" }, 400);
    }
    if (await tpV14IsDeviceRevoked(rawDb, reqDeviceId)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "DEVICE_REVOKED",
          device_revoked: true,
          detail: "Dieses Gerät wurde abgemeldet.",
        },
        403
      );
    }
  }

  const userHash = await tpV1ComputeUserHash(env, verifiedTelegramId);
  const adminIdSet =
    typeof getConfiguredAdminIdSet === "function"
      ? getConfiguredAdminIdSet(env)
      : new Set(
          [
            env?.ADMIN_IDS,
            env?.ADMIN_ID,
            env?.TELEGRAM_ADMIN_IDS,
            env?.TELEGRAM_ADMIN_ID,
            env?.OWNER_ID,
          ]
            .filter((v) => v != null)
            .flatMap((v) => String(v).replace(/[\[\]"']/g, " ").split(/[\s,;]+/))
            .map((s) => s.trim())
            .filter(Boolean)
        );
  // V2 (5.1) Weg A: 1-Klick Mini-App startapp=inv_<token> oder PWA #tp_invite (nach kryptografischer Telegram/Session-Prüfung)
  const candidateInviteToken =
    verifiedStartParam && verifiedStartParam.startsWith("inv_")
      ? verifiedStartParam
      : typeof body?.invite_token === "string" &&
          /^inv_[A-Za-z0-9_-]{32}$/.test(body.invite_token.trim())
        ? body.invite_token.trim()
        : "";

  if (typeof tpV14EnsureAdditiveSchema === "function") {
    await tpV14EnsureAdditiveSchema(rawDb);
  }

  const fetchAuthSummaryRow = async () => {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    return await rawDb
      .prepare(
        "SELECT u.user_hash, u.role, u.status, m.db_epoch_id, m.current_key_version, m.min_write_key_version, m.catalog_revision_id, (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.revoked_at IS NULL) AS active_device_count, CASE WHEN ?2 != '' THEN (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL) ELSE 0 END AS this_device_registered, CASE WHEN ?2 != '' THEN (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NOT NULL) ELSE 0 END AS this_device_revoked, CASE WHEN ?2 != '' THEN (SELECT COUNT(1) FROM user_devices d WHERE d.user_hash = u.user_hash AND d.device_id = ?2 AND d.revoked_at IS NULL AND d.reg_mac_b64u != '') ELSE 0 END AS this_device_has_reg_mac, (SELECT COUNT(1) FROM key_envelopes k WHERE k.user_hash = u.user_hash AND k.key_version = COALESCE(m.current_key_version, 1) AND k.status = 'active') AS active_key_count, (CASE WHEN EXISTS(SELECT 1 FROM key_envelopes) THEN 1 ELSE 0 END) AS total_key_envelopes FROM allowed_users u LEFT JOIN system_meta m ON m.id = 1 WHERE u.user_hash = ?1"
      )
      .bind(userHash, reqDeviceId)
      .first();
  };

  let row = await fetchAuthSummaryRow();
  if (reqDeviceId && row && Number(row.this_device_revoked || 0) > 0) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      {
        ok: false,
        error: "DEVICE_REVOKED",
        device_revoked: true,
        detail: "Dieses Gerät wurde abgemeldet.",
      },
      403
    );
  }
  if (!row && candidateInviteToken && typeof tpV2RedeemInviteToken === "function") {
    const redeemRes = await tpV2RedeemInviteToken(rawDb, env, candidateInviteToken, verifiedTelegramId);
    if (redeemRes && redeemRes.ok) {
      row = await fetchAuthSummaryRow();
    }
  }
  if (!row && adminIdSet.has(String(verifiedTelegramId))) {
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare(
          "INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?1, 'admin', 'active', ?2, ?2) ON CONFLICT(user_hash) DO NOTHING"
        )
        .bind(userHash, now)
        .run();
    } catch (err) {
      if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(err)) {
        return tpV1D1DailyWriteLimitResponse(request, url, env);
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "D1_UNAVAILABLE" },
        503,
        { "Retry-After": "5" }
      );
    }
    row = await fetchAuthSummaryRow();
  }

  if (!row || row.status !== "active") {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "USER_NOT_AUTHORIZED", user_hash: userHash },
      403
    );
  }

  // Burn initData replay nonce ONLY after device_id, allowed_users & invite authorization succeeded,
  // so an unauthorized launch before TPKEY1/inv_ import or transient D1 error never locks the user out.
  if (initDataRaw) {
    const tmaReplayNonce = `tma:${await tpV1Sha256Hex(initDataRaw)}`;
    try {
      if (typeof countD1Subrequest === "function") countD1Subrequest();
      await rawDb
        .prepare(
          "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'tma', ?2, ?3)"
        )
        .bind(tmaReplayNonce, now + 360000, now)
        .run();
    } catch (err) {
      if (typeof tpV1IsD1DailyWriteLimitError === "function" && tpV1IsD1DailyWriteLimitError(err)) {
        return tpV1D1DailyWriteLimitResponse(request, url, env);
      }
      const errMsg = String(err?.message || err?.cause?.message || err || "");
      if (
        typeof tpV1IsD1UniqueConstraintError === "function"
          ? tpV1IsD1UniqueConstraintError(err)
          : /UNIQUE constraint failed/i.test(errMsg)
      ) {
        return tpV1JsonResponse(
          request,
          url,
          env,
          { ok: false, error: "TMA_INIT_DATA_REPLAYED" },
          409
        );
      }
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "D1_UNAVAILABLE" },
        503,
        { "Retry-After": "5" }
      );
    }
  }

  const activeDevices = Number(row.active_device_count || 0);
  const thisDeviceRegistered = Number(row.this_device_registered || 0) > 0;
  const thisDeviceHasRegMac = Number(row.this_device_has_reg_mac || 0) > 0;
  const totalKeyEnvelopes = Number(row.total_key_envelopes || 0);
  const catalogRevisionId = Number(row.catalog_revision_id || 0);
  const hasKeyVersion1 = totalKeyEnvelopes > 0 || catalogRevisionId > 0;
  const hasActiveKeyEnvelope = Number(row.active_key_count || 0) > 0;
  const needsBootstrap = activeDevices === 0 || (row.role === "admin" && !hasKeyVersion1);
  const expiresAt = now + TP_V1_SESSION_TTL_MS;
  const sessionToken = await tpV1SignToken(env, "tp1s", {
    uh: userHash,
    role: row.role,
    did: reqDeviceId,
    tma: 1,
    exp: expiresAt,
  });

  return tpV1JsonResponse(request, url, env, {
    ok: true,
    session_token: sessionToken,
    expires_at: expiresAt,
    user_hash: userHash,
    role: row.role,
    status: row.status,
    db_epoch_id: row.db_epoch_id || "",
    current_key_version: Number(row.current_key_version || 1),
    min_write_key_version: Number(row.min_write_key_version || 1),
    catalog_revision_id: catalogRevisionId,
    active_device_count: activeDevices,
    device_registered: thisDeviceRegistered,
    device_has_reg_mac: thisDeviceHasRegMac,
    has_active_key_envelope: hasActiveKeyEnvelope,
    has_key_version_1: hasKeyVersion1,
    needs_bootstrap: needsBootstrap,
  });
}

// ============================================================================
// 3b. Hardened 0x02 Pairing (CONTRACT.md §5.3 #5: /pow, /start, /lookup, /commit, /poll)
// ============================================================================

async function tpV14HandlePairingPow(request, url, env) {
  const rate = tpV1CheckIpRateLimit(request, "pairing_pow", 30, 60000);
  if (!rate.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMIT_EXCEEDED", retry_after_ms: rate.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }
  const challenge = await tpV14IssuePairingPowChallenge(request, env);
  return tpV1JsonResponse(request, url, env, { ok: true, ...challenge });
}

async function tpV14HandlePairingStart(request, url, env) {
  const rate = tpV1CheckIpRateLimit(request, "pairing_start", 10, 60000);
  if (!rate.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMIT_EXCEEDED", retry_after_ms: rate.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(rate.retryAfterSec) }
    );
  }
  const parsedBody = await tpV1ReadJsonBodyLimited(request);
  if (!parsedBody.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
      parsedBody.status
    );
  }
  const body = parsedBody.body;

  const deviceId = String(body?.device_id || "").trim();
  const platformRaw = String(body?.platform || "android_tv").trim();
  const platform = ["web", "android_tv", "android_mobile"].includes(platformRaw)
    ? platformRaw
    : "android_tv";
  const deviceName = String(body?.device_name || "Teleport TV").trim().slice(0, 64);
  const devicePubKey = String(body?.device_pubkey_b64u || "").trim();
  const deviceEncPubKey = String(body?.device_enc_pub_key || body?.enc_pub_key || "").trim();
  const encKeySig = String(body?.enc_key_sig_b64u || "").trim();
  const powChallenge = String(body?.pow_challenge || "").trim();
  const powNonce = String(body?.pow_nonce || "").trim();

  if (!deviceId || !devicePubKey || !deviceEncPubKey || !encKeySig) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_START_FIELDS_MISSING" },
      400
    );
  }
  if (!tpV14IsValidSafeId(deviceId) || deviceId === "*") {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "INVALID_DEVICE_ID" }, 400);
  }
  if (!tpV14IsValidRawX25519PubKeyB64u(deviceEncPubKey)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_X25519_PUBLIC_KEY" },
      400
    );
  }
  if (!tpV14IsValidRawEd25519PubKeyB64u(devicePubKey)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_ED25519_PUBLIC_KEY" },
      400
    );
  }
  if (devicePubKey === deviceEncPubKey) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "KEY_SEPARATION_VIOLATION" },
      400
    );
  }

  // 60-s HMAC-Challenge PoW check strictly BEFORE any D1 read/write (Anti-D1-Kill)
  const powCheck = await tpV14VerifyPairingPow(request, env, powChallenge, powNonce);
  if (!powCheck.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: powCheck.error },
      powCheck.status
    );
  }

  const bindMsgV14 = `TP_ENC_BIND:${deviceId}:${deviceEncPubKey}`;
  const bindMsgK2 = `TP_ENC_BIND\n${deviceId}\n${deviceEncPubKey}\n${devicePubKey}`;
  const validBind =
    (await tpV14VerifyEd25519StrictB64u(devicePubKey, bindMsgV14, encKeySig)) ||
    (await tpV14VerifyEd25519StrictB64u(devicePubKey, bindMsgK2, encKeySig));
  if (!validBind) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_ENC_KEY_BIND_SIGNATURE" },
      400
    );
  }

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }
  await tpV14EnsureAdditiveSchema(rawDb);

  if (await tpV14IsDeviceRevoked(rawDb, deviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "DEVICE_ID_ALREADY_REVOKED" },
      409
    );
  }

  const now = Date.now();
  const expiresAt = now + TP_V1_PAIRING_TTL_MS;
  const pairingCode = tpV1GeneratePairingCode(8);
  const powReplayKey = `pow:${powCheck.challengeId}`;

  // Atomically consume PoW challenge + create pending pairing session in 1 DB.batch
  try {
    await tpV1RunD1BatchWithRetry(rawDb, [
      rawDb
        .prepare(
          "INSERT INTO admin_nonces (nonce, admin_user_hash, expires_at, created_at) VALUES (?1, 'pow', ?2, ?3)"
        )
        .bind(powReplayKey, powCheck.expiresAt + 60000, now),
      rawDb
        .prepare(
          "INSERT INTO pairing_sessions (pairing_code, device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, reg_mac_b64u, phone_device_id, phone_enc_pub_key, phone_commit_sig_b64u, user_hash, wrapped_app_keys_b64u, wrapped_user_key_b64u, attempts, status, expires_at, created_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, '', '', '', '', '', '', '', 0, 'pending', ?8, ?9)"
        )
        .bind(
          pairingCode,
          deviceId,
          platform,
          deviceName,
          devicePubKey,
          deviceEncPubKey,
          encKeySig,
          expiresAt,
          now
        ),
    ]);
  } catch (err) {
    const errMsg = String(err?.message || err?.cause?.message || err || "");
    if (/UNIQUE constraint failed/i.test(errMsg)) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "POW_ALREADY_USED" },
        409
      );
    }
    if (
      typeof tpV1IsD1DailyWriteLimitError === "function"
        ? tpV1IsD1DailyWriteLimitError(err)
        : /free tier daily row write limit|daily.*write.*limit/i.test(errMsg)
    ) {
      return tpV1D1DailyWriteLimitResponse(request, url, env);
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_START_DB_ERROR", detail: errMsg.slice(0, 240) },
      500
    );
  }

  return tpV1JsonResponse(request, url, env, {
    ok: true,
    pairing_code: pairingCode,
    status: "pending",
    expires_at: expiresAt,
    ttl_seconds: 120,
  });
}

async function tpV14HandlePairingLookup(request, url, env) {
  const rl = tpV1CheckIpRateLimit(request, "pairing_lookup", 15, 60000);
  if (!rl.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(rl.retryAfterSec) }
    );
  }
  const parsedBody = await tpV1ReadJsonBodyLimited(request);
  if (!parsedBody.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
      parsedBody.status
    );
  }
  const body = parsedBody.body;
  if (!tpV1HasAnyAuthHeader(request)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
  }
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }
  const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
  if (!caller) {
    return tpV1AuthRejectedResponse(request, url, env);
  }
  if (caller.is_guest) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
  }
  if (caller.shadow_quarantine) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
  }
  await tpV14EnsureAdditiveSchema(rawDb);

  const pairingCode = String(body?.pairing_code || "").trim().toUpperCase();
  const phoneDeviceId = String(body?.phone_device_id || "").trim();
  const phoneEncPubKey = String(body?.phone_enc_pub_key || "").trim();

  if (!pairingCode || !phoneDeviceId || !phoneEncPubKey) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_LOOKUP_FIELDS_MISSING" },
      400
    );
  }
  if (!tpV14IsValidSafeId(pairingCode) || !tpV14IsValidSafeId(phoneDeviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_PAIRING_LOOKUP_FIELDS" },
      400
    );
  }
  if (!tpV14IsValidRawX25519PubKeyB64u(phoneEncPubKey)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_X25519_PUBLIC_KEY" },
      400
    );
  }

  // Verify phone_device_id is an active, non-revoked device belonging to caller
  if (await tpV14IsDeviceRevoked(rawDb, phoneDeviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PHONE_DEVICE_REVOKED" },
      403
    );
  }
  const now = Date.now();
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const [phoneDevLookupRes, sessionLookupRes] = await rawDb.batch([
    rawDb
      .prepare(
        "SELECT device_id, device_pubkey_b64u FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1"
      )
      .bind(caller.user_hash, phoneDeviceId),
    rawDb
      .prepare(
        "SELECT device_id, device_name, platform, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, user_hash, status, attempts, expires_at FROM pairing_sessions WHERE pairing_code = ?1 LIMIT 1"
      )
      .bind(pairingCode),
  ]);
  const phoneDevice = phoneDevLookupRes?.results?.[0] || null;
  if (!phoneDevice) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PHONE_DEVICE_NOT_AUTHORIZED" },
      403
    );
  }
  const session = sessionLookupRes?.results?.[0] || null;

  if (!session || Number(session.expires_at || 0) < now || session.status === "expired") {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_EXPIRED" },
      410
    );
  }
  if (Number(session.attempts || 0) >= TP_V1_PAIRING_MAX_ATTEMPTS) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare("UPDATE pairing_sessions SET status = 'expired' WHERE pairing_code = ?1 AND status != 'approved'")
      .bind(pairingCode)
      .run();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_MAX_ATTEMPTS_EXCEEDED" },
      429
    );
  }
  if (session.status !== "pending" && session.user_hash !== caller.user_hash) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "UPDATE pairing_sessions SET attempts = attempts + 1, status = CASE WHEN attempts + 1 >= ?2 AND status != 'approved' THEN 'expired' ELSE status END WHERE pairing_code = ?1"
      )
      .bind(pairingCode, TP_V1_PAIRING_MAX_ATTEMPTS)
      .run();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_CLAIMED" },
      409
    );
  }

  // Atomic CAS pending -> sas_ready (or idempotent same user_hash)
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const claimRes = await rawDb
    .prepare(
      "UPDATE pairing_sessions SET phone_device_id = ?1, phone_enc_pub_key = ?2, user_hash = ?3, status = 'sas_ready', attempts = attempts + 1 WHERE pairing_code = ?4 AND expires_at >= ?5 AND attempts < ?6 AND (status = 'pending' OR (status = 'sas_ready' AND user_hash = ?3))"
    )
    .bind(
      phoneDeviceId,
      phoneEncPubKey,
      caller.user_hash,
      pairingCode,
      now,
      TP_V1_PAIRING_MAX_ATTEMPTS
    )
    .run();

  if (Number(claimRes?.meta?.changes ?? 0) !== 1) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const latest = await rawDb
      .prepare("SELECT status, expires_at, attempts FROM pairing_sessions WHERE pairing_code = ?1")
      .bind(pairingCode)
      .first();
    if (!latest || Number(latest.expires_at || 0) < now || latest.status === "expired") {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_SESSION_EXPIRED" },
        410
      );
    }
    if (Number(latest.attempts || 0) >= TP_V1_PAIRING_MAX_ATTEMPTS) {
      await rawDb
        .prepare("UPDATE pairing_sessions SET status = 'expired' WHERE pairing_code = ?1 AND status != 'approved'")
        .bind(pairingCode)
        .run();
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "PAIRING_MAX_ATTEMPTS_EXCEEDED" },
        429
      );
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_CLAIMED" },
      409
    );
  }

  return tpV1JsonResponse(request, url, env, {
    ok: true,
    pairing_code: pairingCode,
    status: "sas_ready",
    device_id: session.device_id,
    device_name: session.device_name,
    platform: session.platform,
    device_pubkey_b64u: session.device_pubkey_b64u,
    device_enc_pub_key: session.device_enc_pub_key,
    enc_key_sig_b64u: session.enc_key_sig_b64u,
    user_hash: caller.user_hash,
    current_key_version: caller.current_key_version,
  });
}

async function tpV14HandlePairingCommit(request, url, env) {
  const rl = tpV1CheckIpRateLimit(request, "pairing_commit", 15, 60000);
  if (!rl.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(rl.retryAfterSec) }
    );
  }
  const parsedBody = await tpV1ReadJsonBodyLimited(request);
  if (!parsedBody.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
      parsedBody.status
    );
  }
  const body = parsedBody.body;
  if (!tpV1HasAnyAuthHeader(request)) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "UNAUTHORIZED" }, 401);
  }
  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }
  const caller = await tpV1ResolveAuthenticatedCaller(request, env, rawDb, body);
  if (!caller) {
    return tpV1AuthRejectedResponse(request, url, env);
  }
  if (caller.is_guest) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "GUEST_ACCESS_FORBIDDEN" }, 403);
  }
  if (caller.shadow_quarantine) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "ACCOUNT_RESTRICTED" }, 403);
  }
  await tpV14EnsureAdditiveSchema(rawDb);

  const pairingCode = String(body?.pairing_code || "").trim().toUpperCase();
  const phoneDeviceId = String(body?.phone_device_id || "").trim();
  const phoneCommitSig = String(body?.phone_commit_sig_b64u || "").trim();
  const pairingWrappedUserKey = String(body?.pairing_wrapped_user_key_b64u || "").trim();
  const permanentWrappedUserKey = String(body?.wrapped_user_key_b64u || "").trim();
  const wrappedByoTgApi = String(body?.wrapped_byo_tg_api_b64u || "").trim();
  const wrappedAppKeysObj =
    body?.wrapped_app_keys_b64u && typeof body.wrapped_app_keys_b64u === "object"
      ? body.wrapped_app_keys_b64u
      : null;

  if (
    !pairingCode ||
    !phoneDeviceId ||
    !phoneCommitSig ||
    !pairingWrappedUserKey ||
    !permanentWrappedUserKey ||
    !wrappedAppKeysObj
  ) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_COMMIT_FIELDS_MISSING" },
      400
    );
  }
  if (!tpV14IsValidSafeId(pairingCode) || !tpV14IsValidSafeId(phoneDeviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_PAIRING_COMMIT_FIELDS" },
      400
    );
  }

  // Validate 0x02 wrap envelopes strictly per CONTRACT.md §5.2 & §5.3:
  // - pairing_wrapped_user_key_b64u: Leaf 65-byte plaintext ([0x01 || user_private_key || device_psk])
  // - wrapped_user_key_b64u: 65-byte leaf (or 97-byte primary) permanent envelope
  // - wrapped_app_keys_b64u: Map of key_version -> 32-byte Live-App-Key 0x02 envelope
  if (!tpV14IsValidWrapEnvelope02B64u(pairingWrappedUserKey, [65])) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_PAIRING_USER_KEY_ENVELOPE" },
      400
    );
  }
  if (!tpV14IsValidWrapEnvelope02B64u(permanentWrappedUserKey, [65, 97])) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_WRAPPED_USER_KEY_ENVELOPE" },
      400
    );
  }
  if (wrappedByoTgApi && !tpV14IsValidWrapEnvelope02B64u(wrappedByoTgApi, [64])) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_WRAPPED_BYO_TG_API_ENVELOPE" },
      400
    );
  }

  const sanitizedAppKeys = {};
  const appKeyEntries = Object.entries(wrappedAppKeysObj);
  if (appKeyEntries.length === 0 || appKeyEntries.length > 32) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_WRAPPED_APP_KEYS" },
      400
    );
  }
  for (const [kvStr, envB64u] of appKeyEntries) {
    const kvNum = Number(kvStr);
    const wrappedStr = String(envB64u || "").trim();
    if (
      !Number.isInteger(kvNum) ||
      kvNum <= 0 ||
      !tpV14IsValidWrapEnvelope02B64u(wrappedStr, [32])
    ) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "INVALID_WRAPPED_APP_KEY_ENVELOPE", key_version: kvStr },
        400
      );
    }
    sanitizedAppKeys[String(kvNum)] = wrappedStr;
  }

  if (await tpV14IsDeviceRevoked(rawDb, phoneDeviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PHONE_DEVICE_REVOKED" },
      403
    );
  }

  const now = Date.now();
  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const [sessionRes, phoneDevRes] = await rawDb.batch([
    rawDb
      .prepare(
        "SELECT device_id, device_name, platform, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, phone_device_id, user_hash, status, expires_at FROM pairing_sessions WHERE pairing_code = ?1 LIMIT 1"
      )
      .bind(pairingCode),
    rawDb
      .prepare(
        "SELECT device_id, device_pubkey_b64u FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NULL LIMIT 1"
      )
      .bind(caller.user_hash, phoneDeviceId),
  ]);
  const session = sessionRes?.results?.[0] || null;
  const phoneDevice = phoneDevRes?.results?.[0] || null;

  if (!phoneDevice) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PHONE_DEVICE_NOT_AUTHORIZED" },
      403
    );
  }
  if (!session || Number(session.expires_at || 0) < now || session.status === "expired") {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_EXPIRED" },
      410
    );
  }
  if (
    session.status !== "sas_ready" ||
    session.user_hash !== caller.user_hash ||
    session.phone_device_id !== phoneDeviceId
  ) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_NOT_READY" },
      409
    );
  }
  if (!tpV14IsValidSafeId(session.device_id) || session.device_id === "*") {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "WILDCARD_DEVICE_ID_FORBIDDEN" },
      400
    );
  }

  // Verify phone_commit_sig_b64u against user_devices.device_pubkey_b64u of phone_device_id (CONTRACT.md §5.1 #4)
  const commitMsg = `TP_PAIR_COMMIT:${pairingCode}:${session.device_id}:${session.device_pubkey_b64u}:${session.device_enc_pub_key}:${caller.user_hash}`;
  const validCommitSig = await tpV14VerifyEd25519StrictB64u(
    phoneDevice.device_pubkey_b64u,
    commitMsg,
    phoneCommitSig
  );
  if (!validCommitSig) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_PHONE_COMMIT_SIGNATURE" },
      403
    );
  }

  const thirtyDaysAgo = now - TP_V1_THIRTY_DAYS_MS;
  const wrappedAppKeysJson = JSON.stringify(sanitizedAppKeys);
  const targetPlatformLower = String(session.platform || "").trim().toLowerCase();
  if (
    targetPlatformLower === "android_tv" &&
    !tpV14IsValidWrapEnvelope02B64u(permanentWrappedUserKey, [65])
  ) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_WRAPPED_USER_KEY_ENVELOPE" },
      400
    );
  }
  const isPrimaryUserKeyEnvelope97 = tpV14IsValidWrapEnvelope02B64u(permanentWrappedUserKey, [97]);
  const effectiveDeviceTier =
    targetPlatformLower === "android_tv"
      ? "leaf"
      : isPrimaryUserKeyEnvelope97
        ? "trusted"
        : "leaf";

  // Atomic SQL CAS (sas_ready -> approved): device quota + churn limit + Grow-Only revocation check + explicit Leaf-0x01 tier for TV
  const insertDeviceStmt = rawDb
    .prepare(
      "INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, revoked_by_admin, revoked_at, last_seen_at, created_at) SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?15, 0, NULL, ?9, ?9 WHERE (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) < ?10 AND (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?11 AND COALESCE(revoked_by_admin, 0) = 0) < ?12 AND NOT EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AND NOT EXISTS (SELECT 1 FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AND NOT EXISTS (SELECT 1 FROM device_revocations WHERE device_id = ?2) AND EXISTS (SELECT 1 FROM pairing_sessions WHERE pairing_code = ?13 AND user_hash = ?1 AND phone_device_id = ?14 AND status = 'sas_ready' AND expires_at >= ?9) ON CONFLICT(user_hash, device_id) DO UPDATE SET platform = excluded.platform, device_name = excluded.device_name, device_pubkey_b64u = excluded.device_pubkey_b64u, enc_pub_key = excluded.enc_pub_key, enc_key_sig_b64u = excluded.enc_key_sig_b64u, wrapped_user_key_b64u = excluded.wrapped_user_key_b64u, device_tier = excluded.device_tier, last_seen_at = excluded.last_seen_at WHERE user_devices.revoked_at IS NULL"
    )
    .bind(
      caller.user_hash,
      session.device_id,
      session.platform,
      session.device_name,
      session.device_pubkey_b64u,
      session.device_enc_pub_key,
      session.enc_key_sig_b64u,
      permanentWrappedUserKey,
      now,
      TP_V1_MAX_ACTIVE_DEVICES,
      thirtyDaysAgo,
      TP_V1_MAX_REVOCATIONS_30D,
      pairingCode,
      phoneDeviceId,
      effectiveDeviceTier
    );

  const approveSessionStmt = rawDb
    .prepare(
      "UPDATE pairing_sessions SET status = 'approved', phone_commit_sig_b64u = ?1, wrapped_app_keys_b64u = ?2, wrapped_user_key_b64u = ?3, wrapped_byo_tg_api_b64u = ?9 WHERE pairing_code = ?4 AND user_hash = ?5 AND phone_device_id = ?6 AND status = 'sas_ready' AND expires_at >= ?7 AND EXISTS (SELECT 1 FROM user_devices WHERE user_hash = ?5 AND device_id = ?8 AND revoked_at IS NULL)"
    )
    .bind(
      phoneCommitSig,
      wrappedAppKeysJson,
      pairingWrappedUserKey,
      pairingCode,
      caller.user_hash,
      phoneDeviceId,
      now,
      session.device_id,
      wrappedByoTgApi
    );

  const envelopeStmts = Object.entries(sanitizedAppKeys).map(([kvStr, wrappedB64u]) =>
    rawDb
      .prepare(
        "INSERT INTO key_envelopes (user_hash, device_id, key_version, status, wrapped_app_key_b64u, updated_at, created_at) SELECT ?1, ?2, ?3, 'active', ?4, ?5, ?5 WHERE EXISTS (SELECT 1 FROM pairing_sessions WHERE pairing_code = ?6 AND user_hash = ?1 AND status = 'approved') ON CONFLICT(user_hash, device_id, key_version) DO UPDATE SET status = 'active', wrapped_app_key_b64u = excluded.wrapped_app_key_b64u, updated_at = excluded.updated_at"
      )
      .bind(
        caller.user_hash,
        session.device_id,
        Number(kvStr),
        wrappedB64u,
        now,
        pairingCode
      )
  );

  const commitRes = await tpV1RunD1BatchWithRetry(rawDb, [
    insertDeviceStmt,
    approveSessionStmt,
    ...envelopeStmts,
  ]);

  const devChanges = Number(commitRes?.[0]?.meta?.changes ?? 0);
  const sessChanges = Number(commitRes?.[1]?.meta?.changes ?? 0);

  if (devChanges !== 1 || sessChanges !== 1) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    const diag = await rawDb
      .prepare(
        "SELECT (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NULL AND device_id != ?2) AS active_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND revoked_at IS NOT NULL AND revoked_at > ?3 AND COALESCE(revoked_by_admin, 0) = 0) AS recent_rev_cnt, (SELECT COUNT(1) FROM user_devices WHERE user_hash = ?1 AND device_id = ?2 AND revoked_at IS NOT NULL) AS same_dev_rev, (SELECT COUNT(1) FROM device_revocations WHERE device_id = ?2) AS global_rev, (SELECT COUNT(1) FROM user_devices WHERE device_id = ?2 AND user_hash != ?1) AS other_owner_cnt"
      )
      .bind(caller.user_hash, session.device_id, thirtyDaysAgo)
      .first();
    if (Number(diag?.active_cnt || 0) >= TP_V1_MAX_ACTIVE_DEVICES) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        {
          ok: false,
          error: "MAX_ACTIVE_DEVICES_REACHED",
          max_active_devices: TP_V1_MAX_ACTIVE_DEVICES,
        },
        403
      );
    }
    if (Number(diag?.recent_rev_cnt || 0) >= TP_V1_MAX_REVOCATIONS_30D) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "REVOCATION_CHURN_LIMIT_EXCEEDED" },
        403
      );
    }
    if (Number(diag?.same_dev_rev || 0) > 0 || Number(diag?.global_rev || 0) > 0) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_ALREADY_REVOKED" },
        409
      );
    }
    if (Number(diag?.other_owner_cnt || 0) > 0) {
      return tpV1JsonResponse(
        request,
        url,
        env,
        { ok: false, error: "DEVICE_ID_CONFLICT" },
        409
      );
    }
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_NOT_READY" },
      409
    );
  }

  if (typeof tpV1InvalidateCatalogKeyVipCache === "function") {
    tpV1InvalidateCatalogKeyVipCache(rawDb, caller.user_hash);
  }

  return tpV1JsonResponse(request, url, env, {
    ok: true,
    status: "approved",
    device_id: session.device_id,
    user_hash: caller.user_hash,
  });
}

async function tpV14HandlePairingPoll(request, url, env) {
  const rl = tpV1CheckIpRateLimit(request, "pairing_poll", 60, 60000);
  if (!rl.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "RATE_LIMITED", retry_after_ms: rl.retryAfterSec * 1000 },
      429,
      { "Retry-After": String(rl.retryAfterSec) }
    );
  }
  const parsedBody = await tpV1ReadJsonBodyLimited(request);
  if (!parsedBody.ok) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: parsedBody.error, max_bytes: parsedBody.maxBytes },
      parsedBody.status
    );
  }
  const body = parsedBody.body;

  const pairingCode = String(body?.pairing_code || "").trim().toUpperCase();
  const deviceId = String(body?.device_id || "").trim();
  const rawTs = body?.timestamp;
  const pollTs = Number(rawTs ?? 0);
  const pollSigB64u = String(body?.device_poll_sig_b64u || "").trim();

  if (
    !pairingCode ||
    !deviceId ||
    rawTs === undefined ||
    rawTs === null ||
    !Number.isSafeInteger(pollTs) ||
    pollTs <= 0 ||
    !pollSigB64u
  ) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_POLL_FIELDS_MISSING" },
      400
    );
  }
  if (!tpV14IsValidSafeId(pairingCode) || !tpV14IsValidSafeId(deviceId)) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "INVALID_PAIRING_POLL_FIELDS" },
      400
    );
  }

  // Strict ±60s window BEFORE D1 lookup (CONTRACT.md §5.1 #5)
  const now = Date.now();
  if (Math.abs(now - pollTs) > TP_V14_PAIRING_POLL_SKEW_MS) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_POLL_TIMESTAMP_OUT_OF_WINDOW" },
      401
    );
  }

  const rawDb = await tpV1GetReadyDb(env);
  if (!rawDb) {
    return tpV1JsonResponse(request, url, env, { ok: false, error: "D1_UNAVAILABLE" }, 503);
  }
  await tpV14EnsureAdditiveSchema(rawDb);

  if (typeof countD1Subrequest === "function") countD1Subrequest();
  const session = await rawDb
    .prepare(
      "SELECT p.*, m.current_key_version, u.status AS user_status FROM pairing_sessions p LEFT JOIN system_meta m ON m.id = 1 LEFT JOIN allowed_users u ON u.user_hash = p.user_hash WHERE p.pairing_code = ?1"
    )
    .bind(pairingCode)
    .first();

  if (!session || session.device_id !== deviceId) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_SESSION_NOT_FOUND" },
      404
    );
  }

  // Proof-of-Possession: signed by new device over TP_PAIR_POLL:<pairing_code>:<device_id>:<timestamp>
  const pollMsg = `TP_PAIR_POLL:${pairingCode}:${deviceId}:${pollTs}`;
  const validPollSig = await tpV14VerifyEd25519StrictB64u(
    session.device_pubkey_b64u,
    pollMsg,
    pollSigB64u
  );
  if (!validPollSig) {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_POLL_SIGNATURE_INVALID" },
      403
    );
  }

  if (Number(session.expires_at || 0) < now || session.status === "expired") {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, status: "expired", error: "PAIRING_SESSION_EXPIRED" },
      410
    );
  }

  if (session.status === "pending") {
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      status: "pending",
      expires_at: Number(session.expires_at),
    });
  }
  if (session.status === "sas_ready") {
    return tpV1JsonResponse(request, url, env, {
      ok: true,
      status: "sas_ready",
      phone_enc_pub_key: String(session.phone_enc_pub_key || ""),
      expires_at: Number(session.expires_at),
    });
  }

  // status === 'approved': verify user active & device not revoked, then return IDEMPOTENTLY WITHOUT session_token!
  const devRevoked = await tpV14IsDeviceRevoked(rawDb, deviceId);
  if (session.user_status !== "active" || devRevoked) {
    if (typeof countD1Subrequest === "function") countD1Subrequest();
    await rawDb
      .prepare(
        "UPDATE pairing_sessions SET wrapped_app_keys_b64u = '', wrapped_user_key_b64u = '', wrapped_byo_tg_api_b64u = '', status = 'expired' WHERE pairing_code = ?1"
      )
      .bind(pairingCode)
      .run();
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, status: "expired", error: "USER_REVOKED_OR_INACTIVE" },
      403
    );
  }

  let wrappedAppKeys = {};
  try {
    const parsedKeys = JSON.parse(session.wrapped_app_keys_b64u || "{}");
    if (!parsedKeys || typeof parsedKeys !== "object" || Array.isArray(parsedKeys)) {
      throw new Error("INVALID_WRAPPED_APP_KEYS");
    }
    wrappedAppKeys = parsedKeys;
  } catch {
    return tpV1JsonResponse(
      request,
      url,
      env,
      { ok: false, error: "PAIRING_DATA_CORRUPTED" },
      500
    );
  }

  // CONTRACT.md §5.3 #4 & #5:
  // - NO session_token returned here (TV authenticates via /api/v1/auth/apk/verify)
  // - Idempotent during 120s TTL; blobs cleared on first successful /api/v1/auth/apk/verify!
  const wrappedByoForPoll = String(session.wrapped_byo_tg_api_b64u || "").trim();
  return tpV1JsonResponse(request, url, env, {
    ok: true,
    status: "approved",
    user_hash: String(session.user_hash),
    device_id: String(session.device_id),
    current_key_version: Number(session.current_key_version || 1),
    pairing_wrapped_user_key_b64u: String(session.wrapped_user_key_b64u || ""),
    wrapped_app_keys_b64u: wrappedAppKeys,
    ...(wrappedByoForPoll ? { wrapped_byo_tg_api_b64u: wrappedByoForPoll } : {}),
    expires_at: Number(session.expires_at),
  });
}

// ============================================================================
// Master Dispatcher for V1.4-Final Guards (invoked by 09-0-teleport-v1-core.js)
// ============================================================================

async function handleTeleportV14GuardsRequest(request, url, env, ctx) {
  const pathname = url.pathname;
  const method = request.method.toUpperCase();

  // 1. Atomic D1 DB.batch Catalog-CAS (when expected_catalog_revision_id / 0x02 / slabs / merkle present)
  if (method === "POST" && pathname === "/api/v1/admin/batch") {
    return await tpV14HandleAdminBatchCas(request, url, env);
  }

  // 1b. Composite Keyset-Pagination for media_sources (and catalog/sync?scope=sources)
  if (
    method === "GET" &&
    (pathname === "/api/v1/sources/sync" ||
      pathname === "/api/sources/sync" ||
      ((pathname === "/api/v1/catalog/sync" || pathname === "/api/catalog/sync") &&
        String(url.searchParams.get("scope") || "").trim().toLowerCase() === "sources"))
  ) {
    return await tpV14HandleSourcesSync(request, url, env, ctx);
  }

  // Note: GET /api/(v1/)?catalog/sync enforces device_revocations strictly inside
  // tpV1ResolveAuthenticatedCaller AFTER token verification (0 pre-auth D1 reads).

  // 2. Delivery-Routing-Guard (POST /api/(v1/)?stream/request-slab & /stream/request-chunk — no legacy fallthrough)
  if (
    method === "POST" &&
    (pathname === "/api/v1/stream/request-slab" ||
      pathname === "/api/stream/request-slab" ||
      pathname === "/api/v1/stream/request-chunk" ||
      pathname === "/api/stream/request-chunk")
  ) {
    return await tpV14HandleRequestSlab(request, url, env, ctx);
  }

  // 3a. Hardened TMA initData Auth (dedicated Auth-Bot, no dup keys, <=300s, tma:<sha256> replay)
  if (
    method === "POST" &&
    (pathname === "/api/auth/tma-session" || pathname === "/api/v1/auth/tma")
  ) {
    return await tpV14HandleTmaAuth(request, url, env);
  }

  // 3b. Hardened 0x02 Pairing Endpoints (CONTRACT.md §5.3 #5)
  if (method === "GET" && pathname === "/api/v1/pairing/pow") {
    return await tpV14HandlePairingPow(request, url, env);
  }
  if (method === "POST" && pathname === "/api/v1/pairing/start") {
    return await tpV14HandlePairingStart(request, url, env);
  }
  if (method === "POST" && pathname === "/api/v1/pairing/lookup") {
    return await tpV14HandlePairingLookup(request, url, env);
  }
  if (method === "POST" && pathname === "/api/v1/pairing/commit") {
    return await tpV14HandlePairingCommit(request, url, env);
  }
  if (method === "POST" && pathname === "/api/v1/pairing/poll") {
    return await tpV14HandlePairingPoll(request, url, env);
  }

  return null;
}
