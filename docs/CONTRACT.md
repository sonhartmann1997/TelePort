# TELEPORT V1.4-Final (v9 / Phase-0-Lock) – System- & Architektur-Vertrag (`CONTRACT.md`)

> **Geltungsbereich:** Verbindlicher Vertrag für **TelePort V1 / V1.4** (mit zukunftssicheren Schema-, Krypto-, Slab- & Governance-Ankern für V1.5 / V2.0).
> Explizit ausgeschlossen in V1.0-Core (erst ab Prio 4/5): Backup-Tresor, SLIP-39-Nachfolge, Multi-Bot-Failover, Invite-Baum, Multi-Profile/Tarn-PIN, Wunsch-Board, Gastpass, LAN-P2P, Nostr-WatchParty.
> Dieses Dokument ist die alleinige verbindliche Referenz („Single Source of Truth“, 100 % Byte-identisch für JS & Kotlin) für **Cloudflare Worker (D1/Edge)**, **Browser/TMA (WebCrypto/MTProto)**, **Lokales Admin-Tool (`127.0.0.1`)** und **Android / Fire TV (Kotlin / Conscrypt + Tink / TDLib / Media3)**.

---

## 0. Verbindliche ID-, Format- & Kodierungs-Invarianten

1. **Strikte ID-Allowlist (Anti-AAD- & Signatur-Kollision):** Alle IDs, die in `|`- oder `:`-getrennten AAD- oder Signatur-Strings erscheinen (`media_id`, `source_id`, `slab_id`, `device_id`, `user_hash`, `profile_id`, `key_slot`, `pairing_code`), MÜSSEN strikt dem Regex `^[a-zA-Z0-9_-]{1,64}$` genügen. Die Trennzeichen `|`, `:`, `\n` und `\0` sind hart verboten — Worker und Clients lehnen abweichende IDs vor jeder Krypto-Operation mit `400` ab.
2. **Kanonische `media_id`-Konvention:**
   - Filme: `m_<tmdb_id>` (z. B. `m_603`).
   - Serien: kanonisch `tv_<tmdb_id>` (z. B. `tv_1396`); `s_<tmdb_id>` ist ausschließlich als Legacy-Lese-Alias zulässig und wird niemals neu geschrieben.
3. **Kanonische Binär-Signaturen für neue V1.4/V1.5-Nachrichten:** Neue Signaturen (Merkle-Root, Beacon, Mesh, Succession, Update-Manifest) signieren **niemals** `JSON.stringify()`, sondern feste Binär-Structs mit `u16_be`-Längenpräfixen für variabel lange Felder und eindeutigem ASCII-Kontext-Prefix.
4. **Constant-Time-Pflicht:** Jeder Vergleich von MACs, `kcommit`, `key_check_value`, `invite_tokens`, `X-Health-Secret`, `X-Telegram-Bot-Api-Secret-Token` und `initData`-HMAC erfolgt strikt zeitkonstant (`crypto.subtle.timingSafeEqual` im Worker/JS; `MessageDigest.isEqual` in Kotlin).
5. **JS-64-Bit-Bitmasken-Regel:** 64-Bit-Bitmasken (`genre_mask`, `tech_mask`) dürfen in JavaScript **niemals** mit `Number`-Bit-Operatoren (`&`, `|`, `<<`) verarbeitet werden (schneiden auf signed 32-Bit ab!). Entweder strikt `BigInt` (als Dezimal-String/`BLOB(8)`) oder zwei unsigned 32-Bit-Felder (`*_lo`, `*_hi`).
6. **32-Byte-Raw-Key- & Fire-OS-Provider-Pflicht (JS ↔ Kotlin):**
   - Alle `Ed25519`- und `X25519`-Public-Keys in DB (`device_pubkey_b64u`, `enc_pub_key`, `phone_enc_pub_key`, `ingest_pub_key`), QR-Code, AAD, `info` und Envelopes sind strikt **32 rohe Key-Bytes** (`43` Base64URL-Zeichen ohne `=`) — **niemals** 44-Byte X.509 SPKI DER.
   - **Fire-OS-6/7/8-Crash-Schutz (API 25/28/30):** Androids System-Conscrypt unterstützt `Ed25519`/`X25519` erst ab **Android 13 (API 33)**! Auf Android/Fire TV gilt daher strikte Provider-Trennung:
     - **Symmetrisch & Hash (`AES/CTR/NoPadding`, `AES/GCM/NoPadding`, `SHA-256`, `HmacSHA256`):** Zwingend Android-System-**Conscrypt** (Hardware-AES/SHA2, niemals `"BC"`).
     - **Asymmetrisch (`Ed25519` & `X25519`):** Zwingend über **Google Tink (`com.google.crypto.tink:tink-android`, SHA-256 gepinnt)**: `Ed25519Sign`/`Ed25519Verify` + `X25519.computeSharedSecret` (arbeitet nativ auf 32-Byte-Raw-Keys, strikt RFC-8032, läuft auf Fire OS 6/7/8 ohne `NoSuchAlgorithmException`!). Niemals `KeyPairGenerator.getInstance("Ed25519")` / `"X25519"` auf Android!

---

## 1. D1-Datenbank-Schema & Typen-Vertrag

### 1.1 Harte Speichertypen-, Batch- & Index-Regeln
1. **Kodierung verschlüsselter Payloads:** Bestehende V1-Spalten (`*_b64u`) führen Envelopes, Salts und Nonces als `TEXT` im Format **Base64URL ohne Padding (`=`)** (kompatibel zum bestehenden Repo `1.1–3.6`). Neue Massendaten (`slabs`, künftige `catalog_pages`) nutzen kompakte Hex-/Binärfelder.
2. **ID- & Integer-Sicherheit:**
   - `revision_id`, `catalog_revision_id` und `key_version` sind streng monoton steigende 53-Bit-sichere `INTEGER` (`1 .. 9007199254740991`, `Number.isSafeInteger()` garantiert).
   - Telegram-IDs (`chat_id`, `tg_user_id`), Hashes (`user_hash`, `slab_root_hex`) und IDs (`device_id`, `source_id`, `slab_id`) werden als `TEXT` geführt (keine 64-Bit-/Vorzeichen-Drift zwischen SQLite, V8 und JVM).
   - `device_id` ist immer eine frische zufällige **128-Bit-ID** pro Pairing (niemals aus `ANDROID_ID` oder Hardware-IDs abgeleitet!).
3. **Null-Verbot in `UNIQUE` / `ON CONFLICT`:** Keine Spalte innerhalb eines `PRIMARY KEY` oder `UNIQUE`-Constraints darf `NULL` sein. Feste Sentinel-Werte: `season = 0`, `episode = 0`, `profile_id = 'default'`.
4. **Epochen- & Schema-Tracking (Kein `PRAGMA user_version`-Write in D1):** Strukturversion ausschließlich über `system_meta.schema_version` & `schema_migrations`; `system_meta.db_epoch_id` erkennt Datenbank-Resets sofort.
5. **D1-Batch- & Worker-CPU-Limits (`d1BatchChunked`):**
   - Maximal `MAX_BATCH = 50` Statements pro Batch, maximal `100` `?`-Parameter pro Statement, maximal `80 KB` SQL pro Statement.
   - **Worker Free-Tier-Schutz (`10 ms` CPU / `50` Subrequests):** Schreib-Endpunkte (z. B. Keyring-Rotation) paginieren auf **max. 25–40 Items pro HTTP-Call**. Der Worker führt niemals `gzip`/`deflate` oder schwere Katalog-Serialisierung aus.
   - **Kein D1-1-MB-Sprengsatz:** Die `192` 1-MiB-Slot-Hashes liegen **nicht** in D1, sondern im festen `8-KiB`-Kopf jedes Telegram-Slabs (Abschnitt 2.1). D1 speichert pro `192-MiB`-Slab ausschließlich den `32-Byte slab_root_hex`.
   - **Anti-Duplikat-Schutz:** Ein ungesalzener `SHA-256(Original-MKV)` darf **niemals** in D1 gespeichert werden (Confirmation-of-a-File-Oracle!). Anti-Duplikat-Hashes werden ausschließlich gekeyed (`HMAC-SHA256(dedup_key, file_sha256)`) in der lokalen Admin-DB geführt.

### 1.2 Verbindliches SQL-DDL (Cloudflare D1 / SQLite – V1.4-Final)

