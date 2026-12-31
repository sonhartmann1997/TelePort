"""TelePort Setup Studio — AdminUsersRenderMixin: Contacts picker, auto-load, cockpit search/filter/sort, orphan cleanup, nickname edit & user list renderer."""


import json
import os
import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gdk, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    IN_FLATPAK,
    MAX_AUTO_DETECTED_CHANNELS,
    build_storage_channels_upsert_sql,
    compute_user_hash_local,
    detect_contiguous_channel_msg_ranges,
    encode_qr_matrix,
    extract_json_array_from_output,
    extract_json_object_from_output,
    format_catalog_bytes_human,
    host_command_context,
    load_admin_contacts_0600,
    load_vault_secrets_0600,
    normalize_telegram_channel_id,
    save_admin_contact_0600,
    scan_channel_details_from_catalog,
    scan_channel_ids_from_catalog,
    upsert_admin_contact_by_hash_0600,
)

from studio_modules.helpers_diagnostics import (
    channel_status_pill_info,
    check_telegram_webhook_live,
    count_user_revocations_30d,
    device_status_bucket,
    device_status_pill_info,
    filter_cockpit_users_and_devices,
    format_relative_last_seen,
    is_orphan_br_placeholder,
    platform_icon_and_label,
    sort_cockpit_entries,
    translate_teleport_cli_error,
)

_STORAGE_CHANNELS_SELECT_SQL = (
    "SELECT channel_id, role, zone, is_active, health_status, fail_count "
    "FROM storage_channels ORDER BY role, channel_id;"
)




