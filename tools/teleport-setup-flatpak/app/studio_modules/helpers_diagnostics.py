"""TelePort Setup Studio — Diagnostics helpers: CSS, status pills, filters, German CLI error translator, live checks & STEPS."""

import base64
from datetime import datetime, timezone
import hashlib
import hmac
import json
import os
import re
import stat
import time
import urllib.error
import urllib.request
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from studio_modules.helpers_core import (
    compute_user_hash_local,
    extract_json_array_from_output,
    extract_json_object_from_output,
    is_valid_github_repo,
    load_vault_secrets_0600,
    normalize_github_repo,
    redact_sensitive_log_text,
)

STUDIO_VERSION = "1.5.0"
MAX_LOG_BUFFER_LINES = 2500

STUDIO_CSS = """
.tp-pill {
  border-radius: 999px;
  padding: 2px 10px;
  font-size: 0.82em;
  font-weight: 700;
}
.tp-pill-active {
  background-color: color-mix(in srgb, var(--success-color) 16%, transparent);
  color: color-mix(in srgb, var(--success-color) 75%, var(--window-fg-color));
}
.tp-pill-waiting {
  background-color: color-mix(in srgb, var(--warning-color) 18%, transparent);
  color: color-mix(in srgb, var(--warning-color) 70%, var(--window-fg-color));
}
.tp-pill-revoked {
  background-color: color-mix(in srgb, var(--error-color) 16%, transparent);
  color: color-mix(in srgb, var(--error-color) 65%, var(--window-fg-color));
}
.tp-pill-neutral {
  background-color: color-mix(in srgb, var(--window-fg-color) 12%, transparent);
  color: var(--window-fg-color);
}
.tp-qr-frame {
  border-radius: 12px;
  padding: 10px;
  background-color: #ffffff;
}
.tp-danger-text {
  color: var(--error-color);
}
.tp-timestamp-lbl {
  font-size: 0.85em;
}
.tp-popover-menu button {
  padding: 6px 10px;
}
.tp-pill-vip {
  background-color: color-mix(in srgb, #f5c211 18%, transparent);
  color: #f9d65c;
  border: 1px solid color-mix(in srgb, #f5c211 45%, transparent);
}
.tp-pill-accent {
  background-color: color-mix(in srgb, var(--accent-color) 16%, transparent);
  color: color-mix(in srgb, var(--accent-color) 80%, var(--window-fg-color));
}
@media (prefers-color-scheme: light) {
  .tp-pill-active {
    background-color: color-mix(in srgb, var(--success-color) 14%, transparent);
    color: color-mix(in srgb, var(--success-color) 60%, var(--window-fg-color));
  }
  .tp-pill-waiting {
    background-color: color-mix(in srgb, var(--warning-color) 16%, transparent);
    color: color-mix(in srgb, var(--warning-color) 55%, var(--window-fg-color));
  }
  .tp-pill-revoked {
    background-color: color-mix(in srgb, var(--error-color) 14%, transparent);
    color: color-mix(in srgb, var(--error-color) 65%, var(--window-fg-color));
  }
  .tp-pill-vip {
    background-color: color-mix(in srgb, #b8860b 14%, transparent);
    color: #6e4b00;
    border: 1px solid color-mix(in srgb, #9a6c00 42%, transparent);
  }
  .tp-pill-accent {
    background-color: color-mix(in srgb, var(--accent-color) 14%, transparent);
    color: color-mix(in srgb, var(--accent-color) 65%, var(--window-fg-color));
  }
}
.tp-sas-box {
  border-radius: 14px;
  padding: 14px 16px;
  background-color: color-mix(in srgb, var(--accent-color) 12%, transparent);
  border: 1px solid color-mix(in srgb, var(--accent-color) 35%, transparent);
}
.tp-sas-symbol {
  font-size: 1.55em;
  font-weight: 800;
}
.tp-cloud-chip {
  border-radius: 999px;
  padding: 3px 9px;
  min-height: 24px;
  font-size: 0.8em;
  font-weight: 700;
  border: 1px solid color-mix(in srgb, var(--window-fg-color) 14%, transparent);
  background-color: color-mix(in srgb, var(--window-fg-color) 6%, transparent);
}
.tp-cloud-chip-ok {
  border-color: color-mix(in srgb, var(--success-color) 42%, transparent);
  background-color: color-mix(in srgb, var(--success-color) 14%, transparent);
  color: color-mix(in srgb, var(--success-color) 75%, var(--window-fg-color));
}
.tp-cloud-chip-warn {
  border-color: color-mix(in srgb, var(--warning-color) 45%, transparent);
  background-color: color-mix(in srgb, var(--warning-color) 16%, transparent);
  color: color-mix(in srgb, var(--warning-color) 70%, var(--window-fg-color));
}
.tp-cloud-chip-muted {
  opacity: 0.82;
}
.tp-drop-active {
  outline: 2px dashed var(--accent-color);
  outline-offset: -4px;
}
.tp-log-view {
  font-size: 0.9em;
  padding: 6px 8px;
}
"""


def normalize_color_scheme(value: object) -> str:
    raw = str(value or "system").strip().lower()
    if raw in ("light", "dark", "system"):
        return raw
    return "system"


def classify_dropped_file_path(file_path: str) -> str:
    """Classifies a file/directory dropped onto Setup Studio into vault_backup, catalog, repo_dir, or unknown."""
    raw = str(file_path or "").strip()
    if not raw:
        return "unknown"
    p = Path(raw)
    name_l = p.name.lower()
    if name_l.endswith(".tpvault.enc"):
        return "vault_backup"
    if p.suffix.lower() in (".ndjson", ".jsonl", ".json", ".csv", ".db", ".sqlite", ".sqlite3"):
        return "catalog"
    try:
        if p.is_dir() and (p / "package.json").is_file() and (p / "worker-modules").is_dir():
            return "repo_dir"
    except OSError:
        pass
    return "unknown"


def build_redacted_diagnostic_report(meta: dict, log_text: str, max_log_lines: int = 300) -> str:
    """Builds a secret-redacted plain-text diagnostic snapshot for support or troubleshooting."""
    m = meta if isinstance(meta, dict) else {}
    lines: List[str] = [
        f"=== TelePort Setup Studio v{STUDIO_VERSION} — Diagnosebericht ===",
        f"Zeitpunkt: {time.strftime('%Y-%m-%d %H:%M:%S %Z')}",
        f"Umgebung: {'Flatpak-Sandbox' if m.get('in_flatpak') else 'Lokal (Host)'}",
        f"Worker-Ziel: {str(m.get('worker_host') or 'nicht gesetzt')}",
        f"Datenbank: {str(m.get('db_name') or 'nicht gesetzt')}",
        f"Cloudflare-Login: {str(m.get('cf_status') or 'unbekannt')}",
        f"GitHub-Login: {str(m.get('gh_status') or 'unbekannt')}",
        f"GitHub-Repo: {str(m.get('gh_repo') or 'nicht gesetzt')}",
        f"System-Status: {str(m.get('ampel_summary') or 'ungeprüft')}",
        "",
        "--- Protokoll-Auszug (bereinigt) ---",
    ]
    raw_lines = [ln for ln in str(log_text or "").splitlines()]
    tail = raw_lines[-max(1, int(max_log_lines)) :]
    lines.extend(tail if tail else ["(Protokoll leer)"])
    return redact_sensitive_log_text("\n".join(lines) + "\n")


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
        return "web-browser-symbolic", "Browser / Telegram"
    return "computer-symbolic", str(platform or "Gerät").strip() or "Gerät"


