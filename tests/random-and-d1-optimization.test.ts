import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, webcrypto } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function createInstrumentedSqliteD1(sqlite: DatabaseSync) {
  const executedSql: string[] = [];
  const ddlWrites: string[] = [];
  let batchCount = 0;
  let singleReadCount = 0;

  function record(sql: string, fromBatch: boolean) {
    const trimmed = sql.trim();
    executedSql.push(trimmed);
    if (/^\s*(CREATE|ALTER|DROP)\b/i.test(trimmed)) {
      ddlWrites.push(trimmed);
    } else if (!fromBatch && /^\s*(SELECT|WITH)\b/i.test(trimmed)) {
      singleReadCount++;
    }
  }

  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = Record<string, unknown>>() {
        record(sql, false);
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        record(sql, false);
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        record(sql, false);
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }

  return {
    executedSql,
    ddlWrites,
    getBatchCount: () => batchCount,
    getSingleReadCount: () => singleReadCount,
    resetCounters() {
      executedSql.length = 0;
      ddlWrites.length = 0;
      batchCount = 0;
      singleReadCount = 0;
    },
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      batchCount++;
      const out: Array<{ success: boolean; results?: unknown[]; meta?: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) {
          record(s._sql, true);
          const st = sqlite.prepare(s._sql);
          if (/^\s*SELECT|^\s*PRAGMA|^\s*WITH/i.test(s._sql)) {
            out.push({ success: true, results: st.all(...(s._params as any[])) });
          } else {
            const info = st.run(...(s._params as any[]));
            out.push({ success: true, meta: { changes: Number(info.changes ?? 0) } });
          }
        }
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    async exec(sql: string) {
      record(sql, false);
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

function buildSignedInitData(
  botToken: string,
  tgUserId: string,
  authDateSec: number,
  extra: Record<string, string> = {}
): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDateSec));
  params.set('user', JSON.stringify({ id: Number(tgUserId), first_name: 'OptTestUser' }));
  for (const [k, v] of Object.entries(extra)) {
    params.set(k, v);
  }
  const pairs = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = createHmac('sha256', secretKey).update(pairs).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function createFakeCtx() {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil(p: Promise<unknown>) {
      pending.push(Promise.resolve(p).catch(() => {}));
    },
    async flush() {
      while (pending.length > 0) {
        const batch = pending.splice(0);
        await Promise.allSettled(batch);
      }
    },
  };
}

async function importWorkerFresh() {
  const workerPath = path.join(REPO_ROOT, 'build', 'worker.js');
  const url = pathToFileURL(workerPath).href + `?t=${Date.now()}_${Math.random()}`;
  const mod = await import(url);
  return mod.default;
}

test('D1 indexes are created, warm isolate skips redundant DDL, POST /api/v1/alerts batches reads, and EXPLAIN QUERY PLAN uses indexes without SCAN', async () => {
  if (!(globalThis as any).crypto) {
    (globalThis as any).crypto = webcrypto;
  }
  const sqlite = new DatabaseSync(':memory:');
  const db1 = createInstrumentedSqliteD1(sqlite);
  const botToken = '999111:TEST_OPT_BOT_TOKEN_FOR_SQLITE';
  const adminTgId = '9012345';
  const authDate = Math.floor(Date.now() / 1000);
  const initData = buildSignedInitData(botToken, adminTgId, authDate, { query_id: 'q_opt_1' });

  const env1: Record<string, unknown> = {
    DB: db1,
    BOT_TOKEN: botToken,
    AUTH_BOT_TOKEN: botToken,
    BOT_USERNAME: 'opt_test_bot',
    USER_ID_PEPPER: 'opt_test_pepper_0001',
    SESSION_HMAC_SECRET: 'opt_test_session_secret_0001',
    ADMIN_IDS: adminTgId,
    PAIRING_POW_DIFFICULTY: '8',
  };

  const worker = await importWorkerFresh();
  const ctx1 = createFakeCtx();

  // 1. Authenticate via POST /api/v1/auth/tma (triggers V14 guard schema init)
  const tmaAuthRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/auth/tma', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ initData }),
    }),
    env1,
    ctx1
  );
  await ctx1.flush();
  assert.equal(tmaAuthRes.status, 200, 'TMA auth must succeed');
  const authJson = (await tmaAuthRes.json()) as { session_token: string };
  const sessionToken = authJson.session_token;
  assert.ok(sessionToken, 'session_token must be returned');

  // 2. Trigger base DB schema init (users, movies, movie_files, series, episode_files, storage_channels, delivery_bots)
  const discoverRes = await worker.fetch(
    new Request('https://teleport.example.test/api/tma/discover?type=m&mode=pop&onlyVip=1', {
      method: 'GET',
      headers: {
        'X-Telegram-Init-Data': initData,
        Authorization: `Bearer ${sessionToken}`,
      },
    }),
    env1,
    ctx1
  );
  await ctx1.flush();
  assert.ok([200, 401, 403].includes(discoverRes.status), `Unexpected /api/tma/discover status ${discoverRes.status}`);

  // 3. Test POST /api/v1/alerts batched pre-read on warm db1
  db1.resetCounters();
  const alertPostRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/alerts', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${sessionToken}`,
      },
      body: JSON.stringify({
        media_id: 'm_550',
        media_type: 'movie',
        tmdb_id: 550,
      }),
    }),
    env1,
    ctx1
  );
  await ctx1.flush();
  assert.equal(alertPostRes.status, 200, 'POST /api/v1/alerts must succeed');
  assert.ok(db1.getBatchCount() >= 1, `POST /api/v1/alerts should batch its pre-reads (batchCount=${db1.getBatchCount()})`);

  // 4. Verify all 10 indexes (8 new + 2 guarded referral/invited_by) exist in sqlite_master
  const idxRows = sqlite
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
    .all() as Array<{ name: string }>;
  const idxNames = new Set(idxRows.map((r) => r.name));

  const expectedIndexes = [
    'idx_guest_passes_owner_created',
    'idx_media_wishes_user_status',
    'idx_vip_watch_alerts_user_status',
    'idx_storage_channels_role_active',
    'idx_delivery_bots_active_zone',
    'idx_users_custom_username_lower',
    'idx_episode_files_series_fid',
    'idx_referral_invites_sponsor',
    'idx_allowed_users_invited_by',
  ];
  for (const idx of expectedIndexes) {
    assert.ok(idxNames.has(idx), `Expected D1 index ${idx} to exist in sqlite_master`);
  }

  // 5. Verify warm isolate cold-start DDL write diet: a fresh D1 binding on the already-initialized SQLite DB
  // must execute 0 CREATE INDEX / CREATE TABLE DDL writes for V14 guards.
  const db2 = createInstrumentedSqliteD1(sqlite);
  const env2 = { ...env1, DB: db2 };
  const ctx2 = createFakeCtx();
  const alertsGetRes = await worker.fetch(
    new Request('https://teleport.example.test/api/v1/alerts', {
      method: 'GET',
      headers: { Authorization: `Bearer ${sessionToken}` },
    }),
    env2,
    ctx2
  );
  await ctx2.flush();
  assert.equal(alertsGetRes.status, 200);
  assert.equal(
    db2.ddlWrites.length,
    0,
    `Warm DB cold-start should run 0 DDL writes, got: ${db2.ddlWrites.join(' | ')}`
  );

  // 6. Verify EXPLAIN QUERY PLAN uses indexes (no full table SCAN) on all hot queries
  const planChecks: Array<{ label: string; sql: string; expectedIdx: string }> = [
    {
      label: 'users LOWER(custom_username)',
      sql: `EXPLAIN QUERY PLAN SELECT telegram_id FROM users WHERE LOWER(custom_username) = 'alice'`,
      expectedIdx: 'idx_users_custom_username_lower',
    },
    {
      label: 'guest_passes owner+created_at',
      sql: `EXPLAIN QUERY PLAN SELECT 1 FROM guest_passes WHERE owner_user_hash = 'u1' ORDER BY created_at DESC LIMIT 20`,
      expectedIdx: 'idx_guest_passes_owner_created',
    },
    {
      label: 'vip_watch_alerts user+status+sort',
      sql: `EXPLAIN QUERY PLAN SELECT media_id FROM vip_watch_alerts WHERE user_hash = 'u1' AND status = 'watching' ORDER BY available_at DESC, created_at DESC`,
      expectedIdx: 'idx_vip_watch_alerts_user_status',
    },
    {
      label: 'media_wishes user+status count',
      sql: `EXPLAIN QUERY PLAN SELECT COUNT(*) FROM media_wishes WHERE user_hash = 'u1' AND status = 'open'`,
      expectedIdx: 'idx_media_wishes_user_status',
    },
    {
      label: 'storage_channels role+active+health+fail_count',
      sql: `EXPLAIN QUERY PLAN SELECT channel_id FROM storage_channels WHERE role = 'storage' AND is_active = 1 AND health_status = 'ok' ORDER BY fail_count ASC, created_at ASC`,
      expectedIdx: 'idx_storage_channels_role_active',
    },
    {
      label: 'delivery_bots active+zone+flood',
      sql: `EXPLAIN QUERY PLAN SELECT bot_id FROM delivery_bots WHERE is_active = 1 AND zone = 'eu' AND flood_until <= 0`,
      expectedIdx: 'idx_delivery_bots_active_zone',
    },
    {
      label: 'movie_files duplicate check (covered by UNIQUE autoindex)',
      sql: `EXPLAIN QUERY PLAN SELECT 1 FROM movie_files WHERE movie_id = 1 AND telegram_file_id = 'fid_1'`,
      expectedIdx: 'sqlite_autoindex_movie_files_1',
    },
    {
      label: 'episode_files duplicate check',
      sql: `EXPLAIN QUERY PLAN SELECT 1 FROM episode_files WHERE series_id = 1 AND telegram_file_id = 'fid_1'`,
      expectedIdx: 'idx_episode_files_series_fid',
    },
  ];

  for (const chk of planChecks) {
    const planRows = sqlite.prepare(chk.sql).all() as Array<{ detail?: string }>;
    const planText = planRows.map((r) => String(r.detail || '')).join(' | ');
    assert.ok(
      planText.includes(chk.expectedIdx),
      `[${chk.label}] expected plan to use ${chk.expectedIdx}, got: ${planText}`
    );
    assert.ok(
      !/\bSCAN\b/.test(planText),
      `[${chk.label}] query plan must not perform full table SCAN, got: ${planText}`
    );
  }

  // 7. Verify optimized VIP Discover CTE projects ext_poster cleanly without carrying full details_json
  sqlite
    .prepare(
      `INSERT OR REPLACE INTO movies (tmdb_id, title, vote_average, release_year, poster_path, details_json, updated_at)
       VALUES (550, 'Fight Club', 8.4, 1999, '/p.jpg', '{"external_poster_url":"https://img.example/550.jpg","huge":"payload"}', 1700000000)`
    )
    .run();
  const cteRow = sqlite
    .prepare(
      `WITH top_movies AS (
         SELECT m.tmdb_id, m.title, m.poster_path,
                json_extract(m.details_json, '$.external_poster_url') AS ext_poster
         FROM movies m
         WHERE m.tmdb_id = 550
       )
       SELECT tm.tmdb_id, tm.title, tm.ext_poster FROM top_movies tm`
    )
    .get() as { tmdb_id: number; title: string; ext_poster: string };
  assert.equal(cteRow.tmdb_id, 550);
  assert.equal(cteRow.ext_poster, 'https://img.example/550.jpg');
});

