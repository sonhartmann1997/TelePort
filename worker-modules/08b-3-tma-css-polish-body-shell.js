      /* Taktiles Tap-/Klick-Feedback für Desktop & Mobile (auf TV bewusst deaktiviert für 0-Transition 60 FPS) */
      body:not([data-device="tv"]) .btn:active:not(:disabled),
      body:not([data-device="tv"]) :is(.ff-tab-btn, .f-pill, .media-mode-tab, .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-btn-play-white, .detail-btn-glass):active {
        transform: scale(0.97);
        transition-duration: 90ms;
      }

      /* Ruhige, Theme-bewusste Custom-Scrollbars für Modals, Sidebar & Suchvorschläge (nicht auf TV) */
      body:not([data-device="tv"]) :is(.modal, .sidebar-body, .sidebar-right-subpanel, .rm-entries-scroll, .search-autocomplete-box) {
        scrollbar-width: thin;
        scrollbar-color: rgba(148, 163, 184, 0.28) transparent;
      }
      body:not([data-device="tv"]) .modal::-webkit-scrollbar,
      body:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar,
      body:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar,
      body:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar,
      body:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar {
        width: 6px;
        height: 6px;
      }
      body:not([data-device="tv"]) .modal::-webkit-scrollbar-track,
      body:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-track,
      body:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-track,
      body:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-track,
      body:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-track {
        background: transparent;
      }
      body:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb,
      body:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb,
      body:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb,
      body:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb,
      body:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb {
        background: rgba(148, 163, 184, 0.28);
        border-radius: 999px;
      }
      @media (hover: hover) {
        body:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb:hover,
        body:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb:hover,
        body:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb:hover,
        body:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb:hover,
        body:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb:hover {
          background: rgba(56, 189, 248, 0.55);
        }
      }
      body[data-theme="cyberpunk"]:not([data-device="tv"]) :is(.modal, .sidebar-body, .sidebar-right-subpanel, .rm-entries-scroll, .search-autocomplete-box) {
        scrollbar-color: rgba(0, 240, 255, 0.55) #070316;
      }
      body[data-theme="light"]:not([data-device="tv"]) .modal,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-body,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-right-subpanel,
      body[data-theme="light"]:not([data-device="tv"]) .rm-entries-scroll,
      body[data-theme="light"]:not([data-device="tv"]) .search-autocomplete-box {
        scrollbar-color: rgba(15, 23, 42, 0.24) transparent;
      }
      body[data-theme="light"]:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb,
      body[data-theme="light"]:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb,
      body[data-theme="light"]:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb {
        background: rgba(15, 23, 42, 0.22);
      }
      @media (hover: hover) {
        body[data-theme="light"]:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb:hover,
        body[data-theme="light"]:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb:hover,
        body[data-theme="light"]:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb:hover,
        body[data-theme="light"]:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb:hover,
        body[data-theme="light"]:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb:hover {
          background: rgba(2, 132, 199, 0.52);
        }
      }

      /* Automatischer & optionaler Lite-Performance-Modus (wie am TV: 0 Blur, 0 Schatten, 60fps auf schwachen Smartphones/Tablets) */
      body[data-perf="lite"]:not([data-device="tv"]) header,
      body[data-perf="lite"]:not([data-device="tv"]) :is(.sidebar-drawer, .sidebar-right-subpanel, .sidebar-backdrop, .sidebar-section, .floating-filter-bar, .catalog-focus-info-bar, .catalog-edge-trigger-left, .catalog-edge-trigger-right, .modal-backdrop, .submodal-backdrop, .lightbox-backdrop, .elevator-backdrop, .page-jump-modal-backdrop, .person-spotlight-backdrop, .tp-overlay-backdrop, .tp-kb-help-backdrop, .tv-quick-jump-elevator, .tv-elevator-subpanel, .hero-btn-info, .hero-btn-wishlist, .hero-circle-arrow, .hero-dots-nav, .hero-scroll-down-hint, .detail-btn-glass, .detail-carousel-side-btn, .detail-cinema-player-dock, .detail-credits-glass-strip, .detail-kicker-link, .detail-seek-ripple-badge, .detail-sticky-mini-header, .detail-delivery-popover, .detail-version-select, .person-spotlight-card, .submodal-box, .cinema-dock-btn, .cinema-end-overlay, .cinema-overlay-btn, .cinema-pause-bottom-curtain, .cinema-top-hud-close, .cinema-vol-popover, .search-autocomplete-box, .search-genre-dropdown-overlay, .season-toolbar-row, .tp-vip-alert-banner, .tp-status-ampel-banner, .tp-device-onboarding-card, .tp-antispam-hud-card, .tp-k3-onboard-card, .tp-k3-sheet-backdrop, .tp-select-popover, .tp-random-pull-card, .tp-close-btn, .close-slate),
      body[data-perf="lite"]:not([data-device="tv"]) :is(#busyOverlayBar, #topUnifiedBar, #tvSofaRemoteDock, #controllerHudBar, #hudToast, #liveZoomBadgeEl, #smartPageIndicatorBtn),
      body[data-perf="lite"]:not([data-device="tv"]) .detail-hero-stage.is-poster-blur-backdrop::before,
      body[data-perf="lite"]:not([data-device="tv"]) .expandable-desc-box.is-expanded {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) {
        background: #000000;
        border-color: rgba(255, 255, 255, 0.14);
        box-shadow: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {
        background: #050608;
        box-shadow: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) header,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.floating-filter-bar, .detail-sticky-mini-header, .detail-delivery-popover, .search-autocomplete-box, .search-genre-dropdown-overlay, .tp-select-popover, .tp-random-pull-card) {
        background: #07090d;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) .tp-vip-alert-banner {
        background: #0a241d;
        box-shadow: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="cyberpunk"] header,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="cyberpunk"] :is(.sidebar-drawer, .sidebar-right-subpanel, .tv-quick-jump-elevator, .tv-elevator-subpanel, .floating-filter-bar, .detail-sticky-mini-header, .detail-delivery-popover, .search-autocomplete-box, .search-genre-dropdown-overlay, .tp-select-popover, .tp-random-pull-card) {
        background: #0a0e1a;
        border-color: rgba(0, 216, 240, 0.34);
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="cyberpunk"] :is(.modal, .tp-overlay-card, .tp-acc-modal, .tp-acc-drawer, .panel-box, .tp-vip-alert-banner, .btn, .hero-btn-play, .detail-btn-glass) {
        box-shadow: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .hero-btn-info,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .hero-btn-wishlist:not(.saved),
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .detail-btn-glass:not(.saved):not(.is-trailer-unavailable):not(.is-alert-active) {
        background: rgba(24, 27, 34, 0.94);
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] header,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] :is(.sidebar-drawer, .sidebar-right-subpanel, .tv-quick-jump-elevator, .tv-elevator-subpanel, .floating-filter-bar, .detail-sticky-mini-header, .detail-delivery-popover, .search-autocomplete-box, .tp-select-popover, .tp-random-pull-card) {
        background: rgba(248, 250, 252, 0.98);
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .search-genre-dropdown-overlay {
        background: #ffffff;
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .tp-vip-alert-banner {
        background: #ecfdf5;
        box-shadow: none !important;
      }
      /* Ultraleichte Open-Animation auf schwachen Geräten: reines 110ms Opacity-Fade ohne Vertikal-Slide oder Glow-Layer */
      body[data-perf="lite"]:not([data-device="tv"]) .modal-backdrop {
        animation: detailBackdropOpenIn 0.11s ease-out;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.detail-morph-enter .detail-hero-content, .detail-morph-enter .detail-content-body, .sidebar-right-subpanel, .tv-elevator-subpanel, .rm-advanced-filters-drawer),
      body[data-perf="lite"]:not([data-device="tv"]) .hero-scroll-down-chevron {
        animation: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip) {
        transition: none !important;
        transform: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.detail-ambilight-glow, .detail-scroll-dim-overlay),
      body[data-perf="lite"]:not([data-device="tv"]) .card-poster-wrap::after,
      body[data-perf="lite"]:not([data-device="tv"]) .skeleton-poster::after,
      body[data-perf="lite"]:not([data-device="tv"]) .skeleton-line::after {
        display: none !important;
        animation: none !important;
      }
      /* Energiespar-Ruhemodus im Hintergrund: sämtliche CSS-Animationen & Übergänge einfrieren (0 GPU/CPU-Last) */
      body.tp-app-sleeping *,
      body.tp-app-sleeping *::before,
      body.tp-app-sleeping *::after {
        animation-play-state: paused !important;
        transition-duration: 0.001ms !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.hero-scroll-dim-overlay, .hero-backdrop-layer, .hero-inner, .detail-backdrop-layer) {
        will-change: auto !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.grid .card, .carousel .card, .detail-cast-card, .detail-sim-card) {
        content-visibility: auto;
        contain: layout style;
        contain-intrinsic-size: auto 220px;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .rm-entry-card {
        content-visibility: auto;
        contain: layout style;
        contain-intrinsic-size: auto 74px;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.grid .card, .carousel .card, .detail-cast-card, .detail-sim-card, .rm-entry-card).spatial-focus {
        content-visibility: visible;
      }
      @media (hover: hover) {
        body[data-perf="lite"]:not([data-device="tv"]) :is(.grid .card, .carousel .card, .detail-cast-card, .detail-sim-card, .rm-entry-card):hover {
          content-visibility: visible;
        }
      }
      body[data-perf="lite"]:not([data-device="tv"]) .detail-section-block {
        content-visibility: auto;
        contain-intrinsic-size: auto 320px;
      }
      body[data-perf="lite"]:not([data-device="tv"]) :is(.card:not(.spatial-focus):not(:hover) .card-poster-wrap, .panel-box, .shortcut-cheat-card, .tp-k3-onboard-card) {
        box-shadow: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .card-poster-wrap,
      body[data-perf="lite"]:not([data-device="tv"]) .card-poster-wrap img {
        transition: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .card:hover .card-poster-wrap,
      body[data-perf="lite"]:not([data-device="tv"]) .card:hover .card-poster-wrap img,
      body[data-perf="lite"]:not([data-device="tv"]) .card:active .card-poster-wrap,
      body[data-perf="lite"]:not([data-device="tv"]) .card.spatial-focus .card-poster-wrap img {
        transform: none !important;
      }
      .tp-perf-status-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        border: 1px solid rgba(148, 163, 184, 0.32);
        background: rgba(148, 163, 184, 0.12);
        color: var(--text);
        white-space: nowrap;
      }
      .tp-perf-status-pill.is-lite {
        border-color: rgba(16, 185, 129, 0.48);
        background: rgba(16, 185, 129, 0.15);
        color: #6ee7b7;
      }
      body[data-theme="light"] .tp-perf-status-pill.is-lite {
        color: #047857;
      }
      body[data-theme="cyberpunk"] .tp-perf-status-pill.is-lite {
        border-color: rgba(0, 229, 160, 0.55);
        background: rgba(0, 229, 160, 0.14);
        color: #00e5a0;
      }

      /* ===== CINEMA-EDITORIAL FEINSCHLIFF (DESKTOP & MOBILE, STRIKT DEAKTIVIERT AUF TV) ===== */
      .card-sub-meta {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.01em;
      }
      body:not([data-device="tv"]) .detail-content-body {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        background-image: none;
      }
      body[data-theme="light"]:not([data-device="tv"]) .detail-content-body {
        border-top-color: rgba(17, 20, 24, 0.09);
        background-image: none;
      }

      /* 3. Dezenter Apple-TV Specular-Lichtglanz auf Desktop-Posterkarten (nur Maus/Fine-Pointer, nie TV oder Lite-Modus) */
      @media (hover: hover) and (pointer: fine) {
        body:not([data-device="tv"]):not([data-perf="lite"]):not(.kb-nav-active):not(.touch-nav-active) .card-poster-wrap::after {
          content: "";
          position: absolute;
          inset: 0;
          border-radius: inherit;
          pointer-events: none;
          z-index: 3;
          opacity: 0;
          background: radial-gradient(
            210px circle at var(--sheen-x, 50%) var(--sheen-y, 20%),
            rgba(255, 255, 255, 0.16) 0%,
            rgba(255, 255, 255, 0.04) 38%,
            transparent 68%
          );
          transition: opacity 0.16s cubic-bezier(0.16, 1, 0.3, 1);
        }
        body:not([data-device="tv"]):not([data-perf="lite"]):not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap::after {
          opacity: 1;
        }
      }

      /* ===== TRANSPARENTE TOP-LEISTE ÜBER HERO & DETAIL-BÜHNE (SICHTBAR BEIM SCROLLEN, DARK + LIGHT + TV 60FPS) ===== */
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar {
        background-color: transparent !important;
        background-image: linear-gradient(180deg, rgba(11, 12, 15, 0.72) 0%, rgba(11, 12, 15, 0.28) 64%, rgba(11, 12, 15, 0) 100%) !important;
        background-repeat: no-repeat !important;
        background-origin: border-box !important;
        border-bottom: 0 !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar :is(#sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar :is(.top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(11, 12, 15, 0.56) !important;
        border-color: rgba(255, 255, 255, 0.20) !important;
        color: #f3f4f6 !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .media-mode-switch-inline,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-switch-inline {
        background: rgba(11, 12, 15, 0.56) !important;
        border-color: rgba(255, 255, 255, 0.20) !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab.active-movie,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab.active-series {
        background: #ffffff !important;
        color: #0b0c0f !important;
        border-color: #ffffff !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .media-mode-tab:not(.active-movie):not(.active-series):not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab:not(.active-movie):not(.active-series):not(:hover):not(.spatial-focus):not(:focus-visible) {
        color: rgba(243, 244, 246, 0.90) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-bar,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar {
        background: rgba(11, 12, 15, 0.58) !important;
        border-color: rgba(255, 255, 255, 0.22) !important;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.32) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar :is(.search-bar:focus-within, .search-bar.is-search-focused),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar:focus-within,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar.is-search-focused {
        background: rgba(17, 19, 24, 0.92) !important;
        border-color: #38bdf8 !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar :is(.search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 255, 255, 0.08) !important;
        color: #f3f4f6 !important;
        border-right-color: rgba(255, 255, 255, 0.18) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-genre-trigger-btn.is-open:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn.is-open:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 255, 255, 0.16) !important;
        color: #ffffff !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(14, 165, 233, 0.28) !important;
        color: #f3f4f6 !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-input-wrap input,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-input-wrap input {
        color: #ffffff !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-input-wrap input::placeholder,
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-input-wrap input::placeholder {
        color: rgba(229, 231, 235, 0.78) !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-submit-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-submit-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        color: #f3f4f6 !important;
      }
      body:not([data-theme="light"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) header#topUnifiedBar .search-clear-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body:not([data-theme="light"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-clear-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 255, 255, 0.16) !important;
        border-color: rgba(255, 255, 255, 0.24) !important;
        color: #ffffff !important;
      }
      body[data-device="tv"] header#topUnifiedBar {
        transition: none !important;
      }
      /* Kontrastreicher 1:1 Cyan-Fill Fokus- & Hover-Effekt in der Topbar (innere Such-Steuerelemente bleiben im Pill gekapselt) */
      body header#topUnifiedBar .media-mode-tab[aria-disabled="true"] {
        cursor: default !important;
      }
      body:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip, .media-mode-tab:not([aria-disabled="true"])).spatial-focus,
      body:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar > .btn.spatial-focus,
      body header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip, .media-mode-tab:not([aria-disabled="true"])):focus-visible,
      body header#topUnifiedBar > .btn:focus-visible {
        background: #38bdf8 !important;
        color: #090d16 !important;
        border-color: #bae6fd !important;
        outline: 2px solid #ffffff !important;
        outline-offset: -2px !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.36), 0 6px 18px rgba(0, 0, 0, 0.48) !important;
        z-index: 30;
      }
      @media (hover: hover) {
        body header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist):hover,
      body header#topUnifiedBar :is(.brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip):hover,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover,
      body header#topUnifiedBar > .btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13)) !important;
          color: var(--tp-hover-text, #ffffff) !important;
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62)) !important;
          outline: none !important;
          box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 3px 12px rgba(0, 0, 0, 0.28) !important;
          z-index: 30;
        }
        body header#topUnifiedBar .search-bar:hover {
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.58)) !important;
        }
      }
      /* Innere Such-Buttons: TV-/Tastatur-Fokus kontrastreich im Pill ohne Überlauf; Maus-Hover ruhig, einheitlich & klar gerahmt */
      body:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn).spatial-focus,
      body header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn):focus-visible {
        background: var(--tp-focus-ring, #38bdf8) !important;
        color: #090d16 !important;
        border-color: #ffffff !important;
        outline: 2px solid #ffffff !important;
        outline-offset: -1px !important;
        box-shadow: none !important;
        z-index: 30;
      }
      @media (hover: hover) {
        body header#topUnifiedBar .search-genre-trigger-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13)) !important;
          color: var(--tp-hover-text, #ffffff) !important;
          border-right-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62)) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.62)) !important;
        }
        body header#topUnifiedBar .search-genre-trigger-btn:hover :is(.search-genre-caret, .search-genre-trigger-icon) {
          color: var(--tp-hover-accent, #7dd3fc) !important;
          opacity: 1 !important;
        }
        body header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.20)) !important;
          color: var(--tp-hover-text, #ffffff) !important;
          border-right-color: var(--tp-hover-border, rgba(56, 189, 248, 0.72)) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.72)) !important;
        }
        body header#topUnifiedBar :is(.mobile-search-collapse-btn, .search-submit-btn):hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13)) !important;
          color: var(--tp-hover-accent, #7dd3fc) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.62)) !important;
        }
        body header#topUnifiedBar .search-clear-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.18)) !important;
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.72)) !important;
          color: var(--tp-hover-text, #ffffff) !important;
        }
      }
      body:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.brand-logo.spatial-focus .brand-text-wrap, .brand-logo.spatial-focus .teleport-accent, .search-genre-trigger-btn.spatial-focus > :not(.search-genre-quick-reset), .media-mode-tab:not([aria-disabled="true"]).spatial-focus *),
      body:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar #sidebarToggleBtn.spatial-focus .top-btn-icon,
      body header#topUnifiedBar :is(.brand-logo:focus-visible .brand-text-wrap, .brand-logo:focus-visible .teleport-accent, .search-genre-trigger-btn:focus-visible > :not(.search-genre-quick-reset), .media-mode-tab:not([aria-disabled="true"]):focus-visible *),
      body header#topUnifiedBar #sidebarToggleBtn:focus-visible .top-btn-icon {
        color: #090d16 !important;
      }
      @media (hover: hover) {
        body header#topUnifiedBar :is(.brand-logo:hover .brand-text-wrap, .media-mode-tab:not([aria-disabled="true"]):hover *, .search-genre-trigger-btn:hover > :not(.search-genre-quick-reset)),
        body header#topUnifiedBar #sidebarToggleBtn:hover .top-btn-icon {
          color: var(--tp-hover-text, #ffffff) !important;
          opacity: 1 !important;
        }
        body header#topUnifiedBar .search-genre-trigger-btn:hover :is(.search-genre-caret, .search-genre-trigger-icon, svg),
        body header#topUnifiedBar .brand-logo:hover .teleport-accent {
          color: var(--tp-hover-accent, #7dd3fc) !important;
          opacity: 1 !important;
        }
      }
      body header#topUnifiedBar :is(.search-genre-trigger-btn .search-genre-quick-reset, .search-genre-trigger-btn .search-genre-quick-reset *) {
        color: #f8fafc !important;
      }
      body header#topUnifiedBar .brand-logo:is(.spatial-focus, :focus-visible) .teleport-logo-svg circle {
        stroke: #090d16 !important;
      }
      @media (hover: hover) {
        body header#topUnifiedBar .brand-logo:hover .teleport-logo-svg circle {
          stroke: #7dd3fc !important;
        }
      }
      body header#topUnifiedBar .brand-logo:is(.spatial-focus, :focus-visible) .teleport-logo-svg path {
        fill: #090d16 !important;
      }
      @media (hover: hover) {
        body header#topUnifiedBar .brand-logo:hover .teleport-logo-svg path {
          fill: #38bdf8 !important;
        }
      }
      body header#topUnifiedBar #searchInput:is(.spatial-focus, :focus-visible) {
        background: rgba(56, 189, 248, 0.22) !important;
        color: #ffffff !important;
        outline: 2px solid #38bdf8 !important;
        outline-offset: -2px !important;
        border-radius: 6px !important;
      }
      body[data-theme="light"] header#topUnifiedBar #searchInput:is(.spatial-focus, :focus-visible) {
        background: #e0f2fe !important;
        color: #0f172a !important;
        outline: 2px solid #0284c7 !important;
      }
      body header#topUnifiedBar .search-bar:has(#searchInput:is(.spatial-focus, :focus-visible)) {
        border-color: #38bdf8 !important;
        outline: 2px solid rgba(56, 189, 248, 0.85) !important;
        outline-offset: 0 !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.28), 0 6px 18px rgba(0, 0, 0, 0.45) !important;
      }
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip, .media-mode-tab:not([aria-disabled="true"])).spatial-focus,
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar > .btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip, .media-mode-tab:not([aria-disabled="true"])):focus-visible,
      body[data-theme="light"] header#topUnifiedBar > .btn:focus-visible {
        background: #0369a1 !important;
        color: #ffffff !important;
        border-color: #0369a1 !important;
        outline: 2px solid #ffffff !important;
        outline-offset: -2px !important;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.32), 0 4px 12px rgba(15, 23, 42, 0.14) !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist):hover,
        body[data-theme="light"] header#topUnifiedBar :is(.brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip):hover,
        body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover,
        body[data-theme="light"] header#topUnifiedBar > .btn:hover {
          background: var(--tp-hover-bg, #e0f2fe) !important;
          color: var(--tp-hover-text, #0c4a6e) !important;
          border-color: var(--tp-hover-border, #0284c7) !important;
          outline: none !important;
          box-shadow: 0 2px 8px rgba(2, 132, 199, 0.15) !important;
        }
      }
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn).spatial-focus,
      body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn):focus-visible {
        background: #0369a1 !important;
        color: #ffffff !important;
        border-color: #0369a1 !important;
        outline: 2px solid #0284c7 !important;
        outline-offset: -1px !important;
        box-shadow: none !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn):hover {
          background: var(--tp-hover-bg, #e0f2fe) !important;
          color: var(--tp-hover-text, #0c4a6e) !important;
          border-right-color: var(--tp-hover-border, #0284c7) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, #0284c7) !important;
        }
        body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn):hover > :not(.search-genre-quick-reset) {
          color: var(--tp-hover-text, #0c4a6e) !important;
          opacity: 1 !important;
        }
        body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn):hover :is(.search-genre-caret, .search-genre-trigger-icon, svg) {
          color: var(--tp-hover-accent, #0284c7) !important;
          opacity: 1 !important;
        }
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:hover {
          background: #bae6fd !important;
          color: #0c4a6e !important;
          border-right-color: #0284c7 !important;
          box-shadow: inset 0 0 0 1px #0284c7 !important;
        }
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:hover .search-genre-quick-reset,
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:hover .search-genre-quick-reset * {
          background: rgba(12, 74, 110, 0.12) !important;
          border-color: rgba(2, 132, 199, 0.45) !important;
          color: #0c4a6e !important;
        }
        body[data-theme="light"] header#topUnifiedBar .search-submit-btn:hover {
          background: var(--tp-hover-bg, #e0f2fe) !important;
          color: var(--tp-hover-accent, #0284c7) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, #0284c7) !important;
          border-radius: 0 7px 7px 0;
        }
      }
      body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible) .search-genre-quick-reset, .search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible) .search-genre-quick-reset *) {
        color: #0f172a !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset:hover,
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset:hover * {
          background: #dc2626 !important;
          border-color: #b91c1c !important;
          color: #ffffff !important;
        }
      }
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar #sidebarToggleBtn.spatial-focus .top-btn-icon,
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar .brand-logo.spatial-focus *,
      body[data-theme="light"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.search-genre-trigger-btn.spatial-focus > :not(.search-genre-quick-reset), .media-mode-tab:not([aria-disabled="true"]).spatial-focus *),
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:focus-visible .top-btn-icon,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:focus-visible *,
      body[data-theme="light"] header#topUnifiedBar :is(.search-genre-trigger-btn:focus-visible > :not(.search-genre-quick-reset), .media-mode-tab:not([aria-disabled="true"]):focus-visible *) {
        color: #ffffff !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:hover .top-btn-icon,
        body[data-theme="light"] header#topUnifiedBar .brand-logo:hover *,
        body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover *,
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:hover > :not(.search-genre-quick-reset) {
          color: var(--tp-hover-text, #0c4a6e) !important;
          opacity: 1 !important;
        }
        body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:hover :is(.search-genre-caret, .search-genre-trigger-icon, svg),
        body[data-theme="light"] header#topUnifiedBar .brand-logo:hover .teleport-accent {
          color: var(--tp-hover-accent, #0284c7) !important;
          opacity: 1 !important;
        }
      }
      body[data-theme="light"] header#topUnifiedBar .brand-logo:is(.spatial-focus, :focus-visible) .teleport-logo-svg circle {
        stroke: #ffffff !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar .brand-logo:hover .teleport-logo-svg circle {
          stroke: #0284c7 !important;
        }
      }
      body[data-theme="light"] header#topUnifiedBar .brand-logo:is(.spatial-focus, :focus-visible) .teleport-logo-svg path {
        fill: #ffffff !important;
      }
      @media (hover: hover) {
        body[data-theme="light"] header#topUnifiedBar .brand-logo:hover .teleport-logo-svg path {
          fill: #0284c7 !important;
        }
      }
      body[data-device="tv"] header#topUnifiedBar .spatial-focus,
      body[data-device="tv"] header#topUnifiedBar .search-bar.has-spatial-input-focus,
      body[data-device="tv"] header#topUnifiedBar .search-bar.is-search-focused {
        box-shadow: none !important;
      }

      /* Status-Ampel (Banner & Settings), Einheitliche Overlays & 3-Tab Admin-Werkzeuge */
      .tp-status-ampel-banner-mount:empty { display: none; }
      .tp-status-ampel-banner-mount {
        position: relative;
        z-index: 35;
        width: 100%;
        margin: 10px 0 4px 0;
        padding: 0 14px;
        box-sizing: border-box;
      }
      body.tp-k3-sheet-open .tp-status-ampel-banner-mount,
      .tp-status-ampel-banner-mount:has(.tp-k3-sheet-backdrop) {
        position: fixed !important;
        inset: 0 !important;
        margin: 0 !important;
        padding: 0 !important;
        z-index: 245 !important;
        pointer-events: auto !important;
      }
      /* Über ausgeklapptem Vollbild-Hero nur kompakte Status-Zeilen andocken – große Key-Import-Karten bleiben im normalen Fluss ohne den Hero zu überlagern */
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) .tp-status-ampel-banner-mount:not(:empty) {
        position: absolute;
        top: calc(var(--sticky-header-height, 54px) + var(--tg-safe-top, env(safe-area-inset-top, 0px)) + 8px);
        left: 0;
        right: 0;
        margin: 0;
        z-index: 35;
        pointer-events: none;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) .tp-status-ampel-banner-mount > * {
        pointer-events: auto;
      }
      body.tp-onboarding-card-visible .tp-status-ampel-banner-mount:not(:empty) {
        position: relative;
        top: auto;
        left: auto;
        right: auto;
        margin: 10px 0 12px 0;
        pointer-events: auto;
      }
      body.tp-onboarding-card-visible .hero-curtain-shell:not(.is-collapsed) {
        margin-top: 0 !important;
      }
      body.tp-onboarding-card-visible header#topUnifiedBar {
        background: rgba(0, 0, 0, 0.96) !important;
        box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 6px 20px rgba(0, 0, 0, 0.72) !important;
      }
      body[data-theme="light"].tp-onboarding-card-visible header#topUnifiedBar {
        background: rgba(255, 255, 255, 0.97) !important;
        box-shadow: inset 0 -1px 0 rgba(15, 23, 42, 0.11), 0 4px 14px rgba(15, 23, 42, 0.07) !important;
      }
      body[data-theme="cyberpunk"].tp-onboarding-card-visible header#topUnifiedBar {
        background: linear-gradient(90deg, rgba(14, 4, 32, 0.98) 0%, rgba(5, 2, 18, 0.98) 55%, rgba(3, 14, 30, 0.98) 100%) !important;
        border-bottom: 1px solid rgba(0, 240, 255, 0.56) !important;
      }
      body.modal-open-pause-hero .tp-status-ampel-banner-mount {
        display: none;
      }
      .tp-status-ampel-banner {
        position: relative;
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 10px;
        padding: 7px 10px 7px 12px;
        border-radius: 10px;
        background: rgba(19, 21, 26, 0.80);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.28);
        backdrop-filter: blur(16px) saturate(1.15);
        -webkit-backdrop-filter: blur(16px) saturate(1.15);
        contain: layout style;
      }
      .tp-status-ampel-banner.is-slim {
        flex-direction: column;
        align-items: stretch;
        gap: 6px;
        padding: 5px 8px 5px 11px;
      }
      .tp-status-slim-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        min-height: 28px;
        width: 100%;
        min-width: 0;
      }
      .tp-status-slim-trigger {
        appearance: none;
        -webkit-appearance: none;
        background: transparent;
        border: 1px solid transparent;
        padding: 4px 9px;
        margin: 0 0 0 -4px;
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1 1 auto;
        color: var(--text, #f3f4f6);
        font: inherit;
        font-size: 12px;
        text-align: left;
        cursor: pointer;
        border-radius: 7px;
        overflow: hidden;
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      @media (hover: hover) {
        .tp-status-slim-trigger:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          color: var(--tp-hover-text, #ffffff);
        }
        .tp-status-slim-trigger:hover .tp-status-slim-title {
          color: var(--tp-hover-text, #ffffff);
        }
        body[data-theme="light"] .tp-status-slim-trigger:hover .tp-status-slim-detail {
          color: #0369a1;
        }
      }
      /* Prevent global .spatial-focus double outline/shadow box on pointer hover while keeping crisp 1px theme hover border */
      body:not(.kb-nav-active):not([data-device="tv"]) .tp-status-slim-trigger.spatial-focus,
      body:not(.kb-nav-active):not([data-device="tv"]) .tp-status-slim-trigger.spatial-focus:hover {
        outline: none !important;
        box-shadow: none !important;
      }
      body.kb-nav-active .tp-status-slim-trigger.spatial-focus,
      body[data-device="tv"] .tp-status-slim-trigger.spatial-focus,
      .tp-status-slim-trigger:focus-visible {
        outline: 1.5px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: -1.5px !important;
        border-color: var(--tp-focus-ring, #38bdf8);
        box-shadow: none !important;
        background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13));
      }
      .tp-status-slim-title {
        font-weight: 700;
        color: var(--text, #f3f4f6);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        flex-shrink: 1;
      }
      .tp-status-slim-sep,
      .tp-status-slim-detail {
        color: var(--muted, #9ca3af);
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-status-slim-sep {
        flex-shrink: 0;
        opacity: 0.65;
      }
      .tp-status-slim-detail {
        flex: 0 1 auto;
      }
      .tp-status-slim-btn {
        appearance: none;
        -webkit-appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        height: 26px;
        min-height: 26px;
        padding: 0 9px;
        border-radius: 7px;
        font-family: inherit;
        font-size: 11.5px;
        font-weight: 700;
        line-height: 1;
        white-space: nowrap;
        flex-shrink: 0;
        position: relative;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .tp-status-slim-btn:is(.spatial-focus, :focus-visible) {
        outline: 2px solid var(--tp-focus-ring, #38bdf8);
        outline-offset: 2px;
      }
      .tp-status-slim-btn.is-primary {
        background: rgba(56, 189, 248, 0.16);
        border: 1px solid rgba(56, 189, 248, 0.34);
        color: #e0f2fe;
      }
      .tp-status-slim-btn.is-subtle {
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #e2e8f0;
      }
      .tp-status-slim-btn.is-accent {
        background: rgba(245, 158, 11, 0.15);
        border: 1px solid rgba(245, 158, 11, 0.36);
        color: #fde68a;
      }
      @media (hover: hover) {
        .tp-status-slim-btn.is-primary:hover,
        .tp-status-slim-btn.is-subtle:hover,
        .tp-status-slim-btn.is-accent:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.18));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          color: var(--tp-hover-text, #ffffff);
        }
      }
      .tp-status-slim-btn .tp-lbl-short { display: none; }
      .tp-status-slim-btn .tp-lbl-wide { display: inline; }
      body[data-theme="light"] .tp-status-ampel-banner {
        background: rgba(255, 255, 255, 0.94);
        border-color: rgba(17, 20, 24, 0.11);
        box-shadow: 0 4px 14px rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .tp-status-slim-btn.is-primary {
        background: rgba(2, 132, 199, 0.11);
        border-color: rgba(2, 132, 199, 0.32);
        color: #0369a1;
      }
      body[data-theme="light"] .tp-status-slim-btn.is-subtle {
        background: rgba(15, 23, 42, 0.05);
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
      }
      body[data-theme="light"] .tp-status-slim-btn.is-accent {
        background: rgba(217, 119, 6, 0.12);
        border-color: rgba(217, 119, 6, 0.34);
        color: #92400e;
      }
      @media (hover: hover) {
        body[data-theme="light"] .tp-status-slim-btn.is-primary:hover,
        body[data-theme="light"] .tp-status-slim-btn.is-subtle:hover,
        body[data-theme="light"] .tp-status-slim-btn.is-accent:hover {
          background: var(--tp-hover-bg, #e0f2fe);
          border-color: var(--tp-hover-border, #0284c7);
          color: var(--tp-hover-text, #0c4a6e);
        }
      }
      body[data-theme="cyberpunk"] .tp-status-ampel-banner {
        background: rgba(10, 6, 24, 0.90);
        border-color: rgba(0, 216, 240, 0.28);
      }
      .tp-status-ampel-banner-items {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px 10px;
        flex: 1 1 200px;
        min-width: 0;
      }
      .tp-status-ampel-banner-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: nowrap;
        flex-shrink: 0;
      }
      .tp-status-ampel-banner-actions .btn:not(.tp-close-btn):not(.tp-status-slim-btn) {
        height: 28px;
        padding: 0 10px;
        border-radius: 7px;
        font-size: 11.5px;
        font-weight: 700;
      }
      .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact {
        width: 26px;
        height: 26px;
        min-width: 26px;
        min-height: 26px;
        border-radius: 7px;
        background: transparent;
        border-color: transparent;
        color: var(--muted, #9ca3af);
        position: relative;
      }
      .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact:focus-visible {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(255, 255, 255, 0.16);
        color: var(--text, #ffffff);
      }
      @media (hover: hover) {
        .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact:hover {
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(255, 255, 255, 0.16);
          color: var(--text, #ffffff);
        }
        body[data-theme="light"] .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact:hover {
          background: rgba(15, 23, 42, 0.08);
          color: #0f172a;
        }
      }
      .tp-status-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        flex-shrink: 0;
        display: inline-block;
        background: #94a3b8;
      }
      .tp-status-dot.is-ok { background: #10b981; }
      .tp-status-dot.is-warn { background: #f59e0b; }
      .tp-status-dot.is-err { background: #ef4444; }
      .tp-status-ampel-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 12px;
        font-weight: 600;
        color: var(--text);
        background: transparent;
        border: 0;
        padding: 0;
        max-width: 100%;
      }
      .tp-status-ampel-chip-label {
        color: var(--text);
        font-weight: 700;
        font-size: 12px;
      }
      body[data-device="tv"] .tp-status-ampel-banner {
        padding: 9px 14px;
        background: #13151a;
        border-color: rgba(255, 255, 255, 0.14);
      }
      body[data-device="tv"][data-theme="light"] .tp-status-ampel-banner {
        background: #ffffff;
      }
      body[data-device="tv"] .tp-status-slim-row {
        min-height: 44px;
        gap: 12px;
      }
      body[data-device="tv"] .tp-status-slim-trigger {
        font-size: 14.5px;
        padding: 6px 10px 6px 6px;
        min-height: 44px;
      }
      body[data-device="tv"] :is(.tp-status-slim-sep, .tp-status-slim-detail) {
        display: inline;
      }
      body[data-device="tv"] .tp-status-slim-btn .tp-lbl-short { display: none; }
      body[data-device="tv"] .tp-status-slim-btn .tp-lbl-wide { display: inline; }
      body[data-device="tv"] .tp-status-dot {
        width: 8px;
        height: 8px;
      }
      body[data-device="tv"] .tp-status-slim-btn,
      body[data-device="tv"] .tp-status-ampel-banner-actions .btn:not(.tp-close-btn) {
        height: 44px;
        min-height: 44px;
        padding: 0 16px;
        font-size: 14px;
        border-radius: 9px;
      }
      body[data-device="tv"] .tp-status-ampel-banner-actions {
        gap: 8px;
      }
      body[data-device="tv"] .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn {
        width: 44px;
        height: 44px;
        min-width: 44px;
        min-height: 44px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.06);
        border-color: rgba(255, 255, 255, 0.12);
      }
      .tp-status-ampel-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 225px), 1fr));
        gap: 10px;
        margin-top: 8px;
      }
      .tp-status-ampel-item {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 8px;
        padding: 11px 12px;
        border-radius: 10px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.04));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
      }
      body[data-theme="light"] .tp-status-ampel-item {
        background: #f8fafc;
        border-color: rgba(17, 20, 24, 0.12);
      }
      .tp-status-ampel-item.is-ok { border-color: rgba(16, 185, 129, 0.42); }
      .tp-status-ampel-item.is-warn { border-color: rgba(245, 158, 11, 0.48); }
      .tp-status-ampel-item.is-err { border-color: rgba(248, 113, 113, 0.52); }
      .tp-status-ampel-item-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 11px;
        font-weight: 800;
        color: var(--muted);
        text-transform: uppercase;
        letter-spacing: 0.45px;
      }
      .tp-status-ampel-item-val {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 13.5px;
        font-weight: 800;
        color: var(--text);
        line-height: 1.3;
        margin-top: 3px;
      }
      .tp-status-ampel-item-sub {
        font-size: 11.5px;
        color: var(--muted);
        line-height: 1.45;
        margin-top: 3px;
      }
      /* Kompakter 4-Spalten Status-Streifen auf Startseite & K3-Onboarding-Sheet */
      .tp-k3-status-strip {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 8px;
        width: 100%;
        box-sizing: border-box;
      }
      .tp-k3-onboard-card.is-sheet .tp-k3-status-strip {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }
      @media (max-width: 720px) {
        .tp-k3-status-strip {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 7px;
        }
      }
      @media (max-width: 340px) {
        .tp-k3-status-strip,
        .tp-k3-onboard-card.is-sheet .tp-k3-status-strip {
          grid-template-columns: 1fr;
        }
      }
      .tp-k3-status-cell {
        display: flex;
        flex-direction: column;
        justify-content: center;
        gap: 3px;
        min-width: 0;
        padding: 8px 10px;
        border-radius: 10px;
        background: #0b0d12;
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-sizing: border-box;
        overflow: hidden;
      }
      .tp-k3-status-cell.is-ok {
        border-color: rgba(16, 185, 129, 0.34);
        background: linear-gradient(180deg, rgba(16, 185, 129, 0.07) 0%, #090b0f 100%);
      }
      .tp-k3-status-cell.is-warn {
        border-color: rgba(245, 158, 11, 0.42);
        background: linear-gradient(180deg, rgba(245, 158, 11, 0.09) 0%, #090b0f 100%);
      }
      .tp-k3-status-cell.is-err {
        border-color: rgba(239, 68, 68, 0.44);
        background: linear-gradient(180deg, rgba(239, 68, 68, 0.10) 0%, #090b0f 100%);
      }
      .tp-k3-status-label {
        display: block;
        font-size: 10px;
        font-weight: 700;
        line-height: 1.2;
        letter-spacing: 0.045em;
        text-transform: uppercase;
        color: var(--muted, #9098a9);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-k3-status-val {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        font-size: 12.5px;
        font-weight: 700;
        line-height: 1.25;
        color: var(--text, #f0f2f6);
      }
      .tp-k3-status-val-text {
        min-width: 0;
        flex: 1 1 auto;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-k3-status-cell.is-ok .tp-k3-status-val-text { color: #d1fae5; }
      .tp-k3-status-cell.is-warn .tp-k3-status-val-text { color: #fde68a; }
      .tp-k3-status-cell.is-err .tp-k3-status-val-text { color: #fecaca; }
      body[data-theme="light"] .tp-k3-status-cell {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.11);
      }
      body[data-theme="light"] .tp-k3-status-cell.is-ok {
        background: #f0fdf4;
        border-color: rgba(5, 150, 105, 0.30);
      }
      body[data-theme="light"] .tp-k3-status-cell.is-warn {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.36);
      }
      body[data-theme="light"] .tp-k3-status-cell.is-err {
        background: #fef2f2;
        border-color: rgba(220, 38, 38, 0.36);
      }
      body[data-theme="light"] .tp-k3-status-label { color: #475569; }
      body[data-theme="light"] .tp-k3-status-val { color: #0f172a; }
      body[data-theme="light"] .tp-k3-status-cell.is-ok .tp-k3-status-val-text { color: #065f46; }
      body[data-theme="light"] .tp-k3-status-cell.is-warn .tp-k3-status-val-text { color: #92400e; }
      body[data-theme="light"] .tp-k3-status-cell.is-err .tp-k3-status-val-text { color: #991b1b; }
      body[data-theme="cyberpunk"] .tp-k3-status-cell {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.16);
      }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-ok {
        background: #0d161b;
        border-color: rgba(0, 229, 160, 0.36);
      }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-warn {
        background: #181312;
        border-color: rgba(251, 191, 36, 0.42);
      }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-err {
        background: #1c0c1b;
        border-color: rgba(255, 46, 147, 0.46);
      }
      body[data-theme="cyberpunk"] .tp-k3-status-label { color: #9a96bc; }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-ok .tp-k3-status-val-text { color: #5eead4; }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-warn .tp-k3-status-val-text { color: #fde68a; }
      body[data-theme="cyberpunk"] .tp-k3-status-cell.is-err .tp-k3-status-val-text { color: #ff8cc6; }
      body[data-device="tv"] .tp-k3-status-strip { gap: 10px; }
      body[data-device="tv"] .tp-k3-status-cell { padding: 11px 14px; border-radius: 11px; }
      body[data-device="tv"] .tp-k3-status-label { font-size: 11.5px; }
      body[data-device="tv"] .tp-k3-status-val { font-size: 15px; gap: 8px; }
      /* Native TelePort Key-Import & Onboarding-Konsole fuer angemeldete Geraete ohne Film-Schluessel */
      .tp-device-onboarding-card {
        position: relative;
        overflow: hidden;
        display: flex;
        flex-direction: column;
        gap: 13px;
        padding: 16px 18px;
        border-radius: var(--radius-md, 12px);
        background: rgba(19, 21, 26, 0.92);
        border: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36);
        backdrop-filter: blur(18px) saturate(1.2);
        -webkit-backdrop-filter: blur(18px) saturate(1.2);
        color: var(--text);
        contain: layout style;
      }
      body[data-theme="light"] .tp-device-onboarding-card {
        background: rgba(255, 255, 255, 0.97);
        border-color: rgba(17, 20, 24, 0.12);
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.09);
      }
      body[data-theme="cyberpunk"] .tp-device-onboarding-card {
        background: rgba(11, 7, 26, 0.96);
        border-color: rgba(0, 240, 255, 0.45);
      }
      .tp-onboard-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .tp-onboard-head-lead {
        display: flex;
        align-items: center;
        gap: 12px;
        flex: 1 1 300px;
        min-width: 0;
      }
      .tp-onboard-head-copy {
        flex: 1 1 240px;
        min-width: 0;
      }
      .tp-onboard-kicker {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: 11px;
        font-weight: 700;
        color: #38bdf8;
        letter-spacing: 0.02em;
        margin-bottom: 3px;
      }
      body[data-theme="light"] .tp-onboard-kicker {
        color: #0369a1;
      }
      body[data-theme="cyberpunk"] .tp-onboard-kicker {
        color: #00f0ff;
      }
      .tp-onboard-title {
        font-size: clamp(16.5px, 1.8vw, 19.5px);
        font-weight: 800;
        letter-spacing: -0.015em;
        color: var(--text);
        line-height: 1.24;
        margin: 0;
      }
      .tp-onboard-subtitle {
        font-size: 12.5px;
        color: var(--muted);
        line-height: 1.45;
        margin: 3px 0 0 0;
        max-width: 68ch;
      }
      .tp-onboard-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .tp-onboard-meta .btn:not(.tp-close-btn) {
        height: 34px;
        min-height: 34px;
        padding: 0 11px;
        font-size: 12px;
        font-weight: 700;
        border-radius: 9px;
      }
      body[data-device="tv"] .tp-onboard-meta .btn:not(.tp-close-btn) {
        height: auto;
        min-height: 48px;
        padding: 10px 16px;
        font-size: 14.5px;
      }
      body[data-device="tv"] .tp-onboard-meta .btn.close-slate.tp-close-btn {
        width: 48px;
        height: 48px;
        min-width: 48px;
        min-height: 48px;
      }
      .tp-onboard-step {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 11px;
        padding: 16px 17px;
        border-radius: 14px;
        background: rgba(255, 255, 255, 0.025);
        border: 1px solid rgba(148, 163, 184, 0.16);
        transition: border-color 0.18s ease, background 0.18s ease;
      }
      .tp-onboard-step.is-primary {
        border-color: rgba(56, 189, 248, 0.34);
        background: linear-gradient(180deg, rgba(56, 189, 248, 0.08), rgba(15, 23, 42, 0.32));
      }
      .tp-onboard-step.is-active {
        border-color: rgba(16, 185, 129, 0.50);
      }
      body[data-theme="light"] .tp-onboard-step {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.11);
      }
      body[data-theme="light"] .tp-onboard-step.is-primary {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.34);
      }
      .tp-onboard-step-head {
        display: flex;
        align-items: center;
        gap: 10px;
      }
      .tp-onboard-step-num {
        width: 26px;
        height: 26px;
        border-radius: 8px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 800;
        flex-shrink: 0;
        background: rgba(56, 189, 248, 0.18);
        color: #7dd3fc;
      }
      body[data-theme="light"] .tp-onboard-step-num {
        background: rgba(2, 132, 199, 0.14);
        color: #0369a1;
      }
      .tp-onboard-step-title {
        font-size: 14px;
        font-weight: 800;
        color: var(--text);
        line-height: 1.25;
      }
      .tp-onboard-step-tag {
        font-size: 11px;
        color: var(--muted);
        font-weight: 600;
      }
      .tp-onboard-step-desc {
        font-size: 12.5px;
        color: var(--muted);
        line-height: 1.5;
      }
      .tp-onboard-panel {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding-top: 10px;
        border-top: 1px solid rgba(148, 163, 184, 0.14);
      }
      .tp-onboard-qr-wrap {
        display: flex;
        align-items: center;
        gap: 14px;
        flex-wrap: wrap;
      }
      .tp-onboard-qr-box {
        width: 140px;
        height: 140px;
        padding: 8px;
        border-radius: 12px;
        background: #ffffff;
        border: 1px solid rgba(15, 23, 42, 0.16);
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.24);
        flex-shrink: 0;
        box-sizing: border-box;
      }
      .tp-onboard-qr-svg {
        display: block;
        width: 100%;
        height: 100%;
        shape-rendering: crispEdges;
      }
      .tp-onboard-code-box {
        flex: 1 1 150px;
        display: flex;
        flex-direction: column;
        gap: 8px;
        min-width: 0;
      }
      .tp-onboard-pair-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 23px;
        font-weight: 900;
        letter-spacing: 3px;
        font-variant-numeric: tabular-nums;
        color: var(--text);
        padding: 10px 14px;
        border-radius: 12px;
        background: rgba(11, 14, 22, 0.72);
        border: 1px solid rgba(56, 189, 248, 0.40);
        text-align: center;
        user-select: all;
      }
      body[data-theme="light"] .tp-onboard-pair-code {
        background: #ffffff;
        color: #0f172a;
        border-color: rgba(2, 132, 199, 0.36);
      }
      .tp-onboard-sas-box {
        padding: 10px 12px;
        border-radius: 11px;
        background: rgba(16, 185, 129, 0.13);
        border: 1px solid rgba(16, 185, 129, 0.40);
        font-size: 12.5px;
        color: var(--text);
      }
      .tp-onboard-sas-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 20px;
        font-weight: 900;
        letter-spacing: 3.5px;
        color: #34d399;
      }
      body[data-theme="light"] .tp-onboard-sas-code {
        color: #047857;
      }
      .tp-onboard-input-row {
        display: flex;
        gap: 8px;
        align-items: center;
      }
      .tp-onboard-input {
        width: 100%;
        min-width: 0;
        min-height: 44px;
        padding: 10px 12px;
        border-radius: 10px;
        border: 1px solid rgba(148, 163, 184, 0.24);
        background: rgba(9, 12, 18, 0.72);
        color: var(--text);
        font-size: 13px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        box-sizing: border-box;
      }
      .tp-onboard-input:focus {
        outline: none;
        border-color: #38bdf8;
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.20);
      }
      body[data-theme="light"] .tp-onboard-input {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.20);
        color: #0f172a;
      }
      .tp-onboard-status-note {
        font-size: 12px;
        line-height: 1.48;
        color: var(--muted);
      }
      .tp-onboard-status-note.is-ok { color: #34d399; }
      .tp-onboard-status-note.is-err { color: #fbbf24; }
      body[data-theme="light"] .tp-onboard-status-note.is-ok { color: #047857; }
      body[data-theme="light"] .tp-onboard-status-note.is-err { color: #b45309; }
      .tp-onboard-actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
      }
      .tp-onboard-touch-btn {
        min-height: 44px;
        min-width: 44px;
        padding: 10px 15px;
        border-radius: 11px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        font-size: 13px;
        font-weight: 700;
        box-sizing: border-box;
      }
      .tp-onboard-step-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.25px;
        background: rgba(56, 189, 248, 0.16);
        color: #7dd3fc;
        border: 1px solid rgba(56, 189, 248, 0.36);
      }
      body[data-theme="light"] .tp-onboard-step-badge {
        background: rgba(2, 132, 199, 0.12);
        color: #0369a1;
        border-color: rgba(2, 132, 199, 0.32);
      }
      body[data-theme="cyberpunk"] .tp-onboard-step-badge {
        background: rgba(0, 240, 255, 0.14);
        color: #00f0ff;
        border-color: rgba(0, 240, 255, 0.45);
      }
      .tp-onboard-conflict-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 14px 15px;
        border-radius: 12px;
        background: rgba(245, 158, 11, 0.12);
        border: 1px solid rgba(245, 158, 11, 0.46);
        color: var(--text);
      }
      .tp-onboard-conflict-card.is-danger {
        background: rgba(239, 68, 68, 0.11);
        border-color: rgba(248, 113, 113, 0.48);
      }
      body[data-theme="light"] .tp-onboard-conflict-card {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.42);
      }
      body[data-theme="light"] .tp-onboard-conflict-card.is-danger {
        background: #fef2f2;
        border-color: rgba(220, 38, 38, 0.38);
      }
      body[data-theme="cyberpunk"] .tp-onboard-conflict-card {
        background: rgba(245, 158, 11, 0.14);
        border-color: rgba(251, 191, 36, 0.56);
      }
      .tp-onboard-conflict-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13.5px;
        font-weight: 800;
        color: #fbbf24;
        margin: 0;
      }
      .tp-onboard-conflict-card.is-danger .tp-onboard-conflict-title {
        color: #fca5a5;
      }
      body[data-theme="light"] .tp-onboard-conflict-title {
        color: #b45309;
      }
      body[data-theme="light"] .tp-onboard-conflict-card.is-danger .tp-onboard-conflict-title {
        color: #b91c1c;
      }
      .tp-onboard-conflict-desc {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.48;
        color: var(--text);
      }
      .tp-onboard-conflict-actions {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
      }
      .tp-onboard-main-card {
        display: flex;
        flex-direction: column;
        gap: 11px;
        padding: 15px 16px;
        border-radius: 12px;
        background: rgba(56, 189, 248, 0.07);
        border: 1px solid rgba(56, 189, 248, 0.38);
      }
      body[data-theme="light"] .tp-onboard-main-card {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.34);
      }
      body[data-theme="cyberpunk"] .tp-onboard-main-card {
        background: rgba(0, 240, 255, 0.08);
        border-color: rgba(0, 240, 255, 0.45);
      }
      .tp-onboard-main-card.is-waiting {
        background: rgba(16, 185, 129, 0.08);
        border-color: rgba(16, 185, 129, 0.40);
      }
      body[data-theme="light"] .tp-onboard-main-card.is-waiting {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.34);
      }
      .tp-onboard-wait-progress {
        position: relative;
        width: 100%;
        height: 6px;
        border-radius: 999px;
        overflow: hidden;
        background: rgba(148, 163, 184, 0.22);
      }
      .tp-onboard-wait-progress-bar {
        position: absolute;
        top: 0;
        left: 0;
        width: 38%;
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, rgba(16, 185, 129, 0.35), #34d399, rgba(56, 189, 248, 0.85));
        animation: tpOnboardWaitSlide 2.2s ease-in-out infinite;
      }
      .tp-onboard-wait-progress-bar.is-paused {
        animation: none;
        width: 24%;
        opacity: 0.55;
      }
      @keyframes tpOnboardWaitSlide {
        0% { transform: translateX(-100%); }
        100% { transform: translateX(300%); }
      }
      .tp-onboard-more-details {
        border-radius: 10px;
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        background: var(--bg-elevated, rgba(255, 255, 255, 0.025));
        padding: 4px 12px;
      }
      body[data-theme="light"] .tp-onboard-more-details {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.12);
      }
      .tp-onboard-more-summary {
        cursor: pointer;
        list-style: none;
        min-height: 44px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        font-size: 12px;
        font-weight: 700;
        color: var(--muted);
      }
      .tp-onboard-more-summary::-webkit-details-marker {
        display: none;
      }
      .tp-onboard-more-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr));
        gap: 10px;
        padding: 4px 0 10px 0;
      }
      .tp-catalog-sync-progress {
        width: 100%;
        margin-top: 8px;
        padding: 9px 11px;
        border-radius: 10px;
        background: rgba(56, 189, 248, 0.10);
        border: 1px solid rgba(56, 189, 248, 0.34);
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      body[data-theme="light"] .tp-catalog-sync-progress {
        background: rgba(14, 165, 233, 0.09);
        border-color: rgba(2, 132, 199, 0.32);
      }
      body[data-theme="cyberpunk"] .tp-catalog-sync-progress {
        background: rgba(0, 240, 255, 0.09);
        border-color: rgba(0, 240, 255, 0.45);
      }
      .tp-catalog-sync-progress-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        font-size: 12px;
        font-weight: 700;
        color: var(--text);
      }
      .tp-catalog-sync-progress-pct {
        font-size: 11px;
        font-weight: 800;
        color: #38bdf8;
        font-variant-numeric: tabular-nums;
        flex-shrink: 0;
      }
      body[data-theme="light"] .tp-catalog-sync-progress-pct {
        color: #0284c7;
      }
      .tp-catalog-sync-progress-track {
        position: relative;
        width: 100%;
        height: 6px;
        border-radius: 999px;
        overflow: hidden;
        background: rgba(148, 163, 184, 0.22);
      }
      .tp-catalog-sync-progress-fill {
        height: 100%;
        border-radius: 999px;
        background: linear-gradient(90deg, #0ea5e9, #38bdf8, #34d399);
        transition: width 0.25s ease;
      }
      .tp-catalog-sync-progress-fill.is-indeterminate {
        width: 38% !important;
        animation: tpSyncProgressSlide 1.35s ease-in-out infinite;
      }
      @keyframes tpSyncProgressSlide {
        0% { transform: translateX(-110%); }
        100% { transform: translateX(280%); }
      }
      .tp-onboard-live-chip {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-height: 36px;
        padding: 5px 11px;
        border-radius: 999px;
        font-size: 12px;
        font-weight: 700;
        color: #a7f3d0;
        background: rgba(16, 185, 129, 0.11);
        border: 1px solid rgba(52, 211, 153, 0.30);
        font-variant-numeric: tabular-nums;
        line-height: 1.25;
      }
      body[data-theme="light"] .tp-onboard-live-chip {
        color: #047857;
        background: rgba(16, 185, 129, 0.10);
        border-color: rgba(16, 185, 129, 0.32);
      }
      .tp-onboard-live-chip.is-paused {
        color: var(--text-muted, #94a3b8);
        background: rgba(148, 163, 184, 0.10);
        border-color: rgba(148, 163, 184, 0.24);
      }
      .tp-onboard-live-dot {
        width: 7px;
        height: 7px;
        border-radius: 999px;
        background: #34d399;
        flex-shrink: 0;
        box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.45);
        animation: tpLiveDotPulse 2.4s ease-out infinite;
      }
      .tp-onboard-live-chip.is-paused .tp-onboard-live-dot {
        background: #94a3b8;
        animation: none;
        box-shadow: none;
      }
      @keyframes tpLiveDotPulse {
        0% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0.45); }
        70% { box-shadow: 0 0 0 6px rgba(52, 211, 153, 0); }
        100% { box-shadow: 0 0 0 0 rgba(52, 211, 153, 0); }
      }
      .tp-key-received-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 11px 14px;
        margin: 0 0 10px 0;
        border-radius: 12px;
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.18), rgba(6, 78, 59, 0.28));
        border: 1px solid rgba(52, 211, 153, 0.48);
        color: #d1fae5;
        font-size: 13px;
        font-weight: 700;
      }
      body[data-theme="light"] .tp-key-received-banner {
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.14), rgba(209, 250, 229, 0.85));
        border-color: rgba(16, 185, 129, 0.45);
        color: #065f46;
      }
      .tp-kcommit-diag-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 13px 15px;
        margin: 0 0 10px 0;
        border-radius: 12px;
        background: linear-gradient(145deg, rgba(239, 68, 68, 0.14), rgba(15, 23, 42, 0.90));
        border: 1px solid rgba(248, 113, 113, 0.48);
        color: var(--text, #f3f4f6);
      }
      body[data-theme="light"] .tp-kcommit-diag-card {
        background: linear-gradient(145deg, rgba(254, 226, 226, 0.92), #ffffff);
        border-color: rgba(220, 38, 38, 0.36);
        color: #0f172a;
      }
      .tp-kcommit-diag-title {
        display: flex;
        align-items: center;
        gap: 8px;
        font-size: 13.5px;
        font-weight: 800;
        color: #fca5a5;
      }
      body[data-theme="light"] .tp-kcommit-diag-title {
        color: #b91c1c;
      }
      .tp-kcommit-diag-desc {
        margin: 0;
        font-size: 12.5px;
        line-height: 1.5;
        color: var(--text-muted, #cbd5e1);
      }
      .tp-kcommit-diag-actions {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .tp-vip-empty-state-card {
        position: relative;
        overflow: hidden;
        grid-column: 1 / -1;
        margin-top: 6px;
        display: flex;
        flex-direction: column;
        gap: 11px;
        padding: 16px 18px;
        border-radius: var(--radius-md, 12px);
        border: 1px solid rgba(255, 255, 255, 0.10);
        background: rgba(19, 21, 26, 0.90);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.30);
      }
      .tp-vip-empty-state-card::before {
        content: "";
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        height: 2px;
        background: linear-gradient(90deg, rgba(14, 165, 233, 0.85), rgba(56, 189, 248, 0.85) 55%, rgba(56, 189, 248, 0.08));
        pointer-events: none;
      }
      body[data-theme="light"] .tp-vip-empty-state-card {
        background: #ffffff;
        border-color: rgba(17, 20, 24, 0.12);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.08);
      }
      .tp-vip-empty-state-card.is-waiting {
        border-color: rgba(52, 211, 153, 0.36);
      }
      .tp-vip-empty-state-card.is-waiting::before {
        background: linear-gradient(90deg, #10b981, #34d399 60%, rgba(52, 211, 153, 0.12));
      }
      .tp-vip-empty-state-card.is-warn {
        border-color: rgba(245, 158, 11, 0.38);
      }
      .tp-vip-empty-state-card.is-warn::before {
        background: linear-gradient(90deg, #f59e0b, #fbbf24 60%, rgba(245, 158, 11, 0.12));
      }
      .tp-vip-empty-state-card.is-err {
        border-color: rgba(248, 113, 113, 0.44);
      }
      .tp-vip-empty-state-card.is-err::before {
        background: linear-gradient(90deg, #ef4444, #f87171 60%, rgba(239, 68, 68, 0.12));
      }
      .tp-vip-empty-state-desc {
        font-size: 12.5px;
        color: var(--text-muted);
        line-height: 1.5;
        margin: 0;
        max-width: 72ch;
      }
      .tp-vip-empty-state-actions {
        display: flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      /* Fire TV / Android TV 10-Foot Optimierungen fuer Device-Onboarding & Empty-State */
      body[data-device="tv"] .tp-device-onboarding-card {
        padding: 20px 24px;
        gap: 16px;
        border-radius: 14px;
        background: #13151a;
        border-width: 1.5px;
      }
      body[data-device="tv"][data-theme="light"] .tp-device-onboarding-card {
        background: #ffffff;
      }
      body[data-device="tv"] .tp-onboard-title {
        font-size: 22px;
      }
      body[data-device="tv"] .tp-onboard-subtitle {
        font-size: 15px;
        line-height: 1.48;
      }
      body[data-device="tv"] .tp-onboard-kicker {
        font-size: 12.5px;
      }
      body[data-device="tv"] .tp-onboard-step-title {
        font-size: 16.5px;
      }
      body[data-device="tv"] :is(.tp-onboard-step-desc, .tp-onboard-status-note, .tp-vip-empty-state-desc) {
        font-size: 14.5px;
      }
      body[data-device="tv"] .tp-onboard-touch-btn {
        min-height: 50px;
        padding: 11px 18px;
        font-size: 15px;
        border-radius: 11px;
      }
      body[data-device="tv"] .tp-onboard-input {
        min-height: 50px;
        font-size: 16px;
        padding: 11px 14px;
      }
      body[data-device="tv"] .tp-onboard-qr-box {
        width: 164px;
        height: 164px;
        padding: 10px;
      }
      body[data-device="tv"] .tp-onboard-pair-code {
        font-size: 28px;
        letter-spacing: 4px;
        padding: 11px 16px;
      }
      body[data-device="tv"] .tp-onboard-sas-code {
        font-size: 24px;
        letter-spacing: 4px;
      }
      body[data-device="tv"] .tp-onboard-more-summary {
        min-height: 50px;
        font-size: 14.5px;
      }
      body[data-device="tv"] .tp-vip-empty-state-card {
        padding: 20px 24px;
        background: #13151a;
      }

      /* Einheitliches TelePort Overlay-/Dialog-System (MTProto-Login, BYO-API, Bot-Start, Codec-Hinweis, Keyring) */
      .tp-overlay-backdrop {
        position: fixed;
        inset: 0;
        z-index: 999998;
        background: rgba(2, 6, 23, 0.84);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: calc(14px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        overflow-y: auto;
        box-sizing: border-box;
      }
      .tp-overlay-card {
        background: var(--surface, #13151a);
        color: var(--text, #f3f4f6);
        border: 1px solid rgba(56, 189, 248, 0.36);
        border-radius: var(--radius-lg, 16px);
        max-width: 460px;
        width: 100%;
        max-height: calc(100vh - 32px);
        max-height: calc(100dvh - 28px - var(--tg-safe-top, env(safe-area-inset-top, 0px)) - var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
        overflow-y: auto;
        padding: 20px 22px;
        box-shadow: 0 22px 54px rgba(0, 0, 0, 0.72);
        box-sizing: border-box;
        font-family: inherit;
      }
      .tp-overlay-card.is-warn {
        border-color: rgba(245, 158, 11, 0.48);
      }
      body[data-theme="light"] .tp-overlay-backdrop {
        background: rgba(15, 23, 42, 0.56);
      }
      body[data-theme="light"] .tp-overlay-card {
        background: var(--surface, #ffffff);
        color: var(--text, #111418);
        border-color: rgba(2, 132, 199, 0.32);
        box-shadow: 0 18px 46px rgba(15, 23, 42, 0.22);
      }
      body[data-theme="light"] .tp-overlay-header {
        border-bottom-color: rgba(15, 23, 42, 0.10);
      }
      body[data-theme="cyberpunk"] .tp-overlay-card {
        background: rgba(10, 6, 24, 0.97);
        border-color: rgba(0, 240, 255, 0.55);
      }
      .tp-overlay-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding-bottom: 12px;
        margin-bottom: 14px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
      }
      .tp-overlay-header.is-top-aligned {
        align-items: flex-start;
      }
      .tp-overlay-title-wrap {
        min-width: 0;
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .tp-overlay-title {
        font-size: 16px;
        font-weight: 800;
        color: var(--text, #f3f4f6);
        line-height: 1.3;
        min-width: 0;
      }
      .tp-overlay-subtitle {
        font-size: 12px;
        color: var(--muted, #9ca3af);
        line-height: 1.4;
        font-weight: 500;
      }
      .tp-overlay-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      @media (max-width: 430px) {
        .tp-overlay-card,
        .submodal-box,
        .page-jump-modal-box,
        .tp-kb-help-card {
          padding: 14px;
          border-radius: 14px;
        }
        .tp-keyring-tabs {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
        .tp-overlay-actions {
          justify-content: stretch;
        }
        .tp-overlay-actions > .btn {
          flex: 1 1 auto;
          justify-content: center;
          min-height: 40px;
        }
        .tp-vault-banner {
          font-size: 12px;
          padding: 10px 12px;
          gap: 8px;
        }
      }
      .tp-overlay-desc {
        font-size: 12.5px;
        line-height: 1.5;
        color: var(--muted, #9ca3af);
        margin: 0 0 12px 0;
      }
      .tp-overlay-guide {
        background: var(--bg-elevated, #22262f);
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        border-radius: 10px;
        padding: 10px 12px;
        margin-bottom: 12px;
        font-size: 11.5px;
        color: var(--muted, #9ca3af);
        line-height: 1.5;
      }
      .tp-overlay-guide b,
      .tp-overlay-guide strong {
        color: var(--text, #f3f4f6);
      }
      .tp-overlay-guide a {
        color: var(--accent-primary, #38bdf8);
        font-weight: 700;
        text-decoration: underline;
      }
      .tp-overlay-label {
        display: block;
        font-size: 11.5px;
        font-weight: 700;
        color: var(--muted, #9ca3af);
        margin-bottom: 4px;
      }
      .tp-overlay-tab-row {
        display: flex;
        gap: 6px;
        margin-bottom: 14px;
      }
      .tp-overlay-tab-row > .btn {
        flex: 1;
        justify-content: center;
      }
      .tp-overlay-actions {
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 10px;
      }
      .tp-overlay-status {
        margin-top: 10px;
        font-size: 12px;
        min-height: 18px;
        color: var(--accent-primary, #38bdf8);
        line-height: 1.4;
      }
      .tp-overlay-status.is-err {
        color: #fb7185;
      }
      body[data-theme="light"] .tp-overlay-status.is-err {
        color: #dc2626;
      }
      .tp-overlay-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 8px;
        background: rgba(56, 189, 248, 0.14);
        color: var(--accent-primary, #38bdf8);
        border: 1px solid rgba(56, 189, 248, 0.34);
      }
      .tp-overlay-badge.is-ok {
        background: rgba(16, 185, 129, 0.14);
        color: #34d399;
        border-color: rgba(16, 185, 129, 0.36);
      }
      body[data-theme="light"] .tp-overlay-badge.is-ok {
        color: #047857;
      }
      .tp-overlay-qr-box {
        background: var(--bg-elevated, #22262f);
        border: 1px dashed var(--accent-primary, #38bdf8);
        border-radius: 12px;
        padding: 14px;
        margin-bottom: 8px;
        font-size: 12px;
        color: var(--text, #f3f4f6);
      }
      .tp-vault-banner {
        position: fixed;
        top: calc(var(--tg-safe-top, env(safe-area-inset-top, 0px)) + 12px);
        left: 50%;
        transform: translateX(-50%);
        z-index: 999999;
        max-width: calc(100vw - 20px - var(--tg-safe-left, env(safe-area-inset-left, 0px)) - var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        width: min(540px, 100%);
        background: var(--surface, #13151a);
        color: var(--text, #f3f4f6);
        border: 1px solid rgba(245, 158, 11, 0.72);
        padding: 11px 14px;
        border-radius: 12px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.65);
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px 12px;
        font-size: clamp(11.5px, calc(12.5px * var(--scale-text)), 14.5px);
        font-weight: 700;
        box-sizing: border-box;
      }
      body[data-theme="light"] .tp-vault-banner {
        box-shadow: 0 12px 32px rgba(15, 23, 42, 0.18);
      }
      .tp-overlay-card.is-wide {
        max-width: 680px;
      }
      .tp-overlay-card.is-compact {
        max-width: 440px;
      }
      /* Vereinfachtes Konto- & Anmeldungs-Fenster (Mobile-First, ruhig, ohne Box-in-Box-Überladung) */
      .tp-overlay-card.tp-acc-modal {
        max-width: 468px;
        border-color: rgba(255, 255, 255, 0.11);
        padding: 18px 18px 16px 18px;
      }
      body[data-theme="light"] .tp-overlay-card.tp-acc-modal {
        border-color: rgba(17, 20, 24, 0.12);
      }
      .tp-acc-stack {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .tp-acc-seg {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 4px;
        padding: 4px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.045);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .tp-acc-seg {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-acc-seg-btn {
        appearance: none;
        -webkit-appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        min-height: 38px;
        padding: 6px 10px;
        border: 0;
        border-radius: 7px;
        background: transparent;
        color: var(--muted, #9ca3af);
        font-family: inherit;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.14s ease, color 0.14s ease;
      }
      .tp-acc-seg-btn.is-active {
        background: rgba(255, 255, 255, 0.12);
        color: #ffffff;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.28);
      }
      body[data-theme="light"] .tp-acc-seg-btn.is-active {
        background: #ffffff;
        color: #0f172a;
        box-shadow: 0 1px 4px rgba(15, 23, 42, 0.12);
      }
      .tp-acc-seg-btn:focus-visible,
      .tp-acc-seg-btn.spatial-focus {
        outline: 2px solid #38bdf8;
        outline-offset: 1px;
      }
      .tp-acc-subseg {
        display: inline-grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 3px;
        padding: 3px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.07);
        width: 100%;
      }
      body[data-theme="light"] .tp-acc-subseg {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-acc-subseg .tp-acc-seg-btn {
        min-height: 32px;
        font-size: 12px;
      }
      .tp-acc-card {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 14px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .tp-acc-card {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-acc-card-head {
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .tp-acc-card-title {
        font-size: 14px;
        font-weight: 800;
        color: var(--text, #f3f4f6);
        line-height: 1.3;
      }
      .tp-acc-card-desc {
        margin: 0;
        font-size: 12px;
        color: var(--muted, #9ca3af);
        line-height: 1.45;
      }
      .tp-acc-primary-cta {
        width: 100%;
        min-height: 44px;
        justify-content: center;
        font-size: 13.5px;
        font-weight: 800;
        border-radius: 10px;
      }
      .tp-acc-field-group {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tp-acc-input {
        width: 100%;
        min-height: 42px;
        padding: 9px 12px;
        font-size: 13.5px;
        border-radius: 9px;
        box-sizing: border-box;
      }
      .tp-acc-pwd-row {
        display: flex;
        align-items: stretch;
        gap: 6px;
      }
      .tp-acc-pwd-row .tp-acc-input {
        flex: 1 1 auto;
        min-width: 0;
      }
      .tp-acc-eye-btn {
        min-width: 42px;
        min-height: 42px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        border-radius: 9px;
        flex-shrink: 0;
      }
      .tp-acc-profile-bar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 12px 14px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .tp-acc-profile-bar {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-acc-profile-id {
        display: flex;
        align-items: center;
        gap: 10px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .tp-acc-avatar {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        background: rgba(16, 185, 129, 0.14);
        border: 1px solid rgba(16, 185, 129, 0.28);
        color: #34d399;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .tp-acc-profile-text {
        display: flex;
        flex-direction: column;
        gap: 1px;
        min-width: 0;
      }
      .tp-acc-profile-name {
        font-size: 14.5px;
        font-weight: 800;
        color: var(--text, #f3f4f6);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-acc-profile-meta {
        font-size: 11.5px;
        font-weight: 600;
        color: var(--muted, #9ca3af);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-acc-logout-btn {
        min-height: 36px;
        padding: 0 11px;
        font-size: 12px;
        font-weight: 700;
        border-radius: 8px;
        flex-shrink: 0;
      }
      .tp-acc-quick-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 8px;
      }
      .tp-acc-quick-grid .btn {
        min-height: 44px;
        justify-content: center;
        font-size: 12.5px;
        font-weight: 700;
        border-radius: 10px;
        padding: 8px 10px;
      }
      .tp-acc-drawer {
        border-radius: 11px;
        background: rgba(255, 255, 255, 0.025);
        border: 1px solid rgba(255, 255, 255, 0.08);
        overflow: hidden;
      }
      body[data-theme="light"] .tp-acc-drawer {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-acc-drawer-summary {
        list-style: none;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-height: 44px;
        padding: 10px 13px;
        font-size: 13px;
        font-weight: 700;
        color: var(--text, #f3f4f6);
        user-select: none;
      }
      .tp-acc-drawer-summary:is(.spatial-focus, :focus-visible) {
        outline: 2px solid #38bdf8;
        outline-offset: -2px;
        background: rgba(56, 189, 248, 0.10);
      }
      body[data-device="tv"] .tp-acc-drawer-chevron {
        transition: none;
      }
      .tp-ref-link-box {
        padding: 10px 12px;
        margin-bottom: 10px;
        border-color: rgba(16, 185, 129, 0.35);
        background: rgba(16, 185, 129, 0.08);
      }
      .tp-ref-btn-row {
        display: flex;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 6px;
      }
      .tp-ref-btn-row > .btn {
        flex: 1 1 120px;
        min-height: 40px;
      }
      .tp-ref-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
        contain: layout style;
      }
      .tp-ref-row {
        padding: 8px 10px;
        display: flex;
        flex-direction: row;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        content-visibility: auto;
        contain-intrinsic-size: auto 56px;
      }
      .tp-ref-row-meta {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-top: 2px;
      }
      .tp-ref-pill {
        display: inline-flex;
        align-items: center;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 700;
        line-height: 1.3;
        border: 1px solid transparent;
      }
      .tp-ref-pill.is-open {
        color: #6ee7b7;
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(16, 185, 129, 0.32);
      }
      .tp-ref-pill.is-used {
        color: #bae6fd;
        background: rgba(14, 165, 233, 0.14);
        border-color: rgba(56, 189, 248, 0.32);
      }
      .tp-ref-pill.is-revoked {
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.14);
        border-color: rgba(239, 68, 68, 0.32);
      }
      .tp-ref-pill.is-expired {
        color: var(--muted, #9ca3af);
        background: rgba(148, 163, 184, 0.12);
        border-color: rgba(148, 163, 184, 0.24);
      }
      body[data-theme="light"] .tp-ref-pill.is-open { color: #047857; }
      body[data-theme="light"] .tp-ref-pill.is-used { color: #0369a1; }
      body[data-theme="light"] .tp-ref-pill.is-revoked { color: #b91c1c; }
      .tp-ref-revoke-btn {
        flex-shrink: 0;
        font-size: 12px;
        min-height: 36px;
        padding: 6px 10px;
      }
      .tp-ref-warn {
        color: #fde68a;
        line-height: 1.45;
        margin-bottom: 8px;
      }
      .tp-ref-warn.is-frozen {
        color: #fca5a5;
      }
      body[data-theme="light"] .tp-ref-warn { color: #92400e; }
      body[data-theme="light"] .tp-ref-warn.is-frozen { color: #b91c1c; }
      .tp-acc-drawer .btn:is(.spatial-focus, :focus-visible),
      .tp-acc-drawer .tp-acc-input:is(.spatial-focus, :focus-visible) {
        outline: 2px solid #38bdf8;
        outline-offset: 2px;
      }
      .tp-acc-drawer-summary::-webkit-details-marker {
        display: none;
      }
      .tp-acc-drawer-summary-meta {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 11.5px;
        font-weight: 600;
        color: var(--muted, #9ca3af);
        flex-shrink: 0;
      }
      .tp-acc-drawer-chevron {
        font-size: 11px;
        opacity: 0.7;
        transition: transform 0.16s ease;
      }
      .tp-acc-drawer[open] > .tp-acc-drawer-summary .tp-acc-drawer-chevron {
        transform: rotate(180deg);
      }
      .tp-acc-drawer-body {
        display: flex;
        flex-direction: column;
        gap: 10px;
        padding: 2px 13px 13px 13px;
        border-top: 1px solid rgba(255, 255, 255, 0.06);
      }
      body[data-theme="light"] .tp-acc-drawer-body {
        border-top-color: rgba(15, 23, 42, 0.08);
      }
      .tp-acc-divider {
        height: 1px;
        background: rgba(255, 255, 255, 0.07);
        margin: 2px 0;
      }
      body[data-theme="light"] .tp-acc-divider {
        background: rgba(15, 23, 42, 0.08);
      }
      .tp-acc-alt-row {
        width: 100%;
        min-height: 42px;
        justify-content: flex-start;
        padding: 8px 11px;
        font-size: 12.5px;
        font-weight: 700;
        border-radius: 9px;
      }
      .tp-acc-reset-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding-top: 4px;
      }
      .tp-acc-feedback {
        font-size: 12px;
        line-height: 1.4;
        color: #f87171;
      }
      .tp-acc-feedback:empty {
        display: none;
      }
      .tp-acc-modal .tp-account-diag-details {
        margin: 0;
        background: transparent;
        border-color: rgba(255, 255, 255, 0.08);
      }
      body[data-device="tv"] .tp-overlay-card.tp-acc-modal {
        max-width: 600px;
        padding: 22px 24px;
      }
      body[data-device="tv"] :is(.tp-acc-seg-btn, .tp-acc-primary-cta, .tp-acc-drawer-summary, .tp-acc-alt-row, .tp-acc-input, .tp-acc-eye-btn),
      body[data-device="tv"] .tp-acc-quick-grid .btn {
        min-height: 48px;
        font-size: 14.5px;
      }
      .tp-overlay-subtitle-row {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 5px;
      }
      .tp-keyring-tabs {
        display: grid;
        grid-template-columns: repeat(4, minmax(0, 1fr));
        gap: 6px;
        padding: 4px;
        border-radius: 11px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.04));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
        margin-bottom: 14px;
      }
      @media (max-width: 620px) {
        .tp-keyring-tabs {
          grid-template-columns: repeat(2, minmax(0, 1fr));
        }
      }
      .tp-keyring-tab {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--muted, #9ca3af);
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        text-align: center;
        line-height: 1.25;
        transition: background 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      @media (hover: hover) {
        .tp-keyring-tab:hover {
          color: var(--text, #f3f4f6);
          background: rgba(255, 255, 255, 0.05);
        }
      }
      .tp-keyring-tab.is-active {
        background: rgba(14, 165, 233, 0.18);
        border-color: rgba(56, 189, 248, 0.55);
        color: var(--text, #f3f4f6);
      }
      body[data-theme="light"] .tp-keyring-tabs {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      @media (hover: hover) {
        body[data-theme="light"] .tp-keyring-tab:hover {
          background: rgba(15, 23, 42, 0.06);
        }
      }
      body[data-theme="light"] .tp-keyring-tab.is-active {
        background: #ffffff;
        border-color: #0284c7;
        color: #0369a1;
        box-shadow: 0 2px 6px rgba(15, 23, 42, 0.08);
      }
      body[data-device="tv"] .tp-keyring-tab {
        transition: none !important;
      }
      .tp-keyring-section {
        padding: 13px 14px;
        border-radius: 12px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.04));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        display: flex;
        flex-direction: column;
        gap: 9px;
      }
      .tp-keyring-section.is-sky { border-color: rgba(56, 189, 248, 0.34); }
      .tp-keyring-section.is-emerald { border-color: rgba(16, 185, 129, 0.36); }
      .tp-keyring-section.is-amber { border-color: rgba(245, 158, 11, 0.42); }
      body[data-theme="light"] .tp-keyring-section {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .tp-keyring-section-title {
        display: flex;
        align-items: center;
        gap: 7px;
        font-size: 13px;
        font-weight: 800;
        color: var(--text, #f3f4f6);
      }
      .tp-keyring-status-banner {
        padding: 9px 12px;
        border-radius: 10px;
        background: rgba(14, 165, 233, 0.12);
        border: 1px solid rgba(56, 189, 248, 0.38);
        font-size: 12px;
        color: var(--text, #f3f4f6);
        line-height: 1.45;
        margin-bottom: 12px;
      }
      .tp-keyring-status-banner.is-ok {
        background: rgba(16, 185, 129, 0.12);
        border-color: rgba(16, 185, 129, 0.42);
      }
      .tp-keyring-status-banner.is-err {
        background: rgba(239, 68, 68, 0.12);
        border-color: rgba(248, 113, 113, 0.48);
      }
      .tp-keyring-sas-card {
        padding: 14px;
        border-radius: 12px;
        background: rgba(16, 185, 129, 0.10);
        border: 1.5px solid rgba(16, 185, 129, 0.55);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .tp-keyring-sas-card.is-amber {
        background: rgba(245, 158, 11, 0.11);
        border-color: rgba(245, 158, 11, 0.58);
      }
      .tp-keyring-url-row {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 9px;
        background: var(--bg, #0b0c0f);
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
      }
      body[data-theme="light"] .tp-keyring-url-row {
        background: #ffffff;
        border-color: #cbd5e1;
      }
      .tp-keyring-url-text {
        flex: 1;
        min-width: 0;
        font-size: 11.5px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: var(--accent-primary, #38bdf8);
        word-break: break-all;
        text-align: left;
      }
      .tp-keyring-empty {
        padding: 20px 14px;
        text-align: center;
        color: var(--muted, #9ca3af);
        font-size: 12.5px;
        border-radius: 10px;
        border: 1px dashed var(--border-subtle, rgba(255, 255, 255, 0.14));
      }
      .tp-keyring-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 14px;
        padding-top: 12px;
        border-top: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
      }
      .tp-v1-inline-card {
        padding: 11px 12px;
        border-radius: 11px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.04));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
        color: var(--text, #f3f4f6);
      }
      .tp-v1-inline-card.is-accent {
        background: linear-gradient(135deg, rgba(14, 165, 233, 0.11), rgba(19, 21, 26, 0.72));
        border-color: rgba(56, 189, 248, 0.36);
      }
      body[data-theme="light"] .tp-v1-inline-card {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .tp-v1-inline-card.is-accent {
        background: linear-gradient(135deg, rgba(14, 165, 233, 0.08), #f8fafc);
        border-color: rgba(2, 132, 199, 0.36);
      }
      .tp-antispam-hud-card {
        pointer-events: auto;
        background: rgba(19, 21, 26, 0.96);
        color: var(--text, #f3f4f6);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        border: 1px solid rgba(16, 185, 129, 0.55);
        border-radius: 12px;
        padding: 10px 12px;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.62);
        font-variant-numeric: tabular-nums;
      }
      body[data-theme="light"] .tp-antispam-hud-card {
        background: rgba(255, 255, 255, 0.97);
        color: #111418;
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .tp-overlay-card [style*="color:#34d399"] { color: #047857 !important; }
      body[data-theme="light"] .tp-overlay-card :is([style*="color:#fbbf24"], [style*="color:#fde68a"]) { color: #b45309 !important; }
      body[data-theme="light"] .tp-overlay-card :is([style*="color:#38bdf8"], [style*="color:#7dd3fc"]) { color: var(--tp-light-override-sky) !important; }
      body[data-theme="light"] .tp-overlay-card [style*="color:#c4b5fd"] { color: #6d28d9 !important; }
      body[data-theme="light"] .tp-overlay-card :is([style*="color:#f87171"], [style*="color:#fca5a5"]) { color: #dc2626 !important; }
      /* Barrierefreie Hochkontrast-Fokusindikatoren (WCAG 2.1 AA/AAA >= 3:1 in Dark & Light, 0ms Lite-GPU-tauglich auf TV) */
      :is(.tp-keyring-tab, .tp-admin-primary-tab, .backup-input, .tma-select, .detail-version-select, .rm-ctrl-select, .rm-ctrl-input, .tv-sofa-btn):is(.spatial-focus, :focus-visible),
      :is(.tp-overlay-card .btn, .tp-overlay-card .tma-input, .tp-overlay-card .tma-select, .tp-status-ampel-banner .btn, .tp-device-onboarding-card .btn, .tp-device-onboarding-card .tp-onboard-input, .tp-device-onboarding-card .tp-onboard-more-summary, .tp-device-onboarding-card .tp-onboard-pair-code, .tp-vip-empty-state-card .btn):is(.spatial-focus, :focus-visible),
      .tp-overlay-card input[type="checkbox"]:is(.spatial-focus, :focus-visible),
      .tp-overlay-card summary:is(.spatial-focus, :focus-visible),
      :is(#tpStatusAmpelBannerMount details > summary, #appRoot details > summary, #modalRoot details > summary, #subModalOverlayRoot details > summary, #manualNoTmdbConfirmModalOverlay details > summary):is(.spatial-focus, :focus-visible),
      :is(#appRoot input[type="checkbox"], #modalRoot input[type="checkbox"], #subModalOverlayRoot input[type="checkbox"], #manualNoTmdbConfirmModalOverlay input[type="checkbox"]):is(.spatial-focus, :focus-visible),
      :is(#tpWebStreamUnmuteBtn, #tpWebStreamManualPlayBtn):is(.spatial-focus, :focus-visible) {
        outline: 3px solid var(--tp-focus-ring) !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 2px var(--tp-focus-ring-gap), 0 0 0 5px var(--tp-focus-ring) !important;
      }
      body[data-device="tv"] .tp-overlay-card :is(.btn, .tp-keyring-tab):is(.spatial-focus, :focus-visible),
      body[data-device="tv"] .tp-overlay-card :is(.tma-input:focus, .tma-select:focus),
      body[data-device="tv"] .tp-overlay-card :is(.tma-input, .tma-select).spatial-focus,
      body[data-device="tv"] .tp-overlay-card input[type="checkbox"].spatial-focus,
      body[data-device="tv"] .tp-overlay-card summary.spatial-focus,
      body[data-device="tv"] :is(.tp-admin-primary-tab, .tp-kb-help-close-btn, .backup-input, .tma-select, .detail-version-select, .rm-ctrl-select, .rm-ctrl-input, .tv-sofa-btn, .cinema-dock-btn, .cinema-dock-scrubber, .cinema-top-hud-close, .cinema-pause-center-btn, .cinema-overlay-btn).spatial-focus,
      body[data-device="tv"] :is(.tp-status-ampel-banner .btn, .tp-device-onboarding-card .btn):is(.spatial-focus, :focus-visible),
      body[data-device="tv"] :is(.tp-device-onboarding-card .tp-onboard-input, .tp-device-onboarding-card .tp-onboard-more-summary, .tp-device-onboarding-card .tp-onboard-pair-code, .tp-vip-empty-state-card .btn).spatial-focus,
      body[data-device="tv"] :is(#tpStatusAmpelBannerMount details > summary, #appRoot details > summary, #modalRoot details > summary, #subModalOverlayRoot details > summary, #manualNoTmdbConfirmModalOverlay details > summary).spatial-focus,
      body[data-device="tv"] :is(#appRoot input[type="checkbox"], #modalRoot input[type="checkbox"], #subModalOverlayRoot input[type="checkbox"], #manualNoTmdbConfirmModalOverlay input[type="checkbox"]).spatial-focus,
      body[data-device="tv"] :is(#tpWebStreamUnmuteBtn, #tpWebStreamManualPlayBtn).spatial-focus {
        outline: 3px solid var(--tp-focus-ring) !important;
        outline-offset: 2px !important;
        box-shadow: none !important;
      }
      /* Universeller TV- & Tastatur-Sicherheitsring: Kein fokussiertes Element darf jemals unsichtbar bleiben */
      body[data-device="tv"] .spatial-focus:not(.card):not(.detail-cast-card):not(.detail-sim-card):not(.media-mode-tab),
      body.kb-nav-active .spatial-focus:not(.card):not(.detail-cast-card):not(.detail-sim-card):not(.media-mode-tab) {
        outline: 3px solid var(--tp-focus-ring) !important;
        outline-offset: 2px !important;
      }

      .tp-admin-primary-tabs {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 8px;
        margin-bottom: 10px;
      }
      @media (max-width: 680px) {
        .tp-admin-primary-tabs {
          grid-template-columns: 1fr;
        }
      }
      .tp-admin-primary-tab {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 11px 14px;
        border-radius: 11px;
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.14));
        background: var(--bg-elevated, rgba(15, 23, 42, 0.48));
        color: var(--text);
        font-size: 13px;
        font-weight: 800;
        cursor: pointer;
        text-align: left;
        transition: border-color 0.16s ease, background 0.16s ease;
      }
      body[data-theme="light"] .tp-admin-primary-tab {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      .tp-admin-primary-tab.is-active {
        border-color: rgba(56, 189, 248, 0.72);
        background: rgba(14, 165, 233, 0.18);
        color: #fff;
      }
      body[data-theme="light"] .tp-admin-primary-tab.is-active {
        background: rgba(2, 132, 199, 0.14);
        color: #0369a1;
      }
      .tp-admin-subtabs {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        padding: 8px 10px;
        border-radius: 10px;
        background: var(--bg-elevated, rgba(15, 23, 42, 0.34));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        margin-bottom: 12px;
      }
      body[data-theme="light"] .tp-admin-subtabs {
        background: #f8fafc;
        border-color: #cbd5e1;
      }

      /* TOFU-Diagnose- & Recovery-Modal (Admin-Ed25519-PubKey-Mismatch & veralteter TPKEY1) */
      .tp-tofu-card {
        max-width: 520px;
      }
      .tp-tofu-card.is-danger {
        border-color: rgba(244, 63, 94, 0.56);
      }
      body[data-theme="light"] .tp-tofu-card.is-danger {
        border-color: rgba(225, 29, 72, 0.45);
      }
      .tp-tofu-fp-grid {
        display: grid;
        grid-template-columns: repeat(2, minmax(0, 1fr));
        gap: 10px;
        margin: 12px 0;
      }
      @media (max-width: 440px) {
        .tp-tofu-fp-grid {
          grid-template-columns: 1fr;
        }
      }
      .tp-tofu-fp-col {
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 11px 12px;
        border-radius: 11px;
        border: 1px solid rgba(148, 163, 184, 0.28);
        background: rgba(15, 23, 42, 0.44);
        min-width: 0;
      }
      .tp-tofu-fp-col.is-local {
        background: rgba(245, 158, 11, 0.11);
        border-color: rgba(245, 158, 11, 0.44);
      }
      .tp-tofu-fp-col.is-incoming {
        background: rgba(56, 189, 248, 0.11);
        border-color: rgba(56, 189, 248, 0.44);
      }
      .tp-tofu-fp-col.is-server-ok {
        background: rgba(16, 185, 129, 0.11);
        border-color: rgba(16, 185, 129, 0.44);
      }
      .tp-tofu-fp-col.is-outdated {
        background: rgba(244, 63, 94, 0.11);
        border-color: rgba(244, 63, 94, 0.46);
      }
      .tp-tofu-fp-label {
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.03em;
        text-transform: uppercase;
        color: var(--muted, #9ca3af);
      }
      .tp-tofu-fp-col.is-local .tp-tofu-fp-label { color: #fbbf24; }
      .tp-tofu-fp-col.is-incoming .tp-tofu-fp-label { color: #38bdf8; }
      .tp-tofu-fp-col.is-server-ok .tp-tofu-fp-label { color: #34d399; }
      .tp-tofu-fp-col.is-outdated .tp-tofu-fp-label { color: #fda4af; }
      .tp-tofu-fp-badge {
        display: inline-flex;
        align-items: center;
        align-self: flex-start;
        max-width: 100%;
        padding: 5px 10px;
        border-radius: 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
        font-size: 14px;
        font-weight: 800;
        letter-spacing: 0.05em;
        word-break: break-all;
        user-select: all;
        -webkit-user-select: all;
        color: #fff;
        background: rgba(2, 6, 23, 0.52);
        border: 1px solid rgba(255, 255, 255, 0.14);
      }
      .tp-tofu-fp-col.is-local .tp-tofu-fp-badge {
        color: #fde68a;
        border-color: rgba(245, 158, 11, 0.42);
      }
      .tp-tofu-fp-col.is-incoming .tp-tofu-fp-badge {
        color: #bae6fd;
        border-color: rgba(56, 189, 248, 0.42);
      }
      .tp-tofu-fp-col.is-server-ok .tp-tofu-fp-badge {
        color: #a7f3d0;
        border-color: rgba(16, 185, 129, 0.42);
      }
      .tp-tofu-fp-col.is-outdated .tp-tofu-fp-badge {
        color: #fecdd3;
        border-color: rgba(244, 63, 94, 0.42);
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-local {
        background: #fffbeb;
        border-color: #f59e0b;
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-incoming {
        background: #f0f9ff;
        border-color: #0284c7;
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-server-ok {
        background: #ecfdf5;
        border-color: #10b981;
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-outdated {
        background: #fff1f2;
        border-color: #e11d48;
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-local .tp-tofu-fp-label { color: #b45309; }
      body[data-theme="light"] .tp-tofu-fp-col.is-incoming .tp-tofu-fp-label { color: #0369a1; }
      body[data-theme="light"] .tp-tofu-fp-col.is-server-ok .tp-tofu-fp-label { color: #047857; }
      body[data-theme="light"] .tp-tofu-fp-col.is-outdated .tp-tofu-fp-label { color: #be123c; }
      body[data-theme="light"] .tp-tofu-fp-badge {
        background: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .tp-tofu-fp-col.is-local .tp-tofu-fp-badge { color: #92400e; }
      body[data-theme="light"] .tp-tofu-fp-col.is-incoming .tp-tofu-fp-badge { color: #075985; }
      body[data-theme="light"] .tp-tofu-fp-col.is-server-ok .tp-tofu-fp-badge { color: #065f46; }
      body[data-theme="light"] .tp-tofu-fp-col.is-outdated .tp-tofu-fp-badge { color: #9f1239; }
      .tp-tofu-note {
        font-size: 12px;
        line-height: 1.48;
        color: var(--muted, #9ca3af);
        padding: 9px 11px;
        border-radius: 10px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.04));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
        margin: 0 0 12px 0;
      }
      .tp-tofu-confirm-bar {
        margin-top: 12px;
        padding: 12px;
        border-radius: 11px;
        background: rgba(244, 63, 94, 0.12);
        border: 1px solid rgba(244, 63, 94, 0.45);
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      body[data-theme="light"] .tp-tofu-confirm-bar {
        background: #fff1f2;
        border-color: #f43f5e;
      }
      .tp-tofu-confirm-text {
        font-size: 12px;
        line-height: 1.45;
        color: var(--text, #f3f4f6);
        margin: 0;
      }
      .tp-tofu-touch-btn {
        min-height: 44px;
        padding: 10px 14px;
        font-size: 13px;
        font-weight: 700;
      }
      .tp-tofu-close-btn {
        min-width: 44px;
        min-height: 44px;
      }
      .tp-tofu-feedback {
        font-size: 12px;
        line-height: 1.4;
        min-height: 18px;
        color: #fbbf24;
      }
      body[data-theme="light"] .tp-tofu-feedback {
        color: #b45309;
      }
      .tp-onboard-conflict-fp-row {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
        margin: 8px 0 2px 0;
      }
      .tp-onboard-conflict-fp-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 8px;
        border-radius: 7px;
        font-size: 11.5px;
        font-weight: 700;
        background: rgba(15, 23, 42, 0.48);
        border: 1px solid rgba(148, 163, 184, 0.28);
        color: var(--text, #f3f4f6);
      }
      .tp-onboard-conflict-fp-pill code {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-weight: 800;
      }
      body[data-theme="light"] .tp-onboard-conflict-fp-pill {
        background: #ffffff;
        color: #0f172a;
        border-color: #cbd5e1;
      }
      /* Instant-Trefferzahl direkt im Suchfeld */
      .tp-search-hit-count {
        flex: 0 0 auto;
        font-size: 11px;
        font-weight: 800;
        line-height: 1;
        padding: 4px 7px;
        border-radius: 999px;
        background: rgba(14, 165, 233, 0.16);
        border: 1px solid rgba(56, 189, 248, 0.34);
        color: #7dd3fc;
        white-space: nowrap;
        pointer-events: none;
        margin-right: 28px;
      }
      body[data-theme="light"] .tp-search-hit-count {
        background: rgba(2, 132, 199, 0.12);
        border-color: rgba(2, 132, 199, 0.32);
        color: #0369a1;
      }
      /* Dezentes klickbares Delta-Sync Mini-Badge (+X neue Titel · Aktualisieren) */
      .tp-delta-sync-badge-wrap {
        display: flex;
        align-items: center;
        justify-content: flex-start;
        margin: 0 0 8px 0;
      }
      .tp-delta-sync-badge-wrap:empty {
        display: none;
        margin: 0;
      }
      .tp-delta-sync-badge {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-height: 36px;
        padding: 6px 13px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.45);
        background: rgba(14, 165, 233, 0.16);
        color: #e0f2fe;
        font-size: 12px;
        font-weight: 800;
        cursor: pointer;
        transition: background 0.16s ease, transform 0.12s ease, border-color 0.16s ease;
      }
      @media (hover: hover) {
        .tp-delta-sync-badge:hover {
          background: rgba(14, 165, 233, 0.28);
          border-color: #38bdf8;
        }
      }
      .tp-delta-sync-badge:active {
        transform: scale(0.98);
      }
      body[data-theme="light"] .tp-delta-sync-badge {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      .tp-delta-sync-pulse {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #38bdf8;
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.25);
      }
      /* Kompakte horizontale „Weiter schauen“-Leiste (Landscape-Kino-Karten, TV-optimiert, ohne !important) */
      .tp-cw-section {
        margin: 2px 0 10px 0;
      }
      .tp-cw-section.is-collapsed {
        margin: 0 0 8px 0;
      }
      .tp-cw-section:empty {
        display: none;
        margin: 0;
      }
      .tp-cw-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 6px;
      }
      .tp-cw-section.is-collapsed .tp-cw-header {
        margin-bottom: 0;
      }
      .tp-cw-heading {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: 13px;
        font-weight: 800;
        color: var(--text, #f8fafc);
        letter-spacing: 0.01em;
      }
      .tp-cw-count {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 20px;
        height: 18px;
        padding: 0 6px;
        border-radius: 999px;
        background: rgba(56, 189, 248, 0.14);
        border: 1px solid rgba(56, 189, 248, 0.28);
        font-size: 10.5px;
        font-weight: 800;
        color: #7dd3fc;
      }
      .tp-cw-collapse-btn {
        min-height: 28px;
        padding: 3px 10px;
        border-radius: 8px;
        border: 1px solid rgba(148, 163, 184, 0.22);
        background: rgba(15, 23, 42, 0.56);
        color: var(--text-muted, #cbd5e1);
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
      }
      .tp-cw-collapse-btn:focus-visible,
      .tp-cw-collapse-btn.spatial-focus {
        border-color: rgba(56, 189, 248, 0.72);
        color: #ffffff;
        background: rgba(14, 165, 233, 0.18);
      }
      .tp-cw-scroll {
        display: flex;
        align-items: stretch;
        gap: 9px;
        overflow-x: auto;
        overflow-y: hidden;
        padding: 3px 3px 6px 3px;
        -webkit-overflow-scrolling: touch;
        scrollbar-width: none;
        scroll-behavior: smooth;
      }
      .tp-cw-scroll::-webkit-scrollbar {
        display: none;
      }
      .tp-cw-card {
        position: relative;
        flex: 0 0 218px;
        width: 218px;
        min-height: 60px;
        display: flex;
        flex-direction: row;
        align-items: center;
        gap: 9px;
        padding: 5px 26px 5px 5px;
        box-sizing: border-box;
        border: 1px solid rgba(148, 163, 184, 0.18);
        border-radius: 11px;
        background: rgba(15, 23, 42, 0.68);
        color: var(--text, #f8fafc);
        text-align: left;
        cursor: pointer;
        overflow: hidden;
        transition: transform 0.15s ease, border-color 0.16s ease, box-shadow 0.16s ease, background 0.16s ease;
        -webkit-tap-highlight-color: transparent;
      }
      @media (min-width: 768px) {
        .tp-cw-card {
          flex: 0 0 238px;
          width: 238px;
          min-height: 64px;
        }
      }
      .tp-cw-card:focus-visible,
      .tp-cw-card.spatial-focus {
        transform: translateY(-1px);
        border-color: rgba(56, 189, 248, 0.78);
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.32), 0 6px 18px rgba(2, 132, 199, 0.24);
        background: rgba(15, 23, 42, 0.90);
      }
      @media (hover: hover) {
        .tp-cw-card:hover {
          transform: translateY(-1px);
          border-color: rgba(56, 189, 248, 0.68);
          box-shadow: 0 6px 18px rgba(2, 132, 199, 0.22);
        }
      }
      body[data-theme="light"] .tp-cw-card {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .tp-cw-collapse-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .tp-cw-count {
        background: rgba(2, 132, 199, 0.10);
        border-color: rgba(2, 132, 199, 0.25);
        color: #0369a1;
      }
      body[data-device="tv"] .tp-cw-scroll {
        padding: 4px 6px 8px 6px;
      }
      body[data-device="tv"] .tp-cw-card.spatial-focus {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2.5px #38bdf8, 0 8px 22px rgba(2, 132, 199, 0.34);
      }
      .tp-cw-poster-wrap {
        position: relative;
        flex: 0 0 86px;
        width: 86px;
        height: 50px;
        border-radius: 7px;
        background: rgba(15, 23, 42, 0.88);
        overflow: hidden;
      }
      .tp-cw-poster-img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .tp-cw-play-badge {
        position: absolute;
        right: 4px;
        bottom: 6px;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: rgba(15, 23, 42, 0.86);
        border: 1px solid rgba(255, 255, 255, 0.28);
        color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 6px rgba(0, 0, 0, 0.45);
      }
      .tp-cw-progress-track {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 3px;
        background: rgba(15, 23, 42, 0.78);
      }
      .tp-cw-progress-fill {
        height: 100%;
        background: linear-gradient(90deg, #0ea5e9, #38bdf8);
        border-radius: 0 2px 2px 0;
      }
      .tp-cw-meta {
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .tp-cw-title {
        font-size: 12px;
        font-weight: 800;
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-cw-sub {
        font-size: 10.5px;
        font-weight: 700;
        color: var(--text-muted, #94a3b8);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-cw-sub.is-next {
        color: #38bdf8;
      }
      .tp-cw-dismiss-btn {
        position: absolute;
        top: 4px;
        right: 4px;
        width: 22px;
        height: 22px;
        border-radius: 50%;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 14px;
        line-height: 1;
        color: rgba(148, 163, 184, 0.85);
        background: rgba(15, 23, 42, 0.52);
        border: 1px solid rgba(148, 163, 184, 0.18);
        opacity: 0.72;
        transition: opacity 0.15s ease, color 0.15s ease, background 0.15s ease;
      }
      .tp-cw-dismiss-btn:hover {
        opacity: 1;
        color: #ffffff;
        background: rgba(220, 38, 38, 0.78);
        border-color: rgba(248, 113, 113, 0.55);
      }
      body[data-device="tv"] .tp-cw-dismiss-btn {
        opacity: 0.45;
      }
      /* Integrierter Mikro-Fortschrittsbalken unten auf Haupt-Grid-Covern */
      .card-cw-microbar {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 3.5px;
        z-index: 4;
        background: rgba(15, 23, 42, 0.72);
        pointer-events: none;
      }
      .card-cw-microbar-fill {
        height: 100%;
        background: linear-gradient(90deg, #0ea5e9, #38bdf8);
        border-radius: 0 2px 2px 0;
      }
      .card-cw-microbar.is-done .card-cw-microbar-fill {
        background: linear-gradient(90deg, #10b981, #34d399);
      }
      /* Datenschutz-, TMDB- & Telegram-Sync-Post-Panel im Konto-Drawer */
      .tp-priv-stack {
        display: flex;
        flex-direction: column;
        gap: 10px;
      }
      .tp-priv-card {
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tp-priv-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .tp-priv-badge {
        display: inline-flex;
        align-items: center;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
        background: rgba(16, 185, 129, 0.16);
        border: 1px solid rgba(16, 185, 129, 0.36);
        color: #6ee7b7;
      }
      body[data-theme="light"] .tp-priv-badge {
        background: rgba(16, 185, 129, 0.12);
        color: #047857;
      }
      .tp-priv-check-row {
        display: flex;
        align-items: flex-start;
        gap: 9px;
        min-height: 36px;
        padding: 4px 0;
        cursor: pointer;
        font-size: 12.5px;
        line-height: 1.35;
      }
      .tp-priv-check-row input[type="checkbox"] {
        margin-top: 2px;
        width: 17px;
        height: 17px;
        flex-shrink: 0;
      }
      .tp-priv-radio-group {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .tp-priv-radio-item {
        display: flex;
        align-items: center;
        gap: 8px;
        min-height: 36px;
        padding: 6px 9px;
        border-radius: 9px;
        border: 1px solid rgba(148, 163, 184, 0.22);
        background: rgba(15, 23, 42, 0.42);
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
      }
      body[data-theme="light"] .tp-priv-radio-item {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .tp-priv-warn-banner {
        padding: 9px 11px;
        border-radius: 9px;
        background: rgba(245, 158, 11, 0.14);
        border: 1px solid rgba(245, 158, 11, 0.44);
        color: #fde68a;
        font-size: 11.8px;
        line-height: 1.4;
        font-weight: 600;
      }
      body[data-theme="light"] .tp-priv-warn-banner {
        background: rgba(245, 158, 11, 0.12);
        color: #92400e;
      }
      .tp-priv-actions {
        display: flex;
        flex-wrap: wrap;
        gap: 8px;
      }
      .tp-priv-btn {
        min-height: 44px;
        padding: 8px 13px;
        font-size: 12.5px;
      }
      .tp-priv-confirm-box,
      .tp-priv-approve-box {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px;
        border-radius: 10px;
        border: 1px solid rgba(248, 113, 113, 0.34);
        background: rgba(127, 29, 29, 0.18);
      }
      .tp-priv-approve-box {
        border-color: rgba(56, 189, 248, 0.34);
        background: rgba(14, 165, 233, 0.10);
      }
      .tp-priv-meta-line {
        font-size: 11.5px;
        font-weight: 700;
        color: var(--text-muted, #94a3b8);
      }
      .tp-priv-feedback {
        font-size: 11.8px;
        line-height: 1.38;
        font-weight: 600;
        min-height: 4px;
      }
      .tp-priv-feedback.is-ok {
        color: #6ee7b7;
      }
      .tp-priv-feedback.is-err {
        color: #fca5a5;
      }
      body[data-theme="light"] .tp-priv-feedback.is-ok {
        color: #047857;
      }
      body[data-theme="light"] .tp-priv-feedback.is-err {
        color: #b91c1c;
      }
      @media (max-width: 960px) {
        header {
          --top-bar-h: 42px;
          padding: calc(6px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(8px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 6px calc(8px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          gap: 5px;
        }
        header .top-btn-label,
        header .brand-text-wrap {
          display: none !important;
        }
        header #sidebarToggleBtn,
        header #navBtnWishlist,
        header .hero-hide-btn {
          position: relative;
          width: var(--top-bar-h) !important;
          min-width: var(--top-bar-h) !important;
          padding: 0 !important;
          gap: 0 !important;
          font-size: 14px !important;
          transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), min-width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, transform 0.2s ease;
        }
        header #sidebarToggleBtn .top-filter-count-badge {
          position: absolute;
          top: -4px;
          right: -4px;
          margin-left: 0;
          pointer-events: none;
          box-shadow: 0 2px 6px rgba(0, 0, 0, 0.48);
        }
        header #headerBrandLogo {
          width: var(--top-bar-h);
          min-width: var(--top-bar-h);
          padding: 0;
          transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), min-width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease;
        }
        header #mediaModeBanner {
          transition: max-width 0.24s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease, padding 0.2s ease;
        }
        .media-mode-tab {
          padding: 0 7px;
          font-size: 13px;
        }
        header:not(.mobile-search-expanded) .search-genre-trigger-label,
        header:not(.mobile-search-expanded) .search-genre-caret,
        header:not(.mobile-search-expanded) .search-genre-quick-reset {
          display: none !important;
        }
        header:not(.mobile-search-expanded) .search-genre-trigger-btn {
          width: 32px;
          min-width: 32px;
          max-width: 32px;
          padding: 0;
          justify-content: center;
        }
        header:not(.mobile-search-expanded) .search-genre-trigger-btn.has-active-genre {
          background: rgba(14, 165, 233, 0.25);
          box-shadow: inset 0 0 0 1.5px rgba(56, 189, 248, 0.78);
        }
        header .search-input-wrap input,
        header #searchInput,
        header .search-scope-select {
          font-size: 16px;
        }
        header:not(.mobile-search-expanded) .search-input-wrap input {
          padding: 0 24px 0 7px;
          font-size: 16px;
        }
        header.mobile-search-expanded {
          gap: 0 !important;
        }
        header.mobile-search-expanded #sidebarToggleBtn,
        header.mobile-search-expanded #topBarBackBtn,
        header.mobile-search-expanded #topBarAdjNavGroup,
        header.mobile-search-expanded #headerBrandLogo,
        header.mobile-search-expanded #mediaModeBanner,
        header.mobile-search-expanded #navBtnWishlist,
        header.mobile-search-expanded #heroHideBtn {
          width: 0 !important;
          min-width: 0 !important;
          max-width: 0 !important;
          padding: 0 !important;
          margin: 0 !important;
          border-width: 0 !important;
          opacity: 0 !important;
          pointer-events: none !important;
          overflow: hidden !important;
        }
        header.mobile-search-expanded .search-bar {
          flex: 1 1 100% !important;
          width: 100% !important;
          border-color: var(--accent-primary);
        }
        header.mobile-search-expanded .mobile-search-collapse-btn {
          display: inline-flex !important;
        }
        header.mobile-search-expanded .search-genre-trigger-btn {
          border-radius: 0;
          max-width: 116px;
          padding: 0 6px;
        }
        .search-autocomplete-box,
        .search-genre-dropdown-overlay {
          left: 8px;
          right: 8px;
        }
        .genre-overlay-grid {
          grid-template-columns: repeat(auto-fill, minmax(min(calc(138px * var(--scale-text, 1)), 100%), 1fr));
        }
        .hero-curtain-shell:not(.is-collapsed) { margin-top: calc(-1 * var(--sticky-header-height, 54px)); margin-bottom: 0px; }
        .hero-stage-wrap { margin: 0; }
        .hero,
        .detail-hero-stage { min-height: 100vh; min-height: 100dvh; height: 100dvh; padding: calc(var(--sticky-header-height, 54px) + 10px) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px))); border-radius: 0; }
        .hero-inner { min-height: clamp(320px, 64dvh, 540px); gap: 8px; }
        .hero-title-text {
          font-size: clamp(20px, 6.2vw, 32px);
          white-space: normal !important;
          overflow-wrap: break-word;
          transform: none !important;
          animation: none !important;
        }
        body[data-device="mobile"]:not(.kb-nav-active) header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn):focus-visible:not(.spatial-focus) {
          background: rgba(11, 12, 15, 0.56) !important;
          color: #f3f4f6 !important;
          border-color: rgba(255, 255, 255, 0.20) !important;
          outline: none !important;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30) !important;
        }
        body[data-device="mobile"]:not(.kb-nav-active) header#topUnifiedBar #sidebarToggleBtn:focus-visible:not(.spatial-focus) .top-btn-icon,
        body[data-device="mobile"]:not(.kb-nav-active) header#topUnifiedBar :is(.brand-logo, .media-mode-tab):focus-visible:not(.spatial-focus) * {
          color: #f3f4f6 !important;
        }
        .hero-desc { font-size: 12.5px; margin-bottom: 8px; }
        .hero-desc:not(.is-expanded) .expandable-desc-scroll { -webkit-line-clamp: 2; }
        .hero-desc.is-expanded .expandable-desc-scroll { max-height: 112px; }
        .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-action-primary-group .detail-btn-play-white, .detail-action-primary-group .detail-btn-glass { min-height: 42px; padding: 9px 14px; font-size: 12.5px; }
        :is(.hero-actions-box, .detail-action-primary-group).is-compact-row > :is(.hero-action-btn, .detail-btn-play-white, .detail-btn-glass) { padding: 9px 11px; gap: 6px; }
        :is(.hero-actions-box, .detail-action-primary-group).is-icon-secondary > .act-btn-secondary { min-width: 42px; padding-left: 10px; padding-right: 10px; gap: 0; }
        :is(.hero-actions-box, .detail-action-primary-group).is-ultra-compact > :is(.hero-action-btn, .detail-btn-play-white, .detail-btn-glass) { padding: 8px 9px; font-size: 12px; gap: 5px; }
        :is(.hero-actions-box, .detail-action-primary-group).is-ultra-compact > .act-btn-secondary { min-width: 38px; padding-left: 8px; padding-right: 8px; gap: 0; }
        .detail-hero-stage {
          min-height: 100vh;
          min-height: 100dvh;
          height: 100dvh;
          padding: calc(var(--sticky-header-height, 54px) + 10px) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          border-radius: 0;
        }
      }
      @media (max-width: 720px) and (min-width: 481px) {
        .sidebar-drawer.has-subpanel {
          width: min(calc(600px * var(--scale-menu)), 96vw);
        }
        .sidebar-drawer.has-subpanel .sidebar-body {
          width: 58px;
          padding: 8px 6px 20px;
          align-items: stretch;
        }
        .sidebar-drawer.has-subpanel .sidebar-body .sidebar-section {
          padding: 5px 3px;
        }
        .sidebar-drawer.has-subpanel .sidebar-body .sidebar-section-title,
        .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row-right,
        .sidebar-drawer.has-subpanel .sidebar-body #sidebarRandomBtn,
        .sidebar-drawer.has-subpanel .sidebar-body #sidebarFranchisesBtn {
          display: none;
        }
        .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row {
          justify-content: center;
          padding: 7px 0;
          font-size: 0;
          gap: 0;
        }
        .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row-left {
          justify-content: center;
          gap: 0;
        }
        .tv-quick-jump-elevator.has-subpanel {
          width: min(calc(600px * var(--scale-menu)), 96vw);
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
          width: 58px;
          padding: 8px 6px 20px;
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .sidebar-section {
          padding: 5px 3px;
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .sidebar-section-title,
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elev-label,
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elev-arrow,
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elev-count-badge {
          display: none;
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn {
          justify-content: center;
          padding: 7px 0;
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elev-btn-left {
          justify-content: center;
          gap: 0;
        }
      }
      @media (max-width: 480px) {
        .sidebar-drawer.has-subpanel .sidebar-body {
          display: none;
        }
        .sidebar-drawer.has-subpanel {
          width: min(calc(430px * var(--scale-menu)), 96vw);
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
          display: none;
        }
        .tv-quick-jump-elevator.has-subpanel {
          width: min(calc(430px * var(--scale-menu)), 96vw);
        }
        .tv-quick-jump-elevator.has-subpanel .tv-elevator-subpanel {
          flex: 1 1 auto;
          width: 100%;
        }
      }
      @media (max-width: 640px) {
        .tma-input,
        .tma-select,
        .tma-textarea {
          font-size: 16px;
        }
        .ff-controls-grid {
          display: flex;
          flex-wrap: nowrap;
          overflow-x: auto;
          overflow-y: hidden;
          gap: 7px;
          padding: 3px 22px 3px 2px;
          margin: -3px -2px;
          scrollbar-width: none;
          -ms-overflow-style: none;
          -webkit-overflow-scrolling: touch;
          touch-action: pan-x pan-y;
          overscroll-behavior-x: contain;
        }
        .ff-controls-grid > select,
        .ff-controls-grid > .btn {
          width: auto;
          flex: 0 0 auto;
          min-width: 0;
          min-height: clamp(38px, calc(40px * var(--scale-menu)), 48px);
          height: clamp(38px, calc(40px * var(--scale-menu)), 48px);
          padding-left: 11px;
          padding-right: 11px;
          border-radius: 11px;
          font-size: clamp(11.5px, calc(13px * var(--scale-menu)), 16px);
          font-weight: 700;
          justify-content: center;
          white-space: nowrap;
        }
        .ff-controls-grid > .btn.ff-worlds-btn {
          padding-left: 10px;
          padding-right: 10px;
          gap: 5px;
        }
        .ff-controls-grid > select {
          padding-left: clamp(10px, calc(11px * var(--scale-menu)), 14px);
          padding-right: clamp(22px, calc(25px * var(--scale-menu)), 30px);
          line-height: calc(clamp(38px, calc(40px * var(--scale-menu)), 48px) - 2px);
          text-align: left;
          text-align-last: left;
        }
        .ff-tab-btn {
          min-height: clamp(38px, calc(40px * var(--scale-menu)), 48px);
          padding: clamp(7px, calc(8px * var(--scale-menu)), 10px) clamp(10px, calc(12px * var(--scale-menu)), 16px);
        }
        .worlds-search-input {
          font-size: 16px;
        }
        .sort-select,
        .mode-filter-select,
        .new-filter-select {
          font-size: clamp(11.5px, calc(13px * var(--scale-menu)), 16px);
          min-height: clamp(38px, calc(40px * var(--scale-menu)), 48px);
          height: clamp(38px, calc(40px * var(--scale-menu)), 48px);
          line-height: calc(clamp(38px, calc(40px * var(--scale-menu)), 48px) - 2px);
        }
        .tp-header-vip-badge {
          height: 22px;
          padding: 0 7px;
          font-size: 10.5px;
        }
        .tp-k3-compact-hint {
          display: none;
        }
        .tp-k3-onboard-card.is-sheet {
          padding: 17px 15px;
          gap: 13px;
        }
        .tp-k3-code-input {
          font-size: 16px;
        }
        .tp-k3-sas3-chip {
          padding: 6px 5px;
          font-size: 11.5px;
        }
        .cinema-top-hud {
          padding: calc(10px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 10px calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          gap: 10px;
        }
        .cinema-start-center-shield,
        .detail-seek-ripple-badge.is-icon-circle {
          width: 72px;
          height: 72px;
        }
        .detail-seek-ripple-badge.is-icon-circle svg {
          width: 28px;
          height: 28px;
        }
        .cinema-pause-center-btn {
          width: 72px;
          height: 72px;
        }
        .cinema-pause-center-btn svg {
          width: 28px;
          height: 28px;
        }
        .cinema-pause-bottom-curtain {
          bottom: calc(92px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
          min-height: 0;
          padding: 0 calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 0 calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        }
        .cinema-overlay-btn {
          min-height: 42px;
          padding: 0 14px;
          font-size: 12.5px;
        }
        .detail-cinema-player-dock {
          width: 100%;
          bottom: 0;
          min-height: 84px;
          padding: 22px calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          gap: 7px;
          border-radius: 0;
        }
        .cinema-dock-controls-row {
          gap: 6px;
          min-height: 38px;
        }
        .cinema-dock-controls-left,
        .cinema-dock-controls-right {
          gap: 5px;
        }
        .cinema-dock-brand {
          display: none;
        }
        .cinema-teleport-watermark {
          right: calc(4px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
          bottom: calc(4px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
          min-width: 124px;
          min-height: 36px;
          padding: 5px 12px 5px 10px;
          font-size: 11px;
        }
        .cinema-dock-btn {
          height: 38px;
          min-width: 38px;
          padding: 0 9px;
          font-size: clamp(10px, calc(11.5px * var(--scale-text)), 14px);
        }
        #heroCinemaPlayBtn,
        #heroCinemaRestartBtn,
        #detailCinemaPlayBtn,
        #detailCinemaRestartBtn {
          width: 38px;
          height: 38px;
          min-width: 38px;
          padding: 0;
        }
        #heroCinemaMuteBtn,
        #detailCinemaMuteBtn {
          height: 38px;
          min-width: 38px;
          padding: 0 9px;
        }
        .cinema-vol-mini-pct {
          display: none;
        }
        .cinema-dock-btn svg {
          width: 15px;
          height: 15px;
        }
        .cinema-dock-time {
          font-size: clamp(9.5px, calc(11px * var(--scale-text)), 13.5px);
          padding-left: 2px;
        }
        #heroCinemaModeBtn span,
        #detailCinemaModeBtn span {
          display: none;
        }
        .detail-facts-grid {
          grid-template-columns: repeat(2, minmax(0, 1fr));
          gap: 10px 12px;
        }
        .detail-fact-cell.is-directors-cell,
        .detail-fact-cell.is-streaming-cell {
          grid-column: span 2;
        }
        .detail-credit-pill {
          min-height: 44px;
          padding: 8px 10px;
          margin-left: -4px;
        }
        .detail-credit-pill.detail-provider-launch-btn {
          min-height: 44px;
          padding: 8px 12px;
        }
        .detail-carousel-side-btn {
          flex: 0 0 24px;
          width: 24px;
          font-size: 16px;
          border-radius: 8px;
        }
        .detail-content-body {
          padding: calc(var(--sticky-header-height, 54px) + 58px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(56px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        }
        #controllerHudBar {
          display: none !important;
        }
        body:not(.kb-nav-active) .catalog-focus-info-bar {
          display: none !important;
        }
        .ep-row-top {
          gap: 8px;
        }
        .stream-more-btn,
        .btn-stream-clean {
          min-height: 38px;
        }
        .tp-status-ampel-banner.is-slim {
          padding: 5px 7px 5px 10px;
        }
        .tp-device-onboarding-card {
          padding: 14px 13px;
        }
        .tp-onboard-input {
          font-size: 16px;
        }
        .tp-overlay-card.tp-acc-modal {
          padding: 14px;
          border-radius: 14px;
        }
        .tp-acc-input {
          font-size: 16px;
          min-height: 44px;
        }
        .tp-acc-eye-btn {
          min-width: 44px;
          min-height: 44px;
        }
        .tp-acc-seg-btn {
          min-height: 42px;
        }
        .tp-acc-logout-btn {
          min-height: 40px;
        }
      }
      @media (max-width: 560px) {
        .tp-account-diag-row {
          flex-wrap: wrap;
        }
        .tp-account-diag-action-btn {
          min-height: 44px;
          width: 100%;
          justify-content: center;
        }
        .tp-overlay-card,
        .submodal-box,
        .page-jump-modal-box,
        .tp-kb-help-card {
          padding: 16px;
        }
      }
      @media (max-width: 540px) {
        .ep-remap-compare-grid {
          grid-template-columns: 1fr;
        }
        .ep-remap-compare-arrow {
          transform: rotate(90deg);
          margin: -2px auto;
        }
        .tp-status-slim-sep,
        .tp-status-slim-detail {
          display: none;
        }
        .tp-status-slim-btn .tp-lbl-short { display: inline; }
        .tp-status-slim-btn .tp-lbl-wide { display: none; }
      }
      @media (max-height: 500px) {
        :root {
          --sticky-header-height: 44px;
        }
        header {
          --top-bar-h: 36px !important;
          padding-top: calc(3px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) !important;
          padding-bottom: 3px !important;
        }
        .floating-filter-bar {
          padding: 5px 10px;
          margin: 4px 0 10px;
        }
        .ff-controls-grid > select,
        .ff-controls-grid > .btn {
          min-height: 36px !important;
          height: 36px !important;
        }
        .search-genre-dropdown-overlay,
        .search-autocomplete-box {
          max-height: calc(100dvh - 52px);
          overflow-y: auto;
        }
        .hero,
        .detail-hero-stage {
          padding: calc(var(--sticky-header-height, 44px) + 6px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(8px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px))) !important;
        }
        .hero-bottom-bar {
          min-height: 40px;
        }
        .hero-inner {
          min-height: 0 !important;
          gap: 5px !important;
        }
        .hero-title-text {
          font-size: clamp(19px, 4.2vw, 26px) !important;
        }
        .hero-desc {
          margin-bottom: 4px !important;
        }
        .hero-desc:not(.is-expanded) .expandable-desc-scroll {
          -webkit-line-clamp: 1 !important;
        }
        .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-action-primary-group .detail-btn-play-white, .detail-action-primary-group .detail-btn-glass {
          min-height: 36px !important;
          padding: 6px 11px;
          font-size: 12px !important;
        }
        :is(.hero-actions-box, .detail-action-primary-group).is-icon-secondary > .act-btn-secondary {
          min-width: 38px;
          padding: 6px 8px;
          gap: 0;
        }
        .detail-sticky-mini-header {
          min-height: 40px;
          padding: 4px 14px;
        }
        .detail-hero-stage {
          padding: calc(var(--sticky-header-height, 44px) + 6px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(8px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px))) !important;
        }
        .detail-content-body {
          padding: calc(var(--sticky-header-height, 44px) + 16px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(40px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          gap: 16px;
        }
      }
      @media (orientation: portrait) {
        .hero-backdrop-layer:not(.is-poster-fallback) {
          inset: 0 !important;
          background-image:
            radial-gradient(circle at 50% 42%, rgba(2, 6, 18, 0) 22%, rgba(4, 7, 15, 0.76) 58%, rgba(4, 7, 15, 0.98) 88%),
            var(--hero-bg-portrait, var(--hero-bg-landscape, none)),
            radial-gradient(circle at 50% 42%, rgba(var(--ambi-1, 14, 165, 233), 0.34) 0%, rgba(var(--ambi-2, 37, 99, 235), 0.16) 46%, rgba(4, 7, 15, 0.98) 85%) !important;
          background-position: center center, center top, center center !important;
          background-size: 100% 100%, contain, 100% 100% !important;
          background-repeat: no-repeat, no-repeat, no-repeat !important;
          background-color: #04070f !important;
        }
        .hero-backdrop-layer.is-poster-fallback,
        .detail-hero-stage:not([data-has-backdrop="1"]) .detail-backdrop-layer,
        .detail-hero-stage.is-poster-blur-backdrop .detail-backdrop-layer {
          inset: 0 !important;
          background-image:
            var(--hero-bg-portrait, var(--hero-bg-landscape, none)),
            radial-gradient(circle at 50% 42%, rgba(var(--ambi-1, 14, 165, 233), 0.34) 0%, rgba(var(--ambi-2, 37, 99, 235), 0.16) 46%, rgba(4, 7, 15, 0.98) 85%) !important;
          background-position: center 22%, center center !important;
          background-size: cover, 100% 100% !important;
          background-repeat: no-repeat, no-repeat !important;
          background-color: #04070f !important;
          filter: blur(22px) saturate(1.18) brightness(0.58);
          transform: translate3d(0, var(--detail-parallax-y, 0px), 0) scale(1.12);
        }
        .hero-scrim-layer,
        .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
          background:
            linear-gradient(180deg, rgba(4, 7, 15, 0.48) 0%, rgba(4, 7, 15, 0) 92px),
            linear-gradient(0deg, var(--bg) 0%, rgba(5, 8, 16, 0.96) 14%, rgba(5, 8, 16, 0.74) 30%, rgba(5, 8, 16, 0.24) 46%, rgba(5, 8, 16, 0) 64%) !important;
        }
        body[data-theme="light"] .hero-scrim-layer,
        body[data-theme="light"] .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
          background:
            linear-gradient(180deg, rgba(6, 9, 17, 0.56) 0%, rgba(6, 9, 17, 0) 96px),
            linear-gradient(0deg, rgba(6, 9, 17, 0.95) 0%, rgba(6, 9, 17, 0.76) 28%, rgba(6, 9, 17, 0.26) 48%, rgba(6, 9, 17, 0) 66%) !important;
        }
        .detail-backdrop-layer {
          background-image:
            radial-gradient(circle at 50% 42%, rgba(2, 6, 18, 0) 22%, rgba(4, 7, 15, 0.76) 58%, rgba(4, 7, 15, 0.98) 88%),
            var(--hero-bg-portrait, var(--hero-bg-landscape, none)),
            radial-gradient(circle at 50% 42%, rgba(var(--ambi-1, 14, 165, 233), 0.34) 0%, rgba(var(--ambi-2, 37, 99, 235), 0.16) 46%, rgba(4, 7, 15, 0.98) 85%) !important;
          background-position: center center, center top, center center !important;
          background-size: 100% 100%, contain, 100% 100% !important;
          background-repeat: no-repeat, no-repeat, no-repeat !important;
          background-color: #04070f !important;
        }
      }
      @media (pointer: coarse) {
        body:not([data-device="tv"]) .ff-controls-grid > select,
      body:not([data-device="tv"]) .ff-controls-grid > .btn,
      body:not([data-device="tv"]) :is(.sort-select, .mode-filter-select, .new-filter-select, .ff-tab-btn) {
          min-height: calc(44px * var(--scale-menu));
          height: calc(44px * var(--scale-menu));
        }
        body:not([data-device="tv"]) :is(.sort-select, .mode-filter-select, .new-filter-select) {
          line-height: calc(44px * var(--scale-menu) - 2px);
          padding-top: 0;
          padding-bottom: 0;
        }
        body:not([data-device="tv"]) .wl-az-btn {
          min-width: 36px;
          height: 36px;
        }
        .tp-delivery-confirm-open-btn,
        .tp-binge-next-btn {
          min-height: 44px;
          padding: 8px 12px;
        }
        .tp-delivery-confirm-close-btn {
          width: 44px;
          height: 44px;
        }
        .tp-status-slim-btn,
        .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact {
          position: relative;
        }
        .tp-status-slim-btn::after,
        .tp-status-ampel-banner-actions .btn.close-slate.tp-close-btn.is-compact::after {
          content: "";
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          min-width: 44px;
          min-height: 44px;
          width: max(100%, 44px);
          height: max(100%, 44px);
        }
        body:not([data-device="tv"]) .btn.close-slate.tp-close-btn,
      body:not([data-device="tv"]) :is(.tp-k3-compact-close, .mobile-search-collapse-btn, .search-submit-btn, .search-genre-quick-reset, .rm-az-chip, .rm-entry-del-btn, .recent-strip-scroll-btn, .hero-circle-arrow, .hero-dot, .df-btn, .stream-more-btn, .btn-stream-clean, .season-options-toggle-btn, .page-jump-btn, .page-step-btn, .wl-az-btn, .cinema-dock-btn, .cinema-vol-step-btn, .ep-ghost-btn, .tp-delivery-confirm-close-btn, .tp-delivery-confirm-open-btn, .tp-binge-next-btn, .tv-sofa-btn, .tp-k3-seg-btn, .tp-acc-seg-btn, .tp-acc-eye-btn, .tp-acc-logout-btn, .tp-account-diag-action-btn, .tp-delta-sync-badge),
      body:not([data-device="tv"]) :is(.tp-status-ampel-banner-actions .btn, .detail-sticky-mini-actions .detail-btn-play-white, .detail-sticky-mini-actions .detail-btn-glass, .tp-overlay-actions > .btn, .scale-opts .btn),
      body:not([data-device="tv"]) :is(#detailCinemaRestartBtn, #detailCinemaMuteBtn) {
          position: relative;
        }
        body:not([data-device="tv"]) .hero-dot,
        body:not([data-device="tv"]) header:not(.mobile-search-expanded) .search-genre-trigger-btn {
          position: relative;
          overflow: visible;
        }
        body:not([data-device="tv"]) .btn.close-slate.tp-close-btn::after,
      body:not([data-device="tv"]) :is(.tp-k3-compact-close, .mobile-search-collapse-btn, .search-submit-btn, .search-clear-btn, .search-genre-quick-reset, .rm-year-clear-btn, .rm-az-chip, .rm-entry-del-btn, .recent-strip-scroll-btn, .hero-circle-arrow, .hero-dot, .df-btn, .card-hover-play-btn, .stream-more-btn, .btn-stream-clean, .season-options-toggle-btn, .page-jump-btn, .page-step-btn, .wl-az-btn, .tp-k3-eye-btn, .cinema-dock-btn, .cinema-vol-step-btn, .ep-ghost-btn, .tp-delivery-confirm-close-btn, .tp-delivery-confirm-open-btn, .tp-binge-next-btn, .tv-sofa-btn, .tp-k3-seg-btn, .tp-acc-seg-btn, .tp-acc-eye-btn, .tp-acc-logout-btn, .tp-account-diag-action-btn, .tp-delta-sync-badge)::after,
      body:not([data-device="tv"]) :is(.tp-status-ampel-banner-actions .btn, .detail-sticky-mini-actions .detail-btn-play-white, .detail-sticky-mini-actions .detail-btn-glass, .tp-overlay-actions > .btn, .scale-opts .btn)::after,
      body:not([data-device="tv"]) header:not(.mobile-search-expanded) .search-genre-trigger-btn::after,
      body:not([data-device="tv"]) :is(#detailCinemaRestartBtn, #detailCinemaMuteBtn)::after {
          content: "";
          position: absolute;
          top: 50%;
          left: 50%;
          transform: translate(-50%, -50%);
          min-width: 44px;
          min-height: 44px;
          width: max(100%, 44px);
          height: max(100%, 44px);
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .card, .skeleton-poster, .skeleton-line, .skeleton-poster::after, .skeleton-line::after { animation: none !important; }
        .detail-bg-video-frame,
        .cinema-top-hud,
        .cinema-start-center-shield,
        .cinema-start-bottom-shield,
        .cinema-pause-center-btn,
        .cinema-pause-bottom-curtain,
        .cinema-end-overlay {
          transition-duration: 0.01ms !important;
        }
        #tmaBootSplashscreen { transition: opacity 0.16s linear; transform: none !important; }
        .tp-portal-ring-outer,
        .tp-portal-ring-inner,
        .tp-portal-core,
        .tp-portal-glow,
        .cinema-start-center-shield::after,
        .detail-seek-ripple-badge.is-loading-pulse,
        .card-quick-save.quick-save-pop,
        .ep-name-wrap.is-marquee-overflow .ep-name-text,
        .inline-marquee-wrap.is-marquee-overflow .inline-marquee-text {
          animation: none !important;
          will-change: auto !important;
        }
        html {
          scroll-behavior: auto !important;
        }
        .card,
        .skeleton-poster,
        .skeleton-line,
        .skeleton-poster::after,
        .skeleton-line::after,
        .hero-scroll-down-chevron,
        .hero-dot.active .hero-thumb-progress-fill,
        .card-title.is-marquee-overflow .card-title-text,
        .modal-backdrop,
        .detail-morph-enter .detail-hero-content,
        .detail-morph-enter .detail-content-body {
          animation: none !important;
          will-change: auto !important;
        }
        .hero-curtain-shell,
        .hero-backdrop-layer,
        .hero-inner,
        .card-poster-wrap,
        .lazy-cover-img,
        .modal,
        .modal-backdrop,
        .sidebar-drawer,
        .sidebar-right-subpanel,
        .tv-quick-jump-elevator,
        .tv-elevator-subpanel,
        .elevator-backdrop,
        .sidebar-backdrop,
        .btn,
        .ff-tab-btn,
        .f-pill,
        .media-mode-tab,
        .hero-btn-play,
        .hero-btn-info,
        .hero-btn-wishlist,
        .detail-btn-play-white,
        .detail-btn-glass,
        .detail-meta-link,
        .detail-meta-studio,
        .hero-meta-year,
        .hero-meta-genre {
          transition-duration: 0.01ms !important;
        }
        body:not([data-device="tv"]) .btn:active:not(:disabled),
      body:not([data-device="tv"]) :is(.ff-tab-btn, .f-pill, .media-mode-tab, .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-btn-play-white, .detail-btn-glass):active {
          transform: none !important;
        }
        body:not([data-device="tv"]) .card-poster-wrap::after {
          display: none !important;
        }
        .tp-onboard-wait-progress-bar {
          animation: none;
          width: 45%;
        }
        .tp-onboard-live-dot { animation: none; }
        .spatial-focus,
        .card,
        .btn,
        .tp-overlay-card,
        .tp-keyring-tab,
        .tp-admin-primary-tab {
          transition: none !important;
          animation: none !important;
        }
      }
      /* Fire TV / Android TV GPU-Entlastung (Adreno 320 / 1st-Gen-tauglich): Vollbild-Blur, Backdrop-Filter-Lecks & Schatten-Repaints konsequent abschalten */
      body[data-device="tv"] .hero-backdrop-layer.is-poster-fallback,
      body[data-device="tv"] .detail-hero-stage:not([data-has-backdrop="1"]) .detail-backdrop-layer,
      body[data-device="tv"] .detail-hero-stage.is-poster-blur-backdrop .detail-backdrop-layer {
        filter: brightness(0.46) !important;
        transform: none !important;
      }
      body[data-device="tv"] :is(.tp-k3-sheet-backdrop, .tp-k3-sheet-card, #tpSwUpdateBanner, .tp-status-ampel-banner, .tp-device-onboarding-card, .tp-overlay-backdrop, .tp-antispam-hud-card, .catalog-edge-trigger-left, .catalog-edge-trigger-right, .elevator-backdrop, .sidebar-backdrop) {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body[data-device="tv"] :is(#detailMetaCleanEl .hero-meta-year, #detailMetaCleanEl .hero-meta-genre, #detailMetaCleanEl .detail-meta-link, #heroMetaCleanEl .hero-meta-year, #heroMetaCleanEl .hero-meta-genre, #detailKickerEl .detail-kicker-link, #detailKickerEl .return-last-detail-chip, .rm-entry-card, .rm-az-chip, .rm-ctrl-select, .rm-ctrl-input, .card-poster-wrap).spatial-focus,
      body[data-device="tv"] .card.is-enter-holding .card-poster-wrap {
        box-shadow: none !important;
      }
      body[data-device="tv"] .card.is-enter-holding .card-poster-wrap {
        outline: 3px solid #10b981 !important;
        outline-offset: 2px !important;
        border-color: #10b981 !important;
        transform: none !important;
        transition: none !important;
      }
      body[data-device="tv"] .is-tv-click-flash {
        outline-color: #ffffff !important;
        opacity: 0.86 !important;
        transition: none !important;
      }
      body[data-device="tv"] :is(.sidebar-drawer, .sidebar-right-subpanel, .tv-quick-jump-elevator, .tv-elevator-subpanel, .detail-content-body, .carousel) {
        contain: layout style;
      }
      body[data-tv-profile="firetv"] :is(.sidebar-drawer, .sidebar-right-subpanel, .sidebar-menu-row, .tv-quick-jump-elevator, .tv-elevator-subpanel, .tv-elevator-btn, .rm-entry-card, .rm-az-chip, .detail-curtain-shell, .detail-content-body, .detail-sticky-mini-header, .card, .card-poster-wrap, .btn, .f-pill, .ff-tab-btn, .season-tab-btn, .btn-stream-clean) {
        transition: none !important;
        animation: none !important;
      }

      /* ===== AMOLED PURE DARK HARMONY PACK (#000000 Basis, 0 Grauschleier, alle GUI-Bereiche, TV-safe) ===== */
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]),
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) #tmaBootSplashscreen {
        background-color: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar {
        background: rgba(0, 0, 0, 0.94);
        box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 6px 20px rgba(0, 0, 0, 0.82);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar,
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]).modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar {
        background-color: transparent !important;
        background-image: linear-gradient(180deg, rgba(0, 0, 0, 0.86) 0%, rgba(0, 0, 0, 0.36) 64%, rgba(0, 0, 0, 0) 100%) !important;
        box-shadow: none !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar :is(#sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible), .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible)) {
        background: rgba(8, 9, 12, 0.86) !important;
        border-color: rgba(255, 255, 255, 0.12) !important;
        color: #f0f2f6 !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar .media-mode-switch-inline {
        background: rgba(7, 8, 11, 0.88) !important;
        border-color: rgba(255, 255, 255, 0.12) !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series) {
        background: #f0f2f6 !important;
        color: #000000 !important;
        border-color: #f0f2f6 !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar .search-bar {
        background: rgba(6, 7, 10, 0.90) !important;
        border-color: rgba(255, 255, 255, 0.13) !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) header#topUnifiedBar :is(.search-bar:focus-within, .search-bar.is-search-focused) {
        background: rgba(9, 11, 15, 0.98) !important;
        border-color: #38bdf8 !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-stage-wrap {
        background: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(0, 0, 0, 0.36) 0%, rgba(0, 0, 0, 0) 64px),
          linear-gradient(0deg, #000000 0%, rgba(0, 0, 0, 0.96) 10%, rgba(0, 0, 0, 0.54) 26%, rgba(0, 0, 0, 0.12) 44%, rgba(0, 0, 0, 0) 60%),
          linear-gradient(90deg, rgba(0, 0, 0, 0.92) 0%, rgba(0, 0, 0, 0.70) 24%, rgba(0, 0, 0, 0.32) 46%, rgba(0, 0, 0, 0.05) 66%, rgba(0, 0, 0, 0) 80%),
          linear-gradient(90deg, #000000 0%, rgba(0, 0, 0, 0) 3.5%, rgba(0, 0, 0, 0) 96.5%, #000000 100%);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(0, 0, 0, 0.54) 0%, rgba(0, 0, 0, 0) 100px),
          linear-gradient(0deg, #000000 0%, rgba(0, 0, 0, 0.98) 12%, rgba(0, 0, 0, 0.60) 28%, rgba(0, 0, 0, 0.16) 46%, rgba(0, 0, 0, 0) 64%),
          linear-gradient(90deg, rgba(0, 0, 0, 0.95) 0%, rgba(0, 0, 0, 0.80) 26%, rgba(0, 0, 0, 0.44) 48%, rgba(0, 0, 0, 0.10) 68%, rgba(0, 0, 0, 0) 84%),
          linear-gradient(90deg, #000000 0%, rgba(0, 0, 0, 0) 3.5%, rgba(0, 0, 0, 0) 96.5%, #000000 100%);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-scroll-dim-overlay {
        background: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-btn-play:not(.is-trailer-unavailable):not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: #f0f2f6;
        border-color: #f0f2f6;
        color: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.hero-btn-info, .hero-btn-wishlist, .hero-scroll-down-hint, .hero-circle-arrow) {
        background: rgba(6, 7, 10, 0.84);
        border-color: rgba(255, 255, 255, 0.15);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .hero-dots-nav {
        background: radial-gradient(ellipse at center, rgba(0, 0, 0, 0.82) 0%, rgba(0, 0, 0, 0.36) 75%, rgba(0, 0, 0, 0) 100%);
      }
      /* ===== TRUE AMOLED SIDEBARS (Left & Right Drawer, Compact Rail, Subpanels & Controls) ===== */
      :is(.sidebar-body, .sidebar-right-subpanel, .tv-elevator-main-col, .rm-entries-scroll) {
        overscroll-behavior: contain;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-backdrop, .elevator-backdrop) {
        background: rgba(0, 0, 0, 0.76);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) {
        background: #000000;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border-color: rgba(255, 255, 255, 0.11);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer.has-subpanel .sidebar-body .sidebar-nav-grid > .btn {
        justify-content: flex-start !important;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer {
        box-shadow: 24px 0 64px rgba(0, 0, 0, 0.94);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tv-quick-jump-elevator {
        box-shadow: -24px 0 64px rgba(0, 0, 0, 0.94);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-header {
        background: #000000;
        border-bottom-color: rgba(255, 255, 255, 0.08);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer.has-subpanel .sidebar-body {
        background: #000000;
        border-right-color: rgba(255, 255, 255, 0.08);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        background: #000000;
        border-left-color: rgba(255, 255, 255, 0.08);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {
        background: #050608;
        box-shadow: none;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-subpanel-top {
        border-bottom-color: rgba(255, 255, 255, 0.08);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-sub-divider {
        border-top-color: rgba(255, 255, 255, 0.08);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-section {
        background: #050607;
        border-color: rgba(255, 255, 255, 0.065);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer.has-subpanel .sidebar-body, .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col) .sidebar-section {
        background: transparent;
        border-color: transparent;
        padding: 4px 2px;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-section-title {
        color: #9ca3af;
        letter-spacing: 0.015em;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.rm-filter-panel, .rm-advanced-filters-drawer, .rm-empty-state, .sidebar-fsk-guard-card:not(.is-kids)) {
        background: #07090d;
        border-color: rgba(255, 255, 255, 0.08);
      }
      /* Einheitliche AMOLED-Button-Fläche (#0a0c10) für ALLE neutralen Buttons, Reihen, Chips & Karten in beiden Sidebars */
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) :where(
        .sidebar-menu-row:not(.active):not(.has-inc),
        .tv-elevator-btn:not(.active-tab),
        .btn:not(.active):not(.danger):not(.red):not(.blue):not(.green):not(.amber):not(.purple):not(.sidebar-account-btn):not(.sidebar-profile-btn),
        .btn.close-slate,
        .sidebar-profile-btn.is-standard,
        .direct-filter-card:not(.state-inc):not(.state-exc),
        .rm-entry-card,
        .rm-pl-chip:not(.active):not(.is-add-btn),
        .rm-pl-edit-inline,
        .rm-az-chip:not(.active)
      ) {
        background: #0a0c10;
        border-color: rgba(255, 255, 255, 0.09);
        color: #f1f5f9;
      }
      /* Status- & Sonder-Buttons in den Sidebars harmonisch auf derselben #0a0c10-Basis (kein greller Farbenmix) */
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer .sidebar-account-btn.is-auth {
        background: #0a0c10;
        border-color: rgba(52, 211, 153, 0.32);
        color: #e2f7ee;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer .sidebar-account-btn.is-guest {
        background: #0a0c10;
        border-color: rgba(56, 189, 248, 0.32);
        color: #e0f2fe;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer #adminHeaderBtn {
        background: #0a0c10;
        border-color: rgba(56, 189, 248, 0.32);
        color: #bae6fd;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer .df-btn:not(.active) {
        background: #050608;
        border-color: rgba(255, 255, 255, 0.11);
        color: #cbd5e1;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .rm-entry-poster {
        background: #000000;
        border-color: rgba(255, 255, 255, 0.10);
      }
      /* Einheitlicher AMOLED-Aktiv-Zustand für alle Tabs, Chips & aktive Buttons in beiden Sidebars */
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) :is(
        .sidebar-menu-row.active,
        .tv-elevator-btn.active-tab,
        .rm-pl-chip.active,
        .rm-az-chip.active,
        .btn.active
      ),
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active,
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn.active-tab {
        background: rgba(56, 189, 248, 0.14);
        border-color: rgba(56, 189, 248, 0.52);
        color: #ffffff;
        box-shadow: inset 0 1px 0 rgba(125, 211, 252, 0.16);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sidebar-drawer .sidebar-menu-row.has-inc:not(.active) {
        background: rgba(16, 185, 129, 0.12);
        border-color: rgba(52, 211, 153, 0.44);
        color: #ecfdf5;
      }
      /* Einheitliche Rail-Opazität im kompakten Split-Modus, damit alle Buttons exakt denselben Grundton behalten */
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer.has-subpanel .sidebar-body, .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col) :is(.sidebar-section .btn, .sidebar-menu-row, .tv-elevator-btn, #sidebarRandomBtn, #sidebarFranchisesBtn) {
        opacity: 0.90;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active, .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn.active-tab) {
        opacity: 1;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not([data-theme="light"]):not([data-theme="cyberpunk"]):not(.kb-nav-active):not(.touch-nav-active) :is(.sidebar-drawer, .tv-quick-jump-elevator) :is(
          .sidebar-menu-row:not(.active):not(.has-inc),
          .tv-elevator-btn:not(.active-tab),
          .btn:not(.active):not(.danger):not(.red):not(.green):not(.amber),
          .rm-entry-card,
          .rm-pl-chip:not(.active),
          .rm-pl-edit-inline,
          .rm-az-chip:not(.active)
        ):hover {
          background: #121722;
          border-color: rgba(56, 189, 248, 0.48);
          color: #ffffff;
          opacity: 1;
        }
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .floating-filter-bar {
        background: transparent;
        border: 0;
        box-shadow: none;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-quick-reset-btn),
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .ff-tab-btn,
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .sort-select,
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .mode-filter-select,
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .new-filter-select {
        background-color: #0e1016;
        border-color: rgba(255, 255, 255, 0.12);
        color: #e6e9f0;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sort-select option, .mode-filter-select option, .new-filter-select option) {
        background-color: #08090c;
        color: #f0f2f6;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.mode-filter-select.active-mode, .new-filter-select.active-new) {
        background-color: #141b27;
        border-color: rgba(56, 189, 248, 0.44);
        color: #f8fafc;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .card .card-poster-wrap {
        background: #06070a;
        border-color: rgba(255, 255, 255, 0.07);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.panel-box, .modal, .submodal-box, .tp-overlay-card, .tp-acc-modal, .page-jump-modal-box, .person-spotlight-card, .search-autocomplete-box, .search-genre-dropdown-overlay, .tp-status-ampel-banner, .tp-device-onboarding-card, .tp-k3-onboard-card, .tp-vip-empty-state-card, .tp-vault-banner, .tp-kb-help-card, .lightbox-toolbar) {
        background: #07080b;
        border-color: rgba(255, 255, 255, 0.10);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.tp-overlay-backdrop, .submodal-backdrop, .tp-k3-sheet-backdrop) {
        background: rgba(0, 0, 0, 0.86);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.tp-acc-card, .tp-acc-drawer, .tp-acc-profile-bar, .tp-onboard-step:not(.is-primary), .tp-onboard-more-details, .tp-keyring-section, .tp-status-ampel-item:not(.is-ok):not(.is-warn):not(.is-err), .tp-k3-live-box, .tp-overlay-guide, .tp-overlay-qr-box, .world-portal-card, .detail-delivery-popover, .tp-device-card, .tp-account-diag-row, .cw-card, .backup-cockpit-box) {
        background: #0c0e13;
        border-color: rgba(255, 255, 255, 0.09);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tp-onboard-step.is-primary {
        background: linear-gradient(180deg, rgba(56, 189, 248, 0.08) 0%, #090b10 100%);
        border-color: rgba(56, 189, 248, 0.34);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tp-kcommit-diag-card {
        background: linear-gradient(145deg, rgba(239, 68, 68, 0.14) 0%, #08090d 100%);
        border-color: rgba(248, 113, 113, 0.48);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.tp-acc-seg, .tp-acc-subseg, .tp-k3-seg, .tp-keyring-tabs) {
        background: #040507;
        border-color: rgba(255, 255, 255, 0.09);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.rm-ctrl-select, .rm-ctrl-input, .tma-input, .tma-select, .tma-textarea, .backup-input, .backup-select, .tp-onboard-input, .tp-k3-code-input, .tp-keyring-url-row, .tp-onboard-pair-code) {
        background-color: #030406;
        border-color: rgba(255, 255, 255, 0.12);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.detail-curtain-shell, .detail-content-body, .detail-sticky-mini-header) {
        background-color: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tp-random-pull-stage {
        background: linear-gradient(180deg, #000000 0%, #08090c 100%);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .tp-random-pull-card {
        background: #0a0b0f;
        border-color: rgba(255, 255, 255, 0.10);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) #busyOverlayBar {
        background: rgba(6, 7, 10, 0.96);
        border-color: rgba(56, 189, 248, 0.34);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) #smartPageIndicatorBtn {
        background: rgba(5, 6, 9, 0.96);
        border-color: rgba(255, 255, 255, 0.12);
        color: #e6e9f0;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .page-counter-pill {
        background: rgba(7, 8, 11, 0.92);
        border-color: rgba(255, 255, 255, 0.11);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .catalog-focus-info-bar {
        background: rgba(2, 3, 5, 0.95);
        border-color: rgba(56, 189, 248, 0.28);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right) {
        background: rgba(7, 8, 11, 0.90);
        border-color: rgba(255, 255, 255, 0.11);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) #hudToast {
        background: rgba(6, 7, 10, 0.97);
        border-color: rgba(255, 255, 255, 0.13);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.detail-btn-glass, .detail-version-select) {
        background-color: rgba(7, 8, 11, 0.86);
        border-color: rgba(255, 255, 255, 0.16);
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"]) .detail-btn-play-white {
        background: #f0f2f6;
        border-color: #f0f2f6;
        color: #000000;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"])[data-device="tv"] :is(.tp-status-ampel-banner, .tp-device-onboarding-card, .tp-vip-empty-state-card) {
        background: #08090c;
      }
      body:not([data-theme="light"]):not([data-theme="cyberpunk"])[data-device="tv"] :is(header#topUnifiedBar, .sidebar-drawer, .tv-quick-jump-elevator, .floating-filter-bar, .panel-box, .modal, .submodal-box, .tp-overlay-card, .tp-acc-modal, .tp-device-onboarding-card, .tp-k3-onboard-card, #smartPageIndicatorBtn, .catalog-focus-info-bar, .catalog-edge-trigger-left, .catalog-edge-trigger-right, #hudToast) {
        box-shadow: none !important;
      }

      /* ===== WHITE / DAYLIGHT STUDIO HARMONY PACK (Alle GUI-Bereiche, hoher Kontrast, keine dunklen Reste) ===== */
      body[data-theme="light"] :is(.submodal-backdrop, .tp-k3-sheet-backdrop) {
        background: rgba(15, 23, 42, 0.48);
      }
      body[data-theme="light"] :is(.submodal-box, .page-jump-modal-box, .person-spotlight-card, .tp-kb-help-card, .tp-k3-onboard-card) {
        background: #ffffff;
        color: #0f172a;
        border-color: rgba(15, 23, 42, 0.12);
        box-shadow: 0 18px 44px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .tp-status-slim-btn.is-accent {
        background: #fef3c7;
        border-color: rgba(217, 119, 6, 0.42);
        color: #92400e;
      }
      body[data-theme="light"] .tp-keyring-status-banner {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.34);
        color: #0c4a6e;
      }
      body[data-theme="light"] .tp-keyring-status-banner.is-ok {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.36);
        color: #065f46;
      }
      body[data-theme="light"] .tp-keyring-status-banner.is-err {
        background: #fef2f2;
        border-color: rgba(220, 38, 38, 0.36);
        color: #991b1b;
      }
      body[data-theme="light"] .tp-keyring-sas-card {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.46);
        color: #065f46;
      }
      body[data-theme="light"] .tp-keyring-sas-card.is-amber {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.46);
        color: #92400e;
      }
      body[data-theme="light"] :is(.tp-overlay-guide, .tp-overlay-qr-box) {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.14);
        color: #334155;
      }
      body[data-theme="light"] .tp-overlay-qr-box {
        border-color: #0284c7;
        color: #0f172a;
      }
      body[data-theme="light"] .tp-overlay-badge {
        background: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.34);
        color: #0369a1;
      }
      body[data-theme="light"] .tp-overlay-badge.is-ok {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.34);
        color: #047857;
      }
      body[data-theme="light"] :is(.tp-k3-inapp-guide, .tp-k3-tofu-compare, .tp-tofu-note) {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.38);
        color: #1e293b;
      }
      body[data-theme="light"] .tp-onboard-sas-box {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.36);
        color: #065f46;
      }
      body[data-theme="light"] .tp-onboard-step.is-active {
        border-color: rgba(5, 150, 105, 0.50);
      }
      body[data-theme="light"] .tp-ref-link-box {
        background: #f0fdf4;
        border-color: rgba(5, 150, 105, 0.34);
      }
      body[data-theme="light"] .tp-acc-avatar {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.32);
        color: #047857;
      }
      body[data-theme="light"] .tp-acc-feedback {
        color: #dc2626;
      }
      body[data-theme="light"] .tp-acc-modal .tp-account-diag-details {
        border-color: rgba(15, 23, 42, 0.12);
      }
      body[data-theme="light"] :is(.tp-device-card, .tp-account-diag-row, .cw-card) {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.11);
        color: #0f172a;
      }
      body[data-theme="light"] .stream-meta-pill {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .stream-meta-pill.size {
        background: #e0f2fe;
        border-color: #7dd3fc;
        color: #0369a1;
      }
      body[data-theme="light"] .stream-meta-pill.tags {
        background: #ede9fe;
        border-color: #c4b5fd;
        color: #5b21b6;
      }
      body[data-theme="light"] .ep-progress-badge {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .ep-progress-badge.next {
        background: #e0f2fe;
        border-color: #7dd3fc;
        color: #0369a1;
      }
      body[data-theme="light"] :is(.detail-curtain-shell, .detail-content-body, .detail-sticky-mini-header) {
        background-color: #f5f7fa;
      }
      body[data-theme="light"] .detail-delivery-popover {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
        box-shadow: 0 14px 36px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .tp-binge-next-btn {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.42);
        color: #065f46;
      }
      body[data-theme="light"] .tp-delta-sync-badge {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.30);
        color: #0369a1;
      }
      /* White Theme Editorial Daylight Studio Topbar & Gallery-Framed Hero Slider */
      body[data-theme="light"] header#topUnifiedBar {
        background: linear-gradient(180deg, rgba(255, 255, 255, 0.94) 0%, rgba(248, 250, 252, 0.88) 100%) !important;
        backdrop-filter: blur(18px) saturate(155%) !important;
        -webkit-backdrop-filter: blur(18px) saturate(155%) !important;
        border-bottom: 1px solid rgba(15, 23, 42, 0.08) !important;
        box-shadow: 0 4px 18px rgba(15, 23, 42, 0.05) !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-bar {
        overflow: hidden;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn {
        border-radius: 7px 0 0 7px;
      }
      body[data-theme="light"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) .tp-status-ampel-banner-mount:not(:empty) {
        position: relative;
        top: auto;
        left: auto;
        right: auto;
        margin: 10px 0 0;
        padding: 0 16px;
        pointer-events: auto;
      }
      body[data-theme="light"] .hero-curtain-shell:not(.is-collapsed) {
        margin-top: 0 !important;
      }
      body[data-theme="light"] .hero-stage-wrap {
        background: #f5f7fa !important;
        padding: 12px 16px 14px !important;
        box-sizing: border-box;
      }
      body[data-theme="light"].tp-onboarding-card-visible .hero-stage-wrap {
        padding-top: 2px !important;
      }
      body[data-theme="light"] .hero {
        border-radius: 22px !important;
        min-height: clamp(440px, calc(100svh - var(--sticky-header-height, 54px) - 28px), 780px) !important;
        height: calc(100svh - var(--sticky-header-height, 54px) - 28px) !important;
        padding: 24px 32px 18px !important;
        border: 1px solid rgba(15, 23, 42, 0.10) !important;
        background: #0f172a !important;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.14), 0 3px 10px rgba(15, 23, 42, 0.06) !important;
      }
      body[data-theme="light"]:not(.tp-onboarding-card-visible) #tpStatusAmpelBannerMount:not(:empty) + #appRoot .hero {
        min-height: clamp(380px, calc(100svh - var(--sticky-header-height, 54px) - 86px), 720px) !important;
        height: calc(100svh - var(--sticky-header-height, 54px) - 86px) !important;
      }
      body[data-theme="light"].tp-onboarding-card-visible .hero {
        min-height: clamp(420px, 64svh, 660px) !important;
        height: clamp(420px, 64svh, 660px) !important;
      }
      body[data-theme="light"] .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(15, 23, 42, 0.12) 0%, rgba(15, 23, 42, 0) 64px),
          linear-gradient(0deg, rgba(9, 13, 22, 0.88) 0%, rgba(9, 13, 22, 0.50) 26%, rgba(9, 13, 22, 0.12) 48%, rgba(9, 13, 22, 0) 68%),
          linear-gradient(90deg, rgba(9, 13, 22, 0.84) 0%, rgba(9, 13, 22, 0.54) 26%, rgba(9, 13, 22, 0.18) 50%, rgba(9, 13, 22, 0) 74%) !important;
      }
      body[data-theme="light"] .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(15, 23, 42, 0.18) 0%, rgba(15, 23, 42, 0) 72px),
          linear-gradient(0deg, rgba(9, 13, 22, 0.92) 0%, rgba(9, 13, 22, 0.58) 28%, rgba(9, 13, 22, 0.18) 50%, rgba(9, 13, 22, 0) 70%),
          linear-gradient(90deg, rgba(9, 13, 22, 0.90) 0%, rgba(9, 13, 22, 0.66) 28%, rgba(9, 13, 22, 0.28) 52%, rgba(9, 13, 22, 0) 76%) !important;
      }
      body[data-theme="light"] :is(.hero-scroll-dim-overlay, .detail-scroll-dim-overlay) {
        background: #f5f7fa !important;
      }
      body[data-theme="light"] .hero-btn-play:not(.is-trailer-unavailable) {
        background: #ffffff;
        color: #0f172a;
        border-color: #ffffff;
        border-radius: 10px;
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.28);
      }
      body[data-theme="light"] .hero-btn-play:not(.is-trailer-unavailable):is(.spatial-focus, :focus-visible) {
        background: #0369a1;
        color: #ffffff;
        border-color: #38bdf8;
        box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.36), 0 10px 24px rgba(15, 23, 42, 0.30);
      }
      body[data-theme="light"] :is(.hero-btn-info, .hero-btn-wishlist) {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.44);
        color: #ffffff;
        border-radius: 10px;
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.24);
      }
      body[data-theme="light"] :is(.hero-btn-info, .hero-btn-wishlist):is(.spatial-focus, :focus-visible) {
        background: #ffffff;
        border-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .hero-btn-wishlist.saved {
        background: rgba(16, 185, 129, 0.32);
        border-color: rgba(110, 231, 183, 0.84);
        color: #ffffff;
      }
      body[data-theme="light"] .hero-dots-nav {
        background: rgba(255, 255, 255, 0.88);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(15, 23, 42, 0.10);
        padding: 5px 10px;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .hero-circle-arrow {
        background: rgba(15, 23, 42, 0.06);
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        box-shadow: none;
      }
      body[data-theme="light"] .hero-circle-arrow:is(.spatial-focus, :focus-visible) {
        background: #0369a1;
        border-color: #0369a1;
        color: #ffffff;
      }
      body[data-theme="light"] .hero-dot {
        background: rgba(15, 23, 42, 0.26);
        box-shadow: none;
      }
      body[data-theme="light"] .hero-dot.active {
        background: rgba(2, 132, 199, 0.22);
      }
      body[data-theme="light"] .hero-thumb-progress-fill {
        background: #0284c7;
        box-shadow: none;
      }
      body[data-theme="light"] .hero-scroll-down-hint {
        background: rgba(255, 255, 255, 0.92);
        border-color: rgba(15, 23, 42, 0.12);
        color: #0f172a;
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .hero-scroll-down-hint:is(.spatial-focus, :focus-visible) {
        background: #0369a1;
        border-color: #0369a1;
        color: #ffffff;
      }
      body[data-theme="light"] :is(.modal-backdrop, .modal) {
        background: #f5f7fa !important;
      }
      body[data-theme="light"] .detail-curtain-inner {
        background: #f5f7fa !important;
        padding: calc(var(--sticky-header-height, 54px) + 12px) 16px 14px !important;
        box-sizing: border-box;
      }
      body[data-theme="light"].tp-trailer-fg-open .detail-curtain-inner {
        background: #000000 !important;
        padding: 0 !important;
      }
      body[data-theme="light"] .detail-hero-stage {
        border-radius: 22px !important;
        min-height: clamp(440px, calc(100svh - var(--sticky-header-height, 54px) - 28px), 780px) !important;
        height: calc(100svh - var(--sticky-header-height, 54px) - 28px) !important;
        padding: 24px 32px 18px !important;
        border: 1px solid rgba(15, 23, 42, 0.10) !important;
        background: #0f172a !important;
        box-shadow: 0 20px 50px rgba(15, 23, 42, 0.14), 0 3px 10px rgba(15, 23, 42, 0.06) !important;
      }
      body[data-theme="light"].tp-trailer-fg-open .detail-hero-stage {
        border-radius: 0 !important;
        min-height: 100svh !important;
        height: 100svh !important;
        padding: 0 !important;
        border: 0 !important;
        background: #000000 !important;
        box-shadow: none !important;
      }
      body[data-theme="light"] .detail-scrim-layer {
        background:
          linear-gradient(180deg, rgba(15, 23, 42, 0.12) 0%, rgba(15, 23, 42, 0) 64px),
          linear-gradient(0deg, rgba(9, 13, 22, 0.88) 0%, rgba(9, 13, 22, 0.50) 26%, rgba(9, 13, 22, 0.12) 48%, rgba(9, 13, 22, 0) 68%),
          linear-gradient(90deg, rgba(9, 13, 22, 0.84) 0%, rgba(9, 13, 22, 0.54) 26%, rgba(9, 13, 22, 0.18) 50%, rgba(9, 13, 22, 0) 74%) !important;
      }
      body[data-theme="light"] .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
        background:
          linear-gradient(180deg, rgba(15, 23, 42, 0.18) 0%, rgba(15, 23, 42, 0) 72px),
          linear-gradient(0deg, rgba(9, 13, 22, 0.92) 0%, rgba(9, 13, 22, 0.58) 28%, rgba(9, 13, 22, 0.18) 50%, rgba(9, 13, 22, 0) 70%),
          linear-gradient(90deg, rgba(9, 13, 22, 0.90) 0%, rgba(9, 13, 22, 0.66) 28%, rgba(9, 13, 22, 0.28) 52%, rgba(9, 13, 22, 0) 76%) !important;
      }
      body[data-theme="light"] .detail-hero-stage .detail-kicker-link {
        background: rgba(255, 255, 255, 0.90) !important;
        border-color: rgba(15, 23, 42, 0.14) !important;
        color: #0f172a !important;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .detail-hero-stage .detail-kicker-link:is(.spatial-focus, :focus-visible) {
        background: #0369a1 !important;
        border-color: #38bdf8 !important;
        color: #ffffff !important;
      }
      body[data-theme="light"] .detail-hero-stage .detail-btn-play-white:not(.is-trailer-unavailable) {
        background: #ffffff;
        color: #0f172a;
        border-color: #ffffff;
        border-radius: 10px;
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.28);
      }
      body[data-theme="light"] .detail-hero-stage .detail-btn-play-white:not(.is-trailer-unavailable):is(.spatial-focus, :focus-visible) {
        background: #0369a1;
        color: #ffffff;
        border-color: #38bdf8;
        box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.36), 0 10px 24px rgba(15, 23, 42, 0.30);
      }
      body[data-theme="light"] .detail-hero-stage :is(.detail-btn-glass, .detail-version-select) {
        background-color: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.44);
        color: #ffffff;
        border-radius: 10px;
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.24);
      }
      body[data-theme="light"] .detail-hero-stage :is(.detail-btn-glass, .detail-version-select):is(.spatial-focus, :focus-visible) {
        background-color: #ffffff;
        border-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-hero-stage .detail-btn-glass.saved {
        background: rgba(16, 185, 129, 0.34);
        border-color: rgba(110, 231, 183, 0.86);
        color: #ffffff;
      }
      body[data-theme="light"] .detail-hero-stage .detail-version-select option {
        background: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-sticky-mini-header {
        background: rgba(255, 255, 255, 0.94) !important;
        border-bottom: 1px solid rgba(15, 23, 42, 0.10) !important;
        color: #0f172a !important;
        box-shadow: 0 6px 20px rgba(15, 23, 42, 0.08) !important;
      }
      body[data-theme="light"] .detail-sticky-mini-title {
        color: #0f172a !important;
      }
      body[data-theme="light"] .detail-sticky-mini-header .detail-btn-play-white:not(.is-trailer-unavailable) {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .detail-sticky-mini-header .detail-btn-glass {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
        box-shadow: none;
      }
      body[data-theme="light"] .detail-sticky-mini-header .detail-btn-glass.saved {
        background: rgba(5, 150, 105, 0.12);
        border-color: rgba(5, 150, 105, 0.38);
        color: #047857;
      }
      body[data-theme="light"] .detail-sticky-mini-header .detail-btn-glass.teaser-active {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0369a1;
      }
      @media (hover: hover) {
        body[data-theme="light"] .hero-btn-play:not(.is-trailer-unavailable):hover,
        body[data-theme="light"] .detail-hero-stage .detail-btn-play-white:not(.is-trailer-unavailable):hover {
          background: #0369a1;
          color: #ffffff;
          border-color: #38bdf8;
          box-shadow: 0 0 0 3px rgba(2, 132, 199, 0.34), 0 10px 24px rgba(15, 23, 42, 0.28);
        }
        body[data-theme="light"] :is(.hero-btn-info, .hero-btn-wishlist):not(.saved):hover,
        body[data-theme="light"] .detail-hero-stage :is(.detail-btn-glass, .detail-version-select):not(.saved):hover {
          background-color: #ffffff;
          border-color: #ffffff;
          color: #0f172a;
        }
        body[data-theme="light"] .detail-hero-stage .detail-kicker-link:hover {
          background: #0369a1 !important;
          border-color: #0369a1 !important;
          color: #ffffff !important;
        }
        body[data-theme="light"] .detail-sticky-mini-header .detail-btn-glass:not(.saved):hover {
          background: #e2e8f0;
          border-color: rgba(2, 132, 199, 0.45);
          color: #0f172a;
        }
        body[data-theme="light"] .hero-circle-arrow:hover {
          background: #0369a1;
          border-color: #0369a1;
          color: #ffffff;
        }
        body[data-theme="light"] .hero-dot:hover {
          background: rgba(2, 132, 199, 0.65);
        }
        body[data-theme="light"] .hero-scroll-down-hint:hover {
          background: #0369a1;
          border-color: #0369a1;
          color: #ffffff;
        }
      }
      @media (orientation: portrait), (max-width: 640px) {
        body[data-theme="light"] .detail-scrim-layer,
        body[data-theme="light"] .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
          background:
            linear-gradient(180deg, rgba(15, 23, 42, 0.14) 0%, rgba(15, 23, 42, 0) 68px),
            linear-gradient(0deg, rgba(9, 13, 22, 0.92) 0%, rgba(9, 13, 22, 0.72) 28%, rgba(9, 13, 22, 0.24) 48%, rgba(9, 13, 22, 0) 66%) !important;
        }
      }
      @media (max-width: 767px) {
        body[data-theme="light"] .hero-stage-wrap {
          padding: 8px 10px 10px !important;
        }
        body[data-theme="light"] .detail-curtain-inner {
          padding: calc(var(--sticky-header-height, 54px) + 8px) 10px 10px !important;
        }
        body[data-theme="light"].tp-trailer-fg-open .detail-curtain-inner {
          padding: 0 !important;
        }
        body[data-theme="light"] .hero,
        body[data-theme="light"] .detail-hero-stage {
          border-radius: 16px !important;
          min-height: clamp(420px, calc(100dvh - var(--sticky-header-height, 54px) - 20px), 680px) !important;
          height: calc(100dvh - var(--sticky-header-height, 54px) - 20px) !important;
          padding: 16px 16px 14px !important;
        }
        body[data-theme="light"].tp-trailer-fg-open .detail-hero-stage {
          border-radius: 0 !important;
          min-height: 100dvh !important;
          height: 100dvh !important;
          padding: 0 !important;
        }
        body[data-theme="light"]:not(.tp-onboarding-card-visible) #tpStatusAmpelBannerMount:not(:empty) + #appRoot .hero {
          min-height: clamp(380px, calc(100dvh - var(--sticky-header-height, 54px) - 78px), 640px) !important;
          height: calc(100dvh - var(--sticky-header-height, 54px) - 78px) !important;
        }
        body[data-theme="light"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) .tp-status-ampel-banner-mount:not(:empty) {
          padding: 0 10px !important;
        }
        body[data-theme="light"][data-device="mobile"]:not(.kb-nav-active) header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn):focus-visible:not(.spatial-focus) {
          background: #f1f5f9 !important;
          color: #0f172a !important;
          border-color: rgba(15, 23, 42, 0.14) !important;
          outline: none !important;
          box-shadow: none !important;
        }
      }
      /* White Theme: Cover-Übersicht Filterleiste (.floating-filter-bar), Dropdowns (Trending/Anbieter/Sort) & Buttons */
      body[data-theme="light"] .floating-filter-bar {
        background: transparent;
        border: 0;
        box-shadow: none;
      }
      body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-quick-reset-btn),
      body[data-theme="light"] .ff-tab-btn,
      body[data-theme="light"] .sort-select,
      body[data-theme="light"] .mode-filter-select,
      body[data-theme="light"] .new-filter-select {
        background-color: #ffffff;
        border-color: rgba(15, 23, 42, 0.13);
        color: #0f172a;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.04);
      }
      body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select) {
        color-scheme: light;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%23475569' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      }
      body[data-theme="light"] :is(.sort-select option, .mode-filter-select option, .new-filter-select option) {
        background-color: #ffffff;
        color: #0f172a;
      }
      body[data-theme="light"] .mode-filter-select.active-mode,
      body[data-theme="light"] .new-filter-select.active-new {
        background-color: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.44);
        color: #0369a1;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%230369a1' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      }
      body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-quick-reset-btn):is(.spatial-focus, :focus-visible),
      body[data-theme="light"] .ff-tab-btn:is(.spatial-focus, :focus-visible),
      body[data-theme="light"] .sort-select:is(.spatial-focus, :focus-visible),
      body[data-theme="light"] .mode-filter-select:is(.spatial-focus, :focus-visible),
      body[data-theme="light"] .new-filter-select:is(.spatial-focus, :focus-visible) {
        background-color: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
        outline: 2px solid #0284c7;
        outline-offset: -2px;
        box-shadow: inset 0 0 0 1px rgba(2, 132, 199, 0.34);
      }
      body[data-theme="light"] .ff-quick-reset-btn {
        background: #fef2f2;
        border-color: rgba(220, 38, 38, 0.34);
        color: #b91c1c;
        box-shadow: 0 1px 2px rgba(15, 23, 42, 0.03);
      }
      /* White Theme: Filmbeschreibung-Box (.expandable-desc-box) auf Hero & Detailseite */
      body[data-theme="light"] .expandable-desc-box.is-expanded,
      body[data-theme="light"] .expandable-desc-box.is-long-desc.spatial-focus,
      body[data-theme="light"] .expandable-desc-box.is-expanded.spatial-focus {
        background: rgba(255, 255, 255, 0.94);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border-color: rgba(15, 23, 42, 0.14);
        border-radius: 14px;
        padding: 12px 14px 10px;
        color: #0f172a;
        text-shadow: none;
        box-shadow: 0 14px 34px rgba(15, 23, 42, 0.22);
      }
      body[data-theme="light"] .expandable-desc-box.is-long-desc.spatial-focus,
      body[data-theme="light"] .expandable-desc-box.is-expanded.spatial-focus {
        border-color: #0284c7 !important;
        box-shadow: 0 0 0 2.5px rgba(2, 132, 199, 0.34), 0 14px 30px rgba(15, 23, 42, 0.20) !important;
      }
      body[data-theme="light"] .expandable-desc-box.is-expanded .expandable-desc-scroll {
        color: #1e293b;
        text-shadow: none;
        scrollbar-color: rgba(2, 132, 199, 0.55) rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .expandable-desc-box.is-expanded .expandable-desc-scroll::-webkit-scrollbar-track {
        background: rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .expandable-desc-box.is-expanded .expandable-desc-scroll::-webkit-scrollbar-thumb {
        background: rgba(2, 132, 199, 0.58);
      }
      body[data-theme="light"] :is(.expandable-desc-box.is-expanded, .expandable-desc-box.is-long-desc.spatial-focus) .desc-expand-hint {
        color: #0369a1;
        text-shadow: none;
      }
      body[data-theme="light"] .desc-translate-btn {
        background: rgba(255, 255, 255, 0.92);
        border-color: rgba(2, 132, 199, 0.36);
        color: #0369a1;
        text-shadow: none;
      }
      body[data-theme="light"] .desc-translate-btn:is(.spatial-focus, :focus-visible) {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      /* White Theme: Cover-Hover Info-Leiste (.catalog-focus-info-bar) & Aktiver Sammlungen-Zähler */
      body[data-theme="light"] .catalog-focus-info-bar {
        background: rgba(255, 255, 255, 0.96);
        border-color: rgba(15, 23, 42, 0.14);
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .cfi-title {
        color: #0f172a;
      }
      body[data-theme="light"] .cfi-meta {
        color: #475569;
      }
      body[data-theme="light"] .cfi-rating {
        color: #b45309;
      }
      body[data-theme="light"] .cfi-saved-mark {
        color: #047857;
      }
      body[data-theme="light"] .cfi-divider {
        background: rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .cfi-hint-btn {
        color: #334155;
      }
      body[data-theme="light"] .cfi-hint-btn kbd {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.16);
        color: #0f172a;
      }
      body[data-theme="light"] .tv-elevator-btn.active-tab .tv-elev-count-badge {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .sidebar-drawer.has-subpanel .sidebar-body,
      body[data-theme="light"] .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {
        background: #ffffff;
        box-shadow: -8px 0 24px rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .tv-elevator-subpanel {
        box-shadow: 8px 0 24px rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active {
        background: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.48);
        color: #0c4a6e;
        box-shadow: inset 3px 0 0 #0284c7;
      }
      body[data-theme="light"] .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn.active-tab {
        background: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.48);
        color: #0c4a6e;
        box-shadow: inset -3px 0 0 #0284c7;
      }
      body[data-theme="light"] .rm-advanced-filters-drawer {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.11);
      }
      body[data-theme="light"] .rm-filter-toggle-btn.is-active,
      body[data-theme="light"] .rm-filter-toggle-btn.is-open {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
      }
      body[data-theme="light"] .rm-entry-card {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.09);
      }
      body[data-theme="light"] .rm-entry-meta-rating {
        color: #b45309;
      }
      body[data-theme="light"] .rm-entry-meta-eps {
        color: #0369a1;
      }
      body[data-theme="light"] :is(.sidebar-subpanel-title, .right-sidebar-header-title, .sidebar-section-title, .sidebar-collapse-btn, .scale-label) {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-account-btn.is-auth {
        background: #ecfdf5;
        border-color: rgba(16, 185, 129, 0.45);
        color: #065f46;
      }
      body[data-theme="light"] .sidebar-account-btn.is-guest {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.36);
        color: #075985;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-kids {
        background: linear-gradient(135deg, #ecfdf5, #e0f2fe);
        border-color: rgba(16, 185, 129, 0.50);
        color: #065f46;
      }
      body[data-theme="light"] .sidebar-profile-btn.has-pin {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.38);
        color: #075985;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-standard {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.12);
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-profile-btn .sidebar-profile-cta {
        background: rgba(15, 23, 42, 0.08);
        color: #334155;
      }
      body[data-theme="light"] .sidebar-profile-btn.is-kids .sidebar-profile-cta {
        background: rgba(16, 185, 129, 0.20);
        color: #065f46;
      }
      body[data-theme="light"] .sidebar-profile-btn.has-pin .sidebar-profile-cta {
        background: rgba(2, 132, 199, 0.14);
        color: #0369a1;
      }
      body[data-theme="light"] .sidebar-fsk-guard-card {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.11);
      }
      body[data-theme="light"] .sidebar-fsk-guard-card.is-kids {
        background: linear-gradient(135deg, #ecfdf5, #f0f9ff);
        border-color: rgba(16, 185, 129, 0.45);
      }
      body[data-theme="light"] .sidebar-fsk-guard-title {
        color: #0f172a;
      }
      body[data-theme="light"] .sidebar-fsk-guard-card.is-kids .sidebar-fsk-guard-title {
        color: #065f46;
      }
      body[data-theme="light"] .rm-empty-state {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.16);
        color: #475569;
      }
      body[data-theme="light"] .tv-elev-count-badge {
        background: rgba(2, 132, 199, 0.10);
        border-color: rgba(2, 132, 199, 0.26);
        color: #0369a1;
      }
      body[data-theme="light"] :is(.rm-year-clear-btn, .rm-query-clear-btn) {
        background: rgba(15, 23, 42, 0.12);
        color: #0f172a;
      }
      @media (hover: hover) {
        body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-quick-reset-btn):hover,
        body[data-theme="light"] .ff-tab-btn:hover,
        body[data-theme="light"] .sort-select:hover,
        body[data-theme="light"] .mode-filter-select:hover,
        body[data-theme="light"] .new-filter-select:hover {
          background-color: #f0f9ff;
          border-color: #0284c7;
          color: #0369a1;
        }
        body[data-theme="light"] :is(.sort-select, .mode-filter-select, .new-filter-select):hover {
          background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%230369a1' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
        }
        body[data-theme="light"] .ff-quick-reset-btn:hover {
          background: #fee2e2 !important;
          border-color: #dc2626 !important;
          color: #991b1b !important;
        }
        body[data-theme="light"] .desc-translate-btn:hover {
          background: #0284c7;
          border-color: #0284c7;
          color: #ffffff;
        }
        body[data-theme="light"] .cfi-hint-btn:not(.is-static):hover {
          background: #e0f2fe;
          border-color: rgba(2, 132, 199, 0.36);
          color: #0369a1;
        }
      }
      body[data-theme="light"][data-device="tv"] header#topUnifiedBar {
        background: #ffffff !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: none !important;
      }
      body[data-theme="light"][data-device="tv"] :is(.hero, .detail-hero-stage, .hero-dots-nav, .hero-scroll-down-hint, .hero-btn-info, .hero-btn-wishlist, .detail-btn-glass, .detail-kicker-link, .detail-version-select, .detail-sticky-mini-header, .expandable-desc-box.is-expanded) {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: none !important;
      }
      body[data-theme="light"][data-device="tv"] :is(header#topUnifiedBar, .sidebar-drawer, .tv-quick-jump-elevator, .floating-filter-bar, .panel-box, .modal, .submodal-box, .tp-overlay-card, .tp-acc-modal, .tp-device-onboarding-card, .tp-k3-onboard-card, #smartPageIndicatorBtn, .catalog-focus-info-bar, #hudToast) {
        box-shadow: none !important;
      }

      /* ===== CYBERPUNK HARMONY PACK: Obsidian Cyber Noir (ruhig, kontraststark, ohne Neon-Flut; TV-safe) ===== */
      /* 1. Topbar (solides Obsidian-Violett, eine feine Cyan-Kante statt greller Verläufe) */
      body[data-theme="cyberpunk"] header#topUnifiedBar {
        background: rgba(9, 6, 20, 0.96);
        border-bottom: 1px solid rgba(0, 229, 255, 0.24);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.54);
      }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar,
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar {
        background-color: transparent !important;
        background-image: linear-gradient(180deg, rgba(5, 3, 11, 0.82) 0%, rgba(5, 3, 11, 0.34) 64%, rgba(5, 3, 11, 0) 100%) !important;
        border-bottom: 0 !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar :is(#sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible), .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar :is(#sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible), .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(#sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible), #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible), .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible)) {
        background: rgba(16, 11, 33, 0.88) !important;
        border-color: rgba(148, 163, 255, 0.20) !important;
        color: #eef6ff !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .teleport-logo-svg circle:first-child { stroke: #00e5ff; }
      body[data-theme="cyberpunk"] header#topUnifiedBar .teleport-logo-svg circle:nth-child(2) { stroke: #ff2e93; }
      body[data-theme="cyberpunk"] header#topUnifiedBar .teleport-logo-svg path { fill: #00e5ff; }
      body[data-theme="cyberpunk"] header#topUnifiedBar .teleport-accent { color: #ff5ca8; }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .media-mode-switch-inline,
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-switch-inline,
      body[data-theme="cyberpunk"] header#topUnifiedBar .media-mode-switch-inline {
        background: rgba(12, 8, 26, 0.90) !important;
        border-color: rgba(148, 163, 255, 0.20) !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series),
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series),
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series) {
        background: #00e5ff !important;
        color: #05030b !important;
        border-color: #00e5ff !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(.media-mode-tab.active-movie, .media-mode-tab.active-series) * {
        color: #05030b !important;
      }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-bar,
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar,
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-bar {
        background: rgba(11, 7, 24, 0.92) !important;
        border-color: rgba(148, 163, 255, 0.20) !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(.search-bar:focus-within, .search-bar.is-search-focused) {
        background: #0b0718 !important;
        border-color: #00e5ff !important;
        box-shadow: 0 0 0 2px rgba(0, 229, 255, 0.22) !important;
      }
      body[data-theme="cyberpunk"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar :is(.search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body[data-theme="cyberpunk"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar :is(.search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible)),
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(.search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible), .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible)) {
        background: rgba(148, 163, 255, 0.06) !important;
        color: #d7e3ff !important;
        border-right-color: rgba(148, 163, 255, 0.16) !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(0, 229, 255, 0.16) !important;
        color: #93f4ff !important;
        box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.42) !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-input-wrap input {
        color: #eef6ff !important;
        caret-color: #00e5ff;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-input-wrap input::placeholder {
        color: #8f8bb4 !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-clear-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 46, 147, 0.16) !important;
        border-color: rgba(255, 46, 147, 0.44) !important;
        color: #ff99cc !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar .search-submit-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        color: #7df4ff !important;
      }
      body[data-theme="cyberpunk"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist).spatial-focus,
      body[data-theme="cyberpunk"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip).spatial-focus,
      body[data-theme="cyberpunk"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]).spatial-focus,
      body[data-theme="cyberpunk"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar > .btn.spatial-focus,
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist, .brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip, .media-mode-tab:not([aria-disabled="true"])):focus-visible,
      body[data-theme="cyberpunk"] header#topUnifiedBar > .btn:focus-visible {
        background: #00e5ff !important;
        color: #05030b !important;
        border-color: #00e5ff !important;
        outline: 2px solid #ffffff !important;
        outline-offset: -2px !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"] header#topUnifiedBar #searchInput:is(.spatial-focus, :focus-visible) {
        background: rgba(0, 216, 240, 0.10) !important;
        outline-color: #00e5ff !important;
        box-shadow: inset 0 0 0 1.5px #00e5ff !important;
      }
      body[data-theme="cyberpunk"]:not([data-device="tv"]) header#topUnifiedBar #searchInput:focus-visible:not(.spatial-focus) {
        background: transparent !important;
        outline: none !important;
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"]:is(.kb-nav-active, [data-device="tv"]) header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn).spatial-focus,
      body[data-theme="cyberpunk"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-clear-btn, .search-submit-btn):focus-visible {
        background: #00e5ff !important;
        color: #05030b !important;
        border-color: #00e5ff !important;
        outline-color: #ffffff !important;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] header#topUnifiedBar :is(#sidebarToggleBtn, #topBarBackBtn, #navBtnWishlist):hover,
        body[data-theme="cyberpunk"] header#topUnifiedBar :is(.brand-logo, .top-adj-nav-btn, .hero-hide-btn, .return-last-detail-chip):hover,
        body[data-theme="cyberpunk"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover,
        body[data-theme="cyberpunk"] header#topUnifiedBar > .btn:hover {
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.13)) !important;
          color: var(--tp-hover-text, #f0fdff) !important;
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.68)) !important;
          outline: none !important;
          box-shadow: none !important;
        }
        body[data-theme="cyberpunk"] header#topUnifiedBar :is(.search-genre-trigger-btn, .mobile-search-collapse-btn, .search-submit-btn):hover {
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.13)) !important;
          color: var(--tp-hover-text, #f0fdff) !important;
          border-right-color: var(--tp-hover-border, rgba(0, 216, 240, 0.68)) !important;
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(0, 216, 240, 0.68)) !important;
        }
        body[data-theme="cyberpunk"] header#topUnifiedBar .search-genre-trigger-btn:hover > :not(.search-genre-quick-reset) {
          color: var(--tp-hover-text, #f0fdff) !important;
          opacity: 1 !important;
        }
        body[data-theme="cyberpunk"] header#topUnifiedBar .search-genre-trigger-btn:hover :is(.search-genre-caret, .search-genre-trigger-icon, svg) {
          color: var(--tp-hover-accent, #67f0ff) !important;
          opacity: 1 !important;
        }
        body[data-theme="cyberpunk"] header#topUnifiedBar .search-clear-btn:hover {
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.20)) !important;
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.68)) !important;
          color: #ffffff !important;
        }
      }

      /* 2. Hero Slider (ruhiger Obsidian-Violett-Fade auf #05030b) */
      body[data-theme="cyberpunk"] .hero-stage-wrap {
        background: #05030b;
      }
      body[data-theme="cyberpunk"] .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(5, 3, 11, 0.44) 0%, rgba(5, 3, 11, 0) 64px),
          linear-gradient(0deg, #05030b 0%, rgba(5, 3, 11, 0.94) 10%, rgba(8, 5, 18, 0.46) 28%, rgba(5, 3, 11, 0) 62%),
          linear-gradient(90deg, rgba(5, 3, 11, 0.92) 0%, rgba(8, 5, 18, 0.68) 26%, rgba(8, 5, 18, 0.26) 50%, rgba(5, 3, 11, 0) 78%),
          linear-gradient(90deg, #05030b 0%, rgba(5, 3, 11, 0) 4%, rgba(5, 3, 11, 0) 96%, #05030b 100%);
      }
      body[data-theme="cyberpunk"] .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(5, 3, 11, 0.62) 0%, rgba(5, 3, 11, 0) 100px),
          linear-gradient(0deg, #05030b 0%, rgba(5, 3, 11, 0.96) 12%, rgba(8, 5, 18, 0.56) 32%, rgba(5, 3, 11, 0) 66%),
          linear-gradient(90deg, rgba(5, 3, 11, 0.95) 0%, rgba(8, 5, 18, 0.76) 28%, rgba(8, 5, 18, 0.36) 54%, rgba(5, 3, 11, 0) 84%),
          linear-gradient(90deg, #05030b 0%, rgba(5, 3, 11, 0) 4%, rgba(5, 3, 11, 0) 96%, #05030b 100%);
      }
      body[data-theme="cyberpunk"] .hero-scroll-dim-overlay { background: #05030b; }
      body[data-theme="cyberpunk"] .hero-kicker { color: #ff77b8; text-shadow: none; }
      body[data-theme="cyberpunk"] .hero-btn-play:not(.is-trailer-unavailable) {
        background: #00e5a0;
        border-color: #34f5b8;
        color: #04130f;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
      }
      body[data-theme="cyberpunk"] .hero-btn-play:not(.is-trailer-unavailable):is(.spatial-focus, :focus-visible) {
        background: #3df7bd;
        border-color: #ffffff;
        color: #04130f;
        transform: scale(1.02);
        box-shadow: 0 0 0 2.5px #00e5ff;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] .hero-btn-play:not(.is-trailer-unavailable):hover {
          background: #3df7bd;
          border-color: #ffffff;
          color: #04130f;
          transform: scale(1.02);
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.56);
        }
      }
      body[data-theme="cyberpunk"] :is(.hero-btn-info, .hero-btn-wishlist) {
        background: rgba(14, 10, 29, 0.86);
        border-color: rgba(148, 163, 255, 0.24);
        color: #eef6ff;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.44);
      }
      body[data-theme="cyberpunk"] :is(.hero-btn-info, .hero-btn-wishlist).spatial-focus {
        background: rgba(0, 229, 255, 0.18);
        border-color: #00e5ff;
        color: #ffffff;
        transform: scale(1.02);
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] :is(.hero-btn-info, .hero-btn-wishlist):hover {
          background: rgba(0, 229, 255, 0.16);
          border-color: #00e5ff;
          color: #ffffff;
          transform: scale(1.02);
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.52);
        }
      }
      body[data-theme="cyberpunk"] .hero-btn-wishlist.saved {
        background: rgba(0, 229, 160, 0.16);
        border-color: rgba(0, 229, 160, 0.56);
        color: #b7ffea;
      }
      body[data-theme="cyberpunk"] .hero-scroll-down-hint {
        background: rgba(12, 8, 26, 0.88);
        border-color: rgba(148, 163, 255, 0.26);
        color: #c8f7ff;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.52);
      }
      body[data-theme="cyberpunk"] .hero-scroll-down-hint.spatial-focus {
        background: #00e5ff;
        border-color: #00e5ff;
        color: #05030b;
      }
      body[data-theme="cyberpunk"] .hero-dots-nav {
        background: radial-gradient(ellipse at center, rgba(5, 3, 11, 0.72) 0%, rgba(5, 3, 11, 0.28) 74%, rgba(5, 3, 11, 0) 100%);
      }
      body[data-theme="cyberpunk"] .hero-circle-arrow {
        background: rgba(14, 10, 29, 0.82);
        border-color: rgba(148, 163, 255, 0.24);
        color: #d8f8ff;
      }
      body[data-theme="cyberpunk"] .hero-circle-arrow.spatial-focus {
        background: rgba(0, 229, 255, 0.22);
        border-color: #00e5ff;
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .hero-dot.active {
        background: #00e5ff;
        box-shadow: none;
      }

      /* 3. Sidebars & Untermenüs (ruhige dunkle Flächen, klare Hierarchie ohne verschachtelte Neon-Käfige) */
      body[data-theme="cyberpunk"] :is(.sidebar-drawer, .tv-quick-jump-elevator) {
        background: #090614;
        border-color: rgba(0, 229, 255, 0.24);
        box-shadow: -16px 0 44px rgba(0, 0, 0, 0.74);
      }
      body[data-theme="cyberpunk"] .sidebar-header {
        background: #0c081a;
        border-bottom: 1px solid rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] .sidebar-drawer.has-subpanel .sidebar-body {
        background: #060310;
        border-right: 1px solid rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        background: #060310;
        border-left: 1px solid rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {
        background: #0e0920;
        border: 0;
        box-shadow: none;
      }
      body[data-theme="cyberpunk"] :is(.sidebar-section, .rm-filter-panel, .rm-advanced-filters-drawer, .rm-empty-state) {
        background: #110b24;
        border-color: rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active {
        box-shadow: inset 3px 0 0 #00e5ff;
      }
      body[data-theme="cyberpunk"] .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn.active-tab {
        box-shadow: inset -3px 0 0 #00e5ff;
      }
      body[data-theme="cyberpunk"] .rm-filter-toggle-btn.is-active,
      body[data-theme="cyberpunk"] .rm-filter-toggle-btn.is-open {
        background: rgba(0, 229, 255, 0.16) !important;
        border-color: #00e5ff !important;
        color: #ffffff !important;
      }
      body[data-theme="cyberpunk"] :is(.sidebar-section-title, .right-sidebar-header-title, .sidebar-subpanel-title) {
        color: #7df4ff;
      }
      body[data-theme="cyberpunk"] :is(.sidebar-collapse-btn, .scale-label) {
        color: #e6ebff;
      }
      body[data-theme="cyberpunk"] .sidebar-account-btn.is-auth {
        background: rgba(0, 229, 160, 0.12);
        border-color: rgba(0, 229, 160, 0.44);
        color: #86efac;
      }
      body[data-theme="cyberpunk"] .sidebar-account-btn.is-guest {
        background: rgba(0, 229, 255, 0.12);
        border-color: rgba(0, 229, 255, 0.40);
        color: #a5f3fc;
      }
      body[data-theme="cyberpunk"] .sidebar-profile-btn.is-standard {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.16);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .sidebar-fsk-guard-card {
        background: #120c26;
        border-color: rgba(148, 163, 255, 0.16);
      }
      body[data-theme="cyberpunk"] .sidebar-menu-row,
      body[data-theme="cyberpunk"] .tv-elevator-btn {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.15);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .sidebar-menu-row.spatial-focus,
      body[data-theme="cyberpunk"] .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus,
      body[data-theme="cyberpunk"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus {
        background: rgba(0, 229, 255, 0.16);
        border-color: #00e5ff;
        color: #ffffff;
        box-shadow: none;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] .sidebar-menu-row:hover,
        body[data-theme="cyberpunk"] .tv-quick-jump-elevator .tv-elevator-btn:hover,
        body[data-theme="cyberpunk"] .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover {
          background: rgba(0, 229, 255, 0.13);
          border-color: rgba(0, 229, 255, 0.56);
          color: #ffffff;
          box-shadow: none;
        }
      }
      body[data-theme="cyberpunk"] .sidebar-menu-row.active,
      body[data-theme="cyberpunk"] .tv-elevator-btn.active-tab {
        background: rgba(0, 229, 255, 0.14);
        border-color: rgba(0, 229, 255, 0.58);
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .sidebar-menu-row.has-inc {
        background: rgba(0, 229, 160, 0.12);
        border-color: rgba(0, 229, 160, 0.48);
      }
      body[data-theme="cyberpunk"] .sidebar-menu-row-right,
      body[data-theme="cyberpunk"] .tv-elev-arrow {
        color: #7df4ff;
      }
      body[data-theme="cyberpunk"] .tv-elev-count-badge {
        background: rgba(0, 229, 255, 0.12);
        border-color: rgba(0, 229, 255, 0.30);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .direct-filter-card:not(.state-inc):not(.state-exc) {
        background: #130d26;
        border-color: rgba(148, 163, 255, 0.14);
      }
      body[data-theme="cyberpunk"] :is(.rm-ctrl-select, .rm-ctrl-input, .tma-select, .tma-textarea, .backup-input, .backup-select, .tp-onboard-input, .tp-k3-code-input, .tp-keyring-url-row, .tp-onboard-pair-code) {
        background-color: #150f29;
        border-color: rgba(148, 163, 255, 0.18);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] :is(.rm-ctrl-select.rm-ctrl-active, .rm-ctrl-input.rm-ctrl-active) {
        background-color: rgba(0, 229, 255, 0.13);
        border-color: rgba(0, 229, 255, 0.56);
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] :is(.rm-ctrl-select, .rm-ctrl-input, .tp-onboard-input, .tp-k3-code-input):is(:focus, .spatial-focus) {
        border-color: #00e5ff;
        box-shadow: 0 0 0 2px rgba(0, 229, 255, 0.22);
      }
      body[data-theme="cyberpunk"] .rm-az-toggle-btn.is-active {
        background: rgba(0, 229, 255, 0.16) !important;
        border-color: rgba(0, 229, 255, 0.60) !important;
        color: #93f4ff !important;
      }
      body[data-theme="cyberpunk"] .rm-az-strip {
        border-top-color: rgba(148, 163, 255, 0.12);
      }
      body[data-theme="cyberpunk"] .rm-az-chip {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.14);
        color: #c7c4e2;
      }
      body[data-theme="cyberpunk"] .rm-az-chip.active {
        background: #00e5ff;
        border-color: #00e5ff;
        color: #05030b;
      }
      body[data-theme="cyberpunk"] .rm-az-chip.spatial-focus {
        background: rgba(0, 216, 240, 0.24);
        border-color: #00e5ff;
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .rm-entry-card {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.13);
      }
      body[data-theme="cyberpunk"] .rm-entry-card.spatial-focus {
        background: rgba(0, 229, 255, 0.13);
        border-color: #00e5ff;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] .rm-az-chip:hover {
          background: rgba(0, 229, 255, 0.22);
          border-color: #00e5ff;
          color: #ffffff;
        }
        body[data-theme="cyberpunk"] .direct-filter-card:not(.state-inc):not(.state-exc):hover {
          background: rgba(0, 229, 255, 0.10);
          border-color: rgba(0, 229, 255, 0.42);
        }
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .rm-entry-card:hover {
          background: #17112e;
          border-color: rgba(0, 229, 255, 0.42);
        }
      }

      /* 4. Floating Filter Bar, Dropdowns & Quick-Reset */
      body[data-theme="cyberpunk"] .floating-filter-bar {
        background: transparent;
        border: 0;
        box-shadow: none;
      }
      body[data-theme="cyberpunk"] .ff-controls-grid > .btn:not(.blue):not(.green):not(.red):not(.danger):not(.ff-quick-reset-btn),
      body[data-theme="cyberpunk"] .ff-tab-btn,
      body[data-theme="cyberpunk"] .sort-select,
      body[data-theme="cyberpunk"] .mode-filter-select,
      body[data-theme="cyberpunk"] .new-filter-select {
        background-color: #140e28;
        border-color: rgba(148, 163, 255, 0.22);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] :is(.sort-select, .mode-filter-select, .new-filter-select) {
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2394a3ff' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
      }
      body[data-theme="cyberpunk"] :is(.sort-select option, .mode-filter-select option, .new-filter-select option) {
        background-color: #0f0a1f;
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .mode-filter-select.active-mode,
      body[data-theme="cyberpunk"] .new-filter-select.active-new {
        background-color: rgba(0, 229, 255, 0.14);
        border-color: rgba(0, 229, 255, 0.52);
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%2300e5ff' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .ff-controls-grid > .btn:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .ff-tab-btn:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .sort-select:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .mode-filter-select:is(.spatial-focus, :focus-visible),
      body[data-theme="cyberpunk"] .new-filter-select:is(.spatial-focus, :focus-visible) {
        background-color: rgba(0, 229, 255, 0.18);
        border-color: #00e5ff;
        outline: 2px solid #00e5ff;
        outline-offset: -2px;
        box-shadow: inset 0 0 0 1px rgba(0, 229, 255, 0.38);
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .ff-quick-reset-btn {
        background: rgba(255, 46, 147, 0.15);
        border-color: rgba(255, 46, 147, 0.56);
        color: #ff99cc;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] .ff-controls-grid > .btn:not(.blue):not(.green):not(.red):not(.danger):not(.ff-quick-reset-btn):hover,
        body[data-theme="cyberpunk"] .ff-tab-btn:hover,
        body[data-theme="cyberpunk"] .sort-select:hover,
        body[data-theme="cyberpunk"] .mode-filter-select:hover,
        body[data-theme="cyberpunk"] .new-filter-select:hover {
          background-color: rgba(0, 229, 255, 0.14);
          border-color: rgba(0, 229, 255, 0.56);
          color: #ffffff;
        }
        body[data-theme="cyberpunk"] .ff-quick-reset-btn:hover {
          background: rgba(255, 46, 147, 0.28) !important;
          border-color: #ff7ab8 !important;
          color: #ffffff !important;
        }
      }
      body[data-theme="cyberpunk"] .worlds-portal-tray {
        border-top-color: rgba(0, 216, 240, 0.22);
      }
      body[data-theme="cyberpunk"] .worlds-search-input {
        background: #0d081c;
        border-color: rgba(0, 216, 240, 0.30);
        color: #f4f6ff;
      }
      body[data-theme="cyberpunk"] .world-portal-card {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.16);
      }
      body[data-theme="cyberpunk"] .world-portal-card.spatial-focus {
        border-color: #00e5ff;
        background: rgba(0, 229, 255, 0.13);
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .world-portal-card:hover {
          border-color: rgba(0, 229, 255, 0.56);
          background: rgba(0, 229, 255, 0.10);
        }
      }
      body[data-theme="cyberpunk"] .shortcut-cheat-card {
        background: #100b21;
        border-color: rgba(0, 216, 240, 0.24);
        color: #e6ebff;
      }
      body[data-theme="cyberpunk"] .shortcut-cheat-card b {
        color: #7df4ff;
      }
      body[data-theme="cyberpunk"] .shortcut-cheat-card code {
        background: rgba(0, 216, 240, 0.11);
        border-color: rgba(0, 216, 240, 0.30);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-antispam-hud-card {
        background: rgba(10, 7, 22, 0.96);
        border-color: rgba(0, 216, 240, 0.44);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .rm-filter-toggle-btn.is-active,
      body[data-theme="cyberpunk"] .rm-filter-toggle-btn.is-open,
      body[data-theme="cyberpunk"] .rm-az-toggle-btn.is-active {
        background: rgba(0, 216, 240, 0.16) !important;
        border-color: rgba(0, 216, 240, 0.58) !important;
        color: #93f4ff !important;
      }

      /* 5. Seitenanzeige unten rechts & Page-Jump-Popup */
      body[data-theme="cyberpunk"] #smartPageIndicatorBtn {
        background: rgba(10, 7, 22, 0.95);
        border-color: rgba(148, 163, 255, 0.26);
        color: #93f4ff;
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.68);
      }
      body[data-theme="cyberpunk"] #smartPageIndicatorBtn.is-scrolling-active,
      body[data-theme="cyberpunk"] #smartPageIndicatorBtn.spatial-focus {
        border-color: #00e5ff;
        color: #ffffff;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72), 0 0 0 2px rgba(0, 229, 255, 0.34);
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] #smartPageIndicatorBtn:hover {
          border-color: #00e5ff;
          color: #ffffff;
          box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72), 0 0 0 2px rgba(0, 229, 255, 0.30);
        }
      }
      body[data-theme="cyberpunk"] .page-counter-pill {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.22);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] :is(.page-jump-modal-box, .submodal-box, .person-spotlight-card, .tp-kb-help-card, .panel-box, .tp-k3-onboard-card, .tp-vip-empty-state-card, .tp-vault-banner) {
        background: #0a0716;
        border: 1px solid rgba(0, 229, 255, 0.26);
        box-shadow: 0 20px 52px rgba(0, 0, 0, 0.80);
      }

      /* 6. Cover-Hover Info-Toast (.catalog-focus-info-bar) & Busy Bar */
      body[data-theme="cyberpunk"] .catalog-focus-info-bar {
        background: rgba(10, 7, 22, 0.96);
        border-color: rgba(0, 229, 255, 0.32);
        color: #eef6ff;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.70);
      }
      body[data-theme="cyberpunk"] #busyOverlayBar {
        background: rgba(10, 7, 22, 0.96);
        border-color: rgba(0, 229, 255, 0.34);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .cfi-meta { color: #9a96bc; }
      body[data-theme="cyberpunk"] .cfi-title { color: #ffffff; }
      body[data-theme="cyberpunk"] .cfi-vip-dot { background: #00e5a0; box-shadow: none; }
      body[data-theme="cyberpunk"] .cfi-saved-mark { color: #5eead4; }
      body[data-theme="cyberpunk"] .cfi-divider { background: rgba(148, 163, 255, 0.22); }
      body[data-theme="cyberpunk"] .cfi-hint-btn { color: #93f4ff; }

      /* 7. Sidebar Edge-Trigger Indikatoren */
      body[data-theme="cyberpunk"] :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right) {
        background: rgba(12, 8, 26, 0.92);
        border-color: rgba(0, 229, 255, 0.30);
        color: #7df4ff;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.56);
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right):hover {
          background: rgba(0, 229, 255, 0.18);
          border-color: #00e5ff;
          color: #ffffff;
          box-shadow: 0 8px 22px rgba(0, 0, 0, 0.62);
        }
      }

      /* 8. Onboarding, K3-Sheets, Konto-/Keyring-/TOFU-Modals, Detail-Ansicht, Episoden, Streams & Admin */
      body[data-theme="cyberpunk"] :is(.tp-overlay-backdrop, .submodal-backdrop, .tp-k3-sheet-backdrop) {
        background: rgba(4, 2, 10, 0.84);
      }
      body[data-theme="cyberpunk"] .tp-device-onboarding-card {
        background: #0a0716;
        border-color: rgba(0, 229, 255, 0.26);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.68);
      }
      body[data-theme="cyberpunk"] :is(.tp-onboard-step, .tp-onboard-more-details, .tp-acc-profile-bar, .tp-keyring-section, .tp-status-ampel-item, .tp-k3-live-box, .tp-overlay-guide, .tp-overlay-qr-box, .tp-device-card, .tp-account-diag-row, .cw-card, .backup-cockpit-box, .detail-delivery-popover) {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.15);
      }
      body[data-theme="cyberpunk"] .tp-onboard-step.is-primary {
        background: #130f29;
        border-color: rgba(0, 229, 255, 0.38);
      }
      body[data-theme="cyberpunk"] :is(.tp-acc-seg, .tp-acc-subseg, .tp-k3-seg, .tp-keyring-tabs) {
        background: #080514;
        border-color: rgba(148, 163, 255, 0.16);
      }
      body[data-theme="cyberpunk"] :is(.tp-k3-seg-btn.is-active, .tp-keyring-tab.is-active) {
        background: rgba(0, 229, 255, 0.16);
        border-color: rgba(0, 229, 255, 0.62);
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .tp-k3-primary-btn {
        background: #00e5ff;
        border-color: #4cedff;
        color: #05030b;
        font-weight: 800;
      }
      body[data-theme="cyberpunk"] .tp-k3-secondary-btn {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.22);
        color: #e6f2ff;
      }
      body[data-theme="cyberpunk"] .tp-k3-crest {
        background: rgba(0, 229, 255, 0.12);
        border-color: rgba(0, 229, 255, 0.38);
        color: #00e5ff;
      }
      body[data-theme="cyberpunk"] .tp-k3-crest.is-vip {
        background: rgba(255, 46, 147, 0.14);
        border-color: rgba(255, 46, 147, 0.44);
        color: #ff7ab8;
      }
      body[data-theme="cyberpunk"] .tp-k3-digit-cell {
        background: #150f29;
        border-color: rgba(0, 229, 255, 0.36);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-k3-sas3-chip {
        background: rgba(0, 229, 160, 0.12);
        border-color: rgba(0, 229, 160, 0.40);
        color: #5eead4;
      }
      body[data-theme="cyberpunk"] .tp-status-slim-btn.is-primary {
        background: rgba(0, 216, 240, 0.14);
        border-color: rgba(0, 216, 240, 0.44);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-status-slim-btn.is-subtle {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.22);
        color: #e6f2ff;
      }
      body[data-theme="cyberpunk"] .tp-status-slim-btn.is-accent {
        background: rgba(0, 216, 240, 0.16);
        border-color: rgba(0, 216, 240, 0.52);
        color: #c8f9ff;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] .tp-status-slim-btn.is-primary:hover,
        body[data-theme="cyberpunk"] .tp-status-slim-btn.is-subtle:hover,
        body[data-theme="cyberpunk"] .tp-status-slim-btn.is-accent:hover {
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.15));
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          color: var(--tp-hover-text, #ffffff);
        }
      }
      body[data-theme="cyberpunk"] .tp-keyring-status-banner {
        background: rgba(0, 229, 255, 0.10);
        border-color: rgba(0, 229, 255, 0.36);
      }
      body[data-theme="cyberpunk"] .tp-keyring-sas-card {
        background: rgba(0, 229, 160, 0.10);
        border-color: rgba(0, 229, 160, 0.44);
      }
      body[data-theme="cyberpunk"] :is(.detail-curtain-shell, .detail-content-body, .detail-sticky-mini-header) {
        background-color: #05030b;
      }
      body[data-theme="cyberpunk"] :is(.detail-btn-glass, .detail-version-select) {
        background-color: #150f29;
        border-color: rgba(148, 163, 255, 0.22);
        color: #eef6ff;
      }
      @media (hover: hover) {
        body[data-theme="cyberpunk"] :is(.detail-btn-glass, .detail-version-select, .btn-stream-clean):hover {
          background-color: var(--tp-hover-bg, rgba(0, 216, 240, 0.15));
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          color: var(--tp-hover-text, #ffffff);
        }
      }
      body[data-theme="cyberpunk"] .detail-btn-play-white {
        background: #00e5a0;
        border-color: #34f5b8;
        color: #04130f;
      }
      body[data-theme="cyberpunk"] .ep-row {
        border-bottom-color: rgba(148, 163, 255, 0.12);
      }
      body[data-theme="cyberpunk"] .ep-row.ep-next-up {
        background: rgba(0, 229, 255, 0.08);
      }
      body[data-theme="cyberpunk"] .btn-stream-clean {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.20);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .btn-stream-clean.is-direct-play {
        background: rgba(0, 229, 255, 0.14);
        border-color: rgba(0, 229, 255, 0.46);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-delivery-confirm-banner {
        background: rgba(0, 229, 160, 0.10);
        border-color: rgba(0, 229, 160, 0.42);
        color: #b7ffea;
      }
      body[data-theme="cyberpunk"] .tp-binge-next-btn {
        background: rgba(0, 229, 160, 0.14);
        border-color: rgba(0, 229, 160, 0.46);
        color: #b7ffea;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage {
        background: #080514;
        border-bottom-color: rgba(0, 229, 255, 0.24);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-card {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.20);
      }
      body[data-theme="cyberpunk"] .tp-delta-sync-badge {
        background: rgba(0, 229, 255, 0.12);
        border-color: rgba(0, 229, 255, 0.36);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] :is(.detail-credits-drawer, .detail-credits-glass-strip, .tp-kb-help-section) {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.16);
      }
      body[data-theme="cyberpunk"] .detail-facts-head {
        background: #0d081c;
        border-bottom-color: rgba(148, 163, 255, 0.13);
      }
      body[data-theme="cyberpunk"] .detail-focus-box-hint {
        background: rgba(0, 216, 240, 0.15);
        border-color: rgba(0, 216, 240, 0.50);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] :is(.detail-credit-pill.detail-provider-launch-btn, .tp-kb-keys, .ep-ghost-btn) {
        background: #150f29;
        border-color: rgba(148, 163, 255, 0.20);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] .ep-ghost-btn.admin-remap-btn {
        background: rgba(0, 216, 240, 0.14);
        border-color: rgba(0, 216, 240, 0.45);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] :is(.ep-unavailable-badge, .season-unavailable-banner) {
        background: rgba(148, 163, 255, 0.08);
        border-color: rgba(148, 163, 255, 0.24);
        color: #b4b0d6;
      }
      body[data-theme="cyberpunk"] :is(.ac-item.spatial-focus, .ac-item.ac-kb-active) {
        background: rgba(0, 216, 240, 0.18);
        border-color: #00d8f0 !important;
        box-shadow: inset 0 0 0 1px rgba(0, 216, 240, 0.45), 0 2px 10px rgba(0, 216, 240, 0.16) !important;
      }
      body[data-theme="cyberpunk"] :is(.detail-cast-card, .detail-sim-card).spatial-focus {
        border-color: #00d8f0 !important;
        outline: 2px solid #00d8f0 !important;
        outline-offset: -2px !important;
      }
      @media (hover: hover) and (pointer: fine) {
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .ac-item:hover {
          background: rgba(0, 216, 240, 0.14);
          border-color: rgba(0, 216, 240, 0.62) !important;
        }
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) :is(.detail-cast-card, .detail-sim-card):hover {
          border-color: rgba(0, 216, 240, 0.85) !important;
          outline: 2px solid rgba(0, 216, 240, 0.82) !important;
          outline-offset: -2px !important;
        }
      }

      /* 9. Fire TV GPU-Schutz für alle Cyberpunk-Elemente (100% flach, 0 Blur, 0 Schatten, maximale 60fps-Lesbarkeit) */
      body[data-theme="cyberpunk"][data-device="tv"] :is(header#topUnifiedBar, header#topUnifiedBar *, .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .hero-scroll-down-hint, .hero-dot, .sidebar-drawer, .tv-quick-jump-elevator, .sidebar-right-subpanel, .tv-elevator-subpanel, .floating-filter-bar, .sort-select, .mode-filter-select, .new-filter-select, .ff-controls-grid > .btn, #smartPageIndicatorBtn, .page-jump-modal-box, .submodal-box, .person-spotlight-card, .tp-kb-help-card, .tp-kb-help-section, .detail-credits-drawer, .ac-item, .panel-box, .tp-device-onboarding-card, .tp-k3-onboard-card, .tp-vip-empty-state-card, .tp-vault-banner, .catalog-focus-info-bar, .cfi-vip-dot, .catalog-edge-trigger-left, .catalog-edge-trigger-right, .rm-ctrl-select, .rm-ctrl-input, .rm-az-chip, .rm-entry-card) {
        box-shadow: none !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] {
        background-color: #05030b !important;
        background-image: none !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] :is(.sidebar-drawer, .tv-quick-jump-elevator) {
        background-color: #090614 !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {
        background-color: #06040f !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] :is(.hero-kicker) {
        text-shadow: none !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] header#topUnifiedBar {
        background-color: #090614 !important;
        border-bottom: 1.5px solid rgba(0, 229, 255, 0.45) !important;
      }

      /* ===== GLOBAL WINDOW & CONTROL NO-LINE-WRAP GUARD (Desktop, Mobile & TV) ===== */
      :is(.tp-overlay-header, .tp-k3-header-bar, .tp-acc-profile-bar, .tp-k3-sheet-footer, .tp-catalog-sync-progress-head, .sidebar-header) {
        min-width: 0;
      }
      :is(.tp-overlay-title-wrap, .tp-onboard-head-lead, .tp-onboard-head-copy, .tp-k3-brand-lockup, .tp-k3-title-block, .tp-acc-profile-id, .tp-acc-profile-text) {
        min-width: 0;
      }
      :is(.tp-overlay-title, .tp-onboard-title, .tp-k3-title, .tp-acc-card-title) {
        text-wrap: balance;
        overflow-wrap: break-word;
      }
      .tp-onboard-meta {
        flex-wrap: nowrap;
      }
      :is(.tp-onboard-meta .btn, .tp-onboard-touch-btn, .tp-onboard-step-badge, .tp-onboard-live-chip, .tp-overlay-badge, .tp-ref-pill, .tp-device-badge, .tp-account-diag-pill, .tp-delta-sync-badge, .stream-meta-pill, .ep-progress-badge, .tp-k3-sas3-chip, .tp-k3-seg-btn, .tp-acc-seg-btn, .tp-keyring-tab, .tp-admin-primary-tab, .season-tab-btn, .ep-ghost-btn, .tp-k3-primary-btn, .tp-k3-secondary-btn, .tp-k3-footer-link, .tp-acc-quick-grid .btn, .tp-acc-logout-btn, .tp-ref-revoke-btn, .tp-overlay-tab-row > .btn, .tp-overlay-actions > .btn, .tp-ref-btn-row > .btn, .tp-onboard-actions > .btn, .tp-k3-kicker-accent, .tp-onboard-kicker, .sidebar-subpanel-title, .right-sidebar-header-title) {
        white-space: nowrap;
      }
      :is(.tp-k3-seg-btn, .tp-acc-seg-btn, .tp-keyring-tab, .tp-admin-primary-tab, .tp-acc-quick-grid .btn, .tp-k3-sas3-chip, .tp-k3-primary-btn, .tp-k3-secondary-btn) {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-acc-drawer-summary > span:first-child {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tp-acc-drawer-summary-meta {
        white-space: nowrap;
        flex-shrink: 0;
      }
      .tp-ref-row > :first-child {
        min-width: 0;
        flex: 1 1 auto;
      }
      @media (max-width: 540px) {
        .tp-onboard-head {
          flex-direction: column;
          align-items: stretch;
          gap: 10px;
        }
        .tp-onboard-head-lead {
          flex: 0 1 auto;
        }
        .tp-onboard-meta {
          width: 100%;
          justify-content: flex-end;
          flex-wrap: wrap;
        }
        .tp-k3-code-row,
        .tp-onboard-input-row {
          flex-direction: column;
          align-items: stretch;
        }
        .tp-k3-code-row > button,
        .tp-onboard-input-row > button {
          width: 100%;
        }
      }
      @media (max-width: 440px) {
        .tp-k3-actions-row,
        .tp-acc-quick-grid {
          grid-template-columns: 1fr;
        }
        .tp-k3-sas3-strip {
          grid-template-columns: repeat(3, minmax(0, 1fr));
          gap: 5px;
        }
        .tp-k3-sas3-chip {
          padding: 6px 5px;
          font-size: 11px;
        }
        .tp-k3-sheet-footer {
          flex-wrap: wrap;
          gap: 6px;
        }
        .tp-acc-profile-bar {
          flex-wrap: wrap;
        }
        .tp-acc-logout-btn {
          margin-left: auto;
        }
        .tp-overlay-tab-row {
          flex-wrap: wrap;
        }
        .tp-overlay-tab-row > .btn {
          flex: 1 1 120px;
        }
      }
      /* ===== UNIFIED MERKLISTE PLAYLIST BAR & FIRE TV PLAYLIST CREATOR ===== */
      .rm-playlist-bar {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: nowrap;
        overflow-x: auto;
        overflow-y: hidden;
        padding: 2px 1px 4px;
        margin-bottom: 2px;
        scrollbar-width: none;
        flex-shrink: 0;
      }
      .rm-playlist-bar::-webkit-scrollbar {
        display: none;
      }
      .rm-pl-chip {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: clamp(30px, calc(31px * var(--scale-menu)), 40px);
        padding: 4px 11px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.10);
        background: rgba(255, 255, 255, 0.04);
        background-clip: padding-box;
        color: #cbd5e1;
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 14.5px);
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .rm-pl-chip .rm-pl-chip-count {
        font-size: 10.5px;
        font-weight: 700;
        opacity: 0.68;
        font-variant-numeric: tabular-nums;
      }
      .rm-pl-chip.active {
        background: rgba(56, 189, 248, 0.18);
        border-color: rgba(56, 189, 248, 0.56);
        color: #ffffff;
      }
      .rm-pl-chip.active .rm-pl-chip-count {
        opacity: 0.92;
      }
      .rm-pl-chip.is-add-btn {
        border-style: dashed;
        border-color: rgba(56, 189, 248, 0.44);
        color: #7dd3fc;
        background: rgba(56, 189, 248, 0.06);
      }
      .rm-pl-chip:is(.spatial-focus, :focus-visible) {
        background: rgba(2, 132, 199, 0.34);
        border-color: #38bdf8;
        color: #ffffff;
        outline: 2px solid #38bdf8;
        outline-offset: -2px;
      }
      .rm-pl-edit-inline {
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 9px;
        min-height: clamp(30px, calc(31px * var(--scale-menu)), 40px);
        border-radius: 9px;
        border: 1px solid rgba(148, 163, 184, 0.20);
        background: rgba(255, 255, 255, 0.04);
        background-clip: padding-box;
        color: #e2e8f0;
        font-size: 11px;
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
      }
      #navBtnWishlist.is-unified-open {
        background: rgba(56, 189, 248, 0.18) !important;
        border-color: rgba(56, 189, 248, 0.58) !important;
        color: #e0f2fe !important;
      }
      body[data-theme="light"] #navBtnWishlist.is-unified-open {
        background: #0284c7 !important;
        border-color: #0284c7 !important;
        color: #ffffff !important;
      }
      body[data-theme="cyberpunk"] #navBtnWishlist.is-unified-open {
        background: rgba(0, 229, 255, 0.18) !important;
        border-color: #00e5ff !important;
        color: #ffffff !important;
      }
      body[data-theme="light"] .rm-pl-chip {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.14);
        color: #334155;
      }
      body[data-theme="light"] .rm-pl-chip.active {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .rm-pl-chip.is-add-btn {
        background: rgba(2, 132, 199, 0.08);
        border-color: rgba(2, 132, 199, 0.45);
        color: #0369a1;
      }
      body[data-theme="light"] .rm-pl-edit-inline {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.16);
        color: #0f172a;
      }
      body[data-theme="cyberpunk"] .rm-pl-chip {
        background: #140f26;
        border-color: rgba(148, 163, 255, 0.22);
        color: #d7e3ff;
      }
      body[data-theme="cyberpunk"] .rm-pl-chip.active {
        background: #00e5ff;
        border-color: #00e5ff;
        color: #05030b;
      }
      body[data-theme="cyberpunk"] .rm-pl-chip.is-add-btn {
        background: rgba(0, 216, 240, 0.12);
        border-color: rgba(0, 216, 240, 0.46);
        color: #93f4ff;
      }
      @media (hover: hover) {
        .rm-pl-chip:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.16));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          color: var(--tp-hover-text, #ffffff);
        }
        body[data-theme="light"] .rm-pl-chip:not(.active):hover {
          background: var(--tp-hover-bg, #e0f2fe);
          border-color: var(--tp-hover-border, #0284c7);
          color: var(--tp-hover-text, #0c4a6e);
        }
        body[data-theme="cyberpunk"] .rm-pl-chip:not(.active):hover {
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.15));
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          color: var(--tp-hover-text, #ffffff);
        }
      }

      /* Playlist Creator Modal (Desktop, Mobile Touch & Android / Fire TV D-Pad) */
      .tp-pl-creator-box {
        max-width: 560px !important;
        width: min(560px, calc(100vw - 24px)) !important;
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .tp-pl-creator-box > * {
        flex-shrink: 0;
      }
      .tp-pl-section-label {
        font-size: 11px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: var(--muted);
        margin-bottom: 6px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .tp-pl-presets-row {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
      }
      .tp-pl-preset-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-height: var(--tp-ctrl-h, clamp(32px, calc(34px * var(--scale-menu)), 46px));
        padding: 5px 11px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.05);
        background-clip: padding-box;
        color: var(--text);
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12px * var(--scale-text)), 16px));
        font-weight: 700;
        white-space: nowrap;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .tp-pl-preset-btn.is-selected,
      .tp-pl-preset-btn:is(.spatial-focus, :focus-visible) {
        background: rgba(56, 189, 248, 0.22);
        border-color: #38bdf8;
        color: #ffffff;
      }
      .tp-pl-icon-row {
        display: grid;
        grid-template-columns: repeat(8, minmax(0, 1fr));
        gap: 6px;
      }
      .tp-pl-icon-btn {
        min-height: clamp(36px, calc(38px * var(--scale-menu)), 48px);
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.05);
        background-clip: padding-box;
        color: var(--text);
        font-size: clamp(15px, calc(17px * var(--scale-text)), 22px);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease;
      }
      .tp-pl-icon-btn.is-selected {
        background: rgba(56, 189, 248, 0.24);
        border-color: #38bdf8;
      }
      .tp-pl-icon-btn:is(.spatial-focus, :focus-visible) {
        border-color: #38bdf8;
        outline: 2px solid #38bdf8;
        outline-offset: -2px;
      }
      .tp-pl-pick-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        max-height: clamp(160px, 34dvh, 260px);
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
        padding: 3px;
        box-sizing: border-box;
      }
      .tp-pl-pick-row {
        width: 100%;
        min-height: 46px;
        box-sizing: border-box;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 6px 10px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.10);
        background: rgba(255, 255, 255, 0.04);
        background-clip: padding-box;
        color: var(--text);
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12.5px * var(--scale-text)), 16.5px));
        text-align: left;
        cursor: pointer;
        transition: background-color 0.13s ease, border-color 0.13s ease;
      }
      .tp-pl-pick-row.is-checked {
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(52, 211, 153, 0.56);
      }
      .tp-pl-pick-row:is(.spatial-focus, :focus-visible) {
        background: rgba(56, 189, 248, 0.18);
        border-color: #38bdf8;
        outline: 2px solid #38bdf8;
        outline-offset: -2px;
      }
      .tp-pl-pick-check {
        width: 22px;
        height: 22px;
        border-radius: 6px;
        border: 1.5px solid rgba(148, 163, 184, 0.45);
        background: rgba(0, 0, 0, 0.25);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: var(--tp-fs-sm, 13px);
        font-weight: 900;
        color: transparent;
        flex-shrink: 0;
      }
      .tp-pl-pick-row.is-checked .tp-pl-pick-check {
        background: #10b981;
        border-color: #34d399;
        color: #ffffff;
      }
      .tp-pl-creator-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        padding-top: 6px;
        border-top: 1px solid rgba(255, 255, 255, 0.10);
      }
      body[data-theme="light"] :is(.tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row) {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
      }
      body[data-theme="light"] :is(.tp-pl-preset-btn.is-selected, .tp-pl-icon-btn.is-selected) {
        background: rgba(2, 132, 199, 0.12);
        border-color: #0284c7;
        color: #0369a1;
      }
      body[data-theme="light"] .tp-pl-pick-row.is-checked {
        background: rgba(16, 185, 129, 0.10);
        border-color: rgba(5, 150, 105, 0.50);
      }
      body[data-theme="light"] .tp-pl-pick-check {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.25);
      }
      body[data-theme="light"] .tp-pl-creator-footer {
        border-top-color: rgba(15, 23, 42, 0.10);
      }
      body[data-theme="cyberpunk"] :is(.tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row) {
        background: #100b21;
        border-color: rgba(148, 163, 255, 0.18);
        color: #eef6ff;
      }
      body[data-theme="cyberpunk"] :is(.tp-pl-preset-btn.is-selected, .tp-pl-icon-btn.is-selected) {
        background: rgba(0, 229, 255, 0.16);
        border-color: #00e5ff;
        color: #ffffff;
      }
      body[data-theme="cyberpunk"] .tp-pl-pick-row.is-checked {
        background: rgba(0, 229, 160, 0.14);
        border-color: #00e5a0;
      }
      body[data-device="tv"] :is(.rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row) {
        min-height: 44px;
        box-shadow: none !important;
        transition: none !important;
      }
      body[data-device="tv"] :is(.rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row).spatial-focus {
        outline: 3px solid #38bdf8 !important;
        outline-offset: -3px !important;
      }
      body[data-theme="cyberpunk"][data-device="tv"] :is(.rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row).spatial-focus {
        outline: 3px solid #00e5ff !important;
      }
      @media (pointer: coarse) {
        body[data-device="mobile"] :is(.rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row) {
          min-height: 44px;
        }
      }
      @media (max-width: 520px) {
        .tp-pl-icon-row {
          grid-template-columns: repeat(4, minmax(0, 1fr));
        }
      }

      /* ===== UNIVERSAL SCALE HARMONIZATION, REFINED OUTLINES & NO-BLEED GUARD (65%–160%) ===== */
      #appRoot,
      .section,
      .floating-filter-bar,
      .sidebar-section,
      .scale-row,
      .rm-playlist-bar,
      .rm-filter-panel,
      .rm-advanced-filters-drawer,
      .detail-section-block,
      .detail-credits-drawer,
      .tp-overlay-card,
      .submodal-box,
      .panel-box {
        max-width: 100%;
        min-width: 0;
        box-sizing: border-box;
      }
      .scale-row {
        flex-wrap: wrap;
        gap: 6px;
      }
      .scale-row .btn {
        min-width: 0;
        font-size: var(--tp-fs-menu-sm, clamp(10.5px, calc(11.5px * var(--scale-menu)), 15px));
        min-height: clamp(30px, calc(32px * var(--scale-menu)), 42px);
        padding: 4px clamp(7px, calc(9px * var(--scale-menu)), 12px);
        background-clip: padding-box;
      }
      /* Harmonized typography for compact bars, status strips, chips & overlays across 65%–160% scale */
      .tp-status-slim-title,
      .tp-status-ampel-title,
      .detail-sticky-mini-title,
      .right-sidebar-header-title,
      .rm-entry-title,
      .world-portal-name,
      .df-label,
      .catalog-focus-info-bar,
      .season-tab-btn,
      .season-unavailable-banner,
      .btn-action-glass,
      .btn-cd-part,
      .stream-flat-meta-line,
      .page-step-btn,
      #smartPageIndicatorBtn {
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12.5px * var(--scale-text)), 16.5px));
      }
      .tp-status-slim-sub,
      .tp-status-ampel-sub,
      .tp-status-slim-btn,
      .rm-pl-chip,
      .rm-pl-edit-inline,
      .rm-quiet-count,
      .rm-entry-meta,
      .rm-rating-label,
      .rm-empty-state,
      .hero-scroll-down-label,
      .hero-hide-btn,
      .world-portal-sub,
      .df-btn,
      .f-pill,
      .sort-chip,
      .page-counter-pill,
      .page-jump-btn,
      .wl-az-btn,
      .recent-chip,
      .cfi-meta,
      .cfi-hint-btn,
      .stream-raw-filename,
      .stream-row-drawer .stream-raw-filename-full,
      .stream-more-btn,
      .season-options-toggle-btn,
      .btn-cd-part .cd-size-sub,
      .tp-skeleton-status-row,
      .detail-sticky-mini-actions .detail-btn-play-white,
      .detail-sticky-mini-actions .detail-btn-glass {
        font-size: var(--tp-fs-xs, clamp(10.5px, calc(11.5px * var(--scale-text)), 15.5px));
      }
      .rm-pl-chip-count,
      .top-filter-count-badge,
      .tp-header-vip-badge,
      .tv-elev-count-badge,
      .stream-meta-pill,
      .ep-progress-badge,
      .cfi-hint-btn kbd,
      .card-vip-added-line,
      .detail-active-filter-chip.muted,
      .return-last-detail-chip {
        font-size: var(--tp-fs-2xs, clamp(9.5px, calc(10px * var(--scale-badge, 1)), 13px));
      }
      /* Bleed-safe scroll padding & inset focus rings inside overflow containers */
      .rm-playlist-bar,
      .ff-active-pills,
      .genre-overlay-grid {
        padding: 4px 4px;
        box-sizing: border-box;
      }
      .sidebar-body,
      .tv-elevator-main-col {
        scroll-padding-inline: 8px;
      }
      :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip, .genre-overlay-chip, .season-tab-btn, .btn-stream-clean, .tp-select-option, .ac-item) {
        background-clip: padding-box;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) :is(.sort-select, .mode-filter-select, .new-filter-select, .rm-ctrl-select, .tma-select):hover {
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(56, 189, 248, 0.22));
        }
        body:not(.kb-nav-active):not(.touch-nav-active) :is(.sidebar-menu-row, .tv-elevator-btn, .genre-overlay-chip, .season-tab-btn, .rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row):hover {
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          box-shadow: inset 0 0 0 1px var(--tp-ring-soft, rgba(56, 189, 248, 0.22));
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) :is(.sort-select, .mode-filter-select, .new-filter-select, .rm-ctrl-select, .tma-select):hover {
          border-color: var(--tp-hover-border, #0284c7);
          background-color: var(--tp-hover-bg, #e0f2fe);
          color: var(--tp-hover-text, #0c4a6e);
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(2, 132, 199, 0.22));
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) :is(.sidebar-menu-row, .tv-elevator-btn, .genre-overlay-chip, .season-tab-btn, .rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row):hover {
          border-color: var(--tp-hover-border, #0284c7);
          background-color: var(--tp-hover-bg, #e0f2fe);
          color: var(--tp-hover-text, #0c4a6e);
          box-shadow: inset 0 0 0 1px var(--tp-ring-soft, rgba(2, 132, 199, 0.22));
        }
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) :is(.sort-select, .mode-filter-select, .new-filter-select, .rm-ctrl-select, .tma-select):hover {
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(0, 216, 240, 0.22));
        }
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) :is(.sidebar-menu-row, .tv-elevator-btn, .genre-overlay-chip, .season-tab-btn, .rm-pl-chip, .tp-pl-preset-btn, .tp-pl-icon-btn, .tp-pl-pick-row):hover {
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          box-shadow: inset 0 0 0 1px var(--tp-ring-soft, rgba(0, 216, 240, 0.22));
        }
      }
      /* Consistent crisp inset keyboard/D-Pad outline for scrollable lists (zero clipping at container edges) */
      :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip, .genre-overlay-chip, .season-tab-btn, .tp-select-option, .btn-action-glass, .btn-tool-quiet, .delivery-pill-btn):is(.spatial-focus, :focus-visible) {
        outline: 2px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: -2px !important;
      }
      body[data-theme="cyberpunk"] :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip, .genre-overlay-chip, .season-tab-btn, .tp-select-option, .btn-action-glass, .btn-tool-quiet, .delivery-pill-btn):is(.spatial-focus, :focus-visible) {
        outline-color: var(--tp-focus-ring, #00e5ff) !important;
      }
      body[data-device="tv"] :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip, .genre-overlay-chip, .season-tab-btn, .tp-select-option, .sort-select, .mode-filter-select, .new-filter-select, .ff-controls-grid > .btn):is(.spatial-focus, :focus-visible) {
        outline-width: 3px !important;
        outline-offset: -3px !important;
        box-shadow: none !important;
      }
      /* Harmonize section heading icons with scaled heading typography (65%–160%) */
      .section-title .ui-ico,
      .section-head .ui-ico,
      .section-title > svg,
      .section-head > svg {
        width: 1.05em;
        height: 1.05em;
        flex-shrink: 0;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .scale-row .btn:hover {
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
          color: var(--tp-hover-text, #ffffff);
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(56, 189, 248, 0.22));
        }
        body[data-theme="light"]:not(.kb-nav-active):not(.touch-nav-active) .scale-row .btn:hover {
          border-color: var(--tp-hover-border, #0284c7);
          background: var(--tp-hover-bg, #e0f2fe);
          color: var(--tp-hover-text, #0c4a6e);
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(2, 132, 199, 0.22));
        }
        body[data-theme="cyberpunk"]:not(.kb-nav-active):not(.touch-nav-active) .scale-row .btn:hover {
          border-color: var(--tp-hover-border, rgba(0, 216, 240, 0.72));
          background: var(--tp-hover-bg, rgba(0, 216, 240, 0.15));
          color: var(--tp-hover-text, #ffffff);
          box-shadow: 0 0 0 1px var(--tp-ring-soft, rgba(0, 216, 240, 0.22));
        }
      }
      .scale-row .btn:is(.spatial-focus, :focus-visible) {
        outline: 2px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: -2px !important;
      }
      /* Prevent any long badge/meta/heading/pill from causing horizontal page bleed at 160% text scale */
      .card-sub-meta,
      .rm-entry-title,
      .rm-entry-meta,
      .sidebar-menu-row-left,
      .sidebar-subpanel-title,
      .right-sidebar-header-title,
      .tv-elev-label,
      .detail-sticky-mini-title,
      .world-portal-name,
      .world-portal-sub,
      .ac-item-title,
      .ac-item-sub,
      .f-pill,
      .recent-chip,
      .page-counter-pill,
      .stream-raw-filename {
        min-width: 0;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      :is(.tp-status-ampel-item, .tp-onboard-step, .stream-row-main-col, .ac-item-left, .ac-item-text, .tp-kb-help-section, .person-spotlight-bio, .stream-row-drawer .stream-raw-filename-full) {
        min-width: 0;
        max-width: 100%;
        overflow-wrap: anywhere;
      }
      /* Responsive topbar breathing room at high menu/topbar scale on mid-width viewports */
      @media (max-width: 960px) {
        header#topUnifiedBar {
          gap: clamp(4px, calc(6px * var(--scale-topbar, 1)), 8px);
          padding-left: calc(10px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          padding-right: calc(10px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        }
        header#topUnifiedBar .brand-logo {
          padding: 0 8px;
        }
        header#topUnifiedBar .search-genre-trigger-btn {
          max-width: min(124px, 32%);
        }
      }
      /* Narrow mobile no-bleed & balanced control density across 65%–160% scale */
      @media (max-width: 600px) {
        header#topUnifiedBar {
          gap: 4px;
          padding-left: calc(6px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          padding-right: calc(6px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        }
        header#topUnifiedBar .btn {
          padding: 0 7px;
          min-width: 34px;
        }
        header#topUnifiedBar .media-mode-tab {
          padding: 0 7px;
          min-width: 32px;
        }
        header#topUnifiedBar .search-bar {
          min-width: 68px;
          gap: 0;
        }
        header#topUnifiedBar .search-genre-trigger-btn {
          padding: 0 6px;
          min-width: 28px;
        }
        header#topUnifiedBar .search-input-wrap input {
          padding-left: 6px;
          padding-right: 4px;
          font-size: clamp(12px, calc(12.5px * var(--scale-topbar, 1)), 14px);
        }
        header#topUnifiedBar .search-submit-btn {
          padding: 0 7px;
          min-width: 28px;
        }
        .ff-controls-grid > .btn,
        .sort-select,
        .mode-filter-select,
        .new-filter-select {
          min-height: clamp(36px, calc(34px * var(--scale-menu, 1)), 42px);
          font-size: clamp(12px, calc(12px * var(--scale-menu, 1)), 14.5px);
          padding-top: 4px;
          padding-bottom: 4px;
        }
        .sort-select,
        .mode-filter-select,
        .new-filter-select {
          padding-left: 10px;
          padding-right: 26px;
        }
      }
    </style>
    <!-- @TMA_STATIC_CSS_END -->
  </head>
  <body>
    <div id="tmaBootSplashscreen" onclick="dismissBootSplashscreen()" aria-label="TelePort startet">
      <div class="tp-portal-stage">
        <div class="tp-portal-glow" aria-hidden="true"></div>
        <svg class="tp-portal-svg" viewBox="0 0 84 84" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
          <circle cx="42" cy="42" r="35" stroke="rgba(255,255,255,0.08)" stroke-width="2.2"/>
          <circle class="tp-portal-ring-outer" cx="42" cy="42" r="35" stroke="#0ea5e9" stroke-width="3.2" stroke-linecap="round" stroke-dasharray="62 28 18 24"/>
          <circle class="tp-portal-ring-inner" cx="42" cy="42" r="23" stroke="#38bdf8" stroke-width="2" stroke-linecap="round" stroke-dasharray="36 20" stroke-opacity="0.78"/>
          <path class="tp-portal-core" d="M35.5 29.8L54.8 42L35.5 54.2V29.8Z" fill="#38bdf8"/>
        </svg>
      </div>
    </div>
    <header id="topUnifiedBar" class="search-bar-outer">
      <button class="btn" id="sidebarToggleBtn" onclick="toggleFilterSidebar()" title="Menü, Filter, FSK-Schutz, Zufall, Account, Design & Ansichtsgröße öffnen"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></span><span class="top-btn-label">Menü</span><span id="topSidebarFilterCountBadge" class="top-filter-count-badge" style="display:none">0</span><span id="topSidebarKidsDot" class="top-sidebar-kids-dot" aria-hidden="true"></span></button>
      <button type="button" class="btn" id="topBarBackBtn" onclick="closeDetailModal()" title="Zurück zur vorherigen Ansicht (Esc / B / ○)"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></span><span class="top-btn-label" id="topBarBackBtnLabel">Zurück</span></button>
      <span id="headerBrandLogo" class="brand-logo" tabindex="0" role="button" aria-label="TelePort – Zur Hauptseite" onclick="goHome()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();goHome();}" title="TelePort – Zur Hauptseite">
        <svg class="teleport-logo-svg" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
          <circle cx="14" cy="14" r="11.5" stroke="#0ea5e9" stroke-width="2.4" stroke-dasharray="18 5"/>
          <circle cx="14" cy="14" r="7.5" stroke="#38bdf8" stroke-width="1.4" stroke-opacity="0.72"/>
          <path d="M11.8 9.8L18.5 14L11.8 18.2V9.8Z" fill="#0ea5e9"/>
        </svg>
        <span class="brand-text-wrap">Tele<span class="teleport-accent">Port</span></span>
      </span>
      <div class="media-mode-switch-inline" id="mediaModeBanner">
        <button id="tabBtnMovies" class="media-mode-tab active-movie" tabindex="-1" aria-current="page" aria-disabled="true" onclick="switchType('m')" title="Filme (aktiv)">
          <span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/></svg></span><span class="top-btn-label">Filme</span>
        </button>
        <button id="tabBtnSeries" class="media-mode-tab" onclick="switchType('s')" title="Zu Serien wechseln">
          <span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/></svg></span><span class="top-btn-label">Serien</span>
        </button>
      </div>
      <div class="search-bar" onclick="if(typeof isCompactMobileSearchViewportClient==='function' && isCompactMobileSearchViewportClient() && !document.getElementById('topUnifiedBar')?.classList.contains('mobile-search-expanded')){expandMobileSearchBarClient();}">
        <button type="button" id="mobileSearchCollapseBtn" class="mobile-search-collapse-btn" onclick="collapseMobileSearchBarClient(event)" title="Suche einklappen" aria-label="Suche einklappen"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M12 19l-7-7 7-7"/></svg></button>
        <button type="button" id="searchGenreTriggerBtn" class="search-genre-trigger-btn" onclick="toggleSearchGenreDropdownOverlay(event)" title="Nach Genre filtern" aria-haspopup="listbox" aria-expanded="false">
          <span id="searchGenreTriggerIcon" class="search-genre-trigger-icon"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M7 12h10M10 18h4"/></svg></span>
          <span id="searchGenreTriggerLabel" class="search-genre-trigger-label">Alle Genres</span>
          <span class="search-genre-caret" aria-hidden="true"><svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.3" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6"/></svg></span>
          <span id="searchGenreQuickResetBtn" class="search-genre-quick-reset" role="button" tabindex="-1" onclick="resetTopGenreFilterQuickClient(event)" title="Genre-Filter zurücksetzen" aria-label="Genre-Filter zurücksetzen"><svg class="ui-ico" style="width:9.5px;height:9.5px;stroke-width:2.5" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></span>
        </button>
        <select id="searchGenreSelect" class="search-scope-select" style="display:none !important" aria-hidden="true" onchange="onSearchGenreSelectChange(this.value)" title="Nach Genre filtern">
          <option value="all">Alle Genres</option>
        </select>
        <div class="search-input-wrap">
          <input
            id="searchInput"
            type="text"
            inputmode="search"
            enterkeyhint="search"
            maxlength="120"
            placeholder="Film, Serie, Studio, Person oder (Jahr)..."
            autocomplete="off"
            autocorrect="off"
            autocapitalize="off"
            spellcheck="false"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="searchAutocompleteBox"
            aria-expanded="false"
            aria-label="Suche nach Film, Serie, Studio, Person oder Jahr"
            onfocus="onSearchInputFocus()"
            onblur="onSearchInputBlur()"
            oninput="onSearchInputLive(this.value)"
            onkeydown="onSearchInputKeyDownClient(event, this)"
          />
          <span id="tpSearchInstantHitCount" class="tp-search-hit-count" aria-live="polite" style="display:none"></span>
          <button type="button" id="searchClearBtn" class="search-clear-btn is-empty" onclick="clearSearchInput()" title="Suchfeld leeren" aria-label="Suchfeld leeren"><svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <button type="button" class="search-submit-btn" onclick="onSearchSubmitBtnClickClient()" title="Suche starten" aria-label="Suche starten"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
      </div>
      <button class="btn" id="navBtnWishlist" onclick="openUnifiedWishlistHubClient()" title="Synchronisierte Merkliste & Playlisten öffnen"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></span><span class="top-btn-label">Merkliste</span></button>
      <button type="button" id="heroHideBtn" class="hero-hide-btn hero-top-dock-hide-btn" onclick="onTopBarHeroToggleClickClient()" title="Hero-Slider ein- oder ausblenden"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg></span><span class="top-btn-label">Einklappen</span></button>
      <div id="topBarAdjNavGroup" class="detail-adj-nav">
        <button type="button" id="modalAdjPrevBtn" class="top-adj-nav-btn" onclick="navigateDetailModalAdjacent(-1)" title="Vorheriger Titel (L1 / LB)" aria-label="Vorheriger Titel"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>
        <button type="button" id="modalAdjNextBtn" class="top-adj-nav-btn" onclick="navigateDetailModalAdjacent(1)" title="Nächster Titel (R1 / RB)" aria-label="Nächster Titel"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>
      </div>
      <div id="searchGenreDropdownOverlay" class="search-genre-dropdown-overlay" role="listbox" aria-label="Genre wählen" onmousedown="event.preventDefault()"></div>
      <div id="searchAutocompleteBox" class="search-autocomplete-box" role="listbox" aria-label="Suchvorschläge" onmousedown="event.preventDefault()" onfocusout="onAutocompleteBoxFocusOutClient(event)"></div>
      <div id="tpTopLoadProgressBar" class="tp-top-load-progress" aria-hidden="true"></div>
    </header>
    <div id="catalogEdgeTriggerLeft" class="catalog-edge-trigger-left" onclick="cancelSideMenuHoverTimersClient();if(!state.sidebarOpen)toggleFilterSidebar()" onmouseenter="scheduleLeftEdgeHoverOpenClient()" onmouseleave="cancelLeftEdgeHoverOpenClient()" title="Menü-Übersicht öffnen" aria-label="Menü-Übersicht öffnen">
      <svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M6 3.25L10.75 8L6 12.75" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <div id="catalogEdgeTriggerRight" class="catalog-edge-trigger-right" onclick="cancelSideMenuHoverTimersClient();openRightMenuOverlayClient(true)" onmouseenter="scheduleRightEdgeHoverOpenClient()" onmouseleave="cancelRightEdgeHoverOpenClient()" title="Schnellmenü öffnen" aria-label="Schnellmenü öffnen">
      <svg viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true"><path d="M10 3.25L5.25 8L10 12.75" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>
    </div>
    <nav id="tvQuickJumpElevator" class="tv-quick-jump-elevator" aria-label="Schnellmenü & Sammlungen">
      <div class="sidebar-header right-sidebar-header">
        <button type="button" id="rightSidebarHeaderCloseBtn" class="btn close-slate tp-close-btn" onclick="closeRightMenuOverlayClient(event, true)" title="Schnellmenü schließen (Esc)" aria-label="Schnellmenü schließen"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        <span class="right-sidebar-header-title">
          <svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 6h16M4 12h16M4 18h16"/></svg>
          <span>Schnellmenü</span>
        </span>
      </div>
      <div class="sidebar-columns-wrap right-sidebar-columns-wrap">
        <div id="rightMenuSubPanel" class="tv-elevator-subpanel" aria-live="polite"></div>
        <div class="tv-elevator-main-col">
          <div class="sidebar-section right-sidebar-section">
            <div class="sidebar-section-title">
              <span>Navigation</span>
            </div>
            <div class="sidebar-menu-stack">
              <button type="button" id="tvElevBtnSearch" class="tv-elevator-btn" onclick="focusSearchWithoutScrollClient(event)" title="Suche aktivieren (ohne Hochscrollen)"><span class="tv-elev-btn-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg><span class="tv-elev-label">Suche</span></span></button>
              <button type="button" id="tvElevBtnBot" class="tv-elevator-btn" onclick="openPageJumpFromElevatorClient(event)" title="Seite direkt wählen"><span class="tv-elev-btn-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg><span class="tv-elev-label">Seite</span></span></button>
              <button type="button" id="tvElevBtnTop" class="tv-elevator-btn" onclick="scrollToTopFromElevatorClient(event)" title="Ganz nach oben scrollen"><span class="tv-elev-btn-left"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M5 12l7-7 7 7"/></svg><span class="tv-elev-label">Nach oben</span></span></button>
            </div>
          </div>
          <div class="sidebar-section right-sidebar-section">
            <div class="sidebar-section-title">
              <span>Sammlungen</span>
            </div>
            <div class="sidebar-menu-stack">
              <button type="button" id="tvElevBtnWishlist" class="tv-elevator-btn" data-rm-tab="wishlist" onclick="toggleRightMenuSubPanelClient('wishlist')" title="Merkliste direkt im rechten Menü öffnen, filtern & sortieren (Pfeil links)"><span class="tv-elev-btn-left"><span class="tv-elev-arrow" aria-hidden="true"><svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M7 1.5L1.5 5.5L7 9.5Z"/></svg></span><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg><span class="tv-elev-label">Merkliste</span></span><span id="tvElevBadgeWishlist" class="tv-elev-count-badge" style="display:none">0</span></button>
              <button type="button" id="tvElevBtnRecent" class="tv-elevator-btn" data-rm-tab="recent" onclick="toggleRightMenuSubPanelClient('recent')" title="Zuletzt gesehen direkt im rechten Menü öffnen, filtern & sortieren (Pfeil links)"><span class="tv-elev-btn-left"><span class="tv-elev-arrow" aria-hidden="true"><svg class="sb-dir-arrow" viewBox="0 0 9 11" aria-hidden="true"><path d="M7 1.5L1.5 5.5L7 9.5Z"/></svg></span><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg><span class="tv-elev-label">Zuletzt</span></span><span id="tvElevBadgeRecent" class="tv-elev-count-badge" style="display:none">0</span></button>
            </div>
          </div>
        </div>
      </div>
    </nav>
    <div id="elevatorBackdrop" class="elevator-backdrop" onclick="closeRightMenuOverlayClient(event, true)" aria-hidden="true"></div>

    <!-- Linke 2-Spalten Ambilight-Glas Sidebar (Links: Einzeilige Kategorien | Rechts: Dynamisches Optionen-Panel) -->
    <div id="sidebarBackdrop" class="sidebar-backdrop" onclick="closeFilterSidebar()"></div>
    <aside id="filterSidebarDrawer" class="sidebar-drawer" aria-label="Filter & Einstellungen Sidebar">
      <div class="sidebar-header">
        <div style="display:flex;align-items:center;gap:8px;min-width:0">
          <span id="sidebarBrandLogo" class="brand-logo" tabindex="0" role="button" aria-label="TelePort – Zur Hauptseite" onclick="closeFilterSidebar();goHome()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();closeFilterSidebar();goHome();}" title="Zur Hauptseite (Startseite öffnen)">
            <svg class="teleport-logo-svg" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
              <circle cx="14" cy="14" r="11.5" stroke="#0ea5e9" stroke-width="2.4" stroke-dasharray="18 5"/>
              <circle cx="14" cy="14" r="7.5" stroke="#38bdf8" stroke-width="1.4" stroke-opacity="0.72"/>
              <path d="M11.8 9.8L18.5 14L11.8 18.2V9.8Z" fill="#0ea5e9"/>
            </svg>
            <span>Tele<span class="teleport-accent">Port</span></span>
          </span>
          <span id="tpHeaderVipBadge" class="tp-header-vip-badge" style="display:none" title="VIP-Zugang aktiv">★ VIP</span>
        </div>
        <div style="display:flex;align-items:center;gap:8px">
          <button id="sidebarHeaderResetBtn" class="btn danger" style="padding:4px 9px;font-size:11px;display:none" onclick="setDirectFilter('reset_all','','neutral')" title="Alle aktiven Filter zurücksetzen"><svg class="ui-ico ui-ico-sm" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/></svg>Reset</button>
          <button type="button" id="sidebarHeaderCloseBtn" class="btn close-slate tp-close-btn" onclick="closeFilterSidebar()" title="Menü schließen (Esc)" aria-label="Menü schließen"><svg class="ui-ico tp-close-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
      </div>
      <div class="sidebar-columns-wrap">
        <div id="sidebarDrawerBody" class="sidebar-body"></div>
        <div id="sidebarRightSubPanel" class="sidebar-right-subpanel" aria-live="polite"></div>
      </div>
    </aside>

    <div id="busyOverlayBar">
      <div class="spinner"></div>
      <span id="busyOverlayText">Lade passende Titel…</span>
    </div>

    <div id="hudToast"></div>
    <div id="liveZoomBadgeEl" aria-live="polite">Zoom: 100%</div>
    <div id="controllerHudBar" aria-hidden="true"></div>
    <div id="catalogFocusInfoBar" class="catalog-focus-info-bar" aria-live="polite"></div>
    <div id="antiSpamHudMount" style="position:fixed;bottom:calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));right:calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));left:calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));max-width:480px;margin-left:auto;z-index:1550;pointer-events:none;display:none"></div>
    <div id="modalHoldNavIndicator" class="modal-hold-nav-indicator">
      <span id="modalHoldNavText">Halten zum Weiterblättern…</span>
      <div class="modal-hold-nav-track"><div id="modalHoldNavBar" class="modal-hold-nav-bar"></div></div>
    </div>
    <div id="customDialogRoot"></div>

    <div id="tpStatusAmpelBannerMount" class="tp-status-ampel-banner-mount" aria-live="polite"></div>
    <div id="appRoot"><div class="section" data-initial-skeleton="1" aria-busy="true"><div class="tp-skeleton-status-row"><div class="spinner" aria-hidden="true"></div><span>Katalog wird geladen…</span></div><div class="carousel"><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div></div></div></div>
    <div id="modalRoot"></div>
    <div id="lightboxRoot"></div>

    <script>
      window.__TELEPORT_BOOTED__ = false;
      window.__renderTeleportDiagError = function(title, detail) {
        var root = document.getElementById("appRoot");
        if (!root) return;
        if (window.__TELEPORT_BOOTED__ && !root.querySelector('[data-initial-skeleton="1"]')) return;
        while (root.firstChild) root.removeChild(root.firstChild);
        var box = document.createElement("div");
        box.className = "section";
        box.style.cssText = "max-width:680px;margin:28px auto;background:var(--surface,#13151a);border:1px solid rgba(225,29,72,0.48);border-radius:12px;padding:18px;box-shadow:0 12px 32px rgba(0,0,0,0.55)";
        var hdr = document.createElement("div");
        hdr.style.cssText = "display:flex;align-items:center;gap:10px;font-size:16px;font-weight:800;color:#fda4af;margin-bottom:8px";
        hdr.textContent = String(title || "Diagnose-Fehler");
        var sub = document.createElement("div");
        sub.style.cssText = "font-size:12.5px;color:var(--muted,#9ca3af);line-height:1.5;margin-bottom:10px";
        sub.textContent = "Beim Initialisieren der Mini-App ist ein Fehler aufgetreten:";
        var pre = document.createElement("pre");
        pre.style.cssText = "background:var(--bg,#0b0c0f);border:1px solid var(--border-subtle,rgba(255,255,255,0.09));padding:10px;border-radius:8px;font-size:11.5px;color:#fbbf24;overflow-x:auto;white-space:pre-wrap;margin-bottom:12px";
        pre.textContent = String(detail || "Unbekannter Script-/Ladefehler");
        var actions = document.createElement("div");
        actions.style.cssText = "display:flex;gap:8px;flex-wrap:wrap";
        var reloadBtn = document.createElement("button");
        reloadBtn.type = "button";
        reloadBtn.className = "btn blue";
        reloadBtn.textContent = "Mini-App neu laden";
        reloadBtn.addEventListener("click", function() { location.reload(); });
        actions.appendChild(reloadBtn);
        box.appendChild(hdr);
        box.appendChild(sub);
        box.appendChild(pre);
        box.appendChild(actions);
        root.appendChild(box);
      };
      window.addEventListener("error", function(ev) {
        var msg = (ev && ev.message ? ev.message : "Script Error") + (ev && ev.lineno ? " (Zeile " + ev.lineno + (ev.colno ? ":" + ev.colno : "") + ")" : "");
        window.__renderTeleportDiagError("Diagnose: Script- oder Ladefehler erkannt", msg);
      });
      window.addEventListener("unhandledrejection", function(ev) {
        var reason = ev && ev.reason ? (ev.reason.stack || ev.reason.message || String(ev.reason)) : "Unhandled Promise Rejection";
        if (!window.__TELEPORT_BOOTED__) {
          window.__renderTeleportDiagError("Diagnose: Start-Promise fehlgeschlagen", reason);
        }
      });
    </script>
