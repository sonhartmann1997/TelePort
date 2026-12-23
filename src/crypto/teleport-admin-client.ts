import { ed25519 } from '@noble/curves/ed25519';
import {
  ADMIN_PBKDF2_ITERATIONS,
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  decryptAdminPrivateKeyWithPassphrase,
  deriveEd25519PublicKey,
  encryptAdminPrivateKeyWithPassphrase,
  hkdfSha256Bytes,
  randomBytes,
  signCanonicalAdminRequest,
  toExactArrayBuffer,
  utf8ToBytes,
  verifyDeviceEncKeyBind,
  verifyEd25519Strict,
  withExactSecretBuffer,
} from './teleport-crypto';
import {
  assertRawKeyBytes32,
  assertValidContractId,
  deriveDevicePsk,
  stripInvisibleKeyChars,
  verifyDeviceEncKeyBindSigAny,
  wrapKeyEnvelopeV2,
} from './teleport-crypto-v2';
import type { TelePortClientKeyring } from './teleport-keyring';

export const ADMIN_IDB_NAME = 'teleport_v1_admin_db';
export const ADMIN_IDB_STORE = 'admin_kv';
export const ADMIN_ENCRYPTED_VAULT_SLOT = 'admin_ed25519_encrypted_priv_v1';
export const ADMIN_TOFU_DIRECTORY_SLOT = 'admin_tofu_device_pins_v1';
export const ADMIN_ENVELOPE_BATCH_SIZE = 32; // CONTRACT.md §1.1 #5 / §5.3 #7: strictly 25–40 items per call
export const ADMIN_WORKER_IDLE_TIMEOUT_MS = 10 * 60 * 1000; // CONTRACT.md §6.2 #3: terminate() after 10 min idle

export interface AdminDeviceDirectoryEntry {
  user_hash: string;
  role: 'admin' | 'trusted' | 'member';
  status: 'active' | 'revoked' | 'shadow_quarantine';
  device_id: string;
  platform: 'web' | 'android_tv' | 'android_mobile';
  device_name: string;
  device_pubkey_b64u: string;
  enc_pub_key: string;
  enc_key_sig_b64u: string;
  last_seen_at: number;
  created_at: number;
  has_current_key_envelope?: boolean;
}

export interface TofuDevicePinRecord {
  user_hash: string;
  device_id: string;
  device_pubkey_b64u: string;
  enc_pub_key: string;
  enc_key_sig_b64u: string;
  first_pinned_at: number;
  last_verified_at: number;
}

export interface VerifiedDirectoryReport {
  verifiedDevices: AdminDeviceDirectoryEntry[];
  pendingGrantDevices: AdminDeviceDirectoryEntry[];
  tofuMismatches: Array<{
    user_hash: string;
    device_id: string;
    reason: string;
  }>;
  invalidSignatures: Array<{
    user_hash: string;
    device_id: string;
    reason: string;
  }>;
  current_key_version: number;
}

// ============================================================================
// 1. Admin IndexedDB Storage (Passphrase-Encrypted Ed25519 Key + TOFU Pins)
// ============================================================================

let adminIdbPromise: Promise<IDBDatabase | null> | null = null;

function openAdminIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (adminIdbPromise) return adminIdbPromise;
  adminIdbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(ADMIN_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(ADMIN_IDB_STORE)) {
          db.createObjectStore(ADMIN_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          adminIdbPromise = null;
        };
        db.onversionchange = () => {
          try {
            db.close();
          } catch (_e) {}
          adminIdbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        adminIdbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        adminIdbPromise = null;
        resolve(null);
      };
    } catch (_err) {
      adminIdbPromise = null;
      resolve(null);
    }
  });
  return adminIdbPromise;
}

async function adminIdbGet(key: string): Promise<string | null> {
  const db = await openAdminIdb();
  if (!db) {
    return null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readonly');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch (_e) {
      resolve(null);
    }
  });
}

async function adminIdbSet(key: string, value: string): Promise<void> {
  const db = await openAdminIdb();
  if (!db) {
    throw new Error('IndexedDB ist für die sichere Admin-Schlüsselspeicherung nicht verfügbar (kein localStorage-Fallback erlaubt).');
  }
  return new Promise((resolve, reject) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readwrite');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(new Error('Schreiben in Admin-IndexedDB fehlgeschlagen.'));
    } catch (err) {
      reject(err instanceof Error ? err : new Error('Schreiben in Admin-IndexedDB fehlgeschlagen.'));
    }
  });
}

async function adminIdbRemove(key: string): Promise<void> {
  const db = await openAdminIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readwrite');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (_e) {
      resolve();
    }
  });
}

// ============================================================================
// 1b. Local 127.0.0.1 Origin Guard & Dedicated Admin WebWorker Signer
//     (CONTRACT.md §6.2 #3: never Worker-Origin / file://, non-extractable CryptoKey,
//      auto-terminate() after 10 min idle, paginated 25–40 items/call)
// ============================================================================

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const size = Math.max(1, Math.min(40, Math.floor(chunkSize)));
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function assertLocalAdminOrigin(): void {
  if (typeof window === 'undefined' || !window.location) return;
  const proto = String(window.location.protocol || '').toLowerCase();
  const host = String(window.location.hostname || '').toLowerCase();
  const origin = String(window.location.origin || '').toLowerCase();
  if (proto === 'file:' || origin === 'null' || (proto !== 'http:' && proto !== 'https:')) {
    throw new Error(
      'Sicherheitsfehler: Admin-UI darf niemals über file:// oder Origin: null betrieben werden (nur lokales http://127.0.0.1).'
    );
  }
  if (host !== '127.0.0.1') {
    throw new Error(
      `Sicherheitsfehler: Admin-UI darf ausschließlich lokal unter http://127.0.0.1 laufen (nicht auf Worker-Origin ${window.location.origin}).`
    );
  }
}

const ADMIN_SIGNER_WORKER_SOURCE = `
'use strict';
const PKCS8_ED25519_PREFIX = new Uint8Array([
  0x30, 0x2e, 0x02, 0x01, 0x00, 0x30, 0x05, 0x06,
  0x03, 0x2b, 0x65, 0x70, 0x04, 0x22, 0x04, 0x20
]);
let signingKey = null;
const te = new TextEncoder();

function toB64u(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/g, '');
}

function toHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

self.onmessage = async (ev) => {
  const msg = ev && ev.data ? ev.data : {};
  const id = msg.id;
  try {
    if (msg.type === 'load') {
      const seed = new Uint8Array(msg.seedBuffer);
      if (seed.byteLength !== 32) {
        seed.fill(0);
        throw new Error('INVALID_SEED_LENGTH');
      }
      const pkcs8 = new Uint8Array(48);
      pkcs8.set(PKCS8_ED25519_PREFIX, 0);
      pkcs8.set(seed, 16);
      seed.fill(0);
      try {
        signingKey = await crypto.subtle.importKey(
          'pkcs8',
          pkcs8,
          { name: 'Ed25519' },
          false,
          ['sign']
        );
      } finally {
        pkcs8.fill(0);
      }
      self.postMessage({ id, ok: true });
      return;
    }
    if (msg.type === 'sign') {
      if (!signingKey) throw new Error('ADMIN_KEY_LOCKED');
      const bodyBytes = te.encode(String(msg.rawBody || ''));
      const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bodyBytes));
      const bodySha256Hex = toHex(digest);
      const canonical = [
        String(msg.method || 'GET').toUpperCase(),
        String(msg.pathnameWithSearch || '/'),
        bodySha256Hex,
        String(msg.timestamp),
        String(msg.nonce)
      ].join('\\n');
      const sigBuf = await crypto.subtle.sign('Ed25519', signingKey, te.encode(canonical));
      self.postMessage({
        id,
        ok: true,
        signatureB64u: toB64u(new Uint8Array(sigBuf)),
        bodySha256Hex,
      });
      return;
    }
    if (msg.type === 'lock') {
      signingKey = null;
      self.postMessage({ id, ok: true });
      self.close();
      return;
    }
    throw new Error('UNKNOWN_ADMIN_WORKER_CMD');
  } catch (err) {
    self.postMessage({ id, ok: false, error: err && err.message ? err.message : String(err) });
  }
};
`;