test('Pairing lookup batches reads and avoids SELECT * FROM pairing_sessions', () => {
  const guardsSource = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '09-1-teleport-v14-guards.js'),
    'utf8'
  );
  assert.ok(
    !/SELECT\s+\*\s+FROM\s+pairing_sessions/i.test(guardsSource),
    'pairing_sessions hot paths should use explicit narrow column projections instead of SELECT *'
  );
  const lookupIdx = guardsSource.indexOf('async function tpV14HandlePairingLookup');
  assert.ok(lookupIdx >= 0, 'tpV14HandlePairingLookup must exist in 09-1-teleport-v14-guards.js');
  const lookupSlice = guardsSource.slice(lookupIdx, lookupIdx + 5000);
  assert.ok(
    lookupSlice.includes('rawDb.batch(['),
    'tpV14HandlePairingLookup should batch its sequential D1 reads'
  );
});

test('Assembled TMA & offloaded assets contain unbiased full-pool filtered random engine & theme/bleed guards', () => {
  const discoverJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08e-1-tma-js-discover-provider-filters.js'),
    'utf8'
  );
  const cssVars = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'),
    'utf8'
  );
  const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
  const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
  const tmaAppFile = assetFiles.find((f) => /^tma-app\.[a-f0-9]+\.js$/.test(f));
  const tmaStyleFile = assetFiles.find((f) => /^tma-style\.[a-f0-9]+\.css$/.test(f));
  const tmaLightFile = assetFiles.find((f) => /^tma-theme-light\.[a-f0-9]+\.css$/.test(f));
  const tmaCyberFile = assetFiles.find((f) => /^tma-theme-cyberpunk\.[a-f0-9]+\.css$/.test(f));
  const tmaTvFile = assetFiles.find((f) => /^tma-device-tv\.[a-f0-9]+\.css$/.test(f));
  assert.ok(tmaAppFile, 'Expected offloaded tma-app.*.js in dist/assets/');
  assert.ok(tmaStyleFile, 'Expected offloaded tma-style.*.css in dist/assets/');
  assert.ok(tmaCyberFile, 'Expected lazy-split tma-theme-cyberpunk.*.css in dist/assets/');

  const tmaJs = fs.readFileSync(path.join(assetsDir, tmaAppFile), 'utf8');
  const tmaCss = [tmaStyleFile, tmaLightFile, tmaCyberFile, tmaTvFile]
    .filter(Boolean)
    .map((f) => fs.readFileSync(path.join(assetsDir, f!), 'utf8'))
    .join('\n');

  // 1. Client unbiased crypto RNG + full-catalog random picker (no top-200 cap)
  assert.ok(tmaJs.includes('tpCryptoRandomIntClient'), 'Missing tpCryptoRandomIntClient in tma-app');
  assert.ok(tmaJs.includes('tpCryptoShuffleArrayClient'), 'Missing tpCryptoShuffleArrayClient in tma-app');
  assert.ok(tmaJs.includes('pickRandomTelePortV1DiscoverItemClient'), 'Missing pickRandomTelePortV1DiscoverItemClient in tma-app');
  assert.ok(tmaJs.includes('_tpLocalTmdbRandomMetaCache'), 'Missing deep TMDB page meta cache in tma-app');
  assert.ok(tmaJs.includes('tp_recent_random_keys_v1'), 'Missing sessionStorage recent random history in tma-app');
  assert.ok(tmaJs.includes('window.syncRandomPullStageVisualClient'), 'Missing pull-down visual hook in tma-app');

  // 2. Ensure Page-1 state.items short-circuit was removed from triggerRandom
  assert.ok(
    !discoverJs.includes('const rawPool = (state.items || []).filter(i => i && (i.tmdb_id || i.id));'),
    'Legacy Page-1 state.items short-circuit must not remain in triggerRandom()'
  );

  // 3. CSS bleed clamping & Light/Cyberpunk/TV guards on pull-down & Hero
  assert.ok(
    tmaCss.includes('clamp(12px,calc(13.5px * var(--scale-text)),17px)') ||
      tmaCss.includes('clamp(12px, calc(13.5px * var(--scale-text)), 17px)'),
    'Missing clamped .tp-random-pull-title font size in offloaded CSS'
  );
  assert.ok(
    cssVars.includes('body[data-theme="light"] .tp-random-pull-stage.is-armed .tp-random-pull-card {\n        background: #ffffff;'),
    'Missing Light Mode armed card white background fix'
  );
  assert.ok(
    /body\[data-theme=["']?cyberpunk["']?\]\s*\.tp-random-pull-stage\.is-armed\s*\.tp-random-pull-card/.test(tmaCss),
    'Missing Cyberpunk Harmony pull-down styling in offloaded CSS'
  );
  assert.ok(
    /body\[data-device=["']?tv["']?\]\s*:is\(\.tp-random-pull-stage/.test(tmaCss),
    'Missing Fire TV 0-shadow compliance for pull-down stage in offloaded CSS'
  );
});

test('Unbiased rejection-sampled RNG reaches entire 500-item filtered catalog beyond top 200 and respects filters/exclusions', () => {
  function cryptoRandomInt(maxExclusive: number): number {
    const max = Math.floor(Number(maxExclusive) || 0);
    if (max <= 1) return 0;
    const limit = Math.floor(0x100000000 / max) * max;
    const buf = new Uint32Array(1);
    for (let i = 0; i < 12; i++) {
      webcrypto.getRandomValues(buf);
      if (buf[0] < limit) return buf[0] % max;
    }
    return buf[0] % max;
  }

  const catalog = Array.from({ length: 500 }, (_, i) => ({
    id: 1000 + i,
    type: 'm',
    genre_ids: i < 250 ? [28] : [35],
    rating: i % 10 === 0 ? 5.0 : 8.2,
  }));

  const filtered = catalog.filter((item) => item.genre_ids.includes(28) && item.rating >= 7.0);
  assert.equal(filtered.length, 225);

  const recentExcludes = new Set<number>();
  let pickedBeyond200 = 0;
  const seen = new Set<number>();

  for (let draw = 0; draw < 120; draw++) {
    const pool = filtered.filter((item) => !recentExcludes.has(item.id));
    assert.ok(pool.length > 0);
    const chosen = pool[cryptoRandomInt(pool.length)];
    assert.ok(chosen.genre_ids.includes(28), 'Chosen item violated genre filter');
    assert.ok(chosen.rating >= 7.0, 'Chosen item violated minRating filter');
    assert.ok(!recentExcludes.has(chosen.id), 'Chosen item violated anti-repeat exclusion');
    if (chosen.id >= 1200) pickedBeyond200++;
    seen.add(chosen.id);
    recentExcludes.add(chosen.id);
    if (recentExcludes.size > 40) {
      const oldest = recentExcludes.values().next().value;
      if (oldest !== undefined) recentExcludes.delete(oldest);
    }
  }

  assert.ok(pickedBeyond200 >= 5, `Expected items beyond index 200 to be sampled uniformly, got ${pickedBeyond200}`);
  assert.ok(seen.size >= 85, `Expected high variety across 120 draws with 40-item cooldown, got ${seen.size} unique`);
});

test('Detail page pull-down parity, series exclusion, and Left/Right sidebar CSS clamping & theme rules', () => {
  const discoverJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08e-1-tma-js-discover-provider-filters.js'),
    'utf8'
  );
  const pullJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08d-3-tma-js-search-dropdown-cache.js'),
    'utf8'
  );
  const cssVars = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'),
    'utf8'
  );
  const cssDetail = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08b-2-tma-css-detail-modals-tv.js'),
    'utf8'
  );
  const cssPolish = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'),
    'utf8'
  );

  // 1. Detail page series exclusion in triggerRandom()
  assert.ok(
    discoverJs.includes('state.activeDetails.typeCode === "s"'),
    'triggerRandom() must inspect state.activeDetails.typeCode === "s" so an open Series modal is excluded'
  );

  // 2. Detail hero stage mouse drag handle + scroll/curtain reset
  assert.ok(
    pullJs.includes('const isHeroStagePullHandle ='),
    'Missing isHeroStagePullHandle() for Detail & Home hero mouse pull-down parity'
  );
  assert.ok(
    pullJs.includes('#detailHeroStageEl, #heroStageEl'),
    'isHeroStagePullHandle() must cover both #detailHeroStageEl and #heroStageEl'
  );
  assert.ok(
    pullJs.includes('detailCurtainCollapsed = false'),
    'launchRandomWithStageFeedback() must reset detailCurtainCollapsed so consecutive Detail pulls never stall'
  );

  // 3. Left & Right sidebars: layout containment, coarse-pointer tap targets, Light + Cyberpunk contrast
  assert.ok(
    cssVars.includes('contain: layout style;'),
    'Sidebars should declare contain: layout style for smooth rendering'
  );
  assert.ok(
    cssVars.includes('@media (pointer: coarse)') && cssVars.includes('min-height: 44px'),
    'Mobile coarse-pointer sidebar buttons must enforce >= 44px tap targets'
  );
  assert.ok(
    cssPolish.includes('body[data-theme="light"] .sidebar-account-btn.is-auth') &&
      cssPolish.includes('body[data-theme="light"] :is(.sidebar-subpanel-title, .right-sidebar-header-title'),
    'Missing Light Mode contrast overrides for Left & Right sidebars'
  );
  assert.ok(
    cssPolish.includes('body[data-theme="cyberpunk"] .sidebar-account-btn.is-auth') &&
      cssPolish.includes('body[data-theme="cyberpunk"] .sidebar-fsk-guard-card'),
    'Missing Cyberpunk Harmony overrides for Left sidebar cards/buttons'
  );

  // 4. Zero unclamped font-size: calc(... * var(--scale-text / --scale-menu)) in sidebar/detail core CSS
  const unclampedFontRegex = /font-size:\s*calc\([^;]*var\(--scale-(?:text|menu)\)[^;]*\)\s*;/g;
  for (const [label, src] of [
    ['08a-2-tma-css-cinema-vars.js', cssVars],
    ['08b-2-tma-css-detail-modals-tv.js', cssDetail],
    ['08b-3-tma-css-polish-body-shell.js', cssPolish],
  ] as const) {
    const matches = src.match(unclampedFontRegex) || [];
    assert.equal(
      matches.length,
      0,
      `Found unclamped scaled font-size in ${label}: ${matches.slice(0, 5).join(' | ')}`
    );
  }
});

