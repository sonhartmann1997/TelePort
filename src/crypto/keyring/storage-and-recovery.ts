import {
  ADMIN_PBKDF2_ITERATIONS,
  BUCKET_SIZE_CATALOG,
  ENVELOPE_VERSION_V2,
  TELEPORT_ENVELOPE_VERSION,
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  hkdfSha256Bytes,
  randomBytes,
  timingSafeEqualBytes,
  toExactArrayBuffer,
  utf8ToBytes,
} from '../teleport-crypto';
import {
  KEYRING_IDB_STORE,
  VAULT_IDB_NAME,
  extractWrappedTpr1Payload,
  isAllZeroBytes,
  type DevicePlatform,
  type TeleportRecoveryPayload,
} from './types-and-parsers';

interface TelegramStorageCallback {
  (err: Error | string | null, value?: string | null): void;
}

interface TelegramRestoreCallback {
  (err: Error | string | null, restored?: boolean): void;
}

interface TelegramWebAppSecureStorage {
  setItem(key: string, value: string, callback?: (err: Error | string | null, stored?: boolean) => void): void;
  getItem(key: string, callback: TelegramStorageCallback): void;
  restoreItem?(key: string, callback: TelegramRestoreCallback): void;
  removeItem(key: string, callback?: (err: Error | string | null, removed?: boolean) => void): void;
  clear?(callback?: (err: Error | string | null) => void): void;
}

interface TelegramWebAppDeviceStorage {
  setItem(key: string, value: string, callback?: (err: Error | string | null, stored?: boolean) => void): void;
  getItem(key: string, callback: TelegramStorageCallback): void;
  removeItem(key: string, callback?: (err: Error | string | null, removed?: boolean) => void): void;
  clear?(callback?: (err: Error | string | null) => void): void;
}

interface TelegramWebAppCloudStorage {
  setItem(key: string, value: string, callback?: (err: Error | string | null, stored?: boolean) => void): void;
  getItem(key: string, callback: TelegramStorageCallback): void;
  removeItem(key: string, callback?: (err: Error | string | null, removed?: boolean) => void): void;
}

interface TelegramWebAppGlobal {
  initData?: string;
  version?: string;
  platform?: string;
  isVersionAtLeast?: (version: string) => boolean;
  SecureStorage?: TelegramWebAppSecureStorage;
  DeviceStorage?: TelegramWebAppDeviceStorage;
  CloudStorage?: TelegramWebAppCloudStorage;
  showScanQrPopup?: (params: { text?: string }, callback?: (text: string) => boolean | void) => void;
  closeScanQrPopup?: () => void;
}

export function getTelegramWebApp(): TelegramWebAppGlobal | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { Telegram?: { WebApp?: TelegramWebAppGlobal } };
  return w.Telegram?.WebApp ?? null;
}

export function isBotApi90SecureStorageAvailable(): boolean {
  const tg = getTelegramWebApp();
  if (!tg || !tg.SecureStorage) return false;
  if (typeof tg.isVersionAtLeast === 'function') {
    try {
      return Boolean(tg.isVersionAtLeast('9.0'));
    } catch (_err) {
      return false;
    }
  }
  return false;
}

export function isBotApi90DeviceStorageAvailable(): boolean {
  const tg = getTelegramWebApp();
  if (!tg || !tg.DeviceStorage) return false;
  if (typeof tg.isVersionAtLeast === 'function') {
    try {
      return Boolean(tg.isVersionAtLeast('9.0'));
    } catch (_err) {
      return false;
    }
  }
  return false;
}

// ============================================================================
// 1. Hardware-backed Storage Adapters (SecureStorage + DeviceStorage + IDB)
// ============================================================================

let idbPromise: Promise<IDBDatabase | null> | null = null;

function openKeyringIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (idbPromise) return idbPromise;
  idbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(VAULT_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(KEYRING_IDB_STORE)) {
          db.createObjectStore(KEYRING_IDB_STORE);
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onclose = () => {
          idbPromise = null;
        };
        db.onversionchange = () => {
          try {
            db.close();
          } catch (_e) {}
          idbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        if (isQuotaExceededStorageError(req.error)) {
          emitStorageQuotaExceededEvent('keyring_idb_open', req.error);
        }
        idbPromise = null;
        resolve(null);
      };
      req.onblocked = () => {
        idbPromise = null;
        resolve(null);
      };
    } catch (err) {
      if (isQuotaExceededStorageError(err)) {
        emitStorageQuotaExceededEvent('keyring_idb_open_catch', err);
      }
      idbPromise = null;
      resolve(null);
    }
  });
  return idbPromise;
}

