import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHmac, webcrypto } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

import {
  buildCatalogAadV2,
  buildProgressAadV2,
  buildWatchlistAadV2,
} from '../src/crypto/teleport-crypto';
import {
  KeyringMap,
  bytesToBase64Url,
  deriveEd25519PublicKeyRaw,
  encryptGcmV2Envelope,
  signR2SnapshotManifest,
  verifyR2SnapshotManifest,
  type R2SnapshotManifestSigned,
} from '../src/crypto/teleport-crypto-v2';
import { TelePortClientKeyring } from '../src/crypto/teleport-keyring';
import {
  CatalogIdbError,
  CatalogIdbStorage,
} from '../src/catalog/sync/idb-storage';
import { CATALOG_IDB_STORES } from '../src/catalog/sync/types-and-helpers';
import {
  TelePortCatalogSyncEngine,
} from '../src/catalog/teleport-catalog-sync';
import { exportCatalogSnapshotR2 } from '../scripts/export-catalog-snapshot';
import { acquireUploadLock } from '../scripts/upload-d1-bulk';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

function deterministicBytes(seed: number, len = 32): Uint8Array {
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    out[i] = (seed * 41 + i * 19 + 7) & 0xff;
  }
  return out;
}

function createSqliteD1Shim(sqlite: DatabaseSync) {
  function makeStmt(sql: string, params: unknown[] = []) {
    return {
      _sql: sql,
      _params: params,
      bind(...args: unknown[]) {
        return makeStmt(sql, args);
      },
      async first<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const row = stmt.get(...(params as any[]));
        return (row ?? null) as T | null;
      },
      async all<T = Record<string, unknown>>() {
        const stmt = sqlite.prepare(sql);
        const results = stmt.all(...(params as any[])) as T[];
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        const stmt = sqlite.prepare(sql);
        const info = stmt.run(...(params as any[]));
        return { success: true, meta: { changes: Number(info.changes ?? 0) } };
      },
    };
  }
  return {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
      const out: Array<{ success: boolean; results?: unknown[]; meta?: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const s of stmts) {
          const st = sqlite.prepare(s._sql);
          if (/^\s*SELECT|^\s*PRAGMA/i.test(s._sql)) {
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
      sqlite.exec(sql);
      return { count: 1 };
    },
  };
}

function createMemoryKvShim() {
  const store = new Map<string, string>();
  return {
    store,
    async get(key: string, type?: string) {
      const raw = store.get(key);
      if (raw === undefined) return null;
      if (type === 'json') return JSON.parse(raw);
      return raw;
    },
    async put(key: string, value: string) {
      store.set(key, String(value));
    },
    async delete(key: string) {
      store.delete(key);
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
  params.set('user', JSON.stringify({ id: Number(tgUserId), first_name: 'SyncTester' }));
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

async function signAdminHeaders(
  method: string,
  pathWithQuery: string,
  rawBody: string,
  privKey: CryptoKey
): Promise<Record<string, string>> {
  const ts = String(Date.now());
  const nonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(16)));
  const hashBuf = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(rawBody));
  const bodyHashHex = Buffer.from(hashBuf).toString('hex');
  const payload = [method.toUpperCase(), pathWithQuery, bodyHashHex, ts, nonce].join('\n');
  const sigBuf = await webcrypto.subtle.sign('Ed25519', privKey, new TextEncoder().encode(payload));
  return {
    'Content-Type': 'application/json',
    'X-Admin-Timestamp': ts,
    'X-Admin-Nonce': nonce,
    'X-Admin-Sig': bytesToBase64Url(new Uint8Array(sigBuf)),
  };
}

async function signDevAuthV2Headers(params: {
  method: string;
  pathWithQuery: string;
  rawBody: string;
  deviceId: string;
  devicePrivKey: CryptoKey;
  tsMs?: number;
}): Promise<Record<string, string>> {
  const ts = String(params.tsMs ?? Date.now());
  const hashBuf = await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(params.rawBody));
  const bodyHashHex = Buffer.from(hashBuf).toString('hex');
  const payload = `TP_DEV_AUTH_V2\n${params.method.toUpperCase()}\n${params.pathWithQuery}\n${params.deviceId}\n${ts}\n${bodyHashHex}`;
  const sigBuf = await webcrypto.subtle.sign('Ed25519', params.devicePrivKey, new TextEncoder().encode(payload));
  return {
    'Content-Type': 'application/json',
    'X-Device-Id': params.deviceId,
    'X-TP-Timestamp': ts,
    'X-TP-Body-Sha256': bodyHashHex,
    'X-TP-Signature': bytesToBase64Url(new Uint8Array(sigBuf)),
  };
}

function createMockKeyring(params: {
  keyringMap: KeyringMap;
  userKeyBytes?: Uint8Array | null;
  userHash?: string;
  sessionToken?: string;
  adminPubB64u?: string | null;
  r2PublicUrl?: string | null;
  fetchImpl: (input: string, init?: RequestInit) => Promise<Response>;
}): TelePortClientKeyring {
  const userKey = params.userKeyBytes ?? null;
  const userHash = params.userHash ?? 'uh_test_user';
  const sessionToken = params.sessionToken ?? 'sess_tok_test';
  const mock = {
    init: async () => {},
    isDeviceRevoked: () => false,
    isExplicitLogoutActive: () => false,
    getHighestSeenKeyVersion: () => params.keyringMap.activeVersion,
    getR2SnapshotPublicUrl: () => params.r2PublicUrl ?? null,
    getPinnedAdminPubKey: () => params.adminPubB64u ?? null,
    getMeta: () => ({ user_hash: userHash }),
    getServerNowMs: () => Date.now(),
    getSessionToken: () => sessionToken,
    getDeviceId: () => 'dev_test_01',
    getKeyringMap: () => {
      if (params.keyringMap.size === 0) return null;
      const cloned = new Map<number, Uint8Array>();
      for (const ver of params.keyringMap.listVersions()) {
        cloned.set(ver, params.keyringMap.getKey(ver));
      }
      return new KeyringMap(cloned, params.keyringMap.activeVersion);
    },
    getAllLiveAppKeysMap: () => {
      const out = new Map<number, Uint8Array>();
      for (const ver of params.keyringMap.listVersions()) {
        out.set(ver, new Uint8Array(params.keyringMap.getKey(ver)));
      }
      return out;
    },
    hasLiveAppKey: () => params.keyringMap.size > 0,
    getLiveAppKey: (version?: number) => {
      const targetVer =
        typeof version === 'number' && Number.isInteger(version) && version >= 1
          ? version
          : params.keyringMap.activeVersion;
      if (!params.keyringMap.hasVersion(targetVer)) return null;
      return {
        keyVersion: targetVer,
        keyBytes: new Uint8Array(params.keyringMap.getKey(targetVer)),
      };
    },
    hasUserPrivateKey: () => Boolean(userKey && userKey.byteLength === 32),
    getUserPrivateKey: () => {
      if (!userKey) throw new Error('NO_USER_KEY');
      return new Uint8Array(userKey);
    },
    buildPureBrowserDeviceAuthHeaders: () => ({}),
    onLiveAppKeyAvailable: () => () => {},
    ensureReadyForSync: async () => true,
    refreshMyEnvelopes: async () => false,
    refreshSelfEnvelopes: async () => false,
    refreshStaleKeyEnvelopes: async () => false,
    fetchWithKeyringAuth: (url: string, init?: RequestInit) => params.fetchImpl(url, init),
  };
  return mock as unknown as TelePortClientKeyring;
}

function createFakeIndexedDb(options?: {
  abortNextCatalogBatchWith?: Error | null;
}) {
  const stores = new Map<string, Map<string, unknown>>();
  const keyPaths = new Map<string, string>();
  let abortNextCatalogBatchWith = options?.abortNextCatalogBatchWith ?? null;

  function makeReq<T>(val?: T) {
    const req: Record<string, unknown> = {
      result: val,
      error: null,
      onsuccess: null as null | (() => void),
      onerror: null as null | (() => void),
    };
    return req;
  }

  function createDbHandle() {
    const objectStoreNames = {
      contains(name: string) {
        return stores.has(name);
      },
    };
    const db = {
      objectStoreNames,
      onclose: null as null | (() => void),
      onversionchange: null as null | (() => void),
      close() {},
      createObjectStore(name: string, cfg?: { keyPath?: string }) {
        if (!stores.has(name)) stores.set(name, new Map());
        keyPaths.set(name, cfg?.keyPath || 'key');
        return {
          createIndex() {},
        };
      },
      transaction(storeNames: string | string[], mode: string) {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        const isCatalogBatch =
          mode === 'readwrite' &&
          names.includes(CATALOG_IDB_STORES.MEDIA_CATALOG);
        const abortErr = isCatalogBatch && abortNextCatalogBatchWith ? abortNextCatalogBatchWith : null;
        if (abortErr) {
          abortNextCatalogBatchWith = null;
        }
        const pendingOps: Array<() => void> = [];
        const tx: Record<string, unknown> = {
          error: null,
          oncomplete: null as null | (() => void),
          onerror: null as null | (() => void),
          onabort: null as null | (() => void),
          objectStore(storeName: string) {
            if (!stores.has(storeName)) stores.set(storeName, new Map());
            const map = stores.get(storeName)!;
            const kp = keyPaths.get(storeName) || 'key';
            return {
              put(val: Record<string, unknown>) {
                const req = makeReq(undefined);
                pendingOps.push(() => {
                  const key = String(val[kp]);
                  map.set(key, structuredClone(val));
                  if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                });
                return req;
              },
              delete(key: string) {
                const req = makeReq(undefined);
                pendingOps.push(() => {
                  map.delete(String(key));
                  if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                });
                return req;
              },
              clear() {
                const req = makeReq(undefined);
                pendingOps.push(() => {
                  map.clear();
                  if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                });
                return req;
              },
              get(key: string) {
                const req = makeReq(undefined);
                pendingOps.push(() => {
                  const v = map.get(String(key));
                  req.result = v === undefined ? undefined : structuredClone(v);
                  if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                });
                return req;
              },
              getAll() {
                const req = makeReq([] as unknown[]);
                pendingOps.push(() => {
                  req.result = Array.from(map.values()).map((v) => structuredClone(v));
                  if (typeof req.onsuccess === 'function') (req.onsuccess as () => void)();
                });
                return req;
              },
            };
          },
        };
        queueMicrotask(() => {
          if (abortErr) {
            tx.error = abortErr;
            if (typeof tx.onabort === 'function') {
              (tx.onabort as () => void)();
            }
            return;
          }
          for (const op of pendingOps) op();
          if (typeof tx.oncomplete === 'function') {
            (tx.oncomplete as () => void)();
          }
        });
        return tx;
      },
    };
    return db;
  }

  const fakeIdb = {
    open(_name: string, _version?: number) {
      const req: Record<string, unknown> = {
        result: null,
        error: null,
        onupgradeneeded: null as null | (() => void),
        onsuccess: null as null | (() => void),
        onerror: null as null | (() => void),
        onblocked: null as null | (() => void),
      };
      queueMicrotask(() => {
        const db = createDbHandle();
        req.result = db;
        if (typeof req.onupgradeneeded === 'function') {
          (req.onupgradeneeded as () => void)();
        }
        if (typeof req.onsuccess === 'function') {
          (req.onsuccess as () => void)();
        }
      });
      return req;
    },
  };

  return {
    fakeIdb,
    stores,
    setAbortNextCatalogBatch(err: Error | null) {
      abortNextCatalogBatchWith = err;
    },
  };
}