```sql
PRAGMA foreign_keys = ON;

-- 1. Migrations-Protokoll
CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  applied_at INTEGER NOT NULL,
  checksum_sha256 TEXT NOT NULL
);

-- 2. Globale System- & Schlüssel-Epoche (Singleton: id = 1)
CREATE TABLE IF NOT EXISTS system_meta (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  schema_version INTEGER NOT NULL DEFAULT 2,
  db_epoch_id TEXT NOT NULL,
  current_key_version INTEGER NOT NULL DEFAULT 1,
  min_write_key_version INTEGER NOT NULL DEFAULT 1,
  min_supported_app_version TEXT NOT NULL DEFAULT '1.0.0',
  min_web_version TEXT NOT NULL DEFAULT '1.0.0',          -- SW Cache-Reset Trigger
  client_api_version INTEGER NOT NULL DEFAULT 1,
  ingest_pub_key TEXT NOT NULL DEFAULT '',
  beacon_chat_id TEXT NOT NULL DEFAULT '',
  catalog_revision_id INTEGER NOT NULL DEFAULT 0,
  merkle_item_count INTEGER NOT NULL DEFAULT 0,           -- Anzahl Blätter im RFC-6962-Merkle-Tree
  catalog_merkle_root TEXT NOT NULL DEFAULT '',           -- RFC-6962 Root (64 hex)
  prev_catalog_merkle_root TEXT NOT NULL DEFAULT '',      -- Vorherige Root (64 hex; bei Erst-Init 64×'0')
  revocation_set_hash TEXT NOT NULL DEFAULT '',           -- Anti-Split-View Hash (64 hex)
  catalog_root_sig_b64u TEXT NOT NULL DEFAULT '',         -- Ed25519 über Merkle-Header
  updated_at INTEGER NOT NULL
);

-- 3. Autorisierte Benutzer (Zero-Knowledge: nur HMAC-SHA256 user_hash im RAM berechnet)
CREATE TABLE IF NOT EXISTS allowed_users (
  user_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'trusted', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'shadow_quarantine')),
  started_bots_mask INTEGER NOT NULL DEFAULT 1,           -- Bitmaske gestarteter Pool-Bots (Anti-403)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 4. Registrierte Endgeräte (Browser, Fire TV, Android)
CREATE TABLE IF NOT EXISTS user_devices (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('web', 'android_tv', 'android_mobile')),
  device_name TEXT NOT NULL DEFAULT '',
  device_pubkey_b64u TEXT NOT NULL,
  enc_pub_key TEXT NOT NULL DEFAULT '',
  enc_key_sig_b64u TEXT NOT NULL DEFAULT '',
  reg_mac_b64u TEXT NOT NULL DEFAULT '',                  -- Key-Confirmation-MAC beim Erstgerät-Onboarding (via user_psk)
  wrapped_user_key_b64u TEXT NOT NULL,
  delivery_tg_hash TEXT NOT NULL DEFAULT '',
  is_ephemeral INTEGER NOT NULL DEFAULT 0 CHECK (is_ephemeral IN (0, 1)), -- TMA/Tab vs. APK/PWA
  expires_at INTEGER DEFAULT NULL,                        -- Auto-TTL für ephemere Web-Sessions
  revoked_at INTEGER DEFAULT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 4b. Grow-Only-Geräte-Widerrufsliste (strikt monoton wachsend, niemals DELETE; bei User-Revoke alle device_ids des Users hier eintragen!)
CREATE TABLE IF NOT EXISTS device_revocations (
  device_id TEXT PRIMARY KEY,
  user_hash TEXT NOT NULL,
  revoked_by_seq INTEGER NOT NULL,
  revoked_at INTEGER NOT NULL
);

-- 5. TV-/Geräte-Kopplung (Kurzlebige 2-Schritt-QR/SAS-Pairing-Sessions)
CREATE TABLE IF NOT EXISTS pairing_sessions (
  pairing_code TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android_tv',
  device_name TEXT NOT NULL DEFAULT '',
  device_pubkey_b64u TEXT NOT NULL,
  device_enc_pub_key TEXT NOT NULL DEFAULT '',
  enc_key_sig_b64u TEXT NOT NULL DEFAULT '',
  reg_mac_b64u TEXT NOT NULL DEFAULT '',                  -- Key-Confirmation-MAC (bei Admin-Invite über user_psk)
  phone_device_id TEXT NOT NULL DEFAULT '',               -- Freigebendes Gerät des Nutzers
  phone_enc_pub_key TEXT NOT NULL DEFAULT '',
  phone_commit_sig_b64u TEXT NOT NULL DEFAULT '',         -- Ed25519-Signatur des freigebenden Handys/Admins
  user_hash TEXT NOT NULL DEFAULT '',
  wrapped_app_keys_b64u TEXT NOT NULL DEFAULT '',
  wrapped_user_key_b64u TEXT NOT NULL DEFAULT '',         -- Einmal-Transfer (key_slot='pair-user', pair_psk); geleert nach 1. /auth/apk/verify
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sas_ready', 'approved', 'expired')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 6. Schlüssel-Umschläge (Live-App-Key pro User, Gerät & key_version; 2-Phasen: staged -> active)
CREATE TABLE IF NOT EXISTS key_envelopes (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '*',                    -- Bei Envelope 0x02 STRIKT gerätespezifisch (niemals '*')!
  key_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('staged', 'active')),
  wrapped_app_key_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id, key_version),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 7. Telegram-Kanäle ('storage', 'admin', 'airlock', 'parity')
CREATE TABLE IF NOT EXISTS storage_channels (
  channel_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock', 'parity')),
  zone TEXT NOT NULL DEFAULT 'eu-central',
  account_slot INTEGER NOT NULL DEFAULT 1,
  dc_id INTEGER NOT NULL DEFAULT 2,
  msg_count INTEGER NOT NULL DEFAULT 0,                   -- 800k-Auto-Sharding-Zähler
  is_writable INTEGER NOT NULL DEFAULT 1 CHECK (is_writable IN (0, 1)), -- 0 ab 800k (Read-Only, bleibt lesbar!)
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),     -- 1 = lesbar/aktiv
  health_status TEXT NOT NULL DEFAULT 'healthy',
  fail_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- 7b. Physische 192-MiB+8-KiB-Slabs (D1 speichert NUR 32-B slab_root_hex + veränderbares Routing!)
CREATE TABLE IF NOT EXISTS slabs (
  slab_id TEXT PRIMARY KEY,                               -- 32 Hex-Zeichen (16 Zufallsbytes)
  role TEXT NOT NULL DEFAULT 'data' CHECK (role IN ('data', 'parity')),
  channel_id TEXT NOT NULL,
  bot_api_message_id INTEGER NOT NULL,
  tdlib_message_id INTEGER NOT NULL,
  byte_size INTEGER NOT NULL CHECK (byte_size = 201334784),
  slab_root_hex TEXT NOT NULL,                            -- 64 Hex-Zeichen (SHA-256 über 8-KiB-Kopf bzw. Parity-Hash)
  key_version INTEGER NOT NULL,                           -- Epochen-Reinheit pro Slab!
  active_slots INTEGER NOT NULL DEFAULT 0 CHECK (active_slots BETWEEN 0 AND 192),
  stripe_id TEXT NOT NULL DEFAULT '',                     -- Kontinuierliches 4+1-Striped-XOR
  stripe_pos INTEGER NOT NULL DEFAULT 0 CHECK (stripe_pos BETWEEN 0 AND 4), -- 0..3 = Daten, 4 = Parität P
  updated_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE (channel_id, bot_api_message_id),
  FOREIGN KEY (channel_id) REFERENCES storage_channels(channel_id)
);

-- 8. Verschlüsselter Medien-Katalog (AES-256-GCM mit Live-App-Key)
CREATE TABLE IF NOT EXISTS media_catalog (
  media_id TEXT PRIMARY KEY,
  tmdb_id INTEGER NOT NULL,
  media_type TEXT NOT NULL CHECK (media_type IN ('movie', 'tv')),
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  encrypted_meta_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  UNIQUE (tmdb_id, media_type)
);

-- 9. Verschlüsselte Quellen-Manifeste pro Medium & Episode (AES-256-GCM mit Live-App-Key)
CREATE TABLE IF NOT EXISTS media_sources (
  media_id TEXT NOT NULL,
  tmdb_id INTEGER NOT NULL,
  season INTEGER NOT NULL DEFAULT 0,
  episode INTEGER NOT NULL DEFAULT 0,
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  encrypted_sources_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (media_id, season, episode)
);

-- 10. Weiterschauen-Fortschritt (AES-256-GCM mit User-Private-Key; user_key_version != app key_version!)
CREATE TABLE IF NOT EXISTS watch_progress (
  user_hash TEXT NOT NULL,
  profile_id TEXT NOT NULL DEFAULT 'default',
  media_id TEXT NOT NULL,
  season INTEGER NOT NULL DEFAULT 0,
  episode INTEGER NOT NULL DEFAULT 0,
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,                 -- user_key_version (unabhängig von system_meta.current_key_version!)
  encrypted_state_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, profile_id, media_id, season, episode),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 11. Merkliste / Watchlist (AES-256-GCM mit User-Private-Key; user_key_version != app key_version!)
CREATE TABLE IF NOT EXISTS watchlist (
  user_hash TEXT NOT NULL,
  profile_id TEXT NOT NULL DEFAULT 'default',
  media_id TEXT NOT NULL,
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL DEFAULT 1,                 -- user_key_version (unabhängig von system_meta.current_key_version!)
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  encrypted_item_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, profile_id, media_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 12. Replay-Schutz mit Namespace-Prefix: 'adm:<nonce>', 'apk:<challenge>', 'tma:<sha256_hex(raw_initData)>'
CREATE TABLE IF NOT EXISTS admin_nonces (
  nonce TEXT PRIMARY KEY,
  admin_user_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 13. Transiente Chunk-Zuordnung (Legacy V1 Passthrough / Bestandsimporte)
CREATE TABLE IF NOT EXISTS active_stream_chunks (
  source_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  channel_id TEXT NOT NULL,
  bot_api_message_id INTEGER NOT NULL,
  tdlib_message_id INTEGER NOT NULL,
  byte_offset INTEGER NOT NULL,
  byte_size INTEGER NOT NULL,
  sha256 TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (source_id, chunk_index)
);

-- 14. Privat-Chat-Bot-Bridge Delivery-Tracking (LRU-evicted; Slab-basiert gegen Doppel-Delivery!)
CREATE TABLE IF NOT EXISTS active_delivery_chunks (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL,
  target_chat_hash TEXT NOT NULL,
  slab_id TEXT NOT NULL,                                  -- Bei Slab-v2: slab_id; bei Legacy-V1: "<source_id>:<chunk_index>"
  correlation_tag TEXT NOT NULL,
  bot_username TEXT NOT NULL DEFAULT '',
  delivered_bot_msg_id INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id, slab_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- Verbindliche Covering Indexes
CREATE INDEX IF NOT EXISTS idx_media_catalog_revision
  ON media_catalog (revision_id, media_id, tmdb_id, media_type, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_media_catalog_tmdb
  ON media_catalog (tmdb_id, media_type, media_id, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_media_sources_tmdb
  ON media_sources (tmdb_id, season, episode, media_id, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_media_sources_revision
  ON media_sources (revision_id, media_id, season, episode, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_slabs_stripe
  ON slabs (stripe_id, stripe_pos, slab_id, role, channel_id, bot_api_message_id);

CREATE INDEX IF NOT EXISTS idx_user_devices_covering
  ON user_devices (user_hash, device_id, platform, revoked_at, last_seen_at);

CREATE INDEX IF NOT EXISTS idx_watch_progress_media_user
  ON watch_progress (media_id, user_hash, profile_id, season, episode, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_watchlist_media_user
  ON watchlist (media_id, user_hash, profile_id, revision_id, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_active_delivery_lru
  ON active_delivery_chunks (user_hash, device_id, last_used_at ASC);
```

---

## 2. `192-MiB + 8-KiB` Slab-Format & `sources[]`-Schema

### 2.1 Physisches Slab-Binärformat (Anti-Release-Fingerprinting & Verify-before-Decrypt)
Alle neuen verschlüsselten Uploads nutzen exakt gleich große **Slabs** auf Telegram:

```text
SLAB_HEADER_SIZE =       8.192 Bytes (8 KiB, exakt 2× 4-KiB-Pages)
SLOT_SIZE        =   1.048.576 Bytes (1 MiB = 65.536 AES-Blöcke)
SLOTS_PER_SLAB   =         192 Slots (Index 0 .. 191)
SLAB_PAYLOAD     = 201.326.592 Bytes (192 MiB)
SLAB_TOTAL_SIZE  = 201.334.784 Bytes (192 MiB + 8 KiB)
```

**Exaktes Byte-Layout des `8-KiB`-Slab-Headers (Big-Endian):**

| Offset | Länge | Feld | Wert / Regel |
| :--- | :---: | :--- | :--- |
| `0..3` | `4 B` | `magic` | ASCII `"TPS1"` (`0x54 0x50 0x53 0x31`) |
| `4` | `1 B` | `format_version` | `0x01` (reserviert `0x02` für PQ-Erweiterungen) |
| `5` | `1 B` | `hash_alg` | `0x01 = SHA-256` (V1.4-Pflicht: nativ in WebCrypto & ARMv8-Conscrypt, 0 Extra-Libs); reserviert `0x02 = BLAKE3` |
| `6..7` | `2 B` | `slot_count` | `u16_be(192)` (`0x00C0`) |
| `8..11` | `4 B` | `slot_size` | `u32_be(1048576)` (`0x00100000`) |
| `12..27` | `16 B` | `slab_id` | 16 kryptografisch zufällige Bytes (identisch zu `slabs.slab_id` als 32-Hex-String) |
| `28..31` | `4 B` | `flags` | `u32_be(0)` |
| `32..6175` | `6.144 B` | `slot_hashes[0..191]` | 192 × 32-Byte Ciphertext-Hashes (`Encrypt-then-MAC`, schlüssellos!) |
| `6176..8191` | `2.016 B` | `reserved` | `0x00`-Bytes (werden in `slab_root` mitgehasht) |

**Kanonische Hash-Formeln (Verify-before-Decrypt):**
- **Pro `1-MiB`-Slot `i` (`0 .. 191`):**
  `slot_hashes[i] = SHA-256(UTF8("teleport:v1:slot:") || slab_id (16 B) || u16_be(i) || ciphertext_slot_i (1.048.576 B))`
- **Slab-Wurzel (gespeichert in D1 `slabs.slab_root_hex` und im `sources[]`-Manifest):**
  `slab_root = SHA-256(UTF8("teleport:v1:slab:") || header_8192_bytes)`
- **Paritäts-Slab `P` (`4+1-Striped-XOR`, Prio 4):**
  `P` entsteht durch bitweises XOR über alle `201.334.784` Bytes (inkl. `8-KiB`-Kopf!) der 4 Daten-Slabs eines Streifens (`stripe_pos 0..3`). Sein Hash in `slabs.slab_root_hex` lautet `SHA-256(UTF8("teleport:v1:parity:") || UTF8(stripe_id) || P_bytes)`.

**Harte Sicherheits- & Pack-Regeln:**
1. **Kein gemeinsamer `slab_key`!** Jeder Film (`media_source`) wird ausschließlich mit seinem eigenen CSPRNG-`media_master_key` + `source_salt` verschlüsselt; der Slab trägt nur fertigen Ciphertext. Das garantiert echte Isolation für 48h-Einzel-Film-Tickets und Epochen.
2. **CSPRNG-Padding für freie Slots:** Unbelegte Slots am Ende eines Slabs werden mit CSPRNG-Zufallsbytes gefüllt (niemals `0x00`-Klartext!) und regulär in `slot_hashes[]` gehasht → jede Telegram-Datei hat exakt `201.334.784` Bytes.
3. **Epochen-Reinheit & Anti-Split-Regel:** Bei einer `key_version`-Rotation wird ein noch offener Slab sofort mit CSPRNG versiegelt. Hat ein offener Slab weniger als `4` freie Slots (`< 4 MiB`), startet der nächste Film in einem frischen Slab (hält `moov`/`Cues` in einem einzigen Slab).
4. **Telegram-Opazität im `storage_channel`:** Dateiname zwingend `<16-Byte-Random-Hex>.bin`, **keine Caption**, **0 Preview-Uploads**.
5. **Sanitizing-Remux beim Upload:** `ffmpeg -map 0:v:0 -map 0:a -map 0:s? -map_metadata -1 -map_chapters 0 -c copy` + MP4 `+faststart` bzw. MKV `-reserve_index_space 2048k` + harte **4-MiB-Byte-Probe** auf `Cues` (`0x1C53BB6B`) / `moov` vor dem Verschlüsseln.