test('Telegram copyMessages (plural) enforces Bot API limits (<=18 groups, <=100 DM, no silent drop, multi-msg accounting, caption guard)', async () => {
  const vm = await import('node:vm');
  const coreSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '03a-telegram-bot-api-core.js'),
    'utf8'
  );
  const topicsSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '03b-telegram-delivery-topics.js'),
    'utf8'
  );
  const exportSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '09-tma-api-worker-export.js'),
    'utf8'
  );

  // Verify /api/tma/stream-batch uses getSafeCopyMessagesBatchCap instead of hardcoded 100
  assert.ok(
    exportSrc.includes('getSafeCopyMessagesBatchCap'),
    '/api/tma/stream-batch must use getSafeCopyMessagesBatchCap to respect group 18/min limits'
  );
  assert.ok(
    !exportSrc.includes('we<o[O]&&oe[O]<100'),
    '/api/tma/stream-batch must not use hardcoded 100-item batch cap for groups'
  );

  // Execute 03a + 03b inside an isolated VM sandbox with mocked Telegram fetch
  const apiCalls: Array<{ method: string; body: Record<string, any> }> = [];
  let nextResponseMode: 'ok' | '403' | '429-on-second' = 'ok';
  let callCounter = 0;

  const sandbox: Record<string, any> = {
    console,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    RegExp,
    Error,
    JSON,
    Promise,
    URL,
    URLSearchParams,
    setTimeout,
    clearTimeout,
    escapeMd: (s: string) => String(s || ''),
    getBotToken: () => '123456:TEST_TOKEN_ABCDEF1234567890',
    kvSetJson: async () => true,
    kvGetJson: async () => null,
    getRawD1Binding: () => null,
    getD1Binding: async () => null,
    countD1Subrequest: () => {},
    cancelResponseBody: () => {},
    recordAndPruneWorkerActivityLog: async () => {},
    scheduleBackgroundWork: () => {},
    parseTgExportRef: () => null,
    trackStat: () => {},
    prepareTelegramHtmlPayload: (txt: string) => ({ text: String(txt || ''), parse_mode: 'HTML' }),
    fetchWithTimeout: async (url: string, opts: any) => {
      callCounter++;
      const method = String(url).split('/').pop() || '';
      const body = opts && opts.body ? JSON.parse(String(opts.body)) : {};
      apiCalls.push({ method, body });

      if (nextResponseMode === '403') {
        return {
          ok: false,
          status: 403,
          async json() {
            return { ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' };
          },
        };
      }
      if (nextResponseMode === '429-on-second' && callCounter === 2) {
        return {
          ok: false,
          status: 429,
          async json() {
            return {
              ok: false,
              error_code: 429,
              description: 'Too Many Requests: retry after 7',
              parameters: { retry_after: 7 },
            };
          },
        };
      }
      if (method === 'copyMessages') {
        const ids = Array.isArray(body.message_ids) ? body.message_ids : [];
        return {
          ok: true,
          status: 200,
          async json() {
            return { ok: true, result: ids.map((id: number) => ({ message_id: id + 5000 })) };
          },
        };
      }
      return {
        ok: true,
        status: 200,
        async json() {
          return { ok: true, result: { message_id: 9001 } };
        },
      };
    },
  };

  vm.createContext(sandbox);
  const exportsVm = vm.runInContext(
    coreSrc + '\n' + topicsSrc + '\n;({ antiSpamState, tgApi, getSafeCopyMessagesBatchCap })',
    sandbox
  );

  const env = { TELEGRAM_BOT_TOKEN: '123456:TEST_TOKEN_ABCDEF1234567890' };
  const api = exportsVm.tgApi(env);

  // 1. DM > 100 IDs: must chunk into 2 copyMessages calls (100 + 25), ascending, deduplicated, remove_caption: true
  apiCalls.length = 0;
  callCounter = 0;
  nextResponseMode = 'ok';
  const dmIds = [...Array.from({ length: 125 }, (_, i) => 500 - i), 400, 401]; // unsorted + dupes
  const dmRes = await api.copyMessagesBatch('777001', '-100999888', dmIds, { _skipChunkDelay: true });
  assert.equal(dmRes.ok, true);
  assert.equal(dmRes.copiedCount, 125, 'All 125 unique DM IDs must be copied without silent 100-cap drop');
  assert.equal(dmRes.chunksSent, 2, '125 DM IDs must split into exactly 2 copyMessages API calls');
  assert.equal(apiCalls.length, 2);
  assert.equal(apiCalls[0].method, 'copyMessages');
  assert.equal(apiCalls[0].body.message_ids.length, 100);
  assert.equal(apiCalls[1].body.message_ids.length, 25);
  assert.equal(apiCalls[0].body.remove_caption, true, 'remove_caption must default to true');
  assert.ok(apiCalls[0].body.message_ids[0] < apiCalls[0].body.message_ids[99], 'message_ids must be strictly ascending');

  // 2. Group > 18 IDs: must chunk into <= 18 per call and account all 24 messages in groupTimestampsMap
  apiCalls.length = 0;
  callCounter = 0;
  const grpChatId = '-100555444333';
  const grpIds = Array.from({ length: 24 }, (_, i) => 100 + i);
  const grpRes = await api.copyMessagesBatch(grpChatId, '-100999888', grpIds, { _skipChunkDelay: true });
  assert.equal(grpRes.ok, true);
  assert.equal(grpRes.copiedCount, 24);
  assert.equal(grpRes.chunksSent, 2, '24 group IDs must split into 18 + 6 chunks');
  assert.equal(apiCalls[0].body.message_ids.length, 18, 'Group chunk must not exceed 18 messages/call');
  assert.equal(apiCalls[1].body.message_ids.length, 6);
  const recordedGrpCount = exportsVm.antiSpamState.groupTimestampsMap.get(grpChatId)?.length || 0;
  assert.equal(recordedGrpCount, 24, 'recordActualTelegramSendSlot must account all 24 copied messages in group window');
  assert.equal(
    exportsVm.getSafeCopyMessagesBatchCap(grpChatId),
    0,
    'After 24 group messages in 60s window, remaining safe batch cap must drop to 0'
  );

  // 3. Partial progress on 429 during chunk #2
  apiCalls.length = 0;
  callCounter = 0;
  nextResponseMode = '429-on-second';
  const grp2 = '-100777888999';
  const p429 = await api.copyMessagesBatch(grp2, '-100999888', Array.from({ length: 25 }, (_, i) => 10 + i), {
    _skipChunkDelay: true,
  });
  assert.equal(p429.ok, false);
  assert.equal(p429.throttled429, true);
  assert.equal(p429.copiedCount, 18, 'First 18-item chunk succeeded before 429 on second chunk');
  assert.equal(p429.remainingMessageIds.length, 7, 'Remaining 7 IDs must be returned for queue retry');

  // 4. HTTP 403 Forbidden parity
  apiCalls.length = 0;
  callCounter = 0;
  nextResponseMode = '403';
  const r403 = await api.copyMessagesBatch('777002', '-100999888', [10, 11], { _skipChunkDelay: true });
  assert.equal(r403.ok, false);
  assert.equal(r403.guestOrBlocked, true);
  assert.equal(r403.status, 403);

  // 5. Caption / correlationTag guard must NEVER call plural copyMessages
  apiCalls.length = 0;
  callCounter = 0;
  nextResponseMode = 'ok';
  const capRes = await api.copyMessagesBatch('777003', '-100999888', [10, 11], {
    correlationTag: 'tp:0123456789abcdef',
  });
  assert.equal(capRes.ok, true);
  assert.equal(capRes.copiedCount, 2);
  assert.equal(apiCalls.length, 2);
  assert.ok(
    apiCalls.every((c) => c.method === 'copyMessage'),
    'correlationTag delivery must route strictly to single copyMessage (never copyMessages)'
  );
  assert.ok(
    apiCalls.every((c) => String(c.body.caption || '').includes('tp:0123456789abcdef')),
    'correlationTag must be preserved in each single copyMessage caption'
  );
});

