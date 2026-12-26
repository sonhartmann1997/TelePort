"""TelePort Setup Studio — SetupActionsMixin: Autofill, path/entry callbacks, keygen/backup/restore, Cloudflare/D1/KV/secrets/deploy, GitHub APK, and API checks."""

import json
import os
import re
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gdk, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    build_storage_channels_insert_ignore_sql,
    detect_android_apk_version,
    detect_catalog_ndjson_path,
    extract_json_array_from_output,
    extract_json_object_from_output,
    fetch_telegram_bot_username,
    gh_binary,
    load_vault_secrets_0600,
    read_project_settings,
    redact_sensitive_log_text,
    save_config,
    save_vault_secrets_0600,
    scan_channel_ids_from_catalog,
    sync_wrangler_d1_id,
    sync_wrangler_github_apk_vars,
    sync_wrangler_vars,
)

from studio_modules.helpers_diagnostics import (
    classify_cli_http_warning,
)

class SetupActionsMixin:
    def _refresh_autofill_status(self) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_path = Path(self.vault_dir_row.get_text().strip())
        cur_db = self.db_name_row.get_text().strip()

        has_priv = (vault_path / "admin_ed25519_private.key").is_file()
        has_app = (vault_path / "live_app_key.key").is_file()
        has_apk = (vault_path / "teleport-release.jks").is_file()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        has_vault_bkp = bkp_dir.is_dir() and any(bkp_dir.glob("*.tpvault.enc"))

        if has_priv and has_app and has_apk:
            k_txt = "✅ Alle Schlüssel vorhanden (TelePort + Android-App)"
        elif has_priv and has_app:
            k_txt = "✅ TelePort-Schlüssel vorhanden (Android-Signatur fehlt noch)"
        else:
            k_txt = "⚪ Noch nicht erstellt — bitte Schritt 1 ausführen"
        self.overview_keys_row.set_subtitle(k_txt)
        self.keys_status_row.set_subtitle(k_txt)

        self.overview_backup_row.set_subtitle(
            "✅ Verschlüsseltes Backup vorhanden" if has_vault_bkp else "⚠️ Noch kein Backup — bitte in Schritt 1 sichern!"
        )

        pub_file = vault_path / "admin_ed25519_public.key"
        self.pubkey_row.set_subtitle(
            GLib.markup_escape_text(pub_file.read_text(encoding="utf-8").strip())
            if pub_file.is_file()
            else "Noch nicht erstellt"
        )
        fp_file = vault_path / "apk_signing_cert_sha256.txt"
        self.apk_fp_row.set_subtitle(
            GLib.markup_escape_text(fp_file.read_text(encoding="utf-8").strip())
            if fp_file.is_file()
            else "Noch nicht erstellt"
        )
        if hasattr(self, "escrow_key_row"):
            esc_pub_file = vault_path / "admin_escrow_x25519_public.key"
            esc_priv_file = vault_path / "admin_escrow_x25519_private.key"
            if esc_pub_file.is_file() and esc_priv_file.is_file():
                esc_pub_txt = esc_pub_file.read_text(encoding="utf-8").strip()
                self.escrow_key_row.set_subtitle(
                    GLib.markup_escape_text(f"✅ Treuhänder-Schlüssel aktiv ({esc_pub_txt[:18]}…)")
                )
            else:
                self.escrow_key_row.set_subtitle(
                    GLib.markup_escape_text("⚪ Noch nicht erstellt — per Klick auf „Initialisieren / Prüfen“ lokal anlegen")
                )

        proj = read_project_settings(repo_dir)
        self._proj_info = proj
        if proj["db_name"]:
            if cur_db and cur_db != proj["db_name"]:
                db_msg = f"⚠️ Achtung: Eingestellt ist „{cur_db}“, im Projekt ist aber „{proj['db_name']}“ hinterlegt"
            else:
                db_msg = f"✅ Verbunden mit „{proj['db_name']}“"
        else:
            db_msg = f"Aktuell gewählt: „{cur_db or 'nicht eingestellt'}“"
        self.overview_db_row.set_subtitle(GLib.markup_escape_text(db_msg))
        self.import_target_row.set_subtitle(GLib.markup_escape_text(db_msg))

        state_file = Path(self.cfg["state_file"])
        has_delta = False
        if state_file.is_file():
            try:
                cnt = len((json.loads(state_file.read_text(encoding="utf-8")).get("entries") or {}))
                has_delta = cnt > 0
                d_msg = f"✅ {cnt} Einträge bereits bekannt — bei Updates werden nur Änderungen hochgeladen"
            except Exception:
                d_msg = "Noch keine Einträge gespeichert"
        else:
            d_msg = "Noch kein Upload durchgeführt (erster Lauf lädt alles hoch)"
        self.overview_delta_row.set_subtitle(GLib.markup_escape_text(d_msg))
        self.delta_status_row.set_subtitle(GLib.markup_escape_text(d_msg))

        # Overview Bot & Credentials status
        has_bot_cfg = bool(self.admin_ids_row.get_text().strip() or self.bot_token_row.get_text().strip())
        if self.admin_ids_row.get_text().strip() and self.bot_token_row.get_text().strip():
            bot_msg = "✅ Telegram-ID & Bot-Token lokal gemerkt"
        elif has_bot_cfg:
            bot_msg = "⚠️ Teilweise ausgefüllt — bitte in Schritt 2 prüfen"
        else:
            bot_msg = "⚪ Noch nicht lokal gespeichert — in Schritt 2 eintragen & merken"
        self.overview_bot_row.set_subtitle(GLib.markup_escape_text(bot_msg))

        # Auto-fill catalog.ndjson if found next to or inside repo_dir
        if not self.import_input_row.get_text().strip():
            for cand in (
                Path(repo_dir).parent / "catalog.ndjson",
                Path(repo_dir) / "catalog.ndjson",
            ):
                if cand.is_file():
                    self.import_input_row.set_text(str(cand))
                    break

        # Update sidebar live progress subtitles
        self._sidebar_rows["keys"].set_subtitle(GLib.markup_escape_text("✅ Bereit" if (has_priv and has_app and has_vault_bkp) else "⚠️ Offen"))
        self._sidebar_rows["cloudflare"].set_subtitle(GLib.markup_escape_text("✅ Verbunden" if proj["db_name"] else "⚪ Einrichten"))
        self._sidebar_rows["github"].set_subtitle(GLib.markup_escape_text("✅ Verknüpft" if self.github_repo_row.get_text().strip() else "Optional"))
        self._sidebar_rows["import"].set_subtitle(GLib.markup_escape_text("✅ Synchron" if has_delta else "⚪ Bereit"))
        self._refresh_offline_vault_summary_only()
        self._refresh_start_live_ampel()

    def _on_import_input_changed(self, val: str) -> None:
        self.cfg["import_input_file"] = val
        save_config(self.cfg)
        self._cached_catalog_channels = []
        self._cached_catalog_channels_path = ""
        self._refresh_storage_channels_banner()

    def _on_repo_dir_changed(self, val: str) -> None:
        self.cfg["repo_dir"] = val
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_vault_dir_changed(self, val: str) -> None:
        self.cfg["vault_dir"] = val
        save_config(self.cfg)
        self.app_key_file_row.set_text(str(Path(val) / "live_app_key.key"))
        self._refresh_autofill_status()

    def _on_backup_dir_changed(self, val: str) -> None:
        self.cfg["backup_dir"] = val
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_chunks_dir_changed(self, val: str) -> None:
        self.cfg["chunks_dir"] = val
        save_config(self.cfg)

    def _on_db_name_changed(self, row: Adw.EntryRow) -> None:
        self.cfg["db_name"] = row.get_text().strip()
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_worker_url_changed(self, row: Adw.EntryRow) -> None:
        if getattr(self, "_syncing_worker_url", False):
            return
        val = row.get_text().strip().rstrip("/")
        self.cfg["worker_url"] = val
        self._syncing_worker_url = True
        try:
            if hasattr(self, "cf_worker_url_row") and self.cf_worker_url_row.get_text().strip().rstrip("/") != val:
                self.cf_worker_url_row.set_text(val)
        finally:
            self._syncing_worker_url = False
        save_config(self.cfg)

    def _on_github_repo_changed(self, row: Adw.EntryRow) -> None:
        self.cfg["github_repo"] = row.get_text().strip()
        save_config(self.cfg)

    def _on_copy_pubkey(self, _btn: Gtk.Button) -> None:
        pub = self.pubkey_row.get_subtitle() or ""
        if len(pub) != 43:
            self.show_toast("Noch kein Schlüssel vorhanden.")
            return
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(pub)
            self.show_toast("Admin Public Key kopiert.")

    def _on_copy_apk_fingerprint(self, _btn: Gtk.Button) -> None:
        fp = self.apk_fp_row.get_subtitle() or ""
        if ":" not in fp:
            self.show_toast("Noch kein Android-Fingerabdruck vorhanden.")
            return
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(fp)
            self.show_toast("Fingerabdruck kopiert.")

    def _on_generate_everything(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        force = self.force_keygen_switch.get_active()

        def _do_generate() -> None:
            def task() -> Tuple[bool, str]:
                vault_p = Path(vault_dir)
                need_main = force or not (vault_p / "live_app_key.key").is_file()
                need_apk = force or not (vault_p / "teleport-release.jks").is_file()

                if need_main:
                    self._set_status("Erstelle TelePort-Schlüssel…", 0.3)
                    argv = ["npx", "tsx", "scripts/setup-keygen.ts", "generate-all", "--out-dir", vault_dir]
                    if force:
                        argv.append("--force")
                    rc, _ = self._exec_sync_host(argv, repo_dir)
                    if rc != 0:
                        return False, "TelePort-Schlüssel konnten nicht erstellt werden."

                if need_apk:
                    self._set_status("Erstelle Android-App-Schlüssel…", 0.7)
                    argv2 = ["npx", "tsx", "scripts/setup-keygen.ts", "generate-apk-keystore", "--out-dir", vault_dir]
                    if force:
                        argv2.append("--force")
                    rc2, _ = self._exec_sync_host(argv2, repo_dir)
                    if rc2 != 0:
                        return False, "Android-App-Schlüssel konnte nicht erstellt werden."

                if not need_main and not need_apk:
                    return True, "Alle Schlüssel sind bereits vorhanden!"
                GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
                return True, "Alle Schlüssel erstellt! Bitte jetzt direkt darunter sichern."

            self._run_background("Alle Schlüssel erstellen", task)

        if force:
            self._confirm_action(
                "Vorhandene Schlüssel wirklich überschreiben?",
                "Wenn du neue Schlüssel erzeugst, können bereits hochgeladene Filme nicht mehr mit dem alten Schlüssel entschlüsselt werden, solange du kein Backup hast.",
                "Ja, neu erzeugen",
                _do_generate,
            )
        else:
            _do_generate()

    def _on_export_vault_backup(self, _btn: Gtk.Button) -> None:
        p1 = self.vault_bkp_pass_row.get_text()
        p2 = self.vault_bkp_pass2_row.get_text()
        if len(p1) < 10:
            self.show_toast("Bitte mindestens 10 Zeichen als Passwort eingeben.")
            return
        if p1 != p2:
            self.show_toast("Die beiden Passwörter stimmen nicht überein.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_file = str(bkp_dir / f"teleport-keys-backup-{time.strftime('%Y%m%d-%H%M%S')}.tpvault.enc")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "export-vault-backup", "--vault-dir", vault_dir, "--out", out_file],
                repo_dir,
                {"TP_VAULT_PASSPHRASE": p1},
            )
            GLib.idle_add(self.vault_bkp_pass_row.set_text, "")
            GLib.idle_add(self.vault_bkp_pass2_row.set_text, "")
            if rc != 0:
                return False, "Backup konnte nicht erstellt werden."
            return True, f"Gesichert in: {Path(out_file).name}"

        self._run_background("Schlüssel verschlüsselt sichern", task)

    def _on_restore_vault_backup(self, _btn: Gtk.Button) -> None:
        bkp_file = self.restore_file_row.get_text().strip()
        pw = self.restore_pass_row.get_text()
        if not bkp_file or not os.path.isfile(bkp_file):
            self.show_toast("Bitte zuerst eine Backup-Datei (.tpvault.enc) auswählen.")
            return
        if not pw:
            self.show_toast("Bitte das Backup-Passwort eingeben.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        argv = ["npx", "tsx", "scripts/setup-keygen.ts", "restore-vault-backup", "--backup-file", bkp_file, "--out-dir", vault_dir]
        if self.restore_force_switch.get_active():
            argv.append("--force")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(argv, repo_dir, {"TP_VAULT_PASSPHRASE": pw})
            GLib.idle_add(self.restore_pass_row.set_text, "")
            if rc != 0:
                return False, "Falsches Passwort oder Datei bereits vorhanden."
            GLib.idle_add(self._load_all_fields_from_vault)
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Alle Schlüssel & gespeicherten Variablen wurden wiederhergestellt!"

        self._run_background("Schlüssel wiederherstellen", task)

    def _on_wrangler_login(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        self._run_background(
            "Bei Cloudflare anmelden",
            lambda: (
                lambda rc_out: (rc_out[0] == 0, "Erfolgreich bei Cloudflare angemeldet!" if rc_out[0] == 0 else "Anmeldung abgebrochen.")
            )(self._exec_sync_host(["npx", "-y", "wrangler", "login"], repo_dir)),
        )

    def _sync_db_uuid_from_account(self, repo_dir: str, db_name: str) -> Optional[str]:
        rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "list", "--json"], repo_dir)
        if rc != 0 or "[" not in out:
            return None
        try:
            dbs = extract_json_array_from_output(out)
            for item in dbs:
                if isinstance(item, dict) and str(item.get("name", "")).strip() == db_name:
                    uuid = str(item.get("uuid", "")).strip()
                    if uuid:
                        if sync_wrangler_d1_id(repo_dir, db_name, uuid):
                            self.append_log(f"Datenbank-ID automatisch aktualisiert: {db_name} -> {uuid}")
                        return uuid
        except Exception:
            pass
        return None

    def _on_list_d1_databases(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            self._set_status("Prüfe D1-Datenbanken…", 0.25)
            uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
            self._set_status("Prüfe KV-Speicher…", 0.55)
            rc_kv, out_kv = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
            has_kv = rc_kv == 0 and "MOVIE_SAVED" in out_kv
            self._set_status("Lade aktive Secret-Namen von Cloudflare…", 0.80)
            rc_sec, out_sec = self._exec_sync_host(["npx", "-y", "wrangler", "secret", "list"], repo_dir)
            sec_names: List[str] = []
            if rc_sec == 0 and "[" in out_sec:
                try:
                    for item in extract_json_array_from_output(out_sec):
                        if isinstance(item, dict) and item.get("name"):
                            sec_names.append(str(item["name"]))
                except Exception:
                    pass
            sec_names.sort()

            d1_txt = f"✅ „{db_name}“ verbunden (ID: {uuid[:8]}…)" if uuid else f"❌ „{db_name}“ nicht gefunden — klicke „Neu anlegen“"
            kv_txt = "✅ MOVIE_SAVED aktiv (Telegram Web-Login & Sessions bereit)" if has_kv else "⚠️ MOVIE_SAVED fehlt noch"
            sec_txt = (
                f"✅ {len(sec_names)} Secrets aktiv: {', '.join(sec_names)}"
                if sec_names
                else "⚪ Noch keine Secrets auf Cloudflare gefunden"
            )

            def _apply_ui() -> bool:
                self.cf_remote_d1_row.set_subtitle(GLib.markup_escape_text(d1_txt))
                self.cf_remote_kv_row.set_subtitle(GLib.markup_escape_text(kv_txt))
                self.cf_remote_sec_row.set_subtitle(GLib.markup_escape_text(sec_txt))
                self.cf_remote_exp.set_subtitle(
                    GLib.markup_escape_text(f"D1: {'✅' if uuid else '❌'} · KV: {'✅' if has_kv else '⚠️'} · {len(sec_names)} Secrets live")
                )
                self.cf_remote_exp.set_expanded(True)
                return False

            GLib.idle_add(_apply_ui)
            if uuid:
                return True, f"Cloudflare geprüft: D1 ✅, KV {'✅' if has_kv else '⚠️'}, {len(sec_names)} Secrets aktiv!"
            return False, f"Datenbank „{db_name}“ noch nicht vorhanden — klicke auf „Neu anlegen“."

        self._run_background("Cloud-Datenbank, KV & Secrets prüfen", task)

    def _on_create_d1_database(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "create", db_name], repo_dir)
            uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
            if uuid:
                return True, f"Datenbank „{db_name}“ ist angelegt & automatisch verknüpft!"
            if rc != 0:
                return False, "Datenbank existiert evtl. schon — klicke auf „Prüfen“."
            return True, f"Datenbank „{db_name}“ wurde angelegt!"

        self._run_background(f"Datenbank „{db_name}“ anlegen", task)

    def _step2_vault_field_map(self) -> List[Tuple[str, Gtk.Editable]]:
        return [
            ("ADMIN_IDS", self.admin_ids_row),
            ("BOT_TOKEN", self.bot_token_row),
            ("BOT_USERNAME", self.bot_username_row),
            ("AUTH_BOT_TOKEN", self.auth_bot_token_row),
            ("TMDB_BEARER_TOKEN", self.tmdb_bearer_row),
            ("TMDB_API_KEY", self.tmdb_key_row),
            ("OMDB_API_KEY", self.omdb_key_row),
            ("KINOCHECK_API_KEY", self.kinocheck_key_row),
            ("RAPIDAPI_TRAILERS_KEY", self.rapidapi_key_row),
            ("RAPIDAPI_TRAILERS_HOST", self.rapidapi_host_row),
            ("TELEGRAPH_ACCESS_TOKEN", self.telegraph_token_row),
            ("TDLIB_API_ID", self.tdlib_id_row),
            ("TDLIB_API_HASH", self.tdlib_hash_row),
            ("STORAGE_CHANNEL_IDS", self.storage_channels_row),
            ("SOURCE_GROUP_CHAT_ID", self.source_group_row),
            ("HARVEST_CACHE_CHAT_ID", self.harvest_cache_row),
            ("BEACON_CHAT_ID", self.beacon_chat_row),
            ("DELIVERY_BOT_TOKENS", self.delivery_tokens_row),
            ("DELIVERY_BOT_USERNAMES", self.delivery_usernames_row),
        ]

    def _load_all_fields_from_vault(self) -> int:
        """Auto-loads all saved tokens & variables from the local 0600 vault on app start & after backup restore."""
        vault_dir = self.vault_dir_row.get_text().strip()
        saved = load_vault_secrets_0600(vault_dir)
        loaded_cnt = 0
        for key, row in self._step2_vault_field_map():
            val = saved.get(key, "").strip()
            if not val and key == "BOT_TOKEN":
                val = saved.get("TELEGRAM_BOT_TOKEN", "").strip()
            if val and not row.get_text().strip():
                row.set_text(val)
                loaded_cnt += 1
        # Also auto-select newest .tpvault.enc in Step 6 so backup restore is 1 click + password
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        if bkp_dir.is_dir() and not self.restore_file_row.get_text().strip():
            backups = sorted(bkp_dir.glob("*.tpvault.enc"), key=lambda p: p.stat().st_mtime, reverse=True)
            if backups:
                self.restore_file_row.set_text(str(backups[0]))
        return loaded_cnt

    def _save_step2_fields_to_vault(self) -> bool:
        vault_dir = self.vault_dir_row.get_text().strip()
        updates: Dict[str, str] = {}
        for key, row in self._step2_vault_field_map():
            val = row.get_text().strip()
            if key in ("BOT_USERNAME",):
                val = val.lstrip("@")
            elif key == "DELIVERY_BOT_USERNAMES" and val:
                val = ",".join(u.strip().lstrip("@") for u in val.split(",") if u.strip())
            if val:
                updates[key] = val
        return save_vault_secrets_0600(vault_dir, updates)

    def _on_save_step2_local(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        self._save_step2_fields_to_vault()
        sync_wrangler_vars(repo_dir, self._collect_wrangler_vars(repo_dir))
        self.show_toast("Alle Felder sicher lokal (0600) gemerkt — werden beim nächsten Start automatisch geladen!")
        self.append_log("Alle Zugangsdaten & Variablen lokal im 0600-Tresor gespeichert.")

    def _on_cf_worker_url_changed(self, row: Adw.EntryRow) -> None:
        if getattr(self, "_syncing_worker_url", False):
            return
        val = row.get_text().strip().rstrip("/")
        self.cfg["worker_url"] = val
        self._syncing_worker_url = True
        try:
            if hasattr(self, "worker_url_row") and self.worker_url_row.get_text().strip().rstrip("/") != val:
                self.worker_url_row.set_text(val)
        finally:
            self._syncing_worker_url = False
        save_config(self.cfg)

    def _collect_wrangler_vars(self, repo_dir: str) -> Dict[str, str]:
        w_url = (self.cf_worker_url_row.get_text().strip() or self.cfg.get("worker_url", "")).rstrip("/")
        origins = self.allowed_origins_row.get_text().strip() or w_url
        env_val = self.environment_row.get_text().strip() or "production"
        apk_ver = self.apk_version_row.get_text().strip() or detect_android_apk_version(repo_dir)
        pow_diff = self.pow_diff_row.get_text().strip() or "16"
        gh_repo = self.github_repo_row.get_text().strip().strip("/")
        vars_map: Dict[str, str] = {
            "WEBHOOK_URL": f"{w_url}/" if w_url else "",
            "WEBAPP_URL": w_url,
            "ALLOWED_ORIGINS": origins,
            "ENVIRONMENT": env_val,
            "APK_VERSION": apk_ver,
            "PAIRING_POW_DIFFICULTY": pow_diff,
        }
        if gh_repo and "/" in gh_repo:
            vars_map["APK_GITHUB_REPO"] = gh_repo
            vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{gh_repo}/releases/latest/download/TelePort-Universal.apk"
        return {k: v for k, v in vars_map.items() if v != ""}

    def _on_autofill_all_vars(self, _btn: Gtk.Button) -> None:
        # Capture ALL GTK widget values on the GTK main thread before starting worker thread
        repo_dir = self.repo_dir_row.get_text().strip()
        bot_token = self.bot_token_row.get_text().strip()
        delivery_tokens = self.delivery_tokens_row.get_text().strip()
        cur_storage_ids = self.storage_channels_row.get_text().strip()
        cur_harvest = self.harvest_cache_row.get_text().strip()
        cur_bot_user = self.bot_username_row.get_text().strip()
        cur_deliv_users = self.delivery_usernames_row.get_text().strip()
        cur_origins = self.allowed_origins_row.get_text().strip()
        cur_worker = self.cf_worker_url_row.get_text().strip().rstrip("/")
        cur_gh = self.github_repo_row.get_text().strip().strip("/")
        cur_rapidapi_host = self.rapidapi_host_row.get_text().strip()
        cur_import_input = self.import_input_row.get_text().strip()
        base_vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            filled: List[str] = []
            proj = read_project_settings(repo_dir)
            w_url = cur_worker or proj["worker_url"]
            eff_storage_ids = cur_storage_ids
            eff_gh = cur_gh
            if w_url and not cur_worker:
                GLib.idle_add(self.cf_worker_url_row.set_text, w_url)
                filled.append("Worker-URL")
            if w_url and not cur_origins:
                GLib.idle_add(self.allowed_origins_row.set_text, w_url)
                filled.append("ALLOWED_ORIGINS")
            apk_ver = detect_android_apk_version(repo_dir)
            if apk_ver:
                GLib.idle_add(self.apk_version_row.set_text, apk_ver)
                filled.append(f"APK_VERSION={apk_ver}")
            if not eff_gh and proj["github_repo"]:
                eff_gh = proj["github_repo"].strip("/")
                GLib.idle_add(self.github_repo_row.set_text, eff_gh)
                filled.append("APK_GITHUB_REPO")
            if not cur_rapidapi_host:
                GLib.idle_add(self.rapidapi_host_row.set_text, "movie-trailers-now.p.rapidapi.com")
                filled.append("RAPIDAPI_TRAILERS_HOST")
            if not eff_storage_ids:
                if cur_import_input and os.path.isfile(cur_import_input):
                    self._set_status("Suche Kanal-IDs in lokaler Katalog-Datei…", 0.25)
                    found_chs = scan_channel_ids_from_catalog(cur_import_input)
                    if found_chs:
                        joined_chs = ",".join(cid for cid, _ in found_chs[:10])
                        eff_storage_ids = joined_chs
                        GLib.idle_add(self.storage_channels_row.set_text, joined_chs)
                        filled.append(f"STORAGE_CHANNEL_IDS({len(found_chs)})")
            if not cur_harvest and eff_storage_ids:
                first_ch = eff_storage_ids.split(",")[0].strip()
                if first_ch:
                    GLib.idle_add(self.harvest_cache_row.set_text, first_ch)
                    filled.append("HARVEST_CACHE_CHAT_ID")
            if bot_token and not cur_bot_user:
                self._set_status("Frage Bot-Benutzername bei Telegram ab…", 0.4)
                uname = fetch_telegram_bot_username(bot_token)
                if uname:
                    GLib.idle_add(self.bot_username_row.set_text, uname)
                    filled.append(f"BOT_USERNAME=@{uname}")
            if delivery_tokens and not cur_deliv_users:
                self._set_status("Frage Delivery-Bot-Namen bei Telegram ab…", 0.7)
                names: List[str] = []
                for tok in [t.strip() for t in delivery_tokens.split(",") if t.strip()]:
                    u = fetch_telegram_bot_username(tok)
                    if u:
                        names.append(u)
                if names:
                    GLib.idle_add(self.delivery_usernames_row.set_text, ",".join(names))
                    filled.append(f"DELIVERY_BOT_USERNAMES({len(names)})")

            vars_map = dict(base_vars_map)
            if w_url:
                vars_map["WEBHOOK_URL"] = f"{w_url}/"
                vars_map["WEBAPP_URL"] = w_url
                if not cur_origins:
                    vars_map["ALLOWED_ORIGINS"] = w_url
            if apk_ver:
                vars_map["APK_VERSION"] = apk_ver
            if eff_gh and "/" in eff_gh:
                vars_map["APK_GITHUB_REPO"] = eff_gh
                vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{eff_gh}/releases/latest/download/TelePort-Universal.apk"
            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("wrangler.jsonc automatisch aktualisiert: " + ", ".join(sorted(vars_map.keys())))
                filled.append("wrangler.jsonc")

            summary = ", ".join(filled) if filled else "Alle Felder sind bereits optimal ausgefüllt"
            GLib.idle_add(self._save_step2_fields_to_vault)
            return True, f"Auto-Fill fertig: {summary}"

        self._run_background("Variablen automatisch ausfüllen", task)

    def _on_push_cf_secrets(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        secrets_file = str(Path(self.vault_dir_row.get_text().strip()) / "cloudflare-worker-secrets.json")
        if not os.path.isfile(secrets_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return
        self._save_step2_fields_to_vault()
        extra_env: Dict[str, str] = {}
        field_map = [
            ("TP_SETUP_ADMIN_IDS", self.admin_ids_row),
            ("TP_SETUP_BOT_TOKEN", self.bot_token_row),
            ("TP_SETUP_AUTH_BOT_TOKEN", self.auth_bot_token_row),
            ("TP_SETUP_TMDB_BEARER_TOKEN", self.tmdb_bearer_row),
            ("TP_SETUP_TMDB_API_KEY", self.tmdb_key_row),
            ("TP_SETUP_OMDB_API_KEY", self.omdb_key_row),
            ("TP_SETUP_KINOCHECK_API_KEY", self.kinocheck_key_row),
            ("TP_SETUP_RAPIDAPI_TRAILERS_KEY", self.rapidapi_key_row),
            ("TP_SETUP_TELEGRAPH_ACCESS_TOKEN", self.telegraph_token_row),
            ("TP_SETUP_TDLIB_API_ID", self.tdlib_id_row),
            ("TP_SETUP_TDLIB_API_HASH", self.tdlib_hash_row),
            ("TP_SETUP_STORAGE_CHANNEL_IDS", self.storage_channels_row),
            ("TP_SETUP_SOURCE_GROUP_CHAT_ID", self.source_group_row),
            ("TP_SETUP_HARVEST_CACHE_CHAT_ID", self.harvest_cache_row),
            ("TP_SETUP_BEACON_CHAT_ID", self.beacon_chat_row),
            ("TP_SETUP_DELIVERY_BOT_TOKENS", self.delivery_tokens_row),
        ]
        for key, row in field_map:
            val = row.get_text().strip()
            if val:
                extra_env[key] = val
        if extra_env.get("TP_SETUP_RAPIDAPI_TRAILERS_KEY") and self.rapidapi_host_row.get_text().strip():
            extra_env["TP_SETUP_RAPIDAPI_TRAILERS_HOST"] = self.rapidapi_host_row.get_text().strip()
        if self.bot_username_row.get_text().strip():
            extra_env["TP_SETUP_BOT_USERNAME"] = self.bot_username_row.get_text().strip().lstrip("@")
        if self.delivery_usernames_row.get_text().strip():
            extra_env["TP_SETUP_DELIVERY_BOT_USERNAMES"] = ",".join(
                u.strip().lstrip("@") for u in self.delivery_usernames_row.get_text().split(",") if u.strip()
            )
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            # Auto-Fill missing usernames via Telegram getMe & fallback cache channel before pushing
            if extra_env.get("TP_SETUP_BOT_TOKEN") and not extra_env.get("TP_SETUP_BOT_USERNAME"):
                uname = fetch_telegram_bot_username(extra_env["TP_SETUP_BOT_TOKEN"])
                if uname:
                    extra_env["TP_SETUP_BOT_USERNAME"] = uname
                    GLib.idle_add(self.bot_username_row.set_text, uname)
                    self.append_log(f"Auto-Fill: BOT_USERNAME = {uname}")
            if extra_env.get("TP_SETUP_DELIVERY_BOT_TOKENS") and not extra_env.get("TP_SETUP_DELIVERY_BOT_USERNAMES"):
                names: List[str] = []
                for tok in [t.strip() for t in extra_env["TP_SETUP_DELIVERY_BOT_TOKENS"].split(",") if t.strip()]:
                    u = fetch_telegram_bot_username(tok)
                    if u:
                        names.append(u)
                if names:
                    joined = ",".join(names)
                    extra_env["TP_SETUP_DELIVERY_BOT_USERNAMES"] = joined
                    GLib.idle_add(self.delivery_usernames_row.set_text, joined)
                    self.append_log(f"Auto-Fill: DELIVERY_BOT_USERNAMES = {joined}")
            if not extra_env.get("TP_SETUP_STORAGE_CHANNEL_IDS"):
                cat_path = detect_catalog_ndjson_path(self.cfg.get("import_input_file", ""), repo_dir)
                if cat_path:
                    found_cat_chs = [cid for cid, _cnt in scan_channel_ids_from_catalog(cat_path)]
                    if found_cat_chs:
                        joined_cat_chs = ",".join(found_cat_chs)
                        extra_env["TP_SETUP_STORAGE_CHANNEL_IDS"] = joined_cat_chs
                        GLib.idle_add(self.storage_channels_row.set_text, joined_cat_chs)
                        self.append_log(f"Auto-Fill aus {Path(cat_path).name}: STORAGE_CHANNEL_IDS = {joined_cat_chs}")
            if extra_env.get("TP_SETUP_STORAGE_CHANNEL_IDS") and not extra_env.get("TP_SETUP_HARVEST_CACHE_CHAT_ID"):
                first_ch = extra_env["TP_SETUP_STORAGE_CHANNEL_IDS"].split(",")[0].strip()
                if first_ch:
                    extra_env["TP_SETUP_HARVEST_CACHE_CHAT_ID"] = first_ch
                    GLib.idle_add(self.harvest_cache_row.set_text, first_ch)
                    self.append_log(f"Auto-Fill: HARVEST_CACHE_CHAT_ID = {first_ch}")

            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("Öffentliche Server-Variablen automatisch in wrangler.jsonc gespeichert.")

            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-cloudflare-secrets", "--secrets-file", secrets_file],
                repo_dir,
                extra_env,
            )
            if rc == 0:
                GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
                return True, "Alle Zugangsdaten & Variablen sicher an Cloudflare übertragen!"
            return False, "Übertragung fehlgeschlagen."

        self._run_background("Zugangsdaten senden", task)

    def _auto_sync_catalog_channels_to_d1_sync(
        self, repo_dir: str, db_name: str, input_file: str = ""
    ) -> List[str]:
        """Silently registers canonical -100... channel IDs from catalog.ndjson into D1 storage_channels via INSERT OR IGNORE."""
        if not db_name or not repo_dir:
            return []
        cat_path = (
            input_file.strip()
            if input_file and os.path.isfile(input_file.strip())
            else (detect_catalog_ndjson_path(self.cfg.get("import_input_file", ""), repo_dir) or "")
        )
        if not cat_path or not os.path.isfile(cat_path):
            return []
        found = scan_channel_ids_from_catalog(cat_path)
        channel_ids = [cid for cid, _cnt in found]
        sql_text, valid_ids = build_storage_channels_insert_ignore_sql(channel_ids, role="storage", zone="eu-central")
        if not valid_ids or not sql_text:
            return []
        tmp_sql: Optional[Path] = None
        try:
            if len(valid_ids) <= 25:
                rc, _ = self._exec_quiet_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql_text],
                    repo_dir,
                    timeout=25,
                )
            else:
                fd_sql, tmp_sql_str = tempfile.mkstemp(prefix="teleport-auto-channels-", suffix=".sql", dir="/tmp")
                tmp_sql = Path(tmp_sql_str)
                try:
                    os.fchmod(fd_sql, 0o600)
                except OSError:
                    pass
                with os.fdopen(fd_sql, "w", encoding="utf-8") as fh:
                    fh.write(sql_text + "\n")
                rc, _ = self._exec_quiet_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={tmp_sql}"],
                    repo_dir,
                    timeout=30,
                )
            if rc == 0:
                self.append_log(
                    f"Auto-Sync: {len(valid_ids)} Speicherkanal/-kanäle aus {Path(cat_path).name} in D1 (storage_channels) abgesichert."
                )
                csv_ids = ",".join(valid_ids)
                def _upd_ui() -> bool:
                    if hasattr(self, "storage_channels_row") and not self.storage_channels_row.get_text().strip():
                        self.storage_channels_row.set_text(csv_ids)
                    self._refresh_storage_channels_banner()
                    return False
                GLib.idle_add(_upd_ui)
                return valid_ids
        except Exception:
            pass
        finally:
            if tmp_sql is not None:
                try:
                    tmp_sql.unlink(missing_ok=True)
                except Exception:
                    pass
        return []

    @staticmethod
    def _split_migration_sql_statements(sql_text: str) -> List[str]:
        """Splits a SQLite migration script into individual statements, keeping CREATE TRIGGER ... BEGIN ... END; blocks intact."""
        stmts: List[str] = []
        buf: List[str] = []
        i = 0
        n = len(sql_text)
        in_single = False
        in_double = False
        in_trigger_body = False
        while i < n:
            ch = sql_text[i]
            if in_single:
                buf.append(ch)
                if ch == "'":
                    if i + 1 < n and sql_text[i + 1] == "'":
                        buf.append("'")
                        i += 2
                        continue
                    in_single = False
                i += 1
                continue
            if in_double:
                buf.append(ch)
                if ch == '"':
                    if i + 1 < n and sql_text[i + 1] == '"':
                        buf.append('"')
                        i += 2
                        continue
                    in_double = False
                i += 1
                continue
            if ch == "-" and i + 1 < n and sql_text[i + 1] == "-":
                while i < n and sql_text[i] != "\n":
                    i += 1
                continue
            if ch == "/" and i + 1 < n and sql_text[i + 1] == "*":
                i += 2
                while i + 1 < n and not (sql_text[i] == "*" and sql_text[i + 1] == "/"):
                    i += 1
                i = min(n, i + 2)
                continue
            if ch == "'":
                in_single = True
                buf.append(ch)
                i += 1
                continue
            if ch == '"':
                in_double = True
                buf.append(ch)
                i += 1
                continue
            if ch == ";":
                candidate = "".join(buf).strip()
                if not in_trigger_body:
                    if re.match(r"^\s*CREATE\s+TRIGGER\b", candidate, re.I) and re.search(r"\bBEGIN\b", candidate, re.I):
                        in_trigger_body = True
                        buf.append(ch)
                        i += 1
                        continue
                    if candidate:
                        stmts.append(candidate + ";")
                    buf = []
                    i += 1
                    continue
                else:
                    buf.append(ch)
                    if re.search(r"\bEND\s*$", candidate, re.I):
                        in_trigger_body = False
                        full_stmt = "".join(buf).strip()
                        if full_stmt:
                            stmts.append(full_stmt)
                        buf = []
                    i += 1
                    continue
            buf.append(ch)
            i += 1
        tail = "".join(buf).strip()
        if tail:
            stmts.append(tail + (";" if not tail.endswith(";") else ""))
        return stmts

    def _query_d1_schema_v2_state(self, repo_dir: str, db_name: str) -> Optional[Dict[str, object]]:
        """Inspects remote sqlite_master and system_meta.schema_version to verify v2 schema completeness."""
        tbl_sql = (
            "SELECT name, sql FROM sqlite_master "
            "WHERE type = 'table' AND name IN "
            "('system_meta', 'device_revocations', 'slabs', "
            "'storage_channels', 'storage_channels_v2', "
            "'active_delivery_chunks', 'active_delivery_chunks_v2', "
            "'schema_migrations');"
        )
        rc, out = self._exec_quiet_host(
            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", tbl_sql],
            repo_dir,
            timeout=25,
        )
        if rc != 0 or "[" not in out:
            return None
        try:
            arr = extract_json_array_from_output(out)
            rows = arr[0].get("results") or []
        except Exception:
            return None
        tables: Dict[str, str] = {}
        for row in rows:
            if isinstance(row, dict) and row.get("name"):
                tables[str(row["name"])] = str(row.get("sql") or "")
        if not tables:
            return {
                "empty": True,
                "schema_version": 0,
                "has_revocations": False,
                "has_slabs": False,
                "has_storage_channels": False,
                "has_storage_channels_v2_tmp": False,
                "has_active_delivery_chunks": False,
                "has_active_delivery_chunks_v2_tmp": False,
                "storage_channels_v2": False,
                "active_delivery_v2": False,
                "is_complete_v2": False,
            }
        schema_version = 0
        if "system_meta" in tables:
            rc_v, out_v = self._exec_quiet_host(
                [
                    "npx",
                    "-y",
                    "wrangler",
                    "d1",
                    "execute",
                    db_name,
                    "--remote",
                    "--json",
                    "--command",
                    "SELECT schema_version FROM system_meta WHERE id = 1;",
                ],
                repo_dir,
                timeout=25,
            )
            if rc_v != 0 or "[" not in out_v:
                return None
            try:
                arr_v = extract_json_array_from_output(out_v)
                v_rows = arr_v[0].get("results") or []
                if v_rows and isinstance(v_rows[0], dict):
                    schema_version = int(v_rows[0].get("schema_version") or 0)
            except Exception:
                return None
        has_revocations = "device_revocations" in tables
        has_slabs = "slabs" in tables
        has_storage_channels = "storage_channels" in tables
        has_storage_channels_v2_tmp = "storage_channels_v2" in tables
        has_active_delivery_chunks = "active_delivery_chunks" in tables
        has_active_delivery_chunks_v2_tmp = "active_delivery_chunks_v2" in tables
        storage_channels_v2 = has_storage_channels and ("is_writable" in tables.get("storage_channels", "").lower())
        active_delivery_v2 = has_active_delivery_chunks and ("slab_id" in tables.get("active_delivery_chunks", "").lower())
        return {
            "empty": False,
            "schema_version": schema_version,
            "has_revocations": has_revocations,
            "has_slabs": has_slabs,
            "has_storage_channels": has_storage_channels,
            "has_storage_channels_v2_tmp": has_storage_channels_v2_tmp,
            "has_active_delivery_chunks": has_active_delivery_chunks,
            "has_active_delivery_chunks_v2_tmp": has_active_delivery_chunks_v2_tmp,
            "storage_channels_v2": storage_channels_v2,
            "active_delivery_v2": active_delivery_v2,
            "is_complete_v2": (
                schema_version >= 2
                and has_revocations
                and has_slabs
                and storage_channels_v2
                and active_delivery_v2
                and not has_storage_channels_v2_tmp
                and not has_active_delivery_chunks_v2_tmp
            ),
        }

    def _query_d1_single_int(self, repo_dir: str, db_name: str, sql: str) -> Optional[int]:
        """Executes a read-only COUNT query against remote D1 and returns the integer result or None on error."""
        rc, out = self._exec_quiet_host(
            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql],
            repo_dir,
            timeout=25,
        )
        if rc != 0 or "[" not in out:
            return None
        try:
            arr = extract_json_array_from_output(out)
            rows = arr[0].get("results") or []
            if not rows or not isinstance(rows[0], dict) or "cnt" not in rows[0]:
                return None
            return int(rows[0]["cnt"])
        except Exception:
            return None

    def _query_d1_table_row_count(self, repo_dir: str, db_name: str, table_name: str) -> Optional[int]:
        """Returns exact row count for an allowlisted D1 migration table, or None if missing/unreachable."""
        allowed_tables = {
            "storage_channels",
            "storage_channels_v2",
            "active_delivery_chunks",
            "active_delivery_chunks_v2",
        }
        if table_name not in allowed_tables:
            raise ValueError(f"Unzulässiger Tabellenname für Zeilenprüfung: {table_name}")
        return self._query_d1_single_int(repo_dir, db_name, f"SELECT COUNT(1) AS cnt FROM {table_name};")

    def _query_d1_expected_v2_row_count(self, repo_dir: str, db_name: str, base_table: str) -> Optional[int]:
        """Computes the exact expected row count that must land in the *_v2 copy before any DROP TABLE."""
        if base_table == "storage_channels":
            return self._query_d1_table_row_count(repo_dir, db_name, "storage_channels")
        if base_table == "active_delivery_chunks":
            sql = (
                "SELECT COUNT(1) AS cnt FROM ("
                "SELECT DISTINCT user_hash, device_id, source_id || ':' || CAST(chunk_index AS TEXT) AS slab_id "
                "FROM active_delivery_chunks "
                "WHERE length(source_id) > 0 "
                "AND EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = active_delivery_chunks.user_hash)"
                ");"
            )
            return self._query_d1_single_int(repo_dir, db_name, sql)
        raise ValueError(f"Unzulässige Basistabelle für v2-Zeilenprüfung: {base_table}")

    def _exec_d1_sql_file_0600(
        self, repo_dir: str, db_name: str, statements: List[str], prefix: str = "teleport-d1-mig-"
    ) -> Tuple[int, str]:
        """Writes a consolidated Remote-D1 SQL script to a 0600 mkstemp file (no BEGIN/COMMIT) and executes it."""
        cleaned = [s.strip() for s in statements if s and s.strip()]
        if not cleaned:
            return 0, ""
        tmp_sql: Optional[Path] = None
        try:
            fd_sql, tmp_sql_str = tempfile.mkstemp(prefix=prefix, suffix=".sql", dir="/tmp")
            tmp_sql = Path(tmp_sql_str)
            try:
                os.fchmod(fd_sql, 0o600)
            except OSError:
                pass
            with os.fdopen(fd_sql, "w", encoding="utf-8") as fh:
                fh.write("\n".join(cleaned) + "\n")
            return self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={tmp_sql}"],
                repo_dir,
            )
        finally:
            if tmp_sql is not None:
                try:
                    tmp_sql.unlink(missing_ok=True)
                except Exception:
                    pass

    def _recover_or_rebuild_v2_table(
        self,
        repo_dir: str,
        db_name: str,
        base_table: str,
        tmp_table: str,
        rebuild_stmts: List[str],
        state: Dict[str, object],
        is_v2_key: str,
        has_base_key: str,
        has_tmp_key: str,
    ) -> Tuple[bool, str]:
        """Safely recovers or rebuilds a v2 table using *_v2 row verification and consolidated 0600 SQL files."""
        is_v2 = bool(state[is_v2_key])
        has_base = bool(state[has_base_key])
        has_tmp = bool(state[has_tmp_key])

        if has_base and is_v2 and not has_tmp:
            return True, ""

        # Case 1: Crash recovery — base_table was dropped earlier, surviving rows live in *_v2!
        if not has_base and has_tmp:
            tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if tmp_cnt is None:
                return False, (
                    f"Recovery abgebrochen: Zeilenanzahl in {tmp_table} konnte nicht geprüft werden — "
                    "keine destruktiven Änderungen ausgeführt."
                )
            self.append_log(
                f"Recovery erkannt: {base_table} fehlt, aber {tmp_table} enthält {tmp_cnt} Zeile(n) — "
                f"stelle {base_table} per RENAME wieder her…"
            )
            rc_r, _ = self._exec_d1_sql_file_0600(
                repo_dir,
                db_name,
                [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    f"ALTER TABLE {tmp_table} RENAME TO {base_table};",
                    "PRAGMA defer_foreign_keys = OFF;",
                ],
                prefix=f"teleport-recover-{base_table}-",
            )
            if rc_r != 0:
                return False, f"Recovery von {tmp_table} nach {base_table} fehlgeschlagen — siehe Details."
            recovered_cnt = self._query_d1_table_row_count(repo_dir, db_name, base_table)
            if recovered_cnt is None or recovered_cnt != tmp_cnt:
                return False, (
                    f"Recovery-Verifikation fehlgeschlagen: {base_table} enthält {recovered_cnt} "
                    f"statt {tmp_cnt} Zeilen."
                )
            self.append_log(f"Recovery abgeschlossen: {base_table} mit {recovered_cnt} Zeile(n) wiederhergestellt.")
            return True, ""

        # Case 2: Base table is already v2, but leftover *_v2 staging table exists.
        if has_base and is_v2 and has_tmp:
            tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if tmp_cnt is None:
                return False, (
                    f"Sicherheitsabbruch: Rest-Tabelle {tmp_table} konnte nicht geprüft werden — "
                    "Migration wird zum Schutz vor Datenverlust abgebrochen."
                )
            if tmp_cnt > 0:
                return False, (
                    f"Sicherheitsabbruch: {base_table} ist bereits auf v2, aber Rest-Tabelle {tmp_table} "
                    f"enthält noch {tmp_cnt} Zeile(n). Bitte vor dem Löschen manuell prüfen."
                )
            rc_c, _ = self._exec_d1_sql_file_0600(
                repo_dir,
                db_name,
                [f"DROP TABLE {tmp_table};"],
                prefix=f"teleport-cleanup-{tmp_table}-",
            )
            if rc_c != 0:
                return False, f"Leere Rest-Tabelle {tmp_table} konnte nicht entfernt werden."
            return True, ""

        if not has_base and not has_tmp:
            return False, (
                f"Sicherheitsabbruch: Weder {base_table} noch {tmp_table} existiert in der Datenbank — "
                "Migration 0002 wird abgebrochen."
            )

        # Case 3: Base table is v1 -> extract CREATE / INSERT / DROP / RENAME statements from migration 0002.
        create_stmt = ""
        insert_stmt = ""
        drop_base_stmt = ""
        rename_stmt = ""
        for stmt in rebuild_stmts:
            if re.match(rf"^\s*DROP\s+TABLE\s+IF\s+EXISTS\s+{re.escape(tmp_table)}\b", stmt, re.I):
                continue
            if re.match(rf"^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{re.escape(tmp_table)}\b", stmt, re.I):
                create_stmt = stmt
            elif re.match(rf"^\s*INSERT\b.*\bINTO\s+{re.escape(tmp_table)}\b", stmt, re.I | re.S):
                insert_stmt = stmt
            elif re.match(rf"^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?{re.escape(base_table)}\b", stmt, re.I):
                drop_base_stmt = stmt
            elif re.match(
                rf"^\s*ALTER\s+TABLE\s+{re.escape(tmp_table)}\s+RENAME\s+TO\s+{re.escape(base_table)}\b",
                stmt,
                re.I,
            ):
                rename_stmt = stmt
        if not (create_stmt and insert_stmt and drop_base_stmt and rename_stmt):
            return False, f"Migrationsdatei unvollständig: Rebuild-Statements für {base_table} fehlen."

        expected_cnt = self._query_d1_expected_v2_row_count(repo_dir, db_name, base_table)
        if expected_cnt is None:
            return False, (
                f"Sicherheitsabbruch: Zeilenanzahl in {base_table} konnte vor dem Rebuild nicht ermittelt werden — "
                "Originaltabelle bleibt unverändert."
            )

        # Stage 1: Populate or recover *_v2 WITHOUT dropping base_table yet.
        min_required_cnt = expected_cnt
        if has_tmp:
            existing_tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if existing_tmp_cnt is None:
                return False, (
                    f"Sicherheitsabbruch: Bestehende Kopie {tmp_table} konnte nicht geprüft werden — "
                    f"Originaltabelle {base_table} bleibt unverändert."
                )
            if existing_tmp_cnt > 0:
                min_required_cnt = max(expected_cnt, existing_tmp_cnt)
                self.append_log(
                    f"Recovery: {tmp_table} enthält bereits {existing_tmp_cnt} Zeile(n) — "
                    f"übernehme fehlende Einträge aus {base_table} per INSERT OR IGNORE statt {tmp_table} zu löschen."
                )
                merge_stmt = re.sub(
                    r"^\s*INSERT\s+(?:OR\s+(?:REPLACE|IGNORE|ABORT|FAIL|ROLLBACK)\s+)?INTO\b",
                    "INSERT OR IGNORE INTO",
                    insert_stmt,
                    count=1,
                    flags=re.I,
                )
                stage1_stmts = [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    merge_stmt,
                    "PRAGMA defer_foreign_keys = OFF;",
                ]
            else:
                stage1_stmts = [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    f"DROP TABLE {tmp_table};",
                    create_stmt,
                    insert_stmt,
                    "PRAGMA defer_foreign_keys = OFF;",
                ]
        else:
            stage1_stmts = [
                "PRAGMA foreign_keys = ON;",
                "PRAGMA defer_foreign_keys = ON;",
                create_stmt,
                insert_stmt,
                "PRAGMA defer_foreign_keys = OFF;",
            ]

        rc_copy, _ = self._exec_d1_sql_file_0600(
            repo_dir, db_name, stage1_stmts, prefix=f"teleport-stage-{base_table}-"
        )
        if rc_copy != 0:
            return False, (
                f"Erstellung/Zusammenführung der Kopie {tmp_table} fehlgeschlagen — "
                f"Originaltabelle {base_table} bleibt unverändert."
            )

        # Verified existence + row-count check on *_v2 BEFORE any DROP TABLE base_table!
        copied_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
        if copied_cnt is None:
            return False, (
                f"Sicherheitsabbruch vor DROP: Kopie {tmp_table} konnte nicht verifiziert werden — "
                f"Originaltabelle {base_table} bleibt unverändert."
            )
        if copied_cnt < min_required_cnt:
            return False, (
                f"Sicherheitsabbruch vor DROP: Kopie {tmp_table} enthält nur {copied_cnt} von "
                f"{min_required_cnt} erwarteten Zeilen — Originaltabelle {base_table} bleibt unverändert."
            )

        # Stage 2: Consolidated swap (DROP + RENAME in one 0600 temp-SQL file, never separate --command calls).
        rc_swap, _ = self._exec_d1_sql_file_0600(
            repo_dir,
            db_name,
            [
                "PRAGMA foreign_keys = ON;",
                "PRAGMA defer_foreign_keys = ON;",
                drop_base_stmt,
                rename_stmt,
                "PRAGMA defer_foreign_keys = OFF;",
            ],
            prefix=f"teleport-swap-{base_table}-",
        )
        if rc_swap != 0:
            return False, f"Tabellen-Tausch {tmp_table} -> {base_table} fehlgeschlagen — siehe Details."

        final_cnt = self._query_d1_table_row_count(repo_dir, db_name, base_table)
        if final_cnt is None or final_cnt < min_required_cnt:
            return False, (
                f"Nachprüfung nach Tabellen-Tausch fehlgeschlagen: {base_table} enthält {final_cnt} "
                f"statt mindestens {min_required_cnt} Zeilen."
            )
        self.append_log(f"Tabelle {base_table} sicher auf v2 umgestellt & verifiziert ({final_cnt} Zeile(n)).")
        return True, ""

    def _apply_d1_schema_v2_migration(self, repo_dir: str, db_name: str) -> Tuple[bool, str]:
        """Applies migration 0002 safely without blindly skipping on 'duplicate column name' or risking data loss."""
        state = self._query_d1_schema_v2_state(repo_dir, db_name)
        if state is None:
            msg = (
                "Datenbank-Schema-Status konnte nicht abgefragt werden (Timeout oder Wrangler-Fehler) — "
                "Migration 0002 wird zum Schutz vor Datenverlust abgebrochen."
            )
            self.append_log(f"Fehler: {msg}")
            return False, msg
        if state["empty"]:
            self.append_log("Hinweis: Neue, leere Datenbank erkannt — der Server legt alle Tabellen beim ersten Start automatisch an.")
            return True, ""
        if state["is_complete_v2"]:
            self.append_log(
                f"Hinweis: Datenbank ist bereits vollständig auf schema_version={state['schema_version']} (v2-Tabellen vorhanden) — Migration 0002 übersprungen."
            )
            return True, ""

        migration_rel = "migrations/0002_schema_v2_slabs_pq.sql"
        use_safe_fallback = bool(
            state["has_storage_channels_v2_tmp"]
            or state["has_active_delivery_chunks_v2_tmp"]
            or not state["has_storage_channels"]
            or not state["has_active_delivery_chunks"]
            or state["storage_channels_v2"]
            or state["active_delivery_v2"]
        )

        if not use_safe_fallback:
            rc_m, out_m = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={migration_rel}"],
                repo_dir,
            )
            if rc_m == 0:
                post_fast_state = self._query_d1_schema_v2_state(repo_dir, db_name)
                if not post_fast_state or not post_fast_state["is_complete_v2"]:
                    msg = (
                        "Datenbank-Migration 0002 meldete Erfolg, aber die anschließende Schema-Verifikation "
                        "schlug fehl (schema_version < 2, v2-Tabellen unvollständig oder Abfrage-Fehler)."
                    )
                    self.append_log(f"Fehler: {msg}")
                    return False, msg
                self.append_log(
                    f"Datenbank-Migration 0002 erfolgreich angewendet & verifiziert "
                    f"(schema_version={post_fast_state['schema_version']})."
                )
                return True, ""

            low_m = out_m.lower()
            is_recoverable_partial = (
                "duplicate column name" in low_m
                or "storage_channels_v2 already exists" in low_m
                or "active_delivery_chunks_v2 already exists" in low_m
            )
            if not is_recoverable_partial:
                return False, "Datenbank-Tabellen konnten nicht vorbereitet werden."

            # Re-query live state before entering fallback; never assume flags on error/timeout.
            state = self._query_d1_schema_v2_state(repo_dir, db_name)
            if state is None:
                msg = (
                    "Datenbank-Schema-Status konnte vor dem Migrations-Fallback nicht erneut abgefragt werden "
                    "(Timeout oder Wrangler-Fehler) — Fallback wird zum Schutz vor Datenverlust abgebrochen."
                )
                self.append_log(f"Fehler: {msg}")
                return False, msg
            if state["is_complete_v2"]:
                self.append_log(
                    f"Hinweis: Datenbank ist bereits vollständig auf schema_version={state['schema_version']} — Fallback nicht nötig."
                )
                return True, ""

        # Partial v1->v2 or interrupted rebuild recovery: apply safely using verified *_v2 rebuilds & 0600 SQL files.
        migration_path = Path(repo_dir) / migration_rel
        if not migration_path.is_file():
            return False, f"Migrationsdatei fehlt: {migration_rel}"
        self.append_log(
            "Hinweis: Teilweise migrierte Datenbank oder offener Tabellen-Rebuild erkannt — "
            "führe Migration 0002 abgesichert mit Recovery & Zeilen-Verifikation aus…"
        )
        stmts = self._split_migration_sql_statements(migration_path.read_text(encoding="utf-8"))

        storage_re = re.compile(r"\bstorage_channels_v2\b|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?storage_channels\b", re.I)
        delivery_re = re.compile(
            r"\bactive_delivery_chunks_v2\b|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?active_delivery_chunks\b", re.I
        )
        add_col_re = re.compile(r"^\s*ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\b", re.I)

        storage_rebuild_stmts: List[str] = []
        delivery_rebuild_stmts: List[str] = []
        plan: List[Tuple[str, object]] = []
        pending_batch: List[str] = []
        storage_slot_added = False
        delivery_slot_added = False

        def _flush_pending() -> None:
            if pending_batch:
                plan.append(("batch", list(pending_batch)))
                pending_batch.clear()

        for stmt in stmts:
            if re.match(r"^\s*PRAGMA\b", stmt, re.I):
                continue
            if storage_re.search(stmt):
                storage_rebuild_stmts.append(stmt)
                if not storage_slot_added:
                    _flush_pending()
                    plan.append(("rebuild_storage", None))
                    storage_slot_added = True
                continue
            if delivery_re.search(stmt):
                delivery_rebuild_stmts.append(stmt)
                if not delivery_slot_added:
                    _flush_pending()
                    plan.append(("rebuild_delivery", None))
                    delivery_slot_added = True
                continue
            if add_col_re.match(stmt):
                _flush_pending()
                plan.append(("add_col", stmt))
                continue
            pending_batch.append(stmt)
        _flush_pending()

        for kind, payload in plan:
            if kind == "add_col":
                stmt_s = str(payload)
                rc_s, out_s = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", stmt_s],
                    repo_dir,
                )
                if rc_s != 0:
                    if "duplicate column name" in out_s.lower():
                        continue
                    return False, "Datenbank-Migration fehlgeschlagen — siehe Details."
            elif kind == "batch":
                batch_stmts = list(payload) if isinstance(payload, list) else []
                rc_b, _ = self._exec_d1_sql_file_0600(
                    repo_dir,
                    db_name,
                    ["PRAGMA foreign_keys = ON;", "PRAGMA defer_foreign_keys = ON;"]
                    + batch_stmts
                    + ["PRAGMA defer_foreign_keys = OFF;"],
                    prefix="teleport-mig-batch-",
                )
                if rc_b != 0:
                    return False, "Datenbank-Migration fehlgeschlagen — siehe Details."
            elif kind == "rebuild_storage":
                ok_r, err_r = self._recover_or_rebuild_v2_table(
                    repo_dir=repo_dir,
                    db_name=db_name,
                    base_table="storage_channels",
                    tmp_table="storage_channels_v2",
                    rebuild_stmts=storage_rebuild_stmts,
                    state=state,
                    is_v2_key="storage_channels_v2",
                    has_base_key="has_storage_channels",
                    has_tmp_key="has_storage_channels_v2_tmp",
                )
                if not ok_r:
                    return False, err_r
            elif kind == "rebuild_delivery":
                ok_r, err_r = self._recover_or_rebuild_v2_table(
                    repo_dir=repo_dir,
                    db_name=db_name,
                    base_table="active_delivery_chunks",
                    tmp_table="active_delivery_chunks_v2",
                    rebuild_stmts=delivery_rebuild_stmts,
                    state=state,
                    is_v2_key="active_delivery_v2",
                    has_base_key="has_active_delivery_chunks",
                    has_tmp_key="has_active_delivery_chunks_v2_tmp",
                )
                if not ok_r:
                    return False, err_r

        post_state = self._query_d1_schema_v2_state(repo_dir, db_name)
        if not post_state or not post_state["is_complete_v2"]:
            return False, "Datenbank-Migration unvollständig (schema_version < 2 oder v2-Tabellen fehlen)."
        self.append_log(
            f"Datenbank-Migration 0002 idempotent abgeschlossen & verifiziert (schema_version={post_state['schema_version']})."
        )
        return True, ""

    def _on_migrate_and_deploy(self, _btn: Gtk.Button) -> None:
        """Applies D1 migration (verifying schema_version & idempotent completion) and deploys worker in 1 click."""
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            self._set_status("Synchronisiere wrangler.jsonc & Datenbank-Verknüpfung…", 0.15)
            sync_wrangler_vars(repo_dir, vars_map)
            self._sync_db_uuid_from_account(repo_dir, db_name)
            self._set_status("Prüfe Datenbank-Tabellen…", 0.30)
            ok_m, err_m = self._apply_d1_schema_v2_migration(repo_dir, db_name)
            if not ok_m:
                return False, err_m

            self._set_status("Baue TelePort-Server (npm run build)…", 0.55)
            rc_b, _ = self._exec_sync_host(["npm", "run", "build"], repo_dir)
            if rc_b != 0:
                return False, "Server-Build fehlgeschlagen — siehe Details."
            self._set_status("Starte TelePort-Server auf Cloudflare (wrangler deploy)…", 0.80)
            rc_d, _ = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                return False, "Server-Start fehlgeschlagen — siehe Details."
            self._set_status("Synchronisiere Speicherkanäle aus Katalog nach D1…", 0.92)
            self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name)
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Tabellen bereit & TelePort-Server erfolgreich gestartet!"

        self._run_background("Tabellen prüfen & Server starten", task)

    def _on_gh_auth_login(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        self._run_background(
            "Mit GitHub verbinden",
            lambda: (
                lambda r: (r[0] == 0, "Mit GitHub verbunden!" if r[0] == 0 else "GitHub-Login abgebrochen.")
            )(self._exec_sync_host([gh_binary(), "auth", "login", "--web", "--git-protocol", "https", "--hostname", "github.com"], repo_dir)),
        )

    def _on_push_github_apk_secrets(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo = self.github_repo_row.get_text().strip()
        sec_file = str(Path(self.vault_dir_row.get_text().strip()) / "github-apk-secrets.json")
        if not gh_repo or "/" not in gh_repo:
            self.show_toast("Bitte zuerst dein GitHub-Projekt eintragen (z. B. meinname/TelePort).")
            return
        if not os.path.isfile(sec_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return

        def task() -> Tuple[bool, str]:
            if sync_wrangler_github_apk_vars(repo_dir, gh_repo):
                self.append_log(f"APK_GITHUB_REPO & APK_DOWNLOAD_URL automatisch in wrangler.jsonc gespeichert ({gh_repo}).")
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-github-apk-secrets", "--secrets-file", sec_file, "--repo", gh_repo],
                repo_dir,
            )
            if rc != 0:
                return False, "Erst bei GitHub anmelden (Schritt 1)."
            return True, f"App-Signatur übertragen & Download-Link automatisch gespeichert ({gh_repo})!"

        self._run_background("App-Signatur zu GitHub übertragen", task)

    def _on_trigger_github_apk_workflow(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo = self.github_repo_row.get_text().strip()
        if not gh_repo or "/" not in gh_repo:
            self.show_toast("Bitte zuerst dein GitHub-Projekt eintragen.")
            return

        def task() -> Tuple[bool, str]:
            sync_wrangler_github_apk_vars(repo_dir, gh_repo)
            rc, _ = self._exec_sync_host([gh_binary(), "workflow", "run", "build-android-apk.yml", "--repo", gh_repo], repo_dir)
            if rc != 0:
                return False, "Konnte Bau nicht starten — siehe Details."
            return True, "App-Bau auf GitHub gestartet! (Dauer ca. 3 Min.)"

        self._run_background("Android-App-Bau starten", task)

    def _on_run_api_checks(self, _btn: Gtk.Button) -> None:
        if hasattr(self, "stack") and self.stack.get_visible_child_name() != "cloudflare":
            self._go_to_step("cloudflare")
        self.api_check_expander.set_expanded(True)
        if hasattr(self, "step6_diag_row"):
            self.step6_diag_row.set_subtitle(GLib.markup_escape_text("Prüfe alle APIs & Verbindungen live…"))
        self._save_step2_fields_to_vault()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        worker_url = (self.cf_worker_url_row.get_text().strip() or self.worker_url_row.get_text().strip()).rstrip("/")
        bot_token = self.bot_token_row.get_text().strip()
        tmdb_bearer = self.tmdb_bearer_row.get_text().strip()
        tmdb_key = self.tmdb_key_row.get_text().strip()
        omdb_key = self.omdb_key_row.get_text().strip()
        kinocheck_key = self.kinocheck_key_row.get_text().strip()

        def _http_json(url: str, headers: Optional[Dict[str, str]] = None) -> Tuple[int, Optional[dict], str]:
            try:
                req = urllib.request.Request(url, headers=headers or {"User-Agent": "TelePort-Setup-Studio/1.0"})
                with urllib.request.urlopen(req, timeout=7) as resp:
                    raw = resp.read().decode("utf-8", errors="replace")
                    try:
                        return resp.status, json.loads(raw), ""
                    except Exception:
                        return resp.status, None, raw[:120]
            except urllib.error.HTTPError as he:
                return he.code, None, str(he)
            except Exception as exc:
                return 0, None, str(exc)

        def task() -> Tuple[bool, str]:
            ok_cnt = 0
            fail_cnt = 0

            # 1. Telegram Bot & Webhook
            self._set_status("1/6 Prüfe Telegram Bot & Webhook…", 0.15)
            if bot_token:
                code_me, data_me, err_me = _http_json(f"https://api.telegram.org/bot{bot_token}/getMe")
                if code_me == 200 and isinstance(data_me, dict) and data_me.get("ok"):
                    uname = data_me.get("result", {}).get("username", "?")
                    GLib.idle_add(self.bot_username_row.set_text, str(uname))
                    _, data_wh, _ = _http_json(f"https://api.telegram.org/bot{bot_token}/getWebhookInfo")
                    wh_url = (data_wh or {}).get("result", {}).get("url", "")
                    wh_err = (data_wh or {}).get("result", {}).get("last_error_message", "")
                    if wh_url:
                        msg = f"✅ @{uname} OK | Webhook aktiv ({wh_url})" + (f" | ⚠️ {wh_err}" if wh_err else "")
                    else:
                        msg = f"✅ @{uname} OK | ⚠️ Webhook noch nicht gesetzt (Schritt 2E: Bot verbinden)"
                    ok_cnt += 1
                else:
                    msg = f"❌ Bot-Token ungültig (HTTP {code_me}): {redact_sensitive_log_text(str(err_me or ''))}"
                    fail_cnt += 1
            else:
                msg = "⚪ Kein Bot-Token im Feld (bereits auf Cloudflare gespeichert — für Live-Test Token kurz einfügen)"
            GLib.idle_add(self.chk_tg_row.set_subtitle, GLib.markup_escape_text(msg))

            # 2. TMDb
            self._set_status("2/6 Prüfe TMDb (Filmposter)…", 0.30)
            if tmdb_bearer or tmdb_key:
                if tmdb_bearer or tmdb_key.startswith("eyJ"):
                    tok = tmdb_bearer or tmdb_key
                    c_tm, d_tm, e_tm = _http_json(
                        "https://api.themoviedb.org/3/configuration",
                        {"Authorization": f"Bearer {tok}", "Accept": "application/json"},
                    )
                else:
                    c_tm, d_tm, e_tm = _http_json(
                        f"https://api.themoviedb.org/3/configuration?api_key={urllib.request.quote(tmdb_key)}",
                        {"Accept": "application/json"},
                    )
                if c_tm == 200 and isinstance(d_tm, dict) and d_tm.get("images"):
                    GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text("✅ TMDb-Schlüssel gültig (Filmposter & Infos funktionieren)"))
                    ok_cnt += 1
                else:
                    GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text(f"❌ TMDb abgelehnt (HTTP {c_tm}): {redact_sensitive_log_text(str(e_tm or ''))}"))
                    fail_cnt += 1
            else:
                GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text("⚪ Nicht im Feld (wenn schon auf Cloudflare gesendet, alles gut)"))

            # 3. OMDb & KinoCheck
            self._set_status("3/6 Prüfe OMDb & KinoCheck…", 0.45)
            extra_parts: List[str] = []
            if omdb_key:
                c_om, d_om, _ = _http_json(f"https://www.omdbapi.com/?i=tt0133093&apikey={urllib.request.quote(omdb_key)}")
                if c_om == 200 and isinstance(d_om, dict) and d_om.get("Response") == "True":
                    extra_parts.append("✅ OMDb OK")
                    ok_cnt += 1
                else:
                    extra_parts.append(f"❌ OMDb ungültig (HTTP {c_om})")
                    fail_cnt += 1
            if kinocheck_key:
                c_kc, _, _ = _http_json(
                    "https://api.kinocheck.com/movies?tmdb_id=603",
                    {"X-Api-Key": kinocheck_key, "Accept": "application/json"},
                )
                if c_kc == 200:
                    extra_parts.append("✅ KinoCheck OK")
                    ok_cnt += 1
                else:
                    extra_parts.append(f"❌ KinoCheck ungültig (HTTP {c_kc})")
                    fail_cnt += 1
            GLib.idle_add(
                self.chk_extras_row.set_subtitle,
                GLib.markup_escape_text(" | ".join(extra_parts) if extra_parts else "⚪ Optional (keine Extra-Keys im Feld)"),
            )

            # 4. Cloudflare Login, D1 & KV
            self._set_status("4/6 Prüfe Cloudflare (Login, D1 & KV)…", 0.62)
            rc_w, out_w = self._exec_sync_host(["npx", "-y", "wrangler", "whoami"], repo_dir)
            if rc_w == 0 and "not authenticated" not in out_w.lower():
                uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
                rc_kv, out_kv = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
                has_kv = rc_kv == 0 and "MOVIE_SAVED" in out_kv
                db_str = f"D1 „{db_name}“ ✅" if uuid else f"D1 „{db_name}“ ❌"
                kv_str = "KV MOVIE_SAVED ✅" if has_kv else "KV MOVIE_SAVED ⚠️"
                GLib.idle_add(self.chk_cf_row.set_subtitle, GLib.markup_escape_text(f"✅ Cloudflare angemeldet | {db_str} | {kv_str}"))
                ok_cnt += 1
            else:
                GLib.idle_add(self.chk_cf_row.set_subtitle, GLib.markup_escape_text("❌ Nicht bei Cloudflare angemeldet — klicke auf „Anmelden“"))
                fail_cnt += 1

            # 5. TelePort-Server /health (1 Free-Tier Request + klare 404/403/429/503-Diagnose)
            self._set_status("5/6 Prüfe TelePort-Server (/health)…", 0.78)
            if not worker_url.startswith("https://"):
                GLib.idle_add(self.chk_health_row.set_subtitle, GLib.markup_escape_text("⚪ Noch keine gültige https:// Worker-URL eingetragen"))
                fail_cnt += 1
            else:
                h_headers: Dict[str, str] = {"User-Agent": "TelePort-Setup-Studio/1.0", "Accept": "application/json"}
                sec_p = Path(vault_dir) / "cloudflare-worker-secrets.json"
                if sec_p.is_file():
                    try:
                        hs = str(json.loads(sec_p.read_text(encoding="utf-8")).get("HEALTH_SECRET") or "").strip()
                        if hs:
                            h_headers["X-Health-Secret"] = hs
                    except Exception:
                        pass
                c_h, d_h, e_h = _http_json(f"{worker_url}/health", h_headers)
                if c_h == 200 and isinstance(d_h, dict) and d_h.get("ok"):
                    d1_tag = f", D1={d_h.get('d1')}" if d_h.get("d1") else ""
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text(f"✅ Server online ({worker_url}, status={d_h.get('status', 'ok')}{d1_tag})"),
                    )
                    ok_cnt += 1
                elif c_h == 404 or (c_h == 200 and d_h is None and str(e_h or "").lstrip().startswith("<")):
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("❌ HTTP 404 / HTML statt JSON — Worker-URL prüfen oder Schritt 2D (Deploy) ausführen"),
                    )
                    fail_cnt += 1
                elif c_h == 429:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("⏳ HTTP 429 — Cloudflare Free-Tier-Limit / Rate-Limit erreicht, kurz warten"),
                    )
                    fail_cnt += 1
                elif c_h in (401, 403):
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("⚠️ HEALTH_SECRET weicht vom Live-Worker ab (HTTP 403) — Schritt 2C ausführen"),
                    )
                    fail_cnt += 1
                elif c_h == 503:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("❌ D1-Datenbank nicht verfügbar (HTTP 503) — Schritt 2D (Migration & Deploy) prüfen"),
                    )
                    fail_cnt += 1
                else:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text(f"❌ Server nicht erreichbar (HTTP {c_h}): {redact_sensitive_log_text(str(e_h or ''))}"),
                    )
                    fail_cnt += 1

            # 6. Admin-Signatur (X-Admin-Sig) — füllt bei Erfolg auch das Cockpit-Cache kostenlos mit
            self._set_status("6/6 Prüfe lokale Admin-Signatur gegen Server…", 0.92)
            if not worker_url.startswith("https://"):
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Wartet auf gültige https:// Worker-URL"))
            elif (Path(vault_dir) / "admin_ed25519_private.key").is_file():
                rc_a, out_a = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc_a == 0 and '"ok": true' in out_a:
                    try:
                        parsed = extract_json_object_from_output(out_a)
                        u_cnt = len(parsed.get("users") or [])
                        d_cnt = len(parsed.get("devices") or [])
                        GLib.idle_add(self._render_loaded_users_ui, parsed)
                        GLib.idle_add(
                            self.chk_admin_sig_row.set_subtitle,
                            GLib.markup_escape_text(
                                f"✅ Admin-Signatur akzeptiert ({u_cnt} Nutzer, {d_cnt} Geräte, Key v{parsed.get('current_key_version', 1)})"
                            ),
                        )
                    except Exception:
                        GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("✅ Admin-Signatur akzeptiert!"))
                    ok_cnt += 1
                else:
                    warn_info = classify_cli_http_warning(out_a)
                    err_txt = f"❌ {warn_info[1]}" if warn_info else "❌ Admin-Signatur abgelehnt — bitte in Schritt 2C „Senden“ ausführen"
                    GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text(err_txt))
                    fail_cnt += 1
            else:
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Noch kein lokaler Admin-Schlüssel (Schritt 1 ausführen)"))

            summary = f"Prüfung fertig: {ok_cnt} OK" + (f", {fail_cnt} Fehler" if fail_cnt else " (alles grün!)")
            GLib.idle_add(self.api_check_expander.set_subtitle, GLib.markup_escape_text(summary))
            if hasattr(self, "step6_diag_row"):
                GLib.idle_add(self.step6_diag_row.set_subtitle, GLib.markup_escape_text(summary))
            return fail_cnt == 0, summary

        self._run_background("Alle APIs & Verbindungen prüfen", task)