### 2.2 Zukunftssicheres `sources[]`-JSON-Schema (`schema_version: 2`, Slab-Extents ohne starres URI-Lock)

Der Klartext vor der `AES-256-GCM`-Verschlüsselung von `media_sources.encrypted_sources_b64u` (die Beispielwerte sind kryptografisch valide!):

```json
{
  "schema_version": 2,
  "tmdb_id": 603,
  "season": 0,
  "episode": 0,
  "sources": [
    {
      "source_id": "src_01HV8X9J2K3M4N5P6Q7R8S9T0V",
      "zone": "eu-central",
      "account_slot": 1,
      "delivery_mode": "bot_bridge",
      "resolution": "2160p",
      "hdr": "dv_hdr10",
      "codec": "hevc",
      "languages": ["de", "en"],
      "dc_id": 2,
      "target_replicas": 3,
      "tech_mask_lo": 13,
      "tech_mask_hi": 0,
      "integrated_lufs": -18.4,
      "audio_offset_ms": 0,
      "stream_enc": "aes-256-ctr-v2",
      "media_master_key": "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
      "source_salt": "_ty6mHZUMhABI0VniavN7w",
      "key_check_value": "GyMdgxcsQfYUApEaF9ilHA",
      "orig_mime_type": "video/x-matroska",
      "real_total_size": 471230412,
      "extents": [
        {
          "slab_id": "000102030405060708090a0b0c0d0e0f",
          "slab_root_hex": "f8f14addecf1d3b2d04fc595407c0c95ee7d82c668b83d4ff27443e95459f1fd",
          "slot_start": 0,
          "slot_count": 192
        },
        {
          "slab_id": "a91f4028cc1000229988776655443322",
          "slab_root_hex": "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4",
          "slot_start": 0,
          "slot_count": 192
        },
        {
          "slab_id": "3e119f00112233445566778899aabbcc",
          "slab_root_hex": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae",
          "slot_start": 0,
          "slot_count": 66
        }
      ]
    }
  ]
}
```

**Feld-Invarianten (`schema_version: 2` vs. Legacy `schema_version: 1`):**
- **Entkoppeltes Routing (wichtig für 4+1-XOR-Repair!):** `extents[]` trägt nur die unveränderliche kryptografische Wahrheit (`slab_id`, `slab_root_hex`, `slot_start`, `slot_count`). Das physische Telegram-Routing (`slab_id -> (channel_id, bot_api_message_id)`) liegt ausschließlich in der `slabs`-Tabelle! Wird ein beschädigter Slab später repariert und unter einer neuen Message-ID hochgeladen, genügt ein einziger `UPDATE slabs` — **0 Re-Encryption von `media_sources`**! Und ein kompromittierter Worker kann niemals falsche Slabs unterschieben, weil der Client `slab_root_hex` am ersten Byte prüft.
- `stream_enc`:
  - `"aes-256-ctr-v2"` (Pflicht für alle neuen verschlüsselten Uploads): `media_master_key` (32 B = 43 Base64URL-Zeichen), `source_salt` (16 B = 22 Base64URL-Zeichen), `key_check_value` (16 B = 22 Base64URL-Zeichen), `real_total_size` und `extents[]` auf `1-MiB`-Slot-Raster.
  - `"aes-256-ctr"` (Legacy V1 `schema_version: 1`, `chunks[]` mit `stream_key`/`stream_iv`): read-only unterstützt.
  - `null` (unverschlüsselter Passthrough-Stream für Bestandsimporte): `chunks[]` mit kumulierten Offsets.
- `tech_mask_lo` / `tech_mask_hi`: Zwei unsigned 32-Bit-Integer (JS-sicher!). Reservierte Bits in `tech_mask_lo`: Bit 0 = `HDR10`, Bit 1 = `DV_P7`, Bit 2 = `DV_P8`, Bit 3 = `HAS_AC3_EAC3`, Bit 4 = `HAS_TRUEHD`, Bit 5 = `HAS_DTS`, Bit 6 = `HAS_PGS_ONLY`, Bit 7 = `HAS_FORCED_DE`.
- **Anti-Truncation & Extent-Bounds:** Für jedes Extent MUSS `0 <= slot_start < 192`, `slot_count >= 1` und `slot_start + slot_count <= 192` gelten (`extents.length >= 1`). Die Summe `sum(extent.slot_count) * 1.048.576` MUSS `>= real_total_size` und `< real_total_size + 1.048.576` sein. Der Reader gibt exakt `real_total_size` Bytes an Media3/MSE aus und verwirft die CTR-Padding-Bytes im letzten Slot.

---

## 3. Harter `AES-256-CTR`- & Verify-before-Decrypt-Vertrag (JS <-> Kotlin)

### 3.1 Schlüsselableitung, Verify-before-Decrypt & Seek-Regeln (`aes-256-ctr-v2`)
1. **Schlüsselableitung & Key-Check-Value (`media_master_key` ist rein CSPRNG-zufällig, niemals aus `Live-App-Key` abgeleitet!):**
   - `enc_key (32 B) = HKDF-SHA256(ikm = media_master_key, salt = source_salt, info = UTF8("teleport:v1:media-ctr:key"),   len = 32)`
   - `nonce8  (8 B)  = HKDF-SHA256(ikm = media_master_key, salt = source_salt, info = UTF8("teleport:v1:media-ctr:nonce"), len = 8)`
   - `stream_iv (16 B) = nonce8 || 0x0000000000000000`
   - `expected_kcv (16 B) = HMAC-SHA256(key = media_master_key, msg = UTF8("teleport:v1:kcv:") || source_salt)[0..15]`
   - Vor dem ersten entschlüsselten Byte MUSS `timingSafeEqual(expected_kcv, source.key_check_value)` bestehen.
2. **Strikte `Verify-before-Decrypt`-Pipeline (Zero ungeprüfte Bytes für Media3/FFmpeg!):**
   - Beim ersten Zugriff auf einen Slab lädt der Client die ersten `8.192` Bytes (`offset = 0, limit = 8192`), prüft `timingSafeEqual(SHA-256("teleport:v1:slab:" || header_8KiB), extent.slab_root_hex)` **sowie** die Header-Felder (`magic == "TPS1"`, `format_version == 0x01`, `hash_alg == 0x01`, `slot_count == 192`, `slot_size == 1048576`, `header.slab_id == extent.slab_id`). Bei Mismatch: sofort abbrechen & `410` / Repair triggern (fängt auch `copyMessages`-Index-Drift sofort ab!).
   - Vor dem Entschlüsseln eines jeden `1-MiB`-Slots `s` (physischer Byte-Offset im Slab = `8192 + s * 1048576`) prüft der Client `timingSafeEqual(slot_hash_berechnet, header.slot_hashes[s])`. Nur verifizierte `1-MiB`-Blöcke dürfen entschlüsselt werden!
   - **TDLib-Range-Raster:** `downloadFile(fileId, priority = 32, offset, limit)` rundet Abrufe auf `4-MiB`-Fenster ab (`8192 + (s & ~3) * 1048576`, bricht feine Intro-/Seek-Fingerprints).
3. **128-Bit-Big-Endian-Addition & 64-Bit-Offsets:**
   - Alle Offsets strikt `Long` (Kotlin) / `BigInt` (JS).
   - `blockIndex = BigInt(logicalOffset) >> 4n` (Kotlin: `logicalOffset ushr 4` — **niemals** JS `>>>`, da 32-Bit-Truncation!); `intraBlockSkip = Number(BigInt(logicalOffset) & 0xFn)` (Kotlin: `(logicalOffset and 0xFL).toInt()`).
   - `counterBlock = (BigInt(stream_iv_be128) + BigInt(blockIndex)) mod 2^128`.
   - WebCrypto nutzt `length: 128` (bei `stream_iv = nonce8 || 8×0x00` identisch zu 64-Bit-Counter bis 2^64 Blöcke = 256 ZiB); Kotlin nutzt `Cipher.getInstance("AES/CTR/NoPadding")` (Conscrypt Hardware-AES — **niemals** `"BC"` erzwingen!).
   - Auf 32-Bit-Fire-TV kein `mmap`: `FileChannel.read()` + wiederverwendeter `256-KB-ByteBuffer` mit `Cipher.update(buf, buf)` in-place.

### 3.2 Verbindliche Golden Test Vectors (JS & Kotlin CI-Pflicht!)

#### Testvektor A — Legacy & 128-Bit-CTR-Wrap (Offset `200 MiB + 7 Bytes`, NIST SP 800-38A F.1.5)
- **Global Byte Offset:** `209715207` (`blockIndex = 13107200`, `intraBlockSkip = 7`)
- **256-Bit Key (Hex):** `603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4`
- **128-Bit Initial IV (Hex):** `6bc1bee22e409f96e93d7e1172cb172a`
- **Effektiver Counter (Hex):** `6bc1bee22e409f96e93d7e117393172a`
- **Keystream-Block (Hex):** `f3eed1bdb5d2a03c064b5a7e3db181f8`
- **Klartext `"TELEPORT1"` (Hex):** `54454c45504f525431` → **Chiffretext (Hex):** `6843071f2e72e3d5c9`

#### Testvektor B — End-to-End `aes-256-ctr-v2` + 5-GiB-Boundary & Blockgrenzen-Überquerung (fängt 32-Bit-Overflows!)
- **`media_master_key` (Hex):** `603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4`
- **`source_salt` (Hex):** `fedcba98765432100123456789abcdef` (b64u: `_ty6mHZUMhABI0VniavN7w`)
- **Abgeleitetes `key_check_value` (16 B, Hex):** `8c0dab0f9fdcba8e69db61e75917c64b` (b64u: `jA2rD5_cuo5p22HnWRfGSw`)
- **Abgeleitetes `enc_key` (32 B, Hex):** `6d7a7ab6483659a99383a79326aababf7a675d87832ce2f0802e4fd8ff122ee0`
- **Abgeleitetes `nonce8` (8 B, Hex):** `4f6a163a84e60881`
- **Global Byte Offset:** `5368709133` (`5 * 1024^3 + 13`; `blockIndex = 335544320 = 0x14000000`, `intraBlockSkip = 13`)
- **Effektiver Counter (Hex):** `4f6a163a84e608810000000014000000`
- **Klartext `"TELEPORT5GB"` (11 B, Hex):** `54454c45504f5254354742` → **Chiffretext (Hex):** `5aa0f22816cbf66e495d58`

#### Testvektor C — `8-KiB`-Slab-Header & `1-MiB`-Slot-Hash (`hash_alg = 0x01` SHA-256)
- **`slab_id` (16 B, Hex):** `000102030405060708090a0b0c0d0e0f`
- **Test-Payload:** Slot `0` = `1.048.576` Bytes `0xAA`; Slots `1..191` = je `1.048.576` Bytes `0x00`
- **`slot_hashes[0]` (Hex):** `fdcff9930d4390c26dabfdcc37088a8396c84f50797e6bd223dbfda3e2d062e9`
- **`slot_hashes[1]` (Hex):** `00070ca2192aa27dcdbd9cb09958ed29ad8a8590f048c11350da4c92ad1affe8`
- **`slab_root` über kompletten `8.192`-Byte-Header (Hex):** `f8f14addecf1d3b2d04fc595407c0c95ee7d82c668b83d4ff27443e95459f1fd`

---

## 4. Harter `AES-256-GCM`-Vertrag (D1-Payloads — v2 Key-Committing & Anti-Rollback)

### 4.1 Strikte Schlüssel-Trennung & Kanonische AAD-Strings
Um Rollback-Angriffe auf Katalog- und Nutzerdaten zu verhindern, bindet Envelope `0x02` zusätzlich `revision_id` in den AAD. **Wichtig:** `watch_progress.key_version` und `watchlist.key_version` bezeichnen die **`user_key_version`** (Standard `1`, rotiert unabhängig vom `Live-App-Key`!) — der Worker darf bei diesen Tabellen niemals gegen `system_meta.min_write_key_version` prüfen!

| Tabelle | Master-Schlüssel | Kanonischer AAD-String (`0x02`, UTF-8) | Padding-Bucket |
| :--- | :--- | :--- | :---: |
| **`media_catalog`** | `Live-App-Key` (`app_key_version`) | `v2\|media_catalog\|<media_id>\|<key_version>\|<revision_id>` | `1024 B` (1 KiB) |
| **`media_sources`** | `Live-App-Key` (`app_key_version`) | `v2\|media_sources\|<media_id>:<season>:<episode>\|<key_version>\|<revision_id>` | `1024 B` (1 KiB) |
| **`watch_progress`** | `User-Private-Key` (`user_key_version`) | `v2\|watch_progress\|<user_hash>:<profile_id>:<media_id>:<season>:<episode>\|<key_version>\|<revision_id>` | `4096 B` (4 KiB) |
| **`watchlist`** | `User-Private-Key` (`user_key_version`) | `v2\|watchlist\|<user_hash>:<profile_id>:<media_id>\|<key_version>\|<revision_id>` | `4096 B` (4 KiB) |