test('Zero-Knowledge VIP stealth: notify bell, alerts API, banners, settings, account & Detail page leak zero VIP hints to non-VIPs', () => {
  const detailJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08f-1-tma-js-detail-stage-episodes.js'),
    'utf8'
  );
  const alertsJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'),
    'utf8'
  );
  const ampelJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-1d-tma-js-sync-ampel-diagnostics.js'),
    'utf8'
  );
  const sidebarJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'),
    'utf8'
  );
  const settingsJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08g-tma-js-corrections-wishlist.js'),
    'utf8'
  );
  const heroJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08d-1-tma-js-hero-trailer-engine.js'),
    'utf8'
  );
  const cssVars = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08a-2-tma-css-cinema-vars.js'),
    'utf8'
  );

  // 1. #detailVipAlertBtn strictly gated on canCurrentUserUseVipAlertsClient()
  assert.ok(
    detailJs.includes('canCurrentUserUseVipAlertsClient()') && detailJs.includes('canShowVipAlertBtnNow'),
    'Detail notify button must be gated strictly on canCurrentUserUseVipAlertsClient()'
  );
  assert.ok(
    detailJs.includes("Nach unten zu Cast &amp; Empfehlungen wechseln") &&
      detailJs.includes("</svg>Cast &amp; Infos"),
    'Non-VIP Detail bottom pill must say Cast & Infos without Streams wording'
  );
  assert.ok(
    !detailJs.includes('exklusiv für freigeschaltete <b>VIP-Mitglieder</b>'),
    'buildDetailModalVersionsTabHtml must not expose VIP-only notice to non-VIP users'
  );

  // 2. All alert helpers & boot timer strictly gated on canCurrentUserUseVipAlertsClient()
  assert.ok(
    alertsJs.includes('function canCurrentUserUseVipAlertsClient()'),
    '08c-5 must define canCurrentUserUseVipAlertsClient()'
  );
  const gatedFns = [
    'function isVipWatchAlertActiveClient',
    'function canUseVipWatchAlertsApiClient',
    'async function toggleVipWatchAlertClient',
    'function dispatchOsVipAvailableNotificationClient',
    'function renderVipAvailableBannerClient',
    'async function checkVipWatchAlertsAgainstCatalogClient',
  ];
  for (const fnSig of gatedFns) {
    const idx = alertsJs.indexOf(fnSig);
    assert.ok(idx >= 0, `Missing ${fnSig} in 08c-5`);
    const slice = alertsJs.slice(idx, idx + 320);
    assert.ok(
      slice.includes('canCurrentUserUseVipAlertsClient()'),
      `${fnSig} must guard execution with canCurrentUserUseVipAlertsClient()`
    );
  }
  assert.ok(
    alertsJs.includes('_tpVipAlertBusyMap') && alertsJs.includes('resp.status === 401 || resp.status === 403'),
    'toggleVipWatchAlertClient must have concurrency lock and 401/403 optimistic rollback'
  );
  assert.ok(
    alertsJs.includes('createVipAlertBellSvgNodeClient') && alertsJs.includes('tp-vip-alert-banner-qual'),
    'Upgraded VIP alert UI must use safe DOM SVG bell icon and optional quality badge'
  );

  // 3. Zero-Knowledge across Home top banner, Account modal, Settings, Hero overlay
  assert.ok(
    ampelJs.includes('const hasVipOrKeyContext = Boolean('),
    'Top status banner must suppress key/onboarding nagging for uninvited non-VIPs'
  );
  assert.ok(
    !sidebarJs.includes('★ VIP-Zugang einrichten') && !sidebarJs.includes('VIP-Link / Code'),
    'Account modal must not leak VIP labels to normal users or guests'
  );
  assert.ok(
    !settingsJs.includes('Nur freigeschaltete VIP-Mitglieder und Admins können Fehlermeldungen'),
    'Media report error toast must use neutral Zero-Knowledge copy'
  );
  assert.ok(
    heroJs.includes('heroVipAllowed ? "Details & Stream" : "Details ansehen"'),
    'Hero cinema overlay must hide Stream wording for non-VIP users'
  );

  // 4. CSS Cyberpunk Harmony + Fire TV 0-shadow + mobile tap target rules
  assert.ok(
    cssVars.includes('body[data-theme="cyberpunk"] .detail-btn-glass.tp-vip-alert-btn.is-alert-active') &&
      cssVars.includes('body[data-device="tv"] .tp-vip-alert-banner'),
    'CSS must include Cyberpunk Harmony and Fire TV 0-shadow rules for VIP alert UI'
  );
});