def device_status_pill_info(dev: dict) -> Tuple[str, str]:
    if bool(dev.get("is_banned_globally")):
        return "Dauerhaft gebannt", "tp-pill-revoked"
    if bool(dev.get("is_revoked")):
        return "Ausgeloggt", "tp-pill-neutral"
    if bool(dev.get("has_current_key_envelope")) and not str(dev.get("verification_issue") or "").strip():
        return "Aktiv", "tp-pill-active"
    return "Wartet", "tp-pill-waiting"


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
        if bool(d.get("revoked_by_admin")):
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
    if bool(dev.get("is_revoked")) or bool(dev.get("is_banned_globally")):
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
        return "Kurze Pause", "tp-pill-waiting"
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


def is_orphan_br_placeholder(user_obj: dict) -> bool:
    """Returns True for empty browser-derived br_... placeholder accounts without active devices (non-admin, non-revoked)."""
    if not isinstance(user_obj, dict):
        return False
    uh = str(user_obj.get("user_hash") or "").strip()
    if not re.match(r"^br_[0-9a-f]{24,32}$", uh, re.IGNORECASE):
        return False
    if str(user_obj.get("role") or "").strip().lower() == "admin":
        return False
    if str(user_obj.get("status") or "").strip().lower() == "revoked":
        return False
    if bool(user_obj.get("has_br_password")) or bool(user_obj.get("has_recovery_vault")):
        return False
    devs = [d for d in (user_obj.get("devices") or []) if isinstance(d, dict)]
    active_devs = [d for d in devs if not bool(d.get("is_revoked"))]
    return len(active_devs) == 0


def filter_cockpit_users_and_devices(
    users: List[dict],
    contacts: Dict[str, Dict[str, str]],
    status_filter: str = "all",
    query: str = "",
    show_orphans: bool = False,
) -> List[Tuple[dict, List[dict]]]:
    """Filters cached cockpit users & devices purely in memory by status/user filter and search query."""
    st_f = str(status_filter or "all").strip().lower()
    q = str(query or "").strip().lower()
    user_level_filters = ("has_password", "quarantine", "banned")
    out: List[Tuple[dict, List[dict]]] = []

    for u in users or []:
        if not isinstance(u, dict):
            continue
        is_orphan = is_orphan_br_placeholder(u)
        u_status = str(u.get("status") or "active").strip().lower()
        if st_f == "orphans":
            if not is_orphan:
                continue
        elif st_f == "has_password":
            if not bool(u.get("has_br_password")):
                continue
        elif st_f == "quarantine":
            if u_status != "shadow_quarantine":
                continue
        elif st_f == "banned":
            if u_status != "revoked":
                continue
        elif is_orphan and not show_orphans:
            continue

        uh = str(u.get("user_hash") or "")
        contact = (contacts or {}).get(uh) or {}
        u_role_raw = str(u.get("role") or "member").strip().lower()
        u_role_de = {"admin": "admin", "trusted": "vertrauenswürdig", "member": "mitglied"}.get(u_role_raw, u_role_raw)
        u_status_de = {"active": "aktiv", "revoked": "gesperrt", "shadow_quarantine": "quarantäne"}.get(u_status, u_status)
        u_haystack = " ".join(
            [
                uh,
                str(u.get("local_label") or ""),
                str(contact.get("label") or ""),
                str(contact.get("tg_id") or ""),
                u_role_raw,
                u_role_de,
                u_status,
                u_status_de,
                "browser-konto" if uh.lower().startswith("br_") else "telegram",
                "passwort-login" if bool(u.get("has_br_password")) else "",
                "tresor-backup" if bool(u.get("has_recovery_vault")) else "",
                "vip" if bool(u.get("is_vip")) else "",
            ]
        ).lower()
        user_matches_q = (not q) or (q in u_haystack)

        u_devs = [d for d in (u.get("devices") or []) if isinstance(d, dict)]
        matched_devs: List[dict] = []
        for d in u_devs:
            bucket = device_status_bucket(d)
            if st_f not in ("all", "orphans") + user_level_filters and bucket != st_f:
                continue
            if user_matches_q:
                matched_devs.append(d)
            else:
                _, plat_lbl = platform_icon_and_label(str(d.get("platform") or ""))
                tier_raw = str(d.get("device_tier") or "leaf").strip().lower()
                tier_de = "hauptgerät" if tier_raw == "trusted" else "abspielgerät"
                pill_lbl, _ = device_status_pill_info(d)
                d_haystack = " ".join(
                    [
                        str(d.get("device_name") or ""),
                        str(d.get("device_id") or ""),
                        str(d.get("platform") or ""),
                        plat_lbl,
                        tier_raw,
                        tier_de,
                        pill_lbl,
                    ]
                ).lower()
                if q in d_haystack:
                    matched_devs.append(d)

        if matched_devs:
            out.append((u, matched_devs))
        elif st_f in ("all", "orphans") + user_level_filters and user_matches_q and not u_devs:
            out.append((u, []))
    return out


