"""TelePort Setup Studio — Core helpers: constants, 0600 vault/contacts, QR encoder, channel scanner, wrangler & config."""

import base64
import contextlib
import hashlib
import hmac
import ipaddress
import json
import os
import re
import shlex
import socket
import stat
import subprocess
import sys
import tempfile
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterable, Iterator, List, Optional, Tuple

try:
    import tomllib
except ImportError:  # pragma: no cover
    tomllib = None  # type: ignore[assignment]

APP_ID = "io.teleport.SetupStudio"
APP_NAME = "TelePort Setup Studio"
IN_FLATPAK = os.path.exists("/.flatpak-info")

HOME = Path.home()
CONFIG_DIR = HOME / ".config" / "teleport-setup-studio"
CONFIG_FILE = CONFIG_DIR / "config.json"
DEFAULT_VAULT_DIR = HOME / ".local" / "share" / "teleport-setup" / "vault"
DEFAULT_BACKUP_DIR = HOME / ".local" / "share" / "teleport-setup" / "backups"
DEFAULT_STATE_FILE = HOME / ".local" / "share" / "teleport-setup" / "import-state.json"
DEFAULT_OFFLINE_VAULT_DIR = HOME / ".local" / "share" / "teleport-setup" / "offline_vault"
OFFLINE_MIN_FREE_BYTES = 1024 * 1024 * 1024
STUDIO_LOG_FILE = HOME / ".local" / "share" / "teleport-setup" / "studio.log"


def _default_import_base_dir() -> Path:
    """Returns the user-private teleport-import base dir shared between host CLI and Flatpak.

    Flatpak overrides XDG_STATE_HOME to ~/.var/app/<app-id>/.local/state, which would diverge
    from host scripts invoked via `flatpak-spawn --host`. Because the manifest grants
    `--filesystem=home`, ~/.local/state/teleport-import matches identically across both contexts.
    """
    if not IN_FLATPAK:
        xdg = os.environ.get("XDG_STATE_HOME", "").strip()
        if xdg and "\x00" not in xdg and os.path.isabs(xdg):
            return Path(xdg) / "teleport-import"
    return HOME / ".local" / "state" / "teleport-import"


DEFAULT_IMPORT_BASE_DIR = _default_import_base_dir()
DEFAULT_CHUNKS_DIR = DEFAULT_IMPORT_BASE_DIR / "chunks"
LOCAL_GH_BIN = str(HOME / ".local" / "bin" / "gh")


def _is_same_or_child_path(candidate: Path, base: Path) -> bool:
    try:
        candidate.relative_to(base)
        return True
    except ValueError:
        return False


def ensure_private_dir_0700(
    target_dir: "Path | str",
    label: str = "dir",
    *,
    enforce_mode_0700: bool = True,
    create_if_missing: bool = True,
    skip_chmod_if_home: bool = False,
) -> Path:
    """Validates a target directory via os.lstat (no symlinks, current-user owner, mode 0700)."""
    resolved = Path(os.path.abspath(str(target_dir)))
    current_uid = os.getuid() if hasattr(os, "getuid") else None
    base_dir = Path(os.path.abspath(str(_default_import_base_dir())))
    is_home_dir = resolved == Path(os.path.abspath(str(HOME)))

    if resolved != base_dir and _is_same_or_child_path(resolved, base_dir):
        ensure_private_dir_0700(
            base_dir,
            "importBaseDir",
            enforce_mode_0700=enforce_mode_0700,
            create_if_missing=create_if_missing,
        )

    exists = False
    try:
        st = os.lstat(str(resolved))
        if stat.S_ISLNK(st.st_mode):
            raise PermissionError(f"PRIVATE_DIR_SYMLINK_FORBIDDEN ({label}): '{resolved}' must not be a symlink")
        if not stat.S_ISDIR(st.st_mode):
            raise NotADirectoryError(f"PRIVATE_DIR_NOT_A_DIRECTORY ({label}): '{resolved}' must be a directory")
        if current_uid is not None and st.st_uid != current_uid:
            raise PermissionError(
                f"PRIVATE_DIR_WRONG_OWNER ({label}): '{resolved}' is owned by uid {st.st_uid}, expected {current_uid}"
            )
        exists = True
    except FileNotFoundError:
        pass

    dir_flags = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0)

    def _verify_and_chmod(path_obj: Path, allow_skip_chmod: bool = False) -> None:
        fd = -1
        try:
            fd = os.open(str(path_obj), dir_flags)
            fst = os.fstat(fd)
            if not stat.S_ISDIR(fst.st_mode):
                raise NotADirectoryError(f"PRIVATE_DIR_NOT_A_DIRECTORY ({label}): '{path_obj}' must be a directory")
            if current_uid is not None and fst.st_uid != current_uid:
                raise PermissionError(
                    f"PRIVATE_DIR_WRONG_OWNER ({label}): '{path_obj}' is owned by uid {fst.st_uid}, expected {current_uid}"
                )
            if enforce_mode_0700 and not (allow_skip_chmod and is_home_dir) and stat.S_IMODE(fst.st_mode) != 0o700:
                os.fchmod(fd, 0o700)
        except OSError as exc:
            if exc.errno == getattr(os, "ELOOP", 40) or exc.errno == 40:
                raise PermissionError(
                    f"PRIVATE_DIR_SYMLINK_FORBIDDEN ({label}): '{path_obj}' must not be a symlink"
                ) from exc
            raise
        finally:
            if fd >= 0:
                os.close(fd)

    if not exists:
        if not create_if_missing:
            raise FileNotFoundError(f"PRIVATE_DIR_NOT_FOUND ({label}): '{resolved}'")
        missing: List[Path] = []
        cursor = resolved
        while True:
            missing.append(cursor)
            parent = cursor.parent
            if parent == cursor:
                break
            try:
                os.lstat(str(parent))
                break
            except FileNotFoundError:
                cursor = parent
        for seg in reversed(missing):
            try:
                os.mkdir(str(seg), 0o700)
            except FileExistsError:
                pass
            _verify_and_chmod(seg, allow_skip_chmod=False)
        return resolved

    _verify_and_chmod(resolved, allow_skip_chmod=skip_chmod_if_home)
    return resolved

