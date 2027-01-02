      function extractClientTelegramInitData() {
        try {
          const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
          if (liveTg && typeof liveTg.initData === "string" && liveTg.initData.trim().length > 0) {
            return liveTg.initData.trim();
          }
        } catch (e) {}
        try {
          const hashStr = String(window.location.hash || "").replace(/^#/, "");
          if (hashStr) {
            const hashParams = new URLSearchParams(hashStr);
            const fromHash = hashParams.get("tgWebAppData");
            if (fromHash && fromHash.trim().length > 0) return fromHash.trim();
          }
        } catch (e) {}
        try {
          const searchParams = new URLSearchParams(window.location.search || "");
          const fromSearch = searchParams.get("tgWebAppData");
          if (fromSearch && fromSearch.trim().length > 0) return fromSearch.trim();
        } catch (e) {}
        return "";
      }
      function extractClientTelegramLaunchToken() {
        try {
          const searchParams = new URLSearchParams(window.location.search || "");
          const fromSearch = searchParams.get("tgLaunch");
          if (fromSearch && fromSearch.trim().length > 0) return fromSearch.trim();
        } catch (e) {}
        try {
          const hashStr = String(window.location.hash || "").replace(/^#/, "");
          if (hashStr) {
            const hashParams = new URLSearchParams(hashStr);
            const fromHash = hashParams.get("tgLaunch");
            if (fromHash && fromHash.trim().length > 0) return fromHash.trim();
          }
        } catch (e) {}
        return "";
      }
      let rawInitData = isExplicitLogoutActiveClient() ? "" : extractClientTelegramInitData();
      let rawLaunchToken = isExplicitLogoutActiveClient() ? "" : extractClientTelegramLaunchToken();
      (function scrubSensitiveAuthParamsFromUrlClient() {
        try {
          if (typeof window === "undefined" || !window.history || typeof window.history.replaceState !== "function") return;
          const curUrl = new URL(window.location.href);
          let mutated = false;
          if (curUrl.searchParams.has("tgLaunch")) {
            curUrl.searchParams.delete("tgLaunch");
            mutated = true;
          }
          if (curUrl.searchParams.has("tgWebAppData")) {
            curUrl.searchParams.delete("tgWebAppData");
            mutated = true;
          }
          if (curUrl.searchParams.has("tp_reset")) {
            curUrl.searchParams.delete("tp_reset");
            mutated = true;
          }
          const rawHash = String(curUrl.hash || "").replace(/^#/, "");
          if (rawHash && (rawHash.includes("tgLaunch=") || rawHash.includes("tgWebAppData="))) {
            const hashParams = new URLSearchParams(rawHash);
            if (hashParams.has("tgLaunch")) {
              hashParams.delete("tgLaunch");
              mutated = true;
            }
            if (hashParams.has("tgWebAppData")) {
              hashParams.delete("tgWebAppData");
              mutated = true;
            }
            const nextHash = hashParams.toString();
            curUrl.hash = nextHash ? ("#" + nextHash) : "";
          }
          if (mutated) {
            window.history.replaceState(window.history.state, "", curUrl.pathname + curUrl.search + curUrl.hash);
          }
        } catch (_scrubErr) {}
      })();
      let sessionToken = "";
      try {
        const rawStoredSession = String(localStorage.getItem("tma_session_token") || "").trim();
        if (rawStoredSession.startsWith("tp1s.")) {
          try { localStorage.removeItem("tma_session_token"); } catch (_rmErr) {}
          sessionToken = "";
        } else {
          sessionToken = rawStoredSession;
        }
      } catch (e) {}
      let chatId = "guest";

      const GENRE_EMOJIS = __TMA_BOOT.GENRE_EMOJIS || {};
      const MOVIE_GENRES_CLIENT = __TMA_BOOT.MOVIE_GENRES || {};
      const SERIES_GENRES_CLIENT = __TMA_BOOT.SERIES_GENRES || {};
      const PLATFORM_OPTIONS_CLIENT = __TMA_BOOT.PLATFORM_OPTIONS || [];
      const STUDIO_OPTIONS_CLIENT = __TMA_BOOT.STUDIO_OPTIONS || [];
      const ERA_OPTIONS_CLIENT = __TMA_BOOT.ERA_OPTIONS || [];
      const FSK_OPTIONS_CLIENT = __TMA_BOOT.FSK_OPTIONS || [];
      const FEATURED_COLLECTIONS_CLIENT = __TMA_BOOT.FEATURED_COLLECTIONS || [];
      const CINEMATIC_UNIVERSES_CLIENT = __TMA_BOOT.CINEMATIC_UNIVERSES || [];

      function genreEmoji(name) {
        return GENRE_EMOJIS[name] || "🎞️";
      }

      function wrapUiSvgClient(inner, extraCls) {
        return '<svg class="ui-ico ' + (extraCls || 'ui-ico-sm') + '" viewBox="0 0 24 24" aria-hidden="true">' + inner + '</svg>';
      }

      const UI_SVG_PATHS_CLIENT = {
        film: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/>',
        tv: '<rect x="2" y="6" width="20" height="14" rx="2"/><path d="M8 2l4 4 4-4"/>',
        star: '<polygon points="12 2 15.1 8.3 22 9.3 17 14.1 18.2 21 12 17.7 5.8 21 7 14.1 2 9.3 8.9 8.3 12 2"/>',
        flame: '<path d="M12 2c2.5 3.5 6 6.2 6 11a6 6 0 0 1-12 0c0-2.5 1.3-4.7 2.8-6.4.4 1.8 1.5 2.7 2.7 2.9-.5-2.6.2-5.4.5-7.5z"/>',
        trophy: '<path d="M8 21h8M12 17v4M7 4h10v6a5 5 0 0 1-10 0V4zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3"/>',
        gem: '<polygon points="6 3 18 3 22 9 12 21 2 9 6 3"/><path d="M2 9h20M12 21 8.5 9 12 3l3.5 6z"/>',
        sparkles: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/><path d="M19 16l.8 2 2 .8-2 .8-.8 2-.8-2-2-.8 2-.8z"/>',
        search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
        home: '<path d="M3 10.5 12 3l9 7.5M5 9.5V20a1 1 0 0 0 1 1h4v-6h4v6h4a1 1 0 0 0 1-1V9.5"/>',
        bookmark: '<path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
        clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
        folder: '<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
        music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
        trash: '<path d="M3 6h18M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2M6 6l1 14a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1l1-14"/>',
        edit: '<path d="M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
        alert: '<path d="M10.3 3.9 1.8 18.2A2 2 0 0 0 3.5 21h17a2 2 0 0 0 1.7-2.8L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4M12 17h.01"/>',
        check: '<polyline points="20 6 9 17 4 12"/>',
        x: '<path d="M18 6 6 18M6 6l12 12"/>',
        plus: '<path d="M12 5v14M5 12h14"/>',
        reset: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
        sync: '<path d="M21 12a9 9 0 0 0-15.5-6.3L3 8M3 3v5h5M3 12a9 9 0 0 0 15.5 6.3L21 16M21 21v-5h-5"/>',
        send: '<path d="m22 2-7 20-4-9-9-4 20-7z"/><path d="M22 2 11 13"/>',
        share: '<circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/><path d="m8.6 13.5 6.8 4M15.4 6.5l-6.8 4"/>',
        chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
        users: '<circle cx="9" cy="8" r="3.5"/><path d="M2.5 20a6.5 6.5 0 0 1 13 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16.5 14a5 5 0 0 1 5 6"/>',
        bot: '<rect x="3" y="8" width="18" height="12" rx="3"/><path d="M12 8V4M9 4h6M9 14h.01M15 14h.01"/>',
        settings: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33h.01a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82v.01a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
        sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M2 14h4M10 8h4M18 16h4"/>',
        lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
        unlock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 7.7-1.5"/>',
        key: '<circle cx="7.5" cy="15.5" r="4.5"/><path d="m11 12 9-9M17 6l3 3M14.5 8.5l2 2"/>',
        shield: '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/>',
        user: '<circle cx="12" cy="8" r="4"/><path d="M4 20a8 8 0 0 1 16 0"/>',
        crown: '<path d="m3 18 1.5-10 4.5 4 3-6 3 6 4.5-4L21 18H3z"/>',
        logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9"/>',
        eye: '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
        eye_off: '<path d="M17.9 17.9A10.6 10.6 0 0 1 12 18c-6.5 0-10-6-10-6a18.5 18.5 0 0 1 5.1-5.2M9.9 4.2A10.7 10.7 0 0 1 12 4c6.5 0 10 6 10 6a18.5 18.5 0 0 1-2.2 3.1M2 2l20 20"/>',
        globe: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
        link: '<path d="M10 13a5 5 0 0 0 7.1 0l2.8-2.8a5 5 0 0 0-7.1-7.1L11.2 4.7"/><path d="M14 11a5 5 0 0 0-7.1 0L4.1 13.8a5 5 0 0 0 7.1 7.1l1.6-1.6"/>',
        unlink: '<path d="m18.8 12.2 1.1-1.1a5 5 0 0 0-7.1-7.1l-1.1 1.1M5.2 11.8l-1.1 1.1a5 5 0 0 0 7.1 7.1l1.1-1.1M2 2l20 20"/>',
        file: '<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
        box: '<path d="M21 8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4a2 2 0 0 0 1-1.7z"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12"/>',
        target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none"/>',
        pin: '<path d="M12 21s6-5.2 6-10a6 6 0 1 0-12 0c0 4.8 6 10 6 10z"/><circle cx="12" cy="11" r="2"/>',
        layers: '<path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/>',
        building: '<rect x="4" y="3" width="16" height="18" rx="1.5"/><path d="M9 7h1M14 7h1M9 11h1M14 11h1M9 15h1M14 15h1M9 21v-3h6v3"/>',
        bolt: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
        menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
        dice: '<rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="8.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none"/><circle cx="8.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="15.5" cy="15.5" r="1.2" fill="currentColor" stroke="none"/>',
        phone: '<rect x="6" y="2" width="12" height="20" rx="2.5"/><path d="M11 18h2"/>',
        monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
        copy: '<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
        arrow_left: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
        chevron_right: '<path d="m9 18 6-6-6-6"/>',
        info: '<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
        mute: '<polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="m22 9-6 6M16 9l6 6"/>',
        save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
        image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="m21 15-5-5L5 20"/>',
        hash: '<path d="M4 9h16M4 15h16M10 3 8 21M16 3l-2 18"/>',
        radio_on: '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5" fill="currentColor" stroke="none"/>',
        radio_off: '<circle cx="12" cy="12" r="8"/>',
        dot: '<circle cx="12" cy="12" r="4.5" fill="currentColor" stroke="none"/>',
        play: '<polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none"/>'
      };

      function uiIcoClient(name, extraCls) {
        const inner = UI_SVG_PATHS_CLIENT[name] || UI_SVG_PATHS_CLIENT.info;
        return wrapUiSvgClient(inner, extraCls || 'ui-ico-sm');
      }

      const GENRE_SVG_PATHS_CLIENT = {
        "action": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "action & adventure": '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
        "abenteuer": '<circle cx="12" cy="12" r="9"/><polygon points="16.2 7.8 14.1 14.1 7.8 16.2 9.9 9.9 16.2 7.8"/>',
        "animation": '<path d="M12 3l1.9 4.6L18.5 9.5l-4.6 1.9L12 16l-1.9-4.6L5.5 9.5l4.6-1.9z"/><path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9z"/>',
        "dokumentation": '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3z"/>',
        "dokumentarfilm": '<rect x="2" y="6" width="14" height="12" rx="2"/><path d="m16 10 6-3v10l-6-3z"/>',
        "drama": '<path d="M4 5h16v7a8 8 0 0 1-16 0V5z"/><path d="M9 10h.01M15 10h.01M9 15c1.5-1.2 4.5-1.2 6 0"/>',
        "familie": '<circle cx="9" cy="8" r="3"/><path d="M3 20a6 6 0 0 1 12 0"/><circle cx="17" cy="9" r="2.5"/><path d="M16 14a5 5 0 0 1 5 6"/>',
        "kids": '<polygon points="12 2 15 8.5 22 9.3 17 14 18.3 21 12 17.6 5.7 21 7 14 2 9.3 9 8.5 12 2"/>',
        "fantasy": '<path d="m3 21 10-10"/><path d="M15 4v3M15 11v3M10 9h3M17 9h3"/>',
        "sci-fi & fantasy": '<circle cx="12" cy="12" r="4.5"/><ellipse cx="12" cy="12" rx="10" ry="3.8" transform="rotate(-24 12 12)"/>',
        "historie": '<path d="M3 21h18M4 18h16M6 18V9M10 18V9M14 18V9M18 18V9M3 9l9-6 9 6H3z"/>',
        "horror": '<path d="M12 3a7 7 0 0 0-7 7v9l2.5-2 2.2 2 2.3-2 2.3 2 2.2-2 2.5 2v-9a7 7 0 0 0-7-7z"/><circle cx="9.5" cy="10.5" r="1" fill="currentColor" stroke="none"/><circle cx="14.5" cy="10.5" r="1" fill="currentColor" stroke="none"/>',
        "komödie": '<circle cx="12" cy="12" r="9"/><path d="M9 9.5h.01M15 9.5h.01M8.5 14c1 2 6 2 7 0"/>',
        "kriegsfilm": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M12 8v8M8 12h8"/>',
        "war & politics": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M12 8v8M8 12h8"/>',
        "krimi": '<circle cx="11" cy="11" r="6"/><path d="m20 20-4.2-4.2M11 8v3l2 1.5"/>',
        "liebesfilm": '<path d="M12 21s-7-4.5-9-9a5.2 5.2 0 0 1 9-3.5A5.2 5.2 0 0 1 21 12c-2 4.5-9 9-9 9z"/>',
        "musik": '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
        "mystery": '<path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.5"/>',
        "sci-fi": '<path d="M4.5 16.5c-1.5 1.3-2 4.5-2 4.5s3.2-.5 4.5-2c.7-.8.7-2 0-2.6-.7-.7-1.8-.6-2.5.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.8 12.8 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/>',
        "science fiction": '<path d="M4.5 16.5c-1.5 1.3-2 4.5-2 4.5s3.2-.5 4.5-2c.7-.8.7-2 0-2.6-.7-.7-1.8-.6-2.5.1z"/><path d="M12 15l-3-3a22 22 0 0 1 2-3.9A12.8 12.8 0 0 1 22 2c0 2.7-.8 7.5-6 11a22 22 0 0 1-4 2z"/>',
        "thriller": '<path d="M2 12h4l2.5-6 4 12 2.5-6H22"/>',
        "western": '<polygon points="12 2 14.4 8.2 21 8.8 16 13.2 17.5 19.8 12 16.3 6.5 19.8 8 13.2 3 8.8 9.6 8.2 12 2"/><circle cx="12" cy="12" r="2"/>',
        "news": '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 8h6M7 12h10M7 16h10"/>',
        "reality": '<circle cx="12" cy="12" r="2"/><path d="M8.5 8.5a5 5 0 0 0 0 7M15.5 8.5a5 5 0 0 1 0 7M5.5 5.5a9 9 0 0 0 0 13M18.5 5.5a9 9 0 0 1 0 13"/>',
        "soap": '<circle cx="9.5" cy="12" r="5"/><circle cx="14.5" cy="12" r="5"/>',
        "talk": '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 10a7 7 0 0 0 14 0M12 17v4M8 21h8"/>'
      };

      const PLATFORM_SVG_PATHS_CLIENT = {
        "netflix": '<path d="M6 20V4h3.2l5.6 10.5V4H18v16h-3.2L9.2 9.5V20H6z" fill="currentColor" stroke="none"/>',
        "disneyplus": '<path d="M3 10.5C6.5 5 14 4.5 19.5 8"/><path d="M5 18v-7h3.5a3.5 3.5 0 0 1 0 7H5z"/><path d="M17.5 11.5v5M15 14h5"/>',
        "prime": '<path d="M4 15.5c4.5 3 11.5 3 16 0"/><path d="m17 14 3.2 1.1-1.1 3.2"/><polygon points="9.5 6 15.5 9.5 9.5 13 9.5 6"/>',
        "appletv": '<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M12 9v6M9 12h6"/>',
        "wow": '<path d="M2.5 8.5 5.5 16.5 8.5 10.5 11.5 16.5 14.5 8.5"/><circle cx="18.5" cy="12.5" r="3"/>',
        "paramountplus": '<path d="M3 19 10.5 7l4 6.5 2.5-3.5L21 19H3z"/><circle cx="12" cy="4" r="1" fill="currentColor" stroke="none"/><circle cx="7" cy="6" r="0.9" fill="currentColor" stroke="none"/><circle cx="17" cy="6" r="0.9" fill="currentColor" stroke="none"/>',
        "crunchyroll": '<circle cx="12" cy="12" r="9"/><circle cx="13.5" cy="12" r="4.5"/><circle cx="15" cy="10.5" r="1.4" fill="currentColor" stroke="none"/>',
        "rtlplus": '<rect x="2.5" y="7" width="4.5" height="10" rx="1"/><rect x="9" y="7" width="4.5" height="10" rx="1"/><path d="M18.5 9v6M15.5 12h6"/>',
        "joyn": '<path d="M15 5v10a4 4 0 0 1-8 0v-1"/><circle cx="15" cy="5" r="1.3" fill="currentColor" stroke="none"/>',
        "magentatv": '<path d="M6 5h12M12 5v14"/><circle cx="6.5" cy="13" r="1.2" fill="currentColor" stroke="none"/><circle cx="17.5" cy="13" r="1.2" fill="currentColor" stroke="none"/>',
        "ard_zdf": '<circle cx="12" cy="12" r="9"/><path d="M10.5 9 13 7.5v9M10.5 16.5h5"/>',
        "mubi": '<circle cx="7" cy="7" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="7" r="1.7" fill="currentColor" stroke="none"/><circle cx="7" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="17" cy="12" r="1.7" fill="currentColor" stroke="none"/><circle cx="7" cy="17" r="1.7" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1.7" fill="currentColor" stroke="none"/>',
        "vip": '<circle cx="12" cy="12" r="9"/><path d="m10 8.5 6 3.5-6 3.5z" fill="currentColor" stroke="none"/>'
      };

      const STUDIO_SVG_PATHS_CLIENT = {
        "marvel": '<path d="M12 2 4 5v6c0 5 3.4 9.7 8 11 4.6-1.3 8-6 8-11V5l-8-3z"/><path d="M9 12h6M12 9v6"/>',
        "disney": '<path d="M4 20h16M6 20V11l2-2 2 2v9M14 20V11l2-2 2 2v9M10 20V8l2-4 2 4v12"/>',
        "pixar": '<path d="M8 20h8M12 20v-4l-4-5 5-4 4 3-3 3"/>',
        "warner": '<path d="M5 4h14v9c0 4-3 6.5-7 8-4-1.5-7-4-7-8V4z"/><path d="M8 9l1.5 5L12 10l2.5 4L16 9"/>',
        "dc": '<circle cx="12" cy="12" r="9"/><path d="M7.5 9h2a3 3 0 0 1 0 6h-2V9zM16.5 9.8a3 3 0 1 0 0 4.4"/>',
        "universal": '<circle cx="12" cy="12" r="8"/><path d="M4 12h16M12 4a12 12 0 0 1 0 16M12 4a12 12 0 0 0 0 16"/>',
        "paramount": '<path d="M3 19 12 5l9 14H3z"/><path d="M8.5 14 12 10l3.5 4"/>',
        "sony": '<path d="M12 3v4M9 7h6l-1 4h-4L9 7zM10 11v9h4v-9M8 20h8"/>',
        "fox": '<path d="M4 20h16M7 20l4-14M17 20l-4-14M5 10l6-4M19 10l-6-4"/>',
        "a24": '<rect x="2.5" y="5" width="19" height="14" rx="2.5"/><text x="12" y="14.8" text-anchor="middle" font-size="8.2" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">A24</text>',
        "blumhouse": '<path d="M3 12 12 4l9 8"/><path d="M5 10.5V20h14v-9.5"/><path d="M10 20v-5h4v5"/>',
        "lionsgate": '<path d="M4 20V7l8-4 8 4v13"/><path d="M9 20v-7a3 3 0 0 1 6 0v7"/>',
        "dreamworks": '<path d="M18 14.5A7.5 7.5 0 1 1 9.5 6a6 6 0 0 0 8.5 8.5z"/><circle cx="17" cy="6" r="1.2" fill="currentColor" stroke="none"/>',
        "ghibli": '<path d="M12 21V11"/><path d="M12 13C7 13 5 9 5 5c4 0 7 2 7 8z"/><path d="M12 11c0-4 3-6 7-6 0 4-2 6-7 6z"/>',
        "lucasfilm": '<path d="m4 20 16-16M4 4l16 16M7 17l-2 2M17 17l2 2"/>',
        "mgm": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3.5"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2"/>'
      };

      const ERA_SVG_PATHS_CLIENT = {
        "pre_1990": '<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="7" r="1" fill="currentColor" stroke="none"/><circle cx="12" cy="17" r="1" fill="currentColor" stroke="none"/><circle cx="7" cy="12" r="1" fill="currentColor" stroke="none"/><circle cx="17" cy="12" r="1" fill="currentColor" stroke="none"/>',
        "1990_1999": '<rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="8" cy="12" r="2"/><circle cx="16" cy="12" r="2"/><path d="M10 12h4"/>',
        "2000_2009": '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.5"/>',
        "2010_2019": '<rect x="2" y="5" width="20" height="13" rx="2"/><path d="M8 21h8M12 18v3"/>',
        "2020_plus": '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8z"/>'
      };

      function getGenreIconSvgClient(name, extraCls) {
        const key = String(name || "").trim().toLowerCase();
        const inner = GENRE_SVG_PATHS_CLIENT[key] || '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function getPlatformIconSvgClient(pid, extraCls) {
        const key = (typeof normalizePlatformIdClient === "function" ? normalizePlatformIdClient(pid) : String(pid || "").trim().toLowerCase());
        const inner = PLATFORM_SVG_PATHS_CLIENT[key] || '<rect x="2" y="7" width="20" height="14" rx="2"/><path d="M17 2l-5 5-5-5"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function getStudioIconSvgClient(sid, extraCls) {
        const key = String(sid || "").trim().toLowerCase();
        let inner = STUDIO_SVG_PATHS_CLIENT[key];
        if (!inner && key) {
          const matchedOpt = (STUDIO_OPTIONS_CLIENT || []).find((st) => {
            const stId = String(st && st.id || "").toLowerCase();
            const stLbl = String(st && st.label || "").toLowerCase();
            if (stId === key || stLbl === key || (stLbl && key.includes(stLbl))) return true;
            const terms = Array.isArray(st && st.match) ? st.match : (Array.isArray(st && st.keywords) ? st.keywords : []);
            return terms.some((t) => t && key.includes(String(t).toLowerCase()));
          });
          if (matchedOpt && STUDIO_SVG_PATHS_CLIENT[String(matchedOpt.id || "").toLowerCase()]) {
            inner = STUDIO_SVG_PATHS_CLIENT[String(matchedOpt.id || "").toLowerCase()];
          } else {
            const directSub = Object.keys(STUDIO_SVG_PATHS_CLIENT).find((k) => k.length > 2 && key.includes(k));
            if (directSub) inner = STUDIO_SVG_PATHS_CLIENT[directSub];
          }
        }
        return wrapUiSvgClient(
          inner || '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M7 12h10"/>',
          extraCls
        );
      }

      function getEraIconSvgClient(eid, extraCls) {
        const key = String(eid || "").trim().toLowerCase();
        const inner = ERA_SVG_PATHS_CLIENT[key] || '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>';
        return wrapUiSvgClient(inner, extraCls);
      }

      function formatFskDisplayLabelClient(fskLabel) {
        const raw = String(fskLabel || "").trim();
        if (!raw || /keine angabe|unbekannt|ungeprüft|k\\.\\s*a\\.|\\?/i.test(raw)) {
          return "FSK ?";
        }
        return raw;
      }
      window.formatFskDisplayLabelClient = formatFskDisplayLabelClient;

      function getFskIconSvgClient(fskLabel, extraCls) {
        const raw = String(fskLabel || "").trim();
        if (raw.toLowerCase() === "unreleased") {
          return wrapUiSvgClient('<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18M12 14v3l2 1"/>', extraCls);
        }
        const m = raw.match(/\\d+/);
        const badgeTxt = m ? m[0] : "?";
        const fSize = badgeTxt.length > 1 ? "9.5" : "11";
        return wrapUiSvgClient(
          '<rect x="2.5" y="2.5" width="19" height="19" rx="4.5"/><text x="12" y="15.4" text-anchor="middle" font-size="' + fSize + '" font-weight="800" fill="currentColor" stroke="none" font-family="system-ui,sans-serif">' + badgeTxt + '</text>',
          extraCls
        );
      }

      function getWorldIconSvgClient(kind, idOrName, extraCls) {
        const s = String(idOrName || "").toLowerCase();
        const cls = extraCls || 'ui-ico';
        if (s.includes("weihnacht") || s.includes("christmas") || s.includes("santa") || s.includes("kevin")) {
          return wrapUiSvgClient('<path d="M12 2v20M4.93 6.93l14.14 10.14M19.07 6.93 4.93 17.07M12 2l2 3M12 2l-2 3M12 22l2-3M12 22l-2-3"/>', cls);
        }
        if (s.includes("parodi") || s.includes("spoof") || s.includes("scary movie") || s.includes("austin powers") || s.includes("johnny english")) {
          return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M8.5 9.5h.01M15.5 9.5h.01M8 14c1.1 1.7 2.5 2.5 4 2.5s2.9-.8 4-2.5"/>', cls);
        }
        if (s.includes("halloween") || s.includes("grusel") || s.includes("conjuring") || s.includes("horror") || s.includes("monster")) {
          return getGenreIconSvgClient("horror", cls);
        }
        if (kind === "collection") {
          return wrapUiSvgClient('<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M7 4v16M17 4v16M3 8h4M3 16h4M17 8h4M17 16h4M7 12h10"/>', cls);
        }
        if (s.includes("mcu") || s.includes("marvel") || s.includes("spider")) return getStudioIconSvgClient("marvel", cls);
        if (s.includes("dc")) return getStudioIconSvgClient("dc", cls);
        if (s.includes("star") || s.includes("trek")) return getStudioIconSvgClient("lucasfilm", cls);
        if (s.includes("ghibli")) return getStudioIconSvgClient("ghibli", cls);
        if (s.includes("pixar")) return getStudioIconSvgClient("pixar", cls);
        if (s.includes("disney") || s.includes("minions") || s.includes("shrek")) return getStudioIconSvgClient("disney", cls);
        if (s.includes("timetravel") || s.includes("zeitreise")) return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2M3 12h2M19 12h2"/>', cls);
        if (s.includes("space") || s.includes("weltraum")) return wrapUiSvgClient('<circle cx="12" cy="12" r="5"/><path d="M2 12c2.5-4.5 17.5-4.5 20 0M12 2v2M12 20v2"/>', cls);
        if (s.includes("mindbend") || s.includes("mindfuck")) return wrapUiSvgClient('<circle cx="12" cy="12" r="9"/><path d="M12 8a4 4 0 1 1-4 4 2 2 0 1 1 2-2"/>', cls);
        if (s.includes("heist") || s.includes("raub")) return wrapUiSvgClient('<rect x="3" y="6" width="18" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M7 12h.01M17 12h.01"/>', cls);
        if (s.includes("dystop") || s.includes("postapok")) return wrapUiSvgClient('<path d="M3 20h18M5 20V9l4-3v14M11 20V5l5 2v13M18 20v-7l2-1v8"/>', cls);
        if (s.includes("zombie") || s.includes("untot")) return wrapUiSvgClient('<circle cx="12" cy="10" r="6"/><path d="M9 16v3a1 1 0 0 0 1 1h4a1 1 0 0 0 1-1v-3M9.5 10h.01M14.5 10h.01"/>', cls);
        if (s.includes("anime")) return wrapUiSvgClient('<path d="m12 3 2.2 5.4L20 9.2l-4.4 3.8 1.4 5.7L12 15.6 7 18.7l1.4-5.7L4 9.2l5.8-.8L12 3z"/>', cls);
        if (s.includes("mystery") || s.includes("whodunit") || s.includes("detektiv") || s.includes("knives")) return wrapUiSvgClient('<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>', cls);
        if (s.includes("truestory") || s.includes("biopic") || s.includes("wahre")) return wrapUiSvgClient('<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>', cls);
        if (s.includes("disaster") || s.includes("katastroph")) return wrapUiSvgClient('<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>', cls);
        if (s.includes("deutsch")) return wrapUiSvgClient('<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 10h18M3 14h18"/>', cls);
        if (s.includes("bond") || s.includes("007")) return wrapUiSvgClient('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>', cls);
        if (s.includes("toystory") || s.includes("madagascar")) return getStudioIconSvgClient("pixar", cls);
        if (s.includes("quietplace") || s.includes("unbreakable")) return getGenreIconSvgClient("thriller", cls);
        if (s.includes("lotr") || s.includes("ring") || s.includes("harry") || s.includes("wizarding") || s.includes("middleearth")) return getGenreIconSvgClient("fantasy", cls);
        return wrapUiSvgClient('<path d="m12 2 9 5-9 5-9-5 9-5zM3 12l9 5 9-5M3 17l9 5 9-5"/>', cls);
      }

      function normalizeCompareString(str) {
        if (window.TelePortCatalog && typeof window.TelePortCatalog.searchLocalCatalog === "function" && typeof String.prototype.normalize === "function") {
          return String(str || "")
            .normalize("NFKD")
            .replace(/[\\u0300-\\u036f]/g, "")
            .toLowerCase()
            .replace(/ß/g, "ss")
            .replace(/&/g, " and ")
            .replace(/[^a-z0-9\\s]/g, " ")
            .replace(/\\s+/g, " ")
            .trim();
        }
        return String(str || "")
          .toLowerCase()
          .replace(/ä/g, "ae")
          .replace(/ö/g, "oe")
          .replace(/ü/g, "ue")
          .replace(/ß/g, "ss")
          .replace(/&/g, " and ")
          .replace(/[^a-z0-9\\s]/g, " ")
          .replace(/\\s+/g, " ")
          .trim();
      }
      window.normalizeCompareString = normalizeCompareString;

      function openExternalUrlSafe(url) {
        const cleanUrl = String(url || "").trim();
        if (!cleanUrl) return false;
        let parsed = null;
        try {
          parsed = new URL(cleanUrl);
        } catch (_urlErr) {
          return false;
        }
        if (!parsed || (parsed.protocol !== "https:" && parsed.protocol !== "http:")) {
          return false;
        }
        const safeHref = parsed.href;
        if (window.TelePortNative && typeof window.TelePortNative.openExternalUrl === "function") {
          try { window.TelePortNative.openExternalUrl(safeHref); return true; } catch (_e) {}
        }
        if (
          typeof isRealTelegramMiniAppClient === "function" &&
          isRealTelegramMiniAppClient() &&
          window.Telegram &&
          window.Telegram.WebApp &&
          typeof window.Telegram.WebApp.openLink === "function"
        ) {
          try { window.Telegram.WebApp.openLink(safeHref); return true; } catch (_e) {}
        }
        try { window.open(safeHref, "_blank", "noopener,noreferrer"); return true; } catch (_e) {}
        return false;
      }
      window.openExternalUrlSafe = openExternalUrlSafe;

      function buildYoutubeTrailerSearchUrlClient(title, year) {
        const rawYear = String(year || "").trim();
        const yearMatch = rawYear && rawYear !== "K.A." ? rawYear.match(/(?:19|20)\\d{2}/) : null;
        const cleanYear = yearMatch ? yearMatch[0] : "";
        let cleanTitle = String(title || "").replace(/\\s+/g, " ").trim();
        if (cleanYear && cleanTitle) {
          const dupYearRe = new RegExp("(?:\\\\s*\\\\(" + cleanYear + "\\\\)|\\\\s+" + cleanYear + ")$");
          cleanTitle = cleanTitle.replace(dupYearRe, "").trim();
        }
        const parts = [];
        if (cleanTitle) parts.push(cleanTitle);
        if (cleanYear) parts.push(cleanYear);
        parts.push("Trailer Deutsch");
        const query = parts.join(" ").trim() || "Film Trailer Deutsch";
        return "https://www.youtube.com/results?search_query=" + encodeURIComponent(query);
      }
      window.buildYoutubeTrailerSearchUrlClient = buildYoutubeTrailerSearchUrlClient;

      function openYoutubeTrailerSearchFallbackClient(title, year) {
        const ytSearchUrl = buildYoutubeTrailerSearchUrlClient(title, year);
        openExternalUrlSafe(ytSearchUrl);
        if (typeof showHudToast === "function") {
          const isNativeAndroid = Boolean(window.TelePortNative && typeof window.TelePortNative.openExternalUrl === "function");
          showHudToast(isNativeAndroid ? "🔎 Öffne Trailer-Suche in YouTube / SmartTube…" : "🔎 Öffne Trailer-Suche auf YouTube…");
        }
        return ytSearchUrl;
      }
      window.openYoutubeTrailerSearchFallbackClient = openYoutubeTrailerSearchFallbackClient;

      function buildBestTelegramDeepLinkClient(openUrl, opts) {
        const o = opts && typeof opts === "object" ? opts : {};
        const targetMode = String(o.targetMode || "dm").trim().toLowerCase();
        const rawOpen = String(openUrl || "").trim();
        const botUser = String(o.botUsername || (state && state.botUsername) || "").replace(/^@/, "").trim();
        const rawGroupId = String(o.targetGroupChatId || "").trim();
        const rawTopicId = String(o.targetTopicId || "").trim();

        let webUrl = "";
        if (/^https?:\\/\\/t\\.me\\//i.test(rawOpen)) {
          webUrl = rawOpen;
        } else if (targetMode === "group" && /^-100\\d+$/.test(rawGroupId)) {
          const internalCh = rawGroupId.slice(4);
          webUrl = "https://t.me/c/" + internalCh + (/^\\d+$/.test(rawTopicId) ? ("/" + rawTopicId) : "");
        } else if (botUser && /^[A-Za-z0-9_]{3,64}$/.test(botUser)) {
          webUrl = "https://t.me/" + botUser;
        }

        let nativeTgUrl = "";
        if (webUrl) {
          const privMatch = webUrl.match(/^https?:\\/\\/t\\.me\\/c\\/(\\d+)(?:\\/(\\d+))?(?:\\/(\\d+))?/i);
          if (privMatch) {
            const chId = privMatch[1];
            const second = privMatch[2] || "";
            const third = privMatch[3] || "";
            if (second && third) {
              nativeTgUrl = "tg://privatepost?channel=" + chId + "&post=" + third + "&thread=" + second;
            } else if (second) {
              nativeTgUrl = "tg://privatepost?channel=" + chId + "&post=" + second;
            } else {
              nativeTgUrl = "tg://privatepost?channel=" + chId;
            }
          } else {
            const userMatch = webUrl.match(/^https?:\\/\\/t\\.me\\/([A-Za-z0-9_]{3,64})(?:\\/(\\d+))?(?:\\?start=([^&#]+))?/i);
            if (userMatch) {
              const domain = userMatch[1];
              const post = userMatch[2] || "";
              const startParam = userMatch[3] || "";
              nativeTgUrl = "tg://resolve?domain=" + encodeURIComponent(domain)
                + (post ? ("&post=" + encodeURIComponent(post)) : "")
                + (startParam ? ("&start=" + startParam) : "");
            }
          }
        }
        return { webUrl, nativeTgUrl, botUsername: botUser };
      }
      window.buildBestTelegramDeepLinkClient = buildBestTelegramDeepLinkClient;

      function openStreamingProviderUrlClient(rawUrl, providerName, isPaidOnly) {
        const cleanUrl = String(rawUrl || "").trim();
        if (!cleanUrl) return false;
        if (isPaidOnly && typeof showHudToast === "function") {
          showHudToast("💰 Hinweis: Bei " + String(providerName || "diesem Anbieter") + " aktuell nur zum Leihen/Kaufen (nicht im Flatrate-Abo).", { durationMs: 4200 });
        }
        return openExternalUrlSafe(cleanUrl);
      }
      window.openStreamingProviderUrlClient = openStreamingProviderUrlClient;

      function openInBot(startPayload) {
        const botName = (state && state.botUsername) ? state.botUsername : "";
        const cleanPayload = String(startPayload || "").trim();
        const url = botName
          ? ("https://t.me/" + botName + (cleanPayload ? ("?start=" + encodeURIComponent(cleanPayload)) : ""))
          : ("https://t.me/");
        if (isRealTelegramMiniAppClient() && tg && typeof tg.openTelegramLink === "function" && botName) {
          try { tg.openTelegramLink(url); return; } catch (e) {}
        }
        openExternalUrlSafe(url);
      }

      function openCurrentViewInBot() {
        const modalEl = document.getElementById("modalRoot");
        if (modalEl && modalEl.firstElementChild && state.activeDetails && state.activeDetails.id) {
          const tc = state.activeDetails.typeCode || state.type || "m";
          openInBot(tc + "_" + state.activeDetails.id);
          return;
        }
        if (state.currentView === "person" && state.currentPersonId) {
          openInBot("pcr_" + state.currentPersonId + "_1");
          return;
        }
        if (state.currentView === "collection" && state.currentCollectionId) {
          openInBot("bcol_" + state.currentCollectionId);
          return;
        }
        if (state.currentView === "universe" && state.currentUniverseId) {
          openInBot("buni_" + state.currentUniverseId);
          return;
        }
        if (state.currentView === "franchises") {
          openInBot(state.franchiseTab === "universes" ? "discover_universes" : "discover_collections");
          return;
        }
        if (state.currentView === "wishlist") {
          if (state.wlFolder && state.wlFolder !== "root") {
            openInBot("wlo_" + state.wlFolder);
          } else {
            openInBot("wishlist");
          }
          return;
        }
        if (state.currentView === "settings") {
          openInBot("settings");
          return;
        }
        if (state.currentView === "admin") {
          openInBot("admin");
          return;
        }
        if (state.isSearchMode && state.searchQuery) {
          openInBot("search_" + state.searchQuery.slice(0, 36));
          return;
        }
        openInBot(state.type === "s" ? "discover_series" : "discover_movies");
      }

      let shareActionInFlight = false;

      async function shareItemFromTma(typeCode, id) {
        if (shareActionInFlight) return;
        const d = state.activeDetails;
        const botName = state.botUsername || "";
        const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
        const inRealTg = isRealTelegramMiniAppClient();
        if (inRealTg && liveTg && typeof liveTg.shareMessage === "function" && state && state.isAuthenticated) {
          shareActionInFlight = true;
          setBusyState(true, "📤 Bereite 1-Klick-Empfehlung vor...");
          try {
            const prep = await apiFetchJson(API_BASE + "/prepare-share", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ typeCode, id })
            });
            if (prep && prep.ok && prep.preparedMessageId) {
              setBusyState(false);
              liveTg.shareMessage(prep.preparedMessageId, function(sent) {
                if (sent && typeof showHudToast === "function") {
                  showHudToast("✅ Empfehlung erfolgreich geteilt!");
                }
              });
              return;
            }
          } catch (_e) {
          } finally {
            shareActionInFlight = false;
            setBusyState(false);
          }
        }
        const inlineQuery = "share_" + typeCode + "_" + id;
        if (inRealTg && liveTg && typeof liveTg.switchInlineQuery === "function") {
          try { liveTg.switchInlineQuery(inlineQuery, ["users", "groups", "channels"]); return; } catch (e) {}
        }
        const shareTargetUrl = (d && d.shareData && d.shareData.targetTitleUrl)
          ? d.shareData.targetTitleUrl
          : (botName ? ("https://t.me/" + botName + "?start=" + typeCode + "_" + id) : window.location.href);
        const sharePlain = (d && d.shareData && d.shareData.plainShareText)
          ? d.shareData.plainShareText
          : ("🎬 " + (d?.title || "Empfehlung") + " – Im Film & Serien Bot öffnen!");
        const tgShareUrl = "https://t.me/share/url?url=" + encodeURIComponent(shareTargetUrl) + "&text=" + encodeURIComponent(sharePlain);
        if (inRealTg && liveTg && typeof liveTg.openTelegramLink === "function") {
          try { liveTg.openTelegramLink(tgShareUrl); return; } catch (e) {}
        }
        openExternalUrlSafe(tgShareUrl);
      }

      function shareItemToStoryFromTma(typeCode, id) {
        const liveTg = (window.Telegram && window.Telegram.WebApp) ? window.Telegram.WebApp : tg;
        if (!liveTg || typeof liveTg.shareToStory !== "function") {
          showHudToast("ℹ️ Story-Teilen ist nur in der offiziellen Telegram-App verfügbar.");
          return;
        }
        const d = state.activeDetails || {};
        const posterUrl = resolvePosterUrlClient(d.poster_path, "w780", d.external_poster_url || "");
        if (!posterUrl) {
          showHudToast("⚠️ Kein Cover-Bild für die Story verfügbar.");
          return;
        }
        const title = String(d.title || "Empfehlung").trim();
        const year = d.releaseDate && d.releaseDate !== "Keine Angabe" ? String(d.releaseDate).split("-")[0] : "";
        const rating = d.vote_average ? ("⭐ " + (Math.round(Number(d.vote_average) * 10) / 10) + "/10") : "";
        const storyText = ("🎬 " + title + (year ? " (" + year + ")" : "") + (rating ? " · " + rating : "")).slice(0, 200);
        const botName = state.botUsername || "";
        const deepLink = (d.shareData && d.shareData.tmaDeepLink)
          || (botName ? ("https://t.me/" + botName + "?startapp=" + typeCode + "_" + id) : "");
        const storyOpts = { text: storyText };
        if (deepLink) {
          storyOpts.widget_link = { url: deepLink, name: "🎬 In TelePort öffnen" };
        }
        try {
          liveTg.shareToStory(posterUrl, storyOpts);
        } catch (_e) {
          showHudToast("⚠️ Story-Editor konnte nicht geöffnet werden.");
        }
      }

      async function sendSharePostToBotChat(typeCode, id) {
        if (shareActionInFlight) return;
        const isOfflineShare = Boolean(
          (typeof isLocalZeroWorkerEnvironment === "function" && isLocalZeroWorkerEnvironment()) ||
          (window.TelePortCatalog && typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" && window.TelePortCatalog.isLocalZeroWorkerEnvironment()) ||
          window._tpLastWorkerOffline
        );
        if (isOfflineShare) {
          openInBot("sh_" + typeCode + "_" + id);
          return;
        }
        shareActionInFlight = true;
        setBusyState(true, "📤 Sende einheitlichen Teilen-Post in deinen Bot-Chat...");
        try {
          const r = await apiFetchJson(API_BASE + "/share-in-bot", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ typeCode, id })
          });
          if (r && r.ok) {
            showHudToast("✅ Einheitlicher Teilen-Post in deinen Bot-Chat gesendet!");
          } else {
            openInBot("sh_" + typeCode + "_" + id);
          }
        } catch (e) {
          openInBot("sh_" + typeCode + "_" + id);
        } finally {
          shareActionInFlight = false;
          setBusyState(false);
        }
      }

      function shareCollectionOrUniverseFromTma(kind, id, titleText) {
        const botName = state.botUsername || "";
        const inRealTg = isRealTelegramMiniAppClient();
        const inlineQuery = kind === "col" ? ("share_col_" + id) : ("share_uni_" + id);
        if (inRealTg && tg && typeof tg.switchInlineQuery === "function") {
          try { tg.switchInlineQuery(inlineQuery, ["users", "groups", "channels"]); return; } catch (e) {}
        }
        const deepParam = kind === "col" ? ("bcol_" + id) : ("buni_" + id);
        const targetUrl = botName ? ("https://t.me/" + botName + "?start=" + deepParam) : window.location.href;
        const text = (kind === "col" ? "🍿 Filmreihe: " : "🌌 Filmuniversum: ") + (titleText || id) + "\\n👉 Im Film & Serien Bot öffnen: " + targetUrl;
        const shareUrl = "https://t.me/share/url?url=" + encodeURIComponent(targetUrl) + "&text=" + encodeURIComponent(text);
        if (inRealTg && tg && typeof tg.openTelegramLink === "function") {
          try { tg.openTelegramLink(shareUrl); return; } catch (e) {}
        }
        openExternalUrlSafe(shareUrl);
      }

      function shareCollectionOrUniverseFromBtn(btn) {
        if (!btn) return;
        const kind = btn.getAttribute("data-kind") || "col";
        const id = btn.getAttribute("data-id") || "";
        const title = btn.getAttribute("data-title") || "";
        shareCollectionOrUniverseFromTma(kind, id, title);
      }

      function updateSyncBadge() {
        const b = document.getElementById("syncBadge");
        const admBtn = document.getElementById("adminHeaderBtn");
        if (b) {
          b.style.color = "";
          b.style.borderColor = "";
          if (state && state.isAuthenticated && state.authUser) {
            const u = state.authUser;
            const label = u.customUsername || (u.tgUsername ? "@" + u.tgUsername : (u.telegramId ? ("ID " + u.telegramId) : (u.firstName || "Browser-Konto")));
            b.classList.add("btn", "sidebar-account-btn", "is-auth");
            b.classList.remove("is-guest");
            const leftChildren = [tpUiIcoNodeClient("dot", "ui-ico-xs"), String(label)];
            const isVipBadge = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));
            if (isVipBadge) {
              leftChildren.push(" ", tpUiIcoNodeClient("star", "ui-ico-xs"), "VIP");
            }
            if (u.isAdmin) {
              leftChildren.push(" ", tpUiIcoNodeClient("crown", "ui-ico-xs"));
            }
            b.replaceChildren(
              tpElClient("span", { "class": "ui-inline" }, leftChildren),
              tpElClient("span", { "class": "sidebar-account-cta ui-inline" }, [tpUiIcoNodeClient("lock", "ui-ico-xs"), "Konto öffnen"])
            );
            if (admBtn) admBtn.style.display = u.isAdmin ? "inline-flex" : "none";
          } else {
            b.classList.add("btn", "sidebar-account-btn", "is-guest");
            b.classList.remove("is-auth");
            b.replaceChildren(
              tpElClient("span", { "class": "ui-inline" }, [tpUiIcoNodeClient("user", "ui-ico-xs"), "Gast • Login"]),
              tpElClient("span", { "class": "sidebar-account-cta ui-inline" }, [tpUiIcoNodeClient("lock", "ui-ico-xs"), "Konto öffnen"])
            );
            if (admBtn) admBtn.style.display = "none";
          }
        }
        if (state && state.sidebarOpen && typeof renderFilterSidebarContent === "function") {
          renderFilterSidebarContent(false);
        }
        if (typeof window.onTelePortAuthChanged === "function") {
          try { window.onTelePortAuthChanged(); } catch (_e) {}
        }
        if (state && state.isAuthenticated && state.authUser && typeof refreshServerTgApiConfigStatusClient === "function") {
          const authU = state.authUser;
          const canFetchServerTgApi = Boolean(
            authU.isVip ||
            authU.isAdmin ||
            authU.isV1Session ||
            (typeof isCurrentUserVip === "function" && isCurrentUserVip()) ||
            (typeof hasLocalLiveAppKeyClient === "function" && hasLocalLiveAppKeyClient())
          );
          if (canFetchServerTgApi) {
            const cfgSt = window._tpServerTgApiConfigState || {};
            if (!cfgSt.fetched || cfgSt.auth_required) {
              try { refreshServerTgApiConfigStatusClient(true); } catch (_e) {}
            }
          }
        }
        if (typeof updateHeaderVipBadgeClient === "function") {
          try { updateHeaderVipBadgeClient(); } catch (_vb) {}
        }
        if (typeof refreshTeleportStatusAmpelBannerClient === "function") {
          try { refreshTeleportStatusAmpelBannerClient(); } catch (_e) {}
        }
        if (typeof window.updateHeaderProfileBadgeDomClient === "function") {
          try { window.updateHeaderProfileBadgeDomClient(); } catch (_e) {}
        }
      }

      // =========================================================================
      // 0b. STATUS-AMPEL (SERVER / TELEGRAM / KATALOG-SCHLÜSSEL) & 1-KLICK CACHE-RELOAD
      // =========================================================================
      function hasLocalLiveAppKeyClient() {
        try {
          if (window.TelePortKeyring) {
            if (typeof window.TelePortKeyring.hasLiveAppKey === "function" && window.TelePortKeyring.hasLiveAppKey()) {
              return true;
            }
            if (typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function" && window.TelePortKeyring.getAllLiveAppKeysMap().size > 0) {
              return true;
            }
          }
        } catch (_e) {}
        try {
          let ns = null;
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
            ns = window.TelePortCatalog.getNativeConnectionStatus();
          } else if (window.TelePortNative && typeof window.TelePortNative.getNativeAuthStatus === "function") {
            const raw = window.TelePortNative.getNativeAuthStatus();
            ns = typeof raw === "string" ? JSON.parse(raw) : raw;
          }
          if (ns && (ns.has_app_key || ns.has_k_cat || ns.has_k_app || ns.paired)) {
            return true;
          }
        } catch (_e) {}
        return false;
      }
      window.hasLocalLiveAppKeyClient = hasLocalLiveAppKeyClient;

      function getTeleportSystemStatusClient() {
        let nativeStatus = null;
        try {
          if (window.TelePortCatalog && typeof window.TelePortCatalog.getNativeConnectionStatus === "function") {
            nativeStatus = window.TelePortCatalog.getNativeConnectionStatus();
          } else if (window.TelePortNative && typeof window.TelePortNative.getNativeAuthStatus === "function") {
            const raw = window.TelePortNative.getNativeAuthStatus();
            nativeStatus = typeof raw === "string" ? JSON.parse(raw) : raw;
          }
        } catch (_e) {}

        let catalogItemsCount = 0;
        let catalogMovieCount = 0;
        let catalogSeriesCount = 0;
        try {
          const allRawItems = (window.TelePortCatalog && typeof window.TelePortCatalog.getAllCatalogItems === "function")
            ? window.TelePortCatalog.getAllCatalogItems()
            : ((window.TelePortCatalog && typeof window.TelePortCatalog.getAllLocalCatalogItems === "function")
                ? window.TelePortCatalog.getAllLocalCatalogItems()
                : []);
          if (Array.isArray(allRawItems)) {
            for (let i = 0; i < allRawItems.length; i++) {
              const entry = allRawItems[i];
              if (!entry || entry.is_deleted) continue;
              catalogItemsCount++;
              const mType = String(entry.media_type || (entry.meta && entry.meta.media_type) || "").toLowerCase();
              const mId = String(entry.media_id || "");
              if (mType === "tv" || mType === "s" || mType === "series" || mId.startsWith("tv_") || mId.startsWith("s_")) {
                catalogSeriesCount++;
              } else {
                catalogMovieCount++;
              }
            }
          }
        } catch (_e) {}
        const nativeCatalogCount = Number(nativeStatus?.catalog_count || nativeStatus?.cached_catalog_count || 0);
        if (nativeCatalogCount > catalogItemsCount) {
          catalogItemsCount = nativeCatalogCount;
        }

        const isLocalZeroWorker = Boolean(
          window.TelePortCatalog &&
          typeof window.TelePortCatalog.isLocalZeroWorkerEnvironment === "function" &&
          window.TelePortCatalog.isLocalZeroWorkerEnvironment()
        );
        const browserOnline = typeof navigator !== "undefined" ? (navigator.onLine !== false) : true;
        const serverOnline = Boolean(browserOnline && !isLocalZeroWorker && window._tpLastWorkerOffline !== true);

        const isNativeApk = Boolean(window.TelePortNative);
        const hasKeyringSession = Boolean(
          window.TelePortKeyring &&
          typeof window.TelePortKeyring.getSessionToken === "function" &&
          window.TelePortKeyring.getSessionToken()
        );
        const tdlibAuthorized = Boolean(nativeStatus && nativeStatus.tdlib_authorized);
        const tdlibNeedsApiCreds = Boolean(
          isNativeApk &&
          !tdlibAuthorized &&
          nativeStatus &&
          (nativeStatus.tdlib_state === "WaitingForApiCredentials" || nativeStatus.tg_api_source === "none")
        );
        const telegramConnected = isNativeApk
          ? Boolean(tdlibAuthorized || (nativeStatus && nativeStatus.paired))
          : Boolean(
              !isExplicitLogoutActiveClient() && (
                (state && state.isAuthenticated && state.authUser) ||
                tdlibAuthorized ||
                hasKeyringSession
              )
            );

        let webKeyMapSize = 0;
        try {
          if (window.TelePortKeyring && typeof window.TelePortKeyring.getAllLiveAppKeysMap === "function") {
            webKeyMapSize = Number(window.TelePortKeyring.getAllLiveAppKeysMap().size || 0);
          }
        } catch (_e) {}
        const nativeHasKey = Boolean(nativeStatus && (nativeStatus.has_app_key || nativeStatus.has_k_cat || nativeStatus.has_k_app || nativeStatus.paired));
        const hasLocalLiveAppKey = Boolean(nativeHasKey || webKeyMapSize > 0);
        const keyReady = hasLocalLiveAppKey;

        const loggedInAwaitingKey = Boolean(telegramConnected && !keyReady && !isNativeApk);

        const tgApiStatus = typeof getTgApiCredsStatusClient === "function"
          ? getTgApiCredsStatusClient()
          : { is_native: isNativeApk, fetched: false, source: "none", has_custom: false, server_configured: false, auth_required: false };
        const swEnvSupported = isNativeApk
          ? true
          : (typeof isTelePortServiceWorkerEnvironmentSupportedClient === "function"
              ? isTelePortServiceWorkerEnvironmentSupportedClient()
              : Boolean(typeof window !== "undefined" && window.isSecureContext && typeof navigator !== "undefined" && navigator.serviceWorker));
        const swControllerActive = isNativeApk
          ? true
          : Boolean(typeof navigator !== "undefined" && navigator.serviceWorker && navigator.serviceWorker.controller);

        let playbackState = "warn";
        let playbackReason = "checking";
        if (isNativeApk) {
          if (tdlibNeedsApiCreds || (tgApiStatus && tgApiStatus.fetched && tgApiStatus.source === "none")) {
            playbackState = "warn";
            playbackReason = "needs_api_wizard";
          } else if (!tdlibAuthorized) {
            playbackState = "warn";
            playbackReason = "needs_tdlib_login";
          } else {
            playbackState = "ok";
            playbackReason = "ready";
          }
        } else if (!swEnvSupported) {
          playbackState = "err";
          playbackReason = "sw_unsupported";
        } else if (tgApiStatus && (tgApiStatus.source === "server" || tgApiStatus.source === "custom")) {
          if (!swControllerActive) {
            playbackState = "warn";
            playbackReason = "sw_activating";
          } else {
            playbackState = "ok";
            playbackReason = "ready";
          }
        } else if (tgApiStatus && tgApiStatus.fetched && tgApiStatus.source === "none") {
          playbackState = "warn";
          playbackReason = "needs_api_wizard";
        } else if (!telegramConnected) {
          playbackState = "warn";
          playbackReason = "needs_account";
        } else if (!serverOnline) {
          playbackState = "warn";
          playbackReason = "offline_api_optional";
        } else {
          playbackState = "warn";
          playbackReason = "checking";
        }

        const playbackReady = playbackState === "ok";

        return {
          serverOnline,
          telegramConnected,
          tdlibNeedsApiCreds,
          keyReady,
          loggedInAwaitingKey,
          catalogItemsCount,
          catalogMovieCount,
          catalogSeriesCount,
          playbackReady,
          playbackState,
          playbackReason,
          tgApiStatus,
          swEnvSupported,
          swControllerActive,
          isNativeApk,
          nativeStatus,
          hasAnyMissing: Boolean(!serverOnline || !telegramConnected || !keyReady)
        };
      }

      function isDeviceLoggedInWithoutFilmKeyClient() {
        try {
          const st = getTeleportSystemStatusClient();
          if (st.loggedInAwaitingKey) return true;
        } catch (_e) {}
        try {
          if (
            !window.TelePortNative &&
            window.TelePortKeyring &&
            typeof window.TelePortKeyring.isLoggedInWithoutFilmKey === "function" &&
            window.TelePortKeyring.isLoggedInWithoutFilmKey()
          ) {
            return true;
          }
        } catch (_e) {}
        return false;
      }
      window.isDeviceLoggedInWithoutFilmKeyClient = isDeviceLoggedInWithoutFilmKeyClient;

      // =========================================================================
      // 0c. LOKALER OFFLINE-QR-CODE-GENERATOR (ISO/IEC 18004, BYTE-MODE, ECC-L, V1-10)
      //     Erzeugt QR-Codes rein im Browser als SVG (0 Netzwerk-Requests, pair_psk bleibt lokal im #fragment).
      // =========================================================================
      const _TP_QR_VER_SPECS = [
        null,
        { size: 21, ecPerBlock: 7, blocks: [[1, 19]], align: [] },
        { size: 25, ecPerBlock: 10, blocks: [[1, 34]], align: [6, 18] },
        { size: 29, ecPerBlock: 15, blocks: [[1, 55]], align: [6, 22] },
        { size: 33, ecPerBlock: 20, blocks: [[1, 80]], align: [6, 26] },
        { size: 37, ecPerBlock: 26, blocks: [[1, 108]], align: [6, 30] },
        { size: 41, ecPerBlock: 18, blocks: [[2, 68]], align: [6, 34] },
        { size: 45, ecPerBlock: 20, blocks: [[2, 78]], align: [6, 22, 38] },
        { size: 49, ecPerBlock: 24, blocks: [[2, 97]], align: [6, 24, 42] },
        { size: 53, ecPerBlock: 30, blocks: [[2, 116]], align: [6, 26, 46] },
        { size: 57, ecPerBlock: 18, blocks: [[2, 68], [2, 69]], align: [6, 28, 50] }
      ];

      function buildLocalQrMatrixClient(text) {
        const bytes = typeof TextEncoder !== "undefined"
          ? Array.from(new TextEncoder().encode(String(text || "")))
          : Array.from(String(text || ""), (ch) => ch.charCodeAt(0) & 255);
        let ver = 0;
        let totalDataCodewords = 0;
        for (let v = 1; v < _TP_QR_VER_SPECS.length; v++) {
          const sp = _TP_QR_VER_SPECS[v];
          const dcw = sp.blocks.reduce((acc, b) => acc + b[0] * b[1], 0);
          const countBits = v >= 10 ? 16 : 8;
          const capBytes = Math.floor((dcw * 8 - 4 - countBits) / 8);
          if (bytes.length <= capBytes) {
            ver = v;
            totalDataCodewords = dcw;
            break;
          }
        }
        if (!ver) return null;
        const spec = _TP_QR_VER_SPECS[ver];
        const size = spec.size;

        // 1. Bitstream: Byte-Mode (0100) + length + payload + terminator + padding
        const bits = [];
        const pushBits = (val, len) => {
          for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
        };
        pushBits(4, 4);
        pushBits(bytes.length, ver >= 10 ? 16 : 8);
        for (let i = 0; i < bytes.length; i++) pushBits(bytes[i], 8);
        const maxBits = totalDataCodewords * 8;
        const termLen = Math.min(4, maxBits - bits.length);
        for (let i = 0; i < termLen; i++) bits.push(0);
        while (bits.length % 8 !== 0) bits.push(0);
        const dataCw = [];
        for (let i = 0; i < bits.length; i += 8) {
          let b = 0;
          for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
          dataCw.push(b);
        }
        let padToggle = 0;
        while (dataCw.length < totalDataCodewords) {
          dataCw.push(padToggle === 0 ? 0xec : 0x11);
          padToggle ^= 1;
        }

        // 2. GF(256) Reed-Solomon Error Correction (primitive polynomial 0x11d)
        const gfExp = new Uint8Array(512);
        const gfLog = new Uint8Array(256);
        let xVal = 1;
        for (let i = 0; i < 255; i++) {
          gfExp[i] = xVal;
          gfLog[xVal] = i;
          xVal <<= 1;
          if (xVal & 256) xVal ^= 0x11d;
        }
        for (let i = 255; i < 512; i++) gfExp[i] = gfExp[i - 255];
        const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : gfExp[gfLog[a] + gfLog[b]]);

        const ecCount = spec.ecPerBlock;
        let gen = [1];
        for (let i = 0; i < ecCount; i++) {
          const next = new Array(gen.length + 1).fill(0);
          const root = gfExp[i];
          for (let j = 0; j < gen.length; j++) {
            next[j] ^= gen[j];
            next[j + 1] ^= gfMul(gen[j], root);
          }
          gen = next;
        }
        const computeRsEc = (blockData) => {
          const rem = new Array(ecCount).fill(0);
          for (let i = 0; i < blockData.length; i++) {
            const factor = blockData[i] ^ rem.shift();
            rem.push(0);
            if (factor !== 0) {
              for (let j = 0; j < ecCount; j++) {
                rem[j] ^= gfMul(gen[j + 1], factor);
              }
            }
          }
          return rem;
        };

        // 3. Split blocks, compute EC, interleave
        const dataBlocks = [];
        const ecBlocks = [];
        let offset = 0;
        for (let g = 0; g < spec.blocks.length; g++) {
          const count = spec.blocks[g][0];
          const len = spec.blocks[g][1];
          for (let k = 0; k < count; k++) {
            const blk = dataCw.slice(offset, offset + len);
            offset += len;
            dataBlocks.push(blk);
            ecBlocks.push(computeRsEc(blk));
          }
        }
        const finalBytes = [];
        const maxDataLen = Math.max.apply(null, dataBlocks.map((b) => b.length));
        for (let i = 0; i < maxDataLen; i++) {
          for (let b = 0; b < dataBlocks.length; b++) {
            if (i < dataBlocks[b].length) finalBytes.push(dataBlocks[b][i]);
          }
        }
        for (let i = 0; i < ecCount; i++) {
          for (let b = 0; b < ecBlocks.length; b++) {
            finalBytes.push(ecBlocks[b][i]);
          }
        }

        // 4. Function patterns & reservation matrix
        const mods = Array.from({ length: size }, () => new Uint8Array(size));
        const isFunc = Array.from({ length: size }, () => new Uint8Array(size));
        const setFunc = (r, c, dark) => {
          if (r < 0 || r >= size || c < 0 || c >= size) return;
          mods[r][c] = dark ? 1 : 0;
          isFunc[r][c] = 1;
        };
        const drawFinder = (r0, c0) => {
          for (let dr = -1; dr <= 7; dr++) {
            for (let dc = -1; dc <= 7; dc++) {
              const r = r0 + dr;
              const c = c0 + dc;
              if (r < 0 || r >= size || c < 0 || c >= size) continue;
              const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
              const isDark = inOuter && (
                dr === 0 || dr === 6 || dc === 0 || dc === 6 ||
                (dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4)
              );
              setFunc(r, c, isDark);
            }
          }
        };
        drawFinder(0, 0);
        drawFinder(0, size - 7);
        drawFinder(size - 7, 0);

        // Alignment patterns
        for (let i = 0; i < spec.align.length; i++) {
          for (let j = 0; j < spec.align.length; j++) {
            const ar = spec.align[i];
            const ac = spec.align[j];
            if ((ar <= 8 && ac <= 8) || (ar <= 8 && ac >= size - 8) || (ar >= size - 8 && ac <= 8)) continue;
            for (let dr = -2; dr <= 2; dr++) {
              for (let dc = -2; dc <= 2; dc++) {
                const dark = Math.max(Math.abs(dr), Math.abs(dc)) !== 1;
                setFunc(ar + dr, ac + dc, dark);
              }
            }
          }
        }

        // Timing patterns
        for (let i = 8; i < size - 8; i++) {
          if (!isFunc[6][i]) setFunc(6, i, i % 2 === 0);
          if (!isFunc[i][6]) setFunc(i, 6, i % 2 === 0);
        }
        // Dark module
        setFunc(size - 8, 8, true);

        // Reserve format info cells
        for (let i = 0; i <= 8; i++) {
          if (i !== 6) {
            setFunc(8, i, false);
            setFunc(i, 8, false);
          }
        }
        for (let i = 0; i < 8; i++) {
          setFunc(8, size - 1 - i, false);
          setFunc(size - 1 - i, 8, false);
        }
        setFunc(size - 8, 8, true);

        // Version info (V >= 7): BCH(18,6) with generator 0x1f25
        if (ver >= 7) {
          let vRem = ver << 12;
          for (let i = 17; i >= 12; i--) {
            if ((vRem >>> i) & 1) vRem ^= 0x1f25 << (i - 12);
          }
          const vBits = (ver << 12) | vRem;
          for (let i = 0; i < 18; i++) {
            const bit = ((vBits >>> i) & 1) === 1;
            const a = Math.floor(i / 3);
            const b = size - 11 + (i % 3);
            setFunc(a, b, bit);
            setFunc(b, a, bit);
          }
        }

        // 5. Place data bits in zigzag columns
        let bitIdx = 0;
        const totalBits = finalBytes.length * 8;
        let upward = true;
        for (let right = size - 1; right >= 1; right -= 2) {
          if (right === 6) right = 5;
          for (let vert = 0; vert < size; vert++) {
            const r = upward ? (size - 1 - vert) : vert;
            for (let j = 0; j < 2; j++) {
              const c = right - j;
              if (isFunc[r][c]) continue;
              let dark = 0;
              if (bitIdx < totalBits) {
                dark = (finalBytes[bitIdx >> 3] >>> (7 - (bitIdx & 7))) & 1;
              }
              mods[r][c] = dark;
              bitIdx++;
            }
          }
          upward = !upward;
        }

        // 6. Pick best mask (0..7) and write BCH(15,5) format bits for ECC-L (01)
        const maskCond = (m, r, c) => {
          if (m === 0) return (r + c) % 2 === 0;
          if (m === 1) return r % 2 === 0;
          if (m === 2) return c % 3 === 0;
          if (m === 3) return (r + c) % 3 === 0;
          if (m === 4) return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
          if (m === 5) return ((r * c) % 2) + ((r * c) % 3) === 0;
          if (m === 6) return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
          return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
        };
        const applyFormatBits = (grid, maskId) => {
          const fmtData = (1 << 3) | maskId; // ECC-L = 01
          let fRem = fmtData << 10;
          for (let i = 14; i >= 10; i--) {
            if ((fRem >>> i) & 1) fRem ^= 0x537 << (i - 10);
          }
          const fmt = ((fmtData << 10) | fRem) ^ 0x5412;
          for (let i = 0; i <= 5; i++) grid[8][i] = (fmt >>> (14 - i)) & 1;
          grid[8][7] = (fmt >>> 8) & 1;
          grid[8][8] = (fmt >>> 7) & 1;
          grid[7][8] = (fmt >>> 6) & 1;
          for (let i = 9; i < 15; i++) grid[14 - i][8] = (fmt >>> (14 - i)) & 1;
          for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = (fmt >>> i) & 1;
          for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = (fmt >>> (14 - i)) & 1;
          grid[size - 8][8] = 1;
        };
        const scoreGrid = (grid) => {
          let pen = 0;
          let darkCnt = 0;
          for (let r = 0; r < size; r++) {
            let runLen = 1;
            for (let c = 0; c < size; c++) {
              darkCnt += grid[r][c];
              if (c > 0) {
                if (grid[r][c] === grid[r][c - 1]) {
                  runLen++;
                } else {
                  if (runLen >= 5) pen += 3 + (runLen - 5);
                  runLen = 1;
                }
              }
              if (r < size - 1 && c < size - 1) {
                const v = grid[r][c];
                if (v === grid[r][c + 1] && v === grid[r + 1][c] && v === grid[r + 1][c + 1]) pen += 3;
              }
            }
            if (runLen >= 5) pen += 3 + (runLen - 5);
          }
          for (let c = 0; c < size; c++) {
            let runLen = 1;
            for (let r = 1; r < size; r++) {
              if (grid[r][c] === grid[r - 1][c]) {
                runLen++;
              } else {
                if (runLen >= 5) pen += 3 + (runLen - 5);
                runLen = 1;
              }
            }
            if (runLen >= 5) pen += 3 + (runLen - 5);
          }
          const k = Math.floor(Math.abs(darkCnt * 20 - size * size * 10) / (size * size));
          return pen + k * 10;
        };

        let bestGrid = null;
        let bestScore = Infinity;
        for (let m = 0; m < 8; m++) {
          const cand = Array.from({ length: size }, (_, r) => {
            const row = new Uint8Array(size);
            for (let c = 0; c < size; c++) {
              row[c] = isFunc[r][c] ? mods[r][c] : (mods[r][c] ^ (maskCond(m, r, c) ? 1 : 0));
            }
            return row;
          });
          applyFormatBits(cand, m);
          const sc = scoreGrid(cand);
          if (sc < bestScore) {
            bestScore = sc;
            bestGrid = cand;
          }
        }
        return bestGrid;
      }

      function generateLocalQrSvgClient(text) {
        const grid = buildLocalQrMatrixClient(text);
        if (!grid) return "";
        const n = grid.length;
        const quiet = 4;
        const total = n + quiet * 2;
        const parts = [];
        for (let r = 0; r < n; r++) {
          let c = 0;
          while (c < n) {
            if (grid[r][c]) {
              const start = c;
              while (c < n && grid[r][c]) c++;
              parts.push("M" + (start + quiet) + " " + (r + quiet) + "h" + (c - start) + "v1h-" + (c - start) + "z");
            } else {
              c++;
            }
          }
        }
        return '<svg class="tp-onboard-qr-svg" viewBox="0 0 ' + total + ' ' + total + '" role="img" aria-label="Kopplungs-QR-Code (lokal erzeugt)">' +
          '<rect width="' + total + '" height="' + total + '" fill="#ffffff"/>' +
          '<path d="' + parts.join("") + '" fill="#0f172a"/>' +
        '</svg>';
      }
      window.generateLocalQrSvgClient = generateLocalQrSvgClient;

