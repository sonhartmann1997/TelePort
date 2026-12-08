# TELEPORT V1 – System- & Architektur-Vertrag (`CONTRACT.md`)

> **Geltungsbereich:** Strikt **Teleport V1** (mit zukunftssicheren SQLite-`CHECK`-/PK-Constraints für V1.5).
> Explizit ausgeschlossen in V1: Backup-Tresor, Shamir Secret Sharing, Multi-Bot-Failover, Invite-Baum, Multi-Profile/PIN, Wunsch-Board, Gastpass, BYOB (Bring Your Own Bot), P2P/WebRTC.
> Dieses Dokument ist die alleinige verbindliche Referenz („Single Source of Truth“, 100 % Byte-identisch für JS & Kotlin in Schritt `3.1`) für **Cloudflare Worker (D1/Edge)**, **Browser/TMA (WebCrypto/MTProto)** und **Android / Fire TV (Kotlin/javax.crypto/TDLib)**.

---

## 1. D1-Datenbank-Schema & Typen-Vertrag

### 1.1 Harte Speichertypen-, Batch- & Index-Regeln
1. **Keine Binär-Spalten für Kryptografie:** Alle verschlüsselten Payloads, Envelopes, Salts und Nonces werden strikt als `TEXT` im Format **Base64URL (ohne Padding `=`)** gespeichert.
2. **ID- & Integer-Sicherheit:**
   - `revision_id` und `key_version` sind streng monoton steigende 53-Bit-sichere `INTEGER` (`1 .. 9007199254740991`), sodass `Number.isSafeInteger()` in JavaScript jederzeit garantiert ist.
   - Telegram-IDs (`chat_id`, `tg_user_id`), Hashes (`user_hash`, `sha256`) und UUIDs (`device_id`, `source_id`) werden als `TEXT` geführt, um Vorzeichen-/64-Bit-Präzisionsprobleme zwischen SQLite, V8 und JVM auszuschließen.
3. **Null-Verbot in `UNIQUE` / `ON CONFLICT`:** Keine Spalte innerhalb eines `PRIMARY KEY` oder `UNIQUE`-Constraints darf `NULL` sein. Für Filme und globale Kontexte gelten feste Sentinel-Werte:
   - `season = 0`
   - `episode = 0`
   - `profile_id = 'default'`
4. **Epochen- & Schema-Tracking (Kein `PRAGMA user_version`-Write in Cloudflare D1):** Cloudflare D1 lehnt `PRAGMA user_version`-Schreibzugriffe ab. Die Strukturversion wird ausschließlich über `system_meta.schema_version` sowie `schema_migrations` verwaltet; `system_meta.db_epoch_id` erkennt Datenbank-Resets auf Client-Seite sofort.
5. **D1-Batch-Limits (`d1BatchChunked`):** Maximal `MAX_BATCH = 50` Statements pro Batch, maximal `100` `?`-Parameter pro Statement und maximal `80 KB` SQL pro Statement.

### 1.2 Verbindliches SQL-DDL (Cloudflare D1 / SQLite – V1 + V1.5-kompatibel)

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
  schema_version INTEGER NOT NULL DEFAULT 1,
  db_epoch_id TEXT NOT NULL,
  current_key_version INTEGER NOT NULL DEFAULT 1,
  min_write_key_version INTEGER NOT NULL DEFAULT 1,
  min_supported_app_version TEXT NOT NULL DEFAULT '1.0.0',
  client_api_version INTEGER NOT NULL DEFAULT 1,
  ingest_pub_key TEXT NOT NULL DEFAULT '',
  beacon_chat_id TEXT NOT NULL DEFAULT '',
  catalog_revision_id INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 3. Autorisierte Benutzer (Zero-Knowledge: nur HMAC-SHA256 user_hash im RAM berechnet)
