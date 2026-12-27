"""TelePort Setup Studio — ImportR2Mixin: Delta reset, encrypt options, preview, upload timers, catalog wizard, merge channels, R2 snapshot, and 1-click upload."""

import json
import os
import secrets
import shutil
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    extract_json_array_from_output,
    extract_json_object_from_output,
    redact_sensitive_log_text,
    save_config,
    sync_wrangler_vars,
)

class ImportR2Mixin:
    def _on_reset_delta_state(self, _btn: Gtk.Button) -> None:
        state_file = Path(self.cfg["state_file"])

        def _do_reset() -> None:
            if state_file.is_file():
                state_file.unlink()
            self._refresh_autofill_status()
            self.show_toast("Zurückgesetzt — nächster Upload überträgt alle Einträge.")

        self._confirm_action(
            "Änderungs-Merker zurücksetzen?",
            "Beim nächsten Upload werden alle Filme und Serien erneut komplett übertragen (auf dem Server wird nichts gelöscht).",
            "Ja, zurücksetzen",
            _do_reset,
        )

    def _fetch_d1_head_sync(
        self,
        repo_dir: str,
        db_name: str,
        fallback_rev: int = 1,
        fallback_kv: int = 1,
    ) -> Tuple[int, int]:
        """Auto-fetches (next_start_rev, key_version) from remote D1; falls back cleanly to pre-captured UI values."""
        sql = "SELECT catalog_revision_id, current_key_version FROM system_meta WHERE id = 1"
        rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql], repo_dir)
        if rc == 0 and "[" in out:
            try:
                row = extract_json_array_from_output(out)[0]["results"][0]
                next_rev = int(row.get("catalog_revision_id", 0)) + 1
                kv = max(1, int(row.get("current_key_version", 1)))
                GLib.idle_add(self.start_rev_row.set_value, next_rev)
                GLib.idle_add(self.key_version_row.set_value, kv)
                return next_rev, kv
            except Exception:
                pass
        return max(1, int(fallback_rev)), max(1, int(fallback_kv))

    def _collect_encrypt_opts(self) -> Dict[str, Any]:
        """Snapshots all encryption/import GTK widget values on the GTK main thread."""
        return {
            "fmt": self.format_model.get_string(self.format_row.get_selected()) or "auto",
            "input_file": self.import_input_row.get_text().strip(),
            "chunks_dir": self.chunks_dir_row.get_text().strip(),
            "delta_mode": bool(self.delta_mode_switch.get_active()),
            "state_file": str(self.cfg["state_file"]),
            "prune_missing": bool(getattr(self, "prune_missing_switch", None) and self.prune_missing_switch.get_active()),
            "pack_seasons": bool(getattr(self, "pack_seasons_switch", None) and self.pack_seasons_switch.get_active()),
            "app_key_file": self.app_key_file_row.get_text().strip(),
            "map_invalid_ids": bool(self.map_invalid_ids_switch.get_active()),
            "fallback_rev": int(self.start_rev_row.get_value()),
            "fallback_kv": int(self.key_version_row.get_value()),
        }

    def _build_encrypt_argv(self, dry_run: bool, start_rev: int, kv: int, opts: Optional[Dict[str, Any]] = None) -> List[str]:
        o = opts if opts is not None else self._collect_encrypt_opts()
        argv = [
            "npx", "tsx", "scripts/import-catalog-bulk.ts",
            "--input", str(o["input_file"]),
            "--format", str(o["fmt"]),
            "--key-version", str(kv),
            "--start-revision", str(start_rev),
            "--out-dir", str(o["chunks_dir"]),
        ]
        if o["delta_mode"]:
            argv.extend(["--state-file", str(o["state_file"])])
            if o["prune_missing"]:
                argv.append("--prune-missing")
        if o["pack_seasons"]:
            argv.append("--pack-seasons")
        if dry_run:
            argv.append("--dry-run")
        else:
            argv.extend(["--app-key-file", str(o["app_key_file"])])
        if o["map_invalid_ids"]:
            argv.append("--map-invalid-ids")
        return argv

    def _on_preview_import(self, _btn: Gtk.Button) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        enc_opts = self._collect_encrypt_opts()

        def task() -> Tuple[bool, str]:
            self._set_status("Lade aktuellen Stand aus der Cloud…", 0.2)
            start_rev, kv = self._fetch_d1_head_sync(
                repo_dir, db_name, enc_opts["fallback_rev"], enc_opts["fallback_kv"]
            )
            self._set_status("Prüfe Datei (Vorschau)…", 0.6)
            rc, out = self._exec_sync_host(self._build_encrypt_argv(True, start_rev, kv, enc_opts), repo_dir)
            if rc != 0:
                return False, "Datei hat Fehler — siehe Details unten."
            try:
                summary = extract_json_object_from_output(out)["summary"]
                cat = int(summary.get("catalogRows", 0))
                src = int(summary.get("sourcesRows", 0))
                tomb_cat = int(summary.get("tombstoneCatalogRows", 0))
                tomb_src = int(summary.get("tombstoneSourcesRows", 0))
                tomb_total = tomb_cat + tomb_src
                est_writes = int(summary.get("estimatedD1Writes", cat * 4 + src * 3))
                neu = cat + src
                skip = int(summary.get("skippedUnchangedRows", 0))
                chunks = int(summary.get("chunkCount", 0))
                self._last_preview_chunks = chunks
                est_sec = max(5, chunks * 3)
                est_dur = f"~{est_sec} Sek." if est_sec < 90 else f"~{max(1, round(est_sec / 60))} Min."
                tomb_txt = f" · {tomb_total:,} gelöschte Alt-Einträge" if tomb_total > 0 else ""
                quota_txt = (
                    " · ⚠️ Über 85k-Tagespuffer (wird automatisch pausiert & nach 00:05 UTC fortgesetzt)"
                    if est_writes > 85000
                    else ""
                )
                p_txt = (
                    f"✅ {neu:,} neue/geänderte Einträge ({cat:,} Titel + {src:,} Quellen{tomb_txt}, {chunks} Pakete, {est_dur}) · "
                    f"~{est_writes:,} D1-Writes · {skip:,} unverändert übersprungen{quota_txt}"
                ).replace(",", ".")
                GLib.idle_add(self.import_preview_row.set_subtitle, GLib.markup_escape_text(p_txt))
                GLib.idle_add(self._smart_big_update_box.set_visible, est_writes > 50000)
                return True, f"Vorschau OK: {neu} Einträge (+{tomb_total} gelöscht, ~{est_writes} D1-Writes, {est_dur})."
            except Exception:
                return True, "Vorschau erfolgreich!"

        self._run_background("Vorschau prüfen", task)

    def _cancel_upload_resume_timer(self, show_toast: bool = False) -> None:
        tid = getattr(self, "_upload_resume_timer_id", None)
        if tid is not None:
            try:
                GLib.source_remove(tid)
            except Exception:
                pass
            self._upload_resume_timer_id = None
        self._upload_resume_target_ms = 0
        self._upload_resume_remaining_chunks = 0
        self._upload_resume_systemd_active = False
        # Also stop any persistent host systemd --user timer if active
        repo_dir = self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else ""
        if repo_dir and os.path.isdir(repo_dir):
            threading.Thread(
                target=lambda: self._exec_quiet_host(
                    ["systemctl", "--user", "stop", "teleport-catalog-upload.timer"], repo_dir, timeout=5
                ),
                daemon=True,
            ).start()
        if hasattr(self, "upload_timer_row"):
            self.upload_timer_row.set_visible(False)
        if show_toast:
            self.show_toast("Upload-Timer (inkl. Hintergrund-Timer) abgebrochen.")

    def _register_systemd_upload_timer(
        self, target_ms: int, bypass_quota_cap: bool, snap: Optional[Dict[str, object]] = None
    ) -> bool:
        if snap is None:
            snap = {
                "repo_dir": self.repo_dir_row.get_text().strip(),
                "db_name": self.db_name_row.get_text().strip(),
                "input_file": self.import_input_row.get_text().strip(),
                "ak": self.app_key_file_row.get_text().strip(),
                "chunks_dir": self.chunks_dir_row.get_text().strip(),
                "backup_dir": self.backup_dir_row.get_text().strip(),
                "state_file": self.cfg.get("state_file", ""),
                "delta_mode": bool(self.delta_mode_switch.get_active()),
                "pack_seasons": bool(
                    getattr(self, "pack_seasons_switch", None) and self.pack_seasons_switch.get_active()
                ),
                "has_pack_seasons": bool(getattr(self, "pack_seasons_switch", None)),
                "prune_missing": bool(
                    getattr(self, "prune_missing_switch", None) and self.prune_missing_switch.get_active()
                ),
                "map_invalid_ids": bool(self.map_invalid_ids_switch.get_active()),
                "d1_quota_guard": bool(
                    getattr(self, "d1_quota_guard_switch", None) and self.d1_quota_guard_switch.get_active()
                ),
            }
        repo_dir = str(snap["repo_dir"])
        db_name = str(snap["db_name"])
        input_file = str(snap["input_file"])
        ak = str(snap["ak"])
        chunks_dir = str(snap["chunks_dir"])
        backup_dir = str(snap["backup_dir"])
        state_file = str(snap["state_file"])
        if not repo_dir or not os.path.isdir(repo_dir):
            return False
        # Format local calendar timestamp for systemd-run --on-calendar
        cal_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(target_ms / 1000.0))
        self._exec_quiet_host(["systemctl", "--user", "stop", "teleport-catalog-upload.timer"], repo_dir, timeout=5)
        self._exec_quiet_host(["systemctl", "--user", "reset-failed", "teleport-catalog-upload.service"], repo_dir, timeout=5)
        argv = [
            "systemd-run",
            "--user",
            "--unit=teleport-catalog-upload",
            "--collect",
            f"--on-calendar={cal_str}",
            f"--working-directory={repo_dir}",
            "node",
            "scripts/scheduled-catalog-upload.mjs",
            "--repo-dir", repo_dir,
            "--db", db_name,
            "--input", input_file,
            "--app-key-file", ak,
            "--chunks-dir", chunks_dir,
            "--backup-dir", backup_dir,
        ]
        if state_file:
            argv.extend(["--state-file", state_file])
        if not snap["delta_mode"]:
            argv.append("--no-delta")
        if snap["has_pack_seasons"] and not snap["pack_seasons"]:
            argv.append("--no-pack-seasons")
        if snap["prune_missing"]:
            argv.append("--prune-missing")
        if snap["map_invalid_ids"]:
            argv.append("--map-invalid-ids")
        if (not bypass_quota_cap) and snap["d1_quota_guard"]:
            argv.extend(["--max-daily-writes", "85000"])
        rc, _ = self._exec_quiet_host(argv, repo_dir, timeout=10)
        return rc == 0

    def _schedule_upload_resume_timer(
        self, resume_after_ms: int, remaining_chunks: int, reason: str, bypass_quota_cap: bool = False
    ) -> None:
        self._cancel_upload_resume_timer(show_toast=False)
        now_ms = int(time.time() * 1000)
        target_ms = max(now_ms + 15_000, int(resume_after_ms or (now_ms + 3_600_000)))
        self._upload_resume_target_ms = target_ms
        self._upload_resume_remaining_chunks = max(1, int(remaining_chunks or 1))
        self._upload_resume_bypass_quota_cap = bool(bypass_quota_cap)
        self._upload_resume_systemd_active = False

        # Snapshot all GTK4 widget values on the main thread before spawning the background thread!
        widget_snap: Dict[str, object] = {
            "repo_dir": self.repo_dir_row.get_text().strip(),
            "db_name": self.db_name_row.get_text().strip(),
            "input_file": self.import_input_row.get_text().strip(),
            "ak": self.app_key_file_row.get_text().strip(),
            "chunks_dir": self.chunks_dir_row.get_text().strip(),
            "backup_dir": self.backup_dir_row.get_text().strip(),
            "state_file": self.cfg.get("state_file", ""),
            "delta_mode": bool(self.delta_mode_switch.get_active()),
            "has_pack_seasons": bool(getattr(self, "pack_seasons_switch", None)),
            "pack_seasons": bool(
                getattr(self, "pack_seasons_switch", None) and self.pack_seasons_switch.get_active()
            ),
            "prune_missing": bool(
                getattr(self, "prune_missing_switch", None) and self.prune_missing_switch.get_active()
            ),
            "map_invalid_ids": bool(self.map_invalid_ids_switch.get_active()),
            "d1_quota_guard": bool(
                getattr(self, "d1_quota_guard_switch", None) and self.d1_quota_guard_switch.get_active()
            ),
        }

        # Register persistent systemd --user timer on host so upload runs even if Flatpak is closed!
        def _reg_bg() -> None:
            ok = self._register_systemd_upload_timer(target_ms, bypass_quota_cap, snap=widget_snap)
            self._upload_resume_systemd_active = ok
        threading.Thread(target=_reg_bg, daemon=True).start()

        dt_local = time.localtime(target_ms / 1000.0)
        clock_str = time.strftime("%H:%M Uhr", dt_local)
        est_min = max(1, round((self._upload_resume_remaining_chunks * 3) / 60))

        def _tick() -> bool:
            cur_ms = int(time.time() * 1000)
            rem_sec = max(0, (self._upload_resume_target_ms - cur_ms) // 1000)
            if rem_sec <= 0:
                bypass = bool(getattr(self, "_upload_resume_bypass_quota_cap", False))
                self._upload_resume_timer_id = None
                self._upload_resume_bypass_quota_cap = False
                self.upload_timer_row.set_visible(False)
                # If systemd timer is active, let the in-app run take over cleanly (stop duplicate systemd timer first)
                self._cancel_upload_resume_timer(show_toast=False)
                self.append_log("⏰ Geplante Startzeit erreicht — starte Katalog-Upload automatisch…")
                self._on_one_click_encrypt_and_upload(None, bypass_quota_cap=bypass)
                return False
            hrs = rem_sec // 3600
            mins = (rem_sec % 3600) // 60
            secs = rem_sec % 60
            cd = f"{hrs:02d}:{mins:02d}:{secs:02d}" if hrs > 0 else f"{mins:02d}:{secs:02d}"
            if reason == "PRE_MIDNIGHT_FULL":
                reason_label = "Komplett-Upload vor 00:00 UTC"
            elif reason == "DAILY_BUDGET_GUARD":
                reason_label = "85k-Reserve-Puffer"
            else:
                reason_label = "D1-Tageslimit (code 7500)"
            bg_note = " · läuft auch bei geschlossener App (systemd-Timer)" if getattr(self, "_upload_resume_systemd_active", False) else ""
            sub = (
                f"⏳ Startet in {cd} (um {clock_str}) · "
                f"{self._upload_resume_remaining_chunks} Pakete (~{est_min} Min.) · {reason_label}{bg_note}"
            )
            self.upload_timer_row.set_subtitle(GLib.markup_escape_text(sub))
            self.upload_timer_row.set_visible(True)
            return True

        _tick()
        self._upload_resume_timer_id = GLib.timeout_add_seconds(1, _tick)

    def _open_catalog_wizard_dialog(self) -> None:
        dlg = Adw.Dialog(title="Katalog-Assistent (2 kurze Fragen)", content_width=540, content_height=520)
        tb = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        tb.add_top_bar(hb)

        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        cur_file = self.import_input_row.get_text().strip()
        file_ok = bool(cur_file and os.path.isfile(cur_file))
        key_ok = bool(self.app_key_file_row.get_text().strip() and os.path.isfile(self.app_key_file_row.get_text().strip()))

        grp_check = Adw.PreferencesGroup(title="Automatischer Vorab-Check")
        r_chk_key = Adw.ActionRow(
            title="Schlüssel bereit" if key_ok else "Schlüssel fehlt noch",
            subtitle="✅ Lokaler App-Schlüssel gefunden" if key_ok else "⚠️ Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen",
        )
        grp_check.add(r_chk_key)
        r_chk_file = Adw.ActionRow(
            title="Ausgewählte Datei",
            subtitle=GLib.markup_escape_text(f"✅ {os.path.basename(cur_file)}" if file_ok else "⚠️ Noch keine Katalog-Datei ausgewählt"),
        )
        btn_pick = Gtk.Button(label="Datei wählen…", valign=Gtk.Align.CENTER)
        def _pick_file(_b):
            fd = Gtk.FileDialog(title="Katalog-Datei auswählen")
            def _fin(d, res):
                try:
                    f = d.open_finish(res)
                    p = f.get_path() if f else ""
                    if p:
                        self.import_input_row.set_text(p)
                        r_chk_file.set_subtitle(GLib.markup_escape_text(f"✅ {os.path.basename(p)}"))
                except Exception:
                    pass
            fd.open(self, None, _fin)
        btn_pick.connect("clicked", _pick_file)
        r_chk_file.add_suffix(btn_pick)
        grp_check.add(r_chk_file)
        box.append(grp_check)

        grp_q1 = Adw.PreferencesGroup(title="Frage 1: Was möchtest du tun?")
        rb_add = Gtk.CheckButton(label="Normales Update oder Datei aus weiterem Kanal (löscht nichts Bestehendes)")
        rb_add.set_active(True)
        rb_master = Gtk.CheckButton(label="Einzig wahre Master-DB sauber neu einspielen (entfernt alte falsche TMDB-Einträge; Nutzer &amp; Keys bleiben erhalten!)")
        rb_master.set_group(rb_add)
        rb_merge = Gtk.CheckButton(label="Erst 2 oder mehr Kanal-Dateien lokal zu einer Master-Datei zusammenführen")
        rb_merge.set_group(rb_add)
        for rb in (rb_add, rb_master, rb_merge):
            r = Adw.ActionRow()
            r.set_child(rb)
            rb.set_margin_top(6)
            rb.set_margin_bottom(6)
            rb.set_margin_start(10)
            rb.set_margin_end(10)
            grp_q1.add(r)
        box.append(grp_q1)

        r2_bkt_cur = self.r2_bucket_row.get_text().strip() if hasattr(self, "r2_bucket_row") else ""
        r2_url_cur = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
        r2_ready = bool(r2_bkt_cur)
        r_chk_r2 = Adw.ActionRow(
            title="0-Worker R2-Snapshot",
            subtitle=GLib.markup_escape_text(
                f"Bucket: {r2_bkt_cur} ({r2_url_cur or 'URL in Profi-Optionen ergänzen'})"
                if r2_ready
                else "Kein R2-Bucket gesetzt — nutzt automatisch Static-Assets-Fallback"
            ),
        )
        r2_wiz_pill = Gtk.Label(
            label="0-Worker R2 bereit" if r2_ready else "Fallback: Static Assets",
            valign=Gtk.Align.CENTER,
        )
        r2_wiz_pill.add_css_class("tp-pill")
        r2_wiz_pill.add_css_class("tp-pill-active" if r2_ready else "tp-pill-neutral")
        r_chk_r2.add_suffix(r2_wiz_pill)
        grp_check.add(r_chk_r2)

        grp_q2 = Adw.PreferencesGroup(title="Frage 2: Wie soll hochgeladen werden?")
        rb_std = Gtk.CheckButton(label="Direkt hochladen (Delta + 85k-Puffer; Staffel-Packing nur bei Master-DB)")
        rb_std.set_active(True)
        rb_snap = Gtk.CheckButton(
            label=(
                "Als 0-Worker R2-Snapshot deployen (0 Worker-Calls, überlebt GitHub-Deploys!)"
                if r2_ready
                else "Als 0-Worker R2-Snapshot / Static-Assets-Fallback deployen (0 D1-Writes!)"
            )
        )
        rb_snap.set_group(rb_std)
        rb_mid = Gtk.CheckButton(label="Komplett-Upload kurz vor 00:00 UTC planen (minimale Sperrzeit)")
        rb_mid.set_group(rb_std)
        for rb in (rb_std, rb_snap, rb_mid):
            r = Adw.ActionRow()
            r.set_child(rb)
            rb.set_margin_top(6)
            rb.set_margin_bottom(6)
            rb.set_margin_start(10)
            rb.set_margin_end(10)
            grp_q2.add(r)
        box.append(grp_q2)

        btn_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_cancel = Gtk.Button(label="Abbrechen")
        btn_cancel.connect("clicked", lambda _b: dlg.close())
        btn_run = Gtk.Button(label="Ausführen →")
        btn_run.add_css_class("suggested-action")

        def _on_execute(_b) -> None:
            dlg.close()
            self._go_to_step("import")
            if rb_merge.get_active():
                self._on_merge_channel_files(btn_run)
                return
            if not key_ok:
                self._go_to_step("keys")
                self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) abschließen.")
                return
            if not self.import_input_row.get_text().strip() or not os.path.isfile(self.import_input_row.get_text().strip()):
                self.show_toast("Bitte zuerst eine Katalog-Datei auswählen.")
                return

            self.delta_mode_switch.set_active(True)
            # Only pack whole seasons during a clean master DB rebuild; additive multi-channel imports
            # must NOT overwrite existing episodes of the same season via D1 ON CONFLICT.
            self.pack_seasons_switch.set_active(bool(rb_master.get_active()))
            self.prune_missing_switch.set_active(False)

            if rb_master.get_active():
                mode = "snap" if rb_snap.get_active() else ("midnight" if rb_mid.get_active() else "direct")
                self._confirm_action(
                    "Kompletten Live-Katalog vorher leeren?",
                    "Alle vorhandenen Filme und Serien in der Online-Datenbank werden gelöscht und danach aus der ausgewählten Datei neu aufgebaut. Nutzer, Geräte und Schlüssel bleiben erhalten.",
                    "Ja, leeren & neu aufbauen",
                    lambda m=mode: self._run_clean_master_catalog_reset_and_upload(m),
                )
                return

            if rb_snap.get_active():
                self._on_export_and_deploy_snapshot(btn_run)
            elif rb_mid.get_active():
                self._on_schedule_pre_midnight_upload(btn_run)
            else:
                self._on_one_click_encrypt_and_upload(btn_run)

        btn_run.connect("clicked", _on_execute)
        btn_bar.append(btn_cancel)
        btn_bar.append(btn_run)
        box.append(btn_bar)

        sc.set_child(box)
        tb.set_content(sc)
        dlg.set_child(tb)
        dlg.present(self)

    def _run_clean_master_catalog_reset_and_upload(self, mode: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        state_target = Path(self.cfg["state_file"])
        chunks_dir = Path(self.chunks_dir_row.get_text().strip())

        def task() -> Tuple[bool, str]:
            self._set_status("Leere alte Katalog-Einträge (Nutzer & Schlüssel bleiben erhalten)…", 0.2)
            new_epoch = f"ep_{time.strftime('%Y_%m_%d')}_{secrets.token_hex(3)}"
            sql = (
                "DELETE FROM media_catalog; "
                "DELETE FROM media_sources; "
                f"UPDATE system_meta SET db_epoch_id = '{new_epoch}', catalog_revision_id = 0, "
                "updated_at = (CAST(strftime('%s','now') AS INTEGER) * 1000) WHERE id = 1;"
            )
            rc, out = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql],
                repo_dir,
            )
            if rc != 0:
                if "7500" in out or "daily row write limit" in out.lower():
                    return False, "Cloudflare D1 Tageslimit heute voll (Reset um 01:00 Uhr MEZ) — bitte danach erneut starten."
                return False, "Katalog-Reset in D1 fehlgeschlagen — siehe Details."
            # Clean orphaned active_stream_chunks (best-effort so older schemas without the table still succeed)
            rc_c, out_c = self._exec_quiet_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", "DELETE FROM active_stream_chunks;"],
                repo_dir,
                timeout=25,
            )
            if rc_c != 0 and "no such table" not in (out_c or "").lower():
                self.append_log(f"Hinweis: active_stream_chunks konnte nicht geleert werden: {(out_c or '')[:160]}")
            # Clear local delta state & old checkpoints so master DB uploads cleanly from revision 1
            for p in (state_target, chunks_dir / "upload-checkpoint.json", chunks_dir / "pending-import-state.json"):
                try:
                    if p.is_file():
                        p.unlink()
                except OSError:
                    pass
            return True, f"Katalog sauber geleert (neue Epoche {new_epoch}) — starte Upload deiner Master-DB!"

        def _after_reset(ok: bool, _msg: str) -> None:
            if not ok:
                return
            if mode == "snap":
                self._on_export_and_deploy_snapshot(None)
            elif mode == "midnight":
                self._on_schedule_pre_midnight_upload(None)
            else:
                self._on_one_click_encrypt_and_upload(None)

        self._run_background("Master-Katalog sauber neu aufsetzen", task, on_complete=_after_reset)

    def _on_merge_channel_files(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="2 oder mehr Kanal-Dateien auswählen (.db, .ndjson, .json, .csv)")
        def _on_done(dlg, res):
            try:
                files = dlg.open_multiple_finish(res)
            except Exception:
                return
            paths: List[str] = []
            for i in range(files.get_n_items()):
                f = files.get_item(i)
                p = f.get_path() if f else None
                if p:
                    paths.append(p)
            if len(paths) < 2:
                self.show_toast("Bitte mindestens 2 Kanal-Dateien zum Zusammenführen auswählen.")
                return
            repo_dir = self.repo_dir_row.get_text().strip()
            out_path = str(Path(self.chunks_dir_row.get_text().strip()).parent / "merged-master-catalog.ndjson")
            map_invalid_ids = bool(self.map_invalid_ids_switch.get_active())

            def task() -> Tuple[bool, str]:
                self._set_status(f"Führe {len(paths)} Kanal-Dateien lokal zusammen…", 0.3)
                argv = ["npx", "tsx", "scripts/merge-catalog-sources.ts", "--output", out_path]
                if map_invalid_ids:
                    argv.append("--map-invalid-ids")
                for p in paths:
                    argv.extend(["--input", p])
                rc, out = self._exec_sync_host(argv, repo_dir)
                if rc != 0:
                    return False, "Zusammenführen fehlgeschlagen — siehe Details."
                GLib.idle_add(self.import_input_row.set_text, out_path)
                try:
                    j = extract_json_object_from_output(out)
                    u_cat = int(j.get("uniqueCatalogItems", 0))
                    u_src = int(j.get("mergedSourceEntries", 0))
                    return True, f"Master-Datei erstellt: {u_cat} Titel & {u_src} Quellen aus {len(paths)} Kanälen vereint!"
                except Exception:
                    return True, f"Master-Datei gespeichert: {out_path}"

            self._run_background("Kanäle zusammenführen", task)
        dialog.open_multiple(self, None, _on_done)

    def _load_r2_snapshot_state(self, vault_dir: Optional[str] = None) -> dict:
        try:
            vdir = vault_dir if vault_dir is not None else (
                self.vault_dir_row.get_text().strip() if hasattr(self, "vault_dir_row") else self.cfg.get("vault_dir", "")
            )
            p = Path(vdir) / "r2-snapshot-state.json"
            if p.is_file():
                data = json.loads(p.read_text(encoding="utf-8"))
                if isinstance(data, dict):
                    return data
        except Exception:
            pass
        return {}

    def _save_r2_snapshot_state(self, state: dict, vault_dir: Optional[str] = None) -> None:
        try:
            vdir = vault_dir if vault_dir is not None else (
                self.vault_dir_row.get_text().strip() if hasattr(self, "vault_dir_row") else self.cfg.get("vault_dir", "")
            )
            p = Path(vdir) / "r2-snapshot-state.json"
            p.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.chmod(p.parent, 0o700)
            except OSError:
                pass
            fd, tmp_name = tempfile.mkstemp(prefix=f".{p.name}.tmp.", dir=str(p.parent))
            try:
                os.fchmod(fd, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fd = -1
                    fh.write(json.dumps(state, indent=2) + "\n")
                os.replace(tmp_name, str(p))
                try:
                    os.chmod(str(p), 0o600)
                except OSError:
                    pass
            except Exception:
                if fd >= 0:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                try:
                    os.unlink(tmp_name)
                except OSError:
                    pass
                raise
        except Exception:
            pass

    def _on_r2_config_changed(self) -> None:
        if hasattr(self, "r2_bucket_row"):
            self.cfg["r2_snapshot_bucket"] = self.r2_bucket_row.get_text().strip()
        if hasattr(self, "r2_public_url_row"):
            self.cfg["r2_snapshot_public_url"] = self.r2_public_url_row.get_text().strip().rstrip("/")
        save_config(self.cfg)
        self._refresh_r2_snapshot_status_ui()

    def _refresh_r2_snapshot_status_ui(self) -> bool:
        if not hasattr(self, "r2_snap_pill"):
            return False
        bucket = self.r2_bucket_row.get_text().strip() if hasattr(self, "r2_bucket_row") else ""
        r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
        st = self._load_r2_snapshot_state()
        rev = int(st.get("snapshot_rev") or 0)
        tot_bytes = int(st.get("total_bytes") or 0)
        for cls in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
            self.r2_snap_pill.remove_css_class(cls)
        if bucket and rev > 0:
            self.r2_snap_pill.set_text(f"0-Worker R2 aktiv · Rev {rev} · überlebt GitHub-Deploys")
            self.r2_snap_pill.add_css_class("tp-pill-active")
            if tot_bytes > 0 and hasattr(self, "r2_snap_size_lbl"):
                mb = tot_bytes / (1024.0 * 1024.0)
                self.r2_snap_size_lbl.set_text(f"{mb:.2f} MiB ({int(st.get('total_chunks') or 0)} Pakete)")
        elif bucket:
            self.r2_snap_pill.set_text(f"0-Worker R2 bereit ({bucket})")
            self.r2_snap_pill.add_css_class("tp-pill-waiting")
        else:
            self.r2_snap_pill.set_text("Fallback: Workers Static Assets")
            self.r2_snap_pill.add_css_class("tp-pill-neutral")
        if hasattr(self, "r2_snap_status_row"):
            sub = (
                f"Bucket: {bucket} · Öffentliche URL: {r2_url or 'noch nicht gesetzt'}"
                if bucket
                else "Kein R2-Bucket konfiguriert — nutzt lautlos Workers Static Assets → D1"
            )
            self.r2_snap_status_row.set_subtitle(GLib.markup_escape_text(sub))
        return False

    def _append_r2_snap_log(self, text: str) -> None:
        if not hasattr(self, "r2_snap_log_buf"):
            return
        safe_text = redact_sensitive_log_text(text)
        def _do() -> bool:
            end_it = self.r2_snap_log_buf.get_end_iter()
            self.r2_snap_log_buf.insert(end_it, safe_text + "\n")
            return False
        GLib.idle_add(_do)

    def _on_export_and_deploy_snapshot(self, _btn: Gtk.Button, force_static: bool = False) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        ak = self.app_key_file_row.get_text().strip()
        if not ak or not os.path.isfile(ak):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        r2_bucket = "" if force_static else (self.r2_bucket_row.get_text().strip() if hasattr(self, "r2_bucket_row") else "")
        r2_public_url = self.r2_public_url_row.get_text().strip().rstrip("/") if hasattr(self, "r2_public_url_row") else ""
        map_invalid_ids = bool(self.map_invalid_ids_switch.get_active())
        fallback_rev = int(self.start_rev_row.get_value())
        fallback_kv = int(self.key_version_row.get_value())

        if hasattr(self, "r2_snap_log_buf"):
            self.r2_snap_log_buf.set_text("")
        if hasattr(self, "r2_snap_progress"):
            self.r2_snap_progress.set_fraction(0.05)
        if hasattr(self, "r2_snap_prog_lbl"):
            self.r2_snap_prog_lbl.set_text("Starte Snapshot-Export…")

        def _handle_r2_line(line: str) -> None:
            if line.startswith("[R2_PROGRESS] "):
                try:
                    ev = json.loads(line[len("[R2_PROGRESS] ") :])
                    phase = str(ev.get("phase") or "")
                    cur = int(ev.get("current") or 0)
                    tot = max(1, int(ev.get("total") or 1))
                    tot_b = int(ev.get("total_bytes") or 0)
                    fname = str(ev.get("file") or "")
                    if phase == "packing":
                        frac = 0.1 + 0.35 * (cur / float(tot))
                        lbl = f"Packe verschlüsselte Chunks: Paket {cur} / {tot}"
                    elif phase == "uploading_chunk":
                        frac = 0.45 + 0.45 * (cur / float(tot))
                        lbl = f"Lade zu R2 hoch: Paket {cur} / {tot} ({fname})"
                    elif phase == "uploading_manifest":
                        frac = 0.94
                        lbl = "Veröffentliche Ed25519-signiertes Manifest (atomarer Umschaltpunkt)…"
                    elif phase == "done":
                        frac = 1.0
                        lbl = f"0-Worker R2-Snapshot live · {tot} Pakete hochgeladen"
                    else:
                        frac = 0.5
                        lbl = f"Paket {cur} / {tot}"
                    size_txt = f"{tot_b / (1024.0 * 1024.0):.2f} MiB" if tot_b > 0 else ""

                    def _upd() -> bool:
                        if hasattr(self, "r2_snap_progress"):
                            self.r2_snap_progress.set_fraction(min(1.0, max(0.0, frac)))
                        if hasattr(self, "r2_snap_prog_lbl"):
                            self.r2_snap_prog_lbl.set_text(lbl)
                        if size_txt and hasattr(self, "r2_snap_size_lbl"):
                            self.r2_snap_size_lbl.set_text(size_txt)
                        return False

                    GLib.idle_add(_upd)
                    self._append_r2_snap_log(lbl)
                except Exception:
                    pass
            elif line.strip():
                self._append_r2_snap_log(line.strip())

        def task() -> Tuple[bool, str]:
            self._set_status("1/3: Hole aktuellen Stand aus der Cloud…", 0.1)
            start_rev, kv = self._fetch_d1_head_sync(repo_dir, db_name, fallback_rev, fallback_kv)
            # _fetch_d1_head_sync returns next_start_rev (= d1_head + 1) for bulk imports.
            # The snapshot represents the CURRENT D1 head so the next delta at (d1_head + 1)
            # is never skipped by `WHERE revision_id > snapshot_rev`.
            d1_head = max(0, int(start_rev) - 1)
            snap_rev = d1_head if d1_head >= 1 else 1

            def _align_empty_d1_meta_to_snap_rev() -> Tuple[bool, str]:
                if d1_head != 0 or not db_name:
                    return True, ""
                init_epoch = f"ep_{time.strftime('%Y_%m_%d')}_{secrets.token_hex(3)}"
                safe_kv = max(1, int(kv))
                bump_sql = (
                    "INSERT INTO system_meta (id, db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version, updated_at) "
                    f"VALUES (1, '{init_epoch}', {int(snap_rev)}, {safe_kv}, {safe_kv}, (CAST(strftime('%s','now') AS INTEGER) * 1000)) "
                    f"ON CONFLICT(id) DO UPDATE SET "
                    f"catalog_revision_id = MAX(catalog_revision_id, {int(snap_rev)}), "
                    "db_epoch_id = CASE WHEN TRIM(COALESCE(db_epoch_id, '')) = '' THEN excluded.db_epoch_id ELSE db_epoch_id END, "
                    "updated_at = excluded.updated_at"
                )
                rc_m, out_m = self._exec_quiet_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", bump_sql],
                    repo_dir,
                    timeout=20,
                )
                if rc_m != 0:
                    err_excerpt = (out_m or "").strip()[:240]
                    msg = (
                        f"D1 system_meta konnte nicht auf Snapshot-Revision {snap_rev} "
                        f"abgeglichen werden (Exit {rc_m})"
                        + (f": {err_excerpt}" if err_excerpt else ".")
                    )
                    self._append_r2_snap_log(f"FEHLER: {msg}")
                    self.append_log(f"FEHLER: {msg}")
                    return False, msg
                return True, ""

            if r2_bucket:
                if r2_public_url.startswith("https://"):
                    sync_wrangler_vars(repo_dir, {"R2_SNAPSHOT_PUBLIC_URL": r2_public_url})
                self._set_status(f"2/3: Packe & lade 0-Worker R2-Snapshot (Rev {snap_rev}) hoch…", 0.3)
                snap_argv = [
                    "npx", "tsx", "scripts/export-catalog-snapshot.ts",
                    "--target", "r2",
                    "--bucket", r2_bucket,
                    "--vault-dir", vault_dir,
                    "--input", input_file,
                    "--app-key-file", ak,
                    "--key-version", str(kv),
                    "--snapshot-revision", str(snap_rev),
                ]
                if map_invalid_ids:
                    snap_argv.append("--map-invalid-ids")
                rc_s, out_s = self._exec_sync_host(snap_argv, repo_dir, on_line=_handle_r2_line)
                if rc_s != 0:
                    return False, "0-Worker R2-Snapshot fehlgeschlagen — siehe Snapshot-Protokoll."
                ok_meta, meta_err = _align_empty_d1_meta_to_snap_rev()
                if not ok_meta:
                    return False, meta_err
                self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name, input_file)
                total_bytes = 0
                total_chunks = 0
                manifest_path = ""
                try:
                    parsed = extract_json_object_from_output(out_s)
                    total_bytes = int(parsed.get("totalBytes") or 0)
                    manifest_obj = parsed.get("manifest") if isinstance(parsed.get("manifest"), dict) else {}
                    chunks_arr = manifest_obj.get("chunks") if isinstance(manifest_obj.get("chunks"), list) else []
                    total_chunks = int(parsed.get("chunkCount") or len(chunks_arr) or 0)
                    r2_paths_obj = parsed.get("r2Paths") if isinstance(parsed.get("r2Paths"), dict) else {}
                    manifest_path = str(r2_paths_obj.get("manifestPath") or parsed.get("manifestPath") or "")
                except Exception:
                    pass
                self._save_r2_snapshot_state({
                    "snapshot_rev": snap_rev,
                    "key_version": kv,
                    "bucket": r2_bucket,
                    "r2_snapshot_public_url": r2_public_url,
                    "manifest_path": manifest_path,
                    "total_chunks": total_chunks,
                    "total_bytes": total_bytes,
                    "updated_at_ms": int(time.time() * 1000),
                }, vault_dir=vault_dir)
                GLib.idle_add(self._refresh_r2_snapshot_status_ui)
                return True, f"0-Worker R2-Snapshot aktiv (Rev {snap_rev}, {total_chunks} Pakete — überlebt GitHub-Deploys)!"

            self._set_status("2/3: Erzeuge verschlüsselten Static-Asset-Snapshot (Fallback, 0 D1-Writes)…", 0.35)
            snap_argv = [
                "npx", "tsx", "scripts/export-catalog-snapshot.ts",
                "--target", "static",
                "--input", input_file,
                "--app-key-file", ak,
                "--key-version", str(kv),
                "--snapshot-revision", str(snap_rev),
            ]
            if map_invalid_ids:
                snap_argv.append("--map-invalid-ids")
            rc_s, _ = self._exec_sync_host(snap_argv, repo_dir, on_line=_handle_r2_line)
            if rc_s != 0:
                return False, "Static-Assets-Snapshot-Export fehlgeschlagen."
            ok_meta, meta_err = _align_empty_d1_meta_to_snap_rev()
            if not ok_meta:
                return False, meta_err
            self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name, input_file)

            self._set_status("3/3: Baue & deploye Worker inkl. Static-Assets-Snapshot…", 0.65)
            rc_b, _ = self._exec_sync_host(["npm", "run", "build"], repo_dir)
            if rc_b != 0:
                return False, "Worker-Build fehlgeschlagen."
            rc_d, _ = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                return False, "Worker-Deploy fehlgeschlagen."
            GLib.idle_add(self._refresh_r2_snapshot_status_ui)
            return True, "Static-Assets-Snapshot (Fallback, 0 D1-Writes) erfolgreich live deployed!"

        self._run_background("0-Worker R2-Snapshot deployen" if r2_bucket else "Static-Assets-Snapshot deployen", task)

    def _on_schedule_pre_midnight_upload(self, _btn: Gtk.Button) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        chunks = max(1, int(getattr(self, "_last_preview_chunks", 0) or 200))
        est_upload_sec = max(60, chunks * 3)
        lead_sec = est_upload_sec + 180  # Uploadzeit + 3 Min. Puffer vor 00:00 UTC Reset

        now_sec = int(time.time())
        utc_now = time.gmtime(now_sec)
        # Next 00:00 UTC midnight
        sec_since_utc_midnight = utc_now.tm_hour * 3600 + utc_now.tm_min * 60 + utc_now.tm_sec
        sec_until_utc_midnight = 86400 - sec_since_utc_midnight
        if sec_until_utc_midnight <= lead_sec:
            # Already inside the pre-midnight window -> start in 15 seconds (finishes right around reset)
            target_ms = (now_sec + 15) * 1000
        else:
            target_ms = (now_sec + sec_until_utc_midnight - lead_sec) * 1000

        self._schedule_upload_resume_timer(target_ms, chunks, "PRE_MIDNIGHT_FULL", bypass_quota_cap=True)
        clock_str = time.strftime("%H:%M Uhr", time.localtime(target_ms / 1000.0))
        self.show_toast(f"⏰ Vor-Mitternacht-Upload für {clock_str} geplant (inkl. ~{max(1, round(est_upload_sec / 60))} Min. Uploadzeit)!")

    def _on_one_click_encrypt_and_upload(self, _btn: Optional[Gtk.Button], bypass_quota_cap: bool = False) -> None:
        self._cancel_upload_resume_timer(show_toast=False)
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        ak = self.app_key_file_row.get_text().strip()
        if not ak or not os.path.isfile(ak):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        chunks_dir = self.chunks_dir_row.get_text().strip()
        backup_dir = self.backup_dir_row.get_text().strip()
        use_quota_guard = (not bypass_quota_cap) and bool(
            getattr(self, "d1_quota_guard_switch", None) and self.d1_quota_guard_switch.get_active()
        )
        enc_opts = self._collect_encrypt_opts()

        def task() -> Tuple[bool, str]:
            pending_state = Path(chunks_dir) / "pending-import-state.json"
            state_target = Path(enc_opts["state_file"])
            existing_ckpt = Path(chunks_dir) / "upload-checkpoint.json"
            existing_manifest = Path(chunks_dir) / "manifest.json"

            # Resume interrupted upload directly without re-encrypting 140k+ rows
            if existing_ckpt.is_file() and existing_manifest.is_file():
                self.append_log("Unterbrochener Upload gefunden — setze Upload fort…")
            else:
                self._set_status("1/3: Hole aktuellen Stand aus der Cloud…", 0.05)
                start_rev, kv = self._fetch_d1_head_sync(
                    repo_dir, db_name, enc_opts["fallback_rev"], enc_opts["fallback_kv"]
                )

                self._set_status("2/3: Verschlüssele neue Einträge lokal…", 0.15)
                enc_argv = self._build_encrypt_argv(False, start_rev, kv, enc_opts)
                if enc_opts["delta_mode"]:
                    enc_argv.extend(["--pending-state-out", str(pending_state)])
                rc_e, out_e = self._exec_sync_host(enc_argv, repo_dir)
                if rc_e != 0:
                    return False, "Lokale Verschlüsselung fehlgeschlagen."

                try:
                    summary = extract_json_object_from_output(out_e)["summary"]
                    if int(summary.get("chunkCount", 0)) == 0:
                        return True, "Alles schon aktuell — keine neuen Einträge hochzuladen!"
                except Exception:
                    pass

            self._set_status("3/3: Lade verschlüsselt zu Cloudflare hoch…", 0.25)
            upload_argv = [
                "npx", "tsx", "scripts/upload-d1-bulk.ts",
                "--db", db_name,
                "--chunks-dir", chunks_dir,
                "--backup-dir", backup_dir,
            ]
            if use_quota_guard:
                upload_argv.extend(["--max-daily-writes", "85000"])
            rc_u, out_u = self._exec_sync_host(upload_argv, repo_dir)
            if rc_u == 42:
                resume_ms = 0
                rem_chunks = 1
                reason = "D1_QUOTA_7500"
                try:
                    j_obj = extract_json_object_from_output(out_u)
                    resume_ms = int(j_obj.get("resumeAfterMs", 0))
                    rem_chunks = int(j_obj.get("remainingChunks", 1))
                    reason = str(j_obj.get("pauseReason", reason))
                except Exception:
                    pass
                GLib.idle_add(self._schedule_upload_resume_timer, resume_ms, rem_chunks, reason)
                return True, f"Upload sicher pausiert ({rem_chunks} Pakete offen) — Auto-Timer für 00:05 UTC gesetzt!"
            if rc_u != 0:
                return False, "Upload unterbrochen — einfach erneut klicken zum Fortsetzen."

            # Promote pending delta state ONLY when delta_mode was active and remote D1 upload succeeded!
            # Cross-device safe (/tmp tmpfs -> /home): mkstemp (0600) in target dir, then atomic os.replace!
            if enc_opts["delta_mode"] and pending_state.is_file() and not pending_state.is_symlink():
                state_target.parent.mkdir(parents=True, exist_ok=True)
                try:
                    os.chmod(state_target.parent, 0o700)
                except OSError:
                    pass
                data = pending_state.read_bytes()
                fd, tmp_target = tempfile.mkstemp(prefix=f".{state_target.name}.tmp.", dir=str(state_target.parent))
                try:
                    os.fchmod(fd, 0o600)
                    with os.fdopen(fd, "wb") as fh:
                        fd = -1
                        fh.write(data)
                    os.replace(tmp_target, str(state_target))
                    try:
                        os.chmod(str(state_target), 0o600)
                    except OSError:
                        pass
                except Exception:
                    if fd >= 0:
                        try:
                            os.close(fd)
                        except OSError:
                            pass
                    try:
                        os.unlink(tmp_target)
                    except OSError:
                        pass
                    raise
                try:
                    pending_state.unlink()
                except OSError:
                    pass
            if existing_ckpt.is_file():
                existing_ckpt.unlink()
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Alle neuen Filme & Serien sicher verschlüsselt hochgeladen!"

        self._run_background("Verschlüsseln & Hochladen", task)
