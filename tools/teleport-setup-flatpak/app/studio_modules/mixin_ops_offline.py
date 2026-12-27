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
    extract_json_object_from_output,
    filter_active_lan_beam_keys,
    find_local_lan_ipv4,
    save_config,
)

from studio_modules.helpers_diagnostics import (
    bot_status_pill_info,
    guest_pass_status_pill_info,
    proposal_status_pill_info,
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
    def _on_create_d1_backup(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(bkp_dir, 0o700)
        except OSError:
            pass
        out_file = str(bkp_dir / f"{db_name}-backup-{time.strftime('%Y%m%d-%H%M%S')}.sql")

        def _do_backup():
            r = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "export", db_name, "--remote", f"--output={out_file}"], repo_dir)
            if r[0] == 0:
                try:
                    os.chmod(out_file, 0o600)
                except OSError:
                    pass
                return True, f"Sicherung gespeichert: {Path(out_file).name}"
            return False, "Sicherung fehlgeschlagen."

        self._run_background("Cloud-Datenbank sichern", _do_backup)

    def _on_query_d1_status(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql = "SELECT (SELECT COUNT(*) FROM media_catalog) AS filme_serien, (SELECT COUNT(*) FROM media_sources) AS quellen, catalog_revision_id FROM system_meta WHERE id = 1"
        self._run_background(
            "Einträge zählen",
            lambda: (
                lambda r: (r[0] == 0, "Status im Protokoll angezeigt." if r[0] == 0 else "Abfrage fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql], repo_dir)),
        )

    def _on_check_health(self, _btn: Gtk.Button) -> None:
        base_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not base_url.startswith("https://"):
            self.show_toast("Adresse muss mit https:// beginnen.")
            return
        self.log_toggle_btn.set_active(True)
        secrets_file = Path(self.vault_dir_row.get_text().strip()) / "cloudflare-worker-secrets.json"
        health_secret = ""
        try:
            if secrets_file.is_file():
                health_secret = str(json.loads(secrets_file.read_text(encoding="utf-8")).get("HEALTH_SECRET", "")).strip()
        except Exception:
            pass

        def task() -> Tuple[bool, str]:
            hdrs: Dict[str, str] = {"User-Agent": "TelePort-Setup-Studio/1.0", "Accept": "application/json"}
            if health_secret:
                hdrs["X-Health-Secret"] = health_secret
            req = urllib.request.Request(f"{base_url}/health", headers=hdrs)
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    body = resp.read().decode("utf-8", "replace").strip()
                    self.append_log(f"Server-/Datenbank-Test [{resp.status}]: {body[:400]}")
                    if body.startswith("<"):
                        return False, "HTTP 404 / HTML statt JSON — Worker-URL prüfen oder Schritt 2D (Deploy) ausführen."
                    return True, "Dein TelePort-Server ist online & erreichbar (1 Request)!"
            except urllib.error.HTTPError as he:
                self.append_log(f"Server-Test Fehler [HTTP {he.code}]: {he}")
                if he.code == 404:
                    return False, "HTTP 404: Route /health nicht gefunden — Worker-URL prüfen oder neu deployen."
                if he.code == 429:
                    return False, "HTTP 429: Cloudflare Free-Tier-Limit / Rate-Limit erreicht — bitte kurz warten."
                if he.code in (401, 403):
                    return False, "HTTP 403: HEALTH_SECRET weicht ab — bitte in Schritt 2C Secrets abgleichen."
                if he.code == 503:
                    return False, "HTTP 503: Cloudflare D1 nicht verbunden oder überlastet."
                return False, f"Server-Fehler (HTTP {he.code})."
            except Exception as exc:
                self.append_log(f"Server-Test fehlgeschlagen: {exc}")
                return False, "TelePort-Server aktuell nicht erreichbar (Offline / DNS / Timeout)."

        self._run_background("Verbindung testen", task)

    def _on_bot_auto_setup(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        standby_csv = self.hydra_standby_row.get_text().strip()
        bot_tok = self.bot_token_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst in Schritt 2 oder 6 eine gültige https:// Server-Adresse eintragen.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status("1/2: Verbinde Telegram-Webhook…", 0.35)
            env_extra = {"TP_SETUP_BOT_TOKEN": bot_tok} if bot_tok else None
            rc_w, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
                env_extra,
            )
            if rc_w != 0:
                return False, "Webhook konnte nicht aktiviert werden (erst Cloudflare Schritt C & D ausführen)."

            self._set_status("2/2: Bot API 10.5 Schutzsperre & Hydra-Anker setzen…", 0.75)
            argv = ["npx", "tsx", "scripts/admin-ops.ts", "bot-auto-setup", "--worker-url", worker_url, "--vault-dir", vault_dir]
            if standby_csv:
                argv.extend(["--standby-urls", standby_csv])
            rc_a, _ = self._exec_sync_host(argv, repo_dir, env_extra)
            if rc_a != 0:
                return False, "Bot-Auto-Setup fehlgeschlagen (prüfe Bot-Token & Admin-Key)."
            return True, "Bot ist per Bot API 10.5 abgesichert, Webhook aktiv & Hydra-Anker gespeichert!"

        self._run_background("Bot automatisch einrichten (Bot API 10.5)", task)

    def _render_loaded_bots_ui(self, bots: List[dict]) -> bool:
        for old in self._adm_bot_rows:
            self.adm_bots_list_exp.remove(old)
        self._adm_bot_rows.clear()
        self.adm_bots_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(bots)} Bot(s) im Delivery-/Mesh-Pool")
        )
        if not bots:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Noch keine Zusatz-Bots im Pool"),
                subtitle=GLib.markup_escape_text("Trage oben einen eigenen Zusatz-Bot oder Freundes-Bot (federated_peer) ein."),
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
                sub = f"Modus: {mode} · Zone: {zone}"
                if b.get("peer_origin"):
                    sub += f" · Peer: {b.get('peer_origin')}"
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
        self.adm_bots_list_exp.set_expanded(True)
        if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
            now_ms_b = int(time.time() * 1000)
            self._last_d1_stats["bots_total"] = len(bots)
            self._last_d1_stats["bots_active"] = sum(
                1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) <= now_ms_b
            )
            self._last_d1_stats["bots_flood"] = sum(
                1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) > now_ms_b
            )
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
                return False, "Bot-Pool konnte nicht geladen werden."
            parsed = extract_json_object_from_output(out)
            bots = parsed.get("bots") or []
            GLib.idle_add(self._render_loaded_bots_ui, bots)
            return True, f"{len(bots)} Bot(s) aus dem Pool geladen!"

        self._run_background("Liefer-Bots laden", task)

    def _on_admin_upsert_bot(self, _btn: Gtk.Button) -> None:
        bid = self.adm_bot_id_row.get_text().strip()
        uname = self.adm_bot_user_row.get_text().strip().lstrip("@")
        if not bid or not uname:
            self.show_toast("Bitte Bot-ID und Telegram Bot-Namen ausfüllen.")
            return
        idx = self.adm_bot_mode_row.get_selected()
        mode = self.adm_bot_mode_codes[idx] if 0 <= idx < len(self.adm_bot_mode_codes) else "delivery"
        zone = self.adm_bot_zone_row.get_text().strip() or "eu-central"
        channels = self.adm_bot_channels_row.get_text().strip()
        peer_origin = self.adm_bot_peer_origin_row.get_text().strip()
        raw_tok = self.adm_bot_token_row.get_text().strip()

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
            rc, _ = self._exec_sync_host(argv, repo_dir, extra_env)
            if rc != 0:
                return False, "Bot konnte nicht gespeichert werden (evtl. 5-Bot-pro-Kanal-Limit erreicht)."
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
            return True, f"Bot @{uname} ({mode}) im Pool gespeichert!"

        self._run_background(f"Bot @{uname} speichern", task)

    def _on_admin_delete_bot(self, bot_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, _ = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "delete-delivery-bot", "--worker-url", worker_url, "--vault-dir", vault_dir, "--bot-id", bot_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, "Bot konnte nicht entfernt werden."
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
                f"Airlock: {pending_air} warten auf Klon · {ready_air} bereit zum Abgleich · Selbstheilung: {pending_heal} offen"
            )
        )
        for old in self._adm_proposal_rows:
            self.adm_proposals_exp.remove(old)
        self._adm_proposal_rows.clear()
        pending_props = [p for p in proposals if p.get("status") == "pending"]
        self.adm_proposals_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(pending_props)} offen ({len(proposals)} gesamt)")
        )
        if not proposals:
            empty_r = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Mirror-Vorschläge vorhanden"),
                subtitle=GLib.markup_escape_text("Sobald Freunde Mirrors oder Airlock-Treffer einreichen, erscheinen sie hier."),
            )
            self.adm_proposals_exp.add_row(empty_r)
            self._adm_proposal_rows.append(empty_r)
        else:
            for p in proposals[:25]:
                pid = str(p.get("proposal_id") or "")
                kind = str(p.get("kind") or "")
                mid = str(p.get("media_id") or "")
                pst = str(p.get("status") or "pending")
                pill_txt, pill_cls = proposal_status_pill_info(p)
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"{mid} ({kind})"),
                    subtitle=GLib.markup_escape_text(f"ID: {pid} · Rolle: {p.get('submitter_role') or 'trusted'}"),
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
                return False, "Community-Status konnte nicht vollständig geladen werden."
            items = extract_json_object_from_output(out1).get("items") or []
            props = extract_json_object_from_output(out2).get("proposals") or []
            jobs = extract_json_object_from_output(out3).get("jobs") or []
            GLib.idle_add(self._render_mesh_status_ui, items, props, jobs)
            return True, f"Geladen: {len(items)} Airlock, {len(props)} Vorschläge, {len(jobs)} Heilungs-Jobs"

        self._run_background("Community- & Heilungs-Status laden", task)

    def _on_admin_review_proposal(self, proposal_id: str, decision: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "review-proposal", "--worker-url", worker_url, "--vault-dir", vault_dir, "--proposal-id", proposal_id, "--decision", decision],
                repo_dir,
            )
            if rc != 0:
                return False, "Bewertung fehlgeschlagen."
            return True, f"Vorschlag {proposal_id} wurde auf „{decision}“ gesetzt!"

        self._run_background(
            f"Vorschlag {decision}",
            task,
            on_complete=lambda ok, _m: self._on_admin_load_mesh_status() if ok else None,
        )

    def _on_admin_replication_step(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        self._run_background(
            "Replikations-/Heilungs-Schritt ausführen",
            lambda: (
                lambda r: (r[0] == 0, "1 Replikations-/Heilungs-Schritt ausgeführt (Details im Log)." if r[0] == 0 else "Schritt fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "replication-step", "--force", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)),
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
        self._run_background(
            "Beacon-Kanal speichern",
            lambda: (
                lambda r: (r[0] == 0, f"Beacon-Kanal {bid} gespeichert!" if r[0] == 0 else "Speichern fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "set-beacon-config", "--worker-url", worker_url, "--vault-dir", vault_dir, "--beacon-chat-id", bid], repo_dir)),
        )

    def _on_shamir_split(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / f"shamir-2of3-{time.strftime('%Y%m%d-%H%M%S')}.txt")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "shamir-split", "--shares", "3", "--threshold", "2", "--vault-dir", vault_dir, "--out", out_path],
                repo_dir,
            )
            if rc != 0:
                return False, "Erzeugung der 2-aus-3 Codes fehlgeschlagen."
            GLib.idle_add(self.shamir_out_row.set_subtitle, GLib.markup_escape_text(f"Gespeichert (chmod 0600): {out_path}"))
            return True, f"3 Notfall-Codes (2-aus-3) erstellt unter {Path(out_path).name}!"

        self._run_background("Shamir 2-aus-3 Codes erzeugen", task)

    def _on_shamir_recover(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Datei mit mindestens 2 TPSHAMIR1-Codes wählen")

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
                    rc, _ = self._exec_sync_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "shamir-recover", "--shares-file", chosen, "--vault-dir", vault_dir],
                        repo_dir,
                    )
                    if rc != 0:
                        return False, "Wiederherstellung fehlgeschlagen (mind. 2 gültige TPSHAMIR1-Zeilen nötig)."
                    GLib.idle_add(self._refresh_autofill_status)
                    return True, "Alle Root-Schlüssel aus den 2-aus-3 Codes wiederhergestellt!"

                self._run_background("Schlüssel aus Shamir-Codes retten", task)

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
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / f"d1-vault-export-{time.strftime('%Y%m%d-%H%M%S')}.json")
        self._run_background(
            "Cloud-Tresor sichern",
            lambda: (
                lambda r: (r[0] == 0, f"Cloud-Tresor gesichert: {Path(out_path).name}" if r[0] == 0 else "Export fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "vault-export", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", out_path], repo_dir)),
        )

    def _on_vault_restore(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Cloud-Tresor-Backup (d1-vault-export-*.json) wählen")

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
                self._run_background(
                    "Cloud-Tresor wiederherstellen",
                    lambda: (
                        lambda r: (r[0] == 0, "Cloud-Tresor sauber auf den Server eingespielt!" if r[0] == 0 else "Restore fehlgeschlagen.")
                    )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "vault-restore", "--worker-url", worker_url, "--vault-dir", vault_dir, "--in", chosen], repo_dir)),
                )

            self._confirm_action(
                "Cloud-Tresor auf Server einspielen?",
                f"Spielt {Path(chosen).name} in <=96-KB-Paketen ein (Fortschritt & Merkliste werden dank ON CONFLICT DO NOTHING nicht überschrieben).",
                "Ja, einspielen",
                _do_restore,
            )

        dialog.open(self, None, _on_picked)

    def _on_build_emergency_db(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / "catalog.tpdb.bin")
        self._run_background(
            "Signierte Offline-Notfall-DB (catalog.tpdb.bin) bauen",
            lambda: (
                lambda r: (r[0] == 0, f"Offline-Notfall-DB fertig: {out_path}" if r[0] == 0 else "Erzeugung fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "build-emergency-db", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", out_path], repo_dir)),
        )

    def _on_run_smoke_test(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst in Schritt 2 eine gültige https:// Server-Adresse eintragen.")
            return
        self.log_toggle_btn.set_active(True)
        secrets_file = Path(vault_dir) / "cloudflare-worker-secrets.json"
        health_secret = ""
        try:
            if secrets_file.is_file():
                health_secret = str(json.loads(secrets_file.read_text(encoding="utf-8")).get("HEALTH_SECRET", "")).strip()
        except Exception:
            pass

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
            return False, f"Live-Smoke-Test fehlgeschlagen ({pass_cnt} PASS, {fail_cnt} FAIL)."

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
                sub_parts = [p for p in [note_txt, f"ID: {wid}", f"Key v{w.get('key_version', 1)}"] if p]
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
                return False, "Wunsch-Board konnte nicht geladen werden."
            wishes = extract_json_object_from_output(out).get("wishes") or []
            GLib.idle_add(self._render_loaded_wishes_ui, wishes)
            return True, f"{len(wishes)} Filmwunsch/Wünsche geladen!"

        self._run_background("Wunsch-Board laden", task)

    def _on_admin_set_wish_status(self, wish_id: str, new_status: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-wish-status", "--worker-url", worker_url, "--vault-dir", vault_dir, "--wish-id", wish_id, "--status", new_status],
                repo_dir,
            )
            if rc != 0:
                return False, "Wunsch-Status konnte nicht aktualisiert werden."
            rc2, out2 = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-wishes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc2 == 0:
                try:
                    GLib.idle_add(self._render_loaded_wishes_ui, extract_json_object_from_output(out2).get("wishes") or [])
                except Exception:
                    pass
            return True, f"Wunsch {wish_id} → {new_status}"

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
                return False, "Gastpässe konnten nicht geladen werden."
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
                rc, _ = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "revoke-guest-pass", "--worker-url", worker_url, "--vault-dir", vault_dir, "--pass-id", pass_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, "Gastpass-Widerruf fehlgeschlagen."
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
        self._stop_lan_beam_internal()
        return False

    def _refresh_offline_vault_summary_only(self) -> None:
        DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(DEFAULT_OFFLINE_VAULT_DIR, 0o700)
        except Exception:
            pass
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
        self.overview_antiban_row.set_subtitle("✅ Aktiv — 429-Auto-Pause (+20%), ≥3,5s Takt, Loop-Breaker &amp; Invite-RL")
        lan_txt = f" · 📡 LAN {self._lan_bound_endpoint}" if self._lan_bound_endpoint else ""
        self.overview_offline_row.set_subtitle(
            GLib.markup_escape_text(f"🧳 {len(src_dirs)} Titel ({used_mb:.1f} MB) · {free_gb:.1f} GB frei{lan_txt}")
        )
        self._sidebar_rows["offline"].set_subtitle(
            GLib.markup_escape_text("📡 LAN aktiv" if self._lan_bound_endpoint else f"🧳 {len(src_dirs)} Titel")
        )

    def _on_check_antiban_status(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte erst eine gültige Server-Adresse eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Bot-Status konnte nicht abgerufen werden."
            bots = extract_json_object_from_output(out).get("bots") or []
            now_ms = int(time.time() * 1000)
            paused = [b for b in bots if int(b.get("flood_until") or 0) > now_ms]
            msg = (
                f"⚠️ {len(paused)} von {len(bots)} Bots aktuell in automatischer 429-Schutzpause"
                if paused
                else f"✅ Alle {len(bots)} Pool-Bots frei (0 aktive 429-Pausen, Anti-Ban aktiv)"
            )
            GLib.idle_add(self.ab_live_status_row.set_subtitle, GLib.markup_escape_text(msg))
            return True, msg

        self._run_background("Anti-Ban & FloodWait-Check", task)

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
                subtitle="Lege verschlüsselte .bin-Chunks unter ~/.local/share/teleport-setup/offline_vault/<sourceId>/ ab.",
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
        DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
        try:
            launcher = Gtk.UriLauncher.new(DEFAULT_OFFLINE_VAULT_DIR.resolve().as_uri())
            launcher.launch(self, None, None)
        except Exception:
            try:
                subprocess.Popen(["xdg-open", str(DEFAULT_OFFLINE_VAULT_DIR.resolve())])
            except Exception as exc:
                self.show_toast(f"Ordner konnte nicht geöffnet werden: {exc}")

    def _on_import_offline_chunks(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Film-Ordner mit chunk_*.bin für PC-LAN-Beam wählen (Ordnername = source_id)")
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
            DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
            needed = sum(c.stat().st_size for c in chunks)
            free_after = shutil.disk_usage(str(DEFAULT_OFFLINE_VAULT_DIR)).free - needed
            if free_after < OFFLINE_MIN_FREE_BYTES:
                return False, "Zu wenig Speicherplatz (1-GB-StatFs-Notbremse verhindert Import)."
            dest_dir = DEFAULT_OFFLINE_VAULT_DIR / source_id
            dest_dir.mkdir(parents=True, exist_ok=True)
            os.chmod(dest_dir, 0o700)
            for cf in chunks:
                dst = dest_dir / cf.name
                shutil.copy2(cf, dst)
                os.chmod(dst, 0o600)
            mf = src_dir / "manifest.json"
            if mf.is_file():
                shutil.copy2(mf, dest_dir / "manifest.json")
                os.chmod(dest_dir / "manifest.json", 0o600)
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

    def _on_verify_offline_vault_sha256(self, _btn: Gtk.Button) -> None:
        def task() -> Tuple[bool, str]:
            DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
            checked = 0
            failed = 0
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
                            failed += 1
                            cfile.unlink(missing_ok=True)
                            self.append_log(f"⚠️ Korrupter Offline-Chunk entfernt: {sd.name}/chunk_{idx}.bin")
                except Exception as exc:
                    self.append_log(f"Manifest-Fehler ({sd.name}): {exc}")
                    failed += 1
            GLib.idle_add(self._render_offline_vault_list)
            if failed > 0:
                return False, f"{failed} beschädigte(r) Chunk(s) erkannt & gelöscht ({checked} geprüft)."
            return True, f"SHA-256 OK: {checked} Chunk(s) intakt (Titel ohne Manifest: {no_manifest})."

        self._run_background("Offline-Koffer SHA-256 prüfen", task)

    def _stop_lan_beam_internal(self) -> None:
        self._lan_stop_event.set()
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
            return None
        try:
            devs = extract_json_object_from_output(out).get("devices") or []
        except Exception:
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
            endpoint = self._lan_bound_endpoint
            if endpoint and not self._lan_stop_event.is_set():
                def _upd_subtitle() -> bool:
                    if not self._lan_stop_event.is_set() and self._lan_bound_endpoint:
                        self.lan_beam_status_row.set_subtitle(
                            GLib.markup_escape_text(
                                f"🟢 Aktiv auf {self._lan_bound_endpoint} ({len(allowed_keys)} Gerät(e) autorisiert, TPLAN1)"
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
        if self._lan_bound_endpoint:
            self._copy_text_to_clipboard(self._lan_bound_endpoint, "Heim-WLAN-Beam-Adresse kopiert!")

    def _on_toggle_lan_beam(self, _btn: Gtk.Button) -> None:
        if self._lan_server_socket is not None:
            self._stop_lan_beam_internal()
            self.lan_toggle_btn.set_label("Starten")
            self.lan_copy_btn.set_sensitive(False)
            self.lan_beam_status_row.set_subtitle("⚪ Gestoppt")
            self._refresh_offline_vault_summary_only()
            self.show_toast("Heim-WLAN-Beam gestoppt.")
            return

        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            lan_ip = find_local_lan_ipv4()
            if not lan_ip:
                return False, "Keine private RFC1918 Heim-WLAN-IP (192.168.*/10.*) gefunden."
            if not worker_url.startswith("https://"):
                return False, "Bitte erst Server-Adresse (https://…) konfigurieren."
            self._lan_keys_refreshing = False
            allowed_keys = self._reload_lan_allowed_keys(repo_dir, vault_dir, worker_url, quiet=False)
            if allowed_keys is None:
                return False, "Konnte erlaubte Geräte-Schlüssel nicht laden."
            if not allowed_keys:
                return False, "Keine aktiven, nicht gesperrten Geräte mit Ed25519-Key gefunden — erst Gerät koppeln!"

            self._lan_stop_event.clear()
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            srv.settimeout(1.0)
            srv.bind((lan_ip, 0))
            srv.listen(16)
            self._lan_server_socket = srv
            port = srv.getsockname()[1]
            self._lan_bound_endpoint = f"{lan_ip}:{port}"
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

            def _ui_up() -> bool:
                self.lan_toggle_btn.set_label("Stoppen")
                self.lan_copy_btn.set_sensitive(True)
                self.lan_beam_status_row.set_subtitle(
                    GLib.markup_escape_text(f"🟢 Aktiv auf {self._lan_bound_endpoint} ({len(allowed_keys)} Gerät(e) autorisiert, TPLAN1)")
                )
                self._refresh_offline_vault_summary_only()
                return False

            GLib.idle_add(_ui_up)
            return True, f"Heim-WLAN-Beam aktiv auf {self._lan_bound_endpoint}!"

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
                ch = conn.recv(1)
                if not ch or ch == b"\n":
                    break
                line_bytes += ch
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
