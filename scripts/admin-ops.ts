#!/usr/bin/env node
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { ed25519, x25519 } from '@noble/curves/ed25519';
import {
  BUCKET_SIZE_CATALOG,
  ENVELOPE_VERSION_V2,
  assertRawKeyBytes32,
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  computeX25519SharedSecretStrict,
  decodeEd25519PublicKey32,
  decodeX25519PublicKey32,
  decryptGcmV2Envelope,
  deriveDevicePsk,
  deriveVisualSas3,
  deriveX25519PublicKeyRaw,
  ed25519VerifyRaw,
  encodeInviteBundleTpKey1,
  encryptGcmV2Envelope,
  encryptGcmV2Raw,
  formatVipInviteCode16,
  generateAdminEscrowX25519KeyPair,
  generateClubCardPayloadV1,
  generateVipInviteCode16,
  hkdfSha256,
  normalizePublicHttpsOriginUrl,
  openUserKeyEscrowV1,
  packBucketPaddedDeflate,
  sealClubCardEnvelopeV1,
  sealWelcomeEnvelopeV1,
  utf8ToBytes,
  verifyDeviceEncKeyBindSig,
  verifyInviteRegMacB64u,
  wrapKeyEnvelopeV2,
  type WelcomeDeviceTier,
  type WelcomeEnvelopePayloadV1,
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

function writeTempFile0600(targetPath: string, content: string | Uint8Array): string {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  const existedBefore = fs.existsSync(dir);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const homeDir = path.resolve(os.homedir());
  const tmpDir = path.resolve(os.tmpdir());
  const isSharedOrHomeDir =
    dir === homeDir ||
    dir === tmpDir ||
    dir === '/tmp' ||
    dir === '/var/tmp' ||
    dir === path.dirname(dir);
  if (!existedBefore && !isSharedOrHomeDir) {
    try {
      fs.chmodSync(dir, 0o700);
    } catch {
      // Ignore on filesystems without POSIX chmod support
    }
  }
  const tmp = path.join(
    dir,
    `.${path.basename(resolved)}.tmp.${process.pid}.${crypto.randomBytes(8).toString('hex')}`
  );
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(tmp, flags, 0o600);
    if (typeof content === 'string') {
      fs.writeFileSync(fd, content, { encoding: 'utf8' });
    } else {
      fs.writeFileSync(fd, content);
    }
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = null;
    return tmp;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

function writeFileAtomic0600(filePath: string, content: string | Uint8Array): void {
  const resolved = path.resolve(filePath);
  const tmp = writeTempFile0600(resolved, content);
  try {
    fs.renameSync(tmp, resolved);
    fs.chmodSync(resolved, 0o600);
  } catch (err) {
    try {
      fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

const STRICT_B64U_KEY32_RE = /^[A-Za-z0-9_-]{43}$/;

export interface ValidatedShamirKeys {
  adminPrivB64u: string;
  adminPubB64u: string;
  liveAppKeyB64u: string;
  userPskB64u: string;
}

export function validateAndParseShamirBundle(recoveredBytes: Uint8Array): ValidatedShamirKeys {
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(recoveredBytes));
  } catch {
    throw new Error('RECOVERED_PAYLOAD_INVALID_JSON');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('RECOVERED_PAYLOAD_INCOMPLETE');
  }
  const obj = parsed as Record<string, unknown>;
  const rawA = typeof obj.a === 'string' ? obj.a.trim() : '';
  const rawL = typeof obj.l === 'string' ? obj.l.trim() : '';
  const rawP = typeof obj.p === 'string' ? obj.p.trim() : '';
  if (!rawA || !rawL || !rawP) {
    throw new Error('RECOVERED_PAYLOAD_INCOMPLETE');
  }

  const validateKey32 = (raw: string, label: string): Uint8Array => {
    if (!STRICT_B64U_KEY32_RE.test(raw)) {
      throw new Error(`RECOVERED_KEY_INVALID_FORMAT (${label}): expected 43-char Base64URL`);
    }
    const bytes = base64UrlToBytes(raw);
    try {
      assertRawKeyBytes32(bytes, label);
      if (!bytes.some((b) => b !== 0)) {
        throw new Error(`RECOVERED_KEY_ALL_ZERO (${label})`);
      }
      return bytes;
    } catch (err) {
      bytes.fill(0);
      throw err;
    }
  };

  let adminPrivBytes: Uint8Array | null = null;
  let liveAppBytes: Uint8Array | null = null;
  let userPskBytes: Uint8Array | null = null;
  try {
    adminPrivBytes = validateKey32(rawA, 'admin_ed25519_private');
    liveAppBytes = validateKey32(rawL, 'live_app_key');
    userPskBytes = validateKey32(rawP, 'user_psk');
    const adminPubBytes = ed25519.getPublicKey(adminPrivBytes);
    assertRawKeyBytes32(adminPubBytes, 'admin_ed25519_public');
    const adminPubB64u = bytesToBase64Url(adminPubBytes);
    if (!STRICT_B64U_KEY32_RE.test(adminPubB64u)) {
      throw new Error('RECOVERED_ADMIN_PUB_INVALID');
    }
    return {
      adminPrivB64u: rawA,
      adminPubB64u,
      liveAppKeyB64u: rawL,
      userPskB64u: rawP,
    };
  } finally {
    adminPrivBytes?.fill(0);
    liveAppBytes?.fill(0);
    userPskBytes?.fill(0);
  }
}

export function writeShamirRecoveredVaultFiles(vaultDir: string, keys: ValidatedShamirKeys): string[] {
  const resolvedVault = path.resolve(vaultDir);
  const files: Array<{ name: string; value: string }> = [
    { name: 'admin_ed25519_private.key', value: `${keys.adminPrivB64u}\n` },
    { name: 'admin_ed25519_public.key', value: `${keys.adminPubB64u}\n` },
    { name: 'live_app_key.key', value: `${keys.liveAppKeyB64u}\n` },
    { name: 'user_psk.key', value: `${keys.userPskB64u}\n` },
  ];
  // Pre-check target directory & file types BEFORE touching any file on disk
  try {
    const dirStat = fs.lstatSync(resolvedVault);
    if (!dirStat.isDirectory()) {
      throw new Error(`VAULT_TARGET_NOT_DIRECTORY: '${resolvedVault}'`);
    }
  } catch (err) {
    if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
  }
  const staged = files.map((f) => {
    const targetPath = path.join(resolvedVault, f.name);
    let existed = false;
    let symlinkTarget: string | null = null;
    try {
      const st = fs.lstatSync(targetPath);
      if (st.isDirectory()) {
        throw new Error(`VAULT_TARGET_IS_DIRECTORY: '${targetPath}'`);
      }
      existed = true;
      if (st.isSymbolicLink()) {
        symlinkTarget = fs.readlinkSync(targetPath);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    return {
      name: f.name,
      value: f.value,
      targetPath,
      existed,
      symlinkTarget,
      tmpPath: null as string | null,
      bakPath: null as string | null,
      committed: false,
    };
  });

  fs.mkdirSync(resolvedVault, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(resolvedVault, 0o700);
  } catch {
    // Ignore on filesystems without POSIX chmod support
  }

  const runToken = `${process.pid}.${crypto.randomBytes(8).toString('hex')}`;
  const bakFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);

  const cleanupTmpFiles = () => {
    for (const entry of staged) {
      if (entry.tmpPath) {
        try {
          fs.unlinkSync(entry.tmpPath);
        } catch {}
        entry.tmpPath = null;
      }
    }
  };
  const cleanupBakFiles = () => {
    for (const entry of staged) {
      if (entry.bakPath) {
        try {
          fs.unlinkSync(entry.bakPath);
        } catch {}
        entry.bakPath = null;
      }
    }
  };

  try {
    // Phase 1: Stage all 4 new vault files atomically (O_EXCL|O_NOFOLLOW, 0600)
    for (const entry of staged) {
      entry.tmpPath = writeTempFile0600(entry.targetPath, entry.value);
    }

    // Phase 2: Snapshot existing regular vault files into 0600 .bak files before any rename
    for (const entry of staged) {
      if (!entry.existed || entry.symlinkTarget !== null) continue;
      const bakPath = path.join(resolvedVault, `.${entry.name}.bak.${runToken}`);
      let existingBytes: Buffer | null = null;
      let fd: number | null = null;
      try {
        existingBytes = fs.readFileSync(entry.targetPath);
        fd = fs.openSync(bakPath, bakFlags, 0o600);
        entry.bakPath = bakPath;
        fs.writeFileSync(fd, existingBytes);
        fs.fchmodSync(fd, 0o600);
        fs.closeSync(fd);
        fd = null;
      } catch (err) {
        if (fd !== null) {
          try {
            fs.closeSync(fd);
          } catch {}
        }
        throw err;
      } finally {
        existingBytes?.fill(0);
      }
    }
  } catch (err) {
    cleanupTmpFiles();
    cleanupBakFiles();
    throw err;
  }

  // Phase 3: Commit all 4 renames; roll back all committed files on partial failure
  try {
    for (const entry of staged) {
      fs.renameSync(entry.tmpPath!, entry.targetPath);
      entry.tmpPath = null;
      entry.committed = true;
      fs.chmodSync(entry.targetPath, 0o600);
    }
  } catch (commitErr) {
    const rollbackErrors: string[] = [];
    for (let i = staged.length - 1; i >= 0; i--) {
      const entry = staged[i];
      if (!entry.committed) continue;
      try {
        if (entry.symlinkTarget !== null) {
          const restoreLink = path.join(resolvedVault, `.${entry.name}.rollback.${runToken}`);
          try {
            fs.symlinkSync(entry.symlinkTarget, restoreLink);
            fs.renameSync(restoreLink, entry.targetPath);
          } catch (symErr) {
            try {
              fs.unlinkSync(restoreLink);
            } catch {}
            throw symErr;
          }
        } else if (entry.existed && entry.bakPath) {
          fs.renameSync(entry.bakPath, entry.targetPath);
          entry.bakPath = null;
          fs.chmodSync(entry.targetPath, 0o600);
        } else {
          fs.unlinkSync(entry.targetPath);
        }
      } catch (rbErr) {
        rollbackErrors.push(
          `${entry.name}${entry.bakPath ? ` (backup kept at ${entry.bakPath})` : ''}: ${(rbErr as Error).message}`
        );
      }
    }
    cleanupTmpFiles();
    if (rollbackErrors.length === 0) {
      cleanupBakFiles();
      throw commitErr;
    }
    const retained = new Set(
      staged
        .filter((e) => e.bakPath && rollbackErrors.some((msg) => msg.includes(e.bakPath!)))
        .map((e) => e.bakPath)
    );
    for (const entry of staged) {
      if (entry.bakPath && !retained.has(entry.bakPath)) {
        try {
          fs.unlinkSync(entry.bakPath);
        } catch {}
        entry.bakPath = null;
      }
    }
    throw new Error(
      `SHAMIR_VAULT_COMMIT_FAILED (${(commitErr as Error).message}); ROLLBACK_ERRORS: ${rollbackErrors.join('; ')}`
    );
  }

  cleanupBakFiles();
  return staged.map((f) => f.name);
}

export function resolveDeliveryBotToken(
  cliRawToken: string,
  envToken: string | undefined,
  warn: (msg: string) => void = console.error
): string {
  const fromCli = cliRawToken.trim();
  const fromEnv = (envToken ?? '').trim();
  if (fromCli) {
    warn(
      '[admin-ops] SECURITY WARNING: Passing --raw-token on the command line exposes the bot token in process listings (ps aux / /proc). Prefer setting the TP_DELIVERY_BOT_TOKEN environment variable instead.'
    );
  }
  return fromEnv || fromCli;
}

export async function publishClubCardPairWithRollback(opts: {
  primaryCardId: string;
  fallbackCardId: string;
  primaryBody: Record<string, unknown>;
  fallbackBody: Record<string, unknown>;
  postCard: (body: Record<string, unknown>) => Promise<unknown>;
  revokeCard: (cardId: string) => Promise<unknown>;
}): Promise<void> {
  await opts.postCard(opts.primaryBody);
  try {
    await opts.postCard(opts.fallbackBody);
  } catch (fallbackErr) {
    let rollbackStatus = 'revoked';
    try {
      await opts.revokeCard(opts.primaryCardId);
    } catch (revokeErr) {
      rollbackStatus = `revoke_failed:${revokeErr instanceof Error ? revokeErr.message : String(revokeErr)}`;
    }
    const origMsg = fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr);
    throw new Error(
      `CLUB_CARD_FALLBACK_CREATE_FAILED (primary=${opts.primaryCardId}, fallback=${opts.fallbackCardId}, rollback=${rollbackStatus}): ${origMsg}`
    );
  }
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
  invite_id?: string;
  expires_at_ms?: number;
  kind?: 'tpkey1' | 'vip_welcome_trusted' | 'club_card_trusted';
}

export interface UserPskStore {
  version: 1;
  users: Record<string, UserPskRecord>;
  pending_invites: Record<string, PendingInvitePskRecord>;
}

const USER_PSK_AT_REST_FORMAT = 'tp_user_psks_enc_v2';
const USER_PSK_AT_REST_AAD = Buffer.from('tp-admin-user-psks-v2', 'utf8');
const USER_PSK_AT_REST_SALT = Buffer.from('tp-admin-user-psks-salt-v2', 'utf8');
const USER_PSK_LOCK_STALE_MS = 30_000;
const USER_PSK_LOCK_TIMEOUT_MS = 5_000;
const activeInProcessUserPskLocks = new Set<string>();
const syncSleepBuf = new Int32Array(new SharedArrayBuffer(4));

function sleepSyncMs(ms: number): void {
  if (ms <= 0) return;
  try {
    Atomics.wait(syncSleepBuf, 0, 0, ms);
  } catch {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      // Fallback busy wait only if Atomics.wait is blocked on main thread
    }
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    // EPERM means process exists (owned by another user); ESRCH means gone
    return code === 'EPERM';
  }
}

function readTextFileNoFollowUtf8(filePath: string): string {
  const fd = fs.openSync(filePath, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const st = fs.fstatSync(fd);
    if (!st.isFile()) {
      throw new Error(`PRIVATE_FILE_NOT_A_FILE: '${filePath}' must be a regular file`);
    }
    return fs.readFileSync(fd, 'utf8');
  } finally {
    fs.closeSync(fd);
  }
}

export function withUserPskFileLock<T>(vaultDir: string, fn: () => T): T {
  const resolvedDir = path.resolve(vaultDir);
  fs.mkdirSync(resolvedDir, { recursive: true, mode: 0o700 });
  const canonicalDir = (() => {
    try {
      return fs.realpathSync(resolvedDir);
    } catch {
      return resolvedDir;
    }
  })();
  const lockPath = path.join(canonicalDir, 'user-psks.json.lock');
  if (activeInProcessUserPskLocks.has(lockPath)) {
    return fn();
  }

  const deadline = Date.now() + USER_PSK_LOCK_TIMEOUT_MS;
  const openFlags =
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    fs.constants.O_RDWR |
    (fs.constants.O_NOFOLLOW ?? 0);
  let lockedFd: number | null = null;
  let lockedStat: fs.Stats | null = null;
  let attempt = 0;

  while (lockedFd === null) {
    try {
      const fd = fs.openSync(lockPath, openFlags, 0o600);
      try {
        const payload = Buffer.from(
          `${JSON.stringify({
            pid: process.pid,
            token: crypto.randomBytes(8).toString('hex'),
            started_at_ms: Date.now(),
          })}\n`,
          'utf8'
        );
        fs.writeSync(fd, payload, 0, payload.length, 0);
        fs.fchmodSync(fd, 0o600);
        lockedStat = fs.fstatSync(fd);
        lockedFd = fd;
      } catch (writeErr) {
        try {
          fs.closeSync(fd);
        } catch {}
        try {
          fs.unlinkSync(lockPath);
        } catch {}
        throw writeErr;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code === 'ELOOP') {
        throw new Error(`USER_PSK_LOCK_SYMLINK_FORBIDDEN: '${lockPath}' must not be a symlink`);
      }
      if (code !== 'EEXIST') {
        throw err;
      }
      // Inspect existing lockfile for dead PID or stale timeout
      try {
        const st = fs.lstatSync(lockPath);
        if (st.isSymbolicLink()) {
          throw new Error(`USER_PSK_LOCK_SYMLINK_FORBIDDEN: '${lockPath}' must not be a symlink`);
        }
        let holderPid = 0;
        let startedAtMs = Number(st.mtimeMs || 0);
        try {
          const raw = readTextFileNoFollowUtf8(lockPath).trim();
          if (raw) {
            const meta = JSON.parse(raw) as { pid?: number; started_at_ms?: number };
            holderPid = Number(meta?.pid || 0);
            if (Number.isFinite(Number(meta?.started_at_ms)) && Number(meta.started_at_ms) > 0) {
              startedAtMs = Number(meta.started_at_ms);
            }
          }
        } catch {
          // Partial/corrupt lock metadata: fall back to mtime check
        }
        const ageMs = Date.now() - startedAtMs;
        const staleByPid = holderPid > 0 && !isPidAlive(holderPid);
        const staleByAge = ageMs > USER_PSK_LOCK_STALE_MS;
        if (staleByPid || staleByAge) {
          const reSt = fs.lstatSync(lockPath);
          if (!reSt.isSymbolicLink() && reSt.dev === st.dev && reSt.ino === st.ino) {
            try {
              fs.unlinkSync(lockPath);
            } catch {}
            continue;
          }
        }
      } catch (inspectErr) {
        if ((inspectErr as NodeJS.ErrnoException)?.code === 'ENOENT') {
          continue;
        }
        if (inspectErr instanceof Error && inspectErr.message.startsWith('USER_PSK_LOCK_SYMLINK_FORBIDDEN')) {
          throw inspectErr;
        }
      }
      if (Date.now() >= deadline) {
        throw new Error(`USER_PSK_LOCK_TIMEOUT: Timed out waiting for advisory lock '${lockPath}'`);
      }
      attempt++;
      sleepSyncMs(Math.min(100, 10 + attempt * 10));
    }
  }

  activeInProcessUserPskLocks.add(lockPath);
  try {
    return fn();
  } finally {
    activeInProcessUserPskLocks.delete(lockPath);
    try {
      if (lockedStat) {
        const curSt = fs.lstatSync(lockPath);
        if (!curSt.isSymbolicLink() && curSt.isFile() && curSt.dev === lockedStat.dev && curSt.ino === lockedStat.ino) {
          fs.unlinkSync(lockPath);
        }
      }
    } catch {}
    try {
      if (lockedFd !== null) fs.closeSync(lockedFd);
    } catch {}
  }
}

type UserPskKeySource = 'admin_ed25519_private' | 'live_app_key';

function tryDeriveUserPskAtRestKey(
  vaultDir: string,
  preferredSource?: UserPskKeySource
): { key: Buffer; source: UserPskKeySource } | null {
  const resolvedVault = path.resolve(vaultDir);
  const candidates: Array<{ source: UserPskKeySource; file: string }> =
    preferredSource === 'live_app_key'
      ? [
          { source: 'live_app_key', file: 'live_app_key.key' },
          { source: 'admin_ed25519_private', file: 'admin_ed25519_private.key' },
        ]
      : [
          { source: 'admin_ed25519_private', file: 'admin_ed25519_private.key' },
          { source: 'live_app_key', file: 'live_app_key.key' },
        ];

  for (const cand of candidates) {
    const keyPath = path.join(resolvedVault, cand.file);
    if (!fs.existsSync(keyPath)) continue;
    let rawKeyBytes: Uint8Array | null = null;
    try {
      const rawText = readTextFileNoFollowUtf8(keyPath).trim();
      if (!rawText) continue;
      rawKeyBytes = base64UrlToBytes(rawText);
      if (rawKeyBytes.byteLength !== 32 || !rawKeyBytes.some((b) => b !== 0)) {
        continue;
      }
      const derived = Buffer.from(
        crypto.hkdfSync('sha256', Buffer.from(rawKeyBytes), USER_PSK_AT_REST_SALT, USER_PSK_AT_REST_AAD, 32)
      );
      return { key: derived, source: cand.source };
    } catch {
      continue;
    } finally {
      rawKeyBytes?.fill(0);
    }
  }
  return null;
}

function parseValidatedUserPskStoreObject(parsed: Partial<UserPskStore>): UserPskStore {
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
        const cleanInvId = typeof rec.invite_id === 'string' ? rec.invite_id.trim() : '';
        const expMs = Number(rec.expires_at_ms || 0);
        const kind =
          rec.kind === 'vip_welcome_trusted' || rec.kind === 'club_card_trusted' || rec.kind === 'tpkey1'
            ? rec.kind
            : undefined;
        pending[th] = {
          user_psk_b64u: rec.user_psk_b64u.trim(),
          label: String(rec.label || '').trim(),
          created_at: Number(rec.created_at || 0),
          ...(cleanInvId ? { invite_id: cleanInvId } : {}),
          ...(Number.isFinite(expMs) && expMs > 0 ? { expires_at_ms: expMs } : {}),
          ...(kind ? { kind } : {}),
        };
      }
    }
  }
  return { version: 1, users, pending_invites: pending };
}

