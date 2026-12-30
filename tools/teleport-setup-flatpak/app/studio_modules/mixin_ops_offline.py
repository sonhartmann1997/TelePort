"""TelePort Setup Studio — OpsOfflineMixin: D1 backup/status, health/bot setup, bots/mesh/beacon/shamir/vault/emergency DB/smoke test, wishes, guest passes, offline vault & LAN beam."""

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

_LIBCRYPTO_LOCK = threading.Lock()
_LIBCRYPTO_HANDLE: Optional[ctypes.CDLL] = None
_LIBCRYPTO_CHECKED = False


def _get_libcrypto() -> Optional[ctypes.CDLL]:
    """Lazily loads OpenSSL libcrypto for native in-process Ed25519 verification."""
    global _LIBCRYPTO_HANDLE, _LIBCRYPTO_CHECKED
    if _LIBCRYPTO_CHECKED:
        return _LIBCRYPTO_HANDLE
    with _LIBCRYPTO_LOCK:
        if _LIBCRYPTO_CHECKED:
            return _LIBCRYPTO_HANDLE
        candidates = []
        found = ctypes.util.find_library("crypto")
        if found:
            candidates.append(found)
        candidates.extend(["libcrypto.so.3", "libcrypto.so.1.1", "libcrypto.dylib"])
        for name in candidates:
            try:
                lib = ctypes.CDLL(name)
                lib.EVP_PKEY_new_raw_public_key.argtypes = [
                    ctypes.c_int,
                    ctypes.c_void_p,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                ]
                lib.EVP_PKEY_new_raw_public_key.restype = ctypes.c_void_p
                lib.EVP_PKEY_free.argtypes = [ctypes.c_void_p]
                lib.EVP_PKEY_free.restype = None
                lib.EVP_MD_CTX_new.argtypes = []
                lib.EVP_MD_CTX_new.restype = ctypes.c_void_p
                lib.EVP_MD_CTX_free.argtypes = [ctypes.c_void_p]
                lib.EVP_MD_CTX_free.restype = None
                lib.EVP_DigestVerifyInit.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                    ctypes.c_void_p,
                ]
                lib.EVP_DigestVerifyInit.restype = ctypes.c_int
                lib.EVP_DigestVerify.argtypes = [
                    ctypes.c_void_p,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                    ctypes.c_char_p,
                    ctypes.c_size_t,
                ]
                lib.EVP_DigestVerify.restype = ctypes.c_int
                _LIBCRYPTO_HANDLE = lib
                break
            except Exception:
                continue
        _LIBCRYPTO_CHECKED = True
        return _LIBCRYPTO_HANDLE