*(Legacy-Envelope `0x01` mit `v1|...|<key_version>` und `256-B`-Padding bleibt beim Lesen unterstützt; alle neuen Schreibvorgänge nutzen strikt `0x02`.)*

### 4.2 Transformations-Pipeline (`0x02`, Key-Committing + Anti-Gzip-Bombe)
1. **Kanonisches JSON -> UTF-8 Bytes.**
2. **Kompression (`deflate-raw`, RFC 1951):** Beim Dekomprimieren erzwingt jeder Client zwingend einen harten Byte-Deckel (`BoundedInputStream`): max. `4 MiB` für Katalog-Seiten, `512 KiB` für `watch_progress`/`watchlist`, `64 KiB` für Airlock/WatchParty, `2 MiB` für `.srt`. Airlock-Daten dürfen niemals mit Admin-Geheimnissen im selben Deflate-Block gemischt werden (Anti-CRIME/BREACH).
3. **Bucket-Padding (`1024 B` bzw. `4096 B`):**
   `[uint32_be(deflateLen)][deflate-raw][0x00-Padding auf Vielfaches von BucketSize]`.
   Beim Entschlüsseln MUSS der Client prüfen: `plaintext.length >= BucketSize`, `plaintext.length % BucketSize === 0`, `4 + deflateLen <= plaintext.length`, und alle Padding-Bytes ab `4 + deflateLen` sind `0x00`.
4. **HKDF-SHA256-Einmal-Subkey + `16-B` Key-Commitment (Anti-Invisible-Salamander):**
   - Zufälliges **16-Byte-Salt** (`salt`).
   - `okm (48 B) = HKDF-SHA256(ikm = MasterKey, salt = salt, info = UTF8(AAD), length = 48)`
   - `subkey = okm[0..31]` (32 B), `kcommit = okm[32..47]` (16 B).
5. **AES-256-GCM-Verschlüsselung:**
   - Zufällige **12-Byte-IV** (`nonce`), explizit **`tagLength = 128 Bit`** (`GCMParameterSpec(128, nonce)`).
   - Vor dem Entschlüsseln MUSS `timingSafeEqual(envelope.kcommit, derived_kcommit)` geprüft werden.
6. **Binär-Envelope `0x02` & Base64URL-Kodierung:**
   `envelope = [0x02][16 B salt][12 B nonce][16 B kcommit][ciphertext + 16 B tag]` → Base64URL ohne `=`.

#### Golden Test Vector D — `AES-256-GCM v2` HKDF + `kcommit`
- `MasterKey (Hex)`: `000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f`
- `salt (Hex)`: `101112131415161718191a1b1c1d1e1f`
- `AAD (UTF-8)`: `v2|watchlist|uh_1:default:m_603|1|42`
- `subkey (32 B, Hex)`: `132ba90752ba4d3185276db00ba78e3b59660fb8dd13e959bef84df292200b9f`
- `kcommit (16 B, Hex)`: `380c8d466db14d001cb28a1c1b997443`

### 4.3 CAS-Pflicht (Katalog & Multi-Device-Merge mit Unknown-Keys-Erhalt)
- **Atomares D1-`DB.batch`-Katalog-CAS (`media_catalog` / `media_sources`, Anti-Partial-Write!):** Da `revision_id` im `0x02`-AAD steckt, berechnet das Admin-Tool `next_rev = expected_catalog_revision_id + 1` **vor** dem Verschlüsseln. **Wichtige Cloudflare-D1-Falle:** Ein `UPDATE system_meta ... WHERE catalog_revision_id = ?` mit `changes === 0` bricht nachfolgende Statements in `env.DB.batch([...])` **nicht** ab! Deshalb MUSS jedes Katalog-Write-Statement im Batch über `INSERT INTO ... SELECT ... WHERE EXISTS (SELECT 1 FROM system_meta WHERE id = 1 AND catalog_revision_id = ?expected) ON CONFLICT(...) DO UPDATE SET ...` abgesichert sein, und `UPDATE system_meta SET catalog_revision_id = ?next, updated_at = ? WHERE id = 1 AND catalog_revision_id = ?expected` steht als **letztes** Statement im Batch (bei `lastResult.meta.changes === 0` wurden garantiert 0 Zeilen verändert → `409 VERSION_CONFLICT`!).
- **Composite Keyset-Pagination beim Sync (Anti-Episoden-Drop!):** Da ein Batch (z. B. 60 Serien-Episoden) dieselbe `catalog_revision_id` teilt, ist einfaches `WHERE revision_id > ? LIMIT 50` **verboten** (überspringt Episoden 51+!). Sync nutzt zwingend den zusammengesetzten Cursor `(revision_id, media_id)` für `media_catalog` bzw. `(revision_id, media_id, season, episode)` für `media_sources` (bereits exakt durch `idx_media_catalog_revision` & `idx_media_sources_revision` gedeckt!).
- **User-State-CAS (`watch_progress` / `watchlist`):** Client schickt `expected_revision_id` (`0` bei Erstanlage → verschlüsselt mit `revision_id = 1` im AAD; bei Update `new_rev = expected_revision_id + 1`). Bei `expected_revision_id == 0` führt der Worker `INSERT ... ON CONFLICT DO NOTHING` aus, sonst `UPDATE ... WHERE ... AND revision_id = ?` — bei `changes === 0` stets `409 VERSION_CONFLICT` inkl. aktuellem Server-Blob.
- Bei `409` führt der Client einen **feldweisen Last-Write-Wins-Merge** über `(updated_at_ms, device_id)` (plus Tombstones für Löschungen) durch und schreibt als `server_revision_id + 1`.
- **Multi-Version-Sicherheit:** Der Merge läuft über eine generische Map/JSON-AST, die **alle unbekannten Felder neuerer App-Versionen unverändert erhält**. Anti-Rollback prüft nur gegen `last_acked_server_rev` (niemals gegen lokale Offline-Edits).

---

## 5. Ed25519-Signaturen, 2-Stufen-PQ-PSK (`user_psk` -> `device_psk`) & Pairing

### 5.1 Kanonische Ed25519-Signaturen & RFC-8032-Härtung
- **Strikte Schlüsseltrennung:** `Ed25519`-Signaturschlüssel und `X25519`-Verschlüsselungsschlüssel sind stets zwei unabhängige Schlüsselpaare (`Ed25519 ≠ X25519`, niemals Konvertierung!).
- **RFC-8032-Konsens (JS & Kotlin):** Strikte Verifikation mit `S < L` (kanonisches `S`), Ablehnung aller 8 Small-Order-Punkte bei Public-Key-Registrierung, Signaturen niemals als DB-Key hashen. CI prüft die *Taming-the-Many-EdDSAs*-Edge-Cases identisch in JS und Kotlin.
- **Bestehende V1-Signatur-Strings (beibehalten; IDs strikt nach Abschnitt 0.1 validiert):**
  1. `enc_key_sig_b64u`: `UTF8("TP_ENC_BIND:" + device_id + ":" + enc_pub_key)`
  2. APK-Auth (`/api/v1/auth/apk/verify`): `UTF8("TELEPORT_V1_APK_AUTH:" + challenge_token)`
  3. Admin-Request (`/api/v1/admin/*`, Header `X-Admin-Sig`): `UTF8([METHOD.toUpperCase(), pathname + search, sha256Hex(rawBodyBytes), timestamp, nonce].join("\n"))` *(LF `0x0A` als Zeilentrenner; ±60.000 ms, atomarer Replay-Schutz in `admin_nonces`)*.
  4. Pairing-Commit (`phone_commit_sig_b64u`, signiert vom freigebenden Handy/Admin, vom Worker gegen `user_devices.device_pubkey_b64u` von `phone_device_id` geprüft; bindet **beide** Geräte-Keys!): `UTF8("TP_PAIR_COMMIT:" + pairing_code + ":" + device_id + ":" + device_pubkey_b64u + ":" + device_enc_pub_key + ":" + user_hash)`
  5. Pairing-Poll (`device_poll_sig_b64u`, signiert vom neuen Gerät, vom Worker gegen `pairing_sessions.device_pubkey_b64u` geprüft, ±60 s): `UTF8("TP_PAIR_POLL:" + pairing_code + ":" + device_id + ":" + timestamp)`
- **Neue V1.4/V1.5-Binär-Signaturen (mit Kontext-Prefix + `u16_be`-Längenpräfixen):**
  - Merkle-Checkpoint: `UTF8("teleport:v1:sig:merkle:") || u64_be(catalog_revision_id) || u32_be(merkle_item_count) || merkle_root(32 B) || revocation_set_hash(32 B) || prev_root(32 B)` *(bei Erst-Init: `prev_root = 32 × 0x00`)*
  - RFC-6962-Merkle-Tree (deterministische Sortierung!): Alle aktiven Blätter (`is_deleted = 0`) strikt nach roher ASCII-/UTF-8-Byte-Order (`COLLATE BINARY`, JS: `<`/`>` ohne `localeCompare`!) sortiert (`leaf_key` = `"cat:" || media_id` für `media_catalog`, `"src:" || media_id || ":" || season || ":" || episode` für `media_sources`; `payload_sha256 = SHA-256(UTF8(encrypted_*_b64u))`):
    - Blatt: `SHA-256(0x00 || u16_be(len(leaf_key)) || UTF8(leaf_key) || u64_be(revision_id) || payload_sha256(32 B))`
    - Innenknoten: `SHA-256(0x01 || left_32 || right_32)` (ungerade Knoten ohne Duplizierung direkt eine Ebene hochreichen)
    - Leerer Baum: `SHA-256(0x02 || UTF8("teleport:v1:empty-tree"))`
  - Kanonischer `revocation_set_hash`: `SHA-256(UTF8("teleport:v1:revset:") || UTF8(sorted_device_ids_asc.join("\n")))` *(bei leerer Liste: `SHA-256(UTF8("teleport:v1:revset:"))`)*. Bei Nutzer-Widerruf (`allowed_users.status = 'revoked'`) werden alle seine `device_id`s atomar in `device_revocations` eingetragen.
  - Weitere Kontexte reserviert: `"teleport:v1:sig:beacon:"`, `"teleport:v1:sig:mesh:"`, `"teleport:v1:sig:succession:"`, `"teleport:v1:sig:update:"`.

### 5.2 2-Stufen-Quantenschutz (`user_psk` -> `device_psk`) & X25519-Key-Wrapping `0x02`
Löst Multi-User-Epoch-Rotation **ohne** dass der Admin jemals die TVs anderer Familienmitglieder scannen muss — bei **0 Byte Extra-D1-Speicher**:

1. **`user_psk` (32 B CSPRNG pro Benutzer):** Wird einmalig beim Einladen eines Nutzers vom Admin erzeugt und out-of-band (QR-Code oder `#fragment`, **niemals** in D1, Telegram oder `?startapp=`!) an das erste Gerät des Nutzers (Handy) übergeben. Der Admin sichert `(user_hash -> user_psk)` im lokalen Admin-Tresor (+ in `admin_recovery_vault.enc`).
2. **Deterministischer, gerätespezifischer `device_psk` (32 B):**
   `device_psk = HKDF-SHA256(ikm = user_psk, salt = UTF8("tp-v2-device-psk"), info = UTF8(user_hash + "|" + device_id), len = 32)`
   - **Vorteil 1 (Admin-Rotation):** Der Admin kennt `user_psk` jedes Nutzers und berechnet `device_psk` für **jedes** Gerät (inkl. fremder Fire TVs) direkt bei jeder `key_version`-Rotation!
   - **Vorteil 2 (Geräte-Isolation):** Ein Fire TV (Leaf-Gerät) erhält beim Pairing **nur sein abgeleitetes `device_psk`** und niemals `user_psk` — wird der Stick geklaut, sind die `device_psk`s aller anderen Geräte desselben Nutzers nicht ableitbar!