export function loadUserPskStore(vaultDir: string): UserPskStore {
  const p = path.join(path.resolve(vaultDir), 'user-psks.json');
  const empty: UserPskStore = { version: 1, users: {}, pending_invites: {} };
  if (!fs.existsSync(p)) return empty;
  try {
    const rawJson = JSON.parse(readTextFileNoFollowUtf8(p)) as Record<string, unknown>;
    if (rawJson && rawJson.format === USER_PSK_AT_REST_FORMAT) {
      const ivB64u = String(rawJson.iv_b64u || '').trim();
      const ctB64u = String(rawJson.ct_b64u || '').trim();
      const keySourceRaw = String(rawJson.key_source || '').trim();
      const preferredSource: UserPskKeySource | undefined =
        keySourceRaw === 'live_app_key' || keySourceRaw === 'admin_ed25519_private' ? keySourceRaw : undefined;
      const iv = Buffer.from(base64UrlToBytes(ivB64u));
      const ctAndTag = Buffer.from(base64UrlToBytes(ctB64u));
      if (iv.byteLength !== 12 || ctAndTag.byteLength < 17) {
        throw new Error('USER_PSK_STORE_DECRYPT_FAILED: Invalid encrypted envelope length');
      }
      const keySourcesToTry: UserPskKeySource[] =
        preferredSource === 'live_app_key'
          ? ['live_app_key', 'admin_ed25519_private']
          : ['admin_ed25519_private', 'live_app_key'];
      let decryptedJson: Partial<UserPskStore> | null = null;
      let lastErr: unknown = null;
      const seenSources = new Set<UserPskKeySource>();
      for (const src of keySourcesToTry) {
        const derived = tryDeriveUserPskAtRestKey(vaultDir, src);
        if (!derived || seenSources.has(derived.source)) {
          derived?.key.fill(0);
          continue;
        }
        seenSources.add(derived.source);
        try {
          const cipherBody = ctAndTag.subarray(0, ctAndTag.byteLength - 16);
          const authTag = ctAndTag.subarray(ctAndTag.byteLength - 16);
          const decipher = crypto.createDecipheriv('aes-256-gcm', derived.key, iv);
          decipher.setAAD(USER_PSK_AT_REST_AAD);
          decipher.setAuthTag(authTag);
          const plainBuf = Buffer.concat([decipher.update(cipherBody), decipher.final()]);
          try {
            decryptedJson = JSON.parse(plainBuf.toString('utf8')) as Partial<UserPskStore>;
            break;
          } finally {
            plainBuf.fill(0);
          }
        } catch (decErr) {
          lastErr = decErr;
        } finally {
          derived.key.fill(0);
        }
      }
      if (!decryptedJson) {
        throw new Error(
          `USER_PSK_STORE_DECRYPT_FAILED: Unable to decrypt '${p}' with vault key (${
            lastErr instanceof Error ? lastErr.message : 'missing key'
          })`
        );
      }
      return parseValidatedUserPskStoreObject(decryptedJson);
    }
    return parseValidatedUserPskStoreObject(rawJson as Partial<UserPskStore>);
  } catch (err) {
    throw new Error(`USER_PSK_STORE_CORRUPT: Refuse to overwrite unreadable '${p}': ${(err as Error).message}`);
  }
}

export function saveUserPskStore(
  vaultDir: string,
  store: UserPskStore,
  opts?: { requireEncrypted?: boolean }
): void {
  const resolvedVault = path.resolve(vaultDir);
  const p = path.join(resolvedVault, 'user-psks.json');
  withUserPskFileLock(resolvedVault, () => {
    const derived = tryDeriveUserPskAtRestKey(resolvedVault);
    if (!derived) {
      if (opts?.requireEncrypted) {
        throw new Error(`USER_PSK_VAULT_KEY_REQUIRED: Cannot encrypt '${p}' without admin_ed25519_private.key or live_app_key.key`);
      }
      writeJsonFile0600(p, store);
      return;
    }
    const plainBuf = Buffer.from(JSON.stringify(store), 'utf8');
    try {
      const iv = crypto.randomBytes(12);
      const cipher = crypto.createCipheriv('aes-256-gcm', derived.key, iv);
      cipher.setAAD(USER_PSK_AT_REST_AAD);
      const ct = Buffer.concat([cipher.update(plainBuf), cipher.final()]);
      const tag = cipher.getAuthTag();
      const ctAndTag = Buffer.concat([ct, tag]);
      const encryptedEnvelope = {
        format: USER_PSK_AT_REST_FORMAT,
        alg: 'A256GCM',
        kdf: 'HKDF-SHA256',
        key_source: derived.source,
        iv_b64u: bytesToBase64Url(new Uint8Array(iv)),
        ct_b64u: bytesToBase64Url(new Uint8Array(ctAndTag)),
      };
      writeJsonFile0600(p, encryptedEnvelope);
    } finally {
      plainBuf.fill(0);
      derived.key.fill(0);
    }
  });
}

export function resolveOrCreateTrustedUserPsk(
  vaultDir: string,
  targetUserHash: string
): { userPskBytes: Uint8Array; reused: boolean } {
  const uh = targetUserHash.trim();
  if (uh) {
    const pskStore = loadUserPskStore(vaultDir);
    const existingB64u = String(pskStore.users[uh]?.user_psk_b64u || '').trim();
    if (existingB64u) {
      const existingBytes = base64UrlToBytes(existingB64u);
      const isNonZero = existingBytes.byteLength === 32 && existingBytes.some((b) => b !== 0);
      if (isNonZero) {
        return { userPskBytes: existingBytes, reused: true };
      }
      existingBytes.fill(0);
    }
  }
  return { userPskBytes: new Uint8Array(crypto.randomBytes(32)), reused: false };
}

export interface TrustedInvitePolicyInput {
  deviceTier: 'leaf' | 'trusted';
  resolvedTargetUh: string;
  allowNewUnboundAccount: boolean;
  forceNewPsk: boolean;
  reusedUserPsk: boolean;
  serverUsers: Array<Record<string, unknown>>;
}

export interface TrustedInvitePolicyResult {
  mode: 'leaf' | 'new_unbound' | 'reused_target_psk' | 'new_target_psk' | 'forced_new_psk';
  warning?: string;
}

export function validateTrustedInvitePolicy(
  input: TrustedInvitePolicyInput
): TrustedInvitePolicyResult {
  if (input.deviceTier !== 'trusted') {
    return { mode: 'leaf' };
  }
  const uh = String(input.resolvedTargetUh || '').trim();
  if (!uh) {
    if (!input.allowNewUnboundAccount) {
      throw new Error(
        'TRUSTED_INVITE_REQUIRES_TARGET: Ungebundene --tier trusted Einladung erfordert --target-user-hash oder --tg-id (für ein komplett neues Konto ohne Telegram explizit --allow-new-unbound-account übergeben).'
      );
    }
    return { mode: 'new_unbound' };
  }
  if (input.reusedUserPsk) {
    return { mode: 'reused_target_psk' };
  }
  const existingUser = (Array.isArray(input.serverUsers) ? input.serverUsers : []).find(
    (u) => String(u?.user_hash || '').trim() === uh
  );
  const existingDevices = Array.isArray(existingUser?.devices) ? existingUser.devices : [];
  const hasExistingAccountState = Boolean(
    existingUser &&
      (existingDevices.length > 0 ||
        Boolean(existingUser.has_recovery_vault) ||
        Boolean(existingUser.has_br_password) ||
        String(existingUser.role || '').trim().toLowerCase() === 'admin' ||
        String(existingUser.role || '').trim().toLowerCase() === 'trusted')
  );
  if (hasExistingAccountState) {
    if (!input.forceNewPsk) {
      throw new Error(
        `EXISTING_USER_PSK_MISSING_LOCALLY: Für das bestehende Konto '${uh}' fehlt der lokale user_psk in user-psks.json. Bitte zuerst .tpvault.enc/user-psks.json wiederherstellen oder das Zweitgerät per 6-Ziffern-Live-Pairing koppeln (Notfall-Override nur mit --force-new-psk).`
      );
    }
    return {
      mode: 'forced_new_psk',
      warning: `[WARN] FORCE_NEW_PSK: Neues user_psk wird explizit für das bestehende Konto '${uh}' erzeugt — bestehende Geräte müssen bei Bedarf neu gekoppelt werden.`,
    };
  }
  return { mode: 'new_target_psk' };
}

export function persistTrustedUserPskIfAbsent(
  vaultDir: string,
  targetUserHash: string,
  userPskBytes: Uint8Array,
  label: string,
  source: string
): boolean {
  const uh = targetUserHash.trim();
  if (!uh) return false;
  return withUserPskFileLock(vaultDir, () => {
    const pskStore = loadUserPskStore(vaultDir);
    const existing = pskStore.users[uh];
    if (existing && String(existing.user_psk_b64u || '').trim()) {
      if (!existing.label && label.trim()) {
        existing.label = label.trim();
        saveUserPskStore(vaultDir, pskStore);
      }
      return false;
    }
    pskStore.users[uh] = {
      user_psk_b64u: bytesToBase64Url(userPskBytes),
      label: label.trim(),
      bound_at: Date.now(),
      source,
    };
    saveUserPskStore(vaultDir, pskStore);
    return true;
  });
}

export function removeUserPskIfExact(
  vaultDir: string,
  targetUserHash: string,
  expectedPskB64u: string
): boolean {
  const uh = targetUserHash.trim();
  const expected = expectedPskB64u.trim();
  if (!uh || !expected) return false;
  return withUserPskFileLock(vaultDir, () => {
    const pskStore = loadUserPskStore(vaultDir);
    if (pskStore.users[uh] && pskStore.users[uh].user_psk_b64u.trim() === expected) {
      delete pskStore.users[uh];
      saveUserPskStore(vaultDir, pskStore);
      return true;
    }
    return false;
  });
}

export function persistPendingTrustedInvitePsk(
  vaultDir: string,
  inviteId: string,
  userPskBytes: Uint8Array,
  label: string,
  expiresAtMs: number,
  kind: 'vip_welcome_trusted' | 'club_card_trusted' = 'vip_welcome_trusted'
): boolean {
  const cleanId = inviteId.trim();
  if (!/^(?:inv|cc)_[a-zA-Z0-9_-]{4,60}$/.test(cleanId)) {
    throw new Error(`INVALID_PENDING_INVITE_ID:${cleanId}`);
  }
  if (userPskBytes.byteLength !== 32 || !userPskBytes.some((b) => b !== 0)) {
    throw new Error('INVALID_PENDING_USER_PSK');
  }
  return withUserPskFileLock(vaultDir, () => {
    const pskStore = loadUserPskStore(vaultDir);
    pskStore.pending_invites[cleanId] = {
      user_psk_b64u: bytesToBase64Url(userPskBytes),
      label: label.trim(),
      created_at: Date.now(),
      invite_id: cleanId,
      expires_at_ms: Number.isFinite(expiresAtMs) && expiresAtMs > 0 ? Math.round(expiresAtMs) : 0,
      kind,
    };
    saveUserPskStore(vaultDir, pskStore);
    return true;
  });
}

export function removePendingTrustedInvitePsk(vaultDir: string, inviteId: string): boolean {
  const cleanId = inviteId.trim();
  if (!cleanId) return false;
  return withUserPskFileLock(vaultDir, () => {
    const p = path.join(path.resolve(vaultDir), 'user-psks.json');
    if (!fs.existsSync(p)) return false;
    const pskStore = loadUserPskStore(vaultDir);
    if (!pskStore.pending_invites[cleanId]) return false;
    delete pskStore.pending_invites[cleanId];
    saveUserPskStore(vaultDir, pskStore);
    return true;
  });
}

export function isDefinitiveAdmin4xxError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err || '');
  const m = msg.match(/\bHTTP\s+(4\d\d)\b/);
  if (!m) return false;
  const code = Number(m[1]);
  return code >= 400 && code < 500 && code !== 408;
}

export async function publishTrustedWelcomeInviteWithPrePersist<T>(opts: {
  vaultDir: string;
  inviteId: string;
  resolvedTargetUh: string;
  userPskBytes: Uint8Array | null;
  reusedUserPsk: boolean;
  label: string;
  estimatedExpiresAtMs: number;
  postInvite: () => Promise<T>;
  extractExpiresAtMs?: (res: T) => number;
}): Promise<T> {
  let persistedPending = false;
  let persistedBoundUser = false;
  const pskB64u = opts.userPskBytes ? bytesToBase64Url(opts.userPskBytes) : '';

  if (opts.userPskBytes) {
    if (opts.resolvedTargetUh) {
      if (!opts.reusedUserPsk) {
        persistedBoundUser = persistTrustedUserPskIfAbsent(
          opts.vaultDir,
          opts.resolvedTargetUh,
          opts.userPskBytes,
          opts.label,
          'vip_welcome_trusted'
        );
      }
    } else {
      persistPendingTrustedInvitePsk(
        opts.vaultDir,
        opts.inviteId,
        opts.userPskBytes,
        opts.label,
        opts.estimatedExpiresAtMs,
        'vip_welcome_trusted'
      );
      persistedPending = true;
    }
  }

  try {
    const res = await opts.postInvite();
    if (persistedPending && opts.userPskBytes && opts.extractExpiresAtMs) {
      const serverExpMs = opts.extractExpiresAtMs(res);
      if (Number.isFinite(serverExpMs) && serverExpMs > 0 && serverExpMs !== opts.estimatedExpiresAtMs) {
        persistPendingTrustedInvitePsk(
          opts.vaultDir,
          opts.inviteId,
          opts.userPskBytes,
          opts.label,
          serverExpMs,
          'vip_welcome_trusted'
        );
      }
    }
    return res;
  } catch (err) {
    // Roll back pre-persisted PSK ONLY on definitive 4xx rejection (never on timeout/network abort/5xx,
    // where the Worker may have already committed the invite in D1).
    if (isDefinitiveAdmin4xxError(err)) {
      if (persistedPending) {
        try {
          removePendingTrustedInvitePsk(opts.vaultDir, opts.inviteId);
        } catch {}
      }
      if (persistedBoundUser && pskB64u) {
        try {
          removeUserPskIfExact(opts.vaultDir, opts.resolvedTargetUh, pskB64u);
        } catch {}
      }
    }
    throw err;
  }
}

export function isWelcomePendingInviteEntry(key: string, rec: PendingInvitePskRecord): boolean {
  if (rec.kind === 'club_card_trusted' || /^cc_[a-zA-Z0-9_-]{4,60}$/.test(key)) return false;
  return rec.kind === 'vip_welcome_trusted' || Boolean(rec.invite_id) || /^inv_[a-zA-Z0-9_-]{4,60}$/.test(key);
}

export function isClubCardPendingInviteEntry(key: string, rec: PendingInvitePskRecord): boolean {
  return rec.kind === 'club_card_trusted' || /^cc_[a-zA-Z0-9_-]{4,60}$/.test(key);
}

export function hasPendingWelcomeInvitePsks(store: UserPskStore): boolean {
  return Object.entries(store.pending_invites).some(([k, rec]) => isWelcomePendingInviteEntry(k, rec));
}

export function hasPendingClubCardInvitePsks(store: UserPskStore): boolean {
  return Object.entries(store.pending_invites).some(([k, rec]) => isClubCardPendingInviteEntry(k, rec));
}

export async function fetchAllWelcomeInvitesPaginated(opts: {
  statusFilter?: string;
  pageSize?: number;
  maxPages?: number;
  fetchPage: (apiPath: string) => Promise<Record<string, unknown>>;
}): Promise<{ invites: Array<Record<string, unknown>>; truncated: boolean; pagesFetched: number }> {
  const stFilter = String(opts.statusFilter || 'all').trim().toLowerCase() || 'all';
  const pageSize = Math.max(1, Math.min(200, Number(opts.pageSize || 200)));
  const maxPages = Math.max(1, Math.min(500, Number(opts.maxPages || 200)));
  const seen = new Set<string>();
  const invites: Array<Record<string, unknown>> = [];
  let cursorCreatedAtMs: number | null = null;
  let cursorInviteId: string | null = null;
  let truncated = false;
  let pagesFetched = 0;

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const params = new URLSearchParams();
    if (stFilter && stFilter !== 'all') {
      params.set('status', stFilter);
    }
    params.set('limit', String(pageSize));
    if (cursorCreatedAtMs !== null && cursorInviteId) {
      params.set('before_created_at_ms', String(cursorCreatedAtMs));
      params.set('before_invite_id', cursorInviteId);
    }
    const apiPath = `/api/v1/admin/welcome-invites?${params.toString()}`;
    const data = await opts.fetchPage(apiPath);
    pagesFetched++;
    const pageRows = Array.isArray(data.invites) ? (data.invites as Array<Record<string, unknown>>) : [];
    let added = 0;
    for (const row of pageRows) {
      const id = String(row?.invite_id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      invites.push(row);
      added++;
    }
    const hasMore = Boolean(data.has_more);
    const nextCursor = data.next_cursor && typeof data.next_cursor === 'object'
      ? (data.next_cursor as Record<string, unknown>)
      : null;
    if (!hasMore || !nextCursor || pageRows.length === 0 || added === 0) {
      truncated = hasMore;
      break;
    }
    const nextCreated = Number(nextCursor.before_created_at_ms ?? 0);
    const nextId = String(nextCursor.before_invite_id || '').trim();
    if (!Number.isFinite(nextCreated) || nextCreated <= 0 || !nextId) {
      truncated = true;
      break;
    }
    if (pageIdx === maxPages - 1) {
      truncated = true;
      break;
    }
    cursorCreatedAtMs = nextCreated;
    cursorInviteId = nextId;
  }

  return { invites, truncated, pagesFetched };
}

export async function fetchAllClubCardsPaginated(opts: {
  statusFilter?: string;
  pageSize?: number;
  maxPages?: number;
  fetchPage: (apiPath: string) => Promise<Record<string, unknown>>;
}): Promise<{ cards: Array<Record<string, unknown>>; truncated: boolean; pagesFetched: number }> {
  const stFilter = String(opts.statusFilter || 'all').trim().toLowerCase() || 'all';
  const pageSize = Math.max(1, Math.min(200, Number(opts.pageSize || 200)));
  const maxPages = Math.max(1, Math.min(500, Number(opts.maxPages || 200)));
  const seen = new Set<string>();
  const cards: Array<Record<string, unknown>> = [];
  let cursorCreatedAtMs: number | null = null;
  let cursorCardId: string | null = null;
  let truncated = false;
  let pagesFetched = 0;

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx++) {
    const params = new URLSearchParams();
    if (stFilter && stFilter !== 'all') {
      params.set('status', stFilter);
    }
    params.set('limit', String(pageSize));
    if (cursorCreatedAtMs !== null && cursorCardId) {
      params.set('before_created_at_ms', String(cursorCreatedAtMs));
      params.set('before_card_id', cursorCardId);
    }
    const apiPath = `/api/v1/admin/club-cards?${params.toString()}`;
    const data = await opts.fetchPage(apiPath);
    pagesFetched++;
    const pageRows = Array.isArray(data.cards) ? (data.cards as Array<Record<string, unknown>>) : [];
    let added = 0;
    for (const row of pageRows) {
      const id = String(row?.card_id || '').trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      cards.push(row);
      added++;
    }
    const hasMore = Boolean(data.has_more);
    const nextCursor = data.next_cursor && typeof data.next_cursor === 'object'
      ? (data.next_cursor as Record<string, unknown>)
      : null;
    if (!hasMore || !nextCursor || pageRows.length === 0 || added === 0) {
      truncated = hasMore;
      break;
    }
    const nextCreated = Number(nextCursor.before_created_at_ms ?? 0);
    const nextId = String(nextCursor.before_card_id || '').trim();
    if (!Number.isFinite(nextCreated) || nextCreated <= 0 || !nextId) {
      truncated = true;
      break;
    }
    if (pageIdx === maxPages - 1) {
      truncated = true;
      break;
    }
    cursorCreatedAtMs = nextCreated;
    cursorCardId = nextId;
  }

  return { cards, truncated, pagesFetched };
}

