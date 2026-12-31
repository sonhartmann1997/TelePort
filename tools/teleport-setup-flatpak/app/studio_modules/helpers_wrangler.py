"""TelePort Setup Studio — JSONC/TOML wrangler reader, atomic sync & app config loader."""

import json
import os
import re
import tempfile
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    import tomllib
except ImportError:  # pragma: no cover
    tomllib = None  # type: ignore[assignment]

from studio_modules.helpers_core import (
    CONFIG_DIR,
    CONFIG_FILE,
    DEFAULT_BACKUP_DIR,
    DEFAULT_CHUNKS_DIR,
    DEFAULT_STATE_FILE,
    DEFAULT_VAULT_DIR,
    _log_studio_warning,
    detect_default_repo_dir,
    ensure_private_dir_0700,
)
from studio_modules.helpers_channel_scan import (
    detect_android_apk_version,
    detect_github_repo_from_git,
    normalize_github_repo,
)

_JSONC_STRING_OR_TRAILING_COMMA_RE = re.compile(r'("(?:\\.|[^"\\])*")|,\s*([}\]])')


def strip_jsonc_comments(raw: str) -> str:
    """Strips // and /* */ comments and trailing commas from JSONC without touching string literals (e.g. https:// URLs)."""
    out: List[str] = []
    i = 0
    n = len(raw)
    in_string = False
    escaped = False
    while i < n:
        ch = raw[i]
        if in_string:
            out.append(ch)
            if escaped:
                escaped = False
            elif ch == "\\":
                escaped = True
            elif ch == '"':
                in_string = False
            i += 1
            continue
        if ch == '"':
            in_string = True
            out.append(ch)
            i += 1
            continue
        if ch == "/" and i + 1 < n:
            nxt = raw[i + 1]
            if nxt == "/":
                i += 2
                while i < n and raw[i] != "\n":
                    i += 1
                continue
            if nxt == "*":
                i += 2
                while i + 1 < n and not (raw[i] == "*" and raw[i + 1] == "/"):
                    if raw[i] == "\n":
                        out.append("\n")
                    i += 1
                i = min(n, i + 2)
                continue
        out.append(ch)
        i += 1
    no_comments = "".join(out)
    return _JSONC_STRING_OR_TRAILING_COMMA_RE.sub(
        lambda m: m.group(1) if m.group(1) is not None else m.group(2),
        no_comments,
    )


