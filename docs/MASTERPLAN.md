# TelePort Masterplan (Einziger gültiger Plan)

> **Stand:** 2026-12-29 · **Repo-Basis:** `TelePort-main` (`e3f4901` + Phase 1.1)
> **Hinweis:** Dies ist der **einzige** gepflegte Plan. Technische Verträge stehen in [CONTRACT.md](./CONTRACT.md), historische V0-Features in [LEGACY_V0_FEATURES_REFERENCE.md](./LEGACY_V0_FEATURES_REFERENCE.md).

---

## 1. Verifizierter Live-Stand (erledigt)

| Bereich | Status | Referenz im Repo |
| :--- | :---: | :--- |
| **Core V1 / V1.4 Krypto & D1-Schema** | ✅ | `migrations/0002_schema_v2_slabs_pq.sql`, `worker-modules/09-0a/0b/0c`, `09-1-teleport-v14-guards.js`, `src/crypto/teleport-crypto-v2.ts`, **Google Tink `1.15.0`** in `TeleportCryptoV2.kt` (kein BouncyCastle!) |
| **Stage 2 (Hydra, Airlock, Mesh, Shamir, KeepAlive)** | ✅ | `src/crypto/teleport-v15-recovery.ts`, `worker-modules/09-0a`, `09-0c`, `AccountKeepAliveWorker.kt`, `tests/stage2-*.test.ts` |
| **Stage 3 (Invites, Offline Vault, LAN P2P, Profile/FSK-PIN, Kino-Player)** | ✅ | `09-2-teleport-v20-community.js`, `HouseholdProfileStore.kt` (PBKDF2), `OfflineVaultManager.kt`, `LanDirectP2pServer.kt`, `PlayerActivity.kt` (Trickplay, Audio/Sub-Delay, Offline-Vault), `tests/stage3-*.test.ts` |
| **K2 VIP-Keys, Clubkarten & K3-Onboarding** | ✅ | `09-3-teleport-k2-vip-keys.js`, `08c-1e-tma-js-k3-vip-onboarding-ui.js`, `scripts/admin-ops.ts`, `tests/flatpak-invite-e2e.test.ts` |
| **Native APK Auto-Updater & Hardened Build** | ✅ | `TeleportAppUpdater.kt`, `TeleportApkInstallResultReceiver.kt`, `.github/workflows/build-android-apk.yml` (`--dependency-verification=strict`) |
| **R2-Snapshot & Streaming-Parser (`JsonReader`)** | ✅ (Code) | `scripts/export-catalog-snapshot.ts`, `TeleportLocalCatalogDb.kt`, `tests/r2-snapshot.test.ts` *(Live-R2-Binding noch offen → P0)* |
| **Delivery-Bots Ownership (`0003`) & Custom-Bot-Isolation** | ✅ | `migrations/0003_delivery_bots_ownership.sql`, `04-d1-database.js`, `03c-telegram-kv-user-bundles.js`, `09-0b`/`09-0c`/`09-1`, `07b/c/d` (`_isCustomBotWebhook`, `X-Telegram-Bot-Api-Secret-Token` Timing-Safe-Check) |
| **Cross-Process Upload-Lock (`flock(2)`)** | ✅ | `scripts/upload-lock.mjs`, `scripts/upload-d1-bulk.ts`, `scripts/scheduled-catalog-upload.mjs`, `mixin_import_r2.py` |
| **Embedded Kino-Shell & CSS Lazy-Split** | ✅ | `scripts/export-android-shell.mjs`, `scripts/build-worker.mjs` (`.search-bar` & `#heroHideBtn` dauerhaft geschützt!) |
| **Fedora Setup Studio Flatpak** | ✅ | `tools/teleport-setup-flatpak/app/studio_modules/*.py` (37/37 CLI-Verträge, `wrangler.jsonc` + `.toml`, `0600`/`0700`, universelle Defaults) |
| **Hygiene-Cleanup (Cron + Lokal)** | ✅ | `09-0c-teleport-v1-catalog-admin-scheduled.js` (0-Write-Probe, 7-Tage-Retention für `invite_tokens`, `welcome_envelopes` inkl. `burned`, abgelaufene/widerrufene `club_cards`, sichere `br_%`-Orphan-Bereinigung), `admin-ops.ts prune-expired-local` (mit Online-Schutz) |
| **Phase 1 / P0-P1 Härtung (`ae6b6bb`, `4f3e33e`, Phase 1.1)** | ✅ | `br_`-Passwort-Login (`0005` Lockout, `POST /api/tma/auth/set-account`), Clubkarten-`trusted`-Schalter (`max_claims == 1`), `paired_card_id`-Paar-Lifecycle + `'burned'`-CHECK (`0004`, `04`, `09-1`, `09-3`), `user-psks.json`-Hardening (`tp_user_psks_enc_v2`, File-Lock, Pre-POST + Rollback, Keyset-Pagination), Android `409 DEVICE_ID_CONFLICT`-Bestätigungsdialog (`TeleportAuthClient.kt`), `trusted`-Invite-Schutz (`--allow-new-unbound-account`, `--force-new-psk`, `br_password_accounts`-Prüfung unter `409 TRUSTED_INVITE_REQUIRES_LIVE_PAIRING`) |
| **Player Gestures/Speed & Fire-TV-Perf (`6f81409`, `e3f4901`)** | ✅ | Touch-Gesten & Playback-Speed (`PlayerActivity.kt`, `PlayerGesturesAndSpeedTest.kt`), Fire-TV-Perf-Refactor ohne `body:has`-Selektoren |

