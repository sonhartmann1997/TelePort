import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { pathToFileURL } from "node:url";

const rootDir = process.cwd();
const workerBuildPath = path.join(rootDir, "build", "worker.js");

function extractMdV2HelpersFromSource() {
  const src = fs.readFileSync(path.join(rootDir, "worker-modules", "02-parser-ingester.js"), "utf8");
  const startMarker = "// --- Telegram Bot API MarkdownV2 Helpers";
  const endMarker = "// Kürzt bereits gerendertes Telegram-HTML";
  const startIdx = src.indexOf(startMarker);
  const endIdx = src.indexOf(endMarker);
  assert.ok(startIdx >= 0 && endIdx > startIdx, "MarkdownV2 helpers section must exist in 02-parser-ingester.js");
  const snippet = src.slice(startIdx, endIdx);
  const factory = new Function(
    "prepareTelegramHtmlPayload",
    `${snippet}\nreturn { escapeMdV2, escapeMdV2Url, escapeMdV2Code, formatMdV2Link, formatMdV2ExpandableQuote, stripMdV2ToPlainText, estimateMdV2VisibleLength, prepareTelegramMessagePayload };`
  );
  return factory((raw: string) => ({ text: `HTML:${raw}`, parse_mode: "HTML" }));
}

test("MarkdownV2 escaping covers all 18 Telegram reserved characters without over-escaping normal chars", () => {
  const { escapeMdV2, escapeMdV2Url, escapeMdV2Code, formatMdV2Link } = extractMdV2HelpersFromSource();

  const escaped = escapeMdV2("Keanu Reeves (John Wick 4) - 8.5/10! [Action_Hero] #1 + *star* ~test~ `code` >a=b|c{d}.");
  assert.equal(
    escaped,
    "Keanu Reeves \\(John Wick 4\\) \\- 8\\.5/10\\! \\[Action\\_Hero\\] \\#1 \\+ \\*star\\* \\~test\\~ \\`code\\` \\>a\\=b\\|c\\{d\\}\\."
  );
  assert.equal(escapeMdV2("Personen & Cast: 2026"), "Personen & Cast: 2026");
  assert.equal(escapeMdV2Url("https://example.com/a_(b)\\c"), "https://example.com/a_(b\\)\\\\c");
  assert.equal(escapeMdV2Code("foo`bar\\baz"), "foo\\`bar\\\\baz");
  assert.equal(
    formatMdV2Link("Matrix (1999)", "https://t.me/mybot?start=sdet_m_603", true),
    "*[Matrix \\(1999\\)](https://t.me/mybot?start=sdet_m_603)*"
  );
});

test("MarkdownV2 expandable blockquote (Bot API 7.4+) supports 4,096-char budget and falls back cleanly on overflow", () => {
  const { formatMdV2ExpandableQuote, estimateMdV2VisibleLength, stripMdV2ToPlainText, prepareTelegramMessagePayload } =
    extractMdV2HelpersFromSource();

  const quote = formatMdV2ExpandableQuote("Zeile 1 mit Punkt.\nZeile 2 (Klammern) & 100%!", 200);
  assert.ok(quote.startsWith("**>"), "Expandable blockquote must start with **>");
  assert.ok(quote.endsWith("||"), "Expandable blockquote must end with ||");
  assert.ok(quote.includes("\n>"), "Subsequent lines must be prefixed with >");
  assert.ok(quote.includes("Punkt\\."), "Dots inside blockquote must be escaped");
  assert.ok(quote.includes("\\(Klammern\\)"), "Parentheses inside blockquote must be escaped");

  const plain = stripMdV2ToPlainText(`👤 *Keanu Reeves*\n${quote}`, 500);
  assert.ok(!plain.includes("\\."), "Plain fallback must unescape MarkdownV2 backslashes");
  assert.ok(!plain.includes("**>"), "Plain fallback must strip expandable quote markers");
  assert.ok(plain.includes("Zeile 1 mit Punkt."), "Plain fallback must preserve readable text");

  // 4,096-char budget allows long >1,800-char biographies natively in MarkdownV2
  const longBio = formatMdV2ExpandableQuote("Biografie ".repeat(220), 2100);
  const ok4096 = prepareTelegramMessagePayload(`👤 *Keanu Reeves*\n${longBio}`, 4094, "MarkdownV2");
  assert.equal(ok4096.parse_mode, "MarkdownV2");
  assert.ok(estimateMdV2VisibleLength(ok4096.text) > 1500, "4,096-char mode must preserve >1,500 chars without truncation");
  assert.ok(estimateMdV2VisibleLength(ok4096.text) <= 4094);

  const huge = `👤 *${"A".repeat(4500)}*`;
  const overflowPayload = prepareTelegramMessagePayload(huge, 4094, "MarkdownV2");
  assert.equal(overflowPayload.parse_mode, undefined);
  assert.ok(overflowPayload.text.length <= 4094);

  const legacyHtml = prepareTelegramMessagePayload("*Legacy*", 1020);
  assert.equal(legacyHtml.parse_mode, "HTML");
});

