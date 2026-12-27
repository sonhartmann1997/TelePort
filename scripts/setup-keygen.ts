#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import crypto, { webcrypto } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ed25519 } from '@noble/curves/ed25519';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToHex,
  generateAdminEscrowX25519KeyPair,
} from '../src/crypto/teleport-crypto-v2';

/**
 * TelePort V1.4-Final — Local Zero-Knowledge Initial Setup & Key Generation Helper.
 *
 * Security Invariants (docs/CONTRACT.md §0.6, §5.1, §6.2):
 * - ADMIN_ED25519_PRIVATE_KEY, LIVE_APP_KEY, and USER_PSK are written ONLY to local
 *   0600 files inside the user's vault directory and are HARD-BLOCKED from ever being
 *   uploaded to Cloudflare Worker secrets.
 * - ADMIN_ED25519_PUBLIC_KEY is strictly 32 raw key bytes (43 unpadded Base64URL chars).
 * - Secrets pushed via `wrangler secret put` are piped over stdin (never CLI args).
 */

export const FORBIDDEN_CLOUDFLARE_SECRETS = new Set([
  'ADMIN_ED25519_PRIVATE_KEY',
  'ADMIN_ESCROW_X25519_PRIVATE_KEY',
  'LIVE_APP_KEY',
  'APP_KEY',
  'USER_PSK',
  'DEVICE_PSK',
  'USER_PRIVATE_KEY',
  'ANDROID_KEYSTORE_BASE64',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_PASSWORD',
]);

export const ALLOWED_CLOUDFLARE_SECRETS = new Set([
  'ADMIN_ED25519_PUBLIC_KEY',
  'ADMIN_IDS',
  'USER_HASH_PEPPER',
  'USER_ID_PEPPER',
  'SESSION_HMAC_SECRET',
  'TELEPORT_SESSION_SECRET',
  'D1_ENCRYPTION_KEY',
  'WEBHOOK_SECRET',
  'HEALTH_SECRET',
  'BOT_TOKEN',
  'BOT_USERNAME',
  'AUTH_BOT_TOKEN',
  'TMDB_BEARER_TOKEN',
  'TMDB_API_KEY',
  'OMDB_API_KEY',
  'KINOCHECK_API_KEY',
  'RAPIDAPI_TRAILERS_KEY',
  'RAPIDAPI_TRAILERS_HOST',
  'TELEGRAPH_ACCESS_TOKEN',
  'TDLIB_API_ID',
  'TDLIB_API_HASH',
  'STORAGE_CHANNEL_IDS',
  'SOURCE_GROUP_CHAT_ID',
  'HARVEST_CACHE_CHAT_ID',
  'BEACON_CHAT_ID',
  'DELIVERY_BOT_TOKENS',
  'DELIVERY_BOT_USERNAMES',
  'R2_SNAPSHOT_PUBLIC_URL',
]);

export interface GenerateVaultResult {
  vaultDir: string;
  adminPublicKeyB64u: string;
  files: {
    adminPrivateKeyFile: string;
    adminPublicKeyFile: string;
    liveAppKeyFile: string;
    userPskFile: string;
    cloudflareSecretsFile: string;
  };
  overwroteExisting: boolean;
}

function createExclusiveTempPath(targetPath: string, suffix = 'tmp'): string {
  const resolved = path.resolve(targetPath);
  const dir = path.dirname(resolved);
  const base = path.basename(resolved);
  return path.join(dir, `.${base}.${suffix}.${process.pid}.${crypto.randomBytes(8).toString('hex')}`);
}

function writeExclusiveFile0600(filePath: string, content: string | Buffer): void {
  const flags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (fs.constants.O_NOFOLLOW ?? 0);
  let fd: number | null = null;
  try {
    fd = fs.openSync(filePath, flags, 0o600);
    if (typeof content === 'string') {
      fs.writeFileSync(fd, content, { encoding: 'utf8' });
    } else {
      fs.writeFileSync(fd, content);
    }
    fs.fchmodSync(fd, 0o600);
    fs.closeSync(fd);
    fd = null;
  } catch (err) {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {}
    }
    try {
      fs.unlinkSync(filePath);
    } catch {}
    throw err;
  }
}

