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
_QR_EC_L_PARAMS: Dict[int, Tuple[int, int, int, int, int, int]] = {
    # version: (total_data_cw, ec_cw_per_block, g1_blocks, g1_data_cw, g2_blocks, g2_data_cw)
    1: (19, 7, 1, 19, 0, 0),
    2: (34, 10, 1, 34, 0, 0),
    3: (55, 15, 1, 55, 0, 0),
    4: (80, 20, 1, 80, 0, 0),
    5: (108, 26, 1, 108, 0, 0),
    6: (136, 18, 2, 68, 0, 0),
    7: (156, 20, 2, 78, 0, 0),
    8: (194, 24, 2, 97, 0, 0),
    9: (232, 30, 2, 116, 0, 0),
    10: (274, 18, 2, 68, 2, 69),
    11: (324, 20, 4, 81, 0, 0),
    12: (370, 24, 2, 92, 2, 93),
    13: (428, 26, 4, 107, 0, 0),
    14: (461, 30, 3, 115, 1, 116),
}

_QR_ALIGN_CENTERS: Dict[int, List[int]] = {
    1: [],
    2: [6, 18],
    3: [6, 22],
    4: [6, 26],
    5: [6, 30],
    6: [6, 34],
    7: [6, 22, 38],
    8: [6, 24, 42],
    9: [6, 26, 46],
    10: [6, 28, 50],
    11: [6, 30, 54],
    12: [6, 32, 58],
    13: [6, 34, 62],
    14: [6, 26, 46, 66],
}


def _qr_gf_mul(x: int, y: int) -> int:
    z = 0
    for i in range(7, -1, -1):
        z = (z << 1) ^ ((z >> 7) * 0x11D)
        if (y >> i) & 1:
            z ^= x
    return z


def _qr_rs_gen_poly(degree: int) -> List[int]:
    poly = [1]
    root = 1
    for _ in range(degree):
        nxt = [0] * (len(poly) + 1)
        for j, coef in enumerate(poly):
            nxt[j] ^= coef
            nxt[j + 1] ^= _qr_gf_mul(coef, root)
        poly = nxt
        root = _qr_gf_mul(root, 2)
    return poly[1:]  # Drop leading x^degree term (=1)


def _qr_rs_remainder(data: List[int], gen: List[int]) -> List[int]:
    rem = [0] * len(gen)
    for b in data:
        factor = b ^ rem[0]
        rem = rem[1:] + [0]
        for i, g in enumerate(gen):
            rem[i] ^= _qr_gf_mul(g, factor)
    return rem