CREATE TABLE IF NOT EXISTS allowed_users (
  user_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'trusted', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked', 'shadow_quarantine')),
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
  wrapped_user_key_b64u TEXT NOT NULL,
  delivery_tg_hash TEXT NOT NULL DEFAULT '',
  revoked_at INTEGER DEFAULT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 5. TV-/Geräte-Kopplung (Kurzlebige 2-Schritt-SAS-Pairing-Sessions)
CREATE TABLE IF NOT EXISTS pairing_sessions (
  pairing_code TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT 'android_tv',
  device_name TEXT NOT NULL DEFAULT '',
  device_pubkey_b64u TEXT NOT NULL,
  device_enc_pub_key TEXT NOT NULL DEFAULT '',
  enc_key_sig_b64u TEXT NOT NULL DEFAULT '',
  phone_enc_pub_key TEXT NOT NULL DEFAULT '',
  user_hash TEXT NOT NULL DEFAULT '',
  wrapped_app_keys_b64u TEXT NOT NULL DEFAULT '',
  wrapped_user_key_b64u TEXT NOT NULL DEFAULT '',
  attempts INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sas_ready', 'approved', 'expired')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 6. Schlüssel-Umschläge (Live-App-Key pro User, Gerät & key_version)
CREATE TABLE IF NOT EXISTS key_envelopes (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL DEFAULT '*',
  key_version INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('staged', 'active')),
  wrapped_app_key_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id, key_version),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 7. Telegram-Kanäle ('storage', 'admin', 'airlock')
CREATE TABLE IF NOT EXISTS storage_channels (
  channel_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('storage', 'admin', 'airlock')),
  zone TEXT NOT NULL DEFAULT 'eu-central',
  account_slot INTEGER NOT NULL DEFAULT 1,
  dc_id INTEGER NOT NULL DEFAULT 2,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
  health_status TEXT NOT NULL DEFAULT 'healthy',
  fail_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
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

-- 10. Weiterschauen-Fortschritt (AES-256-GCM mit User-Private-Key)
CREATE TABLE IF NOT EXISTS watch_progress (
  user_hash TEXT NOT NULL,
  profile_id TEXT NOT NULL DEFAULT 'default',
  media_id TEXT NOT NULL,
  season INTEGER NOT NULL DEFAULT 0,
  episode INTEGER NOT NULL DEFAULT 0,
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  encrypted_state_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, profile_id, media_id, season, episode),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 11. Merkliste / Watchlist (AES-256-GCM mit User-Private-Key)
CREATE TABLE IF NOT EXISTS watchlist (
  user_hash TEXT NOT NULL,
  profile_id TEXT NOT NULL DEFAULT 'default',
  media_id TEXT NOT NULL,
  revision_id INTEGER NOT NULL,
  key_version INTEGER NOT NULL,
  is_deleted INTEGER NOT NULL DEFAULT 0 CHECK (is_deleted IN (0, 1)),
  encrypted_item_b64u TEXT NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, profile_id, media_id),
  FOREIGN KEY (user_hash) REFERENCES allowed_users(user_hash) ON DELETE CASCADE
);

