"""TelePort Setup Studio — PagesSetupMixin: UI builder methods for Overview, Keys, Cloudflare, GitHub, and Catalog Import steps."""

from pathlib import Path
from typing import Optional

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    NON_SECRET_CONFIG_VAULT_KEYS,
    save_config,
)

_CFG_KEY_TO_VAULT_NON_SECRET = {cfg_k: vault_k for vault_k, cfg_k in NON_SECRET_CONFIG_VAULT_KEYS.items()}


class PagesSetupMixin:
    def _ensure_validation_icon(self, row: Gtk.Widget) -> Gtk.Image:
        icon = getattr(row, "_tp_val_icon", None)
        if icon is None:
            icon = Gtk.Image()
            icon.set_valign(Gtk.Align.CENTER)
            icon.set_visible(False)
            if hasattr(row, "add_suffix"):
                row.add_suffix(icon)
            row._tp_val_icon = icon  # type: ignore[attr-defined]
        return icon

    def _set_entry_validation_state(
        self,
        row: Gtk.Widget,
        state: str,
        tooltip: str = "",
        *,
        show_icon: bool = True,
    ) -> None:
        """Applies consistent inline error/success CSS + subtle suffix icon to an EntryRow/PasswordEntryRow."""
        row.remove_css_class("error")
        row.remove_css_class("success")
        icon = self._ensure_validation_icon(row) if show_icon else getattr(row, "_tp_val_icon", None)
        if state == "success":
            row.add_css_class("success")
            if icon is not None:
                icon.set_from_icon_name("emblem-ok-symbolic")
                icon.set_visible(show_icon)
                icon.set_tooltip_text(tooltip or "Gültig")
        elif state == "error":
            row.add_css_class("error")
            if icon is not None:
                icon.set_from_icon_name("dialog-error-symbolic")
                icon.set_visible(show_icon)
                icon.set_tooltip_text(tooltip or "Bitte Eingabe prüfen")
        else:
            if icon is not None:
                icon.set_visible(False)
                icon.set_tooltip_text("")
        if tooltip:
            base_tip = getattr(row, "_tp_base_tooltip", None)
            if base_tip is None:
                base_tip = row.get_tooltip_text() or ""
                row._tp_base_tooltip = base_tip  # type: ignore[attr-defined]
            combined = f"{tooltip}\n\n{base_tip}" if (base_tip and tooltip != base_tip) else tooltip
            row.set_tooltip_text(combined)
        else:
            base_tip = getattr(row, "_tp_base_tooltip", None)
            if base_tip is not None:
                row.set_tooltip_text(base_tip)

    def _build_step_start(self) -> None:
        _, body = self._make_step_page("start", None)

        # 0. Ruhige Ersteinrichtungs-Karte (sichtbar solange Worker-URL oder lokale Schlüssel fehlen)
        self.grp_fresh_setup = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Willkommen bei TelePort"),
            description=GLib.markup_escape_text(
                "Dein System ist noch nicht vollständig eingerichtet. Der Assistent führt dich Schritt für Schritt hindurch — ohne Vorwissen."
            ),
        )
        self.fresh_setup_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Ersteinrichtung starten"),
            subtitle=GLib.markup_escape_text("Zuerst eigene Schlüssel lokal im Tresor anlegen"),
        )
        self.fresh_setup_row.add_prefix(Gtk.Image.new_from_icon_name("system-run-symbolic"))
        self.fresh_setup_btn = Gtk.Button(label="Ersteinrichtung starten →", valign=Gtk.Align.CENTER)
        self.fresh_setup_btn.add_css_class("suggested-action")
        self._fresh_setup_target_step = "keys"
        self.fresh_setup_btn.connect("clicked", lambda _b: self._go_to_step(self._fresh_setup_target_step))
        self.fresh_setup_row.add_suffix(self.fresh_setup_btn)
        self.grp_fresh_setup.add(self.fresh_setup_row)

        r_fresh_restore = Adw.ActionRow(
            title=GLib.markup_escape_text("Bereits ein Tresor-Backup vorhanden?"),
            subtitle=GLib.markup_escape_text("Stellt vorhandene Schlüssel & Zugangsdaten mit 1 Klick wieder her"),
        )
        r_fresh_restore.add_prefix(Gtk.Image.new_from_icon_name("document-revert-symbolic"))
        b_fresh_restore = Gtk.Button(label="Wiederherstellen", valign=Gtk.Align.CENTER)
        b_fresh_restore.connect("clicked", lambda _b: self._go_to_step("recovery"))
        r_fresh_restore.add_suffix(b_fresh_restore)
        self.grp_fresh_setup.add(r_fresh_restore)
        self.grp_fresh_setup.set_visible(False)
        body.append(self.grp_fresh_setup)

        # 1. Ruhige Hauptaktionen (NUR 3 klare Zeilen — sichtbar sobald Setup steht!)
        self.grp_daily = Adw.PreferencesGroup(
            title=GLib.markup_escape_text("Was möchtest du tun?"),
        )
        r_q_inv = Adw.ActionRow(
            title=GLib.markup_escape_text("Freund oder Gerät einladen"),
            subtitle=GLib.markup_escape_text("QR-Code & Link mit automatischer Freigabe"),
        )
        r_q_inv.add_prefix(Gtk.Image.new_from_icon_name("contact-new-symbolic"))
        b_q_inv = Gtk.Button(label="Einladen", valign=Gtk.Align.CENTER)
        b_q_inv.add_css_class("suggested-action")
        b_q_inv.connect("clicked", lambda _b: self._go_to_step("admin"))
        r_q_inv.add_suffix(b_q_inv)
        self.grp_daily.add(r_q_inv)

        r_q_imp = Adw.ActionRow(
            title=GLib.markup_escape_text("Filme & Serien aktualisieren"),
            subtitle=GLib.markup_escape_text("Geführter Assistent (2 kurze Fragen)"),
        )
        r_q_imp.add_prefix(Gtk.Image.new_from_icon_name("folder-download-symbolic"))
        b_q_imp = Gtk.Button(label="Starten", valign=Gtk.Align.CENTER)
        b_q_imp.add_css_class("suggested-action")
        b_q_imp.connect("clicked", lambda _b: self._open_catalog_wizard_dialog())
        r_q_imp.add_suffix(b_q_imp)
        self.grp_daily.add(r_q_imp)

        self.start_grant_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Wartende Schlüssel senden"),
            subtitle=GLib.markup_escape_text("Aktuell warten keine neuen Geräte auf Schlüssel"),
        )
        self.start_grant_row.add_prefix(Gtk.Image.new_from_icon_name("dialog-password-symbolic"))
        grant_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        self.start_grant_badge = self._make_status_pill("0 wartend", "tp-pill-neutral")
        self.start_grant_btn = Gtk.Button(label="Freigeben", valign=Gtk.Align.CENTER)
        self.start_grant_btn.set_sensitive(False)
        self.start_grant_btn.connect("clicked", lambda _b: self._on_admin_grant_all(self.start_grant_btn))
        grant_sfx.append(self.start_grant_badge)
        grant_sfx.append(self.start_grant_btn)
        self.start_grant_row.add_suffix(grant_sfx)
        self.grp_daily.add(self.start_grant_row)
        body.append(self.grp_daily)

        # 2. Kompakter System-Status (1 Zeile — Details erst bei Klick aufklappen!)
        grp_ampel = Adw.PreferencesGroup()
        self.ampel_expander = Adw.ExpanderRow(
            title=GLib.markup_escape_text("System-Status"),
            subtitle=GLib.markup_escape_text("Aufklappen für Details oder rechts auf „Prüfen“ klicken"),
        )
        ampel_hdr_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_summary_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        ampel_hdr_sfx.append(self.ampel_summary_pill)
        self.ampel_checked_at_lbl = Gtk.Label()
        self.ampel_checked_at_lbl.add_css_class("dim-label")
        self.ampel_checked_at_lbl.add_css_class("tp-timestamp-lbl")
        self.ampel_checked_at_lbl.set_visible(False)
        ampel_hdr_sfx.append(self.ampel_checked_at_lbl)

        self.ampel_check_spinner = Gtk.Spinner()
        self.ampel_check_spinner.set_visible(False)
        ampel_hdr_sfx.append(self.ampel_check_spinner)

        self.ampel_refresh_btn = Gtk.Button(label="Prüfen", valign=Gtk.Align.CENTER)
        self.ampel_refresh_btn.set_tooltip_text("Prüft Server, Schlüssel, Katalog, Geräte & Bots")
        self.ampel_refresh_btn.connect(
            "clicked",
            lambda _b: (self.ampel_expander.set_expanded(True), self._on_run_all_green_live_check(notify_toast=True)),
        )
        ampel_hdr_sfx.append(self.ampel_refresh_btn)
        self.ampel_expander.add_suffix(ampel_hdr_sfx)

        def _make_ampel_fix_btn(row_key: str) -> Gtk.Button:
            b = Gtk.Button(label="Beheben", valign=Gtk.Align.CENTER)
            b.add_css_class("suggested-action")
            b.set_visible(False)
            b.connect("clicked", lambda _b, rk=row_key: self._handle_ampel_fix_action(rk))
            return b

        self.ampel_worker_row = Adw.ActionRow(title=GLib.markup_escape_text("Server & Datenbank"), subtitle="…")
        worker_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_worker_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        self.ampel_worker_fix_btn = _make_ampel_fix_btn("worker")
        worker_sfx.append(self.ampel_worker_pill)
        worker_sfx.append(self.ampel_worker_fix_btn)
        self.ampel_worker_row.add_suffix(worker_sfx)
        self.ampel_expander.add_row(self.ampel_worker_row)

        self.ampel_vault_row = Adw.ActionRow(title=GLib.markup_escape_text("Schlüssel-Abgleich"), subtitle="…")
        vault_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_vault_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        self.ampel_vault_fix_btn = _make_ampel_fix_btn("vault")
        vault_sfx.append(self.ampel_vault_pill)
        vault_sfx.append(self.ampel_vault_fix_btn)
        self.ampel_vault_row.add_suffix(vault_sfx)
        self.ampel_expander.add_row(self.ampel_vault_row)

        self.ampel_catalog_row = Adw.ActionRow(title=GLib.markup_escape_text("Katalog"), subtitle="…")
        catalog_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_catalog_pill = self._make_status_pill("Ungeprüft", "tp-pill-neutral")
        self.ampel_catalog_fix_btn = _make_ampel_fix_btn("catalog")
        catalog_sfx.append(self.ampel_catalog_pill)
        catalog_sfx.append(self.ampel_catalog_fix_btn)
        self.ampel_catalog_row.add_suffix(catalog_sfx)
        self.ampel_expander.add_row(self.ampel_catalog_row)

        self.ampel_devices_row = Adw.ActionRow(title=GLib.markup_escape_text("Geräte"), subtitle="…")
        dev_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_devices_pill = self._make_status_pill("Ungeprüft", "tp-pill-neutral")
        self.ampel_devices_fix_btn = _make_ampel_fix_btn("devices")
        self.ampel_devices_cockpit_btn = Gtk.Button(label="Öffnen →", valign=Gtk.Align.CENTER)
        self.ampel_devices_cockpit_btn.add_css_class("flat")
        self.ampel_devices_cockpit_btn.connect("clicked", lambda _b: self._go_to_step("admin"))
        dev_sfx.append(self.ampel_devices_pill)
        dev_sfx.append(self.ampel_devices_fix_btn)
        dev_sfx.append(self.ampel_devices_cockpit_btn)
        self.ampel_devices_row.add_suffix(dev_sfx)
        self.ampel_expander.add_row(self.ampel_devices_row)

        self.ampel_pool_row = Adw.ActionRow(title=GLib.markup_escape_text("Kanäle & Bots"), subtitle="…")
        pool_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.ampel_pool_pill = self._make_status_pill("Ungeprüft", "tp-pill-neutral")
        self.ampel_pool_fix_btn = _make_ampel_fix_btn("pool")
        pool_sfx.append(self.ampel_pool_pill)
        pool_sfx.append(self.ampel_pool_fix_btn)
        self.ampel_pool_row.add_suffix(pool_sfx)
        self.ampel_expander.add_row(self.ampel_pool_row)
        grp_ampel.add(self.ampel_expander)
        body.append(grp_ampel)

        # 3. Alles andere in EINEM zugeklappten Bereich
        grp_more = Adw.PreferencesGroup()
        exp_check = Adw.ExpanderRow(
            title="Einrichtung &amp; Einstellungen",
            subtitle="Checkliste, Projekt-Ordner &amp; Datenbank-Name",
        )

        def _add_exp_overview_row(title: str, target_step: str) -> Adw.ActionRow:
            row = Adw.ActionRow(title=title, subtitle="Prüfe…")
            btn = Gtk.Button(label="Öffnen →", valign=Gtk.Align.CENTER)
            btn.add_css_class("flat")
            btn.connect("clicked", lambda _b, tid=target_step: self._go_to_step(tid))
            row.add_suffix(btn)
            exp_check.add_row(row)
            return row

        self.overview_keys_row = _add_exp_overview_row("1. Eigene Schlüssel", "keys")
        self.overview_backup_row = _add_exp_overview_row("2. Tresor-Backup", "keys")
        self.overview_bot_row = _add_exp_overview_row("3. Telegram-Bot", "cloudflare")
        self.overview_db_row = _add_exp_overview_row("4. Server &amp; Datenbank", "cloudflare")
        self.overview_delta_row = _add_exp_overview_row("5. Filme &amp; Serien", "import")
        self.overview_antiban_row = _add_exp_overview_row("6. Spam-Schutz", "offline")
        self.overview_offline_row = _add_exp_overview_row("7. Offline-Speicher", "offline")

        self.overview_accounts_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Cloud-Konten (Cloudflare & GitHub)"),
            subtitle=GLib.markup_escape_text("Prüfe Anmeldung…"),
        )
        btn_acc_refresh = Gtk.Button(icon_name="view-refresh-symbolic", valign=Gtk.Align.CENTER)
        btn_acc_refresh.add_css_class("flat")
        btn_acc_refresh.set_tooltip_text("Cloudflare- & GitHub-Anmeldestatus jetzt neu prüfen")
        btn_acc_refresh.connect("clicked", lambda _b: self._refresh_all_cloud_auth_statuses(force=True))
        self.overview_accounts_row.add_suffix(btn_acc_refresh)
        exp_check.add_row(self.overview_accounts_row)

        self.repo_dir_row = self._add_path_row(
            exp_check, "Projekt-Ordner", self.cfg["repo_dir"], True, self._on_repo_dir_changed
        )
        self.vault_dir_row = self._add_path_row(
            exp_check, "Tresor-Ordner", self.cfg["vault_dir"], True, self._on_vault_dir_changed
        )
        self.db_name_row = Adw.EntryRow(title="Cloud-Datenbank-Name")
        self.db_name_row.set_text(self.cfg["db_name"])
        self.db_name_row.connect("changed", self._on_db_name_changed)
        exp_check.add_row(self.db_name_row)
        grp_more.add(exp_check)
        body.append(grp_more)

    def _build_step_keys(self) -> None:
        _, body = self._make_step_page("keys", ("cloudflare", "Weiter zu Einrichtung: Server & Bot →"))

        grp_gen = Adw.PreferencesGroup(
            title="1. Eigene Schlüssel erstellen (einmalig)",
            description="Deine Filme werden nur mit diesen Schlüsseln verschlüsselt. Sie bleiben sicher im Tresor auf diesem PC — niemand sonst (auch nicht Cloudflare) kann deine Daten lesen.",
        )
        self.keys_status_row = Adw.ActionRow(title="Status deiner Schlüssel", subtitle="Noch nicht erstellt")
        grp_gen.add(self.keys_status_row)

        btn_gen_all = Gtk.Button(label="Alle Schlüssel jetzt erstellen (TelePort + Android-App)")
        btn_gen_all.add_css_class("suggested-action")
        btn_gen_all.connect("clicked", self._on_generate_everything)
        grp_gen.add(btn_gen_all)

        exp_opt = Adw.ExpanderRow(title="Weitere Optionen (Schlüssel anzeigen oder neu erstellen)")
        self.pubkey_row = Adw.ActionRow(title="Öffentlicher Haupt-Schlüssel", subtitle="Noch nicht erstellt")
        btn_cp_pub = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
        btn_cp_pub.add_css_class("flat")
        btn_cp_pub.connect("clicked", self._on_copy_pubkey)
        self.pubkey_row.add_suffix(btn_cp_pub)
        exp_opt.add_row(self.pubkey_row)

        self.apk_fp_row = Adw.ActionRow(title="Prüfwert der Handy-App", subtitle="Noch nicht erstellt")
        btn_cp_fp = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
        btn_cp_fp.add_css_class("flat")
        btn_cp_fp.connect("clicked", self._on_copy_apk_fingerprint)
        self.apk_fp_row.add_suffix(btn_cp_fp)
        exp_opt.add_row(self.apk_fp_row)

        self.force_keygen_switch = Adw.SwitchRow(
            title="Vorhandene Schlüssel überschreiben",
            subtitle="Vorsicht: Nur einschalten, wenn du komplett neu anfangen willst!",
        )
        exp_opt.add_row(self.force_keygen_switch)
        grp_gen.add(exp_opt)
        body.append(grp_gen)

        grp_bkp = Adw.PreferencesGroup(
            title="2. Wichtig: Tresor-Backup speichern",
            description="Speichert alle Schlüssel aus deinem Tresor (inkl. Android-App-Signatur) passwortgeschützt in einer Datei. Kopiere diese Datei auf einen USB-Stick oder in deinen Passwortmanager — so sperrst du dich nie aus!",
        )
        self.vault_bkp_pass_row = Adw.PasswordEntryRow(title="Backup-Passwort (mind. 10 Zeichen)")
        self.vault_bkp_pass_pill = self._make_status_pill("", "tp-pill-neutral")
        self.vault_bkp_pass_pill.set_visible(False)
        self.vault_bkp_pass_row.add_suffix(self.vault_bkp_pass_pill)

        self.vault_bkp_pass2_row = Adw.PasswordEntryRow(title="Passwort wiederholen")
        self.vault_bkp_pass2_pill = self._make_status_pill("", "tp-pill-neutral")
        self.vault_bkp_pass2_pill.set_visible(False)
        self.vault_bkp_pass2_row.add_suffix(self.vault_bkp_pass2_pill)

        self.vault_bkp_pass_row.connect("changed", self._on_step1_backup_password_changed)
        self.vault_bkp_pass2_row.connect("changed", self._on_step1_backup_password_changed)
        grp_bkp.add(self.vault_bkp_pass_row)
        grp_bkp.add(self.vault_bkp_pass2_row)

        btn_bkp = Gtk.Button(label="Schlüssel jetzt verschlüsselt sichern")
        btn_bkp.add_css_class("suggested-action")
        btn_bkp.connect("clicked", self._on_export_vault_backup)
        grp_bkp.add(btn_bkp)
        body.append(grp_bkp)

    def _bind_cfg_entry(self, row: Adw.EntryRow, cfg_key: str) -> Adw.EntryRow:
        init_val = self.cfg.get(cfg_key, "")
        row.set_text("" if init_val is None else str(init_val))

        def _on_chg(r: Adw.EntryRow) -> None:
            val = r.get_text().strip()
            self.cfg[cfg_key] = val
            vault_key = _CFG_KEY_TO_VAULT_NON_SECRET.get(cfg_key)
            vault_upd = (vault_key, "") if (vault_key and not val) else None
            if hasattr(self, "_schedule_debounced_config_save"):
                self._schedule_debounced_config_save(f"cfg:{cfg_key}", delay_ms=300, vault_update=vault_upd)
            else:
                save_config(self.cfg)

        row.connect("changed", _on_chg)
        return row

    def _bind_vault_secret_autosave(self, row: Adw.PasswordEntryRow, vault_key: str) -> Adw.PasswordEntryRow:
        """Debounced auto-save for Step 2 secret/token fields into the local 0600 vault."""

        def _on_secret_chg(r: Adw.PasswordEntryRow) -> None:
            if getattr(self, "_loading_from_vault", False):
                return
            val = r.get_text().strip()
            if val and hasattr(self, "_schedule_debounced_config_save"):
                self._schedule_debounced_config_save(
                    f"vault:{vault_key}",
                    delay_ms=450,
                    vault_update=(vault_key, val),
                )

        row.connect("changed", _on_secret_chg)
        return row

    def _set_tip(self, widget: Gtk.Widget, tip: str) -> Gtk.Widget:
        widget.set_tooltip_text(tip)
        widget._tp_base_tooltip = tip  # type: ignore[attr-defined]
        return widget

    def _build_step_cloudflare(self) -> None:
        _, body = self._make_step_page("cloudflare", ("github", "Weiter zu Einrichtung: Handy-/TV-App →"))

        grp_in = Adw.PreferencesGroup(
            title="1. Dein Telegram-Zugang (nur 2 Pflichtfelder!)",
            description="Mehr brauchst du für den Start nicht. Alle anderen Felder unten sind optional oder werden automatisch erkannt. Eingaben werden lokal im Tresor gemerkt — private Schlüssel bleiben immer auf diesem PC.",
        )
        self.admin_ids_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Deine Telegram-ID"),
            "admin_ids",
        )
        self._set_tip(
            self.admin_ids_row,
            "Pflichtfeld: Deine persönliche Telegram-Zahlen-ID (z. B. 123456789). Schreib deinem Bot /start und nutze „Erkennen“. Mehrere Admins mit Komma trennen.",
        )
        btn_detect_admin = Gtk.Button(label="Erkennen", valign=Gtk.Align.CENTER)
        btn_detect_admin.set_tooltip_text(
            "Liest die letzte /start-Nachricht an deinen Bot aus und schlägt deine Telegram-ID zur Bestätigung vor"
        )
        btn_detect_admin.connect("clicked", lambda _b: self._on_detect_telegram_id_from_updates(mode="admin"))
        self.admin_ids_row.add_suffix(btn_detect_admin)
        self.admin_ids_row.connect("changed", self._on_admin_ids_changed)

        self.bot_token_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="Telegram-Bot-Token"),
            "BOT_TOKEN",
        )
        self._set_tip(
            self.bot_token_row,
            "Pflichtfeld: Der geheime Zugangscode deines Telegram-Bots von @BotFather (/newbot). Du kannst auch die ganze @BotFather-Nachricht einfügen — der Token wird automatisch erkannt.",
        )
        self.bot_token_status_pill = self._make_status_pill("", "tp-pill-neutral")
        self.bot_token_status_pill.set_visible(False)
        self.bot_token_row.add_suffix(self.bot_token_status_pill)
        self.bot_token_row.connect("changed", self._on_bot_token_changed)

        grp_in.add(self.admin_ids_row)
        grp_in.add(self.bot_token_row)

        exp_bot_guide = Adw.ExpanderRow(
            title="Anleitung: Telegram-Bot in 4 Schritten einrichten",
            subtitle="Kurz &amp; verständlich — hier aufklappen, wenn du deinen Bot neu verbindest",
        )
        for g_title, g_sub in (
            (
                "1. Bot bei @BotFather anlegen",
                "Schreib in Telegram @BotFather an → sende /newbot → Name vergeben → die Nachricht oder den Code oben einfügen.",
            ),
            (
                "2. Eigene Telegram-ID erkennen",
                "Öffne deinen neuen Bot in Telegram, tippe auf „Start“ (/start) und klicke oben neben deiner Telegram-ID auf „Erkennen“.",
            ),
            (
                "3. Bot in deine privaten Film-Kanäle einladen",
                "Öffne jeden privaten Film-Kanal → Kanalinfo → Administratoren → Deinen Bot hinzufügen (Nachrichten posten &amp; löschen).",
            ),
            (
                "4. Alles automatisch einrichten",
                "Unten zuerst Schritt A („Anmelden“) ausführen und dann auf „Alles automatisch einrichten (B–F)“ klicken!",
            ),
        ):
            exp_bot_guide.add_row(Adw.ActionRow(title=g_title, subtitle=g_sub))
        grp_in.add(exp_bot_guide)

        autofill_row = Adw.ActionRow(
            title="Automatisch ausfüllen, merken &amp; prüfen",
            subtitle="Eingaben werden lokal im Tresor gespeichert und im Tresor-Backup mitgesichert",
        )
        af_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_af = Gtk.Button(label="Auto-Fill")
        btn_af.connect("clicked", self._on_autofill_all_vars)
        btn_save_local = Gtk.Button(label="Lokal merken")
        btn_save_local.set_tooltip_text(
            "Speichert alle eingegebenen Daten sofort lokal im Tresor"
        )
        btn_save_local.connect("clicked", self._on_save_step2_local)
        btn_check = Gtk.Button(label="Verbindung testen")
        btn_check.add_css_class("suggested-action")
        btn_check.connect("clicked", self._on_run_api_checks)
        af_box.append(btn_af)
        af_box.append(btn_save_local)
        af_box.append(btn_check)
        autofill_row.add_suffix(af_box)
        grp_in.add(autofill_row)

        self.api_check_expander = Adw.ExpanderRow(
            title="Ergebnis der Verbindungs-Prüfung",
            subtitle="Klicke oben auf „Verbindung testen“, um Telegram, Poster-Dienst, Cloudflare &amp; Tresor zu prüfen",
        )
        self.chk_tg_row = Adw.ActionRow(title="Telegram-Bot &amp; Verbindung", subtitle="Noch nicht geprüft")
        self.chk_tmdb_row = Adw.ActionRow(title="TMDb (Filmposter &amp; Beschreibungen)", subtitle="Noch nicht geprüft")
        self.chk_extras_row = Adw.ActionRow(title="OMDb &amp; KinoCheck (Bewertungen &amp; Trailer)", subtitle="Noch nicht geprüft")
        self.chk_cf_row = Adw.ActionRow(title="Cloudflare (Login &amp; Datenbank)", subtitle="Noch nicht geprüft")
        self.chk_health_row = Adw.ActionRow(title="TelePort-Server erreichbar", subtitle="Noch nicht geprüft")
        self.chk_admin_sig_row = Adw.ActionRow(title="Tresor-Schlüssel (PC ↔ Server)", subtitle="Noch nicht geprüft")
        for r in (
            self.chk_tg_row,
            self.chk_tmdb_row,
            self.chk_extras_row,
            self.chk_cf_row,
            self.chk_health_row,
            self.chk_admin_sig_row,
        ):
            self.api_check_expander.add_row(r)
        grp_in.add(self.api_check_expander)

        exp_media = Adw.ExpanderRow(
            title="Filmposter, Trailer &amp; Android-App (optional)",
            subtitle="Nur ausfüllen, wenn du Filmposter (TMDb), deutsche Trailer oder die Android-/Fire-TV-App nutzt",
        )
        self.bot_username_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Bot-Name (ohne @)"),
            "bot_username",
        )
        self._set_tip(
            self.bot_username_row,
            "Wird nach Eingabe des Bot-Tokens automatisch erkannt.",
        )

        self.tmdb_bearer_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="TMDb Lesetoken (Filmposter &amp; Infos)"),
            "TMDB_BEARER_TOKEN",
        )
        self._set_tip(
            self.tmdb_bearer_row,
            "Empfohlen: Kostenlos auf themoviedb.org unter Einstellungen → API → „API-Lesetoken“ (beginnt mit eyJ…). Ohne Token zeigt die App keine Filmposter.",
        )

        self.tmdb_key_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="TMDb Kurz-Schlüssel (Alternative)"),
            "TMDB_API_KEY",
        )
        self._set_tip(
            self.tmdb_key_row,
            "Optional: Kürzerer 32-Zeichen-Code von themoviedb.org, falls kein Lesetoken vorhanden ist.",
        )
        self.tmdb_key_row.connect("changed", self._on_tmdb_key_changed)

        self.omdb_key_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="OMDb-Schlüssel (IMDb-Bewertungen)"),
            "OMDB_API_KEY",
        )
        self._set_tip(self.omdb_key_row, "Optional: Kostenloser Schlüssel von omdbapi.com für zusätzliche Film-Bewertungen.")

        self.kinocheck_key_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="KinoCheck-Schlüssel (deutsche Trailer)"),
            "KINOCHECK_API_KEY",
        )
        self._set_tip(self.kinocheck_key_row, "Optional: Schlüssel von kinocheck.de für deutsche Film-Trailer.")

        self.rapidapi_key_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="RapidAPI Trailer-Schlüssel"),
            "RAPIDAPI_TRAILERS_KEY",
        )
        self._set_tip(self.rapidapi_key_row, "Optional: Nur nötig, falls du RapidAPI als Reserve-Quelle für Trailer nutzt.")

        self.rapidapi_host_row = self._bind_cfg_entry(
            Adw.EntryRow(title="RapidAPI Server-Adresse"),
            "rapidapi_host",
        )
        self._set_tip(
            self.rapidapi_host_row,
            "Automatisch ausgefüllt (movie-trailers-now.p.rapidapi.com) — einfach so lassen.",
        )

        self.telegraph_token_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="Telegraph-Token (Chat-Infoseiten)"),
            "TELEGRAPH_ACCESS_TOKEN",
        )
        self._set_tip(
            self.telegraph_token_row,
            "Optional: Für lange Film-Beschreibungen als Telegraph-Artikel im Telegram-Bot.",
        )

        self.tdlib_id_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Telegram App API-ID (Android / TV)"),
            "tdlib_api_id",
        )
        self._set_tip(
            self.tdlib_id_row,
            "Nur für direktes Streaming in der Android-/Fire-TV-App nötig (kostenlos auf my.telegram.org).",
        )

        self.tdlib_hash_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="Telegram App API-Hash (Android / TV)"),
            "TDLIB_API_HASH",
        )
        self._set_tip(self.tdlib_hash_row, "Gehört zur API-ID von my.telegram.org (für Android-/Fire-TV-App).")

        for r in (
            self.bot_username_row,
            self.tmdb_bearer_row,
            self.tmdb_key_row,
            self.omdb_key_row,
            self.kinocheck_key_row,
            self.rapidapi_key_row,
            self.rapidapi_host_row,
            self.telegraph_token_row,
            self.tdlib_id_row,
            self.tdlib_hash_row,
        ):
            exp_media.add_row(r)
        grp_in.add(exp_media)

        exp_channels = Adw.ExpanderRow(
            title="Eigene Film-Kanäle &amp; Zusatz-Bots (optional)",
            subtitle="Nur nötig, wenn du private Film-Kanäle (-100… / t.me/c/…) oder mehrere Versand-Bots verbinden willst",
        )
        self.storage_channels_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Private Film-Kanäle (-100… oder t.me/c/…)"),
            "storage_channel_ids",
        )
        self._set_tip(
            self.storage_channels_row,
            "Optional: Chat-ID(s) deiner privaten Telegram-Kanäle (mit Komma trennen). Reine positive Zahlen werden zum Schutz vor Verwechslungen nicht automatisch umgewandelt.",
        )
        btn_detect_ch = Gtk.Button(label="Erkennen", valign=Gtk.Align.CENTER)
        btn_detect_ch.set_tooltip_text("Liest Kanal-/Gruppen-IDs aus den letzten Bot-Nachrichten aus (mit Bestätigung)")
        btn_detect_ch.connect("clicked", lambda _b: self._on_detect_telegram_id_from_updates(mode="channel"))
        self.storage_channels_row.add_suffix(btn_detect_ch)
        self.storage_channels_row.connect(
            "changed", lambda r: self._on_channel_entry_changed(r, multi=True, cfg_key="storage_channel_ids")
        )

        self.source_group_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Quell-Kanal zum Einlesen"),
            "source_group_chat_id",
        )
        self._set_tip(self.source_group_row, "Optional: Kanal (-100… oder t.me/c/…), aus dem der Bot neue Filme automatisch einliest.")
        self.source_group_row.connect(
            "changed", lambda r: self._on_channel_entry_changed(r, multi=False, cfg_key="source_group_chat_id")
        )

        self.harvest_cache_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Zwischenspeicher-Kanal"),
            "harvest_cache_chat_id",
        )
        self._set_tip(
            self.harvest_cache_row,
            "Wird bei leerem Feld automatisch aus deinem ersten Film-Kanal übernommen.",
        )
        self.harvest_cache_row.connect(
            "changed", lambda r: self._on_channel_entry_changed(r, multi=False, cfg_key="harvest_cache_chat_id")
        )

        self.beacon_chat_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Status- &amp; Benachrichtigungs-Kanal"),
            "beacon_chat_id",
        )
        self._set_tip(self.beacon_chat_row, "Optional: Privater Kanal (-100… oder t.me/c/…) für Status-Meldungen des Servers.")
        self.beacon_chat_row.connect("changed", self._on_beacon_chat_changed)

        self.auth_bot_token_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="Zweiter Bot nur für Anmeldung"),
            "AUTH_BOT_TOKEN",
        )
        self._set_tip(self.auth_bot_token_row, "Optional: Nur nötig, wenn du Anmeldungen über einen eigenen Bot trennen willst.")
        self.auth_bot_token_row.connect("changed", self._on_auth_bot_token_changed)

        self.delivery_tokens_row = self._bind_vault_secret_autosave(
            Adw.PasswordEntryRow(title="Zusatz-Bots (Tokens mit Komma trennen)"),
            "DELIVERY_BOT_TOKENS",
        )
        self._set_tip(
            self.delivery_tokens_row,
            "Optional: Weitere Bot-Tokens von @BotFather zur Entlastung bei Telegram-Sendepausen. Namen werden automatisch ergänzt.",
        )
        self.delivery_tokens_status_pill = self._make_status_pill("", "tp-pill-neutral")
        self.delivery_tokens_status_pill.set_visible(False)
        self.delivery_tokens_row.add_suffix(self.delivery_tokens_status_pill)
        self.delivery_tokens_row.connect("changed", self._on_delivery_tokens_changed)

        self.delivery_usernames_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Namen der Zusatz-Bots"),
            "delivery_bot_usernames",
        )
        self._set_tip(
            self.delivery_usernames_row,
            "Werden automatisch aus den Zusatz-Bot-Tokens ergänzt (bestehende Einträge bleiben erhalten).",
        )

        for r in (
            self.storage_channels_row,
            self.source_group_row,
            self.harvest_cache_row,
            self.beacon_chat_row,
            self.auth_bot_token_row,
            self.delivery_tokens_row,
            self.delivery_usernames_row,
        ):
            exp_channels.add_row(r)
        grp_in.add(exp_channels)

        exp_vars = Adw.ExpanderRow(
            title="Server-Adressen &amp; Erweitert (automatisch ausgefüllt)",
            subtitle="Server-Adresse, Zugriffsschutz, App-Version, TV-Kopplungsschutz &amp; Betriebsmodus",
        )
        self.cf_worker_url_row = Adw.EntryRow(title="TelePort-Server-Adresse")
        self.cf_worker_url_row.set_text(self.cfg["worker_url"])
        self.cf_worker_url_row.connect("changed", self._on_cf_worker_url_changed)
        self._set_tip(
            self.cf_worker_url_row,
            "Wird nach dem Server-Start automatisch erkannt (https://….workers.dev).",
        )

        self.allowed_origins_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Erlaubte Webseiten"),
            "allowed_origins",
        )
        self._set_tip(
            self.allowed_origins_row,
            "Schützt vor fremden Zugriffen — normalerweise identisch zur Server-Adresse (wird automatisch gesetzt).",
        )
        self.allowed_origins_row.connect("changed", lambda _r: self._validate_step2_urls())

        self.apk_version_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Android-App-Version"),
            "apk_version",
        )
        self._set_tip(self.apk_version_row, "Wird automatisch aus dem Android-Projekt gelesen.")

        try:
            init_pow = int(str(self.cfg.get("pairing_pow_difficulty") or "16").strip())
        except Exception:
            init_pow = 16
        init_pow = max(8, min(24, init_pow))
        self.pow_diff_row = Adw.SpinRow.new_with_range(8, 24, 1)
        self.pow_diff_row.set_title("Bot-Schutz beim TV-Koppeln (Standard: 16)")
        self.pow_diff_row.set_subtitle(GLib.markup_escape_text("Schützt die TV-Kopplung gegen automatische Anfragen"))
        self.pow_diff_row.set_value(init_pow)
        self.pow_diff_row.connect("notify::value", self._on_pow_diff_changed)
        self._set_tip(
            self.pow_diff_row,
            "Schwierigkeitsgrad (8–24) für den TV-Kopplungsschutz. Standard 16 ist optimal.",
        )

        env_val = str(self.cfg.get("environment") or "production").strip() or "production"
        env_display = "Live-Betrieb" if env_val == "production" else env_val
        self.environment_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Betriebsmodus"),
            subtitle=GLib.markup_escape_text(f"{env_display} — fest für den sicheren Betrieb"),
        )
        env_pill = self._make_status_pill("Schreibgeschützt", "tp-pill-neutral")
        self.environment_row.add_suffix(env_pill)
        self._set_tip(self.environment_row, "Immer im sicheren Live-Betrieb (schreibgeschützt).")

        for r in (
            self.cf_worker_url_row,
            self.allowed_origins_row,
            self.apk_version_row,
            self.pow_diff_row,
            self.environment_row,
        ):
            exp_vars.add_row(r)
        grp_in.add(exp_vars)
        body.append(grp_in)

        grp_act = Adw.PreferencesGroup(
            title="2. Cloudflare einrichten (1-Klick-Assistent)",
            description="Erkennt automatisch, ob du bei Cloudflare angemeldet bist. „Alles automatisch einrichten“ erledigt bei Bedarf auch den Browser-Login und richtet Datenbank, Speicher, Zugangsdaten, Server &amp; Bot komplett am Stück ein.",
        )

        self.cf_auth_row = Adw.ActionRow(
            title=GLib.markup_escape_text("A. Cloudflare-Konto"),
            subtitle=GLib.markup_escape_text("Prüfe Anmeldung…"),
        )
        cf_auth_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.cf_auth_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        self.cf_auth_refresh_btn = Gtk.Button(icon_name="view-refresh-symbolic", valign=Gtk.Align.CENTER)
        self.cf_auth_refresh_btn.add_css_class("flat")
        self.cf_auth_refresh_btn.set_tooltip_text("Cloudflare-Anmeldung jetzt neu prüfen")
        self.cf_auth_refresh_btn.connect("clicked", lambda _b: self._refresh_cloudflare_auth_status(force=True))
        self.cf_auth_login_btn = Gtk.Button(label="Anmelden", valign=Gtk.Align.CENTER)
        self.cf_auth_login_btn.connect("clicked", self._on_wrangler_login)
        cf_auth_sfx.append(self.cf_auth_pill)
        cf_auth_sfx.append(self.cf_auth_refresh_btn)
        cf_auth_sfx.append(self.cf_auth_login_btn)
        self.cf_auth_row.add_suffix(cf_auth_sfx)
        grp_act.add(self.cf_auth_row)

        self.cf_auto_setup_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Empfohlen: Alles automatisch einrichten (A–F)"),
            subtitle=GLib.markup_escape_text(
                "Prüft Anmeldung (meldet dich bei Bedarf an), Datenbank & Speicher, sendet Zugangsdaten, startet Server & Bot"
            ),
        )
        self.cf_auto_setup_row.add_prefix(Gtk.Image.new_from_icon_name("emblem-default-symbolic"))
        self.btn_cf_setup_all = Gtk.Button(label="Alles automatisch einrichten (B–F)", valign=Gtk.Align.CENTER)
        self.btn_cf_setup_all.add_css_class("suggested-action")
        self.btn_cf_setup_all.connect("clicked", self._on_setup_cloudflare_all_in_one)
        self.cf_auto_setup_row.add_suffix(self.btn_cf_setup_all)
        grp_act.add(self.cf_auto_setup_row)

        r2 = Adw.ActionRow(title="B. Datenbank &amp; Speicher prüfen", subtitle="Prüft deine Cloudflare-Datenbank, deinen Speicher &amp; aktive Zugänge")
        b2_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b2a = Gtk.Button(label="Prüfen")
        b2a.connect("clicked", self._on_list_d1_databases)
        b2b = Gtk.Button(label="Neu anlegen")
        b2b.connect("clicked", self._on_create_d1_database)
        b2_box.append(b2a)
        b2_box.append(b2b)
        r2.add_suffix(b2_box)
        grp_act.add(r2)

        self.cf_remote_exp = Adw.ExpanderRow(
            title="Status auf Cloudflare (Datenbank, Speicher &amp; Zugänge)",
            subtitle="Klicke oben auf „Prüfen“, um zu sehen, was bereits eingerichtet ist",
        )
        self.cf_remote_d1_row = Adw.ActionRow(title="Datenbank", subtitle="Noch nicht geprüft")
        self.cf_remote_kv_row = Adw.ActionRow(title="Anmelde-Speicher", subtitle="Noch nicht geprüft")
        self.cf_remote_sec_row = Adw.ActionRow(title="Hinterlegte Zugangsdaten (nur Namen)", subtitle="Noch nicht geprüft")
        self.cf_remote_exp.add_row(self.cf_remote_d1_row)
        self.cf_remote_exp.add_row(self.cf_remote_kv_row)
        self.cf_remote_exp.add_row(self.cf_remote_sec_row)
        grp_act.add(self.cf_remote_exp)

        r3 = Adw.ActionRow(title="C. Zugangsdaten an Cloudflare senden", subtitle="Überträgt Bot-Token, deine Telegram-ID &amp; Sicherheitsdaten")
        b3 = Gtk.Button(label="Senden", valign=Gtk.Align.CENTER)
        b3.connect("clicked", self._on_push_cf_secrets)
        r3.add_suffix(b3)
        grp_act.add(r3)

        r4 = Adw.ActionRow(title="D. Tabellen vorbereiten &amp; Server starten", subtitle="Richtet die Datenbank ein und startet deinen Server")
        b4 = Gtk.Button(label="Server starten", valign=Gtk.Align.CENTER)
        b4.connect("clicked", self._on_migrate_and_deploy)
        r4.add_suffix(b4)
        grp_act.add(r4)

        r5 = Adw.ActionRow(
            title="E. Bot automatisch einrichten &amp; absichern",
            subtitle="Verbindet deinen Bot mit dem Server, setzt das Menü und aktiviert den Datenschutz",
        )
        b5 = Gtk.Button(label="Bot einrichten", valign=Gtk.Align.CENTER)
        b5.connect("clicked", self._on_bot_auto_setup)
        r5.add_suffix(b5)
        grp_act.add(r5)

        r6 = Adw.ActionRow(
            title="F. Verbindungstest starten",
            subtitle="Prüft live, ob Server, Sicherheits-Einstellungen und Bot erreichbar sind",
        )
        b6 = Gtk.Button(label="Test starten", valign=Gtk.Align.CENTER)
        b6.connect("clicked", self._on_run_smoke_test)
        r6.add_suffix(b6)
        grp_act.add(r6)
        body.append(grp_act)

    def _build_step_github(self) -> None:
        _, body = self._make_step_page("github", ("import", "Weiter zu Filme & Serien →"))

        grp_gh = Adw.PreferencesGroup(
            title="Android- &amp; Fire-TV-App automatisch bauen lassen",
            description="GitHub baut deine persönliche App kostenlos in der Cloud. Dafür wird nur der App-Signierschlüssel übertragen — deine privaten Schlüssel bleiben im Tresor auf diesem PC.",
        )
        self.github_repo_row = Adw.EntryRow(title="Dein GitHub-Projekt (z. B. meinname/TelePort oder GitHub-Link)")
        self.github_repo_row.set_text(self.cfg["github_repo"])
        self.github_repo_row.connect("changed", self._on_github_repo_changed)
        self._set_tip(
            self.github_repo_row,
            "GitHub-Repository im Format owner/repo. Vollständige https://github.com/… oder git@github.com:… Links werden automatisch normalisiert.",
        )
        grp_gh.add(self.github_repo_row)

        self.gh_status_row = Adw.ActionRow(
            title=GLib.markup_escape_text("GitHub-Verbindung"),
            subtitle=GLib.markup_escape_text("Wird geprüft…"),
        )
        gh_st_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.gh_status_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        btn_gh_refresh = Gtk.Button(icon_name="view-refresh-symbolic", valign=Gtk.Align.CENTER)
        btn_gh_refresh.add_css_class("flat")
        btn_gh_refresh.set_tooltip_text("GitHub-Anmeldung & Projekt-Status aktualisieren")
        btn_gh_refresh.connect("clicked", lambda _b: self._refresh_github_step_status(force=True))
        gh_st_sfx.append(self.gh_status_pill)
        gh_st_sfx.append(btn_gh_refresh)
        self.gh_status_row.add_suffix(gh_st_sfx)
        grp_gh.add(self.gh_status_row)

        self.gh_secrets_status_row = Adw.ActionRow(
            title=GLib.markup_escape_text("App-Signierschlüssel im Tresor"),
            subtitle=GLib.markup_escape_text("Prüfe lokalen Tresor…"),
        )
        self.gh_secrets_status_pill = self._make_status_pill("Prüft…", "tp-pill-neutral")
        self.gh_secrets_status_row.add_suffix(self.gh_secrets_status_pill)
        grp_gh.add(self.gh_secrets_status_row)

        self.gh_login_row = Adw.ActionRow(
            title=GLib.markup_escape_text("1. Mit GitHub verbinden"),
            subtitle=GLib.markup_escape_text("Einmaliger Login im Browser (erkennt aktive Anmeldung automatisch)"),
        )
        self.gh_login_btn = Gtk.Button(label="Anmelden", valign=Gtk.Align.CENTER)
        self.gh_login_btn.connect("clicked", self._on_gh_auth_login)
        self.gh_login_row.add_suffix(self.gh_login_btn)
        grp_gh.add(self.gh_login_row)

        self.gh_push_secrets_row = Adw.ActionRow(
            title=GLib.markup_escape_text("2. App-Signatur zu GitHub übertragen"),
            subtitle=GLib.markup_escape_text("Speichert die 4 Signier-Daten sicher in deinem GitHub-Projekt"),
        )
        gh_push_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.gh_push_secrets_pill = self._make_status_pill("", "tp-pill-neutral")
        self.gh_push_secrets_pill.set_visible(False)
        self.gh_push_secrets_btn = Gtk.Button(label="Übertragen", valign=Gtk.Align.CENTER)
        self.gh_push_secrets_btn.add_css_class("suggested-action")
        self.gh_push_secrets_btn.connect("clicked", self._on_push_github_apk_secrets)
        gh_push_sfx.append(self.gh_push_secrets_pill)
        gh_push_sfx.append(self.gh_push_secrets_btn)
        self.gh_push_secrets_row.add_suffix(gh_push_sfx)
        grp_gh.add(self.gh_push_secrets_row)

        self.gh_build_row = Adw.ActionRow(
            title=GLib.markup_escape_text("3. Android-App jetzt bauen"),
            subtitle=GLib.markup_escape_text("Startet den Bau (inkl. automatischem Login & Signatur-Prüfung) — ca. 3 Min."),
        )
        gh_build_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.gh_build_btn = Gtk.Button(label="App bauen", valign=Gtk.Align.CENTER)
        self.gh_build_btn.connect("clicked", self._on_trigger_github_apk_workflow)
        self.gh_actions_btn = Gtk.Button(label="Build-Fortschritt öffnen", valign=Gtk.Align.CENTER)
        self.gh_actions_btn.set_tooltip_text("Öffnet die GitHub Actions Seite für dein Projekt im Browser")
        self.gh_actions_btn.set_visible(False)
        self.gh_actions_btn.connect("clicked", self._on_open_github_actions)
        gh_build_box.append(self.gh_build_btn)
        gh_build_box.append(self.gh_actions_btn)
        self.gh_build_row.add_suffix(gh_build_box)
        grp_gh.add(self.gh_build_row)
        body.append(grp_gh)

    def _build_step_import(self) -> None:
        _, body = self._make_step_page("import", ("admin", "Weiter zu Freunde & Geräte →"))

        grp_src = Adw.PreferencesGroup(
            title="Filme &amp; Serien aktualisieren",
            description="Datei wählen und starten — nur geänderte Einträge werden hochgeladen, Staffeln automatisch zusammengefasst.",
        )

        self.import_input_row = self._add_path_row(
            grp_src, "Katalog-Datei (.db, .ndjson, .json, .csv)", self.cfg.get("import_input_file", ""), False, self._on_import_input_changed
        )
        btn_merge_inline = Gtk.Button(label="Kanäle vereinen…", valign=Gtk.Align.CENTER)
        btn_merge_inline.set_tooltip_text("Mehrere Kanal-Dateien lokal zu einer einzigen Datei zusammenführen (ohne doppelte Filme zu verlieren)")
        btn_merge_inline.connect("clicked", self._on_merge_channel_files)
        self.import_input_row.add_suffix(btn_merge_inline)

        act_row = Adw.ActionRow(
            title="Katalog in die Cloud laden",
            subtitle="Verschlüsselt lokal auf diesem PC &amp; erstellt vorher automatisch eine Sicherung",
        )
        act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        btn_prev = Gtk.Button(label="Vorschau")
        btn_prev.connect("clicked", self._on_preview_import)
        btn_go = Gtk.Button(label="Jetzt aktualisieren")
        btn_go.add_css_class("suggested-action")
        btn_go.connect("clicked", self._on_one_click_encrypt_and_upload)
        act_box.append(btn_prev)
        act_box.append(btn_go)
        act_row.add_suffix(act_box)
        grp_src.add(act_row)

        self.import_preview_row = Adw.ActionRow(
            title="Status &amp; Vorschau",
            subtitle="Klicke auf „Vorschau“ für Anzahl &amp; Dauer — bei großen Updates erscheint hier ein Schnellzugriff auf R2 &amp; Zeitplan.",
        )
        self._smart_big_update_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self._smart_big_update_box.set_visible(False)
        btn_open_big_opts = Gtk.Button(label="R2 / Zeitplan öffnen ↓")
        btn_open_big_opts.set_tooltip_text("Klapp „Weitere Optionen“ auf, um das R2-Schnell-Paket oder den Nacht-Upload zu starten")
        btn_open_big_opts.connect("clicked", lambda _b: self.import_adv_exp.set_expanded(True))
        self._smart_big_update_box.append(btn_open_big_opts)
        self.import_preview_row.add_suffix(self._smart_big_update_box)
        grp_src.add(self.import_preview_row)

        self._upload_resume_timer_id: Optional[int] = None
        self._upload_resume_target_ms: int = 0
        self._upload_resume_remaining_chunks: int = 0
        self._upload_resume_bypass_quota_cap: bool = False
        self._last_preview_chunks: int = 0
        self.upload_timer_row = Adw.ActionRow(
            title="Geplanter Upload-Timer aktiv",
            subtitle="",
        )
        self.upload_timer_row.set_visible(False)
        timer_btn_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_resume_now = Gtk.Button(label="Jetzt starten")
        btn_resume_now.connect("clicked", self._on_one_click_encrypt_and_upload)
        btn_cancel_timer = Gtk.Button(label="Abbrechen")
        btn_cancel_timer.add_css_class("destructive-action")
        btn_cancel_timer.connect("clicked", lambda _b: self._cancel_upload_resume_timer(show_toast=True))
        timer_btn_box.append(btn_resume_now)
        timer_btn_box.append(btn_cancel_timer)
        self.upload_timer_row.add_suffix(timer_btn_box)
        grp_src.add(self.upload_timer_row)

        # Smart defaults active automatically; all fallbacks & expert switches tucked neatly away
        self.import_adv_exp = Adw.ExpanderRow(
            title="Weitere Optionen",
            subtitle="Cloud-Speicher (R2), Zeitplan, Bereinigung, Änderungen zurücksetzen &amp; Pfade",
        )
        exp_adv = self.import_adv_exp

        self.import_target_row = Adw.ActionRow(title="Ziel-Datenbank", subtitle="Prüfe…")
        exp_adv.add_row(self.import_target_row)

        # --- 0-Worker R2-Snapshot Status, Config & Live Progress ---
        self.r2_snap_status_row = Adw.ActionRow(
            title="Direkt-Speicher (R2) für große Kataloge",
            subtitle="Direkter Abruf ohne Server-Last — bleibt auch nach App-Updates erhalten",
        )
        self.r2_snap_pill = Gtk.Label(label="Standard: Server-Speicher", valign=Gtk.Align.CENTER)
        self.r2_snap_pill.add_css_class("tp-pill")
        self.r2_snap_pill.add_css_class("tp-pill-neutral")
        self.r2_snap_status_row.add_suffix(self.r2_snap_pill)
        exp_adv.add_row(self.r2_snap_status_row)

        self.r2_bucket_row = Adw.EntryRow(title="Speicher-Name (R2-Bucket, leer = Standard)")
        self.r2_bucket_row.set_text(self.cfg.get("r2_snapshot_bucket", ""))
        self.r2_bucket_row.connect("changed", lambda _e: self._on_r2_config_changed())
        exp_adv.add_row(self.r2_bucket_row)

        self.r2_public_url_row = Adw.EntryRow(title="Öffentliche Speicher-Adresse (https://….r2.dev)")
        self.r2_public_url_row.set_text(self.cfg.get("r2_snapshot_public_url", ""))
        self.r2_public_url_row.connect("changed", self._on_r2_public_url_entry_changed)
        exp_adv.add_row(self.r2_public_url_row)

        fallback_actions_row = Adw.ActionRow(
            title="Schnell-Paket &amp; große Updates",
            subtitle="Verschlüsselt den ganzen Katalog, signiert ihn und lädt ihn in einem Stück hoch",
        )
        fb_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_snap_deploy = Gtk.Button(label="Paket packen & hochladen")
        btn_snap_deploy.add_css_class("suggested-action")
        btn_snap_deploy.connect("clicked", self._on_export_and_deploy_snapshot)
        btn_snap_static = Gtk.Button(label="Ohne R2")
        btn_snap_static.set_tooltip_text("Lädt den Katalog direkt über den Server-Speicher ohne extra R2-Bucket hoch")
        btn_snap_static.connect("clicked", lambda b: self._on_export_and_deploy_snapshot(b, force_static=True))
        btn_pre_midnight = Gtk.Button(label="Nachts planen")
        btn_pre_midnight.set_tooltip_text("Plant den großen Upload kurz vor dem täglichen Reset (01:00 Uhr MEZ / 02:00 Uhr MESZ)")
        btn_pre_midnight.connect("clicked", self._on_schedule_pre_midnight_upload)
        fb_box.append(btn_snap_deploy)
        fb_box.append(btn_snap_static)
        fb_box.append(btn_pre_midnight)
        fallback_actions_row.add_suffix(fb_box)
        exp_adv.add_row(fallback_actions_row)

        r2_prog_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        r2_prog_box.set_margin_top(8)
        r2_prog_box.set_margin_bottom(8)
        r2_prog_box.set_margin_start(12)
        r2_prog_box.set_margin_end(12)
        r2_prog_top = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        self.r2_snap_prog_lbl = Gtk.Label(label="Bereit für Paket-Upload", xalign=0.0, hexpand=True)
        self.r2_snap_prog_lbl.add_css_class("caption")
        self.r2_snap_size_lbl = Gtk.Label(label="", xalign=1.0)
        self.r2_snap_size_lbl.add_css_class("dim-label")
        self.r2_snap_size_lbl.add_css_class("caption")
        r2_prog_top.append(self.r2_snap_prog_lbl)
        r2_prog_top.append(self.r2_snap_size_lbl)
        self.r2_snap_progress = Gtk.ProgressBar()
        self.r2_snap_progress.set_fraction(0.0)
        r2_prog_box.append(r2_prog_top)
        r2_prog_box.append(self.r2_snap_progress)
        r2_prog_row = Adw.ActionRow()
        r2_prog_row.set_child(r2_prog_box)
        exp_adv.add_row(r2_prog_row)

        self.r2_snap_log_exp = Adw.ExpanderRow(
            title="Paket-Upload-Protokoll",
            subtitle="Eingeklappt — zeigt Paket-Fortschritt ohne Schlüssel",
        )
        self.r2_snap_log_buf = Gtk.TextBuffer()
        r2_log_tv = Gtk.TextView(buffer=self.r2_snap_log_buf, editable=False, monospace=True, wrap_mode=Gtk.WrapMode.WORD_CHAR)
        r2_log_sc = Gtk.ScrolledWindow()
        r2_log_sc.set_min_content_height(130)
        r2_log_sc.set_child(r2_log_tv)
        r2_log_row = Adw.ActionRow()
        r2_log_row.set_child(r2_log_sc)
        self.r2_snap_log_exp.add_row(r2_log_row)
        exp_adv.add_row(self.r2_snap_log_exp)
        GLib.idle_add(self._refresh_r2_snapshot_status_ui)

        self.prune_missing_switch = Adw.SwitchRow(
            title="Fehlende Titel als gelöscht markieren (nur bei vollständiger Datei!)",
            subtitle="AUS lassen, wenn du nur einen einzelnen Kanal hochlädst — nur einschalten, wenn die Datei deinen gesamten Bestand enthält.",
        )
        self.prune_missing_switch.set_active(False)
        exp_adv.add_row(self.prune_missing_switch)

        self.delta_mode_switch = Adw.SwitchRow(
            title="Nur neue &amp; geänderte Einträge hochladen",
            subtitle="Standardmäßig aktiv — überspringt Unverändertes automatisch.",
        )
        self.delta_mode_switch.set_active(True)
        exp_adv.add_row(self.delta_mode_switch)

        self.delta_status_row = Adw.ActionRow(title="Stand des letzten Uploads", subtitle="Prüfe…")
        btn_reset = Gtk.Button(label="Zurücksetzen", valign=Gtk.Align.CENTER)
        btn_reset.set_tooltip_text("Erzwingt beim nächsten Mal einen kompletten Neu-Upload")
        btn_reset.connect("clicked", self._on_reset_delta_state)
        self.delta_status_row.add_suffix(btn_reset)
        exp_adv.add_row(self.delta_status_row)

        self.pack_seasons_switch = Adw.SwitchRow(
            title="Staffeln zusammenfassen (spart Schreib-Limit)",
            subtitle="Speichert alle Folgen einer Staffel gebündelt statt einzeln.",
        )
        self._pack_seasons_user_modified = False
        self._programmatic_pack_seasons_update = False
        self.pack_seasons_switch.set_active(True)
        self.pack_seasons_switch.connect("notify::active", self._on_pack_seasons_manual_changed)
        exp_adv.add_row(self.pack_seasons_switch)

        self.d1_quota_guard_switch = Adw.SwitchRow(
            title="Tageslimit-Schutz (pausiert automatisch bei Bedarf)",
            subtitle="Lässt Platz für Live-Logins &amp; Einladungen und macht nach 01:05 Uhr MEZ / 02:05 Uhr MESZ automatisch weiter.",
        )
        self.d1_quota_guard_switch.set_active(True)
        exp_adv.add_row(self.d1_quota_guard_switch)

        self.format_row = Adw.ComboRow(title="Dateiformat")
        self.format_model = Gtk.StringList.new(["auto", "ndjson", "json-array", "csv", "sqlite"])
        self.format_row.set_model(self.format_model)
        exp_adv.add_row(self.format_row)

        self.app_key_file_row = self._add_path_row(
            exp_adv, "Film-Schlüssel-Datei", str(Path(self.cfg["vault_dir"]) / "live_app_key.key"), False
        )
        self.chunks_dir_row = self._add_path_row(
            exp_adv, "Zwischenspeicher-Ordner", self.cfg["chunks_dir"], True, self._on_chunks_dir_changed
        )
        self.key_version_row = Adw.SpinRow.new_with_range(1, 100000, 1)
        self.key_version_row.set_title("Schlüssel-Version (wird automatisch geholt)")
        self.key_version_row.set_value(1)
        exp_adv.add_row(self.key_version_row)

        self.start_rev_row = Adw.SpinRow.new_with_range(1, 999999999, 1)
        self.start_rev_row.set_title("Start-Nummer (wird automatisch geholt)")
        self.start_rev_row.set_value(1)
        exp_adv.add_row(self.start_rev_row)

        self.map_invalid_ids_switch = Adw.SwitchRow(title="Alte IDs automatisch korrigieren")
        self.map_invalid_ids_switch.set_active(True)
        exp_adv.add_row(self.map_invalid_ids_switch)
        grp_src.add(exp_adv)
        body.append(grp_src)
