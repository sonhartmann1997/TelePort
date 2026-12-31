"""TelePort Setup Studio — SetupGithubChecksMixin: GitHub Actions APK secrets/build/status & live API checks."""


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



class SetupGithubChecksMixin:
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