3. **Binär-Envelope `0x02` (Base64URL ohne `=`):**
   `[0x02] || ephemeral_x25519_pub (32 B) || hkdf_salt (16 B) || gcm_nonce (12 B) || kcommit (16 B) || aes_256_gcm_cipher_with_tag`
   - **Small-Subgroup-Check (RFC 7748):** `x25519_shared = X25519(eph_priv, recipient_enc_pub)` MUSS ungleich `32 × 0x00` sein!
   - **Dual-Combiner:**
     - `ikm (64 B) = x25519_shared (32 B) || active_psk (32 B)`
       *(Laufende `key_envelopes` [`device_id != "*"`] & `user_devices` [`key_slot = "user"`]: `active_psk = device_psk`; einmaliger TV-Pairing-Transport in `pairing_sessions` [`key_slot = "pair-user"`]: `active_psk = pair_psk` aus dem TV-QR-Code!)*
     - `info = UTF8("tp-v2-wrap|" + user_hash + "|" + device_id + "|" + key_slot + "|" + eph_pub_b64u + "|" + recipient_enc_pub_b64u)`
     - `okm (48 B) = HKDF-SHA256(ikm = ikm, salt = hkdf_salt, info = info, len = 48)`
     - `wrap_key = okm[0..31]`, `kcommit = okm[32..47]`, `GCM-AAD = info`, `tagLength = 128 Bit`.
4. **Exaktes Klartext-Binärformat IM Wrapper (0 JSON, 0 JS↔Kotlin-Drift!):**
   - `wrapped_app_key_b64u` (`key_slot = String(key_version)`): exakt **32 Rohbytes** = `Live-App-Key`.
   - `wrapped_user_key_b64u` (`key_slot = "user"`):
     - **Leaf-Gerät (Fire TV / kein Weiter-Pairing):** `65 Bytes` = `[0x01] || user_private_key (32 B) || device_psk (32 B)`
     - **Primär-Gerät (Handy / Admin / darf TVs koppeln):** `97 Bytes` = `[0x02] || user_private_key (32 B) || device_psk (32 B) || user_psk (32 B)`
   *(Legacy-Envelope `0x01` ohne PSK bleibt für Migration lesbar; alle neuen Writes erzeugen strikt `0x02`.)*

#### Golden Test Vector E — `user_psk -> device_psk` & Dual-Combiner `X25519 + device_psk` (RFC-7748-Keys)
- `user_psk (32 B, Hex)`: `11223344556677889900aabbccddeeff00112233445566778899aabbccddeeff`
- `user_hash = "uh_test_01"`, `device_id = "dev_test_01"`, `key_slot = "1"`
- **Abgeleitetes `device_psk` (32 B, Hex):** `d33167909dfa6185e28a83234823467f2a54148f1fc13df2772a5bee9530208e`
- `eph_priv (Hex)`: `77076d0a7318a57d3c16c17251b26645df4c2f87ebc0992ab177fba51db92c2a`
  → `eph_pub_b64u`: `hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo`
- `dev_priv (Hex)`: `5dab087e624a8a4b79e17f8b83800ee66f3bb1292618b6fd1c2f8b27ff88e0eb`
  → `dev_pub_b64u`: `3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08`
- `x25519_shared (Hex)`: `4a5d9d5ba4ce2de1728e3bf480350f25e07e21c947d19e3376f09b3c1e161742`
- `hkdf_salt (Hex)`: `a0a1a2a3a4a5a6a7a8a9aaabacadaeaf`
- **Erwarteter `wrap_key` (32 B, Hex):** `91158fce18c867c730d7e6306232506dc9a5f0c328b4cbd23f7005bc3a774124`
- **Erwartetes `kcommit` (16 B, Hex):** `87af361c9fd148c51e4cddec0804e53c`

### 5.3 Gehärtetes 2-Schritt-QR/SAS-Pairing & Zustandsautomat (Funktioniert auch für Nicht-Admins!)
1. **Atomare Key-Persistenz vor HTTP:** Der TV erzeugt `(device_id [128-Bit rand], device_ed25519, device_x25519, pair_psk [32 B rand])` und persistiert sie atomar im Keystore **bevor** er `POST /api/v1/pairing/start` sendet (verhindert Zombie-Pairing bei Crash/Retry).
2. **QR-Code am TV (MitM-immun selbst bei kompromittiertem Worker!):**
   - TV zeigt QR-Code: `tp-pair:#c=<pairing_code>&p=<pair_psk_b64u>&d=<device_id>&h=<fp_16B_hex>`, wobei `h = SHA-256(UTF8("tp-v2-qr-fp:") || raw_device_ed25519_pub(32 B) || raw_device_x25519_pub(32 B))[0..15]` (32 Hex-Zeichen — bindet **beide** Geräte-Keys gegen Ed25519-Key-Swap!).
   - `pair_psk` berührt niemals Cloudflare D1 oder Telegram!
   - Handy scannt QR → kennt direkt `device_id`, `pair_psk` und den authentischen 16-Byte-Fingerprint `h` über beide Public Keys.
3. **Lookup, Prüfung & Commit (durch das Handy des Nutzers):**
   - Handy ruft `/api/v1/pairing/lookup` auf, prüft `timingSafeEqual(SHA-256("tp-v2-qr-fp:" || raw_ed25519_pub || raw_x25519_pub)[0..15], h)` und `enc_key_sig_b64u`. (Optional Sichtprüfung über 5-Zeichen-SAS: `HKDF-SHA256(X25519_shared || pair_psk, UTF8(pairing_code), UTF8("tp-v2-sas|" + device_enc_pub_b64u + "|" + phone_enc_pub_b64u), 5)`.)
   - Handy leitet `tv_device_psk = HKDF(user_psk, "tp-v2-device-psk", user_hash || "|" || tv_device_id, 32)` ab.
   - Handy verpackt getrennt für Einmal-Transfer vs. Dauer-Speicher:
     - `pairing_wrapped_user_key_b64u` (für `pairing_sessions.wrapped_user_key_b64u`, `active_psk = pair_psk`, `key_slot = "pair-user"`): `[0x01 || user_private_key (32 B) || tv_device_psk (32 B)]` (`65 B`, TV erhält niemals `user_psk`!).
     - `wrapped_user_key_b64u` (für `user_devices.wrapped_user_key_b64u`, `active_psk = tv_device_psk`, `key_slot = "user"`): derselbe `65-B`-Klartext, dauerhaft mit `tv_device_psk` gewrappt (bleibt nach Löschen von `pair_psk` nutzbar!).
     - `wrapped_app_keys_b64u`: Map `{ "<kv>": <0x02-Wrapper mit active_psk = tv_device_psk, key_slot = "<kv>"> }` (für `key_envelopes`, strikt `device_id != "*"`).
   - Handy signiert `phone_commit_sig_b64u` und ruft `/api/v1/pairing/commit` auf; Worker prüft `phone_commit_sig_b64u` gegen `user_devices.device_pubkey_b64u` (`phone_device_id`) und erzwingt Einmal-SQL-CAS (`pending -> sas_ready -> approved`).
4. **Aktivierung am TV (WLAN-abbruchsicher):** TV pollt `/api/v1/pairing/poll` zwingend signiert mit `device_poll_sig_b64u` (schützt gegen fremdes Abgreifen!). `/poll` gibt **keinen** rohen `session_token` zurück und bleibt während der `120-s`-TTL für den signierenden TV **idempotent** (WLAN-Abbruch verliert keine Keys!); die Pairing-Blobs in `pairing_sessions` werden erst nach dem ersten erfolgreichen `/api/v1/auth/apk/verify` des Geräts (oder bei `expires_at`) geleert (`status = 'expired'`). TV entschlüsselt `pairing_wrapped_user_key_b64u` mit `X25519 || pair_psk` (`key_slot = "pair-user"`), speichert `(user_private_key, tv_device_psk)` atomar im Keystore, löscht `pair_psk` dauerhaft aus RAM/Flash, entschlüsselt `wrapped_app_keys` mit `tv_device_psk` und authentifiziert sich regulär via `/api/v1/auth/apk/verify`.
5. **Verbindliche JSON-Payloads der 4 Pairing-Endpunkte (JS ↔ Kotlin exakt):**
   - `POST /api/v1/pairing/start` *(TV/PWA, mit 60-s-PoW)*:
     - Req: `{ device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, pow_challenge, pow_nonce }`
     - Res: `{ ok: true, pairing_code, expires_at, ttl_seconds: 120 }` (`status = "pending"`)
   - `POST /api/v1/pairing/lookup` *(authentifiziertes Handy)*:
     - Req: `{ pairing_code, phone_device_id, phone_enc_pub_key }`
     - Res: `{ ok: true, pairing_code, status: "sas_ready", device_id, device_name, platform, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, user_hash, current_key_version }`
   - `POST /api/v1/pairing/commit` *(authentifiziertes Handy)*:
     - Req: `{ pairing_code, phone_device_id, phone_commit_sig_b64u, pairing_wrapped_user_key_b64u, wrapped_user_key_b64u, wrapped_app_keys_b64u }`
     - Res: `{ ok: true, status: "approved", device_id, user_hash }`
   - `POST /api/v1/pairing/poll` *(TV/PWA, signiert!)*:
     - Req: `{ pairing_code, device_id, timestamp, device_poll_sig_b64u }`
     - Res (`pending` / `sas_ready`): `{ ok: true, status, phone_enc_pub_key?, expires_at }`
     - Res (`approved`, idempotent bis 1. `/auth/apk/verify`, **ohne** `session_token`!): `{ ok: true, status: "approved", user_hash, device_id, current_key_version, pairing_wrapped_user_key_b64u, wrapped_app_keys_b64u }`
6. **Admin-Ersteinladung eines neuen Nutzers (inkl. TMA-Besonderheit):** Da Telegram `t.me/bot?startapp=` keine eigenen `#fragment`-Parameter zulässt, wird `(invite_token, user_psk, ADMIN_ED25519_PUBLIC_KEY)` beim Erstgerät per **QR-Scan / lokalem Einfügen in der TMA** oder per **standalone PWA-URL mit `#fragment`** übergeben (niemals in `?startapp=`!). Das Erstgerät erzeugt lokal seinen eigenen `User-Private-Key` (self-wrapped als `[0x02 || user_private_key || device_psk || user_psk]` in `user_devices.wrapped_user_key_b64u`), beweist `user_psk`-Besitz und bindet **beide** Public Keys per `user_devices.reg_mac_b64u = HMAC-SHA256(user_psk, UTF8("tp-v2-invite-mac|" + device_id + "|" + device_pubkey_b64u + "|" + device_enc_pub_key + "|" + ADMIN_ED25519_PUBLIC_KEY))`. Das lokale Admin-Tool prüft `user_devices.reg_mac_b64u` und `enc_key_sig_b64u` und schreibt anschließend die `0x02`-`key_envelopes` für dieses Gerät.
7. **2-Phasen-Epoch-Rotation (`staged -> active`):** Admin schreibt zuerst alle `0x02`-`key_envelopes` (`active_psk = device_psk`) in `status = 'staged'` (max. 25–40 Geräte/Batch), versiegelt offene Slabs der alten Epoche und schaltet erst danach atomar `current_key_version` & `min_write_key_version` hoch. In-Flight-Uploader retried bei `409 KEY_VERSION_STALE` nur das Metadaten-Manifest (**0 Byte Slab-Re-Upload**).

---

## 6. Protokoll-, Bridge-, API- & Client-Sicherheits-Anker

### 6.1 Privat-Chat-Brücke (`correlation_tag`), Routing-Guard & `storage_channel`
1. **Ruhe-Speicher (`storage_channel`):** Strikte Opazität — Dateiname `<16-B-rand-hex>.bin`, **0 Captions**, **0 Previews**. Kein Delivery-Bot erhält `can_delete_messages` im Storage-Kanal! Ab `msg_count >= 800000` wird `is_writable = 0` gesetzt (`is_active` bleibt `1` für Lesezugriffe!).
2. **Delivery-Routing-Guard (Anti-Channel-Exfiltration!):** Bei einem Delivery-Request übergibt der Client ausschließlich `slab_id` (niemals rohe `(channel_id, msg_id)`!). Der Worker löst `(channel_id, bot_api_message_id)` zwingend per `JOIN slabs JOIN storage_channels` mit `slabs.role = 'data' AND storage_channels.role = 'storage' AND storage_channels.is_active = 1` auf — kein Client kann den Bot jemals dazu bringen, Nachrichten aus `admin`- oder `airlock`-Kanälen zu kopieren!
3. **Privat-Chat-Brücke (`copyMessage` / `copyMessages`):**
   - Im 1:1-Bot-Chat gilt `bot_message_id ≠ user_message_id` (**kein Bitshift im Privat-Chat!**).
   - Worker nutzt ausschließlich Bots aus `allowed_users.started_bots_mask` (Anti-`403`), prüft `device_revocations` (max. 5 s Cache-TTL + Sofort-Invalidierung), dedupliziert über `active_delivery_chunks (user_hash, device_id, slab_id)` und setzt nur die opake `caption: "tp:<16-hex>"` (`disable_notification: true`).
   - Nach Matching prüft der Client sofort den `8-KiB`-Slab-Header gegen `slab_root_hex` (entlarvt jeden `copyMessages`-Index-Drift am ersten Byte!).
   - **`FILE_REFERENCE_EXPIRED`-Self-Heal (TDLib):** Fängt `FILE_REFERENCE_EXPIRED` ab → erst `getMessage`, bei `404` lokalen Msg-Cache verwerfen & Delivery-Endpoint mit **`force_refresh: true`** aufrufen (Worker erzwingt frisches `copyMessage` + `ON CONFLICT(user_hash, device_id, slab_id) DO UPDATE`, damit `active_delivery_chunks`-Dedup nicht in einer Endlosschleife die gelöschte Nachricht zurückgibt!). Jeder Stick führt seine eigene frische TDLib-Session (niemals `tdlib/` klonen!).