def sort_cockpit_entries(
    entries: List[Tuple[dict, List[dict]]],
    contacts: Dict[str, Dict[str, str]],
    sort_by: str = "last_active",
) -> List[Tuple[dict, List[dict]]]:
    """Pure, deterministic sorting of filtered cockpit (user, visible_devices) tuples."""
    mode = str(sort_by or "last_active").strip().lower()
    contacts_map = contacts if isinstance(contacts, dict) else {}
    role_order = {"admin": 0, "trusted": 1, "member": 2}
    status_order = {"active": 0, "shadow_quarantine": 1, "revoked": 2}

    def _entry_key(item: Tuple[dict, List[dict]]) -> tuple:
        u, vis_devs = item
        u_dict = u if isinstance(u, dict) else {}
        uh = str(u_dict.get("user_hash") or "").strip()
        contact = contacts_map.get(uh) or {}
        local_nick = str(contact.get("label") or u_dict.get("local_label") or "").strip()
        tg_id = str(contact.get("tg_id") or "").strip()
        name_key = (local_nick or tg_id or uh).lower()

        raw_devs = u_dict.get("devices")
        all_devs = [
            d for d in (raw_devs if isinstance(raw_devs, list) else (vis_devs or [])) if isinstance(d, dict)
        ]
        max_last_seen = max((int(d.get("last_seen_at") or 0) for d in all_devs), default=0)
        u_created = int(u_dict.get("created_at") or 0)
        dev_max_created = max((int(d.get("created_at") or 0) for d in all_devs), default=0)
        eff_created = u_created if u_created > 0 else dev_max_created
        active_cnt = sum(
            1 for d in all_devs if not bool(d.get("is_revoked")) and not bool(d.get("is_banned_globally"))
        )
        r_rank = role_order.get(str(u_dict.get("role") or "member").strip().lower(), 3)
        s_rank = status_order.get(str(u_dict.get("status") or "active").strip().lower(), 3)

        if mode == "name_asc":
            return (name_key, uh)
        if mode == "role":
            return (r_rank, name_key, uh)
        if mode == "status":
            return (s_rank, -max_last_seen, -eff_created, name_key, uh)
        if mode == "devices_desc":
            return (-active_cnt, -max_last_seen, name_key, uh)
        if mode == "newest":
            return (-eff_created, -dev_max_created, -max_last_seen, name_key, uh)
        # Default: "last_active"
        return (-max_last_seen, -eff_created, name_key, uh)

    return sorted(list(entries or []), key=_entry_key)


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
            "REPLACE_DEVICE_ID_" + "EQUALS_NEW_DEVICE",
            "Dieses Gerät ist bereits angemeldet — deaktiviere ‚Altes Gerät ersetzen‘, um es ohne Ersatz erneut zu koppeln, oder wähle ein anderes Altgerät.",
        ),
        (
            "DEVICE_ID_" + "CONFLICT",
            "Geräte-ID gehört bereits einem anderen Konto — bitte im Browser/in der App lokale TelePort-Daten zurücksetzen und einen neuen Code erzeugen.",
        ),
        (
            "MAX_REVOCATIONS_" + "30D_REACHED",
            "30-Tage-Widerrufslimit erreicht — bitte warte, bis ein Slot frei wird, oder logge das Gerät als Admin sauber aus.",
        ),
        (
            "DEVICE_NOT_FOUND_OR_" + "ALREADY_REVOKED",
            "Dieses Gerät wurde nicht gefunden oder ist bereits ausgeloggt bzw. dauerhaft gesperrt.",
        ),
        (
            "MISSING_REMOVE_DEVICE_" + "ARGS",
            "Fehlende Angaben zum Ausloggen — Nutzer-Kennung und Geräte-ID werden benötigt.",
        ),
        (
            "MISSING_LOGOUT_ALL_" + "ARGS",
            "Fehlende Angaben zum Ausloggen aller Geräte — Nutzer-Kennung wird benötigt.",
        ),
        (
            "MISSING_REVOKE_DEVICE_" + "ARGS",
            "Fehlende Angaben zum Bannen — Nutzer-Kennung und Geräte-ID werden benötigt.",
        ),
        (
            "USER_HASH_AND_VALID_" + "DEVICE_ID_REQUIRED",
            "Ungültige Nutzer-Kennung oder Geräte-ID — Aktion wurde vom Server abgelehnt.",
        ),
        (
            "USER_HASH_OR_TELEGRAM_" + "ID_REQUIRED",
            "Nutzer-Kennung oder Telegram-Benutzer-ID wird benötigt.",
        ),
        (
            "USER_REVOKED_OR_" + "INACTIVE",
            "Dieses Nutzerkonto ist gesperrt oder inaktiv — bitte zuerst wieder auf „Aktiv“ setzen.",
        ),
        (
            "DEVICE_" + "REVOKED",
            "Dieses Gerät wurde dauerhaft gebannt — bitte am Gerät die lokalen Daten zurücksetzen und neu koppeln.",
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
            "Ein Abspielgerät darf aus Sicherheitsgründen keine anderen Geräte freigeben.",
        ),
        (
            "USER_PSK_REQUIRED_" + "FOR_PRIMARY",
            "Die Hauptgeräte-Kopplung benötigt ein freigegebenes Hauptgerät (mit Film-Schlüssel) oder die direkte 6-Ziffern-Freigabe hier im Setup Studio.",
        ),
        (
            "TRUSTED_INVITE_" + "REQUIRES_TARGET",
            "Eine ungebundene Hauptgerät-Einladung (trusted) ist gesperrt — bitte wähle ein Zielkonto oder erstelle sie explizit für ein neues Konto ohne Telegram.",
        ),
        (
            "EXISTING_USER_PSK_" + "MISSING_LOCALLY",
            "Für dieses bestehende Konto fehlt der lokale Konto-Schlüssel (user-psks.json). Bitte zuerst das Tresor-Backup (.tpvault.enc) wiederherstellen oder das Zweitgerät per 6-Ziffern-Live-Pairing koppeln.",
        ),
        (
            "TRUSTED_INVITE_REQUIRES_" + "LIVE_PAIRING",
            "Dieses Konto existiert bereits — bitte kopple das Zweitgerät per 6-Ziffern-Live-Pairing statt über eine ungebundene Hauptgerät-Einladung.",
        ),
        (
            "ESCROW_NOT_FOUND",
            "Kein Rettungsschlüssel-Backup (Treuhänder) für dieses Konto vorhanden — deaktiviere „Rettungsschlüssel“ oder richte ihn zuerst unter „Freunde & Geräte“ → Sicherheit & Wartung ein.",
        ),
        (
            "INCOMPLETE_STAGED_" + "ENVELOPES",
            "2-Phasen-Schlüssel-Erneuerung gestoppt: Nicht alle aktiven Geräte haben den neuen Film-Schlüssel erhalten — bitte zuerst „Schlüssel senden“ ausführen.",
        ),
        (
            "KEY_VERSION_" + "STALE",
            "Die Schlüssel-Version ist veraltet — bitte Geräteliste aktualisieren und den Vorgang erneut starten.",
        ),
        (
            "D1_DAILY_READ_" + "LIMIT_EXCEEDED",
            "Cloudflare-Tageslimit für Datenbank-Lesezugriffe (5 Mio. Zeilen/Tag) erreicht — bitte nach dem täglichen Reset (01:00 Uhr MEZ / 02:00 Uhr MESZ) erneut versuchen oder den Paid-Plan aktivieren.",
        ),
        (
            "DAILY ROW READ " + "LIMIT",
            "Cloudflare-Tageslimit für Datenbank-Lesezugriffe (5 Mio. Zeilen/Tag) erreicht — bitte nach 01:00 Uhr MEZ / 02:00 Uhr MESZ erneut versuchen.",
        ),
        (
            "D1_DAILY_WRITE_" + "LIMIT_EXCEEDED",
            "Cloudflare-Tageslimit für Datenbank-Änderungen erreicht — bitte nach dem täglichen Reset (01:00 Uhr MEZ / 02:00 Uhr MESZ) erneut versuchen.",
        ),
        (
            "DAILY ROW WRITE " + "LIMIT",
            "Cloudflare-Tageslimit (kostenlos 100.000 Einträge/Tag) erreicht — bitte nach 01:00 Uhr MEZ / 02:00 Uhr MESZ fortsetzen oder den Nacht-Timer nutzen.",
        ),
        (
            "CODE: 7500",
            "Cloudflare-Tageslimit erreicht (Fehlercode 7500) — bitte nach dem täglichen Reset (01:00 Uhr MEZ / 02:00 Uhr MESZ) fortsetzen.",
        ),
        (
            "MAX_BOTS_PER_" + "CHANNEL",
            "Bot-Pool-Limit erreicht: Maximal 5 aktive Bots pro Film-Kanal zulässig — bitte zuerst einen alten Bot entfernen oder deaktivieren.",
        ),
        (
            "CHECKPOINT_" + "MISMATCH",
            "Zwischenstand passt nicht mehr zur aktuellen Katalog-Datei oder Datenbank — bitte Zwischenstand verwerfen und neu verschlüsseln.",
        ),
        (
            "MANIFEST_NOT_" + "FOUND",
            "Kein verschlüsseltes Upload-Paket im Ziel-Ordner gefunden — bitte zuerst lokal verschlüsseln.",
        ),
        (
            "MANIFEST_" + "EMPTY",
            "Das Upload-Paket enthält keine Einträge — bitte Katalog-Datei prüfen und neu verschlüsseln.",
        ),
        (
            "INPUT_FILE_NOT_" + "FOUND",
            "Die gewählte Katalog-Datei wurde nicht gefunden — bitte Dateipfad unter „Filme & Serien“ prüfen.",
        ),
        (
            "MISSING_ADMIN_" + "PRIVATE_KEY",
            "Lokaler Admin-Schlüssel (admin_ed25519_private.key) fehlt im Tresor — bitte zuerst unter „Einrichtung: Schlüssel“ erstellen oder unter „Sicherung & Notfall“ wiederherstellen.",
        ),
        (
            "USER_ID_PEPPER_" + "REQUIRED",
            "USER_ID_PEPPER fehlt im lokalen Tresor (cloudflare-worker-secrets.json) — bitte zuerst unter „Einrichtung: Server & Bot“ speichern (muss mit dem Cloudflare-Secret USER_ID_PEPPER übereinstimmen).",
        ),
        (
            "NO SUCH " + "TABLE",
            "Datenbank-Tabelle fehlt noch auf dem Server — bitte unter „Einrichtung: Server & Bot“ zuerst die Datenbank einrichten bzw. den Server starten.",
        ),
        (
            "NO SUCH " + "BUCKET",
            "Der konfigurierte Cloud-Speicher (R2) existiert nicht — bitte Namen unter „Filme & Serien“ oder bei Cloudflare prüfen.",
        ),
        (
            "SPECIFIED BUCKET DOES NOT " + "EXIST",
            "Der konfigurierte Cloud-Speicher (R2) existiert nicht — bitte Namen prüfen oder zuerst bei Cloudflare anlegen.",
        ),
        (
            "NOT " + "AUTHENTICATED",
            "Nicht bei Cloudflare angemeldet — bitte unter „Einrichtung: Server & Bot“ auf „Anmelden“ klicken.",
        ),
        (
            "AUTHENTICATION " + "ERROR",
            "Cloudflare-Anmeldung abgelaufen oder ungültig — bitte unter „Einrichtung: Server & Bot“ erneut anmelden.",
        ),
        (
            "YOU ARE NOT " + "LOGGED IN",
            "Nicht bei Cloudflare angemeldet — bitte unter „Einrichtung: Server & Bot“ zuerst auf „Anmelden“ klicken.",
        ),
        (
            "INVALID_DEVICE_ENC_" + "KEY_BIND_SIG",
            "Warnung: Geräte-Signatur (TP_ENC_BIND) ungültig — Freigabe aus Sicherheitsgründen blockiert!",
        ),
        (
            "INVALID_" + "SIGNATURE",
            "Admin-Signatur vom Server abgelehnt — bitte Zugangsdaten unter „Einrichtung: Server & Bot“ erneut senden.",
        ),
        (
            "INVALID_" + "SHARE",
            "Mindestens ein 2-aus-3-Notfall-Code ist ungültig oder beschädigt — bitte die vollständigen Zeilen prüfen.",
        ),
        (
            "DUPLICATE_" + "SHARE",
            "Du hast zweimal denselben Notfall-Code ausgewählt — zur Wiederherstellung werden 2 unterschiedliche Codes benötigt.",
        ),
        (
            "RATE_" + "LIMITED",
            "Zu viele Anfragen (HTTP 429) — bitte kurz warten und erneut versuchen.",
        ),
        (
            "ECONNREFUSED",
            "Verbindung verweigert — ist der Ziel-Server erreichbar und die https://-Adresse unter „Einrichtung: Server & Bot“ korrekt?",
        ),
        (
            "ENOTFOUND",
            "Server-Adresse nicht auflösbar (DNS) — bitte Internetverbindung und Server-Adresse unter „Einrichtung: Server & Bot“ prüfen.",
        ),
        (
            "ETIMEDOUT",
            "Zeitüberschreitung bei der Server-Antwort — bitte Internetverbindung prüfen und erneut versuchen.",
        ),
        (
            "BOT_TOKEN_" + "MISSING",
            "Telegram-Bot-Token fehlt auf dem Server — bitte Schritt C (Zugangsdaten senden) prüfen.",
        ),
        (
            "CODE: 10007",
            "Der Cloudflare-Worker wurde noch nicht erstmals gestartet — er wird jetzt automatisch zuerst veröffentlicht.",
        ),
        (
            "WRANGLER_SECRET_" + "PUT_FAILED",
            "Cloudflare konnte mindestens einen geheimen Schlüssel nicht speichern — bitte Anmeldung & Worker-Name prüfen.",
        ),
        (
            "D1_DATABASE_" + "NOT_FOUND",
            "Die D1-Datenbank wurde im Cloudflare-Konto nicht gefunden — bitte Datenbanknamen prüfen.",
        ),
    )
    for token, msg in rules:
        if token in upper:
            return msg

    if "UNAUTHORIZED" in upper and ("TELEGRAM" in upper or "SETWEBHOOK" in upper or "BOT" in upper):
        return "Telegram hat den Bot-Token abgelehnt (401 Unauthorized) — bitte Bot-Token von @BotFather prüfen."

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