---

## 2. P0 — Produktiv-Betrieb & Checkliste (Setup Studio / Live-Infra)

1. **R2 Live-Binding aktivieren:** In `wrangler.jsonc` fehlen aktuell `r2_buckets` und `R2_SNAPSHOT_PUBLIC_URL` (Code, Tests & Studio-Reader sind fertig; produktiv läuft aktuell KV/D1-Fallback).
2. **D1 & Secrets prüfen:**
   - Vor jeder Live-Migration `wrangler d1 export` ziehen.
   - `migrations/0003_delivery_bots_ownership.sql`, `migrations/0004_club_cards_paired_and_burned_check.sql` und `migrations/0005_br_password_accounts_lockout.sql` auf Live-`teleport-db` angewendet prüfen *(vor `0005` erst `PRAGMA table_info(br_password_accounts);` prüfen, da `ALTER TABLE ... ADD COLUMN` nicht idempotent ist)*.
   - Verwendete Worker-Secrets laut `.env.example` / `admin-ops.ts`: `WEBHOOK_SECRET`, `BOT_TOKEN`, `USER_ID_PEPPER`, `D1_ENCRYPTION_KEY`, `TELEPORT_SESSION_SECRET`, `ADMIN_ED25519_PUBLIC_KEY`, `HEALTH_SECRET` *(Hinweis: `ADMIN_BOT_TOKEN` ist veraltet und wird nicht mehr genutzt; `WEBHOOK_SECRET_TOKEN` ist nur noch Fallback).*
   - In Speicher-Kanälen muss `protect_content` **AUS** sein; `delivery_bots`-Pool füllen; zweiten aktiven Admin je Speicherkanal eintragen (gegen 6-Monate-Inaktivitätslöschung).
   - `.tpvault.enc` doppelt offline sichern (inkl. `user-psks.json`, X25519-Escrow-Key, APK-Keystore `*.jks` + Passwort, 2FA-Recovery-Codes).
   - Cloudflare Workers Builds auf `npm run build` stellen (oder deaktivieren, falls nur CLI-Deploy genutzt wird). Für Android-Shell-Assets zusätzlich `node scripts/build-worker.mjs --bundle-slim && node scripts/export-android-shell.mjs` ausführen.
3. **Optional — Template-Portabilität:** `wrangler.jsonc`, `src/App.tsx:73` sowie Fallbacks in `03a`/`06a`/`06b`/`08j-2` enthalten noch `teleport.sonhartmann-1997.workers.dev` (in `tools/` bereits bereinigt).

---

## 3. Aktiver Backlog (Priorisiert)

### P1 — Kanonischer Quellen-Vertrag & Katalog-Datenqualität (`catalog.ndjson`)
- **Quellen-Vertrag zuerst:** `raw_file_name` (`08h`) → `raw_filename` (`08f-2`) vereinheitlichen; `raw_filename`, `edition`, `audio_codec`, `episode_end` und `tech_mask_lo` in `08h` → `08i` → `import-catalog-bulk.ts` (nur in `0x02`-Payloads!) durchreichen; `resolveSourceDisplayFilename(f)` für alle VIPs/Admins (ohne separaten Einfach-Modus-Toggle).
- **Verifizierter `catalog.ndjson`-Ist-Stand (`26. Dez`):** `34.230` Titel (`31.511` Filme, `2.719` Serien), `0` fehlende `tmdb_id`, `0` verwaiste Quellen, `191.898` Quellen (`0` mit `raw_filename`), `3.478` ohne Poster (`10,2 %` — **`291` echte TMDB-IDs**, **`3.187` synthetische `>= 8.000.000`-IDs!**), `1.198` ohne Jahr, `260` `S00`/`E00`, `469/2.592` Serien mit Episodenlücken.
- **R2-Alt-Chunk-Cleanup:** Snapshot ist nur `12,4 MB` gzip (`51,1 MB` roh); immer mit `current_key_version` publizieren + **`--keep-generations 2`** (~25 MB, kein `max-age=60`-404-Race).

