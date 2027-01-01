"""TelePort Setup Studio — OpsOfflineMixin: Facade inheriting bots/mesh & LAN/offline sub-mixins; hosts D1 backup/status, health, beacon, shamir & emergency DB."""


import base64
import ctypes
import ctypes.util
import hashlib
import hmac
import json
import os
import re
import shutil
import socket
import subprocess
import threading
import time
import urllib.error
import urllib.request
from collections import deque
from pathlib import Path
from typing import Deque, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gio, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    DEFAULT_OFFLINE_VAULT_DIR,
    OFFLINE_MIN_FREE_BYTES,
    build_host_command,
    extract_json_array_from_output,
    extract_json_object_from_output,
    extract_telegram_bot_token,
    fetch_telegram_bot_username,
    filter_active_lan_beam_keys,
    find_local_lan_ipv4,
    is_valid_telegram_bot_token,
    load_vault_secrets_0600,
    sanitize_channel_ids_input,
    save_config,
    validate_https_url,
)

from studio_modules.helpers_diagnostics import (
    bot_status_pill_info,
    check_telegram_webhook_live,
    check_worker_health_live,
    guest_pass_status_pill_info,
    proposal_status_pill_info,
    translate_teleport_cli_error,
    wish_status_pill_info,
)

# LAN-Beam hardening constants
_LAN_MAX_CONCURRENT_CLIENTS = 16
_LAN_RATE_WINDOW_SEC = 10.0
_LAN_RATE_MAX_REQS_PER_IP = 120
_LAN_AUTH_FAIL_WINDOW_SEC = 60.0
_LAN_AUTH_FAIL_MAX_PER_IP = 20
_LAN_NONCE_RETENTION_SEC = 65
_LAN_MAX_SEEN_NONCES = 16384
_LAN_KEYS_TTL_SEC = 60.0
_LAN_KEYS_MAX_STALE_SEC = 300.0


from studio_modules.helpers_ed25519 import verify_ed25519_in_process  # noqa: F401
from studio_modules.mixin_ops_bots_mesh import OpsBotsMeshMixin
from studio_modules.mixin_ops_lan_offline import OpsLanOfflineMixin