def encode_qr_matrix(text: str) -> List[List[bool]]:
    """Encodes UTF-8 text into a boolean QR matrix (ECC-L, Byte mode, V1..V14)."""
    payload = text.encode("utf-8")
    n_bytes = len(payload)
    version = 0
    for v in range(1, 15):
        cap_cw = _QR_EC_L_PARAMS[v][0]
        count_bits = 8 if v <= 9 else 16
        needed_bits = 4 + count_bits + n_bytes * 8
        if needed_bits <= cap_cw * 8:
            version = v
            break
    if version == 0:
        raise ValueError(f"QR payload too large ({n_bytes} bytes)")

    total_data_cw, ec_cw, g1_cnt, g1_cw, g2_cnt, g2_cw = _QR_EC_L_PARAMS[version]
    count_bits = 8 if version <= 9 else 16
    bits: List[int] = []

    def _push_bits(val: int, length: int) -> None:
        for shift in range(length - 1, -1, -1):
            bits.append((val >> shift) & 1)

    _push_bits(0b0100, 4)  # Byte mode
    _push_bits(n_bytes, count_bits)
    for b in payload:
        _push_bits(b, 8)
    cap_bits = total_data_cw * 8
    _push_bits(0, min(4, cap_bits - len(bits)))
    while len(bits) % 8 != 0:
        bits.append(0)
    data_cw: List[int] = []
    for i in range(0, len(bits), 8):
        v_byte = 0
        for b in bits[i : i + 8]:
            v_byte = (v_byte << 1) | b
        data_cw.append(v_byte)
    pad_bytes = (0xEC, 0x11)
    pad_i = 0
    while len(data_cw) < total_data_cw:
        data_cw.append(pad_bytes[pad_i & 1])
        pad_i += 1

    gen = _qr_rs_gen_poly(ec_cw)
    blocks_data: List[List[int]] = []
    blocks_ec: List[List[int]] = []
    off = 0
    for cnt, b_len in ((g1_cnt, g1_cw), (g2_cnt, g2_cw)):
        for _ in range(cnt):
            blk = data_cw[off : off + b_len]
            off += b_len
            blocks_data.append(blk)
            blocks_ec.append(_qr_rs_remainder(blk, gen))

    interleaved: List[int] = []
    max_d = max(len(b) for b in blocks_data)
    for i in range(max_d):
        for blk in blocks_data:
            if i < len(blk):
                interleaved.append(blk[i])
    for i in range(ec_cw):
        for ec in blocks_ec:
            interleaved.append(ec[i])

    size = version * 4 + 17
    mat = [[False] * size for _ in range(size)]
    func = [[False] * size for _ in range(size)]

    def _set_func(r: int, c: int, val: bool) -> None:
        mat[r][c] = val
        func[r][c] = True

    def _draw_finder(tr: int, tc: int) -> None:
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = tr + dr, tc + dc
                if 0 <= r < size and 0 <= c < size:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                    _set_func(r, c, in_outer and (on_border or in_center))

    _draw_finder(0, 0)
    _draw_finder(0, size - 7)
    _draw_finder(size - 7, 0)

    for i in range(8, size - 8):
        _set_func(6, i, (i % 2) == 0)
        _set_func(i, 6, (i % 2) == 0)

    centers = _QR_ALIGN_CENTERS[version]
    for r0 in centers:
        for c0 in centers:
            if (
                (r0 == centers[0] and c0 == centers[0])
                or (r0 == centers[0] and c0 == centers[-1])
                or (r0 == centers[-1] and c0 == centers[0])
            ):
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    _set_func(r0 + dr, c0 + dc, max(abs(dr), abs(dc)) != 1)

    # Reserve format info & dark module
    for i in range(9):
        if i != 6:
            func[8][i] = True
            func[i][8] = True
    for i in range(8):
        func[8][size - 1 - i] = True
        func[size - 1 - i][8] = True
    _set_func(size - 8, 8, True)

    # Version info for v >= 7 (18-bit Golay)
    if version >= 7:
        v_rem = version
        for _ in range(12):
            v_rem = (v_rem << 1) ^ ((v_rem >> 11) * 0x1F25)
        v_bits = (version << 12) | v_rem
        for i in range(18):
            bit = bool((v_bits >> i) & 1)
            a = size - 11 + (i % 3)
            b = i // 3
            _set_func(a, b, bit)
            _set_func(b, a, bit)

    # Place data bits (zigzag upwards/downwards)
    stream_bits: List[bool] = []
    for cw in interleaved:
        for shift in range(7, -1, -1):
            stream_bits.append(bool((cw >> shift) & 1))
    bit_idx = 0
    col = size - 1
    upward = True
    while col > 0:
        if col == 6:
            col -= 1
        rows_iter = range(size - 1, -1, -1) if upward else range(size)
        for r in rows_iter:
            for dc in (0, -1):
                c = col + dc
                if not func[r][c]:
                    val = stream_bits[bit_idx] if bit_idx < len(stream_bits) else False
                    mat[r][c] = val
                    bit_idx += 1
        col -= 2
        upward = not upward

    def _mask_cond(mid: int, r: int, c: int) -> bool:
        if mid == 0:
            return (r + c) % 2 == 0
        if mid == 1:
            return r % 2 == 0
        if mid == 2:
            return c % 3 == 0
        if mid == 3:
            return (r + c) % 3 == 0
        if mid == 4:
            return ((r // 2) + (c // 3)) % 2 == 0
        if mid == 5:
            return ((r * c) % 2) + ((r * c) % 3) == 0
        if mid == 6:
            return (((r * c) % 2) + ((r * c) % 3)) % 2 == 0
        return (((r + c) % 2) + ((r * c) % 3)) % 2 == 0

    def _apply_format_bits(grid: List[List[bool]], mid: int) -> None:
        # Format info for ECC-L (01) + 3-bit mask_id
        fmt_data = (0b01 << 3) | mid
        f_rem = fmt_data
        for _ in range(10):
            f_rem = (f_rem << 1) ^ ((f_rem >> 9) * 0x537)
        fmt_bits = ((fmt_data << 10) | f_rem) ^ 0x5412
        for i in range(6):
            grid[8][i] = bool((fmt_bits >> (14 - i)) & 1)
        grid[8][7] = bool((fmt_bits >> 8) & 1)
        grid[8][8] = bool((fmt_bits >> 7) & 1)
        grid[7][8] = bool((fmt_bits >> 6) & 1)
        for i in range(6):
            grid[5 - i][8] = bool((fmt_bits >> (5 - i)) & 1)
        for i in range(8):
            grid[8][size - 1 - i] = bool((fmt_bits >> i) & 1)
        for i in range(7):
            grid[size - 1 - i][8] = bool((fmt_bits >> (14 - i)) & 1)

    def _penalty(grid: List[List[bool]]) -> int:
        score = 0
        dark = 0
        for r in range(size):
            run_c = 1
            for c in range(size):
                if grid[r][c]:
                    dark += 1
                if c > 0:
                    if grid[r][c] == grid[r][c - 1]:
                        run_c += 1
                    else:
                        if run_c >= 5:
                            score += 3 + (run_c - 5)
                        run_c = 1
            if run_c >= 5:
                score += 3 + (run_c - 5)
        for c in range(size):
            run_r = 1
            for r in range(1, size):
                if grid[r][c] == grid[r - 1][c]:
                    run_r += 1
                else:
                    if run_r >= 5:
                        score += 3 + (run_r - 5)
                    run_r = 1
            if run_r >= 5:
                score += 3 + (run_r - 5)
        for r in range(size - 1):
            for c in range(size - 1):
                v0 = grid[r][c]
                if v0 == grid[r][c + 1] == grid[r + 1][c] == grid[r + 1][c + 1]:
                    score += 3
        pct = (dark * 100) // (size * size)
        score += (abs(pct - 50) // 5) * 10
        return score

    best_mat: Optional[List[List[bool]]] = None
    best_score = 10**9
    for mid in range(8):
        cand = [
            [
                (not mat[r][c]) if (not func[r][c] and _mask_cond(mid, r, c)) else mat[r][c]
                for c in range(size)
            ]
            for r in range(size)
        ]
        _apply_format_bits(cand, mid)
        sc = _penalty(cand)
        if sc < best_score:
            best_score = sc
            best_mat = cand
    return best_mat if best_mat is not None else mat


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


MAX_AUTO_DETECTED_CHANNELS = 20

_CATALOG_CHANNEL_KEYS = {
    "channel_id",
    "chat_id",
    "tg_channel_id",
    "tg_chat_id",
    "storage_channel_id",
    "supergroup_id",
    "migrate_to_chat_id",
    "migrated_to_chat_id",
}
_CATALOG_URI_KEYS = {"uri", "url", "link", "tg_uri", "source_uri"}
_RE_CHANNEL_ID_CANON = re.compile(r"^-100\d{5,20}$")
_RE_TME_PRIV_LINK = re.compile(r"t\.me/c/(\d{5,18})", re.IGNORECASE)
_RE_TG_PRIVATEPOST = re.compile(r"tg://privatepost\?[^#\s]*\bchannel=(\d{5,18})\b", re.IGNORECASE)
_RE_TG_URI_CHANNEL = re.compile(r"tg://(-?\d{5,20})(?:/\d+)?", re.IGNORECASE)
_RE_RAW_SCAN_COMBINED = re.compile(
    r'(?P<tme>t\.me/c/\d{5,18})'
    r'|(?P<tg>tg://(?:privatepost\?[^#\s"\']*channel=\d{5,18}|-?\d{5,20}(?:/\d+)?))'
    r'|(?:"(?:channel_id|chat_id|tg_channel_id|tg_chat_id|storage_channel_id|supergroup_id|migrate_to_chat_id|migrated_to_chat_id)"\s*:\s*"?(?P<kv>-?\d{5,18})"?)'
    r'|(?P<neg100>-100\d{5,18})',
    re.IGNORECASE,
)

BOT_TOKEN_RE = re.compile(r"\b\d{6,12}:[A-Za-z0-9_-]{25,}\b")
TMDB_JWT_RE = re.compile(r"^eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}$")
GITHUB_REPO_FULL_RE = re.compile(r"^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$")
_RE_GITHUB_REPO_URLS = (
    re.compile(r"^https?://(?:www\.)?github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?(?:/.*)?$", re.IGNORECASE),
    re.compile(r"^(?:ssh://)?git@github\.com[:/]([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?/?$", re.IGNORECASE),
    re.compile(r"^(?:www\.)?github\.com/([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?(?:/.*)?$", re.IGNORECASE),
)
_RE_WORKERS_DEV_URL = re.compile(
    r"https://([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*\.workers\.dev)(?:/|\b)",
    re.IGNORECASE,
)
_RE_HTTPS_URL = re.compile(r"^https://([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)(?::\d{1,5})?(?:/[^\s]*)?$")


def extract_telegram_bot_token(raw: object) -> Optional[str]:
    """Extracts the first valid Telegram Bot token from whitespace or full @BotFather messages."""
    s = str(raw or "")
    m = BOT_TOKEN_RE.search(s)
    return m.group(0) if m else None


def extract_telegram_bot_tokens(raw: object) -> List[str]:
    """Extracts all unique valid Telegram Bot tokens in order from CSV, whitespace, or @BotFather messages."""
    s = str(raw or "")
    seen = set()
    out: List[str] = []
    for tok in BOT_TOKEN_RE.findall(s):
        if tok not in seen:
            seen.add(tok)
            out.append(tok)
    return out


def is_valid_telegram_bot_token(raw: object) -> bool:
    """Returns True if the stripped input is a single valid Telegram Bot token."""
    return bool(BOT_TOKEN_RE.fullmatch(str(raw or "").strip()))


def sanitize_delivery_bot_tokens_input(raw: str) -> Optional[str]:
    """Cleans pasted @BotFather prose or whitespace around delivery bot tokens without breaking live typing."""
    if not raw:
        return None
    has_prose_or_newline = bool("\n" in raw or "\r" in raw or re.search(r"[^A-Za-z0-9_:,\s-]", raw))
    tokens = extract_telegram_bot_tokens(raw)
    if not tokens:
        return None
    if has_prose_or_newline:
        cleaned = ",".join(tokens)
        return cleaned if cleaned != raw else None
    # No prose/newlines: only clean up whitespace/duplicates when every chunk is already a full token
    # and the user is not in the middle of typing a trailing comma/token.
    if raw.rstrip().endswith(","):
        return None
    chunks = [c for c in re.split(r"[\s,]+", raw.strip()) if c]
    if chunks and all(BOT_TOKEN_RE.fullmatch(c) for c in chunks):
        cleaned = ",".join(tokens)
        return cleaned if cleaned != raw else None
    return None


def extract_tmdb_jwt_bearer(raw: object) -> Optional[str]:
    """Returns a clean TMDb v4 JWT Bearer token (eyJ...) if present, stripping optional 'Bearer ' prefix."""
    s = str(raw or "").strip()
    if s.lower().startswith("bearer "):
        s = s[7:].strip()
    if TMDB_JWT_RE.match(s):
        return s
    return None


def is_tmdb_jwt_bearer(raw: object) -> bool:
    """Returns True if the value is a TMDb v4 eyJ... JWT read access token."""
    return extract_tmdb_jwt_bearer(raw) is not None


def normalize_github_repo(raw: object) -> str:
    """Normalizes https://github.com/owner/repo(.git) or git@github.com:owner/repo.git to owner/repo."""
    s = str(raw or "").strip()
    if not s:
        return ""
    for pat in _RE_GITHUB_REPO_URLS:
        m = pat.match(s)
        if m:
            cand = m.group(1).strip().strip("/")
            if cand.lower().endswith(".git"):
                cand = cand[:-4]
            if GITHUB_REPO_FULL_RE.fullmatch(cand):
                return cand
    cleaned = s.strip("/")
    if cleaned.lower().endswith(".git"):
        cleaned = cleaned[:-4]
    if GITHUB_REPO_FULL_RE.fullmatch(cleaned):
        return cleaned
    return s


def is_valid_github_repo(raw: object) -> bool:
    """Returns True if the stripped string matches canonical owner/repo."""
    return bool(GITHUB_REPO_FULL_RE.fullmatch(str(raw or "").strip()))


def extract_workers_dev_url_from_output(out: str) -> Optional[str]:
    """Parses the deployed https://*.workers.dev URL from wrangler deploy stdout/stderr."""
    text = strip_ansi_escapes(out or "")
    if not text:
        return None
    candidates: List[str] = []
    for m in _RE_WORKERS_DEV_URL.finditer(text):
        host = m.group(1).strip().lower()
        if not host:
            continue
        url = f"https://{host}"
        if url not in candidates:
            candidates.append(url)
    if not candidates:
        return None
    preferred = [
        u for u in candidates
        if not u.endswith("://example.workers.dev") and not u.endswith("://your-worker.workers.dev")
    ]
    return (preferred or candidates)[-1]


def merge_bot_usernames_csv(existing_csv: str, discovered: Iterable[str]) -> str:
    """Merges newly discovered bot usernames into an existing CSV list without ever deleting existing entries."""
    result: List[str] = []
    seen_lower = set()
    for part in str(existing_csv or "").split(","):
        u = part.strip().lstrip("@")
        if u and u.lower() not in seen_lower:
            seen_lower.add(u.lower())
            result.append(u)
    for raw_u in discovered or ():
        u = str(raw_u or "").strip().lstrip("@")
        if u and u.lower() not in seen_lower:
            seen_lower.add(u.lower())
            result.append(u)
    return ",".join(result)


def validate_admin_ids_csv(raw: str) -> Tuple[bool, str]:
    """Validates ADMIN_IDS CSV (only positive numeric Telegram user IDs, never -100... channels)."""
    s = str(raw or "").strip()
    if not s:
        return False, "Pflichtfeld: Deine persönliche Telegram-Zahlen-ID (z. B. 123456789)"
    tokens = [t.strip() for t in re.split(r"[\s,;]+", s) if t.strip()]
    if not tokens:
        return False, "Pflichtfeld: Deine persönliche Telegram-Zahlen-ID eingeben"
    for tok in tokens:
        if tok.startswith("-"):
            return False, "Das sieht nach einer Kanal-ID (-100…) aus — hier gehört deine persönliche User-ID hinein"
        if not re.fullmatch(r"\d{3,20}", tok):
            return False, "Nur Ziffern erlaubt (mehrere Admin-IDs mit Komma trennen)"
    return True, f"{len(tokens)} Admin-ID(s) gültig"


def validate_https_url(raw: str, *, required: bool = False) -> Tuple[Optional[bool], str]:
    """Validates an https:// URL. Returns (None, '') when empty and optional."""
    s = str(raw or "").strip()
    if not s:
        return (False, "Pflichtfeld: Gültige https:// Adresse eingeben") if required else (None, "")
    if _RE_HTTPS_URL.fullmatch(s):
        return True, "Gültige HTTPS-Adresse"
    return False, "Muss mit https:// beginnen und eine gültige Domain enthalten"


def validate_allowed_origins_csv(raw: str) -> Tuple[Optional[bool], str]:
    """Validates comma-separated ALLOWED_ORIGINS entries."""
    s = str(raw or "").strip()
    if not s:
        return None, ""
    parts = [p.strip() for p in s.split(",") if p.strip()]
    if not parts:
        return None, ""
    for part in parts:
        if _RE_HTTPS_URL.fullmatch(part):
            continue
        if re.fullmatch(r"http://(?:localhost|127\.0\.0\.1)(?::\d{1,5})?", part):
            continue
        return False, f"Ungültige Origin: {part} (muss mit https:// beginnen)"
    return True, f"{len(parts)} Origin(s) gültig"


def normalize_telegram_channel_id(raw_val: object, *, allow_bare_positive: bool = False) -> Optional[str]:
    """Normalizes explicit Telegram channel links (t.me/c/..., tg://...) or confirmed -100... channel IDs.

    Bare positive digits are NEVER blindly prefixed with -100 unless allow_bare_positive=True
    (reserved strictly for explicit export JSON keys like channel_id/storage_channel_id), so
    personal Telegram user IDs cannot be misclassified as channels.
    """
    if raw_val is None or isinstance(raw_val, bool):
        return None
    s = str(raw_val).strip()
    if not s or s.startswith("@"):
        return None
    m_tme = _RE_TME_PRIV_LINK.search(s)
    if m_tme:
        cand = f"-100{m_tme.group(1)}"
        return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
    m_priv = _RE_TG_PRIVATEPOST.search(s)
    if m_priv:
        cand = f"-100{m_priv.group(1)}"
        return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
    m_tg = _RE_TG_URI_CHANNEL.search(s)
    if m_tg:
        tg_num = m_tg.group(1).strip()
        if _RE_CHANNEL_ID_CANON.match(tg_num):
            return tg_num
        if re.fullmatch(r"\d{5,18}", tg_num):
            cand = f"-100{tg_num}"
            return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
        return None
    if _RE_CHANNEL_ID_CANON.match(s):
        return s
    if allow_bare_positive and re.fullmatch(r"\d{5,18}", s):
        cand = f"-100{s}"
        return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
    return None


def sanitize_channel_ids_input(raw: str, *, multi: bool = False) -> Tuple[Optional[str], List[str], List[str]]:
    """Normalizes pasted t.me/c/... and tg://... links inside channel fields without altering bare positive IDs.

    Returns (replacement_text_or_None, valid_channel_ids, invalid_or_bare_positive_tokens).
    """
    s = str(raw or "")
    stripped = s.strip()
    if not stripped:
        return None, [], []
    raw_tokens = [t.strip() for t in re.split(r"[\s,;]+", stripped) if t.strip()]
    if not multi and len(raw_tokens) > 1:
        # Single-channel field: try normalizing the whole string first (e.g. a link with surrounding text)
        whole_norm = normalize_telegram_channel_id(stripped, allow_bare_positive=False)
        if whole_norm:
            return (whole_norm if whole_norm != s else None), [whole_norm], []

    out_tokens: List[str] = []
    valid_ids: List[str] = []
    invalid_tokens: List[str] = []
    seen_valid = set()
    converted_explicit = False
    for tok in raw_tokens:
        norm = normalize_telegram_channel_id(tok, allow_bare_positive=False)
        if norm:
            if norm != tok:
                converted_explicit = True
            if norm not in seen_valid:
                seen_valid.add(norm)
                valid_ids.append(norm)
                out_tokens.append(norm)
        else:
            invalid_tokens.append(tok)
            out_tokens.append(tok)

    if not multi and len(valid_ids) == 1 and not invalid_tokens:
        cand = valid_ids[0]
        if converted_explicit or s != cand:
            return cand, valid_ids, invalid_tokens
        return None, valid_ids, invalid_tokens

    if multi and valid_ids and (converted_explicit or (not invalid_tokens and bool(re.search(r"[\s;]", stripped)))):
        cand = ",".join(out_tokens)
        if cand != s:
            return cand, valid_ids, invalid_tokens
    return None, valid_ids, invalid_tokens


def _collect_channel_ids_from_json_obj(obj: object, counts: Dict[str, int]) -> None:
    """Recursively extracts and normalizes Telegram channel IDs from a parsed catalog JSON object."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            k_low = str(k or "").strip().lower()
            if k_low in _CATALOG_CHANNEL_KEYS:
                norm = normalize_telegram_channel_id(v, allow_bare_positive=True)
                if norm:
                    counts[norm] = counts.get(norm, 0) + 1
            elif k_low in _CATALOG_URI_KEYS and isinstance(v, str):
                norm = normalize_telegram_channel_id(v, allow_bare_positive=False)
                if norm:
                    counts[norm] = counts.get(norm, 0) + 1
            elif isinstance(v, (dict, list)):
                _collect_channel_ids_from_json_obj(v, counts)
            elif isinstance(v, str) and ("-100" in v or "t.me/c/" in v or "tg://" in v):
                for m in _RE_RAW_SCAN_COMBINED.finditer(v):
                    is_kv = bool(m.group("kv"))
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok, allow_bare_positive=is_kv)
                    if norm:
                        counts[norm] = counts.get(norm, 0) + 1
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, (dict, list)):
                _collect_channel_ids_from_json_obj(item, counts)
            elif isinstance(item, str) and ("-100" in item or "t.me/c/" in item or "tg://" in item):
                for m in _RE_RAW_SCAN_COMBINED.finditer(item):
                    is_kv = bool(m.group("kv"))
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok, allow_bare_positive=is_kv)
                    if norm:
                        counts[norm] = counts.get(norm, 0) + 1


def format_catalog_bytes_human(num_bytes: int) -> str:
    """Formats byte totals concisely in German decimal style (TB / GB / MB)."""
    val = max(0, int(num_bytes or 0))
    if val >= 1024 ** 4:
        return f"{val / (1024 ** 4):.2f} TB".replace(".", ",")
    if val >= 1024 ** 3:
        return f"{val / (1024 ** 3):.1f} GB".replace(".", ",")
    if val >= 1024 ** 2:
        return f"{val / (1024 ** 2):.1f} MB".replace(".", ",")
    return f"{val} B"


def _fmt_int_de(num: int) -> str:
    return f"{int(num):,}".replace(",", ".")


def detect_contiguous_channel_msg_ranges(details: List[Dict[str, object]]) -> List[Tuple[str, int, str, int]]:
    """Detects channel pairs whose Telegram bot_api_message_id ranges continue directly after one another."""
    ranged: List[Tuple[int, int, str]] = []
    for d in details:
        cid = str(d.get("channel_id") or "")
        lo = d.get("min_msg")
        hi = d.get("max_msg")
        if cid and isinstance(lo, int) and isinstance(hi, int) and hi >= lo:
            ranged.append((lo, hi, cid))
    ranged.sort(key=lambda t: (t[0], t[1]))
    hits: List[Tuple[str, int, str, int]] = []
    for i in range(len(ranged) - 1):
        _lo1, hi1, cid1 = ranged[i]
        lo2, _hi2, cid2 = ranged[i + 1]
        if cid1 != cid2 and hi1 < lo2 <= hi1 + 10000:
            hits.append((cid1, hi1, cid2, lo2))
    return hits


def scan_channel_details_from_catalog(file_path: str, max_samples: int = 3) -> List[Dict[str, object]]:
    """Streams a local catalog file (.ndjson/.json/.csv) and collects per-channel stats and sample titles/links."""
    p = Path(file_path)
    if not file_path or not p.is_file():
        return []
    stats: Dict[str, Dict[str, object]] = {}
    titles: Dict[str, str] = {}

    def _ensure_bucket(cid: str) -> Dict[str, object]:
        st = stats.get(cid)
        if st is None:
            st = {
                "channel_id": cid,
                "count": 0,
                "movies": set(),
                "tv": set(),
                "bytes": 0,
                "min_msg": None,
                "max_msg": None,
                "samples": [],
                "_sample_ids": set(),
            }
            stats[cid] = st
        return st

    try:
        with p.open("r", encoding="utf-8", errors="ignore") as fh:
            for line in fh:
                stripped = line.strip()
                if not stripped:
                    continue
                parsed_json = None
                if stripped.startswith("{") and stripped.endswith("}"):
                    try:
                        parsed_json = json.loads(stripped)
                    except Exception:
                        parsed_json = None
                if isinstance(parsed_json, dict):
                    mid = str(parsed_json.get("media_id") or "").strip()
                    mtype = str(parsed_json.get("media_type") or "").strip().lower()
                    meta = parsed_json.get("meta")
                    if mid and isinstance(meta, dict) and meta.get("title"):
                        yr = meta.get("year")
                        yr_txt = f" ({yr})" if yr else ""
                        titles[mid] = f"{str(meta.get('title')).strip()}{yr_txt}"
                    line_counts: Dict[str, int] = {}
                    _collect_channel_ids_from_json_obj(parsed_json, line_counts)
                    for cid, c_add in line_counts.items():
                        st = _ensure_bucket(cid)
                        st["count"] = int(st["count"]) + c_add
                    # Collect chunk-level sizes, msg-id ranges, unique titles and sample t.me/c links
                    srcs: List[object] = []
                    raw_s = parsed_json.get("sources")
                    raw_sp = parsed_json.get("sources_payload")
                    if isinstance(raw_s, dict) and isinstance(raw_s.get("sources"), list):
                        srcs = raw_s["sources"]
                    elif isinstance(raw_sp, dict) and isinstance(raw_sp.get("sources"), list):
                        srcs = raw_sp["sources"]
                    for s_obj in srcs:
                        if not isinstance(s_obj, dict):
                            continue
                        chunks = s_obj.get("chunks")
                        if not isinstance(chunks, list):
                            continue
                        for ch in chunks:
                            if not isinstance(ch, dict):
                                continue
                            norm_cid = normalize_telegram_channel_id(ch.get("channel_id"), allow_bare_positive=True)
                            if not norm_cid:
                                continue
                            st = _ensure_bucket(norm_cid)
                            try:
                                bsz = int(ch.get("byte_size") or 0)
                                if bsz > 0:
                                    st["bytes"] = int(st["bytes"]) + bsz
                            except Exception:
                                pass
                            msg_id = ch.get("bot_api_message_id")
                            msg_int: Optional[int] = None
                            if isinstance(msg_id, int) and msg_id > 0:
                                msg_int = msg_id
                                cur_min = st["min_msg"]
                                cur_max = st["max_msg"]
                                st["min_msg"] = msg_id if cur_min is None else min(int(cur_min), msg_id)
                                st["max_msg"] = msg_id if cur_max is None else max(int(cur_max), msg_id)
                            if mid:
                                if mtype == "movie":
                                    st["movies"].add(mid)  # type: ignore[union-attr]
                                elif mtype == "tv":
                                    st["tv"].add(mid)  # type: ignore[union-attr]
                                sample_list: List[Dict[str, object]] = st["samples"]  # type: ignore[assignment]
                                sample_ids: set = st["_sample_ids"]  # type: ignore[assignment]
                                if len(sample_list) < max_samples and mid not in sample_ids:
                                    sample_ids.add(mid)
                                    label_title = titles.get(mid, mid)
                                    ep_tag = ""
                                    if mtype == "tv":
                                        sn = parsed_json.get("season")
                                        en = parsed_json.get("episode")
                                        if sn is not None and en is not None:
                                            ep_tag = f" S{sn}E{en}"
                                    short_cid = norm_cid[4:] if norm_cid.startswith("-100") else norm_cid.lstrip("-")
                                    url = f"https://t.me/c/{short_cid}/{msg_int}" if msg_int else f"https://t.me/c/{short_cid}/"
                                    sample_list.append({
                                        "media_id": mid,
                                        "title": f"{label_title}{ep_tag}",
                                        "media_type": mtype,
                                        "msg_id": msg_int,
                                        "url": url,
                                    })
                    continue
                for m in _RE_RAW_SCAN_COMBINED.finditer(stripped):
                    is_kv = bool(m.group("kv"))
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok, allow_bare_positive=is_kv)
                    if norm:
                        st = _ensure_bucket(norm)
                        st["count"] = int(st["count"]) + 1
    except Exception:
        return []

    out: List[Dict[str, object]] = []
    for cid, st in stats.items():
        out.append({
            "channel_id": cid,
            "count": int(st["count"]),
            "movies": len(st["movies"]),  # type: ignore[arg-type]
            "tv": len(st["tv"]),  # type: ignore[arg-type]
            "bytes": int(st["bytes"]),
            "min_msg": st["min_msg"],
            "max_msg": st["max_msg"],
            "samples": list(st["samples"]),  # type: ignore[arg-type]
        })
    out.sort(key=lambda d: (-int(d["count"]), str(d["channel_id"])))
    return out


def scan_channel_ids_from_catalog(file_path: str) -> List[Tuple[str, int]]:
    """Streams a local catalog file (.ndjson/.json/.csv) and counts canonical Telegram channel IDs (-100...)."""
    return [(str(d["channel_id"]), int(d["count"])) for d in scan_channel_details_from_catalog(file_path, max_samples=0)]


def detect_catalog_ndjson_path(configured_path: str, repo_dir: str) -> Optional[str]:
    """Finds an existing local catalog file (.ndjson/.db/.json/.csv) without scanning external dirs."""
    candidates: List[Path] = []
    if configured_path and configured_path.strip():
        candidates.append(Path(configured_path.strip()))
    search_dirs: List[Path] = []
    if repo_dir and repo_dir.strip():
        r = Path(repo_dir.strip())
        search_dirs.extend([r.parent, r])
    search_dirs.append(DEFAULT_VAULT_DIR.parent)
    catalog_names = ("catalog.ndjson", "catalog.db", "catalog.json", "catalog.csv")
    for base_dir in search_dirs:
        for fname in catalog_names:
            candidates.append(base_dir / fname)
    for cand in candidates:
        try:
            if cand.is_file():
                return str(cand)
        except Exception:
            continue
    return None


def build_storage_channels_upsert_sql(
    channel_ids: List[str],
    role: str = "storage",
    zone: str = "eu-central",
    now_ms: Optional[int] = None,
) -> Tuple[str, List[str]]:
    """Builds D1-safe idempotent INSERT..ON CONFLICT statements (no BEGIN/COMMIT) for canonical -100... channel IDs."""
    safe_role = role if role in ("storage", "airlock", "admin") else "storage"
    safe_zone = zone if re.match(r"^[a-zA-Z0-9_-]{1,32}$", str(zone or "")) else "eu-central"
    ts_ms = int(time.time() * 1000) if now_ms is None else int(now_ms)
    valid_ids: List[str] = []
    seen = set()
    for raw_cid in channel_ids:
        norm = normalize_telegram_channel_id(raw_cid)
        if not norm or not _RE_CHANNEL_ID_CANON.match(norm) or norm in seen:
            continue
        seen.add(norm)
        valid_ids.append(norm)
    stmts = [
        (
            f"INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) "
            f"VALUES ('{cid}', '{safe_role}', '{safe_zone}', 1, 2, 1, 'healthy', 0, {ts_ms}) "
            f"ON CONFLICT(channel_id) DO UPDATE SET role = excluded.role, is_active = 1, health_status = 'healthy';"
        )
        for cid in valid_ids
    ]
    return "\n".join(stmts), valid_ids


def build_storage_channels_insert_ignore_sql(
    channel_ids: List[str],
    role: str = "storage",
    zone: str = "eu-central",
    now_ms: Optional[int] = None,
) -> Tuple[str, List[str]]:
    """Builds D1-safe INSERT OR IGNORE statements so auto-sync never overrides admin-disabled or airlock channels."""
    safe_role = role if role in ("storage", "airlock", "admin") else "storage"
    safe_zone = zone if re.match(r"^[a-zA-Z0-9_-]{1,32}$", str(zone or "")) else "eu-central"
    ts_ms = int(time.time() * 1000) if now_ms is None else int(now_ms)
    valid_ids: List[str] = []
    seen = set()
    for raw_cid in channel_ids:
        norm = normalize_telegram_channel_id(raw_cid)
        if not norm or not _RE_CHANNEL_ID_CANON.match(norm) or norm in seen:
            continue
        seen.add(norm)
        valid_ids.append(norm)
    if not valid_ids:
        return "", []
    tuples = [
        f"('{cid}', '{safe_role}', '{safe_zone}', 1, 2, 1, 'healthy', 0, {ts_ms})"
        for cid in valid_ids
    ]
    sql = (
        "INSERT OR IGNORE INTO storage_channels "
        "(channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at) "
        f"VALUES {', '.join(tuples)};"
    )
    return sql, valid_ids


def detect_android_apk_version(repo_dir: str) -> str:
    gradle_path = Path(repo_dir) / "android-app" / "app" / "build.gradle.kts"
    if gradle_path.is_file():
        try:
            raw = gradle_path.read_text(encoding="utf-8")
            m = re.search(r'(?:appVersionName|versionName)\s*=\s*"([^"]+)"', raw)
            if m and m.group(1).strip():
                return m.group(1).strip()
        except Exception:
            pass
    return "1.0.0"


def detect_github_repo_from_git(repo_dir: str) -> str:
    git_cfg = Path(repo_dir) / ".git" / "config"
    if git_cfg.is_file():
        try:
            raw = git_cfg.read_text(encoding="utf-8")
            m = re.search(r"github\.com[:/]([A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+?)(?:\.git)?\s*$", raw, re.M)
            if m:
                return m.group(1).strip()
        except Exception:
            pass
    return ""


def fetch_telegram_bot_username(token: str) -> Optional[str]:
    clean = extract_telegram_bot_token(token) or token.strip()
    if not clean or ":" not in clean:
        return None
    try:
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{clean}/getMe",
            headers={"User-Agent": "TelePort-Setup-Studio/1.0"},
        )
        with urllib.request.urlopen(req, timeout=6) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
            if isinstance(data, dict) and data.get("ok") and isinstance(data.get("result"), dict):
                uname = str(data["result"].get("username") or "").strip().lstrip("@")
                return uname or None
    except Exception:
        pass
    return None


def fetch_telegram_bot_updates_chats(
    token: str,
    timeout: float = 8.0,
) -> Tuple[Optional[Dict[str, List[Dict[str, str]]]], Optional[str]]:
    """Reads recent Telegram getUpdates entries to propose user IDs (/start) and channel/group IDs."""
    clean = extract_telegram_bot_token(token)
    if not clean:
        return None, "INVALID_TOKEN"
    try:
        req = urllib.request.Request(
            f"https://api.telegram.org/bot{clean}/getUpdates?limit=25",
            headers={"User-Agent": "TelePort-Setup-Studio/1.0"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            data = json.loads(resp.read().decode("utf-8", errors="replace"))
    except urllib.error.HTTPError as he:
        if he.code == 409:
            return None, "WEBHOOK_ACTIVE"
        if he.code in (401, 404):
            return None, "INVALID_TOKEN"
        return None, f"HTTP {he.code}"
    except Exception as exc:
        return None, redact_sensitive_log_text(str(exc))

    if not isinstance(data, dict) or not data.get("ok"):
        return None, "Telegram hat die Abfrage abgelehnt"

    users_by_id: Dict[str, Dict[str, str]] = {}
    channels_by_id: Dict[str, Dict[str, str]] = {}

    def _record_user(user_obj: object, text_preview: str = "") -> None:
        if not isinstance(user_obj, dict) or user_obj.get("is_bot"):
            return
        uid = str(user_obj.get("id") or "").strip()
        if not re.fullmatch(r"\d{3,20}", uid):
            return
        name = " ".join(
            p for p in (str(user_obj.get("first_name") or "").strip(), str(user_obj.get("last_name") or "").strip()) if p
        )
        uname = str(user_obj.get("username") or "").strip().lstrip("@")
        is_start = text_preview.strip().lower().startswith("/start")
        prev = users_by_id.get(uid)
        if prev is None or is_start:
            users_by_id[uid] = {
                "id": uid,
                "name": name or (f"@{uname}" if uname else f"Nutzer {uid}"),
                "username": uname,
                "note": "/start gesendet" if is_start else (text_preview.strip()[:40] or "Nachricht an Bot"),
            }

    def _record_chat(chat_obj: object, note: str = "") -> None:
        if not isinstance(chat_obj, dict):
            return
        ctype = str(chat_obj.get("type") or "").strip().lower()
        cid = str(chat_obj.get("id") or "").strip()
        if ctype == "private":
            _record_user(chat_obj, note)
            return
        if ctype in ("channel", "supergroup", "group"):
            norm = normalize_telegram_channel_id(cid, allow_bare_positive=False)
            if not norm:
                return
            title = str(chat_obj.get("title") or "").strip() or norm
            uname = str(chat_obj.get("username") or "").strip().lstrip("@")
            channels_by_id[norm] = {
                "id": norm,
                "title": title,
                "username": uname,
                "type": ctype,
                "note": note or ctype,
            }

    for upd in reversed(data.get("result") or []):
        if not isinstance(upd, dict):
            continue
        for msg_key in ("message", "edited_message", "channel_post", "edited_channel_post"):
            msg = upd.get(msg_key)
            if isinstance(msg, dict):
                txt = str(msg.get("text") or msg.get("caption") or "").strip()
                if msg.get("from"):
                    _record_user(msg.get("from"), txt)
                if msg.get("chat"):
                    _record_chat(msg.get("chat"), "Kanal-Post" if "channel" in msg_key else txt[:40])
        for mem_key in ("my_chat_member", "chat_member"):
            mem = upd.get(mem_key)
            if isinstance(mem, dict):
                if mem.get("from"):
                    _record_user(mem.get("from"), "Bot hinzugefügt")
                if mem.get("chat"):
                    _record_chat(mem.get("chat"), "Bot-Mitgliedschaft")

    users_list = sorted(
        users_by_id.values(),
        key=lambda u: (0 if u.get("note") == "/start gesendet" else 1, u.get("id", "")),
    )
    channels_list = list(channels_by_id.values())
    return {"users": users_list, "channels": channels_list}, None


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