-- 12. Replay-Schutz für signierte Admin-Befehle & APK-Device-Auth-Challenges
CREATE TABLE IF NOT EXISTS admin_nonces (
  nonce TEXT PRIMARY KEY,
  admin_user_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 13. Transiente Chunk-Zuordnung während Ingest & Kanal-Indexierung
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

-- 14. Privat-Chat-Bot-Bridge Delivery-Tracking (LRU-evicted)
CREATE TABLE IF NOT EXISTS active_delivery_chunks (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL,
  target_chat_hash TEXT NOT NULL,
  source_id TEXT NOT NULL,
  chunk_index INTEGER NOT NULL,
  correlation_tag TEXT NOT NULL,
  bot_username TEXT NOT NULL DEFAULT '',
  delivered_bot_msg_id INTEGER NOT NULL,
  last_used_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id, source_id, chunk_index),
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

CREATE INDEX IF NOT EXISTS idx_user_devices_covering
  ON user_devices (user_hash, device_id, platform, last_seen_at);

CREATE INDEX IF NOT EXISTS idx_watch_progress_media_user
  ON watch_progress (media_id, user_hash, profile_id, season, episode, revision_id, key_version);

CREATE INDEX IF NOT EXISTS idx_watchlist_media_user
  ON watchlist (media_id, user_hash, profile_id, revision_id, key_version, is_deleted);

CREATE INDEX IF NOT EXISTS idx_active_delivery_lru
  ON active_delivery_chunks (user_hash, device_id, last_used_at ASC);
```

---

## 2. Zukunftssicheres `sources[]`-JSON-Schema (pro `tmdb_id` + `season`/`episode`)

Der Klartext vor der `AES-256-GCM`-Verschlüsselung von `media_sources.encrypted_sources_b64u` folgt strikt dieser Struktur:

```json
{
  "schema_version": 1,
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
      "stream_enc": "aes-256-ctr",
      "stream_key": "AAECAwQFBgcICQoLDA0ODxAREhMUFRYXGBkaGxwdHh8",
      "stream_iv": "cmt_vui_Q5-W6T1-EXO3FA",
      "orig_mime_type": "video/mp4; codecs=\"hev1.2.4.L153.B0, mp4a.40.2\"",
      "total_size": 425984000,
      "chunks": [
        {
          "uri": "tg://-1001987654321/4102",
          "size": 209715200,
          "offset": 0,
          "sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        },
        {
          "uri": "tg://-1001987654321/4103",
          "size": 209715200,
          "offset": 209715200,
          "sha256": "8f434346648f6b96df89dda901c5176b10a6d83961dd3c1ac88b59b2dc327aa4"
        },
        {
          "uri": "tg://-1001987654321/4104",
          "size": 6553600,
          "offset": 419430400,
          "sha256": "2c26b46b68ffc68ff99b453c1d30413413422d706483bfa0f98a5e886266e7ae"
        }
      ]
    }
  ]
}
```

### Feld-Invarianten (`sources[]`) – Variable vs. 200-MB-Chunks
- `delivery_mode`: In V1 fest `"bot_bridge"`.
- `target_replicas`: Integer, Standard `3`, Minimum `1`, Maximum `5`.
- `stream_enc`: Entweder `null` (unverschlüsselter Passthrough-Stream) oder `"aes-256-ctr"`.
- `stream_key`: 32 Bytes als Base64URL ohne Padding (Pflicht wenn `stream_enc === "aes-256-ctr"`, sonst `null`).
- `stream_iv`: 16 Bytes als Base64URL ohne Padding (Pflicht wenn `stream_enc === "aes-256-ctr"`, sonst `null`). Neue Uploads erzeugen `stream_iv = [8 Byte Zufall || 8 Byte 0x00]`.
- `chunks[].uri`: Kanonisches Format `"tg://<chat_id>/<bot_api_message_id>"`.
- **Variable vs. 200-MB-Chunks:**
  - **Verschlüsselte Uploads (`stream_enc === "aes-256-ctr"`):** Alle nicht-finalen Chunks haben **exakt** `209715200` Bytes (`200 MB = 200 * 1024 * 1024` B, 16-Byte-aligned). Nur der letzte Chunk darf `< 209715200` B sein (`chunk.offset = chunk_index * 209715200`).
  - **Unverschlüsselte Passthrough-Quellen (`stream_enc: null`, z. B. `result.json`-Bestandsimporte inkl. CD1/CD2-Mehrteiler):** Dürfen beliebige `chunk.size`-Werte mit kumuliertem `chunk.offset` (`offset_k = sum_{i < k} size_i`) besitzen.

---

## 3. Harter `AES-256-CTR`-Stream-Vertrag (JS <-> Kotlin)

### 3.1 Algorithmus, Passthrough & Seek-Regeln
1. **Passthrough (`stream_enc: null`):** Ist `stream_enc === null`, werden die Chunk-Bytes unverändert (ohne AES-CTR) an MSE/ExoPlayer durchgereicht.
2. **Kein Pre-Stream-Hashing:** `chunk.sha256` dient ausschließlich Offline-Integritätsprüfungen/Scrubbing und darf **niemals** vor dem Live-Streaming eines Chunks geprüft werden (Zero-Latency-Start!).
3. **Chiffre (`stream_enc === "aes-256-ctr"`):** `AES-256-CTR` (`AES/CTR/NoPadding`), 256-Bit-Key (`stream_key`), 128-Bit-Initial-Counter-Block (`stream_iv`). Neue Uploads erzeugen `stream_iv = [8 Byte Zufall || 8 Byte 0x00]`.
4. **Volle 128-Bit-Big-Endian-Addition:** Entschlüsselung & Seek rechnen zwingend volle **128-Bit-Big-Endian-Addition**:
   `counterBlock = (BigInt(stream_iv_be128) + BigInt(blockIndex)) mod 2^128`
   (WebCrypto `AES-CTR` mit `length: 128` bzw. Kotlin `Cipher.getInstance("AES/CTR/NoPadding")` mit 128-Bit-Big-Endian-Inkrement).
5. **Beliebiger Byte-Seek (`offset`):**
   - `blockIndex = floor(offset / 16)`
   - `intraBlockSkip = offset % 16`
   - `alignedOffset = offset - (offset % 16)`
   - Der Stream-Read startet ab `alignedOffset` mit `counterBlock`; die ersten `offset % 16` entschlüsselten Bytes werden verworfen.

### 3.2 Verbindlicher Golden Test Vector (Ungerader Offset `200 MB + 7 Bytes`)
Jede Implementierung (Web Worker & Kotlin PlayerDataSource) **muss** diesen Testvektor beim Build/Startup bestehen:

- **Global Byte Offset:** `209715207` (`200 * 1024 * 1024 + 7`)
- **Abgeleiteter `blockIndex`:** `13107200` (`0x00000000000000000000000000c80000`)
- **Abgeleiteter `intraBlockSkip`:** `7` Bytes
- **256-Bit Key (Hex):**
  `603deb1015ca71be2b73aef0857d77811f352c073b6108d72d9810a30914dff4`
- **128-Bit Initial IV (`stream_iv` bei Offset 0, Hex):**
  `6bc1bee22e409f96e93d7e1172cb172a`
- **Effektiver 128-Bit Counter bei Block `13107200` (`IV + 0x00c80000`, Hex):**
  `6bc1bee22e409f96e93d7e117393172a`
- **AES-256-ECB Keystream-Block bei Block `13107200` (Hex, NIST SP 800-38A F.1.5):**
  `f3eed1bdb5d2a03c064b5a7e3db181f8`
  *(Erste 7 Bytes `f3eed1bdb5d2a0` werden durch `intraBlockSkip = 7` verworfen; relevante Keystream-Bytes ab Offset `209715207`: `3c064b5a7e3db181f8`)*
- **Klartext ab Offset `209715207` (9 Bytes ASCII `"TELEPORT1"`, Hex):**
  `54454c45504f525431`
- **Erwarteter Chiffretext ab Offset `209715207` (9 Bytes, Hex):**
  `6843071f2e72e3d5c9`

---

## 4. Harter `AES-256-GCM`-Vertrag (D1-Payloads)

### 4.1 Strikte Schlüssel-Trennung & Kanonische AAD-Strings
| Tabelle | Master-Schlüssel | Kanonischer AAD-String (UTF-8) | Beispiel |
| :--- | :--- | :--- | :--- |
| **`media_catalog`** | `Live-App-Key` (`key_version`) | `v1\|media_catalog\|<media_id>\|<key_version>` | `v1\|media_catalog\|m_603\|1` |
| **`media_sources`** | `Live-App-Key` (`key_version`) | `v1\|media_sources\|<media_id>:<season>:<episode>\|<key_version>` | `v1\|media_sources\|m_603:0:0\|1` |
| **`watch_progress`** | `User-Private-Key` | `v1\|watch_progress\|<user_hash>:<profile_id>:<media_id>:<season>:<episode>\|<key_version>` | `v1\|watch_progress\|uh_1:default:m_603:0:0\|1` |
| **`watchlist`** | `User-Private-Key` | `v1\|watchlist\|<user_hash>:<profile_id>:<media_id>\|<key_version>` | `v1\|watchlist\|uh_1:default:m_603\|1` |

### 4.2 Transformations-Pipeline (Write -> D1 `TEXT`)
1. **Kanonisches JSON -> UTF-8 Bytes:** Serialisierung des Payloads als UTF-8.
2. **Kompression (`deflate-raw`):** Komprimierung mittels Raw-Deflate (RFC 1951, ohne Zlib-/Gzip-Header).
3. **256-Byte-Block-Padding (Traffic-Analysis-Schutz):**
   Format vor Verschlüsselung: `[uint32_be(deflateLen)][deflate-raw][0x00-Padding auf Vielfaches von 256]`.
   Die Gesamtlänge `L = 4 + deflateLen + padLen` wird mit `0x00`-Bytes auf das nächste Vielfache von **256 Bytes** aufgefüllt (`L % 256 === 0`, mindestens 256 Bytes).
4. **HKDF-SHA256-Subkey pro Datensatz:**
   - Erzeuge kryptografisch zufälliges **16-Byte-Salt** (`salt`).
   - Leite per `HKDF-SHA256(ikm = MasterKey, salt = salt, info = UTF8(AAD), length = 32)` einen einmaligen 256-Bit-AES-GCM-Subkey ab.
5. **AES-256-GCM-Verschlüsselung:**
   - Erzeuge kryptografisch zufällige **12-Byte-IV** (`nonce`).
   - Verschlüssele den gepaddeten Puffer mit `AES-256-GCM` (`tagLength = 128 Bit / 16 Bytes`) und den exakten UTF-8-Bytes des kanonischen **AAD**-Strings als GCM-Additional-Authenticated-Data.
6. **Binär-Envelope & Base64URL-Kodierung:**
   - Konkateniere `envelope = [0x01][16B salt][12B frische Zufalls-IV][ciphertext+16B tag]`.
   - Kodiere `envelope` als **Base64URL ohne Padding (`=`)** und speichere ihn als `TEXT`.

---

## 5. Kanonische Ed25519-Signaturen, X25519-Key-Wrapping & SAS-Pairing

### 5.1 Kanonische Ed25519-Signatur-Strings (JS & Kotlin 100 % identisch)
1. **Geräte-X25519-Key-Bindung (`enc_key_sig_b64u`):**
   Ed25519-Signatur des Geräts (`device_pubkey_b64u`) über:
   `UTF8("TP_ENC_BIND:" + device_id + ":" + enc_pub_key)`
2. **APK/PWA-Device-Challenge-Verify (`/api/v1/auth/apk/verify`):**
   Ed25519-Signatur des Geräts (`device_pubkey_b64u`) über:
   `UTF8("TELEPORT_V1_APK_AUTH:" + challenge_token)`
3. **Admin-Ed25519-Request (`/api/v1/admin/*`):**
   Ed25519-Signatur (`ADMIN_ED25519_PUBLIC_KEY`) über:
   `UTF8([METHOD.toUpperCase(), pathname + search, sha256Hex(rawBodyBytes), timestamp, nonce].join("\n"))`
   *(Geprüft mit `X-Admin-Timestamp` ±60.000 ms und atomarem Replay-Schutz von `X-Admin-Nonce` per `INSERT INTO admin_nonces`)*.

### 5.2 Kanonisches X25519-Key-Wrapping (ECIES-HKDF-AES256GCM)
- **Binär-Envelope (Base64URL ohne `=`):**
  `[0x01] || ephemeral_x25519_pub (32 B) || hkdf_salt (16 B) || gcm_nonce (12 B) || aes_256_gcm_cipher_with_tag`
- **Schlüsselableitung & AAD:**
  - `ikm = X25519(eph_priv, recipient_enc_pub)` (32 Bytes Shared Secret)
  - `info = UTF8("tp-v1-wrap|" + user_hash + "|" + device_id + "|" + key_slot)`
  - `wrap_key = HKDF-SHA256(ikm = ikm, salt = hkdf_salt, info = info, len = 32)`
  - `GCM-AAD = info` (dieselbe `info`-Zeichenkette als UTF-8 Bytes)
  - **`key_slot`-Konvention:**
    - `key_slot = String(key_version)` für `Live-App-Key` (z. B. `"1"`, `"2"`, ...)
    - **`key_slot = "user"`** für `User-Private-Key` (`wrapped_user_key_b64u`).

### 5.3 Kanonische 5-Zeichen-SAS-Formel & 2-Schritt-Pairing-Payloads
- **SAS-Berechnung (Short Authentication String):**
  - `ikm = X25519(my_enc_priv, peer_enc_pub)`
  - `salt = UTF8(pairing_code)` (8-Zeichen-Base32-Pairing-Code in Großbuchstaben)
  - `info = UTF8("tp-v1-sas-v1|" + device_enc_pub_b64u + "|" + phone_enc_pub_b64u)`
  - `hkdfBytes = HKDF-SHA256(ikm, salt, info, 5)`
  - `SAS = hkdfBytes[0..4].map(b => "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"[b & 31]).join("")`
- **2-Schritt-Pairing-Endpunkte:**
  1. **`POST /api/v1/pairing/start`** (TV/PWA, unauthentifiziert):
     - Request: `{ device_id, platform, device_name, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u }`
     - Prüft Ed25519-Bindung `enc_key_sig_b64u` über `"TP_ENC_BIND:" + device_id + ":" + device_enc_pub_key`.
     - Response: `{ ok: true, pairing_code, expires_at, ttl_seconds: 120 }` (`status = "pending"`).
  2. **`POST /api/v1/pairing/lookup`** (Authentifiziertes Handy):
     - Request: `{ pairing_code, phone_enc_pub_key }`
     - Speichert `phone_enc_pub_key` + `user_hash` (`status = "sas_ready"`), lädt **noch keine Schlüssel** hoch.
     - Response: `{ ok: true, pairing_code, status: "sas_ready", device_id, device_name, platform, device_pubkey_b64u, device_enc_pub_key, enc_key_sig_b64u, user_hash, current_key_version }`
  3. **`POST /api/v1/pairing/commit`** (Authentifiziertes Handy nach SAS-Vergleich):
     - Request: `{ pairing_code, wrapped_app_keys_b64u, wrapped_user_key_b64u }` (wobei `wrapped_app_keys_b64u` eine JSON-Map `{ "1": "<b64u>", ... }` oder ein Objekt ist).
     - Prüft Geräte-Limits (max. 4 aktive Geräte, max. 2 Revocations pro 30 Tage), legt `user_devices` + `key_envelopes` an und setzt `status = "approved"`.
     - Response: `{ ok: true, status: "approved", device_id, user_hash }`
  4. **`POST /api/v1/pairing/poll`** (TV/PWA):
     - Request: `{ pairing_code, device_id }`
     - Response während `"pending"`: `{ ok: true, status: "pending", expires_at }`
     - Response während `"sas_ready"`: `{ ok: true, status: "sas_ready", phone_enc_pub_key, expires_at }`
     - Response bei `"approved"` (einmaliger Abruf, danach werden `wrapped_app_keys_b64u` & `wrapped_user_key_b64u` in `pairing_sessions` geleert):
       `{ ok: true, status: "approved", user_hash, device_id, current_key_version, wrapped_app_keys, wrapped_user_key_b64u, session_token }`

---

## 6. Protokoll-, Privat-Chat-Brücken- & Sicherheits-Anker

### 6.1 Privat-Chat-Brücke (`correlation_tag`) vs. Kanal-Bitshift
1. **Privat-Chat-Brücke (`correlation_tag`):**
   - Im privaten 1:1-Chat zwischen Bot und Nutzer hat jede Nachricht für den Bot eine andere `message_id` als für den Nutzer (`bot_message_id ≠ user_message_id`)!
   - **Kein Bitshift im Privat-Chat!**
   - Der Worker sendet `copyMessage` mit `caption: "tp:<16-hex>"` (z. B. `"tp:4f9a8c1d2e3b7051"`) und `disable_notification: true` an den Nutzer und gibt `{ ok: true, correlation_tag: "tp:<16-hex>", bot_username }` zurück.
   - Der Client (GramJS/MTProto im Browser bzw. TDLib auf Android/Fire TV) matched eingehende Medien-Nachrichten anhand des exakten `correlation_tag` in der Medien-Caption (`message.message` in MTProto bzw. `MessageDocument` / `MessageVideo` / `MessageAnimation` / `MessageAudio` caption in TDLib).
2. **Kanal-Bitshift (`ushr 20` / `<< 20`) ausschließlich für Supergroup-/Kanal-Uploads (`-100...`):**
   - Nur in Kanälen/Supergroups (`chat_id` beginnt mit `-100`) teilen Bot-API und TDLib denselben Kanal-Message-ID-Raum:
   - **Hinweg (Bot-API -> TDLib):** `tdlib_message_id = Number(BigInt(bot_api_message_id) << 20n)` (`bot_api_message_id * 1048576`)
   - **Rückweg (TDLib -> Bot-API):** `bot_api_message_id = Number(BigInt(tdlib_message_id) >> 20n)` (Kotlin: `tdlibMsgId ushr 20`).

### 6.2 Zwei-Stufen-`/health`-Vertrag (`GET /health` & `GET /api/v1/health`)
- **Stufe 1 (Ohne Secret-Header):** Führt **0 D1-Queries** aus und antwortet sofort mit `200 OK`, HTTP-Header `Date` und `{ "ok": true, "status": "healthy", "server_time_ms": <epoch_ms> }`.
- **Stufe 2 (Mit gültigem `X-Health-Secret` oder `X-Teleport-Health-Secret`, geprüft per `timingSafeEqual`):** Führt zusätzlich einen echten D1-Ping (`SELECT 1 AS ok`) aus und liefert `{ "ok": true, "status": "healthy", "d1": "up", "server_time_ms": <epoch_ms> }`.

### 6.3 Verbindliche HTTP-Fehlercodes & Konflikt-Semantik
- **`409 KEY_VERSION_STALE`**: Der Client versucht mit einer `key_version < system_meta.min_write_key_version` zu schreiben oder besitzt noch nicht den aktuellen `Live-App-Key`.
  ```json
  { "error": "KEY_VERSION_STALE", "current_key_version": 3, "min_write_key_version": 3 }
  ```
- **`409 VERSION_CONFLICT`**: Optimistischer Locking-Konflikt (`client_base_revision_id < server_revision_id`) oder `db_epoch_id`-Mismatch.
  ```json
  { "error": "VERSION_CONFLICT", "db_epoch_id": "ep_2026_01", "server_revision_id": 1042 }
  ```
- **`429 TOO_MANY_REQUESTS`**: Rate-Limit auf Edge/Worker oder Telegram-Bot-Bridge erreicht. Muss zwingend den Header `Retry-After: <seconds>` und JSON `{ "error": "RATE_LIMITED", "retry_after_ms": 5000 }` liefern.

### 6.4 TMA-kompatible CSP (Content-Security-Policy) & Security-Header
Jede HTML-/TMA-Antwort sowie `/sw.js` des Workers muss folgende Header setzen (damit `telegram-web-app.js`, bestehende Inline-Handler in `08a..08k` und YouTube-Trailer funktionieren, während Clickjacking und Fremd-Injections blockiert werden):
```http
Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline' https://telegram.org; style-src 'self' 'unsafe-inline'; worker-src 'self' blob:; media-src 'self' blob:; img-src 'self' data: blob: https://image.tmdb.org https://i.ytimg.com https://img.youtube.com https:; connect-src 'self' wss://*.web.telegram.org wss://*.telegram.org https://api.themoviedb.org; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com; object-src 'none'; base-uri 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org
Referrer-Policy: no-referrer
X-Content-Type-Options: nosniff
Access-Control-Expose-Headers: Date, Retry-After, ETag
```
Für `/`, `/app`, `/miniapp` und `/sw.js` gilt zusätzlich `Cache-Control: no-cache, no-store, must-revalidate` (sowie `Service-Worker-Allowed: /` auf `/sw.js`).

### 6.5 Edge-WAF- & Cloudflare-Betriebs-Checkliste
1. **Telegram-Webhook-Absicherung (`/webhook`):**
   - Cloudflare WAF-Regel lässt auf `POST /webhook` ausschließlich die offiziellen Telegram-Bot-Subnets (`149.154.160.0/20` und `91.108.4.0/22`) durch.
   - Zwingende Prüfung des Headers `X-Telegram-Bot-Api-Secret-Token` im Worker per zeitkonstantem Vergleich (`crypto.subtle.timingSafeEqual`).
2. **Rocket Loader: STRIKT AUS (`Off`):** Cloudflare Rocket Loader beschädigt ES-Module, Web-Worker-Bootstrapping und Telegram Mini App Initialisierung.
3. **Bot Fight Mode / Super Bot Fight Mode: STRIKT AUS (`Off`)** bzw. WAF-Skip-Regel für `/webhook` und `/api/*`, damit Telegram-Webhook-Requests und Fire-TV-Clients nicht durch JS-Challenges blockiert werden.

