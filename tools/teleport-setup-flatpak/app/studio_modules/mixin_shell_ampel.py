"""TelePort Setup Studio — ShellAmpelMixin: CSS, status pills, live ampel checks, catalog channel banner/import, navigation, status/log bar, host command runner."""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import threading
import time
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gdk, Gio, Gtk  # noqa: E402

from urllib.parse import urlparse

from studio_modules.helpers_core import (
    APP_ID,
    APP_NAME,
    IN_FLATPAK,
    MAX_AUTO_DETECTED_CHANNELS,
    STUDIO_LOG_FILE,
    _STUDIO_LOG_LOCK,
    build_host_command,
    build_storage_channels_upsert_sql,
    detect_catalog_ndjson_path,
    extract_json_array_from_output,
    extract_json_object_from_output,
    host_command_context,
    load_vault_secrets_0600,
    redact_sensitive_log_text,
    save_config,
    scan_channel_ids_from_catalog,
)

from studio_modules.helpers_diagnostics import (
    MAX_LOG_BUFFER_LINES,
    SECONDARY_STEP_IDS,
    STUDIO_CSS,
    STUDIO_VERSION,
    build_redacted_diagnostic_report,
    check_telegram_webhook_live,
    check_vault_pubkey_against_worker,
    check_worker_health_live,
    classify_cli_http_warning,
    classify_dropped_file_path,
    detect_local_auth_hints,
    normalize_admin_pubkey_b64u,
    normalize_color_scheme,
    summarize_live_ampel,
)

