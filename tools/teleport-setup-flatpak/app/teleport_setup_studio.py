#!/usr/bin/env python3
"""
TelePort Setup Studio — Entrypoint (GTK4 / Libadwaita).

Modularized into `studio_modules/` for maintainability & AI context efficiency:
  - helpers_core.py        Constants, 0600 vault/contacts, QR encoder, channel scanner, config & wrangler
  - helpers_diagnostics.py CSS, status pills, filters, CLI error translator, live checks & STEPS
  - mixin_shell_ampel.py   Shell, navigation, live ampel, channel banner, logs & host runner
  - mixin_pages_setup.py   UI builders: Overview, Keys, Server & Bot, App Build, Films & Series
  - mixin_pages_ops.py     UI builders: Friends & Devices, Recovery & Backup, Offline & Home-WLAN
  - mixin_setup_actions.py Keygen, backup, Cloudflare/D1/KV/secrets/deploy, GitHub & API checks
  - mixin_admin_cockpit.py Admin stats, VIP QR dialog, device/user/channel management & live logs
  - mixin_import_r2.py     Delta import, timers, catalog wizard, R2 snapshot & 1-click upload
  - mixin_vip_keys.py      VIP invites, 6-digit live pairing, club cards, epoch rotation & escrow
  - mixin_ops_offline.py   D1 backup, health/bot setup, bots/mesh/shamir/wishes/guests & LAN beam
"""

import socket
import sys
import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

import gi

gi.require_version("Gtk", "4.0")
gi.require_version("Adw", "1")
from gi.repository import Adw, Gio, GLib, Gtk  # noqa: E402

_APP_DIR = str(Path(__file__).resolve().parent)
if _APP_DIR not in sys.path:
    sys.path.insert(0, _APP_DIR)

from studio_modules.helpers_core import (  # noqa: E402, F401
    ANSI_ESCAPE_RE,
    APP_ID,
    APP_NAME,
    BOT_TOKEN_RE,
    CONFIG_DIR,
    CONFIG_FILE,
    DEFAULT_BACKUP_DIR,
    DEFAULT_CHUNKS_DIR,
    DEFAULT_OFFLINE_VAULT_DIR,
    DEFAULT_STATE_FILE,
    DEFAULT_VAULT_DIR,
    FORBIDDEN_VAULT_CF_KEYS,
    GITHUB_REPO_FULL_RE,
    HOME,
    IN_FLATPAK,
    LOCAL_GH_BIN,
    MAX_AUTO_DETECTED_CHANNELS,
    OFFLINE_MIN_FREE_BYTES,
    STUDIO_LOG_FILE,
    TMDB_JWT_RE,
    _RE_CHANNEL_ID_CANON,
    build_host_command,
    build_storage_channels_insert_ignore_sql,
    build_storage_channels_upsert_sql,
    compute_user_hash_local,
    detect_android_apk_version,
    detect_catalog_ndjson_path,
    detect_default_repo_dir,
    detect_github_repo_from_git,
    encode_qr_matrix,
    extract_json_array_from_output,
    extract_json_object_from_output,
    extract_kv_namespace_id_from_output,
    extract_telegram_bot_token,
    extract_telegram_bot_tokens,
    extract_tmdb_jwt_bearer,
    extract_workers_dev_url_from_output,
    fetch_telegram_bot_updates_chats,
    fetch_telegram_bot_username,
    filter_active_lan_beam_keys,
    find_local_lan_ipv4,
    gh_binary,
    is_tmdb_jwt_bearer,
    is_valid_github_repo,
    is_valid_telegram_bot_token,
    load_admin_contacts_0600,
    load_config,
    load_vault_secrets_0600,
    merge_bot_usernames_csv,
    normalize_github_repo,
    normalize_telegram_channel_id,
    read_project_settings,
    redact_sensitive_log_text,
    sanitize_channel_ids_input,
    sanitize_delivery_bot_tokens_input,
    save_admin_contact_0600,
    save_config,
    save_vault_secrets_0600,
    scan_channel_ids_from_catalog,
    strip_ansi_escapes,
    sync_wrangler_d1_id,
    sync_wrangler_github_apk_vars,
    sync_wrangler_kv_id,
    sync_wrangler_vars,
    upsert_admin_contact_by_hash_0600,
    validate_admin_ids_csv,
    validate_allowed_origins_csv,
    validate_https_url,
)
from studio_modules.helpers_diagnostics import (  # noqa: E402, F401
    SECONDARY_STEP_IDS,
    STEPS,
    STUDIO_CSS,
    bot_status_pill_info,
    build_admin_tma_boot_session_token,
    channel_status_pill_info,
    check_telegram_webhook_live,
    check_vault_pubkey_against_worker,
    check_worker_health_live,
    classify_cli_http_warning,
    count_user_revocations_30d,
    device_status_bucket,
    device_status_pill_info,
    filter_cockpit_users_and_devices,
    format_relative_last_seen,
    guest_pass_status_pill_info,
    invite_status_pill_info,
    is_orphan_br_placeholder,
    normalize_admin_pubkey_b64u,
    platform_icon_and_label,
    proposal_status_pill_info,
    sort_cockpit_entries,
    summarize_live_ampel,
    translate_teleport_cli_error,
    wish_status_pill_info,
)
from studio_modules.mixin_admin_cockpit import AdminCockpitMixin  # noqa: E402
from studio_modules.mixin_import_r2 import ImportR2Mixin  # noqa: E402
from studio_modules.mixin_ops_offline import OpsOfflineMixin  # noqa: E402
from studio_modules.mixin_pages_ops import PagesOpsMixin  # noqa: E402
from studio_modules.mixin_pages_setup import PagesSetupMixin  # noqa: E402
from studio_modules.mixin_setup_actions import SetupActionsMixin  # noqa: E402
from studio_modules.mixin_shell_ampel import ShellAmpelMixin  # noqa: E402
from studio_modules.mixin_vip_keys import VipKeysMixin  # noqa: E402