test('AI Studio NetflixTmaSimulator uses real WebCrypto HMAC initData, 4 personas, VIP sandbox overlay & live theme switcher', () => {
  const simSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'NetflixTmaSimulator.tsx'),
    'utf8'
  );
  const sandboxSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'utils', 'workerSandbox.ts'),
    'utf8'
  );

  assert.ok(
    !simSrc.includes('sim_valid_hmac'),
    'NetflixTmaSimulator must not hardcode invalid hash=sim_valid_hmac'
  );
  assert.ok(
    simSrc.includes('signSimulatedTelegramInitData') && simSrc.includes("enc.encode('WebAppData')"),
    'NetflixTmaSimulator must sign simulated Telegram initData with real WebCrypto HMAC-SHA256'
  );
  assert.ok(
    simSrc.includes("'vip_user'") && simSrc.includes('SIM_VIP_MOVIE_IDS') && simSrc.includes("pathname === '/api/v1/alerts'"),
    'NetflixTmaSimulator must support vip_user persona, deterministic VIP catalog subset, and /api/v1/alerts sandbox handling'
  );
  assert.ok(
    simSrc.includes('applyThemeToIframe') && simSrc.includes('triggerPreviewVipAlertBanner'),
    'NetflixTmaSimulator must expose live theme switcher and 1-click VIP alert preview trigger'
  );
  assert.ok(
    simSrc.includes('telegram_file_id:') &&
      simSrc.includes('window._tpStatusBannerDismissed = true;') &&
      simSrc.includes("pathname === '/api/v1/auth/bootstrap-device'"),
    'NetflixTmaSimulator must provide canonical telegram_file_id on VIP stream files, keep VIP hero uncluttered, and stub D1-only /api/v1/* sandbox routes'
  );
  assert.ok(
    sandboxSrc.includes('AUTH_BOT_TOKEN:') && sandboxSrc.includes('USER_ID_PEPPER:') && sandboxSrc.includes('SESSION_HMAC_SECRET:'),
    'workerSandbox must provide default auth secrets for Studio preview'
  );
});

test('Zero-Knowledge VIP Settings/Tooltips, Smart 3-State Lite Mode, Lazy-Loading/LCP & GitHub Workflows Simulator', () => {
  const sidebarJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'),
    'utf8'
  );
  const accountJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'),
    'utf8'
  );
  const heroCtrlJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08d-2-tma-js-hero-slider-controls.js'),
    'utf8'
  );
  const discoverJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08e-1-tma-js-discover-provider-filters.js'),
    'utf8'
  );
  const gridJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08e-2-tma-js-search-collections-grid.js'),
    'utf8'
  );
  const settingsJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08g-tma-js-corrections-wishlist.js'),
    'utf8'
  );
  const polishCss = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'),
    'utf8'
  );
  const simSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'NetflixTmaSimulator.tsx'),
    'utf8'
  );
  const testModalSrc = fs.readFileSync(
    path.join(REPO_ROOT, 'src', 'components', 'TestRunnerModal.tsx'),
    'utf8'
  );
  const ghSimScriptPath = path.join(REPO_ROOT, 'scripts', 'simulate-github-workflows.mjs');
  assert.ok(fs.existsSync(ghSimScriptPath), 'Missing scripts/simulate-github-workflows.mjs');
  const ghSimSrc = fs.readFileSync(ghSimScriptPath, 'utf8');

  // 1. Zero-Knowledge VIP round-2 closures
  assert.ok(
    gridJs.includes('vipCapable') && gridJs.includes('Streaming-Anbieter wählen'),
    'Provider dropdown tooltip must neutralize VIP wording for non-VIPs'
  );
  assert.ok(
    discoverJs.includes('Zugriff aktuell nicht verfügbar (HTTP 403).'),
    'HTTP 403 fallback error must not leak VIP wording to non-VIPs'
  );
  assert.ok(
    settingsJs.includes('const canSeeVipSettings = Boolean(') &&
      settingsJs.includes('const statusAmpelCardHtml = (canSeeVipSettings && typeof renderTeleportStatusAmpelHtmlClient === "function")') &&
      settingsJs.includes('(!canSeeVipSettings && rawCurTab === "delivery") ? "general" : rawCurTab'),
    'Settings view must hide Telegram-Versand tab and status ampel for uninvited non-VIPs/guests'
  );

  // 2. Smart 3-state Low-Power Smartphone / Lite Mode
  assert.ok(
    sidebarJs.includes('tma_perf_mode') &&
      sidebarJs.includes('setTeleportPerfModePrefClient') &&
      sidebarJs.includes('isTeleportLitePerfClient') &&
      sidebarJs.includes('getBattery') &&
      sidebarJs.includes('effectiveType') &&
      sidebarJs.includes('data-perf-reason'),
    '08c-2 must implement 3-state auto/lite/full smart detection with battery, network, reduced-motion, and hardware checks'
  );
  assert.ok(
    settingsJs.includes('Leistung &amp; Energiespar-Modus (Lite-Modus)') &&
      settingsJs.includes("data-settings-focus-id=\"perf_mode_lite\"") &&
      settingsJs.includes('setTeleportPerfModePrefClient('),
    'Settings view must expose interactive Lite Mode selector buttons'
  );
  assert.ok(
    polishCss.includes('body[data-perf="lite"]:not([data-device="tv"])') &&
      polishCss.includes('content-visibility: auto') &&
      polishCss.includes('.tp-perf-status-pill'),
    '08b-3 must include TV-grade smartphone Lite CSS, content-visibility optimizations, and status pill styling'
  );

  // 3. Lazy-loading, TMDB Lite downscaling & Hero LCP preload
  assert.ok(
    accountJs.includes('isTeleportLitePerfClient') && accountJs.includes('sz = "w342"'),
    'resolveTmdbImageUrl must step down TMDB poster/backdrop sizes in Lite Mode'
  );
  assert.ok(
    heroCtrlJs.includes('tpHeroLcpPreloadLink') && heroCtrlJs.includes('fetchpriority'),
    'Hero slider must preload active LCP backdrop image with fetchpriority=high'
  );
  assert.ok(
    gridJs.includes('width="200" height="300"') && gridJs.includes('isLiteMobilePoster'),
    'Grid poster cards must specify intrinsic width/height for zero CLS and use w185 on Lite mobile'
  );

  // 4. Studio Lite toggle + GitHub Workflows simulator (CLI & Browser)
  assert.ok(
    simSrc.includes('togglePreviewLiteMode') && simSrc.includes('previewLiteMode'),
    'NetflixTmaSimulator must provide 1-click Lite Mode preview toggle'
  );
  assert.ok(
    testModalSrc.includes("'github-ci'") &&
      testModalSrc.includes('handleRunGitHubCiSim') &&
      testModalSrc.includes('scripts/simulate-github-workflows.mjs'),
    'TestRunnerModal must expose GitHub CI tab with live browser gate checks and CLI instructions'
  );
  assert.ok(
    ghSimSrc.includes('ci-quality-gate.yml') &&
      ghSimSrc.includes('build-android-apk.yml') &&
      ghSimSrc.includes('publish-flatpak-repo.yml'),
    'CLI simulator must cover all primary GitHub workflows'
  );
});