export function syncPendingTrustedInvitePsks(opts: {
  vaultDir: string;
  serverInvites: Array<Record<string, unknown>>;
  nowMs?: number;
  serverListPossiblyTruncated?: boolean;
}): {
  boundUsers: Array<{ invite_id: string; user_hash: string }>;
  prunedInvites: string[];
  remainingPending: number;
} {
  const nowMs = opts.nowMs ?? Date.now();
  return withUserPskFileLock(opts.vaultDir, () => {
    const store = loadUserPskStore(opts.vaultDir);
    const byId = new Map<string, Record<string, unknown>>();
    for (const row of opts.serverInvites) {
      const id = String(row?.invite_id || '').trim();
      if (id) byId.set(id, row);
    }

    let changed = false;
    const boundUsers: Array<{ invite_id: string; user_hash: string }> = [];
    const prunedInvites: string[] = [];

    for (const [key, rec] of Object.entries(store.pending_invites)) {
      if (!isWelcomePendingInviteEntry(key, rec)) continue;
      const invId = String(rec.invite_id || key).trim();
      const srv = byId.get(invId);
      if (srv) {
        const st = String(srv.status || '').trim().toLowerCase();
        const claimedUh = String(srv.target_user_hash || '').trim();
        const claimedDev = String(srv.claimed_by_device_id || '').trim();
        const expMs = Number(srv.expires_at_ms || rec.expires_at_ms || 0);
        if (st === 'completed' && claimedUh) {
          const existing = store.users[claimedUh];
          if (!existing || !String(existing.user_psk_b64u || '').trim()) {
            store.users[claimedUh] = {
              user_psk_b64u: rec.user_psk_b64u,
              label: rec.label || '',
              bound_at: nowMs,
              source: `vip_welcome_trusted:${invId}`,
            };
            changed = true;
            boundUsers.push({ invite_id: invId, user_hash: claimedUh });
          } else {
            if (existing.user_psk_b64u.trim() !== rec.user_psk_b64u.trim()) {
              console.warn(
                `[WARN] TRUSTED_PSK_MISMATCH: Invite '${invId}' wurde vom bestehenden Konto '${claimedUh}' mit abweichendem user_psk eingelöst. Bestehender PSK bleibt erhalten — betroffenes Gerät bei nächster Key-Rotation prüfen/neu koppeln.`
              );
            }
            if (!existing.label && rec.label) {
              existing.label = rec.label;
              changed = true;
            }
          }
          if (rec.label) {
            saveAdminContactLabel(opts.vaultDir, claimedUh, rec.label);
          }
          delete store.pending_invites[key];
          changed = true;
          continue;
        }
        if (st === 'claimed_lock') {
          continue;
        }
        if (
          st === 'revoked' ||
          st === 'burned' ||
          (st === 'pending' && expMs > 0 && expMs <= nowMs) ||
          (st === 'claimed_lock' && !claimedDev && expMs > 0 && expMs <= nowMs)
        ) {
          delete store.pending_invites[key];
          prunedInvites.push(invId);
          changed = true;
        }
      } else if (!opts.serverListPossiblyTruncated || (rec.expires_at_ms && rec.expires_at_ms > 0 && rec.expires_at_ms <= nowMs)) {
        delete store.pending_invites[key];
        prunedInvites.push(invId);
        changed = true;
      }
    }

    // Reconcile already-bound br_... user PSKs whose completed welcome_envelopes row subsequently linked to Telegram
    for (const [oldUh, userRec] of Object.entries(store.users)) {
      if (!/^br_[0-9a-f]{24,32}$/i.test(oldUh)) continue;
      const src = String(userRec?.source || '').trim();
      if (!src.startsWith('vip_welcome_trusted:')) continue;
      const invId = src.slice('vip_welcome_trusted:'.length).trim();
      if (!invId) continue;
      const srv = byId.get(invId);
      if (!srv) continue;
      const st = String(srv.status || '').trim().toLowerCase();
      const claimedUh = String(srv.target_user_hash || '').trim();
      if (st === 'completed' && claimedUh && claimedUh !== oldUh && !/^br_[0-9a-f]{24,32}$/i.test(claimedUh)) {
        const existingTarget = store.users[claimedUh];
        if (!existingTarget || !String(existingTarget.user_psk_b64u || '').trim()) {
          store.users[claimedUh] = {
            user_psk_b64u: userRec.user_psk_b64u,
            label: userRec.label || '',
            bound_at: nowMs,
            source: src,
          };
          if (userRec.label) {
            saveAdminContactLabel(opts.vaultDir, claimedUh, userRec.label);
          }
          boundUsers.push({ invite_id: invId, user_hash: claimedUh });
          changed = true;
        }
      }
    }

    if (changed) {
      saveUserPskStore(opts.vaultDir, store);
    }
    return {
      boundUsers,
      prunedInvites,
      remainingPending: Object.keys(store.pending_invites).length,
    };
  });
}

export function syncPendingTrustedClubCardPsks(opts: {
  vaultDir: string;
  serverCards: Array<Record<string, unknown>>;
  nowMs?: number;
  serverListPossiblyTruncated?: boolean;
}): {
  boundUsers: Array<{ card_id: string; user_hash: string }>;
  prunedCards: string[];
  remainingPending: number;
} {
  const nowMs = opts.nowMs ?? Date.now();
  return withUserPskFileLock(opts.vaultDir, () => {
    const store = loadUserPskStore(opts.vaultDir);
    const byId = new Map<string, Record<string, unknown>>();
    for (const row of opts.serverCards) {
      const id = String(row?.card_id || '').trim();
      if (id) byId.set(id, row);
    }

    let changed = false;
    const boundUsers: Array<{ card_id: string; user_hash: string }> = [];
    const prunedCards: string[] = [];

    for (const [key, rec] of Object.entries(store.pending_invites)) {
      if (!isClubCardPendingInviteEntry(key, rec)) continue;
      const cid = String(rec.invite_id || key).trim();
      const srv = byId.get(cid);
      if (srv) {
        const pairedId = String(srv.paired_card_id || '').trim();
        const siblingSrv =
          (pairedId ? byId.get(pairedId) : undefined) ||
          opts.serverCards.find((r) => String(r?.paired_card_id || '').trim() === cid);
        const st = String(srv.status || '').trim().toLowerCase();
        const sibSt = String(siblingSrv?.status || '').trim().toLowerCase();
        const cardUh = String(srv.user_hash || siblingSrv?.user_hash || '').trim();
        const claimCount = Math.max(
          Number(srv.claims_count ?? srv.claim_count ?? 0),
          Number(siblingSrv?.claims_count ?? siblingSrv?.claim_count ?? 0)
        );
        const expMs = Number(srv.expires_at_ms || siblingSrv?.expires_at_ms || rec.expires_at_ms || 0);
        const isBoundTelegramUh = Boolean(cardUh && !/^br_[0-9a-f]{24,32}$/i.test(cardUh));
        if ((claimCount > 0 || isBoundTelegramUh) && cardUh) {
          const existing = store.users[cardUh];
          if (!existing || !String(existing.user_psk_b64u || '').trim()) {
            store.users[cardUh] = {
              user_psk_b64u: rec.user_psk_b64u,
              label: rec.label || '',
              bound_at: nowMs,
              source: `vip_club_card_trusted:${cid}`,
            };
            changed = true;
            boundUsers.push({ card_id: cid, user_hash: cardUh });
          } else if (!existing.label && rec.label) {
            existing.label = rec.label;
            changed = true;
          }
          if (rec.label) {
            saveAdminContactLabel(opts.vaultDir, cardUh, rec.label);
          }
          if (
            isBoundTelegramUh ||
            ((st === 'revoked' || st === 'burned') && (!siblingSrv || sibSt === 'revoked' || sibSt === 'burned')) ||
            (expMs > 0 && expMs <= nowMs)
          ) {
            delete store.pending_invites[key];
            changed = true;
          }
          continue;
        }
        if (st === 'revoked' || st === 'burned' || (expMs > 0 && expMs <= nowMs)) {
          delete store.pending_invites[key];
          prunedCards.push(cid);
          changed = true;
        }
      } else if (!opts.serverListPossiblyTruncated || (rec.expires_at_ms && rec.expires_at_ms > 0 && rec.expires_at_ms <= nowMs)) {
        delete store.pending_invites[key];
        prunedCards.push(cid);
        changed = true;
      }
    }

    // Reconcile already-bound br_... user PSKs whose club_cards row subsequently linked to Telegram
    for (const [oldUh, userRec] of Object.entries(store.users)) {
      if (!/^br_[0-9a-f]{24,32}$/i.test(oldUh)) continue;
      const src = String(userRec?.source || '').trim();
      if (!src.startsWith('vip_club_card_trusted:')) continue;
      const cid = src.slice('vip_club_card_trusted:'.length).trim();
      if (!cid) continue;
      const srv = byId.get(cid);
      if (!srv) continue;
      const pairedId = String(srv.paired_card_id || '').trim();
      const siblingSrv =
        (pairedId ? byId.get(pairedId) : undefined) ||
        opts.serverCards.find((r) => String(r?.paired_card_id || '').trim() === cid);
      const cardUh = String(srv.user_hash || siblingSrv?.user_hash || '').trim();
      if (cardUh && cardUh !== oldUh && !/^br_[0-9a-f]{24,32}$/i.test(cardUh)) {
        const existingTarget = store.users[cardUh];
        if (!existingTarget || !String(existingTarget.user_psk_b64u || '').trim()) {
          store.users[cardUh] = {
            user_psk_b64u: userRec.user_psk_b64u,
            label: userRec.label || '',
            bound_at: nowMs,
            source: src,
          };
          if (userRec.label) {
            saveAdminContactLabel(opts.vaultDir, cardUh, userRec.label);
          }
          boundUsers.push({ card_id: cid, user_hash: cardUh });
          changed = true;
        }
      }
    }

    if (changed) {
      saveUserPskStore(opts.vaultDir, store);
    }
    return {
      boundUsers,
      prunedCards,
      remainingPending: Object.keys(store.pending_invites).length,
    };
  });
}

export function formatVisibleClubCardsList(
  rawCards: Array<Record<string, unknown>>,
  localCards: Record<string, ClubCardLocalRecord>,
  contacts: Record<string, { label?: string; tg_user_id?: string }>
): Array<Record<string, unknown>> {
  const byId = new Map<string, Record<string, unknown>>();
  for (const row of rawCards) {
    const cid = String(row.card_id || '').trim();
    if (cid) byId.set(cid, row);
  }
  const visible: Array<Record<string, unknown>> = [];
  for (const row of rawCards) {
    const cid = String(row.card_id || '').trim();
    if (!cid) continue;
    const pairedCid = String(row.paired_card_id || '').trim();
    const isFallbackRow = cid.endsWith('_fb');
    if (isFallbackRow) {
      const parentId = pairedCid && !pairedCid.endsWith('_fb') ? pairedCid : cid.slice(0, -3);
      if (parentId && byId.has(parentId)) {
        // Parent card is present -> hide companion `_fb` row (managed atomically with parent)
        continue;
      }
      // Parent card is missing -> keep orphaned `_fb` visible so admin can inspect & revoke it
      const uh = String(row.user_hash || '');
      const localParent = parentId ? localCards[parentId] : undefined;
      visible.push({
        ...row,
        name: `${localParent?.name || contacts[uh]?.label || 'VIP-Clubkarte'} (Verwaister Fallback)`,
        paired_card_id: pairedCid || parentId || null,
        fallback_card_id: cid,
        has_local_print_data: false,
        is_bound_account: !/^br_[0-9a-f]{24,32}$/i.test(uh),
        is_orphaned_fallback: true,
      });
      continue;
    }

    const uh = String(row.user_hash || '');
    const local = localCards[cid];
    const fbId = pairedCid || local?.fallback_card_id || `${cid}_fb`;
    const fbRow = byId.get(fbId);
    visible.push({
      ...row,
      name: local?.name || contacts[uh]?.label || 'VIP-Clubkarte',
      paired_card_id: fbId,
      fallback_card_id: fbId,
      fallback_status: fbRow ? String(fbRow.status || '') : null,
      has_local_print_data: Boolean(local && local.status === 'active' && local.payload_string),
      is_bound_account: !/^br_[0-9a-f]{24,32}$/i.test(uh),
      is_orphaned_fallback: false,
    });
  }
  return visible;
}

export interface PruneLocalVaultResult {
  ok: true;
  vault_dir: string;
  online_synced: boolean;
  pruned_vip_invites_meta: number;
  pruned_club_cards: number;
  pruned_pending_psks: number;
  skipped_offline_pending_psks: number;
  remaining_vip_invites_meta: number;
  remaining_club_cards: number;
  remaining_pending_psks: number;
  stale_club_card_html_files: string[];
  warnings: string[];
}

export function pruneExpiredLocalVaultStores(
  vaultDir: string,
  nowMs: number = Date.now(),
  opts?: { onlineSynced?: boolean; forceOfflinePendingPrune?: boolean }
): PruneLocalVaultResult {
  const resolvedVault = path.resolve(vaultDir);
  const onlineSynced = Boolean(opts?.onlineSynced);
  const forceOfflinePendingPrune = Boolean(opts?.forceOfflinePendingPrune);
  const allowPendingPrune = onlineSynced || forceOfflinePendingPrune;

  let prunedVipMeta = 0;
  let prunedCards = 0;
  let prunedPending = 0;
  let skippedOfflinePending = 0;
  const expiredOrRevokedInviteIds = new Set<string>();

  const metaPath = path.join(resolvedVault, 'vip-invites-meta.json');
  let remainingVipMeta = 0;
  if (fs.existsSync(metaPath)) {
    const metaStore = loadVipInvitesMetaStore(resolvedVault);
    let metaChanged = false;
    for (const [id, rec] of Object.entries(metaStore)) {
      const st = String(rec?.status || 'pending').trim().toLowerCase();
      const expMs = Number(rec?.expires_at_ms || 0);
      const isDone = st === 'completed' || st === 'revoked' || st === 'burned';
      const isExpired = expMs > 0 && expMs <= nowMs;
      if (isDone || isExpired) {
        if (st === 'revoked' || st === 'burned' || isExpired) {
          expiredOrRevokedInviteIds.add(id);
        }
        delete metaStore[id];
        prunedVipMeta++;
        metaChanged = true;
      }
    }
    remainingVipMeta = Object.keys(metaStore).length;
    if (metaChanged) {
      saveVipInvitesMetaStore(resolvedVault, metaStore);
    }
  }

  const cardsPath = path.join(resolvedVault, 'vip-club-cards.json');
  let remainingCards = 0;
  if (fs.existsSync(cardsPath)) {
    const cardsStore = loadClubCardsLocalStore(resolvedVault);
    let cardsChanged = false;
    for (const [cid, rec] of Object.entries(cardsStore)) {
      const st = String(rec?.status || 'active').trim().toLowerCase();
      const expMs = Number(rec?.expires_at_ms || 0);
      const missingPayloads = !String(rec?.payload_string || '').trim() && !String(rec?.fallback_payload_string || '').trim();
      if (st === 'revoked' || st === 'burned' || (expMs > 0 && expMs <= nowMs) || missingPayloads) {
        delete cardsStore[cid];
        prunedCards++;
        cardsChanged = true;
      }
    }
    remainingCards = Object.keys(cardsStore).length;
    if (cardsChanged) {
      saveClubCardsLocalStore(resolvedVault, cardsStore);
    }
  }

  const pskPath = path.join(resolvedVault, 'user-psks.json');
  let remainingPending = 0;
  if (fs.existsSync(pskPath)) {
    withUserPskFileLock(resolvedVault, () => {
      const pskStore = loadUserPskStore(resolvedVault);
      let pskChanged = false;
      const FALLBACK_MAX_PENDING_AGE_MS = 14 * 24 * 60 * 60 * 1000;
      for (const [key, rec] of Object.entries(pskStore.pending_invites)) {
        const invId = String(rec.invite_id || key).trim();
        const expMs = Number(rec.expires_at_ms || 0);
        const isExpired = expMs > 0 && expMs <= nowMs;
        const isKnownDead = expiredOrRevokedInviteIds.has(invId);
        const isStaleNoExp =
          (isWelcomePendingInviteEntry(key, rec) || isClubCardPendingInviteEntry(key, rec)) &&
          expMs === 0 &&
          Number(rec.created_at || 0) > 0 &&
          nowMs - Number(rec.created_at || 0) > FALLBACK_MAX_PENDING_AGE_MS;
        if (isExpired || isKnownDead || isStaleNoExp) {
          if (!allowPendingPrune) {
            skippedOfflinePending++;
            continue;
          }
          delete pskStore.pending_invites[key];
          prunedPending++;
          pskChanged = true;
        }
      }
      remainingPending = Object.keys(pskStore.pending_invites).length;
      if (pskChanged) {
        saveUserPskStore(resolvedVault, pskStore);
      }
    });
  }

  const staleHtmlFiles: string[] = [];
  if (fs.existsSync(resolvedVault)) {
    for (const entry of fs.readdirSync(resolvedVault)) {
      if (!/^teleport-vip-clubkarte-.*\.html$/i.test(entry)) continue;
      const fullPath = path.resolve(resolvedVault, entry);
      if (!fullPath.startsWith(resolvedVault + path.sep)) continue;
      try {
        if (fs.lstatSync(fullPath).isFile()) {
          staleHtmlFiles.push(entry);
        }
      } catch {
        // Ignore vanished entries
      }
    }
    staleHtmlFiles.sort();
  }

  const warnings: string[] = [];
  if (skippedOfflinePending > 0) {
    warnings.push(
      `OFFLINE_PENDING_PSK_PROTECTED: ${skippedOfflinePending} offene Trusted-Einladungs-PSK(s) wurden im Offline-Modus geschützt (nicht gelöscht), um Datenverlust bei bereits eingelösten Einladungen zu verhindern. Nutze --worker-url <URL> für Online-Sync oder explizit --force-offline-prune.`
    );
  }
  if (staleHtmlFiles.length > 0) {
    warnings.push(
      `WARNUNG: ${staleHtmlFiles.length} temporäre Clubkarten-HTML-Datei(en) im Tresor-Ordner gefunden (${staleHtmlFiles.slice(0, 5).join(', ')}${staleHtmlFiles.length > 5 ? ', …' : ''}). Diese enthalten druckbare Zugangscodes — nach dem Ausdrucken bitte sicher löschen!`
    );
  }

  return {
    ok: true,
    vault_dir: resolvedVault,
    online_synced: onlineSynced,
    pruned_vip_invites_meta: prunedVipMeta,
    pruned_club_cards: prunedCards,
    pruned_pending_psks: prunedPending,
    skipped_offline_pending_psks: skippedOfflinePending,
    remaining_vip_invites_meta: remainingVipMeta,
    remaining_club_cards: remainingCards,
    remaining_pending_psks: remainingPending,
    stale_club_card_html_files: staleHtmlFiles,
    warnings,
  };
}

// ============================================================================
// K4 Helpers: X25519 Escrow, Keyring History, Live Pairing & Printable Club Card
// ============================================================================

export interface AppKeyringHistoryStore {
  version: 1;
  active_app_key_version: number;
  app_keys: Record<string, string>;
  updated_at_ms: number;
}

export interface VipInviteLocalMeta {
  invite_id: string;
  name: string;
  device_tier: WelcomeDeviceTier;
  created_at_ms: number;
  expires_at_ms: number;
  status?: string;
}

export interface ClubCardLocalRecord {
  card_id: string;
  fallback_card_id: string;
  user_hash: string;
  name: string;
  device_tier: WelcomeDeviceTier;
  status: 'active' | 'revoked';
  worker_origin: string;
  qr_fragment_url: string;
  payload_string: string;
  fallback_code16: string;
  fallback_payload_string: string;
  created_at_ms: number;
  expires_at_ms?: number;
  max_claims?: number;
  require_telegram?: boolean;
  bound_telegram?: boolean;
}

export function ensureAdminEscrowKeypair(vaultDir: string): {
  created: boolean;
  publicKeyB64u: string;
  privateKeyFile: string;
  publicKeyFile: string;
} {
  const resolvedVault = path.resolve(vaultDir);
  const privFile = path.join(resolvedVault, 'admin_escrow_x25519_private.key');
  const pubFile = path.join(resolvedVault, 'admin_escrow_x25519_public.key');
  const adminEdPubPath = path.join(resolvedVault, 'admin_ed25519_public.key');
  const adminEdPub = fs.existsSync(adminEdPubPath) ? fs.readFileSync(adminEdPubPath, 'utf8').trim() : '';

  if (fs.existsSync(privFile)) {
    const privBytes = readLocalKey32(privFile, 'admin_escrow_x25519_private');
    try {
      const pubBytes = deriveX25519PublicKeyRaw(privBytes);
      const pubB64u = bytesToBase64Url(pubBytes);
      decodeX25519PublicKey32(pubB64u, 'admin_escrow_x25519_pubkey');
      if (adminEdPub && pubB64u === adminEdPub) {
        throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
      }
      if (!fs.existsSync(pubFile) || fs.readFileSync(pubFile, 'utf8').trim() !== pubB64u) {
        writeFileAtomic0600(pubFile, `${pubB64u}\n`);
      }
      return {
        created: false,
        publicKeyB64u: pubB64u,
        privateKeyFile: privFile,
        publicKeyFile: pubFile,
      };
    } finally {
      privBytes.fill(0);
    }
  }

  const kp = generateAdminEscrowX25519KeyPair();
  try {
    if (adminEdPub && kp.publicKeyB64u === adminEdPub) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }
    writeFileAtomic0600(privFile, `${bytesToBase64Url(kp.privateKey32)}\n`);
    writeFileAtomic0600(pubFile, `${kp.publicKeyB64u}\n`);
    return {
      created: true,
      publicKeyB64u: kp.publicKeyB64u,
      privateKeyFile: privFile,
      publicKeyFile: pubFile,
    };
  } finally {
    kp.privateKey32.fill(0);
  }
}

