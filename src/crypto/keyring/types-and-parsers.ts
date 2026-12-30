import {
  base64UrlToBytes,
  bytesToBase64Url,
  decodeInviteBundleTpKey1,
} from '../teleport-crypto';
import {
  formatVipInviteCode16,
  normalizeVipInviteCode16,
  parseClubCardPayloadV1,
  stripInvisibleKeyChars,
  type VisualSas3Result,
  type WelcomeDeviceTier,
} from '../teleport-crypto-v2';

export function isAllZeroBytes(bytes: Uint8Array): boolean {
  let acc = 0;
  for (let i = 0; i < bytes.length; i++) {
    acc |= bytes[i];
  }
  return acc === 0;
}

export const KEYRING_SECURE_KEYS = {
  KEYRING: 'tp_keyring',
  USER_KEY: 'tp_user_key',
  DEVICE_KEYS: 'tp_device_keys',
  DEVICE_PSK: 'tp_device_psk',
  USER_PSK: 'tp_user_psk',
  PENDING_PAIR_PSK: 'tp_pending_pair_psk',
} as const;

export const KEYRING_META_KEY = 'tp_v1_meta';
export const KEYRING_SESSION_KEY = 'tp_v1_session';
export const VAULT_CLOUD_BACKUP_SLOT = 'tp_v1_encrypted_backup';
export const TP_TG_RECOVERY_PART_B_SLOT = 'tp_rec_b';
export const TP_TAB_SYNC_CHANNEL_NAME = 'teleport-keyring-sync-v1';
export const VAULT_IDB_NAME = 'teleport_v1_keyring_db';
export const KEYRING_IDB_STORE = 'kv';

export type DevicePlatform = 'web' | 'android_tv' | 'android_mobile';
export type UserRole = 'admin' | 'trusted' | 'member';

export interface TeleportDeviceKeys {
  device_id: string;
  platform: DevicePlatform;
  device_name: string;
  ed25519_pub_b64u: string;
  x25519_pub_b64u: string;
  enc_key_sig_b64u: string;
  created_at: number;
}

export interface TeleportKeyringMeta {
  db_epoch_id: string;
  highest_seen_key_version: number;
  user_key_version: number;
  pinned_admin_ed25519_pubkey: string;
  user_hash: string;
  migrated_from_user_hash?: string;
  role: UserRole;
  is_vip?: boolean;
  device_tier?: WelcomeDeviceTier;
  admin_escrow_x25519_pubkey?: string;
  r2_snapshot_public_url?: string;
  beacon_chat_id: string;
  api_id: number;
  api_hash: string;
  active_bot_username: string;
  origins: string[];
  updated_at: number;
}

export interface TeleportRecoveryPayload {
  schema: 'teleport-v1-recovery';
  exported_at: number;
  user_hash: string;
  highest_seen_key_version: number;
  user_key_version?: number;
  admin_ed25519_pubkey: string;
  live_app_keys: Record<string, string>;
  user_private_key_b64u: string;
  user_psk_b64u?: string;
  beacon_chat_id?: string;
  api_id?: number;
  api_hash?: string;
  origins?: string[];
}

export interface PairingLookupResult {
  ok: boolean;
  pairing_code: string;
  status: string;
  device_id: string;
  device_name: string;
  platform: DevicePlatform;
  device_pubkey_b64u: string;
  device_enc_pub_key: string;
  enc_key_sig_b64u: string;
  user_hash: string;
  current_key_version: number;
  sas_code: string;
  phone_enc_priv_b64u: string;
  phone_enc_pub_b64u: string;
  qr_fp_verified?: boolean;
  has_pair_psk?: boolean;
}

export interface PairingQrFragmentPayload {
  pairing_code: string;
  pair_psk_b64u?: string;
  device_id?: string;
  qr_fp_hex?: string;
}

export interface PairingStartState {
  pairing_code: string;
  qr_url: string;
  expires_at: number;
  ttl_seconds: number;
  device_id: string;
  status: 'pending' | 'sas_ready' | 'approved' | 'expired';
  sas_code?: string;
  byo_tg_api_transferred?: boolean;
}

export interface TeleportSecurityErrorDetails {
  reason?: 'TOFU_ADMIN_KEY_MISMATCH' | 'INVITE_ADMIN_KEY_OUTDATED' | 'TOFU_BEACON_MISMATCH' | string;
  pinnedFingerprint?: string;
  incomingFingerprint?: string;
  pinnedAdminPubKeyB64u?: string;
  incomingAdminPubKeyB64u?: string;
  pinnedSas3?: VisualSas3Result;
  incomingSas3?: VisualSas3Result;
  serverAdminPubKeyB64u?: string;
  serverFingerprint?: string;
  codeAdminPubKeyB64u?: string;
  codeFingerprint?: string;
  source?: 'server' | 'invite' | 'recovery' | string;
}

export interface PendingMagicLinkPayload {
  kind: 'welcome' | 'club_card' | 'guest_pass' | 'referral';
  id: string;
  secretOrCode: string;
  rawFragment: string;
  capturedAt: number;
}