async function idbGet(key: string): Promise<string | null> {
  const db = await openKeyringIdb();
  if (!db) {
    return null;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(KEYRING_IDB_STORE, 'readonly');
      const store = tx.objectStore(KEYRING_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        resolve(val);
      };
      req.onerror = () => resolve(null);
    } catch (_err) {
      resolve(null);
    }
  });
}

let _lastStorageQuotaEventAt = 0;

export function isQuotaExceededStorageError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const e = err as { name?: unknown; code?: unknown; message?: unknown };
  const name = String(e.name || '');
  const code = Number(e.code || 0);
  const msg = String(e.message || '');
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    code === 22 ||
    code === 1014 ||
    /quota|storage.*full|private.*brows/i.test(msg)
  );
}

export function emitKeyringWindowEvent(eventName: string, detail: Record<string, unknown>): void {
  if (typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent(eventName, { detail }));
  } catch (_e) {}
}

export function emitStorageQuotaExceededEvent(source: string, err?: unknown): void {
  const now = Date.now();
  if (now - _lastStorageQuotaEventAt < 5000) return;
  _lastStorageQuotaEventAt = now;
  emitKeyringWindowEvent('tp:v1-storage-quota-exceeded', {
    source,
    name: err && typeof err === 'object' ? String((err as { name?: unknown }).name || 'QuotaExceededError') : 'QuotaExceededError',
    timestamp: now,
  });
}

async function idbSet(key: string, value: string): Promise<void> {
  const db = await openKeyringIdb();
  if (!db) {
    // Plaintext localStorage key fallbacks are strictly forbidden (CONTRACT.md §6.2)
    return;
  }
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(KEYRING_IDB_STORE, 'readwrite');
      const store = tx.objectStore(KEYRING_IDB_STORE);
      const req = store.put(value, key);
      req.onerror = () => {
        if (isQuotaExceededStorageError(req.error || tx.error)) {
          emitStorageQuotaExceededEvent('keyring_idb_put', req.error || tx.error);
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => {
        if (isQuotaExceededStorageError(tx.error)) {
          emitStorageQuotaExceededEvent('keyring_idb', tx.error);
        }
        resolve();
      };
      tx.onabort = () => {
        if (isQuotaExceededStorageError(tx.error)) {
          emitStorageQuotaExceededEvent('keyring_idb_abort', tx.error);
        }
        resolve();
      };
    } catch (err) {
      if (isQuotaExceededStorageError(err)) {
        emitStorageQuotaExceededEvent('keyring_idb_catch', err);
      }
      resolve();
    }
  });
}

async function idbRemove(key: string): Promise<void> {
  const db = await openKeyringIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(KEYRING_IDB_STORE, 'readwrite');
      const store = tx.objectStore(KEYRING_IDB_STORE);
      store.delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch (_err) {
      resolve();
    }
  });
}

export async function secureStorageGet(key: string): Promise<string | null> {
  if (isBotApi90SecureStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    const ss = tg.SecureStorage!;
    const val = await new Promise<string | null>((resolve) => {
      try {
        ss.getItem(key, (err, res) => {
          if (err || !res) resolve(null);
          else resolve(String(res));
        });
      } catch (_e) {
        resolve(null);
      }
    });
    if (val) return val;
    if (typeof ss.restoreItem === 'function') {
      const restored = await new Promise<boolean>((resolve) => {
        try {
          ss.restoreItem!(key, (err, ok) => resolve(!err && Boolean(ok)));
        } catch (_e) {
          resolve(false);
        }
      });
      if (restored) {
        const afterRestore = await new Promise<string | null>((resolve) => {
          try {
            ss.getItem(key, (err, res) => resolve(err || !res ? null : String(res)));
          } catch (_e) {
            resolve(null);
          }
        });
        if (afterRestore) return afterRestore;
      }
    }
  }
  return idbGet(`sec_${key}`);
}

export async function secureStorageSet(key: string, value: string): Promise<void> {
  if (isBotApi90SecureStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    const storedSecurely = await new Promise<boolean>((resolve) => {
      try {
        tg.SecureStorage!.setItem(key, value, (err) => resolve(!err));
      } catch (_e) {
        resolve(false);
      }
    });
    if (storedSecurely) {
      // Do not keep plaintext copies in IndexedDB/localStorage when hardware-backed SecureStorage succeeded
      await idbRemove(`sec_${key}`);
      return;
    }
  }
  await idbSet(`sec_${key}`, value);
}

export async function secureStorageRemove(key: string): Promise<void> {
  await idbRemove(`sec_${key}`);
  if (isBotApi90SecureStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(done, 400);
      try {
        tg.SecureStorage!.removeItem(key, () => {
          clearTimeout(timer);
          done();
        });
      } catch (_e) {
        clearTimeout(timer);
        done();
      }
    });
  }
}

