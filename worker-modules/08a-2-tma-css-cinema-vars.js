      /* Klare Fokus-Markierung für Pfeiltasten, Fire TV / Android TV Fernbedienung, Gamepad & Maus-Hover (Textlinks & .card-Rahmen ausgenommen):
         WICHTIG: outline-offset: -2px + inset Box-Shadow + kein horizontales scale(), damit die linken & rechten Ränder
         in Scrollboxen (Suchvorschläge, Sidebar, Genre-Grid, Cast-Slider, Katalog) NIEMALS überstehen oder abgeschnitten werden! */
      .spatial-focus:where(:not(.card, #searchInput, .search-scope-select, .expandable-desc-box, .detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre, .cinema-pause-center-btn, .cinema-overlay-btn, .hero-btn-play, #heroBtnTrailer, .detail-btn-play-white, #detailTrailerBtn, #detailPrimaryPlayBtn, #heroCinemaPlayBtn, #detailCinemaPlayBtn, .card-hover-play-btn, .btn.blue, .btn.red, .btn.primary, .btn.active, .page-jump-btn.primary, .page-jump-btn.active, .media-mode-tab.active-movie, .media-mode-tab.active-series)),
      :is(.brand-logo, .ff-tab-btn, .f-pill, .sort-chip, .df-btn, .search-clear-btn):focus-visible,
      .btn:focus-visible:where(:not(.blue, .red, .primary, .active)),
      .media-mode-tab:focus-visible:where(:not(.active-movie, .active-series)) {
        outline: 2px solid var(--tp-focus-ring, var(--accent-primary)) !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 1px var(--tp-ring-soft, rgba(56, 189, 248, 0.34)), 0 4px 14px rgba(0, 0, 0, 0.48) !important;
        transform: none;
        z-index: 25;
      }

      /* Ruhige, präzise Unterstreichung für klickbare Textlinks (Jahr, Genres, Studios, Regie, Land, FSK) */
      .detail-meta-link,
      .detail-meta-studio,
      .hero-meta-year,
      .hero-meta-genre {
        position: relative;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        text-decoration: none !important;
        outline: none !important;
        box-shadow: none !important;
        transition: color 0.16s ease;
      }
      :is(.detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre)::after {
        content: "";
        position: absolute;
        left: 0;
        right: 0;
        bottom: -2px;
        height: 1.5px;
        border-radius: 1px;
        background: currentColor;
        transform: scaleX(0);
        transform-origin: left center;
        transition: transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
        pointer-events: none;
      }
      :is(.detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre):is(.spatial-focus, :focus-visible) {
        color: #38bdf8 !important;
        text-shadow: none;
        outline: none !important;
        box-shadow: none !important;
      }
      @media (hover: hover) {
        :is(.detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre):hover {
          color: var(--tp-hover-accent, #38bdf8) !important;
          text-shadow: none;
          outline: none !important;
          box-shadow: none !important;
        }
      }
      :is(.detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre):is(.spatial-focus, :focus-visible)::after {
        transform: scaleX(1);
      }
      @media (hover: hover) {
        :is(.detail-meta-link, .detail-meta-studio, .hero-meta-year, .hero-meta-genre):hover::after {
          transform: scaleX(1);
        }
      }

      /* Tastatur-/Controller-Modus aktiv: Mauszeiger ausblenden & ALLE konkurrierenden Maus-Hover-Effekte sofort abschalten */
      body.kb-nav-active,
      body.kb-nav-active * {
        cursor: none !important;
      }

      header {
        --top-bar-h: clamp(36px, calc(38px * var(--scale-topbar, 1)), 48px);
        position: sticky;
        top: 0;
        z-index: 60;
        width: 100%;
        max-width: 100%;
        box-sizing: border-box;
        background: rgba(11, 12, 15, 0.90);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        padding: calc(8px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 8px calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        border-bottom: 0;
        box-shadow: inset 0 -1px 0 rgba(255, 255, 255, 0.08), 0 6px 20px rgba(0, 0, 0, 0.36);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: clamp(5px, calc(8px * var(--scale-topbar, 1)), 12px);
        flex-wrap: nowrap;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: background 0.24s ease, box-shadow 0.24s ease;
      }
      body.tg-fullscreen-active {
        padding-bottom: var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px));
      }
      header .top-btn-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
        flex-shrink: 0;
      }
      header .top-btn-label,
      header .brand-text-wrap {
        display: inline;
        white-space: nowrap;
      }
      body.modal-open-pause-hero header#topUnifiedBar {
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 125;
      }
      header #topBarBackBtn,
      header #topBarAdjNavGroup {
        display: none !important;
      }
      body.modal-open-pause-hero header #sidebarToggleBtn,
      body.modal-open-pause-hero header #heroHideBtn {
        display: none !important;
      }
      body.modal-open-pause-hero header #topBarBackBtn {
        display: inline-flex !important;
      }
      /* Telegram nativer BackButton aktiv: doppelte eigene Zurück-Buttons ausblenden */
      body.tg-native-back-active header #topBarBackBtn,
      body.tg-native-back-active #sidebarBackToolBtn {
        display: none !important;
      }
      body.modal-open-pause-hero header #topBarAdjNavGroup {
        display: inline-flex !important;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      header #sidebarToggleBtn,
      header #topBarBackBtn,
      header #navBtnWishlist,
      header .top-adj-nav-btn {
        height: var(--top-bar-h) !important;
        min-height: var(--top-bar-h) !important;
        max-height: var(--top-bar-h) !important;
        padding: 0 clamp(8px, calc(11px * var(--scale-topbar, 1)), 15px) !important;
        margin: 0 !important;
        box-sizing: border-box !important;
        display: inline-flex;
        align-items: center !important;
        justify-content: center !important;
        gap: clamp(4px, calc(6px * var(--scale-topbar, 1)), 8px) !important;
        flex-shrink: 0;
        white-space: nowrap;
        font-size: var(--tp-fs-topbar, clamp(11px, calc(12px * var(--scale-topbar, 1)), 15.5px)) !important;
        font-weight: 700 !important;
        letter-spacing: -0.005em;
        color: #f3f4f6;
        background: rgba(255, 255, 255, 0.06);
        background-clip: padding-box;
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 9px;
        box-shadow: none;
        cursor: pointer;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease, transform 0.14s ease, box-shadow 0.2s ease, background 0.2s ease, color 0.16s ease;
      }
      header .top-adj-nav-btn {
        padding: 0 10px !important;
        min-width: var(--top-bar-h);
      }
      header .top-adj-nav-btn:disabled {
        opacity: 0.35;
        pointer-events: none;
      }
      @media (hover: hover) {
        body.kb-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap,
        body.touch-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap {
          border-color: rgba(255, 255, 255, 0.09);
          transform: none;
          box-shadow: 0 6px 18px rgba(0, 0, 0, 0.42);
        }
        body[data-theme="light"].kb-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap,
        body[data-theme="light"].touch-nav-active .card:hover:not(.spatial-focus) .card-poster-wrap {
          border-color: rgba(15, 23, 42, 0.14);
          transform: none;
          box-shadow: 0 5px 15px rgba(15, 23, 42, 0.11);
        }
        body.kb-nav-active .card.card-saved:hover:not(.spatial-focus) .card-poster-wrap,
        body.touch-nav-active .card.card-saved:hover:not(.spatial-focus) .card-poster-wrap {
          border-color: rgba(16, 185, 129, 0.52);
        }
        header #sidebarToggleBtn:hover,
        header #topBarBackBtn:hover,
        header #navBtnWishlist:hover,
        header .top-adj-nav-btn:hover {
          background: rgba(255, 255, 255, 0.12);
          border-color: rgba(255, 255, 255, 0.22);
        }
      }
      body[data-theme="light"] :is(header #sidebarToggleBtn, header #topBarBackBtn, header #navBtnWishlist),
      body[data-theme="light"] header .top-adj-nav-btn {
        color: #111418;
        background: #f2f4f7;
        border-color: #d4d8e0;
        box-shadow: none;
      }
      @media (hover: hover) {
        body[data-theme="light"] :is(header #sidebarToggleBtn, header #topBarBackBtn, header #navBtnWishlist):hover,
      body[data-theme="light"] header .top-adj-nav-btn:hover {
          color: #111418;
          background: #e6e9ef;
          border-color: #9ca3af;
          box-shadow: none;
        }
      }
      body[data-theme="light"] :is(header #sidebarToggleBtn, header #topBarBackBtn, header #navBtnWishlist).spatial-focus,
      body[data-theme="light"] header .top-adj-nav-btn.spatial-focus {
        color: #0f172a;
        background: #e0f2fe;
        border-color: #0284c7;
        outline: 2px solid #0284c7;
        outline-offset: -2px;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.24);
      }
      .brand-logo {
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        color: #f3f4f6;
        font-weight: 800;
        font-size: clamp(13px, calc(15px * var(--scale-topbar, 1)), 19px);
        letter-spacing: -0.2px;
        cursor: pointer;
        user-select: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: clamp(4px, calc(6px * var(--scale-topbar, 1)), 8px);
        padding: 0 clamp(8px, calc(10px * var(--scale-topbar, 1)), 14px);
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.06);
        background-clip: padding-box;
        border: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: transform 0.12s, border-color 0.2s, background 0.2s, box-shadow 0.2s;
        flex-shrink: 0;
      }
      .brand-logo.spatial-focus,
      .brand-logo:focus-visible {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.22);
      }
      @media (hover: hover) {
        .brand-logo:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
        }
      }
      .brand-logo:active { transform: scale(0.96); }
      .teleport-logo-svg {
        width: 19px;
        height: 19px;
        flex-shrink: 0;
        filter: none;
      }
      .teleport-accent {
        color: #38bdf8;
      }
      .btn {
        background: rgba(255,255,255,0.06);
        color: #f3f4f6;
        border: 1px solid rgba(255,255,255,0.10);
        border-radius: 8px;
        padding: clamp(4px, calc(6px * var(--scale-menu)), 9px) clamp(8px, calc(10px * var(--scale-menu)), 14px);
        font-size: clamp(10px, calc(11.5px * var(--scale-menu)), 16px);
        font-weight: 600;
        cursor: pointer;
        text-decoration: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease, box-shadow 0.15s ease;
      }
      @media (hover: hover) {
        .btn:hover { background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13)); border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62)); color: var(--tp-hover-text, #ffffff); }
      }
      .btn:active { transform: scale(0.97); }
      .btn.red { background: #0284c7; border-color: #0284c7; color: #ffffff; box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24); }
      @media (hover: hover) {
        .btn.red:hover { background: #0369a1; border-color: #0ea5e9; color: #ffffff; }
      }
      .btn.danger { background: rgba(225, 29, 72, 0.16); border-color: rgba(244, 63, 94, 0.48); color: #fda4af; font-weight: 700; }
      @media (hover: hover) {
        .btn.danger:hover { background: #e11d48; border-color: #fb7185; color: #ffffff; box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30); }
      }
      .btn.blue { background: rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.34); color: #e0f2fe; }
      @media (hover: hover) {
        .btn.blue:hover { background: rgba(14, 165, 233, 0.24); border-color: #38bdf8; color: #fff; }
      }
      .btn.green { background: rgba(16, 185, 129, 0.16); border-color: rgba(16, 185, 129, 0.42); color: #d1fae5; }
      @media (hover: hover) {
        .btn.green:hover { background: rgba(16, 185, 129, 0.28); border-color: #34d399; color: #fff; }
      }
      .btn.purple { background: rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.34); color: #e0f2fe; border-radius: 8px; padding: calc(6px * var(--scale-menu)) calc(11px * var(--scale-menu)); }
      @media (hover: hover) {
        .btn.purple:hover { background: rgba(14, 165, 233, 0.24); border-color: #38bdf8; color: #fff; }
      }
      .btn.amber { background: rgba(245, 158, 11, 0.15); border-color: rgba(251, 191, 36, 0.38); color: #fef3c7; font-weight: 700; }
      @media (hover: hover) {
        .btn.amber:hover { background: rgba(245, 158, 11, 0.25); border-color: #fbbf24; color: #fff; }
      }
      .btn.close-slate { background: rgba(255, 255, 255, 0.07); border-color: rgba(255, 255, 255, 0.14); color: #cbd5e1; font-weight: 700; }
      .btn.close-slate:focus-visible { background: rgba(255, 255, 255, 0.15); border-color: rgba(255, 255, 255, 0.28); color: #ffffff; }
      @media (hover: hover) {
        .btn.close-slate:hover { background: rgba(255, 255, 255, 0.15); border-color: rgba(255, 255, 255, 0.28); color: #ffffff; }
      }
      /* Einheitlicher Schließen-Button für alle Modals, Overlays, Sidebars & Ansichten */
      .btn.close-slate.tp-close-btn {
        width: 34px;
        height: 34px;
        min-width: 34px;
        min-height: 34px;
        padding: 0;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        line-height: 1;
        gap: 0;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.12s ease;
      }
      .btn.close-slate.tp-close-btn:active {
        transform: scale(0.94);
      }
      .btn.close-slate.tp-close-btn .ui-ico,
      .btn.close-slate.tp-close-btn .tp-close-ico {
        width: 16px;
        height: 16px;
        display: block;
        flex-shrink: 0;
        stroke: currentColor;
        fill: none;
        stroke-width: 2.2;
        stroke-linecap: round;
        stroke-linejoin: round;
      }
      .btn.close-slate.tp-close-btn.is-compact {
        width: 30px;
        height: 30px;
        min-width: 30px;
        min-height: 30px;
        border-radius: 8px;
      }
      .btn.close-slate.tp-close-btn.is-compact .ui-ico,
      .btn.close-slate.tp-close-btn.is-compact .tp-close-ico {
        width: 15px;
        height: 15px;
      }
      .btn.close-slate.tp-close-btn.is-glass {
        background: rgba(15, 23, 42, 0.72);
        border-color: rgba(255, 255, 255, 0.24);
        color: #f8fafc;
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
      }
      .btn.close-slate.tp-close-btn.is-glass:focus-visible {
        background: rgba(15, 23, 42, 0.92);
        border-color: rgba(255, 255, 255, 0.42);
        color: #ffffff;
      }
      @media (hover: hover) {
        .btn.close-slate.tp-close-btn.is-glass:hover {
          background: rgba(15, 23, 42, 0.92);
          border-color: rgba(255, 255, 255, 0.42);
          color: #ffffff;
        }
      }
      body[data-device="tv"] .btn.close-slate.tp-close-btn:not(.is-compact) {
        width: 38px;
        height: 38px;
        min-width: 38px;
        min-height: 38px;
        border-radius: 11px;
      }
      /* Einheitliche Ansichts- & Sub-Box-Header mit konsistenten Abständen */
      .tp-view-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px 14px;
        flex-wrap: wrap;
        padding: 2px 0 12px;
        margin: 0 0 14px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
      }
      .tp-view-header-title {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        font-size: clamp(13px, calc(15.5px * var(--scale-text)), 20px);
        font-weight: 800;
        letter-spacing: -0.012em;
        color: var(--text, #f3f4f6);
      }
      .tp-view-header-actions {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-left: auto;
      }
      .tp-subbox-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-bottom: 8px;
        margin-bottom: 10px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.08));
      }
      .btn.active { background: #f3f4f6; color: #0b0c0f; border-color: #f3f4f6; font-weight: 800; }

      /* Linke 2-Spalten Kino-Sidebar (Links: Einzeilige Übersicht | Rechts: Dynamisches Optionen-Panel) */
      .sidebar-backdrop {
        position: fixed;
        inset: 0;
        z-index: 140;
        background: rgba(0, 0, 0, 0.64);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .sidebar-backdrop.open {
        opacity: 1;
        pointer-events: auto;
      }
      .sidebar-drawer {
        position: fixed;
        top: 0;
        left: 0;
        bottom: 0;
        width: min(calc(370px * var(--scale-menu)), 94vw);
        z-index: 145;
        padding: var(--tg-safe-top, env(safe-area-inset-top, 0px)) 0 var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)) var(--tg-safe-left, env(safe-area-inset-left, 0px));
        box-sizing: border-box;
        background: rgba(17, 19, 24, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border-right: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: 20px 0 56px rgba(0, 0, 0, 0.72);
        transform: translateX(-104%);
        transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), width 0.24s cubic-bezier(0.22, 1, 0.36, 1);
        display: flex;
        flex-direction: column;
        overflow: hidden;
        contain: layout style;
      }
      .sidebar-drawer.open {
        transform: translateX(0);
      }
      .sidebar-drawer.has-subpanel {
        width: min(calc(760px * var(--scale-menu)), 96vw);
      }
      .sidebar-header {
        padding: 12px 14px;
        min-height: 58px;
        box-sizing: border-box;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        background: rgba(255, 255, 255, 0.02);
        flex-shrink: 0;
      }
      .sidebar-columns-wrap {
        flex: 1;
        min-height: 0;
        display: flex;
        flex-direction: row;
        align-items: stretch;
        overflow: hidden;
        position: relative;
      }
      .sidebar-body {
        width: min(calc(370px * var(--scale-menu)), 94vw);
        max-width: 100%;
        flex: 0 0 auto;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 12px 13px 28px;
        scroll-padding-top: 16px;
        scroll-padding-bottom: 24px;
        display: flex;
        flex-direction: column;
        gap: 10px;
        contain: layout style;
        transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), padding 0.22s ease, background-color 0.2s ease, opacity 0.2s ease;
      }
      .sidebar-drawer.has-subpanel .sidebar-body {
        width: min(calc(198px * var(--scale-menu)), 30vw);
        padding: 10px 8px 24px;
        gap: 8px;
        background: rgba(8, 10, 14, 0.88);
        border-right: 1px solid rgba(255, 255, 255, 0.08);
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-section {
        padding: 7px 6px;
        background: rgba(255, 255, 255, 0.02);
        border-color: rgba(255, 255, 255, 0.05);
        border-radius: 10px;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-section-title {
        font-size: clamp(9px, calc(9.5px * var(--scale-text)), 12px);
        opacity: 0.58;
        margin-bottom: 5px;
        padding: 0 3px;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-nav-grid {
        grid-template-columns: 1fr;
        gap: 4px;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-section .btn {
        min-height: clamp(32px, calc(33px * var(--scale-menu)), 42px);
        padding: clamp(4.5px, calc(5.5px * var(--scale-menu)), 8px) clamp(7px, calc(8px * var(--scale-menu)), 11px);
        font-size: clamp(10px, calc(11px * var(--scale-menu)), 13.5px);
        border-radius: 8px;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        opacity: 0.68;
        transition: opacity 0.16s ease, background-color 0.16s ease, border-color 0.16s ease;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-account-cta,
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-profile-cta {
        display: none;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row {
        min-height: clamp(32px, calc(33px * var(--scale-menu)), 42px);
        padding: clamp(4.5px, calc(5.5px * var(--scale-menu)), 8px) clamp(7px, calc(8px * var(--scale-menu)), 11px);
        font-size: clamp(10px, calc(11px * var(--scale-menu)), 13.5px);
        border-radius: 8px;
        opacity: 0.66;
        transition: opacity 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
      }
      .sidebar-drawer.has-subpanel .sidebar-body #sidebarRandomBtn,
      .sidebar-drawer.has-subpanel .sidebar-body #sidebarFranchisesBtn {
        height: clamp(30px, calc(31px * var(--scale-menu)), 40px);
        min-height: clamp(30px, calc(31px * var(--scale-menu)), 40px);
        font-size: clamp(9.5px, calc(10.5px * var(--scale-menu)), 13px);
        opacity: 0.64;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row:not(.active):not(.has-inc) .sidebar-menu-row-right {
        display: none;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active .sidebar-menu-row-right {
        font-size: clamp(9px, calc(10px * var(--scale-text)), 12px);
        gap: 3px;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.has-inc:not(.active) .sidebar-menu-row-right {
        font-size: 9.5px;
        opacity: 0.85;
      }
      .sidebar-drawer.has-subpanel .sidebar-body .sidebar-menu-row.active {
        opacity: 1;
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.42);
        color: #ffffff;
        box-shadow: inset 3px 0 0 #38bdf8;
      }
      .sidebar-drawer.has-subpanel .sidebar-body:is(:hover, :focus-within) .sidebar-menu-row:not(.active),
      .sidebar-drawer.has-subpanel .sidebar-body:is(:hover, :focus-within) .sidebar-section .btn,
      .sidebar-drawer.has-subpanel .sidebar-body:is(:hover, :focus-within) #sidebarRandomBtn,
      .sidebar-drawer.has-subpanel .sidebar-body:is(:hover, :focus-within) #sidebarFranchisesBtn {
        opacity: 0.95;
      }
      .sidebar-right-subpanel {
        flex: 1 1 auto;
        min-width: 0;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 14px calc(18px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 28px 18px;
        display: none;
        flex-direction: column;
        gap: 12px;
        background: #10131a;
        box-shadow: -12px 0 28px rgba(0, 0, 0, 0.28);
        contain: layout style;
        animation: sidebarSubFadeIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .sidebar-drawer.has-subpanel .sidebar-right-subpanel {
        display: flex;
      }
      @keyframes sidebarSubFadeIn {
        from { opacity: 0; transform: translateX(10px); }
        to { opacity: 1; transform: translateX(0); }
      }
      .sidebar-section {
        background: rgba(255, 255, 255, 0.03);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 11px;
        padding: 10px 11px;
        box-shadow: none;
      }
      .sidebar-nav-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(min(100%, calc(122px * var(--scale-menu))), 1fr));
        gap: 6px;
      }
      .sidebar-section .btn {
        height: auto;
        min-height: var(--tp-ctrl-h, clamp(32px, calc(34px * var(--scale-menu)), 46px));
        white-space: normal;
        word-break: break-word;
        overflow-wrap: anywhere;
        text-align: left;
        justify-content: flex-start;
        line-height: 1.25;
        font-size: var(--tp-fs-menu, clamp(11px, calc(12px * var(--scale-menu)), 16px));
        padding: clamp(5px, calc(6.5px * var(--scale-menu)), 10px) clamp(8px, calc(10px * var(--scale-menu)), 14px);
      }
      #sidebarRandomBtn,
      #sidebarFranchisesBtn {
        height: var(--tp-ctrl-h, clamp(32px, calc(34px * var(--scale-menu)), 46px));
        min-height: var(--tp-ctrl-h, clamp(32px, calc(34px * var(--scale-menu)), 46px));
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        gap: 5px;
        padding: 0 clamp(7px, calc(8px * var(--scale-menu)), 12px);
        font-size: var(--tp-fs-menu-sm, clamp(10.5px, calc(11.5px * var(--scale-menu)), 15px));
        background-clip: padding-box;
      }
      .sidebar-menu-stack {
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .sidebar-menu-row {
        width: 100%;
        min-height: clamp(36px, calc(38px * var(--scale-menu)), 48px);
        background: rgba(255, 255, 255, 0.05);
        background-clip: padding-box;
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 9px;
        color: #f1f5f9;
        padding: clamp(6px, calc(7px * var(--scale-menu)), 10px) clamp(9px, calc(11px * var(--scale-menu)), 15px);
        font-size: var(--tp-fs-menu, clamp(11px, calc(12px * var(--scale-menu)), 16px));
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
      }
      .sidebar-menu-row.spatial-focus {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.55);
        color: #ffffff;
      }
      @media (hover: hover) {
        .sidebar-menu-row:hover {
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(56, 189, 248, 0.55);
          color: #ffffff;
        }
      }
      .sidebar-menu-row.active {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.30);
        color: #ffffff;
        box-shadow: none;
      }
      .sidebar-menu-row.has-inc {
        border-color: var(--inc-border);
        background: var(--inc-bg);
      }
      .sidebar-menu-row-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .sidebar-menu-row-right {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
        max-width: 44%;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        font-size: clamp(9.5px, calc(11px * var(--scale-text)), 13.5px);
        color: #7dd3fc;
        font-weight: 800;
      }
      .sb-dir-arrow {
        width: clamp(7px, calc(8.5px * var(--scale-text)), 11px);
        height: clamp(9px, calc(10.5px * var(--scale-text)), 13px);
        min-width: 7px;
        min-height: 9px;
        display: inline-block;
        vertical-align: middle;
        flex-shrink: 0;
        fill: currentColor;
        stroke: none;
      }
      .sidebar-subpanel-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.12);
        flex-wrap: wrap;
      }
      .sidebar-subpanel-title {
        font-size: clamp(12px, calc(13px * var(--scale-text)), 17px);
        font-weight: 900;
        color: #f8fafc;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        max-width: 100%;
      }
      .sidebar-sub-divider {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(148, 163, 184, 0.16);
      }
      .sidebar-account-btn.is-auth {
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(16, 185, 129, 0.42);
        color: #6ee7b7;
      }
      @media (hover: hover) {
        .sidebar-account-btn.is-auth:hover {
          background: rgba(16, 185, 129, 0.24);
          border-color: #34d399;
          color: #ecfdf5;
        }
      }
      .sidebar-account-btn.is-guest {
        background: rgba(14, 165, 233, 0.14);
        border-color: rgba(56, 189, 248, 0.4);
        color: #bae6fd;
      }
      @media (hover: hover) {
        .sidebar-account-btn.is-guest:hover {
          background: rgba(14, 165, 233, 0.24);
          border-color: #38bdf8;
          color: #f0f9ff;
        }
      }
      .sidebar-account-btn .sidebar-account-cta {
        color: var(--muted);
        font-size: clamp(9.5px, calc(10.5px * var(--scale-text)), 13.5px);
        font-weight: 700;
        flex-shrink: 0;
      }
      .sidebar-profile-btn {
        min-height: clamp(34px, calc(34px * var(--scale-menu)), 46px);
        align-items: center;
        gap: 7px;
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      @media (pointer: coarse) {
        body[data-device="mobile"] .sidebar-section .btn,
        body[data-device="mobile"] .sidebar-profile-btn,
        body[data-device="mobile"] .sidebar-menu-row,
        body[data-device="mobile"] .tv-elevator-btn,
        body[data-device="mobile"] .rm-filter-toggle-btn,
        body[data-device="mobile"] .rm-az-toggle-btn {
          min-height: 44px;
        }
        body[data-device="mobile"] .rm-entry-play-btn,
        body[data-device="mobile"] .rm-entry-del-btn,
        body[data-device="mobile"] .rm-entry-pl-btn {
          width: 36px;
          height: 36px;
          min-width: 36px;
          min-height: 36px;
        }
      }
      .sidebar-profile-btn.is-kids {
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.22), rgba(14, 165, 233, 0.18));
        border-color: rgba(52, 211, 153, 0.56);
        color: #a7f3d0;
      }
      .sidebar-profile-btn.is-kids.spatial-focus {
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.30), rgba(14, 165, 233, 0.26));
        border-color: #34d399;
        color: #ecfdf5;
      }
      @media (hover: hover) {
        .sidebar-profile-btn.is-kids:hover {
          background: linear-gradient(135deg, rgba(16, 185, 129, 0.30), rgba(14, 165, 233, 0.26));
          border-color: #34d399;
          color: #ecfdf5;
        }
      }
      .sidebar-profile-btn.has-pin {
        background: rgba(14, 165, 233, 0.10);
        border-color: rgba(56, 189, 248, 0.38);
        color: #e0f2fe;
      }
      .sidebar-profile-btn.has-pin.spatial-focus {
        background: rgba(14, 165, 233, 0.18);
        border-color: #38bdf8;
        color: #f0f9ff;
      }
      @media (hover: hover) {
        .sidebar-profile-btn.has-pin:hover {
          background: rgba(14, 165, 233, 0.18);
          border-color: #38bdf8;
          color: #f0f9ff;
        }
      }
      .sidebar-profile-btn.is-standard {
        background: rgba(255, 255, 255, 0.05);
        border-color: rgba(255, 255, 255, 0.12);
        color: #e2e8f0;
      }
      .sidebar-profile-btn.is-standard.spatial-focus {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.52);
        color: #ffffff;
      }
      @media (hover: hover) {
        .sidebar-profile-btn.is-standard:hover {
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(56, 189, 248, 0.52);
          color: #ffffff;
        }
      }
      .sidebar-profile-btn .sidebar-profile-cta {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
        padding: 1px 6px;
        border-radius: 999px;
        font-size: clamp(9.5px, calc(10px * var(--scale-text)), 13px);
        line-height: 1.25;
        font-weight: 700;
        background: rgba(255, 255, 255, 0.08);
        color: var(--muted);
      }
      .sidebar-profile-btn.is-kids .sidebar-profile-cta {
        background: rgba(16, 185, 129, 0.26);
        color: #a7f3d0;
      }
      .sidebar-profile-btn.has-pin .sidebar-profile-cta {
        background: rgba(56, 189, 248, 0.18);
        color: #7dd3fc;
      }
      .sidebar-fsk-guard-card {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 11px;
        border-radius: 10px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.10);
      }
      .sidebar-fsk-guard-card.is-kids {
        background: linear-gradient(135deg, rgba(16, 185, 129, 0.16), rgba(14, 165, 233, 0.12));
        border-color: rgba(52, 211, 153, 0.48);
      }
      .sidebar-fsk-guard-title {
        display: flex;
        align-items: center;
        gap: 6px;
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 15px);
        font-weight: 800;
        color: #f1f5f9;
        overflow-wrap: anywhere;
      }
      .sidebar-fsk-guard-card.is-kids .sidebar-fsk-guard-title {
        color: #a7f3d0;
      }
      .sidebar-fsk-guard-desc {
        font-size: clamp(10px, calc(10.5px * var(--scale-text)), 13.5px);
        color: var(--muted);
        line-height: 1.4;
        overflow-wrap: anywhere;
      }
      .sidebar-section-title {
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 15px);
        font-weight: 800;
        color: #e2e8f0;
        margin-bottom: 7px;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        flex-wrap: wrap;
      }
      .sidebar-collapse-btn {
        width: 100%;
        background: transparent;
        border: 0;
        color: #e2e8f0;
        padding: 4px 2px;
        font-size: clamp(11px, calc(12px * var(--scale-menu)), 15.5px);
        font-weight: 800;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        border-radius: 6px;
        transition: color 0.14s, background 0.14s;
      }
      .scale-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        padding: 6px 0;
        border-bottom: 1px solid rgba(148, 163, 184, 0.14);
        flex-wrap: wrap;
      }
      .scale-row:last-child {
        border-bottom: 0;
      }
      .scale-label {
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 15px);
        color: #e2e8f0;
        font-weight: 700;
      }
      .scale-opts {
        display: inline-flex;
        gap: 4px;
        flex-wrap: wrap;
      }
      .scale-opts .btn {
        padding: clamp(4px, calc(4px * var(--scale-menu)), 7px) clamp(7px, calc(8px * var(--scale-menu)), 12px);
        font-size: clamp(10px, calc(11px * var(--scale-menu)), 14px);
        min-height: 0;
        justify-content: center;
        text-align: center;
      }

      /* Schwebender Ladehinweis (position: fixed -> 0px Layout-Shift, ruhige Hauptseiten-Farben) */
      #busyOverlayBar {
        position: fixed;
        top: calc(var(--sticky-header-height, 54px) + 8px);
        left: 50%;
        transform: translateX(-50%) translateY(-6px);
        z-index: 120;
        display: inline-flex;
        opacity: 0;
        pointer-events: none;
        background: rgba(19, 21, 26, 0.94);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: var(--text, #f3f4f6);
        padding: 6px 14px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.28);
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 15px);
        font-weight: 600;
        letter-spacing: 0.005em;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.45);
        transition: opacity 0.2s cubic-bezier(0.22, 1, 0.36, 1), transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
        max-width: 90vw;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      body[data-theme="light"] #busyOverlayBar {
        background: rgba(255, 255, 255, 0.96);
        color: #111418;
        border-color: rgba(2, 132, 199, 0.34);
        box-shadow: 0 8px 22px rgba(17, 20, 24, 0.12);
      }
      body[data-theme="cyberpunk"] #busyOverlayBar {
        background: rgba(10, 7, 22, 0.96);
        color: #eef6ff;
        border-color: rgba(0, 229, 255, 0.42);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.64);
      }
      body[data-device="tv"] #busyOverlayBar {
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        box-shadow: none;
      }
      #busyOverlayBar.visible {
        opacity: 1;
        transform: translateX(-50%) translateY(0);
      }
      .spinner {
        width: 13px;
        height: 13px;
        border: 2px solid rgba(56, 189, 248, 0.24);
        border-top-color: var(--accent-primary, #38bdf8);
        border-radius: 50%;
        animation: spin 0.72s linear infinite;
        flex-shrink: 0;
      }
      body[data-theme="light"] .spinner {
        border-color: rgba(2, 132, 199, 0.20);
        border-top-color: #0284c7;
      }
      @keyframes spin { to { transform: rotate(360deg); } }
      @keyframes tpTopLoadSweep {
        0% { transform: translateX(-100%) scaleX(0.35); }
        50% { transform: translateX(15%) scaleX(0.65); }
        100% { transform: translateX(120%) scaleX(0.35); }
      }
      .tp-top-load-progress {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
        background: transparent;
        transition: opacity 0.22s ease;
        z-index: 65;
      }
      .tp-top-load-progress::after {
        content: "";
        position: absolute;
        inset: 0;
        width: 55%;
        background: linear-gradient(90deg, transparent 0%, var(--tp-focus-ring, #38bdf8) 50%, transparent 100%);
        transform: translateX(-100%);
        will-change: transform;
      }
      body.tp-is-loading .tp-top-load-progress {
        opacity: 1;
      }
      body.tp-is-loading .tp-top-load-progress::after {
        animation: tpTopLoadSweep 1.35s cubic-bezier(0.4, 0, 0.2, 1) infinite;
      }
      @media (prefers-reduced-motion: reduce) {
        body.tp-is-loading .tp-top-load-progress::after {
          animation: none;
          width: 100%;
          transform: none;
          opacity: 0.75;
        }
      }
      #appRoot {
        min-height: calc(100vh - var(--sticky-header-height, 54px));
        min-height: calc(100svh - var(--sticky-header-height, 54px));
        contain: layout style;
      }
      .results-busy {
        opacity: 0.62;
        transition: opacity 0.2s ease;
      }

      /* Kompakter Film / Serien Umschalter direkt in der einzeiligen Top-Leiste (exakt 38px/36px hoch) */
      .media-mode-switch-inline {
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        flex-shrink: 0;
        background: rgba(255, 255, 255, 0.06);
        padding: 3px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease;
      }
      .media-mode-tab {
        height: calc(var(--top-bar-h, 38px) - 8px);
        padding: 0 clamp(8px, calc(11px * var(--scale-topbar, 1)), 15px);
        box-sizing: border-box;
        border-radius: 6px;
        border: 1px solid transparent;
        background: transparent;
        background-clip: padding-box;
        color: #cbd5e1;
        font-size: clamp(10.5px, calc(11.5px * var(--scale-topbar, 1)), 15px);
        font-weight: 700;
        letter-spacing: -0.005em;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: clamp(4px, calc(6px * var(--scale-topbar, 1)), 8px);
        white-space: nowrap;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      @media (hover: hover) {
        .sidebar-collapse-btn:hover {
          color: #fff;
          background: rgba(14, 165, 233, 0.12);
        }
        .media-mode-tab:not(:disabled):not(.active-movie):not(.active-series):hover {
          color: #fff;
          background: rgba(255,255,255,0.10);
        }
        body[data-theme="light"] .media-mode-tab:not(:disabled):not(.active-movie):not(.active-series):hover {
          color: #111418;
          background: rgba(17, 20, 24, 0.07);
        }
      }
      .media-mode-tab.active-movie,
      .media-mode-tab.active-series {
        background: #f3f4f6;
        color: #0b0c0f;
        border-color: #f3f4f6;
        box-shadow: 0 1px 3px rgba(0, 0, 0, 0.24);
      }
      @media (hover: hover) {
        .media-mode-tab.active-movie:hover,
        .media-mode-tab.active-series:hover {
          background: #ffffff;
          color: #0b0c0f;
          border-color: #ffffff;
        }
      }
      .media-mode-tab:disabled {
        cursor: default !important;
        opacity: 1 !important;
      }
      .hero-top-dock-hide-btn {
        display: none !important;
        flex-shrink: 0;
        white-space: nowrap;
      }
      body.tp-has-hero-curtain .hero-top-dock-hide-btn {
        display: inline-flex !important;
      }
      .search-bar {
        flex: 1 1 160px;
        min-width: 72px;
        max-width: 100%;
        overflow: hidden;
        height: var(--top-bar-h, 38px);
        min-height: var(--top-bar-h, 38px);
        max-height: var(--top-bar-h, 38px);
        box-sizing: border-box;
        display: flex;
        gap: 0;
        align-items: center;
        flex-wrap: nowrap;
        background: rgba(255, 255, 255, 0.06);
        background-clip: padding-box;
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 10px;
        padding: 0 3px;
        box-shadow: none;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: border-color 0.2s ease, box-shadow 0.2s ease, background 0.2s ease;
      }
      body[data-theme="light"] .search-bar {
        background: #ffffff;
        border-color: #d4d8e0;
        box-shadow: 0 1px 3px rgba(17, 20, 24, 0.04);
      }
      header:has(.search-bar:focus-within),
      header.mobile-search-expanded {
        z-index: 82;
      }
      .search-bar:focus-within,
      .search-bar.is-search-focused {
        border-color: rgba(56, 189, 248, 0.85) !important;
        background: rgba(19, 21, 26, 0.96);
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.24), 0 6px 20px rgba(0, 0, 0, 0.45) !important;
      }
      body[data-theme="light"] :is(.search-bar:focus-within, .search-bar.is-search-focused) {
        background: #ffffff;
        border-color: #0284c7 !important;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.20), 0 4px 14px rgba(17, 20, 24, 0.08) !important;
      }
      .search-bar.search-focus-pulse {
        animation: none;
      }
      .search-bar.is-pulling-random {
        transition: none !important;
        border-color: rgba(56, 189, 248, 0.72) !important;
      }
      .search-bar.is-pulling-random.is-armed {
        border-color: #38bdf8 !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.38), 0 8px 22px rgba(0, 0, 0, 0.46) !important;
      }
      .search-bar.is-spring-back {
        transition: transform 0.42s cubic-bezier(0.22, 1.18, 0.36, 1), border-color 0.24s ease, box-shadow 0.24s ease !important;
      }
      #appRoot.is-random-rubber-dragging,
      #modalRoot .modal.is-random-rubber-dragging {
        transition: none !important;
        will-change: transform;
      }
      #appRoot.is-random-rubber-spring,
      #modalRoot .modal.is-random-rubber-spring {
        transition: transform 0.44s cubic-bezier(0.22, 1.18, 0.36, 1) !important;
      }
      .tp-random-pull-stage {
        position: fixed;
        top: var(--pull-top-offset, var(--sticky-header-height, 54px));
        left: 0;
        right: 0;
        height: var(--pull-stage-h, 0px);
        z-index: 55;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0 14px;
        overflow: hidden;
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        background: linear-gradient(180deg, #0b0c0f 0%, #13151a 100%);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        box-shadow: inset 0 -18px 28px -18px rgba(0, 0, 0, 0.72);
        transition: none;
        will-change: height, opacity;
      }
      body:is(.modal-open-pause-hero, .tp-modal-open) .tp-random-pull-stage {
        z-index: 112;
      }
      .tp-random-pull-stage::before {
        content: "";
        position: absolute;
        inset: 0;
        background: radial-gradient(62% 110% at 50% 100%, rgba(56, 189, 248, 0.22), transparent 72%);
        opacity: 0;
        transition: opacity 0.22s ease;
        pointer-events: none;
      }
      .tp-random-pull-stage.is-visible {
        opacity: 1;
        visibility: visible;
      }
      .tp-random-pull-stage.is-spring-back {
        transition: height 0.44s cubic-bezier(0.22, 1.18, 0.36, 1), opacity 0.30s ease, visibility 0.30s ease !important;
      }
      .tp-random-pull-stage.is-armed::before {
        opacity: 1;
      }
      .tp-random-pull-stage.is-armed {
        border-bottom-color: rgba(56, 189, 248, 0.48);
      }
      .tp-random-pull-card {
        position: relative;
        z-index: 2;
        display: flex;
        align-items: center;
        gap: 13px;
        width: 100%;
        max-width: 500px;
        padding: 10px 14px;
        border-radius: 14px;
        background: var(--card, #1a1d24);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.44);
        transform: translate3d(0, var(--pull-card-y, -10px), 0) scale(var(--pull-card-scale, 0.94));
        opacity: var(--pull-card-opacity, 0);
        transition: border-color 0.18s ease, box-shadow 0.18s ease, background 0.18s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-card {
        border-color: rgba(56, 189, 248, 0.85);
        background: rgba(26, 29, 36, 0.98);
        box-shadow: 0 0 0 1.5px rgba(56, 189, 248, 0.32), 0 14px 32px rgba(0, 0, 0, 0.56);
      }
      .tp-random-pull-ring-wrap {
        position: relative;
        width: 42px;
        height: 42px;
        flex-shrink: 0;
        display: grid;
        place-items: center;
      }
      .tp-random-pull-ring-svg {
        width: 42px;
        height: 42px;
        transform: rotate(-90deg);
      }
      .tp-random-pull-ring-bg {
        fill: none;
        stroke: rgba(255, 255, 255, 0.10);
        stroke-width: 3;
      }
      .tp-random-pull-ring-fg {
        fill: none;
        stroke: #38bdf8;
        stroke-width: 3;
        stroke-linecap: round;
        stroke-dasharray: 106.81;
        stroke-dashoffset: 106.81;
        transition: stroke 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-ring-fg {
        stroke: #7dd3fc;
        filter: drop-shadow(0 0 6px rgba(56, 189, 248, 0.72));
      }
      .tp-random-pull-dice {
        position: absolute;
        inset: 0;
        display: grid;
        place-items: center;
        color: var(--text, #f3f4f6);
        transition: color 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-dice {
        color: #7dd3fc;
      }
      .tp-random-pull-copy {
        min-width: 0;
        flex: 1 1 auto;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .tp-random-pull-title {
        font-size: clamp(12px, calc(13.5px * var(--scale-text)), 17px);
        font-weight: 700;
        color: var(--text, #f3f4f6);
        line-height: 1.25;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-title {
        color: #7dd3fc;
      }
      .tp-random-pull-sub {
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 14px);
        font-weight: 500;
        color: var(--muted, #9ca3af);
        line-height: 1.3;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-random-pull-badge {
        flex-shrink: 0;
        min-width: 52px;
        max-width: 112px;
        text-align: center;
        padding: 4px 9px;
        border-radius: 999px;
        font-size: clamp(10px, calc(11px * var(--scale-text)), 13.5px);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.10);
        color: var(--muted, #9ca3af);
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      .tp-random-pull-stage.is-armed .tp-random-pull-badge {
        background: rgba(56, 189, 248, 0.18);
        border-color: rgba(56, 189, 248, 0.72);
        color: #7dd3fc;
      }
      .tp-random-pull-edge {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: 2px;
        background: linear-gradient(90deg, transparent 0%, #38bdf8 50%, transparent 100%);
        transform: scaleX(var(--pull-edge-scale, 0));
        transform-origin: center;
        opacity: 0.9;
      }
      body[data-theme="light"] .search-bar.is-pulling-random.is-armed {
        border-color: #0284c7 !important;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.28), 0 6px 18px rgba(17, 20, 24, 0.12) !important;
      }
      body[data-theme="light"] .tp-random-pull-stage {
        background: linear-gradient(180deg, #f3f5f8 0%, #e7ecf2 100%);
        border-bottom-color: rgba(17, 20, 24, 0.10);
        box-shadow: inset 0 -16px 24px -18px rgba(17, 20, 24, 0.18);
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed {
        border-bottom-color: rgba(2, 132, 199, 0.42);
      }
      body[data-theme="light"] .tp-random-pull-stage::before {
        background: radial-gradient(62% 110% at 50% 100%, rgba(2, 132, 199, 0.14), transparent 72%);
      }
      body[data-theme="light"] .tp-random-pull-card {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 8px 22px rgba(17, 20, 24, 0.10);
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-card {
        background: #ffffff;
        border-color: #0284c7;
        box-shadow: 0 0 0 1.5px rgba(2, 132, 199, 0.25), 0 10px 24px rgba(17, 20, 24, 0.14);
      }
      body[data-theme="light"] .tp-random-pull-ring-bg {
        stroke: rgba(17, 20, 24, 0.10);
      }
      body[data-theme="light"] .tp-random-pull-ring-fg {
        stroke: #0284c7;
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-ring-fg {
        stroke: #0369a1;
        filter: none;
      }
      body[data-theme="light"] :is(.tp-random-pull-dice, .tp-random-pull-title) {
        color: #111418;
      }
      body[data-theme="light"] .tp-random-pull-sub {
        color: #475569;
      }
      body[data-theme="light"] :is(.tp-random-pull-stage.is-armed .tp-random-pull-title, .tp-random-pull-stage.is-armed .tp-random-pull-dice, .tp-random-pull-stage.is-armed .tp-random-pull-badge) {
        color: #0369a1;
      }
      body[data-theme="light"] .tp-random-pull-badge {
        background: rgba(17, 20, 24, 0.05);
        border-color: rgba(17, 20, 24, 0.12);
        color: #334155;
      }
      body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-badge {
        background: rgba(2, 132, 199, 0.12);
        border-color: #0284c7;
        color: #0369a1;
      }
      body[data-theme="light"] .tp-random-pull-edge {
        background: linear-gradient(90deg, transparent 0%, #0284c7 50%, transparent 100%);
      }
      body[data-theme="cyberpunk"] .search-bar.is-pulling-random.is-armed {
        border-color: #00d8f0 !important;
        box-shadow: 0 0 0 2px rgba(0, 216, 240, 0.36), 0 8px 22px rgba(0, 0, 0, 0.56) !important;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage {
        background: linear-gradient(180deg, #090612 0%, #100b21 100%);
        border-bottom-color: rgba(0, 216, 240, 0.24);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage::before {
        background: radial-gradient(62% 110% at 50% 100%, rgba(0, 216, 240, 0.22), transparent 72%);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage.is-armed {
        border-bottom-color: rgba(0, 216, 240, 0.62);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-card {
        background: rgba(16, 11, 33, 0.96);
        border-color: rgba(0, 216, 240, 0.28);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage.is-armed .tp-random-pull-card {
        background: rgba(20, 12, 42, 0.98);
        border-color: #00d8f0;
        box-shadow: 0 0 0 1.5px rgba(0, 216, 240, 0.36), 0 14px 30px rgba(0, 0, 0, 0.62);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-ring-bg {
        stroke: rgba(0, 216, 240, 0.16);
      }
      body[data-theme="cyberpunk"] .tp-random-pull-ring-fg {
        stroke: #00d8f0;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage.is-armed .tp-random-pull-ring-fg {
        stroke: #67f5ff;
        filter: drop-shadow(0 0 6px rgba(0, 216, 240, 0.72));
      }
      body[data-theme="cyberpunk"] .tp-random-pull-sub {
        color: #b8aed6;
      }
      body[data-theme="cyberpunk"] :is(.tp-random-pull-stage.is-armed .tp-random-pull-title, .tp-random-pull-stage.is-armed .tp-random-pull-dice) {
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-badge {
        background: rgba(0, 216, 240, 0.10);
        border-color: rgba(0, 216, 240, 0.28);
        color: #c7d2fe;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-stage.is-armed .tp-random-pull-badge {
        background: rgba(0, 216, 240, 0.20);
        border-color: rgba(0, 216, 240, 0.76);
        color: #93f4ff;
      }
      body[data-theme="cyberpunk"] .tp-random-pull-edge {
        background: linear-gradient(90deg, transparent 0%, #00d8f0 38%, #ff2d95 62%, transparent 100%);
      }
      body[data-device="tv"] :is(.tp-random-pull-stage, .tp-random-pull-card, .tp-random-pull-stage.is-armed .tp-random-pull-card) {
        box-shadow: none !important;
      }
      body[data-device="tv"] .tp-random-pull-stage.is-armed .tp-random-pull-ring-fg {
        filter: none !important;
      }
      @media (max-width: 520px) {
        .tp-random-pull-stage {
          padding: 0 10px;
        }
        .tp-random-pull-card {
          gap: 10px;
          padding: 8px 10px;
        }
        .tp-random-pull-ring-wrap,
        .tp-random-pull-ring-svg {
          width: 36px;
          height: 36px;
        }
        .tp-random-pull-badge {
          min-width: 44px;
          padding: 3px 7px;
        }
      }
      #searchInput {
        caret-color: #38bdf8;
      }
      #searchInput:focus:not(:focus-visible),
      .search-scope-select:focus:not(:focus-visible),
      .search-genre-trigger-btn:focus:not(:focus-visible) {
        outline: none !important;
        box-shadow: none !important;
        transform: none !important;
      }
      #searchInput.spatial-focus,
      #searchInput:focus-visible,
      .search-input-wrap.has-spatial-input-focus {
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 2px #38bdf8 !important;
        background: rgba(14, 165, 233, 0.16) !important;
        border-radius: 7px !important;
        transform: none !important;
      }
      .search-bar.has-spatial-input-focus,
      .search-bar:has(#searchInput:is(.spatial-focus, :focus-visible)) {
        border-color: #38bdf8 !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.45), 0 4px 16px rgba(0, 0, 0, 0.48) !important;
      }
      :is(.search-scope-select, .search-genre-trigger-btn, .mobile-search-collapse-btn):is(.spatial-focus, :focus-visible) {
        outline: 2px solid var(--accent-primary) !important;
        outline-offset: -2px !important;
        border-radius: 7px !important;
        background-color: rgba(14, 165, 233, 0.22) !important;
        box-shadow: inset 0 0 0 2px var(--accent-primary) !important;
        transform: none !important;
      }
      .mobile-search-collapse-btn {
        display: none;
        height: calc(var(--top-bar-h, 38px) - 6px);
        width: 30px;
        min-width: 30px;
        box-sizing: border-box;
        border: 0;
        border-right: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 7px 0 0 7px;
        background: rgba(255, 255, 255, 0.05);
        color: #f3f4f6;
        font-size: 14px;
        font-weight: 800;
        cursor: pointer;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        padding: 0;
        transition: background 0.15s ease, color 0.15s ease;
      }
      /* Maßgeschneiderter Genre-Trigger-Button in der Suchleiste (ersetzt das abgeschnittene native Select) */
      .search-genre-trigger-btn {
        height: calc(var(--top-bar-h, 38px) - 6px);
        box-sizing: border-box;
        background-color: rgba(255, 255, 255, 0.05);
        border: 0;
        border-right: 1px solid rgba(255, 255, 255, 0.12);
        color: #f3f4f6;
        border-radius: 7px 0 0 7px;
        padding: 0 clamp(7px, calc(9px * var(--scale-topbar, 1)), 12px);
        font-size: clamp(10.5px, calc(11.5px * var(--scale-topbar, 1)), 14.5px);
        font-weight: 700;
        cursor: pointer;
        max-width: min(168px, 34%);
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        white-space: nowrap;
        overflow: hidden;
        transition: background-color 0.16s ease, color 0.16s ease, border-color 0.16s ease;
      }
      .search-genre-trigger-btn.is-open {
        background-color: rgba(255, 255, 255, 0.12);
        color: #ffffff;
      }
      @media (hover: hover) {
        .mobile-search-collapse-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.13));
          color: var(--tp-hover-text, #ffffff);
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.62));
        }
        .search-genre-trigger-btn:hover {
          background-color: var(--tp-hover-bg, rgba(56, 189, 248, 0.13));
          color: var(--tp-hover-text, #ffffff);
          border-right-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.62));
        }
        .search-genre-trigger-btn:hover .search-genre-caret,
        .search-genre-trigger-btn:hover .search-genre-trigger-icon {
          color: var(--tp-hover-accent, #7dd3fc);
          opacity: 1;
        }
      }
      .search-genre-trigger-btn.has-active-genre {
        background: var(--tp-hover-bg, rgba(56, 189, 248, 0.16));
        color: var(--tp-hover-text, #e0f2fe);
        border-right-color: var(--tp-hover-border, rgba(56, 189, 248, 0.55));
        box-shadow: inset 0 0 0 1px var(--tp-hover-border, rgba(56, 189, 248, 0.42));
      }
      .search-genre-trigger-icon {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
        flex-shrink: 0;
        opacity: 0.9;
        transition: color 0.16s ease, opacity 0.16s ease;
      }
      .search-genre-trigger-label {
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .search-genre-caret {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        line-height: 1;
        opacity: 0.88;
        flex-shrink: 0;
        transition: transform 0.18s ease, color 0.16s ease, opacity 0.16s ease;
      }
      .search-genre-trigger-btn.is-open .search-genre-caret {
        transform: rotate(180deg);
        color: var(--tp-hover-accent, #7dd3fc);
        opacity: 1;
      }
      .search-genre-trigger-btn.has-active-genre .search-genre-caret {
        display: none;
      }
      .search-genre-quick-reset {
        display: none;
        align-items: center;
        justify-content: center;
        width: 16px;
        height: 16px;
        margin-left: 2px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.55);
        border: 1px solid rgba(255, 255, 255, 0.32);
        color: #f8fafc;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
        transition: background 0.15s ease, transform 0.15s ease, border-color 0.15s ease;
      }
      .top-filter-count-badge {
        display: none;
        align-items: center;
        justify-content: center;
        min-width: 16px;
        height: 16px;
        padding: 0 4px;
        margin-left: 3px;
        border-radius: 999px;
        background: #0284c7;
        border: 0;
        color: #ffffff;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        box-shadow: none;
      }
      #sidebarToggleBtn {
        position: relative;
      }
      #sidebarToggleBtn.has-active-filters {
        border-color: rgba(56, 189, 248, 0.65) !important;
        box-shadow: none;
      }
      #sidebarToggleBtn.is-kids-profile {
        border-color: rgba(52, 211, 153, 0.72) !important;
      }
      .top-sidebar-kids-dot {
        display: none;
        position: absolute;
        top: -2px;
        left: -2px;
        width: 9px;
        height: 9px;
        border-radius: 999px;
        background: #10b981;
        border: 1.5px solid #0b0c0f;
        box-shadow: 0 0 6px rgba(16, 185, 129, 0.85);
        pointer-events: none;
      }
      #sidebarToggleBtn.is-kids-profile .top-sidebar-kids-dot {
        display: block;
      }
      .ff-quick-reset-btn {
        background: rgba(239, 68, 68, 0.14) !important;
        border-color: rgba(248, 113, 113, 0.45) !important;
        color: #fecaca !important;
        font-weight: 800 !important;
      }
      .ff-quick-reset-btn.spatial-focus {
        background: rgba(239, 68, 68, 0.28) !important;
        border-color: #fca5a5 !important;
        color: #ffffff !important;
      }
      .card-vip-added-line {
        margin-top: 2px;
        font-size: clamp(9.5px, calc(10.5px * var(--scale-text)), 13.5px);
        font-weight: 600;
        line-height: 1.25;
        color: #7dd3fc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
      }
      .hero-meta-vip-added {
        color: #7dd3fc;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
      }
      /* Schmale abgerundete Laschen an den Seiten der Cover-Übersicht (Links: Menü-Übersicht | Rechts: Schnellmenü) */
      .catalog-edge-trigger-left,
      .catalog-edge-trigger-right {
        position: fixed;
        top: 50%;
        transform: translate3d(0, -50%, 0);
        width: 26px;
        height: 92px;
        z-index: 75;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 0;
        color: rgba(229, 231, 235, 0.72);
        background: rgba(19, 21, 26, 0.80);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.42);
        opacity: 0;
        transition:
          width 0.22s cubic-bezier(0.22, 1, 0.36, 1),
          opacity 0.42s cubic-bezier(0.22, 1, 0.36, 1),
          color 0.22s ease,
          border-color 0.22s ease,
          box-shadow 0.22s ease,
          background 0.22s ease;
      }
      .catalog-edge-trigger-left.is-edge-hint-visible,
      .catalog-edge-trigger-right.is-edge-hint-visible {
        opacity: 0.82;
      }
      .catalog-edge-trigger-left {
        left: 0;
        border-left: none;
        border-radius: 0 14px 14px 0;
      }
      .catalog-edge-trigger-right {
        right: 0;
        border-right: none;
        border-radius: 14px 0 0 14px;
      }
      .catalog-edge-trigger-left svg,
      .catalog-edge-trigger-right svg {
        width: 14px;
        height: 14px;
        flex-shrink: 0;
        transition: transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      /* Dezentes Feedback beim Enter-/OK-Gedrückthalten auf einem Cover (Merkliste / Controller-Trailer) */
      .card.is-enter-holding .card-poster-wrap {
        border-color: #10b981 !important;
        box-shadow: 0 0 0 2.5px #10b981, 0 0 24px rgba(16, 185, 129, 0.48) !important;
        transform: translateY(-2px) scale(0.975) !important;
        transition: transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease !important;
      }
      /* Horizontale Browser-Zurück/Vorwärts-Swipe-Geste auf Laptop-Trackpads & Touchscreens zuverlässig unterbinden */
      html,
      body {
        overscroll-behavior-x: none;
      }
      /* Hintergrund-Scroll-Sperre sobald ein Seitenmenü (Links oder Rechts) aktiv/geöffnet ist (ohne !important) */
      html.tp-scroll-locked,
      html.tp-scroll-locked body,
      body.tp-left-sidebar-open,
      body.tp-right-menu-open,
      body.tp-left-sidebar-open .modal-backdrop,
      body.tp-right-menu-open .modal-backdrop {
        overflow: hidden;
        overscroll-behavior: none;
      }
      .sidebar-body,
      .sidebar-right-subpanel,
      .tv-elevator-main-col,
      .tv-elevator-subpanel,
      .rm-entries-scroll {
        overscroll-behavior: contain;
      }
      .tv-quick-jump-elevator {
        position: fixed;
        top: 0;
        right: 0;
        bottom: 0;
        width: min(calc(300px * var(--scale-menu)), 94vw);
        z-index: 90;
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 0;
        padding: var(--tg-safe-top, env(safe-area-inset-top, 0px)) var(--tg-safe-right, env(safe-area-inset-right, 0px)) var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)) 0;
        box-sizing: border-box;
        border-radius: 0;
        background: rgba(17, 19, 24, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: none;
        border-left: 1px solid rgba(255, 255, 255, 0.10);
        box-shadow: -20px 0 56px rgba(0, 0, 0, 0.72);
        transform: translateX(104%);
        opacity: 1;
        pointer-events: none;
        overflow: hidden;
        contain: layout style;
        transition: transform 0.26s cubic-bezier(0.22, 1, 0.36, 1), width 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tv-quick-jump-elevator.has-subpanel {
        width: min(calc(760px * var(--scale-menu)), 96vw);
      }
      .right-sidebar-header-title {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: clamp(12.5px, calc(13.5px * var(--scale-text)), 17.5px);
        font-weight: 800;
        color: #f8fafc;
        letter-spacing: -0.01em;
        min-width: 0;
        max-width: 100%;
      }
      .right-sidebar-columns-wrap {
        justify-content: flex-end;
      }
      .tv-elevator-main-col {
        width: min(calc(300px * var(--scale-menu)), 94vw);
        max-width: 100%;
        flex: 0 0 auto;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 12px 13px 28px;
        scroll-padding-top: 16px;
        scroll-padding-bottom: 24px;
        display: flex;
        flex-direction: column;
        justify-content: flex-start;
        gap: 10px;
        contain: layout style;
        transition: width 0.24s cubic-bezier(0.22, 1, 0.36, 1), padding 0.22s ease, background-color 0.2s ease, opacity 0.2s ease;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col {
        width: min(calc(176px * var(--scale-menu)), 27vw);
        padding: 10px 8px 24px;
        gap: 8px;
        background: rgba(8, 10, 14, 0.88);
        border-left: 1px solid rgba(255, 255, 255, 0.08);
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .sidebar-section {
        padding: 7px 6px;
        background: rgba(255, 255, 255, 0.02);
        border-color: rgba(255, 255, 255, 0.05);
        border-radius: 10px;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .sidebar-section-title {
        font-size: clamp(9px, calc(9.5px * var(--scale-text)), 12px);
        opacity: 0.58;
        margin-bottom: 5px;
        padding: 0 3px;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn {
        min-height: clamp(32px, calc(34px * var(--scale-menu)), 42px);
        padding: clamp(4.5px, calc(5.5px * var(--scale-menu)), 8px) clamp(7px, calc(8px * var(--scale-menu)), 11px);
        font-size: clamp(10px, calc(11px * var(--scale-menu)), 13.5px);
        border-radius: 8px;
        opacity: 0.66;
        transition: opacity 0.16s ease, background-color 0.16s ease, border-color 0.16s ease, box-shadow 0.16s ease;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col .tv-elevator-btn.active-tab {
        opacity: 1;
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.44);
        color: #ffffff;
        box-shadow: inset -3px 0 0 #38bdf8;
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-main-col:is(:hover, :focus-within) .tv-elevator-btn:not(.active-tab) {
        opacity: 0.94;
      }
      .tv-elevator-subpanel {
        display: none;
        flex: 1 1 auto;
        width: auto;
        min-width: 0;
        flex-direction: column;
        gap: 10px;
        padding: 14px 16px 20px calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        overflow: hidden;
        background: #10131a;
        box-shadow: 12px 0 28px rgba(0, 0, 0, 0.28);
        contain: layout style;
        animation: rightSidebarSubFadeIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .tv-quick-jump-elevator.has-subpanel .tv-elevator-subpanel {
        display: flex;
      }
      @keyframes rightSidebarSubFadeIn {
        from { opacity: 0; transform: translateX(-10px); }
        to { opacity: 1; transform: translateX(0); }
      }
      .rm-quiet-count {
        font-size: clamp(10.5px, calc(11.5px * var(--scale-text)), 14.5px);
        font-weight: 700;
        color: var(--muted);
        font-variant-numeric: tabular-nums;
        padding-left: 2px;
      }
      .rm-subpanel-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: nowrap;
        flex-shrink: 0;
      }
      .rm-subpanel-actions > .btn {
        height: 30px;
        padding: 0 10px;
        border-radius: 9px;
        font-size: var(--tp-fs-xs, clamp(10.5px, calc(11px * var(--scale-text)), 14.5px));
        white-space: nowrap;
        background-clip: padding-box;
      }
      .rm-compact-toolbar {
        display: grid;
        grid-template-columns: minmax(0, 1fr) minmax(min(100%, 126px), 0.62fr) auto;
        gap: 6px;
        align-items: center;
        flex-shrink: 0;
      }
      .rm-filter-toggle-btn {
        height: 34px;
        min-height: 34px;
        padding: 0 10px !important;
        border-radius: 10px !important;
        font-size: var(--tp-fs-xs, clamp(10.5px, calc(11.5px * var(--scale-text)), 15px)) !important;
        font-weight: 700 !important;
        white-space: nowrap;
        flex-shrink: 0;
        gap: 5px;
        background-clip: padding-box;
      }
      .rm-filter-toggle-btn.is-active,
      .rm-filter-toggle-btn.is-open {
        background: rgba(56, 189, 248, 0.16) !important;
        border-color: rgba(56, 189, 248, 0.56) !important;
        color: #e0f2fe !important;
      }
      body[data-theme="light"] .rm-filter-toggle-btn.is-active,
      body[data-theme="light"] .rm-filter-toggle-btn.is-open {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
      }
      .rm-advanced-filters-drawer {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 10px 11px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.08);
        flex-shrink: 0;
        animation: rmDrawerSlideIn 0.16s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes rmDrawerSlideIn {
        from { opacity: 0; transform: translateY(-4px); }
        to { opacity: 1; transform: translateY(0); }
      }
      .rm-filter-panel {
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 9px 10px;
        border-radius: 11px;
        background: rgba(255, 255, 255, 0.03);
        border: 1px solid rgba(255, 255, 255, 0.09);
        flex-shrink: 0;
      }
      .rm-filter-search-row {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto;
        gap: 6px;
        align-items: center;
      }
      .rm-search-wrap {
        position: relative;
        display: flex;
        align-items: center;
        min-width: 0;
      }
      .rm-search-ico {
        position: absolute;
        left: 9px;
        width: 13px;
        height: 13px;
        color: var(--muted);
        pointer-events: none;
        flex-shrink: 0;
      }
      .rm-search-wrap .rm-ctrl-input {
        width: 100%;
        padding-left: 28px;
        padding-right: 26px;
      }
      .rm-filter-grid-2 {
        display: grid;
        grid-template-columns: minmax(0, 1.38fr) minmax(0, 0.82fr);
        gap: 6px;
        align-items: center;
      }
      .rm-filter-grid-3 {
        display: grid;
        grid-template-columns: minmax(0, 0.84fr) minmax(0, 1.24fr) minmax(0, 0.92fr);
        gap: 6px;
        align-items: center;
      }
      .rm-rating-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-top: 2px;
      }
      .rm-rating-label {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: clamp(10px, calc(11px * var(--scale-text)), 14px);
        font-weight: 700;
        color: var(--muted);
        white-space: nowrap;
        flex-shrink: 0;
      }
      .rm-rating-star {
        color: #fbbf24;
        font-size: 12px;
        line-height: 1;
      }
      .rm-rating-inputs {
        display: grid;
        grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
        align-items: center;
        gap: 6px;
        width: 158px;
        max-width: 58%;
        flex-shrink: 0;
      }
      .rm-rating-sep {
        font-size: 11px;
        color: var(--muted);
        text-align: center;
      }
      .rm-rating-input {
        text-align: center;
        padding-left: 6px !important;
        padding-right: 6px !important;
        font-variant-numeric: tabular-nums;
      }
      .rm-ctrl-select,
      .rm-ctrl-input {
        width: 100%;
        min-width: 0;
        height: 34px;
        box-sizing: border-box;
        background-color: rgba(19, 21, 26, 0.92);
        color: #f3f4f6;
        border: 1px solid rgba(255, 255, 255, 0.13);
        border-radius: 10px;
        padding: 0 10px;
        font-size: clamp(11px, calc(11.5px * var(--scale-text)), 14.5px);
        font-weight: 600;
        outline: none;
        background-clip: padding-box;
        transition: border-color 0.14s ease, background-color 0.14s ease;
      }
      .rm-ctrl-input::placeholder {
        color: var(--muted);
        font-weight: 500;
        opacity: 0.85;
      }
      .rm-ctrl-input::-webkit-search-cancel-button,
      .rm-ctrl-input::-webkit-inner-spin-button,
      .rm-ctrl-input::-webkit-outer-spin-button {
        -webkit-appearance: none;
        appearance: none;
        margin: 0;
      }
      .rm-ctrl-select:focus,
      .rm-ctrl-input:focus,
      .rm-ctrl-select.spatial-focus,
      .rm-ctrl-input.spatial-focus {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.26);
      }
      .rm-ctrl-select.rm-ctrl-active,
      .rm-ctrl-input.rm-ctrl-active {
        border-color: rgba(56, 189, 248, 0.72);
        background-color: rgba(14, 165, 233, 0.15);
        color: #f8fafc;
      }
      body[data-theme="light"] .rm-ctrl-select.rm-ctrl-active,
      body[data-theme="light"] .rm-ctrl-input.rm-ctrl-active {
        border-color: #0284c7;
        background-color: #e0f2fe;
        color: #0f172a;
      }
      .rm-ctrl-select.rm-ctrl-superseded,
      .rm-ctrl-input.rm-ctrl-superseded {
        opacity: 0.56;
        border-style: dashed;
      }
      .rm-year-input-wrap {
        position: relative;
        display: flex;
        align-items: center;
        min-width: 0;
        width: 100%;
      }
      .rm-year-input-wrap .rm-ctrl-input {
        padding-right: 24px;
      }
      .rm-year-clear-btn,
      .rm-query-clear-btn {
        position: absolute;
        right: 5px;
        width: 18px;
        height: 18px;
        border-radius: 999px;
        border: none;
        background: rgba(255, 255, 255, 0.14);
        color: #f3f4f6;
        font-size: 9.5px;
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        padding: 0;
      }
      .rm-az-toggle-btn {
        height: 32px;
        padding: 0 10px !important;
        border-radius: 8px !important;
        font-size: clamp(10px, calc(11px * var(--scale-text)), 14px) !important;
        font-weight: 800 !important;
        white-space: nowrap;
        flex-shrink: 0;
        gap: 4px;
      }
      .rm-az-toggle-btn.is-active {
        background: rgba(14, 165, 233, 0.18) !important;
        border-color: rgba(56, 189, 248, 0.68) !important;
        color: #e0f2fe !important;
      }
      body[data-theme="light"] .rm-az-toggle-btn.is-active {
        background: #e0f2fe !important;
        border-color: #0284c7 !important;
        color: #0369a1 !important;
      }
      .rm-az-strip {
        display: grid;
        grid-template-columns: repeat(14, minmax(0, 1fr));
        gap: 3px;
        padding-top: 4px;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
      }
      .rm-az-chip {
        width: 100%;
        min-width: 0;
        height: 25px;
        padding: 0 2px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.10);
        background: rgba(255, 255, 255, 0.04);
        color: #d1d5db;
        font-size: 10px;
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        line-height: 1;
      }
      .rm-az-chip.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
      }
      body[data-theme="light"] .rm-az-chip.active {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      .rm-az-chip.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      .rm-empty-state {
        padding: 20px 14px;
        text-align: center;
        color: var(--text-muted);
        font-size: clamp(11px, calc(12px * var(--scale-text)), 15px);
        line-height: 1.48;
        background: rgba(255, 255, 255, 0.03);
        border-radius: 11px;
        border: 1px dashed rgba(255, 255, 255, 0.14);
      }
      body[data-device="tv"] .rm-ctrl-select,
      body[data-device="tv"] .rm-ctrl-input,
      body[data-device="tv"] .rm-az-toggle-btn {
        height: 36px;
        font-size: clamp(11.5px, calc(12px * var(--scale-text)), 15.5px);
      }
      body[data-device="tv"] .rm-az-chip {
        height: 30px;
        font-size: 11px;
      }
      @media (max-width: 520px) {
        .rm-filter-grid-3 {
          grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
        }
        .rm-filter-grid-3 .rm-year-input-wrap {
          grid-column: 1 / -1;
        }
        .rm-az-strip {
          grid-template-columns: repeat(7, minmax(0, 1fr));
          gap: 4px;
        }
        .rm-az-chip {
          height: 28px;
        }
      }
      @media (hover: hover) {
        .search-genre-quick-reset:hover {
          background: rgba(239, 68, 68, 0.88);
          border-color: #fecaca;
          color: #ffffff;
          transform: scale(1.1);
        }
        .ff-quick-reset-btn:hover {
          background: rgba(239, 68, 68, 0.28) !important;
          border-color: #fca5a5 !important;
          color: #ffffff !important;
        }
        .catalog-edge-trigger-left:hover,
        .catalog-edge-trigger-right:hover {
          width: 32px;
          opacity: 1;
          color: #ffffff;
          background: rgba(34, 38, 47, 0.94);
          border-color: rgba(255, 255, 255, 0.28);
          box-shadow: 0 8px 24px rgba(0, 0, 0, 0.56);
        }
        .catalog-edge-trigger-left:hover svg {
          transform: translateX(2px);
        }
        .catalog-edge-trigger-right:hover svg {
          transform: translateX(-2px);
        }
        .rm-year-clear-btn:hover,
        .rm-query-clear-btn:hover {
          background: #dc2626;
          color: #ffffff;
        }
        .rm-az-chip:hover {
          background: #0284c7;
          border-color: #38bdf8;
          color: #ffffff;
        }
      }
      .rm-entries-scroll {
        flex: 1 1 auto;
        min-height: 0;
        overflow-y: auto;
        overflow-x: hidden;
        display: flex;
        flex-direction: column;
        gap: 7px;
        padding: 3px 4px 4px 3px;
        box-sizing: border-box;
      }
      .rm-entry-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 7px 10px;
        border-radius: 11px;
        background: rgba(255, 255, 255, 0.035);
        background-clip: padding-box;
        border: 1px solid rgba(255, 255, 255, 0.075);
        cursor: pointer;
        content-visibility: auto;
        contain-intrinsic-size: auto 72px;
        transition: background-color 0.14s ease, border-color 0.14s ease, box-shadow 0.14s ease, transform 0.14s ease;
      }
      .rm-entry-main {
        display: flex;
        align-items: center;
        gap: 11px;
        min-width: 0;
        flex: 1;
      }
      .rm-entry-poster {
        width: 40px;
        height: 58px;
        object-fit: cover;
        border-radius: 7px;
        flex-shrink: 0;
        background: var(--bg-elevated);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .rm-entry-poster-fallback {
        display: flex;
        align-items: center;
        justify-content: center;
        color: var(--muted);
      }
      .rm-entry-body {
        min-width: 0;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 3px;
      }
      .rm-entry-title {
        font-size: clamp(12px, calc(13px * var(--scale-text)), 16.5px);
        font-weight: 700;
        line-height: 1.25;
        color: var(--text);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .rm-entry-meta {
        display: flex;
        flex-wrap: nowrap;
        align-items: center;
        gap: 5px;
        font-size: clamp(10px, calc(11px * var(--scale-text)), 14px);
        color: var(--muted);
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
      }
      .rm-entry-meta-rating {
        color: #fbbf24;
        font-weight: 700;
      }
      .rm-entry-meta-eps {
        color: #38bdf8;
        font-weight: 600;
      }
      .rm-entry-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
        opacity: 0.72;
        transition: opacity 0.14s ease;
      }
      .rm-entry-card:is(:hover, :focus-within, .spatial-focus) .rm-entry-actions {
        opacity: 1;
      }
      .rm-entry-card.spatial-focus {
        background: rgba(56, 189, 248, 0.12);
        border-color: #38bdf8;
        transform: translate3d(-2px, 0, 0);
      }
      .rm-entry-play-btn,
      .rm-entry-del-btn,
      .rm-entry-pl-btn {
        width: 30px;
        height: 30px;
        min-width: 30px;
        min-height: 30px;
        padding: 0 !important;
        border-radius: 8px !important;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        line-height: 1;
        background-clip: padding-box;
      }
      @media (max-width: 520px) {
        .rm-compact-toolbar {
          grid-template-columns: minmax(0, 1fr) auto;
        }
        .rm-compact-toolbar .rm-search-wrap {
          grid-column: 1 / -1;
        }
        .rm-entry-actions {
          opacity: 1;
        }
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .rm-entry-card:hover {
          background: rgba(255, 255, 255, 0.085);
          border-color: rgba(255, 255, 255, 0.20);
          transform: translate3d(-2px, 0, 0);
        }
      }
      .tv-elev-btn-left {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tv-elev-btn-left > svg {
        flex-shrink: 0;
      }
      .tv-elev-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tv-elev-count-badge {
        margin-left: auto;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.10);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #7dd3fc;
        font-size: clamp(9.5px, calc(10.5px * var(--scale-text)), 13px);
        font-weight: 800;
        flex-shrink: 0;
      }
      .tv-elev-arrow {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        color: #7dd3fc;
        flex-shrink: 0;
      }
      .tv-elevator-btn.active-tab {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.30);
        color: #ffffff;
        box-shadow: none;
      }
      .tv-elevator-btn.active-tab .tv-elev-arrow {
        color: #7dd3fc;
      }
      .tv-elevator-btn.active-tab .tv-elev-count-badge {
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.36);
        color: #bae6fd;
      }
      .elevator-backdrop {
        position: fixed;
        inset: 0;
        z-index: 88;
        background: rgba(0, 0, 0, 0.64);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        opacity: 0;
        pointer-events: none;
        transition: opacity 0.24s ease;
      }
      .tv-quick-jump-elevator:not(.is-dismissed).has-subpanel + .elevator-backdrop,
      .tv-quick-jump-elevator:not(.is-dismissed).is-visible + .elevator-backdrop,
      .tv-quick-jump-elevator:not(.is-dismissed).is-hover-expanded + .elevator-backdrop,
      body:not([data-device="tv"]) .tv-quick-jump-elevator:not(.is-dismissed):has(.spatial-focus) + .elevator-backdrop {
        opacity: 1;
        pointer-events: auto;
      }
      body.tp-detail-lower-zone :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right) {
        z-index: 108;
      }
      body .sidebar-backdrop.is-forced-overlay {
        z-index: 140;
      }
      body .sidebar-drawer.is-forced-overlay {
        z-index: 145;
      }
      body.in-hero-slider :is(.tv-quick-jump-elevator:not(.is-forced-overlay), .elevator-backdrop:not(.is-forced-overlay), .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-hero-trailer-fg-open :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-trailer-fg-open :is(.catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-modal-open:not(.tp-detail-lower-zone) :is(.tv-quick-jump-elevator:not(.is-forced-overlay), .elevator-backdrop:not(.is-forced-overlay), .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-overlay-open :is(.tv-quick-jump-elevator:not(.is-forced-overlay), .elevator-backdrop:not(.is-forced-overlay), .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-left-sidebar-open :is(.tv-quick-jump-elevator, .elevator-backdrop, .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-dialog-open :is(.tv-quick-jump-elevator, .elevator-backdrop, .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-spotlight-open :is(.tv-quick-jump-elevator, .elevator-backdrop, .catalog-edge-trigger-left, .catalog-edge-trigger-right),
      body.tp-right-menu-open .catalog-edge-trigger-right {
        display: none;
        opacity: 0;
        pointer-events: none;
      }
      body .tv-quick-jump-elevator.is-forced-overlay {
        display: flex;
        z-index: 132;
      }
      body .tv-quick-jump-elevator.is-forced-overlay + .elevator-backdrop,
      body .elevator-backdrop.is-forced-overlay {
        display: block;
        z-index: 130;
      }
      body .tv-quick-jump-elevator:not(.is-dismissed).has-subpanel,
      body .tv-quick-jump-elevator:not(.is-dismissed).is-hover-expanded,
      body .tv-quick-jump-elevator:not(.is-dismissed).is-visible,
      body:not([data-device="tv"]) .tv-quick-jump-elevator:not(.is-dismissed):has(.spatial-focus) {
        opacity: 1;
        pointer-events: auto;
        transform: translateX(0);
      }
      body .tv-quick-jump-elevator.is-dismissed {
        transform: translateX(104%);
        pointer-events: none;
      }
      body .tv-quick-jump-elevator.is-dismissed + .elevator-backdrop {
        opacity: 0;
        pointer-events: none;
      }
      .tv-elevator-btn {
        width: 100%;
        min-height: clamp(36px, calc(38px * var(--scale-menu)), 48px);
        box-sizing: border-box;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 9px;
        color: #f1f5f9;
        padding: clamp(6px, calc(7px * var(--scale-menu)), 10px) clamp(9px, calc(11px * var(--scale-menu)), 15px);
        font-size: var(--tp-fs-menu, clamp(11px, calc(12px * var(--scale-menu)), 16px));
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        text-align: left;
        white-space: nowrap;
        transition: background 0.16s ease, border-color 0.16s ease, transform 0.14s ease, box-shadow 0.16s ease;
      }
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.55);
        color: #ffffff;
        box-shadow: none;
        transform: none;
      }
      @media (hover: hover) {
        .tv-quick-jump-elevator .tv-elevator-btn:hover,
        .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover {
          background: rgba(255, 255, 255, 0.10);
          border-color: rgba(56, 189, 248, 0.55);
          color: #ffffff;
          box-shadow: none;
          transform: none;
        }
      }
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-arrow,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-arrow {
        color: #7dd3fc;
      }
      @media (hover: hover) {
        .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-arrow,
        .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-arrow {
          color: #7dd3fc;
        }
      }
      .tv-quick-jump-elevator .tv-elevator-btn.spatial-focus .tv-elev-count-badge,
      .tv-quick-jump-elevator .tv-elevator-btn.active-tab.spatial-focus .tv-elev-count-badge {
        background: rgba(56, 189, 248, 0.22);
        border-color: rgba(56, 189, 248, 0.45);
        color: #e0f2fe;
      }
      .recent-strip-scroll-btn {
        width: 26px;
        height: 26px;
        min-width: 26px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #e5e7eb;
        font-size: 13px;
        font-weight: 900;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        flex-shrink: 0;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .recent-strip-scroll-btn.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      /* Schwebendes Dropdown-Overlay mit Genre-Chips */
      .search-genre-dropdown-overlay {
        position: absolute;
        left: 12px;
        right: 12px;
        top: calc(100% + 6px);
        max-width: min(calc(760px * var(--scale-text, 1)), calc(100vw - 24px));
        margin: 0 auto;
        background: #0c0e13;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 14px;
        box-shadow: 0 22px 52px rgba(0, 0, 0, 0.82);
        padding: 12px 14px 14px;
        z-index: 85;
        display: none;
        animation: fadeIn 0.16s ease;
        box-sizing: border-box;
      }
      .search-genre-dropdown-overlay.open {
        display: block;
      }
      .genre-overlay-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        flex-wrap: wrap;
        gap: 10px;
        padding-bottom: 10px;
        margin-bottom: 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .genre-overlay-title {
        font-size: clamp(13px, calc(13.5px * var(--scale-text, 1)), 18px);
        font-weight: 700;
        color: #e5e7eb;
        letter-spacing: -0.01em;
        line-height: 1.25;
        display: inline-flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .genre-overlay-type-pills {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 3px;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.10);
      }
      .genre-overlay-type-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        background: transparent;
        border: 0;
        color: #9ca3af;
        font-size: clamp(11px, calc(11.5px * var(--scale-text, 1)), 15px);
        font-weight: 600;
        line-height: 1.2;
        padding: 4px 10px;
        border-radius: 6px;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, opacity 0.14s ease;
      }
      .genre-overlay-type-btn.spatial-focus {
        color: #ffffff;
        background: rgba(255, 255, 255, 0.08);
      }
      @media (hover: hover) {
        .tv-quick-jump-elevator .tv-elevator-btn:hover .tv-elev-count-badge,
        .tv-quick-jump-elevator .tv-elevator-btn.active-tab:hover .tv-elev-count-badge {
          background: rgba(56, 189, 248, 0.22);
          border-color: rgba(56, 189, 248, 0.45);
          color: #e0f2fe;
        }
        .recent-strip-scroll-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.16));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          color: var(--tp-hover-text, #ffffff);
        }
        .genre-overlay-type-btn:hover {
          color: var(--tp-hover-text, #ffffff);
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
        }
      }
      .genre-overlay-type-btn.active {
        background: #f3f4f6;
        color: #0b0c0f;
        box-shadow: none;
      }
      .genre-overlay-type-btn.active.spatial-focus {
        background: #ffffff;
        color: #0b0c0f;
        box-shadow: 0 0 0 2px var(--tp-focus-ring, #38bdf8);
      }
      .genre-overlay-close-btn {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #cbd5e1;
        border-radius: 8px;
        padding: 4px 9px;
        font-size: 11px;
        font-weight: 700;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .genre-overlay-close-btn.spatial-focus {
        background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
        color: var(--tp-hover-text, #ffffff);
        border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
      }
      .genre-overlay-reset-btn {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.45));
        color: var(--tp-hover-accent, #7dd3fc);
      }
      .genre-overlay-reset-btn.spatial-focus {
        background: var(--tp-hover-bg, rgba(14, 165, 233, 0.2));
        border-color: var(--tp-hover-border, #38bdf8);
        color: var(--tp-hover-text, #e0f2fe);
      }
      .genre-overlay-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(calc(154px * var(--scale-text, 1)), 100%), 1fr));
        gap: 8px;
        max-height: min(360px, calc(100dvh - 130px));
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        -webkit-overflow-scrolling: touch;
        padding: 4px 2px 2px;
        box-sizing: border-box;
      }
      .genre-overlay-chip {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.11);
        color: #f3f4f6;
        border-radius: 10px;
        padding: 9px 12px;
        min-height: 40px;
        min-width: 0;
        font-size: clamp(12px, calc(12.5px * var(--scale-text, 1)), 16.5px);
        font-weight: 600;
        line-height: 1.25;
        letter-spacing: -0.005em;
        cursor: pointer;
        display: flex;
        align-items: center;
        gap: 8px;
        text-align: left;
        overflow: hidden;
        box-sizing: border-box;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .genre-overlay-chip > svg {
        flex-shrink: 0;
      }
      .genre-overlay-chip > span {
        min-width: 0;
        flex: 1 1 auto;
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .genre-overlay-chip.spatial-focus {
        background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
        border-color: var(--tp-focus-ring, #38bdf8);
        color: var(--tp-hover-text, #ffffff);
        transform: none;
      }
      @media (hover: hover) {
        .genre-overlay-close-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
          color: var(--tp-hover-text, #ffffff);
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
        }
        .genre-overlay-reset-btn:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.16));
          border-color: var(--tp-hover-border, #38bdf8);
          color: var(--tp-hover-text, #ffffff);
        }
        .genre-overlay-chip:hover {
          background: var(--tp-hover-bg, rgba(56, 189, 248, 0.14));
          border-color: var(--tp-hover-border, rgba(56, 189, 248, 0.62));
          color: var(--tp-hover-text, #ffffff);
          transform: none;
        }
      }
      .genre-overlay-chip.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
        box-shadow: none;
      }
      .genre-overlay-chip.active.spatial-focus {
        background: #ffffff;
        border-color: var(--tp-focus-ring, #38bdf8);
        color: #0b0c0f;
        box-shadow: 0 0 0 2px var(--tp-focus-ring, #38bdf8);
      }
      .search-input-wrap {
        flex: 1 1 0%;
        min-width: 0;
        height: 100%;
        position: relative;
        display: flex;
        align-items: center;
      }
      .search-input-wrap input {
        width: 100%;
        height: 100%;
        min-width: 0;
        background: transparent;
        border: 0;
        color: #fff;
        padding: 0 28px 0 9px;
        font-size: clamp(11.5px, calc(12.5px * var(--scale-topbar, 1)), 15.5px);
        outline: none;
        text-overflow: ellipsis;
      }
      .search-input-wrap input::placeholder {
        color: rgba(209, 213, 219, 0.68);
        transition: color 0.3s ease;
      }
      .search-input-wrap input.hero-placeholder-active::placeholder {
        color: rgba(229, 231, 235, 0.80);
        font-weight: 500;
      }
      .search-submit-btn {
        height: calc(var(--top-bar-h, 38px) - 6px);
        width: calc(var(--top-bar-h, 38px) - 6px);
        box-sizing: border-box;
        background: transparent;
        border: 0;
        color: #e5e7eb;
        padding: 0;
        border-radius: 6px;
        font-size: clamp(11.5px, calc(12.5px * var(--scale-topbar, 1)), 15.5px);
        cursor: pointer;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background 0.14s, color 0.14s;
      }
      .search-submit-btn.spatial-focus {
        background: #0284c7;
        color: #fff;
      }
      /* Suchfeld-Löschen-X: ausgeblendet wenn leer, kontrastreich sichtbar sobald Text eingegeben wurde! */
      .search-clear-btn {
        position: absolute;
        right: 3px;
        top: 50%;
        transform: translateY(-50%);
        z-index: 30;
        width: 21px;
        height: 21px;
        padding: 0;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.14);
        border: 1px solid rgba(255, 255, 255, 0.22);
        color: #f3f4f6;
        cursor: pointer;
        font-size: 10.5px;
        font-weight: 900;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        opacity: 0.92 !important;
        visibility: visible !important;
        transition: background 0.15s, transform 0.12s, border-color 0.15s;
      }
      .search-clear-btn.is-empty {
        display: none !important;
      }
      .search-clear-btn:focus-visible,
      .search-clear-btn.spatial-focus {
        background: #0284c7 !important;
        border-color: #38bdf8 !important;
        color: #ffffff !important;
        opacity: 1 !important;
        visibility: visible !important;
        transform: translateY(-50%) scale(1.06);
      }

      /* Autocomplete-Vorschlagsliste unter der einzeiligen Top-Leiste */
      .search-autocomplete-box {
        position: absolute;
        left: 14px;
        right: 14px;
        top: calc(100% + 4px);
        max-width: 860px;
        margin: 0 auto;
        box-sizing: border-box;
        background: rgba(19, 21, 26, 0.98);
        backdrop-filter: blur(20px);
        -webkit-backdrop-filter: blur(20px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 12px;
        box-shadow: 0 20px 48px rgba(0, 0, 0, 0.84);
        max-height: min(410px, 72vh);
        overflow-y: auto;
        overflow-x: hidden;
        overscroll-behavior: contain;
        scroll-padding-top: 12px;
        scroll-padding-bottom: 12px;
        z-index: 95;
        padding: 10px 12px;
        display: none;
        pointer-events: auto;
      }
      .search-autocomplete-box.open { display: block; }
      .ac-header-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 4px 6px 8px;
        margin-bottom: 6px;
        border-bottom: 1px solid rgba(148, 163, 184, 0.16);
        font-size: var(--tp-fs-xs, clamp(10px, calc(11px * var(--scale-text)), 14.5px));
        color: #94a3b8;
        font-weight: 700;
      }
      .ac-close-mini-btn {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #cbd5e1;
        border-radius: 8px;
        cursor: pointer;
      }
      .ac-group-title {
        display: flex;
        font-size: var(--tp-fs-2xs, clamp(9.5px, calc(10.5px * var(--scale-text)), 13.5px));
        font-weight: 800;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.6px;
        padding: 5px 6px 3px;
      }
      .ac-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        box-sizing: border-box;
        padding: 7px 10px;
        margin: 2px 0;
        border-radius: 8px;
        cursor: pointer;
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12.5px * var(--scale-text)), 16px));
        color: #f1f5f9;
        border: 2px solid transparent;
        user-select: none;
        transition: background 0.12s ease, border-color 0.12s ease, box-shadow 0.12s ease;
      }
      .ac-item.spatial-focus,
      .ac-item.ac-kb-active {
        background: rgba(14, 165, 233, 0.22);
        border-color: #38bdf8 !important;
        outline: none !important;
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.5), 0 2px 10px rgba(14, 165, 233, 0.18) !important;
        transform: none !important;
      }
      .ac-item.ac-item-typo {
        background: rgba(245, 158, 11, 0.12);
        border: 1px solid rgba(251, 191, 36, 0.36);
        margin-bottom: 6px;
      }
      .ac-item.ac-item-typo:hover {
        background: rgba(245, 158, 11, 0.20);
        border-color: rgba(251, 191, 36, 0.62);
      }
      .ac-item-typo-word {
        color: #fde68a;
        font-weight: 800;
        text-decoration: underline;
        text-underline-offset: 2px;
      }
      .ac-act-typo {
        color: #fde68a !important;
        background: rgba(245, 158, 11, 0.18) !important;
        border: 1px solid rgba(251, 191, 36, 0.38) !important;
      }
      body[data-theme="light"] .ac-item.ac-item-typo {
        background: #fffbeb;
        border-color: #f59e0b;
        color: #78350f;
      }
      body[data-theme="light"] .ac-item.ac-item-typo:hover {
        background: #fef3c7;
        border-color: #d97706 !important;
        color: #78350f;
      }
      body[data-theme="light"] .ac-item-typo-word {
        color: #92400e;
      }
      body[data-theme="light"] .ac-act-typo {
        color: #92400e !important;
        background: #fef3c7 !important;
        border-color: #d97706 !important;
      }
      .search-typo-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        margin-top: 8px;
        padding: 8px 12px;
        border-radius: 10px;
        background: rgba(245, 158, 11, 0.11);
        border: 1px solid rgba(251, 191, 36, 0.34);
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12.5px * var(--scale-text)), 16px));
        color: #fef3c7;
        max-width: 100%;
        box-sizing: border-box;
      }
      .search-typo-banner-text {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        flex: 1 1 200px;
        min-width: 0;
        overflow-wrap: anywhere;
      }
      .search-typo-banner-btn {
        min-height: 36px;
        padding: 5px 12px !important;
        background: rgba(245, 158, 11, 0.22) !important;
        border-color: rgba(251, 191, 36, 0.52) !important;
        color: #fef3c7 !important;
        font-weight: 700 !important;
        max-width: 100%;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      body[data-theme="light"] .search-typo-banner {
        background: #fffbeb;
        border-color: #f59e0b;
        color: #92400e;
      }
      body[data-theme="light"] .search-typo-banner-btn {
        background: #fef3c7 !important;
        border-color: #d97706 !important;
        color: #78350f !important;
      }
      body[data-theme="cyberpunk"] .search-typo-banner {
        background: rgba(255, 196, 0, 0.11);
        border-color: rgba(255, 196, 0, 0.55);
        color: #fef08a;
      }
      body[data-theme="cyberpunk"] .search-typo-banner-btn {
        background: rgba(255, 196, 0, 0.18) !important;
        border-color: rgba(255, 196, 0, 0.65) !important;
        color: #fef08a !important;
      }
      .detail-btn-glass.tp-vip-alert-btn.is-alert-active {
        background: rgba(245, 158, 11, 0.24) !important;
        border-color: rgba(251, 191, 36, 0.68) !important;
        color: #fde68a !important;
      }
      .detail-btn-glass.tp-vip-alert-btn.is-alert-loading {
        opacity: 0.72;
        pointer-events: none;
      }
      body[data-theme="light"] .detail-btn-glass.tp-vip-alert-btn.is-alert-active {
        background: rgba(245, 158, 11, 0.18) !important;
        border-color: rgba(217, 119, 6, 0.58) !important;
        color: #92400e !important;
      }
      body[data-theme="cyberpunk"] .detail-btn-glass.tp-vip-alert-btn.is-alert-active {
        background: rgba(255, 196, 0, 0.18) !important;
        border-color: rgba(255, 196, 0, 0.68) !important;
        color: #fef08a !important;
      }
      .tp-vip-alert-banner {
        position: fixed;
        top: calc(var(--topbar-h, 60px) + env(safe-area-inset-top, 0px) + 10px);
        left: 50%;
        transform: translateX(-50%);
        z-index: 1200;
        width: min(760px, calc(100vw - 24px));
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        margin: 0;
        padding: 11px 14px;
        border-radius: 14px;
        background: linear-gradient(135deg, rgba(6, 40, 32, 0.94), rgba(9, 28, 46, 0.94));
        border: 1px solid rgba(52, 211, 153, 0.56);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(16, 185, 129, 0.16);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        color: #ecfdf5;
        font-size: var(--tp-fs-sm, clamp(11.5px, calc(12.5px * var(--scale-text)), 16px));
        max-width: calc(100vw - 24px);
        box-sizing: border-box;
        overflow-wrap: anywhere;
      }
      .tp-vip-alert-banner-lead {
        display: flex;
        align-items: center;
        gap: 10px;
        flex: 1 1 220px;
        min-width: 0;
      }
      .tp-vip-alert-banner-ico {
        width: 32px;
        height: 32px;
        border-radius: 9px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(16, 185, 129, 0.22);
        border: 1px solid rgba(52, 211, 153, 0.48);
        color: #6ee7b7;
      }
      .tp-vip-alert-banner-copy {
        min-width: 0;
        flex: 1;
      }
      .tp-vip-alert-banner-title {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        font-weight: 700;
        line-height: 1.35;
      }
      .tp-vip-alert-banner-qual {
        display: inline-flex;
        align-items: center;
        padding: 2px 7px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.03em;
        background: rgba(16, 185, 129, 0.24);
        border: 1px solid rgba(52, 211, 153, 0.52);
        color: #a7f3d0;
        white-space: nowrap;
      }
      body[data-theme="light"] .tp-vip-alert-banner {
        background: linear-gradient(135deg, rgba(236, 253, 245, 0.97), rgba(240, 249, 255, 0.97));
        border-color: #34d399;
        box-shadow: 0 12px 30px rgba(15, 23, 42, 0.16);
        color: #065f46;
      }
      body[data-theme="light"] .tp-vip-alert-banner-ico {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.42);
        color: #047857;
      }
      body[data-theme="light"] .tp-vip-alert-banner-qual {
        background: rgba(16, 185, 129, 0.14);
        border-color: rgba(16, 185, 129, 0.38);
        color: #065f46;
      }
      body[data-theme="cyberpunk"] .tp-vip-alert-banner {
        background: linear-gradient(135deg, rgba(6, 24, 30, 0.95), rgba(10, 16, 36, 0.95));
        border-color: rgba(0, 229, 160, 0.62);
        color: #b7ffea;
      }
      body[data-theme="cyberpunk"] .tp-vip-alert-banner-ico {
        background: rgba(0, 229, 160, 0.18);
        border-color: rgba(0, 229, 160, 0.55);
        color: #00e5a0;
      }
      body[data-theme="cyberpunk"] .tp-vip-alert-banner-qual {
        background: rgba(0, 216, 240, 0.16);
        border-color: rgba(0, 216, 240, 0.52);
        color: #67e8f9;
      }
      body[data-device="tv"] .tp-vip-alert-banner {
        top: calc(var(--topbar-h, 64px) + 5vh);
        background: #0a241d !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        box-shadow: none !important;
      }
      body[data-device="tv"] .detail-btn-glass.tp-vip-alert-btn {
        box-shadow: none !important;
      }
      .tp-vip-alert-banner-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .tp-vip-alert-banner-actions .btn {
        min-height: 36px;
      }
      @media (max-width: 640px) {
        .tp-vip-alert-banner {
          width: calc(100vw - 16px);
          padding: 10px 12px;
        }
        .tp-vip-alert-banner-actions .btn {
          min-height: 44px;
        }
      }
      .ac-item-left {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
        flex: 1;
      }
      .ac-item-thumb {
        width: 26px;
        height: 38px;
        border-radius: 4px;
        object-fit: cover;
        flex-shrink: 0;
        background: rgba(30, 41, 59, 0.85);
        border: 1px solid rgba(255, 255, 255, 0.12);
      }
      .ac-item-icon-box {
        width: 26px;
        height: 32px;
        border-radius: 5px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(30, 41, 59, 0.72);
        border: 1px solid rgba(148, 163, 184, 0.22);
        font-size: 13px;
      }
      .ac-item-text {
        min-width: 0;
        flex: 1;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-item-title {
        display: block;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-item-sub {
        display: flex;
        align-items: center;
        gap: 4px;
        font-size: 11px;
        color: var(--muted);
        margin-top: 1px;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ac-vip-tag {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        color: #fbbf24;
        font-weight: 700;
      }
      .ac-footer-sep {
        height: 1px;
        margin: 6px 4px 4px;
        background: rgba(148, 163, 184, 0.18);
      }
      .ac-item-action {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        flex-shrink: 0;
        font-size: 11px;
        font-weight: 800;
        line-height: 1.2;
        padding: 3px 8px;
        border-radius: 999px;
        background: rgba(15, 23, 42, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.22);
        white-space: nowrap;
      }
      .ac-item-action .ac-act-arrow {
        width: 11px;
        height: 11px;
        opacity: 0.85;
      }
      .ac-item-action.ac-act-rating {
        color: #fbbf24;
        border-color: rgba(251, 191, 36, 0.35);
      }
      .ac-item-action.ac-act-universe {
        color: #34d399;
        border-color: rgba(52, 211, 153, 0.35);
      }
      .ac-item-action.ac-act-collection {
        color: #a78bfa;
        border-color: rgba(167, 139, 250, 0.35);
      }
      .ac-item-action.ac-act-studio {
        color: #f59e0b;
        border-color: rgba(245, 158, 11, 0.35);
      }
      .ac-item-action.ac-act-person {
        color: #38bdf8;
        border-color: rgba(56, 189, 248, 0.35);
      }
      .ac-item-action.ac-act-all {
        color: #38bdf8;
        border-color: rgba(56, 189, 248, 0.45);
      }
      .search-entities-toggle-btn {
        width: 100%;
        box-sizing: border-box;
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
        padding: 3px 6px;
        margin: 0;
        border: 1px solid transparent;
        border-radius: 7px;
        background: transparent;
        color: inherit;
        cursor: pointer;
        user-select: none;
        text-align: left;
      }
      .search-entities-toggle-btn:is(.spatial-focus, :focus-visible) {
        background: rgba(139, 92, 246, 0.12);
        border-color: rgba(139, 92, 246, 0.45);
        outline: none;
      }
      @media (hover: hover) {
        .search-submit-btn:hover {
          background: #0284c7;
          color: #fff;
        }
        .search-clear-btn:hover {
          background: #0284c7 !important;
          border-color: #38bdf8 !important;
          color: #ffffff !important;
          opacity: 1 !important;
          visibility: visible !important;
          transform: translateY(-50%) scale(1.06);
        }
        .ac-close-mini-btn:hover {
          background: rgba(255, 255, 255, 0.15);
          border-color: rgba(255, 255, 255, 0.28);
          color: #ffffff;
        }
        .ac-item:hover {
          background: rgba(14, 165, 233, 0.22);
          border-color: #38bdf8 !important;
          outline: none !important;
          box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.5), 0 2px 10px rgba(14, 165, 233, 0.18) !important;
          transform: none !important;
        }
        .search-entities-toggle-btn:hover {
          background: rgba(139, 92, 246, 0.12);
          border-color: rgba(139, 92, 246, 0.45);
          outline: none;
        }
      }
      .search-entities-toggle-btn .search-entities-chev {
        width: 13px;
        height: 13px;
        transition: transform 0.14s ease;
      }
      .search-entities-toggle-btn[aria-expanded="true"] .search-entities-chev {
        transform: rotate(180deg);
      }

      /* Kein Ausgrauen der Filmergebnisse mehr bei aktiver Suche (#21) */
      body.search-active-dim #resultsGridContainer {
        opacity: 1;
      }

      /* Teleport V1 Keyring, 2-Step-SAS Pairing, Recovery-Code & Admin-Ed25519 UI */
      .tp-v1-sas-code-box {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 28px;
        font-weight: 900;
        letter-spacing: 6px;
        padding: 12px 18px;
        border-radius: 12px;
        background: rgba(14, 165, 233, 0.16);
        border: 2px solid #38bdf8;
        color: #f8fafc;
        text-align: center;
        user-select: all;
      }
      body[data-theme="light"] .tp-v1-sas-code-box {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      .tp-v1-device-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
        padding: 12px 14px;
        border-radius: 12px;
        background: rgba(15, 23, 42, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.22);
      }
      .tp-v1-device-card.is-current {
        border-color: rgba(16, 185, 129, 0.42);
        background: rgba(16, 185, 129, 0.07);
      }
      body[data-theme="light"] .tp-v1-device-card {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .tp-v1-device-card.is-current {
        background: #ecfdf5;
        border-color: #6ee7b7;
      }
      .tp-device-card-main {
        display: flex;
        align-items: flex-start;
        gap: 11px;
        min-width: 0;
        flex: 1;
      }
      .tp-device-card-icon {
        width: 36px;
        height: 36px;
        border-radius: 10px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
        background: rgba(56, 189, 248, 0.14);
        border: 1px solid rgba(56, 189, 248, 0.28);
        color: #38bdf8;
      }
      .tp-v1-device-card.is-current .tp-device-card-icon {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.36);
        color: #34d399;
      }
      body[data-theme="light"] .tp-device-card-icon {
        background: #e0f2fe;
        border-color: #bae6fd;
        color: #0369a1;
      }
      body[data-theme="light"] .tp-v1-device-card.is-current .tp-device-card-icon {
        background: #d1fae5;
        border-color: #6ee7b7;
        color: #047857;
      }
      .tp-device-card-info {
        min-width: 0;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 5px;
      }
      .tp-device-card-title-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .tp-device-card-name {
        font-size: 13.5px;
        font-weight: 800;
        color: var(--text);
        line-height: 1.25;
        word-break: break-word;
      }
      .tp-device-card-badges {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .tp-device-badge {
        display: inline-flex;
        align-items: center;
        padding: 2px 8px;
        border-radius: 999px;
        font-size: 10.5px;
        font-weight: 800;
        line-height: 1.3;
        letter-spacing: 0.01em;
        border: 1px solid transparent;
      }
      .tp-device-badge.is-current {
        background: rgba(16, 185, 129, 0.18);
        border-color: rgba(16, 185, 129, 0.48);
        color: #34d399;
      }
      .tp-device-badge.is-trusted {
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.44);
        color: #38bdf8;
      }
      .tp-device-badge.is-leaf {
        background: rgba(148, 163, 184, 0.16);
        border-color: rgba(148, 163, 184, 0.36);
        color: #cbd5e1;
      }
      body[data-theme="light"] .tp-device-badge.is-current {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .tp-device-badge.is-trusted {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .tp-device-badge.is-leaf {
        background: #e2e8f0;
        border-color: #94a3b8;
        color: #334155;
      }
      .tp-device-card-sub {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 11px;
        color: var(--muted);
        line-height: 1.35;
      }
      .tp-device-card-id {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 10.5px;
        opacity: 0.82;
      }
      .tp-device-remove-btn {
        min-height: 44px;
        padding: 8px 12px;
        font-size: 12px;
        flex-shrink: 0;
      }
      .tp-account-diag-details {
        padding: 0;
        overflow: hidden;
      }
      .tp-account-diag-summary {
        cursor: pointer;
        list-style: none;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: 11px 13px;
        min-height: 44px;
        box-sizing: border-box;
        font-size: 13px;
        font-weight: 800;
        color: var(--text);
        user-select: none;
      }
      .tp-account-diag-summary::-webkit-details-marker {
        display: none;
      }
      .tp-account-diag-summary:is(.spatial-focus, :focus-visible) {
        border-radius: 10px;
      }
      .tp-account-diag-summary-left {
        gap: 7px;
        min-width: 0;
      }
      .tp-account-diag-summary-right {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        flex-shrink: 0;
      }
      .tp-account-diag-chevron {
        font-size: 12px;
        color: var(--muted);
        transition: transform 0.16s ease;
      }
      body[data-device="tv"] .tp-account-diag-chevron {
        transition: none !important;
      }
      .tp-account-diag-details[open] .tp-account-diag-chevron {
        transform: rotate(180deg);
      }
      .tp-account-diag-pill {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 3px 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
        border: 1px solid transparent;
      }
      .tp-account-diag-pill.is-ok {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.42);
        color: #34d399;
      }
      .tp-account-diag-pill.is-warn {
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(245, 158, 11, 0.44);
        color: #fbbf24;
      }
      .tp-account-diag-pill.is-err {
        background: rgba(239, 68, 68, 0.16);
        border-color: rgba(239, 68, 68, 0.44);
        color: #f87171;
      }
      body[data-theme="light"] .tp-account-diag-pill.is-ok {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .tp-account-diag-pill.is-warn {
        background: #fef3c7;
        border-color: #d97706;
        color: #92400e;
      }
      body[data-theme="light"] .tp-account-diag-pill.is-err {
        background: #fee2e2;
        border-color: #dc2626;
        color: #991b1b;
      }
      .tp-account-diag-body {
        padding: 0 13px 13px 13px;
        border-top: 1px solid rgba(148, 163, 184, 0.16);
      }
      .tp-account-diag-list {
        display: flex;
        flex-direction: column;
        gap: 8px;
        margin-top: 10px;
      }
      .tp-account-diag-row {
        display: flex;
        align-items: center;
        gap: 10px;
        padding: 9px 10px;
        border-radius: 10px;
        background: rgba(15, 23, 42, 0.46);
        border: 1px solid rgba(148, 163, 184, 0.18);
      }
      .tp-account-diag-row.is-err {
        border-color: rgba(239, 68, 68, 0.38);
        background: rgba(239, 68, 68, 0.07);
      }
      .tp-account-diag-row.is-warn {
        border-color: rgba(245, 158, 11, 0.34);
        background: rgba(245, 158, 11, 0.06);
      }
      body[data-theme="light"] .tp-account-diag-row {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .tp-account-diag-row.is-err {
        background: #fef2f2;
        border-color: #fca5a5;
      }
      body[data-theme="light"] .tp-account-diag-row.is-warn {
        background: #fffbeb;
        border-color: #fcd34d;
      }
      .tp-account-diag-dot {
        width: 9px;
        height: 9px;
        border-radius: 999px;
        flex-shrink: 0;
        background: #94a3b8;
      }
      .tp-account-diag-dot.is-ok {
        background: #10b981;
        box-shadow: 0 0 0 3px rgba(16, 185, 129, 0.18);
      }
      .tp-account-diag-dot.is-warn {
        background: #f59e0b;
        box-shadow: 0 0 0 3px rgba(245, 158, 11, 0.2);
      }
      .tp-account-diag-dot.is-err {
        background: #ef4444;
        box-shadow: 0 0 0 3px rgba(239, 68, 68, 0.2);
      }
      .tp-account-diag-text {
        min-width: 0;
        flex: 1;
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .tp-account-diag-label {
        font-size: 12px;
        font-weight: 800;
        color: var(--text);
        line-height: 1.25;
      }
      .tp-account-diag-detail {
        font-size: 11.5px;
        color: var(--muted);
        line-height: 1.35;
        word-break: break-word;
      }
      .tp-account-diag-action-btn {
        min-height: 36px;
        padding: 6px 11px;
        font-size: 11.5px;
        flex-shrink: 0;
      }
      .tp-account-diag-footer {
        margin-top: 10px;
        display: flex;
        justify-content: flex-end;
      }
      .tp-account-diag-copy-btn {
        width: 100%;
        justify-content: center;
        min-height: 44px;
        font-size: 12px;
        font-weight: 700;
      }
      .tp-account-diag-copy-btn.is-copied {
        border-color: rgba(16, 185, 129, 0.55);
        background: rgba(16, 185, 129, 0.16);
        color: #34d399;
      }
      body[data-theme="light"] .tp-account-diag-copy-btn.is-copied {
        background: #d1fae5;
        border-color: #059669;
        color: #065f46;
      }
      .tp-v1-hardware-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 800;
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(16, 185, 129, 0.16);
        border: 1px solid rgba(16, 185, 129, 0.45);
        color: #34d399;
      }
      body[data-theme="light"] .tp-v1-hardware-badge {
        background: #d1fae5;
        border-color: #059669;
        color: #065f46;
      }