export interface DisposableInAppBrowserInfo {
  isDisposableInApp: boolean;
  appName: string;
  isIos: boolean;
  isAndroid: boolean;
  guideText: string;
}

export interface LivePairingTicketState {
  ticket_code: string;
  device_id: string;
  sas3_fingerprint: string;
  sas3: VisualSas3Result;
  role: 'vip';
  device_tier: WelcomeDeviceTier;
  status: 'waiting' | 'approved' | 'expired' | 'completed';
  expires_at_ms: number;
  ttl_seconds: number;
}

export type KeyImportKind =
  | 'empty'
  | 'welcome_link'
  | 'club_card'
  | 'guest_pass'
  | 'referral_link'
  | 'tpkey1'
  | 'live_app_key'
  | 'recovery_code'
  | 'access_code_16'
  | 'pairing_link'
  | 'unknown';

export interface ClassifiedKeyImportInput {
  kind: KeyImportKind;
  label: string;
  warningLabel?: string;
  normalizedValue: string;
  requiresPassphrase: boolean;
  keyVersionHint?: number;
  inviteId?: string;
  code16?: string;
}

export interface K3VipUnlockResult {
  ok: boolean;
  source:
    | 'welcome'
    | 'club_card'
    | 'guest_pass'
    | 'referral'
    | 'live_pairing'
    | 'recovery_2vault'
    | 'legacy_tpkey1'
    | 'manual_key'
    | 'recovery_code';
  user_hash?: string;
  device_id?: string;
  is_vip?: boolean;
  hasLiveAppKey?: boolean;
  bootstrapped?: boolean;
  requiresPassphrase?: boolean;
  detectedKind?: KeyImportKind;
  importedKeyVersion?: number;
  device_tier?: WelcomeDeviceTier;
  r2_snapshot_public_url?: string | null;
  highestKeyVersion?: number;
  ackSent?: boolean;
  alreadyActive?: boolean;
  retryAfterMs?: number;
  message?: string;
  errorCode?: string;
}

export function formatVisualSas3Line(sas: VisualSas3Result | null | undefined): string {
  if (!sas || !Array.isArray(sas.symbols)) return '';
  return sas.symbols.map((s) => `${s.emoji} ${s.word}`).join(' · ');
}

