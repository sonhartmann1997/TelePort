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
from typing import Dict, Iterator, List, Optional, Tuple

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

_LOG_REDACT_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"(#(?:inv|card|tp_invite)=)[A-Za-z0-9._%-]{8,}"), r"\1[REDACTED]"),
    (re.compile(r"\bTPKEY1(?::|%3[Aa])[A-Za-z0-9._%-]{8,}"), "TPKEY1:[REDACTED]"),
    (re.compile(r"\btpgp_[A-Za-z0-9_-]{8,}"), "tpgp_[REDACTED]"),
    (re.compile(r"([?&](?:api_key|apikey)=)[^&\s\"']+", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{12,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"(?i)(?<=bot)\d{6,12}:[A-Za-z0-9_-]{25,}\b|\b\d{6,12}:[A-Za-z0-9_-]{25,}\b"), "[TG_BOT_TOKEN_REDACTED]"),
    (
        re.compile(
            r'("(?:claim_token|magic_link|copyable_code|pass_token|user_psk|live_app_key|api_hash|private_key|admin_priv_key|session_token|tpkey_code|pwa_invite_link|whatsapp_share_text|telegram_share_text)"\s*:\s*")[^"]+(")',
            re.IGNORECASE,
        ),
        r"\1[REDACTED]\2",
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


def save_vault_secrets_0600(vault_dir: str, updates: Dict[str, str]) -> bool:
    """Merges non-empty user fields atomically (chmod 0600) into cloudflare-worker-secrets.json."""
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
            changed = False
            for k, v in updates.items():
                clean_k = str(k).strip()
                clean_v = str(v).strip()
                if not clean_k or not clean_v or clean_k in FORBIDDEN_VAULT_CF_KEYS:
                    continue
                if existing.get(clean_k) != clean_v:
                    existing[clean_k] = clean_v
                    changed = True
            if not changed and p.is_file():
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
_RE_TG_URI_CHANNEL = re.compile(r"tg://(-?\d{5,20})(?:/\d+)?", re.IGNORECASE)
_RE_RAW_SCAN_COMBINED = re.compile(
    r'(?P<tme>t\.me/c/\d{5,18})'
    r'|(?P<tg>tg://-?\d{5,20}(?:/\d+)?)'
    r'|(?:"(?:channel_id|chat_id|tg_channel_id|tg_chat_id|storage_channel_id|supergroup_id|migrate_to_chat_id|migrated_to_chat_id)"\s*:\s*"?(?P<kv>-?\d{5,18})"?)'
    r'|(?P<neg100>-100\d{5,18})',
    re.IGNORECASE,
)


def normalize_telegram_channel_id(raw_val: object) -> Optional[str]:
    """Normalizes Telegram channel/export IDs, t.me/c/... links, or tg:// URIs to canonical -100<digits>."""
    if raw_val is None or isinstance(raw_val, bool):
        return None
    s = str(raw_val).strip()
    if not s or s.startswith("@"):
        return None
    m_tme = _RE_TME_PRIV_LINK.search(s)
    if m_tme:
        cand = f"-100{m_tme.group(1)}"
        return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
    m_tg = _RE_TG_URI_CHANNEL.search(s)
    if m_tg:
        s = m_tg.group(1)
    if _RE_CHANNEL_ID_CANON.match(s):
        return s
    clean_digits = s.lstrip("+-")
    if re.match(r"^\d{5,18}$", clean_digits):
        cand = f"-100{clean_digits}"
        return cand if _RE_CHANNEL_ID_CANON.match(cand) else None
    return None


def _collect_channel_ids_from_json_obj(obj: object, counts: Dict[str, int]) -> None:
    """Recursively extracts and normalizes Telegram channel IDs from a parsed catalog JSON object."""
    if isinstance(obj, dict):
        for k, v in obj.items():
            k_low = str(k or "").strip().lower()
            if k_low in _CATALOG_CHANNEL_KEYS:
                norm = normalize_telegram_channel_id(v)
                if norm:
                    counts[norm] = counts.get(norm, 0) + 1
            elif k_low in _CATALOG_URI_KEYS and isinstance(v, str):
                norm = normalize_telegram_channel_id(v)
                if norm:
                    counts[norm] = counts.get(norm, 0) + 1
            elif isinstance(v, (dict, list)):
                _collect_channel_ids_from_json_obj(v, counts)
            elif isinstance(v, str) and ("-100" in v or "t.me/c/" in v or "tg://" in v):
                for m in _RE_RAW_SCAN_COMBINED.finditer(v):
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok)
                    if norm:
                        counts[norm] = counts.get(norm, 0) + 1
    elif isinstance(obj, list):
        for item in obj:
            if isinstance(item, (dict, list)):
                _collect_channel_ids_from_json_obj(item, counts)
            elif isinstance(item, str) and ("-100" in item or "t.me/c/" in item or "tg://" in item):
                for m in _RE_RAW_SCAN_COMBINED.finditer(item):
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok)
                    if norm:
                        counts[norm] = counts.get(norm, 0) + 1


