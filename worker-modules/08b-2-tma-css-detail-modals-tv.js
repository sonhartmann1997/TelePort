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
        padding: calc(var(--sticky-header-height, 54px) + 16px) calc(28px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(28px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
          padding: calc(var(--sticky-header-height, 54px) + 10px) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(12px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
          border-radius: 0;
        }
      }
      @media (max-height: 500px) {
        .detail-hero-stage {
          padding: calc(var(--sticky-header-height, 44px) + 6px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(8px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px))) !important;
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
        right: calc(4px + var(--tg-safe-right, env(safe-area-inset-right, 0px)));
        bottom: calc(4px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
        padding: 28px calc(22px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(22px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        padding: calc(14px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(18px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 14px calc(18px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        bottom: calc(102px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
        min-height: 0;
        z-index: 15;
        display: flex;
        flex-direction: column;
        justify-content: center;
        align-items: center;
        padding: 0 calc(24px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 0 calc(24px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
          padding: calc(10px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 10px calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
          bottom: calc(92px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
          min-height: 0;
          padding: 0 calc(12px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 0 calc(12px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
          bottom: calc(112px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
          padding: 0 calc(32px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) 0 calc(32px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        }
        .detail-cinema-player-dock {
          width: 100%;
          bottom: 0;
          min-height: 102px;
          padding: 32px calc(28px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(16px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(28px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        padding: calc(var(--sticky-header-height, 54px) + 56px) calc(28px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(64px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(28px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        display: flex;
        flex-direction: column;
        gap: calc(24px * var(--scale-all));
        transform: translate3d(0, var(--detail-body-rubber-y, 0px), 0);
        transition: opacity 0.18s cubic-bezier(0.22, 1, 0.36, 1), transform 0.24s cubic-bezier(0.22, 1, 0.36, 1);
      }
      @media (max-height: 500px) {
        .detail-content-body {
          padding: calc(var(--sticky-header-height, 44px) + 16px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(40px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        padding: calc(20px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(20px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(20px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(20px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        animation: fadeIn 0.18s ease;
      }
      .person-spotlight-card {
        width: min(880px, 96vw);
        max-height: calc(100dvh - 40px - var(--tg-safe-top, env(safe-area-inset-top, 0px)) - var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
          padding: calc(var(--sticky-header-height, 54px) + 58px) calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(56px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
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
        padding: calc(14px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px)));
        animation: fadeIn 0.14s ease;
      }
      .submodal-box {
        background: var(--surface);
        border: 1px solid rgba(148, 163, 184, 0.22);
        border-radius: 16px;
        width: 100%;
        max-width: 520px;
        max-height: calc(100dvh - 28px - var(--tg-safe-top, env(safe-area-inset-top, 0px)) - var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px)));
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
      .season-tab-btn.is-season-unavailable:not(.active) {
        opacity: 0.56;
        border-style: dashed;
      }
      .season-tab-btn.is-season-unavailable:not(.active):hover,
      .season-tab-btn.is-season-unavailable:not(.active).spatial-focus {
        opacity: 0.88;
      }
      .season-unavailable-banner {
        display: flex;
        align-items: center;
        gap: 8px;
        padding: 9px 12px;
        margin: 0 0 8px 0;
        border-radius: 10px;
        background: rgba(148, 163, 184, 0.08);
        border: 1px dashed rgba(148, 163, 184, 0.28);
        color: #94a3b8;
        font-size: calc(12px * var(--scale-text));
        font-weight: 600;
      }
      body[data-theme="light"] .season-unavailable-banner {
        background: #f8fafc;
        border-color: #cbd5e1;
        color: #475569;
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
      .ep-row.ep-unavailable {
        opacity: 0.56;
        cursor: default;
      }
      .ep-row.ep-unavailable:hover,
      .ep-row.ep-unavailable:focus-within {
        background: transparent;
        border-radius: 0;
      }
      body[data-theme="light"] .ep-row.ep-unavailable:hover,
      body[data-theme="light"] .ep-row.ep-unavailable:focus-within {
        background: transparent;
      }
      .ep-row.ep-unavailable .ep-title {
        cursor: default;
        color: #94a3b8;
      }
      .ep-row.ep-unavailable .ep-title:hover,
      .ep-row.ep-unavailable .ep-title.spatial-focus {
        color: #94a3b8;
        background: transparent;
      }
      .ep-row.ep-unavailable .ep-name-text {
        color: #94a3b8;
      }
      body[data-theme="light"] .ep-row.ep-unavailable .ep-title,
      body[data-theme="light"] .ep-row.ep-unavailable .ep-name-text {
        color: #64748b;
      }
      .ep-unavailable-badge {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        padding: 4px 10px;
        border-radius: 8px;
        background: rgba(148, 163, 184, 0.10);
        border: 1px dashed rgba(148, 163, 184, 0.30);
        color: #94a3b8;
        font-size: calc(11px * var(--scale-text));
        font-weight: 700;
        white-space: nowrap;
        flex-shrink: 0;
        user-select: none;
      }
      body[data-theme="light"] .ep-unavailable-badge {
        background: #f1f5f9;
        border-color: #cbd5e1;
        color: #64748b;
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
      .btn-stream-clean.is-direct-play {
        background: rgba(56, 189, 248, 0.14);
        border-color: rgba(56, 189, 248, 0.38);
        color: #e0f2fe;
      }
      .btn-stream-clean.is-direct-play:hover,
      .btn-stream-clean.is-direct-play.spatial-focus {
        background: #0284c7;
        border-color: #38bdf8;
        color: #ffffff;
      }
      body[data-theme="light"] .btn-stream-clean.is-direct-play {
        background: #e0f2fe;
        border-color: #7dd3fc;
        color: #0369a1;
      }
      body[data-theme="light"] .btn-stream-clean.is-direct-play:hover,
      body[data-theme="light"] .btn-stream-clean.is-direct-play.spatial-focus {
        background: #0284c7;
        border-color: #0284c7;
        color: #ffffff;
      }
      .btn-stream-clean.is-direct-needs-key {
        opacity: 0.78;
        border-style: dashed;
      }
      .btn-stream-clean.is-cooldown,
      .tp-binge-next-btn.is-cooldown,
      .btn-cd-part.is-cooldown {
        background: rgba(245, 158, 11, 0.14) !important;
        border-color: rgba(245, 158, 11, 0.42) !important;
        color: #fde68a !important;
        cursor: not-allowed !important;
        opacity: 0.92;
      }
      body[data-theme="light"] .btn-stream-clean.is-cooldown,
      body[data-theme="light"] .tp-binge-next-btn.is-cooldown,
      body[data-theme="light"] .btn-cd-part.is-cooldown {
        background: #fef3c7 !important;
        border-color: #f59e0b !important;
        color: #92400e !important;
      }
      .btn-stream-clean[aria-busy="true"],
      .tp-binge-next-btn[aria-busy="true"],
      .btn-cd-part[aria-busy="true"] {
        cursor: progress;
        opacity: 0.92;
      }
      .tp-bot-sent-badge {
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 1px 7px;
        border-radius: 999px;
        font-size: calc(10.5px * var(--scale-text));
        font-weight: 700;
        line-height: 1.45;
        white-space: nowrap;
        background: rgba(16, 185, 129, 0.14);
        border: 1px solid rgba(16, 185, 129, 0.36);
        color: #6ee7b7;
      }
      body[data-theme="light"] .tp-bot-sent-badge {
        background: #ecfdf5;
        border-color: #6ee7b7;
        color: #047857;
      }
      .ep-row.is-bot-sent {
        border-color: rgba(16, 185, 129, 0.28);
      }
      body[data-theme="light"] .ep-row.is-bot-sent {
        border-color: rgba(16, 185, 129, 0.42);
      }
      .btn-cd-part.is-bot-sent {
        border-color: rgba(16, 185, 129, 0.48);
        color: #6ee7b7;
      }
      body[data-theme="light"] .btn-cd-part.is-bot-sent {
        border-color: #34d399;
        color: #047857;
      }
      .tp-delivery-confirm-mount:empty {
        display: none;
      }
      .tp-delivery-confirm-banner {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 10px;
        flex-wrap: wrap;
        padding: 9px 12px;
        margin-bottom: 10px;
        border-radius: 10px;
        background: rgba(16, 185, 129, 0.11);
        border: 1px solid rgba(16, 185, 129, 0.34);
        color: #d1fae5;
        font-variant-numeric: tabular-nums;
      }
      .tp-delivery-confirm-banner.is-queued {
        background: rgba(245, 158, 11, 0.10);
        border-color: rgba(245, 158, 11, 0.34);
        color: #fef3c7;
      }
      body[data-theme="light"] .tp-delivery-confirm-banner {
        background: #ecfdf5;
        border-color: #a7f3d0;
        color: #065f46;
      }
      body[data-theme="light"] .tp-delivery-confirm-banner.is-queued {
        background: #fffbeb;
        border-color: #fde68a;
        color: #92400e;
      }
      .tp-delivery-confirm-main {
        display: flex;
        align-items: center;
        gap: 8px;
        min-width: 0;
        flex: 1 1 210px;
      }
      .tp-delivery-confirm-ico {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 24px;
        height: 24px;
        border-radius: 999px;
        background: rgba(16, 185, 129, 0.22);
        color: #34d399;
        flex-shrink: 0;
      }
      body[data-theme="light"] .tp-delivery-confirm-ico {
        background: #d1fae5;
        color: #059669;
      }
      .tp-delivery-confirm-copy {
        min-width: 0;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .tp-delivery-confirm-title {
        font-size: calc(12px * var(--scale-text));
        font-weight: 700;
        line-height: 1.3;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .tp-delivery-confirm-sub {
        font-size: calc(11px * var(--scale-text));
        opacity: 0.82;
        line-height: 1.25;
      }
      .tp-delivery-confirm-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-wrap: wrap;
        flex-shrink: 0;
      }
      .tp-delivery-confirm-open-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 5px;
        min-height: 34px;
        padding: 5px 11px;
        border-radius: 8px;
        background: #059669;
        border: 1px solid #10b981;
        color: #ffffff;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        cursor: pointer;
        white-space: nowrap;
        transition: background-color 0.14s ease, border-color 0.14s ease;
      }
      .tp-delivery-confirm-open-btn:hover,
      .tp-delivery-confirm-open-btn.spatial-focus {
        background: #047857;
        border-color: #34d399;
      }
      .tp-delivery-confirm-close-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 30px;
        height: 30px;
        border-radius: 7px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.14);
        color: inherit;
        cursor: pointer;
        opacity: 0.8;
      }
      .tp-delivery-confirm-close-btn:hover,
      .tp-delivery-confirm-close-btn.spatial-focus {
        opacity: 1;
        background: rgba(255, 255, 255, 0.14);
      }
      body[data-theme="light"] .tp-delivery-confirm-close-btn {
        background: rgba(0, 0, 0, 0.04);
        border-color: rgba(0, 0, 0, 0.12);
      }
      .tp-binge-next-btn {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        min-height: 34px;
        max-width: 280px;
        padding: 5px 10px;
        border-radius: 8px;
        background: rgba(16, 185, 129, 0.16);
        border: 1px solid rgba(52, 211, 153, 0.42);
        color: #ecfdf5;
        font-size: calc(11.5px * var(--scale-text));
        font-weight: 700;
        font-variant-numeric: tabular-nums;
        cursor: pointer;
        white-space: nowrap;
        overflow: hidden;
        transition: background-color 0.14s ease, border-color 0.14s ease, color 0.14s ease;
      }
      .tp-binge-next-btn:hover,
      .tp-binge-next-btn.spatial-focus {
        background: #059669;
        border-color: #34d399;
        color: #ffffff;
      }
      body[data-theme="light"] .tp-binge-next-btn {
        background: #d1fae5;
        border-color: #34d399;
        color: #065f46;
      }
      body[data-theme="light"] .tp-binge-next-btn:hover,
      body[data-theme="light"] .tp-binge-next-btn.spatial-focus {
        background: #059669;
        border-color: #047857;
        color: #ffffff;
      }
      .tp-binge-next-label {
        flex-shrink: 0;
      }
      .tp-binge-next-preview {
        opacity: 0.82;
        font-weight: 500;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
        min-width: 0;
      }
      @media (pointer: coarse) {
        .tp-delivery-confirm-open-btn,
        .tp-binge-next-btn {
          min-height: 44px;
          padding: 8px 12px;
        }
        .tp-delivery-confirm-close-btn {
          width: 44px;
          height: 44px;
        }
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
      .lightbox-backdrop { position: fixed; inset: 0; z-index: 1700; background: rgba(7, 8, 11, 0.95); backdrop-filter: blur(10px); display: flex; flex-direction: column; align-items: center; justify-content: center; padding: calc(14px + var(--tg-safe-top, env(safe-area-inset-top, 0px))) calc(14px + var(--tg-safe-right, env(safe-area-inset-right, 0px))) calc(14px + var(--tg-safe-bottom, env(safe-area-inset-bottom, 0px))) calc(14px + var(--tg-safe-left, env(safe-area-inset-left, 0px))); overflow: hidden; }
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
      body[data-device="tv"] .tp-device-onboarding-card,
      body[data-device="tv"] .tp-k3-onboard-card,
      body[data-device="tv"] .tp-vip-empty-state-card,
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
      body[data-device="tv"]:not([data-theme="light"]) .tp-device-onboarding-card,
      body[data-device="tv"]:not([data-theme="light"]) .tp-k3-onboard-card,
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
      body[data-device="tv"][data-theme="light"] .tp-device-onboarding-card,
      body[data-device="tv"][data-theme="light"] .tp-k3-onboard-card,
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
      body[data-device="tv"] .tp-device-onboarding-card,
      body[data-device="tv"] .tp-k3-onboard-card,
      body[data-device="tv"] .tp-k3-primary-btn,
      body[data-device="tv"] .tp-k3-secondary-btn,
      body[data-device="tv"] .tp-k3-util-btn,
      body[data-device="tv"] .tp-onboard-step,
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
      body[data-device="tv"] .hero-curtain-shell,
      body[data-device="tv"] .detail-curtain-shell {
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
      body[data-device="tv"] .detail-hero-stage .hero-inner,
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
      body[data-device="tv"] .detail-meta-link,
      body[data-device="tv"] .detail-meta-studio,
      body[data-device="tv"] .detail-version-select,
      body[data-device="tv"] .detail-credit-pill,
      body[data-device="tv"] .detail-info-focus-box,
      body[data-device="tv"] .expandable-desc-box,
      body[data-device="tv"] .season-tab-btn,
      body[data-device="tv"] .season-options-toggle-btn,
      body[data-device="tv"] .btn-stream-clean,
      body[data-device="tv"] .stream-more-btn,
      body[data-device="tv"] .ep-ghost-btn,
      body[data-device="tv"] .tp-delivery-confirm-open-btn,
      body[data-device="tv"] .tp-binge-next-btn,
      body[data-device="tv"] .tp-delivery-confirm-close-btn {
        transition: none !important;
        box-shadow: none !important;
      }
      /* Sofortiges 0ms-Klick-Feedback bei TV-Fernbedienung OK/Enter ohne Layout-Reflow */
      body[data-device="tv"] .is-tv-click-flash {
        opacity: 0.78 !important;
        outline-color: #ffffff !important;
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
      .tp-delivery-confirm-open-btn.spatial-focus,
      .tp-binge-next-btn.spatial-focus,
      .tp-delivery-confirm-close-btn.spatial-focus,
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
      body[data-device="tv"] .tp-delivery-confirm-open-btn.spatial-focus,
      body[data-device="tv"] .tp-binge-next-btn.spatial-focus,
      body[data-device="tv"] .tp-delivery-confirm-close-btn.spatial-focus,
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
        padding-top: calc(8px + var(--tg-safe-top, env(safe-area-inset-top, 0px)) + var(--tv-os-y, 0px));
        padding-left: calc(16px + var(--tg-safe-left, env(safe-area-inset-left, 0px)) + var(--tv-os-x, 0px));
        padding-right: calc(16px + var(--tg-safe-right, env(safe-area-inset-right, 0px)) + var(--tv-os-x, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .section {
        padding-left: calc(14px + var(--tv-os-x, 0px));
        padding-right: calc(14px + var(--tv-os-x, 0px));
        padding-bottom: calc(36px + var(--tv-os-y, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]) .tp-status-ampel-banner-mount {
        padding-left: calc(14px + var(--tv-os-x, 0px));
        padding-right: calc(14px + var(--tv-os-x, 0px));
      }
      body[data-tv-overscan]:not([data-tv-overscan="0"]).hero-slider-expanded:not(.hero-scrolled-past):not(.page-scrolled):not(.modal-open-pause-hero):not(.tp-onboarding-card-visible) .tp-status-ampel-banner-mount:not(:empty) {
        top: calc(var(--sticky-header-height, 54px) + var(--tg-safe-top, env(safe-area-inset-top, 0px)) + var(--tv-os-y, 0px) + 10px);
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