FORBIDDEN_VAULT_CF_KEYS = {
    "ADMIN_ED25519_PRIVATE_KEY",
    "LIVE_APP_KEY",
    "APP_KEY",
    "USER_PSK",
    "DEVICE_PSK",
    "USER_PRIVATE_KEY",
}

# Non-secret fields whose leading source of truth is config.json; intentionally clearing them
# must also remove stale copies from cloudflare-worker-secrets.json so they do not jump back.
NON_SECRET_CONFIG_VAULT_KEYS: Dict[str, str] = {
    "ADMIN_IDS": "admin_ids",
    "BOT_USERNAME": "bot_username",
    "RAPIDAPI_TRAILERS_HOST": "rapidapi_host",
    "TDLIB_API_ID": "tdlib_api_id",
    "STORAGE_CHANNEL_IDS": "storage_channel_ids",
    "SOURCE_GROUP_CHAT_ID": "source_group_chat_id",
    "HARVEST_CACHE_CHAT_ID": "harvest_cache_chat_id",
    "BEACON_CHAT_ID": "beacon_chat_id",
    "DELIVERY_BOT_USERNAMES": "delivery_bot_usernames",
}

_LOG_REDACT_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"(#(?:inv|card|tp_invite)=)[A-Za-z0-9._%-]{8,}"), r"\1[REDACTED]"),
    (re.compile(r"\bTPKEY1(?::|%3[Aa])[A-Za-z0-9._%-]{8,}", re.IGNORECASE), "TPKEY1:[REDACTED]"),
    (re.compile(r"\bTPSHAMIR1\.[A-Za-z0-9._-]+", re.IGNORECASE), "TPSHAMIR1.[REDACTED]"),
    (re.compile(r"\btpgp_[A-Za-z0-9_-]{8,}"), "tpgp_[REDACTED]"),
    (re.compile(r"([?&](?:api_key|apikey|token|access_token|secret|auth|sig|invite|botToken)=)[^&\s\"']+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{12,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(?i)(?<=bot)\d{6,12}:[A-Za-z0-9_-]{25,}\b|(?<![A-Za-z0-9])\d{6,12}:[A-Za-z0-9_-]{25,}\b"), "[TG_BOT_TOKEN_REDACTED]"),
    (
        re.compile(
            r'("(?:claim_token|magic_link|copyable_code|pass_token|user_psk|live_app_key|api_hash|private_key|admin_priv_key|admin_escrow_x25519_priv|session_token|tpkey_code|fallback_code16|qr_fragment_url|pwa_invite_link|whatsapp_share_text|telegram_share_text|bot_token|auth_bot_token|delivery_bot_tokens|tmdb_bearer_token|tmdb_api_key|omdb_api_key|kinocheck_api_key|rapidapi_trailers_key|telegraph_access_token|tdlib_api_hash|health_secret|user_id_pepper|user_hash_pepper|webhook_secret)"\s*:\s*")((?:\\.|[^"\\])*)(")',
            re.IGNORECASE,
        ),
        r"\1[REDACTED]\3",
    ),
]