async function runTests(): Promise<void> {
  console.log('=== TelePort Sync & D1 Architecture Bugfixes Regression Suite ===');

  const workerMod = await import(path.join(REPO_ROOT, 'build', 'worker.js'));
  const worker = workerMod.default;
  const origFetch = globalThis.fetch;
  const origIdb = (globalThis as Record<string, unknown>).indexedDB;
  const origWindow = (globalThis as Record<string, unknown>).window;
  const origDocument = (globalThis as Record<string, unknown>).document;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-sync-fixes-'));

  try {
    // =========================================================================
    // TEST 1: Watchlist AES-GCM v2 AAD-Revision-Mismatch CAS + Keepalive
    // =========================================================================
    {
      const sqlite = new DatabaseSync(':memory:');
      const db = createSqliteD1Shim(sqlite);
      const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const adminPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey)));
      const botToken = '111222:TEST_WATCHLIST_AAD_BOT';
      const adminTgId = '555000111';
      const env: Record<string, unknown> = {
        DB: db,
        BOT_TOKEN: botToken,
        AUTH_BOT_TOKEN: botToken,
        USER_ID_PEPPER: 'test_wl_aad_pepper_0001',
        SESSION_HMAC_SECRET: 'test_wl_aad_session_0001',
        ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
        ADMIN_IDS: adminTgId,
      };
      const ctx = { waitUntil: (p: Promise<unknown>) => void p };

      const initData = buildSignedInitData(botToken, adminTgId, Math.floor(Date.now() / 1000), { query_id: 'wl1' });
      const authRes = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/auth/tma', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData }),
        }),
        env,
        ctx
      );
      assert.equal(authRes.status, 200);
      const authJson = (await authRes.json()) as { user_hash: string; session_token: string };
      const userKey = deterministicBytes(0x33, 32);
      const appKey = deterministicBytes(0x44, 32);

      // 1a. Advance profile revision to 1 via POST /api/user/progress
      const progAad = buildProgressAadV2(authJson.user_hash, 'default', 'm_501', 0, 0, 1, 1);
      const progEnc = await encryptGcmV2Envelope(
        JSON.stringify({ position_sec: 120, duration_sec: 3600, completed: false, updated_at: Date.now() }),
        userKey,
        progAad,
        4096
      );
      const progRes = await worker.fetch(
        new Request('https://teleport.example.test/api/user/progress', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authJson.session_token}`,
          },
          body: JSON.stringify({
            media_id: 'm_501',
            season: 0,
            episode: 0,
            profile_id: 'default',
            key_version: 1,
            expected_revision_id: 0,
            aad_revision_id: 1,
            client_updated_at: Date.now(),
            encrypted_state_b64u: progEnc,
          }),
        }),
        env,
        ctx
      );
      assert.equal(progRes.status, 200);
      const progBody = (await progRes.json()) as { revision_id: number };
      assert.equal(progBody.revision_id, 1);

      // 1b. POST /api/user/watchlist with stale aad_revision_id=1 -> 409 AAD_REVISION_MISMATCH + next_revision_id=2
      const staleWlAad = buildWatchlistAadV2(authJson.user_hash, 'default', 'm_501', 1, 1);
      const staleWlEnc = await encryptGcmV2Envelope(
        JSON.stringify({ title: 'Movie 501', media_type: 'movie', added_at: Date.now(), updated_at: Date.now() }),
        userKey,
        staleWlAad,
        4096
      );
      const wlMismatchRes = await worker.fetch(
        new Request('https://teleport.example.test/api/user/watchlist', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${authJson.session_token}`,
          },
          body: JSON.stringify({
            media_id: 'm_501',
            profile_id: 'default',
            key_version: 1,
            base_revision_id: 0,
            aad_revision_id: 1,
            client_updated_at: Date.now(),
            is_deleted: 0,
            encrypted_item_b64u: staleWlEnc,
          }),
        }),
        env,
        ctx
      );
      assert.equal(wlMismatchRes.status, 409);
      const wlMismatchBody = (await wlMismatchRes.json()) as { error: string; next_revision_id: number };
      assert.equal(wlMismatchBody.error, 'AAD_REVISION_MISMATCH');
      assert.equal(wlMismatchBody.next_revision_id, 2);
      const wlRowsAfterReject = sqlite.prepare('SELECT COUNT(*) AS c FROM watchlist').get() as { c: number };
      assert.equal(wlRowsAfterReject.c, 0, 'Rejected AAD mismatch must not write watchlist row');

      // 1c. Client engine hits 409 AAD_REVISION_MISMATCH, re-encrypts with rev=2, succeeds, and pulls cleanly
      const seenWatchlistAads: number[] = [];
      const workerFetchBridge = async (input: string, init?: RequestInit): Promise<Response> => {
        if (input.startsWith('/api/user/watchlist') && typeof init?.body === 'string') {
          const parsed = JSON.parse(init.body) as { aad_revision_id?: number };
          if (typeof parsed.aad_revision_id === 'number') {
            seenWatchlistAads.push(parsed.aad_revision_id);
          }
        }
        const headers = new Headers(init?.headers || {});
        if (!headers.has('Authorization')) {
          headers.set('Authorization', `Bearer ${authJson.session_token}`);
        }
        return worker.fetch(new Request(`https://teleport.example.test${input}`, { ...init, headers }), env, ctx);
      };
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, appKey]]), 1);
      const kr1 = createMockKeyring({
        keyringMap: km,
        userKeyBytes: userKey,
        userHash: authJson.user_hash,
        sessionToken: authJson.session_token,
        fetchImpl: workerFetchBridge,
      });
      const sync1 = new TelePortCatalogSyncEngine(kr1);
      const savedWlRec = await sync1.setWatchlistItem(
        {
          media_id: 'm_501',
          profile_id: 'default',
          is_deleted: 0,
          item: { title: 'Movie 501', media_type: 'movie', tmdb_id: 501 },
        },
        false
      );
      const syncedOk = await (
        sync1 as unknown as { syncSingleWatchlistRecord: (rec: unknown) => Promise<boolean> }
      ).syncSingleWatchlistRecord(savedWlRec);
      assert.equal(syncedOk, true, 'Watchlist sync must recover from 409 AAD_REVISION_MISMATCH and succeed');
      assert.deepEqual(
        seenWatchlistAads,
        [1, 2],
        'Client must first attempt aad_revision_id=1, receive 409 AAD_REVISION_MISMATCH, and retry with aad_revision_id=2'
      );

      // Fresh client instance pulls user state and verifies watchlist decrypts cleanly (watchlistMerged === 1)
      const sync2 = new TelePortCatalogSyncEngine(kr1);
      const pulled = await sync2.pullUserStateOnce(true);
      assert.equal(pulled.ok, true);
      assert.equal(pulled.watchlistMerged, 1, 'Pulled watchlist entry must decrypt cleanly with matching AAD');
      assert.equal(sync2.isInWatchlist('m_501', 'default'), true);

      // 1d. Keepalive flush uses cached profile-wide head_revision_id (from GET /api/user/state)
      //     so even an item with older/0 item revision sends aad_revision_id = head + 1 without 409!
      const keepalivePayloads: Array<Record<string, unknown>> = [];
      const keepaliveStatuses: number[] = [];
      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes('/api/user/watchlist') && init?.keepalive === true && typeof init.body === 'string') {
          keepalivePayloads.push(JSON.parse(init.body) as Record<string, unknown>);
          const res = await workerFetchBridge(urlStr, init);
          keepaliveStatuses.push(res.status);
          return res;
        }
        return workerFetchBridge(urlStr, init);
      }) as typeof fetch;

      await sync2.setWatchlistItem(
        {
          media_id: 'm_502',
          profile_id: 'default',
          is_deleted: 0,
          item: { title: 'Movie 502', media_type: 'movie', tmdb_id: 502 },
        },
        false
      );
      sync2.flushPendingOnPageHideOrHidden();
      // Give async worker bridge enough time to complete on loaded CI/local CPUs
      for (let waitIdx = 0; waitIdx < 100 && keepaliveStatuses.length === 0; waitIdx++) {
        await new Promise((r) => setTimeout(r, 10));
      }
      assert.equal(keepalivePayloads.length, 1, 'Keepalive flush must send pending watchlist entry');
      assert.equal(
        keepalivePayloads[0].aad_revision_id,
        3,
        `Keepalive must pre-encrypt with cached profile head_revision_id + 1 (=3), got ${String(keepalivePayloads[0].aad_revision_id)}`
      );
      assert.equal(
        keepaliveStatuses[0],
        200,
        `Real Worker must accept keepalive on first attempt (no 409 AAD_REVISION_MISMATCH), got ${String(keepaliveStatuses[0])}`
      );
      globalThis.fetch = origFetch;
      console.log('[PASS] 1. Watchlist AES-GCM v2 AAD-Revision-Mismatch CAS, auto-retry & keepalive head_revision_id verified');
    }

    // =========================================================================
    // TEST 2: GET /api/user/state >250 Pagination + s_* -> tv_* + Async Races
    // =========================================================================
    {
      const userHash = 'uh_pag_test';
      const userKey = deterministicBytes(0x51, 32);
      const appKey = deterministicBytes(0x52, 32);
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, appKey]]), 1);

      const totalProgress = 270;
      const totalWatchlist = 260;
      const allProgressRows: Array<Record<string, unknown>> = [];
      const allWatchlistRows: Array<Record<string, unknown>> = [];

      // Include legacy s_42 among the rows (AAD bound to raw 's_42')
      for (let i = 1; i <= totalProgress; i++) {
        const rawMediaId = i === 1 ? 's_42' : `m_${1000 + i}`;
        const rev = i;
        const aad = buildProgressAadV2(userHash, 'default', rawMediaId, 0, 0, 1, rev);
        const enc = await encryptGcmV2Envelope(
          JSON.stringify({ position_sec: i * 10, duration_sec: 3600, completed: false, updated_at: 1_750_000_000_000 + i }),
          userKey,
          aad,
          4096
        );
        allProgressRows.push({
          media_id: rawMediaId,
          season: 0,
          episode: 0,
          profile_id: 'default',
          key_version: 1,
          revision_id: rev,
          client_updated_at: 1_750_000_000_000 + i,
          updated_at: 1_750_000_000_000 + i,
          encrypted_state_b64u: enc,
        });
      }
      for (let i = 1; i <= totalWatchlist; i++) {
        const rawMediaId = i === 1 ? 's_42' : `m_${2000 + i}`;
        const rev = totalProgress + i;
        const aad = buildWatchlistAadV2(userHash, 'default', rawMediaId, 1, rev);
        const enc = await encryptGcmV2Envelope(
          JSON.stringify({ title: `Item ${i}`, media_type: i === 1 ? 'tv' : 'movie', added_at: 1_750_000_000_000 + i, updated_at: 1_750_000_000_000 + i }),
          userKey,
          aad,
          4096
        );
        allWatchlistRows.push({
          media_id: rawMediaId,
          profile_id: 'default',
          key_version: 1,
          revision_id: rev,
          is_deleted: 0,
          client_updated_at: 1_750_000_000_000 + i,
          updated_at: 1_750_000_000_000 + i,
          encrypted_item_b64u: enc,
        });
      }

      const PAGE_SIZE = 250;
      let failPage2 = true;
      let userStateCalls = 0;
      const paginatedFetch = async (url: string): Promise<Response> => {
        if (!url.startsWith('/api/user/state')) {
          return new Response(JSON.stringify({ ok: true, revision_id: 999 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        userStateCalls++;
        const parsed = new URL(url, 'https://worker.local');
        const pCurRev = Number(parsed.searchParams.get('progress_cursor_rev') || '0');
        const wCurRev = Number(parsed.searchParams.get('watchlist_cursor_rev') || '0');
        if (failPage2 && (pCurRev > 0 || wCurRev > 0)) {
          return new Response('Internal Server Error', { status: 500 });
        }
        const pRem = allProgressRows.filter((r) => Number(r.revision_id) > pCurRev);
        const wRem = allWatchlistRows.filter((r) => Number(r.revision_id) > wCurRev);
        const pSlice = pRem.slice(0, PAGE_SIZE);
        const wSlice = wRem.slice(0, PAGE_SIZE);
        const pHasMore = pRem.length > PAGE_SIZE;
        const wHasMore = wRem.length > PAGE_SIZE;
        const lastP = pSlice[pSlice.length - 1];
        const lastW = wSlice[wSlice.length - 1];
        return new Response(
          JSON.stringify({
            ok: true,
            latest_revision_id: totalProgress + totalWatchlist,
            has_more: pHasMore || wHasMore,
            progress_has_more: pHasMore,
            watchlist_has_more: wHasMore,
            watch_progress: pSlice,
            watchlist: wSlice,
            next_cursor: {
              progress: lastP
                ? {
                    cursor_rev: lastP.revision_id,
                    cursor_media_id: lastP.media_id,
                    cursor_season: lastP.season,
                    cursor_episode: lastP.episode,
                  }
                : null,
              watchlist: lastW
                ? {
                    cursor_rev: lastW.revision_id,
                    cursor_media_id: lastW.media_id,
                  }
                : null,
            },
          }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              ETag: 'W/"us-head-530"',
            },
          }
        );
      };

      const kr = createMockKeyring({
        keyringMap: km,
        userKeyBytes: userKey,
        userHash,
        sessionToken: 'sess_pag',
        fetchImpl: paginatedFetch,
      });
      const sync = new TelePortCatalogSyncEngine(kr);

      // 2a. Aborted page 2 (500) must NOT advance user_state_cursor_rev or user_state_etag
      const abortedPull = await sync.pullUserStateOnce(true);
      assert.equal(abortedPull.ok, false, 'Aborted page 2 must return ok=false');
      assert.equal(abortedPull.progressMerged, 250);
      assert.equal(abortedPull.watchlistMerged, 250);
      const metaCursorAfterAbort = await (
        sync as unknown as { getMetaValue: <T>(k: string, fb: T) => Promise<T> }
      ).getMetaValue('user_state_cursor_rev', 0);
      const metaEtagAfterAbort = await (
        sync as unknown as { getMetaValue: <T>(k: string, fb: T) => Promise<T> }
      ).getMetaValue('user_state_etag', '');
      assert.equal(metaCursorAfterAbort, 0, 'user_state_cursor_rev must NOT advance on incomplete pagination');
      assert.equal(metaEtagAfterAbort, '', 'user_state_etag must NOT advance on incomplete pagination');

      // 2b. Complete pagination across >250 progress & >250 watchlist rows + s_42 -> tv_42 canonicalization
      failPage2 = false;
      userStateCalls = 0;
      const fullPull = await sync.pullUserStateOnce(true);
      assert.equal(fullPull.ok, true);
      assert.equal(userStateCalls, 2, 'Expected exactly 2 paginated GET /api/user/state requests');
      assert.equal(fullPull.progressMerged, totalProgress - 250);
      assert.equal(fullPull.watchlistMerged, totalWatchlist - 250);
      assert.equal(sync.getAllWatchProgress().length, totalProgress);
      assert.equal(sync.getActiveWatchlist('default').length, totalWatchlist);
      // Verify s_42 was canonicalized to tv_42 while decrypting raw s_42 AAD
      assert.equal(sync.getWatchProgress('tv_42', 0, 0, 'default')?.state.position_sec, 10);
      assert.equal(sync.isInWatchlist('tv_42', 'default'), true);
      const progressMapInternal = (sync as unknown as { progressMap: Map<string, unknown> }).progressMap;
      const watchlistMapInternal = (sync as unknown as { watchlistMap: Map<string, unknown> }).watchlistMap;
      assert.equal(progressMapInternal.has('default:s_42:0:0'), false, 'Legacy s_42 key must not duplicate in progressMap');
      assert.equal(watchlistMapInternal.has('default:s_42'), false, 'Legacy s_42 key must not duplicate in watchlistMap');
      const metaCursorDone = await (
        sync as unknown as { getMetaValue: <T>(k: string, fb: T) => Promise<T> }
      ).getMetaValue('user_state_cursor_rev', 0);
      assert.equal(metaCursorDone, totalProgress + totalWatchlist);

      // 2c. Async races: saveLocalWatchProgress, setWatchlistItem, and double toggleWatchlistItem
      const p1 = sync.saveLocalWatchProgress(
        {
          media_id: 'm_9991',
          position_sec: 100,
          duration_sec: 1000,
          profile_id: 'default',
        },
        true
      );
      const p2 = sync.saveLocalWatchProgress(
        {
          media_id: 'm_9991',
          position_sec: 250,
          duration_sec: 1000,
          profile_id: 'default',
        },
        true
      );
      await Promise.all([p1, p2]);
      assert.equal(
        sync.getWatchProgress('m_9991', 0, 0, 'default')?.state.position_sec,
        250,
        'Newer saveLocalWatchProgress must never be overwritten by older async write'
      );

      const w1 = sync.setWatchlistItem(
        {
          media_id: 'm_9992',
          profile_id: 'default',
          is_deleted: 0,
          item: { title: 'Race Item' },
        },
        false
      );
      const w2 = sync.setWatchlistItem(
        {
          media_id: 'm_9992',
          profile_id: 'default',
          is_deleted: 1,
          item: { title: 'Race Item' },
        },
        false
      );
      await Promise.all([w1, w2]);
      assert.equal(
        sync.isInWatchlist('m_9992', 'default'),
        false,
        'Newer setWatchlistItem must never be overwritten by older async write'
      );

      // Double concurrent toggleWatchlistItem starting from false -> true -> false
      const [t1, t2] = await Promise.all([
        sync.toggleWatchlistItem('m_9993', { title: 'Toggle Race' }, 'default'),
        sync.toggleWatchlistItem('m_9993', { title: 'Toggle Race' }, 'default'),
      ]);
      assert.equal(t1.saved, true);
      assert.equal(t2.saved, false);
      assert.equal(sync.isInWatchlist('m_9993', 'default'), false);
      console.log('[PASS] 2. GET /api/user/state >250 pagination, s_*->tv_* canonicalization & async races verified');
    }

    // =========================================================================
    // TEST 3: CatalogIdbStorage RAM Non-Duplication & tx.onabort QuotaExceededError
    // =========================================================================
    {
      const fake = createFakeIndexedDb();
      (globalThis as Record<string, unknown>).indexedDB = fake.fakeIdb;

      const storage = new CatalogIdbStorage();
      await storage.put(CATALOG_IDB_STORES.MEDIA_CATALOG, {
        media_id: 'm_10',
        tmdb_id: 10,
        media_type: 'movie',
        revision_id: 1,
        key_version: 1,
        updated_at: Date.now(),
        meta: { title: 'RAM Check Movie' },
      });
      await storage.put(CATALOG_IDB_STORES.SYNC_META, { key: 'catalog_cursor_rev', value: 1 });
      const rawStorage = storage as unknown as {
        ramCatalog: Map<string, unknown>;
        ramProgress: Map<string, unknown>;
        ramWatchlist: Map<string, unknown>;
        ramMeta: Map<string, unknown>;
      };
      assert.equal(rawStorage.ramCatalog.size, 0, 'ramCatalog must remain empty when IndexedDB is open');
      assert.equal(rawStorage.ramProgress.size, 0, 'ramProgress must remain empty when IndexedDB is open');
      assert.equal(rawStorage.ramWatchlist.size, 0, 'ramWatchlist must remain empty when IndexedDB is open');
      assert.equal(rawStorage.ramMeta.size, 0, 'ramMeta must remain empty when IndexedDB is open');

      // Direct applyCatalogBatch abort with QuotaExceededError -> must reject with CatalogIdbError
      const quotaErr = new Error('Quota exceeded');
      quotaErr.name = 'QuotaExceededError';
      fake.setAbortNextCatalogBatch(quotaErr);
      await assert.rejects(
        () =>
          storage.applyCatalogBatch(
            [
              {
                media_id: 'm_11',
                tmdb_id: 11,
                media_type: 'movie',
                revision_id: 2,
                key_version: 1,
                updated_at: Date.now(),
                meta: { title: 'Quota Fail Movie' },
                quality_badges: { is4k: false, hdr: '', resolution: '', languages: [], badges: [] },
                search_norm: 'quota fail movie',
                search_de_norm: 'quota fail movie',
              },
            ],
            []
          ),
        (err: unknown) => err instanceof CatalogIdbError && err.name === 'QuotaExceededError'
      );

      // End-to-end inside TelePortCatalogSyncEngine: QuotaExceededError must NOT advance cursor/ETag or pretend offline!
      const appKey = deterministicBytes(0x61, 32);
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, appKey]]), 1);
      const aad1 = buildCatalogAadV2('m_701', 1, 10);
      const enc1 = await encryptGcmV2Envelope(JSON.stringify({ title: 'Delta Movie 701' }), appKey, aad1, 1024);

      const quotaRouter = async (url: string): Promise<Response> => {
        if (url.startsWith('/api/v1/catalog/snapshot') || url.startsWith('/assets/tp-snap-')) {
          return new Response('Not Found', { status: 404 });
        }
        if (url.startsWith('/api/catalog/sync')) {
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: 'ep_quota_1',
              catalog_head_rev: 10,
              total_count: 1,
              current_key_version: 1,
              items: [
                {
                  media_id: 'm_701',
                  tmdb_id: 701,
                  media_type: 'movie',
                  revision_id: 10,
                  key_version: 1,
                  is_deleted: 0,
                  updated_at: Date.now(),
                  encrypted_meta_b64u: enc1,
                },
              ],
              has_more: false,
              next_cursor: { revision_id: 10, media_id: 'm_701' },
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'X-DB-Epoch-Id': 'ep_quota_1',
                ETag: 'W/"ep_quota_1-10"',
              },
            }
          );
        }
        return new Response('Not Found', { status: 404 });
      };
      globalThis.fetch = quotaRouter as typeof fetch;

      const kr = createMockKeyring({ keyringMap: km, fetchImpl: quotaRouter });
      const sync = new TelePortCatalogSyncEngine(kr);
      for (const s of fake.stores.values()) s.clear();
      const quotaErr2 = new Error('Storage full');
      quotaErr2.name = 'QuotaExceededError';
      fake.setAbortNextCatalogBatch(quotaErr2);

      const syncRes = await sync.syncCatalogDelta({ forceFull: false });
      assert.equal(syncRes.ok, false, 'Sync must fail on QuotaExceededError');
      assert.equal(syncRes.offline, false, 'QuotaExceededError must NOT be reported as offline');
      assert.equal(syncRes.incomplete, true, 'QuotaExceededError must report incomplete=true');
      assert.equal(syncRes.errorCode, 'QuotaExceededError');
      assert.equal(sync.getAllCatalogItems().length, 0, 'RAM catalogMap must NOT mutate when IDB batch aborts');
      const savedCursor = await (
        sync as unknown as { getMetaValue: <T>(k: string, fb: T) => Promise<T> }
      ).getMetaValue('catalog_cursor_rev', 0);
      const savedEtag = await (
        sync as unknown as { getMetaValue: <T>(k: string, fb: T) => Promise<T> }
      ).getMetaValue('catalog_etag', '');
      assert.equal(savedCursor, 0, 'catalog_cursor_rev must NOT advance on IDB abort');
      assert.equal(savedEtag, '', 'catalog_etag must NOT advance on IDB abort');

      (globalThis as Record<string, unknown>).indexedDB = origIdb;
      globalThis.fetch = origFetch;
      console.log('[PASS] 3. CatalogIdbStorage RAM non-duplication & tx.onabort/QuotaExceededError propagation verified');
    }

    // =========================================================================
    // TEST 4: R2/KV Snapshots & Delta-Sync Consistency
    // =========================================================================
    {
      const keyV1 = deterministicBytes(0x71, 32);
      const adminSeed = deterministicBytes(0x72, 32);
      const wrongAdminSeed = deterministicBytes(0x73, 32);
      const adminPubB64u = bytesToBase64Url(deriveEd25519PublicKeyRaw(adminSeed));
      const km = new KeyringMap(new Map<number, Uint8Array>([[1, keyV1]]), 1);
      const R2_ORIGIN = 'https://r2-bugfix.example.com';

      const SNAP_TOTAL = 255;
      const ndjsonPath = path.join(tmpDir, 'snap.ndjson');
      const snapLines: string[] = [];
      for (let i = 1; i <= SNAP_TOTAL; i++) {
        const isTv = i % 10 === 0;
        const tid = 100 + i;
        snapLines.push(
          JSON.stringify({
            media_id: isTv ? `tv_${tid}` : `m_${tid}`,
            tmdb_id: tid,
            media_type: isTv ? 'tv' : 'movie',
            title: `Snap Item ${i}`,
          })
        );
      }
      fs.writeFileSync(ndjsonPath, snapLines.join('\n') + '\n', 'utf8');
      const snapOut = path.join(tmpDir, 'r2-snap-out');
      const exported = await exportCatalogSnapshotR2({
        inputPath: ndjsonPath,
        outDir: snapOut,
        keyVersion: 1,
        snapshotRevisionId: 500,
        dbEpochId: 'ep_snap_new',
        appKeyBytes: keyV1,
        adminPrivKeyBytes: adminSeed,
        itemsPerPart: 250,
        nowMs: 1_750_000_000_000,
      });
      assert.equal(exported.manifest.chunks.length, 2, 'Expected 2 chunks (250 + 5 items)');
      const chunkBytes = new Map<string, Uint8Array>();
      for (const ch of exported.manifest.chunks) {
        chunkBytes.set(ch.file, new Uint8Array(fs.readFileSync(path.join(snapOut, ch.file))));
      }

      // 4a. Epoch-Wipe safety:
      //     (i) Old-Epoch-Rollback-Wipe blocked when Worker still reports ep_snap_old (0 chunk downloads!)
      //     (ii) When Worker confirms ep_snap_new, tampered chunk 2 STILL preserves m_old_keep
      //     (iii) Valid chunk 2 commits atomically and writes meta keys via single putMetaBatch tx
      {
        const seedAad = buildCatalogAadV2('m_old_keep', 1, 5);
        const seedEnc = await encryptGcmV2Envelope(JSON.stringify({ title: 'Keep Me Safe' }), keyV1, seedAad, 1024);
        let serveSnapshot = false;
        let workerEpoch = 'ep_snap_old';
        let tamperChunk2 = true;
        let r2ChunkDownloads = 0;
        const r2Router = async (input: string | URL | Request): Promise<Response> => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.startsWith(R2_ORIGIN + '/')) {
            if (!serveSnapshot) return new Response('Not Found', { status: 404 });
            const rel = url.slice(R2_ORIGIN.length + 1);
            if (rel === exported.r2Paths.manifestPath) {
              return new Response(JSON.stringify(exported.manifest), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            if (rel.startsWith(exported.r2Paths.chunkPrefix)) {
              r2ChunkDownloads += 1;
              const fn = decodeURIComponent(rel.slice(exported.r2Paths.chunkPrefix.length));
              const raw = new Uint8Array(chunkBytes.get(fn)!);
              if (tamperChunk2 && fn === exported.manifest.chunks[1].file) {
                raw[0] ^= 0xff;
              }
              return new Response(raw, { status: 200 });
            }
            return new Response('Not Found', { status: 404 });
          }
          if (url.startsWith('/api/catalog/sync')) {
            if (!serveSnapshot) {
              return new Response(
                JSON.stringify({
                  ok: true,
                  db_epoch_id: 'ep_snap_old',
                  catalog_head_rev: 5,
                  items: [
                    {
                      media_id: 'm_old_keep',
                      tmdb_id: 9001,
                      media_type: 'movie',
                      revision_id: 5,
                      key_version: 1,
                      is_deleted: 0,
                      updated_at: Date.now(),
                      encrypted_meta_b64u: seedEnc,
                    },
                  ],
                  has_more: false,
                  next_cursor: { revision_id: 5, media_id: 'm_old_keep' },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_snap_old', ETag: 'W/"old-5"' },
                }
              );
            }
            if (workerEpoch === 'ep_snap_old') {
              return new Response(
                JSON.stringify({
                  ok: true,
                  db_epoch_id: 'ep_snap_old',
                  catalog_head_rev: 5,
                  items: [],
                  has_more: false,
                  next_cursor: { revision_id: 5, media_id: 'm_old_keep' },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_snap_old', ETag: 'W/"old-5"' },
                }
              );
            }
            if (tamperChunk2 && !url.includes('limit=1')) {
              // Isolate R2 2-phase wipe safety: confirm ep_snap_new on limit=1 epoch probe,
              // but fail subsequent fallback delta-sync with 503 so m_old_keep survival proves R2 did not wipe!
              return new Response('Unavailable', { status: 503 });
            }
            return new Response(
              JSON.stringify({
                ok: true,
                db_epoch_id: 'ep_snap_new',
                catalog_head_rev: 500,
                items: [],
                has_more: false,
                next_cursor: { revision_id: 500, media_id: '' },
              }),
              {
                status: 200,
                headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_snap_new', ETag: 'W/"new-500"' },
              }
            );
          }
          return new Response('Not Found', { status: 404 });
        };
        globalThis.fetch = r2Router as typeof fetch;
        const sync = new TelePortCatalogSyncEngine(
          createMockKeyring({ keyringMap: km, adminPubB64u, r2PublicUrl: R2_ORIGIN, fetchImpl: r2Router })
        );
        const first = await sync.syncCatalogDelta();
        assert.equal(first.ok, true);
        assert.equal(sync.getAllCatalogItems().length, 1);

        // (i) Worker still reports ep_snap_old while R2 manifest claims ep_snap_new -> MUST NOT wipe or download chunks!
        serveSnapshot = true;
        workerEpoch = 'ep_snap_old';
        r2ChunkDownloads = 0;
        await sync.syncCatalogDelta();
        assert.equal(r2ChunkDownloads, 0, 'Unconfirmed R2 epoch change must abort BEFORE downloading chunks');
        assert.equal(
          sync.getAllCatalogItems().some((e) => e.media_id === 'm_old_keep'),
          true,
          'Old-Epoch-Rollback-Wipe must be blocked when Worker still reports ep_snap_old'
        );

        // (ii) Worker confirms ep_snap_new, but chunk 2 is tampered -> m_old_keep MUST still survive!
        workerEpoch = 'ep_snap_new';
        tamperChunk2 = true;
        await sync.syncCatalogDelta();
        assert.equal(
          sync.getAllCatalogItems().some((e) => e.media_id === 'm_old_keep'),
          true,
          'Epoch wipe must NOT run when R2 chunk 2 fails SHA-256 verification'
        );

        // (iii) Valid chunk 2 -> commits new epoch & writes meta atomically via putMetaBatch
        const storageObj = (sync as unknown as { storage: CatalogIdbStorage }).storage;
        let putMetaBatchCalls = 0;
        const origPutMetaBatch = storageObj.putMetaBatch.bind(storageObj);
        storageObj.putMetaBatch = async (recs) => {
          if (recs.some((r) => r.key === 'db_epoch_id') && recs.some((r) => r.key === 'catalog_cursor_rev')) {
            putMetaBatchCalls += 1;
          }
          return origPutMetaBatch(recs);
        };
        tamperChunk2 = false;
        const okEpochRes = await sync.syncCatalogDelta();
        assert.equal(okEpochRes.ok, true);
        assert.ok(putMetaBatchCalls >= 1, 'R2 epoch commit must persist cursor/etag/epoch atomically via putMetaBatch');
        assert.equal(sync.getAllCatalogItems().some((e) => e.media_id === 'm_old_keep'), false);
        assert.equal(sync.getAllCatalogItems().length, SNAP_TOTAL);
      }

      // 4b. Non-epoch R2 snapshot on non-empty local catalog reconciles tombstones & clears savedEtag!
      {
        const staleAad = buildCatalogAadV2('m_stale_tombstone', 1, 10);
        const staleEnc = await encryptGcmV2Envelope(JSON.stringify({ title: 'Removed Film' }), keyV1, staleAad, 1024);
        let serveSnapshot = false;
        const deltaIfNoneMatchHeaders: Array<string | null> = [];
        const r2Router = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.startsWith(R2_ORIGIN + '/')) {
            if (!serveSnapshot) return new Response('Not Found', { status: 404 });
            const rel = url.slice(R2_ORIGIN.length + 1);
            if (rel === exported.r2Paths.manifestPath) {
              return new Response(JSON.stringify(exported.manifest), {
                status: 200,
                headers: { 'Content-Type': 'application/json' },
              });
            }
            if (rel.startsWith(exported.r2Paths.chunkPrefix)) {
              const fn = decodeURIComponent(rel.slice(exported.r2Paths.chunkPrefix.length));
              return new Response(new Uint8Array(chunkBytes.get(fn)!), { status: 200 });
            }
            return new Response('Not Found', { status: 404 });
          }
          if (url.startsWith('/api/catalog/sync')) {
            const hdrs = new Headers(init?.headers || {});
            deltaIfNoneMatchHeaders.push(hdrs.get('If-None-Match'));
            if (!serveSnapshot) {
              return new Response(
                JSON.stringify({
                  ok: true,
                  db_epoch_id: 'ep_snap_new',
                  catalog_head_rev: 10,
                  items: [
                    {
                      media_id: 'm_stale_tombstone',
                      tmdb_id: 9099,
                      media_type: 'movie',
                      revision_id: 10,
                      key_version: 1,
                      is_deleted: 0,
                      updated_at: Date.now(),
                      encrypted_meta_b64u: staleEnc,
                    },
                  ],
                  has_more: false,
                  next_cursor: { revision_id: 10, media_id: 'm_stale_tombstone' },
                }),
                {
                  status: 200,
                  headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_snap_new', ETag: 'W/"etag-10"' },
                }
              );
            }
            return new Response(
              JSON.stringify({
                ok: true,
                db_epoch_id: 'ep_snap_new',
                catalog_head_rev: 500,
                items: [],
                has_more: false,
                next_cursor: { revision_id: 500, media_id: '' },
              }),
              {
                status: 200,
                headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_snap_new', ETag: 'W/"etag-500"' },
              }
            );
          }
          return new Response('Not Found', { status: 404 });
        };
        globalThis.fetch = r2Router as typeof fetch;
        const sync = new TelePortCatalogSyncEngine(
          createMockKeyring({ keyringMap: km, adminPubB64u, r2PublicUrl: R2_ORIGIN, fetchImpl: r2Router })
        );
        await sync.syncCatalogDelta();
        assert.equal(sync.getAllCatalogItems().some((e) => e.media_id === 'm_stale_tombstone'), true);

        serveSnapshot = true;
        deltaIfNoneMatchHeaders.length = 0;
        const res2 = await sync.syncCatalogDelta();
        assert.equal(res2.ok, true);
        assert.equal(
          deltaIfNoneMatchHeaders[0],
          null,
          'savedEtag MUST be cleared after applying R2 snapshot so Delta-Sync does not send stale If-None-Match'
        );
        assert.equal(
          sync.getAllCatalogItems().some((e) => e.media_id === 'm_stale_tombstone'),
          false,
          'Non-epoch R2 snapshot must reconcile and delete stale local tombstoned items'
        );
        assert.equal(sync.getAllCatalogItems().length, SNAP_TOTAL);
      }

      // 4c. KV Snapshot unified signed manifest in 09-0b + 09-0c
      {
        const sqlite = new DatabaseSync(':memory:');
        const db = createSqliteD1Shim(sqlite);
        const kv = createMemoryKvShim();
        const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
          'sign',
          'verify',
        ])) as CryptoKeyPair;
        const adminPrivPkcs8 = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', adminKp.privateKey));
        const adminSeed32 = adminPrivPkcs8.slice(-32);
        const adminPubKvB64u = bytesToBase64Url(
          new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey))
        );
        const botToken = '333444:TEST_KV_SNAP_BOT';
        const adminTgId = '555000222';
        const env: Record<string, unknown> = {
          DB: db,
          MOVIE_SAVED: kv,
          BOT_TOKEN: botToken,
          AUTH_BOT_TOKEN: botToken,
          USER_ID_PEPPER: 'test_kv_snap_pepper',
          SESSION_HMAC_SECRET: 'test_kv_snap_session',
          ADMIN_ED25519_PUBLIC_KEY: adminPubKvB64u,
          ADMIN_IDS: adminTgId,
        };
        const ctx = { waitUntil: (p: Promise<unknown>) => void p };

        const { admin_sig_b64u: _origSig, ...unsignedManifest } = exported.manifest;
        const signedForKv = signR2SnapshotManifest(unsignedManifest, adminSeed32);
        const forgedForKv = signR2SnapshotManifest(unsignedManifest, wrongAdminSeed);

        const badBody = JSON.stringify({ kind: 'manifest', manifest: forgedForKv });
        const badHdrs = await signAdminHeaders('POST', '/api/v1/admin/catalog/snapshot', badBody, adminKp.privateKey);
        const badRes = await worker.fetch(
          new Request('https://teleport.example.test/api/v1/admin/catalog/snapshot', {
            method: 'POST',
            headers: badHdrs,
            body: badBody,
          }),
          env,
          ctx
        );
        assert.equal(badRes.status, 400);
        assert.equal(((await badRes.json()) as { error: string }).error, 'INVALID_SNAPSHOT_MANIFEST_SIGNATURE');

        const okBody = JSON.stringify({ kind: 'manifest', manifest: signedForKv });
        const okHdrs = await signAdminHeaders('POST', '/api/v1/admin/catalog/snapshot', okBody, adminKp.privateKey);
        const okRes = await worker.fetch(
          new Request('https://teleport.example.test/api/v1/admin/catalog/snapshot', {
            method: 'POST',
            headers: okHdrs,
            body: okBody,
          }),
          env,
          ctx
        );
        assert.equal(okRes.status, 200);

        const initData = buildSignedInitData(botToken, adminTgId, Math.floor(Date.now() / 1000), { query_id: 'kv1' });
        const tmaAuth = await worker.fetch(
          new Request('https://teleport.example.test/api/v1/auth/tma', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ initData }),
          }),
          env,
          ctx
        );
        const { session_token } = (await tmaAuth.json()) as { session_token: string };
        const getSnap = await worker.fetch(
          new Request('https://teleport.example.test/api/v1/catalog/snapshot', {
            method: 'GET',
            headers: { Authorization: `Bearer ${session_token}` },
          }),
          env,
          ctx
        );
        assert.equal(getSnap.status, 200);
        const servedManifest = (await getSnap.json()) as R2SnapshotManifestSigned & {
          parts?: Array<{ file: string; sha256: string; sha256_b64u: string }>;
          snapshot_revision_id?: number;
        };
        assert.equal(servedManifest.admin_sig_b64u, signedForKv.admin_sig_b64u);
        assert.equal(servedManifest.snapshot_rev, signedForKv.snapshot_rev);
        assert.equal(servedManifest.snapshot_revision_id, signedForKv.snapshot_rev);
        assert.equal(servedManifest.chunks.length, 2);
        assert.equal(servedManifest.parts?.length, 2);
        assert.equal(
          verifyR2SnapshotManifest(servedManifest, adminPubKvB64u),
          true,
          'Served KV manifest must verify cleanly with verifyR2SnapshotManifest'
        );
      }

      // 4d. Delta-Sync: k_commit abort must NOT mutate RAM; tombstone tv_99 deletes legacy s_99; MAX_PAGES -> incomplete:true
      {
        const encGood = await encryptGcmV2Envelope(
          JSON.stringify({ title: 'Should Not Leak On Kcommit Abort' }),
          keyV1,
          buildCatalogAadV2('m_801', 1, 1),
          1024
        );
        const encLegacyS99 = await encryptGcmV2Envelope(
          JSON.stringify({ title: 'Legacy Series 99' }),
          keyV1,
          buildCatalogAadV2('s_99', 1, 1),
          1024
        );
        const wrongKey = deterministicBytes(0x99, 32);
        const wrongKeyItems: Array<Record<string, unknown>> = [];
        for (let k = 0; k < 5; k++) {
          const mid = `m_${802 + k}`;
          const rev = 2 + k;
          const encWrong = await encryptGcmV2Envelope(
            JSON.stringify({ title: `Wrong Key Row ${k}` }),
            wrongKey,
            buildCatalogAadV2(mid, 1, rev),
            1024
          );
          wrongKeyItems.push({
            media_id: mid,
            tmdb_id: 802 + k,
            media_type: 'movie',
            revision_id: rev,
            key_version: 1,
            is_deleted: 0,
            updated_at: Date.now(),
            encrypted_meta_b64u: encWrong,
          });
        }
        const kcommitRouter = async (url: string): Promise<Response> => {
          if (!url.startsWith('/api/catalog/sync')) return new Response('Not Found', { status: 404 });
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: 'ep_kc',
              catalog_head_rev: 6,
              items: [
                {
                  media_id: 'm_801',
                  tmdb_id: 801,
                  media_type: 'movie',
                  revision_id: 1,
                  key_version: 1,
                  is_deleted: 0,
                  updated_at: Date.now(),
                  encrypted_meta_b64u: encGood,
                },
                ...wrongKeyItems,
              ],
              has_more: false,
              next_cursor: { revision_id: 6, media_id: 'm_806' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_kc' } }
          );
        };
        globalThis.fetch = kcommitRouter as typeof fetch;
        const syncKc = new TelePortCatalogSyncEngine(createMockKeyring({ keyringMap: km, fetchImpl: kcommitRouter }));
        const kcRes = await syncKc.syncCatalogDelta();
        assert.equal(kcRes.ok, false);
        assert.equal(syncKc.getAllCatalogItems().length, 0, 'Aborted k_commit page must NOT mutate catalogMap');

        // Sub-case: Tombstone tv_99 deletes legacy s_99 from catalogMap & storage
        let step = 0;
        const tombRouter = async (url: string): Promise<Response> => {
          if (!url.startsWith('/api/catalog/sync')) return new Response('Not Found', { status: 404 });
          step++;
          if (step === 1) {
            return new Response(
              JSON.stringify({
                ok: true,
                db_epoch_id: 'ep_tomb',
                catalog_head_rev: 1,
                items: [
                  {
                    media_id: 's_99',
                    tmdb_id: 99,
                    media_type: 'tv',
                    revision_id: 1,
                    key_version: 1,
                    is_deleted: 0,
                    updated_at: Date.now(),
                    encrypted_meta_b64u: encLegacyS99,
                  },
                ],
                has_more: false,
                next_cursor: { revision_id: 1, media_id: 's_99' },
              }),
              { status: 200, headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_tomb' } }
            );
          }
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: 'ep_tomb',
              catalog_head_rev: 2,
              items: [
                {
                  media_id: 'tv_99',
                  tmdb_id: 99,
                  media_type: 'tv',
                  revision_id: 2,
                  key_version: 1,
                  is_deleted: 1,
                  updated_at: Date.now(),
                  encrypted_meta_b64u: '',
                },
              ],
              has_more: false,
              next_cursor: { revision_id: 2, media_id: 'tv_99' },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_tomb' } }
          );
        };
        globalThis.fetch = tombRouter as typeof fetch;
        const syncTomb = new TelePortCatalogSyncEngine(createMockKeyring({ keyringMap: km, fetchImpl: tombRouter }));
        await syncTomb.syncCatalogDelta();
        assert.equal(syncTomb.getAllCatalogItems().length, 1);
        await syncTomb.syncCatalogDelta();
        assert.equal(syncTomb.getAllCatalogItems().length, 0, 'Tombstone tv_99 must also delete legacy s_99 alias');

        // Sub-case: MAX_PAGES hit sets incomplete: true and does NOT emit phase='done' / percent=100
        let pageCounter = 0;
        const maxPagesRouter = async (url: string): Promise<Response> => {
          if (!url.startsWith('/api/catalog/sync')) return new Response('Not Found', { status: 404 });
          pageCounter++;
          const mid = `m_${3000 + pageCounter}`;
          const enc = await encryptGcmV2Envelope(
            JSON.stringify({ title: `Page ${pageCounter}` }),
            keyV1,
            buildCatalogAadV2(mid, 1, pageCounter),
            1024
          );
          return new Response(
            JSON.stringify({
              ok: true,
              db_epoch_id: 'ep_maxp',
              catalog_head_rev: 9999,
              items: [
                {
                  media_id: mid,
                  tmdb_id: 3000 + pageCounter,
                  media_type: 'movie',
                  revision_id: pageCounter,
                  key_version: 1,
                  is_deleted: 0,
                  updated_at: Date.now(),
                  encrypted_meta_b64u: enc,
                },
              ],
              has_more: true,
              next_cursor: { revision_id: pageCounter, media_id: mid },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json', 'X-DB-Epoch-Id': 'ep_maxp', ETag: 'W/"maxp"' },
            }
          );
        };
        globalThis.fetch = maxPagesRouter as typeof fetch;
        const syncMax = new TelePortCatalogSyncEngine(createMockKeyring({ keyringMap: km, fetchImpl: maxPagesRouter }));
        const maxRes = await syncMax.syncCatalogDelta();
        const finalMaxState = syncMax.getSyncProgressState();
        assert.equal(maxRes.ok, true);
        assert.equal(maxRes.incomplete, true, 'Hitting MAX_PAGES must return incomplete: true');
        assert.notEqual(finalMaxState.phase, 'done', 'Hitting MAX_PAGES must NOT emit phase=done');
        assert.ok(finalMaxState.percent < 100, 'Hitting MAX_PAGES must NOT report percent=100');
      }

      globalThis.fetch = origFetch;
      console.log('[PASS] 4. R2/KV Snapshots & Delta-Sync consistency (ETag, epoch-wipe, signed KV, k_commit, s_* tombstone, MAX_PAGES) verified');
    }

    // =========================================================================
    // TEST 5: Server-Ingest (s_* vs tv_*, >200 TPMESH + deferred nonce),
    //         Cross-Origin Keyring, Durable DevSig Replay & D1 Write-Buffer
    // =========================================================================
    {
      const sqlite = new DatabaseSync(':memory:');
      const db = createSqliteD1Shim(sqlite);
      const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const adminPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey)));
      const deviceKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const devicePubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', deviceKp.publicKey)));
      const botToken = '555666:TEST_INGEST_REPLAY_BOT';
      const webhookSecret = 'test_webhook_secret_bugfix_05';
      const adminTgId = '555000333';
      const env: Record<string, unknown> = {
        DB: db,
        BOT_TOKEN: botToken,
        AUTH_BOT_TOKEN: botToken,
        WEBHOOK_SECRET: webhookSecret,
        USER_ID_PEPPER: 'test_bug5_pepper_0001',
        SESSION_HMAC_SECRET: 'test_bug5_session_0001',
        ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
        ADMIN_IDS: adminTgId,
      };
      const ctx = { waitUntil: (p: Promise<unknown>) => void p };

      const initData = buildSignedInitData(botToken, adminTgId, Math.floor(Date.now() / 1000), { query_id: 'b5' });
      const authRes = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/auth/tma', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData }),
        }),
        env,
        ctx
      );
      const { user_hash, session_token } = (await authRes.json()) as { user_hash: string; session_token: string };

      const appKey = deterministicBytes(0x81, 32);
      const encDummy = await encryptGcmV2Envelope(JSON.stringify({ title: 'Canonical Series' }), appKey, 'aad', 1024);

      // 5a. Legacy s_77 vs tv_77 UNIQUE(tmdb_id, media_type) collision in POST /api/v1/admin/batch
      sqlite
        .prepare(
          `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at)
           VALUES ('s_77', 77, 'tv', 1, 1, 0, 0, ?, ?)`
        )
        .run(encDummy, Date.now());
      sqlite.prepare('UPDATE system_meta SET catalog_revision_id = 1 WHERE id = 1').run();

      const batchBody = JSON.stringify({
        expected_catalog_revision_id: 1,
        catalog_items: [
          {
            media_id: 'tv_77',
            tmdb_id: 77,
            media_type: 'tv',
            key_version: 1,
            is_deleted: 0,
            encrypted_meta_b64u: encDummy,
          },
        ],
      });
      const batchHdrs = await signAdminHeaders('POST', '/api/v1/admin/batch', batchBody, adminKp.privateKey);
      const batchRes = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/admin/batch', {
          method: 'POST',
          headers: batchHdrs,
          body: batchBody,
        }),
        env,
        ctx
      );
      assert.equal(batchRes.status, 200, 'POST /api/v1/admin/batch must resolve legacy s_77 -> tv_77 UNIQUE collision');
      const row77 = sqlite
        .prepare("SELECT media_id, revision_id FROM media_catalog WHERE tmdb_id = 77 AND media_type = 'tv'")
        .get() as {
        media_id: string;
        revision_id: number;
      };
      assert.equal(row77.media_id, 'tv_77');
      assert.equal(row77.revision_id, 2);

      // 5b. TPMESH1. >200 rows (220 rows, incl. legacy s_78 -> tv_78) + deferred nonce consumption on failed download
      sqlite
        .prepare(
          `INSERT INTO media_catalog (media_id, tmdb_id, media_type, revision_id, key_version, is_deleted, deleted_at, encrypted_meta_b64u, updated_at)
           VALUES ('s_78', 78, 'tv', 1, 1, 0, 0, ?, ?)`
        )
        .run(encDummy, Date.now());

      const meshRows = Array.from({ length: 220 }, (_, idx) => ({
        media_id: idx === 0 ? 'tv_78' : `m_${50000 + idx}`,
        tmdb_id: idx === 0 ? 78 : 50000 + idx,
        media_type: idx === 0 ? 'tv' : 'movie',
        revision_id: 100 + idx,
        key_version: 1,
        is_deleted: idx === 0 ? 0 : 1,
        deleted_at: idx === 0 ? 0 : Date.now(),
        encrypted_meta_b64u: idx === 0 ? encDummy : '',
        updated_at: Date.now(),
      }));
      const meshDocBytes = new TextEncoder().encode(
        JSON.stringify({ head_revision: 400, catalog_rows: meshRows, sources_rows: [] })
      );
      const meshSha = Buffer.from(await webcrypto.subtle.digest('SHA-256', meshDocBytes)).toString('hex');
      const meshNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
      const meshTs = Math.floor(Date.now() / 1000);
      const meshSigning = `TPMESH1.901.${meshTs}.${meshNonce}.${meshSha}`;
      const meshSig = bytesToBase64Url(
        new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(meshSigning)))
      );
      const meshCaption = `${meshSigning}.${meshSig}`;

      let serveCorruptMesh = true;
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (urlStr.includes('/getFile')) {
          return new Response(
            JSON.stringify({ ok: true, result: { file_id: 'mesh_220', file_path: 'documents/mesh_220.bin' } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        if (urlStr.includes('mesh_220.bin')) {
          if (serveCorruptMesh) return new Response(new TextEncoder().encode('corrupt'), { status: 200 });
          return new Response(meshDocBytes, { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${urlStr}`);
      }) as typeof fetch;

      const sendMeshWebhook = async (updateId: number) =>
        worker.fetch(
          new Request('https://teleport.example.test/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
            },
            body: JSON.stringify({
              update_id: updateId,
              message: {
                message_id: updateId,
                from: { id: 909, is_bot: true },
                chat: { id: 909 },
                caption: meshCaption,
                document: { file_id: 'mesh_220', file_size: meshDocBytes.byteLength },
              },
            }),
          }),
          env,
          ctx
        );

      // Attempt 1: corrupt download -> fails SHA256_MISMATCH, must NOT consume nonce
      const m1 = (await (await sendMeshWebhook(5001)).json()) as { mesh_ingested: boolean; ingest_reason: string };
      assert.equal(m1.mesh_ingested, false);
      assert.equal(m1.ingest_reason, 'SHA256_MISMATCH');

      // Attempt 2: SAME signed envelope now downloads cleanly -> ingests ALL 220 rows (no 200-row truncation!) & resolves s_78 -> tv_78
      serveCorruptMesh = false;
      const m2 = (await (await sendMeshWebhook(5002)).json()) as { mesh_ingested: boolean };
      assert.equal(m2.mesh_ingested, true, 'Retry after failed download must succeed because nonce was deferred');
      const ingestedMeshCount = sqlite
        .prepare("SELECT COUNT(*) AS c FROM media_catalog WHERE media_id = 'tv_78' OR media_id LIKE 'm_50%'")
        .get() as { c: number };
      assert.equal(ingestedMeshCount.c, 220, 'All 220 TPMESH catalog rows must be ingested without silent 200-row truncation');
      const row78 = sqlite
        .prepare("SELECT media_id FROM media_catalog WHERE tmdb_id = 78 AND media_type = 'tv'")
        .get() as {
        media_id: string;
      };
      assert.equal(row78.media_id, 'tv_78');

      // Attempt 3: Replay of ALREADY-ingested envelope -> silently dropped by Bot-Loop-Breaker (nonce now consumed!)
      const m3Text = await (await sendMeshWebhook(5003)).text();
      assert.equal(m3Text.includes('"mesh_ingested":true'), false, 'Replay after successful ingest must be rejected by consumed nonce');
      globalThis.fetch = origFetch;

      // 5c. Durable TP_DEV_AUTH_V2 replay protection on newly added /api/v1/wishes
      const devId = 'dev_replay_01';
      sqlite
        .prepare(
          `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, wrapped_user_key_b64u, last_seen_at, created_at)
           VALUES (?, ?, 'web', 'Replay Test', ?, 'w', ?, ?)`
        )
        .run(user_hash, devId, devicePubB64u, Date.now(), Date.now());
      const wishBody = JSON.stringify({
        tmdb_id: 27205,
        media_type: 'movie',
        encrypted_wish_b64u: encDummy,
      });
      const devHdrs = await signDevAuthV2Headers({
        method: 'POST',
        pathWithQuery: '/api/v1/wishes',
        rawBody: wishBody,
        deviceId: devId,
        devicePrivKey: deviceKp.privateKey,
      });
      const wish1 = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/wishes', {
          method: 'POST',
          headers: devHdrs,
          body: wishBody,
        }),
        env,
        ctx
      );
      assert.equal(wish1.status, 200);
      const durableNonceRow = sqlite
        .prepare("SELECT COUNT(*) AS c FROM admin_nonces WHERE nonce LIKE 'devsig:%'")
        .get() as { c: number };
      assert.ok(durableNonceRow.c >= 1, 'POST /api/v1/wishes TP_DEV_AUTH_V2 signature must be durably persisted in admin_nonces');
      const wishReplay = await worker.fetch(
        new Request('https://teleport.example.test/api/v1/wishes', {
          method: 'POST',
          headers: devHdrs,
          body: wishBody,
        }),
        env,
        ctx
      );
      assert.ok(
        wishReplay.status === 401 || wishReplay.status === 409,
        `Replaying signed POST /api/v1/wishes must be rejected durably, got ${wishReplay.status}`
      );

      // 5d. Cross-origin fetchWithKeyringAuth on https://appassets.androidplatform.net
      const capturedUrls: string[] = [];
      (globalThis as Record<string, unknown>).window = {
        location: { origin: 'https://appassets.androidplatform.net', href: 'https://appassets.androidplatform.net/shell/index.html' },
        __TMA_BOOTSTRAP__: { workerOrigin: 'https://worker.example.com' },
      };
      (globalThis as Record<string, unknown>).document = { visibilityState: 'visible' };
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        capturedUrls.push(u);
        if (u.endsWith('/health')) {
          return new Response(JSON.stringify({ server_time_ms: Date.now() }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }) as typeof fetch;

      const realKeyring = new TelePortClientKeyring();
      const resRel = await realKeyring.fetchWithKeyringAuth('/api/tma/vault/config');
      assert.equal(resRel.status, 200);
      const resAbs = await realKeyring.fetchWithKeyringAuth('https://worker.example.com/api/wishes');
      assert.equal(resAbs.status, 200);
      assert.ok(capturedUrls.includes('https://worker.example.com/health'));
      assert.ok(capturedUrls.includes('https://worker.example.com/api/tma/vault/config'));
      assert.ok(capturedUrls.includes('https://worker.example.com/api/wishes'));
      await assert.rejects(
        () => realKeyring.fetchWithKeyringAuth('https://evil.example.com/api/wishes'),
        /fremden Origin blockiert/i
      );

      // 5e. 04-d1-database.js write-buffer excludes V1/K2 tables & is opt-in for legacy tables only
      const d1Src = fs.readFileSync(path.join(REPO_ROOT, 'worker-modules', '04-d1-database.js'), 'utf8');
      const mtFnMatch = d1Src.match(/function Mt\(r\)\{[\s\S]*?\}(?=function Ge\(\))/);
      assert.ok(mtFnMatch, 'Expected Mt() helper in worker-modules/04-d1-database.js');
      const evalMt = new Function('const _ = String; ' + mtFnMatch[0] + '; return Mt;')() as (sql: string) => boolean;
      for (const excluded of [
        'INSERT INTO media_catalog (media_id) VALUES (?)',
        'UPDATE watch_progress SET revision_id = 1',
        'INSERT INTO watchlist (media_id) VALUES (?)',
        'UPDATE club_cards SET status = ?',
        'INSERT INTO user_devices (device_id) VALUES (?)',
        'INSERT INTO admin_nonces (nonce) VALUES (?)',
        'UPDATE system_meta SET catalog_revision_id = 2',
        'INSERT INTO slabs (slab_id) VALUES (?)',
        'INSERT INTO user_profiles (profile_id) VALUES (?)',
        'INSERT INTO guest_passes (pass_hash) VALUES (?)',
      ]) {
        assert.equal(evalMt(excluded), false, `d1WriteBuffer MUST NOT buffer V1/K2 SQL: ${excluded}`);
      }
      assert.equal(evalMt('INSERT INTO movies (tmdb_id) VALUES (?)'), true, 'Legacy movies bulk write remains opt-in buffered');
      assert.equal(evalMt('UPDATE series_episodes SET title = ?'), true, 'Legacy series_episodes remains opt-in buffered');
      assert.equal(evalMt('INSERT INTO unknown_future_v3_table (id) VALUES (?)'), false, 'Unknown tables must NOT be buffered');

      console.log('[PASS] 5. Server-Ingest (s_*->tv_*, >200 TPMESH + deferred nonce), Keyring Origin, Durable Replay & D1 Buffer verified');
    }

    // =========================================================================
    // TEST 6: TPMESH Free-Tier Subrequest-Cap, Fail-Closed Validation, Atomic
    //         In-Flight Nonce Lease, User-State Composite Indexes & O_EXCL Lock
    // =========================================================================
    {
      const sqlite = new DatabaseSync(':memory:');
      let d1Subrequests = 0;
      const baseDb = createSqliteD1Shim(sqlite);
      const db = {
        prepare(sql: string) {
          const orig = baseDb.prepare(sql);
          const wrap = (st: ReturnType<typeof baseDb.prepare>) => ({
            _sql: st._sql,
            _params: st._params,
            bind(...args: unknown[]) {
              return wrap(st.bind(...args));
            },
            async first<T = Record<string, unknown>>() {
              d1Subrequests += 1;
              return st.first<T>();
            },
            async all<T = Record<string, unknown>>() {
              d1Subrequests += 1;
              return st.all<T>();
            },
            async run() {
              d1Subrequests += 1;
              return st.run();
            },
          });
          return wrap(orig);
        },
        async batch(stmts: Array<{ _sql: string; _params: unknown[] }>) {
          d1Subrequests += 1;
          return baseDb.batch(stmts);
        },
        async exec(sql: string) {
          d1Subrequests += 1;
          return baseDb.exec(sql);
        },
      };

      const adminKp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
        'sign',
        'verify',
      ])) as CryptoKeyPair;
      const adminPubB64u = bytesToBase64Url(new Uint8Array(await webcrypto.subtle.exportKey('raw', adminKp.publicKey)));
      const botToken = '777888:TEST_TPMESH_LIMIT_BOT';
      const webhookSecret = 'test_webhook_secret_bugfix_06';
      const env: Record<string, unknown> = {
        DB: db,
        BOT_TOKEN: botToken,
        AUTH_BOT_TOKEN: botToken,
        WEBHOOK_SECRET: webhookSecret,
        USER_ID_PEPPER: 'test_bug6_pepper_0001',
        SESSION_HMAC_SECRET: 'test_bug6_session_0001',
        ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
        ADMIN_IDS: '666000111',
      };
      const ctx = { waitUntil: (p: Promise<unknown>) => void p };

      // Warm up schema once via /api/v1/auth/tma so subrequest count measures steady-state webhook
      const warmInit = buildSignedInitData(botToken, '666000111', Math.floor(Date.now() / 1000), { query_id: 'b6' });
      await worker.fetch(
        new Request('https://teleport.example.test/api/v1/auth/tma', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ initData: warmInit }),
        }),
        env,
        ctx
      );

      // 6a. Composite indexes on watch_progress & watchlist exist and are used by GET /api/user/state queries
      const wpPlan = sqlite
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT profile_id, media_id, season, episode, revision_id, key_version, encrypted_state_b64u, updated_at
           FROM watch_progress
           WHERE user_hash = ?1 AND profile_id = ?2 AND revision_id > ?3
           ORDER BY revision_id ASC, media_id ASC, season ASC, episode ASC
           LIMIT 251`
        )
        .all('uh_x', 'default', 0) as Array<{ detail?: string }>;
      const wlPlan = sqlite
        .prepare(
          `EXPLAIN QUERY PLAN
           SELECT profile_id, media_id, revision_id, key_version, is_deleted, encrypted_item_b64u, updated_at
           FROM watchlist
           WHERE user_hash = ?1 AND profile_id = ?2 AND revision_id > ?3
           ORDER BY revision_id ASC, media_id ASC
           LIMIT 251`
        )
        .all('uh_x', 'default', 0) as Array<{ detail?: string }>;
      assert.ok(
        wpPlan.some((r) => String(r.detail || '').includes('idx_watch_progress_user_rev')),
        `Expected idx_watch_progress_user_rev in query plan, got ${JSON.stringify(wpPlan)}`
      );
      assert.ok(
        wlPlan.some((r) => String(r.detail || '').includes('idx_watchlist_user_rev')),
        `Expected idx_watchlist_user_rev in query plan, got ${JSON.stringify(wlPlan)}`
      );

      const appKey = deterministicBytes(0x91, 32);
      const encDummy = await encryptGcmV2Envelope(JSON.stringify({ title: 'Mesh Film' }), appKey, 'aad', 1024);

      const signMeshDoc = async (payloadObj: Record<string, unknown>, nonceOverride?: string) => {
        const bytes = new TextEncoder().encode(JSON.stringify(payloadObj));
        const sha = Buffer.from(await webcrypto.subtle.digest('SHA-256', bytes)).toString('hex');
        const nonce = nonceOverride || bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
        const ts = Math.floor(Date.now() / 1000);
        const signing = `TPMESH1.901.${ts}.${nonce}.${sha}`;
        const sig = bytesToBase64Url(
          new Uint8Array(await webcrypto.subtle.sign('Ed25519', adminKp.privateKey, new TextEncoder().encode(signing)))
        );
        return { bytes, caption: `${signing}.${sig}`, nonce };
      };

      const sendDoc = async (updateId: number, fileId: string, caption: string, fileSize: number) =>
        worker.fetch(
          new Request('https://teleport.example.test/webhook', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-Telegram-Bot-Api-Secret-Token': webhookSecret,
            },
            body: JSON.stringify({
              update_id: updateId,
              message: {
                message_id: updateId,
                from: { id: 909, is_bot: true },
                chat: { id: 909 },
                caption,
                document: { file_id: fileId, file_size: fileSize },
              },
            }),
          }),
          env,
          ctx
        );

      const docStore = new Map<string, { bytes: Uint8Array; delayMs?: number }>();
      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const u = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
        if (u.includes('/getFile')) {
          const parsedUrl = new URL(u);
          const fid = parsedUrl.searchParams.get('file_id') || '';
          return new Response(
            JSON.stringify({ ok: true, result: { file_id: fid, file_path: `documents/${fid}.bin` } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        const m = u.match(/documents\/([^/]+)\.bin/);
        if (m && docStore.has(m[1])) {
          const entry = docStore.get(m[1])!;
          if (entry.delayMs) await new Promise((r) => setTimeout(r, entry.delayMs));
          return new Response(Buffer.from(entry.bytes), { status: 200 });
        }
        throw new Error(`Unexpected fetch: ${u}`);
      }) as typeof fetch;

      // 6b. >600 rows MUST fail closed with TPMESH_ROW_LIMIT_EXCEEDED without burning the nonce
      const tooManyRows = Array.from({ length: 601 }, (_, i) => ({
        media_id: `m_${60000 + i}`,
        tmdb_id: 60000 + i,
        media_type: 'movie',
        revision_id: 10 + i,
        key_version: 1,
        is_deleted: 1,
        deleted_at: Date.now(),
        encrypted_meta_b64u: '',
        updated_at: Date.now(),
      }));
      const doc601 = await signMeshDoc({ head_revision: 700, catalog_rows: tooManyRows, sources_rows: [] });
      docStore.set('mesh_601', { bytes: doc601.bytes });
      const res601 = (await (await sendDoc(6001, 'mesh_601', doc601.caption, doc601.bytes.byteLength)).json()) as {
        mesh_ingested: boolean;
        ingest_reason: string;
      };
      assert.equal(res601.mesh_ingested, false);
      assert.equal(res601.ingest_reason, 'TPMESH_ROW_LIMIT_EXCEEDED');
      const nonce601Row = sqlite.prepare('SELECT nonce FROM admin_nonces WHERE nonce = ?').get(`tpmesh:${doc601.nonce}`);
      assert.equal(nonce601Row, undefined, 'Failed >600 row TPMESH must release its in-flight nonce lease');

      // 6c. Invalid row inside payload MUST fail closed (0 rows inserted, nonce NOT burned!)
      const sharedNonce = bytesToBase64Url(webcrypto.getRandomValues(new Uint8Array(12)));
      const badPayloadDoc = await signMeshDoc(
        {
          head_revision: 50,
          catalog_rows: [
            {
              media_id: 'm_70001',
              tmdb_id: 70001,
              media_type: 'movie',
              revision_id: 50,
              key_version: 1,
              is_deleted: 0,
              deleted_at: 0,
              encrypted_meta_b64u: encDummy,
              updated_at: Date.now(),
            },
            {
              media_id: 'BAD ID WITH SPACES!',
              tmdb_id: 70002,
              media_type: 'movie',
              revision_id: 51,
              key_version: 1,
              is_deleted: 0,
              deleted_at: 0,
              encrypted_meta_b64u: encDummy,
              updated_at: Date.now(),
            },
          ],
          sources_rows: [],
        },
        sharedNonce
      );
      docStore.set('mesh_bad_row', { bytes: badPayloadDoc.bytes });
      const resBadRow = (await (
        await sendDoc(6002, 'mesh_bad_row', badPayloadDoc.caption, badPayloadDoc.bytes.byteLength)
      ).json()) as { mesh_ingested: boolean; ingest_reason: string };
      assert.equal(resBadRow.mesh_ingested, false);
      assert.equal(resBadRow.ingest_reason, 'INVALID_CATALOG_ROW');
      const partialRow = sqlite.prepare("SELECT media_id FROM media_catalog WHERE media_id = 'm_70001'").get();
      assert.equal(partialRow, undefined, 'Invalid row in TPMESH must prevent partial inserts');
      const releasedNonceRow = sqlite
        .prepare('SELECT nonce FROM admin_nonces WHERE nonce = ?')
        .get(`tpmesh:${sharedNonce}`);
      assert.equal(releasedNonceRow, undefined, 'Invalid TPMESH row must NOT burn the nonce');

      // 6d. Parallel concurrent webhook delivery of the SAME signed 220-row TPMESH envelope:
      //     atomic in-flight nonce lease lets exactly ONE succeed, keeps D1 subrequests << 50!
      const parallelRows = Array.from({ length: 220 }, (_, i) => ({
        media_id: `m_${80000 + i}`,
        tmdb_id: 80000 + i,
        media_type: 'movie',
        revision_id: 500 + i,
        key_version: 1,
        is_deleted: 1,
        deleted_at: Date.now(),
        encrypted_meta_b64u: '',
        updated_at: Date.now(),
      }));
      const docParallel = await signMeshDoc(
        { head_revision: 800, catalog_rows: parallelRows, sources_rows: [] },
        sharedNonce
      );
      docStore.set('mesh_par', { bytes: docParallel.bytes, delayMs: 35 });

      d1Subrequests = 0;
      const [par1, par2] = await Promise.all([
        sendDoc(6003, 'mesh_par', docParallel.caption, docParallel.bytes.byteLength),
        sendDoc(6004, 'mesh_par', docParallel.caption, docParallel.bytes.byteLength),
      ]);
      const par1Text = await par1.text();
      const par2Text = await par2.text();
      const ingestedWins = [par1Text, par2Text].filter((t) => t.includes('"mesh_ingested":true')).length;
      assert.equal(ingestedWins, 1, `Exactly 1 parallel webhook may ingest the same nonce, got ${ingestedWins}`);
      assert.ok(
        d1Subrequests <= 15,
        `Multi-row INSERT TPMESH (220 rows) must stay far below 50 Cloudflare Free Tier subrequests, used ${d1Subrequests}`
      );
      const count80k = sqlite
        .prepare("SELECT COUNT(*) AS c FROM media_catalog WHERE media_id LIKE 'm_80%'")
        .get() as { c: number };
      assert.equal(count80k.c, 220);
      globalThis.fetch = origFetch;

      // 6e. Cross-process O_EXCL upload lockfile: live-PID contention, release, stale-PID recovery & parent handoff
      const lockDir = fs.mkdtempSync(path.join(tmpDir, 'upload-lock-'));
      const lock1 = acquireUploadLock(lockDir, 'test-1');
      assert.throws(() => acquireUploadLock(lockDir, 'test-2'), /UPLOAD_LOCK_HELD/);
      // Parent -> child handoff succeeds when env vars match
      process.env.TELEPORT_UPLOAD_LOCK_OWNER_PID = String(process.pid);
      process.env.TELEPORT_UPLOAD_LOCK_TOKEN = lock1.token;
      process.env.TELEPORT_UPLOAD_LOCK_PATH = lock1.lockPath;
      try {
        const inherited = acquireUploadLock(lockDir, 'child-step');
        assert.equal(inherited.inherited, true);
        inherited.release();
        assert.equal(fs.existsSync(lock1.lockPath), true, 'Inherited child release must NOT remove parent lock');
      } finally {
        delete process.env.TELEPORT_UPLOAD_LOCK_OWNER_PID;
        delete process.env.TELEPORT_UPLOAD_LOCK_TOKEN;
        delete process.env.TELEPORT_UPLOAD_LOCK_PATH;
      }
      lock1.release();
      assert.equal(fs.existsSync(lock1.lockPath), false, 'Parent release must unlink lockfile');

      // Stale lockfile with dead PID must be recovered automatically
      fs.writeFileSync(
        lock1.lockPath,
        JSON.stringify({ pid: 999999, token: 'dead', label: 'crashed', created_at: new Date().toISOString() }),
        { mode: 0o600 }
      );
      const recovered = acquireUploadLock(lockDir, 'recovered');
      assert.equal(recovered.inherited, false);
      recovered.release();

      console.log(
        '[PASS] 6. TPMESH Free-Tier Subrequest-Cap, Fail-Closed Validation, Atomic Nonce-Lease, User-State Composite Indexes & O_EXCL Lock verified'
      );
    }

    // =========================================================================
    // TEST 7: profileHeadRevisionMap Step-Down (AAD_REVISION_MISMATCH, Server
    //         Head Reset to 0, Endless-Retry Guard & user_state_user_hash Guard)
    // =========================================================================
    {
      (globalThis as Record<string, unknown>).window = origWindow;
      (globalThis as Record<string, unknown>).document = origDocument;
      const fake = createFakeIndexedDb();
      (globalThis as Record<string, unknown>).indexedDB = fake.fakeIdb;

      const userKey = deterministicBytes(71, 32);
      const userHash = 'uh_stepdown_account_A';
      const km = new KeyringMap(new Map([[1, deterministicBytes(72, 32)]]), 1);

      type MockProgressRequest = {
        url: string;
        body: Record<string, unknown>;
      };
      const progressReqs: MockProgressRequest[] = [];
      let progressMode: 'stepdown_once' | 'stuck_409' = 'stepdown_once';
      let pullHeadRev = 0;

      const stepdownFetch = async (url: string, init?: RequestInit): Promise<Response> => {
        if (url.startsWith('/api/user/progress')) {
          const parsedBody = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
          progressReqs.push({ url, body: parsedBody });
          if (progressMode === 'stepdown_once') {
            if (progressReqs.length === 1) {
              // Simulate restored/re-provisioned server whose head is at 2 (next=3),
              // far below the client's cached pre-restore head of 50.
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: 'AAD_REVISION_MISMATCH',
                  next_revision_id: 3,
                  server_revision_id: 2,
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } }
              );
            }
            return new Response(
              JSON.stringify({
                ok: true,
                revision_id: Number(parsedBody.aad_revision_id || 3),
              }),
              { status: 200, headers: { 'Content-Type': 'application/json' } }
            );
          }
          // Endless-retry guard test: server keeps rejecting the exact same revision
          return new Response(
            JSON.stringify({
              ok: false,
              error: 'AAD_REVISION_MISMATCH',
              next_revision_id: Number(parsedBody.aad_revision_id || 1),
              server_revision_id: Number(parsedBody.base_revision_id || 0),
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } }
          );
        }

        if (url.startsWith('/api/user/state')) {
          return new Response(
            JSON.stringify({
              ok: true,
              head_revision_id: pullHeadRev,
              latest_revision_id: pullHeadRev,
              has_more: false,
              progress_has_more: false,
              watchlist_has_more: false,
              watch_progress: [],
              watchlist: [],
              next_cursor: { progress: null, watchlist: null },
            }),
            {
              status: 200,
              headers: { 'Content-Type': 'application/json', ETag: `W/"us-head-${pullHeadRev}"` },
            }
          );
        }

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      };

      const kr = createMockKeyring({
        keyringMap: km,
        userKeyBytes: userKey,
        userHash,
        sessionToken: 'sess_stepdown',
        fetchImpl: stepdownFetch,
      });

      const sync = new TelePortCatalogSyncEngine(kr);
      const syncInternals = sync as unknown as {
        storage: CatalogIdbStorage;
        profileHeadRevisionMap: Map<string, number>;
        getMetaValue: <T>(k: string, fb: T) => Promise<T>;
        recordProfileHeadRevision: (pid: string, rev: number, opts?: { allowStepDown?: boolean }) => void;
        persistProfileHeadRevisions: (expectedUserHash?: string) => Promise<void>;
        _executeSingleWatchProgressSync: (record: unknown, opts?: { keepalive?: boolean }, retryDepth?: number, overrideAadRev?: number) => Promise<boolean>;
      };

      // Seed IDB with a high pre-restore head (50) and matching user_state_user_hash
      await syncInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
        key: 'user_state_user_hash',
        value: userHash,
      });
      await syncInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
        key: 'user_state_head_revisions',
        value: JSON.stringify({ default: 50 }),
      });
      await syncInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
        key: 'user_state_cursor_rev',
        value: 50,
      });
      await sync.hydrateFromIndexedDb();
      assert.equal(
        syncInternals.profileHeadRevisionMap.get('default'),
        50,
        'hydrateFromIndexedDb must hydrate persisted pre-restore profile head revision 50'
      );

      // Save local progress with high pre-restore item revision_id = 50 (no background sync)
      await sync.saveLocalWatchProgress(
        { media_id: 'm_7701', position_sec: 420, duration_sec: 3600, profile_id: 'default' },
        false
      );
      const savedEntry = sync.getWatchProgress('m_7701', 0, 0, 'default');
      assert.ok(savedEntry, 'Progress item must exist locally');
      savedEntry.revision_id = 50;

      // 7a. Trigger progress sync -> 1st call sends aad_revision_id=51, gets 409 AAD_REVISION_MISMATCH (next=3, server_rev=2),
      //     steps down cleanly and succeeds on 2nd call with aad_revision_id=3 & base_revision_id=2!
      const okStepDown = await syncInternals._executeSingleWatchProgressSync(savedEntry);
      assert.equal(okStepDown, true, 'Watch progress sync must succeed after authoritative step-down');
      assert.equal(progressReqs.length, 2, 'Step-down must settle in exactly 2 requests (no retry storm)');
      assert.equal(progressReqs[0].body.aad_revision_id, 51);
      assert.equal(progressReqs[1].body.aad_revision_id, 3, 'Retry must use stepped-down next_revision_id=3');
      assert.equal(progressReqs[1].body.base_revision_id, 2, 'Retry must align base_revision_id=2');
      assert.equal(syncInternals.profileHeadRevisionMap.get('default'), 3, 'Local head must step down from 50 to 3');
      assert.equal(sync.getWatchProgress('m_7701', 0, 0, 'default')?.revision_id, 3);
      const persistedAfterStepDown = JSON.parse(
        await syncInternals.getMetaValue<string>('user_state_head_revisions', '{}')
      ) as Record<string, number>;
      assert.equal(persistedAfterStepDown.default, 3, 'Stepped-down head revision must persist in IDB');

      // 7b. Endless-retry guard: if server repeatedly returns 409 with the exact same next_revision_id
      //     and server_revision_id already sent, abort immediately (1 request, not 5!).
      progressReqs.length = 0;
      progressMode = 'stuck_409';
      await sync.saveLocalWatchProgress(
        { media_id: 'm_7701', position_sec: 480, duration_sec: 3600, profile_id: 'default' },
        false
      );
      const stuckEntry = sync.getWatchProgress('m_7701', 0, 0, 'default');
      assert.ok(stuckEntry, 'Updated progress item must exist locally');
      const okStuck = await syncInternals._executeSingleWatchProgressSync(stuckEntry);
      assert.equal(okStuck, false, 'Identical 409 AAD_REVISION_MISMATCH must abort cleanly');
      assert.equal(progressReqs.length, 1, 'Endless-retry guard must stop after 1 attempt when server head did not move');

      // 7c. pullUserStateOnce(true) with authoritative server head_revision_id = 0 (freshly re-provisioned server):
      //     must step down both profileHeadRevisionMap and user_state_cursor_rev to 0 and persist {"default":0}.
      pullHeadRev = 0;
      const pullRes = await sync.pullUserStateOnce(true);
      assert.equal(pullRes.ok, true, 'Authoritative head_revision_id=0 pull must succeed');
      assert.equal(
        syncInternals.profileHeadRevisionMap.get('default'),
        0,
        'Authoritative server head_revision_id=0 must step down local profileHeadRevisionMap to 0'
      );
      const cursorAfterZero = await syncInternals.getMetaValue<number>('user_state_cursor_rev', -1);
      assert.equal(cursorAfterZero, 0, 'user_state_cursor_rev must step down to 0 on authoritative reset');
      const persistedAfterZero = JSON.parse(
        await syncInternals.getMetaValue<string>('user_state_head_revisions', '{}')
      ) as Record<string, number>;
      assert.equal(persistedAfterZero.default, 0, 'Persisted user_state_head_revisions must record 0');

      // 7d. user_state_user_hash persistence guard: if IDB belongs to a DIFFERENT account ('uh_other_account_B'),
      //     persistProfileHeadRevisions MUST refuse to overwrite IDB!
      await syncInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
        key: 'user_state_user_hash',
        value: 'uh_other_account_B',
      });
      await syncInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
        key: 'user_state_head_revisions',
        value: JSON.stringify({ default: 99 }),
      });
      syncInternals.recordProfileHeadRevision('default', 7, { allowStepDown: true });
      await syncInternals.persistProfileHeadRevisions(userHash);
      const preservedOtherHeads = JSON.parse(
        await syncInternals.getMetaValue<string>('user_state_head_revisions', '{}')
      ) as Record<string, number>;
      assert.equal(
        preservedOtherHeads.default,
        99,
        'persistProfileHeadRevisions must NEVER overwrite another user_state_user_hash in IDB'
      );

      // 7e. AAD_REVISION_MISMATCH must persist stepped-down latest.revision_id to IDB EVEN WHEN the retry fails (HTTP 500),
      //     for BOTH watch_progress and watchlist!
      {
        const fakeRetry = createFakeIndexedDb();
        (globalThis as Record<string, unknown>).indexedDB = fakeRetry.fakeIdb;
        const userHashRetry = 'uh_aad_persist_retry_fail';
        let progressAttempt = 0;
        let watchlistAttempt = 0;
        const failOnRetryFetch = async (url: string): Promise<Response> => {
          if (url.startsWith('/api/user/progress')) {
            progressAttempt++;
            if (progressAttempt === 1) {
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: 'AAD_REVISION_MISMATCH',
                  next_revision_id: 5,
                  server_revision_id: 4,
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } }
              );
            }
            return new Response('Transient Retry Error', { status: 500 });
          }
          if (url.startsWith('/api/user/watchlist')) {
            watchlistAttempt++;
            if (watchlistAttempt === 1) {
              return new Response(
                JSON.stringify({
                  ok: false,
                  error: 'AAD_REVISION_MISMATCH',
                  next_revision_id: 7,
                  server_revision_id: 6,
                }),
                { status: 409, headers: { 'Content-Type': 'application/json' } }
              );
            }
            return new Response('Transient Retry Error', { status: 500 });
          }
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        };

        const krRetry = createMockKeyring({
          keyringMap: km,
          userKeyBytes: userKey,
          userHash: userHashRetry,
          sessionToken: 'sess_aad_retry_fail',
          fetchImpl: failOnRetryFetch,
        });
        const syncRetry = new TelePortCatalogSyncEngine(krRetry);
        const retryInternals = syncRetry as unknown as {
          storage: CatalogIdbStorage;
          _executeSingleWatchProgressSync: (record: unknown) => Promise<boolean>;
          _executeSingleWatchlistSync: (record: unknown) => Promise<boolean>;
        };
        await retryInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
          key: 'user_state_user_hash',
          value: userHashRetry,
        });
        await retryInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
          key: 'user_state_head_revisions',
          value: JSON.stringify({ default: 60 }),
        });
        await syncRetry.hydrateFromIndexedDb();

        await syncRetry.saveLocalWatchProgress(
          { media_id: 'm_aad_p1', position_sec: 120, duration_sec: 1000, profile_id: 'default' },
          false
        );
        const pRec = syncRetry.getWatchProgress('m_aad_p1', 0, 0, 'default');
        assert.ok(pRec, 'Progress record must exist');
        pRec.revision_id = 60;
        await retryInternals.storage.put(CATALOG_IDB_STORES.WATCH_PROGRESS, pRec);

        const pOk = await retryInternals._executeSingleWatchProgressSync(pRec);
        assert.equal(pOk, false, 'Progress retry failing with 500 must return false');
        assert.equal(progressAttempt, 2, 'Expected initial 409 + 1 failed retry for watch_progress');

        await syncRetry.setWatchlistItem(
          { media_id: 'm_aad_w1', profile_id: 'default', is_deleted: 0, item: { title: 'Retry Fail Watchlist' } },
          false
        );
        const wlRec = (syncRetry as unknown as { watchlistMap: Map<string, { revision_id: number }> }).watchlistMap.get(
          'default:m_aad_w1'
        );
        assert.ok(wlRec, 'Watchlist record must exist');
        wlRec.revision_id = 60;
        await retryInternals.storage.put(CATALOG_IDB_STORES.WATCHLIST, wlRec);

        const wOk = await retryInternals._executeSingleWatchlistSync(wlRec);
        assert.equal(wOk, false, 'Watchlist retry failing with 500 must return false');
        assert.equal(watchlistAttempt, 2, 'Expected initial 409 + 1 failed retry for watchlist');

        // Re-hydrate a fresh engine from the same IDB to prove stepped-down revision_id survived on disk!
        const freshSync = new TelePortCatalogSyncEngine(krRetry);
        await freshSync.hydrateFromIndexedDb();
        assert.equal(
          freshSync.getWatchProgress('m_aad_p1', 0, 0, 'default')?.revision_id,
          4,
          'Stepped-down watch_progress revision_id=4 MUST persist in IDB even when retry fails'
        );
        const freshWl = (freshSync as unknown as { watchlistMap: Map<string, { revision_id: number }> }).watchlistMap.get(
          'default:m_aad_w1'
        );
        assert.equal(
          freshWl?.revision_id,
          6,
          'Stepped-down watchlist revision_id=6 MUST persist in IDB even when retry fails'
        );
      }

      // 7f. hasAuthoritativeHead MUST ignore non-number head_revision_id values ("", false)
      //     and NOT erroneously step down profileHeadRevisionMap or user_state_cursor_rev to 0!
      {
        const fakeHead = createFakeIndexedDb();
        (globalThis as Record<string, unknown>).indexedDB = fakeHead.fakeIdb;
        const userHashHead = 'uh_non_number_head';
        let rawHeadValue: unknown = '';
        const nonNumberHeadFetch = async (url: string): Promise<Response> => {
          if (url.startsWith('/api/user/state')) {
            return new Response(
              JSON.stringify({
                ok: true,
                head_revision_id: rawHeadValue,
                latest_revision_id: 25,
                has_more: false,
                progress_has_more: false,
                watchlist_has_more: false,
                watch_progress: [],
                watchlist: [],
                next_cursor: { progress: null, watchlist: null },
              }),
              {
                status: 200,
                headers: { 'Content-Type': 'application/json', ETag: 'W/"us-head-nonnum"' },
              }
            );
          }
          return new Response(JSON.stringify({ ok: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        };

        const krHead = createMockKeyring({
          keyringMap: km,
          userKeyBytes: userKey,
          userHash: userHashHead,
          sessionToken: 'sess_non_num_head',
          fetchImpl: nonNumberHeadFetch,
        });
        const syncHead = new TelePortCatalogSyncEngine(krHead);
        const headInternals = syncHead as unknown as {
          storage: CatalogIdbStorage;
          profileHeadRevisionMap: Map<string, number>;
          getMetaValue: <T>(k: string, fb: T) => Promise<T>;
        };
        await headInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
          key: 'user_state_user_hash',
          value: userHashHead,
        });
        await headInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
          key: 'user_state_head_revisions',
          value: JSON.stringify({ default: 25 }),
        });
        await headInternals.storage.put(CATALOG_IDB_STORES.SYNC_META, {
          key: 'user_state_cursor_rev',
          value: 25,
        });
        await syncHead.hydrateFromIndexedDb();

        for (const badHead of ['', false] as const) {
          rawHeadValue = badHead;
          const resPull = await syncHead.pullUserStateOnce(true);
          assert.equal(resPull.ok, true);
          assert.equal(
            headInternals.profileHeadRevisionMap.get('default'),
            25,
            `Non-number head_revision_id (${JSON.stringify(badHead)}) must NOT step down profileHeadRevisionMap`
          );
          const curAfter = await headInternals.getMetaValue<number>('user_state_cursor_rev', -1);
          assert.equal(
            curAfter,
            25,
            `Non-number head_revision_id (${JSON.stringify(badHead)}) must NOT step down user_state_cursor_rev`
          );
        }
      }

      (globalThis as Record<string, unknown>).indexedDB = origIdb;
      console.log(
        '[PASS] 7. profileHeadRevisionMap step-down (AAD_REVISION_MISMATCH IDB persistence, non-number head_revision_id guard, head=0 reset, retry-loop guard & user_state_user_hash guard) verified'
      );
    }

    // =========================================================================
    // TEST 8: Cross-Process flock(2) Upload Mutex Contention, O_NOFOLLOW
    //         Symlink Guard, Parent-SIGKILL Child Handoff & Python Interop
    // =========================================================================
    {
      const uploadLockModUrl = new URL('../scripts/upload-lock.mjs', import.meta.url).href;

      // 8a. Parallel multi-process contention: 6 concurrent Node workers race for the same lockDir ->
      //     EXACTLY 1 must acquire the kernel flock mutex and 5 must fail with UPLOAD_LOCK_HELD.
      const raceDir = fs.mkdtempSync(path.join(tmpDir, 'flock-race-'));
      const workerCode = `
        import { acquireUploadLock } from ${JSON.stringify(uploadLockModUrl)};
        const dir = process.argv[1];
        const label = process.argv[2];
        try {
          const h = acquireUploadLock(dir, label);
          process.stdout.write('WIN:' + label + '\\n');
          await new Promise((r) => {
            process.stdin.once('data', () => r(undefined));
            process.stdin.once('end', () => r(undefined));
            process.stdin.resume();
          });
          h.release();
          process.exit(0);
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          process.stdout.write('ERR:' + msg + '\\n');
          process.exit(msg.includes('UPLOAD_LOCK_HELD') ? 42 : 1);
        }
      `;
      const workerCount = 6;
      const spawned = Array.from({ length: workerCount }, (_, idx) => {
        const child = spawn(process.execPath, ['--input-type=module', '-e', workerCode, raceDir, `w-${idx}`], {
          stdio: ['pipe', 'pipe', 'pipe'],
        });
        let stdout = '';
        let stderr = '';
        let settledReady = false;
        let resolveReady!: () => void;
        const ready = new Promise<void>((resolve) => {
          resolveReady = resolve;
        });
        const exitPromise = new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
          child.stdout.on('data', (d) => {
            stdout += String(d);
            if (!settledReady && stdout.includes('WIN:')) {
              settledReady = true;
              resolveReady();
            }
          });
          child.stderr.on('data', (d) => {
            stderr += String(d);
          });
          child.on('exit', (code) => {
            if (!settledReady) {
              settledReady = true;
              resolveReady();
            }
            resolve({ code, stdout, stderr });
          });
        });
        return { child, ready, exitPromise };
      });
      await Promise.all(spawned.map((w) => w.ready));
      for (const w of spawned) {
        try {
          w.child.stdin.end('GO\n');
        } catch {}
      }
      const raceResults = await Promise.all(spawned.map((w) => w.exitPromise));
      const wins = raceResults.filter((r) => r.code === 0 && r.stdout.includes('WIN:'));
      const held = raceResults.filter((r) => r.code === 42 && r.stdout.includes('UPLOAD_LOCK_HELD'));
      assert.equal(
        wins.length,
        1,
        `Expected exactly 1 flock winner among ${workerCount} parallel workers, got ${wins.length}: ${JSON.stringify(raceResults)}`
      );
      assert.equal(
        held.length,
        workerCount - 1,
        `Expected ${workerCount - 1} workers to fail with UPLOAD_LOCK_HELD, got ${held.length}: ${JSON.stringify(raceResults)}`
      );

      // 8b. O_NOFOLLOW symlink rejection on .teleport-upload.lock (no symlink follow / overwrite!)
      const symDir = fs.mkdtempSync(path.join(tmpDir, 'flock-symlink-'));
      fs.chmodSync(symDir, 0o700);
      const victimFile = path.join(tmpDir, 'victim-do-not-touch.txt');
      fs.writeFileSync(victimFile, 'INTACT_SECRET', { mode: 0o600 });
      fs.symlinkSync(victimFile, path.join(symDir, '.teleport-upload.lock'));
      assert.throws(
        () => acquireUploadLock(symDir, 'symlink-attacker'),
        /PRIVATE_FILE_SYMLINK_FORBIDDEN/
      );
      assert.equal(fs.readFileSync(victimFile, 'utf8'), 'INTACT_SECRET', 'Symlink target must remain untouched');

      // 8c. Parent SIGKILL during active child handoff:
      //     Parent acquires lock -> spawns child with parent.childEnv -> child acquires inherited child-lease
      //     (.teleport-upload.child.lock) -> parent is killed with SIGKILL -> interloper MUST still get
      //     UPLOAD_LOCK_HELD while child is alive, then succeed immediately once child exits!
      const killDir = fs.mkdtempSync(path.join(tmpDir, 'flock-sigkill-'));
      const childHoldCode = `
        import { acquireUploadLock } from ${JSON.stringify(uploadLockModUrl)};
        const dir = process.argv[1];
        const h = acquireUploadLock(dir, 'handoff-child');
        if (!h.inherited) {
          process.stderr.write('EXPECTED_INHERITED_LOCK\\n');
          process.exit(9);
        }
        process.stdout.write('CHILD_PID=' + process.pid + '\\n');
        process.stdout.write('CHILD_LOCKED\\n');
        const shutdown = () => {
          try { h.release(); } catch {}
          process.exit(0);
        };
        process.on('SIGTERM', shutdown);
        process.on('SIGINT', shutdown);
        setTimeout(shutdown, 15000);
      `;
      const parentSpawnCode = `
        import { spawn } from 'node:child_process';
        import { acquireUploadLock } from ${JSON.stringify(uploadLockModUrl)};
        const dir = process.argv[1];
        const childCode = process.argv[2];
        const parentLock = acquireUploadLock(dir, 'handoff-parent');
        const child = spawn(process.execPath, ['--input-type=module', '-e', childCode, dir], {
          env: { ...process.env, ...parentLock.childEnv },
          stdio: ['ignore', 'pipe', 'pipe'],
          detached: true,
        });
        child.stdout.on('data', (d) => process.stdout.write(d));
        child.stderr.on('data', (d) => process.stderr.write(d));
        setTimeout(() => {
          try { parentLock.release(); } catch {}
          process.exit(0);
        }, 15000);
      `;

      const parentProc = spawn(
        process.execPath,
        ['--input-type=module', '-e', parentSpawnCode, killDir, childHoldCode],
        { stdio: ['ignore', 'pipe', 'pipe'] }
      );
      let childPid = 0;
      try {
        await new Promise<void>((resolve, reject) => {
          let buf = '';
          let errBuf = '';
          const timer = setTimeout(() => reject(new Error(`Timeout waiting for handoff child: ${buf} ${errBuf}`)), 8000);
          parentProc.stdout.on('data', (chunk) => {
            buf += String(chunk);
            const pidMatch = buf.match(/CHILD_PID=(\d+)/);
            if (pidMatch) childPid = Number(pidMatch[1]);
            if (buf.includes('CHILD_LOCKED')) {
              clearTimeout(timer);
              resolve();
            }
          });
          parentProc.stderr.on('data', (chunk) => {
            errBuf += String(chunk);
          });
          parentProc.on('exit', (code) => {
            clearTimeout(timer);
            reject(new Error(`Parent exited early (${code}): ${buf} ${errBuf}`));
          });
        });

        assert.ok(childPid > 0, 'Expected valid handoff child PID');

        // Hard-kill parent with SIGKILL while child is actively running
        const parentExited = new Promise<void>((resolve) => parentProc.once('exit', () => resolve()));
        parentProc.kill('SIGKILL');
        await parentExited;

        // Interloper MUST still be blocked by the child's kernel flock lease on .teleport-upload.child.lock!
        assert.throws(
          () => acquireUploadLock(killDir, 'interloper-after-sigkill'),
          /UPLOAD_LOCK_HELD/,
          'Parent SIGKILL must NOT allow an interloper to steal the upload lock while inherited child is still alive'
        );

        // Cleanly stop child and wait until it exits
        process.kill(childPid, 'SIGTERM');
        const waitStart = Date.now();
        while (Date.now() - waitStart < 5000) {
          try {
            process.kill(childPid, 0);
            await new Promise((r) => setTimeout(r, 30));
          } catch {
            break;
          }
        }
        childPid = 0;

        // Now a fresh acquirer MUST succeed cleanly
        const afterChild = acquireUploadLock(killDir, 'after-child-exit');
        assert.equal(afterChild.inherited, false);
        afterChild.release();
      } finally {
        try {
          if (parentProc.exitCode === null) parentProc.kill('SIGKILL');
        } catch {}
        if (childPid > 0) {
          try {
            process.kill(childPid, 'SIGKILL');
          } catch {}
        }
      }

      // 8d. Cross-runtime interop: Python fcntl.flock (as used by Flatpak Setup Studio mixin_import_r2.py)
      //     <-> Node acquireUploadLock share the exact same kernel flock(2) mutex!
      const pyCheck = spawnSync('python3', ['--version'], { stdio: 'ignore' });
      if (pyCheck.status === 0) {
        const pyDir = fs.mkdtempSync(path.join(tmpDir, 'flock-py-interop-'));
        fs.chmodSync(pyDir, 0o700);
        const pyLockScript = `
import fcntl, json, os, signal, sys, time
lock_path = os.path.join(sys.argv[1], '.teleport-upload.lock')
flags = os.O_CREAT | os.O_RDWR | getattr(os, 'O_NOFOLLOW', 0)
fd = os.open(lock_path, flags, 0o600)
fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
os.ftruncate(fd, 0)
os.lseek(fd, 0, os.SEEK_SET)
os.write(fd, json.dumps({'pid': os.getpid(), 'token': 'py-tok-1', 'label': 'flatpak-studio'}).encode('utf-8'))
sys.stdout.write('PY_LOCKED\\n')
sys.stdout.flush()
stop = False
def _h(s, f):
    global stop
    stop = True
signal.signal(signal.SIGTERM, _h)
deadline = time.time() + 10.0
while not stop and time.time() < deadline:
    time.sleep(0.03)
try:
    os.unlink(lock_path)
except OSError:
    pass
os.close(fd)
`;
        const pyProc = spawn('python3', ['-c', pyLockScript, pyDir], {
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        try {
          await new Promise<void>((resolve, reject) => {
            let out = '';
            let err = '';
            const timer = setTimeout(() => reject(new Error(`Timeout waiting for python flock: ${out} ${err}`)), 5000);
            pyProc.stdout.on('data', (d) => {
              out += String(d);
              if (out.includes('PY_LOCKED')) {
                clearTimeout(timer);
                resolve();
              }
            });
            pyProc.stderr.on('data', (d) => {
              err += String(d);
            });
            pyProc.on('exit', (code) => {
              clearTimeout(timer);
              reject(new Error(`Python flock helper exited early (${code}): ${out} ${err}`));
            });
          });

          assert.throws(
            () => acquireUploadLock(pyDir, 'node-vs-python'),
            /UPLOAD_LOCK_HELD/,
            'Node acquireUploadLock must respect kernel flock(2) held by Python Setup Studio'
          );

          const pyExited = new Promise<void>((resolve) => pyProc.once('exit', () => resolve()));
          pyProc.kill('SIGTERM');
          await pyExited;

          const afterPy = acquireUploadLock(pyDir, 'node-after-python');
          assert.equal(afterPy.inherited, false);
          afterPy.release();
        } finally {
          try {
            if (pyProc.exitCode === null) pyProc.kill('SIGKILL');
          } catch {}
        }
      }

      // 8e. Path A fail-closed: if parent already died/released before child starts, acquireUploadLock MUST throw
      //     UPLOAD_LOCK_HANDOFF_FAILED instead of silently falling through to standalone Path B!
      {
        const goneDir = fs.mkdtempSync(path.join(tmpDir, 'flock-parent-gone-'));
        const tempParent = acquireUploadLock(goneDir, 'ephemeral-parent');
        const deadEnv = { ...tempParent.childEnv };
        tempParent.release(); // Parent is now completely gone!

        const savedEnv: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(deadEnv)) {
          savedEnv[k] = process.env[k];
          process.env[k] = v;
        }
        try {
          assert.throws(
            () => acquireUploadLock(goneDir, 'orphan-child-must-fail-closed'),
            /UPLOAD_LOCK_HANDOFF_FAILED/,
            'Path A must fail closed when parent lock is already gone rather than running standalone'
          );
          assert.equal(
            fs.existsSync(path.join(goneDir, '.teleport-upload.child.lock')),
            false,
            'Failed Path A handoff must clean up its child lockfile'
          );
        } finally {
          for (const [k, v] of Object.entries(savedEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
          }
        }
      }

      // 8f. Symlinked parent directory handoff alignment (Node realpathSync <-> Python Path.resolve())
      {
        const realParent = fs.mkdtempSync(path.join(tmpDir, 'flock-real-parent-'));
        const chunksReal = path.join(realParent, 'chunks');
        fs.mkdirSync(chunksReal, { mode: 0o700 });
        const symlinkParent = path.join(tmpDir, 'flock-symlink-parent');
        fs.symlinkSync(realParent, symlinkParent);
        const chunksViaSymlinkParent = path.join(symlinkParent, 'chunks');

        const parentHandle = acquireUploadLock(chunksReal, 'parent-real-path');
        const savedEnv: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(parentHandle.childEnv)) {
          savedEnv[k] = process.env[k];
          process.env[k] = v;
        }
        try {
          const childHandle = acquireUploadLock(chunksViaSymlinkParent, 'child-via-symlink-parent');
          assert.equal(childHandle.inherited, true, 'Handoff must succeed through symlinked parent directory');
          childHandle.release();
        } finally {
          for (const [k, v] of Object.entries(savedEnv)) {
            if (v === undefined) delete process.env[k];
            else process.env[k] = v;
          }
          parentHandle.release();
        }
      }

      // 8g. BusyBox flock fallback: stub `flock` returning exit 1 on unsupported `-E 75` must fall back to python3!
      if (pyCheck.status === 0) {
        const fakeBinDir = fs.mkdtempSync(path.join(tmpDir, 'busybox-bin-'));
        const fakeFlock = path.join(fakeBinDir, 'flock');
        fs.writeFileSync(fakeFlock, '#!/bin/sh\necho "flock: unrecognized option -E" >&2\nexit 1\n', {
          mode: 0o755,
        });
        const bbDir = fs.mkdtempSync(path.join(tmpDir, 'flock-busybox-'));
        const bbChild = spawnSync(
          process.execPath,
          [
            '--input-type=module',
            '-e',
            `
              import { acquireUploadLock, _resetFlockBackendForTests } from ${JSON.stringify(uploadLockModUrl)};
              _resetFlockBackendForTests();
              const h = acquireUploadLock(process.argv[1], 'busybox-fallback-test');
              let heldErr = '';
              try { acquireUploadLock(process.argv[1], 'busybox-contender'); } catch (e) { heldErr = e.message; }
              h.release();
              if (!heldErr.includes('UPLOAD_LOCK_HELD')) {
                process.stderr.write('MISSING_HELD:' + heldErr + '\\n');
                process.exit(2);
              }
              process.stdout.write('BUSYBOX_FALLBACK_OK\\n');
            `,
            bbDir,
          ],
          {
            env: { ...process.env, PATH: `${fakeBinDir}:${process.env.PATH || ''}` },
            encoding: 'utf8',
          }
        );
        assert.equal(
          bbChild.status,
          0,
          `BusyBox flock fallback to python3 failed (${bbChild.status}): ${bbChild.stdout} ${bbChild.stderr}`
        );
        assert.ok(bbChild.stdout.includes('BUSYBOX_FALLBACK_OK'));
      }

      // 8h. Python mixin_import_r2.py: stale child-lock cleanup + O_NOFOLLOW helper rejects symlinks
      if (pyCheck.status === 0) {
        const pyMixinDir = fs.mkdtempSync(path.join(tmpDir, 'py-mixin-test-'));
        fs.chmodSync(pyMixinDir, 0o700);
        const staleChildPath = path.join(pyMixinDir, '.teleport-upload.child.lock');
        fs.writeFileSync(staleChildPath, JSON.stringify({ pid: 999999, label: 'stale-child' }), { mode: 0o600 });
        const regularState = path.join(pyMixinDir, 'pending.json');
        fs.writeFileSync(regularState, '{"ok":true}', { mode: 0o600 });
        const symState = path.join(pyMixinDir, 'pending_symlink.json');
        fs.symlinkSync(regularState, symState);

        const pyMixinTest = `
import os, sys, types
from pathlib import Path
from typing import Any
class _AnyNs:
    def __getattr__(self, _name):
        return Any
gi_mod = types.ModuleType('gi')
gi_mod.require_version = lambda *a, **kw: None
gi_repo = types.ModuleType('gi.repository')
gi_repo.Adw = _AnyNs()
gi_repo.GLib = _AnyNs()
gi_repo.Gtk = _AnyNs()
sys.modules.setdefault('gi', gi_mod)
sys.modules.setdefault('gi.repository', gi_repo)
sys.path.insert(0, os.path.abspath('tools/teleport-setup-flatpak/app'))
from studio_modules.mixin_import_r2 import ImportR2Mixin

class DummyStudio(ImportR2Mixin):
    def _ensure_import_dir_0700(self, p: Path):
        p.mkdir(parents=True, exist_ok=True)
        os.chmod(str(p), 0o700)

studio = DummyStudio()
d = Path(sys.argv[1])
stale = d / '.teleport-upload.child.lock'
assert stale.exists(), 'stale child lock must exist before acquire'
with studio._acquire_upload_lock(d, 'py-cleanup-test') as env:
    assert env['TELEPORT_UPLOAD_LOCK_TOKEN'], 'expected token'
    assert not stale.exists(), 'Python _acquire_upload_lock must clean up stale .teleport-upload.child.lock'

loaded = studio._read_owned_regular_file_nofollow(d / 'pending.json', 'pendingDeltaState')
assert loaded is not None and loaded[0] == b'{"ok":true}'

try:
    studio._read_owned_regular_file_nofollow(d / 'pending_symlink.json', 'pendingDeltaState')
    raise AssertionError('Expected PRIVATE_FILE_SYMLINK_FORBIDDEN for symlink')
except RuntimeError as exc:
    assert 'PRIVATE_FILE_SYMLINK_FORBIDDEN' in str(exc), str(exc)

print('PY_MIXIN_HARDENING_OK')
`;
        const pyRes = spawnSync('python3', ['-c', pyMixinTest, pyMixinDir], { encoding: 'utf8' });
        assert.equal(
          pyRes.status,
          0,
          `Python mixin_import_r2 hardening check failed (${pyRes.status}): ${pyRes.stdout} ${pyRes.stderr}`
        );
        assert.ok(pyRes.stdout.includes('PY_MIXIN_HARDENING_OK'));
      }

      console.log(
        '[PASS] 8. Cross-process flock(2) contention, O_NOFOLLOW symlink guard, parent-SIGKILL child handoff, fail-closed Path A, symlinked parent alignment, BusyBox fallback & Python mixin verified'
      );
    }

    console.log('\nALL 8 TELEPORT SYNC & D1 BUGFIX REGRESSION TESTS PASSED!');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as Record<string, unknown>).indexedDB = origIdb;
    (globalThis as Record<string, unknown>).window = origWindow;
    (globalThis as Record<string, unknown>).document = origDocument;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runTests().catch((err) => {
  console.error('❌ Sync & D1 Bugfix Regression Test Failed:', err);
  process.exit(1);
});
