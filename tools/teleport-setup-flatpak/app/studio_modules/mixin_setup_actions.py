"""TelePort Setup Studio — SetupActionsMixin: Facade inheriting validation, Cloudflare & GitHub sub-mixins; hosts D1 schema v2 migration methods."""


import json
import os
import re
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, GLib, Gdk, Gio, Gtk  # noqa: E402

from studio_modules.helpers_core import (
    MAX_AUTO_DETECTED_CHANNELS,
    NON_SECRET_CONFIG_VAULT_KEYS,
    build_storage_channels_insert_ignore_sql,
    detect_android_apk_version,
    detect_catalog_ndjson_path,
    extract_json_array_from_output,
    extract_json_object_from_output,
    extract_kv_namespace_id_from_output,
    extract_table_columns_from_create_sql,
    extract_telegram_bot_token,
    extract_telegram_bot_tokens,
    extract_tmdb_jwt_bearer,
    extract_workers_dev_url_from_output,
    fetch_telegram_bot_updates_chats,
    fetch_telegram_bot_username,
    gh_binary,
    inspect_local_delta_state,
    is_valid_github_repo,
    is_valid_telegram_bot_token,
    load_vault_secrets_0600,
    merge_bot_usernames_csv,
    normalize_github_repo,
    parse_add_column_statement,
    read_project_settings,
    redact_sensitive_log_text,
    sanitize_channel_ids_input,
    sanitize_delivery_bot_tokens_input,
    save_config,
    save_vault_secrets_0600,
    scan_channel_ids_from_catalog,
    sync_wrangler_d1_id,
    sync_wrangler_github_apk_vars,
    sync_wrangler_kv_id,
    sync_wrangler_vars,
    validate_admin_ids_csv,
    validate_allowed_origins_csv,
    validate_https_url,
)

from studio_modules.helpers_diagnostics import (
    REQUIRED_GITHUB_APK_SECRETS,
    classify_cli_http_warning,
    detect_local_auth_hints,
    device_status_bucket,
    is_d1_daily_write_quota_output,
    is_worker_not_deployed_yet_error,
    parse_gh_auth_status_output,
    parse_gh_secret_names_output,
    parse_wrangler_whoami_output,
    pick_best_teleport_github_repo,
    translate_teleport_cli_error,
)


from studio_modules.mixin_setup_validation import SetupValidationMixin
from studio_modules.mixin_setup_cloudflare import SetupCloudflareMixin
from studio_modules.mixin_setup_github_checks import SetupGithubChecksMixin


