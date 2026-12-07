# TELEPORT V1 – System- & Architektur-Vertrag (`CONTRACT.md`)

> **Geltungsbereich:** Strikt **Teleport V1**.
> Explizit ausgeschlossen in V1: Backup-Tresor, Shamir Secret Sharing, Multi-Bot-Failover, Invite-Baum, Multi-Profile/PIN, Wunsch-Board, Gastpass, BYOB (Bring Your Own Bot), P2P/WebRTC.
> Dieses Dokument ist die alleinige verbindliche Referenz („Single Source of Truth“) für **Cloudflare Worker (D1/Edge)**, **Browser/TMA (WebCrypto/MTProto)** und **Android / Fire TV (Kotlin/javax.crypto/TDLib)**.

---

## 1. D1-Datenbank-Schema & Typen-Vertrag

### 1.1 Harte Speichertypen- & Index-Regeln
1. **Keine `BLOB`-Spalten für Kryptografie:** Alle verschlüsselten Payloads, Envelopes, Salts und Nonces werden strikt als `TEXT` im Format **Base64URL (ohne Padding `=`)** gespeichert.
2. **ID- & Integer-Sicherheit:**
   - `revision_id` und `key_version` sind streng monoton steigende 53-Bit-sichere `INTEGER` (`1 .. 9007199254740991`), sodass `Number.isSafeInteger()` in JavaScript jederzeit garantiert ist.
   - Telegram-IDs (`chat_id`, `tg_user_id`), Hashes (`user_hash`, `sha256`) und UUIDs (`device_id`, `source_id`) werden als `TEXT` geführt, um Vorzeichen-/64-Bit-Präzisionsprobleme zwischen SQLite, V8 und JVM auszuschließen.
3. **Null-Verbot in `UNIQUE` / `ON CONFLICT`:** Keine Spalte innerhalb eines `PRIMARY KEY` oder `UNIQUE`-Constraints darf `NULL` sein. Für Filme und globale Kontexte gelten feste Sentinel-Werte:
   - `season = 0`
   - `episode = 0`
   - `profile_id = 'default'`
4. **Epochen-Tracking:** `PRAGMA user_version` sowie `schema_migrations` verwalten die Strukturversion; `system_meta.db_epoch_id` erkennt Datenbank-Resets auf Client-Seite sofort.

### 1.2 Verbindliches SQL-DDL (Cloudflare D1 / SQLite)