export async function deviceStorageGet(key: string): Promise<string | null> {
  if (isBotApi90DeviceStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    const val = await new Promise<string | null>((resolve) => {
      try {
        tg.DeviceStorage!.getItem(key, (err, res) => resolve(err || !res ? null : String(res)));
      } catch (_e) {
        resolve(null);
      }
    });
    if (val) return val;
  }
  return idbGet(`dev_${key}`);
}

export async function deviceStorageSet(key: string, value: string): Promise<void> {
  await idbSet(`dev_${key}`, value);
  if (isBotApi90DeviceStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    await new Promise<void>((resolve) => {
      try {
        tg.DeviceStorage!.setItem(key, value, () => resolve());
      } catch (_e) {
        resolve();
      }
    });
  }
}

export async function deviceStorageRemove(key: string): Promise<void> {
  await idbRemove(`dev_${key}`);
  if (isBotApi90DeviceStorageAvailable()) {
    const tg = getTelegramWebApp()!;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(done, 400);
      try {
        tg.DeviceStorage!.removeItem(key, () => {
          clearTimeout(timer);
          done();
        });
      } catch (_e) {
        clearTimeout(timer);
        done();
      }
    });
  }
}

export async function closeKeyringIdb(): Promise<void> {
  if (!idbPromise) return;
  const pending = idbPromise;
  idbPromise = null;
  try {
    const db = await pending;
    if (db) {
      try {
        db.close();
      } catch (_e) {}
    }
  } catch (_e) {}
}

// ============================================================================
// 2. Passphrase / Recovery-Code PBKDF2 Encryption (CloudStorage & Backup)
// ============================================================================

const RECOVERY_WRAP_AAD = utf8ToBytes('tp-v1-recovery-backup-pbkdf2-sha256-v1');
const RECOVERY_WRAP_V2_AAD = utf8ToBytes('tp-v2-recovery-backup-pbkdf2-sha256-v2');
const RECOVERY_BUCKET_SIZE = BUCKET_SIZE_CATALOG; // 1024 B (CONTRACT §4.2, fits comfortably under 4096-char Telegram CloudStorage limit)
export const TELEGRAM_CLOUD_STORAGE_MAX_LEN = 4096;
export const CONTRACT_ID_REGEX = /^[a-zA-Z0-9_-]{1,64}$/;

export function normalizeSafeRecoveryOrigin(rawOrigin: unknown): string | null {
  if (typeof rawOrigin !== 'string') return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed.length > 256) return null;
  try {
    const u = new URL(trimmed);
    const isHttps = u.protocol === 'https:';
    const isLoopbackHttp =
      u.protocol === 'http:' && (u.hostname === '127.0.0.1' || u.hostname === 'localhost');
    if (!isHttps && !isLoopbackHttp) return null;
    return u.origin;
  } catch {
    return null;
  }
}

function padRecoveryPlaintext(rawBytes: Uint8Array, bucketSize = RECOVERY_BUCKET_SIZE): Uint8Array {
  const minTotal = 4 + rawBytes.byteLength;
  const paddedLen = Math.max(bucketSize, Math.ceil(minTotal / bucketSize) * bucketSize);
  const out = new Uint8Array(paddedLen);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint32(0, rawBytes.byteLength, false);
  out.set(rawBytes, 4);
  return out;
}

function unpadRecoveryPlaintext(
  paddedBytes: Uint8Array,
  bucketSize = RECOVERY_BUCKET_SIZE
): Uint8Array {
  if (paddedBytes.byteLength < bucketSize || paddedBytes.byteLength % bucketSize !== 0) {
    throw new Error('Ungültiges Recovery-Backup-Padding.');
  }
  const view = new DataView(paddedBytes.buffer, paddedBytes.byteOffset, paddedBytes.byteLength);
  const rawLen = view.getUint32(0, false);
  if (4 + rawLen > paddedBytes.byteLength) {
    throw new Error('Ungültige Recovery-Backup-Nutzdatenlänge.');
  }
  let padOr = 0;
  for (let i = 4 + rawLen; i < paddedBytes.byteLength; i++) {
    padOr |= paddedBytes[i];
  }
  if (padOr !== 0) {
    throw new Error('Ungültige Padding-Bytes im Recovery-Backup.');
  }
  return paddedBytes.slice(4, 4 + rawLen);
}

async function withExactSecretBuffer<T>(
  secretBytes: Uint8Array,
  fn: (buf: ArrayBuffer) => Promise<T>
): Promise<T> {
  const buf = toExactArrayBuffer(secretBytes);
  try {
    return await fn(buf);
  } finally {
    new Uint8Array(buf).fill(0);
  }
}