export async function decryptTelegramBackupContainerV2(
  containerBytes: Uint8Array,
  adminX25519Priv32: Uint8Array
): Promise<{
  aadText: string;
  compressed: boolean;
  payload: Record<string, unknown>;
}> {
  assertRawKeyBytes32(adminX25519Priv32, 'admin_x25519_private');
  if (!(containerBytes instanceof Uint8Array) || containerBytes.length < 72) {
    throw new Error('INVALID_TG_BACKUP_CONTAINER_SIZE');
  }
  const magic = Buffer.from(containerBytes.subarray(0, 7)).toString('latin1');
  if (magic !== 'TPBK2\x00\x01') {
    throw new Error('INVALID_TG_BACKUP_CONTAINER_MAGIC');
  }
  const compFlag = containerBytes[7];
  if (compFlag !== 0 && compFlag !== 1) {
    throw new Error('INVALID_TG_BACKUP_COMPRESSION_FLAG');
  }
  const ephPubRaw = containerBytes.subarray(8, 40);
  const iv = containerBytes.subarray(40, 52);
  const aadLen = new DataView(containerBytes.buffer, containerBytes.byteOffset + 52, 2).getUint16(0, false);
  if (54 + aadLen + 16 >= containerBytes.length) {
    throw new Error('INVALID_TG_BACKUP_AAD_BOUNDS');
  }
  const aadBytes = containerBytes.subarray(54, 54 + aadLen);
  const ct = containerBytes.subarray(54 + aadLen);

  const shared = computeX25519SharedSecretStrict(adminX25519Priv32, ephPubRaw);
  const aesKeyBytes = await hkdfSha256(shared, ephPubRaw, utf8ToBytes('teleport:v2:d1-tg-backup'), 32);
  try {
    const aesKey = await crypto.webcrypto.subtle.importKey(
      'raw',
      aesKeyBytes,
      { name: 'AES-GCM' },
      false,
      ['decrypt']
    );
    const decryptedPadded = new Uint8Array(
      await crypto.webcrypto.subtle.decrypt(
        { name: 'AES-GCM', iv, additionalData: aadBytes },
        aesKey,
        ct
      )
    );
    if (decryptedPadded.length < 4) {
      throw new Error('INVALID_TG_BACKUP_FRAME_LENGTH');
    }
    const compLen = new DataView(decryptedPadded.buffer, decryptedPadded.byteOffset, 4).getUint32(0, false);
    if (4 + compLen > decryptedPadded.length) {
      throw new Error('INVALID_TG_BACKUP_PAYLOAD_BOUNDS');
    }
    const frameBytes = decryptedPadded.subarray(4, 4 + compLen);
    const jsonText =
      compFlag === 1
        ? gunzipSync(frameBytes).toString('utf8')
        : Buffer.from(frameBytes).toString('utf8');
    const payload = JSON.parse(jsonText) as Record<string, unknown>;
    return {
      aadText: Buffer.from(aadBytes).toString('utf8'),
      compressed: compFlag === 1,
      payload,
    };
  } finally {
    shared.fill(0);
    aesKeyBytes.fill(0);
  }
}

export function loadAppKeyringBundle(
  vaultDir: string,
  serverCurrentVersion?: number
): AppKeyringHistoryStore {
  const resolvedVault = path.resolve(vaultDir);
  const histPath = path.join(resolvedVault, 'keyring-history.json');
  const appKeys: Record<string, string> = {};
  let activeVer = 1;

  if (fs.existsSync(histPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(histPath, 'utf8')) as Partial<AppKeyringHistoryStore>;
      if (parsed.app_keys && typeof parsed.app_keys === 'object') {
        for (const [k, v] of Object.entries(parsed.app_keys)) {
          if (/^[1-9]\d*$/.test(k) && typeof v === 'string' && v.trim().length === 43) {
            appKeys[k] = v.trim();
          }
        }
      }
      if (Number.isSafeInteger(parsed.active_app_key_version) && Number(parsed.active_app_key_version) >= 1) {
        activeVer = Number(parsed.active_app_key_version);
      }
    } catch {
      // Fall back to key files below
    }
  }

  // Pick up archived live_app_key.v<N>.bak files if present
  if (fs.existsSync(resolvedVault)) {
    for (const name of fs.readdirSync(resolvedVault)) {
      const m = name.match(/^live_app_key\.v([1-9]\d*)\.bak$/);
      if (!m) continue;
      const verStr = m[1];
      if (!appKeys[verStr]) {
        try {
          const kb = readLocalKey32(path.join(resolvedVault, name), `live_app_key_v${verStr}`);
          try {
            appKeys[verStr] = bytesToBase64Url(kb);
          } finally {
            kb.fill(0);
          }
        } catch {
          // Skip invalid backup files
        }
      }
    }
  }

  const liveKeyPath = path.join(resolvedVault, 'live_app_key.key');
  const liveBytes = readLocalKey32(liveKeyPath, 'live_app_key');
  let needsHistoryPersist = false;
  try {
    const liveB64u = bytesToBase64Url(liveBytes);
    const existingNums = Object.keys(appKeys)
      .map((k) => Number(k))
      .filter((n) => Number.isSafeInteger(n) && n >= 1);
    const maxKnown = existingNums.length > 0 ? Math.max(...existingNums) : 0;
    const existingVerForLive = Object.entries(appKeys).find(([, v]) => v === liveB64u)?.[0];
    if (existingVerForLive) {
      const matchedVer = Number(existingVerForLive);
      activeVer = Math.max(matchedVer, activeVer);
      if (!appKeys[String(activeVer)]) {
        appKeys[String(activeVer)] = liveB64u;
        needsHistoryPersist = true;
      }
    } else if (existingNums.length === 0) {
      const initialVer =
        serverCurrentVersion && Number.isSafeInteger(serverCurrentVersion) && serverCurrentVersion >= 1
          ? Math.max(activeVer, serverCurrentVersion)
          : Math.max(activeVer, 1);
      activeVer = initialVer;
      appKeys[String(activeVer)] = liveB64u;
      needsHistoryPersist = true;
    } else {
      // Never overwrite an existing historical key version in appKeys when live_app_key.key rotated
      const healedVer =
        serverCurrentVersion && Number.isSafeInteger(serverCurrentVersion) && serverCurrentVersion > maxKnown
          ? Math.max(activeVer, serverCurrentVersion)
          : Math.max(activeVer > maxKnown ? activeVer : maxKnown + 1, maxKnown + 1);
      activeVer = healedVer;
      appKeys[String(activeVer)] = liveB64u;
      needsHistoryPersist = true;
    }
  } finally {
    liveBytes.fill(0);
  }

  const bundle: AppKeyringHistoryStore = {
    version: 1,
    active_app_key_version: activeVer,
    app_keys: appKeys,
    updated_at_ms: Date.now(),
  };
  if (needsHistoryPersist && fs.existsSync(histPath)) {
    try {
      saveAppKeyringBundle(resolvedVault, bundle);
    } catch {
      // Non-fatal: keep in-memory healed bundle even if vault dir is read-only
    }
  }
  return bundle;
}

export function saveAppKeyringBundle(vaultDir: string, bundle: AppKeyringHistoryStore): void {
  writeJsonFile0600(path.join(path.resolve(vaultDir), 'keyring-history.json'), bundle);
}

function resolveConfiguredR2PublicUrl(vaultDir: string, explicitUrl: string): string | undefined {
  const candidates: string[] = [];
  if (explicitUrl.trim()) candidates.push(explicitUrl.trim());
  if (process.env.R2_SNAPSHOT_PUBLIC_URL) candidates.push(process.env.R2_SNAPSHOT_PUBLIC_URL.trim());

  const secFile = path.join(path.resolve(vaultDir), 'cloudflare-worker-secrets.json');
  if (fs.existsSync(secFile)) {
    try {
      const sec = JSON.parse(fs.readFileSync(secFile, 'utf8')) as Record<string, unknown>;
      const fromSec = String(sec.R2_SNAPSHOT_PUBLIC_URL ?? '').trim();
      if (fromSec) candidates.push(fromSec);
    } catch {
      // Optional
    }
  }

  const r2StateFile = path.join(path.resolve(vaultDir), 'r2-snapshot-state.json');
  if (fs.existsSync(r2StateFile)) {
    try {
      const st = JSON.parse(fs.readFileSync(r2StateFile, 'utf8')) as Record<string, unknown>;
      const fromSt = String(st.r2_snapshot_public_url ?? '').trim();
      if (fromSt) candidates.push(fromSt);
    } catch {
      // Optional
    }
  }

  for (const cand of candidates) {
    const normalized = normalizePublicHttpsOriginUrl(cand);
    if (normalized) return normalized;
  }
  return undefined;
}

function resolveConfiguredBotUsername(vaultDir: string, explicitUsername: string): string {
  const clean = explicitUsername.trim().replace(/^@+/, '');
  if (clean) return clean;
  const secFile = path.join(path.resolve(vaultDir), 'cloudflare-worker-secrets.json');
  if (fs.existsSync(secFile)) {
    try {
      const sec = JSON.parse(fs.readFileSync(secFile, 'utf8')) as Record<string, unknown>;
      const fromSec = String(sec.BOT_USERNAME ?? sec.TELEGRAM_BOT_USERNAME ?? '').trim().replace(/^@+/, '');
      if (fromSec) return fromSec;
    } catch {
      // Optional
    }
  }
  return '';
}

function loadVipInvitesMetaStore(vaultDir: string): Record<string, VipInviteLocalMeta> {
  const p = path.join(path.resolve(vaultDir), 'vip-invites-meta.json');
  if (!fs.existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readTextFileNoFollowUtf8(p)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    return parsed as Record<string, VipInviteLocalMeta>;
  } catch (err) {
    throw new Error(`VIP_INVITES_META_CORRUPT: Refuse to overwrite unreadable '${p}': ${(err as Error).message}`);
  }
}

function saveVipInvitesMetaStore(vaultDir: string, store: Record<string, VipInviteLocalMeta>): void {
  writeJsonFile0600(path.join(path.resolve(vaultDir), 'vip-invites-meta.json'), store);
}

function loadClubCardsLocalStore(vaultDir: string): Record<string, ClubCardLocalRecord> {
  const p = path.join(path.resolve(vaultDir), 'vip-club-cards.json');
  if (!fs.existsSync(p)) return {};
  try {
    const parsed = JSON.parse(readTextFileNoFollowUtf8(p)) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Expected JSON object');
    }
    return parsed as Record<string, ClubCardLocalRecord>;
  } catch (err) {
    throw new Error(`CLUB_CARDS_STORE_CORRUPT: Refuse to overwrite unreadable '${p}': ${(err as Error).message}`);
  }
}

function saveClubCardsLocalStore(vaultDir: string, store: Record<string, ClubCardLocalRecord>): void {
  writeJsonFile0600(path.join(path.resolve(vaultDir), 'vip-club-cards.json'), store);
}

export function verifyK2DeviceEncKeyBindSig(params: {
  deviceId: string;
  devicePubKeyB64u: string;
  encPubKeyB64u: string;
  encKeySigB64u: string;
}): boolean {
  try {
    const devPub = String(params.devicePubKeyB64u || '').trim();
    const encPub = String(params.encPubKeyB64u || '').trim();
    const sigStr = String(params.encKeySigB64u || '').trim();
    const did = String(params.deviceId || '').trim();
    if (!did || !devPub || !encPub || devPub === encPub || !/^[A-Za-z0-9_-]{86}$/.test(sigStr)) {
      return false;
    }
    decodeEd25519PublicKey32(devPub, 'device_pubkey_b64u');
    decodeX25519PublicKey32(encPub, 'enc_pub_key');
    const sigBytes = base64UrlToBytes(sigStr);
    if (sigBytes.byteLength !== 64 || bytesToBase64Url(sigBytes) !== sigStr) {
      return false;
    }
    const k2BindMsg = utf8ToBytes(`TP_ENC_BIND\n${did}\n${encPub}\n${devPub}`);
    if (ed25519VerifyRaw(devPub, sigBytes, k2BindMsg)) {
      return true;
    }
    return verifyDeviceEncKeyBindSig({
      deviceId: did,
      devicePubKeyB64u: devPub,
      deviceEncPubKeyB64u: encPub,
      encKeySigB64u: sigStr,
    });
  } catch {
    return false;
  }
}

/**
 * Seals a WelcomeEnvelopePayloadV1 directly to a Live-Pairing device's X25519 public key.
 * Matches `tryUnwrapLivePairingWelcomeEnvelope` in `src/crypto/teleport-keyring.ts` bit-for-bit:
 * `[0x02] || ephPub(32) || salt16(16) || nonce12(12) || kcommit16(16) || ctWithTag`.
 */
export async function sealLivePairingWelcomeEnvelope(params: {
  payload: WelcomeEnvelopePayloadV1;
  recipientEncPubB64u: string;
  ticketCode: string;
  deviceId: string;
}): Promise<string> {
  const recipientPub32 = decodeX25519PublicKey32(params.recipientEncPubB64u, 'recipient_enc_pub_key');
  const ephPriv32 = x25519.utils.randomPrivateKey();
  let shared: Uint8Array | null = null;
  let derived: Uint8Array | null = null;
  let encKey: Uint8Array | null = null;
  let padded: Uint8Array | null = null;
  try {
    const ephPub32 = deriveX25519PublicKeyRaw(ephPriv32);
    const salt16 = new Uint8Array(crypto.randomBytes(16));
    const nonce12 = new Uint8Array(crypto.randomBytes(12));
    shared = computeX25519SharedSecretStrict(ephPriv32, recipientPub32);
    const info = `teleport:v1:live-welcome:${params.ticketCode}:${params.deviceId}`;
    derived = await hkdfSha256(shared, salt16, utf8ToBytes(info), 48);
    encKey = derived.slice(0, 32);
    const kcommit16 = derived.subarray(32, 48);
    padded = packBucketPaddedDeflate(utf8ToBytes(JSON.stringify(params.payload)), BUCKET_SIZE_CATALOG);
    const ctWithTag = await encryptGcmV2Raw(encKey, nonce12, info, padded);
    const out = new Uint8Array(1 + 32 + 16 + 12 + 16 + ctWithTag.byteLength);
    out[0] = ENVELOPE_VERSION_V2;
    out.set(ephPub32, 1);
    out.set(salt16, 33);
    out.set(nonce12, 49);
    out.set(kcommit16, 61);
    out.set(ctWithTag, 77);
    return bytesToBase64Url(out);
  } finally {
    ephPriv32.fill(0);
    shared?.fill(0);
    derived?.fill(0);
    encKey?.fill(0);
    padded?.fill(0);
  }
}

export function escapeHtmlStrict(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Pure-TS ISO/IEC 18004 QR encoder (Byte Mode, ECC-L, Versions 1..14 — zero npm dependencies)
const QR_EC_L_PARAMS: Record<number, [number, number, number, number, number, number]> = {
  1: [19, 7, 1, 19, 0, 0],
  2: [34, 10, 1, 34, 0, 0],
  3: [55, 15, 1, 55, 0, 0],
  4: [80, 20, 1, 80, 0, 0],
  5: [108, 26, 1, 108, 0, 0],
  6: [136, 18, 2, 68, 0, 0],
  7: [156, 20, 2, 78, 0, 0],
  8: [194, 24, 2, 97, 0, 0],
  9: [232, 30, 2, 116, 0, 0],
  10: [274, 18, 2, 68, 2, 69],
  11: [324, 20, 4, 81, 0, 0],
  12: [370, 24, 2, 92, 2, 93],
  13: [428, 26, 4, 107, 0, 0],
  14: [461, 30, 3, 115, 1, 116],
};

const QR_ALIGN_CENTERS: Record<number, number[]> = {
  1: [],
  2: [6, 18],
  3: [6, 22],
  4: [6, 26],
  5: [6, 30],
  6: [6, 34],
  7: [6, 22, 38],
  8: [6, 24, 42],
  9: [6, 26, 46],
  10: [6, 28, 50],
  11: [6, 30, 54],
  12: [6, 32, 58],
  13: [6, 34, 62],
  14: [6, 26, 46, 66],
};

function qrGfMul(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >> 7) * 0x11d);
    if ((y >> i) & 1) z ^= x;
  }
  return z;
}

function qrRsGenPoly(degree: number): number[] {
  let poly = [1];
  let root = 1;
  for (let d = 0; d < degree; d++) {
    const nxt = new Array<number>(poly.length + 1).fill(0);
    for (let j = 0; j < poly.length; j++) {
      nxt[j] ^= poly[j];
      nxt[j + 1] ^= qrGfMul(poly[j], root);
    }
    poly = nxt;
    root = qrGfMul(root, 2);
  }
  return poly.slice(1);
}

function qrRsRemainder(data: number[], gen: number[]): number[] {
  const rem = new Array<number>(gen.length).fill(0);
  for (const b of data) {
    const factor = b ^ rem[0];
    for (let i = 0; i < rem.length - 1; i++) rem[i] = rem[i + 1];
    rem[rem.length - 1] = 0;
    for (let i = 0; i < gen.length; i++) {
      rem[i] ^= qrGfMul(gen[i], factor);
    }
  }
  return rem;
}