class OpsOfflineMixin(OpsBotsMeshMixin, OpsLanOfflineMixin):
    def _ensure_private_dir_0700(path: Path) -> None:
        path.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(path, 0o700)
        except OSError:
            pass

    @staticmethod
    def _chmod_file_0600(path: object) -> None:
        try:
            p = Path(str(path))
            if p.is_file():
                os.chmod(p, 0o600)
        except OSError:
            pass

    @staticmethod
    def _format_file_size(num_bytes: int) -> str:
        n = max(0, int(num_bytes or 0))
        if n >= 1024 * 1024 * 1024:
            return f"{n / (1024.0 ** 3):.2f} GB"
        if n >= 1024 * 1024:
            return f"{n / (1024.0 ** 2):.2f} MB"
        if n >= 1024:
            return f"{n / 1024.0:.1f} KB"
        return f"{n} B"

    def _format_file_meta(self, path: Path) -> str:
        try:
            st = path.stat()
            dt_str = time.strftime("%d.%m.%Y %H:%M", time.localtime(st.st_mtime))
            return f"{dt_str} · {self._format_file_size(st.st_size)}"
        except OSError:
            return time.strftime("%d.%m.%Y %H:%M")

    def _open_path_in_file_manager(self, path: Path) -> None:
        target = path if path.is_dir() else path.parent
        self._ensure_private_dir_0700(target)
        try:
            launcher = Gtk.UriLauncher.new(target.resolve().as_uri())
            launcher.launch(self, None, None)
        except Exception:
            try:
                subprocess.Popen(["xdg-open", str(target.resolve())])
            except Exception as exc:
                self.show_toast(f"Ordner konnte nicht geöffnet werden: {exc}")

    def _on_open_backup_dir(self, _btn: Optional[Gtk.Button] = None) -> None:
        raw_dir = self.backup_dir_row.get_text().strip() if hasattr(self, "backup_dir_row") else str(self.cfg.get("backup_dir") or "")
        if not raw_dir:
            self.show_toast("Kein Sicherungs-Ordner konfiguriert.")
            return
        self._open_path_in_file_manager(Path(raw_dir))

    @staticmethod
    def _configure_file_dialog_initial(
        dialog: Gtk.FileDialog,
        initial_dir: Path,
        glob_patterns: Tuple[str, ...] = (),
        *,
        newest_subdir_with_chunks: bool = False,
    ) -> None:
        try:
            if not initial_dir.is_dir():
                return
            if newest_subdir_with_chunks:
                cand_dirs = [
                    p
                    for p in initial_dir.iterdir()
                    if p.is_dir() and any(p.glob("chunk_*.bin"))
                ]
                target_dir = max(cand_dirs, key=lambda p: p.stat().st_mtime) if cand_dirs else initial_dir
                dialog.set_initial_folder(Gio.File.new_for_path(str(target_dir.resolve())))
                return
            dialog.set_initial_folder(Gio.File.new_for_path(str(initial_dir.resolve())))
            for pat in glob_patterns:
                matches = [p for p in initial_dir.glob(pat) if p.is_file()]
                if matches:
                    newest = max(matches, key=lambda p: p.stat().st_mtime)
                    dialog.set_initial_file(Gio.File.new_for_path(str(newest.resolve())))
                    break
        except Exception:
            pass

    def _get_lan_state_lock(self) -> threading.Lock:
        lock = getattr(self, "_lan_state_lock", None)
        if lock is None:
            lock = threading.Lock()
            self._lan_state_lock = lock
        return lock

    def _on_create_d1_backup(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        self._ensure_private_dir_0700(bkp_dir)
        out_path = bkp_dir / f"{db_name}-backup-{time.strftime('%Y%m%d-%H%M%S')}.sql"
        out_file = str(out_path)

        def _do_backup() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "export", db_name, "--remote", f"--output={out_file}"],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Cloud-Datenbank-Sicherung fehlgeschlagen.")
            self._chmod_file_0600(out_path)
            meta = self._format_file_meta(out_path)

            def _upd_ui() -> bool:
                if hasattr(self, "d1_last_backup_row"):
                    self.d1_last_backup_row.set_subtitle(
                        GLib.markup_escape_text(f"{out_path.name} · {meta} (geschützt gespeichert)")
                    )
                    self.d1_last_backup_row.set_visible(True)
                return False

            GLib.idle_add(_upd_ui)
            return True, f"Sicherung gespeichert: {out_path.name} ({meta})"

        self._run_background(
            "Cloud-Datenbank sichern",
            _do_backup,
            success_toast_action=("Ordner öffnen", lambda d=bkp_dir: self._open_path_in_file_manager(d)),
        )

    def _on_save_tg_d1_backup_config(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        vault_dir = self.vault_dir_row.get_text().strip()
        chat_id = self.tg_d1_backup_chat_row.get_text().strip() if hasattr(self, "tg_d1_backup_chat_row") else ""
        cron_on = bool(self.tg_d1_backup_cron_switch.get_active()) if hasattr(self, "tg_d1_backup_cron_switch") else False
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst eine gültige HTTPS Server-Adresse eintragen.")
            return
        if not chat_id or not chat_id.startswith("-"):
            self.show_toast("Bitte eine private Kanal-/Gruppen-ID (-100...) angeben.")
            return
        self.cfg["tg_d1_backup_chat_id"] = chat_id
        self.cfg["tg_d1_backup_cron"] = cron_on
        save_config(self.cfg)

        def _task() -> Tuple[bool, str]:
            argv = [
                "npx",
                "tsx",
                "scripts/admin-ops.ts",
                "tg-backup-config",
                "--worker-url",
                worker_url,
                "--vault-dir",
                vault_dir,
                "--chat-id",
                chat_id,
                "--enabled",
                "true",
                "--cron",
                "true" if cron_on else "false",
            ]
            rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Telegram-Backup-Konfiguration fehlgeschlagen.")
            return True, "Zero-Knowledge Telegram-Backup gespeichert (Cron: " + ("aktiv" if cron_on else "manuell") + ")."

        self._run_background("Telegram-Backup konfigurieren", _task)

    def _on_run_tg_d1_backup_now(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        vault_dir = self.vault_dir_row.get_text().strip()
        chat_id = self.tg_d1_backup_chat_row.get_text().strip() if hasattr(self, "tg_d1_backup_chat_row") else ""
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst eine gültige HTTPS Server-Adresse eintragen.")
            return

        def _task() -> Tuple[bool, str]:
            argv = [
                "npx",
                "tsx",
                "scripts/admin-ops.ts",
                "tg-backup-now",
                "--worker-url",
                worker_url,
                "--vault-dir",
                vault_dir,
            ]
            if chat_id:
                argv.extend(["--chat-id", chat_id])
            rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Verschlüsseltes Telegram-Backup fehlgeschlagen.")
            return True, "Zero-Knowledge D1-Backup (tp_bk_*.bin) erfolgreich an Telegram gesendet."

        self._run_background("Zero-Knowledge D1-Backup auf Telegram", _task)

    def _on_decrypt_tg_d1_backup(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        dialog = Gtk.FileDialog(title="Verschlüsselte Telegram-Backup-Datei (tp_bk_*.bin) wählen")

        def _on_done(dlg, res):
            try:
                f = dlg.open_finish(res)
                in_path = f.get_path() if f else ""
            except Exception:
                return
            if not in_path:
                return
            state_dir = os.path.join(os.path.expanduser("~"), ".local", "state", "teleport-import")
            os.makedirs(state_dir, mode=0o700, exist_ok=True)
            try:
                os.chmod(state_dir, 0o700)
            except OSError:
                pass
            base_stem = os.path.splitext(os.path.basename(in_path))[0]
            out_path = os.path.join(state_dir, f"{base_stem}.decrypted.json")

            def _task() -> Tuple[bool, str]:
                argv = [
                    "npx",
                    "tsx",
                    "scripts/admin-ops.ts",
                    "tg-backup-decrypt",
                    "--vault-dir",
                    vault_dir,
                    "--in",
                    in_path,
                    "--out",
                    out_path,
                ]
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Entschlüsselung der Backup-Datei fehlgeschlagen.")
                return True, f"Backup offline entschlüsselt gespeichert unter: {out_path}"

            self._run_background("Telegram-Backup offline entschlüsseln", _task)

        dialog.open(self, None, _on_done)

    def _on_query_d1_status(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            now_ms = int(time.time() * 1000)
            sql_full = (
                "SELECT "
                "(SELECT catalog_revision_id FROM system_meta WHERE id = 1) AS rev, "
                "(SELECT current_key_version FROM system_meta WHERE id = 1) AS kv, "
                "(SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0) AS catalog_cnt, "
                "(SELECT COUNT(*) FROM media_sources WHERE is_deleted = 0) AS sources_cnt, "
                "(SELECT COUNT(*) FROM allowed_users WHERE status = 'active') AS users_cnt, "
                "(SELECT COUNT(*) FROM user_devices WHERE revoked_at IS NULL) AS devices_cnt, "
                "(SELECT COUNT(*) FROM key_envelopes WHERE status = 'active') AS env_cnt, "
                "(SELECT COUNT(*) FROM storage_channels) AS ch_total, "
                "(SELECT COUNT(*) FROM storage_channels WHERE is_active = 1) AS ch_active, "
                "(SELECT COUNT(*) FROM delivery_bots) AS bots_total, "
                f"(SELECT COUNT(*) FROM delivery_bots WHERE is_active = 1 AND (flood_until IS NULL OR flood_until <= {now_ms})) AS bots_active, "
                f"(SELECT COUNT(*) FROM delivery_bots WHERE is_active = 1 AND flood_until > {now_ms}) AS bots_flood;"
            )
            rc, out = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql_full],
                repo_dir,
            )
            if (rc != 0 or "[" not in out) and "no such table" in out.lower():
                sql_compat = (
                    "SELECT "
                    "(SELECT catalog_revision_id FROM system_meta WHERE id = 1) AS rev, "
                    "(SELECT current_key_version FROM system_meta WHERE id = 1) AS kv, "
                    "(SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0) AS catalog_cnt, "
                    "(SELECT COUNT(*) FROM media_sources WHERE is_deleted = 0) AS sources_cnt, "
                    "(SELECT COUNT(*) FROM allowed_users WHERE status = 'active') AS users_cnt, "
                    "(SELECT COUNT(*) FROM user_devices WHERE revoked_at IS NULL) AS devices_cnt, "
                    "(SELECT COUNT(*) FROM key_envelopes WHERE status = 'active') AS env_cnt, "
                    "(SELECT COUNT(*) FROM storage_channels) AS ch_total, "
                    "(SELECT COUNT(*) FROM storage_channels WHERE is_active = 1) AS ch_active;"
                )
                rc, out = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql_compat],
                    repo_dir,
                )
            if rc != 0 or "[" not in out:
                err_txt = translate_teleport_cli_error(out, "D1-Statusabfrage fehlgeschlagen.")
                self._last_d1_stats = {"status": "error", "error": err_txt}
                GLib.idle_add(self._refresh_start_live_ampel)
                return False, err_txt
            try:
                arr = extract_json_array_from_output(out)
                row = (arr[0].get("results") or [{}])[0]
                size_bytes = int((arr[0].get("meta") or {}).get("size_after") or 0)
                stats = {
                    "status": "ok",
                    "catalog_loaded": True,
                    "bots_loaded": True,
                    "rev": int(row.get("rev") or 0),
                    "kv": max(1, int(row.get("kv") or 1)),
                    "catalog_cnt": int(row.get("catalog_cnt") or 0),
                    "sources_cnt": int(row.get("sources_cnt") or 0),
                    "users_cnt": int(row.get("users_cnt") or 0),
                    "devices_cnt": int(row.get("devices_cnt") or 0),
                    "env_cnt": int(row.get("env_cnt") or 0),
                    "ch_total": int(row.get("ch_total") or 0),
                    "ch_active": int(row.get("ch_active") or 0),
                    "bots_total": int(row.get("bots_total") or 0),
                    "bots_active": int(row.get("bots_active") or 0),
                    "bots_flood": int(row.get("bots_flood") or 0),
                    "size_bytes": size_bytes,
                }
                self._last_d1_stats = stats

                def _apply_stats() -> bool:
                    self._mirror_d1_rev_kv_to_import_rows(stats["rev"], stats["kv"])
                    self._apply_d1_stats_to_admin_rows(stats)
                    self._refresh_start_live_ampel()
                    return False

                GLib.idle_add(_apply_stats)
                summary = (
                    f"{stats['catalog_cnt']:,} Titel · {stats['sources_cnt']:,} Quellen · "
                    f"Rev #{stats['rev']:,} · {stats['ch_active']}/{stats['ch_total']} Kanäle"
                ).replace(",", ".")
                return True, f"D1-Status geladen: {summary}"
            except Exception as exc:
                return False, f"D1-Antwort konnte nicht gelesen werden ({exc})."

        self._run_background("Einträge zählen", task)

    def _on_check_health(self, _btn: Gtk.Button) -> None:
        base_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not base_url.startswith("https://"):
            self.show_toast(
                "Server-Adresse muss mit https:// beginnen.",
                timeout=6,
                button_label="Server & Bot öffnen",
                on_button_clicked=lambda: self._go_to_step("cloudflare"),
            )
            return
        self.log_toggle_btn.set_active(True)
        vault_dir = self.vault_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            res = check_worker_health_live(vault_dir, base_url, timeout=10.0)
            self._last_health_check_result = res
            self._vault_check_clock_str = time.strftime("%H:%M:%S")
            self.append_log(
                f"Server-/Datenbank-Test [{res.get('http_code', 0)}]: status={res.get('status')} "
                f"latenz={res.get('latency_ms')}ms d1={res.get('d1') or '-'}"
            )
            GLib.idle_add(self._refresh_start_live_ampel)

            st = str(res.get("status") or "")
            lat_ms = res.get("latency_ms")
            lat_txt = f"{int(lat_ms)} ms" if isinstance(lat_ms, (int, float)) else "?"
            d1_state = str(res.get("d1") or "").strip().lower()
            if res.get("ok"):
                if d1_state == "ok":
                    return True, f"Dein TelePort-Server ist online ({lat_txt}) & Datenbank erreichbar!"
                if d1_state == "tier1":
                    return True, f"Server erreichbar ({lat_txt}) — Tipp: Zugangsdaten unter „Einrichtung: Server & Bot“ senden für vollständige Datenbank-Prüfung."
                return True, f"Server erreichbar ({lat_txt}, Datenbank: {d1_state or 'ok'})."
            if st == "not_found":
                return False, "HTTP 404: Server-Prüfadresse nicht gefunden — Adresse unter „Einrichtung: Server & Bot“ prüfen oder neu veröffentlichen."
            if st == "rate_limited":
                return False, "HTTP 429: Cloudflare-Tageslimit erreicht — bitte kurz warten."
            if st == "auth_mismatch":
                return False, "HTTP 403: Prüf-Schlüssel weicht ab — bitte Zugangsdaten unter „Einrichtung: Server & Bot“ erneut senden."
            if st == "d1_error":
                return False, f"HTTP {res.get('http_code') or 503}: Cloud-Datenbank nicht verbunden oder überlastet ({d1_state or 'Fehler'})."
            return False, "TelePort-Server aktuell nicht erreichbar (Offline, DNS oder Zeitüberschreitung — Adresse unter „Einrichtung: Server & Bot“ prüfen)."

        self._run_background(
            "Verbindung testen",
            task,
            error_toast_action=("Server & Bot öffnen", lambda: self._go_to_step("cloudflare")),
        )

    def _on_bot_auto_setup(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        standby_csv = self.hydra_standby_row.get_text().strip()
        bot_tok = self.bot_token_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast(
                "Bitte zuerst unter „Einrichtung: Server & Bot“ eine gültige https:// Server-Adresse eintragen.",
                timeout=6,
                button_label="Server & Bot öffnen",
                on_button_clicked=lambda: self._go_to_step("cloudflare"),
            )
            return

        def task() -> Tuple[bool, str]:
            self._set_status("1/2: Verbinde Telegram-Webhook…", 0.35)
            env_extra = {"TP_SETUP_BOT_TOKEN": bot_tok} if bot_tok else None
            rc_w, out_w = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
                env_extra,
            )
            sec_local = load_vault_secrets_0600(vault_dir)
            eff_tok = (bot_tok or sec_local.get("BOT_TOKEN") or sec_local.get("TELEGRAM_BOT_TOKEN") or "").strip()
            if rc_w != 0:
                if eff_tok:
                    self._last_telegram_webhook_result = check_telegram_webhook_live(eff_tok, worker_url, timeout=5.0)
                else:
                    self._last_telegram_webhook_result = {"status": "webhook_error", "ok": False, "last_error_message": "set-webhook fehlgeschlagen"}
                GLib.idle_add(self._refresh_start_live_ampel)
                return False, translate_teleport_cli_error(
                    out_w, "Webhook konnte nicht aktiviert werden (zuerst Server & Bot fertig einrichten)."
                )

            self._set_status("2/2: Bot-Datenschutz & Ersatz-Adressen einrichten…", 0.75)
            argv = ["npx", "tsx", "scripts/admin-ops.ts", "bot-auto-setup", "--worker-url", worker_url, "--vault-dir", vault_dir]
            if standby_csv:
                argv.extend(["--standby-urls", standby_csv])
            rc_a, out_a = self._exec_sync_host(argv, repo_dir, env_extra)
            if eff_tok:
                wh_live = check_telegram_webhook_live(eff_tok, worker_url, timeout=5.0)
                if wh_live.get("status") != "skipped":
                    self._last_telegram_webhook_result = wh_live
                else:
                    self._last_telegram_webhook_result = {
                        "status": "ok",
                        "ok": True,
                        "expected_url": f"{worker_url}/webhook",
                        "actual_url": f"{worker_url}/webhook",
                    }
            else:
                self._last_telegram_webhook_result = {
                    "status": "ok",
                    "ok": True,
                    "expected_url": f"{worker_url}/webhook",
                    "actual_url": f"{worker_url}/webhook",
                }
            self._vault_check_clock_str = time.strftime("%H:%M:%S")
            GLib.idle_add(self._refresh_start_live_ampel)
            if rc_a != 0:
                return False, translate_teleport_cli_error(
                    out_a, "Bot-Einrichtung fehlgeschlagen (prüfe Bot-Token & Tresor-Schlüssel)."
                )
            return True, "Bot ist geschützt eingerichtet, Webhook aktiv & Ersatz-Adressen gespeichert!"

        self._run_background("Bot automatisch einrichten", task)

    def _on_save_beacon_config(self, _btn: Gtk.Button) -> None:
        bid = self.rec_beacon_row.get_text().strip()
        if not bid:
            self.show_toast("Bitte zuerst eine Telegram-Kanal-ID (-100…) für den Beacon eintragen.")
            return
        self.cfg["beacon_chat_id"] = bid
        save_config(self.cfg)
        if self.beacon_chat_row.get_text().strip() != bid:
            self.beacon_chat_row.set_text(bid)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-beacon-config", "--worker-url", worker_url, "--vault-dir", vault_dir, "--beacon-chat-id", bid],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Beacon-Kanal konnte nicht gespeichert werden.")
            return True, f"Beacon-Kanal {bid} gespeichert!"

        self._run_background("Beacon-Kanal speichern", task)

    def _on_shamir_split(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        self._ensure_private_dir_0700(bkp_dir)
        out_path = bkp_dir / f"shamir-2of3-{time.strftime('%Y%m%d-%H%M%S')}.txt"

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "shamir-split", "--shares", "3", "--threshold", "2", "--vault-dir", vault_dir, "--out", str(out_path)],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Erzeugung der 2-aus-3 Codes fehlgeschlagen.")
            self._chmod_file_0600(out_path)
            meta = self._format_file_meta(out_path)
            GLib.idle_add(
                self.shamir_out_row.set_subtitle,
                GLib.markup_escape_text(f"{out_path.name} · {meta} (geschützt gespeichert)"),
            )
            return True, f"3 Notfall-Codes (2-aus-3) erstellt: {out_path.name} ({meta})"

        self._run_background(
            "2-aus-3-Notfall-Codes erzeugen",
            task,
            success_toast_action=("Ordner öffnen", lambda d=bkp_dir: self._open_path_in_file_manager(d)),
        )

    def _on_shamir_recover(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Datei mit mindestens 2 Notfall-Codes wählen")
        bkp_dir = Path(self.backup_dir_row.get_text().strip() or str(self.cfg.get("backup_dir") or ""))
        self._configure_file_dialog_initial(dialog, bkp_dir, ("shamir-2of3-*.txt", "*.txt"))

        def _on_picked(dlg: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                f = dlg.open_finish(res)
            except Exception:
                return
            if not f or not f.get_path():
                return
            chosen = f.get_path()
            repo_dir = self.repo_dir_row.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()

            def _do_rec() -> None:
                def task() -> Tuple[bool, str]:
                    rc, out = self._exec_sync_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "shamir-recover", "--shares-file", chosen, "--vault-dir", vault_dir],
                        repo_dir,
                    )
                    if rc != 0:
                        return False, translate_teleport_cli_error(
                            out, "Wiederherstellung fehlgeschlagen (mind. 2 gültige 2-aus-3-Notfall-Codes nötig)."
                        )
                    GLib.idle_add(self._refresh_autofill_status)
                    return True, "Alle Tresor-Schlüssel aus den 2-aus-3-Notfall-Codes wiederhergestellt!"

                self._run_background("Schlüssel aus Notfall-Codes retten", task)

            self._confirm_action(
                "Tresor-Schlüssel aus Notfall-Codes wiederherstellen?",
                f"Datei: {Path(chosen).name}. Vorhandene Schlüssel in deinem Tresor-Ordner werden ersetzt.",
                "Ja, wiederherstellen",
                _do_rec,
            )

        dialog.open(self, None, _on_picked)

    def _on_vault_export(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        self._ensure_private_dir_0700(bkp_dir)
        out_path = bkp_dir / f"d1-vault-export-{time.strftime('%Y%m%d-%H%M%S')}.json"

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "vault-export", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", str(out_path)],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Cloud-Tresor-Export fehlgeschlagen.")
            self._chmod_file_0600(out_path)
            meta = self._format_file_meta(out_path)

            def _upd() -> bool:
                if hasattr(self, "vault_db_last_row"):
                    self.vault_db_last_row.set_title(GLib.markup_escape_text("Letzte Komplett-Sicherung"))
                    self.vault_db_last_row.set_subtitle(
                        GLib.markup_escape_text(f"{out_path.name} · {meta} (geschützt gespeichert)")
                    )
                    self.vault_db_last_row.set_visible(True)
                return False

            GLib.idle_add(_upd)
            return True, f"Cloud-Tresor gesichert: {out_path.name} ({meta})"

        self._run_background(
            "Cloud-Tresor sichern",
            task,
            success_toast_action=("Ordner öffnen", lambda d=bkp_dir: self._open_path_in_file_manager(d)),
        )

    def _on_vault_restore(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Cloud-Tresor-Backup (d1-vault-export-*.json) wählen")
        bkp_dir = Path(self.backup_dir_row.get_text().strip() or str(self.cfg.get("backup_dir") or ""))
        self._configure_file_dialog_initial(dialog, bkp_dir, ("d1-vault-export-*.json", "*.json"))

        def _on_picked(dlg: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                f = dlg.open_finish(res)
            except Exception:
                return
            if not f or not f.get_path():
                return
            chosen = f.get_path()
            repo_dir = self.repo_dir_row.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()
            worker_url = self.worker_url_row.get_text().strip()

            def _do_restore() -> None:
                def task() -> Tuple[bool, str]:
                    rc, out = self._exec_sync_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "vault-restore", "--worker-url", worker_url, "--vault-dir", vault_dir, "--in", chosen],
                        repo_dir,
                    )
                    if rc != 0:
                        return False, translate_teleport_cli_error(out, "Cloud-Tresor-Restore fehlgeschlagen.")
                    return True, "Cloud-Tresor sauber auf den Server eingespielt!"

                self._run_background("Cloud-Tresor wiederherstellen", task)

            self._confirm_action(
                "Cloud-Tresor auf Server einspielen?",
                f"Spielt {Path(chosen).name} sicher in kleinen Paketen ein (bestehende Merklisten & Fortschritte bleiben erhalten).",
                "Ja, einspielen",
                _do_restore,
            )

        dialog.open(self, None, _on_picked)

    def _on_build_emergency_db(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        self._ensure_private_dir_0700(bkp_dir)
        out_path = bkp_dir / "catalog.tpdb.bin"

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "build-emergency-db", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", str(out_path)],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Offline-Notfall-DB konnte nicht erzeugt werden.")
            self._chmod_file_0600(out_path)
            meta = self._format_file_meta(out_path)

            def _upd() -> bool:
                if hasattr(self, "vault_db_last_row"):
                    self.vault_db_last_row.set_title(GLib.markup_escape_text("Letzte Offline-Notfall-DB"))
                    self.vault_db_last_row.set_subtitle(
                        GLib.markup_escape_text(f"{out_path.name} · {meta} (geschützt gespeichert)")
                    )
                    self.vault_db_last_row.set_visible(True)
                return False

            GLib.idle_add(_upd)
            return True, f"Offline-Notfall-DB fertig: {out_path.name} ({meta})"

        self._run_background(
            "Offline-Notfall-Datenbank bauen",
            task,
            success_toast_action=("Ordner öffnen", lambda d=bkp_dir: self._open_path_in_file_manager(d)),
        )

    def _on_run_smoke_test(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ eine gültige https:// Server-Adresse eintragen.")
            return
        self.log_toggle_btn.set_active(True)
        sec_local = load_vault_secrets_0600(vault_dir)
        health_secret = (sec_local.get("HEALTH_SECRET") or sec_local.get("TELEPORT_HEALTH_SECRET") or "").strip()

        def task() -> Tuple[bool, str]:
            extra_env = {"HEALTH_SECRET": health_secret} if health_secret else None
            rc, out = self._exec_sync_host(
                ["node", "scripts/smoke-test-live.mjs", worker_url],
                repo_dir,
                extra_env,
            )
            pass_cnt = len(re.findall(r"^PASS:", out, flags=re.MULTILINE))
            fail_cnt = len(re.findall(r"^FAIL:", out, flags=re.MULTILINE))
            if rc == 0:
                return True, f"Live-Smoke-Test bestanden ({pass_cnt} Checks OK)!"
            return False, translate_teleport_cli_error(
                out, f"Live-Smoke-Test fehlgeschlagen ({pass_cnt} PASS, {fail_cnt} FAIL)."
            )

        self._run_background("Live-Smoke-Test", task)