def read_project_settings(repo_dir: str) -> Dict[str, str]:
    info = {
        "db_name": "",
        "db_binding": "",
        "db_id": "",
        "worker_url": "",
        "allowed_origins": "",
        "environment": "production",
        "apk_version": detect_android_apk_version(repo_dir),
        "github_repo": detect_github_repo_from_git(repo_dir),
        "pairing_pow_difficulty": "16",
        "r2_snapshot_bucket": "",
        "r2_snapshot_public_url": "",
        "found": "",
    }
    has_json_env = False
    has_json_apk_ver = False
    has_json_gh_repo = False
    has_json_pow = False

    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        try:
            raw = fpath.read_text(encoding="utf-8")
            cleaned = strip_jsonc_comments(raw)
            data = json.loads(cleaned)
            if not isinstance(data, dict):
                raise ValueError(f"{fname} root JSON must be an object")
            info["found"] = fname
            d1_list = data.get("d1_databases") or []
            if isinstance(d1_list, list) and len(d1_list) > 0 and isinstance(d1_list[0], dict):
                info["db_name"] = str(d1_list[0].get("database_name") or "").strip()
                info["db_binding"] = str(d1_list[0].get("binding") or "DB").strip()
                info["db_id"] = str(d1_list[0].get("database_id") or "").strip()
            r2_list = data.get("r2_buckets") or []
            if isinstance(r2_list, list) and len(r2_list) > 0 and isinstance(r2_list[0], dict):
                bname = str(r2_list[0].get("bucket_name") or "").strip()
                if bname:
                    info["r2_snapshot_bucket"] = bname
            vars_obj = data.get("vars") or {}
            if isinstance(vars_obj, dict):
                w_url = str(vars_obj.get("WEBAPP_URL") or vars_obj.get("WEBHOOK_URL") or "").strip().rstrip("/")
                if w_url:
                    info["worker_url"] = w_url
                if vars_obj.get("ALLOWED_ORIGINS"):
                    info["allowed_origins"] = str(vars_obj["ALLOWED_ORIGINS"]).strip()
                if vars_obj.get("ENVIRONMENT"):
                    info["environment"] = str(vars_obj["ENVIRONMENT"]).strip()
                    has_json_env = True
                apk_v = str(vars_obj.get("APK_VERSION") or vars_obj.get("APP_LATEST_VERSION") or "").strip()
                if apk_v:
                    info["apk_version"] = apk_v
                    has_json_apk_ver = True
                if vars_obj.get("APK_GITHUB_REPO"):
                    info["github_repo"] = str(vars_obj["APK_GITHUB_REPO"]).strip()
                    has_json_gh_repo = True
                if vars_obj.get("PAIRING_POW_DIFFICULTY") is not None:
                    info["pairing_pow_difficulty"] = str(vars_obj["PAIRING_POW_DIFFICULTY"]).strip()
                    has_json_pow = True
                if vars_obj.get("R2_SNAPSHOT_BUCKET"):
                    info["r2_snapshot_bucket"] = str(vars_obj["R2_SNAPSHOT_BUCKET"]).strip()
                if vars_obj.get("R2_SNAPSHOT_PUBLIC_URL"):
                    info["r2_snapshot_public_url"] = str(vars_obj["R2_SNAPSHOT_PUBLIC_URL"]).strip().rstrip("/")
            break
        except Exception as exc:
            _log_studio_warning(f"read_project_settings: Fehler beim Parsen von {fpath}: {exc}")

    # Also support wrangler.toml (database_name, WEBAPP_URL/WEBHOOK_URL, APK_GITHUB_REPO, APP_LATEST_VERSION & R2 fields)
    toml_path = Path(repo_dir) / "wrangler.toml"
    if toml_path.is_file():
        try:
            raw_toml = toml_path.read_text(encoding="utf-8")
            if not info["found"]:
                info["found"] = "wrangler.toml"
            toml_data: Optional[dict] = None
            if tomllib is not None:
                try:
                    parsed_toml = tomllib.loads(raw_toml)
                    if isinstance(parsed_toml, dict):
                        toml_data = parsed_toml
                except Exception:
                    toml_data = None

            def _toml_regex_str(key_pattern: str) -> str:
                m = re.search(rf'^\s*(?:{key_pattern})\s*=\s*(?:"([^"]*)"|\'([^\']*)\')', raw_toml, flags=re.M)
                if not m:
                    return ""
                return (m.group(1) if m.group(1) is not None else (m.group(2) or "")).strip()

            toml_vars: Dict[str, Any] = {}
            if isinstance(toml_data, dict):
                d1_list = toml_data.get("d1_databases") or []
                if isinstance(d1_list, list) and len(d1_list) > 0 and isinstance(d1_list[0], dict):
                    if not info["db_name"]:
                        info["db_name"] = str(d1_list[0].get("database_name") or "").strip()
                    if not info["db_binding"]:
                        info["db_binding"] = str(d1_list[0].get("binding") or "DB").strip()
                    if not info["db_id"]:
                        info["db_id"] = str(d1_list[0].get("database_id") or "").strip()
                r2_list = toml_data.get("r2_buckets") or []
                if isinstance(r2_list, list) and len(r2_list) > 0 and isinstance(r2_list[0], dict):
                    bname = str(r2_list[0].get("bucket_name") or "").strip()
                    if bname and not info["r2_snapshot_bucket"]:
                        info["r2_snapshot_bucket"] = bname
                if isinstance(toml_data.get("vars"), dict):
                    toml_vars = toml_data["vars"]

            if not info["db_name"]:
                db_re = _toml_regex_str("database_name")
                if db_re:
                    info["db_name"] = db_re
            if not info["db_binding"] and info["db_name"]:
                info["db_binding"] = _toml_regex_str("binding") or "DB"
            if not info["db_id"]:
                db_id_re = _toml_regex_str("database_id")
                if db_id_re:
                    info["db_id"] = db_id_re

            def _toml_var_val(*keys: str) -> str:
                for k in keys:
                    if k in toml_vars and toml_vars[k] is not None:
                        val = str(toml_vars[k]).strip()
                        if val:
                            return val
                for k in keys:
                    val = _toml_regex_str(re.escape(k))
                    if val:
                        return val
                return ""

            if not info["worker_url"]:
                w_url = _toml_var_val("WEBAPP_URL", "WEBHOOK_URL").rstrip("/")
                if w_url:
                    info["worker_url"] = w_url
            if not info["allowed_origins"]:
                ao = _toml_var_val("ALLOWED_ORIGINS")
                if ao:
                    info["allowed_origins"] = ao
            if not has_json_env:
                env_val = _toml_var_val("ENVIRONMENT")
                if env_val:
                    info["environment"] = env_val
            if not has_json_pow:
                pow_val = _toml_var_val("PAIRING_POW_DIFFICULTY")
                if not pow_val:
                    m_pow = re.search(r'^\s*PAIRING_POW_DIFFICULTY\s*=\s*(\d+)', raw_toml, flags=re.M)
                    if m_pow:
                        pow_val = m_pow.group(1).strip()
                if pow_val:
                    info["pairing_pow_difficulty"] = pow_val
            if not has_json_gh_repo:
                gh_val = _toml_var_val("APK_GITHUB_REPO")
                if gh_val:
                    info["github_repo"] = gh_val
            if not has_json_apk_ver:
                apk_val = _toml_var_val("APP_LATEST_VERSION", "APK_VERSION")
                if apk_val:
                    info["apk_version"] = apk_val
            if not info["r2_snapshot_public_url"]:
                r2_url = _toml_var_val("R2_SNAPSHOT_PUBLIC_URL").rstrip("/")
                if r2_url:
                    info["r2_snapshot_public_url"] = r2_url
            if not info["r2_snapshot_bucket"]:
                r2_bkt = _toml_var_val("R2_SNAPSHOT_BUCKET") or _toml_regex_str("bucket_name")
                if r2_bkt:
                    info["r2_snapshot_bucket"] = r2_bkt
        except Exception as exc:
            _log_studio_warning(f"read_project_settings: Fehler beim Lesen von {toml_path}: {exc}")

    if not info["allowed_origins"] and info["worker_url"]:
        info["allowed_origins"] = info["worker_url"]
    return info


