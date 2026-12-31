"""TelePort Setup Studio — SetupCloudflareMixin: Keygen, vault backup/restore, D1/KV/secrets, autofill conflicts & all-in-one Cloudflare deploy."""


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



class SetupCloudflareMixin:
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
