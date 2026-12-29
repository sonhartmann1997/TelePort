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
    compute_user_hash_local,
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

    def _effective_r2_public_url(self) -> str:
        raw = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
        if raw:
            return raw
        return str((getattr(self, "cfg", None) or {}).get("r2_snapshot_public_url") or "").strip()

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
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ deine Server-Adresse eintragen.")
            return

        dlg = Adw.Dialog(title="Neue Einladung erstellen", content_width=600, content_height=700)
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

        # --- Phase 1: Formular (Name + Zeit-Presets & optionale Gerätestufe) ---
        form_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        grp_form = Adw.PreferencesGroup(
            title="Wen möchtest du einladen?",
            description="Der Name wird vor dem Speichern verschlüsselt.",
        )
        name_row = Adw.EntryRow(title="Name (z. B. Oma)")
        if prefill_name:
            name_row.set_text(prefill_name)
        grp_form.add(name_row)

        role_row = Adw.ActionRow(title="Zugangsart", subtitle="Direkter Zugang mit schnellem Katalog &amp; Schutzschild")
        vip_badge = Gtk.Label(label="VIP", valign=Gtk.Align.CENTER)
        vip_badge.add_css_class("tp-pill")
        vip_badge.add_css_class("tp-pill-vip")
        role_row.add_suffix(vip_badge)
        grp_form.add(role_row)

        exp_hours_row = Adw.SpinRow.new_with_range(1, 168, 1)
        exp_hours_row.set_title("Gültigkeit in Stunden (1–168 Std.)")
        exp_hours_row.set_subtitle("Standard: 72 Stunden — danach verfällt der ungenutzte Einladungslink automatisch")
        exp_hours_row.set_value(72)
        grp_form.add(exp_hours_row)

        preset_row = Adw.ActionRow(
            title="Schnellwahl Gültigkeit",
            subtitle="Setzt die Gültigkeit mit 1 Klick",
        )
        preset_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        for p_lbl, p_hours in (("24 Std.", 24), ("72 Std.", 72), ("7 Tage", 168)):
            pb = Gtk.Button(label=p_lbl)
            pb.add_css_class("flat")
            pb.connect("clicked", lambda _b, h=p_hours: exp_hours_row.set_value(h))
            preset_box.append(pb)
        preset_row.add_suffix(preset_box)
        grp_form.add(preset_row)

        exp_adv = Adw.ExpanderRow(
            title="Erweitert",
            subtitle="Standard: Neues Konto · Sicheres Abspielgerät · Rettungsschlüssel aktiv",
        )
        existing_acct_choices: List[Tuple[str, str]] = [("", "")]

        target_acct_combo = Adw.ComboRow(
            title="Konto-Zuordnung",
            subtitle="Optional: Einladung direkt für ein bestehendes Konto (z. B. Zweitgerät / neues Handy) ausstellen",
        )

        def _populate_target_acct_combo(keep_selected_uh: str = "") -> None:
            want_uh = keep_selected_uh or preselect_uh
            choices: List[Tuple[str, str]] = [("", "")]
            labels: List[str] = ["Neues Konto automatisch anlegen"]
            sel_idx = 0
            try:
                contacts_map = load_admin_contacts_0600(vault_dir)
                dir_cached = getattr(self, "_last_directory_data", None) or {}
                for u_entry in (dir_cached.get("users") or []):
                    if not isinstance(u_entry, dict) or u_entry.get("status") != "active":
                        continue
                    uh_val = str(u_entry.get("user_hash") or "").strip()
                    if not uh_val:
                        continue
                    if is_orphan_br_placeholder(u_entry) and uh_val != want_uh:
                        continue
                    c_name = str((contacts_map.get(uh_val) or {}).get("label") or u_entry.get("local_label") or uh_val[:12])
                    act_cnt = len([d for d in (u_entry.get("devices") or []) if isinstance(d, dict) and not d.get("is_revoked")])
                    if str(u_entry.get("role") or "") == "admin":
                        r_tag = "Admin"
                    elif bool(u_entry.get("is_vip")):
                        r_tag = "VIP"
                    else:
                        r_tag = "Mitglied"
                    choices.append((uh_val, c_name))
                    labels.append(f"{r_tag} · {c_name} ({act_cnt}/4 Geräte)")
                    if want_uh and uh_val == want_uh:
                        sel_idx = len(choices) - 1
                if want_uh and sel_idx == 0:
                    fb_name = prefill_name or want_uh[:12]
                    choices.append((want_uh, fb_name))
                    labels.append(f"Zielkonto · {fb_name}")
                    sel_idx = len(choices) - 1
            except Exception:
                pass
            existing_acct_choices[:] = choices
            target_acct_combo.set_model(Gtk.StringList.new(labels))
            target_acct_combo.set_selected(sel_idx)

        _populate_target_acct_combo(preselect_uh)

        if not getattr(self, "_last_directory_data", None) and (Path(vault_dir) / "admin_ed25519_private.key").is_file():
            def _lazy_load_dir() -> None:
                try:
                    rc_d, out_d = self._exec_quiet_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                        repo_dir,
                        timeout=25,
                    )
                    if rc_d != 0:
                        return
                    parsed_d = extract_json_object_from_output(out_d)
                    if not isinstance(parsed_d, dict):
                        return

                    def _apply_lazy() -> bool:
                        self._render_loaded_users_ui(parsed_d)
                        if not poll_state["closed"]:
                            cur_idx = int(target_acct_combo.get_selected())
                            cur_uh = (
                                existing_acct_choices[cur_idx][0]
                                if 0 <= cur_idx < len(existing_acct_choices)
                                else ""
                            )
                            _populate_target_acct_combo(cur_uh or preselect_uh)
                        return False

                    GLib.idle_add(_apply_lazy)
                except Exception:
                    pass

            threading.Thread(target=_lazy_load_dir, daemon=True).start()

        def _on_target_acct_changed(*_a) -> None:
            idx_sel = int(target_acct_combo.get_selected())
            if 0 < idx_sel < len(existing_acct_choices) and not name_row.get_text().strip():
                _, suggested_name = existing_acct_choices[idx_sel]
                if suggested_name:
                    name_row.set_text(suggested_name)

        target_acct_combo.connect("notify::selected", _on_target_acct_changed)
        exp_adv.add_row(target_acct_combo)

        sw_trusted = Adw.SwitchRow(
            title="Hauptgerät (darf weitere Geräte koppeln)",
            subtitle="Standard AUS — sicheres Abspielgerät (ideal für TV, Fire TV &amp; Freunde)",
        )
        sw_trusted.set_active(bool(preselect_trusted))
        exp_adv.add_row(sw_trusted)
        if preselect_uh or preselect_trusted:
            exp_adv.set_expanded(True)

        sw_escrow = Adw.SwitchRow(
            title="Rettungsschlüssel (Merkliste bei Verlust wiederherstellen)",
            subtitle="Standard AN — Rettungsschlüssel wird automatisch im Tresor angelegt",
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
        btn_create = Gtk.Button(label="Einladung erstellen")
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

        session_note_lbl = Gtk.Label(
            label="Hinweis: Einladungslink & Zugangscode sind nur in dieser Sitzung sichtbar.",
            xalign=0.0,
            wrap=True,
        )
        session_note_lbl.add_css_class("dim-label")
        session_note_lbl.add_css_class("caption")
        share_box.append(session_note_lbl)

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

        def _jump_to_step2(_b: Gtk.Button) -> None:
            dlg.close()
            self._go_to_step("cloudflare")

        def _make_dlg_copy_row(
            title: str, key: str, toast_ok: str, *, with_step2_btn: bool = False
        ) -> Tuple[Adw.ActionRow, Gtk.Button, Optional[Gtk.Button]]:
            r = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="—")
            sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)
            step2_btn: Optional[Gtk.Button] = None
            if with_step2_btn:
                step2_btn = Gtk.Button(label="Server & Bot öffnen", valign=Gtk.Align.CENTER)
                step2_btn.add_css_class("flat")
                step2_btn.set_tooltip_text("Einrichtung: Server & Bot öffnen, um den Telegram Bot-Namen zu ergänzen")
                step2_btn.set_visible(False)
                step2_btn.connect("clicked", _jump_to_step2)
                sfx.append(step2_btn)
            b = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b.add_css_class("flat")
            b.set_tooltip_text(f"{title} kopieren")
            b.connect(
                "clicked",
                lambda _b, k=key, tm=toast_ok: (
                    self._copy_text_to_clipboard(share_payload.get(k, ""), tm)
                    if share_payload.get(k, "")
                    else self.show_toast("Link aktuell nicht verfügbar.")
                ),
            )
            sfx.append(b)
            r.add_suffix(sfx)
            grp_copy.add(r)
            return r, b, step2_btn

        dlg_magic_row, dlg_magic_btn, _ = _make_dlg_copy_row(
            "Reiner 1-Klick-Zauberlink", "magic", "1-Klick-Zauberlink kopiert!"
        )
        dlg_code_row, dlg_code_btn, _ = _make_dlg_copy_row(
            "Reiner Zugangscode", "code", "Zugangscode kopiert!"
        )
        dlg_tma_row, dlg_tma_btn, dlg_tma_step2_btn = _make_dlg_copy_row(
            "Telegram Mini-App-Link", "tma", "Telegram Mini-App-Link kopiert!", with_step2_btn=True
        )
        dlg_bot_row, dlg_bot_btn, dlg_bot_step2_btn = _make_dlg_copy_row(
            "Telegram Bot-Chat-Link (Bot-Versand / Start)", "bot", "Telegram Bot-Chat-Link kopiert!", with_step2_btn=True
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
                rc, out = self._exec_sync_host(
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
                        last_inv_id = str((getattr(self, "_last_vip_invite", {}) or {}).get("invite_id") or "")
                        if inv_id and inv_id == last_inv_id:
                            self._clear_last_vip_invite_in_cockpit()
                        self.show_toast("Einladung sofort abgebrochen und gesperrt!")
                        _refresh_vip_list_if_idle()
                    else:
                        btn_panic.set_sensitive(True)
                        self.show_toast(translate_teleport_cli_error(out, "Abbrechen fehlgeschlagen."))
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
                            live_status_pill.set_text("Verbunden ✓")
                            live_status_pill.add_css_class("tp-pill-active")
                            btn_panic.set_sensitive(False)
                            _stop_poll()
                            self.show_toast("Einladung erfolgreich eingelöst!")
                            self._render_vip_invites_ui(invites)
                            self._refresh_admin_stats_quiet_async()
                            if not self.running_task:
                                self._on_admin_list_devices()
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
            form_status_lbl.set_text("Verschlüssele Willkommenspaket…")
            tier = "trusted" if sw_trusted.get_active() else "leaf"
            use_escrow = sw_escrow.get_active()
            exp_hours = max(1, min(168, int(round(exp_hours_row.get_value()))))
            sel_acct_idx = int(target_acct_combo.get_selected())
            selected_target_uh = (
                existing_acct_choices[sel_acct_idx][0]
                if 0 < sel_acct_idx < len(existing_acct_choices)
                else ""
            )
            r2_url = self._effective_r2_public_url()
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
                elif tier == "trusted":
                    argv.append("--allow-new-unbound-account")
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
                        err_msg = translate_teleport_cli_error(
                            out,
                            "Erstellen fehlgeschlagen — prüfe Verbindung & Schlüssel.",
                        )
                        form_status_lbl.set_markup(
                            f"<span color='#e05d5d'>{GLib.markup_escape_text(err_msg)}</span>"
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
                        GLib.markup_escape_text(_short_sub(tma_link, "Noch kein Telegram Bot-Name hinterlegt"))
                    )
                    dlg_tma_btn.set_sensitive(bool(tma_link))
                    if dlg_tma_step2_btn is not None:
                        dlg_tma_step2_btn.set_visible(not bool(tma_link))
                    dlg_bot_row.set_subtitle(
                        GLib.markup_escape_text(_short_sub(bot_link, "Noch kein Telegram Bot-Name hinterlegt"))
                    )
                    dlg_bot_btn.set_sensitive(bool(bot_link))
                    if dlg_bot_step2_btn is not None:
                        dlg_bot_step2_btn.set_visible(not bool(bot_link))

                    share_title_lbl.set_markup(
                        f"<b>{GLib.markup_escape_text(f'Einladung für {vip_name} ist bereit')}</b>"
                    )
                    code_hint_lbl.set_text(
                        f"Einladungs-ID: {inv_id} · Gültig: {exp_hours} Std. · Ersatz-Code: {copyable_code}"
                    )

                    # Für diese Sitzung im Cockpit für späteres Kopieren / QR hinterlegen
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

                    # Render crisp vector QR for magic link via shared helper
                    child = qr_holder.get_first_child()
                    while child is not None:
                        nxt = child.get_next_sibling()
                        qr_holder.remove(child)
                        child = nxt
                    qr_widget = self._build_qr_widget(magic_link, 196)
                    if qr_widget is not None:
                        qr_holder.append(qr_widget)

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

    def _resolve_contact_label_for_hash(self, user_hash: str, contacts_map: Dict[str, dict]) -> str:
        if not user_hash:
            return ""
        c_entry = contacts_map.get(user_hash) or {}
        lbl = str(c_entry.get("label") or "").strip()
        if lbl:
            return lbl
        dir_data = getattr(self, "_last_directory_data", None) or {}
        for u in (dir_data.get("users") or []):
            if isinstance(u, dict) and str(u.get("user_hash") or "") == user_hash:
                u_lbl = str(u.get("local_label") or "").strip()
                if u_lbl:
                    return u_lbl
        tg_id = str(c_entry.get("tg_id") or "").strip()
        if tg_id:
            return f"TG-ID {tg_id}"
        return f"{user_hash[:12]}…"

    def _render_vip_invites_ui(self, invites: List[dict]) -> bool:
        self._last_vip_invites_data = list(invites)
        if hasattr(self, "_adm_exp_loaded"):
            self._adm_exp_loaded["vip_invites"] = True
        for old in self._vip_invites_rows:
            try:
                self.vip_invites_exp.remove(old)
            except Exception:
                pass
        self._vip_invites_rows.clear()
        vault_dir = self.vault_dir_row.get_text().strip()
        contacts_map = load_admin_contacts_0600(vault_dir)
        now_ms = int(time.time() * 1000)

        open_cnt = sum(
            1
            for inv in invites
            if isinstance(inv, dict)
            and str(inv.get("status") or "pending") in ("pending", "claimed_lock")
            and not (int(inv.get("expires_at_ms") or 0) > 0 and int(inv.get("expires_at_ms") or 0) <= now_ms)
        )
        self.vip_invites_exp.set_subtitle(
            GLib.markup_escape_text(f"{open_cnt} offen · {len(invites)} Einladung(en) gesamt")
        )

        if not invites:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Einladungen vorhanden"),
                subtitle=GLib.markup_escape_text("Klicke oben auf „Neue Einladung erstellen“."),
            )
            self.vip_invites_exp.add_row(r_empty)
            self._vip_invites_rows.append(r_empty)
            return False

        status_map = {
            "pending": ("Wartet…", "tp-pill-waiting"),
            "claimed_lock": ("Läuft…", "tp-pill-waiting"),
            "completed": ("Verbunden ✓", "tp-pill-active"),
            "revoked": ("Abgebrochen", "tp-pill-revoked"),
        }
        for inv in invites[:40]:
            if not isinstance(inv, dict):
                continue
            iid = str(inv.get("invite_id") or "")
            nm = str(inv.get("name") or "Einladung")
            st = str(inv.get("status") or "pending")
            tier = str(inv.get("device_tier") or "leaf").strip().lower()
            exp_ms = int(inv.get("expires_at_ms") or 0)
            target_uh = str(inv.get("target_user_hash") or "").strip()
            is_expired = st in ("pending", "claimed_lock") and exp_ms > 0 and exp_ms <= now_ms

            if is_expired:
                st_lbl, st_cls = "Abgelaufen", "tp-pill-revoked"
            else:
                st_lbl, st_cls = status_map.get(st, (st, "tp-pill-neutral"))

            plat_hint = str(inv.get("platform") or ("web" if tier == "trusted" else "android_tv"))
            plat_icon, plat_lbl = platform_icon_and_label(plat_hint)
            tier_txt = f"Hauptgerät ({plat_lbl})" if tier == "trusted" else f"Abspielgerät ({plat_lbl})"
            target_txt = (
                f"Zielkonto: {self._resolve_contact_label_for_hash(target_uh, contacts_map)}"
                if target_uh
                else "Neues Konto"
            )
            sub_parts = [f"ID: {iid}", tier_txt, target_txt]
            if exp_ms > 0:
                exp_str = time.strftime("%d.%m.%Y %H:%M", time.localtime(exp_ms / 1000.0))
                sub_parts.append(f"Abgelaufen ({exp_str})" if is_expired else f"Gültig bis {exp_str}")

            row = Adw.ActionRow(
                title=GLib.markup_escape_text(nm),
                subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
            )
            p_img = Gtk.Image.new_from_icon_name(plat_icon)
            p_img.set_tooltip_text(tier_txt)
            row.add_prefix(p_img)

            sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
            pill = Gtk.Label(label=st_lbl)
            pill.add_css_class("tp-pill")
            pill.add_css_class(st_cls)
            sfx.append(pill)
            if st in ("pending", "claimed_lock") and not is_expired:
                b_rev = Gtk.Button(label="Abbrechen")
                b_rev.add_css_class("destructive-action")
                b_rev.connect("clicked", lambda _b, x=iid, n=nm: self._on_vip_revoke_invite(x, n))
                sfx.append(b_rev)
            row.add_suffix(sfx)
            self.vip_invites_exp.add_row(row)
            self._vip_invites_rows.append(row)

        if len(invites) > 40:
            r_more = Adw.ActionRow(
                title=GLib.markup_escape_text(f"Weitere {len(invites) - 40} Einladung(en) nicht angezeigt"),
                subtitle=GLib.markup_escape_text(
                    f"Aus Übersichtsgründen werden die neuesten 40 von {len(invites)} Einträgen gezeigt."
                ),
            )
            r_more.add_prefix(Gtk.Image.new_from_icon_name("dialog-information-symbolic"))
            self.vip_invites_exp.add_row(r_more)
            self._vip_invites_rows.append(r_more)
        return False

    def _on_vip_list_invites(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ deine Server-Adresse eintragen.")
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
                return False, translate_teleport_cli_error(out, "Einladungen konnten nicht geladen werden.")
            try:
                parsed = extract_json_object_from_output(out)
                invites = parsed.get("invites") or []
            except Exception:
                invites = []
            GLib.idle_add(self._render_vip_invites_ui, invites)
            return True, f"{len(invites)} Einladung(en) geladen."

        self._run_background("Einladungen laden", task)

    def _on_vip_revoke_invite(self, invite_id: str, invite_name: str = "") -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        who = f" für „{invite_name}“" if invite_name else ""

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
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
                    return False, translate_teleport_cli_error(
                        out, "Einladung konnte nicht abgebrochen werden."
                    )
                last_inv_id = str((getattr(self, "_last_vip_invite", {}) or {}).get("invite_id") or "")
                if invite_id and invite_id == last_inv_id:
                    GLib.idle_add(self._clear_last_vip_invite_in_cockpit)
                return True, f"Einladung {invite_id} sofort abgebrochen!"

            self._run_background(
                "Einladung abbrechen",
                task,
                on_complete=lambda ok, _m: self._on_vip_list_invites() if ok else None,
            )

        self._confirm_action(
            "Einladung sofort abbrechen?",
            f"Die Einladung {invite_id}{who} wird dauerhaft gesperrt und kann ab sofort nicht mehr eingelöst werden.",
            "Ja, abbrechen",
            _do,
        )

    def _clear_live_pairing_card(self) -> None:
        self._active_live_pairing_ticket = None
        self._live_pairing_replace_devices = []
        self._live_pairing_last_user_uh = None
        if hasattr(self, "vip_live_name_row"):
            self.vip_live_name_row.set_text("")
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
            tier_tag = "Hauptgerät" if tier_raw == "trusted" else "Abspielgerät"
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

        if hasattr(self, "vip_live_escrow_chk") and user_changed:
            want_escrow_default = bool(target_uh and act_dev_choices)
            if self.vip_live_escrow_chk.get_active() != want_escrow_default:
                self.vip_live_escrow_chk.set_active(want_escrow_default)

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
                "Hinweis: Dieses Konto hat bereits aktive Geräte. Ohne Rettungsschlüssel erhält das neue Gerät "
                "eine eigene Merkliste — für gemeinsame Merkliste & ‚Weiter schauen‘ bitte den "
                "Rettungsschlüssel aktivieren oder per 8-stelligem Code aus der App koppeln."
            )
            self.vip_live_escrow_hint_lbl.set_markup(
                f"<span alpha='85%'>{GLib.markup_escape_text(hint_txt)}</span>"
            )
            self.vip_live_escrow_hint_lbl.set_visible(True)
        else:
            self.vip_live_escrow_hint_lbl.set_visible(False)

    def _populate_live_pairing_user_choices(self, vault_dir: str, ticket_target_uh: str) -> None:
        """Populates the target account combo & named device list from _last_directory_data."""
        self._live_pairing_target_choices = [("", [], "Neues Konto automatisch anlegen")]
        labels = ["Neues Konto automatisch anlegen"]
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
            if str(u.get("role") or "") == "admin":
                role_tag = "Admin"
            elif bool(u.get("is_vip")):
                role_tag = "VIP"
            else:
                role_tag = "Mitglied"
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

    def _on_vip_lookup_live_pairing(self, _widget: Gtk.Widget) -> None:
        code6 = self.vip_live_code_row.get_text().strip().replace(" ", "").replace("-", "")
        if not re.match(r"^\d{6}$", code6):
            self.show_toast("Bitte genau 6 Ziffern eingeben (z. B. 482913).")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ deine Server-Adresse eintragen.")
            return

        def task() -> Tuple[bool, str]:
            # Refresh directory if missing or stale (>90s) so 4-device swap picker always knows active devices
            dir_age = time.monotonic() - float(getattr(self, "_last_directory_loaded_mono", 0.0) or 0.0)
            if not getattr(self, "_last_directory_data", None) or dir_age > 90.0:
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
                dev_name = str(ticket.get("device_name") or "").strip()
                dev_name_disp = dev_name or "Unbekanntes Gerät"
                plat = str(ticket.get("platform") or "web").strip().lower()
                _, plat_lbl = platform_icon_and_label(plat)
                status_str = str(ticket.get("status") or "waiting")
                ticket_target_uh = str(ticket.get("target_user_hash") or "").strip()
                req_tier = str(ticket.get("device_tier") or "leaf").strip().lower()
                acct_hint = " · Angemeldetes Konto erkannt ✓" if ticket_target_uh else ""
                self.vip_live_dev_lbl.set_markup(
                    f"<b>{GLib.markup_escape_text(f'Gerät: {dev_name_disp}')}</b>  "
                    f"<span alpha='75%'>{GLib.markup_escape_text(f'({plat_lbl} · Code {code6} · Signatur geprüft ✓{acct_hint})')}</span>"
                )
                sas_display = str(sas3.get("display") or "—")
                self.vip_live_sas_lbl.set_markup(GLib.markup_escape_text(sas_display))
                if hasattr(self, "vip_live_name_row"):
                    self.vip_live_name_row.set_text(dev_name)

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
        r2_url = self._effective_r2_public_url()
        custom_name = self.vip_live_name_row.get_text().strip() if hasattr(self, "vip_live_name_row") else ""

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
            self.show_toast("Für die Wiederherstellung per Rettungsschlüssel bitte oben ein bestehendes Konto wählen.")
            return

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "approve-live-pairing",
                "--worker-url", worker_url,
                "--vault-dir", vault_dir,
                "--ticket-code", code6,
                "--tier", effective_tier,
            ]
            if custom_name:
                argv.extend(["--name", custom_name])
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
            GLib.idle_add(self._refresh_admin_stats_quiet_async)
            tier_txt = " (als Hauptgerät)" if effective_tier == "trusted" else " (als Abspielgerät)"
            swap_txt = f" (ersetzt: {selected_replace_lbl.split(' (')[0]})" if (replace_old and selected_replace_lbl) else ""
            extra = " (inkl. Merkliste aus Rettungsschlüssel)" if restore_escrow else ""
            return True, f"Gerät erfolgreich freigegeben{tier_txt}{swap_txt}{extra}!"

        self._run_background("Gerät freigeben", task)

    def _present_club_card_created_dialog(
        self,
        holder_name: str,
        card_id: str,
        fallback_code_full: str,
        qr_fragment_url: str,
        html_file: str,
        bind_note: str,
    ) -> bool:
        dlg = Adw.Dialog(
            title=f"TelePort Clubkarte für {holder_name}",
            content_width=560,
            content_height=540,
        )
        tb = Adw.ToolbarView()
        tb.add_top_bar(Adw.HeaderBar())
        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        hdr = Gtk.Label(xalign=0.0, wrap=True)
        hdr.set_markup(
            f"<b>{GLib.markup_escape_text(f'TelePort Clubkarte für {holder_name} erstellt')}</b>\n"
            f"<span alpha='75%'>{GLib.markup_escape_text(f'Karten-ID: {card_id} · {bind_note}')}</span>"
        )
        box.append(hdr)

        warn_lbl = Gtk.Label(xalign=0.0, wrap=True)
        warn_lbl.add_css_class("warning")
        warn_lbl.set_markup(
            f"<b>{GLib.markup_escape_text('Sicherheitshinweis:')}</b> "
            f"{GLib.markup_escape_text('Die erzeugte HTML-Druckdatei enthält den Klartext-Zugang — bitte die HTML-Datei nach dem Drucken löschen. Code & Link sind nur in diesem Einmal-Dialog direkt kopierbar.')}"
        )
        box.append(warn_lbl)

        grp = Adw.PreferencesGroup(title="Einmal-Zugangsdaten direkt kopieren")
        for r_title, r_val, r_toast in (
            ("Ersatz-Code ohne Kamera (komplett)", fallback_code_full, "Kompletter Ersatz-Code (TPCARD1:...) kopiert!"),
            ("QR-Einlöse-Link", qr_fragment_url, "QR-Einlöse-Link kopiert!"),
        ):
            preview = (f"{r_val[:58]}…" if len(r_val) > 58 else r_val) if r_val else "Nicht verfügbar"
            row = Adw.ActionRow(
                title=GLib.markup_escape_text(r_title),
                subtitle=GLib.markup_escape_text(preview),
            )
            b_cp = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b_cp.add_css_class("flat")
            b_cp.set_sensitive(bool(r_val))
            b_cp.set_tooltip_text(f"{r_title} kopieren")
            b_cp.connect("clicked", lambda _b, v=r_val, tm=r_toast: self._copy_text_to_clipboard(v, tm))
            row.add_suffix(b_cp)
            grp.add(row)

        if html_file:
            r_html = Adw.ActionRow(
                title=GLib.markup_escape_text("Druckdatei (85,6 × 54 mm HTML/SVG)"),
                subtitle=GLib.markup_escape_text(Path(html_file).name),
            )
            b_open = Gtk.Button(label="Im Browser öffnen", valign=Gtk.Align.CENTER)
            b_open.connect("clicked", lambda _b, fp=html_file: self._open_file_in_browser(fp))
            r_html.add_suffix(b_open)
            grp.add(r_html)
        box.append(grp)

        btn_done = Gtk.Button(label="Schließen", halign=Gtk.Align.END)
        btn_done.add_css_class("suggested-action")
        btn_done.connect("clicked", lambda _b: dlg.close())
        box.append(btn_done)

        sc.set_child(box)
        tb.set_content(sc)
        dlg.set_child(tb)
        dlg.present(self)
        return False

    def _on_vip_create_club_card(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ deine Server-Adresse eintragen.")
            return

        r2_url = self._effective_r2_public_url()

        dlg = Adw.Dialog(title="Neue TelePort Clubkarte erstellen", content_width=600, content_height=680)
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

        # Kontakte-Dropdown aus admin-contacts.json + ADMIN_IDS + Verzeichnis
        contact_choices: List[Tuple[str, str]] = [("", "")]
        contact_labels: List[str] = ["— Manuell eingeben —"]
        seen_tg: set = set()
        contacts_map = load_admin_contacts_0600(vault_dir)
        for uh_k, c_obj in contacts_map.items():
            if not isinstance(c_obj, dict):
                continue
            c_tg = str(c_obj.get("tg_id") or "").strip()
            c_lbl = str(c_obj.get("label") or "").strip()
            if c_tg and re.match(r"^\d{3,20}$", c_tg) and c_tg not in seen_tg:
                seen_tg.add(c_tg)
                disp = f"{c_lbl} (TG-ID {c_tg})" if c_lbl else f"TG-ID {c_tg}"
                contact_choices.append((c_tg, c_lbl or f"VIP {c_tg[-4:]}"))
                contact_labels.append(disp)
        raw_admins_cfg = (
            self.admin_ids_row.get_text().strip()
            if hasattr(self, "admin_ids_row")
            else str(self.cfg.get("admin_ids") or "").strip()
        )
        admin_id_list = [x.strip() for x in raw_admins_cfg.split(",") if re.match(r"^\d{3,20}$", x.strip())]
        for aid in admin_id_list:
            if aid not in seen_tg:
                seen_tg.add(aid)
                auh = compute_user_hash_local(vault_dir, aid) or ""
                albl = str((contacts_map.get(auh) or {}).get("label") or "Mein Admin-Konto")
                contact_choices.append((aid, albl))
                contact_labels.append(f"Admin · {albl} (TG-ID {aid})")

        contact_combo = Adw.ComboRow(
            title=GLib.markup_escape_text("Aus Kontakten übernehmen (optional)"),
            subtitle=GLib.markup_escape_text("Übernimmt Name & feste Telegram-ID aus deinem lokalen Adressbuch"),
        )
        contact_combo.set_model(Gtk.StringList.new(contact_labels))
        grp_main.add(contact_combo)

        name_row = Adw.EntryRow(title="Name auf der Clubkarte (z. B. Oma)")
        grp_main.add(name_row)

        tg_id_row = Adw.EntryRow(title="Feste Telegram-ID (optional, z. B. 123456789)")
        btn_my_admin = Gtk.Button(label="Mein Admin-Konto", valign=Gtk.Align.CENTER)
        btn_my_admin.add_css_class("flat")
        btn_my_admin.set_tooltip_text("Füllt deine eigene Admin Telegram-ID ein")

        def _fill_admin_id(chosen_aid: str) -> None:
            tg_id_row.set_text(chosen_aid)
            if not name_row.get_text().strip():
                auh = compute_user_hash_local(vault_dir, chosen_aid) or ""
                albl = str((contacts_map.get(auh) or {}).get("label") or "").strip()
                name_row.set_text(albl or "Mein Admin-Konto")

        def _on_pick_my_admin(_b: Gtk.Button) -> None:
            if not admin_id_list:
                dlg.close()
                self.show_toast("Keine Admin Telegram-ID hinterlegt — öffne „Einrichtung: Server & Bot“.")
                self._go_to_step("cloudflare")
                return
            if len(admin_id_list) == 1:
                _fill_admin_id(admin_id_list[0])
                return
            self._choose_admin_id_dialog(admin_id_list, _fill_admin_id)

        btn_my_admin.connect("clicked", _on_pick_my_admin)
        tg_id_row.add_suffix(btn_my_admin)
        grp_main.add(tg_id_row)

        def _on_contact_combo_changed(*_a) -> None:
            idx = int(contact_combo.get_selected())
            if 0 < idx < len(contact_choices):
                sel_tg, sel_nm = contact_choices[idx]
                if sel_tg:
                    tg_id_row.set_text(sel_tg)
                if sel_nm:
                    name_row.set_text(sel_nm)

        contact_combo.connect("notify::selected", _on_contact_combo_changed)

        binding_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Bindung: Ohne Telegram (Abspielgerät / Browser-Konto)"),
            subtitle=GLib.markup_escape_text(
                "Freunde können diese Clubkarte direkt ohne Telegram-Konto einlösen (Zero-Knowledge Passwort-Login im Browser verfügbar)."
            ),
        )
        binding_pill = Gtk.Label(label="Ohne Telegram", valign=Gtk.Align.CENTER)
        binding_pill.add_css_class("tp-pill")
        binding_pill.add_css_class("tp-pill-vip")
        binding_row.add_suffix(binding_pill)
        grp_main.add(binding_row)
        root_box.append(grp_main)

        grp_guard = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Schutz & Gültigkeit (optional)"),
            description=GLib.markup_escape_text(
                "0 bei Ablauf/Einlösungen = unbegrenzt gültig. Nur das erste Admin-Konto benötigt Telegram (zum direkten Abspielen wird später Telegram oder Haushalts-LAN benötigt)."
            ),
        )

        card_preset_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Empfohlene Vorlage wählen"),
            subtitle=GLib.markup_escape_text("Stellt Schutz, Zweitgerät-Kopplung & Laufzeit sinnvoll ein"),
        )
        card_preset_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_preset_personal = Gtk.Button(label="Persönlich (1× Trusted)")
        btn_preset_personal.add_css_class("suggested-action")
        btn_preset_shared = Gtk.Button(label="Geteilt (Leaf · 90T)")
        card_preset_box.append(btn_preset_personal)
        card_preset_box.append(btn_preset_shared)
        card_preset_row.add_suffix(card_preset_box)
        grp_guard.add(card_preset_row)

        sw_require_tg = Adw.SwitchRow(
            title=GLib.markup_escape_text("Telegram-Pflicht bei Ersteinlösung"),
            subtitle=GLib.markup_escape_text(
                "Standard AUS: Ohne Telegram (Zero-Knowledge Passwort-Login möglich). AN: Erzwingt gültige Telegram-Anmeldung beim ersten Einlösen."
            ),
        )
        sw_require_tg.set_active(False)
        grp_guard.add(sw_require_tg)

        sw_card_trusted = Adw.SwitchRow(
            title=GLib.markup_escape_text("Zweitgerät-Kopplung erlauben (Trusted-Tier)"),
            subtitle=GLib.markup_escape_text(
                "Standard AUS (Abspielgerät/Leaf). AN: Karteninhaber erhält einen Konto-PSK und darf eigene Zweitgeräte (z. B. TV) per 6-Ziffern-Live-Code koppeln. Nur für vertraute Personen aktivieren."
            ),
        )
        sw_card_trusted.set_active(False)
        grp_guard.add(sw_card_trusted)

        exp_days_row = Adw.SpinRow.new_with_range(0, 3650, 1)
        exp_days_row.set_title(GLib.markup_escape_text("Ablauf nach Tagen (0 = unbegrenzt)"))
        exp_days_row.set_subtitle(
            GLib.markup_escape_text("Nach Ablauf wird die Karte automatisch abgelehnt")
        )
        exp_days_row.set_value(0)
        grp_guard.add(exp_days_row)

        exp_preset_row = Adw.ActionRow(title=GLib.markup_escape_text("Schnellwahl Laufzeit"))
        exp_preset_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)
        for p_lbl, p_days in (("30 Tage", 30), ("90 Tage", 90), ("365 Tage", 365), ("Unbegrenzt", 0)):
            pb = Gtk.Button(label=p_lbl)
            pb.add_css_class("flat")
            pb.connect("clicked", lambda _b, d=p_days: exp_days_row.set_value(d))
            exp_preset_box.append(pb)
        exp_preset_row.add_suffix(exp_preset_box)
        grp_guard.add(exp_preset_row)

        max_claims_row = Adw.SpinRow.new_with_range(0, 1000, 1)
        max_claims_row.set_title(GLib.markup_escape_text("Max. Einlösungen (0 = unbegrenzt)"))
        max_claims_row.set_subtitle(
            GLib.markup_escape_text("Begrenzt optional, wie oft die Karte insgesamt eingelöst werden darf")
        )
        max_claims_row.set_value(0)
        grp_guard.add(max_claims_row)

        claims_preset_row = Adw.ActionRow(title=GLib.markup_escape_text("Schnellwahl Geräte-Einlösungen"))
        claims_preset_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)
        for p_lbl, p_cnt in (("1 Gerät", 1), ("2 Geräte", 2), ("4 Geräte", 4), ("Unbegrenzt", 0)):
            pb = Gtk.Button(label=p_lbl)
            pb.add_css_class("flat")
            pb.connect("clicked", lambda _b, c=p_cnt: max_claims_row.set_value(c))
            claims_preset_box.append(pb)
        claims_preset_row.add_suffix(claims_preset_box)
        grp_guard.add(claims_preset_row)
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
                            f"Diese Clubkarte wird direkt an Telegram-ID {raw_tg} gebunden (kein leeres Browser-Konto)."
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
                if req_tg:
                    binding_row.set_title(
                        GLib.markup_escape_text("Bindung: Telegram-Pflicht bei Ersteinlösung")
                    )
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Erste Einlösung erfordert gültige Telegram-Anmeldung und bindet die Karte danach fest an das Telegram-Konto."
                        )
                    )
                    binding_pill.set_text("Telegram-Pflicht")
                    binding_pill.add_css_class("tp-pill-waiting")
                else:
                    is_trusted_card = bool(sw_card_trusted.get_active())
                    binding_row.set_title(
                        GLib.markup_escape_text(
                            "Bindung: Ohne Telegram (Trusted · Zweitgeräte koppelbar)"
                            if is_trusted_card
                            else "Bindung: Ohne Telegram (Abspielgerät / Browser-Konto)"
                        )
                    )
                    binding_row.set_subtitle(
                        GLib.markup_escape_text(
                            "Freunde können diese Clubkarte ohne Telegram einlösen, Passwort-Login setzen und Zweitgeräte (z. B. TV) per 6-Ziffern-Code koppeln."
                            if is_trusted_card
                            else "Freunde können die Clubkarte direkt ohne Telegram-Konto einlösen (Abspielgerät; Passwort-Login im Browser verfügbar)."
                        )
                    )
                    binding_pill.set_text("Trusted" if is_trusted_card else "Ohne Telegram")
                    binding_pill.add_css_class("tp-pill-active" if is_trusted_card else "tp-pill-vip")
                status_lbl.set_text("")

        tg_id_row.connect("changed", _update_binding_preview)
        sw_require_tg.connect("notify::active", _update_binding_preview)
        sw_card_trusted.connect("notify::active", _update_binding_preview)

        def _apply_preset_personal(_b: Gtk.Button) -> None:
            tg_id_row.set_text("")
            sw_require_tg.set_active(False)
            sw_card_trusted.set_active(True)
            max_claims_row.set_value(1)
            exp_days_row.set_value(0)
            _update_binding_preview()

        def _apply_preset_shared(_b: Gtk.Button) -> None:
            tg_id_row.set_text("")
            sw_require_tg.set_active(False)
            sw_card_trusted.set_active(False)
            max_claims_row.set_value(4)
            exp_days_row.set_value(90)
            _update_binding_preview()

        btn_preset_personal.connect("clicked", _apply_preset_personal)
        btn_preset_shared.connect("clicked", _apply_preset_shared)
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
            card_tier = "trusted" if bool(sw_card_trusted.get_active()) else "leaf"
            if (not tg_val) and require_tg and max_claims >= 2:
                status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Ungültige Kombination: Ungebundene Clubkarte mit Telegram-Pflicht und ≥2 Geräten wird vom Server immer abgelehnt (403). Bitte Telegram-ID angeben, Max. Einlösungen auf 1 setzen oder Telegram-Pflicht deaktivieren.')}</span>"
                )
                return
            if (not tg_val) and card_tier == "trusted" and max_claims != 1:
                status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Sicherheitsschutz: Eine ungebundene Hauptgerät-Clubkarte (trusted / Zweitgerät-Kopplung) ist nur mit Max. Einlösungen = 1 erlaubt. Für mehrere Personen bitte Hauptgerät ausschalten (Abspielgerät) oder an eine Telegram-ID binden.')}</span>"
                )
                return
            safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name).strip("_")[:24] or "vip"
            out_html = str(Path(vault_dir) / f"teleport-vip-clubkarte-{safe_slug}-{int(time.time())}.html")
            dlg.close()

            def task() -> Tuple[bool, str]:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "create-club-card",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--name", name,
                    "--tier", card_tier,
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
                card_id = ""
                fallback_code_full = ""
                qr_fragment_url = ""
                try:
                    parsed = extract_json_object_from_output(out)
                    if parsed.get("html_file"):
                        html_file = str(parsed["html_file"])
                    card_id = str(parsed.get("card_id") or "")
                    fb_payload = str(parsed.get("fallback_payload_string") or "").strip()
                    fb_id = str(parsed.get("fallback_card_id") or "").strip()
                    fb_code = str(parsed.get("fallback_code16") or "").strip()
                    fallback_code_full = fb_payload or (f"TPCARD1:{fb_id}.{fb_code}" if (fb_id and fb_code) else fb_code)
                    qr_fragment_url = str(parsed.get("qr_fragment_url") or "")
                except Exception:
                    pass
                tier_label = "Trusted · Zweitgeräte koppelbar" if card_tier == "trusted" else "Abspielgerät/Leaf"
                if tg_val:
                    bind_note = f"fest an Telegram-ID {tg_val} gebunden · {tier_label}"
                elif require_tg:
                    bind_note = f"ungebunden · Telegram-Pflicht bei Ersteinlösung · {tier_label}"
                else:
                    bind_note = f"ungebunden · {tier_label}"
                GLib.idle_add(self._open_file_in_browser, html_file)
                GLib.idle_add(
                    self._present_club_card_created_dialog,
                    name,
                    card_id or "neu",
                    fallback_code_full,
                    qr_fragment_url,
                    html_file,
                    bind_note,
                )
                return True, f"TelePort Clubkarte für {name} erstellt ({bind_note}) — bitte HTML-Datei nach dem Drucken löschen!"

            self._run_background(
                "TelePort Clubkarte erstellen",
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

    def _render_vip_club_cards_ui(self, cards: List[dict]) -> bool:
        self._last_vip_club_cards_data = list(cards)
        if hasattr(self, "_adm_exp_loaded"):
            self._adm_exp_loaded["vip_club"] = True
        for old in self._vip_club_rows:
            try:
                self.vip_club_exp.remove(old)
            except Exception:
                pass
        self._vip_club_rows.clear()
        vault_dir = self.vault_dir_row.get_text().strip()
        contacts_map = load_admin_contacts_0600(vault_dir)
        now_ms = int(time.time() * 1000)
        active_cnt = sum(
            1
            for c in cards
            if isinstance(c, dict)
            and str(c.get("status") or "active") == "active"
            and not (int(c.get("expires_at_ms") or 0) > 0 and int(c.get("expires_at_ms") or 0) <= now_ms)
        )
        self.vip_club_exp.set_subtitle(
            GLib.markup_escape_text(f"{active_cnt} aktiv · {len(cards)} Clubkarte(n) gesamt")
        )
        if not cards:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine VIP-Clubkarten vorhanden"),
                subtitle=GLib.markup_escape_text("Erstelle oben eine druckbare 85,6 × 54 mm Clubkarte."),
            )
            self.vip_club_exp.add_row(r_empty)
            self._vip_club_rows.append(r_empty)
            return False
        for card in cards[:40]:
            if not isinstance(card, dict):
                continue
            cid = str(card.get("card_id") or "")
            uh = str(card.get("user_hash") or "")
            contact_lbl = str((contacts_map.get(uh) or {}).get("label") or "").strip() if uh else ""
            nm = str(card.get("name") or "").strip() or contact_lbl or "VIP-Clubkarte"
            if contact_lbl and contact_lbl.lower() != nm.lower():
                nm_disp = f"{nm} ({contact_lbl})"
            else:
                nm_disp = nm
            st = str(card.get("status") or "active")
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
                title=GLib.markup_escape_text(f"TelePort Clubkarte · {nm_disp}"),
                subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
            )
            sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
            if st != "active":
                pill_txt, pill_cls = "Gesperrt", "tp-pill-revoked"
            elif is_expired:
                pill_txt, pill_cls = "Abgelaufen", "tp-pill-revoked"
            else:
                pill_txt, pill_cls = "Aktiv", "tp-pill-vip"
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

        if len(cards) > 40:
            r_more = Adw.ActionRow(
                title=GLib.markup_escape_text(f"Weitere {len(cards) - 40} Clubkarte(n) nicht angezeigt"),
                subtitle=GLib.markup_escape_text(
                    f"Aus Übersichtsgründen werden die neuesten 40 von {len(cards)} Einträgen gezeigt."
                ),
            )
            r_more.add_prefix(Gtk.Image.new_from_icon_name("dialog-information-symbolic"))
            self.vip_club_exp.add_row(r_more)
            self._vip_club_rows.append(r_more)
        return False

    def _on_vip_list_club_cards(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst unter „Einrichtung: Server & Bot“ deine Server-Adresse eintragen.")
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
                return False, translate_teleport_cli_error(out, "Clubkarten konnten nicht geladen werden.")
            try:
                parsed = extract_json_object_from_output(out)
                cards = parsed.get("cards") or []
            except Exception:
                cards = []
            GLib.idle_add(self._render_vip_club_cards_ui, cards)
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
                return False, translate_teleport_cli_error(out, "Clubkarte konnte nicht exportiert werden.")
            out_file = ""
            try:
                parsed = extract_json_object_from_output(out)
                out_file = str(parsed.get("out_file") or "")
            except Exception:
                pass
            if out_file:
                GLib.idle_add(self._open_file_in_browser, out_file)
            return True, "Druckansicht der Clubkarte (85,6 × 54 mm) geöffnet — HTML-Datei nach dem Drucken löschen!"

        self._run_background("Clubkarte exportieren", task)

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

    def _present_keyring_rotation_summary(self, parsed: dict) -> bool:
        prev_v = parsed.get("previous_key_version")
        next_v = parsed.get("active_app_key_version")
        staged = int(parsed.get("envelopes_staged") or 0)
        leaf_kept = int(parsed.get("leaf_devices_kept_on_keyring") or 0)
        leaf_repair = parsed.get("leaf_devices_needing_repair") or []
        invalid_trusted = parsed.get("invalid_trusted_devices") or []
        warnings = [str(w).strip() for w in (parsed.get("warnings") or []) if str(w).strip()]

        def _fmt_dev_list(items: Any) -> str:
            if isinstance(items, int):
                return str(items)
            if not isinstance(items, list):
                return "0"
            if not items:
                return "0"
            names = []
            for it in items[:5]:
                if isinstance(it, dict):
                    names.append(str(it.get("device_name") or it.get("device_id") or "?"))
                else:
                    names.append(str(it))
            extra = f" (+{len(items) - 5} weitere)" if len(items) > 5 else ""
            return f"{len(items)} ({', '.join(names)}{extra})"

        lines = [
            f"Aktive Film-Schlüssel-Version: v{prev_v} → v{next_v} (0 bestehende Katalog-Einträge neu verschlüsselt)",
            f"Neue Schlüsselhüllen verteilt: {staged}",
            f"Abspielgeräte automatisch über Schlüsselbund versorgt: {leaf_kept}",
            f"Abspielgeräte mit Nachkopplung nötig: {_fmt_dev_list(leaf_repair)}",
            f"Ungültige Hauptgeräte übersprungen: {_fmt_dev_list(invalid_trusted)}",
        ]
        if warnings:
            lines.append("")
            lines.append("Hinweise / Warnungen:")
            for w in warnings[:6]:
                lines.append(f"• {w}")
        lines.append("")
        lines.append("Wichtig: Bitte jetzt ein neues Tresor-Backup anlegen, damit der neue Schlüssel gesichert ist.")

        dlg = Adw.AlertDialog(
            heading=f"Film-Schlüssel v{next_v} erfolgreich aktiviert",
            body="",
        )
        dlg.set_body_use_markup(True)
        dlg.set_body(GLib.markup_escape_text("\n".join(lines)))
        dlg.add_response("ok", "Verstanden")
        dlg.set_default_response("ok")
        dlg.set_close_response("ok")
        dlg.present(self)
        return False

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
                GLib.idle_add(self._refresh_admin_stats_quiet_async)
                if rc != 0:
                    return False, translate_teleport_cli_error(
                        out,
                        "Schlüsselbund-Rotation fehlgeschlagen — siehe Details.",
                    )
                next_ver = ""
                parsed: dict = {}
                try:
                    parsed = extract_json_object_from_output(out) or {}
                    if parsed.get("active_app_key_version"):
                        next_ver = f" v{parsed.get('active_app_key_version')}"
                except Exception:
                    parsed = {}
                if parsed:
                    GLib.idle_add(self._present_keyring_rotation_summary, parsed)
                return True, f"Film-Schlüssel{next_ver} aktiv (0 bestehende Katalog-Einträge neu verschlüsselt)! Bitte neues Tresor-Backup anlegen."

            self._run_background("Neuen Film-Schlüssel aktivieren", task)

        self._confirm_action(
            "Neue Film-Schlüssel-Version (v+1) aktivieren?",
            "Fügt eine neue Film-Schlüssel-Version v(N+1) hinzu, ohne bestehende Katalog-Einträge neu zu verschlüsseln. Alle bisherigen Schlüssel bleiben sicher in deinem Tresor erhalten.",
            "Ja, neuen Schlüssel aktivieren",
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
                return False, translate_teleport_cli_error(out, "Rettungsschlüssel konnte nicht erstellt werden.")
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
                return True, f"Rettungsschlüssel neu angelegt ({pub_short}…) — bitte Tresor-Backup aktualisieren!"
            return True, f"Rettungsschlüssel bereits vorhanden & geprüft ({pub_short}…)."

        self._run_background("Rettungsschlüssel initialisieren", task)

    def _on_vip_prune_local_stores(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/") if hasattr(self, "worker_url_row") else ""

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "prune-expired-local",
                "--vault-dir", vault_dir,
            ]
            if worker_url.startswith("http"):
                argv.extend(["--worker-url", worker_url])
            rc, out = self._exec_sync_host(
                argv,
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Lokale Tresor-Listen konnten nicht bereinigt werden.")
            parsed: Dict[str, Any] = {}
            try:
                parsed = extract_json_object_from_output(out) or {}
            except Exception:
                parsed = {}
            p_inv = int(parsed.get("pruned_vip_invites_meta") or 0)
            p_cards = int(parsed.get("pruned_club_cards") or 0)
            p_psks = int(parsed.get("pruned_pending_psks") or 0)
            synced_psks = int(parsed.get("synced_pending_psks") or 0)
            stale_html = parsed.get("stale_club_card_html_files") or []
            total_pruned = p_inv + p_cards + p_psks
            summary = (
                f"Bereinigt: {p_inv} Einladung(en), {p_cards} Clubkarte(n), {p_psks} offene PSK(s)."
                if total_pruned > 0
                else "Alles sauber — keine abgelaufenen lokalen Einträge gefunden."
            )
            if synced_psks > 0:
                summary = f"{synced_psks} PSK(s) vom Worker übernommen. " + summary
            if isinstance(stale_html, list) and len(stale_html) > 0:
                summary += f" Hinweis: {len(stale_html)} temporäre Clubkarten-HTML-Datei(en) noch im Tresor-Ordner!"
            return True, summary

        self._run_background("Lokale Tresor-Einträge aufräumen", task)

