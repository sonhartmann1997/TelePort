#!/usr/bin/env python3
"""
TelePort Setup Studio — Anfängerfreundlicher Schritt-für-Schritt-Assistent (GTK4 / Libadwaita).

Kein Fachjargon, maximaler Auto-Fill, 1-Klick-Abläufe:
  0. Start               — Einfache Checkliste, alles automatisch erkannt
  1. Schlüssel & Backup  — 1 Klick für alle Schlüssel + 1 Klick für verschlüsseltes Backup
  2. Cloudflare          — Anmelden, Datenbank prüfen, Zugangsdaten senden, Server starten
  3. Android-App (GitHub)— Bei GitHub anmelden, App-Signatur senden, APK bauen lassen
  4. Filme hochladen     — Datei wählen → 1 Klick „Verschlüsseln & hochladen“ (mit Delta-Abgleich)
  5. Notfall & Backup    — Schlüssel wiederherstellen, Datenbanksicherung & Verbindungstest
"""

import base64
import hashlib
import hmac
import ipaddress
import json
import os
import re
import secrets
import shutil
import socket
import subprocess
import sys
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Callable, Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, Gdk, Gio, GLib, Gtk  # noqa: E402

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
DEFAULT_CHUNKS_DIR = Path("/tmp/teleport-import/chunks")
LOCAL_GH_BIN = str(HOME / ".local" / "bin" / "gh")

FORBIDDEN_VAULT_CF_KEYS = {
    "ADMIN_ED25519_PRIVATE_KEY",
    "LIVE_APP_KEY",
    "APP_KEY",
    "USER_PSK",
    "DEVICE_PSK",
    "USER_PRIVATE_KEY",
}

_LOG_REDACT_PATTERNS: List[Tuple[re.Pattern, str]] = [
    (re.compile(r"(#(?:inv|card)=)[A-Za-z0-9._-]{8,}"), r"\1[REDACTED]"),
    (re.compile(r"\bTPKEY1:[A-Za-z0-9._-]{8,}"), "TPKEY1:[REDACTED]"),
    (re.compile(r"\btpgp_[A-Za-z0-9_-]{8,}"), "tpgp_[REDACTED]"),
    (re.compile(r"(Bearer\s+)[A-Za-z0-9._-]{12,}", re.IGNORECASE), r"\1[REDACTED]"),
    (re.compile(r"\b\d{6,12}:[A-Za-z0-9_-]{25,}\b"), "[TG_BOT_TOKEN_REDACTED]"),
    (
        re.compile(
            r'("(?:claim_token|magic_link|copyable_code|pass_token|user_psk|live_app_key|api_hash|private_key|admin_priv_key|session_token|whatsapp_share_text|telegram_share_text)"\s*:\s*")[^"]+(")',
            re.IGNORECASE,
        ),
        r"\1[REDACTED]\2",
    ),
]


_STUDIO_LOG_LOCK = threading.Lock()


def redact_sensitive_log_text(text: str) -> str:
    """Masks tokens, invite secrets, and key material before writing to studio.log or UI logs."""
    out = str(text or "")
    for pat, repl in _LOG_REDACT_PATTERNS:
        out = pat.sub(repl, out)
    return out


def load_vault_secrets_0600(vault_dir: str) -> Dict[str, str]:
    """Reads locally saved Cloudflare Worker secrets/tokens from the 0600 vault file."""
    p = Path(vault_dir) / "cloudflare-worker-secrets.json"
    if not p.is_file():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            return {str(k).strip(): str(v).strip() for k, v in raw.items() if isinstance(v, str) and v.strip()}
    except Exception:
        pass
    return {}


def save_vault_secrets_0600(vault_dir: str, updates: Dict[str, str]) -> bool:
    """Merges non-empty user fields atomically (chmod 0600) into cloudflare-worker-secrets.json."""
    try:
        vdir = Path(vault_dir)
        vdir.mkdir(parents=True, exist_ok=True)
        os.chmod(vdir, 0o700)
        p = vdir / "cloudflare-worker-secrets.json"
        existing = load_vault_secrets_0600(vault_dir)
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
        tmp = vdir / "cloudflare-worker-secrets.json.tmp"
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(existing, indent=2) + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, p)
        os.chmod(p, 0o600)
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
    if not p.is_file():
        return {}
    try:
        raw = json.loads(p.read_text(encoding="utf-8"))
        if isinstance(raw, dict):
            out: Dict[str, Dict[str, str]] = {}
            for k, v in raw.items():
                if isinstance(v, dict):
                    out[str(k)] = {
                        "tg_id": str(v.get("tg_id") or "").strip(),
                        "label": str(v.get("label") or "").strip(),
                    }
            return out
    except Exception:
        pass
    return {}


def save_admin_contact_0600(vault_dir: str, tg_id: str, label: str = "") -> Optional[str]:
    """Saves tg_id + optional nickname locally (chmod 0600) indexed by its local user_hash."""
    uh = compute_user_hash_local(vault_dir, tg_id)
    if not uh:
        return None
    try:
        vdir = Path(vault_dir)
        vdir.mkdir(parents=True, exist_ok=True)
        os.chmod(vdir, 0o700)
        contacts = load_admin_contacts_0600(vault_dir)
        prev = contacts.get(uh, {})
        contacts[uh] = {
            "tg_id": tg_id.strip(),
            "label": label.strip() or prev.get("label", ""),
        }
        p = vdir / "admin-contacts.json"
        tmp = vdir / "admin-contacts.json.tmp"
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(contacts, indent=2) + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, p)
        os.chmod(p, 0o600)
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
        vdir = Path(vault_dir)
        vdir.mkdir(parents=True, exist_ok=True)
        os.chmod(vdir, 0o700)
        contacts = load_admin_contacts_0600(vault_dir)
        prev = contacts.get(clean_uh, {})
        next_tg_id = prev.get("tg_id", "") if tg_id is None else str(tg_id).strip()
        contacts[clean_uh] = {
            "tg_id": next_tg_id,
            "label": str(label or "").strip(),
        }
        p = vdir / "admin-contacts.json"
        tmp = vdir / "admin-contacts.json.tmp"
        fd = os.open(str(tmp), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            fh.write(json.dumps(contacts, indent=2) + "\n")
        os.chmod(tmp, 0o600)
        os.replace(tmp, p)
        os.chmod(p, 0o600)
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
            cleaned = re.sub(r"//[^\n]*", "", raw)
            cleaned = re.sub(r"/\*.*?\*/", "", cleaned, flags=re.S)
            cleaned = re.sub(r",\s*([}\]])", r"\1", cleaned)
            data = json.loads(cleaned)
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
        except Exception:
            pass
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
        except Exception:
            pass
    if not info["allowed_origins"] and info["worker_url"]:
        info["allowed_origins"] = info["worker_url"]
    return info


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
            pattern = re.compile(rf'("{re.escape(k)}"\s*:\s*)"[^"]*"')
            if pattern.search(updated):
                updated = pattern.sub(rf"\g<1>{escaped_val}", updated, count=1)
            else:
                missing_entries.append(f'    "{k}": {escaped_val}')
        if missing_entries:
            vars_block = re.search(r'("vars"\s*:\s*\{)([^}]*)(\})', updated, flags=re.S)
            if vars_block:
                inner = vars_block.group(2).rstrip()
                sep = "," if inner.strip() and not inner.rstrip().endswith(",") else ""
                insertion = f"{inner}{sep}\n" + ",\n".join(missing_entries) + "\n  "
                updated = updated[: vars_block.start(2)] + insertion + updated[vars_block.end(2) :]
        if updated != raw:
            fpath.write_text(updated, encoding="utf-8")
            return True
    return False


def sync_wrangler_d1_id(repo_dir: str, db_name: str, uuid: str) -> bool:
    """Automatically updates database_name & database_id inside wrangler.jsonc so users never edit JSON manually."""
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = re.sub(
            r'("database_name"\s*:\s*")[^"]*(")',
            rf"\g<1>{db_name}\g<2>",
            raw,
            count=1,
        )
        updated = re.sub(
            r'("database_id"\s*:\s*")[^"]*(")',
            rf"\g<1>{uuid}\g<2>",
            updated,
            count=1,
        )
        if updated != raw:
            fpath.write_text(updated, encoding="utf-8")
            return True
    return False


def sync_wrangler_github_apk_vars(repo_dir: str, github_repo: str) -> bool:
    """Automatically sets APK_GITHUB_REPO & APK_DOWNLOAD_URL inside wrangler.jsonc."""
    clean = github_repo.strip().strip("/")
    if not clean or "/" not in clean:
        return False
    dl_url = f"https://github.com/{clean}/releases/latest/download/TelePort-Universal.apk"
    for fname in ("wrangler.jsonc", "wrangler.json"):
        fpath = Path(repo_dir) / fname
        if not fpath.is_file():
            continue
        raw = fpath.read_text(encoding="utf-8")
        updated = re.sub(
            r'("APK_GITHUB_REPO"\s*:\s*")[^"]*(")',
            rf"\g<1>{clean}\g<2>",
            raw,
            count=1,
        )
        updated = re.sub(
            r'("APK_DOWNLOAD_URL"\s*:\s*")[^"]*(")',
            rf"\g<1>{dl_url}\g<2>",
            updated,
            count=1,
        )
        if updated != raw:
            fpath.write_text(updated, encoding="utf-8")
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
    return defaults


def save_config(cfg: Dict[str, str]) -> None:
    try:
        CONFIG_DIR.mkdir(parents=True, exist_ok=True)
        CONFIG_FILE.write_text(json.dumps(cfg, indent=2) + "\n", encoding="utf-8")
    except Exception:
        pass


def build_host_command(argv: List[str], cwd: str, extra_env: Optional[Dict[str, str]] = None) -> List[str]:
    if IN_FLATPAK:
        cmd = ["flatpak-spawn", "--host", f"--directory={cwd}"]
        if extra_env:
            for k, v in extra_env.items():
                cmd.append(f"--env={k}={v}")
        cmd.extend(argv)
        return cmd
    return argv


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


STUDIO_CSS = """
.tp-pill {
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 0.82em;
  font-weight: 700;
}
.tp-pill-active {
  background-color: alpha(@success_color, 0.18);
  color: @success_color;
}
.tp-pill-waiting {
  background-color: alpha(@warning_color, 0.24);
  color: @warning_color;
}
.tp-pill-revoked {
  background-color: alpha(@error_color, 0.18);
  color: @error_color;
}
.tp-pill-neutral {
  background-color: alpha(@window_fg_color, 0.12);
  color: @window_fg_color;
}
.tp-step-done {
  color: @success_color;
}
.tp-step-active {
  color: @accent_color;
}
.tp-step-pending {
  opacity: 0.45;
}
.tp-assistant-card {
  border-radius: 12px;
  padding: 12px;
  background-color: alpha(@card_bg_color, 0.85);
}
.tp-qr-frame {
  border-radius: 12px;
  padding: 10px;
  background-color: #ffffff;
}
.tp-danger-text {
  color: @error_color;
}
.tp-timestamp-lbl {
  font-size: 0.85em;
}
.tp-popover-menu button {
  padding: 6px 10px;
}
.tp-pill-vip {
  background-color: rgba(229, 184, 75, 0.22);
  color: #e5b84b;
  border: 1px solid rgba(229, 184, 75, 0.45);
}
.tp-sas-box {
  border-radius: 14px;
  padding: 14px 16px;
  background-color: alpha(@accent_color, 0.12);
  border: 1px solid alpha(@accent_color, 0.35);
}
.tp-sas-symbol {
  font-size: 1.55em;
  font-weight: 800;
}
"""


def normalize_admin_pubkey_b64u(raw: str) -> str:
    return str(raw or "").strip().rstrip("=")


def format_relative_last_seen(epoch_ms: int, now_ms: Optional[int] = None) -> str:
    ts = int(epoch_ms or 0)
    if ts <= 0:
        return "Noch nie"
    now_val = int(time.time() * 1000) if now_ms is None else int(now_ms)
    diff_sec = max(0, (now_val - ts) // 1000)
    if diff_sec < 90:
        return "gerade eben"
    if diff_sec < 3600:
        return f"vor {diff_sec // 60} Min."
    if diff_sec < 86400:
        return f"vor {diff_sec // 3600} Std."
    return time.strftime("%d.%m.%Y %H:%M", time.localtime(ts / 1000.0))


def platform_icon_and_label(platform: str) -> Tuple[str, str]:
    p = str(platform or "").strip().lower()
    if p in ("android_tv", "fire_tv", "tv"):
        return "video-display-symbolic", "Fire TV / Android TV"
    if p in ("android_mobile", "android", "ios"):
        return "phone-symbolic", "Android Handy"
    if p in ("web", "pwa", "tma", "browser"):
        return "web-browser-symbolic", "Web / PWA / TMA"
    return "computer-symbolic", str(platform or "Gerät").strip() or "Gerät"


def device_status_pill_info(dev: dict) -> Tuple[str, str]:
    if bool(dev.get("is_revoked")):
        return "Widerrufen", "tp-pill-revoked"
    if bool(dev.get("has_current_key_envelope")) and not str(dev.get("verification_issue") or "").strip():
        return "Aktiv", "tp-pill-active"
    return "Wartet auf Schlüssel", "tp-pill-waiting"


def count_user_revocations_30d(user_obj: Optional[dict], now_ms: Optional[int] = None) -> Tuple[int, int]:
    if not isinstance(user_obj, dict):
        return 0, 2
    max_30d = int(user_obj.get("max_revocations_30d") or 2)
    if user_obj.get("revocations_last_30d") is not None:
        try:
            return max(0, int(user_obj.get("revocations_last_30d") or 0)), max_30d
        except Exception:
            pass
    now_val = int(time.time() * 1000) if now_ms is None else int(now_ms)
    cutoff = now_val - 30 * 24 * 60 * 60 * 1000
    used = 0
    for d in user_obj.get("devices") or []:
        if not isinstance(d, dict):
            continue
        rev_at = d.get("revoked_at")
        if rev_at is not None:
            try:
                if int(rev_at) > cutoff:
                    used += 1
            except Exception:
                pass
    return used, max_30d


def device_status_bucket(dev: dict) -> str:
    if bool(dev.get("is_revoked")):
        return "revoked"
    if bool(dev.get("has_current_key_envelope")) and not str(dev.get("verification_issue") or "").strip():
        return "active"
    return "waiting"


def invite_status_pill_info(inv: dict, now_ms: Optional[int] = None) -> Tuple[str, str]:
    now_val = int(time.time() * 1000) if now_ms is None else int(now_ms)
    used = int(inv.get("used_count") or 0)
    mx = int(inv.get("max_uses") or 1)
    rev = int(inv.get("is_revoked") or 0) == 1
    exp = int(inv.get("expires_at") or 0)
    if rev:
        return "Widerrufen", "tp-pill-revoked"
    if exp > 0 and exp <= now_val:
        return "Abgelaufen", "tp-pill-waiting"
    if used >= mx:
        return "Aufgebraucht", "tp-pill-neutral"
    return "Aktiv", "tp-pill-active"


def wish_status_pill_info(wish: dict) -> Tuple[str, str]:
    st = str(wish.get("status") or "open").strip().lower()
    if st == "fulfilled":
        return "Erfüllt", "tp-pill-active"
    if st == "dismissed":
        return "Abgelehnt", "tp-pill-revoked"
    return "Offen", "tp-pill-waiting"


def guest_pass_status_pill_info(gp: dict, now_ms: Optional[int] = None) -> Tuple[str, str]:
    now_val = int(time.time() * 1000) if now_ms is None else int(now_ms)
    rev = int(gp.get("is_revoked") or 0) == 1
    exp = int(gp.get("expires_at") or 0)
    if rev:
        return "Widerrufen", "tp-pill-revoked"
    if exp > 0 and exp <= now_val:
        return "Abgelaufen", "tp-pill-waiting"
    rem_h = max(1, int((exp - now_val) // 3600000)) if exp > now_val else 0
    return (f"Aktiv (~{rem_h}h)" if rem_h > 0 else "Aktiv"), "tp-pill-active"


def channel_status_pill_info(item: dict) -> Tuple[str, str]:
    active = int(item.get("is_active") or 0) == 1
    health = str(item.get("health_status") or "healthy").strip().lower()
    fails = int(item.get("fail_count") or 0)
    if not active:
        return "Pausiert", "tp-pill-neutral"
    if health != "healthy" or fails > 0:
        return (f"Fehler ({fails})" if fails > 0 else "Warnung"), "tp-pill-revoked"
    return "Aktiv", "tp-pill-active"


def bot_status_pill_info(bot: dict, now_ms: Optional[int] = None) -> Tuple[str, str]:
    now_val = int(time.time() * 1000) if now_ms is None else int(now_ms)
    flood = int(bot.get("flood_until") or 0)
    if flood > now_val:
        return "429-Pause", "tp-pill-waiting"
    if int(bot.get("is_active") or 0) == 1:
        return "Bereit", "tp-pill-active"
    return "Inaktiv", "tp-pill-neutral"


def proposal_status_pill_info(prop: dict) -> Tuple[str, str]:
    st = str(prop.get("status") or "pending").strip().lower()
    if st == "approved":
        return "Genehmigt", "tp-pill-active"
    if st == "rejected":
        return "Abgelehnt", "tp-pill-revoked"
    return "Offen", "tp-pill-waiting"


def filter_cockpit_users_and_devices(
    users: List[dict],
    contacts: Dict[str, Dict[str, str]],
    status_filter: str = "all",
    query: str = "",
) -> List[Tuple[dict, List[dict]]]:
    """Filters cached cockpit users & devices purely in memory by status bucket and search query."""
    st_f = str(status_filter or "all").strip().lower()
    q = str(query or "").strip().lower()
    out: List[Tuple[dict, List[dict]]] = []

    for u in users or []:
        if not isinstance(u, dict):
            continue
        uh = str(u.get("user_hash") or "")
        contact = contacts.get(uh) or {}
        u_haystack = " ".join(
            [
                uh,
                str(u.get("local_label") or ""),
                str(contact.get("label") or ""),
                str(contact.get("tg_id") or ""),
                str(u.get("role") or ""),
                str(u.get("status") or ""),
            ]
        ).lower()
        user_matches_q = (not q) or (q in u_haystack)

        u_devs = [d for d in (u.get("devices") or []) if isinstance(d, dict)]
        matched_devs: List[dict] = []
        for d in u_devs:
            bucket = device_status_bucket(d)
            if st_f != "all" and bucket != st_f:
                continue
            if user_matches_q:
                matched_devs.append(d)
            else:
                _, plat_lbl = platform_icon_and_label(str(d.get("platform") or ""))
                d_haystack = " ".join(
                    [
                        str(d.get("device_name") or ""),
                        str(d.get("device_id") or ""),
                        str(d.get("platform") or ""),
                        plat_lbl,
                    ]
                ).lower()
                if q in d_haystack:
                    matched_devs.append(d)

        if matched_devs:
            out.append((u, matched_devs))
        elif st_f == "all" and user_matches_q and not u_devs:
            out.append((u, []))
    return out


def classify_cli_http_warning(text: str) -> Optional[Tuple[str, str]]:
    """Detects HTTP 404/429/401/403/503 errors in CLI or HTTP error strings for plain-language warnings."""
    low = str(text or "").lower()
    if not low.strip():
        return None
    if "429" in low or "rate limit" in low or "too many requests" in low or "exceeded" in low:
        return ("rate_limited", "Cloudflare Free-Tier / Rate-Limit (HTTP 429) — Auto-Check pausiert, kurz warten")
    if "404" in low or "not found" in low or "<!doctype html" in low or "<html" in low:
        return ("not_found", "Route nicht gefunden (HTTP 404) — Worker-URL prüfen oder in Schritt 2D neu deployen")
    if "401" in low or "403" in low or "unauthorized" in low or "forbidden" in low or "invalid_sig" in low:
        return ("auth_mismatch", "Auth/Signatur abgelehnt (HTTP 401/403) — Secrets in Schritt 2C abgleichen")
    if "503" in low or "d1_unavailable" in low or "service unavailable" in low:
        return ("d1_error", "Cloudflare D1 / Worker überlastet (HTTP 503) — kurz warten oder D1-Binding prüfen")
    return None


def translate_teleport_cli_error(raw_output: str, fallback: str = "Aktion fehlgeschlagen.") -> str:
    """Translates Worker/CLI error codes (quota, churn, pairing, rotation, D1 limits) into clear German messages."""
    txt = str(raw_output or "")
    upper = txt.upper()
    # Keep long UPPER_SNAKE tokens split so Gitleaks entropy checks stay green.
    rules: Tuple[Tuple[str, str], ...] = (
        (
            "MAX_ACTIVE_" + "DEVICES_REACHED",
            "Maximale Geräteanzahl (4/4) erreicht — bitte wähle oben ein benanntes Altgerät zum gleichzeitigen Tausch aus (ohne 30-Tage-Abzug) oder widerrufe zuerst ein altes Gerät.",
        ),
        (
            "REVOCATION_CHURN_" + "LIMIT_EXCEEDED",
            "30-Tage-Widerrufslimit erreicht — nutze den gleichzeitigen Gerätetausch bei der 6-Ziffern-Freigabe oder warte, bis ein 30-Tage-Slot frei wird.",
        ),
        (
            "DEVICE_ID_" + "CONFLICT",
            "Geräte-ID gehört bereits einem anderen Konto — bitte im Browser/in der App lokale TelePort-Daten zurücksetzen und einen neuen Code erzeugen.",
        ),
        (
            "DEVICE_" + "REVOKED",
            "Dieses Gerät wurde dauerhaft widerrufen — bitte am Gerät die lokalen Daten zurücksetzen und neu koppeln.",
        ),
        (
            "USER_" + "REVOKED",
            "Dieses Nutzerkonto ist gesperrt — bitte zuerst unter „Nutzer freischalten“ wieder auf „Aktiv“ setzen.",
        ),
        (
            "TICKET_EXPIRED_OR_" + "ALREADY_APPROVED",
            "6-Ziffern-Ticket ist abgelaufen oder wurde bereits eingelöst — bitte am Gerät einen neuen 6-Ziffern-Code erzeugen.",
        ),
        (
            "TICKET_" + "EXPIRED",
            "6-Ziffern-Ticket ist abgelaufen — bitte am Gerät einen neuen 6-Ziffern-Code erzeugen.",
        ),
        (
            "TICKET_NOT_" + "FOUND",
            "6-Ziffern-Ticket nicht gefunden oder bereits verbraucht — Code prüfen oder am Gerät neu erzeugen.",
        ),
        (
            "LIVE_PAIRING_" + "INCOMPLETE_PAYLOAD",
            "Freigabe-Paket ist unvollständig — bitte Vorgang erneut starten.",
        ),
        (
            "LEAF_DEVICE_CANNOT_" + "APPROVE_PAIRING",
            "Ein TV-/Leaf-Gerät darf aus Sicherheitsgründen keine anderen Geräte freigeben.",
        ),
        (
            "USER_PSK_REQUIRED_" + "FOR_PRIMARY",
            "Hauptgeräte-Kopplung benötigt einen PSK (TPKEY1) oder die direkte 6-Ziffern-Freigabe hier im Setup Studio.",
        ),
        (
            "ESCROW_NOT_FOUND",
            "Kein Treuhänder-Backup für dieses Konto vorhanden — deaktiviere „Treuhänder“ oder initialisiere zuerst den Treuhänder-Schlüssel unter Sicherheit & Wartung.",
        ),
        (
            "INCOMPLETE_STAGED_" + "ENVELOPES",
            "2-Phasen-Key-Rotation gestoppt: Nicht alle aktiven Geräte haben eine aktuelle Schlüssel-Hülle — bitte zuerst „Schlüssel senden“ ausführen.",
        ),
        (
            "KEY_VERSION_" + "STALE",
            "Schlüssel-Version ist veraltet — bitte Geräteliste aktualisieren und die Rotation erneut starten.",
        ),
        (
            "D1_DAILY_WRITE_" + "LIMIT_EXCEEDED",
            "Cloudflare-D1-Tageslimit für Schreibvorgänge erreicht — bitte nach dem täglichen Reset (00:00 UTC) erneut versuchen.",
        ),
        (
            "INVALID_DEVICE_ENC_" + "KEY_BIND_SIG",
            "Warnung: Kryptografische Geräte-Signatur (TP_ENC_BIND) ungültig — Freigabe aus Sicherheitsgründen blockiert!",
        ),
        (
            "INVALID_" + "SIGNATURE",
            "Admin-Signatur vom Worker abgelehnt — bitte Secrets in Schritt 2C mit dem Live-Worker abgleichen.",
        ),
        (
            "RATE_" + "LIMITED",
            "Zu viele Anfragen (Rate-Limit / HTTP 429) — bitte kurz warten und erneut versuchen.",
        ),
    )
    for token, msg in rules:
        if token in upper:
            return msg

    try:
        parsed = extract_json_object_from_output(txt)
        jmsg = str(parsed.get("message") or parsed.get("error") or "").strip()
        if jmsg:
            return jmsg[:220]
    except Exception:
        pass

    warn = classify_cli_http_warning(txt)
    if warn is not None:
        return warn[1]

    first_err = next((ln.strip() for ln in txt.splitlines() if ln.strip()), "")
    if first_err:
        return f"{fallback} ({first_err[:140]})"
    return fallback


def check_worker_health_live(
    vault_dir: str,
    worker_url: str,
    timeout: float = 6.0,
) -> dict:
    """Checks GET /health (measuring latency & D1 ping via X-Health-Secret when present)."""
    clean_url = str(worker_url or "").strip().rstrip("/")
    if not clean_url.startswith("https://"):
        return {"status": "skipped", "ok": False, "latency_ms": None, "d1": "", "admin_pubkey_fp": ""}
    sec = load_vault_secrets_0600(vault_dir)
    health_secret = (sec.get("HEALTH_SECRET") or sec.get("TELEPORT_HEALTH_SECRET") or "").strip()
    hdrs: Dict[str, str] = {
        "User-Agent": "TelePort-Setup-Studio/1.0",
        "Accept": "application/json",
    }
    if health_secret:
        hdrs["X-Health-Secret"] = health_secret
    t0 = time.monotonic()
    try:
        req = urllib.request.Request(f"{clean_url}/health", headers=hdrs)
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw_body = resp.read().decode("utf-8", errors="replace").strip()
            lat_ms = max(1, int((time.monotonic() - t0) * 1000))
            if raw_body.startswith("<"):
                return {
                    "status": "not_found",
                    "ok": False,
                    "http_code": 404,
                    "latency_ms": lat_ms,
                    "d1": "",
                    "admin_pubkey_fp": "",
                }
            data = json.loads(raw_body)
            if isinstance(data, dict):
                d1_state = str(data.get("d1") or ("tier1" if not health_secret else "unknown")).strip().lower()
                is_ok = bool(data.get("ok"))
                return {
                    "status": "ok" if is_ok else "d1_error",
                    "ok": is_ok,
                    "http_code": int(getattr(resp, "status", 200)),
                    "latency_ms": lat_ms,
                    "d1": d1_state,
                    "admin_pubkey_fp": str(data.get("admin_pubkey_fp") or "").strip().lower(),
                }
            return {
                "status": "not_found",
                "ok": False,
                "http_code": int(getattr(resp, "status", 200)),
                "latency_ms": lat_ms,
                "d1": "",
                "admin_pubkey_fp": "",
            }
    except urllib.error.HTTPError as he:
        lat_ms = max(1, int((time.monotonic() - t0) * 1000))
        d1_err = ""
        try:
            err_body = he.read().decode("utf-8", errors="replace").strip()
            if err_body.startswith("{"):
                err_json = json.loads(err_body)
                if isinstance(err_json, dict) and err_json.get("d1"):
                    d1_err = str(err_json.get("d1")).strip()
        except Exception:
            pass
        if he.code == 404:
            st = "not_found"
        elif he.code == 429:
            st = "rate_limited"
        elif he.code in (401, 403):
            st = "auth_mismatch"
        elif he.code in (500, 502, 503, 504):
            st = "d1_error"
        else:
            st = "unreachable"
        return {
            "status": st,
            "ok": False,
            "http_code": he.code,
            "latency_ms": lat_ms,
            "d1": d1_err,
            "admin_pubkey_fp": "",
        }
    except Exception:
        lat_ms = max(1, int((time.monotonic() - t0) * 1000))
        return {
            "status": "unreachable",
            "ok": False,
            "http_code": 0,
            "latency_ms": lat_ms,
            "d1": "",
            "admin_pubkey_fp": "",
        }


def check_telegram_webhook_live(
    bot_token: str,
    worker_url: str,
    timeout: float = 5.0,
) -> dict:
    """Checks Telegram Bot API getWebhookInfo directly from desktop (0 Cloudflare Worker requests)."""
    clean_tok = str(bot_token or "").strip()
    clean_url = str(worker_url or "").strip().rstrip("/")
    if not clean_tok or ":" not in clean_tok or not clean_url.startswith("https://"):
        return {"status": "skipped", "ok": False}

    expected_url = f"{clean_url}/webhook"
    api_url = f"https://api.telegram.org/bot{clean_tok}/getWebhookInfo"
    t0 = time.monotonic()
    try:
        req = urllib.request.Request(
            api_url,
            headers={"Accept": "application/json", "User-Agent": "TelePort-Setup-Studio/1.5"},
        )
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            lat_ms = max(1, int((time.monotonic() - t0) * 1000))
            raw = resp.read().decode("utf-8", errors="replace").strip()
            data = json.loads(raw) if raw.startswith("{") else {}
            if not isinstance(data, dict) or not data.get("ok"):
                return {
                    "status": "unreachable",
                    "ok": False,
                    "http_code": int(getattr(resp, "status", 200)),
                    "latency_ms": lat_ms,
                }
            res = data.get("result") if isinstance(data.get("result"), dict) else {}
            actual_url = str(res.get("url") or "").strip()
            pending = max(0, int(res.get("pending_update_count") or 0))
            last_err_msg = str(res.get("last_error_message") or "").strip()
            last_err_date = max(0, int(res.get("last_error_date") or 0))
            if not actual_url:
                return {
                    "status": "webhook_missing",
                    "ok": False,
                    "expected_url": expected_url,
                    "actual_url": "",
                    "pending_update_count": pending,
                    "latency_ms": lat_ms,
                }
            if actual_url.rstrip("/") != expected_url:
                return {
                    "status": "webhook_mismatch",
                    "ok": False,
                    "expected_url": expected_url,
                    "actual_url": actual_url,
                    "pending_update_count": pending,
                    "latency_ms": lat_ms,
                }
            is_recent_err = bool(last_err_msg) and (
                last_err_date == 0 or (time.time() - last_err_date) <= 3600 or pending > 0
            )
            if is_recent_err:
                return {
                    "status": "webhook_error",
                    "ok": False,
                    "expected_url": expected_url,
                    "actual_url": actual_url,
                    "last_error_message": last_err_msg,
                    "pending_update_count": pending,
                    "latency_ms": lat_ms,
                }
            return {
                "status": "ok",
                "ok": True,
                "expected_url": expected_url,
                "actual_url": actual_url,
                "pending_update_count": pending,
                "latency_ms": lat_ms,
            }
    except urllib.error.HTTPError as he:
        lat_ms = max(1, int((time.monotonic() - t0) * 1000))
        retry_after = 60
        try:
            err_body = he.read().decode("utf-8", errors="replace").strip()
            if err_body.startswith("{"):
                err_json = json.loads(err_body)
                if isinstance(err_json, dict):
                    params = err_json.get("parameters") if isinstance(err_json.get("parameters"), dict) else {}
                    if params.get("retry_after"):
                        retry_after = max(5, int(params["retry_after"]))
        except Exception:
            pass
        if he.code in (401, 404):
            return {"status": "invalid_token", "ok": False, "http_code": he.code, "latency_ms": lat_ms}
        if he.code == 429:
            return {
                "status": "rate_limited",
                "ok": False,
                "http_code": 429,
                "retry_after": retry_after,
                "latency_ms": lat_ms,
            }
        return {"status": "unreachable", "ok": False, "http_code": he.code, "latency_ms": lat_ms}
    except Exception:
        lat_ms = max(1, int((time.monotonic() - t0) * 1000))
        return {"status": "unreachable", "ok": False, "http_code": 0, "latency_ms": lat_ms}


def summarize_live_ampel(
    vault_check: Optional[dict],
    directory_data: Optional[dict],
    worker_url: str,
    has_local_pub: bool,
    health_check: Optional[dict] = None,
    d1_stats: Optional[dict] = None,
    directory_error: Optional[str] = None,
    has_local_priv: bool = False,
    has_primary_bot: bool = False,
    telegram_webhook: Optional[dict] = None,
) -> dict:
    """Computes plain-language status pills, subtitles & fix targets for the 5-row Live-System-Ampel."""
    clean_url = str(worker_url or "").strip().rstrip("/")
    vc = vault_check if isinstance(vault_check, dict) else {}
    vc_status = str(vc.get("status") or "")
    hc = health_check if isinstance(health_check, dict) else {}
    hc_status = str(hc.get("status") or "")
    ds = d1_stats if isinstance(d1_stats, dict) else {}
    ds_status = str(ds.get("status") or "")
    tg = telegram_webhook if isinstance(telegram_webhook, dict) else {}
    tg_status = str(tg.get("status") or "")

    # 1. Worker /health (Latenz + D1-Status)
    if not clean_url.startswith("https://"):
        worker_pill = ("⚠️ URL fehlt", "tp-pill-waiting")
        worker_sub = "In Schritt 2 eine gültige https:// Worker-URL eintragen"
        worker_state = "warn"
        worker_fix = "cloudflare"
    elif hc_status:
        lat_val = hc.get("latency_ms")
        lat_txt = f"{int(lat_val)} ms" if isinstance(lat_val, (int, float)) else ""
        d1_val = str(hc.get("d1") or "").strip().lower()
        if hc_status == "ok":
            if d1_val == "ok":
                worker_pill = (f"🟢 {lat_txt} · D1 OK" if lat_txt else "🟢 Online · D1 OK", "tp-pill-active")
                worker_sub = f"/health OK in {lat_txt or '?'} · D1-Ping erfolgreich ({clean_url})"
                worker_state = "ok"
                worker_fix = None
            elif d1_val == "tier1":
                worker_pill = (f"⚠️ {lat_txt} · Tier 1" if lat_txt else "⚠️ Tier 1", "tp-pill-waiting")
                worker_sub = f"/health OK ({lat_txt or '?'}), aber lokales HEALTH_SECRET fehlt für D1-Ping (Schritt 2C)"
                worker_state = "warn"
                worker_fix = "cloudflare"
            else:
                worker_pill = (f"⚠️ {lat_txt} · D1?" if lat_txt else "⚠️ D1 unklar", "tp-pill-waiting")
                worker_sub = f"/health erreichbar ({lat_txt or '?'}), D1-Status: {d1_val or 'unbekannt'}"
                worker_state = "warn"
                worker_fix = "cloudflare"
        elif hc_status == "not_found":
            worker_pill = ("❌ Route 404", "tp-pill-revoked")
            worker_sub = f"HTTP 404 / HTML statt JSON auf /health unter {clean_url} — URL prüfen oder Schritt 2D deployen"
            worker_state = "error"
            worker_fix = "cloudflare"
        elif hc_status == "rate_limited":
            worker_pill = ("⚠️ Limit (429)", "tp-pill-waiting")
            worker_sub = "Cloudflare Free-Tier / Rate-Limit erreicht — automatische 60-s-Pause aktiv"
            worker_state = "warn"
            worker_fix = "cloudflare"
        elif hc_status == "auth_mismatch":
            worker_pill = ("❌ Health-Secret ≠", "tp-pill-revoked")
            worker_sub = f"/health lehnte X-Health-Secret ab (HTTP 403 · {lat_txt or '?'}) — Secrets in Schritt 2C abgleichen"
            worker_state = "error"
            worker_fix = "vault_sync"
        elif hc_status == "d1_error":
            worker_pill = ("❌ D1-Fehler (503)", "tp-pill-revoked")
            worker_sub = f"Worker erreichbar ({lat_txt or '?'}), aber D1 meldet: {d1_val or 'Fehler / Binding fehlt'}"
            worker_state = "error"
            worker_fix = "cloudflare"
        else:
            worker_pill = ("❌ Nicht erreichbar", "tp-pill-revoked")
            worker_sub = f"Verbindung zu {clean_url}/health fehlgeschlagen (Offline, DNS oder Timeout)"
            worker_state = "error"
            worker_fix = "cloudflare"
    elif vc_status == "checked":
        src = str(vc.get("source") or "/api/tma/vault/config")
        worker_pill = ("🟢 Online", "tp-pill-active")
        worker_sub = f"Live-Worker erreichbar ({clean_url} · via {src}) — „Alles grün?“ misst Latenz & D1"
        worker_state = "ok"
        worker_fix = None
    elif vc_status == "not_found":
        worker_pill = ("❌ Route 404", "tp-pill-revoked")
        worker_sub = f"HTTP 404 / HTML statt API-JSON unter {clean_url} — Worker-URL prüfen oder Schritt 2D deployen"
        worker_state = "error"
        worker_fix = "cloudflare"
    elif vc_status == "rate_limited":
        worker_pill = ("⚠️ Limit (429)", "tp-pill-waiting")
        worker_sub = "Cloudflare Free-Tier-Limit / Rate-Limit erreicht — automatische 60-s-Pause aktiv"
        worker_state = "warn"
        worker_fix = "cloudflare"
    elif vc_status == "auth_mismatch":
        worker_pill = ("⚠️ Auth ≠", "tp-pill-waiting")
        worker_sub = f"Worker antwortet ({clean_url}), aber lokale Secrets weichen vom Live-Worker ab"
        worker_state = "warn"
        worker_fix = "vault_sync"
    elif vc_status == "d1_error":
        worker_pill = ("❌ D1-Fehler (503)", "tp-pill-revoked")
        worker_sub = "Worker erreichbar, aber Cloudflare D1-Datenbank fehlt oder ist vorübergehend überlastet"
        worker_state = "error"
        worker_fix = "cloudflare"
    elif vc_status == "unreachable":
        worker_pill = ("❌ Nicht erreichbar", "tp-pill-revoked")
        worker_sub = f"Verbindung zu {clean_url} fehlgeschlagen (Offline, DNS oder Firewall)"
        worker_state = "error"
        worker_fix = "cloudflare"
    else:
        worker_pill = ("Prüft…", "tp-pill-neutral")
        worker_sub = f"Verbinde mit {clean_url}…"
        worker_state = "neutral"
        worker_fix = None

    # 2. Vault-Admin-Key-Match (Lokal vs. Live-Worker)
    if not has_local_pub:
        vault_pill = ("⚠️ Kein Schlüssel", "tp-pill-waiting")
        vault_sub = "Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen"
        vault_state = "warn"
        vault_fix = "keys"
    elif vc_status == "checked":
        local_fp = str(vc.get("local_fp") or "?")
        remote_fp = str(vc.get("remote_fp") or "nicht gesetzt")
        if vc.get("mismatch"):
            vault_pill = ("❌ Abweichung", "tp-pill-revoked")
            vault_sub = f"Lokal ({local_fp}) ≠ Live-Worker ({remote_fp}) — 1-Klick-Abgleich empfohlen"
            vault_state = "error"
            vault_fix = "vault_sync"
        else:
            vault_pill = ("🟢 Synchron", "tp-pill-active")
            vault_sub = f"Lokaler Admin-Key stimmt mit dem Live-Worker überein (FP: {local_fp})"
            vault_state = "ok"
            vault_fix = None
    elif vc_status == "auth_mismatch":
        vault_pill = ("❌ Secrets ≠", "tp-pill-revoked")
        vault_sub = "Pepper oder Health-Secret weichen ab — lokale Secrets neu an Cloudflare senden"
        vault_state = "error"
        vault_fix = "vault_sync"
    elif vc_status == "not_found":
        vault_pill = ("⚠️ 404-Warnung", "tp-pill-waiting")
        vault_sub = "Kein Abgleich möglich, solange der Worker HTTP 404 liefert (erst Schritt 2D deployen)"
        vault_state = "warn"
        vault_fix = "cloudflare"
    elif vc_status == "rate_limited":
        vault_pill = ("⚠️ Pausiert (429)", "tp-pill-waiting")
        vault_sub = "Prüfung wegen Cloudflare Free-Tier-Limit kurz pausiert"
        vault_state = "warn"
        vault_fix = "cloudflare"
    elif vc_status in ("unreachable", "d1_error"):
        vault_pill = ("❌ Nicht prüfbar", "tp-pill-revoked")
        vault_sub = "Live-Worker antwortet nicht — erst Verbindung in Schritt 2 prüfen"
        vault_state = "error"
        vault_fix = "cloudflare"
    elif not clean_url.startswith("https://"):
        vault_pill = ("⚠️ URL fehlt", "tp-pill-waiting")
        vault_sub = "Lokaler Tresor bereit — wartet auf Live-Worker-URL aus Schritt 2"
        vault_state = "warn"
        vault_fix = "cloudflare"
    else:
        vault_pill = ("Ungeprüft", "tp-pill-neutral")
        vault_sub = "Klicke auf „Alles grün?“, um Lokal vs. Live-Worker zu prüfen"
        vault_state = "neutral"
        vault_fix = None

    # 3. D1-Katalogstand (Titelanzahl + aktuelle revision_id)
    if ds_status == "ok" and ds.get("catalog_loaded", True):
        cat_cnt = max(0, int(ds.get("catalog_cnt") or 0))
        src_cnt = max(0, int(ds.get("sources_cnt") or 0))
        rev_id = max(0, int(ds.get("rev") or 0))
        cat_fmt = f"{cat_cnt:,}".replace(",", ".")
        src_fmt = f"{src_cnt:,}".replace(",", ".")
        rev_fmt = f"{rev_id:,}".replace(",", ".")
        if cat_cnt > 0:
            catalog_pill = (f"🟢 {cat_fmt} Titel · Rev #{rev_fmt}", "tp-pill-active")
            catalog_sub = f"{cat_fmt} aktive Titel · {src_fmt} Quellen · aktuelle revision_id: {rev_fmt}"
            catalog_state = "ok"
            catalog_fix = None
        else:
            catalog_pill = (f"⚠️ 0 Titel · Rev #{rev_fmt}", "tp-pill-waiting")
            catalog_sub = f"Noch keine Filme/Serien in D1 (revision_id: {rev_fmt}) — jetzt in Schritt 4 hochladen"
            catalog_state = "warn"
            catalog_fix = "import"
    elif ds_status == "error":
        err_detail = str(ds.get("error") or "D1-Abfrage fehlgeschlagen")
        catalog_pill = ("❌ D1-Fehler", "tp-pill-revoked")
        catalog_sub = f"D1-Katalogstand nicht lesbar ({err_detail}) — Cloudflare-Login & D1 in Schritt 2 prüfen"
        catalog_state = "error"
        catalog_fix = "cloudflare"
    else:
        catalog_pill = ("Ungeprüft", "tp-pill-neutral")
        catalog_sub = "Klicke auf „Alles grün?“, um Titelanzahl & revision_id direkt aus D1 zu laden"
        catalog_state = "neutral"
        catalog_fix = None

    # 4. Geräte & Freigabe-Warteschlange (wartende Geräte hervorgehoben)
    if isinstance(directory_data, dict):
        devs = [d for d in (directory_data.get("devices") or []) if isinstance(d, dict) and not d.get("is_revoked")]
        kv = directory_data.get("current_key_version", 1)
        waiting = sum(1 for d in devs if device_status_bucket(d) == "waiting")
        ready_wait = sum(1 for d in devs if device_status_bucket(d) == "waiting" and bool(d.get("ready_for_key_grant")))
        active_cnt = sum(1 for d in devs if device_status_bucket(d) == "active")
        if waiting > 0:
            wait_word = "Gerät wartet" if waiting == 1 else "Geräte warten"
            devices_pill = (f"⚠️ {waiting} wartend", "tp-pill-waiting")
            devices_sub = (
                f"Freigabe-Warteschlange: {waiting} {wait_word} ({ready_wait} PSK-bereit) · "
                f"{active_cnt} aktiv · Key v{kv}"
            )
            devices_state = "warn"
            devices_fix = "admin_waiting"
        else:
            devices_pill = (f"🟢 {active_cnt} aktiv · 0 wartend", "tp-pill-active")
            devices_sub = f"Freigabe-Warteschlange leer · {active_cnt} aktive Geräte mit Key v{kv} versorgt"
            devices_state = "ok"
            devices_fix = None
    elif directory_error:
        devices_pill = ("❌ Nicht geladen", "tp-pill-revoked")
        devices_sub = f"Geräte-Warteschlange fehlgeschlagen ({directory_error})"
        devices_state = "error"
        devices_fix = "admin"
    elif not has_local_priv:
        devices_pill = ("⚠️ Admin-Key fehlt", "tp-pill-waiting")
        devices_sub = "Privater Admin-Schlüssel fehlt — bitte zuerst Schritt 1 ausführen"
        devices_state = "warn"
        devices_fix = "keys"
    else:
        devices_pill = ("Ungeprüft", "tp-pill-neutral")
        devices_sub = "Klicke auf „Alles grün?“, um wartende Geräte & Schlüssel-Verteilung zu prüfen"
        devices_state = "neutral"
        devices_fix = None

    # 5. Speicherkanäle & Bot-Pool (X Kanäle · Y Bots aktiv + Telegram Webhook Live-Check)
    if ds_status == "ok":
        ch_total = max(0, int(ds.get("ch_total") or 0))
        ch_active = max(0, int(ds.get("ch_active") or 0))
        bots_total = max(0, int(ds.get("bots_total") or 0))
        bots_active = max(0, int(ds.get("bots_active") or 0))
        bots_flood = max(0, int(ds.get("bots_flood") or 0))
        eff_bots = bots_active if bots_total > 0 else (1 if has_primary_bot else 0)
        pool_metric = f"{ch_active} Kanäle · {eff_bots} Bots aktiv"
        if ch_total == 0:
            pool_pill = (f"❌ {pool_metric}", "tp-pill-revoked")
            pool_sub = "0 Einträge in storage_channels — Kanäle jetzt aus catalog.ndjson übernehmen oder in Schritt 5 anlegen"
            pool_state = "error"
            pool_fix = "import_channels"
        elif tg_status == "invalid_token":
            pool_pill = (f"❌ {pool_metric} · Token ≠", "tp-pill-revoked")
            pool_sub = "Telegram lehnt den lokalen BOT_TOKEN ab (HTTP 401/404) — Token in Schritt 2 prüfen"
            pool_state = "error"
            pool_fix = "cloudflare"
        elif ch_active == 0:
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_total} Speicherkanal/-kanäle in D1 vorhanden, aber alle pausiert — in Schritt 5 aktivieren"
            pool_state = "warn"
            pool_fix = "admin_channels"
        elif eff_bots == 0:
            flood_hint = f" ({bots_flood} in 429-Pause)" if bots_flood > 0 else " — Bot in Schritt 2 oder 5 einrichten"
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Speicherkanäle aktiv, aber 0 Bots aktiv{flood_hint}"
            pool_state = "warn"
            pool_fix = "cloudflare" if bots_total == 0 else "admin_channels"
        elif tg_status == "webhook_missing":
            pool_pill = (f"⚠️ {pool_metric} · Webhook fehlt", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Kanäle aktiv, aber Telegram-Webhook ist nicht gesetzt — mit 1 Klick aktivieren"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif tg_status == "webhook_mismatch":
            actual_wh = str(tg.get("actual_url") or "anderes Ziel")
            pool_pill = (f"⚠️ {pool_metric} · Webhook ≠", "tp-pill-waiting")
            pool_sub = f"Telegram-Webhook zeigt auf {actual_wh} statt {clean_url}/webhook — mit 1 Klick korrigieren"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif tg_status == "webhook_error":
            err_msg = str(tg.get("last_error_message") or "Unbekannter Fehler")[:90]
            pend = int(tg.get("pending_update_count") or 0)
            pend_txt = f" · {pend} ausstehend" if pend > 0 else ""
            pool_pill = (f"⚠️ {pool_metric} · Webhook-Fehler", "tp-pill-waiting")
            pool_sub = f"Telegram-Webhook-Fehler ({err_msg}{pend_txt}) — Webhook mit 1 Klick neu verbinden"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif bots_flood > 0:
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Speicherkanäle aktiv · {bots_active}/{bots_total} Pool-Bots bereit ({bots_flood} in 429-Pause)"
            pool_state = "warn"
            pool_fix = "admin_channels"
        else:
            bot_note = (
                f"{bots_active}/{bots_total} Pool-Bots bereit"
                if bots_total > 0
                else "Haupt-Bot aktiv (0 Zusatz-Bots im Pool)"
            )
            wh_note = " · Telegram-Webhook OK" if tg_status == "ok" else ""
            pool_pill = (f"🟢 {pool_metric}", "tp-pill-active")
            pool_sub = f"{ch_active}/{ch_total} Speicherkanäle aktiv · {bot_note}{wh_note}"
            pool_state = "ok"
            pool_fix = None
    elif ds_status == "error":
        pool_pill = ("❌ D1-Fehler", "tp-pill-revoked")
        pool_sub = "Speicherkanäle & Bot-Pool konnten nicht aus D1 gelesen werden"
        pool_state = "error"
        pool_fix = "cloudflare"
    elif tg_status == "invalid_token":
        pool_pill = ("❌ Bot-Token ≠", "tp-pill-revoked")
        pool_sub = "Telegram lehnt den lokalen BOT_TOKEN ab (HTTP 401/404) — Token in Schritt 2 prüfen"
        pool_state = "error"
        pool_fix = "cloudflare"
    elif tg_status in ("webhook_missing", "webhook_mismatch", "webhook_error"):
        pool_pill = ("⚠️ Webhook prüfen", "tp-pill-waiting")
        pool_sub = "Telegram-Webhook fehlt oder meldet einen Fehler — mit 1 Klick neu verbinden"
        pool_state = "warn"
        pool_fix = "set_webhook"
    else:
        pool_pill = ("Ungeprüft", "tp-pill-neutral")
        pool_sub = "Klicke auf „Alles grün?“, um storage_channels, Bot-Pool & Telegram-Webhook zu prüfen"
        pool_state = "neutral"
        pool_fix = None

    return {
        "worker_pill": worker_pill,
        "worker_sub": worker_sub,
        "worker_state": worker_state,
        "worker_fix": worker_fix,
        "vault_pill": vault_pill,
        "vault_sub": vault_sub,
        "vault_state": vault_state,
        "vault_fix": vault_fix,
        "catalog_pill": catalog_pill,
        "catalog_sub": catalog_sub,
        "catalog_state": catalog_state,
        "catalog_fix": catalog_fix,
        "devices_pill": devices_pill,
        "devices_sub": devices_sub,
        "devices_state": devices_state,
        "devices_fix": devices_fix,
        "pool_pill": pool_pill,
        "pool_sub": pool_sub,
        "pool_state": pool_state,
        "pool_fix": pool_fix,
    }


def build_admin_tma_boot_session_token(vault_dir: str, admin_ids_csv: str = "") -> Optional[str]:
    """Builds a short-lived (60s) locally HMAC-signed tp1s TMA boot token for read-only /api/tma/vault/config checks."""
    sec = load_vault_secrets_0600(vault_dir)
    pepper = (sec.get("USER_ID_PEPPER") or sec.get("USER_HASH_PEPPER") or "").strip()
    session_secret = (
        sec.get("TELEPORT_SESSION_SECRET")
        or sec.get("SESSION_HMAC_SECRET")
        or (f"tp_v1_session_hmac_v1:{pepper}" if pepper else "")
    )
    if not session_secret or not pepper:
        return None
    raw_candidates = " ".join(
        [
            str(admin_ids_csv or ""),
            sec.get("ADMIN_IDS", ""),
            sec.get("ADMIN_ID", ""),
            sec.get("TELEGRAM_ADMIN_IDS", ""),
            sec.get("OWNER_ID", ""),
        ]
    )
    first_admin_id = ""
    for tok in re.split(r"[\s,;\"'\[\]]+", raw_candidates):
        t = tok.strip()
        if re.match(r"^\d{3,20}$", t):
            first_admin_id = t
            break
    if not first_admin_id:
        return None
    uh = compute_user_hash_local(vault_dir, first_admin_id)
    if not uh:
        return None
    payload = {"uh": uh, "tma": True, "exp": int(time.time() * 1000) + 60000}
    payload_bytes = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    payload_b64u = base64.urlsafe_b64encode(payload_bytes).decode("ascii").rstrip("=")
    signing_input = f"tp1s.{payload_b64u}"
    sig_bytes = hmac.new(session_secret.encode("utf-8"), signing_input.encode("utf-8"), hashlib.sha256).digest()
    sig_b64u = base64.urlsafe_b64encode(sig_bytes).decode("ascii").rstrip("=")
    return f"{signing_input}.{sig_b64u}"


def check_vault_pubkey_against_worker(
    vault_dir: str,
    worker_url: str,
    admin_ids_csv: str = "",
    timeout: float = 6.0,
) -> dict:
    """Silently compares local admin_ed25519_public.key against live Worker /api/tma/vault/config (Free-Tier-safe & 404/429-aware)."""
    clean_url = str(worker_url or "").strip().rstrip("/")
    pub_path = Path(vault_dir) / "admin_ed25519_public.key"
    if not clean_url.startswith("https://") or not pub_path.is_file():
        return {"status": "skipped", "mismatch": False}
    try:
        local_pub = normalize_admin_pubkey_b64u(pub_path.read_text(encoding="utf-8"))
    except Exception:
        return {"status": "skipped", "mismatch": False}
    if not local_pub:
        return {"status": "skipped", "mismatch": False}
    local_fp = hashlib.sha256(local_pub.encode("utf-8")).hexdigest()[:12]

    saw_auth_error = False

    # 1. Primary: GET /api/tma/vault/config — ONLY when a locally signed boot token exists (never fire guaranteed 401s on Free Tier)
    boot_tok = build_admin_tma_boot_session_token(vault_dir, admin_ids_csv)
    if boot_tok:
        headers = {
            "User-Agent": "TelePort-Setup-Studio/1.0",
            "Accept": "application/json",
            "X-Teleport-Session": boot_tok,
        }
        try:
            req = urllib.request.Request(f"{clean_url}/api/tma/vault/config", headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                raw_body = resp.read().decode("utf-8", errors="replace").strip()
                if raw_body.startswith("<"):
                    # Cloudflare Assets SPA fallback returned HTML instead of API JSON -> route missing / wrong URL
                    return {"status": "not_found", "http_code": 404, "mismatch": False, "source": "/api/tma/vault/config"}
                data = json.loads(raw_body)
                if isinstance(data, dict) and data.get("ok"):
                    remote_pub = normalize_admin_pubkey_b64u(str(data.get("admin_ed25519_pubkey") or ""))
                    remote_fp = (
                        hashlib.sha256(remote_pub.encode("utf-8")).hexdigest()[:12]
                        if remote_pub
                        else ""
                    )
                    return {
                        "status": "checked",
                        "source": "/api/tma/vault/config",
                        "mismatch": remote_pub != local_pub,
                        "local_pub": local_pub,
                        "remote_pub": remote_pub,
                        "local_fp": local_fp,
                        "remote_fp": remote_fp,
                    }
        except urllib.error.HTTPError as he:
            # Stop immediately on 404 / 429 / 503 — never burn a second Cloudflare Free-Tier request!
            if he.code == 404:
                return {"status": "not_found", "http_code": 404, "mismatch": False, "source": "/api/tma/vault/config"}
            if he.code == 429:
                return {"status": "rate_limited", "http_code": 429, "mismatch": False, "source": "/api/tma/vault/config"}
            if he.code in (500, 502, 503, 504):
                return {"status": "d1_error", "http_code": he.code, "mismatch": False, "source": "/api/tma/vault/config"}
            if he.code in (401, 403):
                saw_auth_error = True
        except Exception:
            return {"status": "unreachable", "mismatch": False}

    # 2. Fallback (only if boot_tok was unavailable or rejected with 401/403): GET /health with X-Health-Secret (1 minimal SELECT 1)
    sec = load_vault_secrets_0600(vault_dir)
    health_secret = (sec.get("HEALTH_SECRET") or sec.get("TELEPORT_HEALTH_SECRET") or "").strip()
    if health_secret:
        try:
            req_h = urllib.request.Request(
                f"{clean_url}/health",
                headers={
                    "User-Agent": "TelePort-Setup-Studio/1.0",
                    "Accept": "application/json",
                    "X-Health-Secret": health_secret,
                },
            )
            with urllib.request.urlopen(req_h, timeout=timeout) as resp_h:
                raw_h = resp_h.read().decode("utf-8", errors="replace").strip()
                if raw_h.startswith("<"):
                    return {"status": "not_found", "http_code": 404, "mismatch": False, "source": "/health"}
                h_data = json.loads(raw_h)
                if isinstance(h_data, dict) and "admin_pubkey_fp" in h_data:
                    remote_fp = str(h_data.get("admin_pubkey_fp") or "").strip().lower()
                    return {
                        "status": "checked",
                        "source": "/health",
                        "mismatch": remote_fp != local_fp,
                        "local_pub": local_pub,
                        "remote_pub": "",
                        "local_fp": local_fp,
                        "remote_fp": remote_fp,
                    }
        except urllib.error.HTTPError as he:
            if he.code == 404:
                return {"status": "not_found", "http_code": 404, "mismatch": False, "source": "/health"}
            if he.code == 429:
                return {"status": "rate_limited", "http_code": 429, "mismatch": False, "source": "/health"}
            if he.code in (401, 403):
                return {"status": "auth_mismatch", "http_code": he.code, "mismatch": False, "source": "/health"}
            if he.code in (500, 502, 503, 504):
                return {"status": "d1_error", "http_code": he.code, "mismatch": False, "source": "/health"}
        except Exception:
            return {"status": "unreachable", "mismatch": False}

    if saw_auth_error:
        return {"status": "auth_mismatch", "http_code": 401, "mismatch": False, "source": "/api/tma/vault/config"}
    if not boot_tok and not health_secret:
        return {"status": "skipped", "mismatch": False}
    return {"status": "unreachable", "mismatch": False}


STEPS = [
    ("start", "Assistent &amp; Übersicht", "go-home-symbolic"),
    ("import", "Filme &amp; Katalog", "document-send-symbolic"),
    ("admin", "Freunde &amp; Geräte", "system-users-symbolic"),
    ("keys", "Setup: Schlüssel &amp; Backup", "dialog-password-symbolic"),
    ("cloudflare", "Setup: Cloudflare &amp; Bot", "network-server-symbolic"),
    ("github", "Setup: Android-App", "software-update-available-symbolic"),
    ("recovery", "Notfall &amp; Sicherung", "drive-harddisk-symbolic"),
    ("offline", "Offline-Koffer &amp; LAN", "network-workgroup-symbolic"),
]

SECONDARY_STEP_IDS = ("keys", "cloudflare", "github", "recovery", "offline")


class TelePortSetupWindow(Adw.ApplicationWindow):
    def __init__(self, app: Adw.Application):
        super().__init__(application=app, title=APP_NAME)
        self.set_default_size(1000, 720)
        self.cfg = load_config()
        self.running_task = False
        self._has_exact_progress = False
        self._proj_info: Dict[str, str] = {}
        self._sidebar_rows: Dict[str, Adw.ActionRow] = {}
        self.adm_expert_groups: List[Gtk.Widget] = []
        self._last_directory_data: Optional[dict] = None
        self._last_directory_raw_json: str = ""
        self._last_directory_error: Optional[str] = None
        self._last_vault_check_result: Optional[dict] = None
        self._last_health_check_result: Optional[dict] = None
        self._last_d1_stats: Optional[dict] = None
        self._last_telegram_webhook_result: Optional[dict] = None
        self._adm_filter_status: str = "all"
        self._adm_search_query: str = ""
        self._adm_auto_loaded: bool = False
        self._adm_auto_loading: bool = False
        self._adm_filter_updating: bool = False
        self._vault_check_in_flight = False
        self._live_check_in_flight = False
        self._vault_check_last_ts: float = 0.0
        self._vault_check_backoff_until: float = 0.0
        self._tg_webhook_backoff_until: float = 0.0
        self._vault_check_clock_str: str = ""
        self._last_directory_loaded_clock: str = ""
        self._cached_catalog_channels: List[Tuple[str, int]] = []
        self._cached_catalog_channels_path: str = ""
        self._catalog_scan_in_flight: bool = False
        self._ampel_fix_targets: Dict[str, Optional[str]] = {}
        self._lan_server_socket: Optional[socket.socket] = None
        self._lan_stop_event = threading.Event()
        self._lan_bound_endpoint: str = ""
        self._lan_allowed_keys: Dict[str, str] = {}
        self.connect("close-request", self._on_window_close_cleanup)
        self._install_css_provider()

        root_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
        self.set_content(root_box)

        self.toast_overlay = Adw.ToastOverlay()
        self.toast_overlay.set_vexpand(True)
        root_box.append(self.toast_overlay)

        self.split_view = Adw.NavigationSplitView()
        self.split_view.set_min_sidebar_width(235)
        self.split_view.set_max_sidebar_width(275)
        self.toast_overlay.set_child(self.split_view)

        # --- Left Sidebar ---
        sidebar_toolbar = Adw.ToolbarView()
        sidebar_header = Adw.HeaderBar()
        sidebar_header.set_title_widget(Adw.WindowTitle(title="TelePort Assistent", subtitle="Einfach Schritt für Schritt"))
        sidebar_toolbar.add_top_bar(sidebar_header)

        self.sidebar_list = Gtk.ListBox()
        self.sidebar_list.add_css_class("navigation-sidebar")
        self.sidebar_list.set_selection_mode(Gtk.SelectionMode.SINGLE)
        for step_id, label, icon_name in STEPS:
            row = Adw.ActionRow(title=label)
            row.set_name(step_id)
            row.add_prefix(Gtk.Image.new_from_icon_name(icon_name))
            self._sidebar_rows[step_id] = row
            self.sidebar_list.append(row)
        self.sidebar_list.connect("row-selected", self._on_sidebar_selected)

        sidebar_scroll = Gtk.ScrolledWindow()
        sidebar_scroll.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        sidebar_scroll.set_vexpand(True)
        sidebar_scroll.set_child(self.sidebar_list)

        sidebar_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6)
        sidebar_box.append(sidebar_scroll)
        self.sidebar_tools_btn = Gtk.ToggleButton(label="Setup & Werkzeuge ▸")
        self.sidebar_tools_btn.add_css_class("flat")
        self.sidebar_tools_btn.set_margin_start(8)
        self.sidebar_tools_btn.set_margin_end(8)
        self.sidebar_tools_btn.set_margin_bottom(8)
        self.sidebar_tools_btn.set_tooltip_text("Ersteinrichtung (Schlüssel, Cloudflare, Android-App) & Notfall-Werkzeuge ein-/ausblenden")
        self.sidebar_tools_btn.connect("toggled", self._on_toggle_sidebar_tools)
        sidebar_box.append(self.sidebar_tools_btn)

        sidebar_toolbar.set_content(sidebar_box)
        self.split_view.set_sidebar(Adw.NavigationPage.new(sidebar_toolbar, "Menü"))

        # --- Right Content Pane ---
        content_toolbar = Adw.ToolbarView()
        content_header = Adw.HeaderBar()
        self.content_title = Adw.WindowTitle(title="Willkommen", subtitle="Schritt-für-Schritt-Einrichtung")
        content_header.set_title_widget(self.content_title)
        self.header_all_green_btn = Gtk.Button(label="Prüfen")
        self.header_all_green_btn.set_visible(False)
        self.header_all_green_btn.connect("clicked", self._on_header_all_green_clicked)
        self.expert_mode_btn = Gtk.ToggleButton(label="Experten-Modus")
        self.expert_mode_btn.set_visible(False)
        self.expert_mode_btn.set_active(False)
        self.expert_mode_btn.connect("toggled", self._on_toggle_expert_mode)
        self.spinner = Gtk.Spinner()
        self.spinner.set_visible(False)
        content_header.pack_end(self.spinner)
        content_toolbar.add_top_bar(content_header)

        self.vault_mismatch_banner = Adw.Banner()
        self.vault_mismatch_banner.set_title(GLib.markup_escape_text("Vault-Schlüssel weicht vom Live-Worker ab"))
        self.vault_mismatch_banner.set_button_label("Jetzt abgleichen")
        self.vault_mismatch_banner.set_revealed(False)
        self.vault_mismatch_banner.connect("button-clicked", self._on_vault_mismatch_banner_clicked)
        content_toolbar.add_top_bar(self.vault_mismatch_banner)

        self.storage_channels_banner = Adw.Banner()
        self.storage_channels_banner.set_title(
            GLib.markup_escape_text("0 Speicherkanäle in D1 (storage_channels) — Kanäle aus catalog.ndjson übernehmen")
        )
        self.storage_channels_banner.set_button_label("Kanäle aus catalog.ndjson übernehmen")
        self.storage_channels_banner.set_revealed(False)
        self.storage_channels_banner.connect("button-clicked", self._on_import_channels_from_catalog_banner_clicked)
        content_toolbar.add_top_bar(self.storage_channels_banner)

        self.stack = Gtk.Stack()
        self.stack.set_transition_type(Gtk.StackTransitionType.CROSSFADE)
        self.stack.set_vexpand(True)

        self._build_step_start()
        self._build_step_keys()
        self._build_step_cloudflare()
        self._build_step_github()
        self._build_step_import()
        self._build_step_admin()
        self._build_step_recovery()
        self._build_step_offline_central()

        content_toolbar.set_content(self.stack)
        self.split_view.set_content(Adw.NavigationPage.new(content_toolbar, "Assistent"))

        # --- Bottom Compact Status Bar + Collapsible Log ---
        root_box.append(Gtk.Separator(orientation=Gtk.Orientation.HORIZONTAL))
        root_box.append(self._build_status_and_log_bar())

        # Always open in calm 3-tab everyday mode; user can expand Setup & Werkzeuge with 1 click anytime
        self._apply_expert_mode(False)
        self.sidebar_list.select_row(self._sidebar_rows["start"])
        self._load_all_fields_from_vault()
        self._refresh_autofill_status()
        self.append_log("TelePort Setup Studio gestartet. Gespeicherte Tresor-Daten wurden automatisch geladen.")
        GLib.timeout_add(450, self._schedule_silent_vault_sync_check)

    def _install_css_provider(self) -> None:
        try:
            display = Gdk.Display.get_default()
            if not display:
                return
            provider = Gtk.CssProvider()
            if hasattr(provider, "load_from_string"):
                provider.load_from_string(STUDIO_CSS)
            else:
                provider.load_from_data(STUDIO_CSS.encode("utf-8"))
            Gtk.StyleContext.add_provider_for_display(
                display,
                provider,
                Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION,
            )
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
            heading="Vault-Schlüssel mit Live-Worker abgleichen?",
            body="",
        )
        dlg.set_body_use_markup(True)
        body_markup = (
            f"{GLib.markup_escape_text('Der lokale Admin-Schlüssel im Tresor weicht vom laufenden Cloudflare Worker ab.')}\n\n"
            f"<b>{GLib.markup_escape_text(f'Lokal: {local_fp}  ≠  Live-Worker: {remote_fp}')}</b>\n\n"
            f"{GLib.markup_escape_text('Mit „Secrets jetzt abgleichen“ werden deine lokal gespeicherten Cloudflare-Secrets inkl. aktuellem Admin-Public-Key direkt an den Live-Worker gesendet.')}"
        )
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("step2", "Zu Schritt 2 springen")
        dlg.add_response("sync", "Secrets jetzt abgleichen")
        dlg.set_response_appearance("sync", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("sync")
        dlg.set_close_response("cancel")

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "sync":
                self._on_push_cf_secrets(None)
            elif resp == "step2":
                self._go_to_step("cloudflare")
                self.show_toast("In Schritt 2 auf „C. Zugangsdaten an Cloudflare senden“ klicken, um den Live-Worker abzugleichen.")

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

        # Update collapsed 1-line System-Status summary on Start page automatically!
        if hasattr(self, "ampel_expander"):
            states = [
                summary.get("worker_state"),
                summary.get("vault_state"),
                summary.get("catalog_state"),
                summary.get("devices_state"),
                summary.get("pool_state"),
            ]
            issues = sum(1 for st in states if st in ("warn", "error"))
            d1_s = self._last_d1_stats if isinstance(self._last_d1_stats, dict) else {}
            cat_cnt = int(d1_s.get("catalog_cnt") or 0) if d1_s.get("status") == "ok" else 0
            cat_part = f" · {cat_cnt:,} Titel".replace(",", ".") if cat_cnt > 0 else ""
            if issues == 0 and any(st == "ok" for st in states):
                self.ampel_expander.set_subtitle(
                    GLib.markup_escape_text(f"✅ Alles bereit{cat_part} · Aufklappen für Details")
                )
            elif issues > 0:
                self.ampel_expander.set_subtitle(
                    GLib.markup_escape_text(f"⚠️ {issues} Hinweis(e){cat_part} — aufklappen für 1-Klick-Lösung")
                )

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
        return False

    def _on_header_all_green_clicked(self, _btn: Gtk.Button) -> None:
        if hasattr(self, "stack") and self.stack.get_visible_child_name() != "start":
            self._go_to_step("start")
        self._on_run_all_green_live_check(notify_toast=True)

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
            self.show_toast("In Schritt 5 unten Speicherkanäle & Bot-Pool prüfen oder aktivieren.")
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
            return {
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
        except Exception as exc:
            return {"status": "error", "error": f"JSON-Parsefehler: {exc}"}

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
                    f"Noch 0 Speicherkanäle in D1 — {len(self._cached_catalog_channels)} Kanal-ID(s) in "
                    f"{Path(cat_path).name} erkannt: {preview_ids}{extra}"
                )
            else:
                banner_txt = (
                    f"Noch 0 Speicherkanäle in D1 (storage_channels) — {Path(cat_path).name} gefunden"
                )
                if not self._catalog_scan_in_flight:
                    self._schedule_background_catalog_channel_preview(cat_path)
        else:
            banner_txt = "Noch 0 Speicherkanäle in D1 (storage_channels) — Kanäle aus catalog.ndjson übernehmen"

        self.storage_channels_banner.set_title(GLib.markup_escape_text(banner_txt))
        self.storage_channels_banner.set_button_label("Kanäle aus catalog.ndjson übernehmen")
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
                    f"In „{fname}“ wurden keine Telegram-Kanal-IDs (-100…, t.me/c/… oder channel_id/chat_id) gefunden. "
                    "Du kannst deinen Speicherkanal in Schritt 5 manuell eintragen."
                )
            )
            dlg_empty.add_response("close", "Schließen")
            dlg_empty.add_response("admin", "Zu Schritt 5 springen")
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
            f"Aus „{fname}“ wurden {len(found)} eindeutige Telegram-Kanal-ID(s) erkannt "
            "und auf das kanonische -100…-Format normalisiert:"
        )
        footer = (
            "Alle oben gezeigten Kanäle werden als aktive Speicherkanäle (role = 'storage') "
            "in Cloudflare D1 (storage_channels) gespeichert."
        )
        body_markup = (
            f"{GLib.markup_escape_text(intro)}\n\n"
            f"<tt>{GLib.markup_escape_text(chr(10).join(preview_lines))}</tt>\n\n"
            f"{GLib.markup_escape_text(footer)}"
        )

        dlg = Adw.AlertDialog(
            heading="Kanäle aus catalog.ndjson übernehmen?",
            body="",
        )
        dlg.set_body_use_markup(True)
        dlg.set_body(body_markup)
        dlg.add_response("cancel", "Abbrechen")
        confirm_lbl = f"In D1 speichern ({len(channel_ids)} Kanal)" if len(channel_ids) == 1 else f"In D1 speichern ({len(channel_ids)} Kanäle)"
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
                    tmp_sql_path = Path(f"/tmp/teleport-storage-channels-{os.getpid()}-{int(time.time() * 1000)}.sql")
                    tmp_sql_path.write_text(sql_text + "\n", encoding="utf-8")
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
                all_csv = ",".join(valid_ids[:20])
                if hasattr(self, "adm_channel_id_row") and valid_ids:
                    self.adm_channel_id_row.set_text(valid_ids[0])
                if hasattr(self, "storage_channels_row") and not self.storage_channels_row.get_text().strip():
                    self.storage_channels_row.set_text(all_csv)
                if hasattr(self, "harvest_cache_row") and not self.harvest_cache_row.get_text().strip():
                    self.harvest_cache_row.set_text(valid_ids[0])
                self._save_step2_fields_to_vault()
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
            return True, f"✅ {len(valid_ids)} Speicherkanal/-kanäle erfolgreich in D1 übernommen!"

        self._run_background("Speicherkanäle aus catalog.ndjson übernehmen", task)

    def _on_run_all_green_live_check(
        self,
        notify_toast: bool = True,
        silent_startup: bool = False,
        force: bool = False,
    ) -> None:
        if self._live_check_in_flight or self._vault_check_in_flight:
            if notify_toast:
                self.show_toast("Live-Check läuft bereits…")
            return
        now_mono = time.monotonic()
        if not force and now_mono < self._vault_check_backoff_until:
            if not silent_startup and notify_toast:
                rem_b = max(1, int(self._vault_check_backoff_until - now_mono))
                self.show_toast(f"Cloudflare Free-Tier Schutzpause noch {rem_b} s aktiv.")
            return
        min_gap = 3.0 if notify_toast else 25.0
        if not force and self._vault_check_last_ts > 0 and (now_mono - self._vault_check_last_ts) < min_gap:
            if notify_toast:
                self.show_toast("Live-Status wurde gerade erst geprüft (Free-Tier-Schutz aktiv).")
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
                            self.show_toast("🟢 Alles grün! Alle 5 Live-Prüfungen bestanden.")
                        else:
                            parts = [f"{ok_c}/5 grün"]
                            if warn_c:
                                parts.append(f"{warn_c} Warnung(en)")
                            if err_c:
                                parts.append(f"{err_c} Fehler")
                            self.show_toast("Live-Check: " + " · ".join(parts) + " — klicke rechts auf „Jetzt beheben“.")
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

    # -------------------------------------------------------------------------
    # Navigation & UI Helpers
    # -------------------------------------------------------------------------

    def _on_toggle_sidebar_tools(self, btn: Gtk.ToggleButton) -> None:
        show_all = btn.get_active()
        btn.set_label("Setup & Werkzeuge ▾" if show_all else "Setup & Werkzeuge ▸")
        for sid in SECONDARY_STEP_IDS:
            row = self._sidebar_rows.get(sid)
            if row is not None:
                row.set_visible(show_all)

    def _on_toggle_expert_mode(self, btn: Gtk.ToggleButton) -> None:
        enabled = btn.get_active()
        self.cfg["expert_mode"] = "1" if enabled else "0"
        save_config(self.cfg)
        self._apply_expert_mode(enabled)
        self.show_toast("Experten-Modus aktiviert — alle Profi-Werkzeuge sichtbar." if enabled else "Alltags-Modus aktiv — nur die 3 wichtigsten Bereiche sichtbar.")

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
            "start": ("Willkommen bei TelePort", "Dein aktueller Einrichtungs-Status"),
            "keys": ("Schritt 1: Eigene Schlüssel & Backup", "Einmalig erstellen und sicher abspeichern"),
            "cloudflare": ("Schritt 2: Cloudflare & Telegram-Bot", "Server verbinden und starten"),
            "github": ("Schritt 3: Android-App bauen (GitHub)", "Optional — für Handy & Fire TV"),
            "import": ("Schritt 4: Filme & Serien hochladen", "Erst lokal verschlüsseln, dann hochladen"),
            "admin": ("Schritt 5: Admin-Verwaltung", "Einladungen, Nutzer, Wunsch-Board & Gastpässe (lokal signiert)"),
            "recovery": ("Schritt 6: Notfall & Sicherungen", "Schlüssel wiederherstellen, Tresor-Backup & Live-Logs"),
            "offline": ("Schritt 7: PC-Heimserver & Anti-Ban", "Optional für Experten: Verschlüsselte .bin-Chunks per WLAN-Beam an Fire TV"),
        }
        t, s = titles.get(step_id, (APP_NAME, ""))
        self.content_title.set_title(t)
        self.content_title.set_subtitle(s)
        if step_id == "admin":
            self._maybe_trigger_admin_autoload()
        elif step_id == "start":
            self._refresh_start_live_ampel()

    def show_toast(self, message: str, timeout: int = 4) -> None:
        toast = Adw.Toast.new(GLib.markup_escape_text(str(message)))
        toast.set_timeout(timeout)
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

        top_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        self.progress_bar = Gtk.ProgressBar()
        self.progress_bar.set_show_text(True)
        self.progress_bar.set_text("Bereit")
        self.progress_bar.set_fraction(0.0)
        self.progress_bar.set_hexpand(True)
        self.progress_bar.set_valign(Gtk.Align.CENTER)
        top_bar.append(self.progress_bar)

        self.log_toggle_btn = Gtk.ToggleButton(label="Details anzeigen")
        self.log_toggle_btn.add_css_class("flat")
        self.log_toggle_btn.connect("toggled", self._on_toggle_log)
        top_bar.append(self.log_toggle_btn)
        container.append(top_bar)

        self.log_revealer = Gtk.Revealer()
        self.log_revealer.set_transition_type(Gtk.RevealerTransitionType.SLIDE_UP)
        self.log_revealer.set_reveal_child(False)

        log_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        log_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        lbl = Gtk.Label(label="Technisches Protokoll", xalign=0.0)
        lbl.add_css_class("dim-label")
        lbl.set_hexpand(True)
        log_bar.append(lbl)
        btn_clr = Gtk.Button(label="Leeren")
        btn_clr.add_css_class("flat")
        btn_clr.connect("clicked", lambda _b: self.log_buffer.set_text(""))
        log_bar.append(btn_clr)
        log_box.append(log_bar)

        scrolled = Gtk.ScrolledWindow()
        scrolled.set_min_content_height(145)
        scrolled.set_max_content_height(210)
        self.log_view = Gtk.TextView()
        self.log_view.set_editable(False)
        self.log_view.set_monospace(True)
        self.log_view.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        self.log_buffer = self.log_view.get_buffer()
        scrolled.set_child(self.log_view)
        log_box.append(scrolled)

        self.log_revealer.set_child(log_box)
        container.append(self.log_revealer)
        return container

    def _on_toggle_log(self, btn: Gtk.ToggleButton) -> None:
        show = btn.get_active()
        self.log_revealer.set_reveal_child(show)
        btn.set_label("Details ausblenden" if show else "Details anzeigen")

    def _reveal_log_on_error(self) -> None:
        GLib.idle_add(lambda: (self.log_toggle_btn.set_active(True), False)[1])

    def append_log(self, text: str) -> None:
        ts = time.strftime("%H:%M:%S")
        safe_text = redact_sensitive_log_text(text)
        line = f"[{ts}] {safe_text}\n"
        try:
            with _STUDIO_LOG_LOCK:
                STUDIO_LOG_FILE.parent.mkdir(parents=True, exist_ok=True)
                os.chmod(STUDIO_LOG_FILE.parent, 0o700)
                if STUDIO_LOG_FILE.is_file() and STUDIO_LOG_FILE.stat().st_size > 2 * 1024 * 1024:
                    tail_bytes = STUDIO_LOG_FILE.read_bytes()[-(512 * 1024) :]
                    trim_fd = os.open(str(STUDIO_LOG_FILE), os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
                    with os.fdopen(trim_fd, "wb") as tfh:
                        tfh.write(tail_bytes)
                fd = os.open(str(STUDIO_LOG_FILE), os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
                with os.fdopen(fd, "w", encoding="utf-8") as fh:
                    fh.write(line)
                os.chmod(STUDIO_LOG_FILE, 0o600)
        except Exception:
            pass

        def _do() -> bool:
            end_iter = self.log_buffer.get_end_iter()
            self.log_buffer.insert(end_iter, line)
            mark = self.log_buffer.create_mark(None, self.log_buffer.get_end_iter(), False)
            self.log_view.scroll_to_mark(mark, 0.0, False, 0.0, 1.0)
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
        cmd = build_host_command(argv, cwd, extra_env)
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
            if watchdog is not None:
                watchdog.cancel()
        if timed_out.is_set():
            return -1, f"Zeitüberschreitung nach {int(timeout_sec or 0)}s."
        return rc, "\n".join(collected)

    def _run_background(
        self,
        title: str,
        fn: Callable[[], Tuple[bool, str]],
        on_complete: Optional[Callable[[bool, str], None]] = None,
    ) -> None:
        if self.running_task:
            self.show_toast("Es läuft bereits eine Aktion — bitte kurz warten.")
            return
        self.running_task = True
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
                if ok:
                    self.append_log(f"=== Fertig: {msg or title} ===")
                else:
                    self.append_log(f"=== Abgebrochen: {msg or title} ===")
                    self._reveal_log_on_error()

                def _finish_on_main() -> bool:
                    # Release busy lock strictly BEFORE firing follow-up callbacks (prevents Busy-Deadlocks)
                    self.running_task = False
                    self.spinner.stop()
                    self.spinner.set_visible(False)
                    if ok:
                        self.progress_bar.set_text(f"Fertig: {msg or title}")
                        self.progress_bar.set_fraction(1.0)
                        self.show_toast(msg or f"{title} erfolgreich!")
                    else:
                        self.progress_bar.set_text(f"Hinweis/Fehler: {title}")
                        self.progress_bar.set_fraction(0.0)
                        self.show_toast(msg or f"{title} fehlgeschlagen — siehe Details.")
                    self._refresh_autofill_status()
                    if on_complete is not None:
                        try:
                            on_complete(ok, msg)
                        except Exception as cb_exc:
                            self.append_log(f"Folge-Aktion fehlgeschlagen: {cb_exc}")
                    return False

                GLib.idle_add(_finish_on_main)

        threading.Thread(target=worker, daemon=True).start()

    # -------------------------------------------------------------------------
    # STEP 0: Start & Übersicht (0 Fachbegriffe!)
    # -------------------------------------------------------------------------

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
            subtitle="Checkliste (7 Schritte), Projekt-Ordner &amp; Datenbank-Name",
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
        self.overview_bot_row = _add_exp_overview_row("3. Telegram-Bot &amp; API", "cloudflare")
        self.overview_db_row = _add_exp_overview_row("4. Cloud-Datenbank", "cloudflare")
        self.overview_delta_row = _add_exp_overview_row("5. Filme &amp; Serien", "import")
        self.overview_antiban_row = _add_exp_overview_row("6. Anti-Ban-Schutz", "offline")
        self.overview_offline_row = _add_exp_overview_row("7. Offline-Koffer", "offline")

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

    # -------------------------------------------------------------------------
    # STEP 1: Eigene Schlüssel & Notfall-Backup (1 Klick!)
    # -------------------------------------------------------------------------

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

        exp_opt = Adw.ExpanderRow(title="Profi-Optionen (Schlüssel neu erzeugen / Public Key kopieren)")
        self.pubkey_row = Adw.ActionRow(title="Öffentlicher Admin-Key", subtitle="Noch nicht erstellt")
        btn_cp_pub = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
        btn_cp_pub.add_css_class("flat")
        btn_cp_pub.connect("clicked", self._on_copy_pubkey)
        self.pubkey_row.add_suffix(btn_cp_pub)
        exp_opt.add_row(self.pubkey_row)

        self.apk_fp_row = Adw.ActionRow(title="Android-App Fingerabdruck (SHA-256)", subtitle="Noch nicht erstellt")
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

    # -------------------------------------------------------------------------
    # STEP 2: Cloudflare & Telegram-Bot
    # -------------------------------------------------------------------------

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
            title="🤖 Anleitung: Telegram-Bot in 4 Schritten richtig einrichten",
            subtitle="Kurz &amp; verständlich — hier aufklappen, wenn du deinen Bot zum ersten Mal verbindest",
        )
        for g_title, g_sub in (
            ("1. Bot bei @BotFather anlegen", "Schreib in Telegram @BotFather an → sende /newbot → Name vergeben → den erhaltenen Bot-Token oben einfügen."),
            ("2. Bot in deine privaten Film-Kanäle einladen", "Öffne jeden privaten Film-/Speicherkanal → Kanalinfo → Administratoren → Deinen Bot hinzufügen (Nachrichten posten &amp; löschen)."),
            ("3. Optional fürs Freundes-Netzwerk (Bot-to-Bot)", "Nur wenn mehrere Bots sich automatisch abgleichen sollen: In @BotFather → /mybots → Bot Settings → Bot-to-Bot Communication aktivieren."),
            ("4. Alles per 1-Klick verbinden &amp; absichern", "Unten Cloudflare (A–D) ausführen und danach Schritt E „Bot einrichten“ klicken — das setzt Webhook, Mini-App-Button &amp; Schutzsperre automatisch!"),
        ):
            exp_bot_guide.add_row(Adw.ActionRow(title=g_title, subtitle=g_sub))
        grp_in.add(exp_bot_guide)

        autofill_row = Adw.ActionRow(
            title="Auto-Fill, Merken &amp; API-Test (1 Klick)",
            subtitle="Alle Felder werden beim Start automatisch aus deinem lokalen Tresor geladen und beim Merken/Senden mitgesichert",
        )
        af_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_af = Gtk.Button(label="Auto-Fill")
        btn_af.connect("clicked", self._on_autofill_all_vars)
        btn_save_local = Gtk.Button(label="Lokal merken")
        btn_save_local.set_tooltip_text("Speichert alle eingegebenen Tokens & Variablen lokal (chmod 0600) — wird beim nächsten Start automatisch geladen & im .tpvault.enc-Backup mitgesichert")
        btn_save_local.connect("clicked", self._on_save_step2_local)
        btn_check = Gtk.Button(label="APIs testen")
        btn_check.add_css_class("suggested-action")
        btn_check.connect("clicked", self._on_run_api_checks)
        af_box.append(btn_af)
        af_box.append(btn_save_local)
        af_box.append(btn_check)
        autofill_row.add_suffix(af_box)
        grp_in.add(autofill_row)

        self.api_check_expander = Adw.ExpanderRow(
            title="Ergebnis der API- &amp; Verbindungs-Prüfung",
            subtitle="Klicke oben auf „APIs testen“, um Telegram, TMDb, OMDb, Cloudflare &amp; Admin-Key live zu prüfen",
        )
        self.chk_tg_row = Adw.ActionRow(title="Telegram Bot &amp; Webhook", subtitle="Noch nicht geprüft")
        self.chk_tmdb_row = Adw.ActionRow(title="TMDb (Filmposter &amp; Beschreibungen)", subtitle="Noch nicht geprüft")
        self.chk_extras_row = Adw.ActionRow(title="OMDb &amp; KinoCheck (Bewertungen &amp; Trailer)", subtitle="Noch nicht geprüft")
        self.chk_cf_row = Adw.ActionRow(title="Cloudflare (Login, Datenbank D1 &amp; KV)", subtitle="Noch nicht geprüft")
        self.chk_health_row = Adw.ActionRow(title="TelePort-Server (/health)", subtitle="Noch nicht geprüft")
        self.chk_admin_sig_row = Adw.ActionRow(title="Admin-Signatur (lokaler Schlüssel ↔ Server)", subtitle="Noch nicht geprüft")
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

        r2 = Adw.ActionRow(title="B. Cloud-Datenbank (D1) &amp; KV prüfen", subtitle="Prüft Datenbank „teleport-db“, KV „MOVIE_SAVED“ &amp; aktive Cloudflare-Secrets")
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
            title="Live-Status auf Cloudflare (D1, KV &amp; gesetzte Secrets)",
            subtitle="Klicke oben auf „Prüfen“, um zu sehen, was bereits auf Cloudflare aktiv ist",
        )
        self.cf_remote_d1_row = Adw.ActionRow(title="Cloud-Datenbank (D1)", subtitle="Noch nicht geprüft")
        self.cf_remote_kv_row = Adw.ActionRow(title="KV-Speicher (Web-Login &amp; Sessions)", subtitle="Noch nicht geprüft")
        self.cf_remote_sec_row = Adw.ActionRow(title="Aktive Secrets auf Cloudflare (nur Namen)", subtitle="Noch nicht geprüft")
        self.cf_remote_exp.add_row(self.cf_remote_d1_row)
        self.cf_remote_exp.add_row(self.cf_remote_kv_row)
        self.cf_remote_exp.add_row(self.cf_remote_sec_row)
        grp_act.add(self.cf_remote_exp)

        r3 = Adw.ActionRow(title="C. Zugangsdaten an Cloudflare senden", subtitle="Überträgt Bot-Token, Admin-ID &amp; öffentliche Sicherheitsschlüssel")
        b3 = Gtk.Button(label="Senden", valign=Gtk.Align.CENTER)
        b3.add_css_class("suggested-action")
        b3.connect("clicked", self._on_push_cf_secrets)
        r3.add_suffix(b3)
        grp_act.add(r3)

        r4 = Adw.ActionRow(title="D. Tabellen vorbereiten &amp; Server starten", subtitle="Richtet die Datenbank ein und startet deinen TelePort-Server")
        b4 = Gtk.Button(label="Server starten", valign=Gtk.Align.CENTER)
        b4.add_css_class("suggested-action")
        b4.connect("clicked", self._on_migrate_and_deploy)
        r4.add_suffix(b4)
        grp_act.add(r4)

        r5 = Adw.ActionRow(
            title="E. Bot automatisch absichern &amp; einrichten (1-Klick)",
            subtitle="Setzt Webhook, Mini-App-Button, Privatsphäre-Sperre (Bot API 10.5) &amp; Hydra-Notfall-Anker",
        )
        b5 = Gtk.Button(label="Bot einrichten", valign=Gtk.Align.CENTER)
        b5.add_css_class("suggested-action")
        b5.connect("clicked", self._on_bot_auto_setup)
        r5.add_suffix(b5)
        grp_act.add(r5)

        r6 = Adw.ActionRow(
            title="F. Live-Smoke-Test ausführen (Stufe 1–2)",
            subtitle="Prüft /health, /sw.js, Sicherheits-Header &amp; Bot-Webhook direkt live auf dem Worker",
        )
        b6 = Gtk.Button(label="Smoke-Test", valign=Gtk.Align.CENTER)
        b6.connect("clicked", self._on_run_smoke_test)
        r6.add_suffix(b6)
        grp_act.add(r6)
        body.append(grp_act)

    # -------------------------------------------------------------------------
    # STEP 3: Android-App bauen (GitHub)
    # -------------------------------------------------------------------------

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

    # -------------------------------------------------------------------------
    # STEP 4: Filme & Serien hochladen (1-Klick-Flow!)
    # -------------------------------------------------------------------------

    def _build_step_import(self) -> None:
        _, body = self._make_step_page("import", ("admin", "Weiter zu Schritt 5: Admin-Verwaltung →"))

        grp_src = Adw.PreferencesGroup(
            title="Filme &amp; Serien aktualisieren",
            description="Datei wählen und starten — Delta-Diff, Staffel-Packing (80–90 % weniger D1-Writes) und Multi-Row-Batching laufen automatisch im Hintergrund.",
        )

        self.import_input_row = self._add_path_row(
            grp_src, "Katalog-Datei (.db, .ndjson, .json, .csv)", self.cfg.get("import_input_file", ""), False, self._on_import_input_changed
        )
        btn_merge_inline = Gtk.Button(label="Kanäle vereinen…", valign=Gtk.Align.CENTER)
        btn_merge_inline.set_tooltip_text("2+ Kanal-Dateien lokal zu einer Master-Datei zusammenführen (ohne doppelte Filme zu überschreiben)")
        btn_merge_inline.connect("clicked", self._on_merge_channel_files)
        self.import_input_row.add_suffix(btn_merge_inline)

        act_row = Adw.ActionRow(
            title="Katalog in die Cloud laden",
            subtitle="Verschlüsselt lokal (Zero-Knowledge) &amp; erstellt vorab automatisch ein Cloud-Backup",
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
            subtitle="Klicke auf „Vorschau“ für genaue Anzahl, D1-Writes &amp; Uploadzeit — bei großen Updates erscheinen hier automatisch Smart-Optionen.",
        )
        self._smart_big_update_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self._smart_big_update_box.set_visible(False)
        btn_smart_snap = Gtk.Button(label="0-Worker R2-Snapshot")
        btn_smart_snap.set_tooltip_text("Kompletten Katalog als 0-Worker R2-Snapshot packen & hochladen (überlebt GitHub-Deploys!)")
        btn_smart_snap.connect("clicked", self._on_export_and_deploy_snapshot)
        btn_smart_midnight = Gtk.Button(label="Vor 00:00 UTC")
        btn_smart_midnight.set_tooltip_text("Plant den Komplett-Upload kurz vor dem 00:00-UTC-Reset für minimale Sperrzeit")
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
            title="Profi-Optionen &amp; Fallbacks",
            subtitle="0-Worker R2-Snapshot, Vor-Mitternacht-Timer, Master-DB-Bereinigung, Delta-Reset &amp; Pfade",
        )

        self.import_target_row = Adw.ActionRow(title="Ziel-Datenbank", subtitle="Prüfe…")
        exp_adv.add_row(self.import_target_row)

        # --- 0-Worker R2-Snapshot Status, Config & Live Progress ---
        self.r2_snap_status_row = Adw.ActionRow(
            title="0-Worker R2-Snapshot deployen",
            subtitle="Direkter R2-Abruf ohne Worker-Calls — überlebt jedes GitHub-Auto-Deploy",
        )
        self.r2_snap_pill = Gtk.Label(label="Fallback: Workers Static Assets", valign=Gtk.Align.CENTER)
        self.r2_snap_pill.add_css_class("tp-pill")
        self.r2_snap_pill.add_css_class("tp-pill-neutral")
        self.r2_snap_status_row.add_suffix(self.r2_snap_pill)
        exp_adv.add_row(self.r2_snap_status_row)

        self.r2_bucket_row = Adw.EntryRow(title="R2-Bucket-Name (leer = Static-Assets-Fallback)")
        self.r2_bucket_row.set_text(self.cfg.get("r2_snapshot_bucket", ""))
        self.r2_bucket_row.connect("changed", lambda _e: self._on_r2_config_changed())
        exp_adv.add_row(self.r2_bucket_row)

        self.r2_public_url_row = Adw.EntryRow(title="Öffentliche R2-URL (https://pub-….r2.dev oder Custom-Domain)")
        self.r2_public_url_row.set_text(self.cfg.get("r2_snapshot_public_url", ""))
        self.r2_public_url_row.connect("changed", lambda _e: self._on_r2_config_changed())
        exp_adv.add_row(self.r2_public_url_row)

        fallback_actions_row = Adw.ActionRow(
            title="0-Worker R2-Snapshot &amp; große Updates",
            subtitle="Packt Chunks (0x02 GCM), signiert Manifest (Ed25519) &amp; lädt atomar zu R2 hoch",
        )
        fb_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_snap_deploy = Gtk.Button(label="0-Worker R2-Snapshot packen & hochladen")
        btn_snap_deploy.add_css_class("suggested-action")
        btn_snap_deploy.connect("clicked", self._on_export_and_deploy_snapshot)
        btn_snap_static = Gtk.Button(label="Static-Fallback")
        btn_snap_static.set_tooltip_text("Erzwingt den klassischen Workers-Static-Assets-Snapshot ohne R2")
        btn_snap_static.connect("clicked", lambda b: self._on_export_and_deploy_snapshot(b, force_static=True))
        btn_pre_midnight = Gtk.Button(label="Vor 00:00 UTC")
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
        self.r2_snap_prog_lbl = Gtk.Label(label="Bereit für 0-Worker R2-Snapshot", xalign=0.0, hexpand=True)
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
            title="Fehlende Titel als gelöscht markieren (nur komplette Master-DB!)",
            subtitle="AUS lassen bei Dateien aus weiteren Kanälen — nur aktivieren, wenn diese Datei deinen gesamten Bestand enthält.",
        )
        self.prune_missing_switch.set_active(False)
        exp_adv.add_row(self.prune_missing_switch)

        self.delta_mode_switch = Adw.SwitchRow(
            title="Delta-Modus (nur neue &amp; geänderte Einträge)",
            subtitle="Standardmäßig aktiv — überspringt Unverändertes automatisch.",
        )
        self.delta_mode_switch.set_active(True)
        exp_adv.add_row(self.delta_mode_switch)

        self.delta_status_row = Adw.ActionRow(title="Lokaler Delta-Stand", subtitle="Prüfe…")
        btn_reset = Gtk.Button(label="Zurücksetzen", valign=Gtk.Align.CENTER)
        btn_reset.set_tooltip_text("Erzwingt beim nächsten Mal einen kompletten Neu-Upload")
        btn_reset.connect("clicked", self._on_reset_delta_state)
        self.delta_status_row.add_suffix(btn_reset)
        exp_adv.add_row(self.delta_status_row)

        self.pack_seasons_switch = Adw.SwitchRow(
            title="Staffel-Packing (spart 80–90 % D1-Writes)",
            subtitle="Packt alle Episoden einer Staffel in 1 Zeile statt 1 Zeile pro Episode.",
        )
        self.pack_seasons_switch.set_active(True)
        exp_adv.add_row(self.pack_seasons_switch)

        self.d1_quota_guard_switch = Adw.SwitchRow(
            title="D1-Tageslimit-Puffer (85.000 Writes/Tag)",
            subtitle="Lässt 15.000 Writes/Tag für Live-Logins &amp; Invites frei und pausiert bei Bedarf automatisch bis 00:05 UTC.",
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

    # -------------------------------------------------------------------------
    # STEP 5: Admin-Verwaltung (Nutzer, Geräte, Key-Rotation, Webhook)
    # -------------------------------------------------------------------------

    def _build_step_admin(self) -> None:
        _, body = self._make_step_page("admin", ("recovery", "Weiter zu Notfall & Sicherung →"))

        grp_stats = Adw.PreferencesGroup(
            title="Live-Überblick (Ersatz für das Web-Admin-Dashboard)",
            description="Liest deine Cloud-Datenbank direkt aus — verbraucht kein Schreib-Limit und entschlüsselt keine Filmtitel auf Cloudflare.",
        )
        self.adm_stats_row = Adw.ActionRow(
            title="Datenbank- &amp; Katalog-Stand abrufen",
            subtitle="Klicke rechts auf „Überblick laden“, um alle Kennzahlen übersichtlich anzuzeigen",
        )
        b_stats = Gtk.Button(label="Überblick laden", valign=Gtk.Align.CENTER)
        b_stats.add_css_class("suggested-action")
        b_stats.connect("clicked", self._on_admin_load_db_stats)
        self.adm_stats_row.add_suffix(b_stats)
        grp_stats.add(self.adm_stats_row)

        self.adm_stat_catalog_row = Adw.ActionRow(title="🎬 Katalog &amp; Stream-Quellen", subtitle="Noch nicht geladen")
        self.adm_stat_users_row = Adw.ActionRow(title="👥 Nutzer, Geräte &amp; Schlüssel", subtitle="Noch nicht geladen")
        self.adm_stat_channels_row = Adw.ActionRow(title="📡 Speicher-Kanäle &amp; Datenbank-Größe", subtitle="Noch nicht geladen")
        grp_stats.add(self.adm_stat_catalog_row)
        grp_stats.add(self.adm_stat_users_row)
        grp_stats.add(self.adm_stat_channels_row)
        body.append(grp_stats)

        # --- K4: 1-Klick-VIP-Schlüssel-Cockpit (Einladungen, 6-Ziffern-Freigabe & Clubkarte) ---
        grp_vip_cockpit = Adw.PreferencesGroup(
            title="★ VIP-Schlüssel-Cockpit (1-Klick-Einladung, Telefon-Hilfe &amp; Clubkarte)",
            description="Familie &amp; Freunde per Zauberlink, 6-Ziffern-Code (3 Alltags-Symbole) oder druckbarer Scheckkarte einladen — 100 % Zero-Knowledge.",
        )

        vip_inv_row = Adw.ActionRow(
            title="Neue ★ VIP-Einladung erstellen",
            subtitle="Nur Namen eingeben (z. B. Oma) — erzeugt WhatsApp-/Telegram-Link, QR-Code &amp; Live-Status",
        )
        btn_vip_new = Gtk.Button(label="Neue ★ VIP-Einladung erstellen", valign=Gtk.Align.CENTER)
        btn_vip_new.add_css_class("suggested-action")
        btn_vip_new.connect("clicked", self._on_open_create_vip_invite_dialog)
        vip_inv_row.add_suffix(btn_vip_new)
        grp_vip_cockpit.add(vip_inv_row)

        self._vip_invites_rows: List[Gtk.Widget] = []
        self.vip_invites_exp = Adw.ExpanderRow(
            title="Offene ★ VIP-Einladungen",
            subtitle="Live-Status prüfen oder Einladung per Not-Aus abbrechen",
        )
        btn_vip_inv_load = Gtk.Button(label="Laden", valign=Gtk.Align.CENTER)
        btn_vip_inv_load.connect(
            "clicked",
            lambda b: (self.vip_invites_exp.set_expanded(True), self._on_vip_list_invites(b)),
        )
        self.vip_invites_exp.add_suffix(btn_vip_inv_load)
        grp_vip_cockpit.add(self.vip_invites_exp)

        # Dauerhafte Kopier- & QR-Leiste für die zuletzt erstellte ★ VIP-Einladung
        self._last_vip_invite: Dict[str, str] = {
            "invite_id": "",
            "name": "",
            "magic_link": "",
            "copyable_code": "",
            "telegram_tma_link": "",
            "telegram_bot_link": "",
            "whatsapp_share_text": "",
            "telegram_share_text": "",
        }
        self.vip_last_invite_exp = Adw.ExpanderRow(
            title="Letzte ★ VIP-Einladung &amp; Kopier-Links",
            subtitle="Noch keine ★ VIP-Einladung in dieser Sitzung erstellt — alle Links &amp; QR-Code bleiben hier abrufbar",
        )
        btn_vip_last_qr = Gtk.Button(label="QR-Code", valign=Gtk.Align.CENTER)
        btn_vip_last_qr.set_tooltip_text("QR-Code & Kopier-Dialog der letzten ★ VIP-Einladung erneut öffnen")
        btn_vip_last_qr.connect("clicked", self._on_show_last_vip_invite_qr_dialog)
        self.vip_last_invite_exp.add_suffix(btn_vip_last_qr)

        def _make_vip_copy_row(title: str, key: str, toast_ok: str) -> Adw.ActionRow:
            row = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="Noch nicht erstellt")
            btn = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            btn.add_css_class("flat")
            btn.set_tooltip_text(f"{title} kopieren")
            btn.connect(
                "clicked",
                lambda _b, k=key, ok_msg=toast_ok: (
                    self._copy_text_to_clipboard(self._last_vip_invite.get(k, ""), ok_msg)
                    if self._last_vip_invite.get(k, "")
                    else self.show_toast("Bitte zuerst oben eine ★ VIP-Einladung erstellen.")
                ),
            )
            row.add_suffix(btn)
            self.vip_last_invite_exp.add_row(row)
            return row

        self.vip_last_magic_row = _make_vip_copy_row(
            "1-Klick-PWA-/Zauberlink (Browser)",
            "magic_link",
            "1-Klick-PWA-/Zauberlink kopiert!",
        )
        self.vip_last_code_row = _make_vip_copy_row(
            "★ VIP-Zugangscode (zum Einfügen in der App)",
            "copyable_code",
            "★ VIP-Zugangscode kopiert!",
        )
        self.vip_last_tma_row = _make_vip_copy_row(
            "Telegram Mini-App-Link",
            "telegram_tma_link",
            "Telegram Mini-App-Link kopiert!",
        )
        self.vip_last_bot_row = _make_vip_copy_row(
            "Telegram Bot-Chat-Link (für Bot-Versand)",
            "telegram_bot_link",
            "Telegram Bot-Chat-Link kopiert!",
        )
        self.vip_last_wa_row = _make_vip_copy_row(
            "WhatsApp / SMS / Browser-Nachricht",
            "whatsapp_share_text",
            "WhatsApp-/SMS-Nachricht kopiert!",
        )
        self.vip_last_tg_row = _make_vip_copy_row(
            "Telegram-Nachricht (Link + Code)",
            "telegram_share_text",
            "Telegram-Nachricht kopiert!",
        )
        grp_vip_cockpit.add(self.vip_last_invite_exp)

        # 6-Ziffern-Freigabe-Karte (Telefon-Hilfe, Fire TV & verlorenes Handy)
        self.vip_live_code_row = Adw.EntryRow(title="6-Ziffern-Freigabe-Code (Telefon-Hilfe / Fire TV / neues Handy)")
        btn_live_lookup = Gtk.Button(label="Ticket prüfen", valign=Gtk.Align.CENTER)
        btn_live_lookup.add_css_class("suggested-action")
        btn_live_lookup.connect("clicked", self._on_vip_lookup_live_pairing)
        self.vip_live_code_row.add_suffix(btn_live_lookup)
        grp_vip_cockpit.add(self.vip_live_code_row)

        self._active_live_pairing_ticket: Optional[dict] = None
        self._live_pairing_target_choices: List[Tuple[str, List[Tuple[str, str]], str]] = []
        self._live_pairing_replace_devices: List[Tuple[str, str]] = []
        self._live_pairing_last_user_uh: Optional[str] = None
        self.vip_live_card_row = Adw.ActionRow()
        self.vip_live_card_row.set_visible(False)
        live_card_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        live_card_box.set_margin_top(10)
        live_card_box.set_margin_bottom(12)
        live_card_box.set_margin_start(12)
        live_card_box.set_margin_end(12)

        self.vip_live_dev_lbl = Gtk.Label(xalign=0.0, wrap=True)
        live_card_box.append(self.vip_live_dev_lbl)

        sas_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        sas_frame.add_css_class("tp-sas-box")
        sas_cap = Gtk.Label(label="Bitte am Telefon oder TV die 3 Symbole abgleichen:", xalign=0.0)
        sas_cap.add_css_class("caption")
        sas_cap.add_css_class("dim-label")
        self.vip_live_sas_lbl = Gtk.Label(xalign=0.0, wrap=True)
        self.vip_live_sas_lbl.add_css_class("tp-sas-symbol")
        sas_frame.append(sas_cap)
        sas_frame.append(self.vip_live_sas_lbl)
        live_card_box.append(sas_frame)

        self.vip_live_user_combo = Adw.ComboRow(title="Bestehendem ★ VIP-Konto zuordnen (optional)")
        self.vip_live_user_model = Gtk.StringList.new(["Neues VIP-Konto automatisch anlegen"])
        self.vip_live_user_combo.set_model(self.vip_live_user_model)
        live_card_box.append(self.vip_live_user_combo)

        self.vip_live_quota_lbl = Gtk.Label(xalign=0.0, wrap=True, visible=False)
        self.vip_live_quota_lbl.add_css_class("warning")
        self.vip_live_quota_lbl.add_css_class("caption")
        live_card_box.append(self.vip_live_quota_lbl)

        self.vip_live_trusted_chk = Gtk.CheckButton(
            label="Als Hauptgerät inkl. PSK freigeben (für PC / Smartphone — bei TV automatisch aus)"
        )
        self.vip_live_trusted_chk.set_active(False)
        live_card_box.append(self.vip_live_trusted_chk)

        self.vip_live_replace_chk = Gtk.CheckButton(
            label="Älteres Gerät gleichzeitig abmelden (unten wählbar, ohne 30-Tage-Abzug)"
        )
        self.vip_live_replace_chk.set_active(False)
        live_card_box.append(self.vip_live_replace_chk)

        self.vip_live_replace_combo = Adw.ComboRow(title="Welches Altgerät soll ersetzt werden?")
        self.vip_live_replace_model = Gtk.StringList.new(["Kein aktives Altgerät vorhanden"])
        self.vip_live_replace_combo.set_model(self.vip_live_replace_model)
        self.vip_live_replace_combo.set_visible(False)
        live_card_box.append(self.vip_live_replace_combo)

        self.vip_live_escrow_chk = Gtk.CheckButton(
            label="Merkliste & ‚Weiter schauen‘ wiederherstellen (Treuhänder)"
        )
        self.vip_live_escrow_chk.set_active(False)
        live_card_box.append(self.vip_live_escrow_chk)

        self.vip_live_escrow_hint_lbl = Gtk.Label(
            xalign=0,
            wrap=True,
            visible=False,
        )
        self.vip_live_escrow_hint_lbl.add_css_class("dim-label")
        self.vip_live_escrow_hint_lbl.add_css_class("caption")
        live_card_box.append(self.vip_live_escrow_hint_lbl)

        self.vip_live_user_combo.connect("notify::selected", lambda *_a: self._update_live_pairing_hints())
        self.vip_live_replace_chk.connect("toggled", lambda *_a: self._update_live_pairing_hints())
        self.vip_live_escrow_chk.connect("toggled", lambda *_a: self._update_live_pairing_hints())

        live_act_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_live_clear = Gtk.Button(label="Verwerfen")
        btn_live_clear.connect("clicked", lambda _b: self._clear_live_pairing_card())
        self.vip_live_approve_btn = Gtk.Button(label="Symbole stimmen — als ★ VIP freigeben")
        self.vip_live_approve_btn.add_css_class("suggested-action")
        self.vip_live_approve_btn.connect("clicked", self._on_vip_approve_live_pairing)
        live_act_bar.append(btn_live_clear)
        live_act_bar.append(self.vip_live_approve_btn)
        live_card_box.append(live_act_bar)

        self.vip_live_card_row.set_child(live_card_box)
        grp_vip_cockpit.add(self.vip_live_card_row)

        # Druckbare TelePort ★ VIP-Clubkarte (85,6 × 54 mm)
        self.vip_club_name_row = Adw.EntryRow(title="Druckbare „TelePort ★ VIP-Clubkarte“ — Name (z. B. Oma)")
        btn_club_create = Gtk.Button(label="Clubkarte erstellen & drucken", valign=Gtk.Align.CENTER)
        btn_club_create.add_css_class("suggested-action")
        btn_club_create.set_tooltip_text("Erzeugt eine 85,6 × 54 mm Scheckkarte (HTML/SVG) mit 256-Bit-QR & 16-Zeichen-Notfallcode")
        btn_club_create.connect("clicked", self._on_vip_create_club_card)
        self.vip_club_name_row.add_suffix(btn_club_create)
        grp_vip_cockpit.add(self.vip_club_name_row)

        self._vip_club_rows: List[Gtk.Widget] = []
        self.vip_club_exp = Adw.ExpanderRow(
            title="Aktive TelePort ★ VIP-Clubkarten",
            subtitle="Druckdatei erneut öffnen oder verlorene Karte mit 1 Klick sperren",
        )
        btn_club_load = Gtk.Button(label="Karten laden", valign=Gtk.Align.CENTER)
        btn_club_load.connect(
            "clicked",
            lambda b: (self.vip_club_exp.set_expanded(True), self._on_vip_list_club_cards(b)),
        )
        self.vip_club_exp.add_suffix(btn_club_load)
        grp_vip_cockpit.add(self.vip_club_exp)

        # Klassische TPKEY1-Einladungs-Tokens (Mehrfach-Einladungen verwalten)
        self._classic_invites_rows: List[Gtk.Widget] = []
        self.classic_invites_exp = Adw.ExpanderRow(
            title="Klassische Einladungs-Links (TPKEY1 / Mehrfach-Einladung)",
            subtitle="Optional: Klassische Einladungs-Tokens mit Nutzungslimit erstellen, anzeigen &amp; widerrufen",
        )
        classic_inv_btns = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        btn_classic_new = Gtk.Button(label="Neu erstellen")
        btn_classic_new.connect("clicked", self._on_open_create_classic_invite_dialog)
        btn_classic_load = Gtk.Button(label="Laden")
        btn_classic_load.connect(
            "clicked",
            lambda b: (self.classic_invites_exp.set_expanded(True), self._on_admin_list_classic_invites(b)),
        )
        classic_inv_btns.append(btn_classic_new)
        classic_inv_btns.append(btn_classic_load)
        self.classic_invites_exp.add_suffix(classic_inv_btns)
        grp_vip_cockpit.add(self.classic_invites_exp)

        body.append(grp_vip_cockpit)

        grp_users = Adw.PreferencesGroup(
            title="Nutzer freischalten oder sofort sperren (lokal signiert)",
            description="Jeder Befehl wird auf diesem PC mit deinem privaten Admin-Schlüssel signiert (X-Admin-Sig). So bleibt Cloudflare Zero-Knowledge.",
        )
        self.adm_tg_id_row = Adw.EntryRow(title="Telegram-Benutzer-ID (z. B. 123456789)")
        grp_users.add(self.adm_tg_id_row)

        self.adm_tg_label_row = Adw.EntryRow(title="Spitzname / Notiz (optional — bleibt nur lokal auf diesem PC)")
        self._set_tip(self.adm_tg_label_row, "Wird nur lokal in deinem verschlüsselbaren 0600-Adressbuch (admin-contacts.json) gespeichert, damit du in der Liste sofort Namen & Telegram-IDs statt kryptischer Hashes siehst.")
        grp_users.add(self.adm_tg_label_row)

        self.adm_role_row = Adw.ComboRow(title="Berechtigung (Rolle)")
        self.adm_role_codes = ["member", "trusted", "admin"]
        self.adm_role_model = Gtk.StringList.new([
            "Mitglied (normaler Nutzer)",
            "Vertrauenswürdig (darf hochladen)",
            "Admin (volle Rechte)",
        ])
        self.adm_role_row.set_model(self.adm_role_model)
        grp_users.add(self.adm_role_row)

        self.adm_status_row = Adw.ComboRow(title="Zugangs-Status")
        self.adm_status_codes = ["active", "revoked", "shadow_quarantine"]
        self.adm_status_model = Gtk.StringList.new([
            "Aktiv (Zugang erlaubt)",
            "Gesperrt (Zugang widerrufen)",
            "Schatten-Quarantäne (still blockiert)",
        ])
        self.adm_status_row.set_model(self.adm_status_model)
        grp_users.add(self.adm_status_row)

        u_btn_row = Adw.ActionRow(title="Aktion ausführen")
        u_btn_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        btn_save_user = Gtk.Button(label="Nutzer speichern")
        btn_save_user.add_css_class("suggested-action")
        btn_save_user.connect("clicked", self._on_admin_upsert_user)
        btn_revoke_user = Gtk.Button(label="Sofort sperren")
        btn_revoke_user.add_css_class("destructive-action")
        btn_revoke_user.set_tooltip_text("Sperrt den Nutzer, widerruft alle seine Geräte und löscht seine Schlüssel-Hüllen")
        btn_revoke_user.connect("clicked", self._on_admin_revoke_user_quick)
        u_btn_box.append(btn_save_user)
        u_btn_box.append(btn_revoke_user)
        u_btn_row.add_suffix(u_btn_box)
        grp_users.add(u_btn_row)
        body.append(grp_users)

        grp_dev = Adw.PreferencesGroup(
            title="Geräte &amp; Schlüssel",
        )
        self.adm_devices_row = Adw.ActionRow(
            title="Alle Nutzer &amp; Geräte",
            subtitle="Aktualisiert die Liste oder sendet den Film-Schlüssel an wartende Geräte",
        )
        dev_top_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_self_qr = Gtk.Button(label="Mein QR")
        b_self_qr.set_tooltip_text("Zeigt deinen eigenen Admin-QR-Code zum Koppeln deines eigenen Handys")
        b_self_qr.connect("clicked", self._on_admin_show_self_psk)
        b_list = Gtk.Button(label="Aktualisieren")
        b_list.connect("clicked", self._on_admin_list_devices)
        b_grant = Gtk.Button(label="Schlüssel senden")
        b_grant.add_css_class("suggested-action")
        b_grant.set_tooltip_text("Sendet den Film-Schlüssel an alle verifizierten Geräte")
        b_grant.connect("clicked", self._on_admin_grant_all)
        dev_top_box.append(b_self_qr)
        dev_top_box.append(b_list)
        dev_top_box.append(b_grant)
        self.adm_devices_row.add_suffix(dev_top_box)
        grp_dev.add(self.adm_devices_row)

        dev_maint_exp = Adw.ExpanderRow(
            title="Sicherheit &amp; Wartung",
            subtitle="Schlüssel rotieren (Notfall) oder Bot-Webhook neu verbinden",
        )
        r_rot_epoch = Adw.ActionRow(
            title="Schlüsselbund-Epoche rotieren (v+1 · ohne Neuverschlüsselung)",
            subtitle="Fügt neuen App-Schlüssel v(N+1) hinzu; alte Katalogzeilen bleiben lesbar",
        )
        b_rot_epoch = Gtk.Button(label="Epoche rotieren", valign=Gtk.Align.CENTER)
        b_rot_epoch.add_css_class("suggested-action")
        b_rot_epoch.connect("clicked", self._on_admin_rotate_keyring_epoch)
        r_rot_epoch.add_suffix(b_rot_epoch)
        dev_maint_exp.add_row(r_rot_epoch)

        r_rot = Adw.ActionRow(title="Neuen Schlüssel rotieren (2-Phasen)", subtitle="Erstellt neue Key-Version für alle aktiven Geräte")
        b_rot = Gtk.Button(label="Key rotieren", valign=Gtk.Align.CENTER)
        b_rot.add_css_class("destructive-action")
        b_rot.connect("clicked", self._on_admin_rotate_key)
        r_rot.add_suffix(b_rot)
        dev_maint_exp.add_row(r_rot)

        r_wh = Adw.ActionRow(title="Telegram-Bot-Webhook verbinden", subtitle="Verknüpft deinen Bot neu mit dem Cloudflare-Worker")
        b_wh = Gtk.Button(label="Webhook aktivieren", valign=Gtk.Align.CENTER)
        b_wh.connect("clicked", self._on_admin_set_webhook)
        r_wh.add_suffix(b_wh)
        dev_maint_exp.add_row(r_wh)

        self.escrow_key_row = Adw.ActionRow(
            title="Treuhänder-Schlüssel (Merklisten-Rettung)",
            subtitle="X25519-Schlüsselpaar für Zero-Knowledge-Merklisten-Wiederherstellung bei Handyverlust",
        )
        b_escrow_init = Gtk.Button(label="Initialisieren / Prüfen", valign=Gtk.Align.CENTER)
        b_escrow_init.connect("clicked", self._on_admin_init_escrow_key)
        self.escrow_key_row.add_suffix(b_escrow_init)
        dev_maint_exp.add_row(self.escrow_key_row)
        grp_dev.add(dev_maint_exp)
        body.append(grp_dev)

        # Cockpit Search & Filter Bar (Client-side, 0 server latency)
        cockpit_ctrl_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        search_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        self.adm_search_entry = Gtk.SearchEntry()
        self.adm_search_entry.set_placeholder_text("Nach Spitzname, Gerät, Plattform, TG-ID oder Hash suchen…")
        self.adm_search_entry.set_hexpand(True)
        self.adm_search_entry.connect("search-changed", self._on_cockpit_search_changed)
        search_row.append(self.adm_search_entry)

        self.adm_autoload_spinner = Gtk.Spinner()
        self.adm_autoload_spinner.set_visible(False)
        search_row.append(self.adm_autoload_spinner)

        self.adm_grant_waiting_btn = Gtk.Button(label="Alle Wartenden versorgen")
        self.adm_grant_waiting_btn.add_css_class("suggested-action")
        self.adm_grant_waiting_btn.set_visible(False)
        self.adm_grant_waiting_btn.set_tooltip_text("Verteilt den Film-Schlüssel an alle verifizierten Geräte, die aktuell noch warten")
        self.adm_grant_waiting_btn.connect("clicked", self._on_admin_grant_all)
        search_row.append(self.adm_grant_waiting_btn)
        cockpit_ctrl_box.append(search_row)

        filter_sc = Gtk.ScrolledWindow()
        filter_sc.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.NEVER)
        filter_sc.set_propagate_natural_height(True)
        filter_sc.set_propagate_natural_width(False)
        filter_row = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=0)
        filter_row.add_css_class("linked")
        self.adm_filter_btns: Dict[str, Gtk.ToggleButton] = {}
        for f_key, f_lbl in (
            ("all", "Alle"),
            ("waiting", "Wartet"),
            ("active", "Aktiv"),
            ("revoked", "Widerrufen"),
        ):
            tb = Gtk.ToggleButton(label=f_lbl)
            tb.set_active(f_key == "all")
            tb.connect("toggled", self._on_cockpit_filter_toggled, f_key)
            self.adm_filter_btns[f_key] = tb
            filter_row.append(tb)
        filter_sc.set_child(filter_row)
        cockpit_ctrl_box.append(filter_sc)
        body.append(cockpit_ctrl_box)

        # Dynamic container holding one speaking Adw.PreferencesGroup per user + device Adw.ActionRow cards
        self._adm_cockpit_groups: List[Gtk.Widget] = []
        self.adm_cockpit_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        placeholder_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Geladene Nutzer & Geräte"))
        placeholder_row = Adw.ActionRow(
            title=GLib.markup_escape_text("Noch keine Geräte geladen"),
            subtitle=GLib.markup_escape_text("Wird automatisch geladen oder oben über „Liste laden“ aktualisiert."),
        )
        placeholder_row.add_prefix(Gtk.Image.new_from_icon_name("system-users-symbolic"))
        placeholder_grp.add(placeholder_row)
        self.adm_cockpit_box.append(placeholder_grp)
        self._adm_cockpit_groups.append(placeholder_grp)
        body.append(self.adm_cockpit_box)

        # Collapsed Technical Details (Raw JSON)
        grp_tech = Adw.PreferencesGroup()
        self.adm_tech_details_exp = Adw.ExpanderRow(
            title=GLib.markup_escape_text("Technische Details"),
            subtitle=GLib.markup_escape_text("Rohes Verzeichnis-JSON (eingeklappt)"),
        )
        self.adm_tech_details_exp.set_expanded(False)
        b_cp_json = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
        b_cp_json.add_css_class("flat")
        b_cp_json.set_tooltip_text("Rohes JSON in die Zwischenablage kopieren")
        b_cp_json.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(self._last_directory_raw_json, "Technisches JSON kopiert!")
            if self._last_directory_raw_json
            else self.show_toast("Bitte zuerst oben „Liste laden“ klicken."),
        )
        self.adm_tech_details_exp.add_suffix(b_cp_json)

        json_wrap = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=4)
        json_wrap.set_margin_top(6)
        json_wrap.set_margin_bottom(8)
        json_wrap.set_margin_start(10)
        json_wrap.set_margin_end(10)
        json_scroll = Gtk.ScrolledWindow()
        json_scroll.set_min_content_height(180)
        json_scroll.set_max_content_height(280)
        self.adm_raw_json_view = Gtk.TextView()
        self.adm_raw_json_view.set_editable(False)
        self.adm_raw_json_view.set_monospace(True)
        self.adm_raw_json_view.set_wrap_mode(Gtk.WrapMode.WORD_CHAR)
        self.adm_raw_json_buffer = self.adm_raw_json_view.get_buffer()
        self.adm_raw_json_buffer.set_text("{}")
        json_scroll.set_child(self.adm_raw_json_view)
        json_wrap.append(json_scroll)
        self.adm_tech_details_exp.add_row(json_wrap)
        grp_tech.add(self.adm_tech_details_exp)
        body.append(grp_tech)

        grp_ch = Adw.PreferencesGroup(
            title="Speicher- &amp; Mirror-Kanäle verwalten (storage_channels)",
            description="Registriere deine privaten Telegram-Kanäle (-100…) in der Datenbank, damit der Bot &amp; Cron-Job sie für Streams und Backups kennen.",
        )
        self.adm_channel_id_row = Adw.EntryRow(title="Telegram Kanal-ID (z. B. -1001234567890)")
        grp_ch.add(self.adm_channel_id_row)

        self.adm_channel_role_row = Adw.ComboRow(title="Aufgabe des Kanals")
        self.adm_channel_role_codes = ["storage", "airlock", "admin"]
        self.adm_channel_role_model = Gtk.StringList.new([
            "Film-Tresor (storage — speichert Filme)",
            "Community-Schleuse (airlock — nimmt Freundes-Weiterleitungen an)",
            "Admin-Log (admin)",
        ])
        self.adm_channel_role_row.set_model(self.adm_channel_role_model)
        grp_ch.add(self.adm_channel_role_row)

        r_ch_act = Adw.ActionRow(
            title="Kanäle verwalten oder aus Katalog-Datei erkennen",
            subtitle="Liest alle -100… Kanal-IDs lokal aus deiner catalog.ndjson aus (auf Cloudflare sind sie verschlüsselt)",
        )
        ch_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_ch_scan = Gtk.Button(label="Aus Datei erkennen")
        b_ch_scan.connect("clicked", self._on_admin_scan_channels_from_file)
        b_ch_list = Gtk.Button(label="Kanäle anzeigen")
        b_ch_list.connect("clicked", self._on_admin_list_storage_channels)
        b_ch_add = Gtk.Button(label="Kanal speichern")
        b_ch_add.add_css_class("suggested-action")
        b_ch_add.connect("clicked", self._on_admin_add_storage_channel)
        ch_box.append(b_ch_scan)
        ch_box.append(b_ch_list)
        ch_box.append(b_ch_add)
        r_ch_act.add_suffix(ch_box)
        grp_ch.add(r_ch_act)

        self._adm_channel_rows: List[Gtk.Widget] = []
        self.adm_channels_list_exp = Adw.ExpanderRow(
            title="Gespeicherte Kanäle in der Cloud",
            subtitle="Noch nicht geladen — klicke oben auf „Kanäle anzeigen“",
        )
        grp_ch.add(self.adm_channels_list_exp)
        body.append(grp_ch)

        grp_bots = Adw.PreferencesGroup(
            title="Liefer-Bots &amp; Freundes-Mesh (Bot-Pool)",
            description="Verteile Streams automatisch auf mehrere Bots (umgeht Telegram-Wartezeiten) oder verbinde Server von Freunden — ohne jemals Bot-Tokens zu tauschen!",
        )
        self.adm_bot_id_row = Adw.EntryRow(title="Eindeutige Bot-ID (z. B. main_bot oder peer_max)")
        self.adm_bot_user_row = Adw.EntryRow(title="Telegram Bot-Name ohne @ (z. B. mein_stream_bot)")
        self.adm_bot_mode_codes = ["delivery", "transfer", "federated_peer"]
        self.adm_bot_mode_row = Adw.ComboRow(title="Bot-Aufgabe")
        self.adm_bot_mode_row.set_model(Gtk.StringList.new([
            "Auslieferungs-Bot (eigener Zusatz-Bot)",
            "Zonen-Transfer-Bot (Airlock → Film-Tresor)",
            "Freundes-Bot (federated_peer — 0 Token-Austausch!)",
        ]))
        self.adm_bot_zone_row = Adw.EntryRow(title="Zone (Standard: eu-central)")
        self.adm_bot_zone_row.set_text("eu-central")
        self.adm_bot_channels_row = Adw.EntryRow(title="Erlaubte Kanal-IDs (mit Komma trennen, z. B. -100…)")
        self.adm_bot_peer_origin_row = Adw.EntryRow(title="[Nur Freundes-Bot] Server-Adresse des Freundes (https://…)")
        self.adm_bot_token_row = Adw.PasswordEntryRow(title="[Nur eigener Zusatz-Bot] Bot-Token (wird im Server verschlüsselt)")
        for br in (
            self.adm_bot_id_row,
            self.adm_bot_user_row,
            self.adm_bot_mode_row,
            self.adm_bot_zone_row,
            self.adm_bot_channels_row,
            self.adm_bot_peer_origin_row,
            self.adm_bot_token_row,
        ):
            grp_bots.add(br)

        r_bot_act = Adw.ActionRow(title="Bot-Pool verwalten", subtitle="Max. 5 Bots pro Speicher-Kanal · weicht bei Telegram-429 automatisch aus")
        bot_act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_bots_load = Gtk.Button(label="Bots laden")
        b_bots_load.connect("clicked", self._on_admin_list_bots)
        b_bot_save = Gtk.Button(label="Bot speichern")
        b_bot_save.add_css_class("suggested-action")
        b_bot_save.connect("clicked", self._on_admin_upsert_bot)
        bot_act_box.append(b_bots_load)
        bot_act_box.append(b_bot_save)
        r_bot_act.add_suffix(bot_act_box)
        grp_bots.add(r_bot_act)

        self._adm_bot_rows: List[Gtk.Widget] = []
        self.adm_bots_list_exp = Adw.ExpanderRow(
            title="Geladene Bots im Pool",
            subtitle="Noch nicht geladen — klicke oben auf „Bots laden“",
        )
        grp_bots.add(self.adm_bots_list_exp)
        body.append(grp_bots)

        grp_mesh_heal = Adw.PreferencesGroup(
            title="Community-Schleuse, Mirror-Vorschläge &amp; Selbstheilung",
            description="Zeigt eingesandte Filme aus der Airlock-Schleuse, Mirror-Vorschläge von Freunden und automatische Reparatur-Jobs.",
        )
        r_mesh_act = Adw.ActionRow(
            title="Warteschlange &amp; Reparatur-Status prüfen",
            subtitle="Lädt Airlock-Einträge, Vorschläge &amp; Selbstheilungs-Jobs vom Server",
        )
        mesh_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_mesh_load = Gtk.Button(label="Status laden")
        b_mesh_load.connect("clicked", self._on_admin_load_mesh_status)
        b_mesh_step = Gtk.Button(label="1 Schritt ausführen")
        b_mesh_step.add_css_class("suggested-action")
        b_mesh_step.connect("clicked", self._on_admin_replication_step)
        mesh_box.append(b_mesh_load)
        mesh_box.append(b_mesh_step)
        r_mesh_act.add_suffix(mesh_box)
        grp_mesh_heal.add(r_mesh_act)

        self.adm_airlock_row = Adw.ActionRow(title="Airlock &amp; Selbstheilungs-Jobs", subtitle="Noch nicht geladen")
        grp_mesh_heal.add(self.adm_airlock_row)

        self._adm_proposal_rows: List[Gtk.Widget] = []
        self.adm_proposals_exp = Adw.ExpanderRow(
            title="Eingereichte Mirror-Vorschläge von Freunden",
            subtitle="Noch nicht geladen — klicke oben auf „Status laden“",
        )
        grp_mesh_heal.add(self.adm_proposals_exp)
        body.append(grp_mesh_heal)

        grp_wishes = Adw.PreferencesGroup(
            title="Wunsch-Board (E2E-verschlüsselt, lokal entschlüsselt)",
            description="Lädt Filmwünsche deiner Nutzer vom Server und entschlüsselt sie strikt lokal mit deinem live_app_key.key.",
        )
        r_wish_act = Adw.ActionRow(
            title="Offene &amp; bearbeitete Filmwünsche laden",
            subtitle="Zero-Knowledge: Der Server sieht nur verschlüsselte 1024-B-Envelopes",
        )
        b_wish_load = Gtk.Button(label="Wünsche laden", valign=Gtk.Align.CENTER)
        b_wish_load.connect("clicked", self._on_admin_list_wishes)
        r_wish_act.add_suffix(b_wish_load)
        grp_wishes.add(r_wish_act)

        self._adm_wish_rows: List[Gtk.Widget] = []
        self.adm_wishes_list_exp = Adw.ExpanderRow(
            title="Geladene Filmwünsche",
            subtitle="Noch nicht geladen — klicke oben auf „Wünsche laden“",
        )
        grp_wishes.add(self.adm_wishes_list_exp)
        body.append(grp_wishes)

        grp_guest = Adw.PreferencesGroup(
            title="Gastpässe (24h / 7 Tage, widerrufbar)",
            description="Zeigt alle aktiven, abgelaufenen und widerrufenen Gastpässe (Lesezugriff + Bot-Versand, keine Admin-/Schreibrechte) und erlaubt sofortigen Admin-Widerruf.",
        )
        r_gp_act = Adw.ActionRow(
            title="Gastpässe aus der Cloud laden",
            subtitle="Gastpässe bieten Lesezugriff + Bot-Versand, keine Admin-/Schreibrechte und sind jederzeit sperrbar",
        )
        b_gp_load = Gtk.Button(label="Gastpässe laden", valign=Gtk.Align.CENTER)
        b_gp_load.connect("clicked", self._on_admin_list_guest_passes)
        r_gp_act.add_suffix(b_gp_load)
        grp_guest.add(r_gp_act)

        self._adm_guest_pass_rows: List[Gtk.Widget] = []
        self.adm_guest_passes_list_exp = Adw.ExpanderRow(
            title="Aktive &amp; vergangene Gastpässe",
            subtitle="Noch nicht geladen — klicke oben auf „Gastpässe laden“",
        )
        grp_guest.add(self.adm_guest_passes_list_exp)
        body.append(grp_guest)

        self.adm_expert_groups = [
            grp_stats,
            grp_users,
            grp_tech,
            grp_wishes,
            grp_guest,
            grp_ch,
            grp_bots,
            grp_mesh_heal,
        ]
        adm_more_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, halign=Gtk.Align.CENTER)
        adm_more_box.set_margin_top(6)
        self.adm_more_tools_btn = Gtk.ToggleButton(
            label="Weitere Admin-Werkzeuge (Gastpässe, Wünsche, Kanäle, Bots, Manuelle ID) ▸"
        )
        self.adm_more_tools_btn.add_css_class("flat")
        def _on_adm_more_toggled(btn: Gtk.ToggleButton) -> None:
            show = btn.get_active()
            btn.set_label(
                "Weitere Admin-Werkzeuge ausblenden ▾"
                if show
                else "Weitere Admin-Werkzeuge (Gastpässe, Wünsche, Kanäle, Bots, Manuelle ID) ▸"
            )
            for g in self.adm_expert_groups:
                g.set_visible(show)
        self.adm_more_tools_btn.connect("toggled", _on_adm_more_toggled)
        adm_more_box.append(self.adm_more_tools_btn)
        body.append(adm_more_box)

    # -------------------------------------------------------------------------
    # STEP 6: Notfall, Sicherungen & Diagnose
    # -------------------------------------------------------------------------

    def _build_step_recovery(self) -> None:
        _, body = self._make_step_page("recovery", None)

        grp_res = Adw.PreferencesGroup(
            title="Schlüssel aus Notfall-Backup wiederherstellen",
            description="Wenn du einen neuen PC hast: Backup-Datei wählen, Passwort eingeben und alle Schlüssel (inkl. Android-App-Signatur) sind wieder da.",
        )
        self.restore_file_row = self._add_path_row(grp_res, "Backup-Datei (.tpvault.enc)", "", False)
        self.restore_pass_row = Adw.PasswordEntryRow(title="Backup-Passwort")
        self.restore_force_switch = Adw.SwitchRow(title="Vorhandene Schlüssel überschreiben")
        grp_res.add(self.restore_pass_row)
        grp_res.add(self.restore_force_switch)

        btn_res = Gtk.Button(label="Schlüssel jetzt wiederherstellen")
        btn_res.add_css_class("suggested-action")
        btn_res.connect("clicked", self._on_restore_vault_backup)
        grp_res.add(btn_res)
        body.append(grp_res)

        grp_bkp = Adw.PreferencesGroup(
            title="Cloud-Datenbank sichern, APIs prüfen &amp; Live-Logs",
            description="Erstellt Sicherheitskopien deiner Datenbank, testet alle APIs oder zeichnet 15 Sekunden Live-Server-Logs auf (Ersatz für Diagnose-Logs).",
        )
        self.backup_dir_row = self._add_path_row(
            grp_bkp, "Ordner für Sicherungen", self.cfg["backup_dir"], True, self._on_backup_dir_changed
        )
        r_d1 = Adw.ActionRow(title="Datenbank-Aktionen")
        b_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_exp = Gtk.Button(label="Sicherung herunterladen")
        b_exp.add_css_class("suggested-action")
        b_exp.connect("clicked", self._on_create_d1_backup)
        b_st = Gtk.Button(label="Einträge zählen")
        b_st.connect("clicked", self._on_query_d1_status)
        b_box.append(b_exp)
        b_box.append(b_st)
        r_d1.add_suffix(b_box)
        grp_bkp.add(r_d1)

        self.step6_diag_row = Adw.ActionRow(
            title="Diagnose &amp; Live-Server-Log",
            subtitle="Prüft alle APIs (öffnet Live-Übersicht) oder schneidet 15 Sekunden echte Cloudflare-Worker-Logs mit",
        )
        d_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, valign=Gtk.Align.CENTER)
        b_all_api = Gtk.Button(label="Alle APIs testen")
        b_all_api.connect("clicked", self._on_run_api_checks)
        b_tail = Gtk.Button(label="Live-Log (15s)")
        b_tail.connect("clicked", self._on_capture_live_logs)
        d_box.append(b_all_api)
        d_box.append(b_tail)
        self.step6_diag_row.add_suffix(d_box)
        grp_bkp.add(self.step6_diag_row)

        self.worker_url_row = Adw.EntryRow(title="Deine Server-Adresse")
        self.worker_url_row.set_text(self.cfg["worker_url"])
        self.worker_url_row.connect("changed", self._on_worker_url_changed)
        btn_h = Gtk.Button(label="Verbindung testen", valign=Gtk.Align.CENTER)
        btn_h.connect("clicked", self._on_check_health)
        self.worker_url_row.add_suffix(btn_h)
        grp_bkp.add(self.worker_url_row)
        body.append(grp_bkp)

        grp_hydra = Adw.PreferencesGroup(
            title="Hydra-Failover &amp; Telegram-Notfall-Kanal (Beacon)",
            description="Hinterlegt verschlüsselte Reserve-Server-Adressen in deiner Bot-Beschreibung (falls Cloudflare mal blockiert wird) und den Notfall-Beacon-Kanal.",
        )
        self.hydra_standby_row = self._bind_cfg_entry(
            Adw.EntryRow(title="Standby-Server-Adressen (mit Komma trennen, z. B. https://backup.workers.dev)"),
            "hydra_standby_urls",
        )
        grp_hydra.add(self.hydra_standby_row)

        r_hydra = Adw.ActionRow(
            title="Hydra-Notfall-Anker (TP1.) im Telegram-Bot speichern",
            subtitle="Signiert deine Server-Adressen lokal mit deinem Admin-Key &amp; trägt sie als Bot-Beschreibung ein",
        )
        b_hydra = Gtk.Button(label="Signieren &amp; im Bot speichern", valign=Gtk.Align.CENTER)
        b_hydra.add_css_class("suggested-action")
        b_hydra.connect("clicked", self._on_bot_auto_setup)
        r_hydra.add_suffix(b_hydra)
        grp_hydra.add(r_hydra)

        self.rec_beacon_row = Adw.EntryRow(title="Notfall-Beacon-Kanal-ID (-100… für Notfall-Katalog)")
        self.rec_beacon_row.set_text(self.cfg.get("beacon_chat_id", ""))
        b_beacon = Gtk.Button(label="Speichern", valign=Gtk.Align.CENTER)
        b_beacon.connect("clicked", self._on_save_beacon_config)
        self.rec_beacon_row.add_suffix(b_beacon)
        grp_hydra.add(self.rec_beacon_row)
        body.append(grp_hydra)

        grp_shamir = Adw.PreferencesGroup(
            title="Notfall-Schlüssel teilen (Shamir 2-aus-3 für Vertraute)",
            description="Teilt deine wichtigsten Tresor-Schlüssel mathematisch in 3 Notfall-Codes auf. Jeweils 2 beliebige Codes reichen zur vollen Rettung — 1 einzelner Code verrät nichts!",
        )
        r_sh = Adw.ActionRow(
            title="2-aus-3 Notfall-Codes erzeugen oder wiederherstellen",
            subtitle="Speichert 3 Text-Codes lokal mit chmod 0600 (jeweils 1 Code an 3 vertraute Personen geben)",
        )
        sh_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_sh_split = Gtk.Button(label="2-aus-3 Codes erzeugen")
        b_sh_split.add_css_class("suggested-action")
        b_sh_split.connect("clicked", self._on_shamir_split)
        b_sh_rec = Gtk.Button(label="Aus Codes retten")
        b_sh_rec.connect("clicked", self._on_shamir_recover)
        sh_box.append(b_sh_split)
        sh_box.append(b_sh_rec)
        r_sh.add_suffix(sh_box)
        grp_shamir.add(r_sh)
        self.shamir_out_row = Adw.ActionRow(
            title="Letzte erzeugte Notfall-Codes",
            subtitle="Noch nicht erzeugt",
        )
        grp_shamir.add(self.shamir_out_row)
        body.append(grp_shamir)

        grp_vault_db = Adw.PreferencesGroup(
            title="Verschlüsselter Cloud-Tresor &amp; Offline-Notfall-DB (catalog.tpdb.bin)",
            description="Exportiert alle 21 verschlüsselten Datenbank-Tabellen signiert in eine JSON-Datei, stellt sie per Knopfdruck wieder her oder baut die Offline-Notfall-Datei für Telegram.",
        )
        r_vdb = Adw.ActionRow(title="Voll-Tresor &amp; Notfall-Datei")
        v_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_vexp = Gtk.Button(label="Cloud-Tresor sichern")
        b_vexp.connect("clicked", self._on_vault_export)
        b_vres = Gtk.Button(label="Cloud-Tresor einspielen")
        b_vres.connect("clicked", self._on_vault_restore)
        b_emg = Gtk.Button(label="Offline-DB (catalog.tpdb.bin)")
        b_emg.add_css_class("suggested-action")
        b_emg.connect("clicked", self._on_build_emergency_db)
        v_box.append(b_vexp)
        v_box.append(b_vres)
        v_box.append(b_emg)
        r_vdb.add_suffix(v_box)
        grp_vault_db.add(r_vdb)
        body.append(grp_vault_db)

    # -------------------------------------------------------------------------
    # STEP 7: Lokale Zentrale — Anti-Ban, Offline-Koffer & Heim-WLAN-Beam
    # -------------------------------------------------------------------------

    def _build_step_offline_central(self) -> None:
        _, body = self._make_step_page("offline", None)

        grp_guard = Adw.PreferencesGroup(
            title="1. Telegram Anti-Ban &amp; FloodWait-Schutzschild",
            description="Sichert deine Telegram-Accounts &amp; Bots automatisch gegen Spam-Sperren und Rate-Limits ab — ganz ohne Eingriff.",
        )
        for g_title, g_sub in (
            ("⏳ Automatische 429 FloodWait-Pause (+20% Puffer + 2s)", "Sobald Telegram retry_after meldet, stoppt der Worker sofort alle Transfers &amp; hält die exakte Cooldown-Zeit ein."),
            ("⏱️ Pacing &amp; Anti-Loop-Breaker", "Cron-Replikator sendet max. 1 Element alle ≥3,5 s (0 Schlaf-Schleifen). Bot-Loop-Breaker &amp; Invite-Rate-Limit verhindern Ping-Pong &amp; Spam."),
            ("🧢 Harte Kanal- &amp; Bot-Deckel", "Max. 5 Pool-Bots pro Speicher-Kanal &amp; max. 15 Mesh-Ziele pro Hop schützen vor Telegrams BOTS_TOO_MUCH-Sperre."),
        ):
            grp_guard.add(Adw.ActionRow(title=g_title, subtitle=g_sub))

        r_ab_live = Adw.ActionRow(
            title="Live-Schutzstatus &amp; Bot-Cooldowns prüfen",
            subtitle="Prüft alle Delivery-/Mesh-Bots auf aktive 429-Pausen und testet deinen Server",
        )
        self.ab_live_status_row = r_ab_live
        b_ab = Gtk.Button(label="Live prüfen", valign=Gtk.Align.CENTER)
        b_ab.add_css_class("suggested-action")
        b_ab.connect("clicked", self._on_check_antiban_status)
        r_ab_live.add_suffix(b_ab)
        grp_guard.add(r_ab_live)
        body.append(grp_guard)

        grp_vault = Adw.PreferencesGroup(
            title="2. PC-LAN-Beam Cache (Optional für Experten — 100 % AES-256-CTR)",
            description="Nur für den PC→TV Heim-WLAN-Beam nötig (auf Handy &amp; Fire TV übernimmt die APK den Offline-Koffer direkt). Speichert verschlüsselte chunk_*.bin in ~/.local/share/teleport-setup/offline_vault/ mit 1-GB-StatFs-Notbremse.",
        )
        self.offline_space_row = Adw.ActionRow(
            title="Speicherplatz &amp; 1-GB-Notbremse",
            subtitle="Wird berechnet…",
        )
        grp_vault.add(self.offline_space_row)

        self.offline_disk_bar = Gtk.LevelBar(min_value=0.0, max_value=1.0, value=0.0)
        self.offline_disk_bar.set_margin_start(12)
        self.offline_disk_bar.set_margin_end(12)
        self.offline_disk_bar.set_margin_top(6)
        self.offline_disk_bar.set_margin_bottom(6)
        grp_vault.add(self.offline_disk_bar)

        r_ov_act = Adw.ActionRow(title="Koffer-Aktionen", subtitle="Importiert einen Film-Ordner (chunk_*.bin), prüft SHA-256 oder öffnet den Cache-Ordner")
        ov_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        b_ov_imp = Gtk.Button(label="Ordner importieren")
        b_ov_imp.add_css_class("suggested-action")
        b_ov_imp.connect("clicked", self._on_import_offline_chunks)
        b_ov_ref = Gtk.Button(label="Aktualisieren")
        b_ov_ref.connect("clicked", self._on_refresh_offline_vault)
        b_ov_sha = Gtk.Button(label="SHA-256 prüfen")
        b_ov_sha.connect("clicked", self._on_verify_offline_vault_sha256)
        b_ov_open = Gtk.Button(label="Ordner öffnen")
        b_ov_open.connect("clicked", self._on_open_offline_vault_dir)
        ov_box.append(b_ov_imp)
        ov_box.append(b_ov_ref)
        ov_box.append(b_ov_sha)
        ov_box.append(b_ov_open)
        r_ov_act.add_suffix(ov_box)
        grp_vault.add(r_ov_act)

        self._offline_vault_rows: List[Gtk.Widget] = []
        self.offline_vault_list_exp = Adw.ExpanderRow(
            title="Verschlüsselte Titel im Offline-Koffer",
            subtitle="Klicke auf „Aktualisieren“, um gespeicherte Filme &amp; Chunks anzuzeigen",
        )
        grp_vault.add(self.offline_vault_list_exp)
        body.append(grp_vault)

        grp_lan = Adw.PreferencesGroup(
            title="3. Heim-WLAN-Beam (PC → Fire TV / Android, 0 Telegram-Traffic!)",
            description="Bindet einen verschlüsselten Raw-TCP-Socket (TPLAN1) strikt nur auf dein privates Heim-WLAN. Erlaubt ausschließlich deine gepairten Geräte (Ed25519 +/-30s).",
        )
        self.lan_beam_status_row = Adw.ActionRow(
            title="Heim-WLAN-Beam Status",
            subtitle="⚪ Gestoppt — drücke „Beam starten“, um lokale verschlüsselte Chunks im WLAN bereitzustellen",
        )
        lan_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
        self.lan_copy_btn = Gtk.Button(icon_name="edit-copy-symbolic")
        self.lan_copy_btn.add_css_class("flat")
        self.lan_copy_btn.set_sensitive(False)
        self.lan_copy_btn.connect("clicked", self._on_copy_lan_beam_addr)
        self.lan_toggle_btn = Gtk.Button(label="Beam starten")
        self.lan_toggle_btn.add_css_class("suggested-action")
        self.lan_toggle_btn.connect("clicked", self._on_toggle_lan_beam)
        lan_box.append(self.lan_copy_btn)
        lan_box.append(self.lan_toggle_btn)
        self.lan_beam_status_row.add_suffix(lan_box)
        grp_lan.add(self.lan_beam_status_row)
        r_lan_tv = Adw.ActionRow(
            title="Empfang auf Fire TV &amp; Android TV (Stufe 5.5)",
            subtitle="Öffne in der TV/Handy-App: ☰ Menü → 📦 Offline-Koffer &amp; Heim-WLAN-Beam → Empfänger-Modus und gib dort oben angezeigte IP:Port ein.",
        )
        grp_lan.add(r_lan_tv)
        body.append(grp_lan)

    # -------------------------------------------------------------------------
    # Auto-Fill & Plain-Language Status Refresh
    # -------------------------------------------------------------------------

    def _refresh_autofill_status(self) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_path = Path(self.vault_dir_row.get_text().strip())
        cur_db = self.db_name_row.get_text().strip()

        has_priv = (vault_path / "admin_ed25519_private.key").is_file()
        has_app = (vault_path / "live_app_key.key").is_file()
        has_apk = (vault_path / "teleport-release.jks").is_file()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        has_vault_bkp = bkp_dir.is_dir() and any(bkp_dir.glob("*.tpvault.enc"))

        if has_priv and has_app and has_apk:
            k_txt = "✅ Alle Schlüssel vorhanden (TelePort + Android-App)"
        elif has_priv and has_app:
            k_txt = "✅ TelePort-Schlüssel vorhanden (Android-Signatur fehlt noch)"
        else:
            k_txt = "⚪ Noch nicht erstellt — bitte Schritt 1 ausführen"
        self.overview_keys_row.set_subtitle(k_txt)
        self.keys_status_row.set_subtitle(k_txt)

        self.overview_backup_row.set_subtitle(
            "✅ Verschlüsseltes Backup vorhanden" if has_vault_bkp else "⚠️ Noch kein Backup — bitte in Schritt 1 sichern!"
        )

        pub_file = vault_path / "admin_ed25519_public.key"
        self.pubkey_row.set_subtitle(
            GLib.markup_escape_text(pub_file.read_text(encoding="utf-8").strip())
            if pub_file.is_file()
            else "Noch nicht erstellt"
        )
        fp_file = vault_path / "apk_signing_cert_sha256.txt"
        self.apk_fp_row.set_subtitle(
            GLib.markup_escape_text(fp_file.read_text(encoding="utf-8").strip())
            if fp_file.is_file()
            else "Noch nicht erstellt"
        )
        if hasattr(self, "escrow_key_row"):
            esc_pub_file = vault_path / "admin_escrow_x25519_public.key"
            esc_priv_file = vault_path / "admin_escrow_x25519_private.key"
            if esc_pub_file.is_file() and esc_priv_file.is_file():
                esc_pub_txt = esc_pub_file.read_text(encoding="utf-8").strip()
                self.escrow_key_row.set_subtitle(
                    GLib.markup_escape_text(f"✅ Treuhänder-Schlüssel aktiv ({esc_pub_txt[:18]}…)")
                )
            else:
                self.escrow_key_row.set_subtitle(
                    GLib.markup_escape_text("⚪ Noch nicht erstellt — per Klick auf „Initialisieren / Prüfen“ lokal anlegen")
                )

        proj = read_project_settings(repo_dir)
        self._proj_info = proj
        if proj["db_name"]:
            if cur_db and cur_db != proj["db_name"]:
                db_msg = f"⚠️ Achtung: Eingestellt ist „{cur_db}“, im Projekt ist aber „{proj['db_name']}“ hinterlegt"
            else:
                db_msg = f"✅ Verbunden mit „{proj['db_name']}“"
        else:
            db_msg = f"Aktuell gewählt: „{cur_db or 'nicht eingestellt'}“"
        self.overview_db_row.set_subtitle(GLib.markup_escape_text(db_msg))
        self.import_target_row.set_subtitle(GLib.markup_escape_text(db_msg))

        state_file = Path(self.cfg["state_file"])
        has_delta = False
        if state_file.is_file():
            try:
                cnt = len((json.loads(state_file.read_text(encoding="utf-8")).get("entries") or {}))
                has_delta = cnt > 0
                d_msg = f"✅ {cnt} Einträge bereits bekannt — bei Updates werden nur Änderungen hochgeladen"
            except Exception:
                d_msg = "Noch keine Einträge gespeichert"
        else:
            d_msg = "Noch kein Upload durchgeführt (erster Lauf lädt alles hoch)"
        self.overview_delta_row.set_subtitle(GLib.markup_escape_text(d_msg))
        self.delta_status_row.set_subtitle(GLib.markup_escape_text(d_msg))

        # Overview Bot & Credentials status
        has_bot_cfg = bool(self.admin_ids_row.get_text().strip() or self.bot_token_row.get_text().strip())
        if self.admin_ids_row.get_text().strip() and self.bot_token_row.get_text().strip():
            bot_msg = "✅ Telegram-ID & Bot-Token lokal gemerkt"
        elif has_bot_cfg:
            bot_msg = "⚠️ Teilweise ausgefüllt — bitte in Schritt 2 prüfen"
        else:
            bot_msg = "⚪ Noch nicht lokal gespeichert — in Schritt 2 eintragen & merken"
        self.overview_bot_row.set_subtitle(GLib.markup_escape_text(bot_msg))

        # Auto-fill catalog.ndjson if found next to or inside repo_dir
        if not self.import_input_row.get_text().strip():
            for cand in (
                Path(repo_dir).parent / "catalog.ndjson",
                Path(repo_dir) / "catalog.ndjson",
            ):
                if cand.is_file():
                    self.import_input_row.set_text(str(cand))
                    break

        # Update sidebar live progress subtitles
        self._sidebar_rows["keys"].set_subtitle(GLib.markup_escape_text("✅ Bereit" if (has_priv and has_app and has_vault_bkp) else "⚠️ Offen"))
        self._sidebar_rows["cloudflare"].set_subtitle(GLib.markup_escape_text("✅ Verbunden" if proj["db_name"] else "⚪ Einrichten"))
        self._sidebar_rows["github"].set_subtitle(GLib.markup_escape_text("✅ Verknüpft" if self.github_repo_row.get_text().strip() else "Optional"))
        self._sidebar_rows["import"].set_subtitle(GLib.markup_escape_text("✅ Synchron" if has_delta else "⚪ Bereit"))
        self._refresh_offline_vault_summary_only()
        self._refresh_start_live_ampel()

    def _on_import_input_changed(self, val: str) -> None:
        self.cfg["import_input_file"] = val
        save_config(self.cfg)
        self._cached_catalog_channels = []
        self._cached_catalog_channels_path = ""
        self._refresh_storage_channels_banner()

    def _on_repo_dir_changed(self, val: str) -> None:
        self.cfg["repo_dir"] = val
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_vault_dir_changed(self, val: str) -> None:
        self.cfg["vault_dir"] = val
        save_config(self.cfg)
        self.app_key_file_row.set_text(str(Path(val) / "live_app_key.key"))
        self._refresh_autofill_status()

    def _on_backup_dir_changed(self, val: str) -> None:
        self.cfg["backup_dir"] = val
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_chunks_dir_changed(self, val: str) -> None:
        self.cfg["chunks_dir"] = val
        save_config(self.cfg)

    def _on_db_name_changed(self, row: Adw.EntryRow) -> None:
        self.cfg["db_name"] = row.get_text().strip()
        save_config(self.cfg)
        self._refresh_autofill_status()

    def _on_worker_url_changed(self, row: Adw.EntryRow) -> None:
        if getattr(self, "_syncing_worker_url", False):
            return
        val = row.get_text().strip().rstrip("/")
        self.cfg["worker_url"] = val
        self._syncing_worker_url = True
        try:
            if hasattr(self, "cf_worker_url_row") and self.cf_worker_url_row.get_text().strip().rstrip("/") != val:
                self.cf_worker_url_row.set_text(val)
        finally:
            self._syncing_worker_url = False
        save_config(self.cfg)

    def _on_github_repo_changed(self, row: Adw.EntryRow) -> None:
        self.cfg["github_repo"] = row.get_text().strip()
        save_config(self.cfg)

    def _on_copy_pubkey(self, _btn: Gtk.Button) -> None:
        pub = self.pubkey_row.get_subtitle() or ""
        if len(pub) != 43:
            self.show_toast("Noch kein Schlüssel vorhanden.")
            return
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(pub)
            self.show_toast("Admin Public Key kopiert.")

    def _on_copy_apk_fingerprint(self, _btn: Gtk.Button) -> None:
        fp = self.apk_fp_row.get_subtitle() or ""
        if ":" not in fp:
            self.show_toast("Noch kein Android-Fingerabdruck vorhanden.")
            return
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(fp)
            self.show_toast("Fingerabdruck kopiert.")

    # -------------------------------------------------------------------------
    # Simplified 1-Click Actions
    # -------------------------------------------------------------------------

    def _on_generate_everything(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        force = self.force_keygen_switch.get_active()

        def _do_generate() -> None:
            def task() -> Tuple[bool, str]:
                vault_p = Path(vault_dir)
                need_main = force or not (vault_p / "live_app_key.key").is_file()
                need_apk = force or not (vault_p / "teleport-release.jks").is_file()

                if need_main:
                    self._set_status("Erstelle TelePort-Schlüssel…", 0.3)
                    argv = ["npx", "tsx", "scripts/setup-keygen.ts", "generate-all", "--out-dir", vault_dir]
                    if force:
                        argv.append("--force")
                    rc, _ = self._exec_sync_host(argv, repo_dir)
                    if rc != 0:
                        return False, "TelePort-Schlüssel konnten nicht erstellt werden."

                if need_apk:
                    self._set_status("Erstelle Android-App-Schlüssel…", 0.7)
                    argv2 = ["npx", "tsx", "scripts/setup-keygen.ts", "generate-apk-keystore", "--out-dir", vault_dir]
                    if force:
                        argv2.append("--force")
                    rc2, _ = self._exec_sync_host(argv2, repo_dir)
                    if rc2 != 0:
                        return False, "Android-App-Schlüssel konnte nicht erstellt werden."

                if not need_main and not need_apk:
                    return True, "Alle Schlüssel sind bereits vorhanden!"
                GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
                return True, "Alle Schlüssel erstellt! Bitte jetzt direkt darunter sichern."

            self._run_background("Alle Schlüssel erstellen", task)

        if force:
            self._confirm_action(
                "Vorhandene Schlüssel wirklich überschreiben?",
                "Wenn du neue Schlüssel erzeugst, können bereits hochgeladene Filme nicht mehr mit dem alten Schlüssel entschlüsselt werden, solange du kein Backup hast.",
                "Ja, neu erzeugen",
                _do_generate,
            )
        else:
            _do_generate()

    def _on_export_vault_backup(self, _btn: Gtk.Button) -> None:
        p1 = self.vault_bkp_pass_row.get_text()
        p2 = self.vault_bkp_pass2_row.get_text()
        if len(p1) < 10:
            self.show_toast("Bitte mindestens 10 Zeichen als Passwort eingeben.")
            return
        if p1 != p2:
            self.show_toast("Die beiden Passwörter stimmen nicht überein.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_file = str(bkp_dir / f"teleport-keys-backup-{time.strftime('%Y%m%d-%H%M%S')}.tpvault.enc")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "export-vault-backup", "--vault-dir", vault_dir, "--out", out_file],
                repo_dir,
                {"TP_VAULT_PASSPHRASE": p1},
            )
            GLib.idle_add(self.vault_bkp_pass_row.set_text, "")
            GLib.idle_add(self.vault_bkp_pass2_row.set_text, "")
            if rc != 0:
                return False, "Backup konnte nicht erstellt werden."
            return True, f"Gesichert in: {Path(out_file).name}"

        self._run_background("Schlüssel verschlüsselt sichern", task)

    def _on_restore_vault_backup(self, _btn: Gtk.Button) -> None:
        bkp_file = self.restore_file_row.get_text().strip()
        pw = self.restore_pass_row.get_text()
        if not bkp_file or not os.path.isfile(bkp_file):
            self.show_toast("Bitte zuerst eine Backup-Datei (.tpvault.enc) auswählen.")
            return
        if not pw:
            self.show_toast("Bitte das Backup-Passwort eingeben.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        argv = ["npx", "tsx", "scripts/setup-keygen.ts", "restore-vault-backup", "--backup-file", bkp_file, "--out-dir", vault_dir]
        if self.restore_force_switch.get_active():
            argv.append("--force")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(argv, repo_dir, {"TP_VAULT_PASSPHRASE": pw})
            GLib.idle_add(self.restore_pass_row.set_text, "")
            if rc != 0:
                return False, "Falsches Passwort oder Datei bereits vorhanden."
            GLib.idle_add(self._load_all_fields_from_vault)
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Alle Schlüssel & gespeicherten Variablen wurden wiederhergestellt!"

        self._run_background("Schlüssel wiederherstellen", task)

    def _on_wrangler_login(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        self._run_background(
            "Bei Cloudflare anmelden",
            lambda: (
                lambda rc_out: (rc_out[0] == 0, "Erfolgreich bei Cloudflare angemeldet!" if rc_out[0] == 0 else "Anmeldung abgebrochen.")
            )(self._exec_sync_host(["npx", "-y", "wrangler", "login"], repo_dir)),
        )

    def _sync_db_uuid_from_account(self, repo_dir: str, db_name: str) -> Optional[str]:
        rc, out = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "list", "--json"], repo_dir)
        if rc != 0 or "[" not in out:
            return None
        try:
            dbs = extract_json_array_from_output(out)
            for item in dbs:
                if isinstance(item, dict) and str(item.get("name", "")).strip() == db_name:
                    uuid = str(item.get("uuid", "")).strip()
                    if uuid:
                        if sync_wrangler_d1_id(repo_dir, db_name, uuid):
                            self.append_log(f"Datenbank-ID automatisch aktualisiert: {db_name} -> {uuid}")
                        return uuid
        except Exception:
            pass
        return None

    def _on_list_d1_databases(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            self._set_status("Prüfe D1-Datenbanken…", 0.25)
            uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
            self._set_status("Prüfe KV-Speicher…", 0.55)
            rc_kv, out_kv = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
            has_kv = rc_kv == 0 and "MOVIE_SAVED" in out_kv
            self._set_status("Lade aktive Secret-Namen von Cloudflare…", 0.80)
            rc_sec, out_sec = self._exec_sync_host(["npx", "-y", "wrangler", "secret", "list"], repo_dir)
            sec_names: List[str] = []
            if rc_sec == 0 and "[" in out_sec:
                try:
                    for item in extract_json_array_from_output(out_sec):
                        if isinstance(item, dict) and item.get("name"):
                            sec_names.append(str(item["name"]))
                except Exception:
                    pass
            sec_names.sort()

            d1_txt = f"✅ „{db_name}“ verbunden (ID: {uuid[:8]}…)" if uuid else f"❌ „{db_name}“ nicht gefunden — klicke „Neu anlegen“"
            kv_txt = "✅ MOVIE_SAVED aktiv (Telegram Web-Login & Sessions bereit)" if has_kv else "⚠️ MOVIE_SAVED fehlt noch"
            sec_txt = (
                f"✅ {len(sec_names)} Secrets aktiv: {', '.join(sec_names)}"
                if sec_names
                else "⚪ Noch keine Secrets auf Cloudflare gefunden"
            )

            def _apply_ui() -> bool:
                self.cf_remote_d1_row.set_subtitle(GLib.markup_escape_text(d1_txt))
                self.cf_remote_kv_row.set_subtitle(GLib.markup_escape_text(kv_txt))
                self.cf_remote_sec_row.set_subtitle(GLib.markup_escape_text(sec_txt))
                self.cf_remote_exp.set_subtitle(
                    GLib.markup_escape_text(f"D1: {'✅' if uuid else '❌'} · KV: {'✅' if has_kv else '⚠️'} · {len(sec_names)} Secrets live")
                )
                self.cf_remote_exp.set_expanded(True)
                return False

            GLib.idle_add(_apply_ui)
            if uuid:
                return True, f"Cloudflare geprüft: D1 ✅, KV {'✅' if has_kv else '⚠️'}, {len(sec_names)} Secrets aktiv!"
            return False, f"Datenbank „{db_name}“ noch nicht vorhanden — klicke auf „Neu anlegen“."

        self._run_background("Cloud-Datenbank, KV & Secrets prüfen", task)

    def _on_create_d1_database(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "create", db_name], repo_dir)
            uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
            if uuid:
                return True, f"Datenbank „{db_name}“ ist angelegt & automatisch verknüpft!"
            if rc != 0:
                return False, "Datenbank existiert evtl. schon — klicke auf „Prüfen“."
            return True, f"Datenbank „{db_name}“ wurde angelegt!"

        self._run_background(f"Datenbank „{db_name}“ anlegen", task)

    def _step2_vault_field_map(self) -> List[Tuple[str, Gtk.Editable]]:
        return [
            ("ADMIN_IDS", self.admin_ids_row),
            ("BOT_TOKEN", self.bot_token_row),
            ("BOT_USERNAME", self.bot_username_row),
            ("AUTH_BOT_TOKEN", self.auth_bot_token_row),
            ("TMDB_BEARER_TOKEN", self.tmdb_bearer_row),
            ("TMDB_API_KEY", self.tmdb_key_row),
            ("OMDB_API_KEY", self.omdb_key_row),
            ("KINOCHECK_API_KEY", self.kinocheck_key_row),
            ("RAPIDAPI_TRAILERS_KEY", self.rapidapi_key_row),
            ("RAPIDAPI_TRAILERS_HOST", self.rapidapi_host_row),
            ("TELEGRAPH_ACCESS_TOKEN", self.telegraph_token_row),
            ("TDLIB_API_ID", self.tdlib_id_row),
            ("TDLIB_API_HASH", self.tdlib_hash_row),
            ("STORAGE_CHANNEL_IDS", self.storage_channels_row),
            ("SOURCE_GROUP_CHAT_ID", self.source_group_row),
            ("HARVEST_CACHE_CHAT_ID", self.harvest_cache_row),
            ("BEACON_CHAT_ID", self.beacon_chat_row),
            ("DELIVERY_BOT_TOKENS", self.delivery_tokens_row),
            ("DELIVERY_BOT_USERNAMES", self.delivery_usernames_row),
        ]

    def _load_all_fields_from_vault(self) -> int:
        """Auto-loads all saved tokens & variables from the local 0600 vault on app start & after backup restore."""
        vault_dir = self.vault_dir_row.get_text().strip()
        saved = load_vault_secrets_0600(vault_dir)
        loaded_cnt = 0
        for key, row in self._step2_vault_field_map():
            val = saved.get(key, "").strip()
            if val and not row.get_text().strip():
                row.set_text(val)
                loaded_cnt += 1
        # Also auto-select newest .tpvault.enc in Step 6 so backup restore is 1 click + password
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        if bkp_dir.is_dir() and not self.restore_file_row.get_text().strip():
            backups = sorted(bkp_dir.glob("*.tpvault.enc"), key=lambda p: p.stat().st_mtime, reverse=True)
            if backups:
                self.restore_file_row.set_text(str(backups[0]))
        return loaded_cnt

    def _save_step2_fields_to_vault(self) -> bool:
        vault_dir = self.vault_dir_row.get_text().strip()
        updates: Dict[str, str] = {}
        for key, row in self._step2_vault_field_map():
            val = row.get_text().strip()
            if key in ("BOT_USERNAME",):
                val = val.lstrip("@")
            elif key == "DELIVERY_BOT_USERNAMES" and val:
                val = ",".join(u.strip().lstrip("@") for u in val.split(",") if u.strip())
            if val:
                updates[key] = val
        return save_vault_secrets_0600(vault_dir, updates)

    def _on_save_step2_local(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        self._save_step2_fields_to_vault()
        sync_wrangler_vars(repo_dir, self._collect_wrangler_vars(repo_dir))
        self.show_toast("Alle Felder sicher lokal (0600) gemerkt — werden beim nächsten Start automatisch geladen!")
        self.append_log("Alle Zugangsdaten & Variablen lokal im 0600-Tresor gespeichert.")

    def _on_cf_worker_url_changed(self, row: Adw.EntryRow) -> None:
        if getattr(self, "_syncing_worker_url", False):
            return
        val = row.get_text().strip().rstrip("/")
        self.cfg["worker_url"] = val
        self._syncing_worker_url = True
        try:
            if hasattr(self, "worker_url_row") and self.worker_url_row.get_text().strip().rstrip("/") != val:
                self.worker_url_row.set_text(val)
        finally:
            self._syncing_worker_url = False
        save_config(self.cfg)

    def _collect_wrangler_vars(self, repo_dir: str) -> Dict[str, str]:
        w_url = (self.cf_worker_url_row.get_text().strip() or self.cfg.get("worker_url", "")).rstrip("/")
        origins = self.allowed_origins_row.get_text().strip() or w_url
        env_val = self.environment_row.get_text().strip() or "production"
        apk_ver = self.apk_version_row.get_text().strip() or detect_android_apk_version(repo_dir)
        pow_diff = self.pow_diff_row.get_text().strip() or "16"
        gh_repo = self.github_repo_row.get_text().strip().strip("/")
        vars_map: Dict[str, str] = {
            "WEBHOOK_URL": f"{w_url}/" if w_url else "",
            "WEBAPP_URL": w_url,
            "ALLOWED_ORIGINS": origins,
            "ENVIRONMENT": env_val,
            "APK_VERSION": apk_ver,
            "PAIRING_POW_DIFFICULTY": pow_diff,
        }
        if gh_repo and "/" in gh_repo:
            vars_map["APK_GITHUB_REPO"] = gh_repo
            vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{gh_repo}/releases/latest/download/TelePort-Universal.apk"
        return {k: v for k, v in vars_map.items() if v != ""}

    def _on_autofill_all_vars(self, _btn: Gtk.Button) -> None:
        # Capture ALL GTK widget values on the GTK main thread before starting worker thread
        repo_dir = self.repo_dir_row.get_text().strip()
        bot_token = self.bot_token_row.get_text().strip()
        delivery_tokens = self.delivery_tokens_row.get_text().strip()
        cur_storage_ids = self.storage_channels_row.get_text().strip()
        cur_harvest = self.harvest_cache_row.get_text().strip()
        cur_bot_user = self.bot_username_row.get_text().strip()
        cur_deliv_users = self.delivery_usernames_row.get_text().strip()
        cur_origins = self.allowed_origins_row.get_text().strip()
        cur_worker = self.cf_worker_url_row.get_text().strip().rstrip("/")
        cur_gh = self.github_repo_row.get_text().strip().strip("/")
        cur_rapidapi_host = self.rapidapi_host_row.get_text().strip()
        cur_import_input = self.import_input_row.get_text().strip()
        base_vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            filled: List[str] = []
            proj = read_project_settings(repo_dir)
            w_url = cur_worker or proj["worker_url"]
            eff_storage_ids = cur_storage_ids
            eff_gh = cur_gh
            if w_url and not cur_worker:
                GLib.idle_add(self.cf_worker_url_row.set_text, w_url)
                filled.append("Worker-URL")
            if w_url and not cur_origins:
                GLib.idle_add(self.allowed_origins_row.set_text, w_url)
                filled.append("ALLOWED_ORIGINS")
            apk_ver = detect_android_apk_version(repo_dir)
            if apk_ver:
                GLib.idle_add(self.apk_version_row.set_text, apk_ver)
                filled.append(f"APK_VERSION={apk_ver}")
            if not eff_gh and proj["github_repo"]:
                eff_gh = proj["github_repo"].strip("/")
                GLib.idle_add(self.github_repo_row.set_text, eff_gh)
                filled.append("APK_GITHUB_REPO")
            if not cur_rapidapi_host:
                GLib.idle_add(self.rapidapi_host_row.set_text, "movie-trailers-now.p.rapidapi.com")
                filled.append("RAPIDAPI_TRAILERS_HOST")
            if not eff_storage_ids:
                if cur_import_input and os.path.isfile(cur_import_input):
                    self._set_status("Suche Kanal-IDs in lokaler Katalog-Datei…", 0.25)
                    found_chs = scan_channel_ids_from_catalog(cur_import_input)
                    if found_chs:
                        joined_chs = ",".join(cid for cid, _ in found_chs[:10])
                        eff_storage_ids = joined_chs
                        GLib.idle_add(self.storage_channels_row.set_text, joined_chs)
                        filled.append(f"STORAGE_CHANNEL_IDS({len(found_chs)})")
            if not cur_harvest and eff_storage_ids:
                first_ch = eff_storage_ids.split(",")[0].strip()
                if first_ch:
                    GLib.idle_add(self.harvest_cache_row.set_text, first_ch)
                    filled.append("HARVEST_CACHE_CHAT_ID")
            if bot_token and not cur_bot_user:
                self._set_status("Frage Bot-Benutzername bei Telegram ab…", 0.4)
                uname = fetch_telegram_bot_username(bot_token)
                if uname:
                    GLib.idle_add(self.bot_username_row.set_text, uname)
                    filled.append(f"BOT_USERNAME=@{uname}")
            if delivery_tokens and not cur_deliv_users:
                self._set_status("Frage Delivery-Bot-Namen bei Telegram ab…", 0.7)
                names: List[str] = []
                for tok in [t.strip() for t in delivery_tokens.split(",") if t.strip()]:
                    u = fetch_telegram_bot_username(tok)
                    if u:
                        names.append(u)
                if names:
                    GLib.idle_add(self.delivery_usernames_row.set_text, ",".join(names))
                    filled.append(f"DELIVERY_BOT_USERNAMES({len(names)})")

            vars_map = dict(base_vars_map)
            if w_url:
                vars_map["WEBHOOK_URL"] = f"{w_url}/"
                vars_map["WEBAPP_URL"] = w_url
                if not cur_origins:
                    vars_map["ALLOWED_ORIGINS"] = w_url
            if apk_ver:
                vars_map["APK_VERSION"] = apk_ver
            if eff_gh and "/" in eff_gh:
                vars_map["APK_GITHUB_REPO"] = eff_gh
                vars_map["APK_DOWNLOAD_URL"] = f"https://github.com/{eff_gh}/releases/latest/download/TelePort-Universal.apk"
            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("wrangler.jsonc automatisch aktualisiert: " + ", ".join(sorted(vars_map.keys())))
                filled.append("wrangler.jsonc")

            summary = ", ".join(filled) if filled else "Alle Felder sind bereits optimal ausgefüllt"
            GLib.idle_add(self._save_step2_fields_to_vault)
            return True, f"Auto-Fill fertig: {summary}"

        self._run_background("Variablen automatisch ausfüllen", task)

    def _on_push_cf_secrets(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        secrets_file = str(Path(self.vault_dir_row.get_text().strip()) / "cloudflare-worker-secrets.json")
        if not os.path.isfile(secrets_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return
        self._save_step2_fields_to_vault()
        extra_env: Dict[str, str] = {}
        field_map = [
            ("TP_SETUP_ADMIN_IDS", self.admin_ids_row),
            ("TP_SETUP_BOT_TOKEN", self.bot_token_row),
            ("TP_SETUP_AUTH_BOT_TOKEN", self.auth_bot_token_row),
            ("TP_SETUP_TMDB_BEARER_TOKEN", self.tmdb_bearer_row),
            ("TP_SETUP_TMDB_API_KEY", self.tmdb_key_row),
            ("TP_SETUP_OMDB_API_KEY", self.omdb_key_row),
            ("TP_SETUP_KINOCHECK_API_KEY", self.kinocheck_key_row),
            ("TP_SETUP_RAPIDAPI_TRAILERS_KEY", self.rapidapi_key_row),
            ("TP_SETUP_TELEGRAPH_ACCESS_TOKEN", self.telegraph_token_row),
            ("TP_SETUP_TDLIB_API_ID", self.tdlib_id_row),
            ("TP_SETUP_TDLIB_API_HASH", self.tdlib_hash_row),
            ("TP_SETUP_STORAGE_CHANNEL_IDS", self.storage_channels_row),
            ("TP_SETUP_SOURCE_GROUP_CHAT_ID", self.source_group_row),
            ("TP_SETUP_HARVEST_CACHE_CHAT_ID", self.harvest_cache_row),
            ("TP_SETUP_BEACON_CHAT_ID", self.beacon_chat_row),
            ("TP_SETUP_DELIVERY_BOT_TOKENS", self.delivery_tokens_row),
        ]
        for key, row in field_map:
            val = row.get_text().strip()
            if val:
                extra_env[key] = val
        if extra_env.get("TP_SETUP_RAPIDAPI_TRAILERS_KEY") and self.rapidapi_host_row.get_text().strip():
            extra_env["TP_SETUP_RAPIDAPI_TRAILERS_HOST"] = self.rapidapi_host_row.get_text().strip()
        if self.bot_username_row.get_text().strip():
            extra_env["TP_SETUP_BOT_USERNAME"] = self.bot_username_row.get_text().strip().lstrip("@")
        if self.delivery_usernames_row.get_text().strip():
            extra_env["TP_SETUP_DELIVERY_BOT_USERNAMES"] = ",".join(
                u.strip().lstrip("@") for u in self.delivery_usernames_row.get_text().split(",") if u.strip()
            )
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            # Auto-Fill missing usernames via Telegram getMe & fallback cache channel before pushing
            if extra_env.get("TP_SETUP_BOT_TOKEN") and not extra_env.get("TP_SETUP_BOT_USERNAME"):
                uname = fetch_telegram_bot_username(extra_env["TP_SETUP_BOT_TOKEN"])
                if uname:
                    extra_env["TP_SETUP_BOT_USERNAME"] = uname
                    GLib.idle_add(self.bot_username_row.set_text, uname)
                    self.append_log(f"Auto-Fill: BOT_USERNAME = {uname}")
            if extra_env.get("TP_SETUP_DELIVERY_BOT_TOKENS") and not extra_env.get("TP_SETUP_DELIVERY_BOT_USERNAMES"):
                names: List[str] = []
                for tok in [t.strip() for t in extra_env["TP_SETUP_DELIVERY_BOT_TOKENS"].split(",") if t.strip()]:
                    u = fetch_telegram_bot_username(tok)
                    if u:
                        names.append(u)
                if names:
                    joined = ",".join(names)
                    extra_env["TP_SETUP_DELIVERY_BOT_USERNAMES"] = joined
                    GLib.idle_add(self.delivery_usernames_row.set_text, joined)
                    self.append_log(f"Auto-Fill: DELIVERY_BOT_USERNAMES = {joined}")
            if extra_env.get("TP_SETUP_STORAGE_CHANNEL_IDS") and not extra_env.get("TP_SETUP_HARVEST_CACHE_CHAT_ID"):
                first_ch = extra_env["TP_SETUP_STORAGE_CHANNEL_IDS"].split(",")[0].strip()
                if first_ch:
                    extra_env["TP_SETUP_HARVEST_CACHE_CHAT_ID"] = first_ch
                    GLib.idle_add(self.harvest_cache_row.set_text, first_ch)
                    self.append_log(f"Auto-Fill: HARVEST_CACHE_CHAT_ID = {first_ch}")

            if sync_wrangler_vars(repo_dir, vars_map):
                self.append_log("Öffentliche Server-Variablen automatisch in wrangler.jsonc gespeichert.")

            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-cloudflare-secrets", "--secrets-file", secrets_file],
                repo_dir,
                extra_env,
            )
            if rc == 0:
                GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
                return True, "Alle Zugangsdaten & Variablen sicher an Cloudflare übertragen!"
            return False, "Übertragung fehlgeschlagen."

        self._run_background("Zugangsdaten senden", task)

    def _on_migrate_and_deploy(self, _btn: Gtk.Button) -> None:
        """Applies D1 migration (gracefully recognizing already-applied columns!) and deploys worker in 1 click."""
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        vars_map = self._collect_wrangler_vars(repo_dir)

        def task() -> Tuple[bool, str]:
            self._set_status("Synchronisiere wrangler.jsonc & Datenbank-Verknüpfung…", 0.15)
            sync_wrangler_vars(repo_dir, vars_map)
            self._sync_db_uuid_from_account(repo_dir, db_name)
            self._set_status("Prüfe Datenbank-Tabellen…", 0.30)
            rc_m, out_m = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--file=migrations/0002_schema_v2_slabs_pq.sql"],
                repo_dir,
            )
            if rc_m != 0:
                low_m = out_m.lower()
                if "duplicate column name" in low_m:
                    self.append_log("Hinweis: Tabellen sind bereits auf dem neuesten Stand (übersprungen).")
                elif "no such table" in low_m:
                    self.append_log("Hinweis: Neue, leere Datenbank erkannt — der Server legt alle Tabellen beim ersten Start automatisch an.")
                else:
                    return False, "Datenbank-Tabellen konnten nicht vorbereitet werden."

            self._set_status("Baue TelePort-Server (npm run build)…", 0.55)
            rc_b, _ = self._exec_sync_host(["npm", "run", "build"], repo_dir)
            if rc_b != 0:
                return False, "Server-Build fehlgeschlagen — siehe Details."
            self._set_status("Starte TelePort-Server auf Cloudflare (wrangler deploy)…", 0.80)
            rc_d, _ = self._exec_sync_host(["npx", "-y", "wrangler", "deploy"], repo_dir)
            if rc_d != 0:
                return False, "Server-Start fehlgeschlagen — siehe Details."
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Tabellen bereit & TelePort-Server erfolgreich gestartet!"

        self._run_background("Tabellen prüfen & Server starten", task)

    def _on_gh_auth_login(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        self._run_background(
            "Mit GitHub verbinden",
            lambda: (
                lambda r: (r[0] == 0, "Mit GitHub verbunden!" if r[0] == 0 else "GitHub-Login abgebrochen.")
            )(self._exec_sync_host([gh_binary(), "auth", "login", "--web", "--git-protocol", "https", "--hostname", "github.com"], repo_dir)),
        )

    def _on_push_github_apk_secrets(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo = self.github_repo_row.get_text().strip()
        sec_file = str(Path(self.vault_dir_row.get_text().strip()) / "github-apk-secrets.json")
        if not gh_repo or "/" not in gh_repo:
            self.show_toast("Bitte zuerst dein GitHub-Projekt eintragen (z. B. meinname/TelePort).")
            return
        if not os.path.isfile(sec_file):
            self.show_toast("Bitte zuerst Schritt 1 (Schlüssel erstellen) ausführen.")
            return

        def task() -> Tuple[bool, str]:
            if sync_wrangler_github_apk_vars(repo_dir, gh_repo):
                self.append_log(f"APK_GITHUB_REPO & APK_DOWNLOAD_URL automatisch in wrangler.jsonc gespeichert ({gh_repo}).")
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/setup-keygen.ts", "push-github-apk-secrets", "--secrets-file", sec_file, "--repo", gh_repo],
                repo_dir,
            )
            if rc != 0:
                return False, "Erst bei GitHub anmelden (Schritt 1)."
            return True, f"App-Signatur übertragen & Download-Link automatisch gespeichert ({gh_repo})!"

        self._run_background("App-Signatur zu GitHub übertragen", task)

    def _on_trigger_github_apk_workflow(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        gh_repo = self.github_repo_row.get_text().strip()
        if not gh_repo or "/" not in gh_repo:
            self.show_toast("Bitte zuerst dein GitHub-Projekt eintragen.")
            return

        def task() -> Tuple[bool, str]:
            sync_wrangler_github_apk_vars(repo_dir, gh_repo)
            rc, _ = self._exec_sync_host([gh_binary(), "workflow", "run", "build-android-apk.yml", "--repo", gh_repo], repo_dir)
            if rc != 0:
                return False, "Konnte Bau nicht starten — siehe Details."
            return True, "App-Bau auf GitHub gestartet! (Dauer ca. 3 Min.)"

        self._run_background("Android-App-Bau starten", task)

    # --- Comprehensive Live API & Connection Checks ---

    def _on_run_api_checks(self, _btn: Gtk.Button) -> None:
        if hasattr(self, "content_stack") and self.content_stack.get_visible_child_name() != "cf":
            self._go_to_step("cf")
        self.api_check_expander.set_expanded(True)
        if hasattr(self, "step6_diag_row"):
            self.step6_diag_row.set_subtitle(GLib.markup_escape_text("Prüfe alle APIs & Verbindungen live…"))
        self._save_step2_fields_to_vault()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        worker_url = (self.cf_worker_url_row.get_text().strip() or self.worker_url_row.get_text().strip()).rstrip("/")
        bot_token = self.bot_token_row.get_text().strip()
        tmdb_bearer = self.tmdb_bearer_row.get_text().strip()
        tmdb_key = self.tmdb_key_row.get_text().strip()
        omdb_key = self.omdb_key_row.get_text().strip()
        kinocheck_key = self.kinocheck_key_row.get_text().strip()

        def _http_json(url: str, headers: Optional[Dict[str, str]] = None) -> Tuple[int, Optional[dict], str]:
            try:
                req = urllib.request.Request(url, headers=headers or {"User-Agent": "TelePort-Setup-Studio/1.0"})
                with urllib.request.urlopen(req, timeout=7) as resp:
                    raw = resp.read().decode("utf-8", errors="replace")
                    try:
                        return resp.status, json.loads(raw), ""
                    except Exception:
                        return resp.status, None, raw[:120]
            except urllib.error.HTTPError as he:
                return he.code, None, str(he)
            except Exception as exc:
                return 0, None, str(exc)

        def task() -> Tuple[bool, str]:
            ok_cnt = 0
            fail_cnt = 0

            # 1. Telegram Bot & Webhook
            self._set_status("1/6 Prüfe Telegram Bot & Webhook…", 0.15)
            if bot_token:
                code_me, data_me, err_me = _http_json(f"https://api.telegram.org/bot{bot_token}/getMe")
                if code_me == 200 and isinstance(data_me, dict) and data_me.get("ok"):
                    uname = data_me.get("result", {}).get("username", "?")
                    GLib.idle_add(self.bot_username_row.set_text, str(uname))
                    _, data_wh, _ = _http_json(f"https://api.telegram.org/bot{bot_token}/getWebhookInfo")
                    wh_url = (data_wh or {}).get("result", {}).get("url", "")
                    wh_err = (data_wh or {}).get("result", {}).get("last_error_message", "")
                    if wh_url:
                        msg = f"✅ @{uname} OK | Webhook aktiv ({wh_url})" + (f" | ⚠️ {wh_err}" if wh_err else "")
                    else:
                        msg = f"✅ @{uname} OK | ⚠️ Webhook noch nicht gesetzt (Schritt 5 → Webhook aktivieren)"
                    ok_cnt += 1
                else:
                    msg = f"❌ Bot-Token ungültig (HTTP {code_me}): {err_me}"
                    fail_cnt += 1
            else:
                msg = "⚪ Kein Bot-Token im Feld (bereits auf Cloudflare gespeichert — für Live-Test Token kurz einfügen)"
            GLib.idle_add(self.chk_tg_row.set_subtitle, GLib.markup_escape_text(msg))

            # 2. TMDb
            self._set_status("2/6 Prüfe TMDb (Filmposter)…", 0.30)
            if tmdb_bearer or tmdb_key:
                if tmdb_bearer or tmdb_key.startswith("eyJ"):
                    tok = tmdb_bearer or tmdb_key
                    c_tm, d_tm, e_tm = _http_json(
                        "https://api.themoviedb.org/3/configuration",
                        {"Authorization": f"Bearer {tok}", "Accept": "application/json"},
                    )
                else:
                    c_tm, d_tm, e_tm = _http_json(
                        f"https://api.themoviedb.org/3/configuration?api_key={urllib.request.quote(tmdb_key)}",
                        {"Accept": "application/json"},
                    )
                if c_tm == 200 and isinstance(d_tm, dict) and d_tm.get("images"):
                    GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text("✅ TMDb-Schlüssel gültig (Filmposter & Infos funktionieren)"))
                    ok_cnt += 1
                else:
                    GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text(f"❌ TMDb abgelehnt (HTTP {c_tm}): {e_tm}"))
                    fail_cnt += 1
            else:
                GLib.idle_add(self.chk_tmdb_row.set_subtitle, GLib.markup_escape_text("⚪ Nicht im Feld (wenn schon auf Cloudflare gesendet, alles gut)"))

            # 3. OMDb & KinoCheck
            self._set_status("3/6 Prüfe OMDb & KinoCheck…", 0.45)
            extra_parts: List[str] = []
            if omdb_key:
                c_om, d_om, _ = _http_json(f"https://www.omdbapi.com/?i=tt0133093&apikey={urllib.request.quote(omdb_key)}")
                if c_om == 200 and isinstance(d_om, dict) and d_om.get("Response") == "True":
                    extra_parts.append("✅ OMDb OK")
                    ok_cnt += 1
                else:
                    extra_parts.append(f"❌ OMDb ungültig (HTTP {c_om})")
                    fail_cnt += 1
            if kinocheck_key:
                c_kc, _, _ = _http_json(
                    "https://api.kinocheck.com/movies?tmdb_id=603",
                    {"X-Api-Key": kinocheck_key, "Accept": "application/json"},
                )
                if c_kc == 200:
                    extra_parts.append("✅ KinoCheck OK")
                    ok_cnt += 1
                else:
                    extra_parts.append(f"❌ KinoCheck ungültig (HTTP {c_kc})")
                    fail_cnt += 1
            GLib.idle_add(
                self.chk_extras_row.set_subtitle,
                GLib.markup_escape_text(" | ".join(extra_parts) if extra_parts else "⚪ Optional (keine Extra-Keys im Feld)"),
            )

            # 4. Cloudflare Login, D1 & KV
            self._set_status("4/6 Prüfe Cloudflare (Login, D1 & KV)…", 0.62)
            rc_w, out_w = self._exec_sync_host(["npx", "-y", "wrangler", "whoami"], repo_dir)
            if rc_w == 0 and "not authenticated" not in out_w.lower():
                uuid = self._sync_db_uuid_from_account(repo_dir, db_name)
                rc_kv, out_kv = self._exec_sync_host(["npx", "-y", "wrangler", "kv", "namespace", "list"], repo_dir)
                has_kv = rc_kv == 0 and "MOVIE_SAVED" in out_kv
                db_str = f"D1 „{db_name}“ ✅" if uuid else f"D1 „{db_name}“ ❌"
                kv_str = "KV MOVIE_SAVED ✅" if has_kv else "KV MOVIE_SAVED ⚠️"
                GLib.idle_add(self.chk_cf_row.set_subtitle, GLib.markup_escape_text(f"✅ Cloudflare angemeldet | {db_str} | {kv_str}"))
                ok_cnt += 1
            else:
                GLib.idle_add(self.chk_cf_row.set_subtitle, GLib.markup_escape_text("❌ Nicht bei Cloudflare angemeldet — klicke auf „Anmelden“"))
                fail_cnt += 1

            # 5. TelePort-Server /health (1 Free-Tier Request + klare 404/403/429/503-Diagnose)
            self._set_status("5/6 Prüfe TelePort-Server (/health)…", 0.78)
            if not worker_url.startswith("https://"):
                GLib.idle_add(self.chk_health_row.set_subtitle, GLib.markup_escape_text("⚪ Noch keine gültige https:// Worker-URL eingetragen"))
                fail_cnt += 1
            else:
                h_headers: Dict[str, str] = {"User-Agent": "TelePort-Setup-Studio/1.0", "Accept": "application/json"}
                sec_p = Path(vault_dir) / "cloudflare-worker-secrets.json"
                if sec_p.is_file():
                    try:
                        hs = str(json.loads(sec_p.read_text(encoding="utf-8")).get("HEALTH_SECRET") or "").strip()
                        if hs:
                            h_headers["X-Health-Secret"] = hs
                    except Exception:
                        pass
                c_h, d_h, e_h = _http_json(f"{worker_url}/health", h_headers)
                if c_h == 200 and isinstance(d_h, dict) and d_h.get("ok"):
                    d1_tag = f", D1={d_h.get('d1')}" if d_h.get("d1") else ""
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text(f"✅ Server online ({worker_url}, status={d_h.get('status', 'ok')}{d1_tag})"),
                    )
                    ok_cnt += 1
                elif c_h == 404 or (c_h == 200 and d_h is None and str(e_h or "").lstrip().startswith("<")):
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("❌ HTTP 404 / HTML statt JSON — Worker-URL prüfen oder Schritt 2D (Deploy) ausführen"),
                    )
                    fail_cnt += 1
                elif c_h == 429:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("⏳ HTTP 429 — Cloudflare Free-Tier-Limit / Rate-Limit erreicht, kurz warten"),
                    )
                    fail_cnt += 1
                elif c_h in (401, 403):
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("⚠️ HEALTH_SECRET weicht vom Live-Worker ab (HTTP 403) — Schritt 2C ausführen"),
                    )
                    fail_cnt += 1
                elif c_h == 503:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text("❌ D1-Datenbank nicht verfügbar (HTTP 503) — Schritt 2D (Migration & Deploy) prüfen"),
                    )
                    fail_cnt += 1
                else:
                    GLib.idle_add(
                        self.chk_health_row.set_subtitle,
                        GLib.markup_escape_text(f"❌ Server nicht erreichbar (HTTP {c_h}): {e_h}"),
                    )
                    fail_cnt += 1

            # 6. Admin-Signatur (X-Admin-Sig) — füllt bei Erfolg auch das Cockpit-Cache kostenlos mit
            self._set_status("6/6 Prüfe lokale Admin-Signatur gegen Server…", 0.92)
            if not worker_url.startswith("https://"):
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Wartet auf gültige https:// Worker-URL"))
            elif (Path(vault_dir) / "admin_ed25519_private.key").is_file():
                rc_a, out_a = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc_a == 0 and '"ok": true' in out_a:
                    try:
                        parsed = extract_json_object_from_output(out_a)
                        u_cnt = len(parsed.get("users") or [])
                        d_cnt = len(parsed.get("devices") or [])
                        GLib.idle_add(self._render_loaded_users_ui, parsed)
                        GLib.idle_add(
                            self.chk_admin_sig_row.set_subtitle,
                            GLib.markup_escape_text(
                                f"✅ Admin-Signatur akzeptiert ({u_cnt} Nutzer, {d_cnt} Geräte, Key v{parsed.get('current_key_version', 1)})"
                            ),
                        )
                    except Exception:
                        GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("✅ Admin-Signatur akzeptiert!"))
                    ok_cnt += 1
                else:
                    warn_info = classify_cli_http_warning(out_a)
                    err_txt = f"❌ {warn_info[1]}" if warn_info else "❌ Admin-Signatur abgelehnt — bitte in Schritt 2C „Senden“ ausführen"
                    GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text(err_txt))
                    fail_cnt += 1
            else:
                GLib.idle_add(self.chk_admin_sig_row.set_subtitle, GLib.markup_escape_text("⚪ Noch kein lokaler Admin-Schlüssel (Schritt 1 ausführen)"))

            summary = f"Prüfung fertig: {ok_cnt} OK" + (f", {fail_cnt} Fehler" if fail_cnt else " (alles grün!)")
            GLib.idle_add(self.api_check_expander.set_subtitle, GLib.markup_escape_text(summary))
            if hasattr(self, "step6_diag_row"):
                GLib.idle_add(self.step6_diag_row.set_subtitle, GLib.markup_escape_text(summary))
            return fail_cnt == 0, summary

        self._run_background("Alle APIs & Verbindungen prüfen", task)

    # --- Local Signed Admin Operations (X-Admin-Sig) & Former Admin-Panel Features ---

    def _on_admin_load_db_stats(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            stats = self._fetch_d1_live_overview_quiet(repo_dir, db_name)
            if stats.get("status") != "ok":
                return False, f"Datenbank-Überblick konnte nicht geladen werden ({stats.get('error') or 'unbekannt'})."
            self._last_d1_stats = stats

            def _apply_stats() -> bool:
                self._apply_d1_stats_to_admin_rows(stats)
                self._refresh_start_live_ampel()
                return False

            GLib.idle_add(_apply_stats)
            return True, "Datenbank-Überblick aktualisiert!"

        self._run_background("Datenbank-Überblick laden", task)

    def _exec_quiet_host(
        self,
        argv: List[str],
        cwd: str,
        extra_env: Optional[Dict[str, str]] = None,
        timeout: int = 25,
    ) -> Tuple[int, str]:
        """Runs a host CLI command quietly in a background thread without blocking self.running_task or spamming logs."""
        cmd = build_host_command(argv, cwd, extra_env)
        env = os.environ.copy()
        if not IN_FLATPAK and extra_env:
            env.update(extra_env)
        try:
            res = subprocess.run(
                cmd,
                cwd=None if IN_FLATPAK else cwd,
                env=env,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                timeout=timeout,
            )
            return res.returncode, res.stdout or ""
        except Exception as exc:
            return 1, str(exc)

    def _present_tpkey_qr_dialog(
        self,
        heading: str,
        tpkey_code: str,
        pwa_link: str = "",
        mini_link: str = "",
        bot_link: str = "",
        rotate_callback: Optional[Callable[[], None]] = None,
        target_user_hash: str = "",
        invite_label: str = "",
    ) -> None:
        """Shows a native Libadwaita modal with crisp QR code + side-by-side 3-step Invite Live Assistant."""
        dlg = Adw.Dialog(title=heading)
        dlg.set_content_width(720)
        dlg.set_content_height(590)

        tv = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        tv.add_top_bar(hb)

        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.AUTOMATIC, Gtk.PolicyType.AUTOMATIC)
        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(12)
        box.set_margin_bottom(14)
        box.set_margin_start(14)
        box.set_margin_end(14)

        info_lbl = Gtk.Label(wrap=True, xalign=0.0)
        info_lbl.set_markup(
            GLib.markup_escape_text(
                "Dieser Sicherheits-Code enthält den persönlichen user_psk und bleibt strikt offline (niemals in Cloudflare D1 oder ?startapp=). Scanne den QR-Code auf dem Zielgerät oder teile den 1-Klick-PWA-Link."
            )
        )
        info_lbl.add_css_class("dim-label")
        box.append(info_lbl)

        # --- Side-by-side: QR Code (left) + 3-Step Invite Live Assistant (right) ---
        top_split = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=14)
        top_split.set_homogeneous(False)

        qr_col = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=8)
        qr_col.set_valign(Gtk.Align.START)
        qr_col.set_halign(Gtk.Align.CENTER)

        qr_payload = tpkey_code
        try:
            qr_mat = encode_qr_matrix(qr_payload)
            qr_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
            qr_frame.add_css_class("tp-qr-frame")
            qr_area = Gtk.DrawingArea()
            qr_area.set_content_width(204)
            qr_area.set_content_height(204)
            qr_area.set_halign(Gtk.Align.CENTER)

            def _draw_qr(_area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
                n = len(qr_mat)
                quiet = 4
                side = min(width, height)
                mod = side / float(n + quiet * 2)
                ox = (width - side) / 2.0
                oy = (height - side) / 2.0
                cr.set_source_rgb(1.0, 1.0, 1.0)
                cr.rectangle(ox, oy, side, side)
                cr.fill()
                cr.set_source_rgb(0.05, 0.05, 0.08)
                for r_i, row_bits in enumerate(qr_mat):
                    for c_i, dark in enumerate(row_bits):
                        if dark:
                            cr.rectangle(ox + (c_i + quiet) * mod, oy + (r_i + quiet) * mod, mod + 0.35, mod + 0.35)
                cr.fill()

            qr_area.set_draw_func(_draw_qr)
            qr_frame.append(qr_area)
            qr_col.append(qr_frame)

            qr_cap = Gtk.Label(wrap=True, xalign=0.5)
            qr_cap.set_markup(GLib.markup_escape_text("Mit Handy / Android / Fire TV scannen"))
            qr_cap.add_css_class("dim-label")
            qr_col.append(qr_cap)
        except Exception as exc:
            err_lbl = Gtk.Label(wrap=True, xalign=0.0)
            err_lbl.set_markup(GLib.markup_escape_text(f"QR-Rendering übersprungen: {exc}"))
            err_lbl.add_css_class("dim-label")
            qr_col.append(err_lbl)

        top_split.append(qr_col)

        # --- Right Column: 3-Step Live Assistant ---
        assist_col = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=10)
        assist_col.set_hexpand(True)
        assist_col.set_valign(Gtk.Align.START)
        assist_col.add_css_class("tp-assistant-card")

        assist_hdr = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        assist_title = Gtk.Label(xalign=0.0)
        assist_title.set_markup(f"<b>{GLib.markup_escape_text('Einladungs-Live-Assistent')}</b>")
        assist_title.set_hexpand(True)
        assist_spinner = Gtk.Spinner()
        assist_spinner.set_visible(False)
        assist_hdr.append(assist_title)
        assist_hdr.append(assist_spinner)
        assist_col.append(assist_hdr)

        steps_list = Gtk.ListBox()
        steps_list.add_css_class("boxed-list")
        steps_list.set_selection_mode(Gtk.SelectionMode.NONE)

        def _set_step_icon(img: Gtk.Image, icon_name: str, state_cls: str) -> None:
            img.set_from_icon_name(icon_name)
            for cls in ("tp-step-done", "tp-step-active", "tp-step-pending"):
                img.remove_css_class(cls)
            img.add_css_class(state_cls)

        step1_icon = Gtk.Image.new_from_icon_name("go-next-symbolic")
        step1_icon.add_css_class("tp-step-active")
        step1_row = Adw.ActionRow(
            title=GLib.markup_escape_text("1. QR-Code / TPKEY1-Link im Zielgerät öffnen"),
            subtitle=GLib.markup_escape_text("QR scannen oder Link unten kopieren & auf dem Zielgerät öffnen"),
        )
        step1_row.add_prefix(step1_icon)
        steps_list.append(step1_row)

        step2_icon = Gtk.Image.new_from_icon_name("media-playback-pause-symbolic")
        step2_icon.add_css_class("tp-step-pending")
        step2_row = Adw.ActionRow(
            title=GLib.markup_escape_text("2. Warte auf Geräte-Anmeldung"),
            subtitle=GLib.markup_escape_text("Optional: 5-s-Auto-Check starten (max. 2 Min.) oder sofort prüfen"),
        )
        step2_row.add_prefix(step2_icon)
        steps_list.append(step2_row)

        step3_icon = Gtk.Image.new_from_icon_name("dialog-password-symbolic")
        step3_icon.add_css_class("tp-step-pending")
        step3_row = Adw.ActionRow(
            title=GLib.markup_escape_text("3. Film-Schlüssel zustellen"),
            subtitle=GLib.markup_escape_text("Wartet auf Geräte-Anmeldung…"),
        )
        step3_row.add_prefix(step3_icon)
        steps_list.append(step3_row)

        assist_col.append(steps_list)

        # Auto-check controls (5s polling, max 2 min = 120s, with Pause & Abbrechen)
        ctrl_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6)
        btn_auto_toggle = Gtk.Button(label="Auto-Check (5 s)")
        btn_auto_toggle.set_tooltip_text("Prüft alle 5 Sekunden automatisch (max. 2 Minuten), ob sich das Zielgerät angemeldet hat")
        btn_check_now = Gtk.Button(label="Jetzt prüfen")
        btn_check_now.add_css_class("flat")
        btn_auto_cancel = Gtk.Button(label="Abbrechen")
        btn_auto_cancel.add_css_class("flat")
        btn_auto_cancel.set_sensitive(False)
        ctrl_box.append(btn_auto_toggle)
        ctrl_box.append(btn_check_now)
        ctrl_box.append(btn_auto_cancel)
        assist_col.append(ctrl_box)

        # Auto-grant toggle (true 1-scan magic: automatically sends film key when device is detected)
        auto_grant_chk = Gtk.CheckButton(label="Schlüssel bei Erkennung automatisch zustellen")
        auto_grant_chk.set_active(True)
        auto_grant_chk.set_tooltip_text(
            "Sobald sich das Zielgerät über QR/Link anmeldet, wird der Film-Schlüssel (0x02) sofort automatisch zugestellt"
        )
        assist_col.append(auto_grant_chk)

        # Primary key delivery CTA (highlighted as suggested-action once device is detected!)
        btn_grant_now = Gtk.Button(label="Film-Schlüssel jetzt zustellen")
        btn_grant_now.set_hexpand(True)
        btn_grant_now.set_tooltip_text("Verteilt den verschlüsselten Film-Schlüssel (0x02) direkt an das erkannte Gerät")
        assist_col.append(btn_grant_now)

        top_split.append(assist_col)
        box.append(top_split)

        # --- Live Assistant State & Polling Engine ---
        baseline_ids = set()
        if isinstance(self._last_directory_data, dict):
            for existing_d in self._last_directory_data.get("devices") or []:
                if isinstance(existing_d, dict) and existing_d.get("device_id"):
                    baseline_ids.add(str(existing_d.get("device_id")))

        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        has_worker = worker_url.startswith("https://")
        if not has_worker:
            btn_auto_toggle.set_sensitive(False)
            btn_check_now.set_sensitive(False)
            btn_grant_now.set_sensitive(False)
            step2_row.set_subtitle(GLib.markup_escape_text("Keine Live-Worker-URL konfiguriert (Schritt 2 zuerst einrichten)."))

        poll_state = {
            "active": False,
            "paused": False,
            "closed": False,
            "busy": False,
            "remaining_sec": 120,
            "elapsed_sec": 0,
            "tick_id": 0,
            "detected_uh": target_user_hash.strip(),
            "detected_did": "",
            "detected_name": "",
            "detected_plat": "",
            "detected": False,
            "granted": False,
            "step1_done": False,
        }

        def _stop_timer() -> None:
            tid = int(poll_state["tick_id"] or 0)
            if tid > 0:
                try:
                    GLib.source_remove(tid)
                except Exception:
                    pass
                poll_state["tick_id"] = 0

        def _mark_step1_done() -> None:
            if poll_state["closed"]:
                return
            poll_state["step1_done"] = True
            _set_step_icon(step1_icon, "emblem-ok-symbolic", "tp-step-done")
            step1_row.set_subtitle(GLib.markup_escape_text("Code / Link bereitgestellt — auf Zielgerät öffnen"))

        def _set_poll_spinner(spinning: bool) -> None:
            if poll_state["closed"]:
                return
            assist_spinner.set_visible(spinning)
            if spinning:
                assist_spinner.start()
            else:
                assist_spinner.stop()

        def _apply_detected(uh: str, did: str, dname: str, plat_lbl: str) -> None:
            if poll_state["closed"]:
                return
            _stop_timer()
            poll_state["active"] = False
            poll_state["paused"] = False
            poll_state["detected"] = True
            poll_state["detected_uh"] = uh
            poll_state["detected_did"] = did
            poll_state["detected_name"] = dname
            poll_state["detected_plat"] = plat_lbl
            _set_poll_spinner(False)

            _mark_step1_done()
            _set_step_icon(step2_icon, "emblem-ok-symbolic", "tp-step-done")
            step2_row.set_subtitle(
                GLib.markup_escape_text(f"Gerät erkannt: {dname} ({plat_lbl})")
            )
            _set_step_icon(step3_icon, "dialog-password-symbolic", "tp-step-active")
            step3_row.set_subtitle(
                GLib.markup_escape_text("Gerät erkannt — jetzt Film-Schlüssel mit 1 Klick zustellen!")
            )
            btn_auto_toggle.set_label("Auto-Check (5 s)")
            btn_auto_cancel.set_sensitive(False)
            btn_grant_now.set_label("Film-Schlüssel jetzt zustellen")
            btn_grant_now.add_css_class("suggested-action")
            btn_grant_now.set_sensitive(True)
            if auto_grant_chk.get_active() and not poll_state["granted"]:
                GLib.idle_add(lambda: (btn_grant_now.emit("clicked"), False)[1])

        def _find_matching_device(parsed: dict) -> Optional[dict]:
            newly_bound = set(str(x) for x in (parsed.get("newly_bound_users") or []) if x)
            devs = [d for d in (parsed.get("devices") or []) if isinstance(d, dict) and not d.get("is_revoked")]
            users_by_uh = {
                str(u.get("user_hash") or ""): u
                for u in (parsed.get("users") or [])
                if isinstance(u, dict) and u.get("user_hash")
            }

            # 1. Exact target user_hash waiting for key or newly added
            if target_user_hash:
                for d in devs:
                    if str(d.get("user_hash") or "") == target_user_hash and d.get("ready_for_key_grant"):
                        if not d.get("has_current_key_envelope") or str(d.get("device_id") or "") not in baseline_ids:
                            return d

            # 2. Newly bound invite user with a ready device
            for d in devs:
                if str(d.get("user_hash") or "") in newly_bound and d.get("ready_for_key_grant"):
                    return d

            # 3. Matching invite label with a device waiting for key
            clean_lbl = invite_label.strip().lower()
            if clean_lbl:
                for d in devs:
                    uh = str(d.get("user_hash") or "")
                    u_lbl = str((users_by_uh.get(uh) or {}).get("local_label") or "").strip().lower()
                    if u_lbl == clean_lbl and d.get("ready_for_key_grant") and not d.get("has_current_key_envelope"):
                        return d

            # 4. Any brand-new active ready device not in baseline
            for d in devs:
                did = str(d.get("device_id") or "")
                if did and did not in baseline_ids and d.get("ready_for_key_grant") and not d.get("has_current_key_envelope"):
                    return d

            # 5. Fallback: any ready device currently waiting for key
            for d in devs:
                if d.get("ready_for_key_grant") and not d.get("has_current_key_envelope"):
                    return d
            return None

        def _run_single_poll_async(manual: bool = False) -> None:
            if poll_state["closed"] or poll_state["busy"] or not has_worker:
                return
            poll_state["busy"] = True
            _set_poll_spinner(True)
            if not poll_state["detected"]:
                _set_step_icon(step2_icon, "view-refresh-symbolic", "tp-step-active")

            def _bg() -> None:
                rc, out = self._exec_quiet_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                parsed_obj: Optional[dict] = None
                err_warn = None if rc == 0 else classify_cli_http_warning(out)
                if rc == 0:
                    try:
                        parsed_obj = extract_json_object_from_output(out)
                    except Exception:
                        parsed_obj = None

                def _finish() -> bool:
                    poll_state["busy"] = False
                    if poll_state["closed"]:
                        return False
                    if parsed_obj is not None:
                        self._render_loaded_users_ui(parsed_obj)
                        match = _find_matching_device(parsed_obj)
                        if match is not None:
                            uh = str(match.get("user_hash") or "")
                            did = str(match.get("device_id") or "")
                            dname = str(match.get("device_name") or did or "Neues Gerät")
                            _, plat_lbl = platform_icon_and_label(str(match.get("platform") or ""))
                            _apply_detected(uh, did, dname, plat_lbl)
                            return False
                    elif err_warn is not None and not poll_state["detected"]:
                        # Pause auto-check immediately on 404/429/401/403/503 to protect Cloudflare Free-Tier quota
                        if poll_state["active"]:
                            poll_state["paused"] = True
                            btn_auto_toggle.set_label("Fortsetzen")
                        _set_poll_spinner(False)
                        _set_step_icon(step2_icon, "dialog-warning-symbolic", "tp-step-pending")
                        step2_row.set_subtitle(GLib.markup_escape_text(err_warn[1]))
                        return False
                    if not poll_state["active"] or poll_state["paused"]:
                        _set_poll_spinner(False)
                    if manual and not poll_state["detected"]:
                        if parsed_obj is None:
                            step2_row.set_subtitle(GLib.markup_escape_text("Prüfung fehlgeschlagen — Verbindung/Server prüfen"))
                        else:
                            step2_row.set_subtitle(GLib.markup_escape_text(f"Noch kein neues Gerät erkannt ({time.strftime('%H:%M:%S')})"))
                    return False

                GLib.idle_add(_finish)

            threading.Thread(target=_bg, daemon=True).start()

        def _on_second_tick() -> bool:
            if poll_state["closed"] or not poll_state["active"]:
                poll_state["tick_id"] = 0
                return False
            if poll_state["paused"]:
                return True
            poll_state["remaining_sec"] -= 1
            poll_state["elapsed_sec"] += 1
            rem = max(0, int(poll_state["remaining_sec"]))
            # Free-Tier Smart-Backoff: first 30s every 5s (instant QR feedback), then every 10s up to 120s
            step_interval = 5 if poll_state["elapsed_sec"] <= 30 else 10
            if not poll_state["detected"]:
                step2_row.set_subtitle(
                    GLib.markup_escape_text(f"Auto-Check läuft (alle {step_interval} s · noch {rem} s)")
                )
            if rem <= 0:
                poll_state["active"] = False
                poll_state["paused"] = False
                poll_state["tick_id"] = 0
                _set_poll_spinner(False)
                btn_auto_toggle.set_label("Auto-Check (5 s)")
                btn_auto_cancel.set_sensitive(False)
                if not poll_state["detected"]:
                    _set_step_icon(step2_icon, "alarm-symbolic", "tp-step-pending")
                    step2_row.set_subtitle(
                        GLib.markup_escape_text("Zeitlimit (2 Min.) erreicht — bei Bedarf erneut starten")
                    )
                return False
            if poll_state["elapsed_sec"] % step_interval == 0 and not poll_state["detected"]:
                _run_single_poll_async(manual=False)
            return True

        def _on_auto_toggle(_b: Gtk.Button) -> None:
            if poll_state["closed"] or not has_worker:
                return
            if not poll_state["active"]:
                poll_state["active"] = True
                poll_state["paused"] = False
                poll_state["remaining_sec"] = 120
                poll_state["elapsed_sec"] = 0
                btn_auto_toggle.set_label("Pause")
                btn_auto_cancel.set_sensitive(True)
                _set_step_icon(step2_icon, "view-refresh-symbolic", "tp-step-active")
                step2_row.set_subtitle(GLib.markup_escape_text("Auto-Check läuft (alle 5 s · noch 120 s)"))
                _stop_timer()
                poll_state["tick_id"] = GLib.timeout_add_seconds(1, _on_second_tick)
                _run_single_poll_async(manual=False)
            elif not poll_state["paused"]:
                poll_state["paused"] = True
                _set_poll_spinner(False)
                btn_auto_toggle.set_label("Fortsetzen")
                _set_step_icon(step2_icon, "media-playback-pause-symbolic", "tp-step-pending")
                step2_row.set_subtitle(
                    GLib.markup_escape_text(f"Auto-Check pausiert (noch {poll_state['remaining_sec']} s)")
                )
            else:
                poll_state["paused"] = False
                btn_auto_toggle.set_label("Pause")
                _set_step_icon(step2_icon, "view-refresh-symbolic", "tp-step-active")
                cur_iv = 5 if poll_state["elapsed_sec"] <= 30 else 10
                step2_row.set_subtitle(
                    GLib.markup_escape_text(f"Auto-Check läuft (alle {cur_iv} s · noch {poll_state['remaining_sec']} s)")
                )
                _run_single_poll_async(manual=False)

        def _on_auto_cancel(_b: Gtk.Button) -> None:
            _stop_timer()
            poll_state["active"] = False
            poll_state["paused"] = False
            poll_state["remaining_sec"] = 120
            _set_poll_spinner(False)
            btn_auto_toggle.set_label("Auto-Check (5 s)")
            btn_auto_cancel.set_sensitive(False)
            if not poll_state["detected"]:
                _set_step_icon(step2_icon, "process-stop-symbolic", "tp-step-pending")
                step2_row.set_subtitle(GLib.markup_escape_text("Auto-Check abgebrochen — jederzeit manuell prüfbar"))

        def _on_grant_now_clicked(_b: Gtk.Button) -> None:
            if poll_state["closed"] or poll_state["busy"] or not has_worker:
                return
            _stop_timer()
            poll_state["active"] = False
            poll_state["paused"] = False
            poll_state["busy"] = True
            btn_auto_toggle.set_label("Auto-Check (5 s)")
            btn_auto_cancel.set_sensitive(False)
            btn_grant_now.set_sensitive(False)
            btn_grant_now.set_label("Stelle Film-Schlüssel zu…")
            _set_poll_spinner(True)
            step3_row.set_subtitle(GLib.markup_escape_text("Verschlüssele & übertrage Film-Schlüssel (0x02)…"))

            uh_arg = str(poll_state["detected_uh"] or target_user_hash or "").strip()
            did_arg = str(poll_state["detected_did"] or "").strip()

            def _bg_grant() -> None:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                ]
                if uh_arg:
                    argv.extend(["--user-hash", uh_arg])
                if did_arg:
                    argv.extend(["--device-id", did_arg])
                rc, out = self._exec_quiet_host(argv, repo_dir, timeout=40)
                rc2, out2 = self._exec_quiet_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                refreshed: Optional[dict] = None
                if rc2 == 0:
                    try:
                        refreshed = extract_json_object_from_output(out2)
                    except Exception:
                        refreshed = None

                def _done_grant() -> bool:
                    poll_state["busy"] = False
                    if refreshed is not None:
                        self._render_loaded_users_ui(refreshed)
                    if poll_state["closed"]:
                        return False
                    _set_poll_spinner(False)
                    btn_grant_now.set_sensitive(True)
                    if rc == 0:
                        granted_cnt = 0
                        try:
                            granted_cnt = int(extract_json_object_from_output(out).get("granted_devices") or 0)
                        except Exception:
                            pass
                        poll_state["granted"] = True
                        _mark_step1_done()
                        _set_step_icon(step2_icon, "emblem-ok-symbolic", "tp-step-done")
                        _set_step_icon(step3_icon, "emblem-ok-symbolic", "tp-step-done")
                        btn_grant_now.remove_css_class("suggested-action")
                        btn_grant_now.set_label("✓ Film-Schlüssel zugestellt")
                        step3_row.set_subtitle(
                            GLib.markup_escape_text(
                                f"Erfolgreich an {granted_cnt} Gerät(e) zugestellt — bereit zum Streamen!"
                                if granted_cnt > 0
                                else "Alle erkannten Geräte sind bereits mit dem aktuellen Schlüssel versorgt."
                            )
                        )
                        self.show_toast("Film-Schlüssel erfolgreich zugestellt!")
                    else:
                        err_msg = "Noch kein verifiziertes Gerät gefunden — bitte erst QR/Code auf dem Zielgerät öffnen."
                        try:
                            data_err = extract_json_object_from_output(out)
                            if data_err.get("message"):
                                err_msg = str(data_err.get("message"))
                        except Exception:
                            pass
                        btn_grant_now.set_label("Film-Schlüssel jetzt zustellen")
                        step3_row.set_subtitle(GLib.markup_escape_text(err_msg))
                        self.show_toast(err_msg)
                    return False

                GLib.idle_add(_done_grant)

            threading.Thread(target=_bg_grant, daemon=True).start()

        btn_auto_toggle.connect("clicked", _on_auto_toggle)
        btn_check_now.connect("clicked", lambda _b: _run_single_poll_async(manual=True))
        btn_auto_cancel.connect("clicked", _on_auto_cancel)
        btn_grant_now.connect("clicked", _on_grant_now_clicked)

        def _on_dlg_closed(_d: Adw.Dialog) -> None:
            poll_state["closed"] = True
            poll_state["active"] = False
            _stop_timer()

        dlg.connect("closed", _on_dlg_closed)
        if has_worker:
            GLib.timeout_add(
                1000,
                lambda: (_on_auto_toggle(btn_auto_toggle) if (not poll_state["closed"] and not poll_state["active"] and not poll_state["detected"]) else None, False)[1],
            )

        # --- Links & Copy Actions ---
        grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Links & Sicherheits-Code zum Teilen"))
        if pwa_link:
            r_pwa = Adw.ActionRow(
                title=GLib.markup_escape_text("1-Klick-PWA-Link (Browser — 0 Tippen)"),
                subtitle=GLib.markup_escape_text(f"{pwa_link[:58]}…" if len(pwa_link) > 58 else pwa_link),
            )
            b_pwa = Gtk.Button(label="Kopieren", valign=Gtk.Align.CENTER)
            b_pwa.add_css_class("suggested-action")
            b_pwa.connect(
                "clicked",
                lambda _b: (self._copy_text_to_clipboard(pwa_link, "1-Klick-PWA-Link kopiert!"), _mark_step1_done()),
            )
            r_pwa.add_suffix(b_pwa)
            grp.add(r_pwa)

        r_code = Adw.ActionRow(
            title=GLib.markup_escape_text("Sicherheits-Code (TPKEY1 — TMA & Android)"),
            subtitle=GLib.markup_escape_text(f"{tpkey_code[:50]}…" if len(tpkey_code) > 50 else tpkey_code),
        )
        b_code = Gtk.Button(label="Kopieren", valign=Gtk.Align.CENTER)
        b_code.connect(
            "clicked",
            lambda _b: (self._copy_text_to_clipboard(tpkey_code, "Sicherheits-Code (TPKEY1) kopiert!"), _mark_step1_done()),
        )
        r_code.add_suffix(b_code)
        grp.add(r_code)

        if mini_link:
            r_mini = Adw.ActionRow(
                title=GLib.markup_escape_text("Telegram Mini-App-Link (?startapp=)"),
                subtitle=GLib.markup_escape_text(mini_link),
            )
            b_mini = Gtk.Button(label="Kopieren", valign=Gtk.Align.CENTER)
            b_mini.connect(
                "clicked",
                lambda _b: (self._copy_text_to_clipboard(mini_link, "Telegram Mini-App-Link kopiert!"), _mark_step1_done()),
            )
            r_mini.add_suffix(b_mini)
            grp.add(r_mini)

        if bot_link:
            r_bot = Adw.ActionRow(
                title=GLib.markup_escape_text("Telegram Bot-Chat-Link (?start=)"),
                subtitle=GLib.markup_escape_text(bot_link),
            )
            b_bot = Gtk.Button(label="Kopieren", valign=Gtk.Align.CENTER)
            b_bot.connect(
                "clicked",
                lambda _b: (self._copy_text_to_clipboard(bot_link, "Bot-Chat-Link kopiert!"), _mark_step1_done()),
            )
            r_bot.add_suffix(b_bot)
            grp.add(r_bot)

        box.append(grp)

        if rotate_callback is not None:
            b_rot_psk = Gtk.Button(label="Neuen user_psk erzeugen (für Neukopplung)")
            b_rot_psk.add_css_class("destructive-action")

            def _do_rot(_b: Gtk.Button) -> None:
                dlg.close()
                rotate_callback()

            b_rot_psk.connect("clicked", _do_rot)
            box.append(b_rot_psk)

        sc.set_child(box)
        tv.set_content(sc)
        dlg.set_child(tv)
        dlg.present(self)

    def _on_show_last_vip_invite_qr_dialog(self, _btn: Gtk.Button) -> None:
        data = getattr(self, "_last_vip_invite", {}) or {}
        magic_link = str(data.get("magic_link") or "").strip()
        if not magic_link:
            self.show_toast("Bitte zuerst oben eine ★ VIP-Einladung erstellen.")
            return
        self._present_vip_invite_qr_dialog(data)

    def _present_vip_invite_qr_dialog(self, data: Dict[str, str]) -> None:
        magic_link = str(data.get("magic_link") or "").strip()
        copyable_code = str(data.get("copyable_code") or "").strip()
        tma_link = str(data.get("telegram_tma_link") or "").strip()
        bot_link = str(data.get("telegram_bot_link") or "").strip()
        wa_text = str(data.get("whatsapp_share_text") or magic_link).strip()
        tg_text = str(data.get("telegram_share_text") or copyable_code or magic_link).strip()
        vip_name = str(data.get("name") or "").strip()
        inv_id = str(data.get("invite_id") or "").strip()

        dlg = Adw.Dialog(
            title=f"★ VIP-Einladung{f' für {vip_name}' if vip_name else ''} — QR & Kopier-Links",
            content_width=560,
            content_height=640,
        )
        tv = Adw.ToolbarView()
        tv.add_top_bar(Adw.HeaderBar())
        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        hdr = Gtk.Label(xalign=0.0, wrap=True)
        hdr.set_markup(
            f"<b>{GLib.markup_escape_text(f'★ VIP-Einladung für {vip_name}' if vip_name else '★ VIP-Einladung')}</b>"
            + (f"\n<span alpha='70%'>{GLib.markup_escape_text(f'ID: {inv_id}')}</span>" if inv_id else "")
        )
        box.append(hdr)

        if magic_link:
            try:
                qr_mat = encode_qr_matrix(magic_link)
                qr_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0, halign=Gtk.Align.CENTER)
                qr_frame.add_css_class("tp-qr-frame")
                qr_area = Gtk.DrawingArea()
                qr_area.set_content_width(210)
                qr_area.set_content_height(210)
                qr_area.set_halign(Gtk.Align.CENTER)

                def _draw_qr(_area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
                    n = len(qr_mat)
                    quiet = 4
                    side = min(width, height)
                    mod = side / float(n + quiet * 2)
                    ox = (width - side) / 2.0
                    oy = (height - side) / 2.0
                    cr.set_source_rgb(1.0, 1.0, 1.0)
                    cr.rectangle(ox, oy, side, side)
                    cr.fill()
                    cr.set_source_rgb(0.05, 0.05, 0.08)
                    for ri, rbits in enumerate(qr_mat):
                        for ci, dark in enumerate(rbits):
                            if dark:
                                cr.rectangle(ox + (ci + quiet) * mod, oy + (ri + quiet) * mod, mod + 0.35, mod + 0.35)
                    cr.fill()

                qr_area.set_draw_func(_draw_qr)
                qr_frame.append(qr_area)
                box.append(qr_frame)
            except Exception:
                pass

        grp = Adw.PreferencesGroup(title="Einzel-Links &amp; Nachrichtentexte kopieren")
        for row_title, val, toast_msg in (
            ("1-Klick-PWA-/Zauberlink (Browser)", magic_link, "1-Klick-PWA-/Zauberlink kopiert!"),
            ("★ VIP-Zugangscode", copyable_code, "★ VIP-Zugangscode kopiert!"),
            ("Telegram Mini-App-Link", tma_link, "Telegram Mini-App-Link kopiert!"),
            ("Telegram Bot-Chat-Link", bot_link, "Telegram Bot-Chat-Link kopiert!"),
            ("WhatsApp / SMS / Browser-Nachricht", wa_text, "WhatsApp-/SMS-Nachricht kopiert!"),
            ("Telegram-Nachricht (Link + Code)", tg_text, "Telegram-Nachricht kopiert!"),
        ):
            preview = (f"{val[:62]}…" if len(val) > 62 else val) if val else "Nicht verfügbar (Bot-Name in Schritt 2 eintragen)"
            r = Adw.ActionRow(
                title=GLib.markup_escape_text(row_title),
                subtitle=GLib.markup_escape_text(preview.replace("\n", " ")),
            )
            b = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b.add_css_class("flat")
            b.set_sensitive(bool(val))
            b.connect("clicked", lambda _b, v=val, tm=toast_msg: self._copy_text_to_clipboard(v, tm))
            r.add_suffix(b)
            grp.add(r)
        box.append(grp)

        btn_close = Gtk.Button(label="Schließen", halign=Gtk.Align.END)
        btn_close.connect("clicked", lambda _b: dlg.close())
        box.append(btn_close)

        sc.set_child(box)
        tv.set_content(sc)
        dlg.set_child(tv)
        dlg.present(self)

    def _apply_last_vip_invite_to_cockpit(self, data: Dict[str, str]) -> None:
        self._last_vip_invite = dict(data)
        name = str(data.get("name") or "").strip()
        inv_id = str(data.get("invite_id") or "").strip()
        magic = str(data.get("magic_link") or "").strip()
        code = str(data.get("copyable_code") or "").strip()
        tma = str(data.get("telegram_tma_link") or "").strip()
        botl = str(data.get("telegram_bot_link") or "").strip()
        wa_txt = str(data.get("whatsapp_share_text") or "").strip()
        tg_txt = str(data.get("telegram_share_text") or "").strip()

        def _short(s: str, fallback: str) -> str:
            one_line = s.replace("\n", " ").strip()
            if not one_line:
                return fallback
            return f"{one_line[:64]}…" if len(one_line) > 64 else one_line

        if hasattr(self, "vip_last_invite_exp"):
            hdr_sub = f"★ VIP für {name or 'Gast'} ({inv_id}) — alle Links & Code jederzeit kopierbar"
            self.vip_last_invite_exp.set_subtitle(GLib.markup_escape_text(hdr_sub))
            self.vip_last_magic_row.set_subtitle(GLib.markup_escape_text(_short(magic, "Nicht verfügbar")))
            self.vip_last_code_row.set_subtitle(GLib.markup_escape_text(_short(code, "Nicht verfügbar")))
            self.vip_last_tma_row.set_subtitle(
                GLib.markup_escape_text(_short(tma, "Bot-Name in Schritt 2 eintragen für vollen t.me-Link"))
            )
            self.vip_last_bot_row.set_subtitle(
                GLib.markup_escape_text(_short(botl, "Bot-Name in Schritt 2 eintragen für Bot-Chat-Link"))
            )
            self.vip_last_wa_row.set_subtitle(GLib.markup_escape_text(_short(wa_txt, "Nicht verfügbar")))
            self.vip_last_tg_row.set_subtitle(GLib.markup_escape_text(_short(tg_txt, "Nicht verfügbar")))
            self.vip_last_invite_exp.set_expanded(True)

    def _on_admin_show_self_psk(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        raw_admins = [x.strip() for x in self.admin_ids_row.get_text().strip().split(",") if x.strip()]
        first_admin = raw_admins[0] if raw_admins else ""

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "get-user-psk-code",
                "--vault-dir", vault_dir, "--admin-self", "--label", "Du (Admin)",
            ]
            if worker_url:
                argv.extend(["--worker-url", worker_url])
            if first_admin:
                argv.extend(["--tg-id", first_admin])
            rc, out = self._exec_sync_host(argv, repo_dir)
            if rc != 0:
                return False, "Admin-Code konnte nicht erzeugt werden."
            data = extract_json_object_from_output(out)
            code = str(data.get("tpkey_code") or "")
            pwa = str(data.get("pwa_invite_link") or "")
            uh = str(data.get("user_hash") or "")
            GLib.idle_add(
                self._present_tpkey_qr_dialog,
                "Dein Admin-Sicherheits-Code (TPKEY1)",
                code,
                pwa,
                "",
                "",
                None,
                uh,
                "Du (Admin)",
            )
            return True, "Admin-Sicherheits-Code geladen!"

        self._run_background("Admin-Sicherheits-Code laden", task)

    def _on_admin_show_user_psk(self, user_hash: str, label: str, rotate: bool = False) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _exec_fetch() -> None:
            def task() -> Tuple[bool, str]:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "get-user-psk-code",
                    "--vault-dir", vault_dir, "--user-hash", user_hash,
                ]
                if worker_url:
                    argv.extend(["--worker-url", worker_url])
                if label:
                    argv.extend(["--label", label])
                if rotate:
                    argv.append("--rotate")
                rc, out = self._exec_sync_host(argv, repo_dir)
                if rc != 0:
                    return False, "Nutzer-Sicherheits-Code konnte nicht geladen werden."
                data = extract_json_object_from_output(out)
                code = str(data.get("tpkey_code") or "")
                pwa = str(data.get("pwa_invite_link") or "")
                title = f"Sicherheits-Code für {label or user_hash[:12]}"
                GLib.idle_add(
                    self._present_tpkey_qr_dialog,
                    title,
                    code,
                    pwa,
                    "",
                    "",
                    lambda uh=user_hash, lb=label: self._on_admin_show_user_psk(uh, lb, rotate=True),
                    user_hash,
                    label,
                )
                return True, "Sicherheits-Code bereit!"

            self._run_background("Nutzer-Sicherheits-Code laden", task)

        if rotate:
            self._confirm_action(
                "Neuen user_psk für diesen Nutzer erzeugen?",
                "Der Nutzer muss sein Erstgerät danach mit dem neuen Sicherheits-Code neu koppeln (bisherige Alt-Geräte erst widerrufen).",
                "Ja, neuen PSK erzeugen",
                _exec_fetch,
            )
        else:
            _exec_fetch()

    def _confirm_revoke_with_limit(
        self,
        heading: str,
        detail_text: str,
        who_txt: str,
        used_30d: int,
        max_30d: int,
        confirm_label: str,
        on_confirm: Callable[[], None],
    ) -> None:
        """Shows a clean Adw.AlertDialog with the 30-day revocation limit before any revocation."""
        dlg = Adw.AlertDialog(heading=heading, body="")
        dlg.set_body_use_markup(True)
        remaining = max(0, max_30d - used_30d)
        limit_str = f"{used_30d} von {max_30d} Selbst-Widerrufen verbraucht"
        if used_30d >= max_30d:
            limit_note = "Limit erreicht: Der Nutzer kann erst nach Ablauf des 30-Tage-Fensters wieder selbst ein Gerät tauschen."
        elif used_30d + 1 >= max_30d:
            limit_note = f"Nach diesem Widerruf ist das 30-Tage-Limit ausgeschöpft (aktuell noch {remaining} frei)."
        else:
            limit_note = f"Aktuell noch {remaining} von {max_30d} im 30-Tage-Fenster verfügbar."
        body_markup = (
            f"{GLib.markup_escape_text(detail_text)}\n\n"
            f"<b>{GLib.markup_escape_text(f'30-Tage-Revocation-Limit ({who_txt}):')}</b>\n"
            f"<b>{GLib.markup_escape_text(limit_str)}</b>\n"
            f"{GLib.markup_escape_text(limit_note)}"
        )
        dlg.set_body(body_markup)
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

    def _lookup_cached_user_revocations_30d(self, user_hash: str) -> Tuple[int, int]:
        if user_hash and isinstance(self._last_directory_data, dict):
            for u in self._last_directory_data.get("users") or []:
                if isinstance(u, dict) and str(u.get("user_hash") or "") == user_hash:
                    return count_user_revocations_30d(u)
        return 0, 2

    def _maybe_trigger_admin_autoload(self) -> None:
        if self._adm_auto_loaded or self._adm_auto_loading or self.running_task:
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            return
        if not (Path(vault_dir) / "admin_ed25519_private.key").is_file():
            return
        self._adm_auto_loading = True
        if hasattr(self, "adm_autoload_spinner"):
            self.adm_autoload_spinner.set_visible(True)
            self.adm_autoload_spinner.start()

        def _bg() -> None:
            parsed_obj: Optional[dict] = None
            try:
                rc, out = self._exec_quiet_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                    timeout=25,
                )
                if rc == 0:
                    parsed_obj = extract_json_object_from_output(out)
            except Exception:
                parsed_obj = None

            def _finish() -> bool:
                self._adm_auto_loading = False
                if hasattr(self, "adm_autoload_spinner"):
                    self.adm_autoload_spinner.stop()
                    self.adm_autoload_spinner.set_visible(False)
                if parsed_obj is not None:
                    self._render_loaded_users_ui(parsed_obj)
                return False

            GLib.idle_add(_finish)

        threading.Thread(target=_bg, daemon=True).start()

    def _on_cockpit_search_changed(self, entry: Gtk.SearchEntry) -> None:
        self._adm_search_query = entry.get_text().strip()
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_cockpit_filter_toggled(self, btn: Gtk.ToggleButton, status_key: str) -> None:
        if self._adm_filter_updating:
            return
        if not btn.get_active():
            if self._adm_filter_status == status_key:
                self._adm_filter_updating = True
                btn.set_active(True)
                self._adm_filter_updating = False
            return
        self._adm_filter_updating = True
        self._adm_filter_status = status_key
        for k, other in self.adm_filter_btns.items():
            if k != status_key and other.get_active():
                other.set_active(False)
        self._adm_filter_updating = False
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _reset_cockpit_filters(self) -> None:
        self._adm_filter_updating = True
        self._adm_filter_status = "all"
        self._adm_search_query = ""
        for k, tb in self.adm_filter_btns.items():
            tb.set_active(k == "all")
        self._adm_filter_updating = False
        if hasattr(self, "adm_search_entry"):
            self.adm_search_entry.set_text("")
        if isinstance(self._last_directory_data, dict):
            self._render_loaded_users_ui(self._last_directory_data)

    def _on_admin_edit_nickname(self, user_hash: str, current_label: str, tg_id: str = "") -> None:
        dlg = Adw.AlertDialog(heading="Spitznamen bearbeiten", body="")
        dlg.set_body_use_markup(True)
        id_hint = f"TG-ID {tg_id}" if tg_id else f"Hash {user_hash[:14]}…"
        dlg.set_body(
            f"{GLib.markup_escape_text(f'Lokal gespeicherter Spitzname für {id_hint} (verlässt niemals deinen PC).')}"
        )
        entry = Gtk.Entry()
        entry.set_placeholder_text("z. B. Wohnzimmer TV, Anna, Max…")
        entry.set_text(current_label)
        entry.set_hexpand(True)
        dlg.set_extra_child(entry)
        dlg.add_response("cancel", "Abbrechen")
        dlg.add_response("save", "Speichern")
        dlg.set_response_appearance("save", Adw.ResponseAppearance.SUGGESTED)
        dlg.set_default_response("save")
        dlg.set_close_response("cancel")

        def _commit_save() -> None:
            new_lbl = entry.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()
            ok = upsert_admin_contact_by_hash_0600(
                vault_dir,
                user_hash,
                new_lbl,
                tg_id=tg_id if tg_id else None,
            )
            if not ok:
                self.show_toast("Spitzname konnte lokal nicht gespeichert werden.")
                return
            if isinstance(self._last_directory_data, dict):
                for u_item in self._last_directory_data.get("users") or []:
                    if isinstance(u_item, dict) and str(u_item.get("user_hash") or "") == user_hash:
                        u_item["local_label"] = new_lbl
                self._render_loaded_users_ui(self._last_directory_data)
            self.show_toast(
                f"Spitzname „{new_lbl}“ lokal gespeichert."
                if new_lbl
                else "Spitzname lokal zurückgesetzt."
            )

        def _on_resp(_d: Adw.AlertDialog, resp: str) -> None:
            if resp == "save":
                _commit_save()

        entry.connect("activate", lambda _e: (dlg.close(), _commit_save()))
        dlg.connect("response", _on_resp)
        dlg.present(self)

    def _render_loaded_users_ui(self, parsed: dict) -> bool:
        is_fresh_data = parsed is not self._last_directory_data
        self._last_directory_data = parsed
        if is_fresh_data or not self._last_directory_loaded_clock:
            self._last_directory_loaded_clock = time.strftime("%H:%M")
        self._adm_auto_loaded = True
        try:
            self._last_directory_raw_json = json.dumps(parsed, indent=2, ensure_ascii=False)
        except Exception:
            self._last_directory_raw_json = "{}"
        self.adm_raw_json_buffer.set_text(self._last_directory_raw_json)
        self.adm_tech_details_exp.set_subtitle(
            GLib.markup_escape_text(
                f"Rohes Verzeichnis-JSON ({len(self._last_directory_raw_json):,} Zeichen · eingeklappt)".replace(",", ".")
            )
        )
        self.adm_tech_details_exp.set_expanded(False)

        for old_grp in self._adm_cockpit_groups:
            self.adm_cockpit_box.remove(old_grp)
        self._adm_cockpit_groups.clear()

        users = parsed.get("users") or []
        devs = parsed.get("devices") or []
        kv = parsed.get("current_key_version", 1)
        newly_bound = parsed.get("newly_bound_users") or []
        with_key = sum(1 for d in devs if d.get("has_current_key_envelope"))
        ready_cnt = sum(1 for d in devs if d.get("ready_for_key_grant"))
        active_users = sum(1 for u in users if u.get("status") == "active")
        blocked_users = len(users) - active_users

        # Update filter chip counters across all user devices (active + revoked)
        all_user_devs = [
            d
            for u in users
            if isinstance(u, dict)
            for d in (u.get("devices") or [])
            if isinstance(d, dict)
        ]
        waiting_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "waiting")
        active_dev_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "active")
        revoked_dev_cnt = sum(1 for d in all_user_devs if device_status_bucket(d) == "revoked")
        ready_waiting_cnt = sum(
            1
            for d in all_user_devs
            if device_status_bucket(d) == "waiting" and bool(d.get("ready_for_key_grant"))
        )
        if hasattr(self, "adm_filter_btns"):
            self.adm_filter_btns["all"].set_label(f"Alle ({len(all_user_devs)})")
            self.adm_filter_btns["waiting"].set_label(f"Wartet ({waiting_cnt})")
            self.adm_filter_btns["active"].set_label(f"Aktiv ({active_dev_cnt})")
            self.adm_filter_btns["revoked"].set_label(f"Widerrufen ({revoked_dev_cnt})")
        if hasattr(self, "adm_grant_waiting_btn"):
            self.adm_grant_waiting_btn.set_visible(ready_waiting_cnt > 0)
            self.adm_grant_waiting_btn.set_label(
                f"Alle {ready_waiting_cnt} Wartenden versorgen"
                if ready_waiting_cnt > 1
                else "Wartendes Gerät versorgen"
            )

        bound_hint = f" · 🎉 {len(newly_bound)} Einladung(en) neu zugeordnet!" if newly_bound else ""
        clock_hint = f" · Stand: {self._last_directory_loaded_clock}" if self._last_directory_loaded_clock else ""
        self.adm_devices_row.set_subtitle(
            GLib.markup_escape_text(
                f"✅ {active_users} aktiv, {blocked_users} gesperrt/Quarantäne · {len(devs)} aktive Geräte ({ready_cnt} PSK-bereit, {with_key} mit Key v{kv}){bound_hint}{clock_hint}"
            )
        )
        self._refresh_start_live_ampel()

        role_badge = {"admin": "Admin", "trusted": "Vertrauenswürdig", "member": "Mitglied"}
        status_badge = {
            "active": "Aktiv",
            "revoked": "Gesperrt",
            "shadow_quarantine": "Quarantäne",
        }

        vault_dir = self.vault_dir_row.get_text().strip()
        contacts = load_admin_contacts_0600(vault_dir)
        raw_admin_ids = self.admin_ids_row.get_text().strip()
        if raw_admin_ids:
            for aid in [x.strip() for x in raw_admin_ids.split(",") if x.strip()]:
                auh = compute_user_hash_local(vault_dir, aid)
                if auh and auh not in contacts:
                    contacts[auh] = {"tg_id": aid, "label": "Du (Admin)"}

        if not users:
            empty_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Geladene Nutzer & Geräte"))
            empty_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Nutzer gefunden"),
                subtitle=GLib.markup_escape_text("Erstelle oben eine 1-Klick-Einladung oder trage eine Telegram-ID ein."),
            )
            empty_row.add_prefix(Gtk.Image.new_from_icon_name("system-users-symbolic"))
            empty_grp.add(empty_row)
            self.adm_cockpit_box.append(empty_grp)
            self._adm_cockpit_groups.append(empty_grp)
            return False

        filtered_entries = filter_cockpit_users_and_devices(
            users,
            contacts,
            status_filter=self._adm_filter_status,
            query=self._adm_search_query,
        )
        if not filtered_entries:
            no_match_grp = Adw.PreferencesGroup(title=GLib.markup_escape_text("Keine Treffer im Cockpit"))
            filter_names = {
                "all": "Alle",
                "waiting": "Wartet auf Schlüssel",
                "active": "Aktiv",
                "revoked": "Widerrufen",
            }
            cur_f = filter_names.get(self._adm_filter_status, self._adm_filter_status)
            q_hint = f" · Suche: „{self._adm_search_query}“" if self._adm_search_query else ""
            no_match_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine passenden Nutzer oder Geräte gefunden"),
                subtitle=GLib.markup_escape_text(f"Aktiver Filter: {cur_f}{q_hint}"),
            )
            no_match_row.add_prefix(Gtk.Image.new_from_icon_name("edit-find-symbolic"))
            b_reset = Gtk.Button(label="Filter zurücksetzen", valign=Gtk.Align.CENTER)
            b_reset.add_css_class("suggested-action")
            b_reset.connect("clicked", lambda _b: self._reset_cockpit_filters())
            no_match_row.add_suffix(b_reset)
            no_match_grp.add(no_match_row)
            self.adm_cockpit_box.append(no_match_grp)
            self._adm_cockpit_groups.append(no_match_grp)
            return False

        for u, visible_devs in filtered_entries:
            uh = str(u.get("user_hash") or "")
            u_role = str(u.get("role") or "member")
            u_status = str(u.get("status") or "active")
            role_lbl = role_badge.get(u_role, u_role)
            st_lbl = status_badge.get(u_status, u_status)
            contact = contacts.get(uh) or {}
            local_lbl = str(contact.get("label") or u.get("local_label") or "").strip()
            tg_id_str = str(contact.get("tg_id") or "").strip()
            if local_lbl and tg_id_str:
                who_txt = f"{local_lbl} (TG-ID: {tg_id_str})"
            elif local_lbl:
                who_txt = f"{local_lbl} ({uh[:10]}…)"
            elif tg_id_str:
                who_txt = f"TG-ID: {tg_id_str}"
            else:
                who_txt = f"Hash: {uh[:14]}…"

            has_psk = bool(u.get("has_user_psk"))
            psk_ver = bool(u.get("psk_verified"))
            if psk_ver:
                psk_txt = "PSK verifiziert"
            elif has_psk:
                psk_txt = "PSK lokal hinterlegt"
            else:
                psk_txt = "Kein user_psk im Tresor"

            used_30d, max_30d = count_user_revocations_30d(u)
            all_u_devs = u.get("devices") or []
            active_u_devs = [d for d in all_u_devs if not d.get("is_revoked")]
            u_desc = f"{st_lbl} · {psk_txt} · {len(active_u_devs)} aktiv · {used_30d} von {max_30d} Selbst-Widerrufen verbraucht"

            u_grp = Adw.PreferencesGroup(
                title=GLib.markup_escape_text(f"{who_txt} ({role_lbl})"),
                description=GLib.markup_escape_text(u_desc),
            )

            # User-level calm GNOME HIG header suffix: ★ VIP badge + Code/QR (+ Entsperren if blocked) + compact "⋯" MenuButton
            u_hdr_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=4, valign=Gtk.Align.CENTER)

            is_vip_user = bool(u.get("is_vip")) or (
                u_status == "active" and any(bool(d.get("has_current_key_envelope")) for d in active_u_devs)
            )
            if is_vip_user and u_status == "active":
                vip_pill = Gtk.Label(label="★ VIP", valign=Gtk.Align.CENTER)
                vip_pill.add_css_class("tp-pill")
                vip_pill.add_css_class("tp-pill-vip")
                u_hdr_box.append(vip_pill)

            b_qr_u = Gtk.Button(label="Code/QR")
            b_qr_u.add_css_class("flat")
            b_qr_u.set_tooltip_text("Persönlichen TPKEY1-Code, QR & Live-Assistent öffnen")
            b_qr_u.connect("clicked", lambda _b, h=uh, lb=local_lbl or who_txt: self._on_admin_show_user_psk(h, lb))
            u_hdr_box.append(b_qr_u)

            if u_status != "active":
                b_unban = Gtk.Button(label="Entsperren")
                b_unban.add_css_class("suggested-action")
                b_unban.set_tooltip_text("Nutzer wieder aktivieren (Status = active)")
                b_unban.connect(
                    "clicked",
                    lambda _b, h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                        h, r, "active", w, u30, m30
                    ),
                )
                u_hdr_box.append(b_unban)

            u_menu_btn = Gtk.MenuButton()
            u_menu_btn.set_icon_name("view-more-symbolic")
            u_menu_btn.add_css_class("flat")
            u_menu_btn.set_tooltip_text("Weitere Nutzer-Aktionen (Spitzname, Hash, Sperren)")
            u_pop = Gtk.Popover()
            u_pop_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=2)
            u_pop_box.add_css_class("tp-popover-menu")

            def _make_menu_item(icon_name: str, text: str, cb: Callable[[], None], danger: bool = False) -> Gtk.Button:
                btn_m = Gtk.Button()
                btn_m.add_css_class("flat")
                row_m = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
                ic_m = Gtk.Image.new_from_icon_name(icon_name)
                lb_m = Gtk.Label(xalign=0.0)
                lb_m.set_markup(GLib.markup_escape_text(text))
                if danger:
                    ic_m.add_css_class("tp-danger-text")
                    lb_m.add_css_class("tp-danger-text")
                row_m.append(ic_m)
                row_m.append(lb_m)
                btn_m.set_child(row_m)

                def _on_click(_b: Gtk.Button) -> None:
                    u_pop.popdown()
                    cb()

                btn_m.connect("clicked", _on_click)
                return btn_m

            u_pop_box.append(
                _make_menu_item(
                    "document-edit-symbolic",
                    "Spitzname bearbeiten…",
                    lambda h=uh, lbl=local_lbl, tid=tg_id_str: self._on_admin_edit_nickname(h, lbl, tid),
                )
            )
            u_pop_box.append(
                _make_menu_item(
                    "edit-copy-symbolic",
                    "user_hash kopieren",
                    lambda h=uh: self._copy_text_to_clipboard(h, "user_hash kopiert."),
                )
            )
            if u_status == "active":
                u_pop_box.append(Gtk.Separator(orientation=Gtk.Orientation.HORIZONTAL))
                u_pop_box.append(
                    _make_menu_item(
                        "action-unavailable-symbolic",
                        "Nutzer sperren…",
                        lambda h=uh, r=u_role, w=who_txt, u30=used_30d, m30=max_30d: self._on_admin_toggle_user_status(
                            h, r, "revoked", w, u30, m30
                        ),
                        danger=True,
                    )
                )
            u_pop.set_child(u_pop_box)
            u_menu_btn.set_popover(u_pop)
            u_hdr_box.append(u_menu_btn)

            u_grp.set_header_suffix(u_hdr_box)

            def _build_device_card_row(dev: dict) -> Adw.ActionRow:
                did = str(dev.get("device_id") or "")
                plat_icon, plat_lbl = platform_icon_and_label(str(dev.get("platform") or ""))
                d_name = str(dev.get("device_name") or did or "Unbenanntes Gerät")
                is_rev = bool(dev.get("is_revoked"))
                seen_str = format_relative_last_seen(int(dev.get("last_seen_at") or 0))
                pill_txt, pill_cls = device_status_pill_info(dev)

                if is_rev:
                    rev_str = format_relative_last_seen(int(dev.get("revoked_at") or 0))
                    detail_hint = f"Widerrufen: {rev_str}"
                else:
                    issue = str(dev.get("verification_issue") or "")
                    if dev.get("has_current_key_envelope") and not issue:
                        detail_hint = f"Key v{kv} · {'MAC verifiziert' if dev.get('reg_mac_verified') else 'Sig OK'}"
                    elif issue == "MISSING_USER_PSK":
                        detail_hint = "user_psk fehlt — über Code/QR koppeln"
                    elif issue == "REG_MAC_MISMATCH":
                        detail_hint = "Falscher PSK — widerrufen & neu koppeln"
                    elif issue == "INVALID_TP_ENC_BIND_SIG":
                        detail_hint = "Ungültige Gerätesignatur"
                    elif issue:
                        detail_hint = issue
                    else:
                        detail_hint = f"Bereit für Key v{kv}"

                d_row = Adw.ActionRow(
                    title=GLib.markup_escape_text(d_name),
                    subtitle=GLib.markup_escape_text(f"{plat_lbl} · Zuletzt aktiv: {seen_str} · {detail_hint}"),
                )
                p_img = Gtk.Image.new_from_icon_name(plat_icon)
                p_img.set_tooltip_text(plat_lbl)
                d_row.add_prefix(p_img)

                suffix_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                suffix_box.append(self._make_status_pill(pill_txt, pill_cls))

                if not is_rev:
                    if u_status == "active":
                        b_send_key = Gtk.Button(label="Schlüssel senden")
                        if pill_txt == "Wartet auf Schlüssel" and bool(dev.get("ready_for_key_grant")):
                            b_send_key.add_css_class("suggested-action")
                        else:
                            b_send_key.add_css_class("flat")
                        b_send_key.set_tooltip_text(
                            f"Film-Schlüssel (Key v{kv}) mit 1 Klick gezielt an „{d_name}“ senden"
                        )
                        b_send_key.connect(
                            "clicked",
                            lambda _b, h=uh, dev_id=did, dn=d_name, w=who_txt: self._on_admin_grant_device(
                                h, dev_id, dn, w
                            ),
                        )
                        suffix_box.append(b_send_key)

                    b_rev_dev = Gtk.Button(label="Widerrufen")
                    b_rev_dev.add_css_class("flat")
                    b_rev_dev.add_css_class("tp-danger-text")
                    b_rev_dev.set_tooltip_text(
                        "Nur dieses Gerät dauerhaft widerrufen & seine Schlüsselhüllen löschen"
                    )
                    b_rev_dev.connect(
                        "clicked",
                        lambda _b, h=uh, dev_id=did, dn=d_name, u30=used_30d, m30=max_30d, w=who_txt: self._on_admin_revoke_single_device(
                            h, dev_id, dn, u30, m30, w
                        ),
                    )
                    suffix_box.append(b_rev_dev)

                d_row.add_suffix(suffix_box)
                return d_row

            if not visible_devs:
                no_dev_row = Adw.ActionRow(
                    title=GLib.markup_escape_text("Noch keine Geräte gekoppelt"),
                    subtitle=GLib.markup_escape_text(
                        "Gerät ohne PSK erscheint erst nach Kopplung: Rechts „Code/QR“ (TPKEY1) senden — oder am PC/Handy/TV einen 6-Ziffern-Code erzeugen und oben freigeben."
                    ),
                )
                no_dev_row.add_prefix(Gtk.Image.new_from_icon_name("dialog-information-symbolic"))
                u_grp.add(no_dev_row)
            else:
                active_visible = [d for d in visible_devs if not d.get("is_revoked")]
                revoked_visible = [d for d in visible_devs if d.get("is_revoked")]
                for d in active_visible:
                    u_grp.add(_build_device_card_row(d))

                if revoked_visible:
                    if self._adm_filter_status == "all" and not self._adm_search_query:
                        rev_title = (
                            "1 widerrufenes Gerät"
                            if len(revoked_visible) == 1
                            else f"{len(revoked_visible)} widerrufene Geräte"
                        )
                        rev_exp = Adw.ExpanderRow(
                            title=GLib.markup_escape_text(rev_title),
                            subtitle=GLib.markup_escape_text("Aufklappen, um ältere widerrufene Geräte anzuzeigen"),
                        )
                        rev_exp.add_prefix(Gtk.Image.new_from_icon_name("action-unavailable-symbolic"))
                        rev_exp.set_expanded(False)
                        for rd in revoked_visible:
                            rev_exp.add_row(_build_device_card_row(rd))
                        u_grp.add(rev_exp)
                    else:
                        for rd in revoked_visible:
                            u_grp.add(_build_device_card_row(rd))

            self.adm_cockpit_box.append(u_grp)
            self._adm_cockpit_groups.append(u_grp)

        return False

    def _copy_text_to_clipboard(self, text: str, toast_msg: str) -> None:
        d = Gdk.Display.get_default()
        if d:
            d.get_clipboard().set(text)
            self.show_toast(toast_msg)

    def _reload_devices_sync_and_render(self, repo_dir: str, worker_url: str, vault_dir: str) -> Optional[dict]:
        rc, out = self._exec_sync_host(
            ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
            repo_dir,
        )
        if rc != 0:
            return None
        parsed = extract_json_object_from_output(out)
        GLib.idle_add(self._render_loaded_users_ui, parsed)
        return parsed

    def _on_admin_list_devices(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            parsed = self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if parsed is None:
                return False, "Abfrage fehlgeschlagen."
            newly = len(parsed.get("newly_bound_users") or [])
            extra = f" ({newly} Einladung(en) automatisch verifiziert!)" if newly else ""
            return True, f"{len(parsed.get('users') or [])} Nutzer & {len(parsed.get('devices') or [])} aktive Geräte geladen!{extra}"

        self._run_background("Alle Nutzer & Geräte laden", task)

    def _on_admin_toggle_user_status(
        self,
        user_hash: str,
        role: str,
        target_status: str,
        who_txt: str,
        used_30d: Optional[int] = None,
        max_30d: Optional[int] = None,
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--user-hash", user_hash, "--role", role, "--status", target_status,
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Status-Änderung fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"{who_txt} ist jetzt {target_status}!"

            self._run_background(f"Nutzerstatus auf {target_status} setzen", task)

        if target_status == "revoked":
            if used_30d is None or max_30d is None:
                used_30d, max_30d = self._lookup_cached_user_revocations_30d(user_hash)
            self._confirm_revoke_with_limit(
                f"{who_txt} wirklich sofort sperren?",
                "Alle Geräte dieses Nutzers werden dauerhaft widerrufen und sämtliche Schlüssel-Hüllen auf dem Server gelöscht.",
                who_txt,
                int(used_30d),
                int(max_30d),
                "Ja, sofort sperren",
                _do,
            )
        else:
            _do()

    def _on_admin_revoke_single_device(
        self,
        user_hash: str,
        device_id: str,
        device_name: str,
        used_30d: Optional[int] = None,
        max_30d: Optional[int] = None,
        who_txt: str = "",
    ) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        if used_30d is None or max_30d is None:
            used_30d, max_30d = self._lookup_cached_user_revocations_30d(user_hash)
        owner_lbl = who_txt or f"Hash {user_hash[:10]}…"

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-device",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--user-hash", user_hash, "--device-id", device_id,
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Geräte-Widerruf fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"Gerät „{device_name}“ dauerhaft widerrufen!"

            self._run_background(f"Gerät {device_name} widerrufen", task)

        self._confirm_revoke_with_limit(
            f"Gerät „{device_name}“ wirklich widerrufen?",
            f"Das Gerät ({device_id}) wird sofort gesperrt und aus der Schlüsselverteilung entfernt. Der Nutzer selbst bleibt aktiv.",
            owner_lbl,
            int(used_30d),
            int(max_30d),
            "Ja, Gerät widerrufen",
            _do,
        )

    def _on_admin_grant_device(self, user_hash: str, device_id: str, device_name: str, who_txt: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                    "--user-hash", user_hash, "--device-id", device_id,
                ],
                repo_dir,
            )
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if rc != 0:
                try:
                    data_err = extract_json_object_from_output(out)
                    return False, str(data_err.get("message") or f"Schlüssel für „{device_name}“ konnte nicht gesendet werden.")
                except Exception:
                    return False, f"Schlüssel für „{device_name}“ konnte nicht gesendet werden (siehe Details)."
            data = extract_json_object_from_output(out)
            granted = int(data.get("granted_devices") or 0)
            if granted > 0:
                return True, f"Film-Schlüssel direkt an „{device_name}“ ({who_txt}) gesendet!"
            return True, f"„{device_name}“ ist bereits versorgt."

        self._run_background(f"Schlüssel an „{device_name}“ senden", task)

    def _on_admin_grant_user(self, user_hash: str, who_txt: str) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices",
                    "--worker-url", worker_url, "--vault-dir", vault_dir,
                    "--user-hash", user_hash,
                ],
                repo_dir,
            )
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if rc != 0:
                try:
                    data_err = extract_json_object_from_output(out)
                    msg = str(data_err.get("message") or "").strip()
                    if msg:
                        return False, f"{msg} Tipp: Am PC/Handy/TV einen 6-Ziffern-Code erzeugen und oben per Live-Kopplung freigeben."
                except Exception:
                    pass
                return False, f"Schlüssel für {who_txt} konnte nicht verteilt werden (siehe Details)."
            data = extract_json_object_from_output(out)
            granted = int(data.get("granted_devices") or 0)
            skipped_psk = len(data.get("skipped_missing_psk") or [])
            if granted == 0:
                if skipped_psk > 0:
                    return False, f"0 Geräte versorgt ({skipped_psk} ohne PSK) — nutze oben „6-Ziffern-Freigabe-Code“ oder sende rechts „Code/QR“ (TPKEY1)."
                return False, f"Noch kein Gerät für {who_txt} in der Liste (ohne PSK unsichtbar). Nutze oben „6-Ziffern-Freigabe-Code“ oder sende rechts „Code/QR“ (TPKEY1)."
            return True, f"Film-Schlüssel an {granted} Gerät(e) von {who_txt} verteilt!"

        self._run_background(f"Schlüssel an {who_txt} senden", task)

    def _on_admin_upsert_user(self, _btn: Gtk.Button) -> None:
        tg_id = self.adm_tg_id_row.get_text().strip()
        if not tg_id:
            self.show_toast("Bitte zuerst eine Telegram-Benutzer-ID eintragen.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        label = self.adm_tg_label_row.get_text().strip()
        save_admin_contact_0600(vault_dir, tg_id, label)
        r_idx = self.adm_role_row.get_selected()
        s_idx = self.adm_status_row.get_selected()
        role = self.adm_role_codes[r_idx] if 0 <= r_idx < len(self.adm_role_codes) else "member"
        status = self.adm_status_codes[s_idx] if 0 <= s_idx < len(self.adm_status_codes) else "active"

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                "--worker-url", worker_url, "--vault-dir", vault_dir,
                "--tg-id", tg_id, "--role", role, "--status", status,
            ]
            if label:
                argv.extend(["--label", label])
            if status == "active":
                argv.append("--ensure-psk")
            rc, out = self._exec_sync_host(argv, repo_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Speichern fehlgeschlagen.")
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            try:
                data = extract_json_object_from_output(out)
                code = str(data.get("tpkey_code") or "")
                pwa = str(data.get("pwa_invite_link") or "")
                uh = str(data.get("user_hash") or "")
                if code:
                    GLib.idle_add(
                        self._present_tpkey_qr_dialog,
                        f"Sicherheits-Code für {label or tg_id}",
                        code,
                        pwa,
                        "",
                        "",
                        None,
                        uh,
                        label or tg_id,
                    )
            except Exception:
                pass
            return True, f"Nutzer {tg_id} als {role} ({status}) gespeichert!"

        self._run_background(f"Nutzer {tg_id} ({role}/{status}) speichern", task)

    def _on_admin_revoke_user_quick(self, _btn: Gtk.Button) -> None:
        tg_id = self.adm_tg_id_row.get_text().strip()
        if not tg_id:
            self.show_toast("Bitte zuerst die Telegram-Benutzer-ID eintragen, die gesperrt werden soll.")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        uh_local = compute_user_hash_local(vault_dir, tg_id) or ""
        used_30d, max_30d = self._lookup_cached_user_revocations_30d(uh_local)

        def _do_revoke() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "upsert-user",
                        "--worker-url", worker_url, "--vault-dir", vault_dir,
                        "--tg-id", tg_id, "--role", "member", "--status", "revoked",
                    ],
                    repo_dir,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Sperren fehlgeschlagen.")
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                return True, f"Nutzer {tg_id} gesperrt & alle Geräte widerrufen!"

            self._run_background(f"Nutzer {tg_id} sofort sperren", task)

        self._confirm_revoke_with_limit(
            f"Nutzer {tg_id} wirklich sofort sperren?",
            "Alle Geräte dieses Nutzers werden sofort widerrufen und seine Schlüssel-Hüllen auf dem Server gelöscht.",
            f"TG-ID {tg_id}",
            used_30d,
            max_30d,
            "Ja, sofort sperren",
            _do_revoke,
        )

    def _on_admin_grant_all(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "grant-all-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Verteilung fehlgeschlagen (PSK/Signatur fehlt).")
            try:
                data = extract_json_object_from_output(out)
                granted = int(data.get("granted_devices") or 0)
                skipped = (
                    len(data.get("skipped_missing_psk") or [])
                    + len(data.get("skipped_invalid_sig") or [])
                    + len(data.get("skipped_mac_mismatch") or [])
                )
                if skipped > 0:
                    return True, f"Key an {granted} Gerät(e) verteilt ({skipped} übersprungen — siehe Liste/Details)."
                return True, f"Live-App-Key an {granted} verifizierte(s) Gerät(e) verteilt!"
            except Exception:
                return True, "Live-App-Key an alle verifizierten Geräte verteilt!"

        self._run_background("Film-Schlüssel an alle verifizierten Geräte verteilen", task)

    def _on_admin_rotate_key(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do_rotate() -> None:
            self.log_toggle_btn.set_active(True)

            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "rotate-key-version", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if rc != 0:
                    return False, translate_teleport_cli_error(
                        out,
                        "Rotation abgebrochen — prüfe unbestätigte Alt-Geräte in den Details.",
                    )
                return True, "Neuer Schlüssel aktiv! Denk an ein neues Tresor-Backup in Schritt 1."

            self._run_background("2-Phasen-Key-Rotation durchführen", task)

        self._confirm_action(
            "Neuen Film-Schlüssel rotieren?",
            "Es wird eine neue Schlüssel-Version erzeugt und atomar an alle verifizierten aktiven Geräte verteilt. Der alte Schlüssel bleibt als .bak gesichert. Erstelle danach unbedingt ein neues Backup in Schritt 1!",
            "Ja, Schlüssel rotieren",
            _do_rotate,
        )

    def _on_admin_set_webhook(self, _btn: Optional[Gtk.Button] = None) -> None:
        bot_tok = self.bot_token_row.get_text().strip()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        sec_local = load_vault_secrets_0600(vault_dir)
        eff_tok = (bot_tok or sec_local.get("BOT_TOKEN") or sec_local.get("TELEGRAM_BOT_TOKEN") or "").strip()
        env_extra = {"TP_SETUP_BOT_TOKEN": bot_tok} if bot_tok else None

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
                env_extra,
            )
            if rc != 0:
                return False, "Webhook-Aktivierung fehlgeschlagen."
            if eff_tok and worker_url.startswith("https://"):
                self._last_telegram_webhook_result = check_telegram_webhook_live(eff_tok, worker_url, timeout=5.0)
                GLib.idle_add(self._refresh_start_live_ampel)
            return True, "Telegram-Webhook erfolgreich verbunden!"

        self._run_background("Telegram-Webhook aktivieren", task)

    def _render_loaded_channels_ui(self, rows: List[dict]) -> bool:
        for old in self._adm_channel_rows:
            self.adm_channels_list_exp.remove(old)
        self._adm_channel_rows.clear()

        role_lbl_map = {"storage": "Film-Tresor", "airlock": "Eingangs-Schleuse", "admin": "Admin-Log"}
        self.adm_channels_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(rows)} Kanal/Kanäle in der Cloud-Datenbank gespeichert")
        )
        if not rows:
            empty_row = Adw.ActionRow(
                title=GLib.markup_escape_text("Noch keine Kanäle eingetragen"),
                subtitle=GLib.markup_escape_text("Trage oben eine Kanal-ID (-100…) ein und klicke auf „Kanal speichern“."),
            )
            self.adm_channels_list_exp.add_row(empty_row)
            self._adm_channel_rows.append(empty_row)
        else:
            for item in rows:
                cid = str(item.get("channel_id") or "")
                role = str(item.get("role") or "storage")
                zone = str(item.get("zone") or "eu-central")
                active = int(item.get("is_active") or 0) == 1
                health = str(item.get("health_status") or "healthy")
                fails = int(item.get("fail_count") or 0)
                pill_txt, pill_cls = channel_status_pill_info(item)
                h_txt = "Gesund" if health == "healthy" else health
                if fails > 0:
                    h_txt += f" · Fehler: {fails}"

                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"{role_lbl_map.get(role, role)} · {cid}"),
                    subtitle=GLib.markup_escape_text(f"{h_txt} · Zone: {zone}"),
                )
                act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                act_box.append(self._make_status_pill(pill_txt, pill_cls))
                btn_tog = Gtk.Button(label="Pausieren" if active else "Aktivieren")
                btn_tog.add_css_class("flat")
                btn_tog.connect("clicked", lambda _b, ch=cid, nxt=(0 if active else 1): self._on_admin_toggle_channel(ch, nxt))
                btn_del = Gtk.Button(icon_name="user-trash-symbolic")
                btn_del.add_css_class("flat")
                btn_del.set_tooltip_text(f"Kanal {cid} aus der Datenbank entfernen")
                btn_del.connect("clicked", lambda _b, ch=cid: self._on_admin_delete_channel(ch))
                act_box.append(btn_tog)
                act_box.append(btn_del)
                row.add_suffix(act_box)
                self.adm_channels_list_exp.add_row(row)
                self._adm_channel_rows.append(row)

        self.adm_channels_list_exp.set_expanded(True)
        ch_total = len(rows)
        ch_active = sum(1 for item in rows if int(item.get("is_active") or 0) == 1)
        if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
            self._last_d1_stats["ch_total"] = ch_total
            self._last_d1_stats["ch_active"] = ch_active
        else:
            self._last_d1_stats = {
                "status": "ok",
                "catalog_loaded": False,
                "bots_loaded": False,
                "rev": 0,
                "kv": 1,
                "catalog_cnt": 0,
                "sources_cnt": 0,
                "users_cnt": 0,
                "devices_cnt": 0,
                "env_cnt": 0,
                "ch_total": ch_total,
                "ch_active": ch_active,
                "bots_total": 0,
                "bots_active": 0,
                "bots_flood": 0,
                "size_bytes": 0,
            }
        self._refresh_start_live_ampel()
        return False

    def _on_admin_scan_channels_from_file(self, _btn: Gtk.Button) -> None:
        cat_file = self.import_input_row.get_text().strip()
        if not cat_file or not os.path.isfile(cat_file):
            self.show_toast("Bitte zuerst in Schritt 4 deine Katalog-Datei (catalog.ndjson) auswählen.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status("Durchsuche lokale Katalog-Datei nach Telegram-Kanälen…", 0.4)
            found = scan_channel_ids_from_catalog(cat_file)
            if not found:
                return False, "Keine Telegram-Kanal-IDs (-100…) in der Datei gefunden."
            top_cid, top_cnt = found[0]
            all_ids = ",".join(cid for cid, _ in found[:10])
            details = ", ".join(f"{cid} ({cnt:,} Treffer)".replace(",", ".") for cid, cnt in found[:10])
            self.append_log(f"Erkannte Kanäle in {Path(cat_file).name}: {details}")

            def _apply() -> bool:
                self.adm_channel_id_row.set_text(top_cid)
                if not self.storage_channels_row.get_text().strip():
                    self.storage_channels_row.set_text(all_ids)
                if not self.harvest_cache_row.get_text().strip():
                    self.harvest_cache_row.set_text(top_cid)
                self._save_step2_fields_to_vault()
                return False

            GLib.idle_add(_apply)
            return True, f"Gefunden: {top_cid} ({top_cnt:,} Treffer) — oben eingetragen, jetzt einfach „Kanal speichern“ klicken!".replace(",", ".")

        self._run_background("Kanäle aus Katalog-Datei erkennen", task)

    def _on_admin_list_storage_channels(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", "SELECT channel_id, role, zone, is_active, health_status, fail_count FROM storage_channels ORDER BY role, channel_id;"],
                repo_dir,
            )
            if rc != 0 or "[" not in out:
                return False, "Kanäle konnten nicht geladen werden."
            try:
                rows = extract_json_array_from_output(out)[0].get("results") or []
                GLib.idle_add(self._render_loaded_channels_ui, rows)
                return True, f"{len(rows)} gespeicherte Kanäle geladen!"
            except Exception as exc:
                return False, f"Antwort konnte nicht gelesen werden: {exc}"

        self._run_background("Speicher-Kanäle laden", task)

    def _on_admin_toggle_channel(self, ch_id: str, new_active: int) -> None:
        if not re.match(r"^-100\d{5,20}$", ch_id):
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql = f"UPDATE storage_channels SET is_active = {1 if new_active else 0} WHERE channel_id = '{ch_id}';"

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
            if rc != 0:
                return False, "Status konnte nicht geändert werden."
            rc2, out2 = self._exec_sync_host(
                ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", "SELECT channel_id, role, zone, is_active, health_status, fail_count FROM storage_channels ORDER BY role, channel_id;"],
                repo_dir,
            )
            if rc2 == 0 and "[" in out2:
                try:
                    GLib.idle_add(self._render_loaded_channels_ui, extract_json_array_from_output(out2)[0].get("results") or [])
                except Exception:
                    pass
            return True, f"Kanal {ch_id} {'aktiviert' if new_active else 'pausiert'}!"

        self._run_background(f"Kanal {ch_id} umschalten", task)

    def _on_admin_delete_channel(self, ch_id: str) -> None:
        if not re.match(r"^-100\d{5,20}$", ch_id):
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()

        def _do_del() -> None:
            sql = f"DELETE FROM storage_channels WHERE channel_id = '{ch_id}';"

            def task() -> Tuple[bool, str]:
                rc, _ = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
                if rc != 0:
                    return False, "Kanal konnte nicht gelöscht werden."
                rc2, out2 = self._exec_sync_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", "SELECT channel_id, role, zone, is_active, health_status, fail_count FROM storage_channels ORDER BY role, channel_id;"],
                    repo_dir,
                )
                if rc2 == 0 and "[" in out2:
                    try:
                        GLib.idle_add(self._render_loaded_channels_ui, extract_json_array_from_output(out2)[0].get("results") or [])
                    except Exception:
                        pass
                return True, f"Kanal {ch_id} aus der Datenbank entfernt!"

            self._run_background(f"Kanal {ch_id} entfernen", task)

        self._confirm_action(
            f"Kanal {ch_id} wirklich entfernen?",
            "Der Kanal wird nur aus der TelePort-Datenbank entfernt (dein Telegram-Kanal selbst bleibt natürlich erhalten).",
            "Ja, entfernen",
            _do_del,
        )

    def _on_admin_add_storage_channel(self, _btn: Gtk.Button) -> None:
        raw_ch_id = self.adm_channel_id_row.get_text().strip()
        ch_id = normalize_telegram_channel_id(raw_ch_id) or ""
        if not re.match(r"^-100\d{5,20}$", ch_id):
            self.show_toast("Bitte eine gültige Kanal-ID eingeben (beginnt mit -100… oder positive Kanal-ID).")
            return
        if ch_id != raw_ch_id:
            self.adm_channel_id_row.set_text(ch_id)
        c_idx = self.adm_channel_role_row.get_selected()
        role = self.adm_channel_role_codes[c_idx] if 0 <= c_idx < len(self.adm_channel_role_codes) else "storage"
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql, _ = build_storage_channels_upsert_sql([ch_id], role=role, zone="eu-central")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", sql], repo_dir)
            if rc != 0:
                return False, "Speichern fehlgeschlagen."
            rc2, out2 = self._exec_quiet_host(
                [
                    "npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command",
                    "SELECT channel_id, role, zone, is_active, health_status, fail_count FROM storage_channels ORDER BY role, channel_id;",
                ],
                repo_dir,
                timeout=20,
            )
            if rc2 == 0 and "[" in out2:
                try:
                    GLib.idle_add(self._render_loaded_channels_ui, extract_json_array_from_output(out2)[0].get("results") or [])
                except Exception:
                    pass
            return True, f"Kanal {ch_id} als „{role}“ gespeichert!"

        self._run_background(f"Kanal {ch_id} ({role}) speichern", task)

    def _on_capture_live_logs(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            self.append_log("Zeichne 15 Sekunden Live-Logs vom Cloudflare-Server auf (rufe jetzt deine App/Bot auf)…")
            rc, _ = self._exec_sync_host(
                ["timeout", "15", "npx", "-y", "wrangler", "tail", "--format=pretty"],
                repo_dir,
            )
            # timeout exits with 124 after 15 seconds — that is expected success!
            if rc in (0, 124):
                return True, "15 Sekunden Live-Logs aufgezeichnet (siehe Details unten)."
            return False, "Live-Log-Aufzeichnung fehlgeschlagen (Cloudflare-Login prüfen)."

        self._run_background("Live-Server-Log (15s) aufzeichnen", task)

    def _on_reset_delta_state(self, _btn: Gtk.Button) -> None:
        state_file = Path(self.cfg["state_file"])
        if state_file.is_file():
            state_file.unlink()
        self._refresh_autofill_status()
        self.show_toast("Zurückgesetzt — nächster Upload überträgt alle Einträge.")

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

    def _register_systemd_upload_timer(self, target_ms: int, bypass_quota_cap: bool) -> bool:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        input_file = self.import_input_row.get_text().strip()
        ak = self.app_key_file_row.get_text().strip()
        chunks_dir = self.chunks_dir_row.get_text().strip()
        backup_dir = self.backup_dir_row.get_text().strip()
        state_file = self.cfg.get("state_file", "")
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
        if not self.delta_mode_switch.get_active():
            argv.append("--no-delta")
        if getattr(self, "pack_seasons_switch", None) and not self.pack_seasons_switch.get_active():
            argv.append("--no-pack-seasons")
        if getattr(self, "prune_missing_switch", None) and self.prune_missing_switch.get_active():
            argv.append("--prune-missing")
        if self.map_invalid_ids_switch.get_active():
            argv.append("--map-invalid-ids")
        if (not bypass_quota_cap) and getattr(self, "d1_quota_guard_switch", None) and self.d1_quota_guard_switch.get_active():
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

        # Register persistent systemd --user timer on host so upload runs even if Flatpak is closed!
        def _reg_bg() -> None:
            ok = self._register_systemd_upload_timer(target_ms, bypass_quota_cap)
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
        rb_std = Gtk.CheckButton(label="Direkt hochladen (Delta + Staffel-Packing + 85k-Puffer)")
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
            self.pack_seasons_switch.set_active(True)
            self.prune_missing_switch.set_active(False)

            if rb_master.get_active():
                mode = "snap" if rb_snap.get_active() else ("midnight" if rb_mid.get_active() else "direct")
                self._run_clean_master_catalog_reset_and_upload(mode)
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
            tmp = Path(str(p) + ".tmp")
            tmp.write_text(json.dumps(state, indent=2) + "\n", encoding="utf-8")
            os.chmod(tmp, 0o600)
            os.replace(tmp, p)
            os.chmod(p, 0o600)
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
        # Never log secret material
        if any(tok in text for tok in ("admin_ed25519_private", "live_app_key", "user_psk", "escrow_x25519_private")):
            return
        def _do() -> bool:
            end_it = self.r2_snap_log_buf.get_end_iter()
            self.r2_snap_log_buf.insert(end_it, text + "\n")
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

            def _align_empty_d1_meta_to_snap_rev() -> None:
                if d1_head != 0 or not db_name:
                    return
                bump_sql = (
                    "INSERT INTO system_meta (id, catalog_revision_id, current_key_version, min_supported_key_version, updated_at) "
                    "VALUES (1, 1, 1, 1, strftime('%s','now') * 1000) "
                    "ON CONFLICT(id) DO UPDATE SET catalog_revision_id = MAX(catalog_revision_id, 1)"
                )
                self._exec_quiet_host(
                    ["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--command", bump_sql],
                    repo_dir,
                    timeout=20,
                )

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
                _align_empty_d1_meta_to_snap_rev()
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
            _align_empty_d1_meta_to_snap_rev()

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

    # =========================================================================
    # K4: 1-Click VIP Key Cockpit Handlers (VIP Invites, 6-Digit Live Pairing, Club Cards, Keyring Rotation)
    # =========================================================================

    def _open_file_in_browser(self, file_path: str) -> None:
        try:
            uri = Path(file_path).resolve().as_uri()
            launcher = Gtk.UriLauncher.new(uri)
            launcher.launch(self, None, None)
        except Exception:
            try:
                subprocess.Popen(["xdg-open", str(Path(file_path).resolve())])
            except Exception:
                pass

    def _on_open_create_vip_invite_dialog(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Schritt 2 (Cloudflare Worker-URL) einrichten.")
            return

        dlg = Adw.Dialog(title="Neue ★ VIP-Einladung erstellen", content_width=600, content_height=680)
        tb = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        tb.add_top_bar(hb)

        sc = Gtk.ScrolledWindow()
        sc.set_policy(Gtk.PolicyType.NEVER, Gtk.PolicyType.AUTOMATIC)
        root_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=14)
        root_box.set_margin_top(14)
        root_box.set_margin_bottom(16)
        root_box.set_margin_start(16)
        root_box.set_margin_end(16)

        poll_state: Dict[str, Any] = {"timer_id": None, "invite_id": "", "closed": False, "in_flight": False, "ticks": 0}

        def _stop_poll() -> None:
            poll_state["closed"] = True
            tid = poll_state.get("timer_id")
            if tid:
                try:
                    GLib.source_remove(tid)
                except Exception:
                    pass
                poll_state["timer_id"] = None

        dlg.connect("closed", lambda _d: _stop_poll())

        # --- Phase 1: Formular (Name + optionale Gültigkeit & Gerätestufe) ---
        form_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        grp_form = Adw.PreferencesGroup(
            title="Wen möchtest du einladen?",
            description="Rolle ist fest auf ★ VIP gesetzt. Der Name wird vor dem Speichern verschlüsselt.",
        )
        name_row = Adw.EntryRow(title="Name (Pflichtfeld, z. B. Oma)")
        grp_form.add(name_row)

        role_row = Adw.ActionRow(title="Mitgliedschaft", subtitle="Automatisch mit Turbo-Katalog &amp; Schutzschild")
        vip_badge = Gtk.Label(label="★ VIP", valign=Gtk.Align.CENTER)
        vip_badge.add_css_class("tp-pill")
        vip_badge.add_css_class("tp-pill-vip")
        role_row.add_suffix(vip_badge)
        grp_form.add(role_row)

        exp_hours_row = Adw.SpinRow.new_with_range(1, 168, 1)
        exp_hours_row.set_title("Gültigkeit in Stunden (1–168 Std.)")
        exp_hours_row.set_subtitle("Standard: 72 Stunden — danach verfällt der ungenutzte Einladungslink automatisch")
        exp_hours_row.set_value(72)
        grp_form.add(exp_hours_row)

        exp_adv = Adw.ExpanderRow(
            title="Erweitert",
            subtitle="Standard: Sicheres VIP-Leaf-Gerät (0x01) + Admin-Treuhänder aktiv",
        )
        sw_trusted = Adw.SwitchRow(
            title="Vertrautes Hauptgerät (darf weitere Geräte koppeln)",
            subtitle="Standard AUS — sicherer VIP-Leaf-Modus ohne user_psk",
        )
        sw_trusted.set_active(False)
        exp_adv.add_row(sw_trusted)

        sw_escrow = Adw.SwitchRow(
            title="Admin-Treuhänder (Wiederherstellung bei Verlust)",
            subtitle="Standard AN — X25519-Treuhänder-Schlüssel wird automatisch im Tresor angelegt",
        )
        sw_escrow.set_active(True)
        exp_adv.add_row(sw_escrow)
        grp_form.add(exp_adv)
        form_box.append(grp_form)

        form_status_lbl = Gtk.Label(label="", xalign=0.0, wrap=True)
        form_status_lbl.add_css_class("dim-label")
        form_box.append(form_status_lbl)

        form_btns = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_cancel = Gtk.Button(label="Schließen")
        btn_cancel.connect("clicked", lambda _b: dlg.close())
        btn_create = Gtk.Button(label="★ VIP-Einladung erstellen")
        btn_create.add_css_class("suggested-action")
        form_btns.append(btn_cancel)
        form_btns.append(btn_create)
        form_box.append(form_btns)
        root_box.append(form_box)

        # --- Phase 2: Fertige Freigabe-Karte (WhatsApp, Telegram, Einzel-Links, QR, Live-Status, Not-Aus) ---
        share_box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        share_box.set_visible(False)

        hdr_card = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=10)
        share_title_lbl = Gtk.Label(xalign=0.0, hexpand=True, wrap=True)
        live_status_pill = Gtk.Label(label="Wartet…", valign=Gtk.Align.CENTER)
        live_status_pill.add_css_class("tp-pill")
        live_status_pill.add_css_class("tp-pill-waiting")
        hdr_card.append(share_title_lbl)
        hdr_card.append(live_status_pill)
        share_box.append(hdr_card)

        qr_holder = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=6, halign=Gtk.Align.CENTER)
        share_box.append(qr_holder)

        btn_wa = Gtk.Button(label="Für WhatsApp / SMS / Browser kopieren")
        btn_wa.add_css_class("suggested-action")
        btn_tg = Gtk.Button(label="Für Telegram kopieren")
        btn_panic = Gtk.Button(label="Einladung sofort abbrechen")
        btn_panic.add_css_class("destructive-action")

        share_box.append(btn_wa)
        share_box.append(btn_tg)

        share_payload: Dict[str, str] = {
            "wa": "",
            "tg": "",
            "magic": "",
            "code": "",
            "tma": "",
            "bot": "",
            "invite_id": "",
        }

        grp_copy = Adw.PreferencesGroup(title="Einzel-Links &amp; Code direkt kopieren")

        def _make_dlg_copy_row(title: str, key: str, toast_ok: str) -> Tuple[Adw.ActionRow, Gtk.Button]:
            r = Adw.ActionRow(title=GLib.markup_escape_text(title), subtitle="—")
            b = Gtk.Button(icon_name="edit-copy-symbolic", valign=Gtk.Align.CENTER)
            b.add_css_class("flat")
            b.set_tooltip_text(f"{title} kopieren")
            b.connect(
                "clicked",
                lambda _b, k=key, tm=toast_ok: (
                    self._copy_text_to_clipboard(share_payload.get(k, ""), tm)
                    if share_payload.get(k, "")
                    else self.show_toast("Link nicht verfügbar (ggf. Bot-Name in Schritt 2 eintragen).")
                ),
            )
            r.add_suffix(b)
            grp_copy.add(r)
            return r, b

        dlg_magic_row, dlg_magic_btn = _make_dlg_copy_row(
            "Reiner 1-Klick-PWA-/Zauberlink", "magic", "1-Klick-PWA-/Zauberlink kopiert!"
        )
        dlg_code_row, dlg_code_btn = _make_dlg_copy_row(
            "Reiner ★ VIP-Zugangscode", "code", "★ VIP-Zugangscode kopiert!"
        )
        dlg_tma_row, dlg_tma_btn = _make_dlg_copy_row(
            "Telegram Mini-App-Link", "tma", "Telegram Mini-App-Link kopiert!"
        )
        dlg_bot_row, dlg_bot_btn = _make_dlg_copy_row(
            "Telegram Bot-Chat-Link (Bot-Versand / Start)", "bot", "Telegram Bot-Chat-Link kopiert!"
        )
        share_box.append(grp_copy)

        code_hint_lbl = Gtk.Label(xalign=0.0, wrap=True, selectable=True)
        code_hint_lbl.add_css_class("dim-label")
        code_hint_lbl.add_css_class("caption")
        share_box.append(code_hint_lbl)

        panic_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8)
        panic_bar.append(btn_panic)
        btn_done = Gtk.Button(label="Fertig", hexpand=True, halign=Gtk.Align.END)
        btn_done.connect("clicked", lambda _b: dlg.close())
        panic_bar.append(btn_done)
        share_box.append(panic_bar)
        root_box.append(share_box)

        btn_wa.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(share_payload["wa"], "Zauberlink für WhatsApp / SMS / Browser kopiert!"),
        )
        btn_tg.connect(
            "clicked",
            lambda _b: self._copy_text_to_clipboard(share_payload["tg"], "Telegram-Text + Code kopiert!"),
        )

        def _refresh_vip_list_if_idle() -> None:
            if not self.running_task:
                self._on_vip_list_invites()

        def _on_panic_revoke(_b: Gtk.Button) -> None:
            inv_id = share_payload.get("invite_id", "")
            if not inv_id:
                return
            btn_panic.set_sensitive(False)

            def _rev_worker() -> None:
                rc, _ = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-vip-invite",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                        "--invite-id", inv_id,
                    ],
                    repo_dir,
                    log_output=False,
                )

                def _after() -> bool:
                    _stop_poll()
                    if rc == 0:
                        for c in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
                            live_status_pill.remove_css_class(c)
                        live_status_pill.set_text("Abgebrochen")
                        live_status_pill.add_css_class("tp-pill-revoked")
                        self.show_toast("Einladung sofort abgebrochen und gesperrt!")
                        _refresh_vip_list_if_idle()
                    else:
                        btn_panic.set_sensitive(True)
                        self.show_toast("Abbrechen fehlgeschlagen.")
                    return False

                GLib.idle_add(_after)

            threading.Thread(target=_rev_worker, daemon=True).start()

        btn_panic.connect("clicked", _on_panic_revoke)

        def _poll_invite_status() -> bool:
            if poll_state["closed"] or not poll_state["invite_id"]:
                return False
            if poll_state.get("in_flight"):
                return True
            poll_state["ticks"] = int(poll_state.get("ticks") or 0) + 1
            if poll_state["ticks"] > 225:
                _stop_poll()
                live_status_pill.set_text("Auto-Prüfung pausiert (Link bleibt gültig)")
                return False
            poll_state["in_flight"] = True
            inv_id = str(poll_state["invite_id"])

            def _bg() -> None:
                try:
                    rc, out = self._exec_sync_host(
                        [
                            "npx", "tsx", "scripts/admin-ops.ts", "list-vip-invites",
                            "--worker-url", worker_url,
                            "--vault-dir", vault_dir,
                        ],
                        repo_dir,
                        log_output=False,
                        timeout_sec=25.0,
                    )
                    if rc != 0 or poll_state["closed"]:
                        return
                    parsed = extract_json_object_from_output(out)
                    invites = parsed.get("invites") or []
                    match = next((x for x in invites if isinstance(x, dict) and str(x.get("invite_id")) == inv_id), None)
                    if not match:
                        return
                    st = str(match.get("status") or "pending")

                    def _upd() -> bool:
                        if poll_state["closed"]:
                            return False
                        for c in ("tp-pill-active", "tp-pill-waiting", "tp-pill-revoked", "tp-pill-neutral"):
                            live_status_pill.remove_css_class(c)
                        if st == "completed":
                            live_status_pill.set_text("★ VIP verbunden ✓")
                            live_status_pill.add_css_class("tp-pill-active")
                            btn_panic.set_sensitive(False)
                            _stop_poll()
                            self.show_toast("★ VIP-Einladung erfolgreich eingelöst!")
                            _refresh_vip_list_if_idle()
                        elif st == "claimed_lock":
                            live_status_pill.set_text("Wird gerade eingerichtet…")
                            live_status_pill.add_css_class("tp-pill-waiting")
                        elif st == "revoked":
                            live_status_pill.set_text("Abgebrochen")
                            live_status_pill.add_css_class("tp-pill-revoked")
                            _stop_poll()
                        else:
                            live_status_pill.set_text("Wartet…")
                            live_status_pill.add_css_class("tp-pill-waiting")
                        return False

                    GLib.idle_add(_upd)
                except Exception:
                    pass
                finally:
                    poll_state["in_flight"] = False

            threading.Thread(target=_bg, daemon=True).start()
            return True

        def _on_submit(_b: Gtk.Widget) -> None:
            vip_name = name_row.get_text().strip()
            if not vip_name:
                form_status_lbl.set_markup(
                    f"<span color='#e05d5d'>{GLib.markup_escape_text('Bitte gib zuerst einen Namen ein (z. B. Oma).')}</span>"
                )
                return
            btn_create.set_sensitive(False)
            form_status_lbl.set_text("Verschlüssele ★ VIP-Willkommenspaket…")
            tier = "trusted" if sw_trusted.get_active() else "leaf"
            use_escrow = sw_escrow.get_active()
            exp_hours = max(1, min(168, int(round(exp_hours_row.get_value()))))
            r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
            bot_u = (
                self.bot_username_row.get_text().strip().lstrip("@")
                if hasattr(self, "bot_username_row")
                else str(self.cfg.get("bot_username") or "").strip().lstrip("@")
            )

            def _bg_create() -> None:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "create-vip-invite",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--name", vip_name,
                    "--tier", tier,
                    "--expires-hours", str(exp_hours),
                ]
                if not use_escrow:
                    argv.append("--no-escrow")
                if r2_url.startswith("https://"):
                    argv.extend(["--r2-url", r2_url])
                if bot_u:
                    argv.extend(["--bot-username", bot_u])
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)

                def _finish() -> bool:
                    if rc != 0:
                        btn_create.set_sensitive(True)
                        form_status_lbl.set_markup(
                            f"<span color='#e05d5d'>{GLib.markup_escape_text('Erstellen fehlgeschlagen — prüfe Verbindung & Schlüssel.')}</span>"
                        )
                        return False
                    try:
                        parsed = extract_json_object_from_output(out)
                        if not parsed:
                            raise ValueError("Leere Antwort")
                    except Exception:
                        btn_create.set_sensitive(True)
                        form_status_lbl.set_text("Antwort konnte nicht gelesen werden.")
                        return False

                    inv_id = str(parsed.get("invite_id") or "")
                    magic_link = str(parsed.get("magic_link") or "")
                    copyable_code = str(parsed.get("copyable_code") or "")
                    tma_link = str(parsed.get("telegram_tma_link") or "").strip() or (
                        f"https://t.me/{bot_u}/app" if bot_u else ""
                    )
                    bot_link = str(parsed.get("telegram_bot_link") or "").strip() or (
                        f"https://t.me/{bot_u}" if bot_u else ""
                    )
                    wa_text = str(parsed.get("whatsapp_share_text") or magic_link)
                    tg_text = str(parsed.get("telegram_share_text") or copyable_code or magic_link)

                    share_payload["wa"] = wa_text
                    share_payload["tg"] = tg_text
                    share_payload["magic"] = magic_link
                    share_payload["code"] = copyable_code
                    share_payload["tma"] = tma_link
                    share_payload["bot"] = bot_link
                    share_payload["invite_id"] = inv_id
                    poll_state["invite_id"] = inv_id

                    def _short_sub(v: str, empty_hint: str) -> str:
                        if not v:
                            return empty_hint
                        return f"{v[:62]}…" if len(v) > 62 else v

                    dlg_magic_row.set_subtitle(GLib.markup_escape_text(_short_sub(magic_link, "Nicht verfügbar")))
                    dlg_magic_btn.set_sensitive(bool(magic_link))
                    dlg_code_row.set_subtitle(GLib.markup_escape_text(_short_sub(copyable_code, "Nicht verfügbar")))
                    dlg_code_btn.set_sensitive(bool(copyable_code))
                    dlg_tma_row.set_subtitle(
                        GLib.markup_escape_text(_short_sub(tma_link, "Bot-Name in Schritt 2 eintragen"))
                    )
                    dlg_tma_btn.set_sensitive(bool(tma_link))
                    dlg_bot_row.set_subtitle(
                        GLib.markup_escape_text(_short_sub(bot_link, "Bot-Name in Schritt 2 eintragen"))
                    )
                    dlg_bot_btn.set_sensitive(bool(bot_link))

                    share_title_lbl.set_markup(
                        f"<b>{GLib.markup_escape_text(f'★ VIP-Einladung für {vip_name} ist bereit')}</b>"
                    )
                    code_hint_lbl.set_text(
                        f"Einladungs-ID: {inv_id} · Gültig: {exp_hours} Std. · Ersatz-Code: {copyable_code}"
                    )

                    # Dauerhaft im Cockpit für späteres Kopieren / QR hinterlegen
                    self._apply_last_vip_invite_to_cockpit({
                        "invite_id": inv_id,
                        "name": vip_name,
                        "magic_link": magic_link,
                        "copyable_code": copyable_code,
                        "telegram_tma_link": tma_link,
                        "telegram_bot_link": bot_link,
                        "whatsapp_share_text": wa_text,
                        "telegram_share_text": tg_text,
                    })

                    # Render crisp vector QR for magic link
                    child = qr_holder.get_first_child()
                    while child is not None:
                        nxt = child.get_next_sibling()
                        qr_holder.remove(child)
                        child = nxt
                    try:
                        qr_mat = encode_qr_matrix(magic_link)
                        qr_frame = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=0)
                        qr_frame.add_css_class("tp-qr-frame")
                        qr_area = Gtk.DrawingArea()
                        qr_area.set_content_width(196)
                        qr_area.set_content_height(196)
                        qr_area.set_halign(Gtk.Align.CENTER)

                        def _draw_vip_qr(_area: Gtk.DrawingArea, cr, width: int, height: int) -> None:
                            n = len(qr_mat)
                            quiet = 4
                            side = min(width, height)
                            mod = side / float(n + quiet * 2)
                            ox = (width - side) / 2.0
                            oy = (height - side) / 2.0
                            cr.set_source_rgb(1.0, 1.0, 1.0)
                            cr.rectangle(ox, oy, side, side)
                            cr.fill()
                            cr.set_source_rgb(0.05, 0.05, 0.08)
                            for ri, rbits in enumerate(qr_mat):
                                for ci, dark in enumerate(rbits):
                                    if dark:
                                        cr.rectangle(ox + (ci + quiet) * mod, oy + (ri + quiet) * mod, mod + 0.35, mod + 0.35)
                            cr.fill()

                        qr_area.set_draw_func(_draw_vip_qr)
                        qr_frame.append(qr_area)
                        qr_holder.append(qr_frame)
                    except Exception:
                        pass

                    form_box.set_visible(False)
                    share_box.set_visible(True)
                    poll_state["timer_id"] = GLib.timeout_add_seconds(4, _poll_invite_status)
                    _refresh_vip_list_if_idle()
                    return False

                GLib.idle_add(_finish)

            threading.Thread(target=_bg_create, daemon=True).start()

        btn_create.connect("clicked", _on_submit)
        name_row.connect("entry-activated", _on_submit)

        sc.set_child(root_box)
        tb.set_content(sc)
        dlg.set_child(tb)
        dlg.present(self)

    def _on_vip_list_invites(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "list-vip-invites",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "VIP-Einladungen konnten nicht geladen werden."
            try:
                parsed = extract_json_object_from_output(out)
                invites = parsed.get("invites") or []
            except Exception:
                invites = []

            def _render() -> bool:
                for old in self._vip_invites_rows:
                    try:
                        self.vip_invites_exp.remove(old)
                    except Exception:
                        pass
                self._vip_invites_rows.clear()
                if not invites:
                    r_empty = Adw.ActionRow(
                        title=GLib.markup_escape_text("Keine ★ VIP-Einladungen vorhanden"),
                        subtitle=GLib.markup_escape_text("Klicke oben auf „Neue ★ VIP-Einladung erstellen“."),
                    )
                    self.vip_invites_exp.add_row(r_empty)
                    self._vip_invites_rows.append(r_empty)
                    return False
                status_map = {
                    "pending": ("Wartet…", "tp-pill-waiting"),
                    "claimed_lock": ("Läuft…", "tp-pill-waiting"),
                    "completed": ("★ VIP verbunden ✓", "tp-pill-active"),
                    "revoked": ("Abgebrochen", "tp-pill-revoked"),
                }
                for inv in invites[:40]:
                    if not isinstance(inv, dict):
                        continue
                    iid = str(inv.get("invite_id") or "")
                    nm = str(inv.get("name") or "VIP-Einladung")
                    st = str(inv.get("status") or "pending")
                    tier = str(inv.get("device_tier") or "leaf")
                    st_lbl, st_cls = status_map.get(st, (st, "tp-pill-neutral"))
                    row = Adw.ActionRow(
                        title=GLib.markup_escape_text(f"★ VIP · {nm}"),
                        subtitle=GLib.markup_escape_text(f"ID: {iid} · Modus: {tier}"),
                    )
                    sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                    pill = Gtk.Label(label=st_lbl)
                    pill.add_css_class("tp-pill")
                    pill.add_css_class(st_cls)
                    sfx.append(pill)
                    if st in ("pending", "claimed_lock"):
                        b_rev = Gtk.Button(label="Abbrechen")
                        b_rev.add_css_class("destructive-action")
                        b_rev.connect("clicked", lambda _b, x=iid: self._on_vip_revoke_invite(x))
                        sfx.append(b_rev)
                    row.add_suffix(sfx)
                    self.vip_invites_exp.add_row(row)
                    self._vip_invites_rows.append(row)
                return False

            GLib.idle_add(_render)
            return True, f"{len(invites)} ★ VIP-Einladung(en) geladen."

        self._run_background("★ VIP-Einladungen laden", task)

    def _on_vip_revoke_invite(self, invite_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "revoke-vip-invite",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--invite-id", invite_id,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "VIP-Einladung konnte nicht abgebrochen werden."
            return True, f"Einladung {invite_id} sofort abgebrochen!"

        self._run_background(
            "VIP-Einladung abbrechen",
            task,
            on_complete=lambda ok, _m: self._on_vip_list_invites() if ok else None,
        )

    def _clear_live_pairing_card(self) -> None:
        self._active_live_pairing_ticket = None
        self._live_pairing_replace_devices = []
        self._live_pairing_last_user_uh = None
        if hasattr(self, "vip_live_quota_lbl"):
            self.vip_live_quota_lbl.set_visible(False)
        if hasattr(self, "vip_live_replace_combo"):
            self.vip_live_replace_combo.set_visible(False)
        if hasattr(self, "vip_live_card_row"):
            self.vip_live_card_row.set_visible(False)

    def _format_live_pairing_device_choices(self, user_obj: dict) -> List[Tuple[str, str]]:
        """Formats active devices of a user into named (device_id, display_label) tuples for 4-device swap picker."""
        out: List[Tuple[str, str]] = []
        for d in (user_obj.get("devices") or []):
            if not isinstance(d, dict) or d.get("is_revoked"):
                continue
            did = str(d.get("device_id") or "").strip()
            if not did:
                continue
            dname = str(d.get("device_name") or "").strip() or f"Gerät {did[:8]}"
            _, plat_lbl = platform_icon_and_label(str(d.get("platform") or ""))
            tier_raw = str(d.get("device_tier") or "leaf").strip().lower()
            tier_tag = "Hauptgerät" if tier_raw == "trusted" else "TV/Leaf"
            seen_ts = d.get("last_seen_at") or d.get("created_at") or 0
            seen_txt = ""
            try:
                ts_num = int(seen_ts)
                if ts_num > 1_000_000_000_000:
                    ts_num = ts_num // 1000
                if ts_num > 1_500_000_000:
                    seen_txt = f" · zuletzt {time.strftime('%d.%m.%Y', time.localtime(ts_num))}"
            except Exception:
                seen_txt = ""
            label = f"{dname} ({plat_lbl} · {tier_tag}{seen_txt} · {did[:8]}…)"
            out.append((did, label))
        return out

    def _update_live_pairing_hints(self) -> None:
        if not hasattr(self, "vip_live_escrow_hint_lbl"):
            return
        choices = getattr(self, "_live_pairing_target_choices", None) or []
        sel_idx = int(self.vip_live_user_combo.get_selected()) if hasattr(self, "vip_live_user_combo") else 0
        target_uh = ""
        act_dev_choices: List[Tuple[str, str]] = []
        if 0 <= sel_idx < len(choices):
            target_uh, act_dev_choices, _ = choices[sel_idx]

        user_changed = target_uh != getattr(self, "_live_pairing_last_user_uh", None)
        self._live_pairing_last_user_uh = target_uh
        self._live_pairing_replace_devices = list(act_dev_choices)

        has_replaceable = bool(target_uh and act_dev_choices)
        at_device_quota = bool(target_uh and len(act_dev_choices) >= 4)

        if hasattr(self, "vip_live_replace_combo") and user_changed:
            if act_dev_choices:
                self.vip_live_replace_model = Gtk.StringList.new([lbl for _, lbl in act_dev_choices])
            else:
                self.vip_live_replace_model = Gtk.StringList.new(["Kein aktives Altgerät vorhanden"])
            self.vip_live_replace_combo.set_model(self.vip_live_replace_model)
            self.vip_live_replace_combo.set_selected(0)

        if hasattr(self, "vip_live_replace_chk"):
            self.vip_live_replace_chk.set_sensitive(has_replaceable)
            if not has_replaceable and self.vip_live_replace_chk.get_active():
                self.vip_live_replace_chk.set_active(False)
            elif user_changed and at_device_quota and not self.vip_live_replace_chk.get_active():
                self.vip_live_replace_chk.set_active(True)

        if hasattr(self, "vip_live_replace_combo"):
            show_picker = has_replaceable and bool(
                hasattr(self, "vip_live_replace_chk") and self.vip_live_replace_chk.get_active()
            )
            self.vip_live_replace_combo.set_visible(show_picker)

        if hasattr(self, "vip_live_quota_lbl"):
            if at_device_quota:
                q_txt = (
                    f"⚠️ 4-Geräte-Limit erreicht ({len(act_dev_choices)}/4 aktiv): "
                    "Wähle unten das benannte Altgerät aus, das ohne 30-Tage-Abzug ersetzt werden soll."
                )
                self.vip_live_quota_lbl.set_markup(f"<b>{GLib.markup_escape_text(q_txt)}</b>")
                self.vip_live_quota_lbl.set_visible(True)
            else:
                self.vip_live_quota_lbl.set_visible(False)

        escrow_active = bool(hasattr(self, "vip_live_escrow_chk") and self.vip_live_escrow_chk.get_active())
        if target_uh and act_dev_choices and not escrow_active:
            hint_txt = (
                "Hinweis: Dieses Konto hat bereits aktive Geräte. Ohne ‚Treuhänder‘ erhält das neue Gerät "
                "einen eigenen Merklisten-Schlüssel — für gemeinsame Merkliste & ‚Weiter schauen‘ bitte "
                "Treuhänder aktivieren oder per 8-stelligem Code aus der MiniApp koppeln."
            )
            self.vip_live_escrow_hint_lbl.set_markup(
                f"<span alpha='85%'>{GLib.markup_escape_text(hint_txt)}</span>"
            )
            self.vip_live_escrow_hint_lbl.set_visible(True)
        else:
            self.vip_live_escrow_hint_lbl.set_visible(False)

    def _populate_live_pairing_user_choices(self, vault_dir: str, ticket_target_uh: str) -> None:
        """Populates the target VIP account combo & named device list from _last_directory_data."""
        self._live_pairing_target_choices = [("", [], "Neues VIP-Konto automatisch anlegen")]
        labels = ["Neues VIP-Konto automatisch anlegen"]
        contacts = load_admin_contacts_0600(vault_dir)
        dir_data = getattr(self, "_last_directory_data", None) or {}
        preselect_idx = 0
        for u in (dir_data.get("users") or []):
            if not isinstance(u, dict) or u.get("status") != "active":
                continue
            uh = str(u.get("user_hash") or "")
            if not uh:
                continue
            c_lbl = str((contacts.get(uh) or {}).get("label") or u.get("local_label") or uh[:12])
            act_dev_choices = self._format_live_pairing_device_choices(u)
            role_tag = "Admin" if str(u.get("role") or "") == "admin" else "★ VIP"
            quota_suffix = " · 4/4 voll!" if len(act_dev_choices) >= 4 else ""
            item_lbl = f"{role_tag} · {c_lbl} ({len(act_dev_choices)}/4 Geräte{quota_suffix})"
            self._live_pairing_target_choices.append((uh, act_dev_choices, item_lbl))
            labels.append(item_lbl)
            if ticket_target_uh and uh == ticket_target_uh:
                preselect_idx = len(labels) - 1
        if ticket_target_uh and preselect_idx == 0:
            fallback_lbl = f"Angemeldetes Konto ({ticket_target_uh[:12]}…)"
            self._live_pairing_target_choices.append((ticket_target_uh, [], fallback_lbl))
            labels.append(fallback_lbl)
            preselect_idx = len(labels) - 1
        self._live_pairing_last_user_uh = None
        self.vip_live_user_model = Gtk.StringList.new(labels)
        self.vip_live_user_combo.set_model(self.vip_live_user_model)
        self.vip_live_user_combo.set_selected(preselect_idx)

    def _on_vip_lookup_live_pairing(self, _btn: Gtk.Button) -> None:
        code6 = self.vip_live_code_row.get_text().strip().replace(" ", "").replace("-", "")
        if not re.match(r"^\d{6}$", code6):
            self.show_toast("Bitte genau 6 Ziffern eingeben (z. B. 482913).")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            # Refresh directory if not loaded yet so 4-device swap picker always knows active devices
            if not getattr(self, "_last_directory_data", None):
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)

            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "lookup-live-pairing",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--ticket-code", code6,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(
                    out,
                    f"Ticket {code6} nicht gefunden oder abgelaufen.",
                )
            try:
                parsed = extract_json_object_from_output(out)
            except Exception:
                return False, "Ticket-Antwort konnte nicht gelesen werden."
            ticket = parsed.get("ticket") or {}
            sas3 = parsed.get("sas3") or {}
            bind_ok = bool(parsed.get("enc_key_bind_valid"))
            if not bind_ok:
                return False, "Warnung: Geräte-Schlüsselsignatur (TP_ENC_BIND) ungültig — nicht freigeben!"

            def _show() -> bool:
                self._active_live_pairing_ticket = parsed
                dev_name = str(ticket.get("device_name") or "Unbekanntes Gerät")
                plat = str(ticket.get("platform") or "web").strip().lower()
                status_str = str(ticket.get("status") or "waiting")
                ticket_target_uh = str(ticket.get("target_user_hash") or "").strip()
                req_tier = str(ticket.get("device_tier") or "leaf").strip().lower()
                acct_hint = " · Angemeldetes Konto erkannt ✓" if ticket_target_uh else ""
                self.vip_live_dev_lbl.set_markup(
                    f"<b>{GLib.markup_escape_text(f'Gerät: {dev_name}')}</b>  "
                    f"<span alpha='75%'>{GLib.markup_escape_text(f'({plat} · Code {code6} · Signatur geprüft ✓{acct_hint})')}</span>"
                )
                sas_display = str(sas3.get("display") or "—")
                self.vip_live_sas_lbl.set_markup(GLib.markup_escape_text(sas_display))

                self._populate_live_pairing_user_choices(vault_dir, ticket_target_uh)
                if hasattr(self, "vip_live_trusted_chk"):
                    if plat == "android_tv":
                        self.vip_live_trusted_chk.set_active(False)
                        self.vip_live_trusted_chk.set_sensitive(False)
                    else:
                        self.vip_live_trusted_chk.set_sensitive(True)
                        self.vip_live_trusted_chk.set_active(req_tier != "leaf")
                self.vip_live_approve_btn.set_sensitive(status_str == "waiting")
                self._update_live_pairing_hints()
                self.vip_live_card_row.set_visible(True)
                return False

            GLib.idle_add(_show)
            return True, f"Ticket {code6} geladen — bitte 3 Symbole vergleichen!"

        self._run_background("6-Ziffern-Ticket prüfen", task)

    def _on_vip_approve_live_pairing(self, _btn: Gtk.Button) -> None:
        info = self._active_live_pairing_ticket
        if not info:
            self.show_toast("Bitte zuerst einen 6-Ziffern-Code prüfen.")
            return
        ticket = info.get("ticket") or {}
        code6 = str(ticket.get("ticket_code") or "").strip()
        plat = str(ticket.get("platform") or "web").strip().lower()
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""

        sel_idx = int(self.vip_live_user_combo.get_selected()) if hasattr(self, "vip_live_user_combo") else 0
        target_uh = ""
        act_dev_choices: List[Tuple[str, str]] = []
        if 0 <= sel_idx < len(self._live_pairing_target_choices):
            target_uh, act_dev_choices, _ = self._live_pairing_target_choices[sel_idx]
        want_trusted = (
            plat != "android_tv"
            and hasattr(self, "vip_live_trusted_chk")
            and bool(self.vip_live_trusted_chk.get_active())
        )
        effective_tier = "trusted" if want_trusted else "leaf"

        selected_replace_did = ""
        selected_replace_lbl = ""
        replace_old = bool(self.vip_live_replace_chk.get_active()) and bool(act_dev_choices)
        if replace_old:
            rep_idx = int(self.vip_live_replace_combo.get_selected()) if hasattr(self, "vip_live_replace_combo") else 0
            if 0 <= rep_idx < len(act_dev_choices):
                selected_replace_did, selected_replace_lbl = act_dev_choices[rep_idx]
            else:
                selected_replace_did, selected_replace_lbl = act_dev_choices[0]

        restore_escrow = bool(self.vip_live_escrow_chk.get_active())

        if restore_escrow and not target_uh:
            self.show_toast("Für Treuhänder-Wiederherstellung bitte oben ein bestehendes VIP-Konto wählen.")
            return

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "approve-live-pairing",
                "--worker-url", worker_url,
                "--vault-dir", vault_dir,
                "--ticket-code", code6,
                "--tier", effective_tier,
            ]
            if target_uh:
                argv.extend(["--target-user-hash", target_uh])
            if replace_old and selected_replace_did:
                argv.extend(["--replace-device-id", selected_replace_did])
            if restore_escrow:
                argv.append("--restore-escrow")
            if r2_url.startswith("https://"):
                argv.extend(["--r2-url", r2_url])
            rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
            if rc != 0:
                out_str = str(out or "")
                if ("MAX_ACTIVE_" + "DEVICES_REACHED") in out_str.upper():
                    # Refresh directory so named device replacement dropdown immediately lists all 4 active devices
                    self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                    def _refresh_picker() -> bool:
                        self._populate_live_pairing_user_choices(vault_dir, target_uh)
                        self._update_live_pairing_hints()
                        return False
                    GLib.idle_add(_refresh_picker)
                return False, translate_teleport_cli_error(
                    out_str,
                    "Freigabe fehlgeschlagen — prüfe ob das Ticket noch gültig ist.",
                )
            GLib.idle_add(self._clear_live_pairing_card)
            GLib.idle_add(self.vip_live_code_row.set_text, "")
            self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
            tier_txt = " (inkl. PSK / Hauptgerät)" if effective_tier == "trusted" else ""
            swap_txt = f" (ersetzt: {selected_replace_lbl.split(' (')[0]})" if (replace_old and selected_replace_lbl) else ""
            extra = " (inkl. Treuhänder-Merkliste)" if restore_escrow else ""
            return True, f"Gerät erfolgreich als ★ VIP freigegeben{tier_txt}{swap_txt}{extra}!"

        self._run_background("Gerät als ★ VIP freigeben", task)

    def _on_vip_create_club_card(self, _btn: Gtk.Button) -> None:
        name = self.vip_club_name_row.get_text().strip()
        if not name:
            self.show_toast("Bitte zuerst einen Namen für die VIP-Clubkarte eingeben (z. B. Oma).")
            return
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return
        r2_url = self.r2_public_url_row.get_text().strip() if hasattr(self, "r2_public_url_row") else ""
        safe_slug = re.sub(r"[^a-zA-Z0-9_-]+", "_", name).strip("_")[:24] or "vip"
        out_html = str(Path(vault_dir) / f"teleport-vip-clubkarte-{safe_slug}-{int(time.time())}.html")

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "create-club-card",
                "--worker-url", worker_url,
                "--vault-dir", vault_dir,
                "--name", name,
                "--tier", "leaf",
                "--out", out_html,
            ]
            if r2_url.startswith("https://"):
                argv.extend(["--r2-url", r2_url])
            rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
            if rc != 0:
                return False, "VIP-Clubkarte konnte nicht erstellt werden."
            html_file = out_html
            try:
                parsed = extract_json_object_from_output(out)
                if parsed.get("html_file"):
                    html_file = str(parsed["html_file"])
            except Exception:
                pass
            GLib.idle_add(self.vip_club_name_row.set_text, "")
            GLib.idle_add(self._open_file_in_browser, html_file)
            return True, f"TelePort ★ VIP-Clubkarte für {name} erstellt & im Browser zum Drucken geöffnet!"

        self._run_background(
            "TelePort ★ VIP-Clubkarte erstellen",
            task,
            on_complete=lambda ok, _m: self._on_vip_list_club_cards() if ok else None,
        )

    def _on_vip_list_club_cards(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "list-club-cards",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "Clubkarten konnten nicht geladen werden."
            try:
                parsed = extract_json_object_from_output(out)
                cards = parsed.get("cards") or []
            except Exception:
                cards = []

            def _render() -> bool:
                for old in self._vip_club_rows:
                    try:
                        self.vip_club_exp.remove(old)
                    except Exception:
                        pass
                self._vip_club_rows.clear()
                if not cards:
                    r_empty = Adw.ActionRow(
                        title=GLib.markup_escape_text("Keine VIP-Clubkarten vorhanden"),
                        subtitle=GLib.markup_escape_text("Erstelle oben eine druckbare 85,6 × 54 mm Clubkarte."),
                    )
                    self.vip_club_exp.add_row(r_empty)
                    self._vip_club_rows.append(r_empty)
                    return False
                for card in cards[:40]:
                    if not isinstance(card, dict):
                        continue
                    cid = str(card.get("card_id") or "")
                    nm = str(card.get("name") or "VIP-Clubkarte")
                    st = str(card.get("status") or "active")
                    can_print = bool(card.get("has_local_print_data"))
                    row = Adw.ActionRow(
                        title=GLib.markup_escape_text(f"TelePort ★ VIP-Clubkarte · {nm}"),
                        subtitle=GLib.markup_escape_text(f"Karten-ID: {cid} · Status: {'Aktiv' if st == 'active' else 'Gesperrt'}"),
                    )
                    sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                    pill = Gtk.Label(label="★ Aktiv" if st == "active" else "Gesperrt")
                    pill.add_css_class("tp-pill")
                    pill.add_css_class("tp-pill-vip" if st == "active" else "tp-pill-revoked")
                    sfx.append(pill)
                    if st == "active":
                        if can_print:
                            b_prn = Gtk.Button(label="Drucken")
                            b_prn.connect("clicked", lambda _b, x=cid: self._on_vip_export_club_card_html(x))
                            sfx.append(b_prn)
                        b_rev = Gtk.Button(label="Karte sperren")
                        b_rev.add_css_class("destructive-action")
                        b_rev.connect("clicked", lambda _b, x=cid, n=nm: self._on_vip_revoke_club_card(x, n))
                        sfx.append(b_rev)
                    row.add_suffix(sfx)
                    self.vip_club_exp.add_row(row)
                    self._vip_club_rows.append(row)
                return False

            GLib.idle_add(_render)
            return True, f"{len(cards)} VIP-Clubkarte(n) geladen."

        self._run_background("VIP-Clubkarten laden", task)

    def _on_vip_export_club_card_html(self, card_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "export-club-card-html",
                    "--vault-dir", vault_dir,
                    "--card-id", card_id,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, "Clubkarte konnte nicht exportiert werden."
            out_file = ""
            try:
                parsed = extract_json_object_from_output(out)
                out_file = str(parsed.get("out_file") or "")
            except Exception:
                pass
            if out_file:
                GLib.idle_add(self._open_file_in_browser, out_file)
            return True, "Druckansicht der ★ VIP-Clubkarte (85,6 × 54 mm) geöffnet!"

        self._run_background("VIP-Clubkarte exportieren", task)

    def _on_vip_revoke_club_card(self, card_id: str, holder_name: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-club-card",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                        "--card-id", card_id,
                    ],
                    repo_dir,
                    log_output=False,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Clubkarte konnte nicht gesperrt werden.")
                return True, f"VIP-Clubkarte {card_id} ({holder_name}) sofort gesperrt!"

            self._run_background(
                "VIP-Clubkarte sperren",
                task,
                on_complete=lambda ok, _m: self._on_vip_list_club_cards() if ok else None,
            )

        self._confirm_action(
            "VIP-Clubkarte sofort sperren?",
            f"Die Karte {card_id} ({holder_name}) inkl. Ersatz-Code wird unwiderruflich gesperrt und kann ab sofort nicht mehr gescannt werden.",
            "Ja, Karte sperren",
            _do,
        )

    def _on_admin_rotate_keyring_epoch(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def _do_rotate() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "rotate-keyring-epoch",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                    ],
                    repo_dir,
                    log_output=False,
                )
                self._reload_devices_sync_and_render(repo_dir, worker_url, vault_dir)
                if rc != 0:
                    return False, translate_teleport_cli_error(
                        out,
                        "Schlüsselbund-Rotation fehlgeschlagen — siehe Details.",
                    )
                next_ver = ""
                try:
                    parsed = extract_json_object_from_output(out)
                    if parsed.get("active_app_key_version"):
                        next_ver = f" v{parsed.get('active_app_key_version')}"
                except Exception:
                    pass
                return True, f"Schlüsselbund-Epoche{next_ver} aktiv (0 D1-Zeilen neu verschlüsselt)! Bitte neues Tresor-Backup anlegen."

            self._run_background("Schlüsselbund-Epoche rotieren", task)

        self._confirm_action(
            "Neue Schlüsselbund-Epoche (v+1) aktivieren?",
            "Fügt eine neue App-Schlüssel-Version v(N+1) hinzu, ohne bestehende Katalogzeilen neu zu verschlüsseln. Alle bisherigen Schlüssel bleiben im lokalen keyring-history.json erhalten.",
            "Ja, Epoche rotieren",
            _do_rotate,
        )

    def _on_admin_init_escrow_key(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "init-escrow-key",
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Treuhänder-Schlüssel konnte nicht erstellt werden.")
            created = False
            pub_short = ""
            try:
                parsed = extract_json_object_from_output(out)
                created = bool(parsed.get("created"))
                pub_short = str(parsed.get("admin_escrow_x25519_pubkey") or "")[:18]
            except Exception:
                pass
            GLib.idle_add(self._refresh_keys_status)
            if created:
                return True, f"Treuhänder-Schlüssel (X25519) neu angelegt ({pub_short}…) — bitte Tresor-Backup aktualisieren!"
            return True, f"Treuhänder-Schlüssel bereits vorhanden & geprüft ({pub_short}…)."

        self._run_background("Treuhänder-Schlüssel initialisieren", task)

    def _on_open_create_classic_invite_dialog(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        dlg = Adw.Dialog()
        dlg.set_title("Klassische Einladung (TPKEY1) erstellen")
        dlg.set_content_width(480)

        tv = Adw.ToolbarView()
        hb = Adw.HeaderBar()
        hb.set_show_end_title_buttons(True)
        tv.add_top_bar(hb)

        box = Gtk.Box(orientation=Gtk.Orientation.VERTICAL, spacing=12)
        box.set_margin_top(14)
        box.set_margin_bottom(16)
        box.set_margin_start(16)
        box.set_margin_end(16)

        grp = Adw.PreferencesGroup(
            title="Einladungs-Parameter",
            description="Erzeugt einen klassischen TPKEY1-Einladungs-Code inkl. PWA-Link und Nutzungslimit.",
        )
        e_label = Adw.EntryRow(title="Bezeichnung (z. B. Familie / PC-Backup)")
        e_uses = Adw.SpinRow.new_with_range(1, 50, 1)
        e_uses.set_title("Maximale Nutzungen")
        e_uses.set_value(1)
        e_hours = Adw.SpinRow.new_with_range(1, 720, 12)
        e_hours.set_title("Gültigkeit (Stunden)")
        e_hours.set_value(72)
        grp.add(e_label)
        grp.add(e_uses)
        grp.add(e_hours)
        box.append(grp)

        act_bar = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=8, halign=Gtk.Align.END)
        btn_cancel = Gtk.Button(label="Abbrechen")
        btn_cancel.connect("clicked", lambda _b: dlg.close())
        btn_create = Gtk.Button(label="Einladung erzeugen")
        btn_create.add_css_class("suggested-action")
        act_bar.append(btn_cancel)
        act_bar.append(btn_create)
        box.append(act_bar)

        def _do_create(_b: Gtk.Button) -> None:
            inv_label = e_label.get_text().strip() or "Einladung"
            max_uses = max(1, int(e_uses.get_value()))
            exp_hours = max(1, int(e_hours.get_value()))
            dlg.close()

            def task() -> Tuple[bool, str]:
                argv = [
                    "npx", "tsx", "scripts/admin-ops.ts", "create-invite",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                    "--label", inv_label,
                    "--max-uses", str(max_uses),
                    "--expires-hours", str(exp_hours),
                ]
                rc, out = self._exec_sync_host(argv, repo_dir, log_output=False)
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Einladung konnte nicht erstellt werden.")
                try:
                    parsed = extract_json_object_from_output(out)
                except Exception:
                    return False, "Einladungs-Antwort konnte nicht gelesen werden."
                tpkey = str(parsed.get("tpkey_code") or "").strip()
                pwa_link = str(parsed.get("pwa_invite_link") or "").strip()
                if tpkey:
                    GLib.idle_add(
                        self._present_tpkey_qr_dialog,
                        f"Klassische Einladung: {inv_label}",
                        tpkey,
                        pwa_link,
                        "",
                        "",
                        None,
                        "",
                        inv_label,
                    )
                return True, f"Klassische Einladung „{inv_label}“ erstellt ({max_uses}× · {exp_hours} h)!"

            self._run_background(
                "Klassische Einladung erstellen",
                task,
                on_complete=lambda ok, _m: self._on_admin_list_classic_invites() if ok else None,
            )

        btn_create.connect("clicked", _do_create)
        tv.set_content(box)
        dlg.set_child(tv)
        dlg.present(self)

    def _on_admin_list_classic_invites(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst Worker-URL in Schritt 2 eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                [
                    "npx", "tsx", "scripts/admin-ops.ts", "list-invites",
                    "--worker-url", worker_url,
                    "--vault-dir", vault_dir,
                ],
                repo_dir,
                log_output=False,
            )
            if rc != 0:
                return False, translate_teleport_cli_error(out, "Klassische Einladungen konnten nicht geladen werden.")
            try:
                parsed = extract_json_object_from_output(out)
                invites = parsed.get("invites") or []
            except Exception:
                invites = []

            def _render() -> bool:
                for old in self._classic_invites_rows:
                    try:
                        self.classic_invites_exp.remove(old)
                    except Exception:
                        pass
                self._classic_invites_rows.clear()
                if not invites:
                    r_empty = Adw.ActionRow(
                        title=GLib.markup_escape_text("Keine klassischen Einladungs-Tokens vorhanden"),
                        subtitle=GLib.markup_escape_text("Nutze „Neu erstellen“ für einen klassischen TPKEY1-Einladungs-Link."),
                    )
                    self.classic_invites_exp.add_row(r_empty)
                    self._classic_invites_rows.append(r_empty)
                    return False

                for inv in invites[:40]:
                    if not isinstance(inv, dict):
                        continue
                    th = str(inv.get("token_hash") or "").strip()
                    lbl = str(inv.get("label") or "Einladung").strip()
                    uses = int(inv.get("uses") or inv.get("used_count") or 0)
                    max_u = int(inv.get("max_uses") or 1)
                    revoked = bool(inv.get("is_revoked"))
                    state_txt = "⛔ Widerrufen" if revoked else (f"⏳ Aktiv ({uses}/{max_u})" if uses < max_u else f"✅ Verbraucht ({uses}/{max_u})")
                    row = Adw.ActionRow(
                        title=GLib.markup_escape_text(f"{lbl} ({th[:10]}…)"),
                        subtitle=GLib.markup_escape_text(state_txt),
                    )
                    if not revoked and th:
                        b_rev = Gtk.Button(label="Widerrufen", valign=Gtk.Align.CENTER)
                        b_rev.add_css_class("destructive-action")
                        b_rev.connect("clicked", lambda _b, tok=th, nm=lbl: self._on_admin_revoke_classic_invite(tok, nm))
                        row.add_suffix(b_rev)
                    self.classic_invites_exp.add_row(row)
                    self._classic_invites_rows.append(row)
                return False

            GLib.idle_add(_render)
            return True, f"{len(invites)} klassische Einladung(en) geladen."

        self._run_background("Klassische Einladungen laden", task)

    def _on_admin_revoke_classic_invite(self, token_hash: str, label: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, out = self._exec_sync_host(
                    [
                        "npx", "tsx", "scripts/admin-ops.ts", "revoke-invite",
                        "--worker-url", worker_url,
                        "--vault-dir", vault_dir,
                        "--token-hash", token_hash,
                    ],
                    repo_dir,
                    log_output=False,
                )
                if rc != 0:
                    return False, translate_teleport_cli_error(out, "Einladung konnte nicht widerrufen werden.")
                return True, f"Klassische Einladung „{label}“ sofort widerrufen!"

            self._run_background(
                "Klassische Einladung widerrufen",
                task,
                on_complete=lambda ok, _m: self._on_admin_list_classic_invites() if ok else None,
            )

        self._confirm_action(
            "Klassische Einladung sofort widerrufen?",
            f"Der Einladungs-Token „{label}“ ({token_hash[:12]}…) wird dauerhaft gesperrt und kann nicht mehr eingelöst werden.",
            "Ja, widerrufen",
            _do,
        )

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

            # Promote pending delta state ONLY after remote D1 upload & verification succeeded!
            # Cross-device safe (/tmp tmpfs -> /home): copy to target dir temp file, then atomic os.replace!
            if pending_state.is_file():
                state_target.parent.mkdir(parents=True, exist_ok=True)
                tmp_target = state_target.with_suffix(state_target.suffix + ".tmp")
                shutil.copy2(str(pending_state), str(tmp_target))
                os.replace(str(tmp_target), str(state_target))
                try:
                    pending_state.unlink()
                except OSError:
                    pass
            if existing_ckpt.is_file():
                existing_ckpt.unlink()
            GLib.idle_add(self._trigger_silent_vault_sync_check, False, True)
            return True, "Alle neuen Filme & Serien sicher verschlüsselt hochgeladen!"

        self._run_background("Verschlüsseln & Hochladen", task)

    def _on_create_d1_backup(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_file = str(bkp_dir / f"{db_name}-backup-{time.strftime('%Y%m%d-%H%M%S')}.sql")
        self._run_background(
            "Cloud-Datenbank sichern",
            lambda: (
                lambda r: (r[0] == 0, f"Sicherung gespeichert: {Path(out_file).name}" if r[0] == 0 else "Sicherung fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "-y", "wrangler", "d1", "export", db_name, "--remote", f"--output={out_file}"], repo_dir)),
        )

    def _on_query_d1_status(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        db_name = self.db_name_row.get_text().strip()
        sql = "SELECT (SELECT COUNT(*) FROM media_catalog) AS filme_serien, (SELECT COUNT(*) FROM media_sources) AS quellen, catalog_revision_id FROM system_meta WHERE id = 1"
        self._run_background(
            "Einträge zählen",
            lambda: (
                lambda r: (r[0] == 0, "Status im Protokoll angezeigt." if r[0] == 0 else "Abfrage fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "-y", "wrangler", "d1", "execute", db_name, "--remote", "--json", "--command", sql], repo_dir)),
        )

    def _on_check_health(self, _btn: Gtk.Button) -> None:
        base_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not base_url.startswith("https://"):
            self.show_toast("Adresse muss mit https:// beginnen.")
            return
        self.log_toggle_btn.set_active(True)
        secrets_file = Path(self.vault_dir_row.get_text().strip()) / "cloudflare-worker-secrets.json"
        health_secret = ""
        try:
            if secrets_file.is_file():
                health_secret = str(json.loads(secrets_file.read_text(encoding="utf-8")).get("HEALTH_SECRET", "")).strip()
        except Exception:
            pass

        def task() -> Tuple[bool, str]:
            hdrs: Dict[str, str] = {"User-Agent": "TelePort-Setup-Studio/1.0", "Accept": "application/json"}
            if health_secret:
                hdrs["X-Health-Secret"] = health_secret
            req = urllib.request.Request(f"{base_url}/health", headers=hdrs)
            try:
                with urllib.request.urlopen(req, timeout=10) as resp:
                    body = resp.read().decode("utf-8", "replace").strip()
                    self.append_log(f"Server-/Datenbank-Test [{resp.status}]: {body[:400]}")
                    if body.startswith("<"):
                        return False, "HTTP 404 / HTML statt JSON — Worker-URL prüfen oder Schritt 2D (Deploy) ausführen."
                    return True, "Dein TelePort-Server ist online & erreichbar (1 Request)!"
            except urllib.error.HTTPError as he:
                self.append_log(f"Server-Test Fehler [HTTP {he.code}]: {he}")
                if he.code == 404:
                    return False, "HTTP 404: Route /health nicht gefunden — Worker-URL prüfen oder neu deployen."
                if he.code == 429:
                    return False, "HTTP 429: Cloudflare Free-Tier-Limit / Rate-Limit erreicht — bitte kurz warten."
                if he.code in (401, 403):
                    return False, "HTTP 403: HEALTH_SECRET weicht ab — bitte in Schritt 2C Secrets abgleichen."
                if he.code == 503:
                    return False, "HTTP 503: Cloudflare D1 nicht verbunden oder überlastet."
                return False, f"Server-Fehler (HTTP {he.code})."
            except Exception as exc:
                self.append_log(f"Server-Test fehlgeschlagen: {exc}")
                return False, "TelePort-Server aktuell nicht erreichbar (Offline / DNS / Timeout)."

        self._run_background("Verbindung testen", task)

    def _on_bot_auto_setup(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        standby_csv = self.hydra_standby_row.get_text().strip()
        bot_tok = self.bot_token_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst in Schritt 2 oder 6 eine gültige https:// Server-Adresse eintragen.")
            return

        def task() -> Tuple[bool, str]:
            self._set_status("1/2: Verbinde Telegram-Webhook…", 0.35)
            env_extra = {"TP_SETUP_BOT_TOKEN": bot_tok} if bot_tok else None
            rc_w, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-webhook", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
                env_extra,
            )
            if rc_w != 0:
                return False, "Webhook konnte nicht aktiviert werden (erst Cloudflare Schritt C & D ausführen)."

            self._set_status("2/2: Bot API 10.5 Schutzsperre & Hydra-Anker setzen…", 0.75)
            argv = ["npx", "tsx", "scripts/admin-ops.ts", "bot-auto-setup", "--worker-url", worker_url, "--vault-dir", vault_dir]
            if standby_csv:
                argv.extend(["--standby-urls", standby_csv])
            rc_a, _ = self._exec_sync_host(argv, repo_dir)
            if rc_a != 0:
                return False, "Bot-Auto-Setup fehlgeschlagen (prüfe Bot-Token & Admin-Key)."
            return True, "Bot ist per Bot API 10.5 abgesichert, Webhook aktiv & Hydra-Anker gespeichert!"

        self._run_background("Bot automatisch einrichten (Bot API 10.5)", task)

    def _render_loaded_bots_ui(self, bots: List[dict]) -> bool:
        for old in self._adm_bot_rows:
            self.adm_bots_list_exp.remove(old)
        self._adm_bot_rows.clear()
        self.adm_bots_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(bots)} Bot(s) im Delivery-/Mesh-Pool")
        )
        if not bots:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Noch keine Zusatz-Bots im Pool"),
                subtitle=GLib.markup_escape_text("Trage oben einen eigenen Zusatz-Bot oder Freundes-Bot (federated_peer) ein."),
            )
            self.adm_bots_list_exp.add_row(r_empty)
            self._adm_bot_rows.append(r_empty)
        else:
            now_ms = int(time.time() * 1000)
            for b in bots:
                bid = str(b.get("bot_id") or "")
                uname = str(b.get("bot_username") or "")
                mode = str(b.get("mode") or "delivery")
                zone = str(b.get("zone") or "eu-central")
                pill_txt, pill_cls = bot_status_pill_info(b, now_ms=now_ms)
                sub = f"Modus: {mode} · Zone: {zone}"
                if b.get("peer_origin"):
                    sub += f" · Peer: {b.get('peer_origin')}"
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"@{uname} ({bid})"),
                    subtitle=GLib.markup_escape_text(sub),
                )
                sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                sfx.append(self._make_status_pill(pill_txt, pill_cls))
                btn_del = Gtk.Button(icon_name="user-trash-symbolic", valign=Gtk.Align.CENTER)
                btn_del.add_css_class("flat")
                btn_del.set_tooltip_text(f"Bot @{uname} aus dem Pool entfernen")
                btn_del.connect("clicked", lambda _b, target_id=bid: self._on_admin_delete_bot(target_id))
                sfx.append(btn_del)
                row.add_suffix(sfx)
                self.adm_bots_list_exp.add_row(row)
                self._adm_bot_rows.append(row)
        self.adm_bots_list_exp.set_expanded(True)
        if isinstance(self._last_d1_stats, dict) and self._last_d1_stats.get("status") == "ok":
            now_ms_b = int(time.time() * 1000)
            self._last_d1_stats["bots_total"] = len(bots)
            self._last_d1_stats["bots_active"] = sum(
                1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) <= now_ms_b
            )
            self._last_d1_stats["bots_flood"] = sum(
                1 for b in bots if int(b.get("is_active") or 0) == 1 and int(b.get("flood_until") or 0) > now_ms_b
            )
            self._refresh_start_live_ampel()
        return False

    def _on_admin_list_bots(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Bot-Pool konnte nicht geladen werden."
            parsed = extract_json_object_from_output(out)
            bots = parsed.get("bots") or []
            GLib.idle_add(self._render_loaded_bots_ui, bots)
            return True, f"{len(bots)} Bot(s) aus dem Pool geladen!"

        self._run_background("Liefer-Bots laden", task)

    def _on_admin_upsert_bot(self, _btn: Gtk.Button) -> None:
        bid = self.adm_bot_id_row.get_text().strip()
        uname = self.adm_bot_user_row.get_text().strip().lstrip("@")
        if not bid or not uname:
            self.show_toast("Bitte Bot-ID und Telegram Bot-Namen ausfüllen.")
            return
        idx = self.adm_bot_mode_row.get_selected()
        mode = self.adm_bot_mode_codes[idx] if 0 <= idx < len(self.adm_bot_mode_codes) else "delivery"
        zone = self.adm_bot_zone_row.get_text().strip() or "eu-central"
        channels = self.adm_bot_channels_row.get_text().strip()
        peer_origin = self.adm_bot_peer_origin_row.get_text().strip()
        raw_tok = self.adm_bot_token_row.get_text().strip()

        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            argv = [
                "npx", "tsx", "scripts/admin-ops.ts", "upsert-delivery-bot",
                "--worker-url", worker_url, "--vault-dir", vault_dir,
                "--bot-id", bid, "--bot-username", uname, "--mode", mode, "--zone", zone,
            ]
            if channels:
                argv.extend(["--channels", channels])
            if peer_origin:
                argv.extend(["--peer-origin", peer_origin])
            extra_env = {"TP_DELIVERY_BOT_TOKEN": raw_tok} if raw_tok else None
            rc, _ = self._exec_sync_host(argv, repo_dir, extra_env)
            if rc != 0:
                return False, "Bot konnte nicht gespeichert werden (evtl. 5-Bot-pro-Kanal-Limit erreicht)."
            rc2, out2 = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc2 == 0:
                try:
                    GLib.idle_add(self._render_loaded_bots_ui, extract_json_object_from_output(out2).get("bots") or [])
                except Exception:
                    pass
            return True, f"Bot @{uname} ({mode}) im Pool gespeichert!"

        self._run_background(f"Bot @{uname} speichern", task)

    def _on_admin_delete_bot(self, bot_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, _ = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "delete-delivery-bot", "--worker-url", worker_url, "--vault-dir", vault_dir, "--bot-id", bot_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, "Bot konnte nicht entfernt werden."
                rc2, out2 = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc2 == 0:
                    try:
                        GLib.idle_add(self._render_loaded_bots_ui, extract_json_object_from_output(out2).get("bots") or [])
                    except Exception:
                        pass
                return True, f"Bot {bot_id} aus Pool entfernt."

            self._run_background(f"Bot {bot_id} entfernen", task)

        self._confirm_action(
            f"Bot „{bot_id}“ aus dem Pool entfernen?",
            "Der Bot wird nicht mehr für Streams oder Transfers genutzt.",
            "Ja, entfernen",
            _do,
        )

    def _render_mesh_status_ui(self, airlock_items: List[dict], proposals: List[dict], rep_jobs: List[dict]) -> bool:
        pending_air = sum(1 for i in airlock_items if i.get("status") == "pending_clone")
        ready_air = sum(1 for i in airlock_items if i.get("status") == "ready_for_match")
        pending_heal = sum(1 for j in rep_jobs if j.get("status") == "pending")
        self.adm_airlock_row.set_subtitle(
            GLib.markup_escape_text(
                f"Airlock: {pending_air} warten auf Klon · {ready_air} bereit zum Abgleich · Selbstheilung: {pending_heal} offen"
            )
        )
        for old in self._adm_proposal_rows:
            self.adm_proposals_exp.remove(old)
        self._adm_proposal_rows.clear()
        pending_props = [p for p in proposals if p.get("status") == "pending"]
        self.adm_proposals_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(pending_props)} offen ({len(proposals)} gesamt)")
        )
        if not proposals:
            empty_r = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Mirror-Vorschläge vorhanden"),
                subtitle=GLib.markup_escape_text("Sobald Freunde Mirrors oder Airlock-Treffer einreichen, erscheinen sie hier."),
            )
            self.adm_proposals_exp.add_row(empty_r)
            self._adm_proposal_rows.append(empty_r)
        else:
            for p in proposals[:25]:
                pid = str(p.get("proposal_id") or "")
                kind = str(p.get("kind") or "")
                mid = str(p.get("media_id") or "")
                pst = str(p.get("status") or "pending")
                pill_txt, pill_cls = proposal_status_pill_info(p)
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"{mid} ({kind})"),
                    subtitle=GLib.markup_escape_text(f"ID: {pid} · Rolle: {p.get('submitter_role') or 'trusted'}"),
                )
                bx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                bx.append(self._make_status_pill(pill_txt, pill_cls))
                if pst == "pending":
                    b_ok = Gtk.Button(label="Genehmigen")
                    b_ok.add_css_class("suggested-action")
                    b_ok.connect("clicked", lambda _b, prop_id=pid: self._on_admin_review_proposal(prop_id, "approved"))
                    b_no = Gtk.Button(label="Ablehnen")
                    b_no.add_css_class("destructive-action")
                    b_no.connect("clicked", lambda _b, prop_id=pid: self._on_admin_review_proposal(prop_id, "rejected"))
                    bx.append(b_ok)
                    bx.append(b_no)
                row.add_suffix(bx)
                self.adm_proposals_exp.add_row(row)
                self._adm_proposal_rows.append(row)
        self.adm_proposals_exp.set_expanded(True)
        return False

    def _on_admin_load_mesh_status(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc1, out1 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "airlock-queue", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            rc2, out2 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "list-proposals", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            rc3, out3 = self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "replication-jobs", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)
            if rc1 != 0 or rc2 != 0 or rc3 != 0:
                return False, "Community-Status konnte nicht vollständig geladen werden."
            items = extract_json_object_from_output(out1).get("items") or []
            props = extract_json_object_from_output(out2).get("proposals") or []
            jobs = extract_json_object_from_output(out3).get("jobs") or []
            GLib.idle_add(self._render_mesh_status_ui, items, props, jobs)
            return True, f"Geladen: {len(items)} Airlock, {len(props)} Vorschläge, {len(jobs)} Heilungs-Jobs"

        self._run_background("Community- & Heilungs-Status laden", task)

    def _on_admin_review_proposal(self, proposal_id: str, decision: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "review-proposal", "--worker-url", worker_url, "--vault-dir", vault_dir, "--proposal-id", proposal_id, "--decision", decision],
                repo_dir,
            )
            if rc != 0:
                return False, "Bewertung fehlgeschlagen."
            return True, f"Vorschlag {proposal_id} wurde auf „{decision}“ gesetzt!"

        self._run_background(
            f"Vorschlag {decision}",
            task,
            on_complete=lambda ok, _m: self._on_admin_load_mesh_status() if ok else None,
        )

    def _on_admin_replication_step(self, _btn: Gtk.Button) -> None:
        self.log_toggle_btn.set_active(True)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        self._run_background(
            "Replikations-/Heilungs-Schritt ausführen",
            lambda: (
                lambda r: (r[0] == 0, "1 Replikations-/Heilungs-Schritt ausgeführt (Details im Log)." if r[0] == 0 else "Schritt fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "replication-step", "--force", "--worker-url", worker_url, "--vault-dir", vault_dir], repo_dir)),
        )

    def _on_save_beacon_config(self, _btn: Gtk.Button) -> None:
        bid = self.rec_beacon_row.get_text().strip()
        if not bid:
            self.show_toast("Bitte zuerst eine Telegram-Kanal-ID (-100…) für den Beacon eintragen.")
            return
        self.cfg["beacon_chat_id"] = bid
        save_config(self.cfg)
        if self.beacon_chat_row.get_text().strip() != bid:
            self.beacon_chat_row.set_text(bid)
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        self._run_background(
            "Beacon-Kanal speichern",
            lambda: (
                lambda r: (r[0] == 0, f"Beacon-Kanal {bid} gespeichert!" if r[0] == 0 else "Speichern fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "set-beacon-config", "--worker-url", worker_url, "--vault-dir", vault_dir, "--beacon-chat-id", bid], repo_dir)),
        )

    def _on_shamir_split(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / f"shamir-2of3-{time.strftime('%Y%m%d-%H%M%S')}.txt")

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "shamir-split", "--shares", "3", "--threshold", "2", "--vault-dir", vault_dir, "--out", out_path],
                repo_dir,
            )
            if rc != 0:
                return False, "Erzeugung der 2-aus-3 Codes fehlgeschlagen."
            GLib.idle_add(self.shamir_out_row.set_subtitle, GLib.markup_escape_text(f"Gespeichert (chmod 0600): {out_path}"))
            return True, f"3 Notfall-Codes (2-aus-3) erstellt unter {Path(out_path).name}!"

        self._run_background("Shamir 2-aus-3 Codes erzeugen", task)

    def _on_shamir_recover(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Datei mit mindestens 2 TPSHAMIR1-Codes wählen")

        def _on_picked(dlg: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                f = dlg.open_finish(res)
            except Exception:
                return
            if not f or not f.get_path():
                return
            chosen = f.get_path()
            repo_dir = self.repo_dir_row.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()

            def _do_rec() -> None:
                def task() -> Tuple[bool, str]:
                    rc, _ = self._exec_sync_host(
                        ["npx", "tsx", "scripts/admin-ops.ts", "shamir-recover", "--shares-file", chosen, "--vault-dir", vault_dir],
                        repo_dir,
                    )
                    if rc != 0:
                        return False, "Wiederherstellung fehlgeschlagen (mind. 2 gültige TPSHAMIR1-Zeilen nötig)."
                    GLib.idle_add(self._refresh_autofill_status)
                    return True, "Alle Root-Schlüssel aus den 2-aus-3 Codes wiederhergestellt!"

                self._run_background("Schlüssel aus Shamir-Codes retten", task)

            self._confirm_action(
                "Tresor-Schlüssel aus Notfall-Codes wiederherstellen?",
                f"Datei: {Path(chosen).name}. Vorhandene Schlüssel in deinem Tresor-Ordner werden ersetzt.",
                "Ja, wiederherstellen",
                _do_rec,
            )

        dialog.open(self, None, _on_picked)

    def _on_vault_export(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / f"d1-vault-export-{time.strftime('%Y%m%d-%H%M%S')}.json")
        self._run_background(
            "Cloud-Tresor sichern",
            lambda: (
                lambda r: (r[0] == 0, f"Cloud-Tresor gesichert: {Path(out_path).name}" if r[0] == 0 else "Export fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "vault-export", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", out_path], repo_dir)),
        )

    def _on_vault_restore(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Cloud-Tresor-Backup (d1-vault-export-*.json) wählen")

        def _on_picked(dlg: Gtk.FileDialog, res: Gio.AsyncResult) -> None:
            try:
                f = dlg.open_finish(res)
            except Exception:
                return
            if not f or not f.get_path():
                return
            chosen = f.get_path()
            repo_dir = self.repo_dir_row.get_text().strip()
            vault_dir = self.vault_dir_row.get_text().strip()
            worker_url = self.worker_url_row.get_text().strip()

            def _do_restore() -> None:
                self._run_background(
                    "Cloud-Tresor wiederherstellen",
                    lambda: (
                        lambda r: (r[0] == 0, "Cloud-Tresor sauber auf den Server eingespielt!" if r[0] == 0 else "Restore fehlgeschlagen.")
                    )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "vault-restore", "--worker-url", worker_url, "--vault-dir", vault_dir, "--in", chosen], repo_dir)),
                )

            self._confirm_action(
                "Cloud-Tresor auf Server einspielen?",
                f"Spielt {Path(chosen).name} in <=96-KB-Paketen ein (Fortschritt & Merkliste werden dank ON CONFLICT DO NOTHING nicht überschrieben).",
                "Ja, einspielen",
                _do_restore,
            )

        dialog.open(self, None, _on_picked)

    def _on_build_emergency_db(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        bkp_dir = Path(self.backup_dir_row.get_text().strip())
        bkp_dir.mkdir(parents=True, exist_ok=True)
        out_path = str(bkp_dir / "catalog.tpdb.bin")
        self._run_background(
            "Signierte Offline-Notfall-DB (catalog.tpdb.bin) bauen",
            lambda: (
                lambda r: (r[0] == 0, f"Offline-Notfall-DB fertig: {out_path}" if r[0] == 0 else "Erzeugung fehlgeschlagen.")
            )(self._exec_sync_host(["npx", "tsx", "scripts/admin-ops.ts", "build-emergency-db", "--worker-url", worker_url, "--vault-dir", vault_dir, "--out", out_path], repo_dir)),
        )

    def _on_run_smoke_test(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip().rstrip("/")
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte zuerst in Schritt 2 eine gültige https:// Server-Adresse eintragen.")
            return
        self.log_toggle_btn.set_active(True)
        secrets_file = Path(vault_dir) / "cloudflare-worker-secrets.json"
        health_secret = ""
        try:
            if secrets_file.is_file():
                health_secret = str(json.loads(secrets_file.read_text(encoding="utf-8")).get("HEALTH_SECRET", "")).strip()
        except Exception:
            pass

        def task() -> Tuple[bool, str]:
            extra_env = {"HEALTH_SECRET": health_secret} if health_secret else None
            rc, out = self._exec_sync_host(
                ["node", "scripts/smoke-test-live.mjs", worker_url],
                repo_dir,
                extra_env,
            )
            pass_cnt = len(re.findall(r"^PASS:", out, flags=re.MULTILINE))
            fail_cnt = len(re.findall(r"^FAIL:", out, flags=re.MULTILINE))
            if rc == 0:
                return True, f"Live-Smoke-Test bestanden ({pass_cnt} Checks OK)!"
            return False, f"Live-Smoke-Test fehlgeschlagen ({pass_cnt} PASS, {fail_cnt} FAIL)."

        self._run_background("Live-Smoke-Test", task)

    def _render_loaded_wishes_ui(self, wishes: List[dict]) -> bool:
        for old in self._adm_wish_rows:
            self.adm_wishes_list_exp.remove(old)
        self._adm_wish_rows.clear()
        self.adm_wishes_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(wishes)} Filmwunsch/Wünsche geladen (lokal entschlüsselt)")
        )
        if not wishes:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Filmwünsche vorhanden"),
                subtitle=GLib.markup_escape_text("Nutzer können Wünsche über das Wunsch-Board in der App absenden."),
            )
            self.adm_wishes_list_exp.add_row(r_empty)
            self._adm_wish_rows.append(r_empty)
        else:
            for w in wishes[:40]:
                wid = str(w.get("wish_id") or "")
                st = str(w.get("status") or "open")
                pill_txt, pill_cls = wish_status_pill_info(w)
                dec = w.get("decrypted")
                if isinstance(dec, dict):
                    title_txt = str(dec.get("title") or dec.get("query") or dec.get("name") or wid)
                    note_txt = str(dec.get("note") or dec.get("year") or "").strip()
                elif isinstance(dec, str) and dec.strip():
                    title_txt = dec.strip()[:80]
                    note_txt = ""
                else:
                    err_txt = str(w.get("decrypt_error") or "Schlüssel-Version prüfen")
                    title_txt = f"Verschlüsselt ({wid})"
                    note_txt = f"Lokal nicht entschlüsselt: {err_txt}"
                sub_parts = [p for p in [note_txt, f"ID: {wid}", f"Key v{w.get('key_version', 1)}"] if p]
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(title_txt),
                    subtitle=GLib.markup_escape_text(" · ".join(sub_parts)),
                )
                act_box = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                act_box.append(self._make_status_pill(pill_txt, pill_cls))
                if st != "fulfilled":
                    b_ok = Gtk.Button(label="Erfüllt")
                    b_ok.add_css_class("suggested-action")
                    b_ok.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "fulfilled"))
                    act_box.append(b_ok)
                if st != "dismissed":
                    b_no = Gtk.Button(label="Ablehnen")
                    b_no.add_css_class("destructive-action")
                    b_no.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "dismissed"))
                    act_box.append(b_no)
                if st != "open":
                    b_re = Gtk.Button(label="Öffnen")
                    b_re.add_css_class("flat")
                    b_re.connect("clicked", lambda _b, x=wid: self._on_admin_set_wish_status(x, "open"))
                    act_box.append(b_re)
                row.add_suffix(act_box)
                self.adm_wishes_list_exp.add_row(row)
                self._adm_wish_rows.append(row)
        self.adm_wishes_list_exp.set_expanded(True)
        return False

    def _on_admin_list_wishes(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-wishes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Wunsch-Board konnte nicht geladen werden."
            wishes = extract_json_object_from_output(out).get("wishes") or []
            GLib.idle_add(self._render_loaded_wishes_ui, wishes)
            return True, f"{len(wishes)} Filmwunsch/Wünsche geladen!"

        self._run_background("Wunsch-Board laden", task)

    def _on_admin_set_wish_status(self, wish_id: str, new_status: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, _ = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "set-wish-status", "--worker-url", worker_url, "--vault-dir", vault_dir, "--wish-id", wish_id, "--status", new_status],
                repo_dir,
            )
            if rc != 0:
                return False, "Wunsch-Status konnte nicht aktualisiert werden."
            rc2, out2 = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-wishes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc2 == 0:
                try:
                    GLib.idle_add(self._render_loaded_wishes_ui, extract_json_object_from_output(out2).get("wishes") or [])
                except Exception:
                    pass
            return True, f"Wunsch {wish_id} → {new_status}"

        self._run_background("Wunsch-Status ändern", task)

    def _render_loaded_guest_passes_ui(self, passes: List[dict]) -> bool:
        for old in self._adm_guest_pass_rows:
            self.adm_guest_passes_list_exp.remove(old)
        self._adm_guest_pass_rows.clear()
        self.adm_guest_passes_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(passes)} Gastpass/Pässe in der Datenbank")
        )
        if not passes:
            r_empty = Adw.ActionRow(
                title=GLib.markup_escape_text("Keine Gastpässe vorhanden"),
                subtitle=GLib.markup_escape_text("Nutzer können zeitlich begrenzte 24h-/7d-Gastpässe direkt in der App teilen."),
            )
            self.adm_guest_passes_list_exp.add_row(r_empty)
            self._adm_guest_pass_rows.append(r_empty)
        else:
            now_ms = int(time.time() * 1000)
            for gp in passes[:40]:
                pid = str(gp.get("pass_id") or "")
                lbl = str(gp.get("label") or "").strip() or "Gast-Zugang"
                rev = int(gp.get("is_revoked") or 0) == 1
                pill_txt, pill_cls = guest_pass_status_pill_info(gp, now_ms=now_ms)
                dev = str(gp.get("device_id") or "")
                sub_txt = f"ID: {pid}" + (f" · Gerät: {dev[:12]}…" if dev else " · noch nicht eingelöst")
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(lbl),
                    subtitle=GLib.markup_escape_text(sub_txt),
                )
                sfx = Gtk.Box(orientation=Gtk.Orientation.HORIZONTAL, spacing=6, valign=Gtk.Align.CENTER)
                sfx.append(self._make_status_pill(pill_txt, pill_cls))
                if not rev:
                    b_rev = Gtk.Button(label="Widerrufen", valign=Gtk.Align.CENTER)
                    b_rev.add_css_class("destructive-action")
                    b_rev.connect("clicked", lambda _b, x=pid: self._on_admin_revoke_guest_pass(x))
                    sfx.append(b_rev)
                row.add_suffix(sfx)
                self.adm_guest_passes_list_exp.add_row(row)
                self._adm_guest_pass_rows.append(row)
        self.adm_guest_passes_list_exp.set_expanded(True)
        return False

    def _on_admin_list_guest_passes(self, _btn: Optional[Gtk.Button] = None) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-guest-passes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Gastpässe konnten nicht geladen werden."
            passes = extract_json_object_from_output(out).get("guest_passes") or []
            GLib.idle_add(self._render_loaded_guest_passes_ui, passes)
            return True, f"{len(passes)} Gastpass/Pässe geladen!"

        self._run_background("Gastpässe laden", task)

    def _on_admin_revoke_guest_pass(self, pass_id: str) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def _do() -> None:
            def task() -> Tuple[bool, str]:
                rc, _ = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "revoke-guest-pass", "--worker-url", worker_url, "--vault-dir", vault_dir, "--pass-id", pass_id],
                    repo_dir,
                )
                if rc != 0:
                    return False, "Gastpass-Widerruf fehlgeschlagen."
                rc2, out2 = self._exec_sync_host(
                    ["npx", "tsx", "scripts/admin-ops.ts", "list-guest-passes", "--worker-url", worker_url, "--vault-dir", vault_dir],
                    repo_dir,
                )
                if rc2 == 0:
                    try:
                        GLib.idle_add(self._render_loaded_guest_passes_ui, extract_json_object_from_output(out2).get("guest_passes") or [])
                    except Exception:
                        pass
                return True, f"Gastpass {pass_id} widerrufen!"

            self._run_background("Gastpass widerrufen", task)

        self._confirm_action(
            "Gastpass wirklich widerrufen?",
            f"Der Gastpass ({pass_id}) wird sofort gesperrt und verliert seinen Lesezugriff sowie Bot-Versand.",
            "Ja, widerrufen",
            _do,
        )

    def _on_window_close_cleanup(self, _win: Adw.ApplicationWindow) -> bool:
        self._stop_lan_beam_internal()
        return False

    def _refresh_offline_vault_summary_only(self) -> None:
        DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
        try:
            os.chmod(DEFAULT_OFFLINE_VAULT_DIR, 0o700)
        except Exception:
            pass
        usage = shutil.disk_usage(str(DEFAULT_OFFLINE_VAULT_DIR))
        free_gb = usage.free / (1024.0 ** 3)
        used_ratio = min(1.0, max(0.0, usage.used / float(usage.total or 1)))
        self.offline_disk_bar.set_value(used_ratio)

        src_dirs = [p for p in DEFAULT_OFFLINE_VAULT_DIR.iterdir() if p.is_dir() and re.match(r"^[a-zA-Z0-9_-]{1,64}$", p.name)]
        total_bytes = 0
        for sd in src_dirs:
            for f in sd.glob("chunk_*.bin"):
                total_bytes += f.stat().st_size
        used_mb = total_bytes / (1024.0 * 1024.0)
        brake_ok = usage.free >= OFFLINE_MIN_FREE_BYTES
        brake_txt = "✅ 1-GB-Notbremse OK" if brake_ok else "🛑 Weniger als 1 GB frei (Downloads gesperrt!)"
        self.offline_space_row.set_subtitle(
            GLib.markup_escape_text(f"{len(src_dirs)} Titel ({used_mb:.1f} MB verschlüsselt) · {free_gb:.1f} GB frei · {brake_txt}")
        )
        self.overview_antiban_row.set_subtitle("✅ Aktiv — 429-Auto-Pause (+20%), ≥3,5s Takt, Loop-Breaker &amp; Invite-RL")
        lan_txt = f" · 📡 LAN {self._lan_bound_endpoint}" if self._lan_bound_endpoint else ""
        self.overview_offline_row.set_subtitle(
            GLib.markup_escape_text(f"🧳 {len(src_dirs)} Titel ({used_mb:.1f} MB) · {free_gb:.1f} GB frei{lan_txt}")
        )
        self._sidebar_rows["offline"].set_subtitle(
            GLib.markup_escape_text("📡 LAN aktiv" if self._lan_bound_endpoint else f"🧳 {len(src_dirs)} Titel")
        )

    def _on_check_antiban_status(self, _btn: Gtk.Button) -> None:
        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()
        if not worker_url.startswith("https://"):
            self.show_toast("Bitte erst eine gültige Server-Adresse eintragen.")
            return

        def task() -> Tuple[bool, str]:
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-delivery-bots", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Bot-Status konnte nicht abgerufen werden."
            bots = extract_json_object_from_output(out).get("bots") or []
            now_ms = int(time.time() * 1000)
            paused = [b for b in bots if int(b.get("flood_until") or 0) > now_ms]
            msg = (
                f"⚠️ {len(paused)} von {len(bots)} Bots aktuell in automatischer 429-Schutzpause"
                if paused
                else f"✅ Alle {len(bots)} Pool-Bots frei (0 aktive 429-Pausen, Anti-Ban aktiv)"
            )
            GLib.idle_add(self.ab_live_status_row.set_subtitle, GLib.markup_escape_text(msg))
            return True, msg

        self._run_background("Anti-Ban & FloodWait-Check", task)

    def _render_offline_vault_list(self) -> bool:
        self._refresh_offline_vault_summary_only()
        for old in self._offline_vault_rows:
            self.offline_vault_list_exp.remove(old)
        self._offline_vault_rows.clear()
        src_dirs = sorted(
            [p for p in DEFAULT_OFFLINE_VAULT_DIR.iterdir() if p.is_dir() and re.match(r"^[a-zA-Z0-9_-]{1,64}$", p.name)],
            key=lambda p: p.name,
        )
        self.offline_vault_list_exp.set_subtitle(
            GLib.markup_escape_text(f"{len(src_dirs)} verschlüsselte(r) Titel im lokalen Koffer")
        )
        if not src_dirs:
            r_empty = Adw.ActionRow(
                title="Noch keine Offline-Titel auf diesem PC",
                subtitle="Lege verschlüsselte .bin-Chunks unter ~/.local/share/teleport-setup/offline_vault/<sourceId>/ ab.",
            )
            self.offline_vault_list_exp.add_row(r_empty)
            self._offline_vault_rows.append(r_empty)
        else:
            for sd in src_dirs:
                chunks = sorted(sd.glob("chunk_*.bin"))
                sz_mb = sum(c.stat().st_size for c in chunks) / (1024.0 * 1024.0)
                has_manifest = (sd / "manifest.json").is_file()
                row = Adw.ActionRow(
                    title=GLib.markup_escape_text(f"🔒 {sd.name}"),
                    subtitle=GLib.markup_escape_text(
                        f"{len(chunks)} verschlüsselte(r) Chunk(s) · {sz_mb:.1f} MB · Manifest: {'✅' if has_manifest else 'fehlt'}"
                    ),
                )
                b_del = Gtk.Button(icon_name="user-trash-symbolic", valign=Gtk.Align.CENTER)
                b_del.add_css_class("flat")
                b_del.connect("clicked", lambda _b, sid=sd.name: self._on_delete_offline_source(sid))
                row.add_suffix(b_del)
                self.offline_vault_list_exp.add_row(row)
                self._offline_vault_rows.append(row)
        self.offline_vault_list_exp.set_expanded(True)
        return False

    def _on_refresh_offline_vault(self, _btn: Optional[Gtk.Button] = None) -> None:
        self._render_offline_vault_list()
        self.show_toast("Offline-Koffer aktualisiert.")

    def _on_open_offline_vault_dir(self, _btn: Gtk.Button) -> None:
        DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
        try:
            launcher = Gtk.UriLauncher.new(DEFAULT_OFFLINE_VAULT_DIR.resolve().as_uri())
            launcher.launch(self, None, None)
        except Exception:
            try:
                subprocess.Popen(["xdg-open", str(DEFAULT_OFFLINE_VAULT_DIR.resolve())])
            except Exception as exc:
                self.show_toast(f"Ordner konnte nicht geöffnet werden: {exc}")

    def _on_import_offline_chunks(self, _btn: Gtk.Button) -> None:
        dialog = Gtk.FileDialog(title="Film-Ordner mit chunk_*.bin für PC-LAN-Beam wählen (Ordnername = source_id)")
        dialog.select_folder(self, None, self._on_import_offline_folder_selected)

    def _on_import_offline_folder_selected(self, dialog: Gtk.FileDialog, result: Gio.AsyncResult) -> None:
        try:
            gfile = dialog.select_folder_finish(result)
            if not gfile or not gfile.get_path():
                return
            src_dir = Path(gfile.get_path())
        except Exception:
            return

        source_id = src_dir.name
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", source_id):
            self.show_toast("Ordnername muss eine gültige source_id (a-z, A-Z, 0-9, _, -, max 64) sein.")
            return

        chunks = sorted([p for p in src_dir.glob("chunk_*.bin") if p.is_file()])
        if not chunks:
            self.show_toast("Keine chunk_*.bin Dateien im gewählten Ordner gefunden.")
            return

        def task() -> Tuple[bool, str]:
            DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
            needed = sum(c.stat().st_size for c in chunks)
            free_after = shutil.disk_usage(str(DEFAULT_OFFLINE_VAULT_DIR)).free - needed
            if free_after < OFFLINE_MIN_FREE_BYTES:
                return False, "Zu wenig Speicherplatz (1-GB-StatFs-Notbremse verhindert Import)."
            dest_dir = DEFAULT_OFFLINE_VAULT_DIR / source_id
            dest_dir.mkdir(parents=True, exist_ok=True)
            os.chmod(dest_dir, 0o700)
            for cf in chunks:
                dst = dest_dir / cf.name
                shutil.copy2(cf, dst)
                os.chmod(dst, 0o600)
            mf = src_dir / "manifest.json"
            if mf.is_file():
                shutil.copy2(mf, dest_dir / "manifest.json")
                os.chmod(dest_dir / "manifest.json", 0o600)
            GLib.idle_add(self._render_offline_vault_list)
            return True, f"{len(chunks)} verschlüsselte Chunks für „{source_id}“ importiert!"

        self._run_background("Offline-Chunks importieren", task)

    def _on_delete_offline_source(self, source_id: str) -> None:
        if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", source_id):
            return
        target = DEFAULT_OFFLINE_VAULT_DIR / source_id

        def _do_del() -> None:
            try:
                if target.exists():
                    shutil.rmtree(target)
                self._render_offline_vault_list()
                self.show_toast(f"Offline-Titel „{source_id}“ gelöscht.")
            except Exception as exc:
                self.show_toast(f"Löschen fehlgeschlagen: {exc}")

        self._confirm_action(
            f"Offline-Titel „{source_id}“ wirklich löschen?",
            "Alle lokal zwischengespeicherten verschlüsselten Chunks dieses Titels werden entfernt.",
            "Ja, löschen",
            _do_del,
        )

    def _on_verify_offline_vault_sha256(self, _btn: Gtk.Button) -> None:
        def task() -> Tuple[bool, str]:
            DEFAULT_OFFLINE_VAULT_DIR.mkdir(parents=True, exist_ok=True)
            checked = 0
            failed = 0
            no_manifest = 0
            for sd in DEFAULT_OFFLINE_VAULT_DIR.iterdir():
                if not sd.is_dir() or not re.match(r"^[a-zA-Z0-9_-]{1,64}$", sd.name):
                    continue
                mf_file = sd / "manifest.json"
                if not mf_file.is_file():
                    no_manifest += 1
                    continue
                try:
                    mf = json.loads(mf_file.read_text(encoding="utf-8"))
                    chunks = mf.get("chunks") if isinstance(mf, dict) else []
                    for ch in chunks or []:
                        idx = int(ch.get("index", -1))
                        exp_sha = str(ch.get("sha256") or "").strip().lower()
                        cfile = sd / f"chunk_{idx}.bin"
                        if idx < 0 or not exp_sha or not cfile.is_file():
                            continue
                        h = hashlib.sha256()
                        with open(cfile, "rb") as fh:
                            while True:
                                buf = fh.read(65536)
                                if not buf:
                                    break
                                h.update(buf)
                        checked += 1
                        if not hmac.compare_digest(h.hexdigest().lower(), exp_sha):
                            failed += 1
                            cfile.unlink(missing_ok=True)
                            self.append_log(f"⚠️ Korrupter Offline-Chunk entfernt: {sd.name}/chunk_{idx}.bin")
                except Exception as exc:
                    self.append_log(f"Manifest-Fehler ({sd.name}): {exc}")
                    failed += 1
            GLib.idle_add(self._render_offline_vault_list)
            if failed > 0:
                return False, f"{failed} beschädigte(r) Chunk(s) erkannt & gelöscht ({checked} geprüft)."
            return True, f"SHA-256 OK: {checked} Chunk(s) intakt (Titel ohne Manifest: {no_manifest})."

        self._run_background("Offline-Koffer SHA-256 prüfen", task)

    def _stop_lan_beam_internal(self) -> None:
        self._lan_stop_event.set()
        sock = self._lan_server_socket
        self._lan_server_socket = None
        self._lan_bound_endpoint = ""
        if sock is not None:
            try:
                sock.close()
            except Exception:
                pass

    def _on_copy_lan_beam_addr(self, _btn: Gtk.Button) -> None:
        if self._lan_bound_endpoint:
            self._copy_text_to_clipboard(self._lan_bound_endpoint, "Heim-WLAN-Beam-Adresse kopiert!")

    def _on_toggle_lan_beam(self, _btn: Gtk.Button) -> None:
        if self._lan_server_socket is not None:
            self._stop_lan_beam_internal()
            self.lan_toggle_btn.set_label("Beam starten")
            self.lan_copy_btn.set_sensitive(False)
            self.lan_beam_status_row.set_subtitle("⚪ Gestoppt")
            self._refresh_offline_vault_summary_only()
            self.show_toast("Heim-WLAN-Beam gestoppt.")
            return

        repo_dir = self.repo_dir_row.get_text().strip()
        vault_dir = self.vault_dir_row.get_text().strip()
        worker_url = self.worker_url_row.get_text().strip()

        def task() -> Tuple[bool, str]:
            lan_ip = find_local_lan_ipv4()
            if not lan_ip:
                return False, "Keine private RFC1918 Heim-WLAN-IP (192.168.*/10.*) gefunden."
            if not worker_url.startswith("https://"):
                return False, "Bitte erst Server-Adresse (https://…) konfigurieren."
            rc, out = self._exec_sync_host(
                ["npx", "tsx", "scripts/admin-ops.ts", "list-devices", "--worker-url", worker_url, "--vault-dir", vault_dir],
                repo_dir,
            )
            if rc != 0:
                return False, "Konnte erlaubte Geräte-Schlüssel nicht laden."
            devs = extract_json_object_from_output(out).get("devices") or []
            allowed_keys = filter_active_lan_beam_keys(devs)
            excluded_cnt = max(0, len([d for d in devs if isinstance(d, dict) and d.get("device_id")]) - len(allowed_keys))
            if excluded_cnt > 0:
                self.append_log(f"PC-LAN-Beam: {excluded_cnt} widerrufene(s) oder gesperrte(s) Gerät(e) strikt aus der Allowlist ausgeschlossen.")
            if not allowed_keys:
                return False, "Keine aktiven, nicht gesperrten Geräte mit Ed25519-Key gefunden — erst Gerät koppeln!"

            self._lan_allowed_keys = allowed_keys
            self._lan_stop_event.clear()
            srv = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
            srv.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            srv.settimeout(1.0)
            srv.bind((lan_ip, 0))
            srv.listen(16)
            self._lan_server_socket = srv
            port = srv.getsockname()[1]
            self._lan_bound_endpoint = f"{lan_ip}:{port}"
            seen_nonces: Dict[str, int] = {}
            nonce_lock = threading.Lock()

            def _serve_loop() -> None:
                while not self._lan_stop_event.is_set():
                    try:
                        conn, _addr = srv.accept()
                    except socket.timeout:
                        continue
                    except Exception:
                        break
                    threading.Thread(
                        target=self._handle_lan_beam_client,
                        args=(conn, repo_dir, allowed_keys, seen_nonces, nonce_lock),
                        daemon=True,
                    ).start()

            threading.Thread(target=_serve_loop, daemon=True).start()

            def _ui_up() -> bool:
                self.lan_toggle_btn.set_label("Stoppen")
                self.lan_copy_btn.set_sensitive(True)
                self.lan_beam_status_row.set_subtitle(
                    GLib.markup_escape_text(f"🟢 Aktiv auf {self._lan_bound_endpoint} ({len(allowed_keys)} Gerät(e) autorisiert, TPLAN1)")
                )
                self._refresh_offline_vault_summary_only()
                return False

            GLib.idle_add(_ui_up)
            return True, f"Heim-WLAN-Beam aktiv auf {self._lan_bound_endpoint}!"

        self._run_background("Heim-WLAN-Beam starten", task)

    def _handle_lan_beam_client(
        self,
        conn: socket.socket,
        repo_dir: str,
        allowed_keys: Dict[str, str],
        seen_nonces: Dict[str, int],
        nonce_lock: threading.Lock,
    ) -> None:
        try:
            conn.settimeout(5.0)
            line_bytes = b""
            while len(line_bytes) < 512:
                ch = conn.recv(1)
                if not ch or ch == b"\n":
                    break
                line_bytes += ch
            parts = line_bytes.decode("utf-8", "strict").strip().split(":")
            if len(parts) != 9 or parts[0] != "TPLAN1":
                return
            src_id, idx_s, off_s, len_s, dev_id, ts_s, nonce, sig_b64u = parts[1:]
            if not re.match(r"^[a-zA-Z0-9_-]{1,64}$", src_id) or not re.match(r"^[a-zA-Z0-9_-]{1,64}$", dev_id):
                return
            if not re.match(r"^[a-zA-Z0-9_-]{8,64}$", nonce) or not re.match(r"^[A-Za-z0-9_-]{86}$", sig_b64u):
                return
            pub_b64u = allowed_keys.get(dev_id)
            if not pub_b64u:
                return
            cidx, offset, req_len, ts_sec = int(idx_s), int(off_s), int(len_s), int(ts_s)
            now_sec = int(time.time())
            if cidx < 0 or offset < 0 or not (1 <= req_len <= 8 * 1024 * 1024) or abs(now_sec - ts_sec) > 30:
                return

            signing_input = f"TPLAN1:{src_id}:{cidx}:{offset}:{req_len}:{dev_id}:{ts_sec}:{nonce}"
            # Verify raw 32-byte Ed25519 signature cleanly via Node's native WebCrypto/node:crypto
            verify_js = (
                "const c=require('node:crypto');"
                "const p=Buffer.from(process.argv[1],'base64url');"
                "const spki=Buffer.concat([Buffer.from('302a300506032b6570032100','hex'),p]);"
                "const k=c.createPublicKey({key:spki,format:'der',type:'spki'});"
                "const ok=c.verify(null,Buffer.from(process.argv[2],'utf8'),k,Buffer.from(process.argv[3],'base64url'));"
                "process.exit(ok?0:1);"
            )
            cmd = build_host_command(["node", "-e", verify_js, pub_b64u, signing_input, sig_b64u], repo_dir)
            vr = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=3)
            if vr.returncode != 0:
                return

            with nonce_lock:
                cutoff = now_sec - 60
                for k in [k for k, v in seen_nonces.items() if v < cutoff]:
                    del seen_nonces[k]
                nk = f"{dev_id}:{nonce}"
                if nk in seen_nonces:
                    return
                seen_nonces[nk] = ts_sec

            chunk_file = DEFAULT_OFFLINE_VAULT_DIR / src_id / f"chunk_{cidx}.bin"
            if not chunk_file.is_file():
                return
            fsize = chunk_file.stat().st_size
            if offset >= fsize:
                return
            to_send = min(req_len, fsize - offset)
            conn.sendall(f"OK {to_send}\n".encode("utf-8"))
            with open(chunk_file, "rb") as fh:
                fh.seek(offset)
                rem = to_send
                while rem > 0:
                    buf = fh.read(min(65536, rem))
                    if not buf:
                        break
                    conn.sendall(buf)
                    rem -= len(buf)
        except Exception:
            pass
        finally:
            try:
                conn.close()
            except Exception:
                pass


class TelePortSetupApplication(Adw.Application):
    def __init__(self) -> None:
        super().__init__(application_id=APP_ID, flags=Gio.ApplicationFlags.DEFAULT_FLAGS)

    def do_activate(self) -> None:
        win = self.props.active_window
        if not win:
            win = TelePortSetupWindow(self)
        win.present()


def main() -> int:
    app = TelePortSetupApplication()
    try:
        return app.run(sys.argv)
    except KeyboardInterrupt:
        return 0


if __name__ == "__main__":
    raise SystemExit(main())