def _atomic_write_text_preserve_mode(fpath: Path, content: str) -> None:
    mode = None
    try:
        mode = stat.S_IMODE(fpath.stat().st_mode)
    except OSError:
        pass
    fd, tmp_name = tempfile.mkstemp(prefix=f".{fpath.name}.tmp.", dir=str(fpath.parent))
    try:
        if mode is not None:
            os.fchmod(fd, mode)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fd = -1
            fh.write(content)
        os.replace(tmp_name, str(fpath))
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


def _find_jsonc_object_block(raw: str, key: str) -> Optional[Tuple[int, int]]:
    """Finds the brace-balanced (open_brace_idx, close_brace_idx) for a top-level JSONC object property."""
    n = len(raw)
    i = 0
    depth = 0
    target_literal = json.dumps(str(key))

    def _skip_ws_and_comments(pos: int) -> int:
        while pos < n:
            ch = raw[pos]
            if ch in " \t\r\n":
                pos += 1
            elif ch == "/" and pos + 1 < n and raw[pos + 1] == "/":
                pos += 2
                while pos < n and raw[pos] != "\n":
                    pos += 1
            elif ch == "/" and pos + 1 < n and raw[pos + 1] == "*":
                pos += 2
                while pos + 1 < n and not (raw[pos] == "*" and raw[pos + 1] == "/"):
                    pos += 1
                pos = min(n, pos + 2)
            else:
                break
        return pos

    def _scan_string_end(pos: int) -> int:
        pos += 1
        esc = False
        while pos < n:
            ch = raw[pos]
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                return pos + 1
            pos += 1
        return n

    while i < n:
        i = _skip_ws_and_comments(i)
        if i >= n:
            break
        ch = raw[i]
        if ch == '"':
            end_s = _scan_string_end(i)
            if depth == 1 and raw[i:end_s] == target_literal:
                j = _skip_ws_and_comments(end_s)
                if j < n and raw[j] == ":":
                    k = _skip_ws_and_comments(j + 1)
                    if k < n and raw[k] == "{":
                        open_idx = k
                        sub_depth = 1
                        p = k + 1
                        while p < n and sub_depth > 0:
                            p = _skip_ws_and_comments(p)
                            if p >= n:
                                break
                            c2 = raw[p]
                            if c2 == '"':
                                p = _scan_string_end(p)
                            elif c2 == "{":
                                sub_depth += 1
                                p += 1
                            elif c2 == "}":
                                sub_depth -= 1
                                if sub_depth == 0:
                                    return (open_idx, p)
                                p += 1
                            else:
                                p += 1
                        return None
            i = end_s
        elif ch == "{":
            depth += 1
            i += 1
        elif ch == "}":
            depth = max(0, depth - 1)
            i += 1
        else:
            i += 1
    return None