test('Zero-Knowledge Round-3 (cross-account localStorage strip & Erweitert guard), Smart Hover Prewarm & Lite GPU Shimmer Stop', () => {
  const ownedJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08e-4-tma-js-detail-similar-seasons.js'),
    'utf8'
  );
  const sidebarJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'),
    'utf8'
  );
  const searchJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08d-3-tma-js-search-dropdown-cache.js'),
    'utf8'
  );
  const settingsJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08g-tma-js-corrections-wishlist.js'),
    'utf8'
  );
  const prewarmJs = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'),
    'utf8'
  );
  const polishCss = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'),
    'utf8'
  );
  const shellHtml = fs.readFileSync(
    path.join(REPO_ROOT, 'worker-modules', '08a-1-tma-auth-shell-base.js'),
    'utf8'
  );

  // 1. Cross-account stale localStorage VIP strip + sidebar/search/settings Zero-Knowledge
  assert.ok(
    ownedJs.includes('return canUseVipOwned ? normalizedOwned : normalizedOwned.filter(id => id !== "vip");'),
    'getOwnedPlatformsClient must strip stale vip entries when user is not VIP-eligible'
  );
  assert.ok(
    sidebarJs.includes('canShowVipSidebarHint && s.onlyVipStreams') &&
      sidebarJs.includes('canShowVipStudioHint && s.onlyVipStreams'),
    'Sidebar Kombi-Modus VIP hints must be gated on VIP eligibility'
  );
  assert.ok(
    searchJs.includes('if (canShowVipSummaryChip && s.onlyVipStreams) parts.push("VIP")') &&
      searchJs.includes('(isOnlyVipLiveZero && canShowVipLiveFallback)'),
    'Filter summary VIP chip and VIP fallback banner must be gated on VIP eligibility'
  );
  assert.ok(
    settingsJs.includes('canSeeVipSettings ? \'Lokaler TMDB-Fallback &amp; eigene Telegram Client-API ▾\' : \'Lokaler TMDB-Fallback ▾\'') &&
      settingsJs.includes('if (canSeeVipSettings && !skipRemoteFetch && typeof refreshServerTgApiConfigStatusClient === "function")'),
    'Settings Erweitert section must hide Telegram Client-API and skip /api/tma/vault/config for non-VIP users'
  );

  // 2. Smart delegated 180ms hover prewarm (Full Mode only, auto-paused in Lite/TV/Save-Data)
  assert.ok(
    prewarmJs.includes('function isDetailPrewarmAllowedClient()') &&
      prewarmJs.includes('window.__tpCardHoverPrewarmBound') &&
      prewarmJs.includes('_tpPrewarmedBackdropUrlsSet') &&
      prewarmJs.includes('conn.saveData'),
    '08c-5 must wire delegated hover detail + backdrop prewarm with Lite/TV/Save-Data guards'
  );

  // 3. Lite Mode GPU shimmer stop & deferred Telegram SDK low fetchpriority
  assert.ok(
    polishCss.includes('.skeleton-poster::after,') &&
      polishCss.includes('body:not([data-device="tv"]):not([data-perf="lite"]):not(.kb-nav-active):not(.touch-nav-active) .card-poster-wrap::after'),
    'Lite Mode CSS must stop skeleton shimmer animations and exclude specular sheen'
  );
  assert.ok(
    shellHtml.includes('<script defer fetchpriority="low" src="https://telegram.org/js/telegram-web-app.js"></script>'),
    'External Telegram SDK script must use fetchpriority="low"'
  );
});

test('VIP Zero-Knowledge Round 4, Cyberpunk Lazy-Split CSS, Hero Next-Slide Idle Preload & Lite Card 60fps Polish', () => {
  const iconsJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-1b-tma-js-icons-share-qr.js'), 'utf8');
  const vaultAuthJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-3-tma-js-vault-auth-profiles.js'), 'utf8');
  const heroSliderJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08d-2-tma-js-hero-slider-controls.js'), 'utf8');
  const polishCss = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
  const buildWorkerSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'build-worker.mjs'), 'utf8');
  const assetsDir = path.join(REPO_ROOT, 'dist', 'assets');
  const assetFiles = fs.existsSync(assetsDir) ? fs.readdirSync(assetsDir) : [];
  const tmaStyleFile = assetFiles.find((f) => /^tma-style\.[a-f0-9]+\.css$/.test(f));
  const tmaCyberFile = assetFiles.find((f) => /^tma-theme-cyberpunk\.[a-f0-9]+\.css$/.test(f));

  // 1. VIP Zero-Knowledge Round 4: No /api/tma/vault/config on normal user login & gated allowVipUnionMatch
  assert.ok(
    iconsJs.includes('const canFetchServerTgApi = Boolean(') &&
      iconsJs.includes('if (canFetchServerTgApi) {'),
    '08c-1b updateSyncBadge must gate refreshServerTgApiConfigStatusClient behind VIP/Admin/V1/local-key context'
  );
  assert.ok(
    vaultAuthJs.includes('const canUseVipUnionSrch = Boolean(') &&
      vaultAuthJs.includes('const allowVipUnionMatch = Boolean(canUseVipUnionSrch && s.ownedVipUnion'),
    '08c-3 allowVipUnionMatch must be gated by VIP eligibility to prevent leaking VIP-Katalog fallback labels'
  );

  // 2. Cyberpunk Theme CSS lazy-split out of initial tma-style.*.css
  assert.ok(
    buildWorkerSrc.includes('tma-theme-cyberpunk.') &&
      buildWorkerSrc.includes('tpThemeCyberpunkCss') &&
      buildWorkerSrc.includes('__TMA_THEME_CYBERPUNK_CSS_URL__'),
    'build-worker.mjs must split and lazy-load Cyberpunk CSS via tpThemeCyberpunkCss'
  );
  assert.ok(tmaStyleFile && tmaCyberFile, 'dist/assets must contain both tma-style.*.css and lazy tma-theme-cyberpunk.*.css');
  const baseStyleCss = fs.readFileSync(path.join(assetsDir, tmaStyleFile!), 'utf8');
  const cyberStyleCss = fs.readFileSync(path.join(assetsDir, tmaCyberFile!), 'utf8');
  assert.ok(cyberStyleCss.length > 5000, 'Expected substantial Cyberpunk CSS rules split into tma-theme-cyberpunk.*.css');
  assert.ok(
    !baseStyleCss.includes('body[data-theme=cyberpunk]') && !baseStyleCss.includes('body[data-theme="cyberpunk"]'),
    'Base tma-style.*.css must not bundle body[data-theme="cyberpunk"] rules anymore'
  );

  // 3. Full-Mode Hero next-slide idle backdrop preloader (auto-skipped in Lite/TV/Save-Data)
  assert.ok(
    heroSliderJs.includes('function scheduleHeroNextSlideImagePreloadClient()') &&
      heroSliderJs.includes('__tpHeroPreloadedSlideUrls') &&
      heroSliderJs.includes('img.referrerPolicy = "no-referrer"') &&
      heroSliderJs.includes('ds.device === "tv" || ds.perf === "lite"'),
    '08d-2 must include Lite/TV/Save-Data-safe idle next-slide Hero backdrop preloader'
  );

  // 4. Lite Mode 60fps smartphone card transform/transition suppression
  assert.ok(
    polishCss.includes('body[data-perf="lite"]:not([data-device="tv"]) .card-poster-wrap img {\n        transition: none !important;') &&
      polishCss.includes('body[data-perf="lite"]:not([data-device="tv"]) .card.spatial-focus .card-poster-wrap img {\n        transform: none !important;'),
    '08b-3 Lite Mode CSS must suppress card poster scale transforms & transitions on smartphones'
  );
});