_STUDIO_LOG_LOCK = threading.Lock()
_VAULT_JSON_STORE_LOCK = threading.Lock()


def _atomic_write_json_0600(target_path: Path, payload: object) -> None:
    """Atomically writes JSON using mkstemp (O_EXCL|O_NOFOLLOW semantics) + fchmod(0600) + os.replace."""
    parent = target_path.parent
    parent.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(parent, 0o700)
    except OSError:
        pass
    fd, tmp_name = tempfile.mkstemp(prefix=f".{target_path.name}.tmp.", dir=str(parent))
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fd = -1
            fh.write(json.dumps(payload, indent=2) + "\n")
        os.replace(tmp_name, str(target_path))
        try:
            os.chmod(str(target_path), 0o600)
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


def _load_json_dict_strict(p: Path) -> Optional[dict]:
    """Returns {} if missing, parsed dict if valid, or None if existing file is unreadable/corrupt."""
    if not p.is_file():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return raw
    except Exception:
        pass
    return None


def redact_sensitive_log_text(text: str) -> str:
    """Masks tokens, invite secrets, and key material before writing to studio.log or UI logs."""
    out = str(text or "")
    for pat, repl in _LOG_REDACT_PATTERNS:
        out = pat.sub(repl, out)
    return out


def load_vault_secrets_0600(vault_dir: str) -> Dict[str, str]:
    """Reads locally saved Cloudflare Worker secrets/tokens from the 0600 vault file."""
    p = Path(vault_dir) / "cloudflare-worker-secrets.json"
    raw = _load_json_dict_strict(p)
    if not raw:
        return {}
    return {str(k).strip(): str(v).strip() for k, v in raw.items() if isinstance(v, str) and v.strip()}


def save_vault_secrets_0600(
    vault_dir: str,
    updates: Dict[str, str],
    *,
    remove_empty_keys: Optional[Iterable[str]] = None,
) -> bool:
    """Merges user fields atomically via mkstemp (chmod 0600) into cloudflare-worker-secrets.json.

    Secret keys ignore empty strings to prevent accidental wipes, while deliberately cleared
    non-secret config keys (or keys listed in remove_empty_keys) are removed so config.json
    remains the leading source of truth across restarts.
    """
    try:
        with _VAULT_JSON_STORE_LOCK:
            vdir = Path(vault_dir)
            vdir.mkdir(parents=True, exist_ok=True)
            os.chmod(vdir, 0o700)
            p = vdir / "cloudflare-worker-secrets.json"
            raw_existing = _load_json_dict_strict(p)
            if raw_existing is None:
                # Fail closed: never wipe an existing unreadable/corrupt secrets file!
                return False
            existing = {
                str(k).strip(): str(v).strip()
                for k, v in raw_existing.items()
                if isinstance(v, str) and v.strip()
            }
            removable = {str(k).strip() for k in (remove_empty_keys or ()) if str(k).strip()}
            changed = False
            for k, v in updates.items():
                clean_k = str(k).strip()
                clean_v = str(v).strip()
                if not clean_k or clean_k in FORBIDDEN_VAULT_CF_KEYS:
                    continue
                if not clean_v:
                    if (clean_k in NON_SECRET_CONFIG_VAULT_KEYS or clean_k in removable) and clean_k in existing:
                        del existing[clean_k]
                        changed = True
                    continue
                if existing.get(clean_k) != clean_v:
                    existing[clean_k] = clean_v
                    changed = True
            for rem_k in removable:
                if rem_k not in FORBIDDEN_VAULT_CF_KEYS and rem_k not in updates and rem_k in existing:
                    del existing[rem_k]
                    changed = True
            if not changed and (p.is_file() or not existing):
                return False
            _atomic_write_json_0600(p, existing)
            return True
    except Exception:
        return False