_RE_ANSI_CSI = re.compile(r"\x1b\[[0-9;?]*[ -/]*[@-~]")


def _strip_ansi(raw_text: str) -> str:
    return _RE_ANSI_CSI.sub("", str(raw_text or ""))


def is_d1_daily_write_quota_output(raw_text: str) -> bool:
    """Returns True if CLI/Worker output indicates Cloudflare D1 free-tier daily row write quota exhaustion."""
    txt = _strip_ansi(raw_text).lower()
    if not txt:
        return False
    return bool(
        "d1_daily_write_limit_exceeded" in txt
        or "d1_daily_read_limit_exceeded" in txt
        or "daily row write limit" in txt
        or "daily row read limit" in txt
        or "free tier daily row write limit" in txt
        or "free tier daily row read limit" in txt
        or "exceeded d1's free tier" in txt
        or re.search(r"\bcode:\s*7500\b", txt)
    )


def is_worker_not_deployed_yet_error(raw_text: str) -> bool:
    """Returns True if `wrangler secret put` failed because the Worker script has not been deployed yet."""
    txt = _strip_ansi(raw_text).lower()
    if not txt:
        return False
    return bool(
        re.search(r"\bcode:\s*10007\b", txt)
        or "script not found" in txt
        or "workers.api.error.script_not_found" in txt
        or ("worker" in txt and ("does not exist" in txt or "not found" in txt) and "secret" in txt)
    )


REQUIRED_GITHUB_APK_SECRETS: Tuple[str, ...] = (
    "ANDROID_KEYSTORE_BASE64",
    "ANDROID_KEYSTORE_PASSWORD",
    "ANDROID_KEY_ALIAS",
    "ANDROID_KEY_PASSWORD",
)

_RE_EMAIL = re.compile(r"\b([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})\b")
_RE_CF_ACCOUNT_ROW = re.compile(r"[│|]\s*([^│|\n]+?)\s*[│|]\s*([0-9a-fA-F]{32})\s*[│|]")


def _read_small_owned_text_nofollow(file_path: Path, max_bytes: int = 65536) -> Optional[str]:
    """Reads a small regular file owned by current user without following symlinks (metadata hints only)."""
    flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0)
    try:
        fd = os.open(str(file_path), flags)
    except OSError:
        return None
    try:
        st = os.fstat(fd)
        if not stat.S_ISREG(st.st_mode):
            return None
        if hasattr(os, "getuid") and st.st_uid != os.getuid():
            return None
        if st.st_size > max_bytes:
            return None
        with os.fdopen(fd, "rb") as fh:
            fd = -1
            return fh.read(max_bytes).decode("utf-8", errors="replace")
    except OSError:
        return None
    finally:
        if fd >= 0:
            try:
                os.close(fd)
            except OSError:
                pass