def scan_channel_ids_from_catalog(file_path: str) -> List[Tuple[str, int]]:
    """Streams a local catalog file (.ndjson/.json/.csv) and counts canonical Telegram channel IDs (-100...)."""
    p = Path(file_path)
    if not file_path or not p.is_file():
        return []
    counts: Dict[str, int] = {}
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
                    _collect_channel_ids_from_json_obj(parsed_json, counts)
                    continue
                for m in _RE_RAW_SCAN_COMBINED.finditer(stripped):
                    raw_tok = m.group("tme") or m.group("tg") or m.group("kv") or m.group("neg100")
                    norm = normalize_telegram_channel_id(raw_tok)
                    if norm:
                        counts[norm] = counts.get(norm, 0) + 1
    except Exception:
        return []
    return sorted(counts.items(), key=lambda kv: (-kv[1], kv[0]))


def detect_catalog_ndjson_path(configured_path: str, repo_dir: str) -> Optional[str]:
    """Finds an existing local catalog.ndjson (or configured catalog file) without scanning external dirs."""
    candidates: List[Path] = []
    if configured_path and configured_path.strip():
        candidates.append(Path(configured_path.strip()))
    if repo_dir and repo_dir.strip():
        r = Path(repo_dir.strip())
        candidates.append(r.parent / "catalog.ndjson")
        candidates.append(r / "catalog.ndjson")
    candidates.append(DEFAULT_VAULT_DIR.parent / "catalog.ndjson")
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
    clean = token.strip()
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