def compute_user_hash_local(vault_dir: str, tg_id: str) -> Optional[str]:
    """Computes the exact Zero-Knowledge user_hash locally using USER_ID_PEPPER / USER_HASH_PEPPER."""
    clean_id = tg_id.strip()
    if not clean_id or not re.match(r"^\d{3,20}$", clean_id):
        return None
    sec = load_vault_secrets_0600(vault_dir)
    pepper = (sec.get("USER_ID_PEPPER") or sec.get("USER_HASH_PEPPER") or "").strip()
    if not pepper:
        return None
    digest = hmac.new(pepper.encode("utf-8"), clean_id.encode("utf-8"), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(digest).decode("ascii").rstrip("=")


def load_admin_contacts_0600(vault_dir: str) -> Dict[str, Dict[str, str]]:
    """Loads local-only user_hash -> {tg_id, label} mapping (never sent to Cloudflare)."""
    p = Path(vault_dir) / "admin-contacts.json"
    raw = _load_json_dict_strict(p)
    if not raw:
        return {}
    out: Dict[str, Dict[str, str]] = {}
    for k, v in raw.items():
        if isinstance(v, dict):
            out[str(k)] = {
                "tg_id": str(v.get("tg_id") or "").strip(),
                "label": str(v.get("label") or "").strip(),
            }
    return out


def save_admin_contact_0600(vault_dir: str, tg_id: str, label: str = "") -> Optional[str]:
    """Saves tg_id + optional nickname locally (chmod 0600) indexed by its local user_hash."""
    uh = compute_user_hash_local(vault_dir, tg_id)
    if not uh:
        return None
    try:
        with _VAULT_JSON_STORE_LOCK:
            vdir = Path(vault_dir)
            vdir.mkdir(parents=True, exist_ok=True)
            os.chmod(vdir, 0o700)
            p = vdir / "admin-contacts.json"
            raw_existing = _load_json_dict_strict(p)
            if raw_existing is None:
                return None
            contacts: Dict[str, Dict[str, str]] = {
                str(k): {
                    "tg_id": str(v.get("tg_id") or "").strip(),
                    "label": str(v.get("label") or "").strip(),
                }
                for k, v in raw_existing.items()
                if isinstance(v, dict)
            }
            prev = contacts.get(uh, {})
            contacts[uh] = {
                "tg_id": tg_id.strip(),
                "label": label.strip() or prev.get("label", ""),
            }
            _atomic_write_json_0600(p, contacts)
            return uh
    except Exception:
        return None


def upsert_admin_contact_by_hash_0600(
    vault_dir: str,
    user_hash: str,
    label: str,
    tg_id: Optional[str] = None,
) -> bool:
    """Atomically saves a local-only nickname (chmod 0600) directly by user_hash, preserving existing tg_id."""
    clean_uh = str(user_hash or "").strip()
    if not clean_uh or not re.match(r"^[a-zA-Z0-9_-]{1,128}$", clean_uh):
        return False
    try:
        with _VAULT_JSON_STORE_LOCK:
            vdir = Path(vault_dir)
            vdir.mkdir(parents=True, exist_ok=True)
            os.chmod(vdir, 0o700)
            p = vdir / "admin-contacts.json"
            raw_existing = _load_json_dict_strict(p)
            if raw_existing is None:
                return False
            contacts: Dict[str, Dict[str, str]] = {
                str(k): {
                    "tg_id": str(v.get("tg_id") or "").strip(),
                    "label": str(v.get("label") or "").strip(),
                }
                for k, v in raw_existing.items()
                if isinstance(v, dict)
            }
            prev = contacts.get(clean_uh, {})
            next_tg_id = prev.get("tg_id", "") if tg_id is None else str(tg_id).strip()
            contacts[clean_uh] = {
                "tg_id": next_tg_id,
                "label": str(label or "").strip(),
            }
            _atomic_write_json_0600(p, contacts)
            return True
    except Exception:
        return False


ANSI_ESCAPE_RE = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def strip_ansi_escapes(text: str) -> str:
    """Removes ANSI terminal escape/color sequences from CLI output."""
    return ANSI_ESCAPE_RE.sub("", text or "")


def extract_json_object_from_output(out: str) -> dict:
    """Safely extracts the last valid JSON object printed by a CLI tool (stripping ANSI codes & ignoring preamble/suffix)."""
    text = strip_ansi_escapes(out).strip()
    if not text:
        raise ValueError("Empty CLI output")
    try:
        obj = json.loads(text)
        if isinstance(obj, dict):
            return obj
    except Exception:
        pass
    dec = json.JSONDecoder()
    last_obj: Optional[dict] = None
    idx = 0
    n = len(text)
    while idx < n:
        pos = text.find("{", idx)
        if pos < 0:
            break
        try:
            cand, end_pos = dec.raw_decode(text, pos)
            if isinstance(cand, dict):
                last_obj = cand
            idx = max(pos + 1, end_pos)
        except Exception:
            idx = pos + 1
    if last_obj is not None:
        return last_obj
    raise ValueError("No valid JSON object found in CLI output")


def extract_json_array_from_output(out: str) -> list:
    """Safely extracts the last valid JSON array printed by a CLI tool (stripping ANSI codes & ignoring [wrangler]/[WARNING] lines)."""
    text = strip_ansi_escapes(out).strip()
    if not text:
        raise ValueError("Empty CLI output")
    try:
        arr = json.loads(text)
        if isinstance(arr, list):
            return arr
    except Exception:
        pass
    dec = json.JSONDecoder()
    last_arr: Optional[list] = None
    idx = 0
    n = len(text)
    while idx < n:
        pos = text.find("[", idx)
        if pos < 0:
            break
        try:
            cand, end_pos = dec.raw_decode(text, pos)
            if isinstance(cand, list):
                last_arr = cand
            idx = max(pos + 1, end_pos)
        except Exception:
            idx = pos + 1
    if last_arr is not None:
        return last_arr
    raise ValueError("No valid JSON array found in CLI output")


def filter_active_lan_beam_keys(devices: List[dict]) -> Dict[str, str]:
    """Builds the PC-LAN-Beam Ed25519 allowlist strictly excluding revoked devices and non-active users."""
    allowed: Dict[str, str] = {}
    for d in devices or []:
        if not isinstance(d, dict):
            continue
        if d.get("is_revoked"):
            continue
        rev_at = d.get("revoked_at")
        if rev_at not in (None, "", 0, "0", False):
            continue
        u_status = str(d.get("status") or d.get("user_status") or "active").strip().lower()
        if u_status != "active":
            continue
        dev_id = str(d.get("device_id") or "").strip()
        pub_key = str(d.get("device_pubkey_b64u") or "").strip()
        if dev_id and pub_key:
            allowed[dev_id] = pub_key
    return allowed


# --- Minimal Pure-Python QR Code Encoder (ISO/IEC 18004 Byte Mode, ECC-L, V1..V14) ---
# Zero external dependencies so QR rendering works inside the GNOME Flatpak sandbox.

def detect_default_repo_dir() -> str:
    candidates = [
        HOME / "Dokumente" / "Teleport vault" / "TelePort-main",
        HOME / "Documents" / "Teleport vault" / "TelePort-main",
        HOME / "TelePort-main",
        HOME / "TelePort",
        Path.cwd(),
    ]
    for cand in candidates:
        if (cand / "scripts" / "import-catalog-bulk.ts").is_file():
            return str(cand)
    return str(candidates[0])



def _log_studio_warning(msg: str) -> None:
    """Logs a redacted warning to studio.log (0600) and stderr without crashing callers."""
    ts = time.strftime("%H:%M:%S")
    safe_msg = redact_sensitive_log_text(msg)
    line = f"[{ts}] [WARN] {safe_msg}\n"
    try:
        with _STUDIO_LOG_LOCK:
            STUDIO_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            os.chmod(STUDIO_LOG_FILE.parent, 0o700)
            fd = os.open(
                str(STUDIO_LOG_FILE),
                os.O_WRONLY | os.O_CREAT | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0),
                0o600,
            )
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                os.fchmod(fh.fileno(), 0o600)
                fh.write(line)
    except Exception:
        pass
    try:
        sys.stderr.write(line)
    except Exception:
        pass



