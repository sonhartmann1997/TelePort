      /* 100% Vollbild TelePort Kino-Spotlight: Unbeschnittene Cover/Backdrops am oberen Rand + weicher Top-Fade + Bild-Ausfüllung hinter der Top-Leiste */
      @keyframes heroSlideProgress {
        0% { transform: scaleX(0); }
        100% { transform: scaleX(1); }
      }
      @keyframes heroScrollChevronBounce {
        0%, 100% { transform: translate3d(0, 0, 0); opacity: 0.78; }
        50% { transform: translate3d(0, 5px, 0); opacity: 1; }
      }
      .hero-curtain-shell {
        display: grid;
        grid-template-rows: 1fr;
        opacity: 1;
        margin-top: calc(-1 * var(--sticky-header-height, 54px));
        margin-bottom: 0px;
        transition:
          grid-template-rows 0.42s cubic-bezier(0.22, 1, 0.36, 1),
          opacity 0.36s cubic-bezier(0.22, 1, 0.36, 1),
          margin-top 0.42s cubic-bezier(0.22, 1, 0.36, 1),
          margin-bottom 0.42s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .hero-curtain-shell.is-collapsed {
        grid-template-rows: 0fr;
        opacity: 0;
        margin-top: 0px !important;
        margin-bottom: 0px;
        pointer-events: none;
      }
      /* Bounce-Lock Fixierung: Bricht bei zu schnellem Wischen jede Zwischen-Dehnung ab und rastet verzögerungsfrei ein */
      .hero-curtain-shell.is-bounce-locked {
        transition:
          grid-template-rows 0.12s cubic-bezier(0.16, 1, 0.3, 1),
          opacity 0.1s cubic-bezier(0.16, 1, 0.3, 1),
          margin-top 0.12s cubic-bezier(0.16, 1, 0.3, 1),
          margin-bottom 0.12s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }
      .hero-curtain-shell.is-bounce-locked .hero-stage-wrap {
        --hero-rubber-y: 0px !important;
        --hero-scroll-fade: 0 !important;
      }
      .hero-curtain-shell.is-bounce-locked .hero-inner {
        transform: translate3d(0, 0, 0) !important;
      }
      /* Katalog & Filme unterhalb des 100%-Vollbild-Sliders: Gleiten als Vorhang auf scrollY = 0 + Gummiband-Widerstand an der Oberkante */
      #heroBannerSlot + .section {
        --catalog-rubber-y: 0px;
        transform: translate3d(0, var(--catalog-rubber-y, 0px), 0);
        transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
      }
      #heroBannerSlot + .section.is-rubber-dragging {
        transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.05s linear;
        will-change: transform;
      }
      #heroBannerSlot + .section.is-bounce-locked {
        --catalog-rubber-y: 0px !important;
        transform: translate3d(0, 0, 0) !important;
        transition: opacity 0.12s cubic-bezier(0.16, 1, 0.3, 1), transform 0.1s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }
      body.hero-slider-expanded #heroBannerSlot + .section {
        min-height: calc(100vh - 54px);
        min-height: calc(100svh - 54px);
        box-sizing: border-box;
        padding-bottom: 36px;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past) #heroBannerSlot + .section {
        opacity: 0;
        transform: translate3d(0, 18px, 0);
        pointer-events: none;
        max-height: 0;
        min-height: 0 !important;
        overflow: hidden;
        padding-top: 0 !important;
        padding-bottom: 0 !important;
        margin: 0 !important;
      }
      .hero-curtain-inner {
        overflow: hidden;
        min-height: 0;
      }
      .hero-stage-wrap {
        --ambi-1: 14, 165, 233;
        --ambi-2: 56, 189, 248;
        --ambi-3: 30, 64, 175;
        --hero-scroll-fade: 0;
        --hero-rubber-y: 0px;
        position: relative;
        margin: 0;
        z-index: 1;
        background: var(--bg);
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
      }
      /* Flackerfreie atmosphärische Farblicht-Ausfüllung ohne seitliche Scheinwerfer oder helle Blende */
      .hero-ambilight-glow,
      .hero-ambilight-beams {
        display: none !important;
      }
      /* Hardwarebeschleunigtes Scroll-Abdunklungs-Overlay (reines GPU-Opacity statt Live-Blur-Neuberechnung beim Scrollen) */
      .hero-scroll-dim-overlay {
        position: absolute;
        inset: 0;
        z-index: 3;
        pointer-events: none;
        background: var(--bg);
        opacity: var(--hero-scroll-fade, 0);
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        will-change: opacity;
      }
      body[data-theme="light"] .hero-scroll-dim-overlay,
      body[data-theme="light"] .detail-scroll-dim-overlay {
        background: #0b0c0f;
      }
      body.is-gesture-dragging,
      body.is-gesture-dragging * {
        user-select: none !important;
        -webkit-user-select: none !important;
        -moz-user-select: none !important;
      }
      .hero,
      .detail-hero-stage,
      .admin-drag-handle,
      #floatingImportStatusWidget {
        user-select: none;
        -webkit-user-select: none;
        -moz-user-select: none;
      }
      .admin-drag-handle {
        cursor: grab;
        touch-action: none;
      }
      .admin-drag-handle:hover {
        filter: brightness(1.06);
      }
      .admin-panel-dragging {
        box-shadow: 0 20px 54px rgba(0, 0, 0, 0.85), 0 0 0 1.5px rgba(56, 189, 248, 0.72) !important;
        transition: none !important;
      }
      #floatingImportStatusWidget.is-compact {
        width: auto !important;
        max-width: min(92vw, 340px) !important;
        padding: 6px 10px !important;
        border-radius: 999px !important;
      }
      .hero {
        position: relative;
        z-index: 1;
        margin: 0;
        min-height: 100vh;
        min-height: 100svh;
        height: 100svh;
        box-sizing: border-box;
        border-radius: 0;
        border: none;
        background: transparent;
        box-shadow: none;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        padding: calc(var(--sticky-header-height, 54px) + 16px) 28px 14px;
        overflow: hidden;
        touch-action: pan-x;
      }
      .hero:has(.expandable-desc-box.is-expanded) {
        touch-action: pan-x pan-y;
      }
      /* Scharfes Slider-Bild direkt unterhalb der oberen Suchleiste (top: 0) */
      .hero-backdrop-layer {
        position: absolute;
        inset: 0;
        background-image: var(--hero-bg-landscape, none);
        background-size: cover;
        background-position: center top;
        background-repeat: no-repeat !important;
        z-index: 0;
        pointer-events: none;
        opacity: 0;
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: opacity 0.45s cubic-bezier(0.22, 1, 0.36, 1);
        will-change: opacity;
      }
      .hero-backdrop-layer.is-poster-fallback,
      .detail-hero-stage:not([data-has-backdrop="1"]) .detail-backdrop-layer,
      .detail-hero-stage.is-poster-blur-backdrop .detail-backdrop-layer {
        background-image:
          var(--hero-bg-portrait, var(--hero-bg-landscape, none)),
          radial-gradient(circle at 72% 48%, rgba(var(--ambi-1, 14, 165, 233), 0.34) 0%, rgba(var(--ambi-2, 37, 99, 235), 0.16) 44%, rgba(4, 7, 15, 0.98) 82%) !important;
        background-size: cover, 100% 100% !important;
        background-position: center 22%, center center !important;
        background-repeat: no-repeat, no-repeat !important;
        background-color: #04070f !important;
        filter: blur(22px) saturate(1.18) brightness(0.58);
        transform: translate3d(0, var(--detail-parallax-y, 0px), 0) scale(1.12);
      }
      .hero-backdrop-layer.active-layer {
        opacity: 1;
        transform: translate3d(0, 0, 0);
      }
      /* Sanfter Kino-Fade (ohne obere Highlight-Blende, unten nahtlos in den Katalog) */
      .hero-scrim-layer {
        position: absolute;
        inset: 0;
        z-index: 1;
        pointer-events: none;
        background:
          linear-gradient(180deg, rgba(5, 8, 16, 0.22) 0%, rgba(5, 8, 16, 0) 48px),
          linear-gradient(0deg, var(--bg) 0%, rgba(6, 9, 17, 0.92) 9%, rgba(6, 9, 17, 0.44) 24%, rgba(6, 9, 17, 0.08) 42%, rgba(6, 9, 17, 0) 58%),
          linear-gradient(90deg, rgba(4, 7, 15, 0.84) 0%, rgba(4, 7, 15, 0.62) 22%, rgba(4, 7, 15, 0.28) 44%, rgba(4, 7, 15, 0.05) 64%, rgba(4, 7, 15, 0) 78%),
          linear-gradient(90deg, var(--bg) 0%, rgba(5, 8, 16, 0) 3%, rgba(5, 8, 16, 0) 97%, var(--bg) 100%);
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
      }
      /* Automatische Kontrast-Unterstützung bei extrem hellen Szenenbildern (wie Schnee/Eis in Interstellar) */
      .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(5, 8, 16, 0.42) 0%, rgba(5, 8, 16, 0) 96px),
          linear-gradient(0deg, var(--bg) 0%, rgba(5, 8, 16, 0.95) 11%, rgba(5, 8, 16, 0.52) 27%, rgba(5, 8, 16, 0.12) 45%, rgba(5, 8, 16, 0) 62%),
          linear-gradient(90deg, rgba(4, 7, 15, 0.92) 0%, rgba(4, 7, 15, 0.76) 26%, rgba(4, 7, 15, 0.42) 48%, rgba(4, 7, 15, 0.10) 68%, rgba(4, 7, 15, 0) 84%),
          linear-gradient(90deg, var(--bg) 0%, rgba(5, 8, 16, 0) 3%, rgba(5, 8, 16, 0) 97%, var(--bg) 100%);
      }
      /* Light-Mode Kino-Scrim: Rein dunkler Verlauf ohne schmutzige weiße Halo-Kanten durch var(--bg) */
      body[data-theme="light"] .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(6, 9, 17, 0.56) 0%, rgba(6, 9, 17, 0.18) 64px, rgba(6, 9, 17, 0) 118px),
          linear-gradient(0deg, rgba(6, 9, 17, 0.92) 0%, rgba(6, 9, 17, 0.58) 24%, rgba(6, 9, 17, 0.16) 46%, rgba(6, 9, 17, 0) 66%),
          linear-gradient(90deg, rgba(6, 9, 17, 0.86) 0%, rgba(6, 9, 17, 0.60) 24%, rgba(6, 9, 17, 0.24) 48%, rgba(6, 9, 17, 0) 74%);
      }
      body[data-theme="light"] .hero-stage-wrap.hero-bright-backdrop .hero-scrim-layer {
        background:
          linear-gradient(180deg, rgba(6, 9, 17, 0.64) 0%, rgba(6, 9, 17, 0.24) 68px, rgba(6, 9, 17, 0) 128px),
          linear-gradient(0deg, rgba(6, 9, 17, 0.95) 0%, rgba(6, 9, 17, 0.66) 26%, rgba(6, 9, 17, 0.22) 48%, rgba(6, 9, 17, 0) 68%),
          linear-gradient(90deg, rgba(6, 9, 17, 0.92) 0%, rgba(6, 9, 17, 0.72) 28%, rgba(6, 9, 17, 0.36) 50%, rgba(6, 9, 17, 0) 78%);
      }
      .hero-inner {
        position: relative;
        z-index: 2;
        width: 100%;
        flex: 1;
        display: flex;
        flex-direction: column;
        justify-content: flex-end;
        min-height: clamp(280px, 62svh, 600px);
        gap: 12px;
        transform: translate3d(0, var(--hero-rubber-y, 0px), 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        will-change: transform;
      }
      /* Hochkant-Ansicht (Portrait): Normale 2:3 Filmcover unbeschnitten; im Querformat (auch am Handy!) immer Backdrop */
      @media (orientation: portrait) {
        .hero-backdrop-layer,
        .hero-backdrop-layer.is-poster-fallback,
        .detail-hero-stage:not([data-has-backdrop="1"]) .detail-backdrop-layer {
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
      }
      .hero-widescreen-body {
        display: flex;
        align-items: flex-end;
        justify-content: flex-start;
        margin-top: auto;
        padding: 6px 0 4px;
      }
      .hero-content {
        position: relative;
        z-index: 2;
        min-width: 0;
        max-width: 600px;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 4px 0;
        transition: opacity 0.24s ease, transform 0.24s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .hero-content.hero-fade-step {
        opacity: 0.25;
        transform: translate3d(8px, 0, 0);
      }
      /* TelePort Kicker über dem großen Filmtitel (1:1 Basishöhe mit Detail-Kicker für sprungfreien Übergang) */
      .hero-kicker {
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 2.2px;
        text-transform: uppercase;
        color: rgba(241, 245, 249, 0.92);
        display: inline-flex;
        align-items: center;
        min-height: 24px;
        gap: 6px;
        margin-bottom: 1px;
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.95);
      }
      .hero-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        padding: 3px 10px;
        border-radius: 999px;
        text-transform: uppercase;
        letter-spacing: 0.4px;
      }
      .hero-badge.movie,
      .hero-badge.series { background: rgba(255, 255, 255, 0.14); border: 1px solid rgba(255, 255, 255, 0.24); color: #ffffff; }
      .hero-title {
        min-width: 0;
        width: 100%;
        margin-bottom: 2px;
      }
      .hero-title-text {
        font-size: var(--cinema-title-size);
        font-weight: 900;
        line-height: 1.05;
        color: #ffffff;
        letter-spacing: -0.02em;
        text-transform: uppercase;
        text-wrap: balance;
        text-shadow: 0 4px 20px rgba(0, 0, 0, 0.92), 0 1px 4px rgba(0, 0, 0, 0.9);
      }
      .cinema-clear-logo-wrap {
        position: relative;
        display: flex;
        align-items: flex-end;
        min-height: calc(clamp(44px, 7vh, 78px) * var(--scale-text));
        margin-bottom: 2px;
      }
      .cinema-clear-logo-fallback-title {
        display: none !important;
        width: 100%;
      }
      .cinema-clear-logo-wrap.is-logo-loading .cinema-clear-logo-fallback-title {
        display: flex !important;
      }
      .cinema-clear-logo-wrap.is-logo-ready .cinema-clear-logo-fallback-title {
        display: none !important;
      }
      .cinema-clear-logo {
        display: block;
        max-height: calc(clamp(54px, 8.8vh, 88px) * var(--scale-text));
        max-width: min(420px, 84vw);
        width: auto;
        height: auto;
        object-fit: contain;
        object-position: left bottom;
        filter: drop-shadow(0 6px 22px rgba(0, 0, 0, 0.92)) drop-shadow(0 2px 6px rgba(0, 0, 0, 0.86));
        user-select: none;
        -webkit-user-drag: none;
        transition: opacity 0.18s ease, transform 0.2s ease, filter 0.2s ease;
      }
      .cinema-clear-logo-wrap.is-logo-loading .cinema-clear-logo {
        position: absolute;
        left: 0;
        bottom: 0;
        opacity: 0;
        pointer-events: none;
      }
      .cinema-clear-logo-wrap.is-logo-ready .cinema-clear-logo {
        position: relative;
        opacity: 1;
      }
      .cinema-clear-logo:hover {
        transform: scale(1.015);
        filter: drop-shadow(0 8px 24px rgba(0, 0, 0, 0.94)) drop-shadow(0 2px 8px rgba(0, 0, 0, 0.88));
      }
      .hero-meta-clean {
        font-size: var(--cinema-meta-size);
        color: #f8fafc;
        margin-bottom: 4px;
        display: flex;
        gap: 7px;
        flex-wrap: wrap;
        align-items: center;
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.95);
      }
      .hero-meta-star {
        color: #fbbf24;
        font-weight: 900;
      }
      .hero-meta-sep {
        color: rgba(255, 255, 255, 0.5);
      }
      .hero-meta-year {
        cursor: pointer;
        color: #f8fafc;
      }
      .hero-meta-hd {
        font-size: calc(10px * var(--scale-text));
        font-weight: 900;
        letter-spacing: 0.6px;
        color: #e2e8f0;
        border: 1px solid rgba(255, 255, 255, 0.38);
        border-radius: 4px;
        padding: 0px 5px;
        line-height: 1.35;
        background: rgba(15, 23, 42, 0.45);
      }
      .hero-meta-genres {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        color: #cbd5e1;
      }
      .hero-meta-genre {
        cursor: pointer;
        color: #e2e8f0;
      }
      .hero-desc {
        font-size: var(--cinema-desc-size);
        color: rgba(241, 245, 249, 0.92);
        line-height: 1.55;
        margin-bottom: 10px;
        max-width: min(68ch, 100%);
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.96), 0 1px 3px rgba(0, 0, 0, 0.88);
      }
      /* Aufklappbare Kompakt-Scrollbox für Titelbeschreibungen: Offenes Design ohne Dauer-Rand, mit edler Shadowbox & Rand nur bei Hover/Select */
      .expandable-desc-box {
        position: relative;
        border-radius: 9px;
        border: 1px solid transparent;
        padding: 0;
        margin-left: 0;
        cursor: default;
        transition: background 0.2s ease, border-color 0.2s ease, padding 0.2s ease, box-shadow 0.2s ease;
        outline: none !important;
      }
      .expandable-desc-box.is-long-desc,
      .expandable-desc-box.is-expanded {
        cursor: pointer;
      }
      .expandable-desc-box.is-long-desc.spatial-focus,
      .expandable-desc-box.is-expanded.spatial-focus {
        background: rgba(11, 12, 15, 0.86);
        border-color: #38bdf8 !important;
        padding: 6px 10px 6px;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.48), 0 8px 22px rgba(0, 0, 0, 0.65) !important;
      }
      .expandable-desc-box.is-long-desc:hover .desc-expand-hint,
      .expandable-desc-box.is-long-desc.spatial-focus .desc-expand-hint {
        color: #ffffff;
        text-decoration: underline;
      }
      .expandable-desc-scroll {
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        word-break: break-word;
      }
      .expandable-desc-box.is-expanded {
        background: rgba(11, 12, 15, 0.88);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border-color: rgba(255, 255, 255, 0.12);
        padding: 8px 10px 6px;
        margin-left: 0;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
      }
      .expandable-desc-box.is-expanded .expandable-desc-scroll {
        display: block !important;
        -webkit-line-clamp: unset !important;
        max-height: 142px;
        overflow-y: auto;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-y !important;
        padding-right: 6px;
        overscroll-behavior: contain;
        scrollbar-width: thin;
        scrollbar-color: rgba(56, 189, 248, 0.65) rgba(15, 23, 42, 0.45);
      }
      .expandable-desc-box.is-expanded.has-more-below .expandable-desc-scroll {
        -webkit-mask-image: linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%);
        mask-image: linear-gradient(to bottom, #000 0%, #000 78%, transparent 100%);
      }
      .expandable-desc-box.is-expanded .expandable-desc-scroll::-webkit-scrollbar {
        width: 5px;
      }
      .expandable-desc-box.is-expanded .expandable-desc-scroll::-webkit-scrollbar-track {
        background: rgba(15, 23, 42, 0.45);
        border-radius: 999px;
      }
      .expandable-desc-box.is-expanded .expandable-desc-scroll::-webkit-scrollbar-thumb {
        background: rgba(56, 189, 248, 0.68);
        border-radius: 999px;
      }
      .desc-actions-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 8px;
        margin-top: 4px;
      }
      .desc-expand-hint {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        color: #7dd3fc;
        letter-spacing: 0.2px;
        user-select: none;
        opacity: 0.92;
      }
      .expandable-desc-box:not(.is-long-desc):not(.is-expanded) .desc-expand-hint {
        display: none;
      }
      .desc-translate-btn {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 2px 9px;
        border-radius: 999px;
        border: 1px solid rgba(56, 189, 248, 0.45);
        background: rgba(15, 23, 42, 0.72);
        color: #bae6fd;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.2px;
        cursor: pointer;
        transition: background 0.18s ease, border-color 0.18s ease, color 0.18s ease, transform 0.15s ease;
        user-select: none;
      }
      .desc-translate-btn:hover,
      .desc-translate-btn.spatial-focus {
        background: rgba(14, 165, 233, 0.28);
        border-color: #38bdf8;
        color: #ffffff;
        transform: translateY(-1px);
      }
      .desc-translate-btn.is-translated {
        border-color: rgba(52, 211, 153, 0.55);
        color: #a7f3d0;
      }
      .hero-actions-box {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .hero-btn-play {
        background: #ffffff;
        color: #090d16;
        border: 1px solid #ffffff;
        border-radius: 8px;
        padding: var(--cinema-btn-pad);
        font-size: var(--cinema-btn-font);
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.6);
        transition: transform 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
      }
      .hero-btn-play:not(.is-trailer-unavailable):hover,
      .hero-btn-play:not(.is-trailer-unavailable).spatial-focus,
      .hero-btn-play:not(.is-trailer-unavailable):focus-visible {
        background: #38bdf8;
        color: #090d16;
        border-color: #7dd3fc;
        transform: translateY(-1px) scale(1.03);
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.42), 0 8px 22px rgba(0, 0, 0, 0.72);
      }
      .hero-btn-play.is-trailer-unavailable {
        background: rgba(19, 21, 26, 0.68) !important;
        color: rgba(209, 213, 219, 0.9) !important;
        border: 1px solid rgba(255, 255, 255, 0.18) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.42);
      }
      .hero-btn-play.is-trailer-unavailable:hover,
      .hero-btn-play.is-trailer-unavailable.spatial-focus,
      .hero-btn-play.is-trailer-unavailable:focus-visible {
        background: rgba(34, 38, 47, 0.92) !important;
        color: #ffffff !important;
        border-color: rgba(255, 255, 255, 0.48) !important;
        transform: translateY(-1px) scale(1.03);
      }
      .hero-btn-info,
      .hero-btn-wishlist {
        background: rgba(19, 21, 26, 0.72);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 8px;
        padding: var(--cinema-btn-pad);
        font-size: var(--cinema-btn-font);
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
        transition: transform 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
      }
      .hero-btn-info:hover,
      .hero-btn-info.spatial-focus,
      .hero-btn-wishlist:hover,
      .hero-btn-wishlist.spatial-focus {
        background: rgba(34, 38, 47, 0.92);
        border-color: rgba(255, 255, 255, 0.52);
        color: #ffffff;
        transform: translateY(-1px) scale(1.03);
      }
      .hero-btn-wishlist.saved {
        background: rgba(16, 185, 129, 0.24);
        border-color: rgba(52, 211, 153, 0.72);
        color: #ecfdf5;
      }
      .hero-btn-wishlist.saved:hover,
      .hero-btn-wishlist.saved.spatial-focus {
        background: rgba(16, 185, 129, 0.38);
        border-color: rgba(52, 211, 153, 0.92);
        color: #ffffff;
      }
      /* Minimalistische TelePort-Punktleiste unten mittig + animierter "∨" Scroll-Hinweis-Pfeil (identische Basishöhe in Slider & Detailbühne) */
      .hero-bottom-bar {
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: flex-end;
        gap: 4px;
        width: 100%;
        min-height: 62px;
        padding-top: 2px;
        box-sizing: border-box;
      }
      .hero-scroll-down-hint {
        appearance: none;
        -webkit-appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(17, 19, 24, 0.72);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        color: rgba(248, 250, 252, 0.94);
        cursor: pointer;
        padding: 4px 14px 4px;
        border-radius: 999px;
        display: inline-flex;
        flex-direction: row;
        align-items: center;
        justify-content: center;
        gap: 6px;
        opacity: calc(1 - min(1, var(--hero-scroll-fade, 0) * 3.5));
        transition: color 0.18s ease, transform 0.18s ease, background 0.18s ease, border-color 0.18s ease, opacity 0.2s ease;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.52);
      }
      .hero-scroll-down-hint:hover,
      .hero-scroll-down-hint.spatial-focus {
        color: #0b0c0f;
        background: #ffffff;
        border-color: #ffffff;
        transform: translateY(2px) scale(1.04);
      }
      .hero-scroll-down-label {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 11px;
        font-weight: 700;
        letter-spacing: 0.2px;
        white-space: nowrap;
      }
      .hero-scroll-down-chevron {
        width: 16px;
        height: 10px;
        display: block;
        animation: heroScrollChevronBounce 2s ease-in-out infinite;
      }
      .hero-dots-nav {
        position: relative;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 4px 10px;
        border-radius: 999px;
        background: radial-gradient(ellipse at center, rgba(4, 7, 15, 0.62) 0%, rgba(4, 7, 15, 0.28) 75%, rgba(4, 7, 15, 0) 100%);
      }
      .hero-circle-arrow {
        width: 30px;
        height: 30px;
        padding: 0;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.26);
        background: rgba(15, 23, 42, 0.52);
        backdrop-filter: blur(8px);
        -webkit-backdrop-filter: blur(8px);
        color: #f8fafc;
        font-size: 15px;
        font-weight: 700;
        line-height: 1;
        cursor: pointer;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.15s ease;
      }
      .hero-circle-arrow:hover,
      .hero-circle-arrow.spatial-focus {
        background: rgba(255, 255, 255, 0.22);
        border-color: #ffffff;
        transform: scale(1.08);
      }
      .hero-dots-nav:has(.spatial-focus) {
        background: rgba(7, 11, 20, 0.78);
        box-shadow: 0 0 0 2px rgba(14, 165, 233, 0.45), 0 6px 18px rgba(0, 0, 0, 0.75);
      }
      .hero-dots-track {
        display: inline-flex;
        align-items: center;
        gap: 7px;
      }
      .hero-dot {
        position: relative;
        width: 6px;
        height: 6px;
        border-radius: 999px;
        padding: 0;
        border: none;
        background: rgba(255, 255, 255, 0.36);
        cursor: pointer;
        overflow: hidden;
        flex-shrink: 0;
        box-shadow: 0 1px 4px rgba(0, 0, 0, 0.65);
        transition: width 0.28s cubic-bezier(0.16, 1, 0.3, 1), background 0.2s ease, transform 0.2s ease;
      }
      .hero-dot:hover {
        background: rgba(255, 255, 255, 0.72);
        transform: scale(1.18);
      }
      .hero-dot.active {
        width: 24px;
        background: rgba(255, 255, 255, 0.35);
      }
      .hero-dot.spatial-focus {
        outline: 2px solid #38bdf8 !important;
        outline-offset: 3px;
        background: #ffffff !important;
      }
      .hero-thumb-progress {
        position: absolute;
        inset: 0;
        border-radius: 999px;
        overflow: hidden;
        opacity: 0;
        pointer-events: none;
      }
      .hero-dot.active .hero-thumb-progress {
        opacity: 1;
      }
      .hero-thumb-progress-fill {
        height: 100%;
        width: 100%;
        transform: scaleX(0);
        transform-origin: left center;
        border-radius: 999px;
        background: #ffffff;
        box-shadow: 0 0 8px rgba(255, 255, 255, 0.9);
      }
      .hero-dot.active .hero-thumb-progress-fill {
        animation: heroSlideProgress 7s linear forwards;
        will-change: transform;
      }
      .hero:hover .hero-dot.active .hero-thumb-progress-fill,
      .hero:focus-within .hero-dot.active .hero-thumb-progress-fill {
        animation-play-state: paused;
      }
      .hero-hide-btn {
        height: var(--top-bar-h, 38px) !important;
        min-height: var(--top-bar-h, 38px) !important;
        max-height: var(--top-bar-h, 38px) !important;
        box-sizing: border-box !important;
        background: rgba(255, 255, 255, 0.06);
        color: rgba(243, 244, 246, 0.94);
        border: 1px solid rgba(255, 255, 255, 0.10);
        border-radius: 10px;
        padding: 0 11px;
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        flex-shrink: 0;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.24);
        transform: translate3d(0, 0, 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
        transition: background-color 0.16s ease, border-color 0.2s ease, transform 0.15s ease, color 0.15s ease;
      }
      .hero-hide-btn.is-collapsed-state {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.24);
        color: #ffffff;
      }
      .hero-hide-btn:hover,
      .hero-hide-btn.spatial-focus {
        background: rgba(255, 255, 255, 0.14);
        color: #ffffff;
        border-color: rgba(255, 255, 255, 0.36);
        transform: translateY(-1px);
      }
      body[data-theme="light"] .hero-hide-btn {
        background: #f2f4f7;
        color: #111418;
        border-color: #d4d8e0;
        box-shadow: 0 1px 2px rgba(17, 20, 24, 0.05);
      }
      body[data-theme="light"] .hero-hide-btn.is-collapsed-state {
        background: #e6e9ef;
        border-color: #98a2b3;
        color: #111418;
      }
      body[data-theme="light"] .hero-hide-btn:hover,
      body[data-theme="light"] .hero-hide-btn.spatial-focus {
        background: #e6e9ef;
        color: #111418;
        border-color: #98a2b3;
        box-shadow: 0 2px 6px rgba(17, 20, 24, 0.08);
      }
      /* 1-Zeilen Spotlight-Strip (Legacy-Fallback) */
      .hero-collapsed-strip {
        margin: 6px 14px 2px;
        padding: 7px 12px;
        border-radius: 12px;
        background: #13151a;
        border: 1px solid rgba(255, 255, 255, 0.10);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
      }
      .hero-collapsed-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1 1 200px;
      }
      .hero-collapsed-thumb {
        width: 24px;
        height: 34px;
        border-radius: 5px;
        object-fit: cover;
        border: 1px solid rgba(255, 255, 255, 0.22);
        flex-shrink: 0;
      }
      .hero-collapsed-title {
        font-size: calc(12.5px * var(--scale-text));
        font-weight: 800;
        color: #ffffff;
        min-width: 0;
        flex: 1;
        cursor: pointer;
      }
      .hero-collapsed-title:hover {
        color: #38bdf8;
      }
      .hero-collapsed-meta {
        font-size: calc(11.5px * var(--scale-text));
        color: #94a3b8;
        white-space: nowrap;
        font-weight: 700;
      }
      .hero-collapsed-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      /* Visuelles "🌌 Welten & Reihen" Portal-Dock direkt unter der Filterleiste */
      .worlds-portal-tray {
        margin-top: 8px;
        padding-top: 8px;
        border-top: 1px solid rgba(148, 163, 184, 0.22);
        animation: fadeIn 0.16s ease;
      }
      .worlds-portal-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .worlds-search-input {
        flex: 1 1 180px;
        min-width: 150px;
        background: rgba(15, 23, 42, 0.65);
        border: 1px solid rgba(148, 163, 184, 0.32);
        color: var(--text);
        padding: 6px 10px;
        border-radius: 8px;
        font-size: calc(12px * var(--scale-text));
      }
      .worlds-portal-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(150px * var(--scale-menu))), 1fr));
        gap: 7px;
        max-height: 235px;
        overflow-y: auto;
        overflow-x: hidden;
        padding: 6px;
        box-sizing: border-box;
      }
      .world-portal-card {
        display: flex;
        align-items: center;
        gap: 9px;
        padding: 8px 10px;
        border-radius: 10px;
        background: #171a21;
        border: 1px solid rgba(255, 255, 255, 0.10);
        cursor: pointer;
        text-align: left;
        box-sizing: border-box;
        contain: layout style;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .world-portal-card.spatial-focus {
        border-color: var(--accent-primary);
        background: #1f242e;
        transform: none;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .world-portal-card:hover {
          border-color: var(--accent-primary);
          background: #1f242e;
          transform: none;
        }
      }
      .world-portal-icon {
        font-size: 20px;
        flex-shrink: 0;
        width: 32px;
        height: 32px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.07);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .world-portal-info {
        min-width: 0;
        flex: 1;
      }
      .world-portal-name {
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        color: #f8fafc;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .world-portal-sub {
        font-size: calc(10.5px * var(--scale-text));
        color: #94a3b8;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      @media (max-width: 960px) {
        header {
          --top-bar-h: 42px;
          padding: calc(6px + var(--tg-safe-top, 0px)) calc(8px + var(--tg-safe-right, 0px)) 6px calc(8px + var(--tg-safe-left, 0px));
          gap: 5px;
        }
        /* Mobilansicht: Nur klare Symbole ohne Text (☰, 🎬|📺, 💾, ▴) + ergonomische Touch-Höhe (42px) */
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
        /* Kompaktes Such-Pill im mobilen Ruhezustand: Nur Genre-Emoji ohne abgeschnittenen Text */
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
        header:not(.mobile-search-expanded) .search-input-wrap input {
          padding: 0 24px 0 7px;
          font-size: 12px;
        }
        /* 100% Vollbreiten-Expansion der mobilen Suchleiste bei Klick/Fokus */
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
          grid-template-columns: repeat(auto-fill, minmax(108px, 1fr));
        }
        .hero-curtain-shell:not(.is-collapsed) { margin-top: calc(-1 * var(--sticky-header-height, 54px)); margin-bottom: 0px; }
        .hero-stage-wrap { margin: 0; }
        .hero,
        .detail-hero-stage { min-height: 100vh; min-height: 100dvh; height: 100dvh; padding: calc(var(--sticky-header-height, 54px) + 10px) 14px 10px; border-radius: 0; }
        .hero-inner { min-height: clamp(320px, 64dvh, 540px); gap: 8px; }
        .hero-title-text { font-size: clamp(24px, 7vw, 34px); }
        .hero-desc { font-size: 12.5px; margin-bottom: 8px; }
        .hero-desc:not(.is-expanded) .expandable-desc-scroll { -webkit-line-clamp: 2; }
        .hero-desc.is-expanded .expandable-desc-scroll { max-height: 112px; }
        .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-action-primary-group .detail-btn-play-white, .detail-action-primary-group .detail-btn-glass { min-height: 42px; padding: 9px 14px; font-size: 12.5px; }
      }
      @media (max-width: 390px) {
        header {
          gap: 4px;
          padding-left: calc(6px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          padding-right: calc(6px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        }
        .hero,
        .detail-hero-stage {
          padding-left: calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          padding-right: calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
          padding-bottom: calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
        }
        .hero-btn-play, .hero-btn-info, .hero-btn-wishlist, .detail-action-primary-group .detail-btn-play-white, .detail-action-primary-group .detail-btn-glass {
          padding: 8px 11px;
          font-size: 12px;
        }
      }
      @media (max-height: 500px) {
        :root {
          --sticky-header-height: 44px;
        }
        header {
          --top-bar-h: 36px !important;
          padding-top: calc(3px + var(--tg-safe-top, 0px)) !important;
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
          padding: 6px 12px !important;
          font-size: 12px !important;
        }
      }
      @media (max-width: 480px) {
        header #headerBrandLogo {
          display: none !important;
        }
      }

      /* Navigation & Steuerung Übersicht (? Taste) */
      .tp-kb-help-backdrop {
        position: fixed;
        inset: 0;
        z-index: 12500;
        background: rgba(11, 12, 15, 0.78);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: calc(14px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
      }
      .tp-kb-help-card {
        width: min(560px, 100%);
        max-height: min(86dvh, 640px);
        overflow-y: auto;
        background: var(--bg-surface, #13151a);
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 16px;
        box-shadow: 0 24px 56px rgba(0, 0, 0, 0.72);
        padding: 20px 22px;
        color: var(--text-main, #f3f4f6);
      }
      .tp-kb-help-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        padding-bottom: 12px;
        margin-bottom: 14px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
      }
      .tp-kb-help-title-wrap {
        display: flex;
        align-items: center;
        gap: 9px;
        min-width: 0;
      }
      .tp-kb-help-icon {
        font-size: 18px;
      }
      .tp-kb-help-title {
        font-size: 16px;
        font-weight: 800;
        letter-spacing: -0.01em;
        color: var(--text-main, #f3f4f6);
        margin: 0;
      }
      .tp-kb-help-close-btn {
        cursor: pointer;
      }
      .tp-kb-help-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(230px, 1fr));
        gap: 12px;
      }
      .tp-kb-help-section {
        background: var(--bg-surface-elevated, #1a1d24);
        border: 1px solid rgba(255, 255, 255, 0.07);
        border-radius: 10px;
        padding: 12px 14px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tp-kb-help-sec-title {
        font-size: 11.5px;
        font-weight: 800;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: var(--accent-primary, #38bdf8);
        margin-bottom: 2px;
      }
      .tp-kb-help-row {
        display: flex;
        align-items: baseline;
        justify-content: space-between;
        gap: 10px;
        font-size: 12.5px;
      }
      .tp-kb-keys {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 11.5px;
        font-weight: 700;
        padding: 2px 7px;
        border-radius: 6px;
        background: var(--bg-surface-hover, #22262f);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: var(--text-main, #f3f4f6);
        white-space: nowrap;
      }
      .tp-kb-desc {
        color: var(--text-muted, #9ca3af);
        text-align: right;
      }
      .tp-kb-help-close-btn.spatial-focus {
        outline: 2px solid #38bdf8;
        outline-offset: 2px;
      }
      body[data-theme="light"] .tp-kb-help-backdrop {
        background: rgba(15, 23, 42, 0.45);
      }
      body[data-theme="light"] .tp-kb-help-card {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.12);
        color: #0f172a;
        box-shadow: 0 20px 48px rgba(15, 23, 42, 0.22);
      }
      body[data-theme="light"] .tp-kb-help-header {
        border-bottom-color: #e2e8f0;
      }
      body[data-theme="light"] .tp-kb-help-title {
        color: #0f172a;
      }
      body[data-theme="light"] .person-spotlight-header {
        border-bottom-color: rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] .tp-kb-help-section {
        background: #f8fafc;
        border-color: rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .tp-kb-keys {
        background: #e2e8f0;
        border-color: rgba(15, 23, 42, 0.14);
        color: #0f172a;
      }

      .section { position: relative; z-index: 5; padding: 10px 14px; overflow: visible; }
      .section-title { font-size: calc(14.5px * var(--scale-text)); font-weight: 800; letter-spacing: -0.012em; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; color: #f3f4f6; }
      .mode-bar { display: flex; gap: 6px; flex-wrap: wrap; padding: 6px 0; align-items: center; }

      /* Flache, edle Glas-Filterleiste im Apple TV+ / Kino-Look */
      .floating-filter-bar {
        background: rgba(19, 21, 26, 0.86);
        backdrop-filter: blur(18px) saturate(1.2);
        -webkit-backdrop-filter: blur(18px) saturate(1.2);
        border: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 12px;
        padding: 8px 12px;
        margin: 6px 0 14px;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.30);
      }
      .ff-controls-grid {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
      }
      .ff-controls-grid > .btn {
        height: calc(34px * var(--scale-menu));
        box-sizing: border-box;
        border-radius: 9px;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.10);
        color: #e5e7eb;
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 700;
        letter-spacing: -0.005em;
        padding: 0 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
      }
      .ff-controls-grid > .btn .ff-btn-label {
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .ff-controls-grid > .btn:hover {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(255, 255, 255, 0.24);
        color: #ffffff;
      }
      .ff-controls-grid > .btn.spatial-focus {
        background: rgba(14, 165, 233, 0.22);
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px #38bdf8;
        color: #ffffff;
      }
      body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-spotlight-return-btn):not(.ff-quick-reset-btn) {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-spotlight-return-btn):not(.ff-quick-reset-btn):hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .ff-controls-grid > .btn:not(.red):not(.danger):not(.blue):not(.green):not(.purple):not(.amber):not(.active):not(.ff-spotlight-return-btn):not(.ff-quick-reset-btn).spatial-focus {
        background: #bae6fd;
        border-color: #0284c7;
        color: #0c4a6e;
        box-shadow: 0 0 0 2.5px #0284c7, 0 0 12px rgba(2, 132, 199, 0.32);
      }
      @media (max-width: 640px) {
        .ff-controls-grid {
          display: grid;
          grid-template-columns: 1fr 1fr;
          gap: 8px;
        }
        .ff-controls-grid > select,
        .ff-controls-grid > .btn {
          width: 100%;
          min-width: 0;
          min-height: calc(42px * var(--scale-menu));
          height: auto;
          padding-left: 10px;
          padding-right: 10px;
          justify-content: center;
          overflow: hidden;
          text-overflow: ellipsis;
        }
        .sort-select,
        .mode-filter-select,
        .new-filter-select {
          min-height: calc(42px * var(--scale-menu));
          height: auto;
        }
        .ff-tab-btn {
          min-height: calc(42px * var(--scale-menu));
          padding: calc(8px * var(--scale-menu)) calc(12px * var(--scale-menu));
        }
      }
      @media (pointer: coarse) {
        body:not([data-device="tv"]) .ff-controls-grid > select,
        body:not([data-device="tv"]) .ff-controls-grid > .btn,
        body:not([data-device="tv"]) .sort-select,
        body:not([data-device="tv"]) .mode-filter-select,
        body:not([data-device="tv"]) .new-filter-select,
        body:not([data-device="tv"]) .ff-tab-btn {
          min-height: calc(44px * var(--scale-menu));
          height: auto;
        }
        body:not([data-device="tv"]) .wl-az-btn {
          min-width: 36px;
          height: 36px;
        }
      }
      .ff-top-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; flex-wrap: wrap; }
      .ff-dropdown-tabs { display: flex; align-items: center; gap: 5px; flex-wrap: wrap; flex: 1; }
      .ff-tab-btn {
        background: rgba(255,255,255,0.06);
        color: #e2e8f0;
        border: 1px solid rgba(255,255,255,0.1);
        border-radius: 8px;
        padding: calc(5px * var(--scale-menu)) calc(9px * var(--scale-menu));
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .ff-tab-btn:hover { background: rgba(14, 165, 233, 0.14); border-color: rgba(56, 189, 248, 0.35); }
      .ff-tab-btn.open { background: rgba(2, 132, 199, 0.28); border-color: #38bdf8; color: #fff; box-shadow: 0 3px 12px rgba(2, 132, 199, 0.25); }
      .ff-tab-btn.has-inc { border-color: var(--inc-border); background: var(--inc-bg); color: var(--inc-text); }
      .ff-tab-btn.has-exc { border-color: var(--exc-border); }
      body[data-theme="light"] .ff-tab-btn.open:hover {
        background: #bae6fd;
        border-color: #0284c7;
        color: #0c4a6e;
      }
      body[data-theme="light"] .ff-tab-btn.has-inc:hover {
        background: rgba(16, 185, 129, 0.22);
        border-color: #059669;
        color: #065f46;
      }

      /* Kompakte einheitliche 34px Glas-Dropdowns für Modus, Anbieter & Sortierung (exakt bündig mit .ff-controls-grid > .btn) */
      .sort-select,
      .mode-filter-select,
      .new-filter-select {
        height: calc(34px * var(--scale-menu));
        box-sizing: border-box;
        background-color: rgba(255, 255, 255, 0.05);
        color: #e2e8f0;
        border: 1px solid rgba(255, 255, 255, 0.11);
        border-radius: 9px;
        padding: 0 calc(10px * var(--scale-menu));
        font-size: calc(11.5px * var(--scale-menu));
        font-weight: 700;
        cursor: pointer;
        outline: none;
        color-scheme: dark;
        transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
      }
      .sort-select option,
      .mode-filter-select option,
      .new-filter-select option {
        background-color: #16181f;
        color: #f3f4f6;
      }
      .sort-select:hover,
      .mode-filter-select:hover,
      .mode-filter-select.active-mode,
      .new-filter-select:hover,
      .new-filter-select.active-new {
        border-color: rgba(255, 255, 255, 0.28);
        background-color: rgba(255, 255, 255, 0.11);
        color: #ffffff;
      }
      .sort-select.spatial-focus,
      .mode-filter-select.spatial-focus,
      .new-filter-select.spatial-focus {
        border-color: #38bdf8;
        background-color: rgba(14, 165, 233, 0.22);
        box-shadow: 0 0 0 2px #38bdf8;
        color: #ffffff;
      }

      /* Direkt-Auswahl-Grid in der Sidebar (Farbkennung für Aktiviert vs. Gesperrt, 100% Zoom-fest) */
      .direct-filter-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(min(100%, calc(165px * var(--scale-menu))), 1fr));
        gap: 6px;
        margin-top: 6px;
      }
      .direct-filter-card {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        background: rgba(255,255,255,0.06);
        border: 1px solid rgba(255,255,255,0.12);
        border-radius: 9px;
        padding: calc(5.5px * var(--scale-menu)) calc(8px * var(--scale-menu));
        contain: layout style;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease;
      }
      .direct-filter-card.state-inc { background: var(--inc-bg); border-color: var(--inc-border); }
      .direct-filter-card.state-exc { background: var(--exc-bg); border-color: var(--exc-border); }
      .df-label {
        flex: 1;
        min-width: 0;
        display: inline-flex;
        align-items: center;
        gap: 7px;
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        color: #f1f5f9;
        padding: 2px 3px;
        line-height: 1.3;
        cursor: default;
        user-select: none;
        pointer-events: none;
        white-space: normal;
        word-break: break-word;
      }
      .direct-filter-card.state-inc .df-label { color: var(--inc-text); }
      .direct-filter-card.state-exc .df-label { color: var(--exc-text); text-decoration: line-through; }
      .df-actions { display: inline-flex; align-items: center; gap: 4px; flex-shrink: 0; }
      .df-btn {
        border: 1px solid rgba(255,255,255,0.15);
        background: rgba(0,0,0,0.35);
        color: #cbd5e1;
        border-radius: 6px;
        width: 26px;
        height: 26px;
        padding: 0;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 900;
        line-height: 1;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease, transform 0.12s ease, box-shadow 0.12s ease;
      }
      .df-btn .df-ico-cur { display: inline-flex; align-items: center; justify-content: center; }
      .df-btn .df-ico-sel { display: none; align-items: center; justify-content: center; }
      .df-btn.inc:hover, .df-btn.inc.active { background: var(--inc-solid); border-color: var(--inc-border); color: #fff; }
      .df-btn.exc:hover, .df-btn.exc.active { background: var(--exc-solid); border-color: var(--exc-border); color: #fff; }
      /* Im aktivierten Zustand gibt die Selektion (Fokus / Hover) direkt Neutral (○) vor; kein doppeltes Aktivieren */
      .df-btn.is-neutral-on-select:hover,
      .df-btn.is-neutral-on-select.spatial-focus {
        background: rgba(148, 163, 184, 0.32) !important;
        border-color: #f8fafc !important;
        color: #ffffff !important;
      }
      body[data-theme="light"] .df-btn.is-neutral-on-select:hover,
      body[data-theme="light"] .df-btn.is-neutral-on-select.spatial-focus {
        background: #e2e8f0 !important;
        border-color: #64748b !important;
        color: #0f172a !important;
      }
      .df-btn.is-neutral-on-select:hover .df-ico-cur,
      .df-btn.is-neutral-on-select.spatial-focus .df-ico-cur {
        display: none;
      }
      .df-btn.is-neutral-on-select:hover .df-ico-sel,
      .df-btn.is-neutral-on-select.spatial-focus .df-ico-sel {
        display: inline-flex;
      }

      .ff-active-pills {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .ff-label { font-size: calc(11.5px * var(--scale-text)); font-weight: 700; color: #94a3b8; display: inline-flex; align-items: center; gap: 4px; }
      /* Reine Farbkennung bei aktiven Filtern (ohne überflüssiges Text-Präfix) */
      .f-pill {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        padding: 4px 10px;
        border-radius: 999px;
        cursor: pointer;
        border: 1px solid transparent;
        transition: transform 0.12s, background 0.14s;
      }
      .f-pill:hover { transform: translateY(-1px); }
      .f-pill.inc { background: var(--inc-bg); color: var(--inc-text); border-color: var(--inc-border); }
      .f-pill.exc { background: var(--exc-bg); color: var(--exc-text); border-color: var(--exc-border); text-decoration: line-through; }
      .f-pill.neutral { background: rgba(255,255,255,0.08); color: #e2e8f0; border-color: rgba(255,255,255,0.18); }

      .sort-group {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        background: #16181f;
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 999px;
        padding: 3px 6px;
        flex-wrap: wrap;
      }
      .sort-group-label { font-size: calc(10.5px * var(--scale-text)); font-weight: 800; color: #9ca3af; padding: 0 5px; text-transform: uppercase; }
      .sort-chip { background: transparent; color: #d1d5db; border: 0; border-radius: 999px; padding: 4px 8px; font-size: calc(11px * var(--scale-text)); font-weight: 700; cursor: pointer; }
      .sort-chip.active { background: #f3f4f6; color: #0b0c0f; }

      /* Ruhige 2:3 Katalog-Filmcover: Freies Poster + klare Titel- & Info-Zeile ruhig darunter */
      .carousel {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(calc(136px * var(--scale-cover)), 1fr));
        column-gap: calc(6px * var(--scale-cover));
        row-gap: calc(12px * var(--scale-cover));
        align-items: start;
        padding: 10px 6px 14px;
        overflow: visible;
      }
      .card {
        background: transparent;
        border: none;
        border-radius: 12px;
        padding: 5px 3px 2px;
        overflow: visible;
        cursor: pointer;
        box-shadow: none;
        display: flex;
        flex-direction: column;
        position: relative;
        outline: none !important;
        touch-action: pan-y;
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      .card * {
        -webkit-touch-callout: none;
        -webkit-user-select: none;
        user-select: none;
      }
      .card-poster-wrap {
        position: relative;
        width: 100%;
        aspect-ratio: 2 / 3;
        border-radius: 12px;
        overflow: hidden;
        background: linear-gradient(110deg, #16181f 25%, #20242d 48%, #16181f 72%);
        background-size: 200% 100%;
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.10), 0 6px 18px rgba(0, 0, 0, 0.42);
        transition: transform 180ms cubic-bezier(0.16, 1, 0.3, 1), border-color 160ms ease, box-shadow 180ms cubic-bezier(0.16, 1, 0.3, 1);
        touch-action: pan-y;
      }
      .card.spatial-focus .card-poster-wrap {
        border-color: #38bdf8;
        transform: translateY(-2px);
        box-shadow: 0 0 0 2.5px #38bdf8, 0 14px 28px rgba(0, 0, 0, 0.62);
      }
      .grid .card,
      .carousel .card {
        content-visibility: auto;
        contain-intrinsic-size: auto 245px;
      }
      .grid .card.spatial-focus,
      .grid .card:hover,
      .carousel .card.spatial-focus,
      .carousel .card:hover {
        content-visibility: visible;
      }
      .card.spatial-focus {
        z-index: 12;
      }
      .card:active .card-poster-wrap {
        transform: translateY(-1px) scale(0.985);
      }
      .card-poster-wrap img,
      .card > img {
        width: 100%;
        height: 100%;
        object-fit: cover;
        background: #0f172a;
        display: block;
        pointer-events: none;
        -webkit-user-drag: none;
        -webkit-touch-callout: none;
        user-select: none;
        transition: opacity 0.24s ease, transform 240ms cubic-bezier(0.16, 1, 0.3, 1);
      }
      .card.spatial-focus .card-poster-wrap img {
        transform: scale(1.035);
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap {
          border-color: #38bdf8;
          transform: translateY(-2px);
          box-shadow: 0 0 0 2.5px #38bdf8, 0 14px 28px rgba(0, 0, 0, 0.62);
        }
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover {
          z-index: 12;
        }
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap img {
          transform: scale(1.035);
        }
      }
      .card-poster-wrap img.lazy-cover-img.is-loading {
        opacity: 1;
      }
      .card-poster-wrap img.lazy-cover-img.is-loaded {
        opacity: 1;
      }
      .card-poster-wrap img.is-poster-broken {
        opacity: 0 !important;
      }
      .card-poster-wrap.has-poster-fallback {
        background: radial-gradient(circle at 50% 34%, rgba(255, 255, 255, 0.06) 0%, #16181f 74%);
      }
      .card-poster-wrap.has-poster-fallback::before {
        content: "";
        position: absolute;
        inset: 0;
        margin: auto;
        width: 34px;
        height: 34px;
        opacity: 0.36;
        pointer-events: none;
        background: center / contain no-repeat url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23cbd5e1' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='4' width='20' height='16' rx='2.5'/%3E%3Cpath d='M7 4v16M17 4v16M2 9.5h5M17 9.5h5M2 14.5h5M17 14.5h5'/%3E%3C/svg%3E");
      }
      body[data-theme="light"] .card-poster-wrap.has-poster-fallback {
        background: radial-gradient(circle at 50% 34%, rgba(17, 20, 24, 0.05) 0%, #e6e9ef 74%);
      }
      body[data-theme="light"] .card-poster-wrap.has-poster-fallback::before {
        opacity: 0.45;
        background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23475569' stroke-width='1.6' stroke-linecap='round' stroke-linejoin='round'%3E%3Crect x='2' y='4' width='20' height='16' rx='2.5'/%3E%3Cpath d='M7 4v16M17 4v16M2 9.5h5M17 9.5h5M2 14.5h5M17 14.5h5'/%3E%3C/svg%3E");
      }
      .card-top-left-stack {
        position: absolute;
        top: 7px;
        left: 7px;
        z-index: 4;
        display: flex;
        align-items: center;
        gap: 5px;
        pointer-events: none;
      }
      .card-rank-badge {
        font-size: calc(10px * var(--scale-text));
        font-weight: 900;
        padding: 2px 7px;
        border-radius: 6px;
        background: rgba(17, 20, 24, 0.90);
        color: #ffffff;
        box-shadow: 0 3px 10px rgba(0, 0, 0, 0.72);
        border: 1px solid rgba(255, 255, 255, 0.22);
        letter-spacing: 0.2px;
      }
      .card-type-badge {
        font-size: calc(9px * var(--scale-text));
        font-weight: 800;
        padding: 2px 6px;
        border-radius: 6px;
        background: rgba(10, 14, 24, 0.9);
        color: #fff;
        border: 1px solid rgba(255,255,255,0.2);
        pointer-events: auto;
      }
      /* Minimaler grüner VIP-Punkt oben links auf dem Cover */
      .card-vip-dot {
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #10b981;
        border: 1.5px solid #ffffff;
        box-shadow: 0 0 8px rgba(16, 185, 129, 0.92), 0 2px 5px rgba(0, 0, 0, 0.78);
        display: inline-block;
        flex-shrink: 0;
        pointer-events: auto;
      }
      /* Lesezeichen-Button oben rechts: im Ruhezustand ruhig ausgeblendet (außer wenn gespeichert), bei Maus-Hover oder Touch dezent sichtbar */
      .card-quick-save {
        position: absolute;
        top: 7px;
        right: 7px;
        width: 28px;
        height: 28px;
        border-radius: 999px;
        background: rgba(10, 15, 28, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.24);
        color: #fff;
        font-size: 12px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        z-index: 5;
        opacity: 0;
        pointer-events: none;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.48);
        transition: transform 0.16s cubic-bezier(0.16, 1, 0.3, 1), background 0.14s, opacity 0.16s ease, border-color 0.14s;
      }
      /* Dezenter runder Trailer-Play-Icon-Button unten rechts NUR bei Desktop-Maus-Hover (auf Touch & Tastatur/TV komplett unsichtbar) */
      .card-hover-play-btn {
        position: absolute;
        bottom: 8px;
        right: 8px;
        width: 30px;
        height: 30px;
        border-radius: 999px;
        background: rgba(8, 13, 26, 0.9);
        border: 1px solid rgba(255, 255, 255, 0.28);
        color: #ffffff;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        z-index: 5;
        opacity: 0;
        pointer-events: none;
        transform: translateY(4px) scale(0.92);
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.58);
        transition: opacity 0.16s cubic-bezier(0.16, 1, 0.3, 1), transform 0.16s cubic-bezier(0.16, 1, 0.3, 1), background 0.14s, border-color 0.14s;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-hover-play-btn {
          opacity: 1;
          pointer-events: auto;
          transform: translateY(0) scale(1);
        }
        .card-hover-play-btn:hover {
          background: #0284c7;
          border-color: #ffffff;
          transform: translateY(0) scale(1.1);
          box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.45), 0 6px 16px rgba(0, 0, 0, 0.68);
        }
      }
      @media (hover: none), (pointer: coarse) {
        .card-quick-save {
          opacity: 0.88;
          pointer-events: auto;
          width: 28px;
          height: 28px;
          font-size: 12px;
        }
        .card-hover-play-btn {
          display: none !important;
        }
      }
      body[data-device="tv"] .card-hover-play-btn,
      body.kb-nav-active .card-hover-play-btn,
      body.touch-nav-active .card-hover-play-btn {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .card.long-press-active .card-poster-wrap {
        transform: scale(0.96) !important;
        transition: transform 0.12s ease;
      }
      .card-quick-save.saved {
        opacity: 1;
        pointer-events: auto;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-quick-save {
          opacity: 1;
          pointer-events: auto;
        }
        body:not(.kb-nav-active):not(.touch-nav-active) .card.card-saved:hover .card-poster-wrap {
          border-color: #38bdf8;
        }
      }
      .card.card-saved .card-poster-wrap {
        border-color: rgba(16, 185, 129, 0.52);
      }
      .card.card-saved.spatial-focus .card-poster-wrap {
        border-color: #38bdf8;
      }
      .card-quick-save:hover,
      .card-quick-save.spatial-focus {
        opacity: 1;
        pointer-events: auto;
        transform: scale(1.12);
        background: #0ea5e9;
        color: #04101d;
        border-color: #fff;
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.5), 0 4px 12px rgba(0,0,0,0.75);
      }
      .card-quick-save.saved {
        background: #059669;
        border-color: #6ee7b7;
        color: #ffffff;
        font-weight: 900;
        box-shadow: 0 2px 8px rgba(0, 0, 0, 0.55);
      }
      @keyframes quickSavePop {
        0% { transform: scale(0.8); }
        45% { transform: scale(1.36); }
        75% { transform: scale(0.93); }
        100% { transform: scale(1); }
      }
      .card-quick-save.quick-save-pop {
        opacity: 1 !important;
        pointer-events: auto !important;
        animation: quickSavePop 0.35s cubic-bezier(0.34, 1.56, 0.64, 1) forwards;
      }
      .detail-collapse-btn {
        width: 100%;
        text-align: left;
        justify-content: space-between;
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: var(--text);
        padding: 8px 12px;
        border-radius: 8px;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        display: flex;
        align-items: center;
        margin: 8px 0;
      }
      .detail-collapse-btn:hover {
        background: rgba(255, 255, 255, 0.1);
        border-color: rgba(255, 255, 255, 0.25);
      }
      body[data-theme="light"] .detail-collapse-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-collapse-btn:hover {
        background: #e2e8f0;
        border-color: #94a3b8;
      }
      /* Aufgeräumte Detail-Modal Nutzer-Aktionsleiste & eigene kompakte Admin-Leiste */
      .modal-actions-row {
        display: flex;
        gap: 8px;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        padding-bottom: 12px;
        margin-bottom: 12px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      .modal-actions-primary {
        display: flex;
        gap: 7px;
        flex-wrap: wrap;
        align-items: center;
      }
      .modal-actions-tools {
        display: flex;
        gap: 5px;
        flex-wrap: wrap;
        align-items: center;
      }
      .btn-action-glass {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f8fafc;
        font-weight: 700;
        padding: 6px 12px;
        border-radius: 8px;
        font-size: calc(12px * var(--scale-text));
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
        text-decoration: none;
      }
      .btn-action-glass:hover,
      .btn-action-glass.spatial-focus {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.32);
        color: #ffffff;
      }
      .btn-action-glass.saved,
      .btn-action-glass.green {
        background: rgba(16, 185, 129, 0.16);
        border-color: rgba(16, 185, 129, 0.45);
        color: #6ee7b7;
      }
      .btn-tool-quiet {
        background: rgba(255, 255, 255, 0.035);
        border: 1px solid rgba(255, 255, 255, 0.09);
        color: #94a3b8;
        font-weight: 600;
        padding: 5px 9px;
        border-radius: 7px;
        font-size: calc(11.5px * var(--scale-text));
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .btn-tool-quiet:hover,
      .btn-tool-quiet.spatial-focus {
        background: rgba(255, 255, 255, 0.1);
        border-color: rgba(255, 255, 255, 0.24);
        color: #f8fafc;
      }
      /* Edle einzeilige Metadaten- & Genre-Leisten im Detail-Header (Apple TV+ / Netflix Stil) */
      .modal-meta-inline {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px;
        font-size: calc(12.5px * var(--scale-text));
        font-weight: 600;
        color: #cbd5e1;
        line-height: 1.4;
      }
      .modal-meta-item {
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .modal-meta-item.clickable {
        cursor: pointer;
        transition: color 0.14s ease;
      }
      .modal-meta-item.clickable:hover,
      .modal-meta-item.clickable.spatial-focus {
        color: #ffffff;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      .modal-meta-rating {
        color: #fbbf24;
        font-weight: 800;
      }
      .modal-meta-fsk {
        padding: 1px 6px;
        border-radius: 4px;
        border: 1px solid rgba(255, 255, 255, 0.28);
        background: rgba(255, 255, 255, 0.06);
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        color: #e2e8f0;
        letter-spacing: 0.2px;
      }
      .modal-meta-dot {
        color: rgba(148, 163, 184, 0.55);
        font-weight: 900;
        user-select: none;
      }
      .modal-genre-inline {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 6px;
        font-size: calc(12px * var(--scale-text));
        color: #94a3b8;
      }
      .modal-genre-link {
        color: #e2e8f0;
        font-weight: 600;
        cursor: pointer;
        transition: color 0.14s ease;
      }
      .modal-genre-link:hover,
      .modal-genre-link.spatial-focus {
        color: #ffffff;
        text-decoration: underline;
        text-underline-offset: 3px;
      }
      /* Kompakter integrierter Versandziel-Umschalter (in Staffel-Zeile oder Film-Header) */
      .delivery-inline-wrap {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .delivery-inline-pills {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 3px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.1);
        flex-wrap: wrap;
      }
      .delivery-inline-label {
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        color: #94a3b8;
        padding: 0 6px 0 5px;
        white-space: nowrap;
      }
      .delivery-pill-btn {
        background: transparent;
        border: 1px solid transparent;
        color: #94a3b8;
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        padding: 3px 8px;
        border-radius: 6px;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
        white-space: nowrap;
      }
      .delivery-pill-btn:hover {
        color: #f8fafc;
        background: rgba(255, 255, 255, 0.06);
      }
      .delivery-pill-btn.active {
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.22);
        color: #ffffff;
      }
      .delivery-config-drawer {
        padding: 10px 12px;
        border-radius: 10px;
        background: rgba(19, 21, 26, 0.94);
        border: 1px solid rgba(148, 163, 184, 0.2);
        margin-top: 4px;
        margin-bottom: 6px;
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
      }
      .detail-delivery-chip-btn {
        gap: 6px;
      }
      .detail-delivery-chip-btn.is-open {
        background: rgba(56, 189, 248, 0.2) !important;
        border-color: rgba(56, 189, 248, 0.6) !important;
        color: #e0f2fe !important;
      }
      .detail-delivery-chip-btn.needs-config {
        border-color: rgba(245, 158, 11, 0.65) !important;
        color: #fde68a !important;
      }
      .detail-delivery-chip-caret {
        font-size: 10px;
        opacity: 0.78;
        margin-left: 1px;
      }
      .detail-delivery-popover {
        margin-top: 6px;
        padding: 12px 14px;
        border-radius: 10px;
        background: rgba(19, 21, 26, 0.94);
        border: 1px solid rgba(148, 163, 184, 0.22);
        color: #f3f4f6;
        --muted: #9ca3af;
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.55);
        max-width: min(560px, 100%);
      }
      .detail-delivery-popover .tma-input {
        background: rgba(11, 12, 15, 0.85);
        border-color: rgba(148, 163, 184, 0.25);
        color: #f3f4f6;
      }
      .detail-delivery-popover .tma-input::placeholder {
        color: rgba(156, 163, 175, 0.72);
      }
      .detail-delivery-popover .delivery-pill-btn {
        background: rgba(255, 255, 255, 0.08);
        border-color: rgba(255, 255, 255, 0.16);
        color: #e5e7eb;
      }
      .detail-delivery-popover .delivery-pill-btn.active {
        background: rgba(56, 189, 248, 0.22);
        border-color: rgba(56, 189, 248, 0.65);
        color: #e0f2fe;
      }
      .detail-delivery-popover-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
        margin-bottom: 8px;
      }
      .detail-delivery-popover-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        margin-bottom: 8px;
        padding-bottom: 8px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .detail-delivery-popover {
        background: rgba(255, 255, 255, 0.97);
        border-color: #cbd5e1;
        color: #0f172a;
        --muted: #475569;
        box-shadow: 0 14px 36px rgba(15, 23, 42, 0.16);
      }
      body[data-theme="light"] .detail-delivery-popover .tma-input {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-delivery-popover .tma-input::placeholder {
        color: #64748b;
      }
      body[data-theme="light"] .detail-delivery-popover .delivery-pill-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-delivery-popover .delivery-pill-btn.active {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .detail-delivery-popover-row {
        border-bottom-color: #e2e8f0;
      }
      .stream-row-main-col {
        display: flex;
        flex-direction: column;
        gap: 3px;
        min-width: 0;
        flex: 1 1 220px;
      }
      .stream-row-meta-badges,
      .stream-flat-meta-line {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        font-size: calc(12px * var(--scale-text));
        color: #9ca3af;
        font-variant-numeric: tabular-nums;
        line-height: 1.35;
      }
      body[data-theme="light"] .stream-row-meta-badges,
      body[data-theme="light"] .stream-flat-meta-line {
        color: #475569;
      }
      .stream-flat-lead {
        font-weight: 800;
        color: #f3f4f6;
        letter-spacing: 0.1px;
      }
      body[data-theme="light"] .stream-flat-lead {
        color: #111418;
      }
      .stream-flat-sep {
        opacity: 0.45;
        user-select: none;
      }
      .stream-flat-status {
        font-weight: 700;
        color: #34d399;
      }
      .stream-flat-status.next {
        color: #38bdf8;
      }
      .stream-flat-status.autofill {
        color: #fbbf24;
      }
      body[data-theme="light"] .stream-flat-status {
        color: #059669;
      }
      body[data-theme="light"] .stream-flat-status.next {
        color: #0284c7;
      }
      body[data-theme="light"] .stream-flat-status.autofill {
        color: #b45309;
      }
      .stream-raw-filename {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
        font-size: calc(11px * var(--scale-text));
        line-height: 1.35;
        color: #9ca3af;
        opacity: 0.84;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: 100%;
        user-select: text;
        -webkit-user-select: text;
      }
      .stream-row-drawer .stream-raw-filename-full {
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace;
        font-size: calc(11px * var(--scale-text));
        line-height: 1.4;
        color: #d1d5db;
        word-break: break-all;
        user-select: text;
        -webkit-user-select: text;
      }
      body[data-theme="light"] .stream-raw-filename {
        color: #475569;
        opacity: 0.9;
      }
      body[data-theme="light"] .stream-row-drawer .stream-raw-filename-full {
        color: #1e293b;
      }
      .ep-stream-meta-inline {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        font-size: calc(11.5px * var(--scale-text));
        color: #9ca3af;
        font-variant-numeric: tabular-nums;
      }
      body[data-theme="light"] .ep-stream-meta-inline {
        color: #475569;
      }
      .stream-flat-list {
        display: flex;
        flex-direction: column;
        border-top: 1px solid rgba(255, 255, 255, 0.07);
      }
      body[data-theme="light"] .stream-flat-list {
        border-top-color: rgba(17, 20, 24, 0.08);
      }
      .stream-flat-list.is-single {
        border-top: none;
      }
      .stream-row-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .stream-more-btn {
        background: transparent;
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #9ca3af;
        min-height: 34px;
        min-width: 34px;
        padding: 0 9px;
        border-radius: 8px;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .stream-more-btn:hover,
      .stream-more-btn.spatial-focus,
      .stream-more-btn.is-open {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(56, 189, 248, 0.55);
        color: #f3f4f6;
      }
      body[data-theme="light"] .stream-more-btn {
        border-color: #d4d8e0;
        color: #475569;
      }
      body[data-theme="light"] .stream-more-btn:hover,
      body[data-theme="light"] .stream-more-btn.spatial-focus,
      body[data-theme="light"] .stream-more-btn.is-open {
        background: #e6e9ef;
        border-color: #0284c7;
        color: #111418;
      }
      .stream-row-drawer {
        display: none;
        flex-direction: column;
        gap: 8px;
        margin-top: 8px;
        padding: 10px 12px;
        border-radius: 9px;
        background: #13151a;
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .ep-row.is-drawer-open .stream-row-drawer {
        display: flex;
      }
      body[data-theme="light"] .stream-row-drawer {
        background: #f2f4f7;
        border-color: #d4d8e0;
      }
      .stream-drawer-actions-row {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
      }
      .season-options-toggle-btn {
        background: transparent;
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #d1d5db;
        min-height: 34px;
        padding: 5px 12px;
        border-radius: 8px;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .season-options-toggle-btn:hover,
      .season-options-toggle-btn.spatial-focus,
      .season-options-toggle-btn.is-open,
      .season-options-toggle-btn.has-active-state {
        background: rgba(56, 189, 248, 0.14);
        border-color: rgba(56, 189, 248, 0.55);
        color: #e0f2fe;
      }
      body[data-theme="light"] .season-options-toggle-btn {
        border-color: #d4d8e0;
        color: #343a46;
      }
      body[data-theme="light"] .season-options-toggle-btn:hover,
      body[data-theme="light"] .season-options-toggle-btn.spatial-focus,
      body[data-theme="light"] .season-options-toggle-btn.is-open,
      body[data-theme="light"] .season-options-toggle-btn.has-active-state {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0369a1;
      }
      .season-options-drawer {
        display: none;
        flex-direction: column;
        gap: 10px;
        padding: 11px 13px;
        margin-bottom: 10px;
        border-radius: 10px;
        background: #13151a;
        border: 1px solid rgba(255, 255, 255, 0.09);
      }
      .season-options-drawer.is-open {
        display: flex;
      }
      body[data-theme="light"] .season-options-drawer {
        background: #f2f4f7;
        border-color: #d4d8e0;
      }
      .season-options-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        flex-wrap: wrap;
      }
      .release-cd-grid {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        align-items: center;
      }
      .cd-part-chip-wrap {
        display: inline-flex;
        align-items: center;
        gap: 3px;
      }
      .btn-cd-part {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        padding: 5px 11px;
        border-radius: 8px;
        background: rgba(14, 165, 233, 0.16);
        border: 1px solid rgba(56, 189, 248, 0.45);
        color: #ffffff;
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        cursor: pointer;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
        font-variant-numeric: tabular-nums;
      }
      .btn-cd-part:hover,
      .btn-cd-part.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        transform: translateY(-1px);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.42);
      }
      .btn-cd-part .cd-size-sub {
        font-size: calc(11px * var(--scale-text));
        font-weight: 600;
        color: rgba(255, 255, 255, 0.78);
      }
      body[data-theme="light"] .release-box-card {
        background: #f6f7f9;
        border-color: #d4d8e0;
      }
      body[data-theme="light"] .release-box-header {
        border-bottom-color: #e4e7ec;
      }
      body[data-theme="light"] .btn-cd-part {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #0c4a6e;
      }
      body[data-theme="light"] .btn-cd-part .cd-size-sub {
        color: #0369a1;
      }
      body[data-theme="light"] .btn-cd-part:hover,
      body[data-theme="light"] .btn-cd-part.spatial-focus {
        background: #0284c7;
        border-color: #0369a1;
        color: #ffffff;
      }
      body[data-theme="light"] .btn-cd-part:hover .cd-size-sub,
      body[data-theme="light"] .btn-cd-part.spatial-focus .cd-size-sub {
        color: rgba(255, 255, 255, 0.85);
      }
      body[data-theme="light"] .modal-actions-row {
        border-bottom-color: #e2e8f0;
      }
      body[data-theme="light"] .btn-action-glass {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .btn-action-glass:hover,
      body[data-theme="light"] .btn-action-glass.spatial-focus {
        background: #e2e8f0;
        border-color: #94a3b8;
        color: #0f172a;
      }
      body[data-theme="light"] .btn-action-glass.saved,
      body[data-theme="light"] .btn-action-glass.green {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .btn-action-glass.saved:hover,
      body[data-theme="light"] .btn-action-glass.saved.spatial-focus,
      body[data-theme="light"] .btn-action-glass.green:hover,
      body[data-theme="light"] .btn-action-glass.green.spatial-focus {
        background: #a7f3d0;
        border-color: #059669;
        color: #064e3b;
      }
      body[data-theme="light"] .btn-tool-quiet {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #475569;
      }
      body[data-theme="light"] .btn-tool-quiet:hover,
      body[data-theme="light"] .btn-tool-quiet.spatial-focus {
        background: #e2e8f0;
        border-color: #94a3b8;
        color: #0f172a;
      }
      body[data-theme="light"] .modal-meta-inline {
        color: #334155;
      }
      body[data-theme="light"] .modal-meta-rating {
        color: #b45309;
      }
      body[data-theme="light"] .modal-meta-fsk {
        border-color: #cbd5e1;
        background: #f1f5f9;
        color: #0f172a;
      }
      body[data-theme="light"] .modal-genre-inline {
        color: #475569;
      }
      body[data-theme="light"] .modal-genre-link {
        color: #0f172a;
      }
      body[data-theme="light"] .delivery-inline-pills {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .delivery-pill-btn {
        color: #475569;
      }
      body[data-theme="light"] .delivery-pill-btn:not(.active):hover {
        background: #e2e8f0;
        color: #0f172a;
      }
      body[data-theme="light"] .delivery-pill-btn.active,
      body[data-theme="light"] .delivery-pill-btn.active:hover {
        background: #0f172a;
        color: #ffffff;
      }
      body[data-theme="light"] .delivery-config-drawer {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      .card-body {
        position: static;
        padding: 8px 2px 3px;
        display: flex;
        flex-direction: column;
        gap: 3px;
        background: none;
        pointer-events: auto;
      }
      .card-title {
        font-size: calc(13px * var(--scale-text));
        font-weight: 700;
        letter-spacing: -0.008em;
        color: #f3f4f6;
        line-height: 1.28;
        display: -webkit-box;
        -webkit-line-clamp: 1;
        -webkit-box-orient: vertical;
        overflow: hidden;
        white-space: normal;
        word-break: break-word;
        overflow-wrap: anywhere;
        position: relative;
        transition: color 160ms ease;
      }
      .card.spatial-focus .card-title {
        color: #ffffff;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-title {
          color: #ffffff;
        }
      }
      .card-title-text {
        display: inline;
      }
      @keyframes cardTitleMarquee {
        0%, 14% { transform: translateX(0); }
        82%, 94% { transform: translateX(var(--marquee-dist, -45%)); }
        100% { transform: translateX(0); }
      }
      .card-title.is-marquee-overflow {
        display: flex !important;
        align-items: center;
        -webkit-line-clamp: unset !important;
        white-space: nowrap !important;
        overflow: hidden !important;
      }
      .card-title.is-marquee-overflow .card-title-text {
        display: inline-block;
        white-space: nowrap;
        padding-right: 18px;
        will-change: transform;
        animation: cardTitleMarquee var(--marquee-dur, 5.5s) ease-in-out infinite;
      }
      .card-sub {
        font-size: calc(11.5px * var(--scale-text));
        color: #9ca3af;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 5px;
        margin-top: 0;
        font-weight: 600;
        line-height: 1.3;
        font-variant-numeric: tabular-nums;
      }
      .card-sub-meta {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        min-width: 0;
        overflow: hidden;
        white-space: nowrap;
        text-overflow: ellipsis;
      }
      .card-sub-rating {
        color: #fbbf24;
        font-weight: 700;
      }
      .card-sub-dot {
        opacity: 0.45;
      }
      .card-wl-folder-link {
        cursor: pointer;
        color: #7dd3fc;
        min-width: 0;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      @keyframes cardFadeIn {
        from { opacity: 0.35; }
        to { opacity: 1; }
      }
      .card { animation: cardFadeIn 0.18s ease-out; }
      @media (prefers-reduced-motion: reduce) {
        .card, .skeleton-poster, .skeleton-line, .skeleton-poster::after, .skeleton-line::after { animation: none !important; }
      }

      /* Sanfte Skeleton-Platzhalterkarten im exakt gleichen 2-teiligen Poster + Text-Layout (GPU-Shimmers ohne CPU-Repaint) */
      @keyframes skeletonShimmer {
        0% { transform: translateX(-100%); }
        100% { transform: translateX(100%); }
      }
      .skeleton-card {
        display: flex;
        flex-direction: column;
        background: transparent;
        border: none;
        position: relative;
        pointer-events: none;
        contain: layout paint style;
      }
      .skeleton-poster {
        position: relative;
        width: 100%;
        aspect-ratio: 2 / 3;
        border-radius: 12px;
        overflow: hidden;
        border: 1px solid rgba(148, 163, 184, 0.12);
        background: rgba(15, 23, 42, 0.9);
      }
      .skeleton-body {
        padding: 8px 2px 2px;
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .skeleton-line {
        position: relative;
        overflow: hidden;
        display: block;
        height: 11px;
        width: 82%;
        border-radius: 5px;
        background: rgba(15, 23, 42, 0.88);
      }
      .skeleton-poster::after,
      .skeleton-line::after {
        content: "";
        position: absolute;
        inset: 0;
        transform: translateX(-100%);
        background: linear-gradient(90deg, transparent 0%, rgba(51, 65, 85, 0.44) 50%, transparent 100%);
        animation: skeletonShimmer 1.35s infinite linear;
        will-change: transform;
      }
      .skeleton-line.short {
        width: 50%;
        height: 9px;
      }

      /* Seiten-Anzeige (Seite X von Y) & Direkt-Seitenwahl (#17) */
      .pagination-bar {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        flex-wrap: wrap;
        margin-top: 16px;
        padding: 12px 10px;
        border-radius: 12px;
        background: var(--surface);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.32);
      }
      .page-counter-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 5px 12px;
        border-radius: 8px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: var(--text);
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease;
      }
      .page-counter-pill:hover,
      .page-counter-pill.spatial-focus {
        background: rgba(255, 255, 255, 0.14);
        border-color: var(--accent-primary);
        color: #ffffff;
        transform: translateY(-1px);
      }
      /* Smarter Floating-Seitenindikator unten rechts (öffnen per Touch, Maus oder TV-Remote) */
      #smartPageIndicatorBtn {
        position: fixed;
        right: 16px;
        bottom: 16px;
        z-index: 74;
        display: none;
        align-items: center;
        gap: 7px;
        padding: 8px 14px;
        border-radius: 999px;
        background: rgba(20, 22, 28, 0.94);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #f3f4f6;
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.62);
        opacity: 0.85;
        transform: translate3d(0, 0, 0);
        transition: opacity 0.22s ease, transform 0.18s ease, border-color 0.2s ease, box-shadow 0.2s ease;
      }
      #smartPageIndicatorBtn.is-scrolling-active,
      #smartPageIndicatorBtn:hover,
      #smartPageIndicatorBtn.spatial-focus {
        opacity: 1;
        border-color: #38bdf8;
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.78), 0 0 0 2px rgba(56, 189, 248, 0.42);
        transform: translate3d(0, -2px, 0);
      }
      body.in-hero-slider #smartPageIndicatorBtn,
      body.in-hero-slider .catalog-back-to-top-fab {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
      }
      /* TV- & Touch-Seiten-Schnellwahl-Popup */
      .page-jump-modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 220;
        background: rgba(0, 0, 0, 0.78);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 16px;
        animation: fadeIn 0.15s ease;
      }
      .page-jump-modal-box {
        width: min(94vw, 460px);
        background: #14161c;
        border: 1px solid rgba(255, 255, 255, 0.14);
        border-radius: 16px;
        padding: 20px 22px;
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.86);
        display: flex;
        flex-direction: column;
        gap: 14px;
        color: #f3f4f6;
        font-variant-numeric: tabular-nums;
      }
      .page-jump-modal-box .tp-overlay-header {
        margin-bottom: 0;
      }
      .page-step-grid {
        display: grid;
        grid-template-columns: repeat(4, 1fr);
        gap: 8px;
      }
      .page-step-btn {
        height: 40px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: #1f232c;
        color: #f3f4f6;
        font-size: calc(12.5px * var(--scale-text));
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .page-step-btn:hover,
      .page-step-btn.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
        transform: translateY(-1px);
      }
      .page-jump-slider {
        width: 100%;
        height: 8px;
        accent-color: #0ea5e9;
        cursor: pointer;
      }
      .page-jump-number-inp {
        width: 92px;
        height: 38px;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.18);
        background: #0b0c0f;
        color: #ffffff;
        font-size: 15px;
        font-weight: 900;
        text-align: center;
        font-variant-numeric: tabular-nums;
        outline: none;
      }
      .page-jump-number-inp:focus,
      .page-jump-number-inp.spatial-focus {
        border-color: #38bdf8;
        box-shadow: 0 0 0 3px rgba(14, 165, 233, 0.30);
      }
      .page-jump-bar {
        grid-column: 1 / -1;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        padding: 12px 8px 6px;
        margin-top: 4px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      .page-jump-row {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        flex-wrap: wrap;
      }
      .page-jump-btn {
        min-width: 32px;
        height: 30px;
        padding: 0 8px;
        border-radius: 8px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: #e5e7eb;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 800;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .page-jump-btn:hover,
      .page-jump-btn.spatial-focus {
        background: rgba(255, 255, 255, 0.16);
        border-color: var(--accent-primary);
        color: #ffffff;
        transform: translateY(-1px);
      }
      .page-jump-btn.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
      }

      /* Alphabet-Schnellsprung A-Z in der Merkliste (#20) */
      .wl-az-bar {
        display: flex;
        align-items: center;
        gap: 4px;
        overflow-x: auto;
        padding: 6px 6px 8px;
        margin-bottom: 8px;
        scrollbar-width: thin;
        box-sizing: border-box;
      }
      .wl-az-btn {
        min-width: 26px;
        height: 26px;
        padding: 0 6px;
        border-radius: 6px;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.05);
        color: #d1d5db;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        cursor: pointer;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        transition: background-color 0.12s ease, border-color 0.12s ease, color 0.12s ease, transform 0.12s ease, box-shadow 0.12s ease, opacity 0.12s ease;
      }
      .wl-az-btn:hover,
      .wl-az-btn.spatial-focus {
        background: rgba(255, 255, 255, 0.14);
        border-color: var(--accent-primary);
        color: #ffffff;
      }
      .wl-az-btn.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
      }
      body[data-theme="light"] .page-counter-pill:hover,
      body[data-theme="light"] .page-counter-pill.spatial-focus {
        background: #e6e9ef;
        border-color: #0284c7;
        color: #111418;
      }
      body[data-theme="light"] #smartPageIndicatorBtn {
        background: rgba(255, 255, 255, 0.96);
        border-color: #d4d8e0;
        color: #111418;
        box-shadow: 0 8px 24px rgba(17, 20, 24, 0.12);
      }
      body[data-theme="light"] #smartPageIndicatorBtn:hover,
      body[data-theme="light"] #smartPageIndicatorBtn.spatial-focus {
        background: #f2f4f7;
        border-color: #0284c7;
        color: #111418;
        box-shadow: 0 8px 24px rgba(17, 20, 24, 0.16);
      }
      body[data-theme="light"] .page-jump-modal-backdrop {
        background: rgba(17, 20, 24, 0.45);
      }
      body[data-theme="light"] .page-jump-modal-box {
        background: #ffffff;
        border-color: #d4d8e0;
        color: #111418;
        box-shadow: 0 20px 50px rgba(17, 20, 24, 0.18);
      }
      body[data-theme="light"] .page-step-btn {
        background: #f2f4f7;
        border-color: #d4d8e0;
        color: #111418;
      }
      body[data-theme="light"] .page-step-btn:hover,
      body[data-theme="light"] .page-step-btn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .page-jump-number-inp {
        background: #f6f7f9;
        border-color: #d4d8e0;
        color: #111418;
      }
      body[data-theme="light"] .page-jump-bar {
        border-top-color: #e4e7ec;
      }
      body[data-theme="light"] .page-jump-btn:not(.active).spatial-focus,
      body[data-theme="light"] .wl-az-btn:not(.active).spatial-focus {
        background: #e6e9ef;
        border-color: #0284c7;
        color: #111418;
      }
      body[data-theme="light"] .page-jump-btn.active,
      body[data-theme="light"] .wl-az-btn.active {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
      }
      body[data-theme="light"] .page-jump-btn.active:hover,
      body[data-theme="light"] .wl-az-btn.active:hover {
        background: #222731;
        border-color: #222731;
        color: #ffffff;
      }

      /* Zuletzt angesehene Titel (Quick-Resume Leiste) mit Einzel-Löschbutton (✕) & Komplett-Leeren (🗑️) */
      .recent-strip {
        display: flex;
        align-items: center;
        gap: 8px;
        overflow-x: auto;
        padding: 6px 6px 8px;
        scrollbar-width: thin;
        box-sizing: border-box;
      }
      .recent-chip {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        background: rgba(255,255,255,0.05);
        border: 1px solid rgba(255,255,255,0.12);
        border-radius: 999px;
        padding: 3px 6px 3px 4px;
        cursor: pointer;
        flex-shrink: 0;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        color: var(--text);
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .recent-chip:hover,
      .recent-chip.spatial-focus {
        border-color: var(--accent-primary);
        background: rgba(14, 165, 233, 0.14);
      }
      .recent-chip img {
        width: 22px;
        height: 22px;
        border-radius: 50%;
        object-fit: cover;
      }
      .recent-chip-del {
        background: rgba(255,255,255,0.1);
        border: 0;
        color: #cbd5e1;
        width: 18px;
        height: 18px;
        border-radius: 50%;
        font-size: 10px;
        font-weight: 900;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        padding: 0;
        margin-left: 2px;
      }
      .recent-chip-del:hover {
        background: var(--danger);
        color: #fff;
      }
      .load-more-wrap {
        grid-column: 1 / -1;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 8px;
        padding: 12px 0 6px;
      }

      /* Größen-Anpassung Zeilen in der Sidebar */
      .scale-row { display: flex; align-items: center; justify-content: space-between; gap: 6px; padding: 6px 0; border-bottom: 1px solid rgba(255,255,255,0.06); flex-wrap: wrap; }
      .scale-row:last-child { border-bottom: 0; }
      .scale-label { font-size: calc(11.5px * var(--scale-text)); font-weight: 700; color: #e2e8f0; }
      .scale-opts { display: flex; gap: 4px; flex-wrap: wrap; }

      /* Premium Fullscreen App Detail-View im TelePort Kino-Slider-Design (1:1 Größe mit Slider + Unified Topbar) */
      body.modal-open-pause-hero .hero-dot.active .hero-thumb-progress-fill {
        animation-play-state: paused !important;
      }
      /* Verhindert jegliches Durchscheinen der Hauptseiten-Cover beim Scrollen/Vorhang-Wechsel auf der Detailseite & spart massiv GPU/RAM */
      body.modal-open-pause-hero #appRoot,
      body.modal-open-pause-hero #smartPageIndicatorBtn,
      body.modal-open-pause-hero #catalogBackToTopFab {
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .modal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 100;
        background: var(--bg, #0b0c0f);
        overflow-y: auto;
        overflow-x: hidden;
        -webkit-overflow-scrolling: touch;
        overscroll-behavior-y: contain;
        overflow-anchor: none;
        touch-action: pan-y;
        padding: 0;
        scroll-padding-top: calc(var(--sticky-header-height, 54px) + 18px);
        scroll-padding-bottom: 32px;
        animation: detailBackdropOpenIn 0.14s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes detailBackdropOpenIn {
        from { opacity: 0; }
        to { opacity: 1; }
      }
      .modal {
        background: var(--bg, #0b0c0f);
        border-radius: 0;
        max-width: 100%;
        width: 100%;
        min-height: 100vh;
        min-height: 100dvh;
        margin: 0;
        overflow: visible;
        border: 0;
        box-shadow: none;
        display: flex;
        flex-direction: column;
      }
      /* Natürliche Kicker-Zeile direkt über dem Filmtitel (1:1 Basishöhe mit Slider .hero-kicker) */
      .detail-kicker-row {
        display: flex;
        align-items: center;
        min-height: 24px;
        gap: 7px;
        flex-wrap: wrap;
        margin-bottom: 1px;
      }
      .detail-active-filter-chip.muted {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 600;
        color: rgba(148, 163, 184, 0.78);
        background: rgba(15, 23, 42, 0.52);
        border: 1px solid rgba(148, 163, 184, 0.22);
        padding: 2px 8px;
        border-radius: 999px;
        filter: grayscale(0.45);
        user-select: none;
      }
      .return-last-detail-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        background: rgba(255, 255, 255, 0.10);
        border: 1px solid rgba(255, 255, 255, 0.22);
        color: #f3f4f6;
        padding: calc(3px * var(--scale-menu)) calc(10px * var(--scale-menu));
        border-radius: 999px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.35);
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s ease, box-shadow 0.16s ease, opacity 0.16s ease;
      }
      .return-last-detail-chip:hover,
      .return-last-detail-chip.spatial-focus {
        background: rgba(255, 255, 255, 0.18);
        border-color: #38bdf8;
        color: #ffffff;
        transform: translateY(-1px);
      }
      body[data-theme="light"] .return-last-detail-chip {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #075985;
        box-shadow: 0 2px 8px rgba(17, 20, 24, 0.08);
      }
      body[data-theme="light"] .return-last-detail-chip:hover,
      body[data-theme="light"] .return-last-detail-chip.spatial-focus {
        background: #0284c7;
        border-color: #0369a1;
        color: #ffffff;
      }
      /* Sticky Mini-Header beim Runterscrollen auf der Detailseite */
      .detail-sticky-mini-header {
        position: fixed;
        top: var(--sticky-header-height, 54px);
        left: 0;
        right: 0;
        z-index: 115;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-height: 46px;
        padding: 6px 24px;
        box-sizing: border-box;
        overflow: hidden;
        background: rgba(19, 21, 26, 0.95);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.48);
        opacity: 0;
        transform: translateY(-10px);
        pointer-events: none;
        transition: opacity 0.2s ease, transform 0.2s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .detail-sticky-mini-header.is-visible {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }
      .detail-sticky-mini-left {
        display: flex;
        align-items: center;
        gap: 8px;
        flex: 1 1 auto;
        min-width: 0;
        overflow: hidden;
      }
      .detail-sticky-mini-left .hero-badge,
      .detail-sticky-mini-left .hero-meta-star {
        flex-shrink: 0;
      }
      .detail-sticky-mini-title {
        font-size: calc(13.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: -0.01em;
        color: #f3f4f6;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        min-width: 0;
        flex: 1 1 auto;
      }
      .detail-sticky-mini-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
        max-width: 100%;
      }
      .detail-sticky-mini-actions .detail-btn-play-white {
        padding: 6px 14px;
        min-height: 32px;
        font-size: 12.5px;
        gap: 6px;
        white-space: nowrap;
      }
      .detail-sticky-mini-actions .detail-btn-glass {
        padding: 6px 11px;
        min-height: 32px;
        font-size: 12px;
        gap: 5px;
        white-space: nowrap;
      }
      @media (max-width: 760px) {
        .detail-sticky-mini-header {
          padding: 6px 12px;
          gap: 8px;
        }
        .detail-sticky-mini-actions {
          gap: 5px;
        }
        .detail-sticky-mini-actions .detail-btn-play-white {
          padding: 5px 11px;
          min-height: 32px;
          font-size: 12px;
        }
        .detail-sticky-mini-actions .detail-btn-glass {
          padding: 5px 9px;
          min-height: 32px;
          font-size: 11.5px;
        }
      }
      @media (max-width: 640px), (orientation: portrait) and (max-width: 760px) {
        .detail-sticky-mini-header {
          padding: 5px 10px;
          gap: 6px;
        }
        .detail-sticky-mini-left {
          gap: 6px;
        }
        .detail-sticky-mini-left .hero-meta-star {
          display: none;
        }
        .detail-sticky-mini-title {
          font-size: 12.5px;
        }
        .detail-sticky-mini-actions {
          gap: 4px;
        }
        .detail-sticky-mini-actions .detail-btn-play-white {
          padding: 5px 10px;
          min-height: 32px;
          font-size: 11.5px;
          gap: 4px;
        }
        .detail-sticky-mini-actions .detail-btn-glass {
          min-width: 32px;
          min-height: 32px;
          padding: 5px 8px;
          font-size: 11.5px;
          gap: 0;
        }
        .detail-sticky-mini-actions .sticky-btn-label {
          display: none !important;
        }
      }
      @media (max-height: 500px) {
        .detail-sticky-mini-header {
          min-height: 40px;
          padding: 4px 14px;
        }
      }
      body[data-theme="light"] .detail-sticky-mini-header {
        background: rgba(255, 255, 255, 0.96);
        border-bottom-color: #cbd5e1;
        box-shadow: 0 6px 20px rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] .detail-sticky-mini-title {
        color: #0f172a;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-version-select {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
        box-shadow: none;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass:hover,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #075985;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass.saved {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass.saved:hover,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-glass.saved.spatial-focus {
        background: #a7f3d0;
        border-color: #059669;
        color: #064e3b;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable) {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
        box-shadow: 0 2px 8px rgba(2, 132, 199, 0.25);
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable):hover,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable):focus-visible {
        background: #0369a1 !important;
        border-color: #0369a1 !important;
        color: #ffffff !important;
      }
      /* 1:1 Vorhang-Hülle wie beim Haupt-Hero-Slider (.hero-curtain-shell) */
      .detail-curtain-shell {
        display: grid;
        grid-template-rows: 1fr;
        opacity: 1;
        margin: 0;
        transition:
          grid-template-rows 0.42s cubic-bezier(0.22, 1, 0.36, 1),
          opacity 0.36s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .detail-curtain-shell.is-collapsed {
        grid-template-rows: 0fr;
        opacity: 0;
        pointer-events: none;
      }
      .detail-curtain-shell.is-bounce-locked {
        transition:
          grid-template-rows 0.12s cubic-bezier(0.16, 1, 0.3, 1),
          opacity 0.1s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }
      .detail-curtain-shell.is-bounce-locked .detail-hero-stage {
        --hero-rubber-y: 0px !important;
        --detail-scroll-dim: 0 !important;
      }
      .detail-curtain-shell.is-bounce-locked .detail-hero-stage .hero-inner {
        transform: translate3d(0, 0, 0) !important;
      }
      .detail-curtain-inner {
        overflow: hidden;
        min-height: 0;
      }
      /* 1:1 Identische Detail-Hero-Stage wie im Haupt-Slider (.hero) – Zero Jump */
      .detail-hero-stage {
        --hero-rubber-y: 0px;
        --detail-scroll-dim: 0;
        position: relative;
        z-index: 1;
        width: 100%;
        margin: 0;
        min-height: 100vh;
        min-height: 100svh;
        height: 100svh;
        box-sizing: border-box;
        padding: calc(var(--sticky-header-height, 54px) + 16px) 28px 14px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        overflow: hidden;
        isolation: isolate;
        touch-action: pan-x pan-y;
        cursor: pointer;
        transition: opacity 0.18s ease;
      }
      @media (max-width: 960px) {
        .detail-hero-stage {
          min-height: 100vh;
          min-height: 100dvh;
          height: 100dvh;
          padding: calc(var(--sticky-header-height, 54px) + 10px) 14px 10px;
          border-radius: 0;
        }
      }
      @media (max-height: 500px) {
        .detail-hero-stage {
          padding: calc(var(--sticky-header-height, 44px) + 6px) 16px 8px !important;
        }
      }
      body[data-theme="light"] .detail-hero-stage {
        background: #0b0c0f;
        border-bottom: 1px solid rgba(17, 20, 24, 0.14);
      }
      #detailTitleBoxEl,
      #detailTitleBoxEl * {
        pointer-events: none !important;
        cursor: pointer !important;
      }
      .detail-hero-stage:has(.expandable-desc-box.is-expanded) {
        touch-action: pan-x pan-y;
      }
      /* Kino-Lese-Dimming: Hintergrund dunkelt beim Aufklappen langer Beschreibungen sanft ab */
      .detail-hero-stage .detail-scrim-layer {
        transition: background 0.24s ease, opacity 0.24s ease;
      }
      .detail-hero-stage:has(.expandable-desc-box.is-expanded) .detail-backdrop-layer,
      .hero:has(.expandable-desc-box.is-expanded) .hero-backdrop-layer {
        filter: brightness(0.68) saturate(0.92);
        transition: filter 0.24s ease;
      }
      .detail-stage-transitioning .detail-hero-stage,
      .detail-stage-transitioning .detail-content-body {
        opacity: 0.28;
        transform: translateX(var(--adj-slide-dir, 14px));
        transition: opacity 0.16s ease, transform 0.16s ease;
      }
      /* Ruhiger, sprungfreier Übergang: Detail-Hero-Content bleibt auf Y=0 verankert, nur der untere Bereich gleitet sanft ein */
      .detail-morph-enter .detail-hero-content {
        animation: detailHeroCalmSettle 0.14s ease-out;
      }
      .detail-morph-enter .detail-content-body {
        animation: detailBodyRevealIn 0.18s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @keyframes detailHeroCalmSettle {
        from { opacity: 0.9; }
        to { opacity: 1; }
      }
      @keyframes detailBodyRevealIn {
        from { opacity: 0; transform: translate3d(0, 8px, 0); }
        to { opacity: 1; transform: translate3d(0, 0, 0); }
      }
      .detail-backdrop-layer {
        position: absolute;
        inset: 0;
        z-index: 0;
        background-image: var(--hero-bg-landscape);
        background-size: cover;
        background-position: center top;
        background-repeat: no-repeat !important;
        pointer-events: none;
        transform: translate3d(0, var(--detail-parallax-y, 0px), 0);
        backface-visibility: hidden;
        -webkit-backface-visibility: hidden;
      }
      @media (orientation: portrait) {
        .detail-backdrop-layer {
          background-image:
            radial-gradient(circle at 50% 42%, rgba(2, 6, 18, 0) 22%, rgba(4, 7, 15, 0.76) 58%, rgba(4, 7, 15, 0.98) 88%),
            var(--hero-bg-portrait, var(--hero-bg-landscape)),
            radial-gradient(circle at 50% 42%, rgba(var(--ambi-1, 14, 165, 233), 0.34) 0%, rgba(var(--ambi-2, 37, 99, 235), 0.16) 46%, rgba(4, 7, 15, 0.98) 85%) !important;
          background-position: center center, center top, center center !important;
          background-size: 100% 100%, contain, 100% 100% !important;
          background-repeat: no-repeat, no-repeat, no-repeat !important;
          background-color: #04070f !important;
        }
      }
      .detail-backdrop-layer.is-ken-burns-active {
        animation: none !important;
      }
      /* Lautloser Hintergrund-Video-Teaser & Nahtloser Vordergrund-Kino-Modus (100% unbeschnitten ohne Zoom) */
      .detail-bg-video-layer {
        position: absolute;
        inset: 0;
        z-index: 0;
        overflow: hidden;
        pointer-events: none;
        opacity: 0;
        background: #03060d;
        transition: opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1), filter 0.32s ease;
      }
      .detail-bg-video-layer.is-concealing {
        opacity: 0 !important;
        transition: opacity 0.14s cubic-bezier(0.4, 0, 0.2, 1) !important;
      }
      .detail-bg-video-layer.is-playing {
        opacity: 1;
      }
      /* 100% unbeschnittenes 1:1 Vollbild-Framing ohne Top-Shift: zeigt den originalen YouTube-Titel unbeschnitten und synchronisiert die Player-Mitte exakt 1:1 mit unseren Center-Overlays */
      .detail-bg-video-frame {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        bottom: 0;
        width: 100% !important;
        height: 100% !important;
        transform-origin: 50% 50%;
        transform: translate3d(0, 0, 0) !important;
        clip-path: none !important;
        -webkit-clip-path: none !important;
        border: 0;
        pointer-events: none;
      }
      .detail-hero-stage.is-cc-safe-framing .detail-bg-video-frame,
      .hero.is-cc-safe-framing .detail-bg-video-frame {
        top: 0;
        bottom: 0;
        height: 100% !important;
        transform: translate3d(0, 0, 0) !important;
      }
      .detail-ambilight-glow {
        position: absolute;
        inset: -10%;
        z-index: 1;
        pointer-events: none;
        background: none;
        opacity: 0;
        transition: opacity 0.28s ease;
      }
      /* 1:1 Exakt derselbe kristallklare Scrim-Verlauf wie im Haupt-Slider (.hero-scrim-layer) */
      .detail-scrim-layer {
        position: absolute;
        inset: 0;
        z-index: 1;
        pointer-events: none;
        background:
          linear-gradient(180deg, rgba(5, 8, 16, 0.22) 0%, rgba(5, 8, 16, 0) 48px),
          linear-gradient(0deg, var(--bg) 0%, rgba(6, 9, 17, 0.92) 9%, rgba(6, 9, 17, 0.44) 24%, rgba(6, 9, 17, 0.08) 42%, rgba(6, 9, 17, 0) 58%),
          linear-gradient(90deg, rgba(4, 7, 15, 0.84) 0%, rgba(4, 7, 15, 0.62) 22%, rgba(4, 7, 15, 0.28) 44%, rgba(4, 7, 15, 0.05) 64%, rgba(4, 7, 15, 0) 78%),
          linear-gradient(90deg, var(--bg) 0%, rgba(5, 8, 16, 0) 3%, rgba(5, 8, 16, 0) 97%, var(--bg) 100%);
        transform: translate3d(0, 0, 0);
        transition: opacity 0.36s ease;
      }
      .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
        background:
          linear-gradient(180deg, rgba(5, 8, 16, 0.42) 0%, rgba(5, 8, 16, 0) 96px),
          linear-gradient(0deg, var(--bg) 0%, rgba(5, 8, 16, 0.95) 11%, rgba(5, 8, 16, 0.52) 27%, rgba(5, 8, 16, 0.12) 45%, rgba(5, 8, 16, 0) 62%),
          linear-gradient(90deg, rgba(4, 7, 15, 0.92) 0%, rgba(4, 7, 15, 0.76) 26%, rgba(4, 7, 15, 0.42) 48%, rgba(4, 7, 15, 0.10) 68%, rgba(4, 7, 15, 0) 84%),
          linear-gradient(90deg, var(--bg) 0%, rgba(5, 8, 16, 0) 3%, rgba(5, 8, 16, 0) 97%, var(--bg) 100%);
      }
      body[data-theme="light"] .detail-scrim-layer {
        background:
          linear-gradient(180deg, rgba(6, 9, 17, 0.56) 0%, rgba(6, 9, 17, 0.18) 64px, rgba(6, 9, 17, 0) 118px),
          linear-gradient(0deg, rgba(6, 9, 17, 0.92) 0%, rgba(6, 9, 17, 0.58) 24%, rgba(6, 9, 17, 0.16) 46%, rgba(6, 9, 17, 0) 66%),
          linear-gradient(90deg, rgba(6, 9, 17, 0.86) 0%, rgba(6, 9, 17, 0.60) 24%, rgba(6, 9, 17, 0.24) 48%, rgba(6, 9, 17, 0) 74%);
      }
      body[data-theme="light"] .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
        background:
          linear-gradient(180deg, rgba(6, 9, 17, 0.64) 0%, rgba(6, 9, 17, 0.24) 68px, rgba(6, 9, 17, 0) 128px),
          linear-gradient(0deg, rgba(6, 9, 17, 0.95) 0%, rgba(6, 9, 17, 0.66) 26%, rgba(6, 9, 17, 0.22) 48%, rgba(6, 9, 17, 0) 68%),
          linear-gradient(90deg, rgba(6, 9, 17, 0.92) 0%, rgba(6, 9, 17, 0.72) 28%, rgba(6, 9, 17, 0.36) 50%, rgba(6, 9, 17, 0) 78%);
      }
      @media (orientation: portrait), (max-width: 640px) {
        .detail-scrim-layer,
        .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
          background:
            linear-gradient(180deg, rgba(4, 7, 15, 0.48) 0%, rgba(4, 7, 15, 0) 92px),
            linear-gradient(0deg, var(--bg) 0%, rgba(5, 8, 16, 0.96) 14%, rgba(5, 8, 16, 0.74) 30%, rgba(5, 8, 16, 0.24) 46%, rgba(5, 8, 16, 0) 64%) !important;
        }
        body[data-theme="light"] .detail-scrim-layer,
        body[data-theme="light"] .detail-hero-stage.hero-bright-backdrop .detail-scrim-layer {
          background:
            linear-gradient(180deg, rgba(6, 9, 17, 0.56) 0%, rgba(6, 9, 17, 0) 96px),
            linear-gradient(0deg, rgba(6, 9, 17, 0.95) 0%, rgba(6, 9, 17, 0.76) 28%, rgba(6, 9, 17, 0.26) 48%, rgba(6, 9, 17, 0) 66%) !important;
        }
      }
      .detail-scroll-dim-overlay {
        position: absolute;
        inset: 0;
        z-index: 1;
        pointer-events: none;
        background: var(--bg);
        opacity: var(--detail-scroll-dim, 0);
      }
      .detail-hero-content {
        position: relative;
        z-index: 2;
        min-width: 0;
        max-width: 600px;
        width: 100%;
        display: flex;
        flex-direction: column;
        gap: 6px;
        padding: 4px 0;
        transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .detail-hero-stage .hero-bottom-bar,
      .hero .hero-content,
      .hero .hero-bottom-bar {
        transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.32s cubic-bezier(0.22, 1, 0.36, 1);
      }
      /* Vordergrund-Trailer-Modus (Beim Klick auf Szenenbild, Video oder "Trailer": ALLE Elemente blenden im Detail-View UND im Hauptslider aus) */
      .modal-backdrop:has(.detail-hero-stage.is-trailer-foreground-mode) {
        overflow: hidden !important;
      }
      .modal:has(.detail-hero-stage.is-trailer-foreground-mode) .detail-content-body,
      .modal:has(.detail-hero-stage.is-trailer-foreground-mode) .detail-sticky-mini-header {
        opacity: 0 !important;
        pointer-events: none !important;
        transition: opacity 0.26s ease;
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-hero-content,
      .detail-hero-stage.is-trailer-foreground-mode .hero-bottom-bar,
      .detail-hero-stage.is-trailer-foreground-mode .detail-ambilight-glow,
      .detail-hero-stage.is-trailer-foreground-mode .detail-scroll-dim-overlay,
      .hero.is-trailer-foreground-mode .hero-content,
      .hero.is-trailer-foreground-mode .hero-bottom-bar,
      .hero.is-trailer-foreground-mode .hero-scroll-dim-overlay,
      .hero-stage-wrap:has(.hero.is-trailer-foreground-mode) .hero-ambilight-glow,
      .hero-stage-wrap:has(.hero.is-trailer-foreground-mode) .hero-ambilight-beams {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: translateY(10px);
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-scrim-layer,
      .hero.is-trailer-foreground-mode .hero-scrim-layer {
        opacity: 0 !important;
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-bg-video-layer.is-playing,
      .hero.is-trailer-foreground-mode .detail-bg-video-layer.is-playing {
        opacity: 1 !important;
        z-index: 3;
        filter: brightness(1.02) contrast(1.02);
      }
      /* Gleichmäßige, sanfte Kino-Abdunklung im Pause-Zustand – komplett ohne harte Kanten oder Schattenboxen! */
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .detail-bg-video-layer.is-playing,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .detail-bg-video-layer.is-playing {
        filter: brightness(0.76) contrast(1.02);
      }
      body:has(.is-trailer-foreground-mode) #floatingImportStatusWidget {
        opacity: 0 !important;
        pointer-events: none !important;
        visibility: hidden !important;
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-bg-video-frame,
      .hero.is-trailer-foreground-mode .detail-bg-video-frame {
        clip-path: none !important;
        -webkit-clip-path: none !important;
      }
      .detail-foreground-stage-catcher {
        position: absolute;
        inset: 0;
        z-index: 4;
        display: none;
        cursor: pointer;
        user-select: none;
        -webkit-user-select: none;
      }
      .detail-foreground-stage-catcher.is-cursor-idle,
      .hero.is-trailer-foreground-mode.is-cinema-controls-idle,
      .hero.is-trailer-foreground-mode.is-cinema-controls-idle *,
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-controls-idle,
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-controls-idle * {
        cursor: none !important;
      }
      .cinema-end-countdown-num {
        font-variant-numeric: tabular-nums;
        opacity: 0.85;
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-foreground-stage-catcher,
      .hero.is-trailer-foreground-mode .detail-foreground-stage-catcher {
        display: block;
      }
      /* Glas-Ripple-Feedback bei Doppel-Tipp ±10s Spulen & Play/Pause */
      .detail-seek-ripple-badge {
        position: absolute;
        top: 50%;
        z-index: 15;
        transform: translate(-50%, -50%) scale(0.86);
        padding: 10px 20px;
        border-radius: 999px;
        background: rgba(17, 19, 24, 0.88);
        backdrop-filter: blur(22px) saturate(140%);
        -webkit-backdrop-filter: blur(22px) saturate(140%);
        border: 1px solid rgba(255, 255, 255, 0.22);
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.78);
        color: #ffffff;
        font-size: calc(14px * var(--scale-text));
        font-weight: 900;
        letter-spacing: 0.02em;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.18s ease, transform 0.22s cubic-bezier(0.22, 1, 0.36, 1);
      }
      .detail-seek-ripple-badge.is-left { left: 22%; }
      .detail-seek-ripple-badge.is-center { left: 50%; }
      .detail-seek-ripple-badge.is-right { left: 78%; }
      .detail-seek-ripple-badge.is-visible {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
      }
      .detail-seek-ripple-badge.is-icon-circle {
        z-index: 16;
        width: 96px;
        height: 96px;
        padding: 0;
        border-radius: 50%;
        background: #111318;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border: 1.5px solid rgba(255, 255, 255, 0.22);
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.72);
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .detail-seek-ripple-badge.is-icon-circle svg {
        width: 36px;
        height: 36px;
        display: block;
        flex-shrink: 0;
      }
      .detail-seek-ripple-badge.is-loading-pulse {
        opacity: 1;
        transform: translate(-50%, -50%) scale(1);
        animation: detailTrailerLoadingPulse 1.2s ease-in-out infinite alternate;
      }
      @keyframes detailTrailerLoadingPulse {
        from { opacity: 0.72; transform: translate(-50%, -50%) scale(0.97); }
        to { opacity: 1; transform: translate(-50%, -50%) scale(1.02); }
      }
      /* Blickdichtes TelePort-Badge unten rechts (ohne Transparenz – deckt den YouTube-Button unten rechts komplett ab, ohne Untertitel in der Mitte zu berühren) */
      .cinema-teleport-watermark {
        position: absolute;
        right: 4px;
        bottom: 4px;
        min-width: 142px;
        min-height: 44px;
        z-index: 15;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        padding: 8px 18px 8px 14px;
        border-radius: 999px;
        background: #060a14;
        border: 1px solid rgba(56, 189, 248, 0.36);
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.72);
        color: #f8fafc;
        font-size: calc(13px * var(--scale-text));
        font-weight: 900;
        letter-spacing: 0.03em;
        pointer-events: none;
        user-select: none;
        -webkit-user-select: none;
        opacity: 0;
        transition: opacity 0.24s ease;
      }
      .cinema-teleport-watermark svg,
      .cinema-dock-brand svg {
        width: 20px;
        height: 20px;
        flex-shrink: 0;
      }
      .cinema-teleport-watermark .tp-accent,
      .cinema-dock-brand .tp-accent {
        color: #38bdf8;
      }
      .detail-hero-stage.is-trailer-foreground-mode .cinema-teleport-watermark,
      .hero.is-trailer-foreground-mode .cinema-teleport-watermark {
        opacity: 1;
      }
      .detail-hero-stage.is-trailer-foreground-mode:has(.detail-cinema-player-dock:not(.is-idle-hidden)) .cinema-teleport-watermark,
      .hero.is-trailer-foreground-mode:has(.detail-cinema-player-dock:not(.is-idle-hidden)) .cinema-teleport-watermark {
        opacity: 0;
      }
      /* Nahtloses, kantenfreies 2-Ebenen Cinema-Player-Overlay (ohne Schattenbox oder harte Blur-Kante) */
      .detail-cinema-player-dock {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        z-index: 16;
        width: 100%;
        min-height: 92px;
        display: flex;
        flex-direction: column;
        align-items: stretch;
        gap: 8px;
        padding: 28px 22px 14px;
        border-radius: 0;
        background: linear-gradient(180deg, rgba(6, 10, 20, 0) 0%, rgba(6, 10, 20, 0.34) 28%, rgba(6, 10, 20, 0.88) 64%, #060a14 86%, #060a14 100%);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        border-top: none;
        box-shadow: none;
        color: #f8fafc;
        box-sizing: border-box;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translate3d(0, 12px, 0);
        transition: opacity 0.24s cubic-bezier(0.22, 1, 0.36, 1), transform 0.24s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.24s linear, background 0.2s ease;
      }
      .hero:not(.is-trailer-foreground-mode) .detail-cinema-player-dock,
      .detail-hero-stage:not(.is-trailer-foreground-mode) .detail-cinema-player-dock {
        opacity: 0 !important;
        visibility: hidden !important;
        pointer-events: none !important;
        transform: translate3d(0, 12px, 0) !important;
      }
      .detail-hero-stage.is-trailer-foreground-mode .detail-cinema-player-dock,
      .hero.is-trailer-foreground-mode .detail-cinema-player-dock {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translate3d(0, 0, 0);
      }
      .detail-cinema-player-dock.is-idle-hidden {
        opacity: 0 !important;
        pointer-events: none !important;
        transform: translate3d(0, 10px, 0) !important;
      }
      .detail-cinema-player-dock:hover,
      .detail-cinema-player-dock:focus-within {
        background: linear-gradient(180deg, rgba(6, 10, 20, 0) 0%, rgba(6, 10, 20, 0.42) 26%, rgba(6, 10, 20, 0.92) 60%, #060a14 82%, #060a14 100%);
      }
      /* Im Pause-Zustand deckt der nahtlose Bodenverlauf auch YouTubes "Weitere Videos"-Karten & Button blickdicht ab – ohne harte Kante! */
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .detail-cinema-player-dock,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .detail-cinema-player-dock {
        background: linear-gradient(180deg, rgba(6, 10, 20, 0) 0%, rgba(6, 10, 20, 0.62) 24%, #060a14 54%, #060a14 100%);
      }
      .detail-hero-stage.is-cc-safe-framing .detail-cinema-player-dock,
      .hero.is-cc-safe-framing .detail-cinema-player-dock {
        bottom: 0;
      }
      .cinema-dock-controls-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        width: 100%;
        min-height: 40px;
      }
      .cinema-dock-controls-left,
      .cinema-dock-controls-right {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
      }
      .cinema-dock-controls-right {
        margin-left: auto;
      }
      .cinema-dock-brand {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        margin-left: 4px;
        padding-left: 12px;
        border-left: 1px solid rgba(255, 255, 255, 0.14);
        color: #f8fafc;
        font-size: calc(13px * var(--scale-text));
        font-weight: 900;
        letter-spacing: 0.03em;
        white-space: nowrap;
        flex-shrink: 0;
        user-select: none;
        -webkit-user-select: none;
        pointer-events: none;
      }
      /* Auto-Hide Schließen-Button oben rechts (lässt den originalen YouTube-Titel oben links frei und unüberdeckt) */
      .cinema-top-hud {
        position: absolute;
        top: 0;
        left: 0;
        right: 0;
        z-index: 16;
        display: flex;
        align-items: center;
        justify-content: flex-end;
        gap: 12px;
        padding: calc(14px + var(--tg-safe-top, 0px)) calc(18px + var(--tg-safe-right, 0px)) 14px calc(18px + var(--tg-safe-left, 0px));
        background: none;
        pointer-events: none;
        opacity: 0;
        visibility: hidden;
        transform: translate3d(0, -10px, 0);
        transition: opacity 0.24s cubic-bezier(0.16, 1, 0.3, 1), transform 0.24s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.24s linear;
      }
      .detail-hero-stage.is-trailer-foreground-mode .cinema-top-hud,
      .hero.is-trailer-foreground-mode .cinema-top-hud {
        opacity: 1;
        visibility: visible;
        transform: translate3d(0, 0, 0);
      }
      .cinema-top-hud.is-idle-hidden {
        opacity: 0 !important;
        transform: translate3d(0, -10px, 0) !important;
        pointer-events: none !important;
      }
      .cinema-top-hud-info {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 2px;
        pointer-events: none;
      }
      .cinema-top-hud-title {
        font-size: calc(16px * var(--scale-text));
        font-weight: 800;
        color: #f8fafc;
        letter-spacing: 0.01em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        text-shadow: 0 2px 10px rgba(0, 0, 0, 0.72);
      }
      .cinema-top-hud-meta {
        font-size: calc(12px * var(--scale-text));
        font-weight: 600;
        color: rgba(226, 232, 240, 0.84);
        letter-spacing: 0.02em;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        font-variant-numeric: tabular-nums;
      }
      .cinema-top-hud-close {
        min-width: 44px;
        min-height: 44px;
        padding: 0 14px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(8, 13, 24, 0.76);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        color: #f8fafc;
        font-size: calc(14px * var(--scale-text));
        font-weight: 800;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        cursor: pointer;
        pointer-events: auto;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background 0.18s ease, border-color 0.18s ease, transform 0.18s ease;
      }
      .cinema-top-hud-close:hover,
      .cinema-top-hud-close:focus-visible,
      .cinema-top-hud-close.spatial-focus {
        background: rgba(56, 189, 248, 0.24);
        border-color: rgba(56, 189, 248, 0.72);
        transform: scale(1.04);
        outline: none;
      }
      /* Blickdichter Lade-Indikator in der Bildmitte (exakt 1:1 deckungsgleich mit YouTubes mittigem Start-/Pause-Symbol) */
      .cinema-start-center-shield {
        position: absolute;
        top: 50%;
        left: 50%;
        z-index: 15;
        width: 96px;
        height: 96px;
        border-radius: 50%;
        border: 1.5px solid rgba(255, 255, 255, 0.22);
        background: #111318;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.72);
        display: flex;
        align-items: center;
        justify-content: center;
        pointer-events: none;
        opacity: 0;
        transform: translate3d(-50%, -50%, 0) scale(0.88);
        transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1), transform 0.22s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .cinema-start-center-shield::after {
        content: "";
        width: 32px;
        height: 32px;
        border-radius: 50%;
        border: 3px solid rgba(255, 255, 255, 0.16);
        border-top-color: #38bdf8;
        animation: cinemaStartShieldSpin 0.82s linear infinite;
      }
      @keyframes cinemaStartShieldSpin {
        to { transform: rotate(360deg); }
      }
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-starting:not(.is-cinema-paused):not(.is-cinema-ended) .cinema-start-center-shield,
      .hero.is-trailer-foreground-mode.is-cinema-starting:not(.is-cinema-paused):not(.is-cinema-ended) .cinema-start-center-shield {
        opacity: 1;
        transform: translate3d(-50%, -50%, 0) scale(1);
        transition-duration: 0.08s;
      }
      .cinema-start-bottom-shield {
        display: none !important;
      }
      /* Blickdichter Play-Button in der Mitte & schwebende Schnellaktionsleiste im Pause-Zustand (verdeckt YouTube-Center-Icon ohne Schattenbox) */
      .cinema-pause-center-btn {
        position: absolute;
        top: 50%;
        left: 50%;
        z-index: 15;
        width: 96px;
        height: 96px;
        padding: 0;
        margin: 0;
        line-height: 0;
        border-radius: 50%;
        border: 1.5px solid rgba(255, 255, 255, 0.24);
        background: #111318;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.72);
        color: #ffffff;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translate3d(-50%, -50%, 0) scale(0.86) !important;
        transition: opacity 0.2s cubic-bezier(0.16, 1, 0.3, 1), transform 0.2s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.2s linear, border-color 0.18s ease, background 0.18s ease;
      }
      .cinema-pause-center-btn svg {
        width: 36px;
        height: 36px;
        display: block;
        flex-shrink: 0;
      }
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translate3d(-50%, -50%, 0) scale(1) !important;
      }
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn:hover,
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn:focus-visible,
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn.spatial-focus,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn:hover,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn:focus-visible,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-center-btn.spatial-focus,
      .cinema-pause-center-btn:hover,
      .cinema-pause-center-btn:focus-visible,
      .cinema-pause-center-btn.spatial-focus {
        border-color: rgba(56, 189, 248, 0.95);
        background: #0f203d;
        transform: translate3d(-50%, -50%, 0) scale(1.06) !important;
        outline: none !important;
      }
      .cinema-pause-bottom-curtain {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 102px;
        min-height: 0;
        z-index: 15;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        padding: 0 24px;
        box-sizing: border-box;
        background: none;
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translate3d(0, 10px, 0);
        transition: opacity 0.22s cubic-bezier(0.16, 1, 0.3, 1), transform 0.22s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.22s linear;
      }
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-bottom-curtain,
      .hero.is-trailer-foreground-mode.is-cinema-paused:not(.is-cinema-ended) .cinema-pause-bottom-curtain {
        opacity: 1;
        visibility: visible;
        pointer-events: none;
        transform: translate3d(0, 0, 0);
      }
      .cinema-pause-quick-bar {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 12px;
        max-width: 100%;
        pointer-events: auto;
      }
      .cinema-overlay-btn {
        min-height: 44px;
        padding: 0 20px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(15, 23, 42, 0.78);
        backdrop-filter: blur(18px) saturate(150%);
        -webkit-backdrop-filter: blur(18px) saturate(150%);
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.45);
        color: #f8fafc;
        font-size: calc(13.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.01em;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
        transition: background 0.18s ease, border-color 0.18s ease, transform 0.18s ease, color 0.18s ease, box-shadow 0.18s ease;
      }
      .cinema-overlay-btn svg {
        width: 16px;
        height: 16px;
        display: block;
        flex-shrink: 0;
      }
      .cinema-overlay-btn:hover,
      .cinema-overlay-btn:focus-visible,
      .cinema-overlay-btn.spatial-focus {
        background: rgba(56, 189, 248, 0.28);
        border-color: rgba(56, 189, 248, 0.92);
        color: #ffffff;
        transform: translateY(-1px) scale(1.04);
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.92), 0 0 22px rgba(56, 189, 248, 0.45);
        outline: none;
      }
      .cinema-overlay-btn.is-primary {
        background: #f8fafc;
        border-color: #ffffff;
        color: #060a14;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.52);
      }
      .cinema-overlay-btn.is-primary:hover,
      .cinema-overlay-btn.is-primary:focus-visible,
      .cinema-overlay-btn.is-primary.spatial-focus {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #060a14;
        transform: translateY(-1px) scale(1.05);
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.95), 0 0 24px rgba(56, 189, 248, 0.55);
      }
      .cinema-dock-btn.spatial-focus,
      .cinema-dock-scrubber.spatial-focus,
      .cinema-vol-step-btn.spatial-focus,
      .cinema-top-hud-close.spatial-focus,
      .cinema-pause-center-btn.spatial-focus {
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.92), 0 0 18px rgba(56, 189, 248, 0.45) !important;
        border-color: rgba(56, 189, 248, 0.95) !important;
      }
      /* Dezentes Ende-Overlay (erst bei echtem Video-Ende pState === 0) */
      .cinema-end-overlay {
        position: absolute;
        inset: 0;
        z-index: 15;
        display: flex;
        flex-direction: column;
        align-items: center;
        justify-content: center;
        gap: 14px;
        padding: 88px 24px 108px;
        box-sizing: border-box;
        background: radial-gradient(circle at 50% 44%, rgba(8, 13, 24, 0.80) 0%, rgba(4, 7, 15, 0.94) 100%);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        text-align: center;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: scale(0.98);
        transition: opacity 0.26s cubic-bezier(0.16, 1, 0.3, 1), transform 0.26s cubic-bezier(0.16, 1, 0.3, 1), visibility 0.26s linear;
      }
      .detail-hero-stage.is-trailer-foreground-mode.is-cinema-ended .cinema-end-overlay,
      .hero.is-trailer-foreground-mode.is-cinema-ended .cinema-end-overlay {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: scale(1);
      }
      .cinema-end-kicker {
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        color: rgba(148, 163, 184, 0.92);
        letter-spacing: 0.04em;
      }
      .cinema-end-title {
        font-size: clamp(20px, 2.6vw, 30px);
        font-weight: 900;
        color: #f8fafc;
        max-width: min(560px, 92%);
        text-wrap: balance;
        line-height: 1.2;
      }
      .cinema-end-actions {
        display: flex;
        align-items: center;
        justify-content: center;
        flex-wrap: wrap;
        gap: 12px;
        margin-top: 6px;
      }
      @media (max-width: 640px) {
        .cinema-top-hud {
          padding: calc(10px + var(--tg-safe-top, 0px)) calc(12px + var(--tg-safe-right, 0px)) 10px calc(12px + var(--tg-safe-left, 0px));
          gap: 10px;
        }
        .cinema-top-hud-title {
          font-size: 14px;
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
          bottom: 92px;
          min-height: 0;
          padding: 0 12px;
        }
        .cinema-overlay-btn {
          min-height: 42px;
          padding: 0 14px;
          font-size: 12.5px;
        }
      }
      @media (prefers-reduced-motion: reduce) {
        .detail-bg-video-frame,
        .cinema-top-hud,
        .cinema-start-center-shield,
        .cinema-start-bottom-shield,
        .cinema-pause-center-btn,
        .cinema-pause-bottom-curtain,
        .cinema-end-overlay {
          transition-duration: 0.01ms !important;
        }
      }
      .cinema-dock-btn {
        height: 38px;
        min-width: 38px;
        padding: 0 12px;
        border-radius: 12px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(8, 13, 24, 0.56);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: #f8fafc;
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        cursor: pointer;
        white-space: nowrap;
        flex-shrink: 0;
        box-sizing: border-box;
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, transform 0.16s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.16s ease;
      }
      .cinema-dock-btn svg {
        width: 16px;
        height: 16px;
        display: block;
        flex-shrink: 0;
      }
      #heroCinemaPlayBtn,
      #heroCinemaRestartBtn,
      #detailCinemaPlayBtn,
      #detailCinemaRestartBtn {
        width: 38px;
        height: 38px;
        min-width: 38px;
        padding: 0;
        border-radius: 50%;
        line-height: 0;
      }
      #heroCinemaMuteBtn,
      #detailCinemaMuteBtn {
        height: 38px;
        min-width: 38px;
        padding: 0 11px;
        border-radius: 999px;
        gap: 6px;
      }
      .cinema-vol-mini-pct {
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        color: rgba(226, 232, 240, 0.88);
        letter-spacing: 0.01em;
      }
      #heroCinemaPlayBtn,
      #detailCinemaPlayBtn {
        background: rgba(56, 189, 248, 0.22);
        border-color: rgba(56, 189, 248, 0.48);
        color: #ffffff;
      }
      /* Vertikales Lautstärke-Popover über dem Ton-Button (Pfeil Hoch/Runter = Lauter/Leiser, Links/Rechts = Nahtlose Dock-Navigation ohne Falle!) */
      .cinema-dock-vol-group {
        position: relative;
        display: inline-flex;
        align-items: center;
        flex-shrink: 0;
      }
      .cinema-vol-popover {
        position: absolute;
        left: 50%;
        bottom: calc(100% + 12px);
        z-index: 24;
        width: 56px;
        padding: 9px 7px 8px;
        border-radius: 16px;
        background: rgba(8, 13, 24, 0.94);
        backdrop-filter: blur(22px) saturate(180%);
        -webkit-backdrop-filter: blur(22px) saturate(180%);
        border: 1px solid rgba(56, 189, 248, 0.42);
        box-shadow: 0 16px 38px rgba(0, 0, 0, 0.82), 0 0 22px rgba(14, 165, 233, 0.22);
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 7px;
        opacity: 0;
        visibility: hidden;
        pointer-events: none;
        transform: translate3d(-50%, 8px, 0) scale(0.94);
        transition: opacity 0.18s cubic-bezier(0.22, 1, 0.36, 1), transform 0.2s cubic-bezier(0.22, 1, 0.36, 1), visibility 0.18s linear;
      }
      .cinema-vol-popover::after {
        content: "";
        position: absolute;
        left: -6px;
        right: -6px;
        top: 100%;
        height: 16px;
      }
      .cinema-dock-vol-group:hover .cinema-vol-popover,
      .cinema-dock-vol-group:focus-within .cinema-vol-popover,
      .cinema-dock-vol-group.is-vol-popover-open .cinema-vol-popover {
        opacity: 1;
        visibility: visible;
        pointer-events: auto;
        transform: translate3d(-50%, 0, 0) scale(1);
      }
      .cinema-vol-pct-lbl {
        font-size: 11px;
        font-weight: 900;
        font-variant-numeric: tabular-nums;
        color: #e0f2fe;
        line-height: 1;
        letter-spacing: 0.01em;
      }
      .cinema-vol-step-btn {
        width: 34px;
        height: 28px;
        padding: 0;
        border-radius: 9px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.08);
        color: #f8fafc;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background 0.14s ease, border-color 0.14s ease, transform 0.14s ease, color 0.14s ease;
      }
      .cinema-vol-step-btn svg {
        width: 15px;
        height: 15px;
        display: block;
      }
      .cinema-vol-step-btn:hover,
      .cinema-vol-step-btn.is-step-pulse {
        background: rgba(56, 189, 248, 0.34);
        border-color: #38bdf8;
        color: #ffffff;
        transform: scale(1.08);
      }
      .cinema-vol-meter-hit {
        position: relative;
        width: 34px;
        height: 92px;
        display: flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        touch-action: none;
        user-select: none;
        -webkit-user-select: none;
      }
      .cinema-vol-meter-track {
        position: relative;
        width: 6px;
        height: 82px;
        border-radius: 999px;
        background: rgba(255, 255, 255, 0.18);
        overflow: visible;
      }
      .cinema-vol-meter-fill {
        position: absolute;
        left: 0;
        right: 0;
        bottom: 0;
        height: var(--vol-pct, 85%);
        border-radius: 999px;
        background: linear-gradient(0deg, #0284c7 0%, #38bdf8 100%);
        box-shadow: 0 0 10px rgba(56, 189, 248, 0.55);
        transition: height 0.1s ease-out;
      }
      .cinema-vol-meter-thumb {
        position: absolute;
        left: 50%;
        bottom: var(--vol-pct, 85%);
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #ffffff;
        border: 2px solid #38bdf8;
        box-shadow: 0 0 10px rgba(56, 189, 248, 0.85);
        transform: translate(-50%, 50%);
        transition: bottom 0.1s ease-out, transform 0.14s ease;
      }
      .cinema-vol-meter-hit:hover .cinema-vol-meter-thumb {
        transform: translate(-50%, 50%) scale(1.16);
      }
      .cinema-vol-kb-hint {
        font-size: 9.5px;
        font-weight: 800;
        color: rgba(148, 163, 184, 0.9);
        letter-spacing: 0.03em;
        line-height: 1;
      }
      .cinema-dock-cc-btn {
        min-width: 42px;
        padding: 0 10px;
        letter-spacing: 0.03em;
        font-size: calc(11.5px * var(--scale-text));
      }
      .cinema-dock-cc-btn.is-cc-active,
      .cinema-dock-speed-btn.is-speed-active {
        background: rgba(14, 165, 233, 0.26);
        border-color: rgba(56, 189, 248, 0.72);
        color: #e0f2fe;
        box-shadow: 0 0 12px rgba(56, 189, 248, 0.24);
      }
      .cinema-dock-speed-btn {
        min-width: 40px;
        padding: 0 9px;
        font-size: calc(11.5px * var(--scale-text));
        font-variant-numeric: tabular-nums;
      }
      .cinema-dock-btn:hover,
      .cinema-dock-btn.spatial-focus {
        background: rgba(56, 189, 248, 0.28) !important;
        border-color: #38bdf8 !important;
        color: #ffffff !important;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.36), 0 6px 16px rgba(14, 165, 233, 0.35);
        transform: translateY(-1px);
      }
      .cinema-dock-btn.is-active-mode {
        background: rgba(255, 255, 255, 0.11);
        border-color: rgba(255, 255, 255, 0.24);
        color: #ffffff;
      }
      /* Full-Width Timeline-Zeile (Ebene 1 oben im Dock) */
      .cinema-dock-timeline-wrap {
        position: relative;
        width: 100%;
        display: flex;
        align-items: center;
        padding: 4px 0 2px;
      }
      .cinema-scrub-tooltip {
        position: absolute;
        left: var(--tooltip-pct, 0%);
        bottom: calc(100% + 6px);
        transform: translate3d(-50%, 4px, 0);
        padding: 4px 9px;
        border-radius: 8px;
        background: rgba(8, 13, 24, 0.94);
        border: 1px solid rgba(56, 189, 248, 0.45);
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.72);
        color: #f8fafc;
        font-size: 11px;
        font-weight: 800;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        pointer-events: none;
        opacity: 0;
        transition: opacity 0.14s ease, transform 0.14s ease;
        z-index: 20;
      }
      .cinema-scrub-tooltip.is-visible {
        opacity: 1;
        transform: translate3d(-50%, 0, 0);
      }
      .cinema-scrub-kb-hint {
        position: absolute;
        right: 0;
        bottom: calc(100% + 7px);
        padding: 3px 9px;
        border-radius: 999px;
        background: rgba(8, 13, 24, 0.92);
        border: 1px solid rgba(56, 189, 248, 0.55);
        color: #bae6fd;
        font-size: 10.5px;
        font-weight: 800;
        letter-spacing: 0.02em;
        pointer-events: none;
        opacity: 0;
        transform: translate3d(0, 4px, 0);
        transition: opacity 0.16s ease, transform 0.16s ease;
        z-index: 19;
      }
      .cinema-dock-timeline-wrap:has(.cinema-dock-scrubber.spatial-focus) .cinema-scrub-kb-hint {
        opacity: 1;
        transform: translate3d(0, 0, 0);
      }
      .cinema-dock-scrubber {
        -webkit-appearance: none;
        appearance: none;
        flex: 1;
        width: 100%;
        height: 6px;
        border-radius: 999px;
        background: linear-gradient(90deg, #38bdf8 0%, #38bdf8 var(--scrub-pct, 0%), rgba(255, 255, 255, 0.22) var(--scrub-pct, 0%), rgba(255, 255, 255, 0.22) 100%);
        outline: none;
        cursor: pointer;
        margin: 0;
        transition: height 0.15s ease, box-shadow 0.15s ease;
      }
      .cinema-dock-scrubber:hover,
      .cinema-dock-scrubber:focus,
      .cinema-dock-scrubber.spatial-focus {
        height: 8px;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.42);
      }
      .cinema-dock-scrubber::-webkit-slider-thumb {
        -webkit-appearance: none;
        appearance: none;
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #ffffff;
        border: 2px solid #38bdf8;
        box-shadow: 0 0 10px rgba(56, 189, 248, 0.85);
        cursor: pointer;
        transition: transform 0.15s ease;
      }
      .cinema-dock-scrubber:hover::-webkit-slider-thumb,
      .cinema-dock-scrubber:focus::-webkit-slider-thumb,
      .cinema-dock-scrubber.spatial-focus::-webkit-slider-thumb {
        transform: scale(1.24);
      }
      .cinema-dock-scrubber::-moz-range-thumb {
        width: 14px;
        height: 14px;
        border-radius: 50%;
        background: #ffffff;
        border: 2px solid #38bdf8;
        box-shadow: 0 0 10px rgba(56, 189, 248, 0.85);
        cursor: pointer;
        transition: transform 0.15s ease;
      }
      .cinema-dock-time {
        font-size: calc(12px * var(--scale-text));
        font-weight: 800;
        color: #e2e8f0;
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        padding-left: 4px;
        letter-spacing: 0.02em;
      }
      @media (min-width: 1400px) {
        .cinema-pause-bottom-curtain {
          bottom: 112px;
          padding: 0 32px;
        }
        .detail-cinema-player-dock {
          width: 100%;
          bottom: 0;
          min-height: 102px;
          padding: 32px 28px 16px;
          gap: 10px;
          border-radius: 0;
        }
        .cinema-dock-btn {
          height: 42px;
          min-width: 42px;
          padding: 0 14px;
          font-size: calc(13px * var(--scale-text));
        }
        .cinema-dock-btn svg {
          width: 18px;
          height: 18px;
        }
        #heroCinemaPlayBtn,
        #heroCinemaRestartBtn,
        #detailCinemaPlayBtn,
        #detailCinemaRestartBtn {
          width: 42px;
          height: 42px;
          min-width: 42px;
          padding: 0;
        }
        #heroCinemaMuteBtn,
        #detailCinemaMuteBtn {
          height: 42px;
          min-width: 42px;
          padding: 0 13px;
        }
        .cinema-dock-scrubber {
          height: 7px;
        }
      }
      @media (max-width: 640px) {
        .detail-cinema-player-dock {
          width: 100%;
          bottom: 0;
          min-height: 84px;
          padding: 22px 12px 11px;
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
          right: 4px;
          bottom: 4px;
          min-width: 124px;
          min-height: 36px;
          padding: 5px 12px 5px 10px;
          font-size: 11px;
        }
        .cinema-dock-btn {
          height: 38px;
          min-width: 38px;
          padding: 0 9px;
          font-size: calc(11.5px * var(--scale-text));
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
          font-size: calc(11px * var(--scale-text));
          padding-left: 2px;
        }
        #heroCinemaModeBtn span,
        #detailCinemaModeBtn span {
          display: none;
        }
      }
      .detail-kicker-link {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: #f1f5f9;
        background: rgba(17, 19, 24, 0.64);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.18);
        padding: 3px 10px;
        border-radius: 999px;
        cursor: pointer;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.3px;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .detail-kicker-link:hover, .detail-kicker-link.spatial-focus {
        background: rgba(56, 189, 248, 0.24);
        border-color: #38bdf8;
        color: #ffffff;
        transform: translateY(-1px);
      }
      .detail-monumental-title {
        margin: 0;
        font-size: var(--cinema-title-size);
        font-weight: 900;
        line-height: 1.05;
        letter-spacing: -0.02em;
        text-transform: uppercase;
        text-wrap: balance;
        color: #ffffff;
        text-shadow: 0 4px 20px rgba(0, 0, 0, 0.92), 0 1px 4px rgba(0, 0, 0, 0.9);
        cursor: pointer;
        word-break: break-word;
      }
      .detail-monumental-title:hover {
        color: #38bdf8;
      }
      .detail-unboxed-meta {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 7px;
        font-size: var(--cinema-meta-size);
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        color: #f8fafc;
        margin-bottom: 4px;
        text-shadow: 0 2px 8px rgba(0, 0, 0, 0.95);
      }
      .detail-meta-rating {
        color: #fbbf24;
        font-weight: 900;
        font-variant-numeric: tabular-nums;
        display: inline-flex;
        align-items: center;
        gap: 4px;
      }
      .detail-meta-dot {
        color: rgba(255, 255, 255, 0.5);
        user-select: none;
      }
      .detail-meta-link {
        color: #e2e8f0;
        cursor: pointer;
      }
      .detail-meta-link:hover, .detail-meta-link.spatial-focus {
        color: #38bdf8;
        text-decoration: underline;
      }
      /* Dezente authentische deutsche FSK-Kennfarben in der Meta-Zeile */
      .detail-fsk-badge {
        display: inline-flex;
        align-items: center;
        padding: 1px 7px;
        border-radius: 5px;
        border: 1px solid rgba(255, 255, 255, 0.22);
        background: rgba(255, 255, 255, 0.08);
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.02em;
        line-height: 1.35;
        text-shadow: none;
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      .detail-fsk-badge.fsk-tier-0 {
        color: #f8fafc;
        background: rgba(248, 250, 252, 0.14);
        border-color: rgba(248, 250, 252, 0.42);
      }
      .detail-fsk-badge.fsk-tier-6 {
        color: #fde047;
        background: rgba(234, 179, 8, 0.18);
        border-color: rgba(250, 204, 21, 0.5);
      }
      .detail-fsk-badge.fsk-tier-12 {
        color: #86efac;
        background: rgba(34, 197, 94, 0.18);
        border-color: rgba(74, 222, 128, 0.5);
      }
      .detail-fsk-badge.fsk-tier-16 {
        color: #93c5fd;
        background: rgba(59, 130, 246, 0.2);
        border-color: rgba(96, 165, 250, 0.55);
      }
      .detail-fsk-badge.fsk-tier-18 {
        color: #fca5a5;
        background: rgba(239, 68, 68, 0.22);
        border-color: rgba(248, 113, 113, 0.58);
      }
      .detail-fsk-badge.fsk-tier-unknown {
        color: #cbd5e1;
        background: rgba(148, 163, 184, 0.14);
        border-color: rgba(148, 163, 184, 0.36);
      }
      .detail-meta-studio {
        color: #e2e8f0;
        font-weight: 700;
        cursor: pointer;
      }
      /* TelePort Hero Action Bar: 1:1 mit Slider-Buttons (unter der Beschreibung) */
      .detail-action-bar {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .detail-action-primary-group {
        display: inline-flex;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
      }
      .detail-btn-play-white {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 8px;
        background: #ffffff;
        color: #090d16;
        border: 1px solid #ffffff;
        border-radius: 8px;
        padding: var(--cinema-btn-pad);
        font-size: var(--cinema-btn-font);
        font-weight: 800;
        cursor: pointer;
        box-shadow: 0 6px 20px rgba(0, 0, 0, 0.6);
        transition: transform 0.15s ease, background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, box-shadow 0.15s ease;
      }
      .detail-btn-play-white:not(.is-trailer-unavailable):hover,
      .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus,
      .detail-btn-play-white:not(.is-trailer-unavailable):focus-visible {
        background: #38bdf8;
        color: #090d16;
        border-color: #7dd3fc;
        transform: translateY(-1px) scale(1.03);
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.42), 0 8px 22px rgba(0, 0, 0, 0.72);
      }
      .detail-version-select-wrap {
        position: relative;
        display: inline-flex;
        align-items: center;
      }
      .detail-version-select {
        appearance: none;
        -webkit-appearance: none;
        background: rgba(19, 21, 26, 0.84);
        color: #f3f4f6;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 8px;
        padding: var(--cinema-btn-pad);
        padding-right: 34px;
        font-size: var(--cinema-btn-font);
        font-weight: 700;
        cursor: pointer;
        backdrop-filter: blur(12px);
        max-width: min(360px, 84vw);
        text-overflow: ellipsis;
        white-space: nowrap;
        overflow: hidden;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .detail-version-select:hover, .detail-version-select:focus, .detail-version-select.spatial-focus {
        border-color: #38bdf8;
        background: rgba(34, 38, 47, 0.95);
        outline: none;
      }
      .detail-version-select-caret {
        position: absolute;
        right: 12px;
        pointer-events: none;
        font-size: 11px;
        color: #9ca3af;
      }
      .detail-btn-glass {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        background: rgba(19, 21, 26, 0.72);
        color: #ffffff;
        border: 1px solid rgba(255, 255, 255, 0.22);
        border-radius: 8px;
        padding: var(--cinema-btn-pad);
        font-size: var(--cinema-btn-font);
        font-weight: 700;
        cursor: pointer;
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
        text-decoration: none;
        transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease;
      }
      .detail-btn-glass:hover, .detail-btn-glass.spatial-focus {
        background: rgba(34, 38, 47, 0.92);
        border-color: rgba(255, 255, 255, 0.52);
        color: #ffffff;
        transform: translateY(-1px) scale(1.03);
      }
      .detail-btn-glass.saved {
        background: rgba(16, 185, 129, 0.24);
        border-color: rgba(52, 211, 153, 0.72);
        color: #ecfdf5;
      }
      .detail-btn-glass.saved:hover,
      .detail-btn-glass.saved.spatial-focus {
        background: rgba(16, 185, 129, 0.38);
        border-color: rgba(52, 211, 153, 0.92);
        color: #ffffff;
      }
      .detail-btn-glass.teaser-active {
        border-color: rgba(56, 189, 248, 0.68);
        color: #e0f2fe;
      }
      .detail-btn-glass.is-trailer-unavailable,
      .detail-btn-play-white.is-trailer-unavailable {
        background: rgba(19, 21, 26, 0.68) !important;
        color: rgba(209, 213, 219, 0.9) !important;
        border: 1px solid rgba(255, 255, 255, 0.18) !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.42);
      }
      .detail-btn-glass.is-trailer-unavailable:hover,
      .detail-btn-glass.is-trailer-unavailable.spatial-focus,
      .detail-btn-glass.is-trailer-unavailable:focus-visible,
      .detail-btn-play-white.is-trailer-unavailable:hover,
      .detail-btn-play-white.is-trailer-unavailable.spatial-focus,
      .detail-btn-play-white.is-trailer-unavailable:focus-visible {
        background: rgba(34, 38, 47, 0.92) !important;
        color: #ffffff !important;
        border-color: rgba(255, 255, 255, 0.48) !important;
        transform: translateY(-1px) scale(1.03);
      }
      .detail-overview-wrap {
        max-width: min(68ch, 100%);
        margin-bottom: 10px;
      }
      /* Untere Sektionen im Fullscreen-App-View (Zusatz-Infos, Episoden/Teile, Cast-Karten, Filmreihe & Ähnliche Titel) – 1:1 Vorhang-Übergang & Hauptseiten-Farben */
      .detail-content-body {
        --detail-body-rubber-y: 0px;
        --detail-carousel-card-w: calc(clamp(114px, 11vw, 134px) * var(--scale-cover));
        --detail-carousel-gap: calc(11px * var(--scale-cover));
        width: 100%;
        min-height: 100svh;
        box-sizing: border-box;
        background: var(--bg, #0b0c0f);
        padding: calc(var(--sticky-header-height, 54px) + 56px) 28px 64px;
        display: flex;
        flex-direction: column;
        gap: calc(24px * var(--scale-all));
        transform: translate3d(0, var(--detail-body-rubber-y, 0px), 0);
        transition: opacity 0.18s cubic-bezier(0.22, 1, 0.36, 1), transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @media (max-height: 500px) {
        .detail-content-body {
          padding: calc(var(--sticky-header-height, 44px) + 16px) 16px 40px;
          gap: 16px;
        }
      }
      .detail-content-body.is-rubber-dragging {
        transition: opacity 0.32s cubic-bezier(0.22, 1, 0.36, 1), transform 0.05s linear;
        will-change: transform;
      }
      .detail-content-body.is-bounce-locked {
        --detail-body-rubber-y: 0px !important;
        transform: translate3d(0, 0, 0) !important;
        transition: opacity 0.12s cubic-bezier(0.16, 1, 0.3, 1), transform 0.1s cubic-bezier(0.16, 1, 0.3, 1) !important;
      }
      body.modal-open-pause-hero:not(.detail-scrolled) #modalRoot .detail-content-body {
        opacity: 0;
        transform: translate3d(0, 18px, 0);
        pointer-events: none;
        max-height: 0;
        min-height: 0 !important;
        overflow: hidden;
        padding-top: 0 !important;
        padding-bottom: 0 !important;
        margin: 0 !important;
      }
      /* Immer geöffnete Editorial Faktenraster-Meta-Box (1 Fokus-Schritt für TV/Tastatur, mit Enter/OK betretbar, direkt klickbar für Maus/Touch) */
      .detail-credits-drawer {
        position: relative;
        display: flex;
        flex-direction: column;
        border-radius: 14px;
        background: rgba(17, 20, 26, 0.84);
        border: 1px solid rgba(255, 255, 255, 0.08);
        overflow: hidden;
        outline: none;
        scroll-margin-top: calc(var(--sticky-header-height, 56px) + 18px);
        transition: border-color 0.16s ease, background-color 0.16s ease, box-shadow 0.16s ease;
      }
      .detail-credits-drawer.detail-info-focus-box.spatial-focus {
        background: rgba(24, 29, 38, 0.96);
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.38), 0 10px 26px rgba(0, 0, 0, 0.45);
      }
      .detail-credits-drawer.detail-info-focus-box.is-focus-group-active {
        background: rgba(17, 20, 26, 0.96);
        border-color: rgba(56, 189, 248, 0.46);
      }
      .detail-facts-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding: calc(9px * var(--scale-all)) calc(15px * var(--scale-all)) calc(7px * var(--scale-all));
        border-bottom: 1px solid rgba(255, 255, 255, 0.06);
        background: rgba(255, 255, 255, 0.02);
      }
      .detail-facts-title {
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #94a3b8;
        user-select: none;
      }
      .detail-focus-box-hint {
        display: none;
        align-items: center;
        gap: 5px;
        padding: 2px 9px;
        border-radius: 6px;
        background: rgba(14, 165, 233, 0.18);
        border: 1px solid rgba(56, 189, 248, 0.45);
        color: #bae6fd;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 700;
        letter-spacing: 0.01em;
        pointer-events: none;
        user-select: none;
        white-space: nowrap;
      }
      body.kb-nav-active .detail-info-focus-box.spatial-focus .detail-focus-box-hint,
      body[data-device="tv"] .detail-info-focus-box.spatial-focus .detail-focus-box-hint,
      body.kb-nav-active .detail-info-focus-box.is-focus-group-active .detail-focus-box-hint,
      body[data-device="tv"] .detail-info-focus-box.is-focus-group-active .detail-focus-box-hint {
        display: inline-flex;
      }
      .detail-credits-drawer-panel {
        display: flex;
        flex-direction: column;
        gap: 12px;
        padding: calc(12px * var(--scale-all)) calc(15px * var(--scale-all));
      }
      .detail-credits-drawer-panel[hidden] {
        display: none !important;
      }
      .detail-facts-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(175px, 1fr));
        gap: 12px 18px;
        align-items: start;
      }
      .detail-fact-cell {
        display: flex;
        flex-direction: column;
        gap: 5px;
        min-width: 0;
      }
      .detail-fact-label {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: #94a3b8;
        user-select: none;
      }
      .detail-fact-label .ui-ico {
        opacity: 0.78;
      }
      .detail-fact-values {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 4px 6px;
        min-width: 0;
      }
      .detail-fact-avatar-wrap {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        flex-shrink: 0;
      }
      .detail-fact-avatar {
        width: 24px;
        height: 24px;
        border-radius: 999px;
        object-fit: cover;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(30, 41, 59, 0.9);
        flex-shrink: 0;
      }
      .detail-fact-avatar.is-initials {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 10px;
        font-weight: 800;
        color: #cbd5e1;
        letter-spacing: 0.03em;
      }
      .detail-fact-item-text {
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .detail-fact-status {
        display: inline-flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 4px;
        padding: 4px 2px;
        font-size: calc(12.5px * var(--scale-text));
        font-weight: 700;
        color: #e2e8f0;
      }
      .detail-fact-status.is-status-running {
        color: #6ee7b7;
      }
      .detail-fact-status.is-status-ended {
        color: #cbd5e1;
      }
      .detail-fact-status.is-status-planned {
        color: #fcd34d;
      }
      .detail-fact-status-ep {
        color: #94a3b8;
        font-weight: 600;
      }
      .detail-credits-row {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px 8px;
      }
      .detail-credits-launch-row {
        padding-top: 10px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        gap: 8px;
      }
      .detail-credits-launch-row:first-child {
        padding-top: 0;
        border-top: none;
      }
      .detail-credits-launch-label {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 800;
        letter-spacing: 0.06em;
        text-transform: uppercase;
        color: #94a3b8;
        margin-right: 4px;
        user-select: none;
      }
      .detail-credits-glass-strip {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px 4px;
        padding: calc(10px * var(--scale-all)) calc(14px * var(--scale-all));
        border-radius: 12px;
        background: rgba(19, 21, 26, 0.78);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      .detail-credit-sep {
        color: rgba(156, 163, 175, 0.42);
        font-size: calc(12px * var(--scale-text));
        padding: 0 3px;
        user-select: none;
      }
      .detail-credit-pill,
      .detail-credit-static {
        display: inline-flex;
        align-items: center;
        gap: 7px;
        padding: 5px 8px;
        margin-left: -8px;
        border-radius: 8px;
        background: transparent;
        border: 1px solid transparent;
        color: #f8fafc;
        font-size: calc(12.5px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        text-decoration: none;
        scroll-margin-top: calc(var(--sticky-header-height, 56px) + 18px);
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease, box-shadow 0.15s ease;
      }
      .detail-fact-values .detail-credit-pill + .detail-credit-pill {
        margin-left: 0;
      }
      .detail-credit-static {
        cursor: default;
        margin-left: 0;
        padding-left: 0;
      }
      .detail-credit-pill.detail-provider-launch-btn {
        position: relative;
        margin-left: 0;
        padding: 6px 12px 6px 10px;
        border-radius: 9px;
        background: rgba(24, 29, 38, 0.94);
        border: 1px solid rgba(148, 163, 184, 0.24);
        color: #f8fafc;
        overflow: hidden;
      }
      .detail-provider-accent-bar {
        width: 3px;
        height: 14px;
        border-radius: 999px;
        background: var(--provider-accent, #38bdf8);
        flex-shrink: 0;
      }
      .detail-provider-ext-ico {
        opacity: 0.72;
        margin-left: 1px;
      }
      .detail-credit-pill b,
      .detail-credit-static b {
        color: #9ca3af;
        font-weight: 600;
      }
      .detail-credit-pill:hover, .detail-credit-pill.spatial-focus {
        background: rgba(56, 189, 248, 0.16);
        border-color: rgba(56, 189, 248, 0.6);
        color: #38bdf8;
      }
      .detail-credit-pill.spatial-focus {
        outline: 2px solid #38bdf8 !important;
        outline-offset: 1px !important;
        box-shadow: 0 4px 14px rgba(14, 165, 233, 0.22) !important;
      }
      .detail-credit-pill.detail-provider-launch-btn:hover,
      .detail-credit-pill.detail-provider-launch-btn.spatial-focus {
        background: rgba(14, 165, 233, 0.24);
        border-color: #38bdf8 !important;
        color: #ffffff;
      }
      @media (max-width: 640px) {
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
      }
      body[data-theme="light"] .detail-credits-drawer,
      body[data-theme="light"] .detail-credits-glass-strip {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 2px 12px rgba(15, 23, 42, 0.06);
      }
      body[data-theme="light"] .detail-facts-head {
        background: #f8fafc;
        border-bottom-color: #e2e8f0;
      }
      body[data-theme="light"] .detail-facts-title,
      body[data-theme="light"] .detail-fact-label,
      body[data-theme="light"] .detail-credits-launch-label {
        color: #475569;
      }
      body[data-theme="light"] .detail-fact-avatar {
        border-color: #cbd5e1;
        background: #e2e8f0;
      }
      body[data-theme="light"] .detail-fact-avatar.is-initials {
        color: #334155;
      }
      body[data-theme="light"] .detail-fact-status.is-status-running {
        color: #047857;
      }
      body[data-theme="light"] .detail-fact-status.is-status-ended {
        color: #334155;
      }
      body[data-theme="light"] .detail-fact-status.is-status-planned {
        color: #b45309;
      }
      body[data-theme="light"] .detail-fact-status-ep {
        color: #64748b;
      }
      body[data-theme="light"] .detail-credits-drawer.detail-info-focus-box.spatial-focus {
        background: #f8fafc;
        border-color: #0284c7;
        box-shadow: 0 0 0 2px rgba(2, 132, 199, 0.3), 0 8px 20px rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .detail-credits-drawer.detail-info-focus-box.is-focus-group-active {
        background: #ffffff;
        border-color: #0284c7;
      }
      body[data-theme="light"] .detail-focus-box-hint {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #075985;
      }
      body[data-theme="light"] .detail-credits-launch-row {
        border-top-color: #e2e8f0;
      }
      body[data-theme="light"] .detail-credit-sep {
        color: #94a3b8;
      }
      body[data-theme="light"] .detail-credit-pill,
      body[data-theme="light"] .detail-credit-static {
        color: #0f172a;
      }
      body[data-theme="light"] .detail-credit-pill.detail-provider-launch-btn {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .detail-credit-pill b,
      body[data-theme="light"] .detail-credit-static b {
        color: #475569;
      }
      body[data-theme="light"] .detail-credit-pill:hover,
      body[data-theme="light"] .detail-credit-pill.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0369a1;
      }
      body[data-theme="light"] .detail-credit-pill.spatial-focus {
        outline: 2px solid #0284c7 !important;
        box-shadow: 0 4px 12px rgba(2, 132, 199, 0.2) !important;
      }
      body[data-theme="light"] .detail-credit-pill.detail-provider-launch-btn:hover,
      body[data-theme="light"] .detail-credit-pill.detail-provider-launch-btn.spatial-focus {
        background: #e0f2fe;
        border-color: #0284c7 !important;
        color: #0c4a6e;
      }
      #detailContentBodyEl .season-tab-btn,
      #detailContentBodyEl .btn-stream-clean,
      #detailContentBodyEl .ep-row,
      #detailContentBodyEl .detail-cast-card,
      #detailContentBodyEl .detail-sim-card {
        scroll-margin-top: calc(var(--sticky-header-height, 56px) + 18px);
      }
      .detail-section-block {
        display: flex;
        flex-direction: column;
        gap: calc(11px * var(--scale-all));
      }
      .detail-section-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .detail-section-header-right {
        display: inline-flex;
        align-items: center;
        gap: 8px;
      }
      .detail-header-nav-group {
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .detail-section-heading {
        display: inline-flex;
        align-items: center;
        gap: 9px;
        margin: 0;
        font-size: calc(16.5px * var(--scale-text));
        font-weight: 800;
        color: var(--text, #f3f4f6);
        letter-spacing: -0.015em;
      }
      .detail-section-heading::before {
        content: "";
        display: inline-block;
        width: 3px;
        height: calc(16px * var(--scale-text));
        border-radius: 99px;
        background: var(--accent-primary, #38bdf8);
      }
      body[data-theme="light"] .detail-section-heading::before {
        background: #0284c7;
        box-shadow: none;
      }
      /* Cast-, Filmreihen- & Empfehlungs-Slider im einheitlichen 2:3 Filmcover-Design mit schlanken Glas-Balken links & rechts */
      .detail-carousel-wrap {
        position: relative;
        width: 100%;
        display: flex;
        align-items: stretch;
        gap: calc(8px * var(--scale-cover));
      }
      .detail-cast-track {
        flex: 1;
        min-width: 0;
        display: flex;
        gap: var(--detail-carousel-gap, calc(11px * var(--scale-cover)));
        overflow-x: auto;
        overflow-y: hidden;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-x pan-y;
        padding: 6px 6px 12px;
        scroll-behavior: smooth;
        scrollbar-width: none;
        cursor: grab;
        user-select: none;
        box-sizing: border-box;
      }
      .detail-cast-track.is-dragging,
      .detail-similar-track.is-dragging {
        cursor: grabbing;
        scroll-behavior: auto;
      }
      .detail-cast-track::-webkit-scrollbar { display: none; }
      .detail-cast-card {
        position: relative;
        flex: 0 0 auto;
        width: var(--detail-carousel-card-w, calc(clamp(114px, 11vw, 134px) * var(--scale-cover)));
        aspect-ratio: 2 / 3;
        border-radius: 10px;
        overflow: hidden;
        background: var(--card, #1a1d24);
        border: 1px solid rgba(255, 255, 255, 0.11);
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
        cursor: pointer;
        transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
      }
      .detail-cast-card.spatial-focus {
        transform: translateY(-2px);
        border-color: #38bdf8 !important;
        outline: 2px solid #38bdf8 !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.55), 0 12px 24px rgba(0, 0, 0, 0.82) !important;
      }
      .detail-cast-photo-wrap {
        width: 100%;
        height: 100%;
        overflow: hidden;
        background: var(--card, #1a1d24);
      }
      .detail-cast-photo {
        width: 100%;
        height: 100%;
        object-fit: cover;
        object-position: center 18%;
        display: block;
        transition: transform 0.24s ease;
      }
      .detail-cast-card.spatial-focus .detail-cast-photo {
        transform: scale(1.05);
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .detail-cast-card:hover {
          transform: translateY(-2px);
          border-color: #38bdf8 !important;
          outline: 2px solid #38bdf8 !important;
          outline-offset: -2px !important;
          box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.55), 0 12px 24px rgba(0, 0, 0, 0.82) !important;
        }
        body:not(.kb-nav-active):not(.touch-nav-active) .detail-cast-card:hover .detail-cast-photo {
          transform: scale(1.05);
        }
      }
      .detail-cast-info {
        position: absolute;
        inset: auto 0 0 0;
        padding: 26px 9px 8px;
        background: linear-gradient(180deg, transparent 0%, rgba(11, 12, 15, 0.86) 48%, rgba(11, 12, 15, 0.98) 100%);
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .detail-cast-name {
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 800;
        color: #f3f4f6;
        line-height: 1.22;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .detail-cast-role {
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 600;
        color: #9ca3af;
        line-height: 1.18;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      /* Horizontale Filmreihen- & "Das könnte dir auch gefallen" Cover-Reihe (100% identische 2:3 Cover-Größe zu Cast via --detail-carousel-card-w) */
      .detail-similar-track {
        flex: 1;
        min-width: 0;
        display: flex;
        gap: var(--detail-carousel-gap, calc(11px * var(--scale-cover)));
        overflow-x: auto;
        overflow-y: hidden;
        -webkit-overflow-scrolling: touch;
        touch-action: pan-x pan-y;
        padding: 6px 6px 12px;
        scroll-behavior: smooth;
        scrollbar-width: none;
        cursor: grab;
        user-select: none;
        box-sizing: border-box;
      }
      .detail-similar-track::-webkit-scrollbar { display: none; }
      .detail-sim-card {
        position: relative;
        flex: 0 0 auto;
        width: var(--detail-carousel-card-w, calc(clamp(114px, 11vw, 134px) * var(--scale-cover)));
        aspect-ratio: 2 / 3;
        border-radius: 10px;
        overflow: hidden;
        background: var(--card, #1a1d24);
        border: 1px solid rgba(255, 255, 255, 0.11);
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.55);
        cursor: pointer;
        content-visibility: auto;
        contain-intrinsic-size: auto 190px;
        transition: transform 0.18s ease, border-color 0.18s ease, box-shadow 0.18s ease;
      }
      .detail-sim-card.spatial-focus,
      .detail-sim-card:hover {
        content-visibility: visible;
      }
      .detail-sim-card.is-current-part {
        border-color: #38bdf8;
        box-shadow: 0 0 0 2px rgba(56, 189, 248, 0.45), 0 10px 24px rgba(0, 0, 0, 0.75);
      }
      .detail-sim-card.spatial-focus {
        transform: translateY(-2px);
        border-color: #38bdf8 !important;
        outline: 2px solid #38bdf8 !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.55), 0 12px 24px rgba(0, 0, 0, 0.82) !important;
      }
      @media (hover: hover) and (pointer: fine) {
        body:not(.kb-nav-active):not(.touch-nav-active) .detail-sim-card:hover {
          transform: translateY(-2px);
          border-color: #38bdf8 !important;
          outline: 2px solid #38bdf8 !important;
          outline-offset: -2px !important;
          box-shadow: inset 0 0 0 1px rgba(56, 189, 248, 0.55), 0 12px 24px rgba(0, 0, 0, 0.82) !important;
        }
      }
      .detail-sim-current-badge {
        position: absolute;
        top: 6px;
        left: 6px;
        z-index: 4;
        background: #ffffff;
        color: #0b0c0f;
        font-size: calc(9.5px * var(--scale-text));
        font-weight: 900;
        padding: 2px 7px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.9);
        box-shadow: 0 4px 12px rgba(0, 0, 0, 0.55);
      }
      .detail-sim-poster {
        width: 100%;
        height: 100%;
        object-fit: cover;
        display: block;
      }
      .detail-sim-overlay {
        position: absolute;
        inset: auto 0 0 0;
        padding: 26px 9px 8px;
        background: linear-gradient(180deg, transparent 0%, rgba(11, 12, 15, 0.86) 48%, rgba(11, 12, 15, 0.98) 100%);
        display: flex;
        flex-direction: column;
        gap: 2px;
      }
      .detail-sim-title {
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 800;
        color: #f3f4f6;
        line-height: 1.22;
        display: -webkit-box;
        -webkit-line-clamp: 2;
        -webkit-box-orient: vertical;
        overflow: hidden;
      }
      .detail-sim-sub {
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 600;
        color: #9ca3af;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      /* Schlanke hohe Glas-Balken (‹ / ›) direkt links & rechts NEBEN der Cover-Reihe */
      .detail-carousel-side-btn {
        flex: 0 0 calc(28px * var(--scale-menu));
        width: calc(28px * var(--scale-menu));
        margin: 5px 0 12px;
        padding: 0;
        border-radius: 10px;
        background: rgba(19, 21, 26, 0.88);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #f3f4f6;
        font-size: calc(18px * var(--scale-text));
        font-weight: 900;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.48);
        transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease, opacity 0.18s ease, transform 0.14s ease, box-shadow 0.16s ease;
        user-select: none;
      }
      .detail-carousel-side-btn:hover {
        background: rgba(34, 38, 47, 0.96);
        border-color: var(--accent-primary);
        color: #ffffff;
        box-shadow: 0 8px 20px rgba(0, 0, 0, 0.56);
      }
      .detail-carousel-side-btn:active {
        transform: scale(0.97);
      }
      .detail-carousel-side-btn.is-edge-disabled {
        opacity: 0.24;
        cursor: default;
        pointer-events: none;
      }
      body[data-theme="light"] .detail-cast-card,
      body[data-theme="light"] .detail-sim-card {
        background: #e2e8f0;
        border-color: rgba(15, 23, 42, 0.14);
        box-shadow: 0 5px 14px rgba(15, 23, 42, 0.12);
      }
      body[data-theme="light"] .detail-carousel-side-btn {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
        box-shadow: 0 4px 12px rgba(15, 23, 42, 0.08);
      }
      body[data-theme="light"] .detail-carousel-side-btn:hover {
        background: #e0f2fe;
        border-color: #0284c7;
        color: #0369a1;
        box-shadow: 0 6px 16px rgba(2, 132, 199, 0.18);
      }
      @media (max-width: 640px) {
        .detail-carousel-side-btn {
          flex: 0 0 24px;
          width: 24px;
          font-size: 16px;
          border-radius: 8px;
        }
      }
      /* Schauspieler- & Regie-Spotlight-Overlay (Mini-Filmografie direkt über der Detailansicht) */
      .person-spotlight-backdrop {
        position: fixed;
        inset: 0;
        z-index: 260;
        background: rgba(3, 7, 18, 0.78);
        backdrop-filter: blur(14px);
        -webkit-backdrop-filter: blur(14px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: calc(20px + var(--tg-safe-top, 0px)) calc(20px + var(--tg-safe-right, 0px)) calc(20px + var(--tg-safe-bottom, 0px)) calc(20px + var(--tg-safe-left, 0px));
        animation: fadeIn 0.18s ease;
      }
      .person-spotlight-card {
        width: min(880px, 96vw);
        max-height: 86vh;
        display: flex;
        flex-direction: column;
        gap: 16px;
        padding: 22px 24px;
        border-radius: 20px;
        background: #14161c;
        border: 1px solid rgba(255, 255, 255, 0.12);
        box-shadow: 0 28px 70px rgba(0, 0, 0, 0.88);
        overflow-y: auto;
      }
      .person-spotlight-header {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 14px;
        flex-wrap: wrap;
        padding-bottom: 14px;
        border-bottom: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.09));
      }
      .person-spotlight-profile {
        display: flex;
        align-items: center;
        gap: 16px;
        min-width: 0;
      }
      .person-spotlight-avatar {
        width: calc(74px * var(--scale-cover));
        height: calc(74px * var(--scale-cover));
        border-radius: 50%;
        object-fit: cover;
        object-position: center 20%;
        border: 2px solid #38bdf8;
        background: #0f172a;
        flex-shrink: 0;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65);
      }
      .person-spotlight-name {
        font-size: calc(22px * var(--scale-text));
        font-weight: 900;
        color: #ffffff;
        margin: 0;
        line-height: 1.15;
      }
      .person-spotlight-sub {
        font-size: calc(12.5px * var(--scale-text));
        color: #7dd3fc;
        font-weight: 700;
        margin-top: 3px;
      }
      .person-spotlight-bio {
        font-size: calc(12.5px * var(--scale-text));
        color: #cbd5e1;
        line-height: 1.55;
        display: -webkit-box;
        -webkit-line-clamp: 3;
        -webkit-box-orient: vertical;
        overflow: hidden;
        cursor: default;
      }
      .person-spotlight-bio.is-expandable {
        cursor: pointer;
      }
      .person-spotlight-bio.is-expanded {
        display: block !important;
        -webkit-line-clamp: unset !important;
        max-height: 180px;
        overflow-y: auto;
        padding-right: 4px;
      }
      body[data-theme="light"] .person-spotlight-backdrop {
        background: rgba(15, 23, 42, 0.45);
      }
      body[data-theme="light"] .person-spotlight-card {
        background: #ffffff;
        border-color: #cbd5e1;
        box-shadow: 0 22px 54px rgba(15, 23, 42, 0.24);
      }
      body[data-theme="light"] .person-spotlight-avatar {
        border-color: #0284c7;
        background: #e2e8f0;
        box-shadow: 0 6px 16px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] .person-spotlight-name {
        color: #0f172a;
      }
      body[data-theme="light"] .person-spotlight-sub {
        color: #0369a1;
      }
      body[data-theme="light"] .person-spotlight-bio {
        color: #334155;
      }
      .person-spotlight-grid {
        display: grid;
        grid-template-columns: repeat(auto-fill, minmax(calc(132px * var(--scale-cover)), 1fr));
        gap: calc(12px * var(--scale-cover));
        padding: 6px;
        box-sizing: border-box;
      }
      /* Live-Zoom-Badge (oben rechts bei L2/R2 oder +/-) & Controller-HUD (PlayStation / Xbox) */
      #liveZoomBadgeEl {
        position: fixed;
        top: calc(var(--sticky-header-height, 54px) + 12px);
        right: 18px;
        z-index: 1650;
        background: rgba(17, 19, 24, 0.94);
        backdrop-filter: blur(16px);
        -webkit-backdrop-filter: blur(16px);
        border: 1px solid rgba(255, 255, 255, 0.18);
        color: #f3f4f6;
        padding: 6px 14px;
        border-radius: 999px;
        font-size: 13px;
        font-weight: 900;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
        pointer-events: none;
        opacity: 0;
        transform: translateY(-8px) scale(0.96);
        transition: opacity 0.18s ease, transform 0.18s ease;
      }
      #liveZoomBadgeEl.visible {
        opacity: 1;
        transform: translateY(0) scale(1);
      }
      body[data-theme="light"] #liveZoomBadgeEl {
        background: #ffffff;
        border-color: #0284c7;
        color: #0f172a;
        box-shadow: 0 8px 22px rgba(15, 23, 42, 0.16);
      }
      #controllerHudBar {
        position: fixed;
        bottom: 12px;
        right: 14px;
        z-index: 155;
        display: none;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        background: rgba(10, 15, 26, 0.92);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(56, 189, 248, 0.32);
        border-radius: 999px;
        padding: 5px 13px;
        font-size: 11.5px;
        font-weight: 700;
        color: #cbd5e1;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.68);
        pointer-events: none;
      }
      #controllerHudBar.visible {
        display: inline-flex;
      }
      #controllerHudBar b {
        color: #38bdf8;
        font-weight: 900;
      }
      body[data-theme="light"] #controllerHudBar {
        background: rgba(255, 255, 255, 0.95);
        border-color: #cbd5e1;
        color: #334155;
        box-shadow: 0 6px 20px rgba(15, 23, 42, 0.14);
      }
      body[data-theme="light"] #controllerHudBar b {
        color: #0284c7;
      }
      /* Ruhige, geräteadaptive Fokus-Info-Zeile am unteren Bildrand beim Durchblättern des Katalogs */
      .catalog-focus-info-bar {
        position: fixed;
        left: 50%;
        bottom: max(12px, calc(env(safe-area-inset-bottom, 0px) + 8px));
        transform: translate(-50%, 10px);
        z-index: 158;
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        max-width: min(94vw, 820px);
        min-height: 38px;
        max-height: 46px;
        padding: 6px 14px;
        border-radius: 12px;
        background: rgba(8, 13, 26, 0.90);
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        border: 1px solid rgba(56, 189, 248, 0.30);
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.64);
        color: #e2e8f0;
        font-size: calc(12px * var(--scale-text));
        opacity: 0;
        pointer-events: none;
        transition: opacity 280ms cubic-bezier(0.22, 1, 0.36, 1), transform 260ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .catalog-focus-info-bar.visible {
        opacity: 1;
        transform: translate(-50%, 0);
        pointer-events: auto;
      }
      .catalog-focus-info-bar.is-title-only {
        justify-content: center;
        padding: 6px 16px;
        max-width: min(90vw, 600px);
      }
      .catalog-focus-info-bar.is-title-only .cfi-title {
        max-width: min(56vw, 380px);
      }
      body.in-hero-slider .catalog-focus-info-bar,
      body.hero-slider-expanded:not(.hero-scrolled-past) .catalog-focus-info-bar,
      body:has(#filterSidebarDrawer.open) .catalog-focus-info-bar,
      body:has(#tvQuickJumpElevator.has-subpanel) .catalog-focus-info-bar,
      body:has(#searchAutocompleteBox.open) .catalog-focus-info-bar,
      body:has(#searchGenreDropdownOverlay.open) .catalog-focus-info-bar,
      body:has(#modalRoot .modal-backdrop) .catalog-focus-info-bar,
      body:has(.tp-overlay-backdrop) .catalog-focus-info-bar,
      body:has(.is-trailer-foreground-mode) .catalog-focus-info-bar {
        opacity: 0 !important;
        pointer-events: none !important;
      }
      body[data-device="tv"] .catalog-focus-info-bar {
        bottom: 22px;
        padding: 7px 16px;
        border-color: rgba(56, 189, 248, 0.42);
      }
      .cfi-left {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        overflow: hidden;
      }
      .cfi-title {
        font-weight: 800;
        color: #ffffff;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        max-width: min(36vw, 290px);
      }
      .cfi-meta {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        color: #94a3b8;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 600;
        white-space: nowrap;
        font-variant-numeric: tabular-nums;
      }
      .cfi-rating {
        color: #fbbf24;
        font-weight: 800;
      }
      .cfi-vip-dot {
        width: 7px;
        height: 7px;
        border-radius: 50%;
        background: #10b981;
        box-shadow: 0 0 6px rgba(16, 185, 129, 0.85);
        flex-shrink: 0;
      }
      .cfi-saved-mark {
        color: #34d399;
        font-weight: 800;
      }
      .cfi-divider {
        width: 1px;
        height: 18px;
        background: rgba(148, 163, 184, 0.24);
        flex-shrink: 0;
      }
      .cfi-hints {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .cfi-hint-btn {
        background: transparent;
        border: 1px solid transparent;
        border-radius: 7px;
        padding: 3px 6px;
        color: #cbd5e1;
        font-size: calc(11px * var(--scale-text));
        font-weight: 600;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        white-space: nowrap;
        cursor: pointer;
        transition: background 0.14s ease, color 0.14s ease, border-color 0.14s ease;
      }
      .cfi-hint-btn:hover {
        background: rgba(56, 189, 248, 0.14);
        border-color: rgba(56, 189, 248, 0.35);
        color: #ffffff;
      }
      .cfi-hint-btn.is-static {
        cursor: default;
        opacity: 0.82;
      }
      .cfi-hint-btn.is-static:hover {
        background: transparent;
        border-color: transparent;
        color: #cbd5e1;
      }
      .cfi-hint-btn kbd {
        font-family: inherit;
        font-size: calc(10px * var(--scale-text));
        font-weight: 800;
        padding: 1px 6px;
        border-radius: 5px;
        background: rgba(255, 255, 255, 0.09);
        border: 1px solid rgba(255, 255, 255, 0.20);
        color: #f8fafc;
        letter-spacing: 0.15px;
      }
      @media (max-width: 780px) {
        .cfi-divider,
        .cfi-hints {
          display: none;
        }
        .cfi-title {
          max-width: 54vw;
        }
      }
      @media (max-width: 640px) {
        .detail-content-body {
          padding: calc(var(--sticky-header-height, 54px) + 58px) 16px 56px;
        }
        #controllerHudBar {
          display: none !important;
        }
        body:not(.kb-nav-active) .catalog-focus-info-bar {
          display: none !important;
        }
      }
      .ep-icon-btn {
        padding: 4px 7px !important;
        font-size: calc(11px * var(--scale-text)) !important;
        border-radius: 6px;
        background: rgba(255,255,255,0.04);
        border: 1px solid rgba(255,255,255,0.1);
        color: #94a3b8;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease, transform 0.14s ease, box-shadow 0.14s ease, opacity 0.14s ease;
      }
      .ep-icon-btn:hover {
        background: rgba(255,255,255,0.14);
        color: #fff;
      }
      body[data-theme="light"] .ep-icon-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      body[data-theme="light"] .ep-icon-btn:hover,
      body[data-theme="light"] .ep-icon-btn.spatial-focus {
        background: #e2e8f0;
        border-color: #94a3b8;
        color: #0f172a;
      }
      /* Sub-Modal für "Folgen korrigieren" & "Fehler melden" */
      .submodal-backdrop {
        position: fixed;
        inset: 0;
        z-index: 240;
        background: rgba(2, 6, 23, 0.84);
        backdrop-filter: blur(6px);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 14px;
        animation: fadeIn 0.14s ease;
      }
      .submodal-box {
        background: var(--surface);
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 16px;
        width: 100%;
        max-width: 520px;
        max-height: 90vh;
        overflow-y: auto;
        padding: 20px 22px;
        box-shadow: 0 24px 60px rgba(0,0,0,0.92);
        box-sizing: border-box;
      }
      .modal-body { padding: 14px 18px 20px; }
      .detail-meta-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(210px, 1fr));
        gap: 8px;
        margin: 10px 0;
        background: rgba(255,255,255,0.03);
        border: 1px solid rgba(255,255,255,0.08);
        border-radius: 10px;
        padding: 10px;
      }
      .detail-meta-row {
        display: flex;
        flex-direction: column;
        gap: 4px;
      }
      .detail-meta-label {
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        color: #94a3b8;
        text-transform: uppercase;
        letter-spacing: 0.4px;
      }
      /* Flache Serien-Staffel-Leiste & ruhige Trennlinien-Liste ohne verschachtelte Karten */
      .season-toolbar-row {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 10px;
        flex-wrap: wrap;
        margin-bottom: 8px;
        padding: 0 0 10px 0;
        background: transparent;
        border: none;
        border-bottom: 1px solid rgba(255, 255, 255, 0.08);
        border-radius: 0;
      }
      body[data-theme="light"] .season-toolbar-row {
        background: transparent;
        border-bottom-color: rgba(17, 20, 24, 0.09);
      }
      .season-tab-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.10);
        color: #d1d5db;
        padding: 5px 13px;
        border-radius: 8px;
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: background-color 0.16s ease, border-color 0.16s ease, color 0.16s ease;
      }
      .season-tab-btn:hover,
      .season-tab-btn.spatial-focus {
        background: rgba(255, 255, 255, 0.12);
        border-color: var(--accent-primary);
        color: #ffffff;
      }
      .season-tab-btn.active {
        background: #f3f4f6;
        border-color: #f3f4f6;
        color: #0b0c0f;
      }
      body[data-theme="light"] .season-tab-btn {
        background: #f2f4f7;
        border-color: #d4d8e0;
        color: #343a46;
      }
      body[data-theme="light"] .season-tab-btn:not(.active):hover,
      body[data-theme="light"] .season-tab-btn:not(.active).spatial-focus {
        background: #e6e9ef;
        border-color: #98a2b3;
        color: #111418;
      }
      body[data-theme="light"] .season-tab-btn.active,
      body[data-theme="light"] .season-tab-btn.active:hover,
      body[data-theme="light"] .season-tab-btn.active.spatial-focus {
        background: #111418;
        border-color: #111418;
        color: #ffffff;
      }
      .ep-row {
        display: flex;
        flex-direction: column;
        align-items: stretch;
        justify-content: center;
        padding: calc(10px * var(--scale-menu)) calc(8px * var(--scale-menu));
        background: transparent;
        content-visibility: auto;
        contain-intrinsic-size: 0 58px;
        border-radius: 0;
        margin-bottom: 0;
        gap: 2px;
        border: none;
        border-bottom: 1px solid rgba(255, 255, 255, 0.07);
        box-shadow: none;
        transition: background-color 0.14s ease;
      }
      button, .btn, .detail-btn-glass, .detail-btn-play-white, .cinema-dock-btn, .season-tab-btn, .mode-pill, .f-pill, .recent-chip {
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;
      }
      .ep-row:hover,
      .ep-row:focus-within {
        background: rgba(255, 255, 255, 0.035);
        border-radius: 8px;
      }
      body[data-theme="light"] .ep-row {
        background: transparent;
        border-bottom-color: rgba(17, 20, 24, 0.08);
      }
      body[data-theme="light"] .ep-row:hover,
      body[data-theme="light"] .ep-row:focus-within {
        background: #f2f4f7;
      }
      .ep-row.ep-watched {
        background: transparent;
      }
      .ep-row.ep-next-up {
        background: rgba(56, 189, 248, 0.05);
        border-radius: 8px;
      }
      body[data-theme="light"] .ep-row.ep-next-up {
        background: rgba(2, 132, 199, 0.06);
      }
      .ep-row.ep-autofilled {
        border-left: none;
      }
      .ep-row-top {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        width: 100%;
        min-width: 0;
        flex-wrap: nowrap;
      }
      @media (max-width: 640px) {
        .ep-row-top {
          gap: 8px;
        }
        .stream-more-btn,
        .btn-stream-clean {
          min-height: 38px;
        }
      }
      .ep-title {
        font-size: calc(13.5px * var(--scale-text));
        font-weight: 700;
        color: #f3f4f6;
        cursor: pointer;
        min-width: 0;
        border-radius: 6px;
        padding: 2px 4px;
        margin-left: -4px;
        box-sizing: border-box;
        transition: color 0.14s ease, background-color 0.14s ease;
        display: inline-flex;
        align-items: center;
        gap: 8px;
        overflow: hidden;
        max-width: 100%;
      }
      body[data-theme="light"] .ep-title {
        color: #111418;
      }
      .ep-title.spatial-focus,
      .ep-title:hover {
        color: #38bdf8;
        background: rgba(56, 189, 248, 0.10);
      }
      .ep-title:hover .ep-name-text,
      .ep-title.spatial-focus .ep-name-text {
        color: #38bdf8;
      }
      body[data-theme="light"] .ep-title:hover .ep-name-text,
      body[data-theme="light"] .ep-title.spatial-focus .ep-name-text {
        color: #0284c7;
      }
      .ep-code-badge {
        display: inline-flex;
        align-items: center;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        color: #9ca3af;
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        letter-spacing: 0.2px;
        flex-shrink: 0;
      }
      body[data-theme="light"] .ep-code-badge {
        color: #475569;
      }
      .ep-row.ep-next-up .ep-code-badge {
        color: #38bdf8;
      }
      body[data-theme="light"] .ep-row.ep-next-up .ep-code-badge {
        color: #0284c7;
      }
      /* Lauftext (Marquee) Wrapper für Folgennamen & lange Modal-Titel */
      .ep-name-wrap,
      .inline-marquee-wrap {
        flex: 1;
        min-width: 0;
        overflow: hidden;
        position: relative;
        display: flex;
        align-items: center;
      }
      .ep-name-text,
      .inline-marquee-text {
        color: #f3f4f6;
        font-weight: 700;
        line-height: 1.35;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        display: inline-block;
        max-width: 100%;
      }
      body[data-theme="light"] .ep-name-text {
        color: #111418;
      }
      .ep-name-wrap.is-marquee-overflow,
      .inline-marquee-wrap.is-marquee-overflow {
        mask-image: linear-gradient(to right, transparent 0%, #000 3%, #000 95%, transparent 100%);
        -webkit-mask-image: linear-gradient(to right, transparent 0%, #000 3%, #000 95%, transparent 100%);
      }
      .ep-name-wrap.is-marquee-overflow .ep-name-text,
      .inline-marquee-wrap.is-marquee-overflow .inline-marquee-text {
        max-width: none !important;
        overflow: visible !important;
        text-overflow: clip !important;
        padding-right: 24px;
        will-change: transform;
        animation: cardTitleMarquee var(--marquee-dur, 6s) ease-in-out infinite;
      }
      .btn-stream-clean {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: #f3f4f6;
        font-weight: 700;
        min-height: 34px;
        padding: 5px 12px;
        border-radius: 8px;
        font-size: calc(11.5px * var(--scale-text));
        font-variant-numeric: tabular-nums;
        white-space: nowrap;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .btn-stream-clean:hover,
      .btn-stream-clean.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      body[data-theme="light"] .btn-stream-clean {
        background: #f2f4f7;
        border-color: #d4d8e0;
        color: #111418;
      }
      body[data-theme="light"] .btn-stream-clean:hover,
      body[data-theme="light"] .btn-stream-clean.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      .btn-stream-clean.prerelease {
        background: rgba(245, 158, 11, 0.14);
        border-color: rgba(245, 158, 11, 0.42);
        color: #fde68a;
      }
      .btn-stream-clean.prerelease:hover,
      .btn-stream-clean.prerelease.spatial-focus {
        background: #d97706;
        border-color: #fbbf24;
        color: #ffffff;
      }
      body[data-theme="light"] .btn-stream-clean.prerelease {
        background: #fef3c7;
        border-color: #f59e0b;
        color: #92400e;
      }
      body[data-theme="light"] .btn-stream-clean.prerelease:hover,
      body[data-theme="light"] .btn-stream-clean.prerelease.spatial-focus {
        background: #d97706;
        border-color: #b45309;
        color: #ffffff;
      }
      .ep-ghost-btn {
        background: rgba(255, 255, 255, 0.05);
        border: 1px solid rgba(255, 255, 255, 0.12);
        color: #d1d5db;
        min-height: 30px;
        padding: 4px 10px;
        border-radius: 7px;
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
      }
      .ep-ghost-btn.admin-remap-btn {
        background: rgba(14, 165, 233, 0.12);
        border-color: rgba(56, 189, 248, 0.35);
        color: #7dd3fc;
      }
      .ep-ghost-btn.admin-remap-btn:hover,
      .ep-ghost-btn.admin-remap-btn.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      .ep-row:hover .ep-ghost-btn,
      .ep-row:focus-within .ep-ghost-btn,
      .ep-ghost-btn:hover,
      .ep-ghost-btn.spatial-focus {
        opacity: 1;
      }
      .ep-ghost-btn:hover,
      .ep-ghost-btn.spatial-focus {
        opacity: 1;
        background: rgba(255, 255, 255, 0.14);
        border-color: rgba(255, 255, 255, 0.28);
        color: #ffffff;
      }
      .ep-ghost-btn.saved {
        opacity: 1;
        background: rgba(16, 185, 129, 0.18);
        border-color: rgba(16, 185, 129, 0.48);
        color: #6ee7b7;
      }
      body[data-theme="light"] .ep-ghost-btn {
        background: #f2f4f7;
        border-color: #d4d8e0;
        color: #343a46;
        opacity: 0.94;
      }
      body[data-theme="light"] .ep-ghost-btn:hover,
      body[data-theme="light"] .ep-ghost-btn.spatial-focus {
        background: #e6e9ef;
        border-color: #98a2b3;
        color: #111418;
      }
      body[data-theme="light"] .ep-ghost-btn.admin-remap-btn {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #0369a1;
      }
      body[data-theme="light"] .ep-ghost-btn.admin-remap-btn:hover,
      body[data-theme="light"] .ep-ghost-btn.admin-remap-btn.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      body[data-theme="light"] .ep-ghost-btn.saved {
        background: #d1fae5;
        border-color: #10b981;
        color: #065f46;
      }
      body[data-theme="light"] .ep-ghost-btn.saved:hover,
      body[data-theme="light"] .ep-ghost-btn.saved.spatial-focus {
        background: #a7f3d0;
        border-color: #059669;
        color: #064e3b;
      }
      .ep-version-switcher-box {
        display: inline-flex;
        gap: 3px;
        align-items: center;
        background: rgba(15, 23, 42, 0.65);
        padding: 2px 4px;
        border-radius: 7px;
        border: 1px solid rgba(148, 163, 184, 0.22);
      }
      body[data-theme="light"] .ep-version-switcher-box {
        background: #f1f5f9;
        border-color: #cbd5e1;
      }
      .ep-quick-search-wrap {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: rgba(15, 23, 42, 0.72);
        border: 1px solid rgba(148, 163, 184, 0.25);
        border-radius: 8px;
        padding: 2px 7px;
      }
      body[data-theme="light"] .ep-quick-search-wrap {
        background: #ffffff;
        border-color: #cbd5e1;
      }
      .ep-season-send-btn {
        padding: 5px 10px;
        font-size: 11.5px;
        border-color: rgba(56, 189, 248, 0.45);
        color: #7dd3fc;
      }
      body[data-theme="light"] .ep-season-send-btn {
        background: #e0f2fe;
        border-color: #38bdf8;
        color: #075985;
      }
      body[data-theme="light"] .ep-season-send-btn:hover {
        background: #0284c7;
        border-color: #0369a1;
        color: #ffffff;
      }
      .ep-story-body-box {
        font-size: 13px;
        line-height: 1.6;
        color: var(--text);
        background: rgba(15, 23, 42, 0.68);
        border: 1px solid rgba(148, 163, 184, 0.2);
        border-radius: 10px;
        padding: 12px;
        max-height: 220px;
        overflow-y: auto;
      }
      body[data-theme="light"] .ep-story-body-box {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .ep-name-text,
      body[data-theme="light"] .inline-marquee-text {
        color: #0f172a;
      }
      /* Kino-Titel im Hero-Slider & Detail-Hero bleiben im Light Mode immer strahlend weiß auf dunklem Szenenbild */
      body[data-theme="light"] .hero-title-text,
      body[data-theme="light"] .detail-monumental-title,
      body[data-theme="light"] .hero .inline-marquee-text,
      body[data-theme="light"] .detail-hero-stage .inline-marquee-text {
        color: #ffffff !important;
        text-shadow: 0 4px 20px rgba(0, 0, 0, 0.92), 0 1px 4px rgba(0, 0, 0, 0.9) !important;
      }
      body[data-theme="light"] .detail-monumental-title:hover {
        color: #7dd3fc !important;
      }
      body[data-theme="light"] .ep-code-badge {
        background: #e0f2fe;
        border-color: #7dd3fc;
        color: #0369a1;
      }
      /* Vorher -> Nachher Vergleichsbox im Admin Folgen-Korrektur-Modal */
      .ep-remap-compare-grid {
        display: grid;
        grid-template-columns: 1fr auto 1fr;
        gap: 8px;
        align-items: stretch;
        margin-bottom: 12px;
      }
      @media (max-width: 540px) {
        .ep-remap-compare-grid {
          grid-template-columns: 1fr;
        }
        .ep-remap-compare-arrow {
          transform: rotate(90deg);
          margin: -2px auto;
        }
      }
      .ep-remap-card {
        padding: 10px 11px;
        border-radius: 10px;
        background: rgba(15, 23, 42, 0.72);
        border: 1px solid rgba(148, 163, 184, 0.24);
        display: flex;
        flex-direction: column;
        gap: 4px;
        min-width: 0;
      }
      .ep-remap-card.target {
        background: rgba(14, 165, 233, 0.11);
        border-color: rgba(56, 189, 248, 0.5);
      }
      body[data-theme="light"] .ep-remap-card {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .ep-remap-card.target {
        background: #f0f9ff;
        border-color: #38bdf8;
      }
      .ep-remap-compare-arrow {
        display: flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        font-weight: 900;
        color: #38bdf8;
        padding: 0 2px;
      }
      .stream-meta-pill {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 800;
        padding: 2px 7px;
        border-radius: 6px;
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #e2e8f0;
        font-variant-numeric: tabular-nums;
      }
      body[data-theme="light"] .stream-meta-pill {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #334155;
      }
      .stream-meta-pill.size {
        background: rgba(2, 132, 199, 0.18);
        border-color: rgba(56, 189, 248, 0.4);
        color: #7dd3fc;
      }
      .stream-meta-pill.tags {
        background: rgba(245, 158, 11, 0.16);
        border-color: rgba(251, 191, 36, 0.4);
        color: #fde68a;
      }
      .ep-progress-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        font-size: calc(10px * var(--scale-text));
        font-weight: 800;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(16, 185, 129, 0.22);
        border: 1px solid rgba(16, 185, 129, 0.5);
        color: #6ee7b7;
        flex-shrink: 0;
      }
      .ep-progress-badge.next {
        background: rgba(14, 165, 233, 0.22);
        border-color: rgba(56, 189, 248, 0.55);
        color: #7dd3fc;
      }
      /* Visuelle Fortschrittsanzeige für Gedrückthalten (~450ms) der Pfeiltasten ⬅️/➡️ im Detail-Modal */
      .modal-hold-nav-indicator {
        position: fixed;
        top: 50%;
        transform: translateY(-50%);
        z-index: 280;
        background: rgba(16, 16, 24, 0.96);
        border: 1px solid var(--accent-primary);
        border-radius: 12px;
        padding: 10px 14px;
        color: #fff;
        font-size: 12px;
        font-weight: 800;
        box-shadow: 0 10px 30px rgba(0,0,0,0.85);
        display: none;
        flex-direction: column;
        gap: 6px;
        min-width: 170px;
        max-width: 240px;
        pointer-events: none;
      }
      .modal-hold-nav-indicator.left { left: 16px; }
      .modal-hold-nav-indicator.right { right: 16px; }
      .modal-hold-nav-track {
        width: 100%;
        height: 6px;
        background: rgba(255,255,255,0.14);
        border-radius: 999px;
        overflow: hidden;
      }
      .modal-hold-nav-bar {
        width: 0%;
        height: 100%;
        background: linear-gradient(90deg, var(--accent-primary), #10b981);
        transition: width 450ms linear;
      }
      body[data-theme="light"] .modal-hold-nav-indicator {
        background: #ffffff;
        border-color: #0284c7;
        color: #0f172a;
        box-shadow: 0 10px 26px rgba(15, 23, 42, 0.18);
      }
      body[data-theme="light"] .modal-hold-nav-track {
        background: #e2e8f0;
      }
      .embed-box { margin: 10px 0; background: #000; border-radius: 8px; overflow: hidden; border: 1px solid rgba(255,255,255,0.15); }
      .embed-frame { width: 100%; aspect-ratio: 16/9; border: 0; display: block; background: #000; }
      .chip-grid { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
      .panel-box { background: #16181f; border: 1px solid rgba(255, 255, 255, 0.09); border-radius: 12px; padding: 14px; margin-bottom: 12px; }
      .lightbox-backdrop { position: fixed; inset: 0; z-index: 1700; background: rgba(7, 8, 11, 0.95); backdrop-filter: blur(10px); display: flex; flex-direction: column; align-items: center; justify-content: center; padding: calc(14px + var(--tg-safe-top, 0px)) calc(14px + var(--tg-safe-right, 0px)) calc(14px + var(--tg-safe-bottom, 0px)) calc(14px + var(--tg-safe-left, 0px)); overflow: hidden; }
      .lightbox-toolbar { position: relative; z-index: 5; display: flex; justify-content: space-between; align-items: center; width: 100%; max-width: 720px; margin-bottom: 12px; gap: 12px; padding: 10px 14px; border-radius: 14px; background: rgba(19, 21, 26, 0.92); border: 1px solid rgba(255, 255, 255, 0.14); box-shadow: 0 8px 24px rgba(0, 0, 0, 0.65); }
      .lightbox-img { position: relative; z-index: 1; max-width: 96vw; max-height: 78vh; object-fit: contain; border-radius: 10px; box-shadow: 0 14px 44px rgba(0,0,0,0.92); transition: transform 0.22s cubic-bezier(0.16, 1, 0.3, 1); cursor: zoom-in; }
      .lightbox-img.zoomed { transform: scale(1.62); cursor: zoom-out; }
      a.link { color: #38bdf8; text-decoration: none; font-weight: 600; }
      body[data-theme="light"] a.link { color: #0284c7; }
      #hudToast {
        position: fixed;
        bottom: max(16px, calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))));
        left: 50%;
        right: auto;
        transform: translateX(-50%);
        z-index: 2600;
        max-width: min(calc(100vw - 20px - var(--tg-safe-left, env(safe-area-inset-left, 0px)) - var(--tg-safe-right, env(safe-area-inset-right, 0px))), 580px);
        text-align: center;
        background: #16181f;
        backdrop-filter: blur(12px);
        border: 1px solid rgba(255, 255, 255, 0.16);
        color: #f3f4f6;
        padding: 9px 16px;
        border-radius: 999px;
        font-size: 12.5px;
        font-weight: 800;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.72);
        display: none;
        align-items: center;
        justify-content: center;
        gap: 10px;
        flex-wrap: wrap;
        pointer-events: auto;
        cursor: pointer;
      }
      body[data-theme="light"] #hudToast {
        background: #ffffff;
        border-color: #d4d8e0;
        color: #111418;
        box-shadow: 0 10px 28px rgba(17, 20, 24, 0.16);
      }
      .hud-toast-action-btn {
        background: #0284c7;
        color: #ffffff;
        border: 1px solid #0ea5e9;
        border-radius: 999px;
        padding: 5px 12px;
        font-size: 11.5px;
        font-weight: 800;
        cursor: pointer;
        white-space: nowrap;
      }
      .hud-toast-action-btn:hover { background: #0369a1; }
      @keyframes fadeIn { from { opacity: 0; transform: translateY(-4px); } to { opacity: 1; transform: translateY(0); } }
      /* Minimalistischer, textfreier Kino-Portal Boot-Splashscreen in exakten Hauptseiten-Farben */
      #tmaBootSplashscreen {
        position: fixed;
        inset: 0;
        z-index: 9999;
        background: var(--bg, #0b0c0f);
        display: flex;
        align-items: center;
        justify-content: center;
        padding: 24px;
        transition: opacity 0.28s cubic-bezier(0.22, 1, 0.36, 1), transform 0.28s cubic-bezier(0.22, 1, 0.36, 1);
        user-select: none;
        overflow: hidden;
      }
      #tmaBootSplashscreen.splash-hidden {
        opacity: 0;
        transform: scale(1.035);
        pointer-events: none;
      }
      .tp-portal-stage {
        position: relative;
        width: 112px;
        height: 112px;
        display: flex;
        align-items: center;
        justify-content: center;
      }
      .tp-portal-glow {
        position: absolute;
        inset: -26px;
        border-radius: 50%;
        background: radial-gradient(circle, rgba(14, 165, 233, 0.22) 0%, rgba(56, 189, 248, 0.07) 44%, rgba(11, 12, 15, 0) 72%);
        animation: tpPortalGlowPulse 1.8s ease-in-out infinite alternate;
        pointer-events: none;
      }
      body[data-theme="light"] .tp-portal-glow {
        background: radial-gradient(circle, rgba(2, 132, 199, 0.18) 0%, rgba(14, 165, 233, 0.06) 44%, rgba(246, 247, 249, 0) 72%);
      }
      .tp-portal-svg {
        position: relative;
        width: 84px;
        height: 84px;
        display: block;
        overflow: visible;
      }
      .tp-portal-ring-outer {
        transform-origin: 42px 42px;
        animation: tpPortalOrbit 2.4s linear infinite;
      }
      .tp-portal-ring-inner {
        transform-origin: 42px 42px;
        animation: tpPortalCounterOrbit 3.6s ease-in-out infinite alternate;
      }
      .tp-portal-core {
        transform-origin: 42px 42px;
        animation: tpPortalCoreBreathe 1.6s ease-in-out infinite alternate;
      }
      @keyframes tpPortalOrbit {
        from { transform: rotate(0deg); }
        to { transform: rotate(360deg); }
      }
      @keyframes tpPortalCounterOrbit {
        from { transform: rotate(0deg) scale(0.95); opacity: 0.55; }
        to { transform: rotate(-75deg) scale(1.03); opacity: 0.95; }
      }
      @keyframes tpPortalCoreBreathe {
        from { transform: scale(0.96); opacity: 0.88; }
        to { transform: scale(1.05); opacity: 1; }
      }
      @keyframes tpPortalGlowPulse {
        from { transform: scale(0.92); opacity: 0.65; }
        to { transform: scale(1.08); opacity: 1; }
      }
      body[data-perf="lite"] .tp-portal-ring-outer,
      body[data-perf="lite"] .tp-portal-ring-inner,
      body[data-perf="lite"] .tp-portal-core,
      body[data-perf="lite"] .tp-portal-glow {
        animation: none !important;
      }
      @media (prefers-reduced-motion: reduce) {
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
      }
      /* Tastatur-/Controller-Modus aktiv: Am Ende des Stylesheets alle Kind-Elemente (inkl. pointer-events: auto !important) zuverlässig vom Maus-Hover entkoppeln */
      body.kb-nav-active #appRoot,
      body.kb-nav-active #appRoot *,
      body.kb-nav-active header,
      body.kb-nav-active header *,
      body.kb-nav-active #filterSidebarDrawer,
      body.kb-nav-active #filterSidebarDrawer *,
      body.kb-nav-active #tvQuickJumpElevator,
      body.kb-nav-active #tvQuickJumpElevator *,
      body.kb-nav-active #modalRoot,
      body.kb-nav-active #modalRoot *,
      body.kb-nav-active #pageJumpModalRoot,
      body.kb-nav-active #pageJumpModalRoot *,
      body.kb-nav-active #customDialogRoot,
      body.kb-nav-active #customDialogRoot *,
      body.kb-nav-active #personSpotlightOverlayRoot,
      body.kb-nav-active #personSpotlightOverlayRoot *,
      body.kb-nav-active #searchGenreDropdownOverlay,
      body.kb-nav-active #searchGenreDropdownOverlay *,
      body.kb-nav-active #smartPageIndicatorBtn,
      body.kb-nav-active #smartPageIndicatorBtn *,
      body.kb-nav-active #catalogBackToTopFab,
      body.kb-nav-active #catalogBackToTopFab *,
      body.kb-nav-active .catalog-edge-trigger-left,
      body.kb-nav-active .catalog-edge-trigger-left *,
      body.kb-nav-active .catalog-edge-trigger-right,
      body.kb-nav-active .catalog-edge-trigger-right * {
        pointer-events: none !important;
      }
      /* Harmonischer Dual-Kontrast Fokusrahmen (Cinema Sky #38bdf8 mit dunklem Kontrast-Abstand, Light Mode #0284c7 mit weißem Abstand) */
      body .hero-btn-play.is-trailer-unavailable.spatial-focus,
      body .hero-btn-play.is-trailer-unavailable:focus-visible,
      body .detail-btn-play-white.is-trailer-unavailable.spatial-focus,
      body .detail-btn-play-white.is-trailer-unavailable:focus-visible,
      body #heroCinemaPlayBtn.spatial-focus,
      body #heroCinemaPlayBtn:focus-visible,
      body #detailCinemaPlayBtn.spatial-focus,
      body #detailCinemaPlayBtn:focus-visible,
      body .cinema-pause-center-btn.spatial-focus,
      body #detailTrailerBtn.spatial-focus,
      body #detailTrailerBtn:focus-visible,
      body .cinema-overlay-btn.is-primary.spatial-focus,
      body .cinema-dock-btn.is-primary.spatial-focus,
      body .btn.blue.spatial-focus,
      body .btn.blue:focus-visible,
      body .btn.red.spatial-focus,
      body .btn.red:focus-visible,
      body .btn.primary.spatial-focus,
      body .btn.primary:focus-visible,
      body .btn.active.spatial-focus,
      body .btn.active:focus-visible,
      body .btn.hero-primary.spatial-focus,
      body .page-jump-btn.primary.spatial-focus,
      body .page-jump-btn.active.spatial-focus,
      body .media-mode-tab.active-movie.spatial-focus,
      body .media-mode-tab.active-series.spatial-focus {
        outline: 3px solid #38bdf8 !important;
        outline-offset: 2px !important;
        border-color: #7dd3fc !important;
        box-shadow: 0 0 0 2px #080c14, 0 0 0 5px #38bdf8, 0 6px 20px rgba(0, 0, 0, 0.62) !important;
        z-index: 30;
      }
      body .media-mode-tab.active-movie.spatial-focus,
      body .media-mode-tab.active-series.spatial-focus {
        outline-offset: -1px !important;
        box-shadow: inset 0 0 0 1px rgba(224, 242, 254, 0.85), 0 0 0 2px #38bdf8 !important;
      }
      body[data-theme="light"] .hero-btn-play.is-trailer-unavailable.spatial-focus,
      body[data-theme="light"] .hero-btn-play.is-trailer-unavailable:focus-visible,
      body[data-theme="light"] .detail-btn-play-white.is-trailer-unavailable.spatial-focus,
      body[data-theme="light"] .detail-btn-play-white.is-trailer-unavailable:focus-visible,
      body[data-theme="light"] #detailTrailerBtn.spatial-focus,
      body[data-theme="light"] #detailTrailerBtn:focus-visible,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white.spatial-focus,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:focus-visible,
      body[data-theme="light"] .btn.blue.spatial-focus,
      body[data-theme="light"] .btn.red.spatial-focus,
      body[data-theme="light"] .btn.primary.spatial-focus,
      body[data-theme="light"] .btn.active.spatial-focus,
      body[data-theme="light"] .page-jump-btn.primary.spatial-focus,
      body[data-theme="light"] .page-jump-btn.active.spatial-focus,
      body[data-theme="light"] .media-mode-tab.active-movie.spatial-focus,
      body[data-theme="light"] .media-mode-tab.active-series.spatial-focus {
        outline: 3px solid #0284c7 !important;
        outline-offset: 2px !important;
        border-color: #0284c7 !important;
        box-shadow: 0 0 0 2px #ffffff, 0 0 0 5px #0284c7 !important;
      }
      /* === TelePort TV-Sync, 1-Klick TV-Login & Sofa-Fernbedienungs-Dock === */
      .detail-btn-tv-cast {
        border-color: rgba(56, 189, 248, 0.55) !important;
        background: rgba(14, 165, 233, 0.16) !important;
        color: #e0f2fe !important;
      }
      .detail-btn-tv-cast:hover {
        background: rgba(14, 165, 233, 0.28) !important;
      }
      body[data-theme="light"] .detail-btn-tv-cast {
        border-color: #0284c7 !important;
        background: #e0f2fe !important;
        color: #075985 !important;
      }
      body[data-theme="light"] .detail-btn-tv-cast:hover,
      body[data-theme="light"] .detail-btn-tv-cast.spatial-focus {
        background: #0284c7 !important;
        border-color: #0369a1 !important;
        color: #ffffff !important;
      }
      .tv-sync-panel-box {
        background: rgba(10, 15, 26, 0.72);
        border: 1px solid rgba(56, 189, 248, 0.24);
        border-radius: 12px;
        padding: 10px 12px;
        display: flex;
        flex-direction: column;
        gap: 8px;
      }
      .tv-sync-device-item {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        border-radius: 10px;
        background: rgba(15, 23, 42, 0.76);
        border: 1px solid rgba(148, 163, 184, 0.2);
      }
      .tv-sync-device-item.is-selected {
        border-color: rgba(56, 189, 248, 0.65);
        background: rgba(14, 165, 233, 0.14);
      }
      .tv-sync-dot {
        display: inline-block;
        width: 8px;
        height: 8px;
        border-radius: 50%;
        background: #34d399;
        box-shadow: 0 0 8px rgba(52, 211, 153, 0.85);
        flex-shrink: 0;
      }
      .tv-sync-dot.is-relay {
        background: #38bdf8;
        box-shadow: 0 0 8px rgba(56, 189, 248, 0.85);
      }
      .tv-sync-dot.is-connecting {
        background: #fbbf24;
        box-shadow: 0 0 8px rgba(251, 191, 36, 0.85);
      }
      .tv-pair-code-display {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-variant-numeric: tabular-nums;
        font-size: 28px;
        font-weight: 900;
        letter-spacing: 5px;
        color: #38bdf8;
        background: rgba(14, 165, 233, 0.1);
        border: 1px solid rgba(56, 189, 248, 0.42);
        padding: 8px 20px;
        border-radius: 10px;
        user-select: all;
      }
      body[data-theme="light"] .tv-sync-panel-box {
        background: #f8fafc;
        border-color: #cbd5e1;
      }
      body[data-theme="light"] .tv-sync-device-item {
        background: #ffffff;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .tv-sync-device-item.is-selected {
        background: #e0f2fe;
        border-color: #0284c7;
      }
      body[data-theme="light"] .tv-pair-code-display {
        color: #0369a1;
        background: #e0f2fe;
        border-color: #38bdf8;
      }
      #tvSofaRemoteDock {
        position: fixed;
        left: 10px;
        right: 10px;
        bottom: max(8px, env(safe-area-inset-bottom, 0px));
        z-index: 440;
        display: none;
        align-items: center;
        justify-content: space-between;
        gap: 6px;
        min-height: 48px;
        padding: 6px 10px;
        border-radius: 14px;
        background: rgba(8, 13, 27, 0.94);
        border: 1px solid rgba(56, 189, 248, 0.45);
        box-shadow: 0 12px 34px rgba(0, 0, 0, 0.62), 0 0 0 1px rgba(255, 255, 255, 0.05) inset;
        backdrop-filter: blur(18px);
        -webkit-backdrop-filter: blur(18px);
        color: #f8fafc;
        max-width: 560px;
        margin: 0 auto;
      }
      #tvSofaRemoteDock.is-visible {
        display: flex;
      }
      #tvSofaRemoteDock.is-collapsed {
        left: auto;
        right: 12px;
        width: auto;
        min-height: 42px;
        padding: 6px 12px;
      }
      .tv-sofa-meta {
        display: flex;
        align-items: center;
        gap: 7px;
        min-width: 0;
        flex: 1;
        font-size: 12px;
        font-weight: 700;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tv-sofa-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      .tv-sofa-btn {
        min-height: 36px;
        min-width: 36px;
        padding: 0 9px;
        border-radius: 9px;
        border: 1px solid rgba(148, 163, 184, 0.28);
        background: rgba(30, 41, 59, 0.88);
        color: #f8fafc;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
      }
      .tv-sofa-btn:active {
        transform: scale(0.95);
      }
      .tv-sofa-btn.is-danger {
        border-color: rgba(248, 113, 113, 0.45);
        background: rgba(185, 28, 28, 0.28);
        color: #fecaca;
      }
      body[data-theme="light"] #tvSofaRemoteDock {
        background: rgba(248, 250, 252, 0.95);
        border-color: rgba(2, 132, 199, 0.45);
        color: #0f172a;
      }
      body[data-theme="light"] .tv-sofa-btn {
        background: rgba(226, 232, 240, 0.92);
        color: #0f172a;
        border-color: rgba(100, 116, 139, 0.35);
      }
      body[data-theme="light"] .tv-sofa-btn.is-danger {
        border-color: rgba(220, 38, 38, 0.4);
        background: rgba(254, 226, 226, 0.9);
        color: #b91c1c;
      }
      body[data-theme="cyberpunk"] #tvSofaRemoteDock {
        background: rgba(10, 6, 24, 0.95);
        border-color: rgba(0, 240, 255, 0.55);
      }
      /* Android TV / Fire TV Lite-GPU Performance-Profil: deaktiviert teure Blur-Ebenen gezielt (ohne Universal-Selektor * für 0ms Style-Recalc!) */
      body[data-device="tv"] header,
      body[data-device="tv"] .sidebar-drawer,
      body[data-device="tv"] .sidebar-right-subpanel,
      body[data-device="tv"] .sidebar-backdrop,
      body[data-device="tv"] .sidebar-section,
      body[data-device="tv"] .floating-filter-bar,
      body[data-device="tv"] .catalog-focus-info-bar,
      body[data-device="tv"] .catalog-back-to-top-fab,
      body[data-device="tv"] .catalog-edge-trigger-left,
      body[data-device="tv"] .catalog-edge-trigger-right,
      body[data-device="tv"] .modal-backdrop,
      body[data-device="tv"] .submodal-backdrop,
      body[data-device="tv"] .lightbox-backdrop,
      body[data-device="tv"] .elevator-backdrop,
      body[data-device="tv"] .page-jump-modal-backdrop,
      body[data-device="tv"] .person-spotlight-backdrop,
      body[data-device="tv"] .tv-quick-jump-elevator,
      body[data-device="tv"] #tvSofaRemoteDock,
      body[data-device="tv"] #controllerHudBar,
      body[data-device="tv"] #hudToast,
      body[data-device="tv"] #liveZoomBadgeEl,
      body[data-device="tv"] #smartPageIndicatorBtn,
      body[data-device="tv"] .hero-btn-info,
      body[data-device="tv"] .hero-btn-wishlist,
      body[data-device="tv"] .hero-circle-arrow,
      body[data-device="tv"] .hero-scroll-down-hint,
      body[data-device="tv"] .detail-btn-glass,
      body[data-device="tv"] .detail-carousel-side-btn,
      body[data-device="tv"] .detail-cinema-player-dock,
      body[data-device="tv"] .detail-credits-glass-strip,
      body[data-device="tv"] .detail-kicker-link,
      body[data-device="tv"] .detail-seek-ripple-badge,
      body[data-device="tv"] .detail-sticky-mini-header,
      body[data-device="tv"] .detail-delivery-popover,
      body[data-device="tv"] .detail-version-select,
      body[data-device="tv"] .cinema-dock-btn,
      body[data-device="tv"] .cinema-end-overlay,
      body[data-device="tv"] .cinema-overlay-btn,
      body[data-device="tv"] .cinema-pause-bottom-curtain,
      body[data-device="tv"] .cinema-top-hud-close,
      body[data-device="tv"] .cinema-vol-popover,
      body[data-device="tv"] .expandable-desc-box.is-expanded,
      body[data-device="tv"] .search-autocomplete-box,
      body[data-device="tv"] .search-genre-dropdown-overlay,
      body[data-device="tv"] .season-toolbar-row,
      body[data-device="tv"] .tp-status-ampel-banner,
      body[data-device="tv"] .tp-status-ampel-item,
      body[data-device="tv"] .tp-overlay-backdrop,
      body[data-device="tv"] .tp-overlay-card,
      body[data-device="tv"] .tp-vault-banner,
      body[data-device="tv"] .tp-antispam-hud-card,
      body[data-device="tv"] .tp-kb-help-backdrop,
      body[data-device="tv"] #tpMtprotoLoginModalOverlay,
      body[data-device="tv"] #tpEmergencyVaultConfigOverlay,
      body[data-device="tv"] #tpBotNotStartedModal,
      body[data-device="tv"] #tpVaultOpenBrowserModal,
      body[data-device="tv"] #tpWebCodecHintOverlay,
      body[data-device="tv"] #tpV1KeyringModalOverlay,
      body[data-device="tv"] #manualNoTmdbConfirmModalOverlay,
      body[data-device="tv"] #tpSecureContextGuardModal {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body[data-device="tv"]:not([data-theme="light"]) header,
      body[data-device="tv"]:not([data-theme="light"]) .sidebar-drawer,
      body[data-device="tv"]:not([data-theme="light"]) .sidebar-right-subpanel,
      body[data-device="tv"]:not([data-theme="light"]) .floating-filter-bar,
      body[data-device="tv"]:not([data-theme="light"]) .catalog-focus-info-bar,
      body[data-device="tv"]:not([data-theme="light"]) .lightbox-backdrop,
      body[data-device="tv"]:not([data-theme="light"]) .tv-quick-jump-elevator,
      body[data-device="tv"]:not([data-theme="light"]) .tv-elevator-subpanel,
      body[data-device="tv"]:not([data-theme="light"]) #tvSofaRemoteDock,
      body[data-device="tv"]:not([data-theme="light"]) .tp-status-ampel-banner,
      body[data-device="tv"]:not([data-theme="light"]) .tp-overlay-card,
      body[data-device="tv"]:not([data-theme="light"]) .tp-vault-banner,
      body[data-device="tv"]:not([data-theme="light"]) .tp-antispam-hud-card,
      body[data-device="tv"]:not([data-theme="light"]) .search-autocomplete-box,
      body[data-device="tv"]:not([data-theme="light"]) .search-genre-dropdown-overlay,
      body[data-device="tv"]:not([data-theme="light"]) .detail-sticky-mini-header {
        background-color: rgba(19, 21, 26, 0.98);
        box-shadow: none !important;
      }
      body[data-device="tv"] .modal-backdrop,
      body[data-device="tv"] .tp-overlay-backdrop,
      body[data-device="tv"] #manualNoTmdbConfirmModalOverlay {
        background-color: rgba(11, 12, 15, 0.94) !important;
      }
      body[data-device="tv"][data-theme="light"] .tp-overlay-backdrop,
      body[data-device="tv"][data-theme="light"] #manualNoTmdbConfirmModalOverlay {
        background-color: rgba(15, 23, 42, 0.72) !important;
      }
      body[data-device="tv"][data-theme="light"] header,
      body[data-device="tv"][data-theme="light"] .sidebar-drawer,
      body[data-device="tv"][data-theme="light"] .sidebar-right-subpanel,
      body[data-device="tv"][data-theme="light"] .floating-filter-bar,
      body[data-device="tv"][data-theme="light"] .catalog-focus-info-bar,
      body[data-device="tv"][data-theme="light"] .tv-quick-jump-elevator,
      body[data-device="tv"][data-theme="light"] .tv-elevator-subpanel,
      body[data-device="tv"][data-theme="light"] #tvSofaRemoteDock,
      body[data-device="tv"][data-theme="light"] .tp-status-ampel-banner,
      body[data-device="tv"][data-theme="light"] .tp-overlay-card,
      body[data-device="tv"][data-theme="light"] .tp-vault-banner,
      body[data-device="tv"][data-theme="light"] .tp-antispam-hud-card,
      body[data-device="tv"][data-theme="light"] .search-autocomplete-box,
      body[data-device="tv"][data-theme="light"] .search-genre-dropdown-overlay,
      body[data-device="tv"][data-theme="light"] .detail-sticky-mini-header {
        background-color: rgba(255, 255, 255, 0.98);
        box-shadow: none !important;
      }
      body[data-device="tv"] .sidebar-drawer,
      body[data-device="tv"] .sidebar-right-subpanel,
      body[data-device="tv"] .sidebar-backdrop,
      body[data-device="tv"] .direct-filter-card,
      body[data-device="tv"] .df-btn,
      body[data-device="tv"] .genre-overlay-chip,
      body[data-device="tv"] .worlds-portal-tray,
      body[data-device="tv"] .world-portal-card,
      body[data-device="tv"] .tv-quick-jump-elevator,
      body[data-device="tv"] .tv-elevator-subpanel,
      body[data-device="tv"] .elevator-backdrop,
      body[data-device="tv"] .tp-status-ampel-banner,
      body[data-device="tv"] .tp-overlay-card,
      body[data-device="tv"] .tp-admin-primary-tab,
      body[data-device="tv"] .search-autocomplete-box,
      body[data-device="tv"] .search-genre-dropdown-overlay,
      body[data-device="tv"] .ac-item,
      body[data-device="tv"] .detail-sticky-mini-header,
      body[data-device="tv"] .detail-delivery-popover,
      body[data-device="tv"] .person-spotlight-backdrop,
      body[data-device="tv"] .person-spotlight-card,
      body[data-device="tv"] .submodal-backdrop,
      body[data-device="tv"] .submodal-box,
      body[data-device="tv"] .ep-row {
        transition: none !important;
        animation: none !important;
      }
      body[data-device="tv"] .detail-delivery-popover,
      body[data-device="tv"] .person-spotlight-card,
      body[data-device="tv"] .person-spotlight-avatar,
      body[data-device="tv"] .submodal-box {
        box-shadow: none !important;
      }
      body[data-device="tv"] .search-autocomplete-box,
      body[data-device="tv"] .search-genre-dropdown-overlay,
      body[data-device="tv"] .ep-row {
        contain: layout style;
      }
      body[data-device="tv"] .ac-item.spatial-focus,
      body[data-device="tv"] .ac-item.ac-kb-active {
        box-shadow: none !important;
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: -2px !important;
      }
      body[data-device="tv"][data-theme="light"] .ac-item.spatial-focus,
      body[data-device="tv"][data-theme="light"] .ac-item.ac-kb-active {
        outline-color: #0284c7 !important;
      }
      body[data-device="tv"] .rm-entry-card {
        content-visibility: visible !important;
        contain: layout style;
        transition: none !important;
        transform: none !important;
      }
      body[data-device="tv"] .rm-entry-card.spatial-focus {
        transform: none !important;
      }
      body[data-device="tv"] .card {
        animation: none !important;
        transition: none !important;
      }
      body[data-device="tv"] .grid .card,
      body[data-device="tv"] .carousel .card {
        content-visibility: auto;
        contain: layout style;
        contain-intrinsic-size: auto 220px;
      }
      /* Niemals content-visibility oder z-index beim Fokuswechsel umschalten (verhindert sofortigen Layout-Reflow auf Fire TV / Android TV!) */
      body[data-device="tv"] .grid .card.spatial-focus,
      body[data-device="tv"] .grid .card:hover,
      body[data-device="tv"] .carousel .card.spatial-focus,
      body[data-device="tv"] .carousel .card:hover {
        content-visibility: auto !important;
        z-index: auto !important;
      }
      body[data-device="tv"] .card-poster-wrap {
        background: var(--card, #1a1d24) !important;
        box-shadow: none !important;
        transition: none !important;
        transform: none !important;
      }
      body[data-device="tv"] .card-poster-wrap img {
        transition: none !important;
      }
      body[data-device="tv"] .card.spatial-focus .card-poster-wrap {
        transform: none !important;
        border-color: var(--tp-focus-ring, #38bdf8) !important;
        box-shadow: none !important;
        outline: 3px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: -3px !important;
      }
      body[data-device="tv"] .card.spatial-focus .card-poster-wrap img {
        transform: none !important;
      }
      body[data-device="tv"] .btn,
      body[data-device="tv"] .f-pill,
      body[data-device="tv"] .sidebar-menu-row,
      body[data-device="tv"] .tv-elevator-btn,
      body[data-device="tv"] .hero-btn-play,
      body[data-device="tv"] .hero-btn-info,
      body[data-device="tv"] .hero-btn-wishlist,
      body[data-device="tv"] .hero-dot,
      body[data-device="tv"] .hero-circle-arrow,
      body[data-device="tv"] .media-mode-tab {
        transition: none !important;
      }
      body[data-device="tv"] .hero-title-logo,
      body[data-device="tv"] .hero-title {
        filter: none !important;
      }
      body[data-device="tv"] .hero-curtain-shell,
      body[data-device="tv"] #heroBannerSlot + .section,
      body[data-device="tv"] .hero-scroll-dim-overlay,
      body[data-device="tv"] .hero-backdrop-layer,
      body[data-device="tv"] .hero-inner,
      body[data-device="tv"] .detail-backdrop-layer {
        will-change: auto !important;
      }
      body[data-device="tv"] .hero-curtain-shell {
        transition: none !important;
      }
      body[data-device="tv"] #heroBannerSlot + .section {
        transform: none !important;
        transition: none !important;
      }
      body[data-device="tv"] .detail-backdrop-layer.is-ken-burns-active {
        animation: none !important;
        transform: none !important;
      }
      body[data-device="tv"] .hero-scroll-down-chevron {
        animation: none !important;
      }
      body[data-device="tv"] .detail-cast-track,
      body[data-device="tv"] .detail-similar-track {
        scroll-behavior: auto !important;
      }
      body[data-device="tv"] .detail-cast-card,
      body[data-device="tv"] .detail-sim-card {
        box-shadow: none !important;
        transition: none !important;
        transform: none !important;
      }
      body[data-device="tv"] .detail-cast-card.spatial-focus,
      body[data-device="tv"] .detail-sim-card.spatial-focus {
        content-visibility: auto !important;
        box-shadow: none !important;
        transform: none !important;
        outline: 3px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: -3px !important;
      }
      body[data-device="tv"] .detail-cast-photo,
      body[data-device="tv"] .detail-cast-card.spatial-focus .detail-cast-photo {
        transition: none !important;
        transform: none !important;
      }
      .ep-row {
        content-visibility: auto;
        contain-intrinsic-size: auto 74px;
      }
      body[data-device="tv"] .ep-row {
        box-shadow: none !important;
        transition: none !important;
      }
      body[data-device="tv"] .ep-row:focus-within {
        box-shadow: none !important;
        transform: none !important;
      }
      /* TV-GPU-Lite (60fps auf Mi Box / Fire TV): Teure Blend-Ebenen, Detail-Schatten & Transitions abschalten */
      body[data-device="tv"] .detail-ambilight-glow,
      body[data-device="tv"] .detail-scroll-dim-overlay {
        display: none !important;
      }
      body[data-device="tv"] .modal-backdrop,
      body[data-device="tv"] .detail-morph-enter .detail-hero-content,
      body[data-device="tv"] .detail-morph-enter .detail-content-body {
        animation: none !important;
      }
      body[data-device="tv"] .detail-hero-stage,
      body[data-device="tv"] .detail-content-body,
      body[data-device="tv"] .detail-sticky-mini-header,
      body[data-device="tv"] .detail-stage-transitioning .detail-hero-stage,
      body[data-device="tv"] .detail-stage-transitioning .detail-content-body {
        transition: none !important;
        transform: none !important;
      }
      body[data-device="tv"] .detail-sticky-mini-header {
        box-shadow: none !important;
      }
      body[data-device="tv"] .detail-btn-play-white,
      body[data-device="tv"] .detail-btn-glass,
      body[data-device="tv"] .detail-kicker-link,
      body[data-device="tv"] .detail-version-select,
      body[data-device="tv"] .detail-credit-pill {
        transition: none !important;
        box-shadow: none !important;
      }
      body[data-device="tv"] .hero-btn-play:hover,
      body[data-device="tv"] .hero-btn-play.spatial-focus,
      body[data-device="tv"] .hero-btn-info:hover,
      body[data-device="tv"] .hero-btn-info.spatial-focus,
      body[data-device="tv"] .hero-btn-wishlist:hover,
      body[data-device="tv"] .hero-btn-wishlist.spatial-focus,
      body[data-device="tv"] .detail-btn-play-white:hover,
      body[data-device="tv"] .detail-btn-play-white.spatial-focus,
      body[data-device="tv"] .detail-btn-glass:hover,
      body[data-device="tv"] .detail-btn-glass.spatial-focus,
      body[data-device="tv"] .detail-kicker-link:hover,
      body[data-device="tv"] .detail-kicker-link.spatial-focus {
        transform: none !important;
        box-shadow: none !important;
        outline: 3px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: 2px !important;
      }
      body[data-device="tv"] .detail-section-heading::before {
        box-shadow: none !important;
      }
      body[data-device="tv"] .detail-section-block {
        content-visibility: auto;
        contain-intrinsic-size: auto 320px;
      }
      body[data-device="tv"]:not([data-theme="light"]) header,
      body[data-device="tv"]:not([data-theme="light"]) .floating-filter-bar {
        background: rgba(8, 13, 24, 0.94);
      }
      body[data-device="tv"]:not([data-theme="light"]) .sidebar-drawer,
      body[data-device="tv"]:not([data-theme="light"]) .tv-quick-jump-elevator {
        background: rgba(10, 16, 30, 0.97);
      }
      body[data-device="tv"]:not([data-theme="light"]) .sidebar-backdrop,
      body[data-device="tv"]:not([data-theme="light"]) .elevator-backdrop,
      body[data-device="tv"]:not([data-theme="light"]) .submodal-backdrop {
        background: rgba(2, 6, 18, 0.84);
      }
      body[data-device="tv"] .hero-btn-info,
      body[data-device="tv"] .hero-btn-wishlist:not(.saved) {
        background: rgba(19, 21, 26, 0.90) !important;
      }
      body[data-device="tv"] .hero-dot.active .hero-thumb-progress-fill {
        animation-duration: 15s;
        will-change: auto;
      }
      /* Klarer Fokusrahmen für neu per Tastatur/TV erreichbare Detail-, Episoden- & Ziel-Buttons (Desktop + Mobile-Tastatur) */
      .btn-action-glass.spatial-focus,
      .btn-tool-quiet.spatial-focus,
      .btn-cd-part.spatial-focus,
      .delivery-pill-btn.spatial-focus,
      .tma-input.spatial-focus,
      .tma-select.spatial-focus,
      .tma-textarea.spatial-focus,
      .backup-select.spatial-focus,
      .inp.spatial-focus,
      #seasonEpQuickSearchInp.spatial-focus,
      #seasonEpQuickSearchClearBtn.spatial-focus,
      #worldsSearchClearBtn.spatial-focus,
      #wishlistSearchClearBtn.spatial-focus,
      .rm-year-clear-btn.spatial-focus,
      .detail-meta-studio.spatial-focus,
      .person-spotlight-bio.spatial-focus {
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: 2px !important;
      }
      /* Sauber abgerundeter TV-Fokusrahmen für Suchleiste, Genre-Trigger & Suchen-Button (keine eckigen Boxen!) */
      body[data-device="tv"] header .search-bar {
        border-radius: 10px !important;
      }
      body[data-device="tv"] header .search-bar.has-spatial-input-focus,
      body[data-device="tv"] header .search-bar:has(#searchInput.spatial-focus),
      body[data-device="tv"] header .search-bar:has(#searchInput:focus) {
        border-color: #38bdf8 !important;
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: 1px !important;
        background: rgba(19, 21, 26, 0.98) !important;
      }
      body[data-device="tv"][data-theme="light"] header .search-bar.has-spatial-input-focus,
      body[data-device="tv"][data-theme="light"] header .search-bar:has(#searchInput.spatial-focus),
      body[data-device="tv"][data-theme="light"] header .search-bar:has(#searchInput:focus) {
        border-color: #0284c7 !important;
        outline: 2.5px solid #0284c7 !important;
        outline-offset: 1px !important;
        background: #ffffff !important;
      }
      body[data-device="tv"] header #searchInput.spatial-focus,
      body[data-device="tv"] header .search-input-wrap.has-spatial-input-focus {
        outline: 2.5px solid #38bdf8 !important;
        outline-offset: -2px !important;
        box-shadow: inset 0 0 0 2px #38bdf8 !important;
        background: rgba(14, 165, 233, 0.22) !important;
        border-radius: 7px !important;
      }
      body[data-device="tv"] header #searchInput:focus {
        outline: none !important;
      }
      body[data-device="tv"] header .search-genre-trigger-btn.spatial-focus,
      body[data-device="tv"] header .search-submit-btn.spatial-focus,
      body[data-device="tv"] header .search-clear-btn.spatial-focus {
        outline: none !important;
        border-radius: 7px !important;
        box-shadow: inset 0 0 0 2px #38bdf8 !important;
        background: rgba(14, 165, 233, 0.24) !important;
        color: #ffffff !important;
      }
      body[data-device="tv"][data-theme="light"] header .search-genre-trigger-btn.spatial-focus,
      body[data-device="tv"][data-theme="light"] header .search-submit-btn.spatial-focus,
      body[data-device="tv"][data-theme="light"] header .search-clear-btn.spatial-focus {
        box-shadow: inset 0 0 0 2px #0284c7 !important;
        background: #e0f2fe !important;
        color: #075985 !important;
      }
      /* Klarer 10-Foot-Fokusrahmen auf dem TV (aus 3–4 m Entfernung sofort erkennbar, 0ms GPU-Kosten ohne Blur-Shadow) */
      body[data-device="tv"] header .btn.spatial-focus,
      body[data-device="tv"] header .media-mode-tab.spatial-focus,
      body[data-device="tv"] header .brand-logo.spatial-focus,
      body[data-device="tv"] header .hero-hide-btn.spatial-focus,
      body[data-device="tv"] .ac-close-mini-btn.spatial-focus,
      body[data-device="tv"] .genre-overlay-close-btn.spatial-focus,
      body[data-device="tv"] .genre-overlay-reset-btn.spatial-focus,
      body[data-device="tv"] .search-entities-toggle-btn.spatial-focus,
      body[data-device="tv"] .return-last-detail-chip.spatial-focus,
      body[data-device="tv"] .ff-tab-btn.spatial-focus,
      body[data-device="tv"] .f-pill.spatial-focus,
      body[data-device="tv"] .sort-chip.spatial-focus,
      body[data-device="tv"] .sort-select.spatial-focus,
      body[data-device="tv"] .mode-filter-select.spatial-focus,
      body[data-device="tv"] .new-filter-select.spatial-focus,
      body[data-device="tv"] .sidebar-menu-row.spatial-focus,
      body[data-device="tv"] .tv-elevator-btn.spatial-focus,
      body[data-device="tv"] .df-btn.spatial-focus,
      body[data-device="tv"] .hero-btn-play.spatial-focus,
      body[data-device="tv"] .hero-btn-info.spatial-focus,
      body[data-device="tv"] .hero-btn-wishlist.spatial-focus,
      body[data-device="tv"] .detail-btn-play-white.spatial-focus,
      body[data-device="tv"] .detail-btn-glass.spatial-focus,
      body[data-device="tv"] .detail-version-select.spatial-focus,
      body[data-device="tv"] .detail-info-focus-box.spatial-focus,
      body[data-device="tv"] .detail-credits-drawer-toggle.spatial-focus,
      body[data-device="tv"] .detail-credit-pill.spatial-focus,
      body[data-device="tv"] .detail-kicker-link.spatial-focus,
      body[data-device="tv"] .detail-meta-link.spatial-focus,
      body[data-device="tv"] .detail-meta-studio.spatial-focus,
      body[data-device="tv"] .hero-meta-year.spatial-focus,
      body[data-device="tv"] .hero-meta-genre.spatial-focus,
      body[data-device="tv"] .expandable-desc-box.spatial-focus,
      body[data-device="tv"] .season-tab-btn.spatial-focus,
      body[data-device="tv"] .season-options-toggle-btn.spatial-focus,
      body[data-device="tv"] .btn-stream-clean.spatial-focus,
      body[data-device="tv"] .stream-more-btn.spatial-focus,
      body[data-device="tv"] .btn-action-glass.spatial-focus,
      body[data-device="tv"] .btn-tool-quiet.spatial-focus,
      body[data-device="tv"] .btn-cd-part.spatial-focus,
      body[data-device="tv"] .ep-title.spatial-focus,
      body[data-device="tv"] .ep-ghost-btn.spatial-focus,
      body[data-device="tv"] .delivery-pill-btn.spatial-focus,
      body[data-device="tv"] .tma-input.spatial-focus,
      body[data-device="tv"] .tma-select.spatial-focus,
      body[data-device="tv"] .tma-textarea.spatial-focus,
      body[data-device="tv"] .backup-select.spatial-focus,
      body[data-device="tv"] .inp.spatial-focus,
      body[data-device="tv"] #seasonEpQuickSearchInp.spatial-focus,
      body[data-device="tv"] #seasonEpQuickSearchClearBtn.spatial-focus,
      body[data-device="tv"] #worldsSearchClearBtn.spatial-focus,
      body[data-device="tv"] #wishlistSearchClearBtn.spatial-focus,
      body[data-device="tv"] .rm-year-clear-btn.spatial-focus,
      body[data-device="tv"] .person-spotlight-bio.spatial-focus {
        box-shadow: none !important;
        outline: 3px solid #38bdf8 !important;
        outline-offset: 2px !important;
      }
      #detailMetaCleanEl .hero-meta-year.spatial-focus,
      #detailMetaCleanEl .hero-meta-genre.spatial-focus,
      #detailMetaCleanEl .detail-meta-link.spatial-focus,
      #heroMetaCleanEl .hero-meta-year.spatial-focus,
      #heroMetaCleanEl .hero-meta-genre.spatial-focus {
        color: #ffffff !important;
        background: rgba(14, 165, 233, 0.36) !important;
        border-color: #38bdf8 !important;
        border-radius: 6px !important;
        padding: 1px 7px !important;
        margin: -1px -7px !important;
        outline: 2px solid #38bdf8 !important;
        outline-offset: 2px !important;
        box-shadow: 0 4px 14px rgba(0, 0, 0, 0.55) !important;
        z-index: 12;
      }
      #detailMetaCleanEl .detail-fsk-badge.spatial-focus {
        margin: 0 !important;
        padding: 1px 7px !important;
      }
      #detailKickerEl .detail-kicker-link.spatial-focus,
      #detailKickerEl .return-last-detail-chip.spatial-focus {
        outline: 2px solid #38bdf8 !important;
        outline-offset: 2px !important;
        box-shadow: 0 6px 18px rgba(0, 0, 0, 0.58) !important;
        z-index: 12;
      }
      /* 1:1 Cyan-Fill Fokus & Hover für primäre Abspielen-/Trailer-Buttons in Hero-Slider & Detailansicht (Desktop, Mobile & TV) */
      body .hero-btn-play:not(.is-trailer-unavailable).spatial-focus,
      body .hero-btn-play:not(.is-trailer-unavailable):focus-visible,
      body .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus,
      body .detail-btn-play-white:not(.is-trailer-unavailable):focus-visible,
      body[data-device="tv"] .hero-btn-play:not(.is-trailer-unavailable):hover,
      body[data-device="tv"] .hero-btn-play:not(.is-trailer-unavailable).spatial-focus,
      body[data-device="tv"] .detail-btn-play-white:not(.is-trailer-unavailable):hover,
      body[data-device="tv"] .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus {
        background: #38bdf8 !important;
        color: #090d16 !important;
        border-color: #ffffff !important;
        outline: 3px solid #ffffff !important;
        outline-offset: 2px !important;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.65) !important;
        z-index: 30;
      }
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus,
      body[data-theme="light"] .detail-sticky-mini-actions .detail-btn-play-white:not(.is-trailer-unavailable):focus-visible {
        background: #0369a1 !important;
        color: #ffffff !important;
        border-color: #0369a1 !important;
        outline: 3px solid #0284c7 !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 2px #ffffff, 0 0 0 5px #0284c7 !important;
      }
      body[data-device="tv"] .hero-btn-play:not(.is-trailer-unavailable).spatial-focus,
      body[data-device="tv"] .detail-btn-play-white:not(.is-trailer-unavailable).spatial-focus {
        box-shadow: none !important;
      }
      .btn-stream-clean.spatial-focus,
      body[data-device="tv"] .btn-stream-clean.spatial-focus {
        background: #0284c7 !important;
        color: #ffffff !important;
        border-color: #ffffff !important;
        outline: 3px solid #38bdf8 !important;
        outline-offset: 2px !important;
      }
      body[data-device="tv"][data-theme="light"] .spatial-focus {
        outline-color: #0284c7 !important;
      }
      /* TV-Bildrand / Overscan-Sicherheitsrand (0 % / 2,5 % / 5 %): hält Header, Karten, Fokus-Leiste & Menüs im sichtbaren TV-Bereich, während Backdrops randlos bleiben */
      body[data-tv-overscan]:not([data-tv-overscan="0"]) header {
        padding-top: calc(8px + var(--tg-safe-top, 0px) + var(--tv-os-y, 0px));
        padding-left: calc(16px + var(--tg-safe-left, 0px) + var(--tv-os-x, 0px));
        padding-right: calc(16px + var(--tg-safe-right, 0px) + var(--tv-os-x, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .section {
        padding-left: calc(14px + var(--tv-os-x, 0px));
        padding-right: calc(14px + var(--tv-os-x, 0px));
        padding-bottom: calc(36px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .hero,
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .detail-hero-stage {
        padding-top: calc(var(--sticky-header-height, 54px) + 16px + var(--tv-os-y, 0px));
        padding-left: calc(28px + var(--tv-os-x, 0px));
        padding-right: calc(28px + var(--tv-os-x, 0px));
        padding-bottom: calc(14px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .detail-content-body {
        padding-left: calc(28px + var(--tv-os-x, 0px));
        padding-right: calc(28px + var(--tv-os-x, 0px));
        padding-bottom: calc(64px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .detail-sticky-mini-header {
        padding-left: calc(28px + var(--tv-os-x, 0px));
        padding-right: calc(28px + var(--tv-os-x, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .catalog-focus-info-bar {
        bottom: calc(22px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .catalog-edge-trigger-left {
        left: var(--tv-os-x, 0px);
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .catalog-edge-trigger-right {
        right: var(--tv-os-x, 0px);
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .sidebar-drawer.open {
        padding-left: var(--tv-os-x, 0px);
        padding-top: var(--tv-os-y, 0px);
        padding-bottom: var(--tv-os-y, 0px);
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .tv-quick-jump-elevator.is-visible,
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .tv-quick-jump-elevator.has-subpanel,
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .tv-quick-jump-elevator.is-hover-expanded {
        padding-right: var(--tv-os-x, 0px);
        padding-top: var(--tv-os-y, 0px);
        padding-bottom: var(--tv-os-y, 0px);
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) #hudToast {
        bottom: calc(18px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) #smartPageIndicatorBtn {
        right: calc(14px + var(--tv-os-x, 0px));
        bottom: calc(16px + var(--tv-os-y, 0px));
      }

      /* Taktiles Tap-/Klick-Feedback für Desktop & Mobile (auf TV bewusst deaktiviert für 0-Transition 60 FPS) */
      body:not([data-device="tv"]) .btn:active:not(:disabled),
      body:not([data-device="tv"]) .ff-tab-btn:active,
      body:not([data-device="tv"]) .f-pill:active,
      body:not([data-device="tv"]) .media-mode-tab:active,
      body:not([data-device="tv"]) .hero-btn-play:active,
      body:not([data-device="tv"]) .hero-btn-info:active,
      body:not([data-device="tv"]) .hero-btn-wishlist:active,
      body:not([data-device="tv"]) .detail-btn-play-white:active,
      body:not([data-device="tv"]) .detail-btn-glass:active {
        transform: scale(0.97);
        transition-duration: 90ms;
      }

      /* Ruhige, Theme-bewusste Custom-Scrollbars für Modals, Sidebar & Suchvorschläge (nicht auf TV) */
      body:not([data-device="tv"]) .modal,
      body:not([data-device="tv"]) .sidebar-body,
      body:not([data-device="tv"]) .sidebar-right-subpanel,
      body:not([data-device="tv"]) .rm-entries-scroll,
      body:not([data-device="tv"]) .search-autocomplete-box {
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
      body:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb:hover,
      body:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb:hover,
      body:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb:hover,
      body:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb:hover,
      body:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb:hover {
        background: rgba(56, 189, 248, 0.55);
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
      body[data-theme="light"]:not([data-device="tv"]) .modal::-webkit-scrollbar-thumb:hover,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-body::-webkit-scrollbar-thumb:hover,
      body[data-theme="light"]:not([data-device="tv"]) .sidebar-right-subpanel::-webkit-scrollbar-thumb:hover,
      body[data-theme="light"]:not([data-device="tv"]) .rm-entries-scroll::-webkit-scrollbar-thumb:hover,
      body[data-theme="light"]:not([data-device="tv"]) .search-autocomplete-box::-webkit-scrollbar-thumb:hover {
        background: rgba(2, 132, 199, 0.52);
      }

      /* Automatischer Lite-Performance-Modus für schwache Smartphones, Tablets & ältere Desktops (data-perf="lite", ohne TV anzutasten) */
      body[data-perf="lite"]:not([data-device="tv"]) header,
      body[data-perf="lite"]:not([data-device="tv"]) .sidebar-drawer,
      body[data-perf="lite"]:not([data-device="tv"]) .sidebar-right-subpanel,
      body[data-perf="lite"]:not([data-device="tv"]) .sidebar-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .sidebar-section,
      body[data-perf="lite"]:not([data-device="tv"]) .floating-filter-bar,
      body[data-perf="lite"]:not([data-device="tv"]) .catalog-focus-info-bar,
      body[data-perf="lite"]:not([data-device="tv"]) .catalog-back-to-top-fab,
      body[data-perf="lite"]:not([data-device="tv"]) .catalog-edge-trigger-left,
      body[data-perf="lite"]:not([data-device="tv"]) .catalog-edge-trigger-right,
      body[data-perf="lite"]:not([data-device="tv"]) .modal-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .submodal-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .lightbox-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .elevator-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .page-jump-modal-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .person-spotlight-backdrop,
      body[data-perf="lite"]:not([data-device="tv"]) .tv-quick-jump-elevator,
      body[data-perf="lite"]:not([data-device="tv"]) .tv-elevator-subpanel,
      body[data-perf="lite"]:not([data-device="tv"]) #tvSofaRemoteDock,
      body[data-perf="lite"]:not([data-device="tv"]) #controllerHudBar,
      body[data-perf="lite"]:not([data-device="tv"]) #hudToast,
      body[data-perf="lite"]:not([data-device="tv"]) #liveZoomBadgeEl,
      body[data-perf="lite"]:not([data-device="tv"]) #smartPageIndicatorBtn,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-btn-info,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-btn-wishlist,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-circle-arrow,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-scroll-down-hint,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-btn-glass,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-carousel-side-btn,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-cinema-player-dock,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-credits-glass-strip,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-kicker-link,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-seek-ripple-badge,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-sticky-mini-header,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-delivery-popover,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-version-select,
      body[data-perf="lite"]:not([data-device="tv"]) .person-spotlight-card,
      body[data-perf="lite"]:not([data-device="tv"]) .submodal-box,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-dock-btn,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-end-overlay,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-overlay-btn,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-pause-bottom-curtain,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-top-hud-close,
      body[data-perf="lite"]:not([data-device="tv"]) .cinema-vol-popover,
      body[data-perf="lite"]:not([data-device="tv"]) .expandable-desc-box.is-expanded,
      body[data-perf="lite"]:not([data-device="tv"]) .search-autocomplete-box,
      body[data-perf="lite"]:not([data-device="tv"]) .search-genre-dropdown-overlay,
      body[data-perf="lite"]:not([data-device="tv"]) .season-toolbar-row {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) header,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .sidebar-drawer,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .sidebar-right-subpanel,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .tv-quick-jump-elevator,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .tv-elevator-subpanel,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .floating-filter-bar,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .detail-sticky-mini-header,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .detail-delivery-popover,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .search-autocomplete-box,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .search-genre-dropdown-overlay {
        background: rgba(17, 19, 24, 0.96);
      }
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .hero-btn-info,
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .hero-btn-wishlist:not(.saved),
      body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]) .detail-btn-glass:not(.saved):not(.is-trailer-unavailable) {
        background: rgba(24, 27, 34, 0.92);
      }
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] header,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .sidebar-drawer,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .sidebar-right-subpanel,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .tv-quick-jump-elevator,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .tv-elevator-subpanel,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .floating-filter-bar,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .detail-sticky-mini-header,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .detail-delivery-popover,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .search-autocomplete-box,
      body[data-perf="lite"]:not([data-device="tv"])[data-theme="light"] .search-genre-dropdown-overlay {
        background: rgba(248, 250, 252, 0.96);
      }
      /* Ultraleichte Open-Animation auf schwachen Geräten: reines 110ms Opacity-Fade ohne Vertikal-Slide oder Glow-Layer */
      body[data-perf="lite"]:not([data-device="tv"]) .modal-backdrop {
        animation: detailBackdropOpenIn 0.11s ease-out;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .detail-morph-enter .detail-hero-content,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-morph-enter .detail-content-body,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-scroll-down-chevron {
        animation: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .detail-ambilight-glow,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-scroll-dim-overlay,
      body[data-perf="lite"]:not([data-device="tv"]) .card-poster-wrap::after {
        display: none !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .hero-scroll-dim-overlay,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-backdrop-layer,
      body[data-perf="lite"]:not([data-device="tv"]) .hero-inner,
      body[data-perf="lite"]:not([data-device="tv"]) .detail-backdrop-layer {
        will-change: auto !important;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .grid .card,
      body[data-perf="lite"]:not([data-device="tv"]) .carousel .card {
        content-visibility: auto;
        contain: layout style;
        contain-intrinsic-size: auto 220px;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .grid .card.spatial-focus,
      body[data-perf="lite"]:not([data-device="tv"]) .grid .card:hover,
      body[data-perf="lite"]:not([data-device="tv"]) .carousel .card.spatial-focus,
      body[data-perf="lite"]:not([data-device="tv"]) .carousel .card:hover {
        content-visibility: visible;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .detail-section-block {
        content-visibility: auto;
        contain-intrinsic-size: auto 320px;
      }
      body[data-perf="lite"]:not([data-device="tv"]) .card:not(.spatial-focus):not(:hover) .card-poster-wrap {
        box-shadow: none !important;
      }

      /* Vollständige Barrierefreiheit bei reduzierter Bewegung (Hero, Marquee, Modals, Detail-Morph, Skeletons, Buttons) */
      @media (prefers-reduced-motion: reduce) {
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
        .hero-meta-genre,
        .modal-genre-link,
        .modal-meta-item.clickable {
          transition-duration: 0.01ms !important;
        }
        body:not([data-device="tv"]) .btn:active:not(:disabled),
        body:not([data-device="tv"]) .ff-tab-btn:active,
        body:not([data-device="tv"]) .f-pill:active,
        body:not([data-device="tv"]) .media-mode-tab:active,
        body:not([data-device="tv"]) .hero-btn-play:active,
        body:not([data-device="tv"]) .hero-btn-info:active,
        body:not([data-device="tv"]) .hero-btn-wishlist:active,
        body:not([data-device="tv"]) .detail-btn-play-white:active,
        body:not([data-device="tv"]) .detail-btn-glass:active {
          transform: none !important;
        }
        body:not([data-device="tv"]) .card-poster-wrap::after {
          display: none !important;
        }
      }

      /* ===== CINEMA-EDITORIAL FEINSCHLIFF (DESKTOP & MOBILE, STRIKT DEAKTIVIERT AUF TV) ===== */
      .card-sub-meta {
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

      /* 3. Dezenter Apple-TV Specular-Lichtglanz auf Desktop-Posterkarten (nur Maus/Fine-Pointer, nie TV) */
      @media (hover: hover) and (pointer: fine) {
        body:not([data-device="tv"]):not(.kb-nav-active):not(.touch-nav-active) .card-poster-wrap::after {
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
        body:not([data-device="tv"]):not(.kb-nav-active):not(.touch-nav-active) .card:hover .card-poster-wrap::after {
          opacity: 1;
        }
      }

      /* ===== TRANSPARENTE TOP-LEISTE ÜBER HERO & DETAIL-BÜHNE (SICHTBAR BEIM SCROLLEN, DARK + LIGHT + TV 60FPS) ===== */
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar {
        background-color: transparent !important;
        background-image: linear-gradient(180deg, rgba(11, 12, 15, 0.72) 0%, rgba(11, 12, 15, 0.28) 64%, rgba(11, 12, 15, 0) 100%) !important;
        background-repeat: no-repeat !important;
        background-origin: border-box !important;
        border-bottom: 0 !important;
        box-shadow: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar #sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #sidebarToggleBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #topBarBackBtn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar #navBtnWishlist:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .top-adj-nav-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .hero-hide-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .brand-logo:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(11, 12, 15, 0.56) !important;
        border-color: rgba(255, 255, 255, 0.20) !important;
        color: #f3f4f6 !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .media-mode-switch-inline,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-switch-inline {
        background: rgba(11, 12, 15, 0.56) !important;
        border-color: rgba(255, 255, 255, 0.20) !important;
        box-shadow: 0 2px 10px rgba(0, 0, 0, 0.30) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .media-mode-tab.active-movie,
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .media-mode-tab.active-series,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab.active-movie,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab.active-series {
        background: #ffffff !important;
        color: #0b0c0f !important;
        border-color: #ffffff !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .media-mode-tab:not(.active-movie):not(.active-series):not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .media-mode-tab:not(.active-movie):not(.active-series):not(:hover):not(.spatial-focus):not(:focus-visible) {
        color: rgba(243, 244, 246, 0.90) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-bar,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar {
        background: rgba(11, 12, 15, 0.58) !important;
        border-color: rgba(255, 255, 255, 0.22) !important;
        box-shadow: 0 2px 12px rgba(0, 0, 0, 0.32) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-bar:focus-within,
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-bar.is-search-focused,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar:focus-within,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-bar.is-search-focused {
        background: rgba(17, 19, 24, 0.92) !important;
        border-color: #38bdf8 !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .mobile-search-collapse-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 255, 255, 0.08) !important;
        color: #f3f4f6 !important;
        border-right-color: rgba(255, 255, 255, 0.18) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-genre-trigger-btn.is-open:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn.is-open:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(255, 255, 255, 0.16) !important;
        color: #ffffff !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:not(:hover):not(.spatial-focus):not(:focus-visible) {
        background: rgba(14, 165, 233, 0.28) !important;
        color: #f3f4f6 !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-input-wrap input,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-input-wrap input {
        color: #ffffff !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-input-wrap input::placeholder,
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-input-wrap input::placeholder {
        color: rgba(229, 231, 235, 0.78) !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-submit-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-submit-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
        color: #f3f4f6 !important;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-clear-btn:not(:hover):not(.spatial-focus):not(:focus-visible),
      body.modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-clear-btn:not(:hover):not(.spatial-focus):not(:focus-visible) {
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
      body header#topUnifiedBar #sidebarToggleBtn:hover,
      body header#topUnifiedBar #sidebarToggleBtn.spatial-focus,
      body header#topUnifiedBar #sidebarToggleBtn:focus-visible,
      body header#topUnifiedBar #topBarBackBtn:hover,
      body header#topUnifiedBar #topBarBackBtn.spatial-focus,
      body header#topUnifiedBar #topBarBackBtn:focus-visible,
      body header#topUnifiedBar .brand-logo:hover,
      body header#topUnifiedBar .brand-logo.spatial-focus,
      body header#topUnifiedBar .brand-logo:focus-visible,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]).spatial-focus,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):focus-visible,
      body header#topUnifiedBar #navBtnWishlist:hover,
      body header#topUnifiedBar #navBtnWishlist.spatial-focus,
      body header#topUnifiedBar #navBtnWishlist:focus-visible,
      body header#topUnifiedBar .top-adj-nav-btn:hover,
      body header#topUnifiedBar .top-adj-nav-btn.spatial-focus,
      body header#topUnifiedBar .top-adj-nav-btn:focus-visible,
      body header#topUnifiedBar .hero-hide-btn:hover,
      body header#topUnifiedBar .hero-hide-btn.spatial-focus,
      body header#topUnifiedBar .hero-hide-btn:focus-visible,
      body header#topUnifiedBar .return-last-detail-chip:hover,
      body header#topUnifiedBar .return-last-detail-chip.spatial-focus,
      body header#topUnifiedBar .return-last-detail-chip:focus-visible,
      body header#topUnifiedBar > .btn:hover,
      body header#topUnifiedBar > .btn.spatial-focus,
      body header#topUnifiedBar > .btn:focus-visible {
        background: #38bdf8 !important;
        color: #090d16 !important;
        border-color: #ffffff !important;
        outline: 3px solid #ffffff !important;
        outline-offset: 2px !important;
        box-shadow: 0 8px 22px rgba(0, 0, 0, 0.55) !important;
        z-index: 30;
      }
      /* Innere Such-Buttons: TV-/Tastatur-Fokus kontrastreich im Pill ohne Überlauf; Maus-Hover ruhig & bündig */
      body header#topUnifiedBar .search-genre-trigger-btn.spatial-focus,
      body header#topUnifiedBar .search-genre-trigger-btn:focus-visible,
      body header#topUnifiedBar .mobile-search-collapse-btn.spatial-focus,
      body header#topUnifiedBar .mobile-search-collapse-btn:focus-visible,
      body header#topUnifiedBar .search-clear-btn.spatial-focus,
      body header#topUnifiedBar .search-clear-btn:focus-visible,
      body header#topUnifiedBar .search-submit-btn.spatial-focus,
      body header#topUnifiedBar .search-submit-btn:focus-visible {
        background: #38bdf8 !important;
        color: #090d16 !important;
        border-color: #ffffff !important;
        outline: 2px solid #ffffff !important;
        outline-offset: -1px !important;
        box-shadow: none !important;
        z-index: 30;
      }
      body header#topUnifiedBar .search-genre-trigger-btn:hover {
        background: rgba(255, 255, 255, 0.14) !important;
        color: #ffffff !important;
      }
      body header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:hover {
        background: rgba(14, 165, 233, 0.30) !important;
        color: #ffffff !important;
      }
      body header#topUnifiedBar .mobile-search-collapse-btn:hover,
      body header#topUnifiedBar .search-submit-btn:hover {
        background: rgba(255, 255, 255, 0.14) !important;
        color: #ffffff !important;
      }
      body header#topUnifiedBar .search-clear-btn:hover {
        background: #0284c7 !important;
        border-color: #38bdf8 !important;
        color: #ffffff !important;
      }
      body header#topUnifiedBar .brand-logo:hover .brand-text-wrap,
      body header#topUnifiedBar .brand-logo.spatial-focus .brand-text-wrap,
      body header#topUnifiedBar .brand-logo:focus-visible .brand-text-wrap,
      body header#topUnifiedBar .brand-logo:hover .teleport-accent,
      body header#topUnifiedBar .brand-logo.spatial-focus .teleport-accent,
      body header#topUnifiedBar .brand-logo:focus-visible .teleport-accent,
      body header#topUnifiedBar .search-genre-trigger-btn.spatial-focus > :not(.search-genre-quick-reset),
      body header#topUnifiedBar .search-genre-trigger-btn:focus-visible > :not(.search-genre-quick-reset),
      body header#topUnifiedBar #sidebarToggleBtn:hover .top-btn-icon,
      body header#topUnifiedBar #sidebarToggleBtn.spatial-focus .top-btn-icon,
      body header#topUnifiedBar #sidebarToggleBtn:focus-visible .top-btn-icon,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover *,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]).spatial-focus *,
      body header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):focus-visible * {
        color: #090d16 !important;
      }
      body header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset,
      body header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset * {
        color: #f8fafc !important;
      }
      body header#topUnifiedBar .brand-logo:hover .teleport-logo-svg circle,
      body header#topUnifiedBar .brand-logo.spatial-focus .teleport-logo-svg circle,
      body header#topUnifiedBar .brand-logo:focus-visible .teleport-logo-svg circle {
        stroke: #090d16 !important;
      }
      body header#topUnifiedBar .brand-logo:hover .teleport-logo-svg path,
      body header#topUnifiedBar .brand-logo.spatial-focus .teleport-logo-svg path,
      body header#topUnifiedBar .brand-logo:focus-visible .teleport-logo-svg path {
        fill: #090d16 !important;
      }
      body header#topUnifiedBar #searchInput.spatial-focus {
        background: rgba(56, 189, 248, 0.22) !important;
        color: #ffffff !important;
        outline: 2px solid #38bdf8 !important;
        outline-offset: -2px !important;
        border-radius: 6px !important;
      }
      body[data-theme="light"]:not(.hero-slider-expanded) header#topUnifiedBar #searchInput.spatial-focus,
      body[data-theme="light"].hero-scrolled-past header#topUnifiedBar #searchInput.spatial-focus,
      body[data-theme="light"].page-scrolled header#topUnifiedBar #searchInput.spatial-focus,
      body[data-theme="light"].modal-open-pause-hero.detail-scrolled header#topUnifiedBar #searchInput.spatial-focus {
        background: #e0f2fe !important;
        color: #0f172a !important;
        outline: 2px solid #0284c7 !important;
      }
      body header#topUnifiedBar .search-bar:has(#searchInput.spatial-focus) {
        border-color: #38bdf8 !important;
        outline: 3px solid #ffffff !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 3px rgba(56, 189, 248, 0.45), 0 8px 22px rgba(0, 0, 0, 0.55) !important;
      }
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:hover,
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar #topBarBackBtn:hover,
      body[data-theme="light"] header#topUnifiedBar #topBarBackBtn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar #topBarBackBtn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:hover,
      body[data-theme="light"] header#topUnifiedBar .brand-logo.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover,
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]).spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):focus-visible,
      body[data-theme="light"] header#topUnifiedBar #navBtnWishlist:hover,
      body[data-theme="light"] header#topUnifiedBar #navBtnWishlist.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar #navBtnWishlist:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .top-adj-nav-btn:hover,
      body[data-theme="light"] header#topUnifiedBar .top-adj-nav-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .top-adj-nav-btn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .hero-hide-btn:hover,
      body[data-theme="light"] header#topUnifiedBar .hero-hide-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .hero-hide-btn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .return-last-detail-chip:hover,
      body[data-theme="light"] header#topUnifiedBar .return-last-detail-chip.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .return-last-detail-chip:focus-visible,
      body[data-theme="light"] header#topUnifiedBar > .btn:hover,
      body[data-theme="light"] header#topUnifiedBar > .btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar > .btn:focus-visible {
        background: #0369a1 !important;
        color: #ffffff !important;
        border-color: #0369a1 !important;
        outline: 3px solid #0284c7 !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 2px #ffffff, 0 0 0 5px #0284c7 !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .mobile-search-collapse-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .mobile-search-collapse-btn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .search-clear-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .search-clear-btn:focus-visible,
      body[data-theme="light"] header#topUnifiedBar .search-submit-btn.spatial-focus,
      body[data-theme="light"] header#topUnifiedBar .search-submit-btn:focus-visible {
        background: #0369a1 !important;
        color: #ffffff !important;
        border-color: #0369a1 !important;
        outline: 2px solid #0284c7 !important;
        outline-offset: -1px !important;
        box-shadow: none !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:hover,
      body[data-theme="light"] header#topUnifiedBar .mobile-search-collapse-btn:hover {
        background: #e6e9ef !important;
        color: #111418 !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn.has-active-genre:hover {
        background: #bae6fd !important;
        color: #0c4a6e !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-submit-btn:hover {
        background: #e0f2fe !important;
        color: #0369a1 !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:not(.spatial-focus):not(:focus-visible) .search-genre-quick-reset,
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:not(.spatial-focus):not(:focus-visible) .search-genre-quick-reset * {
        color: #0f172a !important;
      }
      body[data-theme="light"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-genre-trigger-btn:not(:hover) .search-genre-quick-reset,
      body[data-theme="light"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn:not(:hover) .search-genre-quick-reset {
        background: rgba(255, 255, 255, 0.18) !important;
        border-color: rgba(255, 255, 255, 0.34) !important;
        color: #ffffff !important;
      }
      body[data-theme="light"].hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) header#topUnifiedBar .search-genre-trigger-btn:not(:hover) .search-genre-quick-reset *,
      body[data-theme="light"].modal-open-pause-hero:not(.detail-scrolled) header#topUnifiedBar .search-genre-trigger-btn:not(:hover) .search-genre-quick-reset * {
        color: #ffffff !important;
      }
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset:hover,
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn .search-genre-quick-reset:hover * {
        color: #ffffff !important;
      }
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:hover .top-btn-icon,
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn.spatial-focus .top-btn-icon,
      body[data-theme="light"] header#topUnifiedBar #sidebarToggleBtn:focus-visible .top-btn-icon,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:hover *,
      body[data-theme="light"] header#topUnifiedBar .brand-logo.spatial-focus *,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:focus-visible *,
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn.spatial-focus > :not(.search-genre-quick-reset),
      body[data-theme="light"] header#topUnifiedBar .search-genre-trigger-btn:focus-visible > :not(.search-genre-quick-reset),
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):hover *,
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]).spatial-focus *,
      body[data-theme="light"] header#topUnifiedBar .media-mode-tab:not([aria-disabled="true"]):focus-visible * {
        color: #ffffff !important;
      }
      body[data-theme="light"] header#topUnifiedBar .brand-logo:hover .teleport-logo-svg circle,
      body[data-theme="light"] header#topUnifiedBar .brand-logo.spatial-focus .teleport-logo-svg circle,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:focus-visible .teleport-logo-svg circle {
        stroke: #ffffff !important;
      }
      body[data-theme="light"] header#topUnifiedBar .brand-logo:hover .teleport-logo-svg path,
      body[data-theme="light"] header#topUnifiedBar .brand-logo.spatial-focus .teleport-logo-svg path,
      body[data-theme="light"] header#topUnifiedBar .brand-logo:focus-visible .teleport-logo-svg path {
        fill: #ffffff !important;
      }
      body[data-device="tv"] header#topUnifiedBar .spatial-focus,
      body[data-device="tv"] header#topUnifiedBar .search-bar:has(#searchInput.spatial-focus) {
        box-shadow: none !important;
      }

      /* Status-Ampel (Banner & Settings), Einheitliche Overlays & 3-Tab Admin-Werkzeuge */
      .tp-status-ampel-banner-mount:empty { display: none; }
      .tp-status-ampel-banner-mount {
        position: relative;
        z-index: 35;
        max-width: 1380px;
        margin: 8px auto 0 auto;
        padding: 0 14px;
        box-sizing: border-box;
      }
      /* Über ausgeklapptem Vollbild-Hero sauber unterhalb der Top-Leiste andocken (kein Konflikt mit negativem Hero-Margin und voller Kontrast im Light/Dark-Mode) */
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) .tp-status-ampel-banner-mount:not(:empty) {
        position: absolute;
        top: calc(var(--sticky-header-height, 54px) + var(--tg-safe-top, 0px) + 8px);
        left: 0;
        right: 0;
        margin: 0 auto;
        z-index: 35;
        pointer-events: none;
      }
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) .tp-status-ampel-banner-mount .tp-status-ampel-banner,
      body.hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero) .tp-status-ampel-banner-mount .tp-device-onboarding-card {
        pointer-events: auto;
      }
      body.modal-open-pause-hero .tp-status-ampel-banner-mount {
        display: none;
      }
      .tp-status-ampel-banner {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        justify-content: space-between;
        gap: 8px 12px;
        padding: 9px 13px;
        border-radius: var(--radius-md, 12px);
        background: rgba(19, 21, 26, 0.92);
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.12));
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.34);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        contain: layout style;
      }
      .tp-status-ampel-banner.is-warn {
        border-color: rgba(245, 158, 11, 0.45);
      }
      .tp-status-ampel-banner.is-err {
        border-color: rgba(248, 113, 113, 0.48);
      }
      body[data-theme="light"] .tp-status-ampel-banner {
        background: rgba(255, 255, 255, 0.96);
        border-color: rgba(17, 20, 24, 0.14);
        box-shadow: 0 6px 18px rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] .tp-status-ampel-banner.is-warn {
        border-color: rgba(217, 119, 6, 0.45);
      }
      body[data-theme="light"] .tp-status-ampel-banner.is-err {
        border-color: rgba(220, 38, 38, 0.42);
      }
      body[data-theme="cyberpunk"] .tp-status-ampel-banner {
        background: rgba(10, 6, 24, 0.94);
        border-color: rgba(0, 240, 255, 0.45);
      }
      .tp-status-ampel-banner-items {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px 10px;
        flex: 1 1 260px;
        min-width: 0;
      }
      .tp-status-ampel-banner-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .tp-status-dot {
        width: 8px;
        height: 8px;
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
        gap: 7px;
        font-size: 12px;
        font-weight: 700;
        color: var(--text);
        background: var(--bg-elevated, rgba(255, 255, 255, 0.05));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        border-radius: 9px;
        padding: 4px 9px;
        max-width: 100%;
      }
      .tp-status-ampel-chip.is-ok { border-color: rgba(16, 185, 129, 0.36); background: rgba(16, 185, 129, 0.10); }
      .tp-status-ampel-chip.is-warn { border-color: rgba(245, 158, 11, 0.42); background: rgba(245, 158, 11, 0.12); }
      .tp-status-ampel-chip.is-err { border-color: rgba(248, 113, 113, 0.45); background: rgba(239, 68, 68, 0.11); }
      body[data-theme="light"] .tp-status-ampel-chip.is-ok { background: rgba(16, 185, 129, 0.10); border-color: rgba(5, 150, 105, 0.35); }
      body[data-theme="light"] .tp-status-ampel-chip.is-warn { background: rgba(245, 158, 11, 0.12); border-color: rgba(217, 119, 6, 0.40); }
      body[data-theme="light"] .tp-status-ampel-chip.is-err { background: rgba(239, 68, 68, 0.09); border-color: rgba(220, 38, 38, 0.35); }
      .tp-status-ampel-chip-label {
        color: var(--muted);
        font-weight: 600;
        font-size: 11px;
      }
      .tp-status-ampel-grid {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(225px, 1fr));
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
      /* Ruhige 1-2-3-Startkarte fuer neue, angemeldete Geraete ohne Film-Schluessel */
      .tp-device-onboarding-card {
        display: flex;
        flex-direction: column;
        gap: 14px;
        padding: 18px 20px;
        border-radius: var(--radius-lg, 16px);
        background: rgba(18, 22, 31, 0.96);
        border: 1px solid rgba(56, 189, 248, 0.30);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.36);
        backdrop-filter: blur(12px);
        -webkit-backdrop-filter: blur(12px);
        color: var(--text);
        contain: layout style;
      }
      body[data-theme="light"] .tp-device-onboarding-card {
        background: rgba(255, 255, 255, 0.98);
        border-color: rgba(2, 132, 199, 0.28);
        box-shadow: 0 10px 28px rgba(15, 23, 42, 0.10);
      }
      body[data-theme="cyberpunk"] .tp-device-onboarding-card {
        background: rgba(10, 6, 26, 0.96);
        border-color: rgba(0, 240, 255, 0.48);
      }
      .tp-onboard-head {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
        flex-wrap: wrap;
      }
      .tp-onboard-head-copy {
        flex: 1 1 320px;
        min-width: 0;
      }
      .tp-onboard-kicker {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 11px;
        font-weight: 700;
        color: #38bdf8;
        letter-spacing: 0.35px;
        text-transform: uppercase;
        margin-bottom: 4px;
      }
      body[data-theme="light"] .tp-onboard-kicker {
        color: #0369a1;
      }
      .tp-onboard-title {
        font-size: 16.5px;
        font-weight: 800;
        color: var(--text);
        line-height: 1.3;
        margin: 0;
      }
      .tp-onboard-subtitle {
        font-size: 12.5px;
        color: var(--muted);
        line-height: 1.5;
        margin: 5px 0 0 0;
      }
      .tp-onboard-meta {
        display: flex;
        align-items: center;
        gap: 8px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .tp-onboard-device-tag {
        font-size: 11px;
        color: var(--muted);
        background: var(--bg-elevated, rgba(255, 255, 255, 0.05));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        border-radius: 8px;
        padding: 4px 8px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
      }
      body[data-theme="light"] .tp-onboard-device-tag {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.12);
      }
      .tp-onboard-steps {
        display: grid;
        grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
        gap: 12px;
      }
      .tp-onboard-step {
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 10px;
        padding: 14px 15px;
        border-radius: 12px;
        background: var(--bg-elevated, rgba(255, 255, 255, 0.035));
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.10));
        transition: border-color 0.18s ease, background 0.18s ease;
      }
      .tp-onboard-step.is-primary {
        border-color: rgba(56, 189, 248, 0.36);
        background: rgba(56, 189, 248, 0.06);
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
        gap: 9px;
      }
      .tp-onboard-step-num {
        width: 24px;
        height: 24px;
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
        font-size: 13.5px;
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
        font-size: 12px;
        color: var(--muted);
        line-height: 1.48;
      }
      .tp-onboard-panel {
        display: flex;
        flex-direction: column;
        gap: 9px;
        padding-top: 8px;
        border-top: 1px dashed var(--border-subtle, rgba(255, 255, 255, 0.12));
      }
      .tp-onboard-qr-wrap {
        display: flex;
        align-items: center;
        gap: 12px;
        flex-wrap: wrap;
      }
      .tp-onboard-qr-box {
        width: 132px;
        height: 132px;
        padding: 6px;
        border-radius: 10px;
        background: #ffffff;
        border: 1px solid rgba(15, 23, 42, 0.14);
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
        flex: 1 1 130px;
        display: flex;
        flex-direction: column;
        gap: 6px;
        min-width: 0;
      }
      .tp-onboard-pair-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 20px;
        font-weight: 900;
        letter-spacing: 2.2px;
        color: var(--text);
        padding: 6px 10px;
        border-radius: 8px;
        background: rgba(15, 23, 42, 0.45);
        border: 1px solid rgba(56, 189, 248, 0.35);
        text-align: center;
        user-select: all;
      }
      body[data-theme="light"] .tp-onboard-pair-code {
        background: #ffffff;
        color: #0f172a;
        border-color: rgba(2, 132, 199, 0.35);
      }
      .tp-onboard-sas-box {
        padding: 8px 10px;
        border-radius: 9px;
        background: rgba(16, 185, 129, 0.14);
        border: 1px solid rgba(16, 185, 129, 0.42);
        font-size: 12px;
        color: var(--text);
      }
      .tp-onboard-sas-code {
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        font-size: 18px;
        font-weight: 900;
        letter-spacing: 3px;
        color: #34d399;
      }
      body[data-theme="light"] .tp-onboard-sas-code {
        color: #047857;
      }
      .tp-onboard-input-row {
        display: flex;
        gap: 6px;
        align-items: center;
      }
      .tp-onboard-input {
        width: 100%;
        min-width: 0;
        padding: 8px 10px;
        border-radius: 8px;
        border: 1px solid var(--border-subtle, rgba(255, 255, 255, 0.16));
        background: rgba(15, 23, 42, 0.50);
        color: var(--text);
        font-size: 12px;
        font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
        box-sizing: border-box;
      }
      body[data-theme="light"] .tp-onboard-input {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.18);
        color: #0f172a;
      }
      .tp-onboard-status-note {
        font-size: 11.5px;
        line-height: 1.45;
        color: var(--muted);
      }
      .tp-onboard-status-note.is-ok { color: #34d399; }
      .tp-onboard-status-note.is-err { color: #fbbf24; }
      body[data-theme="light"] .tp-onboard-status-note.is-ok { color: #047857; }
      body[data-theme="light"] .tp-onboard-status-note.is-err { color: #b45309; }
      .tp-onboard-actions {
        display: flex;
        gap: 7px;
        flex-wrap: wrap;
        align-items: center;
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
      @media (max-width: 560px) {
        .tp-overlay-card,
        .submodal-box,
        .page-jump-modal-box,
        .tp-kb-help-card {
          padding: 16px;
        }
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
        width: 540px;
        background: var(--surface, #13151a);
        color: var(--text, #f3f4f6);
        border: 1px solid rgba(245, 158, 11, 0.72);
        padding: 11px 14px;
        border-radius: 12px;
        box-shadow: 0 16px 40px rgba(0, 0, 0, 0.65);
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 12px;
        font-size: 13px;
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
      .tp-keyring-tab:hover {
        color: var(--text, #f3f4f6);
        background: rgba(255, 255, 255, 0.05);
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
      body[data-theme="light"] .tp-keyring-tab:hover {
        background: rgba(15, 23, 42, 0.06);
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
      body[data-theme="light"] .tp-overlay-card [style*="color:#34d399"],
      body[data-theme="light"] .tp-overlay-card [style*="color:#6ee7b7"] {
        color: #047857 !important;
      }
      body[data-theme="light"] .tp-overlay-card [style*="color:#fbbf24"],
      body[data-theme="light"] .tp-overlay-card [style*="color:#fde68a"] {
        color: #b45309 !important;
      }
      body[data-theme="light"] .tp-overlay-card [style*="color:#38bdf8"],
      body[data-theme="light"] .tp-overlay-card [style*="color:#7dd3fc"] {
        color: #0369a1 !important;
      }
      body[data-theme="light"] .tp-overlay-card [style*="color:#c4b5fd"] {
        color: #6d28d9 !important;
      }
      body[data-theme="light"] .tp-overlay-card [style*="color:#f87171"],
      body[data-theme="light"] .tp-overlay-card [style*="color:#fca5a5"] {
        color: #dc2626 !important;
      }
      :root {
        --tp-focus-ring: #38bdf8;
        --tp-focus-ring-gap: #080c14;
      }
      body[data-theme="light"] {
        --tp-focus-ring: #0369a1;
        --tp-focus-ring-gap: #ffffff;
      }
      /* Barrierefreie Hochkontrast-Fokusindikatoren (WCAG 2.1 AA/AAA >= 3:1 in Dark & Light, 0ms Lite-GPU-tauglich auf TV) */
      .tp-keyring-tab.spatial-focus,
      .tp-keyring-tab:focus-visible,
      .tp-admin-primary-tab.spatial-focus,
      .tp-admin-primary-tab:focus-visible,
      .tp-overlay-card .btn.spatial-focus,
      .tp-overlay-card .btn:focus-visible,
      .tp-overlay-card .tma-input.spatial-focus,
      .tp-overlay-card .tma-input:focus-visible,
      .tp-overlay-card .tma-select.spatial-focus,
      .tp-overlay-card .tma-select:focus-visible,
      .tp-overlay-card input[type="checkbox"].spatial-focus,
      .tp-overlay-card input[type="checkbox"]:focus-visible,
      .tp-overlay-card summary.spatial-focus,
      .tp-overlay-card summary:focus-visible,
      .tp-status-ampel-banner .btn.spatial-focus,
      .tp-status-ampel-banner .btn:focus-visible,
      .backup-input.spatial-focus,
      .backup-input:focus-visible,
      .tma-select.spatial-focus,
      .tma-select:focus-visible,
      .detail-version-select.spatial-focus,
      .detail-version-select:focus-visible,
      .rm-ctrl-select.spatial-focus,
      .rm-ctrl-select:focus-visible,
      .rm-ctrl-input.spatial-focus,
      .rm-ctrl-input:focus-visible,
      .tv-sofa-btn.spatial-focus,
      .tv-sofa-btn:focus-visible,
      #appRoot details > summary.spatial-focus,
      #appRoot details > summary:focus-visible,
      #appRoot input[type="checkbox"].spatial-focus,
      #appRoot input[type="checkbox"]:focus-visible,
      #modalRoot details > summary.spatial-focus,
      #modalRoot details > summary:focus-visible,
      #modalRoot input[type="checkbox"].spatial-focus,
      #modalRoot input[type="checkbox"]:focus-visible,
      #subModalOverlayRoot details > summary.spatial-focus,
      #subModalOverlayRoot details > summary:focus-visible,
      #subModalOverlayRoot input[type="checkbox"].spatial-focus,
      #subModalOverlayRoot input[type="checkbox"]:focus-visible,
      #manualNoTmdbConfirmModalOverlay details > summary.spatial-focus,
      #manualNoTmdbConfirmModalOverlay details > summary:focus-visible,
      #manualNoTmdbConfirmModalOverlay input[type="checkbox"].spatial-focus,
      #manualNoTmdbConfirmModalOverlay input[type="checkbox"]:focus-visible,
      #tpWebStreamUnmuteBtn.spatial-focus,
      #tpWebStreamUnmuteBtn:focus-visible,
      #tpWebStreamManualPlayBtn.spatial-focus,
      #tpWebStreamManualPlayBtn:focus-visible {
        outline: 3px solid var(--tp-focus-ring) !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 2px var(--tp-focus-ring-gap), 0 0 0 5px var(--tp-focus-ring) !important;
      }
      body[data-device="tv"] .tp-overlay-card .btn:focus-visible,
      body[data-device="tv"] .tp-overlay-card .btn.spatial-focus,
      body[data-device="tv"] .tp-overlay-card .tp-keyring-tab:focus-visible,
      body[data-device="tv"] .tp-overlay-card .tp-keyring-tab.spatial-focus,
      body[data-device="tv"] .tp-overlay-card .tma-input:focus,
      body[data-device="tv"] .tp-overlay-card .tma-input.spatial-focus,
      body[data-device="tv"] .tp-overlay-card .tma-select:focus,
      body[data-device="tv"] .tp-overlay-card .tma-select.spatial-focus,
      body[data-device="tv"] .tp-overlay-card input[type="checkbox"].spatial-focus,
      body[data-device="tv"] .tp-overlay-card summary.spatial-focus,
      body[data-device="tv"] .tp-admin-primary-tab.spatial-focus,
      body[data-device="tv"] .tp-status-ampel-banner .btn.spatial-focus,
      body[data-device="tv"] .tp-status-ampel-banner .btn:focus-visible,
      body[data-device="tv"] .tp-kb-help-close-btn.spatial-focus,
      body[data-device="tv"] .backup-input.spatial-focus,
      body[data-device="tv"] .tma-select.spatial-focus,
      body[data-device="tv"] .detail-version-select.spatial-focus,
      body[data-device="tv"] .rm-ctrl-select.spatial-focus,
      body[data-device="tv"] .rm-ctrl-input.spatial-focus,
      body[data-device="tv"] .tv-sofa-btn.spatial-focus,
      body[data-device="tv"] #appRoot details > summary.spatial-focus,
      body[data-device="tv"] #appRoot input[type="checkbox"].spatial-focus,
      body[data-device="tv"] #modalRoot details > summary.spatial-focus,
      body[data-device="tv"] #modalRoot input[type="checkbox"].spatial-focus,
      body[data-device="tv"] #subModalOverlayRoot details > summary.spatial-focus,
      body[data-device="tv"] #subModalOverlayRoot input[type="checkbox"].spatial-focus,
      body[data-device="tv"] #manualNoTmdbConfirmModalOverlay details > summary.spatial-focus,
      body[data-device="tv"] #manualNoTmdbConfirmModalOverlay input[type="checkbox"].spatial-focus,
      body[data-device="tv"] #tpWebStreamUnmuteBtn.spatial-focus,
      body[data-device="tv"] #tpWebStreamManualPlayBtn.spatial-focus,
      body[data-device="tv"] .cinema-dock-btn.spatial-focus,
      body[data-device="tv"] .cinema-dock-scrubber.spatial-focus,
      body[data-device="tv"] .cinema-top-hud-close.spatial-focus,
      body[data-device="tv"] .cinema-pause-center-btn.spatial-focus,
      body[data-device="tv"] .cinema-overlay-btn.spatial-focus {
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
      @media (prefers-reduced-motion: reduce) {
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
      <button class="btn" id="sidebarToggleBtn" onclick="toggleFilterSidebar()" title="Menü, Filter, Zufall, Account, Design & Ansichtsgröße öffnen"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg></span><span class="top-btn-label">Menü</span><span id="topSidebarFilterCountBadge" class="top-filter-count-badge" style="display:none">0</span></button>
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
          <button type="button" id="searchClearBtn" class="search-clear-btn is-empty" onclick="clearSearchInput()" title="Suchfeld leeren" aria-label="Suchfeld leeren"><svg class="ui-ico" style="width:11px;height:11px;stroke-width:2.4" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg></button>
        </div>
        <button type="button" class="search-submit-btn" onclick="onSearchSubmitBtnClickClient()" title="Suche starten" aria-label="Suche starten"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg></button>
      </div>
      <button class="btn" id="navBtnWishlist" onclick="loadWishlist('root')" title="Synchronisierte Merkliste & Playlisten"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/></svg></span><span class="top-btn-label">Merkliste</span></button>
      <button type="button" id="heroHideBtn" class="hero-hide-btn hero-top-dock-hide-btn" onclick="onTopBarHeroToggleClickClient()" title="Hero-Slider ein- oder ausblenden"><span class="top-btn-icon"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m18 15-6-6-6 6"/></svg></span><span class="top-btn-label">Einklappen</span></button>
      <div id="topBarAdjNavGroup" class="detail-adj-nav">
        <button type="button" id="modalAdjPrevBtn" class="top-adj-nav-btn" onclick="navigateDetailModalAdjacent(-1)" title="Vorheriger Titel (L1 / LB)" aria-label="Vorheriger Titel"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m15 18-6-6 6-6"/></svg></button>
        <button type="button" id="modalAdjNextBtn" class="top-adj-nav-btn" onclick="navigateDetailModalAdjacent(1)" title="Nächster Titel (R1 / RB)" aria-label="Nächster Titel"><svg class="ui-ico" viewBox="0 0 24 24" aria-hidden="true"><path d="m9 18 6-6-6-6"/></svg></button>
      </div>
      <div id="searchGenreDropdownOverlay" class="search-genre-dropdown-overlay" role="listbox" aria-label="Genre wählen" onmousedown="event.preventDefault()"></div>
      <div id="searchAutocompleteBox" class="search-autocomplete-box" role="listbox" aria-label="Suchvorschläge" onmousedown="event.preventDefault()" onfocusout="onAutocompleteBoxFocusOutClient(event)"></div>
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
        <span id="sidebarBrandLogo" class="brand-logo" tabindex="0" role="button" aria-label="TelePort – Zur Hauptseite" onclick="closeFilterSidebar();goHome()" onkeydown="if(event.key==='Enter'||event.key===' '){event.preventDefault();closeFilterSidebar();goHome();}" title="Zur Hauptseite (Startseite öffnen)">
          <svg class="teleport-logo-svg" viewBox="0 0 28 28" fill="none" xmlns="http://www.w3.org/2000/svg">
            <circle cx="14" cy="14" r="11.5" stroke="#0ea5e9" stroke-width="2.4" stroke-dasharray="18 5"/>
            <circle cx="14" cy="14" r="7.5" stroke="#38bdf8" stroke-width="1.4" stroke-opacity="0.72"/>
            <path d="M11.8 9.8L18.5 14L11.8 18.2V9.8Z" fill="#0ea5e9"/>
          </svg>
          <span>Tele<span class="teleport-accent">Port</span></span>
        </span>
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
    <div id="antiSpamHudMount" style="position:fixed;bottom:14px;right:14px;left:14px;max-width:480px;margin-left:auto;z-index:1550;pointer-events:none;display:none"></div>
    <div id="modalHoldNavIndicator" class="modal-hold-nav-indicator">
      <span id="modalHoldNavText">Halten zum Weiterblättern…</span>
      <div class="modal-hold-nav-track"><div id="modalHoldNavBar" class="modal-hold-nav-bar"></div></div>
    </div>
    <div id="customDialogRoot"></div>

    <div id="tpStatusAmpelBannerMount" class="tp-status-ampel-banner-mount" aria-live="polite"></div>
    <div id="appRoot"><div class="section" data-initial-skeleton="1" aria-busy="true"><div class="grid"><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div><div class="skeleton-card"><div class="skeleton-poster"></div><div class="skeleton-body"><div class="skeleton-line"></div><div class="skeleton-line short"></div></div></div></div></div></div>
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