async function deriveRecoveryAesGcmKey(
  passphrase: string,
  salt: Uint8Array,
  usages: KeyUsage[],
  iterations = ADMIN_PBKDF2_ITERATIONS,
  minLength = 10
): Promise<CryptoKey> {
  const clean = String(passphrase || '').trim();
  if (clean.length < minLength) {
    throw new Error(`Recovery-Passwort/Code muss mindestens ${minLength} Zeichen lang sein.`);
  }
  let passBytes: Uint8Array | null = null;
  try {
    passBytes = utf8ToBytes(clean);
    const baseKey = await withExactSecretBuffer(passBytes, (passBuf) =>
      crypto.subtle.importKey('raw', passBuf, 'PBKDF2', false, ['deriveKey'])
    );
    return await crypto.subtle.deriveKey(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: toExactArrayBuffer(salt),
        iterations,
      },
      baseKey,
      { name: 'AES-GCM', length: 256 },
      false,
      usages
    );
  } finally {
    passBytes?.fill(0);
  }
}

async function deriveRecoveryV2KeyAndCommitment(
  passphrase: string,
  salt: Uint8Array,
  usages: KeyUsage[],
  iterations = ADMIN_PBKDF2_ITERATIONS,
  minLength = 10
): Promise<{ aesKey: CryptoKey; kcommit: Uint8Array }> {
  const clean = String(passphrase || '').trim();
  if (clean.length < minLength) {
    throw new Error(`Recovery-Passwort/Code muss mindestens ${minLength} Zeichen lang sein.`);
  }
  let passBytes: Uint8Array | null = null;
  let pbkdf2Master: Uint8Array | null = null;
  let okm: Uint8Array | null = null;
  try {
    passBytes = utf8ToBytes(clean);
    const baseKey = await withExactSecretBuffer(passBytes, (passBuf) =>
      crypto.subtle.importKey('raw', passBuf, 'PBKDF2', false, ['deriveBits'])
    );
    const masterBits = await crypto.subtle.deriveBits(
      {
        name: 'PBKDF2',
        hash: 'SHA-256',
        salt: toExactArrayBuffer(salt),
        iterations,
      },
      baseKey,
      256
    );
    pbkdf2Master = new Uint8Array(masterBits);
    okm = await hkdfSha256Bytes(pbkdf2Master, salt, RECOVERY_WRAP_V2_AAD, 48);
    const subkey = okm.subarray(0, 32);
    const kcommit = okm.slice(32, 48);
    const aesKey = await withExactSecretBuffer(subkey, (subkeyBuf) =>
      crypto.subtle.importKey('raw', subkeyBuf, { name: 'AES-GCM' }, false, usages)
    );
    return { aesKey, kcommit };
  } finally {
    passBytes?.fill(0);
    pbkdf2Master?.fill(0);
    okm?.fill(0);
  }
}

export async function encryptRecoveryBundleWithPassphrase(
  payload: TeleportRecoveryPayload,
  passphrase: string
): Promise<string> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  let kcommit: Uint8Array | null = null;
  let rawPlainBytes: Uint8Array | null = null;
  let plainBytes: Uint8Array | null = null;
  try {
    const derived = await deriveRecoveryV2KeyAndCommitment(
      passphrase,
      salt,
      ['encrypt'],
      ADMIN_PBKDF2_ITERATIONS,
      10
    );
    kcommit = derived.kcommit;
    rawPlainBytes = utf8ToBytes(JSON.stringify(payload));
    plainBytes = padRecoveryPlaintext(rawPlainBytes, RECOVERY_BUCKET_SIZE);
    const cipherBuf = await withExactSecretBuffer(plainBytes, (plainBuf) =>
      crypto.subtle.encrypt(
        {
          name: 'AES-GCM',
          iv: toExactArrayBuffer(iv),
          additionalData: toExactArrayBuffer(RECOVERY_WRAP_V2_AAD),
          tagLength: 128,
        },
        derived.aesKey,
        plainBuf
      )
    );
    const cipherBytes = new Uint8Array(cipherBuf);
    const env = new Uint8Array(1 + 16 + 12 + 16 + cipherBytes.byteLength);
    env[0] = ENVELOPE_VERSION_V2;
    env.set(salt, 1);
    env.set(iv, 17);
    env.set(kcommit, 29);
    env.set(cipherBytes, 45);
    return 'TPR1-' + bytesToBase64Url(env);
  } finally {
    rawPlainBytes?.fill(0);
    plainBytes?.fill(0);
    kcommit?.fill(0);
  }
}

