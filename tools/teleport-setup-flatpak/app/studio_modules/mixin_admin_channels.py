"""TelePort Setup Studio — AdminChannelsMixin: Storage channel list renderer, catalog multi-select scan, add/toggle/delete & live log capture."""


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




class AdminChannelsMixin:
    def _render_loaded_channels_ui(self, rows: List[dict], expand: bool = True) -> bool:
        if hasattr(self, "_adm_exp_loaded"):
            self._adm_exp_loaded["channels"] = True
        for old in self._adm_channel_rows:
            self.adm_channels_list_exp.remove(old)
        self._adm_channel_rows.clear()

        role_lbl_map = {"storage": "Film-Speicher", "airlock": "Freundes-Eingang", "admin": "Admin-Protokoll"}
        self.adm_channels_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(rows)} Kanal/Kanäle in der Cloud-Datenbank gespeichert")
        )
        if not rows:
            empty_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Noch keine Kanäle eingetragen"),
                subtitle=GLib.markup_escape_text("Trage oben eine Kanal-ID (-100…) ein und klicke auf „Kanal speichern“."),
            )
            self.adm_channels_list_exp.add_row(empty_row)
            self._adm_channel_rows.append(empty_row)
        else:
            for item in rows:
                cid = str(item.get("channel_id") or "")
                role = str(item.get("role") or "storage")
                zone = str(item.get("zone") or "eu-central")
                active = int(item.get("is_active") or 0) == 1
                health = str(item.get("health_status") or "healthy")
                fails = int(item.get("fail_count") or 0)
                pill_txt, pill_cls = channel_status_pill_info(item)
                h_txt = "Gesund" if health == "healthy" else health
                if fails > 0:
                    h_txt += f" · Fehler: {fails}"
                cached_map = getattr(self, "_last_channel_scan_details", None) or {}
                d_info = cached_map.get(cid)
                sub_parts = [f"{h_txt} · Zone: {zone}"]
                if isinstance(d_info, dict):
                    mv = int(d_info.get("movies") or 0)
                    tv = int(d_info.get("tv") or 0)
                    bsz = int(d_info.get("bytes") or 0)
                    if mv or tv or bsz:
                        mv_s = f"{mv:,}".replace(",", ".")
                        tv_s = f"{tv:,}".replace(",", ".")
                        sub_parts.append(f"{mv_s} Filme · {tv_s} Serien · {format_catalog_bytes_human(bsz)}")

                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"{role_lbl_map.get(role, role)} · {cid}"),
                    subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
                )
                act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                act_box.append(self._make_status_pill(pill_txt, pill_cls))
                btn_tog = Gtk.Button(label="Pausieren" if active else "Aktivieren")
                btn_tog.add_css_class("flat")
                btn_tog.connect("clicked", lambda _b, ch=cid, nxt=(0 if active else 1): self._on_admin_toggle_channel(ch, nxt))
                btn_del = Gtk.Button(icon_name="user-trash-symbolic")
                btn_del.add_css_class("flat")
                btn_del.set_tooltip_text(f"Kanal {cid} aus der Datenbank entfernen")
                btn_del.connect("clicked", lambda _b, ch=cid: self._on_admin_delete_channel(ch))
                act_box.append(btn_tog)
                act_box.append(btn_del)
                row.add_suffix(act_box)
                self.adm_channels_list_exp.add_row(row)
                self._adm_channel_rows.append(row)

        if expand:
            self.adm_channels_list_exp.set_expanded(True)
        ch_total = len(rows)
        ch_active = sum(1 for item in rows if int(item.get("is_active") or 0) == 1)
        if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
            self._last_d1_stats["ch_total"] = ch_total
            self._last_d1_stats["ch_active"] = ch_active
        else:
            self._last_d1_stats = {
                "status": "ok",
                "catalog_loaded": False,
                "bots_loaded": False,
                "rev": 0,
                "kv": 1,
                "catalog_cnt": 0,
                "sources_cnt": 0,
                "users_cnt": 0,
                "devices_cnt": 0,
                "env_cnt": 0,
                "ch_total": ch_total,
                "ch_active": ch_active,
                "bots_total": 0,
                "bots_active": 0,
                "bots_flood": 0,
                "size_bytes": 0,
            }
        self._refresh_start_live_ampel()
        return False

    def _format_channel_detail_summary(self, d: Dict[str, object]) -> str:
        """Builds a single concise German summary line for one scanned Telegram channel."""
        mv = f"{int(d.get('movies') or 0):,}".replace(",", ".")
        tv = f"{int(d.get('tv') or 0):,}".replace(",", ".")
        cnt = f"{int(d.get('count') or 0):,}".replace(",", ".")
        parts = [f"{mv} Filme", f"{tv} Serien", f"{cnt} Treffer"]
        bsz = int(d.get("bytes") or 0)
        if bsz > 0:
            parts.append(format_catalog_bytes_human(bsz))
        lo = d.get("min_msg")
        hi = d.get("max_msg")
        if isinstance(lo, int) and isinstance(hi, int):
            lo_s = f"{lo:,}".replace(",", ".")
            hi_s = f"{hi:,}".replace(",", ".")
            parts.append(f"Msg {lo_s}–{hi_s}")
        return " · ".join(parts)

    def _copy_channel_sample_url(self, url: str) -> None:
        disp = Gdk.Display.get_default()
        if disp is not None:
            disp.get_clipboard().set(url)
            self.show_toast("Beispiel-Link in die Zwischenablage kopiert.")

    def _present_channel_scan_multiselect_dialog(
        self,
        found: List[Tuple[str, int]],
        file_name: str,
        details_by_id: Optional[Dict[str, Dict[str, object]]] = None,
    ) -> bool:
        """Multi-select dialog when catalog scan discovers multiple -100… channel IDs, incl. content stats & sample links."""
        candidates = found[:MAX_AUTO_DETECTED_CHANNELS]
        details_map = details_by_id if isinstance(details_by_id, dict) else {}
        zone = self._get_configured_channel_zone()
        dlg = Adw.Dialog(
            title=f"{len(candidates)} Kanäle in {file_name} erkannt",
            content_width=640,
            content_height=580,
        )
        tv = Adw.ToolbarView()
        tv.add_top_bar(Adw.HeaderBar())
        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        contiguous = detect_contiguous_channel_msg_ranges(list(details_map.values())) if details_map else []
        if contiguous:
            c1, hi1, c2, lo2 = contiguous[0]
            hi1_s = f"{hi1:,}".replace(",", ".")
            lo2_s = f"{lo2:,}".replace(",", ".")
            grp_warn = Adw.PreferencesGroup()
            warn_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Auffällige Nachrichten-ID-Folge erkannt"),
                subtitle=GLib.markup_escape_text(
                    f"{c1} endet bei Msg {hi1_s}, {c2} startet direkt bei Msg {lo2_s}. "
                    "Bitte einen Beispiel-Link in Telegram prüfen (echter 2. Kanal oder geänderte Kanal-ID?)."
                ),
            )
            warn_row.add_prefix(self._make_status_pill("Prüfen", "tp-pill-waiting"))
            grp_warn.add(warn_row)
            box.append(grp_warn)

        grp_sel = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Erkannte Telegram-Kanäle auswählen"),
            description=GLib.markup_escape_text(
                f"Übersicht pro Kanal aus {file_name}. Wähle die Kanäle für die Übernahme oder D1 (Zone: {zone})."
            ),
        )
        chk_items: List[Tuple[str, Gtk.CheckButton]] = []
        for idx, (cid, cnt) in enumerate(candidates):
            d_info = details_map.get(cid)
            samples = d_info.get("samples") if isinstance(d_info, dict) and isinstance(d_info.get("samples"), list) else []
            subtitle_txt = (
                self._format_channel_detail_summary(d_info)
                if isinstance(d_info, dict)
                else f"{cnt:,} Treffer in {file_name}".replace(",", ".")
            )
            cb = Gtk.CheckButton()
            cb.set_active(True)
            cb.set_valign(Gtk.Align.CENTER)
            if samples:
                exp = Adw.ExpanderRow(
                    title=GLib.markup_escape_text(cid),
                    subtitle=GLib.markup_escape_text(subtitle_txt),
                )
                exp.add_prefix(cb)
                exp.add_suffix(self._make_status_pill("Hauptkanal" if idx == 0 else f"Kanal {idx + 1}", "tp-pill-active" if idx == 0 else "tp-pill-neutral"))
                for s_item in samples[:3]:
                    if not isinstance(s_item, dict):
                        continue
                    s_title = str(s_item.get("title") or s_item.get("media_id") or "")
                    s_url = str(s_item.get("url") or "")
                    s_row = Adw.ActionRow(
                        title=GLib.markup_escape_text(s_title),
                        subtitle=GLib.markup_escape_text(s_url),
                    )
                    if s_url:
                        btn_cp = Gtk.Button(label="Link kopieren")
                        btn_cp.add_css_class("flat")
                        btn_cp.set_valign(Gtk.Align.CENTER)
                        btn_cp.set_tooltip_text(f"Telegram-Link kopieren: {s_url}")
                        btn_cp.connect("clicked", lambda _b, u=s_url: self._copy_channel_sample_url(u))
                        s_row.add_suffix(btn_cp)
                    exp.add_row(s_row)
                grp_sel.add(exp)
            else:
                r = Adw.ActionRow(
                    title=GLib.markup_escape_text(cid),
                    subtitle=GLib.markup_escape_text(subtitle_txt),
                )
                r.add_prefix(cb)
                grp_sel.add(r)
            chk_items.append((cid, cb))
        box.append(grp_sel)

        grp_role = Adw.PreferencesGroup()
        role_combo = Adw.ComboRow(title="Aufgabe beim direkten Speichern")
        role_codes = ["storage", "airlock", "admin"]
        role_combo.set_model(Gtk.StringList.new([
            "Film-Speicher (speichert Filme)",
            "Freundes-Eingang",
            "Admin-Protokoll",
        ]))
        cur_r_idx = int(self.adm_channel_role_row.get_selected()) if hasattr(self, "adm_channel_role_row") else 0
        role_combo.set_selected(cur_r_idx if 0 <= cur_r_idx < len(role_codes) else 0)
        grp_role.add(role_combo)
        box.append(grp_role)

        btn_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        b_cancel = Gtk.Button(label="Abbrechen")
        b_cancel.connect("clicked", lambda _b: dlg.close())
        b_fill = Gtk.Button(label="In Felder übernehmen")
        b_save_d1 = Gtk.Button(label="Direkt in D1 speichern")
        b_save_d1.add_css_class("suggested-action")

        def _get_selected_ids() -> List[str]:
            return [cid for cid, cb in chk_items if cb.get_active()]

        def _on_fill(_b: Gtk.Button) -> None:
            sel = _get_selected_ids()
            if not sel:
                self.show_toast("Bitte mindestens einen Kanal auswählen.")
                return
            self.adm_channel_id_row.set_text(sel[0])
            self.storage_channels_row.set_text(",".join(sel))
            if not self.harvest_cache_row.get_text().strip():
                self.harvest_cache_row.set_text(sel[0])
            self._save_step2_fields_to_vault()
            dlg.close()
            self.show_toast(f"{len(sel)} Kanal/Kanäle übernommen — jetzt bei Bedarf speichern.")

        def _on_save_d1(_b: Gtk.Button) -> None:
            sel = _get_selected_ids()
            if not sel:
                self.show_toast("Bitte mindestens einen Kanal auswählen.")
                return
            r_i = int(role_combo.get_selected())
            role = role_codes[r_i] if 0 <= r_i < len(role_codes) else "storage"
            self.adm_channel_id_row.set_text(sel[0])
            if not self.storage_channels_row.get_text().strip():
                self.storage_channels_row.set_text(",".join(sel))
            if not self.harvest_cache_row.get_text().strip():
                self.harvest_cache_row.set_text(sel[0])
            self._save_step2_fields_to_vault()
            dlg.close()

            repo_dir = self.repo_dir_row.get_text().strip()
            db_name = self.db_name_row.get_text().strip()
            sql, valid_ids = build_storage_channels_upsert_sql(sel, role=role, zone=zone)
            count_valid = len(valid_ids)
            if not sql or count_valid == 0:
                self.show_toast("Keine gültigen Kanal-IDs zum Speichern.")
                return

            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Kanäle konnten nicht in D1 gespeichert werden.")
                rc2, rows2, _ = self._query_storage_channels_sync(repo_dir, db_name, quiet=True, timeout=20)
                if rc2 == 0 and rows2 is not None:
                    GLib.idle_add(self._render_loaded_channels_ui, rows2, True)
                role_de = {"storage": "Film-Speicher", "airlock": "Freundes-Eingang", "admin": "Admin-Protokoll"}.get(role, role)
                return True, f"{count_valid} Kanal/Kanäle als „{role_de}“ (Zone {zone}) gespeichert!"

            self._run_background(f"{count_valid} Kanäle speichern", task)

        b_fill.connect("clicked", _on_fill)
        b_save_d1.connect("clicked", _on_save_d1)
        btn_bar.append(b_cancel)
        btn_bar.append(b_fill)
        btn_bar.append(b_save_d1)
        box.append(btn_bar)

        sc.set_child(box)
        tv.set_content(sc)
        dlg.set_child(tv)
        dlg.present(self)
        return False

    def _on_admin_scan_channels_from_file(self, _btn: Gtk.Button) -> None:
        cat_file = self.import_input_row.get_text().strip()
        if not cat_file or not os.path.isfile(cat_file):
            self.show_toast("Bitte zuerst unter „Filme & Serien“ deine Katalog-Datei auswählen.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status("Durchsuche lokale Katalog-Datei nach Telegram-Kanälen…", 0.4)
            detailed = scan_channel_details_from_catalog(cat_file, max_samples=3)
            if not detailed:
                return False, "Keine Telegram-Kanal-IDs (-100…) in der Datei gefunden."
            found = [(str(d["channel_id"]), int(d["count"])) for d in detailed]
            details_by_id = {str(d["channel_id"]): d for d in detailed}
            self._last_channel_scan_details = details_by_id
            top_cid, top_cnt = found[0]
            file_name = Path(cat_file).name
            details_log = " | ".join(
                f"{str(d['channel_id'])} ({self._format_channel_detail_summary(d)})"
                for d in detailed[:MAX_AUTO_DETECTED_CHANNELS]
            )
            self.append_log(f"Erkannte Kanäle in {file_name}: {details_log}")
            contiguous = detect_contiguous_channel_msg_ranges(detailed)
            if contiguous:
                c1, hi1, c2, lo2 = contiguous[0]
                self.append_log(
                    f"Hinweis Msg-ID-Folge: {c1} endet bei {hi1}, {c2} startet direkt bei {lo2} — bitte Beispiel-Links prüfen!"
                )

            if len(found) > 1:
                GLib.idle_add(self._present_channel_scan_multiselect_dialog, found, file_name, details_by_id)
                return True, f"{min(len(found), MAX_AUTO_DETECTED_CHANNELS)} Kanäle erkannt — Übersichtsdialog geöffnet."

            def _apply_single() -> bool:
                self.adm_channel_id_row.set_text(top_cid)
                if not self.storage_channels_row.get_text().strip():
                    self.storage_channels_row.set_text(top_cid)
                if not self.harvest_cache_row.get_text().strip():
                    self.harvest_cache_row.set_text(top_cid)
                self._save_step2_fields_to_vault()
                return False

            GLib.idle_add(_apply_single)
            return True, f"Gefunden: {top_cid} ({self._format_channel_detail_summary(detailed[0])}) — oben eingetragen!"

        self._run_background("Kanäle aus Katalog-Datei erkennen", task)

    def _on_admin_list_storage_channels(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, rows, out = self._query_storage_channels_sync(repo_dir, db_name, quiet=False)
            if rc != 0 or rows is None:
                return False, translate_teleport_cli_error(out, "Kanäle konnten nicht geladen werden.")
            GLib.idle_add(self._render_loaded_channels_ui, rows, True)
            return True, f"{len(rows)} gespeicherte Kanäle geladen!"

        self._run_background("Speicher-Kanäle laden", task)

    def _on_admin_toggle_channel(self, ch_id: str, new_active: int) -> None:
        if not re.match(r"^-100\d{5,20}$", ch_id):
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql = f"UPDATE storage_channels SET is_active = {1 if new_active else 0} WHERE channel_id = '{ch_id}';"

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Kanal-Status konnte nicht geändert werden.")
            rc2, rows2, _ = self._query_storage_channels_sync(repo_dir, db_name, quiet=False)
            if rc2 == 0 and rows2 is not None:
                GLib.idle_add(self._render_loaded_channels_ui, rows2, True)
            return True, f"Kanal {ch_id} {'aktiviert' if new_active else 'pausiert'}!"

        self._run_background(f"Kanal {ch_id} umschalten", task)

    def _on_admin_delete_channel(self, ch_id: str) -> None:
        if not re.match(r"^-100\d{5,20}$", ch_id):
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def _do_del() -> None:
            sql = f"DELETE FROM storage_channels WHERE channel_id = '{ch_id}';"

            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Kanal konnte nicht gelöscht werden.")
                rc2, rows2, _ = self._query_storage_channels_sync(repo_dir, db_name, quiet=False)
                if rc2 == 0 and rows2 is not None:
                    GLib.idle_add(self._render_loaded_channels_ui, rows2, True)
                return True, f"Kanal {ch_id} aus der Datenbank entfernt!"

            self._run_background(f"Kanal {ch_id} entfernen", task)

        self._confirm_action(
            f"Kanal {ch_id} wirklich entfernen?",
            "Der Kanal wird nur aus der TelePort-Datenbank entfernt (dein Telegram-Kanal selbst bleibt natürlich erhalten).",
            "Ja, entfernen",
            _do_del,
        )

    def _on_admin_add_storage_channel(self, _btn: Gtk.Button) -> None:
        raw_ch_id = self.adm_channel_id_row.get_text().strip()
        ch_id = normalize_telegram_channel_id(raw_ch_id) or ""
        if not re.match(r"^-100\d{5,20}$", ch_id):
            self.show_toast("Bitte eine gültige Kanal-ID (-100…) oder einen t.me/c/…-Link eingeben.")
            return
        if ch_id != raw_ch_id:
            self.adm_channel_id_row.set_text(ch_id)
        c_idx = self.adm_channel_role_row.get_selected()
        role = self.adm_channel_role_codes[c_idx] if 0 <= c_idx < len(self.adm_channel_role_codes) else "storage"
        zone = self._get_configured_channel_zone()
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql, _ = build_storage_channels_upsert_sql([ch_id], role=role, zone=zone)

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Kanal konnte nicht gespeichert werden.")
            rc2, rows2, _ = self._query_storage_channels_sync(repo_dir, db_name, quiet=True, timeout=20)
            if rc2 == 0 and rows2 is not None:
                GLib.idle_add(self._render_loaded_channels_ui, rows2, True)
            role_de = {"storage": "Film-Speicher", "airlock": "Freundes-Eingang", "admin": "Admin-Protokoll"}.get(role, role)
            return True, f"Kanal {ch_id} als „{role_de}“ (Zone {zone}) gespeichert!"

        role_de_bg = {"storage": "Film-Speicher", "airlock": "Freundes-Eingang", "admin": "Admin-Protokoll"}.get(role, role)
        self._run_background(f"Kanal {ch_id} ({role_de_bg}) speichern", task)

    def _on_capture_live_logs(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            self.append_log("Zeichne 15 Sekunden Live-Logs vom Cloudflare-Server auf (rufe jetzt deine App/Bot auf)…")
            rc, out = self._exec_sync_host(
                ["timeout", "15", "npx", "-y", "wrangler", "tail", "--format=pretty"],
                repo_dir,
            )
            # timeout exits with 124 after 15 seconds — that is expected success!
            if rc in (0, 124):
                return True, "15 Sekunden Live-Logs aufgezeichnet (siehe Details unten)."
            return False, translate_teleport_cli_error(
                out, "Live-Log-Aufzeichnung fehlgeschlagen (Cloudflare-Login prüfen)."
            )

        self._run_background("Live-Server-Log (15s) aufzeichnen", task)