def _insert_entries_into_jsonc_object_inner(inner: str, entries: List[str]) -> str:
    """Inserts JSONC key-value lines into an object interior while respecting comments, strings, and commas."""
    n = len(inner)
    i = 0
    last_code_idx = -1
    while i < n:
        ch = inner[i]
        if ch in " \t\r\n":
            i += 1
        elif ch == "/" and i + 1 < n and inner[i + 1] == "/":
            i += 2
            while i < n and inner[i] != "\n":
                i += 1
        elif ch == "/" and i + 1 < n and inner[i + 1] == "*":
            i += 2
            while i + 1 < n and not (inner[i] == "*" and inner[i + 1] == "/"):
                i += 1
            i = min(n, i + 2)
        elif ch == '"':
            i += 1
            esc = False
            while i < n:
                c2 = inner[i]
                if esc:
                    esc = False
                elif c2 == "\\":
                    esc = True
                elif c2 == '"':
                    last_code_idx = i
                    i += 1
                    break
                i += 1
        else:
            last_code_idx = i
            i += 1

    if last_code_idx < 0:
        return "\n" + ",\n".join(entries) + "\n  "

    prefix = inner
    if inner[last_code_idx] != ",":
        prefix = inner[: last_code_idx + 1] + "," + inner[last_code_idx + 1 :]
    prefix = prefix.rstrip()
    return f"{prefix}\n" + ",\n".join(entries) + "\n  "


def sync_wrangler_vars(repo_dir: str, vars_map: Dict[str, str]) -> bool:
    """Safely updates or inserts public keys inside the brace-balanced 'vars' block of wrangler.jsonc."""
    if not vars_map:
        return False
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = raw
        vars_span = _find_jsonc_object_block(updated, "vars")
        if vars_span is not None:
            open_idx, close_idx = vars_span
            inner = updated[open_idx + 1 : close_idx]
            missing_entries: List[str] = []
            for k, v in vars_map.items():
                key_json = json.dumps(str(k))
                escaped_val = json.dumps(str(v))
                pattern = re.compile(rf'({re.escape(key_json)}\s*:\s*)"(?:\\.|[^"\\])*"')
                if pattern.search(inner):
                    inner = pattern.sub(lambda m, ev=escaped_val: m.group(1) + ev, inner, count=1)
                else:
                    missing_entries.append(f"    {key_json}: {escaped_val}")
            if missing_entries:
                inner = _insert_entries_into_jsonc_object_inner(inner, missing_entries)
            updated = updated[: open_idx + 1] + inner + updated[close_idx:]
        else:
            # No "vars" block yet: insert a new "vars" object before the closing root brace.
            root_close = updated.rfind("}")
            if root_close > 0:
                entries = [f"    {json.dumps(str(k))}: {json.dumps(str(v))}" for k, v in vars_map.items()]
                vars_entry = '  "vars": {\n' + ",\n".join(entries) + "\n  }"
                root_open = updated.find("{")
                if root_open >= 0 and root_open < root_close:
                    new_inner = _insert_entries_into_jsonc_object_inner(updated[root_open + 1 : root_close], [vars_entry])
                    updated = updated[: root_open + 1] + new_inner.rstrip() + "\n" + updated[root_close:]
        if updated != raw:
            _atomic_write_text_preserve_mode(fpath, updated)
            return True
    return False