export function detectDisposableInAppBrowser(
  userAgent?: string,
  opts?: { hasTelegramWebApp?: boolean; hasNativeBridge?: boolean }
): DisposableInAppBrowserInfo {
  const ua = String(
    userAgent !== undefined
      ? userAgent
      : typeof navigator !== 'undefined'
        ? navigator.userAgent || ''
        : ''
  );
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isAndroid = /Android/i.test(ua);

  const hasNativeBridge =
    opts?.hasNativeBridge !== undefined
      ? Boolean(opts.hasNativeBridge)
      : typeof window !== 'undefined' &&
        Boolean((window as unknown as { TelePortNative?: unknown }).TelePortNative);
  if (hasNativeBridge) {
    return { isDisposableInApp: false, appName: '', isIos, isAndroid, guideText: '' };
  }

  const hasTelegramWebApp =
    opts?.hasTelegramWebApp !== undefined
      ? Boolean(opts.hasTelegramWebApp)
      : typeof window !== 'undefined' &&
        Boolean(
          (
            window as unknown as {
              Telegram?: { WebApp?: { initData?: string; platform?: string } };
            }
          ).Telegram?.WebApp?.initData
        );
  if (hasTelegramWebApp || /\bTelegram\b/i.test(ua)) {
    return { isDisposableInApp: false, appName: '', isIos, isAndroid, guideText: '' };
  }

  let appName = '';
  if (/WhatsApp/i.test(ua)) {
    appName = 'WhatsApp';
  } else if (/Instagram/i.test(ua)) {
    appName = 'Instagram';
  } else if (/FBAN|FBAV|FB_IAB|FBIOS|FB4A|Messenger/i.test(ua)) {
    appName = 'Facebook';
  } else if (
    /\b(GSA\/|Outlook-iOS|Outlook-Android|SamsungEmail|Mail\/|Thunderbird|YahooMail|BlueMail|SparkMail|ProtonMail|GMXMail|WebDeMail)\b/i.test(
      ua
    ) ||
    (/Line\//i.test(ua) || /Snapchat/i.test(ua) || /TikTok|BytedanceWebview/i.test(ua))
  ) {
    appName = /Outlook|Mail|GSA/i.test(ua) ? 'Mail' : 'In-App-Browser';
  }

  if (!appName) {
    return { isDisposableInApp: false, appName: '', isIos, isAndroid, guideText: '' };
  }

  const guideText = isIos
    ? 'Tippe unten oder oben auf das Safari-Symbol (bzw. ⋮) und wähle „In Safari öffnen“, damit dein VIP-Zugang dauerhaft gespeichert bleibt.'
    : 'Tippe oben auf ⋮ und wähle „In Chrome / Safari öffnen“, damit dein VIP-Zugang dauerhaft gespeichert bleibt.';

  return {
    isDisposableInApp: true,
    appName,
    isIos,
    isAndroid,
    guideText,
  };
}

export function parseMagicLinkFragment(rawHash: string): PendingMagicLinkPayload | null {
  let clean = stripInvisibleKeyChars(rawHash).trim();
  if (!clean) return null;
  const hashPos = clean.indexOf('#');
  if (hashPos >= 0) {
    clean = clean.slice(hashPos + 1).trim();
  }
  if (!clean) return null;
  // Stop at trailing chat text after whitespace/newlines while keeping single-fragment params intact
  const firstToken = clean.split(/[\r\n]+/)[0]?.trim() || '';
  clean = firstToken;

  const parsePair = (rawVal: string, kind: 'welcome' | 'club_card'): PendingMagicLinkPayload | null => {
    let val = String(rawVal || '').trim();
    if (!val) return null;
    if (kind === 'club_card' && /^TPCARD1:/i.test(val)) {
      val = val.slice('TPCARD1:'.length);
    }
    const dotIdx = val.indexOf('.');
    if (dotIdx <= 0 || dotIdx >= val.length - 1) return null;
    const id = val.slice(0, dotIdx).trim();
    let secretOrCode = val.slice(dotIdx + 1).trim();
    if (!/^[a-zA-Z0-9_-]{1,64}$/.test(id) || !secretOrCode) return null;
    if (kind === 'welcome') {
      if (!/^[a-zA-Z0-9_-]{8,32}$/.test(id)) return null;
      // Strip trailing non-code chat text after whitespace (e.g. "...ABCD-EFGH-2345-6789 Viel Spaß!")
      const codePrefixMatch = secretOrCode.match(/^([A-Za-z0-9\u2010-\u2015\u2212-]{16,24})(?:\s|$)/);
      if (codePrefixMatch) {
        secretOrCode = codePrefixMatch[1];
      }
      try {
        const normalizedCode = normalizeVipInviteCode16(secretOrCode);
        return {
          kind: 'welcome',
          id,
          secretOrCode: normalizedCode,
          rawFragment: `#inv=${id}.${formatVipInviteCode16(normalizedCode)}`,
          capturedAt: Date.now(),
        };
      } catch {
        return null;
      }
    }
    secretOrCode = secretOrCode.split(/[\s&]/)[0] || secretOrCode;
    try {
      const parsedCard = parseClubCardPayloadV1(`TPCARD1:${id}.${secretOrCode}`);
      if (parsedCard.secret32) parsedCard.secret32.fill(0);
      return {
        kind: 'club_card',
        id: parsedCard.cardId,
        secretOrCode,
        rawFragment: `#card=${parsedCard.cardId}.${secretOrCode}`,
        capturedAt: Date.now(),
      };
    } catch {
      return null;
    }
  };

  const parseGuestPassToken = (rawVal: string): PendingMagicLinkPayload | null => {
    const token = String(rawVal || '').trim().split(/[\s&]/)[0] || '';
    if (!/^tpgp_[A-Za-z0-9_-]{16,128}$/.test(token)) return null;
    return {
      kind: 'guest_pass',
      id: token.slice(0, 16),
      secretOrCode: token,
      rawFragment: `#gp=${token}`,
      capturedAt: Date.now(),
    };
  };

  const parseReferralToken = (rawVal: string): PendingMagicLinkPayload | null => {
    const token = String(rawVal || '').trim().split(/[\s&]/)[0] || '';
    const dotIdx = token.indexOf('.');
    if (dotIdx <= 0 || dotIdx >= token.length - 1) return null;
    const inviteId = token.slice(0, dotIdx).trim();
    const secretB64u = token.slice(dotIdx + 1).trim();
    if (!/^ref_[0-9a-f]{12,24}$/.test(inviteId)) return null;
    if (!/^[A-Za-z0-9_-]{43}$/.test(secretB64u)) return null;
    return {
      kind: 'referral',
      id: inviteId,
      secretOrCode: secretB64u,
      rawFragment: `#ref=${inviteId}.${secretB64u}`,
      capturedAt: Date.now(),
    };
  };

  if (/^ref=/i.test(clean)) {
    const params = new URLSearchParams(clean.split(/\s+/)[0] || clean);
    const val = String(params.get('ref') || '').trim();
    return parseReferralToken(val);
  }
  if (/^gp=/i.test(clean)) {
    const params = new URLSearchParams(clean.split(/\s+/)[0] || clean);
    const val = String(params.get('gp') || '').trim();
    return parseGuestPassToken(val);
  }
  if (/^inv=/i.test(clean)) {
    const params = new URLSearchParams(clean.split(/\s+/)[0] || clean);
    const val = String(params.get('inv') || '').trim();
    if (/^TPCARD1:/i.test(val)) return parsePair(val, 'club_card');
    return parsePair(val, 'welcome');
  }
  if (/^card=/i.test(clean)) {
    const params = new URLSearchParams(clean.split(/\s+/)[0] || clean);
    const val = String(params.get('card') || '').trim();
    return parsePair(val, 'club_card');
  }
  if (/(?:^|[&#?])(?:inv|card|gp|ref)=/i.test(clean)) {
    const tokenMatch = clean.match(/(?:inv|card|gp|ref)=[^\s]+/i);
    const params = new URLSearchParams(tokenMatch ? tokenMatch[0] : clean);
    const refVal = String(params.get('ref') || '').trim();
    if (refVal) return parseReferralToken(refVal);
    const gpVal = String(params.get('gp') || '').trim();
    if (gpVal) return parseGuestPassToken(gpVal);
    const invVal = String(params.get('inv') || '').trim();
    if (invVal) {
      if (/^TPCARD1:/i.test(invVal)) return parsePair(invVal, 'club_card');
      return parsePair(invVal, 'welcome');
    }
    const cardVal = String(params.get('card') || '').trim();
    if (cardVal) return parsePair(cardVal, 'club_card');
  }
  return null;
}

/**
 * Parses a raw 256-bit Live-App-Key from Base64URL (43 chars), standard Base64 (43-44 chars),
 * or Hex (64 chars, optional `0x` prefix), tolerating line breaks/spaces and optional `vN:` / `KEY=` labels.
 * Returns normalized canonical Base64URL or Hex string (caller zeroes decoded bytes if needed).
 */
export function parseManualLiveAppKeyCandidate(rawInput: string): {
  bytes: Uint8Array;
  normalizedB64u: string;
  keyVersionHint?: number;
} | null {
  let text = stripInvisibleKeyChars(rawInput).trim();
  if (!text || text.length > 512) return null;

  let keyVersionHint: number | undefined;
  // Strip common optional label / shell .env prefixes (e.g. "export TELEPORT_LIVE_APP_KEY=...", "LIVE_APP_KEY=...", "v2:...")
  text = text
    .replace(/^export\s+/i, '')
    .replace(/^(?:(?:TELEPORT|TP)_)?(?:LIVE_APP_KEY|APP_KEY|FILM_KEY|CATALOG_KEY|KEY)\s*[:=]\s*/i, '')
    .trim()
    .replace(/\s*[;,]+$/, '')
    .trim()
    .replace(/^["'`]+|["'`]+$/g, '')
    .trim();
  const verMatch = text.match(/^v([1-9]\d{0,4})\s*[:=]\s*(.+)$/i);
  if (verMatch) {
    const parsedVer = Number(verMatch[1]);
    if (Number.isSafeInteger(parsedVer) && parsedVer >= 1) {
      keyVersionHint = parsedVer;
      text = verMatch[2].trim();
    }
  }
  // Remove any inner quotes (e.g. v2:"..."), trailing punctuation, and internal whitespace/newlines
  text = text.replace(/\s*[;,]+$/, '').trim().replace(/^["'`]+|["'`]+$/g, '').replace(/\s+/g, '');
  if (!text) return null;

  // 1. Hex (64 hex chars, optional 0x prefix or colons/hyphens between byte groups)
  const hexCandidate = text.replace(/^0x/i, '').replace(/[:-]/g, '');
  if (/^[0-9a-fA-F]{64}$/.test(hexCandidate)) {
    const decoded = new Uint8Array(32);
    for (let i = 0; i < 32; i++) {
      decoded[i] = parseInt(hexCandidate.slice(i * 2, i * 2 + 2), 16);
    }
    if (isAllZeroBytes(decoded)) {
      decoded.fill(0);
      return null;
    }
    return {
      bytes: decoded,
      normalizedB64u: bytesToBase64Url(decoded),
      keyVersionHint,
    };
  }

  // 2. Base64URL or Standard Base64 (43 chars + optional '=' padding)
  if (/^[A-Za-z0-9+/_-]{43}=?$/.test(text)) {
    const b64uNoPad = text.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
    if (b64uNoPad.length !== 43) return null;
    try {
      const decoded = base64UrlToBytes(b64uNoPad);
      if (decoded.byteLength !== 32 || bytesToBase64Url(decoded) !== b64uNoPad || isAllZeroBytes(decoded)) {
        decoded.fill(0);
        return null;
      }
      return {
        bytes: decoded,
        normalizedB64u: b64uNoPad,
        keyVersionHint,
      };
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Extracts a contiguous or line-wrapped `TPR1-...` payload without swallowing trailing
 * chat prose lines (e.g. `"Passwort: ..."` or `"Viel Spaß!"`).
 */
export function extractWrappedTpr1Payload(rawInput: string): string | null {
  const clean = stripInvisibleKeyChars(rawInput).trim();
  const prefixMatch = clean.match(/TPR1-/i);
  if (!prefixMatch || prefixMatch.index === undefined) return null;
  const afterPrefix = clean.slice(prefixMatch.index + prefixMatch[0].length);
  const directMatch = afterPrefix.match(/^([A-Za-z0-9_-]+={0,2})/);
  if (!directMatch || !directMatch[1]) return null;

  const lines = afterPrefix.split(/\r?\n/);
  let payload = directMatch[1];
  if (lines.length > 1) {
    const firstLineRest = lines[0].slice(directMatch[1].length).trim();
    if (!firstLineRest) {
      const chunks = [directMatch[1]];
      for (let i = 1; i < lines.length; i++) {
        const ln = lines[i].trim();
        if (!ln) continue;
        if (/^[A-Za-z0-9_-]+={0,2}$/.test(ln)) {
          chunks.push(ln);
          if (ln.endsWith('=')) break;
        } else {
          break;
        }
      }
      payload = chunks.join('');
    }
  }
  return payload.length >= 40 && /^[A-Za-z0-9_-]+={0,2}$/.test(payload) ? payload : null;
}

/**
 * Classifies any pasted or typed TelePort key/invite/backup string so both UI and keyring
 * can provide instant format feedback and route every format through one simple flow.
 */
export function classifyKeyImportInput(rawInput: string): ClassifiedKeyImportInput {
  const clean = stripInvisibleKeyChars(rawInput).trim();
  if (!clean) {
    return {
      kind: 'empty',
      label: '',
      normalizedValue: '',
      requiresPassphrase: false,
    };
  }

  // 0. Pasted structured JSON object (e.g. admin-ops.ts output or exported key JSON) — unwrap before regex matchers
  if (clean.startsWith('{') && clean.endsWith('}')) {
    const jsonExtracted = extractStructuredKeyFromJsonText(clean);
    if (jsonExtracted) {
      return jsonExtracted;
    }
  }

  // 1. Encrypted Recovery Backup (`TPR1-...`, tolerates line breaks without swallowing trailing prose)
  const tprPayload = extractWrappedTpr1Payload(clean);
  if (tprPayload) {
    return {
      kind: 'recovery_code',
      label: 'Verschlüsseltes Backup (TPR1) erkannt — Passwort erforderlich',
      normalizedValue: `TPR1-${tprPayload}`,
      requiresPassphrase: true,
    };
  }

  // 2. Legacy / Admin `TPKEY1:...` bundle or `#tp_invite=TPKEY1:...`
  if (/TPKEY1(?::|%3A)/i.test(clean) || /(?:^|[#&?])tp_invite=/i.test(clean)) {
    return {
      kind: 'tpkey1',
      label: 'Sicherheits-Code (TPKEY1) erkannt',
      normalizedValue: clean,
      requiresPassphrase: false,
    };
  }

  // 2b. V1.4 TV/2nd-Device Pairing Link (`#c=CODE&p=PSK...`) — route cleanly to "TV freigeben"
  if (/(?:^|[#&?])c=[A-Za-z0-9]{6,12}&p=[A-Za-z0-9_-]{16,}/i.test(clean)) {
    return {
      kind: 'pairing_link',
      label: 'TV-Kopplungslink erkannt — wird unter „TV freigeben“ geöffnet',
      normalizedValue: clean,
      requiresPassphrase: false,
    };
  }

  // 3. Magic Link `#inv=...`, `#card=...` or `#gp=...` (even embedded inside a chat message)
  const hashIdx = clean.indexOf('#');
  if (hashIdx >= 0) {
    const parsedMagic = parseMagicLinkFragment(clean.slice(hashIdx));
    if (parsedMagic) {
      if (parsedMagic.kind === 'referral') {
        return {
          kind: 'referral_link',
          label: 'Freundes-Einladung (Bürgschaft) erkannt',
          normalizedValue: `${parsedMagic.id}.${parsedMagic.secretOrCode}`,
          requiresPassphrase: false,
          inviteId: parsedMagic.id,
        };
      }
      if (parsedMagic.kind === 'guest_pass') {
        return {
          kind: 'guest_pass',
          label: 'Gastpass-Link erkannt (zeitlich begrenzter Katalog-Zugang)',
          normalizedValue: parsedMagic.secretOrCode,
          requiresPassphrase: false,
          inviteId: parsedMagic.id,
        };
      }
      if (parsedMagic.kind === 'club_card') {
        return {
          kind: 'club_card',
          label: 'VIP-Clubkarte erkannt',
          normalizedValue: `TPCARD1:${parsedMagic.id}.${parsedMagic.secretOrCode}`,
          requiresPassphrase: false,
          inviteId: parsedMagic.id,
        };
      }
      return {
        kind: 'welcome_link',
        label: 'VIP-Einladungslink erkannt',
        normalizedValue: `${parsedMagic.id}.${parsedMagic.secretOrCode}`,
        requiresPassphrase: false,
        inviteId: parsedMagic.id,
        code16: parsedMagic.secretOrCode,
      };
    }
  }

  // 3b. Direct or embedded Guest-Pass Token (`tpgp_...`)
  const gpMatch = clean.match(/\b(tpgp_[A-Za-z0-9_-]{16,128})\b/);
  if (gpMatch) {
    return {
      kind: 'guest_pass',
      label: 'Gastpass-Code erkannt (zeitlich begrenzter Katalog-Zugang)',
      normalizedValue: gpMatch[1],
      requiresPassphrase: false,
      inviteId: gpMatch[1].slice(0, 16),
    };
  }

  // 4. Explicit Club Card (`TPCARD1:...` or `cc_<id>.<secret>`, even embedded in text)
  const cardMatch = clean.match(/(?:TPCARD1:)?(cc_[a-zA-Z0-9_-]{4,60}\.[A-Za-z0-9_-]{16,128})/i);
  if (cardMatch) {
    return {
      kind: 'club_card',
      label: 'VIP-Clubkarte erkannt',
      normalizedValue: `TPCARD1:${cardMatch[1]}`,
      requiresPassphrase: false,
    };
  }
  if (/TPCARD1:/i.test(clean)) {
    const rawCardMatch = clean.match(/TPCARD1:([^\s]+)/i);
    if (rawCardMatch) {
      return {
        kind: 'club_card',
        label: 'VIP-Clubkarte erkannt',
        normalizedValue: `TPCARD1:${rawCardMatch[1]}`,
        requiresPassphrase: false,
      };
    }
  }

  // 5. `<inviteId>.<code16>` pair (even embedded inside a copied message)
  const pairMatch = clean.match(/\b([a-zA-Z0-9_-]{8,32})\.([A-Za-z0-9\u2010-\u2015\u2212-]{16,24})\b/);
  if (pairMatch) {
    try {
      const normalizedCode = normalizeVipInviteCode16(pairMatch[2]);
      return {
        kind: 'welcome_link',
        label: 'VIP-Zugangscode mit Einladungs-ID erkannt',
        normalizedValue: `${pairMatch[1]}.${normalizedCode}`,
        requiresPassphrase: false,
        inviteId: pairMatch[1],
        code16: normalizedCode,
      };
    } catch {
      // Fall through to other detectors
    }
  }

  // 6. Raw 256-bit Live-App-Key (43 Base64URL / 44 Base64 / 64 Hex, optional `vN:` prefix, even in chat lines)
  let manualKey = parseManualLiveAppKeyCandidate(clean);
  if (!manualKey && /[\r\n]/.test(clean)) {
    const lines = clean.split(/\r?\n/);
    for (const line of lines) {
      const trimmedLine = line.trim();
      if (!trimmedLine || trimmedLine.length < 43) continue;
      const lineCand = parseManualLiveAppKeyCandidate(trimmedLine);
      if (lineCand) {
        manualKey = lineCand;
        break;
      }
    }
  }
  if (manualKey) {
    manualKey.bytes.fill(0);
    return {
      kind: 'live_app_key',
      label: manualKey.keyVersionHint
        ? `Film-Schlüssel (256-Bit, v${manualKey.keyVersionHint}) erkannt`
        : 'Film-Schlüssel (256-Bit Live-App-Key) erkannt',
      normalizedValue: manualKey.normalizedB64u,
      requiresPassphrase: false,
      keyVersionHint: manualKey.keyVersionHint,
    };
  }

  // 7. Bare 16-char Crockford Base32 code (`XXXX-XXXX-XXXX-XXXX`)
  const strippedCode = clean.replace(/[\s\u2010-\u2015\u2212-]+/g, '');
  if (strippedCode.length === 16 && /^[0-9A-Za-z]{16}$/.test(strippedCode)) {
    try {
      const normalizedCode = normalizeVipInviteCode16(strippedCode);
      return {
        kind: 'access_code_16',
        label: '16-stelliger Zugangscode erkannt',
        normalizedValue: normalizedCode,
        requiresPassphrase: false,
        code16: normalizedCode,
      };
    } catch {
      // Not a valid Crockford code
    }
  }

  let warningLabel: string | undefined;
  if (clean.length >= 8) {
    const compact = clean
      .replace(/^(?:LIVE_APP_KEY|APP_KEY|FILM_KEY|CATALOG_KEY|KEY)\s*[:=]\s*/i, '')
      .replace(/^v[1-9]\d{0,4}\s*[:=]\s*/i, '')
      .replace(/^["'`]+|["'`]+$/g, '')
      .replace(/\s+/g, '');
    const hexNoPrefix = compact.replace(/^0x/i, '').replace(/[:-]/g, '');
    const b64NoPad = compact.replace(/=+$/, '');
    if (/TPR1-/i.test(clean)) {
      warningLabel = 'Backup-Code (TPR1) wirkt unvollständig — bitte komplett kopieren.';
    } else if (/^TPKEY1/i.test(clean)) {
      warningLabel = 'TPKEY1-Code wirkt unvollständig — bitte inklusive „TPKEY1:“ komplett kopieren.';
    } else if (/^https?:\/\//i.test(clean)) {
      warningLabel = 'Link enthält keinen TelePort-Zugang (#inv=, #card=, #tp_invite= oder #c=).';
    } else if (/^[0-9a-fA-F]{48,63}$/.test(hexNoPrefix)) {
      warningLabel = `Hex-Schlüssel zu kurz (${hexNoPrefix.length} statt 64 Zeichen) — bitte vollständig kopieren.`;
    } else if (/^[0-9a-fA-F]{65,72}$/.test(hexNoPrefix)) {
      warningLabel = `Hex-Schlüssel hat zu viele Zeichen (${hexNoPrefix.length} statt 64) — evtl. Zusatzzeichen mitkopiert.`;
    } else if (/^[A-Za-z0-9+/_-]{32,42}$/.test(b64NoPad)) {
      warningLabel = `Schlüssel wirkt gekürzt (${b64NoPad.length} statt 43 Zeichen) — bitte vollständig kopieren.`;
    } else if (/^[A-Za-z0-9+/_-]{44,50}$/.test(b64NoPad)) {
      warningLabel = `Schlüssel hat zu viele Zeichen (${b64NoPad.length} statt 43) — evtl. Zusatzzeichen mitkopiert.`;
    } else if (clean.length >= 12) {
      warningLabel = 'Format nicht erkannt — unterstützt: ★ VIP-Einladungslink, Zugangscode, Clubkarte, Live-App-Key oder TPR1-Backup.';
    }
  }

  return {
    kind: 'unknown',
    label: '',
    warningLabel,
    normalizedValue: clean,
    requiresPassphrase: false,
  };
}

export const KEY_IMPORT_MAX_FILE_BYTES = 64 * 1024;

/**
 * Extracts a recognized TelePort key, invite, or TPR1 backup from a JSON object string
 * (shared between direct paste classification and local `.json` file import).
 */
function extractStructuredKeyFromJsonText(cleaned: string): ClassifiedKeyImportInput | null {
  if (!cleaned.startsWith('{') || !cleaned.endsWith('}') || cleaned.length > KEY_IMPORT_MAX_FILE_BYTES) {
    return null;
  }
  try {
    const parsed = JSON.parse(cleaned) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return null;
    }
    const explicitVerRaw = Number(parsed.key_version ?? parsed.version ?? 0);
    const explicitVer =
      Number.isSafeInteger(explicitVerRaw) && explicitVerRaw >= 1 && explicitVerRaw <= 10000
        ? explicitVerRaw
        : undefined;

    const priorityFields = [
      'recovery_code',
      'recovery',
      'tpr1',
      'tpkey1',
      'tpkey_code',
      'pwa_invite_link',
      'invite_link',
      'magic_link',
      'invite',
      'club_card',
      'live_app_key',
      'live_app_key_b64u',
      'app_key',
      'film_key',
      'key',
    ];
    for (const field of priorityFields) {
      const val = parsed[field];
      if (typeof val !== 'string' || !val.trim()) continue;
      // Avoid infinite recursion if a JSON field itself contains a JSON string
      if (val.trim().startsWith('{')) continue;
      const fieldDet = classifyKeyImportInput(val);
      if (fieldDet.kind !== 'empty' && fieldDet.kind !== 'unknown') {
        if (fieldDet.kind === 'live_app_key' && !fieldDet.keyVersionHint && explicitVer) {
          return {
            ...fieldDet,
            keyVersionHint: explicitVer,
            label: `Film-Schlüssel (256-Bit, v${explicitVer}) erkannt`,
          };
        }
        return fieldDet;
      }
    }

    const mapObj = parsed.live_app_keys;
    if (mapObj && typeof mapObj === 'object' && !Array.isArray(mapObj)) {
      const entries = Object.entries(mapObj as Record<string, unknown>)
        .map(([k, v]) => ({ ver: Number(k), val: typeof v === 'string' ? v : '' }))
        .filter((item) => Number.isSafeInteger(item.ver) && item.ver >= 1 && item.val.trim().length > 0)
        .sort((a, b) => b.ver - a.ver);
      for (const item of entries) {
        const keyCand = parseManualLiveAppKeyCandidate(item.val);
        if (keyCand) {
          keyCand.bytes.fill(0);
          return {
            kind: 'live_app_key',
            label: `Film-Schlüssel (256-Bit, v${item.ver}) erkannt`,
            normalizedValue: keyCand.normalizedB64u,
            requiresPassphrase: false,
            keyVersionHint: item.ver,
          };
        }
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts a recognized TelePort key, invite, or TPR1 backup strictly client-side in RAM
 * from an uploaded or dropped local file (`.key`, `.txt`, `.json`, `.env`).
 * Supports raw 32-byte binary key files (Setup Studio `live_app_key.key`), UTF-8 text/notes,
 * and structured JSON exports. Always zeroes temporary byte buffers.
 */
export function extractKeyImportTextFromFileBytes(
  rawBytes: Uint8Array
): { text: string; detected: ClassifiedKeyImportInput } | null {
  if (!(rawBytes instanceof Uint8Array) || rawBytes.byteLength === 0) return null;
  if (rawBytes.byteLength > KEY_IMPORT_MAX_FILE_BYTES) return null;

  const workingCopy = new Uint8Array(rawBytes.byteLength);
  workingCopy.set(rawBytes);

  try {
    const formatCandidateText = (det: ClassifiedKeyImportInput): string => {
      if (det.kind === 'live_app_key' && det.keyVersionHint && det.keyVersionHint >= 1) {
        return `v${det.keyVersionHint}:${det.normalizedValue}`;
      }
      return det.normalizedValue;
    };

    const tryClassifyText = (
      rawText: string
    ): { text: string; detected: ClassifiedKeyImportInput } | null => {
      const cleaned = stripInvisibleKeyChars(rawText).trim();
      if (!cleaned) return null;

      const direct = classifyKeyImportInput(cleaned);
      if (direct.kind !== 'empty' && direct.kind !== 'unknown') {
        return { text: formatCandidateText(direct), detected: direct };
      }

      // Line-by-line scan for .env / Setup Studio notes files
      const lines = cleaned.split(/\r?\n/);
      if (lines.length > 1) {
        for (const line of lines) {
          const trimmedLine = line.trim();
          if (!trimmedLine || (trimmedLine.startsWith('#') && !/^#(?:inv|card|tp_invite|TPKEY1)/i.test(trimmedLine))) {
            continue;
          }
          const lineDet = classifyKeyImportInput(trimmedLine);
          if (lineDet.kind !== 'empty' && lineDet.kind !== 'unknown') {
            return { text: formatCandidateText(lineDet), detected: lineDet };
          }
        }
      }

      return null;
    };

    // 1. Exact 32-byte file: check if printable text matches a known token first, otherwise raw 256-bit binary key
    if (workingCopy.byteLength === 32) {
      let isPrintableAscii = true;
      for (let i = 0; i < workingCopy.byteLength; i++) {
        const b = workingCopy[i];
        if (b !== 0x09 && b !== 0x0a && b !== 0x0d && (b < 0x20 || b > 0x7e)) {
          isPrintableAscii = false;
          break;
        }
      }
      if (isPrintableAscii) {
        const text32 = new TextDecoder('utf-8', { fatal: false }).decode(workingCopy);
        const textHit = tryClassifyText(text32);
        if (textHit) return textHit;
      }
      if (isAllZeroBytes(workingCopy)) {
        return null;
      }
      const b64u = bytesToBase64Url(workingCopy);
      const det: ClassifiedKeyImportInput = {
        kind: 'live_app_key',
        label: 'Film-Schlüssel (256-Bit Binärdatei) erkannt',
        normalizedValue: b64u,
        requiresPassphrase: false,
      };
      return { text: b64u, detected: det };
    }

    // 2. Reject binary files containing NUL bytes (not UTF-8 key text/JSON)
    for (let i = 0; i < workingCopy.byteLength; i++) {
      if (workingCopy[i] === 0x00) return null;
    }

    const decodedText = new TextDecoder('utf-8', { fatal: false }).decode(workingCopy);
    return tryClassifyText(decodedText);
  } finally {
    workingCopy.fill(0);
  }
}

export function formatAccessCodeInputValue(rawInput: string): string {
  const trimmed = stripInvisibleKeyChars(rawInput).trim();
  if (!trimmed) return '';
  // Preserve any structured key, link, backup, Base64/Hex Live-App-Key, or longer paste untouched!
  if (
    /TPKEY1|TPCARD1|TPR1-/i.test(trimmed) ||
    trimmed.includes('://') ||
    trimmed.includes('#') ||
    trimmed.includes('.') ||
    trimmed.includes(':') ||
    trimmed.includes('=') ||
    trimmed.includes('_') ||
    trimmed.includes('/') ||
    trimmed.includes('+') ||
    /^0x[0-9a-fA-F]/i.test(trimmed)
  ) {
    return trimmed;
  }
  const stripped = trimmed.replace(/[\s\u2010-\u2015\u2212-]+/g, '');
  // Never truncate or mutate 43-char Base64URL keys, 64-char Hex keys, or multi-word pastes
  if (stripped.length > 16) {
    return trimmed;
  }
  const upper = stripped
    .toUpperCase()
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1')
    .replace(/[^0-9A-HJKMNP-TV-Z]/g, '')
    .slice(0, 16);
  const groups: string[] = [];
  for (let i = 0; i < upper.length; i += 4) {
    groups.push(upper.slice(i, i + 4));
  }
  return groups.join('-');
}

export function formatAdminPubKeyShortFingerprint(pubKeyB64u: string): string {
  const clean = String(pubKeyB64u || '').trim();
  if (!clean) return '—';
  return clean.length > 8 ? `${clean.slice(0, 8)}…` : clean;
}

export class TeleportSecurityError extends Error {
  public readonly code: string;
  public readonly details?: TeleportSecurityErrorDetails;
  constructor(code: string, message: string, details?: TeleportSecurityErrorDetails) {
    super(message);
    this.name = 'TeleportSecurityError';
    this.code = code;
    if (details) {
      this.details = details;
    }
  }
}

export class TofuViolationError extends TeleportSecurityError {
  constructor(
    message: string,
    code = 'TOFU_VIOLATION',
    details?: TeleportSecurityErrorDetails
  ) {
    super(code, message, details);
    this.name = 'TofuViolationError';
  }
}

export class KeyVersionRollbackError extends TeleportSecurityError {
  constructor(message: string) {
    super('KEY_VERSION_ROLLBACK', message);
    this.name = 'KeyVersionRollbackError';
  }
}

export function isTeleportSecurityError(err: unknown): err is TeleportSecurityError {
  return err instanceof TeleportSecurityError;
}

export interface RegisteredDeviceItem {
  device_id: string;
  platform: DevicePlatform;
  device_name: string;
  device_pubkey_b64u: string;
  enc_pub_key: string;
  last_seen_at: number;
  created_at: number;
  revoked_at: number | null;
  is_current?: boolean;
}

export interface SelfEnvelopesCheckResult {
  ok: boolean;
  notModified: boolean;
  status: number;
  receivedCount: number;
  unwrappedCount: number;
  unwrapErrors: number;
  hasLiveAppKey: boolean;
  deviceRegistered: boolean | null;
  retryAfterMs: number;
  checkedAt: number;
}