4. **Kanal-Bitshift (`<< 20` / `ushr 20`) ausschließlich für `-100...`-Kanäle:**
   - Bot-API -> TDLib: `tdlib_message_id = Number(BigInt(bot_api_message_id) << 20n)`
   - TDLib -> Bot-API: `bot_api_message_id = Number(BigInt(tdlib_message_id) >> 20n)` (Kotlin: `tdlibMsgId ushr 20`).

### 6.2 `initData`-Auth, Anti-D1-Kill & Admin-Web-Trust
1. **Telegram Mini App (`initData`):** Nur der eine dedizierte Auth-Bot ist zulässig; doppelte Query-Keys hart ablehnen; `auth_date` maximal **300 Sekunden** alt; HMAC per `timingSafeEqual`; einmaliger Tausch gegen kurzlebigen Session-Token + Replay-Schutz in `admin_nonces` unter dem Key `"tma:" + sha256Hex(raw_initData)` (Telegram-`initData` besitzt kein `jti`-Feld!).
2. **Anti-D1-Kill:** IPv6-Rate-Limits auf `/48`-Prefix kürzen; `POST /api/v1/pairing/start` verlangt 60-s-HMAC-Challenge-PoW; Auth-Gate läuft strikt **vor** jedem D1-Read; `hotCache` nutzt Single-Flight + Negative-Caching.
3. **Lokales Admin-Tool (Anti-Web-Trust-Bruch):** Das Admin-Panel wird **niemals** vom Cloudflare-Worker-Origin ausgeliefert. Es läuft lokal als Hash-geprüftes Bundle über `http://127.0.0.1:<port>` (niemals `file://` / `Origin: null`!) mit LUKS-Key-Slots (`Argon2id` 64 MiB PC / 16 MiB TV, WebAuthn PRF) und eigenem `WebWorker` (`terminate()` nach 10 Min. Inaktivität). Alle schreibenden Admin-Calls laufen ohne Cookies über `X-Admin-Sig`.

### 6.3 Android / Fire TV Prozess-, IPC-, Speicher- & Privacy-Anker
1. **`:player`-Prozess-Isolation:** `PlayerActivity` läuft in `android:process=":player"`. Der `media_master_key` wird **niemals** per `Intent`-Extra oder `Bundle` übergeben, sondern ausschließlich per nicht-exportiertem Bound Service (`Binder.getCallingUid() == Process.myUid()`) oder anonymer `ParcelFileDescriptor`-Pipe.
2. **Lokale Verschlüsselung & Memory-Hygiene:**
   - `android:allowBackup="false"` + `dataExtractionRules`; `FLAG_SECURE` auf Pairing-/PIN-/Recovery-Screens.
   - TDLib `database_encryption_key` (32 B, Keystore-gewrappt) zwingend gesetzt; lokale App-DB via **SQLCipher**; `moov`-Cache & `offline_vault/` niemals entschlüsselt auf Disk; kein `EncryptedSharedPreferences` (stattdessen Keystore-KEK + atomarer `.tmp → fsync → renameTo`-Key-Blob).
   - Kotlin hält temporäre Key-Bytes Off-Heap (`ByteBuffer.allocateDirect` + `finally`-Zeroize), keine Keys über `suspend`-Grenzen, `SecretBytes`-Wrapper (kein `data class`/`String`).
   - **Pre-NTP-1970-Schutz:** Bei `System.currentTimeMillis() < BUILD_TIMESTAMP_MS` niemals Auto-Wipe auslösen, sondern auf NTP warten; Keystore-Fehler nach Fire-OS-Update strikt von signierter Revocation trennen.
3. **WebView, IPC, SSRF & Privacy:**
   - `WebViewAssetLoader` (externe Navigation blocken, **eisernes `innerHTML`-Verbot**, keine Keys über `@JavascriptInterface`), `FLAG_IMMUTABLE`, `RECEIVER_NOT_EXPORTED`, `filterTouchesWhenObscured = true`, `setHideOverlayWindows(true)`.
   - OkHttp-`Dns`-Wrapper blockt private/Link-Local/Loopback-IPs (SSRF-Schutz für `NewPipeExtractor`/TMDb/Subs; nur `https://`).
   - **Zero-Live-TMDb beim Schauen:** Poster (`WebP`) & Episoden-Credits (X-Ray) werden beim Import gecached; Abo-Checks laufen nur im nächtlichen Zufallsfenster mit TMDb v4 Bearer Header.
   - **Neutral-`MediaSession`** (erzwungen im Tarn-/Blackout-Modus) & **Allowlist-Diagnose-QR** (nur numerische Codes/Versionen).
   - **PWA/SW:** `navigator.storage.persist()`; SW lässt `/api/*` & `Range`-Requests unberührt durch (`return;`) und erzwingt Cache-Reset bei `min_web_version`-Bump.

### 6.4 Zwei-Stufen-`/health`-Vertrag (`GET /health` & `GET /api/v1/health`)
- **Stufe 1 (Ohne Secret-Header):** **0 D1-Queries**, sofort `200 OK`, Header `Date`, `{ "ok": true, "status": "healthy", "server_time_ms": <epoch_ms> }`.
- **Stufe 2 (Mit `X-Health-Secret` / `X-Teleport-Health-Secret` per `timingSafeEqual`):** Echter D1-Ping (`SELECT 1 AS ok`) → `{ "ok": true, "status": "healthy", "d1": "up", "server_time_ms": <epoch_ms> }`.

### 6.5 Verbindliche HTTP-Fehlercodes & Konflikt-Semantik
- **`409 KEY_VERSION_STALE`**: `key_version < system_meta.min_write_key_version` (nur für `Live-App-Key`-Tabellen!) oder fehlender Keyring-Eintrag.
  `{ "error": "KEY_VERSION_STALE", "current_key_version": 3, "min_write_key_version": 3 }`
- **`409 VERSION_CONFLICT`**: Optimistischer CAS-Konflikt (`expected_revision_id < server_revision_id`) oder `db_epoch_id`-Mismatch.
  `{ "error": "VERSION_CONFLICT", "db_epoch_id": "ep_2026_01", "server_revision_id": 1042 }`
- **`410 CHUNK_SOURCE_MISSING`**: Slab/Message im Storage-Kanal fehlt (triggert Repair / 4+1-XOR).
- **`429 TOO_MANY_REQUESTS`**: Pflicht-Header `Retry-After: <seconds>` + `{ "error": "RATE_LIMITED", "retry_after_ms": 5000 }`.

### 6.6 TMA-kompatible CSP, Security-Header & Edge-WAF
Jede HTML-/TMA-Antwort sowie `/sw.js` des Workers setzt:
```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; img-src 'self' data: blob: https://image.tmdb.org https://i.ytimg.com https://img.youtube.com; connect-src 'self' wss://*.web.telegram.org wss://*.telegram.org; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Access-Control-Expose-Headers: Date, Retry-After, ETag
```
*(`/`, `/app`, `/miniapp`, `/sw.js`: `Cache-Control: no-cache, no-store, must-revalidate`; `/sw.js` zusätzlich `Service-Worker-Allowed: /`; Content-Hash-Assets: `Cache-Control: public, max-age=31536000, immutable`.)*

**Edge-WAF & Supply-Chain-Gates (CI-Pflicht):**
1. **`POST /webhook`:** Cloudflare WAF lässt nur Telegram-Subnets (`149.154.160.0/20`, `91.108.4.0/22`) durch + erste Zeile im Worker prüft `X-Telegram-Bot-Api-Secret-Token` per `timingSafeEqual` (sonst `404` ohne JSON-Parsing).
2. **Rocket Loader & Bot Fight Mode:** Strikte `Off`-Regel bzw. WAF-Skip für `/webhook` und `/api/*`.
3. **CI- & Dependency-Lock:** `gradle/verification-metadata.xml` (`SHA-256` für alle JARs/`.aar`/`.so`), JitPack per `exclusiveContent` auf `com.github.TeamNewPipe` + Commit-SHA, `package.json` ohne `^`/`~` + `npm ci --ignore-scripts`, GitHub Actions auf 40-stellige Commit-SHAs (`permissions: {}`, 0 Secrets in `ci-quality-gate.yml`), `apkanalyzer`-Manifest-Gate (`debuggable=false`, `allowBackup=false`, `usesCleartextTraffic=false`, Permission-/Export-Allowlist) & Offline-Ed25519-Update-Manifest + `GET_SIGNING_CERTIFICATES`-Check im Updater.

---

## 7. V1.5-Erweiterung: Hydra-Ring, Bot-Mesh, Notfall-DB & Zero-Knowledge-Airlock

> **Sicherheits-Invariante:** Deaktivierte Telegram-Features (`sendWidget` / Bot-API-10.4-HTML-Widgets und `t.me/botinvite/`) sind **strikt verboten**. Alle V1.5-Erweiterungen sind 100 % rückwärtskompatibel zu V1.4-Final und bewahren Zero-Knowledge (0 Klartext-Dateinamen, 0 Klartext-Telegram-IDs in D1).

### 7.1 Encrypt-then-Sign Multi-Worker-Hydra-Ring (`TP1.`)
- Gespeichert über `setMyDescription` mit `language_code: ""` (hartes Telegram-Limit **512 Zeichen**, Validator `length <= 500`, kein 256-B-Padding!):
  - Klartext: `{"seq":<int>,"o":["https://primary.workers.dev","https://standby.workers.dev"],"ts":<unix_s>}`
  - Schlüsselableitung: `HKDF-SHA256(ikm = Live-App-Key[key_version], salt = 16B_random, info = UTF8("v1.5|failover|" + key_version), len = 32)` → `AES-256-GCM` (12-B-IV, AAD = `"v1.5|failover|" + key_version`) → `payload_b64u` (`salt || iv || ct || tag`).
  - **Encrypt-then-Sign:** Signiere `"TP1." + key_version + "." + payload_b64u` mit `ADMIN_ED25519_PRIVATE_KEY` → `sig_b64u`.
  - Gesamtformat: `Private Utility Bot • Ref: TP1.<key_version>.<payload_b64u>.<sig_b64u>`.
  - **Mini-App-Origin-Sync (Bot API 10.0+):** Jeder Worker-Wechsel aktualisiert zusätzlich `setChatMenuButton` (`web_app.url = activeOrigin + "/app"`).

### 7.2 D1-Backup-Tresor & Serverlose Notfall-DB auf Telegram (`catalog.tpdb.bin` + `Saved Messages`)
- **`.tpvault`-Backup:** 1-Klick-D1-Restore (<3 ms Worker-CPU/Seite, neue `db_epoch_id`, `watch_progress`/`watchlist` per `ON CONFLICT DO NOTHING` geschützt) + lokales Shamir Secret Sharing (`GF(256)`, `2-aus-3` / `3-aus-5`).
- **Notfall-Katalog (`catalog.tpdb.bin`):** `AES-256-GCM`-verschlüsselter (`Live-App-Key`) und **Ed25519-signierter** Snapshot im reinen Index-/Beacon-Kanal; Clients prüfen zuerst `ADMIN_ED25519_PUBLIC_KEY` + monotone `catalog_revision_id`.
- **Nutzer-Fortschritt offline:** Optionaler E2E-verschlüsselter Spiegel (`User-Private-Key`) in Telegram `Saved Messages` (`me`) via TDLib/MTProto.