test("Bot API 10 4096-char MarkdownV2 suite: Cast portrait, role filter, movie card, episode detail, inline portraits, similar carousel, zero Telegra.ph", async (t) => {
  if (!fs.existsSync(workerBuildPath)) {
    t.skip("build/worker.js not built yet");
    return;
  }

  const workerMod = await import(`${pathToFileURL(workerBuildPath).href}?t=${Date.now()}`);
  const worker = workerMod.default;
  assert.equal(typeof worker?.fetch, "function");

  const tgCalls: Array<{ method: string; body: Record<string, any> }> = [];
  const telegraphUrlsHit: string[] = [];
  const origFetch = globalThis.fetch;

  const longBio = ("Keanu Charles Reeves ist ein kanadischer Schauspieler, Regisseur und Produzent. ".repeat(22)).trim();
  const longMovieOverview = ("In einer dystopischen Zukunft erkennt der Programmierer Thomas A. Anderson alias Neo, dass die Realität eine Simulation namens Matrix ist. ".repeat(14)).trim();

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes("telegra.ph")) {
      telegraphUrlsHit.push(url);
      return new Response(JSON.stringify({ ok: false, error: "TELEGRAPH_FORBIDDEN" }), { status: 500 });
    }

    if (url.includes("api.themoviedb.org/3/person/6384")) {
      return new Response(
        JSON.stringify({
          id: 6384,
          name: "Keanu Reeves",
          known_for_department: "Acting",
          profile_path: "/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg",
          biography: longBio,
          birthday: "1964-09-02",
          place_of_birth: "Beirut, Lebanon",
          combined_credits: {
            cast: [
              { id: 603, media_type: "movie", title: "Matrix", release_date: "1999-03-31", vote_average: 8.2, vote_count: 25000, popularity: 95 },
              { id: 245891, media_type: "movie", title: "John Wick", release_date: "2014-10-22", vote_average: 7.4, vote_count: 19000, popularity: 88 }
            ],
            crew: [
              { id: 76544, media_type: "movie", title: "Man of Tai Chi", job: "Director", release_date: "2013-07-05", vote_average: 6.1, vote_count: 900, popularity: 40 }
            ]
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/movie/603/recommendations")) {
      return new Response(
        JSON.stringify({
          results: [
            { id: 27205, title: "Inception", release_date: "2010-07-16", vote_average: 8.4, poster_path: "/inception.jpg", overview: "Träume in Träumen." },
            { id: 2666, title: "Dark City", release_date: "1998-02-27", vote_average: 7.4, poster_path: "/darkcity.jpg", overview: "Eine Stadt ohne Sonne." }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/movie/603/similar")) {
      return new Response(JSON.stringify({ results: [] }), { status: 200, headers: { "Content-Type": "application/json" } });
    }

    if (url.includes("api.themoviedb.org/3/movie/603")) {
      return new Response(
        JSON.stringify({
          id: 603,
          title: "Matrix",
          original_title: "The Matrix",
          tagline: "Willkommen in der wirklichen Welt.",
          release_date: "1999-03-31",
          vote_average: 8.2,
          runtime: 136,
          poster_path: "/matrix_poster.jpg",
          backdrop_path: "/matrix_backdrop.jpg",
          overview: longMovieOverview,
          genres: [{ id: 28, name: "Action" }, { id: 878, name: "Science Fiction" }],
          production_companies: [
            { id: 174, name: "Warner Bros. Pictures" },
            { id: 79, name: "Village Roadshow Pictures" }
          ],
          production_countries: [{ iso_3166_1: "US", name: "USA" }],
          "watch/providers": {
            results: {
              DE: {
                flatrate: [{ provider_id: 8, provider_name: "Netflix" }]
              }
            }
          },
          credits: {
            cast: [{ id: 6384, name: "Keanu Reeves" }, { id: 2975, name: "Laurence Fishburne" }],
            crew: [{ id: 9340, name: "Lana Wachowski", job: "Director" }]
          },
          release_dates: { results: [{ iso_3166_1: "DE", release_dates: [{ certification: "16" }] }] },
          videos: { results: [{ site: "YouTube", type: "Trailer", key: "m8e-FF8MsqU" }] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/movie/27205")) {
      return new Response(
        JSON.stringify({
          id: 27205,
          title: "Inception",
          release_date: "2010-07-16",
          vote_average: 8.4,
          runtime: 148,
          poster_path: "/inception.jpg",
          overview: "Dom Cobb dringt in die Träume anderer ein.",
          genres: [{ id: 878, name: "Science Fiction" }],
          credits: { cast: [{ id: 6193, name: "Leonardo DiCaprio" }], crew: [{ id: 525, name: "Christopher Nolan", job: "Director" }] },
          videos: { results: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/movie/2666")) {
      return new Response(
        JSON.stringify({
          id: 2666,
          title: "Dark City",
          release_date: "1998-02-27",
          vote_average: 7.4,
          runtime: 100,
          poster_path: "/darkcity.jpg",
          overview: "John Murdoch erwacht ohne Erinnerung in einer dunklen Metropole.",
          genres: [{ id: 878, name: "Science Fiction" }],
          credits: { cast: [{ id: 17328, name: "Rufus Sewell" }], crew: [{ id: 19956, name: "Alex Proyas", job: "Director" }] },
          videos: { results: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/tv/1399/season/1")) {
      return new Response(
        JSON.stringify({
          season_number: 1,
          name: "Staffel 1",
          episodes: [
            {
              episode_number: 1,
              season_number: 1,
              name: "Der Winter naht",
              air_date: "2011-04-17",
              vote_average: 8.1,
              runtime: 62,
              still_path: "/ep1_still.jpg",
              overview: "Lord Eddard Stark erfährt vom Tod von Jon Arryn und empfängt König Robert Baratheon auf Winterfell."
            },
            {
              episode_number: 2,
              season_number: 1,
              name: "Der Königsweg",
              air_date: "2011-04-24",
              vote_average: 7.9,
              runtime: 56,
              still_path: "/ep2_still.jpg",
              overview: "Während Bran um sein Leben kämpft, bricht Ned Stark mit seinen Töchtern Richtung Königsmund auf."
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/tv/1399")) {
      return new Response(
        JSON.stringify({
          id: 1399,
          name: "Game of Thrones",
          original_name: "Game of Thrones",
          tagline: "Winter Is Coming",
          first_air_date: "2011-04-17",
          vote_average: 8.4,
          status: "Ended",
          number_of_seasons: 2,
          number_of_episodes: 20,
          poster_path: "/got_poster.jpg",
          backdrop_path: "/got_backdrop.jpg",
          overview: "Adelshäuser kämpfen um den Eisernen Thron.",
          seasons: [
            { season_number: 1, name: "Staffel 1", episode_count: 10 },
            { season_number: 2, name: "Staffel 2", episode_count: 10 }
          ],
          production_countries: [{ iso_3166_1: "US", name: "USA" }],
          genres: [{ id: 18, name: "Drama" }],
          credits: { cast: [], crew: [] },
          videos: { results: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/collection/10")) {
      return new Response(
        JSON.stringify({
          id: 10,
          name: "Matrix Filmreihe",
          overview: "Die legendäre Cyberpunk-Trilogie über die Befreiung der Menschheit aus der Maschinen-Simulation.",
          poster_path: "/matrix_col_poster.jpg",
          backdrop_path: "/matrix_col_backdrop.jpg",
          parts: [
            { id: 603, title: "Matrix", release_date: "1999-03-31", vote_average: 8.2, popularity: 95 },
            { id: 604, title: "Matrix Reloaded", release_date: "2003-05-15", vote_average: 7.0, popularity: 70 }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/discover/movie")) {
      return new Response(
        JSON.stringify({
          page: 1,
          total_pages: 1,
          results: [
            { id: 27205, title: "Inception", release_date: "2010-07-16", vote_average: 8.4, poster_path: "/inception.jpg", genre_ids: [28, 878] },
            { id: 2666, title: "Dark City", release_date: "1998-02-27", vote_average: 7.4, poster_path: "/darkcity.jpg", genre_ids: [28, 878] }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.themoviedb.org/3/search/multi")) {
      return new Response(
        JSON.stringify({
          page: 1,
          total_pages: 1,
          total_results: 2,
          results: [
            {
              id: 6384,
              media_type: "person",
              name: "Keanu Reeves",
              profile_path: "/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg",
              known_for_department: "Acting",
              popularity: 120.5,
              known_for: [{ title: "Matrix" }, { title: "John Wick" }]
            },
            {
              id: 999001,
              media_type: "movie",
              title: "Keanu Reeves: Pop Messiah",
              release_date: "2023-01-01",
              vote_average: 6.5,
              popularity: 8.0,
              genre_ids: [99]
            }
          ]
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    if (url.includes("api.telegram.org/bot")) {
      const method = url.split("/").pop()?.split("?")[0] || "unknown";
      let body: Record<string, any> = {};
      if (init?.body && typeof init.body === "string") {
        try {
          body = JSON.parse(init.body);
        } catch {
          body = {};
        }
      }
      tgCalls.push({ method, body });
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 700 + tgCalls.length, username: "teleport_test_bot" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }

    return new Response("Not mocked", { status: 404 });
  }) as typeof fetch;

  const waitPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      waitPromises.push(Promise.resolve(p).catch(() => {}));
    }
  };
  const env = {
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_FOR_LOCAL_UNIT_TESTS_ONLY",
    BOT_USERNAME: "teleport_test_bot",
    TMDB_BEARER_TOKEN: "test_tmdb_bearer",
    WEBHOOK_SECRET: "unit_test_secret_1234",
    WEBHOOK_URL: "https://teleport.example.workers.dev"
  };

  async function postUpdate(update: Record<string, any>) {
    const req = new Request("https://teleport.example.workers.dev/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "unit_test_secret_1234"
      },
      body: JSON.stringify(update)
    });
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 200);
    await Promise.all(waitPromises.splice(0));
  }

  try {
    // 1. Cast Profile (/start per_6384_m_603) -> 4,096-char MarkdownV2 + link_preview_options HD portrait above text
    await postUpdate({
      update_id: 991001,
      message: {
        message_id: 10,
        from: { id: 555001, first_name: "Tester" },
        chat: { id: 555001, type: "private", first_name: "Tester" },
        text: "/start per_6384_m_603"
      }
    });

    const castMsg1 = tgCalls.find((c) => c.method === "sendMessage" && String(c.body.text || "").includes("Keanu Reeves"));
    assert.ok(castMsg1, "Cast profile MUST use 4,096-char sendMessage with link_preview_options");
    assert.equal(castMsg1.body.parse_mode, "MarkdownV2");
    assert.equal(castMsg1.body.link_preview_options?.url, "https://image.tmdb.org/t/p/h632/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg");
    assert.equal(castMsg1.body.link_preview_options?.prefer_large_media, true);
    assert.equal(castMsg1.body.link_preview_options?.show_above_text, true);
    assert.ok(String(castMsg1.body.text).length > 1300, "Full >1,300-char biography must fit without 1,024-char photo truncation");
    assert.ok(String(castMsg1.body.text).includes("**>") && String(castMsg1.body.text).includes("||"), "Expandable blockquote required");

    // 2. Person Name Search (/search Keanu Reeves) -> opens Cast portrait card directly + smedia_only fallback button
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991002,
      message: {
        message_id: 11,
        from: { id: 555001, first_name: "Tester" },
        chat: { id: 555001, type: "private", first_name: "Tester" },
        text: "/search Keanu Reeves"
      }
    });

    const castMsg2 = tgCalls.find((c) => (c.method === "editMessageText" || c.method === "sendMessage") && String(c.body.text || "").includes("Keanu Reeves") && String(c.body.text || "").includes("Bekannt aus"));
    assert.ok(castMsg2, "Searching an actor's name MUST show Cast portrait card (edited in-place or sent)");
    assert.equal(castMsg2.body.parse_mode, "MarkdownV2");
    assert.equal(castMsg2.body.link_preview_options?.url, "https://image.tmdb.org/t/p/h632/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg");
    assert.ok(JSON.stringify(castMsg2.body.reply_markup || {}).includes("smedia_only"));

    // 3. Filmography Role Filter (pfilt_role_6384_crew_m_603) -> edits in-place and shows only Director credits
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991003,
      callback_query: {
        id: "cb_991003",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 702, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Keanu" },
        data: "pfilt_role_6384_crew_m_603"
      }
    });

    const crewEdit = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Filmografie"));
    assert.ok(crewEdit, "Role filter MUST edit message in-place");
    assert.equal(crewEdit.body.parse_mode, "MarkdownV2");
    assert.ok(String(crewEdit.body.text).includes("Man of Tai Chi"), "Crew filter must include directed title");
    assert.ok(!String(crewEdit.body.text).includes("John Wick"), "Crew filter must exclude acting-only titles");
    assert.ok(!JSON.stringify(crewEdit.body.reply_markup || {}).includes("pfilt_vip_"), "Non-VIP MUST NOT see ★ VIP filter button in filmography");

    // 4. Movie Card (/start m_603) -> Zero-Flicker in-place morph + richly clickable metadata + Zero VIP Leak for non-VIP
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991004,
      message: {
        message_id: 12,
        from: { id: 555001, first_name: "Tester" },
        chat: { id: 555001, type: "private", first_name: "Tester" },
        text: "/start m_603"
      }
    });

    const movieCard = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Matrix") && String(c.body.text || "").includes("Beschreibung"));
    assert.ok(movieCard, "Movie detail card MUST morph loadingMsgId in-place via editMessageText");
    assert.equal(
      tgCalls.some((c) => c.method === "deleteMessage" && c.body.message_id === movieCard.body.message_id),
      false,
      "Zero-flicker morph MUST NOT delete the morphed loading placeholder"
    );
    assert.equal(movieCard.body.parse_mode, "MarkdownV2");
    assert.equal(movieCard.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/matrix_poster.jpg");
    assert.equal(movieCard.body.link_preview_options?.show_above_text, true);
    const movieCardText = String(movieCard.body.text || "");
    assert.ok(movieCardText.length > 1300, "Movie card must render full >1,300-char overview without 1,024-char truncation");
    assert.ok(!movieCardText.toLowerCase().includes("telegraph"), "Movie card must have zero Telegraph references");
    assert.ok(!movieCardText.includes("★"), "Non-VIP movie card MUST NOT leak ★ VIP badge");
    // Richly clickable metadata deep-links on movie card
    assert.ok(movieCardText.includes("start=stu_174_m_603"), "Movie card MUST have clickable Studio link");
    assert.ok(movieCardText.includes("start=plat_netflix_m_603"), "Movie card MUST have clickable Streaming Platform link");
    assert.ok(movieCardText.includes("start=ctry_US_m_603"), "Movie card MUST have clickable Production Country link");
    assert.ok(movieCardText.includes("start=fskf_16_m_603"), "Movie card MUST have clickable FSK link");
    assert.ok(movieCardText.includes("start=gtop_m_28"), "Movie card MUST have clickable Rating -> Top-in-Genre link");
    assert.ok(movieCardText.includes("The Matrix"), "Movie card MUST render distinct original title");
    assert.ok(movieCardText.includes("Willkommen in der wirklichen Welt"), "Movie card MUST render tagline");
    const movieCardMarkupJson = JSON.stringify(movieCard.body.reply_markup || {});
    assert.ok(movieCardMarkupJson.includes('"copy_text":{"text":"Matrix 1999"}'), "Movie card MUST expose Bot API 8.0 native copy_text button");
    assert.ok(movieCardMarkupJson.includes('"callback_data":"sim_m_603"'), "Movie card MUST expose 1-tap Similar Carousel button");
    assert.ok(movieCardMarkupJson.includes('"switch_inline_query":"share_m_603"'), "Movie card MUST expose 1-tap Inline Share button");
    assert.ok(movieCardMarkupJson.includes('"web_app":{'), "Movie card in private chat MUST expose 1-tap Mini-App button");
    assert.ok(!movieCardMarkupJson.includes("VIP-Stream"), "Non-VIP movie card MUST NOT expose VIP-Stream label");

    // 5. Native Episode Detail Card (/start eptg_1399_1_1_1 -> epdet_1399_1_2_1 in-place)
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991005,
      message: {
        message_id: 13,
        from: { id: 555001, first_name: "Tester" },
        chat: { id: 555001, type: "private", first_name: "Tester" },
        text: "/start eptg_1399_1_1_1"
      }
    });

    const epCard1 = tgCalls.find((c) => c.method === "sendMessage" && String(c.body.text || "").includes("Der Winter naht"));
    assert.ok(epCard1, "Legacy eptg_ deep link MUST open native Episode Detail Card");
    assert.equal(epCard1.body.parse_mode, "MarkdownV2");
    assert.equal(epCard1.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/ep1_still.jpg");
    assert.ok(JSON.stringify(epCard1.body.reply_markup || {}).includes("epdet_1399_1_2_1"), "Episode 1 must offer Next Episode button");

    tgCalls.length = 0;
    await postUpdate({
      update_id: 991006,
      callback_query: {
        id: "cb_991006",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 710, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "S01E01" },
        data: "epdet_1399_1_2_1"
      }
    });
    const epCard2 = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Der Königsweg"));
    assert.ok(epCard2, "Next episode button MUST edit card in-place");
    assert.equal(epCard2.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/ep2_still.jpg");

    // 6. Inline Query (@Bot Keanu Reeves) -> includes Cast portrait article at top in MarkdownV2
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991007,
      inline_query: {
        id: "iq_991007",
        from: { id: 555001, first_name: "Tester" },
        query: "Keanu Reeves",
        offset: ""
      }
    });
    const iqCall = tgCalls.find((c) => c.method === "answerInlineQuery");
    assert.ok(iqCall, "Inline query must call answerInlineQuery");
    const iqResults = Array.isArray(iqCall.body.results) ? iqCall.body.results : [];
    const personInline = iqResults.find((r: any) => r.id === "per_6384");
    assert.ok(personInline, "Inline query for actor name MUST include Cast portrait result");
    assert.equal(iqResults[0].id, "per_6384", "Strong person match must appear first in inline results");
    assert.equal(personInline.thumbnail_url, "https://image.tmdb.org/t/p/w185/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg");
    assert.equal(personInline.input_message_content?.parse_mode, "MarkdownV2");
    assert.equal(personInline.input_message_content?.link_preview_options?.url, "https://image.tmdb.org/t/p/h632/4D0PpNI0kmP58hgrwGC3wCjxhnm.jpg");

    // 7. Similar Titles In-Place Carousel (sim_m_603 -> simnav_m_603_1)
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991008,
      callback_query: {
        id: "cb_991008",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Matrix" },
        data: "sim_m_603"
      }
    });
    const simEdit1 = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Inception"));
    assert.ok(simEdit1, "Similar search on MarkdownV2 card MUST edit in-place to first recommendation");
    assert.equal(simEdit1.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/inception.jpg");
    assert.ok(JSON.stringify(simEdit1.body.reply_markup || {}).includes("simnav_m_603_1"), "Carousel must expose Next button");

    tgCalls.length = 0;
    await postUpdate({
      update_id: 991009,
      callback_query: {
        id: "cb_991009",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Inception" },
        data: "simnav_m_603_1"
      }
    });
    const simEdit2 = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Dark City"));
    assert.ok(simEdit2, "Carousel Next button MUST swap title and poster in-place via editMessageText");
    assert.equal(simEdit2.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/darkcity.jpg");
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false, "In-place carousel must NOT delete messages");

    // 8. Main Menu In-Place Edit (main_menu) -> MarkdownV2 with expandable quick commands & zero deleteMessage
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991010,
      callback_query: {
        id: "cb_991010",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Dark City" },
        data: "main_menu"
      }
    });
    const mainMenuEdit = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("FILM & SERIEN BOT"));
    assert.ok(mainMenuEdit, "main_menu on text/preview card MUST edit in-place via editMessageText");
    assert.equal(mainMenuEdit.body.parse_mode, "MarkdownV2");
    assert.ok(String(mainMenuEdit.body.text).includes("**>") && String(mainMenuEdit.body.text).includes("||"), "Main menu MUST use expandable quick-commands blockquote");
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false, "main_menu in-place edit MUST NOT delete message");

    // 9. Collection View (col_10_m_603) -> 4,096-char MarkdownV2 + HD collection poster + expandable overview
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991011,
      callback_query: {
        id: "cb_991011",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Hauptmenü" },
        data: "col_10_m_603"
      }
    });
    const colEdit = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Matrix Filmreihe"));
    assert.ok(colEdit, "Collection view MUST edit in-place in MarkdownV2");
    assert.equal(colEdit.body.parse_mode, "MarkdownV2");
    assert.equal(colEdit.body.link_preview_options?.url, "https://image.tmdb.org/t/p/w780/matrix_col_poster.jpg");
    assert.equal(colEdit.body.link_preview_options?.show_above_text, true);
    assert.ok(String(colEdit.body.text).includes("**>") && String(colEdit.body.text).includes("||"), "Collection overview MUST use expandable blockquote");
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false);

    // 10. Zero-Flicker Smart Randomizer (g_m_28 x2) -> In-place edits + 20-item dedup ring buffer never repeats!
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991012,
      callback_query: {
        id: "cb_991012",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Collection" },
        data: "g_m_28"
      }
    });
    const randEdit1 = tgCalls.find((c) => c.method === "editMessageText" && (String(c.body.text || "").includes("Inception") || String(c.body.text || "").includes("Dark City")));
    assert.ok(randEdit1, "Randomizer roll 1 MUST edit card in-place");
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false, "Randomizer roll 1 MUST NOT delete message");
    const firstPickedIsInception = String(randEdit1.body.text || "").includes("Inception");

    tgCalls.length = 0;
    await postUpdate({
      update_id: 991013,
      callback_query: {
        id: "cb_991013",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Roll 1" },
        data: "g_m_28"
      }
    });
    const expectedSecondTitle = firstPickedIsInception ? "Dark City" : "Inception";
    const randEdit2 = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes(expectedSecondTitle));
    assert.ok(randEdit2, `Randomizer roll 2 MUST deduplicate and pick the other movie (${expectedSecondTitle}) in-place`);
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false, "Randomizer roll 2 MUST NOT delete message");

    // 11. Zero-Flicker sdet_ navigation (sdet_m_603) -> edits in-place back to Matrix without deleteMessage
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991014,
      callback_query: {
        id: "cb_991014",
        from: { id: 555001, first_name: "Tester" },
        message: { message_id: 720, chat: { id: 555001, type: "private", first_name: "Tester" }, text: "Roll 2" },
        data: "sdet_m_603"
      }
    });
    const sdetEdit = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Matrix"));
    assert.ok(sdetEdit, "sdet_m_603 on card MUST edit in-place via editMessageText");
    assert.equal(sdetEdit.body.parse_mode, "MarkdownV2");
    assert.equal(tgCalls.some((c) => c.method === "deleteMessage"), false, "sdet_ in-place edit MUST NOT delete message");

    // 12. Clickable Series Card (/start s_1399) -> direct clickable season quick-links S1 • S2
    // (Use a second non-admin user 555002 so this long interaction chain stays below the 18/15s per-user anti-spam limit.)
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991015,
      message: {
        message_id: 14,
        from: { id: 555002, first_name: "Tester2" },
        chat: { id: 555002, type: "private", first_name: "Tester2" },
        text: "/start s_1399"
      }
    });
    const seriesCard = tgCalls.find((c) => (c.method === "editMessageText" || c.method === "sendMessage") && String(c.body.text || "").includes("Game of Thrones"));
    assert.ok(seriesCard, "Series detail card MUST render");
    assert.equal(seriesCard.body.parse_mode, "MarkdownV2");
    assert.ok(String(seriesCard.body.text).includes("start=ep_1399_1_all_1"), "Series card MUST expose direct clickable S1 link");
    assert.ok(String(seriesCard.body.text).includes("start=ep_1399_2_all_1"), "Series card MUST expose direct clickable S2 link");
    assert.ok(String(seriesCard.body.text).includes("2 Staffeln"), "Series card MUST display season count summary");

    // 13. Clickable Studio Facet Browse (/start stu_174_m_603 -> click result /start sdet_m_27205 -> preserves from_facet back button!)
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991016,
      message: {
        message_id: 15,
        from: { id: 555002, first_name: "Tester2" },
        chat: { id: 555002, type: "private", first_name: "Tester2" },
        text: "/start stu_174_m_603"
      }
    });
    const studioList = tgCalls.find((c) => c.method === "sendMessage" && String(c.body.text || "").includes("WARNER BROS"));
    assert.ok(studioList, "Clicking Studio link MUST open showFacetBrowseList in MarkdownV2");
    assert.equal(studioList.body.parse_mode, "MarkdownV2");
    const studioMarkup = JSON.stringify(studioList.body.reply_markup || {});
    assert.ok(studioMarkup.includes("Zurück zu"), "Studio facet list MUST offer back button to origin movie");
    assert.ok(studioMarkup.includes("ffilt_stu_"), "Facet list MUST expose Studio quick filter");
    assert.ok(studioMarkup.includes("ffilt_pla_"), "Facet list MUST expose Platform quick filter");

    tgCalls.length = 0;
    await postUpdate({
      update_id: 991017,
      message: {
        message_id: 16,
        from: { id: 555002, first_name: "Tester2" },
        chat: { id: 555002, type: "private", first_name: "Tester2" },
        text: "/start sdet_m_27205"
      }
    });
    const facetChildCard = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Inception") && String(c.body.text || "").includes("Beschreibung"));
    assert.ok(facetChildCard, "Clicking title from facet list MUST render detail card");
    assert.ok(
      JSON.stringify(facetChildCard.body.reply_markup || {}).includes("facet_studio_174_m_1_603"),
      "Detail card opened from facet list MUST preserve from_facet back button"
    );

    // 14. Mini-App 3-State Filter Cycle on FSK & Eras (Neutral -> Include 🟢 -> Exclude ❌ -> Neutral ⚪) + Reset All
    tgCalls.length = 0;
    for (let step = 1; step <= 3; step++) {
      tgCalls.length = 0;
      await postUpdate({
        update_id: 991020 + step,
        callback_query: {
          id: `cb_fsk_${step}`,
          from: { id: 555002, first_name: "Tester2" },
          message: { message_id: 720, chat: { id: 555002, type: "private", first_name: "Tester2" }, text: "FSK" },
          data: "toggle_fsk_FSK 12"
        }
      });
      const fskDash = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("FSK"));
      assert.ok(fskDash, `FSK 3-state step ${step} MUST edit dashboard in-place`);
      assert.equal(fskDash.body.parse_mode, "MarkdownV2");
      const dashJson = JSON.stringify(fskDash.body.reply_markup || {});
      if (step === 1) {
        assert.ok(dashJson.includes("🟢 Ab 12"), "Step 1 MUST cycle FSK 12 to Include (🟢)");
        assert.ok(dashJson.includes("reset_filt_fsk"), "Step 1 MUST show FSK reset button");
      } else if (step === 2) {
        assert.ok(dashJson.includes("❌ Ab 12"), "Step 2 MUST cycle FSK 12 to Exclude (❌)");
      } else {
        assert.ok(dashJson.includes("⚪ Ab 12"), "Step 3 MUST cycle FSK 12 back to Neutral (⚪)");
      }
    }

    // Era 3-state -> Include 🟢 -> reset_filt_all clears everything
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991025,
      callback_query: {
        id: "cb_era_1",
        from: { id: 555002, first_name: "Tester2" },
        message: { message_id: 720, chat: { id: 555002, type: "private", first_name: "Tester2" }, text: "Era" },
        data: "toggle_era_2020_plus"
      }
    });
    const eraDash = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("EPOCHEN"));
    assert.ok(eraDash, "Era toggle MUST edit dashboard in-place");
    assert.ok(JSON.stringify(eraDash.body.reply_markup || {}).includes("🟢 2020+"), "Era step 1 MUST cycle to Include (🟢)");

    tgCalls.length = 0;
    await postUpdate({
      update_id: 991026,
      callback_query: {
        id: "cb_reset_all",
        from: { id: 555002, first_name: "Tester2" },
        message: { message_id: 720, chat: { id: 555002, type: "private", first_name: "Tester2" }, text: "Settings" },
        data: "reset_filt_all"
      }
    });
    const resetOverview = tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("FILTER"));
    assert.ok(resetOverview, "reset_filt_all MUST refresh settings overview in-place");
    assert.ok(!JSON.stringify(resetOverview.body.reply_markup || {}).includes("toggle_vip_only"), "Non-VIP MUST NOT see VIP filter toggle in settings");

    // 15. Non-VIP attempting pfilt_vip_ or toggle_vip_only directly is blocked cleanly
    tgCalls.length = 0;
    await postUpdate({
      update_id: 991027,
      callback_query: {
        id: "cb_nonvip_hack",
        from: { id: 555002, first_name: "Tester2" },
        message: { message_id: 720, chat: { id: 555002, type: "private", first_name: "Tester2" }, text: "Settings" },
        data: "toggle_vip_only"
      }
    });
    const blockedAns = tgCalls.find((c) => c.method === "answerCallbackQuery" && c.body.callback_query_id === "cb_nonvip_hack");
    assert.ok(blockedAns, "Blocked VIP callback MUST still answer callback query");
    assert.equal(tgCalls.some((c) => c.method === "editMessageText"), false, "Non-VIP toggle_vip_only MUST NOT modify UI");

    // 16. Absolute Zero-Telegraph guarantee across the entire interaction chain
    assert.equal(telegraphUrlsHit.length, 0, `Expected 0 telegra.ph requests, got: ${telegraphUrlsHit.join(", ")}`);
  } finally {
    globalThis.fetch = origFetch;
  }
});

function createSqliteD1Mock(sqlite: DatabaseSync) {
  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      __sql: sql,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first(col?: string) {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as any[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        return col ? (row[col] ?? null) : row;
      },
      async all() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as any[])) as Record<string, unknown>[];
        return { results, success: true };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes || 0) } };
      }
    };
  }
  return {
    prepare(sql: string) {
      return makeStmt(sql);
    },
    async batch(stmts: Array<{ __sql?: string; all: () => Promise<any>; run: () => Promise<any> }>) {
      const out = [];
      for (const s of stmts) {
        const trimmed = String(s.__sql || "").trim().toUpperCase();
        if (trimmed.startsWith("SELECT") || trimmed.startsWith("PRAGMA") || trimmed.startsWith("WITH")) {
          out.push(await s.all());
        } else {
          out.push(await s.run());
        }
      }
      return out;
    }
  };
}

