# TelePort Legacy-V0-Feature-Referenz (`TelePort-backup-vor-v1` → V1 Zero-Knowledge)

> **Zweck:** Kompakte Referenz für AI Studio, welche Features aus der Version vor V1 (`09-tma-api-worker-export.js`) existierten, **warum** sie beim Umstieg auf V1 Zero-Knowledge (`docs/CONTRACT.md`) vom öffentlichen Worker entkoppelt wurden, und **wo** sie sauber und sicher wieder nutzbar gemacht werden sollen.
> **Wichtig:** Alle Frontend-Funktionen in `worker-modules/08a` bis `08k` sind weiterhin vollständig im Repo (`0` gelöschte Funktionen!). Es muss nichts neu erfunden werden — die Ansichten werden nur an die **lokal entschlüsselte IndexedDB** oder das **lokale Fedora Setup Studio Flatpak** (`catalog.ndjson` / `scripts/admin-ops.ts`) angebunden.

---

## 1. Katalog-Qualität & Serien-Lücken (ehemals Klartext-Admin-Endpoints)

| Alte V0-Route | Funktion | Ziel in V1 Zero-Knowledge (`CONTRACT.md`-konform) |
| :--- | :--- | :--- |
| `/api/tma/admin/series-gaps` | Serien-Lücken-Erkennung pro Staffel | **100 % lokal** im Fedora Setup Studio (`catalog.ndjson`) + lokal im Admin-Browser aus entschlüsselter IndexedDB (Logik bereits in `src/components/SeriesHealth.tsx` & `08j-tma-js-admin-diagnostics.js`) |
| `/api/tma/admin/reassign-episode` | Folge einer anderen Staffel/Episode zuordnen | Lokale Korrektur-Queue in `08g` / Setup Studio → signiertes verschlüsseltes Delta-Update (`0x02`-GCM) |
| `/api/tma/admin/remap-saved-media` / `remap-import-item` | Falsch zugeordneten Film/Serie neu verknüpfen | Lokale Korrektur im Setup Studio / `08i` → Delta-Upload |
| `/api/tma/admin/reheal-conflicts` / `migrate-synthetic-id` | Konflikte & synthetische IDs bereinigen | Lokaler Qualitäts-Check im Setup Studio (`catalog.ndjson`) |
| `/api/tma/admin/posters` / `update-poster` / `/api/tma/heal-cover` | Fehlende Poster (`poster_path`) nachpflegen | Lokale TMDB-Anreicherung auf `catalog.ndjson` + Delta-Upload (30.382 Titel im Audit ohne `poster_path`) |
| `/api/tma/admin/playlists` / `playlist-bulk-link` | Eigene Sammlungen / Playlists verknüpfen | Lokal im verschlüsselten Katalog / Client-Sammlungen |

---

## 2. Admin-Betrieb, Nutzer, Kanäle & Diagnose

| Alte V0-Route | Funktion | Ziel in V1 Zero-Knowledge (`CONTRACT.md`-konform) |
| :--- | :--- | :--- |
| `/api/tma/admin/overview` / `d1-diagnostics` | System-Übersicht & D1-Diagnose | **Fedora Setup Studio Flatpak** („Alles grün?“-Live-Check + `scripts/admin-ops.ts`) |
| `/api/tma/admin/vip` | VIP-Status & Nutzerverwaltung | Bereits in `09-0` (`POST /api/v1/admin/*`, `X-Admin-Sig`) + `scripts/admin-ops.ts` + Setup Studio |
| `/api/tma/admin/bot-setup` / `validate-channel` | Bot-Token & Speicherkanal prüfen | Setup Studio Flatpak (Schritt 5: Bot-Pool & Kanäle aus `catalog.ndjson`) + `admin-ops.ts` |
| `/api/tma/admin/reports` / `/api/tma/reports` | Defekte-Stream-Meldungen | Signiert/verschlüsselt in `09-2-teleport-v20-community.js` + Anzeige im Setup Studio |
| `/api/tma/wishlist` | Film-/Serien-Wunschliste | Bereits in `09-2-teleport-v20-community.js` & `scripts/admin-ops.ts` (Wishes) |
| `/api/tma/admin/ingest-inbox*` / `history-*` / `import-*` | Server-seitiger Klartext-Ingest | **Bewusst durch Zero-Knowledge ersetzt:** Verschlüsselung erfolgt ausschließlich lokal (`08h`/`08i` + `scripts/import-catalog-bulk.ts` + `upload-d1-bulk.ts`) |

---

## 3. Öffentlich / Client-Seite (weiterhin aktiv bzw. lokal bedient)

- **TMDB-Entdeckung & Trailer:** `/api/tma/discover`, `/api/tma/search`, `/api/tma/details`, `/api/tma/season`, `/api/tma/similar`, `/api/tma/collections`, `/api/tma/universes`, `/api/tma/logo`, `/api/tma/logos`, `/api/tma/episode-story`, `/api/tma/translate`
- **Bot-Delivery & Share:** `/api/tma/stream`, `/api/tma/stream-batch`, `/api/tma/share-in-bot`, `/api/tma/prepare-share`, `/api/tma/anti-spam-queue`
- **Auth & TV-Pairing:** Ersetzt durch V1 Zero-Knowledge `/api/auth/tma-session`, `/api/v1/auth/bootstrap-device`, `/api/v1/pairing/*`, `/api/v1/envelopes/self`, `/api/v1/devices`
- **APK-Updates:** `/api/apk/version`

---

## 4. Konkrete UI-Details, die besonders vermisst wurden
1. **Dateiname in jeder Video-Quelle (`08f-tma-js-detail-modal-streams.js`):**
   - CSS-Klassen `.stream-raw-filename` & `.stream-raw-filename-full` existieren bereits in `08b-tma-css-hero-player.js` (~2285–2311).
   - Fix: `resolveSourceDisplayFilename(f)` (`raw_filename || file_name || filename || caption || name`) für alle VIP-Nutzer & Admins + Sicherstellen, dass der Parser/Export `raw_filename` in `catalog.ndjson` mitschreibt.
2. **Serien-Lücken (`SeriesHealth`):**
   - Frontend-Referenz: `src/components/SeriesHealth.tsx` + `08j-tma-js-admin-diagnostics.js` (~3614, ~3828–3898).
   - Läuft 100 % lokal gegen `catalog.ndjson` (Setup Studio) bzw. entschlüsselte IndexedDB (Admin-Client).
3. **Hybrid-Katalog statt „Nur noch VIP“ (`onlyVipStreams`):**
   - Alle Filme, Serien & Trailer bleiben Standard-Ansicht; `VIP` erscheint als Badge + optionaler, klar sichtbar aktiver Filter-Chip.