export async function decryptRecoveryBundleWithPassphrase(
  recoveryCode: string,
  passphrase: string
): Promise<TeleportRecoveryPayload> {
  const trimmedInput = String(recoveryCode || '').trim();
  const extracted = extractWrappedTpr1Payload(trimmedInput);
  const raw = extracted || trimmedInput.replace(/^TPR1-/i, '').replace(/\s+/g, '');
  if (!raw || !/^[A-Za-z0-9_-]+={0,2}$/.test(raw)) {
    throw new Error('Ungültiges Recovery-Code-Format (erwartet TPR1-Base64URL).');
  }
  let env: Uint8Array;
  try {
    env = base64UrlToBytes(raw);
  } catch {
    throw new Error('Ungültiges Recovery-Code-Format (Base64URL-Dekodierung fehlgeschlagen).');
  }
  if (env.byteLength < 1 + 16 + 12 + 16) {
    throw new Error('Ungültiger Recovery-Code (zu kurz).');
  }
  const version = env[0];
  if (version === ENVELOPE_VERSION_V2) {
    if (env.byteLength < 1 + 16 + 12 + 16 + 16) {
      throw new Error('Ungültiger Recovery-Code (zu kurz).');
    }
    const salt = env.subarray(1, 17);
    const iv = env.subarray(17, 29);
    const envKcommit = env.subarray(29, 45);
    const cipherWithTag = env.subarray(45);
    let derivedKcommit: Uint8Array | null = null;
    let paddedBytes: Uint8Array | null = null;
    let unpaddedBytes: Uint8Array | null = null;
    try {
      const derived = await deriveRecoveryV2KeyAndCommitment(
        passphrase,
        salt,
        ['decrypt'],
        ADMIN_PBKDF2_ITERATIONS,
        10
      );
      derivedKcommit = derived.kcommit;
      if (!timingSafeEqualBytes(envKcommit, derivedKcommit)) {
        throw new Error('Backup-Passwort falsch oder Recovery-Code beschädigt.');
      }
      let plainBuf: ArrayBuffer;
      try {
        plainBuf = await crypto.subtle.decrypt(
          {
            name: 'AES-GCM',
            iv: toExactArrayBuffer(iv),
            additionalData: toExactArrayBuffer(RECOVERY_WRAP_V2_AAD),
            tagLength: 128,
          },
          derived.aesKey,
          toExactArrayBuffer(cipherWithTag)
        );
      } catch {
        throw new Error('Backup-Passwort falsch oder Recovery-Code beschädigt.');
      }
      paddedBytes = new Uint8Array(plainBuf);
      unpaddedBytes = unpadRecoveryPlaintext(paddedBytes, RECOVERY_BUCKET_SIZE);
      const parsed = JSON.parse(bytesToUtf8(unpaddedBytes)) as TeleportRecoveryPayload;
      if (!parsed || parsed.schema !== 'teleport-v1-recovery') {
        throw new Error('Ungültiges Recovery-Backup-Format.');
      }
      return parsed;
    } finally {
      derivedKcommit?.fill(0);
      paddedBytes?.fill(0);
      unpaddedBytes?.fill(0);
    }
  }
  if (version !== TELEPORT_ENVELOPE_VERSION) {
    throw new Error('Nicht unterstützte Recovery-Code-Version.');
  }
  const salt = env.subarray(1, 17);
  const iv = env.subarray(17, 29);
  const cipherWithTag = env.subarray(29);
  const aesKey = await deriveRecoveryAesGcmKey(passphrase, salt, ['decrypt'], ADMIN_PBKDF2_ITERATIONS, 6);
  let plainBuf: ArrayBuffer;
  try {
    plainBuf = await crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: toExactArrayBuffer(iv),
        additionalData: toExactArrayBuffer(RECOVERY_WRAP_AAD),
        tagLength: 128,
      },
      aesKey,
      toExactArrayBuffer(cipherWithTag)
    );
  } catch {
    throw new Error('Backup-Passwort falsch oder Recovery-Code beschädigt.');
  }
  const plainBytes = new Uint8Array(plainBuf);
  try {
    const parsed = JSON.parse(bytesToUtf8(plainBytes)) as TeleportRecoveryPayload;
    if (!parsed || parsed.schema !== 'teleport-v1-recovery') {
      throw new Error('Ungültiges Recovery-Backup-Format.');
    }
    return parsed;
  } finally {
    plainBytes.fill(0);
  }
}

// ============================================================================
// 3. German Error Messages & Helpers
// ============================================================================