interface PendingWorkerRpc {
  resolve: (val: Record<string, unknown>) => void;
  reject: (err: Error) => void;
}

class AdminSignerWorkerHost {
  private worker: Worker | null = null;
  private workerBlobUrl = '';
  private nextMsgId = 1;
  private pending = new Map<number, PendingWorkerRpc>();
  private idleTimer: ReturnType<typeof setTimeout> | null = null;
  private unlocked = false;
  private onAutoLock: () => void;

  constructor(onAutoLock: () => void) {
    this.onAutoLock = onAutoLock;
  }

  public static isSupported(): boolean {
    return (
      typeof Worker !== 'undefined' &&
      typeof Blob !== 'undefined' &&
      typeof URL !== 'undefined' &&
      typeof URL.createObjectURL === 'function'
    );
  }

  public isUnlocked(): boolean {
    return this.unlocked && this.worker !== null;
  }

  private resetIdleTimer(): void {
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
    }
    this.idleTimer = setTimeout(() => {
      this.terminate();
      this.onAutoLock();
    }, ADMIN_WORKER_IDLE_TIMEOUT_MS);
  }

  private sendRpc(
    payload: Record<string, unknown>,
    transfer: Transferable[] = []
  ): Promise<Record<string, unknown>> {
    if (!this.worker) {
      return Promise.reject(new Error('Admin-WebWorker ist nicht aktiv.'));
    }
    const id = this.nextMsgId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      try {
        this.worker!.postMessage({ ...payload, id }, transfer);
      } catch (err) {
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  public async loadSeed(seedBytes: Uint8Array): Promise<void> {
    this.terminate();
    const seedCopy = new Uint8Array(seedBytes.byteLength);
    seedCopy.set(seedBytes);
    try {
      const blob = new Blob([ADMIN_SIGNER_WORKER_SOURCE], { type: 'application/javascript' });
      this.workerBlobUrl = URL.createObjectURL(blob);
      const worker = new Worker(this.workerBlobUrl);
      this.worker = worker;
      worker.onmessage = (ev: MessageEvent) => {
        const data = (ev.data || {}) as Record<string, unknown>;
        const id = Number(data.id || 0);
        const slot = this.pending.get(id);
        if (!slot) return;
        this.pending.delete(id);
        if (data.ok) {
          slot.resolve(data);
        } else {
          slot.reject(new Error(String(data.error || 'Admin-WebWorker-Fehler')));
        }
      };
      worker.onerror = (ev: ErrorEvent) => {
        this.terminate();
        this.onAutoLock();
        void ev;
      };
      await this.sendRpc({ type: 'load', seedBuffer: seedCopy.buffer }, [seedCopy.buffer]);
      this.unlocked = true;
      this.resetIdleTimer();
    } catch (err) {
      seedCopy.fill(0);
      this.terminate();
      throw err;
    }
  }

  public async signCanonical(params: {
    method: string;
    pathnameWithSearch: string;
    rawBody: string;
    timestamp: number;
    nonce: string;
  }): Promise<{ signatureB64u: string; bodySha256Hex: string }> {
    if (!this.isUnlocked()) {
      throw new Error('Admin-Ed25519-Schlüssel ist gesperrt. Bitte zuerst Passphrase eingeben.');
    }
    this.resetIdleTimer();
    const res = await this.sendRpc({
      type: 'sign',
      method: params.method,
      pathnameWithSearch: params.pathnameWithSearch,
      rawBody: params.rawBody,
      timestamp: params.timestamp,
      nonce: params.nonce,
    });
    return {
      signatureB64u: String(res.signatureB64u || ''),
      bodySha256Hex: String(res.bodySha256Hex || ''),
    };
  }

  public terminate(): void {
    this.unlocked = false;
    if (this.idleTimer !== null) {
      clearTimeout(this.idleTimer);
      this.idleTimer = null;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'lock', id: 0 });
      } catch (_e) {}
      try {
        this.worker.terminate();
      } catch (_e) {}
      this.worker = null;
    }
    if (this.workerBlobUrl) {
      try {
        URL.revokeObjectURL(this.workerBlobUrl);
      } catch (_e) {}
      this.workerBlobUrl = '';
    }
    for (const [, slot] of this.pending) {
      slot.reject(new Error('Admin-WebWorker wurde beendet (Key gesperrt).'));
    }
    this.pending.clear();
  }
}

// ============================================================================
// 2. TelePortAdminClient Class (Strictly Local 127.0.0.1 + Isolated WebWorker)
// ============================================================================

export class TelePortAdminClient {
  /**
   * Non-browser/Node fallback ONLY when global WebWorker is unavailable;
   * in browsers, the Ed25519 key is strictly isolated inside AdminSignerWorkerHost
   * as a non-extractable CryptoKey and terminated after 10 min idle.
   */
  private unlockedAdminPrivKeyRam: Uint8Array | null = null;
  private ramIdleTimer: ReturnType<typeof setTimeout> | null = null;
  private ramLastUsedAtMs = 0;
  private unlockedAdminPubKeyB64u = '';
  private workerApiOrigin = '';
  private readonly signerWorker: AdminSignerWorkerHost;
  private readonly userPskVault = new Map<string, Uint8Array>();

  constructor(options?: { workerApiOrigin?: string }) {
    this.signerWorker = new AdminSignerWorkerHost(() => {
      this.unlockedAdminPubKeyB64u = '';
      this.clearUserPskVault();
    });
    if (options?.workerApiOrigin) {
      this.setWorkerApiOrigin(options.workerApiOrigin);
    }
  }

  public setWorkerApiOrigin(origin: string): void {
    const clean = String(origin || '').trim();
    if (!clean) {
      this.workerApiOrigin = '';
      return;
    }
    const parsed = new URL(clean);
    const isHttps = parsed.protocol === 'https:';
    const isLocalHttp = parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1';
    if (!isHttps && !isLocalHttp) {
      throw new Error(
        `Ungültiger Worker-API-Origin (${parsed.origin}): nur https:// oder lokales http://127.0.0.1 erlaubt.`
      );
    }
    this.workerApiOrigin = parsed.origin;
  }

  public getWorkerApiOrigin(): string {
    if (this.workerApiOrigin) return this.workerApiOrigin;
    if (typeof window !== 'undefined') {
      const configured = String(window.__TP_WORKER_API_ORIGIN__ || '').trim();
      if (configured) {
        try {
          return new URL(configured).origin;
        } catch (_e) {}
      }
    }
    return '';
  }

  private getKeyring(): TelePortClientKeyring {
    if (typeof window !== 'undefined' && window.TelePortKeyring) {
      return window.TelePortKeyring;
    }
    throw new Error('TelePortKeyring ist nicht initialisiert.');
  }