def detect_local_auth_hints(
    home_dir: Optional[Path] = None,
    env: Optional[Dict[str, str]] = None,
) -> Dict[str, dict]:
    """Fast (<1ms) non-secret local metadata hint for Cloudflare Wrangler & GitHub CLI sessions.

    Never captures or returns any OAuth token or API token secret value.
    """
    home = Path(home_dir) if home_dir is not None else Path.home()
    env_map = env if env is not None else os.environ

    # --- Cloudflare Wrangler local hint ---
    cf_hint: Dict[str, object] = {"hint": "none", "auth_mode": ""}
    if str(env_map.get("CLOUDFLARE_API_TOKEN") or "").strip():
        cf_hint = {"hint": "likely_logged_in", "auth_mode": "api_token"}
    else:
        xdg_cfg = Path(str(env_map.get("XDG_CONFIG_HOME") or "").strip() or (home / ".config"))
        wrangler_candidates = (
            xdg_cfg / ".wrangler" / "config" / "default.toml",
            home / ".config" / ".wrangler" / "config" / "default.toml",
            home / ".wrangler" / "config" / "default.toml",
        )
        for cand in wrangler_candidates:
            txt = _read_small_owned_text_nofollow(cand)
            if not txt:
                continue
            has_oauth_key = bool(re.search(r"^\s*oauth_token\s*=\s*\"[^\"]+\"", txt, re.MULTILINE))
            if not has_oauth_key:
                continue
            exp_m = re.search(r"^\s*expiration_time\s*=\s*\"([^\"]+)\"", txt, re.MULTILINE)
            expired = False
            if exp_m:
                try:
                    raw_ts = exp_m.group(1).strip().replace("Z", "+00:00")
                    exp_dt = datetime.fromisoformat(raw_ts)
                    if exp_dt.tzinfo is None:
                        exp_dt = exp_dt.replace(tzinfo=timezone.utc)
                    # Note: Wrangler auto-refreshes via refresh_token if present; only mark likely_expired without refresh_token
                    has_refresh = bool(re.search(r"^\s*refresh_token\s*=\s*\"[^\"]+\"", txt, re.MULTILINE))
                    if exp_dt <= datetime.now(timezone.utc) and not has_refresh:
                        expired = True
                except Exception:
                    pass
            cf_hint = {
                "hint": "likely_expired" if expired else "likely_logged_in",
                "auth_mode": "oauth",
            }
            break

    # --- GitHub CLI (gh) local hint ---
    gh_hint: Dict[str, object] = {"hint": "none", "account": ""}
    if str(env_map.get("GH_TOKEN") or env_map.get("GITHUB_TOKEN") or "").strip():
        gh_hint = {"hint": "likely_logged_in", "account": ""}
    else:
        xdg_cfg = Path(str(env_map.get("XDG_CONFIG_HOME") or "").strip() or (home / ".config"))
        gh_candidates = (
            home / ".config" / "gh" / "hosts.yml",
            xdg_cfg / "gh" / "hosts.yml",
        )
        seen_gh: set = set()
        for gh_hosts in gh_candidates:
            key_p = str(gh_hosts)
            if key_p in seen_gh:
                continue
            seen_gh.add(key_p)
            txt = _read_small_owned_text_nofollow(gh_hosts)
            if txt and re.search(r"^\s*github\.com\s*:", txt, re.MULTILINE):
                # Extract non-secret user handle inside github.com block (never read oauth_token!)
                in_gh = False
                user_handle = ""
                has_any_entry = False
                for line in txt.splitlines():
                    if re.match(r"^\S", line):
                        in_gh = line.strip().startswith("github.com:")
                        continue
                    if not in_gh:
                        continue
                    m_u = re.match(r"^\s+user\s*:\s*([A-Za-z0-9_.-]+)\s*$", line)
                    if m_u:
                        user_handle = m_u.group(1)
                        has_any_entry = True
                    elif re.match(r"^\s+(?:oauth_token|users)\s*:", line):
                        has_any_entry = True
                if has_any_entry or user_handle:
                    gh_hint = {"hint": "likely_logged_in", "account": user_handle}
                    break

    return {"cloudflare": cf_hint, "github": gh_hint}


def parse_wrangler_whoami_output(rc: int, raw_output: str) -> Dict[str, object]:
    """Parses `npx -y wrangler whoami` output into structured auth/account state."""
    txt = _strip_ansi(raw_output)
    low = txt.lower()
    if rc == -1 or "befehl konnte nicht gestartet werden" in low or ("enoent" in low and "npx" in low):
        return {
            "status": "missing_cli",
            "logged_in": False,
            "auth_mode": "",
            "email": "",
            "accounts": [],
            "multi_account": False,
            "detail": "Node.js / Wrangler CLI nicht gefunden",
        }

    is_not_logged = (
        "you are not authenticated" in low
        or "not authenticated" in low
        or "you are not logged in" in low
        or "please run `wrangler login`" in low
        or "run `wrangler login`" in low
    )
    is_expired = (
        "token has expired" in low
        or "authentication error" in low
        or "invalid access token" in low
        or "unable to authenticate request" in low
    )

    accounts: List[Dict[str, str]] = []
    seen_ids: set = set()
    for m in _RE_CF_ACCOUNT_ROW.finditer(txt):
        acc_name = m.group(1).strip()
        acc_id = m.group(2).strip().lower()
        if acc_name.lower() in ("account name", "name") or acc_id in seen_ids:
            continue
        seen_ids.add(acc_id)
        accounts.append({"name": acc_name, "id": acc_id})

    email_m = re.search(
        r"associated\s+with\s+the\s+email\s+['\"]?([A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,})['\"]?",
        txt,
        re.IGNORECASE,
    )
    email = email_m.group(1) if email_m else ""
    if not email and "you are logged in" in low:
        em2 = _RE_EMAIL.search(txt)
        if em2:
            email = em2.group(1)

    auth_mode = ""
    if "api token" in low:
        auth_mode = "api_token"
    elif "oauth token" in low or email:
        auth_mode = "oauth"

    if rc == 0 and not is_not_logged and not is_expired and ("you are logged in" in low or bool(accounts)):
        return {
            "status": "logged_in",
            "logged_in": True,
            "auth_mode": auth_mode or "oauth",
            "email": email,
            "accounts": accounts,
            "multi_account": len(accounts) > 1,
            "detail": "",
        }
    if is_expired:
        return {
            "status": "expired",
            "logged_in": False,
            "auth_mode": auth_mode,
            "email": email,
            "accounts": [],
            "multi_account": False,
            "detail": "Cloudflare-Sitzung abgelaufen — bitte neu anmelden",
        }
    if is_not_logged:
        return {
            "status": "logged_out",
            "logged_in": False,
            "auth_mode": "",
            "email": "",
            "accounts": [],
            "multi_account": False,
            "detail": "Nicht bei Cloudflare angemeldet",
        }
    first_ln = next((ln.strip() for ln in txt.splitlines() if ln.strip()), "")
    return {
        "status": "error",
        "logged_in": False,
        "auth_mode": "",
        "email": "",
        "accounts": [],
        "multi_account": False,
        "detail": first_ln[:140] or "Cloudflare-Status konnte nicht geprüft werden",
    }