class SetupActionsMixin(SetupValidationMixin, SetupCloudflareMixin, SetupGithubChecksMixin):
    @staticmethod
    def _split_migration_sql_statements(sql_text: str) -> List[str]:
        """Splits a SQLite migration script into individual statements, keeping CREATE TRIGGER ... BEGIN ... END; blocks intact."""
        stmts: List[str] = []
        buf: List[str] = []
        i = 0
        n = len(sql_text)
        in_single = False
        in_double = False
        in_trigger_body = False
        while i < n:
            ch = sql_text[i]
            if in_single:
                buf.append(ch)
                if ch == "'":
                    if i + 1 < n and sql_text[i + 1] == "'":
                        buf.append("'")
                        i += 2
                        continue
                    in_single = False
                i += 1
                continue
            if in_double:
                buf.append(ch)
                if ch == '"':
                    if i + 1 < n and sql_text[i + 1] == '"':
                        buf.append('"')
                        i += 2
                        continue
                    in_double = False
                i += 1
                continue
            if ch == "-" and i + 1 < n and sql_text[i + 1] == "-":
                while i < n and sql_text[i] != "\n":
                    i += 1
                continue
            if ch == "/" and i + 1 < n and sql_text[i + 1] == "*":
                i += 2
                while i + 1 < n and not (sql_text[i] == "*" and sql_text[i + 1] == "/"):
                    i += 1
                i = min(n, i + 2)
                continue
            if ch == "'":
                in_single = True
                buf.append(ch)
                i += 1
                continue
            if ch == '"':
                in_double = True
                buf.append(ch)
                i += 1
                continue
            if ch == ";":
                candidate = "".join(buf).strip()
                if not in_trigger_body:
                    if re.match(r"^\s*CREATE\s+TRIGGER\b", candidate, re.I) and re.search(r"\bBEGIN\b", candidate, re.I):
                        in_trigger_body = True
                        buf.append(ch)
                        i += 1
                        continue
                    if candidate:
                        stmts.append(candidate + ";")
                    buf = []
                    i += 1
                    continue
                else:
                    buf.append(ch)
                    if re.search(r"\bEND\s*$", candidate, re.I):
                        in_trigger_body = False
                        full_stmt = "".join(buf).strip()
                        if full_stmt:
                            stmts.append(full_stmt)
                        buf = []
                    i += 1
                    continue
            buf.append(ch)
            i += 1
        tail = "".join(buf).strip()
        if tail:
            stmts.append(tail + (";" if not tail.endswith(";") else ""))
        return stmts

    def _query_d1_schema_v2_state(self, repo_dir: str, db_name: str) -> Optional[Dict[str, object]]:
        """Inspects remote sqlite_master and system_meta.schema_version to verify v2 schema completeness."""
        tbl_sql = (
            "SELECT name, sql FROM sqlite_master "
            "WHERE type = 'table' AND name IN "
            "('system_meta', 'device_revocations', 'slabs', "
            "'storage_channels', 'storage_channels_v2', "
            "'active_delivery_chunks', 'active_delivery_chunks_v2', "
            "'schema_migrations');"
        )
        rc, out = self._exec_quiet_host(
            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", tbl_sql],
            repo_dir,
            timeout=25,
        )
        if rc != 0 or "[" not in out:
            return None
        try:
            arr = extract_json_array_from_output(out)
            rows = arr[0].get("results") or []
        except Exception:
            return None
        tables: Dict[str, str] = {}
        for row in rows:
            if isinstance(row, dict) and row.get("name"):
                tables[str(row["name"])] = str(row.get("sql") or "")
        if not tables:
            return {
                "empty": True,
                "schema_version": 0,
                "has_revocations": False,
                "has_slabs": False,
                "has_storage_channels": False,
                "has_storage_channels_v2_tmp": False,
                "has_active_delivery_chunks": False,
                "has_active_delivery_chunks_v2_tmp": False,
                "storage_channels_v2": False,
                "active_delivery_v2": False,
                "is_complete_v2": False,
            }
        schema_version = 0
        if "system_meta" in tables:
            rc_v, out_v = self._exec_quiet_host(
                [
                    "npx",
                    "-y",
                    "wrangler",
                    "d1",
                    "execute",
                    db_name,
                    "--remote",
                    "--json",
                    "--command",
                    "SELECT schema_version FROM system_meta WHERE id = 1;",
                ],
                repo_dir,
                timeout=25,
            )
            if rc_v != 0 or "[" not in out_v:
                return None
            try:
                arr_v = extract_json_array_from_output(out_v)
                v_rows = arr_v[0].get("results") or []
                if v_rows and isinstance(v_rows[0], dict):
                    schema_version = int(v_rows[0].get("schema_version") or 0)
            except Exception:
                return None
        has_revocations = "device_revocations" in tables
        has_slabs = "slabs" in tables
        has_storage_channels = "storage_channels" in tables
        has_storage_channels_v2_tmp = "storage_channels_v2" in tables
        has_active_delivery_chunks = "active_delivery_chunks" in tables
        has_active_delivery_chunks_v2_tmp = "active_delivery_chunks_v2" in tables
        storage_channels_v2 = has_storage_channels and ("is_writable" in tables.get("storage_channels", "").lower())
        active_delivery_v2 = has_active_delivery_chunks and ("slab_id" in tables.get("active_delivery_chunks", "").lower())
        return {
            "empty": False,
            "schema_version": schema_version,
            "has_revocations": has_revocations,
            "has_slabs": has_slabs,
            "has_storage_channels": has_storage_channels,
            "has_storage_channels_v2_tmp": has_storage_channels_v2_tmp,
            "has_active_delivery_chunks": has_active_delivery_chunks,
            "has_active_delivery_chunks_v2_tmp": has_active_delivery_chunks_v2_tmp,
            "storage_channels_v2": storage_channels_v2,
            "active_delivery_v2": active_delivery_v2,
            "is_complete_v2": (
                schema_version >= 2
                and has_revocations
                and has_slabs
                and storage_channels_v2
                and active_delivery_v2
                and not has_storage_channels_v2_tmp
                and not has_active_delivery_chunks_v2_tmp
            ),
        }

    def _query_d1_single_int(self, repo_dir: str, db_name: str, sql: str) -> Optional[int]:
        """Executes a read-only COUNT query against remote D1 and returns the integer result or None on error."""
        rc, out = self._exec_quiet_host(
            ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql],
            repo_dir,
            timeout=25,
        )
        if rc != 0 or "[" not in out:
            return None
        try:
            arr = extract_json_array_from_output(out)
            rows = arr[0].get("results") or []
            if not rows or not isinstance(rows[0], dict) or "cnt" not in rows[0]:
                return None
            return int(rows[0]["cnt"])
        except Exception:
            return None

    def _query_d1_table_row_count(self, repo_dir: str, db_name: str, table_name: str) -> Optional[int]:
        """Returns exact row count for an allowlisted D1 migration table, or None if missing/unreachable."""
        allowed_tables = {
            "storage_channels",
            "storage_channels_v2",
            "active_delivery_chunks",
            "active_delivery_chunks_v2",
        }
        if table_name not in allowed_tables:
            raise ValueError(f"Unzulässiger Tabellenname für Zeilenprüfung: {table_name}")
        return self._query_d1_single_int(repo_dir, db_name, f"SELECT COUNT(1) AS cnt FROM {table_name};")

    def _query_d1_expected_v2_row_count(self, repo_dir: str, db_name: str, base_table: str) -> Optional[int]:
        """Computes the exact expected row count that must land in the *_v2 copy before any DROP TABLE."""
        if base_table == "storage_channels":
            return self._query_d1_table_row_count(repo_dir, db_name, "storage_channels")
        if base_table == "active_delivery_chunks":
            sql = (
                "SELECT COUNT(1) AS cnt FROM ("
                "SELECT DISTINCT user_hash, device_id, source_id || ':' || CAST(chunk_index AS TEXT) AS slab_id "
                "FROM active_delivery_chunks "
                "WHERE length(source_id) > 0 "
                "AND EXISTS (SELECT 1 FROM allowed_users u WHERE u.user_hash = active_delivery_chunks.user_hash)"
                ");"
            )
            return self._query_d1_single_int(repo_dir, db_name, sql)
        raise ValueError(f"Unzulässige Basistabelle für v2-Zeilenprüfung: {base_table}")

    def _exec_d1_sql_file_0600(
        self, repo_dir: str, db_name: str, statements: List[str], prefix: str = "teleport-d1-mig-"
    ) -> Tuple[int, str]:
        """Writes a consolidated Remote-D1 SQL script to a 0600 mkstemp file (no BEGIN/COMMIT) and executes it."""
        cleaned = [s.strip() for s in statements if s and s.strip()]
        if not cleaned:
            return 0, ""
        tmp_sql: Optional[Path] = None
        try:
            fd_sql, tmp_sql_str = tempfile.mkstemp(prefix=prefix, suffix=".sql", dir="/tmp")
            tmp_sql = Path(tmp_sql_str)
            try:
                os.fchmod(fd_sql, 0o600)
            except OSError:
                pass
            with os.fdopen(fd_sql, "w", encoding="utf-8") as fh:
                fh.write("\n".join(cleaned) + "\n")
            return self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={tmp_sql}"],
                repo_dir,
            )
        finally:
            if tmp_sql is not None:
                try:
                    tmp_sql.unlink(missing_ok=True)
                except Exception:
                    pass

    def _recover_or_rebuild_v2_table(
        self,
        repo_dir: str,
        db_name: str,
        base_table: str,
        tmp_table: str,
        rebuild_stmts: List[str],
        state: Dict[str, object],
        is_v2_key: str,
        has_base_key: str,
        has_tmp_key: str,
    ) -> Tuple[bool, str]:
        """Safely recovers or rebuilds a v2 table using *_v2 row verification and consolidated 0600 SQL files."""
        is_v2 = bool(state[is_v2_key])
        has_base = bool(state[has_base_key])
        has_tmp = bool(state[has_tmp_key])

        if has_base and is_v2 and not has_tmp:
            return True, ""

        # Case 1: Crash recovery — base_table was dropped earlier, surviving rows live in *_v2!
        if not has_base and has_tmp:
            tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if tmp_cnt is None:
                return False, (
                    f"Recovery abgebrochen: Zeilenanzahl in {tmp_table} konnte nicht geprüft werden — "
                    "keine destruktiven Änderungen ausgeführt."
                )
            self.append_log(
                f"Recovery erkannt: {base_table} fehlt, aber {tmp_table} enthält {tmp_cnt} Zeile(n) — "
                f"stelle {base_table} per RENAME wieder her…"
            )
            rc_r, _ = self._exec_d1_sql_file_0600(
                repo_dir,
                db_name,
                [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    f"ALTER TABLE {tmp_table} RENAME TO {base_table};",
                    "PRAGMA defer_foreign_keys = OFF;",
                ],
                prefix=f"teleport-recover-{base_table}-",
            )
            if rc_r != 0:
                return False, f"Recovery von {tmp_table} nach {base_table} fehlgeschlagen — siehe Details."
            recovered_cnt = self._query_d1_table_row_count(repo_dir, db_name, base_table)
            if recovered_cnt is None or recovered_cnt != tmp_cnt:
                return False, (
                    f"Recovery-Verifikation fehlgeschlagen: {base_table} enthält {recovered_cnt} "
                    f"statt {tmp_cnt} Zeilen."
                )
            self.append_log(f"Recovery abgeschlossen: {base_table} mit {recovered_cnt} Zeile(n) wiederhergestellt.")
            return True, ""

        # Case 2: Base table is already v2, but leftover *_v2 staging table exists.
        if has_base and is_v2 and has_tmp:
            tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if tmp_cnt is None:
                return False, (
                    f"Sicherheitsabbruch: Rest-Tabelle {tmp_table} konnte nicht geprüft werden — "
                    "Migration wird zum Schutz vor Datenverlust abgebrochen."
                )
            if tmp_cnt > 0:
                return False, (
                    f"Sicherheitsabbruch: {base_table} ist bereits auf v2, aber Rest-Tabelle {tmp_table} "
                    f"enthält noch {tmp_cnt} Zeile(n). Bitte vor dem Löschen manuell prüfen."
                )
            rc_c, _ = self._exec_d1_sql_file_0600(
                repo_dir,
                db_name,
                [f"DROP TABLE {tmp_table};"],
                prefix=f"teleport-cleanup-{tmp_table}-",
            )
            if rc_c != 0:
                return False, f"Leere Rest-Tabelle {tmp_table} konnte nicht entfernt werden."
            return True, ""

        if not has_base and not has_tmp:
            return False, (
                f"Sicherheitsabbruch: Weder {base_table} noch {tmp_table} existiert in der Datenbank — "
                "Migration 0002 wird abgebrochen."
            )

        # Case 3: Base table is v1 -> extract CREATE / INSERT / DROP / RENAME statements from migration 0002.
        create_stmt = ""
        insert_stmt = ""
        drop_base_stmt = ""
        rename_stmt = ""
        for stmt in rebuild_stmts:
            if re.match(rf"^\s*DROP\s+TABLE\s+IF\s+EXISTS\s+{re.escape(tmp_table)}\b", stmt, re.I):
                continue
            if re.match(rf"^\s*CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?{re.escape(tmp_table)}\b", stmt, re.I):
                create_stmt = stmt
            elif re.match(rf"^\s*INSERT\b.*\bINTO\s+{re.escape(tmp_table)}\b", stmt, re.I | re.S):
                insert_stmt = stmt
            elif re.match(rf"^\s*DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?{re.escape(base_table)}\b", stmt, re.I):
                drop_base_stmt = stmt
            elif re.match(
                rf"^\s*ALTER\s+TABLE\s+{re.escape(tmp_table)}\s+RENAME\s+TO\s+{re.escape(base_table)}\b",
                stmt,
                re.I,
            ):
                rename_stmt = stmt
        if not (create_stmt and insert_stmt and drop_base_stmt and rename_stmt):
            return False, f"Migrationsdatei unvollständig: Rebuild-Statements für {base_table} fehlen."

        expected_cnt = self._query_d1_expected_v2_row_count(repo_dir, db_name, base_table)
        if expected_cnt is None:
            return False, (
                f"Sicherheitsabbruch: Zeilenanzahl in {base_table} konnte vor dem Rebuild nicht ermittelt werden — "
                "Originaltabelle bleibt unverändert."
            )

        # Stage 1: Populate or recover *_v2 WITHOUT dropping base_table yet.
        min_required_cnt = expected_cnt
        if has_tmp:
            existing_tmp_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
            if existing_tmp_cnt is None:
                return False, (
                    f"Sicherheitsabbruch: Bestehende Kopie {tmp_table} konnte nicht geprüft werden — "
                    f"Originaltabelle {base_table} bleibt unverändert."
                )
            if existing_tmp_cnt > 0:
                min_required_cnt = max(expected_cnt, existing_tmp_cnt)
                self.append_log(
                    f"Recovery: {tmp_table} enthält bereits {existing_tmp_cnt} Zeile(n) — "
                    f"übernehme fehlende Einträge aus {base_table} per INSERT OR IGNORE statt {tmp_table} zu löschen."
                )
                merge_stmt = re.sub(
                    r"^\s*INSERT\s+(?:OR\s+(?:REPLACE|IGNORE|ABORT|FAIL|ROLLBACK)\s+)?INTO\b",
                    "INSERT OR IGNORE INTO",
                    insert_stmt,
                    count=1,
                    flags=re.I,
                )
                stage1_stmts = [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    merge_stmt,
                    "PRAGMA defer_foreign_keys = OFF;",
                ]
            else:
                stage1_stmts = [
                    "PRAGMA foreign_keys = ON;",
                    "PRAGMA defer_foreign_keys = ON;",
                    f"DROP TABLE {tmp_table};",
                    create_stmt,
                    insert_stmt,
                    "PRAGMA defer_foreign_keys = OFF;",
                ]
        else:
            stage1_stmts = [
                "PRAGMA foreign_keys = ON;",
                "PRAGMA defer_foreign_keys = ON;",
                create_stmt,
                insert_stmt,
                "PRAGMA defer_foreign_keys = OFF;",
            ]

        rc_copy, _ = self._exec_d1_sql_file_0600(
            repo_dir, db_name, stage1_stmts, prefix=f"teleport-stage-{base_table}-"
        )
        if rc_copy != 0:
            return False, (
                f"Erstellung/Zusammenführung der Kopie {tmp_table} fehlgeschlagen — "
                f"Originaltabelle {base_table} bleibt unverändert."
            )

        # Verified existence + row-count check on *_v2 BEFORE any DROP TABLE base_table!
        copied_cnt = self._query_d1_table_row_count(repo_dir, db_name, tmp_table)
        if copied_cnt is None:
            return False, (
                f"Sicherheitsabbruch vor DROP: Kopie {tmp_table} konnte nicht verifiziert werden — "
                f"Originaltabelle {base_table} bleibt unverändert."
            )
        if copied_cnt < min_required_cnt:
            return False, (
                f"Sicherheitsabbruch vor DROP: Kopie {tmp_table} enthält nur {copied_cnt} von "
                f"{min_required_cnt} erwarteten Zeilen — Originaltabelle {base_table} bleibt unverändert."
            )

        # Stage 2: Consolidated swap (DROP + RENAME in one 0600 temp-SQL file, never separate --command calls).
        rc_swap, _ = self._exec_d1_sql_file_0600(
            repo_dir,
            db_name,
            [
                "PRAGMA foreign_keys = ON;",
                "PRAGMA defer_foreign_keys = ON;",
                drop_base_stmt,
                rename_stmt,
                "PRAGMA defer_foreign_keys = OFF;",
            ],
            prefix=f"teleport-swap-{base_table}-",
        )
        if rc_swap != 0:
            return False, f"Tabellen-Tausch {tmp_table} -> {base_table} fehlgeschlagen — siehe Details."

        final_cnt = self._query_d1_table_row_count(repo_dir, db_name, base_table)
        if final_cnt is None or final_cnt < min_required_cnt:
            return False, (
                f"Nachprüfung nach Tabellen-Tausch fehlgeschlagen: {base_table} enthält {final_cnt} "
                f"statt mindestens {min_required_cnt} Zeilen."
            )
        self.append_log(f"Tabelle {base_table} sicher auf v2 umgestellt & verifiziert ({final_cnt} Zeile(n)).")
        return True, ""

    def _apply_d1_schema_v2_migration(self, repo_dir: str, db_name: str) -> Tuple[bool, str]:
        """Applies migration 0002 safely without blindly skipping on 'duplicate column name' or risking data loss."""
        state = self._query_d1_schema_v2_state(repo_dir, db_name)
        if state is None:
            msg = (
                "Datenbank-Schema-Status konnte nicht abgefragt werden (Timeout oder Wrangler-Fehler) — "
                "Migration 0002 wird zum Schutz vor Datenverlust abgebrochen."
            )
            self.append_log(f"Fehler: {msg}")
            return False, msg
        if state["empty"]:
            self.append_log("Hinweis: Neue, leere Datenbank erkannt — der Server legt alle Tabellen beim ersten Start automatisch an.")
            return True, ""
        if state["is_complete_v2"]:
            self.append_log(
                f"Hinweis: Datenbank ist bereits vollständig auf schema_version={state['schema_version']} (v2-Tabellen vorhanden) — Migration 0002 übersprungen."
            )
            return True, ""

        migration_rel = "migrations/0002_schema_v2_slabs_pq.sql"
        use_safe_fallback = bool(
            state["has_storage_channels_v2_tmp"]
            or state["has_active_delivery_chunks_v2_tmp"]
            or not state["has_storage_channels"]
            or not state["has_active_delivery_chunks"]
            or state["storage_channels_v2"]
            or state["active_delivery_v2"]
        )

        if not use_safe_fallback:
            rc_m, out_m = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", f"--file={migration_rel}"],
                repo_dir,
            )
            if rc_m == 0:
                post_fast_state = self._query_d1_schema_v2_state(repo_dir, db_name)
                if not post_fast_state or not post_fast_state["is_complete_v2"]:
                    msg = (
                        "Datenbank-Migration 0002 meldete Erfolg, aber die anschließende Schema-Verifikation "
                        "schlug fehl (schema_version < 2, v2-Tabellen unvollständig oder Abfrage-Fehler)."
                    )
                    self.append_log(f"Fehler: {msg}")
                    return False, msg
                self.append_log(
                    f"Datenbank-Migration 0002 erfolgreich angewendet & verifiziert "
                    f"(schema_version={post_fast_state['schema_version']})."
                )
                return True, ""

            if is_d1_daily_write_quota_output(out_m):
                return False, translate_teleport_cli_error(
                    out_m, "Datenbank-Migration wegen Cloudflare-Tageslimit pausiert."
                )
            low_m = out_m.lower()
            is_recoverable_partial = (
                "duplicate column name" in low_m
                or "storage_channels_v2 already exists" in low_m
                or "active_delivery_chunks_v2 already exists" in low_m
            )
            if not is_recoverable_partial:
                return False, translate_teleport_cli_error(
                    out_m, "Datenbank-Tabellen konnten nicht vorbereitet werden."
                )

            # Re-query live state before entering fallback; never assume flags on error/timeout.
            state = self._query_d1_schema_v2_state(repo_dir, db_name)
            if state is None:
                msg = (
                    "Datenbank-Schema-Status konnte vor dem Migrations-Fallback nicht erneut abgefragt werden "
                    "(Timeout oder Wrangler-Fehler) — Fallback wird zum Schutz vor Datenverlust abgebrochen."
                )
                self.append_log(f"Fehler: {msg}")
                return False, msg
            if state["is_complete_v2"]:
                self.append_log(
                    f"Hinweis: Datenbank ist bereits vollständig auf schema_version={state['schema_version']} — Fallback nicht nötig."
                )
                return True, ""

        # Partial v1->v2 or interrupted rebuild recovery: apply safely using verified *_v2 rebuilds & 0600 SQL files.
        migration_path = Path(repo_dir) / migration_rel
        if not migration_path.is_file():
            return False, f"Migrationsdatei fehlt: {migration_rel}"
        self.append_log(
            "Hinweis: Teilweise migrierte Datenbank oder offener Tabellen-Rebuild erkannt — "
            "führe Migration 0002 abgesichert mit Recovery & Zeilen-Verifikation aus…"
        )
        stmts = self._split_migration_sql_statements(migration_path.read_text(encoding="utf-8"))

        storage_re = re.compile(r"\bstorage_channels_v2\b|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?storage_channels\b", re.I)
        delivery_re = re.compile(
            r"\bactive_delivery_chunks_v2\b|\bDROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?active_delivery_chunks\b", re.I
        )
        add_col_re = re.compile(r"^\s*ALTER\s+TABLE\s+\S+\s+ADD\s+COLUMN\b", re.I)

        storage_rebuild_stmts: List[str] = []
        delivery_rebuild_stmts: List[str] = []
        plan: List[Tuple[str, object]] = []
        pending_batch: List[str] = []
        storage_slot_added = False
        delivery_slot_added = False

        def _flush_pending() -> None:
            if pending_batch:
                plan.append(("batch", list(pending_batch)))
                pending_batch.clear()

        for stmt in stmts:
            if re.match(r"^\s*PRAGMA\b", stmt, re.I):
                continue
            if storage_re.search(stmt):
                storage_rebuild_stmts.append(stmt)
                if not storage_slot_added:
                    _flush_pending()
                    plan.append(("rebuild_storage", None))
                    storage_slot_added = True
                continue
            if delivery_re.search(stmt):
                delivery_rebuild_stmts.append(stmt)
                if not delivery_slot_added:
                    _flush_pending()
                    plan.append(("rebuild_delivery", None))
                    delivery_slot_added = True
                continue
            if add_col_re.match(stmt):
                _flush_pending()
                plan.append(("add_col", stmt))
                continue
            pending_batch.append(stmt)
        _flush_pending()

        # Single read-only sqlite_master pre-check so already-present ADD COLUMN statements are skipped
        # in 1 second instead of firing 10-15 noisy remote "duplicate column name" calls (~3-4 minutes!).
        existing_cols_by_table: Dict[str, set] = {}
        add_col_tables = sorted(
            {
                parsed[0]
                for kind, payload in plan
                if kind == "add_col"
                for parsed in [parse_add_column_statement(str(payload))]
                if parsed is not None and re.fullmatch(r"[a-z_][a-z0-9_]*", parsed[0])
            }
        )
        if add_col_tables:
            in_list = ",".join(f"'{t}'" for t in add_col_tables)
            rc_cols, out_cols = self._exec_quiet_host(
                [
                    "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json",
                    "--command", f"SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name IN ({in_list});",
                ],
                repo_dir,
                timeout=25,
            )
            if rc_cols == 0 and "[" in out_cols:
                try:
                    arr_cols = extract_json_array_from_output(out_cols)
                    for row in (arr_cols[0].get("results") or []):
                        if isinstance(row, dict) and row.get("name"):
                            existing_cols_by_table[str(row["name"]).lower()] = extract_table_columns_from_create_sql(
                                str(row.get("sql") or "")
                            )
                except Exception:
                    existing_cols_by_table = {}

        skipped_existing_cols = 0
        for kind, payload in plan:
            if kind == "add_col":
                stmt_s = str(payload)
                parsed_col = parse_add_column_statement(stmt_s)
                if parsed_col is not None:
                    tbl_lc, col_lc = parsed_col
                    if col_lc in existing_cols_by_table.get(tbl_lc, set()):
                        skipped_existing_cols += 1
                        continue
                rc_s, out_s = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", stmt_s],
                    repo_dir,
                )
                if rc_s != 0:
                    if "duplicate column name" in out_s.lower():
                        skipped_existing_cols += 1
                        continue
                    return False, translate_teleport_cli_error(
                        out_s, "Datenbank-Migration fehlgeschlagen — siehe Details."
                    )
            elif kind == "batch":
                batch_stmts = list(payload) if isinstance(payload, list) else []
                rc_b, out_b = self._exec_d1_sql_file_0600(
                    repo_dir,
                    db_name,
                    ["PRAGMA foreign_keys = ON;", "PRAGMA defer_foreign_keys = ON;"]
                    + batch_stmts
                    + ["PRAGMA defer_foreign_keys = OFF;"],
                    prefix="teleport-mig-batch-",
                )
                if rc_b != 0:
                    return False, translate_teleport_cli_error(
                        out_b, "Datenbank-Migration fehlgeschlagen — siehe Details."
                    )
            elif kind == "rebuild_storage":
                ok_r, err_r = self._recover_or_rebuild_v2_table(
                    repo_dir=repo_dir,
                    db_name=db_name,
                    base_table="storage_channels",
                    tmp_table="storage_channels_v2",
                    rebuild_stmts=storage_rebuild_stmts,
                    state=state,
                    is_v2_key="storage_channels_v2",
                    has_base_key="has_storage_channels",
                    has_tmp_key="has_storage_channels_v2_tmp",
                )
                if not ok_r:
                    return False, err_r
            elif kind == "rebuild_delivery":
                ok_r, err_r = self._recover_or_rebuild_v2_table(
                    repo_dir=repo_dir,
                    db_name=db_name,
                    base_table="active_delivery_chunks",
                    tmp_table="active_delivery_chunks_v2",
                    rebuild_stmts=delivery_rebuild_stmts,
                    state=state,
                    is_v2_key="active_delivery_v2",
                    has_base_key="has_active_delivery_chunks",
                    has_tmp_key="has_active_delivery_chunks_v2_tmp",
                )
                if not ok_r:
                    return False, err_r

        if skipped_existing_cols > 0:
            self.append_log(
                f"Hinweis: {skipped_existing_cols} bereits vorhandene v2-Spalte(n) vorab erkannt & übersprungen."
            )
        post_state = self._query_d1_schema_v2_state(repo_dir, db_name)
        if not post_state or not post_state["is_complete_v2"]:
            return False, "Datenbank-Migration unvollständig (schema_version < 2 oder v2-Tabellen fehlen)."
        self.append_log(
            f"Datenbank-Migration 0002 idempotent abgeschlossen & verifiziert (schema_version={post_state['schema_version']})."
        )
        return True, ""