def sync_wrangler_d1_id(repo_dir: str, db_name: str, uuid: str) -> bool:
    """Automatically updates database_name & database_id inside wrangler.jsonc atomically."""
    name_json = json.dumps(str(db_name))
    uuid_json = json.dumps(str(uuid))
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = re.sub(
            r'("database_name"\s*:\s*)"(?:\\.|[^"\\])*"',
            lambda m: m.group(1) + name_json,
            raw,
            count=1,
        )
        updated = re.sub(
            r'("database_id"\s*:\s*)"(?:\\.|[^"\\])*"',
            lambda m: m.group(1) + uuid_json,
            updated,
            count=1,
        )
        if updated != raw:
            _atomic_write_text_preserve_mode(fpath, updated)
            return True
    return False


def extract_kv_namespace_id_from_output(out: str, binding: str = "MOVIE_SAVED") -> Optional[str]:
    """Extracts a Cloudflare KV namespace ID from `wrangler kv namespace list` or `create` output."""
    text = strip_ansi_escapes(out or "").strip()
    if not text:
        return None
    target_low = str(binding or "MOVIE_SAVED").strip().lower()
    if "[" in text:
        try:
            arr = extract_json_array_from_output(text)
            for item in arr:
                if not isinstance(item, dict):
                    continue
                title = str(item.get("title") or "").strip().lower()
                kv_id = str(item.get("id") or "").strip()
                if kv_id and re.fullmatch(r"[0-9a-f]{32}", kv_id, re.I):
                    if title == target_low or title.endswith(f"-{target_low}") or title.endswith(f"_{target_low}") or target_low in title:
                        return kv_id
        except Exception:
            pass
    m_id = re.search(r'"id"\s*:\s*"([0-9a-f]{32})"', text, re.IGNORECASE)
    if m_id:
        return m_id.group(1)
    m_toml = re.search(r'\bid\s*=\s*"([0-9a-f]{32})"', text, re.IGNORECASE)
    if m_toml:
        return m_toml.group(1)
    return None


def sync_wrangler_kv_id(repo_dir: str, binding: str, kv_id: str) -> bool:
    """Atomically updates the KV namespace id for a given binding inside wrangler.jsonc/wrangler.json."""
    clean_binding = str(binding or "").strip()
    clean_id = str(kv_id or "").strip()
    if not clean_binding or not re.fullmatch(r"[0-9a-f]{32}", clean_id, re.I):
        return False
    id_json = json.dumps(clean_id)
    binding_json = re.escape(json.dumps(clean_binding))
    pat = re.compile(
        rf'("binding"\s*:\s*{binding_json}[^{{}}]*?"id"\s*:\s*)"(?:\\.|[^"\\])*"',
        re.DOTALL,
    )
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = pat.sub(lambda m: m.group(1) + id_json, raw, count=1)
        if updated != raw:
            _atomic_write_text_preserve_mode(fpath, updated)
            return True
    return False


def sync_wrangler_github_apk_vars(repo_dir: str, github_repo: str) -> bool:
    """Automatically sets APK_GITHUB_REPO & APK_DOWNLOAD_URL inside the brace-balanced 'vars' block of wrangler.jsonc."""
    clean = normalize_github_repo(github_repo)
    if not is_valid_github_repo(clean):
        return False
    dl_url = f"https://github.com/{clean}/releases/download/latest-apk/TelePort-Universal.apk"
    return sync_wrangler_vars(
        repo_dir,
        {
            "APK_GITHUB_REPO": clean,
            "APK_DOWNLOAD_URL": dl_url,
        },
    )