```sql
PRAGMA foreign_keys = ON;
PRAGMA user_version = 1;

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
  db_epoch_id TEXT NOT NULL,
  current_key_version INTEGER NOT NULL DEFAULT 1,
  min_write_key_version INTEGER NOT NULL DEFAULT 1,
  catalog_revision_id INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL
);

-- 3. Autorisierte Benutzer (Zero-Knowledge: nur HMAC/SHA-256 user_hash)
CREATE TABLE IF NOT EXISTS allowed_users (
  user_hash TEXT PRIMARY KEY,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('admin', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

-- 4. Registrierte Endgeräte (Browser, Fire TV, Android)
CREATE TABLE IF NOT EXISTS user_devices (
  user_hash TEXT NOT NULL,
  device_id TEXT NOT NULL,
  platform TEXT NOT NULL CHECK (platform IN ('web', 'android_tv', 'android_mobile')),
  device_pubkey_b64u TEXT NOT NULL,
  wrapped_user_key_b64u TEXT NOT NULL,
  last_seen_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, device_id)
);

-- 5. TV-/Geräte-Kopplung (Kurzlebige Pairing-Sessions)
CREATE TABLE IF NOT EXISTS pairing_sessions (
  pairing_code TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  device_pubkey_b64u TEXT NOT NULL,
  user_hash TEXT NOT NULL DEFAULT '',
  wrapped_key_payload_b64u TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'expired')),
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 6. Schlüssel-Umschläge (Live-App-Key pro User & key_version)
CREATE TABLE IF NOT EXISTS key_envelopes (
  user_hash TEXT NOT NULL,
  key_version INTEGER NOT NULL,
  wrapped_app_key_b64u TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_hash, key_version)
);

-- 7. Telegram-Kanäle (Strikt getrennt: 'storage' vs. 'admin')
CREATE TABLE IF NOT EXISTS storage_channels (
  channel_id TEXT PRIMARY KEY,
  role TEXT NOT NULL CHECK (role IN ('storage', 'admin')),
  zone TEXT NOT NULL DEFAULT 'eu-central',
  account_slot INTEGER NOT NULL DEFAULT 1,
  dc_id INTEGER NOT NULL DEFAULT 2,
  is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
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
  PRIMARY KEY (user_hash, profile_id, media_id, season, episode)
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
  PRIMARY KEY (user_hash, profile_id, media_id)
);

-- 12. Replay-Schutz für signierte Admin-Befehle
CREATE TABLE IF NOT EXISTS admin_nonces (
  nonce TEXT PRIMARY KEY,
  admin_user_hash TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

-- 13. Transiente Chunk-Zuordnung während Ingest & Bot-Bridge-Transfer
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

### Feld-Invarianten (`sources[]`)
- `delivery_mode`: In V1 fest `"bot_bridge"`.
- `target_replicas`: Integer, Standard `3`, Minimum `1`, Maximum `5`.
- `stream_enc`: Entweder `null` (unverschlüsselter Stream) oder `"aes-256-ctr"`.
- `stream_key`: 32 Bytes als Base64URL ohne Padding (Pflicht wenn `stream_enc === "aes-256-ctr"`, sonst `null`).
- `stream_iv`: 16 Bytes als Base64URL ohne Padding (Pflicht wenn `stream_enc === "aes-256-ctr"`, sonst `null`).
- `chunks[].uri`: Kanonisches Format `"tg://<chat_id>/<bot_api_message_id>"`.
- `chunks[].size`: Jeder nicht-finale Chunk ist **exakt** `209715200` Bytes (`200 * 1024 * 1024` Bytes, restlos durch 16 teilbar). Nur der letzte Chunk darf `< 209715200` Bytes sein.
- `chunks[].offset`: Globaler Byte-Offset im Gesamtstream (`chunk_index * 209715200`).

---

## 3. Harter `AES-256-CTR`-Stream-Vertrag (JS <-> Kotlin)

### 3.1 Algorithmus & Seek-Regeln
1. **Chiffre:** `AES-256-CTR` (`AES/CTR/NoPadding`), 256-Bit-Key (`stream_key`), 128-Bit-Initial-Counter-Block (`stream_iv`).
2. **128-Bit-Big-Endian-Arithmetik:** Der 16-Byte-`stream_iv` wird als vorzeichenlose 128-Bit-Big-Endian-Ganzzahl interpretiert. Die Addition des Block-Index erfolgt modulo $2^{128}$ über alle 128 Bit (Standard-WebCrypto `length: 128` und Java/Kotlin `AES/CTR/NoPadding`).
3. **Chunk-Ausrichtung:** Da jeder nicht-finale Chunk exakt `200 * 1024 * 1024 = 209715200` Bytes groß ist, beginnt Chunk $k$ immer exakt an einer 16-Byte-AES-Blockgrenze (`blockIndex = k * 13107200`).
4. **Beliebiger Byte-Seek (`globalByteOffset`):**
   - `blockIndex = floor(globalByteOffset / 16)`
   - `intraBlockSkip = globalByteOffset % 16`
   - `counterBlock = (BigInt(stream_iv_be128) + BigInt(blockIndex)) mod 2^128`
   - Der Entschlüsseler wird mit `counterBlock` am rückwärts auf 16-Byte ausgerichteten Offset `alignedOffset = globalByteOffset - intraBlockSkip` initialisiert; die ersten `intraBlockSkip` entschlüsselten Bytes werden verworfen.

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

### 4.1 Strikte Schlüssel-Trennung
| Domäne | Tabellen | Master-Schlüssel | AAD-Schablone (UTF-8) |
| :--- | :--- | :--- | :--- |
| **Katalog** | `media_catalog`, `media_sources` | `Live-App-Key` (versioniert über `key_version`) | `v1\|media\|<tmdb_id>\|<key_version>` |
| **User-Privat** | `watch_progress`, `watchlist` | `User-Private-Key` (gerätespezifisch gewrappt, niemals dem Server/anderen Usern bekannt) | `v1\|user\|<user_hash>\|<profile_id>` |

### 4.2 Transformations-Pipeline (Write -> D1 `TEXT`)
1. **Kanonsiches JSON -> UTF-8 Bytes:** Serialisierung des Payloads als UTF-8.
2. **Kompression (`deflate-raw`):** Komprimierung mittels Raw-Deflate (RFC 1951, ohne Zlib-/Gzip-Header).
3. **256-Byte-Block-Padding (Traffic-Analysis-Schutz):**
   Format vor Verschlüsselung: `[uint32_be(compressed_byte_length)] || compressed_bytes || zero_padding`
   Die Gesamtlänge `L = 4 + compressed_byte_length + pad_len` wird mit `0x00`-Bytes auf das nächste Vielfache von **256 Bytes** aufgefüllt (`L % 256 === 0`, mindestens 256 Bytes).
4. **HKDF-SHA256-Subkey pro Datensatz:**
   - Erzeuge kryptografisch zufälliges **16-Byte-Salt** (`salt`).
   - Leite per `HKDF-SHA256(ikm = MasterKey, salt = salt, info = UTF8(AAD), length = 32)` einen einmaligen 256-Bit-AES-GCM-Subkey ab.
5. **AES-256-GCM-Verschlüsselung:**
   - Erzeuge kryptografisch zufällige **12-Byte-Nonce** (`nonce`).
   - Verschlüssele den gepaddeten Puffer mit `AES-256-GCM` (`tagLength = 128 Bit / 16 Bytes`) und den exakten UTF-8-Bytes der **AAD** (`v1|media|<tmdb_id>|<key_version>` bzw. `v1|user|<user_hash>|<profile_id>`).
6. **Binär-Envelope & Base64URL-Kodierung:**
   - Konkateniere `envelope = [version_byte (0x01)] || salt (16 B) || nonce (12 B) || ciphertext_with_16B_auth_tag`.
   - Kodiere `envelope` als **Base64URL ohne Padding (`=`)** und speichere ihn als `TEXT` zusammen mit der Klartext-Spalte `key_version`.

---

## 5. Protokoll- & Sicherheits-Anker

### 5.1 Telegram Message-ID-Umrechnung (Bot-API <-> TDLib / MTProto)
TDLib verschiebt Bot-API-/MTProto-Nachrichten-IDs intern um 20 Bit nach links:
- **Hinweg (Bot-API -> TDLib):** `tdlib_message_id = bot_api_message_id * 1048576` *(entspricht `bot_api_message_id << 20`; in JS wegen 32-Bit-Bitshift-Limit für IDs $> 2047$ zwingend als `Number(BigInt(bot_api_message_id) << 20n)` oder `* 1048576` berechnen!)*
- **Rückweg (TDLib -> Bot-API):** `bot_api_message_id = Number(BigInt(tdlib_message_id) >> 20n)`

### 5.2 Verbindliche HTTP-Fehlercodes & Konflikt-Semantik
- **`409 KEY_VERSION_STALE`**: Der Client versucht mit einer `key_version < system_meta.min_write_key_version` zu schreiben oder besitzt noch nicht den aktuellen `Live-App-Key`.
  ```json
  { "error": "KEY_VERSION_STALE", "current_key_version": 3, "min_write_key_version": 3 }
  ```
- **`409 VERSION_CONFLICT`**: Optimistischer Locking-Konflikt (`client_base_revision_id < server_revision_id`) oder `db_epoch_id`-Mismatch.
  ```json
  { "error": "VERSION_CONFLICT", "db_epoch_id": "ep_2026_01", "server_revision_id": 1042 }
  ```
- **`429 TOO_MANY_REQUESTS`**: Rate-Limit auf Edge/Worker oder Telegram-Bot-Bridge erreicht. Muss zwingend den Header `Retry-After: <seconds>` und JSON `{ "error": "RATE_LIMITED", "retry_after_ms": 5000 }` liefern.

### 5.3 Minimal-CSP (Content-Security-Policy)
Jede HTML-/TMA-Antwort des Workers muss mindestens folgenden `Content-Security-Policy`-Header setzen:
```http
Content-Security-Policy: default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; worker-src 'self'; media-src 'self' blob:; connect-src 'self' wss://*.web.telegram.org https://api.themoviedb.org; img-src 'self' https://image.tmdb.org data: blob:; object-src 'none'; base-uri 'self'; frame-ancestors https://web.telegram.org https://*.telegram.org;
```

### 5.4 Edge-WAF- & Cloudflare-Betriebs-Checkliste
1. **Telegram-Webhook-Absicherung (`/webhook`):**
   - Cloudflare WAF-Regel lässt auf `POST /webhook` ausschließlich die offiziellen Telegram-Bot-Subnets (`149.154.160.0/20` und `91.108.4.0/22`) durch.
   - Zwingende Prüfung des Headers `X-Telegram-Bot-Api-Secret-Token` im Worker per zeitkonstantem Vergleich (`crypto.subtle.timingSafeEqual`).
2. **Rocket Loader: STRIKT AUS (`Off`):** Cloudflare Rocket Loader beschädigt ES-Module, Web-Worker-Bootstrapping und Telegram Mini App Initialisierung.
3. **Bot Fight Mode / Super Bot Fight Mode: STRIKT AUS (`Off`)** bzw. WAF-Skip-Regel für `/webhook` und `/api/*`, damit Telegram-Webhook-Requests und Fire-TV-Clients nicht durch JS-Challenges blockiert werden.
4. **Geschützter Health-Check (`/health`):** Darf keinen öffentlichen Systemstatus leaken; Zugriff erfordert Header `X-Teleport-Health-Secret` (geprüft via `timingSafeEqual`).
