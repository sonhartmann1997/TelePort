"""TelePort Setup Studio — OpsBotsMeshMixin: Delivery/mesh bot pool, replication proposals, wishes & guest passes."""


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



class OpsBotsMeshMixin:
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