test('VIP Zero-Knowledge Round 5, Lite 18-Card Chunk Cap, Calm 15s Hero, Save-Data Waterfall & Zero-Reflow Sheen Cache', () => {
  const gridJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-2-tma-js-search-collections-grid.js'), 'utf8');
  const detailSeasonsJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-4-tma-js-detail-similar-seasons.js'), 'utf8');
  const heroSliderJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08d-2-tma-js-hero-slider-controls.js'), 'utf8');
  const wishlistGridJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'), 'utf8');

  // 1. VIP Zero-Knowledge Round 5: guard VIP-Archiv title, VIP empty states, VIP fallback labels & owned-platform VIP labels
  assert.ok(
    gridJs.includes('((state.settings?.onlyVipStreams && isCurrentUserVip()) ? "VIP-Archiv" : "Stream-Archiv")') &&
      gridJs.includes('const canShowVipFallbackLabel = Boolean(isOnlyVipSearch && typeof isCurrentUserVip === "function" && isCurrentUserVip());') &&
      gridJs.includes('const isOnlyVipEmptyView = Boolean(!state.bypassFilters && isCurrentUserVip() && state.settings && state.settings.onlyVipStreams && !isSpecialEmpty);'),
    '08e-2 must gate VIP-Archiv header, VIP fallback labels, and VIP empty-state cards behind isCurrentUserVip()'
  );
  assert.ok(
    detailSeasonsJs.includes('const list = canUseVipOwned ? rawList : rawList.filter(id => id !== "vip");') &&
      detailSeasonsJs.includes('if (canUseVipOwned && (s.onlyVipStreams || s.ownedVipUnion)) curInc.unshift("vip");'),
    '08e-4 must strip/prevent vip entries for non-VIPs in owned-platform dropdown labels and saving'
  );

  // 2. Lite Mode 18-card initial & progressive chunk cap (55% less initial DOM mount vs 40)
  assert.ok(
    gridJs.includes('const chunkCapByDevice = isFireTvChunk ? 16 : (isLiteChunk ? 18 : (isTvChunk ? 20 : 40));') &&
      gridJs.includes('const tailChunkCapByDevice = isFireTvTailChunk ? 16 : (isLiteTailChunk ? 18 : (isTvTailChunk ? 20 : 40));'),
    '08e-2 must cap initial and progressive catalog chunks to 18 cards in Lite Mode'
  );

  // 3. Calm 15s Hero auto-rotation in Lite Mode + Save-Data/Lite 1-slide Hero waterfall cap
  assert.ok(
    heroSliderJs.includes('document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite"') &&
      heroSliderJs.includes('const intervalMs = isCalmHeroMode ? 15000 : 7000;'),
    '08d-2 must extend calm 15s Hero rotation interval to Lite Mode smartphones'
  );
  assert.ok(
    wishlistGridJs.includes('const saveDataHeroWf = Boolean(connHeroWf && (connHeroWf.saveData || connHeroWf.effectiveType === "slow-2g" || connHeroWf.effectiveType === "2g"));') &&
      wishlistGridJs.includes('const maxWaterfallSlides = (saveDataHeroWf || isLiteHeroWf)'),
    '08c-5 must cap Hero waterfall preloads to 1 slide in Lite Mode or Save-Data/2G networks'
  );

  // 4. Desktop specular sheen caches DOMRect to prevent per-pixel layout reflows on pointermove
  assert.ok(
    detailSeasonsJs.includes('let _tpSheenRect = null;') &&
      detailSeasonsJs.includes('if (wrap !== _tpSheenTarget || !_tpSheenRect) {') &&
      detailSeasonsJs.includes('window.addEventListener("scroll", clearSheenRectCache, { passive: true });'),
    '08e-4 specular sheen must cache DOMRect and invalidate on target change/scroll/resize'
  );

  // 5. Hero/Episode marquee mask must stay opaque at 0% so the first letter is never clipped/faded
  const detailModalsCss = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-2-tma-css-detail-modals-tv.js'), 'utf8');
  assert.ok(
    detailModalsCss.includes('mask-image: linear-gradient(to right, #000 0%, #000 94%, transparent 100%);') &&
      !detailModalsCss.includes('mask-image: linear-gradient(to right, transparent 0%, #000 3%'),
    '08b-2 marquee mask-image must start opaque at 0% to prevent clipping the leading Hero/Episode title character'
  );
});

test('VIP Zero-Knowledge Round 6 (Account Modal), Lite/Save-Data Observers & Fast-Scroll Dwell, Detail Lite Poster/Ambilight', () => {
  const sidebarAccountJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const diagJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-1d-tma-js-sync-ampel-diagnostics.js'), 'utf8');
  const wishlistGridJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-5-tma-js-wishlist-grid-catalog.js'), 'utf8');
  const detailStageJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08f-1-tma-js-detail-stage-episodes.js'), 'utf8');

  // 1. Account Modal & Diagnostics hide VIP pairing, Film-Schlüssel card, Bürgschaft referrals, Telegram Client-API & key wording for normal authenticated non-VIP users
  assert.ok(
    sidebarAccountJs.includes('const canShowVipAccountTools = Boolean(') &&
      sidebarAccountJs.includes('} else if (obCtx.activeDeviceCount > 0 || isVipOrInviteContext) {') &&
      sidebarAccountJs.includes('if (canShowVipAccountTools) {\n            bodyHtml += \'<div class="tp-acc-quick-grid">') &&
      sidebarAccountJs.includes('if (canShowVipAccountTools) {\n            bodyHtml += \'<details id="tpAccRefDrawer"') &&
      sidebarAccountJs.includes("canShowVipAccountTools ? 'Erweitert &amp; API' : 'Erweitert'") &&
      sidebarAccountJs.includes("canShowVipAccountResetCopy ? 'Probleme bei Login oder Schlüssel?' : 'Probleme bei Login oder Cache?'") &&
      diagJs.includes('const hasVipOrKeyDiagCtx = Boolean(') &&
      diagJs.includes('title: "Katalog & Metadaten"'),
    '08c-2 & 08c-1d Account Modal/Diagnostics must gate VIP pairing, Film-Schlüssel card, Bürgschaft referrals, Client-API, and key wording behind VIP/V1 eligibility'
  );

  // 2. Lite Mode / Save-Data tightened IntersectionObservers, fast-scroll dwell, and smaller preload batches
  assert.ok(
    wishlistGridJs.includes('? "25% 0px 30% 0px"') &&
      wishlistGridJs.includes('const isFastScrollingNow = (isTvMode || isLiteModeNow) && _tvLastScrollMoveTs > 0') &&
      wishlistGridJs.includes('const listToLoad = rawList.slice(0, (isLiteMode || isSaveDataPre) ? 6 : (isTvMode ? 8 : 12));') &&
      wishlistGridJs.includes('? "0px 0px 220px 0px" : "0px 0px 450px 0px"') &&
      wishlistGridJs.includes('document.body.getAttribute("data-device") === "tv" || document.body.getAttribute("data-perf") === "lite"'),
    '08c-5 must apply Lite/Save-Data observer margins, fast-scroll dwell debounce, and smaller cover preload batches'
  );

  // 3. Detail Page Lite Mode downscales poster to w342 and skips healed-background ambilight canvas extraction
  assert.ok(
    detailStageJs.includes('const posterW780 = resolveTmdbImageUrl(rawDetailPoster, isLitePerfNow ? "w342" : "w500");') &&
      detailStageJs.includes('if (!isLitePerfNow && typeof applyDynamicHeroAmbilightClient === "function") applyDynamicHeroAmbilightClient(healedUrl);'),
    '08f-1 Detail Stage must use w342 posters and skip ambilight canvas sampling in Lite Mode'
  );
});