export function translateDeviceErrorToGerman(errorCodeOrMessage: string): string {
  const code = String(errorCodeOrMessage || '').trim();
  const upper = code.toUpperCase();
  if (upper.includes('D1_DAILY_WRITE_LIMIT_EXCEEDED')) {
    return 'Tages-Schreiblimit der Datenbank (Cloudflare D1 Free Tier) erreicht. Der Zähler wird um 00:00 UTC (01:00 MEZ) automatisch zurückgesetzt – Lesezugriffe funktionieren weiter, Schreibvorgänge bitte später erneut versuchen.';
  }
  if (upper.includes('PROTECT_CONTENT_ENABLED')) {
    return 'Im Telegram-Speicherkanal ist „Inhalt schützen“ (protect_content) aktiviert. Bitte deaktiviere diese Option in den Kanaleinstellungen („Kanal verwalten → Kanaltyp“), damit der Bot Streams zustellen darf.';
  }
  if (upper.includes('BOT_MISSING_CHANNEL_ADMIN')) {
    return 'Dem Liefer-Bot fehlen Administrator-Rechte im Telegram-Speicherkanal. Bitte füge den Bot dort als Admin hinzu (ohne Recht zum Löschen von Nachrichten) und versuche es erneut.';
  }
  if (upper.includes('BOT_CHAT_NOT_STARTED')) {
    return 'Der TelePort-Bot-Chat wurde noch nicht gestartet. Bitte öffne den Bot in Telegram, tippe einmalig auf „Starten“ (/start) und versuche es erneut.';
  }
  if (
    upper.includes('MAX_ACTIVE_DEVICES_REACHED') ||
    upper.includes('MAX_DEVICES_REACHED') ||
    upper.includes('DEVICE_LIMIT')
  ) {
    return 'Maximale Geräteanzahl (4 Geräte) erreicht. Bitte entferne zuerst ein altes Gerät unter „Meine Geräte“.';
  }
  if (upper.includes('BOOTSTRAP_INVITE_KEY_REQUIRED')) {
    return 'Dein Konto ist freigeschaltet, benötigt für die Ersteinrichtung aber noch deinen ★ VIP-Zugangscode (Einladungslink, Clubkarte oder 6-stelligen Setup-Studio-Code).';
  }
  if (upper.includes('BOOTSTRAP_ALREADY_COMPLETED')) {
    return 'Auf deinem Konto ist bereits ein anderes vertrauenswürdiges Gerät registriert.';
  }
  if (upper.includes('DEVICE_ID_CONFLICT')) {
    return 'Diese Geräte-ID gehört bereits zu einem anderen Konto. Erzeuge einfach eine frische Geräte-Identität und starte den Schritt erneut.';
  }
  if (upper.includes('DEVICE_ID_ALREADY_REVOKED')) {
    return 'Diese Geräte-ID wurde bereits widerrufen. Bitte setze das Gerät zurück oder kopple ein neues Gerät.';
  }
  if (upper.includes('TARGET_ACCOUNT_ALREADY_INITIALIZED')) {
    return 'Dieses Telegram-Konto ist bereits auf einem anderen Gerät eingerichtet. Damit kein Schlüssel-Konflikt entsteht, wurden die Konten nicht zusammengeführt — bitte kopple dieses Gerät stattdessen per QR- oder 6-Ziffern-Code von deinem Hauptgerät.';
  }
  if (upper.includes('SHARED_PLACEHOLDER_ACCOUNT')) {
    return 'Dieses lokale Browser-Konto gehört zu einer geteilten Multi-Geräte-Clubkarte und kann nicht auf ein persönliches Telegram-Konto übertragen werden.';
  }
  if (upper.includes('ACCOUNT_RESTRICTED')) {
    return 'Dieses Telegram-Konto ist derzeit eingeschränkt (Quarantäne) und kann nicht mit dem lokalen Browser-Konto verknüpft werden.';
  }
  if (upper.includes('ACCOUNT_LINK_CONFLICT') || upper.includes('LINK_TELEGRAM_FAILED')) {
    return 'Das lokale Browser-Konto konnte nicht mit deinem Telegram-Konto zusammengeführt werden. Dein lokales Konto und deine Film-Schlüssel bleiben unverändert erhalten.';
  }
  if (upper.includes('USER_REVOKED_OR_INACTIVE') || upper === 'USER_REVOKED') {
    return 'Dieses Konto wurde vom Administrator gesperrt oder deaktiviert. Bitte melde dich beim Gastgeber.';
  }
  if (upper.includes('REVOCATION_LIMIT') || upper.includes('CHURN_LIMIT') || upper.includes('MAX_REVOCATIONS')) {
    return 'Gerätewechsel-Limit erreicht (maximal 2 Geräte-Entfernungen innerhalb von 30 Tagen).';
  }
  if (upper.includes('POW_ALREADY_USED')) {
    return 'Kopplungs-Anfrage wurde bereits verarbeitet (409). Bitte kurz warten und bei Bedarf einmalig neu starten.';
  }
  if (upper.includes('KEY_VERSION_STALE')) {
    return 'Schlüsselversion veraltet (409). Neuer Sicherheitsschlüssel wird automatisch geladen…';
  }
  if (upper.includes('VERSION_CONFLICT')) {
    return 'Versionskonflikt (409). Daten wurden auf einem anderen Gerät aktualisiert.';
  }
  if (upper.includes('PAIRING_EXPIRED') || upper.includes('EXPIRED')) {
    return 'Der Kopplungscode ist abgelaufen (120s). Bitte starte die Kopplung neu.';
  }
  if (upper.includes('INVITE_ADMIN_KEY_OUTDATED')) {
    return 'Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen.';
  }
  if (upper.includes('TOFU_ADMIN_KEY_MISMATCH')) {
    return 'TOFU-Sicherheitsalarm: Der lokal gespeicherte Admin-Schlüssel stimmt nicht mit dem aktuellen Server überein.';
  }
  if (upper.includes('ENC_BIND_INVALID') || upper.includes('SIGNATURE_INVALID')) {
    return 'Sicherheitswarnung: Die kryptografische Gerätesignatur (TP_ENC_BIND) ist ungültig!';
  }
  if (upper.includes('STORAGE_CHANNELS_EMPTY') || upper.includes('NO_ACTIVE_STORAGE_CHANNELS')) {
    return 'Es sind aktuell keine aktiven Speicherkanäle (storage_channels) konfiguriert. Bitte im Setup Studio mindestens einen Speicherkanal aktivieren.';
  }
  if (upper.includes('CHUNK_SOURCE_MISSING') || upper.includes('MESSAGE_NOT_FOUND')) {
    return 'Diese Stream-Datei wurde im Speicherkanal nicht gefunden. Bitte eine alternative Quelle wählen oder das Problem melden.';
  }
  if (upper.includes('RATE_LIMIT') || upper.includes('FLOOD_WAIT') || upper.includes('TOO_MANY_REQUESTS')) {
    return 'Zu viele Anfragen (429 FloodWait). Bitte warte kurz, bis der Countdown abgelaufen ist.';
  }
  if (upper === 'DEVICE_REVOKED') {
    return 'Dieses Gerät wurde abgemeldet. Bitte kopple es neu, um wieder auf deine Bibliothek zuzugreifen.';
  }
  if (upper.includes('DEVICE_OR_USER_REVOKED') || upper.includes('DEVICE_NOT_REGISTERED')) {
    return 'Dieses Gerät ist noch nicht für den Film-Schlüssel freigegeben. Verbinde es mit deinem Hauptgerät oder importiere deinen Film-Schlüssel lokal.';
  }
  if (upper.includes('USER_NOT_AUTHORIZED')) {
    return 'Dein Telegram-Konto ist für diese Mediathek noch nicht freigeschaltet. Bitte wende dich kurz an den Administrator.';
  }
  if (upper.includes('UNAUTHORIZED')) {
    return 'Anmeldung abgelaufen oder noch nicht abgeschlossen. Bitte melde dich kurz erneut an.';
  }
  if (upper.includes('SHADOW_QUARANTINE') || upper.includes('REVOKED') || upper.includes('FORBIDDEN')) {
    return 'Zugriff für dieses Konto oder Gerät ist aktuell nicht freigegeben.';
  }
  return code || 'Unbekannter Fehler bei der Geräte-Operation.';
}