_HOST_ENV_KEY_RE = re.compile(r"^[A-Za-z_][A-Za-z0-9_]*$")
_HOST_ENV_WRAPPER = (
    'f="$1"; shift; . "$f"; rc=$?; rm -f "$f"; unset f; '
    '[ "$rc" -eq 0 ] || exit "$rc"; unset rc; exec "$@"'
)


def _secure_remove_env_file(path: str) -> None:
    if not path:
        return
    try:
        if os.path.isfile(path):
            size = os.path.getsize(path)
            if size > 0:
                with open(path, "r+b") as fh:
                    fh.write(b"\x00" * size)
                    fh.flush()
            os.unlink(path)
    except OSError:
        try:
            os.unlink(path)
        except OSError:
            pass


def _create_secret_env_file(extra_env: Dict[str, str]) -> str:
    env_dir = DEFAULT_VAULT_DIR.parent / ".env-tmp"
    env_dir.mkdir(parents=True, exist_ok=True)
    try:
        os.chmod(env_dir, 0o700)
    except OSError:
        pass
    fd, path = tempfile.mkstemp(prefix="tp-env-", suffix=".sh", dir=str(env_dir))
    try:
        os.fchmod(fd, 0o600)
        lines: List[str] = []
        for k, v in extra_env.items():
            key = str(k)
            if not _HOST_ENV_KEY_RE.fullmatch(key):
                raise ValueError(f"Invalid environment variable name: {key!r}")
            val = str(v)
            if "\x00" in val:
                raise ValueError(f"NUL byte not allowed in environment variable: {key!r}")
            lines.append(f"export {key}={shlex.quote(val)}\n")
        payload = "".join(lines).encode("utf-8")
        with os.fdopen(fd, "wb") as fh:
            fd = -1
            fh.write(payload)
            fh.flush()
    except Exception:
        if fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass
        _secure_remove_env_file(path)
        raise
    return path


