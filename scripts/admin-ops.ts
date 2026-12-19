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
  encodeInviteBundleTpKey1,
  verifyDeviceEncKeyBindSig,
  verifyInviteRegMacB64u,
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

function writeFileAtomic0600(filePath: string, content: string): void {
  const resolved = path.resolve(filePath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }
  const tmp = `${resolved}.tmp`;
  fs.writeFileSync(tmp, content, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(tmp, 0o600);
  fs.renameSync(tmp, resolved);
  fs.chmodSync(resolved, 0o600);
}

function writeJsonFile0600(filePath: string, obj: unknown): void {
  writeFileAtomic0600(filePath, `${JSON.stringify(obj, null, 2)}\n`);
}

export interface UserPskRecord {
  user_psk_b64u: string;
  label: string;
  bound_at: number;
  source: string;
}

export interface PendingInvitePskRecord {
  user_psk_b64u: string;
  label: string;
  created_at: number;
}

export interface UserPskStore {
  version: 1;
  users: Record<string, UserPskRecord>;
  pending_invites: Record<string, PendingInvitePskRecord>;
}

export function loadUserPskStore(vaultDir: string): UserPskStore {
  const p = path.join(path.resolve(vaultDir), 'user-psks.json');
  const empty: UserPskStore = { version: 1, users: {}, pending_invites: {} };
  if (!fs.existsSync(p)) return empty;
  try {
    const parsed = JSON.parse(fs.readFileSync(p, 'utf8')) as Partial<UserPskStore>;
    const users: Record<string, UserPskRecord> = {};
    if (parsed.users && typeof parsed.users === 'object') {
      for (const [uh, rec] of Object.entries(parsed.users)) {
        if (rec && typeof rec.user_psk_b64u === 'string' && rec.user_psk_b64u.trim().length === 43) {
          users[uh] = {
            user_psk_b64u: rec.user_psk_b64u.trim(),
            label: String(rec.label || '').trim(),
            bound_at: Number(rec.bound_at || 0),
            source: String(rec.source || 'vault'),
          };
        }
      }
    }
    const pending: Record<string, PendingInvitePskRecord> = {};
    if (parsed.pending_invites && typeof parsed.pending_invites === 'object') {
      for (const [th, rec] of Object.entries(parsed.pending_invites)) {
        if (rec && typeof rec.user_psk_b64u === 'string' && rec.user_psk_b64u.trim().length === 43) {
          pending[th] = {
            user_psk_b64u: rec.user_psk_b64u.trim(),
            label: String(rec.label || '').trim(),
            created_at: Number(rec.created_at || 0),
          };
        }
      }
    }
    return { version: 1, users, pending_invites: pending };
  } catch {
    return empty;
  }
}

export function saveUserPskStore(vaultDir: string, store: UserPskStore): void {
  writeJsonFile0600(path.join(path.resolve(vaultDir), 'user-psks.json'), store);
}

function loadAdminContactsMap(vaultDir: string): Record<string, { tg_id: string; label: string }> {
  const p = path.join(path.resolve(vaultDir), 'admin-contacts.json');
  if (!fs.existsSync(p)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as Record<string, { tg_id?: string; label?: string }>;
    const out: Record<string, { tg_id: string; label: string }> = {};
    if (raw && typeof raw === 'object') {
      for (const [uh, v] of Object.entries(raw)) {
        if (v && typeof v === 'object') {
          out[uh] = {
            tg_id: String(v.tg_id || '').trim(),
            label: String(v.label || '').trim(),
          };
        }
      }
    }
    return out;
  } catch {
    return {};
  }
}

function saveAdminContactLabel(vaultDir: string, userHash: string, label: string, tgId = ''): void {
  if (!userHash || (!label && !tgId)) return;
  const contacts = loadAdminContactsMap(vaultDir);
  const prev = contacts[userHash] || { tg_id: '', label: '' };
  const nextTg = tgId.trim() || prev.tg_id;
  const nextLbl = label.trim() || prev.label;
  if (prev.tg_id === nextTg && prev.label === nextLbl) return;
  contacts[userHash] = { tg_id: nextTg, label: nextLbl };
  writeJsonFile0600(path.join(path.resolve(vaultDir), 'admin-contacts.json'), contacts);
}

function computeUserHashFromVaultPepper(vaultDir: string, tgId: string): string {
  const cleanId = tgId.trim();
  if (!/^\d{3,20}$/.test(cleanId)) {
    throw new Error('INVALID_TELEGRAM_ID');
  }
  const secPath = path.join(path.resolve(vaultDir), 'cloudflare-worker-secrets.json');
  if (!fs.existsSync(secPath)) {
    throw new Error('CLOUDFLARE_SECRETS_FILE_NOT_FOUND_FOR_USER_HASH');
  }
  const sec = JSON.parse(fs.readFileSync(secPath, 'utf8')) as Record<string, string>;
  const pepper = String(sec.USER_ID_PEPPER || sec.USER_HASH_PEPPER || '').trim();
  if (!pepper) {
    throw new Error('USER_ID_PEPPER_MISSING_IN_VAULT');
  }
  const digest = crypto.createHmac('sha256', Buffer.from(pepper, 'utf8')).update(cleanId, 'utf8').digest();
  return bytesToBase64Url(new Uint8Array(digest));
}

function getAdminPublicKeyB64u(_vaultDir: string, adminPrivKey32: Uint8Array): string {
  return bytesToBase64Url(ed25519.getPublicKey(adminPrivKey32));
}

let activeDiagVaultDir = '';

function readOptionalLegacyUserPsk32(vaultDir: string): Uint8Array | null {
  const p = path.join(path.resolve(vaultDir), 'user_psk.key');
  if (!fs.existsSync(p)) return null;
  try {
    return readLocalKey32(p, 'legacy_user_psk');
  } catch {
    return null;
  }
}

interface RawDirectoryDevice {
  user_hash?: string;
  role?: string;
  status?: string;
  device_id: string;
  platform: string;
  device_name: string;
  device_pubkey_b64u: string;
  enc_pub_key: string;
  enc_key_sig_b64u: string;
  reg_mac_b64u?: string;
  revoked_at?: number | null;
  is_revoked?: boolean;
  last_seen_at: number;
  created_at: number;
  missing_current_key?: boolean;
  has_current_key_envelope?: boolean;
}

interface RawDirectoryUser {
  user_hash: string;
  role: string;
  status: string;
  devices: RawDirectoryDevice[];
}

export interface VerifiedDirectoryDevice extends RawDirectoryDevice {
  user_hash: string;
  role: string;
  status: string;
  enc_sig_valid: boolean;
  reg_mac_present: boolean;
  reg_mac_verified: boolean;
  has_user_psk: boolean;
  ready_for_key_grant: boolean;
  verification_issue: string;
}

export async function verifyAndBindDirectory(opts: {
  vaultDir: string;
  adminPubKeyB64u: string;
  rawDirectory: Record<string, unknown>;
}): Promise<{
  enrichedData: Record<string, unknown>;
  activeVerifiedDevices: VerifiedDirectoryDevice[];
  newlyBoundUsers: string[];
}> {
  const store = loadUserPskStore(opts.vaultDir);
  const legacyPsk = readOptionalLegacyUserPsk32(opts.vaultDir);
  const contacts = loadAdminContactsMap(opts.vaultDir);
  const rawUsers = (Array.isArray(opts.rawDirectory.users) ? opts.rawDirectory.users : []) as RawDirectoryUser[];
  let storeChanged = false;
  const newlyBoundUsers: string[] = [];
  const activeVerifiedDevices: VerifiedDirectoryDevice[] = [];
  const enrichedUsers: Array<Record<string, unknown>> = [];

  try {
    for (const u of rawUsers) {
      const uh = String(u.user_hash || '').trim();
      const uRole = String(u.role || 'member');
      const uStatus = String(u.status || 'active');
      const rawDevs = Array.isArray(u.devices) ? u.devices : [];

      // Pass 1: if user has no bound user_psk yet — OR an active device carries a fresh reg_mac_b64u
      // that does not match the previously bound user_psk (e.g. re-onboarding with a new TPKEY1 invite) —
      // attempt constant-time reg_mac_b64u match against all admin-issued pending_invites (newest first)
      // and legacy admin user_psk.key.
      let needsPendingBind = Boolean(uh && !store.users[uh]);
      if (uh && store.users[uh] && Object.keys(store.pending_invites).length > 0) {
        const existingPsk = base64UrlToBytes(store.users[uh].user_psk_b64u);
        try {
          for (const d of rawDevs) {
            const isRev = Boolean(d.is_revoked || (d.revoked_at != null && Number(d.revoked_at) > 0));
            const regMac = String(d.reg_mac_b64u || '').trim();
            if (isRev || !regMac) continue;
            const okExisting = await verifyInviteRegMacB64u({
              regMacB64u: regMac,
              userPsk32: existingPsk,
              deviceId: d.device_id,
              devicePubKeyB64u: d.device_pubkey_b64u,
              deviceEncPubKeyB64u: d.enc_pub_key,
              adminEd25519PubKeyB64u: opts.adminPubKeyB64u,
            });
            if (!okExisting) {
              needsPendingBind = true;
              break;
            }
          }
        } finally {
          existingPsk.fill(0);
        }
      }

      if (needsPendingBind) {
        const sortedPending = Object.entries(store.pending_invites).sort(
          (a, b) => Number(b[1]?.created_at || 0) - Number(a[1]?.created_at || 0)
        );
        for (const d of rawDevs) {
          const isRev = Boolean(d.is_revoked || (d.revoked_at != null && Number(d.revoked_at) > 0));
          const regMac = String(d.reg_mac_b64u || '').trim();
          if (isRev || !regMac) continue;
          const encSigOk = verifyDeviceEncKeyBindSig({
            deviceId: d.device_id,
            devicePubKeyB64u: d.device_pubkey_b64u,
            deviceEncPubKeyB64u: d.enc_pub_key,
            encKeySigB64u: d.enc_key_sig_b64u,
          });
          if (!encSigOk) continue;

          let matched = false;
          for (const [tokHash, pend] of sortedPending) {
            const candPsk = base64UrlToBytes(pend.user_psk_b64u);
            try {
              const ok = await verifyInviteRegMacB64u({
                regMacB64u: regMac,
                userPsk32: candPsk,
                deviceId: d.device_id,
                devicePubKeyB64u: d.device_pubkey_b64u,
                deviceEncPubKeyB64u: d.enc_pub_key,
                adminEd25519PubKeyB64u: opts.adminPubKeyB64u,
              });
              if (ok) {
                store.users[uh] = {
                  user_psk_b64u: pend.user_psk_b64u,
                  label: pend.label || store.users[uh]?.label || '',
                  bound_at: Date.now(),
                  source: `invite_mac_match:${tokHash.slice(0, 12)}`,
                };
                if (pend.label) {
                  saveAdminContactLabel(opts.vaultDir, uh, pend.label);
                  contacts[uh] = { tg_id: contacts[uh]?.tg_id || '', label: contacts[uh]?.label || pend.label };
                }
                storeChanged = true;
                newlyBoundUsers.push(uh);
                matched = true;
                break;
              }
            } finally {
              candPsk.fill(0);
            }
          }
          if (matched) break;

          if (!store.users[uh] && legacyPsk) {
            const okLegacy = await verifyInviteRegMacB64u({
              regMacB64u: regMac,
              userPsk32: legacyPsk,
              deviceId: d.device_id,
              devicePubKeyB64u: d.device_pubkey_b64u,
              deviceEncPubKeyB64u: d.enc_pub_key,
              adminEd25519PubKeyB64u: opts.adminPubKeyB64u,
            });
            if (okLegacy) {
              store.users[uh] = {
                user_psk_b64u: bytesToBase64Url(legacyPsk),
                label: uRole === 'admin' ? 'Admin' : '',
                bound_at: Date.now(),
                source: 'legacy_user_psk_mac_match',
              };
              storeChanged = true;
              newlyBoundUsers.push(uh);
              break;
            }
          }
        }
      }

      const boundRec = uh ? store.users[uh] : undefined;
      const boundPskBytes = boundRec ? base64UrlToBytes(boundRec.user_psk_b64u) : null;
      let userPskVerifiedAny = false;
      const verifiedDevs: VerifiedDirectoryDevice[] = [];

      try {
        for (const d of rawDevs) {
          const isRev = Boolean(d.is_revoked || (d.revoked_at != null && Number(d.revoked_at) > 0));
          const regMac = String(d.reg_mac_b64u || '').trim();
          const encSigOk = verifyDeviceEncKeyBindSig({
            deviceId: d.device_id,
            devicePubKeyB64u: d.device_pubkey_b64u,
            deviceEncPubKeyB64u: d.enc_pub_key,
            encKeySigB64u: d.enc_key_sig_b64u,
          });
          let regMacVerified = false;
          if (boundPskBytes && regMac && encSigOk) {
            regMacVerified = await verifyInviteRegMacB64u({
              regMacB64u: regMac,
              userPsk32: boundPskBytes,
              deviceId: d.device_id,
              devicePubKeyB64u: d.device_pubkey_b64u,
              deviceEncPubKeyB64u: d.enc_pub_key,
              adminEd25519PubKeyB64u: opts.adminPubKeyB64u,
            });
          }
          if (regMacVerified) userPskVerifiedAny = true;

          let issue = '';
          if (isRev) {
            issue = 'REVOKED';
          } else if (uStatus !== 'active') {
            issue = `USER_${uStatus.toUpperCase()}`;
          } else if (!encSigOk) {
            issue = 'INVALID_TP_ENC_BIND_SIG';
          } else if (!boundPskBytes) {
            issue = 'MISSING_USER_PSK';
          } else if (regMac && !regMacVerified) {
            issue = 'REG_MAC_MISMATCH';
          }

          const ready = !isRev && uStatus === 'active' && encSigOk && Boolean(boundPskBytes) && (!regMac || regMacVerified);
          const vDev: VerifiedDirectoryDevice = {
            ...d,
            user_hash: uh,
            role: uRole,
            status: uStatus,
            is_revoked: isRev,
            enc_sig_valid: encSigOk,
            reg_mac_present: Boolean(regMac),
            reg_mac_verified: regMacVerified,
            has_user_psk: Boolean(boundPskBytes),
            ready_for_key_grant: ready,
            verification_issue: issue,
          };
          verifiedDevs.push(vDev);
          if (!isRev && uStatus === 'active') {
            activeVerifiedDevices.push(vDev);
          }
        }
      } finally {
        boundPskBytes?.fill(0);
      }

      const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
      const MAX_REVOCATIONS_30D = 2;
      const cutoff30d = Date.now() - THIRTY_DAYS_MS;
      const revocationsLast30d = rawDevs.filter(
        (d) => d.revoked_at != null && Number(d.revoked_at) > cutoff30d
      ).length;
      const localLabel = contacts[uh]?.label || boundRec?.label || '';
      enrichedUsers.push({
        user_hash: uh,
        role: uRole,
        status: uStatus,
        local_label: localLabel,
        has_user_psk: Boolean(boundRec),
        psk_verified: userPskVerifiedAny,
        revocations_last_30d: revocationsLast30d,
        max_revocations_30d: MAX_REVOCATIONS_30D,
        remaining_revocations_30d: Math.max(0, MAX_REVOCATIONS_30D - revocationsLast30d),
        devices: verifiedDevs,
      });
    }
  } finally {
    legacyPsk?.fill(0);
  }

  if (storeChanged) {
    saveUserPskStore(opts.vaultDir, store);
  }

  return {
    enrichedData: {
      ...opts.rawDirectory,
      users: enrichedUsers,
      devices: activeVerifiedDevices,
      newly_bound_users: newlyBoundUsers,
      pending_invites_count: Object.keys(store.pending_invites).length,
    },
    activeVerifiedDevices,
    newlyBoundUsers,
  };
}

async function signedAdminFetch(opts: {
  workerUrl: string;
  method: 'GET' | 'POST';
  apiPath: string;
  body?: unknown;
  adminPrivKey32: Uint8Array;
  vaultDir?: string;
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
    let hint = '';
    if (res.status === 403 && data.error === 'ADMIN_SIGNATURE_INVALID') {
      try {
        const localPub = bytesToBase64Url(ed25519.getPublicKey(opts.adminPrivKey32));
        const localFp = crypto.createHash('sha256').update(localPub, 'utf8').digest('hex').slice(0, 12);
        let remoteFp = '';
        const diagVaultDir = opts.vaultDir || activeDiagVaultDir;
        if (diagVaultDir) {
          const secPath = path.join(path.resolve(diagVaultDir), 'cloudflare-worker-secrets.json');
          if (fs.existsSync(secPath)) {
            const sec = JSON.parse(fs.readFileSync(secPath, 'utf8')) as Record<string, string>;
            const healthSecret = String(sec.HEALTH_SECRET || '').trim();
            if (healthSecret) {
              const hRes = await fetch(`${baseUrl}/health`, {
                headers: { 'X-Health-Secret': healthSecret },
              }).catch(() => null);
              if (hRes && hRes.ok) {
                const hJson = (await hRes.json().catch(() => null)) as { admin_pubkey_fp?: string } | null;
                remoteFp = String(hJson?.admin_pubkey_fp || '').trim();
              }
            }
          }
        }
        if (remoteFp && remoteFp !== localFp) {
          hint = ` | URSACHE: Lokaler Admin-Schlüssel (${localFp}) stimmt nicht mit ADMIN_ED25519_PUBLIC_KEY auf Cloudflare (${remoteFp}) überein. Bitte in Schritt 2 auf „Zugangsdaten senden“ klicken!`;
        } else {
          hint = ` | Hinweis: Lokaler Admin-Key-Fingerprint=${localFp}. Bitte in Schritt 2 „Zugangsdaten senden“ und „Tabellen prüfen & Server starten“ erneut ausführen.`;
        }
      } catch {
        // Ignore secondary diagnostic error
      }
    }
    throw new Error(`ADMIN_API_ERROR (HTTP ${res.status}): ${JSON.stringify(data)}${hint}`);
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
  let deviceIdArg = '';
  let activeOnlyFlag = false;
  let rotatePskFlag = false;
  let ensurePskFlag = false;
  let adminSelfFlag = false;

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--worker-url') workerUrl = args[++i] ?? '';
    else if (a === '--vault-dir') vaultDir = args[++i] ?? defaultVaultDir;
    else if (a === '--tg-id') tgId = args[++i] ?? '';
    else if (a === '--user-hash') userHashArg = args[++i] ?? '';
    else if (a === '--device-id') deviceIdArg = args[++i] ?? '';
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
    else if (a === '--active-only') activeOnlyFlag = true;
    else if (a === '--rotate') rotatePskFlag = true;
    else if (a === '--ensure-psk') ensurePskFlag = true;
    else if (a === '--admin-self') adminSelfFlag = true;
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

  // Offline local PSK onboarding code generator (no Worker HTTP request required)
  if (sub === 'get-user-psk-code') {
    const adminPrivLocal = readLocalKey32(path.join(vaultDir, 'admin_ed25519_private.key'), 'admin_ed25519_private');
    try {
      const adminPubB64u = getAdminPublicKeyB64u(vaultDir, adminPrivLocal);
      let resolvedUh = userHashArg.trim();
      let resolvedTgId = tgId.trim();
      if (!resolvedUh && !resolvedTgId && adminSelfFlag) {
        try {
          const secFile = path.join(vaultDir, 'cloudflare-worker-secrets.json');
          if (fs.existsSync(secFile)) {
            const sec = JSON.parse(fs.readFileSync(secFile, 'utf8')) as Record<string, unknown>;
            const rawAdmins = String(
              sec.ADMIN_IDS ?? sec.ADMIN_ID ?? sec.TELEGRAM_ADMIN_IDS ?? sec.OWNER_ID ?? ''
            ).trim();
            const firstAdminId = rawAdmins
              .replace(/[\[\]"']/g, ' ')
              .split(/[\s,;]+/)
              .map((s) => s.trim())
              .find((s) => /^\d{3,20}$/.test(s));
            if (firstAdminId) {
              resolvedTgId = firstAdminId;
            }
          }
        } catch {
          // Optional fallback
        }
      }
      if (!resolvedUh && resolvedTgId) {
        resolvedUh = computeUserHashFromVaultPepper(vaultDir, resolvedTgId);
      }
      if (!resolvedUh && !adminSelfFlag) {
        throw new Error('MISSING_USER_TARGET: Pass --user-hash <hash> or --tg-id <telegram_id> or --admin-self');
      }
      const store = loadUserPskStore(vaultDir);
      let pskBytes: Uint8Array;
      const existing = resolvedUh ? store.users[resolvedUh] : undefined;
      const legacySelfPsk = adminSelfFlag ? readOptionalLegacyUserPsk32(vaultDir) : null;
      if (adminSelfFlag && !rotatePskFlag) {
        if (existing) {
          pskBytes = base64UrlToBytes(existing.user_psk_b64u);
        } else if (legacySelfPsk) {
          pskBytes = legacySelfPsk;
        } else {
          pskBytes = new Uint8Array(crypto.randomBytes(32));
        }
      } else if (existing && !rotatePskFlag) {
        pskBytes = base64UrlToBytes(existing.user_psk_b64u);
      } else {
        pskBytes = new Uint8Array(crypto.randomBytes(32));
      }
      try {
        const pskB64u = bytesToBase64Url(pskBytes);
        if (adminSelfFlag && (!legacySelfPsk || rotatePskFlag)) {
          writeFileAtomic0600(path.join(vaultDir, 'user_psk.key'), `${pskB64u}\n`);
        }
        if (resolvedUh) {
          store.users[resolvedUh] = {
            user_psk_b64u: pskB64u,
            label: inviteLabel.trim() || existing?.label || (adminSelfFlag ? 'Admin' : ''),
            bound_at: Date.now(),
            source: rotatePskFlag ? 'manual_rotated' : existing?.source || (adminSelfFlag ? 'admin_self' : 'manual_admin'),
          };
          saveUserPskStore(vaultDir, store);
          if (inviteLabel.trim() || resolvedTgId) {
            saveAdminContactLabel(vaultDir, resolvedUh, inviteLabel.trim(), resolvedTgId);
          }
        }
        const cleanOrigin = workerUrl && workerUrl.startsWith('https://') ? workerUrl.trim().replace(/\/+$/, '') : '';
        const tpkeyCode = encodeInviteBundleTpKey1({
          userPsk32: pskBytes,
          adminPubKeyB64u: adminPubB64u,
          workerOrigin: cleanOrigin || undefined,
        });
        const pwaLink = cleanOrigin ? `${cleanOrigin}/#tp_invite=${encodeURIComponent(tpkeyCode)}` : '';
        console.log(
          JSON.stringify(
            {
              ok: true,
              user_hash: resolvedUh || null,
              label: inviteLabel.trim() || existing?.label || (adminSelfFlag ? 'Admin' : ''),
              rotated: rotatePskFlag,
              tpkey_code: tpkeyCode,
              pwa_invite_link: pwaLink,
              admin_pubkey_b64u: adminPubB64u,
            },
            null,
            2
          )
        );
      } finally {
        pskBytes.fill(0);
        if (legacySelfPsk && legacySelfPsk !== pskBytes) {
          legacySelfPsk.fill(0);
        }
      }
    } finally {
      adminPrivLocal.fill(0);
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

  activeDiagVaultDir = vaultDir;
  const adminPriv = readLocalKey32(path.join(vaultDir, 'admin_ed25519_private.key'), 'admin_ed25519_private');
  const adminPubB64u = getAdminPublicKeyB64u(vaultDir, adminPriv);
  try {
    if (sub === 'list-devices') {
      const apiPath = activeOnlyFlag
        ? '/api/v1/admin/devices-directory'
        : '/api/v1/admin/devices-directory?include_all=1';
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath,
        adminPrivKey32: adminPriv,
      });
      const verified = await verifyAndBindDirectory({
        vaultDir,
        adminPubKeyB64u: adminPubB64u,
        rawDirectory: res.data,
      });
      console.log(JSON.stringify(verified.enrichedData, null, 2));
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
      const outObj: Record<string, unknown> = { ...res.data };
      const uh = String(res.data.user_hash || userHashArg || '').trim();
      if (uh && (inviteLabel.trim() || tgId.trim())) {
        saveAdminContactLabel(vaultDir, uh, inviteLabel.trim(), tgId.trim());
      }
      if (uh && status === 'active' && ensurePskFlag) {
        const store = loadUserPskStore(vaultDir);
        const existing = store.users[uh];
        const pskBytes = existing ? base64UrlToBytes(existing.user_psk_b64u) : new Uint8Array(crypto.randomBytes(32));
        try {
          if (!existing) {
            store.users[uh] = {
              user_psk_b64u: bytesToBase64Url(pskBytes),
              label: inviteLabel.trim(),
              bound_at: Date.now(),
              source: 'manual_upsert',
            };
            saveUserPskStore(vaultDir, store);
          }
          const cleanOrigin = workerUrl.trim().replace(/\/+$/, '');
          const tpkeyCode = encodeInviteBundleTpKey1({
            userPsk32: pskBytes,
            adminPubKeyB64u: adminPubB64u,
            workerOrigin: cleanOrigin,
          });
          outObj.tpkey_code = tpkeyCode;
          outObj.pwa_invite_link = `${cleanOrigin}/#tp_invite=${encodeURIComponent(tpkeyCode)}`;
        } finally {
          pskBytes.fill(0);
        }
      }
      console.log(JSON.stringify(outObj, null, 2));
      return;
    }

    if (sub === 'revoke-device') {
      if ((!tgId && !userHashArg) || !deviceIdArg) {
        throw new Error('MISSING_REVOKE_DEVICE_ARGS: Pass (--user-hash <hash> | --tg-id <id>) --device-id <device_id>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/devices/revoke',
        body: {
          ...(tgId ? { tg_user_id: tgId } : {}),
          ...(userHashArg ? { user_hash: userHashArg } : {}),
          device_id: deviceIdArg,
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'grant-all-devices') {
      const liveAppKey = readLocalKey32(path.join(vaultDir, 'live_app_key.key'), 'live_app_key');
      try {
        const dir = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/devices-directory?include_all=1',
          adminPrivKey32: adminPriv,
        });
        const verified = await verifyAndBindDirectory({
          vaultDir,
          adminPubKeyB64u: adminPubB64u,
          rawDirectory: dir.data,
        });
        const store = loadUserPskStore(vaultDir);
        const kv = Number(dir.data.current_key_version ?? 1);
        const filterUh = userHashArg.trim();
        const filterDid = deviceIdArg.trim();
        const targetDevices = verified.activeVerifiedDevices.filter(
          (d) => (!filterUh || d.user_hash === filterUh) && (!filterDid || d.device_id === filterDid)
        );

        const envelopes: Array<{ user_hash: string; device_id: string; key_version: number; wrapped_app_key_b64u: string }> = [];
        const skippedMissingPsk: string[] = [];
        const skippedInvalidSig: string[] = [];
        const skippedMacMismatch: string[] = [];

        for (const dev of targetDevices) {
          if (!dev.enc_sig_valid) {
            skippedInvalidSig.push(`${dev.device_id} (${dev.user_hash.slice(0, 10)})`);
            continue;
          }
          const rec = store.users[dev.user_hash];
          if (!rec) {
            skippedMissingPsk.push(`${dev.device_id} (${dev.user_hash.slice(0, 10)})`);
            continue;
          }
          if (dev.reg_mac_present && !dev.reg_mac_verified) {
            skippedMacMismatch.push(`${dev.device_id} (${dev.user_hash.slice(0, 10)})`);
            continue;
          }
          const userPskBytes = base64UrlToBytes(rec.user_psk_b64u);
          let devPsk: Uint8Array | null = null;
          try {
            devPsk = await deriveDevicePsk(userPskBytes, dev.user_hash, dev.device_id);
            const wrapped = await wrapKeyEnvelopeV2({
              plaintextKeyBytes: liveAppKey,
              recipientEncPubB64u: dev.enc_pub_key,
              activePsk32: devPsk,
              userHash: dev.user_hash,
              deviceId: dev.device_id,
              keySlot: String(kv),
            });
            envelopes.push({
              user_hash: dev.user_hash,
              device_id: dev.device_id,
              key_version: kv,
              wrapped_app_key_b64u: wrapped,
            });
          } finally {
            userPskBytes.fill(0);
            devPsk?.fill(0);
          }
        }

        if (envelopes.length === 0) {
          const totalSkipped = skippedMissingPsk.length + skippedInvalidSig.length + skippedMacMismatch.length;
          const summary = {
            ok: totalSkipped === 0,
            key_version: kv,
            granted_devices: 0,
            skipped_missing_psk: skippedMissingPsk,
            skipped_invalid_sig: skippedInvalidSig,
            skipped_mac_mismatch: skippedMacMismatch,
            message:
              totalSkipped > 0
                ? 'Keine verifizierten Geräte mit passendem user_psk gefunden. Bitte erst Sicherheits-Code (TPKEY1) auf dem Gerät koppeln oder altes Gerät widerrufen.'
                : 'Keine aktiven Geräte gefunden.',
          };
          console.log(JSON.stringify(summary, null, 2));
          if (totalSkipped > 0) {
            process.exit(2);
          }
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
        console.log(
          JSON.stringify(
            {
              ok: true,
              key_version: kv,
              granted_devices: totalGranted,
              newly_bound_users: verified.newlyBoundUsers,
              skipped_missing_psk: skippedMissingPsk,
              skipped_invalid_sig: skippedInvalidSig,
              skipped_mac_mismatch: skippedMacMismatch,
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

    if (sub === 'rotate-key-version') {
      const newAppKey = new Uint8Array(crypto.randomBytes(32));
      try {
        const dir = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/devices-directory?include_all=1',
          adminPrivKey32: adminPriv,
        });
        const verified = await verifyAndBindDirectory({
          vaultDir,
          adminPubKeyB64u: adminPubB64u,
          rawDirectory: dir.data,
        });
        const store = loadUserPskStore(vaultDir);
        const nextKv = Number(dir.data.current_key_version ?? 1) + 1;
        const devices = verified.activeVerifiedDevices;

        // Strict all-or-nothing pre-check before staging a single envelope
        const blockers: string[] = [];
        for (const dev of devices) {
          if (!dev.enc_sig_valid) {
            blockers.push(`INVALID_TP_ENC_BIND_SIG:${dev.device_id}`);
          } else if (!store.users[dev.user_hash]) {
            blockers.push(`MISSING_USER_PSK:${dev.user_hash.slice(0, 12)}:${dev.device_id}`);
          } else if (dev.reg_mac_present && !dev.reg_mac_verified) {
            blockers.push(`REG_MAC_MISMATCH:${dev.user_hash.slice(0, 12)}:${dev.device_id}`);
          }
        }
        if (blockers.length > 0) {
          throw new Error(
            `KEY_ROTATION_BLOCKED_UNVERIFIED_DEVICES (${blockers.length}): ${blockers.join(', ')}. Widerrufe betroffene Alt-Geräte oder kopple sie mit TPKEY1 neu.`
          );
        }

        const staged: Array<{ user_hash: string; device_id: string; wrapped_app_key_b64u: string }> = [];
        for (const dev of devices) {
          const rec = store.users[dev.user_hash];
          const userPskBytes = base64UrlToBytes(rec.user_psk_b64u);
          let devPsk: Uint8Array | null = null;
          try {
            devPsk = await deriveDevicePsk(userPskBytes, dev.user_hash, dev.device_id);
            const wrapped = await wrapKeyEnvelopeV2({
              plaintextKeyBytes: newAppKey,
              recipientEncPubB64u: dev.enc_pub_key,
              activePsk32: devPsk,
              userHash: dev.user_hash,
              deviceId: dev.device_id,
              keySlot: String(nextKv),
            });
            staged.push({
              user_hash: dev.user_hash,
              device_id: dev.device_id,
              wrapped_app_key_b64u: wrapped,
            });
          } finally {
            userPskBytes.fill(0);
            devPsk?.fill(0);
          }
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
      const tokHash = String(res.data.token_hash || '').trim();
      const rawTok = String(res.data.token || '').trim();
      const freshUserPsk = new Uint8Array(crypto.randomBytes(32));
      try {
        const store = loadUserPskStore(vaultDir);
        if (tokHash) {
          store.pending_invites[tokHash] = {
            user_psk_b64u: bytesToBase64Url(freshUserPsk),
            label: inviteLabel.trim(),
            created_at: Date.now(),
          };
          saveUserPskStore(vaultDir, store);
        }
        const cleanOrigin = workerUrl.trim().replace(/\/+$/, '');
        const tpkeyCode = encodeInviteBundleTpKey1({
          userPsk32: freshUserPsk,
          adminPubKeyB64u: adminPubB64u,
          inviteToken: rawTok || undefined,
          workerOrigin: cleanOrigin,
        });
        const pwaLink = `${cleanOrigin}/#tp_invite=${encodeURIComponent(tpkeyCode)}`;
        console.log(
          JSON.stringify(
            {
              ...res.data,
              tpkey_code: tpkeyCode,
              pwa_invite_link: pwaLink,
              admin_pubkey_b64u: adminPubB64u,
            },
            null,
            2
          )
        );
      } finally {
        freshUserPsk.fill(0);
      }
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
      'Usage: npx tsx scripts/admin-ops.ts <list-devices|upsert-user|revoke-device|get-user-psk-code|grant-all-devices|rotate-key-version|set-webhook|bot-auto-setup|list-delivery-bots|upsert-delivery-bot|delete-delivery-bot|airlock-queue|list-proposals|review-proposal|replication-jobs|replication-step|set-beacon-config|vault-export|vault-restore|shamir-split|shamir-recover|build-emergency-db|list-invites|create-invite|revoke-invite|list-wishes|set-wish-status|list-guest-passes|revoke-guest-pass> ...'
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