const LEGACY_GENERIC_DEVICE_NAME_SET = new Set([
  '',
  'browser',
  'web client',
  'web-browser / pwa',
  'android app / pwa',
  'fire tv / smart tv',
  'primary device',
  'fernseher / gerät',
  'unknown',
]);

export function isGenericLegacyDeviceName(name: string | null | undefined): boolean {
  const clean = String(name || '').trim();
  if (!clean) return true;
  if (LEGACY_GENERIC_DEVICE_NAME_SET.has(clean.toLowerCase())) return true;
  if (/^Telegram\s*\([^)]+\)$/i.test(clean)) return true;
  return false;
}

function detectClientOsLabel(ua: string, tgPlat?: string): string {
  const platLower = String(tgPlat || '').trim().toLowerCase();
  if (platLower === 'android') return 'Android';
  if (platLower === 'ios') return 'iOS';
  if (platLower === 'macos') return 'macOS';
  if (platLower === 'linux') return 'Linux';
  if (platLower === 'windows' || platLower === 'win') return 'Windows';

  const navAny = typeof navigator !== 'undefined' ? (navigator as unknown as {
    userAgentData?: { platform?: string };
    platform?: string;
    maxTouchPoints?: number;
  }) : null;
  const uaDataPlat = String(navAny?.userAgentData?.platform || '').trim();
  const navPlat = String(navAny?.platform || '').trim();
  const touchPoints = Number(navAny?.maxTouchPoints || 0);

  if (/iPad|iPhone|iPod/i.test(ua) || (/Macintosh|MacIntel/i.test(ua + ' ' + navPlat) && touchPoints > 1)) {
    return 'iOS';
  }
  if (/Android/i.test(ua) || /^Android$/i.test(uaDataPlat)) return 'Android';
  if (/CrOS/i.test(ua) || /Chrome OS/i.test(uaDataPlat)) return 'ChromeOS';
  if (/Windows|Win32|Win64/i.test(ua + ' ' + uaDataPlat + ' ' + navPlat)) return 'Windows';
  if (/Macintosh|Mac OS X|macOS|MacIntel/i.test(ua + ' ' + uaDataPlat + ' ' + navPlat)) return 'macOS';
  if (/Linux|X11/i.test(ua + ' ' + uaDataPlat + ' ' + navPlat)) return 'Linux';

  if (platLower === 'tdesktop') return 'Desktop';
  if (platLower === 'weba' || platLower === 'webk' || platLower === 'web') return 'Web';
  return '';
}

