"""TelePort Setup Studio — OpsLanOfflineMixin: Offline vault manager, SHA-256 verifier, anti-ban check & signed LAN-Beam server."""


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


from studio_modules.helpers_ed25519 import verify_ed25519_in_process


class OpsLanOfflineMixin:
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