class AdminUsersRenderMixin:
    def _refresh_manual_tg_contacts_picker(self) -> None:
        if not hasattr(self, "adm_tg_contact_combo"):
            return
        vault_dir = self.vault_dir_row.get_text().strip()
        contacts = load_admin_contacts_0600(vault_dir)
        dir_users_by_uh: Dict[str, dict] = {}
        for u in ((getattr(self, "_last_directory_data", None) or {}).get("users") or []):
            if isinstance(u, dict) and u.get("user_hash"):
                dir_users_by_uh[str(u.get("user_hash"))] = u

        entries: List[Tuple[str, str, str]] = [("", "", "")]
        labels: List[str] = ["— Manuell eingeben —"]
        seen_tg: set = set()

        for uh_k, c_obj in contacts.items():
            if not isinstance(c_obj, dict):
                continue
            tg_val = str(c_obj.get("tg_id") or "").strip()
            if not re.match(r"^\d{3,20}$", tg_val) or tg_val in seen_tg:
                continue
            seen_tg.add(tg_val)
            lbl = str(c_obj.get("label") or "").strip()
            u_info = dir_users_by_uh.get(uh_k) or {}
            role_map = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}
            st_map = {"active": "aktiv", "revoked": "gesperrt", "shadow_quarantine": "Quarantäne"}
            role_raw = str(u_info.get("role") or "").strip()
            st_raw = str(u_info.get("status") or "").strip()
            role_disp = role_map.get(role_raw, role_raw)
            st_disp = st_map.get(st_raw, st_raw)
            extra = f" · {role_disp}/{st_disp}" if role_disp else ""
            disp = f"{lbl or 'Kontakt'} (TG-ID {tg_val}{extra})"
            entries.append((tg_val, lbl, uh_k))
            labels.append(disp)

        raw_admins = (
            self.admin_ids_row.get_text().strip()
            if hasattr(self, "admin_ids_row")
            else str(self.cfg.get("admin_ids") or "").strip()
        )
        for aid in [x.strip() for x in raw_admins.split(",") if re.match(r"^\d{3,20}$", x.strip())]:
            if aid in seen_tg:
                continue
            seen_tg.add(aid)
            auh = compute_user_hash_local(vault_dir, aid) or ""
            entries.append((aid, "Du (Admin)", auh))
            labels.append(f"Du (Admin · TG-ID {aid})")

        self._adm_manual_tg_updating = True
        try:
            self._adm_manual_tg_contacts = entries
            self.adm_tg_contact_combo.set_model(Gtk.StringList.new(labels))
            self.adm_tg_contact_combo.set_selected(0)
        finally:
            self._adm_manual_tg_updating = False

    def _prefill_manual_tg_known_user(self, tg_id: str) -> bool:
        vault_dir = self.vault_dir_row.get_text().strip()
        uh = compute_user_hash_local(vault_dir, tg_id) or ""
        if not uh:
            return False
        contacts = load_admin_contacts_0600(vault_dir)
        c_lbl = str((contacts.get(uh) or {}).get("label") or "").strip()
        matched_user: Optional[dict] = None
        for u in ((getattr(self, "_last_directory_data", None) or {}).get("users") or []):
            if isinstance(u, dict) and str(u.get("user_hash") or "") == uh:
                matched_user = u
                break
        if matched_user:
            u_lbl = c_lbl or str(matched_user.get("local_label") or "").strip()
            if u_lbl and hasattr(self, "adm_tg_label_row"):
                self.adm_tg_label_row.set_text(u_lbl)
            u_role = str(matched_user.get("role") or "member").strip().lower()
            if u_role in self.adm_role_codes:
                self.adm_role_row.set_selected(self.adm_role_codes.index(u_role))
            u_status = str(matched_user.get("status") or "active").strip().lower()
            if u_status in self.adm_status_codes:
                self.adm_status_row.set_selected(self.adm_status_codes.index(u_status))
            return True
        if c_lbl:
            if hasattr(self, "adm_tg_label_row"):
                self.adm_tg_label_row.set_text(c_lbl)
            return True
        return False

    def _on_manual_tg_contact_selected(self, combo: Adw.ComboRow, _pspec) -> None:
        if getattr(self, "_adm_manual_tg_updating", False):
            return
        idx = int(combo.get_selected())
        entries = getattr(self, "_adm_manual_tg_contacts", None) or []
        if 0 < idx < len(entries):
            tg_val, lbl, _uh = entries[idx]
            self._adm_manual_tg_updating = True
            try:
                if tg_val:
                    self.adm_tg_id_row.set_text(tg_val)
                if lbl:
                    self.adm_tg_label_row.set_text(lbl)
            finally:
                self._adm_manual_tg_updating = False
            if tg_val:
                self._on_manual_tg_id_changed(self.adm_tg_id_row)

    def _on_manual_tg_id_changed(self, entry: Adw.EntryRow) -> None:
        if not hasattr(self, "adm_tg_id_status_pill"):
            return
        raw = entry.get_text().strip()
        pill = self.adm_tg_id_status_pill
        for cls in ("tp-pill-active", "tp-pill-waiting", "tp-pill-vip", "tp-pill-revoked", "tp-pill-neutral"):
            pill.remove_css_class(cls)
        if not raw:
            pill.set_visible(False)
            return
        if raw.startswith("-100"):
            pill.set_text("Kanal-ID!")
            pill.add_css_class("tp-pill-revoked")
            pill.set_tooltip_text("Das ist eine Kanal-ID — für Nutzer bitte die positive Telegram-Benutzer-ID eintragen")
            pill.set_visible(True)
            return
        if not re.match(r"^\d{3,20}$", raw):
            pill.set_text("Nur Ziffern")
            pill.add_css_class("tp-pill-revoked")
            pill.set_tooltip_text("Telegram-Benutzer-ID besteht aus 3 bis 20 Ziffern")
            pill.set_visible(True)
            return
        known = self._prefill_manual_tg_known_user(raw)
        if known:
            pill.set_text("Bekannt ✓")
            pill.add_css_class("tp-pill-active")
            pill.set_tooltip_text("Nutzer gefunden — Spitzname, Rolle & Status wurden vorbelegt")
        else:
            pill.set_text("Gültig ✓")
            pill.add_css_class("tp-pill-vip")
            pill.set_tooltip_text("Gültige Telegram-Benutzer-ID (neues Konto)")
        pill.set_visible(True)

    def _confirm_revoke_with_limit(
        self,
        heading: str,
        detail_text: str,
        who_txt: str,
        used_30d: int,
        max_30d: int,
        confirm_label: str,
        on_confirm: Callable[[], None],
    ) -> None:
        """Shows a clean Adw.AlertDialog with the 30-day revocation limit before any revocation."""
        dlg = Adw.AlertDialog(heading=heading, body="")
        dlg.set_body_use_markup(True)
        remaining = max(0, max_30d - used_30d)
        limit_str = f"{used_30d} von {max_30d} Selbst-Widerrufen verbraucht"
        if used_30d >= max_30d:
            limit_note = "Limit erreicht: Der Nutzer kann erst nach Ablauf des 30-Tage-Fensters wieder selbst ein Gerät tauschen."
        elif used_30d + 1 >= max_30d:
            limit_note = f"Nach diesem Widerruf ist das 30-Tage-Limit ausgeschöpft (aktuell noch {remaining} frei)."
        else:
            limit_note = f"Aktuell noch {remaining} von {max_30d} im 30-Tage-Fenster verfügbar."
        body_markup = (
            f"{GLib.markup_escape_text(detail_text)}\n\n"
            f"<b>{GLib.markup_escape_text(f'30-Tage-Revocation-Limit ({who_txt}):')}</b>\n"
            f"<b>{GLib.markup_escape_text(limit_str)}</b>\n"
            f"{GLib.markup_escape_text(limit_note)}"
        )
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("confirm", confirm_label)
        dlg.set_response_appearance("confirm", Adw.ResponseAppearance.DESTRUCTIVE)
        dlg.set_default_response("cancel")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "confirm":
                on_confirm()

        dlg.connect("response", _on_resp)
        dlg.present(self)

    def _lookup_cached_user_revocations_30d(self, user_hash: str) -> Tuple[int, int]:
        if user_hash and isinstance(self._last_directory_data, dict):
            for u in self._last_directory_data.get("users") or []:
                if isinstance(u, dict) and str(u.get("user_hash") or "") == user_hash:
                    return count_user_revocations_30d(u)
        return 0, 2

    def _maybe_trigger_admin_autoload(self) -> None:
        if self._adm_auto_loaded or self._adm_auto_loading or self.running_task:
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        db_name = self.db_name_row.get_text().strip() if hasattr(self, "db_name_row") else ""
        if not worker_url.startswith("https://"):
            return
        if not (Path(vault_dir) / "admin_ed25519_private.key").is_file():
            return
        self._adm_auto_loading = True
        if hasattr(self, "adm_autoload_spinner"):
            self.adm_autoload_spinner.set_visible(True)
            self.adm_autoload_spinner.start()

        # Quietly refresh Live-Überblick stats in parallel
        if db_name:
            self._refresh_admin_stats_quiet_async()

        def _bg() -> None:
            parsed_obj: Optional[dict] = None
            try:
                rc, out = self._exec_quiet_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                    timeout=25,
                )
                if rc == 0:
                    parsed_obj = extract_json_object_from_output(out)
            except Exception:
                parsed_obj = None

            def _finish() -> bool:
                self._adm_auto_loading = False
                if hasattr(self, "adm_autoload_spinner"):
                    self.adm_autoload_spinner.stop()
                    self.adm_autoload_spinner.set_visible(False)
                if parsed_obj is not None:
                    self._render_loaded_users_ui(parsed_obj)
                return False

            GLib.idle_add(_finish)

        threading.Thread(target=_bg, daemon=True).start()

        # Quietly preload storage_channels in background without expanding the ExpanderRow
        if db_name and not self._adm_exp_loaded.get("channels"):
            def _bg_ch() -> None:
                try:
                    rc_c, rows_c, _ = self._query_storage_channels_sync(repo_dir, db_name, quiet=True, timeout=20)
                    if rc_c == 0 and rows_c is not None:
                        GLib.idle_add(self._render_loaded_channels_ui, rows_c, False)
                except Exception:
                    pass

            threading.Thread(target=_bg_ch, daemon=True).start()

    def _on_cockpit_search_changed(self, entry: Gtk.SearchEntry) -> None:
        self._adm_search_query = entry.get_text().strip()
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_cockpit_sort_changed(self, dropdown: Gtk.DropDown, _pspec) -> None:
        if self._adm_filter_updating:
            return
        idx = int(dropdown.get_selected())
        sort_codes = getattr(self, "adm_sort_codes", None) or [
            "last_active",
            "name_asc",
            "role",
            "status",
            "devices_desc",
            "newest",
        ]
        self._adm_sort_by = sort_codes[idx] if 0 <= idx < len(sort_codes) else "last_active"
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_cockpit_filter_toggled(self, btn: Gtk.ToggleButton, status_key: str) -> None:
        if self._adm_filter_updating:
            return
        if not btn.get_active():
            if self._adm_filter_status == status_key:
                self._adm_filter_updating = True
                btn.set_active(True)
                self._adm_filter_updating = False
            return
        self._adm_filter_updating = True
        self._adm_filter_status = status_key
        for k, other in self.adm_filter_btns.items():
            if k != status_key and other.get_active():
                other.set_active(False)
        self._adm_filter_updating = False
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_cockpit_orphans_toggled(self, btn: Gtk.ToggleButton) -> None:
        if self._adm_filter_updating:
            return
        self._adm_show_orphans = bool(btn.get_active())
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_admin_cleanup_orphan_placeholders(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Schritt 2 (Cloudflare Worker-URL) einrichten.")
            return

        def _do_cleanup() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx",
                        "tsx",
                        "scripts/admin-ops.ts",
                        "cleanup-orphan-placeholders",
                        "--worker-url",
                        worker_url,
                        "--vault-dir",
                        vault_dir,
                    ],
                    repo_dir,
                    timeout=30,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Platzhalter-Bereinigung fehlgeschlagen.")
                parsed = extract_json_object_from_output(out) or {}
                deleted_cnt = int(parsed.get("deleted_count") or 0)
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if deleted_cnt == 0:
                    return True, "Keine leeren Browser-Konten zum Bereinigen gefunden."
                if deleted_cnt == 1:
                    return True, "1 leeres Browser-Konto wurde sauber aus der Datenbank entfernt."
                return True, f"{deleted_cnt} leere Browser-Konten wurden sauber aus der Datenbank entfernt."

            self._run_background("Leere Browser-Konten bereinigen", task)

        self._confirm_action(
            "Leere Browser-Konten bereinigen?",
            "Entfernt alle leeren Browser-Konten ohne aktive Geräte und ohne aktive Clubkarten dauerhaft aus der Datenbank.",
            "Ja, bereinigen",
            _do_cleanup,
        )

    def _reset_cockpit_filters(self) -> None:
        self._adm_filter_updating = True
        self._adm_filter_status = "all"
        self._adm_show_orphans = False
        self._adm_search_query = ""
        for k, tb in self.adm_filter_btns.items():
            tb.set_active(k == "all")
        if hasattr(self, "adm_orphans_toggle"):
            self.adm_orphans_toggle.set_active(False)
        self._adm_filter_updating = False
        if hasattr(self, "adm_search_entry"):
            self.adm_search_entry.set_text("")
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_admin_edit_nickname(self, user_hash: str, current_label: str, tg_id: str = "") -> None:
        dlg = Adw.AlertDialog(heading="Spitznamen bearbeiten", body="")
        dlg.set_body_use_markup(True)
        id_hint = f"TG-ID {tg_id}" if tg_id else f"Hash {user_hash[:14]}…"
        dlg.set_body(
            f"{GLib.markup_escape_text(f'Lokal gespeicherter Spitzname für {id_hint} (verlässt niemals deinen PC).')}"
        )
        entry = Gtk.Entry()
        entry.set_placeholder_text("z. B. Wohnzimmer TV, Anna, Max…")
        entry.set_text(current_label)
        entry.set_hexpand(True)
        dlg.set_extra_child(entry)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("save", "Speichern")
        dlg.set_response_appearance("save", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("save")
        dlg.set_close_response("cancel")

        def _commit_save() -> None:
            new_lbl = entry.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()
            ok = upsert_admin_contact_by_hash_0600(
                vault_dir,
                user_hash,
                new_lbl,
                tg_id=tg_id if tg_id else None,
            )
            if not ok:
                self.show_toast("Spitzname konnte lokal nicht gespeichert werden.")
                return
            if isinstance(self._last_directory_data, dict):
                for u_item in self._last_directory_data.get("users") or []:
                    if isinstance(u_item, dict) and str(u_item.get("user_hash") or "") == user_hash:
                        u_item["local_label"] = new_lbl
                self._render_loaded_users_ui(self._last_directory_data)
            self._refresh_manual_tg_contacts_picker()
            if getattr(self, "_last_vip_invites_data", None):
                self._render_vip_invites_ui(self._last_vip_invites_data)
            if getattr(self, "_last_vip_club_cards_data", None):
                self._render_vip_club_cards_ui(self._last_vip_club_cards_data)
            if getattr(self, "_active_live_pairing_ticket", None):
                t_info = (self._active_live_pairing_ticket or {}).get("ticket") or {}
                t_uh = str(t_info.get("target_user_hash") or "").strip()
                self._populate_live_pairing_user_choices(vault_dir, t_uh)
                self._update_live_pairing_hints()
            self.show_toast(
                f"Spitzname „{new_lbl}“ lokal gespeichert."
                if new_lbl
                else "Spitzname lokal zurückgesetzt."
            )

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "save":
                _commit_save()

        entry.connect("activate", lambda _e: (dlg.close(), _commit_save()))
        dlg.connect("response", _on_resp)
        dlg.present(self)

    def _render_loaded_users_ui(self, parsed: dict) -> bool:
        is_fresh_data = parsed is not self._last_directory_data
        self._last_directory_data = parsed
        if is_fresh_data or not self._last_directory_loaded_clock:
            self._last_directory_loaded_clock = time.strftime("%H:%M")
        if is_fresh_data:
            self._last_directory_loaded_mono = time.monotonic()
            self._refresh_manual_tg_contacts_picker()
        self._adm_auto_loaded = True
        try:
            self._last_directory_raw_json = json.dumps(parsed, indent=2, ensure_ascii=False)
        except Exception:
            self._last_directory_raw_json = "{}"
        self.adm_raw_json_buffer.set_text(self._last_directory_raw_json)
        self.adm_tech_details_exp.set_subtitle(
            GLib.markup_escape_text(
                f"Rohes Verzeichnis-JSON ({len(self._last_directory_raw_json):,} Zeichen)".replace(",", ".")
            )
        )

        for old_grp in self._adm_cockpit_groups:
            self.adm_cockpit_box.remove(old_grp)
        self._adm_cockpit_groups.clear()

        users = parsed.get("users") or []
        devs = parsed.get("devices") or []
        kv = parsed.get("current_key_version", 1)
        newly_bound = parsed.get("newly_bound_users") or []
        with_key = sum(1 for d in devs if d.get("has_current_key_envelope"))
        ready_cnt = sum(1 for d in devs if d.get("ready_for_key_grant"))
        orphan_users = [u for u in users if is_orphan_br_placeholder(u)]
        orphan_cnt = len(orphan_users)
        visible_pool_users = [u for u in users if not is_orphan_br_placeholder(u)]
        active_users = sum(1 for u in visible_pool_users if u.get("status") == "active")
        blocked_users = len(visible_pool_users) - active_users

        # Update filter chip counters across all user devices & user-level filters
        all_user_devs = [
            d
            for u in users
            if isinstance(u, dict)
            for d in (u.get("devices") or [])
            if isinstance(d, dict)
        ]
        waiting_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "waiting")
        active_dev_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "active")
        revoked_dev_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "revoked")
        pw_users_cnt = sum(1 for u in users if isinstance(u, dict) and bool(u.get("has_br_password")))
        quarantine_users_cnt = sum(
            1 for u in users if isinstance(u, dict) and str(u.get("status") or "").strip().lower() == "shadow_quarantine"
        )
        banned_users_cnt = sum(
            1 for u in users if isinstance(u, dict) and str(u.get("status") or "").strip().lower() == "revoked"
        )
        ready_waiting_cnt = sum(
            1
            for d in all_user_devs
            if device_status_bucket(d) == "waiting" and bool(d.get("ready_for_key_grant"))
        )
        if hasattr(self, "adm_filter_btns"):
            self.adm_filter_btns["all"].set_label(f"Alle ({len(all_user_devs)})")
            self.adm_filter_btns["waiting"].set_label(f"Wartet ({waiting_cnt})")
            self.adm_filter_btns["active"].set_label(f"Aktiv ({active_dev_cnt})")
            self.adm_filter_btns["revoked"].set_label(f"Widerrufen ({revoked_dev_cnt})")
            if "has_password" in self.adm_filter_btns:
                self.adm_filter_btns["has_password"].set_label(f"Passwort ({pw_users_cnt})")
            if "quarantine" in self.adm_filter_btns:
                self.adm_filter_btns["quarantine"].set_label(f"Quarantäne ({quarantine_users_cnt})")
            if "banned" in self.adm_filter_btns:
                self.adm_filter_btns["banned"].set_label(f"Gesperrt ({banned_users_cnt})")
        if hasattr(self, "adm_orphans_toggle"):
            self.adm_orphans_toggle.set_label(f"Leere Browser-Konten ({orphan_cnt})")
            self.adm_orphans_toggle.set_visible(orphan_cnt > 0 or bool(self._adm_show_orphans))
        if hasattr(self, "adm_cleanup_orphans_btn"):
            self.adm_cleanup_orphans_btn.set_label(f"Leere Konten bereinigen ({orphan_cnt})")
            self.adm_cleanup_orphans_btn.set_visible(orphan_cnt > 0)
        if hasattr(self, "adm_grant_waiting_btn"):
            self.adm_grant_waiting_btn.set_visible(ready_waiting_cnt > 0)
            self.adm_grant_waiting_btn.set_label(
                f"Alle {ready_waiting_cnt} Wartenden versorgen"
                if ready_waiting_cnt > 1
                else "Wartendes Gerät versorgen"
            )

        orphan_hint = (
            f" · {orphan_cnt} leere Browser-Konten ausgeblendet"
            if orphan_cnt > 0 and not self._adm_show_orphans
            else ""
        )
        bound_hint = f" · 🎉 {len(newly_bound)} Einladung(en) neu zugeordnet!" if newly_bound else ""
        clock_hint = f" · Stand: {self._last_directory_loaded_clock}" if self._last_directory_loaded_clock else ""
        self.adm_devices_row.set_subtitle(
            GLib.markup_escape_text(
                f"✅ {active_users} aktiv, {blocked_users} gesperrt/Quarantäne · {len(devs)} aktive Geräte ({ready_cnt} bereit für Film-Schlüssel, {with_key} mit Schlüssel v{kv}){orphan_hint}{bound_hint}{clock_hint}"
            )
        )
        self._refresh_start_live_ampel()

        role_badge = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}
        status_badge = {
            "active": "Aktiv",
            "revoked": "Gesperrt",
            "shadow_quarantine": "Quarantäne",
        }

        vault_dir = self.vault_dir_row.get_text().strip()
        contacts = load_admin_contacts_0600(vault_dir)
        raw_admin_ids = self.admin_ids_row.get_text().strip()
        if raw_admin_ids:
            for aid in [x.strip() for x in raw_admin_ids.split(",") if x.strip()]:
                auh = compute_user_hash_local(vault_dir, aid)
                if auh and auh not in contacts:
                    contacts[auh] = {"tg_id": aid, "label": "Du (Admin)"}

        if not users:
            empty_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Geladene Nutzer & Geräte"))
            empty_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Nutzer gefunden"),
                subtitle=GLib.markup_escape_text("Erstelle oben eine 1-Klick-Einladung oder trage eine Telegram-ID ein."),
            )
            empty_row.add_prefix(Gtk.Image.new_from_icon_name("system-users-symbolic"))
            empty_grp.add(empty_row)
            self.adm_cockpit_box.append(empty_grp)
            self._adm_cockpit_groups.append(empty_grp)
            return False

        filtered_entries = filter_cockpit_users_and_devices(
            users,
            contacts,
            status_filter=self._adm_filter_status,
            query=self._adm_search_query,
            show_orphans=bool(self._adm_show_orphans),
        )
        filtered_entries = sort_cockpit_entries(
            filtered_entries,
            contacts,
            sort_by=getattr(self, "_adm_sort_by", "last_active"),
        )
        if not filtered_entries:
            no_match_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Keine Treffer im Cockpit"))
            filter_names = {
                "all": "Alle",
                "waiting": "Wartet auf Schlüssel",
                "active": "Aktiv",
                "revoked": "Widerrufen / Ausgeloggt",
                "has_password": "Passwort-Login",
                "quarantine": "Quarantäne",
                "banned": "Gesperrt",
                "orphans": "Leere Browser-Konten",
            }
            cur_f = filter_names.get(self._adm_filter_status, self._adm_filter_status)
            q_hint = f" · Suche: „{self._adm_search_query}“" if self._adm_search_query else ""
            no_match_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine passenden Nutzer oder Geräte gefunden"),
                subtitle=GLib.markup_escape_text(f"Aktiver Filter: {cur_f}{q_hint}"),
            )
            no_match_row.add_prefix(Gtk.Image.new_from_icon_name("edit-find-symbolic"))
            b_reset = Gtk.Button(label="Filter zurücksetzen", valign=Gtk.Align.CENTER)
            b_reset.add_css_class("suggested-action")
            b_reset.connect("clicked", lambda _b: self._reset_cockpit_filters())
            no_match_row.add_suffix(b_reset)
            no_match_grp.add(no_match_row)
            self.adm_cockpit_box.append(no_match_grp)
            self._adm_cockpit_groups.append(no_match_grp)
            return False

        for u, visible_devs in filtered_entries:
            uh = str(u.get("user_hash") or "")
            u_role = str(u.get("role") or "member")
            u_status = str(u.get("status") or "active")
            role_lbl = role_badge.get(u_role, u_role)
            st_lbl = status_badge.get(u_status, u_status)
            contact = contacts.get(uh) or {}
            local_lbl = str(contact.get("label") or u.get("local_label") or "").strip()
            tg_id_str = str(contact.get("tg_id") or "").strip()
            if local_lbl and tg_id_str:
                who_txt = f"{local_lbl} (TG-ID: {tg_id_str})"
            elif local_lbl:
                who_txt = f"{local_lbl} ({uh[:10]}…)"
            elif tg_id_str:
                who_txt = f"TG-ID: {tg_id_str}"
            else:
                who_txt = f"Hash: {uh[:14]}…"

            used_30d, max_30d = count_user_revocations_30d(u)
            all_u_devs = [d for d in (u.get("devices") or []) if isinstance(d, dict)]
            active_u_devs = [
                d for d in all_u_devs if not bool(d.get("is_revoked")) and not bool(d.get("is_banned_globally"))
            ]
            max_seen_ms = max((int(d.get("last_seen_at") or 0) for d in all_u_devs), default=0)
            u_last_seen_str = format_relative_last_seen(max_seen_ms)
            is_browser_acct = uh.lower().startswith("br_")
            has_br_pw = bool(u.get("has_br_password"))
            has_vault = bool(u.get("has_recovery_vault"))

            slot_txt = f"{len(active_u_devs)}/4 aktive Geräte (voll)" if len(active_u_devs) >= 4 else f"{len(active_u_devs)}/4 aktive Geräte"
            invited_by = str(u.get("invited_by_user_hash") or "").strip()
            vouch_quota = int(u.get("vouch_quota") if u.get("vouch_quota") is not None else 2)
            vouch_frozen = bool(u.get("vouch_frozen"))
            vouched_count = int(u.get("vouched_count") or 0)
            pending_ref_count = int(u.get("pending_referrals_count") or 0)
            ref_parts: list[str] = []
            if invited_by:
                sp_contact = contacts.get(invited_by) or {}
                sp_lbl = str(sp_contact.get("label") or "").strip() or f"{invited_by[:10]}…"
                ref_parts.append(f"Eingeladen von: {sp_lbl}")
            if vouched_count > 0 or pending_ref_count > 0:
                p_hint = f" ({pending_ref_count} offen)" if pending_ref_count > 0 else ""
                ref_parts.append(f"Gebürgt für: {vouched_count}{p_hint}")
            if u_role != "admin" and u_status == "active":
                ref_parts.append(f"Einlade-Kontingent: {vouch_quota}")
            ref_suffix = (" · " + " · ".join(ref_parts)) if ref_parts else ""
            u_desc = f"{role_lbl} · {st_lbl} · {slot_txt} · Zuletzt aktiv: {u_last_seen_str}{ref_suffix}"

            u_grp = Adw.PreferencesGroup(
                title=GLib.markup_escape_text(who_txt),
                description=GLib.markup_escape_text(u_desc),
            )

            u_hdr_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)

            acct_pill = self._make_status_pill(
                "Browser-Konto" if is_browser_acct else "Telegram",
                "tp-pill-neutral" if is_browser_acct else "tp-pill-accent",
            )
            acct_pill.set_tooltip_text(
                "Browser-Konto ohne verknüpfte Telegram-ID (br_…)"
                if is_browser_acct
                else "Mit Telegram-Konto verknüpft"
            )
            u_hdr_box.append(acct_pill)

            if has_br_pw:
                pw_pill = self._make_status_pill("Passwort-Login", "tp-pill-active")
                pw_pill.set_tooltip_text("Browser-Passwort-Login ist für dieses Konto aktiv")
                u_hdr_box.append(pw_pill)

            if has_vault:
                vault_pill = self._make_status_pill("Tresor-Backup", "tp-pill-active")
                vault_pill.set_tooltip_text("Verschlüsseltes Tresor-Backup auf dem Server gespeichert")
                u_hdr_box.append(vault_pill)

            is_vip_user = (u_role != "admin") and bool(u.get("is_vip"))
            if is_vip_user and u_status == "active":
                vip_pill = Gtk.Label(label="VIP", valign=Gtk.Align.CENTER)
                vip_pill.add_css_class("tp-pill")
                vip_pill.add_css_class("tp-pill-vip")
                u_hdr_box.append(vip_pill)

            if vouch_frozen:
                vf_pill = self._make_status_pill("Einladen gesperrt", "tp-pill-revoked")
                vf_pill.set_tooltip_text(
                    "Einladerecht pausiert (Schutz-Stopp nach Sperre eines eingeladenen Gastes). Eigene Wiedergabe läuft weiter."
                )
                u_hdr_box.append(vf_pill)

            if u_status == "active":
                b_qr_u = Gtk.Button(label="Gerät einladen")
                b_qr_u.add_css_class("flat")
                b_qr_u.set_tooltip_text("1-Klick-Einladung (QR & Link) für ein neues Gerät dieses Kontos ausstellen")
                b_qr_u.connect(
                    "clicked",
                    lambda _b, h=uh, lb=local_lbl or who_txt: self._on_open_create_vip_invite_dialog(
                        None, prefill_name=lb, preselect_uh=h
                    ),
                )
                u_hdr_box.append(b_qr_u)

            if u_status != "active":
                b_unban = Gtk.Button(label="Entsperren")
                b_unban.add_css_class("suggested-action")
                b_unban.set_tooltip_text("Zugang wieder aktivieren")
                b_unban.connect(
                    "clicked",
                    lambda _b, h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                        h, r, "active", w, u30, m30
                    ),
                )
                u_hdr_box.append(b_unban)

            u_menu_btn = Gtk.MenuButton()
            u_menu_btn.set_icon_name("view-more-symbolic")
            u_menu_btn.add_css_class("flat")
            u_menu_btn.set_tooltip_text("Weitere Nutzer-Aktionen (Spitzname, Hash, Ausloggen, Quarantäne, Bannen)")
            u_pop = Gtk.Popover()
            u_pop_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
            u_pop_box.add_css_class("tp-popover-menu")

            def _make_menu_item(icon_name: str, text: str, cb: Callable[[], None], danger: bool = False) -> Gtk.Button:
                btn_m = Gtk.Button()
                btn_m.add_css_class("flat")
                row_m = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
                ic_m = Gtk.Image.new_from_icon_name(icon_name)
                lb_m = Gtk.Label(xalign=0.0)
                lb_m.set_markup(GLib.markup_escape_text(text))
                if danger:
                    ic_m.add_css_class("tp-danger-text")
                    lb_m.add_css_class("tp-danger-text")
                row_m.append(ic_m)
                row_m.append(lb_m)
                btn_m.set_child(row_m)

                def _on_click(_b: Gtk.Button) -> None:
                    u_pop.popdown()
                    cb()

                btn_m.connect("clicked", _on_click)
                return btn_m

            u_pop_box.append(
                _make_menu_item(
                    "document-edit-symbolic",
                    "Spitzname bearbeiten…",
                    lambda h=uh, lbl=local_lbl, tid=tg_id_str: self._on_admin_edit_nickname(h, lbl, tid),
                )
            )
            u_pop_box.append(
                _make_menu_item(
                    "edit-copy-symbolic",
                    "Konto-Kennung kopieren",
                    lambda h=uh: self._copy_text_to_clipboard(h, "Konto-Kennung kopiert."),
                )
            )
            if u_role != "admin":
                u_pop_box.append(
                    _make_menu_item(
                        "system-users-symbolic",
                        f"Einlade-Kontingent anpassen ({vouch_quota})…",
                        lambda h=uh, w=who_txt, q=vouch_quota: self._on_admin_edit_vouch_quota_dialog(h, w, q),
                    )
                )
            if vouch_frozen:
                u_pop_box.append(
                    _make_menu_item(
                        "security-high-symbolic",
                        "Einladerecht wieder freigeben",
                        lambda h=uh, w=who_txt: self._on_admin_update_referral_policy(h, w, vouch_frozen=False),
                    )
                )
            elif u_role != "admin" and u_status == "active":
                u_pop_box.append(
                    _make_menu_item(
                        "changes-prevent-symbolic",
                        "Einladerecht pausieren",
                        lambda h=uh, w=who_txt: self._on_admin_update_referral_policy(h, w, vouch_frozen=True),
                    )
                )
            if len(active_u_devs) > 0:
                u_pop_box.append(Gtk.Separator(orientation=Gtk.Orientation.HORIZONTAL))
                u_pop_box.append(
                    _make_menu_item(
                        "system-log-out-symbolic",
                        f"Alle Geräte ausloggen ({len(active_u_devs)})…",
                        lambda h=uh, w=who_txt, ac=len(active_u_devs): self._on_admin_logout_all_devices(h, w, ac),
                    )
                )
            elif u_status == "active":
                u_pop_box.append(Gtk.Separator(orientation=Gtk.Orientation.HORIZONTAL))
            if u_status == "active":
                u_pop_box.append(
                    _make_menu_item(
                        "security-medium-symbolic",
                        "Schatten-Quarantäne…",
                        lambda h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                            h, r, "shadow_quarantine", w, u30, m30
                        ),
                    )
                )
                u_pop_box.append(
                    _make_menu_item(
                        "action-unavailable-symbolic",
                        "Nur diesen Nutzer sperren…",
                        lambda h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                            h, r, "revoked", w, u30, m30
                        ),
                        danger=True,
                    )
                )
                if invited_by:
                    u_pop_box.append(
                        _make_menu_item(
                            "dialog-error-symbolic",
                            "Bürge + Kette mit sperren…",
                            lambda h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                                h, r, "revoked", w, u30, m30, cascade_sponsor=True
                            ),
                            danger=True,
                        )
                    )
            u_pop.set_child(u_pop_box)
            u_menu_btn.set_popover(u_pop)
            u_hdr_box.append(u_menu_btn)

            u_grp.set_header_suffix(u_hdr_box)

            def _build_device_card_row(dev: dict) -> Adw.ActionRow:
                did = str(dev.get("device_id") or "")
                plat_icon, plat_lbl = platform_icon_and_label(str(dev.get("platform") or ""))
                d_name = str(dev.get("device_name") or did or "Unbenanntes Gerät")
                is_rev = bool(dev.get("is_revoked"))
                is_banned = bool(dev.get("is_banned_globally"))
                is_inactive = is_rev or is_banned
                seen_str = format_relative_last_seen(int(dev.get("last_seen_at") or 0))
                created_ms = int(dev.get("created_at") or 0)
                created_str = format_relative_last_seen(created_ms) if created_ms > 0 else "unbekannt"
                dev_kv = int(dev.get("max_envelope_key_version") or (kv if dev.get("has_current_key_envelope") else 0))
                key_lbl = f"Schlüssel v{dev_kv}" if dev_kv > 0 else f"Schlüssel v0 (erwartet v{kv})"
                pill_txt, pill_cls = device_status_pill_info(dev)
                dev_bucket = device_status_bucket(dev)

                tier_raw = str(dev.get("device_tier") or "leaf").strip().lower()
                is_trusted_tier = tier_raw == "trusted"
                tier_lbl = "Hauptgerät" if is_trusted_tier else "Abspielgerät"
                tier_cls = "tp-pill-accent" if is_trusted_tier else "tp-pill-neutral"

                if is_banned:
                    rev_str = format_relative_last_seen(int(dev.get("revoked_at") or 0))
                    sub_txt = f"Zuletzt aktiv: {seen_str} · Seit: {created_str} · Dauerhaft gebannt ({rev_str})"
                elif is_rev:
                    rev_str = format_relative_last_seen(int(dev.get("revoked_at") or 0))
                    sub_txt = f"Zuletzt aktiv: {seen_str} · Seit: {created_str} · Ausgeloggt ({rev_str})"
                else:
                    issue = str(dev.get("verification_issue") or "")
                    issue_note = ""
                    if issue == "MISSING_USER_PSK":
                        issue_note = " · Zugang fehlt (Code/QR)"
                    elif issue == "REG_MAC_MISMATCH":
                        issue_note = " · Zugang ungültig (neu koppeln)"
                    elif issue == "INVALID_TP_ENC_BIND_SIG":
                        issue_note = " · Ungültige Gerätesignatur"
                    elif issue:
                        issue_note = f" · {issue}"
                    sub_txt = f"Zuletzt aktiv: {seen_str} · Seit: {created_str} · {key_lbl}{issue_note}"

                d_row = Adw.ActionRow(
                    title=GLib.markup_escape_text(d_name),
                    subtitle=GLib.markup_escape_text(sub_txt),
                )
                p_img = Gtk.Image.new_from_icon_name(plat_icon)
                p_img.set_tooltip_text(f"{plat_lbl} · Geräte-ID: {did}" if did else plat_lbl)
                d_row.add_prefix(p_img)

                suffix_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                tier_pill = self._make_status_pill(tier_lbl, tier_cls)
                tier_pill.set_tooltip_text(
                    "Hauptgerät (trusted) — besitzt eigenen Konto-Schlüssel"
                    if is_trusted_tier
                    else "Abspielgerät (leaf) — isolierter Wiedergabe-Modus"
                )
                suffix_box.append(tier_pill)
                suffix_box.append(self._make_status_pill(pill_txt, pill_cls))

                if not is_inactive:
                    # „Schlüssel senden“ nur bei unversorgten Geräten als Hauptaktion anzeigen
                    if u_status == "active" and dev_bucket == "waiting":
                        b_send_key = Gtk.Button(label="Schlüssel senden")
                        if bool(dev.get("ready_for_key_grant")):
                            b_send_key.add_css_class("suggested-action")
                        else:
                            b_send_key.add_css_class("flat")
                        b_send_key.set_tooltip_text(
                            f"Film-Schlüssel (v{kv}) mit 1 Klick gezielt an „{d_name}“ senden"
                        )
                        b_send_key.connect(
                            "clicked",
                            lambda _b, h=uh, dev_id=did, dn=d_name, w=who_txt: self._on_admin_grant_device(
                                h, dev_id, dn, w
                            ),
                        )
                        suffix_box.append(b_send_key)

                    b_logout_dev = Gtk.Button(label="Ausloggen")
                    b_logout_dev.add_css_class("flat")
                    b_logout_dev.set_tooltip_text(
                        "Sitzung sofort abmelden — Slot wird frei, Gerät kann später neu gekoppelt werden (kein Ban)"
                    )
                    b_logout_dev.connect(
                        "clicked",
                        lambda _b, h=uh, dev_id=did, dn=d_name, w=who_txt: self._on_admin_remove_single_device(
                            h, dev_id, dn, w
                        ),
                    )
                    suffix_box.append(b_logout_dev)

                    b_ban_dev = Gtk.Button(label="Bannen")
                    b_ban_dev.add_css_class("flat")
                    b_ban_dev.add_css_class("tp-danger-text")
                    b_ban_dev.set_tooltip_text(
                        "Gerät dauerhaft in device_revocations sperren — erneute Kopplung dieser ID wird blockiert"
                    )
                    b_ban_dev.connect(
                        "clicked",
                        lambda _b, h=uh, dev_id=did, dn=d_name, u30=used_30d, m30=max_30d, w=who_txt: self._on_admin_revoke_single_device(
                            h, dev_id, dn, u30, m30, w
                        ),
                    )
                    suffix_box.append(b_ban_dev)

                d_row.add_suffix(suffix_box)
                return d_row

            if not visible_devs:
                no_dev_row = Adw.ActionRow(
                    title=GLib.markup_escape_text("Noch keine Geräte gekoppelt"),
                    subtitle=GLib.markup_escape_text(
                        "Am einfachsten oben eine Einladung senden oder am PC/Handy/TV einen 6-Ziffern-Code erzeugen und oben freigeben."
                    ),
                )
                no_dev_row.add_prefix(Gtk.Image.new_from_icon_name("dialog-information-symbolic"))
                u_grp.add(no_dev_row)
            else:
                active_visible = [
                    d for d in visible_devs if not bool(d.get("is_revoked")) and not bool(d.get("is_banned_globally"))
                ]
                revoked_visible = [
                    d for d in visible_devs if bool(d.get("is_revoked")) or bool(d.get("is_banned_globally"))
                ]
                for d in active_visible:
                    u_grp.add(_build_device_card_row(d))

                if revoked_visible:
                    collapse_revoked = (
                        not self._adm_search_query
                        and (
                            self._adm_filter_status == "all"
                            or (self._adm_filter_status in ("has_password", "quarantine") and bool(active_visible))
                        )
                    )
                    if collapse_revoked:
                        rev_title = (
                            "1 ausgeloggtes / gebanntes Gerät"
                            if len(revoked_visible) == 1
                            else f"{len(revoked_visible)} ausgeloggte / gebannte Geräte"
                        )
                        rev_exp = Adw.ExpanderRow(
                            title=GLib.markup_escape_text(rev_title),
                            subtitle=GLib.markup_escape_text("Aufklappen, um ältere ausgeloggte oder gebannte Sitzungen anzuzeigen"),
                        )
                        rev_exp.add_prefix(Gtk.Image.new_from_icon_name("action-unavailable-symbolic"))
                        rev_exp.set_expanded(False)
                        for rd in revoked_visible:
                            rev_exp.add_row(_build_device_card_row(rd))
                        u_grp.add(rev_exp)
                    else:
                        for rd in revoked_visible:
                            u_grp.add(_build_device_card_row(rd))

            self.adm_cockpit_box.append(u_grp)
            self._adm_cockpit_groups.append(u_grp)

        return False