### 7.3 Föderiertes Bot-to-Bot-Mesh (`TPMESH1.`) & 20-Bot-Deckel
- **Zonen-Sharding gegen `BOTS_TOO_MUCH` (Telegram 20-Bot-Limit/Gruppe):**
  - Pro `storage_channel` maximal **5 Delivery-Bots** (`MAX_BOTS_PER_STORAGE_CHANNEL = 5`); weitere Bots starten neue Zonen-Zellen (`zone = 'cell-2'`, …).
  - Für `federated_peer`-Gossip primär **1:1 Direct Bot-to-Bot** (`<= 10` Peers pro Hop, `ttl = 1`); bei optionalem `mesh_sync`-Kanal hart `MAX_BOTS_PER_SYNC_CHANNEL = 15`.
- **Signatur-vor-Download:** Deltas `< 3 KB` per `sendMessage`; `3 KB .. 128 KB` per `sendDocument` (`tpmesh_<seq>.bin`) mit `caption = "TPMESH1.<seq>.<ts>.<nonce>.<sha256_hex>.<ed25519_sig>"`. Empfänger prüft **zuerst** die Ed25519-Signatur in `caption` vor `getFile`.
- **Bot-Loop-Breaker:** Nachrichten mit `from.is_bot === true` ohne gültiges `TPMESH1.`-Präfix + frische Nonce + gültige Admin-Signatur werden stumm mit `200 OK` verworfen.

### 7.4 Zero-Knowledge Community-Airlock (X25519-Sealed-Box) & Gepacete Cron-Replikation
- **2-Bot-Airlock (`role = 'airlock'`):** Eingehende `channel_post`-Events in registrierten Airlock-Kanälen werden über `request.clone().json()` abgefangen und **sofort im RAM asymmetrisch versiegelt** (Ephemeral-X25519 + `HKDF-SHA256(info = "v1.5|airlock|seal")` + `AES-256-GCM`, AAD = `UTF8("v1.5|airlock|" + airlock_chat_id + "|" + airlock_msg_id)`) gegen `INGEST_X25519_PUBLIC_KEY` (`32-B Raw Base64URL`).
- **Wire-Format `sealed_meta_b64u`:** `Base64URL(0x02 || eph_x25519_pub (32 B) || iv (12 B) || ciphertext || gcm_tag (16 B))`. Der Worker kennt niemals `INGEST_X25519_PRIVATE_KEY` → D1 enthält **0 Klartext-Dateinamen**.
- **Gepacete Cron-Replikation (`runTeleportV1ScheduledTick` im bestehenden `*/2 * * * *`-Cron & `POST /api/v1/admin/replication/step`):**
  - **0 `sleep`/`setTimeout`-Schleifen!** Verarbeitet exakt **1 `pending_clone`-Eintrag pro Aufruf** (≥3,5 s Takt über `last_replicated_at`), klont die Datei per `copyMessage` (`caption: ""`, eigenständige Kopie ohne Forward-Header!) in bis zu `target_replicas = 3` aktive `storage`-Kanäle, löscht die Airlock-Nachricht per `deleteMessage` und setzt `status = 'ready_for_match'`.
- **D1-Tabellen (V1.5):**
  - `community_ingest_queue (id, airlock_chat_id, airlock_msg_id, msg_kind, sealed_meta_b64u, status, target_replicas, replicated_refs_json, fail_count, last_error, created_at, updated_at)`
  - `delivery_bots (bot_id, bot_username, zone, mode, accessible_channels_json, is_active, health_status, fail_count, last_used_at, created_at, updated_at)`

---

## 8. Key-System-Upgrade (K1–K6): Welcome-Envelope V1, 3-Symbol-SAS, Schlüsselbund `v1..vN`, 2-Tresor-Split, X25519-Treuhänder & VIP-Clubkarte

> **Zero-Knowledge-Invariante (K1–K6):** Cloudflare Worker & D1 sehen niemals `app_key`, `user_key`, `user_psk`, `encKey`, `#inv=`/`#card=`-Fragmente, Klartext-VIP-Codes oder unverschlüsselte Clubkarten. Legacy-`TPKEY1`-Codes bleiben leise im Hintergrund abwärtskompatibel, erscheinen aber nicht mehr als Fachbegriff im Standard-UI.

### 8.1 80-Bit-VIP-Zugangscode (Crockford Base32)
- **Alphabet (32 Zeichen, ohne verwechselbare `I, L, O, U`):** `0123456789ABCDEFGHJKMNPQRSTVWXYZ`
- **Erzeugung (`generateVipInviteCode16`):** 10 kryptografisch zufällige Bytes (80 Bit) werden MSB-first in 16 × 5-Bit-Gruppen kodiert und im Anzeigeformat `XXXX-XXXX-XXXX-XXXX` ausgegeben.
- **Normalisierung (`normalizeVipInviteCode16`):**
  1. Entfernt Whitespace und Bindestriche (`/[\s\u2010-\u2015\u2212-]+/g`).
  2. Konvertiert in Großbuchstaben.
  3. Korrigiert Verwechslungen `O/o -> 0` sowie `I/i/L/l -> 1`.
  4. Lehnt `U` sowie alle Zeichen außerhalb des Crockford-Base32-Alphabets und jede Länge `≠ 16` ab.
  5. Gibt den kanonischen **16-Zeichen-ASCII-String** zurück (exakter UTF-8-Passwort-Input für PBKDF2).

### 8.2 HKDF-Domain-Separation (`deriveWelcomeEnvelopeKeys`)
Eingaben: `code16` (normalisiert auf 16 Zeichen) und `inviteId` (strikt `^[a-zA-Z0-9_-]{1,64}$`).
1. `salt = UTF8("TP_WELCOME_V1:" + inviteId)`
2. `masterInviteKey (32 B) = PBKDF2-HMAC-SHA256(password = UTF8(normalizeVipInviteCode16(code16)), salt = salt, iterations = 310000, len = 32)`
3. **Zwei strikt getrennte HKDF-SHA256-Zweige:**
   - `encKey (32 B) = HKDF-SHA256(ikm = masterInviteKey, salt = salt, info = UTF8("TP_WELCOME_ENC_V1"), len = 32)` — **verlässt niemals die Clients**.
   - `claimToken (32 B) = HKDF-SHA256(ikm = masterInviteKey, salt = salt, info = UTF8("TP_WELCOME_CLAIM_V1"), len = 32)`
   - `claimTokenHash (32 B) = SHA-256(claimToken)` → `claimTokenHashB64u` (43 Base64URL-Zeichen ohne `=`).
4. Der Worker speichert ausschließlich `(invite_id, claim_token_hash_b64u, welcome_envelope_b64u)` und vergleicht `SHA-256(client_claim_token)` per `timingSafeEqual` — ohne jeden kryptografischen Rückschluss auf `encKey`. Alle temporären Key-Buffer (`codeBytes`, `masterInviteKey`, `encKey`, `claimToken`) werden im `finally`-Block via `.fill(0)` genullt.

### 8.3 VIP-Welcome-Envelope V1 (`sealWelcomeEnvelopeV1` / `openWelcomeEnvelopeV1`)
- Nutzt das bestehende `0x02`-AES-256-GCM-Format (Abschnitt 4.2) mit fixem **`1024-B`-Bucket-Padding** (`BUCKET_SIZE_CATALOG`), `deflate-raw`, `16-B` `kcommit` und kanonischem AAD:
  `TP_WELCOME_AAD_V1:<inviteId>:<deviceTier>:<role>` (`deviceTier ∈ {"leaf", "trusted"}`, `role = "vip"`).
- **Kanonisches Klartext-JSON-Schema (`schema: 1`):**
  ```json
  {
    "schema": 1,
    "role": "vip",
    "device_tier": "leaf | trusted",
    "app_keys": { "1": "<43-char-b64u>", "2": "<43-char-b64u>" },
    "active_app_key_version": 2,
    "user_key_b64u": "<43-char-b64u>",
    "user_psk_b64u": "<43-char-b64u, NUR bei device_tier='trusted'!>",
    "admin_ed25519_pubkey": "<43-char-b64u Raw-Ed25519>",
    "admin_escrow_x25519_pubkey": "<43-char-b64u Raw-X25519, optional>",
    "r2_snapshot_public_url": "<https://... Origin, optional>",
    "label_hint": "<optional, max 128 Zeichen>"
  }
  ```
- **Harte Sicherheits-Invarianten:**
  1. **Leaf-`0x01`-TV-Isolation:** Bei `device_tier = "leaf"` darf `user_psk_b64u` **niemals** vorhanden sein (wird beim Versiegeln und Öffnen hart abgelehnt). Bei `device_tier = "trusted"` ist `user_psk_b64u` (32 B, non-zero) zwingend erforderlich.
  2. **Automatisch beglaubigtes TOFU-Pinning:** `admin_ed25519_pubkey` wird strikt gegen RFC-8032-Regeln (Abschnitt 0.6 & 5.1) geprüft und nach erfolgreichem Öffnen als gepinnter Admin-Key übernommen (bestehende TOFU-Pins werden niemals still überschrieben).
  3. **Schlüssel-Trennung:** Falls `admin_escrow_x25519_pubkey` gesetzt ist, muss es ein kanonischer RFC-7748-X25519-Key sein und strikt ungleich `admin_ed25519_pubkey`.

### 8.4 Schlüsselbund (`KeyringMap` für `v1..vN`)
- Hält alle historischen und aktuellen `app_key`-Versionen `{ [version]: Uint8Array(32) }` zusammen mit `activeVersion` (`>= 1`).
- **Kein D1-Massen-Re-Encrypt bei Rotation:** Bestehende `media_catalog`-/`media_sources`-Zeilen werden anhand ihrer gespeicherten `key_version` aus `KeyringMap` entschlüsselt; neue Schreibvorgänge nutzen stets `activeVersion`.
- `rotateKey(newVersion, key)` erzwingt streng monotone Versionserhöhung (`newVersion > activeVersion`) bei Erhalt aller Altversionen `v1..vN-1`; `destroy()` nullt alle gespeicherten Key-Buffer mit `.fill(0)`.

### 8.5 Deterministischer 3-Symbol-SAS (`deriveVisualSas3`)
- Berechnet `digest = SHA-256(inputBytes)` und extrahiert die ersten **15 Bit (MSB-first)** als drei 5-Bit-Indizes (`0..31`, `32³ = 32.768` Kombinationen):
  - `bits16 = (digest[0] << 8) | digest[1]`
  - `idx0 = (bits16 >>> 11) & 0x1f`, `idx1 = (bits16 >>> 6) & 0x1f`, `idx2 = (bits16 >>> 1) & 0x1f`
- **Verbindliche, farbenblind-sichere 32er-Symbolliste (Index `0..31`, JS ↔ Kotlin identisch):**
  `0: ☀️ Sonne`, `1: 🚲 Fahrrad`, `2: 🌲 Baum`, `3: ⚓ Anker`, `4: 🏠 Haus`, `5: 🔑 Schlüssel`, `6: 🎸 Gitarre`, `7: ⛵ Schiff`,
  `8: 🌙 Mond`, `9: ⭐ Stern`, `10: 🔥 Feuer`, `11: ☔ Schirm`, `12: 🍎 Apfel`, `13: ☕ Kaffee`, `14: ⏰ Wecker`, `15: 📖 Buch`,
  `16: 🔔 Glocke`, `17: 📷 Kamera`, `18: 🚂 Zug`, `19: 🚀 Rakete`, `20: 👑 Krone`, `21: 💎 Diamant`, `22: 🎈 Ballon`, `23: 🎁 Geschenk`,
  `24: ⚽ Ball`, `25: 🌻 Blume`, `26: 🐟 Fisch`, `27: 🐱 Katze`, `28: 🐶 Hund`, `29: 🐝 Biene`, `30: 🐸 Frosch`, `31: ⛺ Zelt`.

### 8.6 2-Tresor-Split (`splitRecoverySecret2of2` / `combineRecoverySecret2of2`) & Recovery-Vault V1
- **Informationstheoretischer 2-aus-2-Split:** Ein 32-Byte-Zufallsgeheimnis `secret` wird mittels CSPRNG-`partA` (32 B, non-zero, `partA ≠ secret`) in `partA` (für D1) und `partB = secret XOR partA` (für Telegram `CloudStorage`) aufgeteilt. Weder D1 noch Telegram `CloudStorage` allein lernen ein einziges Bit über `secret`.
- **Optionaler 4-Ziffern-Schutzfaktor (`deriveRecoveryPinAuthTokenV1`):**
  - `pinToken (32 B) = PBKDF2-HMAC-SHA256(UTF8(pin4), UTF8("TP_RECOVERY_PIN_V1:" + userHash + ":" + vaultId), 310000, 32)` → `pinTokenHashB64u = Base64URL(SHA-256(pinToken))`.
  - Dient **ausschließlich** zur serverseitigen, streng rate-limitierten Autorisierung des `partA`-Abrufs (niemals alleiniger Verschlüsselungsschlüssel!).