  private clearRamIdleTimer(): void {
    if (this.ramIdleTimer !== null) {
      clearTimeout(this.ramIdleTimer);
      this.ramIdleTimer = null;
    }
    this.ramLastUsedAtMs = 0;
  }

  private touchRamIdleTimer(): void {
    if (this.ramIdleTimer !== null) {
      clearTimeout(this.ramIdleTimer);
      this.ramIdleTimer = null;
    }
    this.ramLastUsedAtMs = Date.now();
    this.ramIdleTimer = setTimeout(() => {
      this.lockAdminKeyRam();
    }, ADMIN_WORKER_IDLE_TIMEOUT_MS);
    if (this.ramIdleTimer && typeof (this.ramIdleTimer as { unref?: () => void }).unref === 'function') {
      (this.ramIdleTimer as { unref: () => void }).unref();
    }
  }

  private evictExpiredRamKeyIfIdle(): void {
    if (
      this.unlockedAdminPrivKeyRam &&
      this.ramLastUsedAtMs > 0 &&
      Date.now() - this.ramLastUsedAtMs >= ADMIN_WORKER_IDLE_TIMEOUT_MS
    ) {
      this.lockAdminKeyRam();
    }
  }

  public isAdminKeyUnlockedInRam(): boolean {
    this.evictExpiredRamKeyIfIdle();
    return (
      this.signerWorker.isUnlocked() ||
      Boolean(this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam.byteLength === 32)
    );
  }

  public getUnlockedAdminPublicKeyB64u(): string {
    this.evictExpiredRamKeyIfIdle();
    return this.unlockedAdminPubKeyB64u;
  }

  public lockAdminKeyRam(): void {
    this.clearRamIdleTimer();
    this.signerWorker.terminate();
    if (this.unlockedAdminPrivKeyRam) {
      this.unlockedAdminPrivKeyRam.fill(0);
      this.unlockedAdminPrivKeyRam = null;
    }
    this.unlockedAdminPubKeyB64u = '';
    this.clearUserPskVault();
  }

  public setUserPsk(userHash: string, userPsk: Uint8Array | string): void {
    const uh = String(userHash || '').trim();
    assertValidContractId(uh, 'user_hash');
    const raw = this.normalizeUserPskBytes(userPsk, uh);
    const prev = this.userPskVault.get(uh);
    if (prev) prev.fill(0);
    this.userPskVault.set(uh, raw);
  }

  public hasUserPsk(userHash: string): boolean {
    const uh = String(userHash || '').trim();
    const entry = uh ? this.userPskVault.get(uh) : undefined;
    return Boolean(entry && entry.byteLength === 32);
  }

  public removeUserPsk(userHash: string): void {
    const uh = String(userHash || '').trim();
    if (!uh) return;
    const prev = this.userPskVault.get(uh);
    if (prev) {
      prev.fill(0);
      this.userPskVault.delete(uh);
    }
  }

  public clearUserPskVault(): void {
    for (const psk of this.userPskVault.values()) {
      psk.fill(0);
    }
    this.userPskVault.clear();
  }