def build_host_command(
    argv: List[str],
    cwd: str,
    extra_env: Optional[Dict[str, str]] = None,
    cleanup_paths: Optional[List[str]] = None,
) -> List[str]:
    eff_argv = list(argv)
    if len(eff_argv) >= 2 and eff_argv[0] == "npx" and eff_argv[1] == "tsx" and cwd:
        local_tsx = os.path.join(cwd, "node_modules", ".bin", "tsx")
        if os.path.isfile(local_tsx) and os.access(local_tsx, os.X_OK):
            eff_argv = [local_tsx] + eff_argv[2:]
    if IN_FLATPAK:
        cmd = ["flatpak-spawn", "--host", f"--directory={cwd}"]
        if extra_env:
            env_file = _create_secret_env_file(extra_env)
            if cleanup_paths is not None:
                cleanup_paths.append(env_file)
            cmd.extend(["--", "/bin/sh", "-c", _HOST_ENV_WRAPPER, "_", env_file])
        cmd.extend(eff_argv)
        return cmd
    return eff_argv


@contextlib.contextmanager
def host_command_context(
    argv: List[str],
    cwd: str,
    extra_env: Optional[Dict[str, str]] = None,
) -> Iterator[List[str]]:
    cleanup_paths: List[str] = []
    try:
        yield build_host_command(argv, cwd, extra_env, cleanup_paths=cleanup_paths)
    finally:
        for p in cleanup_paths:
            _secure_remove_env_file(p)


def gh_binary() -> str:
    return LOCAL_GH_BIN if os.path.isfile(LOCAL_GH_BIN) else "gh"


def find_local_lan_ipv4() -> Optional[str]:
    """Detects a private RFC1918 LAN IPv4 address without opening any external socket."""
    try:
        out = subprocess.check_output(["ip", "-4", "-o", "addr", "show", "scope", "global"], text=True, timeout=2)
        for line in out.splitlines():
            m = re.search(r"\binet\s+(\d+\.\d+\.\d+\.\d+)/", line)
            if not m:
                continue
            cand = m.group(1)
            ip_obj = ipaddress.ip_address(cand)
            if ip_obj.is_private and not ip_obj.is_loopback and not ip_obj.is_link_local:
                return cand
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            cand = info[4][0]
            ip_obj = ipaddress.ip_address(cand)
            if ip_obj.is_private and not ip_obj.is_loopback and not ip_obj.is_link_local:
                return cand
    except Exception:
        pass
    return None


def _read_owned_regular_json_nofollow(file_path: Path) -> Optional[Dict[str, Any]]:
    """Reads a JSON object from an owned regular file using O_NOFOLLOW + fstat (TOCTOU-safe)."""
    o_nofollow = getattr(os, "O_NOFOLLOW", 0)
    try:
        rfd = os.open(str(file_path), os.O_RDONLY | o_nofollow)
    except OSError:
        return None
    try:
        st = os.fstat(rfd)
        if not stat.S_ISREG(st.st_mode):
            return None
        if hasattr(os, "getuid") and st.st_uid != os.getuid():
            return None
        chunks = bytearray()
        while True:
            part = os.read(rfd, 65536)
            if not part:
                break
            chunks.extend(part)
        parsed = json.loads(chunks.decode("utf-8"))
        return parsed if isinstance(parsed, dict) else None
    except Exception:
        return None
    finally:
        try:
            os.close(rfd)
        except OSError:
            pass


def inspect_local_delta_state(state_file_path: str) -> Dict[str, Any]:
    """Inspects an existing local import-state.json (entry count, pack_seasons mode, zk_allowlist_synced)."""
    result: Dict[str, Any] = {
        "exists": False,
        "entry_count": 0,
        "pack_seasons": None,
        "zk_allowlist_synced": False,
    }
    raw_path = str(state_file_path or "").strip()
    if not raw_path:
        return result
    data = _read_owned_regular_json_nofollow(Path(raw_path))
    if data is None:
        return result

    entries = data.get("entries")
    if not isinstance(entries, dict):
        entries = {}
    result["exists"] = True
    result["entry_count"] = len(entries)
    result["zk_allowlist_synced"] = bool(data.get("zkAllowlistSynced") is True)
    if isinstance(data.get("packSeasons"), bool):
        result["pack_seasons"] = bool(data["packSeasons"])
        return result

    packed_cnt = 0
    unpacked_cnt = 0
    for key in entries.keys():
        if not isinstance(key, str) or not key.startswith("src:"):
            continue
        last_colon = key.rfind(":")
        second_last = key.rfind(":", 0, last_colon) if last_colon > 4 else -1
        if second_last <= 4:
            continue
        try:
            season = int(key[second_last + 1 : last_colon])
            episode = int(key[last_colon + 1 :])
        except ValueError:
            continue
        if season <= 0:
            continue
        if episode == 0:
            packed_cnt += 1
        elif episode > 0:
            unpacked_cnt += 1
    if packed_cnt > 0 and unpacked_cnt == 0:
        result["pack_seasons"] = True
    elif unpacked_cnt > 0 and packed_cnt == 0:
        result["pack_seasons"] = False
    elif packed_cnt > 0 or unpacked_cnt > 0:
        result["pack_seasons"] = packed_cnt >= unpacked_cnt
    return result


