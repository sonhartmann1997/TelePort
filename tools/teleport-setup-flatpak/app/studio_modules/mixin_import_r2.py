"""TelePort Setup Studio — ImportR2Mixin: Delta reset, encrypt options, preview, upload timers, catalog wizard, merge channels, R2 snapshot, and 1-click upload."""

import contextlib
import errno
import fcntl
import json
import os
import secrets
import shutil
import stat
import tempfile
import threading
import time
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    extract_json_array_from_output,
    extract_json_object_from_output,
    inspect_local_delta_state,
    load_vault_secrets_0600,
    promote_delta_state_from_pending,
    redact_sensitive_log_text,
    save_config,
    sync_wrangler_vars,
    validate_https_url,
)
from studio_modules.helpers_diagnostics import translate_teleport_cli_error


class ImportR2Mixin:
    def _get_import_state_lock(self) -> threading.RLock:
        lock = getattr(self, "_import_state_lock", None)
        if lock is None:
            lock = threading.RLock()
            self._import_state_lock = lock
        return lock

    def _ensure_import_dir_0700(self, path: Path) -> None:
        path.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(str(path), 0o700)
        except OSError:
            pass

    def _chmod_import_file_0600(self, path: Path) -> None:
        try:
            if path.is_file() and not path.is_symlink():
                os.chmod(str(path), 0o600)
        except OSError:
            pass

    @staticmethod
    def _read_lock_meta_from_fd(fd: int) -> Dict[str, Any]:
        try:
            raw = os.pread(fd, 16384, 0).decode("utf-8", errors="replace").strip()
            if not raw:
                return {}
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else {}
        except Exception:
            return {}

    @staticmethod
    def _probe_child_lock_held(child_lock_path: Path) -> Tuple[bool, Dict[str, Any]]:
        o_nofollow = getattr(os, "O_NOFOLLOW", 0)
        try:
            cfd = os.open(str(child_lock_path), os.O_RDONLY | o_nofollow)
        except OSError as exc:
            if exc.errno == errno.ENOENT:
                return False, {}
            if exc.errno == errno.ELOOP:
                raise RuntimeError(
                    f"PRIVATE_FILE_SYMLINK_FORBIDDEN (uploadChildLock): '{child_lock_path}' must not be a symlink"
                ) from exc
            raise
        try:
            st = os.fstat(cfd)
            if not stat.S_ISREG(st.st_mode):
                raise RuntimeError(
                    f"PRIVATE_FILE_NOT_A_FILE (uploadChildLock): '{child_lock_path}' must be a regular file"
                )
            if hasattr(os, "getuid") and st.st_uid != os.getuid():
                raise RuntimeError(
                    f"PRIVATE_FILE_WRONG_OWNER (uploadChildLock): '{child_lock_path}' owned by uid {st.st_uid}"
                )
            meta = ImportR2Mixin._read_lock_meta_from_fd(cfd)
            try:
                fcntl.flock(cfd, fcntl.LOCK_SH | fcntl.LOCK_NB)
            except OSError as flock_exc:
                if flock_exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):
                    return True, meta
                raise
            return False, meta
        finally:
            try:
                os.close(cfd)
            except OSError:
                pass

    @staticmethod
    def _acquire_verified_flock_file(target_path: Path, label: str) -> Tuple[int, os.stat_result]:
        o_nofollow = getattr(os, "O_NOFOLLOW", 0)
        for _attempt in range(8):
            try:
                fd = os.open(str(target_path), os.O_RDWR | os.O_CREAT | o_nofollow, 0o600)
            except OSError as exc:
                if exc.errno == errno.ELOOP:
                    raise RuntimeError(
                        f"PRIVATE_FILE_SYMLINK_FORBIDDEN ({label}): '{target_path}' must not be a symlink"
                    ) from exc
                raise

            try:
                st_fd = os.fstat(fd)
                if not stat.S_ISREG(st_fd.st_mode):
                    raise RuntimeError(
                        f"PRIVATE_FILE_NOT_A_FILE ({label}): '{target_path}' must be a regular file"
                    )
                if hasattr(os, "getuid") and st_fd.st_uid != os.getuid():
                    raise RuntimeError(
                        f"PRIVATE_FILE_WRONG_OWNER ({label}): '{target_path}' owned by uid {st_fd.st_uid}"
                    )
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                except OSError as flock_exc:
                    if flock_exc.errno in (errno.EAGAIN, errno.EWOULDBLOCK, errno.EACCES):
                        holder = ImportR2Mixin._read_lock_meta_from_fd(fd)
                        holder_pid = holder.get("pid") or "unknown"
                        holder_label = str(holder.get("label") or "unknown")
                        raise RuntimeError(
                            f"UPLOAD_LOCK_HELD: Active upload process (pid={holder_pid}, label={holder_label}) already holds '{target_path}'"
                        ) from flock_exc
                    raise

                try:
                    path_st = os.lstat(str(target_path))
                except OSError as stat_exc:
                    if stat_exc.errno == errno.ENOENT:
                        os.close(fd)
                        fd = -1
                        continue
                    raise
                if stat.S_ISLNK(path_st.st_mode):
                    raise RuntimeError(
                        f"PRIVATE_FILE_SYMLINK_FORBIDDEN ({label}): '{target_path}' must not be a symlink"
                    )
                if path_st.st_dev != st_fd.st_dev or path_st.st_ino != st_fd.st_ino:
                    os.close(fd)
                    fd = -1
                    continue

                return fd, st_fd
            except Exception:
                if fd >= 0:
                    try:
                        os.close(fd)
                    except OSError:
                        pass
                raise

        raise RuntimeError(f"UPLOAD_LOCK_HELD: Failed to acquire inode-verified lock '{target_path}'")

    @staticmethod
    def _unlink_owned_inode_and_close(target_path: Path, fd: int, locked_stat: os.stat_result) -> None:
        try:
            cur_st = os.lstat(str(target_path))
            if (
                not stat.S_ISLNK(cur_st.st_mode)
                and stat.S_ISREG(cur_st.st_mode)
                and cur_st.st_dev == locked_stat.st_dev
                and cur_st.st_ino == locked_stat.st_ino
            ):
                os.unlink(str(target_path))
        except OSError:
            pass
        if fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass

    @staticmethod
    def _read_owned_regular_file_nofollow(
        file_path: Path, label: str = "stateFile"
    ) -> Optional[Tuple[bytes, os.stat_result]]:
        o_nofollow = getattr(os, "O_NOFOLLOW", 0)
        try:
            rfd = os.open(str(file_path), os.O_RDONLY | o_nofollow)
        except OSError as exc:
            if exc.errno == errno.ENOENT:
                return None
            if exc.errno == errno.ELOOP:
                raise RuntimeError(
                    f"PRIVATE_FILE_SYMLINK_FORBIDDEN ({label}): '{file_path}' must not be a symlink"
                ) from exc
            raise
        try:
            st = os.fstat(rfd)
            if not stat.S_ISREG(st.st_mode):
                raise RuntimeError(
                    f"PRIVATE_FILE_NOT_A_FILE ({label}): '{file_path}' must be a regular file"
                )
            if hasattr(os, "getuid") and st.st_uid != os.getuid():
                raise RuntimeError(
                    f"PRIVATE_FILE_WRONG_OWNER ({label}): '{file_path}' owned by uid {st.st_uid}"
                )
            chunks = bytearray()
            while True:
                part = os.read(rfd, 65536)
                if not part:
                    break
                chunks.extend(part)
            return bytes(chunks), st
        finally:
            try:
                os.close(rfd)
            except OSError:
                pass

    @contextlib.contextmanager
    def _acquire_upload_lock(self, chunks_dir: Path, label: str = "setup-studio") -> Iterator[Dict[str, str]]:
        """Acquires a cross-process kernel `flock(2)` + inode-verified upload mutex with `O_NOFOLLOW`.

        Yields the `TELEPORT_UPLOAD_LOCK_*` environment variables for zero-gap parent -> child handoff
        to `scripts/upload-d1-bulk.ts` (which acquires `.teleport-upload.child.lock` under the same protocol).
        """
        raw_dir = chunks_dir.expanduser()
        try:
            dir_st = os.lstat(str(raw_dir))
            if stat.S_ISLNK(dir_st.st_mode):
                raise RuntimeError(
                    f"PRIVATE_DIR_SYMLINK_FORBIDDEN (chunksDir): '{raw_dir}' must not be a symlink"
                )
            if not stat.S_ISDIR(dir_st.st_mode):
                raise RuntimeError(
                    f"PRIVATE_DIR_NOT_A_DIRECTORY (chunksDir): '{raw_dir}' must be a directory"
                )
            if hasattr(os, "getuid") and dir_st.st_uid != os.getuid():
                raise RuntimeError(
                    f"PRIVATE_DIR_WRONG_OWNER (chunksDir): '{raw_dir}' owned by uid {dir_st.st_uid}"
                )
        except OSError as exc:
            if exc.errno != errno.ENOENT:
                raise
        resolved_dir = raw_dir.resolve()
        self._ensure_import_dir_0700(resolved_dir)

        lock_path = resolved_dir / ".teleport-upload.lock"
        child_lock_path = resolved_dir / ".teleport-upload.child.lock"

        fd, locked_stat = self._acquire_verified_flock_file(lock_path, "uploadLock")

        # BEFORE modifying `.teleport-upload.lock`, acquire inode-verified LOCK_EX on `.teleport-upload.child.lock`.
        # If an active/orphaned child holds it, close `fd` untouched (without unlinking lock_path) and propagate
        # UPLOAD_LOCK_HELD. Otherwise write fresh parent metadata and cleanly unlink any stale child lockfile.
        child_fd = -1
        child_stat: Optional[os.stat_result] = None
        try:
            child_fd, child_stat = self._acquire_verified_flock_file(child_lock_path, "uploadChildLock")
            token = secrets.token_hex(16)
            payload = (
                json.dumps(
                    {
                        "pid": os.getpid(),
                        "token": token,
                        "label": label,
                        "ino": int(locked_stat.st_ino),
                        "dev": int(locked_stat.st_dev),
                        "startedAtMs": int(time.time() * 1000),
                    }
                )
                + "\n"
            ).encode("utf-8")
            os.ftruncate(fd, 0)
            os.pwrite(fd, payload, 0)
            os.fchmod(fd, 0o600)
        except Exception:
            if child_fd >= 0 and child_stat is not None:
                self._unlink_owned_inode_and_close(child_lock_path, child_fd, child_stat)
            try:
                os.close(fd)
            except OSError:
                pass
            raise

        self._unlink_owned_inode_and_close(child_lock_path, child_fd, child_stat)

        lock_env = {
            "TELEPORT_UPLOAD_LOCK_OWNER_PID": str(os.getpid()),
            "TELEPORT_UPLOAD_LOCK_TOKEN": token,
            "TELEPORT_UPLOAD_LOCK_PATH": str(lock_path),
            "TELEPORT_UPLOAD_LOCK_INO": str(int(locked_stat.st_ino)),
            "TELEPORT_UPLOAD_LOCK_DEV": str(int(locked_stat.st_dev)),
        }
        try:
            yield lock_env
        finally:
            self._unlink_owned_inode_and_close(lock_path, fd, locked_stat)

    def _format_eta_seconds(self, seconds: float) -> str:
        sec = max(1, int(round(seconds)))
        if sec < 60:
            return f"~{sec} Sek."
        mins, rem_s = divmod(sec, 60)
        if mins < 60:
            return f"~{mins} Min. {rem_s:02d} Sek." if mins < 10 else f"~{mins} Min."
        hrs, rem_m = divmod(mins, 60)
        return f"~{hrs} Std. {rem_m:02d} Min."

    def _write_upload_source_meta(self, chunks_dir: Path, input_file: str, db_name: str) -> None:
        try:
            self._ensure_import_dir_0700(chunks_dir)
            resolved = Path(input_file).resolve()
            st = resolved.stat()
            meta = {
                "input_file": str(resolved),
                "input_size": int(st.st_size),
                "input_mtime_ns": int(st.st_mtime_ns),
                "db_name": db_name,
                "saved_at_ms": int(time.time() * 1000),
            }
            target = chunks_dir / "studio-upload-source.json"
            fd, tmp_name = tempfile.mkstemp(prefix=".studio-upload-source.tmp.", dir=str(chunks_dir))
            try:
                os.fchmod(fd, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fd = -1
                    fh.write(json.dumps(meta, indent=2) + "\n")
                os.replace(tmp_name, str(target))
                self._chmod_import_file_0600(target)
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

    def _check_upload_checkpoint_mismatch(
        self, chunks_dir: Path, input_file: str, db_name: str
    ) -> Tuple[bool, str]:
        ckpt_path = chunks_dir / "upload-checkpoint.json"
        manifest_path = chunks_dir / "manifest.json"
        if not (ckpt_path.is_file() and manifest_path.is_file()):
            return False, ""
        try:
            ckpt_data = json.loads(ckpt_path.read_text(encoding="utf-8"))
            if isinstance(ckpt_data, dict):
                ckpt_db = str(ckpt_data.get("dbName") or "").strip()
                if ckpt_db and db_name and ckpt_db != db_name:
                    return (
                        True,
                        f"Der gespeicherte Upload-Checkpoint gehört zur Datenbank „{ckpt_db}“, aktuell ist „{db_name}“ gewählt.",
                    )
        except Exception:
            return (
                True,
                "Der gespeicherte Upload-Checkpoint konnte nicht gelesen werden und ist möglicherweise beschädigt.",
            )

        meta_path = chunks_dir / "studio-upload-source.json"
        if not meta_path.is_file():
            return (
                True,
                "Der vorhandene Upload-Checkpoint stammt aus einer früheren Sitzung ohne gespeicherte Quelldatei-Zuordnung.",
            )
        try:
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
            if not isinstance(meta, dict):
                return True, "Die Quelldatei-Zuordnung des Checkpoints ist ungültig."
            cur_resolved = Path(input_file).resolve()
            cur_stat = cur_resolved.stat()
            saved_path = str(meta.get("input_file") or "")
            saved_size = int(meta.get("input_size") or -1)
            saved_mtime = int(meta.get("input_mtime_ns") or -1)
            saved_db = str(meta.get("db_name") or "").strip()
            if saved_db and db_name and saved_db != db_name:
                return (
                    True,
                    f"Der Checkpoint wurde für Datenbank „{saved_db}“ erstellt, aktuell ist „{db_name}“ gewählt.",
                )
            if saved_path != str(cur_resolved):
                saved_name = os.path.basename(saved_path) if saved_path else "unbekannt"
                return (
                    True,
                    f"Der vorhandene Checkpoint gehört zu „{saved_name}“, aktuell ausgewählt ist aber „{cur_resolved.name}“.",
                )
            if saved_size != int(cur_stat.st_size) or saved_mtime != int(cur_stat.st_mtime_ns):
                return (
                    True,
                    f"Die Quelldatei „{cur_resolved.name}“ wurde seit Erstellung des Upload-Checkpoints verändert.",
                )
        except Exception:
            return True, "Die Quelldatei konnte nicht mit dem Upload-Checkpoint abgeglichen werden."
        return False, ""

    def _on_reset_delta_state(self, _btn: Gtk.Button) -> None:
        state_file = Path(self.cfg["state_file"])

        def _do_reset() -> None:
            if state_file.is_file():
                state_file.unlink()
            self._pack_seasons_user_modified = False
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
        """Auto-fetches read-only (next_start_rev, key_version) from remote D1 including any unfinalized partial chunk rows; falls back cleanly to pre-captured UI values."""
        sql = (
            "SELECT MAX(COALESCE(catalog_revision_id, 0), "
            "COALESCE((SELECT MAX(revision_id) FROM media_catalog), 0), "
            "COALESCE((SELECT MAX(revision_id) FROM media_sources), 0)) AS effective_head_rev, "
            "catalog_revision_id, current_key_version FROM system_meta WHERE id = 1"
        )
        rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql], repo_dir)
        if rc == 0 and "[" in out:
            try:
                row = extract_json_array_from_output(out)[0]["results"][0]
                meta_rev = int(row.get("catalog_revision_id", 0) or 0)
                eff_rev = max(meta_rev, int(row.get("effective_head_rev", meta_rev) or 0))
                self._last_d1_head_gap = (meta_rev, eff_rev)
                next_rev = eff_rev + 1
                kv = max(1, int(row.get("current_key_version", 1)))
                GLib.idle_add(self.start_rev_row.set_value, next_rev)
                GLib.idle_add(self.key_version_row.set_value, kv)
                return next_rev, kv
            except Exception:
                pass
        self._last_d1_head_gap = (0, 0)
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

    def _resolve_vault_dir_for_import(self) -> str:
        if hasattr(self, "vault_dir_row"):
            val = self.vault_dir_row.get_text().strip()
            if val:
                return val
        return str(self.cfg.get("vault_dir", "") or "").strip()

    def _resolve_import_pepper_env(self, vault_dir: str, app_key_file: str = "") -> Dict[str, str]:
        candidates: List[str] = []
        if vault_dir:
            candidates.append(vault_dir)
        if app_key_file:
            key_parent = str(Path(app_key_file).resolve().parent)
            if key_parent and key_parent not in candidates:
                candidates.append(key_parent)
        for cand in candidates:
            sec = load_vault_secrets_0600(cand)
            pepper = str(sec.get("USER_ID_PEPPER") or sec.get("USER_HASH_PEPPER") or "").strip()
            if pepper:
                return {"USER_ID_PEPPER": pepper}
        return {}

    def _on_preview_import(self, _btn: Gtk.Button) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vault_dir = self._resolve_vault_dir_for_import()
        enc_opts = self._collect_encrypt_opts()
        resolved_input = str(Path(input_file).resolve())

        def task() -> Tuple[bool, str]:
            self._set_status("Lade aktuellen Stand aus der Cloud…", 0.2)
            start_rev, kv = self._fetch_d1_head_sync(
                repo_dir, db_name, enc_opts["fallback_rev"], enc_opts["fallback_kv"]
            )
            self._set_status("Prüfe Datei (Vorschau)…", 0.6)
            pepper_env = self._resolve_import_pepper_env(vault_dir, enc_opts.get("app_key_file", ""))
            rc, out = self._exec_sync_host(
                self._build_encrypt_argv(True, start_rev, kv, enc_opts),
                repo_dir,
                extra_env=pepper_env or None,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Datei hat Fehler — siehe Details unten.")
            try:
                summary = extract_json_object_from_output(out)["summary"]
                cat = int(summary.get("catalogRows", 0))
                src = int(summary.get("sourcesRows", 0))
                allow_rows = int(summary.get("allowlistRows", 0))
                tomb_cat = int(summary.get("tombstoneCatalogRows", 0))
                tomb_src = int(summary.get("tombstoneSourcesRows", 0))
                tomb_total = tomb_cat + tomb_src
                est_writes = int(summary.get("estimatedD1Writes", cat * 4 + src * 3 + allow_rows * 2))
                neu = cat + src
                skip = int(summary.get("skippedUnchangedRows", 0))
                chunks = int(summary.get("chunkCount", 0))
                prev_delta_entries = int(summary.get("previousDeltaEntriesCount", 0))
                pack_mismatch = bool(summary.get("deltaPackModeMismatch", False))
                with self._get_import_state_lock():
                    self._last_preview_chunks = chunks
                    self._last_preview_input_file = resolved_input
                est_sec = max(5, chunks * 3)
                est_dur = f"~{est_sec} Sek." if est_sec < 90 else f"~{max(1, round(est_sec / 60))} Min."
                tomb_txt = f" · {tomb_total:,} gelöschte Alt-Einträge" if tomb_total > 0 else ""
                allow_txt = f" · {allow_rows:,} Allowlist" if allow_rows > 0 else ""
                warn_txt = ""
                if pack_mismatch:
                    warn_txt = " · ⚠️ Pack-Modus weicht vom Änderungs-Merker ab (würde Serien neu hochladen)"
                    self.append_log(
                        "Warnung: „Staffeln kompakt bündeln“ weicht vom bisherigen lokalen Änderungs-Merker ab — "
                        "dadurch würden alle Serien-Einträge erneut hochgeladen. Stelle den Schalter auf den bisherigen Modus zurück."
                    )
                elif enc_opts.get("delta_mode") and prev_delta_entries == 0 and neu > 0:
                    self.append_log(
                        "Hinweis: Lokaler Änderungs-Merker (import-state.json) ist noch leer (0 Einträge) — "
                        "dieser Erst-Sync überträgt alle Einträge einmalig; ab dem nächsten Update werden nur noch Änderungen hochgeladen."
                    )
                quota_txt = (
                    " · ⚠️ Über 85k-Tagespuffer (wird automatisch pausiert & ab 01:05 Uhr MEZ / 02:05 Uhr MESZ fortgesetzt)"
                    if est_writes > 85000
                    else ""
                )
                p_txt = (
                    f"✅ {neu:,} neue/geänderte Einträge ({cat:,} Titel + {src:,} Quellen{allow_txt}{tomb_txt}, {chunks} Pakete, {est_dur}) · "
                    f"~{est_writes:,} Datenbank-Einträge · {skip:,} unverändert übersprungen{warn_txt}{quota_txt}"
                ).replace(",", ".")
                GLib.idle_add(self.import_preview_row.set_subtitle, GLib.markup_escape_text(p_txt))
                GLib.idle_add(self._smart_big_update_box.set_visible, est_writes > 50000)
                return True, f"Vorschau OK: {neu} Einträge (+{tomb_total} gelöscht, ~{est_writes} Datenbank-Einträge, {est_dur})."
            except Exception:
                return True, "Vorschau erfolgreich!"

        self._run_background("Vorschau prüfen", task)

    def _get_systemd_timer_lock(self) -> threading.Lock:
        with self._get_import_state_lock():
            lock = getattr(self, "_systemd_timer_lock", None)
            if lock is None:
                lock = threading.Lock()
                self._systemd_timer_lock = lock
            return lock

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
        with self._get_import_state_lock():
            self._upload_resume_reg_gen = int(getattr(self, "_upload_resume_reg_gen", 0)) + 1
            cancel_gen = self._upload_resume_reg_gen
            self._upload_resume_systemd_active = False
        # Also stop any persistent host systemd --user timer if active (serialized + generation-guarded)
        repo_dir = self.repo_dir_row.get_text().strip() if hasattr(self, "repo_dir_row") else ""
        if repo_dir and os.path.isdir(repo_dir):
            def _stop_bg() -> None:
                with self._get_systemd_timer_lock():
                    with self._get_import_state_lock():
                        if int(getattr(self, "_upload_resume_reg_gen", 0)) != cancel_gen:
                            return
                    self._exec_quiet_host(
                        ["systemctl", "--user", "stop", "teleport-catalog-upload.timer"], repo_dir, timeout=5
                    )
            threading.Thread(target=_stop_bg, daemon=True).start()
        if hasattr(self, "upload_timer_row"):
            self.upload_timer_row.set_visible(False)
        if show_toast:
            self.show_toast("Upload-Timer (inkl. Hintergrund-Timer) abgebrochen.")

    def _register_systemd_upload_timer(
        self,
        target_ms: int,
        bypass_quota_cap: bool,
        snap: Optional[Dict[str, object]] = None,
        expected_gen: Optional[int] = None,
    ) -> bool:
        if snap is None:
            snap = {
                "repo_dir": self.repo_dir_row.get_text().strip(),
                "db_name": self.db_name_row.get_text().strip(),
                "input_file": self.import_input_row.get_text().strip(),
                "ak": self.app_key_file_row.get_text().strip(),
                "chunks_dir": self.chunks_dir_row.get_text().strip(),
                "backup_dir": self.backup_dir_row.get_text().strip(),
                "vault_dir": (
                    self.vault_dir_row.get_text().strip()
                    if hasattr(self, "vault_dir_row")
                    else str(self.cfg.get("vault_dir", ""))
                ),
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
        vault_dir = str(snap.get("vault_dir") or self.cfg.get("vault_dir", "")).strip()
        state_file = str(snap["state_file"])
        if not repo_dir or not os.path.isdir(repo_dir):
            return False
        # Format local calendar timestamp for systemd-run --on-calendar
        cal_str = time.strftime("%Y-%m-%d %H:%M:%S", time.localtime(target_ms / 1000.0))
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
        if vault_dir:
            argv.extend(["--vault-dir", vault_dir])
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

        def _is_stale() -> bool:
            if expected_gen is None:
                return False
            with self._get_import_state_lock():
                return int(getattr(self, "_upload_resume_reg_gen", 0)) != expected_gen

        with self._get_systemd_timer_lock():
            if _is_stale():
                return False
            self._exec_quiet_host(["systemctl", "--user", "stop", "teleport-catalog-upload.timer"], repo_dir, timeout=5)
            self._exec_quiet_host(["systemctl", "--user", "reset-failed", "teleport-catalog-upload.service"], repo_dir, timeout=5)
            if _is_stale():
                return False
            rc, _ = self._exec_quiet_host(argv, repo_dir, timeout=10)
            if rc == 0 and _is_stale():
                # Cancelled while systemd-run was executing — tear down immediately under the same lock
                self._exec_quiet_host(["systemctl", "--user", "stop", "teleport-catalog-upload.timer"], repo_dir, timeout=5)
                return False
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
        with self._get_import_state_lock():
            self._upload_resume_reg_gen = int(getattr(self, "_upload_resume_reg_gen", 0)) + 1
            my_gen = self._upload_resume_reg_gen
            self._upload_resume_systemd_active = False

        # Snapshot all GTK4 widget values on the main thread before spawning the background thread!
        widget_snap: Dict[str, object] = {
            "repo_dir": self.repo_dir_row.get_text().strip(),
            "db_name": self.db_name_row.get_text().strip(),
            "input_file": self.import_input_row.get_text().strip(),
            "ak": self.app_key_file_row.get_text().strip(),
            "chunks_dir": self.chunks_dir_row.get_text().strip(),
            "backup_dir": self.backup_dir_row.get_text().strip(),
            "vault_dir": (
                self.vault_dir_row.get_text().strip()
                if hasattr(self, "vault_dir_row")
                else str(self.cfg.get("vault_dir", ""))
            ),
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
            ok = self._register_systemd_upload_timer(
                target_ms, bypass_quota_cap, snap=widget_snap, expected_gen=my_gen
            )
            with self._get_import_state_lock():
                if self._upload_resume_reg_gen == my_gen:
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
                reason_label = "Komplett-Upload vor 01:00 Uhr MEZ / 02:00 Uhr MESZ"
            elif reason == "DAILY_BUDGET_GUARD":
                reason_label = "85k-Reserve-Puffer"
            else:
                reason_label = "Datenbank-Tageslimit erreicht"
            with self._get_import_state_lock():
                systemd_active = bool(getattr(self, "_upload_resume_systemd_active", False))
            bg_note = " · läuft auch bei geschlossener App (systemd-Timer)" if systemd_active else ""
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
            title="Film-Schlüssel bereit" if key_ok else "Film-Schlüssel fehlt noch",
            subtitle="✅ Lokaler Film-Schlüssel gefunden" if key_ok else "⚠️ Bitte zuerst unter „Einrichtung: Schlüssel“ erstellen",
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
        rb_master = Gtk.CheckButton(label="Einzig wahre Master-DB sauber neu einspielen (entfernt alte falsche TMDB-Einträge; Nutzer & Keys bleiben erhalten!)")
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
        r2_url_ok = bool(r2_url_cur) and validate_https_url(r2_url_cur)[0] is True
        r2_ready = bool(r2_bkt_cur) and r2_url_ok
        r2_missing_url = bool(r2_bkt_cur) and not r2_url_ok
        if r2_missing_url:
            r2_sub = f"⚠️ Bucket „{r2_bkt_cur}“ gesetzt, aber Öffentliche R2-URL fehlt oder startet nicht mit https://!"
            r2_pill_txt = "⚠️ R2-URL fehlt/ungültig"
            r2_pill_cls = "tp-pill-revoked"
        elif r2_ready:
            r2_sub = f"Bucket: {r2_bkt_cur} ({r2_url_cur})"
            r2_pill_txt = "R2-Speicher bereit"
            r2_pill_cls = "tp-pill-active"
        else:
            r2_sub = "Kein R2-Speicher eingerichtet — nutzt automatisch den Server-Speicher"
            r2_pill_txt = "Server-Speicher"
            r2_pill_cls = "tp-pill-neutral"
        r_chk_r2 = Adw.ActionRow(
            title="Direkt-Katalogpaket (R2 / Server-Speicher)",
            subtitle=GLib.markup_escape_text(r2_sub),
        )
        r2_wiz_pill = Gtk.Label(
            label=r2_pill_txt,
            valign=Gtk.Align.CENTER,
        )
        r2_wiz_pill.add_css_class("tp-pill")
        r2_wiz_pill.add_css_class(r2_pill_cls)
        r_chk_r2.add_suffix(r2_wiz_pill)
        grp_check.add(r_chk_r2)

        grp_q2 = Adw.PreferencesGroup(title="Frage 2: Wie soll hochgeladen werden?")
        rb_std = Gtk.CheckButton(label="Direkt hochladen (nur Änderungen + 85k-Tagespuffer)")
        rb_std.set_active(True)
        rb_snap = Gtk.CheckButton(
            label=(
                "Als Direkt-Paket auf R2 veröffentlichen (ohne Datenbank-Limit, bleibt bei Updates erhalten)"
                if r2_ready
                else "Als Direkt-Paket im Server-Speicher veröffentlichen (ohne Datenbank-Limit)"
            )
        )
        rb_snap.set_group(rb_std)
        rb_mid = Gtk.CheckButton(label="Komplett-Upload kurz vor 01:00 Uhr MEZ / 02:00 Uhr MESZ planen (minimale Pause)")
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
                self.show_toast("Bitte zuerst unter „Einrichtung: Schlüssel“ deine Schlüssel erstellen.")
                return
            if not self.import_input_row.get_text().strip() or not os.path.isfile(self.import_input_row.get_text().strip()):
                self.show_toast("Bitte zuerst eine Katalog-Datei auswählen.")
                return

            self.delta_mode_switch.set_active(True)
            if rb_master.get_active():
                # Clean master DB rebuild packs whole seasons to save D1 writes.
                self._pack_seasons_user_modified = False
                self._set_pack_seasons_programmatic(True)
            else:
                # Normal update: preserve the pack_seasons mode recorded in the local delta state so
                # we never silently flip src:<id>:<S>:0 <-> src:<id>:<S>:<E> and force a full re-upload!
                st_info = inspect_local_delta_state(str(self.cfg.get("state_file", "")))
                if st_info.get("pack_seasons") is not None:
                    self._set_pack_seasons_programmatic(bool(st_info["pack_seasons"]))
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
            try:
                with self._acquire_upload_lock(chunks_dir, "setup-studio-clean-reset"):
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
                        return False, translate_teleport_cli_error(out, "Katalog-Reset in D1 fehlgeschlagen — siehe Details.")
                    # Clean orphaned active_stream_chunks (best-effort so older schemas without the table still succeed)
                    rc_c, out_c = self._exec_quiet_host(
                        ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", "DELETE FROM active_stream_chunks;"],
                        repo_dir,
                        timeout=25,
                    )
                    if rc_c != 0 and "no such table" not in (out_c or "").lower():
                        self.append_log(f"Hinweis: active_stream_chunks konnte nicht geleert werden: {(out_c or '')[:160]}")
                    # Clear local delta state & old checkpoints so master DB uploads cleanly from revision 1
                    for p in (
                        state_target,
                        chunks_dir / "upload-checkpoint.json",
                        chunks_dir / "pending-import-state.json",
                        chunks_dir / "studio-upload-source.json",
                    ):
                        try:
                            if p.is_file():
                                p.unlink()
                        except OSError:
                            pass
                    return True, f"Katalog sauber geleert (neue Epoche {new_epoch}) — starte Upload deiner Master-DB!"
            except RuntimeError as lock_exc:
                return False, translate_teleport_cli_error(
                    str(lock_exc), "Ein anderer Katalog-Upload läuft bereits — bitte kurz warten."
                )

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
            out_path_obj = Path(self.chunks_dir_row.get_text().strip()).parent / "merged-master-catalog.ndjson"
            out_path = str(out_path_obj)
            map_invalid_ids = bool(self.map_invalid_ids_switch.get_active())

            def _start_merge() -> None:
                def task() -> Tuple[bool, str]:
                    self._ensure_import_dir_0700(out_path_obj.parent)
                    self._set_status(f"Führe {len(paths)} Kanal-Dateien lokal zusammen…", 0.3)
                    argv = ["npx", "tsx", "scripts/merge-catalog-sources.ts", "--output", out_path]
                    if map_invalid_ids:
                        argv.append("--map-invalid-ids")
                    for p in paths:
                        argv.extend(["--input", p])
                    rc, out = self._exec_sync_host(argv, repo_dir)
                    if rc != 0:
                        return False, translate_teleport_cli_error(out, "Zusammenführen fehlgeschlagen — siehe Details.")
                    self._chmod_import_file_0600(out_path_obj)
                    GLib.idle_add(self.import_input_row.set_text, out_path)
                    try:
                        j = extract_json_object_from_output(out)
                        u_cat = int(j.get("uniqueCatalogItems", 0))
                        u_src = int(j.get("mergedSourceEntries", 0))
                        return True, f"Master-Datei erstellt: {u_cat} Titel & {u_src} Quellen aus {len(paths)} Kanälen vereint!"
                    except Exception:
                        return True, f"Master-Datei gespeichert: {out_path}"

                self._run_background("Kanäle zusammenführen", task)

            if out_path_obj.is_file():
                self._confirm_action(
                    "Vorhandene Master-Datei überschreiben?",
                    f"Die Datei „{out_path_obj.name}“ existiert bereits im Arbeitsordner. Soll sie mit den {len(paths)} ausgewählten Kanal-Dateien überschrieben werden?",
                    "Ja, überschreiben",
                    _start_merge,
                )
            else:
                _start_merge()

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
            self._ensure_import_dir_0700(p.parent)
            fd, tmp_name = tempfile.mkstemp(prefix=f".{p.name}.tmp.", dir=str(p.parent))
            try:
                os.fchmod(fd, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fd = -1
                    fh.write(json.dumps(state, indent=2) + "\n")
                os.replace(tmp_name, str(p))
                self._chmod_import_file_0600(p)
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
        url_valid = bool(r2_url) and validate_https_url(r2_url)[0] is True
        st = self._load_r2_snapshot_state()
        rev = int(st.get("snapshot_rev") or 0)
        tot_bytes = int(st.get("total_bytes") or 0)

        if hasattr(self, "r2_public_url_row") and hasattr(self, "_set_entry_validation_state"):
            if bucket and not url_valid:
                self._set_entry_validation_state(
                    self.r2_public_url_row,
                    "error",
                    "R2-Bucket ist gesetzt — bitte eine gültige öffentliche https://-URL eintragen.",
                )
            elif r2_url and not url_valid:
                self._set_entry_validation_state(
                    self.r2_public_url_row,
                    "error",
                    "Öffentliche R2-URL muss mit https:// beginnen.",
                )
            elif url_valid:
                self._set_entry_validation_state(
                    self.r2_public_url_row,
                    "success",
                    "Gültige öffentliche R2-HTTPS-URL",
                )
            else:
                self._set_entry_validation_state(self.r2_public_url_row, "clear")

        for cls in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
            self.r2_snap_pill.remove_css_class(cls)
        if bucket and not url_valid:
            self.r2_snap_pill.set_text("⚠️ R2-URL fehlt oder ungültig")
            self.r2_snap_pill.add_css_class("tp-pill-revoked")
        elif bucket and rev > 0:
            self.r2_snap_pill.set_text(f"R2-Paket aktiv · Stand #{rev}")
            self.r2_snap_pill.add_css_class("tp-pill-active")
            if tot_bytes > 0 and hasattr(self, "r2_snap_size_lbl"):
                mb = tot_bytes / (1024.0 * 1024.0)
                self.r2_snap_size_lbl.set_text(f"{mb:.2f} MiB ({int(st.get('total_chunks') or 0)} Pakete)")
        elif bucket:
            self.r2_snap_pill.set_text(f"R2-Speicher bereit ({bucket})")
            self.r2_snap_pill.add_css_class("tp-pill-waiting")
        else:
            self.r2_snap_pill.set_text("Server-Speicher aktiv")
            self.r2_snap_pill.add_css_class("tp-pill-neutral")
        if hasattr(self, "r2_snap_status_row"):
            if bucket and not url_valid:
                sub = (
                    f"⚠️ Warnung: Bucket „{bucket}“ gesetzt, aber öffentliche R2-URL ist leer oder beginnt nicht mit https:// — "
                    "Geräte können das Katalogpaket sonst nicht laden!"
                )
            elif bucket:
                sub = f"Bucket: {bucket} · Öffentliche URL: {r2_url}"
            else:
                sub = "Kein R2-Speicher eingerichtet — nutzt automatisch den Server-Speicher"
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

    def _on_export_and_deploy_snapshot(self, _btn: Optional[Gtk.Button], force_static: bool = False) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        ak = self.app_key_file_row.get_text().strip()
        if not ak or not os.path.isfile(ak):
            self.show_toast("Bitte zuerst unter „Einrichtung: Schlüssel“ deine Schlüssel erstellen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        r2_bucket = "" if force_static else (self.r2_bucket_row.get_text().strip() if hasattr(self, "r2_bucket_row") else "")
        r2_public_url = self.r2_public_url_row.get_text().strip().rstrip("/") if hasattr(self, "r2_public_url_row") else ""
        map_invalid_ids = bool(self.map_invalid_ids_switch.get_active())
        fallback_rev = int(self.start_rev_row.get_value())
        fallback_kv = int(self.key_version_row.get_value())

        if r2_bucket and validate_https_url(r2_public_url)[0] is not True:
            self._refresh_r2_snapshot_status_ui()
            self.show_toast(
                "⚠️ R2-Bucket gesetzt, aber Öffentliche R2-URL fehlt oder ist kein https:// — bitte ergänzen!"
            )

        if hasattr(self, "r2_snap_log_buf"):
            self.r2_snap_log_buf.set_text("")
        if hasattr(self, "r2_snap_progress"):
            self.r2_snap_progress.set_fraction(0.05)
        if hasattr(self, "r2_snap_prog_lbl"):
            self.r2_snap_prog_lbl.set_text("1/3: Starte Snapshot-Export…")

        def _set_r2_prog(frac: float, lbl: str, size_txt: str = "") -> None:
            def _upd() -> bool:
                if hasattr(self, "r2_snap_progress"):
                    self.r2_snap_progress.set_fraction(min(1.0, max(0.0, frac)))
                if hasattr(self, "r2_snap_prog_lbl"):
                    self.r2_snap_prog_lbl.set_text(lbl)
                if size_txt and hasattr(self, "r2_snap_size_lbl"):
                    self.r2_snap_size_lbl.set_text(size_txt)
                return False

            GLib.idle_add(_upd)

        upload_metrics: Dict[str, Any] = {"t0": None}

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
                        if r2_bucket:
                            frac = 0.10 + 0.32 * (cur / float(tot))
                        else:
                            frac = 0.12 + 0.46 * (cur / float(tot))
                        lbl = f"2/3: Packe verschlüsselte Chunks: Paket {cur} / {tot}"
                    elif phase == "uploading_chunk":
                        now_m = time.monotonic()
                        if upload_metrics["t0"] is None:
                            upload_metrics["t0"] = now_m
                        elapsed = max(0.25, now_m - float(upload_metrics["t0"]))
                        speed_txt = ""
                        if cur > 0:
                            rate_cpm = (cur / elapsed) * 60.0
                            if cur < tot:
                                eta_str = self._format_eta_seconds(((tot - cur) / float(cur)) * elapsed)
                                speed_txt = f" · {rate_cpm:.1f} Pak./Min. · ETA {eta_str}"
                            else:
                                speed_txt = f" · {rate_cpm:.1f} Pak./Min."
                            if tot_b > 0 and elapsed >= 0.5:
                                mib_s = ((tot_b * (cur / float(tot))) / (1024.0 * 1024.0)) / elapsed
                                speed_txt = f" · {mib_s:.2f} MiB/s{speed_txt}"
                        frac = 0.42 + 0.48 * (cur / float(tot))
                        lbl = f"2/3: Lade zu R2 hoch: Paket {cur} / {tot} ({fname}){speed_txt}"
                    elif phase == "uploading_manifest":
                        frac = 0.93
                        lbl = "2/3: Veröffentliche geprüftes Katalog-Verzeichnis…"
                    elif phase == "done":
                        frac = 0.95 if r2_bucket else 0.60
                        lbl = (
                            f"2/3: R2-Upload fertig ({tot} Pakete) — schließe Schritt 3/3 ab…"
                            if r2_bucket
                            else f"2/3: Server-Paket gepackt ({tot} Pakete) — starte Schritt 3/3…"
                        )
                    else:
                        frac = 0.5
                        lbl = f"Paket {cur} / {tot}"
                    size_txt = f"{tot_b / (1024.0 * 1024.0):.2f} MiB" if tot_b > 0 else ""
                    _set_r2_prog(frac, lbl, size_txt)
                    self._set_status(lbl, frac)
                    self._append_r2_snap_log(lbl)
                except Exception:
                    pass
            elif line.strip():
                self._append_r2_snap_log(line.strip())

        def _refresh_cockpit_and_ampel_after_snapshot() -> None:
            stats = self._fetch_d1_live_overview_quiet(repo_dir, db_name)
            if stats.get("status") == "ok":
                self._last_d1_stats = stats

            def _ui_sync() -> bool:
                if stats.get("status") == "ok" and hasattr(self, "_apply_d1_stats_to_admin_rows"):
                    self._apply_d1_stats_to_admin_rows(stats)
                self._refresh_r2_snapshot_status_ui()
                if hasattr(self, "_refresh_start_live_ampel"):
                    self._refresh_start_live_ampel()
                return False

            GLib.idle_add(_ui_sync)

        def task() -> Tuple[bool, str]:
            _set_r2_prog(0.08, "1/3: Hole aktuellen Stand aus der Cloud…")
            self._set_status("1/3: Hole aktuellen Stand aus der Cloud…", 0.08)
            start_rev, kv = self._fetch_d1_head_sync(repo_dir, db_name, fallback_rev, fallback_kv)
            # _fetch_d1_head_sync returns next_start_rev (= d1_head + 1) for bulk imports.
            # The snapshot represents the CURRENT D1 head so the next delta at (d1_head + 1)
            # is never skipped by `WHERE revision_id > snapshot_rev`.
            d1_head = max(0, int(start_rev) - 1)
            prev_snap_state = self._load_r2_snapshot_state(vault_dir=vault_dir) if hasattr(self, "_load_r2_snapshot_state") else {}
            prev_snap_rev = int((prev_snap_state or {}).get("snapshot_rev") or 0)
            snap_rev = max(d1_head if d1_head >= 1 else 1, prev_snap_rev + 1 if (d1_head == 0 or d1_head < prev_snap_rev) else 1)

            def _resolve_or_rotate_d1_epoch_id() -> str:
                if db_name:
                    rc_e, out_e = self._exec_quiet_host(
                        [
                            "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote",
                            "--json", "--command", "SELECT db_epoch_id FROM system_meta WHERE id = 1;",
                        ],
                        repo_dir,
                        timeout=20,
                    )
                    if rc_e == 0 and out_e:
                        try:
                            s_out = str(out_e)
                            arr_start = s_out.find("[")
                            arr_end = s_out.rfind("]")
                            raw_json = s_out[arr_start : arr_end + 1] if (arr_start >= 0 and arr_end > arr_start) else s_out
                            data_e = json.loads(raw_json)
                            if isinstance(data_e, list) and data_e:
                                rows_e = data_e[0].get("results") or []
                                if rows_e and str(rows_e[0].get("db_epoch_id") or "").strip():
                                    return str(rows_e[0]["db_epoch_id"]).strip()
                        except Exception as exc_e:
                            self._append_r2_snap_log(f"⚠️ Konnte D1 db_epoch_id nicht lesen ({exc_e}) — prüfe system_meta.")
                    else:
                        self._append_r2_snap_log("⚠️ D1 db_epoch_id Abfrage fehlgeschlagen — nutze fallback-Epoche (bitte anschließend D1-Stand prüfen).")
                return f"ep_{time.strftime('%Y_%m_%d')}_{secrets.token_hex(3)}"

            snap_epoch_id = _resolve_or_rotate_d1_epoch_id()

            def _align_empty_d1_meta_to_snap_rev() -> Tuple[bool, str]:
                if d1_head != 0 and snap_rev <= d1_head:
                    return True, ""
                if not db_name:
                    return True, ""
                safe_kv = max(1, int(kv))
                safe_epoch = re.sub(r"[^A-Za-z0-9_.-]", "", snap_epoch_id)[:64] or f"ep_{time.strftime('%Y_%m_%d')}_{secrets.token_hex(3)}"
                bump_sql = (
                    "INSERT INTO system_meta (id, db_epoch_id, catalog_revision_id, current_key_version, min_write_key_version, updated_at) "
                    f"VALUES (1, '{safe_epoch}', {int(snap_rev)}, {safe_kv}, {safe_kv}, (CAST(strftime('%s','now') AS INTEGER) * 1000)) "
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
                    msg = translate_teleport_cli_error(
                        out_m,
                        f"D1 system_meta konnte nicht auf Snapshot-Revision {snap_rev} abgeglichen werden (Exit {rc_m}).",
                    )
                    self._append_r2_snap_log(f"FEHLER: {msg}")
                    self.append_log(f"FEHLER: {msg}")
                    return False, msg
                return True, ""

            if r2_bucket:
                if validate_https_url(r2_public_url)[0] is True:
                    sync_wrangler_vars(repo_dir, {"R2_SNAPSHOT_PUBLIC_URL": r2_public_url})
                else:
                    self._append_r2_snap_log(
                        "⚠️ Hinweis: Öffentliche R2-URL fehlt oder startet nicht mit https:// — "
                        "wrangler.toml wurde nicht mit R2_SNAPSHOT_PUBLIC_URL aktualisiert."
                    )
                _set_r2_prog(0.12, f"2/3: Packe & lade R2-Katalogpaket (Stand #{snap_rev}, Epoche {snap_epoch_id}) hoch…")
                self._set_status(f"2/3: Packe & lade R2-Katalogpaket (Stand #{snap_rev}) hoch…", 0.12)
                snap_argv = [
                    "npx", "tsx", "scripts/export-catalog-snapshot.ts",
                    "--target", "r2",
                    "--bucket", r2_bucket,
                    "--vault-dir", vault_dir,
                    "--input", input_file,
                    "--app-key-file", ak,
                    "--key-version", str(kv),
                    "--snapshot-revision", str(snap_rev),
                    "--db-epoch-id", snap_epoch_id,
                ]
                if map_invalid_ids:
                    snap_argv.append("--map-invalid-ids")
                rc_s, out_s = self._exec_sync_host(snap_argv, repo_dir, on_line=_handle_r2_line)
                if rc_s != 0:
                    err_txt = translate_teleport_cli_error(
                        out_s, "R2-Katalogpaket fehlgeschlagen — siehe Protokoll."
                    )
                    _set_r2_prog(0.0, f"❌ {err_txt}")
                    return False, err_txt
                _set_r2_prog(0.96, "3/3: Gleiche Stand, Kanäle & Live-Status ab…")
                self._set_status("3/3: Gleiche Stand, Kanäle & Live-Status ab…", 0.96)
                ok_meta, meta_err = _align_empty_d1_meta_to_snap_rev()
                if not ok_meta:
                    _set_r2_prog(0.0, f"❌ {meta_err}")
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
                    "db_epoch_id": snap_epoch_id,
                    "updated_at_ms": int(time.time() * 1000),
                }, vault_dir=vault_dir)
                _set_r2_prog(1.0, f"3/3: R2-Katalogpaket live · Stand #{snap_rev} ({total_chunks} Pakete)")
                _refresh_cockpit_and_ampel_after_snapshot()
                return True, f"R2-Katalogpaket aktiv (Stand #{snap_rev}, {total_chunks} Pakete — bleibt bei Updates erhalten)!"

            _set_r2_prog(0.12, "2/3: Erzeuge verschlüsseltes Server-Katalogpaket (ohne Datenbank-Limit)…")
            self._set_status("2/3: Erzeuge verschlüsseltes Server-Katalogpaket (ohne Datenbank-Limit)…", 0.12)
            snap_argv = [
                "npx", "tsx", "scripts/export-catalog-snapshot.ts",
                "--target", "static",
                "--vault-dir", vault_dir,
                "--input", input_file,
                "--app-key-file", ak,
                "--key-version", str(kv),
                "--snapshot-revision", str(snap_rev),
                "--db-epoch-id", snap_epoch_id,
            ]
            if map_invalid_ids:
                snap_argv.append("--map-invalid-ids")
            rc_s, out_s = self._exec_sync_host(snap_argv, repo_dir, on_line=_handle_r2_line)
            if rc_s != 0:
                err_txt = translate_teleport_cli_error(out_s, "Katalogpaket-Export fehlgeschlagen.")
                _set_r2_prog(0.0, f"❌ {err_txt}")
                return False, err_txt
            _set_r2_prog(0.64, "3/3: Gleiche Stand & Kanäle ab…")
            self._set_status("3/3: Gleiche Stand & Kanäle ab…", 0.64)
            ok_meta, meta_err = _align_empty_d1_meta_to_snap_rev()
            if not ok_meta:
                _set_r2_prog(0.0, f"❌ {meta_err}")
                return False, meta_err
            self._auto_sync_catalog_channels_to_d1_sync(repo_dir, db_name, input_file)

            _set_r2_prog(0.72, "3/3: Bereite Server-Paket vor…")
            self._set_status("3/3: Bereite Server-Paket vor…", 0.72)
            rc_b, out_b = self._exec_sync_host(["npm", "run", "build"], repo_dir)
            if rc_b != 0:
                err_txt = translate_teleport_cli_error(out_b, "Server-Build fehlgeschlagen.")
                _set_r2_prog(0.0, f"❌ {err_txt}")
                return False, err_txt
            _set_r2_prog(0.86, "3/3: Veröffentliche Server inkl. Katalogpaket…")
            self._set_status("3/3: Veröffentliche Server inkl. Katalogpaket…", 0.86)
            rc_d, out_d = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                err_txt = translate_teleport_cli_error(out_d, "Server-Veröffentlichung fehlgeschlagen.")
                _set_r2_prog(0.0, f"❌ {err_txt}")
                return False, err_txt
            _set_r2_prog(1.0, f"3/3: Server-Katalogpaket live (Stand #{snap_rev})!")
            _refresh_cockpit_and_ampel_after_snapshot()
            return True, "Katalogpaket im Server-Speicher (ohne Datenbank-Limit) erfolgreich veröffentlicht!"

        self._run_background("R2-Katalogpaket veröffentlichen" if r2_bucket else "Server-Katalogpaket veröffentlichen", task)

    def _on_schedule_pre_midnight_upload(self, _btn: Optional[Gtk.Button]) -> None:
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        resolved_input = str(Path(input_file).resolve())

        def _schedule_with_chunk_count(chunks: int) -> None:
            safe_chunks = max(1, int(chunks))
            est_upload_sec = max(60, safe_chunks * 3)
            lead_sec = est_upload_sec + 180  # Uploadzeit + 3 Min. Puffer vor 00:00 UTC Reset

            now_sec = int(time.time())
            utc_now = time.gmtime(now_sec)
            sec_since_utc_midnight = utc_now.tm_hour * 3600 + utc_now.tm_min * 60 + utc_now.tm_sec
            sec_until_utc_midnight = 86400 - sec_since_utc_midnight
            if sec_until_utc_midnight <= lead_sec:
                # Already inside the pre-midnight window -> start in 15 seconds (finishes right around reset)
                target_ms = (now_sec + 15) * 1000
            else:
                target_ms = (now_sec + sec_until_utc_midnight - lead_sec) * 1000

            self._schedule_upload_resume_timer(target_ms, safe_chunks, "PRE_MIDNIGHT_FULL", bypass_quota_cap=True)
            clock_str = time.strftime("%H:%M Uhr", time.localtime(target_ms / 1000.0))
            self.show_toast(
                f"⏰ Vor-Mitternacht-Upload für {clock_str} geplant ({safe_chunks} Pakete, ~{max(1, round(est_upload_sec / 60))} Min.)!"
            )

        with self._get_import_state_lock():
            cached_chunks = int(getattr(self, "_last_preview_chunks", 0) or 0)
            cached_input = str(getattr(self, "_last_preview_input_file", "") or "")
        if cached_chunks > 0 and cached_input == resolved_input:
            _schedule_with_chunk_count(cached_chunks)
            return

        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vault_dir = self._resolve_vault_dir_for_import()
        enc_opts = self._collect_encrypt_opts()
        computed: Dict[str, int] = {"chunks": 0}

        def task() -> Tuple[bool, str]:
            self._set_status("Berechne Paket-Anzahl für Mitternachts-Upload…", 0.25)
            start_rev, kv = self._fetch_d1_head_sync(
                repo_dir, db_name, enc_opts["fallback_rev"], enc_opts["fallback_kv"]
            )
            self._set_status("Analysiere Katalog-Datei (Vorschau)…", 0.65)
            pepper_env = self._resolve_import_pepper_env(vault_dir, enc_opts.get("app_key_file", ""))
            rc, out = self._exec_sync_host(
                self._build_encrypt_argv(True, start_rev, kv, enc_opts),
                repo_dir,
                extra_env=pepper_env or None,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(
                    out, "Paket-Anzahl konnte nicht berechnet werden — siehe Details."
                )
            try:
                summary = extract_json_object_from_output(out)["summary"]
                chunks = int(summary.get("chunkCount", 0))
            except Exception:
                return False, "Vorschau lieferte keine gültige Paket-Anzahl."
            with self._get_import_state_lock():
                self._last_preview_chunks = chunks
                self._last_preview_input_file = resolved_input
            computed["chunks"] = chunks
            if chunks == 0:
                return True, "Alles schon aktuell — kein Nacht-Upload erforderlich."
            return True, f"{chunks} Pakete berechnet — plane Startzeit vor 01:00 Uhr MEZ / 02:00 Uhr MESZ…"

        def _after_calc(ok: bool, _msg: str) -> None:
            if ok and computed["chunks"] > 0:
                _schedule_with_chunk_count(computed["chunks"])

        self._run_background("Paket-Anzahl berechnen", task, on_complete=_after_calc)

    def _promote_completed_chunks_from_checkpoint(self, chunks_dir_path: Path, state_target: Path) -> int:
        """Persists delta-state entries for already-applied chunks from upload-checkpoint.json into import-state.json."""
        ckpt_path = chunks_dir_path / "upload-checkpoint.json"
        pending_path = chunks_dir_path / "pending-import-state.json"
        try:
            ckpt_loaded = self._read_owned_regular_file_nofollow(ckpt_path, "uploadCheckpoint")
            if ckpt_loaded is None:
                return 0
            pending_loaded = self._read_owned_regular_file_nofollow(pending_path, "pendingDeltaState")
            if pending_loaded is None:
                return 0
            ckpt_obj = json.loads(ckpt_loaded[0].decode("utf-8"))
            completed = ckpt_obj.get("completedChunks") if isinstance(ckpt_obj, dict) else None
            if not isinstance(completed, list) or not completed:
                return 0
            promoted, removed = promote_delta_state_from_pending(
                str(state_target),
                str(pending_path),
                completed,
                full_commit=False,
            )
            if promoted > 0 or removed > 0:
                self.append_log(
                    f"Zwischenstand gesichert: {promoted} bereits hochgeladene Einträge"
                    + (f" (+{removed} gelöschte)" if removed > 0 else "")
                    + " in den lokalen Änderungs-Merker übernommen."
                )
            return promoted + removed
        except Exception:
            return 0

    def _on_one_click_encrypt_and_upload(self, _btn: Optional[Gtk.Button], bypass_quota_cap: bool = False) -> None:
        self._cancel_upload_resume_timer(show_toast=False)
        input_file = self.import_input_row.get_text().strip()
        if not input_file or not os.path.isfile(input_file):
            self.show_toast("Bitte zuerst deine Film-/Serien-Datei auswählen.")
            return
        ak = self.app_key_file_row.get_text().strip()
        if not ak or not os.path.isfile(ak):
            self.show_toast("Bitte zuerst unter „Einrichtung: Schlüssel“ deine Schlüssel erstellen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vault_dir = self._resolve_vault_dir_for_import()
        chunks_dir = self.chunks_dir_row.get_text().strip()
        backup_dir = self.backup_dir_row.get_text().strip()
        use_quota_guard = (not bypass_quota_cap) and bool(
            getattr(self, "d1_quota_guard_switch", None) and self.d1_quota_guard_switch.get_active()
        )
        enc_opts = self._collect_encrypt_opts()
        chunks_dir_path = Path(chunks_dir)

        def _start_upload_job(discard_existing_checkpoint: bool = False) -> None:
            def task() -> Tuple[bool, str]:
                try:
                    with self._acquire_upload_lock(chunks_dir_path, "setup-studio-upload") as lock_env:
                        pending_state = chunks_dir_path / "pending-import-state.json"
                        state_target = Path(enc_opts["state_file"])
                        existing_ckpt = chunks_dir_path / "upload-checkpoint.json"
                        existing_manifest = chunks_dir_path / "manifest.json"
                        source_meta = chunks_dir_path / "studio-upload-source.json"

                        if discard_existing_checkpoint:
                            # Promote all chunks already confirmed on Cloudflare D1 BEFORE discarding the old checkpoint!
                            if enc_opts["delta_mode"]:
                                self._promote_completed_chunks_from_checkpoint(chunks_dir_path, state_target)
                            for p in (existing_ckpt, pending_state, source_meta):
                                try:
                                    if p.is_file():
                                        p.unlink()
                                except OSError:
                                    pass
                        if backup_dir:
                            self._ensure_import_dir_0700(Path(backup_dir))

                        # Resume interrupted upload directly without re-encrypting 140k+ rows
                        if (not discard_existing_checkpoint) and existing_ckpt.is_file() and existing_manifest.is_file():
                            self.append_log("Unterbrochener Upload gefunden — setze Upload fort…")
                        else:
                            if enc_opts["delta_mode"]:
                                st_info = inspect_local_delta_state(str(state_target))
                                if st_info["entry_count"] == 0:
                                    self.append_log(
                                        "Hinweis: Lokaler Änderungs-Merker (import-state.json) ist noch leer (0 Einträge) — "
                                        "Erst-Sync überträgt alle Einträge einmalig."
                                    )
                                else:
                                    mode_mismatch = (
                                        st_info["pack_seasons"] is not None
                                        and bool(st_info["pack_seasons"]) != bool(enc_opts["pack_seasons"])
                                    )
                                    allow_note = (
                                        " · einmalige Allowlist-Absicherung aktiv"
                                        if not st_info["zk_allowlist_synced"]
                                        else ""
                                    )
                                    self.append_log(
                                        f"Delta-Status: {st_info['entry_count']} gemerkte Einträge im lokalen Änderungs-Merker{allow_note}."
                                    )
                                    if mode_mismatch:
                                        self.append_log(
                                            "Warnung: „Staffeln kompakt bündeln“ weicht vom Änderungs-Merker ab — "
                                            "Serien-Quellen werden dadurch im neuen Format neu übertragen."
                                        )
                            self._set_status("1/3: Hole aktuellen Stand aus der Cloud…", 0.05)
                            start_rev, kv = self._fetch_d1_head_sync(
                                repo_dir,
                                db_name,
                                enc_opts["fallback_rev"],
                                enc_opts["fallback_kv"],
                            )
                            head_meta_rev, head_eff_rev = getattr(self, "_last_d1_head_gap", (0, 0))

                            self._set_status("2/3: Verschlüssele neue Einträge lokal…", 0.15)
                            enc_argv = self._build_encrypt_argv(False, start_rev, kv, enc_opts)
                            if enc_opts["delta_mode"]:
                                enc_argv.extend(["--pending-state-out", str(pending_state)])
                            pepper_env = self._resolve_import_pepper_env(vault_dir, enc_opts.get("app_key_file", ""))
                            rc_e, out_e = self._exec_sync_host(
                                enc_argv,
                                repo_dir,
                                extra_env=pepper_env or None,
                            )
                            if rc_e != 0:
                                return False, translate_teleport_cli_error(out_e, "Lokale Verschlüsselung fehlgeschlagen.")

                            self._chmod_import_file_0600(pending_state)
                            self._chmod_import_file_0600(existing_manifest)
                            try:
                                summary = extract_json_object_from_output(out_e)["summary"]
                                if int(summary.get("chunkCount", 0)) == 0:
                                    if head_eff_rev > head_meta_rev:
                                        now_ms_heal = int(time.time() * 1000)
                                        heal_sql = f"UPDATE system_meta SET catalog_revision_id = MAX(catalog_revision_id, {int(head_eff_rev)}), updated_at = {now_ms_heal} WHERE id = 1;"
                                        self._exec_sync_host(
                                            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", heal_sql],
                                            repo_dir,
                                        )
                                    if enc_opts["delta_mode"]:
                                        pending_loaded = self._read_owned_regular_file_nofollow(
                                            pending_state, "pendingDeltaState"
                                        )
                                        if pending_loaded is not None:
                                            _data, pending_st = pending_loaded
                                            promote_delta_state_from_pending(
                                                str(state_target),
                                                str(pending_state),
                                                full_commit=True,
                                            )
                                            self._chmod_import_file_0600(state_target)
                                            self._unlink_owned_inode_and_close(pending_state, -1, pending_st)
                                            GLib.idle_add(self._refresh_autofill_status)
                                    return True, "Alles schon aktuell — keine neuen Einträge hochzuladen!"
                            except Exception:
                                pass
                            self._write_upload_source_meta(chunks_dir_path, input_file, db_name)

                        self._set_status("3/3: Lade verschlüsselt zu Cloudflare hoch…", 0.25)
                        upload_argv = [
                            "npx", "tsx", "scripts/upload-d1-bulk.ts",
                            "--db", db_name,
                            "--chunks-dir", chunks_dir,
                            "--backup-dir", backup_dir,
                        ]
                        if use_quota_guard:
                            upload_argv.extend(["--max-daily-writes", "85000"])

                        up_metrics: Dict[str, Any] = {"t0": None, "start_cur": None}

                        def _handle_upload_line(line: str) -> None:
                            if not line.startswith("PROGRESS_JSON:"):
                                return
                            try:
                                ev = json.loads(line[len("PROGRESS_JSON:") :])
                                cur = int(ev.get("current") or 0)
                                tot = int(ev.get("total") or 0)
                                pct = max(0.0, min(1.0, float(ev.get("percent", 0)) / 100.0))
                                msg = str(ev.get("message") or "Lade hoch…")
                                if tot > 0 and cur > 0:
                                    now_m = time.monotonic()
                                    if up_metrics["t0"] is None:
                                        up_metrics["t0"] = now_m
                                        up_metrics["start_cur"] = max(0, cur - 1)
                                    done_since = max(1, cur - int(up_metrics["start_cur"]))
                                    elapsed = max(0.3, now_m - float(up_metrics["t0"]))
                                    rate_cpm = (done_since / elapsed) * 60.0
                                    if cur < tot:
                                        rem_sec = ((tot - cur) / float(done_since)) * elapsed
                                        eta_txt = self._format_eta_seconds(rem_sec)
                                        self._set_status(
                                            f"3/3: {msg} ({int(pct * 100)}%) · {rate_cpm:.1f} Pak./Min. · ETA {eta_txt}",
                                            pct,
                                        )
                                    else:
                                        self._set_status(
                                            f"3/3: {msg} ({int(pct * 100)}%) · {rate_cpm:.1f} Pak./Min.",
                                            pct,
                                        )
                            except Exception:
                                pass

                        rc_u, out_u = self._exec_sync_host(
                            upload_argv,
                            repo_dir,
                            extra_env=lock_env,
                            on_line=_handle_upload_line,
                        )
                        self._chmod_import_file_0600(existing_ckpt)
                        if rc_u == 42:
                            if enc_opts["delta_mode"]:
                                self._promote_completed_chunks_from_checkpoint(chunks_dir_path, state_target)
                                GLib.idle_add(self._refresh_autofill_status)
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
                            return True, f"Upload sicher pausiert ({rem_chunks} Pakete offen) — Auto-Timer für 01:05 Uhr MEZ / 02:05 Uhr MESZ gesetzt!"
                        if rc_u != 0:
                            if enc_opts["delta_mode"]:
                                self._promote_completed_chunks_from_checkpoint(chunks_dir_path, state_target)
                                GLib.idle_add(self._refresh_autofill_status)
                            return False, translate_teleport_cli_error(
                                out_u, "Upload unterbrochen — einfach erneut klicken zum Fortsetzen."
                            )

                        # Promote pending delta state ONLY when delta_mode was active and remote D1 upload succeeded!
                        # Verify ownership with O_NOFOLLOW first, then strip transient chunkStateKeys via atomic 0600 commit.
                        if enc_opts["delta_mode"]:
                            pending_loaded = self._read_owned_regular_file_nofollow(
                                pending_state, "pendingDeltaState"
                            )
                            if pending_loaded is not None:
                                _data, pending_st = pending_loaded
                                promote_delta_state_from_pending(
                                    str(state_target),
                                    str(pending_state),
                                    full_commit=True,
                                )
                                self._chmod_import_file_0600(state_target)
                                self._unlink_owned_inode_and_close(pending_state, -1, pending_st)
                        for stale_f in (existing_ckpt, source_meta):
                            try:
                                if stale_f.is_file():
                                    stale_f.unlink()
                            except OSError:
                                pass
                        stats = self._fetch_d1_live_overview_quiet(repo_dir, db_name)
                        if stats.get("status") == "ok":
                            self._last_d1_stats = stats

                        def _post_upload_ui() -> bool:
                            self._refresh_autofill_status()
                            if stats.get("status") == "ok" and hasattr(self, "_apply_d1_stats_to_admin_rows"):
                                self._apply_d1_stats_to_admin_rows(stats)
                            if hasattr(self, "_refresh_start_live_ampel"):
                                self._refresh_start_live_ampel()
                            self._trigger_silent_vault_sync_check(False, True)
                            return False

                        GLib.idle_add(_post_upload_ui)
                        return True, "Alle neuen Filme & Serien sicher verschlüsselt hochgeladen!"
                except RuntimeError as lock_exc:
                    return False, translate_teleport_cli_error(
                        str(lock_exc), "Ein anderer Katalog-Upload läuft bereits — bitte kurz warten."
                    )

            self._run_background("Verschlüsseln & Hochladen", task)

        mismatch, mismatch_reason = self._check_upload_checkpoint_mismatch(chunks_dir_path, input_file, db_name)
        if mismatch:
            dlg = Adw.AlertDialog(
                heading="Vorhandener Upload-Checkpoint passt nicht",
                body=(
                    f"{mismatch_reason}\n\n"
                    "Möchtest du den alten Checkpoint verwerfen und mit der aktuellen Datei neu verschlüsseln, "
                    "oder den alten Upload fortsetzen?"
                ),
            )
            dlg.add_response("cancel", "Abbrechen")
            dlg.add_response("resume", "Alten Upload fortsetzen")
            dlg.add_response("discard", "Verwerfen & neu starten")
            dlg.set_response_appearance("discard", Adw.ResponseAppearance.DESTRUCTIVE)
            dlg.set_default_response("discard")
            dlg.set_close_response("cancel")

            def _on_ckpt_choice(_d: Adw.AlertDialog, resp: str) -> None:
                if resp == "discard":
                    _start_upload_job(discard_existing_checkpoint=True)
                elif resp == "resume":
                    _start_upload_job(discard_existing_checkpoint=False)

            dlg.connect("response", _on_ckpt_choice)
            dlg.present(self)
            return

        _start_upload_job(discard_existing_checkpoint=False)
