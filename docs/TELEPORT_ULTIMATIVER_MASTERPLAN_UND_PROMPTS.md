# TelePort — Ultimativer All-in-One Masterplan, Zukunfts-Kompass & 20 AI-Studio-Prompts

> **Stand:** 18.12.2026 (Live-verifiziert auf `https://teleport.sonhartmann-1997.workers.dev`)
> **Ziel dieses Dokuments:** Alles an **einem einzigen Ort** — der komplette Projekt-Status (Stufen 1, 1.1, 2, 3), der Zukunfts-Kompass (2026/2027+), der reale Live-Audit deiner `catalog.ndjson`, die Betriebs-Checkliste und alle **20 direkt kopierbaren AI-Studio-Prompts (Stufe 4)** für morgen.

---

# TEIL 1: Aktueller Live-Status & Realitäts-Audit (Stand 18.12.2026)

## 1.1 Was bereits erledigt, verifiziert & live ist
| Bereich | Status | Details |
| :--- | :---: | :--- |
| **Stufe 1 (V1.0 – V1.4 Hardened Core)** | ✅ Live | Zero-Knowledge `0x02`-GCM-Envelopes, Ed25519 Admin-Signatur, X25519 Device-Wrapping, TOFU-Pinning, PoW-Pairing, Anti-Churn-Guard, `docs/CONTRACT.md` |
| **Stufe 1.1 (Wohnzimmer-Luxus & Hygiene)** | ✅ Live | Worker-Split (`09-2-teleport-v20-community.js`), Night Mode, 24p AFR, Binge-Preload, ECDSA Root CAs, Poster-Diät, Android `HIDE_OVERLAY_WINDOWS` Crash-Fix & SQLCipher-Fix |
| **Stufe 2 (V1.5 Unsterblichkeit & Pool)** | ✅ Implementiert | Hydra-Failover-Grundlagen, Bot-Failover (`429`/`protect_content`/`BOT_MISSING_CHANNEL_ADMIN`), Offline-Koffer-Export/Import, Admin-Ops CLI (`scripts/admin-ops.ts`) |
| **Stufe 3 (V2.0 Komfort & Profile)** | ✅ Implementiert | 1-Klick-`TPKEY1`-Einladungen, Haushalts-Profile, FSK-PIN, Gastpass, Wunsch-Board, 2-Schritt-Geräte-Reset (`🗑️ Gerät zurücksetzen`) |
| **Fedora Setup Studio Flatpak** | ✅ Installiert | `io.teleport.SetupStudio` (Einfach-/Experten-Modus, Keygen, APK-Keystore, verschlüsseltes Key-Backup, D1-Upload mit Fortschritt, Live-Smoke-Test, Admin-Nutzerverwaltung) |
| **Live-Betrieb & CI/CD** | ✅ Grün | Worker live (`ec08fdcd`), alle 5 GitHub-Actions-Workflows grün (`Android Unit Tests`, `Universal APK Build & 16-KB Alignment`, `Worker & Web Quality Gate`, `Gitleaks`, `V1 Security & Contract Guard`), Android Telegram Mini-App verifiziert (`dev_98fda26e…`), Katalog entschlüsselt, Bot-Delivery ohne API-ID/Hash funktioniert |
| **Defekte-Session- & Rebind-Guards** | ✅ Live | Server blockiert defekte Sessions ohne `reg_mac_b64u` bei `catalog_revision_id > 0` (`a4d5d27`); `admin-ops.ts` bindet frische `pending_invites` automatisch um (`cebfe47`) |

## 1.2 Offene Betriebs-Checkliste (Cloudflare, Telegram & Setup Studio)
- [ ] **Speicherkanäle & Bot-Pool in D1 eintragen:** `storage_channels` und `delivery_bots` sind in `teleport-db` aktuell noch leer (`[]`). Im Setup Studio (Experten-Modus → Schritt 5 → **„Aus Datei erkennen“** auf `catalog.ndjson`) einmalig importieren, damit Multi-Bot-Failover & Airlock voll greifen.
- [ ] **Cloudflare `Workers Builds` (GitHub-Häkchen):** Optional im Cloudflare Dashboard unter **Workers & Pages → `teleport` → Settings → Build** den Build Command auf `npm run build` setzen (oder Git-Auto-Builds dort deaktivieren, wenn weiter über CLI / Setup Studio deployed wird).
- [ ] **Eigene Domain (falls später vorgeschaltet):** Rocket Loader **AUS**, Bot Fight Mode **AUS** (blockiert sonst APK/OkHttp & Webhooks), Edge-WAF-Regel für `/webhook` (nur Telegram-IPs `149.154.160.0/20`, `91.108.4.0/22`).
- [ ] **Key-Backup-Hygiene:** Das verschlüsselte `.tpvault.enc`-Backup (Stand 17.12.2026) an 2 getrennten Orten (z. B. USB-Stick + zweiter Rechner) aufbewahren — niemals ins Repo!
- [ ] **Speicher-Kanal-Regel:** Im privaten Telegram-Speicherkanal **niemals** `protect_content` („Weiterleiten verbieten“) aktivieren; Delivery-Bot muss Admin-Rechte (Posten/Löschen) haben.

## 1.3 Live-Audit deiner echten `catalog.ndjson` (111.018 Zeilen)
| Prüfpunkt | Ist-Wert | Bewertung & Aktion |
| :--- | :--- | :--- |
| **Titel gesamt** | **32.757** (`30.010` Filme, `2.747` Serien) | `0` fehlende `tmdb_id`, `0` verwaiste Quellen — sehr saubere Basis |
| **Schema-Version** | `schema_version: 2`, `delivery_mode: "bot_bridge"`, `chunks[]` | Zukunftssicher aufgebaut (`channel_id`, `bot_api_message_id`, `byte_size`) |
| **Dateinamen (`raw_filename`)** | **0 von 119.636** Quellen! | **Hauptursache für fehlende Dateinamen im UI:** Feld fehlte beim Export (Fix in Prompt 19 & 20 + anschließende lokale Anreicherung) |
| **Poster (`poster_path`)** | **30.382 von 32.757** ohne `poster_path` (92,7 %) | Client muss Poster derzeit live über TMDB nachladen (Prompt 20) |
| **Fehlendes Jahr (`year`)** | **1.310** Titel ohne `year` / `release_date` | Per TMDB-Enrichment nachpflegbar |
| **Serien-Folgen `S00 / E00`** | **243** Serien-Quellen-Zeilen mit `season = 0` oder `episode = 0` | Parser-Härtung nötig (Prompt 20) |
| **Serien-Lücken** | **476 von 2.370** Serien mit fehlenden Episoden-Nummern (z. B. `tv_45` S02E14, `tv_117` S03E08, `tv_207` S01E01–E03, `tv_456` S03E17) | Lokale `SeriesHealth`-Analyse im Setup Studio (Prompt 19) + Doppel-Episoden-Support (`episode_end`, Prompt 20) |

