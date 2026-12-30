import assert from 'node:assert/strict';
import { AsyncLocalStorage } from 'node:async_hooks';
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import {
  fetchAllWelcomeInvitesPaginated,
  formatVisibleClubCardsList,
  loadUserPskStore,
  persistPendingTrustedInvitePsk,
  planKeyringEpochRotation,
  pruneExpiredLocalVaultStores,
  publishTrustedWelcomeInviteWithPrePersist,
  saveUserPskStore,
  syncPendingTrustedClubCardPsks,
  syncPendingTrustedInvitePsks,
  validateTrustedInvitePolicy,
  verifyAndBindDirectory,
  withUserPskFileLock,
  type VerifiedDirectoryDevice,
} from '../scripts/admin-ops';
import { assembleWorkerFromModules } from '../scripts/build-worker.mjs';
import { generateInitialVault } from '../scripts/setup-keygen';
import {
  classifyKeyImportInput,
  parseMagicLinkFragment,
} from '../src/crypto/keyring/types-and-parsers';
import {
  bytesToBase64Url,
  computeInviteRegMacB64u,
  deriveEd25519PublicKeyRaw,
  deriveWelcomeEnvelopeKeys,
  deriveX25519PublicKeyRaw,
  ed25519SignRaw,
  formatVipInviteCode16,
  generateClubCardPayloadV1,
  generateVipInviteCode16,
  normalizeVipInviteCode16,
  openClubCardEnvelopeV1,
  openWelcomeEnvelopeV1,
  parseClubCardPayloadV1,
  sealClubCardEnvelopeV1,
  sealWelcomeEnvelopeV1,
  sha256HexSync,
} from '../src/crypto/teleport-crypto-v2';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const webcrypto = crypto.webcrypto as unknown as Crypto;

class CountingMockD1 {
  db: DatabaseSync;
  queryCount = 0;
  writeCount = 0;

  constructor(db: DatabaseSync) {
    this.db = db;
  }

  private trackSql(sql: string): void {
    this.queryCount += 1;
    const trimmed = sql.trim().toUpperCase();
    if (!trimmed.startsWith('SELECT') && !trimmed.startsWith('PRAGMA')) {
      this.writeCount += 1;
    }
  }

  prepare(sql: string) {
    const self = this;
    const makeStmt = (params: unknown[]) => ({
      sql,
      params,
      bind(...next: unknown[]) {
        return makeStmt(next);
      },
      async first(col?: string) {
        self.trackSql(sql);
        const row = self.db.prepare(sql).get(...(params as any[])) as Record<string, any> | undefined;
        if (!row) return null;
        return col ? row[col] : row;
      },
      async all() {
        self.trackSql(sql);
        const results = self.db.prepare(sql).all(...(params as any[]));
        return { success: true, results, meta: { changes: 0 } };
      },
      async run() {
        self.trackSql(sql);
        const info = self.db.prepare(sql).run(...(params as any[]));
        return {
          success: true,
          results: [],
          meta: { changes: Number(info.changes ?? 0), last_row_id: Number(info.lastInsertRowid ?? 0) },
        };
      },
    });
    return makeStmt([]);
  }

  async batch(stmts: Array<{ sql: string; params: unknown[] }>) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const out: Array<{ success: boolean; results: unknown[]; meta: { changes: number } }> = [];
      for (const s of stmts) {
        this.trackSql(s.sql);
        const trimmed = s.sql.trim().toUpperCase();
        const compiled = this.db.prepare(s.sql);
        if (trimmed.startsWith('SELECT') || trimmed.startsWith('PRAGMA')) {
          const results = compiled.all(...(s.params as any[]));
          out.push({ success: true, results, meta: { changes: 0 } });
        } else {
          const info = compiled.run(...(s.params as any[]));
          out.push({ success: true, results: [], meta: { changes: Number(info.changes || 0) } });
        }
      }
      this.db.exec('COMMIT');
      return out;
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch {
        // ignore rollback error
      }
      throw err;
    }
  }

  async exec(sql: string) {
    this.db.exec(sql);
    return { count: 1, duration: 0 };
  }
}