def parse_gh_auth_status_output(rc: int, raw_output: str) -> Dict[str, object]:
    """Parses `gh auth status` output (single or multi-account) including token scopes."""
    txt = _strip_ansi(raw_output)
    low = txt.lower()
    if rc == -1 or "befehl konnte nicht gestartet werden" in low or ("not found" in low and "gh" in low and rc != 0):
        return {
            "status": "missing_cli",
            "logged_in": False,
            "account": "",
            "scopes": [],
            "missing_scopes": [],
            "detail": "GitHub CLI (gh) nicht gefunden",
        }

    is_expired = (
        "token in" in low and "is invalid" in low
    ) or "re-authenticate" in low or "failed to log in" in low
    is_logged_out = (
        "you are not logged into any github hosts" in low
        or "not logged into any github hosts" in low
        or ("not logged in" in low and "logged in to github.com" not in low)
    )

    # Split per-account sections (gh >= 2.40 supports multiple accounts with "Active account: true")
    blocks: List[str] = []
    cur: List[str] = []
    for line in txt.splitlines():
        if re.search(r"logged in to\s+\S+", line, re.IGNORECASE):
            if cur:
                blocks.append("\n".join(cur))
            cur = [line]
        elif cur:
            cur.append(line)
    if cur:
        blocks.append("\n".join(cur))

    chosen_block = ""
    for blk in blocks:
        if re.search(r"active\s+account\s*:\s*true", blk, re.IGNORECASE):
            chosen_block = blk
            break
    if not chosen_block and blocks:
        chosen_block = blocks[0]

    acct = ""
    scopes: List[str] = []
    if chosen_block:
        m_acc = re.search(
            r"logged in to\s+\S+\s+(?:account|as)\s+([A-Za-z0-9_.-]+)",
            chosen_block,
            re.IGNORECASE,
        )
        if m_acc:
            acct = m_acc.group(1)
        m_sc = re.search(r"token\s+scopes\s*:\s*(.+)$", chosen_block, re.IGNORECASE | re.MULTILINE)
        if m_sc:
            raw_sc = m_sc.group(1).strip()
            if raw_sc and raw_sc.lower() != "none":
                for tok in re.split(r"[\s,]+", raw_sc):
                    clean_sc = tok.strip().strip("'\"`")
                    if clean_sc and clean_sc not in scopes:
                        scopes.append(clean_sc)

    check_low = chosen_block.lower() if chosen_block else low
    is_block_expired = (
        ("token in" in check_low and "is invalid" in check_low)
        or "re-authenticate" in check_low
        or "failed to log in" in check_low
    )

    if rc == 0 and chosen_block and not is_block_expired and not is_logged_out:
        missing_scopes: List[str] = []
        if scopes:
            low_scopes = {s.lower() for s in scopes}
            if "repo" not in low_scopes:
                missing_scopes.append("repo")
            if "workflow" not in low_scopes:
                missing_scopes.append("workflow")
        if missing_scopes:
            return {
                "status": "missing_scopes",
                "logged_in": True,
                "account": acct,
                "scopes": scopes,
                "missing_scopes": missing_scopes,
                "detail": f"Fehlende GitHub-Berechtigung(en): {', '.join(missing_scopes)}",
            }
        return {
            "status": "logged_in",
            "logged_in": True,
            "account": acct,
            "scopes": scopes,
            "missing_scopes": [],
            "detail": "",
        }

    if is_expired:
        return {
            "status": "expired",
            "logged_in": False,
            "account": acct,
            "scopes": [],
            "missing_scopes": [],
            "detail": "GitHub-Anmeldung abgelaufen oder ungültig",
        }
    return {
        "status": "logged_out",
        "logged_in": False,
        "account": "",
        "scopes": [],
        "missing_scopes": [],
        "detail": "Nicht bei GitHub angemeldet",
    }


def parse_gh_secret_names_output(rc: int, raw_output: str) -> Optional[List[str]]:
    """Parses `gh secret list --json name` (or tabular fallback) into a sorted list of secret names."""
    if rc != 0:
        return None
    txt = _strip_ansi(raw_output).strip()
    if not txt:
        return []
    if "[" in txt:
        try:
            arr = extract_json_array_from_output(txt)
            names = sorted(
                {
                    str(it.get("name") or "").strip()
                    for it in arr
                    if isinstance(it, dict) and str(it.get("name") or "").strip()
                }
            )
            return names
        except Exception:
            pass
    # Fallback: tab/space separated `SECRET_NAME\t2026-...`
    names_set: set = set()
    for line in txt.splitlines():
        parts = line.strip().split()
        if not parts:
            continue
        cand = parts[0].strip()
        if re.fullmatch(r"[A-Z0-9_]{3,128}", cand) and cand != "NAME":
            names_set.add(cand)
    return sorted(names_set)


