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
        padding: calc(var(--sticky-header-height, 54px) + 16px) calc(28px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(28px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
          padding: calc(6px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(8px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 6px calc(8px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        .detail-hero-stage { min-height: 100vh; min-height: 100dvh; height: 100dvh; padding: calc(var(--sticky-header-height, 54px) + 10px) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px))); border-radius: 0; }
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
        right: calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        bottom: calc(16px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
        padding: calc(16px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(16px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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

      /* K3: VIP Header-Badge, ruhige Willkommenskarte, 2-Wege-Start, 3-Symbol-SAS & Turbo-Fortschritt */
      .tp-header-vip-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        height: 24px;
        padding: 0 9px;
        border-radius: 999px;
        font-size: 11px;
        font-weight: 800;
        letter-spacing: 0.04em;
        color: #fde68a;
        background: linear-gradient(135deg, rgba(245, 158, 11, 0.24), rgba(217, 119, 6, 0.14));
        border: 1px solid rgba(251, 191, 36, 0.48);
        box-shadow: 0 2px 10px rgba(245, 158, 11, 0.16);
        white-space: nowrap;
        flex-shrink: 0;
        user-select: none;
      }
      body[data-theme="light"] .tp-header-vip-badge {
        color: #92400e;
        background: linear-gradient(135deg, rgba(251, 191, 36, 0.28), rgba(245, 158, 11, 0.16));
        border-color: rgba(217, 119, 6, 0.45);
      }
      /* =====================================================================
         K3 TRESOR-LEISTE (KOMPAKT ÜBER HERO) & ZENTRIERTES OBSIDIAN-GLAS-SHEET
         ===================================================================== */
      .tp-k3-sheet-backdrop {
        position: fixed;
        inset: 0;
        z-index: 245;
        display: flex;
        align-items: center;
        justify-content: center;
        padding: calc(16px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) 14px calc(16px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
        background: rgba(6, 8, 12, 0.70);
        backdrop-filter: blur(10px);
        -webkit-backdrop-filter: blur(10px);
        pointer-events: auto;
        box-sizing: border-box;
      }
      body[data-theme="light"] .tp-k3-sheet-backdrop {
        background: rgba(15, 23, 42, 0.45);
      }
      body[data-device="tv"] .tp-k3-sheet-backdrop {
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        background: rgba(8, 10, 14, 0.90);
      }
      .tp-k3-onboard-card {
        position: relative;
        overflow: hidden;
        margin: 0 auto;
        border-radius: 12px;
        background: rgba(17, 19, 24, 0.82);
        border: 1px solid rgba(255, 255, 255, 0.09);
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36);
        backdrop-filter: blur(18px) saturate(1.15);
        -webkit-backdrop-filter: blur(18px) saturate(1.15);
        color: var(--text, #f3f4f6);
        box-sizing: border-box;
        contain: layout style;
      }
      /* Kompakte, einzeilige Floating-Leiste — 0px Verschiebung am Hero-Slider! */
      .tp-k3-onboard-card.is-compact {
        width: 100%;
        max-width: 1120px;
        padding: 5px 8px 5px 12px;
        display: flex;
        flex-direction: row;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        min-height: 40px;
      }
      .tp-k3-compact-trigger {
        appearance: none;
        -webkit-appearance: none;
        background: transparent;
        border: 0;
        padding: 4px 2px;
        margin: 0;
        flex: 1 1 auto;
        min-width: 0;
        display: flex;
        align-items: center;
        gap: 8px;
        color: var(--text, #f3f4f6);
        font: inherit;
        font-size: 12.5px;
        font-weight: 700;
        text-align: left;
        cursor: pointer;
        border-radius: 8px;
      }
      .tp-k3-compact-label {
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-k3-compact-hint {
        color: var(--muted, #9ca3af);
        font-size: 12px;
        font-weight: 500;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .tp-k3-compact-actions {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .tp-k3-compact-cta {
        height: 30px;
        min-height: 30px;
        padding: 0 11px;
        border-radius: 8px;
        border: 1px solid rgba(56, 189, 248, 0.42);
        background: rgba(2, 132, 199, 0.24);
        color: #e0f2fe;
        font-size: 12px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .tp-k3-compact-cta:hover {
        background: rgba(2, 132, 199, 0.40);
        border-color: rgba(56, 189, 248, 0.72);
      }
      .tp-k3-compact-cta svg {
        width: 13px;
        height: 13px;
        display: block;
        flex-shrink: 0;
      }
      .tp-k3-compact-close {
        width: 30px !important;
        height: 30px !important;
        min-width: 30px !important;
        min-height: 30px !important;
      }
      /* Zentriertes Obsidian-Glas-Sheet beim Aufklappen oder VIP-Einladung */
      .tp-k3-onboard-card.is-sheet {
        width: 100%;
        max-width: 448px;
        max-height: min(88dvh, 660px);
        overflow-y: auto;
        padding: 20px;
        border-radius: 16px;
        background: rgba(17, 19, 24, 0.96);
        border: 1px solid rgba(255, 255, 255, 0.11);
        box-shadow: 0 24px 64px rgba(0, 0, 0, 0.65);
        display: flex;
        flex-direction: column;
        gap: 15px;
      }
      .tp-k3-welcome-card.is-sheet {
        text-align: left;
      }
      body[data-theme="light"] .tp-k3-onboard-card {
        background: rgba(255, 255, 255, 0.95);
        border-color: rgba(15, 23, 42, 0.12);
        box-shadow: 0 8px 24px rgba(15, 23, 42, 0.10);
      }
      body[data-theme="light"] .tp-k3-onboard-card.is-sheet {
        background: #ffffff;
        box-shadow: 0 24px 60px rgba(15, 23, 42, 0.22);
      }
      body[data-theme="light"] .tp-k3-compact-trigger {
        color: #0f172a;
      }
      body[data-theme="light"] .tp-k3-compact-cta {
        background: #e0f2fe;
        border-color: rgba(2, 132, 199, 0.35);
        color: #0369a1;
      }
      body[data-theme="light"] .tp-k3-compact-cta:hover {
        background: #bae6fd;
      }
      body[data-theme="cyberpunk"] .tp-k3-onboard-card {
        background: rgba(11, 7, 26, 0.94);
        border-color: rgba(0, 240, 255, 0.42);
      }
      .tp-k3-header-bar {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 12px;
      }
      .tp-k3-brand-lockup {
        display: flex;
        align-items: center;
        gap: 11px;
        min-width: 0;
        flex: 1 1 auto;
      }
      .tp-k3-crest {
        width: 38px;
        height: 38px;
        border-radius: 10px;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(14, 165, 233, 0.14);
        border: 1px solid rgba(56, 189, 248, 0.30);
        color: #38bdf8;
      }
      .tp-k3-crest svg,
      .tp-k3-crest .ui-ico {
        width: 19px;
        height: 19px;
        display: block;
        flex-shrink: 0;
        stroke: currentColor;
        fill: none;
      }
      .tp-k3-crest.is-vip {
        background: rgba(245, 158, 11, 0.14);
        border-color: rgba(251, 191, 36, 0.42);
        color: #fbbf24;
      }
      body[data-theme="light"] .tp-k3-crest {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.28);
        color: #0284c7;
      }
      body[data-theme="light"] .tp-k3-crest.is-vip {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.36);
        color: #b45309;
      }
      .tp-k3-title-block {
        display: flex;
        flex-direction: column;
        gap: 2px;
        min-width: 0;
      }
      .tp-k3-kicker-line {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        font-size: 11px;
        font-weight: 700;
        color: var(--muted, #9ca3af);
        line-height: 1.25;
      }
      .tp-k3-kicker-accent {
        color: #38bdf8;
        font-weight: 700;
        letter-spacing: 0.015em;
      }
      .tp-k3-kicker-accent.is-vip {
        color: #fbbf24;
      }
      body[data-theme="light"] .tp-k3-kicker-accent {
        color: #0369a1;
      }
      body[data-theme="light"] .tp-k3-kicker-accent.is-vip {
        color: #b45309;
      }
      .tp-k3-welcome-badge {
        display: inline-flex;
        align-items: center;
        gap: 4px;
        font-size: 11.5px;
        font-weight: 800;
        letter-spacing: 0.02em;
        color: #fbbf24;
      }
      body[data-theme="light"] .tp-k3-welcome-badge {
        color: #b45309;
      }
      .tp-k3-title {
        margin: 0;
        font-size: 17.5px;
        font-weight: 800;
        line-height: 1.24;
        letter-spacing: -0.018em;
        color: var(--text, #f3f4f6);
      }
      .tp-k3-subtitle,
      .tp-k3-path-desc {
        margin: 0;
        font-size: 13px;
        line-height: 1.48;
        color: var(--muted, #9ca3af);
      }
      /* 2-Tab Segmented Switch (konsistent zum Konto-Modal) */
      .tp-k3-seg {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 4px;
        padding: 4px;
        border-radius: 11px;
        background: rgba(255, 255, 255, 0.04);
        border: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .tp-k3-seg {
        background: #f1f5f9;
        border-color: rgba(15, 23, 42, 0.10);
      }
      .tp-k3-seg-btn {
        min-height: 38px;
        padding: 7px 10px;
        border-radius: 8px;
        border: 1px solid transparent;
        background: transparent;
        color: var(--muted, #9ca3af);
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
        transition: background 0.15s ease, color 0.15s ease, border-color 0.15s ease;
      }
      .tp-k3-seg-btn svg {
        width: 14px;
        height: 14px;
        display: block;
        flex-shrink: 0;
      }
      .tp-k3-seg-btn.is-active {
        background: rgba(255, 255, 255, 0.10);
        border-color: rgba(255, 255, 255, 0.14);
        color: var(--text, #f8fafc);
      }
      body[data-theme="light"] .tp-k3-seg-btn.is-active {
        background: #ffffff;
        border-color: rgba(15, 23, 42, 0.12);
        color: #0f172a;
        box-shadow: 0 1px 3px rgba(15, 23, 42, 0.08);
      }
      .tp-k3-panel {
        display: flex;
        flex-direction: column;
        gap: 12px;
      }
      .tp-k3-primary-btn {
        min-height: 44px;
        min-width: 44px;
        padding: 10px 18px;
        border-radius: 10px;
        border: 1px solid rgba(56, 189, 248, 0.55);
        background: #0284c7;
        color: #ffffff;
        font-size: 13.5px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 7px;
        white-space: nowrap;
        box-sizing: border-box;
        transition: background 0.15s ease, border-color 0.15s ease, transform 0.12s ease;
      }
      .tp-k3-primary-btn.is-full {
        width: 100%;
      }
      .tp-k3-primary-btn:hover:not(:disabled) {
        background: #0369a1;
        border-color: #38bdf8;
      }
      .tp-k3-primary-btn:active:not(:disabled) {
        transform: scale(0.985);
      }
      .tp-k3-primary-btn:disabled {
        opacity: 0.65;
        cursor: wait;
      }
      .tp-k3-secondary-btn {
        min-height: 44px;
        min-width: 44px;
        padding: 9px 14px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: var(--text, #f3f4f6);
        font-size: 13px;
        font-weight: 700;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 6px;
        white-space: nowrap;
        box-sizing: border-box;
        transition: background 0.15s ease, border-color 0.15s ease;
      }
      .tp-k3-secondary-btn:hover:not(:disabled) {
        background: rgba(255, 255, 255, 0.12);
        border-color: rgba(56, 189, 248, 0.42);
      }
      .tp-k3-secondary-btn:disabled {
        opacity: 0.6;
        cursor: wait;
      }
      body[data-theme="light"] .tp-k3-secondary-btn {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #0f172a;
      }
      body[data-theme="light"] .tp-k3-secondary-btn:hover:not(:disabled) {
        background: #e2e8f0;
        border-color: #0284c7;
      }
      .tp-k3-inapp-guide {
        width: 100%;
        padding: 13px 14px;
        border-radius: 10px;
        background: rgba(245, 158, 11, 0.11);
        border: 1px solid rgba(251, 191, 36, 0.38);
        color: var(--text, #f3f4f6);
        font-size: 13px;
        line-height: 1.5;
        text-align: left;
        display: flex;
        flex-direction: column;
        gap: 6px;
        box-sizing: border-box;
      }
      .tp-k3-inapp-arrow {
        font-size: 12.5px;
        font-weight: 800;
        color: #fbbf24;
      }
      body[data-theme="light"] .tp-k3-inapp-arrow { color: #b45309; }
      .tp-k3-code-row {
        display: flex;
        gap: 8px;
        align-items: stretch;
      }
      .tp-k3-code-input {
        flex: 1 1 auto;
        min-width: 0;
        min-height: 44px;
        padding: 9px 12px;
        border-radius: 10px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(11, 12, 15, 0.72);
        color: var(--text, #f3f4f6);
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: 14px;
        font-weight: 700;
        letter-spacing: 0.06em;
        font-variant-numeric: tabular-nums;
        box-sizing: border-box;
        transition: border-color 0.15s ease, background 0.15s ease;
      }
      .tp-k3-code-input::placeholder {
        color: rgba(156, 163, 175, 0.58);
        font-weight: 500;
        letter-spacing: 0.05em;
      }
      .tp-k3-code-input:focus {
        border-color: #38bdf8;
        background: rgba(11, 12, 15, 0.92);
      }
      body[data-theme="light"] .tp-k3-code-input {
        background: #f8fafc;
        color: #0f172a;
        border-color: rgba(15, 23, 42, 0.22);
      }
      .tp-k3-actions-row {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 8px;
        width: 100%;
      }
      .tp-k3-live-box {
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: 11px;
        padding: 16px 14px;
        border-radius: 12px;
        background: rgba(11, 12, 15, 0.72);
        border: 1px solid rgba(56, 189, 248, 0.26);
        text-align: center;
      }
      body[data-theme="light"] .tp-k3-live-box {
        background: #f8fafc;
        border-color: rgba(2, 132, 199, 0.28);
      }
      .tp-k3-live-digits {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        font-size: clamp(24px, 5vw, 32px);
        font-weight: 900;
        color: var(--text, #f3f4f6);
        font-variant-numeric: tabular-nums;
        line-height: 1;
        user-select: all;
      }
      .tp-k3-digit-cell {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        min-width: 1.3em;
        height: 1.44em;
        border-radius: 8px;
        background: rgba(56, 189, 248, 0.11);
        border: 1px solid rgba(56, 189, 248, 0.34);
        color: #f8fafc;
      }
      body[data-theme="light"] .tp-k3-digit-cell {
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.34);
        color: #0c4a6e;
      }
      .tp-k3-digit-sep {
        width: 8px;
        height: 2.5px;
        border-radius: 2px;
        background: rgba(148, 163, 184, 0.45);
        margin: 0 2px;
        flex-shrink: 0;
      }
      .tp-k3-sas3-strip {
        display: grid;
        grid-template-columns: repeat(3, minmax(0, 1fr));
        gap: 7px;
        width: 100%;
      }
      .tp-k3-sas3-chip {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        padding: 7px 8px;
        border-radius: 8px;
        background: rgba(16, 185, 129, 0.11);
        border: 1px solid rgba(52, 211, 153, 0.32);
        font-size: 12px;
        font-weight: 700;
        color: var(--text, #f3f4f6);
        white-space: nowrap;
      }
      body[data-theme="light"] .tp-k3-sas3-chip {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.32);
        color: #065f46;
      }
      .tp-k3-live-status {
        font-size: 12px;
        font-weight: 600;
        color: var(--muted, #9ca3af);
        line-height: 1.4;
      }
      .tp-k3-tofu-compare {
        width: 100%;
        padding: 13px 14px;
        border-radius: 10px;
        background: rgba(245, 158, 11, 0.10);
        border: 1px solid rgba(251, 191, 36, 0.40);
        display: flex;
        flex-direction: column;
        gap: 9px;
        text-align: left;
        box-sizing: border-box;
      }
      .tp-k3-feedback {
        font-size: 12.5px;
        font-weight: 600;
        line-height: 1.45;
        padding: 9px 12px;
        border-radius: 9px;
      }
      .tp-k3-feedback.is-err {
        background: rgba(239, 68, 68, 0.13);
        border: 1px solid rgba(248, 113, 113, 0.40);
        color: #fecaca;
      }
      .tp-k3-feedback.is-ok {
        background: rgba(16, 185, 129, 0.13);
        border: 1px solid rgba(52, 211, 153, 0.40);
        color: #a7f3d0;
      }
      body[data-theme="light"] .tp-k3-feedback.is-err {
        background: #fef2f2;
        color: #991b1b;
      }
      body[data-theme="light"] .tp-k3-feedback.is-ok {
        background: #ecfdf5;
        color: #065f46;
      }
      .tp-k3-detected-chip {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        font-size: 11.5px;
        font-weight: 700;
        line-height: 1.35;
        padding: 5px 10px;
        border-radius: 8px;
        background: rgba(16, 185, 129, 0.12);
        border: 1px solid rgba(52, 211, 153, 0.34);
        color: #6ee7b7;
        align-self: flex-start;
      }
      .tp-k3-detected-chip.is-warn {
        background: rgba(245, 158, 11, 0.12);
        border-color: rgba(251, 191, 36, 0.36);
        color: #fcd34d;
      }
      body[data-theme="light"] .tp-k3-detected-chip {
        background: #ecfdf5;
        border-color: rgba(5, 150, 105, 0.32);
        color: #065f46;
      }
      body[data-theme="light"] .tp-k3-detected-chip.is-warn {
        background: #fffbeb;
        border-color: rgba(217, 119, 6, 0.34);
        color: #92400e;
      }
      .tp-k3-pass-row {
        display: flex;
        flex-direction: column;
        gap: 6px;
        width: 100%;
      }
      .tp-k3-input-wrap {
        position: relative;
        display: flex;
        align-items: center;
        flex: 1 1 200px;
        min-width: 0;
      }
      .tp-k3-input-wrap > input {
        width: 100%;
        padding-right: 44px !important;
      }
      .tp-k3-eye-btn {
        position: absolute;
        right: 4px;
        top: 50%;
        transform: translateY(-50%);
        width: 38px;
        height: 38px;
        min-width: 38px;
        min-height: 38px;
        border: 0;
        border-radius: 8px;
        background: transparent;
        color: var(--muted);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: color 0.15s ease, background-color 0.15s ease;
      }
      .tp-k3-eye-btn:hover,
      .tp-k3-eye-btn:focus-visible {
        color: var(--text);
        background: rgba(148, 163, 184, 0.16);
      }
      .tp-k3-toolbar-row {
        display: flex;
        flex-wrap: wrap;
        align-items: center;
        gap: 7px;
      }
      .tp-k3-toolbar-row > button {
        min-height: 44px;
      }
      .tp-key-dropzone {
        transition: border-color 0.18s ease, background-color 0.18s ease, box-shadow 0.18s ease;
      }
      .tp-key-dropzone.is-dragover {
        border-color: rgba(52, 211, 153, 0.85) !important;
        background: rgba(16, 185, 129, 0.12) !important;
        box-shadow: 0 0 0 2px rgba(52, 211, 153, 0.28);
      }
      body[data-theme="light"] .tp-key-dropzone.is-dragover {
        border-color: #059669 !important;
        background: #ecfdf5 !important;
      }
      .tp-k3-drop-hint {
        font-size: 11px;
        color: var(--muted);
        opacity: 0.86;
        line-height: 1.35;
      }
      .tp-k3-step-status {
        display: inline-flex;
        align-items: center;
        gap: 8px;
        font-size: 12px;
        font-weight: 700;
        color: #7dd3fc;
        background: rgba(56, 189, 248, 0.12);
        border: 1px solid rgba(56, 189, 248, 0.34);
        border-radius: 9px;
        padding: 7px 11px;
      }
      body[data-theme="light"] .tp-k3-step-status {
        color: #0369a1;
        background: #f0f9ff;
        border-color: rgba(2, 132, 199, 0.32);
      }
      .tp-k3-sheet-footer {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        padding-top: 11px;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      body[data-theme="light"] .tp-k3-sheet-footer {
        border-top-color: rgba(15, 23, 42, 0.09);
      }
      .tp-k3-footer-link {
        appearance: none;
        -webkit-appearance: none;
        background: transparent;
        border: 0;
        padding: 6px 8px;
        border-radius: 8px;
        color: var(--muted, #9ca3af);
        font-size: 12px;
        font-weight: 600;
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        transition: color 0.15s ease, background 0.15s ease;
      }
      .tp-k3-footer-link:hover {
        color: var(--text, #f3f4f6);
        background: rgba(255, 255, 255, 0.06);
      }
      body[data-theme="light"] .tp-k3-footer-link:hover {
        color: #0f172a;
        background: rgba(15, 23, 42, 0.06);
      }
      .tp-k3-footer-link svg {
        width: 13px;
        height: 13px;
        display: block;
        flex-shrink: 0;
      }
      .tp-k3-tv-hint-bar {
        display: none;
        align-items: center;
        justify-content: center;
        font-size: 12px;
        font-weight: 600;
        color: var(--muted, #9ca3af);
      }
      .tp-catalog-sync-progress.is-turbo {
        border-color: rgba(251, 191, 36, 0.42);
      }
      .tp-catalog-sync-progress.is-turbo .tp-catalog-sync-progress-fill {
        background: linear-gradient(90deg, #0ea5e9, #fbbf24);
      }
      .tp-k3-onboard-card button:focus-visible,
      .tp-k3-onboard-card button.spatial-focus,
      .tp-k3-onboard-card input:focus-visible,
      .tp-k3-onboard-card input.spatial-focus {
        outline: 3px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: 2px !important;
        box-shadow: 0 0 0 2px var(--tp-focus-ring-gap, #080c14), 0 0 0 5px var(--tp-focus-ring, #38bdf8) !important;
      }
      /* Fire TV / Android TV Stick 10-Foot Optimierungen */
      body[data-device="tv"] .tp-k3-onboard-card.is-compact {
        min-height: 48px;
        padding: 6px 12px 6px 16px;
      }
      body[data-device="tv"] .tp-k3-compact-trigger {
        font-size: 15px;
      }
      body[data-device="tv"] .tp-k3-compact-cta {
        height: 38px;
        min-height: 38px;
        padding: 0 15px;
        font-size: 14px;
      }
      body[data-device="tv"] .tp-k3-compact-close {
        width: 38px !important;
        height: 38px !important;
        min-width: 38px !important;
        min-height: 38px !important;
      }
      body[data-device="tv"] .tp-k3-onboard-card.is-sheet {
        max-width: 540px;
        padding: 24px 26px;
        gap: 18px;
        border-width: 1.5px;
      }
      body[data-device="tv"] .tp-k3-title {
        font-size: 21px;
      }
      body[data-device="tv"] .tp-k3-subtitle,
      body[data-device="tv"] .tp-k3-path-desc {
        font-size: 15px;
      }
      body[data-device="tv"] .tp-k3-seg-btn,
      body[data-device="tv"] .tp-k3-primary-btn,
      body[data-device="tv"] .tp-k3-secondary-btn,
      body[data-device="tv"] .tp-k3-footer-link {
        min-height: 48px;
        font-size: 15px;
      }
      body[data-device="tv"] .tp-k3-code-input {
        min-height: 48px;
        font-size: 16px;
      }
      body[data-device="tv"] .tp-k3-live-digits {
        font-size: 42px;
        gap: 8px;
      }
      body[data-device="tv"] .tp-k3-sas3-chip {
        padding: 10px 12px;
        font-size: 14.5px;
      }
      body[data-device="tv"] .tp-k3-tv-hint-bar {
        display: flex;
      }
      body[data-device="tv"] .tp-k3-onboard-card button.spatial-focus,
      body[data-device="tv"] .tp-k3-onboard-card button:focus-visible,
      body[data-device="tv"] .tp-k3-onboard-card input.spatial-focus,
      body[data-device="tv"] .tp-k3-onboard-card input:focus-visible {
        outline: 3.5px solid var(--tp-focus-ring, #38bdf8) !important;
        outline-offset: 2px !important;
        box-shadow: none !important;
      }
      @media (max-width: 640px) {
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
      }

