"""TelePort Setup Studio — SetupValidationMixin: Autofill UI, live entry validation, debounced handlers, Telegram getMe/getUpdates & auth hints."""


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



class SetupValidationMixin:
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
