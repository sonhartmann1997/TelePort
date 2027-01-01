"""TelePort Setup Studio — Telegram token/channel validators, catalog scanner & Bot API helpers."""

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

from studio_modules.helpers_core import DEFAULT_VAULT_DIR, HOME, redact_sensitive_log_text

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
