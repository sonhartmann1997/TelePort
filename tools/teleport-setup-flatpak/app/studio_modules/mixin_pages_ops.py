"""TelePort Setup Studio — PagesOpsMixin: UI builder methods for Friends & Devices, Recovery & Backup, and Offline & Home-WLAN steps."""

from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

class PagesOpsMixin:
    def _build_step_admin(self) -> None:
        _, body = self._make_step_page("admin", ("recovery", "Weiter zu Notfall & Sicherung →"))

        grp_stats = Adw.PreferencesGroup(
            title="Live-Überblick",
            description="Liest den aktuellen Stand direkt aus deiner Datenbank — ohne Filmtitel auf Cloudflare zu entschlüsseln.",
        )
        self.adm_stats_row = Adw.ActionRow(
            title="Datenbank- &amp; Katalog-Stand abrufen",
            subtitle="Klicke rechts auf „Überblick laden“, um alle Kennzahlen übersichtlich anzuzeigen",
        )
        b_stats = Gtk.Button(label="Überblick laden", valign=Gtk.Align.CENTER)
        b_stats.add_css_class("suggested-action")
        b_stats.connect("clicked", self._on_admin_load_db_stats)
        self.adm_stats_row.add_suffix(b_stats)
        grp_stats.add(self.adm_stats_row)

        self.adm_stat_catalog_row = Adw.ActionRow(title="🎬 Katalog &amp; Stream-Quellen", subtitle="Noch nicht geladen")
        self.adm_stat_users_row = Adw.ActionRow(title="👥 Nutzer, Geräte &amp; Schlüssel", subtitle="Noch nicht geladen")
        self.adm_stat_channels_row = Adw.ActionRow(title="📡 Speicher-Kanäle &amp; Datenbank-Größe", subtitle="Noch nicht geladen")
        grp_stats.add(self.adm_stat_catalog_row)
        grp_stats.add(self.adm_stat_users_row)
        grp_stats.add(self.adm_stat_channels_row)
        body.append(grp_stats)

        # --- K4: 1-Klick-VIP-Schlüssel-Cockpit (Einladungen, 6-Ziffern-Freigabe & Clubkarte) ---
        grp_vip_cockpit = Adw.PreferencesGroup(
            title="Einladungen, Code-Freigabe &amp; Clubkarte",
            description="Familie &amp; Freunde per Link, 6-stelligem Code (3 Symbole vergleichen) oder druckbarer Karte einladen — alles verschlüsselt.",
        )

        vip_inv_row = Adw.ActionRow(
            title="Neue Einladung erstellen",
            subtitle="Einfach Namen eingeben (z. B. Oma) — erstellt Link, QR-Code &amp; fertige Nachricht",
        )
        btn_vip_new = Gtk.Button(label="Neue Einladung erstellen", valign=Gtk.Align.CENTER)
        btn_vip_new.add_css_class("suggested-action")
        btn_vip_new.connect("clicked", self._on_open_create_vip_invite_dialog)
        vip_inv_row.add_suffix(btn_vip_new)
        grp_vip_cockpit.add(vip_inv_row)

        self._vip_invites_rows: List[Gtk.Widget] = []
        self.vip_invites_exp = Adw.ExpanderRow(
            title="Offene Einladungen",
            subtitle="Status prüfen oder Einladung sofort abbrechen",
        )
        btn_vip_inv_load = Gtk.Button(label="Laden", valign=Gtk.Align.CENTER)
        btn_vip_inv_load.connect(
            "clicked",
            lambda b: (self.vip_invites_exp.set_expanded(True), self._on_vip_list_invites(b)),
        )
        self.vip_invites_exp.add_suffix(btn_vip_inv_load)
        grp_vip_cockpit.add(self.vip_invites_exp)

        # Dauerhafte Kopier- & QR-Leiste für die zuletzt erstellte ★ VIP-Einladung
        self._last_vip_invite: Dict[str, str] = {
            "invite_id": "",
            "name": "",
            "magic_link": "",
            "copyable_code": "",
            "telegram_tma_link": "",
            "telegram_bot_link": "",
            "whatsapp_share_text": "",
            "telegram_share_text": "",
        }
        self.vip_last_invite_exp = Adw.ExpanderRow(
            title="Letzte ★ VIP-Einladung &amp; Kopier-Links",
            subtitle="Noch keine ★ VIP-Einladung in dieser Sitzung erstellt — alle Links &amp; QR-Code bleiben hier abrufbar",
        )
        btn_vip_last_qr = Gtk.Button(label="QR-Code", valign=Gtk.Align.CENTER)
        btn_vip_last_qr.set_tooltip_text("QR-Code & Kopier-Dialog der letzten ★ VIP-Einladung erneut öffnen")
        btn_vip_last_qr.connect("clicked", self._on_show_last_vip_invite_qr_dialog)
        self.vip_last_invite_exp.add_suffix(btn_vip_last_qr)

        def _make_vip_copy_row(title: str, key: str, toast_ok: str) -> Adw.ActionRow:
            row = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="Noch nicht erstellt")
            btn = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            btn.add_css_class("flat")
            btn.set_tooltip_text(f"{title} kopieren")
            btn.connect(
                "clicked",
                lambda _b, k=key, ok_msg=toast_ok: (
                    self._copy_text_to_clipboard(self._last_vip_invite.get(k, ""), ok_msg)
                    if self._last_vip_invite.get(k, "")
                    else self.show_toast("Bitte zuerst oben eine ★ VIP-Einladung erstellen.")
                ),
            )
            row.add_suffix(btn)
            self.vip_last_invite_exp.add_row(row)
            return row

        self.vip_last_magic_row = _make_vip_copy_row(
            "1-Klick-PWA-/Zauberlink (Browser)",
            "magic_link",
            "1-Klick-PWA-/Zauberlink kopiert!",
        )
        self.vip_last_code_row = _make_vip_copy_row(
            "★ VIP-Zugangscode (zum Einfügen in der App)",
            "copyable_code",
            "★ VIP-Zugangscode kopiert!",
        )
        self.vip_last_tma_row = _make_vip_copy_row(
            "Telegram Mini-App-Link",
            "telegram_tma_link",
            "Telegram Mini-App-Link kopiert!",
        )
        self.vip_last_bot_row = _make_vip_copy_row(
            "Telegram Bot-Chat-Link (für Bot-Versand)",
            "telegram_bot_link",
            "Telegram Bot-Chat-Link kopiert!",
        )
        self.vip_last_wa_row = _make_vip_copy_row(
            "WhatsApp / SMS / Browser-Nachricht",
            "whatsapp_share_text",
            "WhatsApp-/SMS-Nachricht kopiert!",
        )
        self.vip_last_tg_row = _make_vip_copy_row(
            "Telegram-Nachricht (Link + Code)",
            "telegram_share_text",
            "Telegram-Nachricht kopiert!",
        )
        grp_vip_cockpit.add(self.vip_last_invite_exp)

        # 6-Ziffern-Freigabe-Karte (Telefon-Hilfe, Fire TV & verlorenes Handy)
        self.vip_live_code_row = Adw.EntryRow(title="6-Ziffern-Freigabe-Code (Telefon-Hilfe / Fire TV / neues Handy)")
        btn_live_lookup = Gtk.Button(label="Ticket prüfen", valign=Gtk.Align.CENTER)
        btn_live_lookup.add_css_class("suggested-action")
        btn_live_lookup.connect("clicked", self._on_vip_lookup_live_pairing)
        self.vip_live_code_row.add_suffix(btn_live_lookup)
        grp_vip_cockpit.add(self.vip_live_code_row)

        self._active_live_pairing_ticket: Optional[dict] = None
        self._live_pairing_target_choices: List[Tuple[str, List[Tuple[str, str]], str]] = []
        self._live_pairing_replace_devices: List[Tuple[str, str]] = []
        self._live_pairing_last_user_uh: Optional[str] = None
        self.vip_live_card_row = Adw.ActionRow()
        self.vip_live_card_row.set_visible(False)
        live_card_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        live_card_box.set_margin_top(10)
        live_card_box.set_margin_bottom(12)
        live_card_box.set_margin_start(12)
        live_card_box.set_margin_end(12)

        self.vip_live_dev_lbl = Gtk.Label(xalign=0.0, wrap=True)
        live_card_box.append(self.vip_live_dev_lbl)

        sas_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        sas_frame.add_css_class("tp-sas-box")
        sas_cap = Gtk.Label(label="Bitte am Telefon oder TV die 3 Symbole abgleichen:", xalign=0.0)
        sas_cap.add_css_class("caption")
        sas_cap.add_css_class("dim-label")
        self.vip_live_sas_lbl = Gtk.Label(xalign=0.0, wrap=True)
        self.vip_live_sas_lbl.add_css_class("tp-sas-symbol")
        sas_frame.append(sas_cap)
        sas_frame.append(self.vip_live_sas_lbl)
        live_card_box.append(sas_frame)

        self.vip_live_user_combo = Adw.ComboRow(title="Bestehendem ★ VIP-Konto zuordnen (optional)")
        self.vip_live_user_model = Gtk.StringList.new(["Neues VIP-Konto automatisch anlegen"])
        self.vip_live_user_combo.set_model(self.vip_live_user_model)
        live_card_box.append(self.vip_live_user_combo)

        self.vip_live_quota_lbl = Gtk.Label(xalign=0.0, wrap=True, visible=False)
        self.vip_live_quota_lbl.add_css_class("warning")
        self.vip_live_quota_lbl.add_css_class("caption")
        live_card_box.append(self.vip_live_quota_lbl)

        self.vip_live_trusted_chk = Gtk.CheckButton(
            label="Als Hauptgerät freigeben (nur PC / Handy — bei TV automatisch aus)"
        )
        self.vip_live_trusted_chk.set_active(False)
        live_card_box.append(self.vip_live_trusted_chk)

        self.vip_live_replace_chk = Gtk.CheckButton(
            label="Älteres Gerät gleichzeitig abmelden (unten wählbar)"
        )
        self.vip_live_replace_chk.set_active(False)
        live_card_box.append(self.vip_live_replace_chk)

        self.vip_live_replace_combo = Adw.ComboRow(title="Welches Altgerät soll ersetzt werden?")
        self.vip_live_replace_model = Gtk.StringList.new(["Kein aktives Altgerät vorhanden"])
        self.vip_live_replace_combo.set_model(self.vip_live_replace_model)
        self.vip_live_replace_combo.set_visible(False)
        live_card_box.append(self.vip_live_replace_combo)

        self.vip_live_escrow_chk = Gtk.CheckButton(
            label="Merkliste & ‚Weiter schauen‘ wiederherstellen"
        )
        self.vip_live_escrow_chk.set_active(False)
        live_card_box.append(self.vip_live_escrow_chk)

        self.vip_live_escrow_hint_lbl = Gtk.Label(
            xalign=0,
            wrap=True,
            visible=False,
        )
        self.vip_live_escrow_hint_lbl.add_css_class("dim-label")
        self.vip_live_escrow_hint_lbl.add_css_class("caption")
        live_card_box.append(self.vip_live_escrow_hint_lbl)

        self.vip_live_user_combo.connect("notify::selected", lambda *_a: self._update_live_pairing_hints())
        self.vip_live_replace_chk.connect("toggled", lambda *_a: self._update_live_pairing_hints())
        self.vip_live_escrow_chk.connect("toggled", lambda *_a: self._update_live_pairing_hints())

        live_act_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_live_clear = Gtk.Button(label="Verwerfen")
        btn_live_clear.connect("clicked", lambda _b: self._clear_live_pairing_card())
        self.vip_live_approve_btn = Gtk.Button(label="Symbole stimmen — als ★ VIP freigeben")
        self.vip_live_approve_btn.add_css_class("suggested-action")
        self.vip_live_approve_btn.connect("clicked", self._on_vip_approve_live_pairing)
        live_act_bar.append(btn_live_clear)
        live_act_bar.append(self.vip_live_approve_btn)
        live_card_box.append(live_act_bar)

        self.vip_live_card_row.set_child(live_card_box)
        grp_vip_cockpit.add(self.vip_live_card_row)

        # Optionale Einladungs-Optionen (eingeklappt): Druckbare TelePort ★ VIP-Clubkarten
        self.vip_more_invite_opts_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Weitere Einladungs-Optionen"),
            subtitle=GLib.markup_escape_text("Druckbare ★ VIP-Clubkarten (optional — nur bei Bedarf ausklappen)"),
        )
        self.vip_more_invite_opts_exp.set_expanded(False)

        self.vip_club_name_row = Adw.EntryRow(title="Druckbare „TelePort ★ VIP-Clubkarte“ — Name (z. B. Oma)")
        btn_club_create = Gtk.Button(label="Clubkarte erstellen & drucken", valign=Gtk.Align.CENTER)
        btn_club_create.add_css_class("suggested-action")
        btn_club_create.set_tooltip_text("Erzeugt eine 85,6 × 54 mm Scheckkarte (HTML/SVG) mit 256-Bit-QR & 16-Zeichen-Notfallcode")
        btn_club_create.connect("clicked", self._on_vip_create_club_card)
        self.vip_club_name_row.add_suffix(btn_club_create)
        self.vip_more_invite_opts_exp.add_row(self.vip_club_name_row)

        self._vip_club_rows: List[Gtk.Widget] = []
        self.vip_club_exp = Adw.ExpanderRow(
            title="Aktive TelePort ★ VIP-Clubkarten",
            subtitle="Druckdatei erneut öffnen oder verlorene Karte mit 1 Klick sperren",
        )
        btn_club_load = Gtk.Button(label="Karten laden", valign=Gtk.Align.CENTER)
        btn_club_load.connect(
            "clicked",
            lambda b: (self.vip_club_exp.set_expanded(True), self._on_vip_list_club_cards(b)),
        )
        self.vip_club_exp.add_suffix(btn_club_load)
        self.vip_more_invite_opts_exp.add_row(self.vip_club_exp)
        grp_vip_cockpit.add(self.vip_more_invite_opts_exp)

        body.append(grp_vip_cockpit)

        grp_users = Adw.PreferencesGroup(
            title="Rollen &amp; direkte Telegram-ID (optional)",
            description="Zum Einladen einfach oben den Einladungs-Bereich nutzen. Hier kannst du bei Bedarf manuell Rollen ändern oder eine Telegram-ID sperren.",
        )
        adm_manual_exp = Adw.ExpanderRow(
            title="Telegram-ID manuell bearbeiten (Rolle ändern / sofort sperren)",
            subtitle="Änderungen werden sicher mit deinem lokalen Admin-Schlüssel bestätigt",
        )
        self.adm_tg_id_row = Adw.EntryRow(title="Telegram-Benutzer-ID (z. B. 123456789)")
        adm_manual_exp.add_row(self.adm_tg_id_row)

        self.adm_tg_label_row = Adw.EntryRow(title="Spitzname / Notiz (optional — bleibt nur lokal auf diesem PC)")
        self._set_tip(self.adm_tg_label_row, "Wird nur lokal in deinem verschlüsselbaren 0600-Adressbuch (admin-contacts.json) gespeichert, damit du in der Liste sofort Namen & Telegram-IDs statt kryptischer Hashes siehst.")
        adm_manual_exp.add_row(self.adm_tg_label_row)

        self.adm_role_row = Adw.ComboRow(title="Berechtigung (Rolle)")
        self.adm_role_codes = ["member", "trusted", "admin"]
        self.adm_role_model = Gtk.StringList.new([
            "★ VIP-Mitglied (Standard)",
            "Vertrauenswürdig (darf hochladen)",
            "Admin (volle Rechte)",
        ])
        self.adm_role_row.set_model(self.adm_role_model)
        adm_manual_exp.add_row(self.adm_role_row)

        self.adm_status_row = Adw.ComboRow(title="Zugangs-Status")
        self.adm_status_codes = ["active", "revoked", "shadow_quarantine"]
        self.adm_status_model = Gtk.StringList.new([
            "Aktiv (Zugang erlaubt)",
            "Gesperrt (Zugang widerrufen)",
            "Schatten-Quarantäne (still blockiert)",
        ])
        self.adm_status_row.set_model(self.adm_status_model)
        adm_manual_exp.add_row(self.adm_status_row)

        u_btn_row = Adw.ActionRow(title="Aktion ausführen")
        u_btn_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        btn_save_user = Gtk.Button(label="Nutzer speichern")
        btn_save_user.add_css_class("suggested-action")
        btn_save_user.connect("clicked", self._on_admin_upsert_user)
        btn_revoke_user = Gtk.Button(label="Sofort sperren")
        btn_revoke_user.add_css_class("destructive-action")
        btn_revoke_user.set_tooltip_text("Sperrt den Nutzer, widerruft alle seine Geräte und löscht seine Schlüssel-Hüllen")
        btn_revoke_user.connect("clicked", self._on_admin_revoke_user_quick)
        u_btn_box.append(btn_save_user)
        u_btn_box.append(btn_revoke_user)
        u_btn_row.add_suffix(u_btn_box)
        adm_manual_exp.add_row(u_btn_row)
        grp_users.add(adm_manual_exp)
        body.append(grp_users)

        grp_dev = Adw.PreferencesGroup(
            title="Geräte &amp; Schlüssel",
        )
        self.adm_devices_row = Adw.ActionRow(
            title="Alle Nutzer &amp; Geräte",
            subtitle="Aktualisiert die Liste oder sendet den Film-Schlüssel an wartende Geräte",
        )
        dev_top_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_self_qr = Gtk.Button(label="Mein Handy koppeln")
        b_self_qr.set_tooltip_text("Erstellt eine 1-Klick ★ VIP-Hauptgeräte-Einladung (QR & Link) für dein eigenes Admin-Gerät")
        b_self_qr.connect("clicked", self._on_admin_invite_self_device)
        b_list = Gtk.Button(label="Aktualisieren")
        b_list.connect("clicked", self._on_admin_list_devices)
        b_grant = Gtk.Button(label="Schlüssel senden")
        b_grant.add_css_class("suggested-action")
        b_grant.set_tooltip_text("Sendet den aktuellen Film-Schlüssel an wartende Hauptgeräte mit PSK")
        b_grant.connect("clicked", self._on_admin_grant_all)
        dev_top_box.append(b_self_qr)
        dev_top_box.append(b_list)
        dev_top_box.append(b_grant)
        self.adm_devices_row.add_suffix(dev_top_box)
        grp_dev.add(self.adm_devices_row)

        dev_maint_exp = Adw.ExpanderRow(
            title="Sicherheit &amp; Wartung",
            subtitle="Film-Schlüssel wechseln, Bot-Verbindung &amp; Merklisten-Rettung",
        )
        r_rot_epoch = Adw.ActionRow(
            title="Neuen Film-Schlüssel ausgeben",
            subtitle="Erstellt einen neuen Schlüssel für künftige Updates; bestehende Titel bleiben lesbar",
        )
        b_rot_epoch = Gtk.Button(label="Schlüssel wechseln", valign=Gtk.Align.CENTER)
        b_rot_epoch.add_css_class("suggested-action")
        b_rot_epoch.connect("clicked", self._on_admin_rotate_keyring_epoch)
        r_rot_epoch.add_suffix(b_rot_epoch)
        dev_maint_exp.add_row(r_rot_epoch)

        r_wh = Adw.ActionRow(title="Telegram-Bot neu verbinden", subtitle="Verknüpft deinen Bot wieder mit dem Server")
        b_wh = Gtk.Button(label="Verbinden", valign=Gtk.Align.CENTER)
        b_wh.connect("clicked", self._on_admin_set_webhook)
        r_wh.add_suffix(b_wh)
        dev_maint_exp.add_row(r_wh)

        self.escrow_key_row = Adw.ActionRow(
            title="Merklisten-Rettungsschlüssel",
            subtitle="Ermöglicht die Wiederherstellung von Merklisten, falls ein Handy verloren geht",
        )
        b_escrow_init = Gtk.Button(label="Initialisieren / Prüfen", valign=Gtk.Align.CENTER)
        b_escrow_init.connect("clicked", self._on_admin_init_escrow_key)
        self.escrow_key_row.add_suffix(b_escrow_init)
        dev_maint_exp.add_row(self.escrow_key_row)
        grp_dev.add(dev_maint_exp)
        body.append(grp_dev)

        # Cockpit Search & Filter Bar (Client-side, 0 server latency)
        cockpit_ctrl_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        search_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        self.adm_search_entry = Gtk.SearchEntry()
        self.adm_search_entry.set_placeholder_text("Nach Spitzname, Gerät, Plattform, TG-ID oder Hash suchen…")
        self.adm_search_entry.set_hexpand(True)
        self.adm_search_entry.connect("search-changed", self._on_cockpit_search_changed)
        search_row.append(self.adm_search_entry)

        self.adm_autoload_spinner = Gtk.Spinner()
        self.adm_autoload_spinner.set_visible(False)
        search_row.append(self.adm_autoload_spinner)

        self.adm_grant_waiting_btn = Gtk.Button(label="Alle Wartenden versorgen")
        self.adm_grant_waiting_btn.add_css_class("suggested-action")
        self.adm_grant_waiting_btn.set_visible(False)
        self.adm_grant_waiting_btn.set_tooltip_text("Verteilt den Film-Schlüssel an alle verifizierten Geräte, die aktuell noch warten")
        self.adm_grant_waiting_btn.connect("clicked", self._on_admin_grant_all)
        search_row.append(self.adm_grant_waiting_btn)
        cockpit_ctrl_box.append(search_row)

        filter_sc = Gtk.ScrolledWindow()
        filter_sc.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.NEVER)
        filter_sc.set_propagate_natural_height(True)
        filter_sc.set_propagate_natural_width(False)
        filter_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        filter_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=0)
        filter_row.add_css_class("linked")
        self.adm_filter_btns: Dict[str, Gtk.ToggleButton] = {}
        for f_key, f_lbl in (
            ("all", "Alle"),
            ("waiting", "Wartet"),
            ("active", "Aktiv"),
            ("revoked", "Widerrufen"),
        ):
            tb = Gtk.ToggleButton(label=f_lbl)
            tb.set_active(f_key == "all")
            tb.connect("toggled", self._on_cockpit_filter_toggled, f_key)
            self.adm_filter_btns[f_key] = tb
            filter_row.append(tb)
        filter_bar.append(filter_row)

        self.adm_orphans_toggle = Gtk.ToggleButton(label="Verwaiste Platzhalter (0)")
        self.adm_orphans_toggle.set_active(False)
        self.adm_orphans_toggle.set_visible(False)
        self.adm_orphans_toggle.set_tooltip_text(
            "Leere Browser-Platzhalter (br_…) ohne aktive Geräte ein- oder ausblenden"
        )
        self.adm_orphans_toggle.connect("toggled", self._on_cockpit_orphans_toggled)
        filter_bar.append(self.adm_orphans_toggle)

        self.adm_cleanup_orphans_btn = Gtk.Button(label="Platzhalter bereinigen")
        self.adm_cleanup_orphans_btn.add_css_class("destructive-action")
        self.adm_cleanup_orphans_btn.set_visible(False)
        self.adm_cleanup_orphans_btn.set_tooltip_text(
            "1-Klick-Bereinigung: Entfernt alle leeren br_-Platzhalter ohne aktive Geräte und ohne aktive Clubkarten aus D1"
        )
        self.adm_cleanup_orphans_btn.connect("clicked", self._on_admin_cleanup_orphan_placeholders)
        filter_bar.append(self.adm_cleanup_orphans_btn)

        filter_sc.set_child(filter_bar)
        cockpit_ctrl_box.append(filter_sc)
        body.append(cockpit_ctrl_box)

        # Dynamic container holding one speaking Adw.PreferencesGroup per user + device Adw.ActionRow cards
        self._adm_cockpit_groups: List[Gtk.Widget] = []
        self.adm_cockpit_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        placeholder_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Geladene Nutzer & Geräte"))
        placeholder_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Noch keine Geräte geladen"),
            subtitle=GLib.markup_escape_text("Wird automatisch geladen oder oben über „Aktualisieren“ neu abgefragt."),
        )
        placeholder_row.add_prefix(Gtk.Image.new_from_icon_name("system-users-symbolic"))
        placeholder_grp.add(placeholder_row)
        self.adm_cockpit_box.append(placeholder_grp)
        self._adm_cockpit_groups.append(placeholder_grp)
        body.append(self.adm_cockpit_box)

        # Collapsed Technical Details (Raw JSON)
        grp_tech = Adw.PreferencesGroup()
        self.adm_tech_details_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Technische Details"),
            subtitle=GLib.markup_escape_text("Rohes Verzeichnis-JSON (eingeklappt)"),
        )
        self.adm_tech_details_exp.set_expanded(False)
        b_cp_json = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
        b_cp_json.add_css_class("flat")
        b_cp_json.set_tooltip_text("Rohes JSON in die Zwischenablage kopieren")
        b_cp_json.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(self._last_directory_raw_json, "Technisches JSON kopiert!")
            if self._last_directory_raw_json
            else self.show_toast("Bitte zuerst oben „Aktualisieren“ klicken."),
        )
        self.adm_tech_details_exp.add_suffix(b_cp_json)

        json_wrap = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        json_wrap.set_margin_top(6)
        json_wrap.set_margin_bottom(8)
        json_wrap.set_margin_start(10)
        json_wrap.set_margin_end(10)
        json_scroll = Gtk.ScrolledWindow()
        json_scroll.set_min_content_height(180)
        json_scroll.set_max_content_height(280)
        self.adm_raw_json_view = Gtk.TextView()
        self.adm_raw_json_view.set_editable(False)
        self.adm_raw_json_view.set_monospace(True)
        self.adm_raw_json_view.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        self.adm_raw_json_buffer = self.adm_raw_json_view.get_buffer()
        self.adm_raw_json_buffer.set_text("{}")
        json_scroll.set_child(self.adm_raw_json_view)
        json_wrap.append(json_scroll)
        self.adm_tech_details_exp.add_row(json_wrap)
        grp_tech.add(self.adm_tech_details_exp)
        body.append(grp_tech)

        grp_ch = Adw.PreferencesGroup(
            title="Film-Kanäle verwalten",
            description="Trage deine privaten Telegram-Kanäle (-100…) ein, damit dein Bot Filme daraus senden darf.",
        )
        self.adm_channel_id_row = Adw.EntryRow(title="Telegram Kanal-ID (z. B. -1001234567890)")
        grp_ch.add(self.adm_channel_id_row)

        self.adm_channel_role_row = Adw.ComboRow(title="Aufgabe des Kanals")
        self.adm_channel_role_codes = ["storage", "airlock", "admin"]
        self.adm_channel_role_model = Gtk.StringList.new([
            "Film-Tresor (storage — speichert Filme)",
            "Community-Schleuse (airlock — nimmt Freundes-Weiterleitungen an)",
            "Admin-Log (admin)",
        ])
        self.adm_channel_role_row.set_model(self.adm_channel_role_model)
        grp_ch.add(self.adm_channel_role_row)

        r_ch_act = Adw.ActionRow(
            title="Kanäle verwalten oder aus Katalog-Datei erkennen",
            subtitle="Liest alle -100… Kanal-IDs lokal aus deiner catalog.ndjson aus (auf Cloudflare sind sie verschlüsselt)",
        )
        ch_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_ch_scan = Gtk.Button(label="Aus Datei erkennen")
        b_ch_scan.connect("clicked", self._on_admin_scan_channels_from_file)
        b_ch_list = Gtk.Button(label="Kanäle anzeigen")
        b_ch_list.connect("clicked", self._on_admin_list_storage_channels)
        b_ch_add = Gtk.Button(label="Kanal speichern")
        b_ch_add.add_css_class("suggested-action")
        b_ch_add.connect("clicked", self._on_admin_add_storage_channel)
        ch_box.append(b_ch_scan)
        ch_box.append(b_ch_list)
        ch_box.append(b_ch_add)
        r_ch_act.add_suffix(ch_box)
        grp_ch.add(r_ch_act)

        self._adm_channel_rows: List[Gtk.Widget] = []
        self.adm_channels_list_exp = Adw.ExpanderRow(
            title="Gespeicherte Kanäle in der Cloud",
            subtitle="Noch nicht geladen — klicke oben auf „Kanäle anzeigen“",
        )
        grp_ch.add(self.adm_channels_list_exp)
        body.append(grp_ch)

        grp_bots = Adw.PreferencesGroup(
            title="Zusatz-Bots &amp; Freunde verbinden",
            description="Verteile Streams auf mehrere Bots (weniger Wartezeit) oder verbinde Server von Freunden — ohne Bot-Tokens zu tauschen.",
        )
        self.adm_bot_id_row = Adw.EntryRow(title="Eindeutiger Kurzname (z. B. main_bot oder max)")
        self.adm_bot_user_row = Adw.EntryRow(title="Telegram Bot-Name ohne @ (z. B. mein_stream_bot)")
        self.adm_bot_mode_codes = ["delivery", "transfer", "federated_peer"]
        self.adm_bot_mode_row = Adw.ComboRow(title="Aufgabe")
        self.adm_bot_mode_row.set_model(Gtk.StringList.new([
            "Eigener Zusatz-Bot (Versand)",
            "Übertragungs-Bot (Eingang → Film-Kanal)",
            "Freundes-Bot (ohne Token-Tausch)",
        ]))
        self.adm_bot_zone_row = Adw.EntryRow(title="Zone (Standard: eu-central)")
        self.adm_bot_zone_row.set_text("eu-central")
        self.adm_bot_channels_row = Adw.EntryRow(title="Erlaubte Kanal-IDs (mit Komma trennen, z. B. -100…)")
        self.adm_bot_peer_origin_row = Adw.EntryRow(title="[Nur Freundes-Bot] Server-Adresse des Freundes (https://…)")
        self.adm_bot_token_row = Adw.PasswordEntryRow(title="[Nur eigener Zusatz-Bot] Bot-Token (wird im Server verschlüsselt)")
        for br in (
            self.adm_bot_id_row,
            self.adm_bot_user_row,
            self.adm_bot_mode_row,
            self.adm_bot_zone_row,
            self.adm_bot_channels_row,
            self.adm_bot_peer_origin_row,
            self.adm_bot_token_row,
        ):
            grp_bots.add(br)

        r_bot_act = Adw.ActionRow(title="Bot-Pool verwalten", subtitle="Max. 5 Bots pro Speicher-Kanal · weicht bei Telegram-429 automatisch aus")
        bot_act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_bots_load = Gtk.Button(label="Bots laden")
        b_bots_load.connect("clicked", self._on_admin_list_bots)
        b_bot_save = Gtk.Button(label="Bot speichern")
        b_bot_save.add_css_class("suggested-action")
        b_bot_save.connect("clicked", self._on_admin_upsert_bot)
        bot_act_box.append(b_bots_load)
        bot_act_box.append(b_bot_save)
        r_bot_act.add_suffix(bot_act_box)
        grp_bots.add(r_bot_act)

        self._adm_bot_rows: List[Gtk.Widget] = []
        self.adm_bots_list_exp = Adw.ExpanderRow(
            title="Geladene Bots im Pool",
            subtitle="Noch nicht geladen — klicke oben auf „Bots laden“",
        )
        grp_bots.add(self.adm_bots_list_exp)
        body.append(grp_bots)

        grp_mesh_heal = Adw.PreferencesGroup(
            title="Eingesandte Filme &amp; automatische Reparatur",
            description="Zeigt eingesandte Filme, Vorschläge von Freunden und laufende Reparaturen.",
        )
        r_mesh_act = Adw.ActionRow(
            title="Warteschlange &amp; Reparatur-Status prüfen",
            subtitle="Lädt Airlock-Einträge, Vorschläge &amp; Selbstheilungs-Jobs vom Server",
        )
        mesh_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_mesh_load = Gtk.Button(label="Status laden")
        b_mesh_load.connect("clicked", self._on_admin_load_mesh_status)
        b_mesh_step = Gtk.Button(label="1 Schritt ausführen")
        b_mesh_step.add_css_class("suggested-action")
        b_mesh_step.connect("clicked", self._on_admin_replication_step)
        mesh_box.append(b_mesh_load)
        mesh_box.append(b_mesh_step)
        r_mesh_act.add_suffix(mesh_box)
        grp_mesh_heal.add(r_mesh_act)

        self.adm_airlock_row = Adw.ActionRow(title="Airlock &amp; Selbstheilungs-Jobs", subtitle="Noch nicht geladen")
        grp_mesh_heal.add(self.adm_airlock_row)

        self._adm_proposal_rows: List[Gtk.Widget] = []
        self.adm_proposals_exp = Adw.ExpanderRow(
            title="Eingereichte Mirror-Vorschläge von Freunden",
            subtitle="Noch nicht geladen — klicke oben auf „Status laden“",
        )
        grp_mesh_heal.add(self.adm_proposals_exp)
        body.append(grp_mesh_heal)

        grp_wishes = Adw.PreferencesGroup(
            title="Filmwünsche",
            description="Lädt Filmwünsche deiner Nutzer vom Server und entschlüsselt sie nur auf diesem PC.",
        )
        r_wish_act = Adw.ActionRow(
            title="Offene &amp; bearbeitete Filmwünsche laden",
            subtitle="Der Server sieht nur verschlüsselte Nachrichten",
        )
        b_wish_load = Gtk.Button(label="Wünsche laden", valign=Gtk.Align.CENTER)
        b_wish_load.connect("clicked", self._on_admin_list_wishes)
        r_wish_act.add_suffix(b_wish_load)
        grp_wishes.add(r_wish_act)

        self._adm_wish_rows: List[Gtk.Widget] = []
        self.adm_wishes_list_exp = Adw.ExpanderRow(
            title="Geladene Filmwünsche",
            subtitle="Noch nicht geladen — klicke oben auf „Wünsche laden“",
        )
        grp_wishes.add(self.adm_wishes_list_exp)
        body.append(grp_wishes)

        grp_guest = Adw.PreferencesGroup(
            title="Gastpässe (24h / 7 Tage, widerrufbar)",
            description="Zeigt alle aktiven, abgelaufenen und widerrufenen Gastpässe (Lesezugriff + Bot-Versand, keine Admin-/Schreibrechte) und erlaubt sofortigen Admin-Widerruf.",
        )
        r_gp_act = Adw.ActionRow(
            title="Gastpässe aus der Cloud laden",
            subtitle="Gastpässe bieten Lesezugriff + Bot-Versand, keine Admin-/Schreibrechte und sind jederzeit sperrbar",
        )
        b_gp_load = Gtk.Button(label="Gastpässe laden", valign=Gtk.Align.CENTER)
        b_gp_load.connect("clicked", self._on_admin_list_guest_passes)
        r_gp_act.add_suffix(b_gp_load)
        grp_guest.add(r_gp_act)

        self._adm_guest_pass_rows: List[Gtk.Widget] = []
        self.adm_guest_passes_list_exp = Adw.ExpanderRow(
            title="Aktive &amp; vergangene Gastpässe",
            subtitle="Noch nicht geladen — klicke oben auf „Gastpässe laden“",
        )
        grp_guest.add(self.adm_guest_passes_list_exp)
        body.append(grp_guest)

        self.adm_expert_groups = [
            grp_stats,
            grp_users,
            grp_tech,
            grp_wishes,
            grp_guest,
            grp_ch,
            grp_bots,
            grp_mesh_heal,
        ]
        adm_more_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, halign=Gtk.Align.CENTER)
        adm_more_box.set_margin_top(6)
        self.adm_more_tools_btn = Gtk.ToggleButton(
            label="Weitere Werkzeuge (Gastpässe, Wünsche, Kanäle, Bots) ▸"
        )
        self.adm_more_tools_btn.add_css_class("flat")
        def _on_adm_more_toggled(btn: Gtk.ToggleButton) -> None:
            show = btn.get_active()
            btn.set_label(
                "Weitere Werkzeuge ausblenden ▾"
                if show
                else "Weitere Werkzeuge (Gastpässe, Wünsche, Kanäle, Bots) ▸"
            )
            for g in self.adm_expert_groups:
                g.set_visible(show)
        self.adm_more_tools_btn.connect("toggled", _on_adm_more_toggled)
        adm_more_box.append(self.adm_more_tools_btn)
        body.append(adm_more_box)

    def _build_step_recovery(self) -> None:
        _, body = self._make_step_page("recovery", None)

        grp_res = Adw.PreferencesGroup(
            title="Schlüssel aus Notfall-Backup wiederherstellen",
            description="Wenn du einen neuen PC hast: Backup-Datei wählen, Passwort eingeben und alle Schlüssel (inkl. Android-App-Signatur) sind wieder da.",
        )
        self.restore_file_row = self._add_path_row(grp_res, "Backup-Datei (.tpvault.enc)", "", False)
        self.restore_pass_row = Adw.PasswordEntryRow(title="Backup-Passwort")
        self.restore_force_switch = Adw.SwitchRow(title="Vorhandene Schlüssel überschreiben")
        grp_res.add(self.restore_pass_row)
        grp_res.add(self.restore_force_switch)

        btn_res = Gtk.Button(label="Schlüssel jetzt wiederherstellen")
        btn_res.add_css_class("suggested-action")
        btn_res.connect("clicked", self._on_restore_vault_backup)
        grp_res.add(btn_res)
        body.append(grp_res)

        grp_bkp = Adw.PreferencesGroup(
            title="Datenbank sichern, Tests &amp; Protokolle",
            description="Erstellt Sicherheitskopien deiner Datenbank, prüft alle Verbindungen oder zeichnet 15 Sekunden Server-Protokolle auf.",
        )
        self.backup_dir_row = self._add_path_row(
            grp_bkp, "Ordner für Sicherungen", self.cfg["backup_dir"], True, self._on_backup_dir_changed
        )
        r_d1 = Adw.ActionRow(title="Datenbank-Aktionen")
        b_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_exp = Gtk.Button(label="Sicherung herunterladen")
        b_exp.add_css_class("suggested-action")
        b_exp.connect("clicked", self._on_create_d1_backup)
        b_st = Gtk.Button(label="Einträge zählen")
        b_st.connect("clicked", self._on_query_d1_status)
        b_box.append(b_exp)
        b_box.append(b_st)
        r_d1.add_suffix(b_box)
        grp_bkp.add(r_d1)

        self.step6_diag_row = Adw.ActionRow(
            title="Diagnose &amp; Live-Server-Log",
            subtitle="Prüft alle APIs (öffnet Live-Übersicht) oder schneidet 15 Sekunden echte Cloudflare-Worker-Logs mit",
        )
        d_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_all_api = Gtk.Button(label="Alle APIs testen")
        b_all_api.connect("clicked", self._on_run_api_checks)
        b_tail = Gtk.Button(label="Live-Log (15s)")
        b_tail.connect("clicked", self._on_capture_live_logs)
        d_box.append(b_all_api)
        d_box.append(b_tail)
        self.step6_diag_row.add_suffix(d_box)
        grp_bkp.add(self.step6_diag_row)

        self.worker_url_row = Adw.EntryRow(title="Deine Server-Adresse")
        self.worker_url_row.set_text(self.cfg["worker_url"])
        self.worker_url_row.connect("changed", self._on_worker_url_changed)
        btn_h = Gtk.Button(label="Verbindung testen", valign=Gtk.Align.CENTER)
        btn_h.connect("clicked", self._on_check_health)
        self.worker_url_row.add_suffix(btn_h)
        grp_bkp.add(self.worker_url_row)
        body.append(grp_bkp)

        grp_hydra = Adw.PreferencesGroup(
            title="Reserve-Server &amp; Notfall-Kanal",
            description="Hinterlegt verschlüsselte Ersatz-Adressen in deiner Bot-Beschreibung (falls dein Hauptserver nicht erreichbar ist).",
        )
        self.hydra_standby_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Ersatz-Server-Adressen (mit Komma trennen, z. B. https://backup.workers.dev)"),
            "hydra_standby_urls",
        )
        grp_hydra.add(self.hydra_standby_row)

        r_hydra = Adw.ActionRow(
            title="Ersatz-Adressen im Telegram-Bot speichern",
            subtitle="Bestätigt deine Server-Adressen mit deinem Schlüssel &amp; trägt sie in die Bot-Beschreibung ein",
        )
        b_hydra = Gtk.Button(label="Im Bot speichern", valign=Gtk.Align.CENTER)
        b_hydra.add_css_class("suggested-action")
        b_hydra.connect("clicked", self._on_bot_auto_setup)
        r_hydra.add_suffix(b_hydra)
        grp_hydra.add(r_hydra)

        self.rec_beacon_row = Adw.EntryRow(title="Notfall-Kanal-ID (-100…)")
        self.rec_beacon_row.set_text(self.cfg.get("beacon_chat_id", ""))
        b_beacon = Gtk.Button(label="Speichern", valign=Gtk.Align.CENTER)
        b_beacon.connect("clicked", self._on_save_beacon_config)
        self.rec_beacon_row.add_suffix(b_beacon)
        grp_hydra.add(self.rec_beacon_row)
        body.append(grp_hydra)

        grp_shamir = Adw.PreferencesGroup(
            title="Notfall-Codes aufteilen (2 von 3 für Vertraute)",
            description="Teilt deinen Hauptschlüssel in 3 Notfall-Codes. Beliebige 2 davon reichen zur Rettung — 1 Code allein verrät nichts.",
        )
        r_sh = Adw.ActionRow(
            title="Notfall-Codes erstellen oder wiederherstellen",
            subtitle="Speichert 3 Text-Codes geschützt auf diesem PC (jeweils 1 Code an 3 vertraute Personen geben)",
        )
        sh_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_sh_split = Gtk.Button(label="2-aus-3 Codes erzeugen")
        b_sh_split.add_css_class("suggested-action")
        b_sh_split.connect("clicked", self._on_shamir_split)
        b_sh_rec = Gtk.Button(label="Aus Codes retten")
        b_sh_rec.connect("clicked", self._on_shamir_recover)
        sh_box.append(b_sh_split)
        sh_box.append(b_sh_rec)
        r_sh.add_suffix(sh_box)
        grp_shamir.add(r_sh)
        self.shamir_out_row = Adw.ActionRow(
            title="Letzte erzeugte Notfall-Codes",
            subtitle="Noch nicht erzeugt",
        )
        grp_shamir.add(self.shamir_out_row)
        body.append(grp_shamir)

        grp_vault_db = Adw.PreferencesGroup(
            title="Komplett-Sicherung &amp; Offline-Notfall-Datei",
            description="Sichert alle verschlüsselten Tabellen in einer Datei, spielt sie bei Bedarf zurück oder erstellt eine Notfall-Kopie für Telegram.",
        )
        r_vdb = Adw.ActionRow(title="Komplett-Sicherung &amp; Notfall-Datei")
        v_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_vexp = Gtk.Button(label="Sicherung erstellen")
        b_vexp.connect("clicked", self._on_vault_export)
        b_vres = Gtk.Button(label="Sicherung einspielen")
        b_vres.connect("clicked", self._on_vault_restore)
        b_emg = Gtk.Button(label="Notfall-Datei bauen")
        b_emg.add_css_class("suggested-action")
        b_emg.connect("clicked", self._on_build_emergency_db)
        v_box.append(b_vexp)
        v_box.append(b_vres)
        v_box.append(b_emg)
        r_vdb.add_suffix(v_box)
        grp_vault_db.add(r_vdb)
        body.append(grp_vault_db)

    def _build_step_offline_central(self) -> None:
        _, body = self._make_step_page("offline", None)

        grp_guard = Adw.PreferencesGroup(
            title="1. Automatischer Spam- &amp; Sperrschutz",
            description="Schützt deine Telegram-Konten &amp; Bots automatisch vor Wartezeiten und Sperren — ganz ohne dein Zutun.",
        )
        for g_title, g_sub in (
            ("⏳ Automatische Pause bei Telegram-Limits", "Wenn Telegram eine Pause verlangt, wartet der Server automatisch etwas länger ab."),
            ("⏱️ Gleichmäßiges Sendetempo", "Größere Aufgaben werden ruhig nacheinander statt alle auf einmal versendet."),
            ("🧢 Begrenzte Bot-Anzahl pro Kanal", "Verhindert, dass zu viele Bots in einem Kanal landen und blockiert werden."),
        ):
            grp_guard.add(Adw.ActionRow(title=g_title, subtitle=g_sub))

        r_ab_live = Adw.ActionRow(
            title="Schutzstatus prüfen",
            subtitle="Prüft alle Bots auf aktive Wartezeiten und testet deinen Server",
        )
        self.ab_live_status_row = r_ab_live
        b_ab = Gtk.Button(label="Jetzt prüfen", valign=Gtk.Align.CENTER)
        b_ab.add_css_class("suggested-action")
        b_ab.connect("clicked", self._on_check_antiban_status)
        r_ab_live.add_suffix(b_ab)
        grp_guard.add(r_ab_live)
        body.append(grp_guard)

        grp_vault = Adw.PreferencesGroup(
            title="2. Lokaler Film-Speicher für den PC (optional)",
            description="Nur nötig, wenn du Filme direkt vom PC ans Heim-WLAN senden willst. Handy &amp; Fire TV speichern Offline-Filme selbst.",
        )
        self.offline_space_row = Adw.ActionRow(
            title="Freier Speicherplatz",
            subtitle="Wird berechnet…",
        )
        grp_vault.add(self.offline_space_row)

        self.offline_disk_bar = Gtk.LevelBar(min_value=0.0, max_value=1.0, value=0.0)
        self.offline_disk_bar.set_margin_start(12)
        self.offline_disk_bar.set_margin_end(12)
        self.offline_disk_bar.set_margin_top(6)
        self.offline_disk_bar.set_margin_bottom(6)
        grp_vault.add(self.offline_disk_bar)

        r_ov_act = Adw.ActionRow(title="Speicher-Aktionen", subtitle="Importiert einen Film-Ordner, prüft Dateien auf Fehler oder öffnet den Ordner")
        ov_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_ov_imp = Gtk.Button(label="Ordner importieren")
        b_ov_imp.add_css_class("suggested-action")
        b_ov_imp.connect("clicked", self._on_import_offline_chunks)
        b_ov_ref = Gtk.Button(label="Aktualisieren")
        b_ov_ref.connect("clicked", self._on_refresh_offline_vault)
        b_ov_sha = Gtk.Button(label="Dateien prüfen")
        b_ov_sha.connect("clicked", self._on_verify_offline_vault_sha256)
        b_ov_open = Gtk.Button(label="Ordner öffnen")
        b_ov_open.connect("clicked", self._on_open_offline_vault_dir)
        ov_box.append(b_ov_imp)
        ov_box.append(b_ov_ref)
        ov_box.append(b_ov_sha)
        ov_box.append(b_ov_open)
        r_ov_act.add_suffix(ov_box)
        grp_vault.add(r_ov_act)

        self._offline_vault_rows: List[Gtk.Widget] = []
        self.offline_vault_list_exp = Adw.ExpanderRow(
            title="Gespeicherte Offline-Filme",
            subtitle="Klicke auf „Aktualisieren“, um gespeicherte Filme anzuzeigen",
        )
        grp_vault.add(self.offline_vault_list_exp)
        body.append(grp_vault)

        grp_lan = Adw.PreferencesGroup(
            title="3. Direkt ans Heim-WLAN senden (PC → TV / Handy)",
            description="Sendet lokal gespeicherte Filme verschlüsselt direkt über dein WLAN — nur an deine eigenen Geräte.",
        )
        self.lan_beam_status_row = Adw.ActionRow(
            title="Status der WLAN-Übertragung",
            subtitle="⚪ Gestoppt — drücke „Starten“, um Filme im Heim-WLAN freizugeben",
        )
        lan_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.lan_copy_btn = Gtk.Button(icon_name="edit-copy-symbolic")
        self.lan_copy_btn.add_css_class("flat")
        self.lan_copy_btn.set_sensitive(False)
        self.lan_copy_btn.connect("clicked", self._on_copy_lan_beam_addr)
        self.lan_toggle_btn = Gtk.Button(label="Starten")
        self.lan_toggle_btn.add_css_class("suggested-action")
        self.lan_toggle_btn.connect("clicked", self._on_toggle_lan_beam)
        lan_box.append(self.lan_copy_btn)
        lan_box.append(self.lan_toggle_btn)
        self.lan_beam_status_row.add_suffix(lan_box)
        grp_lan.add(self.lan_beam_status_row)
        r_lan_tv = Adw.ActionRow(
            title="Empfang auf TV oder Handy",
            subtitle="Öffne in der App: ☰ Menü → 📦 Offline &amp; Heim-WLAN → Empfänger-Modus und gib die Adresse oben ein.",
        )
        grp_lan.add(r_lan_tv)
        body.append(grp_lan)