def promote_delta_state_from_pending(
    state_file_path: str,
    pending_state_path: str,
    completed_chunks: Optional[Iterable[str]] = None,
    *,
    full_commit: bool = False,
) -> Tuple[int, int]:
    """Promotes entries from pending-import-state.json into state_file_path atomically (0600).

    When full_commit=True, writes the full pending state (stripping transient chunkStateKeys).
    When full_commit=False, merges ONLY entries belonging to completed_chunks so chunks already
    applied to remote D1 are never re-uploaded even if the user later discards the checkpoint.
    Returns (promoted_entries, removed_entries).
    """
    pend_path = Path(str(pending_state_path or "").strip())
    target_path = Path(str(state_file_path or "").strip())
    if not str(pending_state_path or "").strip() or not str(state_file_path or "").strip():
        return 0, 0
    pending = _read_owned_regular_json_nofollow(pend_path)
    if pending is None:
        return 0, 0

    pending_entries = pending.get("entries")
    if not isinstance(pending_entries, dict):
        pending_entries = {}

    ensure_private_dir_0700(target_path.parent, "stateFileDir")
    if full_commit:
        clean_state: Dict[str, Any] = {
            "version": 1,
            "updatedAtMs": int(pending.get("updatedAtMs") or int(time.time() * 1000)),
            "entries": dict(pending_entries),
        }
        if isinstance(pending.get("packSeasons"), bool):
            clean_state["packSeasons"] = bool(pending["packSeasons"])
        if isinstance(pending.get("zkAllowlistSynced"), bool):
            clean_state["zkAllowlistSynced"] = bool(pending["zkAllowlistSynced"])
        _atomic_write_json_0600(target_path, clean_state)
        return len(clean_state["entries"]), 0

    chunk_map = pending.get("chunkStateKeys")
    if not isinstance(chunk_map, dict) or not completed_chunks:
        return 0, 0

    current: Dict[str, Any] = {"version": 1, "updatedAtMs": 0, "entries": {}}
    parsed_cur = _read_owned_regular_json_nofollow(target_path)
    if parsed_cur is not None:
        cur_entries = parsed_cur.get("entries")
        current = {
            "version": 1,
            "updatedAtMs": int(parsed_cur.get("updatedAtMs") or 0),
            "entries": dict(cur_entries) if isinstance(cur_entries, dict) else {},
        }
        if isinstance(parsed_cur.get("packSeasons"), bool):
            current["packSeasons"] = bool(parsed_cur["packSeasons"])
        if isinstance(parsed_cur.get("zkAllowlistSynced"), bool):
            current["zkAllowlistSynced"] = bool(parsed_cur["zkAllowlistSynced"])

    promoted = 0
    removed = 0
    cur_entries_dict: Dict[str, Any] = current["entries"]
    for cf in completed_chunks:
        keys = chunk_map.get(str(cf))
        if not isinstance(keys, list):
            continue
        for k in keys:
            if not isinstance(k, str) or not k:
                continue
            if k in pending_entries:
                if cur_entries_dict.get(k) != pending_entries[k]:
                    cur_entries_dict[k] = pending_entries[k]
                    promoted += 1
            elif k in cur_entries_dict:
                del cur_entries_dict[k]
                removed += 1

    if promoted > 0 or removed > 0:
        current["updatedAtMs"] = int(time.time() * 1000)
        if isinstance(pending.get("packSeasons"), bool):
            current["packSeasons"] = bool(pending["packSeasons"])
        _atomic_write_json_0600(target_path, current)
    return promoted, removed


_RE_ALTER_ADD_COLUMN = re.compile(
    r'^\s*ALTER\s+TABLE\s+[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\s+ADD\s+(?:COLUMN\s+)?[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\b',
    re.IGNORECASE,
)