---

# TEIL 2: Die 4 eisernen Spielregeln & AI-Studio-Start-Kontext

## 2.1 Die 4 eisernen Spielregeln für AI Studio
1. **Immer sichern & Backup-Branch:** Vor großen Sessions kurz `git status` sauber halten (Backup-Branch oder sauberer Commit).
2. **Immer nur 1 Prompt pro Runde:** Keine 3 Prompts zusammenwerfen — nach jedem Prompt Diff prüfen, ob dein bestehendes Design intakt ist.
3. **Niemals Secrets einfügen:** Keine echten Tokens, `USER_ID_PEPPER`, Private Keys, `TPKEY1`-Codes oder echte `catalog.ndjson`/`result.json` in AI Studio pasten.
4. **Nach jedem Prompt lokal/im Terminal verifizieren:**
   ```bash
   npm run lint
   GITHUB_ACTIONS=true npm run build
   npx tsx tests/worker-v14-guards.test.ts
   npx tsx scripts/test-teleport-hardening.ts
   ```

## 2.2 Start-Kontext & Modul-Landkarte (1× am Anfang jeder AI-Studio-Session einfügen)
```text
Arbeitsregeln für diese gesamte TelePort-Session:
- Lies vor Änderungen immer `docs/CONTRACT.md` und brich keine Sicherheits- oder Zero-Knowledge-Invarianten.
- Ändere NICHT das bestehende Design, Farbschema oder Layout — bewahre alle vorhandenen Details und optimiere nur gezielt Logik, Klarheit, Ergonomie und Edge Cases.
- `worker.js` niemals direkt editieren — nur `worker-modules/*.js` und `src/**` ändern, dann `GITHUB_ACTIONS=true npm run build` ausführen (`worker.js` gzip muss < 1 MiB bleiben).
- Wichtige Module (exakte, KI-optimierte Pfade — 49 schlanke Worker-Module + gesplittete MainActivity):
  - Worker-Core & D1: `03a`..`03c`, `04-d1-database.js`, `05a`..`05b`, `06a`..`06b`, `07a`..`07d` (Webhook), `09-0a-teleport-v1-auth-bootstrap.js`, `09-0b-teleport-v1-pairing-devices-envelopes.js`, `09-0c-teleport-v1-catalog-admin-scheduled.js`, `09-1-teleport-v14-guards.js`, `09-2-teleport-v20-community.js`
  - Shell & CSS: `08a-1-tma-auth-shell-base.js`, `08a-2-tma-css-cinema-vars.js`, `08b-1-tma-css-hero-player.js`, `08b-2-tma-css-detail-modals-tv.js`, `08b-3-tma-css-polish-body-shell.js`
  - Core, Auth, Keyring & Konto: `08c-1-tma-js-bootstrap-state-keyring.js`, `08c-2-tma-js-sidebar-filters-media.js`, `08c-3-tma-js-vault-auth-profiles.js`, `08c-4-tma-js-account-2fa-pairing.js`, `08c-5-tma-js-wishlist-grid-catalog.js`
  - Hero & Player: `08d-1-tma-js-hero-trailer-engine.js`, `08d-2-tma-js-hero-slider-controls.js`, `08d-3-tma-js-search-dropdown-cache.js`
  - Discover, Suche & Detail-Trailer: `08e-1-tma-js-discover-provider-filters.js`, `08e-2-tma-js-search-collections-grid.js`, `08e-3-tma-js-detail-stage-trailer.js`, `08e-4-tma-js-detail-similar-seasons.js`
  - Quellen, Dateinamen & Bot-Delivery: `08f-1-tma-js-detail-stage-episodes.js`, `08f-2-tma-js-stream-rows-delivery.js`
  - Korrekturen, Parser & Review: `08g-tma-js-corrections-wishlist.js`, `08h-tma-js-backup-parser.js`, `08i-tma-js-backup-review.js`
  - Lokale Admin-Diagnose & Serien-Lücken: `08j-1-tma-js-diag-logs-metrics.js`, `08j-2-tma-js-admin-panel-series.js`, `08j-3-tma-js-admin-history-tools.js`
  - Spatial TV-Nav & Filter-Persistenz: `08k-1-tma-js-spatial-focus-core.js`, `08k-2-tma-js-spatial-dpad-movement.js`, `08k-3-tma-js-spatial-shortcuts-keyboard.js`, `08k-4-tma-js-spatial-gamepad-init.js`
  - Krypto, Komponenten, Desktop & Android: `src/crypto/teleport-keyring.ts`, `src/components/SeriesHealth.tsx`, `scripts/admin-ops.ts`, `scripts/import-catalog-bulk.ts`, `tools/teleport-setup-flatpak/teleport_setup_studio.py`, `android-app/app/src/main/java/com/teleport/app/MainActivity.kt` + `MainActivityOnboardingAndSetup.kt` + `MainActivitySettingsAndUploader.kt` + `PlayerActivity.kt`
  - Vollständige KI-Arbeitsregeln stehen auch direkt in `AGENTS.md` im Repo-Root.
- Keine neuen npm- oder Gradle-Dependencies (`--dependency-verification=strict`).
- Kein `.innerHTML`, `.outerHTML`, `.insertAdjacentHTML`, `document.write` in neuem Web/TMA-Code.
```

---

# TEIL 3: Gesamtfahrplan (Stufe 1 → Stufe 4)

| Stufe | Thema | Status |
| :--- | :--- | :--- |
| **Stufe 1 (V1.0–V1.4)** | Kugelsicherer Zero-Knowledge-Kern, D1-Schema, Browser-Krypto, Android/Fire-TV-APK | ✅ Abgeschlossen & live |
| **Stufe 1.1** | Wohnzimmer-Luxus (24p AFR, Night Mode, Binge-Preload, Root CAs, Worker-Split) | ✅ Abgeschlossen & live |
| **Stufe 2 (V1.5)** | Unsterblichkeit, Hydra-Failover, Bot-Pool, Offline-Koffer, Setup Studio Flatpak | ✅ Kern fertig (Kanal-/Bot-Pool-Import noch ausstehend) |
| **Stufe 3 (V2.0)** | 1-Klick-Einladungen, Haushalts-Profile, FSK-PIN, Gastpass, Wunsch-Board | ✅ Kern fertig |
| **Stufe 4 (Morgen)** | **UX-, Edge-Case-, Recovery-, Feature- & Parser-Perfektion (Prompts 1–20 unten)** | 🔜 **Dein Plan für morgen!** |

---

# TEIL 4: Alle 20 AI-Studio-Prompts für morgen (Stufe 4 — Komplettpaket)

## Block A — Onboarding, TOFU, Auto-Sync & Multi-Tab-Stabilität (Prompts 1–5)

### Prompt 1 — Intelligenter Onboarding-Assistent & Ende der stillen `409`-Sackgasse
**Behebt:** Stiller `409 BOOTSTRAP_ALREADY_COMPLETED`-Fehler in Option 2 mit irreführender grüner Meldung.
```text
Analysiere und überarbeite den kompletten Onboarding- & Kopplungs-Flow in:
- `src/crypto/teleport-keyring.ts` (`importInviteBundleTpKey1`, `runTag0DeviceBootstrap`)
- `worker-modules/08c-tma-js-core-catalog.js` (Onboarding-Banner, Option 1/2/3, Konto-Modal)

Wichtig: Lies zuerst `docs/CONTRACT.md` und halte alle Sicherheitsinvarianten strikt ein (kein `.innerHTML`, keine Secrets in Logs, `POST /api/v1/auth/bootstrap-device` bleibt Day-0-geschützt!). Bestehendes Design nicht umbauen.

Behebe folgende UX- & Fehler-Bugs:
1. `runTag0DeviceBootstrap()` darf Fehlercodes vom Server (`BOOTSTRAP_ALREADY_COMPLETED`, `DEVICE_ID_ALREADY_REVOKED`, `REVOCATION_CHURN_LIMIT_EXCEEDED`, `D1_DAILY_WRITE_LIMIT_EXCEEDED`, HTTP 429) NICHT mehr still als `false` verschlucken. Gib ein strukturiertes Ergebnis `{ ok, errorCode, httpStatus, message }` zurück.
2. Wenn `importInviteBundleTpKey1()` beim anschließenden Bootstrap `409 BOOTSTRAP_ALREADY_COMPLETED` erhält, darf KEINE grüne Meldung „Einladungs-Schlüssel lokal gespeichert…“ erscheinen! Zeige stattdessen eine klare gelbe/rote Handlungs-Karte:
   - Erklärung in 1 Satz: „Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert (z. B. dein Handy oder ein anderer Browser).“
   - Primär-Button: „Per 6-stelligem Code vom anderen Gerät koppeln (Option 1)“ (öffnet direkt Option 1).
   - Sekundär-Button: „Meine Geräte ansehen / Altes Gerät entfernen“ (öffnet direkt „Meine Geräte & Schlüssel“).
3. Kontext-sensitiver 1-Klick-Assistent im Onboarding-Banner:
   - Lies `active_device_count` aus `/api/auth/tma-session`.
   - Wenn `active_device_count === 0` (Ersteinrichtung): Zeige Option 2 (Sicherheitscode / QR aus Setup Studio) prominent als Hauptschritt.
   - Wenn `active_device_count > 0` und `device_registered === false`: Zeige Option 1 (6-stelliger Code) prominent als Hauptschritt.
   - Wenn `device_registered === true` und noch kein Schlüssel da ist: Zeige Status „Warte auf Freigabe im Setup Studio“.

Verifiziere danach mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx scripts/test-teleport-hardening.ts`.
```

### Prompt 2 — TOFU-Sicherheitsalarm mit 1-Klick-Selbsthilfe & Fingerprint-Vergleich
**Behebt:** TOFU-Alarm blockierte QR-/TPKEY1-Import ohne Erklärung und ohne direkten Reparatur-Knopf.
```text
Verbessere die TOFU-Fehlerbehandlung (Admin-Ed25519-PubKey-Mismatch) in:
- `src/crypto/teleport-keyring.ts` (`pinAdminEd25519PubKeyTofu`, `TeleportSecurityError`)
- `worker-modules/08c-tma-js-core-catalog.js` (TOFU-Fehleranzeige & Recovery-Modal)

Regeln: `docs/CONTRACT.md` strikt einhalten (TOFU darf niemals stillschweigend überschrieben werden — der Nutzer muss bewusst bestätigen; kein `.innerHTML`).

Aufgaben:
1. Wenn `TOFU_ADMIN_KEY_MISMATCH` auftritt, liefere in den Fehlerdetails beide gekürzten Fingerprints mit:
   - `Lokal gespeichert: <erste 8 Zeichen>…`
   - `Server / neuer Code: <erste 8 Zeichen>…`
2. Zeige im UI statt eines rohen Fehler-Toasts ein verständliches Diagnose-Modal:
   - Klartext-Erklärung: „Auf diesem Gerät ist noch ein älterer Server-Schlüssel gespeichert (z. B. nach einem Backup-Restore oder Neu-Setup) — oder der gescannte QR-Code ist veraltet.“
   - Fingerprint-Vergleich (Lokal vs. Neu/Server).
   - Ein klarer 2-Schritt-Reparatur-Button direkt im Modal: „Alten lokalen Speicher zurücksetzen & neu verbinden“ → Bestätigung „Ja, alten Schlüssel löschen & neu laden“ (ruft direkt `executeFullLocalSessionResetClient()` auf).
3. Prüfe zusätzlich beim Import eines `TPKEY1`-Codes vor dem Schreiben, ob dessen `adminPubKeyB64u` mit `/api/tma/vault/config` (`admin_ed25519_pubkey`) übereinstimmt. Wenn der QR-Code selbst veraltet ist (Server-Key ≠ Code-Key), sag dem Nutzer sofort präzise: „Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen.“

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 3 — Automatisches Key-Polling, Live-Sync-Fortschritt & intelligente VIP-Streams-Ansicht
**Behebt:** Manuelles `F5`-Raten nach `grant-all-devices`, unsichtbarer Sync-Fortschritt und kryptische „0 Treffer“ bei VIP-Streams.
```text
Optimiere die Wartezeit auf Schlüssel-Freigabe, den Katalog-Sync und die VIP-Streams-Ansicht in:
- `worker-modules/08c-tma-js-core-catalog.js`
- `src/crypto/teleport-keyring.ts`

Regeln: `docs/CONTRACT.md` einhalten (Worker-schonend! Kein Dauer-Polling im Sekundentakt; kein `.innerHTML`).

Aufgaben:
1. Sanftes Auto-Polling nach Geräte-Registrierung:
   - Solange `device_registered === true` und `!hasLiveAppKey()` und der Tab sichtbar ist (`document.visibilityState === 'visible'`):
   - Polle `/api/v1/envelopes/self` automatisch mit Backoff (5 s → 8 s → 12 s → 15 s, max. 2 Minuten, pausiert bei verstecktem Tab), plus sichtbarem Button „Jetzt prüfen“.
   - Sobald ein Schlüssel eintrifft (`envelopes.length > 0`), entschlüssle ihn automatisch ohne Seiten-Reload, blende ein grünes Banner ein („Schlüssel empfangen — Katalog wird entschlüsselt…“) und starte sofort den Katalog-Sync.
2. Sichtbarer Katalog-Sync-Fortschritt:
   - Zeige während des Entschlüsselns eine kompakte, nicht-blockierende Fortschrittsleiste (z. B. `Entschlüssele Bibliothek: 12.400 / 32.757 Titel (38 %)`).
   - Wenn beim Entschlüsseln `GCM_V2_KCOMMIT_MISMATCH` auftritt, brich nach den ersten 5 Fehlversuchen sauber ab und zeige eine klare Diagnose-Karte („Der gelieferte Schlüssel passt nicht zur verschlüsselten Datenbank — bitte im Setup Studio das passende Key-Backup prüfen“).
3. Intelligente VIP-Streams-Ansicht:
   - Wenn der Filter VIP-Streams aktiv ist und 0 entschlüsselte Titel vorliegen, zeige je nach echtem Zustand genau die passende Karte mit 1 Haupt-Button (nicht gekoppelt → Onboarding; wartet auf Admin → „Jetzt prüfen“; Sync läuft → Fortschrittsbalken).

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 4 — „Warum klappt es nicht?“ — 4-Punkte-Ampel-Diagnose & sprechende Gerätenamen
**Behebt:** Unlesbare `dev_98fda26e…`-IDs und fehlende Selbstdiagnose ohne DevTools.
```text
Füge eine anfängerfreundliche 4-Punkte-Selbstdiagnose („Verbindungs-Check“) und sprechende Gerätenamen in Web/TMA hinzu:
- `worker-modules/08c-tma-js-core-catalog.js`
- `src/crypto/teleport-keyring.ts`

Regeln: Keine Secrets (keine Keys, keine Tokens, keine user_psk) anzeigen; nur sichere Metadaten & gekürzte öffentliche Fingerprints; kein `.innerHTML`.

Aufgaben:
1. Sprechende Gerätenamen automatisch generieren:
   - Statt überall nur „Web-Browser / PWA“ oder „Android App / PWA“ zu senden, ermittle einen klaren, kurzen Namen wie `Telegram Mini-App (Android)`, `Telegram Mini-App (iOS)`, `Chrome (Linux)`, `Firefox (Linux)`, `Safari (macOS)`, `Edge (Windows)`.
   - Zeige in der Geräteliste („Meine Geräte & Schlüssel“) beim eigenen Gerät ein grünes Badge `Dieses Gerät` und bei gekoppelten Voll-Geräten das Badge `Vertrauenswürdig`.
2. 4-Punkte-Ampel im Konto-Modal („Status & Diagnose“):
   - Aufklappbare Status-Leiste (grün/gelb/rot) mit 4 klaren Zeilen:
     1. Anmeldung (`@Username`, Rolle)
     2. Server-Schlüssel / TOFU (`OK (mbRruCC0…)` oder Abweichung + Reparatur-Button)
     3. Dieses Gerät (`Registriert (1/4 aktiv)` oder `Noch nicht registriert` + Kopplungs-Button)
     4. Katalog-Schlüssel & Bibliothek (`Key v1 aktiv · 32.757 Titel bereit` oder exakter Grund)
   - Dazu ein „Diagnose kopieren (ohne Secrets)“-Button (kompakter JSON-Block).

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 5 — Wasserdichter Multi-Tab-Reset & vollständige Speicher-Bereinigung
**Behebt:** Alte offene Browser-Tabs, die im Hintergrund veraltete Daten weitersenden.
```text
Härte die Funktion `executeFullLocalSessionResetClient()` und den Multi-Tab-Schutz in:
- `worker-modules/08c-tma-js-core-catalog.js`
- `src/crypto/teleport-keyring.ts`

Regeln: `docs/CONTRACT.md` einhalten, kein `.innerHTML`.

Aufgaben:
1. Stelle sicher, dass `executeFullLocalSessionResetClient()` wirklich ALLE lokalen Speicher vollständig leert:
   - `localStorage` & `sessionStorage`
   - Alle TelePort-IndexedDB-Datenbanken (mit `blocked`-Handling)
   - `caches` (CacheStorage) und Service-Worker-Registrierungen deregistrieren
   - Telegram WebApp `SecureStorage`, `DeviceStorage` und `CloudStorage` Keys (`tp_*`)
2. Multi-Tab-Synchronisation via `BroadcastChannel('teleport_session_sync')`:
   - Vor dem Löschen sendet der aktive Tab `{ type: 'FULL_RESET', ts: Date.now() }`.
   - Alle anderen offenen TelePort-Tabs derselben Origin schließen sofort ihre IndexedDB-Verbindungen, stoppen laufende Sync-/Poll-Timer und laden sich sauber neu.
3. Gleiches `BroadcastChannel`-Event bei `KEY_UNLOCKED`, sodass andere Tabs den neuen Schlüssel sofort mitbekommen.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx tests/worker-v14-guards.test.ts`.
```

---

## Block B — Setup Studio, Android/TV-Parität & Regressions-Tests (Prompts 6–8)

### Prompt 6 — Fedora Setup Studio Flatpak: Narrensicheres Geräte- & Einladungs-Cockpit
```text
Optimiere das Nutzer- & Geräte-Cockpit im Fedora Setup Studio Flatpak:
- `tools/teleport-setup-flatpak/teleport_setup_studio.py`
- `scripts/admin-ops.ts` (nur lesend/kompatibel erweitern falls nötig)

Aufgaben:
1. Einladungs-Live-Assistent neben dem QR-Code: 3-Schritt-Anzeige (1. QR/Link öffnen → 2. Warte auf Anmeldung mit optionalem 5-s-Auto-Check max. 2 Min → 3. Gerät erkannt → „Film-Schlüssel jetzt zustellen“ leuchtet prominent auf).
2. Sprechende Geräte-Karten statt rohem JSON (Gerätename, Plattform-Icon, Zuletzt aktiv, Status-Ampel + 1-Klick-Button „Schlüssel senden“ / „Gerät widerrufen“).
3. Warnung vor dem 30-Tage-Revocation-Limit (`2 / 30 Tage`) vor jedem Widerruf.
4. Stiller Auto-Check beim Start: Vergleicht lokalen Vault (`admin_ed25519_public.key`) mit Live-Worker (`/api/tma/vault/config`) und warnt bei Abweichung sofort mit gelbem Banner.

Achte bei allen GTK4/Adwaita-Labels auf `GLib.markup_escape_text` (keine unescapten `&`-Zeichen!).
```

### Prompt 7 — Android App (Smartphone & Fire TV / Android TV) Parität & Null-Safety-Audit
```text
Prüfe und optimiere Onboarding, Fehlerdialoge und Null-Safety in der nativen Android-App:
- `android-app/app/src/main/java/com/teleport/app/MainActivity.kt`
- `android-app/app/src/main/java/com/teleport/app/TeleportKeyringManager.kt`

Regeln: Keine neuen Gradle-Dependencies (`--dependency-verification=strict`!), `docs/CONTRACT.md` strikt einhalten (TV = Leaf `0x01`, niemals `user_psk`).

Aufgaben:
1. Klare Klartext-Fehler im Setup- & Pairing-Screen für `BOOTSTRAP_ALREADY_COMPLETED`, `TOFU_ADMIN_KEY_MISMATCH` (mit beiden Fingerprints + 2-Schritt-Reset) und `D1_DAILY_WRITE_LIMIT_EXCEEDED`.
2. Fire TV / Android TV D-Pad-Fokus-Check (`isFocusable = true`, sichtbarer Fokus-Rahmen, Zurück-Taste schließt Dialoge sauber).
3. 4-Punkte-Status-Dialog analog zur Web-App.
4. Kotlin-Null-Safety-Audit aller `Boolean?`- und nullable State-Variablen in `MainActivity.kt`.
```

### Prompt 8 — End-to-End Chaos- & Regressions-Tests für alle Onboarding-Pfade
```text
Erweitere `scripts/test-teleport-hardening.ts` und/oder `tests/worker-v14-guards.test.ts` um gezielte Regressionstests:
1. `POST /api/v1/auth/bootstrap-device` ohne `reg_mac_b64u` bei `catalog_revision_id > 0` MUSS abgelehnt werden und darf keinen Fake-`key_v1`-Umschlag erzeugen.
2. Zweites Gerät versucht `bootstrap-device` bei aktivem Hauptgerät → `409 BOOTSTRAP_ALREADY_COMPLETED`, und Client liefert strukturierten `errorCode`.
3. `admin-ops.ts` Re-Binding gegen neuestes passendes `pending_invite` bei `REG_MAC_MISMATCH` + Gegenprobe mit gefälschtem `reg_mac_b64u` (muss weiterhin strikt abgelehnt werden).
4. TOFU-Mismatch löst `TOFU_ADMIN_KEY_MISMATCH` aus und überschreibt gepinnten Key niemals still.

Führe alle Gates aus (`npm run lint`, `GITHUB_ACTIONS=true npm run build`, `npx tsx tests/worker-v14-guards.test.ts`, `npx tsx scripts/test-teleport-hardening.ts`).
```

---

## Block C — Praxis-Edge-Cases & Hauptgerät-Recovery (Prompts 9–11)

### Prompt 9 — Netzwerk-, Quota-, Offline-Resume- & Browser-Edge-Cases
```text
Führe ein systematisches Edge-Case-Hardening in `worker-modules/08c-tma-js-core-catalog.js` und `src/crypto/teleport-keyring.ts` durch (kein `.innerHTML`, `CONTRACT.md` einhalten):
1. Doppel-Tap- & Race-Condition-Schutz: Sperre kritische Buttons während laufender Requests (`disabled` + Spinner) + `syncInFlight`-Lock gegen parallele Syncs/PoW-Submits (`409 POW_ALREADY_USED`).
2. Echtes Sync-Resume bei Funkloch: Immer ab letzter lokal gespeicherter `revision_id` fortsetzen + Button „Sync fortsetzen (ab X / Y)“.
3. Zentrale Behandlung von `429 Retry-After` & `503 D1_DAILY_WRITE_LIMIT_EXCEEDED` mit Countdown-Hinweis statt Endlos-Retry-Loop.
4. Abgelaufene Session (`401`) nach Stunden im Hintergrund: Stilles Re-Auth via `Telegram.WebApp.initData` bzw. klares Banner „Sitzung abgelaufen“ ohne Verlust des lokalen Katalogs.
5. `QuotaExceededError` / privater Browser-Modus sauber abfangen.
6. Service-Worker-Update-Banner bei neuen Static-Assets nach Deploy.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx tests/worker-v14-guards.test.ts`.
```

### Prompt 10 — Zeit-Abweichung, Key-Rotation, Geräte-Widerruf & Stream-/Bot-Edge-Cases
```text
Härte die kritischen Lifecycle- und Streaming-Edge-Cases in `worker-modules/09-0-teleport-v1-core.js`, `08c-tma-js-core-catalog.js`, `src/crypto/teleport-keyring.ts` und `MainActivity.kt`:
1. Clock-Skew-Prüfung (Fire TV / Android-Boxen): Bei > 180 s Abweichung zur Server-Zeit klare Warnung („Bitte automatische Uhrzeit aktivieren“).
2. `403 DEVICE_REVOKED`: Lokale Film-Schlüssel sofort aus RAM & Storage löschen, Polls stoppen, klaren Hinweis-Screen zeigen.
3. Key-Rotation nach Offline-Phase (`current_key_version` erhöht): Neues Envelope automatisch entschlüsseln oder klar „Warte auf neue Freigabe im Setup Studio“ anzeigen.
4. Stream- & Multi-Bot-Edge-Cases: Klare Meldungen bei leerer `storage_channels`-Tabelle, `429 FloodWait`, `BOT_MISSING_CHANNEL_ADMIN` oder `MESSAGE_NOT_FOUND` statt endlosem Lade-Spinner.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build`, `npx tsx tests/worker-v14-guards.test.ts` und `npx tsx scripts/test-teleport-hardening.ts`.
```

### Prompt 11 — Hauptgerät-Wechsel, „Handy verloren“-Recovery & Admin-Notfall-Entsperrung
```text
Entwirf und implementiere einen narrensicheren Geräte-Wechsel- & „Handy verloren“-Recovery-Flow über `09-0-teleport-v1-core.js`, `08c-tma-js-core-catalog.js`, `scripts/admin-ops.ts` und `tools/teleport-setup-flatpak/teleport_setup_studio.py`:

Regeln: `docs/CONTRACT.md` strikt einhalten (`TP_V1_MAX_REVOCATIONS_30D = 2` bleibt für normale User-Selbst-Widerrufe aktiv; Zero-Knowledge bleibt 100 % intakt).

Aufgaben:
1. „Hauptgerät“-Mythos auflösen: Im UI gekoppelte Smartphones/Browser als „Vertrauenswürdige Geräte“ bezeichnen (jedes davon kann weitere Geräte freigeben; nur TVs sind Leaf `0x01`). Einmaliger Tipp nach Erst-Setup: „Kopple ein 2. Gerät als Reserve“.
2. Geführter „Kein Zugriff mehr auf altes Gerät?“-Assistent im Onboarding-Banner: Zeigt aktive Geräte + freie Selbst-Widerrufe (`X von 2 frei`), ermöglicht 1-Klick-Widerruf → schaltet bei `active_device_count === 0` automatisch auf Option 2 (`TPKEY1`) um. Bei `0 von 2` klarer Hinweis auf Admin-Freigabe.
3. Signierter Admin-Notfall-Endpoint (`POST /api/v1/admin/reset-user-devices`, `X-Admin-Sig` + Replay-Protection): Ermöglicht dem Admin (und NUR dem Admin), verlorene Geräte & Revocation-Zähler eines Nutzers per 1 Klick sauber zurückzusetzen — eingebunden in `scripts/admin-ops.ts` (`reset-user-devices`) und als 2-Schritt-Button im Setup Studio.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build`, `npx tsx tests/worker-v14-guards.test.ts` und `npx tsx scripts/test-teleport-hardening.ts`.
```

---

## Block D — Alltag, Bot-Delivery, Suche & Hybrid-Katalog (Prompts 12–15)

### Prompt 12 — Bot-Delivery-Komfort („Ohne Telegram API-ID direkt in den Chat“)
```text
Optimiere den bestehenden Bot-Delivery-Flow in `worker-modules/08f-tma-js-detail-modal-streams.js` und `08c-tma-js-core-catalog.js` (ohne bestehendes Design umzubauen, kein `.innerHTML`):
1. Lade-Zustand + Button-Sperre beim Senden; danach grünes Bestätigungs-Banner mit direktem Button „Im Telegram-Chat ansehen“ + sichtbarer Haken `✓ Gesendet` an der Quelle/Episode.
2. Serien-Binge-Komfort: Nach dem Senden einer Episode direkt daneben Button „Nächste Folge senden (SxxExx)“ (respektiert Anti-Spam-Cooldown mit Countdown).
3. Bei `429 Retry-After` oder Anti-Spam-Cooldown direkt Countdown am Button anzeigen (`Bitte 4 s warten…`).

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 13 — Instant-Start & butterweiche Suche für 32.757 entschlüsselte Titel
```text
Optimiere Startzeit, Delta-Sync und lokale Suche über den IndexedDB-Katalog in `worker-modules/08c-tma-js-core-catalog.js` und `08e-tma-js-detail-trailer.js`:
1. Stale-While-Revalidate (0-ms-Start): Sofort lokal entschlüsselte Titel anzeigen, Delta-Sync (`since_revision`) leise im Hintergrund mit dezentem Mini-Badge nur bei echten Neuerungen (`+X neue Titel`).
2. Ruckelfreie Debounce-Suche (180 ms) über 32.757 Titel (Umlaut-/Case-tolerant, Abbruch veralteter Suchen) + 1-Tap-Filter-Pills (`VIP-Streams`, `Filme`, `Serien`, `4K`, `Deutsch`).
3. Kompakte, aktuelle „Weiter schauen / Zuletzt gesendet“-Zeile ganz oben.

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 14 — Setup Studio Flatpak: 1-Klick-System-Check & automatischer Kanal-Import
```text
Erweitere `tools/teleport-setup-flatpak/teleport_setup_studio.py` (alle GTK4-Texte mit `GLib.markup_escape_text` escapen!):
1. 1-Klick „Alles grün?“-Live-Check im Dashboard-Header (5-Zeilen-Ampel: Worker `/health`, Vault-Admin-Key-Match, D1-Katalogstand, Geräte/Warteschlange, Speicherkanäle & Bot-Pool) mit direktem Sprung-Button bei ⚠️/❌.
2. Automatischer Hinweis + 1-Klick-Button „Kanäle aus `catalog.ndjson` übernehmen“, solange `storage_channels` in D1 noch `0` Einträge hat.
```

### Prompt 15 — Hybrid-Katalog: Immer ALLE Filme, Serien & Trailer + VIP als klarer Filter
**Behebt:** Handy zeigte nach dem Entsperren plötzlich *nur noch* VIP-Streams statt dem gesamten Film-/Serien-/Trailer-Katalog.
```text
Prüfe und korrigiere das Zusammenspiel zwischen allgemeinem TMDB-/Trailer-Katalog und VIP-Streams in:
- `worker-modules/08c-tma-js-core-catalog.js` (`onlyVipStreams` ~4707, ~4782, ~7177, ~12993)
- `worker-modules/08d-tma-js-hero-cinema-player.js` (`onlyVipStreams: false` ~5519, Hero ~3447/3493)
- `worker-modules/08e-tma-js-detail-trailer.js` (~489–496, ~1812–1845, ~2328/2732)
- `worker-modules/08k-tma-js-spatial-navigation.js` (Persistenz ~8601, ~9368)

Regeln: `docs/CONTRACT.md` einhalten, kein `.innerHTML`, Design nicht umbauen.

Aufgaben:
1. Standard-Ansicht beim frischen App-Start bleibt IMMER „Alle Filme, Serien & Trailer“ (`onlyVipStreams: false`). Falls ein Filter aktiv ist, zeige direkt über dem Grid eine unübersehbare Leiste `Filter aktiv: Nur VIP-Streams · [× Alle Filme & Trailer zeigen]`.
2. In „Alle Anbieter“ bleiben alle TMDB-Filme, Serien & Trailer sichtbar; entschlüsselte lokale VIP-Titel bekommen zusätzlich ihr `VIP`-Badge & die Stream-/Bot-Optionen in der Detailansicht.
3. Such-Fallback: Bei `0 Treffern` im VIP-Filter direkt 1-Tap-Button „In allen Filmen, Serien & Trailern suchen“ anbieten.

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

---

## Block E — Mobile/TV-Edge-Cases, Langzeit-Hygiene, Feature-Recovery & Parser (Prompts 16–20)

### Prompt 16 — Mobile-, Telegram-Mini-App-, Trailer- & Player-Edge-Cases
```text
Behebe Alltags-Edge-Cases auf Smartphone & TV in `08c`, `08e`, `08f`, `08b-tma-css-hero-player.js` und `PlayerActivity.kt` (kein Redesign, kein `.innerHTML`, keine neuen Dependencies):
1. Telegram `BackButton` schließt zuerst offene Modals/Detail-Ansichten statt sofort die ganze Mini-App; Scroll-Position der Liste bleibt beim Schließen der Detailansicht exakt erhalten.
2. Safe-Area-Insets (`env(safe-area-inset-top)` / `safe-area-inset-bottom`) für Notch / Dynamic Island / Gesture Bar.
3. Trailer-Fallback (DE → EN → Button ausblenden statt schwarzes Fehler-Iframe) + sauberer Poster-Platzhalter bei fehlenden TMDB-Bildern.
4. Angekündigte Staffeln ohne Dateien klar als „Noch nicht verfügbar“ markieren; im Android-Player sauberes Pausieren bei Audio-Fokus-Verlust, WakeLock und Fallback-Quelle bei kaputter Datei.

Verifiziere mit `npm run lint` und `GITHUB_ACTIONS=true npm run build`.
```

### Prompt 17 — Profile, FSK-PIN, gelöschte Titel (Tombstones) & Langzeit-Speicher-Hygiene
```text
Härte die Langzeit-Stabilität in `08c-tma-js-core-catalog.js` und `src/crypto/teleport-keyring.ts`:
1. FSK-PIN / Kinder-Profil wasserdicht (keine FSK-16/18-Titel über Suche, „Zuletzt gesendet“, Deep-Links oder Browser-Zurück; klarer Recovery-Hinweis bei vergessener PIN).
2. Tombstones bei Katalog-Updates: Gelöschte Titel automatisch aus „Weiter schauen“, Favoriten & Such-Cache bereinigen (keine Geister-Karten).
3. LRU-Speicher-Deckel (max. 100 Verlaufseinträge, alte Temporärdaten beim Start aufräumen).
4. Request-Deduplizierung (In-Flight-Map + kurzer TTL-Cache für `/api/tma/vault/config`, `/api/v1/envelopes/self`, `/api/tma/discover`) zur D1-/Worker-Schonung.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build`, `npx tsx tests/worker-v14-guards.test.ts` und `npx tsx scripts/test-teleport-hardening.ts`.
```

### Prompt 18 — Behutsamer GUI-Feinschliff (Design bewahren, nur Ergonomie verbessern)
```text
Führe einen behutsamen Ergonomie- & Lesbarkeits-Feinschliff durch — WICHTIG: Ändere NICHT das bestehende Design, Farbschema oder Layout-Konzept! Bewahre alle vorhandenen Anpassungen:
- `worker-modules/08b-tma-css-hero-player.js`, `08c-tma-js-core-catalog.js`, `08f-tma-js-detail-modal-streams.js`
- `android-app/app/src/main/java/com/teleport/app/MainActivity.kt`
- `tools/teleport-setup-flatpak/teleport_setup_studio.py`

Gezielte Verbesserungen:
1. Ruhige Skeleton-Platzhalter beim Laden, daumen-freundliche Touch-Abstände (`min-height: 44px`), Experten-Optionen sauber unter „Erweitert“.
2. Gut sichtbare D-Pad-Fokus-Rahmen am Fire TV / Android TV auf allen neuen Dialog-Buttons.
3. Im Setup Studio kompakte Status-Pills (Grün/Gelb/Rot) + lesbare Zusammenfassungen neben dem aufklappbaren JSON-Detail-Log.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx tests/worker-v14-guards.test.ts`.
```

### Prompt 19 — Verlorene Details & Admin-Features zurückholen (Dateinamen, Serien-Lücken, Katalog-Audit)
**Wichtiger Befund aus dem Vergleich `TelePort-backup-vor-v1` vs. `TelePort-main`:** In allen Frontend-Modulen (`08a`–`08k`) wurden **0 Funktionen gelöscht**! Alle früheren Ansichten (`08f` Dateinamen, `08g` Korrekturen/Wünsche, `08h`/`08i` Parser/Review, `08j` `loadAdminPanelView` inkl. Serien-Lücken & Episoden-Drawer) sind noch im Code vorhanden — sie hängen nur teils an alten Klartext-Endpoints aus `09-tma-api-worker-export.js` (die in V1 durch Zero-Knowledge ersetzt wurden) oder lesen nur `f.raw_filename`.
```text
Reaktiviere die noch im Code vorhandenen, aber durch die V1-Zero-Knowledge-Umstellung abgekoppelten Features — 100 % `CONTRACT.md`-konform und OHNE das bestehende Design umzubauen:
- `worker-modules/08f-tma-js-detail-modal-streams.js` (~1694, ~1782, ~2036, ~4263, ~4638–4716: `.stream-raw-filename` & `.stream-raw-filename-full`)
- `worker-modules/08j-tma-js-admin-diagnostics.js` (`loadAdminPanelView` ~3614, Serien-Lücken / Episoden-Drawer ~3828–3898)
- `worker-modules/08g-tma-js-corrections-wishlist.js` (Korrekturen & Wunschliste)
- `src/components/SeriesHealth.tsx` (Referenz-Logik für Serien-Lücken)
- `android-app/app/src/main/java/com/teleport/app/MainActivity.kt`
- `tools/teleport-setup-flatpak/teleport_setup_studio.py`
(Hinweis: `docs/LEGACY_V0_FEATURES_REFERENCE.md` im Repo listet alle früheren V0-Routen & ihre V1-Zero-Knowledge-Zuordnung übersichtlich auf.)

Regeln: `docs/CONTRACT.md §6.2 #3` strikt einhalten! Kein ungeschütztes Admin-Panel vom Worker-Origin und niemals Klartext-Metadaten an Cloudflare senden — alle Analysen (Serien-Lücken, Duplikate, Katalog-Audit) laufen 100 % lokal auf dem Gerät (gegen die lokal entschlüsselte IndexedDB bzw. im Setup Studio lokal gegen `catalog.ndjson`). Kein `.innerHTML`.

Aufgaben:
1. Dateiname in `08f-tma-js-detail-modal-streams.js` & Android: Führe `resolveSourceDisplayFilename(f)` ein (`f.raw_filename || f.file_name || f.filename || f.caption || f.name || ''`) und nutze ihn in ALLEN Quellen-Zeilen (Filme, Episoden, Archive, Drawer) für VIP-Nutzer UND Admins (nicht nur `raw_filename` und nicht nur `isAdminUser`).
2. Serien-Lücken & Katalog-Gesundheit wieder nutzbar machen:
   - Im Fedora Setup Studio Flatpak: Neuer lokaler Reiter „Katalog-Qualität & Serien-Lücken“ analysiert lokal `catalog.ndjson` (0 Worker-Calls!) analog zu `SeriesHealth.tsx` & `08j` (fehlende Episoden pro Staffel, doppelte Episoden, Titel ohne Poster/TMDB-ID, Quellen ohne Dateinamen, fehlende Kanal-Zuordnungen) + Export als `.md`/`.csv`.
   - In `08j-tma-js-admin-diagnostics.js`: Prüfe, welche noch vorhandenen lokalen Lese-Diagnosen (z. B. Serien-Lücken, Katalog-Statistik) sauber rein lokal aus der entschlüsselten IndexedDB gespeist werden können (ohne tote `/api/tma/admin/...`-Calls!).
3. Kurzer Diff-Check gegen `TelePort-backup-vor-v1/worker-modules/09-tma-api-worker-export.js`: Liste am Ende kurz auf, falls noch weitere alte Komfort-Features aus `vor-v1` derzeit abgeklemmt sind.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx scripts/test-teleport-hardening.ts`.
```

### Prompt 20 — Parser-, Import- & Datenbank-Qualitäts-Upgrade (Vollständigkeit & Zukunftssicherheit)
```text
Prüfe und härte den Telegram-Backup-Parser sowie die Katalog-Import-Pipeline auf Vollständigkeit, korrekte Serien-Episoden-Erkennung und Zukunftssicherheit:
- `worker-modules/08h-tma-js-backup-parser.js` (`normalizeClientEpisodeText` ~341, `parseClientMediaPreview` ~516, `enrichClientVideoFromNeighborPost` ~1203, `detectAndParseClientBackupJson` ~1288)
- `worker-modules/08i-tma-js-backup-review.js`
- `scripts/import-catalog-bulk.ts` (`normalizeRecord` ~412–540, Dry-Run-Summary)

Hintergrund aus unserem Live-Audit von `catalog.ndjson`: `0 / 119.636` Quellen hatten `raw_filename`, `30.382 / 32.757` Titel kein `poster_path`, `243` TV-Quellen lagen bei `season=0/episode=0`, `476` Serien hatten Episoden-Lücken.

Aufgaben:
1. Parser + Review-Export (`08h` & `08i`) müssen `raw_filename`, `edition` (`Extended`, `Director's Cut`, `Uncut`), `languages`, `resolution`, `codec` und `real_total_size` immer vollständig mit ausgeben.
2. `scripts/import-catalog-bulk.ts --dry-run` um automatischen Qualitäts-Report erweitern (fehlende `raw_filename`, fehlende `poster_path`/`year`, `season=0/episode=0`-Zähler, Serien-Lücken Top 10).
3. Episoden-Parser (`08h`) härten für `S01E02`, `1x02`, `Staffel 2 Folge 5`, Doppel-Episoden (`S01E01-E02` → `episode_end`, damit keine falschen Lücken entstehen), Specials (`S00E01`) und Nachbar-Post-Kontext (`01.mkv`).
4. Abwärtskompatible Erweiterung von `schema_version: 2` (`raw_filename`, `episode_end`, `edition`, `audio_tracks`, `subtitles`, `poster_path`, `backdrop_path`) + mindestens 12 Parser-Unit-Tests.

Verifiziere mit `npm run lint`, `GITHUB_ACTIONS=true npm run build` und `npx tsx scripts/test-teleport-hardening.ts`.
```

---

# TEIL 5: Zukunfts-Kompass (2026 / 2027+) & Nächste Schritte nach morgen

- **1. Bestehende `catalog.ndjson` nach Prompt 19/20 anreichern:** Einmalig ein kleines lokales Skript über deine Ursprungs-Exports/TMDB laufen lassen, das `raw_filename` & `poster_path` (für die 30.382 Titel) nachpflegt, und danach per inkrementellem **Delta-Update** im Setup Studio hochladen (nur geänderte Zeilen, Worker- und D1-schonend).
- **2. Multi-Bot-Pool & Speicherkanäle scharfschalten:** Im Setup Studio Kanäle aus `catalog.ndjson` übernehmen + 2–3 Delivery-Bots hinterlegen → ab dann automatisches Bot-Failover bei Telegram `429 FloodWait` oder Ausfall.
- **3. Hardware- & Free-Tier-Disziplin bewahren:**
  - `worker.js` gzip dauerhaft `< 1 MiB` (aktuell `~426 KiB` — viel Luft).
  - Fire TV Stick (1 GB RAM): niemals 2 TDLib-Instanzen parallel, Ringpuffer-Deckel & Poster-Diät beibehalten.
  - Cloudflare D1 Free Tier: 100.000 Writes/Tag — Delta-Sync & Request-Deduplizierung (Prompt 17) schützen zuverlässig vor Engpässen.
- **4. Langfristige Ausbaustufen (optional für später):**
  - Multi-Worker-Hydra-Failover (`origins[]`) mit 2. Cloudflare-Account als Spiegel.
  - Automatisches verschlüsseltes D1-Notfall-Backup (`catalog.tpdb.bin`) in einen privaten Telegram-Tresor-Kanal.
  - iOS-PWA / Sideload-IPA-Feinschliff (falls später Apple-Geräte dazukommen).