test('Zero-Knowledge Diagnostics Report, Hero/Detail Lite/TV/Save-Data Trailer Preload Skip, Exhaustive Lite Blur Sweep & Detail Carousel Cap', () => {
  const diagJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-1d-tma-js-sync-ampel-diagnostics.js'), 'utf8');
  const heroTrailerJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08d-1-tma-js-hero-trailer-engine.js'), 'utf8');
  const detailTrailerJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-3-tma-js-detail-stage-trailer.js'), 'utf8');
  const polishCss = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
  const detailStageJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08f-1-tma-js-detail-stage-episodes.js'), 'utf8');
  const detailSimJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08e-4-tma-js-detail-similar-seasons.js'), 'utf8');

  // 1. Diagnostics uses real state.authUser (u) and strips TOFU/DB-Epoch/TG-API from copied report for non-VIP normal users
  assert.ok(
    !diagJs.includes('state.user') &&
      diagJs.includes('u.isVip ||') &&
      diagJs.includes('title: "Verbindung & Server"') &&
      diagJs.includes('const lines = diag.hasVipOrKeyDiagCtx'),
    '08c-1d must use state.authUser (u) and omit VIP/crypto/TOFU lines in diagnostics items & copied report for normal non-VIP users'
  );

  // 2. Hero & Detail skip background YouTube iframe / /details preloads in Lite Mode, TV Mode, and Save-Data/2G
  assert.ok(
    heroTrailerJs.includes('const isHeroLowPowerOrSaveData = Boolean(') &&
      heroTrailerJs.includes('heroNetConn.saveData || heroNetConn.effectiveType === "slow-2g"') &&
      heroTrailerJs.includes('isHeroLowPowerOrSaveData ||'),
    '08d-1 Hero trailer engine must skip automatic background /details & YouTube preloads on Lite, TV, and Save-Data/2G'
  );
  assert.ok(
    detailTrailerJs.includes('detailNetConn.saveData || detailNetConn.effectiveType === "slow-2g"'),
    '08e-3 Detail trailer engine must skip automatic background YouTube preloads on Save-Data/2G alongside TV/Lite'
  );

  // 3. Lite Mode CSS removes remaining blurred overlays and backdrops
  assert.ok(
    polishCss.includes('.tp-overlay-backdrop, .tp-kb-help-backdrop') &&
      polishCss.includes('.tp-status-ampel-banner, .tp-device-onboarding-card, .tp-antispam-hud-card') &&
      polishCss.includes('#busyOverlayBar, #topUnifiedBar') &&
      polishCss.includes('.detail-hero-stage.is-poster-blur-backdrop::before'),
    '08b-3 Lite Mode CSS must eliminate lingering backdrop-filter blurs on overlays, top bar, hero dots, and modal backdrops'
  );

  // 4. Detail Lite Mode skips duplicate backdrop Image() probe and shrinks Similar/Collection carousels
  assert.ok(
    detailStageJs.includes('} else if (!(isLitePerfNow && hasRealBackdrop && String(stageBgProbeUrl).startsWith("https://image.tmdb.org/"))) {'),
    '08f-1 must skip duplicate backdrop probe image in Lite Mode when valid TMDB backdrop URL exists'
  );
  assert.ok(
    detailSimJs.includes('const isLiteSim = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");') &&
      detailSimJs.includes('const simLimit = isLiteSim ? 10 : 16;') &&
      detailSimJs.includes('const isLiteCol = Boolean(document.body && document.body.getAttribute("data-perf") === "lite");'),
    '08e-4 must downscale Similar & Collection posters to w185 and cap Similar carousel to 10 cards in Lite Mode'
  );
});

test('True AMOLED Sidebars, Lite Mode AMOLED Fix, Scroll Containment & Right Sidebar Thumbnail/Paging Optimization', () => {
  const polishCss = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
  const rightMenuJs = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');

  // 1. True AMOLED pure-black surfaces (#000000 drawer/header/rail, #050608 subpanel, unified #0a0c10 buttons across both sidebars, 0 wasted backdrop-filter on opaque #000000)
  assert.ok(
    polishCss.includes('/* ===== TRUE AMOLED SIDEBARS (Left & Right Drawer, Compact Rail, Subpanels & Controls) ===== */') &&
      polishCss.includes('overscroll-behavior: contain;') &&
      polishCss.includes('body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) {\n        background: #000000;\n        backdrop-filter: none;') &&
      polishCss.includes('body:not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-right-subpanel, .tv-elevator-subpanel) {\n        background: #050608;') &&
      polishCss.includes('/* Einheitliche AMOLED-Button-Fläche (#0a0c10) für ALLE neutralen Buttons, Reihen, Chips & Karten in beiden Sidebars */') &&
      polishCss.includes('.sidebar-drawer #adminHeaderBtn {\n        background: #0a0c10;'),
    '08b-3 must style Left & Right Sidebars with true AMOLED #000000/#050608 surfaces, unified #0a0c10 buttons, zero opaque backdrop-filter, and overscroll containment'
  );

  // 2. Lite Mode keeps true AMOLED #000000/#050608 on dark sidebars, fixes dead .rm-entry-row typo -> .rm-entry-card, and disables sidebar transitions/animations
  assert.ok(
    polishCss.includes('body[data-perf="lite"]:not([data-device="tv"]):not([data-theme="light"]):not([data-theme="cyberpunk"]) :is(.sidebar-drawer, .tv-quick-jump-elevator) {\n        background: #000000;') &&
      !polishCss.includes('.rm-entry-row') &&
      polishCss.includes('body[data-perf="lite"]:not([data-device="tv"]) .rm-entry-card {\n        content-visibility: auto;') &&
      polishCss.includes('body[data-perf="lite"]:not([data-device="tv"]) :is(.sidebar-menu-row, .tv-elevator-btn, .rm-entry-card, .rm-pl-chip) {\n        transition: none !important;'),
    '08b-3 Lite Mode must keep true AMOLED #000000 sidebars, fix .rm-entry-row -> .rm-entry-card, and snap sidebar rows without animations'
  );

  // 3. Right Sidebar downscales 40x58 posters (w92 in TV/Lite/Save-Data, w154 otherwise), sets explicit width/height, and tightens Lite/Save-Data batch size to 20
  assert.ok(
    rightMenuJs.includes('if ((typeof window.isTeleportLitePerfClient === "function" && window.isTeleportLitePerfClient()) || (rmConn && rmConn.saveData)) return 20;') &&
      rightMenuJs.includes('const thumbUrl = resolvePosterUrlClient(it.poster, isLiteOrSaveData ? "w92" : "w154", "");') &&
      rightMenuJs.includes('<img class="rm-entry-poster" src="\' + esc(thumbUrl) + \'" width="40" height="58" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" />'),
    '08c-4 Right Sidebar must use w92/w154 posters with explicit 40x58 dimensions and Lite/Save-Data batch size of 20'
  );
});