function loadWorkerSandbox() {
  const assembled = assembleWorkerFromModules();
  if (!assembled) throw new Error('assembleWorkerFromModules returned null');
  const transformed = assembled
    .replace(/import\s+\{\s*AsyncLocalStorage\s*\}\s+from\s+["']node:async_hooks["'];?/g, '')
    .replace(/export\s+default\s+/, 'globalThis.__TP_WORKER_DEFAULT__ = ')
    .replace(/export\s*\{[\s\S]*?\}\s*;?/g, '');

  const sandbox: Record<string, any> = {
    console,
    AsyncLocalStorage,
    crypto: webcrypto,
    TextEncoder,
    TextDecoder,
    URL,
    URLSearchParams,
    Headers,
    Request,
    Response,
    AbortController,
    AbortSignal,
    atob,
    btoa,
    setTimeout,
    clearTimeout,
    fetch: async () => new Response(JSON.stringify({ ok: true }), { status: 200 }),
    caches: undefined,
  };
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(transformed, sandbox, { filename: 'flatpak-invite-e2e-worker.js' });
  return {
    fetch: sandbox.__TP_WORKER_DEFAULT__.fetch as (
      req: Request,
      env: Record<string, any>,
      ctx: { waitUntil: (p: Promise<unknown>) => void }
    ) => Promise<Response>,
    scheduled: sandbox.__TP_WORKER_DEFAULT__.scheduled as (
      event: Record<string, any>,
      env: Record<string, any>,
      ctx: { waitUntil: (p: Promise<unknown>) => void }
    ) => Promise<void>,
    evalInSandbox: <T = any>(expr: string): T => vm.runInContext(expr, sandbox),
  };
}

function genClientDeviceKeys(deviceId: string) {
  const edSeed = new Uint8Array(crypto.randomBytes(32));
  const edPub = deriveEd25519PublicKeyRaw(edSeed);
  const xPriv = new Uint8Array(crypto.randomBytes(32));
  const xPub = deriveX25519PublicKeyRaw(xPriv);
  const edPubB64u = bytesToBase64Url(edPub);
  const xPubB64u = bytesToBase64Url(xPub);
  const bindMsg = new TextEncoder().encode(`TP_ENC_BIND:${deviceId}:${xPubB64u}`);
  const encKeySigB64u = bytesToBase64Url(ed25519SignRaw(edSeed, bindMsg));
  return {
    deviceId,
    edSeed,
    edPubB64u,
    xPriv,
    xPubB64u,
    encKeySigB64u,
  };
}

async function runTests(): Promise<void> {
  // =========================================================================
  // 1. Flatpak-Flag-Vertrag (mixin_vip_keys.py / mixin_pages_ops.py <-> admin-ops.ts) & Android Bare-Code Hint
  // =========================================================================
  {
    const adminOpsSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'), 'utf8');
    const mixinVipSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'studio_modules', 'mixin_vip_keys.py'),
      'utf8'
    );
    const mixinOpsSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'studio_modules', 'mixin_pages_ops.py'),
      'utf8'
    );
    const androidAuthSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'TeleportAuthClient.kt'),
      'utf8'
    );
    const androidOnboardingSrc = fs.readFileSync(
      path.join(REPO_ROOT, 'android-app', 'app', 'src', 'main', 'java', 'com', 'teleport', 'app', 'MainActivityOnboardingAndSetup.kt'),
      'utf8'
    );

    assert.ok(mixinVipSrc.includes('"create-vip-invite"'), 'Flatpak must invoke create-vip-invite');
    assert.ok(mixinVipSrc.includes('"create-club-card"'), 'Flatpak must invoke create-club-card');
    assert.ok(mixinVipSrc.includes('"prune-expired-local"'), 'Flatpak must invoke prune-expired-local');
    assert.ok(mixinOpsSrc.includes('_on_vip_prune_local_stores'), 'Ops page must wire local cleanup button');
    assert.ok(mixinVipSrc.includes('sw_require_tg.set_active(False)'), 'Flatpak club-card dialog must default sw_require_tg to False');
    assert.ok(
      mixinVipSrc.includes('sw_card_trusted') && mixinVipSrc.includes('card_tier'),
      'Flatpak club-card dialog must expose optional --tier trusted toggle'
    );
    assert.ok(
      mixinVipSrc.includes('"--require-telegram"') && mixinVipSrc.includes('"--allow-unbound-browser"'),
      'Flatpak club-card dialog must pass explicit --require-telegram or --allow-unbound-browser'
    );
    assert.ok(
      mixinVipSrc.includes('"prune-expired-local"') && mixinVipSrc.includes('"--worker-url"'),
      'Flatpak local prune must pass --worker-url when available for online sync before pruning'
    );
    assert.ok(
      adminOpsSrc.includes('CLUB_CARD_UNBOUND_MODE_REQUIRED') &&
        adminOpsSrc.includes('CLUB_CARD_INVALID_MULTI_CLAIM_REBIND'),
      'admin-ops.ts must enforce explicit unbound mode and reject require_telegram + max_claims >= 2'
    );
    assert.ok(
      androidAuthSrc.includes('requireOriginForBareCode') && androidAuthSrc.includes('#inv='),
      'Android TeleportAuthClient must explain that bare codes without a configured server URL need the full #inv= link'
    );
    assert.ok(
      androidOnboardingSrc.includes('Noch keine Server-URL verbunden') && androidOnboardingSrc.includes('#inv='),
      'Android onboarding dialog must warn clearly when pasting a bare code without server URL'
    );

    // Real CLI fail-closed test: create-club-card without --require-telegram / --allow-unbound-browser must abort
    const tmpCli = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-flatpak-cli-'));
    try {
      const cliVault = path.join(tmpCli, 'vault');
      await generateInitialVault(cliVault, true);
      let failedUnbound = false;
      try {
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'),
            'create-club-card',
            '--worker-url',
            'https://teleport.example.test',
            '--vault-dir',
            cliVault,
            '--label',
            'OhneFlag',
          ],
          { encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        const stderr = String(err?.stderr || err?.stdout || err?.message || '');
        assert.match(stderr, /CLUB_CARD_UNBOUND_MODE_REQUIRED/);
        failedUnbound = true;
      }
      assert.equal(failedUnbound, true, 'Unbound create-club-card without explicit flag must fail closed');

      // Conflicting flags (--require-telegram + --allow-unbound-browser) must fail closed
      let failedConflict = false;
      try {
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'),
            'create-club-card',
            '--worker-url',
            'https://teleport.example.test',
            '--vault-dir',
            cliVault,
            '--require-telegram',
            '--allow-unbound-browser',
          ],
          { encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        const stderr = String(err?.stderr || err?.stdout || err?.message || '');
        assert.match(stderr, /CLUB_CARD_CONFLICTING_FLAGS/);
        failedConflict = true;
      }
      assert.equal(failedConflict, true, 'Conflicting Telegram/unbound flags must fail closed');

      // --require-telegram + --max-claims 2 must fail closed
      let failedMultiClaim = false;
      try {
        execFileSync(
          process.execPath,
          [
            '--import',
            'tsx',
            path.join(REPO_ROOT, 'scripts', 'admin-ops.ts'),
            'create-club-card',
            '--worker-url',
            'https://teleport.example.test',
            '--vault-dir',
            cliVault,
            '--require-telegram',
            '--max-claims',
            '2',
          ],
          { encoding: 'utf8', stdio: 'pipe' }
        );
      } catch (err: any) {
        const stderr = String(err?.stderr || err?.stdout || err?.message || '');
        assert.match(stderr, /CLUB_CARD_INVALID_MULTI_CLAIM_REBIND/);
        failedMultiClaim = true;
      }
      assert.equal(failedMultiClaim, true, '--require-telegram + --max-claims >= 2 must fail closed');
    } finally {
      fs.rmSync(tmpCli, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 1. Flatpak flag contract, CLI fail-closed guards & Android bare-code hint verified');

  // Setup in-memory D1 + Worker sandbox + Admin Ed25519 keypair
  const sqlite = new DatabaseSync(':memory:');
  const d1 = new CountingMockD1(sqlite);
  const { fetch: workerFetch, scheduled: workerScheduled, evalInSandbox } = loadWorkerSandbox();

  const adminSeed = new Uint8Array(crypto.randomBytes(32));
  const adminPubB64u = bytesToBase64Url(deriveEd25519PublicKeyRaw(adminSeed));
  const liveAppKeyBytes = new Uint8Array(crypto.randomBytes(32));
  const liveAppKeyB64u = bytesToBase64Url(liveAppKeyBytes);

  const kvStore = new Map<string, string>();
  const mockKv = {
    async get(key: string) {
      return kvStore.has(key) ? kvStore.get(key)! : null;
    },
    async put(key: string, val: string) {
      kvStore.set(key, String(val));
    },
    async delete(key: string) {
      kvStore.delete(key);
    },
  };

  const env: Record<string, any> = {
    DB: d1,
    MOVIE_SAVED: mockKv,
    AUTH_BOT_TOKEN: '111111:TEST_AUTH_BOT_TOKEN_E2E_000000',
    BOT_TOKEN: '111111:TEST_AUTH_BOT_TOKEN_E2E_000000',
    BOT_USERNAME: 'TelePortE2eBot',
    WEBHOOK_SECRET: 'e2e-webhook-secret-local',
    WEBAPP_URL: 'https://teleport.example.test',
    USER_ID_PEPPER: 'e2e-pepper-local-test-0123456789',
    SESSION_HMAC_SECRET: 'e2e-session-secret-test-0123456789',
    ADMIN_ED25519_PUBLIC_KEY: adminPubB64u,
    PAIRING_POW_DIFFICULTY: '8',
  };

  const pendingWaitUntils: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => {
      pendingWaitUntils.push(p);
    },
  };

  let adminNonceSeq = 0;
  async function callWorker(
    method: string,
    pathname: string,
    opts: { body?: unknown; headers?: Record<string, string>; adminSign?: boolean; ip?: string } = {}
  ) {
    const headers = new Headers(opts.headers || {});
    headers.set('CF-Connecting-IP', opts.ip || '198.51.100.42');
    const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
    if (opts.body !== undefined) headers.set('Content-Type', 'application/json');
    if (opts.adminSign) {
      const ts = String(Date.now());
      const nonce = `e2e_adm_${++adminNonceSeq}_${Date.now()}`;
      const bodySha = sha256HexSync(rawBody);
      const urlObj = new URL(`https://teleport.example.test${pathname}`);
      const canonical = [method.toUpperCase(), urlObj.pathname + urlObj.search, bodySha, ts, nonce].join('\n');
      const sig = bytesToBase64Url(ed25519SignRaw(adminSeed, new TextEncoder().encode(canonical)));
      headers.set('X-Admin-Timestamp', ts);
      headers.set('X-Admin-Nonce', nonce);
      headers.set('X-Admin-Signature', sig);
    }
    const req = new Request(`https://teleport.example.test${pathname}`, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : rawBody,
    });
    const res = await workerFetch(req, env, ctx);
    const text = await res.text();
    let json: any = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { status: res.status, json, text };
  }

  // =========================================================================
  // 2. End-to-End VIP Trusted Invite without --target-user-hash:
  //    WhatsApp/Backtick parsing -> welcome/claim (no TG -> br_ account) -> welcome/ack
  //    -> pending user_psk migration -> keyring epoch rotation succeeds (0 MISSING_USER_PSK)
  // =========================================================================
  {
    const tmpVault = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-flatpak-trusted-'));
    try {
      const inviteId = `inv_${crypto.randomBytes(6).toString('hex')}`;
      const code16 = generateVipInviteCode16();
      const normalizedCode16 = normalizeVipInviteCode16(code16);
      const formattedCode16 = formatVipInviteCode16(code16);
      const freshUserPsk = new Uint8Array(crypto.randomBytes(32));
      const freshUserPskB64u = bytesToBase64Url(freshUserPsk);
      const userKeyB64u = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
      const expiresAtMs = Date.now() + 72 * 3600 * 1000;

      // Seal Welcome Envelope (trusted tier, fresh user_psk)
      const sealed = await sealWelcomeEnvelopeV1({
        inviteId,
        code16,
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'trusted',
          admin_ed25519_pubkey: adminPubB64u,
          app_keys: { '1': liveAppKeyB64u },
          active_app_key_version: 1,
          user_key_b64u: userKeyB64u,
          user_psk_b64u: freshUserPskB64u,
        },
      });

      // Publish to Worker (no target_user_hash!)
      const createRes = await callWorker('POST', '/api/v1/admin/welcome-invites', {
        adminSign: true,
        body: {
          invite_id: inviteId,
          claim_token_hash_b64u: sealed.claimTokenHashB64u,
          envelope_b64u: sealed.envelopeB64u,
          device_tier: 'trusted',
          target_user_hash: '',
          strict_target: false,
          expires_at_ms: expiresAtMs,
        },
      });
      assert.equal(createRes.status, 200, `welcome-invites create failed: ${createRes.text}`);

      // Persist pending user_psk scoped by invite_id (atomic 0600 store)
      persistPendingTrustedInvitePsk(tmpVault, inviteId, freshUserPsk, 'Oma Wohnzimmer', expiresAtMs);
      const pskFile = path.join(tmpVault, 'user-psks.json');
      const mode = fs.statSync(pskFile).mode & 0o777;
      assert.equal(mode, 0o600, 'user-psks.json must have strict 0600 permissions');
      assert.ok(loadUserPskStore(tmpVault).pending_invites[inviteId], 'Pending invite PSK must be stored under invite_id');

      // Client parsing: WhatsApp message with #inv= and Telegram backtick message
      const whatsappMsg = `Hey Oma! Hier ist dein TelePort VIP-Link:\nhttps://teleport.example.test/#inv=${inviteId}.${formattedCode16}\nViel Spaß!`;
      const parsedWa = parseMagicLinkFragment(whatsappMsg);
      assert.ok(parsedWa, 'parseMagicLinkFragment must extract #inv= from WhatsApp message');
      assert.equal(parsedWa.kind, 'welcome');
      assert.equal(parsedWa.id, inviteId);
      assert.equal(parsedWa.secretOrCode, normalizedCode16);

      const classifiedWa = classifyKeyImportInput(whatsappMsg);
      assert.equal(classifiedWa.kind, 'welcome_link');
      assert.equal(classifiedWa.inviteId, inviteId);
      assert.equal(classifiedWa.code16, normalizedCode16);

      const backtickInput = `Hier dein Code: \`${inviteId}.${formattedCode16}\``;
      const classifiedBacktick = classifyKeyImportInput(backtickInput);
      assert.equal(classifiedBacktick.kind, 'welcome_link', 'Backtick-wrapped inv_.CODE must be classified as welcome_link');
      assert.equal(classifiedBacktick.inviteId, inviteId);
      assert.equal(classifiedBacktick.code16, normalizedCode16);

      // Client redeems invite WITHOUT Telegram auth -> creates br_... account
      const dev = genClientDeviceKeys('dev_oma_tablet_01');
      const claimKeys = await deriveWelcomeEnvelopeKeys(parsedWa.secretOrCode, parsedWa.id);
      const claimRes = await callWorker('POST', '/api/v1/welcome/claim', {
        body: {
          invite_id: parsedWa.id,
          claim_token_b64u: claimKeys.claimTokenB64u,
          device_id: dev.deviceId,
          device_pubkey_b64u: dev.edPubB64u,
          enc_pub_key: dev.xPubB64u,
          enc_key_sig_b64u: dev.encKeySigB64u,
          platform: 'android_mobile',
          device_name: 'Oma Tablet',
        },
      });
      assert.equal(claimRes.status, 200, `welcome/claim failed: ${claimRes.text}`);
      const brUserHash = String(claimRes.json.user_hash || '');
      assert.ok(brUserHash.startsWith('br_'), `Expected br_ account without Telegram auth, got ${brUserHash}`);
      assert.equal(claimRes.json.device_tier, 'trusted');

      // Open sealed envelope and confirm user_psk_b64u matches
      const opened = await openWelcomeEnvelopeV1({
        inviteId: parsedWa.id,
        code16: parsedWa.secretOrCode,
        envelopeB64u: String(claimRes.json.envelope_b64u),
        expectedDeviceTier: 'trusted',
      });
      assert.equal(opened.user_psk_b64u, freshUserPskB64u);
      assert.equal(opened.app_keys['1'], liveAppKeyB64u);

      // Acknowledge Phase 2 -> wipes envelope_b64u and marks status = 'completed'
      const ackRes = await callWorker('POST', '/api/v1/welcome/ack', {
        headers: { Authorization: `Bearer ${claimRes.json.session_token}` },
        body: {
          invite_id: parsedWa.id,
          device_id: dev.deviceId,
          claim_token_b64u: claimKeys.claimTokenB64u,
        },
      });
      assert.equal(ackRes.status, 200, `welcome/ack failed: ${ackRes.text}`);
      assert.equal(ackRes.json.status, 'completed');
      assert.equal(ackRes.json.envelope_wiped, true);

      // Also persist an orphaned/deleted pending invite PSK to verify automatic pruning
      persistPendingTrustedInvitePsk(
        tmpVault,
        'inv_orphan_deleted_999',
        new Uint8Array(crypto.randomBytes(32)),
        'Orphan',
        Date.now() + 60_000
      );

      // Admin fetches GET /api/v1/admin/welcome-invites and runs syncPendingTrustedInvitePsks
      const listInvRes = await callWorker('GET', '/api/v1/admin/welcome-invites?status=all', { adminSign: true });
      assert.equal(listInvRes.status, 200, `list welcome-invites failed: ${listInvRes.text}`);
      const syncResult = syncPendingTrustedInvitePsks({
        vaultDir: tmpVault,
        serverInvites: listInvRes.json.invites,
        serverListPossiblyTruncated: false,
      });
      assert.equal(syncResult.boundUsers.length, 1, 'Redeemed trusted invite PSK must migrate to br_ user_hash');
      assert.equal(syncResult.boundUsers[0].user_hash, brUserHash);
      assert.equal(syncResult.prunedInvites.length, 1, 'Orphaned pending invite PSK absent from server must be pruned');
      assert.equal(syncResult.prunedInvites[0], 'inv_orphan_deleted_999');
      const storeAfter = loadUserPskStore(tmpVault);
      assert.equal(storeAfter.pending_invites[inviteId], undefined);
      assert.equal(storeAfter.pending_invites['inv_orphan_deleted_999'], undefined);
      assert.equal(storeAfter.users[brUserHash]?.user_psk_b64u, freshUserPskB64u);

      // Plan keyring epoch rotation with the new trusted br_ device -> 0 invalidTrustedDevices!
      const verifiedDev: VerifiedDirectoryDevice = {
        user_hash: brUserHash,
        device_id: dev.deviceId,
        platform: 'android_mobile',
        device_name: 'Oma Tablet',
        device_pubkey_b64u: dev.edPubB64u,
        enc_pub_key: dev.xPubB64u,
        enc_key_sig_b64u: dev.encKeySigB64u,
        device_tier: 'trusted',
        role: 'trusted',
        status: 'active',
        enc_sig_valid: true,
        reg_mac_present: false,
        reg_mac_verified: false,
        has_user_psk: true,
        ready_for_key_grant: true,
        verification_issue: '',
        last_seen_at: Date.now(),
        created_at: Date.now(),
      };
      const rotPlan = planKeyringEpochRotation({
        devices: [verifiedDev],
        pskStore: storeAfter,
        forceFlag: false,
        nextKeyVersion: 2,
      });
      assert.equal(rotPlan.invalidTrustedDevices.length, 0, 'Epoch rotation must have 0 MISSING_USER_PSK after migration');
      assert.equal(rotPlan.eligibleTrustedDevices.length, 1);
      assert.equal(rotPlan.eligibleTrustedDevices[0].user_hash, brUserHash);
    } finally {
      fs.rmSync(tmpVault, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 2. Trusted VIP invite without --target-user-hash E2E (WhatsApp/Backtick -> br_ claim/ack -> PSK migration -> epoch rotation) verified');

  // =========================================================================
  // 3. Club Card E2E: #card= & TPCARD1: fallback parsing -> club-card/claim (no TG)
  //    + Worker rejection of require_telegram && max_claims >= 2
  // =========================================================================
  {
    const cardPayload = await generateClubCardPayloadV1({
      mode: 'secret256',
      workerOrigin: 'https://teleport.example.test',
    });
    const cardUserHash = `br_${crypto.randomBytes(12).toString('hex')}`;
    const cardUserKeyB64u = bytesToBase64Url(new Uint8Array(crypto.randomBytes(32)));
    const sealedCard = await sealClubCardEnvelopeV1({
      card: cardPayload,
      payload: {
        schema: 1,
        role: 'vip',
        device_tier: 'leaf',
        admin_ed25519_pubkey: adminPubB64u,
        app_keys: { '1': liveAppKeyB64u },
        active_app_key_version: 1,
        user_key_b64u: cardUserKeyB64u,
      },
    });

    // Unbound friend club card with require_telegram: false
    const createCardRes = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: cardPayload.cardId,
        user_hash: cardUserHash,
        claim_token_hash_b64u: sealedCard.claimTokenHashB64u,
        envelope_b64u: sealedCard.envelopeB64u,
        device_tier: 'leaf',
        require_telegram: false,
        max_claims: 1,
      },
    });
    assert.equal(createCardRes.status, 200, `club-card create failed: ${createCardRes.text}`);

    // Parse #card= URL & TPCARD1: emergency fallback code
    const cardUrl = cardPayload.qrFragmentUrl || `https://teleport.example.test/#card=${cardPayload.cardId}.${cardPayload.secretB64u}`;
    const parsedCardUrl = parseMagicLinkFragment(cardUrl);
    assert.ok(parsedCardUrl && parsedCardUrl.kind === 'club_card' && parsedCardUrl.id === cardPayload.cardId);

    const classifiedTpCard1 = classifyKeyImportInput(`Notfallcode: \`${cardPayload.payloadString}\``);
    assert.equal(classifiedTpCard1.kind, 'club_card', 'TPCARD1: emergency code in backticks must classify as club_card');
    assert.equal(classifiedTpCard1.normalizedValue, cardPayload.payloadString);
    assert.equal(parseClubCardPayloadV1(classifiedTpCard1.normalizedValue).cardId, cardPayload.cardId);

    // Claim club card without Telegram auth -> succeeds on br_ account
    const cardDev = genClientDeviceKeys('dev_friend_tv_01');
    const claimCardRes = await callWorker('POST', '/api/v1/club-card/claim', {
      body: {
        card_id: cardPayload.cardId,
        claim_token_b64u: cardPayload.claimTokenB64u,
        device_id: cardDev.deviceId,
        device_pubkey_b64u: cardDev.edPubB64u,
        enc_pub_key: cardDev.xPubB64u,
        enc_key_sig_b64u: cardDev.encKeySigB64u,
        platform: 'android_tv',
        device_name: 'FireTV Wohnzimmer',
      },
    });
    assert.equal(claimCardRes.status, 200, `club-card/claim failed: ${claimCardRes.text}`);
    assert.equal(claimCardRes.json.user_hash, cardUserHash);
    assert.equal(claimCardRes.json.device_tier, 'leaf');

    const openedCard = await openClubCardEnvelopeV1({
      card: cardPayload,
      envelopeB64u: String(claimCardRes.json.envelope_b64u),
      expectedDeviceTier: 'leaf',
    });
    assert.equal(openedCard.app_keys['1'], liveAppKeyB64u);

    // Multi-claim card with require_telegram = true on unbound br_ account MUST be rejected with 403
    const badCardPayload = await generateClubCardPayloadV1({ mode: 'secret256' });
    const badCardUserHash = `br_${crypto.randomBytes(12).toString('hex')}`;
    const sealedBadCard = await sealClubCardEnvelopeV1({
      card: badCardPayload,
      payload: {
        schema: 1,
        role: 'vip',
        device_tier: 'leaf',
        admin_ed25519_pubkey: adminPubB64u,
        app_keys: { '1': liveAppKeyB64u },
        active_app_key_version: 1,
        user_key_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))),
      },
    });
    const createBadCardRes = await callWorker('POST', '/api/v1/admin/club-cards', {
      adminSign: true,
      body: {
        card_id: badCardPayload.cardId,
        user_hash: badCardUserHash,
        claim_token_hash_b64u: sealedBadCard.claimTokenHashB64u,
        envelope_b64u: sealedBadCard.envelopeB64u,
        device_tier: 'leaf',
        require_telegram: true,
        max_claims: 2,
      },
    });
    assert.equal(createBadCardRes.status, 200);

    const badCardDev = genClientDeviceKeys('dev_shared_reject_01');
    const rejectMultiRes = await callWorker('POST', '/api/v1/club-card/claim', {
      body: {
        card_id: badCardPayload.cardId,
        claim_token_b64u: badCardPayload.claimTokenB64u,
        device_id: badCardDev.deviceId,
        device_pubkey_b64u: badCardDev.edPubB64u,
        enc_pub_key: badCardDev.xPubB64u,
        enc_key_sig_b64u: badCardDev.encKeySigB64u,
        platform: 'web',
        device_name: 'Shared Browser',
      },
    });
    assert.equal(rejectMultiRes.status, 403, 'require_telegram && max_claims >= 2 must be rejected with 403');
    assert.equal(rejectMultiRes.json.error, 'CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM');
  }
  console.log('[PASS] 3. Club Card E2E (#card= & TPCARD1:, no-TG br_ claim, 403 on require_telegram && max_claims >= 2) verified');

  // =========================================================================
  // 4. Daily D1 Hygiene Cleanup (burned welcome_envelopes, club_cards, orphan br_% users, 0-write probe)
  //    + Local pruneExpiredLocalVaultStores (0600 + HTML warning)
  // =========================================================================
  {
    const now = Date.now();
    const DAY = 24 * 3600 * 1000;
    const oldTs = now - 10 * DAY;
    const freshTs = now - 2 * DAY;

    // Seed welcome_envelopes (old burned vs fresh burned)
    sqlite
      .prepare(
        "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, device_tier, target_user_hash, strict_target, claimed_by_device_id, claim_lock_until_ms, failed_attempts, status, created_at_ms, expires_at_ms) VALUES (?, 'h1', '', 'leaf', '', 0, '', 0, 5, 'burned', ?, ?)"
      )
      .run('inv_old_burned', oldTs, now + DAY);
    sqlite
      .prepare(
        "INSERT INTO welcome_envelopes (invite_id, claim_token_hash_b64u, envelope_b64u, device_tier, target_user_hash, strict_target, claimed_by_device_id, claim_lock_until_ms, failed_attempts, status, created_at_ms, expires_at_ms) VALUES (?, 'h2', '', 'leaf', '', 0, '', 0, 5, 'burned', ?, ?)"
      )
      .run('inv_fresh_burned', freshTs, now + DAY);

    // Seed allowed_users for club_card & orphan br_% cleanup tests
    const insertUser = sqlite.prepare(
      "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)"
    );
    insertUser.run('br_orphan_dead_01', 'member', 'active', oldTs, oldTs);
    insertUser.run('br_orphan_revoked_01', 'member', 'revoked', oldTs, oldTs);
    insertUser.run('br_orphan_quarantine_01', 'member', 'shadow_quarantine', oldTs, oldTs);
    insertUser.run('br_orphan_admin_01', 'admin', 'active', oldTs, oldTs);
    insertUser.run('br_active_card_owner', 'member', 'active', oldTs, oldTs);
    insertUser.run('br_exhausted_card_owner', 'member', 'active', oldTs, oldTs);

    // Seed club_cards: old expired, old revoked (deleted), old exhausted (preserved for same-device re-claim), plus active card
    const insertCard = sqlite.prepare(
      "INSERT INTO club_cards (card_id, user_hash, claim_token_hash_b64u, envelope_b64u, device_tier, failed_attempts, status, created_at_ms, last_used_at_ms, expires_at_ms, max_claims, claims_count, require_telegram) VALUES (?, ?, 'ch', '', 'leaf', 0, ?, ?, ?, ?, ?, ?, 0)"
    );
    insertCard.run('cc_old_expired', 'br_orphan_dead_01', 'active', oldTs - DAY, 0, oldTs, 0, 0);
    insertCard.run('cc_old_revoked', 'br_orphan_dead_01', 'revoked', oldTs, 0, 0, 0, 0);
    insertCard.run('cc_old_exhausted', 'br_exhausted_card_owner', 'active', oldTs, oldTs, 0, 1, 1);
    insertCard.run('cc_still_active', 'br_active_card_owner', 'active', oldTs, 0, now + 30 * DAY, 1, 0);

    await workerScheduled({ scheduledTime: now, forceCleanup: true }, env, ctx);

    assert.equal(sqlite.prepare('SELECT 1 FROM welcome_envelopes WHERE invite_id = ?').get('inv_old_burned'), undefined);
    assert.ok(sqlite.prepare('SELECT 1 FROM welcome_envelopes WHERE invite_id = ?').get('inv_fresh_burned'));

    assert.equal(sqlite.prepare('SELECT 1 FROM club_cards WHERE card_id = ?').get('cc_old_expired'), undefined);
    assert.equal(sqlite.prepare('SELECT 1 FROM club_cards WHERE card_id = ?').get('cc_old_revoked'), undefined);
    assert.ok(sqlite.prepare('SELECT 1 FROM club_cards WHERE card_id = ?').get('cc_old_exhausted'), 'Exhausted active card must stay for same-device re-claim and paired _fb tracking');
    assert.ok(sqlite.prepare('SELECT 1 FROM club_cards WHERE card_id = ?').get('cc_still_active'));

    // Orphan br_ account deleted AFTER its dead club cards were cleaned up; protected rows stay intact
    assert.equal(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_orphan_dead_01'), undefined);
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_orphan_revoked_01'));
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_orphan_quarantine_01'), 'shadow_quarantine accounts must never be deleted by hygiene cleanup');
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_orphan_admin_01'));
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_active_card_owner'));
    assert.ok(sqlite.prepare('SELECT 1 FROM allowed_users WHERE user_hash = ?').get('br_exhausted_card_owner'));

    // Second scheduled run on clean state MUST perform 0 D1 writes!
    const writesBeforeCleanRun = d1.writeCount;
    await workerScheduled({ scheduledTime: now, forceCleanup: true }, env, ctx);
    assert.equal(d1.writeCount - writesBeforeCleanRun, 0, 'Daily cleanup on clean DB must issue 0 D1 writes');

    // Local vault hygiene: pruneExpiredLocalVaultStores
    const tmpLocal = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-prune-local-'));
    try {
      fs.writeFileSync(
        path.join(tmpLocal, 'vip-invites-meta.json'),
        JSON.stringify({
          inv_exp: { invite_id: 'inv_exp', label: 'Alt', device_tier: 'leaf', created_at_ms: oldTs, expires_at_ms: now - 1000, status: 'pending' },
          inv_ok: { invite_id: 'inv_ok', label: 'Aktiv', device_tier: 'leaf', created_at_ms: now, expires_at_ms: now + DAY, status: 'pending' },
        }),
        { mode: 0o600 }
      );
      fs.writeFileSync(
        path.join(tmpLocal, 'vip-club-cards.json'),
        JSON.stringify({
          cc_rev: { card_id: 'cc_rev', label: 'Revoked', user_hash: 'br_1', device_tier: 'leaf', mode: 'secret256', payload_string: 'TPCARD1:cc_rev.aaa', created_at_ms: oldTs, status: 'revoked' },
          cc_live: { card_id: 'cc_live', label: 'Live', user_hash: 'br_2', device_tier: 'leaf', mode: 'secret256', payload_string: 'TPCARD1:cc_live.bbb', created_at_ms: now, status: 'active' },
        }),
        { mode: 0o600 }
      );
      saveUserPskStore(tmpLocal, {
        version: 1,
        users: {},
        pending_invites: {
          inv_expired_psk: {
            invite_id: 'inv_expired_psk',
            kind: 'vip_welcome_trusted',
            user_psk_b64u: bytesToBase64Url(new Uint8Array(32).fill(7)),
            label: 'ExpiredPsk',
            created_at: oldTs,
            expires_at_ms: now - 5000,
          },
        },
      });
      const staleHtml = path.join(tmpLocal, 'teleport-vip-clubkarte-oma-123.html');
      fs.writeFileSync(staleHtml, '<html>clubcard</html>', { mode: 0o600 });

      // Offline default MUST protect pending_invites from deletion (preventing unmigrated user_psk loss)
      const pruneOfflineRes = pruneExpiredLocalVaultStores(tmpLocal, now);
      assert.equal(pruneOfflineRes.online_synced, false);
      assert.equal(pruneOfflineRes.pruned_vip_invites_meta, 1);
      assert.equal(pruneOfflineRes.remaining_vip_invites_meta, 1);
      assert.equal(pruneOfflineRes.pruned_club_cards, 1);
      assert.equal(pruneOfflineRes.remaining_club_cards, 1);
      assert.equal(pruneOfflineRes.pruned_pending_psks, 0, 'Offline prune without force must NOT delete pending_invites');
      assert.equal(pruneOfflineRes.skipped_offline_pending_psks, 1);
      assert.equal(pruneOfflineRes.remaining_pending_psks, 1);
      assert.ok(pruneOfflineRes.warnings.some((w) => w.includes('OFFLINE_PENDING_PSK_PROTECTED')));
      assert.equal(pruneOfflineRes.stale_club_card_html_files.length, 1);
      assert.ok(pruneOfflineRes.warnings.some((w) => w.includes('Clubkarten-HTML')));

      // Explicit forceOfflinePendingPrune: true allows pruning expired pending_invites offline
      const pruneForcedRes = pruneExpiredLocalVaultStores(tmpLocal, now, { forceOfflinePendingPrune: true });
      assert.equal(pruneForcedRes.pruned_pending_psks, 1);
      assert.equal(pruneForcedRes.remaining_pending_psks, 0);
      assert.equal(fs.statSync(path.join(tmpLocal, 'vip-invites-meta.json')).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.join(tmpLocal, 'vip-club-cards.json')).mode & 0o777, 0o600);
      assert.equal(fs.statSync(path.join(tmpLocal, 'user-psks.json')).mode & 0o777, 0o600);
    } finally {
      fs.rmSync(tmpLocal, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 4. Daily D1 hygiene cleanup (0-write probe, burned invites, club_cards, orphan br_%) & local vault prune verified');

  // =========================================================================
  // 5. Custom-Bot Fail-Closed: deactivated/deleted expectedBotId must NEVER fall back to another owner bot
  // =========================================================================
  {
    const ownerChatId = '777123456';
    const disabledBotId = 'cbot_disabled_01';
    const otherActiveBotId = 'cbot_active_02';
    const disabledToken = '100001:TEST_CUSTOM_BOT_TOKEN_DISABLED_00';
    const activeToken = '100002:TEST_CUSTOM_BOT_TOKEN_ACTIVE_0000';

    const encryptFn = evalInSandbox<(e: any, bid: string, tok: string) => Promise<string>>(
      'tpV15EncryptBotTokenAtRest'
    );
    const loadOwnerBotFn = evalInSandbox<(e: any, owner: string, expectedBotId?: string) => Promise<string>>(
      'loadOwnerCustomBotTokenFromD1'
    );

    const encDisabled = await encryptFn(env, disabledBotId, disabledToken);
    const encActive = await encryptFn(env, otherActiveBotId, activeToken);
    const now = Date.now();

    sqlite
      .prepare(
        "INSERT INTO delivery_bots (bot_id, bot_username, zone, owner_chat_id, encrypted_token_b64u, is_active, created_at, updated_at) VALUES (?, 'DisabledBot', 'custom_webhook', ?, ?, 0, ?, ?)"
      )
      .run(disabledBotId, ownerChatId, encDisabled, now, now);
    sqlite
      .prepare(
        "INSERT INTO delivery_bots (bot_id, bot_username, zone, owner_chat_id, encrypted_token_b64u, is_active, created_at, updated_at) VALUES (?, 'ActiveFallbackBot', 'custom_webhook', ?, ?, 1, ?, ?)"
      )
      .run(otherActiveBotId, ownerChatId, encActive, now, now);

    // Explicit disabled bot ID -> MUST fail closed ("") and NEVER return otherActiveBotId's token
    const resDisabled = await loadOwnerBotFn(env, ownerChatId, disabledBotId);
    assert.equal(resDisabled, '', 'Deactivated expectedBotId must return empty string fail-closed');

    // Explicit deleted/non-existent bot ID -> MUST fail closed ("")
    const resDeleted = await loadOwnerBotFn(env, ownerChatId, 'cbot_deleted_99');
    assert.equal(resDeleted, '', 'Deleted expectedBotId must return empty string fail-closed');

    // Explicit active bot ID -> succeeds
    const resExplicitActive = await loadOwnerBotFn(env, ownerChatId, otherActiveBotId);
    assert.equal(resExplicitActive, activeToken, 'Explicit active expectedBotId must decrypt cleanly');

    // Unspecified expectedBotId ("") -> loads owner's most recent active custom_webhook bot
    const resDefaultActive = await loadOwnerBotFn(env, ownerChatId, '');
    assert.equal(resDefaultActive, activeToken, 'Empty expectedBotId may load owner active custom_webhook bot');
  }
  console.log('[PASS] 5. Custom-Bot fail-closed guard (no silent fallback on deactivated/deleted expectedBotId) verified');

  // =========================================================================
  // 6. Hardened user-psks.json (At-Rest Encryption + v1 Migration + Advisory Lock),
  //    Persist-Before-POST Rollback, Paginated Fetch & Orphaned Club-Card Fallback Visibility
  // =========================================================================
  {
    const tmpHard = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-hardened-psk-'));
    try {
      const vaultDir = path.join(tmpHard, 'vault');
      await generateInitialVault(vaultDir, true);

      // Legacy v1 plaintext migration -> encrypted v2 at rest (no plaintext PSK on disk!)
      const secretPsk = new Uint8Array(crypto.randomBytes(32));
      const secretPskB64u = bytesToBase64Url(secretPsk);
      const pskPath = path.join(vaultDir, 'user-psks.json');
      fs.writeFileSync(
        pskPath,
        JSON.stringify({
          version: 1,
          users: {
            br_legacy01: { user_psk_b64u: secretPskB64u, label: 'LegacyUser', bound_at: Date.now(), source: 'v1' },
          },
          pending_invites: {},
        }),
        { mode: 0o600 }
      );
      const loadedLegacy = loadUserPskStore(vaultDir);
      assert.equal(loadedLegacy.users['br_legacy01']?.user_psk_b64u, secretPskB64u);

      // Saving upgrades to tp_user_psks_enc_v2 encrypted at rest
      saveUserPskStore(vaultDir, loadedLegacy, { requireEncrypted: true });
      const rawOnDisk = fs.readFileSync(pskPath, 'utf8');
      assert.ok(!rawOnDisk.includes(secretPskB64u), 'Encrypted user-psks.json MUST NOT contain plaintext user_psk');
      const envJson = JSON.parse(rawOnDisk);
      assert.equal(envJson.format, 'tp_user_psks_enc_v2');
      assert.equal(envJson.alg, 'A256GCM');
      assert.equal(loadUserPskStore(vaultDir).users['br_legacy01']?.user_psk_b64u, secretPskB64u);

      // Advisory lock cleans up stale dead-PID lockfile and supports in-process re-entrancy
      const lockPath = path.join(vaultDir, 'user-psks.json.lock');
      fs.writeFileSync(lockPath, JSON.stringify({ pid: 99999999, token: 'dead', started_at_ms: Date.now() }), { mode: 0o600 });
      const lockResult = withUserPskFileLock(vaultDir, () => withUserPskFileLock(vaultDir, () => 'reentrant_ok'));
      assert.equal(lockResult, 'reentrant_ok');
      assert.equal(fs.existsSync(lockPath), false, 'Advisory lockfile must be unlinked on release');

      // Persist-Before-POST: ambiguous network failure/5xx MUST keep pending PSK;
      // definitive HTTP 4xx rejection MUST roll it back!
      const rollbackInvId = 'inv_rollback_test01';
      const rollbackPsk = new Uint8Array(crypto.randomBytes(32));
      let seenDuringPost = false;
      let postFailed = false;
      try {
        await publishTrustedWelcomeInviteWithPrePersist({
          vaultDir,
          inviteId: rollbackInvId,
          resolvedTargetUh: '',
          userPskBytes: rollbackPsk,
          reusedUserPsk: false,
          label: 'RollbackTest',
          estimatedExpiresAtMs: Date.now() + 3600_000,
          postInvite: async () => {
            seenDuringPost = Boolean(loadUserPskStore(vaultDir).pending_invites[rollbackInvId]);
            throw new Error('SIMULATED_NETWORK_FAILURE');
          },
        });
      } catch (err: any) {
        postFailed = String(err?.message || '').includes('SIMULATED_NETWORK_FAILURE');
      }
      assert.equal(seenDuringPost, true, 'Pending PSK must already be persisted BEFORE POST runs');
      assert.equal(postFailed, true);
      assert.ok(
        loadUserPskStore(vaultDir).pending_invites[rollbackInvId],
        'Ambiguous network failure/timeout must KEEP pre-persisted pending_invites entry for next online sync'
      );

      const rollback4xxId = 'inv_rollback_4xx_01';
      let rejected4xx = false;
      try {
        await publishTrustedWelcomeInviteWithPrePersist({
          vaultDir,
          inviteId: rollback4xxId,
          resolvedTargetUh: '',
          userPskBytes: rollbackPsk,
          reusedUserPsk: false,
          label: 'Rollback4xxTest',
          estimatedExpiresAtMs: Date.now() + 3600_000,
          postInvite: async () => {
            throw new Error('ADMIN_API_ERROR (HTTP 400): {"ok":false,"error":"INVALID_ENVELOPE"}');
          },
        });
      } catch (err: any) {
        rejected4xx = String(err?.message || '').includes('HTTP 400');
      }
      assert.equal(rejected4xx, true);
      assert.equal(
        loadUserPskStore(vaultDir).pending_invites[rollback4xxId],
        undefined,
        'Definitive HTTP 4xx rejection must roll back pre-persisted pending_invites entry'
      );

      // Paginated invite fetch iterates through multiple pages without silent truncation
      const pagedRes = await fetchAllWelcomeInvitesPaginated({
        pageSize: 2,
        fetchPage: async (apiPath) => {
          if (!apiPath.includes('before_invite_id=')) {
            return {
              invites: [{ invite_id: 'inv_p1' }, { invite_id: 'inv_p2' }],
              has_more: true,
              next_cursor: { before_created_at_ms: 1000, before_invite_id: 'inv_p2' },
            };
          }
          return {
            invites: [{ invite_id: 'inv_p3' }],
            has_more: false,
            next_cursor: null,
          };
        },
      });
      assert.equal(pagedRes.truncated, false);
      assert.equal(pagedRes.pagesFetched, 2);
      assert.deepEqual(
        pagedRes.invites.map((r) => r.invite_id),
        ['inv_p1', 'inv_p2', 'inv_p3']
      );

      // formatVisibleClubCardsList: hides _fb when parent exists, exposes orphaned _fb when parent is missing
      const visibleCards = formatVisibleClubCardsList(
        [
          { card_id: 'cc_healthy01', paired_card_id: 'cc_healthy01_fb', user_hash: 'br_111', status: 'active' },
          { card_id: 'cc_healthy01_fb', paired_card_id: 'cc_healthy01', user_hash: 'br_111', status: 'active' },
          { card_id: 'cc_orphan02_fb', paired_card_id: 'cc_orphan02', user_hash: 'br_222', status: 'active' },
        ],
        {},
        {}
      );
      assert.equal(visibleCards.length, 2, 'Healthy _fb hidden, orphaned _fb MUST remain visible');
      const healthy = visibleCards.find((c) => c.card_id === 'cc_healthy01');
      const orphan = visibleCards.find((c) => c.card_id === 'cc_orphan02_fb');
      assert.ok(healthy && healthy.is_orphaned_fallback === false);
      assert.ok(orphan && orphan.is_orphaned_fallback === true);

      // Phase 1.1 (Hole A & B): validateTrustedInvitePolicy guards unbound trusted invites & missing local PSK for existing accounts
      assert.throws(
        () =>
          validateTrustedInvitePolicy({
            deviceTier: 'trusted',
            resolvedTargetUh: '',
            allowNewUnboundAccount: false,
            forceNewPsk: false,
            reusedUserPsk: false,
            serverUsers: [],
          }),
        /TRUSTED_INVITE_REQUIRES_TARGET/,
        'Unbound trusted invite without --allow-new-unbound-account must throw'
      );
      assert.equal(
        validateTrustedInvitePolicy({
          deviceTier: 'trusted',
          resolvedTargetUh: '',
          allowNewUnboundAccount: true,
          forceNewPsk: false,
          reusedUserPsk: false,
          serverUsers: [],
        }).mode,
        'new_unbound'
      );
      assert.equal(
        validateTrustedInvitePolicy({
          deviceTier: 'leaf',
          resolvedTargetUh: '',
          allowNewUnboundAccount: false,
          forceNewPsk: false,
          reusedUserPsk: false,
          serverUsers: [],
        }).mode,
        'leaf'
      );
      const existingUsersCases: Array<Record<string, unknown>> = [
        { user_hash: 'uh_dev', role: 'member', devices: [{ device_id: 'dev_1' }] },
        { user_hash: 'uh_vault', role: 'member', has_recovery_vault: true, devices: [] },
        { user_hash: 'uh_brpw', role: 'member', has_br_password: true, devices: [] },
        { user_hash: 'uh_adm', role: 'admin', devices: [] },
      ];
      for (const u of existingUsersCases) {
        const uh = String(u.user_hash);
        assert.throws(
          () =>
            validateTrustedInvitePolicy({
              deviceTier: 'trusted',
              resolvedTargetUh: uh,
              allowNewUnboundAccount: false,
              forceNewPsk: false,
              reusedUserPsk: false,
              serverUsers: existingUsersCases,
            }),
          /EXISTING_USER_PSK_MISSING_LOCALLY/,
          `Missing local PSK for existing user ${uh} must throw without --force-new-psk`
        );
      }
      const forcedRes = validateTrustedInvitePolicy({
        deviceTier: 'trusted',
        resolvedTargetUh: 'uh_brpw',
        allowNewUnboundAccount: false,
        forceNewPsk: true,
        reusedUserPsk: false,
        serverUsers: existingUsersCases,
      });
      assert.equal(forcedRes.mode, 'forced_new_psk');
      assert.ok(forcedRes.warning && forcedRes.warning.includes('FORCE_NEW_PSK'));
      assert.equal(
        validateTrustedInvitePolicy({
          deviceTier: 'trusted',
          resolvedTargetUh: 'uh_dev',
          allowNewUnboundAccount: false,
          forceNewPsk: false,
          reusedUserPsk: true,
          serverUsers: existingUsersCases,
        }).mode,
        'reused_target_psk'
      );
      assert.equal(
        validateTrustedInvitePolicy({
          deviceTier: 'trusted',
          resolvedTargetUh: 'uh_brand_new',
          allowNewUnboundAccount: false,
          forceNewPsk: false,
          reusedUserPsk: false,
          serverUsers: existingUsersCases,
        }).mode,
        'new_target_psk'
      );

      // Verify Flatpak passes --allow-new-unbound-account for unbound trusted invites and translates new CLI error codes
      const mixinVipKeysSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'tools/teleport-setup-flatpak/app/studio_modules/mixin_vip_keys.py'),
        'utf8'
      );
      assert.ok(
        mixinVipKeysSrc.includes('"--allow-new-unbound-account"'),
        'Flatpak create-vip-invite must pass --allow-new-unbound-account when unbound trusted invite is requested'
      );
      const diagSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'tools/teleport-setup-flatpak/app/studio_modules/helpers_diagnostics.py'),
        'utf8'
      );
      assert.ok(diagSrc.includes('TRUSTED_INVITE_'), 'helpers_diagnostics.py must translate TRUSTED_INVITE_REQUIRES_TARGET');
      assert.ok(diagSrc.includes('EXISTING_USER_PSK_'), 'helpers_diagnostics.py must translate EXISTING_USER_PSK_MISSING_LOCALLY');
      assert.ok(diagSrc.includes('TRUSTED_INVITE_REQUIRES_'), 'helpers_diagnostics.py must translate TRUSTED_INVITE_REQUIRES_LIVE_PAIRING');
    } finally {
      fs.rmSync(tmpHard, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 6. Hardened user-psks.json (at-rest AES-256-GCM + lock + persist-before-POST rollback), paginated sync & orphan _fb visibility verified');

  // =========================================================================
  // 7. Post-Audit Edge Cases:
  //    - br_... -> Telegram PSK reconciliation (invite, club card & reg_mac_b64u fallback)
  //    - Control Panel onboarded_key_version -> has_current_key_envelope (Aktiv vs Wartet on rotation)
  //    - Monotonic revision_id SQL guards & Flatpak partial-head / --vault-dir contracts
  // =========================================================================
  {
    const tmpAudit = fs.mkdtempSync(path.join(os.tmpdir(), 'tp-audit-edge-'));
    try {
      const vaultDir = path.join(tmpAudit, 'vault');
      await generateInitialVault(vaultDir, true);

      // 7a. Welcome Invite claimed as br_... -> synced -> later linked to Telegram (tgUh7a)
      const invId7a = `inv_${crypto.randomBytes(6).toString('hex')}`;
      const psk7a = new Uint8Array(crypto.randomBytes(32));
      const psk7aB64u = bytesToBase64Url(psk7a);
      const brUh7a = `br_${crypto.randomBytes(14).toString('hex')}`;
      const tgUh7a = 'uh_telegram_linked_7a_0001';

      persistPendingTrustedInvitePsk(
        vaultDir,
        invId7a,
        psk7a,
        'Max_BrToTg',
        Date.now() + 3600_000
      );

      // Step 1: Studio syncs while user is still br_... -> binds brUh7a and cleans up pending_invites
      const syncBrRes = syncPendingTrustedInvitePsks({
        vaultDir,
        serverInvites: [{ invite_id: invId7a, status: 'completed', target_user_hash: brUh7a }],
      });
      assert.equal(syncBrRes.boundUsers.length, 1);
      assert.equal(loadUserPskStore(vaultDir).users[brUh7a]?.user_psk_b64u, psk7aB64u);
      assert.equal(loadUserPskStore(vaultDir).pending_invites[invId7a], undefined);

      // Step 2: User subsequently links Telegram -> store.users[br_...] (via source vip_welcome_trusted:<id>)
      // reconciles to store.users[tgUh7a] automatically!
      const syncTgRes = syncPendingTrustedInvitePsks({
        vaultDir,
        serverInvites: [{ invite_id: invId7a, status: 'completed', target_user_hash: tgUh7a }],
      });
      assert.equal(syncTgRes.boundUsers.length, 1);
      assert.equal(syncTgRes.boundUsers[0]?.user_hash, tgUh7a);
      assert.equal(loadUserPskStore(vaultDir).users[tgUh7a]?.user_psk_b64u, psk7aB64u);

      // 7b. Club Card retroactive br_... -> Telegram PSK migration + verifyAndBindDirectory reg_mac_b64u fallback
      const cardId7b = 'cc_br_to_tg_01';
      const brUh7b = `br_${crypto.randomBytes(14).toString('hex')}`;
      const tgUh7b = 'uh_telegram_linked_7b_0002';
      const psk7b = new Uint8Array(crypto.randomBytes(32));
      const psk7bB64u = bytesToBase64Url(psk7b);
      const st7b = loadUserPskStore(vaultDir);
      st7b.users[brUh7b] = {
        user_psk_b64u: psk7bB64u,
        label: 'ClubCardMigrated',
        bound_at: Date.now(),
        source: `vip_club_card_trusted:${cardId7b}`,
      };
      saveUserPskStore(vaultDir, st7b);

      const syncCardTg = syncPendingTrustedClubCardPsks({
        vaultDir,
        serverCards: [{ card_id: cardId7b, status: 'active', user_hash: tgUh7b, claims_count: 1 }],
      });
      assert.equal(syncCardTg.boundUsers.length, 1);
      assert.equal(loadUserPskStore(vaultDir).users[tgUh7b]?.user_psk_b64u, psk7bB64u);

      // Live-Pairing br_... -> Telegram migration matched cryptographically via reg_mac_b64u
      const brUhLive = `br_${crypto.randomBytes(14).toString('hex')}`;
      const tgUhLive = 'uh_telegram_livepair_7b_0003';
      const pskLive = new Uint8Array(crypto.randomBytes(32));
      const pskLiveB64u = bytesToBase64Url(pskLive);
      const stLive = loadUserPskStore(vaultDir);
      stLive.users[brUhLive] = {
        user_psk_b64u: pskLiveB64u,
        label: 'LivePairMigrated',
        bound_at: Date.now(),
        source: 'live_pairing_trusted',
      };
      saveUserPskStore(vaultDir, stLive);

      const devLive = genClientDeviceKeys('dev_live_mig_01');
      const regMacLive = await computeInviteRegMacB64u({
        userPsk32: pskLive,
        deviceId: devLive.deviceId,
        devicePubKeyB64u: devLive.edPubB64u,
        deviceEncPubKeyB64u: devLive.xPubB64u,
        adminEd25519PubKeyB64u: adminPubB64u,
      });
      const bindDirRes = await verifyAndBindDirectory({
        vaultDir,
        adminPubKeyB64u: adminPubB64u,
        rawDirectory: {
          current_key_version: 1,
          users: [
            {
              user_hash: tgUhLive,
              role: 'trusted',
              status: 'active',
              devices: [
                {
                  device_id: devLive.deviceId,
                  platform: 'web',
                  device_name: 'MigratedBrowser',
                  device_tier: 'trusted',
                  device_pubkey_b64u: devLive.edPubB64u,
                  enc_pub_key: devLive.xPubB64u,
                  enc_key_sig_b64u: devLive.encKeySigB64u,
                  reg_mac_b64u: regMacLive,
                  is_revoked: false,
                },
              ],
            },
          ],
        },
      });
      assert.ok(bindDirRes.newlyBoundUsers.includes(tgUhLive));
      assert.equal(loadUserPskStore(vaultDir).users[tgUhLive]?.user_psk_b64u, pskLiveB64u);

      // 7c. Control Panel status pill truth: VIP-invite device gets onboarded_key_version -> has_current_key_envelope=true,
      //     and flips to false ("Wartet") when current_key_version rotates until new envelope is granted
      const invId7c = `inv_${crypto.randomBytes(6).toString('hex')}`;
      const code7c = generateVipInviteCode16();
      const psk7c = new Uint8Array(crypto.randomBytes(32));
      const sealed7c = await sealWelcomeEnvelopeV1({
        inviteId: invId7c,
        code16: code7c,
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'trusted',
          app_keys: { '1': liveAppKeyB64u },
          active_app_key_version: 1,
          user_key_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))),
          user_psk_b64u: bytesToBase64Url(psk7c),
          admin_ed25519_pubkey: adminPubB64u,
        },
      });
      const create7c = await callWorker('POST', '/api/v1/admin/welcome-invites', {
        adminSign: true,
        body: {
          invite_id: invId7c,
          claim_token_hash_b64u: sealed7c.claimTokenHashB64u,
          envelope_b64u: sealed7c.envelopeB64u,
          role: 'vip',
          device_tier: 'trusted',
          expires_in_hours: 24,
        },
      });
      assert.equal(create7c.status, 200);

      const dev7c = genClientDeviceKeys('dev_cockpit_pill_7c');
      const derived7c = await deriveWelcomeEnvelopeKeys(normalizeVipInviteCode16(code7c), invId7c);
      const claim7c = await callWorker('POST', '/api/v1/welcome/claim', {
        body: {
          invite_id: invId7c,
          claim_token_b64u: derived7c.claimTokenB64u,
          device_id: dev7c.deviceId,
          device_pubkey_b64u: dev7c.edPubB64u,
          enc_pub_key: dev7c.xPubB64u,
          enc_key_sig_b64u: dev7c.encKeySigB64u,
          platform: 'web',
          device_name: 'CockpitPillBrowser',
        },
      });
      assert.equal(claim7c.status, 200);
      const regMac7c = await computeInviteRegMacB64u({
        userPsk32: psk7c,
        deviceId: dev7c.deviceId,
        devicePubKeyB64u: dev7c.edPubB64u,
        deviceEncPubKeyB64u: dev7c.xPubB64u,
        adminEd25519PubKeyB64u: adminPubB64u,
      });
      const ack7c = await callWorker('POST', '/api/v1/welcome/ack', {
        headers: { Authorization: `Bearer ${claim7c.json.session_token}` },
        body: {
          invite_id: invId7c,
          device_id: dev7c.deviceId,
          claim_token_b64u: derived7c.claimTokenB64u,
          active_key_version: 1,
          reg_mac_b64u: regMac7c,
        },
      });
      assert.equal(ack7c.status, 200);

      const dirV1 = await callWorker('GET', '/api/v1/admin/devices-directory?include_all=1', { adminSign: true });
      assert.equal(dirV1.status, 200);
      const u7cV1 = (dirV1.json.users as any[]).find((u) => u.user_hash === claim7c.json.user_hash);
      assert.ok(u7cV1, 'Claimed user must appear in devices-directory');
      const d7cV1 = u7cV1.devices.find((d: any) => d.device_id === dev7c.deviceId);
      assert.equal(d7cV1.has_current_key_envelope, true, 'Fresh VIP-invite device MUST show active (has_current_key_envelope=true)');
      assert.equal(d7cV1.reg_mac_b64u, regMac7c, 'welcome/ack must persist reg_mac_b64u for trusted device');

      // Bump system_meta.current_key_version to 2 -> device must flip to waiting (has_current_key_envelope=false)
      sqlite.prepare('UPDATE system_meta SET current_key_version = 2 WHERE id = 1').run();
      const dirV2 = await callWorker('GET', '/api/v1/admin/devices-directory?include_all=1', { adminSign: true });
      const u7cV2 = (dirV2.json.users as any[]).find((u) => u.user_hash === claim7c.json.user_hash);
      const d7cV2 = u7cV2.devices.find((d: any) => d.device_id === dev7c.deviceId);
      assert.equal(d7cV2.has_current_key_envelope, false, 'After key rotation to v2 without v2 envelope, device must flip to waiting');

      // 7c-2 (L1): An OLD v1 invite created before rotation to v2 MUST record onboarded_key_version=1 when claimed during v2
      //            so Control Panel truthfully shows "Wartet" (NOT fake "Aktiv"!)
      const invOldV1Id = `inv_${crypto.randomBytes(6).toString('hex')}`;
      const codeOldV1 = generateVipInviteCode16();
      const sealedOldV1 = await sealWelcomeEnvelopeV1({
        inviteId: invOldV1Id,
        code16: codeOldV1,
        payload: {
          schema: 1,
          role: 'vip',
          device_tier: 'leaf',
          app_keys: { '1': liveAppKeyB64u },
          active_app_key_version: 1,
          user_key_b64u: bytesToBase64Url(new Uint8Array(crypto.randomBytes(32))),
          admin_ed25519_pubkey: adminPubB64u,
        },
      });
      const createOldV1 = await callWorker('POST', '/api/v1/admin/welcome-invites', {
        adminSign: true,
        body: {
          invite_id: invOldV1Id,
          claim_token_hash_b64u: sealedOldV1.claimTokenHashB64u,
          envelope_b64u: sealedOldV1.envelopeB64u,
          role: 'vip',
          device_tier: 'leaf',
          key_version: 1,
          expires_in_hours: 24,
        },
      });
      assert.equal(createOldV1.status, 200);
      const devOldV1 = genClientDeviceKeys('dev_old_v1_during_v2');
      const derivedOldV1 = await deriveWelcomeEnvelopeKeys(normalizeVipInviteCode16(codeOldV1), invOldV1Id);
      const claimOldV1 = await callWorker('POST', '/api/v1/welcome/claim', {
        body: {
          invite_id: invOldV1Id,
          claim_token_b64u: derivedOldV1.claimTokenB64u,
          device_id: devOldV1.deviceId,
          device_pubkey_b64u: devOldV1.edPubB64u,
          enc_pub_key: devOldV1.xPubB64u,
          enc_key_sig_b64u: devOldV1.encKeySigB64u,
          platform: 'web',
          device_name: 'OldV1InviteBrowser',
        },
      });
      assert.equal(claimOldV1.status, 200);
      const dirOldV1 = await callWorker('GET', '/api/v1/admin/devices-directory?include_all=1', { adminSign: true });
      const uOldV1 = (dirOldV1.json.users as any[]).find((u) => u.user_hash === claimOldV1.json.user_hash);
      const dOldV1 = uOldV1.devices.find((d: any) => d.device_id === devOldV1.deviceId);
      assert.equal(dOldV1.onboarded_key_version, 1, 'Claiming a v1 invite during v2 must record onboarded_key_version=1');
      assert.equal(dOldV1.has_current_key_envelope, false, 'Device with only v1 key during v2 MUST show waiting, never fake active');
      sqlite.prepare('UPDATE system_meta SET current_key_version = 1 WHERE id = 1').run();

      // 7c-3 (L2): POST /api/v1/account/link-telegram onto an ALREADY-INITIALIZED Telegram account (existing device)
      //            MUST return 409 TARGET_ACCOUNT_ALREADY_INITIALIZED to prevent cryptographic Split-Brain!
      const initTgId = '998877661';
      const computeUhFn = evalInSandbox<(e: any, tgId: string) => Promise<string>>('tpV1ComputeUserHash');
      const initTgUh = await computeUhFn(env, initTgId);
      const nowLink = Date.now();
      const existingTgDev = genClientDeviceKeys('dev_tg_already_init_01');
      sqlite
        .prepare(
          "INSERT OR REPLACE INTO allowed_users (user_hash, role, status, is_vip, created_at, updated_at) VALUES (?, 'trusted', 'active', 1, ?, ?)"
        )
        .run(initTgUh, nowLink, nowLink);
      sqlite
        .prepare(
          "INSERT OR REPLACE INTO user_devices (user_hash, device_id, platform, device_name, device_pubkey_b64u, enc_pub_key, enc_key_sig_b64u, wrapped_user_key_b64u, device_tier, onboarded_key_version, revoked_by_admin, revoked_at, last_seen_at, created_at) VALUES (?, ?, 'web', 'ExistingPhone', ?, ?, ?, '', 'trusted', 1, 0, NULL, ?, ?)"
        )
        .run(
          initTgUh,
          existingTgDev.deviceId,
          existingTgDev.edPubB64u,
          existingTgDev.xPubB64u,
          existingTgDev.encKeySigB64u,
          nowLink,
          nowLink
        );
      const signTmaTokFn = evalInSandbox<(e: any, kind: string, payload: any) => Promise<string>>('tpV1SignToken');
      const existingTgSessTok = await signTmaTokFn(env, 'tp1s', {
        uh: initTgUh,
        role: 'trusted',
        vip: 1,
        did: existingTgDev.deviceId,
        tma: 1,
        exp: nowLink + 3600_000,
      });
      const linkConflictBody = { session_token: existingTgSessTok };
      const linkConflictRaw = JSON.stringify(linkConflictBody);
      const linkConflictTs = String(Date.now());
      const linkConflictSig = bytesToBase64Url(
        ed25519SignRaw(
          dev7c.edSeed,
          new TextEncoder().encode(
            `TP_DEV_AUTH_V2\nPOST\n/api/v1/account/link-telegram\n${dev7c.deviceId}\n${linkConflictTs}\n${sha256HexSync(linkConflictRaw)}`
          )
        )
      );
      const linkConflictRes = await callWorker('POST', '/api/v1/account/link-telegram', {
        headers: {
          'X-Device-Id': dev7c.deviceId,
          'X-TP-Device-Id': dev7c.deviceId,
          'X-TP-Timestamp': linkConflictTs,
          'X-TP-Signature': linkConflictSig,
          'X-TP-Body-SHA256': sha256HexSync(linkConflictRaw),
          Authorization: `Bearer ${existingTgSessTok}`,
          'X-Teleport-Session': existingTgSessTok,
        },
        body: linkConflictBody,
      });
      assert.equal(
        linkConflictRes.status,
        409,
        `link-telegram onto already-initialized TG account must return 409, got ${linkConflictRes.status}: ${linkConflictRes.text}`
      );
      assert.equal(linkConflictRes.json.error, 'TARGET_ACCOUNT_ALREADY_INITIALIZED');
      assert.equal(linkConflictRes.json.requires_live_pairing, true);

      // 7d. Verify Flatpak partial-update SQL monotonicity & --vault-dir contracts
      const importBulkSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'import-catalog-bulk.ts'), 'utf8');
      assert.ok(
        importBulkSrc.includes('WHERE excluded.revision_id >= media_catalog.revision_id'),
        'import-catalog-bulk.ts must guard media_catalog upserts with monotonic revision_id check'
      );
      assert.ok(
        importBulkSrc.includes('WHERE excluded.revision_id >= media_sources.revision_id'),
        'import-catalog-bulk.ts must guard media_sources upserts with monotonic revision_id check'
      );
      const schedUploadSrc = fs.readFileSync(path.join(REPO_ROOT, 'scripts', 'scheduled-catalog-upload.mjs'), 'utf8');
      const mixinImportSrc = fs.readFileSync(
        path.join(REPO_ROOT, 'tools', 'teleport-setup-flatpak', 'app', 'studio_modules', 'mixin_import_r2.py'),
        'utf8'
      );
      assert.ok(schedUploadSrc.includes("'--vault-dir'") && schedUploadSrc.includes('effective_head_rev'));
      assert.ok(mixinImportSrc.includes('"--vault-dir"') && mixinImportSrc.includes('effective_head_rev'));
    } finally {
      fs.rmSync(tmpAudit, { recursive: true, force: true });
    }
  }
  console.log('[PASS] 7. Post-audit br_->Telegram PSK reconciliation, Control Panel onboarded_key_version & partial-update SQL guards verified');
}

runTests().catch((err) => {
  console.error('[FAIL] flatpak-invite-e2e.test.ts:', err);
  process.exit(1);
});