# Pure-Python RFC 8032 Ed25519 verification fallback (used only if neither cryptography nor libcrypto is available)
_ED_P = (1 << 255) - 19
_ED_L = (1 << 252) + 27742317777372353535851937790883648493
_ED_D = (-121665 * pow(121666, _ED_P - 2, _ED_P)) % _ED_P
_ED_I = pow(2, (_ED_P - 1) // 4, _ED_P)
_ED_BY = (4 * pow(5, _ED_P - 2, _ED_P)) % _ED_P


def _ed_recover_x(y: int, sign: int) -> Optional[int]:
    if y >= _ED_P:
        return None
    x2 = ((y * y - 1) * pow(_ED_D * y * y + 1, _ED_P - 2, _ED_P)) % _ED_P
    if x2 == 0:
        return None if sign else 0
    x = pow(x2, (_ED_P + 3) // 8, _ED_P)
    if (x * x - x2) % _ED_P != 0:
        x = (x * _ED_I) % _ED_P
    if (x * x - x2) % _ED_P != 0:
        return None
    if (x & 1) != sign:
        x = _ED_P - x
    return x


def _ed_point_decompress(raw: bytes) -> Optional[Tuple[int, int, int, int]]:
    if len(raw) != 32:
        return None
    y = int.from_bytes(raw, "little")
    sign = y >> 255
    y &= (1 << 255) - 1
    x = _ed_recover_x(y, sign)
    if x is None:
        return None
    return (x, y, 1, (x * y) % _ED_P)


def _ed_point_add(
    p1: Tuple[int, int, int, int], p2: Tuple[int, int, int, int]
) -> Tuple[int, int, int, int]:
    x1, y1, z1, t1 = p1
    x2, y2, z2, t2 = p2
    a = ((y1 - x1) * (y2 - x2)) % _ED_P
    b = ((y1 + x1) * (y2 + x2)) % _ED_P
    c = (t1 * 2 * _ED_D * t2) % _ED_P
    d = (z1 * 2 * z2) % _ED_P
    e = (b - a) % _ED_P
    f = (d - c) % _ED_P
    g = (d + c) % _ED_P
    h = (b + a) % _ED_P
    return ((e * f) % _ED_P, (g * h) % _ED_P, (f * g) % _ED_P, (e * h) % _ED_P)


def _ed_point_mul(s: int, pt: Tuple[int, int, int, int]) -> Tuple[int, int, int, int]:
    res = (0, 1, 1, 0)
    addend = pt
    while s > 0:
        if s & 1:
            res = _ed_point_add(res, addend)
        addend = _ed_point_add(addend, addend)
        s >>= 1
    return res


def _ed_point_equal(p1: Tuple[int, int, int, int], p2: Tuple[int, int, int, int]) -> bool:
    return (p1[0] * p2[2] - p2[0] * p1[2]) % _ED_P == 0 and (p1[1] * p2[2] - p2[1] * p1[2]) % _ED_P == 0


_ED_BX = _ed_recover_x(_ED_BY, 0)
_ED_BASE: Tuple[int, int, int, int] = (_ED_BX or 0, _ED_BY, 1, ((_ED_BX or 0) * _ED_BY) % _ED_P)


def _verify_ed25519_pure_python(pub_bytes: bytes, message: bytes, sig_bytes: bytes) -> bool:
    if len(pub_bytes) != 32 or len(sig_bytes) != 64:
        return False
    a_pt = _ed_point_decompress(pub_bytes)
    r_pt = _ed_point_decompress(sig_bytes[:32])
    if a_pt is None or r_pt is None:
        return False
    s = int.from_bytes(sig_bytes[32:], "little")
    if s >= _ED_L:
        return False
    h = hashlib.sha512(sig_bytes[:32] + pub_bytes + message).digest()
    k = int.from_bytes(h, "little") % _ED_L
    lhs = _ed_point_mul(s, _ED_BASE)
    rhs = _ed_point_add(r_pt, _ed_point_mul(k, a_pt))
    return _ed_point_equal(lhs, rhs)


def verify_ed25519_in_process(pub_b64u: str, message: bytes, sig_b64u: str) -> bool:
    """Verifies a raw 32-byte Ed25519 signature strictly in-process (no node subprocess)."""
    try:
        pub_bytes = base64.urlsafe_b64decode(pub_b64u + "=" * (-len(pub_b64u) % 4))
        sig_bytes = base64.urlsafe_b64decode(sig_b64u + "=" * (-len(sig_b64u) % 4))
    except Exception:
        return False
    if len(pub_bytes) != 32 or len(sig_bytes) != 64:
        return False

    try:
        from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey  # type: ignore

        Ed25519PublicKey.from_public_bytes(pub_bytes).verify(sig_bytes, message)
        return True
    except ImportError:
        pass
    except Exception:
        return False

    lib = _get_libcrypto()
    if lib is not None:
        pkey = None
        ctx = None
        try:
            # OpenSSL EVP_PKEY_ED25519 == 1087
            pkey = lib.EVP_PKEY_new_raw_public_key(1087, None, pub_bytes, 32)
            if not pkey:
                return False
            ctx = lib.EVP_MD_CTX_new()
            if not ctx:
                return False
            if lib.EVP_DigestVerifyInit(ctx, None, None, None, pkey) != 1:
                return False
            return lib.EVP_DigestVerify(ctx, sig_bytes, 64, message, len(message)) == 1
        except Exception:
            return False
        finally:
            if ctx:
                lib.EVP_MD_CTX_free(ctx)
            if pkey:
                lib.EVP_PKEY_free(pkey)

    return _verify_ed25519_pure_python(pub_bytes, message, sig_bytes)


class OpsOfflineMixin:
    @staticmethod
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

    def _on_adm_bot_mode_changed(self, *_args: object) -> None:
        if not hasattr(self, "adm_bot_mode_row"):
            return
        idx = self.adm_bot_mode_row.get_selected()
        mode = self.adm_bot_mode_codes[idx] if 0 <= idx < len(self.adm_bot_mode_codes) else "delivery"
        is_peer = mode == "federated_peer"
        if hasattr(self, "adm_bot_peer_origin_row"):
            self.adm_bot_peer_origin_row.set_visible(is_peer)
        if hasattr(self, "adm_bot_token_row"):
            self.adm_bot_token_row.set_visible(not is_peer)

    def _on_adm_bot_peer_origin_changed(self, row: Adw.EntryRow) -> None:
        val = row.get_text().strip()
        ok, tip = validate_https_url(val, required=False)
        self._set_entry_validation_state(
            row,
            "neutral" if ok is None else ("success" if ok else "error"),
            tip,
        )

    def _on_adm_bot_channels_changed(self, row: Adw.EntryRow) -> None:
        raw = row.get_text().strip()
        if not raw:
            self._set_entry_validation_state(row, "neutral")
            return
        parts = [p.strip() for p in re.split(r"[\s,;]+", raw) if p.strip()]
        invalid = [p for p in parts if not re.match(r"^-100\d{5,}$", p)]
        if invalid:
            self._set_entry_validation_state(
                row,
                "error",
                f"Ungültige Kanal-ID(s): {', '.join(invalid[:3])} — Format muss -100… sein",
            )
        else:
            self._set_entry_validation_state(
                row,
                "success",
                f"{len(parts)} gültige Kanal-ID(s) (-100…)",
            )

    def _on_adm_bot_token_changed(self, row: Adw.PasswordEntryRow) -> None:
        guard = getattr(self, "_sanitizing_widgets", None)
        if guard and id(row) in guard:
            return
        raw = row.get_text()
        extracted = extract_telegram_bot_token(raw)
        if extracted and extracted != raw:
            was_prose = len(raw.strip()) - len(extracted) > 4
            self._replace_row_text_safe(row, extracted)
            if was_prose:
                self.show_toast("Zusatz-Bot-Token automatisch bereinigt!")
            raw = extracted

        old_tid = getattr(self, "_adm_bot_lookup_timer_id", None)
        if old_tid is not None:
            try:
                GLib.source_remove(old_tid)
            except Exception:
                pass
            self._adm_bot_lookup_timer_id = None

        gen = int(getattr(self, "_adm_bot_lookup_gen", 0)) + 1
        self._adm_bot_lookup_gen = gen
        tok = raw.strip()

        if not tok:
            if hasattr(self, "adm_bot_token_status_pill"):
                self.adm_bot_token_status_pill.set_visible(False)
            self._set_entry_validation_state(row, "neutral", show_icon=False)
            return

        if not is_valid_telegram_bot_token(tok):
            if hasattr(self, "adm_bot_token_status_pill"):
                self._update_status_pill(self.adm_bot_token_status_pill, "Format prüfen", "tp-pill-revoked")
                self.adm_bot_token_status_pill.set_visible(True)
            self._set_entry_validation_state(
                row, "error", "Bot-Token hat das Format 123456789:ABCdef…", show_icon=False
            )
            return

        if hasattr(self, "adm_bot_token_status_pill"):
            self._update_status_pill(self.adm_bot_token_status_pill, "Prüfe…", "tp-pill-neutral")
            self.adm_bot_token_status_pill.set_visible(True)
        self._set_entry_validation_state(row, "neutral", show_icon=False)

        def _kick_lookup() -> bool:
            self._adm_bot_lookup_timer_id = None
            if int(getattr(self, "_adm_bot_lookup_gen", 0)) != gen:
                return False

            def _bg() -> None:
                uname = fetch_telegram_bot_username(tok)

                def _apply() -> bool:
                    if int(getattr(self, "_adm_bot_lookup_gen", 0)) != gen:
                        return False
                    if uname:
                        if hasattr(self, "adm_bot_token_status_pill"):
                            self._update_status_pill(self.adm_bot_token_status_pill, f"✓ @{uname}", "tp-pill-active")
                            self.adm_bot_token_status_pill.set_visible(True)
                        self._set_entry_validation_state(
                            self.adm_bot_token_row, "success", f"Bot @{uname} von Telegram bestätigt", show_icon=False
                        )
                        last_auto_u = str(getattr(self, "_adm_bot_last_auto_user", "") or "")
                        last_auto_id = str(getattr(self, "_adm_bot_last_auto_id", "") or "")
                        cur_u = self.adm_bot_user_row.get_text().strip()
                        cur_id = self.adm_bot_id_row.get_text().strip()
                        suggested_id = re.sub(r"[^a-zA-Z0-9_-]", "_", uname.lower()).strip("_-")[:32] or "bot_1"
                        if not cur_u or cur_u == last_auto_u:
                            self.adm_bot_user_row.set_text(uname)
                            self._adm_bot_last_auto_user = uname
                        if not cur_id or cur_id == last_auto_id:
                            self.adm_bot_id_row.set_text(suggested_id)
                            self._adm_bot_last_auto_id = suggested_id
                    else:
                        if hasattr(self, "adm_bot_token_status_pill"):
                            self._update_status_pill(self.adm_bot_token_status_pill, "✗ Ungültig", "tp-pill-revoked")
                            self.adm_bot_token_status_pill.set_visible(True)
                        self._set_entry_validation_state(
                            self.adm_bot_token_row,
                            "error",
                            "Telegram lehnt diesen Bot-Token ab (oder keine Internetverbindung)",
                            show_icon=False,
                        )
                    return False

                GLib.idle_add(_apply)

            threading.Thread(target=_bg, daemon=True).start()
            return False

        self._adm_bot_lookup_timer_id = GLib.timeout_add(500, _kick_lookup)

    def _render_loaded_bots_ui(self, bots: List[dict], expand: bool = True) -> bool:
        for old in self._adm_bot_rows:
            self.adm_bots_list_exp.remove(old)
        self._adm_bot_rows.clear()
        self.adm_bots_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(bots)} Bot(s) im Bot-Pool")
        )
        mode_lbl_map = {
            "delivery": "Zusatz-Bot",
            "transfer": "Übertragungs-Bot",
            "federated_peer": "Freundes-Bot",
        }
        if not bots:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Noch keine Zusatz-Bots im Pool"),
                subtitle=GLib.markup_escape_text("Trage oben einen eigenen Zusatz-Bot oder einen Freundes-Bot ein."),
            )
            self.adm_bots_list_exp.add_row(r_empty)
            self._adm_bot_rows.append(r_empty)
        else:
            now_ms = int(time.time() * 1000)
            for b in bots:
                bid = str(b.get("bot_id") or "")
                uname = str(b.get("bot_username") or "")
                mode = str(b.get("mode") or "delivery")
                zone = str(b.get("zone") or "eu-central")
                pill_txt, pill_cls = bot_status_pill_info(b, now_ms=now_ms)
                sub = f"Aufgabe: {mode_lbl_map.get(mode, mode)} · Zone: {zone}"
                if b.get("peer_origin"):
                    sub += f" · Freundes-Server: {b.get('peer_origin')}"
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"@{uname} ({bid})"),
                    subtitle=GLib.markup_escape_text(sub),
                )
                sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                sfx.append(self._make_status_pill(pill_txt, pill_cls))
                btn_del = Gtk.Button(icon_name="user-trash-symbolic", valign=Gtk.Align.CENTER)
                btn_del.add_css_class("flat")
                btn_del.set_tooltip_text(f"Bot @{uname} aus dem Pool entfernen")
                btn_del.connect("clicked", lambda _b, target_id=bid: self._on_admin_delete_bot(target_id))
                sfx.append(btn_del)
                row.add_suffix(sfx)
                self.adm_bots_list_exp.add_row(row)
                self._adm_bot_rows.append(row)
        if expand:
            self.adm_bots_list_exp.set_expanded(True)
        now_ms_b = int(time.time() * 1000)
        bots_total = len(bots)
        bots_active = sum(
            1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) <= now_ms_b
        )
        bots_flood = sum(
            1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) > now_ms_b
        )
        if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
            self._last_d1_stats["bots_total"] = bots_total
            self._last_d1_stats["bots_active"] = bots_active
            self._last_d1_stats["bots_flood"] = bots_flood
            self._last_d1_stats["bots_loaded"] = True
            self._apply_d1_stats_to_admin_rows(self._last_d1_stats)
        self._refresh_start_live_ampel()
        return False

    def _on_admin_list_bots(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Bot-Pool konnte nicht geladen werden.")
            parsed = extract_json_object_from_output(out)
            bots = parsed.get("bots") or []
            GLib.idle_add(self._render_loaded_bots_ui, bots)
            return True, f"{len(bots)} Bot(s) aus dem Pool geladen!"

        self._run_background("Liefer-Bots laden", task)

    def _on_admin_upsert_bot(self, _btn: Gtk.Button) -> None:
        bid = self.adm_bot_id_row.get_text().strip()
        uname = self.adm_bot_user_row.get_text().strip().lstrip("@")
        if not bid or not uname:
            self.show_toast("Bitte Bot-Kurzname und Telegram Bot-Namen ausfüllen.")
            return
        idx = self.adm_bot_mode_row.get_selected()
        mode = self.adm_bot_mode_codes[idx] if 0 <= idx < len(self.adm_bot_mode_codes) else "delivery"
        zone = self.adm_bot_zone_row.get_text().strip() or "eu-central"
        raw_channels = self.adm_bot_channels_row.get_text().strip()
        peer_origin = self.adm_bot_peer_origin_row.get_text().strip() if mode == "federated_peer" else ""
        raw_tok = self.adm_bot_token_row.get_text().strip() if mode != "federated_peer" else ""

        if mode == "federated_peer":
            ok_peer, tip_peer = validate_https_url(peer_origin, required=True)
            if not ok_peer:
                self._set_entry_validation_state(self.adm_bot_peer_origin_row, "error", tip_peer)
                self.show_toast(f"Freundes-Server-Adresse ungültig: {tip_peer}")
                return
        elif raw_tok and not is_valid_telegram_bot_token(raw_tok):
            self._set_entry_validation_state(
                self.adm_bot_token_row, "error", "Bot-Token hat das Format 123456789:ABCdef…", show_icon=False
            )
            self.show_toast("Bot-Token ungültig — erwartetes Format: 123456789:ABCdef…")
            return

        channels = raw_channels
        if raw_channels:
            replacement, valid_ids, invalid_ch = sanitize_channel_ids_input(raw_channels, multi=True)
            if invalid_ch:
                self._set_entry_validation_state(
                    self.adm_bot_channels_row,
                    "error",
                    f"Ungültige Kanal-ID(s): {', '.join(invalid_ch[:3])} (erwartet: -100…)",
                )
                self.show_toast(f"Ungültige Kanal-ID(s) ({', '.join(invalid_ch[:3])}) — alle IDs müssen mit -100 beginnen.")
                return
            if replacement is not None and replacement != raw_channels:
                self.adm_bot_channels_row.set_text(replacement)
            channels = ",".join(valid_ids)
            channels = ",".join(parts)

        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "upsert-delivery-bot",
                "--worker-url", worker_url, "--vault-dir", vault_dir,
                "--bot-id", bid, "--bot-username", uname, "--mode", mode, "--zone", zone,
            ]
            if channels:
                argv.extend(["--channels", channels])
            if peer_origin:
                argv.extend(["--peer-origin", peer_origin])
            extra_env = {"TP_DELIVERY_BOT_TOKEN": raw_tok} if raw_tok else None
            rc, out = self._exec_sync_host(argv, repo_dir, extra_env)
            if rc != 0:
                return False, translate_teleport_cli_error(
                    out, "Bot konnte nicht gespeichert werden (evtl. 5-Bot-pro-Kanal-Limit erreicht)."
                )
            if raw_tok:
                GLib.idle_add(self.adm_bot_token_row.set_text, "")
            rc2, out2 = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc2 == 0:
                try:
                    GLib.idle_add(self._render_loaded_bots_ui, extract_json_object_from_output(out2).get("bots") or [])
                except Exception:
                    pass
            mode_de = {
                "delivery": "Zusatz-Bot",
                "transfer": "Übertragungs-Bot",
                "federated_peer": "Freundes-Bot",
            }.get(mode, mode)
            return True, f"Bot @{uname} ({mode_de}) im Pool gespeichert!"

        self._run_background(f"Bot @{uname} speichern", task)

    def _on_admin_delete_bot(self, bot_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "delete-delivery-bot", "--worker-url", worker_url, "--vault-dir", vault_dir, "--bot-id", bot_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Bot konnte nicht entfernt werden.")
                rc2, out2 = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc2 == 0:
                    try:
                        GLib.idle_add(self._render_loaded_bots_ui, extract_json_object_from_output(out2).get("bots") or [])
                    except Exception:
                        pass
                return True, f"Bot {bot_id} aus Pool entfernt."

            self._run_background(f"Bot {bot_id} entfernen", task)

        self._confirm_action(
            f"Bot „{bot_id}“ aus dem Pool entfernen?",
            "Der Bot wird nicht mehr für Streams oder Transfers genutzt.",
            "Ja, entfernen",
            _do,
        )

    def _render_mesh_status_ui(self, airlock_items: List[dict], proposals: List[dict], rep_jobs: List[dict]) -> bool:
        pending_air = sum(1 for i in airlock_items if i.get("status") == "pending_clone")
        ready_air = sum(1 for i in airlock_items if i.get("status") == "ready_for_match")
        pending_heal = sum(1 for j in rep_jobs if j.get("status") == "pending")
        self.adm_airlock_row.set_subtitle(
            GLib.markup_escape_text(
                f"Eingangs-Prüfung: {pending_air} warten auf Kopie · {ready_air} bereit zum Abgleich · Reparaturen: {pending_heal} offen"
            )
        )
        for old in self._adm_proposal_rows:
            self.adm_proposals_exp.remove(old)
        self._adm_proposal_rows.clear()
        pending_props = [p for p in proposals if p.get("status") == "pending"]
        self.adm_proposals_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(pending_props)} offen ({len(proposals)} gesamt)")
        )
        role_de_map = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}
        if not proposals:
            empty_r = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Vorschläge vorhanden"),
                subtitle=GLib.markup_escape_text("Sobald Freunde neue Quellen oder Vorschläge einreichen, erscheinen sie hier."),
            )
            self.adm_proposals_exp.add_row(empty_r)
            self._adm_proposal_rows.append(empty_r)
        else:
            for p in proposals[:25]:
                pid = str(p.get("proposal_id") or "")
                kind = str(p.get("kind") or "")
                mid = str(p.get("media_id") or "")
                pst = str(p.get("status") or "pending")
                s_role = str(p.get("submitter_role") or "trusted")
                pill_txt, pill_cls = proposal_status_pill_info(p)
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"{mid} ({kind})"),
                    subtitle=GLib.markup_escape_text(f"ID: {pid} · Rolle: {role_de_map.get(s_role, s_role)}"),
                )
                bx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                bx.append(self._make_status_pill(pill_txt, pill_cls))
                if pst == "pending":
                    b_ok = Gtk.Button(label="Genehmigen")
                    b_ok.add_css_class("suggested-action")
                    b_ok.connect("clicked", lambda _b, prop_id=pid: self._on_admin_review_proposal(prop_id, "approved"))
                    b_no = Gtk.Button(label="Ablehnen")
                    b_no.add_css_class("destructive-action")
                    b_no.connect("clicked", lambda _b, prop_id=pid: self._on_admin_review_proposal(prop_id, "rejected"))
                    bx.append(b_ok)
                    bx.append(b_no)
                row.add_suffix(bx)
                self.adm_proposals_exp.add_row(row)
                self._adm_proposal_rows.append(row)
        self.adm_proposals_exp.set_expanded(True)
        return False

    def _on_admin_load_mesh_status(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc1, out1 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "airlock-queue", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            rc2, out2 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "list-proposals", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            rc3, out3 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "replication-jobs", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            if rc1 != 0 or rc2 != 0 or rc3 != 0:
                first_bad = out1 if rc1 != 0 else (out2 if rc2 != 0 else out3)
                return False, translate_teleport_cli_error(first_bad, "Community-Status konnte nicht vollständig geladen werden.")
            items = extract_json_object_from_output(out1).get("items") or []
            props = extract_json_object_from_output(out2).get("proposals") or []
            jobs = extract_json_object_from_output(out3).get("jobs") or []
            GLib.idle_add(self._render_mesh_status_ui, items, props, jobs)
            return True, f"Geladen: {len(items)} Eingänge, {len(props)} Vorschläge, {len(jobs)} Reparatur-Aufträge"

        self._run_background("Eingänge & Reparaturen laden", task)

    def _on_admin_review_proposal(self, proposal_id: str, decision: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        dec_de = {"approved": "genehmigt", "rejected": "abgelehnt"}.get(decision, decision)

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "review-proposal", "--worker-url", worker_url, "--vault-dir", vault_dir, "--proposal-id", proposal_id, "--decision", decision],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Bewertung fehlgeschlagen.")
            return True, f"Vorschlag {proposal_id} wurde {dec_de}!"

        self._run_background(
            f"Vorschlag {dec_de}",
            task,
            on_complete=lambda ok, _m: self._on_admin_load_mesh_status() if ok else None,
        )

    def _on_admin_replication_step(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "replication-step", "--force", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Replikations-/Heilungs-Schritt fehlgeschlagen.")
            return True, "1 Replikations-/Heilungs-Schritt ausgeführt — aktualisiere Status…"

        self._run_background(
            "Replikations-/Heilungs-Schritt ausführen",
            task,
            on_complete=lambda ok, _m: self._on_admin_load_mesh_status() if ok else None,
        )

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

    def _render_loaded_wishes_ui(self, wishes: List[dict]) -> bool:
        for old in self._adm_wish_rows:
            self.adm_wishes_list_exp.remove(old)
        self._adm_wish_rows.clear()
        self.adm_wishes_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(wishes)} Filmwunsch/Wünsche geladen (lokal entschlüsselt)")
        )
        if not wishes:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Filmwünsche vorhanden"),
                subtitle=GLib.markup_escape_text("Nutzer können Wünsche über das Wunsch-Board in der App absenden."),
            )
            self.adm_wishes_list_exp.add_row(r_empty)
            self._adm_wish_rows.append(r_empty)
        else:
            for w in wishes[:40]:
                wid = str(w.get("wish_id") or "")
                st = str(w.get("status") or "open")
                pill_txt, pill_cls = wish_status_pill_info(w)
                dec = w.get("decrypted")
                if isinstance(dec, dict):
                    title_txt = str(dec.get("title") or dec.get("query") or dec.get("name") or wid)
                    note_txt = str(dec.get("note") or dec.get("year") or "").strip()
                elif isinstance(dec, str) and dec.strip():
                    title_txt = dec.strip()[:80]
                    note_txt = ""
                else:
                    err_txt = str(w.get("decrypt_error") or "Schlüssel-Version prüfen")
                    title_txt = f"Verschlüsselt ({wid})"
                    note_txt = f"Lokal nicht entschlüsselt: {err_txt}"
                sub_parts = [p for p in [note_txt, f"ID: {wid}", f"Schlüssel v{w.get('key_version', 1)}"] if p]
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(title_txt),
                    subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
                )
                act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                act_box.append(self._make_status_pill(pill_txt, pill_cls))
                if st != "fulfilled":
                    b_ok = Gtk.Button(label="Erfüllt")
                    b_ok.add_css_class("suggested-action")
                    b_ok.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "fulfilled"))
                    act_box.append(b_ok)
                if st != "dismissed":
                    b_no = Gtk.Button(label="Ablehnen")
                    b_no.add_css_class("destructive-action")
                    b_no.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "dismissed"))
                    act_box.append(b_no)
                if st != "open":
                    b_re = Gtk.Button(label="Öffnen")
                    b_re.add_css_class("flat")
                    b_re.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "open"))
                    act_box.append(b_re)
                row.add_suffix(act_box)
                self.adm_wishes_list_exp.add_row(row)
                self._adm_wish_rows.append(row)
        self.adm_wishes_list_exp.set_expanded(True)
        return False

    def _on_admin_list_wishes(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-wishes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Wunsch-Board konnte nicht geladen werden.")
            wishes = extract_json_object_from_output(out).get("wishes") or []
            GLib.idle_add(self._render_loaded_wishes_ui, wishes)
            return True, f"{len(wishes)} Filmwunsch/Wünsche geladen!"

        self._run_background("Wunsch-Board laden", task)

    def _on_admin_set_wish_status(self, wish_id: str, new_status: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-wish-status", "--worker-url", worker_url, "--vault-dir", vault_dir, "--wish-id", wish_id, "--status", new_status],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Wunsch-Status konnte nicht aktualisiert werden.")
            rc2, out2 = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-wishes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc2 == 0:
                try:
                    GLib.idle_add(self._render_loaded_wishes_ui, extract_json_object_from_output(out2).get("wishes") or [])
                except Exception:
                    pass
            st_de = {"fulfilled": "Erfüllt", "dismissed": "Abgelehnt", "open": "Offen"}.get(new_status, new_status)
            return True, f"Wunsch {wish_id} → {st_de}"

        self._run_background("Wunsch-Status ändern", task)

    def _render_loaded_guest_passes_ui(self, passes: List[dict]) -> bool:
        for old in self._adm_guest_pass_rows:
            self.adm_guest_passes_list_exp.remove(old)
        self._adm_guest_pass_rows.clear()
        self.adm_guest_passes_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(passes)} Gastpass/Pässe in der Datenbank")
        )
        if not passes:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Gastpässe vorhanden"),
                subtitle=GLib.markup_escape_text("Nutzer können zeitlich begrenzte 24h-/7d-Gastpässe direkt in der App teilen."),
            )
            self.adm_guest_passes_list_exp.add_row(r_empty)
            self._adm_guest_pass_rows.append(r_empty)
        else:
            now_ms = int(time.time() * 1000)
            for gp in passes[:40]:
                pid = str(gp.get("pass_id") or "")
                lbl = str(gp.get("label") or "").strip() or "Gast-Zugang"
                rev = int(gp.get("is_revoked") or 0) == 1
                pill_txt, pill_cls = guest_pass_status_pill_info(gp, now_ms=now_ms)
                dev = str(gp.get("device_id") or "")
                sub_txt = f"ID: {pid}" + (f" · Gerät: {dev[:12]}…" if dev else " · noch nicht eingelöst")
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(lbl),
                    subtitle=GLib.markup_escape_text(sub_txt),
                )
                sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                sfx.append(self._make_status_pill(pill_txt, pill_cls))
                if not rev:
                    b_rev = Gtk.Button(label="Widerrufen", valign=Gtk.Align.CENTER)
                    b_rev.add_css_class("destructive-action")
                    b_rev.connect("clicked", lambda _b, x=pid: self._on_admin_revoke_guest_pass(x))
                    sfx.append(b_rev)
                row.add_suffix(sfx)
                self.adm_guest_passes_list_exp.add_row(row)
                self._adm_guest_pass_rows.append(row)
        self.adm_guest_passes_list_exp.set_expanded(True)
        return False

    def _on_admin_list_guest_passes(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-guest-passes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Gastpässe konnten nicht geladen werden.")
            passes = extract_json_object_from_output(out).get("guest_passes") or []
            GLib.idle_add(self._render_loaded_guest_passes_ui, passes)
            return True, f"{len(passes)} Gastpass/Pässe geladen!"

        self._run_background("Gastpässe laden", task)

    def _on_admin_revoke_guest_pass(self, pass_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "revoke-guest-pass", "--worker-url", worker_url, "--vault-dir", vault_dir, "--pass-id", pass_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Gastpass-Widerruf fehlgeschlagen.")
                rc2, out2 = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-guest-passes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc2 == 0:
                    try:
                        GLib.idle_add(self._render_loaded_guest_passes_ui, extract_json_object_from_output(out2).get("guest_passes") or [])
                    except Exception:
                        pass
                return True, f"Gastpass {pass_id} widerrufen!"

            self._run_background("Gastpass widerrufen", task)

        self._confirm_action(
            "Gastpass wirklich widerrufen?",
            f"Der Gastpass ({pass_id}) wird sofort gesperrt und verliert seinen Lesezugriff sowie Bot-Versand.",
            "Ja, widerrufen",
            _do,
        )

    def _on_window_close_cleanup(self, _win: Adw.ApplicationWindow) -> bool:
        try:
            is_max = bool(self.is_maximized())
            self.cfg["window_maximized"] = is_max
            if not is_max:
                w = int(self.get_width() or 0)
                h = int(self.get_height() or 0)
                if w >= 600 and h >= 480:
                    self.cfg["window_width"] = w
                    self.cfg["window_height"] = h
            save_config(self.cfg)
        except Exception:
            pass
        if hasattr(self, "_terminate_active_proc"):
            self._terminate_active_proc()
        self._stop_lan_beam_internal()
        return False

    def _refresh_offline_vault_summary_only(self) -> None:
        self._ensure_private_dir_0700(DEFAULT_OFFLINE_VAULT_DIR)
        usage = shutil.disk_usage(str(DEFAULT_OFFLINE_VAULT_DIR))
        free_gb = usage.free / (1024.0 ** 3)
        used_ratio = min(1.0, max(0.0, usage.used / float(usage.total or 1)))
        self.offline_disk_bar.set_value(used_ratio)

        src_dirs = [p for p in DEFAULT_OFFLINE_VAULT_DIR.iterdir() if p.is_dir() and re.match(r"^[a-zA-Z0-9_-]{1,64}$", p.name)]
        total_bytes = 0
        for sd in src_dirs:
            for f in sd.glob("chunk_*.bin"):
                total_bytes += f.stat().st_size
        used_mb = total_bytes / (1024.0 * 1024.0)
        brake_ok = usage.free >= OFFLINE_MIN_FREE_BYTES
        brake_txt = "✅ 1-GB-Notbremse OK" if brake_ok else "🛑 Weniger als 1 GB frei (Downloads gesperrt!)"
        self.offline_space_row.set_subtitle(
            GLib.markup_escape_text(f"{len(src_dirs)} Titel ({used_mb:.1f} MB verschlüsselt) · {free_gb:.1f} GB frei · {brake_txt}")
        )
        self.overview_antiban_row.set_subtitle("✅ Aktiv — Automatische Sendepausen, gleichmäßiges Tempo &amp; Einladungs-Schutz")
        with self._get_lan_state_lock():
            bound_ep = self._lan_bound_endpoint
        lan_txt = f" · 📡 LAN {bound_ep}" if bound_ep else ""
        self.overview_offline_row.set_subtitle(
            GLib.markup_escape_text(f"🧳 {len(src_dirs)} Titel ({used_mb:.1f} MB) · {free_gb:.1f} GB frei{lan_txt}")
        )
        self._sidebar_rows["offline"].set_subtitle(
            GLib.markup_escape_text("📡 LAN aktiv" if bound_ep else f"🧳 {len(src_dirs)} Titel")
        )

    def _on_check_antiban_status(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast(
                "Bitte erst eine gültige Server-Adresse eintragen.",
                timeout=6,
                button_label="Server & Bot öffnen",
                on_button_clicked=lambda: self._go_to_step("cloudflare"),
            )
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Bot-Status konnte nicht abgerufen werden.")
            bots = extract_json_object_from_output(out).get("bots") or []
            now_ms = int(time.time() * 1000)
            paused = [b for b in bots if int(b.get("flood_until") or 0) > now_ms]
            msg = (
                f"⚠️ {len(paused)} von {len(bots)} Bots aktuell in automatischer Sendepause"
                if paused
                else f"✅ Alle {len(bots)} Pool-Bots frei (0 aktive Sendepausen, Kontoschutz aktiv)"
            )

            def _apply_ab() -> bool:
                self.ab_live_status_row.set_subtitle(GLib.markup_escape_text(msg))
                self._render_loaded_bots_ui(bots, expand=False)
                return False

            GLib.idle_add(_apply_ab)
            return True, msg

        self._run_background("Sendepausen-Status prüfen", task)

    def _render_offline_vault_list(self) -> bool:
        self._refresh_offline_vault_summary_only()
        for old in self._offline_vault_rows:
            self.offline_vault_list_exp.remove(old)
        self._offline_vault_rows.clear()
        src_dirs = sorted(
            [p for p in DEFAULT_OFFLINE_VAULT_DIR.iterdir() if p.is_dir() and re.match(r"^[a-zA-Z0-9_-]{1,64}$", p.name)],
            key=lambda p: p.name,
        )
        self.offline_vault_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(src_dirs)} verschlüsselte(r) Titel im lokalen Koffer")
        )
        if not src_dirs:
            r_empty = Adw.ActionRow(
                title="Noch keine Offline-Titel auf diesem PC",
                subtitle="Lege verschlüsselte Film-Ordner im lokalen Offline-Speicher ab.",
            )
            self.offline_vault_list_exp.add_row(r_empty)
            self._offline_vault_rows.append(r_empty)
        else:
            for sd in src_dirs:
                chunks = sorted(sd.glob("chunk_*.bin"))
                sz_mb = sum(c.stat().st_size for c in chunks) / (1024.0 * 1024.0)
                has_manifest = (sd / "manifest.json").is_file()
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"🔒 {sd.name}"),
                    subtitle=GLib.markup_escape_text(
                        f"{len(chunks)} verschlüsselte(r) Chunk(s) · {sz_mb:.1f} MB · Manifest: {'✅' if has_manifest else 'fehlt'}"
                    ),
                )
                b_del = Gtk.Button(icon_name="user-trash-symbolic", valign=Gtk.Align.CENTER)
                b_del.add_css_class("flat")
                b_del.connect("clicked", lambda _b, sid=sd.name: self._on_delete_offline_source(sid))
                row.add_suffix(b_del)
                self.offline_vault_list_exp.add_row(row)
                self._offline_vault_rows.append(row)
        self.offline_vault_list_exp.set_expanded(True)
        return False

    def _on_refresh_offline_vault(self, _btn: Optional[Gtk.Button] = None) -> None:
        self._render_offline_vault_list()
        self.show_toast("Offline-Koffer aktualisiert.")

    def _on_open_offline_vault_dir(self, _btn: Gtk.Button) -> None:
        self._open_path_in_file_manager(DEFAULT_OFFLINE_VAULT_DIR)

    def _on_import_offline_chunks(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Film-Ordner mit chunk_*.bin für PC-LAN-Beam wählen (Ordnername = source_id)")
        raw_chunks = self.chunks_dir_row.get_text().strip() if hasattr(self, "chunks_dir_row") else str(self.cfg.get("chunks_dir") or "")
        if raw_chunks:
            self._configure_file_dialog_initial(dialog, Path(raw_chunks), newest_subdir_with_chunks=True)
        dialog.select_folder(self, None, self._on_import_offline_folder_selected)

    def _on_import_offline_folder_selected(self, dialog: Gtk.FileDialog, result: Gio.AsyncResult) -> None:
        try:
            gfile = dialog.select_folder_finish(result)
            if not gfile or not gfile.get_path():
                return
            src_dir = Path(gfile.get_path())
        except Exception:
            return

        source_id = src_dir.name
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", source_id):
            self.show_toast("Ordnername muss eine gültige source_id (a-z, A-Z, 0-9, _, -, max 64) sein.")
            return

        chunks = sorted([p for p in src_dir.glob("chunk_*.bin") if p.is_file()])
        if not chunks:
            self.show_toast("Keine chunk_*.bin Dateien im gewählten Ordner gefunden.")
            return

        def task() -> Tuple[bool, str]:
            self._ensure_private_dir_0700(DEFAULT_OFFLINE_VAULT_DIR)
            needed = sum(c.stat().st_size for c in chunks)
            free_after = shutil.disk_usage(str(DEFAULT_OFFLINE_VAULT_DIR)).free - needed
            if free_after < OFFLINE_MIN_FREE_BYTES:
                return False, "Zu wenig Speicherplatz (1-GB-StatFs-Notbremse verhindert Import)."
            dest_dir = DEFAULT_OFFLINE_VAULT_DIR / source_id
            self._ensure_private_dir_0700(dest_dir)
            def _copy_nofollow_0600(src_file: Path, dst_file: Path) -> None:
                if src_file.is_symlink():
                    raise ValueError(f"Symlink aus Sicherheitsgründen blockiert: {src_file.name}")
                in_fd = os.open(str(src_file), os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0))
                try:
                    out_fd = os.open(
                        str(dst_file),
                        os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0),
                        0o600,
                    )
                    try:
                        os.fchmod(out_fd, 0o600)
                        with os.fdopen(in_fd, "rb", closefd=False) as inf, os.fdopen(out_fd, "wb", closefd=False) as outf:
                            shutil.copyfileobj(inf, outf, length=1024 * 1024)
                    finally:
                        os.close(out_fd)
                finally:
                    os.close(in_fd)

            for cf in chunks:
                if cf.is_symlink():
                    return False, f"Import abgebrochen: Symlink „{cf.name}“ ist nicht erlaubt."
                _copy_nofollow_0600(cf, dest_dir / cf.name)
            mf = src_dir / "manifest.json"
            if mf.is_file() and not mf.is_symlink():
                _copy_nofollow_0600(mf, dest_dir / "manifest.json")
            GLib.idle_add(self._render_offline_vault_list)
            return True, f"{len(chunks)} verschlüsselte Chunks für „{source_id}“ importiert!"

        self._run_background("Offline-Chunks importieren", task)

    def _on_delete_offline_source(self, source_id: str) -> None:
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", source_id):
            return
        target = DEFAULT_OFFLINE_VAULT_DIR / source_id

        def _do_del() -> None:
            try:
                if target.exists():
                    shutil.rmtree(target)
                self._render_offline_vault_list()
                self.show_toast(f"Offline-Titel „{source_id}“ gelöscht.")
            except Exception as exc:
                self.show_toast(f"Löschen fehlgeschlagen: {exc}")

        self._confirm_action(
            f"Offline-Titel „{source_id}“ wirklich löschen?",
            "Alle lokal zwischengespeicherten verschlüsselten Chunks dieses Titels werden entfernt.",
            "Ja, löschen",
            _do_del,
        )

    def _prompt_delete_corrupt_offline_chunks(self, corrupt_files: List[Path]) -> bool:
        if not corrupt_files:
            return False
        preview_names = [f"• {p.parent.name}/{p.name}" for p in corrupt_files[:10]]
        if len(corrupt_files) > 10:
            preview_names.append(f"… und {len(corrupt_files) - 10} weitere Datei(en)")
        body = (
            f"Es wurden {len(corrupt_files)} beschädigte Chunk-Datei(en) mit abweichender SHA-256-Prüfsumme erkannt:\n\n"
            + "\n".join(preview_names)
            + "\n\nSollen diese beschädigten Dateien jetzt gelöscht werden?"
        )

        def _do_delete_corrupt() -> None:
            deleted = 0
            for fp in corrupt_files:
                try:
                    fp.unlink(missing_ok=True)
                    deleted += 1
                    self.append_log(f"🗑️ Bestätigt gelöscht: {fp.parent.name}/{fp.name}")
                except OSError as exc:
                    self.append_log(f"Löschen fehlgeschlagen ({fp.name}): {exc}")
            self._render_offline_vault_list()
            self.show_toast(f"{deleted} beschädigte Chunk-Datei(en) entfernt.")

        self._confirm_action(
            f"{len(corrupt_files)} beschädigte Chunk-Datei(en) löschen?",
            body,
            "Ja, defekte Chunks löschen",
            _do_delete_corrupt,
        )
        return False

    def _on_verify_offline_vault_sha256(self, _btn: Gtk.Button) -> None:
        corrupt_files: List[Path] = []

        def task() -> Tuple[bool, str]:
            self._ensure_private_dir_0700(DEFAULT_OFFLINE_VAULT_DIR)
            checked = 0
            manifest_errors = 0
            no_manifest = 0
            for sd in DEFAULT_OFFLINE_VAULT_DIR.iterdir():
                if not sd.is_dir() or not re.match(r"^[a-zA-Z0-9_-]{1,64}$", sd.name):
                    continue
                mf_file = sd / "manifest.json"
                if not mf_file.is_file():
                    no_manifest += 1
                    continue
                try:
                    mf = json.loads(mf_file.read_text(encoding="utf-8"))
                    chunks = mf.get("chunks") if isinstance(mf, dict) else []
                    for ch in chunks or []:
                        idx = int(ch.get("index", -1))
                        exp_sha = str(ch.get("sha256") or "").strip().lower()
                        cfile = sd / f"chunk_{idx}.bin"
                        if idx < 0 or not exp_sha or not cfile.is_file():
                            continue
                        h = hashlib.sha256()
                        with open(cfile, "rb") as fh:
                            while True:
                                buf = fh.read(65536)
                                if not buf:
                                    break
                                h.update(buf)
                        checked += 1
                        if not hmac.compare_digest(h.hexdigest().lower(), exp_sha):
                            corrupt_files.append(cfile)
                            self.append_log(f"⚠️ Korrupter Offline-Chunk erkannt (noch nicht gelöscht): {sd.name}/chunk_{idx}.bin")
                except Exception as exc:
                    self.append_log(f"Manifest-Fehler ({sd.name}): {exc}")
                    manifest_errors += 1
            GLib.idle_add(self._render_offline_vault_list)
            if corrupt_files or manifest_errors > 0:
                parts: List[str] = []
                if corrupt_files:
                    parts.append(f"{len(corrupt_files)} beschädigte(r) Chunk(s) erkannt")
                if manifest_errors:
                    parts.append(f"{manifest_errors} Manifest-Fehler")
                return False, f"{' · '.join(parts)} ({checked} geprüft) — noch nichts gelöscht."
            return True, f"SHA-256 OK: {checked} Chunk(s) intakt (Titel ohne Manifest: {no_manifest})."

        def _after_verify(_ok: bool, _msg: str) -> None:
            if corrupt_files:
                self._prompt_delete_corrupt_offline_chunks(list(corrupt_files))

        self._run_background("Offline-Koffer SHA-256 prüfen", task, on_complete=_after_verify)

    def _clear_lan_qr_widget(self) -> None:
        if hasattr(self, "lan_qr_box"):
            child = self.lan_qr_box.get_first_child()
            while child is not None:
                nxt = child.get_next_sibling()
                self.lan_qr_box.remove(child)
                child = nxt
        if hasattr(self, "lan_qr_display_row"):
            self.lan_qr_display_row.set_visible(False)

    def _show_lan_qr_widget(self, endpoint: str) -> None:
        self._clear_lan_qr_widget()
        if not endpoint or not hasattr(self, "lan_qr_box"):
            return
        qr_widget = self._build_qr_widget(endpoint, size_px=196) if hasattr(self, "_build_qr_widget") else None
        if qr_widget is not None:
            self.lan_qr_box.append(qr_widget)
            if hasattr(self, "lan_qr_caption_lbl"):
                self.lan_qr_caption_lbl.set_text(f"QR-Code scannen oder eintippen: {endpoint}")
            if hasattr(self, "lan_qr_display_row"):
                self.lan_qr_display_row.set_visible(True)

    def _on_lan_port_changed(self, row: Adw.EntryRow) -> None:
        raw = row.get_text().strip()
        self.cfg["lan_beam_port"] = raw
        save_config(self.cfg)
        if not raw:
            self._set_entry_validation_state(row, "neutral")
            return
        if raw.isdigit() and 1024 <= int(raw) <= 65535:
            self._set_entry_validation_state(row, "success", f"Fester TCP-Port {raw} wird verwendet")
        else:
            self._set_entry_validation_state(row, "error", "Bitte freien Port zwischen 1024 und 65535 eingeben (oder leer lassen)")

    def _stop_lan_beam_internal(self) -> None:
        self._lan_stop_event.set()
        with self._get_lan_state_lock():
            sock = self._lan_server_socket
            self._lan_server_socket = None
            self._lan_bound_endpoint = ""
        keys_lock = getattr(self, "_lan_keys_lock", None)
        if keys_lock is not None:
            with keys_lock:
                self._lan_allowed_keys = {}
                self._lan_keys_loaded_at = 0.0
        else:
            self._lan_allowed_keys = {}
            self._lan_keys_loaded_at = 0.0
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass

    def _reload_lan_allowed_keys(self, repo_dir: str, vault_dir: str, worker_url: str, quiet: bool = True) -> Optional[Dict[str, str]]:
        """Reloads active, non-revoked device Ed25519 public keys from the server."""
        cmd = ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir]
        if quiet:
            rc, out = self._exec_quiet_host(cmd, repo_dir, timeout=20)
        else:
            rc, out = self._exec_sync_host(cmd, repo_dir)
        if rc != 0:
            self._lan_last_key_reload_error = translate_teleport_cli_error(
                out, "Konnte erlaubte Geräte-Schlüssel nicht laden."
            )
            return None
        try:
            devs = extract_json_object_from_output(out).get("devices") or []
        except Exception as exc:
            self._lan_last_key_reload_error = f"Geräteliste konnte nicht gelesen werden ({exc})."
            return None
        allowed_keys = filter_active_lan_beam_keys(devs)
        excluded_cnt = max(0, len([d for d in devs if isinstance(d, dict) and d.get("device_id")]) - len(allowed_keys))
        keys_lock = getattr(self, "_lan_keys_lock", None)
        if keys_lock is None:
            keys_lock = threading.Lock()
            self._lan_keys_lock = keys_lock
        with keys_lock:
            prev_keys = dict(self._lan_allowed_keys)
            self._lan_allowed_keys = allowed_keys
            self._lan_keys_loaded_at = time.monotonic()
        if not quiet and excluded_cnt > 0:
            self.append_log(
                f"PC-LAN-Beam: {excluded_cnt} widerrufene(s) oder gesperrte(s) Gerät(e) strikt aus der Allowlist ausgeschlossen."
            )
        elif quiet and prev_keys != allowed_keys:
            self.append_log(
                f"PC-LAN-Beam: Geräte-Allowlist per TTL aktualisiert ({len(allowed_keys)} aktive(s) Gerät(e), {excluded_cnt} ausgeschlossen)."
            )
            with self._get_lan_state_lock():
                endpoint = self._lan_bound_endpoint
            if endpoint and not self._lan_stop_event.is_set():
                def _upd_subtitle(ep: str = endpoint, cnt: int = len(allowed_keys)) -> bool:
                    with self._get_lan_state_lock():
                        cur_ep = self._lan_bound_endpoint
                    if not self._lan_stop_event.is_set() and cur_ep == ep:
                        self.lan_beam_status_row.set_subtitle(
                            GLib.markup_escape_text(
                                f"🟢 Aktiv auf {cur_ep} ({cnt} Gerät(e) berechtigt, verschlüsselt)"
                            )
                        )
                    return False
                GLib.idle_add(_upd_subtitle)
        return allowed_keys

    def _lookup_lan_allowed_key(self, dev_id: str, repo_dir: str, vault_dir: str, worker_url: str) -> Optional[str]:
        """Returns the Ed25519 key for dev_id, refreshing the allowlist when TTL has expired (fail-closed if too stale)."""
        keys_lock = getattr(self, "_lan_keys_lock", None)
        if keys_lock is None:
            keys_lock = threading.Lock()
            self._lan_keys_lock = keys_lock
        now_mono = time.monotonic()
        need_refresh = False
        with keys_lock:
            age = now_mono - float(getattr(self, "_lan_keys_loaded_at", 0.0))
            next_retry_at = float(getattr(self, "_lan_keys_next_retry_at", 0.0))
            if (
                age >= _LAN_KEYS_TTL_SEC
                and now_mono >= next_retry_at
                and not getattr(self, "_lan_keys_refreshing", False)
            ):
                self._lan_keys_refreshing = True
                need_refresh = True
        if need_refresh:
            reloaded = None
            try:
                reloaded = self._reload_lan_allowed_keys(repo_dir, vault_dir, worker_url, quiet=True)
            finally:
                with keys_lock:
                    self._lan_keys_refreshing = False
                    if reloaded is None:
                        self._lan_keys_next_retry_at = time.monotonic() + 15.0
                    else:
                        self._lan_keys_next_retry_at = 0.0
        with keys_lock:
            age_after = time.monotonic() - float(getattr(self, "_lan_keys_loaded_at", 0.0))
            if age_after > _LAN_KEYS_MAX_STALE_SEC:
                return None
            return self._lan_allowed_keys.get(dev_id)

    def _on_copy_lan_beam_addr(self, _btn: Gtk.Button) -> None:
        with self._get_lan_state_lock():
            endpoint = self._lan_bound_endpoint
        if endpoint:
            self._copy_text_to_clipboard(endpoint, "Heim-WLAN-Beam-Adresse kopiert!")

    def _on_toggle_lan_beam(self, _btn: Gtk.Button) -> None:
        with self._get_lan_state_lock():
            is_running = self._lan_server_socket is not None
        if is_running:
            self._stop_lan_beam_internal()
            self.lan_toggle_btn.set_label("Starten")
            self.lan_copy_btn.set_sensitive(False)
            self.lan_beam_status_row.set_subtitle("⚪ Gestoppt")
            self._clear_lan_qr_widget()
            self._refresh_offline_vault_summary_only()
            self.show_toast("Heim-WLAN-Beam gestoppt.")
            return

        raw_port = self.lan_port_row.get_text().strip() if hasattr(self, "lan_port_row") else ""
        bind_port = 0
        if raw_port:
            if not raw_port.isdigit() or not (1024 <= int(raw_port) <= 65535):
                self.show_toast("Ungültiger fester Port — bitte 1024 bis 65535 eingeben oder Feld leer lassen.")
                return
            bind_port = int(raw_port)

        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            lan_ip = find_local_lan_ipv4()
            if not lan_ip:
                return False, "Keine lokale Heim-WLAN-Adresse (z. B. 192.168.x.x) gefunden."
            if not worker_url.startswith("https://"):
                return False, "Bitte erst Server-Adresse (https://…) konfigurieren."
            self._lan_keys_refreshing = False
            allowed_keys = self._reload_lan_allowed_keys(repo_dir, vault_dir, worker_url, quiet=False)
            if allowed_keys is None:
                return False, str(getattr(self, "_lan_last_key_reload_error", "") or "Konnte erlaubte Geräte-Schlüssel nicht laden.")
            if not allowed_keys:
                return False, "Keine aktiven gekoppelten Geräte gefunden — bitte zuerst ein Gerät koppeln!"

            self._lan_stop_event.clear()
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            srv.settimeout(1.0)
            try:
                srv.bind((lan_ip, bind_port))
                srv.listen(16)
            except OSError as bind_exc:
                try:
                    srv.close()
                except Exception:
                    pass
                port_hint = f"Port {bind_port}" if bind_port else "automatischer Port"
                return False, f"Heim-WLAN-Socket konnte nicht auf {lan_ip} ({port_hint}) gebunden werden: {bind_exc}"

            port = srv.getsockname()[1]
            endpoint = f"{lan_ip}:{port}"
            with self._get_lan_state_lock():
                self._lan_server_socket = srv
                self._lan_bound_endpoint = endpoint
            seen_nonces: Dict[str, int] = {}
            nonce_lock = threading.Lock()
            conn_sem = threading.BoundedSemaphore(_LAN_MAX_CONCURRENT_CLIENTS)
            rate_lock = threading.Lock()
            ip_req_times: Dict[str, Deque[float]] = {}
            ip_fail_times: Dict[str, Deque[float]] = {}

            def _ttl_refresh_loop() -> None:
                while not self._lan_stop_event.wait(_LAN_KEYS_TTL_SEC):
                    with self._lan_keys_lock:
                        if self._lan_keys_refreshing:
                            continue
                        self._lan_keys_refreshing = True
                    try:
                        refreshed = self._reload_lan_allowed_keys(repo_dir, vault_dir, worker_url, quiet=True)
                        if refreshed is None:
                            self.append_log("PC-LAN-Beam: Warnung — periodischer Allowlist-Refresh fehlgeschlagen.")
                    finally:
                        with self._lan_keys_lock:
                            self._lan_keys_refreshing = False

            def _serve_loop() -> None:
                while not self._lan_stop_event.is_set():
                    try:
                        conn, addr = srv.accept()
                    except socket.timeout:
                        continue
                    except Exception:
                        break
                    if not conn_sem.acquire(blocking=False):
                        try:
                            conn.close()
                        except Exception:
                            pass
                        continue
                    peer_ip = str(addr[0]) if isinstance(addr, tuple) and addr else "unknown"
                    try:
                        threading.Thread(
                            target=self._handle_lan_beam_client,
                            args=(
                                conn,
                                peer_ip,
                                repo_dir,
                                vault_dir,
                                worker_url,
                                seen_nonces,
                                nonce_lock,
                                conn_sem,
                                rate_lock,
                                ip_req_times,
                                ip_fail_times,
                            ),
                            daemon=True,
                        ).start()
                    except Exception:
                        conn_sem.release()
                        try:
                            conn.close()
                        except Exception:
                            pass

            threading.Thread(target=_ttl_refresh_loop, daemon=True).start()
            threading.Thread(target=_serve_loop, daemon=True).start()

            def _ui_up(ep: str = endpoint, cnt: int = len(allowed_keys)) -> bool:
                self.lan_toggle_btn.set_label("Stoppen")
                self.lan_copy_btn.set_sensitive(True)
                self.lan_beam_status_row.set_subtitle(
                    GLib.markup_escape_text(f"🟢 Aktiv auf {ep} ({cnt} Gerät(e) berechtigt, verschlüsselt)")
                )
                self._show_lan_qr_widget(ep)
                self._refresh_offline_vault_summary_only()
                return False

            GLib.idle_add(_ui_up)
            return True, f"Heim-WLAN-Beam aktiv auf {endpoint}!"

        self._run_background("Heim-WLAN-Beam starten", task)

    @staticmethod
    def _lan_check_and_record_rate(
        peer_ip: str,
        rate_lock: threading.Lock,
        ip_req_times: Dict[str, Deque[float]],
        ip_fail_times: Dict[str, Deque[float]],
    ) -> bool:
        """Enforces sliding-window request & auth-failure rate limits per peer IP."""
        now_m = time.monotonic()
        with rate_lock:
            if len(ip_req_times) > 256:
                stale_ips = [ip for ip, dq in ip_req_times.items() if not dq or now_m - dq[-1] > _LAN_AUTH_FAIL_WINDOW_SEC]
                for ip in stale_ips:
                    ip_req_times.pop(ip, None)
                    ip_fail_times.pop(ip, None)
            fails = ip_fail_times.get(peer_ip)
            if fails is not None:
                while fails and now_m - fails[0] > _LAN_AUTH_FAIL_WINDOW_SEC:
                    fails.popleft()
                if len(fails) >= _LAN_AUTH_FAIL_MAX_PER_IP:
                    return False
            reqs = ip_req_times.get(peer_ip)
            if reqs is None:
                reqs = deque()
                ip_req_times[peer_ip] = reqs
            while reqs and now_m - reqs[0] > _LAN_RATE_WINDOW_SEC:
                reqs.popleft()
            if len(reqs) >= _LAN_RATE_MAX_REQS_PER_IP:
                return False
            reqs.append(now_m)
            return True

    @staticmethod
    def _lan_record_auth_failure(
        peer_ip: str,
        rate_lock: threading.Lock,
        ip_fail_times: Dict[str, Deque[float]],
    ) -> None:
        now_m = time.monotonic()
        with rate_lock:
            fails = ip_fail_times.get(peer_ip)
            if fails is None:
                fails = deque()
                ip_fail_times[peer_ip] = fails
            while fails and now_m - fails[0] > _LAN_AUTH_FAIL_WINDOW_SEC:
                fails.popleft()
            fails.append(now_m)

    def _handle_lan_beam_client(
        self,
        conn: socket.socket,
        peer_ip: str,
        repo_dir: str,
        vault_dir: str,
        worker_url: str,
        seen_nonces: Dict[str, int],
        nonce_lock: threading.Lock,
        conn_sem: threading.BoundedSemaphore,
        rate_lock: threading.Lock,
        ip_req_times: Dict[str, Deque[float]],
        ip_fail_times: Dict[str, Deque[float]],
    ) -> None:
        try:
            if not self._lan_check_and_record_rate(peer_ip, rate_lock, ip_req_times, ip_fail_times):
                return
            conn.settimeout(5.0)
            line_bytes = b""
            while len(line_bytes) < 512:
                chunk = conn.recv(512 - len(line_bytes))
                if not chunk:
                    break
                nl_idx = chunk.find(b"\n")
                if nl_idx != -1:
                    line_bytes += chunk[:nl_idx]
                    break
                line_bytes += chunk
            parts = line_bytes.decode("utf-8", "strict").strip().split(":")
            if len(parts) != 9 or parts[0] != "TPLAN1":
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return
            src_id, idx_s, off_s, len_s, dev_id, ts_s, nonce, sig_b64u = parts[1:]
            if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", src_id) or not re.match(r"^[a-zA-Z0-9_-]{1,64}$", dev_id):
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return
            if not re.match(r"^[a-zA-Z0-9_-]{8,64}$", nonce) or not re.match(r"^[A-Za-z0-9_-]{86}$", sig_b64u):
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return
            cidx, offset, req_len, ts_sec = int(idx_s), int(off_s), int(len_s), int(ts_s)
            now_sec = int(time.time())
            if cidx < 0 or offset < 0 or not (1 <= req_len <= 8 * 1024 * 1024) or abs(now_sec - ts_sec) > 30:
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return

            # Fast pre-check against seen_nonces BEFORE Ed25519 verification to drop replays cheaply
            nk = f"{dev_id}:{nonce}"
            with nonce_lock:
                cutoff = now_sec - _LAN_NONCE_RETENTION_SEC
                for k in [k for k, v in seen_nonces.items() if v < cutoff]:
                    del seen_nonces[k]
                if nk in seen_nonces:
                    self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                    return

            pub_b64u = self._lookup_lan_allowed_key(dev_id, repo_dir, vault_dir, worker_url)
            if not pub_b64u:
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return

            signing_input = f"TPLAN1:{src_id}:{cidx}:{offset}:{req_len}:{dev_id}:{ts_sec}:{nonce}".encode("utf-8")
            if not verify_ed25519_in_process(pub_b64u, signing_input, sig_b64u):
                self._lan_record_auth_failure(peer_ip, rate_lock, ip_fail_times)
                return

            # Commit nonce AFTER signature verification (double-checked under nonce_lock against concurrent replay race)
            with nonce_lock:
                now_commit = int(time.time())
                cutoff = now_commit - _LAN_NONCE_RETENTION_SEC
                for k in [k for k, v in seen_nonces.items() if v < cutoff]:
                    del seen_nonces[k]
                if nk in seen_nonces:
                    return
                if len(seen_nonces) >= _LAN_MAX_SEEN_NONCES:
                    oldest_key = min(seen_nonces, key=seen_nonces.__getitem__)
                    del seen_nonces[oldest_key]
                seen_nonces[nk] = now_commit

            vault_root = DEFAULT_OFFLINE_VAULT_DIR.resolve()
            chunk_file = (vault_root / src_id / f"chunk_{cidx}.bin").resolve()
            if vault_root not in chunk_file.parents or not chunk_file.is_file():
                return
            fsize = chunk_file.stat().st_size
            if offset >= fsize:
                return
            to_send = min(req_len, fsize - offset)
            conn.sendall(f"OK {to_send}\n".encode("utf-8"))
            with open(chunk_file, "rb") as fh:
                fh.seek(offset)
                rem = to_send
                while rem > 0:
                    buf = fh.read(min(65536, rem))
                    if not buf:
                        break
                    conn.sendall(buf)
                    rem -= len(buf)
        except Exception:
            pass
        finally:
            try:
                conn.close()
            except Exception:
                pass
            conn_sem.release()