### P2 — Praxis-Quick-Wins, Uploader-Ausbau & Feinschliff
- Multi-Bot-`/start`-1-Klick-Dialog (`started_bots_mask`), post-auth VIP-Rate-Limit-Bucket + `dc_id`-Tiebreaker, `DV_P7`/PGS-Hinweise.
- Setup-Studio-GUI für `pc-uploader.ts` (Stufe A: Single-Movie-CLI; Stufe B: Multi-File-Slab-Packing `slot_start > 0`, HMAC-Dedup, 4+1-XOR, 800k-Sharding); `ebur128` nur gemeinsam mit `integrated_lufs`-Consumer in `BluetoothAudioDelayProcessor.kt`.
- Einmaliger Smoke-Test eines komplett leeren Flatpak-Profiles (`flatpak run io.teleport.SetupStudio`), Wöchentlicher Kanarienvogel-Check, „Fire Drill“ & Wartungs-Runbook.
- Stichproben-Audit für iOS-16px-/Focus-/Touch-Feinschliff (`08a-2`/`08b-*`), `Windows-1252`-Umlaut-Erkennung, Kölner Phonetik (`08d-3`), „Noch da?“-Binge-Pause & 24p-AFR-Startpause.

### P3 — Langfristig (2026/2027+)
- **Echtes Post-Quantum (`ML-KEM` / `ML-DSA`):** Bisher nur `format_version: 0x02` reserviert (`CONTRACT.md`) + PQ-gelabelte PSK-Combiner.
- **Custom Domain & Edge WAF:** Rocket Loader AUS, Bot Fight Mode AUS, `/webhook` auf Telegram-IP-Ranges beschränken.
- **Hardware-Hinweis Fire TV Vega OS:** Neuere Vega-OS-Sticks (2025/2026) blockieren APK-Sideloading; klassische Fire-OS-/Android-TV-Geräte nutzen **6-Ziffern-Live-Pairing** (Invites sind auf TV bewusst gesperrt).

---

## 4. Invite- & Login-Spickzettel (so funktioniert es heute sicher)

- **Freund ohne Telegram (empfohlen):** Flatpak → **„Neue Einladung erstellen“** → `https://<worker>/app#inv=inv_<hex>.XXXX-XXXX-XXXX-XXXX` kopieren. Im Browser direkt öffnen; in der Telegram Mini-App `copyable_code` einfügen; in der Android-Handy-APK den vollständigen `#inv=`-Link einfügen.
- **Zweitgerät am TV (Fire TV / Android TV):** 6-Ziffern-Live-Pairing im Flatpak-Cockpit prüfen (3 Symbole abgleichen).
- **Clubkarte:** Notfallcode immer komplett als `TPCARD1:cc_..._fb.XXXX-XXXX-XXXX-XXXX` nutzen. Ungebundene Karten mit `Telegram-Pflicht` + `>= 2 Geräten` werden absichtlich blockiert (`403 CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM`).

---

## 5. Korrigierte Alt-Angaben (nicht mehr verwenden!)

- ❌ Keine **BouncyCastle `bcprov-jdk18on`**-Abhängigkeit — genutzt wird **Google Tink `1.15.0`**.
- ❌ Keine alten Monolith-Dateipfade (`08c-tma-js-core-catalog.js`, `09-0-teleport-v1-core.js`, `08f-tma-js-detail-modal-streams.js`, `08j-tma-js-admin-diagnostics.js`, `08k-tma-js-spatial-navigation.js`) und kein `TelePort-backup-vor-v1/` mehr referenzieren.
- ❌ Primäre Worker-Konfigurationsdatei ist **`wrangler.jsonc`** (Flatpak liest `.jsonc` und `.toml`).
- ❌ `minSdk = 24` bleibt zwingend (`API 30` gilt nur für `Surface.setFrameRate` / 24p AFR).
- ❌ Topbar-Elemente (`.search-bar`, `#heroHideBtn`) niemals entfernen oder verstecken.
