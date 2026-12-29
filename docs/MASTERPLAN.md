# TelePort Masterplan (Einziger gültiger Plan)

> **Stand:** 2026-12-29 · **Repo-Basis:** `TelePort-main` (`df5dcc9` + lokale Fixes)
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
| **Hygiene-Cleanup (Cron + Lokal)** | ✅ | `09-0c-teleport-v1-catalog-admin-scheduled.js` (0-Write-Probe, 7-Tage-Retention für `invite_tokens`, `welcome_envelopes` inkl. `burned`, abgelaufene/widerrufene `club_cards`, sichere `br_%`-Orphan-Bereinigung), `admin-ops.ts prune-expired-local` |

---

## 2. P0 — Produktiv-Betrieb & Checkliste (Setup Studio / Live-Infra)

1. **R2 Live-Binding aktivieren:** In `wrangler.jsonc` fehlen aktuell `r2_buckets` und `R2_SNAPSHOT_PUBLIC_URL` (Code, Tests & Studio-Reader sind fertig; produktiv läuft aktuell KV/D1-Fallback).
2. **D1 & Secrets prüfen:**
   - `migrations/0003_delivery_bots_ownership.sql` auf Live-`teleport-db` angewendet prüfen.
   - Verwendete Worker-Secrets laut `.env.example` / `admin-ops.ts`: `WEBHOOK_SECRET`, `BOT_TOKEN`, `USER_ID_PEPPER`, `D1_ENCRYPTION_KEY`, `TELEPORT_SESSION_SECRET`, `ADMIN_ED25519_PUBLIC_KEY`, `HEALTH_SECRET` *(Hinweis: `ADMIN_BOT_TOKEN` ist veraltet und wird nicht mehr genutzt; `WEBHOOK_SECRET_TOKEN` ist nur noch Fallback).*
   - In Speicher-Kanälen muss `protect_content` **AUS** sein; `delivery_bots`-Pool füllen.
   - `.tpvault.enc` doppelt offline sichern.
   - Cloudflare Workers Builds auf `npm run build` stellen (oder deaktivieren, falls nur CLI-Deploy genutzt wird).
3. **Optional — Template-Portabilität:** `wrangler.jsonc`, `src/App.tsx:73` sowie Fallbacks in `03a`/`06a`/`06b`/`08j-2` enthalten noch `teleport.sonhartmann-1997.workers.dev` (in `tools/` bereits bereinigt).

---

## 3. Aktiver Backlog (Priorisiert)

### P0/P1 — Offene Architektur-Bugs (→ AI Studio Prompt I)
- **`br_`-Konten ohne Telegram: echtes Passwort-Login + Kopplung für Clubkarten:** Aktuell blockt `POST /api/tma/auth/set-account` (`09-tma-api-worker-export.js:147`) `tp1s.`-Sessions (`br_`-Konten ohne `telegram_id`), und Flatpak-Clubkarten erzwingen `--tier leaf` (`mixin_vip_keys.py:1510`), sodass Karteninhaber kein Zweitgerät koppeln können.
- **Clubkarten-Paar-Lifecycle (`_fb`-Fallback):** Wenn `cc_<id>` gelöscht/abgelaufen ist, müssen `cc_<id>` und `cc_<id>_fb` immer gemeinsam bereinigt/widerrufen werden (verhindert unsichtbare aktive `*_fb`-Codes).
- **Online-geschütztes `prune-expired-local` & `user-psks.json`-Hardening:** Offline-Prune darf unmigrierte `user_psk` einer bereits eingelösten Trusted-Einladung nicht vor dem Worker-Sync löschen; `user-psks.json` braucht File-Lock, Verschlüsselung at rest und Pre-POST-Persistierung (bzw. Fail-Closed-Rollback) sowie Schutz gegen stilles Wegwerfen bei `LIMIT 200`.
- **`create-vip-invite --tier trusted` für bestehende Konten:** Wenn ein bestehender Telegram-/Admin-User einen `--tier trusted`-Invite ohne `--target-user-hash` einlöst, weicht der neue `user_psk` vom gespeicherten ab (aktuell nur Warnung; sauber ist Re-Wrap / `--target-user-hash`-Zwang / Server-Bestätigung).
- **Android `409 DEVICE_ID_CONFLICT` auf `br_`-Gerät:** `rotateDeviceIdentityOnly()` (`TeleportAuthClient.kt:2962,3126`) verwirft funktionierende `br_`-Keys, wenn derselbe Browser/Handy-Account einen zweiten Invite/Clubkarte einlöst.
- **D1-Schema `'burned'`-CHECK-Migration:** `09-1-teleport-v14-guards.js` migriert bestehende D1-CHECK-Constraints noch nicht auf `'burned'` (`09-3` schreibt derzeit weiterhin `'revoked'`).

### P1 — Katalog-Datenqualität (`catalog.ndjson`, Ops-Aufgabe)
- Fehldaten nachpflegen/bereinigen: `raw_filename`, `poster_path`, `year`, `S00/E00`-Einträge und Serien mit Episodenlücken.

### P2 — Rest-Audits & Feinschliff
- Einmaliger Smoke-Test eines komplett leeren Flatpak-Profiles (`flatpak run io.teleport.SetupStudio`).
- Stichproben-Audit für iOS-16px-/Focus-/Touch-Feinschliff (`08a-2`/`08b-*`).
- Unit-Test-Aufräumung: `executeWithDeviceRevokedAutoRotation` in `TeleportAuthClient.kt` auch in den 3 produktiven Loops nutzen (oder entfernen, damit Test & Produktion identisch sind).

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