  private normalizeUserPskBytes(rawInput: Uint8Array | string, userHash: string): Uint8Array {
    let bytes: Uint8Array;
    if (rawInput instanceof Uint8Array) {
      bytes = rawInput.slice();
    } else {
      const clean = String(rawInput || '').trim();
      if (/^[0-9a-fA-F]{64}$/.test(clean)) {
        bytes = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          bytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
        }
      } else {
        bytes = base64UrlToBytes(clean);
      }
    }
    if (bytes.byteLength !== 32) {
      bytes.fill(0);
      throw new Error(
        `Ungültiger user_psk für Benutzer ${userHash}: erwartet 32 Rohbytes (erhalten: ${bytes.byteLength}).`
      );
    }
    return bytes;
  }

  private resolveUserPskForUser(
    userHash: string,
    keyring: TelePortClientKeyring,
    overrides?: Map<string, Uint8Array | string> | Record<string, Uint8Array | string>
  ): Uint8Array {
    if (overrides instanceof Map) {
      const candidate = overrides.get(userHash);
      if (candidate !== undefined) {
        return this.normalizeUserPskBytes(candidate, userHash);
      }
    } else if (
      overrides &&
      typeof overrides === 'object' &&
      Object.prototype.hasOwnProperty.call(overrides, userHash) &&
      overrides[userHash] !== undefined
    ) {
      return this.normalizeUserPskBytes(overrides[userHash], userHash);
    }
    const vaultEntry = this.userPskVault.get(userHash);
    if (vaultEntry && vaultEntry.byteLength === 32) {
      return vaultEntry.slice();
    }
    const ownUserHash = String(keyring.getMeta().user_hash || '').trim();
    if (ownUserHash && ownUserHash === userHash && typeof keyring.getUserPsk === 'function') {
      const ownPsk = keyring.getUserPsk();
      if (ownPsk && ownPsk.byteLength === 32) {
        return ownPsk;
      }
    }
    throw new Error(
      `USER_PSK_MISSING: Kein 32-Byte user_psk für Benutzer ${userHash} im lokalen Admin-Tresor vorhanden (Envelope 0x02 erfordert user_psk -> device_psk nach CONTRACT.md §5.2).`
    );
  }

  private async wrapLiveAppKeyV2ForDevice(params: {
    rawKeyToWrap: Uint8Array;
    dev: AdminDeviceDirectoryEntry;
    keyVersion: number;
    keyring: TelePortClientKeyring;
    userPsks?: Map<string, Uint8Array | string> | Record<string, Uint8Array | string>;
  }): Promise<string> {
    assertRawKeyBytes32(params.rawKeyToWrap, 'live_app_key');
    if (!Number.isSafeInteger(params.keyVersion) || params.keyVersion < 1) {
      throw new Error(`Ungültige key_version für 0x02 Envelope: ${params.keyVersion}`);
    }
    if (params.dev.device_id === '*') {
      throw new Error('WILDCARD_DEVICE_ID_FORBIDDEN: Envelope 0x02 muss strikt gerätespezifisch sein.');
    }
    const userPsk32 = this.resolveUserPskForUser(params.dev.user_hash, params.keyring, params.userPsks);
    let devicePsk32: Uint8Array | null = null;
    try {
      devicePsk32 = await deriveDevicePsk(userPsk32, params.dev.user_hash, params.dev.device_id);
      return await wrapKeyEnvelopeV2({
        plaintextKeyBytes: params.rawKeyToWrap,
        recipientEncPubB64u: params.dev.enc_pub_key,
        activePsk32: devicePsk32,
        userHash: params.dev.user_hash,
        deviceId: params.dev.device_id,
        keySlot: String(params.keyVersion),
      });
    } finally {
      userPsk32.fill(0);
      if (devicePsk32) devicePsk32.fill(0);
    }
  }

  private async activateAdminKeyInIsolatedRuntime(privBytes: Uint8Array, pubB64u: string): Promise<void> {
    if (AdminSignerWorkerHost.isSupported()) {
      assertLocalAdminOrigin();
      try {
        await this.signerWorker.loadSeed(privBytes);
        privBytes.fill(0);
        if (this.unlockedAdminPrivKeyRam) {
          this.unlockedAdminPrivKeyRam.fill(0);
          this.unlockedAdminPrivKeyRam = null;
        }
        this.clearRamIdleTimer();
        this.unlockedAdminPubKeyB64u = pubB64u;
        return;
      } catch (err) {
        privBytes.fill(0);
        throw err;
      }
    }
    if (this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam !== privBytes) {
      this.unlockedAdminPrivKeyRam.fill(0);
    }
    this.unlockedAdminPrivKeyRam = privBytes;
    this.unlockedAdminPubKeyB64u = pubB64u;
    this.touchRamIdleTimer();
  }

  public async hasEncryptedAdminKeyInIdb(): Promise<boolean> {
    const raw = await adminIdbGet(ADMIN_ENCRYPTED_VAULT_SLOT);
    return Boolean(raw && raw.length > 40);
  }

  /**
   * Parses a 32-byte Admin Ed25519 private key from Base64URL, standard Base64, or 64-char Hex,
   * tolerating invisible Unicode chars, quotes, `.env` prefixes, and rejecting all-zero keys.
   */
  public parseAdminPrivateKeyCandidate(rawInput: string): Uint8Array {
    let text = stripInvisibleKeyChars(rawInput).trim();
    text = text
      .replace(/^export\s+/i, '')
      .replace(/^(?:(?:TELEPORT|TP)_)?(?:ADMIN_ED25519_PRIVATE_KEY|ADMIN_PRIVATE_KEY|PRIVATE_KEY|PRIV_KEY|KEY)\s*[:=]\s*/i, '')
      .trim()
      .replace(/\s*[;,]+$/, '')
      .trim()
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\s+/g, '');

    let privBytes: Uint8Array | null = null;
    const hexCandidate = text.replace(/^0x/i, '').replace(/[:-]/g, '');
    if (/^[0-9a-fA-F]{64}$/.test(hexCandidate)) {
      privBytes = new Uint8Array(32);
      for (let i = 0; i < 32; i++) {
        privBytes[i] = parseInt(hexCandidate.slice(i * 2, i * 2 + 2), 16);
      }
    } else if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
      const b64uNoPad = text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
      const decoded = base64UrlToBytes(b64uNoPad);
      if (decoded.byteLength !== 32 || bytesToBase64Url(decoded) !== b64uNoPad) {
        decoded.fill(0);
        throw new Error('Ungültiger Admin Ed25519 Private Key (erwartet 43 Base64URL-/Base64-Zeichen oder 64 Hex-Zeichen).');
      }
      privBytes = decoded;
    } else {
      throw new Error('Ungültiges Admin-Private-Key-Format (erwartet 43 Base64URL-/Base64-Zeichen oder 64 Hex-Zeichen).');
    }

    let acc = 0;
    for (let i = 0; i < privBytes.byteLength; i++) acc |= privBytes[i];
    if (acc === 0) {
      privBytes.fill(0);
      throw new Error('Ungültiger Admin Ed25519 Private Key (All-Zero-Schlüssel abgelehnt).');
    }
    return privBytes;
  }

  /**
   * Parses a local `admin_ed25519_private.key` / `.txt` / `.json` / `.env` file strictly in RAM
   * (max 64 KiB, supports raw 32-byte binary key files and UTF-8 text/JSON) and zeroes buffers.
   */
  public parseAdminPrivateKeyFileBytes(rawBytes: Uint8Array): string | null {
    if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0 || rawBytes.byteLength > 64 * 1024) {
      return null;
    }
    const copy = new Uint8Array(rawBytes.byteLength);
    copy.set(rawBytes);
    try {
      if (copy.byteLength === 32) {
        let acc = 0;
        for (let i = 0; i < 32; i++) acc |= copy[i];
        if (acc === 0) return null;
        return bytesToBase64Url(copy);
      }
      for (let i = 0; i < copy.byteLength; i++) {
        if (copy[i] === 0x00) return null;
      }
      const text = stripInvisibleKeyChars(bytesToUtf8(copy)).trim();
      if (!text) return null;
      if (text.startsWith('{') && text.endsWith('}')) {
        try {
          const obj = JSON.parse(text) as Record<string, unknown>;
          for (const field of ['admin_ed25519_private_key', 'admin_private_key', 'private_key', 'priv_key', 'priv', 'key']) {
            const v = obj[field];
            if (typeof v !== 'string' || !v.trim()) continue;
            try {
              const parsed = this.parseAdminPrivateKeyCandidate(v);
              try {
                return bytesToBase64Url(parsed);
              } finally {
                parsed.fill(0);
              }
            } catch {
              // Try next JSON field
            }
          }
        } catch {
          // Fall through to line scanner
        }
      }
      const lines = text.split(/\r?\n/);
      for (const ln of lines) {
        const cleanLn = ln.trim();
        if (!cleanLn || cleanLn.startsWith('#')) continue;
        try {
          const parsed = this.parseAdminPrivateKeyCandidate(cleanLn);
          try {
            return bytesToBase64Url(parsed);
          } finally {
            parsed.fill(0);
          }
        } catch {
          // Try next line
        }
      }
      return null;
    } finally {
      copy.fill(0);
    }
  }

  /**
   * Generates a fresh 32-byte Admin Ed25519 keypair or imports an existing Base64URL/Hex private key,
   * encrypts it with PBKDF2-SHA256 (600,000 iterations) + AES-256-GCM, stores it in IndexedDB,
   * and keeps the raw key only in RAM.
   */
  public async importOrGenerateAdminEd25519Key(params: {
    passphrase: string;
    rawPrivateKeyB64u?: string;
  }): Promise<{ publicKeyB64u: string; encryptedEnvelopeB64u: string }> {
    const passphrase = String(params.passphrase || '');
    if (passphrase.length < 8) {
      throw new Error('Admin-Passphrase muss mindestens 8 Zeichen lang sein.');
    }

    let privBytes: Uint8Array;
    if (params.rawPrivateKeyB64u && stripInvisibleKeyChars(params.rawPrivateKeyB64u).trim()) {
      privBytes = this.parseAdminPrivateKeyCandidate(params.rawPrivateKeyB64u);
    } else {
      privBytes = randomBytes(32);
    }

    try {
      const pubBytes = deriveEd25519PublicKey(privBytes);
      const pubB64u = bytesToBase64Url(pubBytes);

      const encryptedEnvelopeB64u = await encryptAdminPrivateKeyWithPassphrase(
        privBytes,
        passphrase,
        ADMIN_PBKDF2_ITERATIONS
      );

      await adminIdbSet(ADMIN_ENCRYPTED_VAULT_SLOT, encryptedEnvelopeB64u);
      await this.activateAdminKeyInIsolatedRuntime(privBytes, pubB64u);

      return {
        publicKeyB64u: pubB64u,
        encryptedEnvelopeB64u,
      };
    } catch (err) {
      privBytes.fill(0);
      throw err;
    }
  }

  public async unlockAdminEd25519KeyFromIdb(passphrase: string): Promise<string> {
    const encryptedEnvelopeB64u = await adminIdbGet(ADMIN_ENCRYPTED_VAULT_SLOT);
    if (!encryptedEnvelopeB64u) {
      throw new Error('Kein verschlüsselter Admin-Ed25519-Schlüssel in IndexedDB gefunden.');
    }

    const privBytes = await decryptAdminPrivateKeyWithPassphrase(
      encryptedEnvelopeB64u,
      passphrase,
      ADMIN_PBKDF2_ITERATIONS
    );
    try {
      const pubBytes = deriveEd25519PublicKey(privBytes);
      const pubB64u = bytesToBase64Url(pubBytes);

      // Verify against TOFU-pinned admin_ed25519_pubkey if present
      const keyring = this.getKeyring();
      const pinnedPub = keyring.getPinnedAdminPubKey();
      if (pinnedPub && pinnedPub !== pubB64u) {
        throw new Error(
          'Der entsperrte Admin-Private-Key passt nicht zum gepinnten ADMIN_ED25519_PUBLIC_KEY des Workers!'
        );
      }

      await this.activateAdminKeyInIsolatedRuntime(privBytes, pubB64u);
      return pubB64u;
    } catch (err) {
      privBytes.fill(0);
      throw err;
    }
  }

  public async clearEncryptedAdminKeyFromIdb(): Promise<void> {
    this.lockAdminKeyRam();
    await adminIdbRemove(ADMIN_ENCRYPTED_VAULT_SLOT);
  }

  // --------------------------------------------------------------------------
  // 3. Zero-RTT Signed Admin Request (X-Admin-Timestamp, X-Admin-Nonce, X-Admin-Sig)
  //    Strictly local 127.0.0.1 Admin-UI + isolated WebWorker, NO Cookie-Auth
  //    with 1x Clock-Offset Auto-Retry on 401
  // --------------------------------------------------------------------------

  public async fetchSignedAdminRequest(
    pathWithQuery: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      bodyObj?: unknown;
      rawBody?: string;
      workerApiOrigin?: string;
    } = {},
    _retryCount = 0
  ): Promise<Response> {
    if (!this.isAdminKeyUnlockedInRam()) {
      throw new Error('Admin-Ed25519-Schlüssel ist gesperrt. Bitte zuerst Passphrase eingeben.');
    }
    assertLocalAdminOrigin();

    const keyring = this.getKeyring();
    await keyring.syncClockOffsetOnce();

    const method = (options.method || (options.bodyObj !== undefined ? 'POST' : 'GET')).toUpperCase();
    const rawBody =
      options.rawBody !== undefined
        ? options.rawBody
        : options.bodyObj !== undefined
        ? JSON.stringify(options.bodyObj)
        : '';

    const configuredOrigin =
      (options.workerApiOrigin ? new URL(options.workerApiOrigin).origin : '') ||
      this.getWorkerApiOrigin() ||
      (typeof window !== 'undefined' && window.location?.origin ? window.location.origin : '');
    if (!configuredOrigin) {
      throw new Error('Worker-API-Origin nicht konfiguriert (setWorkerApiOrigin erforderlich).');
    }

    const urlObj = new URL(pathWithQuery, configuredOrigin);
    if (urlObj.origin !== configuredOrigin) {
      throw new Error(
        `Sicherheitsfehler: Signierte Admin-Anfrage an fremden Origin blockiert (${urlObj.origin}).`
      );
    }
    const pathnameWithSearch = urlObj.pathname + urlObj.search;

    const timestamp = keyring.getServerNowMs();
    const nonce = bytesToBase64Url(randomBytes(16));

    let signatureB64u: string;
    if (this.signerWorker.isUnlocked()) {
      const workerSigned = await this.signerWorker.signCanonical({
        method,
        pathnameWithSearch,
        rawBody,
        timestamp,
        nonce,
      });
      signatureB64u = workerSigned.signatureB64u;
    } else {
      this.evictExpiredRamKeyIfIdle();
      if (this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam.byteLength === 32) {
        this.touchRamIdleTimer();
        const signed = await signCanonicalAdminRequest(this.unlockedAdminPrivKeyRam, {
          method,
          pathnameWithSearch,
          rawBody,
          timestamp,
          nonce,
        });
        signatureB64u = signed.signatureB64u;
      } else {
        throw new Error('Admin-Ed25519-Schlüssel ist gesperrt. Bitte zuerst Passphrase eingeben.');
      }
    }

    const headers: Record<string, string> = {
      'X-Admin-Timestamp': String(timestamp),
      'X-Admin-Nonce': nonce,
      'X-Admin-Sig': signatureB64u,
    };
    if (rawBody) {
      headers['Content-Type'] = 'application/json';
    }

    // CONTRACT.md §5.1 #3 & §6.2 #3: No Cookie-Auth; direct CORS fetch with X-Admin-Sig
    const res = await fetch(urlObj.toString(), {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : rawBody,
      credentials: 'omit',
      cache: 'no-store',
    });

    if (res.status === 401 && _retryCount < 1) {
      await keyring.syncClockOffsetOnce(true);
      return this.fetchSignedAdminRequest(pathWithQuery, options, _retryCount + 1);
    }

    return res;
  }

  // --------------------------------------------------------------------------
  // 4. Device Directory Verification (TP_ENC_BIND + Local Admin TOFU Pinning)
  // --------------------------------------------------------------------------

  private async loadTofuPins(): Promise<Record<string, TofuDevicePinRecord>> {
    const safePins: Record<string, TofuDevicePinRecord> = Object.create(null);
    const raw = await adminIdbGet(ADMIN_TOFU_DIRECTORY_SLOT);
    if (!raw) return safePins;
    try {
      const parsed = JSON.parse(raw) as Record<string, TofuDevicePinRecord>;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const k of Object.keys(parsed)) {
          if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
          if (Object.prototype.hasOwnProperty.call(parsed, k)) {
            safePins[k] = parsed[k];
          }
        }
      }
      return safePins;
    } catch (_e) {
      return safePins;
    }
  }

  private async saveTofuPins(pins: Record<string, TofuDevicePinRecord>): Promise<void> {
    await adminIdbSet(ADMIN_TOFU_DIRECTORY_SLOT, JSON.stringify(pins));
  }

  /**
   * Fetches GET /api/v1/admin/devices-directory and strictly verifies EVERY device's
   * Ed25519 signature enc_key_sig_b64u over "TP_ENC_BIND:" + device_id + ":" + enc_pub_key
   * AND enforces local Admin-IndexedDB TOFU Key-Pinning before any key wrapping is allowed!
   */
  public async fetchAndVerifyDevicesDirectory(): Promise<VerifiedDirectoryReport> {
    const res = await this.fetchSignedAdminRequest('/api/v1/admin/devices-directory', {
      method: 'GET',
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      current_key_version?: number;
      devices?: AdminDeviceDirectoryEntry[];
    } | null;

    if (!res.ok || !data || !data.ok) {
      throw new Error(data?.error || `Geräteverzeichnis konnte nicht geladen werden (HTTP ${res.status}).`);
    }

    const pins = await this.loadTofuPins();
    let pinsChanged = false;
    const now = Date.now();

    const verifiedDevices: AdminDeviceDirectoryEntry[] = [];
    const pendingGrantDevices: AdminDeviceDirectoryEntry[] = [];
    const tofuMismatches: Array<{ user_hash: string; device_id: string; reason: string }> = [];
    const invalidSignatures: Array<{ user_hash: string; device_id: string; reason: string }> = [];

    const rawDevices = Array.isArray(data.devices) ? data.devices : [];
    for (const dev of rawDevices) {
      if (!dev || !dev.user_hash || !dev.device_id || dev.status !== 'active') continue;

      const sigOk =
        verifyDeviceEncKeyBindSigAny({
          deviceId: dev.device_id,
          devicePubKeyB64u: dev.device_pubkey_b64u,
          deviceEncPubKeyB64u: dev.enc_pub_key,
          encKeySigB64u: dev.enc_key_sig_b64u,
        }) ||
        verifyDeviceEncKeyBind(
          dev.device_pubkey_b64u,
          dev.device_id,
          dev.enc_pub_key,
          dev.enc_key_sig_b64u
        );
      if (!sigOk) {
        invalidSignatures.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          reason: 'Ungültige Ed25519-Gerätesignatur (TP_ENC_BIND). Möglicher Server-MITM-Angriff!',
        });
        continue;
      }

      const pinKey = `${dev.user_hash}|${dev.device_id}`;
      const existingPin = Object.prototype.hasOwnProperty.call(pins, pinKey)
        ? pins[pinKey]
        : undefined;
      if (!existingPin) {
        pins[pinKey] = {
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          device_pubkey_b64u: dev.device_pubkey_b64u,
          enc_pub_key: dev.enc_pub_key,
          enc_key_sig_b64u: dev.enc_key_sig_b64u,
          first_pinned_at: now,
          last_verified_at: now,
        };
        pinsChanged = true;
      } else if (
        existingPin.device_pubkey_b64u !== dev.device_pubkey_b64u ||
        existingPin.enc_pub_key !== dev.enc_pub_key
      ) {
        tofuMismatches.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          reason:
            'TOFU-Key-Pinning-Konflikt: Der öffentliche Geräteschlüssel hat sich unerwartet geändert!',
        });
        continue;
      } else {
        existingPin.last_verified_at = now;
        pinsChanged = true;
      }

      verifiedDevices.push(dev);
      if (!dev.has_current_key_envelope) {
        pendingGrantDevices.push(dev);
      }
    }

    if (pinsChanged) {
      await this.saveTofuPins(pins);
    }

    return {
      verifiedDevices,
      pendingGrantDevices,
      tofuMismatches,
      invalidSignatures,
      current_key_version: Number(data.current_key_version || 1),
    };
  }

  // --------------------------------------------------------------------------
  // 5. Member Management & 1-Click Key Grant (POST /api/v1/admin/envelopes/grant)
  // --------------------------------------------------------------------------

  public async upsertAllowedUser(params: {
    tg_user_id?: string;
    user_hash?: string;
    role: 'admin' | 'trusted' | 'member';
    status: 'active' | 'revoked' | 'shadow_quarantine';
  }): Promise<{ ok: boolean; user_hash?: string }> {
    const res = await this.fetchSignedAdminRequest('/api/v1/admin/users', {
      method: 'POST',
      bodyObj: params,
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      user_hash?: string;
    } | null;
    if (!res.ok || !data || !data.ok) {
      throw new Error(data?.error || 'Benutzer-Status konnte nicht aktualisiert werden.');
    }
    return { ok: true, user_hash: data.user_hash };
  }

  /**
   * Solves the Day-1 chicken-and-egg problem on a fresh D1 database
   * (`key_envelopes` empty, `keyring.getAllLiveAppKeysMap().size === 0`):
   * If no Live-App-Key exists locally in the Admin keyring and
   * `fetchAndVerifyDevicesDirectory()` shows `current_key_version === 1`
   * and no verified device has an active envelope yet, generates a
   * cryptographically secure 32-byte `Live-App-Key` for `key_version = 1`,
   * stores it in the hardware keyring (`setMonotonicLiveAppKey(1, keyBytes)` +
   * `persistToHardwareStorage()`), and immediately grants it via 0x02 X25519+device_psk
   * envelope (`POST /api/v1/admin/envelopes/grant`, `keySlot = "1"`) to all verified
   * devices of the admin.
   */
  public async ensureGenesisLiveAppKeyV1(
    userPsks?: Map<string, Uint8Array | string> | Record<string, Uint8Array | string>
  ): Promise<{
    bootstrapped: boolean;
    key_version: number;
    grantedEnvelopesCount: number;
    grantedDevicesCount: number;
  }> {
    if (!this.isAdminKeyUnlockedInRam()) {
      throw new Error('Admin-Ed25519-Schlüssel ist gesperrt. Bitte zuerst Passphrase eingeben.');
    }
    const keyring = this.getKeyring();
    if (keyring.getAllLiveAppKeysMap().size > 0) {
      return {
        bootstrapped: false,
        key_version: keyring.getHighestSeenKeyVersion() || 1,
        grantedEnvelopesCount: 0,
        grantedDevicesCount: 0,
      };
    }

    const report = await this.fetchAndVerifyDevicesDirectory();
    if (report.invalidSignatures.length > 0 || report.tofuMismatches.length > 0) {
      throw new Error(
        `Sicherheitsstopp: ${report.invalidSignatures.length} ungültige Gerätesignaturen und ${report.tofuMismatches.length} TOFU-Konflikte erkannt!`
      );
    }

    const currentKv = Number(report.current_key_version || 1);
    const anyActiveEnvelope = report.verifiedDevices.some((d) =>
      Boolean(d.has_current_key_envelope)
    );

    if (currentKv !== 1 || anyActiveEnvelope) {
      return {
        bootstrapped: false,
        key_version: currentKv,
        grantedEnvelopesCount: 0,
        grantedDevicesCount: 0,
      };
    }

    const adminUserHash = String(keyring.getMeta().user_hash || '').trim();
    const adminDevices =
      adminUserHash && report.verifiedDevices.some((d) => d.user_hash === adminUserHash)
        ? report.verifiedDevices.filter((d) => d.user_hash === adminUserHash)
        : report.verifiedDevices;

    if (adminDevices.length === 0) {
      return {
        bootstrapped: false,
        key_version: 1,
        grantedEnvelopesCount: 0,
        grantedDevicesCount: 0,
      };
    }

    const genesisKeyBytes = randomBytes(32);
    try {
      const envelopes: Array<{
        user_hash: string;
        device_id: string;
        key_version: number;
        wrapped_app_key_b64u: string;
      }> = [];

      for (const dev of adminDevices) {
        const wrapped_app_key_b64u = await this.wrapLiveAppKeyV2ForDevice({
          rawKeyToWrap: genesisKeyBytes,
          dev,
          keyVersion: 1,
          keyring,
          userPsks,
        });
        envelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: 1,
          wrapped_app_key_b64u,
        });
      }

      for (const batch of chunkArray(envelopes, ADMIN_ENVELOPE_BATCH_SIZE)) {
        const res = await this.fetchSignedAdminRequest('/api/v1/admin/envelopes/grant', {
          method: 'POST',
          bodyObj: { envelopes: batch },
        });
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;
        if (!res.ok || !data || !data.ok) {
          throw new Error(data?.error || 'Genesis-Schlüsselfreigabe (v1) fehlgeschlagen.');
        }
      }

      keyring.setMonotonicLiveAppKey(1, genesisKeyBytes.slice());
      await keyring.persistToHardwareStorage();

      return {
        bootstrapped: true,
        key_version: 1,
        grantedEnvelopesCount: envelopes.length,
        grantedDevicesCount: adminDevices.length,
      };
    } finally {
      genesisKeyBytes.fill(0);
    }
  }

  /**
   * 1-Click Key Grant for a specific member or all pending verified devices:
   * Verifies TP_ENC_BIND + TOFU pins, wraps all historical & current Live-App-Key versions
   * as 0x02 X25519+device_psk envelopes (`keySlot = String(kv)`), and posts to POST /api/v1/admin/envelopes/grant.
   */
  public async grantLiveAppKeysToVerifiedDevices(
    filterUserHash?: string,
    userPsks?: Map<string, Uint8Array | string> | Record<string, Uint8Array | string>
  ): Promise<{
    ok: boolean;
    grantedEnvelopesCount: number;
    grantedDevicesCount: number;
  }> {
    const keyring = this.getKeyring();
    if (keyring.getAllLiveAppKeysMap().size === 0) {
      await this.ensureGenesisLiveAppKeyV1(userPsks);
    }
    const allLiveKeys = keyring.getAllLiveAppKeysMap();
    if (allLiveKeys.size === 0) {
      throw new Error('Keine Live-App-Keys im lokalen Admin-Keyring vorhanden.');
    }

    const report = await this.fetchAndVerifyDevicesDirectory();
    if (report.invalidSignatures.length > 0 || report.tofuMismatches.length > 0) {
      throw new Error(
        `Sicherheitsstopp: ${report.invalidSignatures.length} ungültige Gerätesignaturen und ${report.tofuMismatches.length} TOFU-Konflikte erkannt!`
      );
    }

    const targetDevices = report.verifiedDevices.filter((d) =>
      filterUserHash ? d.user_hash === filterUserHash : !d.has_current_key_envelope
    );

    if (targetDevices.length === 0) {
      return { ok: true, grantedEnvelopesCount: 0, grantedDevicesCount: 0 };
    }

    const envelopes: Array<{
      user_hash: string;
      device_id: string;
      key_version: number;
      wrapped_app_key_b64u: string;
    }> = [];

    for (const dev of targetDevices) {
      for (const [kv, keyBytes] of allLiveKeys.entries()) {
        const wrapped_app_key_b64u = await this.wrapLiveAppKeyV2ForDevice({
          rawKeyToWrap: keyBytes,
          dev,
          keyVersion: kv,
          keyring,
          userPsks,
        });
        envelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: kv,
          wrapped_app_key_b64u,
        });
      }
    }

    for (const batch of chunkArray(envelopes, ADMIN_ENVELOPE_BATCH_SIZE)) {
      const res = await this.fetchSignedAdminRequest('/api/v1/admin/envelopes/grant', {
        method: 'POST',
        bodyObj: { envelopes: batch },
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!res.ok || !data || !data.ok) {
        throw new Error(data?.error || 'Schlüsselfreigabe fehlgeschlagen.');
      }
    }

    return {
      ok: true,
      grantedEnvelopesCount: envelopes.length,
      grantedDevicesCount: targetDevices.length,
    };
  }

  // --------------------------------------------------------------------------
  // 6. Two-Phase Key Rotation (staged -> 0x02 X25519+device_psk envelopes per active device -> commit)
  // --------------------------------------------------------------------------

  public async executeTwoPhaseKeyRotation(
    userPsks?: Map<string, Uint8Array | string> | Record<string, Uint8Array | string>
  ): Promise<{
    ok: boolean;
    new_key_version: number;
    devices_wrapped: number;
  }> {
    const keyring = this.getKeyring();
    const report = await this.fetchAndVerifyDevicesDirectory();

    if (report.invalidSignatures.length > 0 || report.tofuMismatches.length > 0) {
      throw new Error(
        `Key-Rotation abgebrochen: ${report.invalidSignatures.length} ungültige TP_ENC_BIND-Signaturen / ${report.tofuMismatches.length} TOFU-Pin-Abweichungen!`
      );
    }

    const nextKeyVersion = Math.max(report.current_key_version, keyring.getHighestSeenKeyVersion()) + 1;
    const newLiveAppKeyBytes = randomBytes(32);

    try {
      const stagedEnvelopes: Array<{
        user_hash: string;
        device_id: string;
        key_version: number;
        status: 'staged';
        wrapped_app_key_b64u: string;
      }> = [];

      for (const dev of report.verifiedDevices) {
        const wrapped_app_key_b64u = await this.wrapLiveAppKeyV2ForDevice({
          rawKeyToWrap: newLiveAppKeyBytes,
          dev,
          keyVersion: nextKeyVersion,
          keyring,
          userPsks,
        });
        stagedEnvelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: nextKeyVersion,
          status: 'staged',
          wrapped_app_key_b64u,
        });
      }

      if (stagedEnvelopes.length === 0) {
        throw new Error('Key-Rotation abgebrochen: Keine verifizierten aktiven Geräte für Phase 1 (Staging) vorhanden.');
      }

      // Phase 1: Stage envelopes in paginated batches (max 25–40 items/call per CONTRACT.md §1.1 #5 & §5.3 #7)
      const stageBatches = chunkArray(stagedEnvelopes, ADMIN_ENVELOPE_BATCH_SIZE);
      for (let batchIdx = 0; batchIdx < stageBatches.length; batchIdx++) {
        const batch = stageBatches[batchIdx];
        const stageRes = await this.fetchSignedAdminRequest('/api/v1/admin/key-rotation', {
          method: 'POST',
          bodyObj: {
            phase: 'stage',
            action: 'stage',
            target_key_version: nextKeyVersion,
            key_version: nextKeyVersion,
            batch_index: batchIdx,
            batch_total: stageBatches.length,
            envelopes: batch,
          },
        });
        const stageData = (await stageRes.json().catch(() => null)) as {
          ok?: boolean;
          error?: string;
        } | null;

        if (!stageRes.ok || !stageData || !stageData.ok) {
          throw new Error(
            stageData?.error ||
              `Phase 1 (Staging Batch ${batchIdx + 1}/${stageBatches.length}) der Key-Rotation fehlgeschlagen.`
          );
        }
      }

      // Phase 2: Commit rotation atomically (promotes staged -> active and bumps current_key_version)
      // Persist nextKeyVersion locally ONLY after Phase 2 commit succeeds; persisting earlier would
      // bump highest_seen_key_version before the server advances and trigger KeyVersionRollbackError on failure.
      const commitRes = await this.fetchSignedAdminRequest('/api/v1/admin/key-rotation', {
        method: 'POST',
        bodyObj: {
          phase: 'commit',
          action: 'commit',
          target_key_version: nextKeyVersion,
          key_version: nextKeyVersion,
        },
      });
      const commitData = (await commitRes.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        current_key_version?: number;
      } | null;

      if (!commitRes.ok || !commitData || !commitData.ok) {
        throw new Error(commitData?.error || 'Phase 2 (Commit) der Key-Rotation fehlgeschlagen.');
      }

      keyring.setMonotonicLiveAppKey(nextKeyVersion, newLiveAppKeyBytes.slice());
      await keyring.persistToHardwareStorage();

      return {
        ok: true,
        new_key_version: Number(commitData.current_key_version || nextKeyVersion),
        devices_wrapped: stagedEnvelopes.length,
      };
    } finally {
      newLiveAppKeyBytes.fill(0);
    }
  }
}