def _log_studio_warning(msg: str) -> None:
    """Logs a redacted warning to studio.log (0600) and stderr without crashing callers."""
    ts = time.strftime("%H:%M:%S")
    safe_msg = redact_sensitive_log_text(msg)
    line = f"[{ts}] [WARN] {safe_msg}\n"
    try:
        with _STUDIO_LOG_LOCK:
            STUDIO_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
            os.chmod(STUDIO_LOG_FILE.parent, 0o700)
            fd = os.open(str(STUDIO_LOG_FILE), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(line)
            os.chmod(STUDIO_LOG_FILE, 0o600)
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
                if vars_obj.get("APK_VERSION"):
                    info["apk_version"] = str(vars_obj["APK_VERSION"]).strip()
                if vars_obj.get("APK_GITHUB_REPO"):
                    info["github_repo"] = str(vars_obj["APK_GITHUB_REPO"]).strip()
                if vars_obj.get("PAIRING_POW_DIFFICULTY") is not None:
                    info["pairing_pow_difficulty"] = str(vars_obj["PAIRING_POW_DIFFICULTY"]).strip()
                if vars_obj.get("R2_SNAPSHOT_BUCKET"):
                    info["r2_snapshot_bucket"] = str(vars_obj["R2_SNAPSHOT_BUCKET"]).strip()
                if vars_obj.get("R2_SNAPSHOT_PUBLIC_URL"):
                    info["r2_snapshot_public_url"] = str(vars_obj["R2_SNAPSHOT_PUBLIC_URL"]).strip().rstrip("/")
            break
        except Exception as exc:
            _log_studio_warning(f"read_project_settings: Fehler beim Parsen von {fpath}: {exc}")
    # Also support wrangler.toml if present for R2_SNAPSHOT_PUBLIC_URL / bucket_name
    toml_path = Path(repo_dir) / "wrangler.toml"
    if toml_path.is_file():
        try:
            raw_toml = toml_path.read_text(encoding="utf-8")
            if not info["r2_snapshot_public_url"]:
                m_url = re.search(r'^\s*R2_SNAPSHOT_PUBLIC_URL\s*=\s*"([^"]+)"', raw_toml, flags=re.M)
                if m_url:
                    info["r2_snapshot_public_url"] = m_url.group(1).strip().rstrip("/")
            if not info["r2_snapshot_bucket"]:
                m_bkt = re.search(r'^\s*(?:R2_SNAPSHOT_BUCKET|bucket_name)\s*=\s*"([^"]+)"', raw_toml, flags=re.M)
                if m_bkt:
                    info["r2_snapshot_bucket"] = m_bkt.group(1).strip()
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


def sync_wrangler_vars(repo_dir: str, vars_map: Dict[str, str]) -> bool:
    """Safely updates or inserts public keys inside the 'vars' block of wrangler.jsonc."""
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = raw
        missing_entries: List[str] = []
        for k, v in vars_map.items():
            escaped_val = json.dumps(str(v))
            pattern = re.compile(rf'("{re.escape(k)}"\s*:\s*)"(?:\\.|[^"\\])*"')
            if pattern.search(updated):
                updated = pattern.sub(lambda m, ev=escaped_val: m.group(1) + ev, updated, count=1)
            else:
                missing_entries.append(f'    {json.dumps(str(k))}: {escaped_val}')
        if missing_entries:
            vars_block = re.search(r'("vars"\s*:\s*\{)([^}]*)(\})', updated, flags=re.S)
            if vars_block:
                inner = vars_block.group(2).rstrip()
                sep = "," if inner.strip() and not inner.rstrip().endswith(",") else ""
                insertion = f"{inner}{sep}\n" + ",\n".join(missing_entries) + "\n  "
                updated = updated[: vars_block.start(2)] + insertion + updated[vars_block.end(2) :]
        if updated != raw:
            _atomic_write_text_preserve_mode(fpath, updated)
            return True
    return False


def sync_wrangler_d1_id(repo_dir: str, db_name: str, uuid: str) -> bool:
    """Automatically updates database_name & database_id inside wrangler.jsonc so users never edit JSON manually."""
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


def sync_wrangler_github_apk_vars(repo_dir: str, github_repo: str) -> bool:
    """Automatically sets APK_GITHUB_REPO & APK_DOWNLOAD_URL inside wrangler.jsonc."""
    clean = github_repo.strip().strip("/")
    if not clean or "/" not in clean:
        return False
    dl_url = f"https://github.com/{clean}/releases/latest/download/TelePort-Universal.apk"
    clean_json = json.dumps(clean)
    dl_json = json.dumps(dl_url)
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = re.sub(
            r'("APK_GITHUB_REPO"\s*:\s*)"(?:\\.|[^"\\])*"',
            lambda m: m.group(1) + clean_json,
            raw,
            count=1,
        )
        updated = re.sub(
            r'("APK_DOWNLOAD_URL"\s*:\s*)"(?:\\.|[^"\\])*"',
            lambda m: m.group(1) + dl_json,
            updated,
            count=1,
        )
        if updated != raw:
            _atomic_write_text_preserve_mode(fpath, updated)
            return True
    return False


def load_config() -> Dict[str, str]:
    repo_default = detect_default_repo_dir()
    proj = read_project_settings(repo_default)
    worker_default = proj["worker_url"] or "https://teleport.sonhartmann-1997.workers.dev"
    defaults = {
        "repo_dir": repo_default,
        "vault_dir": str(DEFAULT_VAULT_DIR),
        "backup_dir": str(DEFAULT_BACKUP_DIR),
        "chunks_dir": str(DEFAULT_CHUNKS_DIR),
        "state_file": str(DEFAULT_STATE_FILE),
        "db_name": proj["db_name"] or "teleport-db",
        "worker_url": worker_default,
        "allowed_origins": proj["allowed_origins"] or worker_default,
        "environment": proj["environment"] or "production",
        "apk_version": proj["apk_version"] or "1.0.0",
        "github_repo": proj["github_repo"] or "",
        "pairing_pow_difficulty": proj["pairing_pow_difficulty"] or "16",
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
    }
    try:
        if CONFIG_FILE.is_file():
            loaded = json.loads(CONFIG_FILE.read_text(encoding="utf-8"))
            if isinstance(loaded, dict):
                defaults.update({k: str(v) for k, v in loaded.items() if isinstance(v, str)})
    except Exception:
        pass

    # Auto-heal stale repo_dir (e.g. old non-git backup folder without node_modules) to active git repo
    saved_repo = Path(defaults.get("repo_dir", ""))
    default_repo_path = Path(repo_default)
    if (
        not (saved_repo / "package.json").is_file()
        or (
            not (saved_repo / ".git").exists()
            and (default_repo_path / ".git").exists()
            and (default_repo_path / "package.json").is_file()
        )
    ):
        defaults["repo_dir"] = repo_default

    # Auto-heal stale legacy predictable /tmp/teleport-import/chunks default to private 0700 state dir
    saved_chunks = str(defaults.get("chunks_dir", "")).strip()
    if not saved_chunks or saved_chunks.rstrip("/") == "/tmp/teleport-import/chunks":
        defaults["chunks_dir"] = str(DEFAULT_CHUNKS_DIR)

    return defaults


def save_config(cfg: Dict[str, str]) -> None:
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        CONFIG_FILE.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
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
