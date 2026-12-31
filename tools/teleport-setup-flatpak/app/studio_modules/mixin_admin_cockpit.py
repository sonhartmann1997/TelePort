"""TelePort Setup Studio — AdminCockpitMixin: Facade inheriting users/render & channels sub-mixins; hosts QR, invite dialogs & user/device actions."""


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



from studio_modules.mixin_admin_users_render import AdminUsersRenderMixin
from studio_modules.mixin_admin_channels import AdminChannelsMixin


class AdminCockpitMixin(AdminUsersRenderMixin, AdminChannelsMixin):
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