function writeSecretFile0600(filePath: string, content: string | Buffer): void {
  const resolved = path.resolve(filePath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true, mode: 0o700 });
  const tmpPath = createExclusiveTempPath(resolved, 'tmp');
  try {
    writeExclusiveFile0600(tmpPath, content);
    fs.renameSync(tmpPath, resolved);
    fs.chmodSync(resolved, 0o600);
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

export async function generateInitialVault(
  vaultDir: string,
  forceOverwrite = false
): Promise<GenerateVaultResult> {
  const resolvedVault = path.resolve(vaultDir);
  fs.mkdirSync(resolvedVault, { recursive: true, mode: 0o700 });

  const adminPrivateKeyFile = path.join(resolvedVault, 'admin_ed25519_private.key');
  const adminPublicKeyFile = path.join(resolvedVault, 'admin_ed25519_public.key');
  const adminEscrowPrivateKeyFile = path.join(resolvedVault, 'admin_escrow_x25519_private.key');
  const adminEscrowPublicKeyFile = path.join(resolvedVault, 'admin_escrow_x25519_public.key');
  const liveAppKeyFile = path.join(resolvedVault, 'live_app_key.key');
  const userPskFile = path.join(resolvedVault, 'user_psk.key');
  const cloudflareSecretsFile = path.join(resolvedVault, 'cloudflare-worker-secrets.json');

  const alreadyExists =
    fs.existsSync(adminPrivateKeyFile) ||
    fs.existsSync(liveAppKeyFile) ||
    fs.existsSync(userPskFile) ||
    fs.existsSync(adminEscrowPrivateKeyFile) ||
    fs.existsSync(cloudflareSecretsFile);
  if (alreadyExists && !forceOverwrite) {
    throw new Error(
      `VAULT_ALREADY_INITIALIZED: Existing key files found in '${resolvedVault}'. Pass --force to overwrite.`
    );
  }

  // Generate RFC-8032 Ed25519 keypair (32-byte raw public key + PKCS8 private key seed)
  const kp = (await webcrypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as webcrypto.CryptoKeyPair;
  const rawPub = new Uint8Array(await webcrypto.subtle.exportKey('raw', kp.publicKey));
  const pkcs8Priv = new Uint8Array(await webcrypto.subtle.exportKey('pkcs8', kp.privateKey));
  // RFC 8410 Ed25519 PKCS#8 ends with the 32-byte raw private seed
  const rawPrivSeed = pkcs8Priv.slice(pkcs8Priv.byteLength - 32);

  // Generate strictly separate RFC-7748 X25519 Admin Escrow keypair
  const escrowKp = generateAdminEscrowX25519KeyPair();

  const liveAppKey = new Uint8Array(crypto.randomBytes(32));
  const userPsk = new Uint8Array(crypto.randomBytes(32));
  const userHashPepper = bytesToHex(new Uint8Array(crypto.randomBytes(32)));
  const sessionHmacSecret = bytesToHex(new Uint8Array(crypto.randomBytes(32)));
  const d1EncryptionKey = bytesToHex(new Uint8Array(crypto.randomBytes(32)));
  const webhookSecret = bytesToHex(new Uint8Array(crypto.randomBytes(32)));
  const healthSecret = bytesToHex(new Uint8Array(crypto.randomBytes(24)));

  try {
    const adminPublicKeyB64u = bytesToBase64Url(rawPub);
    if (adminPublicKeyB64u.length !== 43) {
      throw new Error(`INVALID_ED25519_PUB_LEN:${adminPublicKeyB64u.length}`);
    }
    if (escrowKp.publicKeyB64u === adminPublicKeyB64u) {
      throw new Error('ESCROW_KEY_SEPARATION_VIOLATION');
    }

    writeSecretFile0600(adminPrivateKeyFile, `${bytesToBase64Url(rawPrivSeed)}\n`);
    writeSecretFile0600(adminPublicKeyFile, `${adminPublicKeyB64u}\n`);
    writeSecretFile0600(adminEscrowPrivateKeyFile, `${bytesToBase64Url(escrowKp.privateKey32)}\n`);
    writeSecretFile0600(adminEscrowPublicKeyFile, `${escrowKp.publicKeyB64u}\n`);
    writeSecretFile0600(liveAppKeyFile, `${bytesToBase64Url(liveAppKey)}\n`);
    writeSecretFile0600(userPskFile, `${bytesToBase64Url(userPsk)}\n`);

    const cfSecrets: Record<string, string> = {
      ADMIN_ED25519_PUBLIC_KEY: adminPublicKeyB64u,
      USER_HASH_PEPPER: userHashPepper,
      USER_ID_PEPPER: userHashPepper,
      SESSION_HMAC_SECRET: sessionHmacSecret,
      TELEPORT_SESSION_SECRET: sessionHmacSecret,
      D1_ENCRYPTION_KEY: d1EncryptionKey,
      WEBHOOK_SECRET: webhookSecret,
      HEALTH_SECRET: healthSecret,
    };
    writeSecretFile0600(cloudflareSecretsFile, `${JSON.stringify(cfSecrets, null, 2)}\n`);

    return {
      vaultDir: resolvedVault,
      adminPublicKeyB64u,
      files: {
        adminPrivateKeyFile,
        adminPublicKeyFile,
        liveAppKeyFile,
        userPskFile,
        cloudflareSecretsFile,
      },
      overwroteExisting: alreadyExists,
    };
  } finally {
    pkcs8Priv.fill(0);
    rawPrivSeed.fill(0);
    escrowKp.privateKey32.fill(0);
    liveAppKey.fill(0);
    userPsk.fill(0);
  }
}

export function pushAllowedCloudflareSecrets(
  secretsFile: string,
  extraEnvSecrets: Record<string, string>,
  cwd: string,
  dryRun = false
): { pushed: string[]; skipped: string[] } {
  const rawObj = JSON.parse(fs.readFileSync(path.resolve(secretsFile), 'utf8')) as Record<string, unknown>;
  const merged: Record<string, string> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    if (typeof v === 'string' && v.trim() !== '') {
      merged[k.trim()] = v.trim();
    }
  }
  for (const [k, v] of Object.entries(extraEnvSecrets)) {
    if (v.trim() !== '') {
      merged[k.trim()] = v.trim();
    }
  }
  // Auto-sync ADMIN_ED25519_PUBLIC_KEY directly from sibling admin_ed25519_private.key
  // so local private key & Cloudflare Worker public key can never drift out of sync.
  const vaultDir = path.dirname(path.resolve(secretsFile));
  const siblingPrivPath = path.join(vaultDir, 'admin_ed25519_private.key');
  if (fs.existsSync(siblingPrivPath)) {
    const privRaw = fs.readFileSync(siblingPrivPath, 'utf8').trim();
    const privBytes = base64UrlToBytes(privRaw);
    try {
      if (privBytes.byteLength === 32) {
        const derivedPubB64u = bytesToBase64Url(ed25519.getPublicKey(privBytes));
        if (derivedPubB64u.length === 43) {
          if (merged.ADMIN_ED25519_PUBLIC_KEY !== derivedPubB64u) {
            merged.ADMIN_ED25519_PUBLIC_KEY = derivedPubB64u;
            const syncedJson: Record<string, unknown> = { ...rawObj, ADMIN_ED25519_PUBLIC_KEY: derivedPubB64u };
            writeSecretFile0600(path.resolve(secretsFile), `${JSON.stringify(syncedJson, null, 2)}\n`);
          }
          const siblingPubPath = path.join(vaultDir, 'admin_ed25519_public.key');
          const curPubFile = fs.existsSync(siblingPubPath) ? fs.readFileSync(siblingPubPath, 'utf8').trim() : '';
          if (curPubFile !== derivedPubB64u) {
            writeSecretFile0600(siblingPubPath, `${derivedPubB64u}\n`);
          }
        }
      }
    } finally {
      privBytes.fill(0);
    }
  }
  // Auto-fill alias secrets so legacy & v1.4 codepaths stay 100% in sync
  if (merged.SESSION_HMAC_SECRET && !merged.TELEPORT_SESSION_SECRET) {
    merged.TELEPORT_SESSION_SECRET = merged.SESSION_HMAC_SECRET;
  }
  if (merged.USER_HASH_PEPPER && !merged.USER_ID_PEPPER) {
    merged.USER_ID_PEPPER = merged.USER_HASH_PEPPER;
  }
  // Smart TMDB auto-detection: a JWT (eyJ...) pasted into TMDB_API_KEY is actually a v4 Bearer token
  if (merged.TMDB_API_KEY && merged.TMDB_API_KEY.startsWith('eyJ') && !merged.TMDB_BEARER_TOKEN) {
    merged.TMDB_BEARER_TOKEN = merged.TMDB_API_KEY;
    delete merged.TMDB_API_KEY;
  }

  const pushed: string[] = [];
  const skipped: string[] = [];

  for (const [name, value] of Object.entries(merged)) {
    if (FORBIDDEN_CLOUDFLARE_SECRETS.has(name)) {
      throw new Error(
        `SECURITY_VIOLATION: '${name}' MUST NEVER be uploaded to Cloudflare Worker secrets!`
      );
    }
    if (!ALLOWED_CLOUDFLARE_SECRETS.has(name)) {
      skipped.push(name);
      continue;
    }
    if (!dryRun) {
      const res = spawnSync('npx', ['-y', 'wrangler', 'secret', 'put', name], {
        cwd,
        input: `${value}\n`,
        encoding: 'utf8',
      });
      if (res.status !== 0) {
        throw new Error(`WRANGLER_SECRET_PUT_FAILED (${name}): ${res.stderr || res.stdout}`);
      }
    }
    pushed.push(name);
  }

  return { pushed, skipped };
}

export interface GenerateApkKeystoreResult {
  vaultDir: string;
  keystoreFile: string;
  githubSecretsFile: string;
  fingerprintFile: string;
  keyAlias: string;
  certSha256Fingerprint: string;
  validityDays: number;
  overwroteExisting: boolean;
}

function resolveKeytoolBinary(): string {
  const candidates = [
    process.env.JAVA_HOME ? path.join(process.env.JAVA_HOME, 'bin', 'keytool') : '',
    path.join(os.homedir(), '.local', 'tools', 'jdk-17', 'bin', 'keytool'),
    'keytool',
  ].filter(Boolean);
  for (const cand of candidates) {
    if (cand === 'keytool') return cand;
    if (fs.existsSync(cand)) return cand;
  }
  return 'keytool';
}

export function generateApkSigningKeystore(opts: {
  vaultDir: string;
  alias?: string;
  commonName?: string;
  validityDays?: number;
  forceOverwrite?: boolean;
}): GenerateApkKeystoreResult {
  const resolvedVault = path.resolve(opts.vaultDir);
  fs.mkdirSync(resolvedVault, { recursive: true, mode: 0o700 });

  const alias = (opts.alias || 'teleport-release').trim();
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(alias)) {
    throw new Error(`INVALID_KEY_ALIAS: '${alias}' must match ^[a-zA-Z0-9_-]{1,64}$`);
  }
  const commonName = (opts.commonName || 'TelePort Release').replace(/[,="\\]/g, '').trim() || 'TelePort Release';
  const validityDays = Math.max(365, Math.min(36500, Math.floor(opts.validityDays ?? 10000)));

  const keystoreFile = path.join(resolvedVault, 'teleport-release.jks');
  const githubSecretsFile = path.join(resolvedVault, 'github-apk-secrets.json');
  const fingerprintFile = path.join(resolvedVault, 'apk_signing_cert_sha256.txt');

  const alreadyExists = fs.existsSync(keystoreFile);
  if (alreadyExists && !opts.forceOverwrite) {
    throw new Error(
      `KEYSTORE_ALREADY_EXISTS: '${keystoreFile}' already exists. Pass --force to overwrite.`
    );
  }

  const keytool = resolveKeytoolBinary();
  // PKCS12 uses identical store & key password cleanly without keytool warnings
  const ksPassword = bytesToHex(new Uint8Array(crypto.randomBytes(24)));
  const childEnv = { ...process.env, TP_KS_PASS: ksPassword };
  const tmpKeystoreFile = path.join(
    resolvedVault,
    `.teleport-release.jks.tmp.${process.pid}.${crypto.randomBytes(6).toString('hex')}`
  );

  let certSha256Fingerprint = 'UNKNOWN';
  let keystoreB64 = '';
  try {
    const genRes = spawnSync(
      keytool,
      [
        '-genkeypair',
        '-keystore',
        tmpKeystoreFile,
        '-storetype',
        'PKCS12',
        '-alias',
        alias,
        '-keyalg',
        'RSA',
        '-keysize',
        '4096',
        '-sigalg',
        'SHA256withRSA',
        '-validity',
        String(validityDays),
        '-dname',
        `CN=${commonName}, OU=TelePort, O=TelePort, C=DE`,
        '-storepass:env',
        'TP_KS_PASS',
        '-keypass:env',
        'TP_KS_PASS',
      ],
      { env: childEnv, encoding: 'utf8' }
    );
    if (genRes.status !== 0) {
      throw new Error(`KEYTOOL_GENKEYPAIR_FAILED: ${genRes.stderr || genRes.stdout || String(genRes.error)}`);
    }
    fs.chmodSync(tmpKeystoreFile, 0o600);

    // Extract SHA-256 certificate fingerprint before replacing any existing keystore
    const listRes = spawnSync(
      keytool,
      ['-list', '-v', '-keystore', tmpKeystoreFile, '-alias', alias, '-storepass:env', 'TP_KS_PASS'],
      { env: childEnv, encoding: 'utf8' }
    );
    if (listRes.status !== 0) {
      throw new Error(`KEYTOOL_LIST_FAILED: ${listRes.stderr || listRes.stdout}`);
    }
    const shaMatch = /SHA256:\s*([0-9A-Fa-f:]{95})/.exec(listRes.stdout || '');
    certSha256Fingerprint = shaMatch ? shaMatch[1].toUpperCase() : 'UNKNOWN';

    keystoreB64 = fs.readFileSync(tmpKeystoreFile).toString('base64');

    const ghSecrets = {
      ANDROID_KEYSTORE_BASE64: keystoreB64,
      ANDROID_KEYSTORE_PASSWORD: ksPassword,
      ANDROID_KEY_ALIAS: alias,
      ANDROID_KEY_PASSWORD: ksPassword,
    };
    // Write secrets + fingerprint BEFORE replacing the existing keystore so a write error
    // never destroys the previous keystore or loses the new random password.
    writeSecretFile0600(githubSecretsFile, `${JSON.stringify(ghSecrets, null, 2)}\n`);
    writeSecretFile0600(fingerprintFile, `${certSha256Fingerprint}\n`);

    fs.renameSync(tmpKeystoreFile, keystoreFile);
    fs.chmodSync(keystoreFile, 0o600);
  } catch (err) {
    try {
      if (fs.existsSync(tmpKeystoreFile)) fs.unlinkSync(tmpKeystoreFile);
    } catch {}
    throw err;
  }

  return {
    vaultDir: resolvedVault,
    keystoreFile,
    githubSecretsFile,
    fingerprintFile,
    keyAlias: alias,
    certSha256Fingerprint,
    validityDays,
    overwroteExisting: alreadyExists,
  };
}

const VAULT_BACKUP_FILES = [
  'admin_ed25519_private.key',
  'admin_ed25519_public.key',
  'admin_escrow_x25519_private.key',
  'admin_escrow_x25519_public.key',
  'live_app_key.key',
  'keyring-history.json',
  'user_psk.key',
  'user-psks.json',
  'vip-club-cards.json',
  'r2-snapshot-state.json',
  'cloudflare-worker-secrets.json',
  'admin-contacts.json',
  'teleport-release.jks',
  'github-apk-secrets.json',
  'apk_signing_cert_sha256.txt',
];
const VAULT_BACKUP_AAD = Buffer.from('teleport:vault-backup:v1', 'utf8');

export interface VaultBackupResult {
  backupFile: string;
  fileCount: number;
  includedFiles: string[];
  bytes: number;
}

export interface VaultRestoreResult {
  vaultDir: string;
  restoredCount: number;
  restoredFiles: string[];
}

export function exportEncryptedVaultBackup(
  vaultDir: string,
  outFile: string,
  passphrase: string
): VaultBackupResult {
  if (!passphrase || passphrase.length < 10) {
    throw new Error('VAULT_PASSPHRASE_TOO_SHORT: Passphrase must be at least 10 characters.');
  }
  const resolvedVault = path.resolve(vaultDir);
  if (!fs.existsSync(resolvedVault)) {
    throw new Error(`VAULT_DIR_NOT_FOUND: ${resolvedVault}`);
  }
  const filesMap: Record<string, string> = {};
  const includedFiles: string[] = [];
  for (const name of VAULT_BACKUP_FILES) {
    const full = path.join(resolvedVault, name);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(full);
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') continue;
      throw err;
    }
    if (st.isSymbolicLink() || !st.isFile()) {
      continue;
    }
    const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
    const fd = fs.openSync(full, openFlags);
    let fileBuf: Buffer;
    try {
      const fstat = fs.fstatSync(fd);
      if (!fstat.isFile()) continue;
      fileBuf = fs.readFileSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    try {
      filesMap[name] = fileBuf.toString('base64');
      includedFiles.push(name);
    } finally {
      fileBuf.fill(0);
    }
  }
  if (includedFiles.length === 0) {
    throw new Error(`VAULT_EMPTY: No TelePort key files found in '${resolvedVault}'.`);
  }

  const salt = crypto.randomBytes(32);
  const nonce = crypto.randomBytes(12);
  const scryptParams = { N: 65536, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };
  const key = crypto.scryptSync(passphrase, salt, 32, scryptParams);
  try {
    const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
    cipher.setAAD(VAULT_BACKUP_AAD);
    const plaintext = Buffer.from(
      JSON.stringify({
        format: 'teleport-vault-backup-v1',
        createdAtMs: Date.now(),
        files: filesMap,
      }),
      'utf8'
    );
    let ciphertext: Buffer;
    let tag: Buffer;
    try {
      ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
      tag = cipher.getAuthTag();
    } finally {
      plaintext.fill(0);
    }

    const envelope = {
      format: 'teleport-vault-backup-v1',
      kdf: 'scrypt',
      kdfParams: { N: scryptParams.N, r: scryptParams.r, p: scryptParams.p },
      cipher: 'aes-256-gcm',
      saltB64: salt.toString('base64'),
      nonceB64: nonce.toString('base64'),
      tagB64: tag.toString('base64'),
      ciphertextB64: ciphertext.toString('base64'),
    };
    const resolvedOut = path.resolve(outFile);
    writeSecretFile0600(resolvedOut, `${JSON.stringify(envelope, null, 2)}\n`);
    return {
      backupFile: resolvedOut,
      fileCount: includedFiles.length,
      includedFiles,
      bytes: fs.statSync(resolvedOut).size,
    };
  } finally {
    key.fill(0);
  }
}

export function restoreEncryptedVaultBackup(
  backupFile: string,
  outVaultDir: string,
  passphrase: string,
  forceOverwrite = false
): VaultRestoreResult {
  if (!passphrase) {
    throw new Error('VAULT_PASSPHRASE_MISSING');
  }
  const resolvedBackup = path.resolve(backupFile);
  const envObj = JSON.parse(fs.readFileSync(resolvedBackup, 'utf8')) as {
    format?: string;
    kdf?: string;
    kdfParams?: { N?: number; r?: number; p?: number };
    saltB64?: string;
    nonceB64?: string;
    tagB64?: string;
    ciphertextB64?: string;
  };
  if (envObj.format !== 'teleport-vault-backup-v1' || envObj.kdf !== 'scrypt') {
    throw new Error('VAULT_BACKUP_INVALID_FORMAT');
  }

  const salt = Buffer.from(envObj.saltB64 ?? '', 'base64');
  const nonce = Buffer.from(envObj.nonceB64 ?? '', 'base64');
  const tag = Buffer.from(envObj.tagB64 ?? '', 'base64');
  const ciphertext = Buffer.from(envObj.ciphertextB64 ?? '', 'base64');
  if (salt.byteLength < 16 || salt.byteLength > 64 || nonce.byteLength !== 12 || tag.byteLength !== 16) {
    throw new Error('VAULT_BACKUP_INVALID_ENVELOPE');
  }
  const N = Number(envObj.kdfParams?.N ?? 65536);
  const r = Number(envObj.kdfParams?.r ?? 8);
  const p = Number(envObj.kdfParams?.p ?? 1);
  const SCRYPT_MIN_N = 16384;
  const SCRYPT_MAX_N = 131072;
  const SCRYPT_MAX_R = 16;
  const SCRYPT_MAX_P = 4;
  const SCRYPT_MAX_MEM_BYTES = 128 * 1024 * 1024;
  const isPow2 = Number.isSafeInteger(N) && N > 0 && (N & (N - 1)) === 0;
  if (
    !isPow2 ||
    N < SCRYPT_MIN_N ||
    N > SCRYPT_MAX_N ||
    !Number.isSafeInteger(r) ||
    r < 1 ||
    r > SCRYPT_MAX_R ||
    !Number.isSafeInteger(p) ||
    p < 1 ||
    p > SCRYPT_MAX_P ||
    128 * N * r > SCRYPT_MAX_MEM_BYTES
  ) {
    throw new Error(`VAULT_BACKUP_INVALID_KDF_PARAMS: Unsupported scrypt parameters (N=${N}, r=${r}, p=${p}).`);
  }
  const key = crypto.scryptSync(passphrase, salt, 32, { N, r, p, maxmem: SCRYPT_MAX_MEM_BYTES + 4 * 1024 * 1024 });

  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAAD(VAULT_BACKUP_AAD);
    decipher.setAuthTag(tag);
    let plaintext: Buffer;
    try {
      plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    } catch {
      throw new Error('VAULT_BACKUP_DECRYPT_FAILED: Wrong passphrase or corrupted backup file.');
    }
    let payload: { files?: Record<string, string> };
    try {
      payload = JSON.parse(plaintext.toString('utf8')) as { files?: Record<string, string> };
    } finally {
      plaintext.fill(0);
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('VAULT_BACKUP_INVALID_PAYLOAD');
    }
    const files = payload.files ?? {};
    if (!files || typeof files !== 'object' || Array.isArray(files)) {
      throw new Error('VAULT_BACKUP_INVALID_PAYLOAD');
    }
    const resolvedOut = path.resolve(outVaultDir);

    // Pre-check output directory itself (must not be a regular file or symlink to non-directory)
    try {
      const outStat = fs.lstatSync(resolvedOut);
      if (!outStat.isDirectory()) {
        throw new Error(`VAULT_TARGET_NOT_DIRECTORY: '${resolvedOut}' exists and is not a directory.`);
      }
    } catch (err) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }

    // Pre-check ALL target file conflicts & types BEFORE creating directory or writing the first file
    const allowedSet = new Set(VAULT_BACKUP_FILES);
    const pendingRestores: Array<{
      name: string;
      target: string;
      b64: string;
      existingKind: 'none' | 'file' | 'symlink';
      existingMode: number | null;
      existingLinkTarget: string | null;
    }> = [];
    for (const [name, b64] of Object.entries(files)) {
      if (!allowedSet.has(name)) continue;
      if (typeof b64 !== 'string') {
        throw new Error(`VAULT_BACKUP_INVALID_FILE_DATA: '${name}'`);
      }
      const target = path.join(resolvedOut, name);
      let existingKind: 'none' | 'file' | 'symlink' = 'none';
      let existingMode: number | null = null;
      let existingLinkTarget: string | null = null;
      try {
        const targetStat = fs.lstatSync(target);
        if (targetStat.isDirectory()) {
          throw new Error(
            `VAULT_TARGET_IS_DIRECTORY: '${target}' is a directory and cannot be overwritten by restore.`
          );
        }
        if (!forceOverwrite) {
          throw new Error(`VAULT_FILE_EXISTS: '${target}' already exists. Pass --force to overwrite.`);
        }
        if (targetStat.isSymbolicLink()) {
          existingKind = 'symlink';
          existingLinkTarget = fs.readlinkSync(target);
        } else if (targetStat.isFile()) {
          existingKind = 'file';
          existingMode = targetStat.mode & 0o777;
        } else {
          throw new Error(`VAULT_TARGET_UNSUPPORTED_TYPE: '${target}' cannot be overwritten.`);
        }
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
      }
      pendingRestores.push({ name, target, b64, existingKind, existingMode, existingLinkTarget });
    }

    fs.mkdirSync(resolvedOut, { recursive: true, mode: 0o700 });

    const staged: Array<{
      name: string;
      target: string;
      tmpPath: string;
      backupPath: string | null;
      existingKind: 'none' | 'file' | 'symlink';
      existingMode: number | null;
      existingLinkTarget: string | null;
      committed: boolean;
    }> = [];

    try {
      // Phase 1: Create 0600 rollback backups of existing regular files and stage ALL new files with O_EXCL
      for (const entry of pendingRestores) {
        let backupPath: string | null = null;
        if (entry.existingKind === 'file') {
          backupPath = createExclusiveTempPath(entry.target, 'bak');
          const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0);
          const fd = fs.openSync(entry.target, openFlags);
          let existingBuf: Buffer;
          try {
            existingBuf = fs.readFileSync(fd);
          } finally {
            fs.closeSync(fd);
          }
          try {
            writeExclusiveFile0600(backupPath, existingBuf);
          } finally {
            existingBuf.fill(0);
          }
        }

        const tmpPath = createExclusiveTempPath(entry.target, 'tmp');
        const raw = Buffer.from(entry.b64, 'base64');
        try {
          writeExclusiveFile0600(tmpPath, raw);
        } catch (stageErr) {
          if (backupPath) {
            try {
              fs.unlinkSync(backupPath);
            } catch {}
          }
          throw stageErr;
        } finally {
          raw.fill(0);
        }

        staged.push({
          name: entry.name,
          target: entry.target,
          tmpPath,
          backupPath,
          existingKind: entry.existingKind,
          existingMode: entry.existingMode,
          existingLinkTarget: entry.existingLinkTarget,
          committed: false,
        });
      }

      // Phase 2: Atomically commit every staged file into place
      const restoredFiles: string[] = [];
      for (const item of staged) {
        fs.renameSync(item.tmpPath, item.target);
        item.committed = true;
        fs.chmodSync(item.target, 0o600);
        restoredFiles.push(item.name);
      }

      // Phase 3: Remove rollback backup copies after full multi-file commit succeeded
      for (const item of staged) {
        if (item.backupPath) {
          try {
            fs.unlinkSync(item.backupPath);
          } catch {}
        }
      }

      return {
        vaultDir: resolvedOut,
        restoredCount: restoredFiles.length,
        restoredFiles,
      };
    } catch (restoreErr) {
      // Roll back committed files in reverse order & clean up any remaining .tmp / .bak files
      for (let i = staged.length - 1; i >= 0; i--) {
        const item = staged[i];
        if (!item.committed) {
          try {
            fs.unlinkSync(item.tmpPath);
          } catch {}
        } else {
          try {
            if (item.existingKind === 'file' && item.backupPath) {
              fs.renameSync(item.backupPath, item.target);
              item.backupPath = null;
              fs.chmodSync(item.target, item.existingMode ?? 0o600);
            } else if (item.existingKind === 'symlink' && item.existingLinkTarget !== null) {
              try {
                fs.unlinkSync(item.target);
              } catch {}
              fs.symlinkSync(item.existingLinkTarget, item.target);
            } else if (item.existingKind === 'none') {
              fs.unlinkSync(item.target);
            }
          } catch {
            // Best-effort rollback for remaining files
          }
        }
        if (item.backupPath) {
          try {
            fs.unlinkSync(item.backupPath);
          } catch {}
        }
      }
      throw restoreErr;
    }
  } finally {
    key.fill(0);
  }
}

