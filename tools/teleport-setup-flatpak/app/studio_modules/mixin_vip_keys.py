"""TelePort Setup Studio — VipKeysMixin: VIP invite dialog, invite list/revoke, 6-digit live pairing, club cards, keyring epoch rotation, and escrow key init."""

import re
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    encode_qr_matrix,
    extract_json_object_from_output,
    load_admin_contacts_0600,
)

from studio_modules.helpers_diagnostics import (
    is_orphan_br_placeholder,
    platform_icon_and_label,
    translate_teleport_cli_error,
)

class VipKeysMixin:
    def _open_file_in_browser(self, file_path: str) -> None:
        try:
            uri = Path(file_path).resolve().as_uri()
            launcher = Gtk.UriLauncher.new(uri)
            launcher.launch(self, None, None)
        except Exception:
            try:
                subprocess.Popen(["xdg-open", str(Path(file_path).resolve())])
            except Exception:
                pass

    def _on_open_create_vip_invite_dialog(
        self,
        _btn: Optional[Gtk.Button] = None,
        prefill_name: str = "",
        preselect_uh: str = "",
        preselect_trusted: bool = False,
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Schritt 2 (Cloudflare Worker-URL) einrichten.")
            return

        dlg = Adw.Dialog(title="Neue ★ VIP-Einladung erstellen", content_width=600, content_height=680)
        tb = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        tb.add_top_bar(hb)

        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        root_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        root_box.set_margin_top(14)
        root_box.set_margin_bottom(16)
        root_box.set_margin_start(16)
        root_box.set_margin_end(16)

        poll_state: Dict[str, Any] = {"timer_id": None, "invite_id": "", "closed": False, "in_flight": False, "ticks": 0}

        def _stop_poll() -> None:
            poll_state["closed"] = True
            tid = poll_state.get("timer_id")
            if tid:
                try:
                    GLib.source_remove(tid)
                except Exception:
                    pass
                poll_state["timer_id"] = None

        dlg.connect("closed", lambda _d: _stop_poll())

        # --- Phase 1: Formular (Name + optionale Gültigkeit & Gerätestufe) ---
        form_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        grp_form = Adw.PreferencesGroup(
            title="Wen möchtest du einladen?",
            description="Rolle ist fest auf ★ VIP gesetzt. Der Name wird vor dem Speichern verschlüsselt.",
        )
        name_row = Adw.EntryRow(title="Name (Pflichtfeld, z. B. Oma)")
        if prefill_name:
            name_row.set_text(prefill_name)
        grp_form.add(name_row)

        role_row = Adw.ActionRow(title="Mitgliedschaft", subtitle="Automatisch mit Turbo-Katalog &amp; Schutzschild")
        vip_badge = Gtk.Label(label="★ VIP", valign=Gtk.Align.CENTER)
        vip_badge.add_css_class("tp-pill")
        vip_badge.add_css_class("tp-pill-vip")
        role_row.add_suffix(vip_badge)
        grp_form.add(role_row)

        exp_hours_row = Adw.SpinRow.new_with_range(1, 168, 1)
        exp_hours_row.set_title("Gültigkeit in Stunden (1–168 Std.)")
        exp_hours_row.set_subtitle("Standard: 72 Stunden — danach verfällt der ungenutzte Einladungslink automatisch")
        exp_hours_row.set_value(72)
        grp_form.add(exp_hours_row)

        exp_adv = Adw.ExpanderRow(
            title="Erweitert",
            subtitle="Standard: Neues ★ VIP-Konto · Sicheres Leaf-Gerät (0x01) · Admin-Treuhänder aktiv",
        )
        existing_acct_choices: List[Tuple[str, str]] = [("", "")]
        existing_acct_labels: List[str] = ["Neues ★ VIP-Konto automatisch anlegen"]
        initial_acct_idx = 0
        try:
            contacts_map = load_admin_contacts_0600(vault_dir)
            dir_cached = getattr(self, "_last_directory_data", None) or {}
            for u_entry in (dir_cached.get("users") or []):
                if not isinstance(u_entry, dict) or u_entry.get("status") != "active":
                    continue
                uh_val = str(u_entry.get("user_hash") or "").strip()
                if not uh_val:
                    continue
                if is_orphan_br_placeholder(u_entry) and uh_val != preselect_uh:
                    continue
                c_name = str((contacts_map.get(uh_val) or {}).get("label") or u_entry.get("local_label") or uh_val[:12])
                act_cnt = len([d for d in (u_entry.get("devices") or []) if isinstance(d, dict) and not d.get("is_revoked")])
                r_tag = "Admin" if str(u_entry.get("role") or "") == "admin" else "★ VIP"
                existing_acct_choices.append((uh_val, c_name))
                existing_acct_labels.append(f"{r_tag} · {c_name} ({act_cnt}/4 Geräte)")
                if preselect_uh and uh_val == preselect_uh:
                    initial_acct_idx = len(existing_acct_choices) - 1
            if preselect_uh and initial_acct_idx == 0:
                fb_name = prefill_name or preselect_uh[:12]
                existing_acct_choices.append((preselect_uh, fb_name))
                existing_acct_labels.append(f"Zielkonto · {fb_name}")
                initial_acct_idx = len(existing_acct_choices) - 1
        except Exception:
            pass

        target_acct_combo = Adw.ComboRow(
            title="Konto-Zuordnung",
            subtitle="Optional: Einladung direkt für ein bestehendes Konto (z. B. Zweitgerät / neues Handy) ausstellen",
        )
        target_acct_combo.set_model(Gtk.StringList.new(existing_acct_labels))
        target_acct_combo.set_selected(initial_acct_idx)

        def _on_target_acct_changed(*_a) -> None:
            idx_sel = int(target_acct_combo.get_selected())
            if 0 < idx_sel < len(existing_acct_choices) and not name_row.get_text().strip():
                _, suggested_name = existing_acct_choices[idx_sel]
                if suggested_name:
                    name_row.set_text(suggested_name)

        target_acct_combo.connect("notify::selected", _on_target_acct_changed)
        exp_adv.add_row(target_acct_combo)

        sw_trusted = Adw.SwitchRow(
            title="Vertrautes Hauptgerät (darf weitere Geräte koppeln)",
            subtitle="Standard AUS — sicherer VIP-Leaf-Modus ohne user_psk",
        )
        sw_trusted.set_active(bool(preselect_trusted))
        exp_adv.add_row(sw_trusted)
        if preselect_uh or preselect_trusted:
            exp_adv.set_expanded(True)

        sw_escrow = Adw.SwitchRow(
            title="Admin-Treuhänder (Wiederherstellung bei Verlust)",
            subtitle="Standard AN — X25519-Treuhänder-Schlüssel wird automatisch im Tresor angelegt",
        )
        sw_escrow.set_active(True)
        exp_adv.add_row(sw_escrow)
        grp_form.add(exp_adv)
        form_box.append(grp_form)

        form_status_lbl = Gtk.Label(label="", xalign=0.0, wrap=True)
        form_status_lbl.add_css_class("dim-label")
        form_box.append(form_status_lbl)

        form_btns = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_cancel = Gtk.Button(label="Schließen")
        btn_cancel.connect("clicked", lambda _b: dlg.close())
        btn_create = Gtk.Button(label="★ VIP-Einladung erstellen")
        btn_create.add_css_class("suggested-action")
        form_btns.append(btn_cancel)
        form_btns.append(btn_create)
        form_box.append(form_btns)
        root_box.append(form_box)

        # --- Phase 2: Fertige Freigabe-Karte (WhatsApp, Telegram, Einzel-Links, QR, Live-Status, Not-Aus) ---
        share_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        share_box.set_visible(False)

        hdr_card = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        share_title_lbl = Gtk.Label(xalign=0.0, hexpand=True, wrap=True)
        live_status_pill = Gtk.Label(label="Wartet…", valign=Gtk.Align.CENTER)
        live_status_pill.add_css_class("tp-pill")
        live_status_pill.add_css_class("tp-pill-waiting")
        hdr_card.append(share_title_lbl)
        hdr_card.append(live_status_pill)
        share_box.append(hdr_card)

        qr_holder = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, halign=Gtk.Align.CENTER)
        share_box.append(qr_holder)

        btn_wa = Gtk.Button(label="Für WhatsApp / SMS / Browser kopieren")
        btn_wa.add_css_class("suggested-action")
        btn_tg = Gtk.Button(label="Für Telegram kopieren")
        btn_panic = Gtk.Button(label="Einladung sofort abbrechen")
        btn_panic.add_css_class("destructive-action")

        share_box.append(btn_wa)
        share_box.append(btn_tg)

        share_payload: Dict[str, str] = {
            "wa": "",
            "tg": "",
            "magic": "",
            "code": "",
            "tma": "",
            "bot": "",
            "invite_id": "",
        }

        grp_copy = Adw.PreferencesGroup(title="Einzel-Links &amp; Code direkt kopieren")

        def _make_dlg_copy_row(title: str, key: str, toast_ok: str) -> Tuple[Adw.ActionRow, Gtk.Button]:
            r = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="—")
            b = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b.add_css_class("flat")
            b.set_tooltip_text(f"{title} kopieren")
            b.connect(
                "clicked",
                lambda _b, k=key, tm=toast_ok: (
                    self._copy_text_to_clipboard(share_payload.get(k, ""), tm)
                    if share_payload.get(k, "")
                    else self.show_toast("Link nicht verfügbar (ggf. Bot-Name in Schritt 2 eintragen).")
                ),
            )
            r.add_suffix(b)
            grp_copy.add(r)
            return r, b

        dlg_magic_row, dlg_magic_btn = _make_dlg_copy_row(
            "Reiner 1-Klick-PWA-/Zauberlink", "magic", "1-Klick-PWA-/Zauberlink kopiert!"
        )
        dlg_code_row, dlg_code_btn = _make_dlg_copy_row(
            "Reiner ★ VIP-Zugangscode", "code", "★ VIP-Zugangscode kopiert!"
        )
        dlg_tma_row, dlg_tma_btn = _make_dlg_copy_row(
            "Telegram Mini-App-Link", "tma", "Telegram Mini-App-Link kopiert!"
        )
        dlg_bot_row, dlg_bot_btn = _make_dlg_copy_row(
            "Telegram Bot-Chat-Link (Bot-Versand / Start)", "bot", "Telegram Bot-Chat-Link kopiert!"
        )
        share_box.append(grp_copy)

        code_hint_lbl = Gtk.Label(xalign=0.0, wrap=True, selectable=True)
        code_hint_lbl.add_css_class("dim-label")
        code_hint_lbl.add_css_class("caption")
        share_box.append(code_hint_lbl)

        panic_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        panic_bar.append(btn_panic)
        btn_done = Gtk.Button(label="Fertig", hexpand=True, halign=Gtk.Align.END)
        btn_done.connect("clicked", lambda _b: dlg.close())
        panic_bar.append(btn_done)
        share_box.append(panic_bar)
        root_box.append(share_box)

        btn_wa.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(share_payload["wa"], "Zauberlink für WhatsApp / SMS / Browser kopiert!"),
        )
        btn_tg.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(share_payload["tg"], "Telegram-Text + Code kopiert!"),
        )

        def _refresh_vip_list_if_idle() -> None:
            if not self.running_task:
                self._on_vip_list_invites()

        def _on_panic_revoke(_b: Gtk.Button) -> None:
            inv_id = share_payload.get("invite_id", "")
            if not inv_id:
                return
            btn_panic.set_sensitive(False)

            def _rev_worker() -> None:
                rc, _ = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-vip-invite",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                        "--invite-id", inv_id,
                    ],
                    repo_dir,
                    log_output=False,
                )

                def _after() -> bool:
                    _stop_poll()
                    if rc == 0:
                        for c in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
                            live_status_pill.remove_css_class(c)
                        live_status_pill.set_text("Abgebrochen")
                        live_status_pill.add_css_class("tp-pill-revoked")
                        self.show_toast("Einladung sofort abgebrochen und gesperrt!")
                        _refresh_vip_list_if_idle()
                    else:
                        btn_panic.set_sensitive(True)
                        self.show_toast("Abbrechen fehlgeschlagen.")
                    return False

                GLib.idle_add(_after)

            threading.Thread(target=_rev_worker, daemon=True).start()

        btn_panic.connect("clicked", _on_panic_revoke)

        def _poll_invite_status() -> bool:
            if poll_state["closed"] or not poll_state["invite_id"]:
                return False
            if poll_state.get("in_flight"):
                return True
            poll_state["ticks"] = int(poll_state.get("ticks") or 0) + 1
            if poll_state["ticks"] > 225:
                _stop_poll()
                live_status_pill.set_text("Auto-Prüfung pausiert (Link bleibt gültig)")
                return False
            poll_state["in_flight"] = True
            inv_id = str(poll_state["invite_id"])

            def _bg() -> None:
                try:
                    rc, out = self._exec_sync_host(
                        [
                            "npx", "tsx", "scripts/admin-ops.ts", "list-vip-invites",
                            "--worker-url", worker_url,
                            "--vault-dir", vault_dir,
                        ],
                        repo_dir,
                        log_output=False,
                        timeout_sec=25.0,
                    )
                    if rc != 0 or poll_state["closed"]:
                        return
                    parsed = extract_json_object_from_output(out)
                    invites = parsed.get("invites") or []
                    match = next((x for x in invites if isinstance(x, dict) and str(x.get("invite_id")) == inv_id), None)
                    if not match:
                        return
                    st = str(match.get("status") or "pending")

                    def _upd() -> bool:
                        if poll_state["closed"]:
                            return False
                        for c in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
                            live_status_pill.remove_css_class(c)
                        if st == "completed":
                            live_status_pill.set_text("★ VIP verbunden ✓")
                            live_status_pill.add_css_class("tp-pill-active")
                            btn_panic.set_sensitive(False)
                            _stop_poll()
                            self.show_toast("★ VIP-Einladung erfolgreich eingelöst!")
                            _refresh_vip_list_if_idle()
                        elif st == "claimed_lock":
                            live_status_pill.set_text("Wird gerade eingerichtet…")
                            live_status_pill.add_css_class("tp-pill-waiting")
                        elif st == "revoked":
                            live_status_pill.set_text("Abgebrochen")
                            live_status_pill.add_css_class("tp-pill-revoked")
                            _stop_poll()
                        else:
                            live_status_pill.set_text("Wartet…")
                            live_status_pill.add_css_class("tp-pill-waiting")
                        return False

                    GLib.idle_add(_upd)
                except Exception:
                    pass
                finally:
                    poll_state["in_flight"] = False

            threading.Thread(target=_bg, daemon=True).start()
            return True

        def _on_submit(_b: Gtk.Widget) -> None:
            vip_name = name_row.get_text().strip()
            if not vip_name:
                form_status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Bitte gib zuerst einen Namen ein (z. B. Oma).')}</span>"
                )
                return
            btn_create.set_sensitive(False)
            form_status_lbl.set_text("Verschlüssele ★ VIP-Willkommenspaket…")
            tier = "trusted" if sw_trusted.get_active() else "leaf"
            use_escrow = sw_escrow.get_active()
            exp_hours = max(1, min(168, int(round(exp_hours_row.get_value()))))
            sel_acct_idx = int(target_acct_combo.get_selected())
            selected_target_uh = (
                existing_acct_choices[sel_acct_idx][0]
                if 0 < sel_acct_idx < len(existing_acct_choices)
                else ""
            )
            r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
            bot_u = (
                self.bot_username_row.get_text().strip().lstrip("@")
                if hasattr(self, "bot_username_row")
                else str(self.cfg.get("bot_username") or "").strip().lstrip("@")
            )

            def _bg_create() -> None:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "create-vip-invite",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--name", vip_name,
                    "--tier", tier,
                    "--expires-hours", str(exp_hours),
                ]
                if selected_target_uh:
                    argv.extend(["--target-user-hash", selected_target_uh])
                if not use_escrow:
                    argv.append("--no-escrow")
                if r2_url.startswith("https://"):
                    argv.extend(["--r2-url", r2_url])
                if bot_u:
                    argv.extend(["--bot-username", bot_u])
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)

                def _finish() -> bool:
                    if rc != 0:
                        btn_create.set_sensitive(True)
                        form_status_lbl.set_markup(
                            f"<span color='#e05d5d'>{GLib.markup_escape_text('Erstellen fehlgeschlagen — prüfe Verbindung & Schlüssel.')}</span>"
                        )
                        return False
                    try:
                        parsed = extract_json_object_from_output(out)
                        if not parsed:
                            raise ValueError("Leere Antwort")
                    except Exception:
                        btn_create.set_sensitive(True)
                        form_status_lbl.set_text("Antwort konnte nicht gelesen werden.")
                        return False

                    inv_id = str(parsed.get("invite_id") or "")
                    magic_link = str(parsed.get("magic_link") or "")
                    copyable_code = str(parsed.get("copyable_code") or "")
                    tma_link = str(parsed.get("telegram_tma_link") or "").strip() or (
                        f"https://t.me/{bot_u}/app" if bot_u else ""
                    )
                    bot_link = str(parsed.get("telegram_bot_link") or "").strip() or (
                        f"https://t.me/{bot_u}" if bot_u else ""
                    )
                    wa_text = str(parsed.get("whatsapp_share_text") or magic_link)
                    tg_text = str(parsed.get("telegram_share_text") or copyable_code or magic_link)

                    share_payload["wa"] = wa_text
                    share_payload["tg"] = tg_text
                    share_payload["magic"] = magic_link
                    share_payload["code"] = copyable_code
                    share_payload["tma"] = tma_link
                    share_payload["bot"] = bot_link
                    share_payload["invite_id"] = inv_id
                    poll_state["invite_id"] = inv_id

                    def _short_sub(v: str, empty_hint: str) -> str:
                        if not v:
                            return empty_hint
                        return f"{v[:62]}…" if len(v) > 62 else v

                    dlg_magic_row.set_subtitle(GLib.markup_escape_text(_short_sub(magic_link, "Nicht verfügbar")))
                    dlg_magic_btn.set_sensitive(bool(magic_link))
                    dlg_code_row.set_subtitle(GLib.markup_escape_text(_short_sub(copyable_code, "Nicht verfügbar")))
                    dlg_code_btn.set_sensitive(bool(copyable_code))
                    dlg_tma_row.set_subtitle(
                        GLib.markup_escape_text(_short_sub(tma_link, "Bot-Name in Schritt 2 eintragen"))
                    )
                    dlg_tma_btn.set_sensitive(bool(tma_link))
                    dlg_bot_row.set_subtitle(
                        GLib.markup_escape_text(_short_sub(bot_link, "Bot-Name in Schritt 2 eintragen"))
                    )
                    dlg_bot_btn.set_sensitive(bool(bot_link))

                    share_title_lbl.set_markup(
                        f"<b>{GLib.markup_escape_text(f'★ VIP-Einladung für {vip_name} ist bereit')}</b>"
                    )
                    code_hint_lbl.set_text(
                        f"Einladungs-ID: {inv_id} · Gültig: {exp_hours} Std. · Ersatz-Code: {copyable_code}"
                    )

                    # Dauerhaft im Cockpit für späteres Kopieren / QR hinterlegen
                    self._apply_last_vip_invite_to_cockpit({
                        "invite_id": inv_id,
                        "name": vip_name,
                        "magic_link": magic_link,
                        "copyable_code": copyable_code,
                        "telegram_tma_link": tma_link,
                        "telegram_bot_link": bot_link,
                        "whatsapp_share_text": wa_text,
                        "telegram_share_text": tg_text,
                    })

                    # Render crisp vector QR for magic link
                    child = qr_holder.get_first_child()
                    while child is not None:
                        nxt = child.get_next_sibling()
                        qr_holder.remove(child)
                        child = nxt
                    try:
                        qr_mat = encode_qr_matrix(magic_link)
                        qr_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
                        qr_frame.add_css_class("tp-qr-frame")
                        qr_area = Gtk.DrawingArea()
                        qr_area.set_content_width(196)
                        qr_area.set_content_height(196)
                        qr_area.set_halign(Gtk.Align.CENTER)

                        def _draw_vip_qr(_area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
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
                                        cr.rectangle(ox + (ci + quiet) * mod, oy + (ri + quiet) * mod, mod + 0.35, mod + 0.35)
                            cr.fill()

                        qr_area.set_draw_func(_draw_vip_qr)
                        qr_frame.append(qr_area)
                        qr_holder.append(qr_frame)
                    except Exception:
                        pass

                    form_box.set_visible(False)
                    share_box.set_visible(True)
                    poll_state["timer_id"] = GLib.timeout_add_seconds(4, _poll_invite_status)
                    _refresh_vip_list_if_idle()
                    return False

                GLib.idle_add(_finish)

            threading.Thread(target=_bg_create, daemon=True).start()

        btn_create.connect("clicked", _on_submit)
        name_row.connect("entry-activated", _on_submit)

        sc.set_child(root_box)
        tb.set_content(sc)
        dlg.set_child(tb)
        dlg.present(self)

    def _on_vip_list_invites(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "list-vip-invites",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "VIP-Einladungen konnten nicht geladen werden."
            try:
                parsed = extract_json_object_from_output(out)
                invites = parsed.get("invites") or []
            except Exception:
                invites = []

            def _render() -> bool:
                for old in self._vip_invites_rows:
                    try:
                        self.vip_invites_exp.remove(old)
                    except Exception:
                        pass
                self._vip_invites_rows.clear()
                if not invites:
                    r_empty = Adw.ActionRow(
                        title=GLib.markup_escape_text("Keine ★ VIP-Einladungen vorhanden"),
                        subtitle=GLib.markup_escape_text("Klicke oben auf „Neue ★ VIP-Einladung erstellen“."),
                    )
                    self.vip_invites_exp.add_row(r_empty)
                    self._vip_invites_rows.append(r_empty)
                    return False
                status_map = {
                    "pending": ("Wartet…", "tp-pill-waiting"),
                    "claimed_lock": ("Läuft…", "tp-pill-waiting"),
                    "completed": ("★ VIP verbunden ✓", "tp-pill-active"),
                    "revoked": ("Abgebrochen", "tp-pill-revoked"),
                }
                for inv in invites[:40]:
                    if not isinstance(inv, dict):
                        continue
                    iid = str(inv.get("invite_id") or "")
                    nm = str(inv.get("name") or "VIP-Einladung")
                    st = str(inv.get("status") or "pending")
                    tier = str(inv.get("device_tier") or "leaf")
                    st_lbl, st_cls = status_map.get(st, (st, "tp-pill-neutral"))
                    row = Adw.ActionRow(
                        title=GLib.markup_escape_text(f"★ VIP · {nm}"),
                        subtitle=GLib.markup_escape_text(f"ID: {iid} · Modus: {tier}"),
                    )
                    sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                    pill = Gtk.Label(label=st_lbl)
                    pill.add_css_class("tp-pill")
                    pill.add_css_class(st_cls)
                    sfx.append(pill)
                    if st in ("pending", "claimed_lock"):
                        b_rev = Gtk.Button(label="Abbrechen")
                        b_rev.add_css_class("destructive-action")
                        b_rev.connect("clicked", lambda _b, x=iid: self._on_vip_revoke_invite(x))
                        sfx.append(b_rev)
                    row.add_suffix(sfx)
                    self.vip_invites_exp.add_row(row)
                    self._vip_invites_rows.append(row)
                return False

            GLib.idle_add(_render)
            return True, f"{len(invites)} ★ VIP-Einladung(en) geladen."

        self._run_background("★ VIP-Einladungen laden", task)

    def _on_vip_revoke_invite(self, invite_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "revoke-vip-invite",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--invite-id", invite_id,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "VIP-Einladung konnte nicht abgebrochen werden."
            return True, f"Einladung {invite_id} sofort abgebrochen!"

        self._run_background(
            "VIP-Einladung abbrechen",
            task,
            on_complete=lambda ok, _m: self._on_vip_list_invites() if ok else None,
        )

    def _clear_live_pairing_card(self) -> None:
        self._active_live_pairing_ticket = None
        self._live_pairing_replace_devices = []
        self._live_pairing_last_user_uh = None
        if hasattr(self, "vip_live_quota_lbl"):
            self.vip_live_quota_lbl.set_visible(False)
        if hasattr(self, "vip_live_replace_combo"):
            self.vip_live_replace_combo.set_visible(False)
        if hasattr(self, "vip_live_card_row"):
            self.vip_live_card_row.set_visible(False)

    def _format_live_pairing_device_choices(self, user_obj: dict) -> List[Tuple[str, str]]:
        """Formats active devices of a user into named (device_id, display_label) tuples for 4-device swap picker."""
        out: List[Tuple[str, str]] = []
        for d in (user_obj.get("devices") or []):
            if not isinstance(d, dict) or d.get("is_revoked"):
                continue
            did = str(d.get("device_id") or "").strip()
            if not did:
                continue
            dname = str(d.get("device_name") or "").strip() or f"Gerät {did[:8]}"
            _, plat_lbl = platform_icon_and_label(str(d.get("platform") or ""))
            tier_raw = str(d.get("device_tier") or "leaf").strip().lower()
            tier_tag = "Hauptgerät" if tier_raw == "trusted" else "TV/Leaf"
            seen_ts = d.get("last_seen_at") or d.get("created_at") or 0
            seen_txt = ""
            try:
                ts_num = int(seen_ts)
                if ts_num > 1_000_000_000_000:
                    ts_num = ts_num // 1000
                if ts_num > 1_500_000_000:
                    seen_txt = f" · zuletzt {time.strftime('%d.%m.%Y', time.localtime(ts_num))}"
            except Exception:
                seen_txt = ""
            label = f"{dname} ({plat_lbl} · {tier_tag}{seen_txt} · {did[:8]}…)"
            out.append((did, label))
        return out

    def _update_live_pairing_hints(self) -> None:
        if not hasattr(self, "vip_live_escrow_hint_lbl"):
            return
        choices = getattr(self, "_live_pairing_target_choices", None) or []
        sel_idx = int(self.vip_live_user_combo.get_selected()) if hasattr(self, "vip_live_user_combo") else 0
        target_uh = ""
        act_dev_choices: List[Tuple[str, str]] = []
        if 0 <= sel_idx < len(choices):
            target_uh, act_dev_choices, _ = choices[sel_idx]

        ticket_info = (getattr(self, "_active_live_pairing_ticket", None) or {}).get("ticket") or {}
        ticket_did = str(ticket_info.get("device_id") or "").strip()
        replaceable_choices = [
            (did, lbl) for did, lbl in act_dev_choices if not ticket_did or did != ticket_did
        ]
        user_changed = (target_uh, ticket_did) != getattr(self, "_live_pairing_last_user_uh", None)
        self._live_pairing_last_user_uh = (target_uh, ticket_did)
        self._live_pairing_replace_devices = list(replaceable_choices)

        has_replaceable = bool(target_uh and replaceable_choices)
        at_device_quota = bool(target_uh and len(act_dev_choices) >= 4)

        if hasattr(self, "vip_live_replace_combo") and user_changed:
            if replaceable_choices:
                self.vip_live_replace_model = Gtk.StringList.new([lbl for _, lbl in replaceable_choices])
            else:
                self.vip_live_replace_model = Gtk.StringList.new(["Kein anderes Altgerät zum Ersetzen"])
            self.vip_live_replace_combo.set_model(self.vip_live_replace_model)
            self.vip_live_replace_combo.set_selected(0)

        if hasattr(self, "vip_live_replace_chk"):
            self.vip_live_replace_chk.set_sensitive(has_replaceable)
            if not has_replaceable and self.vip_live_replace_chk.get_active():
                self.vip_live_replace_chk.set_active(False)
            elif user_changed and at_device_quota and not self.vip_live_replace_chk.get_active():
                self.vip_live_replace_chk.set_active(True)

        if hasattr(self, "vip_live_replace_combo"):
            show_picker = has_replaceable and bool(
                hasattr(self, "vip_live_replace_chk") and self.vip_live_replace_chk.get_active()
            )
            self.vip_live_replace_combo.set_visible(show_picker)

        if hasattr(self, "vip_live_quota_lbl"):
            if at_device_quota:
                q_txt = (
                    f"⚠️ 4-Geräte-Limit erreicht ({len(act_dev_choices)}/4 aktiv): "
                    "Wähle unten das benannte Altgerät aus, das ohne 30-Tage-Abzug ersetzt werden soll."
                )
                self.vip_live_quota_lbl.set_markup(f"<b>{GLib.markup_escape_text(q_txt)}</b>")
                self.vip_live_quota_lbl.set_visible(True)
            else:
                self.vip_live_quota_lbl.set_visible(False)

        escrow_active = bool(hasattr(self, "vip_live_escrow_chk") and self.vip_live_escrow_chk.get_active())
        if target_uh and act_dev_choices and not escrow_active:
            hint_txt = (
                "Hinweis: Dieses Konto hat bereits aktive Geräte. Ohne ‚Treuhänder‘ erhält das neue Gerät "
                "einen eigenen Merklisten-Schlüssel — für gemeinsame Merkliste & ‚Weiter schauen‘ bitte "
                "Treuhänder aktivieren oder per 8-stelligem Code aus der MiniApp koppeln."
            )
            self.vip_live_escrow_hint_lbl.set_markup(
                f"<span alpha='85%'>{GLib.markup_escape_text(hint_txt)}</span>"
            )
            self.vip_live_escrow_hint_lbl.set_visible(True)
        else:
            self.vip_live_escrow_hint_lbl.set_visible(False)

    def _populate_live_pairing_user_choices(self, vault_dir: str, ticket_target_uh: str) -> None:
        """Populates the target VIP account combo & named device list from _last_directory_data."""
        self._live_pairing_target_choices = [("", [], "Neues VIP-Konto automatisch anlegen")]
        labels = ["Neues VIP-Konto automatisch anlegen"]
        contacts = load_admin_contacts_0600(vault_dir)
        dir_data = getattr(self, "_last_directory_data", None) or {}
        preselect_idx = 0
        for u in (dir_data.get("users") or []):
            if not isinstance(u, dict) or u.get("status") != "active":
                continue
            uh = str(u.get("user_hash") or "")
            if not uh:
                continue
            if is_orphan_br_placeholder(u) and uh != ticket_target_uh:
                continue
            c_lbl = str((contacts.get(uh) or {}).get("label") or u.get("local_label") or uh[:12])
            act_dev_choices = self._format_live_pairing_device_choices(u)
            role_tag = "Admin" if str(u.get("role") or "") == "admin" else "★ VIP"
            quota_suffix = " · 4/4 voll!" if len(act_dev_choices) >= 4 else ""
            item_lbl = f"{role_tag} · {c_lbl} ({len(act_dev_choices)}/4 Geräte{quota_suffix})"
            self._live_pairing_target_choices.append((uh, act_dev_choices, item_lbl))
            labels.append(item_lbl)
            if ticket_target_uh and uh == ticket_target_uh:
                preselect_idx = len(labels) - 1
        if ticket_target_uh and preselect_idx == 0:
            fallback_lbl = f"Angemeldetes Konto ({ticket_target_uh[:12]}…)"
            self._live_pairing_target_choices.append((ticket_target_uh, [], fallback_lbl))
            labels.append(fallback_lbl)
            preselect_idx = len(labels) - 1
        self._live_pairing_last_user_uh = None
        self.vip_live_user_model = Gtk.StringList.new(labels)
        self.vip_live_user_combo.set_model(self.vip_live_user_model)
        self.vip_live_user_combo.set_selected(preselect_idx)

    def _on_vip_lookup_live_pairing(self, _btn: Gtk.Button) -> None:
        code6 = self.vip_live_code_row.get_text().strip().replace(" ", "").replace("-", "")
        if not re.match(r"^\d{6}$", code6):
            self.show_toast("Bitte genau 6 Ziffern eingeben (z. B. 482913).")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            # Refresh directory if not loaded yet so 4-device swap picker always knows active devices
            if not getattr(self, "_last_directory_data", None):
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)

            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "lookup-live-pairing",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--ticket-code", code6,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(
                    out,
                    f"Ticket {code6} nicht gefunden oder abgelaufen.",
                )
            try:
                parsed = extract_json_object_from_output(out)
            except Exception:
                return False, "Ticket-Antwort konnte nicht gelesen werden."
            ticket = parsed.get("ticket") or {}
            sas3 = parsed.get("sas3") or {}
            bind_ok = bool(parsed.get("enc_key_bind_valid"))
            if not bind_ok:
                return False, "Warnung: Geräte-Schlüsselsignatur (TP_ENC_BIND) ungültig — nicht freigeben!"
            if parsed.get("sas3_server_mismatch"):
                return False, "Sicherheitswarnung: Vergleichssymbole (SAS3) weichen vom Server-Fingerprint ab — möglichen Angriff vermuten, NICHT freigeben!"

            def _show() -> bool:
                self._active_live_pairing_ticket = parsed
                dev_name = str(ticket.get("device_name") or "Unbekanntes Gerät")
                plat = str(ticket.get("platform") or "web").strip().lower()
                status_str = str(ticket.get("status") or "waiting")
                ticket_target_uh = str(ticket.get("target_user_hash") or "").strip()
                req_tier = str(ticket.get("device_tier") or "leaf").strip().lower()
                acct_hint = " · Angemeldetes Konto erkannt ✓" if ticket_target_uh else ""
                self.vip_live_dev_lbl.set_markup(
                    f"<b>{GLib.markup_escape_text(f'Gerät: {dev_name}')}</b>  "
                    f"<span alpha='75%'>{GLib.markup_escape_text(f'({plat} · Code {code6} · Signatur geprüft ✓{acct_hint})')}</span>"
                )
                sas_display = str(sas3.get("display") or "—")
                self.vip_live_sas_lbl.set_markup(GLib.markup_escape_text(sas_display))

                self._populate_live_pairing_user_choices(vault_dir, ticket_target_uh)
                if hasattr(self, "vip_live_trusted_chk"):
                    if plat == "android_tv":
                        self.vip_live_trusted_chk.set_active(False)
                        self.vip_live_trusted_chk.set_sensitive(False)
                    else:
                        self.vip_live_trusted_chk.set_sensitive(True)
                        self.vip_live_trusted_chk.set_active(req_tier != "leaf")
                self.vip_live_approve_btn.set_sensitive(status_str == "waiting")
                self._update_live_pairing_hints()
                self.vip_live_card_row.set_visible(True)
                return False

            GLib.idle_add(_show)
            return True, f"Ticket {code6} geladen — bitte 3 Symbole vergleichen!"

        self._run_background("6-Ziffern-Ticket prüfen", task)

    def _on_vip_approve_live_pairing(self, _btn: Gtk.Button) -> None:
        info = self._active_live_pairing_ticket
        if not info:
            self.show_toast("Bitte zuerst einen 6-Ziffern-Code prüfen.")
            return
        ticket = info.get("ticket") or {}
        code6 = str(ticket.get("ticket_code") or "").strip()
        plat = str(ticket.get("platform") or "web").strip().lower()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""

        sel_idx = int(self.vip_live_user_combo.get_selected()) if hasattr(self, "vip_live_user_combo") else 0
        target_uh = ""
        act_dev_choices: List[Tuple[str, str]] = []
        if 0 <= sel_idx < len(self._live_pairing_target_choices):
            target_uh, act_dev_choices, _ = self._live_pairing_target_choices[sel_idx]
        want_trusted = (
            plat != "android_tv"
            and hasattr(self, "vip_live_trusted_chk")
            and bool(self.vip_live_trusted_chk.get_active())
        )
        effective_tier = "trusted" if want_trusted else "leaf"

        selected_replace_did = ""
        selected_replace_lbl = ""
        ticket_did = str(ticket.get("device_id") or "").strip()
        replaceable_choices = [
            (did, lbl) for did, lbl in act_dev_choices if not ticket_did or did != ticket_did
        ]
        replace_old = bool(self.vip_live_replace_chk.get_active()) and bool(replaceable_choices)
        if replace_old:
            rep_idx = int(self.vip_live_replace_combo.get_selected()) if hasattr(self, "vip_live_replace_combo") else 0
            if 0 <= rep_idx < len(replaceable_choices):
                selected_replace_did, selected_replace_lbl = replaceable_choices[rep_idx]
            else:
                selected_replace_did, selected_replace_lbl = replaceable_choices[0]

        restore_escrow = bool(self.vip_live_escrow_chk.get_active())

        if restore_escrow and not target_uh:
            self.show_toast("Für Treuhänder-Wiederherstellung bitte oben ein bestehendes VIP-Konto wählen.")
            return

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "approve-live-pairing",
                "--worker-url", worker_url,
                "--vault-dir", vault_dir,
                "--ticket-code", code6,
                "--tier", effective_tier,
            ]
            if target_uh:
                argv.extend(["--target-user-hash", target_uh])
            if replace_old and selected_replace_did:
                argv.extend(["--replace-device-id", selected_replace_did])
            if restore_escrow:
                argv.append("--restore-escrow")
            if r2_url.startswith("https://"):
                argv.extend(["--r2-url", r2_url])
            rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
            if rc != 0:
                out_str = str(out or "")
                if ("MAX_ACTIVE_" + "DEVICES_REACHED") in out_str.upper():
                    # Refresh directory so named device replacement dropdown immediately lists all 4 active devices
                    self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                    def _refresh_picker() -> bool:
                        self._populate_live_pairing_user_choices(vault_dir, target_uh)
                        self._update_live_pairing_hints()
                        return False
                    GLib.idle_add(_refresh_picker)
                return False, translate_teleport_cli_error(
                    out_str,
                    "Freigabe fehlgeschlagen — prüfe ob das Ticket noch gültig ist.",
                )
            GLib.idle_add(self._clear_live_pairing_card)
            GLib.idle_add(self.vip_live_code_row.set_text, "")
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            tier_txt = " (inkl. PSK / Hauptgerät)" if effective_tier == "trusted" else ""
            swap_txt = f" (ersetzt: {selected_replace_lbl.split(' (')[0]})" if (replace_old and selected_replace_lbl) else ""
            extra = " (inkl. Treuhänder-Merkliste)" if restore_escrow else ""
            return True, f"Gerät erfolgreich als ★ VIP freigegeben{tier_txt}{swap_txt}{extra}!"

        self._run_background("Gerät als ★ VIP freigeben", task)

    def _on_vip_create_club_card(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        prefill_name = self.vip_club_name_row.get_text().strip()
        r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""

        dlg = Adw.Dialog(title="Neue ★ VIP-Clubkarte erstellen", content_width=580, content_height=620)
        tb = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        tb.add_top_bar(hb)

        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        root_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        root_box.set_margin_top(14)
        root_box.set_margin_bottom(16)
        root_box.set_margin_start(16)
        root_box.set_margin_end(16)

        grp_main = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Clubkarten-Details & Kontobindung"),
            description=GLib.markup_escape_text(
                "Lege fest, ob die Clubkarte direkt an eine feste Telegram-ID gebunden oder ungebunden erstellt wird."
            ),
        )

        name_row = Adw.EntryRow(title="Name auf der Clubkarte (Pflichtfeld, z. B. Oma)")
        if prefill_name:
            name_row.set_text(prefill_name)
        grp_main.add(name_row)

        tg_id_row = Adw.EntryRow(title="Feste Telegram-ID (optional, z. B. 123456789)")
        grp_main.add(tg_id_row)

        binding_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Bindung: Ungebundene Clubkarte (br_-Platzhalter)"),
            subtitle=GLib.markup_escape_text(
                "Ungebunden erstellt — erste Einlösung erfordert gültige Telegram-Anmeldung."
            ),
        )
        binding_pill = Gtk.Label(label="Ungebunden · TG-Pflicht", valign=Gtk.Align.CENTER)
        binding_pill.add_css_class("tp-pill")
        binding_pill.add_css_class("tp-pill-vip")
        binding_row.add_suffix(binding_pill)
        grp_main.add(binding_row)
        root_box.append(grp_main)

        grp_guard = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Schutz & Gültigkeit (optional)"),
            description=GLib.markup_escape_text(
                "0 bei Ablauf/Einlösungen = unbegrenzt gültig (abwärtskompatibel)."
            ),
        )

        sw_require_tg = Adw.SwitchRow(
            title=GLib.markup_escape_text("Telegram-Anmeldung bei erster Einlösung erzwingen"),
            subtitle=GLib.markup_escape_text(
                "Verhindert bei ungebundenen Karten den dauerhaften br_-Fallback (401 TELEGRAM_AUTH_REQUIRED)"
            ),
        )
        sw_require_tg.set_active(True)
        grp_guard.add(sw_require_tg)

        exp_days_row = Adw.SpinRow.new_with_range(0, 3650, 1)
        exp_days_row.set_title(GLib.markup_escape_text("Ablauf nach Tagen (0 = unbegrenzt)"))
        exp_days_row.set_subtitle(
            GLib.markup_escape_text("Bei Ablauf wird die Karte mit 410 CLUB_CARD_EXPIRED abgelehnt")
        )
        exp_days_row.set_value(0)
        grp_guard.add(exp_days_row)

        max_claims_row = Adw.SpinRow.new_with_range(0, 1000, 1)
        max_claims_row.set_title(GLib.markup_escape_text("Max. Einlösungen (0 = unbegrenzt)"))
        max_claims_row.set_subtitle(
            GLib.markup_escape_text("Begrenzt optional, wie oft die Karte insgesamt eingelöst werden darf")
        )
        max_claims_row.set_value(0)
        grp_guard.add(max_claims_row)
        root_box.append(grp_guard)

        status_lbl = Gtk.Label(label="", xalign=0.0, wrap=True)
        status_lbl.add_css_class("dim-label")
        root_box.append(status_lbl)

        btn_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_cancel = Gtk.Button(label="Abbrechen")
        btn_cancel.connect("clicked", lambda _b: dlg.close())
        btn_submit = Gtk.Button(label="Clubkarte erstellen & drucken")
        btn_submit.add_css_class("suggested-action")
        btn_bar.append(btn_cancel)
        btn_bar.append(btn_submit)
        root_box.append(btn_bar)

        def _update_binding_preview(*_args) -> None:
            raw_tg = tg_id_row.get_text().strip()
            for cls in ("tp-pill-active", "tp-pill-waiting", "tp-pill-vip", "tp-pill-revoked"):
                binding_pill.remove_css_class(cls)
            if raw_tg:
                if re.match(r"^\d{3,20}$", raw_tg):
                    binding_row.set_title(
                        GLib.markup_escape_text("Bindung: Fest an Telegram-ID gebunden")
                    )
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            f"Diese Clubkarte wird direkt an Telegram-ID {raw_tg} gebunden (kein br_-Platzhalter)."
                        )
                    )
                    binding_pill.set_text("Fest gebunden")
                    binding_pill.add_css_class("tp-pill-active")
                    sw_require_tg.set_sensitive(False)
                    status_lbl.set_text("")
                else:
                    binding_row.set_title(
                        GLib.markup_escape_text("Bindung: Ungültige Telegram-ID")
                    )
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Bitte nur Ziffern (3–20 Stellen) eingeben oder Feld für eine ungebundene Karte leer lassen."
                        )
                    )
                    binding_pill.set_text("Ungültige ID")
                    binding_pill.add_css_class("tp-pill-revoked")
                    sw_require_tg.set_sensitive(False)
            else:
                sw_require_tg.set_sensitive(True)
                req_tg = bool(sw_require_tg.get_active())
                binding_row.set_title(
                    GLib.markup_escape_text("Bindung: Ungebundene Clubkarte (br_-Platzhalter)")
                )
                if req_tg:
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Wird ungebunden erstellt — erste Einlösung erfordert gültige Telegram-Anmeldung (kein br_-Fallback)."
                        )
                    )
                    binding_pill.set_text("Ungebunden · TG-Pflicht")
                    binding_pill.add_css_class("tp-pill-vip")
                else:
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Wird ungebunden erstellt — ohne Telegram-Pflicht kann die Karte dauerhaft an einem br_-Konto bleiben."
                        )
                    )
                    binding_pill.set_text("Ungebunden")
                    binding_pill.add_css_class("tp-pill-waiting")
                status_lbl.set_text("")

        tg_id_row.connect("changed", _update_binding_preview)
        sw_require_tg.connect("notify::active", _update_binding_preview)
        _update_binding_preview()

        def _on_submit(_w: Gtk.Widget) -> None:
            name = name_row.get_text().strip()
            if not name:
                status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Bitte zuerst einen Namen für die VIP-Clubkarte eingeben (z. B. Oma).')}</span>"
                )
                return
            tg_val = tg_id_row.get_text().strip()
            if tg_val and not re.match(r"^\d{3,20}$", tg_val):
                status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Telegram-ID muss aus 3–20 Ziffern bestehen (oder leer lassen für ungebundene Karte).')}</span>"
                )
                return
            exp_days = max(0, min(3650, int(round(exp_days_row.get_value()))))
            max_claims = max(0, min(1000, int(round(max_claims_row.get_value()))))
            require_tg = (not tg_val) and bool(sw_require_tg.get_active())
            safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name).strip("_")[:24] or "vip"
            out_html = str(Path(vault_dir) / f"teleport-vip-clubkarte-{safe_slug}-{int(time.time())}.html")
            dlg.close()

            def task() -> Tuple[bool, str]:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "create-club-card",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--name", name,
                    "--tier", "leaf",
                    "--out", out_html,
                ]
                if tg_val:
                    argv.extend(["--tg-id", tg_val])
                if exp_days > 0:
                    argv.extend(["--expires-days", str(exp_days)])
                if max_claims > 0:
                    argv.extend(["--max-claims", str(max_claims)])
                if require_tg:
                    argv.append("--require-telegram")
                elif not tg_val:
                    argv.append("--allow-unbound-browser")
                if r2_url.startswith("https://"):
                    argv.extend(["--r2-url", r2_url])
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
                if rc != 0:
                    return False, translate_teleport_cli_error(
                        out,
                        "VIP-Clubkarte konnte nicht erstellt werden.",
                    )
                html_file = out_html
                try:
                    parsed = extract_json_object_from_output(out)
                    if parsed.get("html_file"):
                        html_file = str(parsed["html_file"])
                except Exception:
                    pass
                GLib.idle_add(self.vip_club_name_row.set_text, "")
                GLib.idle_add(self._open_file_in_browser, html_file)
                if tg_val:
                    bind_note = f"fest an Telegram-ID {tg_val} gebunden"
                elif require_tg:
                    bind_note = "ungebunden · Telegram-Pflicht bei Ersteinlösung"
                else:
                    bind_note = "ungebunden"
                return True, f"TelePort ★ VIP-Clubkarte für {name} erstellt ({bind_note}) & im Browser zum Drucken geöffnet!"

            self._run_background(
                "TelePort ★ VIP-Clubkarte erstellen",
                task,
                on_complete=lambda ok, _m: self._on_vip_list_club_cards() if ok else None,
            )

        btn_submit.connect("clicked", _on_submit)
        name_row.connect("entry-activated", _on_submit)
        tg_id_row.connect("entry-activated", _on_submit)

        sc.set_child(root_box)
        tb.set_content(sc)
        dlg.set_child(tb)
        dlg.present(self)

    def _on_vip_list_club_cards(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "list-club-cards",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "Clubkarten konnten nicht geladen werden."
            try:
                parsed = extract_json_object_from_output(out)
                cards = parsed.get("cards") or []
            except Exception:
                cards = []

            def _render() -> bool:
                for old in self._vip_club_rows:
                    try:
                        self.vip_club_exp.remove(old)
                    except Exception:
                        pass
                self._vip_club_rows.clear()
                if not cards:
                    r_empty = Adw.ActionRow(
                        title=GLib.markup_escape_text("Keine VIP-Clubkarten vorhanden"),
                        subtitle=GLib.markup_escape_text("Erstelle oben eine druckbare 85,6 × 54 mm Clubkarte."),
                    )
                    self.vip_club_exp.add_row(r_empty)
                    self._vip_club_rows.append(r_empty)
                    return False
                now_ms = int(time.time() * 1000)
                for card in cards[:40]:
                    if not isinstance(card, dict):
                        continue
                    cid = str(card.get("card_id") or "")
                    nm = str(card.get("name") or "VIP-Clubkarte")
                    st = str(card.get("status") or "active")
                    uh = str(card.get("user_hash") or "")
                    is_bound = bool(card.get("is_bound_account")) if "is_bound_account" in card else (
                        not bool(re.match(r"^br_[0-9a-f]{24,32}$", uh, re.IGNORECASE))
                    )
                    req_tg = bool(int(card.get("require_telegram") or 0))
                    exp_ms = int(card.get("expires_at_ms") or 0)
                    max_claims = int(card.get("max_claims") or 0)
                    claims_cnt = int(card.get("claims_count") or 0)
                    is_expired = st == "active" and exp_ms > 0 and exp_ms <= now_ms
                    can_print = bool(card.get("has_local_print_data"))

                    bind_txt = (
                        "Fest an Telegram gebunden"
                        if is_bound
                        else ("Ungebunden (TG-Pflicht)" if req_tg else "Ungebunden")
                    )
                    sub_parts = [f"Karten-ID: {cid}", bind_txt]
                    if exp_ms > 0:
                        exp_str = time.strftime("%d.%m.%Y", time.localtime(exp_ms / 1000.0))
                        sub_parts.append(f"{'Abgelaufen' if is_expired else 'Gültig bis'}: {exp_str}")
                    if max_claims > 0:
                        sub_parts.append(f"Einlösungen: {claims_cnt}/{max_claims}")

                    row = Adw.ActionRow(
                        title=GLib.markup_escape_text(f"TelePort ★ VIP-Clubkarte · {nm}"),
                        subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
                    )
                    sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                    if st != "active":
                        pill_txt, pill_cls = "Gesperrt", "tp-pill-revoked"
                    elif is_expired:
                        pill_txt, pill_cls = "Abgelaufen", "tp-pill-revoked"
                    else:
                        pill_txt, pill_cls = "★ Aktiv", "tp-pill-vip"
                    pill = Gtk.Label(label=pill_txt)
                    pill.add_css_class("tp-pill")
                    pill.add_css_class(pill_cls)
                    sfx.append(pill)
                    if st == "active":
                        if can_print and not is_expired:
                            b_prn = Gtk.Button(label="Drucken")
                            b_prn.connect("clicked", lambda _b, x=cid: self._on_vip_export_club_card_html(x))
                            sfx.append(b_prn)
                        b_rev = Gtk.Button(label="Karte sperren")
                        b_rev.add_css_class("destructive-action")
                        b_rev.connect("clicked", lambda _b, x=cid, n=nm: self._on_vip_revoke_club_card(x, n))
                        sfx.append(b_rev)
                    row.add_suffix(sfx)
                    self.vip_club_exp.add_row(row)
                    self._vip_club_rows.append(row)
                return False

            GLib.idle_add(_render)
            return True, f"{len(cards)} VIP-Clubkarte(n) geladen."

        self._run_background("VIP-Clubkarten laden", task)

    def _on_vip_export_club_card_html(self, card_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "export-club-card-html",
                    "--vault-dir", vault_dir,
                    "--card-id", card_id,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "Clubkarte konnte nicht exportiert werden."
            out_file = ""
            try:
                parsed = extract_json_object_from_output(out)
                out_file = str(parsed.get("out_file") or "")
            except Exception:
                pass
            if out_file:
                GLib.idle_add(self._open_file_in_browser, out_file)
            return True, "Druckansicht der ★ VIP-Clubkarte (85,6 × 54 mm) geöffnet!"

        self._run_background("VIP-Clubkarte exportieren", task)

    def _on_vip_revoke_club_card(self, card_id: str, holder_name: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-club-card",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                        "--card-id", card_id,
                    ],
                    repo_dir,
                    log_output=False,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Clubkarte konnte nicht gesperrt werden.")
                return True, f"VIP-Clubkarte {card_id} ({holder_name}) sofort gesperrt!"

            self._run_background(
                "VIP-Clubkarte sperren",
                task,
                on_complete=lambda ok, _m: self._on_vip_list_club_cards() if ok else None,
            )

        self._confirm_action(
            "VIP-Clubkarte sofort sperren?",
            f"Die Karte {card_id} ({holder_name}) inkl. Ersatz-Code wird unwiderruflich gesperrt und kann ab sofort nicht mehr gescannt werden.",
            "Ja, Karte sperren",
            _do,
        )

    def _on_admin_rotate_keyring_epoch(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def _do_rotate() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "rotate-keyring-epoch",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                    ],
                    repo_dir,
                    log_output=False,
                )
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if rc != 0:
                    return False, translate_teleport_cli_error(
                        out,
                        "Schlüsselbund-Rotation fehlgeschlagen — siehe Details.",
                    )
                next_ver = ""
                try:
                    parsed = extract_json_object_from_output(out)
                    if parsed.get("active_app_key_version"):
                        next_ver = f" v{parsed.get('active_app_key_version')}"
                except Exception:
                    pass
                return True, f"Schlüsselbund-Epoche{next_ver} aktiv (0 D1-Zeilen neu verschlüsselt)! Bitte neues Tresor-Backup anlegen."

            self._run_background("Schlüsselbund-Epoche rotieren", task)

        self._confirm_action(
            "Neue Schlüsselbund-Epoche (v+1) aktivieren?",
            "Fügt eine neue App-Schlüssel-Version v(N+1) hinzu, ohne bestehende Katalogzeilen neu zu verschlüsseln. Alle bisherigen Schlüssel bleiben im lokalen keyring-history.json erhalten.",
            "Ja, Epoche rotieren",
            _do_rotate,
        )

    def _on_admin_init_escrow_key(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "init-escrow-key",
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Treuhänder-Schlüssel konnte nicht erstellt werden.")
            created = False
            pub_short = ""
            try:
                parsed = extract_json_object_from_output(out)
                created = bool(parsed.get("created"))
                pub_short = str(parsed.get("admin_escrow_x25519_pubkey") or "")[:18]
            except Exception:
                pass
            GLib.idle_add(self._refresh_autofill_status)
            if created:
                return True, f"Treuhänder-Schlüssel (X25519) neu angelegt ({pub_short}…) — bitte Tresor-Backup aktualisieren!"
            return True, f"Treuhänder-Schlüssel bereits vorhanden & geprüft ({pub_short}…)."

        self._run_background("Treuhänder-Schlüssel initialisieren", task)
