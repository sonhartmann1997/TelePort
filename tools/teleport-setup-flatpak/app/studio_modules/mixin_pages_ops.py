"""TelePort Setup Studio — PagesOpsMixin: UI builder methods for Friends & Devices, Recovery & Backup, and Offline & Home-WLAN steps."""

from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

class PagesOpsMixin:
    def _build_step_admin(self) -> None:
        _, body = self._make_step_page("admin", ("recovery", "Weiter zu Sicherung & Notfall →"))

        self._adm_exp_loaded: Dict[str, bool] = {}
        self._adm_stats_refresh_in_flight: bool = False
        self._last_directory_loaded_mono: float = 0.0
        self._last_vip_invites_data: List[dict] = []
        self._last_vip_club_cards_data: List[dict] = []
        self._adm_manual_tg_updating: bool = False
        self._adm_manual_tg_contacts: List[Tuple[str, str, str]] = []

        def _make_refresh_icon_btn(tooltip_txt: str, cb) -> Gtk.Button:
            btn = Gtk.Button(icon_name="view-refresh-symbolic", valign=Gtk.Align.CENTER)
            btn.add_css_class("flat")
            btn.set_tooltip_text(tooltip_txt)
            btn.connect("clicked", cb)
            return btn

        grp_stats = Adw.PreferencesGroup(
            title="Live-Überblick",
            description="Liest den aktuellen Stand direkt aus deiner Datenbank — ohne Filmtitel auf Cloudflare zu entschlüsseln.",
        )
        self.adm_stats_row = Adw.ActionRow(
            title="Datenbank- &amp; Katalog-Stand",
            subtitle="Wird beim Öffnen automatisch im Hintergrund geladen",
        )
        self.adm_stats_row.add_suffix(
            _make_refresh_icon_btn("Datenbank-Überblick jetzt aktualisieren", self._on_admin_load_db_stats)
        )
        grp_stats.add(self.adm_stats_row)

        self.adm_stat_catalog_row = Adw.ActionRow(title="🎬 Katalog &amp; Stream-Quellen", subtitle="Wird geladen…")
        self.adm_stat_users_row = Adw.ActionRow(title="👥 Nutzer, Geräte &amp; Schlüssel", subtitle="Wird geladen…")
        self.adm_stat_channels_row = Adw.ActionRow(title="📡 Speicher-Kanäle &amp; Datenbank-Größe", subtitle="Wird geladen…")
        grp_stats.add(self.adm_stat_catalog_row)
        grp_stats.add(self.adm_stat_users_row)
        grp_stats.add(self.adm_stat_channels_row)
        body.append(grp_stats)

        # --- Alltag: Neue Einladung, 6-Ziffern-Code prüfen & eingeklappte Weitere Zugangsarten ---
        grp_vip_cockpit = Adw.PreferencesGroup(
            title="Freunde einladen &amp; 6-Ziffern-Code prüfen",
            description="Familie &amp; Freunde per 1-Klick-Einladung oder 6-stelligem Live-Code (3 Symbole vergleichen) freischalten.",
        )

        vip_inv_row = Adw.ActionRow(
            title="Neue Einladung",
            subtitle="Einfach Namen eingeben (z. B. Oma) — erstellt Link, QR-Code &amp; fertige Nachricht",
        )
        btn_vip_new = Gtk.Button(label="Neue Einladung erstellen", valign=Gtk.Align.CENTER)
        btn_vip_new.add_css_class("suggested-action")
        btn_vip_new.connect("clicked", self._on_open_create_vip_invite_dialog)
        vip_inv_row.add_suffix(btn_vip_new)
        grp_vip_cockpit.add(vip_inv_row)

        # Kopier- & QR-Leiste für die zuletzt erstellte ★ VIP-Einladung (erst sichtbar nach Erstellung in dieser Sitzung)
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
            title="Letzte Einladung &amp; Kopier-Links",
            subtitle="Nur in dieser Sitzung sichtbar",
        )
        self.vip_last_invite_exp.set_visible(False)
        btn_vip_last_qr = Gtk.Button(label="QR-Code", valign=Gtk.Align.CENTER)
        btn_vip_last_qr.set_tooltip_text("QR-Code & Kopier-Dialog der letzten Einladung erneut öffnen")
        btn_vip_last_qr.connect("clicked", self._on_show_last_vip_invite_qr_dialog)
        self.vip_last_invite_exp.add_suffix(btn_vip_last_qr)

        def _make_vip_copy_row(
            title: str, key: str, toast_ok: str, *, with_step2_btn: bool = False
        ) -> Tuple[Adw.ActionRow, Gtk.Button, Optional[Gtk.Button]]:
            row = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="—")
            sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)
            step2_btn: Optional[Gtk.Button] = None
            if with_step2_btn:
                step2_btn = Gtk.Button(label="Server & Bot öffnen", valign=Gtk.Align.CENTER)
                step2_btn.add_css_class("flat")
                step2_btn.set_tooltip_text("Öffnet „Einrichtung: Server & Bot“, um den Bot-Namen zu ergänzen")
                step2_btn.set_visible(False)
                step2_btn.connect("clicked", lambda _b: self._go_to_step("cloudflare"))
                sfx.append(step2_btn)
            btn = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            btn.add_css_class("flat")
            btn.set_tooltip_text(f"{title} kopieren")
            btn.connect(
                "clicked",
                lambda _b, k=key, ok_msg=toast_ok: (
                    self._copy_text_to_clipboard(self._last_vip_invite.get(k, ""), ok_msg)
                    if self._last_vip_invite.get(k, "")
                    else self.show_toast("Bitte zuerst oben eine Einladung erstellen.")
                ),
            )
            sfx.append(btn)
            row.add_suffix(sfx)
            self.vip_last_invite_exp.add_row(row)
            return row, btn, step2_btn

        self.vip_last_magic_row, _, _ = _make_vip_copy_row(
            "1-Klick-Zauberlink (Browser)",
            "magic_link",
            "1-Klick-Zauberlink kopiert!",
        )
        self.vip_last_code_row, _, _ = _make_vip_copy_row(
            "Zugangscode (zum Einfügen in der App)",
            "copyable_code",
            "Zugangscode kopiert!",
        )
        self.vip_last_tma_row, self.vip_last_tma_copy_btn, self.vip_last_tma_step2_btn = _make_vip_copy_row(
            "Telegram Mini-App-Link",
            "telegram_tma_link",
            "Telegram Mini-App-Link kopiert!",
            with_step2_btn=True,
        )
        self.vip_last_bot_row, self.vip_last_bot_copy_btn, self.vip_last_bot_step2_btn = _make_vip_copy_row(
            "Telegram Bot-Chat-Link (für Bot-Versand)",
            "telegram_bot_link",
            "Telegram Bot-Chat-Link kopiert!",
            with_step2_btn=True,
        )
        self.vip_last_wa_row, _, _ = _make_vip_copy_row(
            "WhatsApp / SMS / Browser-Nachricht",
            "whatsapp_share_text",
            "WhatsApp-/SMS-Nachricht kopiert!",
        )
        self.vip_last_tg_row, _, _ = _make_vip_copy_row(
            "Telegram-Nachricht (Link + Code)",
            "telegram_share_text",
            "Telegram-Nachricht kopiert!",
        )
        grp_vip_cockpit.add(self.vip_last_invite_exp)

        self._vip_invites_rows: List[Gtk.Widget] = []
        self.vip_invites_exp = Adw.ExpanderRow(
            title="Offene Einladungen",
            subtitle="Aufklappen, um Status zu prüfen oder eine Einladung abzubrechen",
        )
        self.vip_invites_exp.add_suffix(
            _make_refresh_icon_btn(
                "Offene Einladungen aktualisieren",
                lambda b: (self.vip_invites_exp.set_expanded(True), self._on_vip_list_invites(b)),
            )
        )
        self._bind_expander_autoload(self.vip_invites_exp, "vip_invites", lambda: self._on_vip_list_invites())
        grp_vip_cockpit.add(self.vip_invites_exp)

        # 6-Ziffern-Code prüfen (Telefon-Hilfe, Fire TV & verlorenes Handy)
        self.vip_live_code_row = Adw.EntryRow(title="6-Ziffern-Code prüfen (Telefon-Hilfe / Fire TV / neues Handy)")
        self.vip_live_code_row.connect("entry-activated", self._on_vip_lookup_live_pairing)
        btn_live_lookup = Gtk.Button(label="Code prüfen", valign=Gtk.Align.CENTER)
        btn_live_lookup.add_css_class("suggested-action")
        btn_live_lookup.connect("clicked", self._on_vip_lookup_live_pairing)
        self.vip_live_code_row.add_suffix(btn_live_lookup)
        grp_vip_cockpit.add(self.vip_live_code_row)

        self._active_live_pairing_ticket: Optional[dict] = None
        self._live_pairing_target_choices: List[Tuple[str, List[Tuple[str, str]], str]] = []
        self._live_pairing_replace_devices: List[Tuple[str, str]] = []
        self._live_pairing_last_user_uh: Optional[Tuple[str, str]] = None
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

        self.vip_live_name_row = Adw.EntryRow(title="Geräte- / Kontaktname (optional — z. B. Wohnzimmer TV)")
        live_card_box.append(self.vip_live_name_row)

        self.vip_live_user_combo = Adw.ComboRow(title="Bestehendem Konto zuordnen (optional)")
        self.vip_live_user_model = Gtk.StringList.new(["Neues Mitglieds-Konto automatisch anlegen"])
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
        self.vip_live_approve_btn = Gtk.Button(label="Symbole stimmen — Gerät freigeben")
        self.vip_live_approve_btn.add_css_class("suggested-action")
        self.vip_live_approve_btn.connect("clicked", self._on_vip_approve_live_pairing)
        live_act_bar.append(btn_live_clear)
        live_act_bar.append(self.vip_live_approve_btn)
        live_card_box.append(live_act_bar)

        self.vip_live_card_row.set_child(live_card_box)
        grp_vip_cockpit.add(self.vip_live_card_row)

        # Eingeklappt: Weitere Zugangsarten (Clubkarte, Manuelle Telegram-ID, Gastpässe)
        self.adm_more_access_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Weitere Zugangsarten"),
            subtitle=GLib.markup_escape_text("Clubkarte (druckbar), manuelle Telegram-ID & Gastpässe"),
        )
        self.adm_more_access_exp.set_expanded(False)

        # 1) Clubkarte (druckbar)
        club_create_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Clubkarte (druckbar)"),
            subtitle=GLib.markup_escape_text("Scheckkarte (85,6 × 54 mm) zum Ausdrucken mit QR-Code & 16-Zeichen-Code"),
        )
        btn_club_create = Gtk.Button(label="Clubkarte erstellen & drucken", valign=Gtk.Align.CENTER)
        btn_club_create.add_css_class("suggested-action")
        btn_club_create.set_tooltip_text(
            "Öffnet den Clubkarten-Dialog für eine druckbare Scheckkarte mit QR-Code & 16-Zeichen-Code"
        )
        btn_club_create.connect("clicked", self._on_vip_create_club_card)
        club_create_row.add_suffix(btn_club_create)
        self.adm_more_access_exp.add_row(club_create_row)

        self._vip_club_rows: List[Gtk.Widget] = []
        self.vip_club_exp = Adw.ExpanderRow(
            title="Aktive Clubkarten",
            subtitle="Aufklappen, um Druckdatei erneut zu öffnen oder verlorene Karte zu sperren",
        )
        self.vip_club_exp.add_suffix(
            _make_refresh_icon_btn(
                "Clubkarten aktualisieren",
                lambda b: (self.vip_club_exp.set_expanded(True), self._on_vip_list_club_cards(b)),
            )
        )
        self._bind_expander_autoload(self.vip_club_exp, "vip_club", lambda: self._on_vip_list_club_cards())
        self.adm_more_access_exp.add_row(self.vip_club_exp)

        # 2) Manuelle Telegram-ID
        self.adm_manual_tg_exp = Adw.ExpanderRow(
            title="Manuelle Telegram-ID",
            subtitle="Rolle ändern, Mitglied mit Film-Schlüssel anlegen oder sofort sperren",
        )
        self.adm_manual_tg_exp.set_expanded(False)
        self.adm_manual_tg_exp.connect(
            "notify::expanded",
            lambda r, _p: self._refresh_manual_tg_contacts_picker() if r.get_expanded() else None,
        )

        self.adm_tg_contact_combo = Adw.ComboRow(
            title="Aus Adressbuch / Verzeichnis wählen (optional)",
            subtitle="Füllt Telegram-ID, Spitzname, Rolle &amp; Status automatisch vor",
        )
        self.adm_tg_contact_combo.set_model(Gtk.StringList.new(["— Manuell eingeben —"]))
        self.adm_tg_contact_combo.connect("notify::selected", self._on_manual_tg_contact_selected)
        self.adm_manual_tg_exp.add_row(self.adm_tg_contact_combo)

        self.adm_tg_id_row = Adw.EntryRow(title="Telegram-Benutzer-ID (nur Ziffern, z. B. 123456789)")
        self.adm_tg_id_status_pill = Gtk.Label(label="", valign=Gtk.Align.CENTER, visible=False)
        self.adm_tg_id_status_pill.add_css_class("tp-pill")
        self.adm_tg_id_row.add_suffix(self.adm_tg_id_status_pill)
        self.adm_tg_id_row.connect("changed", self._on_manual_tg_id_changed)
        self.adm_manual_tg_exp.add_row(self.adm_tg_id_row)

        self.adm_tg_label_row = Adw.EntryRow(title="Spitzname / Notiz (bleibt nur lokal auf diesem PC)")
        self._set_tip(
            self.adm_tg_label_row,
            "Wird nur lokal in deinem geschützten Tresor-Adressbuch gespeichert, damit du in der Liste sofort Namen statt Nummern siehst.",
        )
        self.adm_manual_tg_exp.add_row(self.adm_tg_label_row)

        self.adm_role_row = Adw.ComboRow(title="Berechtigung (Rolle)")
        self.adm_role_codes = ["member", "trusted", "admin"]
        self.adm_role_model = Gtk.StringList.new([
            "Mitglied (Standard)",
            "Vertrauenswürdig (darf hochladen)",
            "Admin (volle Rechte)",
        ])
        self.adm_role_row.set_model(self.adm_role_model)
        self.adm_manual_tg_exp.add_row(self.adm_role_row)

        self.adm_status_row = Adw.ComboRow(title="Zugangs-Status")
        self.adm_status_codes = ["active", "revoked", "shadow_quarantine"]
        self.adm_status_model = Gtk.StringList.new([
            "Aktiv (Zugang erlaubt)",
            "Gesperrt (Zugang widerrufen)",
            "Schatten-Quarantäne (still blockiert)",
        ])
        self.adm_status_row.set_model(self.adm_status_model)
        self.adm_manual_tg_exp.add_row(self.adm_status_row)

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
        self.adm_manual_tg_exp.add_row(u_btn_row)
        self.adm_more_access_exp.add_row(self.adm_manual_tg_exp)

        # 3) Gastpässe (24h / 7 Tage, widerrufbar)
        self._adm_guest_pass_rows: List[Gtk.Widget] = []
        self.adm_guest_passes_list_exp = Adw.ExpanderRow(
            title="Gastpässe (24h / 7 Tage, widerrufbar)",
            subtitle="Aufklappen, um aktive &amp; vergangene Gastpässe zu laden oder sofort zu sperren",
        )
        self.adm_guest_passes_list_exp.add_suffix(
            _make_refresh_icon_btn(
                "Gastpässe aktualisieren",
                lambda b: (self.adm_guest_passes_list_exp.set_expanded(True), self._on_admin_list_guest_passes(b)),
            )
        )
        self._bind_expander_autoload(
            self.adm_guest_passes_list_exp, "guest_passes", lambda: self._on_admin_list_guest_passes()
        )
        self.adm_more_access_exp.add_row(self.adm_guest_passes_list_exp)

        grp_vip_cockpit.add(self.adm_more_access_exp)
        body.append(grp_vip_cockpit)

        # --- Nutzer-/Geräteliste (standardmäßig offen) ---
        grp_dev = Adw.PreferencesGroup(
            title="Nutzer- &amp; Geräteliste",
        )
        self.adm_devices_row = Adw.ActionRow(
            title="Alle Nutzer &amp; Geräte",
            subtitle="Wird beim Öffnen automatisch geladen",
        )
        dev_top_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_self_qr = Gtk.Button(label="Mein Handy koppeln")
        b_self_qr.set_tooltip_text("Erstellt eine 1-Klick-Hauptgeräte-Einladung (QR & Link) für dein eigenes Admin-Gerät")
        b_self_qr.connect("clicked", self._on_admin_invite_self_device)
        b_list = Gtk.Button(label="Aktualisieren")
        b_list.connect("clicked", self._on_admin_list_devices)
        dev_top_box.append(b_self_qr)
        dev_top_box.append(b_list)
        self.adm_devices_row.add_suffix(dev_top_box)
        grp_dev.add(self.adm_devices_row)

        dev_maint_exp = Adw.ExpanderRow(
            title="Sicherheit &amp; Wartung",
            subtitle="Film-Schlüssel wechseln, Bot-Verbindung &amp; Rettungsschlüssel",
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
            title="Rettungsschlüssel",
            subtitle="Ermöglicht die Wiederherstellung von Merklisten, falls ein Handy verloren geht",
        )
        b_escrow_init = Gtk.Button(label="Initialisieren / Prüfen", valign=Gtk.Align.CENTER)
        b_escrow_init.connect("clicked", self._on_admin_init_escrow_key)
        self.escrow_key_row.add_suffix(b_escrow_init)
        dev_maint_exp.add_row(self.escrow_key_row)

        r_prune_local = Adw.ActionRow(
            title=GLib.markup_escape_text("Lokale Einladungs- & Clubkarten-Reste aufräumen"),
            subtitle=GLib.markup_escape_text("Entfernt abgelaufene/gesperrte Einträge sicher (0600) und warnt bei alten Clubkarten-HTML-Dateien"),
        )
        b_prune_local = Gtk.Button(label="Aufräumen", valign=Gtk.Align.CENTER)
        b_prune_local.set_tooltip_text("Bereinigt abgelaufene Einladungen, Clubkarten und verwaiste offene PSKs im lokalen Tresor")
        b_prune_local.connect("clicked", self._on_vip_prune_local_stores)
        r_prune_local.add_suffix(b_prune_local)
        dev_maint_exp.add_row(r_prune_local)

        grp_dev.add(dev_maint_exp)
        body.append(grp_dev)

        # Cockpit Search, Sort & Filter Bar (Client-side, 0 server latency)
        cockpit_ctrl_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        search_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        self.adm_search_entry = Gtk.SearchEntry()
        self.adm_search_entry.set_placeholder_text("Nach Spitzname, Gerät, Plattform oder Telegram-ID suchen…")
        self.adm_search_entry.set_hexpand(True)
        self.adm_search_entry.connect("search-changed", self._on_cockpit_search_changed)
        search_row.append(self.adm_search_entry)

        self.adm_sort_codes = [
            "last_active",
            "name_asc",
            "role",
            "status",
            "devices_desc",
            "newest",
        ]
        self.adm_sort_dropdown = Gtk.DropDown.new_from_strings([
            "Sortieren: Zuletzt aktiv",
            "Sortieren: Name (A–Z)",
            "Sortieren: Rolle",
            "Sortieren: Status",
            "Sortieren: Meiste Geräte",
            "Sortieren: Neueste Konten",
        ])
        self.adm_sort_dropdown.set_selected(0)
        self.adm_sort_dropdown.set_tooltip_text("Sortierung der Nutzer-Karten im Cockpit wählen")
        self.adm_sort_dropdown.connect("notify::selected", self._on_cockpit_sort_changed)
        search_row.append(self.adm_sort_dropdown)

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
        for f_key, f_lbl, f_tip in (
            ("all", "Alle", "Alle Nutzerkonten und Sitzungen anzeigen"),
            ("waiting", "Wartet", "Nur Sitzungen anzeigen, die noch auf einen Film-Schlüssel warten"),
            ("active", "Aktiv", "Nur aktive, mit Film-Schlüssel versorgte Sitzungen anzeigen"),
            ("revoked", "Widerrufen", "Nur ausgeloggte oder dauerhaft gebannte Sitzungen anzeigen"),
            ("has_password", "Passwort", "Nur Konten mit aktiviertem Browser-Passwort-Login anzeigen"),
            ("quarantine", "Quarantäne", "Nur Nutzerkonten in Schatten-Quarantäne anzeigen"),
            ("banned", "Gesperrt", "Nur dauerhaft gesperrte Nutzerkonten anzeigen"),
        ):
            tb = Gtk.ToggleButton(label=f_lbl)
            tb.set_active(f_key == "all")
            tb.set_tooltip_text(f_tip)
            tb.connect("toggled", self._on_cockpit_filter_toggled, f_key)
            self.adm_filter_btns[f_key] = tb
            filter_row.append(tb)
        filter_bar.append(filter_row)

        self.adm_orphans_toggle = Gtk.ToggleButton(label="Verwaiste Platzhalter (0)")
        self.adm_orphans_toggle.set_active(False)
        self.adm_orphans_toggle.set_visible(False)
        self.adm_orphans_toggle.set_tooltip_text(
            "Leere Browser-Konten ohne aktive Geräte ein- oder ausblenden"
        )
        self.adm_orphans_toggle.connect("toggled", self._on_cockpit_orphans_toggled)
        filter_bar.append(self.adm_orphans_toggle)

        self.adm_cleanup_orphans_btn = Gtk.Button(label="Platzhalter bereinigen")
        self.adm_cleanup_orphans_btn.add_css_class("destructive-action")
        self.adm_cleanup_orphans_btn.set_visible(False)
        self.adm_cleanup_orphans_btn.set_tooltip_text(
            "Entfernt alle leeren Browser-Konten ohne aktive Geräte und ohne aktive Clubkarten aus der Datenbank"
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
            subtitle=GLib.markup_escape_text("Rohes Verzeichnis-JSON"),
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
            "Film-Speicher (speichert Filme)",
            "Freundes-Eingang (nimmt Weiterleitungen an)",
            "Admin-Protokoll",
        ])
        self.adm_channel_role_row.set_model(self.adm_channel_role_model)
        grp_ch.add(self.adm_channel_role_row)

        r_ch_act = Adw.ActionRow(
            title="Kanäle erkennen oder speichern",
            subtitle="Liest alle -100… Kanal-IDs lokal aus deiner Katalog-Datei aus (auf Cloudflare sind sie verschlüsselt)",
        )
        ch_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_ch_scan = Gtk.Button(label="Aus Datei erkennen")
        b_ch_scan.connect("clicked", self._on_admin_scan_channels_from_file)
        b_ch_add = Gtk.Button(label="Kanal speichern")
        b_ch_add.add_css_class("suggested-action")
        b_ch_add.connect("clicked", self._on_admin_add_storage_channel)
        ch_box.append(b_ch_scan)
        ch_box.append(b_ch_add)
        r_ch_act.add_suffix(ch_box)
        grp_ch.add(r_ch_act)

        self._adm_channel_rows: List[Gtk.Widget] = []
        self.adm_channels_list_exp = Adw.ExpanderRow(
            title="Gespeicherte Kanäle in der Cloud",
            subtitle="Wird automatisch geladen — zum Anzeigen aufklappen",
        )
        self.adm_channels_list_exp.add_suffix(
            _make_refresh_icon_btn(
                "Gespeicherte Kanäle aktualisieren",
                lambda b: (self.adm_channels_list_exp.set_expanded(True), self._on_admin_list_storage_channels(b)),
            )
        )
        self._bind_expander_autoload(
            self.adm_channels_list_exp, "channels", lambda: self._on_admin_list_storage_channels(), requires_d1=True
        )
        grp_ch.add(self.adm_channels_list_exp)
        body.append(grp_ch)

        grp_bots = Adw.PreferencesGroup(
            title="Zusatz-Bots &amp; Freunde verbinden",
            description="Verteile Streams auf mehrere Bots (weniger Wartezeit) oder verbinde Server von Freunden — ohne Bot-Tokens zu tauschen.",
        )
        self.adm_bot_mode_codes = ["delivery", "transfer", "federated_peer"]
        self.adm_bot_mode_row = Adw.ComboRow(title="Aufgabe")
        self.adm_bot_mode_row.set_model(Gtk.StringList.new([
            "Eigener Zusatz-Bot (Versand)",
            "Übertragungs-Bot (Eingang → Film-Kanal)",
            "Freundes-Bot (ohne Token-Tausch)",
        ]))
        self.adm_bot_mode_row.connect("notify::selected", self._on_adm_bot_mode_changed)

        self.adm_bot_token_row = Adw.PasswordEntryRow(title="Bot-Token (prüft automatisch Name &amp; Kurzname)")
        self.adm_bot_token_status_pill = self._make_status_pill("", "tp-pill-neutral")
        self.adm_bot_token_status_pill.set_visible(False)
        self.adm_bot_token_row.add_suffix(self.adm_bot_token_status_pill)
        self.adm_bot_token_row.connect("changed", self._on_adm_bot_token_changed)

        self.adm_bot_peer_origin_row = Adw.EntryRow(title="Server-Adresse des Freundes (https://…)")
        self.adm_bot_peer_origin_row.connect("changed", self._on_adm_bot_peer_origin_changed)

        self.adm_bot_id_row = Adw.EntryRow(title="Eindeutiger Kurzname (z. B. main_bot oder max)")
        self.adm_bot_user_row = Adw.EntryRow(title="Telegram Bot-Name ohne @ (z. B. mein_stream_bot)")
        self.adm_bot_channels_row = Adw.EntryRow(title="Erlaubte Kanal-IDs (mit Komma trennen, z. B. -100…)")
        self.adm_bot_channels_row.connect("changed", self._on_adm_bot_channels_changed)

        self.adm_bot_zone_row = Adw.EntryRow(title="Zone (Standard: eu-central)")
        self.adm_bot_zone_row.set_text("eu-central")
        self.adm_bot_adv_exp = Adw.ExpanderRow(
            title="Erweitert",
            subtitle="Region/Zone für Bot-Routing (Standard: eu-central)",
        )
        self.adm_bot_adv_exp.set_expanded(False)
        self.adm_bot_adv_exp.add_row(self.adm_bot_zone_row)

        for br in (
            self.adm_bot_mode_row,
            self.adm_bot_token_row,
            self.adm_bot_peer_origin_row,
            self.adm_bot_id_row,
            self.adm_bot_user_row,
            self.adm_bot_channels_row,
            self.adm_bot_adv_exp,
        ):
            grp_bots.add(br)

        self._on_adm_bot_mode_changed()

        r_bot_act = Adw.ActionRow(title="Bot-Pool verwalten", subtitle="Max. 5 Bots pro Film-Kanal · weicht bei Telegram-Sendepausen automatisch aus")
        b_bot_save = Gtk.Button(label="Bot speichern", valign=Gtk.Align.CENTER)
        b_bot_save.add_css_class("suggested-action")
        b_bot_save.connect("clicked", self._on_admin_upsert_bot)
        r_bot_act.add_suffix(b_bot_save)
        grp_bots.add(r_bot_act)

        self._adm_bot_rows: List[Gtk.Widget] = []
        self.adm_bots_list_exp = Adw.ExpanderRow(
            title="Geladene Bots im Pool",
            subtitle="Aufklappen, um Bots im Pool zu laden",
        )
        self.adm_bots_list_exp.add_suffix(
            _make_refresh_icon_btn(
                "Bot-Pool aktualisieren",
                lambda b: (self.adm_bots_list_exp.set_expanded(True), self._on_admin_list_bots(b)),
            )
        )
        self._bind_expander_autoload(self.adm_bots_list_exp, "bots", lambda: self._on_admin_list_bots())
        grp_bots.add(self.adm_bots_list_exp)
        body.append(grp_bots)

        grp_mesh_heal = Adw.PreferencesGroup(
            title="Eingesandte Filme &amp; automatische Reparatur",
            description="Zeigt eingesandte Filme, Vorschläge von Freunden und laufende Reparaturen.",
        )
        r_mesh_act = Adw.ActionRow(
            title="Reparatur- &amp; Kopier-Schritt",
            subtitle="Führt bei Bedarf sofort einen Reparatur-Schritt auf dem Server aus",
        )
        b_mesh_step = Gtk.Button(label="1 Schritt ausführen", valign=Gtk.Align.CENTER)
        b_mesh_step.add_css_class("suggested-action")
        b_mesh_step.connect("clicked", self._on_admin_replication_step)
        r_mesh_act.add_suffix(b_mesh_step)
        grp_mesh_heal.add(r_mesh_act)

        self.adm_airlock_row = Adw.ActionRow(title="Eingangs-Prüfung &amp; Reparatur-Aufträge", subtitle="Wird beim Aufklappen unten geladen")
        grp_mesh_heal.add(self.adm_airlock_row)

        self._adm_proposal_rows: List[Gtk.Widget] = []
        self.adm_proposals_exp = Adw.ExpanderRow(
            title="Vorschläge von Freunden",
            subtitle="Aufklappen, um Eingangs-Prüfung, Vorschläge &amp; Reparaturen zu laden",
        )
        self.adm_proposals_exp.add_suffix(
            _make_refresh_icon_btn(
                "Eingangs-Prüfung, Vorschläge & Reparaturen aktualisieren",
                lambda b: (self.adm_proposals_exp.set_expanded(True), self._on_admin_load_mesh_status(b)),
            )
        )
        self._bind_expander_autoload(self.adm_proposals_exp, "proposals", lambda: self._on_admin_load_mesh_status())
        grp_mesh_heal.add(self.adm_proposals_exp)
        body.append(grp_mesh_heal)

        grp_wishes = Adw.PreferencesGroup(
            title="Filmwünsche",
            description="Lädt Filmwünsche deiner Nutzer vom Server und entschlüsselt sie nur auf diesem PC.",
        )
        self._adm_wish_rows: List[Gtk.Widget] = []
        self.adm_wishes_list_exp = Adw.ExpanderRow(
            title="Geladene Filmwünsche",
            subtitle="Aufklappen, um Filmwünsche lokal entschlüsselt zu laden",
        )
        self.adm_wishes_list_exp.add_suffix(
            _make_refresh_icon_btn(
                "Filmwünsche aktualisieren",
                lambda b: (self.adm_wishes_list_exp.set_expanded(True), self._on_admin_list_wishes(b)),
            )
        )
        self._bind_expander_autoload(self.adm_wishes_list_exp, "wishes", lambda: self._on_admin_list_wishes())
        grp_wishes.add(self.adm_wishes_list_exp)
        body.append(grp_wishes)

        self.adm_expert_groups = [
            grp_stats,
            grp_tech,
            grp_wishes,
            grp_ch,
            grp_bots,
            grp_mesh_heal,
        ]
        adm_more_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, halign=Gtk.Align.CENTER)
        adm_more_box.set_margin_top(6)
        self.adm_more_tools_btn = Gtk.ToggleButton(
            label="Weitere Werkzeuge (Überblick, Wünsche, Kanäle, Bots) ▸"
        )
        self.adm_more_tools_btn.add_css_class("flat")
        def _on_adm_more_toggled(btn: Gtk.ToggleButton) -> None:
            show = btn.get_active()
            btn.set_label(
                "Weitere Werkzeuge ausblenden ▾"
                if show
                else "Weitere Werkzeuge (Überblick, Wünsche, Kanäle, Bots) ▸"
            )
            for g in self.adm_expert_groups:
                g.set_visible(show)
        self.adm_more_tools_btn.connect("toggled", _on_adm_more_toggled)
        adm_more_box.append(self.adm_more_tools_btn)
        body.append(adm_more_box)

    def _build_step_recovery(self) -> None:
        _, body = self._make_step_page("recovery", ("offline", "Weiter zu Offline & Heim-WLAN →"))

        grp_res = Adw.PreferencesGroup(
            title="Tresor-Backup wiederherstellen",
            description="Wenn du einen neuen PC hast: Backup-Datei wählen, Passwort eingeben und alle Schlüssel (inkl. Android-App-Signatur) sind wieder im Tresor.",
        )
        self.restore_file_row = self._add_path_row(grp_res, "Backup-Datei (.tpvault.enc)", "", False)
        self.restore_pass_row = Adw.PasswordEntryRow(title="Backup-Passwort")
        self.restore_force_switch = Adw.SwitchRow(title="Vorhandene Schlüssel im Tresor überschreiben")
        grp_res.add(self.restore_pass_row)
        grp_res.add(self.restore_force_switch)

        btn_res = Gtk.Button(label="Schlüssel jetzt wiederherstellen")
        btn_res.add_css_class("suggested-action")
        btn_res.connect("clicked", self._on_restore_vault_backup)
        grp_res.add(btn_res)
        body.append(grp_res)

        grp_bkp = Adw.PreferencesGroup(
            title="Datenbank sichern &amp; Verbindung prüfen",
            description="Erstellt Sicherheitskopien deiner Datenbank, prüft Verbindungen oder zeichnet 15 Sekunden Server-Protokolle auf.",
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

        self.d1_last_backup_row = Adw.ActionRow(
            title="Letzte Datenbank-Sicherung",
            subtitle="Noch keine Sicherung in dieser Sitzung erstellt",
        )
        self.d1_last_backup_row.set_visible(False)
        b_d1_open_dir = Gtk.Button(label="Ordner öffnen", valign=Gtk.Align.CENTER)
        b_d1_open_dir.add_css_class("flat")
        b_d1_open_dir.connect("clicked", self._on_open_backup_dir)
        self.d1_last_backup_row.add_suffix(b_d1_open_dir)
        grp_bkp.add(self.d1_last_backup_row)

        self.tg_d1_backup_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Optional: Zero-Knowledge D1-Backup auf Telegram"),
            subtitle=GLib.markup_escape_text(
                "Asymmetrisch (X25519) verschlüsselt, ohne Original-Dateinamen — manuell oder täglich per Cron"
            ),
        )
        self.tg_d1_backup_chat_row = Adw.EntryRow(title="Privater Backup-Kanal (-100...)")
        self.tg_d1_backup_chat_row.set_text(str(self.cfg.get("tg_d1_backup_chat_id") or ""))
        self.tg_d1_backup_exp.add_row(self.tg_d1_backup_chat_row)

        self.tg_d1_backup_cron_switch = Adw.SwitchRow(
            title="Automatisches tägliches Backup per Cron",
            subtitle=GLib.markup_escape_text(
                "Nur bei Katalog-Änderung aktiv (0 D1-Reads bei Stillstand)"
            ),
        )
        self.tg_d1_backup_cron_switch.set_active(bool(self.cfg.get("tg_d1_backup_cron")))
        self.tg_d1_backup_exp.add_row(self.tg_d1_backup_cron_switch)

        r_tg_bk_act = Adw.ActionRow(
            title="Telegram Backup-Aktionen",
            subtitle=GLib.markup_escape_text(
                "Sendet verschlüsselte tp_bk_<hex>.bin Dateien (Worker hat nur Public Key)"
            ),
        )
        tg_bk_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_tg_bk_save = Gtk.Button(label="Konfiguration speichern")
        b_tg_bk_save.set_tooltip_text("Speichert Backup-Kanal, X25519 Public Key und Cron-Option in KV")
        b_tg_bk_save.connect("clicked", self._on_save_tg_d1_backup_config)
        b_tg_bk_now = Gtk.Button(label="Jetzt auf Telegram sichern")
        b_tg_bk_now.add_css_class("suggested-action")
        b_tg_bk_now.set_tooltip_text("Erstellt sofort ein Zero-Knowledge verschlüsseltes D1-Backup auf Telegram")
        b_tg_bk_now.connect("clicked", self._on_run_tg_d1_backup_now)
        b_tg_bk_dec = Gtk.Button(label="Backup entschlüsseln")
        b_tg_bk_dec.set_tooltip_text("Entschlüsselt eine heruntergeladene tp_bk_*.bin Datei offline mit dem lokalen Tresor-Schlüssel")
        b_tg_bk_dec.connect("clicked", self._on_decrypt_tg_d1_backup)
        tg_bk_box.append(b_tg_bk_save)
        tg_bk_box.append(b_tg_bk_now)
        tg_bk_box.append(b_tg_bk_dec)
        r_tg_bk_act.add_suffix(tg_bk_box)
        self.tg_d1_backup_exp.add_row(r_tg_bk_act)
        grp_bkp.add(self.tg_d1_backup_exp)

        self.step6_diag_row = Adw.ActionRow(
            title="Diagnose &amp; Live-Server-Protokoll",
            subtitle="Prüft alle Verbindungen oder zeichnet 15 Sekunden Live-Meldungen deines Servers auf",
        )
        d_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_all_api = Gtk.Button(label="Verbindungen prüfen")
        b_all_api.connect("clicked", self._on_run_api_checks)
        b_tail = Gtk.Button(label="Live-Protokoll (15s)")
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

        grp_adv = Adw.PreferencesGroup()
        self.recovery_adv_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Erweitert: Reserve-Server, 2-aus-3-Codes & Offline-Notfall-DB"),
            subtitle=GLib.markup_escape_text("Optional für Notfall-Vorsorge: Ersatz-Server, 2-aus-3-Notfall-Codes, Komplett-Sicherung & Notfall-DB"),
        )
        self.recovery_adv_exp.set_expanded(False)

        # Reserve-Server & Notfall-Kanal
        self.hydra_standby_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Ersatz-Server-Adressen (mit Komma trennen, z. B. https://backup.workers.dev)"),
            "hydra_standby_urls",
        )
        self.recovery_adv_exp.add_row(self.hydra_standby_row)

        r_hydra = Adw.ActionRow(
            title="Ersatz-Adressen im Telegram-Bot speichern",
            subtitle="Bestätigt deine Server-Adressen mit deinem Schlüssel &amp; trägt sie in die Bot-Beschreibung ein",
        )
        b_hydra = Gtk.Button(label="Im Bot speichern", valign=Gtk.Align.CENTER)
        b_hydra.add_css_class("suggested-action")
        b_hydra.connect("clicked", self._on_bot_auto_setup)
        r_hydra.add_suffix(b_hydra)
        self.recovery_adv_exp.add_row(r_hydra)

        self.rec_beacon_row = Adw.EntryRow(title="Notfall-Kanal-ID (-100…)")
        self.rec_beacon_row.set_text(str(self.cfg.get("beacon_chat_id", "") or ""))
        self.rec_beacon_row.connect("changed", self._on_rec_beacon_changed)
        if hasattr(self, "beacon_chat_row") and not getattr(self, "_beacon_sync_connected", False):
            self._beacon_sync_connected = True
            self.beacon_chat_row.connect("changed", self._on_beacon_chat_changed)
        if hasattr(self, "start_rev_row") and not getattr(self, "_rev_kv_signals_connected", False):
            self._rev_kv_signals_connected = True
            self.start_rev_row.connect("notify::value", self._on_start_rev_manual_changed)
            if hasattr(self, "key_version_row"):
                self.key_version_row.connect("notify::value", self._on_key_version_manual_changed)
        b_beacon = Gtk.Button(label="Speichern", valign=Gtk.Align.CENTER)
        b_beacon.connect("clicked", self._on_save_beacon_config)
        self.rec_beacon_row.add_suffix(b_beacon)
        self.recovery_adv_exp.add_row(self.rec_beacon_row)

        # 2-aus-3 Notfall-Codes
        r_sh = Adw.ActionRow(
            title="2-aus-3-Notfall-Codes",
            subtitle="Teilt deinen Hauptschlüssel in 3 Codes — beliebige 2 reichen zur Rettung (1 Code allein verrät nichts)",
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
        self.recovery_adv_exp.add_row(r_sh)

        self.shamir_out_row = Adw.ActionRow(
            title="Letzte erzeugte Notfall-Codes",
            subtitle="Noch nicht erzeugt",
        )
        b_sh_open = Gtk.Button(label="Ordner öffnen", valign=Gtk.Align.CENTER)
        b_sh_open.add_css_class("flat")
        b_sh_open.connect("clicked", self._on_open_backup_dir)
        self.shamir_out_row.add_suffix(b_sh_open)
        self.recovery_adv_exp.add_row(self.shamir_out_row)

        # Komplett-Sicherung & Offline-Notfall-DB
        r_vdb = Adw.ActionRow(
            title="Komplett-Sicherung &amp; Offline-Notfall-DB",
            subtitle="Exportiert/restauriert verschlüsselte Tabellen oder baut eine Offline-Notfall-Datei für Telegram",
        )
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
        self.recovery_adv_exp.add_row(r_vdb)

        self.vault_db_last_row = Adw.ActionRow(
            title="Letzte Komplett-Sicherung / Notfall-DB",
            subtitle="Noch keine Datei in dieser Sitzung erstellt",
        )
        self.vault_db_last_row.set_visible(False)
        b_vdb_open = Gtk.Button(label="Ordner öffnen", valign=Gtk.Align.CENTER)
        b_vdb_open.add_css_class("flat")
        b_vdb_open.connect("clicked", self._on_open_backup_dir)
        self.vault_db_last_row.add_suffix(b_vdb_open)
        self.recovery_adv_exp.add_row(self.vault_db_last_row)

        grp_adv.add(self.recovery_adv_exp)
        body.append(grp_adv)

    def _build_step_offline_central(self) -> None:
        _, body = self._make_step_page("offline", ("start", "Zurück zur Übersicht"))

        grp_guard = Adw.PreferencesGroup()
        self.ab_live_status_row = Adw.ExpanderRow(
            title="1. Automatischer Spam- &amp; Sperrschutz",
            subtitle="Aktiv — prüft Bots auf Sendepausen · Aufklappen für Erklärung",
        )
        self.ab_live_status_row.set_expanded(False)
        b_ab = Gtk.Button(label="Jetzt prüfen", valign=Gtk.Align.CENTER)
        b_ab.add_css_class("suggested-action")
        b_ab.connect("clicked", self._on_check_antiban_status)
        self.ab_live_status_row.add_suffix(b_ab)
        for g_title, g_sub in (
            ("⏳ Automatische Pause bei Telegram-Limits", "Wenn Telegram eine Pause verlangt, wartet der Server automatisch etwas länger ab."),
            ("⏱️ Gleichmäßiges Sendetempo", "Größere Aufgaben werden ruhig nacheinander statt alle auf einmal versendet."),
            ("🧢 Begrenzte Bot-Anzahl pro Kanal", "Verhindert, dass zu viele Bots in einem Kanal landen und blockiert werden."),
        ):
            self.ab_live_status_row.add_row(Adw.ActionRow(title=g_title, subtitle=g_sub))
        grp_guard.add(self.ab_live_status_row)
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
            subtitle="Wird beim Öffnen automatisch geladen",
        )
        grp_vault.add(self.offline_vault_list_exp)
        body.append(grp_vault)

        grp_lan = Adw.PreferencesGroup(
            title="3. Direkt ans Heim-WLAN senden (PC → TV / Handy)",
            description="Sendet lokal gespeicherte Filme verschlüsselt direkt über dein WLAN — nur an deine eigenen Geräte.",
        )
        self.lan_port_row = Adw.EntryRow(title="Fester Port (optional, leer = automatisch)")
        self.lan_port_row.set_text(str(self.cfg.get("lan_beam_port", "") or ""))
        self.lan_port_row.set_tooltip_text("Optionaler fester TCP-Port (1024 bis 65535), z. B. für Router- oder Firewall-Regeln. Leer lassen für automatischen freien Port.")
        self.lan_port_row.connect("changed", self._on_lan_port_changed)
        grp_lan.add(self.lan_port_row)

        self.lan_beam_status_row = Adw.ActionRow(
            title="Status der WLAN-Übertragung",
            subtitle="⚪ Gestoppt — drücke „Starten“, um Filme im Heim-WLAN freizugeben",
        )
        lan_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.lan_copy_btn = Gtk.Button(icon_name="edit-copy-symbolic")
        self.lan_copy_btn.add_css_class("flat")
        self.lan_copy_btn.set_tooltip_text("WLAN-Adresse kopieren")
        self.lan_copy_btn.set_sensitive(False)
        self.lan_copy_btn.connect("clicked", self._on_copy_lan_beam_addr)
        self.lan_toggle_btn = Gtk.Button(label="Starten")
        self.lan_toggle_btn.add_css_class("suggested-action")
        self.lan_toggle_btn.connect("clicked", self._on_toggle_lan_beam)
        lan_box.append(self.lan_copy_btn)
        lan_box.append(self.lan_toggle_btn)
        self.lan_beam_status_row.add_suffix(lan_box)
        grp_lan.add(self.lan_beam_status_row)

        self.lan_qr_display_row = Adw.PreferencesRow()
        self.lan_qr_display_row.set_activatable(False)
        self.lan_qr_display_row.set_visible(False)
        lan_qr_outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8, halign=Gtk.Align.CENTER)
        lan_qr_outer.set_margin_top(12)
        lan_qr_outer.set_margin_bottom(12)
        lan_qr_outer.set_margin_start(12)
        lan_qr_outer.set_margin_end(12)
        self.lan_qr_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, halign=Gtk.Align.CENTER)
        lan_qr_outer.append(self.lan_qr_box)
        self.lan_qr_caption_lbl = Gtk.Label(xalign=0.5)
        self.lan_qr_caption_lbl.add_css_class("dim-label")
        self.lan_qr_caption_lbl.set_selectable(True)
        lan_qr_outer.append(self.lan_qr_caption_lbl)
        self.lan_qr_display_row.set_child(lan_qr_outer)
        grp_lan.add(self.lan_qr_display_row)

        r_lan_tv = Adw.ActionRow(
            title="Empfang auf TV oder Handy",
            subtitle="Öffne in der App: ☰ Menü → 📦 Offline &amp; Heim-WLAN → Empfänger-Modus und scanne den QR-Code oben (oder gib die Adresse ein).",
        )
        grp_lan.add(r_lan_tv)
        body.append(grp_lan)
