  // @DEPARTMENT: 01-config-catalog | 1. Konfiguration, Filmreihen & Genres
import { AsyncLocalStorage } from "node:async_hooks";

  // --- Per-Request Concurrency-Isolation (Cloudflare nodejs_als AsyncLocalStorage + sicherer Sandbox-Fallback) ---
  // Verhindert Race-Conditions bei parallelen Requests im selben V8-Isolate (D1-Batch-Buffer, Subrequest-Budget, Telemetrie, env/ctx).
  const __WORKER_REQUEST_ALS = (typeof AsyncLocalStorage === "function") ? new AsyncLocalStorage() : null;
  let __fallbackRequestContext = null;
  let __fallbackInvocationSubrequests = 0;
  let __fallbackSubrequestBudgetExhausted = false;
  let __fallbackTmdbRateLimitHitInBatch = false;

  function createWorkerRequestContext(init = {}) {
    return {
      env: init.env || null,
      ctx: init.ctx || null,
      origin: String(init.origin || ""),
      subrequests: 0,
      subrequestBudgetExhausted: false,
      tmdbRateLimitHitInBatch: false,
      d1WriteBuffer: null,
      d1WriteBufferStartedAt: 0,
      d1WriteBufferDepth: 0,
      chatThreadMap: new Map(),
      telemetry: {
        requestStartMs: Date.now(),
        syncCpuAccumMs: 0,
        d1OpsCount: 0,
        jsonBytesParsed: 0,
        cacheHit: false,
        route: String(init.route || "")
      }
    };
  }

  function getActiveWorkerRequestContext() {
    if (__WORKER_REQUEST_ALS) {
      const store = __WORKER_REQUEST_ALS.getStore();
      if (store) return store;
    }
    return __fallbackRequestContext;
  }

  function runWithWorkerRequestContext(init, fn) {
    const reqCtx = createWorkerRequestContext(init);
    if (__WORKER_REQUEST_ALS) {
      return __WORKER_REQUEST_ALS.run(reqCtx, fn);
    }
    const prev = __fallbackRequestContext;
    __fallbackRequestContext = reqCtx;
    try {
      const res = fn();
      if (res && typeof res.finally === "function") {
        return res.finally(() => {
          if (__fallbackRequestContext === reqCtx) __fallbackRequestContext = prev;
        });
      }
      __fallbackRequestContext = prev;
      return res;
    } catch (err) {
      __fallbackRequestContext = prev;
      throw err;
    }
  }

  function getActiveWorkerEnv(explicitEnv = null) {
    if (explicitEnv) return explicitEnv;
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx && reqCtx.env) return reqCtx.env;
    return typeof globalThis !== "undefined" ? (globalThis._activeWorkerEnv || null) : null;
  }

  function getActiveWorkerCtx(explicitCtx = null) {
    if (explicitCtx) return explicitCtx;
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx && reqCtx.ctx) return reqCtx.ctx;
    return typeof globalThis !== "undefined" ? (globalThis._activeWorkerCtx || null) : null;
  }

  function getActiveWorkerOrigin() {
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx && reqCtx.origin) return reqCtx.origin;
    return typeof globalThis !== "undefined" ? String(globalThis._activeWorkerOrigin || "") : "";
  }

  function getInvocationSubrequests() {
    const reqCtx = getActiveWorkerRequestContext();
    return reqCtx ? Number(reqCtx.subrequests || 0) : __fallbackInvocationSubrequests;
  }

  function incrementInvocationSubrequests(delta = 1) {
    const step = Number(delta || 1);
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx) {
      reqCtx.subrequests = Number(reqCtx.subrequests || 0) + step;
      return reqCtx.subrequests;
    }
    __fallbackInvocationSubrequests += step;
    return __fallbackInvocationSubrequests;
  }

  function isSubrequestBudgetExhausted() {
    const reqCtx = getActiveWorkerRequestContext();
    return reqCtx ? Boolean(reqCtx.subrequestBudgetExhausted) : Boolean(__fallbackSubrequestBudgetExhausted);
  }

  function setSubrequestBudgetExhausted(flag) {
    const v = Boolean(flag);
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx) {
      reqCtx.subrequestBudgetExhausted = v;
      return;
    }
    __fallbackSubrequestBudgetExhausted = v;
  }

  function isTmdbRateLimitHitInBatch() {
    const reqCtx = getActiveWorkerRequestContext();
    return reqCtx ? Boolean(reqCtx.tmdbRateLimitHitInBatch) : Boolean(__fallbackTmdbRateLimitHitInBatch);
  }

  function setTmdbRateLimitHitInBatch(flag) {
    const v = Boolean(flag);
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx) {
      reqCtx.tmdbRateLimitHitInBatch = v;
      return;
    }
    __fallbackTmdbRateLimitHitInBatch = v;
  }

  function resetSubrequestBudget() {
    const reqCtx = getActiveWorkerRequestContext();
    if (reqCtx) {
      reqCtx.subrequests = 0;
      reqCtx.subrequestBudgetExhausted = false;
      reqCtx.tmdbRateLimitHitInBatch = false;
      return;
    }
    __fallbackInvocationSubrequests = 0;
    __fallbackSubrequestBudgetExhausted = false;
    __fallbackTmdbRateLimitHitInBatch = false;
  }

  function hasSubrequestBudget(limit = 36) {
    return getInvocationSubrequests() < limit;
  }

  /**
   * ============================================================================
   * Cloudflare Workers Script - Telegram Film & Serien Empfehlungs-Bot (v3.2)
   * ============================================================================
   *
   * 🔐 GEHEIMES ADMIN-PANEL & API-TRACKING HINT:
   * ----------------------------------------------------------------------------
   * Sende im Telegram-Chat mit dem Bot den versteckten Befehl:
   *   👉  /stats xyz
   *
   * Damit öffnest du das versteckte Admin-Dashboard. Dort siehst du:
   * - Alle getrackten TMDB API-Requests, Telegram Bot API-Calls, Übersetzungs-
   *   Aufrufe, Cloudflare KV Reads/Writes sowie Such-Statistiken.
   * - Einen Live-Vergleich deines aktuellen Verbrauchs mit den jeweiligen API-Limits.
   * - Direkte Umschalt-Buttons, um die API-Level-Tiers (aktuell alle auf "free")
   *   jederzeit im laufenden Betrieb auf "paid" (oder zurück auf "free") zu stellen!
   *
   * ✨ NEU IN V3.2 (SAUBERE MOBILE-FORMATIERUNG, CRASH-FIX & API-SPARMODUS):
   * - Bulletproof HTML-Rendering (verhindert kaputte Links durch Unterstriche im Bot-Namen)
   * - Arel Gram / Android Client Crash-Fix (keine inkompatiblen copy_text Buttons mehr)
   * - Saubere, kurze Trennlinien ohne Umbruch-Fehler auf Smartphones
   * - Anklickbarer Titel in der Detailansicht (öffnet Menü für Telegram-Suche, TMDB, Teilen & Kopieren)
   * - Kompakte Detailansicht: "Komplett lesen", Trailer (YT/Piped) & TMDB direkt im Text eingebunden
   * - Doppelte "Ähnliche Filme"-Logik: Ursprungsfilm ("Der Herr der Ringe") bleibt für weitere
   *   Alternativen erhalten + zusätzlicher Button für Alternativen zum aktuell angezeigten Film
   * - Eigener "🍿 Filmreihen stöbern" Button direkt im Hauptmenü (inkl. Suche & Zufalls-Reihe)
   * - Massiv reduzierte API- & KV-Aufrufe durch gebündelte TMDB-Abfragen (inkl. Videos) & Caching
   *
   * Benötigte Cloudflare Worker Umgebungsvariablen (Secrets / Bindings):
   * - TELEGRAM_BOT_TOKEN : Dein Telegram Bot Token von @BotFather
   * - TMDB_BEARER_TOKEN  : Dein TMDB Read Access Token (v4 auth Bearer)
   * - MOVIE_SAVED        : Cloudflare KV Namespace Binding (für Merkliste, Ordner, Filter & Stats)
   * ============================================================================
   */

  // @ANCHOR: CONFIG_TIERS
  // --- API Tiers Konfiguration (Standardmäßig alle auf "free" gesetzt) ---
  const API_TIERS = {
    tmdb: {
      free: {
        tierName: "FREE (Standard TMDB v3/v4)",
        requestsPerDay: 100000,
        requestsPer10Sec: 400,
        description: "Kostenloses TMDB Developer-Kontingent (~40 Req/Sek)"
      },
      paid: {
        tierName: "PAID (TMDB Commercial Enterprise)",
        requestsPerDay: 2500000,
        requestsPer10Sec: 2000,
        description: "Kommerzielles High-Volume Kontingent"
      }
    },
    cloudflare: {
      free: {
        tierName: "FREE (Workers, KV & D1 Free Plan)",
        requestsPerDay: 100000,
        kvReadsPerDay: 100000,
        kvWritesPerDay: 1000,
        d1ReadsPerDay: 5000000,
        d1WritesPerDay: 100000,
        description: "100k Worker-Req, 5 Mio. D1-Reads, 100k D1-Writes & 100k KV-Reads / Tag"
      },
      paid: {
        tierName: "PAID (Workers Paid $5/m)",
        requestsPerDay: 10000000,
        kvReadsPerDay: 10000000,
        kvWritesPerDay: 1000000,
        d1ReadsPerDay: 100000000,
        d1WritesPerDay: 50000000,
        description: "10 Mio. Worker-Req, 100 Mio. D1-Reads & 1 Mio. KV-Writes"
      }
    },
    telegram: {
      free: {
        tierName: "FREE (Standard Bot API)",
        requestsPerDay: 250000,
        requestsPerSec: 30,
        description: "Bis zu 30 Nachrichten/Sekunde kostenlos"
      },
      paid: {
        tierName: "PAID (Telegram Local Bot Server / High-Throughput)",
        requestsPerDay: 5000000,
        requestsPerSec: 150,
        description: "Erhöhtes Durchsatz-Limit über dedizierte Instanz"
      }
    },
    translator: {
      free: {
        tierName: "FREE (GTX / Clients5 / MyMemory Fallback)",
        requestsPerDay: 5000,
        description: "Kostenlose Multi-Engine Übersetzung (bis 5.000 Aufrufe/Tag)"
      },
      paid: {
        tierName: "PAID (Cloud Translation API Pro)",
        requestsPerDay: 500000,
        description: "Dediziertes kommerzielles Übersetzungs-Kontingent"
      }
    }
  };

  const DEFAULT_ACTIVE_TIERS = {
    tmdb: "free",
    cloudflare: "free",
    telegram: "free",
    translator: "free"
  };

  const ADMIN_SECRET_COMMAND = "/stats xyz";

  // Kurze, mobile-sichere Trennlinie (bricht auf keinem Smartphone um!)
  const SEP = "━━━━━━━━━━━━━━";

  // @ANCHOR: COLLECTIONS_UNIVERSES
  // Beliebte Filmreihen (TMDB Collection IDs) kategorisiert zum direkten Stöbern im Hauptmenü
  const FEATURED_COLLECTIONS = [
    // Sci-Fi & Fantasy
    { id: 119, name: "Der Herr der Ringe", icon: "💍", genre: "Sci-Fi & Fantasy" },
    { id: 121938, name: "Der Hobbit", icon: "🐉", genre: "Sci-Fi & Fantasy" },
    { id: 1241, name: "Harry Potter", icon: "⚡", genre: "Sci-Fi & Fantasy" },
    { id: 435259, name: "Phantastische Tierwesen", icon: "🪄", genre: "Sci-Fi & Fantasy" },
    { id: 10, name: "Star Wars", icon: "⚔️", genre: "Sci-Fi & Fantasy" },
    { id: 87096, name: "Avatar", icon: "🌿", genre: "Sci-Fi & Fantasy" },
    { id: 726871, name: "Dune", icon: "🏜️", genre: "Sci-Fi & Fantasy" },
    { id: 2344, name: "Matrix", icon: "🕶️", genre: "Sci-Fi & Fantasy" },
    { id: 328, name: "Jurassic Park / World", icon: "🦖", genre: "Sci-Fi & Fantasy" },
    { id: 264, name: "Zurück in die Zukunft", icon: "⚡", genre: "Sci-Fi & Fantasy" },
    { id: 131635, name: "Die Tribute von Panem", icon: "🏹", genre: "Sci-Fi & Fantasy" },
    { id: 86311, name: "The Avengers (Marvel)", icon: "🛡️", genre: "Sci-Fi & Fantasy" },
    { id: 131292, name: "Iron Man", icon: "🤖", genre: "Sci-Fi & Fantasy" },
    { id: 284433, name: "Guardians of the Galaxy", icon: "🚀", genre: "Sci-Fi & Fantasy" },
    { id: 531241, name: "Spider-Man (MCU)", icon: "🕷️", genre: "Sci-Fi & Fantasy" },
    { id: 748, name: "X-Men", icon: "🧬", genre: "Sci-Fi & Fantasy" },
    { id: 263, name: "The Dark Knight (Batman)", icon: "🦇", genre: "Sci-Fi & Fantasy" },
    { id: 8650, name: "Transformers", icon: "🤖", genre: "Sci-Fi & Fantasy" },
    { id: 173710, name: "Planet der Affen", icon: "🦍", genre: "Sci-Fi & Fantasy" },
    { id: 151, name: "Star Trek (Original)", icon: "🖖", genre: "Sci-Fi & Fantasy" },
    { id: 115575, name: "Star Trek (Kelvin)", icon: "🚀", genre: "Sci-Fi & Fantasy" },
    { id: 420, name: "Die Chroniken von Narnia", icon: "🦁", genre: "Sci-Fi & Fantasy" },
    { id: 86055, name: "Men in Black", icon: "🕶️", genre: "Sci-Fi & Fantasy" },
    { id: 295, name: "Fluch der Karibik", icon: "🏴‍☠️", genre: "Sci-Fi & Fantasy" },
    { id: 84, name: "Indiana Jones", icon: "🤠", genre: "Sci-Fi & Fantasy" },
    { id: 495527, name: "Jumanji", icon: "🎲", genre: "Sci-Fi & Fantasy" },
    { id: 85943, name: "Nachts im Museum", icon: "🏛️", genre: "Sci-Fi & Fantasy" },

    // Action & Thriller
    { id: 645, name: "James Bond 007", icon: "🍸", genre: "Action & Thriller" },
    { id: 87359, name: "Mission: Impossible", icon: "💣", genre: "Action & Thriller" },
    { id: 404609, name: "John Wick", icon: "✏️", genre: "Action & Thriller" },
    { id: 9485, name: "Fast & Furious", icon: "🏎️", genre: "Action & Thriller" },
    { id: 8945, name: "Mad Max", icon: "🔥", genre: "Action & Thriller" },
    { id: 1570, name: "Stirb langsam (Die Hard)", icon: "💥", genre: "Action & Thriller" },
    { id: 31562, name: "Jason Bourne", icon: "🎯", genre: "Action & Thriller" },
    { id: 528, name: "Terminator", icon: "🦾", genre: "Action & Thriller" },
    { id: 448150, name: "Deadpool", icon: "⚔️", genre: "Action & Thriller" },
    { id: 1575, name: "Rocky", icon: "🥊", genre: "Action & Thriller" },
    { id: 553717, name: "Creed", icon: "🥊", genre: "Action & Thriller" },
    { id: 230, name: "Der Pate", icon: "🌹", genre: "Action & Thriller" },
    { id: 304, name: "Ocean's", icon: "🎰", genre: "Action & Thriller" },
    { id: 945, name: "Lethal Weapon", icon: "🔫", genre: "Action & Thriller" },
    { id: 5039, name: "Rambo", icon: "🏹", genre: "Action & Thriller" },
    { id: 14890, name: "Bad Boys", icon: "🚓", genre: "Action & Thriller" },
    { id: 102322, name: "Sherlock Holmes", icon: "🔎", genre: "Action & Thriller" },
    { id: 722971, name: "Knives Out (Benoit Blanc)", icon: "🔍", genre: "Action & Thriller" },
    { id: 391860, name: "Kingsman", icon: "☂️", genre: "Action & Thriller" },
    { id: 531330, name: "Top Gun", icon: "✈️", genre: "Action & Thriller" },
    { id: 523855, name: "The Equalizer", icon: "⏱️", genre: "Action & Thriller" },
    { id: 135483, name: "96 Hours (Taken)", icon: "📞", genre: "Action & Thriller" },
    { id: 399, name: "Predator", icon: "👽", genre: "Action & Thriller" },

    // Animation & Familie
    { id: 10194, name: "Toy Story", icon: "🤠", genre: "Animation & Familie" },
    { id: 573436, name: "Spider-Man: Spider-Verse", icon: "🕷️", genre: "Animation & Familie" },
    { id: 2150, name: "Shrek", icon: "🟢", genre: "Animation & Familie" },
    { id: 8354, name: "Ice Age", icon: "🦣", genre: "Animation & Familie" },
    { id: 86066, name: "Ich – Einfach unverbesserlich", icon: "💛", genre: "Animation & Familie" },
    { id: 77816, name: "Kung Fu Panda", icon: "🐼", genre: "Animation & Familie" },
    { id: 89137, name: "Drachenzähmen leicht gemacht", icon: "🐉", genre: "Animation & Familie" },
    { id: 87118, name: "Cars", icon: "🏁", genre: "Animation & Familie" },
    { id: 137697, name: "Findet Nemo & Dorie", icon: "🐠", genre: "Animation & Familie" },
    { id: 14740, name: "Madagascar", icon: "🦁", genre: "Animation & Familie" },
    { id: 468222, name: "Die Unglaublichen", icon: "🦸", genre: "Animation & Familie" },
    { id: 1022790, name: "Alles steht Kopf (Inside Out)", icon: "🧠", genre: "Animation & Familie" },
    { id: 185103, name: "Hotel Transsilvanien", icon: "🧛", genre: "Animation & Familie" },
    { id: 488924, name: "Paddington", icon: "🐻", genre: "Animation & Familie" },
    { id: 720879, name: "Sonic the Hedgehog", icon: "💨", genre: "Animation & Familie" },

    // Horror
    { id: 8091, name: "Alien", icon: "👽", genre: "Horror" },
    { id: 656, name: "Saw", icon: "🪚", genre: "Horror" },
    { id: 2602, name: "Scream", icon: "👻", genre: "Horror" },
    { id: 91361, name: "Halloween", icon: "🎃", genre: "Horror" },
    { id: 313086, name: "The Conjuring", icon: "🕯️", genre: "Horror" },
    { id: 228446, name: "Insidious", icon: "👁️", genre: "Horror" },
    { id: 521226, name: "A Quiet Place", icon: "🤫", genre: "Horror" },
    { id: 8864, name: "Final Destination", icon: "💀", genre: "Horror" },
    { id: 256322, name: "The Purge", icon: "🚨", genre: "Horror" },
    { id: 1960, name: "Tanz der Teufel (Evil Dead)", icon: "📖", genre: "Horror" },

    // Komödie & Kult
    { id: 9888, name: "Kevin – Allein zu Haus", icon: "🎄", genre: "Komödie & Kult" },
    { id: 53159, name: "Santa Clause", icon: "🎅", genre: "Komödie & Kult" },
    { id: 743824, name: "The Christmas Chronicles", icon: "🛷", genre: "Komödie & Kult" },
    { id: 4246, name: "Scary Movie", icon: "🎭", genre: "Komödie & Kult" },
    { id: 1006, name: "Austin Powers", icon: "🕶️", genre: "Komödie & Kult" },
    { id: 86117, name: "Johnny English", icon: "🕵️", genre: "Komödie & Kult" },
    { id: 537982, name: "Zombieland", icon: "🧟", genre: "Komödie & Kult" },
    { id: 2980, name: "Ghostbusters", icon: "👻", genre: "Komödie & Kult" },
    { id: 86119, name: "Hangover", icon: "🎉", genre: "Komödie & Kult" },
    { id: 2806, name: "American Pie", icon: "🥧", genre: "Komödie & Kult" },
    { id: 9338, name: "Police Academy", icon: "🚓", genre: "Komödie & Kult" },
    { id: 344555, name: "Fack ju Göhte", icon: "🏫", genre: "Komödie & Kult" }
  ];

  // Filmuniversen & Themenwelten (kombinieren Filmreihen, Klassiker & kuratierte TMDb-Themenwelten – 7 Tage D1-gecacht!)
  const CINEMATIC_UNIVERSES = [
    // --- THEMENWELTEN (category: "theme") ---
    {
      id: "weihnachten",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Weihnachtsfilme",
      icon: "🎄",
      description: "Alle großen Weihnachtsfilme & Klassiker – Kevin – Allein zu Haus, Der kleine Lord, Drei Haselnüsse für Aschenbrödel, Weiße Weihnachten, Der Grinch, Polarexpress, Tatsächlich… Liebe, Klaus, Schöne Bescherung, Christmas Chronicles, Stirb langsam, Last Christmas, Violent Night & Red One",
      aliases: ["weihnachten", "weihnachtsfilm", "weihnachtsfilme", "christmas", "xmas", "santa", "nikolaus", "advent", "heiligabend", "winter", "grinch", "kevin", "aschenbrödel", "kleine lord", "festtage"],
      collectionIds: [9888, 53159, 743824],
      movieIds: [1585, 38602, 8703, 13368, 11881, 10510, 508, 5825, 8871, 360920, 5255, 10719, 508965, 9479, 562, 1581, 9279, 9647, 17979, 10437, 51052, 927, 850, 899112, 549053, 845781],
      excludeMovieIds: [1573],
      discoverParams: "with_keywords=207317&sort_by=popularity.desc&vote_count.gte=40",
      discoverPages: 4
    },
    {
      id: "parodien",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Filmparodien & Spoofs",
      icon: "🎭",
      description: "Kult-Parodien & Spoof-Klassiker – Scary Movie, Die nackte Kanone 1–3, Hot Shots! 1 & 2, Spaceballs, Airplane! 1 & 2, Austin Powers, Johnny English, Der Schuh des Manitu, Der WiXXer 1 & 2, Monty Python, Mel Brooks, Cornetto-Trilogie, Zombieland, Tropic Thunder & Loaded Weapon 1",
      aliases: ["parodie", "parodien", "filmparodie", "filmparodien", "parody", "spoof", "spoofs", "verarsche", "satire", "slapstick", "scary movie", "nackte kanone", "hot shots", "spaceballs", "austin powers", "monty python", "bully", "schuh des manitu", "wixxer", "mel brooks"],
      collectionIds: [4246, 1006, 86117, 537982],
      movieIds: [957, 813, 2665, 37136, 37137, 36593, 9595, 9255, 8366, 9805, 7281, 1269, 747, 4638, 107985, 7446, 762, 583, 8005, 3034, 11072, 12110, 10156, 8764, 9644, 926, 46838, 11397, 246741, 22970, 9398, 3989, 928344, 9470, 11918],
      discoverParams: "with_keywords=9755|11931&sort_by=popularity.desc&vote_count.gte=50",
      discoverPages: 4
    },
    {
      id: "halloween_theme",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Halloween & Grusel-Klassiker",
      icon: "🎃",
      description: "Kult-Grusel, Slasher, Geisterhäuser & Oktober-Klassiker für perfekte Halloween-Abende",
      aliases: ["halloween", "grusel", "oktober", "spooky", "kürbis", "geister", "herbst"],
      collectionIds: [91361, 2602],
      movieIds: [],
      discoverParams: "with_keywords=3335&sort_by=popularity.desc&vote_count.gte=60",
      discoverPages: 2
    },
    {
      id: "ghibli_world",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Studio Ghibli Meisterwerke",
      icon: "🌱",
      description: "Chihiros Reise, Mein Nachbar Totoro, Prinzessin Mononoke, Das wandelnde Schloss & alle Ghibli-Klassiker",
      aliases: ["ghibli", "miyazaki", "chihiro", "totoro", "mononoke", "anime", "japan"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_companies=10342&sort_by=popularity.desc",
      discoverPages: 2
    },
    {
      id: "pixar_world",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Pixar Meisterwerke",
      icon: "💡",
      description: "Toy Story, Findet Nemo, Alles steht Kopf, Coco, WALL·E, Oben, Ratatouille & die besten Pixar-Filme",
      aliases: ["pixar", "disney pixar", "toy story", "nemo", "coco", "ratatouille", "wall-e", "animation"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_companies=3&sort_by=popularity.desc",
      discoverPages: 2
    },
    {
      id: "timetravel_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Zeitreise & Multiversum",
      icon: "⏳",
      description: "Zurück in die Zukunft, Interstellar, Tenet, Looper, 12 Monkeys, Edge of Tomorrow & Zeitparadoxa",
      aliases: ["zeitreise", "zeitreisen", "time travel", "multiversum", "paradox", "zukunft", "zeitschleife"],
      collectionIds: [264],
      movieIds: [],
      discoverParams: "with_keywords=4379&sort_by=popularity.desc&vote_count.gte=250",
      discoverPages: 2
    },
    {
      id: "space_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Weltraum & Sci-Fi Epen",
      icon: "🚀",
      description: "Interstellar, Der Marsianer, Gravity, Arrival, Dune, 2001 & epische Expeditionen ins All",
      aliases: ["weltraum", "space", "astronaut", "galaxie", "mars", "all", "kosmos", "sci-fi"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_keywords=9882&with_genres=878&sort_by=popularity.desc&vote_count.gte=250",
      discoverPages: 2
    },
    {
      id: "mindbend_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Mindfuck & Plot-Twists",
      icon: "🌀",
      description: "Inception, Shutter Island, Memento, Fight Club, Prestige, The Sixth Sense, Oldboy & Filme mit genialen Wendungen",
      aliases: ["mindfuck", "twist", "plot twist", "psychothriller", "inception", "memento", "wendung"],
      collectionIds: [],
      movieIds: [27205, 11324, 77, 550, 1124, 745, 807, 629, 670, 141, 206487, 220289, 1018, 496243, 210577],
      discoverParams: "with_keywords=12565&sort_by=vote_average.desc&vote_count.gte=500",
      discoverPages: 2
    },
    {
      id: "heist_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Heist & Meisterdiebe",
      icon: "💰",
      description: "Ocean's Eleven, Heat, Catch Me If You Can, The Italian Job & clevere Raubzug-Thriller",
      aliases: ["heist", "raub", "bankraub", "diebe", "oceans", "krimi", "ganoven", "coups"],
      collectionIds: [304],
      movieIds: [],
      discoverParams: "with_keywords=10051&sort_by=popularity.desc&vote_count.gte=250",
      discoverPages: 2
    },
    {
      id: "dystopie_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Dystopie & Postapokalypse",
      icon: "🌆",
      description: "Mad Max, Blade Runner, Die Tribute von Panem, Matrix, Children of Men, Snowpiercer & düstere Zukunftswelten",
      aliases: ["dystopie", "dystopia", "postapokalypse", "endzeit", "zukunft", "apokalypse", "cyberpunk"],
      collectionIds: [2344, 8945, 131635],
      movieIds: [],
      discoverParams: "with_keywords=4565&sort_by=popularity.desc&vote_count.gte=250",
      discoverPages: 2
    },
    {
      id: "zombie_theme",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Zombie-Apokalypse & Untote",
      icon: "🧟",
      description: "Zombieland, Shaun of the Dead, Train to Busan, World War Z, 28 Days Later & Überlebenskampf gegen Untote",
      aliases: ["zombie", "zombies", "untote", "apokalypse", "survival", "infektion"],
      collectionIds: [537982],
      movieIds: [747],
      discoverParams: "with_keywords=12377|186565&sort_by=popularity.desc&vote_count.gte=150",
      discoverPages: 2
    },
    {
      id: "anime_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Anime-Meisterwerke",
      icon: "🌸",
      description: "Your Name, Chihiros Reise, Prinzessin Mononoke, Akira, Suzume, Weathering With You & top-bewertete Anime-Filme",
      aliases: ["anime", "manga", "japan", "zeichentrick", "your name", "akira", "shinkai"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_genres=16&with_original_language=ja&sort_by=vote_average.desc&vote_count.gte=400",
      discoverPages: 3
    },
    {
      id: "mystery_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Whodunit & Meisterdetektive",
      icon: "🔎",
      description: "Knives Out, Glass Onion, Sherlock Holmes, Sieben, Zodiac, Prisoners & raffinierte Mordrätsel",
      aliases: ["whodunit", "detektiv", "ermittler", "knives out", "sherlock", "mord", "rätsel", "krimi"],
      collectionIds: [722971, 102322],
      movieIds: [],
      discoverParams: "with_genres=9648,80&sort_by=vote_average.desc&vote_count.gte=400",
      discoverPages: 2
    },
    {
      id: "truestory_theme",
      category: "theme",
      defaultSort: "rating_desc",
      name: "Wahre Begebenheiten & Biopics",
      icon: "📜",
      description: "Oppenheimer, Schindlers Liste, The Wolf of Wall Street, Catch Me If You Can, Bohemian Rhapsody & echte Geschichten",
      aliases: ["wahre geschichte", "wahre begebenheit", "biopic", "true story", "biografie", "real"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_keywords=9672&sort_by=popularity.desc&vote_count.gte=300",
      discoverPages: 2
    },
    {
      id: "disaster_theme",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Katastrophen & Survival",
      icon: "🌋",
      description: "Titanic, The Day After Tomorrow, 2012, Greenland, Twister, San Andreas & gewaltige Naturkatastrophen",
      aliases: ["katastrophe", "katastrophenfilm", "disaster", "survival", "weltuntergang", "erdbeben", "tsunami"],
      collectionIds: [],
      movieIds: [],
      discoverParams: "with_keywords=10617&sort_by=popularity.desc&vote_count.gte=250",
      discoverPages: 2
    },
    {
      id: "deutsch_kult",
      category: "theme",
      defaultSort: "pop_desc",
      name: "Deutsche Kultfilme & Komödien",
      icon: "🎬",
      description: "Der Schuh des Manitu, (T)Raumschiff Surprise, Der WiXXer, Fack ju Göhte, Das Boot, Good Bye Lenin! & deutsche Kino-Highlights",
      aliases: ["deutsch", "deutsche filme", "german", "kult", "bully", "fack ju göhte", "komödie"],
      collectionIds: [344555],
      movieIds: [8366, 9805, 7281, 1269],
      discoverParams: "with_original_language=de&sort_by=popularity.desc&vote_count.gte=120",
      discoverPages: 3
    },

    // --- FILMUNIVERSEN (category: "universe") ---
    {
      id: "mcu",
      category: "universe",
      name: "Marvel Cinematic Universe (MCU)",
      icon: "🌌",
      description: "Avengers, Iron Man, Captain America, Thor, Guardians, Spider-Man, Ant-Man, Doctor Strange, Black Panther, Captain Marvel, Deadpool & Thunderbolts*",
      aliases: ["marvel", "avengers", "iron man", "thor", "captain america", "spider-man", "superhelden", "thunderbolts"],
      collectionIds: [86311, 131292, 131295, 131296, 284433, 531241, 422834, 618529, 529892, 448150],
      movieIds: [1724, 299537, 497698, 566525, 524434, 609681, 986056]
    },
    {
      id: "dcu",
      category: "universe",
      name: "DC Universe (DCEU & Dark Knight)",
      icon: "🦇",
      description: "The Dark Knight, Man of Steel, Justice League, Wonder Woman, Aquaman, Suicide Squad, Shazam, The Batman & Joker",
      aliases: ["dc", "batman", "superman", "joker", "justice league", "wonder woman", "aquaman"],
      collectionIds: [263, 209131, 468552, 531242, 573693, 724848],
      movieIds: [414906, 475557, 791373, 436270, 298618]
    },
    {
      id: "starwars",
      category: "universe",
      name: "Star Wars Universum (Komplett)",
      icon: "🪐",
      description: "Skywalker-Saga (Episoden I–IX) sowie Rogue One, Solo & The Clone Wars",
      aliases: ["star wars", "jedi", "sith", "skywalker", "darth vader", "krieg der sterne"],
      collectionIds: [10],
      movieIds: [330459, 348350, 12180]
    },
    {
      id: "startrek",
      category: "universe",
      name: "Star Trek Universum (Komplett)",
      icon: "🖖",
      description: "Alle Kinofilme der Original-Crew, Next Generation (Picard) sowie die Kelvin-Timeline",
      aliases: ["star trek", "enterprise", "kirk", "spock", "picard", "raumschiff"],
      collectionIds: [151, 115570, 115575],
      movieIds: []
    },
    {
      id: "middleearth",
      category: "universe",
      name: "Mittelerde (Herr der Ringe & Hobbit)",
      icon: "💍",
      description: "Alle Teile von Der Herr der Ringe & Der Hobbit in Mittelerde",
      aliases: ["herr der ringe", "lotr", "hobbit", "mittelerde", "tolkien", "frodo", "gandalf"],
      collectionIds: [119, 121938],
      movieIds: [839033]
    },
    {
      id: "wizarding",
      category: "universe",
      name: "Wizarding World (Harry Potter & Tierwesen)",
      icon: "⚡",
      description: "Alle 8 Harry-Potter-Filme sowie die Phantastische-Tierwesen-Reihe",
      aliases: ["harry potter", "hogwarts", "zauberer", "tierwesen", "magie", "wizarding"],
      collectionIds: [1241, 435259],
      movieIds: []
    },
    {
      id: "spiderverse",
      category: "universe",
      name: "Spider-Man Multiverse & Venom",
      icon: "🕷️",
      description: "Raimi-Trilogie, Amazing Spider-Man, MCU Spider-Man, animiertes Spider-Verse & Venom",
      aliases: ["spider-man", "spiderman", "spiderverse", "venom", "peter parker", "miles morales"],
      collectionIds: [556, 125574, 531241, 573436, 558216],
      movieIds: []
    },
    {
      id: "conjuring",
      category: "universe",
      name: "The Conjuring Universum",
      icon: "👻",
      description: "The Conjuring, Annabelle & The Nun im gemeinsamen Horror-Universum",
      aliases: ["conjuring", "annabelle", "the nun", "warren", "horror", "dämonen"],
      collectionIds: [313086, 402074, 968052],
      movieIds: [480414]
    },
    {
      id: "monsterverse",
      category: "universe",
      name: "MonsterVerse (Godzilla & Kong)",
      icon: "🦖",
      description: "Godzilla, Kong: Skull Island, King of the Monsters, Godzilla vs. Kong & The New Empire",
      aliases: ["godzilla", "king kong", "kong", "kaiju", "monster"],
      collectionIds: [535313],
      movieIds: [293167]
    },
    {
      id: "jurassic",
      category: "universe",
      name: "Jurassic Park & World Saga",
      icon: "🦕",
      description: "Alle Dinosaurier-Blockbuster von Jurassic Park bis Jurassic World",
      aliases: ["jurassic", "dinosaurier", "dino", "spielberg"],
      collectionIds: [328],
      movieIds: []
    },
    {
      id: "fastfurious",
      category: "universe",
      name: "Fast & Furious Universum",
      icon: "🏎️",
      description: "Die komplette Fast-&-Furious-Hauptreihe inklusive dem Spin-Off Hobbs & Shaw",
      aliases: ["fast and furious", "toretto", "hobbs", "rennen", "autos"],
      collectionIds: [9485],
      movieIds: [384018]
    },
    {
      id: "alienpredator",
      category: "universe",
      name: "Alien & Predator Universum",
      icon: "👽",
      description: "Alle Alien-Filme inkl. Prometheus, Covenant & Romulus, alle Predator-Filme inkl. Prey sowie die AvP-Crossover",
      aliases: ["alien", "predator", "xenomorph", "ripley", "prometheus", "romulus", "prey"],
      collectionIds: [8091, 399, 115762],
      movieIds: [70981, 126889, 945961, 766507]
    },
    {
      id: "xmen",
      category: "universe",
      name: "X-Men, Wolverine & Deadpool Universum",
      icon: "🧬",
      description: "Alle X-Men-Kinofilme, die Wolverine/Logan-Trilogie sowie die Deadpool-Reihe",
      aliases: ["x-men", "wolverine", "logan", "deadpool", "mutanten"],
      collectionIds: [748, 453993, 448150],
      movieIds: [340102]
    },
    {
      id: "bond",
      category: "universe",
      name: "James Bond 007 (Komplett)",
      icon: "🍸",
      description: "Alle 25 offiziellen 007-Abenteuer von Sean Connery über Pierce Brosnan bis Daniel Craig",
      aliases: ["james bond", "007", "agent", "skyfall", "casino royale", "mi6"],
      collectionIds: [645],
      movieIds: []
    },
    {
      id: "transformers",
      category: "universe",
      name: "Transformers Saga & Transformers One",
      icon: "🤖",
      description: "Alle Live-Action-Transformers-Blockbuster inklusive Bumblebee, Aufstieg der Bestien & Transformers One",
      aliases: ["transformers", "optimus prime", "bumblebee", "autobots", "decepticons"],
      collectionIds: [8650],
      movieIds: [698687]
    },
    {
      id: "apes",
      category: "universe",
      name: "Planet der Affen Saga (Komplett)",
      icon: "🦍",
      description: "Die legendären Klassiker von 1968 kombiniert mit der modernen Caesar- & Kingdom-Saga",
      aliases: ["planet der affen", "caesar", "affen", "apes"],
      collectionIds: [1709, 173710],
      movieIds: []
    },
    {
      id: "rockycreed",
      category: "universe",
      name: "Rocky & Creed Universum",
      icon: "🥊",
      description: "Alle Rocky-Klassiker kombiniert mit der modernen Creed-Reihe",
      aliases: ["rocky", "creed", "boxen", "stallone", "balboa"],
      collectionIds: [1575, 553717],
      movieIds: []
    },
    {
      id: "johnwick",
      category: "universe",
      name: "John Wick Universum",
      icon: "✏️",
      description: "Alle John-Wick-Kapitel und Spin-Offs aus der Welt des Continental",
      aliases: ["john wick", "keanu reeves", "continental", "ballerina"],
      collectionIds: [404609],
      movieIds: [541671]
    },
    {
      id: "quietplace",
      category: "universe",
      name: "A Quiet Place Universum",
      icon: "🤫",
      description: "A Quiet Place 1 & 2 sowie das Prequel A Quiet Place: Tag Eins in einer Welt absoluter Stille",
      aliases: ["quiet place", "stille", "horror", "aliens", "emily blunt"],
      collectionIds: [521226],
      movieIds: []
    },
    {
      id: "unbreakable",
      category: "universe",
      name: "Eastrail 177 (Unbreakable, Split & Glass)",
      icon: "💥",
      description: "M. Night Shyamalans geerdete Superhelden-Thriller-Trilogie: Unbreakable, Split & Glass",
      aliases: ["unbreakable", "split", "glass", "shyamalan", "eastrail"],
      collectionIds: [],
      movieIds: [9741, 381288, 450465]
    },
    {
      id: "toystory",
      category: "universe",
      name: "Toy Story & Lightyear Welt",
      icon: "🤠",
      description: "Alle Toy-Story-Abenteuer rund um Woody & Buzz zusammen mit dem Sci-Fi-Spin-Off Lightyear",
      aliases: ["toy story", "woody", "buzz", "lightyear", "pixar"],
      collectionIds: [10194],
      movieIds: [718789]
    },
    {
      id: "madagascar",
      category: "universe",
      name: "Madagascar & Die Pinguine",
      icon: "🦁",
      description: "Alle Madagascar-Kinofilme zusammen mit dem Spin-Off Die Pinguine aus Madagascar",
      aliases: ["madagascar", "pinguine", "alex", "dreamworks", "animation"],
      collectionIds: [14740],
      movieIds: [270946]
    },
    {
      id: "minions",
      category: "universe",
      name: "Ich – Einfach unverbesserlich & Minions",
      icon: "💛",
      description: "Alle Gru-Abenteuer und die Minions-Spin-Offs in einer Familienwelt",
      aliases: ["minions", "gru", "ich einfach unverbesserlich", "despicable me"],
      collectionIds: [86066, 544669],
      movieIds: []
    },
    {
      id: "shrekworld",
      category: "universe",
      name: "Shrek & Der gestiefelte Kater",
      icon: "🟢",
      description: "Alle Shrek-Märchenabenteuer zusammen mit den Filmen rund um den gestiefelten Kater",
      aliases: ["shrek", "gestiefelte kater", "puss in boots", "dreamworks"],
      collectionIds: [2150, 94602],
      movieIds: []
    }
  ];

  // @ANCHOR: GENRES_SYNONYMS
  // --- Genre Definitionen (TMDB Offizielle IDs) ---
  const MOVIE_GENRES = {
    "Action": 28,
    "Abenteuer": 12,
    "Animation": 16,
    "Dokumentation": 99,
    "Drama": 18,
    "Familie": 10751,
    "Fantasy": 14,
    "Historie": 36,
    "Horror": 27,
    "Komödie": 35,
    "Kriegsfilm": 10752,
    "Krimi": 80,
    "Liebesfilm": 10749,
    "Musik": 10402,
    "Mystery": 9648,
    "Sci-Fi": 878,
    "Thriller": 53,
    "Western": 37,
  };

  const SERIES_GENRES = {
    "Action & Adventure": 10759,
    "Animation": 16,
    "Dokumentation": 99,
    "Drama": 18,
    "Familie": 10751,
    "Kids": 10762,
    "Komödie": 35,
    "Krimi": 80,
    "Mystery": 9648,
    "News": 10763,
    "Reality": 10764,
    "Sci-Fi & Fantasy": 10765,
    "Soap": 10766,
    "Talk": 10767,
    "War & Politics": 10768,
    "Western": 37,
  };

  const ALL_GENRE_ID_TO_NAME = { 10770: "TV-Film" };
  for (const [n, id] of Object.entries(MOVIE_GENRES)) ALL_GENRE_ID_TO_NAME[id] = n;
  for (const [n, id] of Object.entries(SERIES_GENRES)) ALL_GENRE_ID_TO_NAME[id] = n;

  // --- Automatische Genre-Synonym-Umschreibung (z.B. Fantasie -> Fantasy, Komödie -> Comedy/Komödie) ---
  const GENRE_SYNONYM_MAP = {
    "fantasie": { canonicalMovie: "Fantasy", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Fantasy" },
    "fantasy": { canonicalMovie: "Fantasy", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Fantasy" },
    "komoedie": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "komodie": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "komödie": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "comedie": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "comedy": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "lustig": { canonicalMovie: "Komödie", canonicalSeries: "Komödie", searchRewrite: "Comedy" },
    "scifi": { canonicalMovie: "Sci-Fi", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Science Fiction" },
    "sciencefiction": { canonicalMovie: "Sci-Fi", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Science Fiction" },
    "sci-fi": { canonicalMovie: "Sci-Fi", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Science Fiction" },
    "zukunft": { canonicalMovie: "Sci-Fi", canonicalSeries: "Sci-Fi & Fantasy", searchRewrite: "Science Fiction" },
    "abenteuer": { canonicalMovie: "Abenteuer", canonicalSeries: "Action & Adventure", searchRewrite: "Adventure" },
    "adventure": { canonicalMovie: "Abenteuer", canonicalSeries: "Action & Adventure", searchRewrite: "Adventure" },
    "aktion": { canonicalMovie: "Action", canonicalSeries: "Action & Adventure", searchRewrite: "Action" },
    "action": { canonicalMovie: "Action", canonicalSeries: "Action & Adventure", searchRewrite: "Action" },
    "krimi": { canonicalMovie: "Krimi", canonicalSeries: "Krimi", searchRewrite: "Crime" },
    "crime": { canonicalMovie: "Krimi", canonicalSeries: "Krimi", searchRewrite: "Crime" },
    "liebe": { canonicalMovie: "Liebesfilm", canonicalSeries: "Drama", searchRewrite: "Romance" },
    "liebesfilm": { canonicalMovie: "Liebesfilm", canonicalSeries: "Drama", searchRewrite: "Romance" },
    "romantik": { canonicalMovie: "Liebesfilm", canonicalSeries: "Drama", searchRewrite: "Romance" },
    "romance": { canonicalMovie: "Liebesfilm", canonicalSeries: "Drama", searchRewrite: "Romance" },
    "grusel": { canonicalMovie: "Horror", canonicalSeries: "Mystery", searchRewrite: "Horror" },
    "horror": { canonicalMovie: "Horror", canonicalSeries: "Mystery", searchRewrite: "Horror" },
    "krieg": { canonicalMovie: "Kriegsfilm", canonicalSeries: "War & Politics", searchRewrite: "War" },
    "kriegsfilm": { canonicalMovie: "Kriegsfilm", canonicalSeries: "War & Politics", searchRewrite: "War" },
    "war": { canonicalMovie: "Kriegsfilm", canonicalSeries: "War & Politics", searchRewrite: "War" },
    "doku": { canonicalMovie: "Dokumentation", canonicalSeries: "Dokumentation", searchRewrite: "Documentary" },
    "dokumentation": { canonicalMovie: "Dokumentation", canonicalSeries: "Dokumentation", searchRewrite: "Documentary" },
    "documentary": { canonicalMovie: "Dokumentation", canonicalSeries: "Dokumentation", searchRewrite: "Documentary" },
    "zeichentrick": { canonicalMovie: "Animation", canonicalSeries: "Animation", searchRewrite: "Animation" },
    "anime": { canonicalMovie: "Animation", canonicalSeries: "Animation", searchRewrite: "Anime" },
    "animation": { canonicalMovie: "Animation", canonicalSeries: "Animation", searchRewrite: "Animation" },
    "geschichte": { canonicalMovie: "Historie", canonicalSeries: "Drama", searchRewrite: "History" },
    "historie": { canonicalMovie: "Historie", canonicalSeries: "Drama", searchRewrite: "History" },
    "history": { canonicalMovie: "Historie", canonicalSeries: "Drama", searchRewrite: "History" },
    "familie": { canonicalMovie: "Familie", canonicalSeries: "Familie", searchRewrite: "Family" },
    "family": { canonicalMovie: "Familie", canonicalSeries: "Familie", searchRewrite: "Family" },
    "kinder": { canonicalMovie: "Familie", canonicalSeries: "Kids", searchRewrite: "Kids" },
    "kids": { canonicalMovie: "Familie", canonicalSeries: "Kids", searchRewrite: "Kids" },
    "musik": { canonicalMovie: "Musik", canonicalSeries: "Talk", searchRewrite: "Music" },
    "music": { canonicalMovie: "Musik", canonicalSeries: "Talk", searchRewrite: "Music" },
    "thriller": { canonicalMovie: "Thriller", canonicalSeries: "Mystery", searchRewrite: "Thriller" },
    "mystery": { canonicalMovie: "Mystery", canonicalSeries: "Mystery", searchRewrite: "Mystery" },
    "drama": { canonicalMovie: "Drama", canonicalSeries: "Drama", searchRewrite: "Drama" },
    "western": { canonicalMovie: "Western", canonicalSeries: "Western", searchRewrite: "Western" }
  };

  const FSK_OPTIONS = ["FSK 0", "FSK 6", "FSK 12", "FSK 16", "FSK 18", "FSK Keine Angabe"];

  // Passende Emojis für jedes Genre (Bot & Mini-App)
  const GENRE_EMOJIS = {
    "Action": "💥",
    "Action & Adventure": "💥",
    "Abenteuer": "🧭",
    "Animation": "🎨",
    "Dokumentation": "📽️",
    "Drama": "🎭",
    "Familie": "👨‍👩‍👧‍👦",
    "Kids": "🧸",
    "Fantasy": "🧙‍♂️",
    "Sci-Fi & Fantasy": "🛸",
    "Historie": "🏛️",
    "Horror": "👻",
    "Komödie": "😂",
    "Kriegsfilm": "🪖",
    "War & Politics": "🪖",
    "Krimi": "🕵️",
    "Liebesfilm": "❤️",
    "Musik": "🎵",
    "Mystery": "🔍",
    "Sci-Fi": "🚀",
    "Thriller": "🔪",
    "Western": "🤠",
    "News": "📰",
    "Reality": "📹",
    "Soap": "💞",
    "Talk": "🎙️"
  };

  function getGenreEmoji(genreName) {
    return GENRE_EMOJIS[genreName] || "🎞️";
  }

  // Epochen / Jahres-Filterbereiche
  const ERA_OPTIONS = [
    { id: "pre_1990", label: "Vor 1990", min: 0, max: 1989 },
    { id: "1990_1999", label: "1990 – 1999", min: 1990, max: 1999 },
    { id: "2000_2009", label: "2000 – 2009", min: 2000, max: 2009 },
    { id: "2010_2019", label: "2010 – 2019", min: 2010, max: 2019 },
    { id: "2020_plus", label: "2020+", min: 2020, max: 9999 }
  ];

  // Filmstudios (TMDB Production Companies / Networks) für Include/Exclude-Filter
  const STUDIO_OPTIONS = [
    { id: "marvel", label: "Marvel Studios", icon: "🛡️", companyIds: [420, 19551, 7505], match: ["marvel"] },
    { id: "disney", label: "Walt Disney", icon: "🏰", companyIds: [2, 6125], match: ["walt disney", "disney"] },
    { id: "pixar", label: "Pixar", icon: "💡", companyIds: [3], match: ["pixar"] },
    { id: "warner", label: "Warner Bros.", icon: "🎬", companyIds: [174, 12], match: ["warner", "new line"] },
    { id: "dc", label: "DC Studios", icon: "🦇", companyIds: [9993, 128064, 429], match: ["dc entertainment", "dc films", "dc studios", "dc comics"] },
    { id: "universal", label: "Universal Pictures", icon: "🌍", companyIds: [33], match: ["universal"] },
    { id: "paramount", label: "Paramount", icon: "🏔️", companyIds: [4], match: ["paramount"] },
    { id: "sony", label: "Sony / Columbia", icon: "🗽", companyIds: [5, 34, 559], match: ["sony", "columbia", "tristar"] },
    { id: "fox", label: "20th Century Studios", icon: "🔦", companyIds: [25, 127928], match: ["20th century", "twentieth century"] },
    { id: "a24", label: "A24", icon: "🅰️", companyIds: [41077], match: ["a24"] },
    { id: "blumhouse", label: "Blumhouse", icon: "🏚️", companyIds: [3172], match: ["blumhouse"] },
    { id: "lionsgate", label: "Lionsgate", icon: "🦁", companyIds: [1632], match: ["lionsgate"] },
    { id: "dreamworks", label: "DreamWorks", icon: "🌙", companyIds: [7, 521], match: ["dreamworks"] },
    { id: "ghibli", label: "Studio Ghibli", icon: "🌱", companyIds: [10342], match: ["ghibli"] },
    { id: "lucasfilm", label: "Lucasfilm", icon: "⚔️", companyIds: [1], match: ["lucasfilm"] },
    { id: "mgm", label: "MGM", icon: "🐾", companyIds: [21], match: ["metro-goldwyn-mayer", "mgm"] }
  ];

  // Streaming-Plattformen (TMDB Watch Providers DE) für Include/Exclude-Filter & Direkt-Öffnen-Buttons
  const PLATFORM_OPTIONS = [
    { id: "netflix", label: "Netflix", shortLabel: "Netflix", icon: "🔴", bg: "rgba(229,9,20,0.22)", border: "#e50914", providerIds: [8], match: ["netflix"], buildUrl: (q) => `https://www.netflix.com/search?q=${encodeURIComponent(q)}` },
    { id: "disneyplus", label: "Disney+", shortLabel: "Disney+", icon: "✨", bg: "rgba(0,114,210,0.22)", border: "#38bdf8", providerIds: [337], match: ["disney plus", "disney+"], buildUrl: (q) => `https://www.disneyplus.com/de-de/browse/search?q=${encodeURIComponent(q)}` },
    { id: "prime", label: "Amazon Prime Video", shortLabel: "Prime Video", icon: "📦", bg: "rgba(0,168,225,0.22)", border: "#00a8e1", providerIds: [9, 119], match: ["amazon prime", "prime video", "amazon video"], buildUrl: (q) => `https://www.amazon.de/s?k=${encodeURIComponent(q)}&i=instant-video` },
    { id: "appletv", label: "Apple TV+", shortLabel: "Apple TV+", icon: "🍎", bg: "rgba(255,255,255,0.14)", border: "#a1a1aa", providerIds: [350, 2], match: ["apple tv"], buildUrl: (q) => `https://tv.apple.com/de/search?term=${encodeURIComponent(q)}` },
    { id: "wow", label: "Sky / WOW", shortLabel: "WOW", icon: "🌌", bg: "rgba(16,185,129,0.2)", border: "#10b981", providerIds: [30, 170, 130], match: ["wow", "sky"], buildUrl: (q) => `https://www.wowtv.de/suche?q=${encodeURIComponent(q)}` },
    { id: "paramountplus", label: "Paramount+", shortLabel: "Paramount+", icon: "⛰️", bg: "rgba(37,99,235,0.22)", border: "#3b82f6", providerIds: [531], match: ["paramount+"], buildUrl: (q) => `https://www.paramountplus.com/de/search/?q=${encodeURIComponent(q)}` },
    { id: "crunchyroll", label: "Crunchyroll", shortLabel: "Crunchyroll", icon: "🍥", bg: "rgba(249,115,22,0.22)", border: "#f97316", providerIds: [283], match: ["crunchyroll"], buildUrl: (q) => `https://www.crunchyroll.com/de/search?q=${encodeURIComponent(q)}` },
    { id: "rtlplus", label: "RTL+", shortLabel: "RTL+", icon: "📺", bg: "rgba(236,72,153,0.2)", border: "#ec4899", providerIds: [298], match: ["rtl+"], buildUrl: (q) => `https://plus.rtl.de/suche?term=${encodeURIComponent(q)}` },
    { id: "joyn", label: "Joyn", shortLabel: "Joyn", icon: "🎉", bg: "rgba(168,85,247,0.2)", border: "#a855f7", providerIds: [304, 421], match: ["joyn"], buildUrl: (q) => `https://www.joyn.de/suche?q=${encodeURIComponent(q)}` },
    { id: "magentatv", label: "MagentaTV", shortLabel: "MagentaTV", icon: "🩷", bg: "rgba(226,0,116,0.22)", border: "#e20074", providerIds: [178], match: ["magentatv", "magenta"], buildUrl: (q) => `https://web.magentatv.de/suche?q=${encodeURIComponent(q)}` },
    { id: "ard_zdf", label: "ARD / ZDF", shortLabel: "Mediathek", icon: "🇩🇪", bg: "rgba(59,130,246,0.2)", border: "#60a5fa", providerIds: [219, 537], match: ["ard", "zdf"], buildUrl: (q) => `https://www.ardmediathek.de/suche/${encodeURIComponent(q)}` },
    { id: "mubi", label: "MUBI", shortLabel: "MUBI", icon: "🎞️", bg: "rgba(99,102,241,0.2)", border: "#6366f1", providerIds: [11], match: ["mubi"], buildUrl: (q) => `https://mubi.com/de/search/films?query=${encodeURIComponent(q)}` }
  ];

  function matchPlatformKeyword(textLower, keyword) {
    if (!textLower || !keyword) return false;
    const kw = String(keyword).toLowerCase().trim();
    if (!kw) return false;
    const escaped = kw.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const rx = new RegExp(`(?:^|[^a-z0-9äöüß])${escaped}(?:$|[^a-z0-9äöüß])`, "i");
    return rx.test(textLower);
  }

  function cleanAndDedupeProviderNames(rawProvidersStr) {
    if (!rawProvidersStr || rawProvidersStr === "Keine Angabe" || rawProvidersStr === "Derzeit keine Flatrate bekannt") {
      return [];
    }
    const rawParts = String(rawProvidersStr)
      .split(",")
      .map(s => s.trim())
      .filter(Boolean);
    const seen = new Set();
    const out = [];
    for (const part of rawParts) {
      let cleaned = part
        .replace(/\s+(?:standard\s+with\s+ads|basic\s+with\s+ads|with\s+ads|amazon\s+channel|apple\s+tv\s+channel|plus\s+channel|channel)$/i, "")
        .trim();
      const low = cleaned.toLowerCase();
      for (const pl of PLATFORM_OPTIONS) {
        if (pl.match.some(m => matchPlatformKeyword(low, m)) || low === pl.label.toLowerCase()) {
          cleaned = pl.shortLabel || pl.label;
          break;
        }
      }
      const key = cleaned.toLowerCase();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }

  // Anti-Troll-Guard: Erzeugt direkte "In Netflix öffnen", "In Disney+ öffnen" usw. Buttons
  // AUSSCHLIESSLICH für verifizierte Flatrate-/Abo-/Gratis-/Werbe-Anbieter (niemals still auf Leihen/Kaufen zurückfallen!)
  function classifyStreamingProviderButtons(details, opts = {}) {
    if (!details) return { flatrateButtons: [], paidOnlyButtons: [] };
    const cleanTitle = String(details.title || details.name || "").replace(/\s*\(\d{4}\)$/, "").trim();
    if (!cleanTitle) return { flatrateButtons: [], paidOnlyButtons: [] };

    const monetization = details.providerMonetization && typeof details.providerMonetization === "object"
      ? details.providerMonetization
      : null;

    const flatIds = new Set(
      monetization
        ? [
            ...(Array.isArray(monetization.flatrate) ? monetization.flatrate : []),
            ...(Array.isArray(monetization.free) ? monetization.free : []),
            ...(Array.isArray(monetization.ads) ? monetization.ads : [])
          ].map(Number).filter(n => Number.isFinite(n) && n > 0)
        : []
    );
    const freeIds = new Set(
      monetization
        ? [
            ...(Array.isArray(monetization.free) ? monetization.free : []),
            ...(Array.isArray(monetization.ads) ? monetization.ads : [])
          ].map(Number).filter(n => Number.isFinite(n) && n > 0)
        : []
    );
    const rentIds = new Set(
      monetization && Array.isArray(monetization.rent)
        ? monetization.rent.map(Number).filter(n => Number.isFinite(n) && n > 0)
        : []
    );
    const buyIds = new Set(
      monetization && Array.isArray(monetization.buy)
        ? monetization.buy.map(Number).filter(n => Number.isFinite(n) && n > 0)
        : []
    );

    const flatrateLower = String(details.providers || "").toLowerCase();
    const paidOnlyLower = String(details.paidOnlyProviders || "").toLowerCase();
    const allLower = String(details.allProviders || "").toLowerCase();
    const preferredSet = new Set(
      (Array.isArray(opts.preferredPlatformIds) ? opts.preferredPlatformIds : [])
        .map(x => String(x || "").toLowerCase().trim())
        .filter(Boolean)
    );

    const flatrateButtons = [];
    const paidOnlyButtons = [];

    for (const pl of PLATFORM_OPTIONS) {
      const idHitFlat = flatIds.size > 0 && pl.providerIds.some(id => flatIds.has(id));
      const idHitFree = freeIds.size > 0 && pl.providerIds.some(id => freeIds.has(id));
      const nameHitFlat = Boolean(
        flatrateLower &&
        flatrateLower !== "keine angabe" &&
        flatrateLower !== "derzeit keine flatrate bekannt" &&
        pl.match.some(m => matchPlatformKeyword(flatrateLower, m))
      );

      if (idHitFlat || nameHitFlat) {
        const isFreeOnly = idHitFree && !(monetization && Array.isArray(monetization.flatrate) && pl.providerIds.some(id => monetization.flatrate.includes(id)));
        flatrateButtons.push({
          id: pl.id,
          label: pl.label,
          shortLabel: pl.shortLabel || pl.label,
          icon: pl.icon || "📺",
          buttonText: `${pl.icon || "📺"} In ${pl.shortLabel || pl.label} öffnen`,
          url: pl.buildUrl(cleanTitle),
          bg: pl.bg || "rgba(229,9,20,0.2)",
          border: pl.border || "#e50914",
          isFlatrate: true,
          isPaidOnly: false,
          monetization: isFreeOnly ? "free" : "flatrate",
          badgeText: isFreeOnly ? "Gratis" : "Abo",
          isPreferred: preferredSet.has(pl.id)
        });
        continue;
      }

      const idHitRent = rentIds.size > 0 && pl.providerIds.some(id => rentIds.has(id));
      const idHitBuy = buyIds.size > 0 && pl.providerIds.some(id => buyIds.has(id));
      const nameHitPaidOnly = Boolean(
        paidOnlyLower && pl.match.some(m => matchPlatformKeyword(paidOnlyLower, m))
      );
      const nameHitAllFallback = Boolean(
        !monetization &&
        !paidOnlyLower &&
        allLower &&
        pl.match.some(m => matchPlatformKeyword(allLower, m))
      );

      if (idHitRent || idHitBuy || nameHitPaidOnly || nameHitAllFallback) {
        const badgeText = idHitRent && !idHitBuy
          ? "Nur Leihen"
          : (!idHitRent && idHitBuy ? "Nur Kaufen" : "Nur Leihen/Kaufen");
        paidOnlyButtons.push({
          id: pl.id,
          label: pl.label,
          shortLabel: pl.shortLabel || pl.label,
          icon: pl.icon || "💰",
          buttonText: `💰 ${pl.shortLabel || pl.label} (${badgeText})`,
          url: pl.buildUrl(cleanTitle),
          bg: "rgba(245,158,11,0.12)",
          border: "#f59e0b",
          isFlatrate: false,
          isPaidOnly: true,
          monetization: idHitRent && !idHitBuy ? "rent" : (!idHitRent && idHitBuy ? "buy" : "rent_buy"),
          badgeText,
          isPreferred: preferredSet.has(pl.id)
        });
      }
    }

    const sortPreferredFirst = (a, b) => Number(Boolean(b.isPreferred)) - Number(Boolean(a.isPreferred));
    flatrateButtons.sort(sortPreferredFirst);
    paidOnlyButtons.sort(sortPreferredFirst);

    return {
      flatrateButtons: flatrateButtons.slice(0, Number(opts.maxFlatrate) || 4),
      paidOnlyButtons: paidOnlyButtons.slice(0, Number(opts.maxPaidOnly) || 3)
    };
  }

  function buildStreamingProviderButtons(details, opts = {}) {
    return classifyStreamingProviderButtons(details, opts).flatrateButtons;
  }

  function buildPaidOnlyStreamingProviderButtons(details, opts = {}) {
    return classifyStreamingProviderButtons(details, opts).paidOnlyButtons;
  }

  function cycleIncludeExcludeSetting(settings, incKey, excKey, itemId) {
    settings[incKey] = Array.isArray(settings[incKey]) ? settings[incKey] : [];
    settings[excKey] = Array.isArray(settings[excKey]) ? settings[excKey] : [];
    if (settings[incKey].includes(itemId)) {
      settings[incKey] = settings[incKey].filter(x => x !== itemId);
      if (!settings[excKey].includes(itemId)) settings[excKey].push(itemId);
      return "excluded";
    }
    if (settings[excKey].includes(itemId)) {
      settings[excKey] = settings[excKey].filter(x => x !== itemId);
      return "neutral";
    }
    settings[incKey].push(itemId);
    return "included";
  }

  function setDirectIncludeExcludeSetting(settings, incKey, excKey, itemId, targetMode) {
    settings[incKey] = Array.isArray(settings[incKey]) ? settings[incKey] : [];
    settings[excKey] = Array.isArray(settings[excKey]) ? settings[excKey] : [];
    const val = String(itemId);
    if (targetMode === "include") {
      if (settings[incKey].includes(val)) {
        settings[incKey] = settings[incKey].filter(x => x !== val);
        return "neutral";
      }
      settings[excKey] = settings[excKey].filter(x => x !== val);
      settings[incKey].push(val);
      return "included";
    }
    if (targetMode === "exclude") {
      if (settings[excKey].includes(val)) {
        settings[excKey] = settings[excKey].filter(x => x !== val);
        return "neutral";
      }
      settings[incKey] = settings[incKey].filter(x => x !== val);
      settings[excKey].push(val);
      return "excluded";
    }
    settings[incKey] = settings[incKey].filter(x => x !== val);
    settings[excKey] = settings[excKey].filter(x => x !== val);
    return "neutral";
  }

  function isItemReleased(item) {
    if (!item) return false;
    if (item.hasLocalStream || item.vipQuality || Number(item.latest_stream_at || 0) > 0) return true;
    const rawDate = String(item.release_date || item.first_air_date || item.releaseDate || "").trim();
    if (!rawDate || rawDate === "Keine Angabe" || rawDate === "K.A.") return false;
    const todayStr = new Date().toISOString().slice(0, 10);
    return rawDate <= todayStr;
  }

  function resolveGenreIdsFromNames(genreNames, targetMedia = "both", strictForExclusion = false) {
    const ids = new Set();
    if (!Array.isArray(genreNames)) return ids;
    // Verlustbehaftete TV-Fallback-Genres (z.B. Liebesfilm/Historie -> Drama, Horror/Thriller -> Mystery, Musik -> Talk)
    // dürfen NIEMALS bei Ausschlüssen (without_genres) oder im Film-Kontext greifen, sonst werden alle Dramen/Mystery-Titel geblockt!
    const LOSSY_TV_FALLBACK_CANONICALS = new Set(["Drama", "Mystery", "Talk"]);
    for (const rawName of genreNames) {
      const name = String(rawName || "").trim();
      if (!name) continue;
      const directMovieId = MOVIE_GENRES[name] || 0;
      const directSeriesId = SERIES_GENRES[name] || 0;
      if (targetMedia !== "s" && directMovieId) ids.add(directMovieId);
      if (targetMedia !== "m" && directSeriesId) ids.add(directSeriesId);

      const norm = normalizeToken(name);
      const syn = GENRE_SYNONYM_MAP[norm] || GENRE_SYNONYM_MAP[name.toLowerCase()];
      if (syn) {
        if (targetMedia !== "s" && syn.canonicalMovie && MOVIE_GENRES[syn.canonicalMovie]) {
          ids.add(MOVIE_GENRES[syn.canonicalMovie]);
        }
        if (targetMedia !== "m" && syn.canonicalSeries && SERIES_GENRES[syn.canonicalSeries]) {
          const isLossyTvFallback =
            !directSeriesId &&
            LOSSY_TV_FALLBACK_CANONICALS.has(syn.canonicalSeries) &&
            syn.canonicalMovie !== syn.canonicalSeries;
          if (!isLossyTvFallback || (!strictForExclusion && targetMedia === "s")) {
            ids.add(SERIES_GENRES[syn.canonicalSeries]);
          }
        }
      }
      if (name === "Action & Adventure") {
        if (targetMedia !== "s") { ids.add(28); ids.add(12); }
        if (targetMedia !== "m") ids.add(10759);
      } else if (name === "Sci-Fi & Fantasy") {
        if (targetMedia !== "s") { ids.add(878); ids.add(14); }
        if (targetMedia !== "m") ids.add(10765);
      } else if (name === "Science Fiction" || name === "Sci-Fi") {
        if (targetMedia !== "s") ids.add(878);
        if (targetMedia !== "m") ids.add(10765);
      } else if (name === "Fantasy") {
        if (targetMedia !== "s") ids.add(14);
        if (targetMedia !== "m") ids.add(10765);
      } else if (name === "War & Politics" || name === "Kriegsfilm") {
        if (targetMedia !== "s") ids.add(10752);
        if (targetMedia !== "m") ids.add(10768);
      }
    }
    return ids;
  }

  const PLATFORM_ID_ALIASES = {
    disney: "disneyplus",
    apple: "appletv",
    sky: "wow",
    paramount: "paramountplus",
    rtl: "rtlplus",
    magenta: "magentatv",
    ard: "ard_zdf",
    zdf: "ard_zdf"
  };

  function normalizePlatformId(pid) {
    const clean = String(pid || "").trim().toLowerCase();
    return PLATFORM_ID_ALIASES[clean] || clean;
  }

  const VALID_MOVIE_GENRE_IDS = new Set([...Object.values(MOVIE_GENRES).map(Number), 10770]);
  const VALID_SERIES_GENRE_IDS = new Set(Object.values(SERIES_GENRES).map(Number));

  // Verhindert ungültige TMDb /discover-Abfragen (z.B. Film-Genre-ID 28 an /discover/tv -> immer 0 Treffer!)
  function mapExplicitGenreIdForMedia(rawGenreId, isMovie = true) {
    const clean = String(rawGenreId || "").trim();
    if (!clean || clean === "all" || clean === "random_all") return [];
    const num = Number(clean);
    if (!Number.isFinite(num) || num <= 0) return [];
    if (isMovie) {
      if (VALID_MOVIE_GENRE_IDS.has(num)) return [num];
      if (num === 10759) return [28, 12]; // Action & Adventure -> Action | Abenteuer
      if (num === 10765) return [878, 14]; // Sci-Fi & Fantasy -> Sci-Fi | Fantasy
      if (num === 10768) return [10752]; // War & Politics -> Kriegsfilm
      if (num === 10762) return [10751, 16]; // Kids -> Familie | Animation
      return [];
    } else {
      if (VALID_SERIES_GENRE_IDS.has(num)) return [num];
      if (num === 28 || num === 12) return [10759]; // Action / Abenteuer -> Action & Adventure
      if (num === 878 || num === 14) return [10765]; // Sci-Fi / Fantasy -> Sci-Fi & Fantasy
      if (num === 10752) return [10768]; // Kriegsfilm -> War & Politics
      if (num === 27 || num === 53) return [9648]; // Horror / Thriller -> Mystery (nächste gültige TV-Genre-ID)
      if (num === 10749 || num === 36) return [18]; // Liebesfilm / Historie -> Drama
      return [];
    }
  }

  function buildTmdbStudioAndPlatformParams(userSettings, isMovie = true, explicitGenreId = "all") {
    let params = "";
    const todayStr = new Date().toISOString().slice(0, 10);
    const showUnreleased = Boolean(userSettings && userSettings.showUnreleased);
    const mappedExplicitGenreIds = mapExplicitGenreIdForMedia(explicitGenreId, isMovie);
    const explicitCompanyId = userSettings && userSettings.explicitCompanyId
      ? String(userSettings.explicitCompanyId).trim()
      : "";

    if (!userSettings || userSettings.filtersActive === false) {
      if (mappedExplicitGenreIds.length > 0) params += `&with_genres=${mappedExplicitGenreIds.join("|")}`;
      if (explicitCompanyId) params += `&with_companies=${encodeURIComponent(explicitCompanyId)}`;
      if (!showUnreleased) {
        params += isMovie ? `&primary_release_date.lte=${todayStr}` : `&first_air_date.lte=${todayStr}`;
      }
      return params;
    }

    const incStudios = Array.isArray(userSettings.includedStudios) ? userSettings.includedStudios : [];
    const excStudios = Array.isArray(userSettings.excludedStudios) ? userSettings.excludedStudios : [];
    const incPlatforms = Array.isArray(userSettings.includedPlatforms) ? userSettings.includedPlatforms.map(normalizePlatformId) : [];
    const excPlatforms = Array.isArray(userSettings.excludedPlatforms) ? userSettings.excludedPlatforms.map(normalizePlatformId) : [];
    const incGenres = Array.isArray(userSettings.includedGenres) ? userSettings.includedGenres : [];
    const excGenres = Array.isArray(userSettings.excludedGenres) ? userSettings.excludedGenres : [];
    const incEras = Array.isArray(userSettings.includedEras) ? userSettings.includedEras : [];
    const excEras = Array.isArray(userSettings.excludedEras) ? userSettings.excludedEras : [];
    const incFsk = Array.isArray(userSettings.includedFsk) ? userSettings.includedFsk : [];
    const excFsk = Array.isArray(userSettings.excludedFsk) ? userSettings.excludedFsk : [];

    const targetMedia = isMovie ? "m" : "s";
    const resolvedIncGenreIds = resolveGenreIdsFromNames(incGenres, targetMedia, false);
    for (const mgid of mappedExplicitGenreIds) resolvedIncGenreIds.add(mgid);
    if (resolvedIncGenreIds.size > 0) {
      // TMDb v3: Pipe (|) bei with_genres = OR (mindestens eines der gewählten Genres), sortiert für maximalen Edge-Cache-Hit
      params += `&with_genres=${Array.from(resolvedIncGenreIds).sort((a, b) => a - b).join("|")}`;
    }
    const resolvedExcGenreIds = resolveGenreIdsFromNames(excGenres, targetMedia, true);
    // Explizit gewählte Genres (Header/Include) gewinnen immer gegen Hintergrund-Ausschlüsse!
    for (const incId of resolvedIncGenreIds) resolvedExcGenreIds.delete(incId);
    if (resolvedExcGenreIds.size > 0) {
      // TMDb v3: Komma (,) bei without_genres = schließt jedes genannte Genre einzeln aus
      params += `&without_genres=${Array.from(resolvedExcGenreIds).sort((a, b) => a - b).join(",")}`;
    }
    if (incStudios.length > 0 || explicitCompanyId) {
      const ids = STUDIO_OPTIONS.filter(s => incStudios.includes(s.id)).flatMap(s => s.companyIds);
      if (explicitCompanyId) ids.push(explicitCompanyId);
      const uniqIncComp = Array.from(new Set(ids.map(String))).sort();
      if (uniqIncComp.length > 0) params += `&with_companies=${uniqIncComp.join("|")}`;
    }
    if (excStudios.length > 0) {
      const ids = Array.from(new Set(STUDIO_OPTIONS.filter(s => excStudios.includes(s.id)).flatMap(s => s.companyIds).map(String))).sort();
      // TMDb v3: Pipe (|) = OR (jedes Studio/Sub-Label einzeln ausschließen; Komma würde erfordern, dass ALLE IDs gleichzeitig im Film vorkommen!)
      if (ids.length > 0) params += `&without_companies=${ids.join("|")}`;
    }
    if (incPlatforms.length > 0 || excPlatforms.length > 0) {
      params += `&watch_region=DE`;
      if (incPlatforms.length > 0) {
        const ids = Array.from(new Set(PLATFORM_OPTIONS.filter(p => incPlatforms.includes(p.id)).flatMap(p => p.providerIds).map(String))).sort();
        if (ids.length > 0) {
          // Offizielle TMDB Discover-API: with_watch_monetization_types verhindert kostenpflichtige Kauf-/Leih-Titel bei Prime/AppleTV+
          params += `&with_watch_providers=${ids.join("|")}&with_watch_monetization_types=flatrate|free|ads`;
        }
      }
      if (excPlatforms.length > 0) {
        const ids = Array.from(new Set(PLATFORM_OPTIONS.filter(p => excPlatforms.includes(p.id)).flatMap(p => p.providerIds).map(String))).sort();
        if (ids.length > 0) params += `&without_watch_providers=${ids.join("|")}`;
      }
    }
    if (isMovie && (incFsk.length > 0 || excFsk.length > 0)) {
      const allFskMap = [
        { label: "FSK 0", cert: "0" },
        { label: "FSK 6", cert: "6" },
        { label: "FSK 12", cert: "12" },
        { label: "FSK 16", cert: "16" },
        { label: "FSK 18", cert: "18" }
      ];
      let allowedCerts = incFsk.length > 0
        ? allFskMap.filter(f => incFsk.includes(f.label)).map(f => f.cert)
        : allFskMap.map(f => f.cert);
      if (excFsk.length > 0) {
        const blocked = new Set(allFskMap.filter(f => excFsk.includes(f.label)).map(f => f.cert));
        allowedCerts = allowedCerts.filter(c => !blocked.has(c));
      }
      if (allowedCerts.length > 0 && allowedCerts.length < allFskMap.length) {
        params += `&certification_country=DE&certification=${allowedCerts.join("|")}`;
      }
      if (excFsk.includes("FSK 18")) {
        params += `&include_adult=false`;
      }
    }
    const activeEras = incEras.length > 0
      ? ERA_OPTIONS.filter(e => incEras.includes(e.id) && !excEras.includes(e.id))
      : (excEras.length > 0 ? ERA_OPTIONS.filter(e => !excEras.includes(e.id)) : []);
    if (activeEras.length > 0) {
      const minYr = Math.max(1900, Math.min(...activeEras.map(e => e.min)));
      const maxYr = Math.max(...activeEras.map(e => e.max));
      const minDate = `${minYr}-01-01`;
      if (maxYr >= 9000 && showUnreleased) {
        params += isMovie
          ? `&primary_release_date.gte=${minDate}`
          : `&first_air_date.gte=${minDate}`;
      } else {
        const maxDate = (maxYr >= 9000 || (!showUnreleased && `${maxYr}-12-31` > todayStr)) ? todayStr : `${maxYr}-12-31`;
        params += isMovie
          ? `&primary_release_date.gte=${minDate}&primary_release_date.lte=${maxDate}`
          : `&first_air_date.gte=${minDate}&first_air_date.lte=${maxDate}`;
      }
    } else if (!showUnreleased) {
      params += isMovie ? `&primary_release_date.lte=${todayStr}` : `&first_air_date.lte=${todayStr}`;
    }
    return params;
  }

  function matchesStudioAndPlatformFilter(details, userSettings) {
    if (!details || !userSettings || userSettings.filtersActive === false) return true;
    const incStudios = Array.isArray(userSettings.includedStudios) ? userSettings.includedStudios : [];
    const excStudios = Array.isArray(userSettings.excludedStudios) ? userSettings.excludedStudios : [];
    const incPlatforms = Array.isArray(userSettings.includedPlatforms) ? userSettings.includedPlatforms.map(normalizePlatformId) : [];
    const excPlatforms = Array.isArray(userSettings.excludedPlatforms) ? userSettings.excludedPlatforms.map(normalizePlatformId) : [];

    const hasStudioMeta = Array.isArray(details.studiosList) || Boolean(details.studios && details.studios !== "Keine Angabe");
    const studioIds = new Set((details.studiosList || []).map(s => Number(s.id)));
    const studioText = String(details.studios || "").toLowerCase();
    const matchStudioOpt = (opt) => {
      if (opt.companyIds.some(cid => studioIds.has(Number(cid)))) return true;
      return opt.match.some(m => studioText.includes(m));
    };

    if (excStudios.length > 0 && hasStudioMeta) {
      const isExc = STUDIO_OPTIONS.filter(s => excStudios.includes(s.id)).some(matchStudioOpt);
      if (isExc) return false;
    }
    if (incStudios.length > 0 && hasStudioMeta) {
      const isInc = STUDIO_OPTIONS.filter(s => incStudios.includes(s.id)).some(matchStudioOpt);
      if (!isInc) return false;
    }

    const hasProvMeta = Array.isArray(details.providerIds) || Boolean((details.allProviders || details.providers) && (details.allProviders || details.providers) !== "Derzeit keine Flatrate bekannt");
    const provIds = new Set((details.providerIds || []).map(Number));
    const provText = String(details.allProviders || details.providers || "").toLowerCase();
    const matchPlatformOpt = (opt) => {
      if (opt.providerIds.some(pid => provIds.has(Number(pid)))) return true;
      return opt.match.some(m => matchPlatformKeyword(provText, m));
    };

    if (excPlatforms.length > 0 && hasProvMeta) {
      const isExc = PLATFORM_OPTIONS.filter(p => excPlatforms.includes(p.id)).some(matchPlatformOpt);
      if (isExc) return false;
    }
    if (incPlatforms.length > 0 && hasProvMeta) {
      const isInc = PLATFORM_OPTIONS.filter(p => incPlatforms.includes(p.id)).some(matchPlatformOpt);
      if (!isInc) return false;
    }

    return true;
  }

  const PLACEHOLDER_POSTER = "https://images.unsplash.com/photo-1489599849927-2ee91cede3ba?w=500&q=80";

  // @ANCHOR: CACHE_STATS
  // In-Memory Cache & State-Speicher (minimiert Cloudflare KV & TMDB API Calls drastisch!)
  // Im Browser-Simulator (AI Studio Vorschau) werden D1-/Playlist-/Import-Einträge automatisch über F5-Reloads hinweg persistiert.
  const SANDBOX_MEM_STORAGE_KEY = "__tma_sandbox_d1_memory_v1__";
  // Blitzschnelle O(1)/Sampled-RAM-Schätzung (ohne JSON.stringify-CPU-Overhead!) für striktes 128-MB-Edge-Isolate-Budget
  function estimateWorkerRamBytes(val, depth = 0) {
    if (val === null || val === undefined) return 8;
    const t = typeof val;
    if (t === "string") return 40 + val.length * 2;
    if (t === "number" || t === "boolean") return 16;
    if (t !== "object") return 32;
    if (depth >= 2) {
      if (Array.isArray(val)) return 64 + val.length * 48;
      return 128;
    }
    if (Array.isArray(val)) {
      const len = val.length;
      if (len === 0) return 64;
      const sampleCount = Math.min(len, 12);
      let sampleBytes = 0;
      const step = len <= sampleCount ? 1 : Math.floor(len / sampleCount);
      let taken = 0;
      for (let i = 0; i < len && taken < sampleCount; i += step, taken++) {
        sampleBytes += estimateWorkerRamBytes(val[i], depth + 1);
      }
      return 64 + Math.round((sampleBytes / Math.max(1, taken)) * len);
    }
    const keys = Object.keys(val);
    const kLen = keys.length;
    if (kLen === 0) return 64;
    const sampleKeys = Math.min(kLen, 16);
    let sampleBytes = 0;
    const step = kLen <= sampleKeys ? 1 : Math.floor(kLen / sampleKeys);
    let taken = 0;
    for (let i = 0; i < kLen && taken < sampleKeys; i += step, taken++) {
      const k = keys[i];
      sampleBytes += 32 + k.length * 2 + estimateWorkerRamBytes(val[k], depth + 1);
    }
    return 64 + Math.round((sampleBytes / Math.max(1, taken)) * kLen);
  }

  function computeFastStringSig(str) {
    const s = String(str || "");
    let h1 = 2166136261;
    let h2 = 5381;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      h1 ^= c;
      h1 = Math.imul(h1, 16777619);
      h2 = (Math.imul(h2, 33) ^ c) >>> 0;
    }
    return `${s.length}:${(h1 >>> 0).toString(36)}:${(h2 >>> 0).toString(36)}`;
  }

  const memoryFallback = (() => {
    const map = new Map();
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    if (!isBrowserSandbox) {
      // Free-Plan Edge-RAM-Schutz (128MB Limit): striktes Eintrags- UND Byte-Budget (max. 10 MB / 900 Einträge / 384 KB pro Eintrag)
      const MAX_WORKER_MEM_ENTRIES = 900;
      const MAX_WORKER_MEM_BYTES = 10 * 1024 * 1024;
      const TARGET_EVICT_BYTES = Math.round(MAX_WORKER_MEM_BYTES * 0.75);
      const MAX_SINGLE_MEM_ENTRY_BYTES = 384 * 1024;
      const PROTECTED_KEYS = new Set([
        "TG_WEBHOOK_SECURITY_CONFIG_V1",
        "TG_VIDEO_COVER_MODE",
        "TG_WORKER_SPEED_PROFILE",
        "bot_username",
        "auto_ingest_chats_ram",
        "d1_has_tg_export_placeholders"
      ]);
      const sizeMap = new Map();
      let totalApproxBytes = 0;
      const origSetWorker = map.set.bind(map);
      const origDelWorker = map.delete.bind(map);
      const origClearWorker = map.clear.bind(map);

      map.delete = (k) => {
        const prevSz = sizeMap.get(k) || 0;
        if (prevSz > 0) {
          totalApproxBytes = Math.max(0, totalApproxBytes - prevSz);
          sizeMap.delete(k);
        }
        return origDelWorker(k);
      };
      map.clear = () => {
        sizeMap.clear();
        totalApproxBytes = 0;
        return origClearWorker();
      };
      map.set = (k, v) => {
        const entryBytes = estimateWorkerRamBytes(v) + (String(k || "").length * 2 + 48);
        // Übergroße Objekte (> 384 KB, z. B. riesiger Gesamt-Katalog-Preseed) niemals dauerhaft im Isolate-Heap pinnen!
        if (!PROTECTED_KEYS.has(k) && entryBytes > MAX_SINGLE_MEM_ENTRY_BYTES) {
          if (map.has(k)) map.delete(k);
          return map;
        }
        if (map.has(k)) {
          const prevSz = sizeMap.get(k) || 0;
          totalApproxBytes = Math.max(0, totalApproxBytes - prevSz);
          sizeMap.delete(k);
          origDelWorker(k);
        }
        if (map.size >= MAX_WORKER_MEM_ENTRIES || (totalApproxBytes + entryBytes) > MAX_WORKER_MEM_BYTES) {
          let evicted = 0;
          for (const existingKey of map.keys()) {
            if (PROTECTED_KEYS.has(existingKey)) continue;
            const prevSz = sizeMap.get(existingKey) || 0;
            totalApproxBytes = Math.max(0, totalApproxBytes - prevSz);
            sizeMap.delete(existingKey);
            origDelWorker(existingKey);
            evicted++;
            if (map.size < (MAX_WORKER_MEM_ENTRIES - 80) && (totalApproxBytes + entryBytes) <= TARGET_EVICT_BYTES) {
              break;
            }
          }
        }
        sizeMap.set(k, entryBytes);
        totalApproxBytes += entryBytes;
        return origSetWorker(k, v);
      };
      map.getApproxBytes = () => totalApproxBytes;
      return map;
    }

    const shouldPersistKey = (k) => {
      const s = String(k || "");
      return (
        s.startsWith("d1_") ||
        s.startsWith("user_") ||
        s.startsWith("folders_") ||
        s.startsWith("u_bundle_") ||
        s.startsWith("settings_") ||
        s.startsWith("json_import_") ||
        s.startsWith("tma_")
      ) && !s.endsWith("_ts") && !s.includes("_saved_ts_") && !s.includes("_lookup_cache");
    };

    try {
      const raw = localStorage.getItem(SANDBOX_MEM_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const [k, v] of parsed) {
            map.set(k, v);
          }
        }
      }
    } catch (e) {}

    let saveTimer = null;
    const scheduleSandboxPersist = () => {
      if (saveTimer) return;
      saveTimer = setTimeout(() => {
        saveTimer = null;
        try {
          const entriesToSave = [];
          for (const [k, v] of map.entries()) {
            if (shouldPersistKey(k) && !(v instanceof Set) && !(v instanceof Map)) {
              entriesToSave.push([k, v]);
            }
          }
          localStorage.setItem(SANDBOX_MEM_STORAGE_KEY, JSON.stringify(entriesToSave));
        } catch (e) {}
      }, 250);
    };

    const origSet = map.set.bind(map);
    const origDelete = map.delete.bind(map);
    const origClear = map.clear.bind(map);
    map.set = (k, v) => {
      const res = origSet(k, v);
      if (shouldPersistKey(k)) scheduleSandboxPersist();
      return res;
    };
    map.delete = (k) => {
      const res = origDelete(k);
      if (shouldPersistKey(k)) scheduleSandboxPersist();
      return res;
    };
    map.clear = () => {
      origClear();
      try { localStorage.removeItem(SANDBOX_MEM_STORAGE_KEY); } catch (e) {}
    };
    return map;
  })();
  let tmdbCacheApproxBytes = 0;
  const tmdbCache = (() => {
    const map = new Map();
    const MAX_TMDB_CACHE_ENTRIES = 240;
    const origSet = map.set.bind(map);
    const origDelete = map.delete.bind(map);
    const origClear = map.clear.bind(map);
    map.delete = (k) => {
      const prev = map.get(k);
      if (prev && typeof prev.sz === "number" && prev.sz > 0) {
        tmdbCacheApproxBytes = Math.max(0, tmdbCacheApproxBytes - prev.sz);
      }
      return origDelete(k);
    };
    map.clear = () => {
      tmdbCacheApproxBytes = 0;
      return origClear();
    };
    map.set = (k, v) => {
      if (map.has(k)) {
        map.delete(k);
      } else if (map.size >= MAX_TMDB_CACHE_ENTRIES) {
        let evicted = 0;
        for (const oldKey of map.keys()) {
          map.delete(oldKey);
          evicted++;
          if (evicted >= 32) break;
        }
      }
      if (v && typeof v.sz === "number" && v.sz > 0) {
        tmdbCacheApproxBytes += v.sz;
      }
      return origSet(k, v);
    };
    return map;
  })();
  const tmdbMemoryCache = tmdbCache;
  const externalFallbackCache = (() => {
    const map = new Map();
    const MAX_EXT_CACHE_ENTRIES = 300;
    const origSet = map.set.bind(map);
    map.set = (k, v) => {
      if (map.has(k)) {
        map.delete(k);
      } else if (map.size >= MAX_EXT_CACHE_ENTRIES) {
        let evicted = 0;
        for (const oldKey of map.keys()) {
          map.delete(oldKey);
          evicted++;
          if (evicted >= 40) break;
        }
      }
      return origSet(k, v);
    };
    return map;
  })();

  // Globale String-Normalisierung für exakte und Teil-Vergleiche (verhindert ReferenceError in allen Worker- & Fallback-Scopes)
  function normalizeCompareString(str) {
    return String(str || "")
      .toLowerCase()
      .replace(/½/g, " 1 2 ")
      .replace(/\b1\/2\b/g, " 1 2 ")
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/&/g, " and ")
      .replace(/[^a-z0-9\s]/g, " ")
      .replace(/\b(?:ii)\b/g, "2")
      .replace(/\b(?:iii)\b/g, "3")
      .replace(/\b(?:iv)\b/g, "4")
      .replace(/\b(?:v)\b/g, "5")
      .replace(/\b(?:vi)\b/g, "6")
      .replace(/\b(?:vii)\b/g, "7")
      .replace(/\b(?:viii)\b/g, "8")
      .replace(/\b(?:ix)\b/g, "9")
      .replace(/\b(?:x)\b/g, "10")
      .replace(/\s+/g, " ")
      .trim();
  }
  if (typeof globalThis !== "undefined") {
    globalThis.normalizeCompareString = normalizeCompareString;
    globalThis.externalFallbackCache = externalFallbackCache;
    globalThis.__workerMemoryFallback = memoryFallback;
  }

  const MAX_TMDB_CACHE_ENTRIES = 220;
  const MAX_TMDB_CACHE_BYTES = 4 * 1024 * 1024;
  const MAX_TMDB_SINGLE_BYTES = 192 * 1024;

  function getCachedTmdb(key) {
    const entry = tmdbCache.get(key);
    if (!entry) return null;
    if (Date.now() > entry.exp) {
      tmdbCache.delete(key);
      return null;
    }
    // Echtes LRU-Refresh: häufig genutzte Titel bleiben im heißen L1-Cache
    tmdbCache.delete(key);
    tmdbCache.set(key, entry);
    return entry.val;
  }

  function setCachedTmdb(key, val, ttlMs = 1800000) {
    const now = Date.now();
    const sz = estimateWorkerRamBytes(val) + 64;
    if (sz > MAX_TMDB_SINGLE_BYTES) return val;
    if (tmdbCache.has(key)) {
      tmdbCache.delete(key);
    }
    if (tmdbCache.size >= MAX_TMDB_CACHE_ENTRIES || (tmdbCacheApproxBytes + sz) > MAX_TMDB_CACHE_BYTES) {
      for (const [k, ent] of tmdbCache.entries()) {
        if (!ent || now > ent.exp || tmdbCache.size >= MAX_TMDB_CACHE_ENTRIES || (tmdbCacheApproxBytes + sz) > (MAX_TMDB_CACHE_BYTES * 0.75)) {
          tmdbCache.delete(k);
        } else {
          break;
        }
      }
    }
    tmdbCache.set(key, { val, exp: now + ttlMs, sz });
    return val;
  }

  // URL-Parameter inkl. Klammern ( ) sicher kodieren, damit Markdown-Links niemals bei "(Marvel)" o.ä. abbrechen!
  function safeEncodeParam(str) {
    return encodeURIComponent(String(str || ""))
      .replace(/\(/g, "%28")
      .replace(/\)/g, "%29")
      .replace(/'/g, "%27")
      .replace(/\*/g, "%2A");
  }

  // Kürzt überlange Ländernamen für saubere einzeilige Darstellung
  function shortenCountry(countryStr) {
    if (!countryStr || countryStr === "Keine Angabe") return "k.A.";
    const map = {
      "United States of America": "USA",
      "United Kingdom": "UK",
      "Germany": "Deutschland",
      "France": "Frankreich",
      "South Korea": "Südkorea",
      "Russian Federation": "Russland",
      "People's Republic of China": "China"
    };
    return map[countryStr] || countryStr;
  }

  // Prüft, ob es sich um eine Gruppe oder einen Kanal handelt ("✖️ Beenden" wird NUR dort angezeigt!)
  function registerChatType(chatObj) {
    if (chatObj && chatObj.id && chatObj.type) {
      memoryFallback.set(`chat_type_${chatObj.id}`, chatObj.type);
    }
  }

  function isGroupOrChannelChat(chatId) {
    const t = memoryFallback.get(`chat_type_${chatId}`);
    if (t) return t === "group" || t === "supergroup" || t === "channel";
    return Number(chatId) < 0;
  }

  function buildFooterRow(chatId, includeMainMenu = true) {
    const row = [];
    if (includeMainMenu) {
      row.push({ text: "🏠 Hauptmenü", callback_data: "main_menu" });
    }
    if (isGroupOrChannelChat(chatId)) {
      row.push({ text: "✖️ Beenden", callback_data: "close_bot_msg" });
    }
    return row;
  }

  // In-Memory Statistik-Puffer für das Admin-Panel (/stats xyz)
  const runtimeStats = {
    dayKey: new Date().toISOString().slice(0, 10),
    tmdbCalls: 0,
    telegramCalls: 0,
    translatorCalls: 0,
    kvReads: 0,
    kvWrites: 0,
    d1Reads: 0,
    d1Writes: 0,
    d1Hits: 0,
    searchQueries: 0,
    randomSearches: 0,
    similarSearches: 0,
    lastSearchTerms: []
  };

  function checkStatsDayRollover() {
    const today = new Date().toISOString().slice(0, 10);
    if (runtimeStats.dayKey !== today) {
      runtimeStats.dayKey = today;
      runtimeStats.tmdbCalls = 0;
      runtimeStats.telegramCalls = 0;
      runtimeStats.translatorCalls = 0;
      runtimeStats.kvReads = 0;
      runtimeStats.kvWrites = 0;
      runtimeStats.d1Reads = 0;
      runtimeStats.d1Writes = 0;
      runtimeStats.d1Hits = 0;
      runtimeStats.searchQueries = 0;
      runtimeStats.randomSearches = 0;
      runtimeStats.similarSearches = 0;
    }
  }

  function trackStat(metric, extraTerm = null) {
    checkStatsDayRollover();
    if (typeof runtimeStats[metric] === "number") {
      runtimeStats[metric] += 1;
    }
    if (extraTerm) {
      const clean = String(extraTerm).trim().slice(0, 40);
      if (clean) {
        runtimeStats.lastSearchTerms = [
          clean,
          ...runtimeStats.lastSearchTerms.filter(t => t !== clean)
        ].slice(0, 5);
      }
    }
  }

  const KV_EMPTY_SENTINEL = "__KV_NULL_SENTINEL__";
  const kvDirtyBuffer = new Map();

  function resolveKvBinding(env, bindingName = "MOVIE_SAVED") {
    if (!env) return null;
    if (bindingName === "MY_KV") {
      if (env.MY_KV && typeof env.MY_KV.get === "function") return env.MY_KV;
      if (env.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function") return env.MOVIE_SAVED;
      if (env.KV && typeof env.KV.get === "function") return env.KV;
      return null;
    }
    if (env.MOVIE_SAVED && typeof env.MOVIE_SAVED.get === "function") return env.MOVIE_SAVED;
    if (env.KV && typeof env.KV.get === "function") return env.KV;
    if (env.MY_KV && typeof env.MY_KV.get === "function") return env.MY_KV;
    return null;
  }

  function stableJsonStringify(val) {
    if (val === null || val === undefined) return "null";
    if (typeof val !== "object") return JSON.stringify(val);
    if (Array.isArray(val)) return `[${val.map(stableJsonStringify).join(",")}]`;
    const keys = Object.keys(val).sort();
    return `{${keys.map(k => `${JSON.stringify(k)}:${stableJsonStringify(val[k])}`).join(",")}}`;
  }

  function countKvSubrequest() {
    incrementInvocationSubrequests(1);
  }

  async function kvCachedGetRaw(env, key, bindingName = "MOVIE_SAVED", options = {}) {
    const cleanKey = String(key || "");
    if (!cleanKey) return null;
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const bypassMemoryCache = Boolean(options?.bypassMemoryCache);
    if (!bypassMemoryCache && kvDirtyBuffer.has(cleanKey)) {
      return kvDirtyBuffer.get(cleanKey).valueStr;
    }
    const cacheKey = `kv_raw_${cleanKey}`;
    const cacheTsKey = `kv_raw_ts_${cleanKey}`;
    const kv = resolveKvBinding(env, bindingName);
    const hasRealKv = Boolean(kv && typeof kv.get === "function");
    if (!bypassMemoryCache && memoryFallback.has(cacheKey)) {
      const cached = memoryFallback.get(cacheKey);
      if (isBrowserSandbox || !hasRealKv) {
        return cached === KV_EMPTY_SENTINEL ? null : cached;
      }
      const cachedAt = Number(memoryFallback.get(cacheTsKey) || 0);
      const defaultTtl = cached === KV_EMPTY_SENTINEL ? 5000 : 15000;
      const rawTtl = options?.ttlMs;
      const ttlMs = (rawTtl !== undefined && rawTtl !== null && rawTtl !== "" && Number.isFinite(Number(rawTtl)))
        ? Math.max(0, Number(rawTtl))
        : defaultTtl;
      if (ttlMs > 0 && cachedAt > 0 && (Date.now() - cachedAt) < ttlMs) {
        return cached === KV_EMPTY_SENTINEL ? null : cached;
      }
    }
    try {
      if (hasRealKv) {
        if (typeof getInvocationSubrequests === "function" && getInvocationSubrequests() >= 48) {
          if (memoryFallback.has(cacheKey)) {
            const stale = memoryFallback.get(cacheKey);
            return stale === KV_EMPTY_SENTINEL ? null : stale;
          }
          return null;
        }
        trackStat("kvReads");
        countKvSubrequest();
        const raw = await kv.get(cleanKey);
        const now = Date.now();
        if (raw !== null && raw !== undefined) {
          const strVal = typeof raw === "string" ? raw : JSON.stringify(raw);
          memoryFallback.set(cacheKey, strVal);
          memoryFallback.set(cacheTsKey, now);
          // Nur 24-Byte-Signatur statt vollständigem String-Duplikat speichern (halbiert KV-RAM-Verbrauch!)
          memoryFallback.set(`kv_last_saved_${cleanKey}`, computeFastStringSig(strVal));
          return strVal;
        }
        memoryFallback.set(cacheKey, KV_EMPTY_SENTINEL);
        memoryFallback.set(cacheTsKey, now);
        return null;
      }
    } catch (e) {}
    return null;
  }

  async function kvStageWrite(env, key, rawOrObj, options = {}) {
    const cleanKey = String(key || "");
    if (!cleanKey) return false;
    const valueStr = typeof rawOrObj === "string" ? rawOrObj : JSON.stringify(rawOrObj);
    const valueSig = computeFastStringSig(valueStr);
    const cacheKey = `kv_raw_${cleanKey}`;
    const cacheTsKey = `kv_raw_ts_${cleanKey}`;
    const lastSavedKey = `kv_last_saved_${cleanKey}`;
    memoryFallback.set(cacheKey, valueStr);
    memoryFallback.set(cacheTsKey, Date.now());

    const forceWrite = Boolean(options.forceKvWrite || options.flushNow);
    if (!forceWrite && memoryFallback.get(lastSavedKey) === valueSig) {
      kvDirtyBuffer.delete(cleanKey);
      return false;
    }

    const prev = kvDirtyBuffer.get(cleanKey);
    const now = Date.now();
    const nextEntry = {
      key: cleanKey,
      valueStr,
      valueSig,
      bindingName: options.bindingName || prev?.bindingName || "MOVIE_SAVED",
      expirationTtl: options.expirationTtl || prev?.expirationTtl || null,
      periodicOnly: options.periodicOnly !== undefined ? Boolean(options.periodicOnly) : Boolean(prev?.periodicOnly),
      dirtyCount: (prev?.dirtyCount || 0) + 1,
      firstDirtiedAt: prev?.firstDirtiedAt || now,
      updatedAt: now
    };
    if (!kvDirtyBuffer.has(cleanKey) && kvDirtyBuffer.size >= 60) {
      for (const [oldK, oldV] of kvDirtyBuffer.entries()) {
        if (oldV?.periodicOnly) {
          kvDirtyBuffer.delete(oldK);
          if (kvDirtyBuffer.size < 50) break;
        }
      }
    }
    kvDirtyBuffer.set(cleanKey, nextEntry);

    if (options.flushNow === true) {
      await flushDirtyKvBatch(env, { keys: [cleanKey], force: true });
    }
    return true;
  }

  async function kvStageDelete(env, key, bindingName = "MOVIE_SAVED") {
    const cleanKey = String(key || "");
    if (!cleanKey) return;
    kvDirtyBuffer.delete(cleanKey);
    memoryFallback.set(`kv_raw_${cleanKey}`, KV_EMPTY_SENTINEL);
    memoryFallback.set(`kv_raw_ts_${cleanKey}`, Date.now());
    memoryFallback.delete(`kv_last_saved_${cleanKey}`);
    try {
      const kv = resolveKvBinding(env, bindingName);
      if (kv && typeof kv.delete === "function") {
        if (typeof getInvocationSubrequests === "function" && getInvocationSubrequests() >= 48) {
          return;
        }
        countKvSubrequest();
        await kv.delete(cleanKey).catch(() => {});
      }
    } catch (e) {}
  }

  async function flushDirtyKvBatch(env, options = {}) {
    if (!kvDirtyBuffer.size) return 0;
    const force = Boolean(options.force);
    const targetKeys = Array.isArray(options.keys) && options.keys.length > 0 ? new Set(options.keys.map(String)) : null;
    const now = Date.now();
    const entriesToFlush = [];

    for (const [k, entry] of kvDirtyBuffer.entries()) {
      if (targetKeys && !targetKeys.has(k)) continue;
      if (!force && entry.periodicOnly) {
        const ageMs = now - (entry.firstDirtiedAt || now);
        if ((entry.dirtyCount || 0) < 15 && ageMs < 45000) {
          continue;
        }
      }
      const lastSavedKey = `kv_last_saved_${entry.key}`;
      const entrySig = entry.valueSig || computeFastStringSig(entry.valueStr);
      if (!force && memoryFallback.get(lastSavedKey) === entrySig) {
        kvDirtyBuffer.delete(entry.key);
        continue;
      }
      entriesToFlush.push({ entry, lastSavedKey, entrySig });
    }

    if (!entriesToFlush.length) return 0;

    // Cloudflare Free Plan (50 Subrequests Limit): Nur so viele KV-Puts absenden wie noch Budget übrig ist;
    // verbleibende Dirty-Einträge bleiben sicher in kvDirtyBuffer für den nächsten Request.
    const maxKvPutsAllowed = typeof getInvocationSubrequests === "function"
      ? Math.max(0, 48 - getInvocationSubrequests())
      : entriesToFlush.length;
    if (maxKvPutsAllowed <= 0) return 0;
    const batchToWrite = entriesToFlush.slice(0, maxKvPutsAllowed);

    let writtenCount = 0;
    await Promise.allSettled(batchToWrite.map(async ({ entry, lastSavedKey, entrySig }) => {
      kvDirtyBuffer.delete(entry.key);
      const kv = resolveKvBinding(env, entry.bindingName);
      if (!kv || typeof kv.put !== "function") return;
      const putOpts = entry.expirationTtl && Number(entry.expirationTtl) >= 60
        ? { expirationTtl: Number(entry.expirationTtl) }
        : undefined;
      try {
        trackStat("kvWrites");
        countKvSubrequest();
        if (putOpts) {
          await kv.put(entry.key, entry.valueStr, putOpts);
        } else {
          await kv.put(entry.key, entry.valueStr);
        }
        memoryFallback.set(lastSavedKey, entrySig);
        writtenCount += 1;
      } catch (_kvPutErr) {
        if (!kvDirtyBuffer.has(entry.key)) {
          kvDirtyBuffer.set(entry.key, entry);
        }
      }
    }));

    return writtenCount;
  }

  async function getActiveTiers(env) {
    const isBrowserSandbox = typeof localStorage !== "undefined" && typeof window !== "undefined";
    const cachedTs = Number(memoryFallback.get("admin_active_tiers_ts") || 0);
    if (memoryFallback.has("admin_active_tiers") && (isBrowserSandbox || (Date.now() - cachedTs) < 60000)) {
      return memoryFallback.get("admin_active_tiers");
    }
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof getEntityFromD1 === "function") {
      try {
        const fromD1 = await getEntityFromD1(env, "admin_active_tiers", 3650 * 86400000, { ramTtlMs: 60000 });
        if (fromD1 && typeof fromD1 === "object") {
          const parsed = { ...DEFAULT_ACTIVE_TIERS, ...fromD1 };
          memoryFallback.set("admin_active_tiers", parsed);
          memoryFallback.set("admin_active_tiers_ts", Date.now());
          return parsed;
        }
      } catch (e) {}
    }
    if (!hasD1 || !memoryFallback.get("admin_active_tiers_kv_checked")) {
      if (hasD1) {
        memoryFallback.set("admin_active_tiers_kv_checked", true);
      }
      try {
        const raw = await kvCachedGetRaw(env, "admin_active_tiers", "MOVIE_SAVED", { ttlMs: 300000 });
        if (raw) {
          const parsed = { ...DEFAULT_ACTIVE_TIERS, ...JSON.parse(raw) };
          memoryFallback.set("admin_active_tiers", parsed);
          memoryFallback.set("admin_active_tiers_ts", Date.now());
          if (hasD1 && typeof saveEntityToD1 === "function") {
            saveEntityToD1(env, "admin_active_tiers", "config", parsed).catch(() => {});
          }
          return parsed;
        }
      } catch (e) {}
    }
    const fallbackTiers = { ...DEFAULT_ACTIVE_TIERS };
    memoryFallback.set("admin_active_tiers", fallbackTiers);
    memoryFallback.set("admin_active_tiers_ts", Date.now());
    return fallbackTiers;
  }

  async function saveActiveTiers(env, tiersObj) {
    const merged = { ...DEFAULT_ACTIVE_TIERS, ...tiersObj };
    memoryFallback.set("admin_active_tiers", merged);
    memoryFallback.set("admin_active_tiers_ts", Date.now());
    const hasD1 = typeof getRawD1Binding === "function" && Boolean(getRawD1Binding(env));
    if (hasD1 && typeof saveEntityToD1 === "function") {
      await saveEntityToD1(env, "admin_active_tiers", "config", merged);
      return merged;
    }
    await kvStageWrite(env, "admin_active_tiers", merged, { bindingName: "MOVIE_SAVED", flushNow: true });
    return merged;
  }

  // --- Transparente D1 At-Rest Verschlüsselung (AES-256-GCM + HKDF-SHA256 + AAD, abwärtskompatibel) ---
  const D1_AT_REST_PREFIX = "tp1enc:";
  const D1_AT_REST_KEY_CACHE = new Map();
  const D1_AT_REST_ENC = new TextEncoder();
  const D1_AT_REST_DEC = new TextDecoder();
  const D1_AT_REST_SALT = D1_AT_REST_ENC.encode("teleport-d1-at-rest-salt-v1");
  const D1_AT_REST_INFO = D1_AT_REST_ENC.encode("teleport-d1-at-rest-aes256gcm-v1");

  function d1AtRestBytesToB64u(bytes) {
    let bin = "";
    const chunk = 8192;
    for (let i = 0; i < bytes.length; i += chunk) {
      const sub = bytes.subarray(i, Math.min(i + chunk, bytes.length));
      bin += String.fromCharCode.apply(null, sub);
    }
    return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }

  function d1AtRestB64uToBytes(str) {
    let norm = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
    while (norm.length % 4) norm += "=";
    const bin = atob(norm);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function d1AtRestGetCandidateSecrets(env) {
    if (!env || typeof env !== "object") return [];
    const rawList = [
      env.D1_ENCRYPTION_KEY,
      env.USER_ID_PEPPER,
      env.TELEPORT_SESSION_SECRET,
      env.TELEGRAM_BOT_TOKEN,
      env.BOT_TOKEN
    ];
    const seen = new Set();
    const out = [];
    for (const item of rawList) {
      const s = typeof item === "string" ? item.trim() : "";
      if (s && !seen.has(s)) {
        seen.add(s);
        out.push(s);
      }
    }
    return out;
  }

  async function d1AtRestDeriveKeyFromSecret(secretStr) {
    if (!secretStr || typeof crypto === "undefined" || !crypto.subtle) return null;
    const rawBytes = D1_AT_REST_ENC.encode(secretStr);
    const digest = await crypto.subtle.digest("SHA-256", rawBytes);
    const fp = Array.from(new Uint8Array(digest).subarray(0, 16))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    const cached = D1_AT_REST_KEY_CACHE.get(fp);
    if (cached) return cached;
    const baseKey = await crypto.subtle.importKey("raw", rawBytes, "HKDF", false, ["deriveKey"]);
    const aesKey = await crypto.subtle.deriveKey(
      { name: "HKDF", hash: "SHA-256", salt: D1_AT_REST_SALT, info: D1_AT_REST_INFO },
      baseKey,
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"]
    );
    if (D1_AT_REST_KEY_CACHE.size >= 8) {
      const firstKey = D1_AT_REST_KEY_CACHE.keys().next().value;
      if (firstKey !== undefined) D1_AT_REST_KEY_CACHE.delete(firstKey);
    }
    D1_AT_REST_KEY_CACHE.set(fp, aesKey);
    return aesKey;
  }

  async function d1EncryptAtRestText(env, value, aadContext = "default") {
    if (value === null || value === undefined) return value;
    const str = String(value);
    if (!str || str.startsWith(D1_AT_REST_PREFIX)) return str;
    const secrets = d1AtRestGetCandidateSecrets(env);
    if (secrets.length === 0) {
      throw new Error("D1_AT_REST_KEY_MISSING");
    }
    try {
      const key = await d1AtRestDeriveKeyFromSecret(secrets[0]);
      if (!key) throw new Error("D1_AT_REST_KEY_DERIVE_FAILED");
      const iv = new Uint8Array(12);
      crypto.getRandomValues(iv);
      const aad = D1_AT_REST_ENC.encode("tp1d1:" + String(aadContext || "default"));
      const ctBuf = await crypto.subtle.encrypt(
        { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
        key,
        D1_AT_REST_ENC.encode(str)
      );
      const ctBytes = new Uint8Array(ctBuf);
      const packed = new Uint8Array(12 + ctBytes.length);
      packed.set(iv, 0);
      packed.set(ctBytes, 12);
      return D1_AT_REST_PREFIX + d1AtRestBytesToB64u(packed);
    } catch {
      throw new Error("D1_AT_REST_ENCRYPT_FAILED");
    }
  }

  async function d1DecryptAtRestText(env, value, aadContext = "default") {
    if (value === null || value === undefined) return value;
    const str = String(value);
    if (!str || !str.startsWith(D1_AT_REST_PREFIX)) return str;
    try {
      const secrets = d1AtRestGetCandidateSecrets(env);
      if (secrets.length === 0) return "";
      const packed = d1AtRestB64uToBytes(str.slice(D1_AT_REST_PREFIX.length));
      if (packed.length < 28) return "";
      const iv = packed.subarray(0, 12);
      const ct = packed.subarray(12);
      const aad = D1_AT_REST_ENC.encode("tp1d1:" + String(aadContext || "default"));
      for (const sec of secrets) {
        try {
          const key = await d1AtRestDeriveKeyFromSecret(sec);
          if (!key) continue;
          const ptBuf = await crypto.subtle.decrypt(
            { name: "AES-GCM", iv, additionalData: aad, tagLength: 128 },
            key,
            ct
          );
          return D1_AT_REST_DEC.decode(ptBuf);
        } catch {}
      }
      return "";
    } catch {
      return "";
    }
  }

  async function d1EncryptAtRestJson(env, value, aadContext = "default") {
    if (value === null || value === undefined) return value;
    const rawStr = typeof value === "string" ? value : JSON.stringify(value);
    return await d1EncryptAtRestText(env, rawStr, aadContext);
  }

  async function d1DecryptAtRestJson(env, rawValue, aadContext = "default", fallback = null) {
    if (rawValue === null || rawValue === undefined || rawValue === "") return fallback;
    try {
      const dec = await d1DecryptAtRestText(env, String(rawValue), aadContext);
      if (!dec) return fallback;
      return JSON.parse(dec);
    } catch {
      return fallback;
    }
  }

  if (typeof globalThis !== "undefined") {
    globalThis.d1EncryptAtRestText = d1EncryptAtRestText;
    globalThis.d1DecryptAtRestText = d1DecryptAtRestText;
    globalThis.d1EncryptAtRestJson = d1EncryptAtRestJson;
    globalThis.d1DecryptAtRestJson = d1DecryptAtRestJson;
  }
