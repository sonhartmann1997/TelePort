"""TelePort Setup Studio — SetupActionsMixin: Autofill, path/entry callbacks, keygen/backup/restore, Cloudflare/D1/KV/secrets/deploy, GitHub APK, and API checks."""

import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gdk, Gio, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    MAX_AUTO_DETECTED_CHANNELS,
    NON_SECRET_CONFIG_VAULT_KEYS,
    build_storage_channels_insert_ignore_sql,
    detect_android_apk_version,
    detect_catalog_ndjson_path,
    extract_json_array_from_output,
    extract_json_object_from_output,
    extract_kv_namespace_id_from_output,
    extract_table_columns_from_create_sql,
    extract_telegram_bot_token,
    extract_telegram_bot_tokens,
    extract_tmdb_jwt_bearer,
    extract_workers_dev_url_from_output,
    fetch_telegram_bot_updates_chats,
    fetch_telegram_bot_username,
    gh_binary,
    inspect_local_delta_state,
    is_valid_github_repo,
    is_valid_telegram_bot_token,
    load_vault_secrets_0600,
    merge_bot_usernames_csv,
    normalize_github_repo,
    parse_add_column_statement,
    read_project_settings,
    redact_sensitive_log_text,
    sanitize_channel_ids_input,
    sanitize_delivery_bot_tokens_input,
    save_config,
    save_vault_secrets_0600,
    scan_channel_ids_from_catalog,
    sync_wrangler_d1_id,
    sync_wrangler_github_apk_vars,
    sync_wrangler_kv_id,
    sync_wrangler_vars,
    validate_admin_ids_csv,
    validate_allowed_origins_csv,
    validate_https_url,
)

from studio_modules.helpers_diagnostics import (
    REQUIRED_GITHUB_APK_SECRETS,
    classify_cli_http_warning,
    detect_local_auth_hints,
    device_status_bucket,
    is_d1_daily_write_quota_output,
    is_worker_not_deployed_yet_error,
    parse_gh_auth_status_output,
    parse_gh_secret_names_output,
    parse_wrangler_whoami_output,
    pick_best_teleport_github_repo,
    translate_teleport_cli_error,
)

