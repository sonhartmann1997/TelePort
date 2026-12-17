#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed25519 } from '@noble/curves/ed25519';
import {
  assertRawKeyBytes32,
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  decryptGcmV2Envelope,
  deriveDevicePsk,
  wrapKeyEnvelopeV2,
} from '../src/crypto/teleport-crypto-v2';
import { buildHydraFailoverAnchorTp1 } from '../src/crypto/teleport-admin-client';
import {
  buildSignedEmergencyCatalogSnapshot,
  combineSecretShamirGf256,
  splitSecretShamirGf256,
} from '../src/crypto/teleport-v15-recovery';

/**
 * TelePort V1.4-Final — Local Zero-Knowledge Signed Admin CLI (`X-Admin-Sig`).
 *
 * Implements CONTRACT.md §5.1 #3 & §6.2 #3 locally without exposing the Admin Private Key
 * to Cloudflare Worker origins:
 * - Signs every `/api/v1/admin/*` request locally with `admin_ed25519_private.key` (0600)
 * - Supports: list-devices, upsert-user, grant-all-devices, rotate-key-version, set-webhook
 * - Zeroes private key buffers in `finally`.
 */

interface SignedRequestResult {
  status: number;
  ok: boolean;
  data: Record<string, unknown>;
}

function readLocalKey32(filePath: string, label: string): Uint8Array {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved)) {
    throw new Error(`KEY_FILE_NOT_FOUND (${label}): ${resolved}`);
  }
  const raw = fs.readFileSync(resolved, 'utf8').trim();
  const bytes = base64UrlToBytes(raw);
  assertRawKeyBytes32(bytes, label);
  return bytes;
}

async function signedAdminFetch(opts: {
  workerUrl: string;
  method: 'GET' | 'POST';
  apiPath: string;
  body?: unknown;
  adminPrivKey32: Uint8Array;
}): Promise<SignedRequestResult> {
  const baseUrl = opts.workerUrl.trim().replace(/\/+$/, '');
  const fullUrl = new URL(`${baseUrl}${opts.apiPath}`);
  const rawBody = opts.body !== undefined ? JSON.stringify(opts.body) : '';
  const bodySha256 = crypto.createHash('sha256').update(rawBody, 'utf8').digest('hex');
  const ts = String(Date.now());
  const nonce = `cli_${bytesToHex(new Uint8Array(crypto.randomBytes(12)))}`;

  // Canonical CONTRACT.md §5.1 #3 string: METHOD\npathname+search\nsha256(body)\ntimestamp\nnonce
  const canonical = [opts.method, fullUrl.pathname + fullUrl.search, bodySha256, ts, nonce].join('\n');
  const sigBytes = ed25519.sign(new TextEncoder().encode(canonical), opts.adminPrivKey32);
  const sigB64u = bytesToBase64Url(sigBytes);

  const headers: Record<string, string> = {
    'X-Admin-Timestamp': ts,
    'X-Admin-Nonce': nonce,
    'X-Admin-Signature': sigB64u,
    'X-Admin-Sig': sigB64u,
  };
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }

  const res = await fetch(fullUrl.toString(), {
    method: opts.method,
    headers,
    body: opts.body !== undefined ? rawBody : undefined,
  });
  const text = await res.text();
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(text) as Record<string, unknown>;
  } catch {
    data = { raw: text };
  }
  if (!res.ok) {
    throw new Error(`ADMIN_API_ERROR (HTTP ${res.status}): ${JSON.stringify(data)}`);
  }
  return { status: res.status, ok: res.ok, data };
}