def load_config() -> Dict[str, Any]:
    repo_default = detect_default_repo_dir()
    proj = read_project_settings(repo_default)
    worker_default = proj["worker_url"] or ""
    defaults: Dict[str, Any] = {
        "repo_dir": repo_default,
        "vault_dir": str(DEFAULT_VAULT_DIR),
        "backup_dir": str(DEFAULT_BACKUP_DIR),
        "chunks_dir": str(DEFAULT_CHUNKS_DIR),
        "state_file": str(DEFAULT_STATE_FILE),
        "import_input_file": "",
        "db_name": proj["db_name"] or "teleport-db",
        "worker_url": worker_default,
        "allowed_origins": proj["allowed_origins"] or worker_default,
        "environment": proj["environment"] or "production",
        "apk_version": proj["apk_version"] or "1.0.0",
        "github_repo": proj["github_repo"] or "",
        "pairing_pow_difficulty": proj["pairing_pow_difficulty"] or "16",
        "expert_mode": False,
        # Non-secret IDs & usernames persisted for Auto-Fill (NEVER secrets/tokens!)
        "admin_ids": "",
        "bot_username": "",
        "tdlib_api_id": "",
        "rapidapi_host": "movie-trailers-now.p.rapidapi.com",
        "storage_channel_ids": "",
        "source_group_chat_id": "",
        "harvest_cache_chat_id": "",
        "beacon_chat_id": "",
        "delivery_bot_usernames": "",
        "hydra_standby_urls": "",
        "r2_snapshot_bucket": proj.get("r2_snapshot_bucket", ""),
        "r2_snapshot_public_url": proj.get("r2_snapshot_public_url", ""),
        "lan_beam_port": "",
        "color_scheme": "system",
        "window_width": 1020,
        "window_height": 740,
        "window_maximized": False,
    }
    try:
        if CONFIG_FILE.is_file():
            loaded = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                for k, v in loaded.items():
                    if isinstance(v, bool):
                        defaults[k] = v
                    elif isinstance(v, int):
                        defaults[k] = v
                    elif isinstance(v, str):
                        if k == "expert_mode":
                            defaults[k] = v.strip().lower() in ("1", "true", "yes", "on")
                        else:
                            defaults[k] = v
    except Exception:
        pass

    # Only fall back to repo_default if saved repo_dir is empty or lacks package.json.
    # Never silently override a deliberately chosen non-git TelePort directory (warn in UI instead).
    saved_repo_str = str(defaults.get("repo_dir") or "").strip()
    saved_repo = Path(saved_repo_str) if saved_repo_str else Path("")
    default_repo_path = Path(repo_default)
    if not saved_repo_str or not (saved_repo / "package.json").is_file():
        if not saved_repo_str or (default_repo_path / "package.json").is_file():
            defaults["repo_dir"] = repo_default

    # Fill empty R2 snapshot settings from wrangler.jsonc/wrangler.toml even when config.json already exists
    active_repo_str = str(defaults.get("repo_dir") or "").strip()
    eff_proj = proj if active_repo_str == repo_default else read_project_settings(active_repo_str)
    if not str(defaults.get("r2_snapshot_bucket") or "").strip() and eff_proj.get("r2_snapshot_bucket"):
        defaults["r2_snapshot_bucket"] = eff_proj["r2_snapshot_bucket"]
    if not str(defaults.get("r2_snapshot_public_url") or "").strip() and eff_proj.get("r2_snapshot_public_url"):
        defaults["r2_snapshot_public_url"] = eff_proj["r2_snapshot_public_url"]

    # Auto-heal stale legacy predictable /tmp/teleport-import/chunks default to private 0700 state dir
    saved_chunks = str(defaults.get("chunks_dir", "")).strip()
    if not saved_chunks or saved_chunks.rstrip("/") == "/tmp/teleport-import/chunks":
        defaults["chunks_dir"] = str(DEFAULT_CHUNKS_DIR)

    return defaults


def save_config(cfg: Dict[str, Any]) -> None:
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(CONFIG_DIR, 0o700)
        except OSError:
            pass
        _atomic_write_json_0600(CONFIG_FILE, cfg)
    except Exception:
        pass
