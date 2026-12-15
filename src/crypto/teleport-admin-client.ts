import {
  ADMIN_PBKDF2_ITERATIONS,
  base64UrlToBytes,
  bytesToBase64Url,
  decryptAdminPrivateKeyWithPassphrase,
  deriveEd25519PublicKey,
  encryptAdminPrivateKeyWithPassphrase,
  generateEd25519Keypair,
  randomBytes,
  signCanonicalAdminRequest,
  verifyDeviceEncKeyBind,
  wrapKeyForDeviceX25519,
} from './teleport-crypto';
import type { TelePortClientKeyring } from './teleport-keyring';

export const ADMIN_IDB_NAME = 'teleport_v1_admin_db';
export const ADMIN_IDB_STORE = 'admin_kv';
export const ADMIN_ENCRYPTED_KEY_SLOT = 'admin_ed25519_encrypted_priv_v1';
export const ADMIN_TOFU_DIRECTORY_SLOT = 'admin_tofu_device_pins_v1';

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

function readAdminFallbackLocalStorage(key: string): string | null {
  try {
    return localStorage.getItem(`admin_idb_${key}`);
  } catch (_e) {
    return null;
  }
}

async function adminIdbGet(key: string): Promise<string | null> {
  const db = await openAdminIdb();
  if (!db) {
    return readAdminFallbackLocalStorage(key);
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readonly');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => {
        const val = typeof req.result === 'string' ? req.result : null;
        resolve(val ?? readAdminFallbackLocalStorage(key));
      };
      req.onerror = () => resolve(readAdminFallbackLocalStorage(key));
    } catch (_e) {
      resolve(readAdminFallbackLocalStorage(key));
    }
  });
}

async function adminIdbSet(key: string, value: string): Promise<void> {
  const db = await openAdminIdb();
  if (!db) {
    try {
      localStorage.setItem(`admin_idb_${key}`, value);
    } catch (_e) {}
    return;
  }
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(ADMIN_IDB_STORE, 'readwrite');
      const store = tx.objectStore(ADMIN_IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => {
        try {
          localStorage.removeItem(`admin_idb_${key}`);
        } catch (_e) {}
        resolve();
      };
      tx.onerror = () => {
        try {
          localStorage.setItem(`admin_idb_${key}`, value);
        } catch (_e) {}
        resolve();
      };
    } catch (_e) {
      try {
        localStorage.setItem(`admin_idb_${key}`, value);
      } catch (_lsErr) {}
      resolve();
    }
  });
}