_SQL_TABLE_CONSTRAINT_KEYWORDS = frozenset(
    {"primary", "unique", "check", "foreign", "constraint"}
)


def parse_add_column_statement(stmt: str) -> Optional[Tuple[str, str]]:
    """Extracts lowercase (table_name, column_name) from an ALTER TABLE ... ADD COLUMN statement."""
    m = _RE_ALTER_ADD_COLUMN.match(str(stmt or ""))
    if not m:
        return None
    return m.group(1).lower(), m.group(2).lower()


def extract_table_columns_from_create_sql(create_sql: str) -> set:
    """Parses lowercase column names from a SQLite CREATE TABLE statement (as stored in sqlite_master.sql)."""
    text = str(create_sql or "")
    open_idx = text.find("(")
    close_idx = text.rfind(")")
    if open_idx < 0 or close_idx <= open_idx:
        return set()
    body = text[open_idx + 1 : close_idx]
    items: List[str] = []
    buf: List[str] = []
    depth = 0
    in_single = False
    in_double = False
    i = 0
    n = len(body)
    while i < n:
        ch = body[i]
        if in_single:
            buf.append(ch)
            if ch == "'":
                if i + 1 < n and body[i + 1] == "'":
                    buf.append("'")
                    i += 2
                    continue
                in_single = False
            i += 1
            continue
        if in_double:
            buf.append(ch)
            if ch == '"':
                if i + 1 < n and body[i + 1] == '"':
                    buf.append('"')
                    i += 2
                    continue
                in_double = False
            i += 1
            continue
        if ch == "-" and i + 1 < n and body[i + 1] == "-":
            while i < n and body[i] != "\n":
                i += 1
            continue
        if ch == "/" and i + 1 < n and body[i + 1] == "*":
            i += 2
            while i + 1 < n and not (body[i] == "*" and body[i + 1] == "/"):
                i += 1
            i = min(n, i + 2)
            continue
        if ch == "'":
            in_single = True
            buf.append(ch)
        elif ch == '"':
            in_double = True
            buf.append(ch)
        elif ch == "(":
            depth += 1
            buf.append(ch)
        elif ch == ")":
            depth = max(0, depth - 1)
            buf.append(ch)
        elif ch == "," and depth == 0:
            items.append("".join(buf).strip())
            buf = []
        else:
            buf.append(ch)
        i += 1
    tail = "".join(buf).strip()
    if tail:
        items.append(tail)

    cols = set()
    for item in items:
        m = re.match(r'^\s*[`"\[]?([A-Za-z_][A-Za-z0-9_]*)[`"\]]?\b', item)
        if not m:
            continue
        tok = m.group(1).lower()
        if tok in _SQL_TABLE_CONSTRAINT_KEYWORDS:
            continue
        cols.add(tok)
    return cols



# Re-exports from focused helper modules (backward-compatible facade)
from studio_modules.helpers_qr import encode_qr_matrix  # noqa: E402, F401
from studio_modules.helpers_channel_scan import (  # noqa: E402, F401
    BOT_TOKEN_RE,
    GITHUB_REPO_FULL_RE,
    MAX_AUTO_DETECTED_CHANNELS,
    TMDB_JWT_RE,
    _RE_CHANNEL_ID_CANON,
    build_storage_channels_insert_ignore_sql,
    build_storage_channels_upsert_sql,
    detect_android_apk_version,
    detect_catalog_ndjson_path,
    detect_contiguous_channel_msg_ranges,
    detect_github_repo_from_git,
    extract_telegram_bot_token,
    extract_telegram_bot_tokens,
    extract_tmdb_jwt_bearer,
    extract_workers_dev_url_from_output,
    fetch_telegram_bot_updates_chats,
    fetch_telegram_bot_username,
    format_catalog_bytes_human,
    is_tmdb_jwt_bearer,
    is_valid_github_repo,
    is_valid_telegram_bot_token,
    merge_bot_usernames_csv,
    normalize_github_repo,
    normalize_telegram_channel_id,
    sanitize_channel_ids_input,
    sanitize_delivery_bot_tokens_input,
    scan_channel_details_from_catalog,
    scan_channel_ids_from_catalog,
    validate_admin_ids_csv,
    validate_allowed_origins_csv,
    validate_https_url,
)
from studio_modules.helpers_wrangler import (  # noqa: E402, F401
    extract_kv_namespace_id_from_output,
    load_config,
    read_project_settings,
    save_config,
    strip_jsonc_comments,
    sync_wrangler_d1_id,
    sync_wrangler_github_apk_vars,
    sync_wrangler_kv_id,
    sync_wrangler_vars,
)