- **Recovery-Vault V1 (`sealRecoveryVaultV1` / `openRecoveryVaultV1`):**
  - Verschlüsselt `{ schema: 1, app_keys, active_app_key_version, user_key_b64u, user_psk_b64u?, admin_ed25519_pubkey, admin_escrow_x25519_pubkey?, created_at? }` als `0x02`-GCM-Envelope mit **`1024-B`-Bucket-Padding** und AAD `TP_RECOVERY_VAULT_AAD_V1:<userHash>:<vaultVersion>`.

### 8.7 Admin-Treuhänder (RFC-7748 X25519 User-Key-Escrow V1)
- **Strikte Schlüsseltrennung:** Der Admin erzeugt ein eigenständiges RFC-7748-X25519-Treuhänder-Schlüsselpaar (`admin_escrow_x25519_priv` / `admin_escrow_x25519_pubkey`), das strikt vom `admin_ed25519`-Signierschlüssel getrennt ist (`Ed25519 ≠ X25519`).
- **Umfang:** Verpackt **ausschließlich** die rohen 32 Bytes von `user_key_b64u` (kein `user_psk`, keine `app_keys`).
- **Binär-Envelope `0x02` (exakt 125 Bytes → Base64URL ohne `=`):**
  `[0x02] || eph_x25519_pub (32 B) || hkdf_salt (16 B) || gcm_nonce (12 B) || kcommit (16 B) || aes_256_gcm_ct_with_tag (48 B)`
  - `x25519_shared = X25519(eph_priv, admin_escrow_x25519_pub)` (All-Zero-Rejection nach RFC 7748 §6.1).
  - `info = UTF8("TP_ESCROW_V1|" + userHash + "|" + keyVersion + "|" + ephPubB64u + "|" + adminEscrowX25519PubB64u)`
  - `okm (48 B) = HKDF-SHA256(ikm = x25519_shared, salt = hkdf_salt, info = info, len = 48)` → `wrapKey = okm[0..31]`, `kcommit = okm[32..47]`, `GCM-AAD = info`, `tagLength = 128 Bit`.

### 8.8 VIP-Clubkarte (`generateClubCardPayloadV1` / `parseClubCardPayloadV1`)
- **Format:** `TPCARD1:<card_id>.<secret_b64u_43 | XXXX-XXXX-XXXX-XXXX>` (als QR-String oder ausschließlich im URL-Fragment `#card=TPCARD1:...`, niemals als Query-Parameter!).
- **Zwei Modi mit identischer HKDF-Domänentrennung (`salt = UTF8("TP_CLUBCARD_V1:" + card_id)`):**
  - **256-Bit-QR-Geheimnis (`secret256`):** `masterKey = secret32` (direktes HKDF-SHA256, da volle 256-Bit-Entropie).
  - **16-Zeichen-Fallback (`code16`):** `masterKey = PBKDF2-HMAC-SHA256(UTF8(normalizeVipInviteCode16(code16)), salt, 310000, 32)`.
  - `encKey (32 B) = HKDF-SHA256(masterKey, salt, UTF8("TP_CLUBCARD_ENC_V1"), 32)` (client-only).
  - `claimToken (32 B) = HKDF-SHA256(masterKey, salt, UTF8("TP_CLUBCARD_CLAIM_V1"), 32)` → `claimTokenHashB64u = Base64URL(SHA-256(claimToken))`.
  - Welcome-Envelope-AAD: `TP_CLUBCARD_AAD_V1:<card_id>:<deviceTier>:<role>` (`0x02`-GCM, `1024-B`-Bucket).
- **Sofortige Kartensperre:** Da der Server `(card_id, claim_token_hash_b64u)` führt, kann eine verlorene Papierkarte per `card_id` sofort gesperrt werden.

### 8.9 Golden Test Vectors F–J (JS ↔ Kotlin CI-Pflicht für Schritt K5)

- **Vector F — 80-Bit-VIP-Code & Welcome-Envelope HKDF (`310.000` PBKDF2-Iterationen):**
  - `code_bytes (10 B, Hex)`: `0123456789abcdef0123` → `code_formatted`: `04HM-ASW9-NF6Y-Y093` → `code_normalized`: `04HMASW9NF6YY093`
  - `invite_id`: `inv_k1_vector_01`
  - `encKey (Hex)`: `e2b475fdf1d61edf6e65adf77024256b6c4b670285c77ae0e7c50f2866ffa27e`
  - `claimToken (Hex)`: `47606e5ff20ab3053861488d9f87e11f1d7d3c761e4374a2c15674e56c412959`
  - `claimTokenHashB64u`: `5pqiUC8mKPUtddWtfs-d3Hyw5zGYmu87B5zJ_XrqaYw`
  - `trusted AAD`: `TP_WELCOME_AAD_V1:inv_k1_vector_01:trusted:vip`
- **Vector G — 3-Symbol-SAS (`deriveVisualSas3`):**
  - UTF-8 `"TELEPORT_SAS_K1_TEST"` → SHA-256 `4ce56dc5...` → Indizes `[9, 19, 18]` → `"⭐ Stern · 🚀 Rakete · 🚂 Zug"`
  - Hex `000102030405060708090a0b0c0d0e0f` → SHA-256 `be45cb26...` → Indizes `[23, 25, 2]` → `"🎁 Geschenk · 🌻 Blume · 🌲 Baum"`
- **Vector H — 2-Tresor-XOR-Split & optionaler 4-Ziffern-Abruf-Schutz:**
  - `secret (Hex)`: `606162636465666768696a6b6c6d6e6f707172737475767778797a7b7c7d7e7f`
  - `partA (Hex)`: `a0a1a2a3a4a5a6a7a8a9aaabacadaeafb0b1b2b3b4b5b6b7b8b9babbbcbdbebf` (`oKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7y9vr8`)
  - `partB (Hex)`: `c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0c0` (`wMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMDAwMA`)
  - `pin4 = "2468"`, `user_hash = "uh_test_01"`, `vault_id = "vault_01"` → `pinTokenHashB64u`: `RX5Z4wZxjY40FEULYhgM4pbUu8E1l7rNNMCon_nwAyk`
- **Vector I — X25519 Admin-Treuhänder (`sealUserKeyEscrowV1`, RFC-7748-Keys aus Vector E):**
  - `user_hash = "uh_test_01"`, `key_version = 1`, `user_key_b64u = "QEFCQ0RFRkdISUpLTE1OT1BRUlNUVVZXWFlaW1xdXl8"`
  - `admin_escrow_x25519_pubkey = "3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08"`
  - `info`: `TP_ESCROW_V1|uh_test_01|1|hSDwCYkwp1R0i33ctD73Wg2_Og0mOBr066SpjqqbTmo|3p7bfXt9wbTTW2HC7OQ1Nz-DQ8hbeGdNrfx-FG-IK08`
  - `envelope_b64u` (`salt = a0..af`, `nonce = b0..bb`): `AoUg8AmJMKdUdIt93LQ-91oNvzoNJjga9OukqY6qm05qoKGio6SlpqeoqaqrrK2ur7CxsrO0tba3uLm6u7vR-Q5p3KeVphlB1VuBWYF2fXk4aPUQnWh2FY0EaE83AGIDPTpXrkwpUVxAOr1l3syoLKnRzfxSD7pDB3wM7t8`
- **Vector J — VIP-Clubkarte (`secret256` & `code16`):**
  - `card_id = "cc_k1_vector_01"`, `secret_b64u = "gIGCg4SFhoeIiYqLjI2Oj5CRkpOUlZaXmJmam5ydnp8"` → `encKey (Hex)`: `deba6f28ea85b141cb46f2a7265e1ea723cc52983a929d70dc03b893cc69ee5b`, `claimTokenHashB64u`: `D1djr3I02bMejc1G3AHRveRMesn2kh0-LwdP4WWukZk`
  - `card_id = "cc_k1_vector_02"`, `code16 = "04HM-ASW9-NF6Y-Y093"` → `encKey (Hex)`: `f8d5e34fda0ae674bd953ff4a9f4beb4dc20cc2edd806e3556c041ef65839d13`, `claimTokenHashB64u`: `giO5Zd0LShw6aQZxlEVGNtHwKGapMPyR82XnjSIoUrk`

### 8.10 0-Worker-R2-Snapshot-Migration (HKDF-Tarnpfad, Ed25519-Manifest-Signatur & Anti-Rollback)
- **Architektur (0 Worker-CPU, 0 D1-Reads beim Katalog-Basis-Sync):**
  - Der bestehende 0-D1-Katalog-Snapshot (`export-catalog-snapshot.ts`, `0x02`-AES-256-GCM-Chunks mit `4096-B`-Bucket-Padding) wird optional über eine öffentliche Cloudflare-R2-Origin (`env.R2_SNAPSHOT_PUBLIC_URL`, strikt auf öffentliche `https://`-Origin ohne Credentials/Pfad/Query/Loopback validiert) direkt vom Client geladen.
  - Der Worker exponiert ausschließlich die validierte Origin in `/api/tma/vault/config` (`r2_snapshot_public_url: string | null`) sowie dynamisch in der `Content-Security-Policy` (`connect-src`) und greift beim Katalog-Sync **niemals selbst auf R2 zu**.
  - Clients fallen bei fehlendem/unerreichbarem R2 lautlos auf Static Assets (`/assets/tp-snap-manifest.json`) → KV (`/api/v1/catalog/snapshot`) → D1-Delta-Sync zurück.
- **Deterministische HKDF-Tarnpfade (`deriveR2SnapshotPaths(appKeyBytes, snapshotRev)`):**
  - Ohne Kenntnis des 32-B-`app_key` sind weder Manifest- noch Chunk-Pfade im öffentlichen R2-Bucket erratbar (Zero-Knowledge-Verschleierung zusätzlich zur `0x02`-AES-256-GCM-Verschlüsselung):
    - `salt = UTF8("TP_R2_SNAP_V1")`
    - **Manifest-Tarnpfad (stabil pro `app_key`):**
      `mHex32 = hex(HKDF-SHA256(ikm = appKeyBytes, salt = "TP_R2_SNAP_V1", info = "manifest", len = 16))`
      → `m/<mHex32>/tp-snap-manifest.json`
    - **Chunk-Präfix (unveränderlich pro `snapshot_rev`, `Cache-Control: immutable`):**
      `sHex32 = hex(HKDF-SHA256(ikm = appKeyBytes, salt = "TP_R2_SNAP_V1", info = "chunks:" + String(snapshotRev), len = 16))`
      → `s/<sHex32>/` für `tp-snap-0001.bin`, `tp-snap-0002.bin`, …
- **Ed25519-Manifest-Signatur (`signR2SnapshotManifest` / `verifyR2SnapshotManifest`):**
  - Jedes R2-Manifest trägt `admin_sig_b64u` (64-B Raw-Ed25519, strikt RFC 8032 `zip215: false`) über alle kanonischen Manifest-Felder **ohne** `admin_sig_b64u`:
    - Kontext-Präfix: `UTF8("teleport:v1:sig:r2-snap-manifest:")`
    - Deterministische, längenpräfixierte (`u32be(len) || utf8`) Kodierung in exakter Reihenfolge:
      `schema`, `snapshot_rev`, `key_version`, `chunk_prefix`, `db_epoch_id`, `total_items`, `created_at_ms`, `chunks.length`, sowie je Chunk in Listenreihenfolge: `file` (`^tp-snap-\d{4}\.bin$`), `sha256_b64u` (43 Zeichen Base64URL), `bytes`, `count`.
  - Clients verifizieren **zuerst** `admin_sig_b64u` gegen den gepinnten TOFU-`admin_ed25519_pubkey` und prüfen vor dem Entschlüsseln jeden geladenen Chunk gegen `sha256_b64u` & `bytes`.
- **Anti-Rollback-Invariante:**
  - Ein Client akzeptiert ein R2-Manifest **nur**, wenn `manifest.snapshot_rev >= local_cursor_rev` (bzw. bei gleichem `db_epoch_id` streng monoton, kein stiller Rücksprung auf ältere Revisionen), `manifest.chunk_prefix === deriveR2SnapshotPaths(appKey, manifest.snapshot_rev).chunkPrefix` und `manifest.key_version` im lokalen Schlüsselbund (`v1..vN`) vorhanden ist. Ungültige Signaturen, Präfix-Abweichungen oder Rollbacks werden hart verworfen.