// ============================================================================
// V1.5 Hydra Failover Anchor (CONTRACT.md §7.1 — Encrypt-then-Sign TP1., <= 500 chars)
// ============================================================================

export const HYDRA_DESCRIPTION_PREFIX = 'Private Utility Bot • Ref: ';
export const HYDRA_DESCRIPTION_MAX_CHARS = 500;
const TP1_REGEX = /TP1\.(\d+)\.([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{86})/;

export interface HydraFailoverPayload {
  seq: number;
  o: string[];
  ts: number;
}

export interface BuiltHydraFailoverAnchor {
  keyVersion: number;
  seq: number;
  origins: string[];
  ts: number;
  token: string;
  fullDescription: string;
}

function validateSafeHttpsOrigin(raw: string): string {
  const clean = String(raw || '').trim().replace(/\/+$/, '');
  let parsed: URL;
  try {
    parsed = new URL(clean);
  } catch {
    throw new Error(`INVALID_HYDRA_ORIGIN: ${raw}`);
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
    throw new Error(`HYDRA_ORIGIN_MUST_BE_HTTPS: ${raw}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.localhost') ||
    /^(127\.|10\.|192\.168\.|169\.254\.|0\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  ) {
    throw new Error(`HYDRA_ORIGIN_PRIVATE_FORBIDDEN: ${raw}`);
  }
  return parsed.origin;
}

export async function buildHydraFailoverAnchorTp1(params: {
  keyVersion: number;
  seq: number;
  origins: string[];
  liveAppKey32: Uint8Array;
  adminPrivKey32: Uint8Array;
  tsSec?: number;
}): Promise<BuiltHydraFailoverAnchor> {
  const kv = Math.floor(params.keyVersion);
  const seq = Math.floor(params.seq);
  if (!Number.isInteger(kv) || kv <= 0) throw new Error('INVALID_KEY_VERSION');
  if (!Number.isInteger(seq) || seq <= 0) throw new Error('INVALID_FAILOVER_SEQ');
  assertRawKeyBytes32(params.liveAppKey32, 'liveAppKey32');
  assertRawKeyBytes32(params.adminPrivKey32, 'adminPrivKey32');

  const origins = Array.from(new Set((params.origins || []).map(validateSafeHttpsOrigin)));
  if (origins.length === 0) throw new Error('HYDRA_ORIGINS_EMPTY');

  const ts = Number.isInteger(params.tsSec) && (params.tsSec as number) > 0
    ? (params.tsSec as number)
    : Math.floor(Date.now() / 1000);
  const infoStr = `v1.5|failover|${kv}`;
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const aesKeyBytes = await hkdfSha256Bytes(params.liveAppKey32, salt, utf8ToBytes(infoStr), 32);

  let plainBytes: Uint8Array | null = null;
  try {
    const aesKey = await withExactSecretBuffer(aesKeyBytes, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, ['encrypt'])
    );
    plainBytes = utf8ToBytes(JSON.stringify({ seq, o: origins, ts }));
    const ctBuf = new Uint8Array(
      await withExactSecretBuffer(plainBytes, (plainBuf) =>
        crypto.subtle.encrypt(
          {
            name: 'AES-GCM',
            iv: toExactArrayBuffer(iv),
            additionalData: toExactArrayBuffer(utf8ToBytes(infoStr)),
          },
          aesKey,
          plainBuf
        )
      )
    );

    const packed = new Uint8Array(16 + 12 + ctBuf.byteLength);
    packed.set(salt, 0);
    packed.set(iv, 16);
    packed.set(ctBuf, 28);
    const payloadB64u = bytesToBase64Url(packed);

    // Encrypt-then-Sign: sign "TP1.<kv>.<payload_b64u>" with Admin Ed25519 private key
    const signingInput = `TP1.${kv}.${payloadB64u}`;
    const sigBytes = ed25519.sign(utf8ToBytes(signingInput), params.adminPrivKey32);
    const sigB64u = bytesToBase64Url(sigBytes);
    const token = `${signingInput}.${sigB64u}`;
    const fullDescription = `${HYDRA_DESCRIPTION_PREFIX}${token}`;
    if (fullDescription.length > HYDRA_DESCRIPTION_MAX_CHARS) {
      throw new Error(
        `HYDRA_DESCRIPTION_TOO_LONG: ${fullDescription.length} > ${HYDRA_DESCRIPTION_MAX_CHARS} chars (reduce origins count)`
      );
    }

    return { keyVersion: kv, seq, origins, ts, token, fullDescription };
  } finally {
    if (plainBytes) plainBytes.fill(0);
    aesKeyBytes.fill(0);
  }
}

export async function verifyAndDecryptHydraFailoverAnchorTp1(params: {
  descriptionText: string;
  adminPubKeyB64u: string;
  getLiveAppKeyByVersion: (keyVersion: number) => Uint8Array | null;
  lastSeenSeq?: number;
}): Promise<{ keyVersion: number; seq: number; origins: string[]; ts: number }> {
  const match = TP1_REGEX.exec(String(params.descriptionText || ''));
  if (!match) throw new Error('HYDRA_TP1_ANCHOR_NOT_FOUND');

  const kv = Number(match[1]);
  const payloadB64u = match[2];
  const sigB64u = match[3];
  if (!Number.isInteger(kv) || kv <= 0) throw new Error('INVALID_KEY_VERSION');

  // STRICT Verify-before-Decrypt: verify Ed25519 signature BEFORE touching AES-GCM!
  const signingInput = `TP1.${kv}.${payloadB64u}`;
  const sigValid = verifyEd25519Strict(
    base64UrlToBytes(params.adminPubKeyB64u),
    utf8ToBytes(signingInput),
    base64UrlToBytes(sigB64u)
  );
  if (!sigValid) {
    throw new Error('HYDRA_TP1_SIGNATURE_INVALID');
  }

  const liveAppKey = params.getLiveAppKeyByVersion(kv);
  if (!liveAppKey) throw new Error(`HYDRA_LIVE_APP_KEY_MISSING:v${kv}`);
  assertRawKeyBytes32(liveAppKey, 'liveAppKey');

  const packed = base64UrlToBytes(payloadB64u);
  if (packed.byteLength < 16 + 12 + 16 + 2) {
    throw new Error('HYDRA_TP1_PAYLOAD_TOO_SHORT');
  }
  const salt = packed.slice(0, 16);
  const iv = packed.slice(16, 28);
  const ct = packed.slice(28);
  const infoStr = `v1.5|failover|${kv}`;
  const aesKeyBytes = await hkdfSha256Bytes(liveAppKey, salt, utf8ToBytes(infoStr), 32);

  let plainBuf: Uint8Array | null = null;
  try {
    const aesKey = await withExactSecretBuffer(aesKeyBytes, (keyBuf) =>
      crypto.subtle.importKey('raw', keyBuf, { name: 'AES-GCM' }, false, ['decrypt'])
    );
    plainBuf = new Uint8Array(
      await crypto.subtle.decrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(iv),
          additionalData: toExactArrayBuffer(utf8ToBytes(infoStr)),
        },
        aesKey,
        toExactArrayBuffer(ct)
      )
    );
    const parsed = JSON.parse(bytesToUtf8(plainBuf)) as Partial<HydraFailoverPayload>;

    const seq = Number(parsed.seq ?? 0);
    const ts = Number(parsed.ts ?? 0);
    if (!Number.isInteger(seq) || seq <= 0) throw new Error('HYDRA_TP1_INVALID_SEQ');
    if (typeof params.lastSeenSeq === 'number' && seq <= params.lastSeenSeq) {
      throw new Error(`HYDRA_TP1_ROLLBACK_REJECTED: seq=${seq} <= lastSeenSeq=${params.lastSeenSeq}`);
    }
    if (!Array.isArray(parsed.o) || parsed.o.length === 0) {
      throw new Error('HYDRA_TP1_INVALID_ORIGINS');
    }
    const origins = Array.from(new Set(parsed.o.map((x) => validateSafeHttpsOrigin(String(x)))));
    return { keyVersion: kv, seq, origins, ts };
  } finally {
    if (plainBuf) plainBuf.fill(0);
    aesKeyBytes.fill(0);
  }
}

export const TelePortAdmin = new TelePortAdminClient();

declare global {
  interface Window {
    TelePortAdmin: TelePortAdminClient;
    __TMA_ADMIN_V1_LOADED__?: boolean;
    __TP_WORKER_API_ORIGIN__?: string;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortAdmin = TelePortAdmin;
  window.__TMA_ADMIN_V1_LOADED__ = true;
}

export default TelePortAdmin;