class TelePortSetupWindow(
    ShellAmpelMixin,
    PagesSetupMixin,
    PagesOpsMixin,
    SetupActionsMixin,
    AdminCockpitMixin,
    ImportR2Mixin,
    VipKeysMixin,
    OpsOfflineMixin,
    Adw.ApplicationWindow,
):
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
        self._adm_sort_by: str = "last_active"
        self._adm_show_orphans: bool = False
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
        self._lan_keys_lock = threading.Lock()
        self._lan_state_lock = threading.Lock()
        self._import_state_lock = threading.Lock()
        self._last_preview_chunks: Optional[int] = None
        self._last_preview_input_file: str = ""
        self._upload_resume_systemd_active: bool = False
        self._upload_resume_reg_gen: int = 0
        self._adm_bot_lookup_timer_id: Optional[int] = None
        self._adm_bot_lookup_gen: int = 0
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
        self.sidebar_tools_btn.set_tooltip_text("Einrichtung (Schlüssel, Server & Bot, App) & Notfall-Werkzeuge ein-/ausblenden")
        self.sidebar_tools_btn.connect("toggled", self._on_toggle_sidebar_tools)
        sidebar_box.append(self.sidebar_tools_btn)

        sidebar_toolbar.set_content(sidebar_box)
        self.split_view.set_sidebar(Adw.NavigationPage.new(sidebar_toolbar, "Menü"))

        # --- Right Content Pane ---
        content_toolbar = Adw.ToolbarView()
        content_header = Adw.HeaderBar()
        self.content_title = Adw.WindowTitle(title="Übersicht", subtitle="Dein aktueller Status auf einen Blick")
        content_header.set_title_widget(self.content_title)
        self.header_all_green_btn = Gtk.Button(label="Prüfen")
        self.header_all_green_btn.set_visible(False)
        self.header_all_green_btn.connect("clicked", self._on_header_all_green_clicked)
        init_expert = bool(self.cfg.get("expert_mode", False))
        self.expert_mode_btn = Gtk.ToggleButton(label="Erweitert")
        self.expert_mode_btn.add_css_class("flat")
        self.expert_mode_btn.set_tooltip_text("Zeigt oder versteckt Profi-Werkzeuge")
        self.expert_mode_btn.set_active(init_expert)
        self.expert_mode_btn.connect("toggled", self._on_toggle_expert_mode)
        content_header.pack_end(self.expert_mode_btn)
        self.spinner = Gtk.Spinner()
        self.spinner.set_visible(False)
        content_header.pack_end(self.spinner)
        content_toolbar.add_top_bar(content_header)

        self.vault_mismatch_banner = Adw.Banner()
        self.vault_mismatch_banner.set_title(GLib.markup_escape_text("Lokaler Schlüssel weicht vom Server ab"))
        self.vault_mismatch_banner.set_button_label("Jetzt abgleichen")
        self.vault_mismatch_banner.set_revealed(False)
        self.vault_mismatch_banner.connect("button-clicked", self._on_vault_mismatch_banner_clicked)
        content_toolbar.add_top_bar(self.vault_mismatch_banner)

        self.storage_channels_banner = Adw.Banner()
        self.storage_channels_banner.set_title(
            GLib.markup_escape_text("Noch keine Film-Kanäle hinterlegt — aus deiner Katalog-Datei übernehmen")
        )
        self.storage_channels_banner.set_button_label("Kanäle übernehmen")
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

        # Restore saved expert_mode preference (defaults to calm everyday view)
        self._apply_expert_mode(init_expert)
        self.sidebar_list.select_row(self._sidebar_rows["start"])
        self._load_all_fields_from_vault()
        self._refresh_autofill_status()
        self.append_log("TelePort Setup Studio gestartet. Gespeicherte Tresor-Daten wurden automatisch geladen.")
        GLib.timeout_add(450, self._schedule_silent_vault_sync_check)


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
    main()