class ShellAmpelMixin:
    def _on_css_parsing_error(
        self,
        _provider: Gtk.CssProvider,
        section: Gtk.CssSection,
        error: GLib.Error,
    ) -> None:
        loc = ""
        try:
            start = section.get_start_location() if section is not None else None
            if start is not None:
                loc = f" (Zeile {start.lines + 1}, Spalte {start.line_chars + 1})"
        except Exception:
            pass
        msg = f"GTK4-CSS-Parsefehler{loc}: {getattr(error, 'message', error)}"
        print(f"[TelePort CSS] {msg}", file=sys.stderr)
        try:
            self.append_log(msg)
        except Exception:
            pass

    def _install_css_provider(self) -> None:
        try:
            display = Gdk.Display.get_default()
            if not display:
                return
            provider = Gtk.CssProvider()
            provider.connect("parsing-error", self._on_css_parsing_error)
            if hasattr(provider, "load_from_string"):
                provider.load_from_string(STUDIO_CSS)
            else:
                provider.load_from_data(STUDIO_CSS.encode("utf-8"))
            Gtk.StyleContext.add_provider_for_display(
                display,
                provider,
                Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
            )
        except Exception as exc:
            msg = f"GTK4-CSS-Provider konnte nicht geladen werden: {exc}"
            print(f"[TelePort CSS] {msg}", file=sys.stderr)
            try:
                self.append_log(msg)
            except Exception:
                pass

    def _make_status_pill(self, text: str, css_class: str) -> Gtk.Label:
        lbl = Gtk.Label()
        lbl.set_markup(GLib.markup_escape_text(text))
        lbl.add_css_class("tp-pill")
        lbl.add_css_class(css_class)
        lbl.set_valign(Gtk.Align.CENTER)
        return lbl

    def _update_status_pill(self, lbl: Gtk.Label, text: str, css_class: str) -> None:
        lbl.set_markup(GLib.markup_escape_text(text))
        for cls in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
            lbl.remove_css_class(cls)
        lbl.add_css_class("tp-pill")
        lbl.add_css_class(css_class)

    def _on_vault_mismatch_banner_clicked(self, _banner: Optional[Adw.Banner] = None) -> None:
        res = self._last_vault_check_result if isinstance(self._last_vault_check_result, dict) else {}
        local_fp = str(res.get("local_fp") or "?")
        remote_fp = str(res.get("remote_fp") or "nicht gesetzt")
        dlg = Adw.AlertDialog(
            heading="Tresor-Schlüssel mit Server abgleichen?",
            body="",
        )
        dlg.set_body_use_markup(True)
        body_markup = (
            f"{GLib.markup_escape_text('Der lokale Schlüssel in deinem Tresor weicht vom laufenden TelePort-Server ab.')}\n\n"
            f"<b>{GLib.markup_escape_text(f'Tresor: {local_fp}  ≠  Server: {remote_fp}')}</b>\n\n"
            f"{GLib.markup_escape_text('Mit „Jetzt abgleichen“ werden deine lokal gespeicherten Zugangsdaten inkl. aktuellem Admin-Schlüssel direkt an Cloudflare gesendet.')}"
        )
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("step2", "Zu Server & Bot")
        dlg.add_response("sync", "Jetzt abgleichen")
        dlg.set_response_appearance("sync", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("sync")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "sync":
                self._on_push_cf_secrets(None)
            elif resp == "step2":
                self._go_to_step("cloudflare")
                self.show_toast("Klicke unter „Einrichtung: Server & Bot“ auf „C. Zugangsdaten an Cloudflare senden“.")

        dlg.connect("response", _on_resp)
        dlg.present(self)

    def _refresh_start_live_ampel(self) -> bool:
        if not hasattr(self, "ampel_worker_row"):
            return False
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        has_pub = (Path(vault_dir) / "admin_ed25519_public.key").is_file()
        has_priv = (Path(vault_dir) / "admin_ed25519_private.key").is_file()
        sec = load_vault_secrets_0600(vault_dir)
        has_primary_bot = bool(
            (hasattr(self, "bot_token_row") and self.bot_token_row.get_text().strip())
            or (hasattr(self, "bot_username_row") and self.bot_username_row.get_text().strip())
            or sec.get("BOT_TOKEN")
            or sec.get("TELEGRAM_BOT_TOKEN")
            or self.cfg.get("bot_username")
        )
        summary = summarize_live_ampel(
            self._last_vault_check_result,
            self._last_directory_data,
            worker_url,
            has_pub,
            health_check=self._last_health_check_result,
            d1_stats=self._last_d1_stats,
            directory_error=self._last_directory_error,
            has_local_priv=has_priv,
            has_primary_bot=has_primary_bot,
            telegram_webhook=self._last_telegram_webhook_result,
        )

        # Row 1: Worker /health
        self.ampel_worker_row.set_subtitle(GLib.markup_escape_text(summary["worker_sub"]))
        self._update_status_pill(self.ampel_worker_pill, *summary["worker_pill"])
        self._ampel_fix_targets["worker"] = summary["worker_fix"]
        self.ampel_worker_fix_btn.set_visible(summary["worker_state"] in ("warn", "error"))

        # Row 2: Vault-Admin-Key-Match
        self.ampel_vault_row.set_subtitle(GLib.markup_escape_text(summary["vault_sub"]))
        self._update_status_pill(self.ampel_vault_pill, *summary["vault_pill"])
        self._ampel_fix_targets["vault"] = summary["vault_fix"]
        self.ampel_vault_fix_btn.set_visible(summary["vault_state"] in ("warn", "error"))

        # Row 3: D1-Katalogstand
        self.ampel_catalog_row.set_subtitle(GLib.markup_escape_text(summary["catalog_sub"]))
        self._update_status_pill(self.ampel_catalog_pill, *summary["catalog_pill"])
        self._ampel_fix_targets["catalog"] = summary["catalog_fix"]
        self.ampel_catalog_fix_btn.set_visible(summary["catalog_state"] in ("warn", "error"))

        # Row 4: Geräte & Freigabe-Warteschlange
        dev_sub = summary["devices_sub"]
        if self._last_directory_loaded_clock and self._last_directory_data is not None:
            dev_sub = f"{dev_sub} · Stand: {self._last_directory_loaded_clock}"
        self.ampel_devices_row.set_subtitle(GLib.markup_escape_text(dev_sub))
        self._update_status_pill(self.ampel_devices_pill, *summary["devices_pill"])
        self._ampel_fix_targets["devices"] = summary["devices_fix"]
        dev_needs_fix = summary["devices_state"] in ("warn", "error")
        self.ampel_devices_fix_btn.set_visible(dev_needs_fix)
        if hasattr(self, "ampel_devices_cockpit_btn"):
            self.ampel_devices_cockpit_btn.set_visible(not dev_needs_fix)

        # Row 5: Speicherkanäle & Bot-Pool
        self.ampel_pool_row.set_subtitle(GLib.markup_escape_text(summary["pool_sub"]))
        self._update_status_pill(self.ampel_pool_pill, *summary["pool_pill"])
        self._ampel_fix_targets["pool"] = summary["pool_fix"]
        self.ampel_pool_fix_btn.set_visible(summary["pool_state"] in ("warn", "error"))

        if hasattr(self, "ampel_checked_at_lbl"):
            if self._vault_check_clock_str:
                self.ampel_checked_at_lbl.set_markup(
                    GLib.markup_escape_text(f"Stand: {self._vault_check_clock_str}")
                )
                self.ampel_checked_at_lbl.set_visible(True)
            else:
                self.ampel_checked_at_lbl.set_visible(False)

        # Update collapsed 1-line System-Status summary + header pill on Start page automatically!
        if hasattr(self, "ampel_expander"):
            if getattr(self, "_live_check_in_flight", False):
                self.ampel_expander.set_subtitle(GLib.markup_escape_text("Prüfung läuft…"))
                if hasattr(self, "ampel_summary_pill"):
                    self._update_status_pill(self.ampel_summary_pill, "Prüft…", "tp-pill-neutral")
            else:
                states = [
                    summary.get("worker_state"),
                    summary.get("vault_state"),
                    summary.get("catalog_state"),
                    summary.get("devices_state"),
                    summary.get("pool_state"),
                ]
                ok_cnt = sum(1 for st in states if st == "ok")
                warn_cnt = sum(1 for st in states if st == "warn")
                err_cnt = sum(1 for st in states if st == "error")
                issues = warn_cnt + err_cnt
                d1_s = self._last_d1_stats if isinstance(self._last_d1_stats, dict) else {}
                cat_cnt = int(d1_s.get("catalog_cnt") or 0) if d1_s.get("status") == "ok" else 0
                cat_part = f" · {cat_cnt:,} Titel".replace(",", ".") if cat_cnt > 0 else ""
                if issues == 0 and ok_cnt > 0:
                    self._ampel_summary_text = f"{ok_cnt}/5 bereit{cat_part}"
                    self.ampel_expander.set_subtitle(
                        GLib.markup_escape_text(f"✅ Alles bereit{cat_part} · Aufklappen für Details")
                    )
                    if hasattr(self, "ampel_summary_pill"):
                        self._update_status_pill(
                            self.ampel_summary_pill,
                            "5/5 bereit" if ok_cnt == 5 else f"{ok_cnt}/5 bereit",
                            "tp-pill-active",
                        )
                elif err_cnt > 0:
                    self._ampel_summary_text = f"{ok_cnt}/5 ok, {err_cnt} Fehler, {warn_cnt} Hinweis(e)"
                    self.ampel_expander.set_subtitle(
                        GLib.markup_escape_text(f"⚠️ {issues} Hinweis(e){cat_part} — aufklappen für 1-Klick-Lösung")
                    )
                    if hasattr(self, "ampel_summary_pill"):
                        self._update_status_pill(
                            self.ampel_summary_pill,
                            f"{err_cnt} Fehler",
                            "tp-pill-revoked",
                        )
                elif warn_cnt > 0:
                    self._ampel_summary_text = f"{ok_cnt}/5 ok, {warn_cnt} Hinweis(e)"
                    self.ampel_expander.set_subtitle(
                        GLib.markup_escape_text(f"⚠️ {issues} Hinweis(e){cat_part} — aufklappen für 1-Klick-Lösung")
                    )
                    if hasattr(self, "ampel_summary_pill"):
                        self._update_status_pill(
                            self.ampel_summary_pill,
                            f"{warn_cnt} Hinweis" if warn_cnt == 1 else f"{warn_cnt} Hinweise",
                            "tp-pill-waiting",
                        )
                else:
                    self._ampel_summary_text = "ungeprüft"
                    if hasattr(self, "ampel_summary_pill"):
                        self._update_status_pill(self.ampel_summary_pill, "Ungeprüft", "tp-pill-neutral")

        if hasattr(self, "_update_cloudflare_sidebar_badge"):
            self._update_cloudflare_sidebar_badge()
        if hasattr(self, "_refresh_start_page_mode"):
            self._refresh_start_page_mode()
        self._refresh_storage_channels_banner()
        return False

    def _set_ampel_checking_state(self, running: bool) -> bool:
        if hasattr(self, "ampel_check_spinner"):
            self.ampel_check_spinner.set_visible(running)
            if running:
                self.ampel_check_spinner.start()
            else:
                self.ampel_check_spinner.stop()
        if hasattr(self, "ampel_refresh_btn"):
            self.ampel_refresh_btn.set_sensitive(not running)
        if hasattr(self, "header_all_green_btn"):
            self.header_all_green_btn.set_sensitive(not running)
        if hasattr(self, "ampel_expander"):
            if running:
                self.ampel_expander.set_subtitle(GLib.markup_escape_text("Prüfung läuft…"))
                if hasattr(self, "ampel_summary_pill"):
                    self._update_status_pill(self.ampel_summary_pill, "Prüft…", "tp-pill-neutral")
            else:
                self._refresh_start_live_ampel()
        return False

    def _on_header_all_green_clicked(self, _btn: Optional[Gtk.Button] = None) -> None:
        self._on_run_all_green_live_check(notify_toast=True, force=True)
        if hasattr(self, "_refresh_all_cloud_auth_statuses"):
            self._refresh_all_cloud_auth_statuses(force=True)

    def _handle_ampel_fix_action(self, row_key: str) -> None:
        target = self._ampel_fix_targets.get(row_key)
        if not target:
            return
        if target == "vault_sync":
            self._on_vault_mismatch_banner_clicked(None)
        elif target == "import_channels":
            self._on_import_channels_from_catalog_banner_clicked(None)
        elif target == "set_webhook":
            self._on_admin_set_webhook(None)
        elif target == "admin_waiting":
            self._go_to_step("admin")
            if hasattr(self, "adm_filter_btns") and "waiting" in self.adm_filter_btns:
                self.adm_filter_btns["waiting"].set_active(True)
            self.show_toast("Wartende Geräte gefiltert — klicke auf „Alle Wartenden versorgen“ oder direkt am Gerät.")
        elif target == "admin_channels":
            if not self.expert_mode_btn.get_active():
                self.expert_mode_btn.set_active(True)
            self._go_to_step("admin")
            if hasattr(self, "adm_channels_list_exp"):
                self.adm_channels_list_exp.set_expanded(True)
            self.show_toast("Unter „Freunde & Geräte“ unten die Film-Kanäle & Bots prüfen oder aktivieren.")
        elif target in ("keys", "cloudflare", "github", "import", "admin", "recovery", "offline"):
            self._go_to_step(target)

    def _fetch_d1_live_overview_quiet(self, repo_dir: str, db_name: str) -> dict:
        """Runs one read-only D1 summary query quietly (with fallback if delivery_bots does not exist yet)."""
        if not db_name or not repo_dir or not os.path.isdir(repo_dir):
            return {"status": "error", "error": "Datenbank-Name oder Projekt-Ordner fehlt"}
        now_ms = int(time.time() * 1000)
        sql_full = (
            "SELECT "
            "(SELECT catalog_revision_id FROM system_meta WHERE id = 1) AS rev, "
            "(SELECT current_key_version FROM system_meta WHERE id = 1) AS kv, "
            "(SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0) AS catalog_cnt, "
            "(SELECT COUNT(*) FROM media_sources WHERE is_deleted = 0) AS sources_cnt, "
            "(SELECT COUNT(*) FROM allowed_users WHERE status = 'active') AS users_cnt, "
            "(SELECT COUNT(*) FROM user_devices WHERE revoked_at IS NULL) AS devices_cnt, "
            "(SELECT COUNT(*) FROM key_envelopes WHERE status = 'active') AS env_cnt, "
            "(SELECT COUNT(*) FROM storage_channels) AS ch_total, "
            "(SELECT COUNT(*) FROM storage_channels WHERE is_active = 1) AS ch_active, "
            "(SELECT COUNT(*) FROM delivery_bots) AS bots_total, "
            f"(SELECT COUNT(*) FROM delivery_bots WHERE is_active = 1 AND (flood_until IS NULL OR flood_until <= {now_ms})) AS bots_active, "
            f"(SELECT COUNT(*) FROM delivery_bots WHERE is_active = 1 AND flood_until > {now_ms}) AS bots_flood;"
        )
        rc, out = self._exec_quiet_host(
            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql_full],
            repo_dir,
            timeout=25,
        )
        if (rc != 0 or "[" not in out) and "no such table" in out.lower():
            sql_compat = (
                "SELECT "
                "(SELECT catalog_revision_id FROM system_meta WHERE id = 1) AS rev, "
                "(SELECT current_key_version FROM system_meta WHERE id = 1) AS kv, "
                "(SELECT COUNT(*) FROM media_catalog WHERE is_deleted = 0) AS catalog_cnt, "
                "(SELECT COUNT(*) FROM media_sources WHERE is_deleted = 0) AS sources_cnt, "
                "(SELECT COUNT(*) FROM allowed_users WHERE status = 'active') AS users_cnt, "
                "(SELECT COUNT(*) FROM user_devices WHERE revoked_at IS NULL) AS devices_cnt, "
                "(SELECT COUNT(*) FROM key_envelopes WHERE status = 'active') AS env_cnt, "
                "(SELECT COUNT(*) FROM storage_channels) AS ch_total, "
                "(SELECT COUNT(*) FROM storage_channels WHERE is_active = 1) AS ch_active;"
            )
            rc, out = self._exec_quiet_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql_compat],
                repo_dir,
                timeout=25,
            )
        if rc != 0 or "[" not in out:
            warn_info = classify_cli_http_warning(out)
            err_msg = warn_info[1] if warn_info else "wrangler d1 execute fehlgeschlagen"
            return {"status": "error", "error": err_msg}
        try:
            arr = extract_json_array_from_output(out)
            row = (arr[0].get("results") or [{}])[0]
            size_bytes = int((arr[0].get("meta") or {}).get("size_after") or 0)
            res = {
                "status": "ok",
                "catalog_loaded": True,
                "bots_loaded": True,
                "rev": int(row.get("rev") or 0),
                "kv": max(1, int(row.get("kv") or 1)),
                "catalog_cnt": int(row.get("catalog_cnt") or 0),
                "sources_cnt": int(row.get("sources_cnt") or 0),
                "users_cnt": int(row.get("users_cnt") or 0),
                "devices_cnt": int(row.get("devices_cnt") or 0),
                "env_cnt": int(row.get("env_cnt") or 0),
                "ch_total": int(row.get("ch_total") or 0),
                "ch_active": int(row.get("ch_active") or 0),
                "bots_total": int(row.get("bots_total") or 0),
                "bots_active": int(row.get("bots_active") or 0),
                "bots_flood": int(row.get("bots_flood") or 0),
                "size_bytes": size_bytes,
            }
            GLib.idle_add(self._mirror_d1_rev_kv_to_import_rows, res["rev"], res["kv"])
            return res
        except Exception as exc:
            return {"status": "error", "error": f"JSON-Parsefehler: {exc}"}

    def _on_start_rev_manual_changed(self, _row: Adw.SpinRow, _pspec: object) -> None:
        if not getattr(self, "_programmatic_rev_kv_update", False):
            self._start_rev_user_modified = True

    def _on_key_version_manual_changed(self, _row: Adw.SpinRow, _pspec: object) -> None:
        if not getattr(self, "_programmatic_rev_kv_update", False):
            self._key_version_user_modified = True

    def _mirror_d1_rev_kv_to_import_rows(self, rev: int, kv: int) -> bool:
        """Mirrors live D1 catalog revision (rev + 1) and key version into Step 4 SpinRows unless manually edited."""
        next_rev = max(1, int(rev) + 1)
        safe_kv = max(1, int(kv))
        self._programmatic_rev_kv_update = True
        try:
            if hasattr(self, "start_rev_row") and not getattr(self, "_start_rev_user_modified", False):
                if int(self.start_rev_row.get_value()) != next_rev:
                    self.start_rev_row.set_value(next_rev)
            if hasattr(self, "key_version_row") and not getattr(self, "_key_version_user_modified", False):
                if int(self.key_version_row.get_value()) != safe_kv:
                    self.key_version_row.set_value(safe_kv)
        finally:
            self._programmatic_rev_kv_update = False
        return False

    def _sync_detected_channels_to_ui(self, valid_ids: List[str], *, persist_vault: bool = True) -> bool:
        """Consistently populates empty channel fields across Step 2 & Step 5 without overwriting manual values."""
        if not valid_ids:
            return False
        all_csv = ",".join(valid_ids[:MAX_AUTO_DETECTED_CHANNELS])
        first_id = valid_ids[0]
        changed_step2 = False
        if hasattr(self, "storage_channels_row") and not self.storage_channels_row.get_text().strip():
            self.storage_channels_row.set_text(all_csv)
            changed_step2 = True
        if hasattr(self, "harvest_cache_row") and not self.harvest_cache_row.get_text().strip():
            self.harvest_cache_row.set_text(first_id)
            changed_step2 = True
        if hasattr(self, "adm_channel_id_row") and not self.adm_channel_id_row.get_text().strip():
            self.adm_channel_id_row.set_text(first_id)
        if hasattr(self, "adm_bot_channels_row") and not self.adm_bot_channels_row.get_text().strip():
            self.adm_bot_channels_row.set_text(all_csv)
        if persist_vault and changed_step2 and hasattr(self, "_save_step2_fields_to_vault"):
            self._save_step2_fields_to_vault()
        return False

    def _apply_d1_stats_to_admin_rows(self, stats: dict) -> bool:
        if not isinstance(stats, dict) or stats.get("status") != "ok":
            return False
        if not hasattr(self, "adm_stat_catalog_row"):
            return False
        size_bytes = int(stats.get("size_bytes") or 0)
        size_mb = f"{size_bytes / (1024 * 1024):.1f} MB" if size_bytes > 0 else "unbekannt"
        cat_txt = (
            f"{int(stats.get('catalog_cnt', 0)):,} Filme/Serien · "
            f"{int(stats.get('sources_cnt', 0)):,} Quellen · "
            f"Revision #{int(stats.get('rev', 0)):,}"
        ).replace(",", ".")
        usr_txt = (
            f"{int(stats.get('users_cnt', 0))} aktive Nutzer · "
            f"{int(stats.get('devices_cnt', 0))} Geräte · "
            f"Schlüssel v{int(stats.get('kv', 1))} ({int(stats.get('env_cnt', 0))} aktive Hüllen)"
        )
        ch_txt = (
            f"{int(stats.get('ch_active', 0))}/{int(stats.get('ch_total', 0))} aktive Kanäle · "
            f"{int(stats.get('bots_active', 0))} Pool-Bots aktiv · Datenbank-Größe: {size_mb}"
        )
        self.adm_stats_row.set_subtitle(
            GLib.markup_escape_text(f"✅ Zuletzt aktualisiert um {time.strftime('%H:%M:%S')}")
        )
        self.adm_stat_catalog_row.set_subtitle(GLib.markup_escape_text(cat_txt))
        self.adm_stat_users_row.set_subtitle(GLib.markup_escape_text(usr_txt))
        self.adm_stat_channels_row.set_subtitle(GLib.markup_escape_text(ch_txt))
        return False

    def _refresh_storage_channels_banner(self) -> bool:
        if not hasattr(self, "storage_channels_banner"):
            return False
        ds = self._last_d1_stats if isinstance(self._last_d1_stats, dict) else {}
        if ds.get("status") != "ok":
            return False
        ch_total = int(ds.get("ch_total") or 0)
        if ch_total > 0:
            self.storage_channels_banner.set_revealed(False)
            return False

        cat_path = detect_catalog_ndjson_path(
            self.import_input_row.get_text().strip() if hasattr(self, "import_input_row") else "",
            self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else "",
        )
        if cat_path:
            if cat_path == self._cached_catalog_channels_path and self._cached_catalog_channels:
                preview_ids = ", ".join(cid for cid, _ in self._cached_catalog_channels[:3])
                more = len(self._cached_catalog_channels) - 3
                extra = f" (+{more} weitere)" if more > 0 else ""
                banner_txt = (
                    f"Noch keine Film-Kanäle hinterlegt — {len(self._cached_catalog_channels)} Kanal-ID(s) in "
                    f"{Path(cat_path).name} gefunden: {preview_ids}{extra}"
                )
            else:
                banner_txt = (
                    f"Noch keine Film-Kanäle hinterlegt — {Path(cat_path).name} gefunden"
                )
                if not self._catalog_scan_in_flight:
                    self._schedule_background_catalog_channel_preview(cat_path)
        else:
            banner_txt = "Noch keine Film-Kanäle hinterlegt — aus deiner Katalog-Datei übernehmen"

        self.storage_channels_banner.set_title(GLib.markup_escape_text(banner_txt))
        self.storage_channels_banner.set_button_label("Kanäle übernehmen")
        self.storage_channels_banner.set_revealed(True)
        return False

    def _schedule_background_catalog_channel_preview(self, cat_path: str) -> None:
        self._catalog_scan_in_flight = True

        def _scan() -> None:
            try:
                found = scan_channel_ids_from_catalog(cat_path)
                self._cached_catalog_channels = found
                self._cached_catalog_channels_path = cat_path
            except Exception:
                pass
            finally:
                self._catalog_scan_in_flight = False
                GLib.idle_add(self._refresh_storage_channels_banner)

        threading.Thread(target=_scan, daemon=True).start()

    def _on_import_channels_from_catalog_banner_clicked(self, _banner: Optional[Adw.Banner] = None) -> None:
        cat_path = detect_catalog_ndjson_path(
            self.import_input_row.get_text().strip() if hasattr(self, "import_input_row") else "",
            self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else "",
        )
        if cat_path and os.path.isfile(cat_path):
            self._scan_and_preview_catalog_channels_import(cat_path)
            return

        dlg = Gtk.FileDialog(title="catalog.ndjson für Kanal-Übernahme wählen")

        def _on_picked(d: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                f = d.open_finish(res)
                if not f:
                    return
                picked = f.get_path() or ""
                if picked and os.path.isfile(picked):
                    if hasattr(self, "import_input_row"):
                        self.import_input_row.set_text(picked)
                    self._scan_and_preview_catalog_channels_import(picked)
            except Exception:
                pass

        dlg.open(self, None, _on_picked)

    def _scan_and_preview_catalog_channels_import(self, cat_path: str) -> None:
        self.show_toast(f"Durchsuche {Path(cat_path).name} nach Kanal-IDs…", timeout=3)

        def _bg() -> None:
            found = scan_channel_ids_from_catalog(cat_path)
            self._cached_catalog_channels = found
            self._cached_catalog_channels_path = cat_path
            GLib.idle_add(self._present_catalog_channels_import_preview, cat_path, found)

        threading.Thread(target=_bg, daemon=True).start()

    def _present_catalog_channels_import_preview(self, cat_path: str, found: List[Tuple[str, int]]) -> bool:
        fname = Path(cat_path).name
        if not found:
            dlg_empty = Adw.AlertDialog(
                heading="Keine Kanal-IDs erkannt",
                body="",
            )
            dlg_empty.set_body_use_markup(True)
            dlg_empty.set_body(
                GLib.markup_escape_text(
                    f"In „{fname}“ wurden keine Telegram-Kanal-IDs (-100… oder t.me/c/…) gefunden. "
                    "Du kannst deinen Film-Kanal unter „Freunde & Geräte“ manuell eintragen."
                )
            )
            dlg_empty.add_response("close", "Schließen")
            dlg_empty.add_response("admin", "Zu Freunde & Geräte")
            dlg_empty.set_response_appearance("admin", Adw.ResponseAppearance.SUGGESTED)
            dlg_empty.set_default_response("admin")
            dlg_empty.set_close_response("close")

            def _on_empty_resp(_d: Adw.AlertDialog, resp: str) -> None:
                if resp == "admin":
                    if not self.expert_mode_btn.get_active():
                        self.expert_mode_btn.set_active(True)
                    self._go_to_step("admin")

            dlg_empty.connect("response", _on_empty_resp)
            dlg_empty.present(self)
            return False

        channel_ids = [cid for cid, _ in found]
        preview_lines = [
            f"• {cid}  ({cnt:,} Treffer)".replace(",", ".")
            for cid, cnt in found[:12]
        ]
        if len(found) > 12:
            preview_lines.append(f"… und {len(found) - 12} weitere Kanal-IDs")

        intro = (
            f"Aus „{fname}“ wurden {len(found)} Telegram-Kanal-ID(s) erkannt:"
        )
        footer = (
            "Alle oben gezeigten Kanäle werden als aktive Film-Kanäle in deiner Datenbank gespeichert."
        )
        body_markup = (
            f"{GLib.markup_escape_text(intro)}\n\n"
            f"<tt>{GLib.markup_escape_text(chr(10).join(preview_lines))}</tt>\n\n"
            f"{GLib.markup_escape_text(footer)}"
        )

        dlg = Adw.AlertDialog(
            heading=f"Kanäle aus {fname} übernehmen?",
            body="",
        )
        dlg.set_body_use_markup(True)
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        confirm_lbl = f"Speichern ({len(channel_ids)} Kanal)" if len(channel_ids) == 1 else f"Speichern ({len(channel_ids)} Kanäle)"
        dlg.add_response("confirm", confirm_lbl)
        dlg.set_response_appearance("confirm", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("confirm")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "confirm":
                self._commit_catalog_channels_to_d1(channel_ids)

        dlg.connect("response", _on_resp)
        dlg.present(self)
        return False

    def _commit_catalog_channels_to_d1(self, channel_ids: List[str]) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql_text, valid_ids = build_storage_channels_upsert_sql(channel_ids, role="storage", zone="eu-central")
        if not valid_ids or not sql_text:
            self.show_toast("Keine gültigen -100… Kanal-IDs zum Speichern vorhanden.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status(f"Speichere {len(valid_ids)} Speicherkanal/-kanäle in D1…", 0.35)
            tmp_sql_path: Optional[Path] = None
            try:
                if len(valid_ids) <= 8:
                    rc, out = self._exec_sync_host(
                        ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql_text],
                        repo_dir,
                    )
                else:
                    fd_sql, tmp_sql_str = tempfile.mkstemp(prefix="teleport-storage-channels-", suffix=".sql", dir="/tmp")
                    tmp_sql_path = Path(tmp_sql_str)
                    try:
                        os.fchmod(fd_sql, 0o600)
                    except OSError:
                        pass
                    with os.fdopen(fd_sql, "w", encoding="utf-8") as fh:
                        fh.write(sql_text + "\n")
                    rc, out = self._exec_sync_host(
                        ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={tmp_sql_path}"],
                        repo_dir,
                    )
                if rc != 0:
                    warn_info = classify_cli_http_warning(out)
                    return False, (warn_info[1] if warn_info else "Speichern der Kanäle in D1 fehlgeschlagen.")
            finally:
                if tmp_sql_path is not None:
                    try:
                        tmp_sql_path.unlink(missing_ok=True)
                    except Exception:
                        pass

            self._set_status("Lade aktualisierte Speicherkanäle aus D1…", 0.8)
            rc2, out2 = self._exec_quiet_host(
                [
                    "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command",
                    "SELECT channel_id, role, zone, is_active, health_status, fail_count FROM storage_channels ORDER BY role, channel_id;",
                ],
                repo_dir,
                timeout=20,
            )
            loaded_rows: Optional[List[dict]] = None
            if rc2 == 0 and "[" in out2:
                try:
                    loaded_rows = extract_json_array_from_output(out2)[0].get("results") or []
                except Exception:
                    loaded_rows = None

            def _apply_ui() -> bool:
                self._sync_detected_channels_to_ui(valid_ids, persist_vault=True)
                if loaded_rows is not None and hasattr(self, "adm_channels_list_exp"):
                    self._render_loaded_channels_ui(loaded_rows)
                    if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("catalog_loaded", True):
                        self._apply_d1_stats_to_admin_rows(self._last_d1_stats)
                else:
                    if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
                        self._last_d1_stats["ch_total"] = max(int(self._last_d1_stats.get("ch_total") or 0), len(valid_ids))
                        self._last_d1_stats["ch_active"] = max(int(self._last_d1_stats.get("ch_active") or 0), len(valid_ids))
                    self._refresh_start_live_ampel()
                return False

            GLib.idle_add(_apply_ui)
            return True, f"✅ {len(valid_ids)} Film-Kanal/-Kanäle erfolgreich übernommen!"

        self._run_background("Film-Kanäle aus Katalog-Datei übernehmen", task)

    def _on_run_all_green_live_check(
        self,
        notify_toast: bool = True,
        silent_startup: bool = False,
        force: bool = False,
    ) -> None:
        if self._live_check_in_flight or self._vault_check_in_flight:
            if notify_toast:
                self.show_toast("Prüfung läuft bereits…")
            return
        now_mono = time.monotonic()
        if not force and now_mono < self._vault_check_backoff_until:
            if not silent_startup and notify_toast:
                rem_b = max(1, int(self._vault_check_backoff_until - now_mono))
                self.show_toast(f"Kurze Schutzpause noch {rem_b} s aktiv.")
            return
        min_gap = 3.0 if notify_toast else 25.0
        if not force and self._vault_check_last_ts > 0 and (now_mono - self._vault_check_last_ts) < min_gap:
            if notify_toast:
                self.show_toast("Status wurde gerade erst geprüft — bitte kurz warten.")
            return

        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        admin_ids = self.admin_ids_row.get_text().strip()
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sec_local = load_vault_secrets_0600(vault_dir)
        bot_token_local = (
            self.bot_token_row.get_text().strip()
            or sec_local.get("BOT_TOKEN")
            or sec_local.get("TELEGRAM_BOT_TOKEN")
            or ""
        ).strip()
        has_priv = (Path(vault_dir) / "admin_ed25519_private.key").is_file()
        has_pub = (Path(vault_dir) / "admin_ed25519_public.key").is_file()

        self._live_check_in_flight = True
        self._vault_check_in_flight = True
        self._vault_check_last_ts = now_mono
        GLib.idle_add(self._set_ampel_checking_state, True)

        def _worker() -> None:
            try:
                results: Dict[str, object] = {}

                def _job_health_and_vault() -> None:
                    if not worker_url.startswith("https://"):
                        results["health"] = {"status": "skipped", "ok": False}
                        results["vault"] = {"status": "skipped", "mismatch": False}
                        return
                    h_res = check_worker_health_live(vault_dir, worker_url, timeout=6.0)
                    results["health"] = h_res
                    h_st = str(h_res.get("status") or "")
                    if h_st == "rate_limited":
                        self._vault_check_backoff_until = time.monotonic() + 60.0
                        results["vault"] = {"status": "rate_limited", "http_code": 429, "mismatch": False, "source": "/health"}
                        return
                    if h_st == "ok" and h_res.get("admin_pubkey_fp") and has_pub:
                        try:
                            local_pub = normalize_admin_pubkey_b64u(
                                (Path(vault_dir) / "admin_ed25519_public.key").read_text(encoding="utf-8")
                            )
                            local_fp = hashlib.sha256(local_pub.encode("utf-8")).hexdigest()[:12]
                            remote_fp = str(h_res.get("admin_pubkey_fp") or "").strip().lower()
                            results["vault"] = {
                                "status": "checked",
                                "source": "/health",
                                "mismatch": remote_fp != local_fp,
                                "local_pub": local_pub,
                                "remote_pub": "",
                                "local_fp": local_fp,
                                "remote_fp": remote_fp,
                            }
                            return
                        except Exception:
                            pass
                    if h_st in ("not_found", "d1_error", "unreachable", "auth_mismatch"):
                        results["vault"] = {
                            "status": h_st,
                            "http_code": int(h_res.get("http_code") or 0),
                            "mismatch": False,
                            "source": "/health",
                        }
                        return
                    v_res = check_vault_pubkey_against_worker(vault_dir, worker_url, admin_ids, timeout=6.0)
                    if str(v_res.get("status") or "") == "rate_limited":
                        self._vault_check_backoff_until = time.monotonic() + 60.0
                    results["vault"] = v_res

                def _job_d1_stats() -> None:
                    has_wrangler_cfg = bool(
                        repo_dir
                        and (
                            (Path(repo_dir) / "wrangler.jsonc").is_file()
                            or (Path(repo_dir) / "wrangler.json").is_file()
                            or (Path(repo_dir) / "wrangler.toml").is_file()
                        )
                    )
                    if silent_startup and (not db_name or not has_wrangler_cfg):
                        return
                    results["d1"] = self._fetch_d1_live_overview_quiet(repo_dir, db_name)

                def _job_telegram_webhook() -> None:
                    if not bot_token_local or not worker_url.startswith("https://"):
                        return
                    if not force and time.monotonic() < self._tg_webhook_backoff_until:
                        return
                    tg_res = check_telegram_webhook_live(bot_token_local, worker_url, timeout=5.0)
                    if str(tg_res.get("status") or "") == "rate_limited":
                        self._tg_webhook_backoff_until = time.monotonic() + float(tg_res.get("retry_after") or 60)
                    results["telegram_webhook"] = tg_res

                def _job_devices() -> None:
                    if silent_startup:
                        return
                    if not worker_url.startswith("https://") or not has_priv:
                        return
                    rc_d, out_d = self._exec_quiet_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                        repo_dir,
                        timeout=25,
                    )
                    if rc_d == 0:
                        try:
                            results["directory"] = extract_json_object_from_output(out_d)
                            results["directory_error"] = None
                            return
                        except Exception as exc:
                            results["directory_error"] = f"Antwort unlesbar ({exc})"
                            return
                    warn_d = classify_cli_http_warning(out_d)
                    results["directory_error"] = warn_d[1] if warn_d else "Admin-Abfrage fehlgeschlagen"

                threads = [
                    threading.Thread(target=_job_health_and_vault, daemon=True),
                    threading.Thread(target=_job_d1_stats, daemon=True),
                    threading.Thread(target=_job_telegram_webhook, daemon=True),
                ]
                if not silent_startup:
                    threads.append(threading.Thread(target=_job_devices, daemon=True))
                for t in threads:
                    t.start()
                for t in threads:
                    t.join(timeout=28.0)

                if isinstance(results.get("health"), dict):
                    self._last_health_check_result = results["health"]  # type: ignore[assignment]
                if isinstance(results.get("vault"), dict):
                    self._last_vault_check_result = results["vault"]  # type: ignore[assignment]
                if isinstance(results.get("d1"), dict):
                    self._last_d1_stats = results["d1"]  # type: ignore[assignment]
                if isinstance(results.get("telegram_webhook"), dict):
                    self._last_telegram_webhook_result = results["telegram_webhook"]  # type: ignore[assignment]
                if "directory_error" in results:
                    self._last_directory_error = results.get("directory_error")  # type: ignore[assignment]
                dir_obj = results.get("directory") if isinstance(results.get("directory"), dict) else None
                self._vault_check_clock_str = time.strftime("%H:%M:%S")

                def _apply_all() -> bool:
                    v_res = self._last_vault_check_result if isinstance(self._last_vault_check_result, dict) else {}
                    v_st = str(v_res.get("status") or "")
                    if v_st == "checked" and v_res.get("mismatch"):
                        lfp = str(v_res.get("local_fp") or "?")
                        rfp = str(v_res.get("remote_fp") or "nicht gesetzt")
                        self.vault_mismatch_banner.set_title(
                            GLib.markup_escape_text(f"Vault-Schlüssel weicht vom Live-Worker ab (Lokal: {lfp} ≠ Live: {rfp})")
                        )
                        self.vault_mismatch_banner.set_revealed(True)
                    elif v_st == "auth_mismatch":
                        self.vault_mismatch_banner.set_title(
                            GLib.markup_escape_text("Worker-Secrets weichen vom lokalen Tresor ab (HTTP 401/403)")
                        )
                        self.vault_mismatch_banner.set_revealed(True)
                    elif v_st == "checked":
                        self.vault_mismatch_banner.set_revealed(False)

                    if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
                        self._apply_d1_stats_to_admin_rows(self._last_d1_stats)
                    if dir_obj is not None:
                        self._render_loaded_users_ui(dir_obj)
                    else:
                        self._refresh_start_live_ampel()

                    if notify_toast:
                        sec_now = load_vault_secrets_0600(vault_dir)
                        has_bot_now = bool(
                            self.bot_token_row.get_text().strip()
                            or self.bot_username_row.get_text().strip()
                            or sec_now.get("BOT_TOKEN")
                            or sec_now.get("TELEGRAM_BOT_TOKEN")
                            or self.cfg.get("bot_username")
                        )
                        sum_now = summarize_live_ampel(
                            self._last_vault_check_result,
                            self._last_directory_data,
                            worker_url,
                            has_pub,
                            health_check=self._last_health_check_result,
                            d1_stats=self._last_d1_stats,
                            directory_error=self._last_directory_error,
                            has_local_priv=has_priv,
                            has_primary_bot=has_bot_now,
                            telegram_webhook=self._last_telegram_webhook_result,
                        )
                        states = [
                            sum_now["worker_state"],
                            sum_now["vault_state"],
                            sum_now["catalog_state"],
                            sum_now["devices_state"],
                            sum_now["pool_state"],
                        ]
                        ok_c = sum(1 for s in states if s == "ok")
                        warn_c = sum(1 for s in states if s == "warn")
                        err_c = sum(1 for s in states if s == "error")
                        if ok_c == 5:
                            self.show_toast("🟢 Alles grün! Alle 5 Prüfungen bestanden.")
                        else:
                            parts = [f"{ok_c}/5 grün"]
                            if warn_c:
                                parts.append(f"{warn_c} Hinweis(e)")
                            if err_c:
                                parts.append(f"{err_c} Fehler")
                            self.show_toast("Status: " + " · ".join(parts) + " — klicke rechts auf „Beheben“.")
                    return False

                GLib.idle_add(_apply_all)
            except Exception:
                GLib.idle_add(self._refresh_start_live_ampel)
            finally:
                self._live_check_in_flight = False
                self._vault_check_in_flight = False
                GLib.idle_add(self._set_ampel_checking_state, False)

        threading.Thread(target=_worker, daemon=True).start()

    def _schedule_silent_vault_sync_check(self) -> bool:
        self._on_run_all_green_live_check(notify_toast=False, silent_startup=True)
        return False

    def _trigger_silent_vault_sync_check(self, notify_toast: bool = False, force: bool = False) -> None:
        if force:
            self._vault_check_backoff_until = 0.0
            self._tg_webhook_backoff_until = 0.0
        self._on_run_all_green_live_check(
            notify_toast=notify_toast,
            silent_startup=(not notify_toast and not force),
            force=force,
        )

    def _on_toggle_sidebar_tools(self, btn: Gtk.ToggleButton) -> None:
        show_all = btn.get_active()
        btn.set_label("Setup & Werkzeuge ▾" if show_all else "Setup & Werkzeuge ▸")
        for sid in SECONDARY_STEP_IDS:
            row = self._sidebar_rows.get(sid)
            if row is not None:
                row.set_visible(show_all)

    def _on_toggle_expert_mode(self, btn: Gtk.ToggleButton) -> None:
        enabled = bool(btn.get_active())
        self.cfg["expert_mode"] = enabled
        save_config(self.cfg)
        self._apply_expert_mode(enabled)
        self.show_toast(
            "Erweiterte Ansicht aktiv — alle Profi-Werkzeuge sind sichtbar."
            if enabled
            else "Alltags-Ansicht aktiv — nur die wichtigsten Bereiche sind sichtbar."
        )

    def _apply_expert_mode(self, enabled: bool) -> None:
        if hasattr(self, "sidebar_tools_btn"):
            if enabled and not self.sidebar_tools_btn.get_active():
                self.sidebar_tools_btn.set_active(True)
            elif not enabled and self.sidebar_tools_btn.get_active():
                self.sidebar_tools_btn.set_active(False)
        show_secondary = bool(enabled or (hasattr(self, "sidebar_tools_btn") and self.sidebar_tools_btn.get_active()))
        for sid in SECONDARY_STEP_IDS:
            row = self._sidebar_rows.get(sid)
            if row is not None:
                row.set_visible(show_secondary)
        for grp in getattr(self, "adm_expert_groups", []):
            grp.set_visible(enabled)
        if hasattr(self, "adm_more_tools_btn") and self.adm_more_tools_btn.get_active() != enabled:
            self.adm_more_tools_btn.set_active(enabled)
        if not show_secondary and hasattr(self, "stack") and self.stack.get_visible_child_name() in SECONDARY_STEP_IDS:
            self._go_to_step("start")

    def _go_to_step(self, step_id: str) -> None:
        if step_id in SECONDARY_STEP_IDS and hasattr(self, "sidebar_tools_btn") and not self.sidebar_tools_btn.get_active():
            self.sidebar_tools_btn.set_active(True)
        row = self._sidebar_rows.get(step_id)
        if row:
            self.sidebar_list.select_row(row)

    def _on_sidebar_selected(self, _listbox: Gtk.ListBox, row: Optional[Gtk.ListBoxRow]) -> None:
        if not row:
            return
        step_id = row.get_name()
        self.stack.set_visible_child_name(step_id)
        titles = {
            "start": ("Übersicht", "Dein aktueller Status auf einen Blick"),
            "import": ("Filme & Serien", "Erst lokal verschlüsseln, dann hochladen"),
            "admin": ("Freunde & Geräte", "Einladungen, Mitglieder, Wünsche & Gastpässe"),
            "keys": ("Einrichtung: Schlüssel", "Einmalig erstellen und sicher im Tresor speichern"),
            "cloudflare": ("Einrichtung: Server & Bot", "Cloudflare-Server und Telegram-Bot verbinden"),
            "github": ("Einrichtung: Handy-/TV-App", "Optional — für Android-Handy & Fire TV"),
            "recovery": ("Sicherung & Notfall", "Schlüssel wiederherstellen, Tresor-Sicherung & Diagnose"),
            "offline": ("Offline & Heim-WLAN", "Offline-Koffer verwalten & Filme im Heim-WLAN übertragen"),
        }
        t, s = titles.get(step_id, (APP_NAME, ""))
        self.content_title.set_title(t)
        self.content_title.set_subtitle(s)
        if hasattr(self, "split_view") and self.split_view.get_collapsed():
            self.split_view.set_show_content(True)
        if step_id == "admin":
            self._maybe_trigger_admin_autoload()
        elif step_id == "start":
            self._refresh_start_live_ampel()
        elif step_id == "cloudflare":
            if hasattr(self, "_refresh_cloudflare_auth_status"):
                self._refresh_cloudflare_auth_status()
        elif step_id == "github":
            if hasattr(self, "_refresh_github_step_status"):
                self._refresh_github_step_status()
        elif step_id == "offline":
            if hasattr(self, "_render_offline_vault_list"):
                self._render_offline_vault_list()

    def show_toast(
        self,
        message: str,
        timeout: int = 4,
        button_label: Optional[str] = None,
        on_button_clicked: Optional[Callable[[], None]] = None,
    ) -> None:
        raw_msg = str(message)
        toast = Adw.Toast.new("")
        if hasattr(toast, "set_use_markup"):
            toast.set_use_markup(False)
            toast.set_title(raw_msg)
        else:
            toast.set_title(GLib.markup_escape_text(raw_msg))
        toast.set_timeout(timeout)
        if button_label and on_button_clicked is not None:
            toast.set_button_label(str(button_label))
            toast.connect("button-clicked", lambda _t, cb=on_button_clicked: cb())
        self.toast_overlay.add_toast(toast)

    def _make_step_page(self, name: str, next_step: Optional[Tuple[str, str]] = None) -> Tuple[Gtk.Box, Gtk.Box]:
        scrolled = Gtk.ScrolledWindow()
        scrolled.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        scrolled.set_vexpand(True)

        clamp = Adw.Clamp()
        clamp.set_maximum_size(720)
        clamp.set_margin_top(18)
        clamp.set_margin_bottom(22)
        clamp.set_margin_start(18)
        clamp.set_margin_end(18)

        outer = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=20)
        body = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=20)
        outer.append(body)

        if next_step:
            target_id, btn_label = next_step
            nav_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
            nav_box.set_halign(Gtk.Align.END)
            btn_next = Gtk.Button(label=btn_label)
            btn_next.add_css_class("pill")
            btn_next.connect("clicked", lambda _b, tid=target_id: self._go_to_step(tid))
            nav_box.append(btn_next)
            outer.append(nav_box)

        clamp.set_child(outer)
        scrolled.set_child(clamp)
        self.stack.add_named(scrolled, name)
        return outer, body

    def _add_path_row(
        self,
        parent_widget,
        title: str,
        initial: str,
        select_folder: bool,
        on_change: Optional[Callable[[str], None]] = None,
    ) -> Adw.EntryRow:
        row = Adw.EntryRow(title=title)
        row.set_text(initial)
        btn = Gtk.Button(icon_name="folder-open-symbolic", valign=Gtk.Align.CENTER)
        btn.add_css_class("flat")
        btn.set_tooltip_text("Auswählen…")

        def on_browse(_btn: Gtk.Button) -> None:
            dialog = Gtk.FileDialog(title=title)
            if select_folder:
                dialog.select_folder(self, None, self._on_file_dialog_done, (row, True, on_change))
            else:
                dialog.open(self, None, self._on_file_dialog_done, (row, False, on_change))

        btn.connect("clicked", on_browse)
        row.add_suffix(btn)
        if on_change:
            row.connect("changed", lambda r: on_change(r.get_text().strip()))
        if isinstance(parent_widget, Adw.ExpanderRow):
            parent_widget.add_row(row)
        else:
            parent_widget.add(row)
        return row

    def _on_file_dialog_done(self, dialog: Gtk.FileDialog, result: Gio.AsyncResult, user_data: tuple) -> None:
        row, is_folder, on_change = user_data
        try:
            gfile = dialog.select_folder_finish(result) if is_folder else dialog.open_finish(result)
            if gfile and gfile.get_path():
                row.set_text(gfile.get_path())
                if on_change:
                    on_change(gfile.get_path())
        except Exception:
            pass

    def _build_status_and_log_bar(self) -> Gtk.Box:
        container = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        container.set_margin_top(6)
        container.set_margin_bottom(8)
        container.set_margin_start(12)
        container.set_margin_end(12)

        top_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        self.progress_bar = Gtk.ProgressBar()
        self.progress_bar.set_show_text(True)
        self.progress_bar.set_text("Bereit")
        self.progress_bar.set_fraction(0.0)
        self.progress_bar.set_hexpand(True)
        self.progress_bar.set_valign(Gtk.Align.CENTER)
        top_bar.append(self.progress_bar)

        self.cancel_task_btn = Gtk.Button(label="Abbrechen")
        self.cancel_task_btn.add_css_class("destructive-action")
        self.cancel_task_btn.set_valign(Gtk.Align.CENTER)
        self.cancel_task_btn.set_tooltip_text("Laufende Hintergrund-Aktion sauber abbrechen")
        self.cancel_task_btn.set_visible(False)
        self.cancel_task_btn.connect("clicked", self._on_cancel_task_clicked)
        top_bar.append(self.cancel_task_btn)

        self.log_toggle_btn = Gtk.ToggleButton(label="Details anzeigen")
        self.log_toggle_btn.add_css_class("flat")
        self.log_toggle_btn.set_tooltip_text("Technisches Protokoll ein- oder ausblenden (Strg+L)")
        self.log_toggle_btn.connect("toggled", self._on_toggle_log)
        top_bar.append(self.log_toggle_btn)
        container.append(top_bar)

        self.log_revealer = Gtk.Revealer()
        self.log_revealer.set_transition_type(Gtk.RevealerTransitionType.SLIDE_UP)
        self.log_revealer.set_reveal_child(False)

        log_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        log_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        lbl = Gtk.Label(label="Technisches Protokoll (automatisch bereinigt)", xalign=0.0)
        lbl.add_css_class("dim-label")
        lbl.set_hexpand(True)
        log_bar.append(lbl)

        btn_copy = Gtk.Button(icon_name="edit-copy-symbolic")
        btn_copy.add_css_class("flat")
        btn_copy.set_tooltip_text("Bereinigtes Protokoll in die Zwischenablage kopieren (Strg+Umschalt+C)")
        btn_copy.connect("clicked", self._on_copy_log_clicked)
        log_bar.append(btn_copy)

        btn_diag = Gtk.Button(icon_name="document-save-symbolic")
        btn_diag.add_css_class("flat")
        btn_diag.set_tooltip_text("Diagnosebericht (ohne Geheimnisse) als Textdatei speichern")
        btn_diag.connect("clicked", self._on_export_diagnostic_report)
        log_bar.append(btn_diag)

        btn_clr = Gtk.Button(label="Leeren")
        btn_clr.add_css_class("flat")
        btn_clr.connect("clicked", lambda _b: self.log_buffer.set_text(""))
        log_bar.append(btn_clr)
        log_box.append(log_bar)

        scrolled = Gtk.ScrolledWindow()
        scrolled.set_min_content_height(145)
        scrolled.set_max_content_height(220)
        self.log_view = Gtk.TextView()
        self.log_view.set_editable(False)
        self.log_view.set_monospace(True)
        self.log_view.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        self.log_view.add_css_class("tp-log-view")
        self.log_buffer = self.log_view.get_buffer()
        self._init_log_buffer_tags()
        scrolled.set_child(self.log_view)
        log_box.append(scrolled)

        self.log_revealer.set_child(log_box)
        container.append(self.log_revealer)
        return container

    def _init_log_buffer_tags(self) -> None:
        buf = self.log_buffer
        buf.create_tag("ts", foreground="#8b949e")
        buf.create_tag("head", weight=700, foreground="#3584e4")
        buf.create_tag("ok", foreground="#2ec27e")
        buf.create_tag("warn", foreground="#e5a50a")
        buf.create_tag("err", weight=600, foreground="#e01b24")

    def _on_toggle_log(self, btn: Gtk.ToggleButton) -> None:
        show = btn.get_active()
        self.log_revealer.set_reveal_child(show)
        btn.set_label("Details ausblenden" if show else "Details anzeigen")

    def _reveal_log_on_error(self) -> None:
        GLib.idle_add(lambda: (self.log_toggle_btn.set_active(True), False)[1])

    def _get_log_buffer_text(self) -> str:
        start_it = self.log_buffer.get_start_iter()
        end_it = self.log_buffer.get_end_iter()
        return self.log_buffer.get_text(start_it, end_it, False)

    def _on_copy_log_clicked(self, *_args) -> None:
        text = redact_sensitive_log_text(self._get_log_buffer_text())
        if not text.strip():
            self.show_toast("Protokoll ist aktuell leer.")
            return
        display = Gdk.Display.get_default()
        if display is not None:
            display.get_clipboard().set(text)
            self.show_toast("Bereinigtes Protokoll in die Zwischenablage kopiert.")

    def _collect_diagnostic_meta(self) -> dict:
        w_url = ""
        if hasattr(self, "worker_url_row"):
            w_url = self.worker_url_row.get_text().strip()
        w_host = urlparse(w_url).netloc if w_url.startswith("https://") else "nicht gesetzt"
        cf_info = getattr(self, "_last_cf_auth_info", None) or {}
        gh_info = getattr(self, "_last_gh_auth_info", None) or {}
        cf_st = str(cf_info.get("status") or "ungeprüft")
        if cf_info.get("logged_in"):
            cf_st = f"logged_in ({cf_info.get('auth_mode') or 'oauth'}, {len(cf_info.get('accounts') or [])} Konto/Konten)"
        gh_st = str(gh_info.get("status") or "ungeprüft")
        if gh_info.get("logged_in"):
            gh_acc = str(gh_info.get("account") or "")
            gh_st = f"{gh_st} (@{gh_acc})" if gh_acc else gh_st
        return {
            "in_flatpak": IN_FLATPAK,
            "worker_host": w_host or "nicht gesetzt",
            "db_name": self.db_name_row.get_text().strip() if hasattr(self, "db_name_row") else "",
            "cf_status": cf_st,
            "gh_status": gh_st,
            "gh_repo": self.github_repo_row.get_text().strip() if hasattr(self, "github_repo_row") else "",
            "ampel_summary": getattr(self, "_ampel_summary_text", "ungeprüft"),
        }

    def _on_export_diagnostic_report(self, *_args) -> None:
        report = build_redacted_diagnostic_report(
            self._collect_diagnostic_meta(),
            self._get_log_buffer_text(),
        )
        dlg = Gtk.FileDialog(title="Diagnosebericht speichern")
        dlg.set_initial_name(f"teleport-diagnose-{time.strftime('%Y%m%d-%H%M%S')}.txt")

        def _on_saved(d: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                gfile = d.save_finish(res)
                if not gfile or not gfile.get_path():
                    return
                out_p = Path(gfile.get_path())
                fd = os.open(str(out_p), os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    os.fchmod(fh.fileno(), 0o600)
                    fh.write(report)
                self.show_toast(f"Diagnosebericht gespeichert: {out_p.name}")
            except Exception:
                pass

        dlg.save(self, None, _on_saved)

    def append_log(self, text: str) -> None:
        ts = time.strftime("%H:%M:%S")
        safe_text = redact_sensitive_log_text(text)
        ts_prefix = f"[{ts}] "
        body_line = f"{safe_text}\n"
        line = ts_prefix + body_line
        try:
            with _STUDIO_LOG_LOCK:
                STUDIO_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
                os.chmod(STUDIO_LOG_FILE.parent, 0o700)
                nofollow = getattr(os, "O_NOFOLLOW", 0)
                if STUDIO_LOG_FILE.is_file() and not STUDIO_LOG_FILE.is_symlink() and STUDIO_LOG_FILE.stat().st_size > 2 * 1024 * 1024:
                    rfd = os.open(str(STUDIO_LOG_FILE), os.O_RDONLY | nofollow)
                    with os.fdopen(rfd, "rb") as rfh:
                        tail_bytes = rfh.read()[-(512 * 1024) :]
                    trim_fd = os.open(str(STUDIO_LOG_FILE), os.O_WRONLY | os.O_CREAT | os.O_TRUNC | nofollow, 0o600)
                    with os.fdopen(trim_fd, "wb") as tfh:
                        os.fchmod(tfh.fileno(), 0o600)
                        tfh.write(tail_bytes)
                fd = os.open(str(STUDIO_LOG_FILE), os.O_WRONLY | os.O_CREAT | os.O_APPEND | nofollow, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    os.fchmod(fh.fileno(), 0o600)
                    fh.write(line)
        except Exception:
            pass

        low = safe_text.lower()
        body_tag: Optional[str] = None
        if safe_text.startswith("=== "):
            body_tag = "head"
        elif "fehler" in low or "❌" in safe_text or "error:" in low or "abgebrochen:" in low:
            body_tag = "err"
        elif "⚠️" in safe_text or "warnung" in low or "hinweis:" in low:
            body_tag = "warn"
        elif "✅" in safe_text or safe_text.startswith("fertig:") or "[pass]" in low:
            body_tag = "ok"

        def _do() -> bool:
            buf = self.log_buffer
            if buf.get_line_count() > MAX_LOG_BUFFER_LINES:
                trim_start = buf.get_start_iter()
                ok_iter, trim_end = buf.get_iter_at_line(300)
                if ok_iter:
                    buf.delete(trim_start, trim_end)
            end_iter = buf.get_end_iter()
            buf.insert_with_tags_by_name(end_iter, ts_prefix, "ts")
            end_iter = buf.get_end_iter()
            if body_tag:
                buf.insert_with_tags_by_name(end_iter, body_line, body_tag)
            else:
                buf.insert(end_iter, body_line)
            mark = buf.create_mark(None, buf.get_end_iter(), False)
            self.log_view.scroll_to_mark(mark, 0.0, False, 0.0, 1.0)
            buf.delete_mark(mark)
            return False

        GLib.idle_add(_do)

    def _set_status(self, text: str, fraction: Optional[float] = None) -> None:
        def _do() -> bool:
            self.progress_bar.set_text(text)
            if fraction is not None:
                self.progress_bar.set_fraction(max(0.0, min(1.0, fraction)))
            return False

        GLib.idle_add(_do)

    def _pulse_progress_tick(self) -> bool:
        if not self.running_task:
            return False
        if not self._has_exact_progress:
            self.progress_bar.pulse()
        return True

    def _set_busy(self, busy: bool, status_text: Optional[str] = None) -> None:
        def _do() -> bool:
            self.running_task = busy
            self.spinner.set_visible(busy)
            if hasattr(self, "cancel_task_btn"):
                self.cancel_task_btn.set_visible(busy)
                self.cancel_task_btn.set_sensitive(busy)
            if busy:
                self._has_exact_progress = False
                self.spinner.start()
                if status_text:
                    self.progress_bar.set_text(status_text)
                GLib.timeout_add(140, self._pulse_progress_tick)
            else:
                self.spinner.stop()
                if status_text:
                    self.progress_bar.set_text(status_text)
            return False

        GLib.idle_add(_do)

    def _terminate_active_proc(self) -> None:
        """Cleanly terminates any running background host subprocess."""
        self._task_cancel_event.set()
        with self._active_proc_lock:
            proc = self._active_proc
        if proc is None:
            return
        try:
            if proc.poll() is None:
                proc.terminate()
                def _force_kill_later(p: subprocess.Popen) -> None:
                    try:
                        p.wait(timeout=2.0)
                    except Exception:
                        try:
                            if p.poll() is None:
                                p.kill()
                        except Exception:
                            pass
                threading.Thread(target=_force_kill_later, args=(proc,), daemon=True).start()
        except Exception:
            pass

    def _on_cancel_task_clicked(self, _btn: Gtk.Button) -> None:
        if not self.running_task:
            return
        self.cancel_task_btn.set_sensitive(False)
        self._set_status("Breche laufende Aktion ab…")
        self.append_log("⚠️ Abbruch durch Benutzer angefordert…")
        self._terminate_active_proc()

    def _send_background_desktop_notification(self, title: str, body: str) -> None:
        """Sends a subtle GNOME desktop notification when a longer task finishes while unfocused."""
        try:
            if self.is_active():
                return
            app = self.get_application()
            if app is None:
                return
            notif = Gio.Notification.new(str(title))
            notif.set_body(str(body))
            app.send_notification("teleport-studio-task", notif)
        except Exception:
            pass

    def _exec_sync_host(
        self,
        argv: List[str],
        cwd: str,
        extra_env: Optional[Dict[str, str]] = None,
        on_line: Optional[Callable[[str], None]] = None,
        log_output: bool = True,
        timeout_sec: Optional[float] = None,
    ) -> Tuple[int, str]:
        """Runs a host command synchronously inside a background worker thread, streaming live output."""
        if self._task_cancel_event.is_set():
            return -2, "Aktion vom Benutzer abgebrochen."
        with host_command_context(argv, cwd, extra_env) as cmd:
            env = os.environ.copy()
            if not IN_FLATPAK and extra_env:
                env.update(extra_env)
            collected: List[str] = []
            try:
                proc = subprocess.Popen(
                    cmd,
                    cwd=None if IN_FLATPAK else cwd,
                    env=env,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.STDOUT,
                    text=True,
                    bufsize=1,
                )
            except OSError as exc:
                err_msg = f"Befehl konnte nicht gestartet werden: {exc}"
                if log_output:
                    self.append_log(err_msg)
                return -1, err_msg
            with self._active_proc_lock:
                self._active_proc = proc
            timed_out = threading.Event()
            watchdog: Optional[threading.Timer] = None
            if timeout_sec is not None and timeout_sec > 0:
                def _on_timeout() -> None:
                    timed_out.set()
                    try:
                        proc.terminate()
                    except Exception:
                        pass
                    try:
                        proc.wait(timeout=2)
                    except Exception:
                        try:
                            proc.kill()
                        except Exception:
                            pass
                watchdog = threading.Timer(timeout_sec, _on_timeout)
                watchdog.daemon = True
                watchdog.start()
            try:
                assert proc.stdout is not None
                for raw_line in proc.stdout:
                    line = raw_line.rstrip("\r\n")
                    if line.startswith("PROGRESS_JSON:"):
                        try:
                            ev = json.loads(line[len("PROGRESS_JSON:") :])
                            pct = float(ev.get("percent", 0)) / 100.0
                            msg = str(ev.get("message", ""))
                            self._has_exact_progress = True
                            self._set_status(f"{msg} ({int(pct * 100)}%)", pct)
                            self.append_log(f"[{int(pct * 100)}%] {msg}")
                            if on_line is not None:
                                on_line(line)
                            continue
                        except Exception:
                            pass
                    collected.append(line)
                    if on_line is not None:
                        try:
                            on_line(line)
                        except Exception:
                            pass
                    if log_output:
                        self.append_log(line)
                rc = proc.wait()
            finally:
                with self._active_proc_lock:
                    if self._active_proc is proc:
                        self._active_proc = None
                if watchdog is not None:
                    watchdog.cancel()
            if self._task_cancel_event.is_set():
                return -2, "Aktion vom Benutzer abgebrochen."
            if timed_out.is_set():
                return -1, f"Zeitüberschreitung nach {int(timeout_sec or 0)}s."
            return rc, "\n".join(collected)

    def _run_background(
        self,
        title: str,
        fn: Callable[[], Tuple[bool, str]],
        on_complete: Optional[Callable[[bool, str], None]] = None,
        *,
        error_toast_action: Optional[Tuple[str, Callable[[], None]]] = None,
        success_toast_action: Optional[Tuple[str, Callable[[], None]]] = None,
    ) -> None:
        if self.running_task:
            self.show_toast("Es läuft bereits eine Aktion — bitte kurz warten.")
            return
        self._task_cancel_event.clear()
        self.running_task = True
        started_mono = time.monotonic()
        self._set_busy(True, f"{title}…")
        self.append_log(f"=== {title} ===")

        def worker() -> None:
            ok = False
            msg = ""
            try:
                ok, msg = fn()
            except Exception as exc:
                self.append_log(f"FEHLER: {exc}")
                ok = False
                msg = str(exc)
            finally:
                was_cancelled = self._task_cancel_event.is_set()
                elapsed_sec = time.monotonic() - started_mono
                if was_cancelled and not ok:
                    msg = "Aktion abgebrochen."
                    self.append_log(f"=== Abgebrochen durch Benutzer: {title} ===")
                elif ok:
                    self.append_log(f"=== Fertig: {msg or title} ===")
                else:
                    self.append_log(f"=== Abgebrochen: {msg or title} ===")
                    self._reveal_log_on_error()

                def _finish_on_main() -> bool:
                    # Release busy lock strictly BEFORE firing follow-up callbacks (prevents Busy-Deadlocks)
                    self.running_task = False
                    self._task_cancel_event.clear()
                    self.spinner.stop()
                    self.spinner.set_visible(False)
                    if hasattr(self, "cancel_task_btn"):
                        self.cancel_task_btn.set_visible(False)
                    if ok:
                        self.progress_bar.set_text(f"Fertig: {msg or title}")
                        self.progress_bar.set_fraction(1.0)
                        if success_toast_action is not None:
                            self.show_toast(
                                msg or f"{title} erfolgreich!",
                                timeout=6,
                                button_label=success_toast_action[0],
                                on_button_clicked=success_toast_action[1],
                            )
                        else:
                            self.show_toast(msg or f"{title} erfolgreich!")
                        if elapsed_sec >= 4.0:
                            self._send_background_desktop_notification(f"{title} fertig", msg or "Erfolgreich abgeschlossen.")
                    elif was_cancelled:
                        self.progress_bar.set_text(f"Abgebrochen: {title}")
                        self.progress_bar.set_fraction(0.0)
                        self.show_toast(f"{title} wurde abgebrochen.")
                    else:
                        self.progress_bar.set_text(f"Hinweis/Fehler: {title}")
                        self.progress_bar.set_fraction(0.0)
                        if error_toast_action is not None:
                            self.show_toast(
                                msg or f"{title} fehlgeschlagen — siehe Details.",
                                timeout=7,
                                button_label=error_toast_action[0],
                                on_button_clicked=error_toast_action[1],
                            )
                        else:
                            self.show_toast(msg or f"{title} fehlgeschlagen — siehe Details.")
                        if elapsed_sec >= 4.0:
                            self._send_background_desktop_notification(
                                f"{title} — Hinweis",
                                msg or "Aktion konnte nicht abgeschlossen werden.",
                            )
                    self._refresh_autofill_status()
                    if on_complete is not None:
                        try:
                            on_complete(ok, msg)
                        except Exception as cb_exc:
                            self.append_log(f"Folge-Aktion fehlgeschlagen: {cb_exc}")
                    return False

                GLib.idle_add(_finish_on_main)

        threading.Thread(target=worker, daemon=True).start()

    def _confirm_action(self, heading: str, body: str, confirm_label: str, on_confirm: Callable[[], None]) -> None:
        """Shows a native Libadwaita confirmation dialog before destructive actions."""
        dlg = Adw.AlertDialog(heading=heading, body=body)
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

    def _add_nav_overview_row(self, grp: Adw.PreferencesGroup, title: str, target_step: str) -> Adw.ActionRow:
        row = Adw.ActionRow(title=title, subtitle="Prüfe…")
        btn = Gtk.Button(label="Öffnen →", valign=Gtk.Align.CENTER)
        btn.add_css_class("flat")
        btn.connect("clicked", lambda _b, tid=target_step: self._go_to_step(tid))
        row.add_suffix(btn)
        grp.add(row)
        return row

    def _apply_color_scheme(self, scheme: str, *, persist: bool = True) -> None:
        clean = normalize_color_scheme(scheme)
        try:
            sm = Adw.StyleManager.get_default()
            scheme_map = {
                "system": Adw.ColorScheme.DEFAULT,
                "light": Adw.ColorScheme.FORCE_LIGHT,
                "dark": Adw.ColorScheme.FORCE_DARK,
            }
            sm.set_color_scheme(scheme_map.get(clean, Adw.ColorScheme.DEFAULT))
        except Exception:
            pass
        if persist:
            self.cfg["color_scheme"] = clean
            save_config(self.cfg)
        act = self.lookup_action("color-scheme")
        if act is not None:
            try:
                cur_state = act.get_state()
                if cur_state is None or cur_state.get_string() != clean:
                    act.set_state(GLib.Variant.new_string(clean))
            except Exception:
                pass

    def _install_window_actions(self) -> None:
        init_scheme = normalize_color_scheme(self.cfg.get("color_scheme", "system"))
        act_scheme = Gio.SimpleAction.new_stateful(
            "color-scheme",
            GLib.VariantType.new("s"),
            GLib.Variant.new_string(init_scheme),
        )
        act_scheme.connect(
            "activate",
            lambda _a, param: self._apply_color_scheme(param.get_string() if param else "system", persist=True),
        )
        self.add_action(act_scheme)

        def _reg(name: str, cb: Callable[[], None]) -> None:
            a = Gio.SimpleAction.new(name, None)
            a.connect("activate", lambda _a, _p, fn=cb: fn())
            self.add_action(a)

        _reg("refresh-all", lambda: self._on_header_all_green_clicked(None))
        _reg("toggle-log", lambda: self.log_toggle_btn.set_active(not self.log_toggle_btn.get_active()))
        _reg("toggle-expert", lambda: self.expert_mode_btn.set_active(not self.expert_mode_btn.get_active()))
        _reg("copy-log", self._on_copy_log_clicked)
        _reg("export-diag", self._on_export_diagnostic_report)
        _reg("show-shortcuts", self._on_show_shortcuts_dialog)
        _reg("show-about", self._on_show_about_dialog)
        _reg("go-start", lambda: self._go_to_step("start"))
        _reg("go-import", lambda: self._go_to_step("import"))
        _reg("go-admin", lambda: self._go_to_step("admin"))
        _reg("quit", lambda: self.close())

    def _build_primary_menu(self) -> Gio.Menu:
        menu = Gio.Menu()

        sec_theme = Gio.Menu()
        sec_theme.append("System (Automatisch)", "win.color-scheme::system")
        sec_theme.append("Hell", "win.color-scheme::light")
        sec_theme.append("Dunkel", "win.color-scheme::dark")
        menu.append_section("Erscheinungsbild", sec_theme)

        sec_actions = Gio.Menu()
        sec_actions.append("Status & Cloud-Konten prüfen", "win.refresh-all")
        sec_actions.append("Protokoll ein-/ausblenden", "win.toggle-log")
        sec_actions.append("Protokoll kopieren", "win.copy-log")
        sec_actions.append("Diagnosebericht speichern…", "win.export-diag")
        menu.append_section("Werkzeuge", sec_actions)

        sec_app = Gio.Menu()
        sec_app.append("Tastenkürzel", "win.show-shortcuts")
        sec_app.append("Über TelePort Setup Studio", "win.show-about")
        menu.append_section(None, sec_app)
        return menu

    def _on_show_shortcuts_dialog(self, *_args) -> None:
        shortcuts = [
            ("Strg + R  /  F5", "System-Status & Cloud-Konten neu prüfen"),
            ("Strg + L", "Technisches Protokoll ein- oder ausblenden"),
            ("Strg + Umschalt + C", "Bereinigtes Protokoll kopieren"),
            ("Strg + E", "Erweiterte Ansicht umschalten"),
            ("Strg + 1 / 2 / 3", "Direkt zu Übersicht / Filme & Serien / Freunde & Geräte"),
            ("Strg + ?", "Diese Tastenkürzel-Übersicht öffnen"),
            ("Strg + Q", "Setup Studio beenden"),
        ]
        if hasattr(Adw, "Dialog"):
            dlg = Adw.Dialog(title="Tastenkürzel")
            dlg.set_content_width(480)
            tb = Adw.ToolbarView()
            tb.add_top_bar(Adw.HeaderBar())
            page = Adw.PreferencesPage()
            grp = Adw.PreferencesGroup(
                title=GLib.markup_escape_text("Schnellzugriff per Tastatur"),
                description=GLib.markup_escape_text("Tipp: Du kannst auch Katalog-Dateien oder Tresor-Backups einfach ins Fenster ziehen."),
            )
            for keys, desc in shortcuts:
                row = Adw.ActionRow(title=GLib.markup_escape_text(desc))
                pill = self._make_status_pill(keys, "tp-pill-neutral")
                row.add_suffix(pill)
                grp.add(row)
            page.add(grp)
            tb.set_content(page)
            dlg.set_child(tb)
            dlg.present(self)
        else:
            lines = [f"{k}  —  {d}" for k, d in shortcuts]
            alert = Adw.AlertDialog(heading="Tastenkürzel", body="\n".join(lines))
            alert.add_response("close", "Schließen")
            alert.set_default_response("close")
            alert.present(self)

    def _on_show_about_dialog(self, *_args) -> None:
        env_label = "Flatpak-Sandbox" if IN_FLATPAK else "Lokale Desktop-Installation"
        if hasattr(Adw, "AboutDialog"):
            about = Adw.AboutDialog(
                application_name=APP_NAME,
                application_icon=APP_ID,
                version=STUDIO_VERSION,
                developer_name="TelePort Contributors",
                comments=(
                    f"Lokales Zero-Knowledge Setup, 0x02-Delta-Import & Geräte-Cockpit ({env_label}). "
                    "Alle Geheimnisse bleiben lokal im 0600-Tresor."
                ),
                license_type=Gtk.License.MIT_X11,
            )
            about.set_debug_info(
                build_redacted_diagnostic_report(self._collect_diagnostic_meta(), self._get_log_buffer_text(), max_log_lines=80)
            )
            about.set_debug_info_filename("teleport-diagnose.txt")
            about.present(self)
        else:
            about_win = Adw.AboutWindow(
                transient_for=self,
                application_name=APP_NAME,
                application_icon=APP_ID,
                version=STUDIO_VERSION,
                developer_name="TelePort Contributors",
                comments=f"Lokales Zero-Knowledge Setup & Geräte-Cockpit ({env_label}).",
                license_type=Gtk.License.MIT_X11,
            )
            about_win.present()

    def _install_file_drop_target(self) -> None:
        """Enables Drag & Drop of catalog files, .tpvault.enc backups, or TelePort repo folders onto the window."""
        target = Gtk.DropTarget.new(Gdk.FileList, Gdk.DragAction.COPY)

        def _on_enter(_t: Gtk.DropTarget, _x: float, _y: float) -> Gdk.DragAction:
            if hasattr(self, "_root_box"):
                self._root_box.add_css_class("tp-drop-active")
            return Gdk.DragAction.COPY

        def _on_leave(_t: Gtk.DropTarget) -> None:
            if hasattr(self, "_root_box"):
                self._root_box.remove_css_class("tp-drop-active")

        def _on_drop(_t: Gtk.DropTarget, value: object, _x: float, _y: float) -> bool:
            if hasattr(self, "_root_box"):
                self._root_box.remove_css_class("tp-drop-active")
            try:
                files = value.get_files() if hasattr(value, "get_files") else []
            except Exception:
                files = []
            if not files:
                return False
            first_path = files[0].get_path() if hasattr(files[0], "get_path") else ""
            if not first_path:
                return False
            return self._handle_dropped_path(first_path)

        target.connect("enter", _on_enter)
        target.connect("leave", _on_leave)
        target.connect("drop", _on_drop)
        self.add_controller(target)

    def _handle_dropped_path(self, file_path: str) -> bool:
        kind = classify_dropped_file_path(file_path)
        fname = Path(file_path).name
        if kind == "vault_backup":
            if hasattr(self, "restore_file_row"):
                self.restore_file_row.set_text(file_path)
            self._go_to_step("recovery")
            self.show_toast(f"Tresor-Backup geladen: {fname} — Passwort eingeben & wiederherstellen.")
            return True
        if kind == "catalog":
            if hasattr(self, "import_input_row"):
                self.import_input_row.set_text(file_path)
            self._go_to_step("import")
            self.show_toast(
                f"Katalog-Datei übernommen: {fname}",
                timeout=6,
                button_label="Assistent starten",
                on_button_clicked=self._open_catalog_wizard_dialog,
            )
            return True
        if kind == "repo_dir":
            if hasattr(self, "repo_dir_row"):
                self.repo_dir_row.set_text(file_path)
            self.show_toast(f"TelePort Projekt-Ordner übernommen: {fname}")
            return True
        self.show_toast("Nicht unterstützt — ziehe eine Katalog-Datei (.ndjson/.json/.csv/.db) oder ein Backup (.tpvault.enc) hinein.")
        return False

    def _on_window_active_changed(self, _win: Adw.ApplicationWindow, _pspec: object) -> None:
        """Auto-verifies Cloudflare/GitHub login when user returns from browser/terminal OAuth."""
        if not self.is_active():
            return
        now_m = time.monotonic()
        if (now_m - getattr(self, "_last_focus_hint_check_ts", 0.0)) < 2.5:
            return
        self._last_focus_hint_check_ts = now_m

        cf_info = getattr(self, "_last_cf_auth_info", None)
        gh_info = getattr(self, "_last_gh_auth_info", None)
        cf_needs = isinstance(cf_info, dict) and not bool(cf_info.get("logged_in")) and str(cf_info.get("status") or "") in ("logged_out", "expired")
        gh_needs = isinstance(gh_info, dict) and (not bool(gh_info.get("logged_in")) or str(gh_info.get("status") or "") == "missing_scopes")
        if not cf_needs and not gh_needs:
            return
        try:
            hints = detect_local_auth_hints()
        except Exception:
            return
        if cf_needs and str((hints.get("cloudflare") or {}).get("hint") or "") == "likely_logged_in":
            if hasattr(self, "_refresh_cloudflare_auth_status"):
                self._refresh_cloudflare_auth_status(force=True)
        if gh_needs and str((hints.get("github") or {}).get("hint") or "") == "likely_logged_in":
            if hasattr(self, "_refresh_github_step_status"):
                self._refresh_github_step_status(force=True)
