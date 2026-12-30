"""TelePort Setup Studio — AdminCockpitMixin: DB stats, quiet host runner, shared QR & VIP dialog helpers, auto-load, cockpit search/filter/render, user/device/channel actions, live logs."""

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


class AdminCockpitMixin:
    def _build_qr_widget(self, payload: str, size_px: int = 200) -> Optional[Gtk.Box]:
        """Builds a crisp Cairo vector QR widget wrapped in a styled tp-qr-frame box."""
        if not payload:
            return None
        try:
            qr_mat = encode_qr_matrix(payload)
            qr_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0, halign=Gtk.Align.CENTER)
            qr_frame.add_css_class("tp-qr-frame")
            qr_area = Gtk.DrawingArea()
            qr_area.set_content_width(size_px)
            qr_area.set_content_height(size_px)
            qr_area.set_halign(Gtk.Align.CENTER)

            def _draw_qr(_area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
                n = len(qr_mat)
                quiet = 4
                side = min(width, height)
                mod = side / float(n + quiet * 2)
                ox = (width - side) / 2.0
                oy = (height - side) / 2.0
                cr.set_source_rgb(1.0, 1.0, 1.0)
                cr.rectangle(ox, oy, side, side)
                cr.fill()
                cr.set_source_rgb(0.05, 0.05, 0.08)
                for ri, rbits in enumerate(qr_mat):
                    for ci, dark in enumerate(rbits):
                        if dark:
                            cr.rectangle(
                                ox + (ci + quiet) * mod,
                                oy + (ri + quiet) * mod,
                                mod + 0.35,
                                mod + 0.35,
                            )
                cr.fill()

            qr_area.set_draw_func(_draw_qr)
            qr_frame.append(qr_area)
            return qr_frame
        except Exception:
            return None

    def _bind_expander_autoload(
        self,
        exp: Adw.ExpanderRow,
        key: str,
        loader: Callable[[], None],
        *,
        requires_d1: bool = False,
    ) -> None:
        """Automatically triggers a list loader the first time an Adw.ExpanderRow is expanded."""
        retry_state = {"attempts": 0}

        def _try_load() -> bool:
            if not exp.get_expanded() or self._adm_exp_loaded.get(key):
                return False
            if requires_d1:
                if not hasattr(self, "db_name_row") or not self.db_name_row.get_text().strip():
                    return False
            else:
                w_url = self.worker_url_row.get_text().strip().rstrip("/") if hasattr(self, "worker_url_row") else ""
                v_dir = self.vault_dir_row.get_text().strip() if hasattr(self, "vault_dir_row") else ""
                if not w_url.startswith("https://"):
                    return False
                if not (Path(v_dir) / "admin_ed25519_private.key").is_file():
                    return False
            if self.running_task:
                retry_state["attempts"] += 1
                if retry_state["attempts"] <= 5:
                    GLib.timeout_add(800, _try_load)
                return False
            self._adm_exp_loaded[key] = True
            loader()
            return False

        def _on_expanded(row: Adw.ExpanderRow, _pspec) -> None:
            if row.get_expanded() and not self._adm_exp_loaded.get(key):
                retry_state["attempts"] = 0
                _try_load()

        exp.connect("notify::expanded", _on_expanded)

    def _refresh_admin_stats_quiet_async(self) -> None:
        """Refreshes Live-Überblick (adm_stats_*) and start ampel quietly in a background thread."""
        if getattr(self, "_adm_stats_refresh_in_flight", False):
            return
        repo_dir = self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else ""
        db_name = self.db_name_row.get_text().strip() if hasattr(self, "db_name_row") else ""
        if not repo_dir or not db_name:
            return
        self._adm_stats_refresh_in_flight = True

        def _bg() -> None:
            try:
                stats = self._fetch_d1_live_overview_quiet(repo_dir, db_name)
                if stats.get("status") == "ok":
                    self._last_d1_stats = stats

                    def _apply() -> bool:
                        self._apply_d1_stats_to_admin_rows(stats)
                        self._refresh_start_live_ampel()
                        return False

                    GLib.idle_add(_apply)
            except Exception:
                pass
            finally:
                self._adm_stats_refresh_in_flight = False

        threading.Thread(target=_bg, daemon=True).start()

    def _get_configured_channel_zone(self) -> str:
        raw = self.adm_bot_zone_row.get_text().strip() if hasattr(self, "adm_bot_zone_row") else ""
        if raw and re.match(r"^[a-zA-Z0-9._-]{1,32}$", raw):
            return raw
        return "eu-central"

    def _query_storage_channels_sync(
        self,
        repo_dir: str,
        db_name: str,
        *,
        quiet: bool = False,
        timeout: int = 20,
    ) -> Tuple[int, Optional[List[dict]], str]:
        argv = [
            "npx", "-y", "wrangler", "d1", "execute", db_name,
            "--remote", "--json", "--command", _STORAGE_CHANNELS_SELECT_SQL,
        ]
        if quiet:
            rc, out = self._exec_quiet_host(argv, repo_dir, timeout=timeout)
        else:
            rc, out = self._exec_sync_host(argv, repo_dir)
        if rc != 0 or "[" not in out:
            return rc, None, out
        try:
            rows = extract_json_array_from_output(out)[0].get("results") or []
            return 0, rows, out
        except Exception as exc:
            return 1, None, str(exc)

    def _on_admin_load_db_stats(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            stats = self._fetch_d1_live_overview_quiet(repo_dir, db_name)
            if stats.get("status") != "ok":
                return False, translate_teleport_cli_error(
                    str(stats.get("error") or ""),
                    f"Datenbank-Überblick konnte nicht geladen werden ({stats.get('error') or 'unbekannt'}).",
                )
            self._last_d1_stats = stats

            def _apply_stats() -> bool:
                self._apply_d1_stats_to_admin_rows(stats)
                self._refresh_start_live_ampel()
                return False

            GLib.idle_add(_apply_stats)
            return True, "Datenbank-Überblick aktualisiert!"

        self._run_background("Datenbank-Überblick laden", task)

    def _exec_quiet_host(
        self,
        argv: List[str],
        cwd: str,
        extra_env: Optional[Dict[str, str]] = None,
        timeout: int = 25,
    ) -> Tuple[int, str]:
        """Runs a host CLI command quietly in a background thread without blocking self.running_task or spamming logs."""
        with host_command_context(argv, cwd, extra_env) as cmd:
            env = os.environ.copy()
            if not IN_FLATPAK and extra_env:
                env.update(extra_env)
            try:
                res = subprocess.run(
                    cmd,
                    cwd=None if IN_FLATPAK else cwd,
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    timeout=timeout,
                )
                return res.returncode, res.stdout or ""
            except Exception as exc:
                return 1, str(exc)

    def _on_show_last_vip_invite_qr_dialog(self, _btn: Gtk.Button) -> None:
        data = getattr(self, "_last_vip_invite", {}) or {}
        magic_link = str(data.get("magic_link") or "").strip()
        if not magic_link:
            self.show_toast("Bitte zuerst oben eine Einladung erstellen.")
            return
        self._present_vip_invite_qr_dialog(data)

    def _present_vip_invite_qr_dialog(self, data: Dict[str, str]) -> None:
        magic_link = str(data.get("magic_link") or "").strip()
        copyable_code = str(data.get("copyable_code") or "").strip()
        tma_link = str(data.get("telegram_tma_link") or "").strip()
        bot_link = str(data.get("telegram_bot_link") or "").strip()
        wa_text = str(data.get("whatsapp_share_text") or magic_link).strip()
        tg_text = str(data.get("telegram_share_text") or copyable_code or magic_link).strip()
        vip_name = str(data.get("name") or "").strip()
        inv_id = str(data.get("invite_id") or "").strip()

        dlg = Adw.Dialog(
            title=f"Einladung{f' für {vip_name}' if vip_name else ''} — QR & Kopier-Links",
            content_width=560,
            content_height=640,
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

        hdr = Gtk.Label(xalign=0.0, wrap=True)
        hdr.set_markup(
            f"<b>{GLib.markup_escape_text(f'Einladung für {vip_name}' if vip_name else 'Einladung')}</b>"
            + (f"\n<span alpha='70%'>{GLib.markup_escape_text(f'ID: {inv_id} · Nur in dieser Sitzung sichtbar')}</span>" if inv_id else "")
        )
        box.append(hdr)

        qr_widget = self._build_qr_widget(magic_link, 210)
        if qr_widget is not None:
            box.append(qr_widget)

        def _jump_step2(_b: Gtk.Button) -> None:
            dlg.close()
            self._go_to_step("cloudflare")

        grp = Adw.PreferencesGroup(title="Einzel-Links &amp; Nachrichtentexte kopieren")
        for row_title, val, toast_msg, needs_bot in (
            ("1-Klick-Zauberlink (Browser)", magic_link, "1-Klick-Zauberlink kopiert!", False),
            ("Zugangscode", copyable_code, "Zugangscode kopiert!", False),
            ("Telegram Mini-App-Link", tma_link, "Telegram Mini-App-Link kopiert!", True),
            ("Telegram Bot-Chat-Link", bot_link, "Telegram Bot-Chat-Link kopiert!", True),
            ("WhatsApp / SMS / Browser-Nachricht", wa_text, "WhatsApp-/SMS-Nachricht kopiert!", False),
            ("Telegram-Nachricht (Link + Code)", tg_text, "Telegram-Nachricht kopiert!", False),
        ):
            empty_sub = "Noch kein Telegram Bot-Name hinterlegt" if needs_bot else "Nicht verfügbar"
            preview = (f"{val[:62]}…" if len(val) > 62 else val) if val else empty_sub
            r = Adw.ActionRow(
                title=GLib.markup_escape_text(row_title),
                subtitle=GLib.markup_escape_text(preview.replace("\n", " ")),
            )
            sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)
            if needs_bot and not val:
                b_s2 = Gtk.Button(label="Server & Bot öffnen", valign=Gtk.Align.CENTER)
                b_s2.add_css_class("flat")
                b_s2.set_tooltip_text("Einrichtung: Server & Bot öffnen, um den Telegram Bot-Namen zu ergänzen")
                b_s2.connect("clicked", _jump_step2)
                sfx.append(b_s2)
            b = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b.add_css_class("flat")
            b.set_sensitive(bool(val))
            b.set_tooltip_text(f"{row_title} kopieren")
            b.connect("clicked", lambda _b, v=val, tm=toast_msg: self._copy_text_to_clipboard(v, tm))
            sfx.append(b)
            r.add_suffix(sfx)
            grp.add(r)
        box.append(grp)

        btn_close = Gtk.Button(label="Schließen", halign=Gtk.Align.END)
        btn_close.connect("clicked", lambda _b: dlg.close())
        box.append(btn_close)

        sc.set_child(box)
        tv.set_content(sc)
        dlg.set_child(tv)
        dlg.present(self)

    def _apply_last_vip_invite_to_cockpit(self, data: Dict[str, str]) -> None:
        self._last_vip_invite = dict(data)
        name = str(data.get("name") or "").strip()
        inv_id = str(data.get("invite_id") or "").strip()
        magic = str(data.get("magic_link") or "").strip()
        code = str(data.get("copyable_code") or "").strip()
        tma = str(data.get("telegram_tma_link") or "").strip()
        botl = str(data.get("telegram_bot_link") or "").strip()
        wa_txt = str(data.get("whatsapp_share_text") or "").strip()
        tg_txt = str(data.get("telegram_share_text") or "").strip()

        def _short(s: str, fallback: str) -> str:
            one_line = s.replace("\n", " ").strip()
            if not one_line:
                return fallback
            return f"{one_line[:64]}…" if len(one_line) > 64 else one_line

        if hasattr(self, "vip_last_invite_exp"):
            hdr_sub = f"Einladung für {name or 'Gast'} ({inv_id}) — nur in dieser Sitzung sichtbar"
            self.vip_last_invite_exp.set_subtitle(GLib.markup_escape_text(hdr_sub))
            self.vip_last_magic_row.set_subtitle(GLib.markup_escape_text(_short(magic, "Nicht verfügbar")))
            self.vip_last_code_row.set_subtitle(GLib.markup_escape_text(_short(code, "Nicht verfügbar")))
            self.vip_last_tma_row.set_subtitle(
                GLib.markup_escape_text(_short(tma, "Noch kein Telegram Bot-Name hinterlegt"))
            )
            self.vip_last_bot_row.set_subtitle(
                GLib.markup_escape_text(_short(botl, "Noch kein Telegram Bot-Name hinterlegt"))
            )
            if hasattr(self, "vip_last_tma_copy_btn"):
                self.vip_last_tma_copy_btn.set_sensitive(bool(tma))
            if hasattr(self, "vip_last_tma_step2_btn") and self.vip_last_tma_step2_btn is not None:
                self.vip_last_tma_step2_btn.set_visible(not bool(tma))
            if hasattr(self, "vip_last_bot_copy_btn"):
                self.vip_last_bot_copy_btn.set_sensitive(bool(botl))
            if hasattr(self, "vip_last_bot_step2_btn") and self.vip_last_bot_step2_btn is not None:
                self.vip_last_bot_step2_btn.set_visible(not bool(botl))
            self.vip_last_wa_row.set_subtitle(GLib.markup_escape_text(_short(wa_txt, "Nicht verfügbar")))
            self.vip_last_tg_row.set_subtitle(GLib.markup_escape_text(_short(tg_txt, "Nicht verfügbar")))
            self.vip_last_invite_exp.set_visible(True)
            self.vip_last_invite_exp.set_expanded(True)

    def _clear_last_vip_invite_in_cockpit(self) -> None:
        self._last_vip_invite = {
            "invite_id": "",
            "name": "",
            "magic_link": "",
            "copyable_code": "",
            "telegram_tma_link": "",
            "telegram_bot_link": "",
            "whatsapp_share_text": "",
            "telegram_share_text": "",
        }
        if hasattr(self, "vip_last_invite_exp"):
            self.vip_last_invite_exp.set_expanded(False)
            self.vip_last_invite_exp.set_visible(False)

    def _choose_admin_id_dialog(
        self,
        admin_ids: List[str],
        on_selected: Callable[[str], None],
        heading: str = "Admin-Konto auswählen",
    ) -> None:
        vault_dir = self.vault_dir_row.get_text().strip()
        contacts = load_admin_contacts_0600(vault_dir)
        dlg = Adw.Dialog(title=heading, content_width=460, content_height=340)
        tv = Adw.ToolbarView()
        tv.add_top_bar(Adw.HeaderBar())
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        grp = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Mehrere Admin Telegram-IDs konfiguriert"),
            description=GLib.markup_escape_text("Wähle das gewünschte Admin-Konto aus:"),
        )
        for aid in admin_ids:
            auh = compute_user_hash_local(vault_dir, aid) or ""
            lbl = str((contacts.get(auh) or {}).get("label") or "").strip()
            row = Adw.ActionRow(
                title=GLib.markup_escape_text(lbl or f"Admin (TG-ID {aid})"),
                subtitle=GLib.markup_escape_text(f"Telegram-ID: {aid}"),
            )
            btn = Gtk.Button(label="Auswählen", valign=Gtk.Align.CENTER)
            btn.add_css_class("suggested-action")
            btn.connect("clicked", lambda _b, x=aid: (dlg.close(), on_selected(x)))
            row.add_suffix(btn)
            grp.add(row)
        box.append(grp)

        b_cancel = Gtk.Button(label="Abbrechen", halign=Gtk.Align.END)
        b_cancel.connect("clicked", lambda _b: dlg.close())
        box.append(b_cancel)

        tv.set_content(box)
        dlg.set_child(tv)
        dlg.present(self)

    def _on_admin_invite_self_device(self, _btn: Gtk.Button) -> None:
        vault_dir = self.vault_dir_row.get_text().strip()
        raw_src = (
            self.admin_ids_row.get_text().strip()
            if hasattr(self, "admin_ids_row")
            else str(self.cfg.get("admin_ids") or "").strip()
        )
        raw_admins = [x.strip() for x in raw_src.split(",") if re.match(r"^\d{3,20}$", x.strip())]
        if not raw_admins:
            self.show_toast("Keine Admin Telegram-ID hinterlegt — öffne „Einrichtung: Server & Bot“.")
            self._go_to_step("cloudflare")
            return

        contacts = load_admin_contacts_0600(vault_dir)

        def _open_for_admin(aid: str) -> None:
            admin_uh = compute_user_hash_local(vault_dir, aid) or ""
            lbl = str((contacts.get(admin_uh) or {}).get("label") or "").strip()
            self._on_open_create_vip_invite_dialog(
                None,
                prefill_name=lbl or "Mein Admin-Gerät",
                preselect_uh=admin_uh,
                preselect_trusted=True,
            )

        if len(raw_admins) == 1:
            _open_for_admin(raw_admins[0])
            return
        self._choose_admin_id_dialog(
            raw_admins,
            _open_for_admin,
            heading="Welches Admin-Konto soll gekoppelt werden?",
        )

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

    def _copy_text_to_clipboard(self, text: str, toast_msg: str) -> None:
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(text)
            self.show_toast(toast_msg)

    def _reload_devices_sync_and_render(self, repo_dir: str, worker_url: str, vault_dir: str) -> Optional[dict]:
        rc, out = self._exec_sync_host(
            ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
            repo_dir,
        )
        if rc != 0:
            self._last_list_devices_error_out = out
            return None
        self._last_list_devices_error_out = ""
        parsed = extract_json_object_from_output(out)
        GLib.idle_add(self._render_loaded_users_ui, parsed)
        GLib.idle_add(self._refresh_admin_stats_quiet_async)
        return parsed

    def _on_admin_list_devices(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            parsed = self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if parsed is None:
                err_out = getattr(self, "_last_list_devices_error_out", "")
                return False, translate_teleport_cli_error(err_out, "Abfrage der Nutzer & Geräte fehlgeschlagen.")
            newly = len(parsed.get("newly_bound_users") or [])
            extra = f" ({newly} Einladung(en) automatisch verifiziert!)" if newly else ""
            return True, f"{len(parsed.get('users') or [])} Nutzer & {len(parsed.get('devices') or [])} aktive Geräte geladen!{extra}"

        self._run_background("Alle Nutzer & Geräte laden", task)

    def _on_admin_update_referral_policy(
        self,
        user_hash: str,
        who_txt: str,
        vouch_quota: Optional[int] = None,
        vouch_frozen: Optional[bool] = None,
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        cmd = [
            "npx", "tsx", "scripts/admin-ops.ts", "referral-policy",
            "--worker-url", worker_url, "--vault-dir", vault_dir,
            "--user-hash", user_hash,
        ]
        if vouch_quota is not None:
            cmd.extend(["--vouch-quota", str(max(0, min(10, int(vouch_quota))))])
        if vouch_frozen is True:
            cmd.append("--freeze")
        elif vouch_frozen is False:
            cmd.append("--unfreeze")

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(cmd, repo_dir, log_output=False)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Einladungs-Einstellung konnte nicht aktualisiert werden.")
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if vouch_frozen is False:
                return True, f"Einladerecht für {who_txt} wieder freigegeben!"
            if vouch_frozen is True:
                return True, f"Einladerecht für {who_txt} pausiert."
            return True, f"Einlade-Kontingent für {who_txt} auf {vouch_quota} gesetzt!"

        self._run_background("Bürgschafts-Einstellung aktualisieren", task)

    def _on_admin_edit_vouch_quota_dialog(
        self,
        user_hash: str,
        who_txt: str,
        current_quota: int,
    ) -> None:
        dlg = Adw.AlertDialog(
            heading="Einlade-Kontingent anpassen",
            body=f"Wie viele Freunde darf {who_txt} insgesamt einladen (0 bis 10)?",
        )
        spin = Gtk.SpinButton.new_with_range(0, 10, 1)
        spin.set_value(max(0, min(10, int(current_quota))))
        spin.set_numeric(True)
        box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.CENTER)
        box.set_margin_top(6)
        box.append(Gtk.Label(label="Max. Einladungen:"))
        box.append(spin)
        dlg.set_extra_child(box)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("save", "Speichern")
        dlg.set_response_appearance("save", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("save")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "save":
                val = int(spin.get_value_as_int())
                self._on_admin_update_referral_policy(user_hash, who_txt, vouch_quota=val)

        dlg.connect("response", _on_resp)
        dlg.present(self)

    def _on_admin_toggle_user_status(
        self,
        user_hash: str,
        role: str,
        target_status: str,
        who_txt: str,
        used_30d: Optional[int] = None,
        max_30d: Optional[int] = None,
        cascade_sponsor: bool = False,
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        status_de = {
            "active": "aktiv",
            "revoked": "gesperrt",
            "shadow_quarantine": "in Quarantäne",
        }.get(target_status, target_status)

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                cmd = [
                    "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                    "--user-hash", user_hash, "--role", role, "--status", target_status,
                ]
                if target_status == "revoked" and cascade_sponsor:
                    cmd.append("--cascade-sponsor")
                rc, out = self._exec_sync_host(cmd, repo_dir, log_output=False)
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Status-Änderung fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if target_status == "revoked" and cascade_sponsor:
                    return True, f"{who_txt} und Bürge wurden sofort gesperrt!"
                return True, f"{who_txt} ist jetzt {status_de}!"

            self._run_background(f"Nutzerstatus auf „{status_de}“ setzen", task)

        if target_status == "revoked":
            if used_30d is None or max_30d is None:
                used_30d, max_30d = self._lookup_cached_user_revocations_30d(user_hash)
            heading = (
                f"{who_txt} und Bürge sofort sperren?"
                if cascade_sponsor
                else f"{who_txt} wirklich sofort sperren?"
            )
            detail = (
                "Dieser Nutzer UND die einladende Person (Bürge, außer Admin) werden sofort gesperrt. Alle Geräte beider Konten werden widerrufen und Schlüssel-Hüllen gelöscht."
                if cascade_sponsor
                else "Alle Geräte dieses Nutzers werden dauerhaft widerrufen und sämtliche Schlüssel-Hüllen auf dem Server gelöscht. Falls der Nutzer von jemandem eingeladen wurde, wird dessen Einladerecht automatisch pausiert (eigene Wiedergabe läuft weiter)."
            )
            confirm_lbl = "Beide sofort sperren" if cascade_sponsor else "Ja, sofort sperren"
            self._confirm_revoke_with_limit(
                heading,
                detail,
                who_txt,
                int(used_30d),
                int(max_30d),
                confirm_lbl,
                _do,
            )
        elif target_status == "shadow_quarantine":
            self._confirm_action(
                f"{who_txt} in Schatten-Quarantäne versetzen?",
                "Der Nutzer wird still blockiert und erhält keine neuen Schlüssel oder Streams mehr, bis du ihn wieder aktivierst.",
                "Ja, in Quarantäne setzen",
                _do,
            )
        else:
            _do()

    def _on_admin_remove_single_device(
        self,
        user_hash: str,
        device_id: str,
        device_name: str,
        who_txt: str = "",
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        owner_lbl = who_txt or f"Hash {user_hash[:10]}…"

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "remove-device",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--user-hash", user_hash, "--device-id", device_id,
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Ausloggen der Sitzung fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"Gerät „{device_name}“ ({owner_lbl}) sofort ausgeloggt — Slot ist frei!"

            self._run_background(f"Sitzung „{device_name}“ ausloggen", task)

        self._confirm_action(
            f"Sitzung „{device_name}“ ausloggen?",
            f"Sofort ausgeloggt, Slot wird frei, kann später neu gekoppelt werden — kein dauerhafter device_revocations-Ban ({device_id}).",
            "Ja, ausloggen",
            _do,
        )

    def _on_admin_logout_all_devices(
        self,
        user_hash: str,
        who_txt: str,
        active_count: int = 0,
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        count_hint = f"{active_count} aktive Sitzung(en)" if active_count > 0 else "Alle aktiven Sitzungen"

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "logout-all-devices",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--user-hash", user_hash,
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Ausloggen aller Geräte fehlgeschlagen.")
                parsed = extract_json_object_from_output(out) or {}
                cnt = int(parsed.get("logged_out_devices") or 0)
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if cnt > 0:
                    return True, f"{cnt} Gerät(e) von {who_txt} sofort ausgeloggt — Nutzerkonto bleibt aktiv!"
                return True, f"Alle Geräte von {who_txt} ausgeloggt — Nutzerkonto bleibt aktiv!"

            self._run_background(f"Alle Geräte von {who_txt} ausloggen", task)

        self._confirm_action(
            f"Alle Geräte von {who_txt} ausloggen?",
            f"{count_hint} werden sofort ausgeloggt und die Geräte-Slots werden frei. Das Nutzerkonto selbst bleibt aktiv und Geräte können später neu gekoppelt werden (kein dauerhafter device_revocations-Ban).",
            "Ja, alle ausloggen",
            _do,
        )

    def _on_admin_revoke_single_device(
        self,
        user_hash: str,
        device_id: str,
        device_name: str,
        used_30d: Optional[int] = None,
        max_30d: Optional[int] = None,
        who_txt: str = "",
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        if used_30d is None or max_30d is None:
            used_30d, max_30d = self._lookup_cached_user_revocations_30d(user_hash)
        owner_lbl = who_txt or f"Hash {user_hash[:10]}…"

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-device",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--user-hash", user_hash, "--device-id", device_id,
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Dauerhaftes Bannen des Geräts fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"Gerät „{device_name}“ dauerhaft in device_revocations gebannt!"

            self._run_background(f"Gerät „{device_name}“ dauerhaft bannen", task)

        self._confirm_revoke_with_limit(
            f"Gerät „{device_name}“ dauerhaft bannen?",
            f"Dauerhaft in device_revocations gesperrt ({device_id}): Das Gerät wird sofort getrennt, dauerhaft blockiert und aus der Schlüsselverteilung entfernt. Der Nutzer selbst bleibt aktiv.",
            owner_lbl,
            int(used_30d),
            int(max_30d),
            "Ja, dauerhaft bannen",
            _do,
        )

    def _on_admin_grant_device(self, user_hash: str, device_id: str, device_name: str, who_txt: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                    "--user-hash", user_hash, "--device-id", device_id,
                ],
                repo_dir,
            )
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(
                    out,
                    f"Schlüssel für „{device_name}“ konnte nicht gesendet werden.",
                )
            try:
                data = extract_json_object_from_output(out)
            except Exception:
                return False, f"Antwort für „{device_name}“ konnte nicht gelesen werden — bitte Liste aktualisieren."
            granted = int(data.get("granted_devices") or 0)
            if granted > 0:
                return True, f"Film-Schlüssel direkt an „{device_name}“ ({who_txt}) gesendet!"
            return True, f"„{device_name}“ ist bereits versorgt."

        self._run_background(f"Schlüssel an „{device_name}“ senden", task)

    def _present_upsert_psk_once_dialog(
        self,
        tg_id: str,
        label: str,
        tpkey_code: str,
        pwa_invite_link: str,
    ) -> bool:
        """Displays tpkey_code / pwa_invite_link from upsert-user --ensure-psk once without logging secrets."""
        who = f"{label} (TG-ID {tg_id})" if label else f"TG-ID {tg_id}"
        dlg = Adw.Dialog(
            title=f"Einmal-Zugang für {who}",
            content_width=540,
            content_height=420,
        )
        tv = Adw.ToolbarView()
        tv.add_top_bar(Adw.HeaderBar())
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        hdr = Gtk.Label(xalign=0.0, wrap=True)
        hdr.set_markup(
            f"<b>{GLib.markup_escape_text(f'Nutzer {who} gespeichert')}</b>\n"
            f"<span alpha='75%'>{GLib.markup_escape_text('Der persönliche Zugangscode wird aus Sicherheitsgründen niemals im Protokoll gespeichert und nur in diesem Einmal-Dialog angezeigt.')}</span>"
        )
        box.append(hdr)

        grp = Adw.PreferencesGroup(title="Optional: Zugangsdaten direkt kopieren")
        for r_title, r_val, r_toast in (
            ("Direkt-Einladungslink", pwa_invite_link, "Einladungslink kopiert!"),
            ("Persönlicher Zugangscode", tpkey_code, "Zugangscode kopiert!"),
        ):
            if not r_val:
                continue
            preview = f"{r_val[:54]}…" if len(r_val) > 54 else r_val
            row = Adw.ActionRow(
                title=GLib.markup_escape_text(r_title),
                subtitle=GLib.markup_escape_text(preview),
            )
            b_cp = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b_cp.add_css_class("flat")
            b_cp.set_tooltip_text(f"{r_title} kopieren")
            b_cp.connect("clicked", lambda _b, v=r_val, tm=r_toast: self._copy_text_to_clipboard(v, tm))
            row.add_suffix(b_cp)
            grp.add(row)
        box.append(grp)

        b_ok = Gtk.Button(label="Schließen", halign=Gtk.Align.END)
        b_ok.add_css_class("suggested-action")
        b_ok.connect("clicked", lambda _b: dlg.close())
        box.append(b_ok)

        tv.set_content(box)
        dlg.set_child(tv)
        dlg.present(self)
        return False

    def _on_admin_upsert_user(self, _btn: Gtk.Button) -> None:
        tg_id = self.adm_tg_id_row.get_text().strip()
        if not tg_id:
            self.show_toast("Bitte zuerst eine Telegram-Benutzer-ID eintragen.")
            return
        if not re.match(r"^\d{3,20}$", tg_id):
            self.show_toast("Telegram-Benutzer-ID darf nur aus 3–20 Ziffern bestehen (keine Kanal-ID).")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        label = self.adm_tg_label_row.get_text().strip()
        r_idx = self.adm_role_row.get_selected()
        s_idx = self.adm_status_row.get_selected()
        role = self.adm_role_codes[r_idx] if 0 <= r_idx < len(self.adm_role_codes) else "member"
        status = self.adm_status_codes[s_idx] if 0 <= s_idx < len(self.adm_status_codes) else "active"

        def _do_upsert() -> None:
            def task() -> Tuple[bool, str]:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                    "--tg-id", tg_id, "--role", role, "--status", status,
                ]
                if label:
                    argv.extend(["--label", label])
                if status == "active":
                    argv.append("--ensure-psk")
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Speichern fehlgeschlagen.")
                save_admin_contact_0600(vault_dir, tg_id, label)
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if status == "active":
                    try:
                        parsed = extract_json_object_from_output(out) or {}
                        tpkey_code = str(parsed.get("tpkey_code") or "").strip()
                        pwa_link = str(parsed.get("pwa_invite_link") or "").strip()
                        if tpkey_code or pwa_link:
                            GLib.idle_add(
                                self._present_upsert_psk_once_dialog,
                                tg_id,
                                label,
                                tpkey_code,
                                pwa_link,
                            )
                    except Exception:
                        pass
                role_de = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}.get(role, role)
                status_de = {
                    "active": "aktiv",
                    "revoked": "gesperrt",
                    "shadow_quarantine": "in Quarantäne",
                }.get(status, status)
                return True, f"Nutzer {tg_id} als {role_de} ({status_de}) gespeichert!"

            role_de_bg = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}.get(role, role)
            status_de_bg = {
                "active": "aktiv",
                "revoked": "gesperrt",
                "shadow_quarantine": "in Quarantäne",
            }.get(status, status)
            self._run_background(f"Nutzer {tg_id} ({role_de_bg}/{status_de_bg}) speichern", task)

        if status == "revoked":
            uh_local = compute_user_hash_local(vault_dir, tg_id) or ""
            used_30d, max_30d = self._lookup_cached_user_revocations_30d(uh_local)
            self._confirm_revoke_with_limit(
                f"Nutzer {tg_id} wirklich sofort sperren?",
                "Alle Geräte dieses Nutzers werden sofort widerrufen und sämtliche Schlüssel-Hüllen auf dem Server gelöscht.",
                f"TG-ID {tg_id}",
                used_30d,
                max_30d,
                "Ja, sofort sperren",
                _do_upsert,
            )
        elif status == "shadow_quarantine":
            self._confirm_action(
                f"Nutzer {tg_id} in Schatten-Quarantäne versetzen?",
                "Der Nutzer wird still blockiert und erhält keine neuen Schlüssel oder Streams mehr.",
                "Ja, in Quarantäne setzen",
                _do_upsert,
            )
        else:
            _do_upsert()

    def _on_admin_revoke_user_quick(self, _btn: Gtk.Button) -> None:
        tg_id = self.adm_tg_id_row.get_text().strip()
        if not tg_id:
            self.show_toast("Bitte zuerst die Telegram-Benutzer-ID eintragen, die gesperrt werden soll.")
            return
        if not re.match(r"^\d{3,20}$", tg_id):
            self.show_toast("Telegram-Benutzer-ID darf nur aus 3–20 Ziffern bestehen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        uh_local = compute_user_hash_local(vault_dir, tg_id) or ""
        used_30d, max_30d = self._lookup_cached_user_revocations_30d(uh_local)
        existing_role = "member"
        if uh_local and isinstance(self._last_directory_data, dict):
            for u in self._last_directory_data.get("users") or []:
                if isinstance(u, dict) and str(u.get("user_hash") or "") == uh_local:
                    raw_role = str(u.get("role") or "").strip().lower()
                    if raw_role in ("admin", "trusted", "member"):
                        existing_role = raw_role
                    break

        def _do_revoke() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--tg-id", tg_id, "--role", existing_role, "--status", "revoked",
                    ],
                    repo_dir,
                    log_output=False,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Sperren fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"Nutzer {tg_id} gesperrt & alle Geräte widerrufen!"

            self._run_background(f"Nutzer {tg_id} sofort sperren", task)

        self._confirm_revoke_with_limit(
            f"Nutzer {tg_id} wirklich sofort sperren?",
            "Alle Geräte dieses Nutzers werden sofort widerrufen und seine Schlüssel-Hüllen auf dem Server gelöscht.",
            f"TG-ID {tg_id}",
            used_30d,
            max_30d,
            "Ja, sofort sperren",
            _do_revoke,
        )

    def _on_admin_grant_all(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Verteilung fehlgeschlagen (Zugang oder Gerätesignatur fehlt).")
            try:
                data = extract_json_object_from_output(out)
                granted = int(data.get("granted_devices") or 0)
                skipped = (
                    len(data.get("skipped_missing_psk") or [])
                    + len(data.get("skipped_invalid_sig") or [])
                    + len(data.get("skipped_mac_mismatch") or [])
                )
                if skipped > 0:
                    return True, f"Film-Schlüssel an {granted} Gerät(e) verteilt ({skipped} übersprungen — siehe Liste/Details)."
                return True, f"Film-Schlüssel an {granted} verifizierte(s) Gerät(e) verteilt!"
            except Exception:
                return True, "Film-Schlüssel an alle verifizierten Geräte verteilt!"

        self._run_background("Film-Schlüssel an alle verifizierten Geräte verteilen", task)

    def _on_admin_set_webhook(self, _btn: Optional[Gtk.Button] = None) -> None:
        bot_tok = self.bot_token_row.get_text().strip()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        sec_local = load_vault_secrets_0600(vault_dir)
        eff_tok = (bot_tok or sec_local.get("BOT_TOKEN") or sec_local.get("TELEGRAM_BOT_TOKEN") or "").strip()
        env_extra = {"TP_SETUP_BOT_TOKEN": bot_tok} if bot_tok else None

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
                env_extra,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Webhook-Aktivierung fehlgeschlagen.")
            if eff_tok and worker_url.startswith("https://"):
                self._last_telegram_webhook_result = check_telegram_webhook_live(eff_tok, worker_url, timeout=5.0)
                GLib.idle_add(self._refresh_start_live_ampel)
            return True, "Telegram-Webhook erfolgreich verbunden!"

        self._run_background("Telegram-Webhook aktivieren", task)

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
