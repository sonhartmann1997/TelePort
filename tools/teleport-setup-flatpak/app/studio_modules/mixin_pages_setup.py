"""TelePort Setup Studio — PagesSetupMixin: UI builder methods for Overview, Keys, Cloudflare, GitHub, and Catalog Import steps."""

from pathlib import Path
from typing import Optional

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    save_config,
)

class PagesSetupMixin:
    def _build_step_start(self) -> None:
        _, body = self._make_step_page("start", None)

        # 1. Ruhige Hauptaktionen (NUR 3 klare Zeilen!)
        grp_daily = Adw.PreferencesGroup(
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
        grp_daily.add(r_q_inv)

        r_q_imp = Adw.ActionRow(
            title=GLib.markup_escape_text("Filme & Serien aktualisieren"),
            subtitle=GLib.markup_escape_text("Geführter Assistent (2 kurze Fragen)"),
        )
        r_q_imp.add_prefix(Gtk.Image.new_from_icon_name("folder-download-symbolic"))
        b_q_imp = Gtk.Button(label="Starten", valign=Gtk.Align.CENTER)
        b_q_imp.add_css_class("suggested-action")
        b_q_imp.connect("clicked", lambda _b: self._open_catalog_wizard_dialog())
        r_q_imp.add_suffix(b_q_imp)
        grp_daily.add(r_q_imp)

        r_q_grant = Adw.ActionRow(
            title=GLib.markup_escape_text("Wartende Schlüssel senden"),
            subtitle=GLib.markup_escape_text("Neue Geräte sofort freischalten"),
        )
        r_q_grant.add_prefix(Gtk.Image.new_from_icon_name("dialog-password-symbolic"))
        b_q_grant = Gtk.Button(label="Freigeben", valign=Gtk.Align.CENTER)
        b_q_grant.connect("clicked", lambda _b: self._on_admin_grant_all(b_q_grant))
        r_q_grant.add_suffix(b_q_grant)
        grp_daily.add(r_q_grant)
        body.append(grp_daily)

        # 2. Kompakter System-Status (1 Zeile — Details erst bei Klick aufklappen!)
        grp_ampel = Adw.PreferencesGroup()
        self.ampel_expander = Adw.ExpanderRow(
            title=GLib.markup_escape_text("System-Status"),
            subtitle=GLib.markup_escape_text("Aufklappen für Details oder rechts auf „Prüfen“ klicken"),
        )
        ampel_hdr_sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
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
        self.ampel_refresh_btn.connect("clicked", lambda _b: (self.ampel_expander.set_expanded(True), self._on_run_all_green_live_check(notify_toast=True)))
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
        self.overview_backup_row = _add_exp_overview_row("2. Schlüssel-Backup", "keys")
        self.overview_bot_row = _add_exp_overview_row("3. Telegram-Bot", "cloudflare")
        self.overview_db_row = _add_exp_overview_row("4. Server &amp; Datenbank", "cloudflare")
        self.overview_delta_row = _add_exp_overview_row("5. Filme &amp; Serien", "import")
        self.overview_antiban_row = _add_exp_overview_row("6. Spam-Schutz", "offline")
        self.overview_offline_row = _add_exp_overview_row("7. Offline-Speicher", "offline")

        self.repo_dir_row = self._add_path_row(
            exp_check, "Projekt-Ordner", self.cfg["repo_dir"], True, self._on_repo_dir_changed
        )
        self.vault_dir_row = self._add_path_row(
            exp_check, "Schlüssel-Ordner", self.cfg["vault_dir"], True, self._on_vault_dir_changed
        )
        self.db_name_row = Adw.EntryRow(title="Cloud-Datenbank-Name")
        self.db_name_row.set_text(self.cfg["db_name"])
        self.db_name_row.connect("changed", self._on_db_name_changed)
        exp_check.add_row(self.db_name_row)
        grp_more.add(exp_check)
        body.append(grp_more)

    def _build_step_keys(self) -> None:
        _, body = self._make_step_page("keys", ("cloudflare", "Weiter zu Schritt 2: Cloudflare →"))

        grp_gen = Adw.PreferencesGroup(
            title="1. Eigene Schlüssel erstellen (einmalig)",
            description="Deine Filme werden nur mit diesen Schlüsseln verschlüsselt. Sie bleiben sicher auf diesem PC — niemand sonst (auch nicht Cloudflare) kann deine Daten lesen.",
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
            title="2. Wichtig: Schlüssel-Backup speichern",
            description="Speichert ALLE Schlüssel (inkl. Android-App-Signatur) passwortgeschützt in einer Datei. Kopiere diese Datei auf einen USB-Stick oder in deinen Passwortmanager — so sperrst du dich nie aus!",
        )
        self.vault_bkp_pass_row = Adw.PasswordEntryRow(title="Passwort für das Backup (mind. 10 Zeichen)")
        self.vault_bkp_pass2_row = Adw.PasswordEntryRow(title="Passwort wiederholen")
        grp_bkp.add(self.vault_bkp_pass_row)
        grp_bkp.add(self.vault_bkp_pass2_row)

        btn_bkp = Gtk.Button(label="Schlüssel jetzt verschlüsselt sichern")
        btn_bkp.add_css_class("suggested-action")
        btn_bkp.connect("clicked", self._on_export_vault_backup)
        grp_bkp.add(btn_bkp)
        body.append(grp_bkp)

    def _bind_cfg_entry(self, row: Adw.EntryRow, cfg_key: str) -> Adw.EntryRow:
        row.set_text(self.cfg.get(cfg_key, ""))

        def _on_chg(r: Adw.EntryRow) -> None:
            self.cfg[cfg_key] = r.get_text().strip()
            save_config(self.cfg)

        row.connect("changed", _on_chg)
        return row

    def _set_tip(self, widget: Gtk.Widget, tip: str) -> Gtk.Widget:
        widget.set_tooltip_text(tip)
        return widget

    def _build_step_cloudflare(self) -> None:
        _, body = self._make_step_page("cloudflare", ("github", "Weiter zu Schritt 3: Android-App →"))

        grp_in = Adw.PreferencesGroup(
            title="1. Dein Telegram-Zugang (nur 2 Pflichtfelder!)",
            description="Mehr brauchst du für den Start nicht. Alle anderen Felder unten sind optional oder werden per Auto-Fill automatisch erkannt. Deine privaten Schlüssel bleiben immer auf diesem PC.",
        )
        self.admin_ids_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Pflicht] Deine Telegram-ID — schreib @userinfobot an &amp; kopiere die Zahl"),
            "admin_ids",
        )
        self._set_tip(self.admin_ids_row, "ADMIN_IDS: Deine persönliche Telegram-Zahlen-ID (z. B. 123456789). Damit weiß der Bot, dass du der Besitzer bist. Mehrere Admins mit Komma trennen.")

        self.bot_token_row = Adw.PasswordEntryRow(title="[Pflicht] Dein Telegram-Bot-Token — von @BotFather (/newbot)")
        self._set_tip(self.bot_token_row, "BOT_TOKEN: Der geheime Zugangscode deines Telegram-Bots von @BotFather (sieht aus wie 123456789:ABCdef...).")
        grp_in.add(self.admin_ids_row)
        grp_in.add(self.bot_token_row)

        exp_bot_guide = Adw.ExpanderRow(
            title="🤖 Anleitung: Telegram-Bot in 4 Schritten einrichten",
            subtitle="Kurz &amp; verständlich — hier aufklappen, wenn du deinen Bot neu verbindest",
        )
        for g_title, g_sub in (
            ("1. Bot bei @BotFather anlegen", "Schreib in Telegram @BotFather an → sende /newbot → Name vergeben → den erhaltenen Code oben einfügen."),
            ("2. Bot in deine privaten Film-Kanäle einladen", "Öffne jeden privaten Film-Kanal → Kanalinfo → Administratoren → Deinen Bot hinzufügen (Nachrichten posten &amp; löschen)."),
            ("3. Optional für Freunde", "Nur wenn mehrere Bots sich automatisch abgleichen sollen: In @BotFather → /mybots → Bot Settings → Bot-to-Bot Communication aktivieren."),
            ("4. Alles per 1-Klick verbinden", "Unten A–D ausführen und danach Schritt E „Bot einrichten“ klicken — das verbindet Bot, Menü &amp; Datenschutz automatisch!"),
        ):
            exp_bot_guide.add_row(Adw.ActionRow(title=g_title, subtitle=g_sub))
        grp_in.add(exp_bot_guide)

        autofill_row = Adw.ActionRow(
            title="Automatisch ausfüllen, merken &amp; prüfen",
            subtitle="Lädt gespeicherte Zugänge beim Start automatisch und sichert sie im Backup mit",
        )
        af_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_af = Gtk.Button(label="Auto-Fill")
        btn_af.connect("clicked", self._on_autofill_all_vars)
        btn_save_local = Gtk.Button(label="Lokal merken")
        btn_save_local.set_tooltip_text("Speichert alle eingegebenen Daten sicher auf diesem PC — wird beim nächsten Start automatisch geladen & im Backup mitgesichert")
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
            subtitle="Klicke oben auf „Verbindung testen“, um Telegram, Poster-Dienst, Cloudflare &amp; Schlüssel zu prüfen",
        )
        self.chk_tg_row = Adw.ActionRow(title="Telegram-Bot &amp; Verbindung", subtitle="Noch nicht geprüft")
        self.chk_tmdb_row = Adw.ActionRow(title="TMDb (Filmposter &amp; Beschreibungen)", subtitle="Noch nicht geprüft")
        self.chk_extras_row = Adw.ActionRow(title="OMDb &amp; KinoCheck (Bewertungen &amp; Trailer)", subtitle="Noch nicht geprüft")
        self.chk_cf_row = Adw.ActionRow(title="Cloudflare (Login &amp; Datenbank)", subtitle="Noch nicht geprüft")
        self.chk_health_row = Adw.ActionRow(title="TelePort-Server erreichbar", subtitle="Noch nicht geprüft")
        self.chk_admin_sig_row = Adw.ActionRow(title="Admin-Schlüssel (PC ↔ Server)", subtitle="Noch nicht geprüft")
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
            Adw.EntryRow(title="[Auto-Fill] Name deines Bots ohne @ (wird aus dem Bot-Token erkannt)"),
            "bot_username",
        )
        self._set_tip(self.bot_username_row, "BOT_USERNAME: Wird bei Klick auf Auto-Fill automatisch über Telegram abgefragt.")

        self.tmdb_bearer_row = Adw.PasswordEntryRow(title="[Empfohlen] TMDb Lesetoken — für Filmposter &amp; Infos (beginnt mit eyJ…)")
        self._set_tip(self.tmdb_bearer_row, "TMDB_BEARER_TOKEN: Kostenlos auf themoviedb.org → Einstellungen → API → „API-Lesetoken“. Ohne diesen Token zeigt die App keine Poster/Infos.")

        self.tmdb_key_row = Adw.PasswordEntryRow(title="[Optional] TMDb Kurz-Schlüssel v3 (nur nötig, falls kein eyJ…-Token)")
        self._set_tip(self.tmdb_key_row, "TMDB_API_KEY: Kürzerer 32-Zeichen-Code von themoviedb.org (Fallback, falls du keinen langen Bearer-Token hast).")

        self.omdb_key_row = Adw.PasswordEntryRow(title="[Optional] OMDb-Schlüssel — zeigt IMDb- &amp; Rotten-Tomatoes-Sterne (omdbapi.com)")
        self._set_tip(self.omdb_key_row, "OMDB_API_KEY: Kostenloser Schlüssel von omdbapi.com für zusätzliche Film-Bewertungen.")

        self.kinocheck_key_row = Adw.PasswordEntryRow(title="[Optional] KinoCheck-Schlüssel — lädt deutsche Film-Trailer (kinocheck.de)")
        self._set_tip(self.kinocheck_key_row, "KINOCHECK_API_KEY: Optionaler API-Schlüssel für deutsche YouTube-Trailer.")

        self.rapidapi_key_row = Adw.PasswordEntryRow(title="[Optional] RapidAPI Trailer-Schlüssel — Reserve-Quelle für Trailer")
        self._set_tip(self.rapidapi_key_row, "RAPIDAPI_TRAILERS_KEY: Nur nötig, falls du RapidAPI als zusätzliche Trailer-Quelle nutzt.")

        self.rapidapi_host_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] RapidAPI Server-Adresse (einfach so lassen)"),
            "rapidapi_host",
        )
        self._set_tip(self.rapidapi_host_row, "RAPIDAPI_TRAILERS_HOST: Standardwert movie-trailers-now.p.rapidapi.com — wird nur genutzt, wenn oben ein RapidAPI-Key steht.")

        self.telegraph_token_row = Adw.PasswordEntryRow(title="[Optional] Telegraph-Token — für hübsche Film-Infoseiten im Chat")
        self._set_tip(self.telegraph_token_row, "TELEGRAPH_ACCESS_TOKEN: Optional für lange Film-Infos als Telegraph-Artikel im Telegram-Bot.")

        self.tdlib_id_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Für Android/TV] Telegram App API-ID — kostenlos auf my.telegram.org"),
            "tdlib_api_id",
        )
        self._set_tip(self.tdlib_id_row, "TDLIB_API_ID: Nur für direktes Streaming in der Android-/Fire-TV-App nötig (my.telegram.org → API development tools).")

        self.tdlib_hash_row = Adw.PasswordEntryRow(title="[Für Android/TV] Telegram App API-Hash — ebenfalls von my.telegram.org")
        self._set_tip(self.tdlib_hash_row, "TDLIB_API_HASH: Gehört zur API-ID von my.telegram.org (für Android-/Fire-TV-App).")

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
            title="Eigene Film-Kanäle &amp; Zusatz-Bots (optional — für Fortgeschrittene)",
            subtitle="Nur nötig, wenn du private Film-Speicherkanäle (-100…) oder mehrere Delivery-Bots verbinden willst",
        )
        self.storage_channels_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Optional] Private Film-Speicherkanäle (beginnt mit -100…, mit Komma trennen)"),
            "storage_channel_ids",
        )
        self._set_tip(self.storage_channels_row, "STORAGE_CHANNEL_IDS: Die Chat-ID(s) deiner privaten Telegram-Kanäle, in denen deine Videodateien liegen.")

        self.source_group_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Optional] Quell-Kanal/Gruppe zum Einlesen (beginnt mit -100…)"),
            "source_group_chat_id",
        )
        self._set_tip(self.source_group_row, "SOURCE_GROUP_CHAT_ID: Optionaler Kanal, aus dem der Bot neue Filme automatisch scannt.")

        self.harvest_cache_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Zwischenspeicher-Kanal (übernimmt automatisch deinen ersten Speicher-Kanal)"),
            "harvest_cache_chat_id",
        )
        self._set_tip(self.harvest_cache_row, "HARVEST_CACHE_CHAT_ID: Privater Hilfskanal für Streaming-Puffer — wird bei leerem Feld automatisch aus deinem ersten Speicher-Kanal übernommen.")

        self.beacon_chat_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Optional] Status-/Benachrichtigungs-Kanal (-100…)"),
            "beacon_chat_id",
        )
        self._set_tip(self.beacon_chat_row, "BEACON_CHAT_ID: Optionaler privater Kanal für Status-Meldungen des Servers.")

        self.auth_bot_token_row = Adw.PasswordEntryRow(title="[Optional] Zweiter Bot nur für Login (sonst leer lassen)")
        self._set_tip(self.auth_bot_token_row, "AUTH_BOT_TOKEN: Nur nötig, wenn du Anmeldungen über einen eigenen Bot trennen willst.")

        self.delivery_tokens_row = Adw.PasswordEntryRow(title="[Optional] Zusatz-Delivery-Bots (Tokens, mit Komma trennen — gegen Telegram-Limits)")
        self._set_tip(self.delivery_tokens_row, "DELIVERY_BOT_TOKENS: Weitere Bot-Tokens von @BotFather, damit viele Nutzer gleichzeitig ohne Telegram-Wartezeit streamen können.")

        self.delivery_usernames_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Namen der Zusatz-Delivery-Bots (werden automatisch erkannt)"),
            "delivery_bot_usernames",
        )
        self._set_tip(self.delivery_usernames_row, "DELIVERY_BOT_USERNAMES: Wird durch Auto-Fill automatisch aus den Delivery-Bot-Tokens abgefragt.")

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
            title="Server-Adressen &amp; Technik (alles automatisch ausgefüllt — nichts nötig!)",
            subtitle="Deine Cloudflare-URL, Zugriffsschutz, Betriebsmodus &amp; App-Version",
        )
        self.cf_worker_url_row = Adw.EntryRow(title="[Auto-Fill] Adresse deines TelePort-Servers (https://….workers.dev)")
        self.cf_worker_url_row.set_text(self.cfg["worker_url"])
        self.cf_worker_url_row.connect("changed", self._on_cf_worker_url_changed)
        self._set_tip(self.cf_worker_url_row, "Setzt WEBHOOK_URL und WEBAPP_URL automatisch in wrangler.jsonc.")

        self.allowed_origins_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Erlaubte Webseiten — schützt vor fremden Zugriffen"),
            "allowed_origins",
        )
        self._set_tip(self.allowed_origins_row, "ALLOWED_ORIGINS: Normalerweise identisch zu deiner Server-Adresse (wird automatisch gesetzt).")

        self.environment_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Betriebsmodus (immer „production“ lassen)"),
            "environment",
        )
        self._set_tip(self.environment_row, "ENVIRONMENT: Immer 'production' für den sicheren Live-Betrieb.")

        self.apk_version_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Android-App-Version (wird automatisch gelesen)"),
            "apk_version",
        )
        self._set_tip(self.apk_version_row, "APK_VERSION: Wird automatisch aus dem Android-Projekt gelesen.")

        self.pow_diff_row = self._bind_cfg_entry(
            Adw.EntryRow(title="[Auto-Fill] Bot-Schutz beim TV-Koppeln (Standard: 16 — einfach so lassen)"),
            "pairing_pow_difficulty",
        )
        self._set_tip(self.pow_diff_row, "PAIRING_POW_DIFFICULTY: Schützt die Fire-TV-Kopplung gegen Brute-Force-Bots. Standard 16 ist optimal.")

        for r in (
            self.cf_worker_url_row,
            self.allowed_origins_row,
            self.environment_row,
            self.apk_version_row,
            self.pow_diff_row,
        ):
            exp_vars.add_row(r)
        grp_in.add(exp_vars)
        body.append(grp_in)

        grp_act = Adw.PreferencesGroup(
            title="2. Cloudflare einrichten (von oben nach unten klicken)",
            description="Erst-Einrichtung: A → B → C → D. Wenn du später nur 1 Variable änderst, reicht direkt ein Klick auf C („Senden“) — alles wird automatisch lokal gemerkt!",
        )

        r1 = Adw.ActionRow(title="A. Bei Cloudflare anmelden", subtitle="Einmalig: Öffnet den Browser — dort einfach auf „Allow“ klicken")
        b1 = Gtk.Button(label="Anmelden", valign=Gtk.Align.CENTER)
        b1.connect("clicked", self._on_wrangler_login)
        r1.add_suffix(b1)
        grp_act.add(r1)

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
        b3.add_css_class("suggested-action")
        b3.connect("clicked", self._on_push_cf_secrets)
        r3.add_suffix(b3)
        grp_act.add(r3)

        r4 = Adw.ActionRow(title="D. Tabellen vorbereiten &amp; Server starten", subtitle="Richtet die Datenbank ein und startet deinen Server")
        b4 = Gtk.Button(label="Server starten", valign=Gtk.Align.CENTER)
        b4.add_css_class("suggested-action")
        b4.connect("clicked", self._on_migrate_and_deploy)
        r4.add_suffix(b4)
        grp_act.add(r4)

        r5 = Adw.ActionRow(
            title="E. Bot automatisch einrichten &amp; absichern",
            subtitle="Verbindet deinen Bot mit dem Server, setzt das Menü und aktiviert den Datenschutz",
        )
        b5 = Gtk.Button(label="Bot einrichten", valign=Gtk.Align.CENTER)
        b5.add_css_class("suggested-action")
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
        _, body = self._make_step_page("github", ("import", "Weiter zu Schritt 4: Filme hochladen →"))

        grp_gh = Adw.PreferencesGroup(
            title="Android- &amp; Fire-TV-App automatisch bauen lassen",
            description="GitHub baut deine persönliche APK kostenlos in der Cloud. Dafür wird nur der App-Signierschlüssel übertragen — deine privaten TelePort-Schlüssel bleiben hier.",
        )
        self.github_repo_row = Adw.EntryRow(title="Dein GitHub-Projekt (z. B. meinname/TelePort)")
        self.github_repo_row.set_text(self.cfg["github_repo"])
        self.github_repo_row.connect("changed", self._on_github_repo_changed)
        grp_gh.add(self.github_repo_row)

        r1 = Adw.ActionRow(title="1. Mit GitHub verbinden", subtitle="Einmaliger Login im Browser")
        b1 = Gtk.Button(label="Anmelden", valign=Gtk.Align.CENTER)
        b1.connect("clicked", self._on_gh_auth_login)
        r1.add_suffix(b1)
        grp_gh.add(r1)

        r2 = Adw.ActionRow(title="2. App-Signatur zu GitHub übertragen", subtitle="Speichert die 4 Signier-Daten sicher in deinem GitHub-Projekt")
        b2 = Gtk.Button(label="Übertragen", valign=Gtk.Align.CENTER)
        b2.add_css_class("suggested-action")
        b2.connect("clicked", self._on_push_github_apk_secrets)
        r2.add_suffix(b2)
        grp_gh.add(r2)

        r3 = Adw.ActionRow(title="3. Android-App jetzt bauen", subtitle="Startet den Bau — nach ca. 3 Minuten unter GitHub → Actions herunterladbar")
        b3 = Gtk.Button(label="App bauen", valign=Gtk.Align.CENTER)
        b3.connect("clicked", self._on_trigger_github_apk_workflow)
        r3.add_suffix(b3)
        grp_gh.add(r3)
        body.append(grp_gh)

    def _build_step_import(self) -> None:
        _, body = self._make_step_page("import", ("admin", "Weiter zu Schritt 5: Admin-Verwaltung →"))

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
            subtitle="Klicke auf „Vorschau“ für Anzahl &amp; Dauer — bei großen Updates erscheinen hier passende Optionen.",
        )
        self._smart_big_update_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self._smart_big_update_box.set_visible(False)
        btn_smart_snap = Gtk.Button(label="Als Schnell-Paket (R2)")
        btn_smart_snap.set_tooltip_text("Lädt den ganzen Katalog als verschlüsseltes Paket hoch (schneller & überlebt Updates auf GitHub)")
        btn_smart_snap.connect("clicked", self._on_export_and_deploy_snapshot)
        btn_smart_midnight = Gtk.Button(label="Nachts planen")
        btn_smart_midnight.set_tooltip_text("Plant den großen Upload kurz vor dem täglichen Reset (00:00 UTC)")
        btn_smart_midnight.connect("clicked", self._on_schedule_pre_midnight_upload)
        self._smart_big_update_box.append(btn_smart_snap)
        self._smart_big_update_box.append(btn_smart_midnight)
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
        exp_adv = Adw.ExpanderRow(
            title="Weitere Optionen",
            subtitle="Cloud-Speicher (R2), Zeitplan, Bereinigung, Änderungen zurücksetzen &amp; Pfade",
        )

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
        self.r2_public_url_row.connect("changed", lambda _e: self._on_r2_config_changed())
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
            title="Snapshot-Upload-Protokoll",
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
        self.pack_seasons_switch.set_active(True)
        exp_adv.add_row(self.pack_seasons_switch)

        self.d1_quota_guard_switch = Adw.SwitchRow(
            title="Tageslimit-Schutz (pausiert automatisch bei Bedarf)",
            subtitle="Lässt Platz für Live-Logins &amp; Einladungen und macht nach 00:05 UTC automatisch weiter.",
        )
        self.d1_quota_guard_switch.set_active(True)
        exp_adv.add_row(self.d1_quota_guard_switch)

        self.format_row = Adw.ComboRow(title="Dateiformat")
        self.format_model = Gtk.StringList.new(["auto", "ndjson", "json-array", "csv", "sqlite"])
        self.format_row.set_model(self.format_model)
        exp_adv.add_row(self.format_row)

        self.app_key_file_row = self._add_path_row(
            exp_adv, "Schlüssel-Datei", str(Path(self.cfg["vault_dir"]) / "live_app_key.key"), False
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