export function encodeQrMatrixTs(text: string): boolean[][] {
  const payload = utf8ToBytes(text);
  const nBytes = payload.byteLength;
  let version = 0;
  for (let v = 1; v <= 14; v++) {
    const capCw = QR_EC_L_PARAMS[v][0];
    const countBits = v <= 9 ? 8 : 16;
    if (4 + countBits + nBytes * 8 <= capCw * 8) {
      version = v;
      break;
    }
  }
  if (version === 0) {
    throw new Error(`QR_PAYLOAD_TOO_LARGE:${nBytes}`);
  }
  const [totalDataCw, ecCw, g1Cnt, g1Cw, g2Cnt, g2Cw] = QR_EC_L_PARAMS[version];
  const countBits = version <= 9 ? 8 : 16;
  const bits: number[] = [];
  const pushBits = (val: number, len: number) => {
    for (let s = len - 1; s >= 0; s--) bits.push((val >> s) & 1);
  };
  pushBits(0b0100, 4);
  pushBits(nBytes, countBits);
  for (let i = 0; i < nBytes; i++) pushBits(payload[i], 8);
  const capBits = totalDataCw * 8;
  pushBits(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8 !== 0) bits.push(0);
  const dataCw: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let byteVal = 0;
    for (let j = 0; j < 8; j++) byteVal = (byteVal << 1) | bits[i + j];
    dataCw.push(byteVal);
  }
  const padBytes = [0xec, 0x11];
  let padIdx = 0;
  while (dataCw.length < totalDataCw) {
    dataCw.push(padBytes[padIdx & 1]);
    padIdx++;
  }
  const gen = qrRsGenPoly(ecCw);
  const blocksData: number[][] = [];
  const blocksEc: number[][] = [];
  let off = 0;
  for (const [cnt, bLen] of [
    [g1Cnt, g1Cw],
    [g2Cnt, g2Cw],
  ]) {
    for (let b = 0; b < cnt; b++) {
      const blk = dataCw.slice(off, off + bLen);
      off += bLen;
      blocksData.push(blk);
      blocksEc.push(qrRsRemainder(blk, gen));
    }
  }
  const interleaved: number[] = [];
  const maxD = Math.max(...blocksData.map((b) => b.length));
  for (let i = 0; i < maxD; i++) {
    for (const blk of blocksData) {
      if (i < blk.length) interleaved.push(blk[i]);
    }
  }
  for (let i = 0; i < ecCw; i++) {
    for (const ec of blocksEc) interleaved.push(ec[i]);
  }

  const size = version * 4 + 17;
  const mat: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const func: boolean[][] = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  const setFunc = (r: number, c: number, val: boolean) => {
    mat[r][c] = val;
    func[r][c] = true;
  };
  const drawFinder = (tr: number, tc: number) => {
    for (let dr = -1; dr <= 7; dr++) {
      for (let dc = -1; dc <= 7; dc++) {
        const r = tr + dr;
        const c = tc + dc;
        if (r >= 0 && r < size && c >= 0 && c < size) {
          const inOuter = dr >= 0 && dr <= 6 && dc >= 0 && dc <= 6;
          const onBorder = dr === 0 || dr === 6 || dc === 0 || dc === 6;
          const inCenter = dr >= 2 && dr <= 4 && dc >= 2 && dc <= 4;
          setFunc(r, c, inOuter && (onBorder || inCenter));
        }
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);
  for (let i = 8; i < size - 8; i++) {
    setFunc(6, i, i % 2 === 0);
    setFunc(i, 6, i % 2 === 0);
  }
  const centers = QR_ALIGN_CENTERS[version];
  for (const r0 of centers) {
    for (const c0 of centers) {
      if (
        (r0 === centers[0] && c0 === centers[0]) ||
        (r0 === centers[0] && c0 === centers[centers.length - 1]) ||
        (r0 === centers[centers.length - 1] && c0 === centers[0])
      ) {
        continue;
      }
      for (let dr = -2; dr <= 2; dr++) {
        for (let dc = -2; dc <= 2; dc++) {
          setFunc(r0 + dr, c0 + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
        }
      }
    }
  }
  for (let i = 0; i < 9; i++) {
    if (i !== 6) {
      func[8][i] = true;
      func[i][8] = true;
    }
  }
  for (let i = 0; i < 8; i++) {
    func[8][size - 1 - i] = true;
    func[size - 1 - i][8] = true;
  }
  setFunc(size - 8, 8, true);

  if (version >= 7) {
    let vRem = version;
    for (let i = 0; i < 12; i++) vRem = (vRem << 1) ^ ((vRem >> 11) * 0x1f25);
    const vBits = (version << 12) | vRem;
    for (let i = 0; i < 18; i++) {
      const bit = Boolean((vBits >> i) & 1);
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      setFunc(a, b, bit);
      setFunc(b, a, bit);
    }
  }

  const streamBits: boolean[] = [];
  for (const cw of interleaved) {
    for (let s = 7; s >= 0; s--) streamBits.push(Boolean((cw >> s) & 1));
  }
  let bitIdx = 0;
  let col = size - 1;
  let upward = true;
  while (col > 0) {
    if (col === 6) col--;
    for (let step = 0; step < size; step++) {
      const r = upward ? size - 1 - step : step;
      for (const dc of [0, -1]) {
        const c = col + dc;
        if (!func[r][c]) {
          mat[r][c] = bitIdx < streamBits.length ? streamBits[bitIdx] : false;
          bitIdx++;
        }
      }
    }
    col -= 2;
    upward = !upward;
  }

  const maskCond = (mid: number, r: number, c: number): boolean => {
    switch (mid) {
      case 0:
        return (r + c) % 2 === 0;
      case 1:
        return r % 2 === 0;
      case 2:
        return c % 3 === 0;
      case 3:
        return (r + c) % 3 === 0;
      case 4:
        return (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0;
      case 5:
        return ((r * c) % 2) + ((r * c) % 3) === 0;
      case 6:
        return (((r * c) % 2) + ((r * c) % 3)) % 2 === 0;
      default:
        return (((r + c) % 2) + ((r * c) % 3)) % 2 === 0;
    }
  };
  const applyFormat = (grid: boolean[][], mid: number) => {
    const fmtData = (0b01 << 3) | mid;
    let fRem = fmtData;
    for (let i = 0; i < 10; i++) fRem = (fRem << 1) ^ ((fRem >> 9) * 0x537);
    const fmtBits = ((fmtData << 10) | fRem) ^ 0x5412;
    for (let i = 0; i < 6; i++) grid[8][i] = Boolean((fmtBits >> (14 - i)) & 1);
    grid[8][7] = Boolean((fmtBits >> 8) & 1);
    grid[8][8] = Boolean((fmtBits >> 7) & 1);
    grid[7][8] = Boolean((fmtBits >> 6) & 1);
    for (let i = 0; i < 6; i++) grid[5 - i][8] = Boolean((fmtBits >> (5 - i)) & 1);
    for (let i = 0; i < 8; i++) grid[8][size - 1 - i] = Boolean((fmtBits >> i) & 1);
    for (let i = 0; i < 7; i++) grid[size - 1 - i][8] = Boolean((fmtBits >> (14 - i)) & 1);
  };
  const penalty = (grid: boolean[][]): number => {
    let score = 0;
    let dark = 0;
    for (let r = 0; r < size; r++) {
      let run = 1;
      for (let c = 0; c < size; c++) {
        if (grid[r][c]) dark++;
        if (c > 0) {
          if (grid[r][c] === grid[r][c - 1]) run++;
          else {
            if (run >= 5) score += 3 + (run - 5);
            run = 1;
          }
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let c = 0; c < size; c++) {
      let run = 1;
      for (let r = 1; r < size; r++) {
        if (grid[r][c] === grid[r - 1][c]) run++;
        else {
          if (run >= 5) score += 3 + (run - 5);
          run = 1;
        }
      }
      if (run >= 5) score += 3 + (run - 5);
    }
    for (let r = 0; r < size - 1; r++) {
      for (let c = 0; c < size - 1; c++) {
        const v0 = grid[r][c];
        if (v0 === grid[r][c + 1] && v0 === grid[r + 1][c] && v0 === grid[r + 1][c + 1]) score += 3;
      }
    }
    const pct = Math.floor((dark * 100) / (size * size));
    score += Math.floor(Math.abs(pct - 50) / 5) * 10;
    return score;
  };

  let bestMat = mat;
  let bestScore = Number.MAX_SAFE_INTEGER;
  for (let mid = 0; mid < 8; mid++) {
    const cand = mat.map((row, r) =>
      row.map((val, c) => (!func[r][c] && maskCond(mid, r, c) ? !val : val))
    );
    applyFormat(cand, mid);
    const sc = penalty(cand);
    if (sc < bestScore) {
      bestScore = sc;
      bestMat = cand;
    }
  }
  return bestMat;
}

export function renderQrSvg(text: string): string {
  const mat = encodeQrMatrixTs(text);
  const n = mat.length;
  const quiet = 3;
  const total = n + quiet * 2;
  const paths: string[] = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (mat[r][c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`);
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="TelePort VIP Clubkarte QR-Code"><rect width="${total}" height="${total}" fill="#ffffff"/><path d="${paths.join('')}" fill="#0b0d12"/></svg>`;
}

export function renderPrintableClubCardHtml(card: ClubCardLocalRecord): string {
  const safeName = escapeHtmlStrict(card.name || 'VIP-Mitglied');
  const safeCardId = escapeHtmlStrict(card.card_id);
  const safeFallbackCardId = escapeHtmlStrict(card.fallback_card_id);
  const safeFallbackCode = escapeHtmlStrict(card.fallback_code16);
  const safeTierLabel = escapeHtmlStrict(card.device_tier === 'trusted' ? 'VIP · Vertrautes Gerät' : '★ VIP · Privatkino');
  const safeOrigin = escapeHtmlStrict(card.worker_origin.replace(/^https?:\/\//, ''));
  const qrPayload = card.qr_fragment_url || card.payload_string;
  const qrSvg = renderQrSvg(qrPayload);
  const createdDate = escapeHtmlStrict(
    new Date(card.created_at_ms || Date.now()).toLocaleDateString('de-DE', {
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    })
  );
  const expiresDate =
    card.expires_at_ms && Number(card.expires_at_ms) > 0
      ? escapeHtmlStrict(
          new Date(Number(card.expires_at_ms)).toLocaleDateString('de-DE', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
          })
        )
      : '';

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>TelePort ★ VIP-Clubkarte — ${safeName}</title>
<style>
  @page { size: A4; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    padding: 20px;
    background: #0e1118;
    color: #f4f6fb;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .toolbar {
    max-width: 190mm;
    margin: 0 auto 18px auto;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: 12px 16px;
    border-radius: 12px;
    background: #171c28;
    border: 1px solid rgba(255, 255, 255, 0.12);
  }
  .toolbar h1 { margin: 0; font-size: 16px; font-weight: 700; }
  .toolbar p { margin: 3px 0 0 0; font-size: 12px; color: #9aa7bd; }
  .btn-print {
    border: 0;
    border-radius: 8px;
    padding: 10px 16px;
    background: #e5b84b;
    color: #12151f;
    font-weight: 700;
    font-size: 13px;
    cursor: pointer;
  }
  .sheet {
    max-width: 190mm;
    margin: 0 auto;
    display: flex;
    flex-wrap: wrap;
    gap: 10mm;
    justify-content: center;
    align-items: flex-start;
  }
  .card-wrap {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 4mm;
  }
  .side-caption {
    font-size: 11px;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #9aa7bd;
  }
  /* ISO/IEC 7810 ID-1 Scheckkartenformat: 85.6mm x 54mm */
  .club-card {
    width: 85.6mm;
    height: 54mm;
    border-radius: 3.18mm;
    overflow: hidden;
    position: relative;
    border: 0.35mm solid rgba(229, 184, 75, 0.55);
    box-shadow: 0 10px 30px rgba(0, 0, 0, 0.45);
  }
  .card-front {
    background: radial-gradient(circle at 85% 18%, rgba(229, 184, 75, 0.24), transparent 52%),
                linear-gradient(135deg, #101522 0%, #192136 60%, #0d111b 100%);
    padding: 5.5mm 6mm;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
  }
  .front-top {
    display: flex;
    justify-content: space-between;
    align-items: center;
  }
  .brand {
    font-size: 13pt;
    font-weight: 800;
    letter-spacing: 0.03em;
    color: #ffffff;
  }
  .vip-pill {
    display: inline-block;
    padding: 1.1mm 2.8mm;
    border-radius: 999px;
    background: linear-gradient(135deg, #f3cd67, #d69d27);
    color: #12151f;
    font-size: 7.5pt;
    font-weight: 800;
    letter-spacing: 0.04em;
  }
  .holder-block { margin-top: 2mm; }
  .holder-label {
    font-size: 6.5pt;
    text-transform: uppercase;
    letter-spacing: 0.12em;
    color: #9fb0cc;
  }
  .holder-name {
    margin-top: 0.8mm;
    font-size: 15pt;
    font-weight: 800;
    color: #ffffff;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .front-bottom {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    border-top: 0.25mm solid rgba(255, 255, 255, 0.14);
    padding-top: 2.5mm;
    font-size: 6.8pt;
    color: #b7c3d9;
  }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
  .card-back {
    background: #121723;
    padding: 4mm 4.5mm;
    display: grid;
    grid-template-columns: 35mm 1fr;
    gap: 3.5mm;
    align-items: center;
  }
  .qr-box {
    width: 35mm;
    height: 35mm;
    background: #ffffff;
    border-radius: 2mm;
    padding: 1.4mm;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .qr-box svg {
    width: 100%;
    height: 100%;
    display: block;
  }
  .back-info {
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    height: 45mm;
  }
  .back-title {
    font-size: 8.5pt;
    font-weight: 800;
    color: #f3cd67;
    margin: 0;
  }
  .steps {
    margin: 1.4mm 0 0 0;
    padding-left: 3.5mm;
    font-size: 6.5pt;
    line-height: 1.38;
    color: #d6dfef;
  }
  .fallback-box {
    background: rgba(255, 255, 255, 0.06);
    border: 0.25mm solid rgba(229, 184, 75, 0.4);
    border-radius: 1.6mm;
    padding: 1.6mm 2mm;
  }
  .fallback-lbl {
    font-size: 5.5pt;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #9fb0cc;
  }
  .fallback-code {
    margin-top: 0.5mm;
    font-size: 7.4pt;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #ffffff;
    word-break: break-all;
  }
  .fallback-id {
    margin-top: 0.4mm;
    font-size: 5.5pt;
    color: #9fb0cc;
  }
  .security-note {
    font-size: 5.6pt;
    color: #9aa7bd;
    line-height: 1.3;
  }
  @media print {
    body { background: #ffffff; color: #111111; padding: 0; }
    .toolbar { display: none; }
    .side-caption { color: #555555; }
    .club-card { box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="toolbar">
    <div>
      <h1>TelePort ★ VIP-Clubkarte — ${safeName}</h1>
      <p>Format 85,6 × 54 mm (Scheckkarte) · Ausschneiden, falten oder laminieren · Bei Verlust im Setup Studio sperren.</p>
    </div>
    <button class="btn-print" onclick="window.print()">Jetzt drucken / Als PDF speichern</button>
  </div>
  <div class="sheet">
    <div class="card-wrap">
      <div class="side-caption">Vorderseite (85,6 × 54 mm)</div>
      <div class="club-card card-front">
        <div class="front-top">
          <div class="brand">TelePort</div>
          <div class="vip-pill">${safeTierLabel}</div>
        </div>
        <div class="holder-block">
          <div class="holder-label">Persönliche VIP-Clubkarte für</div>
          <div class="holder-name">${safeName}</div>
        </div>
        <div class="front-bottom">
          <div>
            <div>Karten-ID: <span class="mono">${safeCardId}</span></div>
            <div>Ausgestellt: ${createdDate}${expiresDate ? ` · Gültig bis: ${expiresDate}` : ''}</div>
          </div>
          <div style="text-align:right">
            <div>${safeOrigin}</div>
            <div>Rückseite scannen</div>
          </div>
        </div>
      </div>
    </div>
    <div class="card-wrap">
      <div class="side-caption">Rückseite (QR + Notfall-Code)</div>
      <div class="club-card card-back">
        <div class="qr-box">${qrSvg}</div>
        <div class="back-info">
          <div>
            <p class="back-title">★ VIP-Zugang in 10 Sekunden</p>
            <ol class="steps">
              <li>Handy-Kamera auf den QR-Code halten.</li>
              <li>Auf „Mein VIP-Kino jetzt starten“ tippen.</li>
              <li>Fertig — Merkliste &amp; Filme laden sofort.</li>
            </ol>
          </div>
          <div class="fallback-box">
            <div class="fallback-lbl">Ersatz-Code ohne Kamera</div>
            <div class="fallback-code mono" style="font-size:8.5px;word-break:break-all">TPCARD1:${safeFallbackCardId}.${safeFallbackCode}</div>
            <div class="fallback-id mono">ID: ${safeFallbackCardId}</div>
          </div>
          <div class="security-note">
            Vertraulich aufbewahren. Bei Verlust sofort beim Admin sperren lassen (ID: ${safeCardId}).
          </div>
        </div>
      </div>
    </div>
  </div>
</body>
</html>
`;
}

function loadAdminContactsMap(vaultDir: string): Record<string, { tg_id: string; label: string }> {
  const p = path.join(path.resolve(vaultDir), 'admin-contacts.json');
  if (!fs.existsSync(p)) return {};
  try {
    const raw = JSON.parse(fs.readFileSync(p, 'utf8')) as unknown;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error('Expected JSON object');
    }
    const out: Record<string, { tg_id: string; label: string }> = {};
    for (const [uh, v] of Object.entries(raw as Record<string, { tg_id?: string; label?: string }>)) {
      if (v && typeof v === 'object') {
        out[uh] = {
          tg_id: String(v.tg_id || '').trim(),
          label: String(v.label || '').trim(),
        };
      }
    }
    return out;
  } catch (err) {
    throw new Error(`ADMIN_CONTACTS_CORRUPT: Refuse to overwrite unreadable '${p}': ${(err as Error).message}`);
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
  device_tier?: string;
  device_name: string;
  device_pubkey_b64u: string;
  enc_pub_key: string;
  enc_key_sig_b64u: string;
  reg_mac_b64u?: string;
  revoked_by_admin?: boolean;
  revoked_at?: number | null;
  is_revoked?: boolean;
  is_banned_globally?: boolean;
  last_seen_at: number;
  created_at: number;
  max_envelope_key_version?: number;
  missing_current_key?: boolean;
  has_current_key_envelope?: boolean;
}

interface RawDirectoryUser {
  user_hash: string;
  role: string;
  status: string;
  is_vip?: boolean;
  created_at?: number;
  has_recovery_vault?: boolean;
  has_br_password?: boolean;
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

export interface KeyringRotationPlan {
  eligibleTrustedDevices: VerifiedDirectoryDevice[];
  leafDevicesNeedingRepair: Array<{
    user_hash: string;
    device_id: string;
    platform: string;
    device_name: string;
  }>;
  invalidTrustedDevices: Array<{
    user_hash: string;
    device_id: string;
    platform: string;
    device_name: string;
    reason: string;
  }>;
  commitForce: boolean;
  warnings: string[];
}

export function isLeafDirectoryDevice(
  dev: Pick<VerifiedDirectoryDevice, 'platform' | 'device_tier'>
): boolean {
  const tier = String(dev.device_tier || '').trim().toLowerCase();
  if (tier === 'leaf') return true;
  const platform = String(dev.platform || '').trim().toLowerCase();
  return platform === 'android_tv';
}

export function planKeyringEpochRotation(opts: {
  devices: VerifiedDirectoryDevice[];
  pskStore: UserPskStore;
  forceFlag: boolean;
  nextKeyVersion: number;
}): KeyringRotationPlan {
  const eligibleTrustedDevices: VerifiedDirectoryDevice[] = [];
  const leafDevicesNeedingRepair: KeyringRotationPlan['leafDevicesNeedingRepair'] = [];
  const invalidTrustedDevices: KeyringRotationPlan['invalidTrustedDevices'] = [];

  for (const dev of opts.devices) {
    if (isLeafDirectoryDevice(dev)) {
      leafDevicesNeedingRepair.push({
        user_hash: dev.user_hash,
        device_id: dev.device_id,
        platform: dev.platform,
        device_name: dev.device_name || '',
      });
      continue;
    }
    if (!dev.enc_sig_valid) {
      invalidTrustedDevices.push({
        user_hash: dev.user_hash,
        device_id: dev.device_id,
        platform: dev.platform,
        device_name: dev.device_name || '',
        reason: 'INVALID_TP_ENC_BIND_SIG',
      });
      continue;
    }
    const rec = opts.pskStore.users[dev.user_hash];
    if (!rec || !String(rec.user_psk_b64u || '').trim()) {
      invalidTrustedDevices.push({
        user_hash: dev.user_hash,
        device_id: dev.device_id,
        platform: dev.platform,
        device_name: dev.device_name || '',
        reason: 'MISSING_USER_PSK',
      });
      continue;
    }
    if (dev.reg_mac_present && !dev.reg_mac_verified) {
      invalidTrustedDevices.push({
        user_hash: dev.user_hash,
        device_id: dev.device_id,
        platform: dev.platform,
        device_name: dev.device_name || '',
        reason: 'REG_MAC_MISMATCH',
      });
      continue;
    }
    eligibleTrustedDevices.push(dev);
  }

  const warnings: string[] = [];
  if (leafDevicesNeedingRepair.length > 0) {
    const leafIds = leafDevicesNeedingRepair.map((d) => d.device_id).join(', ');
    warnings.push(
      `WARNUNG: ${leafDevicesNeedingRepair.length} Leaf-/TV-Gerät(e) (${leafIds}) besitzen keinen user_psk und erhalten kein v${opts.nextKeyVersion}-Envelope — diese Leaf-TVs müssen für neue Inhalte ab v${opts.nextKeyVersion} neu gekoppelt werden` +
        (opts.forceFlag ? '.' : ' (Commit ohne Leaf-Envelopes erfordert explizites --force).')
    );
  }
  if (invalidTrustedDevices.length > 0) {
    const invSummary = invalidTrustedDevices.map((d) => `${d.device_id}:${d.reason}`).join(', ');
    warnings.push(
      `WARNUNG: ${invalidTrustedDevices.length} ungültige(s) Trusted-Gerät(e) können kein v${opts.nextKeyVersion}-Envelope erhalten (${invSummary}).`
    );
  }

  return {
    eligibleTrustedDevices,
    leafDevicesNeedingRepair,
    invalidTrustedDevices,
    commitForce: Boolean(opts.forceFlag),
    warnings,
  };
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
          const encSigOk = verifyK2DeviceEncKeyBindSig({
            deviceId: d.device_id,
            devicePubKeyB64u: d.device_pubkey_b64u,
            encPubKeyB64u: d.enc_pub_key,
            encKeySigB64u: d.enc_key_sig_b64u,
          });
          if (!encSigOk) continue;

          let matched = false;
          for (const [tokHash, pend] of sortedPending) {
            const pendTargetUh = String((pend as { target_user_hash?: string })?.target_user_hash || '').trim();
            if (pendTargetUh && pendTargetUh !== uh) continue;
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

          // Reconcile br_... -> Telegram account link via constant-time reg_mac_b64u verification (covers live_pairing_trusted too)
          if (!store.users[uh] && !/^br_[0-9a-f]{24,32}$/i.test(uh)) {
            for (const [oldBrUh, oldBrRec] of Object.entries(store.users)) {
              if (!/^br_[0-9a-f]{24,32}$/i.test(oldBrUh)) continue;
              const rawBrPsk = String(oldBrRec?.user_psk_b64u || '').trim();
              if (!rawBrPsk) continue;
              const candBrPsk = base64UrlToBytes(rawBrPsk);
              try {
                const okBr = await verifyInviteRegMacB64u({
                  regMacB64u: regMac,
                  userPsk32: candBrPsk,
                  deviceId: d.device_id,
                  devicePubKeyB64u: d.device_pubkey_b64u,
                  deviceEncPubKeyB64u: d.enc_pub_key,
                  adminEd25519PubKeyB64u: opts.adminPubKeyB64u,
                });
                if (okBr) {
                  store.users[uh] = {
                    user_psk_b64u: rawBrPsk,
                    label: oldBrRec.label || '',
                    bound_at: Date.now(),
                    source: `migrated_br_mac_match:${oldBrUh.slice(0, 15)}`,
                  };
                  if (oldBrRec.label) {
                    saveAdminContactLabel(opts.vaultDir, uh, oldBrRec.label);
                    contacts[uh] = { tg_id: contacts[uh]?.tg_id || '', label: contacts[uh]?.label || oldBrRec.label };
                  }
                  storeChanged = true;
                  newlyBoundUsers.push(uh);
                  matched = true;
                  break;
                }
              } finally {
                candBrPsk.fill(0);
              }
            }
            if (matched) break;
          }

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
          const encSigOk = verifyK2DeviceEncKeyBindSig({
            deviceId: d.device_id,
            devicePubKeyB64u: d.device_pubkey_b64u,
            encPubKeyB64u: d.enc_pub_key,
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
        (d) => d.revoked_at != null && Number(d.revoked_at) > cutoff30d && !d.revoked_by_admin
      ).length;
      const localLabel = contacts[uh]?.label || boundRec?.label || '';
      enrichedUsers.push({
        user_hash: uh,
        role: uRole,
        status: uStatus,
        is_vip: Boolean(u.is_vip),
        created_at: Number(u.created_at || 0),
        has_recovery_vault: Boolean(u.has_recovery_vault),
        has_br_password: Boolean(u.has_br_password),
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
  let tgBackupChatId = '';
  let tgBackupPubkey = '';
  let tgBackupCron = '';
  let tgBackupEnabled = '';
  let outFile = '';
  let inFile = '';
  let sharesCount = 3;
  let tgBackupPrivkey = '';
  let thresholdCount = 2;
  let forceFlag = false;
  let inviteLabel = '';
  let maxUses = 1;
  let expiresHours = 72;
  let expiresHoursExplicit = false;
  let tokenHash = '';
  let deviceIdArg = '';
  let activeOnlyFlag = false;
  let rotatePskFlag = false;
  let ensurePskFlag = false;
  let adminSelfFlag = false;
  // K4 VIP Key Cockpit CLI options
  let vipNameArg = '';
  let deviceTierArg: WelcomeDeviceTier = 'leaf';
  let noEscrowFlag = false;
  let r2UrlArg = '';
  let inviteIdArg = '';
  let ticketCodeArg = '';
  let replaceDeviceIdArg = '';
  let restoreEscrowFlag = false;
  let cardIdArg = '';
  let targetUserHashArg = '';
  let strictTargetFlag = false;
  let expiresDaysArg = 0;
  let expiresDaysExplicit = false;
  let maxClaimsArg = 0;
  let requireTelegramFlag = true;
  let requireTelegramExplicit = false;
  let allowUnboundBrowserExplicit = false;
  let allowNewUnboundAccountFlag = false;
  let forceNewPskFlag = false;
  let forceOfflinePruneFlag = false;
  let cascadeSponsorFlag = false;
  let vouchQuotaArg = '';
  let vouchFreezeFlag = false;
  let vouchUnfreezeFlag = false;

  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === '--worker-url') workerUrl = args[++i] ?? '';
    else if (a === '--vault-dir') vaultDir = args[++i] ?? defaultVaultDir;
    else if (a === '--tg-id') tgId = args[++i] ?? '';
    else if (a === '--user-hash') userHashArg = args[++i] ?? '';
    else if (a === '--target-user-hash') targetUserHashArg = args[++i] ?? '';
    else if (a === '--strict-target') strictTargetFlag = true;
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
    else if (a === '--chat-id') tgBackupChatId = args[++i] ?? '';
    else if (a === '--pubkey') tgBackupPubkey = args[++i] ?? '';
    else if (a === '--privkey') tgBackupPrivkey = args[++i] ?? '';
    else if (a === '--cron') tgBackupCron = args[++i] ?? '';
    else if (a === '--enabled') tgBackupEnabled = args[++i] ?? '';
    else if (a === '--out') outFile = args[++i] ?? '';
    else if (a === '--in' || a === '--shares-file') inFile = args[++i] ?? '';
    else if (a === '--shares') sharesCount = Number(args[++i] ?? 3) || 3;
    else if (a === '--threshold') thresholdCount = Number(args[++i] ?? 2) || 2;
    else if (a === '--force') forceFlag = true;
    else if (a === '--force-new-psk') forceNewPskFlag = true;
    else if (a === '--allow-new-unbound-account') allowNewUnboundAccountFlag = true;
    else if (a === '--force-offline-prune') forceOfflinePruneFlag = true;
    else if (a === '--cascade-sponsor') cascadeSponsorFlag = true;
    else if (a === '--vouch-quota') vouchQuotaArg = args[++i] ?? '';
    else if (a === '--freeze') vouchFreezeFlag = true;
    else if (a === '--unfreeze') vouchUnfreezeFlag = true;
    else if (a === '--active-only') activeOnlyFlag = true;
    else if (a === '--rotate') rotatePskFlag = true;
    else if (a === '--ensure-psk') ensurePskFlag = true;
    else if (a === '--admin-self') adminSelfFlag = true;
    else if (a === '--label') inviteLabel = args[++i] ?? '';
    else if (a === '--name') vipNameArg = args[++i] ?? '';
    else if (a === '--tier') {
      const t = String(args[++i] ?? 'leaf').trim().toLowerCase();
      deviceTierArg = t === 'trusted' ? 'trusted' : 'leaf';
    } else if (a === '--no-escrow') noEscrowFlag = true;
    else if (a === '--escrow') noEscrowFlag = false;
    else if (a === '--r2-url') r2UrlArg = args[++i] ?? '';
    else if (a === '--invite-id') inviteIdArg = args[++i] ?? '';
    else if (a === '--ticket-code') ticketCodeArg = args[++i] ?? '';
    else if (a === '--replace-device-id') replaceDeviceIdArg = args[++i] ?? '';
    else if (a === '--restore-escrow') restoreEscrowFlag = true;
    else if (a === '--card-id') cardIdArg = args[++i] ?? '';
    else if (a === '--expires-days') {
      const rawDays = Number(args[++i] ?? 0);
      if (!Number.isFinite(rawDays) || rawDays < 0 || rawDays > 3650) {
        throw new Error('INVALID_EXPIRES_DAYS: Pass --expires-days <0..3650>');
      }
      expiresDaysArg = rawDays;
      expiresDaysExplicit = true;
    } else if (a === '--max-claims') {
      const rawMax = Number(args[++i] ?? 0);
      if (!Number.isFinite(rawMax) || !Number.isInteger(rawMax) || rawMax < 0 || rawMax > 1000) {
        throw new Error('INVALID_MAX_CLAIMS: Pass --max-claims <0..1000>');
      }
      maxClaimsArg = rawMax;
    } else if (a === '--require-telegram') {
      requireTelegramFlag = true;
      requireTelegramExplicit = true;
    } else if (a === '--allow-unbound-browser') {
      requireTelegramFlag = false;
      allowUnboundBrowserExplicit = true;
    } else if (a === '--max-uses') maxUses = Number(args[++i] ?? 1) || 1;
    else if (a === '--expires-hours') {
      expiresHours = Number(args[++i] ?? 72) || 72;
      expiresHoursExplicit = true;
    } else if (a === '--token-hash') tokenHash = args[++i] ?? '';
  }

  // K4 prune command: queries Worker first (paginated sync) when --worker-url is provided;
  // offline mode protects pending_invites unless --force-offline-prune is explicitly set.
  if (sub === 'prune-expired-local') {
    let onlineSynced = false;
    let syncSummary: Record<string, unknown> | null = null;
    const extraWarnings: string[] = [];
    const adminKeyPath = path.join(vaultDir, 'admin_ed25519_private.key');
    if (workerUrl && workerUrl.startsWith('https://') && fs.existsSync(adminKeyPath)) {
      const pruneAdminPriv = readLocalKey32(adminKeyPath, 'admin_ed25519_private');
      try {
        const paged = await fetchAllWelcomeInvitesPaginated({
          statusFilter: 'all',
          fetchPage: async (apiPath) => {
            const r = await signedAdminFetch({
              workerUrl,
              method: 'GET',
              apiPath,
              adminPrivKey32: pruneAdminPriv,
            });
            return r.data;
          },
        });
        const invSync = syncPendingTrustedInvitePsks({
          vaultDir,
          serverInvites: paged.invites,
          serverListPossiblyTruncated: paged.truncated,
        });
        let cardSync: { boundUsers: Array<{ card_id: string; user_hash: string }>; prunedCards: string[]; remainingPending: number } | null = null;
        let cardSyncOk = false;
        let cardPagedTruncated = false;
        try {
          const cardPaged = await fetchAllClubCardsPaginated({
            fetchPage: async (apiPath) => {
              const r = await signedAdminFetch({
                workerUrl,
                method: 'GET',
                apiPath,
                adminPrivKey32: pruneAdminPriv,
              });
              return r.data;
            },
          });
          cardSyncOk = true;
          cardPagedTruncated = cardPaged.truncated;
          cardSync = syncPendingTrustedClubCardPsks({
            vaultDir,
            serverCards: cardPaged.cards,
            serverListPossiblyTruncated: cardPaged.truncated,
          });
        } catch {
          // Non-fatal: keep onlineSynced=false so pending club-card PSKs stay protected
        }
        onlineSynced = !paged.truncated && cardSyncOk && !cardPagedTruncated;
        syncSummary = {
          pages_fetched: paged.pagesFetched,
          server_invites_scanned: paged.invites.length,
          truncated: paged.truncated,
          bound_users: invSync.boundUsers,
          pruned_invites: invSync.prunedInvites,
          ...(cardSync ? { club_card_bound_users: cardSync.boundUsers, club_card_pruned: cardSync.prunedCards } : {}),
        };
      } catch (syncErr) {
        extraWarnings.push(
          `ONLINE_SYNC_FAILED: Worker-Abgleich fehlgeschlagen (${syncErr instanceof Error ? syncErr.message : String(syncErr)}) — offene Trusted-PSKs bleiben geschützt.`
        );
      } finally {
        pruneAdminPriv.fill(0);
      }
    }
    const pruned = pruneExpiredLocalVaultStores(vaultDir, Date.now(), {
      onlineSynced,
      forceOfflinePendingPrune: forceOfflinePruneFlag,
    });
    if (extraWarnings.length > 0) {
      pruned.warnings.unshift(...extraWarnings);
    }
    console.log(
      JSON.stringify(
        {
          ...pruned,
          ...(syncSummary ? { sync_summary: syncSummary } : {}),
        },
        null,
        2
      )
    );
    return;
  }

  if (sub === 'init-escrow-key') {
    const info = ensureAdminEscrowKeypair(vaultDir);
    console.log(
      JSON.stringify(
        {
          ok: true,
          created: info.created,
          admin_escrow_x25519_pubkey: info.publicKeyB64u,
          private_key_file: info.privateKeyFile,
          public_key_file: info.publicKeyFile,
        },
        null,
        2
      )
    );
    return;
  }

  if (sub === 'tg-backup-decrypt') {
    if (!inFile.trim()) {
      throw new Error('MISSING_IN_FILE: Pass --in <tp_bk_xxxx.bin>');
    }
    const resolvedIn = path.resolve(inFile.trim());
    const containerBytes = new Uint8Array(fs.readFileSync(resolvedIn));
    let privBytes: Uint8Array;
    const rawPrivArg = tgBackupPrivkey.trim();
    if (rawPrivArg) {
      if (fs.existsSync(rawPrivArg)) {
        privBytes = readLocalKey32(path.resolve(rawPrivArg), 'tg_backup_x25519_private');
      } else {
        privBytes = base64UrlToBytes(rawPrivArg);
        assertRawKeyBytes32(privBytes, 'tg_backup_x25519_private');
      }
    } else {
      const escrowInfo = ensureAdminEscrowKeypair(vaultDir);
      privBytes = readLocalKey32(escrowInfo.privateKeyFile, 'admin_escrow_x25519_private');
    }
    try {
      const decrypted = await decryptTelegramBackupContainerV2(containerBytes, privBytes);
      const prettyJson = `${JSON.stringify(decrypted.payload, null, 2)}\n`;
      if (outFile.trim()) {
        const dest = path.resolve(outFile.trim());
        writeFileAtomic0600(dest, prettyJson);
        console.log(
          JSON.stringify(
            {
              ok: true,
              aad: decrypted.aadText,
              compressed: decrypted.compressed,
              schema: decrypted.payload.schema ?? null,
              tables: decrypted.payload.tables && typeof decrypted.payload.tables === 'object'
                ? Object.keys(decrypted.payload.tables as Record<string, unknown>)
                : [],
              out_file: dest,
              bytes: Buffer.byteLength(prettyJson, 'utf8'),
            },
            null,
            2
          )
        );
      } else {
        console.log(prettyJson);
      }
    } finally {
      privBytes.fill(0);
    }
    return;
  }

  if (sub === 'export-club-card-html') {
    if (!cardIdArg.trim()) {
      throw new Error('MISSING_CARD_ID: Pass --card-id <cc_...>');
    }
    const localCards = loadClubCardsLocalStore(vaultDir);
    const rec = localCards[cardIdArg.trim()];
    if (!rec) {
      throw new Error(`CLUB_CARD_NOT_FOUND_LOCALLY:${cardIdArg.trim()}`);
    }
    if (rec.status === 'revoked' || !rec.payload_string) {
      throw new Error(`CLUB_CARD_REVOKED:${cardIdArg.trim()}`);
    }
    const html = renderPrintableClubCardHtml(rec);
    const dest = path.resolve(outFile || path.join(vaultDir, `teleport-vip-clubkarte-${rec.card_id}.html`));
    writeFileAtomic0600(dest, html);
    console.log(
      JSON.stringify(
        {
          ok: true,
          card_id: rec.card_id,
          name: rec.name,
          out_file: dest,
          bytes: Buffer.byteLength(html, 'utf8'),
        },
        null,
        2
      )
    );
    return;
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
        writeFileAtomic0600(path.resolve(outFile), shares.join('\n') + '\n');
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
      const validated = validateAndParseShamirBundle(recovered);
      const restoredFiles = writeShamirRecoveredVaultFiles(vaultDir, validated);
      console.log(JSON.stringify({ ok: true, vault_dir: vaultDir, restored_files: restoredFiles }, null, 2));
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

  activeDiagVaultDir = vaultDir;
  const adminPriv = readLocalKey32(path.join(vaultDir, 'admin_ed25519_private.key'), 'admin_ed25519_private');
  const adminPubB64u = getAdminPublicKeyB64u(vaultDir, adminPriv);
  const syncPendingTrustedPsksFromServerIfNeeded = async () => {
    try {
      const curStore = loadUserPskStore(vaultDir);
      if (hasPendingWelcomeInvitePsks(curStore)) {
        const paged = await fetchAllWelcomeInvitesPaginated({
          statusFilter: 'all',
          fetchPage: async (apiPath) => {
            const r = await signedAdminFetch({
              workerUrl,
              method: 'GET',
              apiPath,
              adminPrivKey32: adminPriv,
            });
            return r.data;
          },
        });
        syncPendingTrustedInvitePsks({
          vaultDir,
          serverInvites: paged.invites,
          serverListPossiblyTruncated: paged.truncated,
        });
      }
      if (hasPendingClubCardInvitePsks(curStore)) {
        const cardPaged = await fetchAllClubCardsPaginated({
          fetchPage: async (apiPath) => {
            const r = await signedAdminFetch({
              workerUrl,
              method: 'GET',
              apiPath,
              adminPrivKey32: adminPriv,
            });
            return r.data;
          },
        });
        syncPendingTrustedClubCardPsks({
          vaultDir,
          serverCards: cardPaged.cards,
          serverListPossiblyTruncated: cardPaged.truncated,
        });
      }
    } catch {
      // Non-fatal: continue with existing local user-psks.json
    }
  };

  try {
    if (sub === 'list-devices') {
      await syncPendingTrustedPsksFromServerIfNeeded();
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
          ...(cascadeSponsorFlag && status === 'revoked' ? { cascade_sponsor: true } : {}),
        },
        adminPrivKey32: adminPriv,
      });
      const outObj: Record<string, unknown> = { ...res.data };
      const uh = String(res.data.user_hash || userHashArg || '').trim();
      if (uh && (inviteLabel.trim() || tgId.trim())) {
        saveAdminContactLabel(vaultDir, uh, inviteLabel.trim(), tgId.trim());
      }
      if (uh && status === 'active' && ensurePskFlag) {
        const pskBytes = withUserPskFileLock(vaultDir, () => {
          const store = loadUserPskStore(vaultDir);
          const existing = store.users[uh];
          const bytes = existing ? base64UrlToBytes(existing.user_psk_b64u) : new Uint8Array(crypto.randomBytes(32));
          if (!existing) {
            store.users[uh] = {
              user_psk_b64u: bytesToBase64Url(bytes),
              label: inviteLabel.trim(),
              bound_at: Date.now(),
              source: 'manual_upsert',
            };
            saveUserPskStore(vaultDir, store);
          }
          return bytes;
        });
        try {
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

    if (sub === 'referral-policy') {
      if (!userHashArg) {
        throw new Error('MISSING_USER_HASH: Pass --user-hash <hash>');
      }
      const payload: Record<string, unknown> = { user_hash: userHashArg };
      if (vouchQuotaArg !== '') {
        const q = Math.floor(Number(vouchQuotaArg));
        if (!Number.isFinite(q) || q < 0 || q > 10) {
          throw new Error('INVALID_VOUCH_QUOTA: Must be integer 0..10');
        }
        payload.vouch_quota = q;
      }
      if (vouchFreezeFlag && vouchUnfreezeFlag) {
        throw new Error('CONFLICTING_FLAGS: Use either --freeze or --unfreeze');
      }
      if (vouchFreezeFlag) payload.vouch_frozen = 1;
      if (vouchUnfreezeFlag) payload.vouch_frozen = 0;
      if (payload.vouch_quota === undefined && payload.vouch_frozen === undefined) {
        throw new Error('EMPTY_POLICY_UPDATE: Pass --vouch-quota <0..10>, --freeze, or --unfreeze');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/referrals/policy',
        body: payload,
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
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

    if (sub === 'remove-device') {
      if ((!tgId && !userHashArg) || !deviceIdArg) {
        throw new Error('MISSING_REMOVE_DEVICE_ARGS: Pass (--user-hash <hash> | --tg-id <id>) --device-id <device_id>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/devices/remove',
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

    if (sub === 'logout-all-devices') {
      if (!tgId && !userHashArg) {
        throw new Error('MISSING_LOGOUT_ALL_ARGS: Pass (--user-hash <hash> | --tg-id <id>)');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/users/logout-all',
        body: {
          ...(tgId ? { tg_user_id: tgId } : {}),
          ...(userHashArg ? { user_hash: userHashArg } : {}),
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'grant-all-devices') {
      await syncPendingTrustedPsksFromServerIfNeeded();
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
      const tokenVal = resolveDeliveryBotToken(rawToken, process.env.TP_DELIVERY_BOT_TOKEN);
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

    if (sub === 'tg-backup-config') {
      const chatId = tgBackupChatId.trim() || beaconChatId.trim();
      const explicitPub = tgBackupPubkey.trim();
      const cronFlag = tgBackupCron.trim();
      const enabledFlag = tgBackupEnabled.trim();
      if (!chatId && !explicitPub && !cronFlag && !enabledFlag) {
        const res = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: '/api/v1/admin/backup/telegram-config',
          adminPrivKey32: adminPriv,
        });
        console.log(JSON.stringify(res.data, null, 2));
        return;
      }
      const pubKey = explicitPub || ensureAdminEscrowKeypair(vaultDir).publicKeyB64u;
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/backup/telegram-config',
        body: {
          enabled: enabledFlag ? enabledFlag !== 'false' && enabledFlag !== '0' : true,
          cron_enabled: cronFlag === 'true' || cronFlag === '1',
          ...(chatId ? { backup_chat_id: chatId } : {}),
          backup_x25519_pub_b64u: pubKey,
        },
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'tg-backup-now') {
      const chatId = tgBackupChatId.trim() || beaconChatId.trim();
      const explicitPub = tgBackupPubkey.trim();
      const pubKey = explicitPub || ensureAdminEscrowKeypair(vaultDir).publicKeyB64u;
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/backup/telegram-now',
        body: {
          ...(chatId ? { backup_chat_id: chatId } : {}),
          backup_x25519_pub_b64u: pubKey,
        },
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
              'device_revocations',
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
              'welcome_envelopes',
              'recovery_vaults',
              'club_cards',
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
          writeFileAtomic0600(dest, snapBytes);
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
      writeFileAtomic0600(dest, JSON.stringify({ exported_at: Date.now(), tables: tablesOut }, null, 2));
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

    // ========================================================================
    // K4: 1-Click VIP Key Cockpit (Welcome-Envelopes, Live-Pairing, Rotation, Club Cards)
    // ========================================================================

    if (sub === 'cleanup-orphan-placeholders') {
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/users/cleanup-orphans',
        body: {},
        adminPrivKey32: adminPriv,
      });
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'create-vip-invite') {
      const displayName = (vipNameArg || inviteLabel).trim();
      if (!displayName) {
        throw new Error('MISSING_NAME: Pass --name <Name> (z.B. --name "Oma")');
      }
      const cleanOrigin = workerUrl.trim().replace(/\/+$/, '');
      const r2PublicUrl = resolveConfiguredR2PublicUrl(vaultDir, r2UrlArg);
      const escrowInfo = noEscrowFlag ? null : ensureAdminEscrowKeypair(vaultDir);
      const serverDirForKv = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/devices-directory?include_all=1',
        adminPrivKey32: adminPriv,
      });
      const serverCurrentKv = Math.max(1, Number(serverDirForKv.data.current_key_version ?? 1));
      const serverUsersList = Array.isArray(serverDirForKv.data.users)
        ? (serverDirForKv.data.users as Array<Record<string, unknown>>)
        : [];
      const keyringBundle = loadAppKeyringBundle(vaultDir, serverCurrentKv);
      saveAppKeyringBundle(vaultDir, keyringBundle);

      let resolvedTargetUh = (targetUserHashArg || userHashArg).trim();
      if (!resolvedTargetUh && tgId.trim()) {
        resolvedTargetUh = computeUserHashFromVaultPepper(vaultDir, tgId.trim());
      }

      // Hole B: Reject unbound --tier trusted invites unless explicitly opted in
      if (deviceTierArg === 'trusted' && !resolvedTargetUh) {
        validateTrustedInvitePolicy({
          deviceTier: deviceTierArg,
          resolvedTargetUh,
          allowNewUnboundAccount: allowNewUnboundAccountFlag,
          forceNewPsk: forceNewPskFlag,
          reusedUserPsk: false,
          serverUsers: serverUsersList,
        });
      }

      const inviteId = `inv_${bytesToHex(new Uint8Array(crypto.randomBytes(8)))}`;
      const code16 = generateVipInviteCode16();
      const freshUserKey = new Uint8Array(crypto.randomBytes(32));
      const trustedPskRes =
        deviceTierArg === 'trusted' ? resolveOrCreateTrustedUserPsk(vaultDir, resolvedTargetUh) : null;
      const freshUserPsk = trustedPskRes?.userPskBytes ?? null;

      // Hole A: Prevent silent PSK drift when targeting an existing account without its local user_psk
      if (deviceTierArg === 'trusted' && resolvedTargetUh) {
        try {
          const policyRes = validateTrustedInvitePolicy({
            deviceTier: deviceTierArg,
            resolvedTargetUh,
            allowNewUnboundAccount: allowNewUnboundAccountFlag,
            forceNewPsk: forceNewPskFlag,
            reusedUserPsk: Boolean(trustedPskRes?.reused),
            serverUsers: serverUsersList,
          });
          if (policyRes.warning) {
            console.warn(policyRes.warning);
          }
        } catch (policyErr) {
          freshUserKey.fill(0);
          freshUserPsk?.fill(0);
          throw policyErr;
        }
      }
      const liveAppKeyBytes = base64UrlToBytes(keyringBundle.app_keys[String(keyringBundle.active_app_key_version)]);

      try {
        const payload: WelcomeEnvelopePayloadV1 = {
          schema: 1,
          role: 'vip',
          device_tier: deviceTierArg,
          app_keys: keyringBundle.app_keys,
          active_app_key_version: keyringBundle.active_app_key_version,
          user_key_b64u: bytesToBase64Url(freshUserKey),
          ...(freshUserPsk ? { user_psk_b64u: bytesToBase64Url(freshUserPsk) } : {}),
          admin_ed25519_pubkey: adminPubB64u,
          ...(escrowInfo ? { admin_escrow_x25519_pubkey: escrowInfo.publicKeyB64u } : {}),
          ...(r2PublicUrl ? { r2_snapshot_public_url: r2PublicUrl } : {}),
          label_hint: displayName.slice(0, 128),
        };

        const sealed = await sealWelcomeEnvelopeV1({
          code16,
          inviteId,
          payload,
        });

        // Zero-Knowledge label encryption for D1 (never stores plaintext names)
        const labelHintEnc = await encryptGcmV2Envelope(
          JSON.stringify({ name: displayName.slice(0, 128) }),
          liveAppKeyBytes,
          `v2|welcome_label|${inviteId}`,
          BUCKET_SIZE_CATALOG
        );

        const inviteHours = Math.max(1, Math.min(168, expiresHoursExplicit ? expiresHours : 24));
        const estimatedExpiresAtMs = Date.now() + inviteHours * 3600 * 1000;
        const effectiveStrictTarget = Boolean(resolvedTargetUh && (strictTargetFlag || deviceTierArg === 'trusted'));

        // Crash-safe persist-before-POST: record trusted PSK locally BEFORE sending the invite to the Worker,
        // and roll back automatically if the Worker POST fails.
        const res = await publishTrustedWelcomeInviteWithPrePersist({
          vaultDir,
          inviteId,
          resolvedTargetUh,
          userPskBytes: freshUserPsk,
          reusedUserPsk: Boolean(trustedPskRes?.reused),
          label: displayName,
          estimatedExpiresAtMs,
          postInvite: () =>
            signedAdminFetch({
              workerUrl,
              method: 'POST',
              apiPath: '/api/v1/admin/welcome-invites',
              body: {
                invite_id: inviteId,
                claim_token_hash_b64u: sealed.claimTokenHashB64u,
                envelope_b64u: sealed.envelopeB64u,
                role: 'vip',
                device_tier: deviceTierArg,
                key_version: keyringBundle.active_app_key_version,
                label_hint_enc: labelHintEnc,
                ...(resolvedTargetUh ? { target_user_hash: resolvedTargetUh } : {}),
                ...(effectiveStrictTarget ? { strict_target: true } : {}),
                expires_in_hours: inviteHours,
              },
              adminPrivKey32: adminPriv,
            }),
          extractExpiresAtMs: (r) => Number(r.data.expires_at_ms || 0),
        });

        const metaStore = loadVipInvitesMetaStore(vaultDir);
        metaStore[inviteId] = {
          invite_id: inviteId,
          name: displayName,
          device_tier: deviceTierArg,
          created_at_ms: Number(res.data.created_at_ms || Date.now()),
          expires_at_ms: Number(res.data.expires_at_ms || Date.now() + 24 * 3600 * 1000),
          status: 'pending',
        };
        saveVipInvitesMetaStore(vaultDir, metaStore);

        const formattedCode = formatVipInviteCode16(code16);
        const magicFragment = `#inv=${inviteId}.${formattedCode}`;
        const magicLink = `${cleanOrigin}/app${magicFragment}`;
        const resolvedBot = resolveConfiguredBotUsername(vaultDir, botUsername);
        const telegramTmaLink = resolvedBot ? `https://t.me/${resolvedBot}/app` : '';
        const telegramBotLink = resolvedBot ? `https://t.me/${resolvedBot}` : '';
        const copyableCode = `${inviteId}.${formattedCode}`;

        const whatsappShareText =
          `Hallo ${displayName}!\n` +
          `Du wurdest als ★ VIP zu unserem TelePort-Privatkino eingeladen.\n\n` +
          `Tippe einfach auf deinen persönlichen Zugangslink:\n${magicLink}\n\n` +
          `(Hinweis: Falls sich der Link in WhatsApp öffnet, tippe oben rechts auf ⋮ → „In Chrome / Safari öffnen“, dann bleibt dein Zugang dauerhaft gespeichert.)`;

        const telegramShareText = telegramTmaLink
          ? `Hallo ${displayName}!\n` +
            `Du wurdest als ★ VIP zu TelePort eingeladen.\n\n` +
            `1. Öffne die TelePort Mini-App: ${telegramTmaLink}\n` +
            `2. Tippe auf „VIP-Code eingeben“ und füge diesen Code ein:\n` +
            `\`${copyableCode}\``
          : `Hallo ${displayName}!\n` +
            `Dein persönlicher ★ VIP-Zugangscode für TelePort:\n` +
            `\`${copyableCode}\`\n` +
            `Oder direkt im Browser öffnen: ${magicLink}`;

        console.log(
          JSON.stringify(
            {
              ok: true,
              invite_id: inviteId,
              name: displayName,
              role: 'vip',
              device_tier: deviceTierArg,
              status: String(res.data.status || 'pending'),
              expires_at_ms: Number(res.data.expires_at_ms || 0),
              code16: formattedCode,
              copyable_code: copyableCode,
              magic_fragment: magicFragment,
              magic_link: magicLink,
              telegram_tma_link: telegramTmaLink || null,
              telegram_bot_link: telegramBotLink || null,
              whatsapp_share_text: whatsappShareText,
              telegram_share_text: telegramShareText,
              admin_pubkey_b64u: adminPubB64u,
              admin_escrow_x25519_pubkey: escrowInfo?.publicKeyB64u ?? null,
              r2_snapshot_public_url: r2PublicUrl ?? null,
            },
            null,
            2
          )
        );
      } finally {
        freshUserKey.fill(0);
        freshUserPsk?.fill(0);
        liveAppKeyBytes.fill(0);
      }
      return;
    }

    if (sub === 'list-vip-invites') {
      const stFilter = statusExplicit ? status.trim().toLowerCase() : 'all';
      const paged = await fetchAllWelcomeInvitesPaginated({
        statusFilter: stFilter,
        fetchPage: async (apiPath) => {
          const r = await signedAdminFetch({
            workerUrl,
            method: 'GET',
            apiPath,
            adminPrivKey32: adminPriv,
          });
          return r.data;
        },
      });
      const rawInvites = paged.invites;
      if (stFilter === 'all') {
        try {
          syncPendingTrustedInvitePsks({
            vaultDir,
            serverInvites: rawInvites,
            serverListPossiblyTruncated: paged.truncated,
          });
        } catch {
          // Non-fatal: still return server invites list
        }
      }
      const metaStore = loadVipInvitesMetaStore(vaultDir);
      let keyringBundle: AppKeyringHistoryStore | null = null;
      try {
        keyringBundle = loadAppKeyringBundle(vaultDir);
      } catch {
        keyringBundle = null;
      }

      const enriched = await Promise.all(
        rawInvites.map(async (row) => {
          const id = String(row.invite_id || '');
          let name = metaStore[id]?.name || '';
          if (!name && keyringBundle && typeof row.label_hint_enc === 'string' && row.label_hint_enc.trim()) {
            for (const keyB64u of Object.values(keyringBundle.app_keys)) {
              const kb = base64UrlToBytes(keyB64u);
              try {
                const dec = await decryptGcmV2Envelope(
                  row.label_hint_enc.trim(),
                  kb,
                  `v2|welcome_label|${id}`,
                  BUCKET_SIZE_CATALOG
                );
                const parsed = JSON.parse(dec) as { name?: string };
                if (parsed?.name) {
                  name = String(parsed.name);
                  break;
                }
              } catch {
                // Try next key version
              } finally {
                kb.fill(0);
              }
            }
          }
          return { ...row, name: name || 'VIP-Einladung' };
        })
      );
      console.log(JSON.stringify({ ok: true, invites: enriched }, null, 2));
      return;
    }

    if (sub === 'revoke-vip-invite') {
      const id = inviteIdArg.trim();
      if (!id) {
        throw new Error('MISSING_INVITE_ID: Pass --invite-id <inv_...>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/welcome-invites/revoke',
        body: { invite_id: id },
        adminPrivKey32: adminPriv,
      });
      const metaStore = loadVipInvitesMetaStore(vaultDir);
      if (metaStore[id]) {
        metaStore[id].status = 'revoked';
        saveVipInvitesMetaStore(vaultDir, metaStore);
      }
      try {
        removePendingTrustedInvitePsk(vaultDir, id);
      } catch {
        // Non-fatal if user-psks.json is absent
      }
      console.log(JSON.stringify(res.data, null, 2));
      return;
    }

    if (sub === 'lookup-live-pairing') {
      const code6 = ticketCodeArg.trim();
      if (!/^\d{6}$/.test(code6)) {
        throw new Error('INVALID_TICKET_CODE: Pass --ticket-code <6-stellige Zahl>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: `/api/v1/admin/live-pairing/${encodeURIComponent(code6)}`,
        adminPrivKey32: adminPriv,
      });
      const ticket = (res.data.ticket ?? {}) as Record<string, unknown>;
      const ticketDevId = String(ticket.device_id || '').trim();
      const ticketDevPub = String(ticket.device_pubkey_b64u || '').trim();
      const ticketEncPub = String(ticket.enc_pub_key || '').trim();
      const bindOk = verifyK2DeviceEncKeyBindSig({
        deviceId: ticketDevId,
        devicePubKeyB64u: ticketDevPub,
        encPubKeyB64u: ticketEncPub,
        encKeySigB64u: String(ticket.enc_key_sig_b64u || ''),
      });
      // Cryptographically bind SAS3 directly to the verified device Ed25519 + X25519 keys (MITM protection)
      const expectedFp =
        ticketDevId && ticketDevPub && ticketEncPub
          ? crypto
              .createHash('sha256')
              .update(`TP_LIVE_PAIR_V1:${code6}:${ticketDevId}:${ticketDevPub}:${ticketEncPub}`, 'utf8')
              .digest('hex')
              .slice(0, 32)
          : String(ticket.ticket_code || code6);
      const serverFp = String(ticket.sas3_fingerprint || '').trim();
      const sas3ServerMismatch =
        /^[0-9a-f]{32}$/i.test(serverFp) && serverFp.toLowerCase() !== expectedFp.toLowerCase();
      const sas3 = await deriveVisualSas3(expectedFp);
      console.log(
        JSON.stringify(
          {
            ok: true,
            ticket,
            enc_key_bind_valid: bindOk,
            sas3_fingerprint_verified: expectedFp,
            sas3_server_mismatch: sas3ServerMismatch,
            sas3,
          },
          null,
          2
        )
      );
      return;
    }

    if (sub === 'approve-live-pairing') {
      const code6 = ticketCodeArg.trim();
      if (!/^\d{6}$/.test(code6)) {
        throw new Error('INVALID_TICKET_CODE: Pass --ticket-code <6-stellige Zahl>');
      }
      const lookupRes = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: `/api/v1/admin/live-pairing/${encodeURIComponent(code6)}`,
        adminPrivKey32: adminPriv,
      });
      const ticket = (lookupRes.data.ticket ?? {}) as Record<string, unknown>;
      const ticketDeviceId = String(ticket.device_id || '').trim();
      const ticketEncPub = String(ticket.enc_pub_key || '').trim();
      const ticketDevPub = String(ticket.device_pubkey_b64u || '').trim();
      const ticketEncSig = String(ticket.enc_key_sig_b64u || '').trim();

      if (
        !verifyK2DeviceEncKeyBindSig({
          deviceId: ticketDeviceId,
          devicePubKeyB64u: ticketDevPub,
          encPubKeyB64u: ticketEncPub,
          encKeySigB64u: ticketEncSig,
        })
      ) {
        throw new Error('INVALID_DEVICE_ENC_KEY_BIND_SIG: Geräte-Schlüsselsignatur ungültig!');
      }

      // Cryptographically bind SAS3 directly to the verified device Ed25519 + X25519 keys (MITM protection)
      const expectedFp = crypto
        .createHash('sha256')
        .update(`TP_LIVE_PAIR_V1:${code6}:${ticketDeviceId}:${ticketDevPub}:${ticketEncPub}`, 'utf8')
        .digest('hex')
        .slice(0, 32);
      const sas3 = await deriveVisualSas3(expectedFp);

      let resolvedUserHash = (
        targetUserHashArg ||
        userHashArg ||
        String(ticket.target_user_hash || '')
      ).trim();
      if (!resolvedUserHash && tgId.trim()) {
        resolvedUserHash = computeUserHashFromVaultPepper(vaultDir, tgId.trim());
      }

      const escrowInfo = noEscrowFlag ? null : ensureAdminEscrowKeypair(vaultDir);
      const r2PublicUrl = resolveConfiguredR2PublicUrl(vaultDir, r2UrlArg);
      const serverDirForKv = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/devices-directory',
        adminPrivKey32: adminPriv,
      });
      const serverCurrentKv = Math.max(1, Number(serverDirForKv.data.current_key_version ?? 1));
      const keyringBundle = loadAppKeyringBundle(vaultDir, serverCurrentKv);
      saveAppKeyringBundle(vaultDir, keyringBundle);

      let userKeyBytes: Uint8Array | null = null;
      let escrowRestored = false;
      if (restoreEscrowFlag) {
        if (!resolvedUserHash) {
          throw new Error('MISSING_USER_HASH_FOR_ESCROW: Pass --target-user-hash <uh> oder --tg-id <id>');
        }
        const escRes = await signedAdminFetch({
          workerUrl,
          method: 'GET',
          apiPath: `/api/v1/admin/recovery/escrow/${encodeURIComponent(resolvedUserHash)}`,
          adminPrivKey32: adminPriv,
        });
        const escEnvelope = String(escRes.data.escrow_user_key_b64u || '').trim();
        const escPrivPath = path.join(path.resolve(vaultDir), 'admin_escrow_x25519_private.key');
        const escPrivBytes = readLocalKey32(escPrivPath, 'admin_escrow_x25519_private');
        try {
          const opened = await openUserKeyEscrowV1({
            envelopeB64u: escEnvelope,
            userHash: resolvedUserHash,
            adminEscrowX25519Priv32: escPrivBytes,
            adminEd25519PubKeyB64u: adminPubB64u,
          });
          userKeyBytes = opened.userKey32;
          escrowRestored = true;
        } finally {
          escPrivBytes.fill(0);
        }
      } else {
        userKeyBytes = new Uint8Array(crypto.randomBytes(32));
      }

      const ticketPlatform = String(ticket.platform || '').trim().toLowerCase();
      const effectiveDeviceTier: WelcomeDeviceTier = ticketPlatform === 'android_tv' ? 'leaf' : deviceTierArg;

      let trustedPskBytes: Uint8Array | null = null;
      if (effectiveDeviceTier === 'trusted') {
        const res = resolveOrCreateTrustedUserPsk(vaultDir, resolvedUserHash);
        trustedPskBytes = res.userPskBytes;
      }

      try {
        const displayHint = (vipNameArg || inviteLabel || String(ticket.device_name || '')).trim().slice(0, 128);
        const payload: WelcomeEnvelopePayloadV1 = {
          schema: 1,
          role: 'vip',
          device_tier: effectiveDeviceTier,
          app_keys: keyringBundle.app_keys,
          active_app_key_version: keyringBundle.active_app_key_version,
          user_key_b64u: bytesToBase64Url(userKeyBytes!),
          ...(trustedPskBytes ? { user_psk_b64u: bytesToBase64Url(trustedPskBytes) } : {}),
          admin_ed25519_pubkey: adminPubB64u,
          ...(escrowInfo ? { admin_escrow_x25519_pubkey: escrowInfo.publicKeyB64u } : {}),
          ...(r2PublicUrl ? { r2_snapshot_public_url: r2PublicUrl } : {}),
          ...(displayHint ? { label_hint: displayHint } : {}),
        };

        const wrappedWelcome = await sealLivePairingWelcomeEnvelope({
          payload,
          recipientEncPubB64u: ticketEncPub,
          ticketCode: code6,
          deviceId: ticketDeviceId,
        });

        const wrappedAppKeysForD1: Record<string, string> = {};
        if (effectiveDeviceTier === 'trusted' && trustedPskBytes && resolvedUserHash) {
          let devPsk: Uint8Array | null = null;
          try {
            devPsk = await deriveDevicePsk(trustedPskBytes, resolvedUserHash, ticketDeviceId);
            for (const [verStr, keyB64u] of Object.entries(keyringBundle.app_keys)) {
              const kv = Number(verStr);
              if (!Number.isInteger(kv) || kv <= 0) continue;
              const keyBytes = base64UrlToBytes(keyB64u);
              try {
                if (keyBytes.byteLength !== 32) continue;
                wrappedAppKeysForD1[String(kv)] = await wrapKeyEnvelopeV2({
                  plaintextKeyBytes: keyBytes,
                  recipientEncPubB64u: ticketEncPub,
                  activePsk32: devPsk,
                  userHash: resolvedUserHash,
                  deviceId: ticketDeviceId,
                  keySlot: String(kv),
                });
              } finally {
                keyBytes.fill(0);
              }
            }
          } finally {
            devPsk?.fill(0);
          }
        }

        const approveRes = await signedAdminFetch({
          workerUrl,
          method: 'POST',
          apiPath: '/api/v1/admin/live-pairing/approve',
          body: {
            ticket_code: code6,
            wrapped_welcome_b64u: wrappedWelcome,
            role: 'vip',
            device_tier: effectiveDeviceTier,
            key_version: keyringBundle.active_app_key_version,
            ...(Object.keys(wrappedAppKeysForD1).length > 0
              ? { wrapped_app_keys: wrappedAppKeysForD1 }
              : {}),
            ...(resolvedUserHash ? { target_user_hash: resolvedUserHash } : {}),
            ...(tgId.trim() ? { tg_user_id: tgId.trim() } : {}),
            ...(replaceDeviceIdArg.trim() ? { replace_device_id: replaceDeviceIdArg.trim() } : {}),
          },
          adminPrivKey32: adminPriv,
        });

        const finalUh = String(approveRes.data.user_hash || resolvedUserHash || '').trim();
        if (finalUh && trustedPskBytes) {
          persistTrustedUserPskIfAbsent(
            vaultDir,
            finalUh,
            trustedPskBytes,
            displayHint,
            'live_pairing_trusted'
          );
        }
        if (finalUh && (vipNameArg.trim() || inviteLabel.trim() || tgId.trim())) {
          saveAdminContactLabel(vaultDir, finalUh, (vipNameArg || inviteLabel).trim(), tgId.trim());
        }

        console.log(
          JSON.stringify(
            {
              ...approveRes.data,
              device_name: String(ticket.device_name || ''),
              sas3,
              escrow_restored: escrowRestored,
            },
            null,
            2
          )
        );
      } finally {
        userKeyBytes?.fill(0);
        trustedPskBytes?.fill(0);
      }
      return;
    }

    if (sub === 'rotate-keyring-epoch') {
      await syncPendingTrustedPsksFromServerIfNeeded();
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
      const currentKv = Math.max(1, Number(dir.data.current_key_version ?? 1));
      const nextKv = currentKv + 1;
      const keyringBundle = loadAppKeyringBundle(vaultDir, currentKv);
      const newAppKey = new Uint8Array(crypto.randomBytes(32));

      try {
        const pskStore = loadUserPskStore(vaultDir);
        const devices = verified.activeVerifiedDevices;
        const plan = planKeyringEpochRotation({
          devices,
          pskStore,
          forceFlag,
          nextKeyVersion: nextKv,
        });
        for (const w of plan.warnings) {
          console.warn(w);
        }
        if (plan.invalidTrustedDevices.length > 0 && !forceFlag) {
          const details = plan.invalidTrustedDevices.map((d) => `${d.device_id}:${d.reason}`).join(', ');
          throw new Error(
            `INCOMPLETE_TRUSTED_ENVELOPES: ${plan.invalidTrustedDevices.length} Trusted-Gerät(e) können kein v${nextKv}-Envelope erhalten (${details}). Behebe die betroffenen Geräte oder übergebe explizit --force.`
          );
        }

        const staged: Array<{ user_hash: string; device_id: string; wrapped_app_key_b64u: string }> = [];
        for (const dev of plan.eligibleTrustedDevices) {
          const rec = pskStore.users[dev.user_hash];
          if (!rec) continue;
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

        for (let i = 0; i < staged.length; i += 30) {
          await signedAdminFetch({
            workerUrl,
            method: 'POST',
            apiPath: '/api/v1/admin/key-rotation',
            body: { phase: 'stage', key_version: nextKv, envelopes: staged.slice(i, i + 30) },
            adminPrivKey32: adminPriv,
          });
        }

        // Keyring-Epoch rotation adds v(N+1) without mass D1 re-encryption; old rows remain readable via v1..vN
        const commitRes = await signedAdminFetch({
          workerUrl,
          method: 'POST',
          apiPath: '/api/v1/admin/key-rotation',
          body: {
            phase: 'commit',
            key_version: nextKv,
            min_write_key_version: nextKv,
            force: plan.commitForce,
          },
          adminPrivKey32: adminPriv,
        });

        const liveKeyPath = path.join(vaultDir, 'live_app_key.key');
        if (fs.existsSync(liveKeyPath)) {
          const bakPath = path.join(vaultDir, `live_app_key.v${currentKv}.bak`);
          const prevLiveKeyBytes = fs.readFileSync(liveKeyPath);
          try {
            writeFileAtomic0600(bakPath, prevLiveKeyBytes);
          } finally {
            prevLiveKeyBytes.fill(0);
          }
        }
        const newKeyB64u = bytesToBase64Url(newAppKey);
        writeFileAtomic0600(liveKeyPath, `${newKeyB64u}\n`);

        keyringBundle.app_keys[String(nextKv)] = newKeyB64u;
        keyringBundle.active_app_key_version = nextKv;
        keyringBundle.updated_at_ms = Date.now();
        saveAppKeyringBundle(vaultDir, keyringBundle);

        console.log(
          JSON.stringify(
            {
              ok: true,
              previous_key_version: currentKv,
              active_app_key_version: nextKv,
              keyring_versions: Object.keys(keyringBundle.app_keys)
                .map((k) => Number(k))
                .sort((a, b) => a - b),
              envelopes_staged: staged.length,
              leaf_devices_kept_on_keyring: plan.leafDevicesNeedingRepair.length,
              leaf_devices_needing_repair: plan.leafDevicesNeedingRepair,
              invalid_trusted_devices: plan.invalidTrustedDevices,
              warnings: plan.warnings,
              force_used: plan.commitForce,
              reencrypted_rows: 0,
              commit: commitRes.data,
            },
            null,
            2
          )
        );
      } finally {
        newAppKey.fill(0);
      }
      return;
    }

    if (sub === 'create-club-card') {
      const displayName = (vipNameArg || inviteLabel).trim() || 'VIP-Mitglied';
      const cleanOrigin = workerUrl.trim().replace(/\/+$/, '');
      let resolvedUh = (targetUserHashArg || userHashArg).trim();
      if (!resolvedUh && tgId.trim()) {
        resolvedUh = computeUserHashFromVaultPepper(vaultDir, tgId.trim());
      }
      if (!resolvedUh) {
        resolvedUh = `br_${bytesToHex(new Uint8Array(crypto.randomBytes(12)))}`;
      }

      const isBoundAccount = !/^br_[0-9a-f]{24,32}$/i.test(resolvedUh);
      if (!isBoundAccount) {
        if (requireTelegramExplicit && allowUnboundBrowserExplicit) {
          throw new Error(
            'CLUB_CARD_CONFLICTING_FLAGS: --require-telegram und --allow-unbound-browser schließen sich gegenseitig aus.'
          );
        }
        if (!requireTelegramExplicit && !allowUnboundBrowserExplicit) {
          throw new Error(
            'CLUB_CARD_UNBOUND_MODE_REQUIRED: Für eine ungebundene Clubkarte (ohne --tg-id) bitte explizit --allow-unbound-browser (Ohne Telegram, Passwort/Kopplung erlaubt) oder --require-telegram (Telegram-Pflicht bei Ersteinlösung) angeben.'
          );
        }
      }
      if (!isBoundAccount && requireTelegramFlag && maxClaimsArg >= 2) {
        throw new Error(
          'CLUB_CARD_INVALID_MULTI_CLAIM_REBIND: Ungebundene Clubkarte mit --require-telegram und --max-claims >= 2 wird vom Worker immer mit 403 abgelehnt. Bitte --tg-id angeben, --max-claims 1 nutzen oder --allow-unbound-browser setzen.'
        );
      }
      if (!isBoundAccount && deviceTierArg === 'trusted' && maxClaimsArg !== 1) {
        throw new Error(
          'CLUB_CARD_TRUSTED_REQUIRES_SINGLE_CLAIM: Ungebundene --tier trusted Clubkarte ist nur mit --max-claims 1 erlaubt (kein unbegrenztes Teilen des user_psk). Für geteilte Karten --tier leaf nutzen oder --tg-id binden.'
        );
      }

      const escrowInfo = noEscrowFlag ? null : ensureAdminEscrowKeypair(vaultDir);
      const r2PublicUrl = resolveConfiguredR2PublicUrl(vaultDir, r2UrlArg);
      const serverDirForKv = await signedAdminFetch({
        workerUrl,
        method: 'GET',
        apiPath: '/api/v1/admin/devices-directory',
        adminPrivKey32: adminPriv,
      });
      const serverCurrentKv = Math.max(1, Number(serverDirForKv.data.current_key_version ?? 1));
      const keyringBundle = loadAppKeyringBundle(vaultDir, serverCurrentKv);
      saveAppKeyringBundle(vaultDir, keyringBundle);

      const primaryCardId = `cc_${bytesToHex(new Uint8Array(crypto.randomBytes(8)))}`;
      const fallbackCardId = `${primaryCardId}_fb`;
      const freshUserKey = new Uint8Array(crypto.randomBytes(32));
      const trustedPskRes =
        deviceTierArg === 'trusted' ? resolveOrCreateTrustedUserPsk(vaultDir, resolvedUh) : null;
      const freshUserPsk = trustedPskRes?.userPskBytes ?? null;

      const createdAtMs = Date.now();
      const expiresAtMs =
        expiresDaysExplicit && expiresDaysArg > 0
          ? createdAtMs + Math.round(expiresDaysArg * 86400 * 1000)
          : 0;

      let primaryCard: Awaited<ReturnType<typeof generateClubCardPayloadV1>> | null = null;
      let fallbackCard: Awaited<ReturnType<typeof generateClubCardPayloadV1>> | null = null;

      try {
        const payload: WelcomeEnvelopePayloadV1 = {
          schema: 1,
          role: 'vip',
          device_tier: deviceTierArg,
          app_keys: keyringBundle.app_keys,
          active_app_key_version: keyringBundle.active_app_key_version,
          user_key_b64u: bytesToBase64Url(freshUserKey),
          ...(freshUserPsk ? { user_psk_b64u: bytesToBase64Url(freshUserPsk) } : {}),
          admin_ed25519_pubkey: adminPubB64u,
          ...(escrowInfo ? { admin_escrow_x25519_pubkey: escrowInfo.publicKeyB64u } : {}),
          ...(r2PublicUrl ? { r2_snapshot_public_url: r2PublicUrl } : {}),
          label_hint: displayName.slice(0, 128),
        };

        primaryCard = await generateClubCardPayloadV1({
          cardId: primaryCardId,
          mode: 'secret256',
          workerOrigin: cleanOrigin,
        });
        fallbackCard = await generateClubCardPayloadV1({
          cardId: fallbackCardId,
          mode: 'code16',
          workerOrigin: cleanOrigin,
        });

        const sealedPrimary = await sealClubCardEnvelopeV1({ card: primaryCard, payload });
        const sealedFallback = await sealClubCardEnvelopeV1({ card: fallbackCard, payload });

        // Crash-safe persist-before-POST for trusted club cards (rolled back automatically on Worker POST failure)
        let persistedCardUserPsk = false;
        let persistedCardPendingPsk = false;
        const freshCardPskB64u = freshUserPsk ? bytesToBase64Url(freshUserPsk) : '';
        if (freshUserPsk) {
          if (!trustedPskRes?.reused) {
            persistedCardUserPsk = persistTrustedUserPskIfAbsent(
              vaultDir,
              resolvedUh,
              freshUserPsk,
              displayName,
              'vip_club_card_trusted'
            );
          }
          if (!isBoundAccount && requireTelegramFlag) {
            persistPendingTrustedInvitePsk(
              vaultDir,
              primaryCardId,
              freshUserPsk,
              displayName,
              expiresAtMs,
              'club_card_trusted'
            );
            persistedCardPendingPsk = true;
          }
        }

        try {
          await publishClubCardPairWithRollback({
            primaryCardId,
            fallbackCardId,
            primaryBody: {
              card_id: primaryCardId,
              paired_card_id: fallbackCardId,
              user_hash: resolvedUh,
              ...(tgId.trim() ? { tg_user_id: tgId.trim() } : {}),
              claim_token_hash_b64u: sealedPrimary.claimTokenHashB64u,
              envelope_b64u: sealedPrimary.envelopeB64u,
              device_tier: deviceTierArg,
              key_version: keyringBundle.active_app_key_version,
              ...(expiresAtMs > 0 ? { expires_at_ms: expiresAtMs } : {}),
              ...(maxClaimsArg > 0 ? { max_claims: maxClaimsArg } : {}),
              ...(requireTelegramFlag ? { require_telegram: true } : {}),
            },
            fallbackBody: {
              card_id: fallbackCardId,
              paired_card_id: primaryCardId,
              user_hash: resolvedUh,
              ...(tgId.trim() ? { tg_user_id: tgId.trim() } : {}),
              claim_token_hash_b64u: sealedFallback.claimTokenHashB64u,
              envelope_b64u: sealedFallback.envelopeB64u,
              device_tier: deviceTierArg,
              key_version: keyringBundle.active_app_key_version,
              ...(expiresAtMs > 0 ? { expires_at_ms: expiresAtMs } : {}),
              ...(maxClaimsArg > 0 ? { max_claims: maxClaimsArg } : {}),
              ...(requireTelegramFlag ? { require_telegram: true } : {}),
            },
            postCard: (body) =>
              signedAdminFetch({
                workerUrl,
                method: 'POST',
                apiPath: '/api/v1/admin/club-cards',
                body,
                adminPrivKey32: adminPriv,
              }),
            revokeCard: (cardId) =>
              signedAdminFetch({
                workerUrl,
                method: 'POST',
                apiPath: '/api/v1/admin/club-cards/revoke',
                body: { card_id: cardId },
                adminPrivKey32: adminPriv,
              }),
          });
        } catch (publishErr) {
          // Only roll back pre-persisted PSK on definitive 4xx; keep on timeout/network abort/5xx!
          if (isDefinitiveAdmin4xxError(publishErr)) {
            if (persistedCardPendingPsk) {
              try {
                removePendingTrustedInvitePsk(vaultDir, primaryCardId);
              } catch {}
            }
            if (persistedCardUserPsk && freshCardPskB64u) {
              try {
                removeUserPskIfExact(vaultDir, resolvedUh, freshCardPskB64u);
              } catch {}
            }
          }
          throw publishErr;
        }
        saveAdminContactLabel(vaultDir, resolvedUh, displayName, tgId.trim());

        const cardRecord: ClubCardLocalRecord = {
          card_id: primaryCardId,
          fallback_card_id: fallbackCardId,
          user_hash: resolvedUh,
          name: displayName,
          device_tier: deviceTierArg,
          status: 'active',
          worker_origin: cleanOrigin,
          qr_fragment_url: primaryCard.qrFragmentUrl || `${cleanOrigin}/app#card=${primaryCard.payloadString}`,
          payload_string: primaryCard.payloadString,
          fallback_code16: fallbackCard.code16Formatted || '',
          fallback_payload_string: fallbackCard.payloadString,
          created_at_ms: createdAtMs,
          expires_at_ms: expiresAtMs,
          max_claims: maxClaimsArg,
          require_telegram: requireTelegramFlag,
          bound_telegram: isBoundAccount,
        };

        const localCards = loadClubCardsLocalStore(vaultDir);
        localCards[primaryCardId] = cardRecord;
        saveClubCardsLocalStore(vaultDir, localCards);

        let htmlFilePath: string | null = null;
        if (outFile.trim()) {
          htmlFilePath = path.resolve(outFile.trim());
          writeFileAtomic0600(htmlFilePath, renderPrintableClubCardHtml(cardRecord));
        }

        console.log(
          JSON.stringify(
            {
              ok: true,
              card_id: primaryCardId,
              fallback_card_id: fallbackCardId,
              paired_card_id: fallbackCardId,
              user_hash: resolvedUh,
              name: displayName,
              device_tier: deviceTierArg,
              status: 'active',
              expires_at_ms: expiresAtMs,
              max_claims: maxClaimsArg,
              require_telegram: requireTelegramFlag,
              bound_telegram: isBoundAccount,
              qr_fragment_url: cardRecord.qr_fragment_url,
              payload_string: cardRecord.payload_string,
              fallback_code16: cardRecord.fallback_code16,
              fallback_payload_string: cardRecord.fallback_payload_string,
              html_file: htmlFilePath,
            },
            null,
            2
          )
        );
      } finally {
        freshUserKey.fill(0);
        freshUserPsk?.fill(0);
        primaryCard?.secret32?.fill(0);
        primaryCard?.encKey.fill(0);
        primaryCard?.claimToken.fill(0);
        primaryCard?.claimTokenHash.fill(0);
        fallbackCard?.encKey.fill(0);
        fallbackCard?.claimToken.fill(0);
        fallbackCard?.claimTokenHash.fill(0);
      }
      return;
    }

    if (sub === 'list-club-cards') {
      const cardPaged = await fetchAllClubCardsPaginated({
        fetchPage: async (apiPath) => {
          const r = await signedAdminFetch({
            workerUrl,
            method: 'GET',
            apiPath,
            adminPrivKey32: adminPriv,
          });
          return r.data;
        },
      });
      const rawCards = cardPaged.cards;
      try {
        syncPendingTrustedClubCardPsks({
          vaultDir,
          serverCards: rawCards,
          serverListPossiblyTruncated: cardPaged.truncated,
        });
      } catch {
        // Non-fatal: still list server club cards
      }
      const localCards = loadClubCardsLocalStore(vaultDir);
      const contacts = loadAdminContactsMap(vaultDir);
      const visible = formatVisibleClubCardsList(rawCards, localCards, contacts);
      console.log(JSON.stringify({ ok: true, cards: visible, truncated: cardPaged.truncated }, null, 2));
      return;
    }

    if (sub === 'revoke-club-card') {
      const cid = cardIdArg.trim();
      if (!cid) {
        throw new Error('MISSING_CARD_ID: Pass --card-id <cc_...>');
      }
      const res = await signedAdminFetch({
        workerUrl,
        method: 'POST',
        apiPath: '/api/v1/admin/club-cards/revoke',
        body: { card_id: cid },
        adminPrivKey32: adminPriv,
      });
      const revokedIdsFromWorker = Array.isArray(res.data.revoked_card_ids)
        ? (res.data.revoked_card_ids as unknown[]).map((v) => String(v || '').trim()).filter(Boolean)
        : [];
      const fallbackId = cid.endsWith('_fb') ? cid : `${cid}_fb`;
      let fallbackRevoked = !cid.endsWith('_fb') && revokedIdsFromWorker.includes(fallbackId);
      let fallbackRevokeErr: string | null = null;
      const localCardsBefore = loadClubCardsLocalStore(vaultDir);
      const hasLocalFallback = Boolean(
        !cid.endsWith('_fb') &&
          (localCardsBefore[cid]?.fallback_code16 || localCardsBefore[cid]?.fallback_payload_string)
      );
      if (!cid.endsWith('_fb') && !fallbackRevoked) {
        try {
          const fbRes = await signedAdminFetch({
            workerUrl,
            method: 'POST',
            apiPath: '/api/v1/admin/club-cards/revoke',
            body: { card_id: fallbackId },
            adminPrivKey32: adminPriv,
          });
          fallbackRevoked = Boolean(fbRes.data.revoked);
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          if (hasLocalFallback || !/CARD_NOT_FOUND|404/i.test(errMsg)) {
            fallbackRevokeErr = errMsg;
          }
        }
      }
      const localCards = loadClubCardsLocalStore(vaultDir);
      const localKeysToMark = new Set<string>([cid, ...revokedIdsFromWorker]);
      if (cid.endsWith('_fb')) localKeysToMark.add(cid.slice(0, -3));
      let localCardsChanged = false;
      if (!fallbackRevokeErr) {
        for (const lk of localKeysToMark) {
          if (localCards[lk]) {
            localCards[lk] = {
              ...localCards[lk],
              status: 'revoked',
              qr_fragment_url: '',
              payload_string: '',
              fallback_code16: '',
              fallback_payload_string: '',
            };
            localCardsChanged = true;
          }
        }
        if (localCardsChanged) {
          saveClubCardsLocalStore(vaultDir, localCards);
        }
        try {
          for (const lk of localKeysToMark) {
            removePendingTrustedInvitePsk(vaultDir, lk);
          }
        } catch {
          // Non-fatal
        }
      }
      if (fallbackRevokeErr) {
        throw new Error(
          `CLUB_CARD_FALLBACK_REVOKE_FAILED: Hauptkarte ${cid} gesperrt, aber Fallback ${cid}_fb konnte nicht gesperrt werden (${fallbackRevokeErr}). Bitte erneut ausführen!`
        );
      }
      console.log(
        JSON.stringify(
          {
            ...res.data,
            fallback_revoked: fallbackRevoked,
          },
          null,
          2
        )
      );
      return;
    }

    console.error(
      'Usage: npx tsx scripts/admin-ops.ts <list-devices|upsert-user|referral-policy|revoke-device|remove-device|logout-all-devices|grant-all-devices|rotate-keyring-epoch|init-escrow-key|create-vip-invite|list-vip-invites|revoke-vip-invite|lookup-live-pairing|approve-live-pairing|create-club-card|list-club-cards|revoke-club-card|export-club-card-html|prune-expired-local|set-webhook|bot-auto-setup|list-delivery-bots|upsert-delivery-bot|delete-delivery-bot|airlock-queue|list-proposals|review-proposal|replication-jobs|replication-step|set-beacon-config|vault-export|vault-restore|shamir-split|shamir-recover|build-emergency-db|list-wishes|set-wish-status|list-guest-passes|revoke-guest-pass> ...'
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