function hmacUserHash(pepper: string, telegramId: string): string {
  return crypto
    .createHmac("sha256", pepper)
    .update(telegramId)
    .digest("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

test("Strict VIP Isolation: only verified active account + active device + active key_envelope + populated catalog in private chat sees VIP badges/buttons", async (t) => {
  if (!fs.existsSync(workerBuildPath)) {
    t.skip("build/worker.js not built yet");
    return;
  }

  const workerMod = await import(`${pathToFileURL(workerBuildPath).href}?t=${Date.now()}_vip`);
  const worker = workerMod.default;

  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE allowed_users (user_hash TEXT PRIMARY KEY, status TEXT NOT NULL, role TEXT DEFAULT 'member');
    CREATE TABLE user_devices (device_id TEXT PRIMARY KEY, user_hash TEXT NOT NULL, revoked_at INTEGER);
    CREATE TABLE device_revocations (device_id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
    CREATE TABLE key_envelopes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_hash TEXT NOT NULL, status TEXT NOT NULL);
    CREATE TABLE system_meta (id INTEGER PRIMARY KEY, catalog_revision_id INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE media_catalog (id TEXT PRIMARY KEY, revision_id INTEGER NOT NULL DEFAULT 1);
    CREATE TABLE movies (tmdb_id INTEGER PRIMARY KEY, title TEXT, poster_path TEXT, details_json TEXT NOT NULL DEFAULT '{}', updated_at INTEGER);
    CREATE TABLE movie_files (id INTEGER PRIMARY KEY AUTOINCREMENT, movie_id INTEGER NOT NULL, telegram_file_id TEXT NOT NULL, quality TEXT DEFAULT '1080p', codec TEXT DEFAULT 'x264', updated_at INTEGER NOT NULL);
    CREATE TABLE episode_files (id INTEGER PRIMARY KEY AUTOINCREMENT, series_id INTEGER NOT NULL, telegram_file_id TEXT NOT NULL, quality TEXT DEFAULT '1080p', codec TEXT DEFAULT 'x264', updated_at INTEGER NOT NULL);
    INSERT INTO system_meta (id, catalog_revision_id) VALUES (1, 1);
    INSERT INTO movies (tmdb_id, title, poster_path, details_json, updated_at) VALUES (603, 'Matrix', '/matrix_poster.jpg', '{}', 1700000000);
    INSERT INTO movie_files (movie_id, telegram_file_id, quality, codec, updated_at) VALUES (603, 'tg_export_1001_55', '4K', '', 1700000000);
  `);

  const pepper = "unit_test_vip_pepper_secret_v1";
  const realVipId = "777001";
  const noEnvelopeId = "777002";
  const revokedDeviceId = "777003";
  const nonVipId = "777004";

  // 1. Real VIP: active user + non-revoked device + active key_envelope + populated catalog
  const realVipHash = hmacUserHash(pepper, realVipId);
  sqlite.prepare("INSERT INTO allowed_users (user_hash, status) VALUES (?, 'active')").run(realVipHash);
  sqlite.prepare("INSERT INTO user_devices (device_id, user_hash, revoked_at) VALUES ('dev_vip_1', ?, NULL)").run(realVipHash);
  sqlite.prepare("INSERT INTO key_envelopes (user_hash, status) VALUES (?, 'active')").run(realVipHash);

  // 2. Account WITHOUT key_envelope (no catalog access!)
  const noEnvHash = hmacUserHash(pepper, noEnvelopeId);
  sqlite.prepare("INSERT INTO allowed_users (user_hash, status) VALUES (?, 'active')").run(noEnvHash);
  sqlite.prepare("INSERT INTO user_devices (device_id, user_hash, revoked_at) VALUES ('dev_noenv_1', ?, NULL)").run(noEnvHash);

  // 3. Account with REVOKED device (listed in device_revocations)
  const revHash = hmacUserHash(pepper, revokedDeviceId);
  sqlite.prepare("INSERT INTO allowed_users (user_hash, status) VALUES (?, 'active')").run(revHash);
  sqlite.prepare("INSERT INTO user_devices (device_id, user_hash, revoked_at) VALUES ('dev_rev_1', ?, NULL)").run(revHash);
  sqlite.prepare("INSERT INTO device_revocations (device_id, revoked_at) VALUES ('dev_rev_1', 1700000000)").run();
  sqlite.prepare("INSERT INTO key_envelopes (user_hash, status) VALUES (?, 'active')").run(revHash);

  const tgCalls: Array<{ method: string; body: Record<string, any> }> = [];
  const origFetch = globalThis.fetch;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes("api.themoviedb.org/3/movie/603")) {
      return new Response(
        JSON.stringify({
          id: 603,
          title: "Matrix",
          release_date: "1999-03-31",
          vote_average: 8.2,
          runtime: 136,
          poster_path: "/matrix_poster.jpg",
          overview: "Neo entdeckt die Matrix.",
          genres: [{ id: 28, name: "Action" }],
          production_countries: [{ iso_3166_1: "US", name: "USA" }],
          credits: { cast: [{ id: 6384, name: "Keanu Reeves" }], crew: [] },
          release_dates: { results: [{ iso_3166_1: "DE", release_dates: [{ certification: "16" }] }] },
          videos: { results: [] }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("api.themoviedb.org/3/person/6384")) {
      return new Response(
        JSON.stringify({
          id: 6384,
          name: "Keanu Reeves",
          known_for_department: "Acting",
          profile_path: "/keanu.jpg",
          biography: "Schauspieler.",
          combined_credits: {
            cast: [{ id: 603, media_type: "movie", title: "Matrix", release_date: "1999-03-31", vote_average: 8.2, vote_count: 25000, popularity: 95 }],
            crew: []
          }
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    if (url.includes("api.telegram.org/bot")) {
      const method = url.split("/").pop()?.split("?")[0] || "unknown";
      const body = init?.body && typeof init.body === "string" ? JSON.parse(init.body) : {};
      tgCalls.push({ method, body });
      return new Response(
        JSON.stringify({ ok: true, result: { message_id: 900 + tgCalls.length, username: "teleport_test_bot" } }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response("Not mocked", { status: 404 });
  }) as typeof fetch;

  const waitPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      waitPromises.push(Promise.resolve(p).catch(() => {}));
    }
  };
  const env = {
    DB: createSqliteD1Mock(sqlite),
    USER_ID_PEPPER: pepper,
    TELEGRAM_BOT_TOKEN: "123456:TEST_TOKEN_FOR_LOCAL_UNIT_TESTS_ONLY",
    BOT_USERNAME: "teleport_test_bot",
    TMDB_BEARER_TOKEN: "test_tmdb_bearer",
    WEBHOOK_SECRET: "unit_test_secret_vip",
    WEBHOOK_URL: "https://teleport.example.workers.dev"
  };

  async function sendCmd(chatId: number, fromId: number, chatType: string, text: string, uid: number) {
    tgCalls.length = 0;
    const req = new Request("https://teleport.example.workers.dev/webhook", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Telegram-Bot-Api-Secret-Token": "unit_test_secret_vip"
      },
      body: JSON.stringify({
        update_id: uid,
        message: {
          message_id: uid,
          from: { id: fromId, first_name: "User" },
          chat: { id: chatId, type: chatType, first_name: "User" },
          text
        }
      })
    });
    const res = await worker.fetch(req, env, ctx);
    assert.equal(res.status, 200);
    await Promise.all(waitPromises.splice(0));
    return tgCalls.find((c) => c.method === "editMessageText" && String(c.body.text || "").includes("Matrix") && String(c.body.text || "").includes("Beschreibung"));
  }

  try {
    // A. Real verified VIP in private chat -> sees ★ *4K* and VIP-Stream button!
    const vipCard = await sendCmd(Number(realVipId), Number(realVipId), "private", "/start m_603", 880001);
    assert.ok(vipCard, "Real VIP must receive Matrix card");
    assert.ok(String(vipCard.body.text || "").includes("★ *4K*"), "Verified VIP MUST see ★ *4K* quality badge");
    assert.ok(JSON.stringify(vipCard.body.reply_markup || {}).includes("VIP-Stream (4K)"), "Verified VIP MUST see VIP-Stream (4K) Mini-App button");

    // Real VIP in settings & person filmography sees VIP filter options
    tgCalls.length = 0;
    await worker.fetch(
      new Request("https://teleport.example.workers.dev/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": "unit_test_secret_vip" },
        body: JSON.stringify({
          update_id: 880002,
          callback_query: {
            id: "cb_vip_per",
            from: { id: Number(realVipId), first_name: "VIP" },
            message: { message_id: 901, chat: { id: Number(realVipId), type: "private" }, text: "Keanu" },
            data: "pcred_6384_1_m_603"
          }
        })
      }),
      env,
      ctx
    );
    await Promise.all(waitPromises.splice(0));
    const vipPer = tgCalls.find((c) => (c.method === "editMessageText" || c.method === "sendMessage") && String(c.body.text || "").includes("Filmografie"));
    assert.ok(vipPer, "Real VIP filmography must render");
    assert.ok(JSON.stringify(vipPer.body.reply_markup || {}).includes("pfilt_vip_6384"), "Verified VIP MUST see ★ VIP filter in filmography");

    // B. Non-VIP user -> ZERO VIP leaks!
    const nonVipCard = await sendCmd(Number(nonVipId), Number(nonVipId), "private", "/start m_603", 880003);
    assert.ok(nonVipCard);
    assert.ok(!String(nonVipCard.body.text || "").includes("★"), "Non-VIP MUST NOT see ★ badge");
    assert.ok(!JSON.stringify(nonVipCard.body.reply_markup || {}).includes("VIP-Stream"), "Non-VIP MUST NOT see VIP-Stream button");

    // C. Account without active key_envelope -> ZERO VIP leaks!
    const noEnvCard = await sendCmd(Number(noEnvelopeId), Number(noEnvelopeId), "private", "/start m_603", 880004);
    assert.ok(noEnvCard);
    assert.ok(!String(noEnvCard.body.text || "").includes("★"), "User without key_envelope MUST NOT see ★ badge");
    assert.ok(!JSON.stringify(noEnvCard.body.reply_markup || {}).includes("VIP-Stream"), "User without key_envelope MUST NOT see VIP-Stream button");

    // D. Account with revoked device -> ZERO VIP leaks!
    const revCard = await sendCmd(Number(revokedDeviceId), Number(revokedDeviceId), "private", "/start m_603", 880005);
    assert.ok(revCard);
    assert.ok(!String(revCard.body.text || "").includes("★"), "User with revoked device MUST NOT see ★ badge");
    assert.ok(!JSON.stringify(revCard.body.reply_markup || {}).includes("VIP-Stream"), "User with revoked device MUST NOT see VIP-Stream button");

    // E. Group chat even if sender is a real VIP -> ZERO VIP leaks!
    const groupCard = await sendCmd(-100999888, Number(realVipId), "supergroup", "/start m_603", 880006);
    assert.ok(groupCard);
    assert.ok(!String(groupCard.body.text || "").includes("★"), "Group chat MUST NEVER show ★ VIP badge");
    assert.ok(!JSON.stringify(groupCard.body.reply_markup || {}).includes("VIP-Stream"), "Group chat MUST NEVER show VIP-Stream button");

    // F. Real VIP when catalog is completely empty (catalog_revision_id=0 and no media_catalog/movie_files/episode_files) -> ZERO VIP leaks!
    const emptySqlite = new DatabaseSync(":memory:");
    emptySqlite.exec(`
      CREATE TABLE allowed_users (user_hash TEXT PRIMARY KEY, status TEXT NOT NULL);
      CREATE TABLE user_devices (device_id TEXT PRIMARY KEY, user_hash TEXT NOT NULL, revoked_at INTEGER);
      CREATE TABLE device_revocations (device_id TEXT PRIMARY KEY, revoked_at INTEGER NOT NULL);
      CREATE TABLE key_envelopes (id INTEGER PRIMARY KEY AUTOINCREMENT, user_hash TEXT NOT NULL, status TEXT NOT NULL);
      CREATE TABLE system_meta (id INTEGER PRIMARY KEY, catalog_revision_id INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE media_catalog (id TEXT PRIMARY KEY);
      CREATE TABLE movie_files (id INTEGER PRIMARY KEY AUTOINCREMENT, movie_id INTEGER NOT NULL);
      CREATE TABLE episode_files (id INTEGER PRIMARY KEY AUTOINCREMENT, series_id INTEGER NOT NULL);
      INSERT INTO system_meta (id, catalog_revision_id) VALUES (1, 0);
      INSERT INTO allowed_users (user_hash, status) VALUES ('${realVipHash}', 'active');
      INSERT INTO user_devices (device_id, user_hash, revoked_at) VALUES ('dev_empty_1', '${realVipHash}', NULL);
      INSERT INTO key_envelopes (user_hash, status) VALUES ('${realVipHash}', 'active');
    `);
    const emptyEnv = { ...env, DB: createSqliteD1Mock(emptySqlite) };
    tgCalls.length = 0;
    await worker.fetch(
      new Request("https://teleport.example.workers.dev/webhook", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-Telegram-Bot-Api-Secret-Token": "unit_test_secret_vip" },
        body: JSON.stringify({
          update_id: 880007,
          callback_query: {
            id: "cb_empty_cat",
            from: { id: Number(realVipId), first_name: "VIP" },
            message: { message_id: 910, chat: { id: Number(realVipId), type: "private" }, text: "Keanu" },
            data: "pcred_6384_1_m_603"
          }
        })
      }),
      emptyEnv,
      ctx
    );
    await Promise.all(waitPromises.splice(0));
    const emptyCatPer = tgCalls.find((c) => (c.method === "editMessageText" || c.method === "sendMessage") && String(c.body.text || "").includes("Filmografie"));
    assert.ok(emptyCatPer, "Empty-catalog filmography must render");
    assert.ok(!JSON.stringify(emptyCatPer.body.reply_markup || {}).includes("pfilt_vip_"), "Account with empty catalog MUST NOT see ★ VIP filter");
  } finally {
    globalThis.fetch = origFetch;
    sqlite.close();
  }
});