async function adminIdbRemove(key: string): Promise<void> {
  const db = await openAdminIdb();
  try {
    localStorage.removeItem(`admin_idb_${key}`);
  } catch (_e) {}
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
// 2. TelePortAdminClient Class (Strictly Lazy-Loaded for Admin Role Only)
// ============================================================================

export class TelePortAdminClient {
  /**
   * Held ONLY in RAM after passphrase unlock; NEVER persisted in plaintext!
   */
  private unlockedAdminPrivKeyRam: Uint8Array | null = null;
  private unlockedAdminPubKeyB64u = '';

  private getKeyring(): TelePortClientKeyring {
    if (typeof window !== 'undefined' && window.TelePortKeyring) {
      return window.TelePortKeyring;
    }
    throw new Error('TelePortKeyring ist nicht initialisiert.');
  }

  public isAdminKeyUnlockedInRam(): boolean {
    return Boolean(this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam.byteLength === 32);
  }

  public getUnlockedAdminPublicKeyB64u(): string {
    return this.unlockedAdminPubKeyB64u;
  }

  public lockAdminKeyRam(): void {
    if (this.unlockedAdminPrivKeyRam) {
      this.unlockedAdminPrivKeyRam.fill(0);
      this.unlockedAdminPrivKeyRam = null;
    }
    this.unlockedAdminPubKeyB64u = '';
  }

  public async hasEncryptedAdminKeyInIdb(): Promise<boolean> {
    const raw = await adminIdbGet(ADMIN_ENCRYPTED_KEY_SLOT);
    return Boolean(raw && raw.length > 40);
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
    if (params.rawPrivateKeyB64u && params.rawPrivateKeyB64u.trim()) {
      const cleanInput = params.rawPrivateKeyB64u.trim();
      if (/^[0-9a-fA-F]{64}$/.test(cleanInput)) {
        privBytes = new Uint8Array(32);
        for (let i = 0; i < 32; i++) {
          privBytes[i] = parseInt(cleanInput.slice(i * 2, i * 2 + 2), 16);
        }
      } else {
        privBytes = base64UrlToBytes(cleanInput);
      }
      if (privBytes.byteLength !== 32) {
        throw new Error(`Admin Ed25519 Private Key muss exakt 32 Bytes lang sein (erhalten: ${privBytes.byteLength}).`);
      }
    } else {
      const kp = generateEd25519Keypair();
      privBytes = kp.privateKeyBytes;
    }

    try {
      const pubBytes = deriveEd25519PublicKey(privBytes);
      const pubB64u = bytesToBase64Url(pubBytes);

      const encryptedEnvelopeB64u = await encryptAdminPrivateKeyWithPassphrase(
        privBytes,
        passphrase,
        ADMIN_PBKDF2_ITERATIONS
      );

      await adminIdbSet(ADMIN_ENCRYPTED_KEY_SLOT, encryptedEnvelopeB64u);
      if (this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam !== privBytes) {
        this.unlockedAdminPrivKeyRam.fill(0);
      }
      this.unlockedAdminPrivKeyRam = privBytes;
      this.unlockedAdminPubKeyB64u = pubB64u;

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
    const encryptedEnvelopeB64u = await adminIdbGet(ADMIN_ENCRYPTED_KEY_SLOT);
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

      if (this.unlockedAdminPrivKeyRam && this.unlockedAdminPrivKeyRam !== privBytes) {
        this.unlockedAdminPrivKeyRam.fill(0);
      }
      this.unlockedAdminPrivKeyRam = privBytes;
      this.unlockedAdminPubKeyB64u = pubB64u;
      return pubB64u;
    } catch (err) {
      privBytes.fill(0);
      throw err;
    }
  }

  public async clearEncryptedAdminKeyFromIdb(): Promise<void> {
    this.lockAdminKeyRam();
    await adminIdbRemove(ADMIN_ENCRYPTED_KEY_SLOT);
  }

  // --------------------------------------------------------------------------
  // 3. Zero-RTT Signed Admin Request (X-Admin-Timestamp, X-Admin-Nonce, X-Admin-Signature)
  //    with 1x Clock-Offset Auto-Retry on 401
  // --------------------------------------------------------------------------

  public async fetchSignedAdminRequest(
    pathWithQuery: string,
    options: {
      method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
      bodyObj?: unknown;
      rawBody?: string;
    } = {},
    _retryCount = 0
  ): Promise<Response> {
    if (!this.unlockedAdminPrivKeyRam || this.unlockedAdminPrivKeyRam.byteLength !== 32) {
      throw new Error('Admin-Ed25519-Schlüssel ist gesperrt. Bitte zuerst Passphrase eingeben.');
    }

    const keyring = this.getKeyring();
    await keyring.syncClockOffsetOnce();

    const method = (options.method || (options.bodyObj !== undefined ? 'POST' : 'GET')).toUpperCase();
    const rawBody =
      options.rawBody !== undefined
        ? options.rawBody
        : options.bodyObj !== undefined
        ? JSON.stringify(options.bodyObj)
        : '';

    const baseOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : 'https://teleport.local';
    const urlObj = new URL(pathWithQuery, baseOrigin);
    if (urlObj.origin !== baseOrigin) {
      throw new Error(
        `Sicherheitsfehler: Signierte Admin-Anfrage an fremden Origin blockiert (${urlObj.origin}).`
      );
    }
    const pathnameWithSearch = urlObj.pathname + urlObj.search;

    const timestamp = keyring.getServerNowMs();
    const nonce = bytesToBase64Url(randomBytes(16));

    const signed = await signCanonicalAdminRequest(this.unlockedAdminPrivKeyRam, {
      method,
      pathnameWithSearch,
      rawBody,
      timestamp,
      nonce,
    });

    const headers: Record<string, string> = {
      'X-Admin-Timestamp': String(signed.timestamp),
      'X-Admin-Nonce': signed.nonce,
      'X-Admin-Signature': signed.signatureB64u,
    };
    if (rawBody) {
      headers['Content-Type'] = 'application/json';
    }

    const res = await keyring.fetchWithKeyringAuth(pathnameWithSearch, {
      method,
      headers,
      body: method === 'GET' || method === 'HEAD' ? undefined : rawBody,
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

      const sigOk = verifyDeviceEncKeyBind(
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
   * `persistToHardwareStorage()`), and immediately grants it via X25519
   * envelope (`POST /api/v1/admin/envelopes/grant`) to all verified devices
   * of the admin.
   */
  public async ensureGenesisLiveAppKeyV1(): Promise<{
    bootstrapped: boolean;
    key_version: number;
    grantedEnvelopesCount: number;
    grantedDevicesCount: number;
  }> {
    if (!this.unlockedAdminPrivKeyRam || this.unlockedAdminPrivKeyRam.byteLength !== 32) {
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

    const genesisKeyBytes = randomBytes(32);
    try {
      const adminUserHash = String(keyring.getMeta().user_hash || '').trim();
      const adminDevices =
        adminUserHash && report.verifiedDevices.some((d) => d.user_hash === adminUserHash)
          ? report.verifiedDevices.filter((d) => d.user_hash === adminUserHash)
          : report.verifiedDevices;

      const envelopes: Array<{
        user_hash: string;
        device_id: string;
        key_version: number;
        wrapped_app_key_b64u: string;
      }> = [];

      for (const dev of adminDevices) {
        const wrapped_app_key_b64u = await wrapKeyForDeviceX25519({
          rawKeyToWrap: genesisKeyBytes,
          recipientEncPubKey: dev.enc_pub_key,
          userHash: dev.user_hash,
          deviceId: dev.device_id,
          keySlot: '1',
        });
        envelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: 1,
          wrapped_app_key_b64u,
        });
      }

      if (envelopes.length > 0) {
        const res = await this.fetchSignedAdminRequest('/api/v1/admin/envelopes/grant', {
          method: 'POST',
          bodyObj: { envelopes },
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
   * for each verified device's X25519 enc_pub_key, and posts to POST /api/v1/admin/envelopes/grant.
   */
  public async grantLiveAppKeysToVerifiedDevices(
    filterUserHash?: string
  ): Promise<{
    ok: boolean;
    grantedEnvelopesCount: number;
    grantedDevicesCount: number;
  }> {
    const keyring = this.getKeyring();
    if (keyring.getAllLiveAppKeysMap().size === 0) {
      await this.ensureGenesisLiveAppKeyV1();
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
        const wrapped_app_key_b64u = await wrapKeyForDeviceX25519({
          rawKeyToWrap: keyBytes,
          recipientEncPubKey: dev.enc_pub_key,
          userHash: dev.user_hash,
          deviceId: dev.device_id,
          keySlot: String(kv),
        });
        envelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: kv,
          wrapped_app_key_b64u,
        });
      }
    }

    const res = await this.fetchSignedAdminRequest('/api/v1/admin/envelopes/grant', {
      method: 'POST',
      bodyObj: { envelopes },
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
    } | null;

    if (!res.ok || !data || !data.ok) {
      throw new Error(data?.error || 'Schlüsselfreigabe fehlgeschlagen.');
    }

    return {
      ok: true,
      grantedEnvelopesCount: envelopes.length,
      grantedDevicesCount: targetDevices.length,
    };
  }

  // --------------------------------------------------------------------------
  // 6. Two-Phase Key Rotation (staged -> X25519 envelopes per active device -> commit)
  // --------------------------------------------------------------------------

  public async executeTwoPhaseKeyRotation(): Promise<{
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
        const wrapped_app_key_b64u = await wrapKeyForDeviceX25519({
          rawKeyToWrap: newLiveAppKeyBytes,
          recipientEncPubKey: dev.enc_pub_key,
          userHash: dev.user_hash,
          deviceId: dev.device_id,
          keySlot: String(nextKeyVersion),
        });
        stagedEnvelopes.push({
          user_hash: dev.user_hash,
          device_id: dev.device_id,
          key_version: nextKeyVersion,
          status: 'staged',
          wrapped_app_key_b64u,
        });
      }

      // Phase 1: Stage envelopes for new_key_version across all active (user_hash, device_id)
      const stageRes = await this.fetchSignedAdminRequest('/api/v1/admin/key-rotation', {
        method: 'POST',
        bodyObj: {
          phase: 'stage',
          action: 'stage',
          target_key_version: nextKeyVersion,
          key_version: nextKeyVersion,
          envelopes: stagedEnvelopes,
        },
      });
      const stageData = (await stageRes.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
      } | null;

      if (!stageRes.ok || !stageData || !stageData.ok) {
        throw new Error(stageData?.error || 'Phase 1 (Staging) der Key-Rotation fehlgeschlagen.');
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

export const TelePortAdmin = new TelePortAdminClient();

declare global {
  interface Window {
    TelePortAdmin: TelePortAdminClient;
    __TMA_ADMIN_V1_LOADED__?: boolean;
  }
}

if (typeof window !== 'undefined') {
  window.TelePortAdmin = TelePortAdmin;
  window.__TMA_ADMIN_V1_LOADED__ = true;
}

export default TelePortAdmin;