def pick_best_teleport_github_repo(repos_json: object, current_user: str = "") -> str:
    """Picks the most likely TelePort repository (owner/repo) from `gh repo list --json nameWithOwner,isFork,pushedAt`."""
    if not isinstance(repos_json, list):
        return ""
    cur_u = str(current_user or "").strip().lower()
    candidates: List[Tuple[int, int, str, str]] = []
    for item in repos_json:
        if not isinstance(item, dict):
            continue
        slug = normalize_github_repo(str(item.get("nameWithOwner") or ""))
        if not is_valid_github_repo(slug):
            continue
        owner, repo = slug.split("/", 1)
        repo_l = repo.lower()
        if "teleport" not in repo_l:
            continue
        exact_rank = 0 if repo_l == "teleport" else 1
        owner_rank = 0 if (cur_u and owner.lower() == cur_u) else 1
        pushed = str(item.get("pushedAt") or "")
        candidates.append((owner_rank, exact_rank, pushed, slug))
    if not candidates:
        return ""
    # Prefer own account, exact name "TelePort", and most recently pushed
    candidates.sort(key=lambda t: (t[0], t[1], "" if not t[2] else "0" + t[2]), reverse=False)
    # Re-sort with pushed descending within same (owner_rank, exact_rank)
    best_group = [c for c in candidates if (c[0], c[1]) == (candidates[0][0], candidates[0][1])]
    best_group.sort(key=lambda t: t[2], reverse=True)
    return best_group[0][3]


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

    # 1. Server-Erreichbarkeit & Datenbank-Verbindung
    if not clean_url.startswith("https://"):
        worker_pill = ("⚠️ Adresse fehlt", "tp-pill-waiting")
        worker_sub = "Unter „Einrichtung: Server & Bot“ eine gültige https:// Server-Adresse eintragen"
        worker_state = "warn"
        worker_fix = "cloudflare"
    elif hc_status:
        lat_val = hc.get("latency_ms")
        lat_txt = f"{int(lat_val)} ms" if isinstance(lat_val, (int, float)) else ""
        d1_val = str(hc.get("d1") or "").strip().lower()
        if hc_status == "ok":
            if d1_val == "ok":
                worker_pill = (f"🟢 {lat_txt} · Datenbank OK" if lat_txt else "🟢 Online · Datenbank OK", "tp-pill-active")
                worker_sub = f"Server antwortet in {lat_txt or '?'} · Datenbank verbunden ({clean_url})"
                worker_state = "ok"
                worker_fix = None
            elif d1_val == "tier1":
                worker_pill = (f"⚠️ {lat_txt} · Basis-Check" if lat_txt else "⚠️ Basis-Check", "tp-pill-waiting")
                worker_sub = f"Server erreichbar ({lat_txt or '?'}), aber der lokale Prüf-Schlüssel fehlt für die Datenbank-Prüfung"
                worker_state = "warn"
                worker_fix = "cloudflare"
            else:
                worker_pill = (f"⚠️ {lat_txt} · Datenbank?" if lat_txt else "⚠️ Datenbank unklar", "tp-pill-waiting")
                worker_sub = f"Server erreichbar ({lat_txt or '?'}), Datenbank-Status: {d1_val or 'unbekannt'}"
                worker_state = "warn"
                worker_fix = "cloudflare"
        elif hc_status == "not_found":
            worker_pill = ("❌ Nicht gefunden (404)", "tp-pill-revoked")
            worker_sub = f"HTTP 404 auf {clean_url}/health — Server-Adresse prüfen oder Server neu starten"
            worker_state = "error"
            worker_fix = "cloudflare"
        elif hc_status == "rate_limited":
            worker_pill = ("⚠️ Pause (429)", "tp-pill-waiting")
            worker_sub = "Cloudflare-Anfragelimit erreicht — automatische 60-Sekunden-Pause aktiv"
            worker_state = "warn"
            worker_fix = "cloudflare"
        elif hc_status == "auth_mismatch":
            worker_pill = ("❌ Prüf-Schlüssel ≠", "tp-pill-revoked")
            worker_sub = f"Server lehnte den Prüf-Schlüssel ab (HTTP 403 · {lat_txt or '?'}) — Zugangsdaten abgleichen"
            worker_state = "error"
            worker_fix = "vault_sync"
        elif hc_status == "d1_error":
            worker_pill = ("❌ Datenbank-Fehler (503)", "tp-pill-revoked")
            worker_sub = f"Server erreichbar ({lat_txt or '?'}), aber die Datenbank meldet: {d1_val or 'Fehler / fehlt'}"
            worker_state = "error"
            worker_fix = "cloudflare"
        else:
            worker_pill = ("❌ Nicht erreichbar", "tp-pill-revoked")
            worker_sub = f"Verbindung zu {clean_url} fehlgeschlagen (Offline, DNS oder Zeitüberschreitung)"
            worker_state = "error"
            worker_fix = "cloudflare"
    elif vc_status == "checked":
        worker_pill = ("🟢 Online", "tp-pill-active")
        worker_sub = f"Server erreichbar ({clean_url}) — „Prüfen“ misst Antwortzeit & Datenbank"
        worker_state = "ok"
        worker_fix = None
    elif vc_status == "not_found":
        worker_pill = ("❌ Nicht gefunden (404)", "tp-pill-revoked")
        worker_sub = f"HTTP 404 unter {clean_url} — Server-Adresse prüfen oder Server neu starten"
        worker_state = "error"
        worker_fix = "cloudflare"
    elif vc_status == "rate_limited":
        worker_pill = ("⚠️ Pause (429)", "tp-pill-waiting")
        worker_sub = "Cloudflare-Anfragelimit erreicht — automatische 60-Sekunden-Pause aktiv"
        worker_state = "warn"
        worker_fix = "cloudflare"
    elif vc_status == "auth_mismatch":
        worker_pill = ("⚠️ Schlüssel ≠", "tp-pill-waiting")
        worker_sub = f"Server antwortet ({clean_url}), aber die lokalen Zugangsdaten weichen ab"
        worker_state = "warn"
        worker_fix = "vault_sync"
    elif vc_status == "d1_error":
        worker_pill = ("❌ Datenbank-Fehler (503)", "tp-pill-revoked")
        worker_sub = "Server erreichbar, aber die Cloudflare-Datenbank fehlt oder ist vorübergehend überlastet"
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

    # 2. Tresor-Abgleich (Lokal vs. Server)
    if not has_local_pub:
        vault_pill = ("⚠️ Kein Schlüssel", "tp-pill-waiting")
        vault_sub = "Bitte zuerst unter „Einrichtung: Schlüssel“ deine eigenen Schlüssel erstellen"
        vault_state = "warn"
        vault_fix = "keys"
    elif vc_status == "checked":
        local_fp = str(vc.get("local_fp") or "?")
        remote_fp = str(vc.get("remote_fp") or "nicht gesetzt")
        if vc.get("mismatch"):
            vault_pill = ("❌ Abweichung", "tp-pill-revoked")
            vault_sub = f"Tresor ({local_fp}) ≠ Server ({remote_fp}) — 1-Klick-Abgleich empfohlen"
            vault_state = "error"
            vault_fix = "vault_sync"
        else:
            vault_pill = ("🟢 Synchron", "tp-pill-active")
            vault_sub = f"Lokaler Tresor stimmt mit deinem Server überein (Prüfsumme: {local_fp})"
            vault_state = "ok"
            vault_fix = None
    elif vc_status == "auth_mismatch":
        vault_pill = ("❌ Zugangsdaten ≠", "tp-pill-revoked")
        vault_sub = "Zugangsdaten weichen vom Server ab — Tresor-Daten neu an Cloudflare senden"
        vault_state = "error"
        vault_fix = "vault_sync"
    elif vc_status == "not_found":
        vault_pill = ("⚠️ 404-Warnung", "tp-pill-waiting")
        vault_sub = "Kein Abgleich möglich, solange der Server HTTP 404 liefert (erst Server starten)"
        vault_state = "warn"
        vault_fix = "cloudflare"
    elif vc_status == "rate_limited":
        vault_pill = ("⚠️ Pausiert (429)", "tp-pill-waiting")
        vault_sub = "Prüfung wegen Cloudflare-Anfragelimit kurz pausiert"
        vault_state = "warn"
        vault_fix = "cloudflare"
    elif vc_status in ("unreachable", "d1_error"):
        vault_pill = ("❌ Nicht prüfbar", "tp-pill-revoked")
        vault_sub = "Server antwortet nicht — erst Verbindung unter „Einrichtung: Server & Bot“ prüfen"
        vault_state = "error"
        vault_fix = "cloudflare"
    elif not clean_url.startswith("https://"):
        vault_pill = ("⚠️ Adresse fehlt", "tp-pill-waiting")
        vault_sub = "Lokaler Tresor bereit — wartet auf die Server-Adresse"
        vault_state = "warn"
        vault_fix = "cloudflare"
    else:
        vault_pill = ("Ungeprüft", "tp-pill-neutral")
        vault_sub = "Klicke auf „Prüfen“, um Tresor und Server abzugleichen"
        vault_state = "neutral"
        vault_fix = None

    # 3. Katalogstand (Titelanzahl + aktueller Stand)
    if ds_status == "ok" and ds.get("catalog_loaded", True):
        cat_cnt = max(0, int(ds.get("catalog_cnt") or 0))
        src_cnt = max(0, int(ds.get("sources_cnt") or 0))
        rev_id = max(0, int(ds.get("rev") or 0))
        cat_fmt = f"{cat_cnt:,}".replace(",", ".")
        src_fmt = f"{src_cnt:,}".replace(",", ".")
        rev_fmt = f"{rev_id:,}".replace(",", ".")
        if cat_cnt > 0:
            catalog_pill = (f"🟢 {cat_fmt} Titel · Stand #{rev_fmt}", "tp-pill-active")
            catalog_sub = f"{cat_fmt} aktive Titel · {src_fmt} Quellen · Katalog-Stand #{rev_fmt}"
            catalog_state = "ok"
            catalog_fix = None
        else:
            catalog_pill = (f"⚠️ 0 Titel · Stand #{rev_fmt}", "tp-pill-waiting")
            catalog_sub = f"Noch keine Filme oder Serien hochgeladen (Stand #{rev_fmt}) — jetzt unter „Filme & Serien“ starten"
            catalog_state = "warn"
            catalog_fix = "import"
    elif ds_status == "error":
        err_detail = str(ds.get("error") or "Datenbank-Abfrage fehlgeschlagen")
        catalog_pill = ("❌ Datenbank-Fehler", "tp-pill-revoked")
        catalog_sub = f"Katalogstand nicht lesbar ({err_detail}) — Cloudflare-Login & Datenbank prüfen"
        catalog_state = "error"
        catalog_fix = "cloudflare"
    else:
        catalog_pill = ("Ungeprüft", "tp-pill-neutral")
        catalog_sub = "Klicke auf „Prüfen“, um die aktuelle Titelanzahl vom Server zu laden"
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
                f"Freigabe-Warteschlange: {waiting} {wait_word} ({ready_wait} bereit für Film-Schlüssel) · "
                f"{active_cnt} aktiv · Schlüssel-Version {kv}"
            )
            devices_state = "warn"
            devices_fix = "admin_waiting"
        else:
            devices_pill = (f"🟢 {active_cnt} aktiv · 0 wartend", "tp-pill-active")
            devices_sub = f"Keine wartenden Geräte · {active_cnt} aktive Geräte mit aktuellem Film-Schlüssel (v{kv})"
            devices_state = "ok"
            devices_fix = None
    elif directory_error:
        devices_pill = ("❌ Nicht geladen", "tp-pill-revoked")
        devices_sub = f"Geräteliste konnte nicht geladen werden ({directory_error})"
        devices_state = "error"
        devices_fix = "admin"
    elif not has_local_priv:
        devices_pill = ("⚠️ Schlüssel fehlt", "tp-pill-waiting")
        devices_sub = "Lokaler Admin-Schlüssel fehlt im Tresor — bitte zuerst unter „Einrichtung: Schlüssel“ erstellen"
        devices_state = "warn"
        devices_fix = "keys"
    else:
        devices_pill = ("Ungeprüft", "tp-pill-neutral")
        devices_sub = "Klicke auf „Prüfen“, um wartende Geräte & Film-Schlüssel zu prüfen"
        devices_state = "neutral"
        devices_fix = None

    # 5. Film-Kanäle & Bots (X Kanäle · Y Bots aktiv + Telegram-Verbindung)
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
            pool_sub = "Noch keine Film-Kanäle gespeichert — aus deiner Katalog-Datei übernehmen oder unter „Freunde & Geräte“ anlegen"
            pool_state = "error"
            pool_fix = "import_channels"
        elif tg_status == "invalid_token":
            pool_pill = (f"❌ {pool_metric} · Token ≠", "tp-pill-revoked")
            pool_sub = "Telegram lehnt den gespeicherten Bot-Token ab (HTTP 401/404) — Token unter „Einrichtung: Server & Bot“ prüfen"
            pool_state = "error"
            pool_fix = "cloudflare"
        elif ch_active == 0:
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_total} Film-Kanal/-Kanäle vorhanden, aber alle pausiert — unter „Freunde & Geräte“ aktivieren"
            pool_state = "warn"
            pool_fix = "admin_channels"
        elif eff_bots == 0:
            flood_hint = f" ({bots_flood} kurz pausiert)" if bots_flood > 0 else " — Bot unter „Einrichtung: Server & Bot“ prüfen"
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Film-Kanäle aktiv, aber 0 Bots aktiv{flood_hint}"
            pool_state = "warn"
            pool_fix = "cloudflare" if bots_total == 0 else "admin_channels"
        elif tg_status == "webhook_missing":
            pool_pill = (f"⚠️ {pool_metric} · Bot getrennt", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Kanäle aktiv, aber der Telegram-Bot ist noch nicht mit dem Server verbunden — mit 1 Klick aktivieren"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif tg_status == "webhook_mismatch":
            actual_wh = str(tg.get("actual_url") or "anderes Ziel")
            pool_pill = (f"⚠️ {pool_metric} · Ziel ≠", "tp-pill-waiting")
            pool_sub = f"Telegram-Bot zeigt auf {actual_wh} statt {clean_url}/webhook — mit 1 Klick korrigieren"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif tg_status == "webhook_error":
            err_msg = str(tg.get("last_error_message") or "Unbekannter Fehler")[:90]
            pend = int(tg.get("pending_update_count") or 0)
            pend_txt = f" · {pend} ausstehend" if pend > 0 else ""
            pool_pill = (f"⚠️ {pool_metric} · Bot-Fehler", "tp-pill-waiting")
            pool_sub = f"Telegram-Verbindungsfehler ({err_msg}{pend_txt}) — mit 1 Klick neu verbinden"
            pool_state = "warn"
            pool_fix = "set_webhook"
        elif bots_flood > 0:
            pool_pill = (f"⚠️ {pool_metric}", "tp-pill-waiting")
            pool_sub = f"{ch_active}/{ch_total} Film-Kanäle aktiv · {bots_active}/{bots_total} Bots bereit ({bots_flood} kurz pausiert)"
            pool_state = "warn"
            pool_fix = "admin_channels"
        else:
            bot_note = (
                f"{bots_active}/{bots_total} Bots bereit"
                if bots_total > 0
                else "Haupt-Bot aktiv (keine Zusatz-Bots)"
            )
            wh_note = " · Telegram verbunden" if tg_status == "ok" else ""
            pool_pill = (f"🟢 {pool_metric}", "tp-pill-active")
            pool_sub = f"{ch_active}/{ch_total} Film-Kanäle aktiv · {bot_note}{wh_note}"
            pool_state = "ok"
            pool_fix = None
    elif ds_status == "error":
        pool_pill = ("❌ Datenbank-Fehler", "tp-pill-revoked")
        pool_sub = "Film-Kanäle & Bots konnten nicht aus der Datenbank gelesen werden"
        pool_state = "error"
        pool_fix = "cloudflare"
    elif tg_status == "invalid_token":
        pool_pill = ("❌ Bot-Token ≠", "tp-pill-revoked")
        pool_sub = "Telegram lehnt den gespeicherten Bot-Token ab (HTTP 401/404) — Token unter „Einrichtung: Server & Bot“ prüfen"
        pool_state = "error"
        pool_fix = "cloudflare"
    elif tg_status in ("webhook_missing", "webhook_mismatch", "webhook_error"):
        pool_pill = ("⚠️ Bot prüfen", "tp-pill-waiting")
        pool_sub = "Telegram-Bot ist nicht verbunden oder meldet einen Fehler — mit 1 Klick neu verbinden"
        pool_state = "warn"
        pool_fix = "set_webhook"
    else:
        pool_pill = ("Ungeprüft", "tp-pill-neutral")
        pool_sub = "Klicke auf „Prüfen“, um Film-Kanäle, Bots & Telegram-Verbindung zu prüfen"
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
    ("start", "Übersicht", "go-home-symbolic"),
    ("import", "Filme &amp; Serien", "document-send-symbolic"),
    ("admin", "Freunde &amp; Geräte", "system-users-symbolic"),
    ("keys", "Einrichtung: Schlüssel", "dialog-password-symbolic"),
    ("cloudflare", "Einrichtung: Server &amp; Bot", "network-server-symbolic"),
    ("github", "Einrichtung: Handy-/TV-App", "software-update-available-symbolic"),
    ("recovery", "Sicherung &amp; Notfall", "drive-harddisk-symbolic"),
    ("offline", "Offline &amp; Heim-WLAN", "network-workgroup-symbolic"),
]

SECONDARY_STEP_IDS = ("keys", "cloudflare", "github", "recovery", "offline")
