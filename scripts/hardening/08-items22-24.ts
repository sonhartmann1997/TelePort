import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import zlib from 'node:zlib';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
import { webcrypto } from 'node:crypto';
import {
  bytesToBase64Url,
  computeCtrCounterBlock,
  decryptGcmEnvelopeUtf8,
  deriveEd25519PublicKey,
  derivePairingSasCode,
  deriveX25519PublicKey,
  ed25519Sign,
  ed25519Verify,
  encryptGcmEnvelope,
  generateEd25519Keypair,
  generateX25519Keypair,
  hexToBytes,
  xcryptCtrChunkAtOffset,
} from '../../src/crypto/teleport-crypto';
import {
  VISUAL_SAS_SYMBOLS_32,
  computeInviteRegMacB64u,
  deriveClubCardKeysV1,
  deriveDevicePsk,
  deriveEd25519PublicKeyRaw,
  deriveR2SnapshotPaths,
  deriveVisualSas3,
  encodeWrappedUserKeyPayload,
  generateAdminEscrowX25519KeyPair,
  parseClubCardPayloadV1,
  sealRecoveryVaultV1,
  signR2SnapshotManifest,
  splitRecoverySecret2of2,
  verifyR2SnapshotManifest,
  wrapKeyEnvelopeV2,
} from '../../src/crypto/teleport-crypto-v2';
import { TelePortCatalogSyncEngine } from '../../src/catalog/teleport-catalog-sync';
import { TelePortClientKeyring, TelePortKeyring, TP_TG_RECOVERY_PART_B_SLOT } from '../../src/crypto/teleport-keyring';
// eslint-disable-next-line @typescript-eslint/ban-ts-comment
// @ts-ignore - ESM build script
import { assembleWorkerFromModules, extractStaticTmaAssets } from '../build-worker.mjs';
import { computeZkSourceAllowlistHash, runBulkCatalogImport } from '../import-catalog-bulk';
import {
  CHUNK_200MB,
  listWorkerModuleGroupFiles,
  readWorkerModuleGroup,
  readSetupStudioSource,
  readMainActivityKtGroup,
  readKeyringSource,
  readCatalogSyncSource,
} from './helpers';