export const ALLOWED_GITHUB_APK_SECRETS = new Set([
  'ANDROID_KEYSTORE_BASE64',
  'ANDROID_KEYSTORE_PASSWORD',
  'ANDROID_KEY_ALIAS',
  'ANDROID_KEY_PASSWORD',
]);

export const FORBIDDEN_GITHUB_SECRETS = new Set([
  'ADMIN_ED25519_PRIVATE_KEY',
  'ADMIN_ESCROW_X25519_PRIVATE_KEY',
  'LIVE_APP_KEY',
  'APP_KEY',
  'USER_PSK',
  'DEVICE_PSK',
  'USER_PRIVATE_KEY',
  'BOT_TOKEN',
  'AUTH_BOT_TOKEN',
]);

function resolveGhBinary(): string {
  const localGh = path.join(os.homedir(), '.local', 'bin', 'gh');
  if (fs.existsSync(localGh)) return localGh;
  return 'gh';
}

export function pushAllowedGithubApkSecrets(
  githubSecretsFile: string,
  repoSlug: string,
  dryRun = false
): { repo: string; pushed: string[]; skipped: string[] } {
  const cleanRepo = repoSlug.trim();
  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error(`INVALID_GITHUB_REPO: '${cleanRepo}' (expected format 'owner/repo')`);
  }
  const rawObj = JSON.parse(fs.readFileSync(path.resolve(githubSecretsFile), 'utf8')) as Record<string, unknown>;
  const gh = resolveGhBinary();
  const pushed: string[] = [];
  const skipped: string[] = [];

  for (const [name, rawVal] of Object.entries(rawObj)) {
    const key = name.trim();
    const val = typeof rawVal === 'string' ? rawVal.trim() : '';
    if (!val) continue;
    if (FORBIDDEN_GITHUB_SECRETS.has(key)) {
      throw new Error(`SECURITY_VIOLATION: '${key}' MUST NEVER be uploaded to GitHub Actions secrets!`);
    }
    if (!ALLOWED_GITHUB_APK_SECRETS.has(key)) {
      skipped.push(key);
      continue;
    }
    if (!dryRun) {
      const res = spawnSync(gh, ['secret', 'set', key, '--repo', cleanRepo], {
        input: val,
        encoding: 'utf8',
      });
      if (res.status !== 0) {
        throw new Error(`GH_SECRET_SET_FAILED (${key}): ${res.stderr || res.stdout || String(res.error)}`);
      }
    }
    pushed.push(key);
  }
  return { repo: cleanRepo, pushed, skipped };
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  const args = process.argv.slice(2);
  const sub = args[0] ?? '';
  const defaultVaultDir = path.join(os.homedir(), '.local', 'share', 'teleport-setup', 'vault');

  (async () => {
    if (sub === 'generate-all') {
      let outDir = defaultVaultDir;
      let force = false;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--out-dir') outDir = args[++i] ?? defaultVaultDir;
        else if (args[i] === '--force') force = true;
      }
      const res = await generateInitialVault(outDir, force);
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }

    if (sub === 'push-cloudflare-secrets') {
      let secretsFile = path.join(defaultVaultDir, 'cloudflare-worker-secrets.json');
      let dryRun = false;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--secrets-file') secretsFile = args[++i] ?? secretsFile;
        else if (args[i] === '--dry-run') dryRun = true;
      }
      const extras: Record<string, string> = {};
      for (const envKey of [
        'ADMIN_IDS',
        'BOT_TOKEN',
        'BOT_USERNAME',
        'AUTH_BOT_TOKEN',
        'TMDB_BEARER_TOKEN',
        'TMDB_API_KEY',
        'OMDB_API_KEY',
        'KINOCHECK_API_KEY',
        'RAPIDAPI_TRAILERS_KEY',
        'RAPIDAPI_TRAILERS_HOST',
        'TELEGRAPH_ACCESS_TOKEN',
        'TDLIB_API_ID',
        'TDLIB_API_HASH',
        'STORAGE_CHANNEL_IDS',
        'SOURCE_GROUP_CHAT_ID',
        'HARVEST_CACHE_CHAT_ID',
        'BEACON_CHAT_ID',
        'DELIVERY_BOT_TOKENS',
        'DELIVERY_BOT_USERNAMES',
      ]) {
        const v = process.env[`TP_SETUP_${envKey}`];
        if (v && v.trim() !== '') extras[envKey] = v.trim();
      }
      const res = pushAllowedCloudflareSecrets(secretsFile, extras, process.cwd(), dryRun);
      console.log(JSON.stringify({ ok: true, dryRun, ...res }, null, 2));
      return;
    }

    if (sub === 'generate-apk-keystore') {
      let outDir = defaultVaultDir;
      let alias = 'teleport-release';
      let commonName = 'TelePort Release';
      let validityDays = 10000;
      let force = false;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--out-dir') outDir = args[++i] ?? defaultVaultDir;
        else if (args[i] === '--alias') alias = args[++i] ?? alias;
        else if (args[i] === '--cn') commonName = args[++i] ?? commonName;
        else if (args[i] === '--validity-days') validityDays = Number(args[++i] ?? 10000);
        else if (args[i] === '--force') force = true;
      }
      const res = generateApkSigningKeystore({
        vaultDir: outDir,
        alias,
        commonName,
        validityDays,
        forceOverwrite: force,
      });
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }

    if (sub === 'export-vault-backup') {
      let vaultDir = defaultVaultDir;
      let outFile = path.join(os.homedir(), '.local', 'share', 'teleport-setup', 'backups', `teleport-vault-backup-${Date.now()}.tpvault.enc`);
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--vault-dir') vaultDir = args[++i] ?? defaultVaultDir;
        else if (args[i] === '--out') outFile = args[++i] ?? outFile;
      }
      const pass = (process.env.TP_VAULT_PASSPHRASE ?? '').trim();
      const res = exportEncryptedVaultBackup(vaultDir, outFile, pass);
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }

    if (sub === 'restore-vault-backup') {
      let backupFile = '';
      let outDir = defaultVaultDir;
      let force = false;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--backup-file') backupFile = args[++i] ?? '';
        else if (args[i] === '--out-dir') outDir = args[++i] ?? defaultVaultDir;
        else if (args[i] === '--force') force = true;
      }
      if (!backupFile) throw new Error('MISSING_ARGUMENT: --backup-file <path>');
      const pass = (process.env.TP_VAULT_PASSPHRASE ?? '').trim();
      const res = restoreEncryptedVaultBackup(backupFile, outDir, pass, force);
      console.log(JSON.stringify({ ok: true, ...res }, null, 2));
      return;
    }

    if (sub === 'push-github-apk-secrets') {
      let secretsFile = path.join(defaultVaultDir, 'github-apk-secrets.json');
      let repo = '';
      let dryRun = false;
      for (let i = 1; i < args.length; i++) {
        if (args[i] === '--secrets-file') secretsFile = args[++i] ?? secretsFile;
        else if (args[i] === '--repo') repo = args[++i] ?? '';
        else if (args[i] === '--dry-run') dryRun = true;
      }
      const res = pushAllowedGithubApkSecrets(secretsFile, repo, dryRun);
      console.log(JSON.stringify({ ok: true, dryRun, ...res }, null, 2));
      return;
    }

    console.error(
      'Usage: npx tsx scripts/setup-keygen.ts <generate-all|generate-apk-keystore|export-vault-backup|restore-vault-backup|push-cloudflare-secrets|push-github-apk-secrets> [options]'
    );
    process.exit(1);
  })().catch((err) => {
    console.error(`[setup-keygen] ERROR: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  });
}