class SetupActionsMixin:
    def _on_pack_seasons_manual_changed(self, _row: Adw.SwitchRow, _pspec: object) -> None:
        if not getattr(self, "_programmatic_pack_seasons_update", False):
            self._pack_seasons_user_modified = True

    def _set_pack_seasons_programmatic(self, active: bool) -> None:
        if not hasattr(self, "pack_seasons_switch"):
            return
        self._programmatic_pack_seasons_update = True
        try:
            if bool(self.pack_seasons_switch.get_active()) != bool(active):
                self.pack_seasons_switch.set_active(bool(active))
        finally:
            self._programmatic_pack_seasons_update = False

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
            k_txt = "⚪ Noch nicht erstellt — bitte unter „Einrichtung: Schlüssel“ anlegen"
        self.overview_keys_row.set_subtitle(k_txt)
        self.keys_status_row.set_subtitle(k_txt)

        self.overview_backup_row.set_subtitle(
            "✅ Verschlüsseltes Backup vorhanden" if has_vault_bkp else "⚠️ Noch kein Backup — bitte unter „Einrichtung: Schlüssel“ sichern!"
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
                    GLib.markup_escape_text(f"✅ Rettungsschlüssel aktiv ({esc_pub_txt[:18]}…)")
                )
            else:
                self.escrow_key_row.set_subtitle(
                    GLib.markup_escape_text("⚪ Noch nicht erstellt — per Klick auf „Initialisieren / Prüfen“ lokal anlegen")
                )

        proj = read_project_settings(repo_dir)
        self._proj_info = proj
        repo_path = Path(repo_dir) if repo_dir else Path("")
        repo_no_git_warn = bool(
            repo_dir
            and (repo_path / "package.json").is_file()
            and not (repo_path / ".git").exists()
        )
        if hasattr(self, "repo_dir_row"):
            if repo_no_git_warn:
                self.repo_dir_row.set_tooltip_text(
                    "Hinweis: Dieser Projekt-Ordner enthält kein .git-Verzeichnis (z. B. ZIP-Download). "
                    "Lokale Builds funktionieren, GitHub-Repo wird aber nicht automatisch aus .git erkannt."
                )
            else:
                self.repo_dir_row.set_tooltip_text("Projekt-Ordner deiner lokalen TelePort-Installation")

        if proj["db_name"]:
            if cur_db and cur_db != proj["db_name"]:
                db_msg = f"⚠️ Achtung: Eingestellt ist „{cur_db}“, im Projekt ist aber „{proj['db_name']}“ hinterlegt"
            else:
                db_msg = f"✅ Verbunden mit „{proj['db_name']}“"
        else:
            db_msg = f"Aktuell gewählt: „{cur_db or 'nicht eingestellt'}“"
        overview_db_msg = f"{db_msg} · ⚠️ Kein .git-Ordner" if repo_no_git_warn else db_msg
        self.overview_db_row.set_subtitle(GLib.markup_escape_text(overview_db_msg))
        self.import_target_row.set_subtitle(GLib.markup_escape_text(db_msg))

        st_info = inspect_local_delta_state(str(self.cfg.get("state_file", "")))
        cnt = int(st_info.get("entry_count") or 0)
        has_delta = cnt > 0
        if st_info.get("pack_seasons") is not None and not getattr(self, "_pack_seasons_user_modified", False):
            self._set_pack_seasons_programmatic(bool(st_info["pack_seasons"]))
        if has_delta:
            allow_note = (
                ""
                if st_info.get("zk_allowlist_synced")
                else " · einmalige Allowlist-Absicherung beim nächsten Lauf"
            )
            pack_note = (
                " · Staffeln gebündelt"
                if st_info.get("pack_seasons") is True
                else (" · Einzel-Folgen-Modus" if st_info.get("pack_seasons") is False else "")
            )
            d_msg = (
                f"✅ {cnt:,} Einträge bereits bekannt — bei Updates werden nur Änderungen hochgeladen"
                f"{pack_note}{allow_note}"
            ).replace(",", ".")
        elif st_info.get("exists"):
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
            bot_msg = "⚠️ Teilweise ausgefüllt — bitte unter „Einrichtung: Server & Bot“ prüfen"
        else:
            bot_msg = "⚪ Noch nicht lokal gespeichert — unter „Einrichtung: Server & Bot“ eintragen"
        self.overview_bot_row.set_subtitle(GLib.markup_escape_text(bot_msg))

        # Auto-fill local catalog file (.ndjson/.db/.json/.csv) via unified detector
        if not self.import_input_row.get_text().strip():
            detected_cat = detect_catalog_ndjson_path(str(self.cfg.get("import_input_file", "") or ""), repo_dir)
            if detected_cat:
                self.import_input_row.set_text(detected_cat)

        # Update sidebar live progress subtitles
        self._sidebar_rows["keys"].set_subtitle(GLib.markup_escape_text("✅ Bereit" if (has_priv and has_app and has_vault_bkp) else "⚠️ Offen"))
        self._update_cloudflare_sidebar_badge(proj)
        self._update_github_sidebar_badge()
        self._sidebar_rows["import"].set_subtitle(GLib.markup_escape_text("✅ Synchron" if has_delta else "⚪ Bereit"))
        self._refresh_github_secrets_status_ui()
        self._refresh_overview_accounts_row()
        self._refresh_start_page_mode()
        self._validate_all_setup_entries()
        self._refresh_offline_vault_summary_only()
        self._refresh_start_live_ampel()

    def _refresh_start_page_mode(self) -> None:
        """Shows a calm fresh-setup card when worker_url or keys are missing, and updates the waiting-devices badge."""
        vault_dir = self.vault_dir_row.get_text().strip() if hasattr(self, "vault_dir_row") else ""
        vault_path = Path(vault_dir) if vault_dir else Path("")
        has_priv = (vault_path / "admin_ed25519_private.key").is_file()
        has_app = (vault_path / "live_app_key.key").is_file()
        worker_url = (
            self.cf_worker_url_row.get_text().strip()
            if hasattr(self, "cf_worker_url_row")
            else str(self.cfg.get("worker_url") or "").strip()
        )
        has_worker = worker_url.startswith("https://")
        is_fresh = (not has_worker) or (not has_priv) or (not has_app)

        if hasattr(self, "grp_fresh_setup") and hasattr(self, "grp_daily"):
            self.grp_fresh_setup.set_visible(is_fresh)
            self.grp_daily.set_visible(not is_fresh)
            if is_fresh and hasattr(self, "fresh_setup_row"):
                if not has_priv or not has_app:
                    self._fresh_setup_target_step = "keys"
                    self.fresh_setup_row.set_title(GLib.markup_escape_text("Ersteinrichtung starten"))
                    self.fresh_setup_row.set_subtitle(
                        GLib.markup_escape_text("Eigene Verschlüsselungs-Schlüssel lokal erstellen")
                    )
                    self.fresh_setup_btn.set_label("Schlüssel erstellen →")
                else:
                    self._fresh_setup_target_step = "cloudflare"
                    cf_info = getattr(self, "_last_cf_auth_info", None)
                    cf_logged = isinstance(cf_info, dict) and bool(cf_info.get("logged_in"))
                    self.fresh_setup_row.set_title(GLib.markup_escape_text("Server & Bot verbinden"))
                    self.fresh_setup_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Schlüssel & Cloudflare-Login sind bereit — 1 Klick richtet Server & Bot komplett ein"
                            if cf_logged
                            else "Schlüssel sind bereit — weiter mit „Einrichtung: Server & Bot“"
                        )
                    )
                    self.fresh_setup_btn.set_label("Server & Bot öffnen →")

        # Update b_q_grant sensitivity & waiting counter badge
        if hasattr(self, "start_grant_btn") and hasattr(self, "start_grant_badge"):
            dir_data = self._last_directory_data if isinstance(getattr(self, "_last_directory_data", None), dict) else None
            ready_waiting_cnt = 0
            total_waiting_cnt = 0
            if dir_data is not None:
                users = dir_data.get("users") or []
                all_devs = [
                    d
                    for u in users
                    if isinstance(u, dict)
                    for d in (u.get("devices") or [])
                    if isinstance(d, dict)
                ]
                for d in all_devs:
                    if device_status_bucket(d) == "waiting":
                        total_waiting_cnt += 1
                        if bool(d.get("ready_for_key_grant")):
                            ready_waiting_cnt += 1
            if ready_waiting_cnt > 0:
                self.start_grant_btn.set_sensitive(True)
                self.start_grant_btn.add_css_class("suggested-action")
                self._update_status_pill(self.start_grant_badge, f"{ready_waiting_cnt} bereit", "tp-pill-waiting")
                self.start_grant_row.set_subtitle(
                    GLib.markup_escape_text(
                        f"{ready_waiting_cnt} neues Gerät wartet auf Schlüssel-Freigabe"
                        if ready_waiting_cnt == 1
                        else f"{ready_waiting_cnt} neue Geräte warten auf Schlüssel-Freigabe"
                    )
                )
            else:
                self.start_grant_btn.set_sensitive(False)
                self.start_grant_btn.remove_css_class("suggested-action")
                if total_waiting_cnt > 0:
                    self._update_status_pill(self.start_grant_badge, f"{total_waiting_cnt} offen", "tp-pill-neutral")
                    self.start_grant_row.set_subtitle(
                        GLib.markup_escape_text("Geräte koppeln noch — Freigabe wird automatisch aktiv sobald bereit")
                    )
                else:
                    self._update_status_pill(self.start_grant_badge, "0 wartend", "tp-pill-neutral")
                    self.start_grant_row.set_subtitle(
                        GLib.markup_escape_text("Aktuell warten keine neuen Geräte auf Schlüssel")
                    )

    def _validate_all_setup_entries(self) -> None:
        """Runs inline error/success validation across all key setup inputs."""
        if hasattr(self, "admin_ids_row"):
            val = self.admin_ids_row.get_text().strip()
            if not val:
                self._set_entry_validation_state(self.admin_ids_row, "neutral")
            else:
                ok_id, tip_id = validate_admin_ids_csv(val)
                self._set_entry_validation_state(self.admin_ids_row, "success" if ok_id else "error", tip_id)

        self._validate_step2_urls()

        if hasattr(self, "r2_public_url_row"):
            has_r2_bkt = bool(hasattr(self, "r2_bucket_row") and self.r2_bucket_row.get_text().strip())
            r2_url_val = self.r2_public_url_row.get_text().strip()
            ok_r2, tip_r2 = validate_https_url(r2_url_val, required=has_r2_bkt)
            if has_r2_bkt and not r2_url_val:
                tip_r2 = "R2-Bucket gesetzt, aber öffentliche https://-URL fehlt — Apps können den Snapshot sonst nicht laden!"
            self._set_entry_validation_state(
                self.r2_public_url_row,
                "neutral" if ok_r2 is None else ("success" if ok_r2 else "error"),
                tip_r2,
            )

        if hasattr(self, "github_repo_row"):
            gh_val = self.github_repo_row.get_text().strip()
            if not gh_val:
                self._set_entry_validation_state(self.github_repo_row, "neutral")
            elif is_valid_github_repo(gh_val):
                self._set_entry_validation_state(self.github_repo_row, "success", f"Gültiges GitHub-Projekt: {gh_val}")
            else:
                self._set_entry_validation_state(
                    self.github_repo_row,
                    "error",
                    "Format: owner/repo (z. B. meinname/TelePort oder GitHub-URL einfügen)",
                )
            if hasattr(self, "gh_actions_btn"):
                self.gh_actions_btn.set_visible(is_valid_github_repo(gh_val))

        if hasattr(self, "repo_dir_row"):
            rdir = self.repo_dir_row.get_text().strip()
            if not rdir:
                self._set_entry_validation_state(self.repo_dir_row, "error", "Bitte den TelePort Projekt-Ordner auswählen")
            elif (Path(rdir) / "package.json").is_file():
                self._set_entry_validation_state(self.repo_dir_row, "success", "TelePort Projekt-Ordner erkannt")
            else:
                self._set_entry_validation_state(
                    self.repo_dir_row, "error", "In diesem Ordner fehlt package.json — bitte TelePort-Projekt wählen"
                )

        if hasattr(self, "vault_dir_row"):
            vdir = self.vault_dir_row.get_text().strip()
            vpath = Path(vdir) if vdir else Path("")
            if not vdir:
                self._set_entry_validation_state(self.vault_dir_row, "error", "Bitte einen Tresor-Ordner angeben")
            elif vpath.is_dir() or (vpath.parent != vpath and vpath.parent.is_dir()):
                self._set_entry_validation_state(self.vault_dir_row, "success", "Tresor-Ordner bereit")
            else:
                self._set_entry_validation_state(self.vault_dir_row, "error", "Übergeordneter Ordner existiert nicht")

        if hasattr(self, "import_input_row"):
            imp = self.import_input_row.get_text().strip()
            if not imp:
                self._set_entry_validation_state(self.import_input_row, "neutral")
            elif os.path.isfile(imp):
                self._set_entry_validation_state(self.import_input_row, "success", f"Katalog-Datei gefunden: {Path(imp).name}")
            else:
                self._set_entry_validation_state(self.import_input_row, "error", "Datei wurde nicht gefunden — bitte Pfad prüfen")

        for ch_attr, is_multi in (
            ("storage_channels_row", True),
            ("source_group_row", False),
            ("harvest_cache_row", False),
            ("beacon_chat_row", False),
        ):
            if hasattr(self, ch_attr):
                self._validate_channel_row_visual(getattr(self, ch_attr), multi=is_multi)

    def _validate_step2_urls(self) -> None:
        if hasattr(self, "cf_worker_url_row"):
            ok_w, tip_w = validate_https_url(self.cf_worker_url_row.get_text().strip(), required=False)
            self._set_entry_validation_state(
                self.cf_worker_url_row,
                "neutral" if ok_w is None else ("success" if ok_w else "error"),
                tip_w,
            )
        if hasattr(self, "allowed_origins_row"):
            ok_o, tip_o = validate_allowed_origins_csv(self.allowed_origins_row.get_text().strip())
            self._set_entry_validation_state(
                self.allowed_origins_row,
                "neutral" if ok_o is None else ("success" if ok_o else "error"),
                tip_o,
            )

    def _validate_channel_row_visual(self, row: Adw.EntryRow, *, multi: bool) -> None:
        raw = row.get_text().strip()
        if not raw:
            self._set_entry_validation_state(row, "neutral")
            return
        _, valid_ids, invalid_tokens = sanitize_channel_ids_input(raw, multi=multi)
        if invalid_tokens:
            has_bare_pos = any(re.fullmatch(r"\d{5,20}", t) for t in invalid_tokens)
            if has_bare_pos:
                tip = (
                    "Positive Zahl erkannt — zum Schutz vor Verwechslung mit deiner User-ID wird sie nicht blind mit -100 ergänzt. "
                    "Bitte vollständige Kanal-ID (-100…) oder t.me/c/…-Link nutzen."
                )
            else:
                tip = "Ungültige Kanal-ID — Format: -100… oder t.me/c/…-Link"
            self._set_entry_validation_state(row, "error", tip)
        elif valid_ids:
            self._set_entry_validation_state(row, "success", f"{len(valid_ids)} gültige Kanal-ID(s)")
        else:
            self._set_entry_validation_state(row, "neutral")

    def _on_step1_backup_password_changed(self, _row: Adw.PasswordEntryRow) -> None:
        p1 = self.vault_bkp_pass_row.get_text()
        p2 = self.vault_bkp_pass2_row.get_text()
        if not p1:
            self._set_entry_validation_state(self.vault_bkp_pass_row, "neutral", show_icon=False)
            self.vault_bkp_pass_pill.set_visible(False)
        elif len(p1) < 10:
            self._set_entry_validation_state(
                self.vault_bkp_pass_row, "error", f"Noch {10 - len(p1)} Zeichen bis zum Minimum (10)", show_icon=False
            )
            self._update_status_pill(self.vault_bkp_pass_pill, f"{len(p1)}/10", "tp-pill-revoked")
            self.vault_bkp_pass_pill.set_visible(True)
        else:
            self._set_entry_validation_state(self.vault_bkp_pass_row, "success", "Passwortlänge ausreichend (≥ 10)", show_icon=False)
            self._update_status_pill(self.vault_bkp_pass_pill, "✓ ≥10", "tp-pill-active")
            self.vault_bkp_pass_pill.set_visible(True)

        if not p2:
            self._set_entry_validation_state(self.vault_bkp_pass2_row, "neutral", show_icon=False)
            self.vault_bkp_pass2_pill.set_visible(False)
        elif p2 != p1:
            self._set_entry_validation_state(self.vault_bkp_pass2_row, "error", "Passwörter stimmen nicht überein", show_icon=False)
            self._update_status_pill(self.vault_bkp_pass2_pill, "Weicht ab", "tp-pill-revoked")
            self.vault_bkp_pass2_pill.set_visible(True)
        elif len(p1) >= 10:
            self._set_entry_validation_state(self.vault_bkp_pass2_row, "success", "Passwörter stimmen überein", show_icon=False)
            self._update_status_pill(self.vault_bkp_pass2_pill, "✓ Passt", "tp-pill-active")
            self.vault_bkp_pass2_pill.set_visible(True)
        else:
            self._set_entry_validation_state(self.vault_bkp_pass2_row, "error", "Mindestens 10 Zeichen nötig", show_icon=False)
            self._update_status_pill(self.vault_bkp_pass2_pill, "Zu kurz", "tp-pill-waiting")
            self.vault_bkp_pass2_pill.set_visible(True)

    def _on_r2_public_url_entry_changed(self, _row: Adw.EntryRow) -> None:
        self._on_r2_config_changed()
        ok_r2, tip_r2 = validate_https_url(self.r2_public_url_row.get_text().strip(), required=False)
        self._set_entry_validation_state(
            self.r2_public_url_row,
            "neutral" if ok_r2 is None else ("success" if ok_r2 else "error"),
            tip_r2,
        )

    def _on_pow_diff_changed(self, row: Adw.SpinRow, _pspec: object) -> None:
        val = str(max(8, min(24, int(row.get_value()))))
        self.cfg["pairing_pow_difficulty"] = val
        self._schedule_debounced_config_save("pairing_pow_difficulty", delay_ms=300)

    def _on_admin_ids_changed(self, row: Adw.EntryRow) -> None:
        val = row.get_text().strip()
        if not val:
            self._set_entry_validation_state(row, "neutral")
            return
        ok_id, tip_id = validate_admin_ids_csv(val)
        self._set_entry_validation_state(row, "success" if ok_id else "error", tip_id)

    def _replace_row_text_safe(self, row: Gtk.Editable, new_text: str) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard is None:
            guard = set()
            self._sanitizing_widgets = guard
        wid = id(row)
        if wid in guard:
            return
        guard.add(wid)
        try:
            row.set_text(new_text)
        finally:
            guard.discard(wid)

    def _on_bot_token_changed(self, row: Adw.PasswordEntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        raw = row.get_text()
        extracted = extract_telegram_bot_token(raw)
        if extracted and extracted != raw:
            was_prose = len(raw.strip()) - len(extracted) > 4
            self._replace_row_text_safe(row, extracted)
            if was_prose and not getattr(self, "_loading_from_vault", False):
                self.show_toast("Bot-Token automatisch aus @BotFather-Nachricht extrahiert!")
            raw = extracted

        tok = raw.strip()
        old_tid = getattr(self, "_bot_getme_debounce_id", None)
        if old_tid is not None:
            try:
                GLib.source_remove(old_tid)
            except Exception:
                pass
            self._bot_getme_debounce_id = None

        gen = getattr(self, "_bot_getme_gen", 0) + 1
        self._bot_getme_gen = gen

        if not tok:
            self.bot_token_status_pill.set_visible(False)
            self._set_entry_validation_state(row, "neutral", show_icon=False)
            return

        if not is_valid_telegram_bot_token(tok):
            self._update_status_pill(self.bot_token_status_pill, "Format prüfen", "tp-pill-revoked")
            self.bot_token_status_pill.set_visible(True)
            self._set_entry_validation_state(row, "error", "Bot-Token hat das Format 123456789:ABCdef…", show_icon=False)
            return

        if tok == getattr(self, "_last_verified_bot_token", "") and getattr(self, "_last_verified_bot_username", ""):
            uname = str(self._last_verified_bot_username)
            self._update_status_pill(self.bot_token_status_pill, f"✓ @{uname}", "tp-pill-active")
            self.bot_token_status_pill.set_visible(True)
            self._set_entry_validation_state(row, "success", f"Bot verifiziert: @{uname}", show_icon=False)
            return

        self._update_status_pill(self.bot_token_status_pill, "Prüfe…", "tp-pill-neutral")
        self.bot_token_status_pill.set_visible(True)
        self._set_entry_validation_state(row, "neutral", show_icon=False)

        def _kick_getme() -> bool:
            self._bot_getme_debounce_id = None
            if getattr(self, "_bot_getme_gen", 0) != gen:
                return False

            def _bg() -> None:
                uname = fetch_telegram_bot_username(tok)

                def _apply() -> bool:
                    if getattr(self, "_bot_getme_gen", 0) != gen:
                        return False
                    if self.bot_token_row.get_text().strip() != tok:
                        return False
                    if uname:
                        prev_tok = str(getattr(self, "_last_bot_token_for_username", "") or "")
                        self._last_verified_bot_token = tok
                        self._last_verified_bot_username = uname
                        self._update_status_pill(self.bot_token_status_pill, f"✓ @{uname}", "tp-pill-active")
                        self.bot_token_status_pill.set_visible(True)
                        self._set_entry_validation_state(
                            self.bot_token_row, "success", f"Telegram getMe OK: @{uname}", show_icon=False
                        )
                        cur_uname = self.bot_username_row.get_text().strip().lstrip("@")
                        token_changed = bool(prev_tok and prev_tok != tok)
                        if not cur_uname or token_changed:
                            if cur_uname != uname:
                                self.bot_username_row.set_text(uname)
                        self._last_bot_token_for_username = tok
                    else:
                        self._update_status_pill(self.bot_token_status_pill, "✗ Ungültig", "tp-pill-revoked")
                        self.bot_token_status_pill.set_visible(True)
                        self._set_entry_validation_state(
                            self.bot_token_row,
                            "error",
                            "Telegram lehnt diesen Bot-Token ab (oder keine Internetverbindung)",
                            show_icon=False,
                        )
                    return False

                GLib.idle_add(_apply)

            threading.Thread(target=_bg, daemon=True).start()
            return False

        self._bot_getme_debounce_id = GLib.timeout_add(500, _kick_getme)

    def _on_auth_bot_token_changed(self, row: Adw.PasswordEntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        raw = row.get_text()
        extracted = extract_telegram_bot_token(raw)
        if extracted and extracted != raw:
            was_prose = len(raw.strip()) - len(extracted) > 4
            self._replace_row_text_safe(row, extracted)
            if was_prose and not getattr(self, "_loading_from_vault", False):
                self.show_toast("Auth-Bot-Token automatisch bereinigt!")
            raw = extracted
        tok = raw.strip()
        if not tok:
            self._set_entry_validation_state(row, "neutral")
        elif is_valid_telegram_bot_token(tok):
            self._set_entry_validation_state(row, "success", "Gültiges Bot-Token-Format")
        else:
            self._set_entry_validation_state(row, "error", "Bot-Token hat das Format 123456789:ABCdef…")

    def _on_delivery_tokens_changed(self, row: Adw.PasswordEntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        raw = row.get_text()
        cleaned = sanitize_delivery_bot_tokens_input(raw)
        if cleaned is not None:
            self._replace_row_text_safe(row, cleaned)
            if not getattr(self, "_loading_from_vault", False):
                self.show_toast("Delivery-Bot-Tokens automatisch bereinigt!")
            raw = cleaned

        tokens = extract_telegram_bot_tokens(raw)
        old_tid = getattr(self, "_delivery_getme_debounce_id", None)
        if old_tid is not None:
            try:
                GLib.source_remove(old_tid)
            except Exception:
                pass
            self._delivery_getme_debounce_id = None

        gen = getattr(self, "_delivery_getme_gen", 0) + 1
        self._delivery_getme_gen = gen

        if not raw.strip():
            self.delivery_tokens_status_pill.set_visible(False)
            self._set_entry_validation_state(row, "neutral", show_icon=False)
            return

        if not tokens:
            self._update_status_pill(self.delivery_tokens_status_pill, "Format prüfen", "tp-pill-revoked")
            self.delivery_tokens_status_pill.set_visible(True)
            self._set_entry_validation_state(row, "error", "Kein gültiger Bot-Token erkannt", show_icon=False)
            return

        self._update_status_pill(self.delivery_tokens_status_pill, f"Prüfe {len(tokens)}…", "tp-pill-neutral")
        self.delivery_tokens_status_pill.set_visible(True)
        self._set_entry_validation_state(row, "neutral", show_icon=False)

        def _kick_delivery_getme() -> bool:
            self._delivery_getme_debounce_id = None
            if getattr(self, "_delivery_getme_gen", 0) != gen:
                return False

            def _bg() -> None:
                cache = getattr(self, "_delivery_token_username_cache", None)
                if cache is None:
                    cache = {}
                    self._delivery_token_username_cache = cache
                resolved: List[str] = []
                ok_cnt = 0
                for tok in tokens:
                    if tok in cache:
                        u = cache[tok]
                    else:
                        u = fetch_telegram_bot_username(tok)
                        if u:
                            cache[tok] = u
                    if u:
                        ok_cnt += 1
                        resolved.append(u)

                def _apply() -> bool:
                    if getattr(self, "_delivery_getme_gen", 0) != gen:
                        return False
                    if ok_cnt == len(tokens):
                        self._update_status_pill(self.delivery_tokens_status_pill, f"✓ {ok_cnt}/{len(tokens)} OK", "tp-pill-active")
                        self._set_entry_validation_state(
                            self.delivery_tokens_row, "success", f"Alle {ok_cnt} Delivery-Bots verifiziert", show_icon=False
                        )
                    elif ok_cnt > 0:
                        self._update_status_pill(
                            self.delivery_tokens_status_pill, f"⚠️ {ok_cnt}/{len(tokens)} OK", "tp-pill-waiting"
                        )
                        self._set_entry_validation_state(
                            self.delivery_tokens_row,
                            "error",
                            f"{ok_cnt} von {len(tokens)} Delivery-Bot-Tokens gültig",
                            show_icon=False,
                        )
                    else:
                        self._update_status_pill(self.delivery_tokens_status_pill, "✗ Ungültig", "tp-pill-revoked")
                        self._set_entry_validation_state(
                            self.delivery_tokens_row, "error", "Keiner der Delivery-Bot-Tokens wurde akzeptiert", show_icon=False
                        )
                    self.delivery_tokens_status_pill.set_visible(True)
                    if resolved:
                        existing = self.delivery_usernames_row.get_text().strip()
                        merged = merge_bot_usernames_csv(existing, resolved)
                        if merged != existing:
                            self.delivery_usernames_row.set_text(merged)
                    return False

                GLib.idle_add(_apply)

            threading.Thread(target=_bg, daemon=True).start()
            return False

        self._delivery_getme_debounce_id = GLib.timeout_add(500, _kick_delivery_getme)

    def _on_tmdb_key_changed(self, row: Adw.PasswordEntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        if getattr(self, "_loading_from_vault", False):
            return
        raw = row.get_text().strip()
        jwt_tok = extract_tmdb_jwt_bearer(raw)
        if not jwt_tok:
            return
        cur_bearer = self.tmdb_bearer_row.get_text().strip()
        if not cur_bearer or cur_bearer == jwt_tok:
            pending_v = getattr(self, "_pending_vault_updates", None)
            if isinstance(pending_v, dict):
                pending_v.pop("TMDB_API_KEY", None)
            self._replace_row_text_safe(row, "")
            if cur_bearer != jwt_tok:
                self.tmdb_bearer_row.set_text(jwt_tok)
            self._schedule_debounced_config_save(
                "vault:TMDB_BEARER_TOKEN", delay_ms=300, vault_update=("TMDB_BEARER_TOKEN", jwt_tok)
            )
            self.show_toast("TMDb-Lesetoken (eyJ…) automatisch ins richtige Feld „TMDb Lesetoken“ verschoben!")
        else:
            dlg = Adw.AlertDialog(
                heading="TMDb-Lesetoken (eyJ…) erkannt",
                body="",
            )
            dlg.set_body_use_markup(True)
            dlg.set_body(
                GLib.markup_escape_text(
                    "Du hast ein eyJ…-JWT in das v3-Kurzschlüssel-Feld eingefügt, aber oben steht bereits ein anderes TMDb-Lesetoken. "
                    "Möchtest du das bestehende Lesetoken ersetzen?"
                )
            )
            dlg.add_response("keep", "Bestehendes behalten")
            dlg.add_response("replace", "Nach oben verschieben")
            dlg.set_response_appearance("replace", Adw.ResponseAppearance.SUGGESTED)
            dlg.set_default_response("replace")
            dlg.set_close_response("keep")

            def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
                if resp == "replace":
                    self._replace_row_text_safe(self.tmdb_key_row, "")
                    self.tmdb_bearer_row.set_text(jwt_tok)
                    self.show_toast("TMDb-Lesetoken nach oben verschoben!")

            dlg.connect("response", _on_resp)
            dlg.present(self)

    def _on_channel_entry_changed(self, row: Adw.EntryRow, *, multi: bool, cfg_key: str) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        raw = row.get_text()
        replacement, _valid_ids, _invalid = sanitize_channel_ids_input(raw, multi=multi)
        if replacement is not None and replacement != raw:
            self._replace_row_text_safe(row, replacement)
            self.cfg[cfg_key] = replacement
            if not getattr(self, "_loading_from_vault", False):
                self.show_toast("Telegram-Kanal-Link automatisch auf -100… normalisiert!")
        self._validate_channel_row_visual(row, multi=multi)

    def _on_detect_telegram_id_from_updates(self, mode: str = "admin") -> None:
        """Reads Telegram getUpdates in background, shows candidates in a confirmation dialog, and applies only after click."""
        bot_token = extract_telegram_bot_token(self.bot_token_row.get_text())
        if not bot_token:
            self.show_toast("Bitte zuerst deinen gültigen Bot-Token eingeben (und deinem Bot kurz /start schreiben).")
            return
        self.show_toast("Frage letzte Telegram-Nachrichten an deinen Bot ab…", timeout=2)

        def _bg() -> None:
            data, err = fetch_telegram_bot_updates_chats(bot_token)
            GLib.idle_add(self._present_telegram_updates_detect_dialog, mode, data, err)

        threading.Thread(target=_bg, daemon=True).start()

    def _present_telegram_updates_detect_dialog(
        self,
        mode: str,
        data: Optional[Dict[str, List[Dict[str, str]]]],
        err: Optional[str],
    ) -> bool:
        bot_uname = self.bot_username_row.get_text().strip().lstrip("@")
        bot_hint = f"@{bot_uname}" if bot_uname else "deinem Bot"

        if err == "WEBHOOK_ACTIVE":
            dlg = Adw.AlertDialog(
                heading="Webhook bereits aktiv",
                body="",
            )
            dlg.set_body_use_markup(True)
            dlg.set_body(
                GLib.markup_escape_text(
                    "Telegram erlaubt getUpdates nicht, solange bereits ein Live-Webhook auf diesem Bot aktiv ist. "
                    "Alternativ kannst du deine ID kurz über @userinfobot in Telegram abrufen."
                )
            )
            dlg.add_response("close", "Verstanden")
            dlg.set_close_response("close")
            dlg.present(self)
            return False

        if err or not isinstance(data, dict):
            self.show_toast(f"Erkennung fehlgeschlagen: {err or 'Unbekannter Fehler'}")
            return False

        items = data.get("users", []) if mode == "admin" else data.get("channels", [])
        if not items:
            heading = "Keine /start-Nachricht gefunden" if mode == "admin" else "Kein Kanal oder keine Gruppe erkannt"
            hint = (
                f"Öffne {bot_hint} in Telegram, sende dort einmal „/start“ und klicke anschließend erneut auf „Erkennen“."
                if mode == "admin"
                else f"Füge {bot_hint} als Admin in deinen privaten Film-Kanal hinzu, poste dort kurz eine Test-Nachricht und klicke erneut auf „Erkennen“."
            )
            dlg = Adw.AlertDialog(heading=heading, body="")
            dlg.set_body_use_markup(True)
            dlg.set_body(GLib.markup_escape_text(hint))
            dlg.add_response("close", "OK")
            dlg.set_close_response("close")
            dlg.present(self)
            return False

        top_items = items[:4]
        lines: List[str] = []
        for idx, it in enumerate(top_items, start=1):
            if mode == "admin":
                uname_s = f" (@{it['username']})" if it.get("username") else ""
                lines.append(f"{idx}. {it.get('name', '?')}{uname_s} — ID: {it['id']} ({it.get('note', '')})")
            else:
                lines.append(f"{idx}. {it.get('title', '?')} — ID: {it['id']} ({it.get('type', 'channel')})")

        heading = "Deine Telegram-ID übernehmen?" if mode == "admin" else "Erkannte Kanal-ID übernehmen?"
        intro = (
            "Folgende Telegram-Nutzer haben deinem Bot kürzlich geschrieben:"
            if mode == "admin"
            else "Folgende Kanäle/Gruppen wurden in den letzten Bot-Updates erkannt:"
        )
        body_markup = (
            f"{GLib.markup_escape_text(intro)}\n\n"
            f"<tt>{GLib.markup_escape_text(chr(10).join(lines))}</tt>"
        )
        dlg = Adw.AlertDialog(heading=heading, body="")
        dlg.set_body_use_markup(True)
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        for idx, it in enumerate(top_items):
            lbl = (
                f"ID {it['id']} übernehmen"
                if len(top_items) == 1
                else f"#{idx + 1}: {it['id']}"
            )
            dlg.add_response(f"pick_{idx}", lbl)
        dlg.set_response_appearance("pick_0", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("pick_0")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if not resp.startswith("pick_"):
                return
            try:
                p_idx = int(resp.split("_", 1)[1])
                chosen = top_items[p_idx]
            except Exception:
                return
            chosen_id = str(chosen["id"]).strip()
            if mode == "admin":
                cur_val = self.admin_ids_row.get_text().strip()
                existing_ids = [t.strip() for t in re.split(r"[\s,;]+", cur_val) if t.strip()]
                if chosen_id not in existing_ids:
                    existing_ids.append(chosen_id)
                self.admin_ids_row.set_text(",".join(existing_ids))
                self.show_toast(f"Telegram-ID {chosen_id} übernommen!")
            else:
                cur_val = self.storage_channels_row.get_text().strip()
                existing_chs = [t.strip() for t in re.split(r"[\s,;]+", cur_val) if t.strip()]
                if chosen_id not in existing_chs:
                    existing_chs.append(chosen_id)
                self.storage_channels_row.set_text(",".join(existing_chs))
                if not self.harvest_cache_row.get_text().strip():
                    self.harvest_cache_row.set_text(chosen_id)
                self.show_toast(f"Kanal-ID {chosen_id} übernommen!")

        dlg.connect("response", _on_resp)
        dlg.present(self)
        return False

    def _update_cloudflare_sidebar_badge(self, proj: Optional[Dict[str, str]] = None) -> None:
        row = self._sidebar_rows.get("cloudflare") if hasattr(self, "_sidebar_rows") else None
        if row is None:
            return
        eff_proj = (
            proj
            if isinstance(proj, dict)
            else (self._proj_info if isinstance(getattr(self, "_proj_info", None), dict) else {})
        )
        h_res = (
            self._last_health_check_result
            if isinstance(getattr(self, "_last_health_check_result", None), dict)
            else {}
        )
        d1_res = self._last_d1_stats if isinstance(getattr(self, "_last_d1_stats", None), dict) else {}
        cf_auth = getattr(self, "_last_cf_auth_info", None)
        cf_logged_in = isinstance(cf_auth, dict) and bool(cf_auth.get("logged_in"))
        cf_status = str(cf_auth.get("status") or "") if isinstance(cf_auth, dict) else ""
        live_verified = bool(
            getattr(self, "_cf_live_verified", False)
            or (h_res.get("status") == "ok" and h_res.get("ok", True))
            or (d1_res.get("status") == "ok")
        )
        if live_verified:
            badge_txt = "✅ Verbunden"
        elif cf_logged_in:
            badge_txt = "✅ Angemeldet · Bereit"
        elif cf_status == "expired":
            badge_txt = "⚠️ Login abgelaufen"
        elif eff_proj.get("db_name") or eff_proj.get("found"):
            badge_txt = "Lokales Projekt erkannt"
        else:
            badge_txt = "⚪ Einrichten"
        row.set_subtitle(GLib.markup_escape_text(badge_txt))

    def _update_github_sidebar_badge(self) -> None:
        row = self._sidebar_rows.get("github") if hasattr(self, "_sidebar_rows") else None
        if row is None:
            return
        gh_repo = self.github_repo_row.get_text().strip() if hasattr(self, "github_repo_row") else ""
        gh_info = getattr(self, "_last_gh_auth_info", None)
        gh_st = str(gh_info.get("status") or "") if isinstance(gh_info, dict) else ""
        gh_acct = str(gh_info.get("account") or "") if isinstance(gh_info, dict) else ""
        remote_sec = getattr(self, "_last_gh_remote_secrets", None)
        all_remote_ready = isinstance(remote_sec, list) and all(s in remote_sec for s in REQUIRED_GITHUB_APK_SECRETS)
        if gh_st == "logged_in" and is_valid_github_repo(gh_repo) and all_remote_ready:
            badge_txt = "✅ Bereit zum Bauen"
        elif gh_st == "logged_in" and is_valid_github_repo(gh_repo):
            badge_txt = f"✅ @{gh_acct}" if gh_acct else "✅ Verknüpft"
        elif gh_st == "missing_scopes":
            badge_txt = "⚠️ Rechte fehlen"
        elif gh_st == "logged_in":
            badge_txt = f"🔑 @{gh_acct}" if gh_acct else "🔑 Angemeldet"
        elif gh_st == "expired":
            badge_txt = "⚠️ Login abgelaufen"
        elif is_valid_github_repo(gh_repo):
            badge_txt = "⚪ Login offen" if gh_st == "logged_out" else "✅ Verknüpft"
        else:
            badge_txt = "Optional"
        row.set_subtitle(GLib.markup_escape_text(badge_txt))

    def _refresh_overview_accounts_row(self) -> None:
        if not hasattr(self, "overview_accounts_row"):
            return
        cf_info = getattr(self, "_last_cf_auth_info", None)
        gh_info = getattr(self, "_last_gh_auth_info", None)

        if isinstance(cf_info, dict):
            cf_st = str(cf_info.get("status") or "")
            if cf_st == "logged_in":
                cf_who = str(cf_info.get("email") or "").strip()
                if not cf_who:
                    accs = cf_info.get("accounts") or []
                    cf_who = str(accs[0].get("name") or "") if (accs and isinstance(accs[0], dict)) else ""
                cf_txt = f"Cloudflare: ✅ {cf_who}" if cf_who else "Cloudflare: ✅ Angemeldet"
            elif cf_st == "expired":
                cf_txt = "Cloudflare: ⚠️ Abgelaufen"
            elif cf_st == "missing_cli":
                cf_txt = "Cloudflare: ❌ Wrangler fehlt"
            elif cf_st == "logged_out":
                cf_txt = "Cloudflare: ⚪ Nicht angemeldet"
            elif cf_st == "hint_logged_in":
                cf_txt = "Cloudflare: Prüft Sitzung…"
            else:
                cf_txt = "Cloudflare: Prüft…"
        else:
            cf_txt = "Cloudflare: Prüft…"

        if isinstance(gh_info, dict):
            gh_st = str(gh_info.get("status") or "")
            gh_acc = str(gh_info.get("account") or "").strip()
            if gh_st == "logged_in":
                gh_txt = f"GitHub: ✅ @{gh_acc}" if gh_acc else "GitHub: ✅ Angemeldet"
            elif gh_st == "missing_scopes":
                gh_txt = f"GitHub: ⚠️ @{gh_acc} (Rechte fehlen)" if gh_acc else "GitHub: ⚠️ Rechte fehlen"
            elif gh_st == "expired":
                gh_txt = "GitHub: ⚠️ Abgelaufen"
            elif gh_st == "missing_cli":
                gh_txt = "GitHub: ⚪ gh nicht installiert"
            elif gh_st == "logged_out":
                gh_txt = "GitHub: ⚪ Nicht angemeldet"
            elif gh_st == "hint_logged_in":
                gh_txt = f"GitHub: Prüft (@{gh_acc})…" if gh_acc else "GitHub: Prüft Sitzung…"
            else:
                gh_txt = "GitHub: Prüft…"
        else:
            gh_txt = "GitHub: Prüft…"

        self.overview_accounts_row.set_subtitle(GLib.markup_escape_text(f"{cf_txt} · {gh_txt}"))

        def _style_chip(btn: Optional[Gtk.Button], label: str, cls: str, tip: str) -> None:
            if btn is None:
                return
            btn.set_label(label)
            for c in ("tp-cloud-chip-ok", "tp-cloud-chip-warn", "tp-cloud-chip-muted"):
                btn.remove_css_class(c)
            btn.add_css_class(cls)
            btn.set_tooltip_text(tip)

        if hasattr(self, "sidebar_cf_chip"):
            cf_st_c = str(cf_info.get("status") or "") if isinstance(cf_info, dict) else ""
            if cf_st_c == "logged_in":
                cf_multi = bool(cf_info.get("multi_account")) if isinstance(cf_info, dict) else False
                _style_chip(
                    self.sidebar_cf_chip,
                    "CF !" if cf_multi else "CF ✓",
                    "tp-cloud-chip-warn" if cf_multi else "tp-cloud-chip-ok",
                    f"{cf_txt} — klicken zum Öffnen",
                )
            elif cf_st_c in ("expired", "missing_cli"):
                _style_chip(self.sidebar_cf_chip, "CF !", "tp-cloud-chip-warn", f"{cf_txt} — klicken zum Beheben")
            elif cf_st_c == "logged_out":
                _style_chip(self.sidebar_cf_chip, "CF ○", "tp-cloud-chip-muted", f"{cf_txt} — klicken zum Anmelden")
            else:
                _style_chip(self.sidebar_cf_chip, "CF …", "tp-cloud-chip-muted", f"{cf_txt}")

        if hasattr(self, "sidebar_gh_chip"):
            gh_st_c = str(gh_info.get("status") or "") if isinstance(gh_info, dict) else ""
            if gh_st_c == "logged_in":
                _style_chip(self.sidebar_gh_chip, "GH ✓", "tp-cloud-chip-ok", f"{gh_txt} — klicken zum Öffnen")
            elif gh_st_c in ("missing_scopes", "expired"):
                _style_chip(self.sidebar_gh_chip, "GH !", "tp-cloud-chip-warn", f"{gh_txt} — klicken zum Prüfen")
            elif gh_st_c in ("logged_out", "missing_cli"):
                _style_chip(self.sidebar_gh_chip, "GH ○", "tp-cloud-chip-muted", f"{gh_txt} — klicken zum Öffnen")
            else:
                _style_chip(self.sidebar_gh_chip, "GH …", "tp-cloud-chip-muted", f"{gh_txt}")

    def _apply_local_auth_hints_sync(self) -> None:
        """Applies instant (<1ms, non-secret) local session hints at startup before background CLI verification finishes."""
        try:
            hints = detect_local_auth_hints()
        except Exception:
            return
        cf_h = hints.get("cloudflare") if isinstance(hints.get("cloudflare"), dict) else {}
        gh_h = hints.get("github") if isinstance(hints.get("github"), dict) else {}
        if getattr(self, "_last_cf_auth_info", None) is None:
            h_state = str(cf_h.get("hint") or "none")
            if h_state == "likely_logged_in":
                self._last_cf_auth_info = {"status": "hint_logged_in", "logged_in": False, "auth_mode": str(cf_h.get("auth_mode") or "")}
                if hasattr(self, "cf_auth_row"):
                    self.cf_auth_row.set_subtitle(GLib.markup_escape_text("Lokale Cloudflare-Sitzung erkannt — prüfe live…"))
                    self._update_status_pill(self.cf_auth_pill, "Prüft…", "tp-pill-neutral")
            elif h_state == "likely_expired":
                self._last_cf_auth_info = {"status": "expired", "logged_in": False}
                self._apply_cloudflare_auth_ui(self._last_cf_auth_info)
        if getattr(self, "_last_gh_auth_info", None) is None:
            h_gh = str(gh_h.get("hint") or "none")
            if h_gh == "likely_logged_in":
                acc_hint = str(gh_h.get("account") or "")
                self._last_gh_auth_info = {"status": "hint_logged_in", "logged_in": False, "account": acc_hint}
                if hasattr(self, "gh_status_row"):
                    who = f" (@{acc_hint})" if acc_hint else ""
                    self.gh_status_row.set_subtitle(GLib.markup_escape_text(f"Lokale GitHub-Sitzung erkannt{who} — prüfe live…"))
                    self._update_status_pill(self.gh_status_pill, "Prüft…", "tp-pill-neutral")
        self._refresh_overview_accounts_row()

    def _schedule_startup_cloud_auth_checks(self) -> bool:
        self._refresh_all_cloud_auth_statuses(force=False)
        return False

    def _refresh_all_cloud_auth_statuses(self, force: bool = False) -> None:
        self._refresh_cloudflare_auth_status(force=force)
        self._refresh_github_step_status(force=force)
        if force:
            self.show_toast("Prüfe Cloudflare- & GitHub-Anmeldung…", timeout=2)

    def _apply_cloudflare_auth_ui(self, info: dict) -> bool:
        """Updates Step 2 Row A, 1-click button framing, sidebar badge, and overview row from parsed wrangler whoami."""
        self._last_cf_auth_info = dict(info) if isinstance(info, dict) else {}
        st = str(self._last_cf_auth_info.get("status") or "")
        logged_in = bool(self._last_cf_auth_info.get("logged_in"))
        email = str(self._last_cf_auth_info.get("email") or "").strip()
        auth_mode = str(self._last_cf_auth_info.get("auth_mode") or "").strip()
        accounts = self._last_cf_auth_info.get("accounts") or []
        multi_acc = bool(self._last_cf_auth_info.get("multi_account"))

        if hasattr(self, "cf_auth_row") and hasattr(self, "cf_auth_pill") and hasattr(self, "cf_auth_login_btn"):
            if logged_in:
                acc_names = [str(a.get("name") or "").strip() for a in accounts if isinstance(a, dict) and a.get("name")]
                who_parts: List[str] = []
                if email:
                    who_parts.append(f"als {email}")
                elif auth_mode == "api_token":
                    who_parts.append("per API-Token")
                if len(acc_names) == 1:
                    who_parts.append(f"Konto: {acc_names[0]}")
                elif len(acc_names) > 1:
                    who_parts.append(f"⚠️ {len(acc_names)} Konten erkannt ({', '.join(acc_names[:2])})")
                sub = "✅ Angemeldet" + (f" ({' · '.join(who_parts)})" if who_parts else "")
                self.cf_auth_row.set_subtitle(GLib.markup_escape_text(sub))
                self._update_status_pill(
                    self.cf_auth_pill,
                    "⚠️ Mehrere Konten" if multi_acc else "Angemeldet",
                    "tp-pill-waiting" if multi_acc else "tp-pill-active",
                )
                self.cf_auth_login_btn.set_label("Konto wechseln")
                self.cf_auth_login_btn.remove_css_class("suggested-action")
                self.cf_auth_login_btn.add_css_class("flat")
            elif st == "expired":
                self.cf_auth_row.set_subtitle(
                    GLib.markup_escape_text("⚠️ Anmeldung abgelaufen — klicke „Neu anmelden“ (öffnet Browser)")
                )
                self._update_status_pill(self.cf_auth_pill, "Abgelaufen", "tp-pill-waiting")
                self.cf_auth_login_btn.set_label("Neu anmelden")
                self.cf_auth_login_btn.remove_css_class("flat")
                self.cf_auth_login_btn.add_css_class("suggested-action")
            elif st == "missing_cli":
                self.cf_auth_row.set_subtitle(
                    GLib.markup_escape_text("❌ Node.js / Wrangler CLI nicht gefunden — bitte Node.js & npm install prüfen")
                )
                self._update_status_pill(self.cf_auth_pill, "Fehlt", "tp-pill-revoked")
                self.cf_auth_login_btn.set_label("Anmelden")
                self.cf_auth_login_btn.remove_css_class("suggested-action")
                self.cf_auth_login_btn.remove_css_class("flat")
            else:
                self.cf_auth_row.set_subtitle(
                    GLib.markup_escape_text(
                        "⚪ Noch nicht angemeldet — klicke „Anmelden“ oder direkt auf „Alles automatisch einrichten“"
                    )
                )
                self._update_status_pill(self.cf_auth_pill, "Nicht angemeldet", "tp-pill-neutral")
                self.cf_auth_login_btn.set_label("Anmelden")
                self.cf_auth_login_btn.remove_css_class("flat")
                self.cf_auth_login_btn.add_css_class("suggested-action")

        if hasattr(self, "cf_auto_setup_row") and hasattr(self, "btn_cf_setup_all"):
            if logged_in:
                self.cf_auto_setup_row.set_title(GLib.markup_escape_text("Empfohlen: Alles automatisch einrichten (B–F)"))
                self.cf_auto_setup_row.set_subtitle(
                    GLib.markup_escape_text(
                        "Cloudflare-Anmeldung ist aktiv — prüft Datenbank & Speicher, sendet Zugangsdaten, startet Server & Bot"
                    )
                )
                self.btn_cf_setup_all.set_label("Alles automatisch einrichten (B–F)")
            else:
                self.cf_auto_setup_row.set_title(GLib.markup_escape_text("Empfohlen: Alles automatisch einrichten (A–F)"))
                self.cf_auto_setup_row.set_subtitle(
                    GLib.markup_escape_text(
                        "Meldet dich zuerst automatisch im Browser bei Cloudflare an und richtet dann alles (B–F) am Stück ein"
                    )
                )
                self.btn_cf_setup_all.set_label("Alles automatisch einrichten (A–F)")

        self._update_cloudflare_sidebar_badge()
        self._refresh_overview_accounts_row()
        self._refresh_start_page_mode()
        return False

    def _refresh_cloudflare_auth_status(self, force: bool = False) -> None:
        """Checks Cloudflare Wrangler login status quietly in a background thread."""
        if getattr(self, "_cf_auth_in_flight", False):
            return
        if not force and getattr(self, "_cf_auth_checked_once", False):
            return
        repo_dir = self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else ""
        if not repo_dir or not os.path.isdir(repo_dir):
            repo_dir = str(Path.home())
        self._cf_auth_in_flight = True
        if force and hasattr(self, "cf_auth_pill"):
            self._update_status_pill(self.cf_auth_pill, "Prüft…", "tp-pill-neutral")

        def _bg() -> None:
            try:
                local_wrangler = Path(repo_dir) / "node_modules" / ".bin" / "wrangler"
                if local_wrangler.is_file():
                    cmd = [str(local_wrangler), "whoami"]
                elif force:
                    cmd = ["npx", "-y", "wrangler", "whoami"]
                else:
                    cmd = ["npx", "--no-install", "wrangler", "whoami"]
                rc, out = self._exec_quiet_host(cmd, repo_dir, timeout=18)
                info = parse_wrangler_whoami_output(rc, out)

                def _done() -> bool:
                    self._cf_auth_checked_once = True
                    self._apply_cloudflare_auth_ui(info)
                    return False

                GLib.idle_add(_done)
            finally:
                self._cf_auth_in_flight = False

        threading.Thread(target=_bg, daemon=True).start()

    def _schedule_debounced_config_save(
        self,
        key: str = "config",
        delay_ms: int = 300,
        *,
        refresh_autofill: bool = False,
        vault_update: Optional[Tuple[str, str]] = None,
    ) -> None:
        del key
        old_id = getattr(self, "_config_save_debounce_id", None)
        if old_id is not None:
            try:
                GLib.source_remove(old_id)
            except Exception:
                pass
            self._config_save_debounce_id = None
        if refresh_autofill:
            self._pending_debounce_refresh = True
        if vault_update is not None:
            pending_v = getattr(self, "_pending_vault_updates", None)
            if pending_v is None:
                pending_v = {}
                self._pending_vault_updates = pending_v
            pending_v[vault_update[0]] = vault_update[1]

        def _flush() -> bool:
            self._config_save_debounce_id = None
            do_refresh = bool(getattr(self, "_pending_debounce_refresh", False))
            self._pending_debounce_refresh = False
            save_config(self.cfg)
            pending_v = getattr(self, "_pending_vault_updates", None)
            if pending_v:
                updates = dict(pending_v)
                pending_v.clear()
                vault_dir = (
                    self.vault_dir_row.get_text().strip()
                    if hasattr(self, "vault_dir_row")
                    else str(self.cfg.get("vault_dir", "") or "").strip()
                )
                if vault_dir:
                    save_vault_secrets_0600(vault_dir, updates)
            if do_refresh:
                self._refresh_autofill_status()
            return False

        self._config_save_debounce_id = GLib.timeout_add(delay_ms, _flush)

    def _autoselect_latest_backup(self, *, force: bool = False) -> Optional[str]:
        """Auto-selects the newest *.tpvault.enc in backup_dir into self.restore_file_row."""
        if not hasattr(self, "backup_dir_row") or not hasattr(self, "restore_file_row"):
            return None
        cur_restore = self.restore_file_row.get_text().strip()
        if cur_restore and not force and os.path.isfile(cur_restore):
            return cur_restore
        bkp_str = self.backup_dir_row.get_text().strip()
        if not bkp_str:
            if force and cur_restore:
                self.restore_file_row.set_text("")
            return None
        bkp_dir = Path(bkp_str)
        if not bkp_dir.is_dir():
            if force and cur_restore:
                self.restore_file_row.set_text("")
            return None
        try:
            backups = sorted(bkp_dir.glob("*.tpvault.enc"), key=lambda p: p.stat().st_mtime, reverse=True)
        except OSError:
            backups = []
        if backups:
            latest = str(backups[0])
            if cur_restore != latest:
                self.restore_file_row.set_text(latest)
            return latest
        if force and cur_restore:
            self.restore_file_row.set_text("")
        return None

    def _on_import_input_changed(self, val: str) -> None:
        self.cfg["import_input_file"] = val
        save_config(self.cfg)
        self._cached_catalog_channels = []
        self._cached_catalog_channels_path = ""
        if hasattr(self, "import_input_row"):
            if not val:
                self._set_entry_validation_state(self.import_input_row, "neutral")
            elif os.path.isfile(val):
                self._set_entry_validation_state(self.import_input_row, "success", f"Katalog-Datei gefunden: {Path(val).name}")
            else:
                self._set_entry_validation_state(self.import_input_row, "error", "Datei wurde nicht gefunden — bitte Pfad prüfen")
        self._refresh_storage_channels_banner()

    def _on_repo_dir_changed(self, val: str) -> None:
        self.cfg["repo_dir"] = val
        self._cf_live_verified = False
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_vault_dir_changed(self, val: str) -> None:
        self.cfg["vault_dir"] = val
        save_config(self.cfg)
        self.app_key_file_row.set_text(str(Path(val) / "live_app_key.key"))
        self._load_all_fields_from_vault()
        self._refresh_autofill_status()

    def _on_backup_dir_changed(self, val: str) -> None:
        self.cfg["backup_dir"] = val
        save_config(self.cfg)
        self._autoselect_latest_backup(force=True)
        self._refresh_autofill_status()

    def _on_chunks_dir_changed(self, val: str) -> None:
        self.cfg["chunks_dir"] = val
        save_config(self.cfg)

    def _on_db_name_changed(self, row: Adw.EntryRow) -> None:
        self.cfg["db_name"] = row.get_text().strip()
        self._cf_live_verified = False
        self._schedule_debounced_config_save("db_name", delay_ms=300, refresh_autofill=True)

    def _sync_worker_url(self, raw_text: str, source: str) -> None:
        if getattr(self, "_syncing_worker_url", False):
            return
        prev_url = str(self.cfg.get("worker_url") or "").strip().rstrip("/")
        val = raw_text.strip().rstrip("/")
        self.cfg["worker_url"] = val
        if val != prev_url:
            self._cf_live_verified = False
        self._syncing_worker_url = True
        try:
            if source != "step2" and hasattr(self, "cf_worker_url_row"):
                if self.cf_worker_url_row.get_text().strip().rstrip("/") != val:
                    self.cf_worker_url_row.set_text(val)
            if source != "step6" and hasattr(self, "worker_url_row"):
                if self.worker_url_row.get_text().strip().rstrip("/") != val:
                    self.worker_url_row.set_text(val)
            if hasattr(self, "allowed_origins_row"):
                cur_origins = self.allowed_origins_row.get_text().strip().rstrip("/")
                if not cur_origins or (prev_url and cur_origins == prev_url):
                    if self.allowed_origins_row.get_text().strip().rstrip("/") != val:
                        self.allowed_origins_row.set_text(val)
                    self.cfg["allowed_origins"] = val
        finally:
            self._syncing_worker_url = False
        self._validate_step2_urls()
        self._refresh_start_page_mode()
        self._schedule_debounced_config_save("worker_url", delay_ms=300)

    def _on_worker_url_changed(self, row: Adw.EntryRow) -> None:
        self._sync_worker_url(row.get_text(), source="step6")

    def _sync_beacon_chat_id(self, val: str, source: str) -> None:
        if getattr(self, "_syncing_beacon_chat", False):
            return
        self._syncing_beacon_chat = True
        try:
            self.cfg["beacon_chat_id"] = val
            if source != "step2" and hasattr(self, "beacon_chat_row"):
                if self.beacon_chat_row.get_text().strip() != val:
                    self.beacon_chat_row.set_text(val)
            if source != "step6" and hasattr(self, "rec_beacon_row"):
                if self.rec_beacon_row.get_text().strip() != val:
                    self.rec_beacon_row.set_text(val)
        finally:
            self._syncing_beacon_chat = False
        self._schedule_debounced_config_save(
            "beacon_chat_id",
            delay_ms=300,
            vault_update=("BEACON_CHAT_ID", val),
        )

    def _on_beacon_chat_changed(self, row: Adw.EntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if not (guard and id(row) in guard):
            raw = row.get_text()
            replacement, _valid, _inv = sanitize_channel_ids_input(raw, multi=False)
            if replacement is not None and replacement != raw:
                self._replace_row_text_safe(row, replacement)
                if not getattr(self, "_loading_from_vault", False):
                    self.show_toast("Beacon-Kanal-Link automatisch auf -100… normalisiert!")
        self._validate_channel_row_visual(row, multi=False)
        self._sync_beacon_chat_id(row.get_text().strip(), source="step2")

    def _on_rec_beacon_changed(self, row: Adw.EntryRow) -> None:
        self._sync_beacon_chat_id(row.get_text().strip(), source="step6")

    def _on_github_repo_changed(self, row: Adw.EntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        raw = row.get_text()
        if not (guard and id(row) in guard):
            norm = normalize_github_repo(raw)
            if norm and norm != raw and is_valid_github_repo(norm) and (
                "github.com" in raw.lower() or raw.strip().endswith(".git")
            ):
                self._replace_row_text_safe(row, norm)
                if not getattr(self, "_loading_from_vault", False):
                    self.show_toast(f"GitHub-Projekt automatisch auf {norm} normalisiert!")
                raw = norm
        clean = raw.strip()
        prev_gh = str(self.cfg.get("github_repo") or "").strip()
        self.cfg["github_repo"] = clean
        if clean != prev_gh:
            self._last_gh_remote_secrets = None
            if hasattr(self, "gh_push_secrets_pill"):
                self.gh_push_secrets_pill.set_visible(False)
            self._gh_status_checked_once = False
        if not clean:
            self._set_entry_validation_state(row, "neutral")
        elif is_valid_github_repo(clean):
            self._set_entry_validation_state(row, "success", f"Gültiges GitHub-Projekt: {clean}")
        else:
            self._set_entry_validation_state(
                row, "error", "Format: owner/repo (z. B. meinname/TelePort oder GitHub-Link einfügen)"
            )
        if hasattr(self, "gh_actions_btn"):
            self.gh_actions_btn.set_visible(is_valid_github_repo(clean))
        self._update_github_sidebar_badge()
        self._schedule_debounced_config_save("github_repo", delay_ms=300)
        if clean != prev_gh and is_valid_github_repo(clean):
            gh_info = getattr(self, "_last_gh_auth_info", None)
            if isinstance(gh_info, dict) and gh_info.get("status") == "logged_in":
                old_tid = getattr(self, "_gh_repo_recheck_tid", None)
                if old_tid is not None:
                    try:
                        GLib.source_remove(old_tid)
                    except Exception:
                        pass
                def _recheck_gh_secrets() -> bool:
                    self._gh_repo_recheck_tid = None
                    self._refresh_github_step_status(force=True)
                    return False
                self._gh_repo_recheck_tid = GLib.timeout_add(650, _recheck_gh_secrets)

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
        self._ensure_private_dir_0700(bkp_dir)
        out_path = bkp_dir / f"teleport-keys-backup-{time.strftime('%Y%m%d-%H%M%S')}.tpvault.enc"
        out_file = str(out_path)

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "export-vault-backup", "--vault-dir", vault_dir, "--out", out_file],
                repo_dir,
                {"TP_VAULT_PASSPHRASE": p1},
            )
            GLib.idle_add(self.vault_bkp_pass_row.set_text, "")
            GLib.idle_add(self.vault_bkp_pass2_row.set_text, "")
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Backup konnte nicht erstellt werden.")
            self._chmod_file_0600(out_path)
            meta = self._format_file_meta(out_path)
            return True, f"Gesichert in: {out_path.name} ({meta})"

        self._run_background(
            "Schlüssel verschlüsselt sichern",
            task,
            success_toast_action=("Ordner öffnen", lambda d=bkp_dir: self._open_path_in_file_manager(d)),
        )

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
            )(self._exec_sync_host(["npx", "-y", "wrangler", "login"], repo_dir, timeout_sec=180.0)),
            on_complete=lambda _ok, _msg: self._refresh_cloudflare_auth_status(force=True),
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
                if uuid:
                    self._cf_live_verified = True
                    self._update_cloudflare_sidebar_badge()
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
        self._loading_from_vault = True
        try:
            for key, row in self._step2_vault_field_map():
                val = saved.get(key, "").strip()
                if not val and key == "BOT_TOKEN":
                    val = saved.get("TELEGRAM_BOT_TOKEN", "").strip()
                if val and not row.get_text().strip():
                    row.set_text(val)
                    loaded_cnt += 1
            # Track initially loaded bot token so startup getMe never overwrites a custom bot_username
            self._last_bot_token_for_username = self.bot_token_row.get_text().strip()
            # Keep Step 6 beacon row synced if Step 2 beacon row was populated from vault
            if hasattr(self, "beacon_chat_row") and hasattr(self, "rec_beacon_row"):
                b_val = self.beacon_chat_row.get_text().strip()
                if b_val and self.rec_beacon_row.get_text().strip() != b_val:
                    self._sync_beacon_chat_id(b_val, source="step2")
            # Also auto-select newest .tpvault.enc in Step 6 so backup restore is 1 click + password
            self._autoselect_latest_backup(force=False)
        finally:
            self._loading_from_vault = False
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
            if val or key in NON_SECRET_CONFIG_VAULT_KEYS:
                updates[key] = val
        return save_vault_secrets_0600(vault_dir, updates)

    def _on_save_step2_local(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        self._save_step2_fields_to_vault()
        sync_wrangler_vars(repo_dir, self._collect_wrangler_vars(repo_dir))
        self.show_toast("Alle Felder sicher lokal (0600) gemerkt — werden beim nächsten Start automatisch geladen!")
        self.append_log("Alle Zugangsdaten & Variablen lokal im 0600-Tresor gespeichert.")

    def _on_cf_worker_url_changed(self, row: Adw.EntryRow) -> None:
        self._sync_worker_url(row.get_text(), source="step2")

    def _collect_wrangler_vars(self, repo_dir: str) -> Dict[str, str]:
        w_url = (self.cf_worker_url_row.get_text().strip() or self.cfg.get("worker_url", "")).rstrip("/")
        origins = self.allowed_origins_row.get_text().strip() or w_url
        env_val = str(self.cfg.get("environment") or "production").strip() or "production"
        apk_ver = self.apk_version_row.get_text().strip() or detect_android_apk_version(repo_dir)
        if hasattr(self, "pow_diff_row") and hasattr(self.pow_diff_row, "get_value"):
            pow_diff = str(max(8, min(24, int(self.pow_diff_row.get_value()))))
        else:
            pow_diff = str(self.cfg.get("pairing_pow_difficulty") or "16").strip() or "16"
        gh_repo = normalize_github_repo(self.github_repo_row.get_text().strip())
        vars_map: Dict[str, str] = {
            "WEBHOOK_URL": f"{w_url}/" if w_url else "",
            "WEBAPP_URL": w_url,
            "ALLOWED_ORIGINS": origins,
            "ENVIRONMENT": env_val,
            "APK_VERSION": apk_ver,
            "PAIRING_POW_DIFFICULTY": pow_diff,
        }
        if is_valid_github_repo(gh_repo):
            vars_map["APK_GITHUB_REPO"] = gh_repo
            vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{gh_repo}/releases/download/latest-apk/TelePort-Universal.apk"
        return {k: v for k, v in vars_map.items() if v != ""}

    def _detect_github_repo_via_gh_quiet(self, repo_dir: str, current_user: str = "") -> str:
        """Resolves owner/repo via `gh repo view` (git repo) or falls back to `gh repo list` (ZIP downloads without .git)."""
        if repo_dir and os.path.isdir(repo_dir):
            rc, out = self._exec_quiet_host(
                [gh_binary(), "repo", "view", "--json", "nameWithOwner"],
                repo_dir,
                timeout=10,
            )
            if rc == 0 and "{" in out:
                try:
                    obj = extract_json_object_from_output(out)
                    cand = normalize_github_repo(str(obj.get("nameWithOwner") or ""))
                    if is_valid_github_repo(cand):
                        return cand
                except Exception:
                    pass
        # Smart fallback when local directory has no .git (e.g. downloaded ZIP): find user's TelePort repo/fork
        cwd_eff = repo_dir if (repo_dir and os.path.isdir(repo_dir)) else str(Path.home())
        rc_l, out_l = self._exec_quiet_host(
            [gh_binary(), "repo", "list", "--limit", "30", "--json", "nameWithOwner,isFork,pushedAt"],
            cwd_eff,
            timeout=10,
        )
        if rc_l == 0 and "[" in out_l:
            try:
                repos_arr = extract_json_array_from_output(out_l)
                return pick_best_teleport_github_repo(repos_arr, current_user=current_user)
            except Exception:
                pass
        return ""

    def _fetch_github_remote_secrets_quiet(self, repo_dir: str, gh_repo: str) -> Optional[List[str]]:
        """Lists secret names (never values) on GitHub to detect if all 4 APK signing secrets are already uploaded."""
        if not is_valid_github_repo(gh_repo):
            return None
        cwd_eff = repo_dir if (repo_dir and os.path.isdir(repo_dir)) else str(Path.home())
        rc, out = self._exec_quiet_host(
            [gh_binary(), "secret", "list", "--repo", gh_repo, "--json", "name"],
            cwd_eff,
            timeout=10,
        )
        parsed = parse_gh_secret_names_output(rc, out)
        if parsed is not None:
            return parsed
        # Fallback for older gh versions without `--json` support on `secret list`
        rc2, out2 = self._exec_quiet_host(
            [gh_binary(), "secret", "list", "--repo", gh_repo],
            cwd_eff,
            timeout=10,
        )
        return parse_gh_secret_names_output(rc2, out2)

    def _on_autofill_all_vars(self, _btn: Gtk.Button) -> None:
        # Capture ALL GTK widget values on the GTK main thread before starting worker thread
        repo_dir = self.repo_dir_row.get_text().strip()
        bot_token = extract_telegram_bot_token(self.bot_token_row.get_text()) or ""
        delivery_tokens = self.delivery_tokens_row.get_text().strip()
        cur_storage_ids = self.storage_channels_row.get_text().strip()
        cur_harvest = self.harvest_cache_row.get_text().strip()
        cur_bot_user = self.bot_username_row.get_text().strip().lstrip("@")
        cur_deliv_users = self.delivery_usernames_row.get_text().strip()
        cur_origins = self.allowed_origins_row.get_text().strip()
        cur_worker = self.cf_worker_url_row.get_text().strip().rstrip("/")
        cur_gh = normalize_github_repo(self.github_repo_row.get_text().strip())
        cur_rapidapi_host = self.rapidapi_host_row.get_text().strip()
        cur_import_input = self.import_input_row.get_text().strip()
        cur_db_name = self.db_name_row.get_text().strip()
        cur_r2_bucket = self.r2_bucket_row.get_text().strip() if hasattr(self, "r2_bucket_row") else ""
        cur_r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
        cur_apk_ver = self.apk_version_row.get_text().strip()
        base_vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            filled: List[str] = []
            conflicts: List[Tuple[str, str, str, str]] = []  # (field_key, label, current, detected)
            proj = read_project_settings(repo_dir)
            w_url = cur_worker or proj["worker_url"]
            eff_storage_ids = cur_storage_ids
            eff_gh = cur_gh if is_valid_github_repo(cur_gh) else ""
            eff_apk_ver = cur_apk_ver

            if not cur_db_name:
                det_db = proj["db_name"]
                if not det_db:
                    self._set_status("Suche D1-Datenbanken im Cloudflare-Konto…", 0.12)
                    rc_d1, out_d1 = self._exec_quiet_host(
                        ["npx", "-y", "wrangler", "d1", "list", "--json"],
                        repo_dir,
                        timeout=15,
                    )
                    if rc_d1 == 0 and "[" in out_d1:
                        try:
                            dbs = extract_json_array_from_output(out_d1)
                            names = [
                                str(it.get("name") or "").strip()
                                for it in dbs
                                if isinstance(it, dict) and str(it.get("name") or "").strip()
                            ]
                            tp_names = [n for n in names if "teleport" in n.lower()]
                            det_db = (tp_names or names)[0] if names else ""
                        except Exception:
                            det_db = ""
                if det_db:
                    GLib.idle_add(self.db_name_row.set_text, det_db)
                    filled.append(f"D1={det_db}")

            if not cur_r2_bucket and proj.get("r2_snapshot_bucket") and hasattr(self, "r2_bucket_row"):
                GLib.idle_add(self.r2_bucket_row.set_text, proj["r2_snapshot_bucket"])
                filled.append("R2-Bucket")
            if not cur_r2_url and proj.get("r2_snapshot_public_url") and hasattr(self, "r2_public_url_row"):
                GLib.idle_add(self.r2_public_url_row.set_text, proj["r2_snapshot_public_url"])
                filled.append("R2-Public-URL")

            if w_url and not cur_worker:
                GLib.idle_add(self.cf_worker_url_row.set_text, w_url)
                filled.append("Worker-URL")
            if w_url and not cur_origins:
                GLib.idle_add(self.allowed_origins_row.set_text, w_url)
                filled.append("ALLOWED_ORIGINS")

            det_apk_ver = detect_android_apk_version(repo_dir)
            if det_apk_ver:
                if not cur_apk_ver:
                    eff_apk_ver = det_apk_ver
                    GLib.idle_add(self.apk_version_row.set_text, det_apk_ver)
                    filled.append(f"APK_VERSION={det_apk_ver}")
                elif cur_apk_ver != det_apk_ver:
                    conflicts.append(("apk_version", "Android-App-Version", cur_apk_ver, det_apk_ver))

            if not eff_gh:
                cand_gh = normalize_github_repo(proj.get("github_repo") or "")
                if not is_valid_github_repo(cand_gh):
                    self._set_status("Erkenne GitHub-Projekt via gh CLI…", 0.22)
                    cand_gh = self._detect_github_repo_via_gh_quiet(repo_dir)
                if is_valid_github_repo(cand_gh):
                    eff_gh = cand_gh
                    GLib.idle_add(self.github_repo_row.set_text, eff_gh)
                    filled.append("APK_GITHUB_REPO")

            if not cur_rapidapi_host:
                GLib.idle_add(self.rapidapi_host_row.set_text, "movie-trailers-now.p.rapidapi.com")
                filled.append("RAPIDAPI_TRAILERS_HOST")

            det_cat_path = detect_catalog_ndjson_path(cur_import_input, repo_dir)
            if det_cat_path and not cur_import_input:
                GLib.idle_add(self.import_input_row.set_text, det_cat_path)
                filled.append(f"Katalog({Path(det_cat_path).name})")

            if not eff_storage_ids and det_cat_path and os.path.isfile(det_cat_path):
                self._set_status("Suche Kanal-IDs in lokaler Katalog-Datei…", 0.35)
                found_chs = scan_channel_ids_from_catalog(det_cat_path)
                if found_chs:
                    joined_chs = ",".join(cid for cid, _ in found_chs[:MAX_AUTO_DETECTED_CHANNELS])
                    eff_storage_ids = joined_chs
                    GLib.idle_add(self.storage_channels_row.set_text, joined_chs)
                    filled.append(f"STORAGE_CHANNEL_IDS({min(len(found_chs), MAX_AUTO_DETECTED_CHANNELS)})")

            if not cur_harvest and eff_storage_ids:
                first_ch = eff_storage_ids.split(",")[0].strip()
                if first_ch:
                    GLib.idle_add(self.harvest_cache_row.set_text, first_ch)
                    filled.append("HARVEST_CACHE_CHAT_ID")

            if bot_token:
                self._set_status("Frage Bot-Benutzername bei Telegram ab…", 0.55)
                uname = fetch_telegram_bot_username(bot_token)
                if uname:
                    if not cur_bot_user:
                        GLib.idle_add(self.bot_username_row.set_text, uname)
                        filled.append(f"BOT_USERNAME=@{uname}")
                    elif cur_bot_user.lower() != uname.lower():
                        conflicts.append(("bot_username", "Bot-Benutzername", f"@{cur_bot_user}", f"@{uname}"))

            if delivery_tokens:
                deliv_tok_list = extract_telegram_bot_tokens(delivery_tokens)
                if deliv_tok_list:
                    self._set_status("Frage Delivery-Bot-Namen bei Telegram ab…", 0.75)
                    names: List[str] = []
                    for tok in deliv_tok_list:
                        u = fetch_telegram_bot_username(tok)
                        if u:
                            names.append(u)
                    if names:
                        merged = merge_bot_usernames_csv(cur_deliv_users, names)
                        if merged != cur_deliv_users:
                            GLib.idle_add(self.delivery_usernames_row.set_text, merged)
                            filled.append(f"DELIVERY_BOT_USERNAMES({len(names)})")

            vars_map = dict(base_vars_map)
            if w_url:
                vars_map["WEBHOOK_URL"] = f"{w_url}/"
                vars_map["WEBAPP_URL"] = w_url
                if not cur_origins:
                    vars_map["ALLOWED_ORIGINS"] = w_url
            if eff_apk_ver:
                vars_map["APK_VERSION"] = eff_apk_ver
            if is_valid_github_repo(eff_gh):
                vars_map["APK_GITHUB_REPO"] = eff_gh
                vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{eff_gh}/releases/download/latest-apk/TelePort-Universal.apk"
            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("wrangler.jsonc automatisch aktualisiert: " + ", ".join(sorted(vars_map.keys())))
                filled.append("wrangler.jsonc")

            GLib.idle_add(self._save_step2_fields_to_vault)
            if conflicts:
                GLib.idle_add(self._present_autofill_conflicts_dialog, conflicts)
            summary = ", ".join(filled) if filled else "Alle leeren Felder sind bereits optimal ausgefüllt"
            if conflicts:
                summary += f" ({len(conflicts)} abweichende manuelle Werte zur Prüfung)"
            return True, f"Auto-Fill fertig: {summary}"

        self._run_background("Variablen automatisch ausfüllen", task)

    def _present_autofill_conflicts_dialog(self, conflicts: List[Tuple[str, str, str, str]]) -> bool:
        """Asks before overwriting manually set apk_version or bot_username values during Auto-Fill."""
        lines = [f"• {lbl}: aktuell „{cur}“ → erkannt „{det}“" for _k, lbl, cur, det in conflicts]
        dlg = Adw.AlertDialog(
            heading="Abweichende Werte erkannt",
            body="",
        )
        dlg.set_body_use_markup(True)
        dlg.set_body(
            f"{GLib.markup_escape_text('Auto-Fill überschreibt deine manuell gesetzten Werte niemals ungefragt:')}\n\n"
            f"<tt>{GLib.markup_escape_text(chr(10).join(lines))}</tt>\n\n"
            f"{GLib.markup_escape_text('Möchtest du die erkannten Werte übernehmen?')}"
        )
        dlg.add_response("keep", "Eigene behalten")
        dlg.add_response("apply", "Erkannte übernehmen")
        dlg.set_response_appearance("apply", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("keep")
        dlg.set_close_response("keep")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp != "apply":
                return
            for key, _lbl, _cur, det in conflicts:
                if key == "apk_version":
                    self.apk_version_row.set_text(det)
                elif key == "bot_username":
                    self.bot_username_row.set_text(det.lstrip("@"))
            self._save_step2_fields_to_vault()
            self.show_toast("Erkannte Werte übernommen!")

        dlg.connect("response", _on_resp)
        dlg.present(self)
        return False

    def _build_step2_push_extra_env(self) -> Dict[str, str]:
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
        return extra_env

    def _enrich_push_extra_env_bg(self, extra_env: Dict[str, str], repo_dir: str) -> None:
        """Populates missing usernames & catalog channels before pushing secrets (never deletes existing entries)."""
        if extra_env.get("TP_SETUP_BOT_TOKEN") and not extra_env.get("TP_SETUP_BOT_USERNAME"):
            uname = fetch_telegram_bot_username(extra_env["TP_SETUP_BOT_TOKEN"])
            if uname:
                extra_env["TP_SETUP_BOT_USERNAME"] = uname
                GLib.idle_add(self.bot_username_row.set_text, uname)
                self.append_log(f"Auto-Fill: BOT_USERNAME = {uname}")
        if extra_env.get("TP_SETUP_DELIVERY_BOT_TOKENS"):
            deliv_toks = extract_telegram_bot_tokens(extra_env["TP_SETUP_DELIVERY_BOT_TOKENS"])
            if deliv_toks:
                names: List[str] = []
                for tok in deliv_toks:
                    u = fetch_telegram_bot_username(tok)
                    if u:
                        names.append(u)
                if names:
                    merged = merge_bot_usernames_csv(extra_env.get("TP_SETUP_DELIVERY_BOT_USERNAMES", ""), names)
                    if merged != extra_env.get("TP_SETUP_DELIVERY_BOT_USERNAMES", ""):
                        extra_env["TP_SETUP_DELIVERY_BOT_USERNAMES"] = merged
                        GLib.idle_add(self.delivery_usernames_row.set_text, merged)
                        self.append_log(f"Auto-Fill: DELIVERY_BOT_USERNAMES = {merged}")
        if not extra_env.get("TP_SETUP_STORAGE_CHANNEL_IDS"):
            cat_path = detect_catalog_ndjson_path(self.cfg.get("import_input_file", ""), repo_dir)
            if cat_path:
                found_cat_chs = [cid for cid, _cnt in scan_channel_ids_from_catalog(cat_path)[:MAX_AUTO_DETECTED_CHANNELS]]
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

    def _on_push_cf_secrets(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        secrets_file = str(Path(self.vault_dir_row.get_text().strip()) / "cloudflare-worker-secrets.json")
        if not os.path.isfile(secrets_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return
        self._save_step2_fields_to_vault()
        extra_env = self._build_step2_push_extra_env()
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            self._enrich_push_extra_env_bg(extra_env, repo_dir)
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
        _full_sql, valid_ids = build_storage_channels_insert_ignore_sql(channel_ids, role="storage", zone="eu-central")
        if not valid_ids:
            return []

        def _sync_ui_channels() -> None:
            def _upd_ui() -> bool:
                self._sync_detected_channels_to_ui(valid_ids, persist_vault=True)
                self._refresh_storage_channels_banner()
                return False
            GLib.idle_add(_upd_ui)

        # Read-only pre-check (0 D1 writes): avoid unnecessary writes when all channels are already registered.
        existing_ids: set = set()
        rc_ex, out_ex = self._exec_quiet_host(
            [
                "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json",
                "--command", "SELECT channel_id FROM storage_channels;",
            ],
            repo_dir,
            timeout=20,
        )
        if rc_ex != 0 and "no such table" in out_ex.lower():
            self.append_log(
                f"Auto-Sync: Datenbank-Tabellen werden beim ersten Server-Aufruf angelegt — "
                f"{len(valid_ids)} erkannte(r) Speicherkanal/-kanäle im Tresor vorgemerkt."
            )
            _sync_ui_channels()
            return valid_ids
        if rc_ex == 0 and "[" in out_ex:
            try:
                arr_ex = extract_json_array_from_output(out_ex)
                for row in (arr_ex[0].get("results") or []):
                    if isinstance(row, dict) and row.get("channel_id"):
                        existing_ids.add(str(row["channel_id"]).strip())
            except Exception:
                existing_ids = set()

        missing_ids = [cid for cid in valid_ids if cid not in existing_ids]
        if not missing_ids:
            self.append_log(
                f"Auto-Sync: Alle {len(valid_ids)} Speicherkanal/-kanäle aus {Path(cat_path).name} bereits in D1 vorhanden (0 Schreibzugriffe)."
            )
            _sync_ui_channels()
            return valid_ids

        sql_text, write_ids = build_storage_channels_insert_ignore_sql(missing_ids, role="storage", zone="eu-central")
        if not write_ids or not sql_text:
            _sync_ui_channels()
            return valid_ids

        tmp_sql: Optional[Path] = None
        try:
            if len(write_ids) <= 25:
                rc, out_ch = self._exec_quiet_host(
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
                rc, out_ch = self._exec_quiet_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={tmp_sql}"],
                    repo_dir,
                    timeout=30,
                )
            if rc == 0:
                self.append_log(
                    f"Auto-Sync: {len(write_ids)} neue(r) Speicherkanal/-kanäle aus {Path(cat_path).name} in D1 (storage_channels) abgesichert."
                )
                _sync_ui_channels()
                return valid_ids
            if is_d1_daily_write_quota_output(out_ch):
                self.append_log(
                    f"Hinweis: Auto-Sync von {len(write_ids)} neuen Speicherkanal/-kanälen in D1 wegen Cloudflare-Tageslimit übersprungen "
                    "(wird beim nächsten Lauf nach 01:05 Uhr MEZ / 02:05 Uhr MESZ automatisch nachgeholt)."
                )
                _sync_ui_channels()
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

            if is_d1_daily_write_quota_output(out_m):
                return False, translate_teleport_cli_error(
                    out_m, "Datenbank-Migration wegen Cloudflare-Tageslimit pausiert."
                )
            low_m = out_m.lower()
            is_recoverable_partial = (
                "duplicate column name" in low_m
                or "storage_channels_v2 already exists" in low_m
                or "active_delivery_chunks_v2 already exists" in low_m
            )
            if not is_recoverable_partial:
                return False, translate_teleport_cli_error(
                    out_m, "Datenbank-Tabellen konnten nicht vorbereitet werden."
                )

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

        # Single read-only sqlite_master pre-check so already-present ADD COLUMN statements are skipped
        # in 1 second instead of firing 10-15 noisy remote "duplicate column name" calls (~3-4 minutes!).
        existing_cols_by_table: Dict[str, set] = {}
        add_col_tables = sorted(
            {
                parsed[0]
                for kind, payload in plan
                if kind == "add_col"
                for parsed in [parse_add_column_statement(str(payload))]
                if parsed is not None and re.fullmatch(r"[a-z_][a-z0-9_]*", parsed[0])
            }
        )
        if add_col_tables:
            in_list = ",".join(f"'{t}'" for t in add_col_tables)
            rc_cols, out_cols = self._exec_quiet_host(
                [
                    "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json",
                    "--command", f"SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN ({in_list});",
                ],
                repo_dir,
                timeout=25,
            )
            if rc_cols == 0 and "[" in out_cols:
                try:
                    arr_cols = extract_json_array_from_output(out_cols)
                    for row in (arr_cols[0].get("results") or []):
                        if isinstance(row, dict) and row.get("name"):
                            existing_cols_by_table[str(row["name"]).lower()] = extract_table_columns_from_create_sql(
                                str(row.get("sql") or "")
                            )
                except Exception:
                    existing_cols_by_table = {}

        skipped_existing_cols = 0
        for kind, payload in plan:
            if kind == "add_col":
                stmt_s = str(payload)
                parsed_col = parse_add_column_statement(stmt_s)
                if parsed_col is not None:
                    tbl_lc, col_lc = parsed_col
                    if col_lc in existing_cols_by_table.get(tbl_lc, set()):
                        skipped_existing_cols += 1
                        continue
                rc_s, out_s = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", stmt_s],
                    repo_dir,
                )
                if rc_s != 0:
                    if "duplicate column name" in out_s.lower():
                        skipped_existing_cols += 1
                        continue
                    return False, translate_teleport_cli_error(
                        out_s, "Datenbank-Migration fehlgeschlagen — siehe Details."
                    )
            elif kind == "batch":
                batch_stmts = list(payload) if isinstance(payload, list) else []
                rc_b, out_b = self._exec_d1_sql_file_0600(
                    repo_dir,
                    db_name,
                    ["PRAGMA foreign_keys = ON;", "PRAGMA defer_foreign_keys = ON;"]
                    + batch_stmts
                    + ["PRAGMA defer_foreign_keys = OFF;"],
                    prefix="teleport-mig-batch-",
                )
                if rc_b != 0:
                    return False, translate_teleport_cli_error(
                        out_b, "Datenbank-Migration fehlgeschlagen — siehe Details."
                    )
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

        if skipped_existing_cols > 0:
            self.append_log(
                f"Hinweis: {skipped_existing_cols} bereits vorhandene v2-Spalte(n) vorab erkannt & übersprungen."
            )
        post_state = self._query_d1_schema_v2_state(repo_dir, db_name)
        if not post_state or not post_state["is_complete_v2"]:
            return False, "Datenbank-Migration unvollständig (schema_version < 2 oder v2-Tabellen fehlen)."
        self.append_log(
            f"Datenbank-Migration 0002 idempotent abgeschlossen & verifiziert (schema_version={post_state['schema_version']})."
        )
        return True, ""

    def _apply_deployed_worker_url_on_main(self, deployed_url: str, repo_dir: str) -> bool:
        """Applies an extracted https://*.workers.dev deploy URL if empty, or asks before overwriting a custom URL."""
        clean_new = str(deployed_url or "").strip().rstrip("/")
        if not clean_new.startswith("https://"):
            return False
        cur_url = self.cf_worker_url_row.get_text().strip().rstrip("/")
        if not cur_url:
            self.cf_worker_url_row.set_text(clean_new)
            sync_wrangler_vars(repo_dir, self._collect_wrangler_vars(repo_dir))
            self.show_toast(f"Live-Server-URL automatisch übernommen: {clean_new}")
            return False
        if cur_url.lower() == clean_new.lower():
            return False

        dlg = Adw.AlertDialog(
            heading="Neue Live-Server-URL übernehmen?",
            body="",
        )
        dlg.set_body_use_markup(True)
        dlg.set_body(
            f"{GLib.markup_escape_text('wrangler deploy hat eine abweichende Live-URL gemeldet:')}\n\n"
            f"<b>{GLib.markup_escape_text(f'Aktuell: {cur_url}')}</b>\n"
            f"<b>{GLib.markup_escape_text(f'Neu:     {clean_new}')}</b>\n\n"
            f"{GLib.markup_escape_text('Möchtest du die neue URL in TelePort & wrangler.jsonc übernehmen?')}"
        )
        dlg.add_response("keep", "Aktuelle behalten")
        dlg.add_response("apply", "Neue URL übernehmen")
        dlg.set_response_appearance("apply", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("apply")
        dlg.set_close_response("keep")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "apply":
                self.cf_worker_url_row.set_text(clean_new)
                sync_wrangler_vars(repo_dir, self._collect_wrangler_vars(repo_dir))
                self.show_toast(f"Live-Server-URL aktualisiert: {clean_new}")

        dlg.connect("response", _on_resp)
        dlg.present(self)
        return False

    def _ensure_kv_movie_saved_sync(self, repo_dir: str) -> Tuple[bool, Optional[str], str]:
        """Ensures Cloudflare KV namespace MOVIE_SAVED exists and syncs its ID into wrangler.jsonc."""
        rc_list, out_list = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
        kv_id = extract_kv_namespace_id_from_output(out_list, "MOVIE_SAVED") if rc_list == 0 else None
        if not kv_id:
            self.append_log("KV-Speicher MOVIE_SAVED fehlt noch — wird jetzt automatisch angelegt…")
            rc_cr, out_cr = self._exec_sync_host(
                ["npx", "-y", "wrangler", "kv", "namespace", "create", "MOVIE_SAVED"],
                repo_dir,
            )
            kv_id = extract_kv_namespace_id_from_output(out_cr, "MOVIE_SAVED")
            if not kv_id:
                rc_l2, out_l2 = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
                if rc_l2 == 0:
                    kv_id = extract_kv_namespace_id_from_output(out_l2, "MOVIE_SAVED")
            if rc_cr != 0 and not kv_id:
                return False, None, translate_teleport_cli_error(
                    out_cr, "KV-Namespace MOVIE_SAVED konnte nicht angelegt werden"
                )
        if kv_id and sync_wrangler_kv_id(repo_dir, "MOVIE_SAVED", kv_id):
            self.append_log(f"KV-Namespace MOVIE_SAVED automatisch verknüpft (ID: {kv_id[:8]}…).")
        return True, kv_id, ""

    def _on_setup_cloudflare_all_in_one(self, _btn: Gtk.Button) -> None:
        """Runs D1 -> KV (MOVIE_SAVED) -> Secrets -> Migration -> Deploy -> Webhook -> Smoke-Test in one guided flow."""
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        secrets_file = str(Path(vault_dir) / "cloudflare-worker-secrets.json")

        # 0. Pre-flight check on repository directory & dependencies before touching Cloudflare
        repo_path = Path(repo_dir) if repo_dir else None
        if not repo_path or not repo_path.is_dir() or not (repo_path / "package.json").is_file():
            self.show_toast("Stopp vor Start: Bitte zuerst einen gültigen TelePort-Projektordner auswählen.")
            return
        if not any((repo_path / f).is_file() for f in ("wrangler.jsonc", "wrangler.json", "wrangler.toml")):
            self.show_toast("Stopp vor Start: wrangler.jsonc fehlt im Projektordner.")
            return
        if not (repo_path / "node_modules").is_dir():
            self.show_toast("Stopp vor Start: node_modules fehlt — bitte zuerst im Projektordner „npm install“ ausführen.")
            return

        # 1. Auto-save Step 2 fields to 0600 vault BEFORE checks & push
        self._save_step2_fields_to_vault()
        saved_sec = load_vault_secrets_0600(vault_dir)

        # 2. Pflichtfeld-Check before starting background flow
        if not os.path.isfile(secrets_file):
            self.show_toast("Stopp vor Start: Bitte zuerst Schritt 1 (Eigene Schlüssel erstellen) ausführen.")
            return
        admin_ids_eff = self.admin_ids_row.get_text().strip() or saved_sec.get("ADMIN_IDS", "").strip()
        ok_adm, adm_err = validate_admin_ids_csv(admin_ids_eff)
        if not ok_adm:
            self._set_entry_validation_state(self.admin_ids_row, "error", adm_err)
            self.show_toast(f"Pflichtfeld fehlt (Telegram-ID): {adm_err}")
            return
        bot_tok_eff = (
            extract_telegram_bot_token(self.bot_token_row.get_text())
            or extract_telegram_bot_token(saved_sec.get("BOT_TOKEN", "") or saved_sec.get("TELEGRAM_BOT_TOKEN", ""))
            or ""
        )
        if not bot_tok_eff:
            self._set_entry_validation_state(self.bot_token_row, "error", "Pflichtfeld: Gültigen Bot-Token eingeben", show_icon=False)
            self.show_toast("Pflichtfeld fehlt: Bitte zuerst deinen gültigen Telegram-Bot-Token eingeben.")
            return

        raw_db_name = self.db_name_row.get_text().strip()
        db_name = raw_db_name or read_project_settings(repo_dir).get("db_name") or "teleport-db"
        if not re.fullmatch(r"[a-zA-Z0-9_-]{1,64}", db_name):
            self.show_toast("Ungültiger Datenbankname: Nur Buchstaben, Ziffern, Bindestrich und Unterstrich erlaubt.")
            return
        if not raw_db_name:
            self.db_name_row.set_text(db_name)

        cur_worker = self.cf_worker_url_row.get_text().strip().rstrip("/")
        if cur_worker:
            ok_url, url_err = validate_https_url(cur_worker, required=True)
            if ok_url is not True:
                self._set_entry_validation_state(self.cf_worker_url_row, "error", url_err)
                self.show_toast(f"Ungültige Server-URL: {url_err}")
                return
        standby_csv = self.hydra_standby_row.get_text().strip() if hasattr(self, "hydra_standby_row") else ""
        extra_env = self._build_step2_push_extra_env()
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            # Check A: Cloudflare Login (with automatic seamless browser login if not yet authenticated!)
            self._set_status("Prüfe Cloudflare-Login (Schritt A)…", 0.08)
            rc_who, out_who = self._exec_sync_host(["npx", "-y", "wrangler", "whoami"], repo_dir)
            cf_info = parse_wrangler_whoami_output(rc_who, out_who)
            if not cf_info.get("logged_in"):
                if cf_info.get("status") == "missing_cli":
                    GLib.idle_add(self._apply_cloudflare_auth_ui, cf_info)
                    return False, "Stopp bei Schritt A: Node.js / Wrangler CLI nicht gefunden."
                self.append_log(
                    "Hinweis: Noch nicht bei Cloudflare angemeldet — starte jetzt automatisch die Browser-Anmeldung (bitte im Browser auf „Allow“ klicken)…"
                )
                self._set_status("Schritt A: Öffne Browser für Cloudflare-Login (bitte „Allow“ klicken)…", 0.10)
                rc_log, _out_log = self._exec_sync_host(["npx", "-y", "wrangler", "login"], repo_dir, timeout_sec=180.0)
                if rc_log != 0:
                    GLib.idle_add(self._apply_cloudflare_auth_ui, cf_info)
                    return False, "Stopp bei Schritt A (Cloudflare-Login): Anmeldung wurde abgebrochen oder nicht abgeschlossen."
                rc_who2, out_who2 = self._exec_sync_host(["npx", "-y", "wrangler", "whoami"], repo_dir)
                cf_info = parse_wrangler_whoami_output(rc_who2, out_who2)
                if not cf_info.get("logged_in"):
                    GLib.idle_add(self._apply_cloudflare_auth_ui, cf_info)
                    return False, "Stopp bei Schritt A (Cloudflare-Login): Anmeldung konnte nicht bestätigt werden — bitte oben auf „Anmelden“ klicken."
                self.append_log("✅ Cloudflare-Anmeldung erfolgreich — fahre direkt mit Schritt B–F fort!")
            else:
                who_lbl = str(cf_info.get("email") or "").strip() or "aktiv"
                self.append_log(f"✅ Cloudflare-Anmeldung bereits aktiv ({who_lbl}) — überspringe Browser-Login.")
            if cf_info.get("multi_account"):
                acc_list = ", ".join(
                    str(a.get("name") or a.get("id") or "")
                    for a in (cf_info.get("accounts") or [])
                    if isinstance(a, dict)
                )
                self.append_log(
                    f"Hinweis: Mehrere Cloudflare-Konten erkannt ({acc_list}). Falls Wrangler nachfragt, setze account_id in wrangler.jsonc."
                )
            GLib.idle_add(self._apply_cloudflare_auth_ui, cf_info)

            # Step B1: D1 Database (sync or create)
            self._set_status(f"Schritt B (1/2): Prüfe/erstelle D1-Datenbank „{db_name}“…", 0.18)
            uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
            if not uuid:
                self.append_log(f"D1-Datenbank „{db_name}“ nicht gefunden — wird jetzt automatisch angelegt…")
                rc_d1c, out_d1c = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "create", db_name], repo_dir)
                uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
                if not uuid and rc_d1c != 0:
                    return False, (
                        f"Stopp bei Schritt B (D1-Datenbank „{db_name}“): "
                        + translate_teleport_cli_error(out_d1c, "Konnte weder gefunden noch angelegt werden.")
                    )

            # Step B2: KV Namespace MOVIE_SAVED (check or create directly)
            self._set_status("Schritt B (2/2): Prüfe/erstelle KV-Speicher MOVIE_SAVED…", 0.28)
            ok_kv, _kv_id, kv_err = self._ensure_kv_movie_saved_sync(repo_dir)
            if not ok_kv:
                return False, f"Stopp bei Schritt B (KV-Speicher MOVIE_SAVED): {kv_err}"

            # Step C: Secrets & Public Vars (auto-handles fresh Cloudflare accounts where Worker doesn't exist yet!)
            self._set_status("Schritt C: Übertrage Zugangsdaten & Secrets an Cloudflare…", 0.42)
            self._enrich_push_extra_env_bg(extra_env, repo_dir)
            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("Öffentliche Server-Variablen automatisch in wrangler.jsonc gespeichert.")
            did_pre_build = False
            pre_deployed_url: Optional[str] = None
            rc_sec, out_sec = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-cloudflare-secrets", "--secrets-file", secrets_file],
                repo_dir,
                extra_env,
            )
            if rc_sec != 0 and is_worker_not_deployed_yet_error(out_sec):
                self.append_log(
                    "Hinweis: Neuer Cloudflare-Account erkannt (Worker existiert noch nicht) — "
                    "starte einmaligen Erst-Deploy und übertrage danach sofort alle Secrets…"
                )
                self._set_status("Schritt C (Erst-Deploy): Baue & registriere neuen Worker…", 0.46)
                rc_pb, out_pb = self._exec_sync_host(["npm", "run", "build"], repo_dir)
                if rc_pb != 0:
                    return False, (
                        "Stopp bei Schritt C (Erst-Build): "
                        + translate_teleport_cli_error(out_pb, "npm run build fehlgeschlagen — siehe Details.")
                    )
                did_pre_build = True
                rc_pd, out_pd = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
                if rc_pd != 0:
                    return False, (
                        "Stopp bei Schritt C (Erst-Deploy): "
                        + translate_teleport_cli_error(out_pd, "wrangler deploy fehlgeschlagen — siehe Details.")
                    )
                pre_deployed_url = extract_workers_dev_url_from_output(out_pd)
                if pre_deployed_url and not cur_worker:
                    # Persist newly discovered live URL into wrangler.jsonc BEFORE Step D deploy
                    # so Step D activates WEBHOOK_URL/WEBAPP_URL/ALLOWED_ORIGINS in one single deploy!
                    sync_wrangler_vars(
                        repo_dir,
                        {
                            "WEBHOOK_URL": f"{pre_deployed_url}/",
                            "WEBAPP_URL": pre_deployed_url,
                            "ALLOWED_ORIGINS": pre_deployed_url,
                        },
                    )
                self._set_status("Schritt C: Übertrage Zugangsdaten & Secrets an Cloudflare…", 0.50)
                rc_sec, out_sec = self._exec_sync_host(
                    ["npx", "tsx", "scripts/setup-keygen.ts", "push-cloudflare-secrets", "--secrets-file", secrets_file],
                    repo_dir,
                    extra_env,
                )
            if rc_sec != 0:
                return False, (
                    "Stopp bei Schritt C (Secrets senden): "
                    + translate_teleport_cli_error(out_sec, "Übertragung an Cloudflare fehlgeschlagen — siehe Details.")
                )

            # Step D: D1 Migration, Build & Deploy
            self._set_status("Schritt D (1/3): Prüfe & migriere Datenbank-Tabellen…", 0.54)
            ok_m, err_m = self._apply_d1_schema_v2_migration(repo_dir, db_name)
            if not ok_m:
                return False, f"Stopp bei Schritt D (Datenbank-Migration): {err_m}"

            if not did_pre_build:
                self._set_status("Schritt D (2/3): Baue TelePort-Server (npm run build)…", 0.64)
                rc_b, out_b = self._exec_sync_host(["npm", "run", "build"], repo_dir)
                if rc_b != 0:
                    return False, (
                        "Stopp bei Schritt D (Server-Build): "
                        + translate_teleport_cli_error(out_b, "npm run build fehlgeschlagen — siehe Details.")
                    )

            self._set_status("Schritt D (3/3): Starte Server auf Cloudflare (wrangler deploy)…", 0.74)
            rc_d, out_d = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                return False, (
                    "Stopp bei Schritt D (Server-Deploy): "
                    + translate_teleport_cli_error(out_d, "wrangler deploy fehlgeschlagen — siehe Details.")
                )

            deployed_url = extract_workers_dev_url_from_output(out_d) or pre_deployed_url
            eff_worker_url = cur_worker
            if deployed_url:
                self.append_log(f"Live-Deploy-URL erkannt: {deployed_url}")
                if not cur_worker:
                    eff_worker_url = deployed_url
                    changed_vars = sync_wrangler_vars(
                        repo_dir,
                        {
                            "WEBHOOK_URL": f"{deployed_url}/",
                            "WEBAPP_URL": deployed_url,
                            "ALLOWED_ORIGINS": deployed_url,
                        },
                    )
                    if changed_vars:
                        self._set_status("Schritt D (URL-Sync): Übernehme neue Live-URL auf Cloudflare…", 0.79)
                        rc_d2, out_d2 = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
                        if rc_d2 == 0:
                            self.append_log("Neue Live-URL (WEBHOOK_URL/WEBAPP_URL/ALLOWED_ORIGINS) live auf Cloudflare aktiviert.")
                        else:
                            self.append_log(
                                "Hinweis: Zweiter Deploy für Live-URL-Variablen fehlgeschlagen — "
                                + translate_teleport_cli_error(out_d2, "bitte später einmal „Server starten“ klicken.")
                            )
                GLib.idle_add(self._apply_deployed_worker_url_on_main, deployed_url, repo_dir)

            # Step E: Webhook & Bot API 10.5 Auto-Setup
            if not eff_worker_url.startswith("https://"):
                return (
                    False,
                    "Stopp bei Schritt E (Bot-Webhook): Keine gültige https:// Server-URL erkannt — bitte unter „Erweitert“ prüfen.",
                )
            self._set_status("Schritt E: Verbinde Telegram-Webhook & Bot-Schutzsperre…", 0.85)
            bot_env = {"TP_SETUP_BOT_TOKEN": bot_tok_eff} if bot_tok_eff else None
            rc_wh, out_wh = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", eff_worker_url, "--vault-dir", vault_dir],
                repo_dir,
                bot_env,
            )
            if rc_wh != 0:
                return False, (
                    "Stopp bei Schritt E (Telegram-Webhook): "
                    + translate_teleport_cli_error(out_wh, "Webhook konnte nicht gesetzt werden — siehe Details.")
                )

            # Sync catalog storage_channels AFTER set-webhook so brand-new empty D1 tables are already initialized.
            self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name)

            argv_bot = [
                "npx",
                "tsx",
                "scripts/admin-ops.ts",
                "bot-auto-setup",
                "--worker-url",
                eff_worker_url,
                "--vault-dir",
                vault_dir,
            ]
            if standby_csv:
                argv_bot.extend(["--standby-urls", standby_csv])
            bot_setup_deferred_quota = False
            rc_bot, out_bot = self._exec_sync_host(argv_bot, repo_dir, bot_env)
            if rc_bot != 0:
                if is_d1_daily_write_quota_output(out_bot):
                    bot_setup_deferred_quota = True
                    self.append_log(
                        "Hinweis: Server & Telegram-Webhook sind live! Nur „Bot-Auto-Setup“ wurde wegen des "
                        "Cloudflare-D1-Tageslimits (100.000 Schreibzugriffe, Replay-Schutz-Nonce) übersprungen. "
                        "Prüfe jetzt direkt den Live-Verbindungstest (Schritt F) — Bot-Feineinstellung nach "
                        "01:05 Uhr MEZ / 02:05 Uhr MESZ einfach einmal nachholen."
                    )
                else:
                    return False, (
                        "Stopp bei Schritt E (Bot-Auto-Setup): "
                        + translate_teleport_cli_error(out_bot, "Bot-Einrichtung fehlgeschlagen — siehe Details.")
                    )

            # Step F: Smoke-Test (read-only — works even when D1 daily write quota is exhausted!)
            self._set_status("Schritt F: Starte Live-Verbindungstest…", 0.94)
            health_secret = load_vault_secrets_0600(vault_dir).get("HEALTH_SECRET", "").strip()
            smoke_env = {"HEALTH_SECRET": health_secret} if health_secret else None
            rc_f, out_f = self._exec_sync_host(["node", "scripts/smoke-test-live.mjs", eff_worker_url], repo_dir, smoke_env)
            pass_cnt = len(re.findall(r"^PASS:", out_f, flags=re.MULTILINE))
            fail_cnt = len(re.findall(r"^FAIL:", out_f, flags=re.MULTILINE))

            def _mark_verified() -> bool:
                if rc_f == 0:
                    self._cf_live_verified = True
                    self._update_cloudflare_sidebar_badge()
                self._trigger_silent_vault_sync_check(False, True)
                return False

            GLib.idle_add(_mark_verified)
            if rc_f != 0:
                return (
                    False,
                    f"Stopp bei Schritt F (Verbindungstest): {pass_cnt} OK, {fail_cnt} Fehler — Server & Bot sind aber bereits gestartet.",
                )
            if bot_setup_deferred_quota:
                return (
                    True,
                    f"Server & Webhook sind live unter {eff_worker_url} ({pass_cnt} Tests OK)! "
                    "Hinweis: Bot-Auto-Setup wegen Cloudflare-Tageslimit übersprungen — ab 01:05 Uhr MEZ / 02:05 Uhr MESZ "
                    "einfach 1x „Bot automatisch einrichten“ klicken.",
                )
            return True, f"Alles fertig eingerichtet (B–F)! Live unter {eff_worker_url} ({pass_cnt} Tests OK)."

        self._run_background("Cloudflare komplett einrichten (B–F)", task)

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
            rc_d, out_d = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                return False, "Server-Start fehlgeschlagen — siehe Details."
            deployed_url = extract_workers_dev_url_from_output(out_d)
            if deployed_url:
                self.append_log(f"Live-Deploy-URL erkannt: {deployed_url}")
                GLib.idle_add(self._apply_deployed_worker_url_on_main, deployed_url, repo_dir)
            self._set_status("Synchronisiere Speicherkanäle aus Katalog nach D1…", 0.92)
            self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name)
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            if deployed_url:
                return True, f"Tabellen bereit & Server gestartet ({deployed_url})!"
            return True, "Tabellen bereit & TelePort-Server erfolgreich gestartet!"

        self._run_background("Tabellen prüfen & Server starten", task)

    def _refresh_github_secrets_status_ui(self) -> None:
        if not hasattr(self, "gh_secrets_status_row"):
            return
        vault_dir = self.vault_dir_row.get_text().strip()
        sec_path = Path(vault_dir) / "github-apk-secrets.json"
        if sec_path.is_file():
            self.gh_secrets_status_row.set_subtitle(
                GLib.markup_escape_text("✅ github-apk-secrets.json liegt lokal im Tresor bereit")
            )
            self._update_status_pill(self.gh_secrets_status_pill, "Bereit", "tp-pill-active")
        else:
            self.gh_secrets_status_row.set_subtitle(
                GLib.markup_escape_text("⚠️ github-apk-secrets.json fehlt — zuerst Schritt 1 („Alle Schlüssel erstellen“) ausführen")
            )
            self._update_status_pill(self.gh_secrets_status_pill, "Fehlt", "tp-pill-waiting")

    def _apply_github_auth_ui(
        self,
        gh_info: dict,
        remote_secrets: Optional[List[str]] = None,
        detected_repo: str = "",
    ) -> bool:
        """Updates Step 3 status pills, smart button highlights, sidebar badge, and overview accounts row."""
        self._last_gh_auth_info = dict(gh_info) if isinstance(gh_info, dict) else {}
        if remote_secrets is not None:
            self._last_gh_remote_secrets = list(remote_secrets)
        elif not self._last_gh_auth_info.get("logged_in"):
            self._last_gh_remote_secrets = None

        if detected_repo and hasattr(self, "github_repo_row") and not self.github_repo_row.get_text().strip():
            self.github_repo_row.set_text(detected_repo)
            self.show_toast(f"GitHub-Projekt automatisch erkannt: {detected_repo}", timeout=3)

        st = str(self._last_gh_auth_info.get("status") or "")
        acct = str(self._last_gh_auth_info.get("account") or "").strip()
        missing_scopes = list(self._last_gh_auth_info.get("missing_scopes") or [])
        logged_in = bool(self._last_gh_auth_info.get("logged_in"))
        gh_repo = normalize_github_repo(self.github_repo_row.get_text().strip()) if hasattr(self, "github_repo_row") else ""
        has_local_sec = (Path(self.vault_dir_row.get_text().strip()) / "github-apk-secrets.json").is_file()

        if hasattr(self, "gh_status_row") and hasattr(self, "gh_status_pill"):
            if st == "logged_in":
                who = f" als @{acct}" if acct else ""
                self.gh_status_row.set_subtitle(GLib.markup_escape_text(f"✅ Mit GitHub verbunden{who} (Berechtigungen OK)"))
                self._update_status_pill(self.gh_status_pill, "Angemeldet", "tp-pill-active")
            elif st == "missing_scopes":
                who = f" als @{acct}" if acct else ""
                miss_s = ", ".join(missing_scopes)
                self.gh_status_row.set_subtitle(
                    GLib.markup_escape_text(f"⚠️ Verbunden{who}, aber Berechtigung fehlt ({miss_s}) — klicke „Rechte ergänzen“")
                )
                self._update_status_pill(self.gh_status_pill, "Rechte fehlen", "tp-pill-waiting")
            elif st == "expired":
                self.gh_status_row.set_subtitle(
                    GLib.markup_escape_text("⚠️ GitHub-Anmeldung abgelaufen — bitte neu anmelden")
                )
                self._update_status_pill(self.gh_status_pill, "Abgelaufen", "tp-pill-waiting")
            elif st == "missing_cli":
                self.gh_status_row.set_subtitle(
                    GLib.markup_escape_text("⚠️ GitHub CLI (gh) nicht gefunden — optional installieren")
                )
                self._update_status_pill(self.gh_status_pill, "Fehlt", "tp-pill-revoked")
            else:
                self.gh_status_row.set_subtitle(
                    GLib.markup_escape_text("⚪ Noch nicht angemeldet — klicke „Anmelden“ oder direkt auf „App bauen“")
                )
                self._update_status_pill(self.gh_status_pill, "Nicht angemeldet", "tp-pill-neutral")

        if hasattr(self, "gh_login_btn") and hasattr(self, "gh_login_row"):
            if st == "logged_in":
                self.gh_login_row.set_subtitle(
                    GLib.markup_escape_text(f"✅ Aktiv angemeldet als @{acct} — kein erneuter Login nötig" if acct else "✅ Aktiv bei GitHub angemeldet")
                )
                self.gh_login_btn.set_label("Konto wechseln")
                self.gh_login_btn.remove_css_class("suggested-action")
                self.gh_login_btn.add_css_class("flat")
            elif st == "missing_scopes":
                self.gh_login_row.set_subtitle(
                    GLib.markup_escape_text(f"Ergänzt fehlende Berechtigung(en): {', '.join(missing_scopes)}")
                )
                self.gh_login_btn.set_label("Rechte ergänzen")
                self.gh_login_btn.remove_css_class("flat")
                self.gh_login_btn.add_css_class("suggested-action")
            elif st == "expired":
                self.gh_login_row.set_subtitle(GLib.markup_escape_text("Sitzung abgelaufen — im Browser neu bestätigen"))
                self.gh_login_btn.set_label("Neu anmelden")
                self.gh_login_btn.remove_css_class("flat")
                self.gh_login_btn.add_css_class("suggested-action")
            else:
                self.gh_login_row.set_subtitle(GLib.markup_escape_text("Einmaliger Login im Browser (erkennt aktive Anmeldung automatisch)"))
                self.gh_login_btn.set_label("Anmelden")
                self.gh_login_btn.remove_css_class("flat")
                if st != "missing_cli":
                    self.gh_login_btn.add_css_class("suggested-action")
                else:
                    self.gh_login_btn.remove_css_class("suggested-action")

        # Smart Step 2 & Step 3 highlighting based on remote GitHub APK secrets
        cur_remote = getattr(self, "_last_gh_remote_secrets", None)
        present_cnt = (
            sum(1 for k in REQUIRED_GITHUB_APK_SECRETS if k in cur_remote)
            if isinstance(cur_remote, list)
            else -1
        )
        all_remote_ok = present_cnt == len(REQUIRED_GITHUB_APK_SECRETS)

        if hasattr(self, "gh_push_secrets_btn") and hasattr(self, "gh_push_secrets_pill") and hasattr(self, "gh_push_secrets_row"):
            if all_remote_ok and st == "logged_in":
                self.gh_push_secrets_row.set_subtitle(
                    GLib.markup_escape_text(f"✅ Alle 4 Signier-Daten sind bereits in {gh_repo} hinterlegt")
                )
                self._update_status_pill(self.gh_push_secrets_pill, "4/4 auf GitHub", "tp-pill-active")
                self.gh_push_secrets_pill.set_visible(True)
                self.gh_push_secrets_btn.set_label("Erneut senden")
                self.gh_push_secrets_btn.remove_css_class("suggested-action")
                self.gh_push_secrets_btn.add_css_class("flat")
            elif present_cnt >= 0 and st == "logged_in":
                self.gh_push_secrets_row.set_subtitle(
                    GLib.markup_escape_text(
                        f"Noch {len(REQUIRED_GITHUB_APK_SECRETS) - present_cnt} von 4 Signier-Daten in {gh_repo} offen"
                    )
                )
                self._update_status_pill(self.gh_push_secrets_pill, f"{present_cnt}/4 gesetzt", "tp-pill-waiting")
                self.gh_push_secrets_pill.set_visible(True)
                self.gh_push_secrets_btn.set_label("Übertragen")
                self.gh_push_secrets_btn.remove_css_class("flat")
                if has_local_sec:
                    self.gh_push_secrets_btn.add_css_class("suggested-action")
                else:
                    self.gh_push_secrets_btn.remove_css_class("suggested-action")
            else:
                self.gh_push_secrets_row.set_subtitle(
                    GLib.markup_escape_text("Speichert die 4 Signier-Daten sicher in deinem GitHub-Projekt")
                )
                self.gh_push_secrets_pill.set_visible(False)
                self.gh_push_secrets_btn.set_label("Übertragen")
                self.gh_push_secrets_btn.remove_css_class("flat")
                if logged_in and st == "logged_in" and has_local_sec:
                    self.gh_push_secrets_btn.add_css_class("suggested-action")
                else:
                    self.gh_push_secrets_btn.remove_css_class("suggested-action")

        if hasattr(self, "gh_build_btn"):
            if st == "logged_in" and is_valid_github_repo(gh_repo) and all_remote_ok:
                self.gh_build_btn.add_css_class("suggested-action")
            else:
                self.gh_build_btn.remove_css_class("suggested-action")

        self._update_github_sidebar_badge()
        self._refresh_overview_accounts_row()
        return False

    def _refresh_github_step_status(self, force: bool = False) -> None:
        """Checks gh CLI login & scopes, resolves owner/repo (git or gh repo list), and checks remote APK secrets."""
        self._refresh_github_secrets_status_ui()
        if not hasattr(self, "gh_status_row"):
            return
        if getattr(self, "_gh_status_in_flight", False):
            return
        if not force and getattr(self, "_gh_status_checked_once", False):
            return
        self._gh_status_in_flight = True
        repo_dir = self.repo_dir_row.get_text().strip()
        cur_gh = normalize_github_repo(self.github_repo_row.get_text().strip())
        if force:
            self._update_status_pill(self.gh_status_pill, "Prüft…", "tp-pill-neutral")

        def _bg() -> None:
            try:
                cwd_eff = repo_dir if (repo_dir and os.path.isdir(repo_dir)) else str(Path.home())
                rc, out = self._exec_quiet_host([gh_binary(), "auth", "status"], cwd_eff, timeout=10)
                gh_info = parse_gh_auth_status_output(rc, out)
                detected_repo = ""
                eff_repo = cur_gh if is_valid_github_repo(cur_gh) else ""
                if gh_info.get("logged_in") and not eff_repo:
                    detected_repo = self._detect_github_repo_via_gh_quiet(
                        repo_dir, current_user=str(gh_info.get("account") or "")
                    )
                    if detected_repo:
                        eff_repo = detected_repo
                remote_secrets: Optional[List[str]] = None
                if gh_info.get("status") == "logged_in" and eff_repo:
                    remote_secrets = self._fetch_github_remote_secrets_quiet(repo_dir, eff_repo)

                def _apply() -> bool:
                    self._gh_status_checked_once = True
                    self._apply_github_auth_ui(gh_info, remote_secrets=remote_secrets, detected_repo=detected_repo)
                    return False

                GLib.idle_add(_apply)
            finally:
                self._gh_status_in_flight = False

        threading.Thread(target=_bg, daemon=True).start()

    def _ensure_github_auth_sync(
        self,
        repo_dir: str,
        required_scopes: Tuple[str, ...] = ("repo", "workflow"),
    ) -> Tuple[bool, dict, str]:
        """Checks `gh auth status` and seamlessly triggers browser login or scope refresh if needed."""
        cwd_eff = repo_dir if (repo_dir and os.path.isdir(repo_dir)) else str(Path.home())
        rc, out = self._exec_quiet_host([gh_binary(), "auth", "status"], cwd_eff, timeout=12)
        info = parse_gh_auth_status_output(rc, out)
        st = str(info.get("status") or "")
        if st == "missing_cli":
            GLib.idle_add(self._apply_github_auth_ui, info)
            return False, info, "GitHub CLI (gh) ist nicht installiert."

        missing = [s for s in required_scopes if s in (info.get("missing_scopes") or [])]
        if info.get("logged_in") and not missing:
            GLib.idle_add(self._apply_github_auth_ui, info)
            return True, info, ""

        if info.get("logged_in") and missing:
            self.append_log(
                f"Hinweis: GitHub-Berechtigung(en) fehlen ({', '.join(missing)}) — öffne Browser zur Ergänzung…"
            )
            self._set_status("Öffne Browser für fehlende GitHub-Berechtigungen…", 0.15)
            argv_auth = [gh_binary(), "auth", "refresh", "--hostname", "github.com", "--scopes", "repo,workflow"]
        else:
            self.append_log(
                "Hinweis: Noch nicht bei GitHub angemeldet — öffne automatisch den Browser-Login…"
            )
            self._set_status("Öffne Browser für GitHub-Anmeldung…", 0.15)
            argv_auth = [
                gh_binary(),
                "auth",
                "login",
                "--web",
                "--git-protocol",
                "https",
                "--hostname",
                "github.com",
                "--scopes",
                "workflow",
            ]
        rc_l, _out_l = self._exec_sync_host(argv_auth, cwd_eff, timeout_sec=180.0)
        if rc_l != 0:
            return False, info, "GitHub-Anmeldung wurde abgebrochen oder nicht abgeschlossen."

        rc2, out2 = self._exec_quiet_host([gh_binary(), "auth", "status"], cwd_eff, timeout=12)
        info2 = parse_gh_auth_status_output(rc2, out2)
        GLib.idle_add(self._apply_github_auth_ui, info2)
        if not info2.get("logged_in"):
            return False, info2, "GitHub-Anmeldung konnte nicht bestätigt werden."
        return True, info2, ""

    def _on_open_github_actions(self, _btn: Gtk.Button) -> None:
        gh_repo = normalize_github_repo(self.github_repo_row.get_text().strip())
        if not is_valid_github_repo(gh_repo):
            self.show_toast("Bitte zuerst ein gültiges GitHub-Projekt (owner/repo) eintragen.")
            return
        url = f"https://github.com/{gh_repo}/actions"
        try:
            launcher = Gtk.UriLauncher.new(url)
            launcher.launch(self, None, None)
        except Exception:
            try:
                Gio.AppInfo.launch_default_for_uri(url, None)
            except Exception:
                try:
                    subprocess.Popen(["xdg-open", url])
                except Exception:
                    self.show_toast(f"Öffne im Browser: {url}")

    def _on_gh_auth_login(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_info = getattr(self, "_last_gh_auth_info", None)
        is_scope_refresh = isinstance(gh_info, dict) and str(gh_info.get("status") or "") == "missing_scopes"
        argv = (
            [gh_binary(), "auth", "refresh", "--hostname", "github.com", "--scopes", "repo,workflow"]
            if is_scope_refresh
            else [
                gh_binary(),
                "auth",
                "login",
                "--web",
                "--git-protocol",
                "https",
                "--hostname",
                "github.com",
                "--scopes",
                "workflow",
            ]
        )
        title = "GitHub-Berechtigungen ergänzen" if is_scope_refresh else "Mit GitHub verbinden"
        self._run_background(
            title,
            lambda: (
                lambda r: (r[0] == 0, "Mit GitHub verbunden!" if r[0] == 0 else "GitHub-Login abgebrochen.")
            )(self._exec_sync_host(argv, repo_dir, timeout_sec=180.0)),
            on_complete=lambda _ok, _msg: self._refresh_github_step_status(force=True),
        )

    def _on_push_github_apk_secrets(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo_init = normalize_github_repo(self.github_repo_row.get_text().strip())
        sec_file = str(Path(self.vault_dir_row.get_text().strip()) / "github-apk-secrets.json")
        if not os.path.isfile(sec_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status("Prüfe GitHub-Anmeldung…", 0.15)
            ok_gh, gh_info, gh_err = self._ensure_github_auth_sync(repo_dir, required_scopes=("repo",))
            if not ok_gh:
                return False, gh_err
            gh_repo = gh_repo_init
            if not is_valid_github_repo(gh_repo):
                self._set_status("Suche dein TelePort-Projekt auf GitHub…", 0.30)
                gh_repo = self._detect_github_repo_via_gh_quiet(
                    repo_dir, current_user=str(gh_info.get("account") or "")
                )
                if is_valid_github_repo(gh_repo):
                    GLib.idle_add(self.github_repo_row.set_text, gh_repo)
                else:
                    return False, "Bitte zuerst dein GitHub-Projekt eintragen (z. B. meinname/TelePort)."
            self._set_status(f"Übertrage 4 App-Signier-Secrets nach {gh_repo}…", 0.60)
            if sync_wrangler_github_apk_vars(repo_dir, gh_repo):
                self.append_log(f"APK_GITHUB_REPO & APK_DOWNLOAD_URL automatisch in wrangler.jsonc gespeichert ({gh_repo}).")
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-github-apk-secrets", "--secrets-file", sec_file, "--repo", gh_repo],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Übertragung der App-Signatur zu GitHub fehlgeschlagen.")
            return True, f"App-Signatur übertragen & Download-Link automatisch gespeichert ({gh_repo})!"

        self._run_background(
            "App-Signatur zu GitHub übertragen",
            task,
            on_complete=lambda _ok, _msg: self._refresh_github_step_status(force=True),
        )

    def _on_trigger_github_apk_workflow(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo_init = normalize_github_repo(self.github_repo_row.get_text().strip())
        sec_file = str(Path(self.vault_dir_row.get_text().strip()) / "github-apk-secrets.json")

        def task() -> Tuple[bool, str]:
            self._set_status("Prüfe GitHub-Anmeldung & Rechte…", 0.15)
            ok_gh, gh_info, gh_err = self._ensure_github_auth_sync(repo_dir, required_scopes=("repo", "workflow"))
            if not ok_gh:
                return False, gh_err
            gh_repo = gh_repo_init
            if not is_valid_github_repo(gh_repo):
                self._set_status("Suche dein TelePort-Projekt auf GitHub…", 0.25)
                gh_repo = self._detect_github_repo_via_gh_quiet(
                    repo_dir, current_user=str(gh_info.get("account") or "")
                )
                if is_valid_github_repo(gh_repo):
                    GLib.idle_add(self.github_repo_row.set_text, gh_repo)
                else:
                    return False, "Bitte zuerst dein GitHub-Projekt eintragen (z. B. meinname/TelePort)."

            # Smart check: ensure the 4 APK signing secrets exist on GitHub before starting the workflow!
            self._set_status("Prüfe App-Signier-Secrets auf GitHub…", 0.40)
            remote_sec = self._fetch_github_remote_secrets_quiet(repo_dir, gh_repo)
            missing_sec = (
                [k for k in REQUIRED_GITHUB_APK_SECRETS if k not in remote_sec]
                if isinstance(remote_sec, list)
                else []
            )
            if missing_sec:
                if os.path.isfile(sec_file):
                    self.append_log(
                        f"Auto-Sync: {len(missing_sec)} App-Signier-Secret(s) fehlen noch in {gh_repo} — übertrage automatisch vor dem Build…"
                    )
                    self._set_status("Übertrage fehlende App-Signier-Secrets…", 0.60)
                    rc_s, out_s = self._exec_sync_host(
                        [
                            "npx",
                            "tsx",
                            "scripts/setup-keygen.ts",
                            "push-github-apk-secrets",
                            "--secrets-file",
                            sec_file,
                            "--repo",
                            gh_repo,
                        ],
                        repo_dir,
                    )
                    if rc_s != 0:
                        return False, translate_teleport_cli_error(
                            out_s, "Fehlende App-Signatur konnte nicht automatisch zu GitHub übertragen werden."
                        )
                else:
                    return False, (
                        "App-Signier-Secrets fehlen noch auf GitHub und lokal im Tresor — "
                        "bitte zuerst unter „Einrichtung: Schlüssel“ erstellen."
                    )

            self._set_status(f"Starte Android-App-Bau in {gh_repo}…", 0.85)
            sync_wrangler_github_apk_vars(repo_dir, gh_repo)
            rc, out_wf = self._exec_sync_host(
                [gh_binary(), "workflow", "run", "build-android-apk.yml", "--repo", gh_repo],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out_wf, "Konnte App-Bau nicht starten — siehe Details.")

            def _highlight_actions() -> bool:
                if hasattr(self, "gh_actions_btn"):
                    self.gh_actions_btn.set_visible(True)
                    self.gh_actions_btn.add_css_class("suggested-action")
                return False

            GLib.idle_add(_highlight_actions)
            return True, "App-Bau auf GitHub gestartet! Klicke auf „Build-Fortschritt öffnen“ (Dauer ca. 3 Min.)."

        self._run_background(
            "Android-App-Bau starten",
            task,
            on_complete=lambda _ok, _msg: self._refresh_github_step_status(force=True),
        )

    def _on_run_api_checks(self, _btn: Gtk.Button) -> None:
        if hasattr(self, "api_check_expander"):
            self.api_check_expander.set_expanded(True)
        if hasattr(self, "step6_diag_row"):
            self.step6_diag_row.set_subtitle(GLib.markup_escape_text("Prüfe alle APIs & Verbindungen live…"))
        self._save_step2_fields_to_vault()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        worker_url = (self.cf_worker_url_row.get_text().strip() or self.worker_url_row.get_text().strip()).rstrip("/")
        bot_token = extract_telegram_bot_token(self.bot_token_row.get_text()) or self.bot_token_row.get_text().strip()
        cur_bot_username = self.bot_username_row.get_text().strip()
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
                    if not cur_bot_username and uname and uname != "?":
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
            cf_w_info = parse_wrangler_whoami_output(rc_w, out_w)
            GLib.idle_add(self._apply_cloudflare_auth_ui, cf_w_info)
            if cf_w_info.get("logged_in"):
                uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
                rc_kv, out_kv = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
                has_kv = rc_kv == 0 and "MOVIE_SAVED" in out_kv
                db_str = f"D1 „{db_name}“ ✅" if uuid else f"D1 „{db_name}“ ❌"
                kv_str = "KV MOVIE_SAVED ✅" if has_kv else "KV MOVIE_SAVED ⚠️"
                who_s = f" ({cf_w_info.get('email')})" if cf_w_info.get("email") else ""
                GLib.idle_add(self.chk_cf_row.set_subtitle, GLib.markup_escape_text(f"✅ Cloudflare angemeldet{who_s} | {db_str} | {kv_str}"))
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
                        sec_obj = json.loads(sec_p.read_text(encoding="utf-8"))
                        hs = str(sec_obj.get("HEALTH_SECRET") or sec_obj.get("TELEPORT_HEALTH_SECRET") or "").strip()
                        if hs:
                            h_headers["X-Health-Secret"] = hs
                    except Exception:
                        pass
                c_h, d_h, e_h = _http_json(f"{worker_url}/health", h_headers)
                if c_h == 200 and isinstance(d_h, dict) and d_h.get("ok"):
                    d1_tag = f", D1={d_h.get('d1')}" if d_h.get("d1") else ""
                    def _mark_health_ok(msg: str = f"✅ Server online ({worker_url}, status={d_h.get('status', 'ok')}{d1_tag})") -> bool:
                        self.chk_health_row.set_subtitle(GLib.markup_escape_text(msg))
                        self._cf_live_verified = True
                        self._update_cloudflare_sidebar_badge()
                        return False
                    GLib.idle_add(_mark_health_ok)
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
                        GLib.markup_escape_text("⚠️ Prüf-Schlüssel weicht vom Server ab (HTTP 403) — Zugangsdaten unter „Einrichtung: Server & Bot“ erneut senden"),
                    )
                    fail_cnt += 1
                elif c_h == 503:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("❌ Cloud-Datenbank nicht verfügbar (HTTP 503) — unter „Einrichtung: Server & Bot“ prüfen"),
                    )
                    fail_cnt += 1
                else:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text(f"❌ Server nicht erreichbar (HTTP {c_h}): {redact_sensitive_log_text(str(e_h or ''))}"),
                    )
                    fail_cnt += 1

            # 6. Admin-Signatur (X-Admin-Sig) — füllt bei Erfolg auch das Cockpit-Cache kostenlos mit
            self._set_status("6/6 Prüfe Tresor-Schlüssel gegen Server…", 0.92)
            if not worker_url.startswith("https://"):
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Wartet auf gültige https:// Server-Adresse"))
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
                                f"✅ Tresor-Schlüssel akzeptiert ({u_cnt} Nutzer, {d_cnt} Geräte, Schlüssel v{parsed.get('current_key_version', 1)})"
                            ),
                        )
                    except Exception:
                        GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("✅ Tresor-Schlüssel akzeptiert!"))
                    ok_cnt += 1
                else:
                    warn_info = classify_cli_http_warning(out_a)
                    err_txt = f"❌ {warn_info[1]}" if warn_info else "❌ Tresor-Schlüssel abgelehnt — bitte Zugangsdaten unter „Einrichtung: Server & Bot“ erneut senden"
                    GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text(err_txt))
                    fail_cnt += 1
            else:
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Noch kein lokaler Tresor-Schlüssel (unter „Einrichtung: Schlüssel“ erstellen)"))

            summary = f"Prüfung fertig: {ok_cnt} OK" + (f", {fail_cnt} Fehler" if fail_cnt else " (alles grün!)")
            GLib.idle_add(self.api_check_expander.set_subtitle, GLib.markup_escape_text(summary))
            if hasattr(self, "step6_diag_row"):
                GLib.idle_add(self.step6_diag_row.set_subtitle, GLib.markup_escape_text(summary))
            return fail_cnt == 0, summary

        self._run_background("Alle APIs & Verbindungen prüfen", task)