export async function testItem22AutoPskBindingAndNoPskSelfHeal(): Promise<void> {
  const { DatabaseSync } = (await import('node:sqlite')) as unknown as {
    DatabaseSync: new (path: string) => {
      exec(sql: string): void;
      prepare(sql: string): {
        run(...args: unknown[]): { changes: number; lastInsertRowid: number };
        get(...args: unknown[]): Record<string, unknown> | undefined;
        all(...args: unknown[]): Record<string, unknown>[];
      };
    };
  };
  const sqlite = new DatabaseSync(':memory:');
  const normalizeArg = (val: unknown): unknown => (val === undefined ? null : typeof val === 'boolean' ? (val ? 1 : 0) : val);
  const makeStmt = (sql: string, boundArgs: unknown[] = []) => ({
    _sql: sql,
    _args: boundArgs,
    bind(...args: unknown[]) {
      return makeStmt(sql, args.map(normalizeArg));
    },
    async first<T = Record<string, unknown>>(col?: string): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...boundArgs);
      if (!row) return null;
      if (col) return (row[col] as T) ?? null;
      return { ...row } as T;
    },
    async all<T = Record<string, unknown>>() {
      const trimmed = sql.trim().toUpperCase();
      if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
        return { success: true, results: sqlite.prepare(sql).all(...boundArgs).map((r) => ({ ...r })) as T[], meta: { changes: 0 } };
      }
      const info = sqlite.prepare(sql).run(...boundArgs);
      return { success: true, results: [] as T[], meta: { changes: Number(info.changes) } };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...boundArgs);
      return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
  });
  const d1 = {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async batch(stmts: Array<{ _sql: string; _args: unknown[] }>) {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const st of stmts) {
          const trimmed = st._sql.trim().toUpperCase();
          if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
            out.push({ success: true, results: sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r })), meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(st._sql).run(...st._args);
            out.push({ success: true, results: [], meta: { changes: Number(info.changes) } });
          }
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return out;
    },
  };

  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000);
  const tmpPath = path.join(os.tmpdir(), `tp-item22-worker-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let worker: {
    fetch(
      request: Request,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
    ): Promise<Response>;
  };
  try {
    const mod = (await import(pathToFileURL(tmpPath).href)) as { default: typeof worker };
    worker = mod.default;
  } finally {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
  }

  const adminKp = generateEd25519Keypair();
  const botToken = '999888:AUDIT_BOT_TOKEN_12345';
  const userPepper = 'item22-pepper-value-0000';
  const sessionSecret = 'item22-session-value-0000';
  const workerEnv: Record<string, unknown> = {
    DB: d1,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: userPepper,
    TELEPORT_SESSION_SECRET: sessionSecret,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    BOT_USERNAME: 'TelePortTestBot',
  };
  const workerCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };

  const makeSignedInitData = async (tgId: number, authDateSec: number, queryId = 'q_item22_1'): Promise<string> => {
    const userJson = JSON.stringify({ id: tgId, first_name: 'Friend', username: 'friend22' });
    const params = new URLSearchParams();
    params.set('auth_date', String(authDateSec));
    params.set('query_id', queryId);
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKeyMaterial = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const botKeyBytes = new Uint8Array(
      await webcrypto.subtle.sign('HMAC', secretKeyMaterial, new TextEncoder().encode(botToken))
    );
    const botKey = await webcrypto.subtle.importKey(
      'raw',
      botKeyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigHex = Buffer.from(
      await webcrypto.subtle.sign('HMAC', botKey, new TextEncoder().encode(pairs))
    ).toString('hex');
    params.set('hash', sigHex);
    return params.toString();
  };

  // Initialize D1 schema via Worker + set catalog_revision_id = 5 + seed unused invite_token
  await worker.fetch(
    new Request('https://teleport.example/api/user/state', {
      headers: { Authorization: 'Bearer tp1s.schema.init' },
    }),
    workerEnv,
    workerCtx
  );
  const nowMs = Date.now();
  sqlite.prepare('UPDATE system_meta SET catalog_revision_id = 5 WHERE id = 1').run();
  const inviteToken = `inv_${'a'.repeat(32)}`;
  const inviteTokenHash = Buffer.from(
    await webcrypto.subtle.digest('SHA-256', new TextEncoder().encode(inviteToken))
  ).toString('hex');
  sqlite
    .prepare(
      `INSERT INTO invite_tokens (token_hash, label, max_uses, used_count, is_revoked, expires_at, created_at)
       VALUES (?, 'Item22', 3, 0, 0, ?, ?)`
    )
    .run(inviteTokenHash, nowMs + 86_400_000, nowMs);

  // 22.1: Real Worker 09-1 /api/auth/tma-session redeems body.invite_token & returns PSK status fields
  const initDataInvite = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_invite');
  const inviteRes = await worker.fetch(
    new Request('https://teleport.example/api/auth/tma-session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '198.51.100.221' },
      body: JSON.stringify({
        initData: initDataInvite,
        device_id: 'dev_invite_probe_1',
        invite_token: inviteToken,
      }),
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(inviteRes.status, 200, '09-1 /api/auth/tma-session must redeem body.invite_token');
  const inviteJson = (await inviteRes.json()) as Record<string, unknown>;
  assert.strictEqual(inviteJson.ok, true);
  assert.strictEqual(inviteJson.device_registered, false);
  assert.strictEqual(inviteJson.device_has_reg_mac, false);
  assert.strictEqual(inviteJson.active_device_count, 0);
  assert.strictEqual(inviteJson.catalog_revision_id, 5);
  assert.strictEqual(inviteJson.needs_bootstrap, true);
  const userHash = String(inviteJson.user_hash || '');
  assert.ok(userHash.length > 10);

  // 22.1b: Repeat login with same invite_token by ALREADY-ACTIVE user must NOT burn another multi-use invite slot!
  const initDataRepeatInvite = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_invite_repeat');
  const repeatInviteRes = await worker.fetch(
    new Request('https://teleport.example/api/auth/tma-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'CF-Connecting-IP': '198.51.100.221',
        'X-Device-Id': 'dev_invite_probe_1',
      },
      body: JSON.stringify({
        initData: initDataRepeatInvite,
        invite_token: inviteToken,
      }),
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(repeatInviteRes.status, 200);
  const invRowAfterRepeat = sqlite
    .prepare('SELECT used_count FROM invite_tokens WHERE token_hash = ?')
    .get(inviteTokenHash) as { used_count: number } | undefined;
  assert.strictEqual(
    Number(invRowAfterRepeat?.used_count || 0),
    1,
    'Already-active user presenting invite_token must NOT burn additional multi-use invite slots'
  );

  // 22.2 - 22.5: Real TelePortClientKeyring wired directly to real Worker fetch
  const initDataBoot = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_boot');
  const initDataReLogin = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_relogin');
  const origFetch = globalThis.fetch;
  const origWindow = (globalThis as any).window;
  const origLocalStorage = (globalThis as any).localStorage;
  const origSessionStorage = (globalThis as any).sessionStorage;
  try {
    const lsStore = new Map<string, string>();
    const ssStore = new Map<string, string>();
    const makeStorage = (map: Map<string, string>) => ({
      getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
      setItem: (k: string, v: string) => {
        map.set(String(k), String(v));
      },
      removeItem: (k: string) => {
        map.delete(String(k));
      },
      clear: () => {
        map.clear();
      },
      key: (idx: number) => Array.from(map.keys())[idx] ?? null,
      get length() {
        return map.size;
      },
    });
    const fakeLs = makeStorage(lsStore);
    const fakeSs = makeStorage(ssStore);
    (globalThis as any).localStorage = fakeLs;
    (globalThis as any).sessionStorage = fakeSs;
    (globalThis as any).window = {
      isSecureContext: true,
      location: { origin: 'https://teleport.example', pathname: '/', hash: '', search: '' },
      localStorage: fakeLs,
      sessionStorage: fakeSs,
      Telegram: { WebApp: { initData: initDataBoot } },
      dispatchEvent: () => true,
      CustomEvent: class {
        type: string;
        detail: any;
        constructor(type: string, init?: { detail?: any }) {
          this.type = type;
          this.detail = init?.detail;
        }
      },
    };

    const calledUrls: string[] = [];
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      const fullUrl = rawUrl.startsWith('http') ? rawUrl : `https://teleport.example${rawUrl}`;
      calledUrls.push(new URL(fullUrl).pathname);
      const headers = new Headers(init?.headers || (input instanceof Request ? input.headers : undefined));
      if (!headers.has('CF-Connecting-IP')) headers.set('CF-Connecting-IP', '198.51.100.222');
      const req = new Request(fullUrl, {
        method: init?.method || (input instanceof Request ? input.method : 'GET'),
        headers,
        body: init?.body,
      });
      return worker.fetch(req, workerEnv, workerCtx);
    }) as typeof fetch;

    const { TelePortClientKeyring } = await import('../../src/crypto/teleport-keyring.js');
    const kr = new TelePortClientKeyring();
    await kr.init();

    // 22.2: Member login WITHOUT user_psk must NOT call /api/v1/auth/bootstrap-device and must NOT poison activeDeviceCountOnServer
    const firstBoot = await kr.bootstrapAndAuthenticate();
    assert.strictEqual(firstBoot.ok, true);
    assert.strictEqual(firstBoot.bootstrapped_tag0, false);
    assert.strictEqual(
      calledUrls.filter((u) => u === '/api/v1/auth/bootstrap-device').length,
      0,
      'Member without user_psk must not fire doomed/broken no-MAC bootstrap-device call'
    );
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), 0);
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), false);
    assert.strictEqual(kr.getLastBootstrapError(), null);

    // 22.3: Legacy "User ohne PSK" (device registered on server with empty reg_mac_b64u)
    const devKeys = await (kr as any).ensureDeviceKeypair();
    const devId = String(devKeys.device_id || kr.getDeviceId());
    assert.ok(devId.length > 0 && devKeys.ed25519_pub_b64u.length > 10 && devKeys.x25519_pub_b64u.length > 10);
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, reg_mac_b64u, revoked_at, last_seen_at, created_at)
         VALUES (?, ?, 'web', 'Legacy Browser', ?, ?, ?, '', '', NULL, ?, ?)`
      )
      .run(userHash, devId, devKeys.ed25519_pub_b64u, devKeys.x25519_pub_b64u, devKeys.enc_key_sig_b64u || '', nowMs, nowMs);

    await kr.refreshSelfEnvelopes({ force: true });
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), true);
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), false, '/api/v1/envelopes/self must report device_has_reg_mac=false for legacy no-PSK device');
    assert.strictEqual(kr.getDeviceOnboardingState().needsPskUpgrade, true);

    // Even if user already has a manual Live App Key locally, importing TPKEY1 must STILL auto-bind PSK without reset!
    const manualKeyBytes = new Uint8Array(32).fill(0x42);
    await kr.importManualLiveAppKey(bytesToBase64Url(manualKeyBytes), 1);
    assert.strictEqual(kr.hasLiveAppKey(), true);

    const { encodeInviteBundleTpKey1 } = await import('../../src/crypto/teleport-crypto-v2.js');
    const pskBytes = new Uint8Array(32);
    webcrypto.getRandomValues(pskBytes);
    const tpKey1 = encodeInviteBundleTpKey1({
      userPsk32: pskBytes,
      adminPubKeyB64u: adminKp.publicKeyB64u,
    });
    const invRes = await kr.importInviteBundleTpKey1(tpKey1, { autoBootstrap: true });
    assert.strictEqual(invRes.ok, true, `importInviteBundleTpKey1 must self-heal legacy no-PSK device (got ${invRes.message})`);
    assert.strictEqual(invRes.bootstrapped, true, 'importInviteBundleTpKey1 must run Tag-0 PSK binding even when device was already registered & had liveAppKey');
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    assert.strictEqual(kr.getDeviceOnboardingState().needsPskUpgrade, false);

    const upgradedRow = sqlite
      .prepare('SELECT reg_mac_b64u, wrapped_user_key_b64u FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(userHash, devId) as { reg_mac_b64u: string; wrapped_user_key_b64u: string } | undefined;
    assert.ok(upgradedRow && upgradedRow.reg_mac_b64u.length > 20, 'D1 user_devices.reg_mac_b64u must be populated automatically');
    assert.ok(upgradedRow && upgradedRow.wrapped_user_key_b64u.length > 20, 'D1 user_devices.wrapped_user_key_b64u must be populated automatically');

    await kr.refreshSelfEnvelopes({ force: true });
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true, '/api/v1/envelopes/self must report device_has_reg_mac=true after auto-upgrade');

    // 22.4: Auto-heal on next login when user_psk is already saved locally and server has empty reg_mac_b64u
    sqlite.prepare("UPDATE user_devices SET reg_mac_b64u = '' WHERE user_hash = ? AND device_id = ?").run(userHash, devId);
    const reLoginRes = await (kr as any).authenticateTmaSession(initDataReLogin, devKeys);
    assert.strictEqual(reLoginRes.ok, true);
    assert.strictEqual(reLoginRes.bootstrapped_tag0, true, 'Next login with saved user_psk must automatically heal missing server reg_mac_b64u');
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    const healedRow = sqlite
      .prepare('SELECT reg_mac_b64u FROM user_devices WHERE user_hash = ? AND device_id = ?')
      .get(userHash, devId) as { reg_mac_b64u: string } | undefined;
    assert.ok(healedRow && healedRow.reg_mac_b64u.length > 20, 'D1 reg_mac_b64u must be restored automatically on login');

    // 22.5: Removing a stale blocking old device from a newly logged-in device automatically registers the current device with its saved user_psk
    sqlite.prepare('DELETE FROM user_devices WHERE user_hash = ?').run(userHash);
    const oldBlockingEd = generateEd25519Keypair();
    const oldBlockingX = generateX25519Keypair();
    sqlite
      .prepare(
        `INSERT INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, reg_mac_b64u, revoked_at, last_seen_at, created_at)
         VALUES (?, 'old_blocking_dev_22', 'web', 'Old Browser', ?, ?, '', '', '', NULL, ?, ?)`
      )
      .run(userHash, oldBlockingEd.publicKeyB64u, oldBlockingX.publicKeyB64u, nowMs, nowMs);
    const initDataNewDev = await makeSignedInitData(777001, Math.floor(nowMs / 1000), 'q_item22_newdev_rm');
    const newDevLogin = await (kr as any).authenticateTmaSession(initDataNewDev, devKeys);
    assert.strictEqual(newDevLogin.ok, true);
    assert.strictEqual(kr.getActiveDeviceCountOnServer(), 1);
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), false);
    const remRes = await kr.removeMyDevice('old_blocking_dev_22');
    assert.strictEqual(remRes.ok, true);
    assert.ok(
      remRes.message.includes('automatisch mit deinem Einladungs-Schlüssel verknüpft'),
      `removeMyDevice must auto-bootstrap current device when last blocking device is removed (got: ${remRes.message})`
    );
    assert.strictEqual(kr.isDeviceRegisteredOnServer(), true);
    assert.strictEqual(kr.isDeviceHasRegMacOnServer(), true);
    const autoRegRow = sqlite
      .prepare('SELECT reg_mac_b64u FROM user_devices WHERE user_hash = ? AND device_id = ? AND revoked_at IS NULL')
      .get(userHash, devId) as { reg_mac_b64u: string } | undefined;
    assert.ok(autoRegRow && autoRegRow.reg_mac_b64u.length > 20, 'Current device must be auto-registered in D1 right after removing blocking old device');
  } finally {
    globalThis.fetch = origFetch;
    (globalThis as any).window = origWindow;
    (globalThis as any).localStorage = origLocalStorage;
    (globalThis as any).sessionStorage = origSessionStorage;
  }

  // 22.6: Static UI, TMA->WebSession fallback, logout cleanup & Android TPKEY1 parity regression guards
  const mod08c1 = readWorkerModuleGroup('08c-1');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c4 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
  const mod08j3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08j-3-tma-js-admin-history-tools.js'), 'utf8');
  const androidAuth = fs.readFileSync(
    path.join(process.cwd(), 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'TeleportAuthClient.kt'),
    'utf8'
  );
  assert.ok(
    mod08c1.includes('ctx.needsPskUpgrade && !ctx.hasLiveAppKey') &&
      mod08c1.includes('!ctx.needsPskUpgrade') &&
      mod08c1.includes('★ VIP-Zugangscode oder Einladungslink eingeben') &&
      mod08c1.includes('Mit gespeichertem Einladungs-Schlüssel jetzt verknüpfen'),
    '08c-1 must unblock legacy no-PSK devices from the waiting deadlock and present unified Option 2 VIP invite binding'
  );
  assert.ok(
    mod08c2.includes('if ((!v1Res || (!v1Res.ok && !v1Res.bootstrap_error_code)) && sessionToken && typeof window.TelePortKeyring.authenticateWebSession === "function")'),
    '08c-2 loginWithTelegramMiniAppClient must fall back to authenticateWebSession(sessionToken) if initData is replayed/expired without duplicating deterministic bootstrap_error_code failures'
  );
  assert.ok(
    mod08c4.includes('localStorage.removeItem("tp_v1_pending_invite_bootstrap")'),
    '08c-4 logoutWebSession must clear tp_v1_pending_invite_bootstrap'
  );
  assert.ok(
    mod08j3.includes('async function handleLiveInviteUrlHashClient()') &&
      mod08j3.includes('window.addEventListener("hashchange"') &&
      mod08j3.includes('window.TelePortKeyring.authenticateWebSession(sessionToken)'),
    '08j-3 must handle live same-tab #tp_invite= hashchange events and pass sessionToken to authenticateWebSession after /auth/init'
  );
  assert.ok(
    !androidAuth.includes('if (!existingUserHash.isNullOrBlank() && hasSession && !keystoreVault.hasAnyLiveAppKey() && !effectiveOrigin.isNullOrBlank())') &&
      androidAuth.includes('if (!existingUserHash.isNullOrBlank() && hasSession && !effectiveOrigin.isNullOrBlank())'),
    'Android TeleportAuthClient.importInviteBundleAndBootstrap must not skip PSK binding when hasAnyLiveAppKey() is true'
  );

  console.log('✓ Item 22: Automatic PSK Binding, 09-1 Invite Redemption, Multi-Use Preservation & Legacy No-PSK Self-Heal verified');
}


export async function testItem23CatalogKeyVipAutomaticGrantAndRevocation(): Promise<void> {
  const { DatabaseSync } = await import('node:sqlite');
  const { webcrypto } = await import('node:crypto');
  const { generateEd25519Keypair, signCanonicalAdminRequest, bytesToBase64Url, utf8ToBytes } = await import(
    '../../src/crypto/teleport-crypto.js'
  );

  const sqlite = new DatabaseSync(':memory:');
  const makeStmt = (sql: string, boundArgs: any[] = []) => ({
    _sql: sql,
    _args: boundArgs,
    bind(...args: any[]) {
      return makeStmt(sql, args);
    },
    async first<T = Record<string, unknown>>(): Promise<T | null> {
      const row = sqlite.prepare(sql).get(...boundArgs) as T | undefined;
      return row ? ({ ...row } as T) : null;
    },
    async all<T = Record<string, unknown>>(): Promise<{ results: T[]; success: boolean; meta: { changes: number } }> {
      const rows = sqlite.prepare(sql).all(...boundArgs) as T[];
      return { results: rows.map((r) => ({ ...r })), success: true, meta: { changes: 0 } };
    },
    async run() {
      const info = sqlite.prepare(sql).run(...boundArgs);
      return { success: true, results: [], meta: { changes: Number(info.changes), last_row_id: Number(info.lastInsertRowid) } };
    },
  });
  const d1 = {
    prepare(sql: string) {
      return makeStmt(sql, []);
    },
    async exec(sql: string) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
    async batch(stmts: Array<{ _sql: string; _args: any[] }>) {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      sqlite.exec('BEGIN IMMEDIATE');
      try {
        for (const st of stmts) {
          const trimmed = st._sql.trim().toUpperCase();
          if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA') || trimmed.includes('RETURNING')) {
            out.push({ success: true, results: sqlite.prepare(st._sql).all(...st._args).map((r) => ({ ...r })), meta: { changes: 0 } });
          } else {
            const info = sqlite.prepare(st._sql).run(...st._args);
            out.push({ success: true, results: [], meta: { changes: Number(info.changes) } });
          }
        }
        sqlite.exec('COMMIT');
      } catch (err) {
        try {
          sqlite.exec('ROLLBACK');
        } catch {}
        throw err;
      }
      return out;
    },
  };

  const assembled = assembleWorkerFromModules();
  assert.ok(typeof assembled === 'string' && assembled.length > 10000);
  const tmpPath = path.join(os.tmpdir(), `tp-item23-worker-${process.pid}-${Date.now()}.mjs`);
  fs.writeFileSync(tmpPath, assembled, 'utf8');
  let worker: {
    fetch(
      request: Request,
      env: Record<string, unknown>,
      ctx: { waitUntil(p: Promise<unknown>): void; passThroughOnException(): void }
    ): Promise<Response>;
  };
  try {
    const mod = (await import(pathToFileURL(tmpPath).href)) as { default: typeof worker };
    worker = mod.default;
  } finally {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
  }

  const adminKp = generateEd25519Keypair();
  const botToken = '999777:ITEM23_BOT_TOKEN_0000';
  const userPepper = 'item23-pepper-value-0000';
  const sessionSecret = 'item23-session-value-0000';
  const healthSecret = 'item23-health-value-0000';
  const workerEnv: Record<string, unknown> = {
    DB: d1,
    BOT_TOKEN: botToken,
    USER_ID_PEPPER: userPepper,
    TELEPORT_SESSION_SECRET: sessionSecret,
    ADMIN_ED25519_PUBLIC_KEY: adminKp.publicKeyB64u,
    BOT_USERNAME: 'TelePortTestBot',
    HEALTH_SECRET: healthSecret,
    TMDB_API_KEY: 'item23-tmdb-dummy',
  };
  const workerCtx = { waitUntil(_p: Promise<unknown>) {}, passThroughOnException() {} };

  const computeUserHash = async (tgId: number): Promise<string> => {
    const key = await webcrypto.subtle.importKey('raw', utf8ToBytes(userPepper), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const sig = new Uint8Array(await webcrypto.subtle.sign('HMAC', key, utf8ToBytes(String(tgId))));
    return bytesToBase64Url(sig);
  };

  const makeSignedInitData = async (tgId: number, username: string, queryId: string): Promise<string> => {
    const userJson = JSON.stringify({ id: tgId, first_name: username, username });
    const params = new URLSearchParams();
    params.set('auth_date', String(Math.floor(Date.now() / 1000)));
    params.set('query_id', queryId);
    params.set('user', userJson);
    const pairs = Array.from(params.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join('\n');
    const secretKeyMaterial = await webcrypto.subtle.importKey(
      'raw',
      new TextEncoder().encode('WebAppData'),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const botKeyBytes = new Uint8Array(
      await webcrypto.subtle.sign('HMAC', secretKeyMaterial, new TextEncoder().encode(botToken))
    );
    const botKey = await webcrypto.subtle.importKey(
      'raw',
      botKeyBytes,
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign']
    );
    const sigHex = Buffer.from(
      await webcrypto.subtle.sign('HMAC', botKey, new TextEncoder().encode(pairs))
    ).toString('hex');
    params.set('hash', sigHex);
    return params.toString();
  };

  // Initialize legacy + V1 D1 schemas
  const healthRes = await worker.fetch(
    new Request('https://teleport.example/health', {
      headers: { 'X-Health-Secret': healthSecret, 'CF-Connecting-IP': '198.51.100.231' },
    }),
    workerEnv,
    workerCtx
  );
  assert.strictEqual(healthRes.status, 200);

  // Trigger legacy schema init via /api/tma/auth/me (returns 401 after checking / initializing)
  const nowMs = Date.now();
  const keyUserId = 888001;
  const plainUserId = 888002;
  const keyUserHash = await computeUserHash(keyUserId);
  const plainUserHash = await computeUserHash(plainUserId);

  // Seed V1 catalog-key user: allowed_users(active) + active key_envelopes, legacy users.is_vip = 0
  sqlite
    .prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
    .run(keyUserHash, nowMs, nowMs);
  sqlite
    .prepare(
      `INSERT INTO key_envelopes (user_hash, key_version, wrapped_app_key_b64u, status, created_at)
       VALUES (?, 1, 'd3JhcHBlZF9hcHBfa2V5X2R1bW15', 'active', ?)`
    )
    .run(keyUserHash, nowMs);

  // Seed plain user: allowed_users(active) WITHOUT any key_envelopes and users.is_vip = 0
  sqlite
    .prepare(`INSERT INTO allowed_users (user_hash, role, status, created_at, updated_at) VALUES (?, 'member', 'active', ?, ?)`)
    .run(plainUserHash, nowMs, nowMs);

  // Seed legacy movie_files + V1 storage_channels + slabs (active & inactive)
  const origFetch = globalThis.fetch;
  const tgApiCalls: Array<{ url: string; body: Record<string, unknown> | null }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (rawUrl.startsWith('https://api.telegram.org/')) {
      let parsed: Record<string, unknown> | null = null;
      try {
        if (typeof init?.body === 'string') parsed = JSON.parse(init.body);
      } catch {}
      tgApiCalls.push({ url: rawUrl, body: parsed });
      return new Response(JSON.stringify({ ok: true, result: { message_id: 9001 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ ok: false }), { status: 404, headers: { 'Content-Type': 'application/json' } });
  }) as typeof fetch;

  try {
    const tmaHeaders = (ip: string, token?: string): Record<string, string> => ({
      'Content-Type': 'application/json',
      'User-Agent': 'Mozilla/5.0 TelePortTest/1.0',
      'CF-Connecting-IP': ip,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    });

    // 23.1: /api/tma/auth/init elevates V1 catalog-key holder to isVip=true automatically (even when users.is_vip = 0)
    const initDataKeyUser = await makeSignedInitData(keyUserId, 'catalog_holder', 'q_item23_key');
    const authInitKeyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/init', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232'),
        body: JSON.stringify({ initData: initDataKeyUser }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authInitKeyRes.status, 200);
    const authInitKeyJson = (await authInitKeyRes.json()) as { ok: boolean; sessionToken: string; user: { isVip: boolean; isAdmin: boolean } };
    assert.strictEqual(authInitKeyJson.ok, true);
    assert.strictEqual(authInitKeyJson.user.isVip, true, 'V1 catalog-key holder must be recognized as VIP on /api/tma/auth/init');
    assert.strictEqual(authInitKeyJson.user.isAdmin, false);
    const keyUserToken = authInitKeyJson.sessionToken;
    assert.ok(keyUserToken && keyUserToken.length > 20);

    // Ensure legacy D1 users.is_vip was NOT mutated to 1
    const legacyRowBefore = sqlite
      .prepare('SELECT is_vip FROM users WHERE telegram_id = ?')
      .get(String(keyUserId)) as { is_vip: number } | undefined;
    assert.strictEqual(Number(legacyRowBefore?.is_vip || 0), 0, 'users.is_vip must remain 0 in D1 so revocation takes effect immediately');

    // 23.2: /api/tma/auth/me with Bearer token also returns isVip=true
    const authMeKeyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/me', {
        headers: tmaHeaders('198.51.100.232', keyUserToken),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authMeKeyRes.status, 200);
    const authMeKeyJson = (await authMeKeyRes.json()) as { ok: boolean; user: { isVip: boolean } };
    assert.strictEqual(authMeKeyJson.user.isVip, true, 'V1 catalog-key holder must be recognized as VIP on /api/tma/auth/me');

    // Seed legacy movie_files + V1 storage_channels + slabs now that legacy schema is guaranteed initialized
    sqlite
      .prepare(
        `INSERT INTO movie_files (movie_id, telegram_file_id, telegram_unique_id, quality, file_size, raw_filename, updated_at)
         VALUES (603, 'tg_export_-1001112223334_42', 'u_603_42', '1080p', 1234567, 'Matrix.mkv', ?)`
      )
      .run(nowMs);
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667778', 'storage', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
      )
      .run(nowMs);
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667779', 'storage', 'eu-central', 1, 2, 0, 'healthy', 0, ?)`
      )
      .run(nowMs);
    sqlite.exec(`
      CREATE TABLE IF NOT EXISTS slabs (
        slab_id TEXT PRIMARY KEY,
        role TEXT NOT NULL DEFAULT 'data',
        channel_id TEXT NOT NULL,
        bot_api_message_id INTEGER NOT NULL,
        tdlib_message_id INTEGER NOT NULL,
        byte_size INTEGER NOT NULL,
        slab_root_hex TEXT NOT NULL,
        key_version INTEGER NOT NULL,
        active_slots INTEGER NOT NULL DEFAULT 0,
        stripe_id TEXT NOT NULL DEFAULT '',
        stripe_pos INTEGER NOT NULL DEFAULT 0,
        updated_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    sqlite
      .prepare(
        `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES ('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa88', 'data', '-1005556667778', 88, 92274688, 201334784, '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef', 1, 1, '', 0, ?, ?)`
      )
      .run(nowMs, nowMs);
    sqlite
      .prepare(
        `INSERT INTO slabs (slab_id, role, channel_id, bot_api_message_id, tdlib_message_id, byte_size, slab_root_hex, key_version, active_slots, stripe_id, stripe_pos, updated_at, created_at)
         VALUES ('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbb99', 'data', '-1005556667779', 99, 103809024, 201334784, 'fedcba9876543210fedcba9876543210fedcba9876543210fedcba9876543210', 1, 1, '', 0, ?, ?)`
      )
      .run(nowMs, nowMs);

    // 23.3: Catalog-key VIP user can play legacy indexed movie_files via /api/tma/stream
    const streamLegacyRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(keyUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamLegacyRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream for movie_files');
    const streamLegacyJson = (await streamLegacyRes.json()) as { ok: boolean };
    assert.strictEqual(streamLegacyJson.ok, true);

    // 23.4: Catalog-key VIP user can play V1 Passthrough slabs source via /api/tma/stream & /api/tma/stream-batch
    const streamSlabRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667778_88', chatId: String(keyUserId), title: 'V1 Passthrough' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamSlabRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream for active V1 slabs source');
    const streamSlabJson = (await streamSlabRes.json()) as { ok: boolean };
    assert.strictEqual(streamSlabJson.ok, true);

    const streamBatchRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream-batch', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({
          chatId: String(keyUserId),
          items: [{ fileId: 'tg_export_-1005556667778_88', caption: 'V1 Passthrough Batch' }],
        }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamBatchRes.status, 200, 'Catalog-key VIP user must succeed on /api/tma/stream-batch for active V1 slabs source');
    const streamBatchJson = (await streamBatchRes.json()) as { ok: boolean; sentCount?: number; queuedCount?: number };
    assert.strictEqual(streamBatchJson.ok, true);
    assert.strictEqual(
      Number(streamBatchJson.sentCount || 0) + Number(streamBatchJson.queuedCount || 0),
      1,
      'V1 Passthrough batch item must be either sent immediately or accepted into anti-spam queue'
    );

    // 23.4b: Zero-Knowledge catalog.ndjson sources (not in movie_files/episode_files/slabs/active_stream_chunks)
    //        MUST succeed for non-admin VIP users when the channel is an active storage channel (D1 storage_channels or env.STORAGE_CHANNEL_IDS).
    const zkStreamRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667778_12345', chatId: String(keyUserId), title: 'ZK Catalog Movie' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(zkStreamRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream for ZK catalog.ndjson source on active storage_channels');
    const zkStreamJson = (await zkStreamRes.json()) as { ok: boolean };
    assert.strictEqual(zkStreamJson.ok, true);

    const zkBatchRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream-batch', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({
          chatId: String(keyUserId),
          items: [{ fileId: 'tg_export_-1005556667778_12346', caption: 'ZK Catalog Batch' }],
        }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(zkBatchRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream-batch for ZK catalog.ndjson source on active storage_channels');
    const zkBatchJson = (await zkBatchRes.json()) as { ok: boolean; sentCount?: number; queuedCount?: number };
    assert.strictEqual(zkBatchJson.ok, true);
    assert.strictEqual(
      Number(zkBatchJson.sentCount || 0) + Number(zkBatchJson.queuedCount || 0),
      1,
      'ZK catalog.ndjson batch item must be sent or queued'
    );

    const zkEnvAllowlistRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1007778889991_54321', chatId: String(keyUserId), title: 'ZK Env Allowlist Movie' }),
      }),
      { ...workerEnv, STORAGE_CHANNEL_IDS: '-1007778889991' },
      workerCtx
    );
    assert.strictEqual(zkEnvAllowlistRes.status, 200, 'Non-admin VIP must succeed on /api/tma/stream for ZK source in env.STORAGE_CHANNEL_IDS');

    // Non-storage channel (e.g. airlock) MUST still be blocked with 403 even if active or listed in STORAGE_CHANNEL_IDS
    sqlite
      .prepare(
        `INSERT INTO storage_channels (channel_id, role, zone, account_slot, dc_id, is_active, health_status, fail_count, created_at)
         VALUES ('-1005556667780', 'airlock', 'eu-central', 1, 2, 1, 'healthy', 0, ?)`
      )
      .run(nowMs);
    const airlockChRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667780_10', chatId: String(keyUserId), title: 'Airlock Channel' }),
      }),
      { ...workerEnv, STORAGE_CHANNEL_IDS: '-1005556667780' },
      workerCtx
    );
    assert.strictEqual(airlockChRes.status, 403, 'Non-storage (airlock) channel must be blocked with 403 FORBIDDEN_STREAM_SOURCE');
    const airlockChJson = (await airlockChRes.json()) as { code?: string };
    assert.strictEqual(airlockChJson.code, 'FORBIDDEN_STREAM_SOURCE');

    // 23.4c: Opaque HMAC zk_source_allowlist emitted by bulk import + case-insensitive TG_EXPORT_ parity block + non-admin subtitles block + fail-closed D1 503
    {
      const tmpBulkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-zk-allow-'));
      try {
        const ndjsonPath = path.join(tmpBulkDir, 'catalog.ndjson');
        const outDir = path.join(tmpBulkDir, 'sql-out');
        const appKeyBytes = webcrypto.getRandomValues(new Uint8Array(32));
        fs.writeFileSync(
          ndjsonPath,
          JSON.stringify({
            tmdb_id: 99001,
            media_id: 'm_99001',
            media_type: 'movie',
            title: 'ZK Secret Movie',
            sources: [
              { file_id: 'tg_export_-1005556667778_12345', role: 'data' },
              { file_id: 'tg_export_-1005556667778_55555', role: 'parity' },
            ],
          }) + '\n',
          'utf8'
        );
        const bulkRes = await runBulkCatalogImport({
          inputPath: ndjsonPath,
          format: 'ndjson',
          outDir,
          keyVersion: 1,
          startRevision: 1,
          dryRun: false,
          mapInvalidIds: false,
          maxRowsPerChunk: 500,
          maxChunkBytes: 5 * 1024 * 1024,
          appKeyBytes,
          userIdPepper: userPepper,
          nowMs,
        });
        const generatedSql = bulkRes.manifest.chunks
          .map((c) => fs.readFileSync(path.join(outDir, c.file), 'utf8'))
          .join('\n');
        const allowLines = generatedSql
          .split('\n')
          .filter((ln) => ln.includes('zk_source_allowlist'));
        assert.ok(allowLines.length >= 2, 'Bulk import with userIdPepper must emit zk_source_allowlist statements');
        const expectedHash = computeZkSourceAllowlistHash(userPepper, 'tg_export_-1005556667778_12345');
        const parityHash = computeZkSourceAllowlistHash(userPepper, 'tg_export_-1005556667778_55555');
        assert.ok(generatedSql.includes(expectedHash), 'Bulk import SQL must contain opaque HMAC hash for data source');
        assert.ok(!generatedSql.includes(parityHash), 'Bulk import SQL must NOT include parity slab in zk_source_allowlist');
        assert.ok(
          !allowLines.some((ln) => ln.includes('12345') || ln.includes('ZK Secret Movie')),
          'zk_source_allowlist SQL must remain zero-knowledge (no plaintext message_id or title)'
        );

        // Apply only the zk_source_allowlist statements to our in-memory SQLite D1
        for (const ln of allowLines) sqlite.exec(ln);

        // Exact hashed source succeeds (even with uppercase TG_EXPORT_)
        const zkHashedStreamRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.232', keyUserToken),
            body: JSON.stringify({ fileId: 'TG_EXPORT_-1005556667778_12345', chatId: String(keyUserId), title: 'ZK Hashed OK' }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(zkHashedStreamRes.status, 200, 'Hashed ZK catalog source must succeed (case-insensitive TG_EXPORT_)');

        // Arbitrary unhashed msgId on the SAME active storage channel MUST now be blocked with 403
        const zkUnhashedStreamRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.232', keyUserToken),
            body: JSON.stringify({ fileId: 'TG_EXPORT_-1005556667778_99999', chatId: String(keyUserId), title: 'ZK Arbitrary Blocked' }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(zkUnhashedStreamRes.status, 403, 'Arbitrary unhashed msgId in zk_source_allowlist channel must return 403');
        assert.strictEqual(((await zkUnhashedStreamRes.json()) as { code?: string }).code, 'FORBIDDEN_STREAM_SOURCE');

        const zkUnhashedBatchRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream-batch', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.232', keyUserToken),
            body: JSON.stringify({
              chatId: String(keyUserId),
              items: [{ fileId: 'TG_EXPORT_-1005556667778_55555', caption: 'Parity Batch Blocked' }],
            }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(zkUnhashedBatchRes.status, 403, 'Uppercase TG_EXPORT_ parity/unhashed batch item must return 403');
        assert.strictEqual(((await zkUnhashedBatchRes.json()) as { code?: string }).code, 'FORBIDDEN_STREAM_SOURCE');

        // Non-admin body.subtitles[].file_id must be ignored on main bot (dedicated VIP user to avoid single-chat pacing)
        const subVipUserId = 888009;
        const subVipUserHash = await computeUserHash(subVipUserId);
        sqlite
          .prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)`)
          .run(subVipUserHash, nowMs, nowMs);
        const subVipInitData = await makeSignedInitData(subVipUserId, 'sub_vip_user', 'q_item23_sub');
        const subVipAuthRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/auth/init', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.235'),
            body: JSON.stringify({ initData: subVipInitData }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(subVipAuthRes.status, 200);
        const subVipToken = ((await subVipAuthRes.json()) as { sessionToken: string }).sessionToken;
        const tgBeforeSub = tgApiCalls.length;
        const subInjectRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.235', subVipToken),
            body: JSON.stringify({
              fileId: 'tg_export_-1005556667778_12345',
              chatId: String(subVipUserId),
              title: 'Sub Inject Check',
              subtitleOnly: true,
              subtitles: [{ file_id: 'tg_export_-1009999999999_42', file_name: 'injected.srt' }],
            }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(subInjectRes.status, 404, 'Untrusted body.subtitles must be ignored on main bot (subtitleOnly -> 404)');
        assert.strictEqual(
          tgApiCalls.slice(tgBeforeSub).some((c) => JSON.stringify(c.body || {}).includes('-1009999999999')),
          false,
          'Untrusted body.subtitles[].file_id must never reach Telegram API'
        );

        // Fail-closed 503 when DB is null (even if VIP flag is cached from legacy users.is_vip=1 / signed Bearer token)
        const noDbVipUserId = 888010;
        const noDbVipUserHash = await computeUserHash(noDbVipUserId);
        sqlite
          .prepare(`INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'member', 'active', 1, ?, ?)`)
          .run(noDbVipUserHash, nowMs, nowMs);
        sqlite
          .prepare(`INSERT OR REPLACE INTO users (telegram_id, tg_username, first_name, is_admin, is_vip, created_at, last_seen_at) VALUES (?, 'nodb_vip', 'NoDbVip', 0, 1, ?, ?)`)
          .run(String(noDbVipUserId), nowMs, nowMs);
        const noDbVipInit = await makeSignedInitData(noDbVipUserId, 'nodb_vip', 'q_item23_nodb');
        const noDbAuthRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/auth/init', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.236'),
            body: JSON.stringify({ initData: noDbVipInit }),
          }),
          workerEnv,
          workerCtx
        );
        assert.strictEqual(noDbAuthRes.status, 200);
        const noDbVipToken = ((await noDbAuthRes.json()) as { sessionToken: string }).sessionToken;

        const noDbEnv = { ...workerEnv, DB: null, MOVIE_DB: null };
        const noDbStreamRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.236', noDbVipToken),
            body: JSON.stringify({ fileId: 'tg_export_-1005556667778_12345', chatId: String(noDbVipUserId), title: 'NoDB' }),
          }),
          noDbEnv,
          workerCtx
        );
        assert.strictEqual(noDbStreamRes.status, 503, 'Missing D1 must fail closed with 503 on /api/tma/stream');
        assert.strictEqual(((await noDbStreamRes.json()) as { code?: string }).code, 'D1_UNAVAILABLE');

        const noDbBatchRes = await worker.fetch(
          new Request('https://teleport.example/api/tma/stream-batch', {
            method: 'POST',
            headers: tmaHeaders('198.51.100.236', noDbVipToken),
            body: JSON.stringify({
              chatId: String(noDbVipUserId),
              items: [{ fileId: 'tg_export_-1005556667778_12345', caption: 'NoDB Batch' }],
            }),
          }),
          noDbEnv,
          workerCtx
        );
        assert.strictEqual(noDbBatchRes.status, 503, 'Missing D1 must fail closed with 503 on /api/tma/stream-batch');
        assert.strictEqual(((await noDbBatchRes.json()) as { code?: string }).code, 'D1_UNAVAILABLE');
      } finally {
        fs.rmSync(tmpBulkDir, { recursive: true, force: true });
      }
    }

    // 23.5: Negative oracle guard — unindexed source & inactive storage_channel STILL return 403 FORBIDDEN_STREAM_SOURCE
    const unindexedRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1009999999999_77', chatId: String(keyUserId), title: 'Unindexed' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(unindexedRes.status, 403, 'Unindexed tg_export source must still be blocked with 403');
    const unindexedJson = (await unindexedRes.json()) as { code?: string };
    assert.strictEqual(unindexedJson.code, 'FORBIDDEN_STREAM_SOURCE');

    const inactiveChRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1005556667779_99', chatId: String(keyUserId), title: 'Inactive Storage' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(inactiveChRes.status, 403, 'Slab on inactive storage channel must be blocked with 403');
    const inactiveChJson = (await inactiveChRes.json()) as { code?: string };
    assert.strictEqual(inactiveChJson.code, 'FORBIDDEN_STREAM_SOURCE');

    // 23.6: Negative test — active user WITHOUT users.is_vip AND WITHOUT key_envelopes stays non-VIP and gets 403
    const initDataPlainUser = await makeSignedInitData(plainUserId, 'no_key_user', 'q_item23_plain');
    const authInitPlainRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/init', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.233'),
        body: JSON.stringify({ initData: initDataPlainUser }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authInitPlainRes.status, 200);
    const authInitPlainJson = (await authInitPlainRes.json()) as { ok: boolean; sessionToken: string; user: { isVip: boolean } };
    assert.strictEqual(authInitPlainJson.user.isVip, false, 'User without catalog key and without legacy VIP must remain isVip=false');

    const streamPlainRes = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.233', authInitPlainJson.sessionToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(plainUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamPlainRes.status, 403, 'Non-VIP user without catalog key must still get 403 on /api/tma/stream');

    // 23.7: Immediate revocation via signed /api/v1/admin/users revokes VIP instantaneously (WeakMap cache invalidated)
    const revokeBody = JSON.stringify({ user_hash: keyUserHash, role: 'member', status: 'revoked' });
    const signedRevoke = await signCanonicalAdminRequest(adminKp.privateKeyBytes, {
      method: 'POST',
      pathnameWithSearch: '/api/v1/admin/users',
      rawBody: revokeBody,
    });
    const revokeRes = await worker.fetch(
      new Request('https://teleport.example/api/v1/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 TelePortTest/1.0',
          'CF-Connecting-IP': '198.51.100.234',
          'X-Admin-Timestamp': String(signedRevoke.timestamp),
          'X-Admin-Nonce': signedRevoke.nonce,
          'X-Admin-Signature': signedRevoke.signatureB64u,
        },
        body: revokeBody,
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(revokeRes.status, 200, 'Admin revocation of V1 user must succeed');

    const authMeAfterRevoke = await worker.fetch(
      new Request('https://teleport.example/api/tma/auth/me', {
        headers: tmaHeaders('198.51.100.232', keyUserToken),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(authMeAfterRevoke.status, 200);
    const authMeAfterRevokeJson = (await authMeAfterRevoke.json()) as { user: { isVip: boolean } };
    assert.strictEqual(authMeAfterRevokeJson.user.isVip, false, 'Revoked V1 user must lose VIP status immediately on /api/tma/auth/me');

    const streamAfterRevoke = await worker.fetch(
      new Request('https://teleport.example/api/tma/stream', {
        method: 'POST',
        headers: tmaHeaders('198.51.100.232', keyUserToken),
        body: JSON.stringify({ fileId: 'tg_export_-1001112223334_42', chatId: String(keyUserId), title: 'Matrix' }),
      }),
      workerEnv,
      workerCtx
    );
    assert.strictEqual(streamAfterRevoke.status, 403, 'Revoked V1 user must be blocked with 403 on /api/tma/stream immediately');
  } finally {
    globalThis.fetch = origFetch;
  }

  // 23.8: Static guards for WeakMap cache and frontend VIP recognition
  const mod08a1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08a-1-tma-auth-shell-base.js'), 'utf8');
  const mod08c1 = readWorkerModuleGroup('08c-1');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c4 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-4-tma-js-account-2fa-pairing.js'), 'utf8');
  const mod08f1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08f-1-tma-js-detail-stage-episodes.js'), 'utf8');

  assert.ok(
    mod08a1.includes('const tpV1CatalogKeyVipCache = new WeakMap();') &&
      mod08a1.includes('async function applyCatalogKeyVipToUserProfile('),
    '08a-1 must cache catalog-key VIP checks per rawDb in a WeakMap and apply them via applyCatalogKeyVipToUserProfile'
  );
  assert.ok(
    mod08c4.includes('function hasCatalogKeyVipClient()') &&
      mod08c4.includes('if (hasCatalogKeyVipClient()) {\n          return true;\n        }'),
    '08c-4 must recognize catalog-key holders in both isCurrentUserVip and canDisplayVipGreenDotClient'
  );
  assert.ok(
    mod08c1.includes('const isVipBadge = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));') &&
      mod08c2.includes('const isVipEff = Boolean(u.isVip || (typeof isCurrentUserVip === "function" && isCurrentUserVip()));') &&
      mod08f1.includes('!(typeof isCurrentUserVip === "function" && isCurrentUserVip())'),
    'Frontend badges, sidebar, and anti-spam polling must honor isCurrentUserVip() for catalog-key holders'
  );

  console.log('✓ Item 23: Automatic Catalog-Key VIP Recognition, Slabs Passthrough Whitelist & Instant Revocation verified');
}


export async function testItem24K3OnboardingR2TurboAndRecoveryHardening(): Promise<void> {
  const keyringMod = await import('../../src/crypto/teleport-keyring');
  const cryptoV2Mod = await import('../../src/crypto/teleport-crypto-v2');

  // 24.1: Disposable In-App Browser Detector
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 WhatsApp/2.24.7',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'WhatsApp WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36 [FBAN/FBIOS;FBAV/455.0]',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'Facebook WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 324.0',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    true,
    'Instagram WebView must be detected as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Mobile Safari/537.36 WhatsApp/2.24',
      { hasTelegramWebApp: true, hasNativeBridge: false }
    ).isDisposableInApp,
    false,
    'Telegram Mini-App must never be blocked as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Linux; Android 14; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/123.0.0.0 Mobile Safari/537.36',
      { hasTelegramWebApp: false, hasNativeBridge: true }
    ).isDisposableInApp,
    false,
    'Android APK native WebView must never be blocked as disposable in-app browser'
  );
  assert.strictEqual(
    keyringMod.detectDisposableInAppBrowser(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      { hasTelegramWebApp: false, hasNativeBridge: false }
    ).isDisposableInApp,
    false,
    'Standard Chrome must not be flagged as disposable in-app browser'
  );

  // 24.2: Magic Link (#inv= / #card=) & Crockford Access Code Formatting
  const parsedInv = keyringMod.parseMagicLinkFragment('#inv=inv_AbCd1234.o1il-2345-6789-abcd');
  assert.ok(parsedInv && parsedInv.kind === 'welcome', 'parseMagicLinkFragment must parse #inv=<id>.<code16>');
  assert.strictEqual(parsedInv.id, 'inv_AbCd1234');
  assert.strictEqual(parsedInv.secretOrCode, '011123456789ABCD', 'Invite code must apply Crockford typo normalization (O->0, I/L->1)');

  const cardSecretB64u = cryptoV2Mod.bytesToBase64Url(new Uint8Array(32).fill(0x5a));
  const parsedCard = keyringMod.parseMagicLinkFragment(`#card=card_98765432.${cardSecretB64u}`);
  assert.ok(parsedCard && parsedCard.kind === 'club_card', 'parseMagicLinkFragment must parse #card=<id>.<secret>');
  assert.strictEqual(parsedCard.id, 'card_98765432');

  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('o1il23456789abcd'),
    '0111-2345-6789-ABCD',
    'formatAccessCodeInputValue must format 16-char access codes as XXXX-XXXX-XXXX-XXXX'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('TPKEY1:eyJ2IjoxfQ'),
    'TPKEY1:eyJ2IjoxfQ',
    'formatAccessCodeInputValue must silently preserve legacy TPKEY1 strings'
  );

  // 24.2b: Unified Key Import (non-destructive formatting, multiline TPKEY1/TPR1, Base64/Hex Live-App-Key, chat-wrapped links)
  const rawKeyBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) rawKeyBytes[i] = (i * 13 + 7) & 0xff;
  const rawKeyB64u = cryptoV2Mod.bytesToBase64Url(rawKeyBytes);
  const rawKeyStdB64 = rawKeyB64u.replace(/-/g, '+').replace(/_/g, '/') + '=';
  const rawKeyHex = Array.from(rawKeyBytes).map((b) => b.toString(16).padStart(2, '0')).join('');

  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue(rawKeyB64u),
    rawKeyB64u,
    'formatAccessCodeInputValue must NOT corrupt or truncate 43-char Base64URL Live-App-Keys'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue(rawKeyHex),
    rawKeyHex,
    'formatAccessCodeInputValue must NOT corrupt or truncate 64-char Hex Live-App-Keys'
  );
  assert.strictEqual(
    keyringMod.formatAccessCodeInputValue('TPR1-AgAAAtestRecoveryCodePayload1234567890abcdefghijklmno'),
    'TPR1-AgAAAtestRecoveryCodePayload1234567890abcdefghijklmno',
    'formatAccessCodeInputValue must preserve TPR1 recovery backup codes untouched'
  );

  const clsB64u = keyringMod.classifyKeyImportInput(rawKeyB64u);
  assert.strictEqual(clsB64u.kind, 'live_app_key', 'classifyKeyImportInput must detect 43-char Base64URL Live-App-Key');
  const clsStdB64 = keyringMod.classifyKeyImportInput(`v2:${rawKeyStdB64}`);
  assert.strictEqual(clsStdB64.kind, 'live_app_key', 'classifyKeyImportInput must detect v2: standard Base64 Live-App-Key');
  assert.strictEqual(clsStdB64.keyVersionHint, 2, 'classifyKeyImportInput must extract vN key version hint');
  const clsHex = keyringMod.classifyKeyImportInput(`0x${rawKeyHex.slice(0, 32)}\n${rawKeyHex.slice(32)}`);
  assert.strictEqual(clsHex.kind, 'live_app_key', 'classifyKeyImportInput must detect 0x multiline Hex Live-App-Key');
  assert.strictEqual(clsHex.normalizedValue, rawKeyB64u, 'Hex Live-App-Key must normalize to canonical Base64URL');

  const clsChatMagic = keyringMod.classifyKeyImportInput(
    'Hallo! Hier dein Zugang: https://teleport.example/#inv=inv_AbCd1234.o1il-2345-6789-abcd Viel Spaß!'
  );
  assert.strictEqual(clsChatMagic.kind, 'welcome_link', 'classifyKeyImportInput must extract #inv= magic link from chat message');
  assert.strictEqual(clsChatMagic.inviteId, 'inv_AbCd1234');
  assert.strictEqual(clsChatMagic.code16, '011123456789ABCD');

  // Multiline TPKEY1 decoding (must not truncate at embedded newline/space)
  const sampleAdminPubB64u = cryptoV2Mod.bytesToBase64Url(
    cryptoV2Mod.deriveEd25519PublicKeyRaw(new Uint8Array(32).fill(0x22))
  );
  const sampleTpKey1 = cryptoV2Mod.encodeInviteBundleTpKey1({
    userPsk32: rawKeyBytes,
    adminPubKeyB64u: sampleAdminPubB64u,
  });
  const wrappedTpKey1 = `Hier dein Code:\n${sampleTpKey1.slice(0, 28)}\n  ${sampleTpKey1.slice(28)}\n`;
  const decodedWrapped = cryptoV2Mod.decodeInviteBundleTpKey1(wrappedTpKey1);
  assert.strictEqual(decodedWrapped.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must decode line-wrapped TPKEY1 bundles');
  const decodedUrlEncoded = cryptoV2Mod.decodeInviteBundleTpKey1(
    `https://teleport.example/#tp_invite=${encodeURIComponent(sampleTpKey1)} extra`
  );
  assert.strictEqual(decodedUrlEncoded.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must decode URL-encoded #tp_invite= fragments');

  // Unified redeemAccessCodeSmart: raw Live-App-Key (v2 hex) + TPR1 requiresPassphrase + multiline TPR1 decrypt
  const smartKr = new keyringMod.TelePortClientKeyring();
  const smartManualRes = await smartKr.redeemAccessCodeSmart(`v2:0x${rawKeyHex}`);
  assert.strictEqual(smartManualRes.ok, true, 'redeemAccessCodeSmart must import raw 256-bit Live-App-Key directly');
  assert.strictEqual(smartManualRes.source, 'manual_key');
  assert.strictEqual(smartManualRes.hasLiveAppKey, true);
  assert.strictEqual(smartManualRes.highestKeyVersion, 2);
  assert.strictEqual(smartKr.hasLiveAppKey(2), true);

  const testRecPass = 'tele-port-test-backup-pass-2026!';
  const exportedRec = await keyringMod.encryptRecoveryBundleWithPassphrase(
    {
      schema: 'teleport-v1-recovery',
      exported_at: Date.now(),
      user_hash: 'test_user_hash_24_2b',
      admin_ed25519_pubkey: sampleAdminPubB64u,
      user_private_key_b64u: rawKeyB64u,
      user_key_version: 1,
      live_app_keys: { '1': rawKeyB64u },
      highest_seen_key_version: 1,
      origins: [],
    },
    testRecPass
  );
  const multilineRec = `${exportedRec.slice(0, 48)}\n  ${exportedRec.slice(48)}`;
  const smartRecNeedPass = await smartKr.redeemAccessCodeSmart(multilineRec);
  assert.strictEqual(smartRecNeedPass.ok, false);
  assert.strictEqual(smartRecNeedPass.requiresPassphrase, true, 'redeemAccessCodeSmart must prompt for passphrase on TPR1 backup');
  const smartRecOk = await smartKr.redeemAccessCodeSmart(multilineRec, { passphrase: testRecPass });
  assert.strictEqual(smartRecOk.ok, true, 'redeemAccessCodeSmart must decrypt & import multiline TPR1 backup with passphrase');
  assert.strictEqual(smartRecOk.source, 'recovery_code');
  assert.strictEqual(smartRecOk.hasLiveAppKey, true);

  // Client-side local key file parser (raw 32-byte .key, JSON, .env text, oversized & all-zero rejection)
  const fileBinHit = keyringMod.extractKeyImportTextFromFileBytes(rawKeyBytes);
  assert.ok(fileBinHit && fileBinHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must parse raw 32-byte binary .key files');
  assert.strictEqual(fileBinHit.text, rawKeyB64u);
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array(32)),
    null,
    'extractKeyImportTextFromFileBytes must reject all-zero 32-byte key files'
  );
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array(keyringMod.KEY_IMPORT_MAX_FILE_BYTES + 1)),
    null,
    'extractKeyImportTextFromFileBytes must reject files larger than 64 KiB'
  );
  const envFileBytes = new TextEncoder().encode(`# TelePort Export\nOTHER=1\nLIVE_APP_KEY=v3:${rawKeyB64u}\n`);
  const fileEnvHit = keyringMod.extractKeyImportTextFromFileBytes(envFileBytes);
  assert.ok(fileEnvHit && fileEnvHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must scan .env/.txt key lines');
  assert.strictEqual(fileEnvHit.detected.keyVersionHint, 3);
  assert.strictEqual(fileEnvHit.text, `v3:${rawKeyB64u}`);
  const jsonFileBytes = new TextEncoder().encode(JSON.stringify({ live_app_keys: { '1': rawKeyB64u, '4': rawKeyB64u } }));
  const fileJsonHit = keyringMod.extractKeyImportTextFromFileBytes(jsonFileBytes);
  assert.ok(fileJsonHit && fileJsonHit.detected.kind === 'live_app_key', 'extractKeyImportTextFromFileBytes must parse JSON live_app_keys');
  assert.strictEqual(fileJsonHit.detected.keyVersionHint, 4);
  assert.strictEqual(
    keyringMod.extractKeyImportTextFromFileBytes(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02])),
    null,
    'extractKeyImportTextFromFileBytes must reject non-key binary files with NUL bytes'
  );

  // Trailing chat prose after line-wrapped TPKEY1 / TPR1 must NOT corrupt payload
  const wrappedTpKey1WithProse = `Hier dein Code:\n${sampleTpKey1.slice(0, 28)}\n  ${sampleTpKey1.slice(28)}\nViel Spaß beim Schauen!\n`;
  const decodedWithProse = cryptoV2Mod.decodeInviteBundleTpKey1(wrappedTpKey1WithProse);
  assert.strictEqual(decodedWithProse.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must ignore trailing chat prose after wrapped payload');

  const multilineRecWithProse = `Backup:\n${exportedRec.slice(0, 48)}\n  ${exportedRec.slice(48)}\nPasswort steht im Tresor!\n`;
  const clsRecProse = keyringMod.classifyKeyImportInput(multilineRecWithProse);
  assert.strictEqual(clsRecProse.kind, 'recovery_code');
  assert.strictEqual(clsRecProse.normalizedValue, exportedRec, 'classifyKeyImportInput must strip trailing prose from wrapped TPR1');
  const smartRecProseOk = await smartKr.redeemAccessCodeSmart(multilineRecWithProse, { passphrase: testRecPass });
  assert.strictEqual(smartRecProseOk.ok, true, 'redeemAccessCodeSmart must decrypt wrapped TPR1 followed by chat prose');

  // Chat-wrapped raw 256-bit Live-App-Key & TV pairing_link routing detection
  const clsChatRawKey = keyringMod.classifyKeyImportInput(`Hey, hier der Schlüssel:\n${rawKeyB64u}\nLG!`);
  assert.strictEqual(clsChatRawKey.kind, 'live_app_key', 'classifyKeyImportInput must extract raw 256-bit key from chat lines');
  assert.strictEqual(clsChatRawKey.normalizedValue, rawKeyB64u);
  const clsPairLink = keyringMod.classifyKeyImportInput('https://teleport.example/#c=K7M9P2X4&p=AbCdEfGhIjKlMnOpQrStUvWxYz012345&d=tv1');
  assert.strictEqual(clsPairLink.kind, 'pairing_link', 'classifyKeyImportInput must recognize TV pairing links');

  // Transactional manual-key import: rekey v1->v2 and full rollback on verification failure (zero poisoned vault)
  const txKr = new keyringMod.TelePortClientKeyring();
  assert.strictEqual(txKr.hasLiveAppKey(), false);
  const txRes = await txKr.redeemAccessCodeSmart(rawKeyB64u);
  assert.strictEqual(txRes.ok, true);
  assert.strictEqual(txRes.importedKeyVersion, 1);
  assert.strictEqual(txKr.hasLiveAppKey(1), true);
  const rekeyRes = await txKr.rekeyPendingManualImportVersion(2);
  assert.ok(rekeyRes && rekeyRes.keyVersion === 2, 'rekeyPendingManualImportVersion must move staged key from v1 to v2');
  assert.strictEqual(txKr.hasLiveAppKey(1), false, 'rekeyPendingManualImportVersion must clean up old v1 slot');
  assert.strictEqual(txKr.hasLiveAppKey(2), true, 'rekeyPendingManualImportVersion must stage key at v2');
  const rolledBack = await txKr.rollbackPendingManualImport();
  assert.strictEqual(rolledBack, true, 'rollbackPendingManualImport must succeed on failed verification');
  assert.strictEqual(txKr.hasLiveAppKey(1), false, 'rollback must remove v1 key');
  assert.strictEqual(txKr.hasLiveAppKey(2), false, 'rollback must remove v2 key');
  assert.strictEqual(txKr.getHighestSeenKeyVersion(), 0, 'rollback must restore exact pre-import highest_seen_key_version');
  assert.strictEqual(txKr.isVipUser(), false, 'rollback must restore pre-import is_vip state');

  // Invisible zero-width Unicode chars (Telegram/WhatsApp/iOS copy-paste) must be stripped cleanly
  const zwRawKey = `\uFEFF${rawKeyB64u.slice(0, 12)}\u200B${rawKeyB64u.slice(12, 28)}\u200E${rawKeyB64u.slice(28)}\u2060`;
  const clsZwRaw = keyringMod.classifyKeyImportInput(zwRawKey);
  assert.strictEqual(clsZwRaw.kind, 'live_app_key', 'classifyKeyImportInput must strip zero-width Unicode chars from raw key');
  assert.strictEqual(clsZwRaw.normalizedValue, rawKeyB64u);
  assert.strictEqual(keyringMod.formatAccessCodeInputValue(zwRawKey), rawKeyB64u, 'formatAccessCodeInputValue must strip zero-width chars without mutating key');
  const zwTpKey1 = `\u200B${sampleTpKey1.slice(0, 10)}\u200C${sampleTpKey1.slice(10)}\uFEFF`;
  const decodedZwTpKey1 = cryptoV2Mod.decodeInviteBundleTpKey1(zwTpKey1);
  assert.strictEqual(decodedZwTpKey1.userPskB64u, rawKeyB64u, 'decodeInviteBundleTpKey1 must tolerate zero-width Unicode chars');
  const zwTpr1 = `\uFEFF${exportedRec.slice(0, 20)}\u200B${exportedRec.slice(20)}\u200D`;
  const clsZwTpr1 = keyringMod.classifyKeyImportInput(zwTpr1);
  assert.strictEqual(clsZwTpr1.kind, 'recovery_code', 'classifyKeyImportInput must strip zero-width chars from TPR1 backup');
  assert.strictEqual(clsZwTpr1.normalizedValue, exportedRec);
  const zwMagic = keyringMod.parseMagicLinkFragment('\u200Bhttps://teleport.example/#inv=inv_abc12345.ABCD-EFGH-2345-6789\uFEFF');
  assert.ok(zwMagic && zwMagic.kind === 'welcome' && zwMagic.id === 'inv_abc12345', 'parseMagicLinkFragment must strip zero-width chars');

  // Truncated / malformed key diagnostics must surface clear German warningLabel hints
  const truncB64 = keyringMod.classifyKeyImportInput(rawKeyB64u.slice(0, 39));
  assert.strictEqual(truncB64.kind, 'unknown');
  assert.ok(truncB64.warningLabel && truncB64.warningLabel.includes('39 statt 43'), 'truncated Base64 key must report exact length mismatch');
  const truncHex = keyringMod.classifyKeyImportInput(rawKeyHex.slice(0, 58));
  assert.strictEqual(truncHex.kind, 'unknown');
  assert.ok(truncHex.warningLabel && truncHex.warningLabel.includes('58 statt 64'), 'truncated Hex key must report exact length mismatch');
  const badUrl = keyringMod.classifyKeyImportInput('https://example.com/movies/123');
  assert.strictEqual(badUrl.kind, 'unknown');
  assert.ok(badUrl.warningLabel && badUrl.warningLabel.includes('#inv='), 'non-TelePort URL must give actionable hint');
  const badRedeemRes = await txKr.redeemAccessCodeSmart(rawKeyB64u.slice(0, 39));
  assert.strictEqual(badRedeemRes.ok, false);
  assert.ok(badRedeemRes.message && badRedeemRes.message.includes('39 statt 43'), 'redeemAccessCodeSmart must surface warningLabel on unrecognized key');

  // Pasted .env exports & pasted JSON snippets (admin-ops.ts output / live_app_keys)
  const clsEnvPaste = keyringMod.classifyKeyImportInput(`export TELEPORT_LIVE_APP_KEY="v2:${rawKeyB64u}";`);
  assert.strictEqual(clsEnvPaste.kind, 'live_app_key', 'classifyKeyImportInput must accept pasted export TELEPORT_LIVE_APP_KEY .env line');
  assert.strictEqual(clsEnvPaste.normalizedValue, rawKeyB64u);
  assert.strictEqual(clsEnvPaste.keyVersionHint, 2);
  const clsJsonLiveKeys = keyringMod.classifyKeyImportInput(JSON.stringify({ live_app_keys: { '1': rawKeyB64u, '3': rawKeyB64u } }));
  assert.strictEqual(clsJsonLiveKeys.kind, 'live_app_key', 'classifyKeyImportInput must extract live_app_keys from pasted JSON');
  assert.strictEqual(clsJsonLiveKeys.keyVersionHint, 3);
  const clsJsonTpKey1 = keyringMod.classifyKeyImportInput(JSON.stringify({ tpkey_code: sampleTpKey1 }));
  assert.strictEqual(clsJsonTpKey1.kind, 'tpkey1', 'classifyKeyImportInput must extract tpkey_code from pasted admin-ops JSON');
  assert.strictEqual(clsJsonTpKey1.normalizedValue, sampleTpKey1);

  // Exported .txt Recovery-Backup file format (from downloadTpV1RecoveryFileClient) must roundtrip via Drag & Drop file parser
  const exportedRecTxtFile = new TextEncoder().encode(
    '# TelePort Verschlüsseltes Schlüssel-Backup (AES-256-GCM 0x02)\n' +
      '# Erstellt: 2026-12-23\n' +
      '# Zum Wiederherstellen einfach diese Datei in TelePort per Drag & Drop ablegen.\n\n' +
      exportedRec +
      '\n'
  );
  const parsedRecTxt = keyringMod.extractKeyImportTextFromFileBytes(exportedRecTxtFile);
  assert.ok(parsedRecTxt && parsedRecTxt.detected.kind === 'recovery_code', 'extractKeyImportTextFromFileBytes must parse downloaded TPR1 .txt backup file');
  assert.strictEqual(parsedRecTxt.text, exportedRec);
  const roundtripRecTxtRes = await smartKr.redeemAccessCodeSmart(parsedRecTxt.text, { passphrase: testRecPass });
  assert.strictEqual(roundtripRecTxtRes.ok, true, 'downloaded TPR1 .txt backup file must decrypt cleanly on re-import');

  // Admin Ed25519 private key parser (Hex, Base64/Base64URL, .env + zero-width, JSON, 32B raw binary + all-zero/NUL rejection)
  const adminClientMod = await import('../../src/crypto/teleport-admin-client');
  const adminClient = new adminClientMod.TelePortAdminClient();
  const adminPrivBytes = new Uint8Array(32);
  for (let i = 0; i < 32; i++) adminPrivBytes[i] = ((i * 29 + 11) & 0xff) || 1;
  const adminPrivB64u = cryptoV2Mod.bytesToBase64Url(adminPrivBytes);
  const adminPrivHex = Array.from(adminPrivBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  const adminPrivStdB64 = adminPrivB64u.replace(/-/g, '+').replace(/_/g, '/') + '=';
  assert.deepStrictEqual(adminClient.parseAdminPrivateKeyCandidate(`export TELEPORT_ADMIN_ED25519_PRIVATE_KEY="\u200B${adminPrivStdB64}";`), adminPrivBytes);
  assert.deepStrictEqual(adminClient.parseAdminPrivateKeyCandidate(`0x${adminPrivHex}`), adminPrivBytes);
  assert.throws(() => adminClient.parseAdminPrivateKeyCandidate('0'.repeat(64)), /All-Zero/, 'Admin private key parser must reject all-zero hex keys');
  assert.throws(() => adminClient.parseAdminPrivateKeyCandidate(cryptoV2Mod.bytesToBase64Url(new Uint8Array(32))), /All-Zero/, 'Admin private key parser must reject all-zero Base64URL keys');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(adminPrivBytes), adminPrivB64u, 'Admin key file parser must accept raw 32-byte .key files');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(new Uint8Array(32)), null, 'Admin key file parser must reject all-zero 32-byte .key files');
  assert.strictEqual(adminClient.parseAdminPrivateKeyFileBytes(new Uint8Array([0x00, 0x01, 0x02, 0x03])), null, 'Admin key file parser must reject NUL-byte non-key binaries');
  assert.strictEqual(
    adminClient.parseAdminPrivateKeyFileBytes(new TextEncoder().encode(JSON.stringify({ private_key: 'bad', admin_ed25519_private_key: `0x${adminPrivHex}` }))),
    adminPrivB64u,
    'Admin key file parser must parse JSON admin_ed25519_private_key cleanly'
  );
  assert.strictEqual(
    adminClient.parseAdminPrivateKeyFileBytes(new TextEncoder().encode(`# Admin key\nexport ADMIN_PRIVATE_KEY="${adminPrivB64u}"\n`)),
    adminPrivB64u,
    'Admin key file parser must parse .env admin key lines'
  );

  // TOFU fingerprint helper on keyring
  const fpInfo = txKr.getAdminKeyFingerprintInfo(sampleAdminPubB64u);
  assert.strictEqual(fpInfo.publicKeyB64u, sampleAdminPubB64u);
  assert.strictEqual(fpInfo.shortFingerprint, `${sampleAdminPubB64u.slice(0, 8)}…`, 'getAdminKeyFingerprintInfo must return readable TOFU short fingerprint');

  // Android -> PC E2EE BYO Telegram API pairing envelope (bit-identical to Kotlin TeleportCryptoV2.kt)
  const pcEncPriv = new Uint8Array(32);
  const pairPsk32 = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    pcEncPriv[i] = ((i * 19 + 5) & 0xff) || 1;
    pairPsk32[i] = ((i * 23 + 9) & 0xff) || 1;
  }
  const pcEncPubB64u = cryptoV2Mod.bytesToBase64Url(cryptoV2Mod.deriveX25519PublicKeyRaw(pcEncPriv));
  const testApiHash = '0123456789abcdef0123456789abcdef';
  const byoPayload = cryptoV2Mod.encodeByoTgApiTransferPayload(12345678, testApiHash);
  assert.strictEqual(byoPayload.byteLength, 64, 'BYO pairing payload must be fixed 64 bytes');
  assert.strictEqual(byoPayload[0], 0x01, 'BYO pairing payload version must be 0x01');
  const decodedByoPayload = cryptoV2Mod.decodeByoTgApiTransferPayload(byoPayload);
  assert.strictEqual(decodedByoPayload.apiId, 12345678);
  assert.strictEqual(decodedByoPayload.apiHash, testApiHash);
  const badPad = new Uint8Array(byoPayload);
  badPad[63] = 0x01;
  assert.throws(() => cryptoV2Mod.decodeByoTgApiTransferPayload(badPad), /NON_ZERO_PADDING/);
  const wrappedByo = await cryptoV2Mod.wrapByoTgApiEnvelopeV2({
    apiId: 12345678,
    apiHash: testApiHash,
    recipientEncPubB64u: pcEncPubB64u,
    pairPsk32,
    userHash: 'u_test_android_pc',
    deviceId: 'dev_pc_browser_1',
  });
  const unwrappedByo = await cryptoV2Mod.unwrapByoTgApiEnvelopeV2({
    envelopeB64u: wrappedByo,
    recipientEncPriv32: pcEncPriv,
    pairPsk32,
    userHash: 'u_test_android_pc',
    deviceId: 'dev_pc_browser_1',
  });
  assert.strictEqual(unwrappedByo.apiId, 12345678);
  assert.strictEqual(unwrappedByo.apiHash, testApiHash);
  const wrongPairPsk = new Uint8Array(pairPsk32);
  wrongPairPsk[0] ^= 0xff;
  await assert.rejects(
    () =>
      cryptoV2Mod.unwrapByoTgApiEnvelopeV2({
        envelopeB64u: wrappedByo,
        recipientEncPriv32: pcEncPriv,
        pairPsk32: wrongPairPsk,
        userHash: 'u_test_android_pc',
        deviceId: 'dev_pc_browser_1',
      }),
    /WRAP_V2_KCOMMIT_MISMATCH/
  );

  const sas3 = keyringMod.formatVisualSas3Line({
    indices: [0, 1, 2],
    symbols: [
      { index: 0, emoji: '☀️', word: 'Sonne', label: '☀️ Sonne' },
      { index: 1, emoji: '🚲', word: 'Fahrrad', label: '🚲 Fahrrad' },
      { index: 2, emoji: '🌲', word: 'Baum', label: '🌲 Baum' },
    ],
    display: '☀️ Sonne · 🚲 Fahrrad · 🌲 Baum',
    digestHex: '001122',
  });
  assert.strictEqual(sas3, '☀️ Sonne · 🚲 Fahrrad · 🌲 Baum');

  // 24.3: Static Guards for 0-Worker-R2 3-Tier Snapshot Sync, 2-Vault Recovery & Pure-DOM K3 UI
  const syncSrc = readCatalogSyncSource();
  const krSrc = readKeyringSource();
  const mod08b1 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08b-1-tma-css-hero-player.js'), 'utf8');
  const mod08b3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08b-3-tma-css-polish-body-shell.js'), 'utf8');
  const mod08c1 = readWorkerModuleGroup('08c-1');
  const mod08c2 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-2-tma-js-sidebar-filters-media.js'), 'utf8');
  const mod08c3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08c-3-tma-js-vault-auth-profiles.js'), 'utf8');
  const mod08j3 = fs.readFileSync(path.join(process.cwd(), 'worker-modules', '08j-3-tma-js-admin-history-tools.js'), 'utf8');

  assert.ok(
    syncSrc.includes('deriveR2SnapshotPaths') &&
      syncSrc.includes('verifyR2SnapshotManifest') &&
      syncSrc.includes("credentials: 'omit'") &&
      syncSrc.includes("mode: 'cors'") &&
      syncSrc.includes("tp:v1-catalog-chunk-ready") &&
      syncSrc.includes("Tippe unten auf Teilen → „Zum Home-Bildschirm“, damit dein Zugang dauerhaft gespeichert bleibt."),
    'teleport-catalog-sync.ts must implement 0-Worker R2 3-tier snapshot sync with CORS credentials:omit, Ed25519 manifest verify, chunk-ready event, and iOS hint'
  );

  assert.ok(
    krSrc.includes('TP_DEV_AUTH_V1') &&
      krSrc.includes('signK2DeviceEncBind') &&
      krSrc.includes('verifyKeyringPersistedReadback') &&
      krSrc.includes("tp_rec_b") &&
      krSrc.includes('tryAutoHealFromTelegramTwoVault') &&
      krSrc.includes('BroadcastChannel'),
    'teleport-keyring.ts must support pure-browser Ed25519 auth, K2 TP_ENC_BIND, readback-before-ack, Telegram CloudStorage tp_rec_b recovery, and BroadcastChannel sync'
  );

  for (const [label, src] of [
    ['08c-1', mod08c1],
    ['08c-2', mod08c2],
    ['08c-3', mod08c3],
    ['08j-3', mod08j3],
  ] as const) {
    assert.ok(
      !/\.(innerHTML|outerHTML|insertAdjacentHTML)\b|document\.write\b/.test(src),
      `${label} must not use innerHTML/outerHTML/insertAdjacentHTML/document.write`
    );
  }

  assert.ok(mod08b3.includes('id="tpHeaderVipBadge"'), '08b-3 must include #tpHeaderVipBadge in header');
  assert.ok(mod08b1.includes('.tp-header-vip-badge') && mod08b1.includes('.tp-k3-welcome-card'), '08b-1 must include K3 onboarding and VIP badge styles');
  assert.ok(
    mod08c1.includes('Du wurdest als ★ VIP zu TelePort eingeladen') &&
      (mod08c1.includes('Ohne Telegram weiter · VIP starten') || mod08c1.includes('Mein VIP-Kino jetzt starten')) &&
      mod08c1.includes('Lade VIP-Katalog im Turbo-Modus: Paket ') &&
      mod08c1.includes('Für Techniker: Diagnose'),
    '08c-1 must render K3 calm Welcome Card, Turbo progress copy, and collapsed bottom diagnostics title'
  );
  assert.ok(
    mod08c2.includes('mountK3VipOnboardingBannerClient') &&
      mod08c2.includes('tp:v1-catalog-chunk-ready') &&
      mod08c2.includes('Dein VIP-Kino wurde automatisch wiederhergestellt ✓'),
    '08c-2 must mount K3 pure-DOM onboarding banner, render Paket-1 titles, and handle recovery toast'
  );
  assert.ok(mod08c3.includes('r2_snapshot_public_url'), '08c-3 must mirror r2_snapshot_public_url from /api/tma/vault/config');
  assert.ok(
    mod08j3.includes('peekPendingMagicLinkFromLocation') && mod08j3.includes('tryAutoHealFromTelegramTwoVault'),
    '08j-3 must peek magic links without blind redeem and trigger Telegram 2-vault auto-recovery'
  );

  console.log('✓ Item 24: K3 Onboarding, 0-Worker R2 3-Tier Snapshot Sync, 2-Vault Recovery & Pure-DOM Guards verified');
}