function detectClientBrowserLabel(ua: string): string {
  if (/EdgA?\/|EdgiOS\//i.test(ua)) return 'Edge';
  if (/OPR\/|Opera/i.test(ua)) return 'Opera';
  if (/SamsungBrowser\//i.test(ua)) return 'Samsung Internet';
  if (/Vivaldi\//i.test(ua)) return 'Vivaldi';
  if (/Firefox\/|FxiOS\//i.test(ua)) return 'Firefox';
  const navAny = typeof navigator !== 'undefined' ? (navigator as unknown as { brave?: unknown }) : null;
  if (/Brave/i.test(ua) || Boolean(navAny?.brave)) return 'Brave';
  if (/Chrome\/|CriOS\//i.test(ua)) return 'Chrome';
  if (/Safari\//i.test(ua)) return 'Safari';
  return 'Browser';
}

export function detectClientPlatform(): { platform: DevicePlatform; deviceName: string } {
  if (typeof navigator === 'undefined') {
    return { platform: 'web', deviceName: 'Browser' };
  }
  const ua = navigator.userAgent || '';
  if (/AFT|FireTV/i.test(ua)) {
    return { platform: 'android_tv', deviceName: 'Fire TV' };
  }
  if (/Android TV|BRAVIA|MIBOX|SHIELD/i.test(ua)) {
    return { platform: 'android_tv', deviceName: 'Android TV' };
  }
  if (/Tizen/i.test(ua)) {
    return { platform: 'android_tv', deviceName: 'Samsung Smart TV' };
  }
  if (/Web0S|WebOS/i.test(ua)) {
    return { platform: 'android_tv', deviceName: 'LG Smart TV' };
  }
  if (/SmartTV/i.test(ua)) {
    return { platform: 'android_tv', deviceName: 'Smart TV' };
  }

  const hasNativeBridge = typeof window !== 'undefined' && Boolean((window as unknown as { TelePortNative?: unknown }).TelePortNative);
  if (hasNativeBridge) {
    return { platform: 'android_mobile', deviceName: 'TelePort App (Android)' };
  }

  const tgWebApp = getTelegramWebApp();
  const tgPlat = String(tgWebApp?.platform || '').trim();
  const isTelegramMiniApp = Boolean(tgWebApp?.initData) || Boolean(tgPlat && tgPlat !== 'unknown');
  if (isTelegramMiniApp) {
    const osLabel = detectClientOsLabel(ua, tgPlat);
    return {
      platform: 'web',
      deviceName: osLabel ? `Telegram Mini-App (${osLabel})` : 'Telegram Mini-App',
    };
  }

  if (/Android/i.test(ua) && /;\s*wv\)/i.test(ua)) {
    return { platform: 'android_mobile', deviceName: 'Android App' };
  }

  const browserLabel = detectClientBrowserLabel(ua);
  const osLabel = detectClientOsLabel(ua);
  const readableName = osLabel ? `${browserLabel} (${osLabel})` : browserLabel;
  return { platform: 'web', deviceName: readableName };
}

export function generateDeviceUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return 'dev_' + crypto.randomUUID().replace(/-/g, '');
  }
  return 'dev_' + bytesToBase64Url(randomBytes(16));
}

