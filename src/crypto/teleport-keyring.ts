import {
  ADMIN_PBKDF2_ITERATIONS,
  BUCKET_SIZE_CATALOG,
  BUCKET_SIZE_USER_STATE,
  ENVELOPE_VERSION_V2,
  INFLATE_MAX_CATALOG_BYTES,
  INFLATE_MAX_USER_STATE_BYTES,
  TELEPORT_ENVELOPE_VERSION,
  base64UrlToBytes,
  buildCatalogAad,
  buildCatalogAadV2,
  buildDeviceChallengeString,
  buildDeviceEncBindString,
  buildProgressAad,
  buildProgressAadV2,
  buildSourcesAad,
  buildSourcesAadV2,
  buildWatchlistAad,
  buildWatchlistAadV2,
  bytesToBase64Url,
  bytesToUtf8,
  computeInviteRegMacB64u,
  computePairingQrFingerprintHex,
  decodeInviteBundleTpKey1,
  decodeWrappedUserKeyPayload,
  decryptGcmEnvelope,
  decryptGcmJson,
  decryptGcmJsonAuto,
  deriveDevicePsk,
  deriveEd25519PublicKey,
  derivePairingSasCode,
  derivePairingSasCodeV2,
  deriveX25519PublicKey,
  ed25519Sign,
  ed25519Verify,
  encodeWrappedUserKeyPayload,
  encryptGcmEnvelope,
  encryptGcmJson,
  encryptGcmJsonV2,
  hkdfSha256Bytes,
  randomBytes,
  sha256Bytes,
  signDeviceChallenge,
  signDeviceEncKeyBind,
  timingSafeEqualBytes,
  toExactArrayBuffer,
  unwrapKeyForDeviceX25519,
  unwrapKeyForDeviceX25519Auto,
  utf8ToBytes,
  verifyDeviceEncKeyBind,
  wrapKeyEnvelopeV2,
  wrapKeyForDeviceX25519,
} from './teleport-crypto';
import {
  KeyringMap,
  assertCanonicalX25519PublicKey32,
  combineRecoverySecret2of2,
  computeX25519SharedSecretStrict,
  decryptGcmV2Raw,
  deriveClubCardKeysV1,
  deriveVisualSas3,
  deriveWelcomeEnvelopeKeys,
  formatVipInviteCode16,
  hkdfSha256,
  normalizePublicHttpsOriginUrl,
  sha256HexSync,
  normalizeVipInviteCode16,
  openClubCardEnvelopeV1,
  openRecoveryVaultV1,
  openWelcomeEnvelopeV1,
  parseClubCardPayloadV1,
  sealRecoveryVaultV1,
  sealUserKeyEscrowV1,
  splitRecoverySecret2of2,
  stripInvisibleKeyChars,
  unpackBucketPaddedDeflate,
  unwrapByoTgApiEnvelopeV2,
  wrapByoTgApiEnvelopeV2,
  validateWelcomeEnvelopePayloadV1,
  type RecoveryVaultPayloadV1,
  type VisualSas3Result,
  type WelcomeDeviceTier,
  type WelcomeEnvelopePayloadV1,
} from './teleport-crypto-v2';

import {
  KEYRING_SECURE_KEYS,
  KEYRING_META_KEY,
  KEYRING_SESSION_KEY,
  VAULT_CLOUD_BACKUP_SLOT,
  TP_TG_RECOVERY_PART_B_SLOT,
  TP_TAB_SYNC_CHANNEL_NAME,
  formatVisualSas3Line,
  detectDisposableInAppBrowser,
  parseMagicLinkFragment,
  parseManualLiveAppKeyCandidate,
  classifyKeyImportInput,
  extractKeyImportTextFromFileBytes,
  formatAdminPubKeyShortFingerprint,
  TeleportSecurityError,
  TofuViolationError,
  KeyVersionRollbackError,
  isTeleportSecurityError,
  isAllZeroBytes,
  type DevicePlatform,
  type UserRole,
  type TeleportDeviceKeys,
  type TeleportKeyringMeta,
  type TeleportRecoveryPayload,
  type PairingLookupResult,
  type PairingQrFragmentPayload,
  type PairingStartState,
  type TeleportSecurityErrorDetails,
  type PendingMagicLinkPayload,
  type DisposableInAppBrowserInfo,
  type LivePairingTicketState,
  type ClassifiedKeyImportInput,
  type K3VipUnlockResult,
  type RegisteredDeviceItem,
  type SelfEnvelopesCheckResult,
} from './keyring/types-and-parsers';
import {
  getTelegramWebApp,
  isQuotaExceededStorageError,
  emitKeyringWindowEvent,
  emitStorageQuotaExceededEvent,
  secureStorageGet,
  secureStorageSet,
  secureStorageRemove,
  deviceStorageGet,
  deviceStorageSet,
  deviceStorageRemove,
  closeKeyringIdb,
  TELEGRAM_CLOUD_STORAGE_MAX_LEN,
  CONTRACT_ID_REGEX,
  normalizeSafeRecoveryOrigin,
  encryptRecoveryBundleWithPassphrase,
  decryptRecoveryBundleWithPassphrase,
  translateDeviceErrorToGerman,
  isGenericLegacyDeviceName,
  detectClientPlatform,
  generateDeviceUuid,
} from './keyring/storage-and-recovery';

export * from './keyring/types-and-parsers';
export {
  isBotApi90SecureStorageAvailable,
  isBotApi90DeviceStorageAvailable,
  encryptRecoveryBundleWithPassphrase,
  decryptRecoveryBundleWithPassphrase,
  translateDeviceErrorToGerman,
  isGenericLegacyDeviceName,
  detectClientPlatform,
} from './keyring/storage-and-recovery';

// ============================================================================
// 4. TelePortClientKeyring Class
// ============================================================================

export interface LiveAppKeyAvailabilityEvent {
  keyVersions: number[];
  highestKeyVersion: number;
  source: string;
}

export interface Tag0BootstrapResult {
  ok: boolean;
  errorCode: string | null;
  httpStatus: number;
  message: string;
}

export class TelePortClientKeyring {
  private liveAppKeys: Map<number, Uint8Array> = new Map();
  private pendingManualImportRollback: {
    kv: number;
    prevKey: Uint8Array | null;
    prevHighestKv: number;
    prevIsVip: boolean;
  } | null = null;
  private liveAppKeyListeners = new Set<(event: LiveAppKeyAvailabilityEvent) => void>();
  private liveAppKeyMutationEpoch = 0;
  private lastEmittedLiveAppKeySig = '';
  private suppressLiveAppKeyEmit = false;
  private userPrivateKey: Uint8Array | null = null;
  private devicePsk: Uint8Array | null = null;
  private userPsk: Uint8Array | null = null;
  private pendingPairPsk: Uint8Array | null = null;
  private activePairingPairPsk: Uint8Array | null = null;
  private deviceKeys: TeleportDeviceKeys | null = null;
  private deviceEd25519PrivKey: Uint8Array | null = null;
  private deviceX25519PrivKey: Uint8Array | null = null;
  private meta: TeleportKeyringMeta = {
    db_epoch_id: '',
    highest_seen_key_version: 0,
    user_key_version: 1,
    pinned_admin_ed25519_pubkey: '',
    user_hash: '',
    role: 'member',
    beacon_chat_id: '',
    api_id: 0,
    api_hash: '',
    active_bot_username: '',
    origins: [],
    updated_at: 0,
  };
  private sessionToken = '';
  private sessionMutationEpoch = 0;
  private serverTimeOffsetMs = 0;
  private clockSynced = false;
  private clockSkewDetected = false;
  private lastClockSkewEmitAt = 0;
  private deviceRevoked = false;
  private deviceRevokedInFlight: Promise<void> | null = null;
  private pendingKeyRotationVersion = 0;
  private initialized = false;
  private activePairingLookup: PairingLookupResult | null = null;
  private activeTvPairingState: PairingStartState | null = null;
  private tvPairingPollTimer: ReturnType<typeof setTimeout> | null = null;
  private tvPairingPollGeneration = 0;
  private tvPairingPollListenersCleanup: (() => void) | null = null;
  private lastPairingPollRetryAfterMs = 0;
  private initInFlight: Promise<void> | null = null;
  private reauthInFlight: Promise<boolean> | null = null;
  private refreshEnvelopesInFlight: Promise<boolean> | null = null;
  private pairingStartInFlight: Promise<PairingStartState> | null = null;
  private pairingLookupInFlight: Promise<PairingLookupResult> | null = null;
  private pairingLookupInFlightKey = '';
  private pairingCommitInFlight: Promise<{ ok: boolean; device_id: string; user_hash: string }> | null = null;
  private pairingCommitInFlightKey = '';
  private tag0BootstrapInFlight: Promise<Tag0BootstrapResult> | null = null;
  private lastSessionExpiredEmitAt = 0;
  private lastEnvelopesEtag = '';
  private lastEnvelopesDeviceId = '';
  private lastEnvelopesHadKeys = false;
  private lastSelfEnvelopesResult: SelfEnvelopesCheckResult | null = null;
  private listDevicesInFlight: Promise<{
    devices: RegisteredDeviceItem[];
    max_devices: number;
    remaining_revocations_30d: number;
  }> | null = null;
  private listDevicesCache: {
    fetchedAt: number;
    data: {
      devices: RegisteredDeviceItem[];
      max_devices: number;
      remaining_revocations_30d: number;
    };
  } | null = null;
  private initDataExchanged = false;
  private deviceRegisteredOnServer: boolean | null = null;
  private deviceHasRegMacOnServer: boolean | null = null;
  private activeDeviceCountOnServer: number | null = null;
  private lastBootstrapError: Tag0BootstrapResult | null = null;
  private inviteBundleJustImported = false;
  private pendingInviteToken = '';
  private serverAdminPubKeyPrecheckCache: { pubKeyB64u: string; fetchedAt: number } | null = null;
  private serverAdminPubKeyPrecheckInFlight: Promise<string> | null = null;
  private vaultConfigInFlight: Promise<TeleportKeyringMeta> | null = null;
  private vaultConfigCache: {
    fetchedAt: number;
    sessionToken: string;
    etag: string;
    meta: TeleportKeyringMeta;
    rawPayload: Record<string, unknown> | null;
  } | null = null;
  private envelopesTtlCache: {
    fetchedAt: number;
    deviceId: string;
    sessionToken: string;
    ok: boolean;
  } | null = null;
  private lastTofuMismatch: {
    pinnedShort: string;
    incomingShort: string;
    pinnedAdminPubKeyB64u?: string;
    incomingAdminPubKeyB64u?: string;
    reason: string;
    source: string;
    detectedAt: number;
  } | null = null;
  private pendingMagicLink: PendingMagicLinkPayload | null = null;
  private redeemMagicLinkInFlight: Promise<K3VipUnlockResult> | null = null;
  private activeLivePairingTicket: LivePairingTicketState | null = null;
  private pendingLivePairingTofuApproval: {
    ticketCode: string;
    payload: WelcomeEnvelopePayloadV1;
    userHash: string;
    sessionToken: string;
    deviceId: string;
  } | null = null;
  private livePairingPollTimer: ReturnType<typeof setTimeout> | null = null;
  private livePairingPollGeneration = 0;
  private livePairingPollListenersCleanup: (() => void) | null = null;
  private broadcastChannel: BroadcastChannel | null = null;
  private autoHealAttempted = false;
  private lastAutoHealedAt = 0;

  private readPendingInviteToken(): string {
    if (this.pendingInviteToken) return this.pendingInviteToken;
    for (const store of [
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      typeof localStorage !== 'undefined' ? localStorage : null,
    ]) {
      try {
        if (!store) continue;
        const stored = String(store.getItem('tp_v1_pending_invite_token') || '').trim();
        if (/^inv_[A-Za-z0-9_-]{32}$/.test(stored)) {
          this.pendingInviteToken = stored;
          return stored;
        }
      } catch (_se) {}
    }
    return '';
  }

  private clearPendingInviteToken(): void {
    this.pendingInviteToken = '';
    for (const store of [
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      typeof localStorage !== 'undefined' ? localStorage : null,
    ]) {
      try {
        store?.removeItem('tp_v1_pending_invite_token');
      } catch (_se) {}
    }
  }

  private hasPendingInviteBootstrap(): boolean {
    if (this.inviteBundleJustImported) return true;
    for (const store of [
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      typeof localStorage !== 'undefined' ? localStorage : null,
    ]) {
      try {
        if (store?.getItem('tp_v1_pending_invite_bootstrap') === '1') {
          return true;
        }
      } catch (_se) {}
    }
    return false;
  }

  private markPendingInviteBootstrap(): void {
    this.inviteBundleJustImported = true;
    for (const store of [
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      typeof localStorage !== 'undefined' ? localStorage : null,
    ]) {
      try {
        store?.setItem('tp_v1_pending_invite_bootstrap', '1');
      } catch (_se) {}
    }
  }

  private clearPendingInviteBootstrap(): void {
    this.inviteBundleJustImported = false;
    for (const store of [
      typeof sessionStorage !== 'undefined' ? sessionStorage : null,
      typeof localStorage !== 'undefined' ? localStorage : null,
    ]) {
      try {
        store?.removeItem('tp_v1_pending_invite_bootstrap');
      } catch (_se) {}
    }
  }

  private canAutoBootstrapWithPsk(): boolean {
    if (!this.hasUserPsk()) return false;
    if (this.deviceKeys?.platform === 'android_tv') return false;
    const pinnedAdminPub = String(this.meta.pinned_admin_ed25519_pubkey || '').trim();
    return /^[A-Za-z0-9_-]{43}$/.test(pinnedAdminPub);
  }

  public async init(): Promise<void> {
    if (this.initialized) return;
    if (this.initInFlight) {
      return this.initInFlight;
    }
    const task = (async () => {
      await this.loadFromHardwareStorage();
      this.initMultiTabBroadcastSync();
      this.initialized = true;
    })();
    this.initInFlight = task;
    try {
      await task;
    } finally {
      if (this.initInFlight === task) {
        this.initInFlight = null;
      }
    }
  }

  public getServerNowMs(): number {
    return Date.now() + this.serverTimeOffsetMs;
  }

  public getServerTimeOffsetMs(): number {
    return this.serverTimeOffsetMs;
  }

  public getSessionToken(): string {
    return this.sessionToken;
  }

  public isAuthenticated(): boolean {
    if (this.isExplicitLogoutActive() || this.deviceRevoked) return false;
    return Boolean(this.sessionToken && this.sessionToken.trim().length > 0);
  }

  public isDeviceRegisteredOnServer(): boolean | null {
    return this.deviceRegisteredOnServer;
  }

  public isDeviceHasRegMacOnServer(): boolean | null {
    return this.deviceHasRegMacOnServer;
  }

  public getActiveDeviceCountOnServer(): number | null {
    return this.activeDeviceCountOnServer;
  }

  public getLastBootstrapError(): Tag0BootstrapResult | null {
    return this.lastBootstrapError ? { ...this.lastBootstrapError } : null;
  }

  public clearLastBootstrapError(): void {
    this.lastBootstrapError = null;
  }

  public canUseDeviceChallengeAuth(): boolean {
    if (!this.deviceKeys || !this.meta.user_hash) return false;
    if (this.deviceRegisteredOnServer === true) return true;
    if (this.deviceRegisteredOnServer === false) return false;
    return this.hasUserPrivateKey() || this.liveAppKeys.size > 0;
  }

  public isLoggedInWithoutFilmKey(): boolean {
    const loggedIn = Boolean(this.sessionToken || this.meta.user_hash);
    return loggedIn && this.liveAppKeys.size === 0;
  }

  public hasUserPsk(): boolean {
    return Boolean(this.userPsk && this.userPsk.byteLength === 32);
  }

  public isLeafDevice(): boolean {
    if (this.deviceKeys?.platform === 'android_tv') return true;
    const hasDevPsk = Boolean(this.devicePsk && this.devicePsk.byteLength === 32);
    return this.hasUserPrivateKey() && !this.hasUserPsk() && hasDevPsk;
  }

  public getLastTofuMismatch(): {
    pinnedShort: string;
    incomingShort: string;
    reason: string;
    source: string;
    detectedAt: number;
  } | null {
    return this.lastTofuMismatch ? { ...this.lastTofuMismatch } : null;
  }

  /**
   * Returns strictly non-secret metadata & truncated public fingerprints for self-diagnosis UI
   * and safe clipboard export. NEVER exposes private keys, liveAppKeys, user_psk, tokens, or api_hash.
   */
  public getSafeDiagnosticsSnapshot(): {
    deviceIdShort: string;
    deviceName: string;
    platform: DevicePlatform;
    isLeafDevice: boolean;
    devicePubKeyShort: string;
    pinnedAdminKeyShort: string;
    hasPinnedAdminKey: boolean;
    lastTofuMismatch: {
      pinnedShort: string;
      incomingShort: string;
      reason: string;
      source: string;
      detectedAt: number;
    } | null;
    deviceRegisteredOnServer: boolean | null;
    activeDeviceCountOnServer: number | null;
    maxDevicesOnServer: number;
    deviceRevoked: boolean;
    hasLiveAppKey: boolean;
    highestSeenKeyVersion: number;
    pendingKeyRotationVersion: number;
    liveAppKeyVersions: number[];
    hasUserPrivateKey: boolean;
    hasUserPsk: boolean;
    hasSessionToken: boolean;
    role: UserRole;
    dbEpochShort: string;
    clockSynced: boolean;
    clockSkewDetected: boolean;
    clockOffsetMs: number;
    lastBootstrapErrorCode: string | null;
    lastSelfEnvelopesOk: boolean | null;
    lastSelfEnvelopesHttpStatus: number;
  } {
    const detected = detectClientPlatform();
    const rawDevId = String(this.deviceKeys?.device_id || '').trim();
    const deviceIdShort = rawDevId
      ? (rawDevId.length > 16 ? `${rawDevId.slice(0, 8)}…${rawDevId.slice(-4)}` : rawDevId)
      : '';
    const storedName = String(this.deviceKeys?.device_name || '').trim();
    const deviceName = !isGenericLegacyDeviceName(storedName) ? storedName : detected.deviceName;
    const pinnedRaw = String(this.meta.pinned_admin_ed25519_pubkey || '').trim();
    const dbEpochRaw = String(this.meta.db_epoch_id || '').trim();
    const keyVersions = Array.from(this.liveAppKeys.keys()).sort((a, b) => a - b);
    return {
      deviceIdShort,
      deviceName,
      platform: this.deviceKeys?.platform || detected.platform,
      isLeafDevice: this.isLeafDevice(),
      devicePubKeyShort: this.deviceKeys?.ed25519_pub_b64u
        ? formatAdminPubKeyShortFingerprint(this.deviceKeys.ed25519_pub_b64u)
        : '',
      pinnedAdminKeyShort: pinnedRaw ? formatAdminPubKeyShortFingerprint(pinnedRaw) : '',
      hasPinnedAdminKey: Boolean(pinnedRaw),
      lastTofuMismatch: this.getLastTofuMismatch(),
      deviceRegisteredOnServer: this.deviceRegisteredOnServer,
      activeDeviceCountOnServer: this.activeDeviceCountOnServer,
      maxDevicesOnServer: Number(this.listDevicesCache?.data.max_devices ?? 4),
      deviceRevoked: this.deviceRevoked,
      hasLiveAppKey: this.liveAppKeys.size > 0,
      highestSeenKeyVersion: Number(this.meta.highest_seen_key_version || 0),
      pendingKeyRotationVersion: Number(this.pendingKeyRotationVersion || 0),
      liveAppKeyVersions: keyVersions,
      hasUserPrivateKey: this.hasUserPrivateKey(),
      hasUserPsk: this.hasUserPsk(),
      hasSessionToken: Boolean(this.sessionToken),
      role: this.meta.role,
      dbEpochShort: dbEpochRaw ? formatAdminPubKeyShortFingerprint(dbEpochRaw) : '',
      clockSynced: this.clockSynced,
      clockSkewDetected: this.clockSkewDetected,
      clockOffsetMs: this.serverTimeOffsetMs,
      lastBootstrapErrorCode: this.lastBootstrapError?.errorCode || null,
      lastSelfEnvelopesOk: this.lastSelfEnvelopesResult ? this.lastSelfEnvelopesResult.ok : null,
      lastSelfEnvelopesHttpStatus: Number(this.lastSelfEnvelopesResult?.status || 0),
    };
  }

  public getDeviceOnboardingState(): {
    loggedIn: boolean;
    hasFilmKey: boolean;
    hasLiveAppKey: boolean;
    hasUserPsk: boolean;
    isLeafDevice: boolean;
    deviceRegisteredOnServer: boolean | null;
    device_registered: boolean | null;
    deviceHasRegMacOnServer: boolean | null;
    device_has_reg_mac: boolean | null;
    needsPskUpgrade: boolean;
    activeDeviceCount: number | null;
    active_device_count: number | null;
    lastBootstrapError: Tag0BootstrapResult | null;
    awaitingFilmKey: boolean;
    deviceId: string;
    deviceName: string;
    role: UserRole;
    highestSeenKeyVersion: number;
  } {
    const loggedIn = Boolean(this.sessionToken || this.meta.user_hash);
    const hasFilmKey = this.liveAppKeys.size > 0;
    const isLeaf = this.isLeafDevice();
    const needsPskUpgrade = Boolean(
      loggedIn && this.deviceRegisteredOnServer === true && this.deviceHasRegMacOnServer === false && !isLeaf
    );
    return {
      loggedIn,
      hasFilmKey,
      hasLiveAppKey: hasFilmKey,
      hasUserPsk: this.hasUserPsk(),
      isLeafDevice: isLeaf,
      deviceRegisteredOnServer: this.deviceRegisteredOnServer,
      device_registered: this.deviceRegisteredOnServer,
      deviceHasRegMacOnServer: this.deviceHasRegMacOnServer,
      device_has_reg_mac: this.deviceHasRegMacOnServer,
      needsPskUpgrade,
      activeDeviceCount: this.activeDeviceCountOnServer,
      active_device_count: this.activeDeviceCountOnServer,
      lastBootstrapError: this.lastBootstrapError ? { ...this.lastBootstrapError } : null,
      awaitingFilmKey: loggedIn && !hasFilmKey,
      deviceId: this.deviceKeys?.device_id || '',
      deviceName: this.deviceKeys?.device_name || '',
      role: this.meta.role,
      highestSeenKeyVersion: this.meta.highest_seen_key_version,
    };
  }

  /**
   * Imports an out-of-band `TPKEY1:...` invite bundle (or full PWA `#tp_invite=TPKEY1:...` URL),
   * stores `user_psk` in local hardware/IndexedDB secure storage (never in D1/Telegram/?startapp=),
   * pins the Admin Ed25519 public key via TOFU, and if already authenticated without an active film key,
   * immediately binds `reg_mac_b64u` via `/api/v1/auth/bootstrap-device` and refreshes envelopes.
   */
  public async importInviteBundleTpKey1(
    rawInput: string,
    opts: { autoBootstrap?: boolean } = {}
  ): Promise<{
    ok: boolean;
    inviteSaved: boolean;
    adminPubKeyB64u: string;
    inviteToken?: string;
    workerOrigin?: string;
    bootstrapped: boolean;
    hasLiveAppKey: boolean;
    errorCode: string | null;
    httpStatus: number;
    bootstrapResult: Tag0BootstrapResult | null;
    message: string;
  }> {
    await this.init();
    const dev = await this.ensureDeviceKeypair();
    if (dev.platform === 'android_tv') {
      throw new TeleportSecurityError(
        'LEAF_NO_USER_PSK',
        'TV-Geräte (Leaf 0x01) dürfen keinen user_psk speichern. Bitte kopple den Fernseher per QR-/SAS-Code über dein Smartphone.'
      );
    }

    const parsed = decodeInviteBundleTpKey1(rawInput);
    let committedUserPsk = false;
    let derivedNextDevPsk: Uint8Array | null = null;
    try {
      const canonicalCodeAdminPubKey = this.normalizeEd25519PubKeyB64u(parsed.adminPubKeyB64u);
      const serverAdminPubKey = await this.fetchServerAdminPubKeyForInvitePrecheck(dev);
      if (serverAdminPubKey && canonicalCodeAdminPubKey && serverAdminPubKey !== canonicalCodeAdminPubKey) {
        const serverFp = formatAdminPubKeyShortFingerprint(serverAdminPubKey);
        const codeFp = formatAdminPubKeyShortFingerprint(canonicalCodeAdminPubKey);
        const pinnedKey = String(this.meta.pinned_admin_ed25519_pubkey || '').trim();
        throw new TeleportSecurityError(
          'INVITE_ADMIN_KEY_OUTDATED',
          'Dieser QR-/TPKEY1-Code ist veraltet und passt nicht zum aktuellen Server. Bitte im Setup Studio eine neue Einladung erstellen.',
          {
            reason: 'INVITE_ADMIN_KEY_OUTDATED',
            serverAdminPubKeyB64u: serverAdminPubKey,
            serverFingerprint: serverFp,
            codeAdminPubKeyB64u: canonicalCodeAdminPubKey,
            codeFingerprint: codeFp,
            pinnedAdminPubKeyB64u: pinnedKey,
            pinnedFingerprint: pinnedKey ? formatAdminPubKeyShortFingerprint(pinnedKey) : '',
            incomingAdminPubKeyB64u: canonicalCodeAdminPubKey,
            incomingFingerprint: codeFp,
            source: 'invite',
          }
        );
      }

      // Atomic snapshot before mutating TOFU pin, userPsk, or devicePsk
      const prevPinnedAdmin = this.meta.pinned_admin_ed25519_pubkey;
      const prevUserPsk = this.userPsk;
      const prevDevPsk = this.devicePsk;
      const prevPendingInviteToken = this.pendingInviteToken;

      if (this.meta.user_hash) {
        derivedNextDevPsk = await deriveDevicePsk(parsed.userPsk32, this.meta.user_hash, dev.device_id);
      }

      try {
        this.pinAdminEd25519PubKeyTofu(canonicalCodeAdminPubKey || parsed.adminPubKeyB64u, 'invite');
        this.userPsk = parsed.userPsk32;
        if (derivedNextDevPsk) {
          this.devicePsk = derivedNextDevPsk;
        }
        await this.persistToHardwareStorage();
        committedUserPsk = true;
      } catch (persistErr) {
        this.meta.pinned_admin_ed25519_pubkey = prevPinnedAdmin;
        this.userPsk = prevUserPsk;
        this.devicePsk = prevDevPsk;
        this.pendingInviteToken = prevPendingInviteToken;
        throw persistErr;
      }

      // Persistence succeeded: now safely zeroize replaced prior key buffers
      if (prevUserPsk && prevUserPsk !== this.userPsk) {
        prevUserPsk.fill(0);
      }
      if (prevDevPsk && prevDevPsk !== this.devicePsk) {
        prevDevPsk.fill(0);
      }

      this.markPendingInviteBootstrap();
      if (parsed.inviteToken) {
        if (this.sessionToken || this.meta.user_hash) {
          this.clearPendingInviteToken();
        } else {
          this.pendingInviteToken = parsed.inviteToken;
          for (const store of [
            typeof sessionStorage !== 'undefined' ? sessionStorage : null,
            typeof localStorage !== 'undefined' ? localStorage : null,
          ]) {
            try {
              store?.setItem('tp_v1_pending_invite_token', parsed.inviteToken);
            } catch (_se) {}
          }
        }
      }
    } finally {
      if (!committedUserPsk) {
        parsed.userPsk32.fill(0);
        if (derivedNextDevPsk) {
          derivedNextDevPsk.fill(0);
        }
      }
    }

    let bootstrapped = false;
    let bootstrapResult: Tag0BootstrapResult | null = null;
    let isLoggedIn = Boolean(this.sessionToken || this.meta.user_hash);

    // Falls der Nutzer bereits per Telegram (TMA initData oder Browser-Web-Session) angemeldet ist,
    // aber vorher mangels Einladung 403 USER_NOT_AUTHORIZED erhielt (keine V1-Session vorhanden):
    // jetzt sofort mit dem frisch importierten invite_token authentifizieren & Invite einlösen!
    if (opts.autoBootstrap !== false && !this.sessionToken && !this.isExplicitLogoutActive()) {
      const tgInitData = getTelegramWebApp()?.initData || '';
      let savedWebTok = '';
      try {
        const rawTok = String(localStorage.getItem('tma_session_token') || '').trim();
        if (rawTok && !rawTok.startsWith('tp1s.')) savedWebTok = rawTok;
      } catch (_e) {}
      if (tgInitData && (!this.initDataExchanged || Boolean(parsed.inviteToken))) {
        const authRes = await this.authenticateTmaSession(tgInitData, dev).catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return { ok: false as const, mode: 'tma' as const };
        });
        if (authRes.ok) {
          this.initDataExchanged = true;
          isLoggedIn = true;
          bootstrapped = Boolean(authRes.bootstrapped_tag0);
          if (!bootstrapped && authRes.bootstrap_error_code) {
            bootstrapResult = {
              ok: false,
              errorCode: authRes.bootstrap_error_code,
              httpStatus: Number(authRes.bootstrap_http_status || 0),
              message: String(authRes.bootstrap_message || translateDeviceErrorToGerman(authRes.bootstrap_error_code)),
            };
          }
        }
      }
      if (!isLoggedIn && savedWebTok) {
        const authRes = await this.authenticateWebSession(savedWebTok, dev).catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return { ok: false as const, mode: 'tma' as const };
        });
        if (authRes.ok) {
          isLoggedIn = true;
          bootstrapped = Boolean(authRes.bootstrapped_tag0);
          if (!bootstrapped && authRes.bootstrap_error_code) {
            bootstrapResult = {
              ok: false,
              errorCode: authRes.bootstrap_error_code,
              httpStatus: Number(authRes.bootstrap_http_status || 0),
              message: String(authRes.bootstrap_message || translateDeviceErrorToGerman(authRes.bootstrap_error_code)),
            };
          }
        }
      }
      if (!isLoggedIn && this.canUseDeviceChallengeAuth() && !(bootstrapResult && !bootstrapResult.ok)) {
        const challengeOk = await this.authenticateStandaloneChallengeResponse().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return false;
        });
        if (challengeOk) {
          isLoggedIn = true;
        }
      }
    }

    // Auch wenn dieses Gerät bereits registriert war (z. B. Altgerät ohne PSK) oder bereits einen Film-Schlüssel hat:
    // frisch importierten TPKEY1 sofort per runTag0DeviceBootstrap (reg_mac_b64u + wrapped_user_key_b64u) auf dem Server verknüpfen!
    if (
      opts.autoBootstrap !== false &&
      isLoggedIn &&
      this.meta.user_hash &&
      !bootstrapped &&
      !(bootstrapResult && !bootstrapResult.ok)
    ) {
      bootstrapResult = await this.runTag0DeviceBootstrap({
        userHash: this.meta.user_hash,
        role: this.meta.role,
        hasExistingKeyVersion1: this.liveAppKeys.has(1),
      }).catch((err): Tag0BootstrapResult => {
        if (isTeleportSecurityError(err)) throw err;
        const fallback: Tag0BootstrapResult = {
          ok: false,
          errorCode: 'BOOTSTRAP_ERROR',
          httpStatus: 0,
          message: translateDeviceErrorToGerman(err instanceof Error ? err.message : String(err)),
        };
        this.lastBootstrapError = fallback;
        return fallback;
      });
      bootstrapped = bootstrapResult.ok;
      // Worker-/D1-Budget schonen: bei fehlgeschlagenem Bootstrap (409/403/429/503) keinen unnötigen /api/v1/envelopes/self-Call ausführen
      if ((bootstrapped || this.deviceRegisteredOnServer === true) && !this.hasLiveAppKey()) {
        await this.refreshSelfEnvelopes().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return false;
        });
      }
      if (bootstrapped) {
        this.clearPendingInviteBootstrap();
      }
    }

    const hasKeyNow = this.hasLiveAppKey();
    if (hasKeyNow) {
      this.lastBootstrapError = null;
      if (bootstrapped || this.deviceHasRegMacOnServer === true) {
        this.clearPendingInviteBootstrap();
      }
    }

    if (bootstrapResult && !bootstrapResult.ok && !hasKeyNow) {
      return {
        ok: false,
        inviteSaved: true,
        adminPubKeyB64u: parsed.adminPubKeyB64u,
        inviteToken: parsed.inviteToken,
        workerOrigin: parsed.workerOrigin,
        bootstrapped: false,
        hasLiveAppKey: false,
        errorCode: bootstrapResult.errorCode,
        httpStatus: bootstrapResult.httpStatus,
        bootstrapResult,
        message: bootstrapResult.message,
      };
    }

    const message = hasKeyNow
      ? 'Einladungs-Schlüssel aktiv und Film-Schlüssel erfolgreich entschlüsselt!'
      : bootstrapped
        ? 'Gerät angemeldet — warte auf Freigabe im Setup Studio.'
        : isLoggedIn
          ? 'Einladungs-Schlüssel lokal gespeichert. Prüfe auf freigegebene Schlüssel…'
          : 'Einladungs-Schlüssel sicher im lokalen Tresor gespeichert. Melde dich jetzt kurz an, um dein Gerät zu verknüpfen.';

    return {
      ok: true,
      inviteSaved: true,
      adminPubKeyB64u: parsed.adminPubKeyB64u,
      inviteToken: parsed.inviteToken,
      workerOrigin: parsed.workerOrigin,
      bootstrapped,
      hasLiveAppKey: hasKeyNow,
      errorCode: null,
      httpStatus: bootstrapResult ? bootstrapResult.httpStatus : 200,
      bootstrapResult,
      message,
    };
  }

  /**
   * Consumes `#tp_invite=TPKEY1:...` (or raw `#TPKEY1:...`) from `window.location.hash`
   * and immediately scrubs the fragment via `history.replaceState` so `user_psk` never
   * remains in browser history or address bar.
   */
  public async consumeInviteFromUrlFragment(): Promise<{
    found: boolean;
    imported: boolean;
    inviteToken?: string;
    error?: string;
  }> {
    if (typeof window === 'undefined' || !window.location) {
      return { found: false, imported: false };
    }
    const rawHash = String(window.location.hash || '').trim();
    if (!rawHash) {
      return { found: false, imported: false };
    }
    const stripped = rawHash.replace(/^#/, '');
    let candidate = '';
    if (stripped.startsWith('TPKEY1:')) {
      candidate = stripped;
    } else if (stripped.includes('tp_invite=')) {
      const fragParams = new URLSearchParams(stripped);
      candidate = String(fragParams.get('tp_invite') || '').trim();
    }
    if (!candidate) {
      return { found: false, imported: false };
    }

    try {
      window.history.replaceState(
        window.history.state,
        '',
        window.location.pathname + window.location.search
      );
    } catch (_he) {}

    try {
      const imported = await this.importInviteBundleTpKey1(candidate, { autoBootstrap: false });
      return {
        found: true,
        imported: true,
        inviteToken: imported.inviteToken,
      };
    } catch (err) {
      if (isTeleportSecurityError(err)) throw err;
      return {
        found: true,
        imported: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  public setSessionToken(token: string): void {
    const nextToken = String(token || '').trim();
    if (nextToken !== this.sessionToken) {
      this.lastEnvelopesEtag = '';
      this.lastEnvelopesDeviceId = '';
      this.listDevicesCache = null;
      this.vaultConfigCache = null;
      this.envelopesTtlCache = null;
    }
    this.sessionToken = nextToken;
    try {
      if (this.sessionToken) {
        localStorage.setItem(KEYRING_SESSION_KEY, this.sessionToken);
        // Never write a V1 tp1s.* token into legacy tma_session_token (2-part HMAC format required by /api/tma/*).
        if (!this.sessionToken.startsWith('tp1s.')) {
          const existingLegacy = String(localStorage.getItem('tma_session_token') || '').trim();
          if (!existingLegacy || existingLegacy.startsWith('tp1s.')) {
            localStorage.setItem('tma_session_token', this.sessionToken);
          }
        }
      } else {
        localStorage.removeItem(KEYRING_SESSION_KEY);
      }
    } catch (err) {
      if (isQuotaExceededStorageError(err)) {
        emitStorageQuotaExceededEvent('keyring_session_token', err);
      }
    }
    if (this.sessionToken) {
      this.clearPendingInviteToken();
      this.lastSessionExpiredEmitAt = 0;
      emitKeyringWindowEvent('tp:v1-session-restored', { timestamp: Date.now() });
    }
  }

  private isBrowserPlaceholderUserHash(userHash: string | null | undefined): boolean {
    return /^br_[0-9a-f]{24,32}$/i.test(String(userHash || '').trim());
  }

  public getMigratedFromUserHash(): string {
    return String(this.meta.migrated_from_user_hash || '').trim();
  }

  private async computeOptionalDeviceRegMacB64u(dev: TeleportDeviceKeys): Promise<string> {
    if (
      dev.platform === 'android_tv' ||
      this.meta.device_tier === 'leaf' ||
      !this.userPsk ||
      this.userPsk.byteLength !== 32
    ) {
      return '';
    }
    const pinnedAdminPub = String(this.meta.pinned_admin_ed25519_pubkey || '').trim();
    if (!pinnedAdminPub || !/^[A-Za-z0-9_-]{43}$/.test(pinnedAdminPub)) {
      return '';
    }
    try {
      return await computeInviteRegMacB64u({
        userPsk32: this.userPsk,
        deviceId: dev.device_id,
        devicePubKeyB64u: dev.ed25519_pub_b64u,
        deviceEncPubKeyB64u: dev.x25519_pub_b64u,
        adminEd25519PubKeyB64u: pinnedAdminPub,
      });
    } catch {
      return '';
    }
  }

  private async resyncRecoveryAndEscrowAfterAccountLink(): Promise<void> {
    const tg = getTelegramWebApp();
    if (tg?.CloudStorage) {
      const synced = await this.syncTelegramTwoVaultRecoveryIfPossible().catch(() => false);
      if (synced) return;
    }
    if (
      !this.hasUserPrivateKey() ||
      !this.userPrivateKey ||
      this.userPrivateKey.byteLength !== 32 ||
      !this.meta.user_hash ||
      !this.meta.admin_escrow_x25519_pubkey ||
      !this.meta.pinned_admin_ed25519_pubkey
    ) {
      return;
    }
    try {
      const esc = await sealUserKeyEscrowV1({
        userKeyB64u: bytesToBase64Url(this.userPrivateKey),
        userHash: this.meta.user_hash,
        adminEscrowX25519PubB64u: this.meta.admin_escrow_x25519_pubkey,
        adminEd25519PubKeyB64u: this.meta.pinned_admin_ed25519_pubkey,
        keyVersion: 1,
      });
      await this.fetchWithKeyringAuth('/api/v1/recovery/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          escrow_user_key_b64u: esc.envelopeB64u,
        }),
      });
    } catch {
      // Optional background escrow re-seal must never disrupt user session
    }
  }

  private parseTp1sTokenPayload(
    token: string
  ): { uh?: string; u?: string; role?: string; r?: string; exp?: number; guest?: boolean; is_guest?: boolean; gp?: string } | null {
    const clean = String(token || '').trim();
    if (!clean.startsWith('tp1s.')) return null;
    const parts = clean.split('.');
    if (parts.length !== 3 || !parts[1]) return null;
    try {
      const jsonStr = new TextDecoder().decode(base64UrlToBytes(parts[1]));
      const parsed = JSON.parse(jsonStr) as {
        uh?: string;
        u?: string;
        role?: string;
        r?: string;
        exp?: number;
        guest?: boolean;
        is_guest?: boolean;
        gp?: string;
      };
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  private hasValidNonBrSessionToken(): boolean {
    const payload = this.parseTp1sTokenPayload(this.sessionToken);
    if (!payload || payload.guest || payload.is_guest) return false;
    if (typeof payload.gp === 'string' && payload.gp.trim().length > 0) return false;
    const uh = String(payload.uh || payload.u || '').trim();
    if (!uh || this.isBrowserPlaceholderUserHash(uh)) return false;
    const exp = Number(payload.exp || 0);
    return Number.isFinite(exp) && exp > this.getServerNowMs() + 30_000;
  }

  public async linkBrowserAccountToTelegram(params: {
    initData?: string;
    webSessionToken?: string;
    sessionToken?: string;
  }): Promise<{
    ok: boolean;
    linked?: boolean;
    already_linked?: boolean;
    previous_user_hash?: string;
    user_hash?: string;
    role?: UserRole;
    session_token?: string;
    status?: number;
    error?: string;
    message?: string;
  }> {
    if (!this.isBrowserPlaceholderUserHash(this.meta.user_hash)) {
      return { ok: false, error: 'LOCAL_ACCOUNT_NOT_BROWSER_PLACEHOLDER' };
    }
    const dev = await this.ensureDeviceKeypair();
    const initData = String(params.initData || '').trim();
    const webSessionToken = String(params.webSessionToken || '').trim();
    const nonBrSessionToken = String(params.sessionToken || '').trim();
    if (!initData && !webSessionToken && !nonBrSessionToken) {
      return { ok: false, error: 'MISSING_TELEGRAM_PROOF' };
    }

    const regMacB64u = await this.computeOptionalDeviceRegMacB64u(dev);
    const bodyObj: Record<string, string> = {};
    if (initData) bodyObj.init_data = initData;
    if (webSessionToken && !webSessionToken.startsWith('tp1s.')) {
      bodyObj.tma_session_token = webSessionToken;
    }
    if (nonBrSessionToken && nonBrSessionToken.startsWith('tp1s.')) {
      bodyObj.session_token = nonBrSessionToken;
    }
    if (regMacB64u) {
      bodyObj.reg_mac_b64u = regMacB64u;
    }
    const bodyStr = JSON.stringify(bodyObj);
    const devAuthHdrs = this.buildPureBrowserDeviceAuthHeaders(
      'POST',
      '/api/v1/account/link-telegram',
      bodyStr
    );
    if (!devAuthHdrs) {
      return { ok: false, error: 'MISSING_DEVICE_SIGNING_KEY' };
    }

    const hdrs: Record<string, string> = {
      'Content-Type': 'application/json',
      ...devAuthHdrs,
      'X-Device-Id': dev.device_id,
    };
    if (initData) {
      hdrs['X-Telegram-Init-Data'] = initData;
    }
    if (webSessionToken && !webSessionToken.startsWith('tp1s.')) {
      hdrs['X-TMA-Session'] = webSessionToken;
    }
    if (nonBrSessionToken && nonBrSessionToken.startsWith('tp1s.')) {
      hdrs['Authorization'] = `Bearer ${nonBrSessionToken}`;
      hdrs['X-Teleport-Session'] = nonBrSessionToken;
    }

    const res = await fetch('/api/v1/account/link-telegram', {
      method: 'POST',
      headers: hdrs,
      body: bodyStr,
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      linked?: boolean;
      already_linked?: boolean;
      previous_user_hash?: string;
      user_hash?: string;
      role?: UserRole;
      is_vip?: boolean;
      session_token?: string;
      error?: string;
      message?: string;
    } | null;

    if (!res.ok || !data || !data.ok || !data.user_hash) {
      const errCode = String(data?.error || 'LINK_TELEGRAM_FAILED').trim();
      const errMsg = String(data?.message || '').trim() || translateDeviceErrorToGerman(errCode);
      return {
        ok: false,
        status: res.status,
        error: errCode,
        message: errMsg,
      };
    }

    const previousUserHash = this.meta.user_hash;
    this.meta.user_hash = data.user_hash;
    this.lastBootstrapError = null;
    if (previousUserHash && previousUserHash !== data.user_hash) {
      this.meta.migrated_from_user_hash = previousUserHash;
    }
    if (data.role) {
      this.meta.role = data.role;
    }
    if (typeof data.is_vip === 'boolean') {
      this.meta.is_vip = data.is_vip;
    }
    if (
      dev.platform !== 'android_tv' &&
      this.meta.device_tier !== 'leaf' &&
      this.userPsk &&
      this.userPsk.byteLength === 32
    ) {
      const nextDevicePsk = await deriveDevicePsk(this.userPsk, data.user_hash, dev.device_id);
      if (this.devicePsk && this.devicePsk !== nextDevicePsk) {
        this.devicePsk.fill(0);
      }
      this.devicePsk = nextDevicePsk;
    }
    this.deviceRegisteredOnServer = true;
    if (regMacB64u) {
      this.deviceHasRegMacOnServer = true;
    }
    this.listDevicesCache = null;
    this.vaultConfigCache = null;
    this.envelopesTtlCache = null;
    if (data.session_token) {
      this.setSessionToken(data.session_token);
    }
    await this.persistToHardwareStorage();
    emitKeyringWindowEvent('tp:account-linked-telegram', {
      previous_user_hash: previousUserHash,
      user_hash: data.user_hash,
      role: this.meta.role,
    });
    void this.resyncRecoveryAndEscrowAfterAccountLink().catch(() => {});

    return {
      ok: true,
      linked: Boolean(data.linked),
      already_linked: Boolean(data.already_linked),
      previous_user_hash: previousUserHash,
      user_hash: data.user_hash,
      role: this.meta.role,
      session_token: data.session_token,
      status: res.status,
    };
  }

  private zeroizeUserAndAppKeys(): void {
    this.lastEnvelopesEtag = '';
    this.lastEnvelopesDeviceId = '';
    this.listDevicesCache = null;
    this.vaultConfigCache = null;
    this.envelopesTtlCache = null;
    if (this.userPrivateKey) {
      this.userPrivateKey.fill(0);
      this.userPrivateKey = null;
    }
    if (this.devicePsk) {
      this.devicePsk.fill(0);
      this.devicePsk = null;
    }
    if (this.userPsk) {
      this.userPsk.fill(0);
      this.userPsk = null;
    }
    if (this.pendingPairPsk) {
      this.pendingPairPsk.fill(0);
      this.pendingPairPsk = null;
    }
    if (this.activePairingPairPsk) {
      this.activePairingPairPsk.fill(0);
      this.activePairingPairPsk = null;
    }
    for (const bytes of this.liveAppKeys.values()) {
      bytes.fill(0);
    }
    this.liveAppKeys.clear();
  }

  private async resetKeysForAccountSwitch(nextUserHash = ''): Promise<void> {
    this.zeroizeUserAndAppKeys();
    this.meta.user_hash = String(nextUserHash || '').trim();
    this.meta.migrated_from_user_hash = undefined;
    this.meta.role = 'member';
    this.meta.is_vip = false;
    this.meta.device_tier = undefined;
    this.meta.highest_seen_key_version = 0;
    this.meta.user_key_version = 1;
    this.meta.db_epoch_id = '';
    this.meta.r2_snapshot_public_url = undefined;
    this.meta.admin_escrow_x25519_pubkey = undefined;
    this.pendingKeyRotationVersion = 0;
    this.commitPendingManualImport();
    await Promise.all([
      secureStorageRemove(KEYRING_SECURE_KEYS.KEYRING),
      secureStorageRemove(KEYRING_SECURE_KEYS.USER_KEY),
      secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
      secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
    ]).catch(() => {});
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      try {
        window.dispatchEvent(
          new CustomEvent('tp:v1-account-switched', { detail: { nextUserHash: this.meta.user_hash } })
        );
      } catch {
        // ignore
      }
    }
  }

  private async clearPendingPairPsk(): Promise<void> {
    if (this.pendingPairPsk) {
      this.pendingPairPsk.fill(0);
      this.pendingPairPsk = null;
    }
    await secureStorageRemove(KEYRING_SECURE_KEYS.PENDING_PAIR_PSK).catch(() => {});
  }

  private serializeSafeMetaForDeviceStorage(): string {
    // Never write plaintext Telegram api_hash into DeviceStorage / localStorage fallback
    const safeMeta: TeleportKeyringMeta = {
      ...this.meta,
      api_hash: '',
    };
    return JSON.stringify(safeMeta);
  }

  public isExplicitLogoutActive(): boolean {
    if (typeof window !== 'undefined') {
      const w = window as unknown as { _tpExplicitLogoutActive?: boolean };
      if (w._tpExplicitLogoutActive === true) return true;
    }
    try {
      if (typeof sessionStorage !== 'undefined' && sessionStorage.getItem('tp_explicit_logout_v1') === '1') {
        return true;
      }
    } catch (_e) {}
    return false;
  }

  private clearExplicitLogoutState(): void {
    if (typeof window !== 'undefined') {
      const w = window as unknown as { _tpExplicitLogoutActive?: boolean };
      w._tpExplicitLogoutActive = false;
    }
    try {
      if (typeof sessionStorage !== 'undefined') {
        sessionStorage.removeItem('tp_explicit_logout_v1');
      }
    } catch (_e) {}
  }

  /**
   * Clears user-bound V1 session & cryptographic key material from RAM and storage on explicit logout,
   * so reload cannot silently re-authenticate the logged-out user via Ed25519 challenge-response
   * and switching accounts cannot bleed keys between users.
   */
  public async clearUserSession(opts: { clearDeviceKeys?: boolean; preserveRevokedFlag?: boolean } = {}): Promise<void> {
    this.sessionMutationEpoch++;
    this.stopNewDevicePairingPoll();
    this.stopLivePairingPoll();
    this.activeLivePairingTicket = null;
    this.pendingLivePairingTofuApproval = null;
    this.activePairingLookup = null;
    this.activeTvPairingState = null;
    this.initDataExchanged = false;
    this.deviceRegisteredOnServer = opts.preserveRevokedFlag ? false : null;
    this.deviceHasRegMacOnServer = null;
    this.activeDeviceCountOnServer = null;
    if (!opts.preserveRevokedFlag) {
      this.deviceRevoked = false;
      this.deviceRevokedInFlight = null;
    } else {
      this.deviceRevoked = true;
    }
    this.pendingKeyRotationVersion = 0;
    this.lastBootstrapError = null;
    this.lastSelfEnvelopesResult = null;
    this.lastTofuMismatch = null;
    this.lastSessionExpiredEmitAt = 0;
    this.lastEnvelopesEtag = '';
    this.lastEnvelopesDeviceId = '';
    this.listDevicesCache = null;
    this.listDevicesInFlight = null;
    this.reauthInFlight = null;
    this.refreshEnvelopesInFlight = null;
    this.tag0BootstrapInFlight = null;
    this.clearPendingInviteBootstrap();
    this.clearPendingInviteToken();
    this.serverAdminPubKeyPrecheckCache = null;
    this.serverAdminPubKeyPrecheckInFlight = null;
    this.vaultConfigInFlight = null;
    this.vaultConfigCache = null;
    this.envelopesTtlCache = null;
    this.setSessionToken('');
    try {
      localStorage.removeItem('tp_v1_session_token');
      const legacySess = localStorage.getItem('tma_session_token');
      if (legacySess && legacySess.startsWith('tp1s.')) {
        localStorage.removeItem('tma_session_token');
      }
    } catch (_e) {}
    this.zeroizeUserAndAppKeys();
    if (opts.clearDeviceKeys) {
      this.deviceKeys = null;
      if (this.deviceEd25519PrivKey) {
        this.deviceEd25519PrivKey.fill(0);
        this.deviceEd25519PrivKey = null;
      }
      if (this.deviceX25519PrivKey) {
        this.deviceX25519PrivKey.fill(0);
        this.deviceX25519PrivKey = null;
      }
    }
    this.meta = {
      ...this.meta,
      db_epoch_id: '',
      highest_seen_key_version: 0,
      user_key_version: 1,
      user_hash: '',
      migrated_from_user_hash: undefined,
      role: 'member',
      is_vip: false,
      device_tier: undefined,
      admin_escrow_x25519_pubkey: undefined,
      api_hash: '',
      updated_at: Date.now(),
    };
    await Promise.all([
      secureStorageRemove(KEYRING_SECURE_KEYS.KEYRING),
      secureStorageRemove(KEYRING_SECURE_KEYS.USER_KEY),
      secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
      secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
      secureStorageRemove(KEYRING_SECURE_KEYS.PENDING_PAIR_PSK),
      opts.clearDeviceKeys ? secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_KEYS) : Promise.resolve(),
      deviceStorageSet(KEYRING_META_KEY, this.serializeSafeMetaForDeviceStorage()),
    ]);
    this.broadcastKeyringSyncMessage('session_cleared');
  }

  /**
   * Explicit, user-confirmed full local keyring & TOFU-pin wipe (only invoked after deliberate
   * 2-step user confirmation via `executeFullLocalSessionResetClient`, never silently).
   */
  public async clearAllLocalData(): Promise<void> {
    this.sessionMutationEpoch++;
    this.meta.pinned_admin_ed25519_pubkey = '';
    this.meta.beacon_chat_id = '';
    await this.clearUserSession({ clearDeviceKeys: true });
    this.clearPendingInviteToken();
    this.meta = {
      db_epoch_id: '',
      highest_seen_key_version: 0,
      user_key_version: 1,
      pinned_admin_ed25519_pubkey: '',
      user_hash: '',
      role: 'member',
      beacon_chat_id: '',
      api_id: 0,
      api_hash: '',
      active_bot_username: '',
      origins: [],
      updated_at: 0,
    };
    this.commitPendingManualImport();
    this.lastTofuMismatch = null;
    this.initialized = false;
    this.initInFlight = null;
    await deviceStorageRemove(KEYRING_META_KEY).catch(() => {});
    await closeKeyringIdb();
  }

  public getMeta(): Readonly<TeleportKeyringMeta> {
    return this.meta;
  }

  public getDeviceId(): string {
    return this.deviceKeys?.device_id || '';
  }

  public getDeviceKeys(): Readonly<TeleportDeviceKeys> | null {
    return this.deviceKeys;
  }

  public getHighestSeenKeyVersion(): number {
    return this.meta.highest_seen_key_version;
  }

  public getAdminKeyFingerprintInfo(explicitPubKeyB64u?: string): {
    publicKeyB64u: string;
    shortFingerprint: string;
  } {
    const pub = String(explicitPubKeyB64u || this.meta.pinned_admin_ed25519_pubkey || '').trim();
    return {
      publicKeyB64u: pub,
      shortFingerprint: pub ? formatAdminPubKeyShortFingerprint(pub) : '',
    };
  }

  public getUserKeyVersion(): number {
    const raw = Number(this.meta.user_key_version || 1);
    return Number.isSafeInteger(raw) && raw >= 1 ? raw : 1;
  }

  public getPinnedAdminPubKey(): string {
    return this.meta.pinned_admin_ed25519_pubkey;
  }

  public hasUserPrivateKey(): boolean {
    return Boolean(this.userPrivateKey && this.userPrivateKey.byteLength === 32);
  }

  public getUserPrivateKey(): Uint8Array {
    if (!this.userPrivateKey || this.userPrivateKey.byteLength !== 32) {
      throw new Error('User-Private-Key ist auf diesem Gerät noch nicht entsperrt.');
    }
    return this.userPrivateKey;
  }

  public getUserPsk(): Uint8Array | null {
    return this.userPsk && this.userPsk.byteLength === 32 ? this.userPsk.slice() : null;
  }

  public getLiveAppKey(keyVersion?: number): { keyVersion: number; keyBytes: Uint8Array } {
    const targetKv = keyVersion ?? this.meta.highest_seen_key_version;
    const keyBytes = this.liveAppKeys.get(targetKv);
    if (!keyBytes || keyBytes.byteLength !== 32) {
      throw new Error(`Live-App-Key v${targetKv} fehlt im lokalen Keyring.`);
    }
    return { keyVersion: targetKv, keyBytes };
  }

  public getAllLiveAppKeysMap(): Map<number, Uint8Array> {
    return new Map(this.liveAppKeys);
  }

  public hasLiveAppKey(keyVersion?: number): boolean {
    if (typeof keyVersion === 'number' && Number.isSafeInteger(keyVersion) && keyVersion >= 1) {
      const k = this.liveAppKeys.get(keyVersion);
      return Boolean(k && k.byteLength === 32);
    }
    for (const k of this.liveAppKeys.values()) {
      if (k && k.byteLength === 32) return true;
    }
    return false;
  }

  public onLiveAppKeyAvailable(
    listener: (event: LiveAppKeyAvailabilityEvent) => void
  ): () => void {
    this.liveAppKeyListeners.add(listener);
    return () => {
      this.liveAppKeyListeners.delete(listener);
    };
  }

  private emitLiveAppKeyAvailable(source: string): void {
    const keyVersions: number[] = [];
    for (const [kv, bytes] of this.liveAppKeys.entries()) {
      if (Number.isSafeInteger(kv) && kv >= 1 && bytes && bytes.byteLength === 32) {
        keyVersions.push(kv);
      }
    }
    if (keyVersions.length === 0) return;
    keyVersions.sort((a, b) => a - b);
    const highestKeyVersion = keyVersions[keyVersions.length - 1] || 0;
    const sig = `${keyVersions.join(',')}#${this.liveAppKeyMutationEpoch}`;
    this.lastEmittedLiveAppKeySig = sig;
    // Zero-Leak: Event payload contains ONLY key version numbers and source tag, never key material!
    const detail: LiveAppKeyAvailabilityEvent = {
      keyVersions,
      highestKeyVersion,
      source,
    };
    for (const listener of Array.from(this.liveAppKeyListeners)) {
      try {
        listener(detail);
      } catch (_e) {}
    }
    if (typeof window !== 'undefined') {
      try {
        window.dispatchEvent(new CustomEvent('tp:v1-live-app-key-available', { detail }));
      } catch (_e) {}
    }
  }

  // --------------------------------------------------------------------------
  // Hardware Storage Load & Persist (Bot API 9.0+ SecureStorage + DeviceStorage)
  // --------------------------------------------------------------------------

  public async loadFromHardwareStorage(): Promise<void> {
    try {
      const savedV1 = String(localStorage.getItem(KEYRING_SESSION_KEY) || '').trim();
      const savedLegacy = String(localStorage.getItem('tma_session_token') || '').trim();
      const savedSession = savedV1 || (savedLegacy.startsWith('tp1s.') ? savedLegacy : '');
      if (savedSession) this.sessionToken = savedSession;
    } catch (_e) {}

    const [
      rawKeyringJson,
      rawUserKeyB64u,
      rawDeviceKeysJson,
      rawMetaJson,
      rawDevicePskB64u,
      rawUserPskB64u,
      rawPendingPairPskB64u,
    ] = await Promise.all([
      secureStorageGet(KEYRING_SECURE_KEYS.KEYRING),
      secureStorageGet(KEYRING_SECURE_KEYS.USER_KEY),
      secureStorageGet(KEYRING_SECURE_KEYS.DEVICE_KEYS),
      deviceStorageGet(KEYRING_META_KEY),
      secureStorageGet(KEYRING_SECURE_KEYS.DEVICE_PSK),
      secureStorageGet(KEYRING_SECURE_KEYS.USER_PSK),
      secureStorageGet(KEYRING_SECURE_KEYS.PENDING_PAIR_PSK),
    ]);

    if (rawMetaJson) {
      try {
        const parsedMeta = JSON.parse(rawMetaJson) as Partial<TeleportKeyringMeta>;
        this.meta = {
          ...this.meta,
          ...parsedMeta,
          highest_seen_key_version: Math.max(
            0,
            Number(parsedMeta.highest_seen_key_version || 0)
          ),
          user_key_version: Math.max(
            1,
            Math.floor(Number(parsedMeta.user_key_version || 1))
          ),
          origins: Array.isArray(parsedMeta.origins) ? parsedMeta.origins : [],
        };
      } catch (_e) {}
    }

    if (rawKeyringJson) {
      try {
        const mapObj = JSON.parse(rawKeyringJson) as Record<string, string>;
        for (const [kvStr, keyB64u] of Object.entries(mapObj)) {
          const kv = Number(kvStr);
          if (Number.isSafeInteger(kv) && kv >= 1 && typeof keyB64u === 'string') {
            const bytes = base64UrlToBytes(keyB64u);
            if (bytes.byteLength === 32 && !isAllZeroBytes(bytes)) {
              const prev = this.liveAppKeys.get(kv);
              if (prev && prev !== bytes) prev.fill(0);
              this.liveAppKeys.set(kv, bytes);
              if (kv > this.meta.highest_seen_key_version) {
                this.meta.highest_seen_key_version = kv;
              }
            } else {
              bytes.fill(0);
            }
          }
        }
      } catch (_e) {}
    }

    if (rawUserKeyB64u) {
      try {
        const uBytes = base64UrlToBytes(rawUserKeyB64u);
        if (uBytes.byteLength === 32 && !isAllZeroBytes(uBytes)) {
          if (this.userPrivateKey && this.userPrivateKey !== uBytes) {
            this.userPrivateKey.fill(0);
          }
          this.userPrivateKey = uBytes;
        } else {
          uBytes.fill(0);
        }
      } catch (_e) {}
    }

    if (rawDevicePskB64u) {
      try {
        const pskBytes = base64UrlToBytes(rawDevicePskB64u);
        if (pskBytes.byteLength === 32 && !isAllZeroBytes(pskBytes)) {
          if (this.devicePsk && this.devicePsk !== pskBytes) this.devicePsk.fill(0);
          this.devicePsk = pskBytes;
        } else {
          pskBytes.fill(0);
        }
      } catch (_e) {}
    }

    if (rawUserPskB64u) {
      try {
        const uPskBytes = base64UrlToBytes(rawUserPskB64u);
        if (uPskBytes.byteLength === 32 && !isAllZeroBytes(uPskBytes)) {
          if (this.userPsk && this.userPsk !== uPskBytes) this.userPsk.fill(0);
          this.userPsk = uPskBytes;
        } else {
          uPskBytes.fill(0);
        }
      } catch (_e) {}
    }

    if (rawPendingPairPskB64u) {
      try {
        const pairBytes = base64UrlToBytes(rawPendingPairPskB64u);
        if (pairBytes.byteLength === 32 && !isAllZeroBytes(pairBytes)) {
          if (this.pendingPairPsk && this.pendingPairPsk !== pairBytes) this.pendingPairPsk.fill(0);
          this.pendingPairPsk = pairBytes;
        } else {
          pairBytes.fill(0);
        }
      } catch (_e) {}
    }

    if (rawDeviceKeysJson) {
      try {
        const parsedDev = JSON.parse(rawDeviceKeysJson) as Partial<TeleportDeviceKeys> & {
          ed25519_priv_b64u?: string;
          x25519_priv_b64u?: string;
        };
        if (
          parsedDev &&
          parsedDev.device_id &&
          parsedDev.ed25519_priv_b64u &&
          parsedDev.x25519_priv_b64u &&
          parsedDev.ed25519_pub_b64u &&
          parsedDev.x25519_pub_b64u &&
          parsedDev.enc_key_sig_b64u
        ) {
          let edPriv: Uint8Array | null = null;
          let xPriv: Uint8Array | null = null;
          let transferred = false;
          try {
            edPriv = base64UrlToBytes(parsedDev.ed25519_priv_b64u);
            xPriv = base64UrlToBytes(parsedDev.x25519_priv_b64u);
            if (
              edPriv.byteLength === 32 &&
              !isAllZeroBytes(edPriv) &&
              xPriv.byteLength === 32 &&
              !isAllZeroBytes(xPriv)
            ) {
              if (this.deviceEd25519PrivKey && this.deviceEd25519PrivKey !== edPriv) {
                this.deviceEd25519PrivKey.fill(0);
              }
              if (this.deviceX25519PrivKey && this.deviceX25519PrivKey !== xPriv) {
                this.deviceX25519PrivKey.fill(0);
              }
              this.deviceEd25519PrivKey = edPriv;
              this.deviceX25519PrivKey = xPriv;
              transferred = true;
              const detectedNow = detectClientPlatform();
              const loadedName = String(parsedDev.device_name || '').trim();
              const resolvedDeviceName = !isGenericLegacyDeviceName(loadedName)
                ? loadedName
                : detectedNow.deviceName;
              this.deviceKeys = {
                device_id: parsedDev.device_id,
                platform: parsedDev.platform || detectedNow.platform,
                device_name: resolvedDeviceName,
                ed25519_pub_b64u: parsedDev.ed25519_pub_b64u,
                x25519_pub_b64u: parsedDev.x25519_pub_b64u,
                enc_key_sig_b64u: parsedDev.enc_key_sig_b64u,
                created_at: Number(parsedDev.created_at || Date.now()),
              };
            }
          } finally {
            if (!transferred) {
              edPriv?.fill(0);
              xPriv?.fill(0);
            }
          }
        }
      } catch (_e) {}
    }
  }

  private getDeviceEd25519PrivKey(): Uint8Array {
    if (!this.deviceEd25519PrivKey || this.deviceEd25519PrivKey.byteLength !== 32) {
      throw new Error('Device Ed25519 private key is not initialized.');
    }
    return this.deviceEd25519PrivKey;
  }

  private getDeviceX25519PrivKey(): Uint8Array {
    if (!this.deviceX25519PrivKey || this.deviceX25519PrivKey.byteLength !== 32) {
      throw new Error('Device X25519 private key is not initialized.');
    }
    return this.deviceX25519PrivKey;
  }

  public async persistToHardwareStorage(): Promise<void> {
    const keyringObj: Record<string, string> = {};
    for (const [kv, bytes] of this.liveAppKeys.entries()) {
      keyringObj[String(kv)] = bytesToBase64Url(bytes);
      if (kv > this.meta.highest_seen_key_version) {
        this.meta.highest_seen_key_version = kv;
      }
    }

    if (typeof window !== 'undefined' && window.location?.origin) {
      if (!this.meta.origins.includes(window.location.origin)) {
        this.meta.origins.push(window.location.origin);
      }
    }
    this.meta.updated_at = Date.now();

    const tasks: Promise<void>[] = [
      deviceStorageSet(KEYRING_META_KEY, this.serializeSafeMetaForDeviceStorage()),
    ];
    // Never overwrite persisted Live-App-Keys with an empty `{}` object during init/refresh races
    // (secureStorageSet also cleans up IndexedDB backup copies when writing `{}`!).
    // Explicit logout/revocation/wipe paths call secureStorageRemove(KEYRING_SECURE_KEYS.KEYRING) directly.
    if (this.liveAppKeys.size > 0) {
      tasks.push(secureStorageSet(KEYRING_SECURE_KEYS.KEYRING, JSON.stringify(keyringObj)));
    }

    if (this.userPrivateKey && this.userPrivateKey.byteLength === 32) {
      tasks.push(
        secureStorageSet(KEYRING_SECURE_KEYS.USER_KEY, bytesToBase64Url(this.userPrivateKey))
      );
    }
    if (this.devicePsk && this.devicePsk.byteLength === 32) {
      tasks.push(
        secureStorageSet(KEYRING_SECURE_KEYS.DEVICE_PSK, bytesToBase64Url(this.devicePsk))
      );
    }
    if (this.userPsk && this.userPsk.byteLength === 32) {
      tasks.push(
        secureStorageSet(KEYRING_SECURE_KEYS.USER_PSK, bytesToBase64Url(this.userPsk))
      );
    }
    if (
      this.deviceKeys &&
      this.deviceEd25519PrivKey &&
      this.deviceEd25519PrivKey.byteLength === 32 &&
      this.deviceX25519PrivKey &&
      this.deviceX25519PrivKey.byteLength === 32
    ) {
      tasks.push(
        secureStorageSet(
          KEYRING_SECURE_KEYS.DEVICE_KEYS,
          JSON.stringify({
            ...this.deviceKeys,
            ed25519_priv_b64u: bytesToBase64Url(this.deviceEd25519PrivKey),
            x25519_priv_b64u: bytesToBase64Url(this.deviceX25519PrivKey),
          })
        )
      );
    }

    await Promise.all(tasks);
    if (!this.suppressLiveAppKeyEmit && this.hasLiveAppKey()) {
      const keyVersions = Array.from(this.liveAppKeys.keys()).sort((a, b) => a - b);
      const sig = `${keyVersions.join(',')}#${this.liveAppKeyMutationEpoch}`;
      if (sig !== this.lastEmittedLiveAppKeySig) {
        this.emitLiveAppKeyAvailable('persist');
      }
    }
  }

  public async ensureDeviceKeypair(): Promise<TeleportDeviceKeys> {
    await this.init();
    if (
      this.deviceKeys &&
      this.deviceEd25519PrivKey &&
      this.deviceEd25519PrivKey.byteLength === 32 &&
      this.deviceX25519PrivKey &&
      this.deviceX25519PrivKey.byteLength === 32
    ) {
      if (isGenericLegacyDeviceName(this.deviceKeys.device_name)) {
        const detectedNow = detectClientPlatform();
        if (detectedNow.deviceName && detectedNow.deviceName !== this.deviceKeys.device_name) {
          this.deviceKeys = {
            ...this.deviceKeys,
            device_name: detectedNow.deviceName,
          };
          void this.persistToHardwareStorage().catch(() => {});
        }
      }
      return this.deviceKeys;
    }
    let edPriv: Uint8Array | null = null;
    let xPriv: Uint8Array | null = null;
    let transferred = false;
    try {
      edPriv = randomBytes(32);
      xPriv = randomBytes(32);
      const edPubB64u = bytesToBase64Url(deriveEd25519PublicKey(edPriv));
      const xPubB64u = bytesToBase64Url(deriveX25519PublicKey(xPriv));
      const device_id = generateDeviceUuid();
      const { platform, deviceName } = detectClientPlatform();
      const enc_key_sig_b64u = signDeviceEncKeyBind(
        edPriv,
        device_id,
        xPubB64u
      );
      if (this.deviceEd25519PrivKey && this.deviceEd25519PrivKey !== edPriv) {
        this.deviceEd25519PrivKey.fill(0);
      }
      if (this.deviceX25519PrivKey && this.deviceX25519PrivKey !== xPriv) {
        this.deviceX25519PrivKey.fill(0);
      }
      this.deviceEd25519PrivKey = edPriv;
      this.deviceX25519PrivKey = xPriv;
      transferred = true;
      this.deviceKeys = {
        device_id,
        platform,
        device_name: deviceName,
        ed25519_pub_b64u: edPubB64u,
        x25519_pub_b64u: xPubB64u,
        enc_key_sig_b64u,
        created_at: Date.now(),
      };
      await this.persistToHardwareStorage();
      return this.deviceKeys;
    } finally {
      if (!transferred) {
        edPriv?.fill(0);
        xPriv?.fill(0);
      }
    }
  }

  public setMonotonicLiveAppKey(keyVersion: number, keyBytes: Uint8Array | string): void {
    if (!Number.isSafeInteger(keyVersion) || keyVersion < 1) {
      throw new Error(`Ungültige key_version: ${keyVersion}`);
    }
    const isStringInput = typeof keyBytes === 'string';
    let bytes: Uint8Array | null = null;
    let transferred = false;
    try {
      bytes = isStringInput ? base64UrlToBytes(keyBytes) : keyBytes;
      if (bytes.byteLength !== 32) {
        throw new Error(`Ungültige Live-App-Key-Länge (${bytes.byteLength} Bytes).`);
      }
      if (isAllZeroBytes(bytes)) {
        throw new Error('Ungültiger Live-App-Key (All-Zero-Bytes abgelehnt).');
      }
      const prev = this.liveAppKeys.get(keyVersion);
      if (prev && prev !== bytes) {
        prev.fill(0);
      }
      this.liveAppKeys.set(keyVersion, bytes);
      transferred = true;
      this.liveAppKeyMutationEpoch++;
      if (keyVersion > this.meta.highest_seen_key_version) {
        this.meta.highest_seen_key_version = keyVersion;
      }
    } finally {
      if (isStringInput && !transferred) {
        bytes?.fill(0);
      }
    }
    if (transferred && !this.suppressLiveAppKeyEmit) {
      this.emitLiveAppKeyAvailable('set_key');
    }
  }

  /**
   * Imports a raw 32-byte Live-App-Key (43-char Base64URL or 64-char hex) locally,
   * persists it to hardware/IndexedDB storage, zeroes all temporary decode buffers,
   * and triggers automatic catalog self-resync listeners.
   */
  public async importManualLiveAppKey(
    rawKeyInput: string,
    keyVersion?: number
  ): Promise<{ keyVersion: number; highestKeyVersion: number }> {
    await this.init();
    const clean = String(rawKeyInput || '').trim();
    if (!clean) {
      throw new Error('Bitte einen gültigen 256-Bit Live-App-Key eingeben.');
    }
    const candidate = parseManualLiveAppKeyCandidate(clean);
    if (!candidate) {
      throw new Error(
        'Ungültiges Live-App-Key-Format (erwartet 43 Base64URL-/Base64-Zeichen oder 64 Hex-Zeichen).'
      );
    }
    const kv =
      keyVersion !== undefined && keyVersion !== null
        ? Number(keyVersion)
        : Number(candidate.keyVersionHint || Math.max(1, this.meta.highest_seen_key_version || 1));
    const maxAllowedKv = Math.max(1000, this.meta.highest_seen_key_version + 100);
    if (!Number.isSafeInteger(kv) || kv < 1 || kv > maxAllowedKv) {
      candidate.bytes.fill(0);
      throw new Error(
        `Ungültige Key-Version (muss eine ganze Zahl zwischen 1 und ${maxAllowedKv} sein).`
      );
    }
    const decoded = candidate.bytes;
    let committed = false;
    try {
      const prevKey = this.liveAppKeys.get(kv);
      const prevKeyBackup = prevKey ? prevKey.slice() : null;
      const prevHighestKv = this.meta.highest_seen_key_version;
      const prevIsVip = Boolean(this.meta.is_vip);
      const prevMutationEpoch = this.liveAppKeyMutationEpoch;
      const prevSuppress = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      try {
        this.liveAppKeys.set(kv, decoded);
        this.liveAppKeyMutationEpoch++;
        if (kv > this.meta.highest_seen_key_version) {
          this.meta.highest_seen_key_version = kv;
        }
        await this.persistToHardwareStorage();
        committed = true;
      } catch (persistErr) {
        if (prevKeyBackup) prevKeyBackup.fill(0);
        if (prevKey) {
          this.liveAppKeys.set(kv, prevKey);
        } else {
          this.liveAppKeys.delete(kv);
        }
        this.meta.highest_seen_key_version = prevHighestKv;
        this.liveAppKeyMutationEpoch = prevMutationEpoch;
        throw persistErr;
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppress;
      }

      if (prevKey && prevKey !== decoded) {
        prevKey.fill(0);
      }
      // Record transactional rollback snapshot so failed post-import verification never poisons the vault
      this.commitPendingManualImport();
      this.pendingManualImportRollback = {
        kv,
        prevKey: prevKeyBackup,
        prevHighestKv,
        prevIsVip,
      };
      this.broadcastKeyringSyncMessage('keyring_updated');
      this.emitLiveAppKeyAvailable('manual_import');
      return {
        keyVersion: kv,
        highestKeyVersion: this.meta.highest_seen_key_version,
      };
    } finally {
      if (!committed) {
        decoded.fill(0);
      }
    }
  }

  /**
   * Confirms the latest manual Live-App-Key import and zeroes any rollback backup bytes in RAM.
   */
  public commitPendingManualImport(): void {
    const snap = this.pendingManualImportRollback;
    if (!snap) return;
    if (snap.prevKey) {
      snap.prevKey.fill(0);
    }
    this.pendingManualImportRollback = null;
  }

  /**
   * Re-maps the currently pending manual Live-App-Key to a server-reported higher `key_version`
   * (strictly bounded and rollback-safe) when a user pasted a rotated raw key without `vN:` prefix.
   */
  public async rekeyPendingManualImportVersion(
    newKeyVersion: number
  ): Promise<{ keyVersion: number; highestKeyVersion: number } | null> {
    const snap = this.pendingManualImportRollback;
    if (!snap) return null;
    const targetKv = Number(newKeyVersion);
    const maxSafeTarget = Math.max(1, snap.prevHighestKv) + 20;
    if (
      !Number.isSafeInteger(targetKv) ||
      targetKv <= snap.kv ||
      targetKv > maxSafeTarget
    ) {
      return null;
    }
    const stagedKey = this.liveAppKeys.get(snap.kv);
    if (!stagedKey || stagedKey.byteLength !== 32) {
      return null;
    }

    const prevAtTarget = this.liveAppKeys.get(targetKv);
    const prevAtTargetBackup = prevAtTarget ? prevAtTarget.slice() : null;
    const prevHighestBeforeRekey = this.meta.highest_seen_key_version;
    const prevEpochBeforeRekey = this.liveAppKeyMutationEpoch;
    const prevSuppress = this.suppressLiveAppKeyEmit;
    this.suppressLiveAppKeyEmit = true;
    try {
      // Restore original slot
      if (snap.prevKey) {
        this.liveAppKeys.set(snap.kv, snap.prevKey);
      } else {
        this.liveAppKeys.delete(snap.kv);
      }
      // Move staged key bytes to targetKv
      this.liveAppKeys.set(targetKv, stagedKey);
      this.meta.highest_seen_key_version = Math.max(snap.prevHighestKv, targetKv);
      this.liveAppKeyMutationEpoch++;
      await this.persistToHardwareStorage();
      if (prevAtTarget && prevAtTarget !== stagedKey) {
        prevAtTarget.fill(0);
      }
      this.pendingManualImportRollback = {
        kv: targetKv,
        prevKey: prevAtTargetBackup,
        prevHighestKv: snap.prevHighestKv,
        prevIsVip: snap.prevIsVip,
      };
    } catch (err) {
      // Restore exact pre-rekey in-memory state if persistence failed
      this.liveAppKeys.set(snap.kv, stagedKey);
      if (prevAtTarget) {
        this.liveAppKeys.set(targetKv, prevAtTarget);
      } else {
        this.liveAppKeys.delete(targetKv);
      }
      this.meta.highest_seen_key_version = prevHighestBeforeRekey;
      this.liveAppKeyMutationEpoch = prevEpochBeforeRekey;
      if (prevAtTargetBackup) prevAtTargetBackup.fill(0);
      throw err;
    } finally {
      this.suppressLiveAppKeyEmit = prevSuppress;
    }
    this.broadcastKeyringSyncMessage('keyring_updated');
    this.emitLiveAppKeyAvailable('manual_import_rekey');
    return {
      keyVersion: targetKv,
      highestKeyVersion: this.meta.highest_seen_key_version,
    };
  }

  /**
   * Reverts an unverified manual Live-App-Key import (e.g. on KCOMMIT mismatch) back to the
   * exact pre-import key map, highest_seen_key_version, and is_vip state, zeroing rejected bytes.
   */
  public async rollbackPendingManualImport(): Promise<boolean> {
    const snap = this.pendingManualImportRollback;
    if (!snap) return false;
    this.pendingManualImportRollback = null;

    const rejectedKey = this.liveAppKeys.get(snap.kv);
    const prevSuppress = this.suppressLiveAppKeyEmit;
    this.suppressLiveAppKeyEmit = true;
    try {
      if (snap.prevKey) {
        this.liveAppKeys.set(snap.kv, snap.prevKey);
      } else {
        this.liveAppKeys.delete(snap.kv);
      }
      this.meta.highest_seen_key_version = snap.prevHighestKv;
      this.meta.is_vip = snap.prevIsVip;
      this.liveAppKeyMutationEpoch++;
      await this.persistToHardwareStorage();
    } finally {
      this.suppressLiveAppKeyEmit = prevSuppress;
      if (rejectedKey && rejectedKey !== snap.prevKey) {
        rejectedKey.fill(0);
      }
    }
    this.broadcastKeyringSyncMessage('keyring_updated');
    return true;
  }

  public verifyAndUpdateMonotonicKeyVersion(serverKeyVersion: number): boolean {
    if (!Number.isSafeInteger(serverKeyVersion) || serverKeyVersion < 1) return false;
    if (this.meta.highest_seen_key_version > 0 && serverKeyVersion < this.meta.highest_seen_key_version) {
      throw new KeyVersionRollbackError(
        `Sicherheitswarnung: Rollback-Angriff erkannt! Server meldet key_version=${serverKeyVersion}, lokal bekannt ist bereits v${this.meta.highest_seen_key_version}.`
      );
    }
    if (serverKeyVersion > this.meta.highest_seen_key_version) {
      this.meta.highest_seen_key_version = serverKeyVersion;
    }
    return this.liveAppKeys.has(serverKeyVersion);
  }

  private normalizeEd25519PubKeyB64u(rawKey: string): string {
    const clean = String(rawKey || '').trim();
    if (!clean) return '';
    let keyBytes: Uint8Array;
    if (/^[0-9a-fA-F]{64}$/.test(clean)) {
      keyBytes = new Uint8Array(32);
      for (let i = 0; i < 32; i++) {
        keyBytes[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
      }
    } else {
      keyBytes = base64UrlToBytes(clean);
    }
    if (keyBytes.byteLength !== 32) {
      throw new Error('Ungültiger admin_ed25519_pubkey vom Server (nicht 32 Bytes).');
    }
    return bytesToBase64Url(keyBytes);
  }

  private async fetchServerAdminPubKeyForInvitePrecheck(
    dev?: TeleportDeviceKeys
  ): Promise<string> {
    const PRECHECK_CACHE_TTL_MS = 60_000;
    const nowMs = Date.now();
    if (
      this.serverAdminPubKeyPrecheckCache &&
      this.serverAdminPubKeyPrecheckCache.pubKeyB64u &&
      (nowMs - this.serverAdminPubKeyPrecheckCache.fetchedAt) < PRECHECK_CACHE_TTL_MS
    ) {
      return this.serverAdminPubKeyPrecheckCache.pubKeyB64u;
    }

    const readCachedServerAdminKey = (requireFresh: boolean): string => {
      try {
        if (typeof window === 'undefined') return '';
        const st = (window as unknown as {
          _tpServerTgApiConfigState?: {
            fetched?: boolean;
            fetchedAt?: number;
            admin_ed25519_pubkey?: string;
          };
        })._tpServerTgApiConfigState;
        if (
          st &&
          st.fetched &&
          typeof st.admin_ed25519_pubkey === 'string' &&
          st.admin_ed25519_pubkey.trim()
        ) {
          if (requireFresh && (!st.fetchedAt || (nowMs - st.fetchedAt) >= PRECHECK_CACHE_TTL_MS)) {
            return '';
          }
          return this.normalizeEd25519PubKeyB64u(st.admin_ed25519_pubkey);
        }
      } catch (_e) {}
      return '';
    };

    // Spare Cloudflare Free Worker & D1 budget if /api/tma/vault/config was just fetched in this session
    const freshCached = readCachedServerAdminKey(true);
    if (freshCached) {
      this.serverAdminPubKeyPrecheckCache = { pubKeyB64u: freshCached, fetchedAt: nowMs };
      return freshCached;
    }

    if (this.serverAdminPubKeyPrecheckInFlight) {
      return this.serverAdminPubKeyPrecheckInFlight;
    }

    const task = (async (): Promise<string> => {
      try {
        const headers: Record<string, string> = { Accept: 'application/json' };
        const tgInitData = getTelegramWebApp()?.initData || '';
        const rawTok = String(this.sessionToken || '').trim();
        // /api/tma/vault/config only accepts V1 tp1s.* sessions or X-Telegram-Init-Data — never fire doomed 401 requests
        const validV1Tok = rawTok.startsWith('tp1s.') ? rawTok : '';
        if (validV1Tok) {
          headers['Authorization'] = `Bearer ${validV1Tok}`;
          headers['X-Teleport-Session'] = validV1Tok;
        }
        if (tgInitData) {
          headers['X-Telegram-Init-Data'] = tgInitData;
        }
        if (!validV1Tok && !tgInitData) {
          return readCachedServerAdminKey(false);
        }
        if (dev?.device_id) {
          headers['X-Device-Id'] = dev.device_id;
        }
        const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 4500) : null;
        let res: Response;
        try {
          res = await fetch('/api/tma/vault/config', {
            method: 'GET',
            headers,
            cache: 'no-store',
            signal: ctrl ? ctrl.signal : undefined,
          });
        } finally {
          if (timer) clearTimeout(timer);
        }
        if (!res.ok) return readCachedServerAdminKey(false);
        const data = (await res.json().catch(() => null)) as {
          ok?: boolean;
          admin_ed25519_pubkey?: string;
        } | null;
        if (!data || data.ok === false || !data.admin_ed25519_pubkey) {
          return readCachedServerAdminKey(false);
        }
        const normalized = this.normalizeEd25519PubKeyB64u(data.admin_ed25519_pubkey);
        if (normalized) {
          this.serverAdminPubKeyPrecheckCache = { pubKeyB64u: normalized, fetchedAt: Date.now() };
        }
        return normalized;
      } catch (_err) {
        return readCachedServerAdminKey(false);
      }
    })();

    this.serverAdminPubKeyPrecheckInFlight = task;
    try {
      return await task;
    } finally {
      if (this.serverAdminPubKeyPrecheckInFlight === task) {
        this.serverAdminPubKeyPrecheckInFlight = null;
      }
    }
  }

  public pinAdminEd25519PubKeyTofu(
    serverAdminPubKeyB64u: string,
    source: 'server' | 'invite' | 'recovery' = 'server'
  ): void {
    const canonicalIncoming = this.normalizeEd25519PubKeyB64u(serverAdminPubKeyB64u);
    if (!canonicalIncoming) return;
    if (!this.meta.pinned_admin_ed25519_pubkey) {
      this.meta.pinned_admin_ed25519_pubkey = canonicalIncoming;
      this.lastTofuMismatch = null;
      return;
    }
    let canonicalPinned = this.meta.pinned_admin_ed25519_pubkey;
    try {
      canonicalPinned = this.normalizeEd25519PubKeyB64u(this.meta.pinned_admin_ed25519_pubkey);
      if (canonicalPinned !== this.meta.pinned_admin_ed25519_pubkey) {
        this.meta.pinned_admin_ed25519_pubkey = canonicalPinned;
      }
    } catch (_e) {}
    if (canonicalPinned !== canonicalIncoming) {
      const pinnedFp = formatAdminPubKeyShortFingerprint(canonicalPinned);
      const incomingFp = formatAdminPubKeyShortFingerprint(canonicalIncoming);
      this.lastTofuMismatch = {
        pinnedShort: pinnedFp,
        incomingShort: incomingFp,
        pinnedAdminPubKeyB64u: canonicalPinned,
        incomingAdminPubKeyB64u: canonicalIncoming,
        reason: 'TOFU_ADMIN_KEY_MISMATCH',
        source,
        detectedAt: Date.now(),
      };
      throw new TofuViolationError(
        `TOFU-Sicherheitsalarm (Admin-Key-Mismatch): Lokal gespeichert: ${pinnedFp} vs. Server / neuer Code: ${incomingFp}`,
        'TOFU_ADMIN_KEY_MISMATCH',
        {
          reason: 'TOFU_ADMIN_KEY_MISMATCH',
          pinnedFingerprint: pinnedFp,
          incomingFingerprint: incomingFp,
          pinnedAdminPubKeyB64u: canonicalPinned,
          incomingAdminPubKeyB64u: canonicalIncoming,
          source,
        }
      );
    }
    this.lastTofuMismatch = null;
  }

  public pinBeaconChatIdTofu(serverBeaconChatId: string): void {
    const clean = String(serverBeaconChatId || '').trim();
    if (!clean) return;
    const existing = String(this.meta.beacon_chat_id || '').trim();
    if (existing && existing !== clean) {
      throw new TofuViolationError(
        `TOFU-Sicherheitsalarm: Die gepinnte beacon_chat_id hat sich unerwartet geändert (${existing} != ${clean})!`,
        'TOFU_VIOLATION',
        {
          reason: 'TOFU_BEACON_MISMATCH',
        }
      );
    }
    this.meta.beacon_chat_id = clean;
  }

  // --------------------------------------------------------------------------
  // 1. Health / Server-Time-Offset + Authenticated Fetch with 1x 401 Retry
  //    & Automatic 409 KEY_VERSION_STALE Self-Envelope Refresh
  // --------------------------------------------------------------------------

  private static readonly CLOCK_SKEW_WARN_THRESHOLD_MS = 180_000;

  private evaluateClockSkewAndEmit(source: string, forceEmit = false): void {
    const absMs = Math.abs(this.serverTimeOffsetMs);
    const isSkewed = absMs > TelePortClientKeyring.CLOCK_SKEW_WARN_THRESHOLD_MS;
    const now = Date.now();
    const stateChanged = isSkewed !== this.clockSkewDetected;
    this.clockSkewDetected = isSkewed;
    if (isSkewed && (forceEmit || stateChanged || now - this.lastClockSkewEmitAt > 15_000)) {
      this.lastClockSkewEmitAt = now;
      emitKeyringWindowEvent('tp:v1-clock-skew', {
        active: true,
        offsetMs: this.serverTimeOffsetMs,
        absOffsetMs: absMs,
        skewMinutes: Math.max(3, Math.round(absMs / 60_000)),
        source,
        timestamp: now,
      });
    } else if (!isSkewed && (forceEmit || stateChanged)) {
      this.lastClockSkewEmitAt = now;
      emitKeyringWindowEvent('tp:v1-clock-skew', {
        active: false,
        offsetMs: this.serverTimeOffsetMs,
        absOffsetMs: absMs,
        skewMinutes: 0,
        source,
        timestamp: now,
      });
    }
  }

  public getClockSkewState(): {
    active: boolean;
    offsetMs: number;
    absOffsetMs: number;
    skewMinutes: number;
    clockSynced: boolean;
  } {
    const absMs = Math.abs(this.serverTimeOffsetMs);
    const active = this.clockSynced && absMs > TelePortClientKeyring.CLOCK_SKEW_WARN_THRESHOLD_MS;
    return {
      active,
      offsetMs: this.serverTimeOffsetMs,
      absOffsetMs: absMs,
      skewMinutes: active ? Math.max(3, Math.round(absMs / 60_000)) : 0,
      clockSynced: this.clockSynced,
    };
  }

  public isDeviceRevoked(): boolean {
    return this.deviceRevoked;
  }

  public getPendingKeyRotationVersion(): number {
    return this.pendingKeyRotationVersion;
  }

  public async recheckServerClock(): Promise<{
    ok: boolean;
    offsetMs: number;
    skewDetected: boolean;
    skewMinutes: number;
  }> {
    this.clockSynced = false;
    await this.syncClockOffsetOnce(true);
    this.evaluateClockSkewAndEmit('manual_recheck', true);
    const st = this.getClockSkewState();
    return {
      ok: this.clockSynced && !st.active,
      offsetMs: st.offsetMs,
      skewDetected: st.active,
      skewMinutes: st.skewMinutes,
    };
  }

  public async handleDeviceRevoked(source = 'api', detail = ''): Promise<void> {
    if (this.deviceRevokedInFlight) {
      return this.deviceRevokedInFlight;
    }
    const task = (async () => {
      this.deviceRevoked = true;
      this.pendingKeyRotationVersion = 0;
      this.deviceRegisteredOnServer = false;
      try {
        await this.clearUserSession({ clearDeviceKeys: true, preserveRevokedFlag: true });
      } catch (_wipeErr) {
        this.zeroizeUserAndAppKeys();
        this.setSessionToken('');
      }
      this.deviceRevoked = true;
      this.deviceRegisteredOnServer = false;
      // Never delete account-wide Telegram CloudStorage tp_rec_b when a single device is revoked
      this.broadcastKeyringSyncMessage('device_revoked');
      emitKeyringWindowEvent('tp:v1-device-revoked', {
        revoked: true,
        source,
        detail: detail || 'Dieses Gerät wurde abgemeldet.',
        timestamp: Date.now(),
      });
    })();
    this.deviceRevokedInFlight = task;
    try {
      await task;
    } finally {
      if (this.deviceRevokedInFlight === task) {
        this.deviceRevokedInFlight = null;
      }
    }
  }

  private resolveAllowedAndroidWorkerOrigin(): string | null {
    if (typeof window === 'undefined' || window.location?.origin !== 'https://appassets.androidplatform.net') {
      return null;
    }
    const w = window as unknown as {
      __TMA_BOOTSTRAP__?: { workerOrigin?: string };
      __TMA_BOOT?: { workerOrigin?: string };
    };
    const rawOrigin = String(
      w.__TMA_BOOTSTRAP__?.workerOrigin || w.__TMA_BOOT?.workerOrigin || ''
    ).trim();
    if (!rawOrigin || rawOrigin.includes('__TP_WORKER_ORIGIN__') || rawOrigin.includes('tp-export.invalid')) {
      return null;
    }
    try {
      const parsed = new URL(rawOrigin);
      if (parsed.protocol !== 'https:' || parsed.username || parsed.password) {
        return null;
      }
      if (!parsed.hostname || parsed.hostname === 'appassets.androidplatform.net') {
        return null;
      }
      const pinnedWorkerOrigins = Array.isArray(this.meta?.origins)
        ? this.meta.origins.filter(
            (o) => typeof o === 'string' && o.startsWith('https://') && o !== 'https://appassets.androidplatform.net'
          )
        : [];
      if (pinnedWorkerOrigins.length > 0 && !pinnedWorkerOrigins.includes(parsed.origin)) {
        return null;
      }
      return parsed.origin;
    } catch {
      return null;
    }
  }

  public async syncClockOffsetOnce(force = false): Promise<number> {
    if (this.clockSynced && !force) return this.serverTimeOffsetMs;
    try {
      const t0 = Date.now();
      const allowedWorkerOrigin = this.resolveAllowedAndroidWorkerOrigin();
      const healthUrl = allowedWorkerOrigin ? `${allowedWorkerOrigin}/health` : '/health';
      const res = await fetch(healthUrl, {
        method: 'GET',
        headers: { accept: 'application/json' },
        cache: 'no-store',
      });
      const t1 = Date.now();
      const rttHalf = Math.round((t1 - t0) / 2);
      const data = (await res.json().catch(() => null)) as { server_time_ms?: number } | null;
      if (data && typeof data.server_time_ms === 'number' && Number.isFinite(data.server_time_ms)) {
        this.serverTimeOffsetMs = Math.round(data.server_time_ms - (t1 - rttHalf));
        this.clockSynced = true;
        this.evaluateClockSkewAndEmit('health');
      } else {
        const dateHdr = res.headers.get('Date');
        if (dateHdr) {
          const parsed = Date.parse(dateHdr);
          if (Number.isFinite(parsed)) {
            this.serverTimeOffsetMs = Math.round(parsed - Date.now());
            this.clockSynced = true;
            this.evaluateClockSkewAndEmit('health_date_header');
          }
        }
      }
    } catch (_err) {
      // Offline / local fallback keeps offset 0 without touching local keys
    }
    return this.serverTimeOffsetMs;
  }

  public async fetchWithKeyringAuth(
    url: string,
    init: RequestInit = {},
    _retryCount = 0
  ): Promise<Response> {
    const opEpoch = this.sessionMutationEpoch;
    await this.init();
    if (!this.clockSynced) {
      await this.syncClockOffsetOnce();
    }

    const allowedWorkerOrigin = this.resolveAllowedAndroidWorkerOrigin();
    let effectiveUrl = url;
    let isCrossOriginReq = false;
    if (typeof window !== 'undefined' && window.location?.origin) {
      if (allowedWorkerOrigin && url.startsWith('/') && !url.startsWith('//')) {
        effectiveUrl = new URL(url, allowedWorkerOrigin).toString();
      }
      const resolvedUrl = new URL(effectiveUrl, window.location.origin);
      isCrossOriginReq = resolvedUrl.origin !== window.location.origin;
      const isAllowedOrigin =
        !isCrossOriginReq ||
        (Boolean(allowedWorkerOrigin) && resolvedUrl.origin === allowedWorkerOrigin);
      if (!isAllowedOrigin) {
        throw new Error(
          `Sicherheitsfehler: Authentifizierte Anfrage an fremden Origin blockiert (${resolvedUrl.origin}).`
        );
      }
    }

    const headers = new Headers(init.headers || {});
    if (this.sessionToken) {
      headers.set('Authorization', `Bearer ${this.sessionToken}`);
      headers.set('X-Teleport-Session', this.sessionToken);
    }
    if (this.deviceKeys?.device_id) {
      headers.set('X-Device-Id', this.deviceKeys.device_id);
      if (!this.isExplicitLogoutActive() && this.deviceEd25519PrivKey?.byteLength === 32) {
        try {
          const baseOrigin =
            allowedWorkerOrigin ||
            (typeof window !== 'undefined' && window.location?.origin
              ? window.location.origin
              : 'https://teleport.local');
          const parsedUrl = new URL(effectiveUrl, baseOrigin);
          const methodUpper = String(init.method || 'GET').toUpperCase();
          const bodyForSig =
            typeof init.body === 'string' || init.body instanceof Uint8Array
              ? init.body
              : init.body instanceof ArrayBuffer
                ? new Uint8Array(init.body)
                : undefined;
          const devAuthHdrs = this.buildPureBrowserDeviceAuthHeaders(
            methodUpper,
            parsedUrl.pathname,
            bodyForSig
          );
          if (devAuthHdrs) {
            if (!headers.has('X-TP-Timestamp')) headers.set('X-TP-Timestamp', devAuthHdrs['X-TP-Timestamp']);
            if (!headers.has('X-TP-Signature')) headers.set('X-TP-Signature', devAuthHdrs['X-TP-Signature']);
            if (devAuthHdrs['X-TP-Body-Sha256'] && !headers.has('X-TP-Body-Sha256')) {
              headers.set('X-TP-Body-Sha256', devAuthHdrs['X-TP-Body-Sha256']);
            }
            if (devAuthHdrs['X-TP-User-Hash'] && !headers.has('X-TP-User-Hash')) {
              headers.set('X-TP-User-Hash', devAuthHdrs['X-TP-User-Hash']);
            }
          }
        } catch (_sigErr) {}
      }
    }
    const tgInitData = this.isExplicitLogoutActive() ? '' : (getTelegramWebApp()?.initData || '');
    if (tgInitData && !this.sessionToken && !this.initDataExchanged && !headers.has('X-Telegram-Init-Data')) {
      headers.set('X-Telegram-Init-Data', tgInitData);
    }

    const fetchOpts: RequestInit = isCrossOriginReq
      ? { ...init, headers, credentials: 'omit' }
      : { ...init, headers };
    const res = await fetch(effectiveUrl, fetchOpts);
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return res;
    }

    // Check Date header to keep serverTimeOffsetMs accurate & detect >180s skew without wiping keys
    const dateHdr = res.headers.get('Date');
    if (dateHdr) {
      const serverMs = Date.parse(dateHdr);
      if (Number.isFinite(serverMs)) {
        this.serverTimeOffsetMs = Math.round(serverMs - Date.now());
        this.clockSynced = true;
        this.evaluateClockSkewAndEmit('response_date_header');
      }
    }

    if (res.status === 403) {
      try {
        const cloned403 = res.clone();
        const err403 = (await cloned403.json().catch(() => null)) as {
          error?: string;
          device_revoked?: boolean;
          detail?: string;
        } | null;
        if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
          return res;
        }
        const errCodeUpper = String(err403?.error || '').trim().toUpperCase();
        const isExplicitRevoked =
          errCodeUpper === 'DEVICE_REVOKED' ||
          Boolean(err403?.device_revoked) ||
          (errCodeUpper === 'DEVICE_OR_USER_REVOKED' &&
            (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true));
        if (isExplicitRevoked) {
          await this.handleDeviceRevoked(String(url || 'fetchWithKeyringAuth'), String(err403?.detail || ''));
          return res;
        }
      } catch (_e403) {}
    }

    if (res.status === 429 || res.status === 503) {
      let errCode = res.status === 429 ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE';
      let bodyRetryMs = 0;
      let errMsg = '';
      try {
        const clonedLimit = res.clone();
        const limitBody = (await clonedLimit.json().catch(() => null)) as {
          error?: string;
          message?: string;
          retry_after_ms?: number;
        } | null;
        if (limitBody?.error) errCode = String(limitBody.error).trim();
        if (limitBody?.message) errMsg = String(limitBody.message).trim();
        if (typeof limitBody?.retry_after_ms === 'number' && limitBody.retry_after_ms > 0) {
          bodyRetryMs = Math.round(limitBody.retry_after_ms);
        }
      } catch (_e) {}
      const headerRetryMs = this.parseRetryAfterHeaderMs(res.headers.get('Retry-After'));
      const isD1WriteLimit = errCode.toUpperCase().includes('D1_DAILY_WRITE_LIMIT_EXCEEDED');
      if (res.status === 429 || isD1WriteLimit || headerRetryMs > 0 || bodyRetryMs > 0) {
        const retryAfterMs = Math.max(
          headerRetryMs,
          bodyRetryMs,
          isD1WriteLimit ? 60_000 : 10_000
        );
        emitKeyringWindowEvent('tp:v1-rate-limit', {
          status: res.status,
          code: isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode,
          retryAfterMs,
          untilMs: Date.now() + retryAfterMs,
          message: errMsg || translateDeviceErrorToGerman(isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode),
          source: String(url || 'fetchWithKeyringAuth'),
        });
      }
    }

    if (res.status === 401 && _retryCount < 1) {
      await this.syncClockOffsetOnce(true);
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return res;
      }
      const reauthed = await this.reauthenticateAutomatically();
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return res;
      }
      if (reauthed) {
        this.lastSessionExpiredEmitAt = 0;
        emitKeyringWindowEvent('tp:v1-session-restored', { source: 'reauth', timestamp: Date.now() });
        return this.fetchWithKeyringAuth(url, init, _retryCount + 1);
      }
      const now = Date.now();
      if (now - this.lastSessionExpiredEmitAt > 2500) {
        this.lastSessionExpiredEmitAt = now;
        emitKeyringWindowEvent('tp:v1-session-expired', {
          status: 401,
          hadInitData: Boolean(getTelegramWebApp()?.initData),
          alreadyRetriedSilentReauth: true,
          url: String(url || ''),
          timestamp: now,
        });
      }
    } else if (res.status === 401) {
      const now = Date.now();
      if (now - this.lastSessionExpiredEmitAt > 2500) {
        this.lastSessionExpiredEmitAt = now;
        emitKeyringWindowEvent('tp:v1-session-expired', {
          status: 401,
          hadInitData: Boolean(getTelegramWebApp()?.initData),
          alreadyRetriedSilentReauth: true,
          url: String(url || ''),
          timestamp: now,
        });
      }
    }

    if (res.status === 409 && _retryCount < 1) {
      const cloned = res.clone();
      const errBody = (await cloned.json().catch(() => null)) as {
        error?: string;
        current_key_version?: number;
      } | null;
      if (errBody && errBody.error === 'KEY_VERSION_STALE') {
        const refreshed = await this.refreshSelfEnvelopes();
        if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
          return res;
        }
        const methodUpper = String(init.method || 'GET').toUpperCase();
        // Only replay body-less GET/HEAD requests directly; write endpoints must re-encrypt with the new key_version/AAD
        if (refreshed && !init.body && (methodUpper === 'GET' || methodUpper === 'HEAD')) {
          return this.fetchWithKeyringAuth(url, init, _retryCount + 1);
        }
      }
    }

    return res;
  }

  // --------------------------------------------------------------------------
  // 2. TMA Session Auth, Tag-0 First-Device & Admin Bootstrap, Standalone APK/PWA
  // --------------------------------------------------------------------------

  public async bootstrapAndAuthenticate(): Promise<{
    ok: boolean;
    mode: 'tma' | 'standalone_apk' | 'unpaired_pwa';
    user_hash?: string;
    role?: UserRole;
    needs_pairing?: boolean;
    bootstrapped_tag0?: boolean;
    bootstrap_error_code?: string | null;
    bootstrap_http_status?: number;
    bootstrap_message?: string;
  }> {
    if (typeof window !== 'undefined' && (!window.isSecureContext || !globalThis.crypto?.subtle)) {
      return {
        ok: false,
        mode: 'unpaired_pwa',
        needs_pairing: false,
      };
    }
    const opEpoch = this.sessionMutationEpoch;
    await this.init();
    await this.consumeInviteFromUrlFragment().catch((err) => {
      if (isTeleportSecurityError(err)) throw err;
      return { found: false, imported: false };
    });
    if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
      return {
        ok: false,
        mode: 'unpaired_pwa',
        needs_pairing: true,
      };
    }
    await this.syncClockOffsetOnce();
    if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
      return {
        ok: false,
        mode: 'unpaired_pwa',
        needs_pairing: true,
      };
    }
    const dev = await this.ensureDeviceKeypair();
    if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
      return {
        ok: false,
        mode: 'unpaired_pwa',
        needs_pairing: true,
      };
    }
    const tgInitData = getTelegramWebApp()?.initData || '';

    if (tgInitData && !this.initDataExchanged) {
      const tmaResult = await this.authenticateTmaSession(tgInitData, dev);
      if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
        return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
      }
      if (tmaResult.ok) {
        this.initDataExchanged = true;
        // Einmaligen Boot-Tausch in gerätesignierte V1-Session NUR abschließen, wenn dieses Gerät bereits in user_devices registriert ist
        if (this.canUseDeviceChallengeAuth()) {
          await this.authenticateStandaloneChallengeResponse().catch((err) => {
            if (isTeleportSecurityError(err)) throw err;
            return false;
          });
        }
        return tmaResult;
      }
      if (tmaResult.bootstrap_error_code) {
        return tmaResult;
      }
      // Falls initData nach langer Laufzeit abgelaufen ist, nahtlos per Ed25519-Geräte-Challenge authentifizieren (nur für registrierte Geräte)
      if (this.canUseDeviceChallengeAuth()) {
        const fallbackChallengeOk = await this.authenticateStandaloneChallengeResponse();
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
        }
        if (fallbackChallengeOk) {
          this.initDataExchanged = true;
          await this.fetchVaultConfigAndPinTofu().catch((err) => {
            if (isTeleportSecurityError(err)) throw err;
          });
          await this.refreshSelfEnvelopes().catch((err) => {
            if (isTeleportSecurityError(err)) throw err;
          });
          return {
            ok: true,
            mode: 'tma',
            user_hash: this.meta.user_hash,
            role: this.meta.role,
          };
        }
      }
      return tmaResult;
    }

    // Browser-Telegram-Login (Widget / 1-Klick Bot-Code / Passwort): gültiges tma_session_token lesen.
    // Falls lokal noch ein br_-Konto liegt, hat die Telegram-Verknüpfung IMMER Vorrang vor einer stillen br_-Challenge-Erneuerung!
    let savedWebTok = '';
    try {
      const rawTok = String(localStorage.getItem('tma_session_token') || '').trim();
      if (rawTok && !rawTok.startsWith('tp1s.')) {
        savedWebTok = rawTok;
      }
    } catch (_e) {}
    let triedSavedWebTok = false;
    if (this.isBrowserPlaceholderUserHash(this.meta.user_hash) && savedWebTok) {
      triedSavedWebTok = true;
      const webRes = await this.authenticateWebSession(savedWebTok, dev).catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
        return { ok: false as const, mode: 'tma' as const };
      });
      if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
        return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
      }
      if (webRes.ok || ('bootstrap_error_code' in webRes && webRes.bootstrap_error_code)) {
        return webRes;
      }
    }

    // Standalone-PWA (ohne Telegram.WebApp.initData) oder bereits getauschte V1-Gerätesession:
    // Prüfe, ob dieses Gerät bereits gepairt ist (inkl. Leaf-/Key-only-Geräte ohne userPrivateKey) und sich per Ed25519 Challenge-Response einloggen kann
    if (
      this.meta.user_hash &&
      (this.hasUserPrivateKey() || this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true)
    ) {
      const challengeOk = await this.authenticateStandaloneChallengeResponse();
      if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
        return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
      }
      if (challengeOk) {
        await this.fetchVaultConfigAndPinTofu().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
        });
        await this.refreshSelfEnvelopes().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
        });
        let bootstrappedTag0 = false;
        if (
          !this.isExplicitLogoutActive() &&
          opEpoch === this.sessionMutationEpoch &&
          this.meta.user_hash &&
          this.canAutoBootstrapWithPsk() &&
          (this.hasPendingInviteBootstrap() ||
            (this.deviceRegisteredOnServer === true && this.deviceHasRegMacOnServer === false))
        ) {
          const autoBindRes = await this.runTag0DeviceBootstrap({
            userHash: this.meta.user_hash,
            role: this.meta.role,
            hasExistingKeyVersion1: true,
          }).catch((err): Tag0BootstrapResult => {
            if (isTeleportSecurityError(err)) throw err;
            return {
              ok: false,
              errorCode: 'BOOTSTRAP_ERROR',
              httpStatus: 0,
              message: translateDeviceErrorToGerman(err instanceof Error ? err.message : String(err)),
            };
          });
          bootstrappedTag0 = autoBindRes.ok;
          if (bootstrappedTag0) {
            this.clearPendingInviteBootstrap();
          }
        }
        return {
          ok: true,
          mode: 'standalone_apk',
          user_hash: this.meta.user_hash,
          role: this.meta.role,
          bootstrapped_tag0: bootstrappedTag0,
        };
      }
    }

    if (savedWebTok && !triedSavedWebTok) {
      const webRes = await this.authenticateWebSession(savedWebTok, dev).catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
        return { ok: false as const, mode: 'tma' as const };
      });
      if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
        return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
      }
      if (webRes.ok || ('bootstrap_error_code' in webRes && webRes.bootstrap_error_code)) {
        return webRes;
      }
    }

    // Persistierte Gastpass-Session (tp1s.* + Live-App-Key ohne user_hash):
    // Beim Page-Reload aktiv halten, damit kein Pairing-Blocker erscheint.
    if (
      !this.meta.user_hash &&
      this.sessionToken &&
      this.sessionToken.startsWith('tp1s.') &&
      this.liveAppKeys.size > 0
    ) {
      await this.fetchVaultConfigAndPinTofu().catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
      });
      if (this.isExplicitLogoutActive() || this.isDeviceRevoked() || opEpoch !== this.sessionMutationEpoch) {
        return { ok: false, mode: 'unpaired_pwa', needs_pairing: true };
      }
      return {
        ok: true,
        mode: 'standalone_apk',
        role: this.meta.role || 'member',
      };
    }

    return {
      ok: false,
      mode: 'unpaired_pwa',
      needs_pairing: true,
    };
  }

  private async reauthenticateAutomatically(): Promise<boolean> {
    if (this.isExplicitLogoutActive()) {
      return false;
    }
    if (this.reauthInFlight) {
      return this.reauthInFlight;
    }
    const opEpoch = this.sessionMutationEpoch;
    const task = (async (): Promise<boolean> => {
      const dev = await this.ensureDeviceKeypair();
      if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
        return false;
      }
      const tgInitData = getTelegramWebApp()?.initData || '';
      let savedWebTok = '';
      try {
        const rawTok = String(localStorage.getItem('tma_session_token') || '').trim();
        if (rawTok && !rawTok.startsWith('tp1s.')) {
          savedWebTok = rawTok;
        }
      } catch (_e) {}
      const isBrLocal = this.isBrowserPlaceholderUserHash(this.meta.user_hash);
      // Falls lokal ein br_-Konto liegt und bereits eine Telegram-Web-Session existiert:
      // Verknüpfung zuerst prüfen statt die alte br_-Challenge still zu verlängern.
      if (isBrLocal && tgInitData) {
        const res = await this.authenticateTmaSession(tgInitData, dev);
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return false;
        }
        if (res.ok) {
          this.initDataExchanged = true;
          return true;
        }
        if (res.bootstrap_error_code) {
          return false;
        }
      }
      if (isBrLocal && savedWebTok) {
        const webRes = await this.authenticateWebSession(savedWebTok, dev).catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return { ok: false as const };
        });
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return false;
        }
        if (webRes.ok) {
          return true;
        }
        if ('bootstrap_error_code' in webRes && webRes.bootstrap_error_code) {
          return false;
        }
      }
      // ZUERST gerätesignierte Ed25519 V1-Session erneuern – jedoch strikt nur für bereits registrierte Geräte,
      // damit neue/ungepairte Browser niemals 403 DEVICE_OR_USER_REVOKED auf /api/v1/auth/apk/verify auslösen!
      if (this.canUseDeviceChallengeAuth()) {
        const challengeOk = await this.authenticateStandaloneChallengeResponse().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return false;
        });
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return false;
        }
        if (challengeOk) {
          this.initDataExchanged = true;
          return true;
        }
      }
      if (!isBrLocal && tgInitData) {
        const res = await this.authenticateTmaSession(tgInitData, dev);
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return false;
        }
        if (res.ok) {
          this.initDataExchanged = true;
        }
        return res.ok;
      }
      // Browser-Web-Session Fallback (Telegram Widget / Bot-Code / Passwort-Login)
      if (!isBrLocal && savedWebTok) {
        const webRes = await this.authenticateWebSession(savedWebTok, dev).catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
          return { ok: false as const };
        });
        if (this.isExplicitLogoutActive() || opEpoch !== this.sessionMutationEpoch) {
          return false;
        }
        if (webRes.ok) {
          return true;
        }
      }
      return false;
    })();
    this.reauthInFlight = task;
    try {
      return await task;
    } finally {
      if (this.reauthInFlight === task) {
        this.reauthInFlight = null;
      }
    }
  }

  public async authenticateTmaSession(
    initData: string,
    dev?: TeleportDeviceKeys
  ): Promise<{
    ok: boolean;
    mode: 'tma';
    user_hash?: string;
    role?: UserRole;
    bootstrapped_tag0?: boolean;
    bootstrap_error_code?: string | null;
    bootstrap_http_status?: number;
    bootstrap_message?: string;
  }> {
    const opEpoch = this.sessionMutationEpoch;
    const deviceKeys = dev || (await this.ensureDeviceKeypair());
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    const inviteTok = this.readPendingInviteToken();
    const res = await fetch('/api/auth/tma-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Telegram-Init-Data': initData,
        'X-Device-Id': deviceKeys.device_id,
      },
      body: JSON.stringify({
        init_data: initData,
        initData,
        device_id: deviceKeys.device_id,
        platform: deviceKeys.platform,
        device_name: deviceKeys.device_name,
        ...(inviteTok ? { invite_token: inviteTok } : {}),
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      session_token?: string;
      sessionToken?: string;
      user_hash?: string;
      role?: UserRole;
      db_epoch_id?: string;
      current_key_version?: number;
      needs_bootstrap?: boolean;
      device_registered?: boolean;
      device_has_reg_mac?: boolean;
      active_device_count?: number;
      has_key_version_1?: boolean;
      admin_ed25519_pubkey?: string;
      wrapped_user_key_b64u?: string;
      envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }>;
    } | null;

    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    if (!res.ok || !data || !data.ok) {
      // Browser-Link zuerst -> danach Telegram-Login:
      // Falls dieser Browser ein aktives br_-Konto besitzt, atomar auf die Telegram-Identität migrieren.
      if (this.isBrowserPlaceholderUserHash(this.meta.user_hash) && initData) {
        const linkRes = await this.linkBrowserAccountToTelegram({ initData }).catch((err) => ({
          ok: false as const,
          status: 0,
          error: 'LINK_TELEGRAM_FAILED',
          message: err instanceof Error ? err.message : translateDeviceErrorToGerman('LINK_TELEGRAM_FAILED'),
        }));
        if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
          return { ok: false, mode: 'tma' };
        }
        if (linkRes && linkRes.ok && linkRes.user_hash) {
          this.initDataExchanged = true;
          this.clearPendingInviteToken();
          await this.fetchVaultConfigAndPinTofu({ force: true }).catch((err) => {
            if (isTeleportSecurityError(err)) throw err;
          });
          await this.persistToHardwareStorage();
          return {
            ok: true,
            mode: 'tma',
            user_hash: this.meta.user_hash,
            role: this.meta.role,
            bootstrapped_tag0: false,
            bootstrap_error_code: null,
          };
        }
        const failCode = String(linkRes?.error || 'LINK_TELEGRAM_FAILED').trim();
        const failStatus = Number(linkRes?.status || 0);
        const failMsg = String(linkRes?.message || '').trim() || translateDeviceErrorToGerman(failCode);
        this.lastBootstrapError = { ok: false, errorCode: failCode, httpStatus: failStatus, message: failMsg };
        emitKeyringWindowEvent('tp:account-link-failed', {
          errorCode: failCode,
          httpStatus: failStatus,
          message: failMsg,
          previous_user_hash: this.meta.user_hash,
        });
        return {
          ok: false,
          mode: 'tma',
          bootstrap_error_code: failCode,
          bootstrap_http_status: failStatus,
          bootstrap_message: failMsg,
        };
      }
      return { ok: false, mode: 'tma' };
    }
    this.clearPendingInviteToken();

    const token = data.session_token || data.sessionToken || '';
    let linkedFromBr = false;
    let linkBrFailError = '';
    let linkBrFailStatus = 0;
    let linkBrFailMessage = '';
    if (
      data.user_hash &&
      this.isBrowserPlaceholderUserHash(this.meta.user_hash) &&
      !this.isBrowserPlaceholderUserHash(data.user_hash)
    ) {
      const linkRes = await this.linkBrowserAccountToTelegram({
        initData,
        sessionToken: token || undefined,
      }).catch((err) => ({
        ok: false as const,
        status: 0,
        error: 'LINK_TELEGRAM_FAILED',
        message: err instanceof Error ? err.message : translateDeviceErrorToGerman('LINK_TELEGRAM_FAILED'),
      }));
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return { ok: false, mode: 'tma' };
      }
      if (linkRes && linkRes.ok && linkRes.user_hash) {
        linkedFromBr = true;
        if (linkRes.role) {
          data.role = linkRes.role;
        }
        data.device_registered = true;
        if (this.deviceHasRegMacOnServer === true) {
          data.device_has_reg_mac = true;
        }
        data.needs_bootstrap = false;
      } else if (linkRes) {
        linkBrFailError = String(linkRes.error || 'LINK_TELEGRAM_FAILED').trim();
        linkBrFailStatus = Number(linkRes.status || 0);
        linkBrFailMessage = String(linkRes.message || '').trim() || translateDeviceErrorToGerman(linkBrFailError);
      }
    }

    if (token && !linkedFromBr) {
      this.setSessionToken(token);
    }
    this.listDevicesCache = null;
    if (typeof data.device_registered === 'boolean') {
      this.deviceRegisteredOnServer = data.device_registered;
    }
    if (typeof data.device_has_reg_mac === 'boolean') {
      this.deviceHasRegMacOnServer = data.device_has_reg_mac;
    }
    if (
      typeof data.active_device_count === 'number' &&
      Number.isFinite(data.active_device_count) &&
      data.active_device_count >= 0
    ) {
      this.activeDeviceCountOnServer = Math.floor(data.active_device_count);
    }
    if (data.user_hash && !linkedFromBr) {
      if (this.meta.user_hash && this.meta.user_hash !== data.user_hash) {
        if (this.isBrowserPlaceholderUserHash(this.meta.user_hash) && !this.isBrowserPlaceholderUserHash(data.user_hash)) {
          // Do NOT silently wipe working br_ keys when automatic link-telegram failed (e.g. 409 split-brain / shared card or 403 quota)
          const failCode = linkBrFailError || 'LINK_TELEGRAM_FAILED';
          const failMsg = linkBrFailMessage || translateDeviceErrorToGerman(failCode);
          this.lastBootstrapError = { ok: false, errorCode: failCode, httpStatus: linkBrFailStatus, message: failMsg };
          emitKeyringWindowEvent('tp:account-link-failed', {
            errorCode: failCode,
            httpStatus: linkBrFailStatus,
            message: failMsg,
            previous_user_hash: this.meta.user_hash,
          });
          return {
            ok: false,
            mode: 'tma',
            bootstrap_error_code: failCode,
            bootstrap_http_status: linkBrFailStatus,
            bootstrap_message: failMsg,
          };
        }
        await this.resetKeysForAccountSwitch(data.user_hash);
      } else {
        this.meta.user_hash = data.user_hash;
      }
    }
    if (data.role) {
      this.meta.role = data.role;
    }
    if (data.db_epoch_id) {
      this.handleDbEpochCheck(data.db_epoch_id);
    }
    if (typeof data.current_key_version === 'number') {
      this.verifyAndUpdateMonotonicKeyVersion(data.current_key_version);
    }
    if (data.admin_ed25519_pubkey) {
      this.pinAdminEd25519PubKeyTofu(data.admin_ed25519_pubkey, 'server');
    }

    await this.unwrapReceivedEnvelopes(data.wrapped_user_key_b64u, data.envelopes);

    let bootstrappedTag0 = false;
    let bootstrapResult: Tag0BootstrapResult | null = null;
    const hasExistingKv1 = Boolean(data.has_key_version_1 || this.liveAppKeys.has(1));
    if (data.needs_bootstrap) {
      const canRunInitialBootstrap =
        this.canAutoBootstrapWithPsk() || (this.meta.role === 'admin' && !hasExistingKv1);
      if (canRunInitialBootstrap) {
        bootstrapResult = await this.runTag0DeviceBootstrap({
          userHash: this.meta.user_hash,
          role: this.meta.role,
          hasExistingKeyVersion1: hasExistingKv1,
        });
        bootstrappedTag0 = bootstrapResult.ok;
        if (bootstrappedTag0) {
          this.clearPendingInviteBootstrap();
        }
      } else {
        // Nutzer hat noch keinen TPKEY1 / user_psk importiert: keinen fehlerhaften Bootstrap ohne reg_mac_b64u senden!
        // So bleibt active_device_count = 0 sauber erhalten und Option 2 (TPKEY1) erscheint sofort ohne 409-Fehler.
        this.deviceRegisteredOnServer = false;
        this.deviceHasRegMacOnServer = false;
        this.lastBootstrapError = null;
      }
    } else {
      if (this.deviceRegisteredOnServer !== false || this.hasUserPrivateKey() || this.liveAppKeys.size > 0) {
        await this.refreshSelfEnvelopes().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
        });
      }
      const shouldAutoBindPsk =
        this.canAutoBootstrapWithPsk() &&
        Boolean(this.meta.user_hash) &&
        (this.hasPendingInviteBootstrap() ||
          (this.deviceRegisteredOnServer === true && this.deviceHasRegMacOnServer === false) ||
          (this.activeDeviceCountOnServer === 0 && this.deviceRegisteredOnServer === false));
      if (shouldAutoBindPsk) {
        const guaranteedAlreadyCompleted =
          this.activeDeviceCountOnServer !== null &&
          this.activeDeviceCountOnServer > 0 &&
          this.deviceRegisteredOnServer === false &&
          !(this.meta.role === 'admin' && !hasExistingKv1);
        if (guaranteedAlreadyCompleted) {
          bootstrapResult = {
            ok: false,
            errorCode: 'BOOTSTRAP_ALREADY_COMPLETED',
            httpStatus: 409,
            message: translateDeviceErrorToGerman('BOOTSTRAP_ALREADY_COMPLETED'),
          };
          this.lastBootstrapError = bootstrapResult;
          this.clearPendingInviteBootstrap();
        } else {
          bootstrapResult = await this.runTag0DeviceBootstrap({
            userHash: this.meta.user_hash,
            role: this.meta.role,
            hasExistingKeyVersion1: hasExistingKv1,
          }).catch((err): Tag0BootstrapResult => {
            if (isTeleportSecurityError(err)) throw err;
            return {
              ok: false,
              errorCode: 'BOOTSTRAP_ERROR',
              httpStatus: 0,
              message: translateDeviceErrorToGerman(err instanceof Error ? err.message : String(err)),
            };
          });
          bootstrappedTag0 = bootstrapResult.ok;
          if (bootstrappedTag0) {
            this.clearPendingInviteBootstrap();
          }
        }
      }
    }

    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    this.initDataExchanged = true;
    // Worker-/D1-Budget schonen: Vault-Config-Fetch bei ungepairtem Gerät ohne Film-Schlüssel auslassen
    if (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true) {
      await this.fetchVaultConfigAndPinTofu({ force: true }).catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
      });
    }
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    await this.persistToHardwareStorage();

    return {
      ok: true,
      mode: 'tma',
      user_hash: this.meta.user_hash,
      role: this.meta.role,
      bootstrapped_tag0: bootstrappedTag0,
      bootstrap_error_code: bootstrapResult && !bootstrapResult.ok ? bootstrapResult.errorCode : null,
      bootstrap_http_status: bootstrapResult ? bootstrapResult.httpStatus : undefined,
      bootstrap_message: bootstrapResult && !bootstrapResult.ok ? bootstrapResult.message : undefined,
    };
  }

  public async authenticateWebSession(
    webSessionToken?: string,
    dev?: TeleportDeviceKeys
  ): Promise<{
    ok: boolean;
    mode: 'tma';
    user_hash?: string;
    role?: UserRole;
    bootstrapped_tag0?: boolean;
    bootstrap_error_code?: string | null;
    bootstrap_http_status?: number;
    bootstrap_message?: string;
  }> {
    let cleanTok = String(webSessionToken || '').trim();
    if (!cleanTok) {
      try {
        cleanTok = String(localStorage.getItem('tma_session_token') || '').trim();
      } catch (_e) {
        cleanTok = '';
      }
    }
    if (!cleanTok || cleanTok.startsWith('tp1s.')) {
      return { ok: false, mode: 'tma' };
    }
    const opEpoch = this.sessionMutationEpoch;
    await this.init();
    await this.syncClockOffsetOnce();
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    const deviceKeys = dev || (await this.ensureDeviceKeypair());
    const inviteTok = this.readPendingInviteToken();
    const res = await fetch('/api/auth/tma-session', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-TMA-Session': cleanTok,
        'X-Device-Id': deviceKeys.device_id,
      },
      body: JSON.stringify({
        tma_session_token: cleanTok,
        device_id: deviceKeys.device_id,
        platform: deviceKeys.platform,
        device_name: deviceKeys.device_name,
        ...(inviteTok ? { invite_token: inviteTok } : {}),
      }),
    });

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      session_token?: string;
      sessionToken?: string;
      user_hash?: string;
      role?: UserRole;
      db_epoch_id?: string;
      current_key_version?: number;
      needs_bootstrap?: boolean;
      device_registered?: boolean;
      device_has_reg_mac?: boolean;
      active_device_count?: number;
      has_key_version_1?: boolean;
      admin_ed25519_pubkey?: string;
      wrapped_user_key_b64u?: string;
      envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }>;
    } | null;

    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    if (!res.ok || !data || !data.ok) {
      // Browser-Link zuerst -> danach Telegram-Web-Login:
      // Falls dieser Browser ein aktives br_-Konto besitzt, atomar auf die Telegram-Identität migrieren.
      if (this.isBrowserPlaceholderUserHash(this.meta.user_hash) && cleanTok) {
        const linkRes = await this.linkBrowserAccountToTelegram({
          webSessionToken: cleanTok,
        }).catch((err) => ({
          ok: false as const,
          status: 0,
          error: 'LINK_TELEGRAM_FAILED',
          message: err instanceof Error ? err.message : translateDeviceErrorToGerman('LINK_TELEGRAM_FAILED'),
        }));
        if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
          return { ok: false, mode: 'tma' };
        }
        if (linkRes && linkRes.ok && linkRes.user_hash) {
          this.initDataExchanged = true;
          this.clearPendingInviteToken();
          await this.fetchVaultConfigAndPinTofu({ force: true }).catch((err) => {
            if (isTeleportSecurityError(err)) throw err;
          });
          await this.persistToHardwareStorage();
          return {
            ok: true,
            mode: 'tma',
            user_hash: this.meta.user_hash,
            role: this.meta.role,
            bootstrapped_tag0: false,
            bootstrap_error_code: null,
          };
        }
        const failCode = String(linkRes?.error || 'LINK_TELEGRAM_FAILED').trim();
        const failStatus = Number(linkRes?.status || 0);
        const failMsg = String(linkRes?.message || '').trim() || translateDeviceErrorToGerman(failCode);
        this.lastBootstrapError = { ok: false, errorCode: failCode, httpStatus: failStatus, message: failMsg };
        emitKeyringWindowEvent('tp:account-link-failed', {
          errorCode: failCode,
          httpStatus: failStatus,
          message: failMsg,
          previous_user_hash: this.meta.user_hash,
        });
        return {
          ok: false,
          mode: 'tma',
          bootstrap_error_code: failCode,
          bootstrap_http_status: failStatus,
          bootstrap_message: failMsg,
        };
      }
      return { ok: false, mode: 'tma' };
    }
    this.clearPendingInviteToken();

    const token = data.session_token || data.sessionToken || '';
    let linkedFromBr = false;
    let linkBrFailError = '';
    let linkBrFailStatus = 0;
    let linkBrFailMessage = '';
    if (
      data.user_hash &&
      this.isBrowserPlaceholderUserHash(this.meta.user_hash) &&
      !this.isBrowserPlaceholderUserHash(data.user_hash)
    ) {
      const linkRes = await this.linkBrowserAccountToTelegram({
        webSessionToken: cleanTok,
        sessionToken: token || undefined,
      }).catch((err) => ({
        ok: false as const,
        status: 0,
        error: 'LINK_TELEGRAM_FAILED',
        message: err instanceof Error ? err.message : translateDeviceErrorToGerman('LINK_TELEGRAM_FAILED'),
      }));
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return { ok: false, mode: 'tma' };
      }
      if (linkRes && linkRes.ok && linkRes.user_hash) {
        linkedFromBr = true;
        if (linkRes.role) {
          data.role = linkRes.role;
        }
        data.device_registered = true;
        if (this.deviceHasRegMacOnServer === true) {
          data.device_has_reg_mac = true;
        }
        data.needs_bootstrap = false;
      } else if (linkRes) {
        linkBrFailError = String(linkRes.error || 'LINK_TELEGRAM_FAILED').trim();
        linkBrFailStatus = Number(linkRes.status || 0);
        linkBrFailMessage = String(linkRes.message || '').trim() || translateDeviceErrorToGerman(linkBrFailError);
      }
    }

    if (token && !linkedFromBr) {
      this.setSessionToken(token);
    }
    this.listDevicesCache = null;
    if (typeof data.device_registered === 'boolean') {
      this.deviceRegisteredOnServer = data.device_registered;
    }
    if (typeof data.device_has_reg_mac === 'boolean') {
      this.deviceHasRegMacOnServer = data.device_has_reg_mac;
    }
    if (
      typeof data.active_device_count === 'number' &&
      Number.isFinite(data.active_device_count) &&
      data.active_device_count >= 0
    ) {
      this.activeDeviceCountOnServer = Math.floor(data.active_device_count);
    }
    if (data.user_hash && !linkedFromBr) {
      if (this.meta.user_hash && this.meta.user_hash !== data.user_hash) {
        if (this.isBrowserPlaceholderUserHash(this.meta.user_hash) && !this.isBrowserPlaceholderUserHash(data.user_hash)) {
          // Do NOT silently wipe working br_ keys when automatic link-telegram failed (e.g. 409 split-brain / shared card or 403 quota)
          const failCode = linkBrFailError || 'LINK_TELEGRAM_FAILED';
          const failMsg = linkBrFailMessage || translateDeviceErrorToGerman(failCode);
          this.lastBootstrapError = { ok: false, errorCode: failCode, httpStatus: linkBrFailStatus, message: failMsg };
          emitKeyringWindowEvent('tp:account-link-failed', {
            errorCode: failCode,
            httpStatus: linkBrFailStatus,
            message: failMsg,
            previous_user_hash: this.meta.user_hash,
          });
          return {
            ok: false,
            mode: 'tma',
            bootstrap_error_code: failCode,
            bootstrap_http_status: linkBrFailStatus,
            bootstrap_message: failMsg,
          };
        }
        await this.resetKeysForAccountSwitch(data.user_hash);
      } else {
        this.meta.user_hash = data.user_hash;
      }
    }
    if (data.role) {
      this.meta.role = data.role;
    }
    if (data.db_epoch_id) {
      this.handleDbEpochCheck(data.db_epoch_id);
    }
    if (typeof data.current_key_version === 'number') {
      this.verifyAndUpdateMonotonicKeyVersion(data.current_key_version);
    }
    if (data.admin_ed25519_pubkey) {
      this.pinAdminEd25519PubKeyTofu(data.admin_ed25519_pubkey, 'server');
    }

    await this.unwrapReceivedEnvelopes(data.wrapped_user_key_b64u, data.envelopes);

    let bootstrappedTag0 = false;
    let bootstrapResult: Tag0BootstrapResult | null = null;
    const hasExistingKv1 = Boolean(data.has_key_version_1 || this.liveAppKeys.has(1));
    if (data.needs_bootstrap) {
      const canRunInitialBootstrap =
        this.canAutoBootstrapWithPsk() || (this.meta.role === 'admin' && !hasExistingKv1);
      if (canRunInitialBootstrap) {
        bootstrapResult = await this.runTag0DeviceBootstrap({
          userHash: this.meta.user_hash,
          role: this.meta.role,
          hasExistingKeyVersion1: hasExistingKv1,
        });
        bootstrappedTag0 = bootstrapResult.ok;
        if (bootstrappedTag0) {
          this.clearPendingInviteBootstrap();
        }
      } else {
        this.deviceRegisteredOnServer = false;
        this.deviceHasRegMacOnServer = false;
        this.lastBootstrapError = null;
      }
    } else {
      if (this.deviceRegisteredOnServer !== false || this.hasUserPrivateKey() || this.liveAppKeys.size > 0) {
        await this.refreshSelfEnvelopes().catch((err) => {
          if (isTeleportSecurityError(err)) throw err;
        });
      }
      const shouldAutoBindPsk =
        this.canAutoBootstrapWithPsk() &&
        Boolean(this.meta.user_hash) &&
        (this.hasPendingInviteBootstrap() ||
          (this.deviceRegisteredOnServer === true && this.deviceHasRegMacOnServer === false) ||
          (this.activeDeviceCountOnServer === 0 && this.deviceRegisteredOnServer === false));
      if (shouldAutoBindPsk) {
        const guaranteedAlreadyCompleted =
          this.activeDeviceCountOnServer !== null &&
          this.activeDeviceCountOnServer > 0 &&
          this.deviceRegisteredOnServer === false &&
          !(this.meta.role === 'admin' && !hasExistingKv1);
        if (guaranteedAlreadyCompleted) {
          bootstrapResult = {
            ok: false,
            errorCode: 'BOOTSTRAP_ALREADY_COMPLETED',
            httpStatus: 409,
            message: translateDeviceErrorToGerman('BOOTSTRAP_ALREADY_COMPLETED'),
          };
          this.lastBootstrapError = bootstrapResult;
          this.clearPendingInviteBootstrap();
        } else {
          bootstrapResult = await this.runTag0DeviceBootstrap({
            userHash: this.meta.user_hash,
            role: this.meta.role,
            hasExistingKeyVersion1: hasExistingKv1,
          }).catch((err): Tag0BootstrapResult => {
            if (isTeleportSecurityError(err)) throw err;
            return {
              ok: false,
              errorCode: 'BOOTSTRAP_ERROR',
              httpStatus: 0,
              message: translateDeviceErrorToGerman(err instanceof Error ? err.message : String(err)),
            };
          });
          bootstrappedTag0 = bootstrapResult.ok;
          if (bootstrappedTag0) {
            this.clearPendingInviteBootstrap();
          }
        }
      }
    }

    // Nur bei bereits registriertem Gerät die Ed25519-Challenge ausführen (verhindert 403 DEVICE_OR_USER_REVOKED bei neuen Browsern)
    if (this.canUseDeviceChallengeAuth()) {
      await this.authenticateStandaloneChallengeResponse().catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
        return false;
      });
    }

    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    this.initDataExchanged = true;
    // Vault-Config-Fetch bei ungepairtem Browser ohne Film-Schlüssel auslassen, um Worker-/D1-Budget zu schonen
    if (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true) {
      await this.fetchVaultConfigAndPinTofu({ force: true }).catch((err) => {
        if (isTeleportSecurityError(err)) throw err;
      });
    }
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return { ok: false, mode: 'tma' };
    }
    await this.persistToHardwareStorage();

    return {
      ok: true,
      mode: 'tma',
      user_hash: this.meta.user_hash,
      role: this.meta.role,
      bootstrapped_tag0: bootstrappedTag0,
      bootstrap_error_code: bootstrapResult && !bootstrapResult.ok ? bootstrapResult.errorCode : null,
      bootstrap_http_status: bootstrapResult ? bootstrapResult.httpStatus : undefined,
      bootstrap_message: bootstrapResult && !bootstrapResult.ok ? bootstrapResult.message : undefined,
    };
  }

  /**
   * Tag-0-Erstgerät- & Admin-Bootstrap:
   * Wenn /api/auth/tma-session needs_bootstrap: true meldet (0 Geräte registriert),
   * erzeugt der Client automatisch sein Ed25519-Device-Keypair + X25519-enc_pub_key + User-Private-Key
   * (und falls role === 'admin' ohne existierenden key_version = 1 Envelope auch den initialen
   * 256-Bit Live-App-Key v1!), wrappt sie für sich selbst und registriert sie über POST /api/v1/auth/bootstrap-device.
   */
  public async runTag0DeviceBootstrap(params: {
    userHash: string;
    role: UserRole;
    hasExistingKeyVersion1?: boolean;
  }): Promise<Tag0BootstrapResult> {
    if (this.tag0BootstrapInFlight) {
      return this.tag0BootstrapInFlight;
    }
    const task = this._runTag0DeviceBootstrapInternal(params);
    this.tag0BootstrapInFlight = task;
    try {
      return await task;
    } finally {
      if (this.tag0BootstrapInFlight === task) {
        this.tag0BootstrapInFlight = null;
      }
    }
  }

  private async _runTag0DeviceBootstrapInternal(params: {
    userHash: string;
    role: UserRole;
    hasExistingKeyVersion1?: boolean;
  }): Promise<Tag0BootstrapResult> {
    const dev = await this.ensureDeviceKeypair();
    const userHash = params.userHash || this.meta.user_hash;
    if (!userHash) {
      throw new Error('Tag-0-Bootstrap fehlgeschlagen: user_hash fehlt.');
    }

    const existingUserKey =
      this.userPrivateKey && this.userPrivateKey.byteLength === 32 ? this.userPrivateKey : null;
    const pendingUserKey = existingUserKey ? null : randomBytes(32);
    const effectiveUserKey = existingUserKey || pendingUserKey!;

    const existingUserPsk =
      this.userPsk && this.userPsk.byteLength === 32 ? this.userPsk : null;
    const pendingUserPsk = existingUserPsk ? null : randomBytes(32);
    const effectiveUserPsk = existingUserPsk || pendingUserPsk!;
    let pendingDevicePsk: Uint8Array | null = null;
    let pendingInitialLiveAppKeyV1: Uint8Array | null = null;
    let committedUserKey = false;
    let committedUserPsk = false;
    let committedDevicePsk = false;
    let transferredInitialLiveAppKeyV1 = false;

    try {
      pendingDevicePsk = await deriveDevicePsk(effectiveUserPsk, userHash, dev.device_id);

      let primaryUserPayload: Uint8Array | null = null;
      let wrapped_user_key_b64u: string;
      try {
        primaryUserPayload = encodeWrappedUserKeyPayload({
          kind: 'primary',
          userPrivateKey32: effectiveUserKey,
          devicePsk32: pendingDevicePsk,
          userPsk32: effectiveUserPsk,
        });
        wrapped_user_key_b64u = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: primaryUserPayload,
          recipientEncPubB64u: dev.x25519_pub_b64u,
          activePsk32: pendingDevicePsk,
          userHash,
          deviceId: dev.device_id,
          keySlot: 'user',
        });
      } finally {
        primaryUserPayload?.fill(0);
      }

      let wrapped_app_key_v1_b64u: string | undefined;
      const wrapped_app_keys: Record<string, string> = {};

      if (params.role === 'admin' && !params.hasExistingKeyVersion1 && !this.liveAppKeys.has(1)) {
        pendingInitialLiveAppKeyV1 = randomBytes(32);
        const wrappedPendingV1 = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: pendingInitialLiveAppKeyV1,
          recipientEncPubB64u: dev.x25519_pub_b64u,
          activePsk32: pendingDevicePsk,
          userHash,
          deviceId: dev.device_id,
          keySlot: '1',
        });
        wrapped_app_keys['1'] = wrappedPendingV1;
        wrapped_app_key_v1_b64u = wrappedPendingV1;
      }

      for (const [kv, keyBytes] of this.liveAppKeys.entries()) {
        const wrapped = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: keyBytes,
          recipientEncPubB64u: dev.x25519_pub_b64u,
          activePsk32: pendingDevicePsk,
          userHash,
          deviceId: dev.device_id,
          keySlot: String(kv),
        });
        wrapped_app_keys[String(kv)] = wrapped;
        if (kv === 1) {
          wrapped_app_key_v1_b64u = wrapped;
        }
      }

      let reg_mac_b64u = '';
      const pinnedAdminPub = String(this.meta.pinned_admin_ed25519_pubkey || '').trim();
      if (existingUserPsk && pinnedAdminPub && /^[A-Za-z0-9_-]{43}$/.test(pinnedAdminPub)) {
        reg_mac_b64u = await computeInviteRegMacB64u({
          userPsk32: existingUserPsk,
          deviceId: dev.device_id,
          devicePubKeyB64u: dev.ed25519_pub_b64u,
          deviceEncPubKeyB64u: dev.x25519_pub_b64u,
          adminEd25519PubKeyB64u: pinnedAdminPub,
        });
      }

      let res: Response;
      try {
        res = await this.fetchWithKeyringAuth('/api/v1/auth/bootstrap-device', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            device_id: dev.device_id,
            platform: dev.platform,
            device_name: dev.device_name,
            device_pubkey_b64u: dev.ed25519_pub_b64u,
            enc_pub_key: dev.x25519_pub_b64u,
            enc_key_sig_b64u: dev.enc_key_sig_b64u,
            reg_mac_b64u: reg_mac_b64u || undefined,
            wrapped_user_key_b64u,
            wrapped_app_key_b64u: wrapped_app_key_v1_b64u || '',
            wrapped_app_keys,
            key_version: this.meta.highest_seen_key_version || 1,
          }),
        });
      } catch (netErr) {
        if (isTeleportSecurityError(netErr)) throw netErr;
        const netResult: Tag0BootstrapResult = {
          ok: false,
          errorCode: 'NETWORK_ERROR',
          httpStatus: 0,
          message: 'Server aktuell nicht erreichbar. Bitte prüfe deine Verbindung und versuche es erneut.',
        };
        this.lastBootstrapError = netResult;
        return netResult;
      }

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        message?: string;
        retry_after_ms?: number;
        session_token?: string;
        user_hash?: string;
        current_key_version?: number;
        bootstrapped_key_version_1?: boolean;
        wrapped_user_key_b64u?: string;
        envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }>;
      } | null;

      if (!res.ok || !data || !data.ok) {
        const httpStatus = Number(res.status || 0);
        const rawErrCode = String(data?.error || '').trim();
        const isInviteKeyRequired =
          rawErrCode === 'BOOTSTRAP_INVITE_KEY_REQUIRED' ||
          (rawErrCode === 'BOOTSTRAP_ALREADY_COMPLETED' &&
            ((data as any)?.requires_invite_key === true ||
              String((data as any)?.reason || '').trim() === 'BOOTSTRAP_INVITE_KEY_REQUIRED'));
        const inferredErrCode = isInviteKeyRequired
          ? 'BOOTSTRAP_INVITE_KEY_REQUIRED'
          : rawErrCode ||
            (httpStatus === 429
              ? 'RATE_LIMITED'
              : httpStatus === 503
                ? 'D1_UNAVAILABLE'
                : httpStatus === 401
                  ? 'UNAUTHORIZED'
                  : httpStatus === 403
                    ? 'FORBIDDEN'
                    : httpStatus === 409
                      ? 'CONFLICT'
                      : 'BOOTSTRAP_FAILED');

        if (inferredErrCode === 'BOOTSTRAP_INVITE_KEY_REQUIRED') {
          this.activeDeviceCountOnServer = 0;
          if (this.deviceRegisteredOnServer !== true) {
            this.deviceRegisteredOnServer = false;
          }
        } else if (inferredErrCode === 'BOOTSTRAP_ALREADY_COMPLETED') {
          if (reg_mac_b64u || this.activeDeviceCountOnServer !== 0) {
            this.activeDeviceCountOnServer = Math.max(1, Number(this.activeDeviceCountOnServer || 0));
          }
          if (this.deviceRegisteredOnServer !== true) {
            this.deviceRegisteredOnServer = false;
          }
          this.clearPendingInviteBootstrap();
        } else if (inferredErrCode === 'DEVICE_ID_CONFLICT' && this.deviceRegisteredOnServer !== true) {
          this.deviceRegisteredOnServer = false;
          this.deviceHasRegMacOnServer = false;
        } else if (inferredErrCode === 'DEVICE_ID_ALREADY_REVOKED') {
          this.deviceRegisteredOnServer = false;
          this.deviceHasRegMacOnServer = false;
          this.clearPendingInviteBootstrap();
        }

        const retryAfterHdr = Number(res.headers?.get?.('Retry-After') || 0);
        const retrySec =
          Number.isFinite(retryAfterHdr) && retryAfterHdr > 0
            ? Math.ceil(retryAfterHdr)
            : typeof data?.retry_after_ms === 'number' && data.retry_after_ms > 0
              ? Math.ceil(data.retry_after_ms / 1000)
              : 0;
        let msg = translateDeviceErrorToGerman(inferredErrCode);
        if ((httpStatus === 429 || inferredErrCode.toUpperCase().includes('RATE_LIMIT')) && retrySec > 0) {
          msg = `Zu viele Anfragen (429). Bitte warte ${retrySec} Sekunden und versuche es erneut.`;
        }

        const errResult: Tag0BootstrapResult = {
          ok: false,
          errorCode: inferredErrCode,
          httpStatus,
          message: msg,
        };
        this.lastBootstrapError = errResult;
        return errResult;
      }

      if (data.user_hash && this.meta.user_hash && this.meta.user_hash !== data.user_hash) {
        await this.resetKeysForAccountSwitch(data.user_hash);
      }

      const prevUserKey = this.userPrivateKey;
      const prevUserPsk = this.userPsk;
      const prevDevicePsk = this.devicePsk;
      const prevUserHash = this.meta.user_hash;
      const prevSessionToken = this.sessionToken;
      const prevHighestKv = this.meta.highest_seen_key_version;
      const prevLiveAppKeys = new Map(this.liveAppKeys);

      const prevSuppressBootstrap = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      try {
        if (pendingUserKey) {
          this.userPrivateKey = pendingUserKey;
          committedUserKey = true;
        }
        if (pendingUserPsk) {
          this.userPsk = pendingUserPsk;
          committedUserPsk = true;
        }
        this.devicePsk = pendingDevicePsk;
        committedDevicePsk = true;

        if (pendingInitialLiveAppKeyV1 && data.bootstrapped_key_version_1 === true) {
          this.setMonotonicLiveAppKey(1, pendingInitialLiveAppKeyV1);
          transferredInitialLiveAppKeyV1 = true;
        }

        if (data.session_token) {
          this.setSessionToken(data.session_token);
        }
        if (data.user_hash) {
          this.meta.user_hash = data.user_hash;
        }
        await this.unwrapReceivedEnvelopes(data.wrapped_user_key_b64u, data.envelopes);
        await this.persistToHardwareStorage();
      } catch (commitErr) {
        this.userPrivateKey = prevUserKey;
        this.userPsk = prevUserPsk;
        this.devicePsk = prevDevicePsk;
        this.meta.user_hash = prevUserHash;
        this.meta.highest_seen_key_version = prevHighestKv;
        this.setSessionToken(prevSessionToken);
        for (const [kv, keyBytes] of this.liveAppKeys.entries()) {
          if (prevLiveAppKeys.get(kv) !== keyBytes) {
            keyBytes.fill(0);
          }
        }
        this.liveAppKeys = prevLiveAppKeys;
        committedUserKey = false;
        committedUserPsk = false;
        committedDevicePsk = false;
        transferredInitialLiveAppKeyV1 = false;
        throw commitErr;
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppressBootstrap;
      }
      this.deviceRegisteredOnServer = true;
      if (reg_mac_b64u) {
        this.deviceHasRegMacOnServer = true;
        this.clearPendingInviteBootstrap();
      }
      this.activeDeviceCountOnServer = Math.max(1, Number(this.activeDeviceCountOnServer || 0));
      this.lastBootstrapError = null;
      this.lastEnvelopesEtag = '';
      this.listDevicesCache = null;
      if (this.hasLiveAppKey()) {
        this.emitLiveAppKeyAvailable('bootstrap_device');
      }

      if (prevUserKey && prevUserKey !== this.userPrivateKey) prevUserKey.fill(0);
      if (prevUserPsk && prevUserPsk !== this.userPsk) prevUserPsk.fill(0);
      if (prevDevicePsk && prevDevicePsk !== this.devicePsk) prevDevicePsk.fill(0);
      return {
        ok: true,
        errorCode: null,
        httpStatus: Number(res.status || 200),
        message: 'Gerät angemeldet — warte auf Freigabe im Setup Studio.',
      };
    } finally {
      if (pendingUserKey && !committedUserKey) {
        pendingUserKey.fill(0);
      }
      if (pendingUserPsk && !committedUserPsk) {
        pendingUserPsk.fill(0);
      }
      if (pendingDevicePsk && !committedDevicePsk) {
        pendingDevicePsk.fill(0);
      }
      if (pendingInitialLiveAppKeyV1 && !transferredInitialLiveAppKeyV1) {
        pendingInitialLiveAppKeyV1.fill(0);
      }
    }
  }

  /**
   * Standalone-PWA & Android/Fire-TV APK Ed25519 Challenge-Response Flow:
   * POST /api/v1/auth/apk/challenge -> sign("TELEPORT_V1_APK_AUTH:" + challenge_token) -> POST /api/v1/auth/apk/verify
   */
  public async authenticateStandaloneChallengeResponse(opts: { force?: boolean } = {}): Promise<boolean> {
    if (this.isExplicitLogoutActive()) {
      return false;
    }
    if (!opts.force && this.deviceRegisteredOnServer === false) {
      return false;
    }
    const opEpoch = this.sessionMutationEpoch;
    const dev = await this.ensureDeviceKeypair();
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return false;
    }
    const chalRes = await fetch('/api/v1/auth/apk/challenge', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: dev.device_id,
        user_hash: this.meta.user_hash || undefined,
      }),
    });
    const chalData = (await chalRes.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      device_revoked?: boolean;
      challenge_token?: string;
    } | null;
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return false;
    }
    if (!chalRes.ok || !chalData?.ok || !chalData.challenge_token) {
      const chalErrCode = String(chalData?.error || '').trim().toUpperCase();
      const shouldWipeOnChal =
        chalRes.status === 403 &&
        (Boolean(chalData?.device_revoked) ||
          chalErrCode === 'DEVICE_REVOKED' ||
          chalErrCode === 'USER_REVOKED' ||
          (chalErrCode === 'DEVICE_OR_USER_REVOKED' &&
            (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true)));
      if (shouldWipeOnChal) {
        await this.handleDeviceRevoked('apk_challenge', chalErrCode || 'DEVICE_REVOKED');
      } else if (
        chalRes.status === 403 &&
        (chalErrCode === 'DEVICE_OR_USER_REVOKED' || chalErrCode === 'DEVICE_NOT_REGISTERED')
      ) {
        this.deviceRegisteredOnServer = false;
      }
      return false;
    }

    const signature_b64u = signDeviceChallenge(
      this.getDeviceEd25519PrivKey(),
      chalData.challenge_token
    );

    const verRes = await fetch('/api/v1/auth/apk/verify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        device_id: dev.device_id,
        user_hash: this.meta.user_hash || undefined,
        challenge_token: chalData.challenge_token,
        signature_b64u,
      }),
    });
    const verData = (await verRes.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      device_revoked?: boolean;
      session_token?: string;
      user_hash?: string;
      role?: UserRole;
      db_epoch_id?: string;
      current_key_version?: number;
      wrapped_user_key_b64u?: string;
      wrapped_app_key_b64u?: string;
      wrapped_app_keys?: Record<string, string>;
      envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }>;
    } | null;

    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return false;
    }
    if (!verRes.ok || !verData?.ok || !verData.session_token) {
      const errCode = String(verData?.error || '').trim().toUpperCase();
      const shouldWipeOnVerify =
        verRes.status === 403 &&
        (Boolean(verData?.device_revoked) ||
          errCode === 'DEVICE_REVOKED' ||
          errCode === 'USER_REVOKED' ||
          (errCode === 'DEVICE_OR_USER_REVOKED' &&
            (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true)));
      if (shouldWipeOnVerify) {
        await this.handleDeviceRevoked('apk_verify', errCode || 'DEVICE_REVOKED');
      } else if (
        verRes.status === 403 &&
        (errCode === 'DEVICE_OR_USER_REVOKED' || errCode === 'DEVICE_NOT_REGISTERED')
      ) {
        this.deviceRegisteredOnServer = false;
      }
      return false;
    }

    this.deviceRegisteredOnServer = true;
    this.clearPendingInviteToken();
    this.setSessionToken(verData.session_token);
    if (verData.user_hash) {
      if (this.meta.user_hash && this.meta.user_hash !== verData.user_hash) {
        await this.resetKeysForAccountSwitch(verData.user_hash);
      } else {
        this.meta.user_hash = verData.user_hash;
      }
    }
    if (verData.role) this.meta.role = verData.role;
    if (verData.db_epoch_id) this.handleDbEpochCheck(verData.db_epoch_id);
    if (typeof verData.current_key_version === 'number') {
      this.verifyAndUpdateMonotonicKeyVersion(verData.current_key_version);
    }

    let appEnvelopesInput:
      | Array<{ key_version: number; wrapped_app_key_b64u: string }>
      | Record<string, string>
      | undefined =
      Array.isArray(verData.envelopes) && verData.envelopes.length > 0
        ? verData.envelopes
        : verData.wrapped_app_keys &&
            typeof verData.wrapped_app_keys === 'object' &&
            Object.keys(verData.wrapped_app_keys).length > 0
          ? verData.wrapped_app_keys
          : undefined;
    if (!appEnvelopesInput && verData.wrapped_app_key_b64u) {
      const kv = Math.max(1, Number(verData.current_key_version || this.meta.highest_seen_key_version || 1));
      appEnvelopesInput = [{ key_version: kv, wrapped_app_key_b64u: verData.wrapped_app_key_b64u }];
    }

    await this.unwrapReceivedEnvelopes(verData.wrapped_user_key_b64u, appEnvelopesInput);
    if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
      return false;
    }
    await this.persistToHardwareStorage();
    return true;
  }

  // --------------------------------------------------------------------------
  // 3. Vault Config (TOFU Pinning) & Self-Envelopes Refresh (409 Auto-Recovery)
  // --------------------------------------------------------------------------

  private handleDbEpochCheck(serverEpochId: string): void {
    const clean = String(serverEpochId || '').trim();
    if (!clean) return;
    const prevEpoch = String(this.meta.db_epoch_id || '').trim();
    // Security invariant: NEVER reset highest_seen_key_version on server db_epoch_id changes,
    // otherwise a compromised server could bypass monotonic key_version rollback protection.
    this.meta.db_epoch_id = clean;
    if (prevEpoch && prevEpoch !== clean) {
      this.vaultConfigCache = null;
      this.envelopesTtlCache = null;
      this.lastEnvelopesEtag = '';
      this.lastEnvelopesDeviceId = '';
      emitKeyringWindowEvent('tp:v1-db-epoch-changed', {
        previousEpoch: prevEpoch,
        newEpoch: clean,
        timestamp: Date.now(),
      });
    }
  }

  public invalidateRequestCaches(): void {
    this.vaultConfigCache = null;
    this.envelopesTtlCache = null;
    this.listDevicesCache = null;
  }

  public getLastVaultConfigPayload(): Record<string, unknown> | null {
    if (!this.vaultConfigCache || this.vaultConfigCache.sessionToken !== this.sessionToken) {
      return null;
    }
    return this.vaultConfigCache.rawPayload ? { ...this.vaultConfigCache.rawPayload } : null;
  }

  public async fetchVaultConfigAndPinTofu(
    opts: { force?: boolean; ttlMs?: number } = {}
  ): Promise<TeleportKeyringMeta> {
    const ttlMs =
      typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs)
        ? Math.max(0, opts.ttlMs)
        : 60_000;
    if (
      !opts.force &&
      ttlMs > 0 &&
      this.vaultConfigCache &&
      this.vaultConfigCache.sessionToken === this.sessionToken &&
      Date.now() - this.vaultConfigCache.fetchedAt < ttlMs
    ) {
      return this.meta;
    }
    if (this.vaultConfigInFlight) {
      return this.vaultConfigInFlight;
    }
    const prevEtag =
      !opts.force &&
      this.vaultConfigCache &&
      this.vaultConfigCache.sessionToken === this.sessionToken &&
      this.vaultConfigCache.etag
        ? this.vaultConfigCache.etag
        : '';
    const task = (async (): Promise<TeleportKeyringMeta> => {
      const reqHeaders: Record<string, string> = {};
      if (prevEtag) {
        reqHeaders['If-None-Match'] = prevEtag;
      }
      const res = await this.fetchWithKeyringAuth('/api/tma/vault/config', {
        method: 'GET',
        headers: reqHeaders,
      });
      if (res.status === 304 && this.vaultConfigCache) {
        this.vaultConfigCache = {
          ...this.vaultConfigCache,
          fetchedAt: Date.now(),
          etag: res.headers.get('ETag') || prevEtag,
          meta: { ...this.meta },
        };
        return this.meta;
      }
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        tg_api_configured?: boolean;
        tmdb_configured?: boolean;
        api_id?: number | null;
        api_hash?: string | null;
        active_bot_username?: string;
        admin_ed25519_pubkey?: string;
        beacon_chat_id?: string;
        current_key_version?: number;
        db_epoch_id?: string;
        r2_snapshot_public_url?: string | null;
      } | null;

      if (res.ok && data && data.ok) {
        if (data.db_epoch_id) this.handleDbEpochCheck(data.db_epoch_id);
        if (data.admin_ed25519_pubkey) {
          this.pinAdminEd25519PubKeyTofu(data.admin_ed25519_pubkey, 'server');
          const verifiedServerKey = this.normalizeEd25519PubKeyB64u(data.admin_ed25519_pubkey);
          if (verifiedServerKey) {
            this.serverAdminPubKeyPrecheckCache = {
              pubKeyB64u: verifiedServerKey,
              fetchedAt: Date.now(),
            };
          }
        }
        if (typeof data.beacon_chat_id === 'string' && data.beacon_chat_id.trim()) {
          this.pinBeaconChatIdTofu(data.beacon_chat_id);
        }
        if (typeof data.r2_snapshot_public_url === 'string' && data.r2_snapshot_public_url.trim()) {
          const normalizedR2 = normalizePublicHttpsOriginUrl(data.r2_snapshot_public_url);
          if (normalizedR2) {
            this.meta.r2_snapshot_public_url = normalizedR2;
          }
        } else if (data.r2_snapshot_public_url === null) {
          this.meta.r2_snapshot_public_url = '';
        }
        if (data.tg_api_configured === false) {
          this.meta.api_id = 0;
          this.meta.api_hash = '';
        } else {
          if (typeof data.api_id === 'number' && data.api_id > 0) {
            this.meta.api_id = data.api_id;
          }
          if (typeof data.api_hash === 'string' && data.api_hash) {
            this.meta.api_hash = data.api_hash;
          }
        }
        if (typeof data.active_bot_username === 'string') {
          this.meta.active_bot_username = data.active_bot_username;
        }
        if (typeof data.current_key_version === 'number') {
          const hasServerKey = this.verifyAndUpdateMonotonicKeyVersion(data.current_key_version);
          if (!hasServerKey) {
            await this.refreshSelfEnvelopes({ force: true });
          }
        }
        await this.persistToHardwareStorage();
        this.vaultConfigCache = {
          fetchedAt: Date.now(),
          sessionToken: this.sessionToken,
          etag: res.headers.get('ETag') || '',
          meta: { ...this.meta },
          rawPayload: { ...(data as Record<string, unknown>) },
        };
      }
      return this.meta;
    })();
    this.vaultConfigInFlight = task;
    try {
      return await task;
    } finally {
      if (this.vaultConfigInFlight === task) {
        this.vaultConfigInFlight = null;
      }
    }
  }

  public getLastSelfEnvelopesResult(): SelfEnvelopesCheckResult | null {
    return this.lastSelfEnvelopesResult ? { ...this.lastSelfEnvelopesResult } : null;
  }

  public async checkSelfEnvelopesDetailed(
    opts: { force?: boolean; ttlMs?: number } = {}
  ): Promise<SelfEnvelopesCheckResult> {
    const ok = await this.refreshSelfEnvelopes(opts);
    if (this.lastSelfEnvelopesResult) {
      return { ...this.lastSelfEnvelopesResult };
    }
    return {
      ok,
      notModified: false,
      status: ok ? 200 : 0,
      receivedCount: 0,
      unwrappedCount: 0,
      unwrapErrors: 0,
      hasLiveAppKey: this.hasLiveAppKey(),
      deviceRegistered: this.deviceRegisteredOnServer,
      retryAfterMs: 0,
      checkedAt: Date.now(),
    };
  }

  public async refreshMyEnvelopes(
    opts: { force?: boolean; ttlMs?: number } = {}
  ): Promise<boolean> {
    return this.refreshSelfEnvelopes(opts);
  }

  public async refreshSelfEnvelopesCached(ttlMs = 15_000): Promise<boolean> {
    return this.refreshSelfEnvelopes({ ttlMs });
  }

  private parseRetryAfterHeaderMs(rawHeader: string | null): number {
    const raw = String(rawHeader || '').trim();
    if (!raw) return 0;
    const asSec = Number(raw);
    if (Number.isFinite(asSec) && asSec > 0) {
      return Math.max(5000, Math.min(120000, Math.round(asSec * 1000)));
    }
    const asDateMs = Date.parse(raw);
    if (Number.isFinite(asDateMs)) {
      const delta = asDateMs - Date.now();
      if (delta > 0) return Math.max(5000, Math.min(120000, Math.round(delta)));
    }
    return 0;
  }

  public async refreshSelfEnvelopes(
    opts: { force?: boolean; ttlMs?: number } = {}
  ): Promise<boolean> {
    const ttlMs =
      typeof opts.ttlMs === 'number' && Number.isFinite(opts.ttlMs)
        ? Math.max(0, opts.ttlMs)
        : 0;
    const hasExpectedHighestKey =
      this.liveAppKeys.size > 0 &&
      (this.meta.highest_seen_key_version <= 0 ||
        this.liveAppKeys.has(this.meta.highest_seen_key_version));
    if (
      !opts.force &&
      ttlMs > 0 &&
      (!this.lastEnvelopesHadKeys || hasExpectedHighestKey) &&
      this.envelopesTtlCache &&
      this.envelopesTtlCache.sessionToken === this.sessionToken &&
      this.deviceKeys?.device_id &&
      this.envelopesTtlCache.deviceId === this.deviceKeys.device_id &&
      Date.now() - this.envelopesTtlCache.fetchedAt < ttlMs
    ) {
      return this.envelopesTtlCache.ok;
    }
    if (this.refreshEnvelopesInFlight) {
      const inFlightOk = await this.refreshEnvelopesInFlight;
      if (
        !opts.force ||
        (this.liveAppKeys.size > 0 &&
          (this.meta.highest_seen_key_version <= 0 ||
            this.liveAppKeys.has(this.meta.highest_seen_key_version)))
      ) {
        return inFlightOk;
      }
    }
    if (this.isExplicitLogoutActive()) {
      return false;
    }
    const prevRl = this.lastSelfEnvelopesResult;
    if (
      prevRl &&
      !prevRl.ok &&
      (prevRl.status === 429 || prevRl.status === 503) &&
      prevRl.retryAfterMs > 0 &&
      prevRl.checkedAt > 0 &&
      Date.now() < prevRl.checkedAt + prevRl.retryAfterMs
    ) {
      return false;
    }
    const opEpoch = this.sessionMutationEpoch;
    const task = (async (): Promise<boolean> => {
      const dev = await this.ensureDeviceKeypair();
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return false;
      }
      const tgInitData = this.isExplicitLogoutActive() ? '' : (getTelegramWebApp()?.initData || '');
      const hasCompleteLocalKeys =
        this.liveAppKeys.size > 0 &&
        (this.meta.highest_seen_key_version <= 0 ||
          this.liveAppKeys.has(this.meta.highest_seen_key_version));
      const canSendEtag = Boolean(
        !opts.force &&
          this.lastEnvelopesEtag &&
          this.lastEnvelopesDeviceId === dev.device_id &&
          (!this.lastEnvelopesHadKeys || hasCompleteLocalKeys)
      );
      const devAuthHdrs = this.buildPureBrowserDeviceAuthHeaders('GET', '/api/v1/envelopes/self');
      const res = await fetch(
        `/api/v1/envelopes/self?device_id=${encodeURIComponent(dev.device_id)}`,
        {
          method: 'GET',
          headers: {
            ...(this.sessionToken
              ? {
                  Authorization: `Bearer ${this.sessionToken}`,
                  'X-Teleport-Session': this.sessionToken,
                }
              : {}),
            ...(tgInitData ? { 'X-Telegram-Init-Data': tgInitData } : {}),
            ...(canSendEtag ? { 'If-None-Match': this.lastEnvelopesEtag } : {}),
            'X-Device-Id': dev.device_id,
            ...(devAuthHdrs || {}),
          },
        }
      );

      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return false;
      }
      // 304 Not Modified: Worker bestätigt unveränderten Key-Zustand -> 0 JSON-Parse, 0 Krypto-Unwrap, 0 Storage-Write!
      if (res.status === 304) {
        const nextEtag = String(res.headers.get('ETag') || '').trim();
        if (nextEtag) {
          this.lastEnvelopesEtag = nextEtag;
          this.lastEnvelopesDeviceId = dev.device_id;
        }
        const now304 = Date.now();
        this.lastSelfEnvelopesResult = {
          ok: true,
          notModified: true,
          status: 304,
          receivedCount: 0,
          unwrappedCount: 0,
          unwrapErrors: 0,
          hasLiveAppKey: this.hasLiveAppKey(),
          deviceRegistered: this.deviceRegisteredOnServer,
          retryAfterMs: 0,
          checkedAt: now304,
        };
        this.envelopesTtlCache = {
          fetchedAt: now304,
          deviceId: dev.device_id,
          sessionToken: this.sessionToken,
          ok: true,
        };
        return true;
      }

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        device_revoked?: boolean;
        detail?: string;
        user_hash?: string;
        is_vip?: boolean;
        device_tier?: WelcomeDeviceTier;
        device_registered?: boolean;
        device_has_reg_mac?: boolean;
        current_key_version?: number;
        has_current_key_envelope?: boolean;
        server_time_ms?: number;
        wrapped_user_key_b64u?: string;
        envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }>;
        wrapped_app_keys?: Record<string, string>;
      } | null;

      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return false;
      }

      if (data && typeof data.server_time_ms === 'number' && Number.isFinite(data.server_time_ms)) {
        this.serverTimeOffsetMs = Math.round(data.server_time_ms - Date.now());
        this.clockSynced = true;
        this.evaluateClockSkewAndEmit('envelopes_self');
      }

      if (!res.ok || !data || !data.ok) {
        const retryAfterMs =
          res.status === 429 || res.status === 503
            ? this.parseRetryAfterHeaderMs(res.headers.get('Retry-After'))
            : 0;
        const errCode = String(data?.error || '').trim();
        const errCodeUpper = errCode.toUpperCase();
        let effectiveRetryAfterMs = retryAfterMs;
        if (
          res.status === 403 &&
          (errCodeUpper === 'DEVICE_REVOKED' ||
            Boolean(data?.device_revoked) ||
            (errCodeUpper === 'DEVICE_OR_USER_REVOKED' &&
              (this.liveAppKeys.size > 0 || this.deviceRegisteredOnServer === true)))
        ) {
          await this.handleDeviceRevoked('/api/v1/envelopes/self', String(data?.detail || ''));
        } else {
          const isD1WriteLimit = errCodeUpper.includes('D1_DAILY_WRITE_LIMIT_EXCEEDED');
          if (res.status === 429 || isD1WriteLimit || (res.status === 503 && retryAfterMs > 0)) {
            const effMs = Math.max(retryAfterMs, isD1WriteLimit ? 60_000 : 10_000);
            effectiveRetryAfterMs = effMs;
            emitKeyringWindowEvent('tp:v1-rate-limit', {
              status: res.status,
              code: isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : (errCode || 'RATE_LIMITED'),
              retryAfterMs: effMs,
              untilMs: Date.now() + effMs,
              message: translateDeviceErrorToGerman(isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : (errCode || 'RATE_LIMITED')),
              source: '/api/v1/envelopes/self',
            });
          } else if (res.status === 401) {
            const now = Date.now();
            if (now - this.lastSessionExpiredEmitAt > 2500) {
              this.lastSessionExpiredEmitAt = now;
              emitKeyringWindowEvent('tp:v1-session-expired', {
                status: 401,
                hadInitData: Boolean(getTelegramWebApp()?.initData),
                url: '/api/v1/envelopes/self',
                timestamp: now,
              });
            }
          }
        }
        this.lastSelfEnvelopesResult = {
          ok: false,
          notModified: false,
          status: res.status,
          receivedCount: 0,
          unwrappedCount: 0,
          unwrapErrors: 0,
          hasLiveAppKey: this.hasLiveAppKey(),
          deviceRegistered: this.deviceRegisteredOnServer,
          retryAfterMs: effectiveRetryAfterMs,
          checkedAt: Date.now(),
        };
        return false;
      }
      const respEtag = String(res.headers.get('ETag') || '').trim();
      this.deviceRevoked = false;
      if (typeof data.device_registered === 'boolean') {
        this.deviceRegisteredOnServer = data.device_registered;
      }
      if (typeof data.device_has_reg_mac === 'boolean') {
        this.deviceHasRegMacOnServer = data.device_has_reg_mac;
      }
      if (data.user_hash) {
        if (this.meta.user_hash && this.meta.user_hash !== data.user_hash) {
          await this.resetKeysForAccountSwitch(data.user_hash);
        } else {
          this.meta.user_hash = data.user_hash;
        }
      }
      if (typeof data.is_vip === 'boolean') {
        this.meta.is_vip = data.is_vip;
      }
      if (data.device_tier === 'leaf' || data.device_tier === 'trusted') {
        if (data.device_tier === 'leaf' && this.meta.device_tier === 'trusted') {
          if (this.userPsk) {
            this.userPsk.fill(0);
            this.userPsk = null;
          }
          if (this.devicePsk) {
            this.devicePsk.fill(0);
            this.devicePsk = null;
          }
          await Promise.all([
            secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
            secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
          ]).catch(() => {});
        }
        this.meta.device_tier = data.device_tier;
      }
      const prevMaxLocalKv =
        this.liveAppKeys.size > 0 ? Math.max(...Array.from(this.liveAppKeys.keys())) : 0;
      if (typeof data.current_key_version === 'number') {
        this.verifyAndUpdateMonotonicKeyVersion(data.current_key_version);
      }
      const envelopesPayload =
        Array.isArray(data.envelopes) && data.envelopes.length > 0
          ? data.envelopes
          : data.wrapped_app_keys && typeof data.wrapped_app_keys === 'object'
            ? data.wrapped_app_keys
            : data.envelopes;
      const receivedCount = Array.isArray(envelopesPayload)
        ? envelopesPayload.length
        : envelopesPayload && typeof envelopesPayload === 'object'
          ? Object.keys(envelopesPayload).length
          : 0;
      const unwrapRes = await this.unwrapReceivedEnvelopes(data.wrapped_user_key_b64u, envelopesPayload);
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        return false;
      }
      const nextMaxLocalKv =
        this.liveAppKeys.size > 0 ? Math.max(...Array.from(this.liveAppKeys.keys())) : 0;
      const serverCurrentKv = Math.max(
        Number(data.current_key_version || 0),
        Number(this.meta.highest_seen_key_version || 0)
      );
      if (nextMaxLocalKv > prevMaxLocalKv && prevMaxLocalKv > 0) {
        this.pendingKeyRotationVersion = 0;
        emitKeyringWindowEvent('tp:v1-key-rotated', {
          keyVersion: nextMaxLocalKv,
          previousVersion: prevMaxLocalKv,
          timestamp: Date.now(),
        });
      } else if (
        serverCurrentKv > 0 &&
        serverCurrentKv > nextMaxLocalKv &&
        (prevMaxLocalKv > 0 || this.deviceRegisteredOnServer === true)
      ) {
        this.pendingKeyRotationVersion = serverCurrentKv;
        emitKeyringWindowEvent('tp:v1-key-rotation-pending', {
          requiredKeyVersion: serverCurrentKv,
          currentLocalKeyVersion: nextMaxLocalKv,
          source: 'envelopes_self',
          timestamp: Date.now(),
        });
      } else if (this.pendingKeyRotationVersion > 0 && nextMaxLocalKv >= this.pendingKeyRotationVersion) {
        this.pendingKeyRotationVersion = 0;
        emitKeyringWindowEvent('tp:v1-key-rotation-pending', {
          requiredKeyVersion: 0,
          currentLocalKeyVersion: nextMaxLocalKv,
          resolved: true,
          source: 'envelopes_self',
          timestamp: Date.now(),
        });
      }
      const serverReportedEnvelopes = receivedCount > 0 || data.has_current_key_envelope === true;
      const unwrappedCleanly = serverReportedEnvelopes
        ? unwrapRes.errors === 0 &&
          this.liveAppKeys.size > 0 &&
          (serverCurrentKv <= 0 || this.liveAppKeys.has(serverCurrentKv))
        : unwrapRes.errors === 0;
      if (respEtag && unwrappedCleanly) {
        this.lastEnvelopesEtag = respEtag;
        this.lastEnvelopesDeviceId = dev.device_id;
        this.lastEnvelopesHadKeys = serverReportedEnvelopes || this.liveAppKeys.size > 0;
      } else {
        this.lastEnvelopesEtag = '';
        this.lastEnvelopesDeviceId = '';
        this.lastEnvelopesHadKeys = false;
      }
      await this.persistToHardwareStorage();
      const nowOk = Date.now();
      this.lastSelfEnvelopesResult = {
        ok: true,
        notModified: false,
        status: res.status,
        receivedCount,
        unwrappedCount: unwrapRes.appKeysUnwrapped,
        unwrapErrors: unwrapRes.errors,
        hasLiveAppKey: this.hasLiveAppKey(),
        deviceRegistered: this.deviceRegisteredOnServer,
        retryAfterMs: 0,
        checkedAt: nowOk,
      };
      this.envelopesTtlCache = unwrappedCleanly
        ? {
            fetchedAt: nowOk,
            deviceId: dev.device_id,
            sessionToken: this.sessionToken,
            ok: true,
          }
        : null;
      return true;
    })();
    this.refreshEnvelopesInFlight = task;
    try {
      return await task;
    } finally {
      if (this.refreshEnvelopesInFlight === task) {
        this.refreshEnvelopesInFlight = null;
      }
    }
  }

  private async unwrapReceivedEnvelopes(
    wrappedUserKeyB64u?: string,
    envelopes?: Array<{ key_version: number; wrapped_app_key_b64u: string }> | Record<string, string>,
    opts?: { pairPsk?: Uint8Array | null; userKeySlot?: 'user' | 'pair-user'; requireV2?: boolean }
  ): Promise<{ userKeyUnwrapped: boolean; appKeysUnwrapped: number; errors: number }> {
    const result = { userKeyUnwrapped: false, appKeysUnwrapped: 0, errors: 0 };
    const dev = await this.ensureDeviceKeypair();
    const userHash = this.meta.user_hash;
    if (!userHash) return result;
    const migratedFromUh =
      this.getMigratedFromUserHash() && this.getMigratedFromUserHash() !== userHash
        ? this.getMigratedFromUserHash()
        : '';

    if (
      this.userPsk &&
      this.userPsk.byteLength === 32 &&
      dev.device_id &&
      dev.platform !== 'android_tv' &&
      this.meta.device_tier !== 'leaf'
    ) {
      try {
        const expectedDevPsk = await deriveDevicePsk(this.userPsk, userHash, dev.device_id);
        if (this.devicePsk && this.devicePsk !== expectedDevPsk) {
          this.devicePsk.fill(0);
        }
        this.devicePsk = expectedDevPsk;
      } catch (_pskErr) {}
    }

    if (wrappedUserKeyB64u && typeof wrappedUserKeyB64u === 'string') {
      const userSlot = opts?.userKeySlot || 'user';
      const activePskForUser =
        userSlot === 'pair-user'
          ? opts?.pairPsk ?? this.pendingPairPsk
          : this.devicePsk;
      try {
        let unwrapped: { version: 1 | 2; plaintext: Uint8Array };
        let unwrappedViaMigratedAad = false;
        try {
          unwrapped = await unwrapKeyForDeviceX25519Auto({
            wrappedKeyB64u: wrappedUserKeyB64u,
            recipientEncPrivKey: this.getDeviceX25519PrivKey(),
            activePsk: activePskForUser,
            requireV2: Boolean(opts?.requireV2 || (activePskForUser && activePskForUser.byteLength === 32)),
            userHash,
            deviceId: dev.device_id,
            keySlot: userSlot,
          });
        } catch (primaryUserKeyErr) {
          if (!migratedFromUh || userSlot === 'pair-user') throw primaryUserKeyErr;
          let fallbackUserPsk: Uint8Array | null = null;
          try {
            if (this.userPsk && this.userPsk.byteLength === 32 && dev.device_id) {
              fallbackUserPsk = await deriveDevicePsk(this.userPsk, migratedFromUh, dev.device_id);
            }
            unwrapped = await unwrapKeyForDeviceX25519Auto({
              wrappedKeyB64u: wrappedUserKeyB64u,
              recipientEncPrivKey: this.getDeviceX25519PrivKey(),
              activePsk: fallbackUserPsk,
              requireV2: Boolean(opts?.requireV2 || (fallbackUserPsk && fallbackUserPsk.byteLength === 32)),
              userHash: migratedFromUh,
              deviceId: dev.device_id,
              keySlot: userSlot,
            });
            unwrappedViaMigratedAad = true;
          } finally {
            fallbackUserPsk?.fill(0);
          }
        }
        if (unwrapped.version === 2) {
          try {
            const decoded = decodeWrappedUserKeyPayload(unwrapped.plaintext);
            const invalidUserKey =
              decoded.userPrivateKey32.byteLength !== 32 || isAllZeroBytes(decoded.userPrivateKey32);
            const invalidDevicePsk =
              decoded.devicePsk32.byteLength !== 32 || isAllZeroBytes(decoded.devicePsk32);
            const invalidUserPsk =
              decoded.kind === 'primary' &&
              decoded.userPsk32 !== undefined &&
              (decoded.userPsk32.byteLength !== 32 || isAllZeroBytes(decoded.userPsk32));
            if (invalidUserKey || invalidDevicePsk || invalidUserPsk) {
              decoded.userPrivateKey32.fill(0);
              decoded.devicePsk32.fill(0);
              decoded.userPsk32?.fill(0);
              result.errors++;
            } else {
              if (this.userPrivateKey && this.userPrivateKey !== decoded.userPrivateKey32) {
                this.userPrivateKey.fill(0);
              }
              this.userPrivateKey = decoded.userPrivateKey32;
              if (decoded.kind === 'primary' && decoded.userPsk32) {
                if (this.meta.device_tier === 'leaf' || this.deviceKeys?.platform === 'android_tv') {
                  decoded.userPsk32.fill(0);
                  throw new Error('LEAF_NO_USER_PSK: TV-/Leaf-Geräte dürfen keinen accountweiten user_psk speichern.');
                }
                if (this.userPsk && this.userPsk !== decoded.userPsk32) {
                  this.userPsk.fill(0);
                }
                this.userPsk = decoded.userPsk32;
              }
              if (unwrappedViaMigratedAad) {
                decoded.devicePsk32.fill(0);
                if (
                  this.userPsk &&
                  this.userPsk.byteLength === 32 &&
                  dev.device_id &&
                  dev.platform !== 'android_tv' &&
                  this.meta.device_tier !== 'leaf'
                ) {
                  const freshDevPsk = await deriveDevicePsk(this.userPsk, userHash, dev.device_id);
                  if (this.devicePsk && this.devicePsk !== freshDevPsk) {
                    this.devicePsk.fill(0);
                  }
                  this.devicePsk = freshDevPsk;
                }
              } else {
                if (this.devicePsk && this.devicePsk !== decoded.devicePsk32) {
                  this.devicePsk.fill(0);
                }
                this.devicePsk = decoded.devicePsk32;
              }
              result.userKeyUnwrapped = true;
            }
          } finally {
            unwrapped.plaintext.fill(0);
          }
        } else if (unwrapped.plaintext.byteLength === 32 && !isAllZeroBytes(unwrapped.plaintext)) {
          if (this.userPrivateKey && this.userPrivateKey !== unwrapped.plaintext) {
            this.userPrivateKey.fill(0);
          }
          this.userPrivateKey = unwrapped.plaintext;
          result.userKeyUnwrapped = true;
        } else {
          unwrapped.plaintext.fill(0);
          result.errors++;
        }
      } catch (_err) {
        result.errors++;
      }
    }

    const unwrapAppEntry = async (kv: number, wrapped: string): Promise<void> => {
      try {
        let unwrapped: { version: 1 | 2; plaintext: Uint8Array };
        try {
          unwrapped = await unwrapKeyForDeviceX25519Auto({
            wrappedKeyB64u: wrapped,
            recipientEncPrivKey: this.getDeviceX25519PrivKey(),
            activePsk: this.devicePsk,
            requireV2: Boolean(opts?.requireV2 || (this.devicePsk && this.devicePsk.byteLength === 32)),
            userHash,
            deviceId: dev.device_id,
            keySlot: String(kv),
            expectedPlaintextLength: 32,
          });
        } catch (primaryAppErr) {
          if (!migratedFromUh) throw primaryAppErr;
          let fallbackDevPsk: Uint8Array | null = null;
          try {
            if (
              this.userPsk &&
              this.userPsk.byteLength === 32 &&
              dev.device_id &&
              dev.platform !== 'android_tv' &&
              this.meta.device_tier !== 'leaf'
            ) {
              fallbackDevPsk = await deriveDevicePsk(this.userPsk, migratedFromUh, dev.device_id);
            }
            unwrapped = await unwrapKeyForDeviceX25519Auto({
              wrappedKeyB64u: wrapped,
              recipientEncPrivKey: this.getDeviceX25519PrivKey(),
              activePsk: fallbackDevPsk,
              requireV2: Boolean(opts?.requireV2 || (fallbackDevPsk && fallbackDevPsk.byteLength === 32)),
              userHash: migratedFromUh,
              deviceId: dev.device_id,
              keySlot: String(kv),
              expectedPlaintextLength: 32,
            });
          } finally {
            fallbackDevPsk?.fill(0);
          }
        }
        let transferred = false;
        try {
          if (unwrapped.plaintext.byteLength === 32 && !isAllZeroBytes(unwrapped.plaintext)) {
            this.setMonotonicLiveAppKey(kv, unwrapped.plaintext);
            transferred = true;
            result.appKeysUnwrapped++;
          } else {
            result.errors++;
          }
        } finally {
          if (!transferred) {
            unwrapped.plaintext.fill(0);
          }
        }
      } catch (_err) {
        result.errors++;
      }
    };

    const prevSuppressUnwrap = this.suppressLiveAppKeyEmit;
    this.suppressLiveAppKeyEmit = true;
    try {
      if (Array.isArray(envelopes)) {
        for (const envItem of envelopes) {
          const kv = Number(envItem?.key_version);
          const wrapped = envItem?.wrapped_app_key_b64u;
          if (!Number.isSafeInteger(kv) || kv < 1 || !wrapped) continue;
          await unwrapAppEntry(kv, wrapped);
        }
      } else if (envelopes && typeof envelopes === 'object') {
        for (const [kvStr, wrapped] of Object.entries(envelopes)) {
          const kv = Number(kvStr);
          if (!Number.isSafeInteger(kv) || kv < 1 || typeof wrapped !== 'string') continue;
          await unwrapAppEntry(kv, wrapped);
        }
      }
    } finally {
      this.suppressLiveAppKeyEmit = prevSuppressUnwrap;
    }
    return result;
  }

  private async solvePairingPow(powChallenge: string, difficulty: number): Promise<string> {
    const bits = Math.max(0, Math.min(28, Number(difficulty) || 0));
    const fullBytes = Math.floor(bits / 8);
    const remBits = bits % 8;
    const remMask = remBits > 0 ? (0xff << (8 - remBits)) & 0xff : 0;
    const prefix = `tp-v2-pow:${powChallenge}:`;

    for (let counter = 0; counter < 5_000_000; counter++) {
      const nonce = counter.toString(36);
      const digest = await sha256Bytes(prefix + nonce);
      let ok = true;
      for (let i = 0; i < fullBytes; i++) {
        if (digest[i] !== 0) {
          ok = false;
          break;
        }
      }
      if (ok && remBits > 0 && (digest[fullBytes] & remMask) !== 0) {
        ok = false;
      }
      if (ok) {
        return nonce;
      }
    }
    throw new Error('Pairing-PoW konnte nicht gelöst werden.');
  }

  // --------------------------------------------------------------------------
  // 4. Strict V1.4 2-Step SAS Pairing (PoW, pair_psk #fragment, 0x02 Envelopes)
  // --------------------------------------------------------------------------

  /**
   * Step 1 on New Device (TV / Standalone PWA):
   * Fetches GET /api/v1/pairing/pow, solves PoW, persists fresh 32-B pair_psk locally,
   * calls POST /api/v1/pairing/start, builds QR URL with pair_psk strictly in #fragment
   * (never in query params or D1), and starts signed polling on /api/v1/pairing/poll.
   */
  public async startNewDevicePairing(
    onStatusChange?: (state: PairingStartState) => void
  ): Promise<PairingStartState> {
    if (this.pairingStartInFlight) {
      return this.pairingStartInFlight;
    }
    const task = this._startNewDevicePairingInternal(onStatusChange);
    this.pairingStartInFlight = task;
    try {
      return await task;
    } finally {
      if (this.pairingStartInFlight === task) {
        this.pairingStartInFlight = null;
      }
    }
  }

  private async _startNewDevicePairingInternal(
    onStatusChange?: (state: PairingStartState) => void
  ): Promise<PairingStartState> {
    this.stopNewDevicePairingPoll();
    await this.syncClockOffsetOnce();
    const dev = await this.ensureDeviceKeypair();

    // 1. Fetch & solve short-lived HMAC PoW challenge (GET /api/v1/pairing/pow)
    const powRes = await fetch('/api/v1/pairing/pow', { method: 'GET' });
    const powData = (await powRes.json().catch(() => null)) as {
      ok?: boolean;
      pow_challenge?: string;
      difficulty?: number;
      error?: string;
      retry_after_ms?: number;
    } | null;
    if (!powRes.ok || !powData?.ok || !powData.pow_challenge) {
      if (powRes.status === 429 || powRes.status === 503) {
        const errCode = String(powData?.error || (powRes.status === 429 ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE'));
        const isD1 = errCode.toUpperCase().includes('D1_DAILY_WRITE_LIMIT_EXCEEDED');
        const retryMs = Math.max(
          this.parseRetryAfterHeaderMs(powRes.headers.get('Retry-After')),
          Number(powData?.retry_after_ms || 0),
          isD1 ? 60_000 : 10_000
        );
        emitKeyringWindowEvent('tp:v1-rate-limit', {
          status: powRes.status,
          code: isD1 ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode,
          retryAfterMs: retryMs,
          untilMs: Date.now() + retryMs,
          message: translateDeviceErrorToGerman(isD1 ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode),
          source: '/api/v1/pairing/pow',
        });
      }
      throw new Error(translateDeviceErrorToGerman(powData?.error || 'Pairing-PoW konnte nicht geladen werden.'));
    }
    const powNonce = await this.solvePairingPow(
      String(powData.pow_challenge),
      Number(powData.difficulty ?? 12)
    );

    // 2. Generate & atomically persist fresh 32-B pair_psk BEFORE POST /api/v1/pairing/start
    const pairPsk = randomBytes(32);
    if (this.pendingPairPsk) {
      this.pendingPairPsk.fill(0);
    }
    this.pendingPairPsk = pairPsk;
    let stateObj: PairingStartState;
    try {
      const pairPskB64u = bytesToBase64Url(pairPsk);
      await secureStorageSet(KEYRING_SECURE_KEYS.PENDING_PAIR_PSK, pairPskB64u);

      const res = await fetch('/api/v1/pairing/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          device_id: dev.device_id,
          platform: dev.platform,
          device_name: dev.device_name,
          device_pubkey_b64u: dev.ed25519_pub_b64u,
          device_enc_pub_key: dev.x25519_pub_b64u,
          enc_key_sig_b64u: dev.enc_key_sig_b64u,
          pow_challenge: powData.pow_challenge,
          pow_nonce: powNonce,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        pairing_code?: string;
        expires_at?: number;
        ttl_seconds?: number;
        error?: string;
        retry_after_ms?: number;
      } | null;

      if (!res.ok || !data || !data.ok || !data.pairing_code) {
        if (res.status === 429 || res.status === 503) {
          const errCode = String(data?.error || (res.status === 429 ? 'RATE_LIMITED' : 'SERVICE_UNAVAILABLE'));
          const isD1 = errCode.toUpperCase().includes('D1_DAILY_WRITE_LIMIT_EXCEEDED');
          const retryMs = Math.max(
            this.parseRetryAfterHeaderMs(res.headers.get('Retry-After')),
            Number(data?.retry_after_ms || 0),
            isD1 ? 60_000 : 10_000
          );
          emitKeyringWindowEvent('tp:v1-rate-limit', {
            status: res.status,
            code: isD1 ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode,
            retryAfterMs: retryMs,
            untilMs: Date.now() + retryMs,
            message: translateDeviceErrorToGerman(isD1 ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : errCode),
            source: '/api/v1/pairing/start',
          });
        }
        throw new Error(translateDeviceErrorToGerman(data?.error || 'Kopplung konnte nicht gestartet werden.'));
      }

      const origin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin
          : '';
      const code = String(data.pairing_code).trim().toUpperCase();
      const fpHex = await computePairingQrFingerprintHex(
        dev.ed25519_pub_b64u,
        dev.x25519_pub_b64u
      );
      const fragment = `c=${encodeURIComponent(code)}&p=${encodeURIComponent(pairPskB64u)}&d=${encodeURIComponent(dev.device_id)}&h=${encodeURIComponent(fpHex)}`;
      const qrUrl = origin ? `${origin}/app#${fragment}` : `tp-pair:#${fragment}`;

      stateObj = {
        pairing_code: code,
        qr_url: qrUrl,
        expires_at: Number(data.expires_at || Date.now() + 120_000),
        ttl_seconds: Number(data.ttl_seconds || 120),
        device_id: dev.device_id,
        status: 'pending',
      };
      this.activeTvPairingState = stateObj;
    } catch (err) {
      if (this.pendingPairPsk === pairPsk) {
        await this.clearPendingPairPsk();
      } else {
        pairPsk.fill(0);
      }
      throw err;
    }
    const code = stateObj.pairing_code;
    if (onStatusChange) onStatusChange({ ...stateObj });

    // Stop any timer that might have been started by an overlapping startNewDevicePairing call during await
    this.stopNewDevicePairingPoll();
    const pollGen = this.tvPairingPollGeneration;
    const startedAt = Date.now();
    let pollInFlight = false;
    let consecutiveErrors = 0;

    const computeNextPollDelayMs = (status: PairingStartState['status']): number => {
      if (this.lastPairingPollRetryAfterMs > 0) {
        const retryMs = this.lastPairingPollRetryAfterMs;
        this.lastPairingPollRetryAfterMs = 0;
        return Math.max(2500, Math.min(30_000, retryMs));
      }
      if (consecutiveErrors > 0) {
        return Math.min(10_000, 4000 * Math.pow(2, Math.min(2, consecutiveErrors - 1)));
      }
      if (status === 'sas_ready') return 2500;
      const elapsed = Date.now() - startedAt;
      if (elapsed < 25_000) return 2500;
      if (elapsed < 75_000) return 4000;
      return 6000;
    };

    const scheduleNextPoll = (delayMs: number): void => {
      if (this.tvPairingPollGeneration !== pollGen) return;
      if (this.tvPairingPollTimer) {
        clearTimeout(this.tvPairingPollTimer);
        this.tvPairingPollTimer = null;
      }
      this.tvPairingPollTimer = setTimeout(() => {
        void runPollTick();
      }, Math.max(250, delayMs));
    };

    const runPollTick = async (): Promise<void> => {
      if (pollInFlight || this.tvPairingPollGeneration !== pollGen) return;
      const expAt = Number(this.activeTvPairingState?.expires_at || stateObj.expires_at || 0);
      if (expAt > 0 && Date.now() >= expAt) {
        const expiredState: PairingStartState = {
          ...(this.activeTvPairingState || stateObj),
          status: 'expired',
        };
        this.activeTvPairingState = expiredState;
        this.stopNewDevicePairingPoll();
        await this.clearPendingPairPsk();
        if (onStatusChange) onStatusChange({ ...expiredState });
        return;
      }
      if (typeof document !== 'undefined' && document.hidden) {
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        return;
      }
      pollInFlight = true;
      let nextDelay = 3000;
      try {
        const pollRes = await this.pollNewDevicePairing(code);
        if (this.tvPairingPollGeneration !== pollGen) return;
        consecutiveErrors = 0;
        if (onStatusChange) onStatusChange({ ...pollRes });
        if (pollRes.status === 'approved' || pollRes.status === 'expired') {
          this.stopNewDevicePairingPoll();
          return;
        }
        nextDelay = computeNextPollDelayMs(pollRes.status);
      } catch (err) {
        if (isTeleportSecurityError(err)) {
          const expiredState: PairingStartState = {
            ...(this.activeTvPairingState || stateObj),
            status: 'expired',
          };
          this.activeTvPairingState = expiredState;
          if (onStatusChange) {
            onStatusChange({ ...expiredState });
          }
          this.stopNewDevicePairingPoll();
          return;
        }
        consecutiveErrors = Math.min(4, consecutiveErrors + 1);
        nextDelay = computeNextPollDelayMs(this.activeTvPairingState?.status || 'pending');
      } finally {
        pollInFlight = false;
      }
      if (this.tvPairingPollGeneration === pollGen) {
        scheduleNextPoll(nextDelay);
      }
    };

    if (typeof document !== 'undefined' && typeof window !== 'undefined') {
      const onResume = (): void => {
        if (this.tvPairingPollGeneration !== pollGen) return;
        if (document.hidden) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
        scheduleNextPoll(250);
      };
      document.addEventListener('visibilitychange', onResume);
      window.addEventListener('online', onResume);
      this.tvPairingPollListenersCleanup = () => {
        document.removeEventListener('visibilitychange', onResume);
        window.removeEventListener('online', onResume);
      };
    }

    scheduleNextPoll(2500);

    return stateObj;
  }

  public stopNewDevicePairingPoll(): void {
    this.tvPairingPollGeneration += 1;
    this.lastPairingPollRetryAfterMs = 0;
    if (this.tvPairingPollTimer) {
      clearTimeout(this.tvPairingPollTimer);
      this.tvPairingPollTimer = null;
    }
    if (this.tvPairingPollListenersCleanup) {
      try {
        this.tvPairingPollListenersCleanup();
      } catch (_e) {}
      this.tvPairingPollListenersCleanup = null;
    }
  }

  public async pollNewDevicePairing(pairingCode?: string): Promise<PairingStartState> {
    await this.syncClockOffsetOnce();
    const dev = await this.ensureDeviceKeypair();
    const code = String(pairingCode || this.activeTvPairingState?.pairing_code || '')
      .trim()
      .toUpperCase();
    if (!code) {
      throw new Error('Kein aktiver Kopplungscode vorhanden.');
    }

    const sendPoll = async (): Promise<Response> => {
      const timestamp = Math.round(this.getServerNowMs());
      const devicePollSigB64u = ed25519Sign(
        this.getDeviceEd25519PrivKey(),
        `TP_PAIR_POLL:${code}:${dev.device_id}:${timestamp}`
      );
      return fetch('/api/v1/pairing/poll', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairing_code: code,
          device_id: dev.device_id,
          timestamp,
          device_poll_sig_b64u: devicePollSigB64u,
        }),
      });
    };

    let res = await sendPoll();
    const firstDateHdr = res.headers.get('Date');
    if (firstDateHdr) {
      const serverMs = Date.parse(firstDateHdr);
      if (Number.isFinite(serverMs)) {
        this.serverTimeOffsetMs = Math.round(serverMs - Date.now());
      }
    }
    if (res.status === 401) {
      await this.syncClockOffsetOnce(true);
      res = await sendPoll();
    }

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      status?: 'pending' | 'sas_ready' | 'approved' | 'expired';
      phone_enc_pub_key?: string;
      expires_at?: number;
      user_hash?: string;
      device_id?: string;
      current_key_version?: number;
      wrapped_app_keys?: Record<string, string>;
      wrapped_app_keys_b64u?: string | Record<string, string>;
      pairing_wrapped_user_key_b64u?: string;
      wrapped_user_key_b64u?: string;
      wrapped_byo_tg_api_b64u?: string;
    } | null;

    const current = this.activeTvPairingState || {
      pairing_code: code,
      qr_url: `tp-pair:#c=${encodeURIComponent(code)}`,
      expires_at: Date.now() + 120_000,
      ttl_seconds: 120,
      device_id: dev.device_id,
      status: 'pending' as const,
    };

    if (!res.ok || !data || !data.ok) {
      const errCode = String(data?.error || '').trim().toUpperCase();
      const isD1WriteLimit = errCode.includes('D1_DAILY_WRITE_LIMIT_EXCEEDED');
      if (res.status === 429 || res.status === 503) {
        const headerRetryMs = this.parseRetryAfterHeaderMs(res.headers.get('Retry-After'));
        const bodyRetryMs = Number((data as { retry_after_ms?: number } | null)?.retry_after_ms || 0);
        const retryMs = Math.max(
          headerRetryMs,
          Number.isFinite(bodyRetryMs) && bodyRetryMs > 0 ? Math.round(bodyRetryMs) : 0,
          isD1WriteLimit ? 60_000 : 10_000
        );
        this.lastPairingPollRetryAfterMs = retryMs;
        if (res.status === 429 || isD1WriteLimit) {
          emitKeyringWindowEvent('tp:v1-rate-limit', {
            status: res.status,
            code: isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : (errCode || 'RATE_LIMITED'),
            retryAfterMs: retryMs,
            untilMs: Date.now() + retryMs,
            message: translateDeviceErrorToGerman(isD1WriteLimit ? 'D1_DAILY_WRITE_LIMIT_EXCEEDED' : (errCode || 'RATE_LIMITED')),
            source: '/api/v1/pairing/poll',
          });
        }
      }
      const isPermanentlyExpired =
        res.status === 404 ||
        res.status === 410 ||
        data?.status === 'expired' ||
        errCode === 'PAIRING_EXPIRED' ||
        errCode === 'PAIRING_SESSION_EXPIRED' ||
        errCode === 'PAIRING_NOT_FOUND' ||
        errCode === 'USER_REVOKED_OR_INACTIVE' ||
        errCode === 'DEVICE_REVOKED';
      if (isPermanentlyExpired) {
        current.status = 'expired';
        this.activeTvPairingState = current;
        await this.clearPendingPairPsk();
      }
      return current;
    }

    if (data.expires_at) current.expires_at = data.expires_at;

    if (data.status === 'expired') {
      current.status = 'expired';
      await this.clearPendingPairPsk();
    } else if (data.status === 'sas_ready' && data.phone_enc_pub_key) {
      current.status = 'sas_ready';
      if (this.pendingPairPsk && this.pendingPairPsk.byteLength === 32) {
        current.sas_code = await derivePairingSasCodeV2({
          myEncPrivKey: this.getDeviceX25519PrivKey(),
          peerEncPubKey: data.phone_enc_pub_key,
          pairPsk: this.pendingPairPsk,
          pairingCode: code,
          deviceEncPubB64u: dev.x25519_pub_b64u,
          phoneEncPubB64u: data.phone_enc_pub_key,
        });
      } else {
        current.sas_code = await derivePairingSasCode({
          myEncPrivKey: this.getDeviceX25519PrivKey(),
          peerEncPubKey: data.phone_enc_pub_key,
          pairingCode: code,
          deviceEncPubB64u: dev.x25519_pub_b64u,
          phoneEncPubB64u: data.phone_enc_pub_key,
        });
      }
    } else if (data.status === 'approved') {
      // Take an isolated copy of pendingPairPsk for this terminal 'approved' handling path
      // and guarantee zeroization + removal of both local copy and persisted slot on every exit.
      const pairPskForUnwrap = this.pendingPairPsk ? new Uint8Array(this.pendingPairPsk) : null;
      const prevMetaSnapshot = { ...this.meta };
      const prevPendingKeyRotationVersion = this.pendingKeyRotationVersion;
      const prevUserPrivateKey = this.userPrivateKey ? new Uint8Array(this.userPrivateKey) : null;
      const prevDevicePsk = this.devicePsk ? new Uint8Array(this.devicePsk) : null;
      const prevUserPsk = this.userPsk ? new Uint8Array(this.userPsk) : null;
      const prevLiveAppKeys = new Map<number, Uint8Array>();
      for (const [kv, kBytes] of this.liveAppKeys.entries()) {
        prevLiveAppKeys.set(kv, new Uint8Array(kBytes));
      }
      const isAccountSwitch = Boolean(
        data.user_hash && prevMetaSnapshot.user_hash && prevMetaSnapshot.user_hash !== data.user_hash
      );
      let touchedUserOrAppKeys = false;
      let unwrapAndPersistSucceeded = false;

      try {
        if (data.device_id && data.device_id !== dev.device_id) {
          throw new TeleportSecurityError(
            'PAIRING_DEVICE_MISMATCH',
            `Sicherheitsalarm: Pairing-Antwort gehört zu einer anderen device_id (${data.device_id} != ${dev.device_id}).`
          );
        }
        if (data.user_hash) {
          if (isAccountSwitch) {
            // Defer wiping secure storage until new envelopes unwrap + validate + persist cleanly.
            touchedUserOrAppKeys = true;
            this.userPrivateKey = null;
            this.devicePsk = null;
            this.userPsk = null;
            this.liveAppKeys.clear();
            this.meta.user_hash = data.user_hash;
            this.meta.role = 'member';
            this.meta.is_vip = false;
            this.meta.device_tier = undefined;
            this.meta.highest_seen_key_version = 0;
            this.meta.user_key_version = 1;
            this.meta.db_epoch_id = '';
            this.meta.r2_snapshot_public_url = undefined;
            this.meta.admin_escrow_x25519_pubkey = undefined;
            this.pendingKeyRotationVersion = 0;
          } else {
            this.meta.user_hash = data.user_hash;
          }
        }
        if (typeof data.current_key_version === 'number') {
          this.verifyAndUpdateMonotonicKeyVersion(data.current_key_version);
        }
        // V1.4 Contract §5.3 #5: /pairing/poll NEVER issues session_token; ignore any unexpected field.

        let appKeysMap: Record<string, string> = {};
        if (data.wrapped_app_keys_b64u && typeof data.wrapped_app_keys_b64u === 'object') {
          appKeysMap = data.wrapped_app_keys_b64u;
        } else if (typeof data.wrapped_app_keys_b64u === 'string' && data.wrapped_app_keys_b64u) {
          try {
            appKeysMap = JSON.parse(data.wrapped_app_keys_b64u);
          } catch (_e) {}
        } else if (data.wrapped_app_keys && typeof data.wrapped_app_keys === 'object') {
          appKeysMap = data.wrapped_app_keys;
        }

        const pairingUserEnv = data.pairing_wrapped_user_key_b64u;
        if (!pairingUserEnv || typeof pairingUserEnv !== 'string') {
          throw new TeleportSecurityError(
            'PAIRING_V2_ENVELOPE_REQUIRED',
            'Kopplung abgelehnt: Authentifizierter 0x02-Pairing-Schlüsselumschlag fehlt.'
          );
        }
        touchedUserOrAppKeys = true;
        const unwrapRes = await this.unwrapReceivedEnvelopes(pairingUserEnv, appKeysMap, {
          pairPsk: pairPskForUnwrap,
          userKeySlot: 'pair-user',
          requireV2: true,
        });
        if (
          !unwrapRes.userKeyUnwrapped ||
          unwrapRes.appKeysUnwrapped === 0 ||
          !this.hasUserPrivateKey() ||
          this.liveAppKeys.size === 0
        ) {
          throw new TeleportSecurityError(
            'PAIRING_ENVELOPE_UNWRAP_FAILED',
            'Kopplung fehlgeschlagen: Schlüssel-Umschläge konnten nicht vollständig entschlüsselt werden.'
          );
        }
        let byoApiTransferred = false;
        const rawByoEnv = String(data.wrapped_byo_tg_api_b64u || '').trim();
        if (rawByoEnv && pairPskForUnwrap && pairPskForUnwrap.byteLength === 32 && this.meta.user_hash) {
          try {
            const byoCreds = await unwrapByoTgApiEnvelopeV2({
              envelopeB64u: rawByoEnv,
              recipientEncPriv32: this.getDeviceX25519PrivKey(),
              pairPsk32: pairPskForUnwrap,
              userHash: this.meta.user_hash,
              deviceId: dev.device_id,
            });
            if (typeof window !== 'undefined') {
              const vaultApi = (
                window as unknown as {
                  TelePortVault?: {
                    setCustomTgApiCredentials?: (
                      apiId: number,
                      apiHash: string
                    ) => Promise<{ ok?: boolean }>;
                  };
                }
              ).TelePortVault;
              if (vaultApi && typeof vaultApi.setCustomTgApiCredentials === 'function') {
                const saveRes = await vaultApi.setCustomTgApiCredentials(byoCreds.apiId, byoCreds.apiHash);
                if (saveRes && saveRes.ok) {
                  byoApiTransferred = true;
                  this.meta.api_id = byoCreds.apiId;
                  emitKeyringWindowEvent('tp:v1-byo-tg-api-synced', {
                    apiId: byoCreds.apiId,
                    source: 'pairing',
                  });
                }
              }
            }
          } catch (_byoErr) {
            // Fail-closed: corrupt/mismatched optional BYO envelope is ignored and never breaks main pairing
          }
        }
        await this.persistToHardwareStorage();
        if (isAccountSwitch) {
          this.commitPendingManualImport();
          if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
            try {
              window.dispatchEvent(
                new CustomEvent('tp:v1-account-switched', { detail: { nextUserHash: this.meta.user_hash } })
              );
            } catch {
              // ignore
            }
          }
        }
        this.deviceRegisteredOnServer = true;
        this.lastEnvelopesEtag = '';
        this.listDevicesCache = null;
        if (byoApiTransferred) {
          current.byo_tg_api_transferred = true;
        }
        unwrapAndPersistSucceeded = true;
      } finally {
        if (pairPskForUnwrap) {
          pairPskForUnwrap.fill(0);
        }
        if (!unwrapAndPersistSucceeded) {
          if (touchedUserOrAppKeys) {
            this.zeroizeUserAndAppKeys();
          }
          this.userPrivateKey = prevUserPrivateKey;
          this.devicePsk = prevDevicePsk;
          this.userPsk = prevUserPsk;
          this.liveAppKeys = prevLiveAppKeys;
          this.meta = prevMetaSnapshot;
          this.pendingKeyRotationVersion = prevPendingKeyRotationVersion;
        } else {
          prevUserPrivateKey?.fill(0);
          prevDevicePsk?.fill(0);
          prevUserPsk?.fill(0);
          for (const oldBytes of prevLiveAppKeys.values()) {
            oldBytes.fill(0);
          }
          prevLiveAppKeys.clear();
        }
        await this.clearPendingPairPsk();
      }

      // User explicitly initiated and confirmed pairing: clear any prior explicit-logout guard
      // before running /api/v1/auth/apk/verify so re-login via Android/Phone pairing never stalls.
      this.clearExplicitLogoutState();

      // V1.4 Contract §5.3 #5: Session-Token exclusively via /api/v1/auth/apk/verify
      // (which also atomically clears pairing_sessions on the server).
      const verified = await this.authenticateStandaloneChallengeResponse({ force: true });
      if (!verified) {
        throw new TeleportSecurityError(
          'PAIRING_AUTH_VERIFY_FAILED',
          'Kopplung konnte nicht über /api/v1/auth/apk/verify bestätigt werden.'
        );
      }
      current.status = 'approved';
      this.broadcastKeyringSyncMessage('keyring_updated');
      emitKeyringWindowEvent('tp:v1-keyring-paired', {
        device_id: dev.device_id,
        byo_tg_api_transferred: Boolean(current.byo_tg_api_transferred),
      });
    } else {
      current.status = data.status || 'pending';
    }

    this.activeTvPairingState = current;
    return current;
  }

  /**
   * Step 2a on Authenticated Phone (1-Scan-Approval without typing):
   * Parses #fragment (c, p=pair_psk, d=device_id, h=qr_fp), calls POST /api/v1/pairing/lookup
   * with phone_device_id + phone_enc_pub_key, verifies QR fingerprint + TP_ENC_BIND,
   * and derives the V2 5-char SAS code bound to pair_psk.
   */
  public async lookupPairingSessionFromPhone(rawCodeOrUrl: string): Promise<PairingLookupResult> {
    const normalizedKey = String(rawCodeOrUrl || '').trim();
    if (this.pairingLookupInFlight) {
      if (this.pairingLookupInFlightKey === normalizedKey) {
        return this.pairingLookupInFlight;
      }
      throw new Error('Eine Kopplungsprüfung läuft bereits — bitte kurz warten.');
    }
    const task = this._lookupPairingSessionFromPhoneInternal(rawCodeOrUrl);
    this.pairingLookupInFlight = task;
    this.pairingLookupInFlightKey = normalizedKey;
    try {
      return await task;
    } finally {
      if (this.pairingLookupInFlight === task) {
        this.pairingLookupInFlight = null;
        this.pairingLookupInFlightKey = '';
      }
    }
  }

  private async _lookupPairingSessionFromPhoneInternal(rawCodeOrUrl: string): Promise<PairingLookupResult> {
    await this.init();
    if (this.isLeafDevice() || !this.hasUserPsk()) {
      throw new TeleportSecurityError(
        'USER_PSK_REQUIRED_FOR_PRIMARY_PAIRING_COMMIT',
        'Dieses Gerät wurde als Leaf-Zweitgerät gekoppelt (kein Master-PSK) und kann keine weiteren Geräte freigeben. Bitte gib das neue Gerät direkt über dein Hauptgerät (Handy) frei.'
      );
    }
    const parsed = this.extractPairingPayloadFromInput(rawCodeOrUrl);
    const cleanCode = parsed.pairing_code;
    if (!cleanCode || cleanCode.length !== 8) {
      throw new Error('Bitte gib einen gültigen 8-stelligen Kopplungscode oder QR-Link ein.');
    }

    const dev = await this.ensureDeviceKeypair();
    let phoneEphPrivBytes: Uint8Array | null = null;
    let parsedPairPsk: Uint8Array | null = null;
    let transferredPairPsk = false;

    try {
      phoneEphPrivBytes = randomBytes(32);
      const phoneEphPubB64u = bytesToBase64Url(deriveX25519PublicKey(phoneEphPrivBytes));
      if (!parsed.pair_psk_b64u) {
        throw new TeleportSecurityError(
          'MISSING_PAIR_PSK',
          'Fehlender pair_psk im Kopplungs-Link (#fragment). Bitte den QR-Code scannen oder den vollständigen Kopplungs-Link vom 2. Gerät einfügen (nicht nur den 8-stelligen Code).'
        );
      }
      const candidate = base64UrlToBytes(parsed.pair_psk_b64u);
      if (candidate.byteLength !== 32) {
        candidate.fill(0);
        throw new TeleportSecurityError(
          'INVALID_PAIR_PSK',
          'Ungültiger pair_psk im QR-Fragment (erwartet 32 Bytes).'
        );
      }
      parsedPairPsk = candidate;

      const res = await this.fetchWithKeyringAuth('/api/v1/pairing/lookup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairing_code: cleanCode,
          phone_device_id: dev.device_id,
          phone_enc_pub_key: phoneEphPubB64u,
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        pairing_code?: string;
        status?: string;
        device_id?: string;
        device_name?: string;
        platform?: DevicePlatform;
        device_pubkey_b64u?: string;
        device_enc_pub_key?: string;
        enc_key_sig_b64u?: string;
        user_hash?: string;
        current_key_version?: number;
      } | null;

      if (!res.ok || !data || !data.ok) {
        throw new Error(translateDeviceErrorToGerman(data?.error || 'Kopplungscode nicht gefunden oder abgelaufen.'));
      }

      const deviceId = String(data.device_id || '');
      const devicePubKey = String(data.device_pubkey_b64u || '');
      const deviceEncPubKey = String(data.device_enc_pub_key || '');
      const encKeySig = String(data.enc_key_sig_b64u || '');

      if (parsed.device_id && parsed.device_id !== deviceId) {
        throw new TeleportSecurityError(
          'PAIRING_DEVICE_MISMATCH',
          'Sicherheitsalarm: device_id im QR-Code stimmt nicht mit der Server-Antwort überein!'
        );
      }

      if (this.meta.user_hash && data.user_hash && data.user_hash !== this.meta.user_hash) {
        throw new TeleportSecurityError(
          'PAIRING_USER_MISMATCH',
          'Sicherheitsalarm: Der Kopplungs-Account (user_hash) stimmt nicht mit dem lokalen Konto überein!'
        );
      }

      // Mandatory Ed25519 verification of TP_ENC_BIND:<device_id>:<device_enc_pub_key>
      const sigValid = verifyDeviceEncKeyBind(
        devicePubKey,
        deviceId,
        deviceEncPubKey,
        encKeySig
      );
      if (!sigValid) {
        throw new Error(
          'Sicherheitsalarm: Die Ed25519-Gerätesignatur (TP_ENC_BIND) des neuen Geräts ist ungültig! Kopplung abgebrochen.'
        );
      }

      // Verify 16-byte QR fingerprint h if provided in #fragment
      let qrFpVerified = false;
      if (parsed.qr_fp_hex) {
        const expectedFp = parsed.qr_fp_hex.trim().toLowerCase();
        const actualFp = await computePairingQrFingerprintHex(devicePubKey, deviceEncPubKey);
        if (
          expectedFp.length !== 32 ||
          !timingSafeEqualBytes(utf8ToBytes(actualFp), utf8ToBytes(expectedFp))
        ) {
          throw new TeleportSecurityError(
            'PAIRING_QR_FINGERPRINT_MISMATCH',
            'Sicherheitsalarm: Der QR-Schlüssel-Fingerprint (h) stimmt nicht mit den Geräteschlüsseln überein!'
          );
        }
        qrFpVerified = true;
      }

      const sasCode = parsedPairPsk
        ? await derivePairingSasCodeV2({
            myEncPrivKey: phoneEphPrivBytes,
            peerEncPubKey: deviceEncPubKey,
            pairPsk: parsedPairPsk,
            pairingCode: cleanCode,
            deviceEncPubB64u: deviceEncPubKey,
            phoneEncPubB64u: phoneEphPubB64u,
          })
        : await derivePairingSasCode({
            myEncPrivKey: phoneEphPrivBytes,
            peerEncPubKey: deviceEncPubKey,
            pairingCode: cleanCode,
            deviceEncPubB64u: deviceEncPubKey,
            phoneEncPubB64u: phoneEphPubB64u,
          });

      if (this.activePairingPairPsk) {
        this.activePairingPairPsk.fill(0);
      }
      this.activePairingPairPsk = parsedPairPsk;
      transferredPairPsk = true;

      const lookupResult: PairingLookupResult = {
        ok: true,
        pairing_code: cleanCode,
        status: data.status || 'sas_ready',
        device_id: deviceId,
        device_name: data.device_name || 'Fernseher / Gerät',
        platform: data.platform || 'android_tv',
        device_pubkey_b64u: devicePubKey,
        device_enc_pub_key: deviceEncPubKey,
        enc_key_sig_b64u: encKeySig,
        user_hash: data.user_hash || this.meta.user_hash,
        current_key_version: Number(data.current_key_version || this.meta.highest_seen_key_version || 1),
        sas_code: sasCode,
        phone_enc_priv_b64u: '',
        phone_enc_pub_b64u: phoneEphPubB64u,
        qr_fp_verified: qrFpVerified,
        has_pair_psk: Boolean(parsedPairPsk),
      };
      this.activePairingLookup = lookupResult;
      return lookupResult;
    } finally {
      phoneEphPrivBytes?.fill(0);
      if (parsedPairPsk && !transferredPairPsk) {
        parsedPairPsk.fill(0);
      }
    }
  }

  /**
   * Step 2b on Authenticated Phone (ONLY after user clicked "Ja, stimmt überein"):
   * Derives tv_device_psk = HKDF(user_psk, "tp-v2-device-psk", user_hash || "|" || device_id),
   * builds 65-byte Leaf payload [0x01 || user_private_key || tv_device_psk] (never user_psk!),
   * wraps 0x02 envelopes (pairing_wrapped_user_key_b64u under pair_psk, wrapped_user_key_b64u &
   * wrapped_app_keys_b64u under tv_device_psk), signs phone_commit_sig_b64u, and commits.
   */
  public async commitPairingSessionFromPhone(
    lookup?: PairingLookupResult,
    opts?: { includeByoTgApiCredentials?: boolean }
  ): Promise<{ ok: boolean; device_id: string; user_hash: string; byo_tg_api_transferred?: boolean }> {
    const commitTarget = lookup || this.activePairingLookup;
    const commitKey = commitTarget ? `${commitTarget.pairing_code || ''}:${commitTarget.device_id || ''}` : '';
    if (this.pairingCommitInFlight) {
      if (!commitKey || this.pairingCommitInFlightKey === commitKey) {
        return this.pairingCommitInFlight;
      }
      throw new Error('Eine Geräte-Freigabe läuft bereits — bitte kurz warten.');
    }
    const task = this._commitPairingSessionFromPhoneInternal(lookup, opts);
    this.pairingCommitInFlight = task;
    this.pairingCommitInFlightKey = commitKey;
    try {
      return await task;
    } finally {
      if (this.pairingCommitInFlight === task) {
        this.pairingCommitInFlight = null;
        this.pairingCommitInFlightKey = '';
      }
    }
  }

  private async _commitPairingSessionFromPhoneInternal(
    lookup?: PairingLookupResult,
    opts?: { includeByoTgApiCredentials?: boolean }
  ): Promise<{ ok: boolean; device_id: string; user_hash: string; byo_tg_api_transferred?: boolean }> {
    let tvDevicePsk: Uint8Array | null = null;
    let leafPayload: Uint8Array | null = null;

    try {
      const target = lookup || this.activePairingLookup;
      if (!target) {
        throw new Error('Keine geprüfte SAS-Kopplungssitzung aktiv.');
      }

      // Re-verify TP_ENC_BIND before wrapping any key
      if (
        !verifyDeviceEncKeyBind(
          target.device_pubkey_b64u,
          target.device_id,
          target.device_enc_pub_key,
          target.enc_key_sig_b64u
        )
      ) {
        throw new Error('Sicherheitsfehler: TP_ENC_BIND-Signaturprüfung fehlgeschlagen.');
      }

      const dev = await this.ensureDeviceKeypair();
      const userPrivKey = this.getUserPrivateKey();
      const userHash = target.user_hash || this.meta.user_hash;
      if (!userHash) {
        throw new Error('Fehlender user_hash im lokalen Keyring.');
      }
      const pairPsk = this.activePairingPairPsk;
      if (!pairPsk || pairPsk.byteLength !== 32) {
        throw new TeleportSecurityError(
          'MISSING_PAIR_PSK',
          'Fehlender pair_psk aus dem QR-Code (#fragment). Bitte den kompletten V1.4-QR-Code scannen.'
        );
      }

      if (this.liveAppKeys.size === 0) {
        await this.refreshSelfEnvelopes().catch(() => false);
      }
      if (this.liveAppKeys.size === 0) {
        throw new Error(
          'Keine Live-App-Keys auf diesem Gerät vorhanden. Bitte zuerst Schlüssel vom Admin freigeben lassen oder synchronisieren.'
        );
      }

      // Security invariant (CONTRACT.md §5.2): Leaf devices NEVER hold user_psk and MUST NOT
      // fabricate a random user_psk or overwrite their own device_psk when approving another device.
      if (this.isLeafDevice() || !this.userPsk || this.userPsk.byteLength !== 32) {
        throw new TeleportSecurityError(
          'USER_PSK_REQUIRED_FOR_PRIMARY_PAIRING_COMMIT',
          'Dieses Gerät ist ein Leaf-Zweitgerät (kein Master-PSK) und kann keine weiteren Geräte freigeben. Bitte gib das neue Gerät direkt über dein Hauptgerät (Handy) frei.'
        );
      }
      const userPsk = this.userPsk;
      tvDevicePsk = await deriveDevicePsk(userPsk, userHash, target.device_id);
      leafPayload = encodeWrappedUserKeyPayload({
        kind: 'leaf',
        userPrivateKey32: userPrivKey,
        devicePsk32: tvDevicePsk,
      });

      const pairing_wrapped_user_key_b64u = await wrapKeyEnvelopeV2({
        plaintextKeyBytes: leafPayload,
        recipientEncPubB64u: target.device_enc_pub_key,
        activePsk32: pairPsk,
        userHash,
        deviceId: target.device_id,
        keySlot: 'pair-user',
      });

      const wrapped_user_key_b64u = await wrapKeyEnvelopeV2({
        plaintextKeyBytes: leafPayload,
        recipientEncPubB64u: target.device_enc_pub_key,
        activePsk32: tvDevicePsk,
        userHash,
        deviceId: target.device_id,
        keySlot: 'user',
      });

      const wrapped_app_keys_b64u: Record<string, string> = {};
      for (const [kv, keyBytes] of this.liveAppKeys.entries()) {
        wrapped_app_keys_b64u[String(kv)] = await wrapKeyEnvelopeV2({
          plaintextKeyBytes: keyBytes,
          recipientEncPubB64u: target.device_enc_pub_key,
          activePsk32: tvDevicePsk,
          userHash,
          deviceId: target.device_id,
          keySlot: String(kv),
        });
      }

      let wrapped_byo_tg_api_b64u: string | undefined;
      if (opts?.includeByoTgApiCredentials && typeof window !== 'undefined') {
        try {
          const vaultApi = (
            window as unknown as {
              TelePortVault?: {
                getCustomTgApiCredentials?: () => Promise<{
                  custom_tg_api_id: number;
                  custom_tg_api_hash: string;
                } | null>;
              };
            }
          ).TelePortVault;
          if (vaultApi && typeof vaultApi.getCustomTgApiCredentials === 'function') {
            const customCreds = await vaultApi.getCustomTgApiCredentials();
            if (
              customCreds &&
              Number.isSafeInteger(customCreds.custom_tg_api_id) &&
              customCreds.custom_tg_api_id > 0 &&
              /^[0-9a-fA-F]{32}$/.test(String(customCreds.custom_tg_api_hash || '').trim())
            ) {
              wrapped_byo_tg_api_b64u = await wrapByoTgApiEnvelopeV2({
                apiId: customCreds.custom_tg_api_id,
                apiHash: String(customCreds.custom_tg_api_hash).trim().toLowerCase(),
                recipientEncPubB64u: target.device_enc_pub_key,
                pairPsk32: pairPsk,
                userHash,
                deviceId: target.device_id,
              });
            }
          }
        } catch (_byoWrapErr) {
          // Non-fatal: continue pairing without BYO envelope if vault credentials unavailable
        }
      }

      const commitMsg = `TP_PAIR_COMMIT:${target.pairing_code}:${target.device_id}:${target.device_pubkey_b64u}:${target.device_enc_pub_key}:${userHash}`;
      const phone_commit_sig_b64u = ed25519Sign(this.getDeviceEd25519PrivKey(), commitMsg);

      const res = await this.fetchWithKeyringAuth('/api/v1/pairing/commit', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          pairing_code: target.pairing_code,
          phone_device_id: dev.device_id,
          phone_commit_sig_b64u,
          pairing_wrapped_user_key_b64u,
          wrapped_user_key_b64u,
          wrapped_app_keys_b64u,
          ...(wrapped_byo_tg_api_b64u ? { wrapped_byo_tg_api_b64u } : {}),
        }),
      });

      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        device_id?: string;
        user_hash?: string;
      } | null;

      if (!res.ok || !data || !data.ok) {
        throw new Error(translateDeviceErrorToGerman(data?.error || 'Geräte-Freigabe fehlgeschlagen.'));
      }

      await this.persistToHardwareStorage();
      this.activePairingLookup = null;
      return {
        ok: true,
        device_id: data.device_id || target.device_id,
        user_hash: data.user_hash || userHash,
        byo_tg_api_transferred: Boolean(wrapped_byo_tg_api_b64u),
      };
    } finally {
      if (leafPayload) leafPayload.fill(0);
      if (tvDevicePsk) tvDevicePsk.fill(0);
      if (this.activePairingPairPsk) {
        this.activePairingPairPsk.fill(0);
        this.activePairingPairPsk = null;
      }
    }
  }

  public extractPairingPayloadFromInput(rawInput: string): PairingQrFragmentPayload {
    const trimmed = String(rawInput || '').trim();
    if (!trimmed) return { pairing_code: '' };

    // Security invariant: pair_psk MUST NEVER be accepted via query parameters (?p= / ?startapp=)
    try {
      const u = new URL(trimmed, 'https://teleport.local');
      if (u.searchParams.has('p')) {
        throw new TeleportSecurityError(
          'PAIR_PSK_IN_QUERY_FORBIDDEN',
          'Sicherheitsalarm: pair_psk darf ausschließlich im #fragment übertragen werden, niemals in Query-Parametern.'
        );
      }
    } catch (err) {
      if (isTeleportSecurityError(err)) throw err;
    }

    const hashIdx = trimmed.indexOf('#');
    if (hashIdx >= 0) {
      const frag = trimmed.slice(hashIdx + 1);
      const fragParams = new URLSearchParams(frag);
      const c = fragParams.get('c') || fragParams.get('code') || fragParams.get('pair') || '';
      const p = fragParams.get('p') || '';
      const d = fragParams.get('d') || '';
      const h = fragParams.get('h') || '';
      const cleanCode = c.trim().toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 8);
      if (cleanCode) {
        return {
          pairing_code: cleanCode,
          pair_psk_b64u: p.trim() || undefined,
          device_id: d.trim() || undefined,
          qr_fp_hex: h.trim().toLowerCase() || undefined,
        };
      }
    }

    try {
      const u = new URL(trimmed, 'https://teleport.local');
      const pairParam = u.searchParams.get('pair');
      if (pairParam) {
        return {
          pairing_code: pairParam.trim().toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 8),
        };
      }
    } catch {
      // Fall through to raw code normalization
    }

    return {
      pairing_code: trimmed.toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 8),
    };
  }

  public extractPairingCodeFromInput(rawInput: string): string {
    return this.extractPairingPayloadFromInput(rawInput).pairing_code;
  }

  // --------------------------------------------------------------------------
  // 5. Device Management ("Meine Geräte", max 4 devices, max 2 changes / 30d)
  // --------------------------------------------------------------------------

  public async listMyDevices(opts?: { forceRefresh?: boolean }): Promise<{
    devices: RegisteredDeviceItem[];
    max_devices: number;
    remaining_revocations_30d: number;
  }> {
    if (this.isExplicitLogoutActive() || (!this.sessionToken && !this.meta.user_hash)) {
      throw new Error('Bitte zuerst anmelden.');
    }
    const forceRefresh = Boolean(opts?.forceRefresh);
    if (
      !forceRefresh &&
      this.listDevicesCache &&
      Date.now() - this.listDevicesCache.fetchedAt < 60_000
    ) {
      return {
        ...this.listDevicesCache.data,
        devices: this.listDevicesCache.data.devices.map((d) => ({ ...d })),
      };
    }
    if (this.listDevicesInFlight) {
      return this.listDevicesInFlight;
    }
    const opEpoch = this.sessionMutationEpoch;
    const task = (async () => {
      const dev = await this.ensureDeviceKeypair();
      const res = await this.fetchWithKeyringAuth('/api/v1/devices', {
        method: 'GET',
      });
      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        throw new Error('Bitte zuerst anmelden.');
      }
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        devices?: RegisteredDeviceItem[];
        max_devices?: number;
        remaining_revocations_30d?: number;
      } | null;

      if (opEpoch !== this.sessionMutationEpoch || this.isExplicitLogoutActive()) {
        throw new Error('Bitte zuerst anmelden.');
      }
      if (!res.ok || !data || !data.ok) {
        throw new Error(translateDeviceErrorToGerman(data?.error || 'Geräteliste konnte nicht geladen werden.'));
      }

      const list = (Array.isArray(data.devices) ? data.devices : []).map((d) => ({
        ...d,
        is_current: d.device_id === dev.device_id,
      }));
      const activeList = list.filter((d) => !d.revoked_at);

      this.activeDeviceCountOnServer = activeList.length;
      this.deviceRegisteredOnServer = activeList.some((d) => d.is_current);
      if (activeList.length === 0 && this.lastBootstrapError?.errorCode === 'BOOTSTRAP_ALREADY_COMPLETED') {
        this.lastBootstrapError = null;
      }

      const result = {
        devices: activeList,
        max_devices: Number(data.max_devices ?? 4),
        remaining_revocations_30d: Number(data.remaining_revocations_30d ?? 2),
      };
      this.listDevicesCache = {
        fetchedAt: Date.now(),
        data: result,
      };
      return {
        ...result,
        devices: result.devices.map((d) => ({ ...d })),
      };
    })();
    this.listDevicesInFlight = task;
    try {
      return await task;
    } finally {
      if (this.listDevicesInFlight === task) {
        this.listDevicesInFlight = null;
      }
    }
  }

  public async removeMyDevice(targetDeviceId: string): Promise<{
    ok: boolean;
    message: string;
    remaining_revocations_30d?: number;
  }> {
    const cleanId = String(targetDeviceId || '').trim();
    if (!cleanId) {
      throw new Error('Ungültige Geräte-ID.');
    }
    const res = await this.fetchWithKeyringAuth('/api/v1/devices/remove', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ device_id: cleanId }),
    });
    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      error?: string;
      remaining_revocations_30d?: number;
    } | null;

    if (!res.ok || !data || !data.ok) {
      throw new Error(translateDeviceErrorToGerman(data?.error || 'Gerät konnte nicht entfernt werden.'));
    }

    this.listDevicesCache = null;
    this.lastEnvelopesEtag = '';
    const removedSelf = Boolean(this.deviceKeys && cleanId === this.deviceKeys.device_id);
    if (this.activeDeviceCountOnServer !== null && this.activeDeviceCountOnServer > 0) {
      this.activeDeviceCountOnServer = Math.max(0, this.activeDeviceCountOnServer - 1);
    }
    if (removedSelf) {
      this.deviceRegisteredOnServer = false;
      this.deviceHasRegMacOnServer = false;
      await this.handleDeviceRevoked(
        'self_remove',
        'Dieses Gerät wurde aus deiner Geräteliste entfernt.'
      );
    }
    if (this.activeDeviceCountOnServer === 0 && this.lastBootstrapError?.errorCode === 'BOOTSTRAP_ALREADY_COMPLETED') {
      this.lastBootstrapError = null;
    }

    let autoBootstrapped = false;
    if (
      !removedSelf &&
      this.activeDeviceCountOnServer === 0 &&
      this.deviceRegisteredOnServer !== true &&
      this.meta.user_hash &&
      this.canAutoBootstrapWithPsk() &&
      !this.isExplicitLogoutActive()
    ) {
      const bootRes = await this.runTag0DeviceBootstrap({
        userHash: this.meta.user_hash,
        role: this.meta.role,
        hasExistingKeyVersion1: this.liveAppKeys.has(1),
      }).catch(() => null);
      if (bootRes?.ok) {
        autoBootstrapped = true;
        this.listDevicesCache = null;
      }
    }

    return {
      ok: true,
      message: autoBootstrapped
        ? 'Altes Gerät entfernt — dieses Gerät wurde automatisch mit deinem Einladungs-Schlüssel verknüpft!'
        : 'Gerät wurde erfolgreich entfernt und der Schlüssel-Zugriff widerrufen.',
      remaining_revocations_30d: data.remaining_revocations_30d,
    };
  }

  // --------------------------------------------------------------------------
  // 6. Encrypted Recovery-Code Export / Import & Optional Encrypted CloudStorage
  // --------------------------------------------------------------------------

  public async exportEncryptedRecoveryCode(
    passphrase: string,
    saveToEncryptedCloudStorage = false
  ): Promise<string> {
    await this.init();
    if (!this.userPrivateKey || this.userPrivateKey.byteLength !== 32) {
      throw new Error('Kein User-Private-Key zum Exportieren vorhanden.');
    }
    const tg = saveToEncryptedCloudStorage ? getTelegramWebApp() : null;
    if (saveToEncryptedCloudStorage && !tg?.CloudStorage) {
      throw new Error(
        'Telegram CloudStorage ist in diesem Browser nicht verfügbar. Bitte die CloudStorage-Option deaktivieren, um den Recovery-Code lokal zu exportieren.'
      );
    }

    const live_app_keys: Record<string, string> = {};
    for (const [kv, bytes] of this.liveAppKeys.entries()) {
      live_app_keys[String(kv)] = bytesToBase64Url(bytes);
    }

    // CONTRACT §5.2: user_psk MUST NEVER be stored in Telegram (including CloudStorage) and never exists on Leaf TVs.
    // For strictly offline Recovery-Codes on Primary devices, include user_psk_b64u so 2-stage PQ epoch rotation survives device restore.
    const includeUserPsk =
      !saveToEncryptedCloudStorage &&
      Boolean(this.userPsk && this.userPsk.byteLength === 32 && !isAllZeroBytes(this.userPsk));

    let exportApiId: number | undefined = this.meta.api_id || undefined;
    let exportApiHash: string | undefined = this.meta.api_hash || undefined;
    if ((!exportApiId || !exportApiHash) && typeof window !== 'undefined') {
      try {
        const vaultApi = (
          window as unknown as {
            TelePortVault?: {
              getCustomTgApiCredentials?: () => Promise<{
                custom_tg_api_id: number;
                custom_tg_api_hash: string;
              } | null>;
            };
          }
        ).TelePortVault;
        if (vaultApi && typeof vaultApi.getCustomTgApiCredentials === 'function') {
          const customCreds = await vaultApi.getCustomTgApiCredentials();
          if (
            customCreds &&
            Number.isSafeInteger(customCreds.custom_tg_api_id) &&
            customCreds.custom_tg_api_id > 0 &&
            /^[0-9a-fA-F]{32}$/.test(String(customCreds.custom_tg_api_hash || '').trim())
          ) {
            exportApiId = customCreds.custom_tg_api_id;
            exportApiHash = String(customCreds.custom_tg_api_hash).trim().toLowerCase();
          }
        }
      } catch (_byoReadErr) {}
    }

    const payload: TeleportRecoveryPayload = {
      schema: 'teleport-v1-recovery',
      exported_at: Date.now(),
      user_hash: this.meta.user_hash,
      highest_seen_key_version: this.meta.highest_seen_key_version,
      user_key_version: this.getUserKeyVersion(),
      admin_ed25519_pubkey: this.meta.pinned_admin_ed25519_pubkey,
      live_app_keys,
      user_private_key_b64u: bytesToBase64Url(this.userPrivateKey),
      user_psk_b64u: includeUserPsk && this.userPsk ? bytesToBase64Url(this.userPsk) : undefined,
      beacon_chat_id: this.meta.beacon_chat_id || undefined,
      api_id: exportApiId,
      api_hash: exportApiHash,
      origins: this.meta.origins,
    };

    const recoveryCode = await encryptRecoveryBundleWithPassphrase(payload, passphrase);

    // IMPORTANT rule: NEVER store unencrypted keys in Telegram.WebApp.CloudStorage!
    // Only store the PBKDF2 + AES-256-GCM (0x02) encrypted recoveryCode if user explicitly opts in,
    // and never silently swallow CloudStorage failures or Telegram's 4096-char limit.
    if (saveToEncryptedCloudStorage && tg?.CloudStorage) {
      if (recoveryCode.length > TELEGRAM_CLOUD_STORAGE_MAX_LEN) {
        throw new Error(
          `Recovery-Code (${recoveryCode.length} Zeichen) überschreitet das Telegram-CloudStorage-Limit (${TELEGRAM_CLOUD_STORAGE_MAX_LEN} Zeichen). Bitte ohne CloudStorage lokal sichern.`
        );
      }
      await new Promise<void>((resolve, reject) => {
        try {
          tg.CloudStorage!.setItem(VAULT_CLOUD_BACKUP_SLOT, recoveryCode, (err, stored) => {
            if (err || stored === false) {
              reject(
                new Error(
                  'Telegram CloudStorage konnte das verschlüsselte Backup nicht speichern. Bitte ohne CloudStorage lokal sichern.'
                )
              );
              return;
            }
            resolve();
          });
        } catch (_e) {
          reject(
            new Error(
              'Telegram CloudStorage ist nicht erreichbar. Bitte ohne CloudStorage lokal sichern.'
            )
          );
        }
      });
    }

    return recoveryCode;
  }

  public async importEncryptedRecoveryCode(
    recoveryCode: string,
    passphrase: string
  ): Promise<TeleportRecoveryPayload> {
    await this.init();
    const payload = await decryptRecoveryBundleWithPassphrase(recoveryCode, passphrase);

    const userKeyBytes = base64UrlToBytes(payload.user_private_key_b64u);
    const decodedLiveAppKeys: Array<[number, Uint8Array]> = [];
    let decodedUserPsk: Uint8Array | null = null;
    let derivedDevicePsk: Uint8Array | null = null;
    let committed = false;

    try {
      if (userKeyBytes.byteLength !== 32 || isAllZeroBytes(userKeyBytes)) {
        throw new Error('Recovery-Backup enthält keinen gültigen 256-Bit User-Private-Key.');
      }

      const incomingUserHash = String(payload.user_hash || '').trim();
      if (incomingUserHash && !CONTRACT_ID_REGEX.test(incomingUserHash)) {
        throw new Error('Recovery-Backup enthält eine ungültige user_hash-Kennung.');
      }

      if (payload.user_psk_b64u !== undefined && payload.user_psk_b64u !== '') {
        if (this.meta.device_tier === 'leaf' || this.deviceKeys?.platform === 'android_tv') {
          throw new Error('LEAF_NO_USER_PSK: TV-/Leaf-Geräte dürfen keinen accountweiten user_psk importieren.');
        }
        if (typeof payload.user_psk_b64u !== 'string') {
          throw new Error('Recovery-Backup enthält einen ungültigen user_psk.');
        }
        const pskBytes = base64UrlToBytes(payload.user_psk_b64u);
        if (pskBytes.byteLength !== 32 || isAllZeroBytes(pskBytes)) {
          pskBytes.fill(0);
          throw new Error('Recovery-Backup enthält keinen gültigen 256-Bit user_psk.');
        }
        decodedUserPsk = pskBytes;
      }

      // Pre-validate all live_app_keys before mutating state so partial failures zeroize cleanly
      if (payload.live_app_keys && typeof payload.live_app_keys === 'object') {
        for (const [kvStr, keyB64u] of Object.entries(payload.live_app_keys)) {
          if (!/^[1-9]\d{0,15}$/.test(kvStr) || typeof keyB64u !== 'string') {
            throw new Error('Recovery-Backup enthält einen ungültigen Live-App-Key-Eintrag.');
          }
          const kv = Number(kvStr);
          if (!Number.isSafeInteger(kv) || kv < 1) {
            throw new Error('Recovery-Backup enthält eine ungültige Live-App-Key-Version.');
          }
          const keyBytes = base64UrlToBytes(keyB64u);
          if (keyBytes.byteLength !== 32 || isAllZeroBytes(keyBytes)) {
            const actualLen = keyBytes.byteLength;
            keyBytes.fill(0);
            throw new Error(`Ungültige Live-App-Key-Länge (${actualLen} Bytes).`);
          }
          decodedLiveAppKeys.push([kv, keyBytes]);
        }
      }

      const prevMeta: TeleportKeyringMeta = {
        ...this.meta,
        origins: [...this.meta.origins],
      };
      const prevUserKey = this.userPrivateKey;
      const prevDevicePsk = this.devicePsk;
      const prevUserPsk = this.userPsk;
      const prevLiveAppKeys = new Map(this.liveAppKeys);
      const prevSessionToken = this.sessionToken;
      const prevMutationEpoch = this.liveAppKeyMutationEpoch;

      // Enforce all TOFU pins atomically BEFORE mutating local keys or account metadata
      try {
        if (payload.admin_ed25519_pubkey) {
          this.pinAdminEd25519PubKeyTofu(payload.admin_ed25519_pubkey, 'recovery');
        }
        if (payload.beacon_chat_id) {
          this.pinBeaconChatIdTofu(payload.beacon_chat_id);
        }
      } catch (err) {
        this.meta = prevMeta;
        throw err;
      }

      const accountSwitched = Boolean(
        incomingUserHash && this.meta.user_hash && this.meta.user_hash !== incomingUserHash
      );
      const effectiveUserHash = incomingUserHash || this.meta.user_hash;

      if (decodedUserPsk && effectiveUserHash && this.deviceKeys?.device_id) {
        derivedDevicePsk = await deriveDevicePsk(
          decodedUserPsk,
          effectiveUserHash,
          this.deviceKeys.device_id
        );
      }

      const prevSuppress = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      try {
        const nextLiveAppKeys = new Map<number, Uint8Array>(
          accountSwitched ? [] : prevLiveAppKeys
        );
        let nextHighestKv = accountSwitched ? 0 : this.meta.highest_seen_key_version;
        for (const [kv, keyBytes] of decodedLiveAppKeys) {
          nextLiveAppKeys.set(kv, keyBytes);
          if (kv > nextHighestKv) {
            nextHighestKv = kv;
          }
        }

        if (accountSwitched) {
          this.meta.role = 'member';
          this.meta.is_vip = false;
          this.meta.device_tier = undefined;
          this.meta.user_key_version = 1;
          this.meta.db_epoch_id = '';
          this.meta.r2_snapshot_public_url = undefined;
          this.meta.admin_escrow_x25519_pubkey = undefined;
          this.pendingKeyRotationVersion = 0;
          this.devicePsk = null;
          this.userPsk = null;
          this.setSessionToken('');
        }
        if (decodedUserPsk) {
          this.userPsk = decodedUserPsk;
          if (derivedDevicePsk) {
            this.devicePsk = derivedDevicePsk;
          }
        }
        const incomingUserKv = Number(payload.user_key_version);
        if (Number.isSafeInteger(incomingUserKv) && incomingUserKv >= 1) {
          this.meta.user_key_version = incomingUserKv;
        }
        this.meta.highest_seen_key_version = nextHighestKv;
        if (incomingUserHash) {
          this.meta.user_hash = incomingUserHash;
        }
        if (typeof payload.api_id === 'number' && Number.isSafeInteger(payload.api_id) && payload.api_id > 0) {
          this.meta.api_id = payload.api_id;
        }
        if (typeof payload.api_hash === 'string' && /^[0-9a-fA-F]{16,128}$/.test(payload.api_hash.trim())) {
          this.meta.api_hash = payload.api_hash.trim();
        }
        if (Array.isArray(payload.origins)) {
          for (const rawOrigin of payload.origins) {
            const safeOrigin = normalizeSafeRecoveryOrigin(rawOrigin);
            if (safeOrigin && !this.meta.origins.includes(safeOrigin)) {
              this.meta.origins.push(safeOrigin);
            }
          }
        }

        this.userPrivateKey = userKeyBytes;
        this.liveAppKeys = nextLiveAppKeys;
        if (decodedLiveAppKeys.length > 0) {
          this.liveAppKeyMutationEpoch++;
        }

        await this.persistToHardwareStorage();
        this.clearExplicitLogoutState();
        if (
          this.meta.api_id > 0 &&
          /^[0-9a-fA-F]{32}$/.test(String(this.meta.api_hash || '').trim()) &&
          typeof window !== 'undefined'
        ) {
          try {
            const vaultApi = (
              window as unknown as {
                TelePortVault?: {
                  setCustomTgApiCredentials?: (
                    apiId: string | number,
                    apiHash: string
                  ) => Promise<{ ok: boolean; error?: string }>;
                };
              }
            ).TelePortVault;
            if (vaultApi && typeof vaultApi.setCustomTgApiCredentials === 'function') {
              await vaultApi.setCustomTgApiCredentials(
                this.meta.api_id,
                String(this.meta.api_hash).trim().toLowerCase()
              );
            }
          } catch (_byoRestoreErr) {}
        }
        committed = true;
      } catch (persistErr) {
        this.meta = prevMeta;
        this.userPrivateKey = prevUserKey;
        this.devicePsk = prevDevicePsk;
        this.userPsk = prevUserPsk;
        this.liveAppKeys = prevLiveAppKeys;
        this.liveAppKeyMutationEpoch = prevMutationEpoch;
        this.setSessionToken(prevSessionToken);
        throw persistErr;
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppress;
      }

      // Persist succeeded: zeroize replaced/old key buffers that are no longer active
      if (prevUserKey && prevUserKey !== this.userPrivateKey) {
        prevUserKey.fill(0);
      }
      for (const [kv, oldBytes] of prevLiveAppKeys.entries()) {
        if (this.liveAppKeys.get(kv) !== oldBytes) {
          oldBytes.fill(0);
        }
      }
      if (prevDevicePsk && prevDevicePsk !== this.devicePsk) {
        prevDevicePsk.fill(0);
      }
      if (prevUserPsk && prevUserPsk !== this.userPsk) {
        prevUserPsk.fill(0);
      }
      if (accountSwitched) {
        const cleanupTasks: Promise<void>[] = [];
        if (!decodedUserPsk) {
          cleanupTasks.push(
            secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
            secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK)
          );
        }
        if (decodedLiveAppKeys.length === 0) {
          cleanupTasks.push(secureStorageRemove(KEYRING_SECURE_KEYS.KEYRING));
        }
        if (cleanupTasks.length > 0) {
          await Promise.all(cleanupTasks).catch(() => {});
        }
        if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
          try {
            window.dispatchEvent(
              new CustomEvent('tp:v1-account-switched', { detail: { nextUserHash: effectiveUserHash } })
            );
          } catch {
            // ignore
          }
        }
      }

      if (decodedLiveAppKeys.length > 0) {
        this.emitLiveAppKeyAvailable('recovery_import');
      }

      return payload;
    } finally {
      if (!committed) {
        userKeyBytes.fill(0);
        decodedUserPsk?.fill(0);
        derivedDevicePsk?.fill(0);
        for (const [, keyBytes] of decodedLiveAppKeys) {
          keyBytes.fill(0);
        }
      }
    }
  }

  private async deriveZeroKnowledgePasswordKeys(
    username: string,
    password: string,
    kdfSalt: Uint8Array
  ): Promise<{ authProofB64u: string; vaultKek: Uint8Array }> {
    const usernameNorm = String(username || '').trim().toLowerCase();
    if (usernameNorm.length < 3 || usernameNorm.length > 32 || !/^[a-z0-9_.-]+$/.test(usernameNorm)) {
      throw new Error('Username muss 3–32 Zeichen lang sein (Buchstaben, Zahlen, _ . -).');
    }
    if (String(password || '').length < 6) {
      throw new Error('Das Passwort muss mindestens 6 Zeichen lang sein.');
    }
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) {
      throw new Error('WebCrypto API ist in diesem Browser nicht verfügbar.');
    }
    const pwBytes = utf8ToBytes(String(password));
    let masterBytes: Uint8Array | null = null;
    let authProofBytes: Uint8Array | null = null;
    try {
      const baseKey = await subtle.importKey(
        'raw',
        toExactArrayBuffer(pwBytes),
        'PBKDF2',
        false,
        ['deriveBits']
      );
      const derivedBuf = await subtle.deriveBits(
        {
          name: 'PBKDF2',
          hash: 'SHA-256',
          salt: toExactArrayBuffer(kdfSalt),
          iterations: 100000,
        },
        baseKey,
        256
      );
      masterBytes = new Uint8Array(derivedBuf);
      authProofBytes = await hkdfSha256Bytes(
        masterBytes,
        kdfSalt,
        utf8ToBytes(`tp-br-pw-auth-v1:${usernameNorm}`),
        32
      );
      const vaultKek = await hkdfSha256Bytes(
        masterBytes,
        kdfSalt,
        utf8ToBytes(`tp-br-pw-vault-v1:${usernameNorm}`),
        32
      );
      return {
        authProofB64u: bytesToBase64Url(authProofBytes),
        vaultKek,
      };
    } finally {
      pwBytes.fill(0);
      masterBytes?.fill(0);
      authProofBytes?.fill(0);
    }
  }

  public async exportZeroKnowledgePasswordBundle(
    username: string,
    password: string
  ): Promise<{
    kdfSaltB64u: string;
    authProofB64u: string;
    encryptedVaultEnvelopeB64u: string;
    vaultKeyVersion: number;
  }> {
    await this.init();
    const usernameNorm = String(username || '').trim().toLowerCase();
    const live_app_keys: Record<string, string> = {};
    let maxVaultKv = 0;
    for (const [kv, bytes] of this.liveAppKeys.entries()) {
      live_app_keys[String(kv)] = bytesToBase64Url(bytes);
      if (kv > maxVaultKv) maxVaultKv = kv;
    }
    if (Object.keys(live_app_keys).length === 0 && !this.userPrivateKey) {
      throw new Error(
        'Auf diesem Gerät liegen noch keine Film-Schlüssel vor. Bitte schalte deinen Zugang zuerst frei.'
      );
    }
    const isLeaf = this.meta.device_tier === 'leaf' || this.deviceKeys?.platform === 'android_tv';
    const includeUserPsk =
      !isLeaf &&
      Boolean(this.userPsk && this.userPsk.byteLength === 32 && !isAllZeroBytes(this.userPsk));
    const payload = {
      schema: 'teleport-v1-br-password-vault',
      exported_at: Date.now(),
      user_hash: this.meta.user_hash,
      highest_seen_key_version: this.meta.highest_seen_key_version,
      user_key_version: this.getUserKeyVersion(),
      admin_ed25519_pubkey: this.meta.pinned_admin_ed25519_pubkey,
      live_app_keys,
      user_private_key_b64u:
        this.userPrivateKey && this.userPrivateKey.byteLength === 32
          ? bytesToBase64Url(this.userPrivateKey)
          : '',
      user_psk_b64u: includeUserPsk && this.userPsk ? bytesToBase64Url(this.userPsk) : undefined,
      beacon_chat_id: this.meta.beacon_chat_id || undefined,
      origins: this.meta.origins,
    };

    const kdfSalt = randomBytes(16);
    const { authProofB64u, vaultKek } = await this.deriveZeroKnowledgePasswordKeys(
      usernameNorm,
      password,
      kdfSalt
    );
    try {
      const aadStr = `tp-br-pw-vault-aad-v1:${usernameNorm}`;
      const encryptedVaultEnvelopeB64u = await encryptGcmJsonV2(
        vaultKek,
        payload,
        aadStr,
        BUCKET_SIZE_CATALOG
      );
      return {
        kdfSaltB64u: bytesToBase64Url(kdfSalt),
        authProofB64u,
        encryptedVaultEnvelopeB64u,
        vaultKeyVersion: Math.max(1, maxVaultKv),
      };
    } finally {
      vaultKek.fill(0);
    }
  }

  public async prepareZeroKnowledgePasswordLogin(
    username: string,
    password: string,
    kdfSaltB64u: string
  ): Promise<{
    authProofB64u: string;
    deviceBundle: {
      device_id: string;
      device_pubkey_b64u: string;
      enc_pub_key: string;
      enc_key_sig_b64u: string;
      device_name: string;
      platform: DevicePlatform;
    };
    applyLoginResponse: (resp: {
      encryptedVaultEnvelopeB64u?: string;
      v1SessionToken?: string;
      sessionToken?: string;
      user_hash?: string;
      device_tier?: string;
      user?: { isVip?: boolean; isAdmin?: boolean };
    }) => Promise<{ ok: boolean; user_hash: string }>;
    dispose: () => void;
  }> {
    await this.init();
    const usernameNorm = String(username || '').trim().toLowerCase();
    const kdfSalt = base64UrlToBytes(String(kdfSaltB64u || '').trim());
    if (kdfSalt.byteLength < 16 || kdfSalt.byteLength > 32) {
      throw new Error('Ungültiger KDF-Salt vom Server.');
    }
    const dev = await this.ensureDeviceKeypair();
    const k2EncSig = this.signK2DeviceEncBind(dev);
    const { authProofB64u, vaultKek } = await this.deriveZeroKnowledgePasswordKeys(
      usernameNorm,
      password,
      kdfSalt
    );
    let disposed = false;
    const dispose = () => {
      if (!disposed) {
        disposed = true;
        vaultKek.fill(0);
      }
    };

    const applyLoginResponse = async (resp: {
      encryptedVaultEnvelopeB64u?: string;
      v1SessionToken?: string;
      sessionToken?: string;
      user_hash?: string;
      device_tier?: string;
      user?: { isVip?: boolean; isAdmin?: boolean };
    }): Promise<{ ok: boolean; user_hash: string }> => {
      try {
        const encB64u = String(resp?.encryptedVaultEnvelopeB64u || '').trim();
        if (!encB64u) {
          throw new Error('Verschlüsselter Schlüssel-Tresor fehlt in der Login-Antwort.');
        }
        const aadStr = `tp-br-pw-vault-aad-v1:${usernameNorm}`;
        const payload = await decryptGcmJsonAuto<
          Omit<Partial<TeleportRecoveryPayload>, 'schema'> & { schema?: string }
        >({
          masterKey: vaultKek,
          envelopeB64u: encB64u,
          aadV2: aadStr,
          aadV1: aadStr,
          bucketSize: BUCKET_SIZE_CATALOG,
          maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
        });
        if (!payload || typeof payload !== 'object' || payload.schema !== 'teleport-v1-br-password-vault') {
          throw new Error('Zero-Knowledge-Schlüssel-Tresor ist ungültig.');
        }

        const decodedLiveAppKeys: Array<[number, Uint8Array]> = [];
        let decodedUserKey: Uint8Array | null = null;
        let decodedUserPsk: Uint8Array | null = null;
        let derivedDevicePsk: Uint8Array | null = null;
        let committed = false;

        try {
          if (typeof payload.user_private_key_b64u === 'string' && payload.user_private_key_b64u.trim()) {
            const uk = base64UrlToBytes(payload.user_private_key_b64u.trim());
            if (uk.byteLength !== 32 || isAllZeroBytes(uk)) {
              uk.fill(0);
              throw new Error('Ungültiger User-Private-Key im Zero-Knowledge-Tresor.');
            }
            decodedUserKey = uk;
          }
          const serverTier = resp?.device_tier === 'trusted' && dev.platform !== 'android_tv' ? 'trusted' : 'leaf';
          if (
            serverTier === 'trusted' &&
            typeof payload.user_psk_b64u === 'string' &&
            payload.user_psk_b64u.trim()
          ) {
            const psk = base64UrlToBytes(payload.user_psk_b64u.trim());
            if (psk.byteLength === 32 && !isAllZeroBytes(psk)) {
              decodedUserPsk = psk;
            } else {
              psk.fill(0);
            }
          }
          if (payload.live_app_keys && typeof payload.live_app_keys === 'object') {
            for (const [kvStr, keyB64u] of Object.entries(payload.live_app_keys)) {
              if (!/^[1-9]\d{0,15}$/.test(kvStr) || typeof keyB64u !== 'string') {
                throw new Error('Ungültiger Live-App-Key im Zero-Knowledge-Tresor.');
              }
              const kv = Number(kvStr);
              const kb = base64UrlToBytes(keyB64u);
              if (kb.byteLength !== 32 || isAllZeroBytes(kb)) {
                kb.fill(0);
                throw new Error('Ungültige Live-App-Key-Länge im Zero-Knowledge-Tresor.');
              }
              decodedLiveAppKeys.push([kv, kb]);
            }
          }

          const effectiveUserHash = String(resp?.user_hash || payload.user_hash || '').trim();
          if (!effectiveUserHash || !CONTRACT_ID_REGEX.test(effectiveUserHash)) {
            throw new Error('Ungültige Benutzer-Kennung in der Login-Antwort.');
          }
          if (decodedUserPsk && dev.device_id) {
            derivedDevicePsk = await deriveDevicePsk(decodedUserPsk, effectiveUserHash, dev.device_id);
          }

          const prevMeta: TeleportKeyringMeta = {
            ...this.meta,
            origins: [...this.meta.origins],
          };
          try {
            if (payload.admin_ed25519_pubkey) {
              this.pinAdminEd25519PubKeyTofu(payload.admin_ed25519_pubkey, 'recovery');
            }
            if (payload.beacon_chat_id) {
              this.pinBeaconChatIdTofu(payload.beacon_chat_id);
            }
          } catch (tofuErr) {
            this.meta = prevMeta;
            throw tofuErr;
          }

          const nextLive = new Map<number, Uint8Array>();
          let highestKv = 0;
          for (const [kv, kb] of decodedLiveAppKeys) {
            nextLive.set(kv, kb);
            if (kv > highestKv) highestKv = kv;
          }

          const prevUserKey = this.userPrivateKey;
          const prevDevicePsk = this.devicePsk;
          const prevUserPsk = this.userPsk;
          const prevLive = new Map(this.liveAppKeys);

          const vaultPayloadUh = String(payload.user_hash || '').trim();
          this.meta.user_hash = effectiveUserHash;
          this.meta.migrated_from_user_hash =
            vaultPayloadUh &&
            vaultPayloadUh !== effectiveUserHash &&
            CONTRACT_ID_REGEX.test(vaultPayloadUh)
              ? vaultPayloadUh
              : undefined;
          this.meta.device_tier = serverTier;
          this.meta.is_vip = Boolean(resp?.user?.isVip || resp?.user?.isAdmin);
          this.meta.role = resp?.user?.isAdmin ? 'admin' : serverTier === 'trusted' ? 'trusted' : 'member';
          this.meta.highest_seen_key_version = Math.max(highestKv, Number(payload.highest_seen_key_version || 0));
          if (Array.isArray(payload.origins)) {
            for (const rawOrigin of payload.origins) {
              const safeOrigin = normalizeSafeRecoveryOrigin(rawOrigin);
              if (safeOrigin && !this.meta.origins.includes(safeOrigin)) {
                this.meta.origins.push(safeOrigin);
              }
            }
          }
          if (decodedUserKey) {
            this.userPrivateKey = decodedUserKey;
          }
          this.userPsk = decodedUserPsk;
          this.devicePsk = derivedDevicePsk;
          this.liveAppKeys = nextLive;
          if (decodedLiveAppKeys.length > 0) {
            this.liveAppKeyMutationEpoch++;
          }
          const v1Tok = String(resp?.v1SessionToken || resp?.sessionToken || '').trim();
          if (v1Tok) {
            this.setSessionToken(v1Tok);
          }

          await this.persistToHardwareStorage();
          this.clearExplicitLogoutState();
          committed = true;

          if (prevUserKey && prevUserKey !== this.userPrivateKey) prevUserKey.fill(0);
          if (prevDevicePsk && prevDevicePsk !== this.devicePsk) prevDevicePsk.fill(0);
          if (prevUserPsk && prevUserPsk !== this.userPsk) prevUserPsk.fill(0);
          for (const [, oldBytes] of prevLive.entries()) oldBytes.fill(0);

          if (decodedLiveAppKeys.length > 0) {
            this.emitLiveAppKeyAvailable('password_login');
          }
          return { ok: true, user_hash: effectiveUserHash };
        } finally {
          if (!committed) {
            decodedUserKey?.fill(0);
            decodedUserPsk?.fill(0);
            derivedDevicePsk?.fill(0);
            for (const [, kb] of decodedLiveAppKeys) kb.fill(0);
          }
        }
      } finally {
        dispose();
      }
    };

    return {
      authProofB64u,
      deviceBundle: {
        device_id: dev.device_id,
        device_pubkey_b64u: dev.ed25519_pub_b64u,
        enc_pub_key: dev.x25519_pub_b64u,
        enc_key_sig_b64u: k2EncSig,
        device_name: dev.device_name,
        platform: dev.platform,
      },
      applyLoginResponse,
      dispose,
    };
  }

  public async loadEncryptedBackupFromCloudStorage(): Promise<string | null> {
    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return null;
    return new Promise((resolve) => {
      try {
        tg.CloudStorage!.getItem(VAULT_CLOUD_BACKUP_SLOT, (err, val) => {
          if (err || !val || !String(val).startsWith('TPR1-')) resolve(null);
          else resolve(String(val));
        });
      } catch (_e) {
        resolve(null);
      }
    });
  }

  // --------------------------------------------------------------------------
  // 7. Payload Helpers for D1 Encrypted Tables (Catalog, Sources, Progress, Watchlist)
  // --------------------------------------------------------------------------

  public async decryptCatalogPayload<T = unknown>(
    mediaId: string,
    keyVersion: number,
    encryptedMetaB64u: string,
    revisionId = 0
  ): Promise<T> {
    const { keyBytes } = this.getLiveAppKey(keyVersion);
    const aadV1 = buildCatalogAad(mediaId, keyVersion);
    const aadV2 = buildCatalogAadV2(mediaId, keyVersion, revisionId);
    return decryptGcmJsonAuto<T>({
      masterKey: keyBytes,
      envelopeB64u: encryptedMetaB64u,
      aadV2,
      aadV1,
      bucketSize: BUCKET_SIZE_CATALOG,
      maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
    });
  }

  public async decryptSourcesPayload<T = unknown>(
    mediaId: string,
    season: number,
    episode: number,
    keyVersion: number,
    encryptedSourcesB64u: string,
    revisionId = 0
  ): Promise<T> {
    const { keyBytes } = this.getLiveAppKey(keyVersion);
    const aadV1 = buildSourcesAad(mediaId, season, episode, keyVersion);
    const aadV2 = buildSourcesAadV2(mediaId, season, episode, keyVersion, revisionId);
    return decryptGcmJsonAuto<T>({
      masterKey: keyBytes,
      envelopeB64u: encryptedSourcesB64u,
      aadV2,
      aadV1,
      bucketSize: BUCKET_SIZE_CATALOG,
      maxInflateBytes: INFLATE_MAX_CATALOG_BYTES,
    });
  }

  public async encryptWatchProgressPayload(
    mediaId: string,
    season: number,
    episode: number,
    payload: unknown,
    profileId = 'default',
    revisionId = 1
  ): Promise<{ encrypted_state_b64u: string; key_version: number; revision_id: number }> {
    const userKey = this.getUserPrivateKey();
    const kv = this.getUserKeyVersion();
    const aadV2 = buildProgressAadV2(
      this.meta.user_hash,
      profileId,
      mediaId,
      season,
      episode,
      kv,
      revisionId
    );
    const encrypted_state_b64u = await encryptGcmJsonV2(
      userKey,
      payload,
      aadV2,
      BUCKET_SIZE_USER_STATE
    );
    return { encrypted_state_b64u, key_version: kv, revision_id: revisionId };
  }

  public async decryptWatchProgressPayload<T = unknown>(
    mediaId: string,
    season: number,
    episode: number,
    keyVersion: number,
    encryptedStateB64u: string,
    profileId = 'default',
    revisionId = 0
  ): Promise<T> {
    const userKey = this.getUserPrivateKey();
    const aadV1 = buildProgressAad(
      this.meta.user_hash,
      profileId,
      mediaId,
      season,
      episode,
      keyVersion
    );
    const aadV2 = buildProgressAadV2(
      this.meta.user_hash,
      profileId,
      mediaId,
      season,
      episode,
      keyVersion,
      revisionId
    );
    try {
      return await decryptGcmJsonAuto<T>({
        masterKey: userKey,
        envelopeB64u: encryptedStateB64u,
        aadV2,
        aadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
      });
    } catch (primaryErr) {
      const prevUh = this.getMigratedFromUserHash();
      if (!prevUh || prevUh === this.meta.user_hash) throw primaryErr;
      return decryptGcmJsonAuto<T>({
        masterKey: userKey,
        envelopeB64u: encryptedStateB64u,
        aadV2: buildProgressAadV2(prevUh, profileId, mediaId, season, episode, keyVersion, revisionId),
        aadV1: buildProgressAad(prevUh, profileId, mediaId, season, episode, keyVersion),
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
      });
    }
  }

  public async encryptWatchlistPayload(
    mediaId: string,
    payload: unknown,
    profileId = 'default',
    revisionId = 1
  ): Promise<{ encrypted_item_b64u: string; key_version: number; revision_id: number }> {
    const userKey = this.getUserPrivateKey();
    const kv = this.getUserKeyVersion();
    const aadV2 = buildWatchlistAadV2(this.meta.user_hash, profileId, mediaId, kv, revisionId);
    const encrypted_item_b64u = await encryptGcmJsonV2(
      userKey,
      payload,
      aadV2,
      BUCKET_SIZE_USER_STATE
    );
    return { encrypted_item_b64u, key_version: kv, revision_id: revisionId };
  }

  public async decryptWatchlistPayload<T = unknown>(
    mediaId: string,
    keyVersion: number,
    encryptedItemB64u: string,
    profileId = 'default',
    revisionId = 0
  ): Promise<T> {
    const userKey = this.getUserPrivateKey();
    const aadV1 = buildWatchlistAad(this.meta.user_hash, profileId, mediaId, keyVersion);
    const aadV2 = buildWatchlistAadV2(
      this.meta.user_hash,
      profileId,
      mediaId,
      keyVersion,
      revisionId
    );
    try {
      return await decryptGcmJsonAuto<T>({
        masterKey: userKey,
        envelopeB64u: encryptedItemB64u,
        aadV2,
        aadV1,
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
      });
    } catch (primaryErr) {
      const prevUh = this.getMigratedFromUserHash();
      if (!prevUh || prevUh === this.meta.user_hash) throw primaryErr;
      return decryptGcmJsonAuto<T>({
        masterKey: userKey,
        envelopeB64u: encryptedItemB64u,
        aadV2: buildWatchlistAadV2(prevUh, profileId, mediaId, keyVersion, revisionId),
        aadV1: buildWatchlistAad(prevUh, profileId, mediaId, keyVersion),
        bucketSize: BUCKET_SIZE_USER_STATE,
        maxInflateBytes: INFLATE_MAX_USER_STATE_BYTES,
      });
    }
  }

  // --------------------------------------------------------------------------
  // 8. K3 VIP Onboarding, Magic Link Shield, Live Pairing, 2-Vault Recovery & Multi-Tab Sync
  // --------------------------------------------------------------------------

  private signK2DeviceEncBind(dev: TeleportDeviceKeys): string {
    const edPriv = this.getDeviceEd25519PrivKey();
    const bindMsg = `TP_ENC_BIND\n${dev.device_id}\n${dev.x25519_pub_b64u}\n${dev.ed25519_pub_b64u}`;
    return ed25519Sign(edPriv, bindMsg);
  }

  public buildPureBrowserDeviceAuthHeaders(
    method: string,
    pathname: string,
    body?: Uint8Array | string
  ): {
    'X-Device-Id': string;
    'X-TP-Timestamp': string;
    'X-TP-Signature': string;
    'X-TP-Body-Sha256'?: string;
    'X-TP-User-Hash'?: string;
  } | null {
    if (
      !this.deviceKeys?.device_id ||
      !this.deviceEd25519PrivKey ||
      this.deviceEd25519PrivKey.byteLength !== 32
    ) {
      return null;
    }
    const tsMs = String(Math.round(this.getServerNowMs()));
    const methodUpper = String(method || 'GET').toUpperCase();
    const cleanPath = String(pathname || '/').split('?')[0];
    const isMutating =
      methodUpper === 'POST' ||
      methodUpper === 'PUT' ||
      methodUpper === 'PATCH' ||
      methodUpper === 'DELETE';
    const bindBody = isMutating || body !== undefined;
    let sigPayload: string;
    let bodySha256Hex: string | undefined;
    if (bindBody) {
      bodySha256Hex = sha256HexSync(body ?? '');
      sigPayload = `TP_DEV_AUTH_V2\n${methodUpper}\n${cleanPath}\n${this.deviceKeys.device_id}\n${tsMs}\n${bodySha256Hex}`;
    } else {
      sigPayload = `TP_DEV_AUTH_V1\n${methodUpper}\n${cleanPath}\n${this.deviceKeys.device_id}\n${tsMs}`;
    }
    const sigB64u = ed25519Sign(this.deviceEd25519PrivKey, sigPayload);
    const hdrs: {
      'X-Device-Id': string;
      'X-TP-Timestamp': string;
      'X-TP-Signature': string;
      'X-TP-Body-Sha256'?: string;
      'X-TP-User-Hash'?: string;
    } = {
      'X-Device-Id': this.deviceKeys.device_id,
      'X-TP-Timestamp': tsMs,
      'X-TP-Signature': sigB64u,
    };
    if (bodySha256Hex) {
      hdrs['X-TP-Body-Sha256'] = bodySha256Hex;
    }
    if (this.meta.user_hash) {
      hdrs['X-TP-User-Hash'] = this.meta.user_hash;
    }
    return hdrs;
  }

  public getR2SnapshotPublicUrl(): string | null {
    const raw = String(this.meta.r2_snapshot_public_url || '').trim();
    if (!raw) return null;
    return normalizePublicHttpsOriginUrl(raw);
  }

  public isVipUser(): boolean {
    return Boolean(this.meta.is_vip || this.meta.role === 'admin' || this.hasLiveAppKey());
  }

  public getKeyringMap(): KeyringMap | null {
    if (this.liveAppKeys.size === 0) return null;
    const active = Math.max(
      1,
      this.meta.highest_seen_key_version || Math.max(...Array.from(this.liveAppKeys.keys()))
    );
    const activeEffective = this.liveAppKeys.has(active)
      ? active
      : Math.max(...Array.from(this.liveAppKeys.keys()));
    return new KeyringMap(this.liveAppKeys, activeEffective);
  }

  public detectInAppBrowser(): DisposableInAppBrowserInfo {
    return detectDisposableInAppBrowser();
  }

  private initMultiTabBroadcastSync(): void {
    if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined' || this.broadcastChannel) return;
    try {
      const ch = new BroadcastChannel(TP_TAB_SYNC_CHANNEL_NAME);
      ch.onmessage = (ev: MessageEvent) => {
        const msg = ev?.data as { type?: string; at?: number } | null;
        if (!msg || typeof msg.type !== 'string') return;
        if (msg.type === 'keyring_updated') {
          void this.loadFromHardwareStorage().then(() => {
            if (this.hasLiveAppKey()) {
              this.emitLiveAppKeyAvailable('broadcast_sync');
            }
            emitKeyringWindowEvent('tp:v1-keyring-synced-tab', {
              type: 'keyring_updated',
              timestamp: Date.now(),
            });
          });
        } else if (msg.type === 'session_cleared' || msg.type === 'device_revoked') {
          this.zeroizeUserAndAppKeys();
          this.sessionToken = '';
          this.meta.is_vip = false;
          emitKeyringWindowEvent('tp:v1-keyring-synced-tab', {
            type: msg.type,
            timestamp: Date.now(),
          });
        }
      };
      const unrefFn = (ch as unknown as { unref?: () => void }).unref;
      if (typeof unrefFn === 'function') {
        unrefFn.call(ch);
      }
      this.broadcastChannel = ch;
    } catch (_bcErr) {
      // BroadcastChannel unavailable in restricted contexts — ignore cleanly
    }
  }

  private broadcastKeyringSyncMessage(
    type: 'keyring_updated' | 'session_cleared' | 'device_revoked'
  ): void {
    if (!this.broadcastChannel) return;
    try {
      this.broadcastChannel.postMessage({ type, at: Date.now() });
    } catch (_e) {}
  }

  public async verifyKeyringPersistedReadback(expectedVersion: number): Promise<boolean> {
    const rawKeyring = await secureStorageGet(KEYRING_SECURE_KEYS.KEYRING).catch(() => null);
    if (!rawKeyring) return false;
    try {
      const parsed = JSON.parse(rawKeyring) as Record<string, string>;
      const storedB64u = parsed[String(expectedVersion)];
      if (typeof storedB64u !== 'string' || !storedB64u) return false;
      const decoded = base64UrlToBytes(storedB64u);
      try {
        if (decoded.byteLength !== 32) return false;
        const expectedBytes = this.liveAppKeys.get(expectedVersion);
        if (!expectedBytes || expectedBytes.byteLength !== 32) return false;
        return timingSafeEqualBytes(decoded, expectedBytes);
      } finally {
        decoded.fill(0);
      }
    } catch {
      return false;
    }
  }

  /**
   * Reads `#inv=<id>.<code16>` or `#card=<id>.<secret>` from `window.location.hash` WITHOUT
   * auto-redeeming it. Immediately scrubs the fragment via `history.replaceState` in regular
   * browsers / TMA / APK so the secret never lingers in history or URL bars. Inside a detected
   * disposable In-App Browser (WhatsApp/Facebook/Instagram/Mail), leaves the URL intact so
   * "In Chrome / Safari öffnen" transfers the magic link cleanly.
   */
  public peekPendingMagicLinkFromLocation(): PendingMagicLinkPayload | null {
    if (typeof window === 'undefined' || !window.location) {
      return this.pendingMagicLink;
    }
    const rawHash = String(window.location.hash || '').trim();
    const parsed = parseMagicLinkFragment(rawHash);
    if (parsed) {
      this.pendingMagicLink = parsed;
      const inApp = detectDisposableInAppBrowser();
      if (!inApp.isDisposableInApp) {
        try {
          window.history.replaceState(
            window.history.state,
            '',
            window.location.pathname + window.location.search
          );
        } catch (_he) {}
      }
      emitKeyringWindowEvent('tp:v1-magic-link-detected', {
        kind: parsed.kind,
        id: parsed.id,
        isDisposableInApp: inApp.isDisposableInApp,
        appName: inApp.appName,
      });
    }
    return this.pendingMagicLink;
  }

  public getPendingMagicLink(): PendingMagicLinkPayload | null {
    return this.pendingMagicLink ? { ...this.pendingMagicLink } : null;
  }

  public clearPendingMagicLink(): void {
    this.pendingMagicLink = null;
  }

  public async getTofuMismatchSasComparison(
    pinnedPubKeyB64u?: string,
    incomingPubKeyB64u?: string
  ): Promise<{
    pinnedSas3: VisualSas3Result;
    incomingSas3: VisualSas3Result;
    pinnedLine: string;
    incomingLine: string;
  } | null> {
    const pinned = String(
      pinnedPubKeyB64u ||
        this.lastTofuMismatch?.pinnedAdminPubKeyB64u ||
        this.meta.pinned_admin_ed25519_pubkey ||
        ''
    ).trim();
    const incoming = String(
      incomingPubKeyB64u || this.lastTofuMismatch?.incomingAdminPubKeyB64u || ''
    ).trim();
    if (!pinned || !incoming) return null;
    const [pinnedSas3, incomingSas3] = await Promise.all([
      deriveVisualSas3(base64UrlToBytes(pinned)),
      deriveVisualSas3(base64UrlToBytes(incoming)),
    ]);
    return {
      pinnedSas3,
      incomingSas3,
      pinnedLine: formatVisualSas3Line(pinnedSas3),
      incomingLine: formatVisualSas3Line(incomingSas3),
    };
  }

  public async forceReplacePinnedAdminPubKeyTofu(newAdminPubKeyB64u: string): Promise<void> {
    const canonical = this.normalizeEd25519PubKeyB64u(newAdminPubKeyB64u);
    if (!canonical) {
      throw new Error('Ungültiger neuer Server-Schlüssel.');
    }
    this.meta.pinned_admin_ed25519_pubkey = canonical;
    this.lastTofuMismatch = null;
    await this.persistToHardwareStorage();
  }

  private async applyWelcomeEnvelopePayloadV1(params: {
    payload: WelcomeEnvelopePayloadV1;
    userHash: string;
    sessionToken?: string;
    source: K3VipUnlockResult['source'];
    allowTofuReplace?: boolean;
  }): Promise<{ highestKeyVersion: number; readbackOk: boolean }> {
    const { payload, userHash, sessionToken, source, allowTofuReplace } = params;
    const incomingAdminPub = this.normalizeEd25519PubKeyB64u(payload.admin_ed25519_pubkey);
    if (incomingAdminPub) {
      const currentPinned = this.meta.pinned_admin_ed25519_pubkey
        ? this.normalizeEd25519PubKeyB64u(this.meta.pinned_admin_ed25519_pubkey)
        : '';
      if (currentPinned && currentPinned !== incomingAdminPub) {
        if (allowTofuReplace) {
          this.meta.pinned_admin_ed25519_pubkey = incomingAdminPub;
          this.lastTofuMismatch = null;
        } else {
          const [pinnedSas3, incomingSas3] = await Promise.all([
            deriveVisualSas3(base64UrlToBytes(currentPinned)),
            deriveVisualSas3(base64UrlToBytes(incomingAdminPub)),
          ]);
          const pinnedFp = formatAdminPubKeyShortFingerprint(currentPinned);
          const incomingFp = formatAdminPubKeyShortFingerprint(incomingAdminPub);
          this.lastTofuMismatch = {
            pinnedShort: pinnedFp,
            incomingShort: incomingFp,
            pinnedAdminPubKeyB64u: currentPinned,
            incomingAdminPubKeyB64u: incomingAdminPub,
            reason: 'TOFU_ADMIN_KEY_MISMATCH',
            source: 'invite',
            detectedAt: Date.now(),
          };
          throw new TofuViolationError(
            'Der Sicherheits-Schlüssel dieses Servers hat sich geändert. Bitte vergleiche die 3 Symbole und bestätige die Erneuerung.',
            'TOFU_ADMIN_KEY_MISMATCH',
            {
              reason: 'TOFU_ADMIN_KEY_MISMATCH',
              pinnedFingerprint: pinnedFp,
              incomingFingerprint: incomingFp,
              pinnedAdminPubKeyB64u: currentPinned,
              incomingAdminPubKeyB64u: incomingAdminPub,
              pinnedSas3,
              incomingSas3,
              source: 'invite',
            }
          );
        }
      } else if (!currentPinned) {
        this.meta.pinned_admin_ed25519_pubkey = incomingAdminPub;
        this.lastTofuMismatch = null;
      }
    }

    const decodedAppKeys: Array<[number, Uint8Array]> = [];
    let decodedUserKey: Uint8Array | null = null;
    let decodedUserPsk: Uint8Array | null = null;
    let derivedDevicePsk: Uint8Array | null = null;
    let committed = false;

    try {
      for (const [kvStr, keyB64u] of Object.entries(payload.app_keys)) {
        const kv = Number(kvStr);
        if (!Number.isSafeInteger(kv) || kv < 1) continue;
        const kb = base64UrlToBytes(keyB64u);
        if (kb.byteLength !== 32 || isAllZeroBytes(kb)) {
          kb.fill(0);
          throw new Error(`Ungültige Schlüssellänge für v${kv}.`);
        }
        decodedAppKeys.push([kv, kb]);
      }
      if (decodedAppKeys.length === 0) {
        throw new Error('Einladung enthält keine gültigen Katalog-Schlüssel.');
      }

      decodedUserKey = base64UrlToBytes(payload.user_key_b64u);
      if (decodedUserKey.byteLength !== 32 || isAllZeroBytes(decodedUserKey)) {
        throw new Error('Ungültige Länge für persönlichen Schlüssel.');
      }

      const dev = await this.ensureDeviceKeypair();
      // Leaf 0x01 isolation: android_tv devices must never accept trusted tier or user_psk
      if (
        dev.platform === 'android_tv' &&
        (payload.device_tier === 'trusted' || Boolean(payload.user_psk_b64u))
      ) {
        throw new TeleportSecurityError(
          'LEAF_NO_USER_PSK',
          'Sicherheitsalarm: TV-Geräte (Leaf 0x01) dürfen niemals Trusted-Status oder user_psk annehmen.'
        );
      }
      if (payload.device_tier === 'leaf' && payload.user_psk_b64u) {
        throw new TeleportSecurityError(
          'LEAF_NO_USER_PSK',
          'Sicherheitsalarm: Leaf-Einladung darf keinen user_psk enthalten.'
        );
      }
      // Leaf 0x01 isolation: never persist user_psk on leaf devices
      if (payload.device_tier === 'trusted' && payload.user_psk_b64u) {
        decodedUserPsk = base64UrlToBytes(payload.user_psk_b64u);
        if (decodedUserPsk.byteLength !== 32 || isAllZeroBytes(decodedUserPsk)) {
          throw new Error('Ungültige PSK-Länge.');
        }
        derivedDevicePsk = await deriveDevicePsk(decodedUserPsk, userHash, dev.device_id);
      }

      const prevSuppress = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      try {
        if (userHash && this.meta.user_hash && this.meta.user_hash !== userHash) {
          await this.resetKeysForAccountSwitch(userHash);
        } else if (userHash) {
          this.meta.user_hash = userHash;
        }
        this.meta.is_vip = true;
        this.meta.device_tier = payload.device_tier;
        if (payload.device_tier === 'trusted' && this.meta.role !== 'admin') {
          this.meta.role = 'trusted';
        }
        if (payload.admin_escrow_x25519_pubkey) {
          this.meta.admin_escrow_x25519_pubkey = payload.admin_escrow_x25519_pubkey;
        }
        if (payload.r2_snapshot_public_url) {
          const cleanR2 = normalizePublicHttpsOriginUrl(payload.r2_snapshot_public_url);
          if (cleanR2) {
            this.meta.r2_snapshot_public_url = cleanR2;
          }
        }

        if (this.userPrivateKey && this.userPrivateKey !== decodedUserKey) {
          this.userPrivateKey.fill(0);
        }
        this.userPrivateKey = decodedUserKey;

        if (payload.device_tier === 'leaf') {
          if (this.userPsk) {
            this.userPsk.fill(0);
            this.userPsk = null;
          }
          if (this.devicePsk) {
            this.devicePsk.fill(0);
            this.devicePsk = null;
          }
          await Promise.all([
            secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
            secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
          ]).catch(() => {});
        } else if (decodedUserPsk) {
          if (this.userPsk && this.userPsk !== decodedUserPsk) {
            this.userPsk.fill(0);
          }
          this.userPsk = decodedUserPsk;
          if (derivedDevicePsk) {
            if (this.devicePsk && this.devicePsk !== derivedDevicePsk) {
              this.devicePsk.fill(0);
            }
            this.devicePsk = derivedDevicePsk;
          }
        }

        for (const [kv, kb] of decodedAppKeys) {
          const prev = this.liveAppKeys.get(kv);
          if (prev && prev !== kb) prev.fill(0);
          this.liveAppKeys.set(kv, kb);
          if (kv > this.meta.highest_seen_key_version) {
            this.meta.highest_seen_key_version = kv;
          }
        }
        this.liveAppKeyMutationEpoch++;
        if (sessionToken) {
          this.setSessionToken(sessionToken);
        }
        this.deviceRegisteredOnServer = true;
        this.deviceRevoked = false;
        this.listDevicesCache = null;
        this.clearExplicitLogoutState();
        this.clearPendingInviteBootstrap();
        this.clearPendingInviteToken();

        await this.persistToHardwareStorage();
        committed = true;
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppress;
      }

      const activeKv = Math.max(
        payload.active_app_key_version,
        this.meta.highest_seen_key_version
      );
      const readbackOk = await this.verifyKeyringPersistedReadback(activeKv);
      this.broadcastKeyringSyncMessage('keyring_updated');
      this.emitLiveAppKeyAvailable(source);
      emitKeyringWindowEvent('tp:v1-vip-unlocked', {
        source,
        user_hash: this.meta.user_hash,
        is_vip: true,
        device_tier: payload.device_tier,
        r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
        highestKeyVersion: this.meta.highest_seen_key_version,
        readbackOk,
        timestamp: Date.now(),
      });

      // Background 2-vault Telegram CloudStorage backup when inside Telegram Mini-App
      void this.syncTelegramTwoVaultRecoveryIfPossible().catch(() => {});

      return { highestKeyVersion: this.meta.highest_seen_key_version, readbackOk };
    } finally {
      if (!committed) {
        decodedUserKey?.fill(0);
        decodedUserPsk?.fill(0);
        derivedDevicePsk?.fill(0);
        for (const [, kb] of decodedAppKeys) {
          kb.fill(0);
        }
      }
    }
  }

  private async buildOptionalAccountBindingHeaders(
    deviceId: string
  ): Promise<Record<string, string>> {
    const hdrs: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Device-Id': deviceId,
    };
    if (this.isExplicitLogoutActive()) {
      return hdrs;
    }

    const tgInitData = String(getTelegramWebApp()?.initData || '').trim();
    let legacyWebTok = '';
    try {
      legacyWebTok = String(localStorage.getItem('tma_session_token') || '').trim();
    } catch (_e) {
      legacyWebTok = '';
    }
    if (legacyWebTok.startsWith('tp1s.')) {
      legacyWebTok = '';
    }

    // Ensure a valid non-br_ session (via /api/tma/auth/me + session exchange) BEFORE sending invite/club-card claims,
    // so an expired initData (>300s) never causes a silent br_ placeholder fallback.
    if (!this.hasValidNonBrSessionToken()) {
      if (legacyWebTok) {
        let webSessionValid = false;
        try {
          const meRes = await fetch('/api/tma/auth/me', {
            method: 'GET',
            headers: {
              Authorization: `Bearer ${legacyWebTok}`,
              'X-TMA-Session': legacyWebTok,
            },
          });
          if (meRes.ok) {
            webSessionValid = true;
          }
        } catch (_meErr) {
          // Network hiccup: still allow authenticateWebSession / X-TMA-Session fallback below
          webSessionValid = true;
        }
        if (webSessionValid) {
          await this.authenticateWebSession(legacyWebTok).catch(() => null);
          hdrs['X-TMA-Session'] = legacyWebTok;
        }
      }
      if (!this.hasValidNonBrSessionToken() && tgInitData) {
        await this.authenticateTmaSession(tgInitData).catch(() => null);
      }
    } else if (legacyWebTok) {
      hdrs['X-TMA-Session'] = legacyWebTok;
    }

    if (tgInitData) {
      hdrs['X-Telegram-Init-Data'] = tgInitData;
    }
    if (this.sessionToken) {
      hdrs['Authorization'] = `Bearer ${this.sessionToken}`;
      hdrs['X-Teleport-Session'] = this.sessionToken;
    }
    return hdrs;
  }

  private async rotateRevokedLocalDeviceIdentityForRepairing(): Promise<TeleportDeviceKeys> {
    this.deviceKeys = null;
    if (this.deviceEd25519PrivKey) {
      this.deviceEd25519PrivKey.fill(0);
      this.deviceEd25519PrivKey = null;
    }
    if (this.deviceX25519PrivKey) {
      this.deviceX25519PrivKey.fill(0);
      this.deviceX25519PrivKey = null;
    }
    this.deviceRegisteredOnServer = false;
    this.deviceHasRegMacOnServer = false;
    this.deviceRevoked = false;
    this.listDevicesCache = null;
    // Clear stale V1 session token bound to the revoked device_id so a fresh session is minted for the new identity
    this.setSessionToken('');
    try {
      localStorage.removeItem('tp_v1_session_token');
    } catch (_e) {}
    await secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_KEYS).catch(() => {});
    const freshDev = await this.ensureDeviceKeypair();
    if (!this.isExplicitLogoutActive()) {
      let legacyWebTok = '';
      try {
        legacyWebTok = String(localStorage.getItem('tma_session_token') || '').trim();
      } catch (_e) {
        legacyWebTok = '';
      }
      if (legacyWebTok && !legacyWebTok.startsWith('tp1s.')) {
        await this.authenticateWebSession(legacyWebTok, freshDev).catch(() => null);
      }
    }
    return freshDev;
  }

  public async redeemWelcomeInvite(params: {
    inviteId: string;
    code16: string;
    allowTofuReplace?: boolean;
  }): Promise<K3VipUnlockResult> {
    if (this.redeemMagicLinkInFlight) {
      return this.redeemMagicLinkInFlight;
    }
    const task = (async (): Promise<K3VipUnlockResult> => {
      await this.init();
      const inviteId = String(params.inviteId || '').trim();
      const normalizedCode = normalizeVipInviteCode16(params.code16);
      let dev = await this.ensureDeviceKeypair();
      const derived = await deriveWelcomeEnvelopeKeys(normalizedCode, inviteId);

      try {
        type WelcomeClaimResp = {
          ok?: boolean;
          error?: string;
          device_revoked?: boolean;
          claimed_by_this_device?: boolean;
          retry_after_ms?: number;
          envelope_b64u?: string;
          device_tier?: WelcomeDeviceTier;
          role?: 'vip';
          user_hash?: string;
          session_token?: string;
          attempts_remaining?: number;
        } | null;
        let claimRes: Response | null = null;
        let claimData: WelcomeClaimResp = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          const k2EncSig = this.signK2DeviceEncBind(dev);
          const claimHeaders = await this.buildOptionalAccountBindingHeaders(dev.device_id);
          claimRes = await fetch('/api/v1/welcome/claim', {
            method: 'POST',
            headers: claimHeaders,
            body: JSON.stringify({
              invite_id: inviteId,
              claim_token_b64u: derived.claimTokenB64u,
              device_id: dev.device_id,
              device_pubkey_b64u: dev.ed25519_pub_b64u,
              enc_pub_key: dev.x25519_pub_b64u,
              enc_key_sig_b64u: k2EncSig,
              platform: dev.platform,
              device_name: dev.device_name,
            }),
          });
          claimData = (await claimRes.json().catch(() => null)) as WelcomeClaimResp;
          const errUpper = String(claimData?.error || '').trim().toUpperCase();
          const isDeviceRevoked =
            claimRes.status === 403 &&
            errUpper !== 'USER_REVOKED' &&
            (Boolean(claimData?.device_revoked) || errUpper === 'DEVICE_REVOKED');
          const isDeviceConflict =
            claimRes.status === 409 && errUpper === 'DEVICE_ID_CONFLICT';
          if ((isDeviceRevoked || isDeviceConflict) && attempt === 0) {
            dev = await this.rotateRevokedLocalDeviceIdentityForRepairing();
            continue;
          }
          break;
        }

        if (!claimRes || !claimRes.ok || !claimData || !claimData.ok || !claimData.envelope_b64u) {
          const code = String(claimData?.error || `HTTP_${claimRes?.status || 0}`);
          const codeUpper = code.trim().toUpperCase();
          if (
            codeUpper === 'INVITE_ALREADY_USED' &&
            claimData?.claimed_by_this_device === true &&
            this.hasLiveAppKey()
          ) {
            this.clearPendingMagicLink();
            return {
              ok: true,
              alreadyActive: true,
              source: 'welcome',
              user_hash: this.meta.user_hash,
              device_id: dev.device_id,
              is_vip: true,
              r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
              highestKeyVersion: this.meta.highest_seen_key_version,
              message: 'Dein VIP-Zugang ist auf diesem Gerät bereits aktiv!',
            };
          }
          const retryMs =
            typeof claimData?.retry_after_ms === 'number' && claimData.retry_after_ms > 0
              ? claimData.retry_after_ms
              : undefined;
          return {
            ok: false,
            source: 'welcome',
            errorCode: code,
            retryAfterMs: retryMs,
            message: this.translateK3OnboardingError(code, claimData?.attempts_remaining, retryMs),
          };
        }

        const expectedTier: WelcomeDeviceTier =
          claimData.device_tier === 'trusted' ? 'trusted' : 'leaf';
        if (dev.platform === 'android_tv' && expectedTier === 'trusted') {
          throw new TeleportSecurityError(
            'LEAF_NO_USER_PSK',
            'Sicherheitsalarm: TV-Geräte (Leaf 0x01) dürfen niemals Trusted-Status oder user_psk annehmen.'
          );
        }
        const opened = await openWelcomeEnvelopeV1({
          envelopeB64u: claimData.envelope_b64u,
          code16: normalizedCode,
          inviteId,
          expectedDeviceTier: expectedTier,
          expectedRole: 'vip',
        });

        const applied = await this.applyWelcomeEnvelopePayloadV1({
          payload: opened,
          userHash: String(claimData.user_hash || ''),
          sessionToken: String(claimData.session_token || ''),
          source: 'welcome',
          allowTofuReplace: params.allowTofuReplace,
        });

        // Only send ACK after durable persistence + read-back verification succeeded (with 1x transient retry)
        let ackSent = false;
        if (applied.readbackOk) {
          const regMacB64u = await this.computeOptionalDeviceRegMacB64u(dev);
          const ackBodyStr = JSON.stringify({
            invite_id: inviteId,
            device_id: dev.device_id,
            claim_token_b64u: derived.claimTokenB64u,
            active_key_version: applied.highestKeyVersion,
            ...(regMacB64u ? { reg_mac_b64u: regMacB64u } : {}),
          });
          for (let ackAttempt = 0; ackAttempt < 2; ackAttempt++) {
            try {
              const ackHdrs: Record<string, string> = {
                'Content-Type': 'application/json',
                'X-Device-Id': dev.device_id,
                ...(claimData.session_token
                  ? {
                      Authorization: `Bearer ${claimData.session_token}`,
                      'X-Teleport-Session': claimData.session_token,
                    }
                  : {}),
                ...(this.buildPureBrowserDeviceAuthHeaders('POST', '/api/v1/welcome/ack', ackBodyStr) || {}),
              };
              const ackRes = await fetch('/api/v1/welcome/ack', {
                method: 'POST',
                headers: ackHdrs,
                body: ackBodyStr,
              });
              if (ackRes.ok) {
                ackSent = true;
                if (regMacB64u) {
                  this.deviceHasRegMacOnServer = true;
                }
                break;
              }
              if (ackRes.status >= 400 && ackRes.status < 500 && ackRes.status !== 429) {
                break;
              }
            } catch (_ackErr) {
              ackSent = false;
            }
            if (ackAttempt === 0) {
              await new Promise((r) => setTimeout(r, 350));
            }
          }
        }

        this.clearPendingMagicLink();
        return {
          ok: true,
          source: 'welcome',
          user_hash: this.meta.user_hash,
          device_id: dev.device_id,
          is_vip: true,
          device_tier: expectedTier,
          r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
          highestKeyVersion: applied.highestKeyVersion,
          ackSent,
          message: 'Willkommen! Dein VIP-Kino ist sofort startklar.',
        };
      } finally {
        derived.encKey.fill(0);
        derived.claimToken.fill(0);
        derived.claimTokenHash.fill(0);
      }
    })();

    this.redeemMagicLinkInFlight = task;
    try {
      return await task;
    } finally {
      if (this.redeemMagicLinkInFlight === task) {
        this.redeemMagicLinkInFlight = null;
      }
    }
  }

  public async redeemClubCard(params: {
    rawCard: string;
    allowTofuReplace?: boolean;
  }): Promise<K3VipUnlockResult> {
    if (this.redeemMagicLinkInFlight) {
      return this.redeemMagicLinkInFlight;
    }
    const task = (async (): Promise<K3VipUnlockResult> => {
      await this.init();
      let cleanInput = String(params.rawCard || '').trim();
      if (!cleanInput.startsWith('TPCARD1:') && !cleanInput.includes('#')) {
        cleanInput = `TPCARD1:${cleanInput}`;
      }
      const parsedCard = parseClubCardPayloadV1(cleanInput);
      let dev = await this.ensureDeviceKeypair();
      const derived =
        parsedCard.mode === 'secret256'
          ? await deriveClubCardKeysV1({
              cardId: parsedCard.cardId,
              mode: 'secret256',
              secret32: parsedCard.secret32!,
            })
          : await deriveClubCardKeysV1({
              cardId: parsedCard.cardId,
              mode: 'code16',
              code16: parsedCard.code16Normalized!,
            });

      try {
        type ClubCardClaimResp = {
          ok?: boolean;
          error?: string;
          device_revoked?: boolean;
          envelope_b64u?: string;
          device_tier?: WelcomeDeviceTier;
          user_hash?: string;
          session_token?: string;
          attempts_remaining?: number;
        } | null;
        let res: Response | null = null;
        let data: ClubCardClaimResp = null;

        for (let attempt = 0; attempt < 2; attempt++) {
          const k2EncSig = this.signK2DeviceEncBind(dev);
          const headers = await this.buildOptionalAccountBindingHeaders(dev.device_id);
          res = await fetch('/api/v1/club-card/claim', {
            method: 'POST',
            headers,
            body: JSON.stringify({
              card_id: parsedCard.cardId,
              claim_token_b64u: derived.claimTokenB64u,
              device_id: dev.device_id,
              device_pubkey_b64u: dev.ed25519_pub_b64u,
              enc_pub_key: dev.x25519_pub_b64u,
              enc_key_sig_b64u: k2EncSig,
              platform: dev.platform,
              device_name: dev.device_name,
            }),
          });
          data = (await res.json().catch(() => null)) as ClubCardClaimResp;
          const errUpper = String(data?.error || '').trim().toUpperCase();
          const isDeviceRevoked =
            res.status === 403 &&
            errUpper !== 'USER_REVOKED' &&
            (Boolean(data?.device_revoked) || errUpper === 'DEVICE_REVOKED');
          const isDeviceConflict =
            res.status === 409 && errUpper === 'DEVICE_ID_CONFLICT';
          if ((isDeviceRevoked || isDeviceConflict) && attempt === 0) {
            dev = await this.rotateRevokedLocalDeviceIdentityForRepairing();
            continue;
          }
          break;
        }

        if (!res || !res.ok || !data || !data.ok || !data.envelope_b64u) {
          const code = String(data?.error || `HTTP_${res?.status || 0}`);
          return {
            ok: false,
            source: 'club_card',
            errorCode: code,
            message: this.translateK3OnboardingError(code, data?.attempts_remaining),
          };
        }

        const expectedTier: WelcomeDeviceTier =
          data.device_tier === 'trusted' ? 'trusted' : 'leaf';
        if (dev.platform === 'android_tv' && expectedTier === 'trusted') {
          throw new TeleportSecurityError(
            'LEAF_NO_USER_PSK',
            'Sicherheitsalarm: TV-Geräte (Leaf 0x01) dürfen niemals Trusted-Status oder user_psk annehmen.'
          );
        }
        const opened = await openClubCardEnvelopeV1({
          envelopeB64u: data.envelope_b64u,
          card: parsedCard,
          expectedDeviceTier: expectedTier,
          expectedRole: 'vip',
        });

        const applied = await this.applyWelcomeEnvelopePayloadV1({
          payload: opened,
          userHash: String(data.user_hash || ''),
          sessionToken: String(data.session_token || ''),
          source: 'club_card',
          allowTofuReplace: params.allowTofuReplace,
        });

        this.clearPendingMagicLink();
        return {
          ok: true,
          source: 'club_card',
          user_hash: this.meta.user_hash,
          device_id: dev.device_id,
          is_vip: true,
          device_tier: expectedTier,
          r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
          highestKeyVersion: applied.highestKeyVersion,
          message: 'VIP-Clubkarte aktiviert! Dein Kino startet sofort.',
        };
      } finally {
        derived.encKey.fill(0);
        derived.claimToken.fill(0);
        derived.claimTokenHash.fill(0);
        parsedCard.secret32?.fill(0);
      }
    })();

    this.redeemMagicLinkInFlight = task;
    try {
      return await task;
    } finally {
      if (this.redeemMagicLinkInFlight === task) {
        this.redeemMagicLinkInFlight = null;
      }
    }
  }

  public async redeemGuestPass(rawToken: string): Promise<K3VipUnlockResult> {
    if (this.redeemMagicLinkInFlight) {
      return this.redeemMagicLinkInFlight;
    }
    const task = (async (): Promise<K3VipUnlockResult> => {
      await this.init();
      const cleaned = stripInvisibleKeyChars(rawToken).trim();
      const tokenMatch = cleaned.match(/\b(tpgp_[A-Za-z0-9_-]{16,128})\b/);
      const passToken = tokenMatch ? tokenMatch[1] : cleaned;
      if (!/^tpgp_[A-Za-z0-9_-]{16,128}$/.test(passToken)) {
        return {
          ok: false,
          source: 'guest_pass',
          errorCode: 'INVALID_GUEST_PASS_FORMAT',
          detectedKind: 'guest_pass',
          message: 'Ungültiger Gastpass-Code (muss mit tpgp_ beginnen).',
        };
      }
      let dev = await this.ensureDeviceKeypair();
      type GuestPassClaimResp = {
        ok?: boolean;
        error?: string;
        detail?: string;
        device_revoked?: boolean;
        pass_id?: string;
        session_token?: string;
        profile_id?: string;
        is_guest?: boolean;
        label?: string;
        expires_at?: number;
        wrapped_readonly_app_key_b64u?: string;
      } | null;
      let res: Response | null = null;
      let data: GuestPassClaimResp = null;

      for (let attempt = 0; attempt < 2; attempt++) {
        res = await fetch('/api/auth/guest-pass', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Device-Id': dev.device_id,
          },
          body: JSON.stringify({
            pass_token: passToken,
            device_id: dev.device_id,
          }),
        });
        data = (await res.json().catch(() => null)) as GuestPassClaimResp;
        const errUpper = String(data?.error || '').trim().toUpperCase();
        const isDeviceRevoked =
          res.status === 403 &&
          errUpper !== 'USER_REVOKED' &&
          errUpper !== 'GUEST_PASS_OWNER_REVOKED' &&
          (Boolean(data?.device_revoked) || errUpper === 'DEVICE_REVOKED');
        if (isDeviceRevoked && attempt === 0) {
          dev = await this.rotateRevokedLocalDeviceIdentityForRepairing();
          continue;
        }
        break;
      }

      if (!res || !res.ok || !data || !data.ok || !data.session_token) {
        const errCode = String(data?.error || `HTTP_${res?.status || 0}`);
        let msg = 'Gastpass konnte nicht eingelöst werden.';
        if (errCode === 'INVALID_OR_EXPIRED_GUEST_PASS') {
          msg = 'Dieser Gastpass ist abgelaufen, ungültig oder wurde widerrufen.';
        } else if (errCode === 'GUEST_PASS_BOUND_OTHER_DEVICE') {
          msg = 'Dieser Gastpass wurde bereits auf einem anderen Gerät aktiviert.';
        } else if (errCode === 'GUEST_PASS_OWNER_REVOKED') {
          msg = 'Der Besitzer dieses Gastpasses ist derzeit gesperrt.';
        } else if (errCode === 'DEVICE_REVOKED') {
          msg = 'Dieses Gerät wurde abgemeldet oder gesperrt.';
        } else if (errCode === 'RATE_LIMITED') {
          msg = 'Zu viele Versuche. Bitte warte kurz und versuche es erneut.';
        }
        return {
          ok: false,
          source: 'guest_pass',
          errorCode: errCode,
          detectedKind: 'guest_pass',
          message: msg,
        };
      }

      const decodedKeys: Array<[number, Uint8Array]> = [];
      let rejectedAllZeroKey = false;
      const pushValidatedGuestKey = (kv: number, kb: Uint8Array): void => {
        if (kb.byteLength === 32 && !isAllZeroBytes(kb)) {
          decodedKeys.push([kv, kb]);
        } else {
          if (kb.byteLength === 32) rejectedAllZeroKey = true;
          kb.fill(0);
        }
      };
      const rawWrapped = String(data.wrapped_readonly_app_key_b64u || '').trim();
      if (rawWrapped) {
        // 1. Try direct 32-byte Live-App-Key in Base64URL
        try {
          const rawBytes = base64UrlToBytes(rawWrapped);
          if (rawBytes.byteLength === 32) {
            pushValidatedGuestKey(1, rawBytes);
          } else if (rawBytes.byteLength > 2) {
            // 2. Try UTF-8 JSON bundle encoded as Base64URL
            const asText = new TextDecoder().decode(rawBytes).trim();
            if (asText.startsWith('{') && asText.endsWith('}')) {
              const parsed = JSON.parse(asText) as Record<string, unknown>;
              const singleKey = String(
                parsed.app_key_b64u || parsed.live_app_key_b64u || parsed.key_b64u || ''
              ).trim();
              const singleKv = Math.max(1, Number(parsed.key_version || parsed.kv || 1));
              if (singleKey) {
                pushValidatedGuestKey(singleKv, base64UrlToBytes(singleKey));
              }
              const keyMapObj = (parsed.app_keys || parsed.live_app_keys) as
                | Record<string, string>
                | undefined;
              if (keyMapObj && typeof keyMapObj === 'object') {
                for (const [kStr, vStr] of Object.entries(keyMapObj)) {
                  const kv = Number(kStr);
                  if (!Number.isInteger(kv) || kv < 1 || typeof vStr !== 'string') continue;
                  pushValidatedGuestKey(kv, base64UrlToBytes(vStr.trim()));
                }
              }
            }
          }
        } catch (_decErr) {
          // 3. Try raw JSON text directly
          if (rawWrapped.startsWith('{') && rawWrapped.endsWith('}')) {
            try {
              const parsed = JSON.parse(rawWrapped) as Record<string, unknown>;
              const singleKey = String(
                parsed.app_key_b64u || parsed.live_app_key_b64u || parsed.key_b64u || ''
              ).trim();
              const singleKv = Math.max(1, Number(parsed.key_version || parsed.kv || 1));
              if (singleKey) {
                pushValidatedGuestKey(singleKv, base64UrlToBytes(singleKey));
              }
            } catch (_jsonErr) {}
          }
        }
      }

      if (rejectedAllZeroKey && decodedKeys.length === 0) {
        return {
          ok: false,
          source: 'guest_pass',
          errorCode: 'INVALID_GUEST_PASS_KEY',
          detectedKind: 'guest_pass',
          message: 'Gastpass enthält keinen gültigen Katalog-Schlüssel.',
        };
      }

      await this.resetKeysForAccountSwitch('');

      const prevSuppress = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      try {
        for (const [kv, kb] of decodedKeys) {
          const prev = this.liveAppKeys.get(kv);
          if (prev && prev !== kb) prev.fill(0);
          this.liveAppKeys.set(kv, kb);
          if (kv > this.meta.highest_seen_key_version) {
            this.meta.highest_seen_key_version = kv;
          }
        }
        if (decodedKeys.length > 0) {
          this.liveAppKeyMutationEpoch++;
        }
        this.meta.device_tier = 'leaf';
        this.setSessionToken(String(data.session_token));
        this.deviceRegisteredOnServer = true;
        this.deviceRevoked = false;
        this.clearExplicitLogoutState();
        await this.persistToHardwareStorage();
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppress;
      }

      const hasKeyNow = this.hasLiveAppKey();
      this.broadcastKeyringSyncMessage('keyring_updated');
      if (hasKeyNow) {
        this.emitLiveAppKeyAvailable('guest_pass');
      }
      emitKeyringWindowEvent('tp:v1-vip-unlocked', {
        source: 'guest_pass',
        is_guest: true,
        is_vip: false,
        pass_id: String(data.pass_id || ''),
        label: String(data.label || ''),
        expires_at: Number(data.expires_at || 0),
        device_tier: 'leaf',
        highestKeyVersion: this.meta.highest_seen_key_version,
        hasLiveAppKey: hasKeyNow,
        timestamp: Date.now(),
      });

      this.clearPendingMagicLink();
      const labelText = data.label ? ` (${String(data.label)})` : '';
      return {
        ok: true,
        source: 'guest_pass',
        device_id: dev.device_id,
        is_vip: false,
        hasLiveAppKey: hasKeyNow,
        device_tier: 'leaf',
        detectedKind: 'guest_pass',
        highestKeyVersion: this.meta.highest_seen_key_version,
        message: `Gastpass${labelText} aktiviert — Katalog & Telegram-Versand sind bereit!`,
      };
    })();

    this.redeemMagicLinkInFlight = task;
    try {
      return await task;
    } finally {
      if (this.redeemMagicLinkInFlight === task) {
        this.redeemMagicLinkInFlight = null;
      }
    }
  }

  public async redeemPendingMagicLink(opts?: {
    allowTofuReplace?: boolean;
  }): Promise<K3VipUnlockResult> {
    const pending = this.pendingMagicLink || this.peekPendingMagicLinkFromLocation();
    if (!pending) {
      return {
        ok: false,
        source: 'welcome',
        errorCode: 'NO_PENDING_MAGIC_LINK',
        message: 'Kein aktiver Einladungslink gefunden.',
      };
    }
    if (pending.kind === 'referral') {
      return this.claimReferralInvite({
        inviteId: pending.id,
        secretB64u: pending.secretOrCode,
        allowTofuReplace: opts?.allowTofuReplace,
      });
    }
    if (pending.kind === 'guest_pass') {
      return this.redeemGuestPass(pending.secretOrCode);
    }
    if (pending.kind === 'club_card') {
      return this.redeemClubCard({
        rawCard: `TPCARD1:${pending.id}.${pending.secretOrCode}`,
        allowTofuReplace: opts?.allowTofuReplace,
      });
    }
    return this.redeemWelcomeInvite({
      inviteId: pending.id,
      code16: pending.secretOrCode,
      allowTofuReplace: opts?.allowTofuReplace,
    });
  }

  public detectKeyImportFormat(rawInput: string): ClassifiedKeyImportInput {
    return classifyKeyImportInput(rawInput);
  }

  public parseKeyImportFileBytes(
    rawBytes: Uint8Array
  ): { text: string; detected: ClassifiedKeyImportInput } | null {
    return extractKeyImportTextFromFileBytes(rawBytes);
  }

  /**
   * Unified smart key & invite importer:
   * - Accepts full magic links (`https://...#inv=...` / `#card=...`, even inside chat text)
   * - Accepts `<inviteId>.<XXXX-XXXX-XXXX-XXXX>` or `TPCARD1:...`
   * - Accepts bare 16-char Crockford Base32 code if a pending invite ID is present
   * - Accepts `TPKEY1:...` or `#tp_invite=TPKEY1:...` bundles (tolerating line wraps & chat text)
   * - Accepts raw 256-bit Live-App-Keys (43 Base64URL, 44 Base64, 64 Hex, optional `vN:` prefix)
   * - Accepts encrypted `TPR1-...` Recovery Backups (prompts for passphrase when missing)
   */
  public async redeemAccessCodeSmart(
    rawInput: string,
    opts?: {
      allowTofuReplace?: boolean;
      inviteIdHint?: string;
      passphrase?: string;
      keyVersion?: number;
    }
  ): Promise<K3VipUnlockResult> {
    const clean = String(rawInput || '').trim();
    if (!clean) {
      return {
        ok: false,
        source: 'welcome',
        errorCode: 'EMPTY_CODE',
        detectedKind: 'empty',
        message: 'Bitte füge einen Schlüssel, Einladungslink oder Zugangscode ein.',
      };
    }

    const classified = classifyKeyImportInput(clean);

    // 1. Encrypted Recovery Backup (`TPR1-...`)
    if (classified.kind === 'recovery_code') {
      const passphrase = String(opts?.passphrase || '');
      if (!passphrase.trim()) {
        return {
          ok: false,
          source: 'recovery_code',
          errorCode: 'PASSPHRASE_REQUIRED',
          requiresPassphrase: true,
          detectedKind: 'recovery_code',
          message: 'Backup-Code (TPR1) erkannt — bitte gib jetzt das Backup-Passwort ein.',
        };
      }
      const payload = await this.importEncryptedRecoveryCode(classified.normalizedValue, passphrase);
      const hasKeyNow = this.hasLiveAppKey();
      if (hasKeyNow && !this.meta.is_vip) {
        this.meta.is_vip = true;
        await this.persistToHardwareStorage().catch(() => {});
      }
      const importedCount =
        payload?.live_app_keys && typeof payload.live_app_keys === 'object'
          ? Object.keys(payload.live_app_keys).length
          : 0;
      return {
        ok: true,
        source: 'recovery_code',
        user_hash: this.meta.user_hash,
        is_vip: this.isVipUser() || hasKeyNow,
        hasLiveAppKey: hasKeyNow,
        detectedKind: 'recovery_code',
        highestKeyVersion: this.meta.highest_seen_key_version,
        message: hasKeyNow
          ? `Backup importiert (${importedCount} Schlüssel, v${Number(payload.highest_seen_key_version || 1)}) — Bibliothek wird geladen!`
          : 'Backup importiert (enthält noch keinen Film-Schlüssel).',
      };
    }

    // 1b. TV / 2nd-Device Pairing Link (`#c=...&p=...`)
    if (classified.kind === 'pairing_link') {
      return {
        ok: false,
        source: 'welcome',
        errorCode: 'PAIRING_LINK_WRONG_TAB',
        detectedKind: 'pairing_link',
        message:
          'Das ist ein TV-Kopplungslink. Öffne auf deinem bereits eingerichteten Hauptgerät „Keyring → TV freigeben“ und füge den Link dort ein.',
      };
    }

    // 2. Raw 256-bit Live-App-Key (Base64URL / Base64 / Hex / optional `vN:`)
    if (classified.kind === 'live_app_key') {
      const targetVersion =
        opts?.keyVersion !== undefined && opts?.keyVersion !== null
          ? Number(opts.keyVersion)
          : classified.keyVersionHint;
      const imported = await this.importManualLiveAppKey(classified.normalizedValue, targetVersion);
      if (!this.meta.is_vip) {
        this.meta.is_vip = true;
        await this.persistToHardwareStorage().catch(() => {});
      }
      return {
        ok: true,
        source: 'manual_key',
        user_hash: this.meta.user_hash,
        is_vip: true,
        hasLiveAppKey: true,
        detectedKind: 'live_app_key',
        importedKeyVersion: imported.keyVersion,
        highestKeyVersion: imported.highestKeyVersion,
        message: `Film-Schlüssel (v${imported.keyVersion}) lokal gespeichert — Bibliothek wird geladen!`,
      };
    }

    // 3b. Referral / Bürgschafts-Einladung (`#ref=ref_<hex>.<secretB64u>`)
    if (classified.kind === 'referral_link') {
      const dotPos = classified.normalizedValue.indexOf('.');
      const inviteId = dotPos > 0 ? classified.normalizedValue.slice(0, dotPos) : '';
      const secretB64u = dotPos > 0 ? classified.normalizedValue.slice(dotPos + 1) : '';
      return this.claimReferralInvite({
        inviteId,
        secretB64u,
        allowTofuReplace: opts?.allowTofuReplace,
      });
    }

    // 3. `TPKEY1:` bundle / `#tp_invite=TPKEY1:...`
    if (classified.kind === 'tpkey1') {
      const legacy = await this.importInviteBundleTpKey1(classified.normalizedValue, {
        autoBootstrap: true,
      });
      if (legacy.ok) {
        if (legacy.hasLiveAppKey) {
          this.meta.is_vip = true;
          await this.persistToHardwareStorage().catch(() => {});
        }
        return {
          ok: true,
          source: 'legacy_tpkey1',
          user_hash: this.meta.user_hash,
          is_vip: legacy.hasLiveAppKey || this.isVipUser(),
          hasLiveAppKey: legacy.hasLiveAppKey,
          bootstrapped: legacy.bootstrapped,
          detectedKind: 'tpkey1',
          highestKeyVersion: this.meta.highest_seen_key_version,
          message: legacy.hasLiveAppKey
            ? 'Film-Schlüssel aktiv — Bibliothek wird geladen!'
            : legacy.message || 'Gerät angemeldet — warte auf Freigabe im Setup Studio.',
        };
      }
      return {
        ok: false,
        source: 'legacy_tpkey1',
        errorCode: legacy.errorCode || 'LEGACY_IMPORT_FAILED',
        hasLiveAppKey: false,
        bootstrapped: false,
        detectedKind: 'tpkey1',
        message: legacy.message || 'Sicherheits-Code konnte nicht aktiviert werden.',
      };
    }

    // 3b. Guest Pass (`#gp=tpgp_...` or `tpgp_...`)
    if (classified.kind === 'guest_pass') {
      const res = await this.redeemGuestPass(classified.normalizedValue);
      return {
        ...res,
        hasLiveAppKey: res.hasLiveAppKey ?? this.hasLiveAppKey(),
        detectedKind: 'guest_pass',
      };
    }

    // 4. VIP Club Card (`#card=...` / `TPCARD1:...` / `cc_...`)
    if (classified.kind === 'club_card') {
      const res = await this.redeemClubCard({
        rawCard: classified.normalizedValue,
        allowTofuReplace: opts?.allowTofuReplace,
      });
      return {
        ...res,
        hasLiveAppKey: res.ok ? true : this.hasLiveAppKey(),
        detectedKind: 'club_card',
      };
    }

    // 5. Welcome Invite Link / `<inviteId>.<code16>`
    if (classified.kind === 'welcome_link' && classified.inviteId && classified.code16) {
      const res = await this.redeemWelcomeInvite({
        inviteId: classified.inviteId,
        code16: classified.code16,
        allowTofuReplace: opts?.allowTofuReplace,
      });
      return {
        ...res,
        hasLiveAppKey: res.ok ? true : this.hasLiveAppKey(),
        detectedKind: 'welcome_link',
      };
    }

    // 6. Bare 16-char Crockford Base32 code paired with hint / pending magic link
    const candidateInviteId = String(
      opts?.inviteIdHint || (this.pendingMagicLink?.kind === 'welcome' ? this.pendingMagicLink.id : '')
    ).trim();
    if (candidateInviteId) {
      try {
        const normalized = normalizeVipInviteCode16(clean);
        const res = await this.redeemWelcomeInvite({
          inviteId: candidateInviteId,
          code16: normalized,
          allowTofuReplace: opts?.allowTofuReplace,
        });
        return {
          ...res,
          hasLiveAppKey: res.ok ? true : this.hasLiveAppKey(),
          detectedKind: 'access_code_16',
        };
      } catch {
        return {
          ok: false,
          source: 'welcome',
          errorCode: 'INVALID_CODE_FORMAT',
          detectedKind: 'unknown',
          message: 'Bitte prüfe deinen 16-stelligen Zugangscode (Format XXXX-XXXX-XXXX-XXXX).',
        };
      }
    }

    if (classified.kind === 'access_code_16') {
      return {
        ok: false,
        source: 'welcome',
        errorCode: 'MISSING_INVITE_ID',
        detectedKind: 'access_code_16',
        message:
          'Zu diesem 16-stelligen Code fehlt die Einladungs-ID. Bitte füge den vollständigen Einladungslink ein.',
      };
    }

    return {
      ok: false,
      source: 'welcome',
      errorCode: 'UNRECOGNIZED_KEY_FORMAT',
      detectedKind: 'unknown',
      message:
        classified.warningLabel ||
        'Format nicht erkannt. Unterstützt: ★ VIP-Einladungslink, Zugangscode, Clubkarte, Live-App-Key oder TPR1-Backup.',
    };
  }

  private translateK3OnboardingError(
    code: string,
    attemptsRemaining?: number,
    retryAfterMs?: number
  ): string {
    const c = String(code || '').trim().toUpperCase();
    if (c === 'INVITE_NOT_FOUND' || c === 'CLUB_CARD_NOT_FOUND') {
      return 'Dieser Zugang wurde nicht gefunden. Bitte fordere einen neuen Einladungslink an.';
    }
    if (c === 'INVITE_EXPIRED') {
      return 'Dieser Einladungslink ist leider abgelaufen. Bitte bitte um einen neuen Link.';
    }
    if (c === 'INVITE_ALREADY_USED' || c === 'INVITE_ALREADY_CLAIMED' || c === 'INVITE_COMPLETED') {
      return 'Dieser Einladungslink wurde bereits auf einem Gerät eingelöst. Falls du dieses Gerät neu einrichtest, bitte um einen frischen Link oder einen 6-stelligen Live-Code.';
    }
    if (c === 'INVITE_IN_USE' || c === 'INVITE_LOCKED_BY_OTHER_DEVICE') {
      const waitSec =
        typeof retryAfterMs === 'number' && retryAfterMs > 0
          ? Math.min(90, Math.max(5, Math.ceil(retryAfterMs / 1000)))
          : 90;
      return `Dieser Link wird gerade kurz auf einem anderen Gerät aktiviert (Sperre max. ${waitSec} s). Bitte warte kurz und versuche es gleich noch einmal.`;
    }
    if (c === 'INVITE_BURNED' || c === 'INVITE_REVOKED' || c === 'CLUB_CARD_REVOKED') {
      return 'Dieser Zugang wurde deaktiviert, gesperrt oder nach zu vielen Fehlversuchen verbrannt.';
    }
    if (c === 'CLUB_CARD_EXPIRED') {
      return 'Diese Clubkarte ist leider abgelaufen. Bitte fordere eine neue Karte beim Gastgeber an.';
    }
    if (c === 'CLUB_CARD_MAX_CLAIMS_REACHED') {
      return 'Diese Clubkarte hat ihre maximale Anzahl an Einlösungen erreicht.';
    }
    if (c === 'CLUB_CARD_REBIND_FORBIDDEN_MULTI_CLAIM') {
      return 'Diese Mehrfach-Clubkarte kann nicht automatisch an ein Telegram-Konto gebunden werden. Bitte bitte den Gastgeber um eine persönliche Einladung oder eine fest gebundene Karte.';
    }
    if (c === 'TELEGRAM_AUTH_REQUIRED') {
      return 'Für diese Einladung ist zuerst eine Anmeldung über Telegram erforderlich. Öffne sie bitte direkt über die Telegram Mini-App oder melde dich mit Telegram an.';
    }
    if (c === 'SPONSOR_REVOKED_OR_FROZEN') {
      return 'Die Person, die dich eingeladen hat, ist derzeit gesperrt oder ihr Einladerecht ist pausiert.';
    }
    if (c === 'CANNOT_CLAIM_OWN_REFERRAL') {
      return 'Du kannst deine eigene Freundes-Einladung nicht selbst einlösen.';
    }
    if (c === 'REFERRAL_EXPIRED') {
      return 'Diese Freundes-Einladung ist abgelaufen. Bitte frage nach einem neuen Link.';
    }
    if (c === 'REFERRAL_REVOKED') {
      return 'Diese Freundes-Einladung wurde widerrufen oder nach zu vielen Fehlversuchen gesperrt.';
    }
    if (c === 'REFERRAL_NOT_AVAILABLE') {
      return 'Diese Freundes-Einladung wurde bereits eingelöst oder ist nicht mehr verfügbar.';
    }
    if (c === 'TARGET_ACCOUNT_ALREADY_INITIALIZED') {
      return 'Dieses Telegram-Konto ist bereits eingerichtet. Bitte kopple dieses Gerät stattdessen von deinem Hauptgerät aus.';
    }
    if (c === 'INVITE_STRICT_TARGET_MISMATCH') {
      return 'Diese Einladung ist fest für ein anderes Konto reserviert und kann hier nicht eingelöst werden.';
    }
    if (c === 'INVALID_CLAIM_TOKEN') {
      return typeof attemptsRemaining === 'number'
        ? `Der Zugangscode stimmt nicht (noch ${attemptsRemaining} Versuche).`
        : 'Der Zugangscode stimmt leider nicht. Bitte prüfe alle Zeichen.';
    }
    if (c === 'DEVICE_ID_CONFLICT') {
      return 'Diese Geräte-ID gehört bereits zu einem anderen Konto. Bitte versuche es einfach noch einmal — TelePort erstellt dann automatisch eine frische Geräte-ID.';
    }
    if (c === 'MAX_ACTIVE_DEVICES_REACHED') {
      return 'Maximale Geräteanzahl (4 Geräte) für dieses Konto erreicht. Bitte entferne zuerst ein altes Gerät unter „Meine Geräte“.';
    }
    if (c === 'TICKET_ALREADY_CONSUMED' || c === 'TICKET_EXPIRED') {
      return 'Dieser Verbindungscode ist abgelaufen oder bereits abgeschlossen. Bitte fordere einfach einen neuen Code an.';
    }
    if (c === 'DEVICE_REVOKED' || c === 'USER_REVOKED' || c === 'USER_REVOKED_OR_INACTIVE') {
      return 'Dieses Gerät oder Konto ist derzeit gesperrt. Bitte melde dich beim Gastgeber.';
    }
    if (c === 'TRUSTED_INVITE_REQUIRES_LIVE_PAIRING') {
      return 'Dein Konto ist bereits eingerichtet. Bitte kopple dieses Gerät stattdessen mit dem 6-stelligen Live-Code von deinem Hauptgerät, damit dein bestehender Schlüssel erhalten bleibt.';
    }
    if (c === 'RATE_LIMITED') {
      return 'Zu viele Versuche in kurzer Zeit. Bitte warte kurz und probiere es gleich noch einmal.';
    }
    return 'Aktivierung momentan nicht möglich. Bitte prüfe deine Internetverbindung und versuche es erneut.';
  }

  // --- Zero-Knowledge Referral & Bürgschafts-System ---

  public async listMyReferrals(): Promise<{
    ok: boolean;
    error?: string;
    can_invite?: boolean;
    block_reason?: string;
    trust_depth?: number;
    max_trust_depth?: number;
    vouch_quota?: number;
    used_count?: number;
    remaining_quota?: number;
    vouch_frozen?: boolean;
    invited_by_user_hash?: string;
    invites?: Array<{
      invite_id: string;
      key_version: number;
      label_hint: string;
      claimed_by_user_hash: string;
      status: string;
      expires_at_ms: number;
      created_at_ms: number;
    }>;
  }> {
    await this.init();
    const hdrs: Record<string, string> = {};
    if (this.sessionToken) {
      hdrs.Authorization = `Bearer ${this.sessionToken}`;
      hdrs['X-Teleport-Session'] = this.sessionToken;
    }
    if (this.deviceKeys?.device_id) {
      hdrs['X-Device-Id'] = this.deviceKeys.device_id;
    }
    const devAuth = this.buildPureBrowserDeviceAuthHeaders('GET', '/api/v1/referrals', '');
    if (devAuth) Object.assign(hdrs, devAuth);
    const res = await fetch('/api/v1/referrals', { method: 'GET', headers: hdrs });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
    }
    return data;
  }

  public async createReferralInvite(opts?: {
    labelHint?: string;
    expiresInDays?: number;
  }): Promise<{
    ok: boolean;
    error?: string;
    invite_id?: string;
    url?: string;
    expires_at_ms?: number;
    remaining_quota?: number;
    key_version?: number;
    label_hint?: string;
  }> {
    await this.init();
    const highestKv = Math.max(
      this.meta.highest_seen_key_version || 0,
      ...Array.from(this.liveAppKeys.keys())
    );
    const appKey = highestKv >= 1 ? this.liveAppKeys.get(highestKv) : undefined;
    if (!appKey || appKey.byteLength !== 32 || isAllZeroBytes(appKey)) {
      return { ok: false, error: 'NO_LIVE_APP_KEY' };
    }
    const idBytes = randomBytes(8);
    let inviteId = 'ref_';
    for (let i = 0; i < idBytes.length; i++) {
      inviteId += idBytes[i].toString(16).padStart(2, '0');
    }
    const secret32 = randomBytes(32);
    const secretB64u = bytesToBase64Url(secret32);
    let claimTokenBytes: Uint8Array | null = null;
    let claimTokenHashBytes: Uint8Array | null = null;
    let envKey: Uint8Array | null = null;
    try {
      claimTokenBytes = await sha256Bytes(utf8ToBytes(`TP_REF_CLAIM_TOKEN_V1:${inviteId}:${secretB64u}`));
      claimTokenHashBytes = await sha256Bytes(claimTokenBytes);
      const claimHashB64u = bytesToBase64Url(claimTokenHashBytes);
      envKey = await hkdfSha256(
        secret32,
        new Uint8Array(32),
        utf8ToBytes(`TP_REF_ENV_V1:${inviteId}`),
        32
      );
      const envelopePayload = {
        schema: 1,
        key_version: highestKv,
        app_key_b64u: bytesToBase64Url(appKey),
        admin_ed25519_pubkey: String(this.meta.pinned_admin_ed25519_pubkey || ''),
      };
      const envelopeB64u = await encryptGcmJson(
        envKey,
        envelopePayload,
        `TP_REF_AAD_V1:${inviteId}`
      );
      const bodyStr = JSON.stringify({
        invite_id: inviteId,
        claim_token_hash_b64u: claimHashB64u,
        envelope_b64u: envelopeB64u,
        key_version: highestKv,
        label_hint: String(opts?.labelHint || '').trim().slice(0, 40),
        expires_in_days: Math.min(14, Math.max(1, Math.floor(Number(opts?.expiresInDays || 7)))),
      });
      const hdrs: Record<string, string> = { 'Content-Type': 'application/json' };
      if (this.sessionToken) {
        hdrs.Authorization = `Bearer ${this.sessionToken}`;
        hdrs['X-Teleport-Session'] = this.sessionToken;
      }
      if (this.deviceKeys?.device_id) {
        hdrs['X-Device-Id'] = this.deviceKeys.device_id;
      }
      const devAuth = this.buildPureBrowserDeviceAuthHeaders(
        'POST',
        '/api/v1/referrals/create',
        bodyStr
      );
      if (devAuth) Object.assign(hdrs, devAuth);
      const res = await fetch('/api/v1/referrals/create', {
        method: 'POST',
        headers: hdrs,
        body: bodyStr,
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data || !data.ok) {
        return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
      }
      const origin =
        typeof window !== 'undefined' && window.location?.origin
          ? window.location.origin.replace(/\/+$/, '')
          : '';
      return {
        ok: true,
        invite_id: String(data.invite_id || inviteId),
        url: `${origin}/#ref=${inviteId}.${secretB64u}`,
        expires_at_ms: Number(data.expires_at_ms || 0),
        remaining_quota: Number(data.remaining_quota ?? 0),
        key_version: highestKv,
        label_hint: String(data.label_hint || ''),
      };
    } finally {
      idBytes.fill(0);
      secret32.fill(0);
      claimTokenBytes?.fill(0);
      claimTokenHashBytes?.fill(0);
      envKey?.fill(0);
    }
  }

  public async revokeReferralInvite(inviteId: string): Promise<{ ok: boolean; error?: string }> {
    await this.init();
    const cleanId = String(inviteId || '').trim();
    if (!/^ref_[0-9a-f]{12,24}$/.test(cleanId)) {
      return { ok: false, error: 'INVALID_INVITE_ID' };
    }
    const bodyStr = JSON.stringify({ invite_id: cleanId });
    const hdrs: Record<string, string> = { 'Content-Type': 'application/json' };
    if (this.sessionToken) {
      hdrs.Authorization = `Bearer ${this.sessionToken}`;
      hdrs['X-Teleport-Session'] = this.sessionToken;
    }
    if (this.deviceKeys?.device_id) {
      hdrs['X-Device-Id'] = this.deviceKeys.device_id;
    }
    const devAuth = this.buildPureBrowserDeviceAuthHeaders(
      'POST',
      '/api/v1/referrals/revoke',
      bodyStr
    );
    if (devAuth) Object.assign(hdrs, devAuth);
    const res = await fetch('/api/v1/referrals/revoke', {
      method: 'POST',
      headers: hdrs,
      body: bodyStr,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || !data.ok) {
      return { ok: false, error: String(data?.error || `HTTP_${res.status}`) };
    }
    return { ok: true };
  }

  public async claimReferralInvite(params: {
    inviteId: string;
    secretB64u: string;
    allowTofuReplace?: boolean;
  }): Promise<K3VipUnlockResult> {
    await this.init();
    const inviteId = String(params.inviteId || '').trim();
    const secretB64u = String(params.secretB64u || '').trim();
    if (!/^ref_[0-9a-f]{12,24}$/.test(inviteId) || !/^[A-Za-z0-9_-]{43}$/.test(secretB64u)) {
      return {
        ok: false,
        source: 'referral',
        errorCode: 'INVALID_REFERRAL_PARAMS',
        message: 'Dieser Einladungslink ist unvollständig oder ungültig.',
      };
    }
    const secret32 = base64UrlToBytes(secretB64u);
    if (secret32.byteLength !== 32 || isAllZeroBytes(secret32)) {
      secret32.fill(0);
      return {
        ok: false,
        source: 'referral',
        errorCode: 'INVALID_REFERRAL_PARAMS',
        message: 'Dieser Einladungslink ist ungültig.',
      };
    }
    let claimTokenBytes: Uint8Array | null = null;
    let envKey: Uint8Array | null = null;
    let appKeyBytes: Uint8Array | null = null;
    try {
      const dev = await this.ensureDeviceKeypair();
      claimTokenBytes = await sha256Bytes(
        utf8ToBytes(`TP_REF_CLAIM_TOKEN_V1:${inviteId}:${secretB64u}`)
      );
      const claimTokenB64u = bytesToBase64Url(claimTokenBytes);
      const headers = await this.buildOptionalAccountBindingHeaders(dev.device_id);
      const res = await fetch('/api/v1/referrals/claim', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          invite_id: inviteId,
          claim_token_b64u: claimTokenB64u,
          device_id: dev.device_id,
          device_pubkey_b64u: dev.ed25519_pub_b64u,
          enc_pub_key: dev.x25519_pub_b64u,
          enc_key_sig_b64u: dev.enc_key_sig_b64u,
          platform: dev.platform,
          device_name: dev.device_name,
        }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        error?: string;
        attempts_remaining?: number;
        user_hash?: string;
        key_version?: number;
        envelope_b64u?: string;
        session_token?: string;
      } | null;
      if (!res.ok || !data || !data.ok || !data.envelope_b64u) {
        const code = String(data?.error || `HTTP_${res.status}`);
        return {
          ok: false,
          source: 'referral',
          errorCode: code,
          message: this.translateK3OnboardingError(code, data?.attempts_remaining),
        };
      }

      envKey = await hkdfSha256(
        secret32,
        new Uint8Array(32),
        utf8ToBytes(`TP_REF_ENV_V1:${inviteId}`),
        32
      );
      const payload = await decryptGcmJson<{
        schema?: number;
        key_version?: number;
        app_key_b64u?: string;
        admin_ed25519_pubkey?: string;
      }>(envKey, data.envelope_b64u, `TP_REF_AAD_V1:${inviteId}`);

      const kv = Number(payload?.key_version || data.key_version || 1);
      const appKeyB64u = String(payload?.app_key_b64u || '').trim();
      if (!payload || payload.schema !== 1 || !Number.isSafeInteger(kv) || kv < 1 || !appKeyB64u) {
        throw new Error('Einladungspaket konnte nicht geprüft werden.');
      }
      appKeyBytes = base64UrlToBytes(appKeyB64u);
      if (appKeyBytes.byteLength !== 32 || isAllZeroBytes(appKeyBytes)) {
        throw new Error('Ungültige Schlüssellänge in der Einladung.');
      }

      const incomingAdminPub = payload.admin_ed25519_pubkey
        ? this.normalizeEd25519PubKeyB64u(payload.admin_ed25519_pubkey)
        : '';
      if (incomingAdminPub) {
        const currentPinned = this.meta.pinned_admin_ed25519_pubkey
          ? this.normalizeEd25519PubKeyB64u(this.meta.pinned_admin_ed25519_pubkey)
          : '';
        if (currentPinned && currentPinned !== incomingAdminPub) {
          if (params.allowTofuReplace) {
            this.meta.pinned_admin_ed25519_pubkey = incomingAdminPub;
            this.lastTofuMismatch = null;
          } else {
            const [pinnedSas3, incomingSas3] = await Promise.all([
              deriveVisualSas3(base64UrlToBytes(currentPinned)),
              deriveVisualSas3(base64UrlToBytes(incomingAdminPub)),
            ]);
            const pinnedFp = formatAdminPubKeyShortFingerprint(currentPinned);
            const incomingFp = formatAdminPubKeyShortFingerprint(incomingAdminPub);
            throw new TofuViolationError(
              'Der Sicherheits-Schlüssel dieses Servers hat sich geändert. Bitte vergleiche die 3 Symbole und bestätige die Erneuerung.',
              'TOFU_ADMIN_KEY_MISMATCH',
              {
                reason: 'TOFU_ADMIN_KEY_MISMATCH',
                pinnedFingerprint: pinnedFp,
                incomingFingerprint: incomingFp,
                pinnedAdminPubKeyB64u: currentPinned,
                incomingAdminPubKeyB64u: incomingAdminPub,
                pinnedSas3,
                incomingSas3,
                source: 'invite',
              }
            );
          }
        } else if (!currentPinned) {
          this.meta.pinned_admin_ed25519_pubkey = incomingAdminPub;
          this.lastTofuMismatch = null;
        }
      }

      const targetUh = String(data.user_hash || '').trim();
      const prevSuppress = this.suppressLiveAppKeyEmit;
      this.suppressLiveAppKeyEmit = true;
      let committed = false;
      try {
        if (targetUh && this.meta.user_hash && this.meta.user_hash !== targetUh) {
          await this.resetKeysForAccountSwitch(targetUh);
        } else if (targetUh) {
          this.meta.user_hash = targetUh;
        }
        this.meta.role = 'member';
        this.meta.is_vip = true;
        this.meta.device_tier = 'leaf';
        if (this.userPsk) {
          this.userPsk.fill(0);
          this.userPsk = null;
        }
        if (this.devicePsk) {
          this.devicePsk.fill(0);
          this.devicePsk = null;
        }
        await Promise.all([
          secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
          secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
        ]).catch(() => {});
        const prevKey = this.liveAppKeys.get(kv);
        if (prevKey && prevKey !== appKeyBytes) prevKey.fill(0);
        this.liveAppKeys.set(kv, appKeyBytes);
        if (kv > this.meta.highest_seen_key_version) {
          this.meta.highest_seen_key_version = kv;
        }
        this.liveAppKeyMutationEpoch++;
        if (data.session_token) {
          this.setSessionToken(String(data.session_token));
        }
        this.deviceRegisteredOnServer = true;
        this.deviceRevoked = false;
        this.listDevicesCache = null;
        this.clearExplicitLogoutState();
        this.clearPendingInviteBootstrap();
        this.clearPendingInviteToken();
        await this.persistToHardwareStorage();
        committed = true;
      } finally {
        this.suppressLiveAppKeyEmit = prevSuppress;
        if (!committed && appKeyBytes) {
          appKeyBytes.fill(0);
        }
      }
      const readbackOk = await this.verifyKeyringPersistedReadback(kv);
      this.broadcastKeyringSyncMessage('keyring_updated');
      this.emitLiveAppKeyAvailable('referral');
      emitKeyringWindowEvent('tp:v1-vip-unlocked', {
        source: 'referral',
        user_hash: this.meta.user_hash,
        is_vip: true,
        device_tier: 'leaf',
        r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
        highestKeyVersion: this.meta.highest_seen_key_version,
        readbackOk,
        timestamp: Date.now(),
      });
      this.clearPendingMagicLink();
      return {
        ok: true,
        source: 'referral',
        user_hash: this.meta.user_hash,
        device_id: dev.device_id,
        is_vip: true,
        device_tier: 'leaf',
        hasLiveAppKey: true,
        highestKeyVersion: this.meta.highest_seen_key_version,
        message: 'Willkommen! Dein eigener Zugang wurde über die Freundes-Einladung aktiviert.',
      };
    } finally {
      secret32.fill(0);
      claimTokenBytes?.fill(0);
      envKey?.fill(0);
    }
  }

  // --- Weg B: Live Pairing (6 Ziffern + 3 Symbole + sanftes Auto-Polling) ---

  public getActiveLivePairingTicket(): LivePairingTicketState | null {
    return this.activeLivePairingTicket ? { ...this.activeLivePairingTicket } : null;
  }

  public async openLivePairingTicket(opts?: {
    deviceTier?: WelcomeDeviceTier;
  }): Promise<LivePairingTicketState> {
    await this.init();
    let dev = await this.ensureDeviceKeypair();
    type LivePairingOpenResp = {
      ok?: boolean;
      error?: string;
      device_revoked?: boolean;
      ticket_code?: string;
      device_id?: string;
      sas3_fingerprint?: string;
      device_tier?: WelcomeDeviceTier;
      expires_at_ms?: number;
      ttl_seconds?: number;
    } | null;
    let data: LivePairingOpenResp = null;
    let lastStatus = 0;

    for (let attempt = 0; attempt < 2; attempt++) {
      const k2EncSig = this.signK2DeviceEncBind(dev);
      const deviceTier: WelcomeDeviceTier =
        dev.platform === 'android_tv'
          ? 'leaf'
          : opts?.deviceTier || 'trusted';
      const openHeaders = await this.buildOptionalAccountBindingHeaders(dev.device_id);
      if (this.sessionToken) {
        openHeaders['Authorization'] = `Bearer ${this.sessionToken}`;
      }
      const res = await fetch('/api/v1/live-pairing/open', {
        method: 'POST',
        headers: openHeaders,
        body: JSON.stringify({
          device_id: dev.device_id,
          device_pubkey_b64u: dev.ed25519_pub_b64u,
          enc_pub_key: dev.x25519_pub_b64u,
          enc_key_sig_b64u: k2EncSig,
          device_name: dev.device_name,
          platform: dev.platform,
          device_tier: deviceTier,
        }),
      });
      lastStatus = res.status;
      data = (await res.json().catch(() => null)) as LivePairingOpenResp;

      const errUpper = String(data?.error || '').trim().toUpperCase();
      const isRevokedErr =
        res.status === 403 &&
        (Boolean(data?.device_revoked) || errUpper === 'DEVICE_REVOKED');
      const isConflictErr =
        res.status === 409 && errUpper === 'DEVICE_ID_CONFLICT';
      if ((isRevokedErr || isConflictErr) && attempt === 0) {
        // Previously removed or cross-account browser retains a conflicting/banned device_id in IndexedDB:
        // cleanly rotate the local device identity once and retry live-pairing.
        dev = await this.rotateRevokedLocalDeviceIdentityForRepairing();
        continue;
      }

      if (!res.ok || !data || !data.ok || !data.ticket_code) {
        throw new Error(
          this.translateK3OnboardingError(String(data?.error || `HTTP_${lastStatus}`))
        );
      }
      break;
    }

    if (!data || !data.ok || !data.ticket_code) {
      throw new Error(
        this.translateK3OnboardingError(String(data?.error || `HTTP_${lastStatus}`))
      );
    }

    const ticketCodeStr = String(data.ticket_code).trim();
    // Always compute SAS3 fingerprint locally from our own Ed25519/X25519 public keys (matches Android MITM protection)
    const fpDigest = await sha256Bytes(
      utf8ToBytes(
        `TP_LIVE_PAIR_V1:${ticketCodeStr}:${dev.device_id}:${dev.ed25519_pub_b64u}:${dev.x25519_pub_b64u}`
      )
    );
    const fpStr = Array.from(fpDigest)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
      .slice(0, 32);
    const sas3 = await deriveVisualSas3(fpStr);
    const ticket: LivePairingTicketState = {
      ticket_code: ticketCodeStr,
      device_id: dev.device_id,
      sas3_fingerprint: fpStr,
      sas3,
      role: 'vip',
      device_tier:
        dev.platform === 'android_tv'
          ? 'leaf'
          : data.device_tier === 'trusted'
            ? 'trusted'
            : 'leaf',
      status: 'waiting',
      expires_at_ms: Number(data.expires_at_ms || Date.now() + 600_000),
      ttl_seconds: Number(data.ttl_seconds || 600),
    };
    this.activeLivePairingTicket = ticket;
    return ticket;
  }

  private async tryUnwrapLivePairingWelcomeEnvelope(
    wrappedB64u: string,
    ticketCode: string,
    deviceId: string
  ): Promise<WelcomeEnvelopePayloadV1 | null> {
    if (!wrappedB64u || !this.deviceX25519PrivKey || this.deviceX25519PrivKey.byteLength !== 32) {
      return null;
    }
    const raw = base64UrlToBytes(wrappedB64u);
    if (raw.byteLength < 1 + 32 + 16 + 12 + 16 + 16 || raw[0] !== ENVELOPE_VERSION_V2) {
      return null;
    }
    const ephPub = raw.slice(1, 33);
    const salt16 = raw.slice(33, 49);
    const nonce12 = raw.slice(49, 61);
    const kcommit16 = raw.slice(61, 77);
    const ctWithTag = raw.slice(77);

    let shared: Uint8Array | null = null;
    let derived: Uint8Array | null = null;
    let encKey: Uint8Array | null = null;
    let plainBytes: Uint8Array | null = null;
    let inflated: Uint8Array | null = null;
    try {
      assertCanonicalX25519PublicKey32(ephPub, 'live_pairing_eph_pub');
      shared = computeX25519SharedSecretStrict(this.deviceX25519PrivKey, ephPub);
      const info = `teleport:v1:live-welcome:${ticketCode}:${deviceId}`;
      derived = await hkdfSha256(shared, salt16, utf8ToBytes(info), 48);
      encKey = derived.slice(0, 32);
      const expectedKcommit = derived.slice(32, 48);
      if (!timingSafeEqualBytes(kcommit16, expectedKcommit)) {
        return null;
      }
      plainBytes = await decryptGcmV2Raw(encKey, nonce12, info, ctWithTag);
      let jsonStr: string;
      try {
        inflated = unpackBucketPaddedDeflate(plainBytes, BUCKET_SIZE_CATALOG, 64 * 1024);
        jsonStr = bytesToUtf8(inflated);
      } catch {
        jsonStr = bytesToUtf8(plainBytes);
      }
      const parsedRaw = JSON.parse(jsonStr) as unknown;
      return validateWelcomeEnvelopePayloadV1(parsedRaw);
    } catch {
      return null;
    } finally {
      shared?.fill(0);
      derived?.fill(0);
      encKey?.fill(0);
      plainBytes?.fill(0);
      inflated?.fill(0);
    }
  }

  private async sendLivePairingAckWithRetry(
    ticketCode: string,
    deviceId: string,
    sessionToken?: string
  ): Promise<boolean> {
    const cleanTicket = String(ticketCode || '').trim();
    const cleanDevId = String(deviceId || '').trim();
    if (!cleanTicket || !cleanDevId) return false;
    const dev = this.deviceKeys;
    const regMacB64u =
      dev && dev.device_id === cleanDevId ? await this.computeOptionalDeviceRegMacB64u(dev) : '';
    const bodyStr = JSON.stringify({
      ticket_code: cleanTicket,
      device_id: cleanDevId,
      active_key_version: Math.max(1, this.meta.highest_seen_key_version || 1),
      ...(regMacB64u ? { reg_mac_b64u: regMacB64u } : {}),
    });
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const devAuthHdrs = this.buildPureBrowserDeviceAuthHeaders(
          'POST',
          '/api/v1/live-pairing/ack',
          bodyStr
        );
        const hdrs: Record<string, string> = {
          'Content-Type': 'application/json',
          'X-Device-Id': cleanDevId,
          ...(sessionToken
            ? {
                Authorization: `Bearer ${sessionToken}`,
                'X-Teleport-Session': sessionToken,
              }
            : {}),
          ...(devAuthHdrs || {}),
        };
        const res = await fetch('/api/v1/live-pairing/ack', {
          method: 'POST',
          headers: hdrs,
          body: bodyStr,
        });
        if (res.ok) {
          if (regMacB64u) {
            this.deviceHasRegMacOnServer = true;
          }
          return true;
        }
        if (res.status >= 400 && res.status < 500 && res.status !== 429) return false;
      } catch (_ackErr) {
        // Retry once on transient network drop
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    return false;
  }

  public async confirmPendingLivePairingTofu(): Promise<K3VipUnlockResult> {
    const pending = this.pendingLivePairingTofuApproval;
    if (!pending) {
      return {
        ok: false,
        source: 'live_pairing',
        errorCode: 'NO_PENDING_TOFU',
        message: 'Keine ausstehende Geräte-Freigabe zur Bestätigung vorhanden.',
      };
    }
    this.pendingLivePairingTofuApproval = null;
    const applied = await this.applyWelcomeEnvelopePayloadV1({
      payload: pending.payload,
      userHash: pending.userHash,
      sessionToken: pending.sessionToken,
      source: 'live_pairing',
      allowTofuReplace: true,
    });
    const ackSent = applied.readbackOk
      ? await this.sendLivePairingAckWithRetry(
          pending.ticketCode,
          pending.deviceId,
          pending.sessionToken
        )
      : false;
    this.activeLivePairingTicket = null;
    return {
      ok: true,
      source: 'live_pairing',
      user_hash: this.meta.user_hash,
      device_id: pending.deviceId,
      is_vip: true,
      device_tier: pending.payload.device_tier,
      r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
      highestKeyVersion: applied.highestKeyVersion,
      ackSent,
      message: 'Gerät erfolgreich als VIP verbunden!',
    };
  }

  public async pollLivePairingTicketOnce(
    ticketCodeOverride?: string
  ): Promise<{
    status: 'waiting' | 'approved' | 'expired' | 'error';
    ticket?: LivePairingTicketState | null;
    unlockResult?: K3VipUnlockResult;
    errorCode?: string;
    tofuDetails?: TeleportSecurityErrorDetails;
    retryAfterMs?: number;
  }> {
    await this.init();
    const dev = await this.ensureDeviceKeypair();
    const ticketCode = String(
      ticketCodeOverride || this.activeLivePairingTicket?.ticket_code || ''
    ).trim();
    if (!ticketCode) {
      return { status: 'expired', errorCode: 'NO_ACTIVE_TICKET' };
    }

    const pollAuthHeaders = this.buildPureBrowserDeviceAuthHeaders(
      'GET',
      '/api/v1/live-pairing/poll'
    );
    const res = await fetch(
      `/api/v1/live-pairing/poll?ticket_code=${encodeURIComponent(ticketCode)}&device_id=${encodeURIComponent(dev.device_id)}`,
      {
        method: 'GET',
        headers: pollAuthHeaders || { 'X-Device-Id': dev.device_id },
        cache: 'no-store',
      }
    );

    if (res.status === 429) {
      return {
        status: 'waiting',
        ticket: this.activeLivePairingTicket,
        retryAfterMs: this.parseRetryAfterHeaderMs(res.headers.get('Retry-After')) || 8000,
      };
    }

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      status?: string;
      error?: string;
      device_revoked?: boolean;
      user_hash?: string;
      device_tier?: WelcomeDeviceTier;
      wrapped_welcome_b64u?: string;
      session_token?: string;
      expires_at_ms?: number;
    } | null;

    if (
      res.status === 403 &&
      (Boolean(data?.device_revoked) ||
        String(data?.error || '').trim().toUpperCase() === 'DEVICE_REVOKED')
    ) {
      this.stopLivePairingPoll();
      this.activeLivePairingTicket = null;
      await this.handleDeviceRevoked('/api/v1/live-pairing/poll');
      return { status: 'error', errorCode: 'DEVICE_REVOKED' };
    }

    if (res.status === 410 || data?.status === 'expired' || data?.status === 'completed') {
      if (this.activeLivePairingTicket) {
        this.activeLivePairingTicket.status = 'expired';
      }
      this.stopLivePairingPoll();
      return { status: 'expired', errorCode: String(data?.error || 'TICKET_EXPIRED') };
    }

    if (!res.ok || !data || !data.ok) {
      return {
        status: 'error',
        errorCode: String(data?.error || `HTTP_${res.status}`),
      };
    }

    if (data.status === 'waiting') {
      return { status: 'waiting', ticket: this.activeLivePairingTicket };
    }

    if (data.status === 'approved') {
      this.stopLivePairingPoll();
      const activeTicket = this.activeLivePairingTicket;
      if (activeTicket) {
        activeTicket.status = 'approved';
      }
      const userHash = String(data.user_hash || '');
      const sessionToken = String(data.session_token || '');
      const wrappedRaw = String(data.wrapped_welcome_b64u || '').trim();
      const unwrapped = wrappedRaw
        ? await this.tryUnwrapLivePairingWelcomeEnvelope(wrappedRaw, ticketCode, dev.device_id)
        : null;

      if (wrappedRaw && !unwrapped) {
        this.activeLivePairingTicket = null;
        return {
          status: 'error',
          errorCode: 'WELCOME_UNWRAP_FAILED',
        };
      }

      if (unwrapped) {
        if (
          dev.platform === 'android_tv' &&
          (unwrapped.device_tier === 'trusted' || Boolean(unwrapped.user_psk_b64u))
        ) {
          this.activeLivePairingTicket = null;
          return {
            status: 'error',
            errorCode: 'LEAF_NO_USER_PSK',
          };
        }
        if (activeTicket && unwrapped.device_tier !== activeTicket.device_tier) {
          this.activeLivePairingTicket = null;
          return {
            status: 'error',
            errorCode: 'DEVICE_TIER_MISMATCH',
          };
        }
        try {
          const applied = await this.applyWelcomeEnvelopePayloadV1({
            payload: unwrapped,
            userHash,
            sessionToken,
            source: 'live_pairing',
          });
          const ackSent = applied.readbackOk
            ? await this.sendLivePairingAckWithRetry(ticketCode, dev.device_id, sessionToken)
            : false;
          this.pendingLivePairingTofuApproval = null;
          this.activeLivePairingTicket = null;
          return {
            status: 'approved',
            unlockResult: {
              ok: true,
              source: 'live_pairing',
              user_hash: this.meta.user_hash,
              device_id: dev.device_id,
              is_vip: true,
              device_tier: unwrapped.device_tier,
              r2_snapshot_public_url: this.getR2SnapshotPublicUrl(),
              highestKeyVersion: applied.highestKeyVersion,
              ackSent,
              message: 'Gerät erfolgreich als VIP verbunden!',
            },
          };
        } catch (err) {
          if (err instanceof TofuViolationError) {
            this.pendingLivePairingTofuApproval = {
              ticketCode,
              payload: unwrapped,
              userHash,
              sessionToken,
              deviceId: dev.device_id,
            };
            return {
              status: 'error',
              errorCode: 'TOFU_ADMIN_KEY_MISMATCH',
              tofuDetails: err.details,
            };
          }
          if (err instanceof TeleportSecurityError) {
            this.activeLivePairingTicket = null;
            return {
              status: 'error',
              errorCode: err.code || 'WELCOME_APPLY_FAILED',
            };
          }
          return {
            status: 'error',
            errorCode: err instanceof Error ? err.message : 'WELCOME_APPLY_FAILED',
          };
        }
      }

      // Fallback when server returned no wrapped_welcome_b64u: fetch self envelopes via sessionToken
      if (dev.platform === 'android_tv' && data.device_tier === 'trusted') {
        this.activeLivePairingTicket = null;
        return {
          status: 'error',
          errorCode: 'LEAF_NO_USER_PSK',
        };
      }
      if (
        activeTicket &&
        (data.device_tier === 'leaf' || data.device_tier === 'trusted') &&
        data.device_tier !== activeTicket.device_tier
      ) {
        this.activeLivePairingTicket = null;
        return {
          status: 'error',
          errorCode: 'DEVICE_TIER_MISMATCH',
        };
      }
      if (userHash) {
        if (this.meta.user_hash && this.meta.user_hash !== userHash) {
          await this.resetKeysForAccountSwitch(userHash);
        } else {
          this.meta.user_hash = userHash;
        }
      }
      if (data.device_tier === 'leaf' || data.device_tier === 'trusted') {
        if (data.device_tier === 'leaf' && this.meta.device_tier === 'trusted') {
          if (this.userPsk) {
            this.userPsk.fill(0);
            this.userPsk = null;
          }
          if (this.devicePsk) {
            this.devicePsk.fill(0);
            this.devicePsk = null;
          }
          await Promise.all([
            secureStorageRemove(KEYRING_SECURE_KEYS.USER_PSK),
            secureStorageRemove(KEYRING_SECURE_KEYS.DEVICE_PSK),
          ]).catch(() => {});
        }
        this.meta.device_tier = data.device_tier;
      }
      if (sessionToken) this.setSessionToken(sessionToken);
      this.deviceRegisteredOnServer = true;
      this.deviceRevoked = false;
      this.listDevicesCache = null;
      this.clearExplicitLogoutState();
      await this.refreshSelfEnvelopes({ force: true }).catch(() => false);
      if (!this.hasLiveAppKey()) {
        this.activeLivePairingTicket = null;
        return {
          status: 'error',
          errorCode: 'WELCOME_UNWRAP_FAILED',
        };
      }
      this.meta.is_vip = true;
      await this.persistToHardwareStorage();
      this.broadcastKeyringSyncMessage('keyring_updated');
      emitKeyringWindowEvent('tp:v1-vip-unlocked', {
        source: 'live_pairing',
        user_hash: this.meta.user_hash,
        is_vip: true,
        highestKeyVersion: this.meta.highest_seen_key_version,
        timestamp: Date.now(),
      });
      this.activeLivePairingTicket = null;
      return {
        status: 'approved',
        unlockResult: {
          ok: true,
          source: 'live_pairing',
          user_hash: this.meta.user_hash,
          device_id: dev.device_id,
          is_vip: true,
          highestKeyVersion: this.meta.highest_seen_key_version,
          message: 'Gerät erfolgreich als VIP verbunden!',
        },
      };
    }

    return { status: 'waiting', ticket: this.activeLivePairingTicket };
  }

  /**
   * Gentle backoff auto-polling (3 s -> 5 s -> 8 s) that automatically pauses while
   * the browser tab is hidden (`document.visibilityState === 'hidden'`).
   */
  public startLivePairingAutoPoll(
    onUpdate?: (ev: {
      status: 'waiting' | 'approved' | 'expired' | 'error';
      ticket?: LivePairingTicketState | null;
      unlockResult?: K3VipUnlockResult;
      errorCode?: string;
      tofuDetails?: TeleportSecurityErrorDetails;
    }) => void
  ): void {
    this.stopLivePairingPoll();
    const gen = ++this.livePairingPollGeneration;
    let pollStep = 0;

    const isTerminalPollError = (code?: string): boolean => {
      const c = String(code || '').trim().toUpperCase();
      return (
        c === 'DEVICE_REVOKED' ||
        c === 'WELCOME_UNWRAP_FAILED' ||
        c === 'TOFU_ADMIN_KEY_MISMATCH' ||
        c === 'WELCOME_APPLY_FAILED' ||
        c === 'LEAF_NO_USER_PSK' ||
        c === 'DEVICE_TIER_MISMATCH'
      );
    };

    const getNextDelayMs = (overrideMs?: number): number => {
      if (overrideMs && overrideMs > 0) return overrideMs;
      if (pollStep < 4) return 3000;
      if (pollStep < 10) return 5000;
      return 8000;
    };

    const schedule = (delayMs: number) => {
      if (gen !== this.livePairingPollGeneration) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      this.livePairingPollTimer = setTimeout(async () => {
        if (gen !== this.livePairingPollGeneration) return;
        if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
          return;
        }
        pollStep++;
        try {
          const res = await this.pollLivePairingTicketOnce();
          if (gen !== this.livePairingPollGeneration) return;
          if (onUpdate) {
            try {
              onUpdate(res);
            } catch (_cbErr) {}
          }
          if (res.status === 'waiting') {
            schedule(getNextDelayMs(res.retryAfterMs));
          } else if (res.status === 'error' && !isTerminalPollError(res.errorCode)) {
            schedule(8000);
          }
        } catch (_err) {
          if (gen === this.livePairingPollGeneration) {
            schedule(8000);
          }
        }
      }, delayMs);
    };

    if (typeof document !== 'undefined') {
      const onVisibilityChange = () => {
        if (gen !== this.livePairingPollGeneration) return;
        if (document.visibilityState === 'visible') {
          if (this.livePairingPollTimer) {
            clearTimeout(this.livePairingPollTimer);
            this.livePairingPollTimer = null;
          }
          schedule(500);
        } else if (this.livePairingPollTimer) {
          clearTimeout(this.livePairingPollTimer);
          this.livePairingPollTimer = null;
        }
      };
      document.addEventListener('visibilitychange', onVisibilityChange);
      this.livePairingPollListenersCleanup = () => {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      };
    }

    schedule(3000);
  }

  public stopLivePairingPoll(): void {
    this.livePairingPollGeneration++;
    if (this.livePairingPollTimer) {
      clearTimeout(this.livePairingPollTimer);
      this.livePairingPollTimer = null;
    }
    if (this.livePairingPollListenersCleanup) {
      try {
        this.livePairingPollListenersCleanup();
      } catch (_e) {}
      this.livePairingPollListenersCleanup = null;
    }
  }

  // --- 2-Vault Telegram CloudStorage Self-Healing (`tp_rec_b` + `/api/v1/recovery/*`) ---

  private async getTelegramRecoveryPartBFromCloudStorage(): Promise<string | null> {
    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return null;
    return new Promise((resolve) => {
      try {
        tg.CloudStorage!.getItem(TP_TG_RECOVERY_PART_B_SLOT, (err, val) => {
          if (err || !val) resolve(null);
          else {
            const clean = String(val).trim();
            resolve(/^[A-Za-z0-9_-]{43}$/.test(clean) ? clean : null);
          }
        });
      } catch {
        resolve(null);
      }
    });
  }

  private async setTelegramRecoveryPartBInCloudStorage(partBB64u: string): Promise<boolean> {
    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return false;
    return new Promise((resolve) => {
      try {
        tg.CloudStorage!.setItem(TP_TG_RECOVERY_PART_B_SLOT, partBB64u, (err, stored) => {
          resolve(!err && stored !== false);
        });
      } catch {
        resolve(false);
      }
    });
  }

  private async removeTelegramRecoveryPartBFromCloudStorage(): Promise<void> {
    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return;
    await new Promise<void>((resolve) => {
      try {
        tg.CloudStorage!.removeItem(TP_TG_RECOVERY_PART_B_SLOT, () => resolve());
      } catch {
        resolve();
      }
    });
  }

  public async syncTelegramTwoVaultRecoveryIfPossible(): Promise<boolean> {
    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return false;
    if (!this.hasLiveAppKey() || !this.hasUserPrivateKey() || !this.meta.user_hash) return false;
    if (!this.meta.pinned_admin_ed25519_pubkey) return false;

    const split = splitRecoverySecret2of2();
    try {
      const appKeysObj: Record<string, string> = {};
      for (const [kv, kb] of this.liveAppKeys.entries()) {
        appKeysObj[String(kv)] = bytesToBase64Url(kb);
      }
      const activeVersion = Math.max(
        1,
        this.meta.highest_seen_key_version || Math.max(...Array.from(this.liveAppKeys.keys()))
      );
      const userKeyB64u = bytesToBase64Url(this.userPrivateKey!);
      const vaultPayload: RecoveryVaultPayloadV1 = {
        schema: 1,
        app_keys: appKeysObj,
        active_app_key_version: activeVersion,
        user_key_b64u: userKeyB64u,
        ...(this.userPsk && this.userPsk.byteLength === 32 && this.meta.device_tier !== 'leaf'
          ? { user_psk_b64u: bytesToBase64Url(this.userPsk) }
          : {}),
        admin_ed25519_pubkey: this.meta.pinned_admin_ed25519_pubkey,
        ...(this.meta.admin_escrow_x25519_pubkey
          ? { admin_escrow_x25519_pubkey: this.meta.admin_escrow_x25519_pubkey }
          : {}),
        created_at: Date.now(),
      };

      const sealed = await sealRecoveryVaultV1({
        recoverySecret32: split.secret,
        userHash: this.meta.user_hash,
        vaultVersion: 1,
        payload: vaultPayload,
      });

      let escrowEnvelopeB64u: string | undefined;
      if (this.meta.admin_escrow_x25519_pubkey) {
        try {
          const esc = await sealUserKeyEscrowV1({
            userKeyB64u,
            userHash: this.meta.user_hash,
            adminEscrowX25519PubB64u: this.meta.admin_escrow_x25519_pubkey,
            adminEd25519PubKeyB64u: this.meta.pinned_admin_ed25519_pubkey,
            keyVersion: 1,
          });
          escrowEnvelopeB64u = esc.envelopeB64u;
        } catch (_escErr) {
          // Optional escrow failure must never block 2-vault backup
        }
      }

      // Read previous partB so we can roll back CloudStorage if D1 /recovery/sync fails
      const prevPartBB64u = await this.getTelegramRecoveryPartBFromCloudStorage();
      const cloudSaved = await this.setTelegramRecoveryPartBInCloudStorage(split.partBB64u);
      if (!cloudSaved) return false;

      let syncOk = false;
      let syncStatus = 0;
      try {
        const syncRes = await this.fetchWithKeyringAuth('/api/v1/recovery/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            part_a_b64u: split.partAB64u,
            vault_envelope_b64u: sealed.envelopeB64u,
            ...(escrowEnvelopeB64u ? { escrow_user_key_b64u: escrowEnvelopeB64u } : {}),
          }),
        });
        syncStatus = Number(syncRes.status || 0);
        syncOk = syncRes.ok;
      } catch (_syncErr) {
        syncStatus = 0;
        syncOk = false;
      }
      if (!syncOk) {
        // Roll back tp_rec_b ONLY on definitive 4xx rejections (excluding 408 timeout)
        // where D1 is guaranteed not to have committed. Never roll back on ambiguous network/timeout/5xx errors.
        const isDefinitive4xxWithoutCommit =
          syncStatus >= 400 && syncStatus < 500 && syncStatus !== 408;
        if (isDefinitive4xxWithoutCommit) {
          if (prevPartBB64u) {
            await this.setTelegramRecoveryPartBInCloudStorage(prevPartBB64u).catch(() => {});
          } else {
            await this.removeTelegramRecoveryPartBFromCloudStorage().catch(() => {});
          }
        }
        return false;
      }
      return true;
    } finally {
      split.secret.fill(0);
      split.partA.fill(0);
      split.partB.fill(0);
    }
  }

  public async tryAutoHealFromTelegramTwoVault(force = false): Promise<K3VipUnlockResult | null> {
    await this.init();
    if (this.hasLiveAppKey()) return null;
    if (this.autoHealAttempted && !force) return null;
    if (this.isExplicitLogoutActive() || this.deviceRevoked) return null;

    const tg = getTelegramWebApp();
    if (!tg?.CloudStorage) return null;
    this.autoHealAttempted = true;

    const partBB64u = await this.getTelegramRecoveryPartBFromCloudStorage();
    if (!partBB64u) return null;

    const res = await this.fetchWithKeyringAuth('/api/v1/recovery/part-a', {
      method: 'GET',
      cache: 'no-store',
    }).catch(() => null);

    if (!res) return null;
    if (res.status === 403) {
      const errBody = (await res.json().catch(() => null)) as {
        error?: string;
        device_revoked?: boolean;
      } | null;
      if (
        errBody?.device_revoked ||
        String(errBody?.error || '').toUpperCase() === 'DEVICE_REVOKED'
      ) {
        await this.handleDeviceRevoked('/api/v1/recovery/part-a');
      }
      return null;
    }
    if (!res.ok) return null;

    const data = (await res.json().catch(() => null)) as {
      ok?: boolean;
      user_hash?: string;
      part_a_b64u?: string;
      vault_envelope_b64u?: string;
    } | null;

    if (!data || !data.ok || !data.user_hash || !data.part_a_b64u || !data.vault_envelope_b64u) {
      return null;
    }

    let partA: Uint8Array | null = null;
    let partB: Uint8Array | null = null;
    let secret32: Uint8Array | null = null;
    try {
      partA = base64UrlToBytes(data.part_a_b64u);
      partB = base64UrlToBytes(partBB64u);
      secret32 = combineRecoverySecret2of2(partA, partB);
      const opened = await openRecoveryVaultV1({
        envelopeB64u: data.vault_envelope_b64u,
        recoverySecret32: secret32,
        userHash: data.user_hash,
        vaultVersion: 1,
      });

      const dev = await this.ensureDeviceKeypair();
      const allowTrusted = dev.platform !== 'android_tv' && Boolean(opened.user_psk_b64u);
      const asWelcomePayload: WelcomeEnvelopePayloadV1 = {
        schema: 1,
        role: 'vip',
        device_tier: allowTrusted ? 'trusted' : 'leaf',
        app_keys: opened.app_keys,
        active_app_key_version: opened.active_app_key_version,
        user_key_b64u: opened.user_key_b64u,
        ...(allowTrusted && opened.user_psk_b64u ? { user_psk_b64u: opened.user_psk_b64u } : {}),
        admin_ed25519_pubkey: opened.admin_ed25519_pubkey,
        ...(opened.admin_escrow_x25519_pubkey
          ? { admin_escrow_x25519_pubkey: opened.admin_escrow_x25519_pubkey }
          : {}),
      };

      const applied = await this.applyWelcomeEnvelopePayloadV1({
        payload: asWelcomePayload,
        userHash: data.user_hash,
        source: 'recovery_2vault',
      });
      this.lastAutoHealedAt = Date.now();
      emitKeyringWindowEvent('tp:v1-recovery-auto-healed', {
        user_hash: data.user_hash,
        highestKeyVersion: applied.highestKeyVersion,
        message: 'Dein VIP-Kino wurde automatisch wiederhergestellt ✓',
        timestamp: this.lastAutoHealedAt,
      });
      return {
        ok: true,
        source: 'recovery_2vault',
        user_hash: data.user_hash,
        is_vip: true,
        highestKeyVersion: applied.highestKeyVersion,
        message: 'Dein VIP-Kino wurde automatisch wiederhergestellt ✓',
      };
    } catch (_healErr) {
      return null;
    } finally {
      partA?.fill(0);
      partB?.fill(0);
      secret32?.fill(0);
    }
  }

  public getLastAutoHealedAt(): number {
    return this.lastAutoHealedAt;
  }
}

export const TelePortKeyring = new TelePortClientKeyring();
export default TelePortKeyring;