async function main() {
  const args = process.argv.slice(2);
  const sub = args[0] ?? '';
  const defaultVaultDir = path.join(os.homedir(), '.local', 'share', 'teleport-setup', 'vault');

  let workerUrl = '';
  let vaultDir = defaultVaultDir;
  let tgId = '';
  let userHashArg = '';
  let role = 'member';
  let status = 'active';
  let statusExplicit = false;
  let wishId = '';
  let passId = '';
  let botId = '';
  let botUsername = '';
  let botMode = 'delivery';
  let zone = 'eu-central';
  let channelsCsv = '';
  let peerOrigin = '';
  let rawToken = '';
  let proposalId = '';
  let decision = 'approved';
  let standbyUrlsCsv = '';
  let beaconChatId = '';
  let outFile = '';
  let inFile = '';
  let sharesCount = 3;
  let thresholdCount = 2;
  let forceFlag = false;
  let inviteLabel = '';
  let maxUses = 1;
  let expiresHours = 72;
  let tokenHash = '';

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--worker-url') workerUrl = args[++i] ?? '';
    else if (a === '--vault-dir') vaultDir = args[++i] ?? defaultVaultDir;
    else if (a === '--tg-id') tgId = args[++i] ?? '';
    else if (a === '--user-hash') userHashArg = args[++i] ?? '';
    else if (a === '--role') role = args[++i] ?? 'member';
    else if (a === '--status') {
      status = args[++i] ?? 'active';
      statusExplicit = true;
    } else if (a === '--wish-id') wishId = args[++i] ?? '';
    else if (a === '--pass-id') passId = args[++i] ?? '';
    else if (a === '--bot-id') botId = args[++i] ?? '';
    else if (a === '--bot-username') botUsername = args[++i] ?? '';
    else if (a === '--mode') botMode = args[++i] ?? 'delivery';
    else if (a === '--zone') zone = args[++i] ?? 'eu-central';
    else if (a === '--channels') channelsCsv = args[++i] ?? '';
    else if (a === '--peer-origin') peerOrigin = args[++i] ?? '';
    else if (a === '--raw-token') rawToken = args[++i] ?? '';
    else if (a === '--proposal-id') proposalId = args[++i] ?? '';
    else if (a === '--decision') decision = args[++i] ?? 'approved';
    else if (a === '--standby-urls') standbyUrlsCsv = args[++i] ?? '';
    else if (a === '--beacon-chat-id') beaconChatId = args[++i] ?? '';
    else if (a === '--out') outFile = args[++i] ?? '';
    else if (a === '--in' || a === '--shares-file') inFile = args[++i] ?? '';
    else if (a === '--shares') sharesCount = Number(args[++i] ?? 3) || 3;
    else if (a === '--threshold') thresholdCount = Number(args[++i] ?? 2) || 2;
    else if (a === '--force') forceFlag = true;
    else if (a === '--label') inviteLabel = args[++i] ?? '';
    else if (a === '--max-uses') maxUses = Number(args[++i] ?? 1) || 1;
    else if (a === '--expires-hours') expiresHours = Number(args[++i] ?? 72) || 72;
    else if (a === '--token-hash') tokenHash = args[++i] ?? '';
  }

  // Offline Shamir commands do not require --worker-url
  if (sub === 'shamir-split') {
    const adminB64u = bytesToBase64Url(readLocalKey32(path.join(vaultDir, 'admin_ed25519_private.key'), 'admin_ed25519_private'));
    const liveB64u = bytesToBase64Url(readLocalKey32(path.join(vaultDir, 'live_app_key.key'), 'live_app_key'));
    const pskB64u = bytesToBase64Url(readLocalKey32(path.join(vaultDir, 'user_psk.key'), 'user_psk'));
    const bundleBytes = new TextEncoder().encode(JSON.stringify({ a: adminB64u, l: liveB64u, p: pskB64u }));
    try {
      const shares = await splitSecretShamirGf256(bundleBytes, sharesCount, thresholdCount);
      if (outFile) {
        const dest = path.resolve(outFile);
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, shares.join('\n') + '\n', { mode: 0o600 });
        fs.chmodSync(dest, 0o600);
      }
      console.log(
        JSON.stringify(
          {
            ok: true,
            total: sharesCount,
            threshold: thresholdCount,
            out_file: outFile || null,
            ...(outFile ? { saved_shares_count: shares.length } : { shares }),
          },
          null,
          2
        )
      );
    } finally {
      bundleBytes.fill(0);
    }
    return;
  }

  if (sub === 'shamir-recover') {
    if (!inFile || !fs.existsSync(path.resolve(inFile))) {
      throw new Error('SHARES_FILE_NOT_FOUND: Pass --shares-file <path>');
    }
    const rawLines = fs
      .readFileSync(path.resolve(inFile), 'utf8')
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('TPSHAMIR1.'));
    const recovered = await combineSecretShamirGf256(rawLines);
    try {
      const parsed = JSON.parse(new TextDecoder().decode(recovered)) as { a?: string; l?: string; p?: string };
      if (!parsed.a || !parsed.l || !parsed.p) {
        throw new Error('RECOVERED_PAYLOAD_INCOMPLETE');
      }
      fs.mkdirSync(vaultDir, { recursive: true, mode: 0o700 });
      const write0600 = (name: string, val: string) => {
        const target = path.join(vaultDir, name);
        const tmp = `${target}.tmp`;
        fs.writeFileSync(tmp, `${val.trim()}\n`, { mode: 0o600 });
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, target);
      };
      write0600('admin_ed25519_private.key', parsed.a);
      write0600('live_app_key.key', parsed.l);
      write0600('user_psk.key', parsed.p);
      const adminPubBytes = ed25519.getPublicKey(base64UrlToBytes(parsed.a));
      write0600('admin_ed25519_public.key', bytesToBase64Url(adminPubBytes));
      console.log(JSON.stringify({ ok: true, vault_dir: vaultDir, restored_files: ['admin_ed25519_private.key', 'admin_ed25519_public.key', 'live_app_key.key', 'user_psk.key'] }, null, 2));
    } finally {
      recovered.fill(0);
    }
    return;
  }

  if (!workerUrl || !workerUrl.startsWith('https://')) {
    throw new Error('MISSING_WORKER_URL: Pass --worker-url https://<your-worker>.workers.dev');
  }

  // Telegram setWebhook helper (does not require Ed25519 private key)
  if (sub === 'set-webhook') {
    const secretsFile = path.join(vaultDir, 'cloudflare-worker-secrets.json');
    const secData = JSON.parse(fs.readFileSync(secretsFile, 'utf8')) as Record<string, string>;
    const webhookSecret = String(secData.WEBHOOK_SECRET ?? '').trim();
    if (!webhookSecret) {
      throw new Error('WEBHOOK_SECRET_MISSING in cloudflare-worker-secrets.json');
    }
    const cleanWorkerUrl = workerUrl.replace(/\/+$/, '');
    const botToken = (process.env.TP_SETUP_BOT_TOKEN ?? '').trim();
    if (!botToken) {
      // Auto-Fill fallback: use Worker's /setwebhook endpoint authenticated via WEBHOOK_SECRET
      const res = await fetch(`${cleanWorkerUrl}/setwebhook`, {
        method: 'POST',
        headers: { 'X-Telegram-Bot-Api-Secret-Token': webhookSecret },
      });
      const out = (await res.json()) as Record<string, unknown>;
      if (!res.ok || !out.ok) {
        throw new Error(`WORKER_SET_WEBHOOK_FAILED (HTTP ${res.status}): ${JSON.stringify(out)}`);
      }
      console.log(JSON.stringify(out, null, 2));
      return;
    }
    const hookUrl = `${cleanWorkerUrl}/webhook`;
    const res = await fetch(`https://api.telegram.org/bot${botToken}/setWebhook`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: hookUrl, secret_token: webhookSecret }),
    });
    const out = (await res.json()) as Record<string, unknown>;
    if (!res.ok || !out.ok) {
      throw new Error(`TELEGRAM_SET_WEBHOOK_FAILED: ${JSON.stringify(out)}`);
    }
    console.log(JSON.stringify({ ok: true, webhook_url: hookUrl, telegram_response: out }, null, 2));
    return;
  }

  const adminPriv = readLocalKey32(path.join(vaultDir, 'admin_ed25519_private.key'), 'admin_ed25519_private');
  try {
    if (sub === 'list-devices') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/devices-directory',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'upsert-user') {
      if (!tgId && !userHashArg) {
        throw new Error('MISSING_USER_ID: Pass --tg-id <telegram_id> or --user-hash <hash>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/users',
        body: {
          ...(tgId ? { tg_user_id: tgId } : {}),
          ...(userHashArg ? { user_hash: userHashArg } : {}),
          role,
          status,
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'grant-all-devices') {
      const liveAppKey = readLocalKey32(path.join(vaultDir, 'live_app_key.key'), 'live_app_key');
      const userPsk = readLocalKey32(path.join(vaultDir, 'user_psk.key'), 'user_psk');
      try {
        const dir = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/devices-directory',
          adminPrivKey32: adminPriv,
        });
        const kv = Number(dir.data.current_key_version ?? 1);
        const devices = (Array.isArray(dir.data.devices) ? dir.data.devices : []) as Array<{
          user_hash: string;
          device_id: string;
          enc_pub_key: string;
        }>;
        const envelopes: Array<{ user_hash: string; device_id: string; key_version: number; wrapped_app_key_b64u: string }> = [];
        for (const dev of devices) {
          if (!dev.enc_pub_key || dev.enc_pub_key.length !== 43) continue;
          const devPsk = await deriveDevicePsk(userPsk, dev.user_hash, dev.device_id);
          const wrapped = await wrapKeyEnvelopeV2({
            plaintextKeyBytes: liveAppKey,
            recipientEncPubB64u: dev.enc_pub_key,
            activePsk32: devPsk,
            userHash: dev.user_hash,
            deviceId: dev.device_id,
            keySlot: String(kv),
          });
          devPsk.fill(0);
          envelopes.push({
            user_hash: dev.user_hash,
            device_id: dev.device_id,
            key_version: kv,
            wrapped_app_key_b64u: wrapped,
          });
        }
        if (envelopes.length === 0) {
          console.log(JSON.stringify({ ok: true, granted: 0, message: 'Keine aktiven Geräte mit X25519-Key gefunden.' }, null, 2));
          return;
        }
        // Paginate <= 30 envelopes per Worker request (CONTRACT §1.1)
        let totalGranted = 0;
        for (let i = 0; i < envelopes.length; i += 30) {
          const slice = envelopes.slice(i, i + 30);
          await signedAdminFetch({
            workerUrl,
            method: 'POST',
            apiPath: '/api/v1/admin/envelopes/grant',
            body: { envelopes: slice },
            adminPrivKey32: adminPriv,
          });
          totalGranted += slice.length;
        }
        console.log(JSON.stringify({ ok: true, key_version: kv, granted_devices: totalGranted }, null, 2));
      } finally {
        liveAppKey.fill(0);
        userPsk.fill(0);
      }
      return;
    }

    if (sub === 'rotate-key-version') {
      const userPsk = readLocalKey32(path.join(vaultDir, 'user_psk.key'), 'user_psk');
      const newAppKey = new Uint8Array(crypto.randomBytes(32));
      try {
        const dir = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/devices-directory',
          adminPrivKey32: adminPriv,
        });
        const nextKv = Number(dir.data.current_key_version ?? 1) + 1;
        const devices = (Array.isArray(dir.data.devices) ? dir.data.devices : []) as Array<{
          user_hash: string;
          device_id: string;
          enc_pub_key: string;
        }>;
        const staged: Array<{ user_hash: string; device_id: string; wrapped_app_key_b64u: string }> = [];
        for (const dev of devices) {
          if (!dev.enc_pub_key || dev.enc_pub_key.length !== 43) {
            throw new Error(`DEVICE_MISSING_X25519_KEY: ${dev.device_id}`);
          }
          const devPsk = await deriveDevicePsk(userPsk, dev.user_hash, dev.device_id);
          const wrapped = await wrapKeyEnvelopeV2({
            plaintextKeyBytes: newAppKey,
            recipientEncPubB64u: dev.enc_pub_key,
            activePsk32: devPsk,
            userHash: dev.user_hash,
            deviceId: dev.device_id,
            keySlot: String(nextKv),
          });
          devPsk.fill(0);
          staged.push({
            user_hash: dev.user_hash,
            device_id: dev.device_id,
            wrapped_app_key_b64u: wrapped,
          });
        }
        // Phase 1: Stage envelopes in batches <= 30
        for (let i = 0; i < staged.length; i += 30) {
          await signedAdminFetch({
            workerUrl,
            method: 'POST',
            apiPath: '/api/v1/admin/key-rotation',
            body: { phase: 'stage', key_version: nextKv, envelopes: staged.slice(i, i + 30) },
            adminPrivKey32: adminPriv,
          });
        }
        // Phase 2: Atomic Commit
        const commitRes = await signedAdminFetch({
          workerUrl,
          method: 'POST',
          apiPath: '/api/v1/admin/key-rotation',
          body: { phase: 'commit', key_version: nextKv, min_write_key_version: nextKv },
          adminPrivKey32: adminPriv,
        });
        // Persist new live_app_key.key locally (0600) + keep archive copy of old key
        const liveKeyPath = path.join(vaultDir, 'live_app_key.key');
        if (fs.existsSync(liveKeyPath)) {
          fs.copyFileSync(liveKeyPath, path.join(vaultDir, `live_app_key.v${nextKv - 1}.bak`));
          fs.chmodSync(path.join(vaultDir, `live_app_key.v${nextKv - 1}.bak`), 0o600);
        }
        const tmp = `${liveKeyPath}.tmp`;
        fs.writeFileSync(tmp, `${bytesToBase64Url(newAppKey)}\n`, { mode: 0o600 });
        fs.chmodSync(tmp, 0o600);
        fs.renameSync(tmp, liveKeyPath);
        console.log(JSON.stringify({ ok: true, rotated_to_key_version: nextKv, devices_updated: staged.length, commit: commitRes.data }, null, 2));
      } finally {
        userPsk.fill(0);
        newAppKey.fill(0);
      }
      return;
    }

    if (sub === 'bot-auto-setup') {
      const liveAppKey = readLocalKey32(path.join(vaultDir, 'live_app_key.key'), 'live_app_key');
      try {
        const dir = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/devices-directory',
          adminPrivKey32: adminPriv,
        });
        const kv = Math.max(1, Number(dir.data.current_key_version ?? 1));
        const cleanPrimary = workerUrl.trim().replace(/\/+$/, '');
        const extraOrigins = standbyUrlsCsv
          .split(/[,\s]+/)
          .map((s) => s.trim().replace(/\/+$/, ''))
          .filter((s) => s.startsWith('https://'));
        const origins = Array.from(new Set([cleanPrimary, ...extraOrigins]));
        const built = await buildHydraFailoverAnchorTp1({
          keyVersion: kv,
          seq: Math.floor(Date.now() / 1000),
          origins,
          liveAppKey32: liveAppKey,
          adminPrivKey32: adminPriv,
        });
        const setupRes = await signedAdminFetch({
          workerUrl,
          method: 'POST',
          apiPath: '/api/v1/admin/bot/auto-setup',
          body: {
            primary_origin: cleanPrimary,
            origins,
            description: built.fullDescription,
          },
          adminPrivKey32: adminPriv,
        });
        console.log(JSON.stringify({ ok: true, origins, hydra_token: built.token, setup: setupRes.data }, null, 2));
      } finally {
        liveAppKey.fill(0);
      }
      return;
    }

    if (sub === 'list-delivery-bots') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/delivery-bots',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'upsert-delivery-bot') {
      if (!botId || !botUsername) {
        throw new Error('MISSING_BOT_ARGS: Pass --bot-id <id> --bot-username <username>');
      }
      const channels = channelsCsv
        .split(/[,\s]+/)
        .map((c) => c.trim())
        .filter(Boolean);
      const tokenVal = rawToken || (process.env.TP_DELIVERY_BOT_TOKEN ?? '').trim();
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/delivery-bots',
        body: {
          action: 'upsert',
          bot_id: botId,
          bot_username: botUsername,
          mode: botMode,
          zone,
          accessible_channels: channels,
          ...(peerOrigin ? { peer_origin: peerOrigin } : {}),
          ...(tokenVal ? { raw_token: tokenVal } : {}),
          is_active: 1,
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'delete-delivery-bot') {
      if (!botId) throw new Error('MISSING_BOT_ID: Pass --bot-id <id>');
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/delivery-bots',
        body: { action: 'delete', bot_id: botId },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'airlock-queue') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/airlock/queue?status=all&limit=100',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'list-proposals') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/proposals?status=all',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'review-proposal') {
      if (!proposalId) throw new Error('MISSING_PROPOSAL_ID: Pass --proposal-id <id> --decision <approved|rejected>');
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/proposals/review',
        body: { proposal_id: proposalId, decision },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'replication-jobs') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/replication/jobs',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'replication-step') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/replication/step',
        body: { force: forceFlag },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'set-beacon-config') {
      if (!beaconChatId) throw new Error('MISSING_BEACON_CHAT_ID: Pass --beacon-chat-id <-100...>');
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/beacon-config',
        body: { beacon_chat_id: beaconChatId },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'vault-export' || sub === 'build-emergency-db') {
      const targetTables =
        sub === 'build-emergency-db'
          ? ['system_meta', 'media_catalog', 'media_sources']
          : [
              'system_meta',
              'allowed_users',
              'user_devices',
              'key_envelopes',
              'storage_channels',
              'media_catalog',
              'media_sources',
              'watch_progress',
              'watchlist',
              'user_state_revisions',
              'active_stream_chunks',
              'community_ingest_queue',
              'delivery_bots',
              'curator_key_envelopes',
              'mirror_proposals',
              'replication_jobs',
            ];
      const tablesOut: Record<string, unknown[]> = {};
      for (const tbl of targetTables) {
        let cursor = 0;
        const collected: unknown[] = [];
        while (true) {
          const page = await signedAdminFetch({
            workerUrl,
            method: 'GET',
            apiPath: `/api/v1/admin/vault/export-page?table=${encodeURIComponent(tbl)}&cursor=${cursor}&limit=400`,
            adminPrivKey32: adminPriv,
          });
          const rows = Array.isArray(page.data.rows) ? page.data.rows : [];
          for (const r of rows) {
            if (r && typeof r === 'object') {
              const copy = { ...(r as Record<string, unknown>) };
              delete copy._rowid;
              collected.push(copy);
            }
          }
          const nextCursor = Number(page.data.next_cursor ?? cursor);
          if (!page.data.has_more || rows.length === 0 || nextCursor <= cursor) break;
          cursor = nextCursor;
        }
        tablesOut[tbl] = collected;
      }

      if (sub === 'build-emergency-db') {
        const liveAppKey = readLocalKey32(path.join(vaultDir, 'live_app_key.key'), 'live_app_key');
        try {
          const metaRow = (tablesOut.system_meta?.[0] ?? {}) as Record<string, unknown>;
          const catRev = Math.max(0, Number(metaRow.catalog_revision_id ?? 0));
          const kv = Math.max(1, Number(metaRow.current_key_version ?? 1));
          const snapBytes = await buildSignedEmergencyCatalogSnapshot({
            catalogRevisionId: catRev,
            keyVersion: kv,
            catalogRows: tablesOut.media_catalog ?? [],
            sourcesRows: tablesOut.media_sources ?? [],
            liveAppKey32: liveAppKey,
            adminPrivKey32: adminPriv,
          });
          const dest = path.resolve(outFile || path.join(vaultDir, 'catalog.tpdb.bin'));
          fs.mkdirSync(path.dirname(dest), { recursive: true });
          fs.writeFileSync(dest, snapBytes, { mode: 0o600 });
          fs.chmodSync(dest, 0o600);
          console.log(
            JSON.stringify(
              {
                ok: true,
                out_file: dest,
                bytes: snapBytes.byteLength,
                catalog_revision_id: catRev,
                key_version: kv,
                catalog_count: tablesOut.media_catalog?.length ?? 0,
                sources_count: tablesOut.media_sources?.length ?? 0,
              },
              null,
              2
            )
          );
        } finally {
          liveAppKey.fill(0);
        }
        return;
      }

      const dest = path.resolve(outFile || path.join(vaultDir, `d1-vault-export-${Date.now()}.json`));
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, JSON.stringify({ exported_at: Date.now(), tables: tablesOut }, null, 2), { mode: 0o600 });
      fs.chmodSync(dest, 0o600);
      const summary = Object.fromEntries(Object.entries(tablesOut).map(([k, v]) => [k, v.length]));
      console.log(JSON.stringify({ ok: true, out_file: dest, row_counts: summary }, null, 2));
      return;
    }

    if (sub === 'vault-restore') {
      if (!inFile || !fs.existsSync(path.resolve(inFile))) {
        throw new Error('VAULT_BACKUP_NOT_FOUND: Pass --in <d1-vault-export.json>');
      }
      const parsed = JSON.parse(fs.readFileSync(path.resolve(inFile), 'utf8')) as {
        tables?: Record<string, Record<string, unknown>[]>;
      };
      const tblMap = parsed.tables ?? {};
      let totalRestored = 0;
      for (const [tbl, allRows] of Object.entries(tblMap)) {
        if (!Array.isArray(allRows) || allRows.length === 0) continue;
        let idx = 0;
        while (idx < allRows.length) {
          const batchRows: Record<string, unknown>[] = [];
          while (idx < allRows.length && batchRows.length < 100) {
            const candidate = [...batchRows, allRows[idx]];
            const approxBytes = Buffer.byteLength(JSON.stringify({ table: tbl, rows: candidate }), 'utf8');
            if (approxBytes > 96 * 1024 && batchRows.length > 0) break;
            batchRows.push(allRows[idx]);
            idx++;
          }
          await signedAdminFetch({
            workerUrl,
            method: 'POST',
            apiPath: '/api/v1/admin/vault/restore-batch',
            body: { table: tbl, rows: batchRows },
            adminPrivKey32: adminPriv,
          });
          totalRestored += batchRows.length;
        }
      }
      console.log(JSON.stringify({ ok: true, restored_rows: totalRestored }, null, 2));
      return;
    }

    if (sub === 'list-invites') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/invites',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'create-invite') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/invites/create',
        body: {
          label: inviteLabel,
          max_uses: maxUses,
          expires_in_hours: expiresHours,
          ...(botUsername ? { bot_username: botUsername } : {}),
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'revoke-invite') {
      if (!tokenHash) throw new Error('MISSING_TOKEN_HASH: Pass --token-hash <sha256_hex>');
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/invites/revoke',
        body: { token_hash: tokenHash },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'list-wishes') {
      const wishFilter = statusExplicit ? status : 'all';
      const query =
        wishFilter === 'open' || wishFilter === 'fulfilled' || wishFilter === 'dismissed'
          ? `?status=${encodeURIComponent(wishFilter)}`
          : '';
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: `/api/v1/admin/wishes${query}`,
        adminPrivKey32: adminPriv,
      });
      const rawWishes = Array.isArray(res.data.wishes) ? (res.data.wishes as Array<Record<string, unknown>>) : [];
      const liveKeyPath = path.join(vaultDir, 'live_app_key.key');
      const liveKey32 = fs.existsSync(liveKeyPath) ? readLocalKey32(liveKeyPath, 'live_app_key') : null;
      let enrichedWishes: Array<Record<string, unknown>> = [];
      try {
        enrichedWishes = await Promise.all(
          rawWishes.map(async (row) => {
            const wId = String(row.wish_id ?? '');
            const keyVer = Number(row.key_version ?? 1) || 1;
            const envB64u = String(row.encrypted_wish_b64u ?? '');
            if (!liveKey32) {
              return { ...row, decrypted: null, decrypt_error: 'LIVE_APP_KEY_NOT_FOUND' };
            }
            if (!wId || !envB64u) {
              return { ...row, decrypted: null, decrypt_error: 'MISSING_WISH_PAYLOAD' };
            }
            try {
              const aad = `v2|media_wishes|${wId}|${keyVer}`;
              const plain = await decryptGcmV2Envelope(envB64u, liveKey32, aad, 1024);
              let parsed: unknown = plain;
              try {
                parsed = JSON.parse(plain);
              } catch {
                // Keep plain UTF-8 string fallback if payload is non-JSON text
              }
              return { ...row, decrypted: parsed };
            } catch (err) {
              return {
                ...row,
                decrypted: null,
                decrypt_error: err instanceof Error ? err.message : String(err),
              };
            }
          })
        );
      } finally {
        liveKey32?.fill(0);
      }
      console.log(JSON.stringify({ ok: true, wishes: enrichedWishes }, null, 2));
      return;
    }

    if (sub === 'set-wish-status') {
      if (!wishId) throw new Error('MISSING_WISH_ID: Pass --wish-id <wish_id>');
      if (status !== 'open' && status !== 'fulfilled' && status !== 'dismissed') {
        throw new Error('INVALID_WISH_STATUS: Pass --status open|fulfilled|dismissed');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/wishes/status',
        body: { wish_id: wishId, status },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'list-guest-passes') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/guest-passes',
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'revoke-guest-pass') {
      if (!passId) throw new Error('MISSING_PASS_ID: Pass --pass-id <pass_id>');
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/guest-passes/revoke',
        body: { pass_id: passId },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    console.error(
      'Usage: npx tsx scripts/admin-ops.ts <list-devices|upsert-user|grant-all-devices|rotate-key-version|set-webhook|bot-auto-setup|list-delivery-bots|upsert-delivery-bot|delete-delivery-bot|airlock-queue|list-proposals|review-proposal|replication-jobs|replication-step|set-beacon-config|vault-export|vault-restore|shamir-split|shamir-recover|build-emergency-db|list-invites|create-invite|revoke-invite|list-wishes|set-wish-status|list-guest-passes|revoke-guest-pass> ...'
    );
    process.exit(1);
  } finally {
    adminPriv.fill(0);
  }
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  main().catch((err) => {
    console.error(`[admin-ops] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
